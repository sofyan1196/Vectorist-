import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_CONFIG,
  ParameterizedShapeMeta,
  PlanarEdge,
  PlanarLoop,
  VectorizeResult,
} from './types';
import {
  deltaE2000,
  evaluateRasterComparison,
  evaluateReconstructionAccuracy,
  sampleEllipticalArc,
  sampleSegmentPoints,
} from './validationMetrics';

function makeBaseResult(
  width: number,
  height: number,
  shapes: VectorizeResult['shapes'],
  edges: PlanarEdge[],
  curveCounts: Partial<VectorizeResult['stats']['curveCounts']> = {},
  holeLoops = 0
): VectorizeResult {
  return {
    shapes,
    edges,
    palette: [],
    svg: '',
    dxf: '',
    gapFillerColors: [],
    topologyReport: {
      isValid: true,
      faceCount: shapes.length,
      edgeCount: edges.length,
      sharedEdgeCount: 0,
      boundaryEdgeCount: edges.length,
      vertexCount: edges.length,
      closedLoopCount: edges.filter((e) => e.isClosedLoop).length,
      holeLoopCount: holeLoops,
      openEdgeErrors: 0,
      orientationErrors: 0,
      orphanFaceErrors: 0,
      backgroundRegionIds: [],
      internalWhiteRegionIds: [],
      neighborMap: {},
      messages: [],
    },
    symmetryReport: {
      horizontalScore: 1,
      verticalScore: 1,
      radialScore: 0,
      rotationalOrder: null,
      rotationalScore: 0,
      hasHorizontal: false,
      hasVertical: false,
      hasRadial: false,
      axisX: width * 0.5,
      axisY: height * 0.5,
      summary: '',
    },
    geometryReport: { symmetryCount: 0, repeatedGroups: [], primitives: [] },
    stats: {
      width,
      height,
      detectedColors: 1,
      outputShapes: shapes.length,
      holeLoops,
      planarEdges: edges.length,
      vertices: edges.length,
      sharpCorners: 0,
      smoothNodes: 0,
      removedNoiseShapes: 0,
      parameterizedCount: shapes.filter((s) => s.parameterized).length,
      parameterizedBreakdown: {},
      curveCounts: {
        line: 0,
        cubic: 0,
        quadratic: 0,
        circular_arc: 0,
        elliptical_arc: 0,
        ...curveCounts,
      },
      symmetrySummary: '',
      processingTimeMs: 1,
      svgByteSize: 0,
    },
  };
}

function fillSolidRect(
  buf: Uint8ClampedArray,
  w: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  g: number,
  b: number,
  a = 255
): void {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4;
      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = b;
      buf[i + 3] = a;
    }
  }
}

function fillAnalyticEllipse(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotDeg: number,
  r: number,
  g: number,
  b: number,
  a = 255
): void {
  const rad = (rotDeg * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      const u = dx * cosR + dy * sinR;
      const v = -dx * sinR + dy * cosR;
      if ((u * u) / (rx * rx) + (v * v) / (ry * ry) <= 1) {
        const i = (y * w + x) * 4;
        buf[i] = r;
        buf[i + 1] = g;
        buf[i + 2] = b;
        buf[i + 3] = a;
      }
    }
  }
}

function makeRectEdge(id: number, x0: number, y0: number, x1: number, y1: number): PlanarEdge {
  return {
    id,
    leftRegion: 0,
    rightRegion: -1,
    startVertex: { x: x0, y: y0 },
    endVertex: { x: x0, y: y0 },
    isClosedLoop: true,
    rawPoints: [],
    simplifiedPoints: [],
    cornerIndices: [],
    avgGapColorHex: null,
    segments: [
      { type: 'line', p0: { x: x0, y: y0 }, p1: { x: x1, y: y0 } },
      { type: 'line', p0: { x: x1, y: y0 }, p1: { x: x1, y: y1 } },
      { type: 'line', p0: { x: x1, y: y1 }, p1: { x: x0, y: y1 } },
      { type: 'line', p0: { x: x0, y: y1 }, p1: { x: x0, y: y0 } },
    ],
  };
}

