import {
  CubicSegment,
  LineOrCubicSegment,
  segmentToLinesAndCubics,
} from './exporters/geometryMath';
import { PlanarGraphData } from './planarGraph';
import {
  CornerEditManualOverride,
  CornerEditSettings,
  CurveSegment,
  PlanarEdge,
  Point2D,
} from './types';

export const CORNER_KAPPA = 0.5523;
const JOINT_TURN_MIN_DEG = 20;
const SHORT_SEG_MAX_LEN_PX = 8;
const SHORT_SEG_MIN_TURN_DEG = 45;
const MAX_SHARP_INTERSECTION_PX = 6;
const MANUAL_MATCH_TOL_PX = 1.5;
const DEFAULT_RADIUS_MAX_PX = 2;
const DEFAULT_RADIUS_ARM_RATIO = 0.4;
const MAX_RADIUS_ARM_RATIO = 0.45;
const ARC_SAMPLES = 24;
// A short curve counts as a corner only if it bends far more tightly than its neighbours.
const NEIGHBOR_CURVATURE_MAX_RATIO = 0.35;
const CANVAS_CORNER_TOL_PX = 0.6;

export interface CanvasSize {
  width: number;
  height: number;
}

export const DEFAULT_CORNER_EDIT: CornerEditSettings = {
  mode: 'auto',
  sharpCount: null,
  radiusMode: 'default',
  relative: 0,
  manual: [],
};

export interface DetectedCorner {
  x: number;
  y: number;
  turnDeg: number;
  score: number;
  autoType: 'sharp' | 'rounded';
  type: 'sharp' | 'rounded';
  manual: boolean;
  radius: number;
}

interface InternalCornerCandidate {
  edgeIndex: number;
  kind: 'joint' | 'short_segment';
  segIndex: number; // currIdx for 'joint', short segment index k for 'short_segment'
  prevIdx: number;
  nextIdx: number; // same as segIndex for 'joint', (k+1)%m for 'short_segment'
  x: number;
  y: number;
  turnDeg: number;
  shortestArm: number;
  score: number;
  autoType: 'sharp' | 'rounded';
  hasValidApex: boolean;
  apex: Point2D | null;
}

interface ResolvedCorner extends InternalCornerCandidate {
  type: 'sharp' | 'rounded';
  manual: boolean;
  manualHasRadius: boolean;
  radius: number;
}

