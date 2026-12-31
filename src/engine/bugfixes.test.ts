import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildVectorResultFromDocument,
  createVectorDocumentFromResult,
} from '../editor/VectorDocument';
import { generateDxf } from './shapesAndExport';
import { computeRasterSignature } from './stageCache';
import { DEFAULT_CONFIG, PlanarEdge, VectorizerConfig } from './types';
import { vectorizeImageData } from './vectorizer';

function parseDxfEntities(dxf: string): Array<{
  kind: string;
  x0: number;
  y0: number;
  x1?: number;
  y1?: number;
  r?: number;
  start?: number;
  end?: number;
}> {
  const lines = dxf.split(/\r?\n/);
  const out: Array<{
    kind: string;
    x0: number;
    y0: number;
    x1?: number;
    y1?: number;
    r?: number;
    start?: number;
    end?: number;
  }> = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] === '0' && (lines[i + 1] === 'LINE' || lines[i + 1] === 'ARC')) {
      const kind = lines[i + 1];
      let x0 = 0;
      let y0 = 0;
      let x1: number | undefined;
      let y1: number | undefined;
      let r: number | undefined;
      let start: number | undefined;
      let end: number | undefined;
      let j = i + 2;
      while (j + 1 < lines.length && lines[j] !== '0') {
        const code = lines[j];
        const val = Number(lines[j + 1]);
        if (code === '10') x0 = val;
        else if (code === '20') y0 = val;
        else if (code === '11') x1 = val;
        else if (code === '21') y1 = val;
        else if (code === '40') r = val;
        else if (code === '50') start = val;
        else if (code === '51') end = val;
        j += 2;
      }
      out.push({ kind, x0, y0, x1, y1, r, start, end });
      i = j - 1;
    }
  }
  return out;
}

function makeEdge(id: number, segments: PlanarEdge['segments']): PlanarEdge {
  return {
    id,
    leftRegion: 0,
    rightRegion: -1,
    startVertex: segments[0].p0,
    endVertex:
      segments[segments.length - 1].type === 'cubic'
        ? (segments[segments.length - 1] as Extract<PlanarEdge['segments'][number], { type: 'cubic' }>).p3
        : segments[segments.length - 1].type === 'quadratic'
          ? (segments[segments.length - 1] as Extract<PlanarEdge['segments'][number], { type: 'quadratic' }>).p2
          : (segments[segments.length - 1] as Extract<PlanarEdge['segments'][number], { type: 'line' }>).p1,
    rawPoints: [],
    simplifiedPoints: [],
    cornerIndices: [],
    segments,
    isClosedLoop: true,
    avgGapColorHex: null,
  };
}

test('centerline: buildVectorResultFromDocument reuses engine DXF when not exporting selected layers', () => {
  const w = 120;
  const h = 80;
  const data = new Uint8ClampedArray(w * h * 4);
  data.fill(255);
  // Draw a crisp dark horizontal stroke so centerline produces real strokes
  for (let y = 36; y <= 43; y++) {
    for (let x = 20; x <= 100; x++) {
      const o = (y * w + x) * 4;
      data[o] = 15;
      data[o + 1] = 23;
      data[o + 2] = 42;
      data[o + 3] = 255;
    }
  }

  const cfg: VectorizerConfig = {
    ...DEFAULT_CONFIG,
    output: {
      ...DEFAULT_CONFIG.output,
      draw_style: 'centerline',
    },
  };

  const engineResult = vectorizeImageData(data, w, h, cfg);
  const doc = createVectorDocumentFromResult(engineResult, cfg);
  const exported = buildVectorResultFromDocument(doc, engineResult, cfg);

  assert.equal(doc.drawStyle, 'centerline');
  assert.equal(exported.dxf, engineResult.dxf);

  // Selected layer export should still generate DXF for that layer instead of full centerline
  if (doc.layers.length > 0) {
    const selectedExport = buildVectorResultFromDocument(doc, engineResult, cfg, [
      doc.layers[0].id,
    ]);
    assert.notEqual(selectedExport.dxf, engineResult.dxf);
  }
});

