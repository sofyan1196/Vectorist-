import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampPanOffset,
  computeFitZoom,
  computeZoomedCanvasSize,
} from '../components/viewportMath';
import {
  hydrateVectorDocumentFromSvg,
  parseSvgPathToLoops,
} from '../editor/svgHydrator';
import {
  createHistoryState,
  pushCheckpointState,
  pushHistoryState,
  redoHistoryState,
  replacePresentState,
  undoHistoryState,
} from '../editor/useEditorHistory';
import {
  buildVectorResultFromDocument,
  createVectorDocumentFromResult,
  deleteLayer,
  getSegmentEndPoint,
  moveLayerNode,
  moveLayerOrder,
  serializeDocumentToSvg,
  setCanvasBackground,
  toggleLayerLock,
  toggleLayerVisibility,
  updateLayerColor,
} from '../editor/VectorDocument';
import {
  buildConversionPayload,
  MAX_PALETTE_HEXES,
  MAX_SVG_HISTORY_CHARS,
  restoreConfigFromSnapshot,
  toConfigSnapshot,
} from '../services/historyPayload';
import {
  createFallbackMlStatus,
  validateMlInferenceBaseUrl,
} from '../services/mlInferenceClient';
import { VectorJobClient } from '../services/vectorJobClient';
import { detectRasterDegradation } from './preprocess';
import { applyDetailLevelPreset } from './presets';
import {
  assessInputResolution,
  getDimensionsForResolutionMode,
} from './resolutionPolicy';
import { generateDxf } from './shapesAndExport';
import {
  buildPngExportSvg,
  generateEpsVector,
  generatePdfVector,
  generatePdfVectorString,
  optimizeSvg,
} from './exporters';
import { ellipticalArcToCubics, quadraticToCubic } from './exporters/geometryMath';
import { PipelineStageCache } from './stageCache';
import { DEFAULT_CONFIG, PlanarEdge, VectorizerConfig, VectorizeResult } from './types';
import { vectorizeImageData, vectorizeWithPipeline } from './vectorizer';

function makeBuffer(w: number, h: number): Uint8ClampedArray {
  return new Uint8ClampedArray(w * h * 4);
}

function fillRect(
  buf: Uint8ClampedArray,
  w: number,
  x0: number,
  y0: number,
  rw: number,
  rh: number,
  r: number,
  g: number,
  b: number,
  a = 255
) {
  for (let y = y0; y < y0 + rh; y++) {
    for (let x = x0; x < x0 + rw; x++) {
      const idx = (y * w + x) * 4;
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = a;
    }
  }
}

function fillCircle(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  radius: number,
  r: number,
  g: number,
  b: number,
  a = 255
) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d <= radius) {
        const idx = (y * w + x) * 4;
        buf[idx] = r;
        buf[idx + 1] = g;
        buf[idx + 2] = b;
        buf[idx + 3] = a;
      }
    }
  }
}

function cloneConfig(): VectorizerConfig {
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
}

test('planar vector graph shares exact boundary edge between adjacent regions', () => {
  const w = 40;
  const h = 40;
  const buf = makeBuffer(w, h);
  fillRect(buf, w, 4, 4, 16, 32, 37, 99, 235, 255); // left blue block
  fillRect(buf, w, 20, 4, 16, 32, 245, 158, 11, 255); // right amber block touching at x=20

  const res = vectorizeImageData(buf, w, h, cloneConfig());
  assert.equal(res.shapes.length, 2);
  // There must be an interior shared edge where leftRegion >= 0 and rightRegion >= 0
  const sharedEdges = res.edges.filter(
    (e) => e.leftRegion >= 0 && e.rightRegion >= 0
  );
  assert.ok(sharedEdges.length >= 1, 'Expected at least 1 shared planar edge');
  assert.ok(
    res.gapFillerColors.length >= 1,
    'Gap filler should emit blended boundary color when enabled'
  );
});

test('min_area_px removes tiny 1px noise speck', () => {
  const w = 40;
  const h = 40;
  const buf = makeBuffer(w, h);
  fillRect(buf, w, 4, 4, 30, 30, 15, 23, 42, 255);
  fillRect(buf, w, 2, 2, 1, 1, 239, 68, 68, 255); // 1px isolated noise speck

  const cfgClean = cloneConfig();
  cfgClean.processing.shapes.min_area_px = 2.0;
  const cleaned = vectorizeImageData(buf, w, h, cfgClean);

  const cfgKeep = cloneConfig();
  cfgKeep.processing.shapes.min_area_px = 0.05;
  const kept = vectorizeImageData(buf, w, h, cfgKeep);

  assert.equal(cleaned.shapes.length, 1);
  assert.equal(kept.shapes.length, 2);
  assert.ok(cleaned.stats.removedNoiseShapes >= 1);
});

test('palette transparent rule (#00000000) removes target background color', () => {
  const w = 40;
  const h = 40;
  const buf = makeBuffer(w, h);
  fillRect(buf, w, 0, 0, w, h, 255, 255, 255, 255);
  fillCircle(buf, w, h, 20, 20, 10, 16, 185, 129, 255);

  const cfg = cloneConfig();
  cfg.processing.palette = [
    {
      id: 'bg-remove',
      sourceHex: '#FFFFFFFF',
      targetHex: '#00000000',
      locked: false,
      action: 'transparent',
    },
  ];
  const res = vectorizeImageData(buf, w, h, cfg);
  assert.equal(res.shapes.length, 1);
  assert.equal(res.shapes[0].colorHex, '#10B981FF');
  assert.equal(res.shapes[0].parameterized?.kind, 'circle');
  assert.ok(res.svg.includes('<circle'));
});

test('flatten=true converts parameterized circle into standard path element', () => {
  const w = 40;
  const h = 40;
  const buf = makeBuffer(w, h);
  fillCircle(buf, w, h, 20, 20, 12, 37, 99, 235, 255);

  const cfg = cloneConfig();
  cfg.output.parameterized_shapes.flatten = true;
  const res = vectorizeImageData(buf, w, h, cfg);
  assert.ok(!res.svg.includes('<circle'));
  assert.ok(res.svg.includes('<path'));
});

test('draw_style=stroke_edges strokes each shared edge once without fill', () => {
  const w = 40;
  const h = 40;
  const buf = makeBuffer(w, h);
  fillRect(buf, w, 5, 5, 15, 25, 15, 23, 42, 255);
  fillRect(buf, w, 20, 5, 15, 25, 37, 99, 235, 255);

  const cfg = cloneConfig();
  cfg.output.draw_style = 'stroke_edges';
  const res = vectorizeImageData(buf, w, h, cfg);
  assert.ok(res.svg.includes('id="planar-stroke-edges"'));
  assert.ok(res.svg.includes('fill="none"'));
  assert.equal(res.gapFillerColors.length, 0);
});

test('DXF export honors compatibility level R12 vs R2000', () => {
  const w = 40;
  const h = 40;
  const buf = makeBuffer(w, h);
  fillCircle(buf, w, h, 20, 20, 12, 37, 99, 235, 255);

  const cfgR12 = cloneConfig();
  cfgR12.output.dxf.compatibility_level = 'R12';
  const resR12 = vectorizeImageData(buf, w, h, cfgR12);
  assert.ok(resR12.dxf.includes('AC1009'));

  const cfgR2000 = cloneConfig();
  cfgR2000.output.dxf.compatibility_level = 'R2000';
  const resR2000 = vectorizeImageData(buf, w, h, cfgR2000);
  assert.ok(resR2000.dxf.includes('AC1015'));
});

test('anti-aliased boundary does not spawn fake halo colors or out-of-bounds control points', () => {
  const w = 80;
  const h = 80;
  const buf = makeBuffer(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let r = 226, g = 232, b = 240;
      const d = Math.hypot(x - 40, y - 40);
      if (d <= 20) {
        const t = Math.max(0, Math.min(1, 20.5 - d));
        r = Math.round(r * (1 - t) + 15 * t);
        g = Math.round(g * (1 - t) + 23 * t);
        b = Math.round(b * (1 - t) + 42 * t);
      }
      buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = 255;
    }
  }
  const res = vectorizeImageData(buf, w, h, cloneConfig());
  assert.equal(res.palette.length, 2, 'Expected exactly 2 core colors without AA halo colors');
  for (const edge of res.edges) {
    for (const seg of edge.segments) {
      if (seg.type === 'quadratic') {
        assert.ok(seg.p1.x >= -2 && seg.p1.x <= w + 2, `Quadratic ctrl X out of bounds: ${seg.p1.x}`);
        assert.ok(seg.p1.y >= -2 && seg.p1.y <= h + 2, `Quadratic ctrl Y out of bounds: ${seg.p1.y}`);
      }
      if (seg.type === 'cubic') {
        assert.ok(seg.p1.x >= -2 && seg.p1.x <= w + 2, `Cubic cp1 X out of bounds: ${seg.p1.x}`);
        assert.ok(seg.p2.x >= -2 && seg.p2.x <= w + 2, `Cubic cp2 X out of bounds: ${seg.p2.x}`);
      }
    }
  }
});

test('AA boundary between dark navy and light slate does not fracture into unrelated 3rd color', () => {
  const w = 100;
  const h = 80;
  const buf = makeBuffer(w, h);
  // Light slate background (#E2E8F0)
  fillRect(buf, w, 0, 0, w, h, 226, 232, 240, 255);

  // Dark navy circle (#0F172A) with smooth 1.5px AA edge on left half
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.hypot(x - 35, y - 40);
      if (d <= 22) {
        const t = Math.max(0, Math.min(1, 22.0 - d));
        const idx = (y * w + x) * 4;
        buf[idx] = Math.round(226 * (1 - t) + 15 * t);
        buf[idx + 1] = Math.round(232 * (1 - t) + 23 * t);
        buf[idx + 2] = Math.round(240 * (1 - t) + 42 * t);
        buf[idx + 3] = 255;
      }
    }
  }

  // Pure white inner hole (#F8FAFC) inside navy circle
  fillCircle(buf, w, h, 35, 40, 8, 248, 250, 252, 255);

  // Separate teal block (#0D9488) on right half (whose RGB is near midpoint of #0F172A & #E2E8F0)
  fillRect(buf, w, 72, 20, 18, 40, 13, 148, 136, 255);

  const res = vectorizeImageData(buf, w, h, cloneConfig());
  const tealShapes = res.shapes.filter((s) => s.colorHex.startsWith('#0D9488'));
  const whiteShapes = res.shapes.filter((s) => s.colorHex.startsWith('#F8FAFC'));
  assert.equal(tealShapes.length, 1, 'Teal should only exist as its single block, not AA border fragments');
  assert.equal(whiteShapes.length, 1, 'Inner white ring #F8FAFC should stay distinct from #E2E8F0');
  assert.ok(res.shapes.length <= 5, `Expected clean low shape count, got ${res.shapes.length}`);
});

test('smooth circle produces zero false sharp corners while sharp rectangle keeps 4 corners', () => {
  const w = 100;
  const h = 100;

  // Circle test
  const circleBuf = makeBuffer(w, h);
  fillCircle(circleBuf, w, h, 50, 50, 26, 15, 23, 42, 255);
  const circleRes = vectorizeImageData(circleBuf, w, h, cloneConfig());
  assert.equal(
    circleRes.stats.sharpCorners,
    0,
    `Expected 0 sharp corners on smooth circle, got ${circleRes.stats.sharpCorners}`
  );
  assert.ok(
    circleRes.edges[0].simplifiedPoints.length <= 28,
    `Expected clean simplified circle (<28 nodes), got ${circleRes.edges[0].simplifiedPoints.length}`
  );

  // Sharp rectangle test
  const rectBuf = makeBuffer(w, h);
  fillRect(rectBuf, w, 20, 20, 60, 50, 37, 99, 235, 255);
  const rectRes = vectorizeImageData(rectBuf, w, h, cloneConfig());
  assert.equal(
    rectRes.stats.sharpCorners,
    4,
    `Expected 4 sharp corners on rectangle, got ${rectRes.stats.sharpCorners}`
  );
});

test('small r=18 and large r=92 circles stay smooth without false staircase corners or excessive nodes', () => {
  const smallBuf = makeBuffer(80, 80);
  fillCircle(smallBuf, 80, 80, 40, 40, 18, 15, 23, 42, 255);
  const smallRes = vectorizeImageData(smallBuf, 80, 80, cloneConfig());
  assert.equal(
    smallRes.stats.sharpCorners,
    0,
    `Expected 0 false corners on r=18 circle, got ${smallRes.stats.sharpCorners}`
  );
  assert.ok(
    smallRes.edges[0].simplifiedPoints.length <= 22,
    `Expected <= 22 nodes on r=18 circle, got ${smallRes.edges[0].simplifiedPoints.length}`
  );

  const largeBuf = makeBuffer(320, 240);
  fillCircle(largeBuf, 320, 240, 160, 120, 92, 30, 41, 59, 255);
  const largeRes = vectorizeImageData(largeBuf, 320, 240, cloneConfig());
  assert.equal(
    largeRes.stats.sharpCorners,
    0,
    `Expected 0 false corners on r=92 circle, got ${largeRes.stats.sharpCorners}`
  );
  assert.ok(
    largeRes.edges[0].simplifiedPoints.length <= 42,
    `Expected <= 42 nodes on r=92 circle, got ${largeRes.edges[0].simplifiedPoints.length}`
  );
});