interface TangentIntersection {
  point: Point2D;
  s: number; // distance forward from pA along tA
  u: number; // distance backward from pB along -tB
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function clonePoint(p: Point2D): Point2D {
  return p.isCorner !== undefined ? { x: p.x, y: p.y, isCorner: p.isCorner } : { x: p.x, y: p.y };
}

function cloneSegment(seg: CurveSegment): CurveSegment {
  switch (seg.type) {
    case 'line':
      return { type: 'line', p0: clonePoint(seg.p0), p1: clonePoint(seg.p1) };
    case 'quadratic':
      return {
        type: 'quadratic',
        p0: clonePoint(seg.p0),
        p1: clonePoint(seg.p1),
        p2: clonePoint(seg.p2),
      };
    case 'cubic':
      return {
        type: 'cubic',
        p0: clonePoint(seg.p0),
        p1: clonePoint(seg.p1),
        p2: clonePoint(seg.p2),
        p3: clonePoint(seg.p3),
      };
    case 'circular_arc':
      return {
        ...seg,
        p0: clonePoint(seg.p0),
        p1: clonePoint(seg.p1),
      };
    case 'elliptical_arc':
      return {
        ...seg,
        p0: clonePoint(seg.p0),
        p1: clonePoint(seg.p1),
      };
  }
}

export function isDefaultCornerEdit(
  settings?: Partial<CornerEditSettings> | null
): boolean {
  if (!settings) return true;
  const mode = settings.mode ?? 'auto';
  const sharpCount = settings.sharpCount ?? null;
  const radiusMode = settings.radiusMode ?? 'default';
  const relative = settings.relative ?? 0;
  const manual = settings.manual ?? [];
  return (
    mode === 'auto' &&
    sharpCount === null &&
    (radiusMode === 'default' || relative === 0) &&
    manual.length === 0
  );
}

function normalizeSettings(
  settings?: Partial<CornerEditSettings> | null
): CornerEditSettings {
  if (!settings) return DEFAULT_CORNER_EDIT;
  return {
    mode: settings.mode ?? 'auto',
    sharpCount:
      settings.sharpCount !== undefined &&
      settings.sharpCount !== null &&
      Number.isFinite(settings.sharpCount)
        ? Math.max(0, Math.round(settings.sharpCount))
        : null,
    radiusMode: settings.radiusMode ?? 'default',
    relative: clamp(
      Number.isFinite(settings.relative as number)
        ? (settings.relative as number)
        : 0,
      -100,
      100
    ),
    manual: Array.isArray(settings.manual) ? settings.manual : [],
  };
}

function getSegmentEnd(seg: CurveSegment): Point2D {
  switch (seg.type) {
    case 'line':
    case 'circular_arc':
    case 'elliptical_arc':
      return seg.p1;
    case 'quadratic':
      return seg.p2;
    case 'cubic':
      return seg.p3;
  }
}

function getLineOrCubicEnd(seg: LineOrCubicSegment): Point2D {
  return seg.type === 'cubic' && seg.p3 ? seg.p3 : seg.p1;
}

function cubicPointAt(c: CubicSegment, t: number): Point2D {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  const a = mt2 * mt;
  const b = 3 * mt2 * t;
  const d = 3 * mt * t2;
  const e = t2 * t;
  return {
    x: a * c.p0.x + b * c.p1.x + d * c.p2.x + e * c.p3.x,
    y: a * c.p0.y + b * c.p1.y + d * c.p2.y + e * c.p3.y,
  };
}

function splitCubicDeCasteljau(
  c: CubicSegment,
  tIn: number
): [CubicSegment, CubicSegment] {
  const t = clamp(tIn, 0, 1);
  const lerp = (a: Point2D, b: Point2D): Point2D => ({
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
  });
  const p01 = lerp(c.p0, c.p1);
  const p12 = lerp(c.p1, c.p2);
  const p23 = lerp(c.p2, c.p3);
  const p012 = lerp(p01, p12);
  const p123 = lerp(p12, p23);
  const p0123 = lerp(p012, p123);
  return [
    {
      type: 'cubic',
      p0: clonePoint(c.p0),
      p1: p01,
      p2: p012,
      p3: p0123,
    },
    {
      type: 'cubic',
      p0: clonePoint(p0123),
      p1: p123,
      p2: p23,
      p3: clonePoint(c.p3),
    },
  ];
}

function cubicArcLength(c: CubicSegment, steps = ARC_SAMPLES): number {
  let len = 0;
  let prev = c.p0;
  for (let i = 1; i <= steps; i++) {
    const pt = cubicPointAt(c, i / steps);
    len += Math.hypot(pt.x - prev.x, pt.y - prev.y);
    prev = pt;
  }
  return len;
}

function lineOrCubicLength(seg: LineOrCubicSegment): number {
  if (seg.type === 'line') {
    return Math.hypot(seg.p1.x - seg.p0.x, seg.p1.y - seg.p0.y);
  }
  if (!seg.p2 || !seg.p3) {
    return Math.hypot(seg.p1.x - seg.p0.x, seg.p1.y - seg.p0.y);
  }
  return cubicArcLength({
    type: 'cubic',
    p0: seg.p0,
    p1: seg.p1,
    p2: seg.p2,
    p3: seg.p3,
  });
}

function segmentArcLength(seg: CurveSegment): number {
  if (seg.type === 'line') {
    return Math.hypot(seg.p1.x - seg.p0.x, seg.p1.y - seg.p0.y);
  }
  if (seg.type === 'cubic') {
    return cubicArcLength(seg);
  }
  const parts = segmentToLinesAndCubics(seg);
  let total = 0;
  for (const part of parts) {
    total += lineOrCubicLength(part);
  }
  return total;
}

function cubicPrefixLength(c: CubicSegment, t: number): number {
  const [left] = splitCubicDeCasteljau(c, t);
  return cubicArcLength(left, 16);
}

function findCubicParamForArcLength(c: CubicSegment, targetDist: number): number {
  const steps = 32;
  const cumLen = new Float64Array(steps + 1);
  let prev = c.p0;
  for (let i = 1; i <= steps; i++) {
    const pt = cubicPointAt(c, i / steps);
    cumLen[i] = cumLen[i - 1] + Math.hypot(pt.x - prev.x, pt.y - prev.y);
    prev = pt;
  }
  const total = cumLen[steps];
  if (total <= 1e-9 || targetDist <= 0) return 0;
  if (targetDist >= total) return 1;

  let lo = 0;
  let hi = 1;
  for (let i = 1; i <= steps; i++) {
    if (cumLen[i] >= targetDist) {
      lo = (i - 1) / steps;
      hi = i / steps;
      break;
    }
  }

  for (let iter = 0; iter < 8; iter++) {
    const mid = (lo + hi) * 0.5;
    const midLen = cubicPrefixLength(c, mid);
    if (midLen < targetDist) {
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) * 0.5;
}

function normalizeVec(dx: number, dy: number): Point2D {
  const len = Math.hypot(dx, dy);
  return len > 1e-9 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
}

function cubicStartTangent(c: CubicSegment): Point2D {
  const d1 = Math.hypot(c.p1.x - c.p0.x, c.p1.y - c.p0.y);
  if (d1 > 1e-6) return normalizeVec(c.p1.x - c.p0.x, c.p1.y - c.p0.y);
  const d2 = Math.hypot(c.p2.x - c.p0.x, c.p2.y - c.p0.y);
  if (d2 > 1e-6) return normalizeVec(c.p2.x - c.p0.x, c.p2.y - c.p0.y);
  return normalizeVec(c.p3.x - c.p0.x, c.p3.y - c.p0.y);
}

function cubicEndTangent(c: CubicSegment): Point2D {
  const d1 = Math.hypot(c.p3.x - c.p2.x, c.p3.y - c.p2.y);
  if (d1 > 1e-6) return normalizeVec(c.p3.x - c.p2.x, c.p3.y - c.p2.y);
  const d2 = Math.hypot(c.p3.x - c.p1.x, c.p3.y - c.p1.y);
  if (d2 > 1e-6) return normalizeVec(c.p3.x - c.p1.x, c.p3.y - c.p1.y);
  return normalizeVec(c.p3.x - c.p0.x, c.p3.y - c.p0.y);
}

function unitTangentOut(seg: CurveSegment): Point2D {
  if (seg.type === 'line') {
    return normalizeVec(seg.p1.x - seg.p0.x, seg.p1.y - seg.p0.y);
  }
  if (seg.type === 'cubic') {
    return cubicStartTangent(seg);
  }
  const parts = segmentToLinesAndCubics(seg);
  const first = parts[0];
  if (!first) return { x: 1, y: 0 };
  if (first.type === 'cubic' && first.p2 && first.p3) {
    return cubicStartTangent({
      type: 'cubic',
      p0: first.p0,
      p1: first.p1,
      p2: first.p2,
      p3: first.p3,
    });
  }
  return normalizeVec(first.p1.x - first.p0.x, first.p1.y - first.p0.y);
}

function unitTangentIn(seg: CurveSegment): Point2D {
  if (seg.type === 'line') {
    return normalizeVec(seg.p1.x - seg.p0.x, seg.p1.y - seg.p0.y);
  }
  if (seg.type === 'cubic') {
    return cubicEndTangent(seg);
  }
  const parts = segmentToLinesAndCubics(seg);
  const last = parts[parts.length - 1];
  if (!last) return { x: 1, y: 0 };
  if (last.type === 'cubic' && last.p2 && last.p3) {
    return cubicEndTangent({
      type: 'cubic',
      p0: last.p0,
      p1: last.p1,
      p2: last.p2,
      p3: last.p3,
    });
  }
  return normalizeVec(last.p1.x - last.p0.x, last.p1.y - last.p0.y);
}

function angleBetweenDeg(u: Point2D, v: Point2D): number {
  const dot = clamp(u.x * v.x + u.y * v.y, -1, 1);
  return (Math.acos(dot) * 180) / Math.PI;
}

function intersectTangentLines(
  pA: Point2D,
  tA: Point2D,
  pB: Point2D,
  tB: Point2D
): TangentIntersection | null {
  const det = tA.x * tB.y - tA.y * tB.x;
  if (Math.abs(det) < 1e-6) return null;
  const dx = pB.x - pA.x;
  const dy = pB.y - pA.y;
  const s = (dx * tB.y - dy * tB.x) / det;
  const u = (tA.x * dy - tA.y * dx) / det;
  return {
    point: {
      x: pA.x + s * tA.x,
      y: pA.y + s * tA.y,
    },
    s,
    u,
  };
}

function getValidSharpApex(
  pA: Point2D,
  tA: Point2D,
  pB: Point2D,
  tB: Point2D,
  maxDist = MAX_SHARP_INTERSECTION_PX
): Point2D | null {
  const hit = intersectTangentLines(pA, tA, pB, tB);
  if (!hit) return null;
  if (hit.s < -1e-4 || hit.u < -1e-4) return null;
  const dA = Math.hypot(hit.point.x - pA.x, hit.point.y - pA.y);
  const dB = Math.hypot(hit.point.x - pB.x, hit.point.y - pB.y);
  if (dA > maxDist || dB > maxDist) return null;
  return hit.point;
}

function segmentMidpoint(seg: CurveSegment): Point2D {
  const parts = segmentToLinesAndCubics(seg);
  if (parts.length === 0) return clonePoint(seg.p0);
  const lengths = parts.map(lineOrCubicLength);
  const half = lengths.reduce((sum, l) => sum + l, 0) * 0.5;
  let acc = 0;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const len = lengths[i];
    if (acc + len >= half || i === parts.length - 1) {
      const rem = len > 1e-9 ? clamp(half - acc, 0, len) : 0;
      if (part.type === 'cubic' && part.p2 && part.p3) {
        const c: CubicSegment = {
          type: 'cubic',
          p0: part.p0,
          p1: part.p1,
          p2: part.p2,
          p3: part.p3,
        };
        const t = findCubicParamForArcLength(c, rem);
        return cubicPointAt(c, t);
      }
      const frac = len > 1e-9 ? rem / len : 0.5;
      return {
        x: part.p0.x + (part.p1.x - part.p0.x) * frac,
        y: part.p0.y + (part.p1.y - part.p0.y) * frac,
      };
    }
    acc += len;
  }
  return clonePoint(seg.p0);
}

function trimFromStart(
  parts: LineOrCubicSegment[],
  dist: number
): LineOrCubicSegment[] {
  if (dist <= 1e-9 || parts.length === 0) return parts;
  let remaining = dist;
  const out: LineOrCubicSegment[] = [];

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (remaining <= 1e-9) {
      out.push(part);
      continue;
    }
    const len = lineOrCubicLength(part);
    if (remaining >= len - 1e-9 && i < parts.length - 1) {
      remaining -= len;
      continue;
    }
    const cut = clamp(remaining, 0, Math.max(0, len - 1e-6));
    remaining = 0;
    if (part.type === 'cubic' && part.p2 && part.p3) {
      const c: CubicSegment = {
        type: 'cubic',
        p0: part.p0,
        p1: part.p1,
        p2: part.p2,
        p3: part.p3,
      };
      const t = findCubicParamForArcLength(c, cut);
      const [, right] = splitCubicDeCasteljau(c, t);
      out.push(right);
    } else {
      const frac = len > 1e-9 ? cut / len : 0;
      out.push({
        type: 'line',
        p0: {
          x: part.p0.x + (part.p1.x - part.p0.x) * frac,
          y: part.p0.y + (part.p1.y - part.p0.y) * frac,
        },
        p1: clonePoint(part.p1),
      });
    }
  }
  return out;
}

