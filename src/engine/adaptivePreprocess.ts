/**
 * Stage 2B + 2C — Deterministic Adaptive Preprocessing & Selective Reconstruction Engine
 *
 * Uses Stage 2A `ImageAnalysisResult` (`src/engine/imageAnalysis.ts`) to apply
 * targeted, alpha-safe, detail-preserving preprocessing prior to quantization
 * (`quantize.ts`):
 * - Stage 2B: YCbCr chroma ringing suppression, spatial edge-band ringing/mosquito
 *   damping, lightweight 8x8 DCT block-boundary deblocking, and premultiplied-alpha
 *   selective bilateral denoising & 3x3 outlier despeckle.
 * - Stage 2C: Selective anti-aliasing edge reconstruction, edge-aware sharpening
 *   strictly clamped to `[min3x3, max3x3]`, enhanced thin-detail protection
 *   (0.6–1.5 px lines, diagonals, short `< 10 px` features, alpha-safe edges), and
 *   letter-counter/hole preservation (`A, B, D, O, P, R, Q`) with targeted JPEG
 *   counter-interior ringing cleanup.
 *
 * Never mutates the input buffer `src`. Honors `shouldCancel` inside heavy loops.
 */

import {
  analyzeImage,
  ImageAnalysisProfile,
  ImageAnalysisResult,
} from './imageAnalysis';
import { JobCancelledError } from './stageCache';
import {
  AdaptivePreprocessMode,
  AdaptivePreprocessOptions,
  AdaptivePreprocessSummary,
} from './types';

export interface AdaptivePreprocessConfig {
  enabled: boolean;
  jpeg_cleanup: boolean;
  alpha_safe_filter: boolean;
  adaptive_denoise: boolean;
  aa_reconstruct: boolean;
  edge_sharpen: boolean;
  thin_detail_preserve: boolean;
  hole_preserve: boolean;
  sharpening_strength: number;
  edge_threshold: number;
  halo_protection: number;
  max_deviation: number;
  /** Minimum Stage 2A confidence required before leaving legacy fallback. */
  minConfidence: number;
}

export const ADAPTIVE_PREPROCESS_VERSION = '2c.1';

export const DEFAULT_ADAPTIVE_CONFIG: AdaptivePreprocessConfig = {
  enabled: false,
  jpeg_cleanup: true,
  alpha_safe_filter: true,
  adaptive_denoise: true,
  aa_reconstruct: true,
  edge_sharpen: false,
  thin_detail_preserve: true,
  hole_preserve: true,
  sharpening_strength: 0.3,
  edge_threshold: 18,
  halo_protection: 0.85,
  max_deviation: 16,
  minConfidence: 0.35,
};

export interface AdaptivePreprocessInputOptions {
  options?: AdaptivePreprocessOptions;
  /** Optional precomputed Stage 2A analysis (avoid running analyzeImage twice). */
  analysis?: ImageAnalysisResult;
  /** Cooperative cancellation hook (throws JobCancelledError when true). */
  shouldCancel?: () => boolean;
}

export interface AdaptivePreprocessOutput {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  scale: 1;
  analysis: ImageAnalysisResult;
  summary: AdaptivePreprocessSummary;
}

function clampRange(value: number | undefined, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function resolveAdaptiveConfig(
  enabled: AdaptivePreprocessMode | undefined,
  opts?: AdaptivePreprocessOptions
): AdaptivePreprocessConfig {
  return {
    enabled: enabled === true || enabled === 'auto',
    jpeg_cleanup: opts?.jpeg_cleanup ?? true,
    alpha_safe_filter: opts?.alpha_safe_filter ?? true,
    adaptive_denoise: opts?.adaptive_denoise ?? true,
    aa_reconstruct: opts?.aa_reconstruct ?? true,
    edge_sharpen: opts?.edge_sharpen ?? false,
    thin_detail_preserve: opts?.thin_detail_preserve ?? true,
    hole_preserve: opts?.hole_preserve ?? true,
    sharpening_strength: clampRange(
      opts?.sharpening_strength,
      0,
      1,
      DEFAULT_ADAPTIVE_CONFIG.sharpening_strength
    ),
    edge_threshold: clampRange(
      opts?.edge_threshold,
      0,
      120,
      DEFAULT_ADAPTIVE_CONFIG.edge_threshold
    ),
    halo_protection: clampRange(
      opts?.halo_protection,
      0,
      1,
      DEFAULT_ADAPTIVE_CONFIG.halo_protection
    ),
    max_deviation: clampRange(
      opts?.max_deviation,
      0,
      64,
      DEFAULT_ADAPTIVE_CONFIG.max_deviation
    ),
    minConfidence: DEFAULT_ADAPTIVE_CONFIG.minConfidence,
  };
}

export interface AutoGateDecision {
  enable: boolean;
  reason: string;
}

/**
 * Deterministic Stage 2C auto-gating decision using Stage 2A `ImageAnalysisResult`.
 * Activates adaptive preprocessing only for verified JPEG/degraded artwork while
 * keeping clean logos, thin line art, transparent artwork, sharp text, and
 * detailed illustrations on the exact LEGACY path (0 drift).
 */
export function shouldAutoEnableAdaptivePreprocess(
  analysis: ImageAnalysisResult,
  minConfidence = DEFAULT_ADAPTIVE_CONFIG.minConfidence
): AutoGateDecision {
  if (!analysis.isValid) {
    return { enable: false, reason: 'invalid_analysis' };
  }
  if (analysis.confidence < minConfidence) {
    return { enable: false, reason: 'low_confidence' };
  }

  const profile = analysis.classification;
  if (
    profile === 'CLEAN_LOGO' ||
    profile === 'THIN_LINE_ART' ||
    profile === 'TRANSPARENT_ARTWORK' ||
    profile === 'DETAILED_ILLUSTRATION' ||
    profile === 'UNKNOWN'
  ) {
    return { enable: false, reason: `legacy_profile_${profile.toLowerCase()}` };
  }

  if (profile === 'JPEG_LOGO') {
    return { enable: true, reason: 'jpeg_logo' };
  }

  // SMALL_TEXT, LARGE_TYPOGRAPHY, SOLID_ILLUSTRATION: enable only with strong verified JPEG degradation.
  const comp = analysis.compressionStatistics;
  const hasStrongJpeg =
    comp.jpegArtifactLikelihood >= 0.24 ||
    (comp.edgeRingingRatio >= 0.14 && comp.chromaRingingRatio >= 0.08);
  if (hasStrongJpeg) {
    return { enable: true, reason: `jpeg_degraded_${profile.toLowerCase()}` };
  }

  return { enable: false, reason: `clean_${profile.toLowerCase()}` };
}

function fmtNum(v: number): string {
  return Number(v.toFixed(3)).toString();
}

/** Deterministic cache-key segment isolating legacy ('ap:0'), auto ('ap:auto|...'), and forced on ('ap:1|...'). */
export function buildAdaptiveCacheKeySegment(
  enabled: AdaptivePreprocessMode | undefined,
  opts?: AdaptivePreprocessOptions
): string {
  if (!enabled) return 'ap:0';
  const cfg = resolveAdaptiveConfig(enabled, opts);
  const modeTag = enabled === 'auto' ? 'ap:auto' : 'ap:1';
  return `${modeTag}|v:${ADAPTIVE_PREPROCESS_VERSION}|jc:${cfg.jpeg_cleanup ? 1 : 0}|as:${
    cfg.alpha_safe_filter ? 1 : 0
  }|ad:${cfg.adaptive_denoise ? 1 : 0}|aa:${cfg.aa_reconstruct ? 1 : 0}|es:${
    cfg.edge_sharpen ? 1 : 0
  }|td:${cfg.thin_detail_preserve ? 1 : 0}|hp:${cfg.hole_preserve ? 1 : 0}|ss:${fmtNum(
    cfg.sharpening_strength
  )}|et:${fmtNum(cfg.edge_threshold)}|hl:${fmtNum(cfg.halo_protection)}|md:${fmtNum(
    cfg.max_deviation
  )}`;
}

function cloneRgba(src: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  out.set(src);
  return out;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function clampByte(v: number): number {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

function checkCancel(shouldCancel?: () => boolean, row = 0): void {
  if ((row & 15) === 0 && shouldCancel?.()) {
    throw new JobCancelledError();
  }
}

// BT.601 YCbCr conversion (matches imageAnalysis.ts and preprocess.ts luminance).
function rgbToY(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function rgbToCb(r: number, g: number, b: number): number {
  return -0.168736 * r - 0.331264 * g + 0.5 * b + 128;
}

function rgbToCr(r: number, g: number, b: number): number {
  return 0.5 * r - 0.418688 * g - 0.081312 * b + 128;
}

function ycbcrToR(y: number, cr: number): number {
  return y + 1.402 * (cr - 128);
}

function ycbcrToG(y: number, cb: number, cr: number): number {
  return y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128);
}

function ycbcrToB(y: number, cb: number): number {
  return y + 1.772 * (cb - 128);
}

/**
 * Counts pixel positions where RGB or alpha differs from `original`.
 */
function countModifiedPixels(
  original: Uint8ClampedArray,
  processed: Uint8ClampedArray
): number {
  let changed = 0;
  const len = Math.min(original.length, processed.length);
  for (let i = 0; i + 3 < len; i += 4) {
    if (
      original[i] !== processed[i] ||
      original[i + 1] !== processed[i + 1] ||
      original[i + 2] !== processed[i + 2] ||
      original[i + 3] !== processed[i + 3]
    ) {
      changed++;
    }
  }
  return changed;
}

/**
 * Builds a compact 1-byte-per-pixel strong-edge distance map (0 = strong edge,
 * 1..maxDist = Manhattan distance from nearest strong edge, 255 = far flat interior).
 */
function buildStrongEdgeDistanceMap(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  edgeThresholdRgb: number,
  maxDist: number
): Uint8Array {
  const n = width * height;
  const dist = new Uint8Array(n);
  dist.fill(255);
  const rowBytes = width * 4;

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const idx = (row + x) * 4;
      const a = src[idx + 3];
      const r = src[idx];
      const g = src[idx + 1];
      const b = src[idx + 2];

      const ir = idx + 4;
      const il = idx - 4;
      const id = idx + rowBytes;
      const iu = idx - rowBytes;

      const dR =
        Math.abs(r - src[ir]) +
        Math.abs(g - src[ir + 1]) +
        Math.abs(b - src[ir + 2]) +
        Math.abs(a - src[ir + 3]);
      const dL =
        Math.abs(r - src[il]) +
        Math.abs(g - src[il + 1]) +
        Math.abs(b - src[il + 2]) +
        Math.abs(a - src[il + 3]);
      const dD =
        Math.abs(r - src[id]) +
        Math.abs(g - src[id + 1]) +
        Math.abs(b - src[id + 2]) +
        Math.abs(a - src[id + 3]);
      const dU =
        Math.abs(r - src[iu]) +
        Math.abs(g - src[iu + 1]) +
        Math.abs(b - src[iu + 2]) +
        Math.abs(a - src[iu + 3]);

      if (Math.max(dR, dL, dD, dU) >= edgeThresholdRgb) {
        dist[row + x] = 0;
      }
    }
  }

  // Forward pass
  for (let y = 0; y < height; y++) {
    const row = y * width;
    for (let x = 0; x < width; x++) {
      const p = row + x;
      let d = dist[p];
      if (d === 0) continue;
      if (x > 0 && dist[p - 1] + 1 < d) d = dist[p - 1] + 1;
      if (y > 0 && dist[p - width] + 1 < d) d = dist[p - width] + 1;
      dist[p] = d <= maxDist ? d : 255;
    }
  }

  // Backward pass
  for (let y = height - 1; y >= 0; y--) {
    const row = y * width;
    for (let x = width - 1; x >= 0; x--) {
      const p = row + x;
      let d = dist[p];
      if (d === 0) continue;
      if (x + 1 < width && dist[p + 1] + 1 < d) d = dist[p + 1] + 1;
      if (y + 1 < height && dist[p + width] + 1 < d) d = dist[p + width] + 1;
      dist[p] = d <= maxDist ? d : 255;
    }
  }

  return dist;
}

/**
 * Protects 1..2 px thin strokes (horizontal, vertical, and diagonal) and
 * narrow letter counters/gaps from being erased or smoothed shut.
 * Uses premultiplied/alpha-aware color differences.
 */
function buildThinDetailGuardMask(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  strokeContrastL1: number,
  oppositeMatchL1: number
): Uint8Array {
  const mask = new Uint8Array(width * height);
  if (width < 3 || height < 3) return mask;

  const pxDist = (i1: number, i2: number): number => {
    const a1 = src[i1 + 3];
    const a2 = src[i2 + 3];
    if (a1 < 24 && a2 < 24) return 0;
    const p1 = a1 / 255;
    const p2 = a2 / 255;
    return (
      Math.abs(src[i1] * p1 - src[i2] * p2) +
      Math.abs(src[i1 + 1] * p1 - src[i2 + 1] * p2) +
      Math.abs(src[i1 + 2] * p1 - src[i2 + 2] * p2) +
      Math.abs(a1 - a2)
    );
  };

  const axes: ReadonlyArray<readonly [number, number, number, number]> = [
    [1, 0, 0, 1],
    [0, 1, 1, 0],
    [1, 1, 1, -1],
    [1, -1, 1, 1],
  ];

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const cIdx = (row + x) * 4;
      let protect = false;

      for (let ai = 0; ai < axes.length; ai++) {
        const [ux, uy, vx, vy] = axes[ai];
        const mIdx = ((y - uy) * width + (x - ux)) * 4;
        const pIdx = ((y + uy) * width + (x + ux)) * 4;
        const dm = pxDist(cIdx, mIdx);
        const dp = pxDist(cIdx, pIdx);
        const dmp = pxDist(mIdx, pIdx);

        if (dm >= strokeContrastL1 && dp >= strokeContrastL1 && dmp <= oppositeMatchL1) {
          // Verify continuity along the perpendicular direction so isolated 1-px noise specks
          // can still be despeckled while continuous thin strokes and counters are protected.
          const pmIdx = ((y - vy) * width + (x - vx)) * 4;
          const ppIdx = ((y + vy) * width + (x + vx)) * 4;
          if (pxDist(cIdx, pmIdx) <= 72 || pxDist(cIdx, ppIdx) <= 72) {
            protect = true;
            break;
          }
        }
      }

      if (!protect && x >= 2 && y >= 2 && x < width - 2 && y < height - 2) {
        // Also guard 2-px narrow strokes/counters horizontally & vertically.
        for (let ai = 0; ai < 2; ai++) {
          const [ux, uy, vx, vy] = axes[ai];
          const m2 = ((y - 2 * uy) * width + (x - 2 * ux)) * 4;
          const p2 = ((y + 2 * uy) * width + (x + 2 * ux)) * 4;
          if (
            pxDist(cIdx, m2) >= strokeContrastL1 &&
            pxDist(cIdx, p2) >= strokeContrastL1 &&
            pxDist(m2, p2) <= oppositeMatchL1
          ) {
            const pmIdx = ((y - vy) * width + (x - vx)) * 4;
            const ppIdx = ((y + vy) * width + (x + vx)) * 4;
            if (pxDist(cIdx, pmIdx) <= 72 || pxDist(cIdx, ppIdx) <= 72) {
              protect = true;
              break;
            }
          }
        }
      }

      if (protect) mask[row + x] = 1;
    }
  }

  return mask;
}

