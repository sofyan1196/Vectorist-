import sharp from 'sharp';
import { sampleEllipticalArc } from './curveSampling';
import { VectorizeResult } from './types';
import {
  evaluateRasterComparison,
  EvaluationOptions,
  RasterComparisonMetrics,
  rasterizeVectorResult,
} from './validationMetrics';

export interface SvgSupportReport {
  supportedPrimitives: {
    path: number;
    circle: number;
    ellipse: number;
    rect: number;
    polygon: number;
    polyline: number;
    line: number;
  };
  hasEvenOddFillRule: boolean;
  hasEllipticalArcs: boolean;
  hasRotatedTransforms: boolean;
  hasClosedPaths: boolean;
  hasGapFiller: boolean;
  hasPureOutline: boolean;
  hasStrokeEdges: boolean;
  unsupportedForSoftwareRasterizer: string[];
  unsupportedSvgFeatures: string[];
  invalidSegments: number;
  fullySupportedForSoftwareRoundTrip: boolean;
}

export interface SvgRasterizeOptions {
  /** Supersampling factor applied via SVG density before resize. Default: 1. */
  scale?: number;
  /** Optional opaque matte background (e.g. '#FFFFFF'). When omitted, alpha transparency is preserved. */
  background?: string;
}

export interface SvgRoundTripOptions extends EvaluationOptions {
  /** Resolution multiplier for SVG rasterization (when comparing with referenceRaster). Default: 1. */
  scale?: number;
  /** Optional background flattening color passed to sharp. Omitted by default to preserve alpha. */
  background?: string;
  /** Minimum acceptable IoU for equivalence check. Default: 0.95. */
  minIoU?: number;
  /** Minimum acceptable Boundary F1 for equivalence check. Default: 0.95. */
  minBoundaryF1?: number;
  /** Maximum acceptable mean foreground CIEDE2000 for equivalence check. Default: 2.0. */
  maxMeanDeltaE2000?: number;
  /** Optional external ground-truth RGBA buffer matching (width*scale, height*scale). */
  referenceRaster?: Uint8ClampedArray;
}

export interface SvgRoundTripReport {
  width: number;
  height: number;
  scale: number;
  support: SvgSupportReport;
  /** Comparison between internal software rasterization (1x) and sharp-rasterized exported SVG (1x). */
  metrics: RasterComparisonMetrics;
  /** Optional comparison between an external ground-truth raster and sharp-rasterized exported SVG (at scale). */
  referenceMetrics?: RasterComparisonMetrics;
  /** True only when all features are supported, topology matches, and thresholds pass. */
  equivalent: boolean;
  issues: string[];
}

const UNSUPPORTED_SVG_TAGS: Array<{ name: string; re: RegExp }> = [
  { name: 'filter', re: /<filter\b/i },
  { name: 'clipPath', re: /<clipPath\b/i },
  { name: 'mask', re: /<mask\b/i },
  { name: 'linearGradient', re: /<linearGradient\b/i },
  { name: 'radialGradient', re: /<radialGradient\b/i },
  { name: 'pattern', re: /<pattern\b/i },
  { name: 'text', re: /<text\b/i },
  { name: 'image', re: /<image\b/i },
];

function countMatches(src: string, re: RegExp): number {
  const m = src.match(re);
  return m ? m.length : 0;
}

/**
 * Explicitly inspects exported SVG markup and optional VectorizeResult geometry
 * to detect supported primitives, curve features, invalid arcs, and unsupported features.
 * Never silently skips unsupported geometry.
 */