function trimFromEnd(
  parts: LineOrCubicSegment[],
  dist: number
): LineOrCubicSegment[] {
  if (dist <= 1e-9 || parts.length === 0) return parts;
  let remaining = dist;
  const revOut: LineOrCubicSegment[] = [];

  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i];
    if (remaining <= 1e-9) {
      revOut.push(part);
      continue;
    }
    const len = lineOrCubicLength(part);
    if (remaining >= len - 1e-9 && i > 0) {
      remaining -= len;
      continue;
    }
    const keepLen = clamp(len - remaining, 1e-6, len);
    remaining = 0;
    if (part.type === 'cubic' && part.p2 && part.p3) {
      const c: CubicSegment = {
        type: 'cubic',
        p0: part.p0,
        p1: part.p1,
        p2: part.p2,
        p3: part.p3,
      };
      const t = findCubicParamForArcLength(c, keepLen);
      const [left] = splitCubicDeCasteljau(c, t);
      revOut.push(left);
    } else {
      const frac = len > 1e-9 ? keepLen / len : 1;
      revOut.push({
        type: 'line',
        p0: clonePoint(part.p0),
        p1: {
          x: part.p0.x + (part.p1.x - part.p0.x) * frac,
          y: part.p0.y + (part.p1.y - part.p0.y) * frac,
        },
      });
    }
  }
  return revOut.reverse();
}

