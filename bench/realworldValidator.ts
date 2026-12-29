/**
 * Phase 1.1 — Real-World Dataset & Ground-Truth SVG Validator
 *
 * Strictly standalone under bench/; does NOT modify any production engine module.
 * Reuses inspectSvgSupport and rasterizeSvgWithSharp from src/engine/svgRoundTrip.ts.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { inspectSvgSupport, rasterizeSvgWithSharp, SvgSupportReport } from '../src/engine/svgRoundTrip';

export const REAL_WORLD_CATEGORIES = [
  'logos',
  'typography',
  'dtf',
  'illustrations',
  'difficult-inputs',
] as const;

export type RealWorldCategory = (typeof REAL_WORLD_CATEGORIES)[number];
export type GroundTruthStatus = 'VALID' | 'NEEDS_REVIEW' | 'INVALID';
export type ComplexityLevel = 'low' | 'medium' | 'high' | 'very_high';

export interface RealWorldSample {
  sample_id: string;
  category: RealWorldCategory;
  raster_file: string;
  ground_truth_svg: string;
  original_width: number;
  original_height: number;
  raster_format: string;
  source_type: string;
  transparency: boolean;
  color_count_estimate: number;
  complexity: ComplexityLevel;
  notes: string;
  validation_status: GroundTruthStatus;
}

export interface RealWorldManifest {
  schema_version: string;
  dataset_name: string;
  description?: string;
  target_valid_pairs: number;
  recommended_valid_pairs?: number;
  privacy_policy?: string;
  categories: string[];
  samples: RealWorldSample[];
  example_sample_template?: Record<string, unknown>;
}

export interface ParsedSvgDimensions {
  hasViewBox: boolean;
  viewBoxValid: boolean;
  viewBox?: { minX: number; minY: number; width: number; height: number };
  widthAttr?: number;
  heightAttr?: number;
  effectiveWidth?: number;
  effectiveHeight?: number;
  aspectRatio?: number;
}

export interface GroundTruthSvgInspection {
  hasSvgRoot: boolean;
  hasClosingTag: boolean;
  dimensions: ParsedSvgDimensions;
  support: SvgSupportReport;
  primitiveCount: number;
  hasFillOrStroke: boolean;
  hasNestedGroups: boolean;
  hasMultipleSubpaths: boolean;
  hasExternalRefs: boolean;
  externalRefs: string[];
  hasEmbeddedRaster: boolean;
  hasScriptOrForeignObject: boolean;
  hasFontReferences: boolean;
  hasOpaqueBackgroundRect: boolean;
  backgroundRectColor?: string;
  flaggedFeatures: string[];
  reviewFeatures: string[];
  invalidFeatures: string[];
}

export interface RasterInspection {
  width: number;
  height: number;
  format: string;
  channels: number;
  hasAlphaChannel: boolean;
  hasActualTransparency: boolean;
  transparentPixelRatio: number;
  aspectRatio: number;
  fileSizeBytes: number;
  sha256: string;
}

export interface SampleValidationResult {
  sample_id: string;
  category: string;
  manifest_status: string;
  computed_status: GroundTruthStatus;
  reasons: string[];
  warnings: string[];
  privacy_warnings: string[];
  raster?: RasterInspection;
  svg?: GroundTruthSvgInspection;
  svg_size_bytes?: number;
  svg_sha256?: string;
  aspect_ratio_diff_pct?: number;
  duplicate_of?: string;
  svg_render_ok: boolean;
  svg_render_error?: string;
  evaluable: boolean;
}

export interface DuplicateEntry {
  kind: 'sample_id' | 'raster_and_svg' | 'raster_only' | 'svg_only';
  sample_id: string;
  duplicate_of: string;
}

export interface ManifestValidationReport {
  manifest_path: string;
  dataset_root: string;
  schema_version: string;
  dataset_name: string;
  target_valid_pairs: number;
  total_samples: number;
  valid_count: number;
  needs_review_count: number;
  invalid_count: number;
  evaluable_count: number;
  category_distribution: Record<RealWorldCategory, { total: number; valid: number; needs_review: number; invalid: number }>;
  unknown_category_count: number;
  duplicates: DuplicateEntry[];
  results: SampleValidationResult[];
  phase11_status: 'PASS' | 'CONDITIONAL' | 'FAIL';
  phase11_status_label: string;
}

export interface ValidateManifestOptions {
  /** Max allowed aspect ratio mismatch (%) before NEEDS_REVIEW. Default: 1.0%. */
  aspectRatioWarnPct?: number;
  /** Max allowed aspect ratio mismatch (%) before INVALID. Default: 5.0%. */
  aspectRatioErrorPct?: number;
  /** Max raster side length (px) before complexity NEEDS_REVIEW warning. Default: 2400. */
  maxRecommendedSidePx?: number;
  /** Max SVG file size (bytes) before complexity NEEDS_REVIEW warning. Default: 5 MB. */
  maxRecommendedSvgBytes?: number;
  /** Whether to test-render each SVG via sharp for compatibility verification. Default: true. */
  verifySvgRender?: boolean;
}