/**
 * Y-guided YCbCr chroma ringing suppression (JPEG 4:2:0 safe, alpha-safe).
 * Smooths Cb/Cr strictly weighted by luma similarity |dY| and alpha coverage so
 * faint cyan/yellow ringing halos on flat backgrounds snap cleanly back to the
 * local plateau color, while distinct luma edges and flat colored shapes stay intact.
 * Preserves original alpha byte-for-byte.
 */
function applyAlphaSafeChromaCleanup(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  options: {
    radius: number;
    sigmaY: number;
    sigmaChroma: number;
    blend: number;
    alphaSafe: boolean;
    onlyNearEdgeDist?: Uint8Array;
    thinGuard?: Uint8Array;
    shouldCancel?: () => boolean;
  }
): Uint8ClampedArray {
  const out = cloneRgba(src);
  const { radius, sigmaY, sigmaChroma, blend, alphaSafe, onlyNearEdgeDist, thinGuard, shouldCancel } =
    options;
  const twoSigYSq = 2 * sigmaY * sigmaY;
  const twoSigCSq = 2 * sigmaChroma * sigmaChroma;
  const n = width * height;

  // Precompute luma and chroma planes in compact Float32Arrays (12 bytes/px total).
  const yPlane = new Float32Array(n);
  const cbPlane = new Float32Array(n);
  const crPlane = new Float32Array(n);
  const aPlane = new Float32Array(n);

  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const r = src[i];
    const g = src[i + 1];
    const b = src[i + 2];
    yPlane[p] = rgbToY(r, g, b);
    cbPlane[p] = rgbToCb(r, g, b);
    crPlane[p] = rgbToCr(r, g, b);
    aPlane[p] = src[i + 3] / 255;
  }

  // Precompute spatial weights.
  const win = radius * 2 + 1;
  const sigSpace = Math.max(1.0, radius * 0.85);
  const twoSigSpaceSq = 2 * sigSpace * sigSpace;
  const spaceLut = new Float32Array(win * win);
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      spaceLut[(dy + radius) * win + (dx + radius)] = Math.exp(
        -(dx * dx + dy * dy) / twoSigSpaceSq
      );
    }
  }

  // Compute local 4-neighbor luma Laplacian for quietness weighting: flat plateau
  // neighbors dominate ringing pixels so faint chroma halos relax back to pure neutral/plateau.
  const lapPlane = new Float32Array(n);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const p = row + x;
      const avgN = 0.25 * (yPlane[p - 1] + yPlane[p + 1] + yPlane[p - width] + yPlane[p + width]);
      lapPlane[p] = Math.abs(yPlane[p] - avgN);
    }
  }

  for (let y = 0; y < height; y++) {
    checkCancel(shouldCancel, y);
    const yMin = Math.max(0, y - radius);
    const yMax = Math.min(height - 1, y + radius);
    const row = y * width;

    for (let x = 0; x < width; x++) {
      const p = row + x;
      const cIdx = p * 4;
      const ca = aPlane[p];
      if (alphaSafe && ca < 0.02) continue;
      if (thinGuard && thinGuard[p] === 1) continue;
      if (onlyNearEdgeDist && onlyNearEdgeDist[p] > 12) continue;

      const cy = yPlane[p];
      const ccb = cbPlane[p];
      const ccr = crPlane[p];

      let sumCb = 0;
      let sumCr = 0;
      let sumW = 0;
      let quietSupport = 0;
      const xMin = Math.max(0, x - radius);
      const xMax = Math.min(width - 1, x + radius);

      for (let ny = yMin; ny <= yMax; ny++) {
        const sRow = (ny - y + radius) * win;
        const nRow = ny * width;
        for (let nx = xMin; nx <= xMax; nx++) {
          const np = nRow + nx;
          const na = aPlane[np];
          if (alphaSafe && na < 0.04) continue;
          const dy = yPlane[np] - cy;
          const dcb = cbPlane[np] - ccb;
          const dcr = crPlane[np] - ccr;
          const cDistSq = dcb * dcb + dcr * dcr;
          const wY = Math.exp(-(dy * dy) / twoSigYSq);
          if (wY < 0.02) continue;
          const wC = Math.exp(-cDistSq / twoSigCSq);
          if (wC < 0.01) continue;
          // Quiet neighbors carry higher authority than ringing neighbors.
          const quietW = 1 / (1 + lapPlane[np] * 0.25);
          const alphaW = alphaSafe ? na : 1;
          const w = spaceLut[sRow + (nx - x + radius)] * wY * wC * quietW * alphaW;
          sumCb += cbPlane[np] * w;
          sumCr += crPlane[np] * w;
          sumW += w;
          if (lapPlane[np] < 1.5) quietSupport += w;
        }
      }

      if (sumW <= 0 || quietSupport <= 0) continue;
      const targetCb = sumCb / sumW;
      const targetCr = sumCr / sumW;
      const deltaC = Math.hypot(targetCb - ccb, targetCr - ccr);
      // Skip pixels that already match their local plateau (zero drift on clean fills).
      if (deltaC < 0.45) continue;

      const outCb = ccb + (targetCb - ccb) * blend;
      const outCr = ccr + (targetCr - ccr) * blend;
      out[cIdx] = clampByte(ycbcrToR(cy, outCr));
      out[cIdx + 1] = clampByte(ycbcrToG(cy, outCb, outCr));
      out[cIdx + 2] = clampByte(ycbcrToB(cy, outCb));
      // Strictly preserve original alpha byte.
      out[cIdx + 3] = src[cIdx + 3];
    }
  }

  return out;
}

