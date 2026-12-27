import fs from 'node:fs';
import path from 'node:path';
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
const SCALE = 4;

function makeStarPoints(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  spikes = 5
): string {
  const pts: string[] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const angle = -Math.PI / 2 + (i * Math.PI) / spikes;
    pts.push(`${(cx + r * Math.cos(angle)).toFixed(2)},${(cy + r * Math.sin(angle)).toFixed(2)}`);
  }
  return pts.join(' ');
}

function wrapSvg(body: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#FFFFFF"/>${body}</svg>`;
}

interface BenchCase {
  name: string;
  expectedShapes: number;
  svg: string;
}

const CASES: BenchCase[] = [
  {
    name: 'Lingkaran + bintang',
    expectedShapes: 3,
    svg: wrapSvg(
      `<circle cx="160" cy="180" r="110.3" fill="#DC2832"/>` +
        `<polygon points="${makeStarPoints(160, 180, 82, 34, 5)}" fill="#FFC814"/>`
    ),
  },
  {
    name: 'Bingkai rounded rect',
    expectedShapes: 3,
    svg: wrapSvg(
      `<rect x="100.4" y="120.4" width="400" height="120" rx="32" fill="none" stroke="#1E5AC8" stroke-width="16"/>`
    ),
  },
  {
    name: 'Teks 30 px',
    expectedShapes: 24,
    svg: wrapSvg(
      `<text x="40" y="200" font-family="DejaVu Sans" font-size="30" fill="#143C2D">Jember sejak 2026</text>`
    ),
  },
  {
    name: 'Garis miring 0.6 / 1 / 2 px',
    expectedShapes: 4,
    svg: wrapSvg(
      `<path d="M40 60.3L560 75.3" stroke="#111111" stroke-width="0.6"/>` +
        `<path d="M40 140.3L560 155.3" stroke="#111111" stroke-width="1"/>` +
        `<path d="M40 220.3L560 235.3" stroke="#111111" stroke-width="2"/>`
    ),
  },
];

async function rasterizeSvg(
  svg: string,
  width: number,
  height: number
): Promise<Uint8ClampedArray> {
  const buf = await sharp(Buffer.from(svg))
    .resize(width, height, { fit: 'fill' })
    .flatten({ background: '#FFFFFF' })
    .ensureAlpha()
    .raw()
    .toBuffer();
  return new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.byteLength);
}

/**
 * @deprecated Legacy asymmetric ink-only mismatch (denominator = reference ink only).
 * Retained temporarily for historical comparison with Phase 0 baseline.
 */
function measureLegacyMismatchPct(
  orig4x: Uint8ClampedArray,
  vec4x: Uint8ClampedArray
): { mismatchPx: number; inkPx: number; pct: number } {
  let inkPx = 0;
  let mismatchPx = 0;
  for (let i = 0; i < orig4x.length; i += 4) {
    const r0 = orig4x[i];
    const g0 = orig4x[i + 1];
    const b0 = orig4x[i + 2];
    const isInk = r0 < 250 || g0 < 250 || b0 < 250;
    if (isInk) inkPx++;
    const diff = Math.max(
      Math.abs(r0 - vec4x[i]),
      Math.abs(g0 - vec4x[i + 1]),
      Math.abs(b0 - vec4x[i + 2])
    );
    if (diff > 64) mismatchPx++;
  }
  const pct = inkPx > 0 ? (mismatchPx / inkPx) * 100 : 0;
  return { mismatchPx, inkPx, pct };
}

function cloneDefaultConfig(): VectorizerConfig {
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as VectorizerConfig;
}

