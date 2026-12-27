# PHASE_0_2_REPORT.md — Geometry & SVG Consistency Report

**Directive:** Naysoft Tracing Vectori — Phase 0.2 (Geometry & SVG Consistency)  
**Date Recorded:** 2026-12-27  
**Scope Boundary:** Production preprocessing, color quantization, contour extraction, Bézier fitting, ML architecture, and UI were **NOT** modified. Phase 0 and Phase 0.1 reports are preserved unchanged.

---

## 1. M-02 Resolution — Shared Elliptical Arc Sampling

- **Root defect:** `src/engine/shapesAndExport.ts:sampleLoopDensePoints` skipped interior points of `elliptical_arc` segments (emitting only `s.p0`), and `shapesAndExport.ts` duplicated W3C elliptical arc math separately from `src/engine/validationMetrics.ts`.
- **Solution:** Created **`src/engine/curveSampling.ts`** as a single shared source of truth implementing:
  - `sampleEllipticalArc` (W3C SVG 1.1 Appendix F.6.5 / F.6.6 endpoint-to-center parameterization with rotated ellipses, partial/full multi-segment arcs, `largeArc`/`sweep`, `λ > 1` scaling, coincident endpoints, zero-radius explicit lines, invalid non-finite flagging, and adaptive sagitta step sizing bounded by `maxDeviationPx = 0.15`).
  - `sampleCircularArc`, `sampleSegmentPoints`, `sampleSegmentPolyline`, `sampleLoopPolyline`, `reverseCurveSegment`, `segmentEndPoint`, and `computePointsBbox`.
- **Updated consumers:**
  - `src/engine/shapesAndExport.ts` now imports `curveSampling.ts`, **exports** `sampleLoopDensePoints` (fixing `elliptical_arc` interior sampling while preserving unique loop vertices, sweep reversal, connected arcs, and closed-loop geometry), and reuses `sampleSegmentPolyline` in `generateDxf`.
  - `src/engine/validationMetrics.ts` imports and re-exports `sampleEllipticalArc` / `sampleSegmentPoints` / `EllipticalArcSampleResult` from `curveSampling.ts` with zero duplicated ellipse math.

---

## 2. M-06 Resolution — Deterministic SVG Round-Trip Validation

- **Rasterizer inspected:** `sharp` (`^0.35.6`, already in `devDependencies`, used by `bench/run.ts` and `bench/quality.ts`).
- **New module:** **`src/engine/svgRoundTrip.ts`** providing:
  - `rasterizeSvgWithSharp(svg, width, height, { scale, background })` — deterministic `sharp` SVG rasterization preserving alpha transparency by default (flattening only when `background` is explicitly specified).
  - `inspectSvgSupport(svg, result?)` — explicitly inspects and reports:
    - Supported primitives counts (`path`, `circle`, `ellipse`, `rect`, `polygon`, `polyline`, `line`).
    - Geometry flags (`hasEvenOddFillRule`, `hasEllipticalArcs`, `hasRotatedTransforms`, `hasClosedPaths`).
    - Unsupported modes for `rasterizeVectorResult` (`gap_filler`, `pure_outline`, `stroke_edges`).
    - Non-flat SVG tags (`filter`, `clipPath`, `mask`, `linearGradient`, `radialGradient`, `pattern`, `text`, `image`).
    - Invalid non-finite/degenerate `circular_arc` or `elliptical_arc` segments.
  - `evaluateSvgRoundTrip(result, options)` — runs `VectorizeResult → result.svg → sharp rasterization → evaluateRasterComparison` and refuses to set `equivalent: true` whenever unsupported features, invalid segments, topology mismatches, or threshold failures exist.
- **Explicit limitation:** Software rasterization parity for `gap_filler`, `pure_outline`, `centerline`, and `stroke_edges` remains unimplemented (`M-06b`, tracked as `test.todo`) and is explicitly reported rather than silently skipped.

---

## 3. Task 3 — Typography Topology Failure Investigation (`Teks 30 px`)

**Symptom in Phase 0.1:** `"Jember sejak 2026"` (`600×400`, DejaVu Sans `30px`) detected `24/24` shapes and `23` holes, yet `Topo Valid` returned **`false`**.

