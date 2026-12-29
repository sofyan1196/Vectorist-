import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import {
  classifyPhase11Readiness,
  inspectGroundTruthSvg,
  parseSvgDimensions,
  RealWorldManifest,
  RealWorldSample,
  resolveDatasetFile,
  validateManifest,
} from './realworldValidator';
import { runRealWorldBenchmark } from './realworld';

function createTempDataset(t: test.TestContext): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'naysoft-rw-test-'));
  for (const sub of ['logos', 'typography', 'dtf', 'illustrations', 'difficult-inputs', 'references']) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
}

function makeSample(overrides: Partial<RealWorldSample> = {}): RealWorldSample {
  return {
    sample_id: 'rw_logo_001',
    category: 'logos',
    raster_file: 'logos/rw_logo_001.png',
    ground_truth_svg: 'references/rw_logo_001.svg',
    original_width: 120,
    original_height: 80,
    raster_format: 'png',
    source_type: 'unit_test_fixture',
    transparency: false,
    color_count_estimate: 2,
    complexity: 'low',
    notes: 'Fixture pengujian validator lokal.',
    validation_status: 'VALID',
    ...overrides,
  };
}

function writeManifest(dir: string, samples: RealWorldSample[], target = 20): string {
  const manifest: RealWorldManifest = {
    schema_version: '1.1.0',
    dataset_name: 'temp-validator-fixture',
    target_valid_pairs: target,
    categories: ['logos', 'typography', 'dtf', 'illustrations', 'difficult-inputs'],
    samples,
  };
  const p = path.join(dir, 'manifest.json');
  fs.writeFileSync(p, JSON.stringify(manifest, null, 2), 'utf8');
  return p;
}

const VALID_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80">` +
  `<rect width="120" height="80" fill="#FFFFFF"/>` +
  `<circle cx="60" cy="40" r="26" fill="#1E3A8A"/>` +
  `<circle cx="60" cy="40" r="10" fill="#FFFFFF"/>` +
  `</svg>`;

const TRANSPARENT_SVG =
  `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80" viewBox="0 0 120 80">` +
  `<circle cx="60" cy="40" r="26" fill="#DC2626"/>` +
  `</svg>`;

async function writePngFromSvg(svg: string, outPath: string, transparent = false) {
  let pipe = sharp(Buffer.from(svg));
  if (!transparent) pipe = pipe.flatten({ background: '#FFFFFF' });
  await pipe.png().toFile(outPath);
}

test('empty production manifest loads cleanly and reports CONDITIONAL — INSUFFICIENT REAL-WORLD DATASET', async () => {
  const manifestPath = path.resolve('bench/datasets/real-world/manifest.json');
  const report = await validateManifest(manifestPath);
  assert.equal(report.total_samples, 0);
  assert.equal(report.valid_count, 0);
  assert.equal(report.needs_review_count, 0);
  assert.equal(report.invalid_count, 0);
  assert.equal(report.phase11_status, 'CONDITIONAL');
  assert.equal(report.phase11_status_label, 'CONDITIONAL — INSUFFICIENT REAL-WORLD DATASET');
  assert.equal(report.category_distribution.logos.total, 0);
  assert.equal(report.category_distribution.typography.total, 0);
  assert.equal(report.category_distribution.dtf.total, 0);
  assert.equal(report.category_distribution.illustrations.total, 0);
  assert.equal(report.category_distribution['difficult-inputs'].total, 0);
});

test('readiness classification requires at least 20 valid pairs for PASS', () => {
  assert.equal(classifyPhase11Readiness(0, 20).status, 'CONDITIONAL');
  assert.equal(classifyPhase11Readiness(19, 20).status, 'CONDITIONAL');
  assert.equal(classifyPhase11Readiness(20, 20).status, 'PASS');
  assert.equal(classifyPhase11Readiness(25, 20).status, 'PASS');
});