/**
 * Spatial edge-band ringing & mosquito artifact suppressor.
 * Targets ONLY pixels sitting within distance `1..bandRadius` of strong edges
 * (never on strong edges themselves, never on thin protected strokes/counters,
 * and never performing global white clipping).
 *
 * Uses quietness-weighted local plateau snapping in YCbCr so JPEG near-white
 * oscillations (#F3F9F9, #FBFBF2, #F2FBFC) collapse cleanly onto the adjacent
 * flat background plateau, while genuine flat near-white/cream shapes with
 * uniform interiors remain untouched.
 */
function applyEdgeBandRingingSuppression(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  edgeDist: Uint8Array,
  thinGuard: Uint8Array,
  options: {
    bandRadius: number;
    windowRadius: number;
    sigmaY: number;
    sigmaChroma: number;
    plateauSnapStrength: number;
    alphaSafe: boolean;
    shouldCancel?: () => boolean;
  }
): Uint8ClampedArray {
  const out = cloneRgba(src);
  const {
    bandRadius,
    windowRadius,
    sigmaY,
    sigmaChroma,
    plateauSnapStrength,
    alphaSafe,
    shouldCancel,
  } = options;
  const n = width * height;
  const yPlane = new Float32Array(n);
  const cbPlane = new Float32Array(n);
  const crPlane = new Float32Array(n);
  const aPlane = new Float32Array(n);
  const lapY = new Float32Array(n);
  const lapC = new Float32Array(n);

  for (let p = 0; p < n; p++) {
    const i = p * 4;
    yPlane[p] = rgbToY(src[i], src[i + 1], src[i + 2]);
    cbPlane[p] = rgbToCb(src[i], src[i + 1], src[i + 2]);
    crPlane[p] = rgbToCr(src[i], src[i + 1], src[i + 2]);
    aPlane[p] = src[i + 3] / 255;
  }

  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const p = row + x;
      lapY[p] = Math.abs(
        yPlane[p] - 0.25 * (yPlane[p - 1] + yPlane[p + 1] + yPlane[p - width] + yPlane[p + width])
      );
      const lcb = Math.abs(
        cbPlane[p] - 0.25 * (cbPlane[p - 1] + cbPlane[p + 1] + cbPlane[p - width] + cbPlane[p + width])
      );
      const lcr = Math.abs(
        crPlane[p] - 0.25 * (crPlane[p - 1] + crPlane[p + 1] + crPlane[p - width] + crPlane[p + width])
      );
      lapC[p] = Math.max(lcb, lcr);
    }
  }

  const twoSigYSq = 2 * sigmaY * sigmaY;
  const twoSigCSq = 2 * sigmaChroma * sigmaChroma;

  for (let y = 0; y < height; y++) {
    checkCancel(shouldCancel, y);
    const yMin = Math.max(0, y - windowRadius);
    const yMax = Math.min(height - 1, y + windowRadius);
    const row = y * width;

    for (let x = 0; x < width; x++) {
      const p = row + x;
      const dEdge = edgeDist[p];
      // Strictly operate inside the ringing band (1..bandRadius px from a strong edge),
      // never touching strong edge cores (dEdge === 0) or far flat interiors (dEdge > bandRadius).
      if (dEdge === 0 || dEdge > bandRadius) continue;
      if (thinGuard[p] === 1) continue;

      const ca = aPlane[p];
      if (alphaSafe && ca < 0.02) continue;

      const cy = yPlane[p];
      const ccb = cbPlane[p];
      const ccr = crPlane[p];

      // If this pixel sits in a completely flat, neutral, un-ringed patch with no nearby
      // difference, skip it immediately so crisp clean areas are bit-preserved.
      const xMin = Math.max(0, x - windowRadius);
      const xMax = Math.min(width - 1, x + windowRadius);

      let sumY = 0;
      let sumCb = 0;
      let sumCr = 0;
      let sumW = 0;
      let farQuietWeight = 0;
      let farQuietY = 0;
      let farQuietCb = 0;
      let farQuietCr = 0;
      let flatLikeSameNeighbors = 0;
      let totalEligible = 0;

      for (let ny = yMin; ny <= yMax; ny++) {
        const nRow = ny * width;
        for (let nx = xMin; nx <= xMax; nx++) {
          const np = nRow + nx;
          if (edgeDist[np] === 0) continue; // Do not bleed across strong edges!
          const na = aPlane[np];
          if (alphaSafe && na < 0.05) continue;

          const dy = yPlane[np] - cy;
          if (Math.abs(dy) > sigmaY * 2.2) continue;
          const dcb = cbPlane[np] - ccb;
          const dcr = crPlane[np] - ccr;
          const dCSq = dcb * dcb + dcr * dcr;
          if (dCSq > sigmaChroma * sigmaChroma * 4.5) continue;

          totalEligible++;
          if (Math.abs(dy) <= 2.2 && dCSq <= 4.5) {
            flatLikeSameNeighbors++;
          }

          const quietW = 1 / (1 + lapY[np] * 0.6 + lapC[np] * 0.8);
          const distFromSelf = Math.hypot(nx - x, ny - y);
          const spaceW = Math.exp(-(distFromSelf * distFromSelf) / (2 * windowRadius * windowRadius * 0.65));
          const rangeW = Math.exp(-(dy * dy) / twoSigYSq) * Math.exp(-dCSq / twoSigCSq);
          const alphaW = alphaSafe ? na : 1;
          const w = spaceW * rangeW * quietW * alphaW;

          sumY += yPlane[np] * w;
          sumCb += cbPlane[np] * w;
          sumCr += crPlane[np] * w;
          sumW += w;

          // Track the quieter flat plateau slightly further from the edge (same luminance band)
          // to cleanly eliminate oscillating JPEG ringing bands without global color clipping.
          if (edgeDist[np] > dEdge && lapY[np] < 1.8 && lapC[np] < 1.4) {
            const pw = quietW * alphaW * Math.exp(-(dy * dy) / (2 * 22 * 22));
            farQuietY += yPlane[np] * pw;
            farQuietCb += cbPlane[np] * pw;
            farQuietCr += crPlane[np] * pw;
            farQuietWeight += pw;
          }
        }
      }

      if (sumW <= 0) continue;

      // Protect genuinely flat, uniform interior patches (e.g. a real cream/near-white logo shape
      // whose pixels all agree and show zero oscillation).
      const localOsc = lapY[p] >= 1.2 || lapC[p] >= 1.0;
      const uniformSameRatio = totalEligible > 0 ? flatLikeSameNeighbors / totalEligible : 1;
      if (!localOsc && uniformSameRatio >= 0.72) continue;

      let targetY = sumY / sumW;
      let targetCb = sumCb / sumW;
      let targetCr = sumCr / sumW;

      // Blend gently toward the quieter flat plateau further away from the edge when this pixel
      // oscillates or diverges slightly from a strong uniform surrounding plateau.
      if (farQuietWeight > 0) {
        const qY = farQuietY / farQuietWeight;
        const qCb = farQuietCb / farQuietWeight;
        const qCr = farQuietCr / farQuietWeight;
        const distToPlateauY = Math.abs(qY - cy);
        const distToPlateauC = Math.hypot(qCb - ccb, qCr - ccr);
        const isSmallRingingDeviation =
          distToPlateauY <= 22 &&
          distToPlateauC <= 18 &&
          (localOsc || uniformSameRatio < 0.55);
        if (isSmallRingingDeviation) {
          const snap =
            plateauSnapStrength *
            (localOsc ? 1.0 : 0.72) *
            Math.max(0.25, 1 - uniformSameRatio * 0.65);
          targetY = targetY + (qY - targetY) * snap;
          targetCb = targetCb + (qCb - targetCb) * snap;
          targetCr = targetCr + (qCr - targetCr) * snap;
        }
      }

      const cIdx = p * 4;
      out[cIdx] = clampByte(ycbcrToR(targetY, targetCr));
      out[cIdx + 1] = clampByte(ycbcrToG(targetY, targetCb, targetCr));
      out[cIdx + 2] = clampByte(ycbcrToB(targetY, targetCb));
      out[cIdx + 3] = src[cIdx + 3];
    }
  }

  return out;
}

/**
 * Lightweight H.264-inspired 2-tap deblocking across 8x8 DCT boundaries.
 * Touches ONLY low-amplitude steps where both sides of the boundary are locally
 * flat, preventing softening of real object edges or legitimate shapes.
 */
function applyBlockBoundaryDeblock(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number,
  alphaSafe: boolean,
  shouldCancel?: () => boolean
): Uint8ClampedArray {
  const out = cloneRgba(src);
  if (width < 16 || height < 16) return out;
  const maxStep = 18;
  const maxSideGrad = 10;

  const canBlend = (i1: number, i2: number): boolean => {
    if (alphaSafe && (src[i1 + 3] < 220 || src[i2 + 3] < 220)) return false;
    return true;
  };

  const deblockPair = (p1: number, p0: number, q0: number, q1: number) => {
    if (!canBlend(p1, p0) || !canBlend(p0, q0) || !canBlend(q0, q1)) return;
    const yp0 = rgbToY(src[p0], src[p0 + 1], src[p0 + 2]);
    const yq0 = rgbToY(src[q0], src[q0 + 1], src[q0 + 2]);
    const boundaryJump = Math.abs(yp0 - yq0);
    if (boundaryJump < 0.8 || boundaryJump > maxStep) return;
    const gradP = Math.abs(rgbToY(src[p1], src[p1 + 1], src[p1 + 2]) - yp0);
    const gradQ = Math.abs(rgbToY(src[q1], src[q1 + 1], src[q1 + 2]) - yq0);
    if (gradP > maxSideGrad || gradQ > maxSideGrad) return;

    const k = strength * 0.35;
    for (let c = 0; c < 3; c++) {
      const d = (out[q0 + c] - out[p0 + c]) * k;
      out[p0 + c] = clampByte(out[p0 + c] + d);
      out[q0 + c] = clampByte(out[q0 + c] - d);
    }
  };

  // Vertical 8-px block edges
  for (let y = 0; y < height; y++) {
    checkCancel(shouldCancel, y);
    const row = y * width;
    for (let x = 8; x < width - 1; x += 8) {
      if (x - 2 < 0 || x + 1 >= width) continue;
      deblockPair(
        (row + x - 2) * 4,
        (row + x - 1) * 4,
        (row + x) * 4,
        (row + x + 1) * 4
      );
    }
  }

  // Horizontal 8-px block edges
  for (let y = 8; y < height - 1; y += 8) {
    checkCancel(shouldCancel, y);
    if (y - 2 < 0 || y + 1 >= height) continue;
    for (let x = 0; x < width; x++) {
      deblockPair(
        ((y - 2) * width + x) * 4,
        ((y - 1) * width + x) * 4,
        (y * width + x) * 4,
        ((y + 1) * width + x) * 4
      );
    }
  }

  return out;
}

