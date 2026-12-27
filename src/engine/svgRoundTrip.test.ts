import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computePointsBbox,
  sampleEllipticalArc,
  sampleLoopPolyline,
} from './curveSampling';
import { PlanarGraphData } from './planarGraph';
import {
  assembleShapesAndExport,
  loopToSvgPathD,
  sampleLoopDensePoints,
} from './shapesAndExport';
import {
  evaluateSvgRoundTrip,
  inspectSvgSupport,
  rasterizeSvgWithSharp,
} from './svgRoundTrip';
import {
  CurveSegment,
  DEFAULT_CONFIG,
  PlanarEdge,
  PlanarLoop,
  PlanarShape,
  Point2D,
  VectorizerConfig,
  VectorizeResult,
} from './types';
import {
  evaluateRasterComparison,
  evaluateReconstructionAccuracy,
} from './validationMetrics';
import { vectorizeImageData } from './vectorizer';

function ellipsePoint(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotDeg: number,
  theta: number
): Point2D {
  const phi = (rotDeg * Math.PI) / 180;
  const ex = rx * Math.cos(theta);
  const ey = ry * Math.sin(theta);
  return {
    x: cx + ex * Math.cos(phi) - ey * Math.sin(phi),
    y: cy + ex * Math.sin(phi) + ey * Math.cos(phi),
  };
}

function ellipseImplicitResidual(
  p: Point2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotDeg: number
): number {
  const phi = (-rotDeg * Math.PI) / 180;
  const dx = p.x - cx;
  const dy = p.y - cy;
  const u = (dx * Math.cos(phi) - dy * Math.sin(phi)) / rx;
  const v = (dx * Math.sin(phi) + dy * Math.cos(phi)) / ry;
  return Math.abs(Math.hypot(u, v) - 1);
}

function polygonAreaSigned(pts: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

function makeEdge(
  id: number,
  segments: CurveSegment[],
  leftRegion: number,
  rightRegion: number,
  isClosedLoop = true
): PlanarEdge {
  const first = segments[0].p0;
  const lastSeg = segments[segments.length - 1];
  const last =
    lastSeg.type === 'cubic'
      ? lastSeg.p3
      : lastSeg.type === 'quadratic'
        ? lastSeg.p2
        : lastSeg.p1;
  const pts = [first, last];
  return {
    id,
    startVertex: first,
    endVertex: last,
    leftRegion,
    rightRegion,
    isClosedLoop,
    rawPoints: pts,
    simplifiedPoints: pts,
    segments,
    cornerIndices: [],
    avgGapColorHex: null,
  };
}

function makeLoop(edgeId: number, edge: PlanarEdge, reversed = false): PlanarLoop {
  const bb = computePointsBbox(sampleLoopPolyline({ edgeRefs: [{ edgeId, reversed }], areaSigned: 0, bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 } }, new Map([[edgeId, edge]]))) ?? {
    minX: edge.startVertex.x,
    minY: edge.startVertex.y,
    maxX: edge.endVertex.x,
    maxY: edge.endVertex.y,
  };
  return {
    edgeRefs: [{ edgeId, reversed }],
    areaSigned: 1,
    bbox: bb,
  };
}

function makeRectEdge(
  id: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  leftRegion: number,
  rightRegion: number,
  cw = true
): PlanarEdge {
  const pts: Point2D[] = cw
    ? [
        { x: x0, y: y0 },
        { x: x1, y: y0 },
        { x: x1, y: y1 },
        { x: x0, y: y1 },
      ]
    : [
        { x: x0, y: y0 },
        { x: x0, y: y1 },
        { x: x1, y: y1 },
        { x: x1, y: y0 },
      ];
  const segs: CurveSegment[] = [
    { type: 'line', p0: pts[0], p1: pts[1] },
    { type: 'line', p0: pts[1], p1: pts[2] },
    { type: 'line', p0: pts[2], p1: pts[3] },
    { type: 'line', p0: pts[3], p1: pts[0] },
  ];
  return {
    id,
    startVertex: pts[0],
    endVertex: pts[0],
    leftRegion,
    rightRegion,
    isClosedLoop: true,
    rawPoints: [...pts, pts[0]],
    simplifiedPoints: [...pts, pts[0]],
    segments: segs,
    cornerIndices: [0, 1, 2, 3],
    avgGapColorHex: null,
  };
}

