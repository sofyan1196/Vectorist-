import type { CenterlineStroke } from './centerline';

export type CurvePrimitiveType =
  | 'line'
  | 'cubic'
  | 'quadratic'
  | 'circular_arc'
  | 'elliptical_arc';

export type CurvePreset = 'full' | 'illustrator' | 'cad';

export type DrawStyle = 'fill_shapes' | 'stroke_edges' | 'centerline';
export type ColorSpaceMetric = 'redmean' | 'oklab';
export type ShapeStacking = 'cutouts' | 'stacked';
export type DxfCompatibilityLevel = 'R12' | 'R2000' | 'R2018';

export type RasterRestorationMode = 'off' | 'light' | 'strong' | 'flat';
export type ColorMode =
  | 'full_color'
  | 'limited_color'
  | 'grayscale'
  | 'monochrome'
  | 'pure_outline';
export type DetailLevel = 'low' | 'medium' | 'high' | 'custom';
export type PathOptimizationLevel = 'minimal' | 'balanced' | 'aggressive';
export type InputResolutionMode = 'fast_preview' | 'high_quality';

export type QualityPreset =
  | 'fast'
  | 'balanced'
  | 'high_fidelity'
  | 'precise_geometry'
  | 'print_screen_print';

export type ImageCategory =
  | 'logo'
  | 'flat_illustration'
  | 'mascot'
  | 'tshirt_graphic'
  | 'typography'
  | 'line_drawing'
  | 'photograph'
  | 'ai_artwork';

export interface ImageClassificationReport {
  category: ImageCategory;
  label: string;
  confidence: number;
  recommendedPreset: QualityPreset;
  advisory: string;
  isPhotoStylizedWarning: boolean;
  metrics: {
    uniqueColorEstimate: number;
    edgeSharpnessRatio: number;
    gradientRatio: number;
    transparencyRatio: number;
    darkInkRatio: number;
    saturationMean: number;
  };
}

export interface SymmetryReport {
  horizontalScore: number; // Mirror across vertical center line (X-axis symmetry)
  verticalScore: number; // Mirror across horizontal center line (Y-axis symmetry)
  radialScore: number;
  rotationalOrder: number | null; // e.g. 2, 3, 4, 5, 6, 8
  rotationalScore: number;
  hasHorizontal: boolean;
  hasVertical: boolean;
  hasRadial: boolean;
  axisX: number;
  axisY: number;
  summary: string;
}

export interface VectorGraphTopologyReport {
  isValid: boolean;
  faceCount: number;
  edgeCount: number;
  sharedEdgeCount: number;
  boundaryEdgeCount: number;
  vertexCount: number;
  closedLoopCount: number;
  holeLoopCount: number;
  openEdgeErrors: number;
  orientationErrors: number;
  orphanFaceErrors: number;
  backgroundRegionIds: number[];
  internalWhiteRegionIds: number[];
  neighborMap: Record<number, number[]>;
  messages: string[];
}

export type PipelineStage =
  | 'preprocess'
  | 'quantize'
  | 'planar_graph'
  | 'curve_fitting'
  | 'export';

export interface PipelineProgress {
  stage: PipelineStage;
  percent: number;
  label: string;
  cacheHit?: boolean;
}

export interface PipelineStageReport {
  cacheHits: Record<PipelineStage, boolean>;
  stageDurationsMs: Record<PipelineStage, number>;
}

export interface PaletteRule {
  id: string;
  sourceHex: string; // #RRGGBBAA
  targetHex: string; // #RRGGBBAA (#00000000 = transparent)
  locked: boolean;
  action: 'keep' | 'remap' | 'transparent' | 'merge';
}

export interface RestorationValues {
  palette_tolerance: number;
  min_area_px: number;
  curve_error_tolerance: number;
  detail_level?: DetailLevel;
}

/** Non-destructive background removal, applied when the document is built. */
export interface BackgroundEdit {
  remove: boolean;
  mode: 'mask' | 'color';
  points: Array<{ x: number; y: number }>; // shapes flipped one by one
  colors: string[]; // #RRGGBBAA flipped as a whole
}

export interface GeometryEditSettings {
  enabled: boolean;
  symmetry: {
    enabled: boolean;
    horizontal: boolean;
    vertical: boolean;
  };
  repeatedGroupIds: string[];
  disabledPrimitiveKinds: ParameterizedShapeKind[];
  disabledShapeIds: number[]; // regionIds forced to raw curves
}

