import assert from 'node:assert/strict';
import test from 'node:test';
import { sampleEllipticalArc } from './curveSampling';
import { generateEpsVector } from './exporters/epsExporter';
import { generatePdfVectorString } from './exporters/pdfExporter';
import { PlanarGraphData, tryFitEllipticalArc } from './planarGraph';
import { assembleShapesAndExport, generateDxf } from './shapesAndExport';
import { evaluateSvgRoundTrip, inspectSvgSupport } from './svgRoundTrip';
import {
  CurveSegment,
  DEFAULT_CONFIG,
  PlanarEdge,
  Point2D,
  VectorizerConfig,
  VectorizeResult,
} from './types';

function sampleRotatedEllipseSpan(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotDeg: number,
  thetaStartDeg: number,
  thetaEndDeg: number,
  count: number
): Point2D[] {
  const phi = (rotDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);
  const pts: Point2D[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1);
    const th = ((thetaStartDeg + (thetaEndDeg - thetaStartDeg) * t) * Math.PI) / 180;
    const ex = rx * Math.cos(th);
    const ey = ry * Math.sin(th);
    pts.push({
      x: cx + cosPhi * ex - sinPhi * ey,
      y: cy + sinPhi * ex + cosPhi * ey,
    });
  }
  return pts;
}

function pointToPolylineDist(pt: Point2D, poly: Point2D[]): number {
  let best = Infinity;
  for (let i = 0; i < poly.length - 1; i++) {
    const a = poly[i];
    const b = poly[i + 1];
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const lenSq = abx * abx + aby * aby;
    const t =
      lenSq > 1e-12
        ? Math.max(0, Math.min(1, ((pt.x - a.x) * abx + (pt.y - a.y) * aby) / lenSq))
        : 0;
    const d = Math.hypot(pt.x - (a.x + t * abx), pt.y - (a.y + t * aby));
    if (d < best) best = d;
  }
  return best;
}

function normalizeRotErrorDeg(a: number, b: number): number {
  const diff = Math.abs((((a - b) % 180) + 180) % 180);
  return Math.min(diff, 180 - diff);
}

function cloneConfig(): VectorizerConfig {
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as VectorizerConfig;
}

test('tryFitEllipticalArc recovers rotated ellipses at +30 deg and -45 deg accurately', () => {
  const cases = [
    { name: 'rot+30', cx: 140, cy: 120, rx: 72, ry: 34, rot: 30, t0: 15, t1: 145 },
    { name: 'rot-45', cx: 160, cy: 130, rx: 64, ry: 28, rot: -45, t0: -20, t1: 130 },
  ];

  for (const tc of cases) {
    const span = sampleRotatedEllipseSpan(tc.cx, tc.cy, tc.rx, tc.ry, tc.rot, tc.t0, tc.t1, 24);
    const fit = tryFitEllipticalArc(span, 0.25);
    assert.ok(fit && fit.type === 'elliptical_arc', `${tc.name}: expected elliptical_arc fit`);
    assert.ok(fit.rx >= fit.ry && fit.ry > 0);
    assert.ok(fit.xAxisRotation >= -90 && fit.xAxisRotation < 90);
    assert.ok(
      Math.abs(fit.rx - tc.rx) < 0.05 && Math.abs(fit.ry - tc.ry) < 0.05,
      `${tc.name}: expected rx=${tc.rx}, ry=${tc.ry}, got rx=${fit.rx}, ry=${fit.ry}`
    );
    assert.ok(
      normalizeRotErrorDeg(fit.xAxisRotation, tc.rot) < 0.05,
      `${tc.name}: expected rot=${tc.rot}, got ${fit.xAxisRotation}`
    );
    assert.equal(fit.largeArc, 0);
    assert.equal(fit.sweep, 1);

    const sampled = sampleEllipticalArc(fit, 0.05);
    assert.equal(sampled.valid, true);
    const poly = [fit.p0, ...sampled.points];
    for (const p of span) {
      assert.ok(pointToPolylineDist(p, poly) <= 0.25);
    }
  }
});

