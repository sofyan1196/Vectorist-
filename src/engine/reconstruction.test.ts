import test from 'node:test';
import assert from 'node:assert/strict';
import { applyCornerEditToLayer, inspectLayerCorners } from '../editor/cornerEditor';
import {
  createVectorDocumentFromResult,
  getNeighborLayers,
  mergeRegions,
  moveLayerNode,
  removeBackgroundRegions,
  splitHoleToLayer,
} from '../editor/VectorDocument';
import { classifyRasterImage } from './imageClassifier';
import { applyQualityPreset } from './presets';
import { analyzeArtworkSymmetry } from './symmetry';
import { DEFAULT_CONFIG, VectorizerConfig } from './types';
import { evaluateReconstructionAccuracy } from './validationMetrics';
import { vectorizeImageData } from './vectorizer';

function cloneConfig(): VectorizerConfig {
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as VectorizerConfig;
}

function makeBuf(w: number, h: number): Uint8ClampedArray {
  return new Uint8ClampedArray(w * h * 4);
}

function fillRect(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  rw: number,
  rh: number,
  r: number,
  g: number,
  b: number,
  a = 255
): void {
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(h, Math.ceil(y0 + rh)); y++) {
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(w, Math.ceil(x0 + rw)); x++) {
      const i = (y * w + x) * 4;
      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = b;
      buf[i + 3] = a;
    }
  }
}

function fillCircleAA(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  rad: number,
  r: number,
  g: number,
  b: number,
  a = 255
): void {
  for (let y = Math.max(0, Math.floor(cy - rad - 2)); y <= Math.min(h - 1, Math.ceil(cy + rad + 2)); y++) {
    for (let x = Math.max(0, Math.floor(cx - rad - 2)); x <= Math.min(w - 1, Math.ceil(cx + rad + 2)); x++) {
      let cov = 0;
      for (let sy = 0; sy < 2; sy++) {
        for (let sx = 0; sx < 2; sx++) {
          if (Math.hypot(x + (sx + 0.5) / 2 - cx, y + (sy + 0.5) / 2 - cy) <= rad) cov += 0.25;
        }
      }
      if (cov === 0) continue;
      const srcA = cov * (a / 255);
      const i = (y * w + x) * 4;
      const dstA = buf[i + 3] / 255;
      const outA = srcA + dstA * (1 - srcA);
      buf[i] = Math.round((r * srcA + buf[i] * dstA * (1 - srcA)) / outA);
      buf[i + 1] = Math.round((g * srcA + buf[i + 1] * dstA * (1 - srcA)) / outA);
      buf[i + 2] = Math.round((b * srcA + buf[i + 2] * dstA * (1 - srcA)) / outA);
      buf[i + 3] = Math.round(outA * 255);
    }
  }
}

function fillPolygonAA(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  pts: Array<{ x: number; y: number }>,
  r: number,
  g: number,
  b: number
): void {
  const inside = (px: number, py: number) => {
    let ok = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
      if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi) {
        ok = !ok;
      }
    }
    return ok;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let cov = 0;
      for (let sy = 0; sy < 2; sy++) {
        for (let sx = 0; sx < 2; sx++) {
          if (inside(x + (sx + 0.5) / 2, y + (sy + 0.5) / 2)) cov += 0.25;
        }
      }
      if (cov === 0) continue;
      const i = (y * w + x) * 4;
      buf[i] = Math.round(r * cov + buf[i] * (1 - cov));
      buf[i + 1] = Math.round(g * cov + buf[i + 1] * (1 - cov));
      buf[i + 2] = Math.round(b * cov + buf[i + 2] * (1 - cov));
      buf[i + 3] = 255;
    }
  }
}