export interface RepeatedShapeGroup {
  id: string;
  colorHex: string;
  regionIds: number[];
  kind: ParameterizedShapeKind | 'freeform';
  avgWidth: number;
  avgHeight: number;
  avgAreaPx: number;
}

export interface DetectedPrimitiveItem {
  regionId: number;
  colorHex: string;
  kind: ParameterizedShapeKind;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  width?: number;
  height?: number;
  cornerRadius?: number;
  rotationDeg: number;
}

export interface GeometryReport {
  symmetryCount: number;
  repeatedGroups: RepeatedShapeGroup[];
  primitives: DetectedPrimitiveItem[];
}

export interface AdaptivePreprocessOptions {
  /** Enable YCbCr chroma ringing, edge-band ringing suppression, and 8x8 deblocking. Default true when adaptive is enabled. */
  jpeg_cleanup?: boolean;
  /** Enforce premultiplied-alpha filtering and preserve original alpha channel. Default true when adaptive is enabled. */
  alpha_safe_filter?: boolean;
  /** Enable selective noise-aware bilateral/despeckle filtering with thin-detail guards. Default true when adaptive is enabled. */
  adaptive_denoise?: boolean;
  /** Stage 2C: Selective anti-aliasing edge reconstruction (distinguishes AA ramps from blur/JPEG ringing). Default true when adaptive is enabled. */
  aa_reconstruct?: boolean;
  /** Stage 2C: Edge-aware sharpening strictly clamped to [min3x3, max3x3]. Default false (opt-in feature flag). */
  edge_sharpen?: boolean;
  /** Stage 2C: Enhanced thin-detail guard protecting 0.6–1.5 px lines, diagonals, and short (< 10 px) features. Default true when adaptive is enabled. */
  thin_detail_preserve?: boolean;
  /** Stage 2C: Hole & letter counter guard (A, B, D, O, P, R, Q) plus targeted JPEG counter-interior ringing cleanup. Default true when adaptive is enabled. */
  hole_preserve?: boolean;
  /** Stage 2C: Edge-aware sharpening strength in [0, 1]. Default 0.3. */
  sharpening_strength?: number;
  /** Stage 2C: Minimum local luma gradient to activate sharpening in [0, 120]. Default 18. */
  edge_threshold?: number;
  /** Stage 2C: Halo & JPEG-ringing suppression weight in [0, 1]. Default 0.85. */
  halo_protection?: number;
  /** Stage 2C: Maximum per-channel sharpening delta in [0, 64], additionally clamped to [min3x3, max3x3]. Default 16. */
  max_deviation?: number;
}

export type AdaptivePreprocessMode = boolean | 'auto';

export interface CompactExportOptions {
  /** Omit the <g id="gap-filler"> anti-seam stroke layer for smaller web export. */
  omitGapFiller?: boolean;
  /** Merge disjoint same-color cutout <path> elements into compound paths using fill-rule="evenodd". */
  mergeSameColorPaths?: boolean;
  /** Strip editor metadata attributes (id, data-stacking, data-color-mode, data-shape) and minify whitespace. */
  stripMetadata?: boolean;
}

export interface AdaptivePreprocessSummary {
  profile:
    | 'CLEAN_LOGO'
    | 'JPEG_LOGO'
    | 'SMALL_TEXT'
    | 'LARGE_TYPOGRAPHY'
    | 'SOLID_ILLUSTRATION'
    | 'DETAILED_ILLUSTRATION'
    | 'THIN_LINE_ART'
    | 'TRANSPARENT_ARTWORK'
    | 'UNKNOWN';
  secondaryProfile:
    | 'CLEAN_LOGO'
    | 'JPEG_LOGO'
    | 'SMALL_TEXT'
    | 'LARGE_TYPOGRAPHY'
    | 'SOLID_ILLUSTRATION'
    | 'DETAILED_ILLUSTRATION'
    | 'THIN_LINE_ART'
    | 'TRANSPARENT_ARTWORK'
    | 'UNKNOWN'
    | null;
  confidence: number;
  usedLegacyFallback: boolean;
  appliedSteps: string[];
  modifiedPixelCount: number;
  durationMs: number;
}

/**
 * Optional synchronous ML probability maps (0..255 grayscale typed arrays).
 * PNG decoding happens outside the engine (client/worker); invalid or mismatched
 * buffers are ignored safely with automatic fallback to local geometry.
 */