function makeRectShape(
  id: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  colorHex: string,
  holeLoops: PlanarLoop[] = []
): { shape: VectorizeResult['shapes'][number]; edge: PlanarEdge } {
  const edge = makeRectEdge(id, x0, y0, x1, y1);
  const loop: PlanarLoop = {
    edgeRefs: [{ edgeId: id, reversed: false }],
    areaSigned: (x1 - x0) * (y1 - y0),
    bbox: { minX: x0, minY: y0, maxX: x1, maxY: y1 },
  };
  return {
    edge,
    shape: {
      id,
      regionId: id,
      colorHex,
      areaPx: (x1 - x0) * (y1 - y0),
      outerLoop: loop,
      holeLoops,
      parameterized: null,
      parentRegionId: null,
      depth: 0,
    },
  };
}

function makeArcEllipseResult(
  width: number,
  height: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rotDeg: number,
  sweep: 0 | 1,
  segmentCount: 2 | 4,
  colorHex: string
): VectorizeResult {
  const rad = (rotDeg * Math.PI) / 180;
  const pt = (theta: number) => {
    const ex = rx * Math.cos(theta);
    const ey = ry * Math.sin(theta);
    return {
      x: Math.cos(rad) * ex - Math.sin(rad) * ey + cx,
      y: Math.sin(rad) * ex + Math.cos(rad) * ey + cy,
    };
  };
  const step = ((sweep === 1 ? 1 : -1) * (Math.PI * 2)) / segmentCount;
  const segments = [];
  for (let i = 0; i < segmentCount; i++) {
    segments.push({
      type: 'elliptical_arc' as const,
      p0: pt(i * step),
      p1: pt((i + 1) * step),
      rx,
      ry,
      xAxisRotation: rotDeg,
      largeArc: 0 as const,
      sweep,
    });
  }
  const edge: PlanarEdge = {
    id: 0,
    leftRegion: 0,
    rightRegion: -1,
    startVertex: pt(0),
    endVertex: pt(0),
    isClosedLoop: true,
    rawPoints: [],
    simplifiedPoints: [],
    cornerIndices: [],
    avgGapColorHex: null,
    segments,
  };
  const extX = Math.hypot(rx * Math.cos(rad), ry * Math.sin(rad));
  const extY = Math.hypot(rx * Math.sin(rad), ry * Math.cos(rad));
  const loop: PlanarLoop = {
    edgeRefs: [{ edgeId: 0, reversed: false }],
    areaSigned: Math.PI * rx * ry,
    bbox: { minX: cx - extX, minY: cy - extY, maxX: cx + extX, maxY: cy + extY },
  };
  return makeBaseResult(
    width,
    height,
    [
      {
        id: 0,
        regionId: 0,
        colorHex,
        areaPx: Math.PI * rx * ry,
        outerLoop: loop,
        holeLoops: [],
        parameterized: null,
        parentRegionId: null,
        depth: 0,
      },
    ],
    [edge],
    { elliptical_arc: segmentCount }
  );
}

// --- CIEDE2000 reference check ---

test('deltaE2000 matches published Sharma et al. (2005) reference pair', () => {
  const dE = deltaE2000(
    { L: 50, a: 2.6772, b: -79.7751 },
    { L: 50, a: 0, b: -82.7485 }
  );
  assert.ok(Math.abs(dE - 2.0425) < 0.001, `Expected ~2.0425, got ${dE}`);
  assert.equal(deltaE2000({ L: 50, a: 20, b: -10 }, { L: 50, a: 20, b: -10 }), 0);
});

// --- Elliptical arc parametric sampling regression tests ---