function toCurveSegments(parts: LineOrCubicSegment[]): CurveSegment[] {
  return parts.map((p): CurveSegment => {
    if (p.type === 'cubic' && p.p2 && p.p3) {
      return {
        type: 'cubic',
        p0: clonePoint(p.p0),
        p1: clonePoint(p.p1),
        p2: clonePoint(p.p2),
        p3: clonePoint(p.p3),
      };
    }
    return {
      type: 'line',
      p0: clonePoint(p.p0),
      p1: clonePoint(p.p1),
    };
  });
}

function buildFilletCubic(
  pEnter: Point2D,
  tEnter: Point2D,
  pExit: Point2D,
  tExit: Point2D,
  fallbackApex: Point2D,
  d: number
): CurveSegment {
  const hit = intersectTangentLines(pEnter, tEnter, pExit, tExit);
  const maxReach = Math.max(4, d * 4);
  const apex =
    hit &&
    hit.s >= -1e-3 &&
    hit.u >= -1e-3 &&
    Math.hypot(hit.point.x - pEnter.x, hit.point.y - pEnter.y) <= maxReach &&
    Math.hypot(hit.point.x - pExit.x, hit.point.y - pExit.y) <= maxReach
      ? hit.point
      : fallbackApex;

  return {
    type: 'cubic',
    p0: clonePoint(pEnter),
    p1: {
      x: pEnter.x + (apex.x - pEnter.x) * CORNER_KAPPA,
      y: pEnter.y + (apex.y - pEnter.y) * CORNER_KAPPA,
    },
    p2: {
      x: pExit.x + (apex.x - pExit.x) * CORNER_KAPPA,
      y: pExit.y + (apex.y - pExit.y) * CORNER_KAPPA,
    },
    p3: clonePoint(pExit),
  };
}

function detectEdgeCorners(
  edge: PlanarEdge,
  edgeIndex: number
): {
  candidates: InternalCornerCandidate[];
  segLengths: number[];
  tOuts: Point2D[];
  tIns: Point2D[];
} {
  const segs = edge.segments;
  const m = segs.length;
  const segLengths = segs.map(segmentArcLength);
  const tOuts = segs.map(unitTangentOut);
  const tIns = segs.map(unitTangentIn);
  const candidates: InternalCornerCandidate[] = [];

  if (m < 2) {
    return { candidates, segLengths, tOuts, tIns };
  }

  const consumedSegs = new Set<number>();

  // Rule (b): short curved segment (<= 8 px) turning >= 45 deg -> auto 'rounded'.
  // Requires m >= 3 so prev and next arms are distinct; on open edges, strictly interior
  // so endpoints/junctions are never counted or moved.
  if (m >= 3) {
    const startK = edge.isClosedLoop ? 0 : 1;
    const endK = edge.isClosedLoop ? m - 1 : m - 2;
    for (let k = startK; k <= endK; k++) {
      const seg = segs[k];
      if (seg.type === 'line') continue;
      if (segLengths[k] > SHORT_SEG_MAX_LEN_PX) continue;
      const turnDeg = angleBetweenDeg(tOuts[k], tIns[k]);
      if (turnDeg < SHORT_SEG_MIN_TURN_DEG) continue;

      const prevIdx = (k - 1 + m) % m;
      const nextIdx = (k + 1) % m;
      const curvature = turnDeg / Math.max(segLengths[k], 1e-6);
      const neighborCurvature = Math.max(
        angleBetweenDeg(tOuts[prevIdx], tIns[prevIdx]) / Math.max(segLengths[prevIdx], 1e-6),
        angleBetweenDeg(tOuts[nextIdx], tIns[nextIdx]) / Math.max(segLengths[nextIdx], 1e-6)
      );
      if (neighborCurvature > curvature * NEIGHBOR_CURVATURE_MAX_RATIO) continue;

      const pEnd = getSegmentEnd(seg);
      const apex = getValidSharpApex(
        seg.p0,
        tOuts[k],
        pEnd,
        tIns[k],
        MAX_SHARP_INTERSECTION_PX
      );
      if (!apex) continue; // cannot be toggled, so do not offer it
      const pos = apex;
      const shortestArm = Math.min(segLengths[prevIdx], segLengths[nextIdx]);
      const score = turnDeg * Math.min(shortestArm, 10);

      consumedSegs.add(k);
      candidates.push({
        edgeIndex,
        kind: 'short_segment',
        segIndex: k,
        prevIdx,
        nextIdx,
        x: pos.x,
        y: pos.y,
        turnDeg,
        shortestArm,
        score,
        autoType: 'rounded',
        hasValidApex: apex !== null,
        apex,
      });
    }
  }

  // Rule (a): internal joint between two consecutive segments in the same edge
  // (including loop-closing joint on closed loops) with turn >= 20 deg -> auto 'sharp'.
  const startI = edge.isClosedLoop ? 0 : 1;
  for (let i = startI; i < m; i++) {
    const prevIdx = (i - 1 + m) % m;
    if (consumedSegs.has(prevIdx) || consumedSegs.has(i)) continue;
    const turnDeg = angleBetweenDeg(tIns[prevIdx], tOuts[i]);
    if (turnDeg < JOINT_TURN_MIN_DEG) continue;

    const pt = segs[i].p0;
    const shortestArm = Math.min(segLengths[prevIdx], segLengths[i]);
    const score = turnDeg * Math.min(shortestArm, 10);

    candidates.push({
      edgeIndex,
      kind: 'joint',
      segIndex: i,
      prevIdx,
      nextIdx: i,
      x: pt.x,
      y: pt.y,
      turnDeg,
      shortestArm,
      score,
      autoType: 'sharp',
      hasValidApex: true,
      apex: { x: pt.x, y: pt.y },
    });
  }

  return { candidates, segLengths, tOuts, tIns };
}

