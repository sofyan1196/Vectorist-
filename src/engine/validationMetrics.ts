import {
  computePointsBbox,
  DEFAULT_CURVE_SAMPLE_DEVIATION_PX,
  EllipticalArcSampleResult,
  sampleEllipticalArc,
  sampleLoopPolyline,
  sampleSegmentPoints,
  segmentEndPoint,
} from './curveSampling';
import { hexToRgba } from './quantize';
import { PlanarEdge, Point2D, VectorizeResult } from './types';

export {
  sampleEllipticalArc,
  sampleSegmentPoints,
  type EllipticalArcSampleResult,
};

export type ForegroundMaskMode = 'alpha' | 'non_white';

export interface EvaluationOptions {
  /** Foreground classification policy. Default: 'alpha'. Use 'non_white' for white-flattened benchmarks. */
  foregroundMode?: ForegroundMaskMode;
  /** Minimum alpha (0..255) for foreground in 'alpha' mode. Default: 40. */
  alphaThreshold?: number;
  /** Minimum channel distance from #FFFFFF for foreground in 'non_white' mode. Default: 5 (matches r<250||g<250||b<250). */
  whiteThreshold?: number;
  /** Matte RGB used to premultiply semi-transparent pixels before Lab/RGB comparison. Default: #FFFFFF. */
  matteColor?: { r: number; g: number; b: number };
  /** Explicit Euclidean distance tolerance (px) for Boundary Precision/Recall/F1. Default: 1.5. */
  boundaryTolerancePx?: number;
  /** CIEDE2000 tolerance for foregroundColorAccuracyPct, backgroundAccuracyPct, and overallPixelAccuracyPct. Default: 5.0. */
  foregroundColorDeltaETol?: number;
  /** Max geometric deviation (px) used for adaptive curve and arc sampling. Default: 0.15. */
  curveSampleDeviationPx?: number;
  /** Minimum L1 RGBA difference to mark an interior color boundary pixel. Default: 36. */
  edgeGradientThreshold?: number;
}

export interface LabColor {
  L: number;
  a: number;
  b: number;
}

export interface RasterComparisonMetrics {
  width: number;
  height: number;
  totalPx: number;
  foregroundMode: ForegroundMaskMode;
  boundaryTolerancePx: number;
  foregroundColorDeltaETol: number;

  // Symmetric foreground segmentation counts
  refForegroundPx: number;
  reconForegroundPx: number;
  foregroundIntersectionPx: number; // TP
  falsePositivePx: number; // FP (extra vector pixels)
  falseNegativePx: number; // FN (missing reference pixels)
  trueNegativePx: number; // TN
  foregroundUnionPx: number; // TP + FP + FN

  // Symmetric geometry accuracy
  geometryIoU: number; // TP / (TP + FP + FN)
  foregroundPrecision: number; // TP / (TP + FP)
  foregroundRecall: number; // TP / (TP + FN)
  foregroundF1: number; // 2*P*R / (P + R)
  symmetricMismatchPct: number; // (FP + FN) / union * 100
  foregroundCoverage: number; // refForegroundPx / totalPx (0..1)
  reconForegroundCoverage: number; // reconForegroundPx / totalPx (0..1)

  // Separated color fidelity (foreground NOT diluted by background)
  foregroundColorAccuracyPct: number; // % of TP foreground pixels with ΔE2000 <= tol
  backgroundAccuracyPct: number; // % of reference background pixels (!refFg) matching within ΔE2000 <= tol
  meanForegroundRgbError: number; // mean abs RGB error over TP foreground (0..255)
  meanForegroundDeltaE2000: number; // mean CIEDE2000 over TP foreground
  maxForegroundDeltaE2000: number; // max CIEDE2000 over TP foreground
  meanCoreForegroundDeltaE2000: number; // mean CIEDE2000 over eroded interior TP foreground
  overallPixelAccuracyPct: number; // % of totalPx matching class and ΔE2000 <= tol (canvas-dependent)

  // Legacy ink-only asymmetric mismatch (retained only for historical comparison)
  legacyMismatchPct: number;

  // Boundary accuracy (exact Euclidean EDT)
  boundaryPrecision: number; // 0..1
  boundaryRecall: number; // 0..1
  boundaryF1: number; // 0..1
  symmetricChamferPx: number; // px
  hausdorffPx: number; // px
  refBoundaryPx: number;
  reconBoundaryPx: number;

  // Raster topology diagnostics
  refComponentCount: number;
  reconComponentCount: number;
  componentCountDelta: number;
  refHoleCount: number;
  reconHoleCount: number;
  missingHoleLoops: number;
  extraHoleLoops: number;
}

export interface VectorTopologyDiagnostics {
  graphReportValid: boolean;
  invalidClosedPaths: number;
  invalidArcSegments: number;
  selfIntersections: number;
  hierarchyErrors: number;
  vectorTopologyValid: boolean;
  strictTopologyValid: boolean;
  issues: string[];
}

export interface ReconstructionMetrics extends RasterComparisonMetrics {
  // Legacy backward-compatible aliases (documented in METRICS_SPECIFICATION.md)
  iou: number; // coupled alpha + RGB IoU (legacy)
  meanColorError: number; // canvas-wide mean abs RGB diff (legacy, diluted by background)
  colorMatchPct: number; // canvas-wide % with RGB diff <= 18 (legacy, diluted by background)

  // Topology & vector structure
  topologyValid: boolean;
  strictTopologyValid: boolean;
  topologyDiagnostics: VectorTopologyDiagnostics;
  sharedEdges: number;
  holeLoops: number;
  anchorPoints: number;
  primitiveCount: number;
  processingTimeMs: number;
}