**Root causes verified directly against the generated geometry:**
1. **Stale anchor-only `loop.bbox` caused a false-positive `hierarchy_errors:1` on glyph `'0'` (`id: 6`):**
   - `graphTopology.ts` reported `isValid: true` (`24` faces, `23` shared edges, `23` holes, `0` open edges, `0` orientation errors, `0` orphan faces).
   - Outer loop `edge 6` of `'0'` consists of 2 symmetric cubic Bézier segments whose **only 2 anchor points** (`simplifiedPoints`, 3 entries closed) sit at the top `(272.00, 177.78)` and bottom `(272.00, 200.38)`.
   - Its anchor-only `outerLoop.bbox` collapsed to a **`0.00008 px`-wide sliver** (`minX: 271.99985, maxX: 271.99994`), whereas its inner hole `edge 9` had anchors at `minX: 271.02, maxX: 272.99`.
   - True sampled curve bounding boxes prove clean containment:
     - Outer true bbox: `{ minX: 264.48, minY: 177.78, maxX: 279.99, maxY: 200.38 }` (width `15.51 px`).
     - Hole true bbox: `{ minX: 267.44, minY: 180.08, maxX: 276.99, maxY: 197.98 }` (width `9.55 px`).
     - **100% of sampled hole vertices lie strictly inside the outer sampled polygon**, with `0` self-intersections.
   - **Fix (without weakening tolerance):** `validateVectorTopology` in `src/engine/validationMetrics.ts` now computes `computePointsBbox(outerPoly)` and `computePointsBbox(holePoly)` from the actual sampled curves while keeping the strict `0.5 px` containment tolerance (and still rejecting genuinely escaping holes, verified by a negative test). The upstream anchor-only `loop.bbox` generation in `planarGraph.ts` was **not** modified and is logged in `KNOWN_LIMITATIONS.md` (`A-11`).
2. **1× software rasterizer point-sampling produced 1 transient 1-px hole (`extra_holes:1`):**
   - At `1×`, un-antialiased scanline center sampling in `rasterizeVectorResult` created a single 1-px enclosed pocket at `(249, 197)` inside glyph `'2'` (`id: 5`, `holes: 0`).
   - `sharp` SVG rasterization at **both** `1×` and `4×` matches reference topology exactly: `16` components (`delta = 0`), `7` holes (`missing = 0, extra = 0`).

**Result:** `bench/run.ts` now reports `Teks 30 px` `Topo Valid = true` with zero change to tracing algorithms and zero weakening of validation rules.

---

## 4. Task 4 — High Fidelity JPEG Regression Investigation (`logo jpeg70`)

Investigation only — **no quantization or preprocessing code was modified.**

| Metric / Property | `default` | `high_fidelity` | Observation |
|---|---:|---:|---|
| `palette_tolerance` | `24` | `22` | Just 2 units lower |
| `corner_threshold_deg` / `curve_error_tolerance` | `42°` / `0.45` | `36°` / `0.30` | Finer curve fit |
| `path_optimization` / `gap_filler.stroke_width` | `balanced` / `1.25 px` | `minimal` / `1.0 px` | Minimal rounding |
| `restoration_mode` / `min_area_px` | `off` / `0.125` | `off` / `0.125` | No JPEG suppression |
| Total palette colors (clean ref = `5`) | `12` | **`15`** | +3 artifact clusters |
| Near-white JPEG artifact colors | `#F3F9F9` (`0.52%`) | **`#FBFBF2` (`0.68%`), `#F2FBFC` (`0.32%`)** | Off-white chroma ringing split off `#FFFFFF` |
| Non-pure-white near-white shapes (`area 1×`) | `565` (`1,246 px`) | **`701` (`2,401 px`)** | Nearly **2×** artifact area |
| Total output shapes (`< 10 px²`) | `1,442` (`1,181`) | **`1,740` (`1,369`)** | Severe fragmentation |
| Connected components (ref = `53`) | `190` | **`290`** | +100 spurious regions |
| Cubic curve segments / SVG size | `3,856` / `872.8 KB` | **`5,646` / `1,277.5 KB`** | +46% SVG bloat |
| `TP` / `FN` (4× px) | `647,625` / `5,062` | `647,989` / `4,698` | Slightly **better** recall |
| **`FP` (4× px)** | `19,445` | **`40,211`** | **2.07× worse** false positives |
| Faint off-white `FP` (`distFromWhite <= 20`) | `15,071` (**77.5%**) | **`36,493` (90.8%)** | Dominant cause |
| Legacy asymmetric mismatch (`diff > 64`) | `2.63%` | `2.40%` | Blind to `dist = 13` halos |
| Symmetric `IoU` / `P` / `R` (`whiteThreshold = 5`) | `0.9635` / `0.9709` / `0.9922` | `0.9352` / `0.9416` / `0.9928` | Precision collapse |
| `bF1` / `Chamfer` (`whiteThreshold = 5`) | `0.9267` / `0.8047 px` | `0.8872` / `1.5273 px` | Boundary FP explosion |
| *Sensitivity check (`whiteThreshold = 20`)* | `0.9850` / `bF1 0.9683` / `0.2705 px` / `FP 4,991` | **`0.9866` / `bF1 0.9697` / `0.2714 px` / `FP 4,309`** | Proves geometry itself is slightly **better** |

