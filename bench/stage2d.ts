/**
 * Phase 1 — Stage 2D: Comprehensive Accuracy Validation & Acceptance Benchmark
 *
 * Strictly read-only against all production modules and existing datasets.
 * Evaluates:
 *   1. Three-mode validation (LEGACY vs STAGE_2B vs STAGE_2C) across 10 datasets.
 *   2. Thin-line stress test (0.6 / 0.8 / 1.0 / 1.2 / 1.5 px across horizontal,
 *      vertical, diagonal, curved, intersecting, and isolated geometries).
 *   3. Typography & counter preservation stress test (A, B, D, O, P, R, Q; small,
 *      bold, thin, JPEG70 ringing, low-resolution lettering).
 *   4. Determinism, buffer immutability, cache isolation, alpha safety, sharpening
 *      [min3x3, max3x3] overshoot guard, cancellation, and repeated-run runtime/memory.
 *   5. Separate real-world diagnostic probe on local workspace assets (NO ground-truth
 *      SVGs exist; reported strictly as structural diagnostics, never accuracy claims).
 *
 * Run: npx tsx bench/stage2d.ts
 */
import fs from 'node:fs';
import sharp from 'sharp';
import {
  ADAPTIVE_PREPROCESS_VERSION,
  adaptivePreprocessRaster,
  buildAdaptiveCacheKeySegment,
} from '../src/engine/adaptivePreprocess';
import { analyzeImage } from '../src/engine/imageAnalysis';
import { applyQualityPreset } from '../src/engine/presets';
import { JobCancelledError, PipelineStageCache } from '../src/engine/stageCache';
import { DEFAULT_CONFIG, VectorizerConfig } from '../src/engine/types';
import {
  evaluateRasterComparison,
  evaluateReconstructionAccuracy,
} from '../src/engine/validationMetrics';
import { vectorizeWithPipeline } from '../src/engine/vectorizer';

type Mode = 'LEGACY' | 'STAGE_2B' | 'STAGE_2C';
const MODES: readonly Mode[] = ['LEGACY', 'STAGE_2B', 'STAGE_2C'];

const W = 600;
const H = 400;
const REF = 4;

