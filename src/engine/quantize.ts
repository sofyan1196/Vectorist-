import { PaletteEntry, PaletteRule } from './types';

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
  coherentCount: number;
  aaTransitionCount: number;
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
  tolerance: number
): {
  labelMap: Int32Array; // -1 means transparent/empty, 0..N-1 means palette index
  palette: PaletteEntry[];
  alphaMap: Float32Array;
} {
  const totalPixels = width * height;
  const alphaMap = new Float32Array(totalPixels);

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
    idxB: number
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
    if (t <= 0.06 || t >= 0.94) return false;

    const perp = Math.hypot(
      pr - (ar + t * vx),
      pg - (ag + t * vy),
      pb - (ab + t * vz)
    );
    return perp <= 18;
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

      // Detect whether this non-interior pixel sits strictly as an AA bridge between opposing colors
      let isAaTransition = false;
      if (!isInterior) {
        if (
          x > 0 &&
          x + 1 < width &&
          isPairAaBridge(r, g, b, a, (i - 1) * 4, (i + 1) * 4)
        ) {
          isAaTransition = true;
        } else if (
          y > 0 &&
          y + 1 < height &&
          isPairAaBridge(r, g, b, a, (i - width) * 4, (i + width) * 4)
        ) {
          isAaTransition = true;
        } else if (
          x > 0 &&
          x + 1 < width &&
          y > 0 &&
          y + 1 < height &&
          (isPairAaBridge(r, g, b, a, (i - width - 1) * 4, (i + width + 1) * 4) ||
            isPairAaBridge(r, g, b, a, (i - width + 1) * 4, (i + width - 1) * 4))
        ) {
          isAaTransition = true;
        }
      }

      const isCoherent = isInterior || (!isAaTransition && similar4 >= 1);

      addToBucket(
        allBucketMap,
        r,
        g,
        b,
        a,
        isInterior ? 4 : isCoherent ? 2 : 1,
        isInterior,
        isCoherent,
        isAaTransition
      );
      if (isInterior) {
        addToBucket(coreBucketMap, r, g, b, a, 1, true, true, false);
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
    // Auto-detect dominant distinct colors via greedy peak merging on interior core buckets.
    // Respect low user tolerances all the way down to 4 without an artificial floor at 22.
    buckets.sort((a, b) => b.count - a.count);
    centroids = [...lockedColors];
    const autoDistThreshold = Math.max(4, tolerance * 0.9);
    const minCoreMass = Math.min(20, Math.max(3, Math.floor(nonEmptyPixels * 0.00015)));

    for (const bucket of buckets) {
      if (bucket.count < minCoreMass && centroids.length >= 2) continue;
      const candidate: RgbaColor = {
        r: Math.round(bucket.r),
        g: Math.round(bucket.g),
        b: Math.round(bucket.b),
        a: Math.round(bucket.a >= 235 ? 255 : bucket.a),
      };
      const tooClose = centroids.some(
        (c) => perceptualColorDistance(c, candidate) < autoDistThreshold
      );
      if (!tooClose) {
        centroids.push(candidate);
        if (centroids.length >= 32) break;
      }
    }

    // Second pass on allBucketMap:
    // 1) Coherent thin strokes / small highlights / shaded details (low aaTransition ratio) only need >= autoDistThreshold
    // 2) Predominantly AA boundary buckets still require strict thinLineThreshold & non-collinearity to suppress 1px halos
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
            Math.hypot(c.r - candidate.r, c.g - candidate.g, c.b - candidate.b) <
              Math.max(16, autoDistThreshold)
        )
      ) {
        continue;
      }

      if (isCoherentFeature) {
        const distinctFromAll = centroids.every(
          (c) => perceptualColorDistance(c, candidate) >= autoDistThreshold
        );
        if (distinctFromAll) {
          centroids.push(candidate);
          if (centroids.length >= 32) break;
        }
      } else if (bucket.count >= 12) {
        const farFromAll = centroids.every(
          (c) => perceptualColorDistance(c, candidate) >= aaHaloThreshold
        );
        if (farFromAll && !isBlendBetweenCentroids(candidate, centroids, 24)) {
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
            (cb) => perceptualColorDistance(cb, b) >= 18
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
    centroids = medianCut(quantBuckets, Math.max(1, targetK - lockedColors.length));
    centroids = [...lockedColors, ...centroids].slice(0, targetK);

    // 2 rounds of weighted k-means refinement for crisp centroid placement
    for (let iter = 0; iter < 2; iter++) {
      const sums = centroids.map(() => ({ r: 0, g: 0, b: 0, a: 0, w: 0 }));
      for (const bucket of quantBuckets) {
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let c = 0; c < centroids.length; c++) {
          const d = argbDistance(bucket, centroids[c]);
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

  // Deduplicate centroids that converged too close
  const uniqueCentroids: RgbaColor[] = [];
  for (const c of centroids) {
    if (!uniqueCentroids.some((u) => argbDistance(u, c) < 4)) {
      uniqueCentroids.push(c);
    }
  }
  centroids = uniqueCentroids;

  // Apply palette rules (remap / transparent / merge)
  const effectiveHexes = centroids.map((c) => {
    const hex = rgbaToHex(c.r, c.g, c.b, c.a);
    for (const rule of paletteRules) {
      const src = hexToRgba(rule.sourceHex);
      if (argbDistance(c, src) <= Math.max(8, tolerance)) {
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
            bestPairDist <= 24 &&
            ((dSelf > 16 && bestPairDist + 12 < dSelf) ||
              (!currHasCoreSupport && same4Count <= 1 && bestPairDist <= 18))
          ) {
            updatedLabels[i] = bestSnapLabel;
            continue;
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
  }

  // Refine finalHexes toward exact mean of interior opaque pixels (unless overridden by an explicit palette rule)
  if (finalHexes.length > 0) {
    const hasExplicitRule = finalHexes.map((hex) => {
      const rgba = hexToRgba(hex);
      return paletteRules.some(
        (r) =>
          (r.locked || r.action === 'remap' || r.action === 'merge') &&
          (r.targetHex === hex || argbDistance(hexToRgba(r.sourceHex), rgba) <= Math.max(8, tolerance))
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

  // Build sorted palette summary and remap labelMap so palette[id] matches labelMap[pixel]
  const rawEntries = finalHexes
    .map((hex, oldId) => {
      const rgba = hexToRgba(hex);
      const count = counts[oldId];
      const isLocked = paletteRules.some(
        (r) =>
          r.locked &&
          argbDistance(hexToRgba(r.sourceHex), rgba) <= Math.max(8, tolerance)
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

function medianCut(buckets: ColorBucketEntry[], targetCount: number): RgbaColor[] {
  if (targetCount <= 1 || buckets.length <= 1) {
    return [averageBucket(buckets)];
  }

  const computeBestSplitForBox = (box: ColorBucketEntry[]) => {
    if (box.length < 2) return null;
    const channels: Array<'r' | 'g' | 'b' | 'a'> = ['r', 'g', 'b', 'a'];
    let bestChannel: 'r' | 'g' | 'b' | 'a' = 'r';
    let bestGain = -1;
    let bestSorted: ColorBucketEntry[] = box;
    let bestMid = 1;

    for (const ch of channels) {
      const chScale = ch === 'a' ? 0.5 : 1;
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
          bestChannel = ch;
          bestSorted = sorted;
          bestMid = k + 1;
        }
      }
    }

    if (bestGain <= 0) return null;
    void bestChannel;
    return { gain: bestGain, sorted: bestSorted, mid: bestMid };
  };

  let boxes: ColorBucketEntry[][] = [buckets];
  while (boxes.length < targetCount) {
    let splitIdx = -1;
    let bestPlan: { gain: number; sorted: ColorBucketEntry[]; mid: number } | null =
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
  let r = 0, g = 0, b = 0, a = 0, w = 0;
  for (const item of box) {
    r += item.r * item.count;
    g += item.g * item.count;
    b += item.b * item.count;
    a += item.a * item.count;
    w += item.count;
  }
  if (w === 0) return { r: 0, g: 0, b: 0, a: 255 };
  const avgA = Math.round(a / w);
  return {
    r: Math.round(r / w),
    g: Math.round(g / w),
    b: Math.round(b / w),
    a: avgA >= 235 ? 255 : avgA,
  };
}

function isBlendBetweenCentroids(
  p: RgbaColor,
  centroids: RgbaColor[],
  maxPerpDist: number
): boolean {
  for (let i = 0; i < centroids.length; i++) {
    const a = centroids[i];
    for (let j = i + 1; j < centroids.length; j++) {
      const b = centroids[j];
      const dx = b.r - a.r;
      const dy = b.g - a.g;
      const dz = b.b - a.b;
      const lenSq = dx * dx + dy * dy + dz * dz;
      if (lenSq < 1) continue;
      const t = Math.max(
        0,
        Math.min(1, ((p.r - a.r) * dx + (p.g - a.g) * dy + (p.b - a.b) * dz) / lenSq)
      );
      const pr = a.r + t * dx;
      const pg = a.g + t * dy;
      const pb = a.b + t * dz;
      const dist = Math.hypot(p.r - pr, p.g - pg, p.b - pb);
      if (dist <= maxPerpDist) return true;
    }
  }
  return false;
}