test('parseSvgDimensions and inspectGroundTruthSvg flag valid, review, and invalid SVG features', () => {
  const dims = parseSvgDimensions(VALID_SVG);
  assert.equal(dims.hasViewBox, true);
  assert.equal(dims.viewBoxValid, true);
  assert.equal(dims.effectiveWidth, 120);
  assert.equal(dims.effectiveHeight, 80);

  const ok = inspectGroundTruthSvg(VALID_SVG);
  assert.deepEqual(ok.invalidFeatures, []);
  assert.deepEqual(ok.reviewFeatures, []);
  assert.equal(ok.hasOpaqueBackgroundRect, true);

  const external = inspectGroundTruthSvg(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><image href="https://example.com/a.png" width="100" height="100"/></svg>`
  );
  assert.ok(external.invalidFeatures.includes('external_references'));
  assert.ok(external.reviewFeatures.includes('embedded_image'));

  const noViewBox = inspectGroundTruthSvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="50" height="50" fill="#000"/></svg>`
  );
  assert.ok(noViewBox.invalidFeatures.includes('missing_or_invalid_viewBox'));

  const complex = inspectGroundTruthSvg(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">` +
      `<defs><linearGradient id="g"/><filter id="f"/><clipPath id="c"/><mask id="m"/></defs>` +
      `<text x="10" y="20" font-family="Arial">ABC</text>` +
      `<rect width="50" height="50" fill="url(#g)"/>` +
      `</svg>`
  );
  assert.ok(complex.reviewFeatures.includes('text_objects'));
  assert.ok(complex.reviewFeatures.includes('gradients'));
  assert.ok(complex.reviewFeatures.includes('filters'));
  assert.ok(complex.reviewFeatures.includes('clipping_paths'));
  assert.ok(complex.reviewFeatures.includes('masks'));
});

test('resolveDatasetFile blocks path traversal and absolute paths', () => {
  const root = path.resolve('/tmp/sample-root');
  assert.equal(resolveDatasetFile(root, '../../etc/passwd'), null);
  assert.equal(resolveDatasetFile(root, '/etc/passwd'), null);
  assert.ok(resolveDatasetFile(root, 'logos/rw_logo_001.png')?.startsWith(root));
});

