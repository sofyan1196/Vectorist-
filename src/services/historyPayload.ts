import {
  ColorMode,
  CurvePrimitiveType,
  DEFAULT_CONFIG,
  DxfCompatibilityLevel,
  PathOptimizationLevel,
  RasterRestorationMode,
  VectorizerConfig,
  VectorizeResult,
} from '../engine/types';

export const MAX_SVG_HISTORY_CHARS = 250_000;
export const MAX_TITLE_LENGTH = 120;
export const MAX_PALETTE_HEXES = 32;

export interface ConversionConfigSnapshot {
  max_colors: number;
  min_area_px: number;
  palette_tolerance: number;
  restoration_mode: RasterRestorationMode;
  curve_error_tolerance: number;
  corner_threshold_deg: number;
  path_optimization: PathOptimizationLevel;
  shape_stacking: 'cutouts' | 'stacked';
  draw_style: 'fill_shapes' | 'stroke_edges';
  flatten_parameterized: boolean;
  auto_remove_background: boolean;
  subpixel_precision: boolean;
  gap_filler_enabled: boolean;
  gap_filler_stroke_width: number;
  dxf_level: DxfCompatibilityLevel;
  outline_stroke_width: number;
  monochrome_threshold: number;
  allowed_curves: Record<CurvePrimitiveType, boolean>;
}

export interface ConversionHistoryPayload {
  ownerId: string;
  title: string;
  sourceType: 'sample' | 'upload';
  sampleId: string;
  width: number;
  height: number;
  detectedColors: number;
  outputShapes: number;
  svgByteSize: number;
  processingTimeMs: number;
  colorMode: ColorMode;
  canvasBackground: string;
  paletteHexes: string[];
  svgContent: string;
  svgTruncated: boolean;
  configSnapshot: ConversionConfigSnapshot;
}

export interface SavedConversionRecord extends ConversionHistoryPayload {
  id: string;
  createdAtMs: number;
  updatedAtMs: number;
}

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Math.round(val)));
}

function clampFloat(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return min;
  return Math.max(min, Math.min(max, Number(val)));
}

export function sanitizeHexOrEmpty(val: string | null | undefined): string {
  if (!val) return '';
  const norm = val.trim().toUpperCase();
  return /^#[0-9A-F]{6}([0-9A-F]{2})?$/.test(norm) ? norm : '';
}

export function toConfigSnapshot(
  config: VectorizerConfig
): ConversionConfigSnapshot {
  return {
    max_colors: clampInt(config.processing.max_colors, 0, 256),
    min_area_px: clampFloat(config.processing.shapes.min_area_px, 0, 12),
    palette_tolerance: clampInt(config.processing.palette_tolerance, 2, 96),
    restoration_mode: config.processing.restoration_mode,
    curve_error_tolerance: clampFloat(config.curve_error_tolerance, 0.2, 1.5),
    corner_threshold_deg: clampInt(config.corner_threshold_deg ?? 45, 15, 120),
    path_optimization: config.output.path_optimization ?? 'balanced',
    shape_stacking: config.output.shape_stacking,
    draw_style: config.output.draw_style,
    flatten_parameterized: Boolean(config.output.parameterized_shapes.flatten),
    auto_remove_background: Boolean(config.processing.auto_remove_background),
    subpixel_precision: Boolean(config.subpixel_precision),
    gap_filler_enabled: Boolean(config.output.gap_filler.enabled),
    gap_filler_stroke_width: clampFloat(
      config.output.gap_filler.stroke_width,
      0.5,
      4
    ),
    dxf_level: config.output.dxf.compatibility_level,
    outline_stroke_width: clampFloat(
      config.output.outline_stroke_width ?? 1.5,
      0.5,
      6
    ),
    monochrome_threshold: clampInt(
      config.processing.monochrome_threshold ?? -1,
      -1,
      254
    ),
    allowed_curves: {
      line: Boolean(config.output.allowed_curves.line),
      cubic: Boolean(config.output.allowed_curves.cubic),
      quadratic: Boolean(config.output.allowed_curves.quadratic),
      circular_arc: Boolean(config.output.allowed_curves.circular_arc),
      elliptical_arc: Boolean(config.output.allowed_curves.elliptical_arc),
    },
  };
}

