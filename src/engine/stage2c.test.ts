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

async function renderSvgRgba(svg: string, jpegQuality?: number) {
  let p = sharp(Buffer.from(svg)).flatten({ background: '#FFFFFF' });
  if (jpegQuality) {
    const jpg = await p.jpeg({ quality: jpegQuality }).toBuffer();
    p = sharp(jpg).flatten({ background: '#FFFFFF' });
  }
  const { data, info } = await p.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return {
    data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
    w: info.width,
    h: info.height,
  };
}

function assertStage2CNoOvershoot(
  before: Uint8ClampedArray,
  after: Uint8ClampedArray,
  w: number,
  h: number
): void {
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const ci = (y * w + x) * 4;
      if (after[ci + 3] < 24) continue;
      let minR = 255, maxR = 0, minG = 255, maxG = 0, minB = 255, maxB = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ni = ((y + dy) * w + (x + dx)) * 4;
          if (before[ni + 3] < 24) continue;
          if (before[ni] < minR) minR = before[ni];
          if (before[ni] > maxR) maxR = before[ni];
          if (before[ni + 1] < minG) minG = before[ni + 1];
          if (before[ni + 1] > maxG) maxG = before[ni + 1];
          if (before[ni + 2] < minB) minB = before[ni + 2];
          if (before[ni + 2] > maxB) maxB = before[ni + 2];
        }
      }
      assert.ok(
        after[ci] >= minR && after[ci] <= maxR &&
          after[ci + 1] >= minG && after[ci + 1] <= maxG &&
          after[ci + 2] >= minB && after[ci + 2] <= maxB,
        `Overshoot halo detected at (${x},${y})`
      );
    }
  }
}

for (const strokeW of [0.6, 1.0, 1.5]) {
  test(`Stage 2C thin diagonal ${strokeW}px line preserved without loss`, async () => {
    const svg =
      `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="160" viewBox="0 0 320 160">` +
      `<rect width="320" height="160" fill="#FFFFFF"/>` +
      `<line x1="20" y1="20" x2="300" y2="140" stroke="#111111" stroke-width="${strokeW}"/>` +
      `</svg>`;
    const { data, w, h } = await renderSvgRgba(svg);
    const snap = new Uint8ClampedArray(data);

    const cfgLeg = cloneConfig();
    const cfg2C = cloneConfig();
    cfg2C.processing.adaptive_preprocess = true;
    cfg2C.processing.adaptive_options = {
      aa_reconstruct: true,
      edge_sharpen: true,
      thin_detail_preserve: true,
      hole_preserve: true,
      sharpening_strength: 0.3,
    };

    const leg = vectorizeWithPipeline(data, w, h, cfgLeg);
    const r2c = vectorizeWithPipeline(data, w, h, cfg2C);
    assert.deepEqual(data, snap, 'input buffer must never mutate');
    assert.ok(r2c.stats.outputShapes >= leg.stats.outputShapes, 'line must not vanish');

    // Measure darkest pixel darkness retention across the diagonal.
    const adpOut = adaptivePreprocessRaster(data, w, h, {
      options: cfg2C.processing.adaptive_options,
    });
    let origInk = 0;
    let keptInk = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 245) {
        origInk++;
        if (adpOut.data[i] < 248) keptInk++;
      }
    }
    assert.ok(keptInk >= origInk * 0.98, `thin ${strokeW}px ink dropped: ${keptInk}/${origInk}`);
  });
}