test('validateManifest detects VALID, NEEDS_REVIEW, INVALID, duplicates, aspect ratio drift, transparency mismatch, and privacy warnings', async (t) => {
  const dir = createTempDataset(t);

  // 1. Valid pair
  await writePngFromSvg(VALID_SVG, path.join(dir, 'logos/rw_logo_001.png'));
  fs.writeFileSync(path.join(dir, 'references/rw_logo_001.svg'), VALID_SVG);

  // 2. Duplicate pair of rw_logo_001
  await writePngFromSvg(VALID_SVG, path.join(dir, 'logos/rw_logo_dup.png'));
  fs.writeFileSync(path.join(dir, 'references/rw_logo_dup.svg'), VALID_SVG);

  // 3. Aspect ratio mismatch (>5% -> INVALID)
  await writePngFromSvg(VALID_SVG, path.join(dir, 'logos/rw_logo_ar.png'));
  const wrongArSvg = VALID_SVG.replace('viewBox="0 0 120 80"', 'viewBox="0 0 120 120"');
  fs.writeFileSync(path.join(dir, 'references/rw_logo_ar.svg'), wrongArSvg);

  // 4. Transparency mismatch (manifest says opaque, raster has alpha -> NEEDS_REVIEW)
  await writePngFromSvg(TRANSPARENT_SVG, path.join(dir, 'dtf/rw_dtf_001.png'), true);
  fs.writeFileSync(path.join(dir, 'references/rw_dtf_001.svg'), TRANSPARENT_SVG);

  // 5. Privacy warning in notes -> NEEDS_REVIEW
  await writePngFromSvg(TRANSPARENT_SVG, path.join(dir, 'typography/rw_typo_001.png'), true);
  const altSvg = TRANSPARENT_SVG.replace('#DC2626', '#059669');
  fs.writeFileSync(path.join(dir, 'references/rw_typo_001.svg'), altSvg);

  // 6. Traversal path -> INVALID
  const manifestPath = writeManifest(dir, [
    makeSample(),
    makeSample({
      sample_id: 'rw_logo_dup',
      raster_file: 'logos/rw_logo_dup.png',
      ground_truth_svg: 'references/rw_logo_dup.svg',
    }),
    makeSample({
      sample_id: 'rw_logo_ar',
      raster_file: 'logos/rw_logo_ar.png',
      ground_truth_svg: 'references/rw_logo_ar.svg',
    }),
    makeSample({
      sample_id: 'rw_dtf_001',
      category: 'dtf',
      raster_file: 'dtf/rw_dtf_001.png',
      ground_truth_svg: 'references/rw_dtf_001.svg',
      transparency: false,
    }),
    makeSample({
      sample_id: 'rw_typo_001',
      category: 'typography',
      raster_file: 'typography/rw_typo_001.png',
      ground_truth_svg: 'references/rw_typo_001.svg',
      transparency: true,
      notes: 'Kirim dari pelanggan@example.com nomor +6281234567890',
    }),
    makeSample({
      sample_id: 'rw_bad_path',
      raster_file: '../../outside.png',
      ground_truth_svg: 'references/rw_logo_001.svg',
    }),
  ]);

  const report = await validateManifest(manifestPath);
  const byId = new Map(report.results.map((r) => [r.sample_id, r]));

  assert.equal(byId.get('rw_logo_001')?.computed_status, 'VALID');
  assert.equal(byId.get('rw_logo_dup')?.computed_status, 'INVALID');
  assert.ok(byId.get('rw_logo_dup')?.reasons.some((x) => x.startsWith('duplicate_pair_of:')));
  assert.equal(byId.get('rw_logo_ar')?.computed_status, 'INVALID');
  assert.ok(byId.get('rw_logo_ar')?.reasons.some((x) => x.startsWith('aspect_ratio_mismatch:')));
  assert.equal(byId.get('rw_dtf_001')?.computed_status, 'NEEDS_REVIEW');
  assert.ok(byId.get('rw_dtf_001')?.warnings.some((x) => x.startsWith('transparency_mismatch:')));
  assert.equal(byId.get('rw_typo_001')?.computed_status, 'NEEDS_REVIEW');
  assert.ok((byId.get('rw_typo_001')?.privacy_warnings.length ?? 0) >= 2);
  assert.equal(byId.get('rw_bad_path')?.computed_status, 'INVALID');
  assert.ok(byId.get('rw_bad_path')?.reasons.includes('unsafe_or_invalid_raster_path'));
  assert.equal(report.valid_count, 1);
  assert.equal(report.needs_review_count, 2);
  assert.equal(report.invalid_count, 3);
  assert.equal(report.phase11_status, 'CONDITIONAL');
});

test('runRealWorldBenchmark evaluates only VALID pairs across LEGACY, STAGE_2B, and STAGE_2C and aggregates per category', async (t) => {
  const dir = createTempDataset(t);
  await writePngFromSvg(VALID_SVG, path.join(dir, 'logos/rw_logo_001.png'));
  fs.writeFileSync(path.join(dir, 'references/rw_logo_001.svg'), VALID_SVG);

  const manifestPath = writeManifest(dir, [
    makeSample(),
    makeSample({
      sample_id: 'rw_missing_001',
      raster_file: 'logos/does_not_exist.png',
      ground_truth_svg: 'references/missing.svg',
    }),
  ]);

  const res = await runRealWorldBenchmark(manifestPath, { evalScale: 1 });
  assert.equal(res.validation.valid_count, 1);
  assert.equal(res.validation.invalid_count, 1);
  assert.equal(res.excluded_samples.length, 1);
  assert.equal(res.excluded_samples[0].sample_id, 'rw_missing_001');
  assert.equal(res.rows.length, 3); // LEGACY, STAGE_2B, STAGE_2C
  assert.equal(res.category_aggregates.length, 3);
  for (const row of res.rows) {
    assert.equal(row.ok, true);
    assert.ok(row.iou > 0.9);
    assert.ok(Number.isFinite(row.mean_delta_e2000));
    assert.ok(Number.isFinite(row.runtime_ms));
    assert.ok(row.svg_kb > 0);
  }
});