test('rounded rectangle straight edges and thin 2px horizontal bar do not bow outward', () => {
  const w = 160;
  const h = 120;
  const buf = makeBuffer(w, h);

  // Rounded rectangle (x: 20..140, y: 16..104, r=18)
  for (let y = 16; y < 104; y++) {
    for (let x = 20; x < 140; x++) {
      const dx = x < 38 ? 38 - (x + 0.5) : x >= 122 ? x + 0.5 - 122 : 0;
      const dy = y < 34 ? 34 - (y + 0.5) : y >= 86 ? y + 0.5 - 86 : 0;
      if (dx === 0 || dy === 0 || Math.hypot(dx, dy) <= 18) {
        const idx = (y * w + x) * 4;
        buf[idx] = 15;
        buf[idx + 1] = 23;
        buf[idx + 2] = 42;
        buf[idx + 3] = 255;
      }
    }
  }
  // Inner circle hole so outer loop goes through cubic/line path fitting rather than parameterized rect
  fillCircle(buf, w, h, 80, 56, 16, 37, 99, 235, 255);
  // Thin 2px horizontal bar (x: 34..126, y: 88..90)
  fillRect(buf, w, 34, 88, 92, 2, 56, 189, 248, 255);

  const res = vectorizeImageData(buf, w, h, cloneConfig());

  // Outer rounded rect boundary edge (touches exterior -1) must contain straight line segments
  const outerEdge = res.edges.find((e) => e.leftRegion === -1 || e.rightRegion === -1);
  assert.ok(outerEdge, 'Expected outer rounded rectangle edge');
  const lineCount = outerEdge.segments.filter((s) => s.type === 'line').length;
  assert.ok(lineCount >= 4, `Expected >= 4 straight line segments on rounded_rect sides, got ${lineCount}`);

  // All cubic control points on outer rounded_rect must remain inside tight [19, 141] x [15, 105] bounds (zero ballooning)
  for (const seg of outerEdge.segments) {
    if (seg.type === 'cubic') {
      assert.ok(seg.p1.x >= 18.5 && seg.p1.x <= 141.5, `Rounded rect cp1.x bowed: ${seg.p1.x}`);
      assert.ok(seg.p1.y >= 14.5 && seg.p1.y <= 105.5, `Rounded rect cp1.y bowed: ${seg.p1.y}`);
      assert.ok(seg.p2.x >= 18.5 && seg.p2.x <= 141.5, `Rounded rect cp2.x bowed: ${seg.p2.x}`);
      assert.ok(seg.p2.y >= 14.5 && seg.p2.y <= 105.5, `Rounded rect cp2.y bowed: ${seg.p2.y}`);
    }
  }

  // Thin 2px bar shape must stay thin (all curve control points y within [86.5, 91.5])
  const barShape = res.shapes.find((s) => s.colorHex.startsWith('#38BDF8'));
  assert.ok(barShape, 'Expected thin #38BDF8 bar shape');
  for (const ref of barShape.outerLoop.edgeRefs) {
    const edge = res.edges[ref.edgeId];
    for (const seg of edge.segments) {
      const ptsToCheck =
        seg.type === 'line'
          ? [seg.p0, seg.p1]
          : seg.type === 'cubic'
            ? [seg.p0, seg.p1, seg.p2, seg.p3]
            : seg.type === 'quadratic'
              ? [seg.p0, seg.p1, seg.p2]
              : [seg.p0, seg.p1];
      for (const pt of ptsToCheck) {
        assert.ok(pt.y >= 86.5 && pt.y <= 91.5, `Thin bar bowed vertically to y=${pt.y}`);
      }
    }
  }
});

test('AA CNC mechanical bore (r=32), bolt hole (r=7), and rounded pocket (r=10) are smooth without period-2 scallops', () => {
  const w = 160;
  const h = 140;
  const buf = makeBuffer(w, h);

  // Fill backdrop #FFFFFF
  fillRect(buf, w, 0, 0, w, h, 255, 255, 255, 255);

  const blend = (bg: [number, number, number], fg: [number, number, number], t: number): [number, number, number] => [
    Math.round(bg[0] * (1 - t) + fg[0] * t),
    Math.round(bg[1] * (1 - t) + fg[1] * t),
    Math.round(bg[2] * (1 - t) + fg[2] * t),
  ];

  const paintAACircle = (cx: number, cy: number, radius: number, fg: [number, number, number]) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        if (d <= radius + 0.75) {
          const t = Math.max(0, Math.min(1, radius + 0.5 - d));
          const i = (y * w + x) * 4;
          const [r, g, b] = blend([buf[i], buf[i + 1], buf[i + 2]], fg, t);
          buf[i] = r;
          buf[i + 1] = g;
          buf[i + 2] = b;
          buf[i + 3] = 255;
        }
      }
    }
  };

  // Dark outer plate #334155 (20..140, 14..126, r=18)
  const plateColor: [number, number, number] = [51, 65, 85];
  const pocketColor: [number, number, number] = [148, 163, 184];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const dx = px < 38 ? 38 - px : px > 122 ? px - 122 : 0;
      const dy = py < 32 ? 32 - py : py > 108 ? py - 108 : 0;
      const distOut = dx === 0 || dy === 0 ? Math.max(20 - px, px - 140, 14 - py, py - 126) : Math.hypot(dx, dy) - 18;
      if (distOut <= 0.75) {
        const t = Math.max(0, Math.min(1, 0.5 - distOut));
        const i = (y * w + x) * 4;
        const [r, g, b] = blend([255, 255, 255], plateColor, t);
        buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = 255;
      }
    }
  }

  // Inner pocket #94A3B8 (36..124, 28..112, r=10)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const dx = px < 46 ? 46 - px : px > 114 ? px - 114 : 0;
      const dy = py < 38 ? 38 - py : py > 102 ? py - 102 : 0;
      const distOut = dx === 0 || dy === 0 ? Math.max(36 - px, px - 124, 28 - py, py - 112) : Math.hypot(dx, dy) - 10;
      if (distOut <= 0.75) {
        const t = Math.max(0, Math.min(1, 0.5 - distOut));
        const i = (y * w + x) * 4;
        const [r, g, b] = blend([buf[i], buf[i + 1], buf[i + 2]], pocketColor, t);
        buf[i] = r; buf[i + 1] = g; buf[i + 2] = b; buf[i + 3] = 255;
      }
    }
  }

  // Central bore r=32 at (80, 70) and bolt hole r=7 at (36, 30) inside plate corner
  paintAACircle(80, 70, 32, [255, 255, 255]);
  paintAACircle(36, 30, 7, [255, 255, 255]);

  const res = vectorizeImageData(buf, w, h, cloneConfig());

  // 1. Parameterized central bore and bolt hole radii match true r=32 and r=7 within 0.25px
  const boreShape = res.shapes.find(
    (s) => s.parameterized?.kind === 'circle' && s.parameterized.rx > 20
  );
  assert.ok(boreShape?.parameterized, 'Expected parameterized central bore circle');
  assert.ok(
    Math.abs(boreShape.parameterized.rx - 32) < 0.25,
    `Expected bore r near 32, got ${boreShape.parameterized.rx}`
  );

  const boltShape = res.shapes.find(
    (s) => s.parameterized?.kind === 'circle' && s.parameterized.rx < 12
  );
  assert.ok(boltShape?.parameterized, 'Expected parameterized bolt hole circle');
  assert.ok(
    Math.abs(boltShape.parameterized.rx - 7) < 0.28,
    `Expected bolt r near 7, got ${boltShape.parameterized.rx}`
  );

  // 2. Underlying PlanarEdge for r=32 bore has zero scalloped waves (max radial error < 0.30px along cubic curves)
  const boreEdgeId = boreShape.outerLoop.edgeRefs[0].edgeId;
  const boreEdge = res.edges[boreEdgeId];
  for (const seg of boreEdge.segments) {
    if (seg.type === 'cubic') {
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const mt = 1 - t;
        const x = mt * mt * mt * seg.p0.x + 3 * mt * mt * t * seg.p1.x + 3 * mt * t * t * seg.p2.x + t * t * t * seg.p3.x;
        const y = mt * mt * mt * seg.p0.y + 3 * mt * mt * t * seg.p1.y + 3 * mt * t * t * seg.p2.y + t * t * t * seg.p3.y;
        const radErr = Math.abs(Math.hypot(x - 80, y - 70) - 32);
        assert.ok(radErr < 0.3, `Bore curve radial error too large: ${radErr} at (${x}, ${y})`);
      }
    }
  }

  // 3. CAD / CNC preset (cubic disabled, circular_arc enabled) emits circular_arc primitives on bore/pocket corners
  const cadCfg = cloneConfig();
  cadCfg.output.allowed_curves = {
    line: true,
    cubic: false,
    quadratic: false,
    circular_arc: true,
    elliptical_arc: true,
  };
  const cadRes = vectorizeImageData(buf, w, h, cadCfg);
  assert.ok(
    cadRes.stats.curveCounts.circular_arc >= 4,
    `Expected >= 4 circular_arc segments in CAD/CNC mode, got ${cadRes.stats.curveCounts.circular_arc}`
  );
});

test('AA 5-point star simplifies to 10 sharp corners, 0 smooth nodes, and 10 straight line legs', () => {
  const w = 120;
  const h = 120;
  const cx = 60;
  const cy = 60;
  const outerR = 36;
  const innerR = 16;

  // Build exact 10-vertex 5-point star polygon matching drawStar
  const poly: Array<[number, number]> = [];
  let rot = (Math.PI / 2) * 3;
  const step = Math.PI / 5;
  for (let i = 0; i < 5; i++) {
    poly.push([cx + Math.cos(rot) * outerR, cy + Math.sin(rot) * outerR]);
    rot += step;
    poly.push([cx + Math.cos(rot) * innerR, cy + Math.sin(rot) * innerR]);
    rot += step;
  }

  const pointInPoly = (px: number, py: number): boolean => {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, yi] = poly[i];
      const [xj, yj] = poly[j];
      const intersect =
        yi > py !== yj > py &&
        px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  };

  // 4x4 supersampled AA star (#F59E0B) over dark navy (#0F172A)
  const buf = makeBuffer(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let hits = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          if (pointInPoly(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4)) hits++;
        }
      }
      const t = hits / 16;
      const idx = (y * w + x) * 4;
      buf[idx] = Math.round(15 * (1 - t) + 245 * t);
      buf[idx + 1] = Math.round(23 * (1 - t) + 158 * t);
      buf[idx + 2] = Math.round(42 * (1 - t) + 11 * t);
      buf[idx + 3] = 255;
    }
  }

  const res = vectorizeImageData(buf, w, h, cloneConfig());
  const starShape = res.shapes.find((s) => s.colorHex.startsWith('#F59E0B'));
  assert.ok(starShape, 'Expected gold #F59E0B star shape');
  const starEdge = res.edges[starShape.outerLoop.edgeRefs[0].edgeId];
  assert.ok(starEdge && starEdge.isClosedLoop, 'Expected closed loop edge for 5-point star');
  assert.equal(
    starEdge.cornerIndices.length,
    10,
    `Expected 10 sharp corners on 5-point star, got ${starEdge.cornerIndices.length}`
  );
  assert.equal(
    starEdge.simplifiedPoints.length,
    11,
    `Expected 11 simplified points (10 corners + closing point) with 0 extra smooth nodes, got ${starEdge.simplifiedPoints.length}`
  );
  assert.equal(
    res.stats.smoothNodes,
    0,
    `Expected 0 smooth nodes across all star/rect edges, got ${res.stats.smoothNodes}`
  );
  assert.equal(
    starEdge.segments.length,
    10,
    `Expected 10 segments on 5-point star, got ${starEdge.segments.length}`
  );
  for (const seg of starEdge.segments) {
    assert.equal(
      seg.type,
      'line',
      `Expected every star leg to be straight 'line', got '${seg.type}'`
    );
  }
});