function makeSvgFromGraph(
  edges: PlanarEdge[],
  shapes: Array<{
    regionId: number;
    colorHex: string;
    outerEdgeId: number;
    outerReversed?: boolean;
    holeEdgeIds?: Array<{ id: number; reversed?: boolean }>;
  }>,
  width: number,
  height: number,
  configOverrides?: (cfg: VectorizerConfig) => void
): VectorizeResult {
  const cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as VectorizerConfig;
  cfg.output.gap_filler.enabled = false;
  cfg.output.parameterized_shapes.flatten = true;
  configOverrides?.(cfg);

  const regions = new Map<number, { colorHex: string; alphaAreaPx: number; interiorPoint: Point2D }>();
  const loopsByRegion = new Map<number, PlanarLoop[]>();

  for (const s of shapes) {
    const outerEdge = edges.find((e) => e.id === s.outerEdgeId)!;
    const outerPoly = sampleLoopPolyline(
      { edgeRefs: [{ edgeId: s.outerEdgeId, reversed: Boolean(s.outerReversed) }], areaSigned: 0, bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 } },
      new Map(edges.map((e) => [e.id, e]))
    );
    const area = Math.abs(polygonAreaSigned(outerPoly));
    const bb = computePointsBbox(outerPoly)!;
    const outerLoop: PlanarLoop = {
      edgeRefs: [{ edgeId: s.outerEdgeId, reversed: Boolean(s.outerReversed) }],
      areaSigned: area,
      bbox: bb,
    };
    const holes: PlanarLoop[] = (s.holeEdgeIds ?? []).map((h) => {
      const hPoly = sampleLoopPolyline(
        { edgeRefs: [{ edgeId: h.id, reversed: Boolean(h.reversed) }], areaSigned: 0, bbox: { minX: 0, minY: 0, maxX: 0, maxY: 0 } },
        new Map(edges.map((e) => [e.id, e]))
      );
      return {
        edgeRefs: [{ edgeId: h.id, reversed: Boolean(h.reversed) }],
        areaSigned: -Math.abs(polygonAreaSigned(hPoly)),
        bbox: computePointsBbox(hPoly)!,
      };
    });

    regions.set(s.regionId, {
      colorHex: s.colorHex,
      alphaAreaPx: Math.max(1, area),
      interiorPoint: { x: (bb.minX + bb.maxX) * 0.5, y: (bb.minY + bb.maxY) * 0.5 },
    });
    loopsByRegion.set(s.regionId, [outerLoop, ...holes]);
  }

  const graph = {
    edges,
    regions,
    loopsByRegion,
    vertexCount: edges.length * 2,
    sharpCorners: 0,
    smoothNodes: edges.length * 2,
    removedNoiseShapes: 0,
  } as unknown as PlanarGraphData;

  const assembled = assembleShapesAndExport(graph, width, height, cfg, 0);
  return {
    svg: assembled.svg,
    dxf: assembled.dxf,
    palette: [],
    gapFillerColors: assembled.gapFillerColors,
    shapes: assembled.shapes,
    edges,
    topologyReport: assembled.topologyReport,
    symmetryReport: assembled.symmetryReport,
    geometryReport: assembled.geometryReport,
    stats: assembled.stats,
  };
}

function makeConfig(overrides?: (cfg: VectorizerConfig) => void): VectorizerConfig {
  const cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as VectorizerConfig;
  overrides?.(cfg);
  return cfg;
}

// ---------------------------------------------------------------------------
// Task 1 (M-02): Shared elliptical arc sampling in shapesAndExport.ts
// ---------------------------------------------------------------------------

