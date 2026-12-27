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

export interface VectorJobParams {
  sourceKey: string;
  data: Uint8ClampedArray;
  width: number;
  height: number;
  config: VectorizerConfig;
  debounceMs?: number;
}

interface QueuedVectorJob {
  jobId: number;
  params: VectorJobParams;
  callbacks: VectorJobCallbacks;
}

const MAX_RUNNING_BEFORE_TERMINATE_MS = 1500;

/**
 * Manages asynchronous vectorization jobs using a Web Worker with Transferable ArrayBuffers,
 * single in-flight job enforcement, latest-only queue slot, worker restart when an in-flight
 * job runs longer than 1.5s on a new request, stage caching, and monotonic jobId guards.
 * Falls back gracefully to synchronous PipelineStageCache execution when Worker is unavailable.
 */
export class VectorJobClient {
  private worker: Worker | null = null;
  private createWorkerFn?: () => Worker;
  private fallbackCache = new PipelineStageCache();
  private activeJobId = 0;
  private runningJobId: number | null = null;
  private runningStartedAt = 0;
  private queuedJob: QueuedVectorJob | null = null;
  private transferredSourceKey: string | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingHandlers = new Map<number, VectorJobCallbacks>();

  constructor(createWorker?: () => Worker) {
    this.createWorkerFn = createWorker;
    this.worker = this.spawnWorker();
  }

  private spawnWorker(): Worker | null {
    if (typeof Worker === 'undefined') return null;
    try {
      const worker = this.createWorkerFn
        ? this.createWorkerFn()
        : new Worker(
            new URL('../workers/vectorizer.worker.ts', import.meta.url),
            { type: 'module' }
          );
      worker.onmessage = (ev: MessageEvent<WorkerOutboundMessage>) => {
        this.handleWorkerMessage(ev.data);
      };
      worker.onerror = (ev) => {
        const failedId = this.runningJobId ?? this.activeJobId;
        this.runningJobId = null;
        this.runningStartedAt = 0;
        const cb = this.pendingHandlers.get(failedId);
        if (cb) {
          this.pendingHandlers.delete(failedId);
          if (failedId === this.activeJobId) {
            cb.onError?.(ev.message || 'Worker mengalami kegagalan.');
          } else {
            cb.onCancelled?.();
          }
        }
        this.flushQueuedJob();
      };
      return worker;
    } catch {
      return null;
    }
  }

  private restartWorker(): void {
    const oldId = this.runningJobId;
    if (oldId !== null) {
      const oldCb = this.pendingHandlers.get(oldId);
      if (oldCb) {
        this.pendingHandlers.delete(oldId);
        oldCb.onCancelled?.();
      }
    }
    this.worker?.terminate();
    this.worker = null;
    this.runningJobId = null;
    this.runningStartedAt = 0;
    this.transferredSourceKey = null;
    this.worker = this.spawnWorker();
  }

  private postJobToWorker(
    jobId: number,
    params: VectorJobParams
  ): void {
    if (!this.worker) return;
    this.runningJobId = jobId;
    this.runningStartedAt = Date.now();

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
  }

  private flushQueuedJob(): void {
    if (!this.worker || this.runningJobId !== null || !this.queuedJob) return;
    const next = this.queuedJob;
    this.queuedJob = null;
    if (next.jobId !== this.activeJobId) {
      this.pendingHandlers.delete(next.jobId);
      next.callbacks.onCancelled?.();
      return;
    }
    this.postJobToWorker(next.jobId, next.params);
  }

  private handleWorkerMessage(msg: WorkerOutboundMessage): void {
    const isTerminal = msg.type !== 'progress';
    if (isTerminal && msg.jobId === this.runningJobId) {
      this.runningJobId = null;
      this.runningStartedAt = 0;
    }

    // Prevention of outdated job results: ignore anything other than activeJobId
    if (msg.jobId !== this.activeJobId) {
      if (isTerminal) {
        const staleCb = this.pendingHandlers.get(msg.jobId);
        this.pendingHandlers.delete(msg.jobId);
        staleCb?.onCancelled?.();
        this.flushQueuedJob();
      }
      return;
    }

    const cb = this.pendingHandlers.get(msg.jobId);
    if (!cb) {
      if (isTerminal) this.flushQueuedJob();
      return;
    }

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

    this.flushQueuedJob();
  }

  getCurrentJobId(): number {
    return this.activeJobId;
  }

  cancelActive(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.queuedJob) {
      const q = this.queuedJob;
      this.queuedJob = null;
      this.pendingHandlers.delete(q.jobId);
      q.callbacks.onCancelled?.();
    }
    const prevId = this.activeJobId;
    this.activeJobId++;
    if (this.worker && this.runningJobId !== null) {
      this.worker.postMessage({
        type: 'cancel',
        jobId: this.runningJobId,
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
    params: VectorJobParams,
    callbacks: VectorJobCallbacks
  ): number {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    if (this.queuedJob) {
      const replaced = this.queuedJob;
      this.queuedJob = null;
      this.pendingHandlers.delete(replaced.jobId);
      replaced.callbacks.onCancelled?.();
    }

    const jobId = ++this.activeJobId;
    this.pendingHandlers.set(jobId, callbacks);

    const dispatch = () => {
      if (jobId !== this.activeJobId) {
        this.pendingHandlers.delete(jobId);
        callbacks.onCancelled?.();
        return;
      }

      if (this.worker) {
        if (this.runningJobId !== null) {
          const elapsed = Date.now() - this.runningStartedAt;
          if (elapsed > MAX_RUNNING_BEFORE_TERMINATE_MS) {
            this.restartWorker();
            if (this.worker) {
              this.postJobToWorker(jobId, params);
              return;
            }
          } else {
            // Keep only the latest pending request while the current job runs
            this.queuedJob = { jobId, params, callbacks };
            return;
          }
        } else {
          this.postJobToWorker(jobId, params);
          return;
        }
      }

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
    this.runningJobId = null;
    this.runningStartedAt = 0;
    this.transferredSourceKey = null;
    this.fallbackCache.clear();
  }
}
