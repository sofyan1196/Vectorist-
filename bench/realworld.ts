/**
 * Phase 1.1 — Real-World Dataset Validation Benchmark
 *
 * Strictly read-only against all production modules and baselines.
 * Validates the manifest and ground-truth SVGs first, then evaluates ONLY
 * VALID paired samples across LEGACY, STAGE_2B, and STAGE_2C using the
 * existing evaluation metrics (never blending geometry, color, and topology,
 * and never averaging away per-category weaknesses).
 *
 * Usage:
 *   npx tsx bench/realworld.ts
 *   npx tsx bench/realworld.ts --validate-only
 *   npx tsx bench/realworld.ts --manifest=path/to/manifest.json
 *   npx tsx bench/realworld.ts --json=path/to/output.json
 */
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { ADAPTIVE_PREPROCESS_VERSION } from '../src/engine/adaptivePreprocess';
import { rasterizeSvgWithSharp } from '../src/engine/svgRoundTrip';
import { DEFAULT_CONFIG, VectorizerConfig } from '../src/engine/types';
import {
  evaluateRasterComparison,
  evaluateReconstructionAccuracy,
} from '../src/engine/validationMetrics';
import { vectorizeWithPipeline } from '../src/engine/vectorizer';
import {
  ManifestValidationReport,
  REAL_WORLD_CATEGORIES,
  RealWorldCategory,
  RealWorldManifest,
  RealWorldSample,
  resolveDatasetFile,
  validateManifest,
} from './realworldValidator';

export type BenchmarkMode = 'LEGACY' | 'STAGE_2B' | 'STAGE_2C';
export const BENCHMARK_MODES: readonly BenchmarkMode[] = ['LEGACY', 'STAGE_2B', 'STAGE_2C'];

export interface RealWorldEvalRow {
  sample_id: string;
  category: RealWorldCategory;
  mode: BenchmarkMode;
  profile: string;
  ok: boolean;
  error?: string;
  // Geometry
  iou: number;
  precision: number;
  recall: number;
  boundary_f1: number;
  chamfer_px: number;
  hausdorff_px: number;
  // Color
  fg_accuracy_pct: number;
  mean_delta_e2000: number;
  // Topology
  missing_holes: number;
  extra_holes: number;
  ref_components: number;
  recon_components: number;
  component_delta: number;
  topology_valid: boolean;
  // Complexity
  shape_count: number;
  color_count: number;
  svg_kb: number;
  // Performance
  runtime_ms: number;
  preprocess_ms: number;
}

export interface CategoryAggregate {
  category: RealWorldCategory;
  mode: BenchmarkMode;
  sample_count: number;
  failed_count: number;
  mean_iou: number;
  mean_precision: number;
  mean_recall: number;
  mean_boundary_f1: number;
  mean_chamfer_px: number;
  max_hausdorff_px: number;
  mean_fg_accuracy_pct: number;
  mean_delta_e2000: number;
  total_missing_holes: number;
  total_extra_holes: number;
  topology_pass_count: number;
  mean_shapes: number;
  mean_colors: number;
  mean_svg_kb: number;
  mean_runtime_ms: number;
}

export interface RealWorldBenchmarkResult {
  validation: ManifestValidationReport;
  rows: RealWorldEvalRow[];
  category_aggregates: CategoryAggregate[];
  excluded_samples: Array<{ sample_id: string; category: string; status: string; reasons: string[]; warnings: string[] }>;
}

export function buildModeConfig(mode: BenchmarkMode): VectorizerConfig {
  const cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as VectorizerConfig;
  if (mode === 'LEGACY') {
    cfg.processing.adaptive_preprocess = false;
  } else if (mode === 'STAGE_2B') {
    cfg.processing.adaptive_preprocess = true;
    cfg.processing.adaptive_options = {
      jpeg_cleanup: true,
      alpha_safe_filter: true,
      adaptive_denoise: true,
      aa_reconstruct: false,
      edge_sharpen: false,
      thin_detail_preserve: false,
      hole_preserve: false,
    };
  } else {
    cfg.processing.adaptive_preprocess = true;
    cfg.processing.adaptive_options = {
      jpeg_cleanup: true,
      alpha_safe_filter: true,
      adaptive_denoise: true,
      aa_reconstruct: true,
      edge_sharpen: false,
      thin_detail_preserve: true,
      hole_preserve: true,
    };
  }
  return cfg;
}