test('degraded low-res pixelated & noisy circle recovers cleanly with restoration_mode=strong', () => {
  const w = 64;
  const h = 64;
  const buf = makeBuffer(w, h);

  // Hard-aliased circle r=18 at (32, 32) with deterministic JPEG-like noise & isolated 1px speckles
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const inside = Math.hypot(x + 0.5 - 32, y + 0.5 - 32) <= 18;
      const hash = ((x * 73856093) ^ (y * 19349663)) & 31;
      const jitter = hash - 16;
      const idx = (y * w + x) * 4;
      const baseR = inside ? 37 : 241;
      const baseG = inside ? 99 : 245;
      const baseB = inside ? 235 : 249;
      buf[idx] = Math.max(0, Math.min(255, baseR + jitter));
      buf[idx + 1] = Math.max(0, Math.min(255, baseG + jitter));
      buf[idx + 2] = Math.max(0, Math.min(255, baseB + jitter));
      buf[idx + 3] = 255;
    }
  }
  // Inject 1px speckle noise outside circle
  fillRect(buf, w, 6, 6, 1, 1, 37, 99, 235, 255);
  fillRect(buf, w, 54, 52, 1, 1, 37, 99, 235, 255);

  const report = detectRasterDegradation(buf, w, h);
  assert.equal(report.isLowRes, true);
  assert.equal(report.shouldSuggestRestoration, true);

  const cfg = cloneConfig();
  cfg.processing.restoration_mode = 'strong';
  cfg.processing.palette_tolerance = 36;
  cfg.processing.shapes.min_area_px = 2.0;
  cfg.curve_error_tolerance = 0.75;

  const res = vectorizeImageData(buf, w, h, cfg);
  assert.equal(res.palette.length, 2, `Expected 2 clean colors after denoise, got ${res.palette.length}`);
  assert.equal(res.shapes.length, 2, `Expected 2 clean shapes (background + circle), got ${res.shapes.length}`);

  const circleShape = res.shapes.find((s) => s.parameterized?.kind === 'circle');
  assert.ok(circleShape?.parameterized, 'Expected restored parameterized circle shape');
  assert.ok(
    Math.abs(circleShape.parameterized.rx - 18) < 1.2,
    `Expected restored circle radius near 18 in 64x64 coordinates, got ${circleShape.parameterized.rx}`
  );
  const circleEdge = res.edges[circleShape.outerLoop.edgeRefs[0].edgeId];
  assert.equal(
    circleEdge.cornerIndices.length,
    0,
    `Expected 0 false sharp corners on restored circle, got ${circleEdge.cornerIndices.length}`
  );
});

test('rounded R=6px bends and gentle organic arcs stay smooth Cubics without sharp spikes or flat chords', () => {
  const w = 180;
  const h = 140;
  const buf = makeBuffer(w, h);

  // Smooth rounded-lobe organic shape: wide pill-ellipse with R=6px tight ends and R~140px gentle top/bottom arcs
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Superellipse / smooth stadium-like curve with gentle R~140 top/bottom and R=7 ends
      const nx = (x + 0.5 - 90) / 68;
      const ny = (y + 0.5 - 70) / 36;
      const d = Math.pow(Math.abs(nx), 2.6) + Math.pow(Math.abs(ny), 2.6);
      const t = Math.max(0, Math.min(1, (1.0 - Math.pow(d, 1 / 2.6)) * 28));
      const idx = (y * w + x) * 4;
      buf[idx] = Math.round(255 * (1 - t) + 15 * t);
      buf[idx + 1] = Math.round(255 * (1 - t) + 23 * t);
      buf[idx + 2] = Math.round(255 * (1 - t) + 42 * t);
      buf[idx + 3] = 255;
    }
  }

  const res = vectorizeImageData(buf, w, h, cloneConfig());
  const organicShape = res.shapes.find((s) => s.colorHex.startsWith('#0F172A'));
  assert.ok(organicShape, 'Expected organic dark shape');
  const edge = res.edges[organicShape.outerLoop.edgeRefs[0].edgeId];
  assert.equal(
    edge.cornerIndices.length,
    0,
    `Expected 0 false sharp corners on rounded organic bends, got ${edge.cornerIndices.length}`
  );
  const smoothCurveCount = edge.segments.filter(
    (s) => s.type === 'cubic' || s.type === 'quadratic'
  ).length;
  const lineCount = edge.segments.filter((s) => s.type === 'line').length;
  assert.ok(
    smoothCurveCount >= 6,
    `Expected smooth cubic/quadratic segments on organic arcs, got ${smoothCurveCount}`
  );
  assert.equal(
    lineCount,
    0,
    `Expected 0 flat isStraight line segments on gentle organic curves, got ${lineCount}`
  );
});

test('dark center #0F172A stays distinct from #1E293B at moderate tolerances and merged borders produce zero AA slivers', () => {
  const w = 320;
  const h = 240;
  const buf = makeBuffer(w, h);

  const paintAA = (
    insideFn: (px: number, py: number) => boolean,
    rgb: [number, number, number]
  ) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let cov = 0;
        for (let sy = 0; sy < 4; sy++) {
          for (let sx = 0; sx < 4; sx++) {
            if (insideFn(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4)) cov += 1 / 16;
          }
        }
        if (cov === 0) continue;
        const i = (y * w + x) * 4;
        const da = buf[i + 3] / 255;
        const outA = cov + da * (1 - cov);
        if (outA > 0) {
          buf[i] = Math.round((rgb[0] * cov + buf[i] * da * (1 - cov)) / outA);
          buf[i + 1] = Math.round((rgb[1] * cov + buf[i + 1] * da * (1 - cov)) / outA);
          buf[i + 2] = Math.round((rgb[2] * cov + buf[i + 2] * da * (1 - cov)) / outA);
          buf[i + 3] = Math.round(outA * 255);
        }
      }
    }
  };

  // Outer #1E293B circle r=92
  paintAA((px, py) => Math.hypot(px - 160, py - 120) <= 92, [30, 41, 59]);
  // Left leaf #10B981 & right leaf #34D399 overlapping at bottom
  const inRotEllipse = (px: number, py: number, cx: number, cy: number, rx: number, ry: number, ang: number) => {
    const dx = px - cx;
    const dy = py - cy;
    const c = Math.cos(-ang);
    const s = Math.sin(-ang);
    const u = dx * c - dy * s;
    const v = dx * s + dy * c;
    return (u * u) / (rx * rx) + (v * v) / (ry * ry) <= 1;
  };
  paintAA((px, py) => inRotEllipse(px, py, 138, 124, 34, 62, -0.35), [16, 185, 129]);
  paintAA((px, py) => inRotEllipse(px, py, 184, 128, 30, 54, 0.42), [52, 211, 153]);
  // Inner black-navy circle #0F172A r=18
  paintAA((px, py) => Math.hypot(px - 160, py - 96) <= 18, [15, 23, 42]);
  // Gold triangle #FBBF24
  paintAA((px, py) => py >= 42 && py <= 72 && Math.abs(px - 160) <= ((py - 42) / 30) * 18, [251, 191, 36]);

  // 1. Even at tolerance = 32, #0F172A dark center must remain distinct from #1E293B
  const cfgTol32 = cloneConfig();
  cfgTol32.processing.palette_tolerance = 32;
  const res32 = vectorizeImageData(buf, w, h, cfgTol32);
  assert.ok(
    res32.palette.some((p) => p.hex.startsWith('#0F172A')),
    `Expected #0F172A center color to stay distinct at tolerance=32, got ${res32.palette.map((p) => p.hex).join(', ')}`
  );

  // Outer circle edge must fit clean circular arcs (0 straight lines, 0 corners)
  const outerEdge = res32.edges.find((e) => e.isClosedLoop && (e.leftRegion === -1 || e.rightRegion === -1));
  assert.ok(outerEdge, 'Expected closed outer circular badge edge');
  assert.equal(outerEdge.cornerIndices.length, 0, 'Expected 0 corners on outer badge circle');
  assert.ok(
    outerEdge.segments.every((s) => s.type === 'circular_arc'),
    `Expected outer badge circle to fit circular_arc segments, got ${outerEdge.segments.map((s) => s.type).join(',')}`
  );

  // Center #0F172A circle split by 3 T-junctions must also fit pure circular_arc edges and parameterized circle
  const centerBlack = res32.shapes.find((s) => s.colorHex.startsWith('#0F172A'));
  assert.ok(centerBlack, 'Expected #0F172A center circle shape');
  assert.equal(centerBlack.parameterized?.kind, 'circle', 'Expected #0F172A center shape to be recognized as parameterized circle');
  for (const ref of centerBlack.outerLoop.edgeRefs) {
    const edge = res32.edges[ref.edgeId];
    assert.ok(
      edge.segments.every((s) => s.type === 'circular_arc'),
      `Expected #0F172A junction-split edge ${edge.id} to fit circular_arc, got ${edge.segments.map((s) => s.type).join(',')}`
    );
  }

  // 2. When forced down to max_colors=4, merged #0F172A/#1E293B vs #34D399 border must NOT spawn #10B981 AA slivers
  const cfg4 = cloneConfig();
  cfg4.processing.max_colors = 4;
  const res4 = vectorizeImageData(buf, w, h, cfg4);
  assert.ok(
    res4.shapes.length <= 5,
    `Expected <= 5 clean shapes at max_colors=4 without AA slivers, got ${res4.shapes.length}`
  );
});

test('transparent AA circle emits 1 solid color and exact circular curves even in Illustrator cubic-only mode', () => {
  const w = 220;
  const h = 220;
  const buf = makeBuffer(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let cov = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          if (Math.hypot(x + (sx + 0.5) / 4 - 110, y + (sy + 0.5) / 4 - 110) <= 84) {
            cov += 1 / 16;
          }
        }
      }
      if (cov > 0) {
        const i = (y * w + x) * 4;
        buf[i] = 30;
        buf[i + 1] = 41;
        buf[i + 2] = 59;
        buf[i + 3] = Math.round(cov * 255);
      }
    }
  }

  const cfgIll = cloneConfig();
  cfgIll.curve_error_tolerance = 1.25;
  cfgIll.output.allowed_curves = {
    line: true,
    cubic: true,
    quadratic: false,
    circular_arc: false,
    elliptical_arc: false,
  };
  const res = vectorizeImageData(buf, w, h, cfgIll);
  assert.equal(res.palette.length, 1, `Expected 1 color without semi-transparent AA halo, got ${res.palette.length}`);
  assert.equal(res.shapes.length, 1);
  assert.equal(res.stats.sharpCorners, 0);
  assert.equal(res.edges[0].segments.length, 4);
  assert.ok(res.edges[0].segments.every((s) => s.type === 'cubic'));
});

test('320x240 Pelat Mekanik CAD/CNC #94A3B8 rounded pocket preserves 4 flat line walls without cubic arches', () => {
  const w = 320;
  const h = 240;
  const buf = makeBuffer(w, h);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = 255;
    buf[i + 1] = 255;
    buf[i + 2] = 255;
    buf[i + 3] = 255;
  }

  const paintAA = (
    insideFn: (px: number, py: number) => boolean,
    rgb: [number, number, number]
  ) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let cov = 0;
        for (let sy = 0; sy < 4; sy++) {
          for (let sx = 0; sx < 4; sx++) {
            if (insideFn(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4)) cov += 1 / 16;
          }
        }
        if (cov === 0) continue;
        const i = (y * w + x) * 4;
        buf[i] = Math.round(buf[i] * (1 - cov) + rgb[0] * cov);
        buf[i + 1] = Math.round(buf[i + 1] * (1 - cov) + rgb[1] * cov);
        buf[i + 2] = Math.round(buf[i + 2] * (1 - cov) + rgb[2] * cov);
        buf[i + 3] = 255;
      }
    }
  };

  const inRoundRect = (px: number, py: number, rx: number, ry: number, rw: number, rh: number, r: number) => {
    if (px < rx || px > rx + rw || py < ry || py > ry + rh) return false;
    const ix0 = rx + r;
    const ix1 = rx + rw - r;
    const iy0 = ry + r;
    const iy1 = ry + rh - r;
    const dx = px < ix0 ? ix0 - px : px > ix1 ? px - ix1 : 0;
    const dy = py < iy0 ? iy0 - py : py > iy1 ? py - iy1 : 0;
    return dx * dx + dy * dy <= r * r;
  };

  // Outer #334155 plate (44, 34, 232, 172, r=18)
  paintAA((px, py) => inRoundRect(px, py, 44, 34, 232, 172, 18), [51, 65, 85]);
  // Inner #94A3B8 pocket (74, 62, 172, 116, r=10)
  paintAA((px, py) => inRoundRect(px, py, 74, 62, 172, 116, 10), [148, 163, 184]);
  // Red notch (152, 34, 16, 18)
  paintAA((px, py) => px >= 152 && px <= 168 && py >= 34 && py <= 52, [220, 38, 38]);
  // Central bore r=32 and 4 bolt holes r=7
  paintAA((px, py) => Math.hypot(px - 160, py - 120) <= 32, [255, 255, 255]);
  for (const [bx, by] of [[62, 52], [258, 52], [62, 188], [258, 188]]) {
    paintAA((px, py) => Math.hypot(px - bx, py - by) <= 7, [255, 255, 255]);
  }

  const res = vectorizeImageData(buf, w, h, cloneConfig());
  const pocket = res.shapes.find((s) => s.colorHex.startsWith('#94A3B8'));
  assert.ok(pocket, 'Expected #94A3B8 inner pocket shape');

  const pocketEdge = res.edges[pocket.outerLoop.edgeRefs[0].edgeId];
  assert.ok(pocketEdge, 'Expected outer edge for #94A3B8 pocket');

  const longLines = pocketEdge.segments.filter(
    (s) => s.type === 'line' && Math.hypot(s.p1.x - s.p0.x, s.p1.y - s.p0.y) > 80
  );
  assert.equal(
    longLines.length,
    4,
    `Expected all 4 long walls of #94A3B8 pocket to be straight 'line' segments, got ${longLines.length}`
  );
  assert.equal(
    pocketEdge.segments.length,
    8,
    `Expected 8 clean segments (4 walls + 4 single-curve rounded corners) on #94A3B8 pocket, got ${pocketEdge.segments.length}`
  );

  // Verify no curve point on the #94A3B8 pocket bows outside [61.5, 178.5] vertically or [73.5, 246.5] horizontally
  for (const seg of pocketEdge.segments) {
    const pts =
      seg.type === 'line'
        ? [seg.p0, seg.p1]
        : seg.type === 'cubic'
        ? [0, 0.25, 0.5, 0.75, 1].map((t) => {
            const mt = 1 - t;
            return {
              x: mt * mt * mt * seg.p0.x + 3 * mt * mt * t * seg.p1.x + 3 * mt * t * t * seg.p2.x + t * t * t * seg.p3.x,
              y: mt * mt * mt * seg.p0.y + 3 * mt * mt * t * seg.p1.y + 3 * mt * t * t * seg.p2.y + t * t * t * seg.p3.y,
            };
          })
        : [seg.p0, seg.p1];
    for (const pt of pts) {
      assert.ok(
        pt.y >= 61.5 && pt.y <= 178.5 && pt.x >= 73.5 && pt.x <= 246.5,
        `Pocket wall deviated outside bounds at (${pt.x.toFixed(2)}, ${pt.y.toFixed(2)})`
      );
    }
  }
});

