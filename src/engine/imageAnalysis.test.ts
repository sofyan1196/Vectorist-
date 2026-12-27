import assert from 'node:assert/strict';
import test from 'node:test';
import { analyzeImage, ImageAnalysisResult } from './imageAnalysis';

function createRgba(
  width: number,
  height: number,
  r = 255,
  g = 255,
  b = 255,
  a = 255
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = r;
    buf[i + 1] = g;
    buf[i + 2] = b;
    buf[i + 3] = a;
  }
  return buf;
}

function setPx(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a = 255
): void {
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  const i = (y * width + x) * 4;
  buf[i] = r;
  buf[i + 1] = g;
  buf[i + 2] = b;
  buf[i + 3] = a;
}

function fillRect(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  r: number,
  g: number,
  b: number,
  a = 255
): void {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      setPx(buf, width, height, x, y, r, g, b, a);
    }
  }
}

function fillCircle(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  cx: number,
  cy: number,
  radius: number,
  r: number,
  g: number,
  b: number,
  a = 255
): void {
  const r2 = radius * radius;
  for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) {
    for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) {
        setPx(buf, width, height, x, y, r, g, b, a);
      }
    }
  }
}

function drawLine(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  g: number,
  b: number,
  a = 255
): void {
  let ix0 = x0;
  let iy0 = y0;
  const dx = Math.abs(x1 - ix0);
  const dy = Math.abs(y1 - iy0);
  const sx = ix0 < x1 ? 1 : -1;
  const sy = iy0 < y1 ? 1 : -1;
  let err = dx - dy;
  while (true) {
    setPx(buf, width, height, ix0, iy0, r, g, b, a);
    if (ix0 === x1 && iy0 === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) {
      err -= dy;
      ix0 += sx;
    }
    if (e2 < dx) {
      err += dx;
      iy0 += sy;
    }
  }
}

function rgbaToRgb(rgba: Uint8ClampedArray): Uint8Array {
  const pixels = rgba.length / 4;
  const rgb = new Uint8Array(pixels * 3);
  for (let i = 0; i < pixels; i++) {
    rgb[i * 3] = rgba[i * 4];
    rgb[i * 3 + 1] = rgba[i * 4 + 1];
    rgb[i * 3 + 2] = rgba[i * 4 + 2];
  }
  return rgb;
}

/** Deterministic pseudo-random generator (Mulberry32) for reproducible tests. */
function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function drawGlyphBlock(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
  gw: number,
  gh: number,
  stroke: number,
  variant: number
): void {
  // Stylized crisp block glyphs (E/H/O/A-like) so components & crossings mimic real text lines.
  const t = Math.max(1, stroke);
  if (variant % 4 === 0) {
    // O-like hollow rectangle
    fillRect(buf, width, height, x, y, gw, t, 20, 20, 20);
    fillRect(buf, width, height, x, y + gh - t, gw, t, 20, 20, 20);
    fillRect(buf, width, height, x, y, t, gh, 20, 20, 20);
    fillRect(buf, width, height, x + gw - t, y, t, gh, 20, 20, 20);
  } else if (variant % 4 === 1) {
    // H-like
    fillRect(buf, width, height, x, y, t, gh, 20, 20, 20);
    fillRect(buf, width, height, x + gw - t, y, t, gh, 20, 20, 20);
    fillRect(buf, width, height, x, y + Math.floor(gh / 2) - Math.floor(t / 2), gw, t, 20, 20, 20);
  } else if (variant % 4 === 2) {
    // E-like
    fillRect(buf, width, height, x, y, t, gh, 20, 20, 20);
    fillRect(buf, width, height, x, y, gw, t, 20, 20, 20);
    fillRect(buf, width, height, x, y + Math.floor(gh / 2) - Math.floor(t / 2), Math.floor(gw * 0.8), t, 20, 20, 20);
    fillRect(buf, width, height, x, y + gh - t, gw, t, 20, 20, 20);
  } else {
    // T-like / I-like + bar
    fillRect(buf, width, height, x, y, gw, t, 20, 20, 20);
    fillRect(buf, width, height, x + Math.floor(gw / 2) - Math.floor(t / 2), y, t, gh, 20, 20, 20);
    fillRect(buf, width, height, x + Math.floor(gw * 0.15), y + gh - t, Math.floor(gw * 0.7), t, 20, 20, 20);
  }
}