export function inspectSvgSupport(
  svg: string,
  result?: VectorizeResult
): SvgSupportReport {
  const supportedPrimitives = {
    path: countMatches(svg, /<path\b/gi),
    circle: countMatches(svg, /<circle\b/gi),
    ellipse: countMatches(svg, /<ellipse\b/gi),
    rect: countMatches(svg, /<rect\b/gi),
    polygon: countMatches(svg, /<polygon\b/gi),
    polyline: countMatches(svg, /<polyline\b/gi),
    line: countMatches(svg, /<line\b/gi),
  };

  const pathDMatches = [...svg.matchAll(/\bd="([^"]*)"/gi)].map((m) => m[1]);
  const hasEllipticalArcs = pathDMatches.some((d) => /(^|[\s,])([Aa])\s*[-+]?\d/.test(d));
  const hasClosedPaths = pathDMatches.some((d) => /[Zz]\s*($|[\s,])/.test(d));
  const hasEvenOddFillRule = /fill-rule\s*=\s*"evenodd"/i.test(svg);
  const hasRotatedTransforms = /transform\s*=\s*"[^"]*rotate\(/i.test(svg);

  const hasGapFiller = /id\s*=\s*"gap-filler"/i.test(svg);
  const hasPureOutline = /data-color-mode\s*=\s*"pure_outline"/i.test(svg);
  const hasStrokeEdges = /id\s*=\s*"planar-stroke-edges"/i.test(svg);

  const unsupportedForSoftwareRasterizer: string[] = [];
  if (hasGapFiller) unsupportedForSoftwareRasterizer.push('gap_filler');
  if (hasPureOutline) unsupportedForSoftwareRasterizer.push('pure_outline');
  if (hasStrokeEdges) unsupportedForSoftwareRasterizer.push('stroke_edges');

  const unsupportedSvgFeatures: string[] = [];
  for (const tag of UNSUPPORTED_SVG_TAGS) {
    if (tag.re.test(svg)) unsupportedSvgFeatures.push(tag.name);
  }

  let invalidSegments = 0;
  if (result) {
    for (const edge of result.edges) {
      for (const seg of edge.segments) {
        if (seg.type === 'elliptical_arc') {
          if (!sampleEllipticalArc(seg).valid) invalidSegments++;
        } else if (seg.type === 'circular_arc') {
          if (
            !Number.isFinite(seg.r) ||
            seg.r < 0 ||
            !Number.isFinite(seg.cx) ||
            !Number.isFinite(seg.cy) ||
            !Number.isFinite(seg.p0.x) ||
            !Number.isFinite(seg.p0.y) ||
            !Number.isFinite(seg.p1.x) ||
            !Number.isFinite(seg.p1.y)
          ) {
            invalidSegments++;
          }
        }
      }
    }
  }

  const fullySupportedForSoftwareRoundTrip =
    unsupportedForSoftwareRasterizer.length === 0 &&
    unsupportedSvgFeatures.length === 0 &&
    invalidSegments === 0;

  return {
    supportedPrimitives,
    hasEvenOddFillRule,
    hasEllipticalArcs,
    hasRotatedTransforms,
    hasClosedPaths,
    hasGapFiller,
    hasPureOutline,
    hasStrokeEdges,
    unsupportedForSoftwareRasterizer,
    unsupportedSvgFeatures,
    invalidSegments,
    fullySupportedForSoftwareRoundTrip,
  };
}

/**
 * Deterministically rasterizes an SVG string to RGBA pixels using sharp (libvips/librsvg).
 * Preserves alpha transparency by default unless `options.background` is explicitly specified.
 */
export async function rasterizeSvgWithSharp(
  svg: string,
  width: number,
  height: number,
  options: SvgRasterizeOptions = {}
): Promise<Uint8ClampedArray> {
  const scale = Math.max(1, options.scale ?? 1);
  const targetW = Math.round(width * scale);
  const targetH = Math.round(height * scale);

  let pipeline = sharp(Buffer.from(svg), {
    density: 72 * scale,
  }).resize(targetW, targetH, { fit: 'fill' });

  if (options.background !== undefined) {
    pipeline = pipeline.flatten({ background: options.background });
  }

  const { data, info } = await pipeline
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  if (info.width !== targetW || info.height !== targetH || info.channels !== 4) {
    throw new Error(
      `Unexpected SVG raster output dimensions: ${info.width}x${info.height}x${info.channels} (expected ${targetW}x${targetH}x4)`
    );
  }
  return new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
}

/**
 * Deterministic SVG round-trip validation workflow:
 * Vector geometry -> SVG export (`result.svg`) -> sharp SVG rasterization ->
 * symmetric pixel, color (CIEDE2000), EDT boundary, and topology comparison.
 *
 * Explicitly reports unsupported features (gap_filler, pure_outline, stroke_edges,
 * non-flat SVG tags, invalid arc segments) instead of claiming false equivalence.
 */