const DEFAULT_MATTE = { r: 255, g: 255, b: 255 };
const DEFAULT_ALPHA_THRESHOLD = 40;
const DEFAULT_WHITE_THRESHOLD = 5;
const DEFAULT_BOUNDARY_TOL_PX = 1.5;
const DEFAULT_FG_DELTA_E_TOL = 5.0;
const DEFAULT_CURVE_DEVIATION_PX = DEFAULT_CURVE_SAMPLE_DEVIATION_PX;
const DEFAULT_EDGE_GRAD_THRESHOLD = 36;
const INF_DIST = 1e20;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function srgbToLinear(c: number): number {
  const s = clamp(c / 255, 0, 1);
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/**
 * Converts sRGB (0..255) to CIE L*a*b* (D65 illuminant, 2-degree observer).
 */
export function rgbToLab(r: number, g: number, b: number): LabColor {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  // sRGB -> XYZ (D65)
  const x = lr * 0.4124564 + lg * 0.3575761 + lb * 0.1804375;
  const y = lr * 0.2126729 + lg * 0.7151522 + lb * 0.072175;
  const z = lr * 0.0193339 + lg * 0.119192 + lb * 0.9503041;

  // Reference white D65
  const xn = x / 0.95047;
  const yn = y / 1.0;
  const zn = z / 1.08883;

  const eps = 216 / 24389;
  const kappa = 24389 / 27;
  const f = (t: number) => (t > eps ? Math.cbrt(t) : (kappa * t + 16) / 116);

  const fx = f(xn);
  const fy = f(yn);
  const fz = f(zn);

  return {
    L: 116 * fy - 16,
    a: 500 * (fx - fy),
    b: 200 * (fy - fz),
  };
}

/**
 * Computes CIEDE2000 perceptual color difference (Sharma, Wu & Dalal 2005).
 */
export function deltaE2000(lab1: LabColor, lab2: LabColor): number {
  const { L: L1, a: a1, b: b1 } = lab1;
  const { L: L2, a: a2, b: b2 } = lab2;

  const deg2rad = Math.PI / 180;
  const rad2deg = 180 / Math.PI;
  const pow7 = (x: number) => {
    const x2 = x * x;
    return x2 * x2 * x2 * x;
  };

  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const Cbar = (C1 + C2) * 0.5;
  const Cbar7 = pow7(Cbar);
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + 6103515625))); // 25^7

  const a1p = (1 + G) * a1;
  const a2p = (1 + G) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);

  const hAngle = (ap: number, b: number) => {
    if (ap === 0 && b === 0) return 0;
    const ang = Math.atan2(b, ap) * rad2deg;
    return ang >= 0 ? ang : ang + 360;
  };
  const h1p = hAngle(a1p, b1);
  const h2p = hAngle(a2p, b2);

  const dLp = L2 - L1;
  const dCp = C2p - C1p;

  let dhp = 0;
  if (C1p * C2p !== 0) {
    const diff = h2p - h1p;
    if (Math.abs(diff) <= 180) dhp = diff;
    else if (diff > 180) dhp = diff - 360;
    else dhp = diff + 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp * deg2rad) * 0.5);

  const Lbarp = (L1 + L2) * 0.5;
  const Cbarp = (C1p + C2p) * 0.5;

  let hbarp = h1p + h2p;
  if (C1p * C2p === 0) {
    hbarp = h1p + h2p;
  } else if (Math.abs(h1p - h2p) <= 180) {
    hbarp = (h1p + h2p) * 0.5;
  } else if (h1p + h2p < 360) {
    hbarp = (h1p + h2p + 360) * 0.5;
  } else {
    hbarp = (h1p + h2p - 360) * 0.5;
  }

  const T =
    1 -
    0.17 * Math.cos((hbarp - 30) * deg2rad) +
    0.24 * Math.cos(2 * hbarp * deg2rad) +
    0.32 * Math.cos((3 * hbarp + 6) * deg2rad) -
    0.2 * Math.cos((4 * hbarp - 63) * deg2rad);

  const dTheta = 30 * Math.exp(-Math.pow((hbarp - 275) / 25, 2));
  const Cbarp7 = pow7(Cbarp);
  const Rc = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + 6103515625));
  const L50sq = (Lbarp - 50) * (Lbarp - 50);
  const Sl = 1 + (0.015 * L50sq) / Math.sqrt(20 + L50sq);
  const Sc = 1 + 0.045 * Cbarp;
  const Sh = 1 + 0.015 * Cbarp * T;
  const Rt = -Math.sin(2 * dTheta * deg2rad) * Rc;

  const tL = dLp / Sl;
  const tC = dCp / Sc;
  const tH = dHp / Sh;

  return Math.sqrt(tL * tL + tC * tC + tH * tH + Rt * tC * tH);
}

/**
 * Composites RGBA pixel onto an opaque matte color so semi-transparent pixels
 * are evaluated consistently without leaking hidden RGB values of transparent pixels.
 */
function compositeOverMatte(
  r: number,
  g: number,
  b: number,
  a: number,
  matte: { r: number; g: number; b: number }
): { r: number; g: number; b: number } {
  if (a >= 255) return { r, g, b };
  if (a <= 0) return { r: matte.r, g: matte.g, b: matte.b };
  const alpha = a / 255;
  const inv = 1 - alpha;
  return {
    r: r * alpha + matte.r * inv,
    g: g * alpha + matte.g * inv,
    b: b * alpha + matte.b * inv,
  };
}

const loopToPolygon = sampleLoopPolyline;

function compositePixel(
  buf: Uint8ClampedArray,
  i: number,
  r: number,
  g: number,
  b: number,
  a: number
): void {
  const aN = a / 255;
  if (aN >= 0.995) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = 255;
    return;
  }
  const dstA = buf[i + 3] / 255;
  const outA = aN + dstA * (1 - aN);
  if (outA <= 0) return;
  buf[i] = Math.round((r * aN + buf[i] * dstA * (1 - aN)) / outA);
  buf[i + 1] = Math.round((g * aN + buf[i + 1] * dstA * (1 - aN)) / outA);
  buf[i + 2] = Math.round((b * aN + buf[i + 2] * dstA * (1 - aN)) / outA);
  buf[i + 3] = Math.round(outA * 255);
}

