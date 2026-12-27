import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCorners,
  CORNER_KAPPA,
  DEFAULT_CORNER_EDIT,
  listCorners,
} from './cornerModel';
import { PlanarGraphData } from './planarGraph';
import { PipelineStageCache } from './stageCache';
import {
  CornerEditSettings,
  CurveSegment,
  DEFAULT_CONFIG,
  PlanarEdge,
  Point2D,
  VectorizerConfig,
} from './types';
import { vectorizeWithPipeline } from './vectorizer';

function cloneConfig(): VectorizerConfig {
  return {
    ...DEFAULT_CONFIG,
    processing: {
      ...DEFAULT_CONFIG.processing,
      palette: [...DEFAULT_CONFIG.processing.palette],
      shapes: { ...DEFAULT_CONFIG.processing.shapes },
    },
    output: {
      ...DEFAULT_CONFIG.output,
      parameterized_shapes: { ...DEFAULT_CONFIG.output.parameterized_shapes },
      allowed_curves: { ...DEFAULT_CONFIG.output.allowed_curves },
      gap_filler: { ...DEFAULT_CONFIG.output.gap_filler },
      dxf: { ...DEFAULT_CONFIG.output.dxf },
    },
  };
}

function getSegEnd(seg: CurveSegment): Point2D {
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

function makeSquareGraph(x = 10, y = 10, size = 100): PlanarGraphData {
  const tl = { x, y };
  const tr = { x: x + size, y };
  const br = { x: x + size, y: y + size };
  const bl = { x, y: y + size };
  const segments: CurveSegment[] = [
    { type: 'line', p0: tl, p1: tr },
    { type: 'line', p0: tr, p1: br },
    { type: 'line', p0: br, p1: bl },
    { type: 'line', p0: bl, p1: tl },
  ];
  const edge: PlanarEdge = {
    id: 0,
    leftRegion: 0,
    rightRegion: -1,
    startVertex: tl,
    endVertex: tl,
    rawPoints: [tl, tr, br, bl],
    simplifiedPoints: [tl, tr, br, bl],
    cornerIndices: [0, 1, 2, 3],
    segments,
    isClosedLoop: true,
    avgGapColorHex: null,
  };
  return {
    regions: new Map([
      [
        0,
        {
          regionId: 0,
          paletteId: 0,
          colorHex: '#2563EBFF',
          pixelCount: size * size,
          alphaAreaPx: size * size,
          interiorPoint: { x: x + size / 2, y: y + size / 2 },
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
            areaSigned: size * size,
            bbox: { minX: x, minY: y, maxX: x + size, maxY: y + size },
          },
        ],
      ],
    ]),
    removedNoiseShapes: 0,
    vertexCount: 1,
    sharpCorners: 4,
    smoothNodes: 0,
  };
}

function makeCircleGraph(cx = 50, cy = 50, r = 30): PlanarGraphData {
  const top = { x: cx, y: cy - r };
  const right = { x: cx + r, y: cy };
  const bottom = { x: cx, y: cy + r };
  const left = { x: cx - r, y: cy };
  const segments: CurveSegment[] = [
    { type: 'circular_arc', p0: top, p1: right, r, largeArc: 0, sweep: 1, cx, cy },
    { type: 'circular_arc', p0: right, p1: bottom, r, largeArc: 0, sweep: 1, cx, cy },
    { type: 'circular_arc', p0: bottom, p1: left, r, largeArc: 0, sweep: 1, cx, cy },
    { type: 'circular_arc', p0: left, p1: top, r, largeArc: 0, sweep: 1, cx, cy },
  ];
  const edge: PlanarEdge = {
    id: 0,
    leftRegion: 0,
    rightRegion: -1,
    startVertex: top,
    endVertex: top,
    rawPoints: [top, right, bottom, left],
    simplifiedPoints: [top, right, bottom, left],
    cornerIndices: [],
    segments,
    isClosedLoop: true,
    avgGapColorHex: null,
  };
  return {
    regions: new Map([
      [
        0,
        {
          regionId: 0,
          paletteId: 0,
          colorHex: '#DC2626FF',
          pixelCount: Math.round(Math.PI * r * r),
          alphaAreaPx: Math.PI * r * r,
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
            areaSigned: Math.PI * r * r,
            bbox: { minX: cx - r, minY: cy - r, maxX: cx + r, maxY: cy + r },
          },
        ],
      ],
    ]),
    removedNoiseShapes: 0,
    vertexCount: 1,
    sharpCorners: 0,
    smoothNodes: 4,
  };
}