test('elliptical_arc sampling handles full, rotated, half, quarter, CW/CCW, and open paths accurately', () => {
  // Half ellipse (sweep=1 vs sweep=0 must bow to opposite sides)
  const cwHalf = sampleEllipticalArc({
    type: 'elliptical_arc',
    p0: { x: 20, y: 40 },
    p1: { x: 100, y: 40 },
    rx: 40,
    ry: 20,
    xAxisRotation: 0,
    largeArc: 0,
    sweep: 1,
  });
  const ccwHalf = sampleEllipticalArc({
    type: 'elliptical_arc',
    p0: { x: 20, y: 40 },
    p1: { x: 100, y: 40 },
    rx: 40,
    ry: 20,
    xAxisRotation: 0,
    largeArc: 0,
    sweep: 0,
  });
  assert.equal(cwHalf.valid, true);
  assert.equal(ccwHalf.valid, true);
  const cwMid = cwHalf.points[Math.floor(cwHalf.points.length / 2)];
  const ccwMid = ccwHalf.points[Math.floor(ccwHalf.points.length / 2)];
  assert.ok(cwMid.y < 25, `Expected CW half-ellipse top midpoint near y=20, got ${cwMid.y}`);
  assert.ok(ccwMid.y > 55, `Expected CCW half-ellipse bottom midpoint near y=60, got ${ccwMid.y}`);

  // Quarter ellipse lies strictly on ellipse equation (x-cx)^2/rx^2 + (y-cy)^2/ry^2 = 1
  const qtr = sampleEllipticalArc({
    type: 'elliptical_arc',
    p0: { x: 100, y: 40 },
    p1: { x: 60, y: 60 },
    rx: 40,
    ry: 20,
    xAxisRotation: 0,
    largeArc: 0,
    sweep: 1,
  });
  assert.equal(qtr.valid, true);
  assert.ok(Math.abs(Math.abs(qtr.dTheta) - Math.PI / 2) < 1e-6);
  for (const p of qtr.points) {
    const eq = ((p.x - 60) / 40) ** 2 + ((p.y - 40) / 20) ** 2;
    assert.ok(Math.abs(eq - 1) < 1e-4, `Quarter arc point off ellipse: eq=${eq}`);
  }

  // Degenerate zero-radius & coincident endpoints
  const zeroR = sampleEllipticalArc({
    type: 'elliptical_arc',
    p0: { x: 0, y: 0 },
    p1: { x: 10, y: 0 },
    rx: 0,
    ry: 5,
    xAxisRotation: 0,
    largeArc: 0,
    sweep: 1,
  });
  assert.equal(zeroR.valid, true);
  assert.equal(zeroR.degenerateLine, true);
  assert.equal(zeroR.points.length, 1);

  const coincident = sampleEllipticalArc({
    type: 'elliptical_arc',
    p0: { x: 10, y: 10 },
    p1: { x: 10, y: 10 },
    rx: 20,
    ry: 10,
    xAxisRotation: 0,
    largeArc: 0,
    sweep: 1,
  });
  assert.equal(coincident.valid, true);
  assert.equal(coincident.points.length, 0);

  // Invalid NaN/Infinity radii flagged instead of silently becoming a straight line
  let invalidFlagged = 0;
  const badPts = sampleSegmentPoints(
    {
      type: 'elliptical_arc',
      p0: { x: 0, y: 0 },
      p1: { x: 20, y: 0 },
      rx: Number.NaN,
      ry: 10,
      xAxisRotation: 0,
      largeArc: 0,
      sweep: 1,
    },
    0.15,
    () => invalidFlagged++
  );
  assert.equal(badPts.length, 0);
  assert.equal(invalidFlagged, 1);
});

// --- 12 Required Deterministic Tests ---

test('1. Exact rectangle scores perfect geometry, color, boundary, and topology', () => {
  const w = 60, h = 60;
  const orig = new Uint8ClampedArray(w * h * 4);
  fillSolidRect(orig, w, 10, 12, 48, 46, 25, 118, 210);
  const { shape, edge } = makeRectShape(0, 10, 12, 48, 46, '#1976D2FF');
  const m = evaluateReconstructionAccuracy(orig, makeBaseResult(w, h, [shape], [edge], { line: 4 }));

  assert.equal(m.geometryIoU, 1);
  assert.equal(m.foregroundPrecision, 1);
  assert.equal(m.foregroundRecall, 1);
  assert.equal(m.foregroundF1, 1);
  assert.equal(m.boundaryF1, 1);
  assert.equal(m.symmetricChamferPx, 0);
  assert.equal(m.hausdorffPx, 0);
  assert.equal(m.foregroundColorAccuracyPct, 100);
  assert.equal(m.meanForegroundDeltaE2000, 0);
  assert.equal(m.backgroundAccuracyPct, 100);
  assert.equal(m.strictTopologyValid, true);
});

