import {
  CurvePreset,
  CurvePrimitiveType,
  DetailLevel,
  QualityPreset,
  VectorizerConfig,
} from './types';

export interface QualityPresetMeta {
  id: QualityPreset;
  label: string;
  shortLabel: string;
  description: string;
}

export const QUALITY_PRESET_LIST: QualityPresetMeta[] = [
  {
    id: 'fast',
    label: 'Cepat (Fast)',
    shortLabel: 'Cepat',
    description: 'Prioritas kecepatan proses dengan penyederhanaan agresif.',
  },
  {
    id: 'balanced',
    label: 'Seimbang (Balanced)',
    shortLabel: 'Seimbang',
    description: 'Keseimbangan kecepatan dan akurasi bentuk/kurva.',
  },
  {
    id: 'high_fidelity',
    label: 'Fidelitas Tinggi',
    shortLabel: 'Tinggi',
    description: 'Prioritas presisi geometri, sub-piksel, dan detail halus.',
  },
  {
    id: 'precise_geometry',
    label: 'Geometri Presisi',
    shortLabel: 'Presisi',
    description: 'Prioritas lingkaran, garis lurus, sudut tajam, & busur CAD.',
  },
  {
    id: 'print_screen_print',
    label: 'Cetak & Sablon',
    shortLabel: 'Sablon',
    description: 'Palet warna bersih, path tertutup rapat, dan siap separasi cetak.',
  },
];

export function applyQualityPreset(
  config: VectorizerConfig,
  presetId: QualityPreset
): VectorizerConfig {
  if (presetId === 'fast') {
    return {
      ...config,
      subpixel_precision: false,
      corner_threshold_deg: 54,
      curve_error_tolerance: 0.85,
      processing: {
        ...config.processing,
        quality_preset: presetId,
        detail_level: 'low',
        restoration_mode: 'off',
        palette_tolerance: 32,
        shapes: { min_area_px: 3.0 },
      },
      output: {
        ...config.output,
        path_optimization: 'aggressive',
        shape_stacking: 'stacked',
        gap_filler: { ...config.output.gap_filler, enabled: false },
      },
    };
  }

  if (presetId === 'balanced') {
    return {
      ...config,
      subpixel_precision: true,
      corner_threshold_deg: 44,
      curve_error_tolerance: 0.5,
      processing: {
        ...config.processing,
        quality_preset: presetId,
        detail_level: 'medium',
        restoration_mode: 'off',
        palette_tolerance: 24,
        shapes: { min_area_px: 3.0 },
      },
      output: {
        ...config.output,
        path_optimization: 'balanced',
        shape_stacking: 'cutouts',
        parameterized_shapes: { flatten: false },
        allowed_curves: getAllowedCurvesForPreset('full'),
        gap_filler: { ...config.output.gap_filler, enabled: true, stroke_width: 1.25 },
      },
    };
  }

  if (presetId === 'high_fidelity') {
    return {
      ...config,
      subpixel_precision: true,
      corner_threshold_deg: 36,
      curve_error_tolerance: 0.3,
      processing: {
        ...config.processing,
        quality_preset: presetId,
        detail_level: 'high',
        palette_tolerance: 22,
        shapes: { min_area_px: 2.0 },
      },
      output: {
        ...config.output,
        path_optimization: 'minimal',
        shape_stacking: 'cutouts',
        parameterized_shapes: { flatten: false },
        allowed_curves: getAllowedCurvesForPreset('full'),
        gap_filler: { ...config.output.gap_filler, enabled: true, stroke_width: 1.0 },
      },
    };
  }

  if (presetId === 'precise_geometry') {
    return {
      ...config,
      subpixel_precision: true,
      corner_threshold_deg: 32,
      curve_error_tolerance: 0.32,
      processing: {
        ...config.processing,
        quality_preset: presetId,
        detail_level: 'high',
        palette_tolerance: 20,
        shapes: { min_area_px: 2.0 },
      },
      output: {
        ...config.output,
        path_optimization: 'balanced',
        shape_stacking: 'cutouts',
        parameterized_shapes: { flatten: false },
        allowed_curves: getAllowedCurvesForPreset('full'),
        gap_filler: { ...config.output.gap_filler, enabled: true, stroke_width: 1.0 },
      },
    };
  }

  // print_screen_print
  return {
    ...config,
    subpixel_precision: true,
    corner_threshold_deg: 40,
    curve_error_tolerance: 0.42,
    processing: {
      ...config.processing,
      quality_preset: presetId,
      detail_level: 'medium',
      restoration_mode: 'light',
      color_mode: 'limited_color',
      max_colors: config.processing.max_colors > 0 ? Math.min(8, config.processing.max_colors) : 8,
      palette_tolerance: 30,
      shapes: { min_area_px: 4.5 },
    },
    output: {
      ...config.output,
      path_optimization: 'balanced',
      shape_stacking: 'cutouts',
      parameterized_shapes: { flatten: false },
      allowed_curves: getAllowedCurvesForPreset('illustrator'),
      gap_filler: { ...config.output.gap_filler, enabled: false },
    },
  };
}

export function getAllowedCurvesForPreset(
  preset: CurvePreset
): Record<CurvePrimitiveType, boolean> {
  if (preset === 'illustrator') {
    return {
      line: true,
      cubic: true,
      quadratic: false,
      circular_arc: false,
      elliptical_arc: false,
    };
  }
  if (preset === 'cad') {
    return {
      line: true,
      cubic: false,
      quadratic: false,
      circular_arc: true,
      elliptical_arc: true,
    };
  }
  return {
    line: true,
    cubic: true,
    quadratic: true,
    circular_arc: true,
    elliptical_arc: true,
  };
}

export function normalizeArgbHex(rawHex: string): string {
  const trimmed = rawHex.trim();
  const normalized = trimmed.startsWith('#')
    ? trimmed.toUpperCase()
    : `#${trimmed.toUpperCase()}`;
  return normalized.length === 7 ? `${normalized}FF` : normalized;
}

export function applyDetailLevelPreset(
  config: VectorizerConfig,
  level: Exclude<DetailLevel, 'custom'>
): VectorizerConfig {
  const preset =
    level === 'high'
      ? { minArea: 2.0, curveTol: 0.35, cornerDeg: 38 }
      : level === 'medium'
        ? { minArea: 3.0, curveTol: 0.55, cornerDeg: 44 }
        : { minArea: 5.0, curveTol: 0.9, cornerDeg: 56 };

  return {
    ...config,
    corner_threshold_deg: preset.cornerDeg,
    curve_error_tolerance: preset.curveTol,
    processing: {
      ...config.processing,
      detail_level: level,
      shapes: {
        ...config.processing.shapes,
        min_area_px: preset.minArea,
      },
    },
  };
}