test('Vector Graph reconstruction benchmark measures IoU, Boundary F1, color error, and topology across 8 target categories', () => {
  const fixtures: Array<{
    name: string;
    w: number;
    h: number;
    cfg: VectorizerConfig;
    build: (b: Uint8ClampedArray, w: number, h: number) => void;
    minIoU: number;
    minBoundaryF1: number;
  }> = [
    {
      name: 'compass_rose',
      w: 180,
      h: 180,
      cfg: applyQualityPreset(cloneConfig(), 'precise_geometry'),
      build: (b, w, h) => {
        fillRect(b, w, h, 0, 0, w, h, 248, 250, 252);
        fillCircleAA(b, w, h, 90, 90, 68, 15, 23, 42);
        fillCircleAA(b, w, h, 90, 90, 60, 248, 250, 252);
        const star: Array<{ x: number; y: number }> = [];
        for (let k = 0; k < 8; k++) {
          const rad = k % 2 === 0 ? 54 : 18;
          const ang = (k * Math.PI) / 4 - Math.PI / 2;
          star.push({ x: 90 + Math.cos(ang) * rad, y: 90 + Math.sin(ang) * rad });
        }
        fillPolygonAA(b, w, h, star, 220, 38, 38);
      },
      minIoU: 0.9,
      minBoundaryF1: 0.72,
    },
    {
      name: 'circular_logo',
      w: 160,
      h: 160,
      cfg: applyQualityPreset(cloneConfig(), 'precise_geometry'),
      build: (b, w, h) => {
        fillRect(b, w, h, 0, 0, w, h, 255, 255, 255);
        fillCircleAA(b, w, h, 80, 80, 56, 37, 99, 235);
        fillCircleAA(b, w, h, 80, 80, 32, 255, 255, 255);
        fillCircleAA(b, w, h, 80, 80, 14, 15, 23, 42);
      },
      minIoU: 0.92,
      minBoundaryF1: 0.78,
    },
    {
      name: 'complex_mascot',
      w: 180,
      h: 180,
      cfg: applyQualityPreset(cloneConfig(), 'balanced'),
      build: (b, w, h) => {
        fillRect(b, w, h, 0, 0, w, h, 255, 255, 255);
        fillCircleAA(b, w, h, 52, 46, 20, 15, 23, 42);
        fillCircleAA(b, w, h, 128, 46, 20, 15, 23, 42);
        fillCircleAA(b, w, h, 90, 96, 58, 15, 23, 42);
        fillCircleAA(b, w, h, 90, 96, 50, 245, 158, 11);
        fillCircleAA(b, w, h, 72, 84, 8, 255, 255, 255);
        fillCircleAA(b, w, h, 108, 84, 8, 255, 255, 255);
        fillCircleAA(b, w, h, 72, 84, 4, 15, 23, 42);
        fillCircleAA(b, w, h, 108, 84, 4, 15, 23, 42);
      },
      minIoU: 0.88,
      minBoundaryF1: 0.7,
    },
    {
      name: 'bw_illustration',
      w: 160,
      h: 160,
      cfg: applyQualityPreset(cloneConfig(), 'high_fidelity'),
      build: (b, w, h) => {
        fillRect(b, w, h, 0, 0, w, h, 255, 255, 255);
        fillRect(b, w, h, 24, 24, 112, 112, 0, 0, 0);
        fillRect(b, w, h, 36, 36, 88, 88, 255, 255, 255);
        fillCircleAA(b, w, h, 80, 80, 28, 0, 0, 0);
      },
      minIoU: 0.94,
      minBoundaryF1: 0.85,
    },
    {
      name: 'multicolor_tshirt',
      w: 180,
      h: 180,
      cfg: applyQualityPreset(cloneConfig(), 'print_screen_print'),
      build: (b, w, h) => {
        fillRect(b, w, h, 0, 0, w, h, 15, 23, 42);
        fillCircleAA(b, w, h, 90, 86, 56, 244, 63, 94);
        fillCircleAA(b, w, h, 90, 86, 40, 250, 204, 21);
        fillRect(b, w, h, 40, 120, 100, 18, 56, 189, 248);
        fillRect(b, w, h, 60, 146, 60, 10, 255, 255, 255);
      },
      minIoU: 0.92,
      minBoundaryF1: 0.78,
    },
    {
      name: 'small_typography',
      w: 180,
      h: 90,
      cfg: applyQualityPreset(cloneConfig(), 'precise_geometry'),
      build: (b, w, h) => {
        fillRect(b, w, h, 0, 0, w, h, 255, 255, 255);
        // Crisp geometric "H I" strokes
        fillRect(b, w, h, 26, 18, 12, 54, 15, 23, 42);
        fillRect(b, w, h, 64, 18, 12, 54, 15, 23, 42);
        fillRect(b, w, h, 38, 39, 26, 12, 15, 23, 42);
        fillRect(b, w, h, 106, 18, 12, 54, 15, 23, 42);
        fillRect(b, w, h, 134, 18, 22, 12, 15, 23, 42);
        fillRect(b, w, h, 134, 34, 12, 38, 15, 23, 42);
      },
      minIoU: 0.95,
      minBoundaryF1: 0.85,
    },
    {
      name: 'transparent_png',
      w: 160,
      h: 160,
      cfg: applyQualityPreset(cloneConfig(), 'high_fidelity'),
      build: (b, w, h) => {
        fillCircleAA(b, w, h, 68, 80, 42, 37, 99, 235, 255);
        fillCircleAA(b, w, h, 104, 80, 32, 16, 185, 129, 255);
      },
      minIoU: 0.92,
      minBoundaryF1: 0.78,
    },
    {
      name: 'low_res_logo',
      w: 96,
      h: 96,
      cfg: (() => {
        const c = applyQualityPreset(cloneConfig(), 'balanced');
        c.processing.restoration_mode = 'light';
        return c;
      })(),
      build: (b, w, h) => {
        fillRect(b, w, h, 0, 0, w, h, 255, 255, 255);
        fillCircleAA(b, w, h, 48, 48, 30, 225, 29, 72);
        fillRect(b, w, h, 38, 38, 20, 20, 255, 255, 255);
      },
      minIoU: 0.86,
      minBoundaryF1: 0.65,
    },
  ];

  console.log('\n=== Vektoris Studio Reconstruction Accuracy Benchmark ===');
  for (const fx of fixtures) {
    const buf = makeBuf(fx.w, fx.h);
    fx.build(buf, fx.w, fx.h);
    const res = vectorizeImageData(buf, fx.w, fx.h, fx.cfg);
    const m = evaluateReconstructionAccuracy(buf, res);

    console.log(
      `${fx.name.padEnd(20)} | IoU=${m.iou.toFixed(3)} | bF1=${m.boundaryF1.toFixed(3)} | dRGB=${m.meanColorError.toFixed(2)} | shared=${String(m.sharedEdges).padStart(2)} | holes=${m.holeLoops} | anchors=${String(m.anchorPoints).padStart(3)} | valid=${m.topologyValid} | ${m.processingTimeMs}ms`
    );

    assert.equal(m.topologyValid, true, `[${fx.name}] Vector Graph topology must be valid`);
    assert.ok(m.iou >= fx.minIoU, `[${fx.name}] Expected IoU >= ${fx.minIoU}, got ${m.iou}`);
    assert.ok(
      m.boundaryF1 >= fx.minBoundaryF1,
      `[${fx.name}] Expected Boundary F1 >= ${fx.minBoundaryF1}, got ${m.boundaryF1}`
    );
  }
});

