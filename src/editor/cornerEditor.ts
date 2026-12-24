import { segmentToLinesAndCubics } from '../engine/exporters/geometryMath';
import { CurveSegment, Point2D } from '../engine/types';
import {
  cloneCurveSegment,
  getSegmentEndPoint,
  VectorDocument,
  VectorLayer,
} from './VectorDocument';

export type CornerStyle = 'sharp' | 'rounded';

export interface CornerInfo {
  segIndex: number; // Vertex sits at segs[segIndex].p0 (meeting segs[prevIdx] end)
  position: Point2D;
  turnAngleDeg: number;
  style: CornerStyle;
  maxRadiusPx: number;
}

function unitTangentOut(seg: CurveSegment): Point2D {
  if (seg.type === 'circular_arc' || seg.type === 'elliptical_arc') {
    const converted = segmentToLinesAndCubics(seg);
    const first = converted[0];
    if (first) {
      const dx = first.p1.x - first.p0.x;
      const dy = first.p1.y - first.p0.y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-6) return { x: dx / len, y: dy / len };
    }
  }
  const end =
    seg.type === 'cubic' || seg.type === 'quadratic'
      ? seg.p1
      : getSegmentEndPoint(seg);
  const dx = end.x - seg.p0.x;
  const dy = end.y - seg.p0.y;
  const len = Math.hypot(dx, dy);
  return len > 1e-6 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
}

function unitTangentIn(seg: CurveSegment): Point2D {
  if (seg.type === 'circular_arc' || seg.type === 'elliptical_arc') {
    const converted = segmentToLinesAndCubics(seg);
    const last = converted[converted.length - 1];
    if (last) {
      const end = last.type === 'cubic' && last.p3 ? last.p3 : last.p1;
      const prev = last.type === 'cubic' && last.p2 ? last.p2 : last.p0;
      const dx = end.x - prev.x;
      const dy = end.y - prev.y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-6) return { x: dx / len, y: dy / len };
    }
  }
  const end = getSegmentEndPoint(seg);
  const prev =
    seg.type === 'cubic'
      ? seg.p2
      : seg.type === 'quadratic'
        ? seg.p1
        : seg.p0;
  const dx = end.x - prev.x;
  const dy = end.y - prev.y;
  const len = Math.hypot(dx, dy);
  return len > 1e-6 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 };
}

function segmentLengthApprox(seg: CurveSegment): number {
  const end = getSegmentEndPoint(seg);
  return Math.hypot(end.x - seg.p0.x, end.y - seg.p0.y);
}

/**
 * Inspects outer contour vertices on a VectorLayer to identify sharp vs rounded corners,
 * turning angles, and safe maximum fillet radius based on incident segment lengths.
 */
export function inspectLayerCorners(
  layer: VectorLayer,
  minTurnDeg = 22
): CornerInfo[] {
  const segs = layer.outerSegs;
  const n = segs.length;
  if (n < 2) return [];

  const corners: CornerInfo[] = [];
  for (let i = 0; i < n; i++) {
    const prev = segs[(i - 1 + n) % n];
    const curr = segs[i];
    const tIn = unitTangentIn(prev);
    const tOut = unitTangentOut(curr);
    const dot = Math.max(-1, Math.min(1, tIn.x * tOut.x + tIn.y * tOut.y));
    const turnAngleDeg = (Math.acos(dot) * 180) / Math.PI;

    const isArcCorner =
      curr.type === 'circular_arc' ||
      curr.type === 'elliptical_arc' ||
      prev.type === 'circular_arc' ||
      prev.type === 'elliptical_arc';

    if (turnAngleDeg >= minTurnDeg || (isArcCorner && turnAngleDeg >= 10)) {
      const lenPrev = segmentLengthApprox(prev);
      const lenCurr = segmentLengthApprox(curr);
      const maxRadiusPx = Number(
        Math.max(0.5, Math.min(lenPrev, lenCurr) * 0.42).toFixed(2)
      );
      corners.push({
        segIndex: i,
        position: { x: curr.p0.x, y: curr.p0.y },
        turnAngleDeg: Number(turnAngleDeg.toFixed(1)),
        style:
          turnAngleDeg < 28 && (curr.type === 'cubic' || curr.type === 'quadratic' || isArcCorner)
            ? 'rounded'
            : 'sharp',
        maxRadiusPx,
      });
    }
  }
  return corners;
}