function assertValidConfidence(res: ImageAnalysisResult): void {
  assert.ok(Number.isFinite(res.confidence), 'confidence must be finite');
  assert.ok(res.confidence >= 0 && res.confidence <= 1, `confidence out of range: ${res.confidence}`);
  for (const alt of res.alternativeProfiles) {
    assert.ok(alt.confidence >= 0 && alt.confidence <= 1, `alt confidence out of range: ${alt.confidence}`);
  }
  assert.ok(res.reasons.length > 0, 'reasons should never be empty');
}

function assertNonMutating(buf: Uint8ClampedArray, w: number, h: number): ImageAnalysisResult {
  const snapshot = new Uint8ClampedArray(buf);
  const res = analyzeImage(buf, w, h);
  assert.deepEqual(buf, snapshot, 'analyzeImage must never mutate input buffer');
  assertValidConfidence(res);
  return res;
}

function makeCleanLogo(w = 240, h = 240): Uint8ClampedArray {
  const buf = createRgba(w, h, 255, 255, 255, 255);
  fillCircle(buf, w, h, w / 2, h / 2, 74, 20, 60, 140, 255);
  fillRect(buf, w, h, w / 2 - 28, h / 2 - 28, 56, 56, 220, 50, 50, 255);
  return buf;
}

function makeJpegRingingLogo(w = 240, h = 240): Uint8ClampedArray {
  const buf = makeCleanLogo(w, h);
  // Inject 8x8 blockiness across background.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const bx = Math.floor(x / 8);
      const by = Math.floor(y / 8);
      const i = (y * w + x) * 4;
      if (buf[i] > 235 && buf[i + 1] > 235 && buf[i + 2] > 235) {
        const blockShift = ((bx * 3 + by * 5) % 4) * 3;
        buf[i] = Math.max(0, 255 - blockShift);
        buf[i + 1] = Math.max(0, 255 - blockShift);
        buf[i + 2] = Math.max(0, 252 - blockShift);
      }
    }
  }
  // Inject damped ringing & chroma halos in the 2..6 px band near strong edges.
  const copy = new Uint8ClampedArray(buf);
  for (let y = 6; y < h - 6; y++) {
    for (let x = 6; x < w - 6; x++) {
      const idx = (y * w + x) * 4;
      const isBg = copy[idx] > 230 && copy[idx + 1] > 230 && copy[idx + 2] > 230;
      if (!isBg) continue;
      let minEdgeDist = 99;
      for (let d = 1; d <= 6; d++) {
        const nIdx = [
          (y * w + (x + d)) * 4,
          (y * w + (x - d)) * 4,
          ((y + d) * w + x) * 4,
          ((y - d) * w + x) * 4,
        ];
        for (const ni of nIdx) {
          if (copy[ni] < 200 || copy[ni + 1] < 200 || copy[ni + 2] < 200) {
            minEdgeDist = Math.min(minEdgeDist, d);
          }
        }
      }
      if (minEdgeDist >= 2 && minEdgeDist <= 6) {
        const wave = ((x + y) % 2 === 0 ? -1 : 1) * (18 - minEdgeDist * 2);
        buf[idx] = Math.max(0, Math.min(255, 246 + wave));
        buf[idx + 1] = Math.max(0, Math.min(255, 250 - Math.floor(wave * 0.5)));
        buf[idx + 2] = Math.max(0, Math.min(255, 236 - wave));
      }
    }
  }
  return buf;
}

test('1. clean solid-color logo classifies as CLEAN_LOGO', () => {
  const buf = makeCleanLogo(240, 240);
  const res = assertNonMutating(buf, 240, 240);
  assert.equal(res.isValid, true);
  assert.equal(res.classification, 'CLEAN_LOGO');
  assert.equal(res.dimensions.width, 240);
  assert.equal(res.dimensions.height, 240);
  assert.equal(res.dimensions.pixelCount, 57600);
  assert.equal(res.colorStatistics.estimatedColorCount, 3);
  assert.ok(res.noiseStatistics.estimatedNoiseLevel < 0.1);
  assert.ok(res.compressionStatistics.jpegArtifactLikelihood < 0.15);
  assert.ok(res.structureStatistics.logoLikelihood > 0.6);
});

