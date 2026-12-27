import {
  applyGeometryOverrides,
  buildGeometryReport,
} from './geometryModel';
import { validateAndAnalyzeVectorGraph } from './graphTopology';
import { PlanarGraphData } from './planarGraph';
import { hexToRgba } from './quantize';
import { analyzeArtworkSymmetry } from './symmetry';
import {
  CurvePrimitiveType,
  CurveSegment,
  DxfCompatibilityLevel,
  GeometryReport,
  ParameterizedShapeMeta,
  PlanarEdge,
  PlanarLoop,
  PlanarShape,
  Point2D,
  SymmetryReport,
  VectorizerConfig,
  VectorGraphTopologyReport,
  VectorizeStats,
} from './types';

function fmt(n: number, decimals = 2): string {
  const factor = decimals === 1 ? 10 : decimals === 3 ? 1000 : 100;
  const rounded = Math.round(n * factor) / factor;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

function getLoopPolyline(loop: PlanarLoop, edges: PlanarEdge[]): Point2D[] {
  const pts: Point2D[] = [];
  for (const ref of loop.edgeRefs) {
    const edge = edges[ref.edgeId];
    const list = ref.reversed
      ? [...edge.simplifiedPoints].reverse()
      : edge.simplifiedPoints;
    for (let i = 0; i < list.length - 1; i++) {
      pts.push(list[i]);
    }
  }
  return pts;
}

function getLoopRawPoints(loop: PlanarLoop, edges: PlanarEdge[]): Point2D[] {
  const pts: Point2D[] = [];
  for (const ref of loop.edgeRefs) {
    const edge = edges[ref.edgeId];
    const src =
      edge.rawPoints && edge.rawPoints.length >= 4
        ? edge.rawPoints
        : edge.simplifiedPoints;
    const list = ref.reversed ? [...src].reverse() : src;
    for (let i = 0; i < list.length - 1; i++) {
      pts.push(list[i]);
    }
  }
  return pts;
}

function polygonAreaAbs(pts: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

function reverseCurveSegment(seg: CurveSegment): CurveSegment {
  switch (seg.type) {
    case 'line':
      return { type: 'line', p0: seg.p1, p1: seg.p0 };
    case 'quadratic':
      return { type: 'quadratic', p0: seg.p2, p1: seg.p1, p2: seg.p0 };
    case 'cubic':
      return {
        type: 'cubic',
        p0: seg.p3,
        p1: seg.p2,
        p2: seg.p1,
        p3: seg.p0,
      };
    case 'circular_arc':
      return {
        ...seg,
        p0: seg.p1,
        p1: seg.p0,
        sweep: seg.sweep === 1 ? 0 : 1,
      };
    case 'elliptical_arc':
      return {
        ...seg,
        p0: seg.p1,
        p1: seg.p0,
        sweep: seg.sweep === 1 ? 0 : 1,
      };
  }
}

export function loopToSvgPathD(
  loop: PlanarLoop,
  edges: PlanarEdge[],
  decimals = 2
): string {
  const segs: CurveSegment[] = [];
  for (const ref of loop.edgeRefs) {
    const edge = edges[ref.edgeId];
    const edgeSegs = ref.reversed
      ? [...edge.segments].reverse().map(reverseCurveSegment)
      : edge.segments;
    segs.push(...edgeSegs);
  }
  if (segs.length === 0) return '';

  const parts: string[] = [
    `M ${fmt(segs[0].p0.x, decimals)} ${fmt(segs[0].p0.y, decimals)}`,
  ];
  for (const s of segs) {
    switch (s.type) {
      case 'line':
        parts.push(`L ${fmt(s.p1.x, decimals)} ${fmt(s.p1.y, decimals)}`);
        break;
      case 'quadratic':
        parts.push(
          `Q ${fmt(s.p1.x, decimals)} ${fmt(s.p1.y, decimals)} ${fmt(s.p2.x, decimals)} ${fmt(s.p2.y, decimals)}`
        );
        break;
      case 'cubic':
        parts.push(
          `C ${fmt(s.p1.x, decimals)} ${fmt(s.p1.y, decimals)} ${fmt(s.p2.x, decimals)} ${fmt(s.p2.y, decimals)} ${fmt(s.p3.x, decimals)} ${fmt(s.p3.y, decimals)}`
        );
        break;
      case 'circular_arc':
        parts.push(
          `A ${fmt(s.r, decimals)} ${fmt(s.r, decimals)} 0 ${s.largeArc} ${s.sweep} ${fmt(s.p1.x, decimals)} ${fmt(s.p1.y, decimals)}`
        );
        break;
      case 'elliptical_arc':
        parts.push(
          `A ${fmt(s.rx, decimals)} ${fmt(s.ry, decimals)} ${fmt(s.xAxisRotation, decimals)} ${s.largeArc} ${s.sweep} ${fmt(s.p1.x, decimals)} ${fmt(s.p1.y, decimals)}`
        );
        break;
    }
  }
  parts.push('Z');
  return parts.join(' ');
}

export function edgeToSvgPathD(edge: PlanarEdge, decimals = 2): string {
  if (edge.segments.length === 0) return '';
  const parts: string[] = [
    `M ${fmt(edge.segments[0].p0.x, decimals)} ${fmt(edge.segments[0].p0.y, decimals)}`,
  ];
  for (const s of edge.segments) {
    switch (s.type) {
      case 'line':
        parts.push(`L ${fmt(s.p1.x, decimals)} ${fmt(s.p1.y, decimals)}`);
        break;
      case 'quadratic':
        parts.push(
          `Q ${fmt(s.p1.x, decimals)} ${fmt(s.p1.y, decimals)} ${fmt(s.p2.x, decimals)} ${fmt(s.p2.y, decimals)}`
        );
        break;
      case 'cubic':
        parts.push(
          `C ${fmt(s.p1.x, decimals)} ${fmt(s.p1.y, decimals)} ${fmt(s.p2.x, decimals)} ${fmt(s.p2.y, decimals)} ${fmt(s.p3.x, decimals)} ${fmt(s.p3.y, decimals)}`
        );
        break;
      case 'circular_arc':
        parts.push(
          `A ${fmt(s.r, decimals)} ${fmt(s.r, decimals)} 0 ${s.largeArc} ${s.sweep} ${fmt(s.p1.x, decimals)} ${fmt(s.p1.y, decimals)}`
        );
        break;
      case 'elliptical_arc':
        parts.push(
          `A ${fmt(s.rx, decimals)} ${fmt(s.ry, decimals)} ${fmt(s.xAxisRotation, decimals)} ${s.largeArc} ${s.sweep} ${fmt(s.p1.x, decimals)} ${fmt(s.p1.y, decimals)}`
        );
        break;
    }
  }
  if (edge.isClosedLoop) parts.push('Z');
  return parts.join(' ');
}

function sampleLoopDensePoints(loop: PlanarLoop, edges: PlanarEdge[]): Point2D[] {
  const dense: Point2D[] = [];
  for (const ref of loop.edgeRefs) {
    const edge = edges[ref.edgeId];
    const segs = ref.reversed
      ? [...edge.segments].reverse().map(reverseCurveSegment)
      : edge.segments;
    for (const s of segs) {
      dense.push(s.p0);
      if (s.type === 'cubic') {
        for (const t of [0.25, 0.5, 0.75]) {
          const mt = 1 - t;
          dense.push({
            x:
              mt * mt * mt * s.p0.x +
              3 * mt * mt * t * s.p1.x +
              3 * mt * t * t * s.p2.x +
              t * t * t * s.p3.x,
            y:
              mt * mt * mt * s.p0.y +
              3 * mt * mt * t * s.p1.y +
              3 * mt * t * t * s.p2.y +
              t * t * t * s.p3.y,
          });
        }
      } else if (s.type === 'quadratic') {
        const mt = 0.5;
        dense.push({
          x: mt * mt * s.p0.x + 2 * mt * 0.5 * s.p1.x + 0.25 * s.p2.x,
          y: mt * mt * s.p0.y + 2 * mt * 0.5 * s.p1.y + 0.25 * s.p2.y,
        });
      } else if (s.type === 'circular_arc') {
        const a0 = Math.atan2(s.p0.y - s.cy, s.p0.x - s.cx);
        const a1 = Math.atan2(s.p1.y - s.cy, s.p1.x - s.cx);
        let delta = a1 - a0;
        if (s.sweep === 1 && delta < 0) delta += Math.PI * 2;
        if (s.sweep === 0 && delta > 0) delta -= Math.PI * 2;
        if (s.largeArc === 1 && Math.abs(delta) < Math.PI) {
          delta += s.sweep === 1 ? Math.PI * 2 : -Math.PI * 2;
        }
        const steps = Math.max(2, Math.ceil(Math.abs(delta) / (Math.PI * 0.25)));
        for (let k = 1; k < steps; k++) {
          const ang = a0 + (delta * k) / steps;
          dense.push({
            x: s.cx + s.r * Math.cos(ang),
            y: s.cy + s.r * Math.sin(ang),
          });
        }
      }
    }
  }
  return dense;
}

function fitExactCircle(
  pts: Point2D[],
  fallbackCx: number,
  fallbackCy: number,
  fallbackR: number
): { cx: number; cy: number; r: number } {
  if (pts.length < 6) return { cx: fallbackCx, cy: fallbackCy, r: fallbackR };
  let sx = 0,
    sy = 0,
    sxx = 0,
    syy = 0,
    sxy = 0,
    sxr = 0,
    syr = 0,
    sr = 0;
  const n = pts.length;
  for (const p of pts) {
    const dx = p.x - fallbackCx;
    const dy = p.y - fallbackCy;
    const r2 = dx * dx + dy * dy;
    sx += dx;
    sy += dy;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
    sxr += dx * r2;
    syr += dy * r2;
    sr += r2;
  }
  const m11 = sxx - (sx * sx) / n;
  const m12 = sxy - (sx * sy) / n;
  const m22 = syy - (sy * sy) / n;
  const det = m11 * m22 - m12 * m12;
  if (Math.abs(det) < 1e-6) {
    return { cx: fallbackCx, cy: fallbackCy, r: fallbackR };
  }
  const b1 = sxr - (sx * sr) / n;
  const b2 = syr - (sy * sr) / n;
  const cxOff = (0.5 * (b1 * m22 - b2 * m12)) / det;
  const cyOff = (0.5 * (m11 * b2 - m12 * b1)) / det;
  if (Math.hypot(cxOff, cyOff) > fallbackR * 0.25) {
    return { cx: fallbackCx, cy: fallbackCy, r: fallbackR };
  }
  const cx = fallbackCx + cxOff;
  const cy = fallbackCy + cyOff;
  let sumR = 0;
  for (const p of pts) {
    sumR += Math.hypot(p.x - cx, p.y - cy);
  }
  return { cx, cy, r: sumR / n };
}

/**
 * Attempts to recognize geometric parameterized shapes:
 * circle, ellipse, rounded_rect, isosceles_triangle, star, d_shape.
 */
export function detectParameterizedShape(
  loop: PlanarLoop,
  edges: PlanarEdge[],
  hasHoles: boolean
): ParameterizedShapeMeta | null {
  if (hasHoles) return null;
  const pts = getLoopPolyline(loop, edges);
  if (pts.length < 3) return null;

  const { minX, minY, maxX, maxY } = loop.bbox;
  const w = maxX - minX;
  const h = maxY - minY;
  if (w < 6 || h < 6) return null;

  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const area = Math.abs(loop.areaSigned);
  const bboxArea = w * h;
  const fillRatio = area / bboxArea;

  // 1. Circle & Ellipse test using radial variance on dense sampled curve points
  const densePts = sampleLoopDensePoints(loop, edges);
  const evalPts = densePts.length >= 8 ? densePts : pts;
  const rawPts = getLoopRawPoints(loop, edges);
  const trueArea = Math.max(
    area,
    rawPts.length >= 12 ? polygonAreaAbs(rawPts) : 0,
    evalPts.length >= 8 ? polygonAreaAbs(evalPts) : 0
  );

  if (evalPts.length >= 8) {
    let dMinX = Infinity,
      dMaxX = -Infinity,
      dMinY = Infinity,
      dMaxY = -Infinity;
    for (const p of evalPts) {
      if (p.x < dMinX) dMinX = p.x;
      if (p.x > dMaxX) dMaxX = p.x;
      if (p.y < dMinY) dMinY = p.y;
      if (p.y > dMaxY) dMaxY = p.y;
    }
    const dw = dMaxX - dMinX;
    const dh = dMaxY - dMinY;
    const dCx = (dMinX + dMaxX) * 0.5;
    const dCy = (dMinY + dMaxY) * 0.5;
    const rx = dw * 0.5;
    const ry = dh * 0.5;
    let maxEllErr = 0;
    for (const p of evalPts) {
      const nx = (p.x - dCx) / rx;
      const ny = (p.y - dCy) / ry;
      const err = Math.abs(Math.hypot(nx, ny) - 1);
      if (err > maxEllErr) maxEllErr = err;
    }

    const trueFillRatio = dw > 0 && dh > 0 ? trueArea / (dw * dh) : fillRatio;
    const aspect = Math.min(dw, dh) / Math.max(dw, dh);
    if (maxEllErr < 0.062 && Math.abs(trueFillRatio - Math.PI / 4) < 0.048) {
      if (aspect > 0.94) {
        const fitted = fitExactCircle(evalPts, dCx, dCy, (rx + ry) * 0.5);
        return {
          kind: 'circle',
          cx: fitted.cx,
          cy: fitted.cy,
          rx: fitted.r,
          ry: fitted.r,
          rotationDeg: 0,
          confidence: 0.95,
        };
      }
      return {
        kind: 'ellipse',
        cx: dCx,
        cy: dCy,
        rx,
        ry,
        rotationDeg: 0,
        confidence: 0.92,
      };
    }
  }

  // 2. D-shape test (one flat side + semicircular arc on opposite side; check before rounded_rect!)
  if (fillRatio > 0.65 && fillRatio < 0.95 && pts.length >= 6) {
    const r = h * 0.5;
    const leftCornerInset = pts.filter(
      (p) => p.x < minX + Math.max(2.5, r * 0.2) && (p.y < minY + Math.max(2.5, r * 0.2) || p.y > maxY - Math.max(2.5, r * 0.2))
    ).length;
    const rightCornerInset = pts.filter(
      (p) => p.x > maxX - Math.max(2.5, r * 0.2) && (p.y < minY + Math.max(2.5, r * 0.2) || p.y > maxY - Math.max(2.5, r * 0.2))
    ).length;

    const leftEdgePts = pts.filter((p) => Math.abs(p.x - minX) < 1.8).length;
    if (leftEdgePts >= 2 && leftCornerInset >= 2 && rightCornerInset === 0) {
      const arcCx = maxX - r;
      const rightArcPts = pts.filter((p) => p.x >= arcCx - 1.5);
      const rightArcOk =
        rightArcPts.length >= 3 &&
        rightArcPts.every((p) => {
          const dist = Math.hypot(p.x - arcCx, p.y - cy);
          return Math.abs(dist - r) < Math.max(2.8, r * 0.22);
        });
      if (rightArcOk) {
        return {
          kind: 'd_shape',
          cx,
          cy,
          rx: w * 0.5,
          ry: h * 0.5,
          width: w,
          height: h,
          rotationDeg: 0,
          confidence: 0.9,
        };
      }
    }
  }

  // 3. Rounded Rectangle / Rectangle test (require symmetric corner rounding across left vs right halves)
  if (fillRatio > 0.78 && fillRatio <= 1.02) {
    let edgeHuggers = 0;
    let cornerInsetCount = 0;
    const eps = Math.max(1.2, Math.min(w, h) * 0.05);

    const sharpSpan = Math.max(2.5, Math.min(w, h) * 0.08);
    let sharpCornersHit = 0;
    const corners: Array<[number, number]> = [
      [minX, minY],
      [maxX, minY],
      [minX, maxY],
      [maxX, maxY],
    ];
    for (const [kx, ky] of corners) {
      if (pts.some((p) => Math.hypot(p.x - kx, p.y - ky) <= sharpSpan)) {
        sharpCornersHit++;
      }
    }

    for (const p of pts) {
      const nearLeft = Math.abs(p.x - minX) < eps;
      const nearRight = Math.abs(p.x - maxX) < eps;
      const nearTop = Math.abs(p.y - minY) < eps;
      const nearBot = Math.abs(p.y - maxY) < eps;
      if (nearLeft || nearRight || nearTop || nearBot) {
        edgeHuggers++;
      } else {
        cornerInsetCount++;
      }
    }

    if (edgeHuggers / pts.length > 0.52) {
      const estRadius =
        fillRatio > 0.975
          ? 0
          : Math.min(
              Math.min(w, h) * 0.45,
              Math.max(2, Math.sqrt(Math.max(0, bboxArea - trueArea) / (4 - Math.PI)))
            );
      // Either all 4 corners are sharp (plain rect) or none of the 4 corners are sharp (symmetric rounded_rect)
      const isConsistentRect =
        (estRadius <= 1.5 && sharpCornersHit >= 3 && fillRatio > 0.96) ||
        (estRadius > 1.5 && sharpCornersHit === 0);
      if (isConsistentRect) {
        return {
          kind: 'rounded_rect',
          cx,
          cy,
          rx: estRadius,
          ry: estRadius,
          width: w,
          height: h,
          cornerRadius: estRadius,
          rotationDeg: 0,
          confidence: cornerInsetCount > 0 ? 0.9 : 0.94,
        };
      }
    }
  }

  // 4. Star & Isosceles Triangle test via radial peaks from centroid
  let avgX = 0,
    avgY = 0;
  for (const p of pts) {
    avgX += p.x;
    avgY += p.y;
  }
  avgX /= pts.length;
  avgY /= pts.length;

  const radii = pts.map((p) => Math.hypot(p.x - avgX, p.y - avgY));
  const maxR = Math.max(...radii);
  const minR = Math.min(...radii);

  // Count local radial maxima
  let peaks = 0;
  let valleys = 0;
  for (let i = 0; i < radii.length; i++) {
    const prev = radii[(i - 1 + radii.length) % radii.length];
    const curr = radii[i];
    const next = radii[(i + 1) % radii.length];
    if (curr > prev && curr >= next && curr > maxR * 0.72) peaks++;
    if (curr < prev && curr <= next && curr < minR * 1.35) valleys++;
  }

  if (peaks >= 5 && peaks <= 8 && valleys >= 4 && maxR / Math.max(1, minR) > 1.65) {
    return {
      kind: 'star',
      cx: avgX,
      cy: avgY,
      rx: maxR,
      ry: maxR,
      innerRadius: minR,
      pointsCount: peaks,
      rotationDeg: -90,
      confidence: 0.88,
    };
  }

  if (peaks === 3 && pts.length <= 10 && Math.abs(fillRatio - 0.5) < 0.12) {
    return {
      kind: 'isosceles_triangle',
      cx: avgX,
      cy: avgY,
      rx: w * 0.5,
      ry: h * 0.5,
      width: w,
      height: h,
      rotationDeg: 0,
      confidence: 0.85,
    };
  }

  // 5. PCA-based Rotated Ellipse & Rotated Rectangle / Rounded Rectangle detection
  if (w >= 10 && h >= 10) {
    const pcaPts = rawPts.length >= 12 ? rawPts : evalPts;
    if (pcaPts.length >= 8) {
      let mx = 0, my = 0;
      for (const p of pcaPts) {
        mx += p.x;
        my += p.y;
      }
      mx /= pcaPts.length;
      my /= pcaPts.length;

      let cxx = 0, cyy = 0, cxy = 0;
      for (const p of pcaPts) {
        const dx = p.x - mx;
        const dy = p.y - my;
        cxx += dx * dx;
        cyy += dy * dy;
        cxy += dx * dy;
      }
      const theta = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
      const rotDegRaw = (theta * 180) / Math.PI;
      // Normalize into (-45, 45] relative to nearest cardinal axis to check meaningful tilt
      const normDeg = (((rotDegRaw + 45) % 90) + 90) % 90 - 45;
      if (Math.abs(normDeg) >= 6 && Math.abs(normDeg) <= 45) {
        const cosT = Math.cos(-theta);
        const sinT = Math.sin(-theta);
        let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
        for (const p of pcaPts) {
          const dx = p.x - mx;
          const dy = p.y - my;
          const u = dx * cosT - dy * sinT;
          const v = dx * sinT + dy * cosT;
          if (u < uMin) uMin = u;
          if (u > uMax) uMax = u;
          if (v < vMin) vMin = v;
          if (v > vMax) vMax = v;
        }
        const rw = uMax - uMin;
        const rh = vMax - vMin;
        if (rw >= 8 && rh >= 8) {
          const rCxLocal = (uMin + uMax) * 0.5;
          const rCyLocal = (vMin + vMax) * 0.5;
          const rCx = mx + rCxLocal * Math.cos(theta) - rCyLocal * Math.sin(theta);
          const rCy = my + rCxLocal * Math.sin(theta) + rCyLocal * Math.cos(theta);
          const rotFill = trueArea / (rw * rh);
          const aspect = Math.min(rw, rh) / Math.max(rw, rh);

          // Rotated Ellipse test
          if (aspect < 0.92 && Math.abs(rotFill - Math.PI / 4) < 0.068) {
            const rx = rw * 0.5;
            const ry = rh * 0.5;
            let maxErr = 0;
            for (const p of pcaPts) {
              const dx = p.x - rCx;
              const dy = p.y - rCy;
              const u = (dx * cosT - dy * sinT) / rx;
              const v = (dx * sinT + dy * cosT) / ry;
              const err = Math.abs(Math.hypot(u, v) - 1);
              if (err > maxErr) maxErr = err;
            }
            if (maxErr < 0.095) {
              return {
                kind: 'ellipse',
                cx: rCx,
                cy: rCy,
                rx,
                ry,
                rotationDeg: Number(rotDegRaw.toFixed(2)),
                confidence: 0.9,
              };
            }
          }

          // Rotated Rectangle / Rounded Rectangle test
          if (rotFill > 0.8 && rotFill <= 1.04) {
            const eps = Math.max(1.4, Math.min(rw, rh) * 0.06);
            let edgeHits = 0;
            for (const p of pcaPts) {
              const dx = p.x - rCx;
              const dy = p.y - rCy;
              const u = dx * cosT - dy * sinT;
              const v = dx * sinT + dy * cosT;
              if (
                Math.abs(Math.abs(u) - rw * 0.5) < eps ||
                Math.abs(Math.abs(v) - rh * 0.5) < eps
              ) {
                edgeHits++;
              }
            }
            if (edgeHits / pcaPts.length >= 0.72) {
              const estR =
                rotFill > 0.965
                  ? 0
                  : Math.min(
                      Math.min(rw, rh) * 0.42,
                      Math.max(1.5, Math.sqrt(Math.max(0, rw * rh - area) / (4 - Math.PI)))
                    );
              return {
                kind: 'rounded_rect',
                cx: rCx,
                cy: rCy,
                rx: estR,
                ry: estR,
                width: rw,
                height: rh,
                cornerRadius: estR,
                rotationDeg: Number(rotDegRaw.toFixed(2)),
                confidence: 0.89,
              };
            }
          }
        }
      }
    }
  }

  return null;
}

/**
 * Optional symmetry snapping for parameterized shapes: snaps near-centered shapes
 * onto detected mirror axes and equalizes mirrored pairs when residual offset <= 3px.
 * Strictly guarded so asymmetric designs are never distorted.
 */
function applySymmetrySnap(
  shapes: PlanarShape[],
  sym: SymmetryReport,
  width: number,
  height: number
): void {
  const snapTol = Math.max(1.5, Math.min(3.5, Math.hypot(width, height) * 0.012));
  if (sym.hasHorizontal) {
    for (const sh of shapes) {
      if (!sh.parameterized) continue;
      if (Math.abs(sh.parameterized.cx - sym.axisX) <= snapTol) {
        sh.parameterized.cx = sym.axisX;
      }
    }
  }
  if (sym.hasVertical) {
    for (const sh of shapes) {
      if (!sh.parameterized) continue;
      if (Math.abs(sh.parameterized.cy - sym.axisY) <= snapTol) {
        sh.parameterized.cy = sym.axisY;
      }
    }
  }
}

function pointInLoop(pt: Point2D, poly: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x,
      yi = poly[i].y;
    const xj = poly[j].x,
      yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function assembleShapesAndExport(
  graph: PlanarGraphData,
  width: number,
  height: number,
  config: VectorizerConfig,
  startTimeMs: number
): {
  shapes: PlanarShape[];
  svg: string;
  dxf: string;
  gapFillerColors: string[];
  topologyReport: VectorGraphTopologyReport;
  symmetryReport: SymmetryReport;
  geometryReport: GeometryReport;
  stats: VectorizeStats;
} {
  const shapes: PlanarShape[] = [];
  const curveCounts: Record<CurvePrimitiveType, number> = {
    line: 0,
    cubic: 0,
    quadratic: 0,
    circular_arc: 0,
    elliptical_arc: 0,
  };

  for (const edge of graph.edges) {
    for (const seg of edge.segments) {
      curveCounts[seg.type]++;
    }
  }

  // Build PlanarShapes with 1 positive outer loop + optional negative hole loops
  let shapeIdCounter = 0;
  for (const [rId, region] of graph.regions.entries()) {
    const loops = graph.loopsByRegion.get(rId) || [];
    if (loops.length === 0) continue;

    // Largest absolute area loop is the positive outer contour
    const sorted = [...loops].sort(
      (a, b) => Math.abs(b.areaSigned) - Math.abs(a.areaSigned)
    );
    const outerLoop = sorted[0];
    const holeLoops = sorted.slice(1);
    const cornerEdited = outerLoop.edgeRefs.some(
      (ref) => graph.edges[ref.edgeId]?.cornerEdited
    );
    const parameterized = cornerEdited
      ? null
      : detectParameterizedShape(outerLoop, graph.edges, holeLoops.length > 0);

    shapes.push({
      id: shapeIdCounter++,
      regionId: rId,
      colorHex: region.colorHex,
      areaPx: region.alphaAreaPx,
      outerLoop,
      holeLoops,
      parameterized,
      parentRegionId: null,
      depth: 0,
    });
  }

  // Compute containment hierarchy for `stacked` mode & ordering
  const outerPolys = new Map<number, Point2D[]>();
  for (const sh of shapes) {
    outerPolys.set(sh.regionId, getLoopPolyline(sh.outerLoop, graph.edges));
  }

  // Sort shapes largest area first
  shapes.sort((a, b) => b.areaPx - a.areaPx);
  for (let i = 0; i < shapes.length; i++) {
    const child = shapes[i];
    const childPoly = outerPolys.get(child.regionId) || [];
    if (childPoly.length === 0) continue;
    const probe =
      graph.regions.get(child.regionId)?.interiorPoint ?? childPoly[0];

    for (let j = i - 1; j >= 0; j--) {
      const parent = shapes[j];
      const b = parent.outerLoop.bbox;
      if (
        probe.x >= b.minX &&
        probe.x <= b.maxX &&
        probe.y >= b.minY &&
        probe.y <= b.maxY
      ) {
        const parentPoly = outerPolys.get(parent.regionId) || [];
        if (pointInLoop(probe, parentPoly)) {
          child.parentRegionId = parent.regionId;
          child.depth = parent.depth + 1;
          break;
        }
      }
    }
  }

  // Order shapes by depth ascending (larger background shapes first, smaller nested shapes on top)
  const orderedShapes = [...shapes].sort(
    (a, b) => a.depth - b.depth || b.areaPx - a.areaPx
  );

  // Validate Vector Graph invariants, build neighbor adjacency map, & classify BG vs internal white
  const topologyReport = validateAndAnalyzeVectorGraph(
    graph.edges,
    orderedShapes,
    width,
    height
  );

  // Quantitative symmetry modeling across Vector Graph faces (diagnostic / optional snap)
  const symmetryReport = analyzeArtworkSymmetry(orderedShapes, width, height);
  const geometryReport = buildGeometryReport(
    orderedShapes,
    symmetryReport,
    width,
    height
  );
  if (config.geometry_edit) {
    applyGeometryOverrides(
      orderedShapes,
      symmetryReport,
      geometryReport,
      width,
      height,
      config.geometry_edit
    );
  } else if (config.processing.symmetry_snap) {
    applySymmetrySnap(orderedShapes, symmetryReport, width, height);
  }
  const symmetrySummary = symmetryReport.summary;

  const pathOpt = config.output.path_optimization ?? 'balanced';
  const decimals = pathOpt === 'minimal' ? 3 : pathOpt === 'aggressive' ? 1 : 2;
  const isPureOutline = config.processing.color_mode === 'pure_outline';
  const outlineStrokeWidth = Math.max(0.5, config.output.outline_stroke_width ?? 1.5);

  // Collect gap filler edges & blended colors
  const gapFillerColorsSet = new Set<string>();
  const gapFillerLines: string[] = [];

  if (
    !isPureOutline &&
    config.output.draw_style === 'fill_shapes' &&
    config.output.gap_filler.enabled
  ) {
    for (const edge of graph.edges) {
      if (
        edge.leftRegion >= 0 &&
        edge.rightRegion >= 0 &&
        edge.avgGapColorHex
      ) {
        const rgba = hexToRgba(edge.avgGapColorHex);
        if (rgba.a === 0) continue;
        const d = edgeToSvgPathD(edge, decimals);
        if (!d) continue;
        const fillHex = edge.avgGapColorHex.slice(0, 7);
        const opacity = rgba.a < 255 ? ` stroke-opacity="${fmt(rgba.a / 255, decimals)}"` : '';
        gapFillerColorsSet.add(edge.avgGapColorHex);
        gapFillerLines.push(
          `    <path d="${d}" fill="none" stroke="${fillHex}"${opacity} stroke-width="${fmt(config.output.gap_filler.stroke_width, decimals)}" stroke-linecap="round" stroke-linejoin="round" />`
        );
      }
    }
  }

  // Generate SVG string
  const svgLines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">`,
  ];

  if (config.output.draw_style === 'stroke_edges') {
    svgLines.push(`  <g id="planar-stroke-edges" fill="none" stroke="#0F172A" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">`);
    for (const edge of graph.edges) {
      const d = edgeToSvgPathD(edge, decimals);
      if (d) {
        svgLines.push(`    <path d="${d}" data-edge-id="${edge.id}" />`);
      }
    }
    svgLines.push(`  </g>`);
  } else {
    if (gapFillerLines.length > 0) {
      svgLines.push(`  <g id="gap-filler">`);
      svgLines.push(...gapFillerLines);
      svgLines.push(`  </g>`);
    }

    svgLines.push(
      `  <g id="vector-shapes" data-stacking="${config.output.shape_stacking}"${isPureOutline ? ' data-color-mode="pure_outline"' : ''}>`
    );

    for (const sh of orderedShapes) {
      const rgba = hexToRgba(sh.colorHex);
      if (rgba.a === 0) continue;
      const colorBase = sh.colorHex.slice(0, 7);
      const opacityAttr =
        rgba.a < 255
          ? ` ${isPureOutline ? 'stroke-opacity' : 'fill-opacity'}="${fmt(rgba.a / 255, decimals)}"`
          : '';
      const paintAttr = isPureOutline
        ? `fill="none" stroke="${colorBase}" stroke-width="${fmt(outlineStrokeWidth, decimals)}" stroke-linecap="round" stroke-linejoin="round"${opacityAttr}`
        : `fill="${colorBase}"${opacityAttr}`;

      // Emit native geometric primitive if parameterized and flatten=false and no holes
      if (
        !config.output.parameterized_shapes.flatten &&
        sh.parameterized &&
        sh.holeLoops.length === 0
      ) {
        const p = sh.parameterized;
        if (p.kind === 'circle') {
          svgLines.push(
            `    <circle cx="${fmt(p.cx, decimals)}" cy="${fmt(p.cy, decimals)}" r="${fmt(p.rx, decimals)}" ${paintAttr} data-shape="${p.kind}" />`
          );
          continue;
        }
        if (p.kind === 'ellipse') {
          const rotAttr =
            Math.abs(p.rotationDeg) >= 0.25
              ? ` transform="rotate(${fmt(p.rotationDeg, 2)} ${fmt(p.cx, decimals)} ${fmt(p.cy, decimals)})"`
              : '';
          svgLines.push(
            `    <ellipse cx="${fmt(p.cx, decimals)}" cy="${fmt(p.cy, decimals)}" rx="${fmt(p.rx, decimals)}" ry="${fmt(p.ry, decimals)}"${rotAttr} ${paintAttr} data-shape="${p.kind}" />`
          );
          continue;
        }
        if (p.kind === 'rounded_rect' && p.width && p.height) {
          const x = p.cx - p.width * 0.5;
          const y = p.cy - p.height * 0.5;
          const rAttr =
            p.cornerRadius && p.cornerRadius > 0.5
              ? ` rx="${fmt(p.cornerRadius, decimals)}" ry="${fmt(p.cornerRadius, decimals)}"`
              : '';
          const rotAttr =
            Math.abs(p.rotationDeg) >= 0.25
              ? ` transform="rotate(${fmt(p.rotationDeg, 2)} ${fmt(p.cx, decimals)} ${fmt(p.cy, decimals)})"`
              : '';
          svgLines.push(
            `    <rect x="${fmt(x, decimals)}" y="${fmt(y, decimals)}" width="${fmt(p.width, decimals)}" height="${fmt(p.height, decimals)}"${rAttr}${rotAttr} ${paintAttr} data-shape="${p.kind}" />`
          );
          continue;
        }
      }

      const outerD = loopToSvgPathD(sh.outerLoop, graph.edges, decimals);
      if (!outerD) continue;

      if (
        (isPureOutline || config.output.shape_stacking === 'cutouts') &&
        sh.holeLoops.length > 0
      ) {
        const holeDs = sh.holeLoops
          .map((h) => loopToSvgPathD(h, graph.edges, decimals))
          .filter(Boolean);
        const combinedD = [outerD, ...holeDs].join(' ');
        svgLines.push(
          `    <path d="${combinedD}" ${paintAttr}${isPureOutline ? '' : ' fill-rule="evenodd"'} />`
        );
      } else {
        svgLines.push(
          `    <path d="${outerD}" ${paintAttr} />`
        );
      }
    }
    svgLines.push(`  </g>`);
  }

  svgLines.push(`</svg>`);
  const svg = svgLines.join('\n');

  // Generate DXF output with adaptive Bezier/arc sampling precision
  const dxf = generateDxf(
    graph.edges,
    height,
    config.output.dxf.compatibility_level,
    config.curve_error_tolerance
  );

  // Stats
  const parameterizedBreakdown: VectorizeStats['parameterizedBreakdown'] = {};
  let parameterizedCount = 0;
  let holeLoops = 0;

  for (const sh of orderedShapes) {
    holeLoops += sh.holeLoops.length;
    if (sh.parameterized) {
      parameterizedCount++;
      parameterizedBreakdown[sh.parameterized.kind] =
        (parameterizedBreakdown[sh.parameterized.kind] || 0) + 1;
    }
  }

  const endTimeMs =
    typeof performance !== 'undefined' ? performance.now() : Date.now();

  const stats: VectorizeStats = {
    width,
    height,
    detectedColors: new Set(orderedShapes.map((s) => s.colorHex)).size,
    outputShapes: orderedShapes.length,
    holeLoops,
    planarEdges: graph.edges.length,
    vertices: graph.vertexCount,
    sharpCorners: graph.sharpCorners,
    smoothNodes: graph.smoothNodes,
    removedNoiseShapes: graph.removedNoiseShapes,
    parameterizedCount,
    parameterizedBreakdown,
    curveCounts,
    symmetrySummary,
    processingTimeMs: Math.max(1, Math.round(endTimeMs - startTimeMs)),
    svgByteSize: new Blob([svg]).size,
  };

  return {
    shapes: orderedShapes,
    svg,
    dxf,
    gapFillerColors: Array.from(gapFillerColorsSet),
    topologyReport,
    symmetryReport,
    geometryReport,
    stats,
  };
}

function analyzeSymmetry(
  shapes: PlanarShape[],
  width: number,
  height: number
): string {
  if (shapes.length === 0) return 'Tidak ada bentuk terdeteksi';
  const cx = width * 0.5;
  const cy = height * 0.5;

  let mirrorXMatches = 0;
  let mirrorYMatches = 0;
  let totalChecked = 0;

  for (const sh of shapes) {
    const b = sh.outerLoop.bbox;
    const scx = (b.minX + b.maxX) * 0.5;
    const scy = (b.minY + b.maxY) * 0.5;
    totalChecked++;

    const mirroredX = 2 * cx - scx;
    const mirroredY = 2 * cy - scy;

    if (
      shapes.some((other) => {
        const ob = other.outerLoop.bbox;
        const ocx = (ob.minX + ob.maxX) * 0.5;
        const ocy = (ob.minY + ob.maxY) * 0.5;
        return (
          Math.abs(ocx - mirroredX) < width * 0.06 &&
          Math.abs(ocy - scy) < height * 0.06
        );
      })
    ) {
      mirrorXMatches++;
    }

    if (
      shapes.some((other) => {
        const ob = other.outerLoop.bbox;
        const ocx = (ob.minX + ob.maxX) * 0.5;
        const ocy = (ob.minY + ob.maxY) * 0.5;
        return (
          Math.abs(ocx - scx) < width * 0.06 &&
          Math.abs(ocy - mirroredY) < height * 0.06
        );
      })
    ) {
      mirrorYMatches++;
    }
  }

  const hasMirrorX = totalChecked > 0 && mirrorXMatches / totalChecked >= 0.7;
  const hasMirrorY = totalChecked > 0 && mirrorYMatches / totalChecked >= 0.7;
  const hasRadial = shapes.some((s) => s.parameterized?.kind === 'star' || s.parameterized?.kind === 'circle');

  if (hasMirrorX && hasMirrorY) return 'Simetri Cermin Ganda (X & Y) + Rotasional';
  if (hasMirrorX) return 'Simetri Cermin Horizontal (Sumbu Y)';
  if (hasMirrorY) return 'Simetri Cermin Vertikal (Sumbu X)';
  if (hasRadial) return 'Simetri Rotasional Lokal pada Primitif';
  return 'Komposisi Asimetris Organik';
}

function sampleQuadraticAdaptive(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  tol: number,
  depth = 0
): Point2D[] {
  const dist = pointSegmentDistance(p1, p0, p2);
  if (depth >= 8 || (dist <= tol && depth >= 1)) {
    return [p0, p2];
  }
  const p01 = { x: (p0.x + p1.x) * 0.5, y: (p0.y + p1.y) * 0.5 };
  const p12 = { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };
  const p012 = { x: (p01.x + p12.x) * 0.5, y: (p01.y + p12.y) * 0.5 };
  const left = sampleQuadraticAdaptive(p0, p01, p012, tol, depth + 1);
  const right = sampleQuadraticAdaptive(p012, p12, p2, tol, depth + 1);
  return [...left.slice(0, -1), ...right];
}

function sampleCubicAdaptive(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  tol: number,
  depth = 0
): Point2D[] {
  const d1 = pointSegmentDistance(p1, p0, p3);
  const d2 = pointSegmentDistance(p2, p0, p3);
  if (depth >= 8 || (Math.max(d1, d2) <= tol && depth >= 1)) {
    return [p0, p3];
  }
  const p01 = { x: (p0.x + p1.x) * 0.5, y: (p0.y + p1.y) * 0.5 };
  const p12 = { x: (p1.x + p2.x) * 0.5, y: (p1.y + p2.y) * 0.5 };
  const p23 = { x: (p2.x + p3.x) * 0.5, y: (p2.y + p3.y) * 0.5 };
  const p012 = { x: (p01.x + p12.x) * 0.5, y: (p01.y + p12.y) * 0.5 };
  const p123 = { x: (p12.x + p23.x) * 0.5, y: (p12.y + p23.y) * 0.5 };
  const p0123 = { x: (p012.x + p123.x) * 0.5, y: (p012.y + p123.y) * 0.5 };
  const left = sampleCubicAdaptive(p0, p01, p012, p0123, tol, depth + 1);
  const right = sampleCubicAdaptive(p0123, p123, p23, p3, tol, depth + 1);
  return [...left.slice(0, -1), ...right];
}

function pointSegmentDistance(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
  return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
}

function sampleCircularArcAdaptive(
  seg: Extract<CurveSegment, { type: 'circular_arc' }>,
  tol: number
): Point2D[] {
  const a0 = Math.atan2(seg.p0.y - seg.cy, seg.p0.x - seg.cx);
  const a1 = Math.atan2(seg.p1.y - seg.cy, seg.p1.x - seg.cx);
  let delta = a1 - a0;
  if (seg.sweep === 1 && delta < 0) delta += Math.PI * 2;
  if (seg.sweep === 0 && delta > 0) delta -= Math.PI * 2;
  if (seg.largeArc === 1 && Math.abs(delta) < Math.PI) {
    delta += seg.sweep === 1 ? Math.PI * 2 : -Math.PI * 2;
  }
  const r = Math.max(0.5, seg.r);
  const maxStepAngle = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - Math.min(r * 0.5, tol) / r)));
  const steps = Math.max(
    4,
    Math.min(128, Math.ceil(Math.abs(delta) / Math.max(0.05, maxStepAngle)))
  );
  const pts: Point2D[] = [seg.p0];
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