function fillPolygonsEvenOdd(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  polygons: Point2D[][],
  r: number,
  g: number,
  b: number,
  a: number
): void {
  let minY = height;
  let maxY = 0;
  for (const poly of polygons) {
    for (const p of poly) {
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  const y0 = Math.max(0, Math.floor(minY));
  const y1 = Math.min(height - 1, Math.ceil(maxY));

  for (let y = y0; y <= y1; y++) {
    const sy = y + 0.5;
    const xs: number[] = [];
    for (const poly of polygons) {
      const n = poly.length;
      if (n < 3) continue;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const p1 = poly[j];
        const p2 = poly[i];
        if ((p1.y <= sy && p2.y > sy) || (p2.y <= sy && p1.y > sy)) {
          const xInt = p1.x + ((sy - p1.y) / (p2.y - p1.y)) * (p2.x - p1.x);
          xs.push(xInt);
        }
      }
    }
    xs.sort((u, v) => u - v);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const xStart = Math.max(0, Math.ceil(xs[k] - 0.5));
      const xEnd = Math.min(width - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = xStart; x <= xEnd; x++) {
        compositePixel(buf, (y * width + x) * 4, r, g, b, a);
      }
    }
  }
}

/**
 * Software-rasterizes reconstructed VectorizeResult shapes back to RGBA pixels
 * using exact analytic primitive fills (circle, ellipse, rounded_rect) and
 * adaptive parametric curve + even-odd scanline fill for general paths.
 */
export function rasterizeVectorResult(
  result: VectorizeResult,
  curveSampleDeviationPx = DEFAULT_CURVE_DEVIATION_PX
): Uint8ClampedArray {
  const { width, height } = result.stats;
  const buf = new Uint8ClampedArray(width * height * 4);
  const edgeById = new Map<number, PlanarEdge>();
  for (const e of result.edges) edgeById.set(e.id, e);

  for (const sh of result.shapes) {
    const col = hexToRgba(sh.colorHex);
    if (col.a === 0) continue;

    if (sh.parameterized && sh.holeLoops.length === 0) {
      const p = sh.parameterized;
      if (p.kind === 'circle' || p.kind === 'ellipse') {
        const rx = Math.max(0.5, p.rx);
        const ry = p.kind === 'circle' ? rx : Math.max(0.5, p.ry);
        const rotRad = p.kind === 'circle' ? 0 : (p.rotationDeg * Math.PI) / 180;
        const cosR = Math.cos(rotRad);
        const sinR = Math.sin(rotRad);
        const extentX = Math.hypot(rx * cosR, ry * sinR) + 1;
        const extentY = Math.hypot(rx * sinR, ry * cosR) + 1;
        const minY = Math.max(0, Math.floor(p.cy - extentY));
        const maxY = Math.min(height - 1, Math.ceil(p.cy + extentY));
        const minX = Math.max(0, Math.floor(p.cx - extentX));
        const maxX = Math.min(width - 1, Math.ceil(p.cx + extentX));
        const rxSq = rx * rx;
        const rySq = ry * ry;
        for (let y = minY; y <= maxY; y++) {
          for (let x = minX; x <= maxX; x++) {
            const dx = x + 0.5 - p.cx;
            const dy = y + 0.5 - p.cy;
            const u = dx * cosR + dy * sinR;
            const v = -dx * sinR + dy * cosR;
            if ((u * u) / rxSq + (v * v) / rySq <= 1) {
              compositePixel(buf, (y * width + x) * 4, col.r, col.g, col.b, col.a);
            }
          }
        }
        continue;
      }
      if (p.kind === 'rounded_rect' && p.width && p.height) {
        const hw = p.width * 0.5;
        const hh = p.height * 0.5;
        const cr = clamp(p.cornerRadius ?? 0, 0, Math.min(hw, hh));
        const rotRad = (p.rotationDeg * Math.PI) / 180;
        const cosR = Math.cos(rotRad);
        const sinR = Math.sin(rotRad);
        const extentX = hw * Math.abs(cosR) + hh * Math.abs(sinR) + 1;
        const extentY = hw * Math.abs(sinR) + hh * Math.abs(cosR) + 1;
        const minY = Math.max(0, Math.floor(p.cy - extentY));
        const maxY = Math.min(height - 1, Math.ceil(p.cy + extentY));
        const minX = Math.max(0, Math.floor(p.cx - extentX));
        const maxX = Math.min(width - 1, Math.ceil(p.cx + extentX));
        for (let y = minY; y <= maxY; y++) {
          for (let x = minX; x <= maxX; x++) {
            const dx = x + 0.5 - p.cx;
            const dy = y + 0.5 - p.cy;
            const u = Math.abs(dx * cosR + dy * sinR) - (hw - cr);
            const v = Math.abs(-dx * sinR + dy * cosR) - (hh - cr);
            const outDist = Math.hypot(Math.max(u, 0), Math.max(v, 0));
            const inDist = Math.min(Math.max(u, v), 0);
            if (outDist + inDist <= cr) {
              compositePixel(buf, (y * width + x) * 4, col.r, col.g, col.b, col.a);
            }
          }
        }
        continue;
      }
    }

    const polys: Point2D[][] = [loopToPolygon(sh.outerLoop, edgeById, curveSampleDeviationPx)];
    for (const h of sh.holeLoops) {
      polys.push(loopToPolygon(h, edgeById, curveSampleDeviationPx));
    }
    fillPolygonsEvenOdd(buf, width, height, polys, col.r, col.g, col.b, col.a);
  }

  return buf;
}