test('diagonal 45-degree AA boundary exhibits zero staircase bias', () => {
  const w = 80;
  const h = 80;
  const buf = makeBuffer(w, h);
  fillRect(buf, w, 0, 0, w, h, 248, 250, 252, 255);

  // 4x4 supersampled rotated square diamond centered at (40, 40), half-diagonal 24px (exact 45-degree walls)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let cov = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const px = x + (sx + 0.5) / 4;
          const py = y + (sy + 0.5) / 4;
          if (Math.abs(px - 40) + Math.abs(py - 40) <= 24) cov += 1 / 16;
        }
      }
      if (cov > 0) {
        const i = (y * w + x) * 4;
        buf[i] = Math.round(248 * (1 - cov) + 15 * cov);
        buf[i + 1] = Math.round(250 * (1 - cov) + 23 * cov);
        buf[i + 2] = Math.round(252 * (1 - cov) + 42 * cov);
        buf[i + 3] = 255;
      }
    }
  }

  const res = vectorizeImageData(buf, w, h, cloneConfig());
  const diamond = res.shapes.find((s) => s.colorHex.startsWith('#0F172A'));
  assert.ok(diamond, 'Expected dark #0F172A diamond shape');
  const edge = res.edges[diamond.outerLoop.edgeRefs[0].edgeId];
  assert.equal(edge.cornerIndices.length, 4, 'Expected 4 diamond corners');
  assert.equal(edge.segments.length, 4, 'Expected 4 clean straight line sides on 45-deg diamond');
  for (const seg of edge.segments) {
    assert.equal(seg.type, 'line');
    for (const pt of [seg.p0, seg.p1]) {
      const distFromIdealDiamond = Math.abs(Math.abs(pt.x - 40) + Math.abs(pt.y - 40) - 24);
      assert.ok(
        distFromIdealDiamond <= 0.30,
        `Diagonal vertex drifted from ideal subpixel boundary by ${distFromIdealDiamond.toFixed(3)}px at (${pt.x.toFixed(2)}, ${pt.y.toFixed(2)})`
      );
    }
  }
});

test('Lencana Botani triangle-to-leaf junction keeps 3 straight triangle walls and continuous curved leaf arc', () => {
  const w = 320;
  const h = 240;
  const buf = makeBuffer(w, h);
  const paintAA = (
    insideFn: (px: number, py: number) => boolean,
    rgb: [number, number, number]
  ) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let cov = 0;
        for (let sy = 0; sy < 4; sy++) {
          for (let sx = 0; sx < 4; sx++) {
            if (insideFn(x + (sx + 0.5) / 4, y + (sy + 0.5) / 4)) cov += 1 / 16;
          }
        }
        if (cov === 0) continue;
        const i = (y * w + x) * 4;
        const da = buf[i + 3] / 255;
        const outA = cov + da * (1 - cov);
        if (outA > 0) {
          buf[i] = Math.round((rgb[0] * cov + buf[i] * da * (1 - cov)) / outA);
          buf[i + 1] = Math.round((rgb[1] * cov + buf[i + 1] * da * (1 - cov)) / outA);
          buf[i + 2] = Math.round((rgb[2] * cov + buf[i + 2] * da * (1 - cov)) / outA);
          buf[i + 3] = Math.round(outA * 255);
        }
      }
    }
  };
  const inRotEllipse = (px: number, py: number, cx: number, cy: number, rx: number, ry: number, ang: number) => {
    const dx = px - cx;
    const dy = py - cy;
    const c = Math.cos(-ang);
    const s = Math.sin(-ang);
    const u = dx * c - dy * s;
    const v = dx * s + dy * c;
    return (u * u) / (rx * rx) + (v * v) / (ry * ry) <= 1;
  };

  paintAA((px, py) => Math.hypot(px - 160, py - 120) <= 92, [30, 41, 59]);
  paintAA((px, py) => inRotEllipse(px, py, 138, 124, 34, 62, -0.35), [16, 185, 129]);
  paintAA((px, py) => inRotEllipse(px, py, 184, 128, 30, 54, 0.42), [52, 211, 153]);
  paintAA((px, py) => Math.hypot(px - 160, py - 96) <= 18, [15, 23, 42]);
  paintAA((px, py) => py >= 42 && py <= 72 && Math.abs(px - 160) <= ((py - 42) / 30) * 18, [251, 191, 36]);

  const res = vectorizeImageData(buf, w, h, cloneConfig());

  // 1. Gold triangle #FBBF24 vs #1E293B edge must consist strictly of 3 straight lines
  const triEdge = res.edges.find(
    (e) =>
      res.shapes.find((s) => s.regionId === e.leftRegion)?.colorHex.startsWith('#FBBF24') &&
      res.shapes.find((s) => s.regionId === e.rightRegion)?.colorHex.startsWith('#1E293B')
  );
  assert.ok(triEdge, 'Expected gold triangle outer edge');
  assert.equal(triEdge.segments.length, 3, `Expected 3 straight sides on gold triangle, got ${triEdge.segments.length}`);
  assert.ok(triEdge.segments.every((s) => s.type === 'line'), 'Expected all 3 triangle walls to remain straight lines');

  // 2. Green leaf arc between bottom-left triangle corner (~142.6, 72) and inner dark circle (~151, 80) must be a smooth cubic curve
  const leafSpanEdge = res.edges.find((e) => {
    const cL = res.shapes.find((s) => s.regionId === e.leftRegion)?.colorHex ?? '';
    const cR = res.shapes.find((s) => s.regionId === e.rightRegion)?.colorHex ?? '';
    const pairOk =
      (cL.startsWith('#10B981') && cR.startsWith('#1E293B')) ||
      (cR.startsWith('#10B981') && cL.startsWith('#1E293B'));
    if (!pairOk) return false;
    return (
      Math.hypot(e.endVertex.x - 142.5, e.endVertex.y - 72) < 1.5 ||
      Math.hypot(e.startVertex.x - 142.5, e.startVertex.y - 72) < 1.5
    ) && e.rawPoints.length < 30;
  });
  assert.ok(leafSpanEdge, 'Expected green leaf arc edge adjacent to triangle corner');
  assert.ok(
    leafSpanEdge.segments.some((s) => s.type === 'cubic' || s.type === 'quadratic'),
    `Expected smooth curve on short leaf arc instead of straight collapse: ${leafSpanEdge.segments.map((s) => s.type).join(',')}`
  );
  for (const seg of leafSpanEdge.segments) {
    if (seg.type === 'cubic' || seg.type === 'quadratic') {
      const mx =
        seg.type === 'cubic'
          ? 0.125 * seg.p0.x + 0.375 * seg.p1.x + 0.375 * seg.p2.x + 0.125 * seg.p3.x
          : 0.25 * seg.p0.x + 0.5 * seg.p1.x + 0.25 * seg.p2.x;
      const my =
        seg.type === 'cubic'
          ? 0.125 * seg.p0.y + 0.375 * seg.p1.y + 0.375 * seg.p2.y + 0.125 * seg.p3.y
          : 0.25 * seg.p0.y + 0.5 * seg.p1.y + 0.25 * seg.p2.y;
      const dx = mx - 138;
      const dy = my - 124;
      const c = Math.cos(0.35);
      const s = Math.sin(0.35);
      const u = dx * c - dy * s;
      const v = dx * s + dy * c;
      const ellNorm = Math.hypot(u / 34, v / 62);
      assert.ok(
        Math.abs(ellNorm - 1.0) <= 0.012,
        `Leaf curve midpoint deviated from ideal ellipse (norm=${ellNorm.toFixed(4)} at (${mx.toFixed(2)}, ${my.toFixed(2)}))`
      );
    }
  }
});

test('cream vs white, blend-collinear pink/gray accents, and 2px dark outlines stay distinct at 560x560', () => {
  const w = 560;
  const h = 560;
  const buf = makeBuffer(w, h);
  fillRect(buf, w, 0, 0, w, h, 255, 255, 255, 255); // #FFFFFF
  fillRect(buf, w, 40, 40, 480, 480, 251, 247, 236, 255); // #FBF7EC cream
  fillRect(buf, w, 100, 100, 200, 200, 225, 29, 72, 255); // #E11D48 crimson
  fillRect(buf, w, 120, 120, 12, 12, 251, 113, 133, 255); // #FB7185 pink highlight (near red-white segment)
  fillRect(buf, w, 150, 150, 12, 12, 128, 128, 128, 255); // #808080 gray (on black-white segment)
  fillRect(buf, w, 180, 180, 12, 12, 15, 23, 42, 255); // #0F172A dark patch
  fillRect(buf, w, 98, 98, 204, 2, 10, 10, 10, 255); // #0A0A0A 2px thin outline

  const res = vectorizeImageData(buf, w, h, cloneConfig());
  const hexes = res.palette.map((p) => p.displayHex);
  for (const expected of ['#FFFFFF', '#FBF7EC', '#E11D48', '#FB7185', '#808080', '#0F172A', '#0A0A0A']) {
    assert.ok(hexes.includes(expected), `Expected ${expected} to stay distinct, got ${hexes.join(', ')}`);
  }
});

test('low palette_tolerance (6) separates subtle pastel tints without artificial threshold floor', () => {
  const w = 100;
  const h = 100;
  const buf = makeBuffer(w, h);
  fillRect(buf, w, 0, 0, w, h, 255, 255, 255, 255);
  fillRect(buf, w, 10, 10, 30, 30, 255, 241, 242, 255); // #FFF1F2
  fillRect(buf, w, 50, 10, 30, 30, 255, 228, 230, 255); // #FFE4E6
  fillRect(buf, w, 10, 50, 30, 30, 254, 205, 211, 255); // #FECDD3

  const cfg = cloneConfig();
  cfg.processing.palette_tolerance = 6;
  const res = vectorizeImageData(buf, w, h, cfg);
  assert.equal(
    res.palette.length,
    4,
    `Expected 4 distinct pastel colors at tolerance=6, got ${res.palette.map((p) => p.displayHex).join(', ')}`
  );
});

test('bounded max_colors=6 Otsu median-cut keeps 2px black outline and accents instead of splitting noisy background', () => {
  const w = 120;
  const h = 120;
  const buf = makeBuffer(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const j = ((x * 3 + y * 5) % 9) - 4;
      const i = (y * w + x) * 4;
      buf[i] = Math.min(255, 250 + j);
      buf[i + 1] = Math.min(255, 246 + j);
      buf[i + 2] = Math.min(255, 236 + j);
      buf[i + 3] = 255;
    }
  }
  fillRect(buf, w, 20, 20, 40, 80, 225, 29, 72, 255);
  fillRect(buf, w, 65, 20, 35, 80, 34, 197, 94, 255);
  fillRect(buf, w, 30, 30, 8, 8, 251, 113, 133, 255);
  fillRect(buf, w, 70, 50, 10, 10, 249, 115, 22, 255);
  fillRect(buf, w, 19, 19, 42, 2, 10, 10, 10, 255);

  const cfg = cloneConfig();
  cfg.processing.max_colors = 6;
  const res = vectorizeImageData(buf, w, h, cfg);
  const hexes = res.palette.map((p) => p.displayHex);
  for (const expected of ['#FAF6EC', '#E11D48', '#22C55E', '#F97316', '#0A0A0A', '#FB7185']) {
    assert.ok(hexes.includes(expected), `Expected ${expected} in max_colors=6 palette, got ${hexes.join(', ')}`);
  }
});

