# METRICS_SPECIFICATION.md — Phase 0.1 Accuracy Evaluation Specification

**Module:** `src/engine/validationMetrics.ts`  
**Benchmarks:** `bench/run.ts`, `bench/quality.ts`  
**Status:** Active (Phase 0.1 — production tracing algorithms unchanged)

This document defines the exact mathematical definitions, denominators, tolerances, alpha/matte policies, and known limitations for every accuracy metric reported by Naysoft Tracing Vectori.

---

## 1. Foreground Mask & Alpha / Matte Policy

Two foreground classification modes are supported via `EvaluationOptions.foregroundMode`:

| Mode | Condition | Used By |
|---|---|---|
| `'alpha'` (default) | `pixel.alpha >= alphaThreshold` (default `40`) | `evaluateReconstructionAccuracy`, transparent PNG tests |
| `'non_white'` | `max(255 - c.r, 255 - c.g, 255 - c.b) > whiteThreshold` (default `5`, matching legacy `r<250 \|\| g<250 \|\| b<250`) | `bench/run.ts`, `bench/quality.ts` (flattened on `#FFFFFF`) |

**Matte compositing for semi-transparent pixels:**
Before RGB/Lab comparison, every pixel is composited onto `matteColor` (default `#FFFFFF`):
$$c = \frac{a}{255} \cdot c_{\text{src}} + \left(1 - \frac{a}{255}\right) \cdot c_{\text{matte}}$$
This prevents hidden RGB channels inside transparent (`a = 0`) or anti-aliased pixels from producing spurious color errors.

---

## 2. Elliptical Arc & Curve Sampling

- **`sampleEllipticalArc(seg, maxDeviationPx = 0.15)`** implements **W3C SVG 1.1 Appendix F.6.5/F.6.6** endpoint-to-center conversion supporting:
  - Arbitrary center `(cx, cy)`, radii `(rx, ry)`, and `xAxisRotation` (rotated ellipses)
  - `largeArc` (`0 | 1`) and `sweep` (`0 | 1`, CW/CCW)
  - Partial arcs, quarter/half ellipses, and multi-segment closed ellipses
  - Radius scaling when `λ > 1` (SVG F.6.6.3)
  - Coincident endpoints (empty result, `valid: true`) and zero radii (explicit SVG F.6.2 straight line, `degenerateLine: true`)
  - Non-finite (`NaN`/`Infinity`) geometry flagged as `valid: false` (never silently turned into a straight chord!) and counted in `topologyDiagnostics.invalidArcSegments`.
- **Adaptive step size:** bounded by sagitta deviation using semi-major axis `maxR = max(rx, ry)`:
  $$\Delta\theta_{\max} = 2\arccos\!\left(1 - \frac{\min(0.5 \cdot R_{\max},\, \text{tol})}{R_{\max}}\right), \quad N = \text{clamp}\!\left(\left\lceil\frac{|\Delta\theta|}{\max(0.02, \Delta\theta_{\max})}\right\rceil,\, 8,\, 512\right)$$
- **`quadratic` and `cubic`** segments use recursive De Casteljau flatness subdivision bounded by `curveSampleDeviationPx` (max depth 10).
- **`circular_arc`** uses the same sagitta-bounded step sizing as elliptical arcs.
- **`rasterizeVectorResult`** analytically fills parameterized `circle`, rotated `ellipse`, and rotated `rounded_rect` shapes (when `holeLoops.length === 0`) and uses even-odd scanline filling for general curved polygons.

---

## 3. Symmetric Foreground Geometry Metrics

Given reference foreground mask $F_r$ and reconstructed foreground mask $F_v$ over $N = W \times H$ pixels:
- $\text{TP} = |F_r \cap F_v|$ (`foregroundIntersectionPx`)
- $\text{FP} = |\neg F_r \cap F_v|$ (`falsePositivePx` — extra vector pixels)
- $\text{FN} = |F_r \cap \neg F_v|$ (`falseNegativePx` — missing reference pixels)
- $\text{TN} = |\neg F_r \cap \neg F_v|$ (`trueNegativePx`)
- $U = \text{TP} + \text{FP} + \text{FN}$ (`foregroundUnionPx`)

