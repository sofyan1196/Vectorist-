import {
  colorDistance,
  OKLAB_LEGACY_DISTANCE_SCALE,
  oklabDeltaE,
  rgbaToOklab,
} from './colorSpace';
import { ColorSpaceMetric, PaletteEntry, PaletteRule } from './types';

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export function rgbaToHex(r: number, g: number, b: number, a = 255): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  const to2 = (v: number) => clamp(v).toString(16).padStart(2, '0').toUpperCase();
  return `#${to2(r)}${to2(g)}${to2(b)}${to2(a)}`;
}

export function hexToRgba(hex: string): RgbaColor {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 6) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
      a: 255,
    };
  }
  if (clean.length === 8) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
      a: parseInt(clean.slice(6, 8), 16),
    };
  }
  return { r: 0, g: 0, b: 0, a: 255 };
}

export function argbDistance(c1: RgbaColor, c2: RgbaColor): number {
  const dr = c1.r - c2.r;
  const dg = c1.g - c2.g;
  const db = c1.b - c2.b;
  const da = c1.a - c2.a;
  return Math.sqrt(dr * dr + dg * dg + db * db + da * da);
}

export function perceptualColorDistance(c1: RgbaColor, c2: RgbaColor): number {
  const rMean = (c1.r + c2.r) * 0.5;
  const dr = c1.r - c2.r;
  const dg = c1.g - c2.g;
  const db = c1.b - c2.b;
  const da = c1.a - c2.a;
  const rawBase = Math.sqrt(dr * dr + dg * dg + db * db + da * da);

  // Redmean perceptual RGB weighting + chroma divergence so warm cream vs pure white
  // or yellow vs gold stay distinguishable even when Euclidean RGB distance is ~18-24.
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

export function averageHexColors(hexA: string, hexB: string): string {
  const a = hexToRgba(hexA);
  const b = hexToRgba(hexB);
  return rgbaToHex(
    (a.r + b.r) / 2,
    (a.g + b.g) / 2,
    (a.b + b.b) / 2,
    Math.max(a.a, b.a)
  );
}

interface ColorBucketEntry {
  r: number;
  g: number;
  b: number;
  a: number;
  count: number;
  rawPixels: number;
  coreCount: number;
  deepCoreCount: number;
  coherentCount: number;
  aaTransitionCount: number;
}

/**
 * Deterministic border & corner background detection.
 * Scans the outer frame + 4 corners of the image and returns the dominant uniform
 * opaque background color (#RRGGBBFF) when >= 42% of opaque border pixels (or >= 75%
 * of corners & >= 32% of borders) belong to one contiguous color cluster.
 */
export function detectBorderBackgroundColor(
  data: Uint8ClampedArray,
  width: number,
  height: number
): string | null {
  if (width < 4 || height < 4) return null;

  const samples: RgbaColor[] = [];
  const samplePixel = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    if (data[idx + 3] >= 220) {
      samples.push({
        r: data[idx],
        g: data[idx + 1],
        b: data[idx + 2],
        a: 255,
      });
    }
  };

  const stepX = Math.max(1, Math.floor(width / 64));
  const stepY = Math.max(1, Math.floor(height / 64));
  for (let x = 0; x < width; x += stepX) {
    samplePixel(x, 0);
    samplePixel(x, height - 1);
  }
  for (let y = 1; y < height - 1; y += stepY) {
    samplePixel(0, y);
    samplePixel(width - 1, y);
  }

  if (samples.length < 6) return null;

  const clusters: Array<{ r: number; g: number; b: number; count: number }> = [];
  for (const s of samples) {
    let matched = false;
    for (const c of clusters) {
      if (Math.hypot(s.r - c.r, s.g - c.g, s.b - c.b) <= 22) {
        const n = c.count + 1;
        c.r = (c.r * c.count + s.r) / n;
        c.g = (c.g * c.count + s.g) / n;
        c.b = (c.b * c.count + s.b) / n;
        c.count = n;
        matched = true;
        break;
      }
    }
    if (!matched) {
      clusters.push({ r: s.r, g: s.g, b: s.b, count: 1 });
    }
  }

  clusters.sort((a, b) => b.count - a.count);
  const top = clusters[0];
  if (!top) return null;

  const borderRatio = top.count / samples.length;
  const cornerCoords: Array<[number, number]> = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ];
  let cornerHits = 0;
  for (const [cx, cy] of cornerCoords) {
    const idx = (cy * width + cx) * 4;
    if (
      data[idx + 3] >= 220 &&
      Math.hypot(data[idx] - top.r, data[idx + 1] - top.g, data[idx + 2] - top.b) <= 26
    ) {
      cornerHits++;
    }
  }

  if (borderRatio >= 0.42 || (cornerHits >= 3 && borderRatio >= 0.3)) {
    return rgbaToHex(top.r, top.g, top.b, 255);
  }
  return null;
}

/**
 * Quantizes 32-bit RGBA pixels into a clean palette.
 * - maxColors === 0: Automatic clustering using adaptive color variance & perceptual distance.
 * - maxColors 1..256: Bounded median-cut quantization + k-means refinement.
 */