function isCanvasCorner(x: number, y: number, canvas?: CanvasSize): boolean {
  if (!canvas) return false;
  const near = (v: number, edge: number) => Math.abs(v - edge) <= CANVAS_CORNER_TOL_PX;
  return (
    (near(x, 0) || near(x, canvas.width)) && (near(y, 0) || near(y, canvas.height))
  );
}

function findMatchingManual(
  x: number,
  y: number,
  manual: CornerEditManualOverride[]
): CornerEditManualOverride | null {
  let best: CornerEditManualOverride | null = null;
  let bestDist = MANUAL_MATCH_TOL_PX;
  for (const entry of manual) {
    const d = Math.hypot(x - entry.x, y - entry.y);
    if (d <= bestDist + 1e-9) {
      bestDist = d;
      best = entry;
    }
  }
  return best;
}

function resolveAllCorners(
  graph: PlanarGraphData,
  settings: CornerEditSettings,
  canvas?: CanvasSize
): {
  resolved: ResolvedCorner[];
  edgeMeta: Array<{
    segLengths: number[];
    tOuts: Point2D[];
    tIns: Point2D[];
  }>;
} {
  const candidates: InternalCornerCandidate[] = [];
  const edgeMeta: Array<{
    segLengths: number[];
    tOuts: Point2D[];
    tIns: Point2D[];
  }> = [];

  for (let ei = 0; ei < graph.edges.length; ei++) {
    const det = detectEdgeCorners(graph.edges[ei], ei);
    candidates.push(
      ...det.candidates.filter((c) => !isCanvasCorner(c.x, c.y, canvas))
    );
    edgeMeta.push({
      segLengths: det.segLengths,
      tOuts: det.tOuts,
      tIns: det.tIns,
    });
  }

  // Compute sharpCount mask (priority above auto, below mode and manual)
  const sharpByCount = new Set<number>();
  const useSharpCount = settings.sharpCount !== null;
  if (useSharpCount) {
    const ranked = candidates
      .map((c, idx) => ({ idx, c }))
      .sort(
        (a, b) =>
          b.c.score - a.c.score ||
          a.c.edgeIndex - b.c.edgeIndex ||
          a.c.segIndex - b.c.segIndex ||
          a.c.x - b.c.x ||
          a.c.y - b.c.y
      );
    const count = clamp(settings.sharpCount ?? 0, 0, ranked.length);
    for (let r = 0; r < count; r++) {
      sharpByCount.add(ranked[r].idx);
    }
  }

  const resolved: ResolvedCorner[] = candidates.map((c, idx) => {
    // Priority: manual > mode all_sharp/all_round > sharpCount > auto
    let type: 'sharp' | 'rounded' = useSharpCount
      ? sharpByCount.has(idx)
        ? 'sharp'
        : 'rounded'
      : c.autoType;

    if (settings.mode === 'all_sharp') {
      type = 'sharp';
    } else if (settings.mode === 'all_round') {
      type = 'rounded';
    }

    const manualMatch = findMatchingManual(c.x, c.y, settings.manual);
    let isManual = false;
    let manualHasRadius = false;
    let manualRadius: number | undefined;
    if (manualMatch) {
      type = manualMatch.type;
      isManual = true;
      if (
        manualMatch.radius !== undefined &&
        Number.isFinite(manualMatch.radius) &&
        manualMatch.radius >= 0
      ) {
        manualHasRadius = true;
        manualRadius = manualMatch.radius;
      }
    }

    const dDefault = Math.min(
      DEFAULT_RADIUS_MAX_PX,
      DEFAULT_RADIUS_ARM_RATIO * c.shortestArm
    );
    const maxD = MAX_RADIUS_ARM_RATIO * c.shortestArm;
    let radius = 0;
    if (type === 'rounded') {
      let d = dDefault;
      if (manualHasRadius && manualRadius !== undefined) {
        d = manualRadius;
      } else if (settings.radiusMode === 'relative') {
        d = dDefault * Math.pow(2, settings.relative / 50);
      }
      radius = clamp(d, 0, maxD);
    }

    return {
      ...c,
      type,
      manual: isManual,
      manualHasRadius,
      radius,
    };
  });

  return { resolved, edgeMeta };
}

export interface CornerMarker extends DetectedCorner {
  id: string;
  edgeIndex: number;
  kind: 'joint' | 'short_segment';
  armInDir: Point2D; // unit vector pointing backward from corner along incoming arm
  armOutDir: Point2D; // unit vector pointing forward from corner along outgoing arm
  apex: Point2D;
  maxRadius: number;
  defaultRadius: number;
  pEnter: Point2D;
  pExit: Point2D;
  handlePos: Point2D; // diamond center for sharp, arc midpoint for rounded
  filletCp1: Point2D;
  filletCp2: Point2D;
}