test('1px diagonal stroke resolves saddles into 1 continuous shape without fracturing', () => {
  const w = 80;
  const h = 80;
  const buf = makeBuffer(w, h);
  fillRect(buf, w, 0, 0, w, h, 255, 255, 255, 255);
  for (let k = 12; k < 68; k++) {
    fillRect(buf, w, k, k, 1, 1, 10, 10, 10, 255);
  }

  const res = vectorizeImageData(buf, w, h, cloneConfig());
  const darkShapes = res.shapes.filter((s) => s.colorHex.startsWith('#0A0A0A'));
  assert.equal(
    darkShapes.length,
    1,
    `Expected 1 continuous dark diagonal stroke shape, got ${darkShapes.length}`
  );
  assert.equal(res.shapes.length, 2);
});

test('organic AA petal fits compact G1 Schneider cubic spline within 0.45px radial error', () => {
  const w = 220;
  const h = 220;
  const buf = makeBuffer(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let cov = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const px = x + (sx + 0.5) / 4 - 110;
          const py = y + (sy + 0.5) / 4 - 110;
          const ang = Math.atan2(py, px);
          const rTrue = 65 + 16 * Math.cos(ang * 2) + 8 * Math.sin(ang * 3);
          if (Math.hypot(px, py) <= rTrue) cov += 1 / 16;
        }
      }
      const i = (y * w + x) * 4;
      buf[i] = Math.round(255 * (1 - cov) + 239 * cov);
      buf[i + 1] = Math.round(255 * (1 - cov) + 68 * cov);
      buf[i + 2] = Math.round(255 * (1 - cov) + 68 * cov);
      buf[i + 3] = 255;
    }
  }

  const res = vectorizeImageData(buf, w, h, cloneConfig());
  const petal = res.shapes.find((s) => !s.colorHex.startsWith('#FFFFFF'));
  assert.ok(petal, 'Expected organic petal shape');
  assert.equal(
    petal.parameterized,
    null,
    'Organic asymmetric petal must not collapse into rigid ellipse primitive'
  );
  const edge = res.edges[petal.outerLoop.edgeRefs[0].edgeId];
  assert.equal(edge.cornerIndices.length, 0, 'Expected 0 sharp corners on smooth organic petal');
  assert.ok(
    edge.segments.length >= 6 && edge.segments.length <= 18,
    `Expected compact 6..18 cubic segments, got ${edge.segments.length}`
  );
  assert.ok(
    edge.segments.every((s) => s.type === 'cubic' || s.type === 'quadratic'),
    'Expected every segment of organic petal to be smooth cubic/quadratic'
  );

  let maxRadialErr = 0;
  for (const s of edge.segments) {
    if (s.type !== 'cubic' && s.type !== 'quadratic') continue;
    for (let k = 0; k <= 12; k++) {
      const t = k / 12;
      const mt = 1 - t;
      const x =
        s.type === 'cubic'
          ? mt * mt * mt * s.p0.x + 3 * mt * mt * t * s.p1.x + 3 * mt * t * t * s.p2.x + t * t * t * s.p3.x - 110
          : mt * mt * s.p0.x + 2 * mt * t * s.p1.x + t * t * s.p2.x - 110;
      const y =
        s.type === 'cubic'
          ? mt * mt * mt * s.p0.y + 3 * mt * mt * t * s.p1.y + 3 * mt * t * t * s.p2.y + t * t * t * s.p3.y - 110
          : mt * mt * s.p0.y + 2 * mt * t * s.p1.y + t * t * s.p2.y - 110;
      const rTrue = 65 + 16 * Math.cos(Math.atan2(y, x) * 2) + 8 * Math.sin(Math.atan2(y, x) * 3);
      maxRadialErr = Math.max(maxRadialErr, Math.abs(Math.hypot(x, y) - rTrue));
    }
  }
  assert.ok(
    maxRadialErr <= 0.45,
    `Expected organic petal radial error <= 0.45px, got ${maxRadialErr.toFixed(3)}px`
  );
});

test('acute 36-degree AA leaf preserves sharp tips and smooth outer arcs', () => {
  const w = 240;
  const h = 240;
  const buf = makeBuffer(w, h);
  fillRect(buf, w, 0, 0, w, h, 255, 255, 255, 255);
  const inLens = (px: number, py: number, halfH: number, offset: number) => {
    const r = (halfH * halfH + offset * offset) / (2 * offset);
    const cxOff = r - offset;
    return Math.hypot(px + cxOff, py) <= r && Math.hypot(px - cxOff, py) <= r;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let cov = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const px = x + (sx + 0.5) / 4 - 120;
          const py = y + (sy + 0.5) / 4 - 120;
          if (inLens(px, py, 65, 22)) cov += 1 / 16;
        }
      }
      if (cov > 0) {
        const i = (y * w + x) * 4;
        buf[i] = Math.round(255 * (1 - cov) + 16 * cov);
        buf[i + 1] = Math.round(255 * (1 - cov) + 185 * cov);
        buf[i + 2] = Math.round(255 * (1 - cov) + 129 * cov);
        buf[i + 3] = 255;
      }
    }
  }

  const res = vectorizeImageData(buf, w, h, cloneConfig());
  const leaf = res.shapes.find((s) => s.colorHex.startsWith('#10B981'));
  assert.ok(leaf, 'Expected green acute leaf shape');
  const edge = res.edges[leaf.outerLoop.edgeRefs[0].edgeId];
  assert.equal(edge.cornerIndices.length, 2, `Expected 2 sharp leaf tips, got ${edge.cornerIndices.length}`);
  assert.ok(
    edge.segments.length <= 6,
    `Expected <= 6 clean arc/cubic segments for 2-tip lens leaf, got ${edge.segments.length}`
  );
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of edge.simplifiedPoints) {
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  assert.ok(Math.abs(minY - 55) <= 1.2, `Top acute leaf tip blunted: minY=${minY.toFixed(2)} vs 55`);
  assert.ok(Math.abs(maxY - 185) <= 1.2, `Bottom acute leaf tip blunted: maxY=${maxY.toFixed(2)} vs 185`);
});

test('JPEG chroma-subsampled yellow-on-black curved typography collapses cleanly to 2 colors without jagged fringe explosion', () => {
  const w = 420;
  const h = 180;
  const buf = makeBuffer(w, h);
  // 85%+ solid black backdrop (#000000)
  fillRect(buf, w, 0, 0, w, h, 0, 0, 0, 255);

  // Compute signed distance to bold curved letter shapes ("O" ring + italic "P"-like curve)
  const letterSdf = (px: number, py: number): number => {
    // Bold italic O-ring centered at (110, 90)
    const ox = (px - 110) - (py - 90) * -0.18;
    const oy = py - 90;
    const dO = Math.abs(Math.hypot(ox / 1.0, oy / 1.15) - 28) - 10;

    // Bold italic S/G-like arc at (240, 90)
    const gx = (px - 240) - (py - 90) * -0.18;
    const gy = py - 90;
    const dRing = Math.abs(Math.hypot(gx, gy) - 26) - 9;
    const dG = gx > 8 && gy > -8 && gy < 10 ? 6 : dRing;

    // Straight italic bar at (320, 90)
    const bx = (px - 320) - (py - 90) * -0.18;
    const dBar = Math.max(Math.abs(bx) - 9, Math.abs(py - 90) - 34);

    return Math.min(dO, dG, dBar);
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const sd = letterSdf(x + 0.5, y + 0.5);
      const i = (y * w + x) * 4;
      if (sd <= -2.2) {
        // Solid bright yellow #FEFA01
        buf[i] = 254;
        buf[i + 1] = 250;
        buf[i + 2] = 1;
        buf[i + 3] = 255;
      } else if (sd < -0.6) {
        // Multi-pixel JPEG 4:2:0 chroma-shifted yellow fringe (#F4F02C)
        buf[i] = 244;
        buf[i + 1] = 240;
        buf[i + 2] = 44;
        buf[i + 3] = 255;
      } else if (sd < 0.7) {
        // Second fringe band (#E3E033) with slight mosquito oscillation
        const ring = ((x * 13 + y * 7) % 5) - 2;
        buf[i] = 227 + ring;
        buf[i + 1] = 224 + ring;
        buf[i + 2] = 51;
        buf[i + 3] = 255;
      } else if (sd < 2.2) {
        // Dark olive outer JPEG chroma halo
        const ring = ((x * 17 + y * 11) % 7) - 3;
        buf[i] = Math.max(0, 74 + ring);
        buf[i + 1] = Math.max(0, 72 + ring);
        buf[i + 2] = 12;
        buf[i + 3] = 255;
      }
    }
  }

  // Must detect block/ringing degradation even when >85% background is solid black
  const report = detectRasterDegradation(buf, w, h);
  assert.equal(
    report.shouldSuggestRestoration,
    true,
    'Expected JPEG fringe around typography to trigger restoration even on large black background'
  );

  // Even in default 'off' mode, palette & shapes should NOT fracture into halo colors
  const offRes = vectorizeImageData(buf, w, h, cloneConfig());
  assert.equal(
    offRes.palette.length,
    2,
    `Expected 2 clean colors (#000000, #FEFA01) without JPEG halos, got ${offRes.palette.map((p) => p.displayHex).join(', ')}`
  );
  assert.ok(
    offRes.shapes.length <= 6,
    `Expected <= 6 clean shapes without 1500+ halo fragments, got ${offRes.shapes.length}`
  );

  // With auto-recommended restoration active, outlines stay smooth without staircase corner explosion
  const restCfg = cloneConfig();
  restCfg.processing.restoration_mode = report.recommendedMode ?? 'light';
  restCfg.processing.palette_tolerance = 30;
  restCfg.processing.shapes.min_area_px = 1.0;
  restCfg.curve_error_tolerance = 0.65;
  const restRes = vectorizeImageData(buf, w, h, restCfg);
  assert.equal(restRes.palette.length, 2, 'Expected 2 colors after restoration');
  assert.ok(restRes.shapes.length <= 6, `Expected <= 6 shapes, got ${restRes.shapes.length}`);
  assert.ok(
    restRes.stats.sharpCorners <= 14,
    `Expected low sharp corners without staircase pinning, got ${restRes.stats.sharpCorners}`
  );
  assert.ok(
    restRes.stats.curveCounts.cubic +
      restRes.stats.curveCounts.quadratic +
      restRes.stats.curveCounts.circular_arc >=
      6,
    `Expected smooth curves around bold typography, got ${JSON.stringify(restRes.stats.curveCounts)}`
  );
});

test('hard-aliased 2x staircased curved ring vectorizes into smooth curves with 0 false staircase corners', () => {
  const w = 160;
  const h = 160;
  const buf = makeBuffer(w, h);
  fillRect(buf, w, 0, 0, w, h, 0, 0, 0, 255);

  // Draw chunky 2x2 aliased ring (staircases of 2px steps everywhere)
  for (let by = 0; by < h; by += 2) {
    for (let bx = 0; bx < w; bx += 2) {
      const dist = Math.hypot(bx + 1 - 80, by + 1 - 80);
      if (dist >= 24 && dist <= 52) {
        fillRect(buf, w, bx, by, 2, 2, 254, 250, 1, 255);
      }
    }
  }

  const report = detectRasterDegradation(buf, w, h);
  assert.equal(
    report.shouldSuggestRestoration,
    true,
    'Expected hard-aliased staircases to trigger restoration suggestion'
  );

  const cfg = cloneConfig();
  cfg.processing.restoration_mode = 'light';
  cfg.curve_error_tolerance = 0.55;
  const res = vectorizeImageData(buf, w, h, cfg);
  assert.equal(res.palette.length, 2);
  assert.equal(res.shapes.length, 3);
  const ringShape = res.shapes.find((s) => s.colorHex.startsWith('#FEFA'));
  assert.ok(ringShape, 'Expected yellow ring shape');
  const ringEdgeIds = [
    ...ringShape.outerLoop.edgeRefs.map((r) => r.edgeId),
    ...ringShape.holeLoops.flatMap((l) => l.edgeRefs.map((r) => r.edgeId)),
  ];
  let ringCorners = 0;
  let ringCubics = 0;
  for (const eid of ringEdgeIds) {
    const e = res.edges[eid];
    ringCorners += e.cornerIndices.length;
    ringCubics += e.segments.filter((s) => s.type === 'cubic' || s.type === 'quadratic').length;
  }
  assert.equal(
    ringCorners,
    0,
    `Expected 0 false staircase corners on restored ring boundaries, got ${ringCorners}`
  );
  assert.ok(
    ringCubics >= 12,
    `Expected smooth cubic/quadratic curves on restored ring boundaries, got ${ringCubics}`
  );
});