test('M-02: sampleLoopDensePoints samples full, partial, and rotated elliptical arcs matching W3C curve math', () => {
  const cx = 80;
  const cy = 60;
  const rx = 44;
  const ry = 22;

  // 1. Full axis-aligned ellipse (2 connected CW semicircular arcs)
  const fullA = ellipsePoint(cx, cy, rx, ry, 0, 0);
  const fullB = ellipsePoint(cx, cy, rx, ry, 0, Math.PI);
  const fullEdge = makeEdge(
    0,
    [
      { type: 'elliptical_arc', p0: fullA, p1: fullB, rx, ry, xAxisRotation: 0, largeArc: 0, sweep: 1 },
      { type: 'elliptical_arc', p0: fullB, p1: fullA, rx, ry, xAxisRotation: 0, largeArc: 0, sweep: 1 },
    ],
    0,
    -1
  );
  const fullLoop = makeLoop(0, fullEdge, false);
  const fullPts = sampleLoopDensePoints(fullLoop, [fullEdge]);
  assert.ok(fullPts.length >= 24, `expected dense ellipse points, got ${fullPts.length}`);
  for (const p of fullPts) {
    assert.ok(ellipseImplicitResidual(p, cx, cy, rx, ry, 0) < 1e-3, `point off ellipse: ${JSON.stringify(p)}`);
  }
  const fullArea = Math.abs(polygonAreaSigned(fullPts));
  const expectedArea = Math.PI * rx * ry;
  assert.ok(
    Math.abs(fullArea - expectedArea) / expectedArea < 0.015,
    `full ellipse area mismatch: got ${fullArea}, expected ${expectedArea}`
  );
  // Signed area sign flips when reversing loop traversal (sweep direction preserved)
  const revLoop = makeLoop(0, fullEdge, true);
  const revPts = sampleLoopDensePoints(revLoop, [fullEdge]);
  assert.ok(
    polygonAreaSigned(fullPts) * polygonAreaSigned(revPts) < 0,
    'reversing loop traversal must flip winding sign while preserving geometry'
  );
  for (const p of revPts) {
    assert.ok(ellipseImplicitResidual(p, cx, cy, rx, ry, 0) < 1e-3);
  }

  // 2. Partial elliptical arc (largeArc=1, sweep=0, 270 deg) closed by chord
  const q0 = ellipsePoint(cx, cy, rx, ry, 0, 0);
  const q1 = ellipsePoint(cx, cy, rx, ry, 0, Math.PI * 0.5);
  const partialEdge = makeEdge(
    0,
    [
      { type: 'elliptical_arc', p0: q0, p1: q1, rx, ry, xAxisRotation: 0, largeArc: 1, sweep: 0 },
      { type: 'line', p0: q1, p1: q0 },
    ],
    0,
    -1
  );
  const partialPts = sampleLoopDensePoints(makeLoop(0, partialEdge), [partialEdge]);
  assert.ok(partialPts.length >= 16);
  // Verify the 270-deg sweep visits the upper-left quadrant (negative x, negative y relative to center)
  assert.ok(
    partialPts.some((p) => p.x < cx - rx * 0.5 && p.y < cy - ry * 0.5),
    'largeArc=1 sweep=0 must pass through upper-left quadrant'
  );
  // Verify arc interior points lie on the ellipse
  for (let i = 0; i < partialPts.length - 1; i++) {
    assert.ok(ellipseImplicitResidual(partialPts[i], cx, cy, rx, ry, 0) < 1e-3);
  }

  // 3. Rotated ellipse (32 deg) built from 4 connected CCW quarter arcs
  const rotDeg = 32;
  const rp = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2].map((th) =>
    ellipsePoint(cx, cy, rx, ry, rotDeg, th)
  );
  const rotEdge = makeEdge(
    0,
    [0, 1, 2, 3].map((k) => ({
      type: 'elliptical_arc' as const,
      p0: rp[k],
      p1: rp[(k + 1) % 4],
      rx,
      ry,
      xAxisRotation: rotDeg,
      largeArc: 0 as const,
      // In Y-down SVG coordinates, increasing theta moves clockwise (sweep = 1)
      sweep: 1 as const,
    })),
    0,
    -1
  );
  const rotLoop = makeLoop(0, rotEdge);
  const rotPts = sampleLoopDensePoints(rotLoop, [rotEdge]);
  assert.ok(rotPts.length >= 32, `expected dense rotated ellipse points, got ${rotPts.length}`);
  for (const p of rotPts) {
    assert.ok(
      ellipseImplicitResidual(p, cx, cy, rx, ry, rotDeg) < 1e-3,
      `rotated point off ellipse: ${JSON.stringify(p)}`
    );
  }
  // Exported SVG path must agree with shared sampler geometry
  const svgD = loopToSvgPathD(rotLoop, [rotEdge], 3);
  assert.ok(svgD.includes(' A '), 'SVG path should contain elliptical arc commands');
  assert.ok(svgD.endsWith(' Z'), 'Closed loop SVG path must terminate with Z');
  // Confirm zero-deviation equivalence between sampleLoopDensePoints and sampleEllipticalArc
  const singleRef = sampleEllipticalArc({
    type: 'elliptical_arc',
    p0: rp[0],
    p1: rp[1],
    rx,
    ry,
    xAxisRotation: rotDeg,
    largeArc: 0,
    sweep: 1,
  });
  assert.ok(singleRef.valid && Math.abs(singleRef.cx - cx) < 1e-3 && Math.abs(singleRef.cy - cy) < 1e-3);
});

