import {
  adaptivePreprocessRaster,
  shouldAutoEnableAdaptivePreprocess,
} from './adaptivePreprocess';
import { cleanFlatRaster } from './flatCleanup';
import { analyzeImage } from './imageAnalysis';
import { PlanarGraphData } from './planarGraph';
import {
  AdaptivePreprocessMode,
  AdaptivePreprocessOptions,
  AdaptivePreprocessSummary,
  ColorMode,
  CurveSegment,
  Point2D,
  RasterRestorationMode,
} from './types';

export interface PreprocessResult {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  scale: number;
  adaptiveReport?: AdaptivePreprocessSummary;
}

export interface PreprocessAdaptiveParams {
  enabled?: AdaptivePreprocessMode;
  options?: AdaptivePreprocessOptions;
  shouldCancel?: () => boolean;
}

export function computeOtsuThreshold(data: Uint8ClampedArray): number {
  const hist = new Uint32Array(256);
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 24) continue;
    const lum = Math.max(
      0,
      Math.min(255, Math.round(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]))
    );
    hist[lum]++;
    total++;
  }
  if (total === 0) return 128;

  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];

  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 128;

  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const betweenVar = wB * wF * (mB - mF) * (mB - mF);
    if (betweenVar > maxVar) {
      maxVar = betweenVar;
      threshold = t;
    }
  }
  return threshold;
}

export function applyColorModeTransform(
  src: Uint8ClampedArray,
  colorMode: ColorMode = 'full_color',
  monochromeThreshold = -1
): Uint8ClampedArray {
  if (colorMode !== 'grayscale' && colorMode !== 'monochrome') {
    return src;
  }
  const out = new Uint8ClampedArray(src.length);
  const thr =
    colorMode === 'monochrome'
      ? monochromeThreshold >= 0
        ? Math.max(0, Math.min(255, monochromeThreshold))
        : computeOtsuThreshold(src)
      : 0;

  for (let i = 0; i < src.length; i += 4) {
    const lum = Math.round(0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2]);
    const val = colorMode === 'monochrome' ? (lum >= thr ? 255 : 0) : lum;
    out[i] = val;
    out[i + 1] = val;
    out[i + 2] = val;
    out[i + 3] = src[i + 3];
  }
  return out;
}

export interface RasterDegradationReport {
  isLowRes: boolean;
  hasBlockNoise: boolean;
  hasAliasing?: boolean;
  shouldSuggestRestoration: boolean;
  recommendedMode?: RasterRestorationMode;
}

const RIPPLE_LIMIT = 0.09;

/**
 * Share of pixels 2..6 px away from a strong edge that still oscillate.
 * Anti-aliasing is only 1-2 px wide, so clean artwork is flat in that band,
 * while JPEG ringing and sensor noise are not.
 */
function measureEdgeRipple(
  data: Uint8ClampedArray,
  width: number,
  height: number
): number {
  const row = width * 4;
  const diff = (i: number, j: number) =>
    Math.abs(data[i] - data[j]) +
    Math.abs(data[i + 1] - data[j + 1]) +
    Math.abs(data[i + 2] - data[j + 2]);

  // 0 = not computed yet, 1 = flat, 2 = strong edge
  const cache = new Uint8Array(width * height);
  const isStrong = (x: number, y: number): boolean => {
    if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) return false;
    const p = y * width + x;
    if (cache[p] === 0) {
      const i = p * 4;
      const max = Math.max(
        diff(i, i + 4),
        diff(i, i - 4),
        diff(i, i + row),
        diff(i, i - row)
      );
      cache[p] = max >= 96 ? 2 : 1;
    }
    return cache[p] === 2;
  };

  // Odd step, so sampling never locks onto 2/4/8 px block grids.
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 40000))) | 1;
  let band = 0;
  let rippled = 0;

  for (let y = 1; y < height - 1; y += step) {
    for (let x = 1; x < width - 1; x += step) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 40) continue;

      // Chebyshev distance to the nearest strong edge, searched up to 6 px
      let distance = 7;
      for (let oy = -6; oy <= 6; oy++) {
        for (let ox = -6; ox <= 6; ox++) {
          const d = Math.max(Math.abs(ox), Math.abs(oy));
          if (d < distance && isStrong(x + ox, y + oy)) distance = d;
        }
      }
      if (distance < 2 || distance > 6) continue;
      band++;

      let laplacian = 0;
      for (let c = 0; c < 3; c++) {
        laplacian += Math.abs(
          data[i + c] -
            0.25 *
              (data[i + c + 4] +
                data[i + c - 4] +
                data[i + c + row] +
                data[i + c - row])
        );
      }
      if (laplacian >= 12) rippled++;
    }
  }

  return band >= 50 ? rippled / band : 0;
}