test('2. JPEG-like ringing and 8x8 blockiness classifies as JPEG_LOGO', () => {
  const buf = makeJpegRingingLogo(240, 240);
  const res = assertNonMutating(buf, 240, 240);
  assert.equal(res.isValid, true);
  assert.ok(res.compressionStatistics.blockiness8x8 > 0.15, `blockiness=${res.compressionStatistics.blockiness8x8}`);
  assert.ok(res.compressionStatistics.edgeRingingRatio > 0.15, `ringing=${res.compressionStatistics.edgeRingingRatio}`);
  assert.ok(res.compressionStatistics.chromaRingingRatio > 0.1, `chromaRinging=${res.compressionStatistics.chromaRingingRatio}`);
  assert.ok(res.compressionStatistics.jpegArtifactLikelihood > 0.35, `jpeg=${res.compressionStatistics.jpegArtifactLikelihood}`);
  assert.equal(res.classification, 'JPEG_LOGO');
});

test('3. small typography classifies as SMALL_TEXT', () => {
  const w = 320;
  const h = 100;
  const buf = createRgba(w, h, 255, 255, 255, 255);
  for (let i = 0; i < 12; i++) {
    drawGlyphBlock(buf, w, h, 14 + i * 24, 38, 16, 22, 2, i);
  }
  const res = assertNonMutating(buf, w, h);
  assert.equal(res.isValid, true);
  assert.equal(res.classification, 'SMALL_TEXT');
  assert.ok(res.structureStatistics.typographyLikelihood > 0.55);
  assert.ok(res.structureStatistics.medianComponentHeightPx <= 32);
  assert.ok(res.structureStatistics.horizontalRunDensity > 0.4);
});

test('4. large typography classifies as LARGE_TYPOGRAPHY', () => {
  const w = 480;
  const h = 180;
  const buf = createRgba(w, h, 255, 255, 255, 255);
  for (let i = 0; i < 6; i++) {
    drawGlyphBlock(buf, w, h, 20 + i * 74, 42, 54, 96, 12, i);
  }
  const res = assertNonMutating(buf, w, h);
  assert.equal(res.isValid, true);
  assert.equal(res.classification, 'LARGE_TYPOGRAPHY');
  assert.ok(res.structureStatistics.typographyLikelihood > 0.55);
  assert.ok(res.structureStatistics.medianComponentHeightPx >= 65);
  assert.ok(res.structureStatistics.horizontalRunDensity > 0.4);
});

test('5. thin diagonal lines classify as THIN_LINE_ART', () => {
  const w = 220;
  const h = 220;
  const buf = createRgba(w, h, 255, 255, 255, 255);
  for (let offset = -120; offset <= 120; offset += 24) {
    drawLine(buf, w, h, 0, Math.max(0, 110 + offset), Math.min(w - 1, 219), Math.max(0, Math.min(h - 1, offset + 219)), 15, 15, 15);
    drawLine(buf, w, h, 0, Math.min(h - 1, Math.max(0, 110 - offset)), Math.min(w - 1, 219), Math.max(0, Math.min(h - 1, 0 - offset + 10)), 15, 15, 15);
  }
  const res = assertNonMutating(buf, w, h);
  assert.equal(res.isValid, true);
  assert.ok(res.structureStatistics.thinLineDensity > 0.02, `thinLineDensity=${res.structureStatistics.thinLineDensity}`);
  assert.ok(res.structureStatistics.strokeToFillRatio > 0.5, `strokeToFill=${res.structureStatistics.strokeToFillRatio}`);
  assert.equal(res.classification, 'THIN_LINE_ART');
});

test('6. solid-color illustration classifies as SOLID_ILLUSTRATION', () => {
  const w = 240;
  const h = 200;
  const buf = createRgba(w, h, 180, 225, 250, 255); // sky
  fillRect(buf, w, h, 0, 130, w, 70, 80, 175, 75, 255); // grass
  fillCircle(buf, w, h, 46, 46, 26, 250, 200, 40, 255); // sun
  fillRect(buf, w, h, 85, 86, 72, 60, 235, 145, 70, 255); // house
  fillRect(buf, w, h, 78, 62, 86, 24, 185, 50, 45, 255); // roof
  fillRect(buf, w, h, 112, 112, 20, 34, 100, 60, 30, 255); // door
  fillCircle(buf, w, h, 195, 106, 28, 30, 125, 55, 255); // tree crown
  fillRect(buf, w, h, 189, 128, 12, 28, 120, 75, 40, 255); // trunk
  fillCircle(buf, w, h, 145, 36, 18, 255, 255, 255, 255); // cloud

  const res = assertNonMutating(buf, w, h);
  assert.equal(res.isValid, true);
  assert.ok(res.colorStatistics.estimatedColorCount >= 7);
  assert.ok(res.structureStatistics.illustrationLikelihood > 0.5);
  assert.equal(res.classification, 'SOLID_ILLUSTRATION');
});