test('2. Exact circle scores perfect analytic geometry and color', () => {
  const w = 80, h = 80, cx = 40, cy = 40, r = 24;
  const orig = new Uint8ClampedArray(w * h * 4);
  fillAnalyticEllipse(orig, w, h, cx, cy, r, r, 0, 220, 38, 38);

  const param: ParameterizedShapeMeta = {
    kind: 'circle', cx, cy, rx: r, ry: r, rotationDeg: 0, confidence: 1,
  };
  const { shape, edge } = makeRectShape(0, cx - r, cy - r, cx + r, cy + r, '#DC2626FF');
  shape.parameterized = param;
  const m = evaluateReconstructionAccuracy(orig, makeBaseResult(w, h, [shape], [edge]));

  assert.equal(m.geometryIoU, 1);
  assert.equal(m.boundaryF1, 1);
  assert.equal(m.foregroundColorAccuracyPct, 100);
  assert.equal(m.meanForegroundDeltaE2000, 0);
  assert.equal(m.strictTopologyValid, true);
});

test('3. Exact full ellipse from elliptical_arc segments (CW 2-seg & CCW 4-seg) achieves IoU >= 0.99', () => {
  const w = 120, h = 80, cx = 60, cy = 40, rx = 40, ry = 25;
  const orig = new Uint8ClampedArray(w * h * 4);
  fillAnalyticEllipse(orig, w, h, cx, cy, rx, ry, 0, 20, 60, 180);

  const cw2 = evaluateReconstructionAccuracy(
    orig,
    makeArcEllipseResult(w, h, cx, cy, rx, ry, 0, 1, 2, '#143CB4FF')
  );
  const ccw4 = evaluateReconstructionAccuracy(
    orig,
    makeArcEllipseResult(w, h, cx, cy, rx, ry, 0, 0, 4, '#143CB4FF')
  );

  assert.ok(cw2.geometryIoU >= 0.99, `CW 2-seg ellipse IoU too low: ${cw2.geometryIoU}`);
  assert.ok(cw2.iou >= 0.99, `CW 2-seg legacy IoU must no longer collapse: ${cw2.iou}`);
  assert.ok(cw2.boundaryF1 >= 0.99, `CW 2-seg boundaryF1 too low: ${cw2.boundaryF1}`);
  assert.equal(cw2.foregroundColorAccuracyPct, 100);
  assert.equal(cw2.meanForegroundDeltaE2000, 0);

  assert.ok(ccw4.geometryIoU >= 0.99, `CCW 4-seg ellipse IoU too low: ${ccw4.geometryIoU}`);
  assert.ok(ccw4.boundaryF1 >= 0.99, `CCW 4-seg boundaryF1 too low: ${ccw4.boundaryF1}`);
  assert.equal(ccw4.strictTopologyValid, true);
});

test('4. Rotated ellipse (both elliptical_arc and parameterized ellipse) scores accurately', () => {
  const w = 120, h = 100, cx = 60, cy = 50, rx = 40, ry = 18, rotDeg = 32;
  const orig = new Uint8ClampedArray(w * h * 4);
  fillAnalyticEllipse(orig, w, h, cx, cy, rx, ry, rotDeg, 15, 118, 110);

  const arcRes = makeArcEllipseResult(w, h, cx, cy, rx, ry, rotDeg, 1, 2, '#0F766EFF');
  const mArc = evaluateReconstructionAccuracy(orig, arcRes);
  assert.ok(mArc.geometryIoU >= 0.98, `Rotated elliptical_arc IoU too low: ${mArc.geometryIoU}`);
  assert.ok(mArc.boundaryF1 >= 0.98, `Rotated elliptical_arc bF1 too low: ${mArc.boundaryF1}`);
  assert.equal(mArc.foregroundColorAccuracyPct, 100);

  const { shape, edge } = makeRectShape(0, 10, 10, 110, 90, '#0F766EFF');
  shape.parameterized = { kind: 'ellipse', cx, cy, rx, ry, rotationDeg: rotDeg, confidence: 1 };
  const mParam = evaluateReconstructionAccuracy(orig, makeBaseResult(w, h, [shape], [edge]));
  assert.equal(mParam.geometryIoU, 1);
  assert.equal(mParam.boundaryF1, 1);
  assert.equal(mParam.foregroundColorAccuracyPct, 100);
});