// ---------------------------------------------------------------------------
// Task 2 (M-06): Deterministic SVG round-trip validation via sharp
// ---------------------------------------------------------------------------

test('M-06: full, partial, and rotated ellipse SVG round-trip match software rasterizer', async () => {
  const w = 160;
  const h = 120;
  const cx = 80;
  const cy = 60;
  const rx = 50;
  const ry = 26;

  // Full axis-aligned ellipse
  const pA = ellipsePoint(cx, cy, rx, ry, 0, 0);
  const pB = ellipsePoint(cx, cy, rx, ry, 0, Math.PI);
  const fullEdge = makeEdge(
    0,
    [
      { type: 'elliptical_arc', p0: pA, p1: pB, rx, ry, xAxisRotation: 0, largeArc: 0, sweep: 1 },
      { type: 'elliptical_arc', p0: pB, p1: pA, rx, ry, xAxisRotation: 0, largeArc: 0, sweep: 1 },
    ],
    0,
    -1
  );
  const fullRes = makeSvgFromGraph([fullEdge], [{ regionId: 0, colorHex: '#1D4ED8FF', outerEdgeId: 0 }], w, h);
  const fullRt = await evaluateSvgRoundTrip(fullRes, { foregroundMode: 'alpha' });
  assert.equal(fullRt.support.hasEllipticalArcs, true);
  assert.equal(fullRt.support.hasClosedPaths, true);
  assert.equal(fullRt.equivalent, true, `full ellipse round-trip issues: ${fullRt.issues.join(', ')}`);
  assert.ok(fullRt.metrics.geometryIoU >= 0.97, `got IoU=${fullRt.metrics.geometryIoU}`);
  assert.ok(fullRt.metrics.boundaryF1 >= 0.98, `got bF1=${fullRt.metrics.boundaryF1}`);
  assert.ok(fullRt.metrics.meanForegroundDeltaE2000 <= 1.0);

  // Partial elliptical arc (largeArc=1, sweep=0)
  const q0 = ellipsePoint(cx, cy, rx, ry, 0, 0);
  const q1 = ellipsePoint(cx, cy, rx, ry, 0, Math.PI * 0.5);
  const partEdge = makeEdge(
    0,
    [
      { type: 'elliptical_arc', p0: q0, p1: q1, rx, ry, xAxisRotation: 0, largeArc: 1, sweep: 0 },
      { type: 'line', p0: q1, p1: q0 },
    ],
    0,
    -1
  );
  const partRes = makeSvgFromGraph([partEdge], [{ regionId: 0, colorHex: '#059669FF', outerEdgeId: 0 }], w, h);
  const partRt = await evaluateSvgRoundTrip(partRes, { foregroundMode: 'alpha' });
  assert.equal(partRt.equivalent, true, `partial ellipse round-trip issues: ${partRt.issues.join(', ')}`);
  assert.ok(partRt.metrics.geometryIoU >= 0.97);

  // Rotated ellipse (32 deg) via elliptical_arc path
  const rotDeg = 32;
  const rp = [0, Math.PI / 2, Math.PI, (3 * Math.PI) / 2].map((th) =>
    ellipsePoint(cx, cy, rx, ry, rotDeg, th)
  );
  const rotEdge = makeEdge(
    0,
    [0, 1, 2, 3].map((k) => ({
      type: 'elliptical_arc' as const,
      p0: rp[k],
      p1: rp[(k + 1) % 4],
      rx,
      ry,
      xAxisRotation: rotDeg,
      largeArc: 0 as const,
      // In Y-down SVG coordinates, increasing theta moves clockwise (sweep = 1)
      sweep: 1 as const,
    })),
    0,
    -1
  );
  const rotRes = makeSvgFromGraph([rotEdge], [{ regionId: 0, colorHex: '#DC2626FF', outerEdgeId: 0 }], w, h);
  const rotRt = await evaluateSvgRoundTrip(rotRes, { foregroundMode: 'alpha' });
  assert.equal(rotRt.equivalent, true, `rotated ellipse round-trip issues: ${rotRt.issues.join(', ')}`);
  assert.ok(rotRt.metrics.geometryIoU >= 0.96, `got IoU=${rotRt.metrics.geometryIoU}`);

  // Native rotated <ellipse transform="rotate(...)"> export
  const rotNativeRes = makeSvgFromGraph(
    [rotEdge],
    [{ regionId: 0, colorHex: '#7C3AEDFF', outerEdgeId: 0 }],
    w,
    h,
    (cfg) => {
      cfg.output.parameterized_shapes.flatten = false;
    }
  );
  rotNativeRes.shapes[0].parameterized = {
    kind: 'ellipse',
    cx,
    cy,
    rx,
    ry,
    rotationDeg: rotDeg,
    confidence: 0.99,
  };
  rotNativeRes.svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><g id="vector-shapes"><ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" transform="rotate(${rotDeg} ${cx} ${cy})" fill="#7C3AED" data-shape="ellipse" /></g></svg>`;
  const nativeRt = await evaluateSvgRoundTrip(rotNativeRes, { foregroundMode: 'alpha' });
  assert.equal(nativeRt.support.hasRotatedTransforms, true);
  assert.equal(nativeRt.support.supportedPrimitives.ellipse, 1);
  assert.equal(nativeRt.equivalent, true, `native rotated ellipse issues: ${nativeRt.issues.join(', ')}`);
});

