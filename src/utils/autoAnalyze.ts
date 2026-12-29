import type { RasterDegradationReport } from '../engine/preprocess';
import type {
  AIAnalysisResult,
  ColorMode,
  CurvePreset,
  DetailLevel,
  ImageClassificationReport,
  PathOptimizationLevel,
  RasterRestorationMode,
  ShapeStacking,
} from '../engine/types';

export function recommendLocalTracingConfig(params: {
  classification?: ImageClassificationReport | null;
  degradation?: RasterDegradationReport | null;
  paletteHexes?: string[];
  width?: number;
  height?: number;
}): AIAnalysisResult {
  const cls = params.classification;
  const deg = params.degradation;
  const metrics = cls?.metrics;
  const category = cls?.category ?? 'flat_illustration';

  const uniqueColors = metrics?.uniqueColorEstimate ?? params.paletteHexes?.length ?? 8;
  const saturation = metrics?.saturationMean ?? 0.35;
  const darkInk = metrics?.darkInkRatio ?? 0.1;
  const gradient = metrics?.gradientRatio ?? 0.1;
  const sharpness = metrics?.edgeSharpnessRatio ?? 0.6;
  const isLowRes = Boolean(deg?.isLowRes || Math.max(params.width ?? 0, params.height ?? 0) < 420);
  const hasBlockNoise = Boolean(deg?.hasBlockNoise);
  const hasAliasing = Boolean(deg?.hasAliasing);

  // 1. Mode Warna Vektor
  let color_mode: ColorMode = 'full_color';
  if (category === 'line_drawing') {
    color_mode = 'pure_outline';
  } else if (saturation < 0.08 && (uniqueColors <= 4 || darkInk > 0.2)) {
    color_mode = 'monochrome';
  } else if (saturation < 0.09) {
    color_mode = 'grayscale';
  } else if (
    category === 'logo' ||
    category === 'typography' ||
    category === 'tshirt_graphic' ||
    uniqueColors <= 16
  ) {
    color_mode = 'limited_color';
  }

  // 2. Pemulihan Gambar Pecah
  let restoration_mode: RasterRestorationMode = 'off';
  if (isLowRes && hasBlockNoise) {
    restoration_mode = 'strong';
  } else if (hasBlockNoise || hasAliasing || isLowRes) {
    restoration_mode = 'light';
  } else if (
    (category === 'flat_illustration' ||
      category === 'logo' ||
      category === 'mascot' ||
      category === 'tshirt_graphic') &&
    gradient > 0.18
  ) {
    restoration_mode = 'flat';
  }

  // 3. Tingkat Detail
  let detail_level: DetailLevel = 'medium';
  if (
    (color_mode === 'monochrome' && (isLowRes || hasBlockNoise)) ||
    (category === 'logo' && uniqueColors <= 6 && !hasBlockNoise && sharpness > 0.65)
  ) {
    detail_level = 'low';
  } else if (
    category === 'mascot' ||
    category === 'flat_illustration' ||
    category === 'photograph' ||
    category === 'ai_artwork' ||
    (sharpness > 0.55 && !isLowRes && !hasBlockNoise)
  ) {
    detail_level = 'high';
  }

  // 4. Optimasi Path
  let path_optimization: PathOptimizationLevel = 'balanced';
  if (
    color_mode === 'monochrome' ||
    color_mode === 'pure_outline' ||
    hasBlockNoise ||
    (category === 'logo' && uniqueColors <= 5)
  ) {
    path_optimization = 'aggressive';
  } else if (detail_level === 'high' && !hasBlockNoise && !hasAliasing) {
    path_optimization = 'minimal';
  }

  // 5. Parameter pendukung
  const max_colors =
    color_mode === 'monochrome' || color_mode === 'pure_outline'
      ? 2
      : color_mode === 'limited_color'
        ? Math.max(2, Math.min(16, Math.round(uniqueColors || 8)))
        : 0;

  const min_area_px =
    restoration_mode === 'strong'
      ? 2.2
      : restoration_mode === 'light'
        ? 1.2
        : color_mode === 'monochrome' || path_optimization === 'aggressive'
          ? 0.8
          : 0.25;

  const palette_tolerance =
    restoration_mode === 'strong'
      ? 34
      : restoration_mode === 'light'
        ? 28
        : color_mode === 'full_color'
          ? 16
          : 22;

  const curve_error_tolerance =
    path_optimization === 'aggressive'
      ? 0.65
      : path_optimization === 'minimal'
        ? 0.38
        : 0.48;

  const shape_stacking: ShapeStacking =
    color_mode === 'monochrome' || color_mode === 'pure_outline'
      ? 'cutouts'
      : 'stacked';

  const curve_preset: CurvePreset =
    color_mode === 'pure_outline' || category === 'line_drawing'
      ? 'cad'
      : path_optimization === 'aggressive'
        ? 'illustrator'
        : 'full';

  const qualityScore = Math.max(
    30,
    Math.min(
      98,
      Math.round(
        sharpness * 65 +
          (isLowRes ? 0 : 18) +
          (hasBlockNoise ? 0 : 12) +
          (hasAliasing ? 0 : 5)
      )
    )
  );

  const bgCandidate = params.paletteHexes?.[0] ?? null;
  const shouldSuggestBg = Boolean(
    bgCandidate &&
      (bgCandidate.toUpperCase().startsWith('#FFFFFF') ||
        bgCandidate.toUpperCase().startsWith('#FE') ||
        bgCandidate.toUpperCase().startsWith('#F9')) &&
      (cls?.metrics.transparencyRatio ?? 0) < 0.05
  );

  return {
    summary: `Analisa lokal mendeteksi ${cls?.label ?? 'artwork grafis'} (${uniqueColors} warna estimasi) dengan rekomendasi mode warna ${color_mode}, detail ${detail_level}, pemulihan ${restoration_mode}, dan optimasi path ${path_optimization}.`,
    subjectType: cls?.label ?? 'Grafis Umum',
    qualityScore,
    isDegradedOrPixelated: isLowRes || hasBlockNoise || hasAliasing,
    symmetryAssessment:
      category === 'logo' || category === 'typography'
        ? 'Karakter logo/teks: prioritaskan sudut tajam dan konsistensi ketebalan.'
        : 'Struktur grafis umum: seimbangkan kehalusan kurva dengan keaslian bentuk.',
    detectedPrimitives:
      curve_preset === 'cad'
        ? ['garis lurus', 'busur geometri']
        : ['kurva Bézier halus', 'bidang warna solid'],
    edgeCharacteristics: hasBlockNoise
      ? 'Terdeteksi artefak blok JPEG / noise tepi.'
      : hasAliasing
        ? 'Terdeteksi tepi bergerigi ringan (anti-aliasing kasar).'
        : 'Tepi cukup bersih dan kontras stabil.',
    backgroundRecommendation: {
      shouldRemove: shouldSuggestBg,
      targetHex: shouldSuggestBg ? bgCandidate : null,
      reason: shouldSuggestBg
        ? 'Warna dominan terang terdeteksi seperti kanvas latar putih yang bisa dijadikan transparan.'
        : 'Tidak ada saran hapus latar otomatis.',
    },
    recommendedConfig: {
      max_colors,
      min_area_px,
      palette_tolerance,
      restoration_mode,
      color_mode,
      detail_level,
      path_optimization,
      curve_error_tolerance,
      shape_stacking,
      flatten_parameterized: color_mode === 'pure_outline',
      curve_preset,
      gap_filler_enabled: shape_stacking === 'stacked',
    },
    pipelineExplanation:
      'Dihitung langsung secara lokal di browser (0 kredit) berdasarkan klasifikasi struktur gambar, estimasi jumlah warna, ketajaman tepi, rasio saturasi, dan laporan degradasi raster.',
  };
}
