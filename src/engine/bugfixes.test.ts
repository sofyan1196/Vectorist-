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