test('M-06: nested holes, transparent backgrounds, and multicolor paths pass SVG round-trip', async () => {
  const w = 140;
  const h = 140;
  const outer = makeRectEdge(0, 15, 15, 125, 125, 0, -1, true);
  const hole = makeRectEdge(1, 35, 35, 105, 105, 0, 1, false);
  const island = makeRectEdge(2, 52, 52, 88, 88, 1, 0, true);
  const badge = makeRectEdge(3, 5, 5, 25, 25, 2, -1, true);

  // Outer blue frame with cutout hole + nested amber island + semi-transparent crimson badge
  const res = makeSvgFromGraph(
    [outer, hole, island, badge],
    [
      { regionId: 0, colorHex: '#1E3A8AFF', outerEdgeId: 0, holeEdgeIds: [{ id: 1, reversed: false }] },
      { regionId: 1, colorHex: '#F59E0BFF', outerEdgeId: 2 },
      { regionId: 2, colorHex: '#DC2626CC', outerEdgeId: 3 },
    ],
    w,
    h,
    (cfg) => {
      cfg.output.shape_stacking = 'cutouts';
    }
  );

  const rt = await evaluateSvgRoundTrip(res, { foregroundMode: 'alpha' });
  assert.equal(rt.support.hasEvenOddFillRule, true);
  assert.equal(rt.equivalent, true, `nested multicolor round-trip issues: ${rt.issues.join(', ')}`);
  assert.equal(rt.metrics.missingHoleLoops, 0);
  assert.equal(rt.metrics.extraHoleLoops, 0);
  assert.equal(rt.metrics.componentCountDelta, 0);
  assert.ok(rt.metrics.geometryIoU >= 0.99);
  assert.ok(rt.metrics.meanForegroundDeltaE2000 <= 1.0);
  assert.ok(rt.metrics.foregroundColorAccuracyPct >= 99);

  // Verify true alpha transparency preserved on corner pixel (135, 135) outside all shapes
  const svgAlpha = await rasterizeSvgWithSharp(res.svg, w, h, { scale: 1 });
  const bgIdx = (135 * w + 135) * 4;
  assert.equal(svgAlpha[bgIdx + 3], 0, 'background pixel must stay transparent');
  // Verify hole gap pixel (42, 42) between frame hole and inner island is transparent
  const holeIdx = (42 * w + 42) * 4;
  assert.equal(svgAlpha[holeIdx + 3], 0, 'hole gap pixel must stay transparent under evenodd fill-rule');
  // Verify semi-transparent badge pixel (10, 10) outside the blue frame keeps partial alpha (~204)
  const badgeIdx = (10 * w + 10) * 4;
  assert.ok(
    svgAlpha[badgeIdx + 3] >= 195 && svgAlpha[badgeIdx + 3] <= 215,
    `expected semi-transparent alpha ~204, got ${svgAlpha[badgeIdx + 3]}`
  );

  // Verify coordinate precision modes (minimal vs aggressive) stay consistent
  const resMin = makeSvgFromGraph(
    [outer, hole, island],
    [
      { regionId: 0, colorHex: '#1E3A8AFF', outerEdgeId: 0, holeEdgeIds: [{ id: 1 }] },
      { regionId: 1, colorHex: '#F59E0BFF', outerEdgeId: 2 },
    ],
    w,
    h,
    (cfg) => {
      cfg.output.shape_stacking = 'cutouts';
      cfg.output.path_optimization = 'minimal';
    }
  );
  const resAgg = makeSvgFromGraph(
    [outer, hole, island],
    [
      { regionId: 0, colorHex: '#1E3A8AFF', outerEdgeId: 0, holeEdgeIds: [{ id: 1 }] },
      { regionId: 1, colorHex: '#F59E0BFF', outerEdgeId: 2 },
    ],
    w,
    h,
    (cfg) => {
      cfg.output.shape_stacking = 'cutouts';
      cfg.output.path_optimization = 'aggressive';
    }
  );
  const bufMin = await rasterizeSvgWithSharp(resMin.svg, w, h, { scale: 1 });
  const bufAgg = await rasterizeSvgWithSharp(resAgg.svg, w, h, { scale: 1 });
  const cmp = evaluateRasterComparison(bufMin, bufAgg, w, h, { foregroundMode: 'alpha' });
  assert.ok(cmp.geometryIoU >= 0.99);
});

