import { CurveSegment, PlanarEdge, PlanarLoop, Point2D } from './types';

export interface EllipticalArcSampleResult {
  points: Point2D[];
  valid: boolean;
  degenerateLine: boolean;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  theta1: number;
  dTheta: number;
}

export interface BoundingBox2D {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export const DEFAULT_CURVE_SAMPLE_DEVIATION_PX = 0.15;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function pointToLineDist(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
}

function vectorAngle(ux: number, uy: number, vx: number, vy: number): number {
  const dot = ux * vx + uy * vy;
  const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  const ratio = len > 1e-12 ? clamp(dot / len, -1, 1) : 1;
  const sign = ux * vy - uy * vx < 0 ? -1 : 1;
  return sign * Math.acos(ratio);
}

/**
 * Reverses traversal direction of any CurveSegment while preserving exact arc sweep geometry.
 */
export function reverseCurveSegment(seg: CurveSegment): CurveSegment {
  switch (seg.type) {
    case 'line':
      return { type: 'line', p0: seg.p1, p1: seg.p0 };
    case 'quadratic':
      return { type: 'quadratic', p0: seg.p2, p1: seg.p1, p2: seg.p0 };
    case 'cubic':
      return { type: 'cubic', p0: seg.p3, p1: seg.p2, p2: seg.p1, p3: seg.p0 };
    case 'circular_arc':
      return { ...seg, p0: seg.p1, p1: seg.p0, sweep: seg.sweep === 1 ? 0 : 1 };
    case 'elliptical_arc':
      return { ...seg, p0: seg.p1, p1: seg.p0, sweep: seg.sweep === 1 ? 0 : 1 };
  }
}

/**
 * Returns the terminal point of any CurveSegment.
 */
export function segmentEndPoint(seg: CurveSegment): Point2D {
  if (seg.type === 'cubic') return seg.p3;
  if (seg.type === 'quadratic') return seg.p2;
  return seg.p1;
}

function subdivideQuadratic(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  tol: number,
  out: Point2D[],
  maxDepth: number,
  depth = 0
): void {
  if (depth >= maxDepth || pointToLineDist(p1, p0, p2) <= tol) {
    out.push(p2);
    return;
  }
  const p01 = { x: (p0.x + p1.x) * 0.5, y: (p0.y + p1.y) * 0.5 };
  const p12 = { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };
  const p012 = { x: (p01.x + p12.x) * 0.5, y: (p01.y + p12.y) * 0.5 };
  subdivideQuadratic(p0, p01, p012, tol, out, maxDepth, depth + 1);
  subdivideQuadratic(p012, p12, p2, tol, out, maxDepth, depth + 1);
}

function subdivideCubic(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  tol: number,
  out: Point2D[],
  maxDepth: number,
  depth = 0
): void {
  const d = Math.max(pointToLineDist(p1, p0, p3), pointToLineDist(p2, p0, p3));
  if (depth >= maxDepth || d <= tol) {
    out.push(p3);
    return;
  }
  const p01 = { x: (p0.x + p1.x) * 0.5, y: (p0.y + p1.y) * 0.5 };
  const p12 = { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };
  const p23 = { x: (p2.x + p3.x) * 0.5, y: (p2.y + p3.y) * 0.5 };
  const p012 = { x: (p01.x + p12.x) * 0.5, y: (p01.y + p12.y) * 0.5 };
  const p123 = { x: (p12.x + p23.x) * 0.5, y: (p12.y + p23.y) * 0.5 };
  const p0123 = { x: (p012.x + p123.x) * 0.5, y: (p012.y + p123.y) * 0.5 };
  subdivideCubic(p0, p01, p012, p0123, tol, out, maxDepth, depth + 1);
  subdivideCubic(p0123, p123, p23, p3, tol, out, maxDepth, depth + 1);
}

/**
 * Parametrically samples an SVG elliptical arc (W3C SVG 1.1 Appendix F.6.5 / F.6.6)
 * using adaptive chordal-sagitta step sizing bounded by `maxDeviationPx`.
 * Returns points EXCLUDING `seg.p0` and INCLUDING `seg.p1` (matching polyline chaining).
 */
export function sampleEllipticalArc(
  seg: Extract<CurveSegment, { type: 'elliptical_arc' }>,
  maxDeviationPx = DEFAULT_CURVE_SAMPLE_DEVIATION_PX
): EllipticalArcSampleResult {
  const { p0, p1, largeArc, sweep } = seg;
  if (
    !Number.isFinite(p0.x) ||
    !Number.isFinite(p0.y) ||
    !Number.isFinite(p1.x) ||
    !Number.isFinite(p1.y) ||
    !Number.isFinite(seg.rx) ||
    !Number.isFinite(seg.ry) ||
    !Number.isFinite(seg.xAxisRotation)
  ) {
    return {
      points: [],
      valid: false,
      degenerateLine: false,
      cx: NaN,
      cy: NaN,
      rx: seg.rx,
      ry: seg.ry,
      theta1: 0,
      dTheta: 0,
    };
  }

  // Coincident endpoints produce zero-length arc (SVG F.6.2)
  if (Math.hypot(p1.x - p0.x, p1.y - p0.y) < 1e-9) {
    return {
      points: [],
      valid: true,
      degenerateLine: false,
      cx: p0.x,
      cy: p0.y,
      rx: Math.abs(seg.rx),
      ry: Math.abs(seg.ry),
      theta1: 0,
      dTheta: 0,
    };
  }

  let rx = Math.abs(seg.rx);
  let ry = Math.abs(seg.ry);
  // Zero radius is explicitly a straight line segment per SVG F.6.2
  if (rx < 1e-6 || ry < 1e-6) {
    return {
      points: [p1],
      valid: true,
      degenerateLine: true,
      cx: (p0.x + p1.x) * 0.5,
      cy: (p0.y + p1.y) * 0.5,
      rx,
      ry,
      theta1: 0,
      dTheta: 0,
    };
  }

  const phi = (seg.xAxisRotation * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  // Step 1: Compute (x1', y1')
  const dx2 = (p0.x - p1.x) * 0.5;
  const dy2 = (p0.y - p1.y) * 0.5;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  // Ensure radii are large enough (SVG F.6.6.3)
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }

  // Step 2: Compute (cx', cy')
  const rxSq = rx * rx;
  const rySq = ry * ry;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;
  const denom = rxSq * y1pSq + rySq * x1pSq;
  const num = Math.max(0, rxSq * rySq - denom);
  const sign = largeArc === sweep ? -1 : 1;
  const factor = denom > 1e-12 ? sign * Math.sqrt(num / denom) : 0;

  const cxp = factor * ((rx * y1p) / ry);
  const cyp = factor * (-(ry * x1p) / rx);

  // Step 3: Compute (cx, cy) from (cx', cy')
  const cx = cosPhi * cxp - sinPhi * cyp + (p0.x + p1.x) * 0.5;
  const cy = sinPhi * cxp + cosPhi * cyp + (p0.y + p1.y) * 0.5;

  // Step 4: Compute theta1 and dTheta
  const ux = (x1p - cxp) / rx;
  const uy = (y1p - cyp) / ry;
  const vx = (-x1p - cxp) / rx;
  const vy = (-y1p - cyp) / ry;

  const theta1 = vectorAngle(1, 0, ux, uy);
  let dTheta = vectorAngle(ux, uy, vx, vy);
  if (sweep === 0 && dTheta > 0) dTheta -= Math.PI * 2;
  if (sweep === 1 && dTheta < 0) dTheta += Math.PI * 2;

  // Adaptive sagitta-bounded sampling using semi-major axis as conservative upper bound
  const tol = Math.max(0.01, maxDeviationPx);
  const maxR = Math.max(0.5, rx, ry);
  const maxStepAngle = 2 * Math.acos(clamp(1 - Math.min(maxR * 0.5, tol) / maxR, -1, 1));
  const steps = Math.max(
    8,
    Math.min(512, Math.ceil(Math.abs(dTheta) / Math.max(0.02, maxStepAngle)))
  );

  const pts: Point2D[] = [];
  for (let k = 1; k < steps; k++) {
    const th = theta1 + (dTheta * k) / steps;
    const ex = rx * Math.cos(th);
    const ey = ry * Math.sin(th);
    pts.push({
      x: cosPhi * ex - sinPhi * ey + cx,
      y: sinPhi * ex + cosPhi * ey + cy,
    });
  }
  pts.push(p1);

  return {
    points: pts,
    valid: true,
    degenerateLine: false,
    cx,
    cy,
    rx,
    ry,
    theta1,
    dTheta,
  };
}

/**
 * Adaptively samples a circular arc (excluding `seg.p0`, including `seg.p1`).
 */
export function sampleCircularArc(
  seg: Extract<CurveSegment, { type: 'circular_arc' }>,
  maxDeviationPx = DEFAULT_CURVE_SAMPLE_DEVIATION_PX,
  onInvalidArc?: () => void
): Point2D[] {
  if (
    !Number.isFinite(seg.r) ||
    seg.r < 0 ||
    !Number.isFinite(seg.cx) ||
    !Number.isFinite(seg.cy) ||
    !Number.isFinite(seg.p0.x) ||
    !Number.isFinite(seg.p0.y) ||
    !Number.isFinite(seg.p1.x) ||
    !Number.isFinite(seg.p1.y)
  ) {
    onInvalidArc?.();
    return [];
  }
  if (seg.r < 1e-6) return [seg.p1];
  const a0 = Math.atan2(seg.p0.y - seg.cy, seg.p0.x - seg.cx);
  const a1 = Math.atan2(seg.p1.y - seg.cy, seg.p1.x - seg.cx);
  let delta = a1 - a0;
  if (seg.sweep === 1 && delta < 0) delta += Math.PI * 2;
  if (seg.sweep === 0 && delta > 0) delta -= Math.PI * 2;
  if (seg.largeArc === 1 && Math.abs(delta) < Math.PI) {
    delta += seg.sweep === 1 ? Math.PI * 2 : -Math.PI * 2;
  }
  const tol = Math.max(0.01, maxDeviationPx);
  const maxR = Math.max(0.5, seg.r);
  const maxStepAngle = 2 * Math.acos(clamp(1 - Math.min(maxR * 0.5, tol) / maxR, -1, 1));
  const steps = Math.max(
    8,
    Math.min(512, Math.ceil(Math.abs(delta) / Math.max(0.02, maxStepAngle)))
  );
  const pts: Point2D[] = [];
  for (let k = 1; k < steps; k++) {
    const ang = a0 + (delta * k) / steps;
    pts.push({
      x: seg.cx + seg.r * Math.cos(ang),
      y: seg.cy + seg.r * Math.sin(ang),
    });
  }
  pts.push(seg.p1);
  return pts;
}

/**
 * Adaptively samples any CurveSegment into polyline points (excluding `seg.p0`, including end point).
 */
export function sampleSegmentPoints(
  seg: CurveSegment,
  maxDeviationPx = DEFAULT_CURVE_SAMPLE_DEVIATION_PX,
  onInvalidArc?: () => void
): Point2D[] {
  if (seg.type === 'line') return [seg.p1];

  const tol = Math.max(0.01, maxDeviationPx);
  if (seg.type === 'quadratic') {
    const pts: Point2D[] = [];
    subdivideQuadratic(seg.p0, seg.p1, seg.p2, tol, pts, 10);
    return pts;
  }
  if (seg.type === 'cubic') {
    const pts: Point2D[] = [];
    subdivideCubic(seg.p0, seg.p1, seg.p2, seg.p3, tol, pts, 10);
    return pts;
  }
  if (seg.type === 'circular_arc') {
    return sampleCircularArc(seg, tol, onInvalidArc);
  }

  // elliptical_arc — exact W3C SVG endpoint-to-center parametric evaluation
  const sampled = sampleEllipticalArc(seg, tol);
  if (!sampled.valid) {
    onInvalidArc?.();
    return [];
  }
  return sampled.points;
}

/**
 * Adaptively samples a single CurveSegment into a closed-endpoint polyline INCLUDING `seg.p0`.
 */
export function sampleSegmentPolyline(
  seg: CurveSegment,
  maxDeviationPx = DEFAULT_CURVE_SAMPLE_DEVIATION_PX,
  onInvalidArc?: () => void
): Point2D[] {
  const tail = sampleSegmentPoints(seg, maxDeviationPx, onInvalidArc);
  if (tail.length === 0) return [];
  return [seg.p0, ...tail];
}

/**
 * Samples a PlanarLoop into a dense ordered polygon using exact shared curve/arc sampling.
 * Preserves connected multi-segment and reversed-edge orientation without duplicating seams.
 */
export function sampleLoopPolyline(
  loop: PlanarLoop,
  edges: ReadonlyArray<PlanarEdge> | ReadonlyMap<number, PlanarEdge>,
  maxDeviationPx = DEFAULT_CURVE_SAMPLE_DEVIATION_PX,
  onInvalidArc?: () => void
): Point2D[] {
  const getEdge = (edgeId: number): PlanarEdge | undefined =>
    Array.isArray(edges) ? edges[edgeId] : (edges as ReadonlyMap<number, PlanarEdge>).get(edgeId);

  const poly: Point2D[] = [];
  for (const ref of loop.edgeRefs) {
    const edge = getEdge(ref.edgeId);
    if (!edge) continue;
    if (edge.segments.length === 0) {
      const raw = ref.reversed
        ? [...edge.simplifiedPoints].reverse()
        : edge.simplifiedPoints;
      poly.push(...raw);
      continue;
    }
    const segs = ref.reversed
      ? [...edge.segments].reverse().map(reverseCurveSegment)
      : edge.segments;
    for (const seg of segs) {
      if (poly.length === 0) poly.push(seg.p0);
      poly.push(...sampleSegmentPoints(seg, maxDeviationPx, onInvalidArc));
    }
  }
  return poly;
}

/**
 * Computes the axis-aligned bounding box of a sampled point sequence.
 * Returns null if the sequence is empty.
 */
export function computePointsBbox(pts: ReadonlyArray<Point2D>): BoundingBox2D | null {
  if (pts.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}
