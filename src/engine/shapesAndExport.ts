import { PlanarGraphData } from './planarGraph';
import { hexToRgba } from './quantize';
import {
  CurvePrimitiveType,
  CurveSegment,
  DxfCompatibilityLevel,
  ParameterizedShapeMeta,
  PlanarEdge,
  PlanarLoop,
  PlanarShape,
  Point2D,
  VectorizerConfig,
  VectorizeStats,
} from './types';

function fmt(n: number): string {
  const rounded = Math.round(n * 100) / 100;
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

export function loopToSvgPathD(loop: PlanarLoop, edges: PlanarEdge[]): string {
  const segs: CurveSegment[] = [];
  for (const ref of loop.edgeRefs) {
    const edge = edges[ref.edgeId];
    const edgeSegs = ref.reversed
      ? [...edge.segments].reverse().map(reverseCurveSegment)
      : edge.segments;
    segs.push(...edgeSegs);
  }
  if (segs.length === 0) return '';

  const parts: string[] = [`M ${fmt(segs[0].p0.x)} ${fmt(segs[0].p0.y)}`];
  for (const s of segs) {
    switch (s.type) {
      case 'line':
        parts.push(`L ${fmt(s.p1.x)} ${fmt(s.p1.y)}`);
        break;
      case 'quadratic':
        parts.push(
          `Q ${fmt(s.p1.x)} ${fmt(s.p1.y)} ${fmt(s.p2.x)} ${fmt(s.p2.y)}`
        );
        break;
      case 'cubic':
        parts.push(
          `C ${fmt(s.p1.x)} ${fmt(s.p1.y)} ${fmt(s.p2.x)} ${fmt(s.p2.y)} ${fmt(s.p3.x)} ${fmt(s.p3.y)}`
        );
        break;
      case 'circular_arc':
        parts.push(
          `A ${fmt(s.r)} ${fmt(s.r)} 0 ${s.largeArc} ${s.sweep} ${fmt(s.p1.x)} ${fmt(s.p1.y)}`
        );
        break;
      case 'elliptical_arc':
        parts.push(
          `A ${fmt(s.rx)} ${fmt(s.ry)} ${fmt(s.xAxisRotation)} ${s.largeArc} ${s.sweep} ${fmt(s.p1.x)} ${fmt(s.p1.y)}`
        );
        break;
    }
  }
  parts.push('Z');
  return parts.join(' ');
}

export function edgeToSvgPathD(edge: PlanarEdge): string {
  if (edge.segments.length === 0) return '';
  const parts: string[] = [
    `M ${fmt(edge.segments[0].p0.x)} ${fmt(edge.segments[0].p0.y)}`,
  ];
  for (const s of edge.segments) {
    switch (s.type) {
      case 'line':
        parts.push(`L ${fmt(s.p1.x)} ${fmt(s.p1.y)}`);
        break;
      case 'quadratic':
        parts.push(
          `Q ${fmt(s.p1.x)} ${fmt(s.p1.y)} ${fmt(s.p2.x)} ${fmt(s.p2.y)}`
        );
        break;
      case 'cubic':
        parts.push(
          `C ${fmt(s.p1.x)} ${fmt(s.p1.y)} ${fmt(s.p2.x)} ${fmt(s.p2.y)} ${fmt(s.p3.x)} ${fmt(s.p3.y)}`
        );
        break;
      case 'circular_arc':
        parts.push(
          `A ${fmt(s.r)} ${fmt(s.r)} 0 ${s.largeArc} ${s.sweep} ${fmt(s.p1.x)} ${fmt(s.p1.y)}`
        );
        break;
      case 'elliptical_arc':
        parts.push(
          `A ${fmt(s.rx)} ${fmt(s.ry)} ${fmt(s.xAxisRotation)} ${s.largeArc} ${s.sweep} ${fmt(s.p1.x)} ${fmt(s.p1.y)}`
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
  if (pts.length >= 6) {
    const densePts = sampleLoopDensePoints(loop, edges);
    const evalPts = densePts.length >= 8 ? densePts : pts;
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

    const aspect = Math.min(dw, dh) / Math.max(dw, dh);
    if (maxEllErr < 0.042 && Math.abs(fillRatio - Math.PI / 4) < 0.048) {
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
              Math.max(2, Math.sqrt((bboxArea - area) / (4 - Math.PI)))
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

  return null;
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
    const parameterized = detectParameterizedShape(
      outerLoop,
      graph.edges,
      holeLoops.length > 0
    );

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

  // Detect mirror / rotational symmetry hints across centroids
  const symmetrySummary = analyzeSymmetry(orderedShapes, width, height);

  // Collect gap filler edges & blended colors
  const gapFillerColorsSet = new Set<string>();
  const gapFillerLines: string[] = [];

  if (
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
        const d = edgeToSvgPathD(edge);
        if (!d) continue;
        const fillHex = edge.avgGapColorHex.slice(0, 7);
        const opacity = rgba.a < 255 ? ` stroke-opacity="${fmt(rgba.a / 255)}"` : '';
        gapFillerColorsSet.add(edge.avgGapColorHex);
        gapFillerLines.push(
          `    <path d="${d}" fill="none" stroke="${fillHex}"${opacity} stroke-width="${fmt(config.output.gap_filler.stroke_width)}" stroke-linecap="round" stroke-linejoin="round" />`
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
      const d = edgeToSvgPathD(edge);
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
      `  <g id="vector-shapes" data-stacking="${config.output.shape_stacking}">`
    );

    for (const sh of orderedShapes) {
      const rgba = hexToRgba(sh.colorHex);
      if (rgba.a === 0) continue;
      const fill = sh.colorHex.slice(0, 7);
      const opacityAttr =
        rgba.a < 255 ? ` fill-opacity="${fmt(rgba.a / 255)}"` : '';

      // Emit native geometric primitive if parameterized and flatten=false and no holes
      if (
        !config.output.parameterized_shapes.flatten &&
        sh.parameterized &&
        sh.holeLoops.length === 0
      ) {
        const p = sh.parameterized;
        if (p.kind === 'circle') {
          svgLines.push(
            `    <circle cx="${fmt(p.cx)}" cy="${fmt(p.cy)}" r="${fmt(p.rx)}" fill="${fill}"${opacityAttr} data-shape="${p.kind}" />`
          );
          continue;
        }
        if (p.kind === 'ellipse') {
          svgLines.push(
            `    <ellipse cx="${fmt(p.cx)}" cy="${fmt(p.cy)}" rx="${fmt(p.rx)}" ry="${fmt(p.ry)}" fill="${fill}"${opacityAttr} data-shape="${p.kind}" />`
          );
          continue;
        }
        if (p.kind === 'rounded_rect' && p.width && p.height) {
          const x = p.cx - p.width * 0.5;
          const y = p.cy - p.height * 0.5;
          const rAttr =
            p.cornerRadius && p.cornerRadius > 0.5
              ? ` rx="${fmt(p.cornerRadius)}" ry="${fmt(p.cornerRadius)}"`
              : '';
          svgLines.push(
            `    <rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(p.width)}" height="${fmt(p.height)}"${rAttr} fill="${fill}"${opacityAttr} data-shape="${p.kind}" />`
          );
          continue;
        }
      }

      const outerD = loopToSvgPathD(sh.outerLoop, graph.edges);
      if (!outerD) continue;

      if (
        config.output.shape_stacking === 'cutouts' &&
        sh.holeLoops.length > 0
      ) {
        const holeDs = sh.holeLoops
          .map((h) => loopToSvgPathD(h, graph.edges))
          .filter(Boolean);
        const combinedD = [outerD, ...holeDs].join(' ');
        svgLines.push(
          `    <path d="${combinedD}" fill="${fill}"${opacityAttr} fill-rule="evenodd" />`
        );
      } else {
        svgLines.push(
          `    <path d="${outerD}" fill="${fill}"${opacityAttr} />`
        );
      }
    }
    svgLines.push(`  </g>`);
  }

  svgLines.push(`</svg>`);
  const svg = svgLines.join('\n');

  // Generate DXF output
  const dxf = generateDxf(
    graph.edges,
    height,
    config.output.dxf.compatibility_level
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

function generateDxf(
  edges: PlanarEdge[],
  canvasHeight: number,
  level: DxfCompatibilityLevel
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
  const fy = (y: number) => fmt(canvasHeight - y);

  for (const edge of edges) {
    if (level === 'R12') {
      // R12 prefers flat LINE / POLYLINE segments
      const pts = edge.simplifiedPoints;
      for (let i = 0; i < pts.length - 1; i++) {
        lines.push(
          '0',
          'LINE',
          '8',
          '0',
          '10',
          fmt(pts[i].x),
          '20',
          fy(pts[i].y),
          '11',
          fmt(pts[i + 1].x),
          '21',
          fy(pts[i + 1].y)
        );
      }
    } else {
      for (const seg of edge.segments) {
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
          lines.push(
            '0',
            'ARC',
            '8',
            '0',
            '10',
            fmt(seg.cx),
            '20',
            fy(seg.cy),
            '40',
            fmt(seg.r),
            '50',
            fmt((a0 + 360) % 360),
            '51',
            fmt((a1 + 360) % 360)
          );
        } else {
          // Sample cubic/quadratic/elliptical or direct line
          const p1 =
            seg.type === 'line'
              ? seg.p1
              : seg.type === 'quadratic'
                ? seg.p2
                : seg.type === 'cubic'
                  ? seg.p3
                  : seg.p1;
          lines.push(
            '0',
            'LINE',
            '8',
            '0',
            '10',
            fmt(seg.p0.x),
            '20',
            fy(seg.p0.y),
            '11',
            fmt(p1.x),
            '21',
            fy(p1.y)
          );
        }
      }
    }
  }

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return lines.join('\n');
}
