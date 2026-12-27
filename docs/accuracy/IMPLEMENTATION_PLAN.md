# IMPLEMENTATION_PLAN.md — Phased Accuracy Engineering Plan (Phases 1–7)

**Status:** **DRAFT — Awaiting Review & Approval before starting Phase 1.**  
**Directive Rule:** Phase 0 made **zero** production algorithm changes. Every future phase requires before/after measurements using the fixed Phase 1 metric harness and regression tests.

---

## Phase 1 — Measurement Harness, Metric Repairs & Ground-Truth Corpus
**Goal:** Make accuracy numbers trustworthy before touching tracing algorithms.
- **Files:** `src/engine/validationMetrics.ts`, `src/engine/shapesAndExport.ts` (`sampleLoopDensePoints`), `bench/run.ts`, `bench/quality.ts`, `bench/corpus/` (new ground-truth pairs).
- **Work:**
  1. Replace linear-chord `elliptical_arc` fallback (`M-01`) with W3C endpoint-to-center sampling (reusing `sampleEllipticalArcAdaptive` / `ellipticalArcToCubics`).
  2. Fix `sampleLoopDensePoints` (`M-02`) to sample `elliptical_arc` segments.
  3. Separate geometry IoU from foreground-only color error (`M-04`, `M-05`) and report true perceptual OKLab/ΔE (`colorSpace.ts` standard helper without breaking legacy API).
  4. Replace asymmetric ink-only mismatch (`M-03`) with symmetric IoU, Dice, Boundary Precision/Recall/F1 (Euclidean distance tolerance), symmetric Chamfer, Hausdorff, and foreground-only ΔE.
  5. Add SVG render-consistency test (`M-06`) comparing exported SVG (via `sharp`) against internal `shapes` rasterization across `circle`, `ellipse`, `rounded_rect`, `gap_filler`, and `elliptical_arc`.
  6. Add adaptive Bezier/arc flatness sampling inside `validationMetrics.ts`.
  7. Curate versioned synthetic + real-world `(PNG/JPEG, reference SVG)` corpus covering all 7 product targets (logos, typography, flat illustrations, DTF transparent artwork, mascots with outlines, nested holes, low-res/compressed).
- **Acceptance Gate:** `validationMetrics.test.ts` defect tests flip from characterization/todo to strict assertions passing; exact ellipse scores `IoU >= 0.98`; `BG_DILUTION` reports identical foreground color error regardless of transparent margin size.

## Phase 2 — Image Intelligence & Adaptive Preprocessing
**Goal:** Route images intelligently *before* quantization and tracing.
- **Files:** `src/engine/imageClassifier.ts`, `src/engine/vectorizer.ts`, `src/engine/preprocess.ts`, `src/engine/flatCleanup.ts`.
- **Work:**
  1. Run lightweight pre-pipeline classification (flat logo vs typography vs JPEG-compressed vs low-res vs transparent DTF vs photo/gradient vs line art) before Stage 1 (`A-06`).
  2. Support transparent canvases (`alpha < 250`) and OKLab distance in `flatCleanup.ts` (`A-04`).
  3. Replace blunt 2-pass Gaussian blur on clean/small text with edge-preserving de-ringing / bilateral-guided sharpening (`A-03`).
  4. Remove hardcoded `pixelCount <= 360000` blind cliff or replace with memory-aware tile/scale policy.
- **Acceptance Gate:** `huruf kecil` & `huruf buram` improve significantly over Phase 0 baseline (`20.38%` / `18.68%` legacy mismatch) with zero regression on `logo bersih`, `kurva bersih`, `Lingkaran + bintang`, and `Bingkai rounded rect`.

## Phase 3 — Perceptual Quantization & JPEG Artifact Suppression
**Goal:** Eliminate color bloat on compressed inputs without merging real neighboring colors (e.g., white `#FFFFFF` vs cream `#F5F0E1`).
- **Files:** `src/engine/colorSpace.ts`, `src/engine/quantize.ts`.
- **Work:**
  1. Add canonical unscaled OKLab / CIEDE2000 helpers while preserving legacy `redmean`/`oklabColorDistance` compatibility (`A-10`).
  2. Unify `medianCut`, `isBlendBetweenCentroids`, AA-bridge detection, and `palette_tolerance` matching in perceptual OKLab when `color_space === 'oklab'` (`A-01`).
  3. Implement interior-pixel-aware halo/JPEG-ringing cluster collapse (must preserve thin strokes and adjacent distinct hues like white/cream).
  4. Replace hard `a < 124` alpha drop (`A-05`) with coverage-aware alpha handling for semi-transparent artwork & DTF prints.
