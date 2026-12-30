import assert from 'node:assert/strict';
import test from 'node:test';
import { traceCenterlineStrokes } from './centerline';
import { oklabColorDistance, rgbaToOklab } from './colorSpace';
import { generateEpsVector } from './exporters/epsExporter';
import { generatePdfVector } from './exporters/pdfExporter';
import { classifyRasterImage } from './imageClassifier';
import { DEFAULT_CONFIG, VectorizerConfig } from './types';
import { evaluateReconstructionAccuracy } from './validationMetrics';
import { vectorizeImageData } from './vectorizer';

function cloneConfig(): VectorizerConfig {
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
}

function makeBuf(w: number, h: number, r = 255, g = 255, b = 255, a = 255): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    buf[i * 4] = r;
    buf[i * 4 + 1] = g;
    buf[i * 4 + 2] = b;
    buf[i * 4 + 3] = a;
  }
  return buf;
}

function setPx(buf: Uint8ClampedArray, w: number, h: number, x: number, y: number, r: number, g: number, b: number, a = 255) {
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  const i = (y * w + x) * 4;
  buf[i] = r;
  buf[i + 1] = g;
  buf[i + 2] = b;
  buf[i + 3] = a;
}

test('Oklab perceptual color space separates distinct hues/darks accurately and runs cleanly through pipeline', () => {
  const cream = { r: 255, g: 248, b: 220, a: 255 };
  const white = { r: 255, g: 255, b: 255, a: 255 };
  const navy = { r: 15, g: 23, b: 42, a: 255 };
  const slate = { r: 30, g: 41, b: 59, a: 255 };
  const black = { r: 0, g: 0, b: 0, a: 255 };

  const okBlack = rgbaToOklab(black);
  const okWhite = rgbaToOklab(white);
  assert.ok(okBlack.L < 0.01 && okWhite.L > 0.99, 'Oklab L spans [0, 1]');

  assert.ok(oklabColorDistance(cream, white) > 4, 'Cream vs White has measurable Oklab distance');
  assert.ok(oklabColorDistance(navy, slate) > 10, 'Navy vs Slate stays distinguishable in Oklab');

  // Test shading + JPEG chroma bleed logo under Oklab quantization
  const w = 160, h = 120;
  const buf = makeBuf(w, h, 245, 247, 250);
  for (let y = 20; y < 100; y++) {
    for (let x = 25; x < 135; x++) {
      // Subtle simulated luminance drift across solid blue card
      const shade = Math.round(((x - 25) / 110) * 10);
      setPx(buf, w, h, x, y, 37 + shade, 99 + Math.round(shade * 0.6), 235 - Math.round(shade * 0.5));
    }
  }
  for (let y = 42; y < 78; y++) {
    for (let x = 58; x < 102; x++) {
      const bleed = (x + y) % 3 === 0 ? 6 : 0;
      setPx(buf, w, h, x, y, 250 - bleed, 204 - bleed, 21 + bleed);
    }
  }

  const cfgOk = cloneConfig();
  cfgOk.processing.color_space = 'oklab';
  cfgOk.processing.palette_tolerance = 26;
  const resOk = vectorizeImageData(buf, w, h, cfgOk);
  const m = evaluateReconstructionAccuracy(buf, resOk);

  assert.ok(resOk.palette.length >= 2 && resOk.palette.length <= 6, `expected clean Oklab palette, got ${resOk.palette.length}`);
  assert.ok(m.iou >= 0.95, `expected high Oklab IoU >= 0.95, got ${m.iou}`);
  assert.equal(resOk.topologyReport?.isValid, true);
});

