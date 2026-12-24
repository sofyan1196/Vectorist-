import { hexToRgba } from './quantize';
import {
  CurveSegment,
  PlanarEdge,
  PlanarLoop,
  Point2D,
  VectorizeResult,
} from './types';

export interface ReconstructionMetrics {
  iou: number; // 0..1 foreground/region match
  boundaryF1: number; // 0..1 edge alignment within 1.5px tolerance
  meanColorError: number; // 0..255 mean absolute RGB difference
  colorMatchPct: number; // 0..100 pixels with RGB error <= 18
  topologyValid: boolean;
  sharedEdges: number;
  holeLoops: number;
  anchorPoints: number;
  primitiveCount: number;
  processingTimeMs: number;
}

function sampleSegmentPoints(seg: CurveSegment): Point2D[] {
  if (seg.type === 'line') return [seg.p1];
  const pts: Point2D[] = [];
  if (seg.type === 'quadratic') {
    for (let k = 1; k <= 6; k++) {
      const t = k / 6;
      const mt = 1 - t;
      pts.push({
        x: mt * mt * seg.p0.x + 2 * mt * t * seg.p1.x + t * t * seg.p2.x,
        y: mt * mt * seg.p0.y + 2 * mt * t * seg.p1.y + t * t * seg.p2.y,
      });
    }
    return pts;
  }
  if (seg.type === 'cubic') {
    for (let k = 1; k <= 8; k++) {
      const t = k / 8;
      const mt = 1 - t;
      pts.push({
        x:
          mt * mt * mt * seg.p0.x +
          3 * mt * mt * t * seg.p1.x +
          3 * mt * t * t * seg.p2.x +
          t * t * t * seg.p3.x,
        y:
          mt * mt * mt * seg.p0.y +
          3 * mt * mt * t * seg.p1.y +
          3 * mt * t * t * seg.p2.y +
          t * t * t * seg.p3.y,
      });
    }
    return pts;
  }
  if (seg.type === 'circular_arc') {
    const a0 = Math.atan2(seg.p0.y - seg.cy, seg.p0.x - seg.cx);
    const a1 = Math.atan2(seg.p1.y - seg.cy, seg.p1.x - seg.cx);
    let delta = a1 - a0;
    if (seg.sweep === 1 && delta < 0) delta += Math.PI * 2;
    if (seg.sweep === 0 && delta > 0) delta -= Math.PI * 2;
    if (seg.largeArc === 1 && Math.abs(delta) < Math.PI) {
      delta += seg.sweep === 1 ? Math.PI * 2 : -Math.PI * 2;
    }
    const steps = Math.max(4, Math.ceil(Math.abs(delta) / 0.22));
    for (let k = 1; k <= steps; k++) {
      const ang = a0 + (delta * k) / steps;
      pts.push({ x: seg.cx + seg.r * Math.cos(ang), y: seg.cy + seg.r * Math.sin(ang) });
    }
    return pts;
  }
  // elliptical_arc fallback sampling
  for (let k = 1; k <= 6; k++) {
    const t = k / 6;
    pts.push({
      x: seg.p0.x + (seg.p1.x - seg.p0.x) * t,
      y: seg.p0.y + (seg.p1.y - seg.p0.y) * t,
    });
  }
  return pts;
}

function loopToPolygon(loop: PlanarLoop, edgeById: Map<number, PlanarEdge>): Point2D[] {
  const poly: Point2D[] = [];
  for (const ref of loop.edgeRefs) {
    const edge = edgeById.get(ref.edgeId);
    if (!edge) continue;
    if (edge.segments.length === 0) {
      const raw = ref.reversed ? [...edge.simplifiedPoints].reverse() : edge.simplifiedPoints;
      poly.push(...raw);
      continue;
    }
    const segs = ref.reversed
      ? [...edge.segments].reverse().map((s): CurveSegment => {
          if (s.type === 'line') return { type: 'line', p0: s.p1, p1: s.p0 };
          if (s.type === 'quadratic')
            return { type: 'quadratic', p0: s.p2, p1: s.p1, p2: s.p0 };
          if (s.type === 'cubic')
            return { type: 'cubic', p0: s.p3, p1: s.p2, p2: s.p1, p3: s.p0 };
          return { ...s, p0: s.p1, p1: s.p0, sweep: s.sweep === 1 ? 0 : 1 };
        })
      : edge.segments;
    for (const seg of segs) {
      if (poly.length === 0) poly.push(seg.p0);
      poly.push(...sampleSegmentPoints(seg));
    }
  }
  return poly;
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
  const alphaNorm = a / 255;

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
        const i = (y * width + x) * 4;
        if (alphaNorm >= 0.995) {
          buf[i] = r;
          buf[i + 1] = g;
          buf[i + 2] = b;
          buf[i + 3] = 255;
        } else {
          const dstA = buf[i + 3] / 255;
          const outA = alphaNorm + dstA * (1 - alphaNorm);
          if (outA <= 0) continue;
          buf[i] = Math.round((r * alphaNorm + buf[i] * dstA * (1 - alphaNorm)) / outA);
          buf[i + 1] = Math.round((g * alphaNorm + buf[i + 1] * dstA * (1 - alphaNorm)) / outA);
          buf[i + 2] = Math.round((b * alphaNorm + buf[i + 2] * dstA * (1 - alphaNorm)) / outA);
          buf[i + 3] = Math.round(outA * 255);
        }
      }
    }
  }
}