**Evidence-backed conclusion:** The `logo jpeg70` regression in `high_fidelity` is caused **primarily by excessive palette fragmentation of near-white JPEG chroma/ringing artifacts** (`#FBFBF2`, `#F2FBFC`, distance `13` from `#FFFFFF`) at `palette_tolerance = 22` with `restoration_mode = 'off'` and `min_area_px = 0.125`. Those two ghost colors generate `701` tiny regions totaling `2,401 px` (1×) and account for **`90.8%` (`36,493 / 40,211 px`)** of all false-positive pixels at 4×. The legacy metric missed them completely because its `max(|ΔR|,|ΔG|,|ΔB|) > 64` threshold ignored deviations of `13`. Secondary effect: contour complexity rises to `1,740` shapes and `5,646` cubics (`1,277.5 KB` SVG).

---

## 5. Verification Results (Exact Executed Outputs)

| Command / Check | Result | Notes |
|---|---|---|
| `npm run lint` (`tsc --noEmit`) | **PASS** | 0 errors |
| `npm run build` (`vite build`) | **PASS** | Compiled cleanly |
| `npx tsx --test "src/**/*.test.ts"` | **108 total \| 107 pass \| 0 fail \| 1 todo** (`13,398 ms`) | All 90 baseline + 12 Phase 0.1 + 5 Phase 0.2 tests pass |
| `npx tsx bench/run.ts` | **PASS (exit 0)** | `Teks 30 px` `Topo Valid`: `false → true`; all other numbers unchanged |
| `npx tsx bench/quality.ts` | **PASS (exit 0, 24 runs)** | Averages unchanged: `legacy=6.06% \| IoU=0.956 \| P=0.970 \| R=0.984 \| bF1=0.924 \| Chamfer=0.53px \| fgAcc=94.83% \| meanFgDE=1.86` |
| `python3 -m pytest ml/tests/` | **NOT RUN** | `pytest` and `torch` remain absent in this container |

### `bench/run.ts` Comparison (Phase 0.1 → Phase 0.2)
- `Lingkaran + bintang`: unchanged (`IoU=0.9998, bF1=1.0000, Chamfer=0.03px, fgAcc=99.73%, dE=0.04, topo=true`)
- `Bingkai rounded rect`: unchanged (`IoU=0.9993, bF1=1.0000, Chamfer=0.01px, fgAcc=97.17%, dE=0.19, topo=true`)
- `Teks 30 px`: `IoU=0.9112, bF1=0.9888, Chamfer=0.21px, fgAcc=85.92%, dE=3.86`, **`topo: false → true`** (fixed false-positive anchor-only bbox check on `'0'`)
- `Garis miring 0.6 / 1 / 2 px`: unchanged (`IoU=0.9625, bF1=0.9999, Chamfer=0.04px, fgAcc=70.20%, dE=3.53, topo=true`)

---

## 6. Files Added / Modified in Phase 0.2

- **Created:** `src/engine/curveSampling.ts`, `src/engine/svgRoundTrip.ts`, `src/engine/svgRoundTrip.test.ts`, `docs/accuracy/PHASE_0_2_REPORT.md`
- **Modified:** `src/engine/shapesAndExport.ts`, `src/engine/validationMetrics.ts`, `src/engine/validationMetrics.test.ts`, `docs/accuracy/METRICS_SPECIFICATION.md`, `docs/accuracy/KNOWN_LIMITATIONS.md`
- **Preserved unchanged:** `docs/accuracy/ENGINE_AUDIT.md`, `docs/accuracy/BASELINE_REPORT.md`, `docs/accuracy/IMPLEMENTATION_PLAN.md`, and all production tracing modules (`preprocess.ts`, `quantize.ts`, `flatCleanup.ts`, `planarGraph.ts`, `graphTopology.ts`, `presets.ts`, `ml/**`, UI components).

---

## 7. Phase 0.2 Completion Status

**COMPLETE.** All Phase 0.2 objectives are satisfied with zero unauthorized production algorithm changes. Stopping here pending explicit approval before beginning Phase 1.
