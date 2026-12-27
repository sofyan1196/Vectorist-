# ENGINE_AUDIT.md — Phase 0 Audit of Naysoft Tracing Vectori Engine

**Directive:** Master Engineering Directive — Phase 0 (Accuracy Baseline Only)  
**Target Repo Reference:** `https://github.com/sofyan1196/Vectorist-`  
**Workspace VCS Status:** Local workspace has **no `.git` directory**; a feature branch cannot be created here.  
**Scope:** Strictly read-only audit of the existing engine, metrics, ML integration, exporters, cache, tests, and documentation claims. No production algorithms were modified in Phase 0.

---

## 1. End-to-End Pipeline & Data Flow

The active vectorization engine runs deterministically in TypeScript (`src/engine/vectorizer.ts`), invoked either synchronously (`vectorizeImageData`) or off-main-thread via `src/workers/vectorizer.worker.ts` and `src/services/vectorJobClient.ts`.

```text
RGBA Uint8ClampedArray (width x height)
  │
  ▼ [Stage 1: preprocess] — src/engine/preprocess.ts + src/engine/flatCleanup.ts
  │   • Optional color mode transform (grayscale / monochrome Otsu or manual threshold)
  │   • Degradation probe (detectRasterDegradation)
  │   • Restoration modes: off | flat | light | strong
  │     - flat: cleanFlatRaster() — opaque-only 2x–4x Catmull-Rom + 2..12 color RGB snap
  │     - light/strong: outlier despeckle, bilateral filter, 2x edge-directed upsample
  │       (only if pixelCount <= 360000 && maxDim <= 820), 2x applyGaussian3x3
  │   • Output: PreprocessResult { data, width, height, scale, ... }
  │
  ▼ [Stage 2: quantize] — src/engine/quantize.ts + src/engine/colorSpace.ts
  │   • 5-bit per channel ARGB bucketing (32,768 bins)
  │   • Median-cut (Otsu variance split on raw R/G/B/A) + k-means refinement
  │   • AA/JPEG bridge & halo suppression (isPairAaBridge, isBlendBetweenCentroids)
  │   • Palette rule matching & border background detection (detectBorderBackgroundColor)
  │   • Hard alpha assignment threshold at a < 124
  │   • Output: labelMap (Int32Array), palette (PaletteEntry[]), alphaMap (Float32Array)
  │
  ▼ [Stage 3: planar_graph (topology)] — src/engine/planarGraph.ts + src/engine/thinRidges.ts
  │   • 4-connected region extraction & saddle resolution
  │   • Half-edge planar graph extraction & loop nesting
  │   • Optional thin subpixel ridge injection (thinRidges.ts) when subpixel_precision=true
  │     and background is uniform opaque (data[dm+3] >= 220)
  │   • Output: PlanarTopologyData
  │
  ▼ [Stage 4: curve_fitting] — src/engine/planarGraph.ts + src/engine/cornerModel.ts
  │   • computeSubpixelAaRing -> refineSharedJunctions -> taubinSmoothRing
  │   • detectCorners -> addStraightRunCorners -> refineCornerIntersections
  │   • simplifyBetweenCorners (Douglas-Peucker)
  │   • fitCurvesToChain / fitSmoothSpan:
  │     circle detection -> circular_arc -> elliptical_arc (heuristic) -> quadratic ->
  │     anchored straight walls -> G1 cubic spline (Schneider / ALS)
  │   • Optional corner edit model (cornerModel.ts) & scalePlanarGraph (1/prep.scale)
  │   • Output: PlanarGraphData
  │
  ▼ [Stage 5: export] — src/engine/shapesAndExport.ts + src/engine/graphTopology.ts
  │   • Assemble PlanarShapes (outer loop + hole loops) & containment hierarchy
  │   • detectParameterizedShape (circle, ellipse, rounded_rect, star, isosceles_triangle, d_shape)
  │     (skipped when holeLoops.length > 0 or cornerEdited=true)
  │   • validateAndAnalyzeVectorGraph (topology invariants, touchesBorder, internal white)
  │   • analyzeArtworkSymmetry (symmetry.ts) & buildGeometryReport (geometryModel.ts)
  │   • Optional geometry overrides / symmetry_snap
  │   • Emit SVG (with optional gap_filler & primitive tags) and DXF (R12/R2000/R2018)
  │   • Post-export ONLY: classifyRasterImage (imageClassifier.ts)
  │   • Optional centerline branch (centerline.ts): bypasses multi-color shapes for opaque ink
  │
  ▼ Downstream Consumers
      • src/editor/VectorDocument.ts & svgHydrator.ts (interactive editing)
      • src/engine/exporters/{svgOptimizer,pdfExporter,epsExporter,pngExporter,dxfExporter,geometryMath}.ts
      • src/engine/validationMetrics.ts (software rasterizer + accuracy metrics)
```