function sampleEllipticalArcAdaptive(
  seg: Extract<CurveSegment, { type: 'elliptical_arc' }>,
  tol: number
): Point2D[] {
  const { p0, p1, largeArc, sweep } = seg;
  let rx = Math.abs(seg.rx);
  let ry = Math.abs(seg.ry);
  if (rx < 1e-4 || ry < 1e-4) return [p0, p1];
  const phi = (seg.xAxisRotation * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (p0.x - p1.x) * 0.5;
  const dy2 = (p0.y - p1.y) * 0.5;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }

  const rxSq = rx * rx;
  const rySq = ry * ry;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;
  const denom = rxSq * y1pSq + rySq * x1pSq;
  const num = Math.max(0, rxSq * rySq - denom);
  const factor = denom > 1e-9 ? Math.sqrt(num / denom) * (largeArc === sweep ? -1 : 1) : 0;

  const cxp = factor * ((rx * y1p) / ry);
  const cyp = factor * (-(ry * x1p) / rx);

  const cx = cosPhi * cxp - sinPhi * cyp + (p0.x + p1.x) * 0.5;
  const cy = sinPhi * cxp + cosPhi * cyp + (p0.y + p1.y) * 0.5;

  const vecAngle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const ratio = len > 1e-9 ? Math.max(-1, Math.min(1, dot / len)) : 1;
    const sign = ux * vy - uy * vx < 0 ? -1 : 1;
    return sign * Math.acos(ratio);
  };

  const theta1 = vecAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dTheta = vecAngle(
    (x1p - cxp) / rx,
    (y1p - cyp) / ry,
    (-x1p - cxp) / rx,
    (-y1p - cyp) / ry
  );
  if (sweep === 0 && dTheta > 0) dTheta -= Math.PI * 2;
  if (sweep === 1 && dTheta < 0) dTheta += Math.PI * 2;

  const maxR = Math.max(1, rx, ry);
  const maxStepAngle = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - Math.min(maxR * 0.5, tol) / maxR)));
  const steps = Math.max(
    4,
    Math.min(128, Math.ceil(Math.abs(dTheta) / Math.max(0.05, maxStepAngle)))
  );

  const pts: Point2D[] = [p0];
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
  return pts;
}