test('7. detailed multi-color illustration classifies as DETAILED_ILLUSTRATION', () => {
  const w = 220;
  const h = 220;
  const buf = createRgba(w, h, 0, 0, 0, 255);
  // Multi-region saturated mosaic with smooth internal gradients and varied hues.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cellX = Math.floor(x / 22);
      const cellY = Math.floor(y / 22);
      const lx = (x % 22) / 21;
      const ly = (y % 22) / 21;
      const r = Math.min(255, Math.round(((cellX * 53 + cellY * 29) % 220) * 0.75 + lx * 75));
      const g = Math.min(255, Math.round(((cellX * 19 + cellY * 67) % 220) * 0.75 + ly * 75));
      const b = Math.min(255, Math.round(((cellX * 37 + cellY * 97) % 220) * 0.75 + (1 - lx) * 60));
      setPx(buf, w, h, x, y, r, g, b, 255);
    }
  }

  const res = assertNonMutating(buf, w, h);
  assert.equal(res.isValid, true);
  assert.ok(res.colorStatistics.estimatedColorCount >= 14);
  assert.ok(res.structureStatistics.detailedIllustrationLikelihood > 0.55);
  assert.equal(res.classification, 'DETAILED_ILLUSTRATION');
});

test('8. transparent PNG detects alpha channel and classifies as TRANSPARENT_ARTWORK', () => {
  const w = 200;
  const h = 200;
  const buf = createRgba(w, h, 0, 0, 0, 0);
  fillCircle(buf, w, h, 100, 100, 58, 220, 45, 95, 255);
  // Add soft semi-transparent rim simulating PNG/DTF anti-aliased alpha fringe.
  for (let y = 36; y <= 164; y++) {
    for (let x = 36; x <= 164; x++) {
      const dist = Math.hypot(x - 100, y - 100);
      if (dist > 58 && dist <= 63) {
        const a = Math.round((1 - (dist - 58) / 5) * 200);
        setPx(buf, w, h, x, y, 220, 45, 95, a);
      }
    }
  }
  const res = assertNonMutating(buf, w, h);
  assert.equal(res.isValid, true);
  assert.equal(res.alphaStatistics.hasAlphaChannel, true);
  assert.equal(res.alphaStatistics.hasTransparency, true);
  assert.equal(res.alphaStatistics.hasSemiTransparency, true);
  assert.ok(res.alphaStatistics.transparencyRatio > 0.5);
  assert.ok(res.alphaStatistics.semiTransparentRatio > 0.01);
  assert.equal(res.classification, 'TRANSPARENT_ARTWORK');
});

test('9. fully opaque PNG reports zero transparency', () => {
  const buf = makeCleanLogo(180, 180);
  const res = assertNonMutating(buf, 180, 180);
  assert.equal(res.alphaStatistics.hasAlphaChannel, true);
  assert.equal(res.alphaStatistics.hasTransparency, false);
  assert.equal(res.alphaStatistics.hasSemiTransparency, false);
  assert.equal(res.alphaStatistics.transparencyRatio, 0);
  assert.equal(res.alphaStatistics.opaqueRatio, 1);
  assert.equal(res.alphaStatistics.transparentPixelEstimate, 0);
  assert.equal(res.alphaStatistics.opaquePixelEstimate, 180 * 180);
});

test('10. low-resolution image flags isLowResolution accurately', () => {
  const buf = makeCleanLogo(96, 64);
  const res = assertNonMutating(buf, 96, 64);
  assert.equal(res.isValid, true);
  assert.equal(res.dimensions.isLowResolution, true);
  assert.equal(res.dimensions.width, 96);
  assert.equal(res.dimensions.height, 64);
  assert.equal(res.dimensions.pixelCount, 96 * 64);
  assert.equal(res.dimensions.aspectRatio, 1.5);
});