/**
 * Detects whether an uploaded raster is low-resolution (< 160px, informational),
 * exhibits JPEG ringing / noise around edges, or has hard-aliased staircase
 * boundaries.
 */
export function detectRasterDegradation(
  data: Uint8ClampedArray,
  width: number,
  height: number
): RasterDegradationReport {
  const maxDim = Math.max(width, height);
  const isLowRes = maxDim < 160;

  let totalSamples = 0;
  let staircaseEdges = 0;
  let aaRampEdges = 0;
  let totalHighEdges = 0;

  const step = Math.max(
    1,
    Math.floor(Math.sqrt((width * height) / 14000))
  );

  for (let y = 1; y < height - 1; y += step) {
    for (let x = 1; x < width - 1; x += step) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 40) continue;
      totalSamples++;

      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      const ir = (y * width + (x + 1)) * 4;
      const il = (y * width + (x - 1)) * 4;
      const id = ((y + 1) * width + x) * 4;
      const iu = ((y - 1) * width + x) * 4;

      const dR = Math.abs(r - data[ir]) + Math.abs(g - data[ir + 1]) + Math.abs(b - data[ir + 2]);
      const dL = Math.abs(r - data[il]) + Math.abs(g - data[il + 1]) + Math.abs(b - data[il + 2]);
      const dD = Math.abs(r - data[id]) + Math.abs(g - data[id + 1]) + Math.abs(b - data[id + 2]);
      const dU = Math.abs(r - data[iu]) + Math.abs(g - data[iu + 1]) + Math.abs(b - data[iu + 2]);

      const maxDiff = Math.max(dR, dL, dD, dU);

      if (maxDiff < 8) continue;

      // Hard-aliased staircase vs smooth AA ramp check
      const maxX = Math.max(dR, dL);
      const maxY = Math.max(dD, dU);
      if (maxX >= 45 || maxY >= 45) {
        totalHighEdges++;
        const minX = Math.min(dR, dL);
        const minY = Math.min(dD, dU);
        if (maxX >= 55 && maxY >= 55 && minX <= 8 && minY <= 8) {
          staircaseEdges++;
        }
        // Smooth AA pixel has non-trivial gradual gradient on BOTH opposite sides of an axis
        if ((maxX >= 45 && minX >= 14) || (maxY >= 45 && minY >= 14)) {
          aaRampEdges++;
        }
      }
    }
  }

  const staircaseRatio =
    totalHighEdges >= 20 ? staircaseEdges / totalHighEdges : 0;
  const aaRampRatio =
    totalHighEdges >= 20 ? aaRampEdges / totalHighEdges : 1;

  const hasBlockNoise = measureEdgeRipple(data, width, height) > RIPPLE_LIMIT;
  const hasAliasing =
    staircaseRatio > 0.42 || (staircaseRatio > 0.16 && aaRampRatio < 0.12);
  // Low resolution on its own is not damage: restoring a clean small image
  // loses detail, so only real noise or hard aliasing raises the suggestion.
  const shouldSuggestRestoration = hasBlockNoise || hasAliasing;

  // 'strong' is never suggested automatically; it stays a manual choice.
  const recommendedMode: RasterRestorationMode = shouldSuggestRestoration
    ? 'light'
    : 'off';

  return {
    isLowRes,
    hasBlockNoise,
    hasAliasing,
    shouldSuggestRestoration,
    recommendedMode,
  };
}

/**
 * Restores pixelated, low-resolution, or compression-noisy rasters prior to
 * color segmentation and planar graph tracing:
 * - 'light': edge-preserving bilateral denoise + edge-directed 2x AA super-sampling
 * - 'strong': 2-pass bilateral denoise + edge-directed 2x super-sampling + AA contour filter
 */