test('DXF deduplicates shared line edges between two adjacent squares (including reversed direction)', () => {
  // Left square: [0,0] -> [10,0] -> [10,10] -> [0,10] -> [0,0]
  const leftSquare = makeEdge(0, [
    { type: 'line', p0: { x: 0, y: 0 }, p1: { x: 10, y: 0 } },
    { type: 'line', p0: { x: 10, y: 0 }, p1: { x: 10, y: 10 } },
    { type: 'line', p0: { x: 10, y: 10 }, p1: { x: 0, y: 10 } },
    { type: 'line', p0: { x: 0, y: 10 }, p1: { x: 0, y: 0 } },
  ]);
  // Right square shares x=10 in reversed direction, with tiny 0.005 drift (within 0.01 tol)
  const rightSquare = makeEdge(1, [
    { type: 'line', p0: { x: 10, y: 0 }, p1: { x: 20, y: 0 } },
    { type: 'line', p0: { x: 20, y: 0 }, p1: { x: 20, y: 10 } },
    { type: 'line', p0: { x: 20, y: 10 }, p1: { x: 10, y: 10 } },
    { type: 'line', p0: { x: 10.005, y: 10 }, p1: { x: 10, y: 0.004 } },
  ]);

  for (const level of ['R12', 'R2000', 'R2018'] as const) {
    const dxf = generateDxf([leftSquare, rightSquare], 100, level, 0.35);
    const entities = parseDxfEntities(dxf);
    const lineEntities = entities.filter((e) => e.kind === 'LINE');
    // 2 squares sharing 1 side = 7 unique LINE segments, zero duplicates
    assert.equal(lineEntities.length, 7, `Expected 7 LINEs for ${level}, got ${lineEntities.length}`);

    // Verify no pair of emitted LINEs are identical (forward or reversed) within 0.01
    for (let i = 0; i < lineEntities.length; i++) {
      for (let j = i + 1; j < lineEntities.length; j++) {
        const a = lineEntities[i];
        const b = lineEntities[j];
        const sameFwd =
          Math.hypot(a.x0 - b.x0, a.y0 - b.y0) <= 0.01 &&
          Math.hypot(a.x1! - b.x1!, a.y1! - b.y1!) <= 0.01;
        const sameRev =
          Math.hypot(a.x0 - b.x1!, a.y0 - b.y1!) <= 0.01 &&
          Math.hypot(a.x1! - b.x0, a.y1! - b.y0) <= 0.01;
        assert.equal(sameFwd || sameRev, false, `Duplicate LINE found in ${level}`);
      }
    }
  }
});

test('DXF deduplicates reversed circular_arc, quadratic, cubic, and elliptical_arc within tolerance 0.01', () => {
  const edgeA = makeEdge(0, [
    {
      type: 'circular_arc',
      p0: { x: 20, y: 10 },
      p1: { x: 10, y: 20 },
      r: 10,
      largeArc: 0,
      sweep: 1,
      cx: 10,
      cy: 10,
    },
    {
      type: 'quadratic',
      p0: { x: 0, y: 0 },
      p1: { x: 10, y: 20 },
      p2: { x: 20, y: 0 },
    },
    {
      type: 'cubic',
      p0: { x: 30, y: 0 },
      p1: { x: 35, y: 15 },
      p2: { x: 45, y: 15 },
      p3: { x: 50, y: 0 },
    },
    {
      type: 'elliptical_arc',
      p0: { x: 60, y: 10 },
      p1: { x: 80, y: 10 },
      rx: 10,
      ry: 5,
      xAxisRotation: 0,
      largeArc: 0,
      sweep: 1,
    },
  ]);

  const edgeAReversed = makeEdge(1, [
    {
      type: 'circular_arc',
      p0: { x: 10.004, y: 20 },
      p1: { x: 20, y: 10.004 },
      r: 10.003,
      largeArc: 0,
      sweep: 0,
      cx: 10,
      cy: 10,
    },
    {
      type: 'quadratic',
      p0: { x: 20, y: 0 },
      p1: { x: 10, y: 20.005 },
      p2: { x: 0, y: 0 },
    },
    {
      type: 'cubic',
      p0: { x: 50, y: 0 },
      p1: { x: 45, y: 15.004 },
      p2: { x: 35, y: 15 },
      p3: { x: 30, y: 0 },
    },
    {
      type: 'elliptical_arc',
      p0: { x: 80, y: 10 },
      p1: { x: 60, y: 10 },
      rx: 10.002,
      ry: 5.002,
      xAxisRotation: 180,
      largeArc: 0,
      sweep: 0,
    },
  ]);

  const singleDxf = generateDxf([edgeA], 100, 'R2000', 0.35);
  const dupedDxf = generateDxf([edgeA, edgeAReversed], 100, 'R2000', 0.35);
  assert.equal(dupedDxf, singleDxf);
});

