import type { PreprocessResult } from './preprocess';
import type { PlanarGraphData, PlanarTopologyData } from './planarGraph';
import type { ThinRidgeRibbon } from './thinRidges';
import {
  AdaptivePreprocessSummary,
  MlGuidanceMaps,
  PaletteEntry,
} from './types';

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

const MAX_GUIDANCE_DIM = 4096;

/**
 * Defensively validates optional ML guidance maps. Returns a sanitized copy
 * containing only valid `Uint8Array` planes matching `width * height`, or `null`
 * if dimensions are invalid or no plane passes validation.
 */
export function normalizeMlGuidanceMaps(
  maps?: MlGuidanceMaps | null
): MlGuidanceMaps | null {
  if (!maps || typeof maps !== 'object') return null;
  const { width, height } = maps;
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    width > MAX_GUIDANCE_DIM ||
    height > MAX_GUIDANCE_DIM
  ) {
    return null;
  }
  const expectedLen = width * height;
  const segMask =
    maps.segMask instanceof Uint8Array && maps.segMask.length === expectedLen
      ? maps.segMask
      : undefined;
  const edgeProb =
    maps.edgeProb instanceof Uint8Array && maps.edgeProb.length === expectedLen
      ? maps.edgeProb
      : undefined;
  const cornerProb =
    maps.cornerProb instanceof Uint8Array && maps.cornerProb.length === expectedLen
      ? maps.cornerProb
      : undefined;
  if (!segMask && !edgeProb && !cornerProb) return null;
  return {
    width,
    height,
    ...(segMask ? { segMask } : {}),
    ...(edgeProb ? { edgeProb } : {}),
    ...(cornerProb ? { cornerProb } : {}),
  };
}

/**
 * Computes a compact deterministic signature for Stage 3/4 cache keys so runs
 * with different ML guidance maps never collide with each other or with local fallback.
 */
export function computeGuidanceMapsSignature(
  maps?: MlGuidanceMaps | null
): string {
  const valid = normalizeMlGuidanceMaps(maps);
  if (!valid) return 'none';
  const expectedLen = valid.width * valid.height;
  const stride = expectedLen <= 65536 ? 1 : Math.max(1, Math.floor(expectedLen / 8192));
  let h1 = 0x811c9dc5 ^ valid.width;
  let h2 = 0x9e3779b9 ^ valid.height;
  const mixPlane = (tag: number, plane?: Uint8Array) => {
    if (!plane) return;
    h1 = Math.imul(h1 ^ tag, 0x01000193);
    h2 = Math.imul(h2 ^ (tag << 4), 0x85ebca6b);
    for (let i = 0; i < plane.length; i += stride) {
      const v = plane[i];
      h1 = Math.imul(h1 ^ v, 0x01000193);
      h2 = Math.imul(h2 ^ ((v + i) & 0xffff), 0x85ebca6b);
    }
    const last = plane[plane.length - 1];
    const mid = plane[plane.length >> 1];
    h1 = Math.imul(h1 ^ (last | (mid << 8)), 0x01000193);
  };
  mixPlane(1, valid.segMask);
  mixPlane(2, valid.edgeProb);
  mixPlane(3, valid.cornerProb);
  const flags =
    (valid.segMask ? 's' : '') +
    (valid.edgeProb ? 'e' : '') +
    (valid.cornerProb ? 'c' : '');
  return `ml:${valid.width}x${valid.height}:${flags}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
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