test('PCA detects rotated ellipse and rotated rectangle primitives with accurate rotationDeg and SVG transform', () => {
  const w = 220, h = 160;
  const buf = makeBuf(w, h, 255, 255, 255);

  // Draw 28-degree rotated ellipse on left
  const ellCx = 65, ellCy = 80, ellRx = 38, ellRy = 18;
  const ellAng = (28 * Math.PI) / 180;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - ellCx;
      const dy = y - ellCy;
      const u = dx * Math.cos(-ellAng) - dy * Math.sin(-ellAng);
      const v = dx * Math.sin(-ellAng) + dy * Math.cos(-ellAng);
      if ((u * u) / (ellRx * ellRx) + (v * v) / (ellRy * ellRy) <= 1) {
        setPx(buf, w, h, x, y, 37, 99, 235);
      }
    }
  }

  // Draw 22-degree rotated rectangle on right
  const recCx = 160, recCy = 80, recHw = 30, recHh = 16;
  const recAng = (22 * Math.PI) / 180;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - recCx;
      const dy = y - recCy;
      const u = dx * Math.cos(-recAng) - dy * Math.sin(-recAng);
      const v = dx * Math.sin(-recAng) + dy * Math.cos(-recAng);
      if (Math.abs(u) <= recHw && Math.abs(v) <= recHh) {
        setPx(buf, w, h, x, y, 13, 148, 136);
      }
    }
  }

  const cfg = cloneConfig();
  const res = vectorizeImageData(buf, w, h, cfg);
  const rotatedEllipse = res.shapes.find((s) => s.colorHex.startsWith('#2563EB'))?.parameterized;
  const rotatedRect = res.shapes.find((s) => s.colorHex.startsWith('#0D9488'))?.parameterized;

  assert.ok(rotatedEllipse && rotatedEllipse.kind === 'ellipse', 'should detect rotated ellipse');
  assert.ok(Math.abs(rotatedEllipse!.rotationDeg) > 15, `expected tilted ellipse rotationDeg, got ${rotatedEllipse!.rotationDeg}`);

  assert.ok(rotatedRect && rotatedRect.kind === 'rounded_rect', 'should detect rotated rectangle');
  assert.ok(Math.abs(rotatedRect!.rotationDeg) > 12, `expected tilted rect rotationDeg, got ${rotatedRect!.rotationDeg}`);

  assert.ok(res.svg.includes('transform="rotate('), 'SVG output must include rotate transform for tilted primitives');

  // PDF & EPS exports must emit rotated vertices (not unrotated horizontal top/bottom edges)
  const pdfStr = new TextDecoder().decode(generatePdfVector(res, cfg));
  const epsStr = generateEpsVector(res, cfg);
  const unrotatedTopY = (h - (rotatedRect!.cy - rotatedRect!.height! * 0.5)).toFixed(1);
  assert.ok(
    !pdfStr.includes(` ${unrotatedTopY} l`),
    'PDF rotated rounded_rect must not emit unrotated horizontal top edge'
  );
  assert.ok(
    !epsStr.includes(` ${unrotatedTopY} l`),
    'EPS rotated rounded_rect must not emit unrotated horizontal top edge'
  );
  const rad = (rotatedRect!.rotationDeg * Math.PI) / 180;
  const hw = rotatedRect!.width! * 0.5;
  const hh = rotatedRect!.height! * 0.5;
  const rotCornerX = rotatedRect!.cx + (-hw) * Math.cos(rad) - (-hh) * Math.sin(rad);
  const rotCornerY = h - (rotatedRect!.cy + (-hw) * Math.sin(rad) + (-hh) * Math.cos(rad));
  const hasApproxVertex = (text: string, tx: number, ty: number) =>
    Array.from(text.matchAll(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+[ml]/g)).some(
      (m) => Math.hypot(Number(m[1]) - tx, Number(m[2]) - ty) < 1.5
    );
  assert.ok(
    hasApproxVertex(pdfStr, rotCornerX, rotCornerY),
    'PDF output must include rotated corner vertex for tilted rounded_rect'
  );
  assert.ok(
    hasApproxVertex(epsStr, rotCornerX, rotCornerY),
    'EPS output must include rotated corner vertex for tilted rounded_rect'
  );
});