test('5 & 6. Red-to-blue recoloring produces identical un-diluted foreground color scores across canvas sizes', () => {
  const runCase = (size: number) => {
    const orig = new Uint8ClampedArray(size * size * 4);
    fillSolidRect(orig, size, 5, 5, 15, 15, 220, 30, 30);
    const { shape, edge } = makeRectShape(0, 5, 5, 15, 15, '#0000FFFF');
    return evaluateReconstructionAccuracy(orig, makeBaseResult(size, size, [shape], [edge], { line: 4 }));
  };

  const small = runCase(20);
  const large = runCase(100);

  assert.equal(small.geometryIoU, 1);
  assert.equal(large.geometryIoU, 1);
  assert.equal(small.foregroundColorAccuracyPct, 0);
  assert.equal(large.foregroundColorAccuracyPct, 0);
  assert.equal(small.meanForegroundDeltaE2000, large.meanForegroundDeltaE2000);
  assert.equal(small.meanForegroundRgbError, large.meanForegroundRgbError);
  assert.ok(small.meanForegroundDeltaE2000 > 40);
  assert.ok(small.foregroundCoverage > large.foregroundCoverage * 10);
});

test('7, 8 & 9. Missing foreground reduces recall, extra foreground reduces precision, symmetric mismatch penalizes both', () => {
  const w = 60, h = 40;
  const ref = new Uint8ClampedArray(w * h * 4);
  fillSolidRect(ref, w, 10, 10, 30, 30, 0, 0, 0); // 400 px

  // Missing half (200 px left half only)
  const missingHalf = new Uint8ClampedArray(w * h * 4);
  fillSolidRect(missingHalf, w, 10, 10, 20, 30, 0, 0, 0);
  const mMiss = evaluateRasterComparison(ref, missingHalf, w, h);
  assert.equal(mMiss.foregroundPrecision, 1);
  assert.equal(mMiss.foregroundRecall, 0.5);
  assert.equal(mMiss.falseNegativePx, 200);
  assert.equal(mMiss.falsePositivePx, 0);
  assert.equal(mMiss.symmetricMismatchPct, 50);

  // Extra region of identical 200 px outside reference
  const extraHalf = new Uint8ClampedArray(w * h * 4);
  fillSolidRect(extraHalf, w, 10, 10, 40, 30, 0, 0, 0); // 600 px = 400 TP + 200 FP
  const mExtra = evaluateRasterComparison(ref, extraHalf, w, h);
  assert.equal(mExtra.foregroundRecall, 1);
  assert.equal(mExtra.falsePositivePx, 200);
  assert.equal(mExtra.falseNegativePx, 0);
  assert.ok(Math.abs(mExtra.foregroundPrecision - 400 / 600) < 0.001);
  assert.ok(mExtra.backgroundAccuracyPct < 100);
  assert.ok(Math.abs(mExtra.symmetricMismatchPct - (200 / 600) * 100) < 0.05);
});

test('10. Transparent background never dilutes foreground accuracy (and matte handles semi-transparency)', () => {
  const w = 100, h = 100;
  const ref = new Uint8ClampedArray(w * h * 4);
  const recon = new Uint8ClampedArray(w * h * 4);
  fillSolidRect(ref, w, 40, 40, 50, 50, 255, 0, 0, 128);
  fillSolidRect(recon, w, 40, 40, 50, 50, 255, 0, 0, 128);
  const same = evaluateRasterComparison(ref, recon, w, h);
  assert.equal(same.foregroundColorAccuracyPct, 100);
  assert.equal(same.backgroundAccuracyPct, 100);
  assert.equal(same.meanForegroundDeltaE2000, 0);
  assert.equal(same.geometryIoU, 1);

  // Different foreground color with 99% transparent canvas still shows 0% fg color acc
  fillSolidRect(recon, w, 40, 40, 50, 50, 0, 255, 0, 128);
  const diff = evaluateRasterComparison(ref, recon, w, h);
  assert.equal(diff.foregroundColorAccuracyPct, 0);
  assert.equal(diff.backgroundAccuracyPct, 100);
  assert.ok(diff.meanForegroundDeltaE2000 > 30);
});