function makeAdjacentRegionsGraph(): PlanarGraphData {
  // Two rectangles touching along a stepped shared boundary edge (id=1)
  // Region 0 (left) references edge 1 forward; Region 1 (right) references edge 1 reversed.
  // Outer vertices (50, 10) and (50, 110) are junctions and must NOT move or be listed.
  const jTop = { x: 50, y: 10 };
  const jBot = { x: 50, y: 110 };

  const sharedSegs: CurveSegment[] = [
    { type: 'line', p0: jTop, p1: { x: 50, y: 50 } },
    { type: 'line', p0: { x: 50, y: 50 }, p1: { x: 70, y: 50 } },
    { type: 'line', p0: { x: 70, y: 50 }, p1: { x: 70, y: 80 } },
    { type: 'line', p0: { x: 70, y: 80 }, p1: { x: 50, y: 80 } },
    { type: 'line', p0: { x: 50, y: 80 }, p1: jBot },
  ];

  const leftOuter: PlanarEdge = {
    id: 0,
    leftRegion: 0,
    rightRegion: -1,
    startVertex: jBot,
    endVertex: jTop,
    rawPoints: [jBot, { x: 10, y: 110 }, { x: 10, y: 10 }, jTop],
    simplifiedPoints: [jBot, { x: 10, y: 110 }, { x: 10, y: 10 }, jTop],
    cornerIndices: [1, 2],
    segments: [
      { type: 'line', p0: jBot, p1: { x: 10, y: 110 } },
      { type: 'line', p0: { x: 10, y: 110 }, p1: { x: 10, y: 10 } },
      { type: 'line', p0: { x: 10, y: 10 }, p1: jTop },
    ],
    isClosedLoop: false,
    avgGapColorHex: null,
  };

  const sharedEdge: PlanarEdge = {
    id: 1,
    leftRegion: 1,
    rightRegion: 0,
    startVertex: jTop,
    endVertex: jBot,
    rawPoints: [jTop, { x: 50, y: 50 }, { x: 70, y: 50 }, { x: 70, y: 80 }, { x: 50, y: 80 }, jBot],
    simplifiedPoints: [jTop, { x: 50, y: 50 }, { x: 70, y: 50 }, { x: 70, y: 80 }, { x: 50, y: 80 }, jBot],
    cornerIndices: [1, 2, 3, 4],
    segments: sharedSegs,
    isClosedLoop: false,
    avgGapColorHex: '#334155FF',
  };

  const rightOuter: PlanarEdge = {
    id: 2,
    leftRegion: 1,
    rightRegion: -1,
    startVertex: jBot,
    endVertex: jTop,
    rawPoints: [jBot, { x: 110, y: 110 }, { x: 110, y: 10 }, jTop],
    simplifiedPoints: [jBot, { x: 110, y: 110 }, { x: 110, y: 10 }, jTop],
    cornerIndices: [1, 2],
    segments: [
      { type: 'line', p0: jBot, p1: { x: 110, y: 110 } },
      { type: 'line', p0: { x: 110, y: 110 }, p1: { x: 110, y: 10 } },
      { type: 'line', p0: { x: 110, y: 10 }, p1: jTop },
    ],
    isClosedLoop: false,
    avgGapColorHex: null,
  };

  return {
    regions: new Map([
      [
        0,
        {
          regionId: 0,
          paletteId: 0,
          colorHex: '#1D4ED8FF',
          pixelCount: 4600,
          alphaAreaPx: 4600,
          interiorPoint: { x: 30, y: 60 },
        },
      ],
      [
        1,
        {
          regionId: 1,
          paletteId: 1,
          colorHex: '#F59E0BFF',
          pixelCount: 5400,
          alphaAreaPx: 5400,
          interiorPoint: { x: 90, y: 60 },
        },
      ],
    ]),
    edges: [leftOuter, sharedEdge, rightOuter],
    loopsByRegion: new Map([
      [
        0,
        [
          {
            edgeRefs: [
              { edgeId: 0, reversed: false },
              { edgeId: 1, reversed: false },
            ],
            areaSigned: 4600,
            bbox: { minX: 10, minY: 10, maxX: 70, maxY: 110 },
          },
        ],
      ],
      [
        1,
        [
          {
            edgeRefs: [
              { edgeId: 1, reversed: true },
              { edgeId: 2, reversed: true },
            ],
            areaSigned: 5400,
            bbox: { minX: 50, minY: 10, maxX: 110, maxY: 110 },
          },
        ],
      ],
    ]),
    removedNoiseShapes: 0,
    vertexCount: 2,
    sharpCorners: 8,
    smoothNodes: 0,
  };
}

