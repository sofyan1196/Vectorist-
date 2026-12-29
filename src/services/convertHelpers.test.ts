import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildConvertedFilename,
  buildMultiImagePdfBytes,
  buildSingleImagePdfBytes,
  computeResizeDimensions,
  computeSavingsPercent,
} from './convertHelpers';

describe('convertHelpers', () => {
  it('resizes oversized images while preserving aspect ratio and never upscales smaller ones', () => {
    const down = computeResizeDimensions(4000, 2000, 1000);
    assert.deepEqual(down, { width: 1000, height: 500, resized: true });

    const small = computeResizeDimensions(640, 480, 1000);
    assert.deepEqual(small, { width: 640, height: 480, resized: false });
  });

  it('builds safe converted filenames and savings percentages', () => {
    assert.equal(buildConvertedFilename('foto produk!.webp', 'png'), 'foto_produk.png');
    assert.equal(buildConvertedFilename('logo.png', 'jpeg'), 'logo.jpg');
    assert.equal(buildConvertedFilename('nota.jpg', 'pdf'), 'nota.pdf');
    assert.equal(computeSavingsPercent(1000, 350), 65);
    assert.equal(computeSavingsPercent(0, 100), 0);
  });

  it('generates valid PDF 1.4 single-page and multi-page byte streams', () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
    const single = buildSingleImagePdfBytes(fakeJpeg, 800, 600);
    const textSingle = new TextDecoder('latin1').decode(single);
    assert.ok(textSingle.startsWith('%PDF-1.4'));
    assert.ok(textSingle.includes('/Count 1'));
    assert.ok(textSingle.includes('/DCTDecode'));
    assert.ok(textSingle.trimEnd().endsWith('%%EOF'));

    const multi = buildMultiImagePdfBytes([
      { jpegBytes: fakeJpeg, widthPx: 800, heightPx: 600 },
      { jpegBytes: fakeJpeg, widthPx: 1200, heightPx: 1600 },
    ]);
    const textMulti = new TextDecoder('latin1').decode(multi);
    assert.ok(textMulti.includes('/Count 2'));
    assert.equal(buildMultiImagePdfBytes([]).length, 0);
  });
});