test('viewport zoom, fit-to-screen, and drag-pan math support unconstrained >100% zoom on wide images', () => {
  const fitWide = computeFitZoom(720, 480, 1600, 600, 36);
  assert.ok(
    fitWide > 0.4 && fitWide < 0.5,
    `Expected fit zoom ~0.427 for 1600px wide artwork in 720px viewport, got ${fitWide}`
  );

  // Zooming to 300% on a 1600x600 image must NOT be capped at 720px container width
  const zoomed300 = computeZoomedCanvasSize(1600, 600, 3.0);
  assert.equal(zoomed300.width, 4800);
  assert.equal(zoomed300.height, 1800);

  // Drag pan clamping keeps artwork reachable while allowing full horizontal pan across 4800px
  const pan = clampPanOffset({ x: -1800, y: 200 }, 720, 480, 4800, 1800);
  assert.equal(pan.x, -1800);
  assert.equal(pan.y, 200);
});

test('DXF export adaptively subdivides cubic, quadratic, and elliptical curves across R12, R2000, and R2018', () => {
  const syntheticEdge: PlanarEdge = {
    id: 0,
    leftRegion: 0,
    rightRegion: -1,
    startVertex: { x: 0, y: 50 },
    endVertex: { x: 0, y: 50 },
    rawPoints: [],
    simplifiedPoints: [
      { x: 0, y: 50 },
      { x: 60, y: 50 },
      { x: 100, y: 50 },
      { x: 100, y: 10 },
      { x: 0, y: 50 },
    ],
    cornerIndices: [0],
    isClosedLoop: true,
    avgGapColorHex: null,
    segments: [
      {
        type: 'cubic',
        p0: { x: 0, y: 50 },
        p1: { x: 15, y: 0 },
        p2: { x: 45, y: 0 },
        p3: { x: 60, y: 50 },
      },
      {
        type: 'quadratic',
        p0: { x: 60, y: 50 },
        p1: { x: 80, y: 95 },
        p2: { x: 100, y: 50 },
      },
      {
        type: 'elliptical_arc',
        p0: { x: 100, y: 50 },
        p1: { x: 60, y: 10 },
        rx: 40,
        ry: 40,
        xAxisRotation: 0,
        largeArc: 0,
        sweep: 0,
      },
      {
        type: 'circular_arc',
        p0: { x: 60, y: 10 },
        p1: { x: 0, y: 50 },
        r: 50,
        largeArc: 0,
        sweep: 1,
        cx: 30,
        cy: 30,
      },
    ],
  };

  for (const level of ['R12', 'R2000', 'R2018'] as const) {
    const dxf = generateDxf([syntheticEdge], 120, level, 0.35);
    const expectedVer =
      level === 'R12' ? 'AC1009' : level === 'R2000' ? 'AC1015' : 'AC1032';
    assert.ok(dxf.includes(expectedVer), `Expected ${expectedVer} header`);

    const lineMatches = dxf.match(/\n0\nLINE\n/g) || [];
    assert.ok(
      lineMatches.length >= 24,
      `Expected >= 24 adaptive LINE segments for curved Bezier/ellipse export in ${level}, got ${lineMatches.length}`
    );

    if (level !== 'R12') {
      assert.ok(
        dxf.includes('\n0\nARC\n'),
        `Expected native ARC entity for circular_arc in ${level}`
      );
    }
  }
});

test('input resolution policy preserves original high-res dimensions and flags large images with Fast Preview option', () => {
  const highRes = assessInputResolution(2400, 1200);
  assert.equal(highRes.naturalWidth, 2400);
  assert.equal(highRes.naturalHeight, 1200);
  assert.equal(highRes.hasSeparateFastPreview, true);
  assert.equal(highRes.fastPreviewWidth, 800);
  assert.equal(highRes.fastPreviewHeight, 400);
  assert.equal(highRes.isLargeImage, true);
  assert.ok(highRes.memoryWarning && highRes.memoryWarning.includes('2400×1200'));

  assert.deepEqual(getDimensionsForResolutionMode(highRes, 'high_quality'), {
    width: 2400,
    height: 1200,
  });
  assert.deepEqual(getDimensionsForResolutionMode(highRes, 'fast_preview'), {
    width: 800,
    height: 400,
  });

  const small = assessInputResolution(320, 240);
  assert.equal(small.hasSeparateFastPreview, false);
  assert.equal(small.isLargeImage, false);
  assert.equal(small.memoryWarning, null);
});

test('5-stage pipeline cache skips upstream stages when downstream settings change', () => {
  const w = 64;
  const h = 64;
  const buf = makeBuffer(w, h);
  fillRect(buf, w, 0, 0, w, h, 241, 245, 249, 255);
  fillCircle(buf, w, h, 32, 32, 18, 37, 99, 235, 255);

  const cache = new PipelineStageCache();
  const cfg1 = cloneConfig();
  const r1 = vectorizeWithPipeline(buf, w, h, cfg1, { cache, sourceKey: 'test-circle' });
  assert.equal(r1.stageReport?.cacheHits.preprocess, false);
  assert.equal(r1.stageReport?.cacheHits.quantize, false);
  assert.equal(r1.stageReport?.cacheHits.planar_graph, false);
  assert.equal(r1.stageReport?.cacheHits.curve_fitting, false);

  // Export-only change (gap_filler disabled) -> all 4 upstream stages hit cache!
  const cfg2 = cloneConfig();
  cfg2.output.gap_filler.enabled = false;
  const r2 = vectorizeWithPipeline(buf, w, h, cfg2, { cache, sourceKey: 'test-circle' });
  assert.equal(r2.stageReport?.cacheHits.preprocess, true);
  assert.equal(r2.stageReport?.cacheHits.quantize, true);
  assert.equal(r2.stageReport?.cacheHits.planar_graph, true);
  assert.equal(r2.stageReport?.cacheHits.curve_fitting, true);
  assert.equal(r2.gapFillerColors.length, 0);

  // Curve/corner change -> stages 1..3 hit cache, stage 4 recalculates
  const cfg3 = cloneConfig();
  cfg3.output.gap_filler.enabled = false;
  cfg3.corner_threshold_deg = 65;
  cfg3.output.path_optimization = 'aggressive';
  const r3 = vectorizeWithPipeline(buf, w, h, cfg3, { cache, sourceKey: 'test-circle' });
  assert.equal(r3.stageReport?.cacheHits.preprocess, true);
  assert.equal(r3.stageReport?.cacheHits.quantize, true);
  assert.equal(r3.stageReport?.cacheHits.planar_graph, true);
  assert.equal(r3.stageReport?.cacheHits.curve_fitting, false);

  // Area filter change -> stages 1..2 hit cache, stages 3..4 recalculate
  const cfg4 = cloneConfig();
  cfg4.output.gap_filler.enabled = false;
  cfg4.corner_threshold_deg = 65;
  cfg4.output.path_optimization = 'aggressive';
  cfg4.processing.shapes.min_area_px = 4.0;
  const r4 = vectorizeWithPipeline(buf, w, h, cfg4, { cache, sourceKey: 'test-circle' });
  assert.equal(r4.stageReport?.cacheHits.preprocess, true);
  assert.equal(r4.stageReport?.cacheHits.quantize, true);
  assert.equal(r4.stageReport?.cacheHits.planar_graph, false);
  assert.equal(r4.stageReport?.cacheHits.curve_fitting, false);
});

test('VectorJobClient enforces single running job, latest-only queue, Transferable reuse, and worker restart after 1.5s', async () => {
  interface MockWorker {
    id: number;
    terminated: boolean;
    posted: Array<{ msg: any; transferCount: number }>;
    onmessage: ((ev: { data: any }) => void) | null;
    onerror: ((ev: any) => void) | null;
    postMessage: (msg: any, transfer?: Transferable[]) => void;
    terminate: () => void;
  }

  const workers: MockWorker[] = [];
  const origWorker = globalThis.Worker;
  const origNow = Date.now;
  let fakeNow = 10_000;
  Date.now = () => fakeNow;

  const createMockWorker = (): Worker => {
    const inst: MockWorker = {
      id: workers.length + 1,
      terminated: false,
      posted: [],
      onmessage: null,
      onerror: null,
      postMessage: (msg: any, transfer?: Transferable[]) => {
        inst.posted.push({ msg, transferCount: transfer?.length ?? 0 });
      },
      terminate: () => {
        inst.terminated = true;
      },
    };
    workers.push(inst);
    return inst as unknown as Worker;
  };
  (globalThis as unknown as { Worker: unknown }).Worker = createMockWorker;

  try {
    const client = new VectorJobClient(createMockWorker);
    const w = 16;
    const h = 16;
    const buf = makeBuffer(w, h);
    fillCircle(buf, w, h, 8, 8, 5, 16, 185, 129, 255);

    const events: string[] = [];
    const job1 = client.schedule(
      { sourceKey: 'src-1', data: buf, width: w, height: h, config: cloneConfig(), debounceMs: 0 },
      {
        onSuccess: () => events.push('job1-success'),
        onCancelled: () => events.push('job1-cancelled'),
      }
    );
    assert.equal(workers.length, 1);
    assert.equal(workers[0].posted.length, 1);
    assert.equal(workers[0].posted[0].msg.type, 'vectorize');
    assert.equal(workers[0].posted[0].msg.jobId, job1);
    assert.equal(workers[0].posted[0].transferCount, 1, 'Expected Transferable ArrayBuffer on first dispatch');

    // Within 1.5s: job2 and job3 must queue (only latest kept) and NOT post concurrently
    fakeNow += 400;
    const job2 = client.schedule(
      { sourceKey: 'src-1', data: buf, width: w, height: h, config: cloneConfig(), debounceMs: 0 },
      {
        onSuccess: () => events.push('job2-success'),
        onCancelled: () => events.push('job2-cancelled'),
      }
    );
    fakeNow += 200;
    const job3 = client.schedule(
      { sourceKey: 'src-1', data: buf, width: w, height: h, config: cloneConfig(), debounceMs: 0 },
      {
        onSuccess: () => events.push('job3-success'),
        onCancelled: () => events.push('job3-cancelled'),
      }
    );
    assert.ok(job3 > job2 && job2 > job1);
    assert.equal(workers[0].posted.length, 1, 'Only one job may run in worker at a time');
    assert.equal(workers[0].terminated, false);
    assert.deepEqual(events, ['job2-cancelled']);

    // Finish job1: result is stale (ignored), queued job3 is flushed reusing cached sourceKey
    const fakeResult = { stats: { outputShapes: 1 } } as unknown as VectorizeResult;
    workers[0].onmessage?.({ data: { type: 'result', jobId: job1, result: fakeResult } });
    assert.equal(workers[0].posted.length, 2, 'Queued latest job should run after job1 completes');
    assert.equal(workers[0].posted[1].msg.type, 'vectorize');
    assert.equal(workers[0].posted[1].msg.jobId, job3);
    assert.equal(workers[0].posted[1].transferCount, 0, 'Same sourceKey should reuse worker-cached buffer');
    assert.deepEqual(events, ['job2-cancelled', 'job1-cancelled']);

    // If running job exceeds 1.5s when a new request arrives: terminate, respawn, reset transferredSourceKey
    fakeNow += 1600;
    const job4 = client.schedule(
      { sourceKey: 'src-1', data: buf, width: w, height: h, config: cloneConfig(), debounceMs: 0 },
      {
        onSuccess: () => events.push('job4-success'),
        onCancelled: () => events.push('job4-cancelled'),
      }
    );
    assert.equal(workers[0].terminated, true, 'Long-running worker must be terminated');
    assert.equal(workers.length, 2, 'A new worker must be spawned after termination');
    assert.equal(workers[1].posted.length, 1);
    assert.equal(workers[1].posted[0].msg.type, 'vectorize');
    assert.equal(workers[1].posted[0].msg.jobId, job4);
    assert.equal(workers[1].posted[0].transferCount, 1, 'transferredSourceKey must reset on new worker');

    workers[1].onmessage?.({ data: { type: 'result', jobId: job4, result: fakeResult } });
    assert.deepEqual(events, ['job2-cancelled', 'job1-cancelled', 'job3-cancelled', 'job4-success']);
    client.dispose();
  } finally {
    Date.now = origNow;
    (globalThis as unknown as { Worker: unknown }).Worker = origWorker;
  }
});

