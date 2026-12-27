/**
 * Stage 2C Benchmark: Legacy vs Stage 2B vs Stage 2B+2C vs Stage 2B+2C+Sharpen
 * across 10 representative vectorization categories using full Phase 0.2 metrics
 * plus hole preservation and thin-line recall.
 *
 * Run: npx tsx bench/stage2c.ts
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

const SMALL_TEXT_SVG = svg(
  `<text x="40" y="200" font-family="DejaVu Sans" font-size="30" fill="#143C2D">Jember sejak 2026</text>` +
    `<text x="40" y="260" font-family="DejaVu Sans" font-size="22" fill="#111111">ABDPQR Oabdeg 123</text>`
);

const THIN_LINES_SVG = svg(
  `<path d="M40 50.3L560 72.3" stroke="#111111" stroke-width="0.6"/>` +
    `<path d="M40 125.3L560 147.3" stroke="#111111" stroke-width="1"/>` +
    `<path d="M40 200.3L560 222.3" stroke="#111111" stroke-width="1.5"/>` +
    `<path d="M90 340L290 250" stroke="#1E3A8A" stroke-width="1"/>` +
    `<path d="M320 250L520 340" stroke="#B91C1C" stroke-width="0.8"/>`
);

const NEAR_WHITE_SVG = svg(
  `<rect x="60" y="60" width="220" height="280" rx="24" fill="#F5F0E1"/>` +
    `<rect x="320" y="60" width="220" height="280" rx="24" fill="#E5E7EB"/>` +
    `<circle cx="170" cy="200" r="56" fill="#1E3A8A"/>` +
    `<circle cx="430" cy="200" r="56" fill="#DC2626"/>`
);

const TRANSPARENT_SVG = svg(
  `<circle cx="200" cy="200" r="120" fill="#C4186C"/>` +
    `<circle cx="380" cy="200" r="100" fill="#1E3A8A" fill-opacity="0.85"/>` +
    `<rect x="260" y="130" width="80" height="140" rx="18" fill="#F59E0B"/>`,
  'none'
);

const DETAILED_MASCOT_SVG = svg(
  // Body & cape
  `<path d="M210 215 C200 300 220 365 300 365 C380 365 400 300 390 215 Z" fill="#1D4ED8" stroke="#0F172A" stroke-width="3"/>` +
    `<path d="M245 235 L300 335 L355 235 Z" fill="#FACC15" stroke="#0F172A" stroke-width="2"/>` +
    // Head & ears
    `<path d="M232 108 L212 52 L262 88 Z" fill="#F97316" stroke="#0F172A" stroke-width="2.5"/>` +
    `<path d="M368 108 L388 52 L338 88 Z" fill="#F97316" stroke="#0F172A" stroke-width="2.5"/>` +
    `<ellipse cx="300" cy="155" rx="88" ry="76" fill="#FB923C" stroke="#0F172A" stroke-width="3"/>` +
    // Fur tufts / hair lines
    `<path d="M270 86 L285 110 L300 80 L315 110 L330 86" fill="none" stroke="#7C2D12" stroke-width="1.5"/>` +
    `<path d="M225 162 L188 154 M225 174 L186 178 M375 162 L412 154 M375 174 L414 178" stroke="#0F172A" stroke-width="1.4"/>` +
    // Eyes with tiny glint dots
    `<circle cx="268" cy="146" r="18" fill="#FFFFFF" stroke="#0F172A" stroke-width="2"/>` +
    `<circle cx="332" cy="146" r="18" fill="#FFFFFF" stroke="#0F172A" stroke-width="2"/>` +
    `<circle cx="271" cy="147" r="9" fill="#0F172A"/><circle cx="274" cy="143" r="2.8" fill="#FFFFFF"/>` +
    `<circle cx="329" cy="147" r="9" fill="#0F172A"/><circle cx="332" cy="143" r="2.8" fill="#FFFFFF"/>` +
    // Nose & mouth smile
    `<ellipse cx="300" cy="172" rx="11" ry="7" fill="#0F172A"/>` +
    `<path d="M276 190 Q300 208 324 190" fill="none" stroke="#0F172A" stroke-width="2"/>` +
    // Collar emblem & small accents
    `<circle cx="300" cy="240" r="16" fill="#EF4444" stroke="#0F172A" stroke-width="2"/>` +
    `<circle cx="300" cy="240" r="6" fill="#FFFFFF"/>` +
    // Corner badge stars & sub-labels
    `<polygon points="100,80 108,102 132,102 112,116 120,138 100,124 80,138 88,116 68,102 92,102" fill="#F59E0B" stroke="#78350F" stroke-width="1.5"/>` +
    `<circle cx="490" cy="100" r="28" fill="#10B981"/><circle cx="490" cy="100" r="18" fill="#065F46"/><circle cx="490" cy="100" r="8" fill="#ECFDF5"/>` +
    `<text x="430" y="340" font-family="DejaVu Sans" font-size="14" fill="#1E293B">MASCOT</text>`
);

const SOLID_ILLUSTRATION_SVG = svg(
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

type ModeKey = 'legacy' | 'stage2b' | 'stage2c' | 'stage2c+sharp';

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

function buildConfig(preset: 'default' | 'high_fidelity', mode: ModeKey): VectorizerConfig {
  let cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as VectorizerConfig;
  if (preset !== 'default') cfg = applyQualityPreset(cfg, preset);
  if (mode === 'legacy') {
    cfg.processing.adaptive_preprocess = false;
  } else if (mode === 'stage2b') {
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
  } else if (mode === 'stage2c') {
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
  } else {
    cfg.processing.adaptive_preprocess = true;
    cfg.processing.adaptive_options = {
      jpeg_cleanup: true,
      alpha_safe_filter: true,
      adaptive_denoise: true,
      aa_reconstruct: true,
      edge_sharpen: true,
      thin_detail_preserve: true,
      hole_preserve: true,
      sharpening_strength: 0.3,
      edge_threshold: 18,
      halo_protection: 0.85,
      max_deviation: 16,
    };
  }
  return cfg;
}

interface Row {
  label: string;
  mode: ModeKey;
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
  thinLineRecall: string;
  svgKb: number;
  ms: number;
}

async function runCase(
  label: string,
  sceneSvg: string,
  inputBuf: Buffer,
  preset: 'default' | 'high_fidelity',
  opts: { transparent?: boolean; isThinLine?: boolean } = {}
): Promise<Row[]> {
  const transparent = Boolean(opts.transparent);
  const ref = await rawRef(sceneSvg, transparent);
  const src = await rawRgba(inputBuf, transparent);
  const fgMode = transparent ? 'alpha' : 'non_white';
  const rows: Row[] = [];

  for (const mode of ['legacy', 'stage2b', 'stage2c', 'stage2c+sharp'] as const) {
    const cfg = buildConfig(preset, mode);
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
      thinLineRecall: opts.isThinLine ? `${(m.foregroundRecall * 100).toFixed(2)}%` : '-',
      svgKb: res.svg.length / 1024,
      ms,
    });
  }
  return rows;
}

async function main() {
  const logoCleanPng = await sharp(Buffer.from(LOGO_SVG)).png().toBuffer();
  const logoJpeg70 = await sharp(logoCleanPng).flatten().jpeg({ quality: 70 }).toBuffer();
  const hurufJpeg70 = await sharp(Buffer.from(HURUF_SVG)).flatten().jpeg({ quality: 70 }).toBuffer();
  const smallTextPng = await sharp(Buffer.from(SMALL_TEXT_SVG)).png().toBuffer();
  const thinLinesPng = await sharp(Buffer.from(THIN_LINES_SVG)).png().toBuffer();
  const nearWhitePng = await sharp(Buffer.from(NEAR_WHITE_SVG)).png().toBuffer();
  const transparentPng = await sharp(Buffer.from(TRANSPARENT_SVG)).png().toBuffer();
  const mascotPng = await sharp(Buffer.from(DETAILED_MASCOT_SVG)).png().toBuffer();
  const solidPng = await sharp(Buffer.from(SOLID_ILLUSTRATION_SVG)).png().toBuffer();

  const rows: Row[] = [];
  rows.push(...(await runCase('logo_jpeg70', LOGO_SVG, logoJpeg70, 'default')));
  rows.push(...(await runCase('logo_jpeg70 high_fidelity', LOGO_SVG, logoJpeg70, 'high_fidelity')));
  rows.push(...(await runCase('huruf_jpeg70', HURUF_SVG, hurufJpeg70, 'default')));
  rows.push(...(await runCase('small_text_30px', SMALL_TEXT_SVG, smallTextPng, 'default')));
  rows.push(...(await runCase('thin_lines', THIN_LINES_SVG, thinLinesPng, 'default', { isThinLine: true })));
  rows.push(...(await runCase('logo_bersih', LOGO_SVG, logoCleanPng, 'default')));
  rows.push(...(await runCase('near_white_fg', NEAR_WHITE_SVG, nearWhitePng, 'high_fidelity')));
  rows.push(...(await runCase('transparent_png', TRANSPARENT_SVG, transparentPng, 'default', { transparent: true })));
  rows.push(...(await runCase('detailed_mascot', DETAILED_MASCOT_SVG, mascotPng, 'default')));
  rows.push(...(await runCase('solid_illustration', SOLID_ILLUSTRATION_SVG, solidPng, 'default')));

  console.log(
    '| Case | Mode | Profile | Col | Shp | Ghost# | GhArea | FP@4x | IoU | Prec | Rec | bF1 | Chamf | Haus | FgAcc | dE2000 | Topo | Holes(ref->rec -/+) | ThinRec | SVG(KB) | ms |'
  );
  console.log('|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---:|---:|');
  for (const r of rows) {
    console.log(
      `| ${r.label} | ${r.mode} | ${r.profile} | ${r.colors} | ${r.shapes} | ${r.ghosts} | ${r.ghostArea} | ${r.fpPx} | ${r.iou.toFixed(4)} | ${r.prec.toFixed(4)} | ${r.rec.toFixed(4)} | ${r.bf1.toFixed(4)} | ${r.chamfer.toFixed(2)} | ${r.hausdorff.toFixed(1)} | ${r.fgAcc.toFixed(2)}% | ${r.de.toFixed(2)} | ${r.topoOk ? 'OK' : 'ERR'} | ${r.refHoles}->${r.reconHoles} (-${r.missingHoles}/+${r.extraHoles}) | ${r.thinLineRecall} | ${r.svgKb.toFixed(1)} | ${r.ms} |`
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