test('computeRasterSignature detects a 10x10 px difference in a 4000x4000 image', () => {
  const width = 4000;
  const height = 4000;
  const imgA = new Uint8ClampedArray(width * height * 4);
  imgA.fill(255);
  const sigA = computeRasterSignature(imgA, width, height);

  // Flip a 10x10 region in the interior (far away from stride-sampled corners/ends)
  for (let y = 1995; y < 2005; y++) {
    for (let x = 1995; x < 2005; x++) {
      const o = (y * width + x) * 4;
      imgA[o] = 0;
      imgA[o + 1] = 0;
      imgA[o + 2] = 0;
      imgA[o + 3] = 255;
    }
  }
  const sigB = computeRasterSignature(imgA, width, height);
  assert.notEqual(sigB, sigA);
});

import { hexToRgba, segmentImageColors } from './quantize';

function drawAntiAliasedStroke(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  widthPx: number,
  rgb: [number, number, number]
) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  const half = widthPx / 2;
  const minX = Math.max(0, Math.floor(Math.min(x0, x1) - half - 2));
  const maxX = Math.min(w - 1, Math.ceil(Math.max(x0, x1) + half + 2));
  const minY = Math.max(0, Math.floor(Math.min(y0, y1) - half - 2));
  const maxY = Math.min(h - 1, Math.ceil(Math.max(y0, y1) + half + 2));

  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      const t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / lenSq)) : 0;
      const dist = Math.hypot(px - (x0 + t * dx), py - (y0 + t * dy));
      // Smooth 1px anti-aliased edge coverage
      const cov = Math.max(0, Math.min(1, half + 0.5 - dist));
      if (cov <= 0) continue;
      const o = (y * w + x) * 4;
      data[o] = Math.round(rgb[0] * cov + data[o] * (1 - cov));
      data[o + 1] = Math.round(rgb[1] * cov + data[o + 1] * (1 - cov));
      data[o + 2] = Math.round(rgb[2] * cov + data[o + 2] * (1 - cov));
      data[o + 3] = 255;
    }
  }
}