export interface MlGuidanceMaps {
  width: number;
  height: number;
  segMask?: Uint8Array;
  edgeProb?: Uint8Array;
  cornerProb?: Uint8Array;
}

export interface VectorizerConfig {
  processing: {
    max_colors: number; // 0 = auto, 2..256
    palette_tolerance: number; // ARGB Euclidean distance tolerance (0..120)
    restoration_mode: RasterRestorationMode;
    /** Opt-in Stage 2B/2C adaptive preprocessing. `false`/undefined = legacy, `true` = force on, `'auto'` = JPEG/degradation gated. */
    adaptive_preprocess?: AdaptivePreprocessMode;
    /** Optional granular feature toggles when adaptive_preprocess is true or 'auto'. */
    adaptive_options?: AdaptivePreprocessOptions;
    /** Values before/after the strong preset, so turning it off restores them. */
    restoration_backup?: {
      before: RestorationValues;
      applied: RestorationValues;
    };
    color_mode?: ColorMode;
    color_space?: ColorSpaceMetric;
    symmetry_snap?: boolean;
    detail_level?: DetailLevel;
    quality_preset?: QualityPreset;
    auto_remove_background?: boolean;
    /** Aggressively merges adjacent similar gradient shades into flatter bands. */
    simplify_gradients?: boolean;
    monochrome_threshold?: number; // -1 = Otsu auto, 0..255 manual
    palette: PaletteRule[];
    shapes: {
      min_area_px: number; // default 0.125
    };
  };
  output: {
    parameterized_shapes: {
      flatten: boolean;
    };
    allowed_curves: Record<CurvePrimitiveType, boolean>;
    draw_style: DrawStyle;
    shape_stacking: ShapeStacking;
    path_optimization?: PathOptimizationLevel;
    outline_stroke_width?: number;
    gap_filler: {
      enabled: boolean;
      stroke_width: number; // default 1.25
    };
    dxf: {
      compatibility_level: DxfCompatibilityLevel;
    };
    /** Optional compact SVG export mode for web delivery. Undefined/false preserves standard editor-compatible SVG. */
    compact_export?: boolean | CompactExportOptions;
  };
  subpixel_precision: boolean;
  corner_threshold_deg: number; // e.g. 42 deg
  curve_error_tolerance: number; // e.g. 0.45 px
  corner_edit?: CornerEditSettings;
  background?: BackgroundEdit;
  geometry_edit?: GeometryEditSettings;
}

export type CornerEditMode = 'auto' | 'all_sharp' | 'all_round';
export type CornerRadiusMode = 'default' | 'relative';

export interface CornerEditManualOverride {
  x: number;
  y: number;
  type: 'sharp' | 'rounded';
  radius?: number;
}

export interface CornerEditSettings {
  mode: CornerEditMode;
  sharpCount: number | null;
  radiusMode: CornerRadiusMode;
  relative: number; // -100..100
  manual: CornerEditManualOverride[];
}

export interface Point2D {
  x: number;
  y: number;
  isCorner?: boolean;
}

export type CurveSegment =
  | { type: 'line'; p0: Point2D; p1: Point2D }
  | { type: 'quadratic'; p0: Point2D; p1: Point2D; p2: Point2D }
  | { type: 'cubic'; p0: Point2D; p1: Point2D; p2: Point2D; p3: Point2D }
  | {
      type: 'circular_arc';
      p0: Point2D;
      p1: Point2D;
      r: number;
      largeArc: 0 | 1;
      sweep: 0 | 1;
      cx: number;
      cy: number;
    }
  | {
      type: 'elliptical_arc';
      p0: Point2D;
      p1: Point2D;
      rx: number;
      ry: number;
      xAxisRotation: number;
      largeArc: 0 | 1;
      sweep: 0 | 1;
    };

export interface PlanarEdge {
  id: number;
  leftRegion: number; // -1 for exterior
  rightRegion: number; // -1 for exterior
  startVertex: Point2D;
  endVertex: Point2D;
  rawPoints: Point2D[];
  simplifiedPoints: Point2D[];
  cornerIndices: number[];
  segments: CurveSegment[];
  isClosedLoop: boolean;
  avgGapColorHex: string | null;
  cornerEdited?: boolean; // set by applyCorners; such shapes are never exported as primitives
}

