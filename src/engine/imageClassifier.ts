import { ImageCategory, ImageClassificationReport, QualityPreset } from './types';

const CATEGORY_META: Record<
  ImageCategory,
  { label: string; preset: QualityPreset; advisory: string }
> = {
  logo: {
    label: 'Logo / Emblem',
    preset: 'precise_geometry',
    advisory:
      'Gunakan preset Geometri Presisi agar lingkaran, garis lurus, sudut tajam, dan simetri terjaga akurat.',
  },
  flat_illustration: {
    label: 'Ilustrasi Datar',
    preset: 'high_fidelity',
    advisory:
      'Ilustrasi bidang warna datar ideal dengan preset Fidelitas Tinggi dan penghapusan bintik kecil.',
  },
  mascot: {
    label: 'Maskot / Karakter',
    preset: 'balanced',
    advisory:
      'Karakter ber-outline dan banyak lengkungan cocok memakai preset Seimbang dengan perlindungan sudut tajam.',
  },
  tshirt_graphic: {
    label: 'Grafis Kaos / Sablon',
    preset: 'print_screen_print',
    advisory:
      'Preset Cetak & Sablon membatasi warna bersih dengan kontur tertutup rapat dan pemisahan layer siap produksi.',
  },
  typography: {
    label: 'Teks & Tipografi',
    preset: 'precise_geometry',
    advisory:
      'Gunakan toleransi kurva ketat dan sudut tajam aktif agar serif, stem, dan lubang huruf tetap presisi.',
  },
  line_drawing: {
    label: 'Line Art / Sketsa Garis',
    preset: 'precise_geometry',
    advisory:
      'Direkomendasikan mode Hitam-Putih atau Pure Outline untuk hasil garis kontur yang tajam dan bersih.',
  },
  photograph: {
    label: 'Foto / Gradasi Kontinu',
    preset: 'balanced',
    advisory:
      'Catatan: Foto mengandung jutaan gradasi warna kontinu sehingga vektorisasi akan melakukan stilisasi & reduksi palet (bukan reproduksi fotografis 1:1).',
  },
  ai_artwork: {
    label: 'Artwork AI / Digital',
    preset: 'high_fidelity',
    advisory:
      'Artwork digital bergradasi halus mendapat hasil optimal dengan preset Fidelitas Tinggi dan pembersihan noise ringan.',
  },
};

/**
 * Deterministic raster image-type classifier (no external API required).
 * Samples color histogram bins, alpha coverage, gradient vs sharp step edges,
 * saturation, and ink ratios to classify into 8 processing categories.
 */
