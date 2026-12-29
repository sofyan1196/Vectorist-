export interface QuadPoint {
  /** Normalized coordinate (0..1) relative to image width. */
  x: number;
  /** Normalized coordinate (0..1) relative to image height. */
  y: number;
}

/** Ordered strictly: top-left, top-right, bottom-right, bottom-left. */
export type DocumentQuad = [QuadPoint, QuadPoint, QuadPoint, QuadPoint];

export type ScanFilterMode = 'color_clean' | 'bw_crisp' | 'grayscale' | 'original';

export function defaultDocumentQuad(inset = 0.06): DocumentQuad {
  const safe = Math.max(0, Math.min(0.25, inset));
  return [
    { x: safe, y: safe },
    { x: 1 - safe, y: safe },
    { x: 1 - safe, y: 1 - safe },
    { x: safe, y: 1 - safe },
  ];
}

function clampByte(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

/**
 * Solves an 8x8 linear system A * x = b using Gaussian elimination with partial pivoting.
 */
function solve8x8(matrix: number[][], rhs: number[]): number[] | null {
  const n = 8;
  const A = matrix.map((row, i) => [...row, rhs[i]]);

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let pivotVal = Math.abs(A[col][col]);
    for (let r = col + 1; r < n; r++) {
      const candidate = Math.abs(A[r][col]);
      if (candidate > pivotVal) {
        pivotVal = candidate;
        pivotRow = r;
      }
    }
    if (pivotVal < 1e-10) return null;
    if (pivotRow !== col) {
      const tmp = A[col];
      A[col] = A[pivotRow];
      A[pivotRow] = tmp;
    }

    const diag = A[col][col];
    for (let c = col; c <= n; c++) A[col][c] /= diag;

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = A[r][col];
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) {
        A[r][c] -= factor * A[col][c];
      }
    }
  }

  return A.map((row) => row[n]);
}

/**
 * Computes the inverse homography H mapping destination rectangle (0..dstW, 0..dstH)
 * back onto source image pixel coordinates defined by `quad`.
 */
export function computeInverseHomography(
  srcPts: Array<{ x: number; y: number }>,
  dstW: number,
  dstH: number
): number[] | null {
  if (srcPts.length !== 4 || dstW <= 0 || dstH <= 0) return null;
  const dstPts = [
    { x: 0, y: 0 },
    { x: dstW, y: 0 },
    { x: dstW, y: dstH },
    { x: 0, y: dstH },
  ];

  const M: number[][] = [];
  const rhs: number[] = [];

  for (let i = 0; i < 4; i++) {
    const u = dstPts[i].x;
    const v = dstPts[i].y;
    const x = srcPts[i].x;
    const y = srcPts[i].y;
    M.push([u, v, 1, 0, 0, 0, -u * x, -v * x]);
    rhs.push(x);
    M.push([0, 0, 0, u, v, 1, -u * y, -v * y]);
    rhs.push(y);
  }

  const sol = solve8x8(M, rhs);
  if (!sol) return null;
  return [...sol, 1];
}

/**
 * Estimates crisp output dimensions matching the natural aspect ratio of the selected quad.
 */
export function estimateQuadOutputSize(
  quad: DocumentQuad,
  srcW: number,
  srcH: number,
  maxSide = 1400
): { width: number; height: number } {
  const px = quad.map((p) => ({ x: p.x * srcW, y: p.y * srcH }));
  const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    Math.hypot(a.x - b.x, a.y - b.y);
  const topW = dist(px[0], px[1]);
  const botW = dist(px[3], px[2]);
  const leftH = dist(px[0], px[3]);
  const rightH = dist(px[1], px[2]);
  const rawW = Math.max(32, Math.max(topW, botW));
  const rawH = Math.max(32, Math.max(leftH, rightH));
  const scale = Math.min(1, maxSide / Math.max(rawW, rawH));
  return {
    width: Math.max(32, Math.round(rawW * scale)),
    height: Math.max(32, Math.round(rawH * scale)),
  };
}

/**
 * Straightens a tilted document/receipt using projective homography and bilinear sampling.
 */