test('Optional symmetry_snap centers near-symmetric primitive onto mirror axis without distorting asymmetric art', () => {
  const w = 160, h = 160;
  const buf = makeBuf(w, h, 255, 255, 255);
  // Center circle shifted slightly by 1.5px off axisX=80, flanked by symmetric circles
  const drawDisk = (cx: number, cy: number, r: number, cr: number, cg: number, cb: number) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (Math.hypot(x - cx, y - cy) <= r) setPx(buf, w, h, x, y, cr, cg, cb);
      }
    }
  };
  drawDisk(81.5, 80, 18, 245, 158, 11);
  drawDisk(35, 80, 14, 15, 23, 42);
  drawDisk(125, 80, 14, 15, 23, 42);

  const cfgOff = cloneConfig();
  cfgOff.processing.symmetry_snap = false;
  const resOff = vectorizeImageData(buf, w, h, cfgOff);
  const centerOff = resOff.shapes.find((s) => s.colorHex.startsWith('#F59E0B'))?.parameterized;
  assert.ok(centerOff, 'center circle detected');

  const cfgOn = cloneConfig();
  cfgOn.processing.symmetry_snap = true;
  const resOn = vectorizeImageData(buf, w, h, cfgOn);
  const centerOn = resOn.shapes.find((s) => s.colorHex.startsWith('#F59E0B'))?.parameterized;
  assert.ok(centerOn, 'center circle detected with snap');
  assert.equal(centerOn!.cx, 80, 'symmetry_snap should align near-centered shape exactly onto mirror axis X=80');
});

test('Centerline tracing reduces hand-drawn ink strokes into single open medial-axis paths across SVG, DXF, PDF, and EPS', () => {
  const w = 160, h = 120;
  const buf = makeBuf(w, h, 255, 255, 255);
  // Thick 6px black ink cross + diagonal signature curve
  for (let x = 25; x <= 135; x++) {
    for (let t = -3; t <= 3; t++) {
      setPx(buf, w, h, x, Math.round(60 + Math.sin((x - 25) / 18) * 18) + t, 15, 23, 42);
    }
  }
  for (let y = 20; y <= 100; y++) {
    for (let t = -2; t <= 2; t++) {
      setPx(buf, w, h, 80 + t, y, 15, 23, 42);
    }
  }

  const direct = traceCenterlineStrokes(buf, w, h);
  assert.ok(direct.strokes.length >= 2, `expected >= 2 skeleton branches, got ${direct.strokes.length}`);
  assert.ok(direct.medianStrokeWidth >= 3 && direct.medianStrokeWidth <= 10, `expected reasonable stroke width, got ${direct.medianStrokeWidth}`);
  assert.ok(direct.svg.includes('data-mode="centerline"'));
  assert.ok(direct.svg.includes('fill="none"'));
  assert.ok(direct.dxf.includes('CENTERLINE'));

  const cfg = cloneConfig();
  cfg.output.draw_style = 'centerline';
  const res = vectorizeImageData(buf, w, h, cfg);
  assert.ok((res.centerlineStrokes?.length ?? 0) >= 2);
  assert.ok((res.stats.centerlineStrokeCount ?? 0) >= 2);
  assert.ok(res.svg.includes('id="centerline-strokes"'));

  const pdf = new TextDecoder().decode(generatePdfVector(res, cfg));
  assert.ok(pdf.includes('%PDF-1.4') && pdf.includes('\nS\n'), 'PDF centerline export emits stroke operators');
  const eps = generateEpsVector(res, cfg);
  assert.ok(eps.includes('%!PS-Adobe-3.0') && eps.includes('\nS\n'), 'EPS centerline export emits stroke operators');
});