async function decodeRasterRgba(absPath: string, transparent: boolean) {
  let pipe = sharp(absPath);
  if (!transparent) pipe = pipe.flatten({ background: '#FFFFFF' });
  const { data, info } = await pipe.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return {
    data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
    w: info.width,
    h: info.height,
  };
}

function mean(vals: number[]): number {
  if (vals.length === 0) return 0;
  return vals.reduce((acc, v) => acc + v, 0) / vals.length;
}

export function aggregateByCategory(rows: RealWorldEvalRow[]): CategoryAggregate[] {
  const aggregates: CategoryAggregate[] = [];
  for (const category of REAL_WORLD_CATEGORIES) {
    for (const mode of BENCHMARK_MODES) {
      const subset = rows.filter((r) => r.category === category && r.mode === mode);
      if (subset.length === 0) continue;
      const okRows = subset.filter((r) => r.ok);
      aggregates.push({
        category,
        mode,
        sample_count: subset.length,
        failed_count: subset.length - okRows.length,
        mean_iou: mean(okRows.map((r) => r.iou)),
        mean_precision: mean(okRows.map((r) => r.precision)),
        mean_recall: mean(okRows.map((r) => r.recall)),
        mean_boundary_f1: mean(okRows.map((r) => r.boundary_f1)),
        mean_chamfer_px: mean(okRows.map((r) => r.chamfer_px)),
        max_hausdorff_px: okRows.length > 0 ? Math.max(...okRows.map((r) => r.hausdorff_px)) : 0,
        mean_fg_accuracy_pct: mean(okRows.map((r) => r.fg_accuracy_pct)),
        mean_delta_e2000: mean(okRows.map((r) => r.mean_delta_e2000)),
        total_missing_holes: okRows.reduce((a, r) => a + r.missing_holes, 0),
        total_extra_holes: okRows.reduce((a, r) => a + r.extra_holes, 0),
        topology_pass_count: okRows.filter((r) => r.topology_valid).length,
        mean_shapes: mean(okRows.map((r) => r.shape_count)),
        mean_colors: mean(okRows.map((r) => r.color_count)),
        mean_svg_kb: mean(okRows.map((r) => r.svg_kb)),
        mean_runtime_ms: mean(okRows.map((r) => r.runtime_ms)),
      });
    }
  }
  return aggregates;
}

