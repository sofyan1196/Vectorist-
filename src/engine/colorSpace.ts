import type { RgbaColor } from './quantize';
import type { ColorSpaceMetric } from './types';

export interface OklabColor {
  L: number;
  a: number;
  b: number;
}

function srgbToLinear(v: number): number {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/**
 * Converts 8-bit sRGB (0..255) into Björn Ottosson's perceptual Oklab space.
 * L ∈ [0, 1], a/b ≈ [-0.4, 0.4].
 */
export function rgbaToOklab(c: Pick<RgbaColor, 'r' | 'g' | 'b'>): OklabColor {
  const r = srgbToLinear(c.r);
  const g = srgbToLinear(c.g);
  const b = srgbToLinear(c.b);

  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;

  const l_ = Math.cbrt(Math.max(0, l));
  const m_ = Math.cbrt(Math.max(0, m));
  const s_ = Math.cbrt(Math.max(0, s));

  return {
    L: 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  };
}

/** Legacy scale factor mapping perceptual Oklab distance onto 0..255 tolerance space. */
export const OKLAB_LEGACY_DISTANCE_SCALE = 265;

/**
 * Standard unscaled Björn Ottosson Euclidean Oklab distance (`ΔE_OK`, roughly `0..~1`
 * across sRGB black-to-white). Optional `includeAlpha` folds normalized alpha diff.
 */
export function oklabDeltaE(
  c1: RgbaColor,
  c2: RgbaColor,
  includeAlpha = false
): number {
  const o1 = rgbaToOklab(c1);
  const o2 = rgbaToOklab(c2);

  const dL = o1.L - o2.L;
  const dA = o1.a - o2.a;
  const dB = o1.b - o2.b;
  if (!includeAlpha) {
    return Math.sqrt(dL * dL + dA * dA + dB * dB);
  }
  const dAlpha = (c1.a - c2.a) / 255;
  return Math.sqrt(dL * dL + dA * dA + dB * dB + dAlpha * dAlpha);
}

/** Converts UI/config `palette_tolerance` (0..120) onto standard unscaled Oklab distance. */
export function toleranceToOklabDeltaE(tolerance: number): number {
  return Math.max(0, tolerance) / OKLAB_LEGACY_DISTANCE_SCALE;
}

/**
 * Computes perceptual Oklab distance scaled onto the same numeric range as
 * redmean RGB tolerance (roughly 0..260), with chroma weight 1.35× and scale 265×.
 * Kept for backward compatibility; use `oklabDeltaE` for standard unscaled Oklab ΔE.
 */
export function oklabColorDistance(c1: RgbaColor, c2: RgbaColor): number {
  const o1 = rgbaToOklab(c1);
  const o2 = rgbaToOklab(c2);

  const dL = o1.L - o2.L;
  const dA = o1.a - o2.a;
  const dB = o1.b - o2.b;
  const alphaDiff = (c1.a - c2.a) / 255;

  // Weight chroma slightly higher so subtle JPEG luminance banding merges
  // while distinct hue accents (e.g. gold vs yellow, cream vs white) remain separate.
  const okDist = Math.sqrt(dL * dL + 1.35 * dA * dA + 1.35 * dB * dB + alphaDiff * alphaDiff);

  // Scale Oklab distance (~0.10 JND-region, ~1.0 black-white) onto 0..255 tolerance space.
  return okDist * OKLAB_LEGACY_DISTANCE_SCALE;
}

export function redmeanColorDistance(c1: RgbaColor, c2: RgbaColor): number {
  const rMean = (c1.r + c2.r) * 0.5;
  const dr = c1.r - c2.r;
  const dg = c1.g - c2.g;
  const db = c1.b - c2.b;
  const da = c1.a - c2.a;
  const rawBase = Math.sqrt(dr * dr + dg * dg + db * db + da * da);

  const wr = (2 + rMean / 256) / 3;
  const wg = 4 / 3;
  const wb = (2 + (255 - rMean) / 256) / 3;
  const weightedRgb = Math.sqrt(wr * dr * dr + wg * dg * dg + wb * db * db + da * da);

  const chroma1 = Math.max(c1.r, c1.g, c1.b) - Math.min(c1.r, c1.g, c1.b);
  const chroma2 = Math.max(c2.r, c2.g, c2.b) - Math.min(c2.r, c2.g, c2.b);
  const chromaDiff = Math.abs(chroma1 - chroma2);

  const luma1 = 0.299 * c1.r + 0.587 * c1.g + 0.114 * c1.b;
  const luma2 = 0.299 * c2.r + 0.587 * c2.g + 0.114 * c2.b;
  const avgLuma = (luma1 + luma2) * 0.5;
  const darkBoost =
    c1.a >= 200 && c2.a >= 200 && avgLuma < 95
      ? 1 + 0.55 * (1 - avgLuma / 95)
      : 1;

  return Math.max(rawBase, weightedRgb + chromaDiff * 0.35) * darkBoost;
}

export function colorDistance(
  c1: RgbaColor,
  c2: RgbaColor,
  space: ColorSpaceMetric = 'redmean'
): number {
  return space === 'oklab'
    ? oklabColorDistance(c1, c2)
    : redmeanColorDistance(c1, c2);
}
