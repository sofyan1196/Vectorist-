export type UpscaleFactor = 2 | 4;
export type UpscaleStyle = 'crisp' | 'smooth';
export type UpscaleEngine = 'local' | 'huggingface';

export const MAX_UPSCALE_OUTPUT_DIM = 3072;
export const MAX_UPSCALE_OUTPUT_PIXELS = 9_437_184; // 3072 * 3072

export interface UpscaleTargetDimensions {
  width: number;
  height: number;
  requestedWidth: number;
  requestedHeight: number;
  effectiveScale: number;
  wasCapped: boolean;
  canUpscale: boolean;
}

export interface UpscaleOptions {
  scale: UpscaleFactor;
  style?: UpscaleStyle;
  maxOutputDim?: number;
  maxOutputPixels?: number;
}

export interface UpscaleResult {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  scale: UpscaleFactor;
  effectiveScale: number;
  style: UpscaleStyle;
  wasCapped: boolean;
}

export function isValidUpscaleFactor(value: unknown): value is UpscaleFactor {
  return value === 2 || value === 4;
}

/**
 * Computes safe target dimensions for 2x or 4x upscaling while respecting
 * maximum side length and pixel budget caps to prevent browser OOM.
 */
export function computeUpscaleTargetDimensions(
  width: number,
  height: number,
  scale: UpscaleFactor,
  maxOutputDim: number = MAX_UPSCALE_OUTPUT_DIM,
  maxOutputPixels: number = MAX_UPSCALE_OUTPUT_PIXELS
): UpscaleTargetDimensions {
  const safeW = Math.max(0, Math.round(width));
  const safeH = Math.max(0, Math.round(height));
  if (safeW < 1 || safeH < 1) {
    return {
      width: 0,
      height: 0,
      requestedWidth: 0,
      requestedHeight: 0,
      effectiveScale: 1,
      wasCapped: false,
      canUpscale: false,
    };
  }

  const requestedWidth = safeW * scale;
  const requestedHeight = safeH * scale;
  const dimLimit = Math.max(1, Math.round(maxOutputDim));
  const pxLimit = Math.max(1, Math.round(maxOutputPixels));

  const dimScaleCap = Math.min(dimLimit / safeW, dimLimit / safeH);
  const pxScaleCap = Math.sqrt(pxLimit / (safeW * safeH));
  const effectiveScale = Math.min(scale, dimScaleCap, pxScaleCap);

  if (effectiveScale <= 1.01) {
    return {
      width: safeW,
      height: safeH,
      requestedWidth,
      requestedHeight,
      effectiveScale: 1,
      wasCapped: true,
      canUpscale: false,
    };
  }

  const targetWidth = Math.max(safeW + 1, Math.min(dimLimit, Math.round(safeW * effectiveScale)));
  const targetHeight = Math.max(safeH + 1, Math.min(dimLimit, Math.round(safeH * effectiveScale)));
  const wasCapped = targetWidth < requestedWidth || targetHeight < requestedHeight;

  return {
    width: targetWidth,
    height: targetHeight,
    requestedWidth,
    requestedHeight,
    effectiveScale: Math.round(((targetWidth / safeW + targetHeight / safeH) / 2) * 100) / 100,
    wasCapped,
    canUpscale: true,
  };
}