test('Stage 2C small typography preserves glyph count and holes', async () => {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="440" height="110" viewBox="0 0 440 110">` +
    `<rect width="440" height="110" fill="#FFFFFF"/>` +
    `<text x="20" y="70" font-family="DejaVu Sans" font-size="30" fill="#143C2D">ABDPQR 2026</text>` +
    `</svg>`;
  const { data, w, h } = await renderSvgRgba(svg);
  const cfgLeg = cloneConfig();
  const cfg2C = cloneConfig();
  cfg2C.processing.adaptive_preprocess = true;
  cfg2C.processing.adaptive_options = {
    aa_reconstruct: true,
    thin_detail_preserve: true,
    hole_preserve: true,
  };
  const leg = vectorizeWithPipeline(data, w, h, cfgLeg);
  const r2c = vectorizeWithPipeline(data, w, h, cfg2C);
  assert.equal(r2c.stats.holeLoops, leg.stats.holeLoops);
  assert.equal(r2c.stats.outputShapes, leg.stats.outputShapes);
  assert.equal(r2c.topologyReport?.isValid, true);
});

test('Stage 2C letters O and B preserve all counters (clean and JPEG70)', async () => {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="260" height="120" viewBox="0 0 260 120">` +
    `<rect width="260" height="120" fill="#FFFFFF"/>` +
    `<text x="30" y="92" font-family="DejaVu Sans" font-weight="bold" font-size="82" fill="#111111">O B</text>` +
    `</svg>`;
  for (const q of [undefined, 70] as const) {
    const { data, w, h } = await renderSvgRgba(svg, q);
    const cfg = cloneConfig();
    cfg.processing.adaptive_preprocess = true;
    cfg.processing.adaptive_options = {
      jpeg_cleanup: true,
      aa_reconstruct: true,
      thin_detail_preserve: true,
      hole_preserve: true,
    };
    const res = vectorizeWithPipeline(data, w, h, cfg);
    assert.ok(
      res.stats.holeLoops >= 3,
      `Expected >= 3 counters for "O B" (q=${q ?? 'png'}), got ${res.stats.holeLoops}`
    );
  }
});

test('Stage 2C letters A and R preserve counters (clean and JPEG70)', async () => {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="260" height="120" viewBox="0 0 260 120">` +
    `<rect width="260" height="120" fill="#FFFFFF"/>` +
    `<text x="30" y="92" font-family="DejaVu Sans" font-weight="bold" font-size="82" fill="#111111">A R</text>` +
    `</svg>`;
  for (const q of [undefined, 70] as const) {
    const { data, w, h } = await renderSvgRgba(svg, q);
    const cfg = cloneConfig();
    cfg.processing.adaptive_preprocess = true;
    cfg.processing.adaptive_options = {
      jpeg_cleanup: true,
      aa_reconstruct: true,
      thin_detail_preserve: true,
      hole_preserve: true,
    };
    const res = vectorizeWithPipeline(data, w, h, cfg);
    assert.ok(
      res.stats.holeLoops >= 2,
      `Expected >= 2 counters for "A R" (q=${q ?? 'png'}), got ${res.stats.holeLoops}`
    );
  }
});

test('Stage 2C narrow 2px counter inside dark glyph never closes under AA and sharpening', async () => {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="100" viewBox="0 0 240 100">` +
    `<rect width="240" height="100" fill="#FFFFFF"/>` +
    `<rect x="18" y="30" width="28" height="40" fill="#111111"/><rect x="31" y="44" width="2" height="12" fill="#FFFFFF"/>` +
    `<text x="58" y="64" font-family="DejaVu Sans" font-size="26" fill="#111111">ABDPQR Oab</text>` +
    `</svg>`;
  const { data, w, h } = await renderSvgRgba(svg);
  const snap = new Uint8ClampedArray(data);

  const out = adaptivePreprocessRaster(data, w, h, {
    options: {
      jpeg_cleanup: true,
      adaptive_denoise: true,
      aa_reconstruct: true,
      edge_sharpen: true,
      thin_detail_preserve: true,
      hole_preserve: true,
      sharpening_strength: 0.65,
      max_deviation: 24,
    },
  });
  assert.deepEqual(data, snap);
  assert.ok(
    out.summary.appliedSteps.includes('hole_counter_guard_2c'),
    `expected hole_counter_guard_2c on profile=${out.summary.profile}, steps=${out.summary.appliedSteps.join(',')}`
  );
  for (let y = 45; y < 55; y++) {
    for (let x = 31; x < 33; x++) {
      const i = (y * w + x) * 4;
      assert.ok(out.data[i] >= 245, `narrow counter pixel closed at (${x},${y}): R=${out.data[i]}`);
    }
  }
});