export function preprocessRaster(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  mode: RasterRestorationMode,
  colorMode: ColorMode = 'full_color',
  monochromeThreshold = -1,
  adaptive?: PreprocessAdaptiveParams
): PreprocessResult {
  if (adaptive?.enabled === true || adaptive?.enabled === 'auto') {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let precomputedAnalysis;
    if (adaptive.enabled === 'auto') {
      precomputedAnalysis = analyzeImage(src, width, height, { channels: 4 });
      const gate = shouldAutoEnableAdaptivePreprocess(precomputedAnalysis);
      if (!gate.enable) {
        const legacy = preprocessRaster(src, width, height, mode, colorMode, monochromeThreshold);
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        return {
          ...legacy,
          adaptiveReport: {
            profile: precomputedAnalysis.classification,
            secondaryProfile: null,
            confidence: precomputedAnalysis.confidence,
            usedLegacyFallback: true,
            appliedSteps: [`auto_gate_legacy:${gate.reason}`],
            modifiedPixelCount: 0,
            durationMs: Math.max(0, Math.round(now - t0)),
          },
        };
      }
    }

    const res = adaptivePreprocessRaster(src, width, height, {
      options: adaptive.options,
      analysis: precomputedAnalysis,
      shouldCancel: adaptive.shouldCancel,
    });
    if (res.summary.usedLegacyFallback) {
      const legacy = preprocessRaster(src, width, height, mode, colorMode, monochromeThreshold);
      return {
        ...legacy,
        adaptiveReport: res.summary,
      };
    }
    const transformed = applyColorModeTransform(res.data, colorMode, monochromeThreshold);
    return {
      data: transformed,
      width: res.width,
      height: res.height,
      scale: res.scale,
      adaptiveReport: res.summary,
    };
  }

  if (mode === 'off') {
    const transformed = applyColorModeTransform(src, colorMode, monochromeThreshold);
    return { data: transformed, width, height, scale: 1 };
  }

  // Grafis warna datar: perbesar dan pertajam ke palet asli. Foto, gradasi,
  // atau transparan mengembalikan null dan diproses tanpa restorasi.
  if (mode === 'flat') {
    const transformed = applyColorModeTransform(src, colorMode, monochromeThreshold);
    return (
      cleanFlatRaster(transformed, width, height, 1800) ?? { data: transformed, width, height, scale: 1 }
    );
  }

  // 1. In strong mode, suppress isolated 1px JPEG mosquito/ringing outliers first
  // so 2x upsampling does not magnify compression dots into vector islands.
  let work =
    mode === 'strong'
      ? applyOutlierDespeckle3x3(src, width, height)
      : src;

  // 2. Edge-preserving bilateral denoise in native space (tight sigmaColor prevents distinct hues/outlines from bleeding)
  work = applyBilateralFilter(
    work,
    width,
    height,
    mode === 'strong' ? 2 : 1,
    mode === 'strong' ? 1.5 : 1.15,
    mode === 'strong' ? 28 : 24
  );

  if (mode === 'strong') {
    work = applyBilateralFilter(work, width, height, 1, 1.2, 20);
  }

  // 2. Edge-directed 2x super-sampling when pixel count fits interactive budget (up to ~360k px, e.g. 800x450)
  // so 1-2px staircases, JPEG-aliased text, and low-res icons become smooth sub-pixel anti-aliased contours
  const pixelCount = width * height;
  const canUpscale2x = pixelCount <= 360000 && Math.max(width, height) <= 820;

  if (canUpscale2x) {
    const w2 = width * 2;
    const h2 = height * 2;
    let up = upsampleEdgeDirected2x(work, width, height, mode === 'strong');
    // Single crisp contour feather pass turns 1x/2x staircase treads into clean 1-2px AA edges
    // without widening high-contrast borders into muddy bands that spawn fake extra palette colors.
    const featherStrength = mode === 'strong' ? 0.28 : 0.30;
    up = applyGaussian3x3(up, w2, h2, featherStrength);
    const transformed = applyColorModeTransform(up, colorMode, monochromeThreshold);
    return { data: transformed, width: w2, height: h2, scale: 2 };
  }

  // For extra-large images (> 360k px), bilateral denoise already cleans edges cleanly; avoid wide
  // Gaussian blurring in strong mode which smears sharp borders into fake intermediate palette shades.
  work =
    mode === 'strong'
      ? work
      : applyGaussian3x3(work, width, height, 0.14);
  const transformed = applyColorModeTransform(work, colorMode, monochromeThreshold);
  return { data: transformed, width, height, scale: 1 };
}