function buildForegroundMask(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  mode: ForegroundMaskMode,
  alphaThreshold: number,
  whiteThreshold: number,
  matte: { r: number; g: number; b: number }
): Uint8Array {
  const n = width * height;
  const mask = new Uint8Array(n);
  if (mode === 'non_white') {
    for (let p = 0; p < n; p++) {
      const i = p * 4;
      const c = compositeOverMatte(buf[i], buf[i + 1], buf[i + 2], buf[i + 3], matte);
      const distFromWhite = Math.max(255 - c.r, 255 - c.g, 255 - c.b);
      if (distFromWhite > whiteThreshold) mask[p] = 1;
    }
  } else {
    for (let p = 0; p < n; p++) {
      if (buf[p * 4 + 3] >= alphaThreshold) mask[p] = 1;
    }
  }
  return mask;
}

function buildBoundaryMask(
  buf: Uint8ClampedArray,
  fgMask: Uint8Array,
  w: number,
  h: number,
  gradThreshold: number
): Uint8Array {
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const i = p * 4;
      const isFg = fgMask[p] === 1;
      let isBoundary = false;

      // Foreground pixel touching background (4-connected) or canvas edge
      if (isFg) {
        if (
          x === 0 ||
          y === 0 ||
          x === w - 1 ||
          y === h - 1 ||
          fgMask[p - 1] === 0 ||
          fgMask[p + 1] === 0 ||
          fgMask[p - w] === 0 ||
          fgMask[p + w] === 0
        ) {
          isBoundary = true;
        }
      }

      // Interior color boundary across 4-connected neighbors
      if (!isBoundary && x + 1 < w) {
        const ir = i + 4;
        const d =
          Math.abs(buf[i] - buf[ir]) +
          Math.abs(buf[i + 1] - buf[ir + 1]) +
          Math.abs(buf[i + 2] - buf[ir + 2]) +
          Math.abs(buf[i + 3] - buf[ir + 3]);
        if (d >= gradThreshold) isBoundary = true;
      }
      if (!isBoundary && y + 1 < h) {
        const id = i + w * 4;
        const d =
          Math.abs(buf[i] - buf[id]) +
          Math.abs(buf[i + 1] - buf[id + 1]) +
          Math.abs(buf[i + 2] - buf[id + 2]) +
          Math.abs(buf[i + 3] - buf[id + 3]);
        if (d >= gradThreshold) isBoundary = true;
      }
      if (!isBoundary && x > 0) {
        const il = i - 4;
        const d =
          Math.abs(buf[i] - buf[il]) +
          Math.abs(buf[i + 1] - buf[il + 1]) +
          Math.abs(buf[i + 2] - buf[il + 2]) +
          Math.abs(buf[i + 3] - buf[il + 3]);
        if (d >= gradThreshold && (isFg || fgMask[p - 1] === 1)) isBoundary = true;
      }
      if (!isBoundary && y > 0) {
        const iu = i - w * 4;
        const d =
          Math.abs(buf[i] - buf[iu]) +
          Math.abs(buf[i + 1] - buf[iu + 1]) +
          Math.abs(buf[i + 2] - buf[iu + 2]) +
          Math.abs(buf[i + 3] - buf[iu + 3]);
        if (d >= gradThreshold && (isFg || fgMask[p - w] === 1)) isBoundary = true;
      }

      if (isBoundary) mask[p] = 1;
    }
  }
  return mask;
}

/**
 * Exact 1D squared Euclidean distance transform (Felzenszwalb & Huttenlocher 2012).
 */
function edt1d(
  f: Float64Array,
  n: number,
  out: Float64Array,
  v: Int32Array,
  z: Float64Array
): void {
  let k = 0;
  v[0] = 0;
  z[0] = -INF_DIST;
  z[1] = INF_DIST;
  for (let q = 1; q < n; q++) {
    let s =
      (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    while (s <= z[k]) {
      k--;
      s =
        (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
    }
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF_DIST;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const dx = q - v[k];
    out[q] = dx * dx + f[v[k]];
  }
}

/**
 * Exact 2D Euclidean distance transform from binary boundary mask (value 1 = distance 0).
 */
function computeEuclideanDistanceTransform(
  mask: Uint8Array,
  w: number,
  h: number
): Float64Array {
  const n = w * h;
  const distSq = new Float64Array(n);
  let hasAny = false;
  for (let i = 0; i < n; i++) {
    if (mask[i]) {
      distSq[i] = 0;
      hasAny = true;
    } else {
      distSq[i] = INF_DIST;
    }
  }
  if (!hasAny) {
    distSq.fill(INF_DIST);
    return distSq;
  }

  const maxDim = Math.max(w, h);
  const f = new Float64Array(maxDim);
  const out = new Float64Array(maxDim);
  const v = new Int32Array(maxDim);
  const z = new Float64Array(maxDim + 1);

  // Columns
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = distSq[y * w + x];
    edt1d(f, h, out, v, z);
    for (let y = 0; y < h; y++) distSq[y * w + x] = out[y];
  }
  // Rows
  for (let y = 0; y < h; y++) {
    const rowOff = y * w;
    for (let x = 0; x < w; x++) f[x] = distSq[rowOff + x];
    edt1d(f, w, out, v, z);
    for (let x = 0; x < w; x++) distSq[rowOff + x] = Math.sqrt(out[x]);
  }
  return distSq;
}

/**
 * Counts 4-connected foreground components and enclosed background holes (8-connected
 * border flood-fill excluded; strictly interior background pockets count as holes).
 */
function countComponentsAndHoles(
  fgMask: Uint8Array,
  w: number,
  h: number
): { components: number; holes: number } {
  const n = w * h;
  const visited = new Uint8Array(n);
  const queue = new Int32Array(n);
  let components = 0;

  for (let start = 0; start < n; start++) {
    if (!fgMask[start] || visited[start]) continue;
    components++;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;
    while (head < tail) {
      const p = queue[head++];
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0 && fgMask[p - 1] && !visited[p - 1]) {
        visited[p - 1] = 1;
        queue[tail++] = p - 1;
      }
      if (x + 1 < w && fgMask[p + 1] && !visited[p + 1]) {
        visited[p + 1] = 1;
        queue[tail++] = p + 1;
      }
      if (y > 0 && fgMask[p - w] && !visited[p - w]) {
        visited[p - w] = 1;
        queue[tail++] = p - w;
      }
      if (y + 1 < h && fgMask[p + w] && !visited[p + w]) {
        visited[p + w] = 1;
        queue[tail++] = p + w;
      }
    }
  }

  // Mark exterior background reachable from image border (4-connected on !fgMask)
  const bgVisited = new Uint8Array(n);
  let bHead = 0;
  let bTail = 0;
  const enqueueBg = (p: number) => {
    if (!fgMask[p] && !bgVisited[p]) {
      bgVisited[p] = 1;
      queue[bTail++] = p;
    }
  };
  for (let x = 0; x < w; x++) {
    enqueueBg(x);
    enqueueBg((h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    enqueueBg(y * w);
    enqueueBg(y * w + (w - 1));
  }
  while (bHead < bTail) {
    const p = queue[bHead++];
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) enqueueBg(p - 1);
    if (x + 1 < w) enqueueBg(p + 1);
    if (y > 0) enqueueBg(p - w);
    if (y + 1 < h) enqueueBg(p + w);
  }

  // Remaining unvisited !fgMask components are enclosed holes
  let holes = 0;
  for (let start = 0; start < n; start++) {
    if (fgMask[start] || bgVisited[start]) continue;
    holes++;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    bgVisited[start] = 1;
    while (head < tail) {
      const p = queue[head++];
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0 && !fgMask[p - 1] && !bgVisited[p - 1]) {
        bgVisited[p - 1] = 1;
        queue[tail++] = p - 1;
      }
      if (x + 1 < w && !fgMask[p + 1] && !bgVisited[p + 1]) {
        bgVisited[p + 1] = 1;
        queue[tail++] = p + 1;
      }
      if (y > 0 && !fgMask[p - w] && !bgVisited[p - w]) {
        bgVisited[p - w] = 1;
        queue[tail++] = p - w;
      }
      if (y + 1 < h && !fgMask[p + w] && !bgVisited[p + w]) {
        bgVisited[p + w] = 1;
        queue[tail++] = p + w;
      }
    }
  }

  return { components, holes };
}