export function segmentImageColors(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  maxColors: number,
  paletteRules: PaletteRule[],
  tolerance: number,
  sampleScale = 1,
  colorSpace: ColorSpaceMetric = 'redmean',
  simplifyGradients = false
): {
  labelMap: Int32Array; // -1 means transparent/empty, 0..N-1 means palette index
  palette: PaletteEntry[];
  alphaMap: Float32Array;
} {
  const metric = (a: RgbaColor, b: RgbaColor) => colorDistance(a, b, colorSpace);
  const ruleDist = (a: RgbaColor, b: RgbaColor) =>
    colorSpace === 'oklab' ? metric(a, b) : argbDistance(a, b);
  const totalPixels = width * height;
  const alphaMap = new Float32Array(totalPixels);
  const scaleStep = Math.max(1, Math.round(sampleScale));

  // 1. Pre-bucket opaque/semi-transparent pixels in 6-bit quantized ARGB space.
  // Prioritize flat interior core pixels (low 4-neighbor gradient) so anti-aliased
  // fringe transitions don't spawn spurious intermediate halo colors.
  const coreBucketMap = new Map<number, ColorBucketEntry>();
  const allBucketMap = new Map<number, ColorBucketEntry>();
  let nonEmptyPixels = 0;

  const addToBucket = (
    map: Map<number, ColorBucketEntry>,
    r: number,
    g: number,
    b: number,
    a: number,
    weight: number,
    isCore: boolean,
    isDeepCore: boolean,
    isCoherent: boolean,
    isAaTransition: boolean
  ) => {
    const key =
      ((r >> 3) << 15) | ((g >> 3) << 10) | ((b >> 3) << 5) | (a >> 3);
    const existing = map.get(key);
    if (existing) {
      const nextCount = existing.count + weight;
      existing.r = (existing.r * existing.count + r * weight) / nextCount;
      existing.g = (existing.g * existing.count + g * weight) / nextCount;
      existing.b = (existing.b * existing.count + b * weight) / nextCount;
      existing.a = (existing.a * existing.count + a * weight) / nextCount;
      existing.count = nextCount;
      existing.rawPixels += 1;
      if (isCore) existing.coreCount += 1;
      if (isDeepCore) existing.deepCoreCount += 1;
      if (isCoherent) existing.coherentCount += 1;
      if (isAaTransition) existing.aaTransitionCount += 1;
    } else {
      map.set(key, {
        r,
        g,
        b,
        a,
        count: weight,
        rawPixels: 1,
        coreCount: isCore ? 1 : 0,
        deepCoreCount: isDeepCore ? 1 : 0,
        coherentCount: isCoherent ? 1 : 0,
        aaTransitionCount: isAaTransition ? 1 : 0,
      });
    }
  };

  const isPairAaBridge = (
    pr: number,
    pg: number,
    pb: number,
    pa: number,
    idxA: number,
    idxB: number,
    maxPerpDist = 18
  ): boolean => {
    const aa = data[idxA + 3];
    const ba = data[idxB + 3];
    if (aa < 24 && ba < 24) return false;

    const ar = data[idxA],
      ag = data[idxA + 1],
      ab = data[idxA + 2];
    const br = data[idxB],
      bg = data[idxB + 1],
      bb = data[idxB + 2];

    if (pa < 230 && (aa >= 230 || ba >= 230) && (aa < 40 || ba < 40)) {
      return true;
    }

    const vx = br - ar;
    const vy = bg - ag;
    const vz = bb - ab;
    const lenSq = vx * vx + vy * vy + vz * vz;
    if (lenSq < 36 * 36) return false;

    const d1 = Math.abs(pr - ar) + Math.abs(pg - ag) + Math.abs(pb - ab);
    const d2 = Math.abs(pr - br) + Math.abs(pg - bg) + Math.abs(pb - bb);
    if (d1 < 14 || d2 < 14) return false;

    const t =
      ((pr - ar) * vx + (pg - ag) * vy + (pb - ab) * vz) / lenSq;
    if (t <= 0.04 || t >= 0.96) return false;

    // Monotonic luminance guard prevents false AA triggering on dark outlines between lighter fills
    const lumaP = 0.299 * pr + 0.587 * pg + 0.114 * pb;
    const lumaA = 0.299 * ar + 0.587 * ag + 0.114 * ab;
    const lumaB = 0.299 * br + 0.587 * bg + 0.114 * bb;
    const lumaMin = Math.min(lumaA, lumaB) - 10;
    const lumaMax = Math.max(lumaA, lumaB) + 10;
    if (lumaP < lumaMin || lumaP > lumaMax) return false;

    const perp = Math.hypot(
      pr - (ar + t * vx),
      pg - (ag + t * vy),
      pb - (ab + t * vz)
    );
    return perp <= maxPerpDist;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const idx = i * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];
      alphaMap[i] = a / 255;

      if (a < 24) continue;
      nonEmptyPixels++;

      // Measure 4-neighbor gradient and similar-color support
      let maxDiff = 0;
      let similar4 = 0;
      if (x + 1 < width) {
        const n = (i + 1) * 4;
        const d =
          Math.abs(r - data[n]) +
          Math.abs(g - data[n + 1]) +
          Math.abs(b - data[n + 2]) +
          Math.abs(a - data[n + 3]);
        if (d > maxDiff) maxDiff = d;
        if (d <= 22) similar4++;
      }
      if (y + 1 < height) {
        const n = (i + width) * 4;
        const d =
          Math.abs(r - data[n]) +
          Math.abs(g - data[n + 1]) +
          Math.abs(b - data[n + 2]) +
          Math.abs(a - data[n + 3]);
        if (d > maxDiff) maxDiff = d;
        if (d <= 22) similar4++;
      }
      if (x > 0) {
        const n = (i - 1) * 4;
        const d =
          Math.abs(r - data[n]) +
          Math.abs(g - data[n + 1]) +
          Math.abs(b - data[n + 2]) +
          Math.abs(a - data[n + 3]);
        if (d > maxDiff) maxDiff = d;
        if (d <= 22) similar4++;
      }
      if (y > 0) {
        const n = (i - width) * 4;
        const d =
          Math.abs(r - data[n]) +
          Math.abs(g - data[n + 1]) +
          Math.abs(b - data[n + 2]) +
          Math.abs(a - data[n + 3]);
        if (d > maxDiff) maxDiff = d;
        if (d <= 22) similar4++;
      }

      const isInterior = maxDiff <= 22 && a >= 220;

      // Deep core check: uniform across a 5-pixel cross scaled by supersampling factor (2*scaleStep)
      // Multi-pixel JPEG halos & 1-3px AA fringes (including blurred 2x fringes) fail this check.
      const rCore = 2 * scaleStep;
      let isDeepCore = false;
      if (
        isInterior &&
        maxDiff <= 18 &&
        x >= rCore &&
        x + rCore < width &&
        y >= rCore &&
        y + rCore < height
      ) {
        const d2R =
          Math.abs(r - data[(i + rCore) * 4]) +
          Math.abs(g - data[(i + rCore) * 4 + 1]) +
          Math.abs(b - data[(i + rCore) * 4 + 2]);
        const d2L =
          Math.abs(r - data[(i - rCore) * 4]) +
          Math.abs(g - data[(i - rCore) * 4 + 1]) +
          Math.abs(b - data[(i - rCore) * 4 + 2]);
        const d2D =
          Math.abs(r - data[(i + width * rCore) * 4]) +
          Math.abs(g - data[(i + width * rCore) * 4 + 1]) +
          Math.abs(b - data[(i + width * rCore) * 4 + 2]);
        const d2U =
          Math.abs(r - data[(i - width * rCore) * 4]) +
          Math.abs(g - data[(i - width * rCore) * 4 + 1]) +
          Math.abs(b - data[(i - width * rCore) * 4 + 2]);
        if (Math.max(d2R, d2L, d2D, d2U) <= 28) {
          isDeepCore = true;
        }
      }

      // Detect whether this pixel sits as a 1px AA or 2-3px JPEG chroma-subsampled ramp bridge between opposing colors
      let isAaTransition = false;
      if (!isDeepCore) {
        if (
          x > 0 &&
          x + 1 < width &&
          isPairAaBridge(r, g, b, a, (i - 1) * 4, (i + 1) * 4, 24)
        ) {
          isAaTransition = true;
        } else if (
          y > 0 &&
          y + 1 < height &&
          isPairAaBridge(r, g, b, a, (i - width) * 4, (i + width) * 4, 24)
        ) {
          isAaTransition = true;
        } else if (
          x > 0 &&
          x + 1 < width &&
          y > 0 &&
          y + 1 < height &&
          (isPairAaBridge(r, g, b, a, (i - width - 1) * 4, (i + width + 1) * 4, 24) ||
            isPairAaBridge(r, g, b, a, (i - width + 1) * 4, (i + width - 1) * 4, 24))
        ) {
          isAaTransition = true;
        } else {
          // Extended 2-3px (scaled) ramp bridge check catches JPEG 4:2:0 chroma fringes & Gaussian-blurred edges
          const widePerp = 46;
          for (const baseRad of [2, 3, 4]) {
            const rad = baseRad * scaleStep;
            if (x >= rad && x + rad < width && isPairAaBridge(r, g, b, a, (i - rad) * 4, (i + rad) * 4, widePerp)) {
              isAaTransition = true;
              break;
            }
            if (y >= rad && y + rad < height && isPairAaBridge(r, g, b, a, (i - width * rad) * 4, (i + width * rad) * 4, widePerp)) {
              isAaTransition = true;
              break;
            }
          }
        }
      }

      const isCoherent = isDeepCore || (isInterior && !isAaTransition) || (!isAaTransition && similar4 >= 1);

      addToBucket(
        allBucketMap,
        r,
        g,
        b,
        a,
        isDeepCore ? 6 : isInterior ? 3 : isCoherent ? 2 : 1,
        isInterior,
        isDeepCore,
        isCoherent,
        isAaTransition
      );
      if (isInterior) {
        addToBucket(
          coreBucketMap,
          r,
          g,
          b,
          a,
          isDeepCore ? 3 : 1,
          true,
          isDeepCore,
          isCoherent,
          isAaTransition
        );
      }
    }
  }

  let buckets =
    coreBucketMap.size > 0
      ? Array.from(coreBucketMap.values())
      : Array.from(allBucketMap.values());
  if (buckets.length === 0) {
    return {
      labelMap: new Int32Array(totalPixels).fill(-1),
      palette: [],
      alphaMap,
    };
  }

  // Filter out locked colors from rules to preserve them cleanly
  const lockedColors = paletteRules
    .filter((rule) => rule.locked && rule.action !== 'transparent')
    .map((rule) => hexToRgba(rule.sourceHex));

  let centroids: RgbaColor[];

  if (maxColors === 0) {
    // Auto-detect dominant distinct colors via greedy peak merging on deep-core buckets first,
    // then flat interior core buckets while rejecting monotonic JPEG/AA blend halos.
    buckets.sort(
      (a, b) =>
        b.deepCoreCount - a.deepCoreCount ||
        b.count - a.count
    );
    centroids = [...lockedColors];
    const autoDistThreshold = Math.max(4, tolerance * 0.9);
    const minCoreMass = Math.min(20, Math.max(3, Math.floor(nonEmptyPixels * 0.00015)));
    const hasAnyDeepCore = buckets.some((b) => b.deepCoreCount >= 4);

    for (const bucket of buckets) {
      if (bucket.count < minCoreMass && centroids.length >= 2) continue;
      const candidate: RgbaColor = {
        r: Math.round(bucket.r),
        g: Math.round(bucket.g),
        b: Math.round(bucket.b),
        a: Math.round(bucket.a >= 235 ? 255 : bucket.a),
      };
      const tooClose = centroids.some(
        (c) => metric(c, candidate) < autoDistThreshold
      );
      if (tooClose) continue;

      // Suppress flat edge-halo buckets that lack deep 5x5 core support AND sit monotonically between existing centroids
      if (hasAnyDeepCore && bucket.deepCoreCount < 4 && centroids.length >= 2) {
        const isMonotonicHalo = isBlendBetweenCentroids(
          candidate,
          centroids,
          56,
          true,
          colorSpace
        );
        if (isMonotonicHalo) continue;
      }

      centroids.push(candidate);
      if (centroids.length >= 32) break;
    }

    // Second pass on allBucketMap:
    // 1) Coherent thin strokes / small highlights / shaded details (low aaTransition ratio & non-monotonic) only need >= autoDistThreshold
    // 2) Predominantly AA boundary buckets still require strict thinLineThreshold & non-collinearity to suppress 1-3px halos
    const allBuckets = Array.from(allBucketMap.values()).sort(
      (a, b) => b.count - a.count
    );
    const aaHaloThreshold = Math.max(42, autoDistThreshold * 1.75);
    for (const bucket of allBuckets) {
      if (bucket.a < 180 || bucket.rawPixels < 4) continue;
      const aaRatio = bucket.aaTransitionCount / Math.max(1, bucket.rawPixels);
      const isCoherentFeature =
        aaRatio <= 0.45 && (bucket.coreCount >= 2 || bucket.coherentCount >= 4);

      const candidate: RgbaColor = {
        r: Math.round(bucket.r),
        g: Math.round(bucket.g),
        b: Math.round(bucket.b),
        a: Math.round(bucket.a >= 235 ? 255 : bucket.a),
      };
      if (
        candidate.a < 235 &&
        centroids.some(
          (c) =>
            c.a >= 235 &&
            (colorSpace === 'oklab'
              ? oklabDeltaE(c, candidate, false) * OKLAB_LEGACY_DISTANCE_SCALE
              : Math.hypot(c.r - candidate.r, c.g - candidate.g, c.b - candidate.b)) <
              Math.max(16, autoDistThreshold)
        )
      ) {
        continue;
      }

      if (isCoherentFeature) {
        const distinctFromAll = centroids.every(
          (c) => metric(c, candidate) >= autoDistThreshold
        );
        if (distinctFromAll) {
          if (
            hasAnyDeepCore &&
            bucket.deepCoreCount < 4 &&
            centroids.length >= 2 &&
            isBlendBetweenCentroids(candidate, centroids, 56, true, colorSpace)
          ) {
            continue;
          }
          centroids.push(candidate);
          if (centroids.length >= 32) break;
        }
      } else if (bucket.count >= 12) {
        const farFromAll = centroids.every(
          (c) => metric(c, candidate) >= aaHaloThreshold
        );
        if (
          farFromAll &&
          !isBlendBetweenCentroids(candidate, centroids, 54, true, colorSpace)
        ) {
          centroids.push(candidate);
          if (centroids.length >= 32) break;
        }
      }
    }

    if (centroids.length === 0) {
      const top = buckets[0];
      centroids.push({
        r: Math.round(top.r),
        g: Math.round(top.g),
        b: Math.round(top.b),
        a: Math.round(top.a),
      });
    }
  } else {
    // Include coherent thin-line/accent buckets from allBucketMap alongside core buckets
    // so bounded quantization does not drop dark outlines or small saturated accents.
    const quantBuckets: ColorBucketEntry[] = [...buckets];
    if (coreBucketMap.size > 0) {
      for (const b of allBucketMap.values()) {
        if (b.a < 180 || b.coreCount > 0) continue;
        const aaRatio = b.aaTransitionCount / Math.max(1, b.rawPixels);
        if (aaRatio <= 0.45 && b.coherentCount >= 4) {
          const farFromCore = quantBuckets.every(
            (cb) => metric(cb, b) >= 18
          );
          if (farFromCore) {
            quantBuckets.push({
              ...b,
              count: Math.max(b.rawPixels, Math.round(b.coherentCount * 1.5)),
            });
          }
        }
      }
    }

    const targetK = Math.max(1, Math.min(256, Math.round(maxColors)));
    centroids = medianCut(
      quantBuckets,
      Math.max(1, targetK - lockedColors.length),
      colorSpace
    );
    centroids = [...lockedColors, ...centroids].slice(0, targetK);

    // 2 rounds of weighted k-means refinement for crisp centroid placement
    for (let iter = 0; iter < 2; iter++) {
      const sums = centroids.map(() => ({ r: 0, g: 0, b: 0, a: 0, w: 0 }));
      for (const bucket of quantBuckets) {
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let c = 0; c < centroids.length; c++) {
          const d =
            colorSpace === 'oklab'
              ? metric(bucket, centroids[c])
              : argbDistance(bucket, centroids[c]);
          if (d < bestDist) {
            bestDist = d;
            bestIdx = c;
          }
        }
        const s = sums[bestIdx];
        s.r += bucket.r * bucket.count;
        s.g += bucket.g * bucket.count;
        s.b += bucket.b * bucket.count;
        s.a += bucket.a * bucket.count;
        s.w += bucket.count;
      }
      for (let c = lockedColors.length; c < centroids.length; c++) {
        if (sums[c].w > 0) {
          centroids[c] = {
            r: Math.round(sums[c].r / sums[c].w),
            g: Math.round(sums[c].g / sums[c].w),
            b: Math.round(sums[c].b / sums[c].w),
            a: Math.round(sums[c].a / sums[c].w >= 235 ? 255 : sums[c].a / sums[c].w),
          };
        }
      }
    }
  }

  // Deduplicate centroids that converged too close (or split a flat fill on JPEG block noise).
  // Use a conservative fraction of tolerance capped at 18 so distinct dark/pastel pairs stay intact
  // while near-identical noise shades (delta RGB ~6-15) collapse cleanly back into one flat fill.
  const dedupeDist =
    maxColors > 0
      ? Math.max(4, Math.min(18, tolerance * 0.58))
      : 4;
  const uniqueCentroids: RgbaColor[] = [];
  for (let i = 0; i < centroids.length; i++) {
    const c = centroids[i];
    const isLocked = i < lockedColors.length;
    if (
      isLocked ||
      !uniqueCentroids.some((u) => {
        if (colorSpace === 'oklab') {
          return metric(u, c) < dedupeDist;
        }
        return argbDistance(u, c) < dedupeDist;
      })
    ) {
      uniqueCentroids.push(c);
    }
  }
  centroids = uniqueCentroids;

  // Apply palette rules (remap / transparent / merge)
  const effectiveHexes = centroids.map((c) => {
    const hex = rgbaToHex(c.r, c.g, c.b, c.a);
    for (const rule of paletteRules) {
      const src = hexToRgba(rule.sourceHex);
      if (ruleDist(c, src) <= Math.max(8, tolerance)) {
        if (rule.action === 'transparent') return '#00000000';
        if (rule.action === 'remap' || rule.action === 'merge') return rule.targetHex;
      }
    }
    return hex;
  });

  // Merge centroids that now share the same effectiveHex
  const hexToFinalId = new Map<string, number>();
  const finalCentroids: RgbaColor[] = [];
  const finalHexes: string[] = [];
  const centroidRemap = new Int32Array(centroids.length);

  for (let i = 0; i < centroids.length; i++) {
    const targetHex = effectiveHexes[i];
    if (targetHex === '#00000000') {
      centroidRemap[i] = -1;
      continue;
    }
    if (hexToFinalId.has(targetHex)) {
      centroidRemap[i] = hexToFinalId.get(targetHex)!;
    } else {
      const id = finalHexes.length;
      hexToFinalId.set(targetHex, id);
      finalHexes.push(targetHex);
      finalCentroids.push(hexToRgba(targetHex));
      centroidRemap[i] = id;
    }
  }

  // 2. Assign every pixel to nearest centroid (using RGB distance for semi-transparent AA pixels so they snap cleanly to the core shape color rather than background bleed!)
  const labelMap = new Int32Array(totalPixels).fill(-1);
  const counts = new Int32Array(finalHexes.length);

  const centroidOklab =
    colorSpace === 'oklab' ? centroids.map((c) => rgbaToOklab(c)) : null;

  for (let i = 0; i < totalPixels; i++) {
    const idx = i * 4;
    const a = data[idx + 3];
    // Sub-pixel alpha cutoff at 124 (~49% coverage) determines solid region membership;
    // the exact alpha fraction is still preserved in alphaMap for sub-pixel boundary placement!
    if (a < 124) {
      labelMap[i] = -1;
      continue;
    }
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];

    let bestC = 0;
    let bestDist = Infinity;
    if (centroidOklab) {
      const po = rgbaToOklab({ r, g, b });
      for (let c = 0; c < centroids.length; c++) {
        const co = centroidOklab[c];
        const dL = po.L - co.L;
        const dA = po.a - co.a;
        const dB = po.b - co.b;
        const da = a >= 220 ? (a - centroids[c].a) / 255 : 0;
        const d = dL * dL + 1.35 * dA * dA + 1.35 * dB * dB + da * da;
        if (d < bestDist) {
          bestDist = d;
          bestC = c;
        }
      }
    } else {
      for (let c = 0; c < centroids.length; c++) {
        const cen = centroids[c];
        const dr = r - cen.r;
        const dg = g - cen.g;
        const db = b - cen.b;
        const da = a >= 220 ? a - cen.a : 0;
        const d = dr * dr + dg * dg + db * db + da * da;
        if (d < bestDist) {
          bestDist = d;
          bestC = c;
        }
      }
    }

    const mappedId = centroidRemap[bestC];
    labelMap[i] = mappedId;
    if (mappedId >= 0) {
      counts[mappedId]++;
    }
  }

  // 2b. Anti-aliasing Edge Snap Pass:
  // A pixel blended between region A and region B can sit closer in Euclidean RGB space
  // to an unrelated 3rd palette color C (creating false 1px edge speckles that fracture borders).
  // Re-evaluate non-core pixels against the local RGB segment of their actual neighboring core regions.
  if (finalCentroids.length >= 3) {
    const rgbDist = (r: number, g: number, b: number, cen: RgbaColor) =>
      Math.hypot(r - cen.r, g - cen.g, b - cen.b);

    const isNearPure = new Uint8Array(totalPixels);
    for (let i = 0; i < totalPixels; i++) {
      const lid = labelMap[i];
      if (lid < 0) continue;
      const idx = i * 4;
      if (rgbDist(data[idx], data[idx + 1], data[idx + 2], finalCentroids[lid]) <= 18) {
        isNearPure[i] = 1;
      }
    }

    // A pixel is a true "core" anchor only if it is near-pure AND supported by >= 2 near-pure 8-neighbors
    const isCorePixel = new Uint8Array(totalPixels);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        if (!isNearPure[i]) continue;
        const lid = labelMap[i];
        let pureNeighbors = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const ni = ny * width + nx;
            if (isNearPure[ni] && labelMap[ni] === lid) {
              pureNeighbors++;
            }
          }
        }
        if (pureNeighbors >= 2) {
          isCorePixel[i] = 1;
        }
      }
    }

    const updatedLabels = new Int32Array(labelMap);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const currL = labelMap[i];
        if (currL < 0 || isCorePixel[i]) continue;

        const idx = i * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const dSelf = rgbDist(r, g, b, finalCentroids[currL]);

        // Gather distinct neighboring core region labels in a 5x5 window
        const localCoreLabels: number[] = [];
        let currHasCoreSupport = false;
        let same4Count = 0;

        for (let dy = -2; dy <= 2; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -2; dx <= 2; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const ni = ny * width + nx;
            const nl = labelMap[ni];
            if (Math.abs(dx) + Math.abs(dy) === 1 && nl === currL) {
              same4Count++;
            }
            if (nl >= 0 && isCorePixel[ni]) {
              if (nl === currL) currHasCoreSupport = true;
              if (!localCoreLabels.includes(nl)) {
                localCoreLabels.push(nl);
              }
            }
          }
        }

        // Fitur tipis (hanya satu warna inti di sekitarnya): piksel tepinya adalah campuran
        // warna garis + latar. Jarak RGB terdekat bisa salah (abu-abu dikira merah).
        if (localCoreLabels.length === 1 && dSelf > 18) {
          const bg = localCoreLabels[0];
          const cb = finalCentroids[bg];
          let best = -1;
          let bestD = 24;
          let bestT = 0;
          for (let c = 0; c < finalCentroids.length; c++) {
            if (c === bg) continue;
            const vx = finalCentroids[c].r - cb.r;
            const vy = finalCentroids[c].g - cb.g;
            const vz = finalCentroids[c].b - cb.b;
            const lenSq = vx * vx + vy * vy + vz * vz;
            if (lenSq < 1) continue;
            // Lewati warna yang hanya campuran latar + warna lain yang lebih jauh (halo)
            const isMix = finalCentroids.some((e, k) => {
              const ex = e.r - cb.r, ey = e.g - cb.g, ez = e.b - cb.b;
              const eSq = ex * ex + ey * ey + ez * ez;
              if (k === c || k === bg || eSq <= lenSq) return false;
              const u = (vx * ex + vy * ey + vz * ez) / eSq;
              return u > 0 && u < 1 && Math.hypot(vx - u * ex, vy - u * ey, vz - u * ez) < 12;
            });
            if (isMix) continue;
            const t = Math.max(0, Math.min(1, ((r - cb.r) * vx + (g - cb.g) * vy + (b - cb.b) * vz) / lenSq));
            const d = Math.hypot(r - cb.r - t * vx, g - cb.g - t * vy, b - cb.b - t * vz);
            if (d < bestD) {
              bestD = d;
              best = c;
              bestT = t;
            }
          }
          if (best >= 0 && (best === currL || bestD + 8 < dSelf)) {
            updatedLabels[i] = bestT >= 0.35 ? best : bg;
            continue;
          }
        }

        if (localCoreLabels.length >= 2) {
          let bestPairDist = Infinity;
          let bestSnapLabel = currL;

          for (let aIdx = 0; aIdx < localCoreLabels.length; aIdx++) {
            const la = localCoreLabels[aIdx];
            const ca = finalCentroids[la];
            for (let bIdx = aIdx + 1; bIdx < localCoreLabels.length; bIdx++) {
              const lb = localCoreLabels[bIdx];
              const cb = finalCentroids[lb];
              const vx = cb.r - ca.r;
              const vy = cb.g - ca.g;
              const vz = cb.b - ca.b;
              const lenSq = vx * vx + vy * vy + vz * vz;
              if (lenSq < 1) continue;
              const t = Math.max(
                0,
                Math.min(1, ((r - ca.r) * vx + (g - ca.g) * vy + (b - ca.b) * vz) / lenSq)
              );
              const segDist = Math.hypot(
                r - (ca.r + t * vx),
                g - (ca.g + t * vy),
                b - (ca.b + t * vz)
              );
              if (segDist < bestPairDist) {
                bestPairDist = segDist;
                bestSnapLabel = t <= 0.5 ? la : lb;
              }
            }
          }

          if (
            bestSnapLabel !== currL &&
            ((bestPairDist <= 24 &&
              ((dSelf > 16 && bestPairDist + 12 < dSelf) ||
                (!currHasCoreSupport && same4Count <= 1 && bestPairDist <= 18))) ||
              (dSelf > 45 && bestPairDist <= 34 && bestPairDist * 2.2 < dSelf))
          ) {
            updatedLabels[i] = bestSnapLabel;
            continue;
          }
        }

        // Wide/upscaled AA border fallback: when a strongly impure pixel (dSelf > 45) sits inside
        // a 2-4px transition band where pure core anchors lie outside 5x5 (e.g. Purple<->Gold or
        // Yellow<->Purple creating false Orange/Gold slivers), scan up to r=5 for core anchors and
        // snap only if the pixel sits tightly on the local A<->B linear sRGB blend segment.
        if (dSelf > 45 && !currHasCoreSupport && localCoreLabels.length < 2) {
          const wideCoreLabels: number[] = [...localCoreLabels];
          let wideCurrHasCore = false;
          for (let dy = -5; dy <= 5; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= height) continue;
            for (let dx = -5; dx <= 5; dx++) {
              if (Math.abs(dx) <= 2 && Math.abs(dy) <= 2) continue;
              const nx = x + dx;
              if (nx < 0 || nx >= width) continue;
              const ni = ny * width + nx;
              const nl = labelMap[ni];
              if (nl >= 0 && isCorePixel[ni]) {
                if (nl === currL) wideCurrHasCore = true;
                if (!wideCoreLabels.includes(nl)) {
                  wideCoreLabels.push(nl);
                }
              }
            }
          }
          if (!wideCurrHasCore && wideCoreLabels.length >= 2) {
            let bestPairDist = Infinity;
            let bestSnapLabel = currL;
            for (let aIdx = 0; aIdx < wideCoreLabels.length; aIdx++) {
              const la = wideCoreLabels[aIdx];
              const ca = finalCentroids[la];
              for (let bIdx = aIdx + 1; bIdx < wideCoreLabels.length; bIdx++) {
                const lb = wideCoreLabels[bIdx];
                const cb = finalCentroids[lb];
                const vx = cb.r - ca.r;
                const vy = cb.g - ca.g;
                const vz = cb.b - ca.b;
                const lenSq = vx * vx + vy * vy + vz * vz;
                if (lenSq < 32 * 32) continue;
                const t = Math.max(
                  0,
                  Math.min(1, ((r - ca.r) * vx + (g - ca.g) * vy + (b - ca.b) * vz) / lenSq)
                );
                const segDist = Math.hypot(
                  r - (ca.r + t * vx),
                  g - (ca.g + t * vy),
                  b - (ca.b + t * vz)
                );
                if (segDist < bestPairDist) {
                  bestPairDist = segDist;
                  bestSnapLabel = t <= 0.5 ? la : lb;
                }
              }
            }
            if (
              bestSnapLabel !== currL &&
              bestPairDist <= 34 &&
              bestPairDist * 2.2 < dSelf
            ) {
              updatedLabels[i] = bestSnapLabel;
              continue;
            }
          }
        }

        // Suppress isolated impure halo pixels with zero core support of their own
        // that touch a single dominant 4-neighbor region (preserve pure 1px specks where dSelf <= 22).
        if (dSelf > 22 && !currHasCoreSupport && same4Count === 0 && localCoreLabels.length >= 1) {
          let best4 = -1;
          let best4Dist = Infinity;
          const dirs = [
            x > 0 ? i - 1 : -1,
            x + 1 < width ? i + 1 : -1,
            y > 0 ? i - width : -1,
            y + 1 < height ? i + width : -1,
          ];
          for (const ni of dirs) {
            if (ni < 0) continue;
            const nl = labelMap[ni];
            if (nl >= 0 && nl !== currL) {
              const d = rgbDist(r, g, b, finalCentroids[nl]);
              if (d < best4Dist) {
                best4Dist = d;
                best4 = nl;
              }
            }
          }
          if (best4 >= 0) {
            updatedLabels[i] = best4;
          }
        }
      }
    }

    counts.fill(0);
    for (let i = 0; i < totalPixels; i++) {
      labelMap[i] = updatedLabels[i];
      if (labelMap[i] >= 0) {
        counts[labelMap[i]]++;
      }
    }

    // Clean remaining tiny 1-4px non-core AA sliver components lying on the RGB blend segment
    // between two distinct neighboring core regions (e.g. after merging two similar colors).
    const visited = new Uint8Array(totalPixels);
    const queue = new Int32Array(totalPixels);
    for (let i = 0; i < totalPixels; i++) {
      const currL = labelMap[i];
      if (currL < 0 || visited[i] || isCorePixel[i]) continue;

      let head = 0;
      let tail = 0;
      queue[tail++] = i;
      visited[i] = 1;
      let hasCoreMember = false;

      while (head < tail) {
        const p = queue[head++];
        if (isCorePixel[p]) hasCoreMember = true;
        if (tail > 5) continue;
        const px = p % width;
        const py = (p - px) / width;
        if (px + 1 < width && !visited[p + 1] && labelMap[p + 1] === currL) {
          visited[p + 1] = 1;
          queue[tail++] = p + 1;
        }
        if (px > 0 && !visited[p - 1] && labelMap[p - 1] === currL) {
          visited[p - 1] = 1;
          queue[tail++] = p - 1;
        }
        if (py + 1 < height && !visited[p + width] && labelMap[p + width] === currL) {
          visited[p + width] = 1;
          queue[tail++] = p + width;
        }
        if (py > 0 && !visited[p - width] && labelMap[p - width] === currL) {
          visited[p - width] = 1;
          queue[tail++] = p - width;
        }
      }

      if (hasCoreMember || tail > 4) continue;

      const localCores: number[] = [];
      for (let k = 0; k < tail; k++) {
        const p = queue[k];
        const px = p % width;
        const py = (p - px) / width;
        for (let dy = -2; dy <= 2; dy++) {
          const ny = py + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -2; dx <= 2; dx++) {
            const nx = px + dx;
            if (nx < 0 || nx >= width) continue;
            const ni = ny * width + nx;
            const nl = labelMap[ni];
            if (nl >= 0 && nl !== currL && isCorePixel[ni] && !localCores.includes(nl)) {
              localCores.push(nl);
            }
          }
        }
      }

      if (localCores.length < 2) continue;

      let allBlended = true;
      const snapTargets = new Int32Array(tail);
      for (let k = 0; k < tail; k++) {
        const p = queue[k];
        const idx = p * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const dSelf = rgbDist(r, g, b, finalCentroids[currL]);
        if (dSelf <= 14) {
          allBlended = false;
          break;
        }
        let bestPairDist = Infinity;
        let bestSnap = currL;
        for (let aIdx = 0; aIdx < localCores.length; aIdx++) {
          const la = localCores[aIdx];
          const ca = finalCentroids[la];
          for (let bIdx = aIdx + 1; bIdx < localCores.length; bIdx++) {
            const lb = localCores[bIdx];
            const cb = finalCentroids[lb];
            const vx = cb.r - ca.r;
            const vy = cb.g - ca.g;
            const vz = cb.b - ca.b;
            const lenSq = vx * vx + vy * vy + vz * vz;
            if (lenSq < 1) continue;
            const t = Math.max(
              0,
              Math.min(1, ((r - ca.r) * vx + (g - ca.g) * vy + (b - ca.b) * vz) / lenSq)
            );
            const segDist = Math.hypot(
              r - (ca.r + t * vx),
              g - (ca.g + t * vy),
              b - (ca.b + t * vz)
            );
            if (segDist < bestPairDist) {
              bestPairDist = segDist;
              bestSnap = t <= 0.5 ? la : lb;
            }
          }
        }
        if (bestPairDist > 34) {
          allBlended = false;
          break;
        }
        snapTargets[k] = bestSnap;
      }

      if (allBlended) {
        for (let k = 0; k < tail; k++) {
          const p = queue[k];
          const oldL = labelMap[p];
          const newL = snapTargets[k];
          if (newL !== oldL && newL >= 0) {
            labelMap[p] = newL;
            counts[oldL]--;
            counts[newL]++;
          }
        }
      }
    }

    // 2c. Multi-pixel JPEG & AA Boundary Halo Ribbon Absorption:
    // Suppresses narrow 1-3px boundary-halo components that lack deep 5x5 uniform core
    // support AND are monotonically sandwiched between two larger neighboring regions A and B.
    const lockedLabelSet = new Set<number>();
    for (let lid = 0; lid < finalHexes.length; lid++) {
      const rgba = hexToRgba(finalHexes[lid]);
      if (
        paletteRules.some(
          (r) =>
            (r.locked || r.action === 'remap' || r.action === 'merge') &&
            (r.targetHex === finalHexes[lid] ||
              ruleDist(hexToRgba(r.sourceHex), rgba) <= Math.max(8, tolerance))
        )
      ) {
        lockedLabelSet.add(lid);
      }
    }

    const rDeep = 2 * scaleStep;
    const isDeep5x5Core = new Uint8Array(totalPixels);
    const colorDeepCoreCount = new Int32Array(finalHexes.length);
    for (let y = rDeep; y < height - rDeep; y++) {
      for (let x = rDeep; x < width - rDeep; x++) {
        const i = y * width + x;
        const lid = labelMap[i];
        if (lid < 0) continue;
        let allSame = true;
        for (let d = 1; d <= rDeep; d++) {
          if (
            labelMap[i + d] !== lid ||
            labelMap[i - d] !== lid ||
            labelMap[i + d * width] !== lid ||
            labelMap[i - d * width] !== lid
          ) {
            allSame = false;
            break;
          }
        }
        if (allSame) {
          const diagD = scaleStep;
          if (
            labelMap[(y - diagD) * width + (x - diagD)] === lid &&
            labelMap[(y - diagD) * width + (x + diagD)] === lid &&
            labelMap[(y + diagD) * width + (x - diagD)] === lid &&
            labelMap[(y + diagD) * width + (x + diagD)] === lid
          ) {
            isDeep5x5Core[i] = 1;
            colorDeepCoreCount[lid]++;
          }
        }
      }
    }

    const initialCounts = new Int32Array(counts);
    const haloCompVisited = new Uint8Array(totalPixels);
    const haloQueue = new Int32Array(totalPixels);
    for (let pass = 0; pass < 2; pass++) {
      haloCompVisited.fill(0);
      let anyChanged = false;

      for (let i = 0; i < totalPixels; i++) {
        const currL = labelMap[i];
        if (currL < 0 || haloCompVisited[i] || lockedLabelSet.has(currL)) continue;
        if (counts[currL] > nonEmptyPixels * 0.08) continue;
        if (colorDeepCoreCount[currL] > initialCounts[currL] * 0.2) continue;

        let head = 0;
        let tail = 0;
        haloQueue[tail++] = i;
        haloCompVisited[i] = 1;
        let deepCount = 0;
        const contactCounts = new Map<number, number>();
        let totalContacts = 0;

        while (head < tail) {
          const p = haloQueue[head++];
          if (isDeep5x5Core[p]) deepCount++;
          const px = p % width;
          const py = (p - px) / width;

          const checkN = (np: number) => {
            const nl = labelMap[np];
            if (nl === currL) {
              if (!haloCompVisited[np]) {
                haloCompVisited[np] = 1;
                haloQueue[tail++] = np;
              }
            } else if (nl >= 0) {
              contactCounts.set(nl, (contactCounts.get(nl) || 0) + 1);
              totalContacts++;
            }
          };

          if (px + 1 < width) checkN(p + 1);
          if (px > 0) checkN(p - 1);
          if (py + 1 < height) checkN(p + width);
          if (py > 0) checkN(p - width);
        }

        if (tail === 0 || totalContacts < 4) continue;
        if (deepCount > Math.floor(tail * 0.12)) continue;
        if (tail > nonEmptyPixels * 0.06) continue;

        const sortedContacts = Array.from(contactCounts.entries())
          .filter(([nl]) => counts[nl] > tail)
          .sort((a, b) => b[1] - a[1]);
        if (sortedContacts.length < 2) continue;

        const [la, cntA] = sortedContacts[0];
        const [lb, cntB] = sortedContacts[1];
        if (cntA + cntB < totalContacts * 0.72) continue;
        if (Math.min(cntA, cntB) < totalContacts * 0.16) continue;

        const ca = finalCentroids[la];
        const cb = finalCentroids[lb];
        const cc = finalCentroids[currL];
        const dx = cb.r - ca.r;
        const dy = cb.g - ca.g;
        const dz = cb.b - ca.b;
        const lenSq = dx * dx + dy * dy + dz * dz;
        if (lenSq < 32 * 32) continue;

        const tRaw = ((cc.r - ca.r) * dx + (cc.g - ca.g) * dy + (cc.b - ca.b) * dz) / lenSq;
        if (tRaw < 0.02 || tRaw > 0.98) continue;

        const lumaC = 0.299 * cc.r + 0.587 * cc.g + 0.114 * cc.b;
        const lumaA = 0.299 * ca.r + 0.587 * ca.g + 0.114 * ca.b;
        const lumaB = 0.299 * cb.r + 0.587 * cb.g + 0.114 * cb.b;
        if (lumaC < Math.min(lumaA, lumaB) - 10 || lumaC > Math.max(lumaA, lumaB) + 10) {
          continue;
        }

        const perp = Math.hypot(
          cc.r - (ca.r + tRaw * dx),
          cc.g - (ca.g + tRaw * dy),
          cc.b - (ca.b + tRaw * dz)
        );
        const maxRibbonPerp = Math.min(62, Math.max(tolerance * 1.4, Math.sqrt(lenSq) * 0.175));
        if (perp > maxRibbonPerp) continue;

        // Absorb entire halo ribbon into its true neighboring anchor colors A / B
        for (let k = 0; k < tail; k++) {
          const p = haloQueue[k];
          const pIdx = p * 4;
          const r = data[pIdx];
          const g = data[pIdx + 1];
          const b = data[pIdx + 2];
          const da = rgbDist(r, g, b, ca);
          const db = rgbDist(r, g, b, cb);
          const target = da <= db ? la : lb;
          labelMap[p] = target;
          counts[currL]--;
          counts[target]++;
        }
        anyChanged = true;
      }

      if (!anyChanged) break;
    }
  }

  // 2d. JPEG Edge-Overshoot & Near-Duplicate Minor Shade Absorption:
  // Catches artifacts that Stage 2c intentionally misses:
  //  - Dark/light JPEG overshoot crusts (e.g. #030403 wrapping #111211 line art) that sit
  //    OUTSIDE the [A, B] blend segment (non-monotonic endpoint overshoot) with ~0% 5x5 core.
  //  - Near-duplicate minor shades (e.g. #25114F beside #251257, dRGB=8) split by darkBoost
  //    or JPEG ringing when auto-detecting palette colors at moderate+ tolerance.
  if (finalCentroids.length >= 2 && tolerance >= 10) {
    const lockedLabelSet2d = new Set<number>();
    for (let lid = 0; lid < finalHexes.length; lid++) {
      const rgba = hexToRgba(finalHexes[lid]);
      if (
        paletteRules.some(
          (r) =>
            (r.locked || r.action === 'remap' || r.action === 'merge') &&
            (r.targetHex === finalHexes[lid] ||
              ruleDist(hexToRgba(r.sourceHex), rgba) <= Math.max(8, tolerance))
        )
      ) {
        lockedLabelSet2d.add(lid);
      }
    }

    const rDeep2d = 2 * scaleStep;
    const coreCount2d = new Int32Array(finalHexes.length);
    for (let y = rDeep2d; y < height - rDeep2d; y++) {
      const row = y * width;
      for (let x = rDeep2d; x < width - rDeep2d; x++) {
        const i = row + x;
        const lid = labelMap[i];
        if (lid < 0) continue;
        let allSame = true;
        for (let d = 1; d <= rDeep2d; d++) {
          if (
            labelMap[i + d] !== lid ||
            labelMap[i - d] !== lid ||
            labelMap[i + d * width] !== lid ||
            labelMap[i - d * width] !== lid
          ) {
            allSame = false;
            break;
          }
        }
        if (allSame) {
          const diagD = scaleStep;
          if (
            labelMap[(y - diagD) * width + (x - diagD)] === lid &&
            labelMap[(y - diagD) * width + (x + diagD)] === lid &&
            labelMap[(y + diagD) * width + (x - diagD)] === lid &&
            labelMap[(y + diagD) * width + (x + diagD)] === lid
          ) {
            coreCount2d[lid]++;
          }
        }
      }
    }

    const countBefore2d = new Int32Array(counts);
    const isAnchor = new Uint8Array(finalHexes.length);
    let anchorCount = 0;
    for (let lid = 0; lid < finalHexes.length; lid++) {
      const c = countBefore2d[lid];
      if (c <= 0 || finalCentroids[lid].a < 200) continue;
      if (
        lockedLabelSet2d.has(lid) ||
        coreCount2d[lid] >= Math.max(24, Math.floor(c * 0.25))
      ) {
        isAnchor[lid] = 1;
        anchorCount++;
      }
    }

    if (anchorCount >= 1) {
      // Build 4-neighbor inter-label contact matrix
      const numLabels = finalHexes.length;
      const contacts = new Map<number, Map<number, number>>();
      const addContact = (a: number, b: number) => {
        if (a === b || a < 0 || b < 0) return;
        let mA = contacts.get(a);
        if (!mA) {
          mA = new Map<number, number>();
          contacts.set(a, mA);
        }
        mA.set(b, (mA.get(b) || 0) + 1);
        let mB = contacts.get(b);
        if (!mB) {
          mB = new Map<number, number>();
          contacts.set(b, mB);
        }
        mB.set(a, (mB.get(a) || 0) + 1);
      };

      for (let y = 0; y < height; y++) {
        const row = y * width;
        for (let x = 0; x < width; x++) {
          const i = row + x;
          const l = labelMap[i];
          if (l < 0) continue;
          if (x + 1 < width) {
            const lr = labelMap[i + 1];
            if (lr >= 0 && lr !== l) addContact(l, lr);
          }
          if (y + 1 < height) {
            const ld = labelMap[i + width];
            if (ld >= 0 && ld !== l) addContact(l, ld);
          }
        }
      }

      const lumaOf = (c: RgbaColor) => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
      const rgbDistOf = (a: RgbaColor, b: RgbaColor) =>
        Math.hypot(a.r - b.r, a.g - b.g, a.b - b.b);

      const mergeTarget = new Int32Array(numLabels);
      for (let i = 0; i < numLabels; i++) mergeTarget[i] = i;

      const resolveRoot = (id: number): number => {
        let cur = id;
        while (mergeTarget[cur] !== cur) cur = mergeTarget[cur];
        return cur;
      };

      // Pass A: Zero-deep-core JPEG edge-overshoot ribbons (e.g. #030403 on #111211,
      // #1C1A13/#14120C/#0F0D06/#050301 on #24231F, #22062D/#23051F/#1D0A42 on #251257).
      const proxLimit = Math.max(28, tolerance * 1.65);
      for (let iter = 0; iter < 5; iter++) {
        let mergedAny = false;
        for (let lid = 0; lid < numLabels; lid++) {
          if (mergeTarget[lid] !== lid || isAnchor[lid] || lockedLabelSet2d.has(lid)) continue;
          const cCount = countBefore2d[lid];
          if (cCount <= 0 || cCount > nonEmptyPixels * 0.08) continue;
          const cc = finalCentroids[lid];
          if (cc.a < 200) continue;
          const coreRatio = coreCount2d[lid] / Math.max(1, cCount);
          if (coreRatio > 0.05) continue;

          const nbMap = contacts.get(lid);
          if (!nbMap || nbMap.size === 0) continue;

          // Aggregate border contacts by resolved root label
          const rootContacts = new Map<number, number>();
          let totalBorder = 0;
          for (const [nbId, cnt] of nbMap.entries()) {
            const rootNb = resolveRoot(nbId);
            if (rootNb === lid) continue;
            totalBorder += cnt;
            rootContacts.set(rootNb, (rootContacts.get(rootNb) || 0) + cnt);
          }
          if (totalBorder === 0) continue;

          const lumaC = lumaOf(cc);
          let bestAnchor = -1;
          let bestDist = Infinity;
          for (const [rootNb, cnt] of rootContacts.entries()) {
            if (!isAnchor[rootNb]) continue;
            const contactRatio = cnt / totalBorder;
            if (contactRatio < 0.2) continue;
            const ca = finalCentroids[rootNb];
            const dRgb = rgbDistOf(cc, ca);
            const lumaA = lumaOf(ca);
            const isCloseRgb = dRgb <= proxLimit;
            const isDarkInkOvershoot =
              lumaC <= 52 &&
              lumaA <= 58 &&
              Math.abs(lumaC - lumaA) <= 38 &&
              dRgb <= 76;
            if ((isCloseRgb || isDarkInkOvershoot) && dRgb < bestDist) {
              bestDist = dRgb;
              bestAnchor = rootNb;
            }
          }

          if (bestAnchor >= 0) {
            mergeTarget[lid] = bestAnchor;
            mergedAny = true;
          }
        }
        if (!mergedAny) break;
      }

      // Pass B: Near-duplicate shade merging (auto-palette only, tolerance >= 12).
      // Collapses slight JPEG shade splits like #25114F -> #251257 (dRGB=8),
      // #070809 -> #0E1011 (dRGB=12), #DE5828/#DD6631 -> #E9602C (dRGB=14),
      // #EFEFEE -> #F9F9F9 (dRGB=17), and #F9B820 -> #FDC211 -> #FEC805
      // without touching cream vs white (dRGB=20.9) or dark #0F172A vs #1E293B (dRGB=29).
      if (maxColors === 0 && tolerance >= 12) {
        const dupLimitBase = Math.min(18, tolerance * 0.85);
        const dupLimitTiny = Math.min(24, tolerance * 1.25);
        for (let iter = 0; iter < 4; iter++) {
          let mergedB = false;
          for (let lid = 0; lid < numLabels; lid++) {
            if (mergeTarget[lid] !== lid || lockedLabelSet2d.has(lid)) continue;
            const cCount = countBefore2d[lid];
            if (cCount <= 0) continue;
            const cc = finalCentroids[lid];
            if (cc.a < 200) continue;

            const isMinorShade =
              !isAnchor[lid] &&
              (cCount <= nonEmptyPixels * 0.015 ||
                coreCount2d[lid] / Math.max(1, cCount) <= 0.1);
            // Allow merging even larger mottled shade duplicates only when dRGB <= 18 & tolerance >= 16
            if (isAnchor[lid] && tolerance < 16) continue;
            const dupLimit = isMinorShade ? dupLimitTiny : dupLimitBase;

            const nbMap = contacts.get(lid);
            if (!nbMap || nbMap.size === 0) continue;
            let totalBorder = 0;
            const rootContacts = new Map<number, number>();
            for (const [nbId, cnt] of nbMap.entries()) {
              const rootNb = resolveRoot(nbId);
              if (rootNb === lid) continue;
              totalBorder += cnt;
              rootContacts.set(rootNb, (rootContacts.get(rootNb) || 0) + cnt);
            }
            if (totalBorder === 0) continue;

            let bestAnchor = -1;
            let bestDist = Infinity;
            for (const [rootNb, cnt] of rootContacts.entries()) {
              if (!isAnchor[rootNb] || rootNb === lid) continue;
              const maxRatio = isMinorShade ? 0.15 : 0.65;
              if (cCount > countBefore2d[rootNb] * maxRatio) continue;
              if (isAnchor[lid] && countBefore2d[rootNb] <= cCount) continue;
              const minContact = isMinorShade ? 0.2 : 0.15;
              if (cnt / totalBorder < minContact) continue;
              const dRgb = rgbDistOf(cc, finalCentroids[rootNb]);
              if (dRgb <= dupLimit && dRgb < bestDist) {
                bestDist = dRgb;
                bestAnchor = rootNb;
              }
            }
            if (bestAnchor >= 0) {
              mergeTarget[lid] = bestAnchor;
              mergedB = true;
            }
          }
          if (!mergedB) break;
        }
      }

      // Apply merged label remapping if any fake color was absorbed
      let anyRemapped = false;
      const finalMergeRoot = new Int32Array(numLabels);
      for (let i = 0; i < numLabels; i++) {
        const r = resolveRoot(i);
        finalMergeRoot[i] = r;
        if (r !== i) anyRemapped = true;
      }
      if (anyRemapped) {
        counts.fill(0);
        for (let i = 0; i < totalPixels; i++) {
          const lid = labelMap[i];
          if (lid >= 0) {
            const nextL = finalMergeRoot[lid];
            labelMap[i] = nextL;
            counts[nextL]++;
          }
        }
      }

      // Pass A2: Zero-core global AA/JPEG blend-halo absorption (auto-palette only).
      // Catches phantom blended colors (e.g. #C8925C sitting strictly between #251055 purple
      // and #FAAC2F gold with 0.01% deep core) that escape Stage 2c because the same label is
      // also shared along nearby multi-color letter edges (e.g. orange-on-purple text).
      if (maxColors === 0 && tolerance >= 10) {
        const haloBridgeLabels: Array<{ lid: number; anchorA: number; anchorB: number; anchors: number[] }> = [];
        for (let lid = 0; lid < numLabels; lid++) {
          if (isAnchor[lid] || lockedLabelSet2d.has(lid)) continue;
          const cCount = counts[lid];
          if (cCount <= 0 || cCount > nonEmptyPixels * 0.06) continue;
          const cc = finalCentroids[lid];
          if (cc.a < 200) continue;
          const coreRatio = coreCount2d[lid] / Math.max(1, cCount);
          if (coreCount2d[lid] > 8 || coreRatio > 0.015) continue;

          // Compute fresh border contacts for this label against active anchors
          const localContacts = new Map<number, number>();
          let totalB = 0;
          for (let y = 0; y < height; y++) {
            const row = y * width;
            for (let x = 0; x < width; x++) {
              const i = row + x;
              if (labelMap[i] !== lid) continue;
              if (x + 1 < width) {
                const n = labelMap[i + 1];
                if (n >= 0 && n !== lid) { totalB++; localContacts.set(n, (localContacts.get(n) || 0) + 1); }
              }
              if (x > 0) {
                const n = labelMap[i - 1];
                if (n >= 0 && n !== lid) { totalB++; localContacts.set(n, (localContacts.get(n) || 0) + 1); }
              }
              if (y + 1 < height) {
                const n = labelMap[i + width];
                if (n >= 0 && n !== lid) { totalB++; localContacts.set(n, (localContacts.get(n) || 0) + 1); }
              }
              if (y > 0) {
                const n = labelMap[i - width];
                if (n >= 0 && n !== lid) { totalB++; localContacts.set(n, (localContacts.get(n) || 0) + 1); }
              }
            }
          }
          if (totalB < 12) continue;

          const topAnchors = Array.from(localContacts.entries())
            .filter(([nl, cnt]) => isAnchor[nl] && counts[nl] > cCount && cnt / totalB >= 0.15)
            .sort((a, b) => b[1] - a[1]);
          if (topAnchors.length < 2) continue;

          const [anchorA, cntA] = topAnchors[0];
          const [anchorB, cntB] = topAnchors[1];
          if (cntA + cntB < totalB * 0.6) continue;

          const ca = finalCentroids[anchorA];
          const cb = finalCentroids[anchorB];
          if (
            !isBlendBetweenCentroids(cc, [ca, cb], 56, true, 'oklab')
          ) {
            continue;
          }

          haloBridgeLabels.push({
            lid,
            anchorA,
            anchorB,
            anchors: topAnchors.map(([a]) => a),
          });
        }

        if (haloBridgeLabels.length > 0) {
          const haloSet = new Map<number, { anchorA: number; anchorB: number; anchors: number[] }>();
          for (const entry of haloBridgeLabels) haloSet.set(entry.lid, entry);
          const pending = new Int32Array(totalPixels);
          let pendingLen = 0;
          for (let i = 0; i < totalPixels; i++) {
            if (haloSet.has(labelMap[i])) pending[pendingLen++] = i;
          }

          // Reassign halo pixels outward-in using local 5x5 contacting anchors so
          // orange-on-purple text edges snap to orange/purple (never gold).
          for (let pass = 0; pass < 3 && pendingLen > 0; pass++) {
            const updatesIdx: number[] = [];
            const updatesLabel: number[] = [];
            const nextPending = new Int32Array(pendingLen);
            let nextLen = 0;

            for (let k = 0; k < pendingLen; k++) {
              const i = pending[k];
              const lid = labelMap[i];
              const info = haloSet.get(lid);
              if (!info) continue;
              const px = i % width;
              const py = (i - px) / width;

              const seen = new Set<number>();
              for (let dy = -2; dy <= 2; dy++) {
                const ny = py + dy;
                if (ny < 0 || ny >= height) continue;
                const nRow = ny * width;
                for (let dx = -2; dx <= 2; dx++) {
                  const nx = px + dx;
                  if (nx < 0 || nx >= width) continue;
                  const nl = labelMap[nRow + nx];
                  if (nl >= 0 && !haloSet.has(nl) && isAnchor[nl]) {
                    seen.add(nl);
                  }
                }
              }

              const candidates =
                seen.size > 0
                  ? Array.from(seen)
                  : pass < 2
                    ? null
                    : info.anchors;
              if (!candidates) {
                nextPending[nextLen++] = i;
                continue;
              }

              const pIdx = i * 4;
              const pColor: RgbaColor = {
                r: data[pIdx],
                g: data[pIdx + 1],
                b: data[pIdx + 2],
                a: data[pIdx + 3],
              };
              let bestL = candidates[0];
              let bestD = Infinity;
              for (const cand of candidates) {
                const cCen = finalCentroids[cand];
                const d =
                  colorSpace === 'oklab'
                    ? oklabDeltaE(pColor, cCen)
                    : perceptualColorDistance(pColor, cCen);
                if (d < bestD) {
                  bestD = d;
                  bestL = cand;
                }
              }
              updatesIdx.push(i);
              updatesLabel.push(bestL);
            }

            if (updatesIdx.length === 0) break;
            for (let u = 0; u < updatesIdx.length; u++) {
              const idx = updatesIdx[u];
              const oldL = labelMap[idx];
              const newL = updatesLabel[u];
              labelMap[idx] = newL;
              counts[oldL]--;
              counts[newL]++;
            }
            pendingLen = nextLen;
            for (let k = 0; k < nextLen; k++) pending[k] = nextPending[k];
          }
        }
      }
    }
  }

  // Refine finalHexes toward exact mean of interior opaque pixels (unless overridden by an explicit palette rule)
  if (finalHexes.length > 0) {
    const hasExplicitRule = finalHexes.map((hex) => {
      const rgba = hexToRgba(hex);
      return paletteRules.some(
        (r) =>
          (r.locked || r.action === 'remap' || r.action === 'merge') &&
          (r.targetHex === hex || ruleDist(hexToRgba(r.sourceHex), rgba) <= Math.max(8, tolerance))
      );
    });
    const sumR = new Float64Array(finalHexes.length);
    const sumG = new Float64Array(finalHexes.length);
    const sumB = new Float64Array(finalHexes.length);
    const sumCnt = new Int32Array(finalHexes.length);
    const maxRefDist = Math.max(12, Math.min(28, tolerance * 0.75));
    for (let i = 0; i < totalPixels; i++) {
      const lid = labelMap[i];
      if (lid < 0 || hasExplicitRule[lid]) continue;
      const idx = i * 4;
      const a = data[idx + 3];
      if (a < 245) continue;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const cen = finalCentroids[lid];
      if (cen.a < 235) continue;
      if (Math.hypot(r - cen.r, g - cen.g, b - cen.b) <= maxRefDist) {
        sumR[lid] += r;
        sumG[lid] += g;
        sumB[lid] += b;
        sumCnt[lid]++;
      }
    }
    const usedHexes = new Set<string>(finalHexes);
    for (let id = 0; id < finalHexes.length; id++) {
      if (hasExplicitRule[id] || sumCnt[id] < 8) continue;
      const refinedHex = rgbaToHex(
        sumR[id] / sumCnt[id],
        sumG[id] / sumCnt[id],
        sumB[id] / sumCnt[id],
        255
      );
      if (refinedHex !== finalHexes[id] && !usedHexes.has(refinedHex)) {
        usedHexes.delete(finalHexes[id]);
        usedHexes.add(refinedHex);
        finalHexes[id] = refinedHex;
      }
    }
  }

  // Stage 2e: Post-refinement near-duplicate shade merge (auto-palette, tolerance >= 16).
  // After mean refinement, mottled JPEG shade duplicates that had low core density or sat just
  // above the pre-refinement threshold (e.g. #0E0E0F on #040404 dRGB=17.9, #EFEFEE on #F9F9F9
  // dRGB=17.9, #070809 on #0E1011 dRGB=13.3, #DE5828 on #E8612C dRGB=14.0) are collapsed into
  // their larger touching neighbor without touching cream vs white (dRGB=20.9) or slate (dRGB=29).
  if (maxColors === 0 && tolerance >= 16 && finalHexes.length >= 2) {
    const dupLimit2e = Math.min(18.5, tolerance * 0.85);
    const numLabels2e = finalHexes.length;
    const locked2e = new Uint8Array(numLabels2e);
    const refinedRgba2e = finalHexes.map((hex) => hexToRgba(hex));
    for (let lid = 0; lid < numLabels2e; lid++) {
      const rgba = refinedRgba2e[lid];
      if (
        paletteRules.some(
          (r) =>
            (r.locked || r.action === 'remap' || r.action === 'merge') &&
            (r.targetHex === finalHexes[lid] ||
              ruleDist(hexToRgba(r.sourceHex), rgba) <= Math.max(8, tolerance))
        )
      ) {
        locked2e[lid] = 1;
      }
    }

    const contacts2e = new Map<number, Map<number, number>>();
    const addContact2e = (a: number, b: number) => {
      if (a === b || a < 0 || b < 0) return;
      let mA = contacts2e.get(a);
      if (!mA) {
        mA = new Map<number, number>();
        contacts2e.set(a, mA);
      }
      mA.set(b, (mA.get(b) || 0) + 1);
      let mB = contacts2e.get(b);
      if (!mB) {
        mB = new Map<number, number>();
        contacts2e.set(b, mB);
      }
      mB.set(a, (mB.get(a) || 0) + 1);
    };
    for (let y = 0; y < height; y++) {
      const row = y * width;
      for (let x = 0; x < width; x++) {
        const i = row + x;
        const l = labelMap[i];
        if (l < 0) continue;
        if (x + 1 < width) {
          const lr = labelMap[i + 1];
          if (lr >= 0 && lr !== l) addContact2e(l, lr);
        }
        if (y + 1 < height) {
          const ld = labelMap[i + width];
          if (ld >= 0 && ld !== l) addContact2e(l, ld);
        }
      }
    }

    const mergeRoot2e = new Int32Array(numLabels2e);
    for (let i = 0; i < numLabels2e; i++) mergeRoot2e[i] = i;
    const resolve2e = (id: number): number => {
      let cur = id;
      while (mergeRoot2e[cur] !== cur) cur = mergeRoot2e[cur];
      return cur;
    };

    const counts2e = new Int32Array(counts);
    for (let iter = 0; iter < 5; iter++) {
      let merged = false;
      // Process smallest labels first so blotches fold cleanly into dominant anchors
      const order: number[] = [];
      for (let lid = 0; lid < numLabels2e; lid++) {
        if (mergeRoot2e[lid] === lid && counts2e[lid] > 0) order.push(lid);
      }
      order.sort((a, b) => counts2e[a] - counts2e[b]);

      for (const lid of order) {
        if (mergeRoot2e[lid] !== lid || locked2e[lid]) continue;
        const cCount = counts2e[lid];
        const ca = refinedRgba2e[lid];
        if (cCount <= 0 || ca.a < 200) continue;

        const nbMap = contacts2e.get(lid);
        if (!nbMap || nbMap.size === 0) continue;
        let totalBorder = 0;
        const rootContacts = new Map<number, number>();
        for (const [nbId, cnt] of nbMap.entries()) {
          const rn = resolve2e(nbId);
          if (rn === lid || counts2e[rn] <= 0) continue;
          totalBorder += cnt;
          rootContacts.set(rn, (rootContacts.get(rn) || 0) + cnt);
        }
        if (totalBorder === 0) continue;

        let bestNb = -1;
        let bestDist = Infinity;
        for (const [rn, cnt] of rootContacts.entries()) {
          if (counts2e[rn] <= cCount) continue;
          if (cCount > counts2e[rn] * 0.7) continue;
          if (cnt / totalBorder < 0.2) continue;
          const cb = refinedRgba2e[rn];
          if (cb.a < 200) continue;
          const dRgb = Math.hypot(ca.r - cb.r, ca.g - cb.g, ca.b - cb.b);
          if (dRgb <= dupLimit2e && dRgb < bestDist) {
            bestDist = dRgb;
            bestNb = rn;
          }
        }
        if (bestNb >= 0) {
          mergeRoot2e[lid] = bestNb;
          counts2e[bestNb] += cCount;
          counts2e[lid] = 0;
          merged = true;
        }
      }
      if (!merged) break;
    }

    let anyMerged2e = false;
    const finalMap2e = new Int32Array(numLabels2e);
    for (let i = 0; i < numLabels2e; i++) {
      const r = resolve2e(i);
      finalMap2e[i] = r;
      if (r !== i) anyMerged2e = true;
    }
    if (anyMerged2e) {
      counts.fill(0);
      for (let i = 0; i < totalPixels; i++) {
        const lid = labelMap[i];
        if (lid >= 0) {
          const nextL = finalMap2e[lid];
          labelMap[i] = nextL;
          counts[nextL]++;
        }
      }
    }
  }

  // Stage 2f: Aggressive Gradient Chain Consolidation.
  // - Auto mode (simplifyGradients === false): triggers ONLY on auto-palette images with
  //   tolerance >= 18 and >= 8 active opaque colors, so crisp 2-6 color logos (logo_roastery,
  //   dtf_tiger, cream vs white, slate pairs) remain completely untouched.
  // - Explicit mode (simplifyGradients === true): consolidates low-contrast gradient chains
  //   and tiny secondary shade islands even on compact palettes.
  if (maxColors === 0 && finalHexes.length >= 3 && (simplifyGradients || tolerance >= 18)) {
    const numLabels2f = finalHexes.length;
    const refinedRgba2f = finalHexes.map((hex) => hexToRgba(hex));
    let activeOpaque2f = 0;
    const locked2f = new Uint8Array(numLabels2f);
    for (let lid = 0; lid < numLabels2f; lid++) {
      const rgba = refinedRgba2f[lid];
      if (counts[lid] > 0 && rgba.a >= 200) activeOpaque2f++;
      if (
        paletteRules.some(
          (r) =>
            (r.locked || r.action === 'remap' || r.action === 'merge') &&
            (r.targetHex === finalHexes[lid] ||
              ruleDist(hexToRgba(r.sourceHex), rgba) <= Math.max(8, tolerance))
        )
      ) {
        locked2f[lid] = 1;
      }
    }

    const shouldRun2f = simplifyGradients ? activeOpaque2f >= 3 : activeOpaque2f >= 8;
    if (shouldRun2f) {
      const gradRgbLimit = simplifyGradients
        ? Math.max(38, tolerance * 1.65)
        : Math.min(31, tolerance * 1.4);
      const gradLumaLimit = simplifyGradients ? 36 : 28;
      const gradContactMin = simplifyGradients ? 0.12 : 0.15;
      const gradHueLimitDeg = simplifyGradients ? 50 : 38;
      const microIslandMax = simplifyGradients ? nonEmptyPixels * 0.012 : 0;

      const rgbToHsvDeg = (c: RgbaColor) => {
        const r = c.r / 255;
        const g = c.g / 255;
        const b = c.b / 255;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const d = max - min;
        const s = max === 0 ? 0 : d / max;
        let h = 0;
        if (d > 1e-5) {
          if (max === r) h = ((g - b) / d) % 6;
          else if (max === g) h = (b - r) / d + 2;
          else h = (r - g) / d + 4;
          h *= 60;
          if (h < 0) h += 360;
        }
        return { h, s, chroma: d * 255 };
      };
      const hsv2f = refinedRgba2f.map(rgbToHsvDeg);
      const luma2f = refinedRgba2f.map((c) => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b);

      const contacts2f = new Map<number, Map<number, number>>();
      const addContact2f = (a: number, b: number) => {
        if (a === b || a < 0 || b < 0) return;
        let mA = contacts2f.get(a);
        if (!mA) {
          mA = new Map<number, number>();
          contacts2f.set(a, mA);
        }
        mA.set(b, (mA.get(b) || 0) + 1);
        let mB = contacts2f.get(b);
        if (!mB) {
          mB = new Map<number, number>();
          contacts2f.set(b, mB);
        }
        mB.set(a, (mB.get(a) || 0) + 1);
      };
      for (let y = 0; y < height; y++) {
        const row = y * width;
        for (let x = 0; x < width; x++) {
          const i = row + x;
          const l = labelMap[i];
          if (l < 0) continue;
          if (x + 1 < width) {
            const lr = labelMap[i + 1];
            if (lr >= 0 && lr !== l) addContact2f(l, lr);
          }
          if (y + 1 < height) {
            const ld = labelMap[i + width];
            if (ld >= 0 && ld !== l) addContact2f(l, ld);
          }
        }
      }

      const mergeRoot2f = new Int32Array(numLabels2f);
      for (let i = 0; i < numLabels2f; i++) mergeRoot2f[i] = i;
      const resolve2f = (id: number): number => {
        let cur = id;
        while (mergeRoot2f[cur] !== cur) cur = mergeRoot2f[cur];
        return cur;
      };
      const counts2f = new Int32Array(counts);

      const maxIters = simplifyGradients ? 8 : 5;
      for (let iter = 0; iter < maxIters; iter++) {
        let merged = false;
        const order: number[] = [];
        for (let lid = 0; lid < numLabels2f; lid++) {
          if (mergeRoot2f[lid] === lid && counts2f[lid] > 0) order.push(lid);
        }
        order.sort((a, b) => counts2f[a] - counts2f[b]);

        for (const lid of order) {
          if (mergeRoot2f[lid] !== lid || locked2f[lid]) continue;
          const cCount = counts2f[lid];
          const ca = refinedRgba2f[lid];
          if (cCount <= 0 || ca.a < 200) continue;

          const nbMap = contacts2f.get(lid);
          if (!nbMap || nbMap.size === 0) continue;
          let totalBorder = 0;
          const rootContacts = new Map<number, number>();
          for (const [nbId, cnt] of nbMap.entries()) {
            const rn = resolve2f(nbId);
            if (rn === lid || counts2f[rn] <= 0) continue;
            totalBorder += cnt;
            rootContacts.set(rn, (rootContacts.get(rn) || 0) + cnt);
          }
          if (totalBorder === 0) continue;

          const isMicroIsland = microIslandMax > 0 && cCount <= microIslandMax;
          let bestNb = -1;
          let bestScore = Infinity;
          for (const [rn, cnt] of rootContacts.entries()) {
            if (counts2f[rn] <= cCount) continue;
            if (!isMicroIsland && cnt / totalBorder < gradContactMin) continue;
            const cb = refinedRgba2f[rn];
            if (cb.a < 200) continue;
            const dRgb = Math.hypot(ca.r - cb.r, ca.g - cb.g, ca.b - cb.b);
            if (isMicroIsland && dRgb <= 48) {
              if (dRgb < bestScore) {
                bestScore = dRgb;
                bestNb = rn;
              }
              continue;
            }
            if (dRgb > gradRgbLimit) continue;
            if (Math.abs(luma2f[lid] - luma2f[rn]) > gradLumaLimit) continue;
            const ha = hsv2f[lid];
            const hb = hsv2f[rn];
            if (ha.chroma > 28 && hb.chroma > 28) {
              let dHue = Math.abs(ha.h - hb.h);
              if (dHue > 180) dHue = 360 - dHue;
              if (dHue > gradHueLimitDeg) continue;
              if (Math.abs(ha.s - hb.s) > (simplifyGradients ? 0.48 : 0.35)) continue;
            }
            if (dRgb < bestScore) {
              bestScore = dRgb;
              bestNb = rn;
            }
          }
          if (bestNb >= 0) {
            mergeRoot2f[lid] = bestNb;
            counts2f[bestNb] += cCount;
            counts2f[lid] = 0;
            merged = true;
          }
        }
        if (!merged) break;
      }

      let anyMerged2f = false;
      const finalMap2f = new Int32Array(numLabels2f);
      for (let i = 0; i < numLabels2f; i++) {
        const r = resolve2f(i);
        finalMap2f[i] = r;
        if (r !== i) anyMerged2f = true;
      }
      if (anyMerged2f) {
        counts.fill(0);
        for (let i = 0; i < totalPixels; i++) {
          const lid = labelMap[i];
          if (lid >= 0) {
            const nextL = finalMap2f[lid];
            labelMap[i] = nextL;
            counts[nextL]++;
          }
        }
      }
    }
  }

  // Build sorted palette summary and remap labelMap so palette[id] matches labelMap[pixel]
  const rawEntries = finalHexes
    .map((hex, oldId) => {
      const rgba = hexToRgba(hex);
      const count = counts[oldId];
      const isLocked = paletteRules.some(
        (r) =>
          r.locked &&
          ruleDist(hexToRgba(r.sourceHex), rgba) <= Math.max(8, tolerance)
      );
      return {
        oldId,
        entry: {
          hex,
          displayHex: hex.slice(0, 7),
          alpha: rgba.a,
          pixelCount: count,
          percentage: nonEmptyPixels > 0 ? (count / nonEmptyPixels) * 100 : 0,
          locked: isLocked,
          isTransparent: rgba.a === 0,
        } as PaletteEntry,
      };
    })
    .filter((item) => item.entry.pixelCount > 0)
    .sort((a, b) => b.entry.pixelCount - a.entry.pixelCount);

  const oldToNewId = new Int32Array(finalHexes.length).fill(-1);
  const palette: PaletteEntry[] = rawEntries.map((item, newId) => {
    oldToNewId[item.oldId] = newId;
    return item.entry;
  });

  for (let i = 0; i < totalPixels; i++) {
    const oldId = labelMap[i];
    if (oldId >= 0) {
      labelMap[i] = oldToNewId[oldId];
    }
  }

  return { labelMap, palette, alphaMap };
}