/**
 * Premultiplied-alpha selective 3x3 outlier despeckle.
 * Removes isolated 1-px noise/mosquito specks (<= 1 similar 8-neighbor) while
 * leaving thin continuous strokes, sharp corners, and original alpha untouched.
 */
function applyAlphaSafeOutlierDespeckle(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  thinGuard: Uint8Array,
  distThreshold: number,
  alphaSafe: boolean,
  shouldCancel?: () => boolean
): Uint8ClampedArray {
  const out = cloneRgba(src);
  if (width < 3 || height < 3) return out;
  const distSqLimit = distThreshold * distThreshold;
  const rs = new Float32Array(9);
  const gs = new Float32Array(9);
  const bs = new Float32Array(9);

  const sortArr = (arr: Float32Array, count: number) => {
    for (let i = 1; i < count; i++) {
      const v = arr[i];
      let j = i - 1;
      while (j >= 0 && arr[j] > v) {
        arr[j + 1] = arr[j];
        j--;
      }
      arr[j + 1] = v;
    }
  };

  for (let y = 1; y < height - 1; y++) {
    checkCancel(shouldCancel, y);
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const p = row + x;
      if (thinGuard[p] === 1) continue;
      const cIdx = p * 4;
      const ca = src[cIdx + 3];
      if (alphaSafe && ca < 20) continue;

      const cp = ca / 255;
      const cr = src[cIdx] * (alphaSafe ? cp : 1);
      const cg = src[cIdx + 1] * (alphaSafe ? cp : 1);
      const cb = src[cIdx + 2] * (alphaSafe ? cp : 1);

      let similar = 0;
      let validCount = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const nRow = (y + dy) * width;
        for (let dx = -1; dx <= 1; dx++) {
          const nIdx = (nRow + x + dx) * 4;
          const na = src[nIdx + 3];
          if (alphaSafe && na < 20) continue;
          const np = alphaSafe ? na / 255 : 1;
          const nr = src[nIdx];
          const ng = src[nIdx + 1];
          const nb = src[nIdx + 2];
          rs[validCount] = nr * np;
          gs[validCount] = ng * np;
          bs[validCount] = nb * np;
          validCount++;

          if (dx !== 0 || dy !== 0) {
            const dr = nr * np - cr;
            const dg = ng * np - cg;
            const db = nb * np - cb;
            if (dr * dr + dg * dg + db * db <= distSqLimit) {
              similar++;
            }
          }
        }
      }

      if (validCount >= 5 && similar <= 1) {
        sortArr(rs, validCount);
        sortArr(gs, validCount);
        sortArr(bs, validCount);
        const mid = validCount >> 1;
        // Convert back from premultiplied using local visible alpha ratio (avoid div-by-zero).
        const denom = alphaSafe ? Math.max(0.08, cp) : 1;
        out[cIdx] = clampByte(rs[mid] / denom);
        out[cIdx + 1] = clampByte(gs[mid] / denom);
        out[cIdx + 2] = clampByte(bs[mid] / denom);
        out[cIdx + 3] = ca;
      }
    }
  }

  return out;
}

/**
 * Premultiplied-alpha edge-aware bilateral filter in RGB/luma space.
 * Hidden RGB inside transparent pixels (`a = 0`) never bleeds into visible
 * edges, and original alpha is preserved verbatim.
 */
function applyAlphaSafeBilateral(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  options: {
    radius: number;
    sigmaSpace: number;
    sigmaColor: number;
    blend: number;
    alphaSafe: boolean;
    thinGuard?: Uint8Array;
    shouldCancel?: () => boolean;
  }
): Uint8ClampedArray {
  const out = cloneRgba(src);
  const { radius, sigmaSpace, sigmaColor, blend, alphaSafe, thinGuard, shouldCancel } = options;
  const twoSigSpaceSq = 2 * sigmaSpace * sigmaSpace;
  const twoSigColorSq = 2 * sigmaColor * sigmaColor;
  const win = radius * 2 + 1;

  const spaceLut = new Float32Array(win * win);
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      spaceLut[(dy + radius) * win + (dx + radius)] = Math.exp(
        -(dx * dx + dy * dy) / twoSigSpaceSq
      );
    }
  }

  for (let y = 0; y < height; y++) {
    checkCancel(shouldCancel, y);
    const yMin = Math.max(0, y - radius);
    const yMax = Math.min(height - 1, y + radius);
    const row = y * width;

    for (let x = 0; x < width; x++) {
      const p = row + x;
      const cIdx = p * 4;
      const ca = src[cIdx + 3];
      if (alphaSafe && ca < 4) {
        // Keep fully transparent pixel RGB clean without altering alpha.
        out[cIdx + 3] = ca;
        continue;
      }
      if (thinGuard && thinGuard[p] === 1) continue;

      const cr = src[cIdx];
      const cg = src[cIdx + 1];
      const cb = src[cIdx + 2];

      let sumPR = 0;
      let sumPG = 0;
      let sumPB = 0;
      let sumPA = 0;
      let sumW = 0;

      const xMin = Math.max(0, x - radius);
      const xMax = Math.min(width - 1, x + radius);

      for (let ny = yMin; ny <= yMax; ny++) {
        const sRow = (ny - y + radius) * win;
        const nRow = ny * width;
        for (let nx = xMin; nx <= xMax; nx++) {
          const nIdx = (nRow + nx) * 4;
          const na = src[nIdx + 3];
          if (alphaSafe && na < 8) continue;

          const nr = src[nIdx];
          const ng = src[nIdx + 1];
          const nb = src[nIdx + 2];
          const dr = nr - cr;
          const dg = ng - cg;
          const db = nb - cb;
          const colorDistSq = dr * dr + dg * dg + db * db;
          const alphaNorm = alphaSafe ? na / 255 : 1;
          const w =
            spaceLut[sRow + (nx - x + radius)] *
            Math.exp(-colorDistSq / twoSigColorSq) *
            alphaNorm;

          sumPR += nr * alphaNorm * w;
          sumPG += ng * alphaNorm * w;
          sumPB += nb * alphaNorm * w;
          sumPA += alphaNorm * w;
          sumW += w;
        }
      }

      if (sumW <= 0 || sumPA <= 0) continue;
      const filtR = sumPR / sumPA;
      const filtG = sumPG / sumPA;
      const filtB = sumPB / sumPA;
      out[cIdx] = clampByte(cr + (filtR - cr) * blend);
      out[cIdx + 1] = clampByte(cg + (filtG - cg) * blend);
      out[cIdx + 2] = clampByte(cb + (filtB - cb) * blend);
      out[cIdx + 3] = ca;
    }
  }

  return out;
}

/**
 * Ensures fully transparent pixels (`a === 0`) have zeroed RGB in the output
 * buffer so downstream filters/quantizers cannot bleed hidden garbage color.
 */
function sanitizeFullyTransparentRgb(buf: Uint8ClampedArray): void {
  for (let i = 0; i + 3 < buf.length; i += 4) {
    if (buf[i + 3] === 0) {
      buf[i] = 0;
      buf[i + 1] = 0;
      buf[i + 2] = 0;
    }
  }
}

/**
 * Stage 2C: Enhanced alpha-safe thin-detail guard inspired by `thinRidges.ts`
 * (read-only reference — never modifies `thinRidges.ts`).
 *
 * Extends Stage 2B's `buildThinDetailGuardMask` to protect:
 * 1. Faint 0.6–1.5 px anti-aliased strokes (contrast L1 >= 30) with tangent continuity.
 * 2. Short legitimate features (`< 10 px`) such as eye glints, mouth lines, serif tips,
 *    and diacritics that chain-length filters ignore.
 * 3. Transparent/semi-transparent artwork edges (`alpha < 220`) via premultiplied L1 + alpha.
 */
function buildEnhancedThinDetailMask(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  alphaSafe: boolean,
  shouldCancel?: () => boolean
): Uint8Array {
  const mask = buildThinDetailGuardMask(src, width, height, 60, 56);
  if (width < 5 || height < 5) return mask;

  const pxDist = (i1: number, i2: number): number => {
    const a1 = src[i1 + 3];
    const a2 = src[i2 + 3];
    if (alphaSafe && a1 < 16 && a2 < 16) return 0;
    const p1 = alphaSafe ? a1 / 255 : 1;
    const p2 = alphaSafe ? a2 / 255 : 1;
    return (
      Math.abs(src[i1] * p1 - src[i2] * p2) +
      Math.abs(src[i1 + 1] * p1 - src[i2 + 1] * p2) +
      Math.abs(src[i1 + 2] * p1 - src[i2 + 2] * p2) +
      (alphaSafe ? Math.abs(a1 - a2) : 0)
    );
  };

  const axes: ReadonlyArray<readonly [number, number, number, number]> = [
    [1, 0, 0, 1],
    [0, 1, 1, 0],
    [1, 1, 1, -1],
    [1, -1, 1, 1],
  ];

  // Faint AA 0.6–1.5 px ridges (require continuous tangent neighbor within 40 L1).
  for (let y = 1; y < height - 1; y++) {
    checkCancel(shouldCancel, y);
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const p = row + x;
      if (mask[p] === 1) continue;
      const cIdx = p * 4;
      if (alphaSafe && src[cIdx + 3] < 20) continue;

      let protect = false;
      for (let ai = 0; ai < axes.length; ai++) {
        const [ux, uy, vx, vy] = axes[ai];
        const mIdx = ((y - uy) * width + (x - ux)) * 4;
        const pIdx = ((y + uy) * width + (x + ux)) * 4;
        const dm = pxDist(cIdx, mIdx);
        const dp = pxDist(cIdx, pIdx);
        const dmp = pxDist(mIdx, pIdx);
        if (dm >= 30 && dp >= 30 && dmp <= 38) {
          const pmIdx = ((y - vy) * width + (x - vx)) * 4;
          const ppIdx = ((y + vy) * width + (x + vx)) * 4;
          // Require both sides of tangent or strong single-side continuity for line endpoints.
          const tm = pxDist(cIdx, pmIdx);
          const tp = pxDist(cIdx, ppIdx);
          if ((tm <= 40 && tp <= 40) || ((tm <= 26 || tp <= 26) && Math.min(dm, dp) >= 42)) {
            protect = true;
            break;
          }
        }
      }
      if (protect) mask[p] = 1;
    }
  }

  // Short (< 10 px) high-contrast compact details (eye dots, mouth tips, diacritics).
  // Require >= 2 agreeing pixels in 3x3 contrasting strongly against outer 5x5 ring
  // so isolated 1-px noise specks remain eligible for despeckle.
  const ringOffsets: ReadonlyArray<readonly [number, number]> = [
    [-2, -2], [0, -2], [2, -2],
    [-2, 0],           [2, 0],
    [-2, 2],  [0, 2],  [2, 2],
  ];
  for (let y = 2; y < height - 2; y++) {
    checkCancel(shouldCancel, y);
    const row = y * width;
    for (let x = 2; x < width - 2; x++) {
      const p = row + x;
      if (mask[p] === 1) continue;
      const cIdx = p * 4;
      if (alphaSafe && src[cIdx + 3] < 32) continue;

      let similar3 = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nIdx = ((y + dy) * width + (x + dx)) * 4;
          if (pxDist(cIdx, nIdx) <= 44) similar3++;
        }
      }
      if (similar3 < 1 || similar3 > 5) continue;

      let contrastingRing = 0;
      for (let ri = 0; ri < ringOffsets.length; ri++) {
        const [dx, dy] = ringOffsets[ri];
        const rIdx = ((y + dy) * width + (x + dx)) * 4;
        if (pxDist(cIdx, rIdx) >= 78) contrastingRing++;
      }
      if (contrastingRing >= 6) {
        mask[p] = 1;
      }
    }
  }

  return mask;
}

