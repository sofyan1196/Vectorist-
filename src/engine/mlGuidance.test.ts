import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeGuidanceMapsSignature,
  normalizeMlGuidanceMaps,
  PipelineStageCache,
} from './stageCache';
import { DEFAULT_CONFIG, type MlGuidanceMaps, type VectorizerConfig } from './types';
import { vectorizeWithPipeline } from './vectorizer';
import {
  MAX_ML_MAP_BASE64_CHARS,
  validateGuidanceMapPngBase64,
  validateMlGuidancePayload,
} from '../services/mlStatusHelpers';

function makeAntiAliasedShape(w: number, h: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      // Softly anti-aliased chamfered diamond-like polygon so corners & AA edges are responsive
      const dx = Math.abs(x - w * 0.5) / (w * 0.34);
      const dy = Math.abs(y - h * 0.5) / (h * 0.34);
      const dist = Math.pow(Math.pow(dx, 1.35) + Math.pow(dy, 1.35), 1 / 1.35);
      const alpha = Math.max(0, Math.min(1, (1.0 - dist) * 14));
      data[idx] = Math.round(25 * alpha + 255 * (1 - alpha));
      data[idx + 1] = Math.round(58 * alpha + 255 * (1 - alpha));
      data[idx + 2] = Math.round(138 * alpha + 255 * (1 - alpha));
      data[idx + 3] = 255;
    }
  }
  return data;
}

function makeConfig(): VectorizerConfig {
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as VectorizerConfig;
}

// Valid minimal 1x1 PNG encoded in base64 (starts with PNG magic header 89 50 4E 47 0D 0A 1A 0A)
const VALID_1X1_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('without guidanceMaps output SVG is deterministic and byte-identical', () => {
  const w = 96;
  const h = 96;
  const img = makeAntiAliasedShape(w, h);
  const cfg = makeConfig();

  const baseA = vectorizeWithPipeline(img, w, h, cfg);
  const baseB = vectorizeWithPipeline(img, w, h, cfg, { guidanceMaps: undefined });

  assert.equal(baseA.svg, baseB.svg);
  assert.equal(baseA.dxf, baseB.dxf);
  assert.equal(baseA.stats.sharpCorners, baseB.stats.sharpCorners);
  assert.equal(baseA.topologyReport?.isValid, true);
  assert.equal(computeGuidanceMapsSignature(undefined), 'none');
});

test('synthetic MlGuidanceMaps (edgeProb/cornerProb) produces measurable finite geometry changes without topology errors', () => {
  const w = 96;
  const h = 96;
  const img = makeAntiAliasedShape(w, h);
  const cfg = makeConfig();

  const baseline = vectorizeWithPipeline(img, w, h, cfg);

  // Synthetic edgeProb (high along diagonal edges) and cornerProb (hotspots at cardinal tips)
  const edgeProb = new Uint8Array(w * h);
  const cornerProb = new Uint8Array(w * h);
  const tips = [
    [Math.round(w * 0.5), Math.round(h * 0.16)],
    [Math.round(w * 0.5), Math.round(h * 0.84)],
    [Math.round(w * 0.16), Math.round(h * 0.5)],
    [Math.round(w * 0.84), Math.round(h * 0.5)],
  ];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const dx = Math.abs(x - w * 0.5) / (w * 0.34);
      const dy = Math.abs(y - h * 0.5) / (h * 0.34);
      const dist = Math.pow(Math.pow(dx, 1.35) + Math.pow(dy, 1.35), 1 / 1.35);
      // Strong contrast between edge probability=255 near contour and low elsewhere
      edgeProb[i] = Math.abs(dist - 1.0) < 0.18 ? 255 : 0;
      let maxCorner = 0;
      for (const [tx, ty] of tips) {
        const d = Math.hypot(x - tx, y - ty);
        if (d < 8) {
          maxCorner = Math.max(maxCorner, Math.round((1 - d / 8) * 255));
        }
      }
      cornerProb[i] = maxCorner;
    }
  }

  const guided = vectorizeWithPipeline(img, w, h, cfg, {
    guidanceMaps: { width: w, height: h, edgeProb, cornerProb },
  });

  assert.equal(guided.topologyReport?.isValid, true);
  assert.ok(!guided.svg.includes('NaN') && !guided.svg.includes('Infinity'));
  assert.ok(guided.shapes.length > 0);
  // Either the SVG geometry, corner count, or smooth nodes must measurably respond to guidance
  const changed =
    guided.svg !== baseline.svg ||
    guided.stats.sharpCorners !== baseline.stats.sharpCorners ||
    guided.stats.smoothNodes !== baseline.stats.smoothNodes;
  assert.equal(changed, true, 'Expected synthetic edgeProb/cornerProb guidance to measurably adjust geometry');
});

test('invalid or mismatched MlGuidanceMaps fall back safely to byte-identical local path', () => {
  const w = 64;
  const h = 64;
  const img = makeAntiAliasedShape(w, h);
  const cfg = makeConfig();
  const baseline = vectorizeWithPipeline(img, w, h, cfg);

  const badMaps: MlGuidanceMaps[] = [
    { width: 0, height: h, edgeProb: new Uint8Array(0) },
    { width: w, height: -4, cornerProb: new Uint8Array(w * 4) },
    { width: w, height: h, edgeProb: new Uint8Array(10) }, // wrong length
    { width: w, height: h }, // no planes
    {
      width: w,
      height: h,
      segMask: 'corrupt' as unknown as Uint8Array,
    },
  ];

  for (const bad of badMaps) {
    assert.equal(normalizeMlGuidanceMaps(bad), null);
    assert.equal(computeGuidanceMapsSignature(bad), 'none');
    const res = vectorizeWithPipeline(img, w, h, cfg, { guidanceMaps: bad });
    assert.equal(res.svg, baseline.svg);
    assert.equal(res.topologyReport?.isValid, true);
  }
});