function clampInt(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function clampFloat(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function catmullRomWeight(t: number): number {
  const a = Math.abs(t);
  if (a >= 2) return 0;
  if (a <= 1) return 1.5 * a * a * a - 2.5 * a * a + 1;
  return -0.5 * a * a * a + 2.5 * a * a - 4 * a + 2;
}

function toPremultipliedFloat(
  src: Uint8ClampedArray,
  width: number,
  height: number
): Float32Array {
  const out = new Float32Array(width * height * 4);
  for (let i = 0; i < width * height * 4; i += 4) {
    const a = src[i + 3] / 255;
    if (a <= 0) {
      out[i] = 0;
      out[i + 1] = 0;
      out[i + 2] = 0;
      out[i + 3] = 0;
    } else {
      out[i] = (src[i] / 255) * a;
      out[i + 1] = (src[i + 1] / 255) * a;
      out[i + 2] = (src[i + 2] / 255) * a;
      out[i + 3] = a;
    }
  }
  return out;
}

function fromPremultipliedFloat(
  buf: Float32Array,
  width: number,
  height: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height * 4; i += 4) {
    const a = clampFloat(buf[i + 3], 0, 1);
    const aByte = Math.round(a * 255);
    if (aByte <= 0) {
      out[i] = 0;
      out[i + 1] = 0;
      out[i + 2] = 0;
      out[i + 3] = 0;
    } else {
      const invA = 1 / a;
      out[i] = Math.round(clampFloat(buf[i] * invA, 0, 1) * 255);
      out[i + 1] = Math.round(clampFloat(buf[i + 1] * invA, 0, 1) * 255);
      out[i + 2] = Math.round(clampFloat(buf[i + 2] * invA, 0, 1) * 255);
      out[i + 3] = aByte;
    }
  }
  return out;
}

/**
 * Separable Catmull-Rom bicubic resample on premultiplied RGBA float buffers.
 * Clamps overshoot to the local 4-tap neighborhood min/max to prevent dark/light halos.
 */
function resampleBicubicPremul(
  src: Float32Array,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number
): Float32Array {
  const tmp = new Float32Array(dstW * srcH * 4);
  const scaleX = srcW / dstW;

  for (let x = 0; x < dstW; x++) {
    const sx = (x + 0.5) * scaleX - 0.5;
    const base = Math.floor(sx);
    const ix0 = clampInt(base - 1, 0, srcW - 1);
    const ix1 = clampInt(base, 0, srcW - 1);
    const ix2 = clampInt(base + 1, 0, srcW - 1);
    const ix3 = clampInt(base + 2, 0, srcW - 1);

    const w0 = catmullRomWeight(sx - (base - 1));
    const w1 = catmullRomWeight(sx - base);
    const w2 = catmullRomWeight(sx - (base + 1));
    const w3 = catmullRomWeight(sx - (base + 2));
    const wSum = w0 + w1 + w2 + w3 || 1;
    const nw0 = w0 / wSum;
    const nw1 = w1 / wSum;
    const nw2 = w2 / wSum;
    const nw3 = w3 / wSum;

    for (let y = 0; y < srcH; y++) {
      const row = y * srcW * 4;
      const o0 = row + ix0 * 4;
      const o1 = row + ix1 * 4;
      const o2 = row + ix2 * 4;
      const o3 = row + ix3 * 4;
      const dstIdx = (y * dstW + x) * 4;

      for (let c = 0; c < 4; c++) {
        const v0 = src[o0 + c];
        const v1 = src[o1 + c];
        const v2 = src[o2 + c];
        const v3 = src[o3 + c];
        const val = v0 * nw0 + v1 * nw1 + v2 * nw2 + v3 * nw3;
        const minV = Math.min(v0, v1, v2, v3);
        const maxV = Math.max(v0, v1, v2, v3);
        tmp[dstIdx + c] = clampFloat(val, minV, maxV);
      }
    }
  }

  const out = new Float32Array(dstW * dstH * 4);
  const scaleY = srcH / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy = (y + 0.5) * scaleY - 0.5;
    const base = Math.floor(sy);
    const iy0 = clampInt(base - 1, 0, srcH - 1);
    const iy1 = clampInt(base, 0, srcH - 1);
    const iy2 = clampInt(base + 1, 0, srcH - 1);
    const iy3 = clampInt(base + 2, 0, srcH - 1);

    const w0 = catmullRomWeight(sy - (base - 1));
    const w1 = catmullRomWeight(sy - base);
    const w2 = catmullRomWeight(sy - (base + 1));
    const w3 = catmullRomWeight(sy - (base + 2));
    const wSum = w0 + w1 + w2 + w3 || 1;
    const nw0 = w0 / wSum;
    const nw1 = w1 / wSum;
    const nw2 = w2 / wSum;
    const nw3 = w3 / wSum;

    for (let x = 0; x < dstW; x++) {
      const o0 = (iy0 * dstW + x) * 4;
      const o1 = (iy1 * dstW + x) * 4;
      const o2 = (iy2 * dstW + x) * 4;
      const o3 = (iy3 * dstW + x) * 4;
      const dstIdx = (y * dstW + x) * 4;

      for (let c = 0; c < 4; c++) {
        const v0 = tmp[o0 + c];
        const v1 = tmp[o1 + c];
        const v2 = tmp[o2 + c];
        const v3 = tmp[o3 + c];
        const val = v0 * nw0 + v1 * nw1 + v2 * nw2 + v3 * nw3;
        const minV = Math.min(v0, v1, v2, v3);
        const maxV = Math.max(v0, v1, v2, v3);
        out[dstIdx + c] = clampFloat(val, minV, maxV);
      }
    }
  }

  return out;
}

/**
 * Vector-preserving premultiplied RGBA shock filter.
 * Moves each edge pixel strictly toward the closer of its two farthest 4-neighbors
 * as a complete RGBA vector, eliminating widened bicubic transition bands and
 * preventing logos/typography from shattering into stray sliver shapes—without
 * inventing false intermediate hues.
 */