test('quantize oklab keeps thin anti-aliased #143C2D strokes uniformly green near a #1E1E1E line', () => {
  const w = 240;
  const h = 160;
  const data = new Uint8ClampedArray(w * h * 4);
  data.fill(255);

  const green: [number, number, number] = [0x14, 0x3c, 0x2d]; // #143C2D
  const dark: [number, number, number] = [0x1e, 0x1e, 0x1e]; // #1E1E1E

  // Solid anchors so both #143C2D and #1E1E1E exist as core colors in the palette
  // (mirrors "KOPI" + dark lines in the reported image)
  for (let y = 16; y < 56; y++) {
    for (let x = 20; x < 90; x++) {
      const o = (y * w + x) * 4;
      data[o] = green[0];
      data[o + 1] = green[1];
      data[o + 2] = green[2];
      data[o + 3] = 255;
    }
  }
  for (let y = 122; y < 140; y++) {
    for (let x = 20; x < 210; x++) {
      const o = (y * w + x) * 4;
      data[o] = dark[0];
      data[o + 1] = dark[1];
      data[o + 2] = dark[2];
      data[o + 3] = 255;
    }
  }

  // Thin 1.5 - 3 px anti-aliased #143C2D letter-like strokes on white background
  const strokeY0 = 72;
  const strokeY1 = 96;
  drawAntiAliasedStroke(data, w, h, 26, strokeY0, 26, strokeY1, 1.5, green);
  drawAntiAliasedStroke(data, w, h, 46, strokeY0, 46, strokeY1, 2.0, green);
  drawAntiAliasedStroke(data, w, h, 66, strokeY0, 74, strokeY1, 1.8, green);
  drawAntiAliasedStroke(data, w, h, 96, strokeY0, 96, strokeY1, 3.0, green);
  drawAntiAliasedStroke(data, w, h, 118, strokeY0, 146, strokeY0, 1.8, green);
  drawAntiAliasedStroke(data, w, h, 118, strokeY1, 146, strokeY1, 1.8, green);

  // Thin anti-aliased #1E1E1E line close to the green strokes
  drawAntiAliasedStroke(data, w, h, 20, 110, 210, 114, 1.8, dark);

  const res = segmentImageColors(data, w, h, 0, [], 22, 1, 'oklab');
  const palRgb = res.palette.map((p) => ({ hex: p.hex, ...hexToRgba(p.hex) }));

  const greenIdx = palRgb.findIndex(
    (c) => Math.hypot(c.r - green[0], c.g - green[1], c.b - green[2]) <= 12
  );
  const darkIdx = palRgb.findIndex(
    (c) => Math.hypot(c.r - dark[0], c.g - dark[1], c.b - dark[2]) <= 12
  );
  const whiteIdx = palRgb.findIndex((c) => c.r > 240 && c.g > 240 && c.b > 240);

  assert.ok(greenIdx >= 0, `Expected #143C2D in palette, got ${res.palette.map((p) => p.hex).join(', ')}`);
  assert.ok(darkIdx >= 0, `Expected #1E1E1E in palette, got ${res.palette.map((p) => p.hex).join(', ')}`);
  assert.ok(whiteIdx >= 0, `Expected white background in palette`);

  // Check every non-white pixel in the thin green strokes region uses the single green color
  const greenStrokeLabels = new Map<string, number>();
  for (let y = strokeY0 - 2; y <= strokeY1 + 2; y++) {
    for (let x = 20; x <= 152; x++) {
      const lid = res.labelMap[y * w + x];
      if (lid >= 0 && lid !== whiteIdx) {
        const hex = res.palette[lid].hex;
        greenStrokeLabels.set(hex, (greenStrokeLabels.get(hex) ?? 0) + 1);
      }
    }
  }
  assert.equal(
    greenStrokeLabels.size,
    1,
    `Expected all thin green strokes to share 1 green color, got ${JSON.stringify(Object.fromEntries(greenStrokeLabels))}`
  );
  assert.equal(
    [...greenStrokeLabels.keys()][0],
    res.palette[greenIdx].hex,
    `Expected thin green strokes to be ${res.palette[greenIdx].hex}, got ${JSON.stringify(Object.fromEntries(greenStrokeLabels))}`
  );

  // Check the nearby thin #1E1E1E line stays dark
  const darkLineLabels = new Map<string, number>();
  for (let y = 106; y <= 118; y++) {
    for (let x = 20; x <= 210; x++) {
      const lid = res.labelMap[y * w + x];
      if (lid >= 0 && lid !== whiteIdx) {
        const hex = res.palette[lid].hex;
        darkLineLabels.set(hex, (darkLineLabels.get(hex) ?? 0) + 1);
      }
    }
  }
  assert.equal(
    darkLineLabels.size,
    1,
    `Expected thin dark line to stay uniformly dark, got ${JSON.stringify(Object.fromEntries(darkLineLabels))}`
  );
  assert.equal(
    [...darkLineLabels.keys()][0],
    res.palette[darkIdx].hex,
    `Expected thin dark line to be ${res.palette[darkIdx].hex}, got ${JSON.stringify(Object.fromEntries(darkLineLabels))}`
  );
});