test('professional vector settings (grayscale, monochrome, pure_outline, auto background removal, detail level) transform engine output', () => {
  const w = 80;
  const h = 80;
  const buf = makeBuffer(w, h);
  // Warm cream background (#F8FAFC) + colorful blue circle (#2563EB) + gold rect (#F59E0B)
  fillRect(buf, w, 0, 0, w, h, 248, 250, 252, 255);
  fillCircle(buf, w, h, 30, 40, 16, 37, 99, 235, 255);
  fillRect(buf, w, 50, 24, 18, 32, 245, 158, 11, 255);

  // 1. Grayscale mode converts all palette colors to R=G=B
  const cfgGray = cloneConfig();
  cfgGray.processing.color_mode = 'grayscale';
  const resGray = vectorizeImageData(buf, w, h, cfgGray);
  for (const p of resGray.palette) {
    const r = parseInt(p.hex.slice(1, 3), 16);
    const g = parseInt(p.hex.slice(3, 5), 16);
    const b = parseInt(p.hex.slice(5, 7), 16);
    assert.ok(
      Math.abs(r - g) <= 1 && Math.abs(g - b) <= 1,
      `Expected grayscale color R≈G≈B, got ${p.hex}`
    );
  }

  // 2. Monochrome mode reduces to <= 2 B&W tones
  const cfgMono = cloneConfig();
  cfgMono.processing.color_mode = 'monochrome';
  const resMono = vectorizeImageData(buf, w, h, cfgMono);
  assert.ok(resMono.palette.length <= 2, `Expected <= 2 B&W colors, got ${resMono.palette.length}`);

  // 3. Pure outline mode emits stroke-only SVG without fills or gap filler
  const cfgOutline = cloneConfig();
  cfgOutline.processing.color_mode = 'pure_outline';
  cfgOutline.output.outline_stroke_width = 2.0;
  const resOutline = vectorizeImageData(buf, w, h, cfgOutline);
  assert.ok(resOutline.svg.includes('data-color-mode="pure_outline"'));
  assert.ok(resOutline.svg.includes('fill="none"'));
  assert.ok(resOutline.svg.includes('stroke-width="2"'));
  assert.equal(resOutline.gapFillerColors.length, 0);

  // 4. Automatic background removal removes border #F8FAFCFF
  const cfgAutoBg = applyDetailLevelPreset(cloneConfig(), 'medium');
  cfgAutoBg.processing.auto_remove_background = true;
  const resAutoBg = vectorizeImageData(buf, w, h, cfgAutoBg);
  assert.equal(resAutoBg.detectedBackgroundHex, '#F8FAFCFF');
  assert.equal(resAutoBg.shapes.length, 2, 'Expected background removed leaving 2 foreground shapes');
});

test('optimizeSvg strips metadata, compacts paths, preserves viewBox, and injects optional background', () => {
  const w = 72;
  const h = 72;
  const buf = makeBuffer(w, h);
  fillCircle(buf, w, h, 36, 36, 20, 37, 99, 235, 255);
  const res = vectorizeImageData(buf, w, h, cloneConfig());

  const opt = optimizeSvg(res.svg, {
    stripEditorMetadata: true,
    precision: 1,
    minifyWhitespace: true,
    backgroundColor: '#F8FAFC',
  });

  assert.ok(!opt.svg.includes('data-shape='), 'Expected data-shape metadata stripped');
  assert.ok(!opt.svg.includes('data-stacking='), 'Expected data-stacking metadata stripped');
  assert.ok(!opt.svg.includes('id="vector-shapes"'), 'Expected editor group id stripped');
  assert.ok(opt.svg.includes(`viewBox="0 0 ${w} ${h}"`), 'viewBox must stay intact');
  assert.ok(opt.svg.includes('fill="#F8FAFC"'), 'Expected injected background rect');
  assert.ok(opt.optimizedBytes < opt.originalBytes, 'Optimized SVG must be smaller');
  assert.ok(opt.savingsPercent > 0);
});

test('generatePdfVector produces valid PDF 1.4 pure vector structure with accurate xref offsets and no raster embedding', () => {
  const w = 80;
  const h = 80;
  const buf = makeBuffer(w, h);
  // Ring with hole + semi-transparent circle
  fillCircle(buf, w, h, 40, 40, 24, 15, 23, 42, 255);
  fillCircle(buf, w, h, 40, 40, 10, 0, 0, 0, 0);
  fillCircle(buf, w, h, 14, 14, 7, 59, 130, 246, 200);

  const cfg = cloneConfig();
  cfg.output.shape_stacking = 'cutouts';
  const res = vectorizeImageData(buf, w, h, cfg);

  const pdfBytes = generatePdfVector(res, cfg, { backgroundColor: '#FFFFFF' });
  const pdfStr = generatePdfVectorString(res, cfg, { backgroundColor: '#FFFFFF' });

  assert.ok(pdfBytes instanceof Uint8Array);
  assert.ok(pdfStr.startsWith('%PDF-1.4\n'));
  assert.ok(pdfStr.includes(`/MediaBox [0 0 ${w} ${h}]`));
  assert.ok(pdfStr.includes('/ExtGState'), 'Semi-transparent shape must emit ExtGState');
  assert.ok(!pdfStr.includes('/Subtype /Image'), 'Must be pure vector PDF without embedded raster image');
  assert.ok(/\d+(\.\d+)? \d+(\.\d+)? m\n/.test(pdfStr), 'Expected PDF move operators');
  assert.ok(/\bc\n/.test(pdfStr), 'Expected PDF cubic Bezier curve operators');
  assert.ok(pdfStr.includes('f*') || pdfStr.includes('\nf\n'), 'Expected fill / even-odd fill operators');
  assert.ok(pdfStr.includes('%%EOF'));

  // Validate xref offsets match exact byte positions of "1 0 obj", "2 0 obj", "3 0 obj", "4 0 obj"
  const xrefIdx = pdfStr.indexOf('xref\n');
  assert.ok(xrefIdx > 0);
  const startXrefMatch = pdfStr.match(/startxref\n(\d+)\n%%EOF/);
  assert.ok(startXrefMatch);
  assert.equal(Number(startXrefMatch![1]), xrefIdx);
  for (let objNum = 1; objNum <= 4; objNum++) {
    const expectedOffset = pdfStr.indexOf(`${objNum} 0 obj\n`);
    const padded = String(expectedOffset).padStart(10, '0');
    assert.ok(
      pdfStr.includes(`${padded} 00000 n `),
      `Expected valid xref byte offset for object ${objNum}`
    );
  }

  // Also test pure_outline emits stroke operator S
  const cfgOutline = cloneConfig();
  cfgOutline.processing.color_mode = 'pure_outline';
  const resOutline = vectorizeImageData(buf, w, h, cfgOutline);
  const pdfOutline = generatePdfVectorString(resOutline, cfgOutline);
  assert.ok(pdfOutline.includes('\nS\n'), 'Pure outline PDF should stroke paths with S');
});

test('generateEpsVector produces valid EPSF-3.0 PostScript vectors across fill, cutouts, and pure_outline modes', () => {
  const w = 76;
  const h = 76;
  const buf = makeBuffer(w, h);
  fillCircle(buf, w, h, 38, 38, 22, 220, 38, 38, 255);
  fillCircle(buf, w, h, 38, 38, 9, 0, 0, 0, 0);

  const cfg = cloneConfig();
  cfg.output.shape_stacking = 'cutouts';
  const res = vectorizeImageData(buf, w, h, cfg);
  const eps = generateEpsVector(res, cfg, { backgroundColor: '#FFFFFF' });

  assert.ok(eps.startsWith('%!PS-Adobe-3.0 EPSF-3.0\n'));
  assert.ok(eps.includes(`%%BoundingBox: 0 0 ${w} ${h}`));
  assert.ok(eps.includes(`%%HiResBoundingBox: 0 0 ${w} ${h}`));
  assert.ok(eps.includes('/c { curveto } bind def'));
  assert.ok(eps.includes(' c\n'), 'Expected cubic curveto operators in EPS');
  assert.ok(eps.includes('\nf\n') || eps.includes('\nF\n'), 'Expected fill/eofill operators in EPS');
  assert.ok(eps.includes('%%EOF'));

  const cfgStroke = cloneConfig();
  cfgStroke.output.draw_style = 'stroke_edges';
  const resStroke = vectorizeImageData(buf, w, h, cfgStroke);
  const epsStroke = generateEpsVector(resStroke, cfgStroke);
  assert.ok(epsStroke.includes('\nS\n'), 'stroke_edges EPS should emit stroke operators');
});

test('curve-to-cubic math preserves arc precision and buildPngExportSvg scales dimensions at 1x/2x/4x', () => {
  // Elliptical arc quarter turn from (20, 0) to (0, 10) with rx=20, ry=10
  const cubics = ellipticalArcToCubics(
    { x: 20, y: 0 },
    { x: 0, y: 10 },
    20,
    10,
    0,
    0,
    1
  );
  assert.equal(cubics.length, 1);
  assert.equal(cubics[0].type, 'cubic');
  const c = cubics[0];
  if (c.type === 'cubic' && c.p2 && c.p3) {
    // Midpoint at t=0.5 should lie close to ellipse (x/20)^2 + (y/10)^2 = 1
    const mx = 0.125 * c.p0.x + 0.375 * c.p1.x + 0.375 * c.p2.x + 0.125 * c.p3.x;
    const my = 0.125 * c.p0.y + 0.375 * c.p1.y + 0.375 * c.p2.y + 0.125 * c.p3.y;
    const ellErr = Math.abs(Math.hypot(mx / 20, my / 10) - 1);
    assert.ok(ellErr < 0.01, `Expected elliptical arc cubic approximation error < 1%, got ${ellErr}`);
  }

  // Quadratic degree elevation preserves midpoint exactly
  const q = quadraticToCubic({ x: 0, y: 0 }, { x: 10, y: 20 }, { x: 20, y: 0 });
  const qMidX = 0.125 * q.p0.x + 0.375 * q.p1.x + 0.375 * q.p2.x + 0.125 * q.p3.x;
  const qMidY = 0.125 * q.p0.y + 0.375 * q.p1.y + 0.375 * q.p2.y + 0.125 * q.p3.y;
  assert.ok(Math.abs(qMidX - 10) < 1e-6);
  assert.ok(Math.abs(qMidY - 10) < 1e-6);

  const sampleSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 80" width="120" height="80"><rect width="10" height="10" fill="#000000" /></svg>`;
  const png4x = buildPngExportSvg(sampleSvg, 120, 80, {
    scale: 4,
    backgroundColor: '#102030',
  });
  assert.equal(png4x.targetWidth, 480);
  assert.equal(png4x.targetHeight, 320);
  assert.ok(png4x.svg.includes('width="480" height="320"'));
  assert.ok(png4x.svg.includes('viewBox="0 0 120 80"'));
  assert.ok(png4x.svg.includes('fill="#102030"'));
});

test('VectorDocument layer management supports visibility, lock guard, z-order, recolor, delete, and canvas background', () => {
  const w = 80;
  const h = 80;
  const buf = makeBuffer(w, h);
  fillRect(buf, w, 0, 0, w, h, 248, 250, 252, 255);
  fillCircle(buf, w, h, 28, 40, 14, 37, 99, 235, 255);
  fillRect(buf, w, 46, 22, 22, 34, 225, 29, 72, 255);

  const cfg = cloneConfig();
  const res = vectorizeImageData(buf, w, h, cfg);
  let doc = createVectorDocumentFromResult(res, cfg);
  assert.equal(doc.layers.length, 3);

  const blueLayer = doc.layers.find((l) => l.colorHex.startsWith('#2563EB'));
  const redLayer = doc.layers.find((l) => l.colorHex.startsWith('#E11D48'));
  assert.ok(blueLayer && redLayer);

  // Toggle visibility hides layer from SVG export
  doc = toggleLayerVisibility(doc, blueLayer.id);
  const hiddenSvg = serializeDocumentToSvg(doc);
  assert.ok(!hiddenSvg.includes('#2563EB'), 'Hidden layer must not render in SVG');
  doc = toggleLayerVisibility(doc, blueLayer.id);
  assert.ok(serializeDocumentToSvg(doc).includes('#2563EB'));

  // Lock prevents color change, node movement, and deletion
  doc = toggleLayerLock(doc, blueLayer.id);
  const lockedColorTry = updateLayerColor(doc, blueLayer.id, '#10B981FF');
  assert.equal(
    lockedColorTry.layers.find((l) => l.id === blueLayer.id)?.colorHex,
    blueLayer.colorHex
  );
  const lockedDeleteTry = deleteLayer(doc, blueLayer.id);
  assert.equal(lockedDeleteTry.layers.length, 3);

  // Unlock -> recolor & reorder & background
  doc = toggleLayerLock(doc, blueLayer.id);
  doc = updateLayerColor(doc, blueLayer.id, '#10B98180');
  const updatedBlue = doc.layers.find((l) => l.id === blueLayer.id);
  assert.equal(updatedBlue?.colorHex, '#10B98180');

  doc = moveLayerOrder(doc, blueLayer.id, 'top');
  assert.equal(doc.layers[doc.layers.length - 1].id, blueLayer.id);
  doc = moveLayerOrder(doc, blueLayer.id, 'bottom');
  assert.equal(doc.layers[0].id, blueLayer.id);
  doc = moveLayerOrder(doc, blueLayer.id, 'up');
  assert.equal(doc.layers[1].id, blueLayer.id);
  doc = moveLayerOrder(doc, blueLayer.id, 'down');
  assert.equal(doc.layers[0].id, blueLayer.id);

  doc = setCanvasBackground(doc, '#1E293BFF');
  const svgWithBg = serializeDocumentToSvg(doc, { includeBackground: true });
  assert.ok(svgWithBg.includes('fill="#1E293B"'));

  doc = deleteLayer(doc, redLayer.id);
  assert.equal(doc.layers.length, 2);
  assert.ok(!doc.layers.some((l) => l.id === redLayer.id));
});

