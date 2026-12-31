import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import {
  ADAPTIVE_PREPROCESS_VERSION,
  buildAdaptiveCacheKeySegment,
  shouldAutoEnableAdaptivePreprocess,
} from './adaptivePreprocess';
import { optimizeSvg } from './exporters/svgOptimizer';
import { analyzeImage } from './imageAnalysis';
import { PipelineStageCache } from './stageCache';
import {
  inspectSvgSupport,
  rasterizeSvgWithSharp,
  evaluateSvgRoundTrip,
} from './svgRoundTrip';
import { DEFAULT_CONFIG, VectorizerConfig } from './types';
import { evaluateRasterComparison } from './validationMetrics';
import { vectorizeWithPipeline } from './vectorizer';
import { hydrateVectorDocumentFromSvg } from '../editor/svgHydrator';

function cloneConfig(): VectorizerConfig {
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as VectorizerConfig;
}

async function renderSvgRgba(svg: string, jpegQuality?: number, preserveAlpha = false) {
  let p = sharp(Buffer.from(svg));
  if (!preserveAlpha) {
    p = p.flatten({ background: '#FFFFFF' });
  }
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

const CLEAN_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" viewBox="0 0 240 240">
  <rect width="240" height="240" fill="#FFFFFF"/>
  <rect x="28" y="28" width="184" height="184" rx="28" fill="#1D4ED8"/>
  <circle cx="120" cy="120" r="56" fill="#FACC15"/>
  <circle cx="120" cy="120" r="24" fill="#1D4ED8"/>
</svg>`;

const SMALL_TEXT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="140" viewBox="0 0 320 140">
  <rect width="320" height="140" fill="#FFFFFF"/>
  <text x="18" y="62" font-family="DejaVu Sans, Arial, sans-serif" font-size="34" font-weight="700" fill="#111827">ABRO PDQ</text>
  <text x="18" y="108" font-family="DejaVu Sans, Arial, sans-serif" font-size="22" font-weight="700" fill="#B91C1C">08946 ABRO</text>
</svg>`;

const THIN_LINES_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="200" viewBox="0 0 240 200">
  <rect width="240" height="200" fill="#FFFFFF"/>
  <line x1="20" y1="30" x2="220" y2="30" stroke="#111827" stroke-width="1"/>
  <line x1="20" y1="60" x2="220" y2="170" stroke="#111827" stroke-width="1"/>
  <line x1="20" y1="170" x2="220" y2="60" stroke="#111827" stroke-width="1.2"/>
  <circle cx="120" cy="115" r="46" fill="none" stroke="#111827" stroke-width="1.2"/>
</svg>`;

const TRANSPARENT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="220" viewBox="0 0 220 220">
  <circle cx="110" cy="110" r="82" fill="#0EA5E9"/>
  <circle cx="110" cy="110" r="42" fill="#F97316"/>
  <rect x="96" y="34" width="28" height="32" rx="6" fill="#0F172A"/>
</svg>`;

const DETAILED_MASCOT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="280" height="280" viewBox="0 0 280 280">
  <rect width="280" height="280" fill="#FFFFFF"/>
  <circle cx="140" cy="148" r="96" fill="#F59E0B" stroke="#1F2937" stroke-width="8"/>
  <polygon points="62,82 88,24 118,74" fill="#F59E0B" stroke="#1F2937" stroke-width="7"/>
  <polygon points="218,82 192,24 162,74" fill="#F59E0B" stroke="#1F2937" stroke-width="7"/>
  <ellipse cx="140" cy="176" rx="58" ry="44" fill="#FEF3C7"/>
  <circle cx="104" cy="126" r="16" fill="#FFFFFF" stroke="#1F2937" stroke-width="4"/>
  <circle cx="176" cy="126" r="16" fill="#FFFFFF" stroke="#1F2937" stroke-width="4"/>
  <circle cx="106" cy="128" r="7" fill="#111827"/>
  <circle cx="174" cy="128" r="7" fill="#111827"/>
  <path d="M112 184 Q140 206 168 184" fill="none" stroke="#1F2937" stroke-width="5" stroke-linecap="round"/>
  <circle cx="74" cy="166" r="10" fill="#EF4444"/>
  <circle cx="206" cy="166" r="10" fill="#EF4444"/>
  <path d="M128 158 L152 158 L140 172 Z" fill="#1F2937"/>
</svg>`;

const NESTED_DISJOINT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="260" height="200" viewBox="0 0 260 200">
  <rect width="260" height="200" fill="#FFFFFF"/>
  <circle cx="80" cy="100" r="64" fill="#DC2626"/>
  <circle cx="80" cy="100" r="40" fill="#FFFFFF"/>
  <circle cx="80" cy="100" r="18" fill="#DC2626"/>
  <rect x="170" y="34" width="60" height="44" rx="8" fill="#DC2626"/>
  <rect x="170" y="102" width="60" height="60" rx="10" fill="#DC2626"/>
  <circle cx="200" cy="132" r="14" fill="#FFFFFF"/>
  <circle cx="200" cy="132" r="5" fill="#DC2626"/>
</svg>`;

test('auto-gating keeps clean logos, thin lines, transparent artwork, sharp text, and mascot on exact LEGACY path (0 drift)', async () => {
  const cases = [
    { name: 'clean_logo', svg: CLEAN_LOGO_SVG, preserveAlpha: false },
    { name: 'thin_lines', svg: THIN_LINES_SVG, preserveAlpha: false },
    { name: 'transparent_artwork', svg: TRANSPARENT_SVG, preserveAlpha: true },
    { name: 'sharp_small_text', svg: SMALL_TEXT_SVG, preserveAlpha: false },
    { name: 'detailed_mascot', svg: DETAILED_MASCOT_SVG, preserveAlpha: false },
  ];

  for (const tc of cases) {
    const img = await renderSvgRgba(tc.svg, undefined, tc.preserveAlpha);
    const analysis = analyzeImage(img.data, img.w, img.h, { channels: 4 });
    const decision = shouldAutoEnableAdaptivePreprocess(analysis);
    assert.equal(
      decision.enable,
      false,
      `${tc.name} (profile=${analysis.classification}) should stay on legacy, got enable=true (${decision.reason})`
    );

    const legacyCfg = cloneConfig();
    legacyCfg.processing.adaptive_preprocess = false;
    const autoCfg = cloneConfig();
    autoCfg.processing.adaptive_preprocess = 'auto';

    const legacyRes = vectorizeWithPipeline(img.data, img.w, img.h, legacyCfg);
    const autoRes = vectorizeWithPipeline(img.data, img.w, img.h, autoCfg);

    assert.equal(legacyRes.adaptivePreprocess, undefined);
    assert.ok(autoRes.adaptivePreprocess);
    assert.equal(autoRes.adaptivePreprocess.usedLegacyFallback, true);
    assert.equal(autoRes.adaptivePreprocess.modifiedPixelCount, 0);
    assert.equal(
      autoRes.svg,
      legacyRes.svg,
      `${tc.name}: auto mode SVG must be byte-identical to explicit legacy mode`
    );
    assert.equal(autoRes.stats.outputShapes, legacyRes.stats.outputShapes);
  }
});

test('auto-gating activates Stage 2C automatically on JPEG_LOGO and JPEG-degraded SMALL_TEXT', async () => {
  const cases = [
    { name: 'logo_jpeg70', svg: CLEAN_LOGO_SVG, q: 70 },
    { name: 'huruf_jpeg70', svg: SMALL_TEXT_SVG, q: 70 },
  ];

  for (const tc of cases) {
    const img = await renderSvgRgba(tc.svg, tc.q, false);
    const analysis = analyzeImage(img.data, img.w, img.h, { channels: 4 });
    const decision = shouldAutoEnableAdaptivePreprocess(analysis);
    assert.equal(
      decision.enable,
      true,
      `${tc.name} (profile=${analysis.classification}, jpeg=${analysis.compressionStatistics.jpegArtifactLikelihood.toFixed(2)}) should auto-enable 2C`
    );

    const autoCfg = cloneConfig();
    autoCfg.processing.adaptive_preprocess = 'auto';
    const autoRes = vectorizeWithPipeline(img.data, img.w, img.h, autoCfg);

    assert.ok(autoRes.adaptivePreprocess);
    assert.equal(autoRes.adaptivePreprocess.usedLegacyFallback, false);
    assert.ok(
      autoRes.adaptivePreprocess.appliedSteps.length > 0,
      `${tc.name} should record applied Stage 2C steps`
    );
    assert.ok(
      autoRes.adaptivePreprocess.modifiedPixelCount > 0,
      `${tc.name} should actually clean JPEG pixels`
    );
  }
});

test('s1Key and PipelineStageCache strictly isolate legacy, auto, and force-on modes', async () => {
  const kLegacy = buildAdaptiveCacheKeySegment(false);
  const kUndef = buildAdaptiveCacheKeySegment(undefined);
  const kAuto = buildAdaptiveCacheKeySegment('auto');
  const kOn = buildAdaptiveCacheKeySegment(true);

  assert.equal(kLegacy, 'ap:0');
  assert.equal(kUndef, 'ap:0');
  assert.ok(kAuto.startsWith(`ap:auto|v:${ADAPTIVE_PREPROCESS_VERSION}|`));
  assert.ok(kOn.startsWith(`ap:1|v:${ADAPTIVE_PREPROCESS_VERSION}|`));
  assert.notEqual(kLegacy, kAuto);
  assert.notEqual(kLegacy, kOn);
  assert.notEqual(kAuto, kOn);

  const img = await renderSvgRgba(CLEAN_LOGO_SVG, undefined, false);
  const cache = new PipelineStageCache();

  const run = (mode: boolean | 'auto' | undefined) => {
    const cfg = cloneConfig();
    cfg.processing.adaptive_preprocess = mode;
    return vectorizeWithPipeline(img.data, img.w, img.h, cfg, {
      cache,
      sourceKey: 'cache-isolation-test',
    });
  };

  const r1 = run(false);
  assert.equal(r1.stageReport?.cacheHits.preprocess, false);
  const r2 = run(false);
  assert.equal(r2.stageReport?.cacheHits.preprocess, true);

  // Switching false -> 'auto' must NOT hit stage1 cache
  const r3 = run('auto');
  assert.equal(r3.stageReport?.cacheHits.preprocess, false);
  assert.equal(r3.adaptivePreprocess?.usedLegacyFallback, true);
  const r4 = run('auto');
  assert.equal(r4.stageReport?.cacheHits.preprocess, true);

  // Switching 'auto' -> true must NOT hit stage1 cache
  const r5 = run(true);
  assert.equal(r5.stageReport?.cacheHits.preprocess, false);
  const r6 = run(true);
  assert.equal(r6.stageReport?.cacheHits.preprocess, true);

  // Switching true -> false must NOT hit stage1 cache
  const r7 = run(false);
  assert.equal(r7.stageReport?.cacheHits.preprocess, false);
});

test('compact_export reduces SVG size, preserves nested holes via evenodd, keeps default VectorDocument intact, and never embeds raster', async () => {
  assert.equal(DEFAULT_CONFIG.output.compact_export, undefined);

  const img = await renderSvgRgba(NESTED_DISJOINT_SVG, undefined, false);
  const stdCfg = cloneConfig();
  stdCfg.output.parameterized_shapes.flatten = true;
  const compactCfg = cloneConfig();
  compactCfg.output.parameterized_shapes.flatten = true;
  compactCfg.output.compact_export = true;

  const stdRes = vectorizeWithPipeline(img.data, img.w, img.h, stdCfg);
  const compactRes = vectorizeWithPipeline(img.data, img.w, img.h, compactCfg);

  // Standard output remains fully compatible with VectorDocument / svgHydrator
  assert.ok(stdRes.svg.includes('id="vector-shapes"'));
  assert.ok(stdRes.svg.includes('data-stacking="cutouts"'));
  const hydrated = hydrateVectorDocumentFromSvg(stdRes.svg, stdCfg);
  assert.ok(hydrated.result.shapes.length >= stdRes.shapes.length);

  // Compact export strips gap-filler, merges same-color cutout paths, adds evenodd, zero raster
  assert.ok(!compactRes.svg.includes('id="gap-filler"'));
  assert.equal(compactRes.gapFillerColors.length, 0);
  assert.ok(!/<image\b/i.test(compactRes.svg));
  assert.ok(!/data:image\//i.test(compactRes.svg));
  assert.ok(compactRes.svg.includes('fill-rule="evenodd"'));
  assert.ok(
    compactRes.stats.svgByteSize < stdRes.stats.svgByteSize,
    `Compact SVG (${compactRes.stats.svgByteSize}B) should be smaller than standard (${stdRes.stats.svgByteSize}B)`
  );

  const support = inspectSvgSupport(compactRes.svg);
  assert.equal(support.hasGapFiller, false);
  assert.equal(support.unsupportedSvgFeatures.length, 0);
  assert.ok(support.supportedPrimitives.path < (inspectSvgSupport(stdRes.svg).supportedPrimitives.path));

  // Verify visual round-trip parity between standard and compact SVGs
  const stdRaster = await rasterizeSvgWithSharp(stdRes.svg, img.w, img.h, {
    scale: 1,
    background: '#FFFFFF',
  });
  const compactRaster = await rasterizeSvgWithSharp(compactRes.svg, img.w, img.h, {
    scale: 1,
    background: '#FFFFFF',
  });
  const cmp = evaluateRasterComparison(stdRaster, compactRaster, img.w, img.h);
  assert.ok(
    cmp.geometryIoU >= 0.985,
    `Compact vs standard IoU should be >= 0.985, got ${cmp.geometryIoU.toFixed(4)}`
  );
  assert.ok(
    cmp.boundaryF1 >= 0.985,
    `Compact vs standard Boundary F1 should be >= 0.985, got ${cmp.boundaryF1.toFixed(4)}`
  );

  // Also verify optimizeSvg with omitGapFiller + mergeSameColorPaths produces valid smaller output
  const opt = optimizeSvg(stdRes.svg, {
    omitGapFiller: true,
    mergeSameColorPaths: true,
    stripEditorMetadata: true,
    minifyWhitespace: true,
  });
  assert.ok(opt.optimizedBytes < opt.originalBytes);
  assert.ok(!opt.svg.includes('id="gap-filler"'));
  assert.ok(opt.svg.includes('fill-rule="evenodd"'));
  assert.ok(!/<image\b/i.test(opt.svg));
  const optRaster = await rasterizeSvgWithSharp(opt.svg, img.w, img.h, {
    scale: 1,
    background: '#FFFFFF',
  });
  const optCmp = evaluateRasterComparison(stdRaster, optRaster, img.w, img.h);
  assert.ok(
    optCmp.geometryIoU >= 0.985,
    `optimizeSvg IoU should be >= 0.985, got ${optCmp.geometryIoU.toFixed(4)}`
  );
  assert.ok(
    optCmp.boundaryF1 >= 0.985,
    `optimizeSvg BF1 should be >= 0.985, got ${optCmp.boundaryF1.toFixed(4)}`
  );

  // Native primitives stay intact when flatten=false
  const primCfg = cloneConfig();
  primCfg.output.parameterized_shapes.flatten = false;
  primCfg.output.compact_export = true;
  const primRes = vectorizeWithPipeline(img.data, img.w, img.h, primCfg);
  const primSupport = inspectSvgSupport(primRes.svg);
  assert.ok(primSupport.supportedPrimitives.circle + primSupport.supportedPrimitives.rect >= 1);

  // Safety: stacked SVG must NOT be path-merged by optimizeSvg
  const stackedSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><g id="vector-shapes" data-stacking="stacked"><path d="M0 0L50 0L50 50L0 50Z" fill="#FF0000" /><path d="M20 20L70 20L70 70L20 70Z" fill="#FF0000" /></g></svg>`;
  const stackedOpt = optimizeSvg(stackedSvg, { mergeSameColorPaths: true });
  assert.equal(inspectSvgSupport(stackedOpt.svg).supportedPrimitives.path, 2);
  assert.ok(!stackedOpt.svg.includes('fill-rule="evenodd"'));

  // Standard round-trip check on compact_export result with gap-filler omitted
  const rt = await evaluateSvgRoundTrip(compactRes, {
    background: '#FFFFFF',
    minIoU: 0.95,
    minBoundaryF1: 0.95,
    maxMeanDeltaE2000: 2.0,
  });
  assert.equal(rt.support.hasGapFiller, false);
  assert.ok(
    rt.metrics.geometryIoU >= 0.95,
    `compact round-trip IoU=${rt.metrics.geometryIoU.toFixed(4)}`
  );
  assert.ok(
    rt.metrics.boundaryF1 >= 0.95,
    `compact round-trip BF1=${rt.metrics.boundaryF1.toFixed(4)}`
  );
});