| Metric | Formula | Denominator | Notes |
|---|---|---|---|
| `geometryIoU` | $\text{TP} / U$ (`1` if $U=0$) | Union $U$ | Pure geometry, decoupled from color error |
| `foregroundPrecision` | $\text{TP} / (\text{TP} + \text{FP})$ | Reconstructed foreground | Penalizes extra/false-positive vector pixels |
| `foregroundRecall` | $\text{TP} / (\text{TP} + \text{FN})$ | Reference foreground | Penalizes missing/false-negative reference pixels |
| `foregroundF1` | $2PR / (P + R)$ | Harmonic mean | Symmetric F1 score |
| `symmetricMismatchPct` | $\frac{\text{FP} + \text{FN}}{U} \times 100$ | Union $U$ | Symmetric in $[0, 100]\%$; equals $(1 - \text{IoU})\times 100$ |
| `foregroundCoverage` | $|F_r| / N$ | Total pixels $N$ | Reports reference ink density |
| `reconForegroundCoverage` | $|F_v| / N$ | Total pixels $N$ | Reports output ink density |
| `legacyMismatchPct` *(deprecated)* | $\frac{|\{p : \max_c |r_c - v_c| > 64\}|}{|F_r|} \times 100$ | Reference foreground only | Asymmetric; retained strictly for Phase 0 comparison |

---

## 4. Separated Color Fidelity Metrics (CIEDE2000)

Color differences are computed in **CIE L\*a\*b\* (D65)** using **CIEDE2000 (`deltaE2000`, Sharma et al. 2005)** on matte-composited sRGB colors. Exact-match RGB pixels short-circuit to `dE = 0`. Default tolerance: `foregroundColorDeltaETol = 5.0`.

| Metric | Formula | Denominator | Diluted by Background? |
|---|---|---|---|
| `foregroundColorAccuracyPct` | $\frac{|\{p \in \text{TP} : \Delta E_{00}(p) \le \text{tol}\}|}{\text{TP}} \times 100$ (`0` if $\text{TP}=0, U>0$; `100` if $U=0$) | Foreground intersection $\text{TP}$ | **No** |
| `meanForegroundDeltaE2000` | $\frac{1}{\text{TP}}\sum_{p \in \text{TP}} \Delta E_{00}(p)$ | Foreground intersection $\text{TP}$ | **No** |
| `maxForegroundDeltaE2000` | $\max_{p \in \text{TP}} \Delta E_{00}(p)$ | — | **No** |
| `meanCoreForegroundDeltaE2000` | Mean $\Delta E_{00}$ on 4-neighbor eroded interior of $\text{TP}$ | Eroded interior $\text{TP}_{\text{core}}$ | **No** (also excludes 1px AA halo) |
| `meanForegroundRgbError` | $\frac{1}{\text{TP}}\sum_{p \in \text{TP}} \frac{|dr|+|dg|+|db|}{3}$ | Foreground intersection $\text{TP}$ | **No** |
| `backgroundAccuracyPct` | $\frac{|\{p \in \text{TN} : \text{transparent match or } \Delta E_{00} \le \text{tol}\}|}{\text{TN} + \text{FP}} \times 100$ | Reference background $\neg F_r$ | Extra vector pixels ($\text{FP}$) reduce score |
| `overallPixelAccuracyPct` | $\frac{|\text{TP}_{\text{match}}| + |\text{TN}_{\text{match}}|}{N} \times 100$ | Total pixels $N$ | **Yes** (canvas-dependent; labeled explicitly) |
| `iou` *(legacy)* | Coupled alpha + RGB IoU | Union $U$ | Legacy compatibility alias |
| `colorMatchPct` / `meanColorError` *(legacy)* | Canvas-wide RGB diff | Total pixels $N$ | **Yes** (legacy only; do not use for accuracy claims) |

---

## 5. Boundary Accuracy (Exact Euclidean EDT)

Boundary masks ($B_r$, $B_v$) mark:
1. Foreground pixels 4-adjacent to background or canvas border, and
2. Interior pixels with 4-neighbor L1 RGBA difference $\ge \text{edgeGradientThreshold}$ (default `36`).

Exact 2D Euclidean distance transforms $\text{EDT}(B_r)$ and $\text{EDT}(B_v)$ are computed via **Felzenszwalb & Huttenlocher (2012)** in $O(W \times H)$ time. Default tolerance: `boundaryTolerancePx = 1.5` px (evaluated on the grid passed to `evaluateRasterComparison`; on `4×` renders in `bench/run.ts` and `bench/quality.ts`, `1.5 px @ 4×` equals `0.375` original px).

