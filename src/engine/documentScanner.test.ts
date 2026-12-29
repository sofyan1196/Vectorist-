import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyScanFilter,
  defaultDocumentQuad,
  estimateQuadOutputSize,
  warpPerspectiveRgba,
} from './documentScanner';

describe('documentScanner', () => {
  it('straightens a full-frame identity quad preserving pixel colors', () => {
    const w = 8;
    const h = 8;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        src[idx] = x * 30;
        src[idx + 1] = y * 30;
        src[idx + 2] = 120;
        src[idx + 3] = 255;
      }
    }
    const warped = warpPerspectiveRgba(
      src,
      w,
      h,
      defaultDocumentQuad(0),
      w,
      h
    );
    const sampleIdx = (3 * w + 5) * 4;
    assert.equal(warped[sampleIdx], 150);
    assert.equal(warped[sampleIdx + 1], 90);
    assert.equal(warped[sampleIdx + 2], 120);
    assert.equal(warped[sampleIdx + 3], 255);
  });

  it('estimates aspect-preserving output dimensions from a quad', () => {
    const size = estimateQuadOutputSize(defaultDocumentQuad(0.1), 1000, 500, 1200);
    assert.equal(size.width, 800);
    assert.equal(size.height, 400);
  });

  it('whitened shadowy paper background while keeping dark ink crisp in bw_crisp mode', () => {
    const w = 24;
    const h = 24;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // Uneven shadow gradient from dark left (110) to bright right (220)
        const paper = Math.round(110 + (x / (w - 1)) * 110);
        const idx = (y * w + x) * 4;
        const isInk = y >= 10 && y <= 13 && x >= 4 && x <= 19;
        const val = isInk ? 30 : paper;
        src[idx] = val;
        src[idx + 1] = val;
        src[idx + 2] = val;
        src[idx + 3] = 255;
      }
    }
    const cleaned = applyScanFilter(src, w, h, 'bw_crisp', 0.8);
    // Paper on shadowed left becomes white
    assert.equal(cleaned[(2 * w + 2) * 4], 255);
    // Dark ink stays dark
    assert.ok(cleaned[(11 * w + 6) * 4] < 80);
  });
});
