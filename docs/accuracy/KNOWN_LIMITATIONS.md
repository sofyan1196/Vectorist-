# KNOWN_LIMITATIONS.md — Ranked Defects & Technical Debt

**Directive:** Master Engineering Directive — Phase 0 (Accuracy Baseline Only)  
Every item below is verified directly against source code and/or executed probe output.

---

## A. Metric & Evaluation Defects (Fix BEFORE Claiming Engine Accuracy Improvements)

| Rank | ID | File & Lines | Defect Description | Verified Impact |
|---|---|---|---|---|
| **Critical** | `M-01` | `src/engine/validationMetrics.ts:72-80` | *(Resolved Phase 0.1, unified into `curveSampling.ts` in Phase 0.2)* Previously interpolated `elliptical_arc` linearly. | Exact ellipse moved from `IoU=0` to `>=0.99`. |
| **Critical** | `M-02` | `src/engine/shapesAndExport.ts` (`sampleLoopDensePoints`) | *(Resolved Phase 0.2)* Now reuses shared W3C-compliant `src/engine/curveSampling.ts` for full, partial, rotated, multi-segment, and reversed elliptical arcs. | Covered by `src/engine/svgRoundTrip.test.ts`. |
| **High** | `M-03` | `bench/run.ts:86-107`, `bench/quality.ts:60-69` | *(Legacy retained for Phase 0 comparison; symmetric metrics added in Phase 0.1)* Legacy `mismatchPct` divides differing pixels by reference-only `inkPx`. | Asymmetric; use `geometryIoU` / `foregroundPrecision` / `foregroundRecall`. |
| **High** | `M-04` | `src/engine/validationMetrics.ts` | *(Resolved Phase 0.1)* `foregroundColorAccuracyPct` and CIEDE2000 metrics now evaluate foreground intersection `TP` without background dilution. | Canvas-size invariant. |
| **High** | `M-05` | `src/engine/validationMetrics.ts` | *(Resolved Phase 0.1)* `geometryIoU` decoupled from color fidelity. | Pure geometry vs color error separated. |
| **Medium** | `M-06` | `src/engine/svgRoundTrip.ts`, `src/engine/validationMetrics.ts` | *(Partially resolved Phase 0.2)* Deterministic `sharp`-based SVG round-trip validator covers flat fills, primitives, rotated ellipses, nested `evenodd` cutouts, transparency, and multicolor paths, and **explicitly reports** unsupported features. Remaining `M-06b`: software-rasterizer parity for `gap_filler`, `pure_outline`, `centerline`, and `stroke_edges`. | Tracked as `test.todo` in `validationMetrics.test.ts`. |
| **Medium** | `M-07` | `src/engine/validationMetrics.ts` | *(Resolved Phase 0.1)* Added `boundaryPrecision`, `boundaryRecall`, `boundaryF1`, `symmetricChamferPx`, `hausdorffPx`, CIEDE2000, and topology checks. | `evaluateRasterComparison` active in benchmarks. |

---

## B. Core Vectorization Algorithm Weaknesses