const DXF_DEDUPE_TOL = 0.01;

function dxfPtNear(a: Point2D, b: Point2D, tol = DXF_DEDUPE_TOL): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) <= tol;
}

function dxfNumNear(a: number, b: number, tol = DXF_DEDUPE_TOL): boolean {
  return Math.abs(a - b) <= tol;
}

function dxfAngle180Near(a: number, b: number, tol = DXF_DEDUPE_TOL): boolean {
  const diff = Math.abs((((a - b) % 180) + 180) % 180);
  return Math.min(diff, 180 - diff) <= tol;
}

function getDxfSegmentEnd(seg: CurveSegment): Point2D {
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

function dxfSegmentsMatch(a: CurveSegment, b: CurveSegment, tol = DXF_DEDUPE_TOL): boolean {
  if (a.type !== b.type) return false;
  switch (a.type) {
    case 'line': {
      const bb = b as typeof a;
      return (
        (dxfPtNear(a.p0, bb.p0, tol) && dxfPtNear(a.p1, bb.p1, tol)) ||
        (dxfPtNear(a.p0, bb.p1, tol) && dxfPtNear(a.p1, bb.p0, tol))
      );
    }
    case 'quadratic': {
      const bb = b as typeof a;
      return (
        dxfPtNear(a.p1, bb.p1, tol) &&
        ((dxfPtNear(a.p0, bb.p0, tol) && dxfPtNear(a.p2, bb.p2, tol)) ||
          (dxfPtNear(a.p0, bb.p2, tol) && dxfPtNear(a.p2, bb.p0, tol)))
      );
    }
    case 'cubic': {
      const bb = b as typeof a;
      return (
        (dxfPtNear(a.p0, bb.p0, tol) &&
          dxfPtNear(a.p1, bb.p1, tol) &&
          dxfPtNear(a.p2, bb.p2, tol) &&
          dxfPtNear(a.p3, bb.p3, tol)) ||
        (dxfPtNear(a.p0, bb.p3, tol) &&
          dxfPtNear(a.p1, bb.p2, tol) &&
          dxfPtNear(a.p2, bb.p1, tol) &&
          dxfPtNear(a.p3, bb.p0, tol))
      );
    }
    case 'circular_arc': {
      const bb = b as typeof a;
      if (
        !dxfNumNear(a.cx, bb.cx, tol) ||
        !dxfNumNear(a.cy, bb.cy, tol) ||
        !dxfNumNear(a.r, bb.r, tol) ||
        a.largeArc !== bb.largeArc
      ) {
        return false;
      }
      return (
        (dxfPtNear(a.p0, bb.p0, tol) &&
          dxfPtNear(a.p1, bb.p1, tol) &&
          a.sweep === bb.sweep) ||
        (dxfPtNear(a.p0, bb.p1, tol) &&
          dxfPtNear(a.p1, bb.p0, tol) &&
          a.sweep !== bb.sweep)
      );
    }
    case 'elliptical_arc': {
      const bb = b as typeof a;
      if (
        !dxfNumNear(a.rx, bb.rx, tol) ||
        !dxfNumNear(a.ry, bb.ry, tol) ||
        !dxfAngle180Near(a.xAxisRotation, bb.xAxisRotation, tol) ||
        a.largeArc !== bb.largeArc
      ) {
        return false;
      }
      return (
        (dxfPtNear(a.p0, bb.p0, tol) &&
          dxfPtNear(a.p1, bb.p1, tol) &&
          a.sweep === bb.sweep) ||
        (dxfPtNear(a.p0, bb.p1, tol) &&
          dxfPtNear(a.p1, bb.p0, tol) &&
          a.sweep !== bb.sweep)
      );
    }
  }
}

function createDxfSegmentDeduplicator(tol = DXF_DEDUPE_TOL): (seg: CurveSegment) => boolean {
  const buckets = new Map<string, CurveSegment[]>();
  const key = (cx: number, cy: number, type: CurveSegment['type']) =>
    `${type}:${cx},${cy}`;

  return (seg: CurveSegment): boolean => {
    const end = getDxfSegmentEnd(seg);
    const gx = Math.floor(((seg.p0.x + end.x) * 0.5) / 1);
    const gy = Math.floor(((seg.p0.y + end.y) * 0.5) / 1);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = buckets.get(key(gx + dx, gy + dy, seg.type));
        if (!list) continue;
        for (const existing of list) {
          if (dxfSegmentsMatch(existing, seg, tol)) {
            return true;
          }
        }
      }
    }

    const homeKey = key(gx, gy, seg.type);
    const home = buckets.get(homeKey);
    if (home) {
      home.push(seg);
    } else {
      buckets.set(homeKey, [seg]);
    }
    return false;
  };
}