test('Stage 2C JPEG lettering reduces ghost shapes significantly vs legacy', async () => {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="400" viewBox="0 0 600 400">` +
    `<rect width="600" height="400" fill="#FFFFFF"/>` +
    `<text x="30" y="100" font-family="DejaVu Serif" font-weight="bold" font-size="64" fill="#111111">Rajawali &amp; Co</text>` +
    `<text x="30" y="180" font-family="DejaVu Serif" font-size="40" fill="#065F46">Kopi Robusta Asli</text>` +
    `<text x="30" y="240" font-family="DejaVu Sans" font-size="24" fill="#111111">Jl. Kalimantan No. 37 - Jember</text>` +
    `<text x="30" y="290" font-family="DejaVu Sans" font-size="16" fill="#111111">Buka setiap hari 08.00 - 21.00 WIB</text>` +
    `</svg>`;
  const { data, w, h } = await renderSvgRgba(svg, 70);

  const legCfg = cloneConfig();
  const cCfg = cloneConfig();
  cCfg.processing.adaptive_preprocess = true;
  cCfg.processing.adaptive_options = {
    jpeg_cleanup: true,
    alpha_safe_filter: true,
    adaptive_denoise: true,
    aa_reconstruct: true,
    edge_sharpen: false,
    thin_detail_preserve: true,
    hole_preserve: true,
  };

  const leg = vectorizeWithPipeline(data, w, h, legCfg);
  const r2c = vectorizeWithPipeline(data, w, h, cCfg);
  const legGhosts = countNearWhiteGhosts(leg.shapes);
  const cGhosts = countNearWhiteGhosts(r2c.shapes);
  assert.ok(
    legGhosts === 0 ? cGhosts === 0 : cGhosts < legGhosts * 0.25,
    `Expected sharp ghost drop on JPEG lettering: legacy=${legGhosts}, 2c=${cGhosts}`
  );
  assert.ok(r2c.svg.length < leg.svg.length, 'SVG bloat must decrease on JPEG lettering');
});

test('Stage 2C clean logo stays bit-identical (no unnecessary AA or sharpening)', () => {
  const w = 220;
  const h = 220;
  const buf = createRgba(w, h, 255, 255, 255, 255);
  fillCircle(buf, w, h, 110, 110, 72, 20, 60, 140, 255);
  fillRect(buf, w, h, 82, 82, 56, 56, 220, 50, 50, 255);
  const snap = new Uint8ClampedArray(buf);

  const out = adaptivePreprocessRaster(buf, w, h, {
    options: {
      aa_reconstruct: true,
      edge_sharpen: true,
      thin_detail_preserve: true,
      hole_preserve: true,
    },
  });
  assert.deepEqual(buf, snap);
  assert.equal(out.summary.profile, 'CLEAN_LOGO');
  assert.equal(out.summary.modifiedPixelCount, 0);
});

test('Stage 2C near-white foreground (#F5F0E1) stays intact without color shift', () => {
  const w = 240;
  const h = 160;
  const buf = createRgba(w, h, 255, 255, 255, 255);
  fillRect(buf, w, h, 30, 30, 100, 100, 245, 240, 225, 255);
  fillCircle(buf, w, h, 175, 80, 42, 30, 58, 138, 255);
  const cfg = applyQualityPreset(cloneConfig(), 'high_fidelity');
  cfg.processing.adaptive_preprocess = true;
  cfg.processing.adaptive_options = {
    aa_reconstruct: true,
    edge_sharpen: true,
    thin_detail_preserve: true,
    hole_preserve: true,
  };
  const res = vectorizeWithPipeline(buf, w, h, cfg);
  const hasCream = res.palette.some((p) => {
    const r = parseInt(p.hex.slice(1, 3), 16);
    const g = parseInt(p.hex.slice(3, 5), 16);
    const b = parseInt(p.hex.slice(5, 7), 16);
    return Math.hypot(r - 245, g - 240, b - 225) <= 8;
  });
  assert.equal(hasCream, true);
});

test('Stage 2C transparent and semi-transparent PNG preserve exact alpha verbatim', () => {
  const w = 160;
  const h = 160;
  const buf = createRgba(w, h, 0, 255, 0, 0); // toxic hidden RGB in alpha=0
  fillCircle(buf, w, h, 70, 80, 46, 220, 40, 80, 255);
  fillCircle(buf, w, h, 105, 80, 32, 30, 90, 200, 128);
  const snap = new Uint8ClampedArray(buf);

  const out = adaptivePreprocessRaster(buf, w, h, {
    options: {
      aa_reconstruct: true,
      edge_sharpen: true,
      thin_detail_preserve: true,
      hole_preserve: true,
    },
  });
  assert.deepEqual(buf, snap);
  for (let i = 0; i < buf.length; i += 4) {
    assert.equal(out.data[i + 3], buf[i + 3]);
    if (out.data[i + 3] === 0) {
      assert.equal(out.data[i], 0);
      assert.equal(out.data[i + 1], 0);
      assert.equal(out.data[i + 2], 0);
    }
  }
});

test('Stage 2C detailed mascot retains small eye glint and mouth line details', async () => {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240">` +
    `<rect width="240" height="240" fill="#FFFFFF"/>` +
    `<ellipse cx="120" cy="120" rx="80" ry="70" fill="#FB923C" stroke="#0F172A" stroke-width="3"/>` +
    `<circle cx="92" cy="112" r="14" fill="#FFFFFF" stroke="#0F172A" stroke-width="2"/>` +
    `<circle cx="148" cy="112" r="14" fill="#FFFFFF" stroke="#0F172A" stroke-width="2"/>` +
    `<circle cx="94" cy="113" r="7" fill="#0F172A"/><circle cx="96" cy="110" r="2.5" fill="#FFFFFF"/>` +
    `<circle cx="150" cy="113" r="7" fill="#0F172A"/><circle cx="152" cy="110" r="2.5" fill="#FFFFFF"/>` +
    `<path d="M98 148 Q120 166 142 148" fill="none" stroke="#0F172A" stroke-width="2"/>` +
    `</svg>`;
  const { data, w, h } = await renderSvgRgba(svg);
  const out = adaptivePreprocessRaster(data, w, h, {
    options: {
      aa_reconstruct: true,
      edge_sharpen: true,
      thin_detail_preserve: true,
      hole_preserve: true,
    },
  });
  // White eye glints at ~(96,110) and ~(152,110) must stay bright.
  assert.ok(out.data[(110 * w + 96) * 4] >= 200, 'left eye glint must survive');
  assert.ok(out.data[(110 * w + 152) * 4] >= 200, 'right eye glint must survive');
  // Bottom of mouth smile at ~(120,157) must stay dark.
  assert.ok(out.data[(157 * w + 120) * 4] <= 80, 'mouth smile line must survive');
});