function segmentsProperlyIntersect(
  a: Point2D,
  b: Point2D,
  c: Point2D,
  d: Point2D
): boolean {
  const orient = (p: Point2D, q: Point2D, r: Point2D) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return ((o1 > 1e-7 && o2 < -1e-7) || (o1 < -1e-7 && o2 > 1e-7)) &&
    ((o3 > 1e-7 && o4 < -1e-7) || (o3 < -1e-7 && o4 > 1e-7));
}

function countPolygonSelfIntersections(poly: Point2D[]): number {
  // Remove closing duplicate if identical to start
  let n = poly.length;
  if (n >= 2 && Math.hypot(poly[0].x - poly[n - 1].x, poly[0].y - poly[n - 1].y) < 1e-6) {
    n--;
  }
  if (n < 4 || n > 400) return 0;
  let hits = 0;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const aMinX = Math.min(a.x, b.x);
    const aMaxX = Math.max(a.x, b.x);
    const aMinY = Math.min(a.y, b.y);
    const aMaxY = Math.max(a.y, b.y);
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // adjacent across closing seam
      const c = poly[j];
      const d = poly[(j + 1) % n];
      if (
        Math.max(c.x, d.x) < aMinX ||
        Math.min(c.x, d.x) > aMaxX ||
        Math.max(c.y, d.y) < aMinY ||
        Math.min(c.y, d.y) > aMaxY
      ) {
        continue;
      }
      if (segmentsProperlyIntersect(a, b, c, d)) hits++;
    }
  }
  return hits;
}