---

## 2. Stage-by-Stage Technical Audit

### Stage 1 — Preprocessing (`preprocess.ts`, `flatCleanup.ts`)
- `light`/`strong` modes upscale 2× only when `pixelCount <= 360000 && maxDim <= 820`, then run two passes of `applyGaussian3x3`, which softens edges on already-clean art (`design.md` confirmed `light`/`strong` worsened small text).
- `flatCleanup.ts` rejects **any** image with alpha `< 250`, hardcodes Euclidean RGB distance (`dist2`) rather than perceptual OKLab, and restricts flat palette counts to `2..12`.
- `effectiveCurveTol` scales with `prep.scale` (`1.2 * prep.scale` for `light`, `1.45 * prep.scale` for `strong`), effectively relaxing curve accuracy after restoration.

### Stage 2 — Quantization & Color Space (`quantize.ts`, `colorSpace.ts`)
- **Mixed color spaces:** Even when `color_space === 'oklab'`, initial histogram bucketing uses 5-bit per channel RGB (`>> 3`), `medianCut` splits raw R/G/B/A channels, `isBlendBetweenCentroids` uses raw Euclidean RGB distance and BT.601 luma, and `palette_tolerance` matching (`quantize.ts:692, 1117, 1274, 1325`) uses `argbDistance`.
- **Non-standard perceptual scale:** `oklabColorDistance` (`colorSpace.ts`) multiplies distances by `265` with hardcoded `1.35` chroma weighting to emulate 0–255 redmean tolerances rather than reporting standard ΔE (e.g., CIEDE2000 or unscaled OKLab).
- **Hard alpha cutoff:** Pixel assignment (`quantize.ts:735`) drops semi-transparent artwork pixels where `a < 124`, losing faint anti-aliased strokes or soft shadows.
- **JPEG chroma/ringing sensitivity:** Confirmed by `bench/quality.ts`: `logo jpeg70` expands from 5 colors to **12–15 colors** (SVG from `74.7 KB` to `872.8–1277.5 KB`), `kurva jpeg70` from 4 colors to **10–11 colors** (`5.2 KB` to `313.3–495.6 KB`).

### Stage 3 — Topology & Thin Structures (`planarGraph.ts`, `thinRidges.ts`, `centerline.ts`)
- `thinRidges.ts` only activates when `subpixel_precision` is true and assumes an opaque uniform background (`data[dm+3] >= 220`). Injected ribbons (`injectThinRidgeRibbons`, lines 595–604) emit raw polygon `line` segments disconnected from the planar graph (`leftRegion: rId, rightRegion: -1`) without Bezier fitting.
- `centerline.ts` collapses all opaque ink into a **single** averaged `inkColorHex` (loses multi-color line art), uses fixed Chamfer 3–4 distance transform, Zhang-Suen thinning (`maxIterations = 120`), and RDP + Catmull-Rom (`tension = 0.2`) without a geometric error bound.
- `graphTopology.ts` was previously patched (prior turn) so transparent canvas edges (`regionId === -1`) are no longer falsely treated as image-border background candidates.

### Stage 4 — Curve Fitting (`planarGraph.ts`, `cornerModel.ts`)
- **`tryFitEllipticalArc` (`planarGraph.ts:3796-3846`) is a flawed heuristic:**
  - Forces `cx = (p0.x + p1.x) * 0.5`, `cy = (p0.y + p1.y) * 0.5` (valid only for an exact half-ellipse).
  - Sets `rx = w * 0.55`, `ry = h * 0.55` arbitrarily.
  - Hardcodes `xAxisRotation: 0` and `largeArc: 0`.
  - Consequently, true rotated or partial elliptical arcs either fail to fit or emit distorted parameters.
- `fitSmoothSpan` tests circular arc before elliptical arc, quadratic only when `!allowed.cubic`, and falls back to anchored straight walls + G1 Schneider/ALS cubic fitting. No global C1/G1 energy optimization across shared junctions exists.