function makeRasterSquare(width = 80, height = 80): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const inside = x >= 15 && x < 65 && y >= 15 && y < 65;
      if (inside) {
        data[idx] = 30;
        data[idx + 1] = 64;
        data[idx + 2] = 175;
        data[idx + 3] = 255;
      } else {
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
        data[idx + 3] = 255;
      }
    }
  }
  return data;
}

test('square: 4 sharp corners; all_round creates 4 cubic fillets; reset matches original exactly', () => {
  const orig = makeSquareGraph(10, 10, 100);
  const origSnapshot = JSON.stringify(orig.edges);

  const corners = listCorners(orig, DEFAULT_CORNER_EDIT);
  assert.equal(corners.length, 4);
  for (const c of corners) {
    assert.equal(c.autoType, 'sharp');
    assert.equal(c.type, 'sharp');
    assert.equal(c.manual, false);
    assert.ok(Math.abs(c.turnDeg - 90) < 1e-6);
    assert.ok(Math.abs(c.score - 900) < 1e-6);
    assert.equal(c.radius, 0);
  }

  const roundedSettings: CornerEditSettings = {
    mode: 'all_round',
    sharpCount: null,
    radiusMode: 'default',
    relative: 0,
    manual: [],
  };
  const rounded = applyCorners(orig, roundedSettings);
  assert.notEqual(rounded, orig);
  assert.equal(JSON.stringify(orig.edges), origSnapshot, 'Input graph must not be mutated');

  const segs = rounded.edges[0].segments;
  const cubics = segs.filter((s) => s.type === 'cubic');
  const lines = segs.filter((s) => s.type === 'line');
  assert.equal(cubics.length, 4);
  assert.equal(lines.length, 4);

  // Verify default fillet distance d = 2 and kappa = 0.5523 on top-left corner (10,10)
  const tlFillet = cubics.find(
    (s) => s.type === 'cubic' && Math.abs(s.p0.x - 10) < 1e-6 && Math.abs(s.p0.y - 12) < 1e-6
  );
  assert.ok(tlFillet && tlFillet.type === 'cubic');
  assert.ok(Math.abs(tlFillet.p3.x - 12) < 1e-6 && Math.abs(tlFillet.p3.y - 10) < 1e-6);
  assert.ok(Math.abs(tlFillet.p1.y - (12 - 2 * CORNER_KAPPA)) < 1e-6);
  assert.ok(Math.abs(tlFillet.p2.x - (12 - 2 * CORNER_KAPPA)) < 1e-6);

  // Segment chain must stay strictly closed with continuous endpoints
  for (let i = 0; i < segs.length; i++) {
    const end = getSegEnd(segs[i]);
    const nextStart = segs[(i + 1) % segs.length].p0;
    assert.ok(Math.hypot(end.x - nextStart.x, end.y - nextStart.y) < 1e-6);
  }

  // Re-applying default settings to the original graph yields exact original geometry
  const reset = applyCorners(orig, DEFAULT_CORNER_EDIT);
  assert.equal(JSON.stringify(reset.edges), origSnapshot);
});