const VALID_ID_RE = /^[a-z0-9][a-z0-9_-]{2,63}$/i;
const VALID_COMPLEXITIES = new Set<string>(['low', 'medium', 'high', 'very_high']);
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PHONE_RE = /(?:\+?\d[\d\s\-()]{8,}\d)/;

export function sha256Hex(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export function isValidCategory(value: string): value is RealWorldCategory {
  return (REAL_WORLD_CATEGORIES as readonly string[]).includes(value);
}

/**
 * Resolves a relative manifest file path safely inside `datasetRoot` to block traversal.
 */
export function resolveDatasetFile(datasetRoot: string, relPath: string): string | null {
  if (!relPath || typeof relPath !== 'string' || path.isAbsolute(relPath)) return null;
  const resolvedRoot = path.resolve(datasetRoot);
  const resolved = path.resolve(resolvedRoot, relPath);
  if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
    return null;
  }
  return resolved;
}

function parseSvgNumericAttr(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const m = raw.trim().match(/^([+-]?\d*\.?\d+)(px|pt|cm|mm|in|pc)?$/i);
  if (!m) return undefined;
  const val = Number(m[1]);
  if (!Number.isFinite(val) || val <= 0) return undefined;
  const unit = (m[2] ?? 'px').toLowerCase();
  if (unit === 'pt') return val * (96 / 72);
  if (unit === 'pc') return val * 16;
  if (unit === 'in') return val * 96;
  if (unit === 'cm') return val * (96 / 2.54);
  if (unit === 'mm') return val * (96 / 25.4);
  return val;
}

export function parseSvgDimensions(svg: string): ParsedSvgDimensions {
  const openTagMatch = svg.match(/<svg\b([^>]*)>/i);
  if (!openTagMatch) {
    return { hasViewBox: false, viewBoxValid: false };
  }
  const attrs = openTagMatch[1];
  const vbMatch = attrs.match(/\bviewBox\s*=\s*["']([^"']+)["']/i);
  const wMatch = attrs.match(/\bwidth\s*=\s*["']([^"']+)["']/i);
  const hMatch = attrs.match(/\bheight\s*=\s*["']([^"']+)["']/i);

  const widthAttr = parseSvgNumericAttr(wMatch?.[1]);
  const heightAttr = parseSvgNumericAttr(hMatch?.[1]);

  let hasViewBox = false;
  let viewBoxValid = false;
  let viewBox: ParsedSvgDimensions['viewBox'];

  if (vbMatch) {
    hasViewBox = true;
    const nums = vbMatch[1]
      .trim()
      .split(/[\s,]+/)
      .map(Number);
    if (nums.length === 4 && nums.every(Number.isFinite) && nums[2] > 0 && nums[3] > 0) {
      viewBoxValid = true;
      viewBox = { minX: nums[0], minY: nums[1], width: nums[2], height: nums[3] };
    }
  }

  const effectiveWidth = viewBox?.width ?? widthAttr;
  const effectiveHeight = viewBox?.height ?? heightAttr;
  const aspectRatio =
    effectiveWidth && effectiveHeight && effectiveHeight > 0
      ? effectiveWidth / effectiveHeight
      : undefined;

  return {
    hasViewBox,
    viewBoxValid,
    viewBox,
    widthAttr,
    heightAttr,
    effectiveWidth,
    effectiveHeight,
    aspectRatio,
  };
}

