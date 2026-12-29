export interface LocalRemoveBgOptions {
  /** Color distance tolerance in RGB space (0–120). Default 34. */
  tolerance?: number;
  /** Soft edge feather radius in pixels (0–4). Default 1. */
  featherPx?: number;
  /** Removes slight background color spill on semi-transparent edge pixels. */
  decontaminateEdges?: boolean;
}

export interface LocalRemoveBgResult {
  pixels: Uint8ClampedArray;
  removedPixels: number;
  transparentRatio: number;
  bgColor: [number, number, number];
}

export interface LocalPortraitEnhanceOptions {
  /** Unsharp mask strength (0–1.5). Default 0.65. */
  strength?: number;
  /** Midtone contrast / clarity boost (0–0.6). Default 0.18. */
  contrastBoost?: number;
}

export interface LocalPortraitEnhanceResult {
  pixels: Uint8ClampedArray;
  meanLumaDelta: number;
}

function clampByte(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 255) return 255;
  return Math.round(value);
}

function colorDistSq(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return dr * dr + dg * dg + db * db;
}

/**
 * Estimates the dominant background color by sampling the 4 corners and edge midpoints.
 */
function sampleCornerBackground(
  data: Uint8ClampedArray,
  width: number,
  height: number
): [number, number, number] {
  const coords: Array<[number, number]> = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
    [Math.floor(width / 2), 0],
    [Math.floor(width / 2), height - 1],
    [0, Math.floor(height / 2)],
    [width - 1, Math.floor(height / 2)],
  ];

  const samples: Array<[number, number, number]> = [];
  for (const [x, y] of coords) {
    const idx = (y * width + x) * 4;
    if (data[idx + 3] > 20) {
      samples.push([data[idx], data[idx + 1], data[idx + 2]]);
    }
  }
  if (samples.length === 0) {
    return [255, 255, 255];
  }
  // Pick the sample with the smallest total distance to all other samples (robust medoid)
  let best = samples[0];
  let bestScore = Infinity;
  for (let i = 0; i < samples.length; i++) {
    let score = 0;
    for (let j = 0; j < samples.length; j++) {
      score += colorDistSq(
        samples[i][0],
        samples[i][1],
        samples[i][2],
        samples[j][0],
        samples[j][1],
        samples[j][2]
      );
    }
    if (score < bestScore) {
      bestScore = score;
      best = samples[i];
    }
  }
  return best;
}

/**
 * Removes solid or near-solid outer background via border-seeded flood fill
 * with soft alpha feathering and simple edge color decontamination.
 * Always honest fallback when BiRefNet / RMBG GPU server is unavailable.
 */
export function removeSolidBackgroundLocal(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  options: LocalRemoveBgOptions = {}
): LocalRemoveBgResult {
  const safeW = Math.max(0, Math.floor(width));
  const safeH = Math.max(0, Math.floor(height));
  const expectedLen = safeW * safeH * 4;
  if (safeW === 0 || safeH === 0 || source.length < expectedLen) {
    return {
      pixels: new Uint8ClampedArray(source),
      removedPixels: 0,
      transparentRatio: 0,
      bgColor: [255, 255, 255],
    };
  }

  const out = new Uint8ClampedArray(source);
  const tolerance = Math.max(4, Math.min(120, options.tolerance ?? 34));
  const featherPx = Math.max(0, Math.min(4, Math.round(options.featherPx ?? 1)));
  const decontaminate = options.decontaminateEdges !== false;

  const [bgR, bgG, bgB] = sampleCornerBackground(out, safeW, safeH);
  const hardDistSq = tolerance * tolerance * 3;
  const softDistSq = (tolerance * 1.45) * (tolerance * 1.45) * 3;

  const total = safeW * safeH;
  const visited = new Uint8Array(total);
  const bgMask = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  const enqueueIfBorderMatch = (x: number, y: number) => {
    const p = y * safeW + x;
    if (visited[p]) return;
    visited[p] = 1;
    const idx = p * 4;
    if (out[idx + 3] <= 12) {
      bgMask[p] = 1;
      queue[tail++] = p;
      return;
    }
    const d2 = colorDistSq(out[idx], out[idx + 1], out[idx + 2], bgR, bgG, bgB);
    if (d2 <= hardDistSq) {
      bgMask[p] = 1;
      queue[tail++] = p;
    }
  };

  for (let x = 0; x < safeW; x++) {
    enqueueIfBorderMatch(x, 0);
    if (safeH > 1) enqueueIfBorderMatch(x, safeH - 1);
  }
  for (let y = 1; y < safeH - 1; y++) {
    enqueueIfBorderMatch(0, y);
    if (safeW > 1) enqueueIfBorderMatch(safeW - 1, y);
  }

  while (head < tail) {
    const p = queue[head++];
    const x = p % safeW;
    const y = (p - x) / safeW;
    if (x > 0) enqueueIfBorderMatch(x - 1, y);
    if (x + 1 < safeW) enqueueIfBorderMatch(x + 1, y);
    if (y > 0) enqueueIfBorderMatch(x, y - 1);
    if (y + 1 < safeH) enqueueIfBorderMatch(x, y + 1);
  }

  let removedPixels = 0;
  for (let p = 0; p < total; p++) {
    if (bgMask[p]) {
      const idx = p * 4;
      if (out[idx + 3] > 0) removedPixels++;
      out[idx + 3] = 0;
    }
  }

  if (featherPx > 0) {
    // Smoothly attenuate foreground pixels directly adjacent to removed background
    for (let y = 0; y < safeH; y++) {
      for (let x = 0; x < safeW; x++) {
        const p = y * safeW + x;
        if (bgMask[p]) continue;
        let touchingBg = 0;
        let neighbors = 0;
        for (let dy = -featherPx; dy <= featherPx; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= safeH) continue;
          for (let dx = -featherPx; dx <= featherPx; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= safeW || (dx === 0 && dy === 0)) continue;
            neighbors++;
            if (bgMask[ny * safeW + nx]) touchingBg++;
          }
        }
        if (touchingBg > 0 && neighbors > 0) {
          const idx = p * 4;
          const d2 = colorDistSq(out[idx], out[idx + 1], out[idx + 2], bgR, bgG, bgB);
          if (d2 <= softDistSq) {
            const ratio = Math.max(0, Math.min(1, (d2 - hardDistSq) / Math.max(1, softDistSq - hardDistSq)));
            const bgFrac = touchingBg / neighbors;
            const nextAlpha = clampByte(out[idx + 3] * (0.25 + 0.75 * ratio * (1 - bgFrac * 0.45)));
            if (decontaminate && nextAlpha < out[idx + 3]) {
              const a = Math.max(0.18, nextAlpha / 255);
              const spill = Math.min(0.65, (1 - a) * 0.72);
              out[idx] = clampByte((out[idx] - bgR * spill) / Math.max(0.25, 1 - spill));
              out[idx + 1] = clampByte((out[idx + 1] - bgG * spill) / Math.max(0.25, 1 - spill));
              out[idx + 2] = clampByte((out[idx + 2] - bgB * spill) / Math.max(0.25, 1 - spill));
              // Gently reduce alpha of near-background halo pixels
              if (ratio < 0.35 && bgFrac >= 0.45) {
                out[idx + 3] = clampByte(nextAlpha * 0.55);
                continue;
              }
            }
            out[idx + 3] = nextAlpha;
          }
        }
      }
    }
  }

  return {
    pixels: out,
    removedPixels,
    transparentRatio: total > 0 ? Number((removedPixels / total).toFixed(4)) : 0,
    bgColor: [bgR, bgG, bgB],
  };
}