test('circle: detects 0 corners and leaves circular_arc segments untouched', () => {
  const circle = makeCircleGraph(50, 50, 30);
  const corners = listCorners(circle, DEFAULT_CORNER_EDIT);
  assert.equal(corners.length, 0);

  const edited = applyCorners(circle, {
    mode: 'all_sharp',
    sharpCount: null,
    radiusMode: 'default',
    relative: 0,
    manual: [],
  });
  assert.deepEqual(edited.edges, circle.edges);
});

test('adjacent regions: shared edge stays identical with zero gap and junctions never move', () => {
  const graph = makeAdjacentRegionsGraph();
  const corners = listCorners(graph, DEFAULT_CORNER_EDIT);

  // Junctions (50, 10) and (50, 110) must NOT be listed
  assert.equal(
    corners.some((c) => Math.hypot(c.x - 50, c.y - 10) < 0.5 || Math.hypot(c.x - 50, c.y - 110) < 0.5),
    false
  );
  // Expect 2 outer corners on left edge + 4 on shared edge + 2 on right edge = 8
  assert.equal(corners.length, 8);

  const rounded = applyCorners(graph, {
    mode: 'all_round',
    sharpCount: null,
    radiusMode: 'relative',
    relative: 50, // d = 2 * 2^(50/50) = 4 px
    manual: [],
  });

  // Junction endpoints of all 3 edges must remain strictly identical
  for (const eid of [0, 1, 2]) {
    const segs = rounded.edges[eid].segments;
    const origSegs = graph.edges[eid].segments;
    const origStart = origSegs[0].p0;
    const origEnd = getSegEnd(origSegs[origSegs.length - 1]);
    assert.ok(Math.hypot(segs[0].p0.x - origStart.x, segs[0].p0.y - origStart.y) < 1e-6);
    const newEnd = getSegEnd(segs[segs.length - 1]);
    assert.ok(Math.hypot(newEnd.x - origEnd.x, newEnd.y - origEnd.y) < 1e-6);
  }

  // Both regions still reference the exact same shared edgeId=1 (zero gap by construction)
  const leftRef = rounded.loopsByRegion.get(0)![0].edgeRefs.find((r) => r.edgeId === 1)!;
  const rightRef = rounded.loopsByRegion.get(1)![0].edgeRefs.find((r) => r.edgeId === 1)!;
  assert.equal(leftRef.reversed, false);
  assert.equal(rightRef.reversed, true);

  // Shared edge segments are now continuous and rounded (4 cubics along the 4 internal bends)
  const sharedSegs = rounded.edges[1].segments;
  assert.equal(sharedSegs.filter((s) => s.type === 'cubic').length, 4);
  for (let i = 0; i < sharedSegs.length - 1; i++) {
    const end = getSegEnd(sharedSegs[i]);
    const nextStart = sharedSegs[i + 1].p0;
    assert.ok(Math.hypot(end.x - nextStart.x, end.y - nextStart.y) < 1e-6);
  }
});

test('priority, sharpCount, relative radius cap, and manual matching within 1.5px', () => {
  const sq = makeSquareGraph(0, 0, 100);
  const settings: CornerEditSettings = {
    mode: 'all_round',
    sharpCount: 2, // overridden by mode='all_round'
    radiusMode: 'relative',
    relative: 100, // d = 2 * 2^2 = 8 px (<= 0.45 * 100)
    manual: [{ x: 0.9, y: 0.8, type: 'sharp' }], // within 1.5px of (0,0)
  };
  const listed = listCorners(sq, settings);
  const tl = listed.find((c) => Math.abs(c.x) < 1e-6 && Math.abs(c.y) < 1e-6)!;
  assert.equal(tl.manual, true);
  assert.equal(tl.type, 'sharp');
  assert.equal(tl.radius, 0);

  const others = listed.filter((c) => c !== tl);
  assert.equal(others.length, 3);
  for (const c of others) {
    assert.equal(c.manual, false);
    assert.equal(c.type, 'rounded');
    assert.ok(Math.abs(c.radius - 8) < 1e-6);
  }

  // Verify sharpCount works when mode='auto'
  const byCount = listCorners(sq, {
    mode: 'auto',
    sharpCount: 2,
    radiusMode: 'default',
    relative: 0,
    manual: [],
  });
  assert.equal(byCount.filter((c) => c.type === 'sharp').length, 2);
  assert.equal(byCount.filter((c) => c.type === 'rounded').length, 2);
});

