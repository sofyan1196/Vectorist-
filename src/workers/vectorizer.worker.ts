import { JobCancelledError, PipelineStageCache } from '../engine/stageCache';
import {
  PipelineProgress,
  VectorizerConfig,
  VectorizeResult,
} from '../engine/types';
import { vectorizeWithPipeline } from '../engine/vectorizer';

export type WorkerInboundMessage =
  | {
      type: 'vectorize';
      jobId: number;
      sourceKey: string;
      width: number;
      height: number;
      buffer?: ArrayBuffer;
      config: VectorizerConfig;
    }
  | {
      type: 'cancel';
      jobId: number;
    }
  | {
      type: 'clear_cache';
    };

export type WorkerOutboundMessage =
  | {
      type: 'progress';
      jobId: number;
      progress: PipelineProgress;
    }
  | {
      type: 'result';
      jobId: number;
      result: VectorizeResult;
    }
  | {
      type: 'cancelled';
      jobId: number;
    }
  | {
      type: 'error';
      jobId: number;
      error: string;
    };

const cache = new PipelineStageCache();
let cachedSource: {
  sourceKey: string;
  width: number;
  height: number;
  data: Uint8ClampedArray;
} | null = null;
let latestJobId = 0;

const ctx = self as unknown as {
  onmessage: ((ev: MessageEvent<WorkerInboundMessage>) => void) | null;
  postMessage: (msg: WorkerOutboundMessage) => void;
};

ctx.onmessage = (ev: MessageEvent<WorkerInboundMessage>) => {
  const msg = ev.data;
  if (msg.type === 'clear_cache') {
    cache.clear();
    cachedSource = null;
    return;
  }

  if (msg.type === 'cancel') {
    if (msg.jobId >= latestJobId) {
      latestJobId = msg.jobId + 0.5;
    }
    return;
  }

  if (msg.type === 'vectorize') {
    latestJobId = msg.jobId;

    if (msg.buffer) {
      cachedSource = {
        sourceKey: msg.sourceKey,
        width: msg.width,
        height: msg.height,
        data: new Uint8ClampedArray(msg.buffer),
      };
    }

    if (!cachedSource || cachedSource.sourceKey !== msg.sourceKey) {
      ctx.postMessage({
        type: 'error',
        jobId: msg.jobId,
        error: 'Sumber buffer gambar tidak ditemukan di worker.',
      });
      return;
    }

    try {
      const result = vectorizeWithPipeline(
        cachedSource.data,
        cachedSource.width,
        cachedSource.height,
        msg.config,
        {
          cache,
          sourceKey: msg.sourceKey,
          shouldCancel: () => latestJobId !== msg.jobId,
          onProgress: (progress) => {
            if (latestJobId === msg.jobId) {
              ctx.postMessage({ type: 'progress', jobId: msg.jobId, progress });
            }
          },
        }
      );

      if (latestJobId !== msg.jobId) {
        ctx.postMessage({ type: 'cancelled', jobId: msg.jobId });
        return;
      }

      ctx.postMessage({ type: 'result', jobId: msg.jobId, result });
    } catch (err) {
      if (err instanceof JobCancelledError) {
        ctx.postMessage({ type: 'cancelled', jobId: msg.jobId });
        return;
      }
      ctx.postMessage({
        type: 'error',
        jobId: msg.jobId,
        error:
          err instanceof Error
            ? err.message
            : 'Terjadi kesalahan saat memproses vektorisasi di worker.',
      });
    }
  }
};