export function inspectGroundTruthSvg(svg: string): GroundTruthSvgInspection {
  const hasSvgRoot = /<svg\b/i.test(svg);
  const hasClosingTag = /<\/svg\s*>/i.test(svg);
  const dimensions = parseSvgDimensions(svg);
  const support = inspectSvgSupport(svg);

  const p = support.supportedPrimitives;
  const primitiveCount = p.path + p.circle + p.ellipse + p.rect + p.polygon + p.polyline + p.line;

  const hasFillOrStroke =
    /\b(fill|stroke)\s*=\s*["'](?!none\b)[^"']+["']/i.test(svg) ||
    /\bstyle\s*=\s*["'][^"']*\b(fill|stroke)\s*:\s*(?!none\b)/i.test(svg);

  const hasNestedGroups = /<g\b/i.test(svg);
  const pathDMatches = [...svg.matchAll(/\bd\s*=\s*["']([^"']*)["']/gi)].map((m) => m[1]);
  const hasMultipleSubpaths = pathDMatches.some((d) => (d.match(/[Mm]/g)?.length ?? 0) >= 2);

  // External references check (skip XML namespace URIs like xmlns="http://www.w3.org/2000/svg")
  const externalRefs: string[] = [];
  for (const m of svg.matchAll(/\b(?:xlink:href|href)\s*=\s*["']([^"']+)["']/gi)) {
    const target = m[1].trim();
    if (/^(https?:|file:|\/\/)/i.test(target)) {
      externalRefs.push(target);
    }
  }
  for (const m of svg.matchAll(/url\(\s*["']?(https?:\/\/[^"')]+)["']?\s*\)/gi)) {
    externalRefs.push(m[1]);
  }
  if (/@import\s+/i.test(svg)) {
    externalRefs.push('@import');
  }

  const hasExternalRefs = externalRefs.length > 0;
  const hasEmbeddedRaster = /data:image\//i.test(svg) || support.unsupportedSvgFeatures.includes('image');
  const hasScriptOrForeignObject = /<script\b/i.test(svg) || /<foreignObject\b/i.test(svg);
  const hasFontReferences =
    support.unsupportedSvgFeatures.includes('text') ||
    /@font-face\b/i.test(svg) ||
    /\bfont-family\s*=/i.test(svg);

  // Detect optional full-canvas opaque background rect
  let hasOpaqueBackgroundRect = false;
  let backgroundRectColor: string | undefined;
  const rectMatches = [...svg.matchAll(/<rect\b([^>]*)\/?>/gi)];
  const vbW = dimensions.viewBox?.width ?? dimensions.widthAttr;
  const vbH = dimensions.viewBox?.height ?? dimensions.heightAttr;
  for (const m of rectMatches) {
    const attrs = m[1];
    const fillMatch = attrs.match(/\bfill\s*=\s*["']([^"']+)["']/i);
    const fill = fillMatch?.[1]?.trim();
    if (!fill || fill.toLowerCase() === 'none' || fill.toLowerCase() === 'transparent') continue;
    const opacityMatch = attrs.match(/\b(?:fill-)?opacity\s*=\s*["']([^"']+)["']/i);
    if (opacityMatch && Number(opacityMatch[1]) < 0.99) continue;
    const wAttr = attrs.match(/\bwidth\s*=\s*["']([^"']+)["']/i)?.[1]?.trim();
    const hAttr = attrs.match(/\bheight\s*=\s*["']([^"']+)["']/i)?.[1]?.trim();
    const rw = wAttr === '100%' ? vbW : parseSvgNumericAttr(wAttr);
    const rh = hAttr === '100%' ? vbH : parseSvgNumericAttr(hAttr);
    if (vbW && vbH && rw && rh && rw >= vbW * 0.98 && rh >= vbH * 0.98) {
      hasOpaqueBackgroundRect = true;
      backgroundRectColor = fill;
      break;
    }
  }

  const invalidFeatures: string[] = [];
  const reviewFeatures: string[] = [];

  if (!hasSvgRoot || !hasClosingTag) invalidFeatures.push('malformed_svg_root');
  if (!dimensions.hasViewBox || !dimensions.viewBoxValid) invalidFeatures.push('missing_or_invalid_viewBox');
  if (hasExternalRefs) invalidFeatures.push('external_references');
  if (hasScriptOrForeignObject) invalidFeatures.push('script_or_foreignObject');
  if (primitiveCount === 0 && !support.unsupportedSvgFeatures.includes('text')) {
    invalidFeatures.push('no_vector_primitives');
  }
  if (!hasFillOrStroke && primitiveCount > 0) invalidFeatures.push('no_fill_or_stroke');
  if (support.invalidSegments > 0) invalidFeatures.push(`invalid_segments:${support.invalidSegments}`);

  // Features that require human review before trusting as independent ground truth
  for (const feat of support.unsupportedSvgFeatures) {
    if (feat === 'text') reviewFeatures.push('text_objects');
    else if (feat === 'filter') reviewFeatures.push('filters');
    else if (feat === 'linearGradient' || feat === 'radialGradient') reviewFeatures.push('gradients');
    else if (feat === 'clipPath') reviewFeatures.push('clipping_paths');
    else if (feat === 'mask') reviewFeatures.push('masks');
    else if (feat === 'pattern') reviewFeatures.push('patterns');
    else if (feat === 'image') reviewFeatures.push('embedded_image');
    else reviewFeatures.push(feat);
  }
  if (hasEmbeddedRaster && !reviewFeatures.includes('embedded_image')) {
    reviewFeatures.push('embedded_image');
  }
  if (hasFontReferences && !reviewFeatures.includes('text_objects')) {
    reviewFeatures.push('font_references');
  }
  if (support.unsupportedForSoftwareRasterizer.length > 0) {
    reviewFeatures.push(...support.unsupportedForSoftwareRasterizer);
  }

  const flaggedFeatures = Array.from(new Set([...invalidFeatures, ...reviewFeatures]));

  return {
    hasSvgRoot,
    hasClosingTag,
    dimensions,
    support,
    primitiveCount,
    hasFillOrStroke,
    hasNestedGroups,
    hasMultipleSubpaths,
    hasExternalRefs,
    externalRefs,
    hasEmbeddedRaster,
    hasScriptOrForeignObject,
    hasFontReferences,
    hasOpaqueBackgroundRect,
    backgroundRectColor,
    flaggedFeatures,
    reviewFeatures: Array.from(new Set(reviewFeatures)),
    invalidFeatures: Array.from(new Set(invalidFeatures)),
  };
}

export function detectPrivacyWarnings(sample: Partial<RealWorldSample>): string[] {
  const warnings: string[] = [];
  const fields: Array<[string, string | undefined]> = [
    ['sample_id', sample.sample_id],
    ['raster_file', sample.raster_file],
    ['ground_truth_svg', sample.ground_truth_svg],
    ['source_type', sample.source_type],
    ['notes', sample.notes],
  ];

  for (const [key, value] of fields) {
    if (!value) continue;
    if (EMAIL_RE.test(value)) {
      warnings.push(`possible_email_in_${key}`);
    }
    if (PHONE_RE.test(value)) {
      warnings.push(`possible_phone_number_in_${key}`);
    }
    if (/\b(?:whatsapp\s+image|img_\d{8}_\d{6}|\/users\/|c:\\users\\)/i.test(value)) {
      warnings.push(`possible_identifying_path_or_filename_in_${key}`);
    }
  }
  return warnings;
}

async function inspectRasterFile(absPath: string): Promise<RasterInspection> {
  const buf = fs.readFileSync(absPath);
  const sha256 = sha256Hex(buf);
  const meta = await sharp(buf).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  const format = (meta.format ?? 'unknown').toLowerCase();
  const channels = meta.channels ?? 0;
  const hasAlphaChannel = Boolean(meta.hasAlpha);

  let hasActualTransparency = false;
  let transparentPixelRatio = 0;
  if (hasAlphaChannel && width > 0 && height > 0) {
    // Downsample only for fast alpha ratio estimation when image is large
    let pipe = sharp(buf).ensureAlpha();
    if (Math.max(width, height) > 512) {
      pipe = pipe.resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true });
    }
    const { data, info } = await pipe.raw().toBuffer({ resolveWithObject: true });
    const total = info.width * info.height;
    let transCount = 0;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 250) transCount++;
    }
    transparentPixelRatio = total > 0 ? transCount / total : 0;
    hasActualTransparency = transCount > 0;
  }

  return {
    width,
    height,
    format,
    channels,
    hasAlphaChannel,
    hasActualTransparency,
    transparentPixelRatio,
    aspectRatio: height > 0 ? width / height : 0,
    fileSizeBytes: buf.byteLength,
    sha256,
  };
}