export function listCorners(
  graph: PlanarGraphData,
  settings?: Partial<CornerEditSettings> | null,
  canvas?: CanvasSize
): DetectedCorner[] {
  const norm = normalizeSettings(settings);
  const { resolved } = resolveAllCorners(graph, norm, canvas);
  return resolved.map((c) => ({
    x: c.x,
    y: c.y,
    turnDeg: c.turnDeg,
    score: c.score,
    autoType: c.autoType,
    type: c.type,
    manual: c.manual,
    radius: c.radius,
  }));
}

export function listCornerMarkersFromEdges(
  edges: PlanarEdge[],
  settings?: Partial<CornerEditSettings> | null,
  canvas?: CanvasSize
): CornerMarker[] {
  const dummyGraph: PlanarGraphData = {
    regions: new Map(),
    edges,
    loopsByRegion: new Map(),
    removedNoiseShapes: 0,
    vertexCount: 0,
    sharpCorners: 0,
    smoothNodes: 0,
  };
  const norm = normalizeSettings(settings);
  const { resolved, edgeMeta } = resolveAllCorners(dummyGraph, norm, canvas);

  return resolved.map((c) => {
    const edge = edges[c.edgeIndex];
    const segs = edge.segments;
    const { segLengths, tOuts, tIns } = edgeMeta[c.edgeIndex];

    const tIn = tIns[c.prevIdx] ?? { x: 1, y: 0 };
    const tOut = tOuts[c.nextIdx] ?? { x: 1, y: 0 };
    // Direction pointing away from the corner along the incoming arm
    const armInDir: Point2D = { x: -tIn.x, y: -tIn.y };
    const armOutDir: Point2D = { x: tOut.x, y: tOut.y };

    const apex: Point2D = c.apex
      ? { x: c.apex.x, y: c.apex.y }
      : { x: c.x, y: c.y };
    const defaultRadius = Math.min(
      DEFAULT_RADIUS_MAX_PX,
      DEFAULT_RADIUS_ARM_RATIO * c.shortestArm
    );
    const maxRadius = MAX_RADIUS_ARM_RATIO * c.shortestArm;

    // Preview geometry for rounded marker / live arc drag
    let pEnter: Point2D;
    let pExit: Point2D;
    let cp1: Point2D;
    let cp2: Point2D;

    const previewD = c.type === 'rounded' ? c.radius : defaultRadius;
    if (c.kind === 'short_segment') {
      const seg = segs[c.segIndex];
      const pA = seg.p0;
      const pB = getSegmentEnd(seg);
      const sPrev = Math.hypot(pA.x - apex.x, pA.y - apex.y);
      const sNext = Math.hypot(pB.x - apex.x, pB.y - apex.y);
      const isDefaultRadius =
        c.type === 'rounded' &&
        !c.manualHasRadius &&
        (norm.radiusMode === 'default' || norm.relative === 0);

      if (isDefaultRadius && seg.type === 'cubic') {
        pEnter = clonePoint(seg.p0);
        cp1 = clonePoint(seg.p1);
        cp2 = clonePoint(seg.p2);
        pExit = clonePoint(seg.p3);
      } else {
        const dUse = isDefaultRadius ? Math.max(sPrev, sNext, 0.5) : previewD;
        const dPrev = Math.min(dUse, Math.max(0.25, segLengths[c.prevIdx] * MAX_RADIUS_ARM_RATIO + sPrev));
        const dNext = Math.min(dUse, Math.max(0.25, segLengths[c.nextIdx] * MAX_RADIUS_ARM_RATIO + sNext));
        pEnter = {
          x: apex.x + armInDir.x * dPrev,
          y: apex.y + armInDir.y * dPrev,
        };
        pExit = {
          x: apex.x + armOutDir.x * dNext,
          y: apex.y + armOutDir.y * dNext,
        };
        cp1 = {
          x: pEnter.x + (apex.x - pEnter.x) * CORNER_KAPPA,
          y: pEnter.y + (apex.y - pEnter.y) * CORNER_KAPPA,
        };
        cp2 = {
          x: pExit.x + (apex.x - pExit.x) * CORNER_KAPPA,
          y: pExit.y + (apex.y - pExit.y) * CORNER_KAPPA,
        };
      }
    } else {
      const d = clamp(previewD, 0.25, maxRadius || 0.25);
      pEnter = {
        x: apex.x + armInDir.x * d,
        y: apex.y + armInDir.y * d,
      };
      pExit = {
        x: apex.x + armOutDir.x * d,
        y: apex.y + armOutDir.y * d,
      };
      cp1 = {
        x: pEnter.x + (apex.x - pEnter.x) * CORNER_KAPPA,
        y: pEnter.y + (apex.y - pEnter.y) * CORNER_KAPPA,
      };
      cp2 = {
        x: pExit.x + (apex.x - pExit.x) * CORNER_KAPPA,
        y: pExit.y + (apex.y - pExit.y) * CORNER_KAPPA,
      };
    }

    const handlePos: Point2D =
      c.type === 'sharp'
        ? { x: c.x, y: c.y }
        : cubicPointAt(
            { type: 'cubic', p0: pEnter, p1: cp1, p2: cp2, p3: pExit },
            0.5
          );

    return {
      id: `e${c.edgeIndex}-${c.kind}-${c.segIndex}`,
      edgeIndex: c.edgeIndex,
      kind: c.kind,
      x: c.x,
      y: c.y,
      turnDeg: c.turnDeg,
      score: c.score,
      autoType: c.autoType,
      type: c.type,
      manual: c.manual,
      radius: c.radius,
      armInDir,
      armOutDir,
      apex,
      maxRadius,
      defaultRadius,
      pEnter,
      pExit,
      handlePos,
      filletCp1: cp1,
      filletCp2: cp2,
    };
  });
}