| Metric | Formula | Empty Boundary Behavior |
|---|---|---|
| `boundaryPrecision` | $\frac{|\{p \in B_v : \text{EDT}(B_r)(p) \le \tau\}|}{|B_v|}$ | `1` if both empty; `0` if only one empty |
| `boundaryRecall` | $\frac{|\{p \in B_r : \text{EDT}(B_v)(p) \le \tau\}|}{|B_r|}$ | `1` if both empty; `0` if only one empty |
| `boundaryF1` | $2 P_b R_b / (P_b + R_b)$ | `1` if both empty; `0` if only one empty |
| `symmetricChamferPx` | $\frac{1}{2}\left(\text{mean}_{p \in B_r}\text{EDT}(B_v)(p) + \text{mean}_{p \in B_v}\text{EDT}(B_r)(p)\right)$ | `0` if both empty; $\sqrt{W^2+H^2}$ if one empty |
| `hausdorffPx` | $\max\left(\max_{B_r}\text{EDT}(B_v),\, \max_{B_v}\text{EDT}(B_r)\right)$ | `0` if both empty; $\sqrt{W^2+H^2}$ if one empty |

---

## 6. Topology Validation

`validateVectorTopology` checks invariants independently of `result.topologyReport.isValid`:
- **`invalidClosedPaths`**: closed edges (`isClosedLoop = true`) with broken segment-to-segment continuity or unclosed endpoints (`> 0.75 px`).
- **`invalidArcSegments`**: `circular_arc` or `elliptical_arc` segments with non-finite/invalid geometry.
- **`selfIntersections`**: proper segment-segment intersection count on non-adjacent segments of sampled loop polygons (`4 <= n <= 400`).
- **`hierarchyErrors`**: hole loop bounding boxes extending outside their parent outer loop (`> 0.5 px`).
- **Raster topology** (via 4-connected BFS on `fgMask` and border flood-fill on `!fgMask`):
  - `refComponentCount`, `reconComponentCount`, `componentCountDelta`
  - `refHoleCount`, `reconHoleCount`, `missingHoleLoops`, `extraHoleLoops`

Two flags are exposed:
- `topologyValid` (`vectorTopologyValid`): `graphReportValid && invalidClosedPaths === 0 && invalidArcSegments === 0 && selfIntersections === 0 && hierarchyErrors === 0`.
- `strictTopologyValid`: `topologyValid && missingHoleLoops === 0 && extraHoleLoops === 0 && componentCountDelta === 0`.

---

## 7. Known Remaining Limitations (Not Modified in Phase 0.1)

1. `src/engine/shapesAndExport.ts:187-239` (`sampleLoopDensePoints`) still skips `elliptical_arc` interior points (deferred to Phase 1 / Phase 4 to avoid modifying core engine modules during Phase 0.1).
2. `rasterizeVectorResult` does not yet render `gap_filler`, `pure_outline`, `centerline`, or `stroke_edges` strokes, nor verify round-trip exported SVG equivalence (tracked as `test.todo` for Phase 1 `[M-06]`).
3. `countPolygonSelfIntersections` skips polygons with `> 400` vertices to keep benchmark execution bounded.
4. `bench/run.ts` and `bench/quality.ts` evaluate synthetic ground-truth SVGs; real-world paired `(raster, SVG)` datasets remain absent.
5. `evaluateRasterComparison` does not yet match anti-aliased edge coverage separately from solid color shift (use `meanCoreForegroundDeltaE2000` when separating core palette accuracy from AA edge blending).

---

## 8. Phase 0.2 Addendum — Shared Curve Sampling, SVG Round-Trip & True-Curve BBox Hierarchy

1. **Shared curve sampling (`src/engine/curveSampling.ts`):** Single W3C SVG 1.1 F.6.5/F.6.6 implementation reused by both `shapesAndExport.ts` (`sampleLoopDensePoints`, `generateDxf`) and `validationMetrics.ts` (`sampleEllipticalArc`, `sampleSegmentPoints`, `loopToPolygon`), eliminating `M-02` and duplicated ellipse math.
2. **SVG round-trip validation (`src/engine/svgRoundTrip.ts`):** Uses `sharp` (alpha-preserving by default) to compare `rasterizeVectorResult` against exported `result.svg` (and optional external `referenceRaster`). Explicitly flags `gap_filler`, `pure_outline`, `stroke_edges`, non-flat SVG tags (`filter`, `clipPath`, `mask`, gradients, `pattern`, `text`, `image`), and non-finite/invalid arcs rather than reporting false equivalence.
3. **True sampled-curve bbox hierarchy check:** `validateVectorTopology` now checks hole-inside-outer containment using `computePointsBbox(outerPoly)` and `computePointsBbox(holePoly)` (keeping the strict `0.5 px` tolerance) instead of stale anchor-only `loop.bbox`, eliminating the false-positive `hierarchy_errors:1` on 2-anchor symmetric cubic glyphs such as `'0'`.