test('Real-world degradation benchmark logs metrics on noisy/WA-compressed & rotated graphics', () => {
  const w = 180, h = 110;
  // Deterministic pseudo-random noise helper
  let seed = 42;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };

  // 1. Simulated WA-compressed badge with JPEG-like ringing noise
  const waBuf = makeBuf(w, h, 12, 14, 18);
  for (let y = 24; y < 86; y++) {
    for (let x = 22; x < 158; x++) {
      const inBorder = x < 29 || x > 150 || y < 31 || y > 78;
      if (inBorder) {
        const j = Math.round((rand() - 0.5) * 14);
        setPx(waBuf, w, h, x, y, 250 + j, 204 + j, 21 + Math.abs(j));
      }
    }
  }
  // Yellow block glyph bars simulating curved/bold print text
  for (const bx of [46, 74, 102, 128]) {
    for (let y = 42; y < 68; y++) {
      for (let x = bx; x < bx + 14; x++) {
        const j = Math.round((rand() - 0.5) * 12);
        setPx(waBuf, w, h, x, y, 250 + j, 204 + j, 22 + Math.abs(j));
      }
    }
  }

  const cfgWa = cloneConfig();
  cfgWa.processing.color_space = 'oklab';
  cfgWa.processing.restoration_mode = 'light';
  cfgWa.processing.palette_tolerance = 28;
  const waRes = vectorizeImageData(waBuf, w, h, cfgWa);
  const waMetrics = evaluateReconstructionAccuracy(waBuf, waRes);

  console.log('\n=== Real-World Degradation Benchmark (Oklab + Restoration) ===');
  console.log(
    `wa_noisy_badge       | IoU=${waMetrics.iou.toFixed(3)} | bF1=${waMetrics.boundaryF1.toFixed(3)} | dRGB=${waMetrics.meanColorError.toFixed(2)} | colors=${waRes.palette.length} | valid=${waMetrics.topologyValid} | ${waMetrics.processingTimeMs}ms`
  );
  assert.ok(waMetrics.iou >= 0.92, `Expected WA-compressed noisy badge IoU >= 0.92, got ${waMetrics.iou}`);
  assert.ok(waRes.palette.length <= 6, `Expected Oklab + light restoration to collapse noise into <= 6 colors, got ${waRes.palette.length}`);
});

test('rounded rectangle corner radius uses trueArea (no over-rounding from chordal polygon area loss)', () => {
  const w = 220;
  const h = 160;
  const buf = makeBuf(w, h, 248, 250, 252);
  const bx0 = 30;
  const by0 = 26;
  const bx1 = w - 30;
  const by1 = h - 26;
  const r = 18;
  for (let y = by0 - 1; y <= by1 + 1; y++) {
    for (let x = bx0 - 1; x <= bx1 + 1; x++) {
      let cov = 0;
      for (let sy = 0; sy < 4; sy++) {
        const py = y + (sy + 0.5) * 0.25;
        for (let sx = 0; sx < 4; sx++) {
          const px = x + (sx + 0.5) * 0.25;
          const dx = Math.max(bx0 + r - px, 0, px - (bx1 - r));
          const dy = Math.max(by0 + r - py, 0, py - (by1 - r));
          if (dx * dx + dy * dy <= r * r) cov++;
        }
      }
      if (cov > 0) {
        const t = cov / 16;
        setPx(
          buf,
          w,
          h,
          x,
          y,
          Math.round(248 * (1 - t) + 22 * t),
          Math.round(250 * (1 - t) + 42 * t),
          Math.round(252 * (1 - t) + 78 * t)
        );
      }
    }
  }
  const cfg = cloneConfig();
  const res = vectorizeImageData(buf, w, h, cfg);
  const rxMatch = res.svg.match(/<rect[^>]*\brx="([0-9.]+)"/);
  assert.ok(rxMatch, `Expected fitted rounded <rect rx="..."> in SVG, got: ${res.svg.slice(0, 400)}`);
  const fittedRx = parseFloat(rxMatch[1]);
  assert.ok(
    Math.abs(fittedRx - r) <= 1.5,
    `Expected rounded rect radius near ${r}, got ${fittedRx}`
  );
});