function validateVectorTopology(
  result: VectorizeResult,
  missingHoleLoops: number,
  extraHoleLoops: number,
  componentCountDelta: number,
  curveSampleDeviationPx: number
): VectorTopologyDiagnostics {
  const issues: string[] = [];
  const graphReportValid = Boolean(result.topologyReport?.isValid);
  if (!graphReportValid) issues.push('graph_report_invalid');

  let invalidClosedPaths = 0;
  let invalidArcSegments = 0;
  const edgeById = new Map<number, PlanarEdge>();
  for (const edge of result.edges) {
    edgeById.set(edge.id, edge);
    // Validate arc geometry even on open edges
    for (const seg of edge.segments) {
      if (seg.type === 'elliptical_arc') {
        const check = sampleEllipticalArc(seg, curveSampleDeviationPx);
        if (!check.valid) invalidArcSegments++;
      } else if (seg.type === 'circular_arc') {
        if (!Number.isFinite(seg.r) || seg.r < 0 || !Number.isFinite(seg.cx) || !Number.isFinite(seg.cy)) {
          invalidArcSegments++;
        }
      }
    }

    if (!edge.isClosedLoop) continue;
    if (edge.segments.length === 0) {
      if (edge.simplifiedPoints.length < 3) {
        invalidClosedPaths++;
        continue;
      }
      const first = edge.simplifiedPoints[0];
      const last = edge.simplifiedPoints[edge.simplifiedPoints.length - 1];
      if (Math.hypot(first.x - last.x, first.y - last.y) > 0.75) {
        invalidClosedPaths++;
      }
      continue;
    }
    let broken = false;
    for (let i = 0; i < edge.segments.length; i++) {
      const curr = edge.segments[i];
      const next = edge.segments[(i + 1) % edge.segments.length];
      const end = segmentEndPoint(curr);
      if (Math.hypot(end.x - next.p0.x, end.y - next.p0.y) > 0.75) {
        broken = true;
        break;
      }
    }
    if (broken) invalidClosedPaths++;
  }
  if (invalidClosedPaths > 0) issues.push(`invalid_closed_paths:${invalidClosedPaths}`);
  if (invalidArcSegments > 0) issues.push(`invalid_arc_segments:${invalidArcSegments}`);

  let selfIntersections = 0;
  let hierarchyErrors = 0;
  for (const sh of result.shapes) {
    const outerPoly = loopToPolygon(sh.outerLoop, edgeById, curveSampleDeviationPx);
    selfIntersections += countPolygonSelfIntersections(outerPoly);
    // Use true sampled curve bbox (not anchor-only loop.bbox, which collapses on curved 2-anchor glyphs like '0')
    const ob = computePointsBbox(outerPoly);
    for (const h of sh.holeLoops) {
      const holePoly = loopToPolygon(h, edgeById, curveSampleDeviationPx);
      const hb = computePointsBbox(holePoly);
      if (
        !ob ||
        !hb ||
        hb.minX < ob.minX - 0.5 ||
        hb.maxX > ob.maxX + 0.5 ||
        hb.minY < ob.minY - 0.5 ||
        hb.maxY > ob.maxY + 0.5
      ) {
        hierarchyErrors++;
      }
      selfIntersections += countPolygonSelfIntersections(holePoly);
    }
  }
  if (selfIntersections > 0) issues.push(`self_intersections:${selfIntersections}`);
  if (hierarchyErrors > 0) issues.push(`hierarchy_errors:${hierarchyErrors}`);
  if (missingHoleLoops > 0) issues.push(`missing_holes:${missingHoleLoops}`);
  if (extraHoleLoops > 0) issues.push(`extra_holes:${extraHoleLoops}`);
  if (componentCountDelta !== 0) issues.push(`component_delta:${componentCountDelta}`);

  const vectorTopologyValid =
    graphReportValid &&
    invalidClosedPaths === 0 &&
    invalidArcSegments === 0 &&
    selfIntersections === 0 &&
    hierarchyErrors === 0;
  const strictTopologyValid =
    vectorTopologyValid &&
    missingHoleLoops === 0 &&
    extraHoleLoops === 0 &&
    componentCountDelta === 0;

  return {
    graphReportValid,
    invalidClosedPaths,
    invalidArcSegments,
    selfIntersections,
    hierarchyErrors,
    vectorTopologyValid,
    strictTopologyValid,
    issues,
  };
}

/**
 * Compares two RGBA raster buffers of identical dimensions symmetrically using:
 * - Foreground IoU / Precision / Recall / F1 (FP and FN equally penalized)
 * - Un-diluted Foreground Color Accuracy & CIEDE2000 over overlapping foreground
 * - Separate Background Accuracy & Overall Pixel Accuracy
 * - Exact Euclidean EDT Boundary Precision / Recall / F1, Symmetric Chamfer, and Hausdorff
 * - Connected-component and enclosed-hole raster topology counts
 */