test('shallow thin anti-aliased diagonal line vectorizes as compact straight continuous ribbon without sawtooth', () => {
  const w = 600;
  const h = 120;
  const data = new Uint8ClampedArray(w * h * 4);
  data.fill(255);

  const dark: [number, number, number] = [0x12, 0x12, 0x12];
  // Top thin (~1.15px), middle (~1.5px), and bottom (~3.0px) shallow diagonal lines (~1.6 deg slope)
  drawAntiAliasedStroke(data, w, h, 40, 26, 560, 40.8, 1.15, dark);
  drawAntiAliasedStroke(data, w, h, 40, 58, 560, 72.8, 1.5, dark);
  drawAntiAliasedStroke(data, w, h, 40, 90, 560, 104.8, 3.0, dark);

  const res = vectorizeImageData(data, w, h, {
    ...DEFAULT_CONFIG,
    processing: { ...DEFAULT_CONFIG.processing, color_space: 'oklab' },
  });

  const darkShapes = res.shapes.filter((s) => !s.colorHex.toUpperCase().startsWith('#FFFFFF'));
  assert.equal(darkShapes.length, 3, `Expected 3 continuous diagonal line shapes, got ${darkShapes.length}`);

  for (const s of darkShapes) {
    const edge = res.edges[s.outerLoop.edgeRefs[0].edgeId];
    assert.ok(
      edge.segments.length <= 8,
      `Expected compact straight-sided line (<= 8 segments), got ${edge.segments.length}`
    );
    const lineSegs = edge.segments.filter((seg) => seg.type === 'line');
    assert.ok(lineSegs.length >= 2, `Expected at least 2 straight line segments, got ${lineSegs.length}`);
    // Ensure non-zero enclosed area (ribbon must not collapse onto a shared chord)
    assert.ok(
      Math.abs(s.outerLoop.areaSigned) >= 120,
      `Expected non-collapsed ribbon area >= 120 px^2, got ${Math.abs(s.outerLoop.areaSigned).toFixed(1)}`
    );
  }
});