/**
 * Stage 2C: Hole & letter-counter guard mask (targets `A, B, D, O, P, R, Q`,
 * small enclosed holes, and narrow inter-object gaps).
 *
 * Uses bounded 4-cardinal + 2-diagonal ray probes to detect pixels sitting inside
 * a narrow contrasting enclosure without performing heavy global flood-fills.
 * Alpha-safe: operates on premultiplied luminance and preserves alpha semantics.
 */
function buildHoleCounterGuardMask(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  alphaSafe: boolean,
  maxRadius: number,
  shouldCancel?: () => boolean
): Uint8Array {
  const n = width * height;
  const mask = new Uint8Array(n);
  if (width < 5 || height < 5) return mask;

  const yPlane = new Float32Array(n);
  const aPlane = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    const a = alphaSafe ? src[i + 3] / 255 : 1;
    aPlane[p] = a;
    yPlane[p] = rgbToY(src[i], src[i + 1], src[i + 2]);
  }

  const dirs: ReadonlyArray<readonly [number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  const minWallContrast = 52;

  for (let y = 1; y < height - 1; y++) {
    checkCancel(shouldCancel, y);
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const p = row + x;
      if (alphaSafe && aPlane[p] < 0.08) continue;
      const cy = yPlane[p];

      let hitsLighterWall = 0;
      let hitsDarkerWall = 0;
      let spanX = 0;
      let spanY = 0;
      const hitDist: number[] = [0, 0, 0, 0];
      const hitSign: number[] = [0, 0, 0, 0];

      for (let di = 0; di < 4; di++) {
        const [dx, dy] = dirs[di];
        for (let step = 1; step <= maxRadius; step++) {
          const nx = x + dx * step;
          const ny = y + dy * step;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) break;
          const np = ny * width + nx;
          if (alphaSafe && aPlane[np] < 0.08) {
            if (cy < 120) {
              hitDist[di] = step;
              hitSign[di] = 1;
              hitsLighterWall++;
            }
            break;
          }
          const diff = yPlane[np] - cy;
          if (diff <= -minWallContrast) {
            hitDist[di] = step;
            hitSign[di] = -1;
            hitsDarkerWall++;
            break;
          }
          if (diff >= minWallContrast) {
            hitDist[di] = step;
            hitSign[di] = 1;
            hitsLighterWall++;
            break;
          }
        }
      }

      const isLightCounter = hitsDarkerWall >= 3 && hitsLighterWall === 0;
      const isDarkHole = hitsLighterWall >= 3 && hitsDarkerWall === 0;
      if (isLightCounter || isDarkHole) {
        spanX = hitDist[0] + hitDist[1];
        spanY = hitDist[2] + hitDist[3];
        if (Math.max(spanX, spanY) <= maxRadius * 2 && (hitDist[0] > 0 || hitDist[2] > 0)) {
          // Confirm it is not an isolated 1-px noise speck: require at least 1 similar neighbor
          // or tight bounding enclosure (narrow counter width <= 6 px).
          let similar = 0;
          for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
              if (ox === 0 && oy === 0) continue;
              const np = (y + oy) * width + (x + ox);
              if (Math.abs(yPlane[np] - cy) <= 34) similar++;
            }
          }
          if (similar >= 1 || Math.min(spanX, spanY) <= 6) {
            mask[p] = 1;
          }
        }
      } else if (
        (hitSign[0] === -1 && hitSign[1] === -1 && hitDist[0] + hitDist[1] <= 10) ||
        (hitSign[2] === -1 && hitSign[3] === -1 && hitDist[2] + hitDist[3] <= 10)
      ) {
        // Narrow gap between two dark letter strokes (e.g. 'R', 'A', 'B' tight counters/apertures).
        if (cy >= 170) {
          mask[p] = 1;
        }
      }
    }
  }

  return mask;
}

/**
 * Stage 2C: Targeted JPEG counter-interior ringing cleanup.
 *
 * Inside narrow letter counters (`A, B, D, O, P, R, Q, a, e, o, p, d, b, g`),
 * Stage 2B's `thinGuard` intentionally protects pixels sandwiched between two
 * dark strokes — which unfortunately also shielded trapped near-white JPEG
 * mosquito specks inside `huruf_jpeg70` (leaving ghost shapes and extra noise holes).
 *
 * This pass ONLY relaxes light/near-plateau ringing pixels strictly INSIDE
 * `holeGuard` back toward the dominant quiet background plateau color sampled
 * from flat exterior regions of the same luminance band. It NEVER touches dark
 * stroke ink, NEVER closes a real letter hole, and skips clean/non-JPEG inputs.
 */
function applyCounterInteriorRingingCleanup(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  holeGuard: Uint8Array,
  alphaSafe: boolean,
  strength: number,
  shouldCancel?: () => boolean
): Uint8ClampedArray {
  const out = cloneRgba(src);
  const n = width * height;
  if (width < 5 || height < 5) return out;

  // Estimate dominant quiet background plateau color (e.g. #FFFFFF on white-backed typography).
  // Sample border/quiet pixels with low local luma variance to avoid touching cream/colored fills.
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let countBg = 0;
  const step = Math.max(1, Math.floor(Math.sqrt(n / 4096)));

  for (let y = 1; y < height - 1; y += step) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += step) {
      const p = row + x;
      if (holeGuard[p] === 1) continue;
      const i = p * 4;
      if (alphaSafe && src[i + 3] < 245) continue;
      const r = src[i];
      const g = src[i + 1];
      const b = src[i + 2];
      const y0 = rgbToY(r, g, b);
      if (y0 < 236) continue;
      const ir = (p + 1) * 4;
      const il = (p - 1) * 4;
      const id = (p + width) * 4;
      const iu = (p - width) * 4;
      const maxDiff = Math.max(
        Math.abs(r - src[ir]) + Math.abs(g - src[ir + 1]) + Math.abs(b - src[ir + 2]),
        Math.abs(r - src[il]) + Math.abs(g - src[il + 1]) + Math.abs(b - src[il + 2]),
        Math.abs(r - src[id]) + Math.abs(g - src[id + 1]) + Math.abs(b - src[id + 2]),
        Math.abs(r - src[iu]) + Math.abs(g - src[iu + 1]) + Math.abs(b - src[iu + 2])
      );
      if (maxDiff <= 6) {
        sumR += r;
        sumG += g;
        sumB += b;
        countBg++;
      }
    }
  }

  // Only proceed if there is a clear, quiet, near-white plateau background.
  if (countBg < 24) return out;
  const bgR = sumR / countBg;
  const bgG = sumG / countBg;
  const bgB = sumB / countBg;
  const bgY = rgbToY(bgR, bgG, bgB);
  const bgCb = rgbToCb(bgR, bgG, bgB);
  const bgCr = rgbToCr(bgR, bgG, bgB);

  for (let y = 1; y < height - 1; y++) {
    checkCancel(shouldCancel, y);
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const p = row + x;
      if (holeGuard[p] !== 1) continue;
      const i = p * 4;
      const a = src[i + 3];
      if (alphaSafe && a < 240) continue;

      const r = src[i];
      const g = src[i + 1];
      const b = src[i + 2];
      const cy = rgbToY(r, g, b);
      const ccb = rgbToCb(r, g, b);
      const ccr = rgbToCr(r, g, b);

      const dY = bgY - cy;
      const dC = Math.hypot(ccb - bgCb, ccr - bgCr);

      // Strictly target light ringing pixels sitting close to the background plateau
      // (never dark ink strokes, never mid-tone anti-aliasing sitting directly inside a crisp stroke,
      // and never saturated real foreground fills like yellow/cream/blue).
      if (dY < 1.5 || dY > 40 || dC > 18) continue;

      // Skip if this pixel is a genuinely strong darker anti-aliased edge adjacent to solid dark ink
      // AND sits on a clean monotonic ramp (preserve glyph stroke width).
      const yL = rgbToY(src[i - 4], src[i - 3], src[i - 2]);
      const yR = rgbToY(src[i + 4], src[i + 5], src[i + 6]);
      const yU = rgbToY(src[(p - width) * 4], src[(p - width) * 4 + 1], src[(p - width) * 4 + 2]);
      const yD = rgbToY(src[(p + width) * 4], src[(p + width) * 4 + 1], src[(p + width) * 4 + 2]);
      const minN = Math.min(yL, yR, yU, yD);
      const maxN = Math.max(yL, yR, yU, yD);

      const isIsolatedCounterDip =
        (cy < yL - 2 && cy < yR - 2) ||
        (cy < yU - 2 && cy < yD - 2) ||
        (dY <= 26 && dC >= 2.2) ||
        (dY <= 22 && maxN >= bgY - 8 && minN >= bgY - 46);

      if (!isIsolatedCounterDip) continue;

      // Stronger pull for faint near-white ringing specks (<= 22 Y from bg), gentler for borderline pixels.
      const k = dY <= 22 ? strength : strength * 0.55;
      out[i] = clampByte(r + (bgR - r) * k);
      out[i + 1] = clampByte(g + (bgG - g) * k);
      out[i + 2] = clampByte(b + (bgB - b) * k);
      out[i + 3] = a;
    }
  }

  return out;
}

/**
 * Stage 2C: Selective Anti-Aliasing Edge Reconstruction.
 *
 * Refines genuine 1–2 px monotonic AA ramps between two stable opposing plateaus
 * without creating false colors, blurring sharp corners, narrowing counters,
 * eroding thin lines, or amplifying JPEG ringing.
 *
 * Always projects strictly onto the observed opposing FG–BG chord and clamps
 * per-channel results to `[min3x3, max3x3]`.
 */