const wrapSvg = (body: string, w = W, h = H, bg = '#FFFFFF') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${
    bg === 'none' ? '' : `<rect width="${w}" height="${h}" fill="${bg}"/>`
  }${body}</svg>`;

const txt = (
  x: number,
  y: number,
  size: number,
  fill: string,
  t: string,
  family = 'DejaVu Sans',
  weight = 'normal'
) =>
  `<text x="${x}" y="${y}" font-family="${family}" font-weight="${weight}" font-size="${size}" fill="${fill}">${t}</text>`;

// ---------------------------------------------------------------------------
// Exact same 10 datasets as Stage 2C (read-only copy; source files untouched)
// ---------------------------------------------------------------------------
const LOGO_SVG = wrapSvg(
  `<circle cx="150" cy="160" r="112" fill="#1E3A8A"/><circle cx="150" cy="160" r="88" fill="#F59E0B"/>` +
    `<path d="M150 90C190 120 205 165 150 232C95 165 110 120 150 90Z" fill="#FFFFFF"/>` +
    txt(285, 150, 56, '#1E3A8A', 'NAYSOFT', 'DejaVu Sans', 'bold') +
    txt(288, 195, 26, '#B91C1C', 'Tracing Vectori', 'DejaVu Serif') +
    txt(288, 228, 15, '#111111', 'percetakan dan sablon sejak 2026')
);

const HURUF_SVG = wrapSvg(
  txt(30, 100, 64, '#111111', 'Rajawali &amp; Co', 'DejaVu Serif', 'bold') +
    txt(30, 180, 40, '#065F46', 'Kopi Robusta Asli', 'DejaVu Serif') +
    txt(30, 240, 24, '#111111', 'Jl. Kalimantan No. 37 - Jember') +
    txt(30, 290, 16, '#111111', 'Buka setiap hari 08.00 - 21.00 WIB')
);

const SMALL_TEXT_SVG = wrapSvg(
  `<text x="40" y="200" font-family="DejaVu Sans" font-size="30" fill="#143C2D">Jember sejak 2026</text>` +
    `<text x="40" y="260" font-family="DejaVu Sans" font-size="22" fill="#111111">ABDPQR Oabdeg 123</text>`
);

const THIN_LINES_SVG = wrapSvg(
  `<path d="M40 50.3L560 72.3" stroke="#111111" stroke-width="0.6"/>` +
    `<path d="M40 125.3L560 147.3" stroke="#111111" stroke-width="1"/>` +
    `<path d="M40 200.3L560 222.3" stroke="#111111" stroke-width="1.5"/>` +
    `<path d="M90 340L290 250" stroke="#1E3A8A" stroke-width="1"/>` +
    `<path d="M320 250L520 340" stroke="#B91C1C" stroke-width="0.8"/>`
);

const NEAR_WHITE_SVG = wrapSvg(
  `<rect x="60" y="60" width="220" height="280" rx="24" fill="#F5F0E1"/>` +
    `<rect x="320" y="60" width="220" height="280" rx="24" fill="#E5E7EB"/>` +
    `<circle cx="170" cy="200" r="56" fill="#1E3A8A"/>` +
    `<circle cx="430" cy="200" r="56" fill="#DC2626"/>`
);

const TRANSPARENT_SVG = wrapSvg(
  `<circle cx="200" cy="200" r="120" fill="#C4186C"/>` +
    `<circle cx="380" cy="200" r="100" fill="#1E3A8A" fill-opacity="0.85"/>` +
    `<rect x="260" y="130" width="80" height="140" rx="18" fill="#F59E0B"/>`,
  W,
  H,
  'none'
);

const DETAILED_MASCOT_SVG = wrapSvg(
  `<path d="M210 215 C200 300 220 365 300 365 C380 365 400 300 390 215 Z" fill="#1D4ED8" stroke="#0F172A" stroke-width="3"/>` +
    `<path d="M245 235 L300 335 L355 235 Z" fill="#FACC15" stroke="#0F172A" stroke-width="2"/>` +
    `<path d="M232 108 L212 52 L262 88 Z" fill="#F97316" stroke="#0F172A" stroke-width="2.5"/>` +
    `<path d="M368 108 L388 52 L338 88 Z" fill="#F97316" stroke="#0F172A" stroke-width="2.5"/>` +
    `<ellipse cx="300" cy="155" rx="88" ry="76" fill="#FB923C" stroke="#0F172A" stroke-width="3"/>` +
    `<path d="M270 86 L285 110 L300 80 L315 110 L330 86" fill="none" stroke="#7C2D12" stroke-width="1.5"/>` +
    `<path d="M225 162 L188 154 M225 174 L186 178 M375 162 L412 154 M375 174 L414 178" stroke="#0F172A" stroke-width="1.4"/>` +
    `<circle cx="268" cy="146" r="18" fill="#FFFFFF" stroke="#0F172A" stroke-width="2"/>` +
    `<circle cx="332" cy="146" r="18" fill="#FFFFFF" stroke="#0F172A" stroke-width="2"/>` +
    `<circle cx="271" cy="147" r="9" fill="#0F172A"/><circle cx="274" cy="143" r="2.8" fill="#FFFFFF"/>` +
    `<circle cx="329" cy="147" r="9" fill="#0F172A"/><circle cx="332" cy="143" r="2.8" fill="#FFFFFF"/>` +
    `<ellipse cx="300" cy="172" rx="11" ry="7" fill="#0F172A"/>` +
    `<path d="M276 190 Q300 208 324 190" fill="none" stroke="#0F172A" stroke-width="2"/>` +
    `<circle cx="300" cy="240" r="16" fill="#EF4444" stroke="#0F172A" stroke-width="2"/>` +
    `<circle cx="300" cy="240" r="6" fill="#FFFFFF"/>` +
    `<polygon points="100,80 108,102 132,102 112,116 120,138 100,124 80,138 88,116 68,102 92,102" fill="#F59E0B" stroke="#78350F" stroke-width="1.5"/>` +
    `<circle cx="490" cy="100" r="28" fill="#10B981"/><circle cx="490" cy="100" r="18" fill="#065F46"/><circle cx="490" cy="100" r="8" fill="#ECFDF5"/>` +
    `<text x="430" y="340" font-family="DejaVu Sans" font-size="14" fill="#1E293B">MASCOT</text>`
);

const SOLID_ILLUSTRATION_SVG = wrapSvg(
  `<rect x="0" y="0" width="600" height="250" fill="#BAE6FD"/>` +
    `<rect x="0" y="250" width="600" height="150" fill="#4ADE80"/>` +
    `<circle cx="95" cy="82" r="42" fill="#FACC15"/>` +
    `<ellipse cx="260" cy="70" rx="52" ry="24" fill="#FFFFFF"/>` +
    `<ellipse cx="300" cy="62" rx="40" ry="22" fill="#FFFFFF"/>` +
    `<rect x="190" y="175" width="180" height="115" fill="#F97316"/>` +
    `<polygon points="170,175 280,105 390,175" fill="#DC2626"/>` +
    `<rect x="260" y="220" width="40" height="70" fill="#78350F"/>` +
    `<rect x="210" y="196" width="32" height="32" fill="#E0F2FE"/>` +
    `<rect x="318" y="196" width="32" height="32" fill="#E0F2FE"/>` +
    `<rect x="468" y="220" width="24" height="65" fill="#92400E"/>` +
    `<circle cx="480" cy="185" r="48" fill="#15803D"/>`
);

function buildConfig(preset: 'default' | 'high_fidelity', mode: Mode): VectorizerConfig {
  let cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as VectorizerConfig;
  if (preset !== 'default') cfg = applyQualityPreset(cfg, preset);
  if (mode === 'LEGACY') {
    cfg.processing.adaptive_preprocess = false;
  } else if (mode === 'STAGE_2B') {
    cfg.processing.adaptive_preprocess = true;
    cfg.processing.adaptive_options = {
      jpeg_cleanup: true,
      alpha_safe_filter: true,
      adaptive_denoise: true,
      aa_reconstruct: false,
      edge_sharpen: false,
      thin_detail_preserve: false,
      hole_preserve: false,
    };
  } else {
    // Approved Stage 2C default profile config (edge_sharpen remains false by default)
    cfg.processing.adaptive_preprocess = true;
    cfg.processing.adaptive_options = {
      jpeg_cleanup: true,
      alpha_safe_filter: true,
      adaptive_denoise: true,
      aa_reconstruct: true,
      edge_sharpen: false,
      thin_detail_preserve: true,
      hole_preserve: true,
    };
  }
  return cfg;
}

async function rawRgba(buf: Buffer | string, transparent = false) {
  let pipeline = sharp(typeof buf === 'string' ? Buffer.from(buf) : buf);
  if (!transparent) pipeline = pipeline.flatten({ background: '#FFFFFF' });
  const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return {
    data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
    w: info.width,
    h: info.height,
  };
}

async function rawRef(sceneSvg: string, w: number, h: number, scale = REF, transparent = false) {
  let pipeline = sharp(Buffer.from(sceneSvg), { density: 72 * scale }).resize(w * scale, h * scale);
  if (!transparent) pipeline = pipeline.flatten({ background: '#FFFFFF' });
  const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return {
    data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
    w: info.width,
    h: info.height,
  };
}

function countNearWhiteGhostShapes(
  shapes: ReturnType<typeof vectorizeWithPipeline>['shapes']
): { count: number; areaPx: number } {
  let count = 0;
  let areaPx = 0;
  for (const s of shapes) {
    const hex = s.colorHex;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    const distWhite = Math.hypot(255 - r, 255 - g, 255 - b);
    if (distWhite >= 2 && distWhite <= 32) {
      count++;
      areaPx += s.areaPx;
    }
  }
  return { count, areaPx };
}

interface MainRow {
  label: string;
  mode: Mode;
  profile: string;
  colors: number;
  shapes: number;
  ghosts: number;
  ghostArea: number;
  fpPx: number;
  iou: number;
  prec: number;
  rec: number;
  bf1: number;
  chamfer: number;
  hausdorff: number;
  fgAcc: number;
  de: number;
  topoOk: boolean;
  refHoles: number;
  reconHoles: number;
  missingHoles: number;
  extraHoles: number;
  thinRecall: string;
  svgKb: number;
  ms: number;
  preprocessMs: number;
}

function median(vals: number[]): number {
  const s = [...vals].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

async function runMainCase(
  label: string,
  sceneSvg: string,
  inputBuf: Buffer,
  preset: 'default' | 'high_fidelity',
  opts: { transparent?: boolean; isThinLine?: boolean } = {}
): Promise<MainRow[]> {
  const transparent = Boolean(opts.transparent);
  const ref = await rawRef(sceneSvg, W, H, REF, transparent);
  const src = await rawRgba(inputBuf, transparent);
  const fgMode = transparent ? 'alpha' : 'non_white';
  const rows: MainRow[] = [];

  for (const mode of MODES) {
    const cfg = buildConfig(preset, mode);
    const t0 = performance.now();
    const res = vectorizeWithPipeline(src.data, src.w, src.h, cfg);
    const ms = performance.now() - t0;
    const got = await rawRgba(
      await sharp(Buffer.from(res.svg)).resize(W * REF, H * REF, { fit: 'fill' }).png().toBuffer(),
      transparent
    );
    const m = evaluateRasterComparison(ref.data, got.data, W * REF, H * REF, {
      foregroundMode: fgMode,
      boundaryTolerancePx: 1.5,
      foregroundColorDeltaETol: 5.0,
    });
    const recCheck = evaluateReconstructionAccuracy(src.data, res, {
      foregroundMode: fgMode,
    });
    const ghosts = countNearWhiteGhostShapes(res.shapes);
    rows.push({
      label,
      mode,
      profile: res.adaptivePreprocess?.profile ?? '-',
      colors: res.palette.length,
      shapes: res.stats.outputShapes,
      ghosts: ghosts.count,
      ghostArea: Math.round(ghosts.areaPx),
      fpPx: m.falsePositivePx,
      iou: m.geometryIoU,
      prec: m.foregroundPrecision,
      rec: m.foregroundRecall,
      bf1: m.boundaryF1,
      chamfer: m.symmetricChamferPx,
      hausdorff: m.hausdorffPx,
      fgAcc: m.foregroundColorAccuracyPct,
      de: m.meanForegroundDeltaE2000,
      topoOk: Boolean(recCheck.topologyDiagnostics.vectorTopologyValid),
      refHoles: m.refHoleCount,
      reconHoles: m.reconHoleCount,
      missingHoles: m.missingHoleLoops,
      extraHoles: m.extraHoleLoops,
      thinRecall: opts.isThinLine ? `${(m.foregroundRecall * 100).toFixed(2)}%` : '-',
      svgKb: res.svg.length / 1024,
      ms,
      preprocessMs: res.stageReport?.stageDurationsMs.preprocess ?? 0,
    });
  }
  return rows;
}

function pctDelta(after: number, before: number): string {
  if (before === 0) return after === 0 ? '0.0%' : '+inf';
  const p = ((after - before) / before) * 100;
  return `${p >= 0 ? '+' : ''}${p.toFixed(1)}%`;
}

async function runSection1MainBenchmark(): Promise<MainRow[]> {
  console.log('\n## SECTION 1: 3-MODE BENCHMARK (LEGACY vs STAGE_2B vs STAGE_2C)');
  console.log(`ADAPTIVE_PREPROCESS_VERSION=${ADAPTIVE_PREPROCESS_VERSION}, DEFAULT adaptive_preprocess=${Boolean(DEFAULT_CONFIG.processing.adaptive_preprocess)}`);

  const logoCleanPng = await sharp(Buffer.from(LOGO_SVG)).png().toBuffer();
  const logoJpeg70 = await sharp(logoCleanPng).flatten().jpeg({ quality: 70 }).toBuffer();
  const hurufJpeg70 = await sharp(Buffer.from(HURUF_SVG)).flatten().jpeg({ quality: 70 }).toBuffer();
  const smallTextPng = await sharp(Buffer.from(SMALL_TEXT_SVG)).png().toBuffer();
  const thinLinesPng = await sharp(Buffer.from(THIN_LINES_SVG)).png().toBuffer();
  const nearWhitePng = await sharp(Buffer.from(NEAR_WHITE_SVG)).png().toBuffer();
  const transparentPng = await sharp(Buffer.from(TRANSPARENT_SVG)).png().toBuffer();
  const mascotPng = await sharp(Buffer.from(DETAILED_MASCOT_SVG)).png().toBuffer();
  const solidPng = await sharp(Buffer.from(SOLID_ILLUSTRATION_SVG)).png().toBuffer();

  const rows: MainRow[] = [];
  rows.push(...(await runMainCase('logo_jpeg70', LOGO_SVG, logoJpeg70, 'default')));
  rows.push(...(await runMainCase('logo_jpeg70_high_fidelity', LOGO_SVG, logoJpeg70, 'high_fidelity')));
  rows.push(...(await runMainCase('huruf_jpeg70', HURUF_SVG, hurufJpeg70, 'default')));
  rows.push(...(await runMainCase('small_text_30px', SMALL_TEXT_SVG, smallTextPng, 'default')));
  rows.push(...(await runMainCase('thin_lines', THIN_LINES_SVG, thinLinesPng, 'default', { isThinLine: true })));
  rows.push(...(await runMainCase('logo_bersih', LOGO_SVG, logoCleanPng, 'default')));
  rows.push(...(await runMainCase('near_white_fg', NEAR_WHITE_SVG, nearWhitePng, 'high_fidelity')));
  rows.push(...(await runMainCase('transparent_png', TRANSPARENT_SVG, transparentPng, 'default', { transparent: true })));
  rows.push(...(await runMainCase('detailed_mascot', DETAILED_MASCOT_SVG, mascotPng, 'default')));
  rows.push(...(await runMainCase('solid_illustration', SOLID_ILLUSTRATION_SVG, solidPng, 'default')));

  console.log('| Dataset | Mode | Profile | Col | Shp | Ghost# | GhArea | FP@4x | IoU | Prec | Rec | bF1 | Chamf | Haus | FgAcc | dE2000 | Topo | Holes (ref->rec -/+) | ThinRec | SVG(KB) | ms (prep) |');
  console.log('|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---:|---:|');
  for (const r of rows) {
    console.log(
      `| ${r.label} | ${r.mode} | ${r.profile} | ${r.colors} | ${r.shapes} | ${r.ghosts} | ${r.ghostArea} | ${r.fpPx} | ${r.iou.toFixed(4)} | ${r.prec.toFixed(4)} | ${r.rec.toFixed(4)} | ${r.bf1.toFixed(4)} | ${r.chamfer.toFixed(2)} | ${r.hausdorff.toFixed(1)} | ${r.fgAcc.toFixed(2)}% | ${r.de.toFixed(2)} | ${r.topoOk ? 'OK' : 'ERR'} | ${r.refHoles}->${r.reconHoles} (-${r.missingHoles}/+${r.extraHoles}) | ${r.thinRecall} | ${r.svgKb.toFixed(1)} | ${Math.round(r.ms)} (${r.preprocessMs}) |`
    );
  }

  console.log('\n### ABSOLUTE & % DELTAS (STAGE_2C vs LEGACY, STAGE_2C vs STAGE_2B)');
  console.log('| Dataset | dIoU (2C-L) | dIoU (2C-2B) | dFP% (2C/L) | dGh (2C-L) | dFgAcc (2C-L) | dFgAcc (2C-2B) | dDE (2C-L) | dDE (2C-2B) | dSVG% (2C/L) | dSVG% (2C/2B) | dShp (2C-2B) | dMs (2C-L) |');
  console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  const labels = [...new Set(rows.map((r) => r.label))];
  for (const label of labels) {
    const leg = rows.find((r) => r.label === label && r.mode === 'LEGACY')!;
    const b2 = rows.find((r) => r.label === label && r.mode === 'STAGE_2B')!;
    const c2 = rows.find((r) => r.label === label && r.mode === 'STAGE_2C')!;
    console.log(
      `| ${label} | ${(c2.iou - leg.iou >= 0 ? '+' : '') + (c2.iou - leg.iou).toFixed(4)} | ${(c2.iou - b2.iou >= 0 ? '+' : '') + (c2.iou - b2.iou).toFixed(4)} | ${pctDelta(c2.fpPx, leg.fpPx)} | ${c2.ghosts - leg.ghosts} | ${(c2.fgAcc - leg.fgAcc >= 0 ? '+' : '') + (c2.fgAcc - leg.fgAcc).toFixed(2)}pp | ${(c2.fgAcc - b2.fgAcc >= 0 ? '+' : '') + (c2.fgAcc - b2.fgAcc).toFixed(2)}pp | ${(c2.de - leg.de >= 0 ? '+' : '') + (c2.de - leg.de).toFixed(2)} | ${(c2.de - b2.de >= 0 ? '+' : '') + (c2.de - b2.de).toFixed(2)} | ${pctDelta(c2.svgKb, leg.svgKb)} | ${pctDelta(c2.svgKb, b2.svgKb)} | ${c2.shapes - b2.shapes >= 0 ? '+' : ''}${c2.shapes - b2.shapes} | ${Math.round(c2.ms - leg.ms)} |`
    );
  }
  return rows;
}

async function runSection2ThinLineStressTest() {
  console.log('\n## SECTION 2: THIN-LINE STRESS TEST (0.6, 0.8, 1.0, 1.2, 1.5 px)');
  const TW = 260;
  const TH = 120;
  const TS = 4;
  const thicknesses = [0.6, 0.8, 1.0, 1.2, 1.5];
  const geometries: Array<{ name: string; body: (sw: number) => string }> = [
    {
      name: 'horizontal',
      body: (sw) => `<line x1="20" y1="60.3" x2="240" y2="60.3" stroke="#111111" stroke-width="${sw}"/>`,
    },
    {
      name: 'vertical',
      body: (sw) => `<line x1="130.3" y1="15" x2="130.3" y2="105" stroke="#111111" stroke-width="${sw}"/>`,
    },
    {
      name: 'diagonal',
      body: (sw) => `<line x1="20" y1="20" x2="240" y2="100" stroke="#111111" stroke-width="${sw}"/>`,
    },
    {
      name: 'curved',
      body: (sw) => `<path d="M20 90 C80 15, 180 15, 240 90" fill="none" stroke="#111111" stroke-width="${sw}"/>`,
    },
    {
      name: 'intersecting',
      body: (sw) =>
        `<line x1="20" y1="20" x2="240" y2="100" stroke="#111111" stroke-width="${sw}"/>` +
        `<line x1="20" y1="100" x2="240" y2="20" stroke="#111111" stroke-width="${sw}"/>`,
    },
    {
      name: 'isolated_short',
      body: (sw) =>
        `<line x1="40" y1="60" x2="80" y2="60" stroke="#111111" stroke-width="${sw}"/>` +
        `<line x1="115" y1="40" x2="145" y2="80" stroke="#111111" stroke-width="${sw}"/>` +
        `<line x1="185" y1="80" x2="220" y2="40" stroke="#111111" stroke-width="${sw}"/>`,
    },
  ];

  console.log('| Thickness | Geometry | Mode | Profile | Shp | Rec% | Prec% | IoU | Chamf | bF1 |');
  console.log('|---:|---|---|---|---:|---:|---:|---:|---:|---:|');
  for (const sw of thicknesses) {
    for (const g of geometries) {
      const s = wrapSvg(g.body(sw), TW, TH);
      const ref = await rawRef(s, TW, TH, TS, false);
      const srcBuf = await sharp(Buffer.from(s)).flatten({ background: '#FFFFFF' }).png().toBuffer();
      const src = await rawRgba(srcBuf, false);

      for (const mode of MODES) {
        const cfg = buildConfig('default', mode);
        const res = vectorizeWithPipeline(src.data, src.w, src.h, cfg);
        const got = await rawRgba(
          await sharp(Buffer.from(res.svg)).resize(TW * TS, TH * TS, { fit: 'fill' }).png().toBuffer(),
          false
        );
        const m = evaluateRasterComparison(ref.data, got.data, TW * TS, TH * TS, {
          foregroundMode: 'non_white',
          boundaryTolerancePx: 1.5,
          foregroundColorDeltaETol: 5.0,
        });
        console.log(
          `| ${sw.toFixed(1)}px | ${g.name} | ${mode} | ${res.adaptivePreprocess?.profile ?? '-'} | ${res.stats.outputShapes} | ${(m.foregroundRecall * 100).toFixed(2)}% | ${(m.foregroundPrecision * 100).toFixed(2)}% | ${m.geometryIoU.toFixed(4)} | ${m.symmetricChamferPx.toFixed(2)} | ${m.boundaryF1.toFixed(4)} |`
        );
      }
    }
  }
}

async function runSection3TypographyStressTest() {
  console.log('\n## SECTION 3: TYPOGRAPHY & COUNTER PRESERVATION STRESS TEST');
  const cases: Array<{ name: string; w: number; h: number; svg: string; jpeg?: number }> = [
    { name: 'individual_A_36px', w: 120, h: 100, svg: wrapSvg(txt(36, 72, 48, '#111111', 'A', 'DejaVu Sans', 'bold'), 120, 100) },
    { name: 'individual_B_36px', w: 120, h: 100, svg: wrapSvg(txt(36, 72, 48, '#111111', 'B', 'DejaVu Sans', 'bold'), 120, 100) },
    { name: 'individual_D_36px', w: 120, h: 100, svg: wrapSvg(txt(36, 72, 48, '#111111', 'D', 'DejaVu Sans', 'bold'), 120, 100) },
    { name: 'individual_O_36px', w: 120, h: 100, svg: wrapSvg(txt(36, 72, 48, '#111111', 'O', 'DejaVu Sans', 'bold'), 120, 100) },
    { name: 'individual_P_36px', w: 120, h: 100, svg: wrapSvg(txt(36, 72, 48, '#111111', 'P', 'DejaVu Sans', 'bold'), 120, 100) },
    { name: 'individual_R_36px', w: 120, h: 100, svg: wrapSvg(txt(36, 72, 48, '#111111', 'R', 'DejaVu Sans', 'bold'), 120, 100) },
    { name: 'individual_Q_36px', w: 120, h: 100, svg: wrapSvg(txt(36, 72, 48, '#111111', 'Q', 'DejaVu Sans', 'bold'), 120, 100) },
    { name: 'ABDOPRQ_small_16px', w: 260, h: 60, svg: wrapSvg(txt(16, 38, 16, '#111111', 'ABDOPRQ abdoprq 2026'), 260, 60) },
    { name: 'ABDOPRQ_small_22px', w: 320, h: 70, svg: wrapSvg(txt(16, 46, 22, '#111111', 'ABDOPRQ abdoprq 2026'), 320, 70) },
    { name: 'ABDOPRQ_bold_30px', w: 360, h: 80, svg: wrapSvg(txt(16, 52, 30, '#111111', 'ABDOPRQ 2026', 'DejaVu Sans', 'bold'), 360, 80) },
    { name: 'ABDOPRQ_thin_30px', w: 360, h: 80, svg: wrapSvg(txt(16, 52, 30, '#111111', 'ABDOPRQ 2026', 'DejaVu Serif', 'normal'), 360, 80) },
    { name: 'ABDOPRQ_jpeg70_36px', w: 420, h: 100, svg: wrapSvg(txt(16, 62, 36, '#111111', 'ABDOPRQ abdoprq', 'DejaVu Sans', 'bold'), 420, 100), jpeg: 70 },
    { name: 'ABDOPRQ_lowres_14px', w: 180, h: 48, svg: wrapSvg(txt(8, 30, 14, '#111111', 'ABDOPRQ Oabg'), 180, 48) },
  ];

  console.log('| Case | Mode | Profile | Col | Shp | Ghost# | IoU | FgAcc | dE2000 | Holes (ref->rec -/+) | SVG(KB) |');
  console.log('|---|---|---|---:|---:|---:|---:|---:|---:|---|---:|');
  for (const c of cases) {
    const ref = await rawRef(c.svg, c.w, c.h, REF, false);
    let pipe = sharp(Buffer.from(c.svg)).flatten({ background: '#FFFFFF' });
    const srcBuf = c.jpeg
      ? await pipe.jpeg({ quality: c.jpeg }).toBuffer()
      : await pipe.png().toBuffer();
    const src = await rawRgba(srcBuf, false);
    for (const mode of MODES) {
      const cfg = buildConfig('default', mode);
      const res = vectorizeWithPipeline(src.data, src.w, src.h, cfg);
      const got = await rawRgba(
        await sharp(Buffer.from(res.svg)).resize(c.w * REF, c.h * REF, { fit: 'fill' }).png().toBuffer(),
        false
      );
      const m = evaluateRasterComparison(ref.data, got.data, c.w * REF, c.h * REF, {
        foregroundMode: 'non_white',
        boundaryTolerancePx: 1.5,
        foregroundColorDeltaETol: 5.0,
      });
      const gh = countNearWhiteGhostShapes(res.shapes);
      console.log(
        `| ${c.name} | ${mode} | ${res.adaptivePreprocess?.profile ?? '-'} | ${res.palette.length} | ${res.stats.outputShapes} | ${gh.count} | ${m.geometryIoU.toFixed(4)} | ${m.foregroundColorAccuracyPct.toFixed(2)}% | ${m.meanForegroundDeltaE2000.toFixed(2)} | ${m.refHoleCount}->${m.reconHoleCount} (-${m.missingHoleLoops}/+${m.extraHoleLoops}) | ${(res.svg.length / 1024).toFixed(1)} |`
      );
    }
  }
}

async function runSection4DeterminismCachePerf() {
  console.log('\n## SECTION 4: DETERMINISM, IMMUTABILITY, CACHE ISOLATION & PERFORMANCE');

  // 1. Default flag check
  console.log(`DEFAULT_CONFIG.processing.adaptive_preprocess=${String(DEFAULT_CONFIG.processing.adaptive_preprocess)} (effective=${Boolean(DEFAULT_CONFIG.processing.adaptive_preprocess)})`);

  // 2. Cache key distinctness
  const kLeg = buildAdaptiveCacheKeySegment(false);
  const k2b = buildAdaptiveCacheKeySegment(true, { aa_reconstruct: false, edge_sharpen: false, thin_detail_preserve: false, hole_preserve: false });
  const k2c = buildAdaptiveCacheKeySegment(true, { aa_reconstruct: true, edge_sharpen: false, thin_detail_preserve: true, hole_preserve: true });
  const k2cs = buildAdaptiveCacheKeySegment(true, { aa_reconstruct: true, edge_sharpen: true, thin_detail_preserve: true, hole_preserve: true });
  console.log(`Cache keys unique (4/4): ${new Set([kLeg, k2b, k2c, k2cs]).size === 4}`);
  console.log(`  LEGACY  : ${kLeg}`);
  console.log(`  STAGE_2B: ${k2b}`);
  console.log(`  STAGE_2C: ${k2c}`);
  console.log(`  2C+SHARP: ${k2cs}`);

  // 3. Repeated-run determinism, immutability, cache non-contamination, runtime & RSS/heap
  const logoJpeg70 = await sharp(Buffer.from(LOGO_SVG)).flatten().jpeg({ quality: 70 }).toBuffer();
  const src = await rawRgba(logoJpeg70, false);
  const snap = new Uint8ClampedArray(src.data);

  const sharedCache = new PipelineStageCache();
  const rLeg = vectorizeWithPipeline(src.data, src.w, src.h, buildConfig('default', 'LEGACY'), { cache: sharedCache });
  const r2b = vectorizeWithPipeline(src.data, src.w, src.h, buildConfig('default', 'STAGE_2B'), { cache: sharedCache });
  const r2c = vectorizeWithPipeline(src.data, src.w, src.h, buildConfig('default', 'STAGE_2C'), { cache: sharedCache });
  const r2cRepeat = vectorizeWithPipeline(src.data, src.w, src.h, buildConfig('default', 'STAGE_2C'));

  const noCrossHit =
    rLeg.stageReport?.cacheHits.preprocess === false &&
    r2b.stageReport?.cacheHits.preprocess === false &&
    r2c.stageReport?.cacheHits.preprocess === false;
  const deterministic = r2c.svg === r2cRepeat.svg;
  let mutated = false;
  for (let i = 0; i < snap.length; i++) {
    if (snap[i] !== src.data[i]) {
      mutated = true;
      break;
    }
  }
  console.log(`Cache isolation (zero cross-mode hit): ${noCrossHit}`);
  console.log(`Determinism (byte-identical SVG): ${deterministic}`);
  console.log(`Input buffer mutated: ${mutated}`);

  // Cancellation probe
  let cancelThrows = false;
  let checks = 0;
  try {
    adaptivePreprocessRaster(src.data, src.w, src.h, {
      shouldCancel: () => ++checks >= 2,
    });
  } catch (err) {
    cancelThrows = err instanceof JobCancelledError;
  }
  console.log(`Cancellation throws JobCancelledError: ${cancelThrows}`);

  // Repeated timing (3 fresh runs per mode on logo_jpeg70)
  console.log('\n### REPEAT TIMING (3 runs on logo_jpeg70 600x400)');
  console.log('| Mode | Run1 ms | Run2 ms | Run3 ms | Median ms | Median Prep ms | Heap delta MB |');
  console.log('|---|---:|---:|---:|---:|---:|---:|');
  for (const mode of MODES) {
    const times: number[] = [];
    const preps: number[] = [];
    const heapBefore = process.memoryUsage().heapUsed;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      const res = vectorizeWithPipeline(src.data, src.w, src.h, buildConfig('default', mode));
      times.push(performance.now() - t0);
      preps.push(res.stageReport?.stageDurationsMs.preprocess ?? 0);
    }
    const heapDeltaMb = (process.memoryUsage().heapUsed - heapBefore) / (1024 * 1024);
    console.log(
      `| ${mode} | ${Math.round(times[0])} | ${Math.round(times[1])} | ${Math.round(times[2])} | ${Math.round(median(times))} | ${Math.round(median(preps))} | ${heapDeltaMb.toFixed(2)} |`
    );
  }
}

async function runSection5RealWorldDiagnostics() {
  console.log('\n## SECTION 5: REAL-WORLD WORKSPACE ASSETS (DIAGNOSTICS ONLY — NO GROUND-TRUTH SVG)');
  const targets = [
    'O780035_W585925_12-07_11-48_Depan_DTFLogo__8x8__7___Artboard_12_8.22x8.2cm_0b1463d7.png',
    'uji-warna-teks_598a64eb.png',
  ];
  console.log('| File | Size | Alpha | Mode | Profile (conf) | Col | Shp | Ghost# | SVG(KB) | ms | AlphaExact |');
  console.log('|---|---|---|---|---|---:|---:|---:|---:|---:|---|');
  for (const fname of targets) {
    const full = `public/assets/aistudio/${fname}`;
    if (!fs.existsSync(full)) continue;
    const meta = await sharp(full).metadata();
    // Cap diagnostic resize only if huge (> 800px) so benchmark runs fast & safely; preserve aspect
    let p = sharp(full);
    const maxDim = Math.max(meta.width ?? 0, meta.height ?? 0);
    let note = `${meta.width}x${meta.height}`;
    if (maxDim > 800) {
      p = p.resize(800, 800, { fit: 'inside', withoutEnlargement: true });
      note = `${meta.width}x${meta.height}->max800`;
    }
    const { data, info } = await p.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    const src = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
    const analysis = analyzeImage(src, info.width, info.height, { channels: 4 });

    // Check alpha verbatim invariance directly on adaptivePreprocessRaster
    const adpCheck = adaptivePreprocessRaster(src, info.width, info.height, {
      options: {
        jpeg_cleanup: true,
        alpha_safe_filter: true,
        adaptive_denoise: true,
        aa_reconstruct: true,
        edge_sharpen: false,
        thin_detail_preserve: true,
        hole_preserve: true,
      },
    });
    let alphaExact = true;
    for (let i = 3; i < src.length; i += 4) {
      if (src[i] !== adpCheck.data[i]) {
        alphaExact = false;
        break;
      }
    }

    for (const mode of MODES) {
      const cfg = buildConfig('high_fidelity', mode);
      const t0 = performance.now();
      const res = vectorizeWithPipeline(src, info.width, info.height, cfg);
      const ms = performance.now() - t0;
      const gh = countNearWhiteGhostShapes(res.shapes);
      console.log(
        `| ${fname.slice(0, 28)} | ${note} | ${meta.hasAlpha ? 'yes' : 'no'} | ${mode} | ${analysis.classification} (${analysis.confidence.toFixed(2)}) | ${res.palette.length} | ${res.stats.outputShapes} | ${gh.count} | ${(res.svg.length / 1024).toFixed(1)} | ${Math.round(ms)} | ${mode === 'LEGACY' ? '-' : alphaExact ? 'PASS' : 'FAIL'} |`
      );
    }
  }
}

async function main() {
  await runSection1MainBenchmark();
  await runSection2ThinLineStressTest();
  await runSection3TypographyStressTest();
  await runSection4DeterminismCachePerf();
  await runSection5RealWorldDiagnostics();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
