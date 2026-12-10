import {
  CurvePreset,
  CurvePrimitiveType,
  DetailLevel,
  VectorizerConfig,
} from './types';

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
      ? { minArea: 0.125, curveTol: 0.35, cornerDeg: 38 }
      : level === 'medium'
        ? { minArea: 1.0, curveTol: 0.55, cornerDeg: 44 }
        : { minArea: 3.5, curveTol: 0.9, cornerDeg: 56 };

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