function applyVectorShockPremul(
  buf: Float32Array,
  width: number,
  height: number,
  strength: number
): Float32Array {
  if (width < 2 || height < 2 || strength <= 0) return buf;
  const out = new Float32Array(buf.length);
  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r0 = buf[idx];
      const g0 = buf[idx + 1];
      const b0 = buf[idx + 2];
      const a0 = buf[idx + 3];

      const n0 = (y * width + clampInt(x + dirs[0][0], 0, width - 1)) * 4;
      const n1 = (y * width + clampInt(x + dirs[1][0], 0, width - 1)) * 4;
      const n2 = (clampInt(y + dirs[2][1], 0, height - 1) * width + x) * 4;
      const n3 = (clampInt(y + dirs[3][1], 0, height - 1) * width + x) * 4;
      const idxs = [idx, n0, n1, n2, n3];

      let maxD2 = 0;
      let ia = idx;
      let ib = idx;
      for (let p = 0; p < 5; p++) {
        const ip = idxs[p];
        const rp = buf[ip];
        const gp = buf[ip + 1];
        const bp = buf[ip + 2];
        const ap = buf[ip + 3];
        for (let q = p + 1; q < 5; q++) {
          const iq = idxs[q];
          const dr = rp - buf[iq];
          const dg = gp - buf[iq + 1];
          const db = bp - buf[iq + 2];
          const da = ap - buf[iq + 3];
          const d2 = dr * dr + dg * dg + db * db + da * da;
          if (d2 > maxD2) {
            maxD2 = d2;
            ia = ip;
            ib = iq;
          }
        }
      }

      if (maxD2 < 0.002) {
        out[idx] = r0;
        out[idx + 1] = g0;
        out[idx + 2] = b0;
        out[idx + 3] = a0;
        continue;
      }

      const da2 =
        (r0 - buf[ia]) * (r0 - buf[ia]) +
        (g0 - buf[ia + 1]) * (g0 - buf[ia + 1]) +
        (b0 - buf[ia + 2]) * (b0 - buf[ia + 2]) +
        (a0 - buf[ia + 3]) * (a0 - buf[ia + 3]);
      const db2 =
        (r0 - buf[ib]) * (r0 - buf[ib]) +
        (g0 - buf[ib + 1]) * (g0 - buf[ib + 1]) +
        (b0 - buf[ib + 2]) * (b0 - buf[ib + 2]) +
        (a0 - buf[ib + 3]) * (a0 - buf[ib + 3]);
      const tIdx = da2 <= db2 ? ia : ib;

      out[idx] = r0 + (buf[tIdx] - r0) * strength;
      out[idx + 1] = g0 + (buf[tIdx + 1] - g0) * strength;
      out[idx + 2] = b0 + (buf[tIdx + 2] - b0) * strength;
      out[idx + 3] = a0 + (buf[tIdx + 3] - a0) * strength;
    }
  }

  return out;
}

/**
 * Pure, deterministic local image upscaler (2x or 4x).
 * Uses premultiplied-alpha Catmull-Rom bicubic stages with overshoot clamping
 * so transparent pixels never bleed RGB halos, plus a vector-preserving shock
 * pass for crisp logos and typography so edges stay tight without sliver bloat.
 * Never mutates `src`.
 */
export function upscaleImageData(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  options: UpscaleOptions
): UpscaleResult {
  const safeW = Math.round(width);
  const safeH = Math.round(height);
  if (safeW < 1 || safeH < 1) {
    throw new Error('Dimensi gambar tidak valid untuk upscale.');
  }
  if (src.length !== safeW * safeH * 4) {
    throw new Error('Ukuran buffer RGBA tidak sesuai dengan dimensi gambar.');
  }

  const scale: UpscaleFactor = options.scale === 4 ? 4 : 2;
  const style: UpscaleStyle = options.style === 'smooth' ? 'smooth' : 'crisp';
  const target = computeUpscaleTargetDimensions(
    safeW,
    safeH,
    scale,
    options.maxOutputDim,
    options.maxOutputPixels
  );

  if (!target.canUpscale) {
    return {
      data: new Uint8ClampedArray(src),
      width: safeW,
      height: safeH,
      scale,
      effectiveScale: 1,
      style,
      wasCapped: true,
    };
  }

  let buf = toPremultipliedFloat(src, safeW, safeH);
  let currW = safeW;
  let currH = safeH;

  // Multi-step 2x staging gives smoother diagonal contours on 4x upscaling.
  if (target.width > currW * 2 || target.height > currH * 2) {
    const midW = Math.min(target.width, currW * 2);
    const midH = Math.min(target.height, currH * 2);
    buf = resampleBicubicPremul(buf, currW, currH, midW, midH);
    currW = midW;
    currH = midH;
  }

  buf = resampleBicubicPremul(buf, currW, currH, target.width, target.height);
  currW = target.width;
  currH = target.height;

  if (style === 'crisp') {
    buf = applyVectorShockPremul(buf, currW, currH, 1.0);
  }

  return {
    data: fromPremultipliedFloat(buf, currW, currH),
    width: currW,
    height: currH,
    scale,
    effectiveScale: target.effectiveScale,
    style,
    wasCapped: target.wasCapped,
  };
}