export function medianCut(
  buckets: ColorBucketEntry[],
  targetCount: number,
  colorSpace: ColorSpaceMetric = 'redmean'
): RgbaColor[] {
  if (targetCount <= 1 || buckets.length <= 1) {
    return [averageBucket(buckets)];
  }

  type SplitItem = ColorBucketEntry & { okL: number; okA: number; okB: number; okAlpha: number };
  const useOklab = colorSpace === 'oklab';
  const items: SplitItem[] = useOklab
    ? buckets.map((b) => {
        const ok = rgbaToOklab(b);
        return { ...b, okL: ok.L, okA: ok.a, okB: ok.b, okAlpha: b.a / 255 };
      })
    : (buckets as SplitItem[]);

  const computeBestSplitForBox = (box: SplitItem[]) => {
    if (box.length < 2) return null;
    const channels: ReadonlyArray<'r' | 'g' | 'b' | 'a' | 'okL' | 'okA' | 'okB' | 'okAlpha'> =
      useOklab ? ['okL', 'okA', 'okB', 'okAlpha'] : ['r', 'g', 'b', 'a'];
    let bestGain = -1;
    let bestSorted: SplitItem[] = box;
    let bestMid = 1;

    for (const ch of channels) {
      const chScale = ch === 'a' || ch === 'okAlpha' ? 0.5 : 1;
      const sorted = [...box].sort((a, b) => a[ch] - b[ch]);
      let totalW = 0;
      let totalSum = 0;
      for (const item of sorted) {
        totalW += item.count;
        totalSum += item[ch] * item.count;
      }
      if (totalW <= 0) continue;

      let leftW = 0;
      let leftSum = 0;
      for (let k = 0; k < sorted.length - 1; k++) {
        const item = sorted[k];
        leftW += item.count;
        leftSum += item[ch] * item.count;
        const rightW = totalW - leftW;
        if (leftW <= 0 || rightW <= 0) continue;
        // Skip splitting identical values along this channel
        if (sorted[k][ch] === sorted[k + 1][ch]) continue;

        const meanL = leftSum / leftW;
        const meanR = (totalSum - leftSum) / rightW;
        const diff = (meanL - meanR) * chScale;
        // Otsu between-class variance reduction = wL * wR / totalW * diff^2
        const gain = ((leftW * rightW) / totalW) * diff * diff;
        if (gain > bestGain) {
          bestGain = gain;
          bestSorted = sorted;
          bestMid = k + 1;
        }
      }
    }

    if (bestGain <= 0) return null;
    return { gain: bestGain, sorted: bestSorted, mid: bestMid };
  };

  let boxes: SplitItem[][] = [items];
  while (boxes.length < targetCount) {
    let splitIdx = -1;
    let bestPlan: { gain: number; sorted: SplitItem[]; mid: number } | null =
      null;

    for (let i = 0; i < boxes.length; i++) {
      const plan = computeBestSplitForBox(boxes[i]);
      if (plan && (!bestPlan || plan.gain > bestPlan.gain)) {
        bestPlan = plan;
        splitIdx = i;
      }
    }

    if (splitIdx === -1 || !bestPlan) break;

    const left = bestPlan.sorted.slice(0, bestPlan.mid);
    const right = bestPlan.sorted.slice(bestPlan.mid);
    boxes.splice(splitIdx, 1, left, right);
  }

  return boxes.map(averageBucket);
}