export async function runRealWorldBenchmark(
  manifestPath: string,
  options: { evalScale?: number; validateOnly?: boolean; verifySvgRender?: boolean } = {}
): Promise<RealWorldBenchmarkResult> {
  const validation = await validateManifest(manifestPath, {
    verifySvgRender: options.verifySvgRender ?? true,
  });

  const excluded_samples = validation.results
    .filter((r) => !r.evaluable)
    .map((r) => ({
      sample_id: r.sample_id,
      category: r.category,
      status: r.computed_status,
      reasons: r.reasons,
      warnings: r.warnings,
    }));

  if (options.validateOnly || validation.evaluable_count === 0) {
    return {
      validation,
      rows: [],
      category_aggregates: [],
      excluded_samples,
    };
  }

  const rawManifest = JSON.parse(fs.readFileSync(path.resolve(manifestPath), 'utf8')) as RealWorldManifest;
  const sampleMap = new Map<string, RealWorldSample>();
  for (const s of rawManifest.samples) sampleMap.set(s.sample_id, s);

  const evalScale = Math.max(1, Math.min(4, options.evalScale ?? 2));
  const rows: RealWorldEvalRow[] = [];

  for (const vRes of validation.results) {
    if (!vRes.evaluable) continue;
    const sample = sampleMap.get(vRes.sample_id);
    if (!sample) continue;

    const rasterPath = resolveDatasetFile(validation.dataset_root, sample.raster_file);
    const svgPath = resolveDatasetFile(validation.dataset_root, sample.ground_truth_svg);
    if (!rasterPath || !svgPath) continue;

    const transparent = Boolean(vRes.raster?.hasActualTransparency);
    const fgMode = transparent ? 'alpha' : 'non_white';
    const src = await decodeRasterRgba(rasterPath, transparent);
    const gtSvg = fs.readFileSync(svgPath, 'utf8');
    const refRgba = await rasterizeSvgWithSharp(gtSvg, src.w, src.h, {
      scale: evalScale,
      background: transparent ? undefined : '#FFFFFF',
    });

    for (const mode of BENCHMARK_MODES) {
      const cfg = buildModeConfig(mode);
      try {
        const t0 = performance.now();
        const result = vectorizeWithPipeline(src.data, src.w, src.h, cfg);
        const runtimeMs = performance.now() - t0;

        const reconRgba = await rasterizeSvgWithSharp(result.svg, src.w, src.h, {
          scale: evalScale,
          background: transparent ? undefined : '#FFFFFF',
        });

        const metrics = evaluateRasterComparison(
          refRgba,
          reconRgba,
          src.w * evalScale,
          src.h * evalScale,
          {
            foregroundMode: fgMode,
            boundaryTolerancePx: 1.5,
            foregroundColorDeltaETol: 5.0,
          }
        );

        const recCheck = evaluateReconstructionAccuracy(src.data, result, {
          foregroundMode: fgMode,
        });

        rows.push({
          sample_id: sample.sample_id,
          category: sample.category,
          mode,
          profile: result.adaptivePreprocess?.profile ?? '-',
          ok: true,
          iou: metrics.geometryIoU,
          precision: metrics.foregroundPrecision,
          recall: metrics.foregroundRecall,
          boundary_f1: metrics.boundaryF1,
          chamfer_px: metrics.symmetricChamferPx,
          hausdorff_px: metrics.hausdorffPx,
          fg_accuracy_pct: metrics.foregroundColorAccuracyPct,
          mean_delta_e2000: metrics.meanForegroundDeltaE2000,
          missing_holes: metrics.missingHoleLoops,
          extra_holes: metrics.extraHoleLoops,
          ref_components: metrics.refComponentCount,
          recon_components: metrics.reconComponentCount,
          component_delta: metrics.componentCountDelta,
          topology_valid: Boolean(recCheck.topologyDiagnostics.vectorTopologyValid),
          shape_count: result.stats.outputShapes,
          color_count: result.palette.length,
          svg_kb: result.svg.length / 1024,
          runtime_ms: runtimeMs,
          preprocess_ms: result.stageReport?.stageDurationsMs.preprocess ?? 0,
        });
      } catch (err) {
        rows.push({
          sample_id: sample.sample_id,
          category: sample.category,
          mode,
          profile: '-',
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          iou: 0,
          precision: 0,
          recall: 0,
          boundary_f1: 0,
          chamfer_px: 0,
          hausdorff_px: 0,
          fg_accuracy_pct: 0,
          mean_delta_e2000: 0,
          missing_holes: 0,
          extra_holes: 0,
          ref_components: 0,
          recon_components: 0,
          component_delta: 0,
          topology_valid: false,
          shape_count: 0,
          color_count: 0,
          svg_kb: 0,
          runtime_ms: 0,
          preprocess_ms: 0,
        });
      }
    }
  }

  return {
    validation,
    rows,
    category_aggregates: aggregateByCategory(rows),
    excluded_samples,
  };
}