test('curved arm trimming uses de Casteljau and preserves curve primitives', () => {
  const cx = 50;
  const cy = 50;
  const r = 40;
  // Closed shape with two 90-degree circular arcs meeting at sharp corners
  const p0 = { x: cx - r, y: cy };
  const p1 = { x: cx, y: cy - r };
  const p2 = { x: cx + r, y: cy };
  const graph: PlanarGraphData = {
    regions: new Map([
      [
        0,
        {
          regionId: 0,
          paletteId: 0,
          colorHex: '#10B981FF',
          pixelCount: 1000,
          alphaAreaPx: 1000,
          interiorPoint: { x: cx, y: cy - 15 },
        },
      ],
    ]),
    edges: [
      {
        id: 0,
        leftRegion: 0,
        rightRegion: -1,
        startVertex: p0,
        endVertex: p0,
        rawPoints: [p0, p1, p2],
        simplifiedPoints: [p0, p1, p2],
        cornerIndices: [0, 2],
        segments: [
          { type: 'circular_arc', p0, p1: p2, r, largeArc: 0, sweep: 1, cx, cy },
          { type: 'line', p0: p2, p1: p0 },
        ],
        isClosedLoop: true,
        avgGapColorHex: null,
      },
    ],
    loopsByRegion: new Map([
      [
        0,
        [
          {
            edgeRefs: [{ edgeId: 0, reversed: false }],
            areaSigned: 1000,
            bbox: { minX: cx - r, minY: cy - r, maxX: cx + r, maxY: cy },
          },
        ],
      ],
    ]),
    removedNoiseShapes: 0,
    vertexCount: 1,
    sharpCorners: 2,
    smoothNodes: 0,
  };

  const edited = applyCorners(graph, {
    mode: 'all_round',
    sharpCount: null,
    radiusMode: 'default',
    relative: 0,
    manual: [],
  });
  const segs = edited.edges[0].segments;
  const arcCubics = segs.filter((s) => s.type === 'cubic');
  assert.ok(arcCubics.length >= 4, 'Curved arc arm must stay cubic via de Casteljau, never flattened to line');
  // Original circular_arc must remain unmutated
  assert.equal(graph.edges[0].segments[0].type, 'circular_arc');
});

