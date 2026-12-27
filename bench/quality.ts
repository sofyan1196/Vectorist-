/**
 * Uji kualitas terhadap vektor ASLI (ground truth), bukan terhadap raster input.
 * Menjalankan: npx tsx bench/quality.ts [folderOutput]
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { applyQualityPreset } from '../src/engine/presets';
import { DEFAULT_CONFIG, VectorizerConfig } from '../src/engine/types';
import { evaluateRasterComparison } from '../src/engine/validationMetrics';
import { vectorizeImageData } from '../src/engine/vectorizer';

const W = 600;
const H = 400;
const REF = 4;

const svg = (body: string, bg = '#FFFFFF') =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="${bg}"/>${body}</svg>`;

const txt = (x: number, y: number, size: number, fill: string, t: string, family = 'DejaVu Sans', weight = 'normal') =>
  `<text x="${x}" y="${y}" font-family="${family}" font-weight="${weight}" font-size="${size}" fill="${fill}">${t}</text>`;

const SCENES: Record<string, string> = {
  logo: svg(
    `<circle cx="150" cy="160" r="112" fill="#1E3A8A"/><circle cx="150" cy="160" r="88" fill="#F59E0B"/>` +
      `<path d="M150 90C190 120 205 165 150 232C95 165 110 120 150 90Z" fill="#FFFFFF"/>` +
      txt(285, 150, 56, '#1E3A8A', 'NAYSOFT', 'DejaVu Sans', 'bold') +
      txt(288, 195, 26, '#B91C1C', 'Tracing Vectori', 'DejaVu Serif') +
      txt(288, 228, 15, '#111111', 'percetakan dan sablon sejak 2026')
  ),
  huruf: svg(
    txt(30, 100, 64, '#111111', 'Rajawali &amp; Co', 'DejaVu Serif', 'bold') +
      txt(30, 180, 40, '#065F46', 'Kopi Robusta Asli', 'DejaVu Serif') +
      txt(30, 240, 24, '#111111', 'Jl. Kalimantan No. 37 - Jember') +
      txt(30, 290, 16, '#111111', 'Buka setiap hari 08.00 - 21.00 WIB')
  ),
  kurva: svg(
    `<path d="M60 220C60 80 220 40 300 130S520 60 540 200S420 380 300 300S60 360 60 220Z" fill="#0F766E"/>` +
      `<path d="M150 220C160 150 250 130 300 190S440 160 450 230S360 300 300 255S145 290 150 220Z" fill="#FDE68A"/>` +
      `<path d="M230 215C260 180 340 180 372 215C340 250 262 250 230 215Z" fill="#BE123C"/>`
  ),
};

type Degrade = 'bersih' | 'jpeg70' | 'kecil' | 'buram';
const DEGRADES: Degrade[] = ['bersih', 'jpeg70', 'kecil', 'buram'];

async function raw(buf: ReturnType<typeof sharp>) {
  const { data, info } = await buf.flatten({ background: '#FFFFFF' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength), w: info.width, h: info.height };
}

async function makeInput(scene: string, d: Degrade) {
  const clean = await sharp(Buffer.from(scene)).png().toBuffer();
  if (d === 'bersih') return clean;
  if (d === 'jpeg70') return sharp(clean).flatten().jpeg({ quality: 70 }).toBuffer();
  if (d === 'kecil') return sharp(clean).resize(W / 2, H / 2).png().toBuffer();
  return sharp(clean).blur(1.1).png().toBuffer();
}

/**
 * @deprecated Legacy asymmetric ink-only mismatch (denominator = reference ink only).
 * Retained temporarily for historical Phase 0 comparison.
 */
function legacyMismatch(ref: Uint8ClampedArray, got: Uint8ClampedArray) {
  let ink = 0;
  let bad = 0;
  for (let i = 0; i < ref.length; i += 4) {
    if (ref[i] < 250 || ref[i + 1] < 250 || ref[i + 2] < 250) ink++;
    const d = Math.max(Math.abs(ref[i] - got[i]), Math.abs(ref[i + 1] - got[i + 1]), Math.abs(ref[i + 2] - got[i + 2]));
    if (d > 64) bad++;
  }
  return (bad / Math.max(1, ink)) * 100;
}