test('low-quality JPG logo collapses noise-split shades and mosquito specks under strong restoration + bounded max_colors', () => {
  const w = 240;
  const h = 180;
  const clean = makeBuf(w, h, 248, 250, 252);
  const bx0 = 30, by0 = 30, bx1 = w - 30, by1 = h - 30, rad = 18;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = Math.max(bx0 + rad - x, 0, x - (bx1 - rad));
      const dy = Math.max(by0 + rad - y, 0, y - (by1 - rad));
      if (dx * dx + dy * dy <= rad * rad) setPx(clean, w, h, x, y, 22, 42, 78);
      if (Math.hypot(x - w * 0.36, y - h * 0.5) <= 34) setPx(clean, w, h, x, y, 220, 38, 38);
      if (Math.abs(x - w * 0.67) + Math.abs(y - h * 0.5) <= 32) setPx(clean, w, h, x, y, 245, 180, 24);
      if (x >= w * 0.25 && x <= w * 0.75 && y >= h * 0.72 && y <= h * 0.78) setPx(clean, w, h, x, y, 255, 255, 255);
    }
  }

  // Deterministic 4:2:0 chroma bleed + 8x8 DCT block shift + mosquito edge ringing
  const jpg = new Uint8ClampedArray(clean);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff - 0.5;
  };
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      let sr = 0, sg = 0, sb = 0, cnt = 0;
      for (let dy = 0; dy < 2 && y + dy < h; dy++) {
        for (let dx = 0; dx < 2 && x + dx < w; dx++) {
          const i = ((y + dy) * w + (x + dx)) * 4;
          sr += clean[i]; sg += clean[i + 1]; sb += clean[i + 2]; cnt++;
        }
      }
      sr /= cnt; sg /= cnt; sb /= cnt;
      for (let dy = 0; dy < 2 && y + dy < h; dy++) {
        for (let dx = 0; dx < 2 && x + dx < w; dx++) {
          const i = ((y + dy) * w + (x + dx)) * 4;
          const lum = 0.299 * clean[i] + 0.587 * clean[i + 1] + 0.114 * clean[i + 2];
          const alum = 0.299 * sr + 0.587 * sg + 0.114 * sb;
          jpg[i] = Math.max(0, Math.min(255, Math.round(sr + (lum - alum))));
          jpg[i + 1] = Math.max(0, Math.min(255, Math.round(sg + (lum - alum))));
          jpg[i + 2] = Math.max(0, Math.min(255, Math.round(sb + (lum - alum))));
        }
      }
    }
  }
  for (let by = 0; by < h; by += 8) {
    for (let bx = 0; bx < w; bx += 8) {
      let minL = 255, maxL = 0;
      for (let dy = 0; dy < 8 && by + dy < h; dy++) {
        for (let dx = 0; dx < 8 && bx + dx < w; dx++) {
          const i = ((by + dy) * w + (bx + dx)) * 4;
          const l = 0.299 * jpg[i] + 0.587 * jpg[i + 1] + 0.114 * jpg[i + 2];
          if (l < minL) minL = l;
          if (l > maxL) maxL = l;
        }
      }
      const isEdgeBlock = maxL - minL > 50;
      const blockShift = Math.round(rand() * 14);
      for (let dy = 0; dy < 8 && by + dy < h; dy++) {
        for (let dx = 0; dx < 8 && bx + dx < w; dx++) {
          const i = ((by + dy) * w + (bx + dx)) * 4;
          const ring = isEdgeBlock
            ? Math.round(Math.sin(dx * 2.1 + dy * 1.4) * 28 + rand() * 52)
            : Math.round(rand() * 12);
          jpg[i] = Math.max(0, Math.min(255, jpg[i] + blockShift + ring + (isEdgeBlock && rand() > 0.3 ? 42 : 0)));
          jpg[i + 1] = Math.max(0, Math.min(255, jpg[i + 1] + blockShift - ring));
          jpg[i + 2] = Math.max(0, Math.min(255, jpg[i + 2] + blockShift + Math.round(ring * 0.85)));
        }
      }
    }
  }

  const cfg = cloneConfig();
  cfg.processing.restoration_mode = 'strong';
  cfg.processing.color_space = 'oklab';
  cfg.processing.max_colors = 6;
  cfg.processing.shapes.min_area_px = 5;
  const res = vectorizeImageData(jpg, w, h, cfg);
  assert.ok(res.palette.length <= 4, `Expected <= 4 clean colors after centroid dedupe, got ${res.palette.length} (${res.palette.map((p) => p.displayHex).join(', ')})`);
  assert.ok(res.stats.outputShapes <= 12, `Expected <= 12 shapes on restored JPG logo, got ${res.stats.outputShapes}`);
  assert.ok(res.svg.length < 16000, `Expected compact SVG < 16KB on restored JPG logo, got ${res.svg.length} bytes`);
});

