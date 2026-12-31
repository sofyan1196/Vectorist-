import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import {
  adaptivePreprocessRaster,
  buildAdaptiveCacheKeySegment,
} from './adaptivePreprocess';
import { applyQualityPreset } from './presets';
import { JobCancelledError, PipelineStageCache } from './stageCache';
import { DEFAULT_CONFIG, VectorizerConfig } from './types';
import { vectorizeWithPipeline } from './vectorizer';

function cloneConfig(): VectorizerConfig {
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as VectorizerConfig;
}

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
  for (let y = Math.max(0, y0); y < Math.min(h, y0 + rh); y++) {
    for (let x = Math.max(0, x0); x < Math.min(w, x0 + rw); x++) {
      const i = (y * w + x) * 4;
      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = b;
      buf[i + 3] = a;
    }
  }
}

function fillCircle(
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
  const r2 = rad * rad;
  for (let y = Math.max(0, Math.floor(cy - rad)); y < Math.min(h, Math.ceil(cy + rad)); y++) {
    for (let x = Math.max(0, Math.floor(cx - rad)); x < Math.min(w, Math.ceil(cx + rad)); x++) {
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy <= r2) {
        const i = (y * w + x) * 4;
        buf[i] = r;
        buf[i + 1] = g;
        buf[i + 2] = b;
        buf[i + 3] = a;
      }
    }
  }
}