export async function evaluateSvgRoundTrip(
  result: VectorizeResult,
  options: SvgRoundTripOptions = {}
): Promise<SvgRoundTripReport> {
  const { width, height } = result.stats;
  const scale = Math.max(1, options.scale ?? 1);
  const minIoU = options.minIoU ?? 0.95;
  const minBoundaryF1 = options.minBoundaryF1 ?? 0.95;
  const maxMeanDeltaE2000 = options.maxMeanDeltaE2000 ?? 2.0;

  const evalOpts: EvaluationOptions = {
    foregroundMode: options.foregroundMode ?? 'alpha',
    alphaThreshold: options.alphaThreshold,
    whiteThreshold: options.whiteThreshold,
    matteColor: options.matteColor,
    boundaryTolerancePx: options.boundaryTolerancePx ?? 1.5,
    foregroundColorDeltaETol: options.foregroundColorDeltaETol ?? 5.0,
    curveSampleDeviationPx: options.curveSampleDeviationPx,
    edgeGradientThreshold: options.edgeGradientThreshold,
  };

  const support = inspectSvgSupport(result.svg, result);
  const softwareRaster = rasterizeVectorResult(result, evalOpts.curveSampleDeviationPx);
  const svgRaster1x = await rasterizeSvgWithSharp(result.svg, width, height, {
    scale: 1,
    background: options.background,
  });

  const metrics = evaluateRasterComparison(
    softwareRaster,
    svgRaster1x,
    width,
    height,
    evalOpts
  );

  let referenceMetrics: RasterComparisonMetrics | undefined;
  if (options.referenceRaster) {
    const svgRasterScaled =
      scale === 1
        ? svgRaster1x
        : await rasterizeSvgWithSharp(result.svg, width, height, {
            scale,
            background: options.background,
          });
    referenceMetrics = evaluateRasterComparison(
      options.referenceRaster,
      svgRasterScaled,
      Math.round(width * scale),
      Math.round(height * scale),
      evalOpts
    );
  }

  const issues: string[] = [];
  for (const feat of support.unsupportedForSoftwareRasterizer) {
    issues.push(`unsupported_software_rasterizer_feature:${feat}`);
  }
  for (const tag of support.unsupportedSvgFeatures) {
    issues.push(`unsupported_svg_feature:${tag}`);
  }
  if (support.invalidSegments > 0) {
    issues.push(`invalid_arc_segments:${support.invalidSegments}`);
  }
  if (metrics.geometryIoU < minIoU) {
    issues.push(`low_iou:${metrics.geometryIoU}<${minIoU}`);
  }
  if (metrics.boundaryF1 < minBoundaryF1) {
    issues.push(`low_boundary_f1:${metrics.boundaryF1}<${minBoundaryF1}`);
  }
  if (metrics.meanForegroundDeltaE2000 > maxMeanDeltaE2000) {
    issues.push(`high_mean_delta_e2000:${metrics.meanForegroundDeltaE2000}>${maxMeanDeltaE2000}`);
  }
  if (metrics.missingHoleLoops > 0) {
    issues.push(`missing_holes:${metrics.missingHoleLoops}`);
  }
  if (metrics.extraHoleLoops > 0) {
    issues.push(`extra_holes:${metrics.extraHoleLoops}`);
  }
  if (metrics.componentCountDelta !== 0) {
    issues.push(`component_delta:${metrics.componentCountDelta}`);
  }

  const equivalent =
    support.fullySupportedForSoftwareRoundTrip &&
    metrics.geometryIoU >= minIoU &&
    metrics.boundaryF1 >= minBoundaryF1 &&
    metrics.meanForegroundDeltaE2000 <= maxMeanDeltaE2000 &&
    metrics.missingHoleLoops === 0 &&
    metrics.extraHoleLoops === 0 &&
    metrics.componentCountDelta === 0;

  return {
    width,
    height,
    scale,
    support,
    metrics,
    referenceMetrics,
    equivalent,
    issues,
  };
}