test('JPEG dark-overshoot crust collapses to 2 colors, flat B&W classifies as line_drawing, and centerline prunes 2px spurs', () => {
  const w = 160, h = 120;
  const buf = makeBuf(w, h, 255, 255, 254);

  // Dark ink block (#111211) surrounded by 1px JPEG dark-overshoot crust (#030403)
  for (let y = 24; y < 96; y++) {
    for (let x = 28; x < 132; x++) {
      const isCrust = y === 24 || y === 95 || x === 28 || x === 131;
      if (isCrust) {
        setPx(buf, w, h, x, y, 3, 4, 3);
      } else {
        setPx(buf, w, h, x, y, 17, 18, 17);
      }
    }
  }
  // White cutout inside to simulate stencil letter counter
  for (let y = 44; y < 76; y++) {
    for (let x = 56; x < 104; x++) {
      setPx(buf, w, h, x, y, 255, 255, 254);
    }
  }

  const cls = classifyRasterImage(buf, w, h);
  assert.equal(cls.category, 'line_drawing', `Expected line_drawing, got ${cls.category}`);

  const cfg = cloneConfig();
  const res = vectorizeImageData(buf, w, h, cfg);
  assert.equal(res.palette.length, 2, `Expected 2 colors after absorbing dark overshoot crust, got ${res.palette.length}`);
  assert.ok(res.shapes.length <= 4, `Expected <= 4 shapes, got ${res.shapes.length}`);

  // Thick horizontal line with a short 2px pixel bump should not spawn extra spur branches
  const clBuf = makeBuf(120, 80, 255, 255, 255);
  for (let x = 16; x <= 104; x++) {
    for (let y = 37; y <= 43; y++) {
      setPx(clBuf, 120, 80, x, y, 15, 23, 42);
    }
  }
  for (let y = 34; y <= 36; y++) {
    for (let x = 58; x <= 60; x++) {
      setPx(clBuf, 120, 80, x, y, 15, 23, 42);
    }
  }
  const cl = traceCenterlineStrokes(clBuf, 120, 80);
  assert.ok(cl.strokes.length >= 1 && cl.strokes.length <= 2, `Expected 1-2 horizontal segments with spur pruned, got ${cl.strokes.length}`);
  for (const s of cl.strokes) {
    const p0 = s.points[0];
    const pN = s.points[s.points.length - 1];
    assert.ok(Math.hypot(pN.x - p0.x, pN.y - p0.y) >= 35, 'No short spur stroke should remain');
    assert.ok(Math.abs(p0.y - 40.5) <= 2 && Math.abs(pN.y - 40.5) <= 2, 'Remaining segments must lie on horizontal axis');
  }
});