test('11. Hole removal and extra holes are detected by raster topology validation', () => {
  const w = 80, h = 80;
  const refWithHole = new Uint8ClampedArray(w * h * 4);
  fillSolidRect(refWithHole, w, 10, 10, 70, 70, 30, 41, 59);
  fillSolidRect(refWithHole, w, 28, 28, 52, 52, 0, 0, 0, 0);

  // Solid rectangle missing the hole
  const { shape, edge } = makeRectShape(0, 10, 10, 70, 70, '#1E293BFF');
  const mMissing = evaluateReconstructionAccuracy(
    refWithHole,
    makeBaseResult(w, h, [shape], [edge], { line: 4 })
  );
  assert.equal(mMissing.refHoleCount, 1);
  assert.equal(mMissing.reconHoleCount, 0);
  assert.equal(mMissing.missingHoleLoops, 1);
  assert.equal(mMissing.strictTopologyValid, false);

  // Solid reference compared against vector with extra hole
  const solidRef = new Uint8ClampedArray(w * h * 4);
  fillSolidRect(solidRef, w, 10, 10, 70, 70, 30, 41, 59);
  const holeEdge = makeRectEdge(1, 28, 28, 52, 52);
  const holeLoop: PlanarLoop = {
    edgeRefs: [{ edgeId: 1, reversed: true }],
    areaSigned: -24 * 24,
    bbox: { minX: 28, minY: 28, maxX: 52, maxY: 52 },
  };
  const withHole = makeRectShape(0, 10, 10, 70, 70, '#1E293BFF', [holeLoop]);
  const mExtra = evaluateReconstructionAccuracy(
    solidRef,
    makeBaseResult(w, h, [withHole.shape], [withHole.edge, holeEdge], { line: 8 }, 1)
  );
  assert.equal(mExtra.extraHoleLoops, 1);
  assert.equal(mExtra.strictTopologyValid, false);
});

test('12. Identical geometry and colors produce perfect scores across all metrics', () => {
  const w = 50, h = 50;
  const buf = new Uint8ClampedArray(w * h * 4);
  fillSolidRect(buf, w, 8, 8, 40, 42, 20, 60, 45);
  const m = evaluateRasterComparison(buf, buf, w, h);
  assert.equal(m.geometryIoU, 1);
  assert.equal(m.foregroundPrecision, 1);
  assert.equal(m.foregroundRecall, 1);
  assert.equal(m.foregroundF1, 1);
  assert.equal(m.symmetricMismatchPct, 0);
  assert.equal(m.foregroundColorAccuracyPct, 100);
  assert.equal(m.backgroundAccuracyPct, 100);
  assert.equal(m.meanForegroundRgbError, 0);
  assert.equal(m.meanForegroundDeltaE2000, 0);
  assert.equal(m.boundaryPrecision, 1);
  assert.equal(m.boundaryRecall, 1);
  assert.equal(m.boundaryF1, 1);
  assert.equal(m.symmetricChamferPx, 0);
  assert.equal(m.hausdorffPx, 0);
  assert.equal(m.overallPixelAccuracyPct, 100);
  assert.equal(m.legacyMismatchPct, 0);
});

