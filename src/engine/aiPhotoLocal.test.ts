import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  enhancePortraitLocal,
  removeSolidBackgroundLocal,
} from './aiPhotoLocal';

function makeSolidRgba(
  width: number,
  height: number,
  r: number,
  g: number,
  b: number,
  a = 255
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    buf[idx] = r;
    buf[idx + 1] = g;
    buf[idx + 2] = b;
    buf[idx + 3] = a;
  }
  return buf;
}

describe('aiPhotoLocal.removeSolidBackgroundLocal', () => {
  it('removes outer white background while preserving inner dark subject and inner white hole', () => {
    const w = 12;
    const h = 12;
    const img = makeSolidRgba(w, h, 255, 255, 255, 255);
    // Draw a dark blue square from (3,3) to (8,8) with a white dot at (5,5)
    for (let y = 3; y <= 8; y++) {
      for (let x = 3; x <= 8; x++) {
        const idx = (y * w + x) * 4;
        img[idx] = 20;
        img[idx + 1] = 45;
        img[idx + 2] = 160;
      }
    }
    const centerHoleIdx = (5 * w + 5) * 4;
    img[centerHoleIdx] = 255;
    img[centerHoleIdx + 1] = 255;
    img[centerHoleIdx + 2] = 255;

    const result = removeSolidBackgroundLocal(img, w, h, {
      tolerance: 25,
      featherPx: 0,
    });

    assert.equal(result.pixels[3], 0, 'corner pixel must become transparent');
    const subjectIdx = (4 * w + 4) * 4;
    assert.equal(result.pixels[subjectIdx + 3], 255, 'interior subject pixel stays opaque');
    assert.equal(
      result.pixels[centerHoleIdx + 3],
      255,
      'enclosed white highlight inside subject must not be erased'
    );
    assert.equal(result.removedPixels, w * h - 36);
    assert.ok(result.transparentRatio > 0.7 && result.transparentRatio < 0.8);
  });

  it('handles empty dimensions gracefully without throwing', () => {
    const empty = new Uint8ClampedArray(0);
    const res = removeSolidBackgroundLocal(empty, 0, 0);
    assert.equal(res.removedPixels, 0);
    assert.equal(res.transparentRatio, 0);
  });
});

describe('aiPhotoLocal.enhancePortraitLocal', () => {
  it('sharpens edges and preserves alpha channel strictly', () => {
    const w = 10;
    const h = 10;
    const img = makeSolidRgba(w, h, 90, 90, 90, 210);
    // Bright vertical stripe to create an edge
    for (let y = 0; y < h; y++) {
      for (let x = 5; x < w; x++) {
        const idx = (y * w + x) * 4;
        img[idx] = 175;
        img[idx + 1] = 170;
        img[idx + 2] = 165;
        img[idx + 3] = 240;
      }
    }

    const res = enhancePortraitLocal(img, w, h, {
      strength: 0.9,
      contrastBoost: 0.25,
    });

    // Edge contrast between x=4 (dark) and x=5 (bright) should increase
    const origContrast = img[(5 * w + 5) * 4] - img[(5 * w + 4) * 4];
    const newContrast = res.pixels[(5 * w + 5) * 4] - res.pixels[(5 * w + 4) * 4];
    assert.ok(
      newContrast > origContrast,
      `expected edge contrast to increase (${newContrast} > ${origContrast})`
    );
    // Alpha preserved strictly
    assert.equal(res.pixels[(5 * w + 4) * 4 + 3], 210);
    assert.equal(res.pixels[(5 * w + 5) * 4 + 3], 240);
    assert.ok(res.meanLumaDelta > 0);
  });
});