export function generateDxf(
  edges: PlanarEdge[],
  canvasHeight: number,
  level: DxfCompatibilityLevel,
  curveErrorTolerance = 0.45
): string {
  const acadVer =
    level === 'R12' ? 'AC1009' : level === 'R2000' ? 'AC1015' : 'AC1032';
  const lines: string[] = [
    '0',
    'SECTION',
    '2',
    'HEADER',
    '9',
    '$ACADVER',
    '1',
    acadVer,
    '0',
    'ENDSEC',
    '0',
    'SECTION',
    '2',
    'ENTITIES',
  ];

  // DXF Y-axis points up, so invert canvasHeight - y
  const fy = (y: number) => fmt(canvasHeight - y, 3);
  const fx = (x: number) => fmt(x, 3);
  const dxfTol = Math.max(0.03, Math.min(0.25, curveErrorTolerance * 0.3));
  const isDuplicateSegment = createDxfSegmentDeduplicator(DXF_DEDUPE_TOL);

  const pushPolylineAsLines = (pts: Point2D[], dedupeSteps = false) => {
    for (let i = 0; i < pts.length - 1; i++) {
      if (Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y) < 1e-4) {
        continue;
      }
      if (
        dedupeSteps &&
        isDuplicateSegment({ type: 'line', p0: pts[i], p1: pts[i + 1] })
      ) {
        continue;
      }
      lines.push(
        '0',
        'LINE',
        '8',
        '0',
        '10',
        fx(pts[i].x),
        '20',
        fy(pts[i].y),
        '11',
        fx(pts[i + 1].x),
        '21',
        fy(pts[i + 1].y)
      );
    }
  };

  for (const edge of edges) {
    if (level === 'R12') {
      if (edge.segments.length > 0) {
        for (const seg of edge.segments) {
          if (isDuplicateSegment(seg)) continue;
          switch (seg.type) {
            case 'line':
              pushPolylineAsLines([seg.p0, seg.p1]);
              break;
            case 'quadratic':
              pushPolylineAsLines(
                sampleQuadraticAdaptive(seg.p0, seg.p1, seg.p2, dxfTol)
              );
              break;
            case 'cubic':
              pushPolylineAsLines(
                sampleCubicAdaptive(seg.p0, seg.p1, seg.p2, seg.p3, dxfTol)
              );
              break;
            case 'circular_arc':
              pushPolylineAsLines(sampleCircularArcAdaptive(seg, dxfTol));
              break;
            case 'elliptical_arc':
              pushPolylineAsLines(sampleEllipticalArcAdaptive(seg, dxfTol));
              break;
          }
        }
      } else {
        pushPolylineAsLines(edge.simplifiedPoints, true);
      }
    } else {
      for (const seg of edge.segments) {
        if (isDuplicateSegment(seg)) continue;
        if (seg.type === 'circular_arc') {
          const a0 =
            (Math.atan2(
              canvasHeight - seg.p0.y - (canvasHeight - seg.cy),
              seg.p0.x - seg.cx
            ) *
              180) /
            Math.PI;
          const a1 =
            (Math.atan2(
              canvasHeight - seg.p1.y - (canvasHeight - seg.cy),
              seg.p1.x - seg.cx
            ) *
              180) /
            Math.PI;
          // DXF ARC always sweeps counterclockwise in Y-up coordinates.
          // SVG sweep=1 (clockwise in Y-down) maps to CW in Y-up when Y is negated via atan2(cy-y, x-cx),
          // so start/end angles swap when sweep===1.
          const startDeg = ((seg.sweep === 1 ? a1 : a0) + 360) % 360;
          const endDeg = ((seg.sweep === 1 ? a0 : a1) + 360) % 360;
          lines.push(
            '0',
            'ARC',
            '8',
            '0',
            '10',
            fx(seg.cx),
            '20',
            fy(seg.cy),
            '40',
            fx(seg.r),
            '50',
            fmt(startDeg, 3),
            '51',
            fmt(endDeg, 3)
          );
        } else if (seg.type === 'cubic') {
          pushPolylineAsLines(
            sampleCubicAdaptive(seg.p0, seg.p1, seg.p2, seg.p3, dxfTol)
          );
        } else if (seg.type === 'quadratic') {
          pushPolylineAsLines(
            sampleQuadraticAdaptive(seg.p0, seg.p1, seg.p2, dxfTol)
          );
        } else if (seg.type === 'elliptical_arc') {
          pushPolylineAsLines(sampleEllipticalArcAdaptive(seg, dxfTol));
        } else {
          pushPolylineAsLines([seg.p0, seg.p1]);
        }
      }
    }
  }

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n');
}
