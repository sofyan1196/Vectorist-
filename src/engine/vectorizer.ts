import { buildPlanarGraph } from './planarGraph';
import { preprocessRaster, scalePlanarGraph } from './preprocess';
import { segmentImageColors } from './quantize';
import { assembleShapesAndExport } from './shapesAndExport';
import { VectorizerConfig, VectorizeResult } from './types';

export function vectorizeImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  config: VectorizerConfig
): VectorizeResult {
  const startMs =
    typeof performance !== 'undefined' ? performance.now() : Date.now();

  const restorationMode = config.processing.restoration_mode ?? 'off';
  const prep = preprocessRaster(data, width, height, restorationMode);
  const scaleSq = prep.scale * prep.scale;

  // Slightly relax curve tolerance when reconstructing pixelated/degraded rasters
  const baseTol = config.curve_error_tolerance;
  const effectiveCurveTol =
    restorationMode === 'strong'
      ? baseTol * 1.45 * prep.scale
      : restorationMode === 'light'
        ? baseTol * 1.2 * prep.scale
        : baseTol;

  const { labelMap, palette, alphaMap } = segmentImageColors(
    prep.data,
    prep.width,
    prep.height,
    config.processing.max_colors,
    config.processing.palette,
    config.processing.palette_tolerance
  );

  const paletteHexes = palette.map((p) => p.hex);

  const graph = buildPlanarGraph(
    prep.data,
    prep.width,
    prep.height,
    labelMap,
    alphaMap,
    paletteHexes,
    {
      minAreaPx: config.processing.shapes.min_area_px * scaleSq,
      subpixelPrecision: config.subpixel_precision,
      cornerThresholdDeg: config.corner_threshold_deg,
      curveErrorTolerance: effectiveCurveTol,
      allowedCurves: config.output.allowed_curves,
    }
  );

  if (prep.scale !== 1) {
    scalePlanarGraph(graph, 1 / prep.scale);
    for (const p of palette) {
      p.pixelCount = Math.max(1, Math.round(p.pixelCount / scaleSq));
    }
  }

  const assembled = assembleShapesAndExport(
    graph,
    width,
    height,
    config,
    startMs
  );

  return {
    svg: assembled.svg,
    dxf: assembled.dxf,
    shapes: assembled.shapes,
    edges: graph.edges,
    palette,
    gapFillerColors: assembled.gapFillerColors,
    stats: assembled.stats,
  };
}