export async function validateSample(
  sample: RealWorldSample,
  datasetRoot: string,
  state: {
    seenIds: Set<string>;
    seenPairHashes: Map<string, string>;
    seenRasterHashes: Map<string, string>;
    seenSvgHashes: Map<string, string>;
    duplicates: DuplicateEntry[];
  },
  opts: ValidateManifestOptions = {}
): Promise<SampleValidationResult> {
  const aspectWarnPct = opts.aspectRatioWarnPct ?? 1.0;
  const aspectErrPct = opts.aspectRatioErrorPct ?? 5.0;
  const maxSide = opts.maxRecommendedSidePx ?? 2400;
  const maxSvgBytes = opts.maxRecommendedSvgBytes ?? 5 * 1024 * 1024;
  const verifyRender = opts.verifySvgRender ?? true;

  const reasons: string[] = [];
  const warnings: string[] = [];
  const privacy_warnings = detectPrivacyWarnings(sample);
  let status: GroundTruthStatus = 'VALID';

  const markStatus = (next: GroundTruthStatus) => {
    if (next === 'INVALID') status = 'INVALID';
    else if (next === 'NEEDS_REVIEW' && status !== 'INVALID') status = 'NEEDS_REVIEW';
  };

  // 1. Metadata schema checks
  const requiredStrings: Array<keyof RealWorldSample> = [
    'sample_id',
    'category',
    'raster_file',
    'ground_truth_svg',
    'raster_format',
    'source_type',
  ];
  for (const field of requiredStrings) {
    const val = sample[field];
    if (typeof val !== 'string' || val.trim().length === 0) {
      reasons.push(`missing_required_field:${field}`);
      markStatus('INVALID');
    }
  }

  if (sample.sample_id && !VALID_ID_RE.test(sample.sample_id)) {
    reasons.push('invalid_anonymous_sample_id_format');
    markStatus('NEEDS_REVIEW');
  }
  if (!isValidCategory(sample.category)) {
    reasons.push(`invalid_category:${sample.category}`);
    markStatus('INVALID');
  }
  if (!VALID_COMPLEXITIES.has(sample.complexity)) {
    warnings.push(`unknown_complexity:${sample.complexity}`);
    markStatus('NEEDS_REVIEW');
  }
  if (!Number.isFinite(sample.original_width) || sample.original_width <= 0 || !Number.isFinite(sample.original_height) || sample.original_height <= 0) {
    reasons.push('invalid_manifest_dimensions');
    markStatus('INVALID');
  }
  if (typeof sample.transparency !== 'boolean') {
    warnings.push('missing_boolean_transparency');
    markStatus('NEEDS_REVIEW');
  }
  if (!Number.isFinite(sample.color_count_estimate) || sample.color_count_estimate < 1) {
    warnings.push('invalid_color_count_estimate');
    markStatus('NEEDS_REVIEW');
  }
  if (privacy_warnings.length > 0) {
    warnings.push(...privacy_warnings);
    markStatus('NEEDS_REVIEW');
  }

  // Duplicate sample_id
  let duplicate_of: string | undefined;
  if (sample.sample_id && state.seenIds.has(sample.sample_id)) {
    reasons.push(`duplicate_sample_id:${sample.sample_id}`);
    state.duplicates.push({ kind: 'sample_id', sample_id: sample.sample_id, duplicate_of: sample.sample_id });
    duplicate_of = sample.sample_id;
    markStatus('INVALID');
  } else if (sample.sample_id) {
    state.seenIds.add(sample.sample_id);
  }

  // 2. Resolve file paths safely inside dataset root
  const rasterPath = resolveDatasetFile(datasetRoot, sample.raster_file);
  const svgPath = resolveDatasetFile(datasetRoot, sample.ground_truth_svg);
  if (!rasterPath) {
    reasons.push('unsafe_or_invalid_raster_path');
    markStatus('INVALID');
  } else if (!fs.existsSync(rasterPath)) {
    reasons.push(`raster_file_missing:${sample.raster_file}`);
    markStatus('INVALID');
  }
  if (!svgPath) {
    reasons.push('unsafe_or_invalid_svg_path');
    markStatus('INVALID');
  } else if (!fs.existsSync(svgPath)) {
    reasons.push(`ground_truth_svg_missing:${sample.ground_truth_svg}`);
    markStatus('INVALID');
  }

  // 3. Inspect raster & SVG contents when present
  let raster: RasterInspection | undefined;
  let svg: GroundTruthSvgInspection | undefined;
  let svg_size_bytes: number | undefined;
  let svg_sha256: string | undefined;
  let aspect_ratio_diff_pct: number | undefined;
  let svg_render_ok = false;
  let svg_render_error: string | undefined;

  if (rasterPath && fs.existsSync(rasterPath)) {
    try {
      raster = await inspectRasterFile(rasterPath);
      if (raster.width <= 0 || raster.height <= 0) {
        reasons.push('unreadable_raster_dimensions');
        markStatus('INVALID');
      } else {
        if (Math.abs(raster.width - sample.original_width) > 1 || Math.abs(raster.height - sample.original_height) > 1) {
          warnings.push(`manifest_dimension_mismatch:manifest=${sample.original_width}x${sample.original_height},actual=${raster.width}x${raster.height}`);
          markStatus('NEEDS_REVIEW');
        }
        if (Math.max(raster.width, raster.height) > maxSide) {
          warnings.push(`high_resolution_sample:${raster.width}x${raster.height}_exceeds_${maxSide}`);
          markStatus('NEEDS_REVIEW');
        }
        if (sample.transparency !== raster.hasActualTransparency && !(sample.transparency && raster.hasAlphaChannel)) {
          warnings.push(`transparency_mismatch:manifest=${sample.transparency},actualAlpha=${raster.hasActualTransparency}`);
          markStatus('NEEDS_REVIEW');
        }
      }
      if (sample.raster_format && raster.format && sample.raster_format.toLowerCase().replace('jpg', 'jpeg') !== raster.format.replace('jpg', 'jpeg')) {
        warnings.push(`format_mismatch:manifest=${sample.raster_format},actual=${raster.format}`);
      }
    } catch (err) {
      reasons.push(`raster_decode_failed:${err instanceof Error ? err.message : String(err)}`);
      markStatus('INVALID');
    }
  }

  let svgText: string | undefined;
  if (svgPath && fs.existsSync(svgPath)) {
    try {
      const svgBuf = fs.readFileSync(svgPath);
      svg_size_bytes = svgBuf.byteLength;
      svg_sha256 = sha256Hex(svgBuf);
      svgText = svgBuf.toString('utf8');
      svg = inspectGroundTruthSvg(svgText);

      if (svg_size_bytes > maxSvgBytes) {
        warnings.push(`svg_too_large_for_fast_eval:${svg_size_bytes}`);
        markStatus('NEEDS_REVIEW');
      }
      for (const f of svg.invalidFeatures) {
        reasons.push(`svg_invalid:${f}`);
        markStatus('INVALID');
      }
      for (const f of svg.reviewFeatures) {
        warnings.push(`svg_review_feature:${f}`);
        markStatus('NEEDS_REVIEW');
      }
      if (raster && !raster.hasActualTransparency && !svg.hasOpaqueBackgroundRect) {
        warnings.push('opaque_raster_vs_transparent_svg_background');
      }
      if (raster && raster.hasActualTransparency && svg.hasOpaqueBackgroundRect) {
        warnings.push(`transparent_raster_vs_opaque_svg_background:${svg.backgroundRectColor ?? 'unknown'}`);
        markStatus('NEEDS_REVIEW');
      }
      if (raster && raster.aspectRatio > 0 && svg.dimensions.aspectRatio && svg.dimensions.aspectRatio > 0) {
        aspect_ratio_diff_pct = (Math.abs(raster.aspectRatio - svg.dimensions.aspectRatio) / raster.aspectRatio) * 100;
        if (aspect_ratio_diff_pct > aspectErrPct) {
          reasons.push(`aspect_ratio_mismatch:${aspect_ratio_diff_pct.toFixed(2)}%`);
          markStatus('INVALID');
        } else if (aspect_ratio_diff_pct > aspectWarnPct) {
          warnings.push(`aspect_ratio_drift:${aspect_ratio_diff_pct.toFixed(2)}%`);
          markStatus('NEEDS_REVIEW');
        }
      }

      if (verifyRender && svg.hasSvgRoot && svg.dimensions.viewBoxValid && raster && raster.width > 0 && raster.height > 0) {
        try {
          const probeW = Math.min(256, raster.width);
          const probeH = Math.max(1, Math.round((probeW * raster.height) / raster.width));
          await rasterizeSvgWithSharp(svgText, probeW, probeH, {
            scale: 1,
            background: raster.hasActualTransparency ? undefined : '#FFFFFF',
          });
          svg_render_ok = true;
        } catch (err) {
          svg_render_ok = false;
          svg_render_error = err instanceof Error ? err.message : String(err);
          reasons.push(`svg_render_failed:${svg_render_error}`);
          markStatus('INVALID');
        }
      } else if (!verifyRender && svg.hasSvgRoot && svg.dimensions.viewBoxValid) {
        svg_render_ok = true;
      }
    } catch (err) {
      reasons.push(`svg_read_failed:${err instanceof Error ? err.message : String(err)}`);
      markStatus('INVALID');
    }
  }

  // 4. Duplicate content detection via SHA-256
  if (raster && svg_sha256) {
    const pairKey = `${raster.sha256}:${svg_sha256}`;
    if (state.seenPairHashes.has(pairKey)) {
      const prev = state.seenPairHashes.get(pairKey)!;
      duplicate_of = duplicate_of ?? prev;
      reasons.push(`duplicate_pair_of:${prev}`);
      state.duplicates.push({ kind: 'raster_and_svg', sample_id: sample.sample_id, duplicate_of: prev });
      markStatus('INVALID');
    } else {
      state.seenPairHashes.set(pairKey, sample.sample_id);
    }
  }
  if (raster) {
    if (state.seenRasterHashes.has(raster.sha256)) {
      const prev = state.seenRasterHashes.get(raster.sha256)!;
      if (!duplicate_of) {
        warnings.push(`duplicate_raster_content_of:${prev}`);
        state.duplicates.push({ kind: 'raster_only', sample_id: sample.sample_id, duplicate_of: prev });
        markStatus('NEEDS_REVIEW');
      }
    } else {
      state.seenRasterHashes.set(raster.sha256, sample.sample_id);
    }
  }
  if (svg_sha256) {
    if (state.seenSvgHashes.has(svg_sha256)) {
      const prev = state.seenSvgHashes.get(svg_sha256)!;
      if (!duplicate_of) {
        warnings.push(`duplicate_svg_content_of:${prev}`);
        state.duplicates.push({ kind: 'svg_only', sample_id: sample.sample_id, duplicate_of: prev });
        markStatus('NEEDS_REVIEW');
      }
    } else {
      state.seenSvgHashes.set(svg_sha256, sample.sample_id);
    }
  }

  // Respect explicit INVALID flag in manifest (never promote manually rejected GT)
  if (sample.validation_status === 'INVALID') {
    reasons.push('marked_invalid_in_manifest');
    markStatus('INVALID');
  }

  return {
    sample_id: sample.sample_id,
    category: sample.category,
    manifest_status: sample.validation_status,
    computed_status: status,
    reasons: Array.from(new Set(reasons)),
    warnings: Array.from(new Set(warnings)),
    privacy_warnings,
    raster,
    svg,
    svg_size_bytes,
    svg_sha256,
    aspect_ratio_diff_pct,
    duplicate_of,
    svg_render_ok,
    svg_render_error,
    evaluable: status === 'VALID',
  };
}