export function warpPerspectiveRgba(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  quad: DocumentQuad,
  dstW: number,
  dstH: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) return out;

  const srcPx = quad.map((p) => ({
    x: Math.max(0, Math.min(srcW - 1, p.x * (srcW - 1))),
    y: Math.max(0, Math.min(srcH - 1, p.y * (srcH - 1))),
  }));
  const H = computeInverseHomography(srcPx, dstW - 1 || 1, dstH - 1 || 1);
  if (!H) return out;

  const [h0, h1, h2, h3, h4, h5, h6, h7] = H;

  for (let v = 0; v < dstH; v++) {
    for (let u = 0; u < dstW; u++) {
      const denom = h6 * u + h7 * v + 1;
      if (Math.abs(denom) < 1e-8) continue;
      const sx = (h0 * u + h1 * v + h2) / denom;
      const sy = (h3 * u + h4 * v + h5) / denom;

      const x0 = Math.max(0, Math.min(srcW - 1, Math.floor(sx)));
      const y0 = Math.max(0, Math.min(srcH - 1, Math.floor(sy)));
      const x1 = Math.min(srcW - 1, x0 + 1);
      const y1 = Math.min(srcH - 1, y0 + 1);
      const fx = Math.max(0, Math.min(1, sx - x0));
      const fy = Math.max(0, Math.min(1, sy - y0));

      const i00 = (y0 * srcW + x0) * 4;
      const i10 = (y0 * srcW + x1) * 4;
      const i01 = (y1 * srcW + x0) * 4;
      const i11 = (y1 * srcW + x1) * 4;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const di = (v * dstW + u) * 4;
      out[di] = clampByte(
        src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11
      );
      out[di + 1] = clampByte(
        src[i00 + 1] * w00 +
          src[i10 + 1] * w10 +
          src[i01 + 1] * w01 +
          src[i11 + 1] * w11
      );
      out[di + 2] = clampByte(
        src[i00 + 2] * w00 +
          src[i10 + 2] * w10 +
          src[i01 + 2] * w01 +
          src[i11 + 2] * w11
      );
      out[di + 3] = 255;
    }
  }

  return out;
}

/**
 * Estimates local background illumination via a downsampled box integral image
 * to remove uneven shadows across receipts and photographed paper documents.
 */
function buildIlluminationMap(
  luma: Float32Array,
  width: number,
  height: number,
  radius: number
): Float32Array {
  const integral = new Float64Array((width + 1) * (height + 1));
  const stride = width + 1;
  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    const srcOff = y * width;
    const curOff = (y + 1) * stride;
    const prevOff = y * stride;
    for (let x = 0; x < width; x++) {
      rowSum += luma[srcOff + x];
      integral[curOff + x + 1] = integral[prevOff + x + 1] + rowSum;
    }
  }

  const bg = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height - 1, y + radius);
    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width - 1, x + radius);
      const count = (x1 - x0 + 1) * (y1 - y0 + 1);
      const sum =
        integral[(y1 + 1) * stride + (x1 + 1)] -
        integral[y0 * stride + (x1 + 1)] -
        integral[(y1 + 1) * stride + x0] +
        integral[y0 * stride + x0];
      bg[y * width + x] = Math.max(24, sum / Math.max(1, count));
    }
  }
  return bg;
}

/**
 * Cleans shadows, whitens paper background, and boosts ink/text readability.
 */
export function applyScanFilter(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  mode: ScanFilterMode,
  strength = 0.7
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src);
  if (mode === 'original' || width <= 0 || height <= 0) return out;

  const total = width * height;
  const luma = new Float32Array(total);
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    luma[p] = 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
  }

  const radius = Math.max(8, Math.min(36, Math.round(Math.min(width, height) * 0.06)));
  const bg = buildIlluminationMap(luma, width, height, radius);
  const s = Math.max(0, Math.min(1, strength));

  for (let p = 0; p < total; p++) {
    const i = p * 4;
    const localBg = bg[p];
    const origL = luma[p];

    if (mode === 'bw_crisp') {
      // Adaptive threshold relative to local paper brightness
      const threshold = localBg * (0.76 + (1 - s) * 0.16);
      const ink = origL < threshold ? clampByte((origL / Math.max(1, threshold)) * 60) : 255;
      out[i] = ink;
      out[i + 1] = ink;
      out[i + 2] = ink;
      out[i + 3] = 255;
    } else if (mode === 'grayscale') {
      const normalized = Math.min(255, (origL / localBg) * 246);
      const contrast = 1 + 0.25 * s;
      const val = clampByte((normalized - 180) * contrast + 195);
      out[i] = val;
      out[i + 1] = val;
      out[i + 2] = val;
      out[i + 3] = 255;
    } else {
      // Magic Color Clean: divide by local illumination to whiten paper while preserving stamp/ink colors
      const gain = Math.min(2.6, 248 / localBg);
      const mixGain = 1 + (gain - 1) * (0.55 + 0.45 * s);
      const r = src[i] * mixGain;
      const g = src[i + 1] * mixGain;
      const b = src[i + 2] * mixGain;
      const liftedL = 0.299 * r + 0.587 * g + 0.114 * b;
      const whiteSnap = liftedL > 224 ? 255 : 0;
      if (whiteSnap === 255) {
        out[i] = 255;
        out[i + 1] = 255;
        out[i + 2] = 255;
      } else {
        out[i] = clampByte(r);
        out[i + 1] = clampByte(g);
        out[i + 2] = clampByte(b);
      }
      out[i + 3] = 255;
    }
  }

  return out;
}