| Rank | ID | File & Lines | Weakness Description | Evidence / Impact |
|---|---|---|---|---|
| **Critical** | `A-01` | `src/engine/quantize.ts` (`medianCut`, `isBlendBetweenCentroids`, lines `692, 1117, 1274, 1325, 1359-1493`) | **Mixed color spaces:** even when `color_space === 'oklab'`, 5-bit RGB bucketing, Otsu median-cut channel splits, blend-between-centroids checks, and `palette_tolerance` matching use raw RGB/Euclidean distance. | `bench/quality.ts`: `logo jpeg70` explodes from 5 → **12–15 colors** (`872.8–1277.5 KB` SVG vs `74.7 KB`), `kurva jpeg70` from 4 → **10–11 colors** (`313.3–495.6 KB` vs `5.2 KB`). |
| **Critical** | `A-02` | `src/engine/planarGraph.ts:3796-3846` | `tryFitEllipticalArc` assumes `cx=(p0.x+p1.x)/2, cy=(p0.y+p1.y)/2`, `rx=w*0.55, ry=h*0.55`, `xAxisRotation=0`, `largeArc=0`. | Only mathematically valid for an axis-aligned half-ellipse; breaks general/rotated/partial elliptical arcs. |
| **High** | `A-03` | `src/engine/preprocess.ts` | `light`/`strong` restoration runs 2× `applyGaussian3x3` blurring sharp edges and only upscales 2× when `pixelCount <= 360000 && maxDim <= 820`. Small/blurry typography degrades heavily. | `bench/quality.ts`: `huruf kecil` **`20.38%` / `18.89%`**, `huruf buram` **`18.68%` / `17.98%`**, `huruf jpeg70` **`10.54%` / `9.56%`**, `bench/run.ts` `Teks 30 px` **`11.80%`**. |
| **High** | `A-04` | `src/engine/flatCleanup.ts` | Rejects all images containing any pixel with `alpha < 250`, uses RGB `dist2` instead of OKLab, and clamps flat palette to `2..12` colors. | Cannot clean transparent DTF logos or logos with `>12` spot colors. |
| **High** | `A-05` | `src/engine/quantize.ts:735` | Hard alpha cutoff at `a < 124` discards semi-transparent pixels (`< 49%` alpha). | Faint strokes, soft bevels, and subpixel AA tails vanish before tracing. |
| **Medium** | `A-06` | `src/engine/vectorizer.ts:321` | `imageClassifier` (`classifyRasterImage`) runs **after** Stage 5 export and only informs the UI. | No adaptive routing of preprocessing, quantization, or fitting based on image category. |
| **Medium** | `A-07` | `src/engine/thinRidges.ts:595-604` | Only handles opaque uniform backgrounds (`data[dm+3] >= 220`); emits raw polygon `line` segments disconnected from planar graph (`rightRegion: -1`). | No cubic smoothing or transparent-PNG thin-ridge recovery; cannot guarantee shared-edge topology. |
| **Medium** | `A-08` | `src/engine/centerline.ts` | Single averaged `inkColorHex`, fixed Chamfer 3–4 DT, Zhang-Suen `maxIterations = 120`, RDP + Catmull-Rom `tension = 0.2` without geometric error bound. | Loses multi-color ink and lacks accuracy guarantees on thick/variable-width strokes. |
| **Medium** | `A-09` | `src/engine/shapesAndExport.ts:654-677`, `src/engine/geometryModel.ts:219-323` | `detectParameterizedShape` rejects shapes with holes (`holeLoops.length > 0`). Symmetry snapping and repeated-shape equalization only apply to primitives, not freeform Bezier paths. | Logos with rings/holes and repeated organic icons miss consistency gains. |
| **Medium** | `A-10` | `src/engine/colorSpace.ts` | `oklabColorDistance` uses non-standard `* 265` scaling and `1.35` chroma multiplier. | Prevents direct comparison to standard ΔE / OKLab perceptual thresholds. |
| **Medium** | `A-11` | `src/engine/planarGraph.ts` (loop bbox) | *(Surfaced Phase 0.2)* `PlanarLoop.bbox` is computed from anchor points (`simplifiedPoints`) rather than true curve extrema. | On 2-anchor symmetric cubic glyphs like `'0'` (`Teks 30 px`), `outerLoop.bbox` collapses to `0.00008 px` width (true curve width `15.51 px`). Validation now computes true curve bboxes; upstream fix deferred past Phase 0.2. |

---

## C. Architecture, ML & Environment Limitations

| Rank | ID | Component | Limitation |
|---|---|---|---|
| **High** | `E-01` | `server.ts:185`, `ml/inference/app.py` | ML pipeline is disconnected from geometry reconstruction (`return_maps: false`). No trained model checkpoint exists (`ml/checkpoints/latest.json` absent). |
| **High** | `E-02` | `public/assets/aistudio/` | No curated ground-truth `(raster, reference SVG)` benchmark suite for logos, typography, DTF, mascots, holes, or compressed real-world images. |
| **Medium** | `E-03` | Workspace VCS | No `.git` repository exists locally; branch/commit tracking for regression diffs must be done outside this container or after initializing git. |
| **Medium** | `E-04` | Python runtime | `python3 3.11.2` present, but `torch` and `pytest` are absent (`ml/tests/` cannot execute PyTorch checks here). |
| **Low** | `E-05` | `src/engine/exporters/svgOptimizer.ts` | Rounding (`precision: 1 | 2 | 3`) and command compaction are not guarded by a post-optimization geometric error / render-consistency check. |