async function main() {
  console.log('=== Vectorist Benchmark (preset default, render 4x, non_white fg, bTol=1.5px@4x, dE2000<=5.0) ===');
  console.log(
    '| Kasus uji | Bentuk | Warna | SVG (KB) | Legacy Mismatch* | Pixel IoU | Fg Prec | Fg Rec | bF1 | Chamfer (px) | Fg Color Acc | Mean Fg dE2000 | Topo Valid |'
  );
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|');

  const defaultCfg = cloneDefaultConfig();

  for (const tc of CASES) {
    const src1x = await rasterizeSvg(tc.svg, W, H);
    const orig4x = await rasterizeSvg(tc.svg, W * SCALE, H * SCALE);
    const result = vectorizeImageData(src1x, W, H, defaultCfg);
    const vec4x = await rasterizeSvg(result.svg, W * SCALE, H * SCALE);
    const { pct: legacyPct } = measureLegacyMismatchPct(orig4x, vec4x);
    const m4x = evaluateRasterComparison(orig4x, vec4x, W * SCALE, H * SCALE, {
      foregroundMode: 'non_white',
      boundaryTolerancePx: 1.5,
      foregroundColorDeltaETol: 5.0,
    });
    const vecCheck = evaluateReconstructionAccuracy(src1x, result, {
      foregroundMode: 'non_white',
    });
    const topoOk =
      vecCheck.topologyDiagnostics.vectorTopologyValid &&
      m4x.missingHoleLoops === 0 &&
      m4x.extraHoleLoops === 0 &&
      m4x.componentCountDelta === 0;
    console.log(
      `| ${tc.name} | ${result.stats.outputShapes} / ${tc.expectedShapes} | ${result.stats.detectedColors} | ${(result.stats.svgByteSize / 1024).toFixed(1)} | ${legacyPct.toFixed(2)}% | ${m4x.geometryIoU.toFixed(4)} | ${m4x.foregroundPrecision.toFixed(4)} | ${m4x.foregroundRecall.toFixed(4)} | ${m4x.boundaryF1.toFixed(4)} | ${m4x.symmetricChamferPx.toFixed(2)} | ${m4x.foregroundColorAccuracyPct.toFixed(2)}% | ${m4x.meanForegroundDeltaE2000.toFixed(2)} | ${topoOk ? 'true' : 'false'} |`
    );
  }
  console.log('* Legacy Mismatch uses asymmetric reference-ink-only denominator (historical Phase 0 metric).');

  // Real sample test: uji-warna-teks_598a64eb.png with high_fidelity preset
  const samplePath = path.resolve('public/assets/aistudio/uji-warna-teks_598a64eb.png');
  if (fs.existsSync(samplePath)) {
    const { data, info } = await sharp(samplePath)
      .flatten({ background: '#FFFFFF' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const imgData = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
    const hfCfg = applyQualityPreset(cloneDefaultConfig(), 'high_fidelity');
    const hfRes = vectorizeImageData(imgData, info.width, info.height, hfCfg);
    console.log('');
    console.log('=== uji-warna-teks_598a64eb.png (high_fidelity) ===');
    console.log(
      `tolerance=${hfCfg.processing.palette_tolerance} | warna=${hfRes.stats.detectedColors} | bentuk=${hfRes.stats.outputShapes} | svg=${(hfRes.stats.svgByteSize / 1024).toFixed(1)} KB`
    );
  } else {
    console.log(`\n[WARN] Sample not found: ${samplePath}`);
  }

  // Adjacent white (#FFFFFF) and cream (#F5F0E1) check — must remain 2 distinct colors
  const wcSvg = wrapSvg(`<rect x="300" y="0" width="300" height="400" fill="#F5F0E1"/>`);
  const wc1x = await rasterizeSvg(wcSvg, W, H);
  const wcDefault = vectorizeImageData(wc1x, W, H, cloneDefaultConfig());
  const wcHf = vectorizeImageData(wc1x, W, H, applyQualityPreset(cloneDefaultConfig(), 'high_fidelity'));
  console.log('');
  console.log('=== Putih #FFFFFF bersebelahan Krem #F5F0E1 ===');
  console.log(
    `default (tol=${defaultCfg.processing.palette_tolerance}): warna=${wcDefault.stats.detectedColors} (${wcDefault.palette.map((p) => p.hex).join(', ')})`
  );
  console.log(
    `high_fidelity (tol=${applyQualityPreset(cloneDefaultConfig(), 'high_fidelity').processing.palette_tolerance}): warna=${wcHf.stats.detectedColors} (${wcHf.palette.map((p) => p.hex).join(', ')})`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