test('default corner_edit matches omitting corner_edit identically, and stage4 cache stays unmutated', () => {
  const data = makeRasterSquare(80, 80);
  const cache = new PipelineStageCache();

  const cfgNone = cloneConfig();
  delete cfgNone.corner_edit;
  const resNone = vectorizeWithPipeline(data, 80, 80, cfgNone, { cache });
  const stage4OrigJson = JSON.stringify(cache.stage4!.graph.edges);

  const cfgDefault = cloneConfig();
  cfgDefault.corner_edit = { ...DEFAULT_CORNER_EDIT };
  const resDefault = vectorizeWithPipeline(data, 80, 80, cfgDefault, { cache });

  assert.equal(resDefault.svg, resNone.svg);
  assert.equal(resDefault.dxf, resNone.dxf);
  assert.equal(resDefault.stageReport?.cacheHits.curve_fitting, true);

  // Applying all_round hits stage4 cache, edits output, and does NOT mutate cached graph
  const cfgRound = cloneConfig();
  cfgRound.corner_edit = {
    mode: 'all_round',
    sharpCount: null,
    radiusMode: 'default',
    relative: 0,
    manual: [],
  };
  const resRound = vectorizeWithPipeline(data, 80, 80, cfgRound, { cache });
  assert.equal(resRound.stageReport?.cacheHits.curve_fitting, true);
  assert.equal(JSON.stringify(cache.stage4!.graph.edges), stage4OrigJson);
  assert.notEqual(resRound.svg, resNone.svg);
  assert.ok(resRound.svg.includes(' C '), 'Rounded square SVG should contain cubic Bezier fillets');

  // Resetting back to default produces the exact original SVG and DXF again
  const resReset = vectorizeWithPipeline(data, 80, 80, cfgDefault, { cache });
  assert.equal(resReset.svg, resNone.svg);
  assert.equal(resReset.dxf, resNone.dxf);

  // Centerline mode skips applyCorners
  const cfgCenter = cloneConfig();
  cfgCenter.output.draw_style = 'centerline';
  cfgCenter.corner_edit = {
    mode: 'all_round',
    sharpCount: null,
    radiusMode: 'default',
    relative: 0,
    manual: [],
  };
  const resCenterWithEdit = vectorizeWithPipeline(data, 80, 80, cfgCenter);
  const cfgCenterNone = cloneConfig();
  cfgCenterNone.output.draw_style = 'centerline';
  const resCenterNoEdit = vectorizeWithPipeline(data, 80, 80, cfgCenterNone);
  assert.equal(resCenterWithEdit.svg, resCenterNoEdit.svg);
  assert.equal(resCenterWithEdit.dxf, resCenterNoEdit.dxf);
});

function blankGraph(edge: any): any {
  return {
    regions: new Map(),
    edges: [edge],
    loopsByRegion: new Map(),
    removedNoiseShapes: 0,
    vertexCount: 0,
    sharpCorners: 0,
    smoothNodes: 0,
  };
}

function closedEdge(segments: any[]): any {
  return {
    id: 0,
    leftRegion: 0,
    rightRegion: -1,
    startVertex: segments[0].p0,
    endVertex: segments[0].p0,
    rawPoints: [],
    simplifiedPoints: [],
    cornerIndices: [],
    segments,
    isClosedLoop: true,
    avgGapColorHex: null,
  };
}

test('a small smooth circle has no corners, so all_sharp leaves it round', () => {
  const r = 4;
  const k = 0.5523 * r;
  const cubic = (p0: number[], p1: number[], p2: number[], p3: number[]) => ({
    type: 'cubic',
    p0: { x: p0[0], y: p0[1] },
    p1: { x: p1[0], y: p1[1] },
    p2: { x: p2[0], y: p2[1] },
    p3: { x: p3[0], y: p3[1] },
  });
  const graph = blankGraph(
    closedEdge([
      cubic([14, 10], [14, 10 + k], [10 + k, 14], [10, 14]),
      cubic([10, 14], [10 - k, 14], [6, 10 + k], [6, 10]),
      cubic([6, 10], [6, 10 - k], [10 - k, 6], [10, 6]),
      cubic([10, 6], [10 + k, 6], [14, 10 - k], [14, 10]),
    ])
  );
  assert.equal(listCorners(graph).length, 0);
});

test('the four canvas corners are never counted or rounded', () => {
  const line = (a: number, b: number, c: number, d: number) => ({
    type: 'line',
    p0: { x: a, y: b },
    p1: { x: c, y: d },
  });
  const graph = blankGraph(
    closedEdge([
      line(0, 0, 100, 0),
      line(100, 0, 100, 50),
      line(100, 50, 0, 50),
      line(0, 50, 0, 0),
    ])
  );
  const canvas = { width: 100, height: 50 };
  assert.equal(listCorners(graph, undefined, canvas).length, 0);
  const settings = {
    mode: 'all_round' as const,
    sharpCount: null,
    radiusMode: 'default' as const,
    relative: 0,
    manual: [],
  };
  assert.equal(applyCorners(graph, settings, canvas), graph);
});