test('tryFitEllipticalArc handles partial small arcs (largeArc=0), large arcs (largeArc=1), and both sweep=0/1', () => {
  const cases: Array<{
    name: string;
    rot: number;
    t0: number;
    t1: number;
    expectedLarge: 0 | 1;
    expectedSweep: 0 | 1;
  }> = [
    { name: 'small_sweep1', rot: 25, t0: 10, t1: 120, expectedLarge: 0, expectedSweep: 1 },
    { name: 'small_sweep0', rot: 25, t0: 120, t1: 10, expectedLarge: 0, expectedSweep: 0 },
    { name: 'large_sweep1', rot: -35, t0: -30, t1: 210, expectedLarge: 1, expectedSweep: 1 },
    { name: 'large_sweep0', rot: -35, t0: 210, t1: -30, expectedLarge: 1, expectedSweep: 0 },
  ];

  for (const tc of cases) {
    const span = sampleRotatedEllipseSpan(150, 140, 70, 32, tc.rot, tc.t0, tc.t1, 32);
    const fit = tryFitEllipticalArc(span, 0.2);
    assert.ok(fit && fit.type === 'elliptical_arc', `${tc.name}: expected elliptical_arc fit`);
    assert.equal(fit.largeArc, tc.expectedLarge, `${tc.name}: wrong largeArc`);
    assert.equal(fit.sweep, tc.expectedSweep, `${tc.name}: wrong sweep`);

    const sampled = sampleEllipticalArc(fit, 0.05);
    assert.equal(sampled.valid, true);
    assert.equal(sampled.dTheta > 0 ? 1 : 0, tc.expectedSweep);
    assert.equal(Math.abs(sampled.dTheta) > Math.PI ? 1 : 0, tc.expectedLarge);
  }
});

test('tryFitEllipticalArc safely rejects near-circles, collinear lines, degenerate/extreme shapes, non-monotonic spans, NaN, and minimal points', () => {
  // 1. Nearly circular
  const nearCircle = sampleRotatedEllipseSpan(100, 100, 50, 48, 0, 0, 150, 20);
  assert.equal(tryFitEllipticalArc(nearCircle, 0.5), null);

  // 2. Straight / collinear line
  const line = Array.from({ length: 12 }, (_, i) => ({ x: 10 + i * 8, y: 20 + i * 4 }));
  assert.equal(tryFitEllipticalArc(line, 0.5), null);

  // 3. Extreme aspect ratio sliver (aspect > 20)
  const extreme = sampleRotatedEllipseSpan(100, 100, 120, 4, 20, -40, 40, 16);
  assert.equal(tryFitEllipticalArc(extreme, 0.5), null);

  // 4. Non-monotonic angular ordering (backtracking S-curve / reversed middle)
  const arcFwd = sampleRotatedEllipseSpan(120, 120, 68, 30, 30, 0, 130, 16);
  const nonMono = [...arcFwd.slice(0, 8), arcFwd[4], arcFwd[3], ...arcFwd.slice(10)];
  assert.equal(tryFitEllipticalArc(nonMono, 0.5), null);

  // 5. Minimal point counts (< 6)
  assert.equal(tryFitEllipticalArc(arcFwd.slice(0, 5), 0.5), null);
  assert.equal(tryFitEllipticalArc(arcFwd.slice(0, 3), 0.5), null);
  assert.equal(tryFitEllipticalArc([], 0.5), null);

  // 6. NaN / Infinity coordinates
  const withNaN = arcFwd.map((p, i) => (i === 5 ? { x: NaN, y: p.y } : p));
  assert.equal(tryFitEllipticalArc(withNaN, 0.5), null);
  const withInf = arcFwd.map((p, i) => (i === 5 ? { x: p.x, y: Infinity } : p));
  assert.equal(tryFitEllipticalArc(withInf, 0.5), null);

  // 7. S-curve (two opposite-curvature halves)
  const sCurve: Point2D[] = [
    ...sampleRotatedEllipseSpan(80, 100, 40, 20, 0, 180, 300, 10),
    ...sampleRotatedEllipseSpan(120, 65, 40, 20, 0, 120, 0, 10),
  ];
  assert.equal(tryFitEllipticalArc(sCurve, 0.3), null);
});