function applySelectiveAaReconstruction(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  options: {
    strength: number;
    alphaSafe: boolean;
    thinGuard: Uint8Array;
    holeGuard: Uint8Array;
    cornerGuardStrength: number;
    minPlateauContrast: number;
    shouldCancel?: () => boolean;
  }
): Uint8ClampedArray {
  const out = cloneRgba(src);
  if (width < 5 || height < 5 || options.strength <= 0) return out;
  const {
    strength,
    alphaSafe,
    thinGuard,
    holeGuard,
    cornerGuardStrength,
    minPlateauContrast,
    shouldCancel,
  } = options;

  const n = width * height;
  const yPlane = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    yPlane[p] = rgbToY(src[i], src[i + 1], src[i + 2]);
  }

  for (let y = 2; y < height - 2; y++) {
    checkCancel(shouldCancel, y);
    const row = y * width;
    for (let x = 2; x < width - 2; x++) {
      const p = row + x;
      if (thinGuard[p] === 1 || holeGuard[p] === 1) continue;
      const cIdx = p * 4;
      const ca = src[cIdx + 3];
      if (alphaSafe && ca < 24) continue;

      const cy = yPlane[p];
      let minY = cy;
      let maxY = cy;
      let minR = src[cIdx];
      let maxR = src[cIdx];
      let minG = src[cIdx + 1];
      let maxG = src[cIdx + 1];
      let minB = src[cIdx + 2];
      let maxB = src[cIdx + 2];
      let visibleCount = 0;

      for (let dy = -1; dy <= 1; dy++) {
        const nRow = (y + dy) * width;
        for (let dx = -1; dx <= 1; dx++) {
          const np = nRow + x + dx;
          const ni = np * 4;
          if (alphaSafe && src[ni + 3] < 24) continue;
          visibleCount++;
          const ny = yPlane[np];
          if (ny < minY) minY = ny;
          if (ny > maxY) maxY = ny;
          const nr = src[ni];
          const ng = src[ni + 1];
          const nb = src[ni + 2];
          if (nr < minR) minR = nr;
          if (nr > maxR) maxR = nr;
          if (ng < minG) minG = ng;
          if (ng > maxG) maxG = ng;
          if (nb < minB) minB = nb;
          if (nb > maxB) maxB = nb;
        }
      }

      if (visibleCount < 6) continue;
      const rangeY = maxY - minY;
      // Skip flat fills and ultra-low contrast regions (keeps CLEAN_LOGO flat interiors untouched).
      if (rangeY < minPlateauContrast) continue;
      // Only touch genuine interior transition pixels strictly between opposing plateaus.
      if (cy <= minY + 5 || cy >= maxY - 5) continue;

      // Determine dominant gradient axis (Sobel-like 3x3) and check sharp-corner curvature.
      const yNW = yPlane[(y - 1) * width + x - 1];
      const yN = yPlane[(y - 1) * width + x];
      const yNE = yPlane[(y - 1) * width + x + 1];
      const yW = yPlane[row + x - 1];
      const yE = yPlane[row + x + 1];
      const ySW = yPlane[(y + 1) * width + x - 1];
      const yS = yPlane[(y + 1) * width + x];
      const ySE = yPlane[(y + 1) * width + x + 1];

      const gx = -yNW + yNE - 2 * yW + 2 * yE - ySW + ySE;
      const gy = -yNW - 2 * yN - yNE + ySW + 2 * yS + ySE;
      const gMag = Math.hypot(gx, gy);
      if (gMag < minPlateauContrast * 1.4) continue;

      // Sharp corner guard: when both orthogonal second-order transitions spike together
      // (L-corners, serif vertices, acute tips), keep pixel untouched so corners stay crisp.
      const crossH = Math.abs(yW - cy) + Math.abs(yE - cy);
      const crossV = Math.abs(yN - cy) + Math.abs(yS - cy);
      const minAxisActivity = Math.min(crossH, crossV);
      const maxAxisActivity = Math.max(crossH, crossV);
      const isoRatio = maxAxisActivity > 0 ? minAxisActivity / maxAxisActivity : 0;
      const absDiffDiag1 = Math.abs(yNW - ySE);
      const absDiffDiag2 = Math.abs(yNE - ySW);
      const diagAniso =
        Math.max(absDiffDiag1, absDiffDiag2) > 0
          ? Math.min(absDiffDiag1, absDiffDiag2) / Math.max(absDiffDiag1, absDiffDiag2)
          : 0;
      if (isoRatio > 0.62 * cornerGuardStrength && diagAniso > 0.58 * cornerGuardStrength) {
        continue;
      }

      // Sample opposing anchors 2 px along dominant gradient axis (normal to the edge).
      const ux = gx / gMag;
      const uy = gy / gMag;
      const sx = Math.round(ux * 2);
      const sy = Math.round(uy * 2);
      if (sx === 0 && sy === 0) continue;

      const p1x = x - sx;
      const p1y = y - sy;
      const p2x = x + sx;
      const p2y = y + sy;
      const i1 = (p1y * width + p1x) * 4;
      const i2 = (p2y * width + p2x) * 4;
      if (alphaSafe && (src[i1 + 3] < 24 || src[i2 + 3] < 24)) continue;

      const y1 = yPlane[p1y * width + p1x];
      const y2 = yPlane[p2y * width + p2x];
      const span = y2 - y1;
      if (Math.abs(span) < minPlateauContrast) continue;

      // Reject non-monotonic ramps (typical of JPEG ringing overshoot/undershoot).
      const yLow = Math.min(y1, y2);
      const yHigh = Math.max(y1, y2);
      if (cy < yLow - 1 || cy > yHigh + 1) continue;

      // Require stability along tangent direction on both anchor sides to confirm true edge vs ringing.
      const tx = Math.abs(sx) >= Math.abs(sy) ? 0 : 1;
      const ty = Math.abs(sx) >= Math.abs(sy) ? 1 : 0;
      const p1tM = yPlane[Math.max(0, Math.min(height - 1, p1y - ty)) * width + Math.max(0, Math.min(width - 1, p1x - tx))];
      const p1tP = yPlane[Math.max(0, Math.min(height - 1, p1y + ty)) * width + Math.max(0, Math.min(width - 1, p1x + tx))];
      const p2tM = yPlane[Math.max(0, Math.min(height - 1, p2y - ty)) * width + Math.max(0, Math.min(width - 1, p2x - tx))];
      const p2tP = yPlane[Math.max(0, Math.min(height - 1, p2y + ty)) * width + Math.max(0, Math.min(width - 1, p2x + tx))];
      const sideVar = Math.max(
        Math.abs(p1tM - y1),
        Math.abs(p1tP - y1),
        Math.abs(p2tM - y2),
        Math.abs(p2tP - y2)
      );
      // Unstable oscillating plateaus indicate JPEG ringing or texture — skip safely.
      if (sideVar > Math.max(20, Math.abs(span) * 0.28)) continue;

      // Project center onto observed FG–BG chord (guarantees zero false colors invented).
      const tRaw = (cy - y1) / span;
      if (tRaw < 0.08 || tRaw > 0.92) continue;

      // Soft-S contrast tightening strictly within the monotonic ramp band.
      const tSmooth = tRaw * tRaw * (3 - 2 * tRaw);
      const tNew = tRaw + (tSmooth - tRaw) * strength;

      // Blend in premultiplied RGB toward the chord-projected reconstruction.
      const rChord = src[i1] + tNew * (src[i2] - src[i1]);
      const gChord = src[i1 + 1] + tNew * (src[i2 + 1] - src[i1 + 1]);
      const bChord = src[i1 + 2] + tNew * (src[i2 + 2] - src[i1 + 2]);

      const blend = Math.min(0.65, strength * 0.75);
      const candR = src[cIdx] + (rChord - src[cIdx]) * blend;
      const candG = src[cIdx + 1] + (gChord - src[cIdx + 1]) * blend;
      const candB = src[cIdx + 2] + (bChord - src[cIdx + 2]) * blend;

      // Strict [min3x3, max3x3] clamp prevents any overshoot or halo creation.
      const nextR = Math.max(minR, Math.min(maxR, clampByte(candR)));
      const nextG = Math.max(minG, Math.min(maxG, clampByte(candG)));
      const nextB = Math.max(minB, Math.min(maxB, clampByte(candB)));

      // Ignore sub-LSB churn so already-clean edges stay unchanged.
      const delta =
        Math.abs(nextR - src[cIdx]) +
        Math.abs(nextG - src[cIdx + 1]) +
        Math.abs(nextB - src[cIdx + 2]);
      if (delta < 3) continue;

      out[cIdx] = nextR;
      out[cIdx + 1] = nextG;
      out[cIdx + 2] = nextB;
      out[cIdx + 3] = ca;
    }
  }

  return out;
}

/**
 * Stage 2C: Edge-Aware Selective Sharpening.
 *
 * Parameters:
 * - `sharpening_strength` (0..1): unsharp gain multiplier.
 * - `edge_threshold` (0..120): minimum local luma gradient to trigger sharpening.
 * - `halo_protection` (0..1): suppresses sharpening near ringing / oscillating plateaus.
 * - `max_deviation` (0..64): hard cap on per-channel adjustment magnitude.
 *
 * HARD INVARIANT: every modified RGB channel is strictly clamped to `[min3x3, max3x3]`
 * computed across visible pixels in the local 3x3 neighborhood, making overshoot halos
 * mathematically impossible. Original alpha is preserved verbatim.
 */