function averageBucket(box: ColorBucketEntry[]): RgbaColor {
  let r = 0, g = 0, b = 0, a = 0, wColor = 0, wAlpha = 0;
  for (const item of box) {
    const alphaWeight = Math.max(1 / 255, item.a / 255);
    const wc = item.count * alphaWeight;
    r += item.r * wc;
    g += item.g * wc;
    b += item.b * wc;
    wColor += wc;
    a += item.a * item.count;
    wAlpha += item.count;
  }
  if (wAlpha === 0) return { r: 0, g: 0, b: 0, a: 255 };
  const avgA = Math.round(a / wAlpha);
  return {
    r: wColor > 0 ? Math.round(r / wColor) : 0,
    g: wColor > 0 ? Math.round(g / wColor) : 0,
    b: wColor > 0 ? Math.round(b / wColor) : 0,
    a: avgA >= 235 ? 255 : avgA,
  };
}

export function isBlendBetweenCentroids(
  p: RgbaColor,
  centroids: RgbaColor[],
  maxPerpDist: number,
  requireMonotonicLuma = false,
  colorSpace: ColorSpaceMetric = 'redmean'
): boolean {
  if (colorSpace === 'oklab') {
    const op = rgbaToOklab(p);
    const maxPerpOk = maxPerpDist / OKLAB_LEGACY_DISTANCE_SCALE;
    const floorPerpOk = 24 / OKLAB_LEGACY_DISTANCE_SCALE;
    const lTol = 10 / 255;
    const okCentroids = centroids.map((c) => rgbaToOklab(c));

    for (let i = 0; i < okCentroids.length; i++) {
      const a = okCentroids[i];
      for (let j = i + 1; j < okCentroids.length; j++) {
        const b = okCentroids[j];
        const dL = b.L - a.L;
        const dA = b.a - a.a;
        const dB = b.b - a.b;
        const lenSq = dL * dL + dA * dA + dB * dB;
        if (lenSq < 1e-6) continue;
        const tRaw = ((op.L - a.L) * dL + (op.a - a.a) * dA + (op.b - a.b) * dB) / lenSq;
        if (requireMonotonicLuma) {
          if (tRaw < 0.03 || tRaw > 0.97) continue;
          if (op.L < Math.min(a.L, b.L) - lTol || op.L > Math.max(a.L, b.L) + lTol) {
            continue;
          }
        }
        const t = Math.max(0, Math.min(1, tRaw));
        const pL = a.L + t * dL;
        const pA = a.a + t * dA;
        const pB = a.b + t * dB;
        const dist = Math.hypot(op.L - pL, op.a - pA, op.b - pB);
        const effMaxPerp = requireMonotonicLuma
          ? Math.min(maxPerpOk, Math.max(floorPerpOk, Math.sqrt(lenSq) * 0.17))
          : maxPerpOk;
        if (dist <= effMaxPerp) return true;
      }
    }
    return false;
  }

  const lumaP = 0.299 * p.r + 0.587 * p.g + 0.114 * p.b;
  for (let i = 0; i < centroids.length; i++) {
    const a = centroids[i];
    const lumaA = 0.299 * a.r + 0.587 * a.g + 0.114 * a.b;
    for (let j = i + 1; j < centroids.length; j++) {
      const b = centroids[j];
      const dx = b.r - a.r;
      const dy = b.g - a.g;
      const dz = b.b - a.b;
      const lenSq = dx * dx + dy * dy + dz * dz;
      if (lenSq < 1) continue;
      const tRaw = ((p.r - a.r) * dx + (p.g - a.g) * dy + (p.b - a.b) * dz) / lenSq;
      if (requireMonotonicLuma) {
        if (tRaw < 0.03 || tRaw > 0.97) continue;
        const lumaB = 0.299 * b.r + 0.587 * b.g + 0.114 * b.b;
        if (lumaP < Math.min(lumaA, lumaB) - 10 || lumaP > Math.max(lumaA, lumaB) + 10) {
          continue;
        }
      }
      const t = Math.max(0, Math.min(1, tRaw));
      const pr = a.r + t * dx;
      const pg = a.g + t * dy;
      const pb = a.b + t * dz;
      const dist = Math.hypot(p.r - pr, p.g - pg, p.b - pb);
      const effMaxPerp = requireMonotonicLuma
        ? Math.min(maxPerpDist, Math.max(24, Math.sqrt(lenSq) * 0.17))
        : maxPerpDist;
      if (dist <= effMaxPerp) return true;
    }
  }
  return false;
}