test('Stage 3 and Stage 4 cache keys isolate no-map, map A, and map B while keeping Stage 1/2 hits', () => {
  const w = 64;
  const h = 64;
  const img = makeAntiAliasedShape(w, h);
  const cfg = makeConfig();
  const cache = new PipelineStageCache();

  const mapA: MlGuidanceMaps = {
    width: w,
    height: h,
    edgeProb: new Uint8Array(w * h).fill(32),
  };
  const mapB: MlGuidanceMaps = {
    width: w,
    height: h,
    edgeProb: new Uint8Array(w * h).fill(224),
  };

  assert.notEqual(
    computeGuidanceMapsSignature(null),
    computeGuidanceMapsSignature(mapA)
  );
  assert.notEqual(
    computeGuidanceMapsSignature(mapA),
    computeGuidanceMapsSignature(mapB)
  );

  // 1. Cold run without maps
  const r0 = vectorizeWithPipeline(img, w, h, cfg, { cache });
  assert.equal(r0.stageReport?.cacheHits.planar_graph, false);
  assert.equal(r0.stageReport?.cacheHits.curve_fitting, false);

  // 2. Run with mapA -> Stage 1 & 2 hit, Stage 3 & 4 miss (isolated!)
  const rA1 = vectorizeWithPipeline(img, w, h, cfg, { cache, guidanceMaps: mapA });
  assert.equal(rA1.stageReport?.cacheHits.preprocess, true);
  assert.equal(rA1.stageReport?.cacheHits.quantize, true);
  assert.equal(rA1.stageReport?.cacheHits.planar_graph, false);
  assert.equal(rA1.stageReport?.cacheHits.curve_fitting, false);

  // 3. Repeat mapA -> Stage 1, 2, 3, 4 all hit
  const rA2 = vectorizeWithPipeline(img, w, h, cfg, { cache, guidanceMaps: mapA });
  assert.equal(rA2.stageReport?.cacheHits.planar_graph, true);
  assert.equal(rA2.stageReport?.cacheHits.curve_fitting, true);
  assert.equal(rA2.svg, rA1.svg);

  // 4. Switch to mapB -> Stage 3 & 4 invalidate again
  const rB = vectorizeWithPipeline(img, w, h, cfg, { cache, guidanceMaps: mapB });
  assert.equal(rB.stageReport?.cacheHits.preprocess, true);
  assert.equal(rB.stageReport?.cacheHits.quantize, true);
  assert.equal(rB.stageReport?.cacheHits.planar_graph, false);
  assert.equal(rB.stageReport?.cacheHits.curve_fitting, false);
  assert.notEqual(rA1.svg, rB.svg);

  // 5. Switch back to no-map -> Stage 3 & 4 invalidate cleanly and match baseline
  const rBack = vectorizeWithPipeline(img, w, h, cfg, { cache });
  assert.equal(rBack.stageReport?.cacheHits.planar_graph, false);
  assert.equal(rBack.stageReport?.cacheHits.curve_fitting, false);
  assert.equal(rBack.svg, r0.svg);
});

test('validateGuidanceMapPngBase64 and validateMlGuidancePayload enforce strict PNG/size/dimension bounds', () => {
  assert.equal(validateGuidanceMapPngBase64(VALID_1X1_PNG_BASE64), VALID_1X1_PNG_BASE64);
  assert.equal(validateGuidanceMapPngBase64('not-valid-base64!@#$'), null);
  assert.equal(validateGuidanceMapPngBase64('QUJDREVGR0hJSktMTU5PUA=='), null); // valid base64, NOT PNG magic
  assert.equal(validateGuidanceMapPngBase64('data:image/png;base64,' + VALID_1X1_PNG_BASE64), null); // raw only
  assert.equal(validateGuidanceMapPngBase64('A'.repeat(MAX_ML_MAP_BASE64_CHARS + 4)), null);
  assert.equal(validateGuidanceMapPngBase64(null), null);

  const rawPayload = {
    width: 64,
    height: 48,
    mask_png_base64: VALID_1X1_PNG_BASE64,
    edge_png_base64: VALID_1X1_PNG_BASE64,
    corner_png_base64: 'INVALID_BYTES',
  };

  // Ignored when returnMapsRequested is false
  assert.deepEqual(validateMlGuidancePayload(rawPayload, false), {});

  // Accepts valid PNG maps, drops invalid corner map safely
  assert.deepEqual(validateMlGuidancePayload(rawPayload, true), {
    mapWidth: 64,
    mapHeight: 48,
    maskPngBase64: VALID_1X1_PNG_BASE64,
    edgePngBase64: VALID_1X1_PNG_BASE64,
  });

  // Drops all maps when dimensions are invalid or exceed bound
  assert.deepEqual(
    validateMlGuidancePayload({ ...rawPayload, width: 0 }, true),
    {}
  );
  assert.deepEqual(
    validateMlGuidancePayload({ ...rawPayload, height: 99999 }, true),
    {}
  );
});