function applyEdgeAwareSharpening(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  options: {
    sharpening_strength: number;
    edge_threshold: number;
    halo_protection: number;
    max_deviation: number;
    alphaSafe: boolean;
    thinGuard: Uint8Array;
    holeGuard: Uint8Array;
    shouldCancel?: () => boolean;
  }
): Uint8ClampedArray {
  const out = cloneRgba(src);
  const {
    sharpening_strength,
    edge_threshold,
    halo_protection,
    max_deviation,
    alphaSafe,
    thinGuard,
    holeGuard,
    shouldCancel,
  } = options;
  if (width < 3 || height < 3 || sharpening_strength <= 0 || max_deviation <= 0) {
    return out;
  }

  const n = width * height;
  const yPlane = new Float32Array(n);
  const lapY = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    yPlane[p] = rgbToY(src[i], src[i + 1], src[i + 2]);
  }
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const p = row + x;
      lapY[p] = Math.abs(
        yPlane[p] - 0.25 * (yPlane[p - 1] + yPlane[p + 1] + yPlane[p - width] + yPlane[p + width])
      );
    }
  }

  // 3x3 Gaussian blur kernel weights (sum = 16).
  const k = [1, 2, 1, 2, 4, 2, 1, 2, 1];

  for (let y = 1; y < height - 1; y++) {
    checkCancel(shouldCancel, y);
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const p = row + x;
      // Avoid thickening/eroding delicate thin strokes or closing letter counters.
      if (holeGuard[p] === 1) continue;
      const cIdx = p * 4;
      const ca = src[cIdx + 3];
      if (alphaSafe && ca < 24) continue;

      let minR = src[cIdx];
      let maxR = src[cIdx];
      let minG = src[cIdx + 1];
      let maxG = src[cIdx + 1];
      let minB = src[cIdx + 2];
      let maxB = src[cIdx + 2];
      let minY = yPlane[p];
      let maxY = yPlane[p];

      let blurR = 0;
      let blurG = 0;
      let blurB = 0;
      let wSum = 0;
      let ringSum = 0;
      let ringCount = 0;

      let ki = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const nRow = (y + dy) * width;
        for (let dx = -1; dx <= 1; dx++) {
          const w = k[ki++];
          const np = nRow + x + dx;
          const ni = np * 4;
          const na = src[ni + 3];
          if (alphaSafe && na < 24) continue;
          const nr = src[ni];
          const ng = src[ni + 1];
          const nb = src[ni + 2];
          const ny = yPlane[np];
          if (nr < minR) minR = nr;
          if (nr > maxR) maxR = nr;
          if (ng < minG) minG = ng;
          if (ng > maxG) maxG = ng;
          if (nb < minB) minB = nb;
          if (nb > maxB) maxB = nb;
          if (ny < minY) minY = ny;
          if (ny > maxY) maxY = ny;

          const aw = alphaSafe ? w * (na / 255) : w;
          blurR += nr * aw;
          blurG += ng * aw;
          blurB += nb * aw;
          wSum += aw;
          if (dx !== 0 || dy !== 0) {
            ringSum += lapY[np];
            ringCount++;
          }
        }
      }

      if (wSum <= 0) continue;
      const localContrastY = maxY - minY;
      // Only sharpen pixels sitting on a meaningful edge above edge_threshold.
      if (localContrastY < edge_threshold) continue;

      // Halo protection: dampen sharpening near oscillating ringing bands or extreme peaks.
      const meanNeighborLap = ringCount > 0 ? ringSum / ringCount : 0;
      const ringingRisk = Math.min(1, Math.max(0, (meanNeighborLap - 3) / 14));
      const thinScale = thinGuard[p] === 1 ? 0.35 : 1.0;
      const edgeGate = Math.min(1, (localContrastY - edge_threshold) / Math.max(12, edge_threshold));
      const gain =
        sharpening_strength *
        edgeGate *
        thinScale *
        (1 - halo_protection * ringingRisk);
      if (gain <= 0.02) continue;

      const avgR = blurR / wSum;
      const avgG = blurG / wSum;
      const avgB = blurB / wSum;

      // Apply per-channel clamped unsharp delta, bounded by both max_deviation and [min3x3, max3x3].
      const dR = Math.max(-max_deviation, Math.min(max_deviation, (src[cIdx] - avgR) * gain));
      const dG = Math.max(-max_deviation, Math.min(max_deviation, (src[cIdx + 1] - avgG) * gain));
      const dB = Math.max(-max_deviation, Math.min(max_deviation, (src[cIdx + 2] - avgB) * gain));

      out[cIdx] = Math.max(minR, Math.min(maxR, clampByte(src[cIdx] + dR)));
      out[cIdx + 1] = Math.max(minG, Math.min(maxG, clampByte(src[cIdx + 1] + dG)));
      out[cIdx + 2] = Math.max(minB, Math.min(maxB, clampByte(src[cIdx + 2] + dB)));
      out[cIdx + 3] = ca;
    }
  }

  return out;
}

function pickSecondaryProfile(
  analysis: ImageAnalysisResult
): ImageAnalysisProfile | null {
  if (analysis.classification !== 'TRANSPARENT_ARTWORK') return null;
  const top = analysis.alternativeProfiles[0];
  return top && top.confidence >= 0.2 ? top.profile : null;
}

/**
 * Executes Stage 2B + 2C adaptive preprocessing on an RGBA pixel buffer without
 * mutating `src`. Returns a new buffer, the Stage 2A analysis, and a concise
 * diagnostic summary.
 */