/**
 * Software-rasterizes reconstructed VectorizeResult shapes back to RGBA pixels
 * using even-odd scanline fill (pure TypeScript — runs in Node.js benchmarks).
 */
export function rasterizeVectorResult(
  result: VectorizeResult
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
      if (p.kind === 'circle') {
        const minY = Math.max(0, Math.floor(p.cy - p.ry - 1));
        const maxY = Math.min(height - 1, Math.ceil(p.cy + p.ry + 1));
        const minX = Math.max(0, Math.floor(p.cx - p.rx - 1));
        const maxX = Math.min(width - 1, Math.ceil(p.cx + p.rx + 1));
        const rSq = p.rx * p.rx;
        for (let y = minY; y <= maxY; y++) {
          for (let x = minX; x <= maxX; x++) {
            const dx = x + 0.5 - p.cx;
            const dy = y + 0.5 - p.cy;
            if (dx * dx + dy * dy <= rSq) {
              const i = (y * width + x) * 4;
              const aN = col.a / 255;
              const dstA = buf[i + 3] / 255;
              const outA = aN + dstA * (1 - aN);
              buf[i] = Math.round((col.r * aN + buf[i] * dstA * (1 - aN)) / outA);
              buf[i + 1] = Math.round((col.g * aN + buf[i + 1] * dstA * (1 - aN)) / outA);
              buf[i + 2] = Math.round((col.b * aN + buf[i + 2] * dstA * (1 - aN)) / outA);
              buf[i + 3] = Math.round(outA * 255);
            }
          }
        }
        continue;
      }
    }

    const polys: Point2D[][] = [loopToPolygon(sh.outerLoop, edgeById)];
    for (const h of sh.holeLoops) {
      polys.push(loopToPolygon(h, edgeById));
    }
    fillPolygonsEvenOdd(buf, width, height, polys, col.r, col.g, col.b, col.a);
  }

  return buf;
}

function buildEdgeMask(buf: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const mask = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      const ir = i + 4;
      const id = i + w * 4;
      const dr =
        Math.abs(buf[i] - buf[ir]) +
        Math.abs(buf[i + 1] - buf[ir + 1]) +
        Math.abs(buf[i + 2] - buf[ir + 2]) +
        Math.abs(buf[i + 3] - buf[ir + 3]);
      const dd =
        Math.abs(buf[i] - buf[id]) +
        Math.abs(buf[i + 1] - buf[id + 1]) +
        Math.abs(buf[i + 2] - buf[id + 2]) +
        Math.abs(buf[i + 3] - buf[id + 3]);
      if (dr >= 36 || dd >= 36) mask[y * w + x] = 1;
    }
  }
  return mask;
}

/**
 * Compares original raster against software-rasterized vector reconstruction.
 * Reports measured IoU, Boundary F1 (1px dilation), RGB color error, and topology stats.
 */
export function evaluateReconstructionAccuracy(
  original: Uint8ClampedArray,
  result: VectorizeResult
): ReconstructionMetrics {
  const { width, height } = result.stats;
  const recon = rasterizeVectorResult(result);

  let colorErrSum = 0;
  let colorMatches = 0;
  let inter = 0;
  let union = 0;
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
      union++;
      if (a1 && a2 && err <= 28 && da <= 60) {
        inter++;
      }
    }
    colorErrSum += err;
    if (err <= 18 && da <= 40) colorMatches++;
  }

  const edgeOrig = buildEdgeMask(original, width, height);
  const edgeRecon = buildEdgeMask(recon, width, height);
  const hasNear = (mask: Uint8Array, x: number, y: number): boolean => {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx >= 0 && nx < width && ny >= 0 && ny < height && mask[ny * width + nx]) {
          return true;
        }
      }
    }
    return false;
  };

  let tpOrig = 0,
    totOrig = 0,
    tpRecon = 0,
    totRecon = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const idx = y * width + x;
      if (edgeOrig[idx]) {
        totOrig++;
        if (hasNear(edgeRecon, x, y)) tpOrig++;
      }
      if (edgeRecon[idx]) {
        totRecon++;
        if (hasNear(edgeOrig, x, y)) tpRecon++;
      }
    }
  }
  const rec = totOrig > 0 ? tpOrig / totOrig : 1;
  const prec = totRecon > 0 ? tpRecon / totRecon : 1;
  const boundaryF1 = prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;

  let anchorPoints = 0;
  for (const e of result.edges) {
    anchorPoints += Math.max(0, e.segments.length);
  }

  return {
    iou: union > 0 ? Number((inter / union).toFixed(4)) : 1,
    boundaryF1: Number(boundaryF1.toFixed(4)),
    meanColorError: Number((colorErrSum / totalPx).toFixed(2)),
    colorMatchPct: Number(((colorMatches / totalPx) * 100).toFixed(2)),
    topologyValid: result.topologyReport ? result.topologyReport.isValid : false,
    sharedEdges: result.topologyReport ? result.topologyReport.sharedEdgeCount : 0,
    holeLoops: result.stats.holeLoops,
    anchorPoints,
    primitiveCount: result.stats.parameterizedCount,
    processingTimeMs: result.stats.processingTimeMs,
  };
}
