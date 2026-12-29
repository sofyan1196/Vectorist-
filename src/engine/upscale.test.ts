import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeUpscaleTargetDimensions,
  upscaleImageData,
} from './upscale';
import { DEFAULT_CONFIG } from './types';
import { vectorizeImageData } from './vectorizer';

function createRgbaBuffer(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number]
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const [r, g, b, a] = fill(x, y);
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = a;
    }
  }
  return buf;
}

test('upscaleImageData produces exact 2x and 4x dimensions without mutating input', () => {
  const w = 8;
  const h = 6;
  const src = createRgbaBuffer(w, h, (x, y) => [
    x * 30,
    y * 40,
    120,
    255,
  ]);
  const copyBefore = new Uint8ClampedArray(src);

  const res2 = upscaleImageData(src, w, h, { scale: 2, style: 'crisp' });
  assert.equal(res2.width, 16);
  assert.equal(res2.height, 12);
  assert.equal(res2.effectiveScale, 2);
  assert.equal(res2.wasCapped, false);
  assert.equal(res2.data.length, 16 * 12 * 4);

  const res4 = upscaleImageData(src, w, h, { scale: 4, style: 'smooth' });
  assert.equal(res4.width, 32);
  assert.equal(res4.height, 24);
  assert.equal(res4.effectiveScale, 4);
  assert.equal(res4.wasCapped, false);
  assert.equal(res4.data.length, 32 * 24 * 4);

  assert.deepEqual(src, copyBefore);
});

test('upscaleImageData prevents RGB color bleed from fully transparent pixels', () => {
  // Left half: pure bright red opaque; right half: transparent pixels with dirty black/green RGB.
  const w = 6;
  const h = 4;
  const src = createRgbaBuffer(w, h, (x) =>
    x < 3 ? [220, 40, 40, 255] : [0, 255, 0, 0]
  );

  const res = upscaleImageData(src, w, h, { scale: 2, style: 'crisp' });
  for (let i = 0; i < res.data.length; i += 4) {
    const r = res.data[i];
    const g = res.data[i + 1];
    const b = res.data[i + 2];
    const a = res.data[i + 3];
    if (a === 0) {
      assert.equal(r, 0);
      assert.equal(g, 0);
      assert.equal(b, 0);
    } else {
      // Visible edge pixels must stay exact RGB (220, 40, 40) without green bleed from alpha=0 pixels
      assert.equal(g, 40, `expected zero green bleed on opaque/semi-opaque pixel (a=${a}, g=${g})`);
      assert.equal(b, 40);
      assert.ok(r >= 210, `expected strong red channel, got ${r}`);
    }
  }
});

test('crisp style produces steeper edge transition than smooth style on sharp contrast edge', () => {
  const w = 12;
  const h = 6;
  const src = createRgbaBuffer(w, h, (x) =>
    x < 6 ? [20, 60, 45, 255] : [255, 255, 255, 255]
  );

  const crisp = upscaleImageData(src, w, h, { scale: 2, style: 'crisp' });
  const smooth = upscaleImageData(src, w, h, { scale: 2, style: 'smooth' });

  const row = 6;
  let crispMaxGrad = 0;
  let smoothMaxGrad = 0;
  for (let x = 0; x < crisp.width - 1; x++) {
    const i0 = (row * crisp.width + x) * 4;
    const i1 = (row * crisp.width + x + 1) * 4;
    crispMaxGrad = Math.max(crispMaxGrad, Math.abs(crisp.data[i1] - crisp.data[i0]));
    smoothMaxGrad = Math.max(smoothMaxGrad, Math.abs(smooth.data[i1] - smooth.data[i0]));
  }

  assert.ok(
    crispMaxGrad >= smoothMaxGrad,
    `expected crisp gradient (${crispMaxGrad}) >= smooth gradient (${smoothMaxGrad})`
  );
  // Crisp mode must remain bounded within [min, max] with no halo overshoot
  for (let i = 0; i < crisp.data.length; i += 4) {
    assert.ok(crisp.data[i] >= 20 && crisp.data[i] <= 255);
  }
});

test('computeUpscaleTargetDimensions caps oversized images safely', () => {
  const capped = computeUpscaleTargetDimensions(2000, 1500, 4, 3072, 9_437_184);
  assert.equal(capped.wasCapped, true);
  assert.equal(capped.canUpscale, true);
  assert.ok(capped.width <= 3072);
  assert.ok(capped.height <= 3072);
  assert.ok(capped.width * capped.height <= 9_437_184);

  const alreadyMax = computeUpscaleTargetDimensions(3072, 3072, 2, 3072, 9_437_184);
  assert.equal(alreadyMax.canUpscale, false);
  assert.equal(alreadyMax.effectiveScale, 1);
  assert.equal(alreadyMax.width, 3072);
  assert.equal(alreadyMax.height, 3072);

  // Upscaling an already maxed image returns a clean copy without crashing
  const tiny = new Uint8ClampedArray([10, 20, 30, 255]);
  const copyRes = upscaleImageData(tiny, 1, 1, { scale: 2, maxOutputDim: 1 });
  assert.equal(copyRes.effectiveScale, 1);
  assert.equal(copyRes.wasCapped, true);
  assert.equal(copyRes.width, 1);
  assert.equal(copyRes.height, 1);
  assert.deepEqual(copyRes.data, tiny);
});

test('upscaleImageData is deterministic and validates invalid inputs', () => {
  const src = createRgbaBuffer(5, 5, (x, y) => [x * 50, y * 50, (x + y) * 25, 255]);
  const a = upscaleImageData(src, 5, 5, { scale: 2, style: 'crisp' });
  const b = upscaleImageData(src, 5, 5, { scale: 2, style: 'crisp' });
  assert.deepEqual(a.data, b.data);

  assert.throws(() => upscaleImageData(new Uint8ClampedArray(4), 0, 1, { scale: 2 }));
  assert.throws(() => upscaleImageData(new Uint8ClampedArray(8), 2, 2, { scale: 2 }));
});

test('crisp 2x upscale keeps flat AA emblem topology clean without stray sliver shapes', () => {
  const w = 160;
  const h = 120;
  const src = createRgbaBuffer(w, h, (x, y) => {
    let r = 0xe2;
    let g = 0xe8;
    let b = 0xf0;
    if (x >= 28 && x <= 132 && y >= 16 && y <= 104) {
      r = 0x0f;
      g = 0x17;
      b = 0x2a;
    }
    const d = Math.hypot(x - 64, y - 60);
    if (d <= 26) {
      const t = Math.max(0, Math.min(1, 26 - d));
      r = Math.round(r + (0x25 - r) * t);
      g = Math.round(g + (0x63 - g) * t);
      b = Math.round(b + (0xeb - b) * t);
    }
    if (d <= 11) {
      const t = Math.max(0, Math.min(1, 11 - d));
      r = Math.round(r + (0xf8 - r) * t);
      g = Math.round(g + (0xfa - g) * t);
      b = Math.round(b + (0xfc - b) * t);
    }
    return [r, g, b, 255];
  });

  const up = upscaleImageData(src, w, h, { scale: 2, style: 'crisp' });
  const traced = vectorizeImageData(up.data, up.width, up.height, DEFAULT_CONFIG);
  assert.equal(traced.stats.detectedColors, 4);
  assert.equal(traced.stats.outputShapes, 4);
});