export type ParameterizedShapeKind =
  | 'circle'
  | 'ellipse'
  | 'rounded_rect'
  | 'isosceles_triangle'
  | 'star'
  | 'd_shape';

export interface ParameterizedShapeMeta {
  kind: ParameterizedShapeKind;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  width?: number;
  height?: number;
  cornerRadius?: number;
  rotationDeg: number;
  pointsCount?: number;
  innerRadius?: number;
  confidence: number;
}

export interface PlanarLoop {
  edgeRefs: Array<{ edgeId: number; reversed: boolean }>;
  areaSigned: number;
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
}

export interface PlanarShape {
  id: number;
  regionId: number;
  colorHex: string; // #RRGGBBAA
  areaPx: number;
  outerLoop: PlanarLoop;
  holeLoops: PlanarLoop[];
  parameterized: ParameterizedShapeMeta | null;
  parentRegionId: number | null;
  neighborRegionIds?: number[];
  isBackgroundCandidate?: boolean;
  depth: number;
}

export interface PaletteEntry {
  hex: string; // #RRGGBBAA
  displayHex: string; // #RRGGBB
  alpha: number; // 0..255
  pixelCount: number;
  percentage: number;
  locked: boolean;
  isTransparent: boolean;
  isGapFillerColor?: boolean;
}

export interface VectorizeStats {
  width: number;
  height: number;
  detectedColors: number;
  outputShapes: number;
  holeLoops: number;
  planarEdges: number;
  vertices: number;
  sharpCorners: number;
  smoothNodes: number;
  removedNoiseShapes: number;
  parameterizedCount: number;
  parameterizedBreakdown: Partial<Record<ParameterizedShapeKind, number>>;
  curveCounts: Record<CurvePrimitiveType, number>;
  symmetrySummary: string;
  processingTimeMs: number;
  svgByteSize: number;
  centerlineStrokeCount?: number;
}

export interface VectorizeResult {
  svg: string;
  dxf: string;
  shapes: PlanarShape[];
  edges: PlanarEdge[];
  baseEdges?: PlanarEdge[];
  palette: PaletteEntry[];
  gapFillerColors: string[];
  detectedBackgroundHex?: string | null;
  stageReport?: PipelineStageReport;
  topologyReport?: VectorGraphTopologyReport;
  symmetryReport?: SymmetryReport;
  geometryReport?: GeometryReport;
  imageClassification?: ImageClassificationReport;
  adaptivePreprocess?: AdaptivePreprocessSummary;
  centerlineStrokes?: CenterlineStroke[];
  stats: VectorizeStats;
}

export interface AIAnalysisResult {
  summary: string;
  subjectType: string;
  qualityScore: number;
  isDegradedOrPixelated: boolean;
  symmetryAssessment: string;
  detectedPrimitives: string[];
  edgeCharacteristics: string;
  backgroundRecommendation: {
    shouldRemove: boolean;
    targetHex: string | null;
    reason: string;
  };
  recommendedConfig: {
    max_colors: number;
    min_area_px: number;
    palette_tolerance: number;
    restoration_mode: RasterRestorationMode;
    color_mode?: ColorMode;
    detail_level?: DetailLevel;
    path_optimization?: PathOptimizationLevel;
    curve_error_tolerance: number;
    shape_stacking: ShapeStacking;
    flatten_parameterized: boolean;
    curve_preset: CurvePreset;
    gap_filler_enabled: boolean;
  };
  pipelineExplanation: string;
}

export const DEFAULT_CONFIG: VectorizerConfig = {
  processing: {
    max_colors: 0,
    palette_tolerance: 22,
    restoration_mode: 'off',
    color_mode: 'full_color',
    detail_level: 'high',
    auto_remove_background: false,
    monochrome_threshold: -1,
    palette: [],
    shapes: {
      min_area_px: 3.0,
    },
  },
  output: {
    parameterized_shapes: {
      flatten: false,
    },
    allowed_curves: {
      line: true,
      cubic: true,
      quadratic: true,
      circular_arc: true,
      elliptical_arc: true,
    },
    draw_style: 'fill_shapes',
    shape_stacking: 'cutouts',
    path_optimization: 'balanced',
    outline_stroke_width: 1.5,
    gap_filler: {
      enabled: true,
      stroke_width: 1.25,
    },
    dxf: {
      compatibility_level: 'R2000',
    },
  },
  subpixel_precision: true,
  corner_threshold_deg: 42,
  curve_error_tolerance: 0.45,
};
