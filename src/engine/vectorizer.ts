import { buildAdaptiveCacheKeySegment } from './adaptivePreprocess';
import { traceCenterlineStrokes } from './centerline';
import { applyCorners } from './cornerModel';
import { classifyRasterImage } from './imageClassifier';
import { extractPlanarTopology, fitPlanarCurves } from './planarGraph';
import { preprocessRaster, scalePlanarGraph } from './preprocess';
import { detectBorderBackgroundColor, segmentImageColors } from './quantize';
import { assembleShapesAndExport } from './shapesAndExport';
import {
  detectThinSubpixelRidges,
  injectThinRidgeRibbons,
} from './thinRidges';
import {
  computeGuidanceMapsSignature,
  computeRasterSignature,
  JobCancelledError,
  normalizeMlGuidanceMaps,
  PipelineStageCache,
} from './stageCache';
import {
  MlGuidanceMaps,
  PaletteEntry,
  PaletteRule,
  PipelineProgress,
  PipelineStageReport,
  VectorizerConfig,
  VectorizeResult,
} from './types';

export interface VectorizePipelineOptions {
  cache?: PipelineStageCache;
  sourceKey?: string;
  guidanceMaps?: MlGuidanceMaps;
  onProgress?: (progress: PipelineProgress) => void;
  shouldCancel?: () => boolean;
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export function vectorizeWithPipeline(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  config: VectorizerConfig,
  options: VectorizePipelineOptions = {}
): VectorizeResult {
  const startMs = nowMs();
  const cache = options.cache ?? new PipelineStageCache();
  const report: PipelineStageReport = {
    cacheHits: {
      preprocess: false,
      quantize: false,
      planar_graph: false,
      curve_fitting: false,
      export: false,
    },
    stageDurationsMs: {
      preprocess: 0,
      quantize: 0,
      planar_graph: 0,
      curve_fitting: 0,
      export: 0,
    },
  };

  const checkCancel = () => {
    if (options.shouldCancel?.()) {
      throw new JobCancelledError();
    }
  };

  const emitProgress = (
    stage: PipelineProgress['stage'],
    percent: number,
    label: string,
    cacheHit = false
  ) => {
    options.onProgress?.({ stage, percent, label, cacheHit });
  };

  const sourceSig =
    options.sourceKey || computeRasterSignature(data, width, height);
  const restorationMode = config.processing.restoration_mode ?? 'off';
  const colorMode = config.processing.color_mode ?? 'full_color';
  const monoThreshold = config.processing.monochrome_threshold ?? -1;

  const adaptiveMode = config.processing.adaptive_preprocess;
  const adaptiveActive = adaptiveMode === true || adaptiveMode === 'auto';
  const adaptiveOpts = config.processing.adaptive_options;
  const adaptiveKeySeg = buildAdaptiveCacheKeySegment(adaptiveMode, adaptiveOpts);

  // ---------------- STAGE 1: PREPROCESS ----------------
  checkCancel();
  const s1Start = nowMs();
  const s1Key = `${sourceSig}|rest:${restorationMode}|cm:${colorMode}|mt:${
    colorMode === 'monochrome' ? monoThreshold : 0
  }|${adaptiveKeySeg}`;
  let prep = cache.stage1?.key === s1Key ? cache.stage1.prep : null;
  let adaptiveReport = cache.stage1?.key === s1Key ? cache.stage1.adaptiveReport : undefined;
  if (prep) {
    report.cacheHits.preprocess = true;
    emitProgress('preprocess', 20, 'Pra-pemrosesan (cache)', true);
  } else {
    emitProgress('preprocess', 10, 'Pra-pemrosesan & restorasi tepi...', false);
    prep = preprocessRaster(
      data,
      width,
      height,
      restorationMode,
      colorMode,
      monoThreshold,
      adaptiveActive
        ? {
            enabled: adaptiveMode,
            options: adaptiveOpts,
            shouldCancel: options.shouldCancel,
          }
        : undefined
    );
    adaptiveReport = prep.adaptiveReport;
    cache.stage1 = { key: s1Key, prep, adaptiveReport };
    cache.stage2 = null;
    cache.stage3 = null;
    cache.stage4 = null;
    emitProgress('preprocess', 22, 'Pra-pemrosesan selesai', false);
  }
  report.stageDurationsMs.preprocess = Math.max(0, Math.round(nowMs() - s1Start));

  const scaleSq = prep.scale * prep.scale;

  // ---------------- STAGE 2: QUANTIZATION & BG ----------------
  checkCancel();
  const s2Start = nowMs();
  const effectiveMaxColors =
    colorMode === 'monochrome'
      ? 2
      : colorMode === 'limited_color' && config.processing.max_colors === 0
        ? 8
        : config.processing.max_colors;
  const colorSpace = config.processing.color_space ?? 'redmean';
  const autoRemoveBg = Boolean(config.processing.auto_remove_background);
  const rulesSig = JSON.stringify(
    config.processing.palette.map((r) => [r.sourceHex, r.targetHex, r.locked, r.action])
  );
  const simplifyGradients = Boolean(config.processing.simplify_gradients);
  const s2Key = `${s1Key}|cs:${colorSpace}|mc:${effectiveMaxColors}|pt:${config.processing.palette_tolerance}|bg:${autoRemoveBg}|sg:${simplifyGradients}|rules:${rulesSig}`;

  let s2 = cache.stage2?.key === s2Key ? cache.stage2 : null;
  if (s2) {
    report.cacheHits.quantize = true;
    emitProgress('quantize', 42, 'Segmentasi warna (cache)', true);
  } else {
    emitProgress('quantize', 32, 'Kuantisasi & pembersihan halo warna...', false);
    let detectedBgHex: string | null = null;
    let effectiveRules: PaletteRule[] = config.processing.palette;

    if (autoRemoveBg) {
      detectedBgHex = detectBorderBackgroundColor(
        prep.data,
        prep.width,
        prep.height
      );
      if (
        detectedBgHex &&
        !config.processing.palette.some(
          (r) => r.sourceHex.toUpperCase() === detectedBgHex
        )
      ) {
        effectiveRules = [
          ...config.processing.palette,
          {
            id: `auto-bg-${detectedBgHex}`,
            sourceHex: detectedBgHex,
            targetHex: '#00000000',
            locked: false,
            action: 'transparent',
          },
        ];
      }
    }

    const seg = segmentImageColors(
      prep.data,
      prep.width,
      prep.height,
      effectiveMaxColors,
      effectiveRules,
      config.processing.palette_tolerance,
      prep.scale,
      colorSpace,
      simplifyGradients
    );

    s2 = {
      key: s2Key,
      labelMap: seg.labelMap,
      palette: seg.palette,
      alphaMap: seg.alphaMap,
      detectedBackgroundHex: detectedBgHex,
    };
    cache.stage2 = s2;
    cache.stage3 = null;
    cache.stage4 = null;
    emitProgress('quantize', 46, 'Segmentasi warna selesai', false);
  }
  report.stageDurationsMs.quantize = Math.max(0, Math.round(nowMs() - s2Start));

  const paletteHexes = s2.palette.map((p) => p.hex);

  // ---------------- STAGE 3: PLANAR TOPOLOGY ----------------
  checkCancel();
  const s3Start = nowMs();
  const validGuidance = normalizeMlGuidanceMaps(options.guidanceMaps);
  const guidanceKeySeg = computeGuidanceMapsSignature(validGuidance);
  const s3Key = `${s2Key}|area:${config.processing.shapes.min_area_px}|sub:${config.subpixel_precision}|ml:${guidanceKeySeg}`;
  let topology = cache.stage3?.key === s3Key ? cache.stage3.topology : null;
  let thinRibbons = cache.stage3?.key === s3Key ? cache.stage3.thinRibbons ?? [] : [];
  if (topology) {
    report.cacheHits.planar_graph = true;
    emitProgress('planar_graph', 65, 'Grafik vektor planar (cache)', true);
  } else {
    emitProgress('planar_graph', 56, 'Membangun grafik vektor planar...', false);
    const ridgeRes = config.subpixel_precision
      ? detectThinSubpixelRidges(
          prep.data,
          prep.width,
          prep.height,
          s2.labelMap,
          s2.palette
        )
      : { cleanedLabelMap: s2.labelMap, ribbons: [] };
    thinRibbons = ridgeRes.ribbons;
    topology = extractPlanarTopology(
      prep.data,
      prep.width,
      prep.height,
      ridgeRes.cleanedLabelMap,
      s2.alphaMap,
      paletteHexes,
      {
        minAreaPx: config.processing.shapes.min_area_px * scaleSq,
        subpixelPrecision: config.subpixel_precision,
        sampleScale: prep.scale,
        guidanceMaps: validGuidance,
      }
    );
    cache.stage3 = { key: s3Key, topology, thinRibbons };
    cache.stage4 = null;
    emitProgress('planar_graph', 68, 'Topologi planar selesai', false);
  }
  report.stageDurationsMs.planar_graph = Math.max(
    0,
    Math.round(nowMs() - s3Start)
  );

  // ---------------- STAGE 4: CURVE FITTING ----------------
  checkCancel();
  const s4Start = nowMs();
  const baseTol = config.curve_error_tolerance;
  const effectiveCurveTol =
    restorationMode === 'strong'
      ? baseTol * 1.45 * prep.scale
      : restorationMode === 'light'
        ? baseTol * 1.2 * prep.scale
        : baseTol;
  const pathOpt = config.output.path_optimization ?? 'balanced';
  const curvesSig = JSON.stringify(config.output.allowed_curves);
  const s4Key = `${s3Key}|ct:${config.corner_threshold_deg}|tol:${effectiveCurveTol.toFixed(
    4
  )}|po:${pathOpt}|curves:${curvesSig}`;

  let graph = cache.stage4?.key === s4Key ? cache.stage4.graph : null;
  if (graph) {
    report.cacheHits.curve_fitting = true;
    emitProgress('curve_fitting', 84, 'Fitting kurva Bézier & busur (cache)', true);
  } else {
    emitProgress('curve_fitting', 76, 'Menghitung sudut & kurva Bézier...', false);
    graph = fitPlanarCurves(topology, {
      cornerThresholdDeg: config.corner_threshold_deg,
      curveErrorTolerance: effectiveCurveTol,
      allowedCurves: config.output.allowed_curves,
      pathOptimization: pathOpt,
      guidanceMaps: validGuidance,
    });
    if (thinRibbons.length > 0) {
      graph = injectThinRidgeRibbons(graph, thinRibbons, 1);
    }
    if (prep.scale !== 1) {
      scalePlanarGraph(graph, 1 / prep.scale);
    }
    cache.stage4 = { key: s4Key, graph, scale: prep.scale };
    emitProgress('curve_fitting', 88, 'Fitting kurva selesai', false);
  }
  report.stageDurationsMs.curve_fitting = Math.max(
    0,
    Math.round(nowMs() - s4Start)
  );

  // Clone palette entries cleanly with scaled pixelCounts so cached Stage 2 never mutates
  const paletteOut: PaletteEntry[] = s2.palette.map((p) => ({
    ...p,
    pixelCount:
      prep!.scale !== 1
        ? Math.max(1, Math.round(p.pixelCount / scaleSq))
        : p.pixelCount,
  }));

  // ---------------- STAGE 5: EXPORT ASSEMBLY ----------------
  checkCancel();
  const s5Start = nowMs();
  emitProgress('export', 94, 'Menyusun SVG, primitif, & DXF...', false);
  const isCenterline = config.output.draw_style === 'centerline';
  const effectiveGraph =
    !isCenterline && config.corner_edit
      ? applyCorners(graph, config.corner_edit, { width, height })
      : graph;
  const assembled = assembleShapesAndExport(
    effectiveGraph,
    width,
    height,
    config,
    startMs
  );
  const centerlineResult = isCenterline
    ? traceCenterlineStrokes(data, width, height, {
        simplifyTolerance: Math.max(0.35, config.curve_error_tolerance * 1.25),
        decimals: pathOpt === 'minimal' ? 3 : pathOpt === 'aggressive' ? 1 : 2,
      })
    : null;

  const finalSvg = centerlineResult ? centerlineResult.svg : assembled.svg;
  const finalDxf = centerlineResult ? centerlineResult.dxf : assembled.dxf;
  const finalStats = centerlineResult
    ? {
        ...assembled.stats,
        svgByteSize: new Blob([finalSvg]).size,
        centerlineStrokeCount: centerlineResult.strokes.length,
      }
    : assembled.stats;

  report.stageDurationsMs.export = Math.max(0, Math.round(nowMs() - s5Start));
  emitProgress('export', 100, 'Selesai', false);

  const imageClassification = classifyRasterImage(data, width, height);

  return {
    svg: finalSvg,
    dxf: finalDxf,
    shapes: assembled.shapes,
    edges: effectiveGraph.edges,
    baseEdges: effectiveGraph !== graph ? graph.edges : undefined,
    palette: paletteOut,
    gapFillerColors: centerlineResult ? [] : assembled.gapFillerColors,
    detectedBackgroundHex: s2.detectedBackgroundHex,
    stageReport: report,
    topologyReport: assembled.topologyReport,
    symmetryReport: assembled.symmetryReport,
    geometryReport: assembled.geometryReport,
    imageClassification,
    ...(adaptiveReport ? { adaptivePreprocess: adaptiveReport } : {}),
    centerlineStrokes: centerlineResult?.strokes,
    stats: finalStats,
  };
}

export function vectorizeImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  config: VectorizerConfig
): VectorizeResult {
  return vectorizeWithPipeline(data, width, height, config);
}