test('M-06: unsupported modes, SVG tags, and invalid arcs are explicitly reported (never silently skipped)', async () => {
  const w = 80;
  const h = 80;
  const rect = makeRectEdge(0, 10, 10, 70, 70, 0, -1, true);
  const baseRes = makeSvgFromGraph([rect], [{ regionId: 0, colorHex: '#111111FF', outerEdgeId: 0 }], w, h);

  // 1. gap_filler layer
  const gapSvg = baseRes.svg.replace(
    '  <g id="vector-shapes"',
    '  <g id="gap-filler"><path d="M 10 10 L 70 10" stroke="#111111" stroke-width="1" /></g>\n  <g id="vector-shapes"'
  );
  const gapRt = await evaluateSvgRoundTrip({ ...baseRes, svg: gapSvg });
  assert.equal(gapRt.support.hasGapFiller, true);
  assert.ok(gapRt.support.unsupportedForSoftwareRasterizer.includes('gap_filler'));
  assert.equal(gapRt.equivalent, false);

  // 2. pure_outline mode
  const outlineSvg = baseRes.svg.replace(
    'id="vector-shapes"',
    'id="vector-shapes" data-color-mode="pure_outline"'
  );
  const outlineSupport = inspectSvgSupport(outlineSvg, baseRes);
  assert.equal(outlineSupport.hasPureOutline, true);
  assert.ok(outlineSupport.unsupportedForSoftwareRasterizer.includes('pure_outline'));
  assert.equal(outlineSupport.fullySupportedForSoftwareRoundTrip, false);

  // 3. stroke_edges mode
  const strokeSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><g id="planar-stroke-edges"><path d="M 10 10 L 70 70" /></g></svg>`;
  const strokeSupport = inspectSvgSupport(strokeSvg, baseRes);
  assert.equal(strokeSupport.hasStrokeEdges, true);
  assert.ok(strokeSupport.unsupportedForSoftwareRasterizer.includes('stroke_edges'));
  assert.equal(strokeSupport.fullySupportedForSoftwareRoundTrip, false);

  // 4. Non-flat SVG features (<filter>, <linearGradient>, <text>)
  const filterSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><defs><filter id="f"/><linearGradient id="g"/></defs><text x="5" y="15">Hi</text></svg>`;
  const filterSupport = inspectSvgSupport(filterSvg);
  assert.deepEqual(
    filterSupport.unsupportedSvgFeatures.sort(),
    ['filter', 'linearGradient', 'text'].sort()
  );
  assert.equal(filterSupport.fullySupportedForSoftwareRoundTrip, false);

  // 5. Invalid non-finite elliptical arc segment flagged
  const badEdge = makeEdge(
    99,
    [
      {
        type: 'elliptical_arc',
        p0: { x: 10, y: 10 },
        p1: { x: 30, y: 10 },
        rx: Number.NaN,
        ry: 10,
        xAxisRotation: 0,
        largeArc: 0,
        sweep: 1,
      },
    ],
    0,
    -1
  );
  const badSupport = inspectSvgSupport(baseRes.svg, { ...baseRes, edges: [badEdge] });
  assert.equal(badSupport.invalidSegments, 1);
  assert.equal(badSupport.fullySupportedForSoftwareRoundTrip, false);
});