export function applyCorners(
  graph: PlanarGraphData,
  settings?: Partial<CornerEditSettings> | null,
  canvas?: CanvasSize
): PlanarGraphData {
  if (isDefaultCornerEdit(settings)) {
    return graph;
  }

  const norm = normalizeSettings(settings);
  const { resolved, edgeMeta } = resolveAllCorners(graph, norm, canvas);
  if (resolved.length === 0) {
    return graph;
  }

  const byEdge = new Map<number, ResolvedCorner[]>();
  for (const c of resolved) {
    const arr = byEdge.get(c.edgeIndex);
    if (arr) {
      arr.push(c);
    } else {
      byEdge.set(c.edgeIndex, [c]);
    }
  }

  const radiusChangedGlobally =
    norm.radiusMode === 'relative' && norm.relative !== 0;
  let anyEdgeModified = false;

  const newEdges: PlanarEdge[] = graph.edges.map((edge, ei) => {
    const edgeCorners = byEdge.get(ei);
    if (!edgeCorners || edgeCorners.length === 0) {
      return edge;
    }

    const segs = edge.segments;
    const m = segs.length;
    const { segLengths, tOuts, tIns } = edgeMeta[ei];

    const trimStart = new Float64Array(m);
    const trimEnd = new Float64Array(m);
    const extendEndTarget = new Array<Point2D | null>(m).fill(null);
    const extendStartTarget = new Array<Point2D | null>(m).fill(null);
    const jointFillet = new Array<{ d: number; cornerPt: Point2D } | null>(
      m
    ).fill(null);
    const shortSegReplacement = new Array<
      | { kind: 'sharp'; apex: Point2D }
      | { kind: 'refillet'; d: number; apex: Point2D; pEnterLine: Point2D | null; pExitLine: Point2D | null }
      | null
    >(m).fill(null);

    let edgeNeedsEdit = false;

    for (const c of edgeCorners) {
      if (c.kind === 'joint') {
        if (c.type === 'rounded' && c.radius > 1e-4) {
          trimEnd[c.prevIdx] += c.radius;
          trimStart[c.segIndex] += c.radius;
          jointFillet[c.segIndex] = {
            d: c.radius,
            cornerPt: { x: c.x, y: c.y },
          };
          edgeNeedsEdit = true;
        }
      } else {
        // kind === 'short_segment'
        const k = c.segIndex;
        if (c.type === 'sharp') {
          if (c.hasValidApex && c.apex) {
            shortSegReplacement[k] = { kind: 'sharp', apex: c.apex };
            edgeNeedsEdit = true;
          }
        } else {
          const shouldAdjustRadius = c.manualHasRadius || radiusChangedGlobally;
          if (shouldAdjustRadius && c.hasValidApex && c.apex) {
            if (c.radius <= 1e-4) {
              shortSegReplacement[k] = { kind: 'sharp', apex: c.apex };
              edgeNeedsEdit = true;
            } else {
              const seg = segs[k];
              const pA = seg.p0;
              const pB = getSegmentEnd(seg);
              const sPrev = Math.hypot(pA.x - c.apex.x, pA.y - c.apex.y);
              const sNext = Math.hypot(pB.x - c.apex.x, pB.y - c.apex.y);
              const d = c.radius;
              let pEnterLine: Point2D | null = null;
              let pExitLine: Point2D | null = null;

              if (d > sPrev + 1e-4) {
                trimEnd[c.prevIdx] += d - sPrev;
              } else if (segs[c.prevIdx].type === 'line' && d < sPrev - 1e-4) {
                const target: Point2D = {
                  x: c.apex.x - tOuts[k].x * d,
                  y: c.apex.y - tOuts[k].y * d,
                };
                extendEndTarget[c.prevIdx] = target;
                pEnterLine = target;
              }

              if (d > sNext + 1e-4) {
                trimStart[c.nextIdx] += d - sNext;
              } else if (segs[c.nextIdx].type === 'line' && d < sNext - 1e-4) {
                const target: Point2D = {
                  x: c.apex.x + tIns[k].x * d,
                  y: c.apex.y + tIns[k].y * d,
                };
                extendStartTarget[c.nextIdx] = target;
                pExitLine = target;
              }

              shortSegReplacement[k] = {
                kind: 'refillet',
                d,
                apex: c.apex,
                pEnterLine,
                pExitLine,
              };
              edgeNeedsEdit = true;
            }
          }
        }
      }
    }

    if (!edgeNeedsEdit) {
      return edge;
    }

    // Ensure combined start+end trims never consume a segment completely
    for (let i = 0; i < m; i++) {
      const totalTrim = trimStart[i] + trimEnd[i];
      const maxAllowed = segLengths[i] * 0.92;
      if (totalTrim > maxAllowed && totalTrim > 1e-9) {
        const scale = maxAllowed / totalTrim;
        trimStart[i] *= scale;
        trimEnd[i] *= scale;
      }
    }

    // Build trimmed segment lists for every segment (preserve untouched primitives verbatim)
    const segPieces: CurveSegment[][] = new Array(m);
    for (let i = 0; i < m; i++) {
      const rep = shortSegReplacement[i];
      if (rep?.kind === 'sharp') {
        const seg = segs[i];
        const pEnd = getSegmentEnd(seg);
        segPieces[i] = [
          {
            type: 'line',
            p0: clonePoint(seg.p0),
            p1: { x: rep.apex.x, y: rep.apex.y, isCorner: true },
          },
          {
            type: 'line',
            p0: { x: rep.apex.x, y: rep.apex.y, isCorner: true },
            p1: clonePoint(pEnd),
          },
        ];
        continue;
      }

      if (rep?.kind === 'refillet') {
        // Placeholder; filled after adjacent arms are finalized
        segPieces[i] = [];
        continue;
      }

      const tS = trimStart[i];
      const tE = trimEnd[i];
      if (tS > 1e-9 || tE > 1e-9) {
        let parts: LineOrCubicSegment[] = segmentToLinesAndCubics(segs[i]).map((p) =>
          p.type === 'cubic' && p.p2 && p.p3
            ? {
                type: 'cubic' as const,
                p0: clonePoint(p.p0),
                p1: clonePoint(p.p1),
                p2: clonePoint(p.p2),
                p3: clonePoint(p.p3),
              }
            : {
                type: 'line' as const,
                p0: clonePoint(p.p0),
                p1: clonePoint(p.p1),
              }
        );
        if (tS > 1e-9) parts = trimFromStart(parts, tS);
        if (tE > 1e-9) parts = trimFromEnd(parts, tE);
        const built = toCurveSegments(parts);
        if (built.length > 0) {
          if (extendStartTarget[i] && built[0].type === 'line') {
            built[0].p0 = clonePoint(extendStartTarget[i]!);
          }
          const lastBuilt = built[built.length - 1];
          if (extendEndTarget[i] && lastBuilt.type === 'line') {
            lastBuilt.p1 = clonePoint(extendEndTarget[i]!);
          }
        }
        segPieces[i] = built;
      } else {
        const cloned = cloneSegment(segs[i]);
        if (
          cloned.type === 'line' &&
          (extendStartTarget[i] || extendEndTarget[i])
        ) {
          if (extendStartTarget[i]) {
            cloned.p0 = clonePoint(extendStartTarget[i]!);
          }
          if (extendEndTarget[i]) {
            cloned.p1 = clonePoint(extendEndTarget[i]!);
          }
        }
        segPieces[i] = [cloned];
      }
    }

    // Build refillet cubics using exact endpoints of neighboring finalized arms
    for (let k = 0; k < m; k++) {
      const rep = shortSegReplacement[k];
      if (!rep || rep.kind !== 'refillet') continue;
      const prevIdx = (k - 1 + m) % m;
      const nextIdx = (k + 1) % m;
      const prevList = segPieces[prevIdx];
      const nextList = segPieces[nextIdx];
      const lastPrev = prevList[prevList.length - 1];
      const firstNext = nextList[0];

      const pEnter = lastPrev ? getSegmentEnd(lastPrev) : segs[k].p0;
      const pExit = firstNext ? firstNext.p0 : getSegmentEnd(segs[k]);
      const tEnter = lastPrev ? unitTangentIn(lastPrev) : tOuts[k];
      const tExit = firstNext ? unitTangentOut(firstNext) : tIns[k];

      segPieces[k] = [
        buildFilletCubic(pEnter, tEnter, pExit, tExit, rep.apex, rep.d),
      ];
    }

    // Assemble final segment sequence including joint fillets
    const newSegments: CurveSegment[] = [];
    for (let i = 0; i < m; i++) {
      const jf = jointFillet[i];
      if (jf) {
        const prevIdx = (i - 1 + m) % m;
        const prevList = segPieces[prevIdx];
        const currList = segPieces[i];
        const lastPrev = prevList[prevList.length - 1];
        const firstCurr = currList[0];
        if (lastPrev && firstCurr) {
          const pEnter = getSegmentEnd(lastPrev);
          const pExit = firstCurr.p0;
          const tEnter = unitTangentIn(lastPrev);
          const tExit = unitTangentOut(firstCurr);
          newSegments.push(
            buildFilletCubic(pEnter, tEnter, pExit, tExit, jf.cornerPt, jf.d)
          );
        }
      }
      newSegments.push(...segPieces[i]);
    }

    // Sanity check: keep original edge if result became empty
    if (newSegments.length === 0) {
      return edge;
    }

    // Ensure closing seam remains numerically exact on closed loops
    if (edge.isClosedLoop) {
      const firstStart = newSegments[0].p0;
      const lastEnd = getLineOrCubicEnd(
        newSegments[newSegments.length - 1].type === 'cubic'
          ? (newSegments[newSegments.length - 1] as CubicSegment)
          : {
              type: 'line',
              p0: newSegments[newSegments.length - 1].p0,
              p1: getSegmentEnd(newSegments[newSegments.length - 1]),
            }
      );
      if (Math.hypot(firstStart.x - lastEnd.x, firstStart.y - lastEnd.y) > 1e-6) {
        const lastSeg = newSegments[newSegments.length - 1];
        if (lastSeg.type === 'line') {
          lastSeg.p1 = clonePoint(firstStart);
        } else if (lastSeg.type === 'cubic') {
          lastSeg.p3 = clonePoint(firstStart);
        } else if (lastSeg.type === 'quadratic') {
          lastSeg.p2 = clonePoint(firstStart);
        }
      }
    }

    anyEdgeModified = true;
    return {
      ...edge,
      segments: newSegments,
      cornerEdited: true,
    };
  });

  if (!anyEdgeModified) {
    return graph;
  }

  let sharpCorners = 0;
  let smoothNodes = 0;
  for (const c of resolved) {
    if (c.type === 'sharp') sharpCorners++;
    else smoothNodes++;
  }

  return {
    ...graph,
    edges: newEdges,
    sharpCorners,
    smoothNodes,
  };
}