test('11. high-noise image detects noise and falls back to UNKNOWN', () => {
  const w = 160;
  const h = 160;
  const rng = mulberry32(42);
  const buf = createRgba(w, h, 128, 128, 128, 255);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = Math.floor(rng() * 256);
    buf[i + 1] = Math.floor(rng() * 256);
    buf[i + 2] = Math.floor(rng() * 256);
    buf[i + 3] = 255;
  }
  const res = assertNonMutating(buf, w, h);
  assert.equal(res.isValid, true);
  assert.equal(res.noiseStatistics.isNoisy, true);
  assert.ok(res.noiseStatistics.estimatedNoiseLevel > 0.55);
  assert.equal(res.classification, 'UNKNOWN');
});

test('12. invalid and empty inputs never crash and return UNKNOWN', () => {
  const cases: Array<() => ImageAnalysisResult> = [
    () => analyzeImage(new Uint8ClampedArray(0), 0, 0),
    () => analyzeImage(new Uint8ClampedArray(0), 100, 100),
    () => analyzeImage(null, 100, 100),
    () => analyzeImage(undefined, 100, 100),
    () => analyzeImage(new Uint8ClampedArray(40), -5, 2),
    () => analyzeImage(new Uint8ClampedArray(40), Number.NaN, 10),
    () => analyzeImage(new Uint8ClampedArray(40), 3.5, 4),
    () => analyzeImage(new Uint8ClampedArray(15), 10, 10),
  ];

  for (const run of cases) {
    const res = run();
    assert.equal(res.isValid, false);
    assert.equal(res.classification, 'UNKNOWN');
    assert.equal(res.confidence, 0);
    assert.equal(res.alternativeProfiles.length, 0);
    assert.ok(res.reasons.length > 0);
  }
});

test('13. RGB 3-channel input is analyzed accurately without alpha channel', () => {
  const rgba = makeCleanLogo(180, 180);
  const rgb = rgbaToRgb(rgba);
  const snapshot = new Uint8Array(rgb);

  const res = analyzeImage(rgb, 180, 180, { channels: 3 });
  assert.deepEqual(rgb, snapshot, 'RGB buffer must not be mutated');
  assert.equal(res.isValid, true);
  assert.equal(res.dimensions.channels, 3);
  assert.equal(res.alphaStatistics.hasAlphaChannel, false);
  assert.equal(res.alphaStatistics.transparencyRatio, 0);
  assert.equal(res.alphaStatistics.opaqueRatio, 1);
  assert.equal(res.classification, 'CLEAN_LOGO');
  assertValidConfidence(res);
});

test('14. RGBA 4-channel input matches RGB equivalent metrics closely', () => {
  const rgba = makeCleanLogo(180, 180);
  const rgb = rgbaToRgb(rgba);
  const resRgba = assertNonMutating(rgba, 180, 180);
  const resRgb = analyzeImage(rgb, 180, 180);

  assert.equal(resRgba.dimensions.channels, 4);
  assert.equal(resRgb.dimensions.channels, 3);
  assert.equal(resRgba.classification, resRgb.classification);
  assert.equal(resRgba.colorStatistics.estimatedColorCount, resRgb.colorStatistics.estimatedColorCount);
  assert.equal(resRgba.edgeStatistics.edgeDensity, resRgb.edgeStatistics.edgeDensity);
  assert.equal(resRgba.noiseStatistics.estimatedNoiseLevel, resRgb.noiseStatistics.estimatedNoiseLevel);
  assert.equal(resRgba.compressionStatistics.jpegArtifactLikelihood, resRgb.compressionStatistics.jpegArtifactLikelihood);
});

test('15. repeated identical inputs produce byte-identical deterministic results', () => {
  const buf = makeJpegRingingLogo(200, 200);
  const first = assertNonMutating(buf, 200, 200);
  const second = assertNonMutating(buf, 200, 200);
  const third = assertNonMutating(buf, 200, 200);

  assert.deepEqual(second, first);
  assert.deepEqual(third, first);
});

test('bonus: uniform blank opaque and fully transparent images return UNKNOWN', () => {
  const blankWhite = createRgba(120, 120, 255, 255, 255, 255);
  const resWhite = assertNonMutating(blankWhite, 120, 120);
  assert.equal(resWhite.isValid, true);
  assert.equal(resWhite.classification, 'UNKNOWN');
  assert.ok(resWhite.confidence < 0.3);

  const blankTrans = createRgba(120, 120, 0, 0, 0, 0);
  const resTrans = assertNonMutating(blankTrans, 120, 120);
  assert.equal(resTrans.isValid, true);
  assert.equal(resTrans.classification, 'UNKNOWN');
  assert.ok(resTrans.confidence < 0.3);
});