/**
 * Selective 3x3 median despeckle: replaces a pixel with its 3x3 median ONLY when
 * it is an isolated outlier (<= 1 similar 8-neighbor within RGB distance 30).
 * Eliminates JPEG mosquito ringing specks before 2x upsampling while preserving
 * 1-2px outlines, thin strokes, and sharp corners intact.
 */
function applyOutlierDespeckle3x3(
  src: Uint8ClampedArray,
  width: number,
  height: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src);
  if (width < 3 || height < 3) return out;

  const rs = new Uint8Array(9);
  const gs = new Uint8Array(9);
  const bs = new Uint8Array(9);
  const as = new Uint8Array(9);

  const sort9 = (arr: Uint8Array) => {
    for (let i = 1; i < 9; i++) {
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
    for (let x = 1; x < width - 1; x++) {
      const cIdx = (y * width + x) * 4;
      const cr = src[cIdx];
      const cg = src[cIdx + 1];
      const cb = src[cIdx + 2];
      const ca = src[cIdx + 3];

      let similar = 0;
      let k = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const row = (y + dy) * width;
        for (let dx = -1; dx <= 1; dx++) {
          const idx = (row + (x + dx)) * 4;
          const nr = src[idx];
          const ng = src[idx + 1];
          const nb = src[idx + 2];
          const na = src[idx + 3];
          rs[k] = nr;
          gs[k] = ng;
          bs[k] = nb;
          as[k] = na;
          k++;
          if (dx !== 0 || dy !== 0) {
            const dr = nr - cr;
            const dg = ng - cg;
            const db = nb - cb;
            const da = na - ca;
            if (dr * dr + dg * dg + db * db + da * da <= 900) {
              similar++;
            }
          }
        }
      }

      if (similar <= 1) {
        sort9(rs);
        sort9(gs);
        sort9(bs);
        sort9(as);
        out[cIdx] = rs[4];
        out[cIdx + 1] = gs[4];
        out[cIdx + 2] = bs[4];
        out[cIdx + 3] = as[4];
      }
    }
  }

  return out;
}

function applyBilateralFilter(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
  sigmaSpace: number,
  sigmaColor: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  const twoSigmaSpaceSq = 2 * sigmaSpace * sigmaSpace;
  const twoSigmaColorSq = 2 * sigmaColor * sigmaColor;

  const winSize = radius * 2 + 1;
  const spaceLut = new Float64Array(winSize * winSize);
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      spaceLut[(dy + radius) * winSize + (dx + radius)] = Math.exp(
        -(dx * dx + dy * dy) / twoSigmaSpaceSq
      );
    }
  }

  // Precompute exponential color-distance LUT (quantized by 4) for 10x faster bilateral filtering
  const maxColorSq = 4 * 255 * 255;
  const lutStep = 16;
  const colorLutLen = Math.ceil(maxColorSq / lutStep) + 2;
  const colorLut = new Float64Array(colorLutLen);
  for (let i = 0; i < colorLutLen; i++) {
    colorLut[i] = Math.exp(-(i * lutStep) / twoSigmaColorSq);
  }

  for (let y = 0; y < height; y++) {
    const yMin = Math.max(0, y - radius);
    const yMax = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x++) {
      const centerIdx = (y * width + x) * 4;
      const cr = src[centerIdx];
      const cg = src[centerIdx + 1];
      const cb = src[centerIdx + 2];
      const ca = src[centerIdx + 3];

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let sumW = 0;

      const xMin = Math.max(0, x - radius);
      const xMax = Math.min(width - 1, x + radius);

      for (let ny = yMin; ny <= yMax; ny++) {
        const sRowOffset = (ny - y + radius) * winSize;
        const nRowBase = ny * width;
        for (let nx = xMin; nx <= xMax; nx++) {
          const nIdx = (nRowBase + nx) * 4;
          const nr = src[nIdx];
          const ng = src[nIdx + 1];
          const nb = src[nIdx + 2];
          const na = src[nIdx + 3];

          const dr = nr - cr;
          const dg = ng - cg;
          const db = nb - cb;
          const da = na - ca;
          const colorDistSq = dr * dr + dg * dg + db * db + da * da;

          const w =
            spaceLut[sRowOffset + (nx - x + radius)] *
            colorLut[colorDistSq >> 4];
          sumR += nr * w;
          sumG += ng * w;
          sumB += nb * w;
          sumA += na * w;
          sumW += w;
        }
      }

      if (sumW > 0) {
        out[centerIdx] = Math.round(sumR / sumW);
        out[centerIdx + 1] = Math.round(sumG / sumW);
        out[centerIdx + 2] = Math.round(sumB / sumW);
        out[centerIdx + 3] = Math.round(sumA / sumW);
      } else {
        out[centerIdx] = cr;
        out[centerIdx + 1] = cg;
        out[centerIdx + 2] = cb;
        out[centerIdx + 3] = ca;
      }
    }
  }

  return out;
}