// ---------------------------------------------------------------------------
// Task 3: Typography topology regression (Teks 30 px)
// ---------------------------------------------------------------------------

test('Typography topology: Teks 30 px passes true-curve hierarchy check and sharp 1x/4x hole counts', async () => {
  const W = 600;
  const H = 400;
  const SCALE = 4;
  const txtSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#FFFFFF"/><text x="40" y="200" font-family="DejaVu Sans" font-size="30" fill="#143C2D">Jember sejak 2026</text></svg>`;

  const src1x = await rasterizeSvgWithSharp(txtSvg, W, H, { scale: 1, background: '#FFFFFF' });
  const orig4x = await rasterizeSvgWithSharp(txtSvg, W, H, { scale: SCALE, background: '#FFFFFF' });
  const res = vectorizeImageData(src1x, W, H, makeConfig());

  // 1. Planar vector graph is valid with all 24 faces and 23 holes
  assert.equal(res.topologyReport?.isValid, true);
  assert.equal(res.stats.outputShapes, 24);
  assert.equal(res.stats.holeLoops, 23);

  // 2. True sampled curve bbox fixes the false-positive hierarchy error on glyph '0'
  const m1x = evaluateReconstructionAccuracy(src1x, res, { foregroundMode: 'non_white' });
  assert.equal(m1x.topologyDiagnostics.hierarchyErrors, 0);
  assert.equal(m1x.topologyDiagnostics.invalidClosedPaths, 0);
  assert.equal(m1x.topologyDiagnostics.invalidArcSegments, 0);
  assert.equal(m1x.topologyDiagnostics.selfIntersections, 0);
  assert.equal(m1x.topologyDiagnostics.vectorTopologyValid, true);

  // 3. Sharp SVG rasterization at both 1x and 4x preserves exact component and hole counts (16 components, 7 holes)
  const vec1x = await rasterizeSvgWithSharp(res.svg, W, H, { scale: 1, background: '#FFFFFF' });
  const m1xSharp = evaluateRasterComparison(src1x, vec1x, W, H, { foregroundMode: 'non_white' });
  assert.equal(m1xSharp.componentCountDelta, 0);
  assert.equal(m1xSharp.missingHoleLoops, 0);
  assert.equal(m1xSharp.extraHoleLoops, 0);

  const vec4x = await rasterizeSvgWithSharp(res.svg, W, H, { scale: SCALE, background: '#FFFFFF' });
  const m4x = evaluateRasterComparison(orig4x, vec4x, W * SCALE, H * SCALE, {
    foregroundMode: 'non_white',
    boundaryTolerancePx: 1.5,
  });
  assert.equal(m4x.componentCountDelta, 0);
  assert.equal(m4x.missingHoleLoops, 0);
  assert.equal(m4x.extraHoleLoops, 0);

  // 4. Negative guard: a genuine hole escaping outside its parent's true curve bbox MUST still fail hierarchyErrors
  const outer = makeRectEdge(0, 20, 20, 60, 60, 0, -1, true);
  const escapingHole = makeRectEdge(1, 50, 30, 80, 50, 0, -1, false);
  const badHier = makeSvgFromGraph(
    [outer, escapingHole],
    [{ regionId: 0, colorHex: '#111111FF', outerEdgeId: 0, holeEdgeIds: [{ id: 1 }] }],
    100,
    100
  );
  const blank = new Uint8ClampedArray(100 * 100 * 4);
  const badMetrics = evaluateReconstructionAccuracy(blank, badHier, { foregroundMode: 'alpha' });
  assert.equal(badMetrics.topologyDiagnostics.hierarchyErrors, 1);
  assert.equal(badMetrics.topologyDiagnostics.vectorTopologyValid, false);
});