export function classifyRasterImage(
  data: Uint8ClampedArray,
  width: number,
  height: number
): ImageClassificationReport {
  const totalPx = Math.max(1, width * height);
  const step = Math.max(1, Math.floor(Math.sqrt(totalPx / 9000)));

  const colorBins = new Map<number, number>();
  let opaqueSamples = 0;
  let transparentSamples = 0;
  let darkInkSamples = 0;
  let highSatSamples = 0;
  let satSum = 0;
  let gradEdges = 0;
  let sharpEdges = 0;
  let totalEdges = 0;
  let flatInteriorSamples = 0;
  let neighborChecks = 0;

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const idx = (y * width + x) * 4;
      const a = data[idx + 3];
      if (a < 40) {
        transparentSamples++;
        continue;
      }
      opaqueSamples++;

      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];

      // 4-bit per channel bin (~4096 max bins) for fast color complexity estimation
      const bin = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      colorBins.set(bin, (colorBins.get(bin) ?? 0) + 1);

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
      satSum += sat;
      if (sat >= 0.48) highSatSamples++;
      if (lum < 58) darkInkSamples++;

      if (x + step < width && y + step < height) {
        const ir = (y * width + (x + step)) * 4;
        const id = ((y + step) * width + x) * 4;
        const dx =
          Math.abs(r - data[ir]) + Math.abs(g - data[ir + 1]) + Math.abs(b - data[ir + 2]);
        const dy =
          Math.abs(r - data[id]) + Math.abs(g - data[id + 1]) + Math.abs(b - data[id + 2]);
        const grad = Math.max(dx, dy);
        neighborChecks++;
        if (grad <= 6) {
          flatInteriorSamples++;
        }
        if (grad >= 2) {
          totalEdges++;
          if (grad >= 95) {
            sharpEdges++;
          } else if (grad <= 48) {
            gradEdges++;
          }
        }
      }
    }
  }

  const allSamples = Math.max(1, opaqueSamples + transparentSamples);
  const opaqueDenom = Math.max(1, opaqueSamples);
  const uniqueColorEstimate = colorBins.size;
  const domThreshold = Math.max(4, Math.floor(opaqueSamples * 0.004));
  let dominantColorCount = 0;
  let dominantMass = 0;
  for (const cnt of colorBins.values()) {
    if (cnt >= domThreshold) {
      dominantColorCount++;
      dominantMass += cnt;
    }
  }
  const dominantMassRatio = dominantMass / opaqueDenom;
  const flatInteriorRatio = neighborChecks > 0 ? flatInteriorSamples / neighborChecks : 1;
  // JPEG compression adds dozens of tiny ringing bins around flat ink edges; require high dominant-bin mass so smooth continuous gradients stay classified as photograph
  const isFlatPaletteArtwork =
    dominantColorCount >= 1 &&
    dominantColorCount <= 16 &&
    dominantMassRatio >= 0.78 &&
    flatInteriorRatio >= 0.5;
  const effectiveColors = isFlatPaletteArtwork ? dominantColorCount : uniqueColorEstimate;

  const transparencyRatio = transparentSamples / allSamples;
  const edgeSharpnessRatio = totalEdges > 0 ? sharpEdges / totalEdges : 1;
  const gradientRatio = totalEdges > 0 ? gradEdges / totalEdges : 0;
  const darkInkRatio = darkInkSamples / opaqueDenom;
  const saturationMean = satSum / opaqueDenom;
  const highSatRatio = highSatSamples / opaqueDenom;

  let category: ImageCategory = 'flat_illustration';
  let confidence = 0.7;

  if (saturationMean < 0.08 && effectiveColors <= 26 && darkInkRatio >= 0.05) {
    category = 'line_drawing';
    confidence = 0.88;
  } else if (
    effectiveColors <= 16 &&
    edgeSharpnessRatio >= 0.55 &&
    darkInkRatio >= 0.12 &&
    saturationMean < 0.25 &&
    width >= height * 1.35
  ) {
    category = 'typography';
    confidence = 0.82;
  } else if (
    !isFlatPaletteArtwork &&
    uniqueColorEstimate >= 120 &&
    (gradientRatio >= 0.42 || edgeSharpnessRatio < 0.25)
  ) {
    category = 'photograph';
    confidence = 0.86;
  } else if (!isFlatPaletteArtwork && uniqueColorEstimate >= 75 && gradientRatio >= 0.28) {
    category = 'ai_artwork';
    confidence = 0.76;
  } else if (
    effectiveColors <= 24 &&
    (transparencyRatio >= 0.12 || edgeSharpnessRatio >= 0.62)
  ) {
    category = 'logo';
    confidence = 0.84;
  } else if (
    highSatRatio >= 0.35 &&
    ((isFlatPaletteArtwork && dominantColorCount >= 3) ||
      (uniqueColorEstimate >= 8 && uniqueColorEstimate <= 45))
  ) {
    category = 'tshirt_graphic';
    confidence = 0.77;
  } else if (
    darkInkRatio >= 0.12 &&
    ((isFlatPaletteArtwork && dominantColorCount >= 3) ||
      (uniqueColorEstimate >= 10 && uniqueColorEstimate <= 65))
  ) {
    category = 'mascot';
    confidence = 0.75;
  } else {
    category = 'flat_illustration';
    confidence = 0.78;
  }

  const meta = CATEGORY_META[category];
  return {
    category,
    label: meta.label,
    confidence: Number(confidence.toFixed(2)),
    recommendedPreset: meta.preset,
    advisory: meta.advisory,
    isPhotoStylizedWarning: category === 'photograph',
    metrics: {
      uniqueColorEstimate,
      edgeSharpnessRatio: Number(edgeSharpnessRatio.toFixed(3)),
      gradientRatio: Number(gradientRatio.toFixed(3)),
      transparencyRatio: Number(transparencyRatio.toFixed(3)),
      darkInkRatio: Number(darkInkRatio.toFixed(3)),
      saturationMean: Number(saturationMean.toFixed(3)),
    },
  };
}