async function main() {
  const out = process.argv[2];
  if (out) fs.mkdirSync(out, { recursive: true });
  const rows: string[] = [];
  let sumLegacy = 0;
  let sumIoU = 0;
  let sumPrec = 0;
  let sumRec = 0;
  let sumBF1 = 0;
  let sumChamfer = 0;
  let sumFgCol = 0;
  let sumFgDE = 0;
  let n = 0;
  for (const [name, scene] of Object.entries(SCENES)) {
    const ref = await raw(sharp(Buffer.from(scene), { density: 72 * REF }).resize(W * REF, H * REF));
    for (const d of DEGRADES) {
      const input = await makeInput(scene, d);
      const img = await raw(sharp(input));
      for (const preset of ['default', 'high_fidelity'] as const) {
        let cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as VectorizerConfig;
        if (preset !== 'default') cfg = applyQualityPreset(cfg, preset);
        const t0 = Date.now();
        if (process.env.FLAT) cfg.processing.restoration_mode = 'flat';
        const res = vectorizeImageData(img.data, img.w, img.h, cfg);
        const ms = Date.now() - t0;
        const got = await raw(sharp(Buffer.from(res.svg)).resize(W * REF, H * REF, { fit: 'fill' }));
        const legacyPct = legacyMismatch(ref.data, got.data);
        const m = evaluateRasterComparison(ref.data, got.data, W * REF, H * REF, {
          foregroundMode: 'non_white',
          boundaryTolerancePx: 1.5,
          foregroundColorDeltaETol: 5.0,
        });
        const topoOk =
          Boolean(res.topologyReport?.isValid) &&
          m.missingHoleLoops === 0 &&
          m.extraHoleLoops === 0 &&
          m.componentCountDelta === 0;
        sumLegacy += legacyPct;
        sumIoU += m.geometryIoU;
        sumPrec += m.foregroundPrecision;
        sumRec += m.foregroundRecall;
        sumBF1 += m.boundaryF1;
        sumChamfer += m.symmetricChamferPx;
        sumFgCol += m.foregroundColorAccuracyPct;
        sumFgDE += m.meanForegroundDeltaE2000;
        n++;
        rows.push(
          `${name.padEnd(6)} ${d.padEnd(7)} ${preset.padEnd(14)} legacy=${legacyPct.toFixed(2).padStart(6)}%  IoU=${m.geometryIoU.toFixed(3)}  P=${m.foregroundPrecision.toFixed(3)}  R=${m.foregroundRecall.toFixed(3)}  bF1=${m.boundaryF1.toFixed(3)}  ch=${m.symmetricChamferPx.toFixed(2)}  fgAcc=${m.foregroundColorAccuracyPct.toFixed(1).padStart(5)}%  dE=${m.meanForegroundDeltaE2000.toFixed(2).padStart(5)}  topo=${topoOk ? 'OK' : 'DIFF'}  warna=${String(res.palette.length).padStart(2)}  svg=${(res.svg.length / 1024).toFixed(1).padStart(6)}KB  ${ms}ms`
        );
        if (out) {
          const base = path.join(out, `${name}-${d}-${preset}`);
          fs.writeFileSync(`${base}.svg`, res.svg);
          await sharp(Buffer.from(res.svg)).resize(W * 2, H * 2, { fit: 'fill' }).flatten({ background: '#fff' }).png().toFile(`${base}.png`);
          fs.writeFileSync(path.join(out, `${name}-${d}.input`), input);
        }
      }
    }
  }
  console.log(rows.join('\n'));
  console.log(
    `RATA-RATA: legacy=${(sumLegacy / n).toFixed(2)}% | IoU=${(sumIoU / n).toFixed(3)} | P=${(sumPrec / n).toFixed(3)} | R=${(sumRec / n).toFixed(3)} | bF1=${(sumBF1 / n).toFixed(3)} | Chamfer=${(sumChamfer / n).toFixed(2)}px | fgAcc=${(sumFgCol / n).toFixed(2)}% | meanFgDE=${(sumFgDE / n).toFixed(2)}`
  );
}

main();