export function evaluateRasterComparison(
  reference: Uint8ClampedArray,
  reconstructed: Uint8ClampedArray,
  width: number,
  height: number,
  options: EvaluationOptions = {}
): RasterComparisonMetrics {
  const foregroundMode = options.foregroundMode ?? 'alpha';
  const alphaThreshold = options.alphaThreshold ?? DEFAULT_ALPHA_THRESHOLD;
  const whiteThreshold = options.whiteThreshold ?? DEFAULT_WHITE_THRESHOLD;
  const matte = options.matteColor ?? DEFAULT_MATTE;
  const boundaryTolerancePx = options.boundaryTolerancePx ?? DEFAULT_BOUNDARY_TOL_PX;
  const foregroundColorDeltaETol = options.foregroundColorDeltaETol ?? DEFAULT_FG_DELTA_E_TOL;
  const edgeGradientThreshold = options.edgeGradientThreshold ?? DEFAULT_EDGE_GRAD_THRESHOLD;

  const totalPx = width * height;
  const refFg = buildForegroundMask(
    reference,
    width,
    height,
    foregroundMode,
    alphaThreshold,
    whiteThreshold,
    matte
  );
  const reconFg = buildForegroundMask(
    reconstructed,
    width,
    height,
    foregroundMode,
    alphaThreshold,
    whiteThreshold,
    matte
  );

  let refForegroundPx = 0;
  let reconForegroundPx = 0;
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;

  let fgColorMatches = 0;
  let fgRgbErrSum = 0;
  let fgDeltaESum = 0;
  let fgDeltaEMax = 0;
  let coreFgPx = 0;
  let coreFgDeltaESum = 0;

  let bgMatches = 0;
  let bgTotal = 0;
  let overallMatches = 0;

  let legacyMismatchPx = 0;

  for (let p = 0; p < totalPx; p++) {
    const i = p * 4;
    const isRef = refFg[p] === 1;
    const isRec = reconFg[p] === 1;

    if (isRef) refForegroundPx++;
    if (isRec) reconForegroundPx++;

    // Legacy asymmetric RGB max-diff > 64 (for historical continuity only)
    const maxDiff = Math.max(
      Math.abs(reference[i] - reconstructed[i]),
      Math.abs(reference[i + 1] - reconstructed[i + 1]),
      Math.abs(reference[i + 2] - reconstructed[i + 2])
    );
    if (maxDiff > 64) legacyMismatchPx++;

    // Composite over matte for consistent Lab evaluation across semi-transparent pixels
    const c1 = compositeOverMatte(reference[i], reference[i + 1], reference[i + 2], reference[i + 3], matte);
    const c2 = compositeOverMatte(
      reconstructed[i],
      reconstructed[i + 1],
      reconstructed[i + 2],
      reconstructed[i + 3],
      matte
    );

    if (isRef && isRec) {
      tp++;
      const sameRgb = c1.r === c2.r && c1.g === c2.g && c1.b === c2.b;
      const rgbErr = sameRgb
        ? 0
        : (Math.abs(c1.r - c2.r) + Math.abs(c1.g - c2.g) + Math.abs(c1.b - c2.b)) / 3;
      const dE = sameRgb
        ? 0
        : deltaE2000(rgbToLab(c1.r, c1.g, c1.b), rgbToLab(c2.r, c2.g, c2.b));
      fgRgbErrSum += rgbErr;
      fgDeltaESum += dE;
      if (dE > fgDeltaEMax) fgDeltaEMax = dE;
      if (dE <= foregroundColorDeltaETol) {
        fgColorMatches++;
        overallMatches++;
      }

      // Interior eroded foreground pixel (all 4 neighbors also foreground in reference)
      const x = p % width;
      const y = (p - x) / width;
      if (
        x > 0 &&
        y > 0 &&
        x + 1 < width &&
        y + 1 < height &&
        refFg[p - 1] &&
        refFg[p + 1] &&
        refFg[p - width] &&
        refFg[p + width]
      ) {
        coreFgPx++;
        coreFgDeltaESum += dE;
      }
    } else if (!isRef && isRec) {
      fp++;
      bgTotal++;
    } else if (isRef && !isRec) {
      fn++;
    } else {
      tn++;
      bgTotal++;
      // Both background: check background color agreement (transparent matches transparent)
      if (
        (reference[i + 3] === 0 && reconstructed[i + 3] === 0) ||
        (c1.r === c2.r && c1.g === c2.g && c1.b === c2.b)
      ) {
        bgMatches++;
        overallMatches++;
      } else {
        const dE = deltaE2000(rgbToLab(c1.r, c1.g, c1.b), rgbToLab(c2.r, c2.g, c2.b));
        if (dE <= foregroundColorDeltaETol) {
          bgMatches++;
          overallMatches++;
        }
      }
    }
  }

  const union = tp + fp + fn;
  const geometryIoU = union > 0 ? tp / union : 1;
  const foregroundPrecision =
    tp + fp > 0 ? tp / (tp + fp) : refForegroundPx === 0 ? 1 : 0;
  const foregroundRecall =
    tp + fn > 0 ? tp / (tp + fn) : reconForegroundPx === 0 ? 1 : 0;
  const foregroundF1 =
    foregroundPrecision + foregroundRecall > 0
      ? (2 * foregroundPrecision * foregroundRecall) /
        (foregroundPrecision + foregroundRecall)
      : union === 0
        ? 1
        : 0;
  const symmetricMismatchPct = union > 0 ? ((fp + fn) / union) * 100 : 0;

  const foregroundColorAccuracyPct =
    tp > 0 ? (fgColorMatches / tp) * 100 : union === 0 ? 100 : 0;
  const meanForegroundRgbError =
    tp > 0 ? fgRgbErrSum / tp : union === 0 ? 0 : 255;
  const meanForegroundDeltaE2000 =
    tp > 0 ? fgDeltaESum / tp : union === 0 ? 0 : 100;
  const maxForegroundDeltaE2000 =
    tp > 0 ? fgDeltaEMax : union === 0 ? 0 : 100;
  const meanCoreForegroundDeltaE2000 =
    coreFgPx > 0 ? coreFgDeltaESum / coreFgPx : meanForegroundDeltaE2000;
  const backgroundAccuracyPct =
    bgTotal > 0 ? (bgMatches / bgTotal) * 100 : 100;
  const overallPixelAccuracyPct =
    totalPx > 0 ? (overallMatches / totalPx) * 100 : 100;
  const legacyMismatchPct =
    refForegroundPx > 0 ? (legacyMismatchPx / refForegroundPx) * 100 : 0;

  // Boundary accuracy via exact Euclidean distance transform
  const edgeRef = buildBoundaryMask(reference, refFg, width, height, edgeGradientThreshold);
  const edgeRecon = buildBoundaryMask(reconstructed, reconFg, width, height, edgeGradientThreshold);
  const edtRef = computeEuclideanDistanceTransform(edgeRef, width, height);
  const edtRecon = computeEuclideanDistanceTransform(edgeRecon, width, height);

  let refBoundaryPx = 0;
  let reconBoundaryPx = 0;
  let tpRef = 0;
  let tpRecon = 0;
  let sumRefToRecon = 0;
  let sumReconToRef = 0;
  let maxRefToRecon = 0;
  let maxReconToRef = 0;

  for (let p = 0; p < totalPx; p++) {
    if (edgeRef[p]) {
      refBoundaryPx++;
      const d = edtRecon[p];
      if (d <= boundaryTolerancePx + 1e-9) tpRef++;
      sumRefToRecon += d;
      if (d > maxRefToRecon) maxRefToRecon = d;
    }
    if (edgeRecon[p]) {
      reconBoundaryPx++;
      const d = edtRef[p];
      if (d <= boundaryTolerancePx + 1e-9) tpRecon++;
      sumReconToRef += d;
      if (d > maxReconToRef) maxReconToRef = d;
    }
  }

  let boundaryPrecision = 1;
  let boundaryRecall = 1;
  let boundaryF1 = 1;
  let symmetricChamferPx = 0;
  let hausdorffPx = 0;
  const diag = Math.hypot(width, height);

  if (refBoundaryPx === 0 && reconBoundaryPx === 0) {
    boundaryPrecision = 1;
    boundaryRecall = 1;
    boundaryF1 = 1;
    symmetricChamferPx = 0;
    hausdorffPx = 0;
  } else if (refBoundaryPx === 0 || reconBoundaryPx === 0) {
    boundaryPrecision = 0;
    boundaryRecall = 0;
    boundaryF1 = 0;
    symmetricChamferPx = diag;
    hausdorffPx = diag;
  } else {
    boundaryRecall = tpRef / refBoundaryPx;
    boundaryPrecision = tpRecon / reconBoundaryPx;
    boundaryF1 =
      boundaryPrecision + boundaryRecall > 0
        ? (2 * boundaryPrecision * boundaryRecall) /
          (boundaryPrecision + boundaryRecall)
        : 0;
    symmetricChamferPx =
      0.5 * (sumRefToRecon / refBoundaryPx + sumReconToRef / reconBoundaryPx);
    hausdorffPx = Math.max(maxRefToRecon, maxReconToRef);
  }

  const refTopo = countComponentsAndHoles(refFg, width, height);
  const reconTopo = countComponentsAndHoles(reconFg, width, height);
  const missingHoleLoops = Math.max(0, refTopo.holes - reconTopo.holes);
  const extraHoleLoops = Math.max(0, reconTopo.holes - refTopo.holes);
  const componentCountDelta = reconTopo.components - refTopo.components;

  const r2 = (v: number) => Number(v.toFixed(2));
  const r4 = (v: number) => Number(v.toFixed(4));

  return {
    width,
    height,
    totalPx,
    foregroundMode,
    boundaryTolerancePx,
    foregroundColorDeltaETol,
    refForegroundPx,
    reconForegroundPx,
    foregroundIntersectionPx: tp,
    falsePositivePx: fp,
    falseNegativePx: fn,
    trueNegativePx: tn,
    foregroundUnionPx: union,
    geometryIoU: r4(geometryIoU),
    foregroundPrecision: r4(foregroundPrecision),
    foregroundRecall: r4(foregroundRecall),
    foregroundF1: r4(foregroundF1),
    symmetricMismatchPct: r2(symmetricMismatchPct),
    foregroundCoverage: r4(totalPx > 0 ? refForegroundPx / totalPx : 0),
    reconForegroundCoverage: r4(totalPx > 0 ? reconForegroundPx / totalPx : 0),
    foregroundColorAccuracyPct: r2(foregroundColorAccuracyPct),
    backgroundAccuracyPct: r2(backgroundAccuracyPct),
    meanForegroundRgbError: r2(meanForegroundRgbError),
    meanForegroundDeltaE2000: r2(meanForegroundDeltaE2000),
    maxForegroundDeltaE2000: r2(maxForegroundDeltaE2000),
    meanCoreForegroundDeltaE2000: r2(meanCoreForegroundDeltaE2000),
    overallPixelAccuracyPct: r2(overallPixelAccuracyPct),
    legacyMismatchPct: r2(legacyMismatchPct),
    boundaryPrecision: r4(boundaryPrecision),
    boundaryRecall: r4(boundaryRecall),
    boundaryF1: r4(boundaryF1),
    symmetricChamferPx: r4(symmetricChamferPx),
    hausdorffPx: r4(hausdorffPx),
    refBoundaryPx,
    reconBoundaryPx,
    refComponentCount: refTopo.components,
    reconComponentCount: reconTopo.components,
    componentCountDelta,
    refHoleCount: refTopo.holes,
    reconHoleCount: reconTopo.holes,
    missingHoleLoops,
    extraHoleLoops,
  };
}