### Stage 5 — Shape Assembly, Exporters & Caching (`shapesAndExport.ts`, `exporters/*`, `stageCache.ts`)
- **`sampleLoopDensePoints` (`shapesAndExport.ts:187-239`) completely skips `elliptical_arc`** (pushes only `s.p0`, zero intermediate points), which corrupts loop density/analysis whenever an edge contains an `elliptical_arc` segment.
- `detectParameterizedShape` skips shapes with `holeLoops.length > 0` or `cornerEdited === true`.
- `symetry_snap` (`applySymmetrySnap`, `shapesAndExport.ts:654-677`) and `applyGeometryOverrides` (`geometryModel.ts:219-323`) only adjust parameterized primitive centers/sizes; freeform Bezier outlines are never symmetrized or instanced.
- Exporters (`pdfExporter.ts`, `epsExporter.ts`, `dxfExporter.ts`, `geometryMath.ts`) **do** implement W3C SVG elliptical-arc-to-cubic conversion (`ellipticalArcToCubics`, `geometryMath.ts:143-247`) and adaptive DXF sampling (`sampleEllipticalArcAdaptive`, `shapesAndExport.ts:1163-1238`). This creates an inconsistency where DXF/PDF/EPS render true elliptical arcs, while `shapesAndExport.ts:sampleLoopDensePoints` and `validationMetrics.ts:sampleSegmentPoints` do not!
- `PipelineStageCache` (`stageCache.ts`) caches Stages 1–4 using a fast 64-bit-like hash (`computeRasterSignature`), while Stage 5 always re-exports.
- `svgOptimizer.ts` strips metadata attributes and compacts whitespace/decimals (`precision: 1 | 2 | 3`) without verifying geometric drift after rounding.

### Image Intelligence (`imageClassifier.ts`)
- Runs **after** Stage 5 export (`vectorizer.ts:321`). Its 8-category output is strictly advisory for the UI and does **not** steer preprocessing, quantization, or curve fitting.

---

## 3. ML & AI Integration Reality Check

| Component | Actual Behavior Verified in Source | Documentation Gap |
|---|---|---|
| `ml/models/architectures.py` | Defines `VectorUNet` and `DeepLabV3PlusBackbone` with 4 heads (`seg`, `edge`, `corner`, `primitive`). | Code exists, but **no trained weights (`ml/checkpoints/latest.json`)** exist in workspace; `torch` and `pytest` are not installed in this environment. |
| `ml/inference/app.py` | FastAPI endpoints `/health`, `/v1/models`, `/v1/infer/restore-segment` (`return_maps` optional). | Cannot serve real inference without trained checkpoint; returns 503 when uninitialized. |
| `server.ts:185` (`/api/ml/segment`) | Explicitly sends **`return_maps: false`**, discarding `seg`, `edge`, and `corner` probability maps. | Only scalar summary statistics (`mlGuidance`) reach the UI; **ML never touches geometry reconstruction.** |
| `server.ts` (`/api/ai/analyze`) | Calls `@google/genai` (`gemini-4-hydrogen`) for JSON config tuning advice only. | Does not perform geometric segmentation or tracing. |

---

## 4. Existing Docs vs. Actual Implementation Discrepancies

- `APP_AUDIT.md`, `FEATURE_MATRIX.md`, and `DEVELOPMENT_ROADMAP.md` reflect an earlier snapshot (`44/44` TypeScript tests, `2026-12-24`). Actual suite now contains **90 passing TypeScript tests** (before Phase 0 metric-defect tests).
- `APP_AUDIT.md` and `FEATURE_MATRIX.md` list `elliptical_arc` as fully supported across curve fitting and export without flagging: (a) the half-ellipse heuristic bug in `tryFitEllipticalArc`, (b) skipped `elliptical_arc` sampling in `shapesAndExport.ts:sampleLoopDensePoints`, and (c) linear-chord fallback in `validationMetrics.ts:sampleSegmentPoints`.
- `FEATURE_MATRIX.md` lists `Color recognition & quantization` and `Automatic preprocessing` as fully complete without noting mixed RGB/OKLab quantization, alpha cutoff `<124`, or severe JPEG color/byte bloat measured by `bench/quality.ts`.
- `design.md` reports older pre-M1/M2 baseline numbers (`Garis miring 0.6/1/2 px: 32/4, 55.9% meleset`); current repo measurements from `npx tsx bench/run.ts` are **`4/4, 1.82% meleset`** and `uji-warna-teks_598a64eb.png` at `high_fidelity` is **`tolerance=22 | warna=7 | bentuk=96 | svg=80.0 KB`**, confirming M1/M2 changes are already partially applied while small text (`11.80%`) and JPEG degradation remain weak.