test('rounded rectangle ring preserves all 4 straight walls and circular arcs on both outer and inner loops', () => {
  const w = 260;
  const h = 120;
  const data = new Uint8ClampedArray(w * h * 4);
  data.fill(255);

  const blue: [number, number, number] = [0x1d, 0x59, 0xc8];
  const roundedRectSdf = (px: number, py: number, x0: number, y0: number, x1: number, y1: number, r: number) => {
    const cx = (x0 + x1) * 0.5;
    const cy = (y0 + y1) * 0.5;
    const hx = (x1 - x0) * 0.5 - r;
    const hy = (y1 - y0) * 0.5 - r;
    const dx = Math.max(Math.abs(px - cx) - hx, 0);
    const dy = Math.max(Math.abs(py - cy) - hy, 0);
    return Math.hypot(dx, dy) + Math.min(Math.max(Math.abs(px - cx) - hx, Math.abs(py - cy) - hy), 0) - r;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let cov = 0;
      for (let sy = 0; sy < 4; sy++) {
        for (let sx = 0; sx < 4; sx++) {
          const px = x + (sx + 0.5) / 4;
          const py = y + (sy + 0.5) / 4;
          const dOut = roundedRectSdf(px, py, 30, 30, 230, 90, 20);
          const dIn = roundedRectSdf(px, py, 38, 38, 222, 82, 12);
          if (dOut <= 0 && dIn >= 0) cov += 1 / 16;
        }
      }
      if (cov <= 0) continue;
      const o = (y * w + x) * 4;
      data[o] = Math.round(blue[0] * cov + 255 * (1 - cov));
      data[o + 1] = Math.round(blue[1] * cov + 255 * (1 - cov));
      data[o + 2] = Math.round(blue[2] * cov + 255 * (1 - cov));
      data[o + 3] = 255;
    }
  }

  const res = vectorizeImageData(data, w, h, {
    ...DEFAULT_CONFIG,
    processing: { ...DEFAULT_CONFIG.processing, color_space: 'oklab' },
  });

  const ring = res.shapes.find((s) => !s.colorHex.toUpperCase().startsWith('#FFFFFF'));
  assert.ok(ring, 'Expected rounded rectangle ring shape');
  assert.equal(ring.holeLoops.length, 1, 'Expected 1 inner hole loop');

  const outerEdge = res.edges[ring.outerLoop.edgeRefs[0].edgeId];
  const innerEdge = res.edges[ring.holeLoops[0].edgeRefs[0].edgeId];

  assert.equal(
    outerEdge.segments.filter((s) => s.type === 'line').length,
    4,
    `Expected 4 straight outer walls, got ${JSON.stringify(outerEdge.segments.map((s) => s.type))}`
  );
  assert.equal(
    outerEdge.segments.filter((s) => s.type === 'circular_arc').length,
    4,
    `Expected 4 outer circular arcs, got ${JSON.stringify(outerEdge.segments.map((s) => s.type))}`
  );
  assert.equal(
    innerEdge.segments.filter((s) => s.type === 'line').length,
    4,
    `Expected 4 straight inner walls, got ${JSON.stringify(innerEdge.segments.map((s) => s.type))}`
  );
  assert.equal(
    innerEdge.segments.filter((s) => s.type === 'circular_arc').length,
    4,
    `Expected 4 inner circular arcs, got ${JSON.stringify(innerEdge.segments.map((s) => s.type))}`
  );
});

test('sharp rotated rectangles keep crisp 90-degree corners without false capsule rounding', () => {
  const w = 240;
  const h = 240;
  const data = new Uint8ClampedArray(w * h * 4);
  data.fill(255);

  const drawRotatedRect = (
    cx: number,
    cy: number,
    rw: number,
    rh: number,
    deg: number
  ) => {
    const rad = (-deg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - cx;
        const dy = y - cy;
        const u = dx * c - dy * s;
        const v = dx * s + dy * c;
        if (Math.abs(u) <= rw * 0.5 && Math.abs(v) <= rh * 0.5) {
          const idx = (y * w + x) * 4;
          data[idx] = 15;
          data[idx + 1] = 15;
          data[idx + 2] = 15;
          data[idx + 3] = 255;
        }
      }
    }
  };

  drawRotatedRect(92, 148, 30, 118, -40);
  drawRotatedRect(98, 86, 56, 26, -40);
  drawRotatedRect(136, 128, 38, 26, -40);
  drawRotatedRect(172, 166, 56, 26, -40);

  const res = vectorizeImageData(data, w, h, DEFAULT_CONFIG);
  const darkShapes = res.shapes.filter(
    (s) => !s.colorHex.toUpperCase().startsWith('#FFFFFF')
  );
  assert.equal(darkShapes.length, 4, `Expected 4 dark bars, got ${darkShapes.length}`);

  for (const sh of darkShapes) {
    if (sh.parameterized) {
      assert.equal(
        sh.parameterized.kind,
        'rounded_rect',
        `Unexpected primitive kind ${sh.parameterized.kind}`
      );
      assert.equal(
        sh.parameterized.cornerRadius ?? 0,
        0,
        `Sharp rotated rect must not get rounded corners (got ${sh.parameterized.cornerRadius})`
      );
    }
  }
  assert.ok(
    !/<rect\b[^>]*\brx="/.test(res.svg),
    `Sharp rotated rect SVG must not emit rounded rx attribute: ${res.svg}`
  );
});