function drawLine(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  g: number,
  b: number
): void {
  let ix0 = x0;
  let iy0 = y0;
  const dx = Math.abs(x1 - ix0);
  const dy = Math.abs(y1 - iy0);
  const sx = ix0 < x1 ? 1 : -1;
  const sy = iy0 < y1 ? 1 : -1;
  let err = dx - dy;
  for (;;) {
    if (ix0 >= 0 && iy0 >= 0 && ix0 < w && iy0 < h) {
      const i = (iy0 * w + ix0) * 4;
      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = b;
      buf[i + 3] = 255;
    }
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

function countNearWhiteGhosts(
  shapes: ReturnType<typeof vectorizeWithPipeline>['shapes']
): number {
  let n = 0;
  for (const s of shapes) {
    const hex = s.colorHex;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const distWhite = Math.hypot(255 - r, 255 - g, 255 - b);
    if (distWhite >= 2 && distWhite <= 32) n++;
  }
  return n;
}

function assertBufferUnchanged(before: Uint8ClampedArray, after: Uint8ClampedArray): void {
  assert.deepEqual(after, before, 'input buffer must never be mutated');
}

function mulberry32(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let x = Math.imul(t ^ (t >>> 15), 1 | t);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

test('1. JPEG70 logo significantly reduces near-white ghost shapes & SVG bloat', async () => {
  const logoSvg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400">` +
    `<rect width="600" height="400" fill="#FFFFFF"/>` +
    `<circle cx="150" cy="160" r="112" fill="#1E3A8A"/>` +
    `<circle cx="150" cy="160" r="88" fill="#F59E0B"/>` +
    `<path d="M150 90C190 120 205 165 150 232C95 165 110 120 150 90Z" fill="#FFFFFF"/>` +
    `<text x="285" y="150" font-family="DejaVu Sans" font-weight="bold" font-size="56" fill="#1E3A8A">NAYSOFT</text>` +
    `<text x="288" y="195" font-family="DejaVu Serif" font-size="26" fill="#B91C1C">Tracing Vectori</text>` +
    `</svg>`;
  const jpegBuf = await sharp(Buffer.from(logoSvg)).flatten({ background: '#FFFFFF' }).jpeg({ quality: 70 }).toBuffer();
  const { data, info } = await sharp(jpegBuf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const src = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
  const snap = new Uint8ClampedArray(src);

  const legacyCfg = applyQualityPreset(cloneConfig(), 'high_fidelity');
  legacyCfg.processing.adaptive_preprocess = false;
  const adaptiveCfg = applyQualityPreset(cloneConfig(), 'high_fidelity');
  adaptiveCfg.processing.adaptive_preprocess = true;

  const leg = vectorizeWithPipeline(src, info.width, info.height, legacyCfg);
  const adp = vectorizeWithPipeline(src, info.width, info.height, adaptiveCfg);

  assertBufferUnchanged(snap, src);
  assert.ok(adp.adaptivePreprocess, 'adaptivePreprocess diagnostic must be present');
  const legGhosts = countNearWhiteGhosts(leg.shapes);
  const adpGhosts = countNearWhiteGhosts(adp.shapes);
  assert.ok(
    legGhosts === 0 ? adpGhosts === 0 : adpGhosts < legGhosts * 0.25,
    `Expected strong ghost reduction: legacy=${legGhosts}, adaptive=${adpGhosts}`
  );
  assert.ok(
    adp.stats.outputShapes < leg.stats.outputShapes * 0.75,
    `Expected outputShapes reduction: legacy=${leg.stats.outputShapes}, adaptive=${adp.stats.outputShapes}`
  );
  assert.ok(
    adp.svg.length < leg.svg.length * 0.8,
    `Expected SVG size reduction: legacy=${leg.svg.length}, adaptive=${adp.svg.length}`
  );
});

test('2. Clean logo stays crisp and virtually unchanged under adaptive preprocessing', () => {
  const w = 220;
  const h = 220;
  const buf = createRgba(w, h, 255, 255, 255, 255);
  fillCircle(buf, w, h, 110, 110, 72, 20, 60, 140, 255);
  fillRect(buf, w, h, 82, 82, 56, 56, 220, 50, 50, 255);
  const snap = new Uint8ClampedArray(buf);

  const out = adaptivePreprocessRaster(buf, w, h);
  assertBufferUnchanged(snap, buf);
  assert.equal(out.summary.profile, 'CLEAN_LOGO');
  assert.equal(out.summary.modifiedPixelCount, 0);
  assert.deepEqual(out.data, snap);
});

test('3. Near-white foreground shape (#F5F0E1) is preserved (no global white clipping)', () => {
  const w = 240;
  const h = 160;
  const buf = createRgba(w, h, 255, 255, 255, 255);
  fillRect(buf, w, h, 30, 30, 100, 100, 245, 240, 225, 255); // #F5F0E1 cream shape
  fillCircle(buf, w, h, 175, 80, 42, 30, 58, 138, 255);
  const snap = new Uint8ClampedArray(buf);

  const cfg = applyQualityPreset(cloneConfig(), 'high_fidelity');
  cfg.processing.adaptive_preprocess = true;
  const res = vectorizeWithPipeline(buf, w, h, cfg);
  assertBufferUnchanged(snap, buf);

  const hasCream = res.palette.some((p) => {
    const r = parseInt(p.hex.slice(1, 3), 16);
    const g = parseInt(p.hex.slice(3, 5), 16);
    const b = parseInt(p.hex.slice(5, 7), 16);
    return Math.hypot(r - 245, g - 240, b - 225) <= 10;
  });
  assert.equal(hasCream, true, 'Legitimate cream near-white foreground must remain in palette');
});

test('4. Light-gray foreground shape (#E5E7EB) is preserved', () => {
  const w = 240;
  const h = 160;
  const buf = createRgba(w, h, 255, 255, 255, 255);
  fillRect(buf, w, h, 28, 28, 96, 104, 229, 231, 235, 255); // #E5E7EB
  fillRect(buf, w, h, 148, 40, 64, 80, 17, 24, 39, 255);
  const snap = new Uint8ClampedArray(buf);

  const cfg = applyQualityPreset(cloneConfig(), 'high_fidelity');
  cfg.processing.adaptive_preprocess = true;
  const res = vectorizeWithPipeline(buf, w, h, cfg);
  assertBufferUnchanged(snap, buf);

  const hasLightGray = res.palette.some((p) => {
    const r = parseInt(p.hex.slice(1, 3), 16);
    const g = parseInt(p.hex.slice(3, 5), 16);
    const b = parseInt(p.hex.slice(5, 7), 16);
    return Math.hypot(r - 229, g - 231, b - 235) <= 10;
  });
  assert.equal(hasLightGray, true, 'Legitimate light-gray foreground must remain in palette');
});

test('5. Small typography preserves glyph count and letter holes', async () => {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="100" viewBox="0 0 420 100">` +
    `<rect width="420" height="100" fill="#FFFFFF"/>` +
    `<text x="20" y="65" font-family="DejaVu Sans" font-size="30" fill="#143C2D">ABOPRe 2026</text>` +
    `</svg>`;
  const { data, info } = await sharp(Buffer.from(svg)).flatten({ background: '#FFFFFF' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const src = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);

  const legCfg = cloneConfig();
  const adpCfg = cloneConfig();
  adpCfg.processing.adaptive_preprocess = true;

  const leg = vectorizeWithPipeline(src, info.width, info.height, legCfg);
  const adp = vectorizeWithPipeline(src, info.width, info.height, adpCfg);

  assert.equal(adp.stats.holeLoops, leg.stats.holeLoops, 'letter holes must be preserved');
  assert.equal(adp.stats.outputShapes, leg.stats.outputShapes, 'glyph count must be preserved');
  assert.equal(adp.topologyReport?.isValid, true);
});

test('6. Thin diagonal lines remain intact', () => {
  const w = 220;
  const h = 220;
  const buf = createRgba(w, h, 255, 255, 255, 255);
  for (let o = -90; o <= 90; o += 30) {
    drawLine(buf, w, h, 0, Math.max(0, 110 + o), 219, Math.max(0, Math.min(219, o + 219)), 10, 10, 10);
  }
  const snap = new Uint8ClampedArray(buf);
  const out = adaptivePreprocessRaster(buf, w, h);
  assertBufferUnchanged(snap, buf);
  assert.equal(out.summary.profile, 'THIN_LINE_ART');
  assert.equal(out.summary.modifiedPixelCount, 0);
});

test('7. Transparent PNG preserves exact alpha channel and prevents hidden RGB bleed', () => {
  const w = 160;
  const h = 160;
  // Fill fully transparent background with toxic neon green RGB (0, 255, 0, 0).
  const buf = createRgba(w, h, 0, 255, 0, 0);
  fillCircle(buf, w, h, 80, 80, 48, 220, 40, 80, 255);
  // Add slight noise inside circle so bilateral/despeckle paths have real work to verify no bleed.
  buf[(80 * w + 80) * 4] = 240;
  const snap = new Uint8ClampedArray(buf);

  const out = adaptivePreprocessRaster(buf, w, h);
  assertBufferUnchanged(snap, buf);
  assert.ok(
    out.summary.appliedSteps.includes('alpha_sanitize_zero_rgb'),
    `expected alpha sanitization even on ambiguous profile, got steps=${out.summary.appliedSteps.join(',')}`
  );
  assert.ok(
    out.summary.profile === 'TRANSPARENT_ARTWORK' ||
      out.analysis.alternativeProfiles.some((a) => a.profile === 'TRANSPARENT_ARTWORK'),
    'TRANSPARENT_ARTWORK must be primary or top alternative for 72% transparent PNG'
  );

  for (let i = 0; i < buf.length; i += 4) {
    assert.equal(out.data[i + 3], buf[i + 3], 'alpha byte must never change');
    if (out.data[i + 3] === 0) {
      assert.equal(out.data[i], 0);
      assert.equal(out.data[i + 1], 0);
      assert.equal(out.data[i + 2], 0);
    }
  }
  // Visible edge pixel near circle rim must not pick up green bleed from transparent background.
  const rimIdx = (80 * w + 33) * 4;
  assert.ok(out.data[rimIdx + 1] < 60, `unexpected green bleed: G=${out.data[rimIdx + 1]}`);
});

test('8. Semi-transparent artwork preserves intermediate alpha values verbatim', () => {
  const w = 140;
  const h = 140;
  const buf = createRgba(w, h, 0, 0, 0, 0);
  fillCircle(buf, w, h, 70, 70, 44, 30, 90, 200, 140);
  fillCircle(buf, w, h, 86, 70, 24, 220, 50, 90, 85);
  const snap = new Uint8ClampedArray(buf);

  const out = adaptivePreprocessRaster(buf, w, h);
  assertBufferUnchanged(snap, buf);
  assert.equal(out.summary.profile, 'TRANSPARENT_ARTWORK');
  for (let i = 3; i < buf.length; i += 4) {
    assert.equal(out.data[i], buf[i], 'semi-transparent alpha must stay verbatim');
  }
});

test('9. Solid illustration preserves flat regions & multi-color palette', () => {
  const w = 240;
  const h = 200;
  const buf = createRgba(w, h, 180, 225, 250, 255);
  fillRect(buf, w, h, 0, 130, w, 70, 80, 175, 75, 255);
  fillCircle(buf, w, h, 46, 46, 26, 250, 200, 40, 255);
  fillRect(buf, w, h, 85, 86, 72, 60, 235, 145, 70, 255);
  fillRect(buf, w, h, 78, 62, 86, 24, 185, 50, 45, 255);
  fillRect(buf, w, h, 112, 112, 20, 34, 100, 60, 30, 255);
  fillCircle(buf, w, h, 195, 106, 28, 30, 125, 55, 255);
  fillRect(buf, w, h, 189, 128, 12, 28, 120, 75, 40, 255); // tree trunk
  fillCircle(buf, w, h, 145, 36, 18, 255, 255, 255, 255); // cloud
  const snap = new Uint8ClampedArray(buf);

  const out = adaptivePreprocessRaster(buf, w, h);
  assertBufferUnchanged(snap, buf);
  assert.equal(out.summary.profile, 'SOLID_ILLUSTRATION');
  // Clean flat illustration has zero noise and zero JPEG artifacts -> tiny/zero pixel drift.
  assert.ok(out.summary.modifiedPixelCount < w * h * 0.02);
});

test('10. Detailed multi-color artwork preserves fine detail conservatively', () => {
  const w = 200;
  const h = 200;
  const buf = createRgba(w, h, 0, 0, 0, 255);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cx = Math.floor(x / 20);
      const cy = Math.floor(y / 20);
      const lx = (x % 20) / 19;
      const ly = (y % 20) / 19;
      const i = (y * w + x) * 4;
      buf[i] = Math.min(255, Math.round(((cx * 53 + cy * 29) % 220) * 0.75 + lx * 75));
      buf[i + 1] = Math.min(255, Math.round(((cx * 19 + cy * 67) % 220) * 0.75 + ly * 75));
      buf[i + 2] = Math.min(255, Math.round(((cx * 37 + cy * 97) % 220) * 0.75 + (1 - lx) * 60));
      buf[i + 3] = 255;
    }
  }
  const snap = new Uint8ClampedArray(buf);
  const out = adaptivePreprocessRaster(buf, w, h);
  assertBufferUnchanged(snap, buf);
  assert.equal(out.summary.profile, 'DETAILED_ILLUSTRATION');
  assert.ok(out.summary.modifiedPixelCount < w * h * 0.05);
});

test('11. Uniform heavy noise triggers safe UNKNOWN denoising without crashing or mutating', () => {
  const w = 120;
  const h = 120;
  const rng = mulberry32(99);
  const buf = createRgba(w, h, 128, 128, 128, 255);
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = Math.floor(rng() * 256);
    buf[i + 1] = Math.floor(rng() * 256);
    buf[i + 2] = Math.floor(rng() * 256);
    buf[i + 3] = 255;
  }
  const snap = new Uint8ClampedArray(buf);
  const out = adaptivePreprocessRaster(buf, w, h);
  assertBufferUnchanged(snap, buf);
  assert.equal(out.summary.profile, 'UNKNOWN');
  assert.equal(out.summary.usedLegacyFallback, false);
});

test('12. Invalid/empty image falls back safely without crashing', () => {
  const empty = new Uint8ClampedArray(0);
  const out = adaptivePreprocessRaster(empty, 0, 0);
  assert.equal(out.summary.profile, 'UNKNOWN');
  assert.equal(out.summary.usedLegacyFallback, true);
  assert.equal(out.data.length, 0);
});

test('13. Feature flag OFF is bit-identical to legacy pipeline across restoration modes', () => {
  const w = 120;
  const h = 120;
  const buf = createRgba(w, h, 255, 255, 255, 255);
  fillCircle(buf, w, h, 60, 60, 38, 20, 80, 180, 255);

  const cfgOff = cloneConfig();
  cfgOff.processing.adaptive_preprocess = false;
  const cfgOmitted = cloneConfig();
  delete cfgOmitted.processing.adaptive_preprocess;

  const r1 = vectorizeWithPipeline(buf, w, h, cfgOmitted);
  const r2 = vectorizeWithPipeline(buf, w, h, cfgOff);
  assert.equal(r1.svg, r2.svg);
  assert.equal(r1.adaptivePreprocess, undefined);
  assert.equal(r2.adaptivePreprocess, undefined);
});

test('14. Stage 1 cache key isolates adaptive vs legacy and granular option toggles', () => {
  const kOff = buildAdaptiveCacheKeySegment(false);
  const kOn = buildAdaptiveCacheKeySegment(true);
  const kNoJpeg = buildAdaptiveCacheKeySegment(true, { jpeg_cleanup: false });
  const kNoAlpha = buildAdaptiveCacheKeySegment(true, { alpha_safe_filter: false });
  const kNoDenoise = buildAdaptiveCacheKeySegment(true, { adaptive_denoise: false });
  assert.equal(new Set([kOff, kOn, kNoJpeg, kNoAlpha, kNoDenoise]).size, 5);

  const w = 120;
  const h = 120;
  const buf = createRgba(w, h, 255, 255, 255, 255);
  fillCircle(buf, w, h, 60, 60, 38, 20, 80, 180, 255);
  const cache = new PipelineStageCache();

  const legCfg = cloneConfig();
  legCfg.processing.adaptive_preprocess = false;
  const rLeg = vectorizeWithPipeline(buf, w, h, legCfg, { cache });
  assert.equal(rLeg.stageReport?.cacheHits.preprocess, false);

  const adpCfg = cloneConfig();
  adpCfg.processing.adaptive_preprocess = true;
  const rAdp1 = vectorizeWithPipeline(buf, w, h, adpCfg, { cache });
  assert.equal(rAdp1.stageReport?.cacheHits.preprocess, false, 'switching flag must bust Stage 1 cache');
  assert.ok(rAdp1.adaptivePreprocess);

  // Changing only downstream tolerance should hit Stage 1 cache AND preserve adaptivePreprocess summary.
  adpCfg.curve_error_tolerance = 0.6;
  const rAdp2 = vectorizeWithPipeline(buf, w, h, adpCfg, { cache });
  assert.equal(rAdp2.stageReport?.cacheHits.preprocess, true);
  assert.deepEqual(rAdp2.adaptivePreprocess, rAdp1.adaptivePreprocess);
});

test('15. Cooperative shouldCancel throws JobCancelledError promptly inside adaptive processing', () => {
  const w = 180;
  const h = 180;
  const buf = createRgba(w, h, 255, 255, 255, 255);
  fillCircle(buf, w, h, 90, 90, 56, 20, 60, 140, 255);

  let checks = 0;
  assert.throws(
    () =>
      adaptivePreprocessRaster(buf, w, h, {
        shouldCancel: () => {
          checks++;
          return checks >= 1;
        },
      }),
    (err: unknown) => err instanceof JobCancelledError
  );
});

test('16. Determinism: repeated adaptive runs produce byte-identical output', () => {
  const w = 160;
  const h = 160;
  const rng = mulberry32(7);
  const buf = createRgba(w, h, 255, 255, 255, 255);
  fillCircle(buf, w, h, 80, 80, 50, 30, 60, 150, 255);
  for (let i = 0; i < buf.length; i += 4) {
    if (rng() < 0.08) {
      buf[i] = Math.max(0, Math.min(255, buf[i] + Math.round((rng() - 0.5) * 30)));
      buf[i + 1] = Math.max(0, Math.min(255, buf[i + 1] + Math.round((rng() - 0.5) * 30)));
      buf[i + 2] = Math.max(0, Math.min(255, buf[i + 2] + Math.round((rng() - 0.5) * 30)));
    }
  }
  const a = adaptivePreprocessRaster(buf, w, h);
  const b = adaptivePreprocessRaster(buf, w, h);
  assert.deepEqual(b.data, a.data);
  assert.equal(b.summary.profile, a.summary.profile);
  assert.equal(b.summary.modifiedPixelCount, a.summary.modifiedPixelCount);
});