test('moveLayerNode drags anchors/Bezier handles coherently and buildVectorResultFromDocument exports edited or selected objects', () => {
  const w = 100;
  const h = 100;
  const buf = makeBuffer(w, h);
  fillCircle(buf, w, h, 50, 50, 26, 16, 185, 129, 255);
  fillRect(buf, w, 6, 6, 14, 14, 245, 158, 11, 255);

  const cfg = cloneConfig();
  cfg.output.allowed_curves = {
    line: true,
    cubic: true,
    quadratic: false,
    circular_arc: false,
    elliptical_arc: false,
  };
  const res = vectorizeImageData(buf, w, h, cfg);
  let doc = createVectorDocumentFromResult(res, cfg);

  const circleLayer = doc.layers.find((l) => l.colorHex.startsWith('#10B981'));
  const rectLayer = doc.layers.find((l) => l.colorHex.startsWith('#F59E0B'));
  assert.ok(circleLayer && rectLayer);
  const cubicIdx = circleLayer.outerSegs.findIndex((s) => s.type === 'cubic');
  assert.ok(cubicIdx >= 0, 'Expected cubic segment on Illustrator-mode circle');

  // Drag anchor 0 with out-of-bounds input -> must clamp to [0..w, 0..h] and update previous segment end
  doc = moveLayerNode(doc, circleLayer.id, -1, 0, 'anchor', { x: -12, y: 31 });
  const movedLayer = doc.layers.find((l) => l.id === circleLayer.id)!;
  assert.equal(movedLayer.flattenParameterized, true);
  assert.equal(movedLayer.outerSegs[0].p0.x, 0);
  assert.equal(movedLayer.outerSegs[0].p0.y, 31);
  const prevSeg = movedLayer.outerSegs[movedLayer.outerSegs.length - 1];
  assert.deepEqual(getSegmentEndPoint(prevSeg), { x: 0, y: 31 });

  // Drag cubic cp1 handle
  doc = moveLayerNode(doc, circleLayer.id, -1, cubicIdx, 'cp1', { x: 77.5, y: 12.25 });
  const segAfterCp = doc.layers.find((l) => l.id === circleLayer.id)!.outerSegs[cubicIdx];
  assert.equal(segAfterCp.type, 'cubic');
  if (segAfterCp.type === 'cubic') {
    assert.equal(segAfterCp.p1.x, 77.5);
    assert.equal(segAfterCp.p1.y, 12.25);
  }

  // Build selected-object-only export across SVG, DXF, PDF, EPS
  const selectedExport = buildVectorResultFromDocument(doc, res, cfg, [circleLayer.id]);
  assert.equal(selectedExport.shapes.length, 1);
  assert.ok(selectedExport.svg.includes('#10B981'));
  assert.ok(!selectedExport.svg.includes('#F59E0B'), 'Selected-object export must exclude unselected shapes');
  assert.ok(selectedExport.dxf.includes('\n0\nLINE\n'));

  const pdfSelected = generatePdfVectorString(selectedExport, cfg);
  assert.ok(pdfSelected.includes('%PDF-1.4\n'));
  const epsSelected = generateEpsVector(selectedExport, cfg);
  assert.ok(epsSelected.includes('%!PS-Adobe-3.0 EPSF-3.0\n'));
});

test('editor history stack supports commit, replacePresent, drag checkpoint commit, undo, redo, branch truncation, and capacity cap', () => {
  let h = createHistoryState({ value: 0 });
  assert.equal(h.past.length, 0);
  assert.equal(h.future.length, 0);

  h = pushHistoryState(h, { value: 1 }, 3);
  h = pushHistoryState(h, { value: 2 }, 3);
  h = pushHistoryState(h, { value: 3 }, 3);
  h = pushHistoryState(h, { value: 4 }, 3);
  assert.equal(h.present.value, 4);
  assert.equal(h.past.length, 3, 'Past history must respect maxEntries cap');
  assert.deepEqual(
    h.past.map((s) => s.value),
    [1, 2, 3]
  );

  // Undo twice -> value 2, future [3, 4]
  h = undoHistoryState(h);
  h = undoHistoryState(h);
  assert.equal(h.present.value, 2);
  assert.deepEqual(
    h.future.map((s) => s.value),
    [3, 4]
  );

  // Redo once -> value 3
  h = redoHistoryState(h);
  assert.equal(h.present.value, 3);

  // Live drag simulation: capture baseline, replacePresent multiple times, then commitFromBaseline -> single undo step
  const baseline = h.present;
  h = replacePresentState(h, { value: 31 });
  h = replacePresentState(h, { value: 32 });
  h = pushCheckpointState(h, baseline, 3);
  assert.equal(h.present.value, 32);
  assert.equal(h.future.length, 0, 'New commit must clear redo branch');

  h = undoHistoryState(h);
  assert.equal(h.present.value, 3, 'Single undo must jump directly back to pre-drag baseline');
});

test('historyPayload clamps config snapshots, builds bounded conversion payloads, and flags oversized SVG snapshots', () => {
  const dirtyCfg = cloneConfig();
  dirtyCfg.curve_error_tolerance = 0.05; // below min 0.2
  dirtyCfg.corner_threshold_deg = 220; // above max 120
  dirtyCfg.processing.max_colors = 999; // above max 256
  dirtyCfg.processing.palette_tolerance = 1; // below min 2
  dirtyCfg.processing.shapes.min_area_px = 45; // above max 12
  dirtyCfg.processing.color_mode = 'monochrome';
  dirtyCfg.processing.monochrome_threshold = -25; // below min -1
  dirtyCfg.output.gap_filler.stroke_width = 12; // above max 4
  dirtyCfg.output.outline_stroke_width = 20; // above max 6
  dirtyCfg.output.path_optimization = 'aggressive';

  const snap = toConfigSnapshot(dirtyCfg);
  assert.equal(snap.curve_error_tolerance, 0.2);
  assert.equal(snap.corner_threshold_deg, 120);
  assert.equal(snap.max_colors, 256);
  assert.equal(snap.palette_tolerance, 2);
  assert.equal(snap.min_area_px, 12);
  assert.equal(snap.monochrome_threshold, -1);
  assert.equal(snap.gap_filler_stroke_width, 4);
  assert.equal(snap.outline_stroke_width, 6);

  const restored = restoreConfigFromSnapshot(snap, 'monochrome');
  assert.equal(restored.processing.color_mode, 'monochrome');
  assert.equal(restored.output.path_optimization, 'aggressive');
  assert.equal(restored.processing.max_colors, 256);

  const fakePalette = Array.from({ length: 40 }, (_, idx) => ({
    hex: `#${String(idx % 9).repeat(6)}FF`,
    displayHex: idx === 0 ? 'invalid-hex' : `#${String(idx % 9).repeat(6)}`,
    pixelCount: 100,
    coveragePercent: 2.5,
    avgAlpha: 255,
  }));

  const compactSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 80"><circle cx="50" cy="40" r="20" fill="#2563EB"/></svg>`;
  const fakeResult = {
    svg: compactSvg,
    dxf: '',
    palette: fakePalette,
    gapFillerColors: [],
    edges: [],
    shapes: [],
    stats: {
      width: 100,
      height: 80,
      detectedColors: 2,
      planarEdges: 1,
      sharpCorners: 0,
      smoothNodes: 4,
      outputShapes: 1,
      holeLoops: 0,
      parameterizedCount: 1,
      curveCounts: { line: 0, cubic: 0, quadratic: 0, circular_arc: 4, elliptical_arc: 0 },
      symmetrySummary: 'Radial',
      svgByteSize: compactSvg.length,
      processingTimeMs: 12,
    },
  } as unknown as VectorizeResult;

  const payloadOk = buildConversionPayload({
    ownerId: 'user-123',
    title: '   ',
    sourceType: 'upload',
    result: fakeResult,
    config: restored,
    svgText: compactSvg,
    canvasBackground: '#abcdef',
  });

  assert.equal(payloadOk.title, 'Konversi Vektoris');
  assert.equal(payloadOk.canvasBackground, '#ABCDEF');
  assert.equal(payloadOk.svgTruncated, false);
  assert.equal(payloadOk.svgContent, compactSvg);
  assert.ok(payloadOk.paletteHexes.length <= MAX_PALETTE_HEXES);
  assert.ok(payloadOk.paletteHexes.every((h) => /^#[0-9A-F]{6}([0-9A-F]{2})?$/.test(h)));

  const oversizedSvg = `<svg>${'M0,0'.repeat(Math.ceil((MAX_SVG_HISTORY_CHARS + 500) / 4))}</svg>`;
  const payloadBig = buildConversionPayload({
    ownerId: 'user-123',
    title: 'Logo Besar',
    sourceType: 'sample',
    sampleId: 'emblem-1',
    result: fakeResult,
    config: restored,
    svgText: oversizedSvg,
  });
  assert.equal(payloadBig.svgTruncated, true);
  assert.equal(payloadBig.svgContent, '');
  assert.equal(payloadBig.sampleId, 'emblem-1');
});

test('svgHydrator parses multi-command SVG paths and rehydrates editable VectorDocument with layers and cutouts', () => {
  const loops = parseSvgPathToLoops(
    'M 10 10 L 90 10 Q 100 50 90 90 C 60 95 40 95 10 90 Z m 20 20 l 30 0 l 0 30 l -30 0 z'
  );
  assert.equal(loops.length, 2, 'Expected outer contour + inner hole loop');
  assert.equal(loops[0][0].type, 'line');
  assert.equal(loops[0][1].type, 'quadratic');
  assert.equal(loops[0][2].type, 'cubic');
  assert.equal(loops[1].length, 4, 'Expected 4 closed hole edges from relative subpath');

  const savedSvg = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120" width="160" height="120">',
    '<rect width="100%" height="100%" fill="#FFFFFF" />',
    '<rect x="12" y="14" width="40" height="30" rx="6" fill="#2563EB" fill-opacity="0.50" />',
    '<circle cx="110" cy="60" r="22" fill="#10B981" />',
    '<path d="M 60 20 L 90 20 L 90 90 L 60 90 Z M 68 35 L 82 35 L 82 65 L 68 65 Z" fill="#0F172A" />',
    '</svg>',
  ].join('');

  const { doc, result } = hydrateVectorDocumentFromSvg(
    savedSvg,
    cloneConfig(),
    '#FFFFFF'
  );

  assert.equal(doc.width, 160);
  assert.equal(doc.height, 120);
  assert.equal(doc.canvasBackground, '#FFFFFF');
  // Full-canvas background rect must be skipped, leaving 3 vector layers
  assert.equal(doc.layers.length, 3);
  assert.equal(doc.layers[0].colorHex, '#2563EB80');
  assert.equal(doc.layers[0].parameterized?.kind, 'rounded_rect');
  assert.equal(doc.layers[1].parameterized?.kind, 'circle');
  assert.equal(doc.layers[2].holeSegs.length, 1);
  assert.equal(doc.layers[2].useCutouts, true);

  assert.equal(result.stats.width, 160);
  assert.equal(result.stats.height, 120);
  assert.equal(result.stats.outputShapes, 3);
  assert.ok(result.svg.includes('viewBox="0 0 160 120"'));
  assert.ok(result.dxf.includes('\n0\nLINE\n'));
});

test('mlInferenceClient strictly validates http/https ML_INFERENCE_URL and builds TypeScript fallback status', () => {
  assert.equal(validateMlInferenceBaseUrl(undefined), null);
  assert.equal(validateMlInferenceBaseUrl('   '), null);
  assert.equal(validateMlInferenceBaseUrl('file:///etc/passwd'), null);
  assert.equal(validateMlInferenceBaseUrl('javascript:alert(1)'), null);

  const valid = validateMlInferenceBaseUrl('http://127.0.0.1:8001');
  assert.ok(valid !== null);
  assert.equal(valid?.origin, 'http://127.0.0.1:8001');

  const validHttps = validateMlInferenceBaseUrl('https://ml.example.com/v1');
  assert.ok(validHttps !== null);
  assert.equal(validHttps?.protocol, 'https:');

  const fallback = createFallbackMlStatus('Tidak aktif');
  assert.equal(fallback.available, false);
  assert.equal(fallback.checkpointLoaded, false);
  assert.equal(fallback.fallbackEngine, 'typescript_planar_worker');
});