/**
 * Compares original raster against software-rasterized vector reconstruction.
 * Preserves legacy fields (`iou`, `meanColorError`, `colorMatchPct`) while exposing
 * separated symmetric geometry, un-diluted foreground CIEDE2000 color accuracy,
 * Euclidean EDT boundary metrics (Precision, Recall, F1, Chamfer, Hausdorff), and
 * vector + raster topology validation.
 */
export function evaluateReconstructionAccuracy(
  original: Uint8ClampedArray,
  result: VectorizeResult,
  options: EvaluationOptions = {}
): ReconstructionMetrics {
  const { width, height } = result.stats;
  const curveDeviation = options.curveSampleDeviationPx ?? DEFAULT_CURVE_DEVIATION_PX;
  const recon = rasterizeVectorResult(result, curveDeviation);
  const comparison = evaluateRasterComparison(original, recon, width, height, options);

  // Legacy coupled metrics retained strictly for backward compatibility with older tests
  let legacyColorErrSum = 0;
  let legacyColorMatches = 0;
  let legacyInter = 0;
  let legacyUnion = 0;
  const totalPx = width * height;
  for (let i = 0; i < totalPx * 4; i += 4) {
    const a1 = original[i + 3] >= 40;
    const a2 = recon[i + 3] >= 40;
    const dr = Math.abs(original[i] - recon[i]);
    const dg = Math.abs(original[i + 1] - recon[i + 1]);
    const db = Math.abs(original[i + 2] - recon[i + 2]);
    const da = Math.abs(original[i + 3] - recon[i + 3]);
    const err = (dr + dg + db) / 3;
    if (a1 || a2) {
      legacyUnion++;
      if (a1 && a2 && err <= 28 && da <= 60) legacyInter++;
    }
    legacyColorErrSum += err;
    if (err <= 18 && da <= 40) legacyColorMatches++;
  }

  const topologyDiagnostics = validateVectorTopology(
    result,
    comparison.missingHoleLoops,
    comparison.extraHoleLoops,
    comparison.componentCountDelta,
    curveDeviation
  );

  let anchorPoints = 0;
  for (const e of result.edges) {
    anchorPoints += Math.max(0, e.segments.length);
  }

  return {
    ...comparison,
    iou: legacyUnion > 0 ? Number((legacyInter / legacyUnion).toFixed(4)) : 1,
    meanColorError: Number((legacyColorErrSum / totalPx).toFixed(2)),
    colorMatchPct: Number(((legacyColorMatches / totalPx) * 100).toFixed(2)),
    topologyValid: topologyDiagnostics.vectorTopologyValid,
    strictTopologyValid: topologyDiagnostics.strictTopologyValid,
    topologyDiagnostics,
    sharedEdges: result.topologyReport ? result.topologyReport.sharedEdgeCount : 0,
    holeLoops: result.stats.holeLoops,
    anchorPoints,
    primitiveCount: result.stats.parameterizedCount,
    processingTimeMs: result.stats.processingTimeMs,
  };
}