function printReport(report: RealWorldBenchmarkResult, validateOnly: boolean) {
  const v = report.validation;
  console.log('# PHASE 1.1 — REAL-WORLD DATASET VALIDATION');
  console.log(`Manifest: ${v.manifest_path}`);
  console.log(`Default adaptive_preprocess: ${Boolean(DEFAULT_CONFIG.processing.adaptive_preprocess)} | ADAPTIVE_PREPROCESS_VERSION: ${ADAPTIVE_PREPROCESS_VERSION}`);
  console.log(`Samples: total=${v.total_samples} | VALID=${v.valid_count} | NEEDS_REVIEW=${v.needs_review_count} | INVALID=${v.invalid_count} | duplicates=${v.duplicates.length}`);
  console.log(`Status: ${v.phase11_status_label}`);

  console.log('\n## CATEGORY DISTRIBUTION');
  console.log('| Category | Total | VALID | NEEDS_REVIEW | INVALID |');
  console.log('|---|---:|---:|---:|---:|');
  for (const cat of REAL_WORLD_CATEGORIES) {
    const d = v.category_distribution[cat];
    console.log(`| ${cat} | ${d.total} | ${d.valid} | ${d.needs_review} | ${d.invalid} |`);
  }

  if (report.excluded_samples.length > 0) {
    console.log('\n## EXCLUDED / UNEVALUATED SAMPLES');
    for (const ex of report.excluded_samples) {
      console.log(`- ${ex.sample_id} (${ex.category}) [${ex.status}]: reasons=${ex.reasons.join(', ') || '-'} | warnings=${ex.warnings.join(', ') || '-'}`);
    }
  }

  if (validateOnly) return;

  if (report.rows.length === 0) {
    console.log('\nNo VALID ground-truth pairs available. Accuracy scores are NOT computed (no fabricated data).');
    return;
  }

  console.log('\n## PER-SAMPLE RESULTS (LEGACY vs STAGE_2B vs STAGE_2C)');
  console.log('| Sample | Category | Mode | Profile | Status | IoU | Prec | Rec | bF1 | Chamf | Haus | FgAcc% | dE2000 | MissH | ExtH | Comp (r->g) | Topo | Shp | Col | SVG(KB) | ms (prep) |');
  console.log('|---|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---:|---:|---:|');
  for (const r of report.rows) {
    if (!r.ok) {
      console.log(`| ${r.sample_id} | ${r.category} | ${r.mode} | - | FAIL:${r.error} | - | - | - | - | - | - | - | - | - | - | - | ERR | - | - | - | - |`);
      continue;
    }
    console.log(
      `| ${r.sample_id} | ${r.category} | ${r.mode} | ${r.profile} | OK | ${r.iou.toFixed(4)} | ${r.precision.toFixed(4)} | ${r.recall.toFixed(4)} | ${r.boundary_f1.toFixed(4)} | ${r.chamfer_px.toFixed(2)} | ${r.hausdorff_px.toFixed(1)} | ${r.fg_accuracy_pct.toFixed(2)} | ${r.mean_delta_e2000.toFixed(2)} | ${r.missing_holes} | ${r.extra_holes} | ${r.ref_components}->${r.recon_components} | ${r.topology_valid ? 'OK' : 'ERR'} | ${r.shape_count} | ${r.color_count} | ${r.svg_kb.toFixed(1)} | ${Math.round(r.runtime_ms)} (${Math.round(r.preprocess_ms)}) |`
    );
  }

  console.log('\n## PER-CATEGORY AGGREGATION');
  console.log('| Category | Mode | N | Fail | MeanIoU | MeanP | MeanR | MeanBF1 | MeanChamf | MaxHaus | MeanFgAcc% | MeanDE2000 | MissH | ExtH | TopoOK | MeanShp | MeanCol | MeanSVG(KB) | MeanMs |');
  console.log('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|');
  for (const a of report.category_aggregates) {
    console.log(
      `| ${a.category} | ${a.mode} | ${a.sample_count} | ${a.failed_count} | ${a.mean_iou.toFixed(4)} | ${a.mean_precision.toFixed(4)} | ${a.mean_recall.toFixed(4)} | ${a.mean_boundary_f1.toFixed(4)} | ${a.mean_chamfer_px.toFixed(2)} | ${a.max_hausdorff_px.toFixed(1)} | ${a.mean_fg_accuracy_pct.toFixed(2)} | ${a.mean_delta_e2000.toFixed(2)} | ${a.total_missing_holes} | ${a.total_extra_holes} | ${a.topology_pass_count}/${a.sample_count - a.failed_count} | ${a.mean_shapes.toFixed(1)} | ${a.mean_colors.toFixed(1)} | ${a.mean_svg_kb.toFixed(1)} | ${Math.round(a.mean_runtime_ms)} |`
    );
  }
}

async function main() {
  const args = process.argv.slice(2);
  const validateOnly = args.includes('--validate-only');
  const manifestArg = args.find((a) => a.startsWith('--manifest='));
  const jsonArg = args.find((a) => a.startsWith('--json='));
  const scaleArg = args.find((a) => a.startsWith('--scale='));

  const manifestPath = manifestArg
    ? manifestArg.slice('--manifest='.length)
    : path.resolve('bench/datasets/real-world/manifest.json');
  const evalScale = scaleArg ? Number(scaleArg.slice('--scale='.length)) : 2;

  const result = await runRealWorldBenchmark(manifestPath, {
    validateOnly,
    evalScale: Number.isFinite(evalScale) ? evalScale : 2,
  });

  if (jsonArg) {
    const outPath = path.resolve(jsonArg.slice('--json='.length));
    fs.writeFileSync(outPath, JSON.stringify(result, null, 2), 'utf8');
  }

  printReport(result, validateOnly);
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isCli) {
  main().catch((err) => {
    console.error('[realworld.ts] FAIL:', err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
