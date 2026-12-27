/**
 * Stage 2B Benchmark: Legacy vs Adaptive Preprocessing across JPEG70, Clean Logo,
 * Near-White/Light-Gray foreground, Typography, Thin Lines, Transparent PNG, and
 * Solid/Detailed scenes using Phase 0.2 full metric set.
 *
 * Run: npx tsx bench/adaptive.ts
 */
import sharp from 'sharp';
import { applyQualityPreset } from '../src/engine/presets';
import { DEFAULT_CONFIG, VectorizerConfig } from '../src/engine/types';
import {
  evaluateRasterComparison,
  evaluateReconstructionAccuracy,
} from '../src/engine/validationMetrics';
import { vectorizeImageData } from '../src/engine/vectorizer';

const W = 600;
const H = 400;
const REF = 4;

const svg = (body: string, bg = '#FFFFFF') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${
    bg === 'none' ? '' : `<rect width="${W}" height="${H}" fill="${bg}"/>`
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

const LOGO_SVG = svg(
  `<circle cx="150" cy="160" r="112" fill="#1E3A8A"/><circle cx="150" cy="160" r="88" fill="#F59E0B"/>` +
    `<path d="M150 90C190 120 205 165 150 232C95 165 110 120 150 90Z" fill="#FFFFFF"/>` +
    txt(285, 150, 56, '#1E3A8A', 'NAYSOFT', 'DejaVu Sans', 'bold') +
    txt(288, 195, 26, '#B91C1C', 'Tracing Vectori', 'DejaVu Serif') +
    txt(288, 228, 15, '#111111', 'percetakan dan sablon sejak 2026')
);

const HURUF_SVG = svg(
  txt(30, 100, 64, '#111111', 'Rajawali &amp; Co', 'DejaVu Serif', 'bold') +
    txt(30, 180, 40, '#065F46', 'Kopi Robusta Asli', 'DejaVu Serif') +
    txt(30, 240, 24, '#111111', 'Jl. Kalimantan No. 37 - Jember') +
    txt(30, 290, 16, '#111111', 'Buka setiap hari 08.00 - 21.00 WIB')
);

const NEAR_WHITE_SVG = svg(
  `<rect x="60" y="60" width="220" height="280" rx="24" fill="#F5F0E1"/>` +
    `<rect x="320" y="60" width="220" height="280" rx="24" fill="#E5E7EB"/>` +
    `<circle cx="170" cy="200" r="56" fill="#1E3A8A"/>` +
    `<circle cx="430" cy="200" r="56" fill="#DC2626"/>`
);

const SMALL_TEXT_SVG = svg(
  `<text x="40" y="200" font-family="DejaVu Sans" font-size="30" fill="#143C2D">Jember sejak 2026</text>`
);

const THIN_LINES_SVG = svg(
  `<path d="M40 60.3L560 75.3" stroke="#111111" stroke-width="0.6"/>` +
    `<path d="M40 140.3L560 155.3" stroke="#111111" stroke-width="1"/>` +
    `<path d="M40 220.3L560 235.3" stroke="#111111" stroke-width="2"/>`
);

const TRANSPARENT_SVG = svg(
  `<circle cx="200" cy="200" r="120" fill="#C4186C"/>` +
    `<circle cx="380" cy="200" r="100" fill="#1E3A8A" fill-opacity="0.85"/>` +
    `<rect x="260" y="130" width="80" height="140" rx="18" fill="#F59E0B"/>`,
  'none'
);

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

async function rawRef(sceneSvg: string, transparent = false) {
  let pipeline = sharp(Buffer.from(sceneSvg), { density: 72 * REF }).resize(W * REF, H * REF);
  if (!transparent) pipeline = pipeline.flatten({ background: '#FFFFFF' });
  const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return {
    data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
    w: info.width,
    h: info.height,
  };
}

function countNearWhiteGhostShapes(
  shapes: ReturnType<typeof vectorizeImageData>['shapes']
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

function countCubicSegments(res: ReturnType<typeof vectorizeImageData>): number {
  let n = 0;
  for (const e of res.edges) {
    for (const seg of e.segments) {
      if (seg.type === 'cubic') n++;
    }
  }
  return n;
}

function buildConfig(preset: 'default' | 'high_fidelity', adaptive: boolean): VectorizerConfig {
  let cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as VectorizerConfig;
  if (preset !== 'default') cfg = applyQualityPreset(cfg, preset);
  cfg.processing.adaptive_preprocess = adaptive;
  return cfg;
}

interface BenchRow {
  label: string;
  mode: 'legacy' | 'adaptive';
  profile: string;
  steps: string;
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
  missingHoles: number;
  extraHoles: number;
  svgKb: number;
  cubics: number;
  ms: number;
}

async function runCase(
  label: string,
  sceneSvg: string,
  inputBuf: Buffer,
  preset: 'default' | 'high_fidelity',
  transparent = false
): Promise<BenchRow[]> {
  const ref = await rawRef(sceneSvg, transparent);
  const src = await rawRgba(inputBuf, transparent);
  const fgMode = transparent ? 'alpha' : 'non_white';
  const out: BenchRow[] = [];

  for (const mode of ['legacy', 'adaptive'] as const) {
    const cfg = buildConfig(preset, mode === 'adaptive');
    const t0 = Date.now();
    const res = vectorizeImageData(src.data, src.w, src.h, cfg);
    const ms = Date.now() - t0;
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
    out.push({
      label,
      mode,
      profile: res.adaptivePreprocess?.profile ?? '-',
      steps: res.adaptivePreprocess?.appliedSteps.join(',') ?? '-',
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
      missingHoles: m.missingHoleLoops,
      extraHoles: m.extraHoleLoops,
      svgKb: res.svg.length / 1024,
      cubics: countCubicSegments(res),
      ms,
    });
  }
  return out;
}

async function main() {
  const logoCleanPng = await sharp(Buffer.from(LOGO_SVG)).png().toBuffer();
  const logoJpeg70 = await sharp(logoCleanPng).flatten().jpeg({ quality: 70 }).toBuffer();
  const hurufJpeg70 = await sharp(Buffer.from(HURUF_SVG)).flatten().jpeg({ quality: 70 }).toBuffer();
  const nearWhitePng = await sharp(Buffer.from(NEAR_WHITE_SVG)).png().toBuffer();
  const smallTextPng = await sharp(Buffer.from(SMALL_TEXT_SVG)).png().toBuffer();
  const thinLinesPng = await sharp(Buffer.from(THIN_LINES_SVG)).png().toBuffer();
  const transparentPng = await sharp(Buffer.from(TRANSPARENT_SVG)).png().toBuffer();

  const rows: BenchRow[] = [];
  rows.push(...(await runCase('logo_jpeg70 (default)', LOGO_SVG, logoJpeg70, 'default')));
  rows.push(...(await runCase('logo_jpeg70 (high_fidelity)', LOGO_SVG, logoJpeg70, 'high_fidelity')));
  rows.push(...(await runCase('logo_bersih (default)', LOGO_SVG, logoCleanPng, 'default')));
  rows.push(...(await runCase('huruf_jpeg70 (default)', HURUF_SVG, hurufJpeg70, 'default')));
  rows.push(...(await runCase('near_white_fg (high_fidelity)', NEAR_WHITE_SVG, nearWhitePng, 'high_fidelity')));
  rows.push(...(await runCase('small_text_30px (default)', SMALL_TEXT_SVG, smallTextPng, 'default')));
  rows.push(...(await runCase('thin_lines (default)', THIN_LINES_SVG, thinLinesPng, 'default')));
  rows.push(...(await runCase('transparent_png (default)', TRANSPARENT_SVG, transparentPng, 'default', true)));

  console.log(
    '| Case | Mode | Profile | Colors | Shapes | Ghost# | GhostArea | FP@4x | IoU | Prec | Rec | bF1 | Chamfer | Haus | FgAcc | dE2000 | Topo | Hole(-/+) | SVG(KB) | Cubics | ms |'
  );
  console.log('|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---:|---:|');
  for (const r of rows) {
    console.log(
      `| ${r.label} | ${r.mode} | ${r.profile} | ${r.colors} | ${r.shapes} | ${r.ghosts} | ${r.ghostArea} | ${r.fpPx} | ${r.iou.toFixed(4)} | ${r.prec.toFixed(4)} | ${r.rec.toFixed(4)} | ${r.bf1.toFixed(4)} | ${r.chamfer.toFixed(2)} | ${r.hausdorff.toFixed(1)} | ${r.fgAcc.toFixed(2)}% | ${r.de.toFixed(2)} | ${r.topoOk ? 'OK' : 'ERR'} | ${r.missingHoles}/${r.extraHoles} | ${r.svgKb.toFixed(1)} | ${r.cubics} | ${r.ms} |`
    );
  }
  console.log('\nApplied steps (adaptive runs):');
  for (const r of rows.filter((x) => x.mode === 'adaptive')) {
    console.log(`- ${r.label}: ${r.profile} -> [${r.steps}]`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