export function adaptivePreprocessRaster(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  inputOptions: AdaptivePreprocessInputOptions = {}
): AdaptivePreprocessOutput {
  const t0 = nowMs();
  const cfg = resolveAdaptiveConfig(true, inputOptions.options);
  const shouldCancel = inputOptions.shouldCancel;
  checkCancel(shouldCancel, 0);

  const analysis =
    inputOptions.analysis ?? analyzeImage(src, width, height, { channels: 4 });

  // Invalid inputs or very low confidence UNKNOWN fall back safely with zero modification.
  if (
    !analysis.isValid ||
    (analysis.classification === 'UNKNOWN' &&
      analysis.confidence < cfg.minConfidence &&
      !analysis.noiseStatistics.isNoisy &&
      analysis.compressionStatistics.jpegArtifactLikelihood < 0.22)
  ) {
    const copy = cloneRgba(src);
    return {
      data: copy,
      width,
      height,
      scale: 1,
      analysis,
      summary: {
        profile: analysis.classification,
        secondaryProfile: null,
        confidence: analysis.confidence,
        usedLegacyFallback: true,
        appliedSteps: ['legacy_safe_passthrough'],
        modifiedPixelCount: 0,
        durationMs: Math.max(0, Math.round(nowMs() - t0)),
      },
    };
  }

  const profile = analysis.classification;
  const secondaryProfile = pickSecondaryProfile(analysis);
  const jpegScore = analysis.compressionStatistics.jpegArtifactLikelihood;
  const blockiness = analysis.compressionStatistics.blockiness8x8;
  const noiseLevel = analysis.noiseStatistics.estimatedNoiseLevel;
  const hasTransparency = analysis.alphaStatistics.hasTransparency;
  const alphaSafe = cfg.alpha_safe_filter && (hasTransparency || profile === 'TRANSPARENT_ARTWORK');

  const hasJpegArtifacts =
    jpegScore >= 0.16 ||
    analysis.compressionStatistics.edgeRingingRatio >= 0.1 ||
    analysis.compressionStatistics.chromaRingingRatio >= 0.1 ||
    analysis.compressionStatistics.nearWhiteHaloRatio >= 0.025 ||
    (blockiness >= 0.22 &&
      (analysis.compressionStatistics.edgeRingingRatio >= 0.04 ||
        analysis.compressionStatistics.chromaRingingRatio >= 0.04 ||
        jpegScore >= 0.12));

  const appliedSteps: string[] = [];
  let work: Uint8ClampedArray = cloneRgba(src);

  if (alphaSafe) {
    sanitizeFullyTransparentRgb(work);
    appliedSteps.push('alpha_sanitize_zero_rgb');
  }

  // Decide effective behavior based on primary + secondary profile.
  const effectiveProfile =
    profile === 'TRANSPARENT_ARTWORK' && secondaryProfile ? secondaryProfile : profile;

  // Build thin-detail guards:
  // - `baseThinGuard` (Stage 2B) feeds JPEG chroma/ringing suppression so faint Stage 2C
  //   short-detail candidates never accidentally shield JPEG mosquito halos from cleanup.
  // - `thinGuard` (enhanced Stage 2C when enabled) protects 0.6–1.5 px AA strokes, diagonals,
  //   short (< 10 px) eye/mouth/serif details, and alpha-safe edges from denoising, AA, and sharpening.
  const baseThinGuard =
    width >= 3 && height >= 3
      ? buildThinDetailGuardMask(work, width, height, 60, 56)
      : new Uint8Array(width * height);
  const thinGuard =
    width >= 3 && height >= 3
      ? cfg.thin_detail_preserve
        ? buildEnhancedThinDetailMask(work, width, height, alphaSafe, shouldCancel)
        : baseThinGuard
      : baseThinGuard;
  if (cfg.thin_detail_preserve && width >= 5 && height >= 5) {
    appliedSteps.push('thin_detail_guard_2c');
  }

  // Build letter-counter & hole guard (Stage 2C).
  const shouldBuildHoleGuard =
    cfg.hole_preserve &&
    width >= 5 &&
    height >= 5 &&
    (effectiveProfile === 'SMALL_TEXT' ||
      effectiveProfile === 'LARGE_TYPOGRAPHY' ||
      effectiveProfile === 'JPEG_LOGO' ||
      effectiveProfile === 'DETAILED_ILLUSTRATION' ||
      (effectiveProfile === 'SOLID_ILLUSTRATION' && hasJpegArtifacts) ||
      profile === 'TRANSPARENT_ARTWORK');
  const holeGuard = shouldBuildHoleGuard
    ? buildHoleCounterGuardMask(
        work,
        width,
        height,
        alphaSafe,
        effectiveProfile === 'LARGE_TYPOGRAPHY' ? 22 : 16,
        shouldCancel
      )
    : new Uint8Array(width * height);
  if (shouldBuildHoleGuard) {
    appliedSteps.push('hole_counter_guard_2c');
  }

  // Combined protection guard passed into smoothing filters so neither thin lines nor counters close.
  const smoothingGuard = new Uint8Array(thinGuard.length);
  for (let p = 0; p < thinGuard.length; p++) {
    smoothingGuard[p] = thinGuard[p] === 1 || holeGuard[p] === 1 ? 1 : 0;
  }

  // --- 1. JPEG_LOGO & JPEG cleanup (Stage 2B) ---
  if (
    effectiveProfile === 'JPEG_LOGO' ||
    (cfg.jpeg_cleanup && hasJpegArtifacts && effectiveProfile !== 'CLEAN_LOGO')
  ) {
    if (cfg.jpeg_cleanup) {
      const edgeDist = buildStrongEdgeDistanceMap(work, width, height, 75, 12);
      const isStrongJpeg = effectiveProfile === 'JPEG_LOGO' || jpegScore >= 0.28;
      const isLightTextOrLine =
        effectiveProfile === 'SMALL_TEXT' ||
        effectiveProfile === 'THIN_LINE_ART' ||
        effectiveProfile === 'DETAILED_ILLUSTRATION';

      // Step 1a: Y-guided Cb/Cr chroma ringing suppression (always gentle on non-JPEG profiles).
      // Use baseThinGuard for ringing/chroma cleanup so faint JPEG halo specks aren't shielded.
      work = applyAlphaSafeChromaCleanup(work, width, height, {
        radius: isStrongJpeg ? 3 : 2,
        sigmaY: isStrongJpeg ? 14 : 11,
        sigmaChroma: isStrongJpeg ? 26 : 18,
        blend: isStrongJpeg ? 0.92 : isLightTextOrLine ? 0.55 : 0.7,
        alphaSafe,
        onlyNearEdgeDist: isStrongJpeg ? undefined : edgeDist,
        thinGuard: isLightTextOrLine ? thinGuard : baseThinGuard,
        shouldCancel,
      });
      appliedSteps.push('ycbcr_chroma_cleanup');

      // Step 1b: Edge-band ringing / mosquito artifact suppression.
      const isJpegText =
        effectiveProfile === 'SMALL_TEXT' &&
        (jpegScore >= 0.16 ||
          analysis.compressionStatistics.edgeRingingRatio >= 0.08 ||
          analysis.compressionStatistics.nearWhiteHaloRatio >= 0.02);
      const skipRingingSnap =
        effectiveProfile === 'THIN_LINE_ART' || effectiveProfile === 'DETAILED_ILLUSTRATION';
      if (
        !skipRingingSnap &&
        (isStrongJpeg || isJpegText || analysis.compressionStatistics.edgeRingingRatio >= 0.08)
      ) {
        work = applyEdgeBandRingingSuppression(work, width, height, edgeDist, baseThinGuard, {
          bandRadius: isStrongJpeg || isJpegText ? 8 : 5,
          windowRadius: isStrongJpeg || isJpegText ? 4 : 3,
          sigmaY: isStrongJpeg || isJpegText ? 20 : 15,
          sigmaChroma: isStrongJpeg || isJpegText ? 24 : 18,
          plateauSnapStrength: isStrongJpeg ? 0.85 : isJpegText ? 0.82 : 0.55,
          alphaSafe,
          shouldCancel,
        });
        appliedSteps.push('edge_band_ringing_suppress');
      }

      // Step 1c: Weak 8x8 DCT block-boundary deblocking only when blockiness is measurable.
      if (blockiness >= 0.12 && !skipRingingSnap) {
        work = applyBlockBoundaryDeblock(
          work,
          width,
          height,
          isStrongJpeg ? 0.9 : 0.65,
          alphaSafe,
          shouldCancel
        );
        appliedSteps.push('block_boundary_deblock_8x8');
      }

      // Step 1d (Stage 2C): Targeted counter-interior ringing cleanup for JPEG typography/logos.
      if (
        shouldBuildHoleGuard &&
        (isStrongJpeg || isJpegText || effectiveProfile === 'LARGE_TYPOGRAPHY') &&
        !skipRingingSnap
      ) {
        work = applyCounterInteriorRingingCleanup(
          work,
          width,
          height,
          holeGuard,
          alphaSafe,
          isJpegText ? 0.88 : 0.82,
          shouldCancel
        );
        appliedSteps.push('counter_interior_ringing_cleanup');
      }
    }
  }

  // --- 2. Adaptive Denoising (strictly profile-gated & thin/hole guarded) ---
  if (cfg.adaptive_denoise) {
    if (effectiveProfile === 'CLEAN_LOGO') {
      appliedSteps.push('clean_logo_minimal');
    } else if (effectiveProfile === 'THIN_LINE_ART') {
      appliedSteps.push('thin_line_minimal_guard');
    } else if (effectiveProfile === 'SMALL_TEXT') {
      if (noiseLevel >= 0.25) {
        work = applyAlphaSafeOutlierDespeckle(work, width, height, smoothingGuard, 32, alphaSafe, shouldCancel);
        appliedSteps.push('alpha_safe_despeckle');
      }
      appliedSteps.push('small_text_glyph_guard');
    } else if (effectiveProfile === 'JPEG_LOGO') {
      work = applyAlphaSafeOutlierDespeckle(work, width, height, smoothingGuard, 28, alphaSafe, shouldCancel);
      appliedSteps.push('alpha_safe_despeckle');
      if (noiseLevel >= 0.08 || jpegScore >= 0.35) {
        work = applyAlphaSafeBilateral(work, width, height, {
          radius: 1,
          sigmaSpace: 1.05,
          sigmaColor: Math.min(22, 12 + noiseLevel * 18),
          blend: 0.45,
          alphaSafe,
          thinGuard: smoothingGuard,
          shouldCancel,
        });
        appliedSteps.push('alpha_safe_bilateral_mild');
      }
    } else if (effectiveProfile === 'LARGE_TYPOGRAPHY') {
      if (noiseLevel >= 0.14 || hasJpegArtifacts) {
        work = applyAlphaSafeBilateral(work, width, height, {
          radius: 1,
          sigmaSpace: 1.0,
          sigmaColor: 14,
          blend: 0.4,
          alphaSafe,
          thinGuard: smoothingGuard,
          shouldCancel,
        });
        appliedSteps.push('alpha_safe_bilateral_light');
      }
    } else if (effectiveProfile === 'SOLID_ILLUSTRATION') {
      if (noiseLevel >= 0.1 || hasJpegArtifacts) {
        work = applyAlphaSafeBilateral(work, width, height, {
          radius: 1,
          sigmaSpace: 1.2,
          sigmaColor: Math.min(24, 14 + noiseLevel * 22),
          blend: 0.55,
          alphaSafe,
          thinGuard: smoothingGuard,
          shouldCancel,
        });
        appliedSteps.push('alpha_safe_bilateral_selective');
      }
    } else if (effectiveProfile === 'DETAILED_ILLUSTRATION') {
      if (noiseLevel >= 0.22) {
        work = applyAlphaSafeBilateral(work, width, height, {
          radius: 1,
          sigmaSpace: 0.9,
          sigmaColor: 12,
          blend: 0.32,
          alphaSafe,
          thinGuard: smoothingGuard,
          shouldCancel,
        });
        appliedSteps.push('alpha_safe_bilateral_conservative');
      }
    } else if (profile === 'UNKNOWN') {
      if (noiseLevel >= 0.25) {
        work = applyAlphaSafeOutlierDespeckle(work, width, height, smoothingGuard, 34, alphaSafe, shouldCancel);
        appliedSteps.push('alpha_safe_despeckle');
        work = applyAlphaSafeBilateral(work, width, height, {
          radius: 1,
          sigmaSpace: 1.2,
          sigmaColor: Math.min(28, 16 + noiseLevel * 22),
          blend: 0.5,
          alphaSafe,
          thinGuard: smoothingGuard,
          shouldCancel,
        });
        appliedSteps.push('alpha_safe_bilateral_conservative');
      }
    }
  }

  // --- 3. Stage 2C: Selective Anti-Aliasing Edge Reconstruction ---
  // Strictly gated by confidence, profile, and ringing checks. Never modifies crisp CLEAN_LOGO
  // or THIN_LINE_ART pixels unnecessarily and never invents false colors.
  const canRunAa =
    cfg.aa_reconstruct &&
    analysis.confidence >= cfg.minConfidence &&
    effectiveProfile !== 'CLEAN_LOGO' &&
    effectiveProfile !== 'THIN_LINE_ART' &&
    effectiveProfile !== 'UNKNOWN';
  if (canRunAa) {
    let aaStrength = 0;
    let cornerGuardStrength = 1.0;
    let minPlateauContrast = 44;

    if (effectiveProfile === 'JPEG_LOGO') {
      aaStrength = 0.52;
      cornerGuardStrength = 0.95;
      minPlateauContrast = 42;
    } else if (effectiveProfile === 'SMALL_TEXT') {
      // Conservative on clean small text; stronger on JPEG-degraded lettering.
      aaStrength = hasJpegArtifacts ? 0.38 : 0.0;
      cornerGuardStrength = 1.05;
      minPlateauContrast = 48;
    } else if (effectiveProfile === 'LARGE_TYPOGRAPHY') {
      aaStrength = hasJpegArtifacts ? 0.48 : 0.28;
      cornerGuardStrength = 0.9;
      minPlateauContrast = 44;
    } else if (effectiveProfile === 'SOLID_ILLUSTRATION') {
      aaStrength = hasJpegArtifacts ? 0.46 : 0.0;
      cornerGuardStrength = 1.0;
      minPlateauContrast = 44;
    } else if (effectiveProfile === 'DETAILED_ILLUSTRATION') {
      aaStrength = hasJpegArtifacts || noiseLevel >= 0.2 ? 0.22 : 0.0;
      cornerGuardStrength = 1.1;
      minPlateauContrast = 56;
    }

    if (aaStrength > 0) {
      work = applySelectiveAaReconstruction(work, width, height, {
        strength: aaStrength,
        alphaSafe,
        thinGuard,
        holeGuard,
        cornerGuardStrength,
        minPlateauContrast,
        shouldCancel,
      });
      appliedSteps.push('selective_aa_reconstruct');
    }
  }

  // --- 4. Stage 2C: Edge-Aware Selective Sharpening (explicit opt-in feature flag) ---
  // Hard invariant: every channel is strictly clamped to [min3x3, max3x3].
  if (
    cfg.edge_sharpen &&
    analysis.confidence >= cfg.minConfidence &&
    effectiveProfile !== 'UNKNOWN'
  ) {
    const profileSharpScale =
      effectiveProfile === 'CLEAN_LOGO'
        ? 0.0
        : effectiveProfile === 'THIN_LINE_ART'
          ? 0.5
          : effectiveProfile === 'DETAILED_ILLUSTRATION'
            ? 0.55
            : effectiveProfile === 'SOLID_ILLUSTRATION' && !hasJpegArtifacts
              ? 0.45
              : 1.0;
    const effStrength = cfg.sharpening_strength * profileSharpScale;
    if (effStrength > 0.01) {
      work = applyEdgeAwareSharpening(work, width, height, {
        sharpening_strength: effStrength,
        edge_threshold: cfg.edge_threshold,
        halo_protection: hasJpegArtifacts
          ? Math.max(cfg.halo_protection, 0.85)
          : cfg.halo_protection,
        max_deviation: cfg.max_deviation,
        alphaSafe,
        thinGuard,
        holeGuard,
        shouldCancel,
      });
      appliedSteps.push('edge_aware_sharpen');
    }
  }

  // Final alpha invariant: verify original alpha bytes are untouched.
  for (let i = 3; i < work.length; i += 4) {
    work[i] = src[i];
  }

  const modifiedPixelCount = countModifiedPixels(src, work);
  return {
    data: work,
    width,
    height,
    scale: 1,
    analysis,
    summary: {
      profile,
      secondaryProfile,
      confidence: analysis.confidence,
      usedLegacyFallback: false,
      appliedSteps: appliedSteps.length > 0 ? appliedSteps : ['no_op'],
      modifiedPixelCount,
      durationMs: Math.max(0, Math.round(nowMs() - t0)),
    },
  };
}