function pointAlongFromEnd(seg: CurveSegment, dist: number): Point2D {
  const end = getSegmentEndPoint(seg);
  const len = Math.max(1e-6, segmentLengthApprox(seg));
  const t = Math.max(0.05, Math.min(0.45, dist / len));
  return {
    x: end.x + (seg.p0.x - end.x) * t,
    y: end.y + (seg.p0.y - end.y) * t,
  };
}

function pointAlongFromStart(seg: CurveSegment, dist: number): Point2D {
  const end = getSegmentEndPoint(seg);
  const len = Math.max(1e-6, segmentLengthApprox(seg));
  const t = Math.max(0.05, Math.min(0.45, dist / len));
  return {
    x: seg.p0.x + (end.x - seg.p0.x) * t,
    y: seg.p0.y + (end.y - seg.p0.y) * t,
  };
}

/**
 * Genuinely modifies vector geometry at a corner vertex by applying a tangent
 * rounded fillet (quadratic Bézier curve with kappa weighting) or flattening a
 * rounded corner span into a sharp line-line vertex.
 */
export function applyCornerEditToLayer(
  doc: VectorDocument,
  layerId: string,
  cornerSegIndex: number,
  style: CornerStyle,
  radiusPx: number
): VectorDocument {
  return {
    ...doc,
    layers: doc.layers.map((layer) => {
      if (layer.id !== layerId || layer.locked) return layer;
      const segs = layer.outerSegs.map(cloneCurveSegment);
      const n = segs.length;
      if (n < 3 || cornerSegIndex < 0 || cornerSegIndex >= n) return layer;

      const prevIdx = (cornerSegIndex - 1 + n) % n;
      const prev = segs[prevIdx];
      const curr = segs[cornerSegIndex];
      const cornerPt: Point2D = { x: curr.p0.x, y: curr.p0.y };

      if (style === 'sharp' || radiusPx <= 0.2) {
        // Sharpen incoming & outgoing segments into straight lines meeting cleanly at cornerPt
        const newPrev: CurveSegment = {
          type: 'line',
          p0: { x: prev.p0.x, y: prev.p0.y },
          p1: { x: cornerPt.x, y: cornerPt.y, isCorner: true },
        };
        const currEnd = getSegmentEndPoint(curr);
        const newCurr: CurveSegment = {
          type: 'line',
          p0: { x: cornerPt.x, y: cornerPt.y, isCorner: true },
          p1: { x: currEnd.x, y: currEnd.y },
        };
        segs[prevIdx] = newPrev;
        segs[cornerSegIndex] = newCurr;
        return {
          ...layer,
          flattenParameterized: true,
          outerSegs: segs,
        };
      }

      // Rounded corner: trim incoming & outgoing arms by safe radius and insert tangent cubic fillet
      const lenPrev = segmentLengthApprox(prev);
      const lenCurr = segmentLengthApprox(curr);
      const safeR = Math.max(0.5, Math.min(radiusPx, Math.min(lenPrev, lenCurr) * 0.42));
      const pEnter = pointAlongFromEnd(prev, safeR);
      const pExit = pointAlongFromStart(curr, safeR);
      const kappa = 0.5522847498;
      const cp1: Point2D = {
        x: pEnter.x + (cornerPt.x - pEnter.x) * kappa,
        y: pEnter.y + (cornerPt.y - pEnter.y) * kappa,
      };
      const cp2: Point2D = {
        x: pExit.x + (cornerPt.x - pExit.x) * kappa,
        y: pExit.y + (cornerPt.y - pExit.y) * kappa,
      };

      const trimmedPrev: CurveSegment = {
        type: 'line',
        p0: { x: prev.p0.x, y: prev.p0.y },
        p1: pEnter,
      };
      const filletSeg: CurveSegment = {
        type: 'cubic',
        p0: pEnter,
        p1: cp1,
        p2: cp2,
        p3: pExit,
      };
      const currEnd = getSegmentEndPoint(curr);
      const trimmedCurr: CurveSegment = {
        type: 'line',
        p0: pExit,
        p1: { x: currEnd.x, y: currEnd.y },
      };

      const updated: CurveSegment[] = [];
      for (let i = 0; i < n; i++) {
        if (i === prevIdx) {
          updated.push(trimmedPrev);
        } else if (i === cornerSegIndex) {
          updated.push(filletSeg, trimmedCurr);
        } else {
          updated.push(segs[i]);
        }
      }

      return {
        ...layer,
        flattenParameterized: true,
        outerSegs: updated,
      };
    }),
  };
}