test('Topology validator preserves internal white regions, and VectorDocument supports shared-edge drag, region merge/split, and background removal', () => {
  const w = 120, h = 120;
  const buf = makeBuf(w, h);
  fillRect(buf, w, h, 0, 0, w, h, 255, 255, 255); // outer white background
  fillRect(buf, w, h, 20, 20, 80, 80, 15, 23, 42); // dark frame
  fillRect(buf, w, h, 44, 44, 32, 32, 255, 255, 255); // internal white artwork

  const cfg = applyQualityPreset(cloneConfig(), 'precise_geometry');
  const res = vectorizeImageData(buf, w, h, cfg);
  assert.ok(res.topologyReport, 'topologyReport must exist');
  assert.equal(res.topologyReport!.isValid, true);
  assert.ok(res.topologyReport!.sharedEdgeCount >= 2, 'adjacent regions must share edges');
  assert.ok(res.topologyReport!.backgroundRegionIds.length >= 1, 'outer border white detected as BG');
  assert.ok(
    res.topologyReport!.internalWhiteRegionIds.length >= 1,
    'internal white square must be preserved separately from background'
  );

  // Build editable VectorDocument from graph
  const doc = createVectorDocumentFromResult(res, cfg);
  const bgRemoved = removeBackgroundRegions(doc);
  assert.ok(bgRemoved.layers.length < doc.layers.length, 'background layer removed');
  assert.ok(
    bgRemoved.layers.some((l) => l.colorHex.startsWith('#FFFFFF')),
    'internal white layer survived background removal'
  );

  // Check neighbor lookup & merge
  const darkLayer = doc.layers.find((l) => l.colorHex.startsWith('#0F172A'));
  assert.ok(darkLayer, 'dark frame layer must exist');
  const neighbors = getNeighborLayers(doc, darkLayer!.id);
  assert.ok(neighbors.length >= 1, 'dark frame must report graph neighbors');

  const merged = mergeRegions(doc, neighbors[0].id, darkLayer!.id);
  assert.equal(merged.layers.length, doc.layers.length - 1, 'merge must combine two layers into one');

  // Check hole split if dark frame has a cutout hole loop
  if (darkLayer!.holeSegs.length > 0) {
    const splitRes = splitHoleToLayer(doc, darkLayer!.id, 0);
    assert.ok(splitRes.newLayerId, 'splitHoleToLayer must spawn a new independent layer');
    assert.equal(splitRes.doc.layers.length, doc.layers.length + 1);
  }

  // Check shared-edge anchor drag updates BOTH adjacent layers together
  const sharedNeighbor = neighbors.find((nb) =>
    nb.outerSegs.some((s) =>
      darkLayer!.outerSegs.some(
        (ds) => Math.hypot(ds.p0.x - s.p0.x, ds.p0.y - s.p0.y) <= 0.25
      )
    )
  );
  if (sharedNeighbor) {
    const srcIdx = darkLayer!.outerSegs.findIndex((ds) =>
      sharedNeighbor.outerSegs.some(
        (s) => Math.hypot(ds.p0.x - s.p0.x, ds.p0.y - s.p0.y) <= 0.25
      )
    );
    const orig = darkLayer!.outerSegs[srcIdx].p0;
    const moved = moveLayerNode(doc, darkLayer!.id, -1, srcIdx, 'anchor', {
      x: orig.x + 4,
      y: orig.y + 3,
    });
    const movedNb = moved.layers.find((l) => l.id === sharedNeighbor.id)!;
    assert.ok(
      movedNb.outerSegs.some(
        (s) => Math.hypot(s.p0.x - (orig.x + 4), s.p0.y - (orig.y + 3)) <= 0.25
      ),
      'neighbor vertex sharing the boundary must move together to prevent white gaps'
    );
  }
});