test('rotated fitted elliptical_arc passes SVG round-trip (standard & compact) plus DXF/PDF/EPS exports cleanly', async () => {
  const cx = 120;
  const cy = 100;
  const rx = 70;
  const ry = 32;
  const rotDeg = 32;

  const spanA = sampleRotatedEllipseSpan(cx, cy, rx, ry, rotDeg, 0, 195, 36);
  const spanB = sampleRotatedEllipseSpan(cx, cy, rx, ry, rotDeg, 195, 360, 30);
  const fitA = tryFitEllipticalArc(spanA, 0.25);
  const fitB = tryFitEllipticalArc(spanB, 0.25);

  assert.ok(fitA && fitA.type === 'elliptical_arc');
  assert.ok(fitB && fitB.type === 'elliptical_arc');
  assert.equal(fitA.largeArc, 1);
  assert.equal(fitB.largeArc, 0);

  const edge: PlanarEdge = {
    id: 0,
    leftRegion: 0,
    rightRegion: -1,
    startVertex: spanA[0],
    endVertex: spanA[0],
    rawPoints: [...spanA, ...spanB.slice(1)],
    simplifiedPoints: [...spanA, ...spanB.slice(1)],
    cornerIndices: [],
    segments: [fitA as CurveSegment, fitB as CurveSegment],
    isClosedLoop: true,
    avgGapColorHex: null,
  };

  const graph: PlanarGraphData = {
    regions: new Map([
      [
        0,
        {
          regionId: 0,
          paletteId: 0,
          colorHex: '#2563EBFF',
          pixelCount: Math.round(Math.PI * rx * ry),
          alphaAreaPx: Math.PI * rx * ry,
          interiorPoint: { x: cx, y: cy },
        },
      ],
    ]),
    edges: [edge],
    loopsByRegion: new Map([
      [
        0,
        [
          {
            edgeRefs: [{ edgeId: 0, reversed: false }],
            areaSigned: Math.PI * rx * ry,
            bbox: { minX: cx - rx, minY: cy - ry, maxX: cx + rx, maxY: cy + ry },
          },
        ],
      ],
    ]),
    removedNoiseShapes: 0,
    vertexCount: 1,
    sharpCorners: 0,
    smoothNodes: 2,
  };

  const cfg = cloneConfig();
  cfg.output.parameterized_shapes.flatten = true;
  const assembled = assembleShapesAndExport(graph, 240, 200, cfg, Date.now());
  const result: VectorizeResult = {
    ...assembled,
    edges: graph.edges,
    palette: [],
  };

  const support = inspectSvgSupport(result.svg, result);
  assert.equal(support.hasEllipticalArcs, true);
  assert.equal(support.invalidSegments, 0);

  const rt = await evaluateSvgRoundTrip(result, {
    minIoU: 0.98,
    minBoundaryF1: 0.98,
    maxMeanDeltaE2000: 1.5,
  });
  assert.equal(rt.equivalent, true, `SVG round-trip failed: ${rt.issues.join('; ')}`);
  assert.ok(rt.metrics.geometryIoU >= 0.98, `IoU=${rt.metrics.geometryIoU.toFixed(4)}`);
  assert.ok(rt.metrics.boundaryF1 >= 0.98, `BF1=${rt.metrics.boundaryF1.toFixed(4)}`);

  // Compact export compatibility
  const compactCfg = cloneConfig();
  compactCfg.output.parameterized_shapes.flatten = true;
  compactCfg.output.compact_export = true;
  const compactAssembled = assembleShapesAndExport(graph, 240, 200, compactCfg, Date.now());
  const compactRt = await evaluateSvgRoundTrip(
    { ...compactAssembled, edges: graph.edges, palette: [] },
    { minIoU: 0.98, minBoundaryF1: 0.98, maxMeanDeltaE2000: 1.5 }
  );
  assert.equal(compactRt.equivalent, true, `Compact round-trip failed: ${compactRt.issues.join('; ')}`);

  // DXF, PDF, EPS exports succeed cleanly with rotated elliptical arcs
  const dxf = generateDxf(graph.edges, 200, 'R2018', 0.45);
  assert.ok(dxf.includes('SECTION') && dxf.includes('LINE'));
  assert.ok(!/NaN|Infinity/.test(dxf));

  const pdf = generatePdfVectorString(result, cfg);
  assert.ok(pdf.startsWith('%PDF-1.4') && pdf.includes('%%EOF'));
  assert.ok(!/NaN|Infinity/.test(pdf));

  const eps = generateEpsVector(result, cfg);
  assert.ok(eps.startsWith('%!PS-Adobe-3.0 EPSF-3.0') && eps.includes('%%EOF'));
  assert.ok(!/NaN|Infinity/.test(eps));
});