function upsampleEdgeDirected2x(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  strongEdgeSharpen: boolean
): Uint8ClampedArray {
  const w2 = width * 2;
  const h2 = height * 2;
  const out = new Uint8ClampedArray(w2 * h2 * 4);

  const colorDiff = (iA: number, iB: number) =>
    Math.abs(src[iA] - src[iB]) +
    Math.abs(src[iA + 1] - src[iB + 1]) +
    Math.abs(src[iA + 2] - src[iB + 2]) +
    Math.abs(src[iA + 3] - src[iB + 3]);

  for (let y2 = 0; y2 < h2; y2++) {
    const fy = (y2 + 0.5) * 0.5 - 0.5;
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(fy)));
    const y1 = Math.max(0, Math.min(height - 1, y0 + 1));
    const ty = Math.max(0, Math.min(1, fy - y0));

    for (let x2 = 0; x2 < w2; x2++) {
      const fx = (x2 + 0.5) * 0.5 - 0.5;
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(fx)));
      const x1 = Math.max(0, Math.min(width - 1, x0 + 1));
      const tx = Math.max(0, Math.min(1, fx - x0));

      const i00 = (y0 * width + x0) * 4;
      const i10 = (y0 * width + x1) * 4;
      const i01 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;

      const dDiag1 = colorDiff(i00, i11);
      const dDiag2 = colorDiff(i10, i01);
      const diagContrast = Math.abs(dDiag1 - dDiag2);

      let w00 = (1 - tx) * (1 - ty);
      let w10 = tx * (1 - ty);
      let w01 = (1 - tx) * ty;
      let w11 = tx * ty;

      // Edge-Directed Interpolation: along diagonal edges, suppress cross-edge mixing
      // so diagonal staircases reconstruct as crisp smooth slopes instead of soft zigzags
      if (diagContrast > 48 && Math.min(dDiag1, dDiag2) * 2.1 + 24 < Math.max(dDiag1, dDiag2)) {
        const bias = strongEdgeSharpen ? 0.65 : 0.45;
        if (dDiag1 < dDiag2) {
          // Continuous TL <-> BR diagonal
          const sameSide = (tx - 0.5) * (ty - 0.5);
          if (sameSide > 0) {
            const boost = 1 + bias;
            w00 *= tx < 0.5 ? boost : 1;
            w11 *= tx > 0.5 ? boost : 1;
            w10 *= 1 - bias * 0.85;
            w01 *= 1 - bias * 0.85;
          } else {
            // Center of diagonal bridge: favor the TL-BR pair
            w00 += (w10 + w01) * (bias * 0.35);
            w11 += (w10 + w01) * (bias * 0.35);
            w10 *= 1 - bias * 0.7;
            w01 *= 1 - bias * 0.7;
          }
        } else {
          // Continuous TR <-> BL diagonal
          const sameSide = (tx - 0.5) * (ty - 0.5);
          if (sameSide < 0) {
            const boost = 1 + bias;
            w10 *= tx > 0.5 ? boost : 1;
            w01 *= tx < 0.5 ? boost : 1;
            w00 *= 1 - bias * 0.85;
            w11 *= 1 - bias * 0.85;
          } else {
            w10 += (w00 + w11) * (bias * 0.35);
            w01 += (w00 + w11) * (bias * 0.35);
            w00 *= 1 - bias * 0.7;
            w11 *= 1 - bias * 0.7;
          }
        }
      }

      const wSum = w00 + w10 + w01 + w11;
      const dstIdx = (y2 * w2 + x2) * 4;
      for (let c = 0; c < 4; c++) {
        out[dstIdx + c] = Math.round(
          (src[i00 + c] * w00 +
            src[i10 + c] * w10 +
            src[i01 + c] * w01 +
            src[i11 + c] * w11) /
            wSum
        );
      }
    }
  }

  return out;
}