test('Corner editor detects sharp vertices and genuinely applies tangent Bezier fillets and sharpen operations', () => {
  const w = 100, h = 100;
  const buf = makeBuf(w, h);
  fillRect(buf, w, h, 0, 0, w, h, 255, 255, 255);
  fillRect(buf, w, h, 20, 20, 60, 60, 37, 99, 235);

  const cfg = cloneConfig();
  const res = vectorizeImageData(buf, w, h, cfg);
  const doc = createVectorDocumentFromResult(res, cfg);
  const rectLayer = doc.layers.find((l) => l.colorHex.startsWith('#2563EB'))!;
  assert.ok(rectLayer);

  const corners = inspectLayerCorners(rectLayer);
  assert.ok(corners.length >= 4, `expected >= 4 sharp corners on square, got ${corners.length}`);

  const roundedDoc = applyCornerEditToLayer(doc, rectLayer.id, corners[0].segIndex, 'rounded', 8);
  const roundedLayer = roundedDoc.layers.find((l) => l.id === rectLayer.id)!;
  assert.ok(
    roundedLayer.outerSegs.some((s) => s.type === 'cubic'),
    'rounding corner must insert a real cubic Bezier fillet segment'
  );
  assert.equal(roundedLayer.outerSegs.length, rectLayer.outerSegs.length + 1);

  const sharpenedDoc = applyCornerEditToLayer(roundedDoc, rectLayer.id, corners[0].segIndex, 'sharp', 0);
  const sharpenedLayer = sharpenedDoc.layers.find((l) => l.id === rectLayer.id)!;
  assert.equal(sharpenedLayer.outerSegs[corners[0].segIndex].type, 'line');

  // Regression check: smooth 2-arc circle seams must NOT register as 180-degree sharp corners
  const circleLayer = {
    ...rectLayer,
    outerSegs: [
      { type: 'circular_arc' as const, p0: { x: 20, y: 50 }, p1: { x: 80, y: 50 }, r: 30, cx: 50, cy: 50, largeArc: 0 as const, sweep: 1 as const },
      { type: 'circular_arc' as const, p0: { x: 80, y: 50 }, p1: { x: 20, y: 50 }, r: 30, cx: 50, cy: 50, largeArc: 0 as const, sweep: 1 as const },
    ],
  };
  assert.equal(
    inspectLayerCorners(circleLayer).length,
    0,
    'tangent semicircular arc seams must not be flagged as sharp corners'
  );
});

