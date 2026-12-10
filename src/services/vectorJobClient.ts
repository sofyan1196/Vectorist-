import { JobCancelledError, PipelineStageCache } from '../engine/stageCache';
import {
  PipelineProgress,
  VectorizerConfig,
  VectorizeResult,
} from '../engine/types';
import { vectorizeWithPipeline } from '../engine/vectorizer';
import type {
  WorkerInboundMessage,
  WorkerOutboundMessage,
} from '../workers/vectorizer.worker';

export interface VectorJobCallbacks {
  onProgress?: (progress: PipelineProgress) => void;
  onSuccess: (result: VectorizeResult) => void;
  onError?: (message: string) => void;
  onCancelled?: () => void;
}

/**
 * Manages asynchronous vectorization jobs using a Web Worker with Transferable ArrayBuffers,
 * debounced parameter updates, stage caching, cancellation, and monotonic jobId guards
 * so outdated jobs never overwrite newer results.
 * Falls back gracefully to synchronous PipelineStageCache execution when Worker is unavailable.
 */
export class VectorJobClient {
  private worker: Worker | null = null;
  private fallbackCache = new PipelineStageCache();
  private activeJobId = 0;
  private transferredSourceKey: string | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingHandlers = new Map<number, VectorJobCallbacks>();

  constructor(createWorker?: () => Worker) {
    if (typeof Worker !== 'undefined') {
      try {
        this.worker = createWorker
          ? createWorker()
          : new Worker(
              new URL('../workers/vectorizer.worker.ts', import.meta.url),
              { type: 'module' }
            );
        this.worker.onmessage = (ev: MessageEvent<WorkerOutboundMessage>) => {
          this.handleWorkerMessage(ev.data);
        };
        this.worker.onerror = (ev) => {
          const id = this.activeJobId;
          const cb = this.pendingHandlers.get(id);
          if (cb) {
            this.pendingHandlers.delete(id);
            cb.onError?.(ev.message || 'Worker mengalami kegagalan.');
          }
        };
      } catch {
        this.worker = null;
      }
    }
  }

  private handleWorkerMessage(msg: WorkerOutboundMessage): void {
    // Prevention of outdated job results: ignore anything other than activeJobId
    if (msg.jobId !== this.activeJobId) {
      if (msg.type !== 'progress') {
        this.pendingHandlers.delete(msg.jobId);
      }
      return;
    }

    const cb = this.pendingHandlers.get(msg.jobId);
    if (!cb) return;

    if (msg.type === 'progress') {
      cb.onProgress?.(msg.progress);
      return;
    }

    this.pendingHandlers.delete(msg.jobId);

    if (msg.type === 'result') {
      cb.onSuccess(msg.result);
    } else if (msg.type === 'cancelled') {
      cb.onCancelled?.();
    } else if (msg.type === 'error') {
      cb.onError?.(msg.error);
    }
  }

  getCurrentJobId(): number {
    return this.activeJobId;
  }

  cancelActive(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    const prevId = this.activeJobId;
    this.activeJobId++;
    if (this.worker) {
      this.worker.postMessage({
        type: 'cancel',
        jobId: prevId,
      } satisfies WorkerInboundMessage);
    }
    this.pendingHandlers.forEach((cb, id) => {
      if (id <= prevId) {
        cb.onCancelled?.();
        this.pendingHandlers.delete(id);
      }
    });
  }

  schedule(
    params: {
      sourceKey: string;
      data: Uint8ClampedArray;
      width: number;
      height: number;
      config: VectorizerConfig;
      debounceMs?: number;
    },
    callbacks: VectorJobCallbacks
  ): number {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }

    const prevId = this.activeJobId;
    const jobId = ++this.activeJobId;

    // Cancel any earlier worker job immediately
    if (this.worker && prevId > 0) {
      this.worker.postMessage({
        type: 'cancel',
        jobId: prevId,
      } satisfies WorkerInboundMessage);
    }

    this.pendingHandlers.set(jobId, callbacks);

    const dispatch = () => {
      if (jobId !== this.activeJobId) {
        this.pendingHandlers.delete(jobId);
        callbacks.onCancelled?.();
        return;
      }

      if (this.worker) {
        const needsTransfer = this.transferredSourceKey !== params.sourceKey;
        if (needsTransfer) {
          // Copy into a dedicated transferable ArrayBuffer so React's source ImageData stays intact
          const copy = new Uint8ClampedArray(params.data);
          this.transferredSourceKey = params.sourceKey;
          const msg: WorkerInboundMessage = {
            type: 'vectorize',
            jobId,
            sourceKey: params.sourceKey,
            width: params.width,
            height: params.height,
            buffer: copy.buffer,
            config: params.config,
          };
          this.worker.postMessage(msg, [copy.buffer]);
        } else {
          const msg: WorkerInboundMessage = {
            type: 'vectorize',
            jobId,
            sourceKey: params.sourceKey,
            width: params.width,
            height: params.height,
            config: params.config,
          };
          this.worker.postMessage(msg);
        }
      } else {
        // Fallback path (SSR / Node tests / environments without Worker)
        try {
          const res = vectorizeWithPipeline(
            params.data,
            params.width,
            params.height,
            params.config,
            {
              cache: this.fallbackCache,
              sourceKey: params.sourceKey,
              shouldCancel: () => this.activeJobId !== jobId,
              onProgress: (progress) => {
                if (this.activeJobId === jobId) {
                  callbacks.onProgress?.(progress);
                }
              },
            }
          );
          if (this.activeJobId !== jobId) {
            this.pendingHandlers.delete(jobId);
            callbacks.onCancelled?.();
            return;
          }
          this.pendingHandlers.delete(jobId);
          callbacks.onSuccess(res);
        } catch (err) {
          this.pendingHandlers.delete(jobId);
          if (err instanceof JobCancelledError) {
            callbacks.onCancelled?.();
            return;
          }
          callbacks.onError?.(
            err instanceof Error ? err.message : 'Gagal menjalankan vektorisasi.'
          );
        }
      }
    };

    const delay = params.debounceMs ?? 0;
    if (delay > 0) {
      this.debounceTimer = setTimeout(dispatch, delay);
    } else {
      dispatch();
    }

    return jobId;
  }

  dispose(): void {
    this.cancelActive();
    this.worker?.terminate();
    this.worker = null;
    this.fallbackCache.clear();
  }
}