test('Boundary EDT tolerance, empty contours, self-intersections, and invalid closed paths are validated', () => {
  const w = 40, h = 40;
  const ref = new Uint8ClampedArray(w * h * 4);
  const shifted = new Uint8ClampedArray(w * h * 4);
  fillSolidRect(ref, w, 10, 10, 30, 30, 0, 0, 0);
  fillSolidRect(shifted, w, 11, 10, 31, 30, 0, 0, 0); // 1px horizontal shift

  const tight = evaluateRasterComparison(ref, shifted, w, h, { boundaryTolerancePx: 0.5 });
  const loose = evaluateRasterComparison(ref, shifted, w, h, { boundaryTolerancePx: 1.5 });
  // On a 1px horizontal shift, vertical walls miss 0.5px tolerance while overlapping
  // horizontal top/bottom edges remain at d=0 (bF1 = ~0.7436, strictly < 1.0).
  assert.ok(
    tight.boundaryF1 < 0.8 && tight.boundaryF1 < loose.boundaryF1,
    `1px shift should drop strictly under 0.5px tolerance vs 1.5px, got tight=${tight.boundaryF1}, loose=${loose.boundaryF1}`
  );
  assert.equal(loose.boundaryF1, 1, '1px shift should pass 1.5px Euclidean tolerance');
  assert.equal(loose.hausdorffPx, 1);

  // Empty recon vs non-empty ref
  const empty = new Uint8ClampedArray(w * h * 4);
  const mEmpty = evaluateRasterComparison(ref, empty, w, h);
  assert.equal(mEmpty.boundaryF1, 0);
  assert.equal(mEmpty.boundaryRecall, 0);
  assert.equal(mEmpty.boundaryPrecision, 0);
  assert.equal(mEmpty.geometryIoU, 0);
  assert.equal(mEmpty.foregroundRecall, 0);

  // Self-intersecting bowtie polygon detected
  const bowtieEdge: PlanarEdge = {
    id: 0,
    leftRegion: 0,
    rightRegion: -1,
    startVertex: { x: 10, y: 10 },
    endVertex: { x: 10, y: 10 },
    isClosedLoop: true,
    rawPoints: [],
    simplifiedPoints: [],
    cornerIndices: [],
    avgGapColorHex: null,
    segments: [
      { type: 'line', p0: { x: 10, y: 10 }, p1: { x: 30, y: 30 } },
      { type: 'line', p0: { x: 30, y: 30 }, p1: { x: 30, y: 10 } },
      { type: 'line', p0: { x: 30, y: 10 }, p1: { x: 10, y: 30 } },
      { type: 'line', p0: { x: 10, y: 30 }, p1: { x: 10, y: 10 } },
    ],
  };
  const bowtieLoop: PlanarLoop = {
    edgeRefs: [{ edgeId: 0, reversed: false }],
    areaSigned: 0,
    bbox: { minX: 10, minY: 10, maxX: 30, maxY: 30 },
  };
  const mBowtie = evaluateReconstructionAccuracy(
    ref,
    makeBaseResult(
      w,
      h,
      [
        {
          id: 0,
          regionId: 0,
          colorHex: '#000000FF',
          areaPx: 0,
          outerLoop: bowtieLoop,
          holeLoops: [],
          parameterized: null,
          parentRegionId: null,
          depth: 0,
        },
      ],
      [bowtieEdge]
    )
  );
  assert.ok(mBowtie.topologyDiagnostics.selfIntersections >= 1);
  assert.equal(mBowtie.topologyValid, false);

  // Broken closed path detected even if graphReport claims isValid: true
  const brokenEdge: PlanarEdge = {
    id: 0,
    leftRegion: 0,
    rightRegion: -1,
    startVertex: { x: 10, y: 10 },
    endVertex: { x: 20, y: 20 },
    isClosedLoop: true,
    rawPoints: [],
    simplifiedPoints: [],
    cornerIndices: [],
    avgGapColorHex: null,
    segments: [
      { type: 'line', p0: { x: 10, y: 10 }, p1: { x: 30, y: 10 } },
      { type: 'line', p0: { x: 30, y: 10 }, p1: { x: 20, y: 25 } },
    ],
  };
  const mBroken = evaluateReconstructionAccuracy(
    ref,
    makeBaseResult(
      w,
      h,
      [
        {
          id: 0,
          regionId: 0,
          colorHex: '#000000FF',
          areaPx: 100,
          outerLoop: bowtieLoop,
          holeLoops: [],
          parameterized: null,
          parentRegionId: null,
          depth: 0,
        },
      ],
      [brokenEdge]
    )
  );
  assert.equal(mBroken.topologyDiagnostics.invalidClosedPaths, 1);
  assert.equal(mBroken.topologyValid, false);
});

// M-02 (sampleLoopDensePoints elliptical_arc sampling) and M-06 (sharp SVG round-trip validation)
// are now covered by executable regression tests in src/engine/svgRoundTrip.test.ts.
test.todo(
  'Future [M-06b]: software rasterizer parity for gap_filler, pure_outline, centerline, and stroke_edges (currently explicitly reported as unsupported in svgRoundTrip.ts)'
);