/**
 * Pure local portrait clarity enhancement:
 *   1. Gentle luminance-only unsharp mask (3x3 Gaussian blur reference).
 *   2. Mild S-curve midtone contrast boost to rescue flat/hazy photos.
 * Preserves alpha channel strictly. Honest fallback when GFPGAN/CodeFormer is unavailable.
 */
export function enhancePortraitLocal(
  source: Uint8ClampedArray,
  width: number,
  height: number,
  options: LocalPortraitEnhanceOptions = {}
): LocalPortraitEnhanceResult {
  const safeW = Math.max(0, Math.floor(width));
  const safeH = Math.max(0, Math.floor(height));
  const expectedLen = safeW * safeH * 4;
  if (safeW === 0 || safeH === 0 || source.length < expectedLen) {
    return {
      pixels: new Uint8ClampedArray(source),
      meanLumaDelta: 0,
    };
  }

  const strength = Math.max(0, Math.min(1.5, options.strength ?? 0.65));
  const contrastBoost = Math.max(0, Math.min(0.6, options.contrastBoost ?? 0.18));

  const total = safeW * safeH;
  const luma = new Float32Array(total);
  for (let p = 0; p < total; p++) {
    const idx = p * 4;
    luma[p] = 0.299 * source[idx] + 0.587 * source[idx + 1] + 0.114 * source[idx + 2];
  }

  const out = new Uint8ClampedArray(source);
  let sumDelta = 0;

  for (let y = 0; y < safeH; y++) {
    const ym = y > 0 ? y - 1 : 0;
    const yp = y + 1 < safeH ? y + 1 : safeH - 1;
    for (let x = 0; x < safeW; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < safeW ? x + 1 : safeW - 1;

      const p = y * safeW + x;
      const blur =
        (luma[ym * safeW + xm] +
          2 * luma[ym * safeW + x] +
          luma[ym * safeW + xp] +
          2 * luma[y * safeW + xm] +
          4 * luma[p] +
          2 * luma[y * safeW + xp] +
          luma[yp * safeW + xm] +
          2 * luma[yp * safeW + x] +
          luma[yp * safeW + xp]) /
        16;

      const origL = luma[p];
      const sharpened = origL + strength * (origL - blur);
      // Gentle S-curve around mid-gray (128)
      const centered = (sharpened - 128) / 128;
      const curved = centered * (1 + contrastBoost * (1 - centered * centered));
      const targetL = Math.max(0, Math.min(255, curved * 128 + 128));
      const delta = targetL - origL;

      const idx = p * 4;
      out[idx] = clampByte(source[idx] + delta);
      out[idx + 1] = clampByte(source[idx + 1] + delta);
      out[idx + 2] = clampByte(source[idx + 2] + delta);
      out[idx + 3] = source[idx + 3];
      sumDelta += Math.abs(delta);
    }
  }

  return {
    pixels: out,
    meanLumaDelta: total > 0 ? Number((sumDelta / total).toFixed(3)) : 0,
  };
}
