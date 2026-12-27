import { PreprocessResult } from './preprocess';
import { PlanarGraphData, PlanarTopologyData } from './planarGraph';
import { ThinRidgeRibbon } from './thinRidges';
import { AdaptivePreprocessSummary, PaletteEntry } from './types';

export interface Stage1CacheEntry {
  key: string;
  prep: PreprocessResult;
  adaptiveReport?: AdaptivePreprocessSummary;
}

export interface Stage2CacheEntry {
  key: string;
  labelMap: Int32Array;
  palette: PaletteEntry[];
  alphaMap: Float32Array;
  detectedBackgroundHex: string | null;
}

export interface Stage3CacheEntry {
  key: string;
  topology: PlanarTopologyData;
  thinRibbons?: ThinRidgeRibbon[];
}

export interface Stage4CacheEntry {
  key: string;
  graph: PlanarGraphData;
  scale: number;
}

export class JobCancelledError extends Error {
  constructor(message = 'Vectorization job cancelled') {
    super(message);
    this.name = 'JobCancelledError';
  }
}

/**
 * Computes a fast, deterministic 64-bit-like hash key over RGBA buffer contents + dimensions
 * so stage caches accurately detect pixel buffer changes without copying large buffers.
 */
export function computeRasterSignature(
  data: Uint8ClampedArray,
  width: number,
  height: number
): string {
  const len = data.length;
  let h1 = 0x811c9dc5 ^ width;
  let h2 = 0x9e3779b9 ^ height;
  const stride = 4;
  for (let i = 0; i + 3 < len; i += stride) {
    const v =
      data[i] |
      (data[i + 1] << 8) |
      (data[i + 2] << 16) |
      (data[i + 3] << 24);
    h1 = Math.imul(h1 ^ v, 0x01000193);
    h2 = Math.imul(h2 ^ (v >>> 1), 0x85ebca6b);
  }
  // Always mix first and last pixels for sensitivity
  if (len >= 4) {
    const tail =
      data[len - 4] |
      (data[len - 3] << 8) |
      (data[len - 2] << 16) |
      (data[len - 1] << 24);
    h1 = Math.imul(h1 ^ tail, 0x01000193);
  }
  return `${width}x${height}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
}

/**
 * Holds cached intermediate outputs for the 5-stage pipeline:
 * 1. Preprocess
 * 2. Quantization & Background Detection
 * 3. Planar Graph Topology
 * 4. Curve Fitting
 * (Stage 5 Export always generates fresh SVG/DXF from the cached Stage 4 graph)
 */
export class PipelineStageCache {
  stage1: Stage1CacheEntry | null = null;
  stage2: Stage2CacheEntry | null = null;
  stage3: Stage3CacheEntry | null = null;
  stage4: Stage4CacheEntry | null = null;

  clear(): void {
    this.stage1 = null;
    this.stage2 = null;
    this.stage3 = null;
    this.stage4 = null;
  }
}
