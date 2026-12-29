import test from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import {
  buildBatchArchiveFilename,
  buildBatchSummaryCsv,
  buildBatchZipBytes,
  canUseBatchVectorFormat,
  encodeUtf8,
  formatFileSize,
  getBatchFileLimit,
  sanitizeZipEntryName,
} from './batchHelpers';

test('getBatchFileLimit returns plan-tier limits and honors unlimited override', () => {
  assert.equal(getBatchFileLimit(null, false), 3);
  assert.equal(getBatchFileLimit('free', false), 3);
  assert.equal(getBatchFileLimit('pro', false), 15);
  assert.equal(getBatchFileLimit('studio', false), 50);
  assert.equal(getBatchFileLimit('free', true), 50);
});

test('canUseBatchVectorFormat gates EPS/PDF/DXF to Pro, Studio, or Unlimited', () => {
  assert.equal(canUseBatchVectorFormat('svg', 'free', false), true);
  assert.equal(canUseBatchVectorFormat('eps', 'free', false), false);
  assert.equal(canUseBatchVectorFormat('pdf', 'free', false), false);
  assert.equal(canUseBatchVectorFormat('dxf', 'free', false), false);
  assert.equal(canUseBatchVectorFormat('dxf', 'pro', false), true);
  assert.equal(canUseBatchVectorFormat('pdf', 'studio', false), true);
  assert.equal(canUseBatchVectorFormat('eps', 'free', true), true);
});

test('sanitizeZipEntryName blocks traversal, strips unsafe chars, and deduplicates', () => {
  const used = new Set<string>();
  assert.equal(
    sanitizeZipEntryName('../../etc/Logo Toko #1!.png', 'svg', used),
    'Logo-Toko-1.svg'
  );
  assert.equal(
    sanitizeZipEntryName('C:\\folder\\Logo Toko #1!.png', 'svg', used),
    'Logo-Toko-1-2.svg'
  );
  assert.equal(sanitizeZipEntryName('....', 'dxf', used), 'gambar.dxf');
  assert.equal(sanitizeZipEntryName('....', 'dxf', used), 'gambar-2.dxf');
});

test('buildBatchZipBytes round-trips entries cleanly through unzipSync', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"></svg>';
  const zipBytes = buildBatchZipBytes([
    { filename: 'emblem.svg', data: encodeUtf8(svg) },
    { filename: 'pixel.png', data: new Uint8Array([137, 80, 78, 71]), store: true },
  ]);
  const extracted = unzipSync(zipBytes);
  assert.deepEqual(Object.keys(extracted).sort(), ['emblem.svg', 'pixel.png']);
  assert.equal(strFromU8(extracted['emblem.svg']), svg);
  assert.deepEqual(Array.from(extracted['pixel.png']), [137, 80, 78, 71]);
});

test('buildBatchSummaryCsv escapes commas, quotes, and formula prefixes', () => {
  const csv = buildBatchSummaryCsv([
    {
      sourceName: '=HYPERLINK("x")',
      mode: 'trace',
      status: 'done',
      outputs: ['a.svg', 'a.dxf'],
      detail: '12 bentuk, 4 warna',
      durationMs: 123.7,
      totalOutputBytes: 4096,
    },
  ]);
  assert.match(csv, /"'=HYPERLINK\(""x""\)"/);
  assert.match(csv, /"12 bentuk, 4 warna"/);
  assert.match(csv, /,124,4096/);
});

test('formatFileSize and buildBatchArchiveFilename format cleanly', () => {
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(2 * 1024 * 1024), '2.00 MB');
  assert.equal(
    buildBatchArchiveFilename('trace', new Date(2026, 11, 29, 8, 5)),
    'naysoft-batch-trace-20261229-0805.zip'
  );
});