export function restoreConfigFromSnapshot(
  snap: ConversionConfigSnapshot,
  colorMode: ColorMode
): VectorizerConfig {
  return {
    ...DEFAULT_CONFIG,
    curve_error_tolerance: clampFloat(snap.curve_error_tolerance, 0.2, 1.5),
    corner_threshold_deg: clampInt(snap.corner_threshold_deg, 15, 120),
    subpixel_precision: Boolean(snap.subpixel_precision),
    processing: {
      ...DEFAULT_CONFIG.processing,
      max_colors: clampInt(snap.max_colors, 0, 256),
      palette_tolerance: clampInt(snap.palette_tolerance, 2, 96),
      restoration_mode: snap.restoration_mode,
      color_mode: colorMode,
      detail_level: 'custom',
      auto_remove_background: Boolean(snap.auto_remove_background),
      monochrome_threshold: clampInt(snap.monochrome_threshold, -1, 254),
      palette: [],
      shapes: {
        min_area_px: clampFloat(snap.min_area_px, 0, 12),
      },
    },
    output: {
      ...DEFAULT_CONFIG.output,
      path_optimization: snap.path_optimization,
      shape_stacking: snap.shape_stacking,
      draw_style: snap.draw_style,
      outline_stroke_width: clampFloat(snap.outline_stroke_width, 0.5, 6),
      parameterized_shapes: {
        flatten: Boolean(snap.flatten_parameterized),
      },
      allowed_curves: {
        line: Boolean(snap.allowed_curves.line),
        cubic: Boolean(snap.allowed_curves.cubic),
        quadratic: Boolean(snap.allowed_curves.quadratic),
        circular_arc: Boolean(snap.allowed_curves.circular_arc),
        elliptical_arc: Boolean(snap.allowed_curves.elliptical_arc),
      },
      gap_filler: {
        enabled: Boolean(snap.gap_filler_enabled),
        stroke_width: clampFloat(snap.gap_filler_stroke_width, 0.5, 4),
      },
      dxf: {
        compatibility_level: snap.dxf_level,
      },
    },
  };
}

export function buildConversionPayload(params: {
  ownerId: string;
  title: string;
  sourceType: 'sample' | 'upload';
  sampleId?: string | null;
  result: VectorizeResult;
  config: VectorizerConfig;
  svgText: string;
  canvasBackground?: string | null;
}): ConversionHistoryPayload {
  const cleanTitle =
    params.title.trim().slice(0, MAX_TITLE_LENGTH) || 'Konversi Vektoris';
  const cleanSampleId =
    params.sourceType === 'sample'
      ? (params.sampleId || 'sample').trim().slice(0, 64)
      : '';

  const rawSvg = params.svgText ?? '';
  const svgTruncated = rawSvg.length > MAX_SVG_HISTORY_CHARS;
  const svgContent = svgTruncated ? '' : rawSvg;

  const paletteHexes = params.result.palette
    .slice(0, MAX_PALETTE_HEXES)
    .map((p) => sanitizeHexOrEmpty(p.displayHex || p.hex))
    .filter(Boolean);

  return {
    ownerId: params.ownerId.trim().slice(0, 128),
    title: cleanTitle,
    sourceType: params.sourceType,
    sampleId: cleanSampleId,
    width: clampInt(params.result.stats.width, 1, 16384),
    height: clampInt(params.result.stats.height, 1, 16384),
    detectedColors: clampInt(params.result.stats.detectedColors, 0, 512),
    outputShapes: clampInt(params.result.stats.outputShapes, 0, 50000),
    svgByteSize: clampInt(params.result.stats.svgByteSize, 0, 10485760),
    processingTimeMs: clampFloat(
      params.result.stats.processingTimeMs,
      0,
      300000
    ),
    colorMode: params.config.processing.color_mode ?? 'full_color',
    canvasBackground: sanitizeHexOrEmpty(params.canvasBackground),
    paletteHexes,
    svgContent,
    svgTruncated,
    configSnapshot: toConfigSnapshot(params.config),
  };
}