export function classifyPhase11Readiness(
  validCount: number,
  targetValidPairs = 20
): { status: 'PASS' | 'CONDITIONAL' | 'FAIL'; label: string } {
  if (validCount >= targetValidPairs) {
    return {
      status: 'PASS',
      label: `PASS — ${validCount} valid real-world pairs (target >= ${targetValidPairs})`,
    };
  }
  return {
    status: 'CONDITIONAL',
    label: 'CONDITIONAL — INSUFFICIENT REAL-WORLD DATASET',
  };
}

export async function validateManifest(
  manifestPath: string,
  opts: ValidateManifestOptions = {}
): Promise<ManifestValidationReport> {
  const absManifest = path.resolve(manifestPath);
  const datasetRoot = path.dirname(absManifest);

  if (!fs.existsSync(absManifest)) {
    throw new Error(`Manifest file not found: ${absManifest}`);
  }

  const raw = JSON.parse(fs.readFileSync(absManifest, 'utf8')) as RealWorldManifest;
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.samples)) {
    throw new Error(`Invalid manifest schema in ${absManifest}: 'samples' must be an array.`);
  }

  const category_distribution: ManifestValidationReport['category_distribution'] = {
    logos: { total: 0, valid: 0, needs_review: 0, invalid: 0 },
    typography: { total: 0, valid: 0, needs_review: 0, invalid: 0 },
    dtf: { total: 0, valid: 0, needs_review: 0, invalid: 0 },
    illustrations: { total: 0, valid: 0, needs_review: 0, invalid: 0 },
    'difficult-inputs': { total: 0, valid: 0, needs_review: 0, invalid: 0 },
  };
  let unknown_category_count = 0;

  const state = {
    seenIds: new Set<string>(),
    seenPairHashes: new Map<string, string>(),
    seenRasterHashes: new Map<string, string>(),
    seenSvgHashes: new Map<string, string>(),
    duplicates: [] as DuplicateEntry[],
  };

  const results: SampleValidationResult[] = [];
  let valid_count = 0;
  let needs_review_count = 0;
  let invalid_count = 0;

  for (const sample of raw.samples) {
    const res = await validateSample(sample, datasetRoot, state, opts);
    results.push(res);

    if (res.computed_status === 'VALID') valid_count++;
    else if (res.computed_status === 'NEEDS_REVIEW') needs_review_count++;
    else invalid_count++;

    if (isValidCategory(sample.category)) {
      category_distribution[sample.category].total++;
      if (res.computed_status === 'VALID') category_distribution[sample.category].valid++;
      else if (res.computed_status === 'NEEDS_REVIEW') category_distribution[sample.category].needs_review++;
      else category_distribution[sample.category].invalid++;
    } else {
      unknown_category_count++;
    }
  }

  const target = Number.isFinite(raw.target_valid_pairs) && raw.target_valid_pairs > 0 ? raw.target_valid_pairs : 20;
  const readiness = classifyPhase11Readiness(valid_count, target);

  return {
    manifest_path: absManifest,
    dataset_root: datasetRoot,
    schema_version: raw.schema_version ?? 'unknown',
    dataset_name: raw.dataset_name ?? 'unnamed',
    target_valid_pairs: target,
    total_samples: raw.samples.length,
    valid_count,
    needs_review_count,
    invalid_count,
    evaluable_count: valid_count,
    category_distribution,
    unknown_category_count,
    duplicates: state.duplicates,
    results,
    phase11_status: readiness.status,
    phase11_status_label: readiness.label,
  };
}