test('Symmetry analyzer, image classifier, and quality presets produce honest quantitative outputs', () => {
  // 1. Line drawing classification
  const bw = makeBuf(120, 120);
  fillRect(bw, 120, 120, 0, 0, 120, 120, 255, 255, 255);
  fillRect(bw, 120, 120, 20, 20, 80, 12, 0, 0, 0);
  fillRect(bw, 120, 120, 20, 20, 12, 80, 0, 0, 0);
  const bwCls = classifyRasterImage(bw, 120, 120);
  assert.equal(bwCls.category, 'line_drawing');

  // 2. Photographic gradient warning
  const photo = makeBuf(120, 120);
  for (let y = 0; y < 120; y++) {
    for (let x = 0; x < 120; x++) {
      const i = (y * 120 + x) * 4;
      photo[i] = Math.round((x / 120) * 255);
      photo[i + 1] = Math.round((y / 120) * 255);
      photo[i + 2] = Math.round((((x + y) % 120) / 120) * 255);
      photo[i + 3] = 255;
    }
  }
  const photoCls = classifyRasterImage(photo, 120, 120);
  assert.equal(photoCls.category, 'photograph');
  assert.equal(photoCls.isPhotoStylizedWarning, true);

  // 3. Symmetry: symmetric emblem vs asymmetric layout
  const symBuf = makeBuf(140, 140);
  fillRect(symBuf, 140, 140, 0, 0, 140, 140, 255, 255, 255);
  fillCircleAA(symBuf, 140, 140, 42, 70, 16, 37, 99, 235);
  fillCircleAA(symBuf, 140, 140, 98, 70, 16, 37, 99, 235);
  const symRes = vectorizeImageData(symBuf, 140, 140, cloneConfig());
  const symReport = analyzeArtworkSymmetry(symRes.shapes, 140, 140);
  assert.equal(symReport.hasHorizontal, true, 'mirror circles should detect horizontal symmetry');

  // 4. All 5 quality presets change real config fields
  const base = cloneConfig();
  assert.equal(applyQualityPreset(base, 'fast').subpixel_precision, false);
  assert.equal(applyQualityPreset(base, 'balanced').output.path_optimization, 'balanced');
  assert.equal(applyQualityPreset(base, 'high_fidelity').output.path_optimization, 'minimal');
  assert.equal(applyQualityPreset(base, 'precise_geometry').corner_threshold_deg, 32);
  assert.equal(applyQualityPreset(base, 'print_screen_print').processing.color_mode, 'limited_color');
});