- **Acceptance Gate:** `logo jpeg70` drops from `12–15 colors` / `872–1277 KB` toward target `5 colors` and `< 150 KB`; `kurva jpeg70` drops from `10–11 colors` / `313–495 KB` toward `4 colors` and `< 30 KB`; white vs cream remains strictly 2 colors.

## Phase 4 — Exact Geometric Primitives & Subpixel Curve Fitting
**Goal:** Fix elliptical arc fitting and reduce small-typography wobble.
- **Files:** `src/engine/planarGraph.ts`, `src/engine/cornerModel.ts`.
- **Work:**
  1. Replace heuristic `tryFitEllipticalArc` (`A-02`) with proper algebraic/geometric ellipse fitting (Fitzgibbon/direct least squares or PCA-aligned conic fit) supporting arbitrary center, rotation, and partial arc sweep, gated by exact radial/orthogonal distance error.
  2. Constrain Taubin/subpixel shift by local stroke width (prevents thin-glyph wobble, `design.md` §3.3).
  3. Improve inner-color sampling on strokes `< 4 px` and evaluate adaptive curvature-dependent `curve_error_tolerance`.
  4. Add C1/G1 junction continuity check across shared edges.
- **Acceptance Gate:** `Teks 30 px` improves from `11.80%` toward `<= 5%`; rotated & partial ellipse fixtures fit accurately with `< 0.5px` max error; `Lingkaran + bintang` remains `0.00%`, `Bingkai rounded rect <= 0.3%`.

## Phase 5 — Topology, Thin Ridges, Holes & Multi-Color Centerline
**Goal:** Preserve fine details, nested holes, and multi-color strokes with guaranteed planar consistency.
- **Files:** `src/engine/thinRidges.ts`, `src/engine/centerline.ts`, `src/engine/graphTopology.ts`, `src/engine/shapesAndExport.ts`.
- **Work:**
  1. Extend `thinRidges.ts` to transparent backgrounds and fit smooth error-bounded cubics/arcs instead of raw polygon line segments (`A-07`).
  2. Support per-component ink colors and error-bounded cubic fitting in `centerline.ts` (`A-08`).
  3. Allow parameterized shape detection on shapes with holes in `stacked` mode (`A-09`), and extend symmetry/repeat instancing carefully to freeform outlines without altering asymmetric art.
- **Acceptance Gate:** All `0.6 / 1 / 2 px` thin-line tests stay exact shape count with improved symmetric Chamfer; nested hole & DTF transparent-background regression tests pass.

## Phase 6 — Export Integrity & SVG Optimizer Safety
**Goal:** Guarantee exported SVG, PDF, EPS, DXF, and PNG match the internal planar graph within tolerance.
- **Files:** `src/engine/exporters/*`, `src/engine/shapesAndExport.ts`.
- **Work:**
  1. Verify `svgOptimizer.ts` rounding (`precision: 1 | 2 | 3`) preserves topology and stays under geometric error budget (`E-05`).
  2. Verify round-trip consistency for `elliptical_arc`, `circular_arc`, `fill-rule="evenodd"`, `gap_filler`, `stroke_edges`, and `pure_outline` across SVG/PDF/EPS/DXF.
- **Acceptance Gate:** Automated round-trip export tests confirm `< 0.25px` contour drift and zero degenerate/self-intersecting paths introduced by optimization.

## Phase 7 — Optional ML-Assisted Geometry Guidance
**Goal:** Connect PyTorch multi-task predictions (`edge`, `corner`, `seg`) *only* where they demonstrably beat the deterministic baseline.
- **Files:** `server.ts`, `src/services/mlInferenceClient.ts`, `src/engine/planarGraph.ts`, `ml/`.
- **Work:**
  1. Train and evaluate `VectorUNet` / `DeepLabV3PlusBackbone` on paired real + synthetic dataset in a GPU/PyTorch environment.
  2. Enable `return_maps: true` behind feature flag in `/api/ml/segment` (`E-01`).
  3. Feed edge/corner probability maps as soft priors into `computeSubpixelAaRing` and `detectCorners` (deterministic fallback remains default).
- **Acceptance Gate:** Enable by default **only** if Phase 1 metric harness proves measurable improvement across the held-out corpus without regressing speed/memory bounds or deterministic fallback.

---

## Risk Controls
- Every phase keeps existing working features and passes all prior regression tests.
- Never silently weaken or delete existing assertions.
- Initialize or connect git versioning outside this workspace before making multi-phase changes if commit-level rollback is required.