test('Stage 2C edge-aware sharpening obeys strict [min3x3, max3x3] clamp (zero new halos)', async () => {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="380" height="120" viewBox="0 0 380 120">` +
    `<rect width="380" height="120" fill="#FFFFFF"/>` +
    `<text x="16" y="48" font-family="DejaVu Sans" font-size="24" fill="#1E3A8A">Naysoft Tracing Vectori</text>` +
    `<text x="16" y="88" font-family="DejaVu Serif" font-size="22" fill="#B91C1C">Kualitas Tajam Tanpa Halo</text>` +
    `</svg>`;
  const { data, w, h } = await renderSvgRgba(svg);
  const snap = new Uint8ClampedArray(data);

  const out = adaptivePreprocessRaster(data, w, h, {
    options: {
      jpeg_cleanup: false,
      adaptive_denoise: false,
      aa_reconstruct: false,
      edge_sharpen: true,
      thin_detail_preserve: true,
      hole_preserve: true,
      sharpening_strength: 1.0,
      edge_threshold: 8,
      halo_protection: 0.2,
      max_deviation: 24,
    },
  });
  assert.deepEqual(data, snap);
  assert.ok(
    out.summary.appliedSteps.includes('edge_aware_sharpen'),
    `expected edge_aware_sharpen on profile=${out.summary.profile}, steps=${out.summary.appliedSteps.join(',')}`
  );
  assertStage2CNoOvershoot(data, out.data, w, h);
});

test('Stage 2C determinism, cancellation, individual flags, and Stage 1 cache isolation', () => {
  const kBase = buildAdaptiveCacheKeySegment(true);
  const kNoAa = buildAdaptiveCacheKeySegment(true, { aa_reconstruct: false });
  const kSharp = buildAdaptiveCacheKeySegment(true, { edge_sharpen: true });
  const kSharpStr = buildAdaptiveCacheKeySegment(true, {
    edge_sharpen: true,
    sharpening_strength: 0.6,
  });
  const kSharpThr = buildAdaptiveCacheKeySegment(true, {
    edge_sharpen: true,
    edge_threshold: 30,
  });
  const kSharpHalo = buildAdaptiveCacheKeySegment(true, {
    edge_sharpen: true,
    halo_protection: 0.4,
  });
  const kSharpDev = buildAdaptiveCacheKeySegment(true, {
    edge_sharpen: true,
    max_deviation: 8,
  });
  const kNoThin = buildAdaptiveCacheKeySegment(true, { thin_detail_preserve: false });
  const kNoHole = buildAdaptiveCacheKeySegment(true, { hole_preserve: false });
  assert.equal(
    new Set([kBase, kNoAa, kSharp, kSharpStr, kSharpThr, kSharpHalo, kSharpDev, kNoThin, kNoHole]).size,
    9,
    'every Stage 2C flag and sharpening param must produce a distinct Stage 1 cache key'
  );

  // Determinism & cancellation check
  const w = 120;
  const h = 120;
  const buf = createRgba(w, h, 255, 255, 255, 255);
  fillRect(buf, w, h, 20, 20, 80, 80, 20, 60, 140, 255);
  fillRect(buf, w, h, 45, 45, 30, 30, 255, 255, 255, 255);

  const opts = {
    aa_reconstruct: true,
    edge_sharpen: true,
    thin_detail_preserve: true,
    hole_preserve: true,
    sharpening_strength: 0.4,
  };
  const r1 = adaptivePreprocessRaster(buf, w, h, { options: opts });
  const r2 = adaptivePreprocessRaster(buf, w, h, { options: opts });
  assert.deepEqual(r2.data, r1.data);

  let checks = 0;
  assert.throws(
    () =>
      adaptivePreprocessRaster(buf, w, h, {
        options: opts,
        shouldCancel: () => ++checks >= 2,
      }),
    (err: unknown) => err instanceof JobCancelledError
  );

  // Verify Stage 1 cache busts when switching edge_sharpen
  const cache = new PipelineStageCache();
  const cfg1 = cloneConfig();
  cfg1.processing.adaptive_preprocess = true;
  cfg1.processing.adaptive_options = { edge_sharpen: false };
  const p1 = vectorizeWithPipeline(buf, w, h, cfg1, { cache });
  assert.equal(p1.stageReport?.cacheHits.preprocess, false);

  const cfg2 = cloneConfig();
  cfg2.processing.adaptive_preprocess = true;
  cfg2.processing.adaptive_options = { edge_sharpen: true, sharpening_strength: 0.5 };
  const p2 = vectorizeWithPipeline(buf, w, h, cfg2, { cache });
  assert.equal(p2.stageReport?.cacheHits.preprocess, false);
});