function applyGaussian3x3(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  const kCorner = 1 * strength;
  const kEdge = 2 * strength;
  const kCenter = 4 + (1 - strength) * 12;

  for (let y = 0; y < height; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(width - 1, x + 1);

      const cIdx = (y * width + x) * 4;
      const weights = [
        (ym * width + xm) * 4, kCorner,
        (ym * width + x) * 4, kEdge,
        (ym * width + xp) * 4, kCorner,
        (y * width + xm) * 4, kEdge,
        cIdx, kCenter,
        (y * width + xp) * 4, kEdge,
        (yp * width + xm) * 4, kCorner,
        (yp * width + x) * 4, kEdge,
        (yp * width + xp) * 4, kCorner,
      ];

      let r = 0, g = 0, b = 0, a = 0, wSum = 0;
      for (let k = 0; k < weights.length; k += 2) {
        const pIdx = weights[k];
        const w = weights[k + 1];
        r += src[pIdx] * w;
        g += src[pIdx + 1] * w;
        b += src[pIdx + 2] * w;
        a += src[pIdx + 3] * w;
        wSum += w;
      }
      out[cIdx] = Math.round(r / wSum);
      out[cIdx + 1] = Math.round(g / wSum);
      out[cIdx + 2] = Math.round(b / wSum);
      out[cIdx + 3] = Math.round(a / wSum);
    }
  }
  return out;
}

/**
 * Scales all planar graph coordinates cleanly back to original raster space after supersampling.
 */
export function scalePlanarGraph(
  graph: PlanarGraphData,
  factor: number
): void {
  if (Math.abs(factor - 1) < 1e-6) return;

  const areaFactor = factor * factor;
  const scaledPoints = new Map<Point2D, Point2D>();
  const scalePt = (p: Point2D): Point2D => {
    const hit = scaledPoints.get(p);
    if (hit) return hit;
    const next: Point2D = {
      x: p.x * factor,
      y: p.y * factor,
      ...(p.isCorner !== undefined ? { isCorner: p.isCorner } : {}),
    };
    scaledPoints.set(p, next);
    return next;
  };

  for (const region of graph.regions.values()) {
    region.interiorPoint = scalePt(region.interiorPoint);
    region.pixelCount = Math.max(1, Math.round(region.pixelCount * areaFactor));
    region.alphaAreaPx *= areaFactor;
  }

  for (const edge of graph.edges) {
    edge.startVertex = scalePt(edge.startVertex);
    edge.endVertex = scalePt(edge.endVertex);
    edge.rawPoints = edge.rawPoints.map(scalePt);
    edge.simplifiedPoints = edge.simplifiedPoints.map(scalePt);
    edge.segments = edge.segments.map((seg): CurveSegment => {
      switch (seg.type) {
        case 'line':
          return { type: 'line', p0: scalePt(seg.p0), p1: scalePt(seg.p1) };
        case 'quadratic':
          return {
            type: 'quadratic',
            p0: scalePt(seg.p0),
            p1: scalePt(seg.p1),
            p2: scalePt(seg.p2),
          };
        case 'cubic':
          return {
            type: 'cubic',
            p0: scalePt(seg.p0),
            p1: scalePt(seg.p1),
            p2: scalePt(seg.p2),
            p3: scalePt(seg.p3),
          };
        case 'circular_arc':
          return {
            type: 'circular_arc',
            p0: scalePt(seg.p0),
            p1: scalePt(seg.p1),
            r: seg.r * factor,
            largeArc: seg.largeArc,
            sweep: seg.sweep,
            cx: seg.cx * factor,
            cy: seg.cy * factor,
          };
        case 'elliptical_arc':
          return {
            type: 'elliptical_arc',
            p0: scalePt(seg.p0),
            p1: scalePt(seg.p1),
            rx: seg.rx * factor,
            ry: seg.ry * factor,
            xAxisRotation: seg.xAxisRotation,
            largeArc: seg.largeArc,
            sweep: seg.sweep,
          };
      }
    });
  }

  for (const loops of graph.loopsByRegion.values()) {
    for (const loop of loops) {
      loop.areaSigned *= areaFactor;
      loop.bbox = {
        minX: loop.bbox.minX * factor,
        minY: loop.bbox.minY * factor,
        maxX: loop.bbox.maxX * factor,
        maxY: loop.bbox.maxY * factor,
      };
    }
  }
}
