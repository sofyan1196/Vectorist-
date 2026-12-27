# BASELINE_REPORT.md — Phase 0 Reproducible Accuracy Baseline

**Directive:** Master Engineering Directive — Phase 0 (Accuracy Baseline Only)  
**Date Recorded:** 2026-12-27  
**Environment:** Node.js `v22.24.0`, Python `3.11.2`, no `.git` repository, `torch` **NOT installed**, `pytest` **NOT installed**.  
**Rule:** Every number below was executed directly during Phase 0. Unrun items are marked `NOT RUN`.

---

## 1. Test Suite Execution Summary

| Suite / Command | Result | Duration | Notes |
|---|---|---:|---|
| `npx tsx --test "src/**/*.test.ts"` | **90 / 90 PASS** (`0 fail, 0 skipped, 0 todo`) | `17,459 ms` | Pre-Phase-0 baseline before adding `src/engine/validationMetrics.test.ts` |
| `npx tsx bench/run.ts` | **PASS (executed)** | `~16 s` | 4 synthetic scenes + `uji-warna-teks_598a64eb.png` + white/cream separation |
| `npx tsx bench/quality.ts` | **PASS (executed)** | `~33 s` | 3 scenes × 4 degradations × 2 presets (24 runs) |
| `python3 -m pytest ml/tests/` | **NOT RUN** | — | `pytest` and `torch` are not installed in this container |
| ML Inference (`/api/ml/segment`) | **NOT RUN** | — | No trained checkpoint (`ml/checkpoints/latest.json` absent) |

---

## 2. `npx tsx bench/run.ts` Output (Exact)

```text
=== Vectorist Benchmark (preset default, render 4x) ===
| Kasus uji | Bentuk (hasil/target) | Warna | SVG (KB) | Piksel meleset |
|---|---|---|---|---|
| Lingkaran + bintang | 3 / 3 | 3 | 1.3 | 0.00% |
| Bingkai rounded rect | 3 / 3 | 2 | 1.7 | 0.01% |
| Teks 30 px | 24 / 24 | 2 | 20.5 | 11.80% |
| Garis miring 0.6 / 1 / 2 px | 4 / 4 | 2 | 3.0 | 1.82% |

=== uji-warna-teks_598a64eb.png (high_fidelity) ===
tolerance=22 | warna=7 | bentuk=96 | svg=80.0 KB

=== Putih #FFFFFF bersebelahan Krem #F5F0E1 ===
default (tol=24): warna=2 (#FFFFFFFF, #F5F0E1FF)
high_fidelity (tol=22): warna=2 (#FFFFFFFF, #F5F0E1FF)
```

> **Metric Warning:** `bench/run.ts:86-107` uses an **asymmetric** ink-only denominator (`inkPx` counted on reference only) and max RGB channel difference `> 64`. Treat `Piksel meleset` as a legacy regression signal only, not a symmetric accuracy score.

---

## 3. `npx tsx bench/quality.ts` Output (Exact)

| Scene | Degradation | Preset | Mismatch % (legacy) | Colors | SVG Size | Time |
|---|---|---|---:|---:|---:|---:|
| `logo` | `bersih` | `default` | 1.59% | 5 | 74.7 KB | 2481 ms |
| `logo` | `bersih` | `high_fidelity` | 1.24% | 5 | 96.5 KB | 2115 ms |
| `logo` | `jpeg70` | `default` | **2.63%** | **12** | **872.8 KB** | 5518 ms |
| `logo` | `jpeg70` | `high_fidelity` | **2.40%** | **15** | **1277.5 KB** | 2432 ms |
| `logo` | `kecil` | `default` | 6.77% | 6 | 154.3 KB | 566 ms |
| `logo` | `kecil` | `high_fidelity` | 7.04% | 6 | 178.3 KB | 524 ms |
| `logo` | `buram` | `default` | 6.15% | 6 | 80.8 KB | 925 ms |
| `logo` | `buram` | `high_fidelity` | 4.72% | 6 | 117.7 KB | 429 ms |
| `huruf` | `bersih` | `default` | 7.18% | 3 | 116.6 KB | 407 ms |
| `huruf` | `bersih` | `high_fidelity` | 5.89% | 3 | 146.5 KB | 448 ms |
| `huruf` | `jpeg70` | `default` | **10.54%** | **6** | **777.0 KB** | 1602 ms |
| `huruf` | `jpeg70` | `high_fidelity` | **9.56%** | **6** | **876.9 KB** | 1654 ms |
| `huruf` | `kecil` | `default` | **20.38%** | 4 | 118.8 KB | 198 ms |
| `huruf` | `kecil` | `high_fidelity` | **18.89%** | 4 | 154.8 KB | 166 ms |
| `huruf` | `buram` | `default` | **18.68%** | 3 | 172.8 KB | 493 ms |
| `huruf` | `buram` | `high_fidelity` | **17.98%** | 3 | 221.3 KB | 491 ms |
| `kurva` | `bersih` | `default` | 0.37% | 4 | 5.2 KB | 272 ms |
| `kurva` | `bersih` | `high_fidelity` | 0.25% | 4 | 7.2 KB | 314 ms |
| `kurva` | `jpeg70` | `default` | 0.49% | **10** | **313.3 KB** | 755 ms |
| `kurva` | `jpeg70` | `high_fidelity` | 0.32% | **11** | **495.6 KB** | 960 ms |
| `kurva` | `kecil` | `default` | 0.75% | 5 | 10.5 KB | 92 ms |
| `kurva` | `kecil` | `high_fidelity` | 0.69% | 6 | 94.4 KB | 152 ms |
| `kurva` | `buram` | `default` | 0.50% | 4 | 10.5 KB | 276 ms |
| `kurva` | `buram` | `high_fidelity` | 0.47% | 4 | 26.7 KB | 362 ms |

**Average legacy mismatch (`RATA-RATA meleset`):** **`6.06%`**

---

## 4. `src/engine/benchmark.test.ts` — 10-Category Suite (Exact)

| Category | Resolution | Colors | Shapes | Curves | SVG Raw → Opt | Savings | Time |
|---|---|---:|---:|---:|---|---:|---:|
| `logo_sederhana` | 160×160 | 2 | 3 | 4 | `0.86KB → 0.70KB` | -18.7% | 262.6 ms |
| `logo_kompleks` | 240×200 | 6 | 7 | 13 | `3.01KB → 2.63KB` | -12.6% | 443.5 ms |
| `kartun` | 180×180 | 4 | 8 | 12 | `2.61KB → 2.23KB` | -14.6% | 293.9 ms |
| `ilustrasi` | 220×160 | 7 | 9 | 19 | `4.80KB → 4.31KB` | -10.2% | 262.3 ms |
| `line_art` | 160×160 | 2 | 5 | 4 | `1.16KB → 0.96KB` | -17.0% | 73.1 ms |
| `banyak_warna` | 160×160 | 16 | 16 | 0 | `4.65KB → 3.87KB` | -16.8% | 205.8 ms |
| `foto_gradasi` | 160×120 | 12 | 42 | 201 | `34.26KB → 31.80KB` | -7.2% | 445.6 ms |
| `transparan_alfa` | 160×160 | 3 | 3 | 17 | `1.92KB → 1.74KB` | -9.5% | 106.0 ms |
| `resolusi_rendah` | 120×120 | 2 | 2 | 24 | `3.28KB → 2.96KB` | -9.6% | 254.7 ms |
| `resolusi_tinggi` | 1280×720 | 5 | 5 | 6 | `2.03KB → 1.77KB` | -12.8% | 990.6 ms |

---

## 5. `src/engine/reconstruction.test.ts` & `realWorld.test.ts` (Exact)

| Category | IoU | Boundary F1 | dRGB | Shared Edges | Holes | Anchors | Valid | Time |
|---|---:|---:|---:|---:|---:|---:|---|---:|
| `compass_rose` | 0.977 | 0.998 | 2.05 | 3 | 3 | 16 | true | 356 ms |
| `circular_logo` | 0.985 | 1.000 | 0.88 | 3 | 3 | 10 | true | 206 ms |
| `complex_mascot` | 0.984 | 1.000 | 1.24 | 6 | 6 | 27 | true | 299 ms |
| `bw_illustration` | 0.996 | 1.000 | 0.32 | 3 | 3 | 14 | true | 61 ms |
| `multicolor_tshirt` | 0.997 | 1.000 | 0.29 | 10 | 2 | 26 | true | 263 ms |
| `small_typography` | 1.000 | 1.000 | 0.00 | 4 | 4 | 28 | true | 39 ms |
| `transparent_png` | 0.971 | 1.000 | 0.49 | 1 | 0 | 3 | true | 52 ms |
| `low_res_logo` | 0.988 | 1.000 | 0.72 | 2 | 2 | 10 | true | 307 ms |
| `wa_noisy_badge` (`realWorld.test.ts`) | 1.000 | 1.000 | 0.59 | — | — | — | true | 413 ms |

> **Important:** The `dRGB` and `IoU` values above are produced by `src/engine/validationMetrics.ts`, which suffers from the defects quantified below. Do **not** compare these `IoU=1.000` / `dRGB=0.00` scores directly against real-world typography (`11.80%–20.38%` mismatch in `bench/run.ts` and `bench/quality.ts`).

---

## 6. Direct Reproduction of Metric Defects (Inline Probe)

| Probe Case | Observed `evaluateReconstructionAccuracy` Output | Expected / Defect Proof |
|---|---|---|
| Exact ellipse built from 2 `elliptical_arc` segments (`120×80`, `rx=40, ry=25`) | `iou: 0`, `boundaryF1: 0`, `meanColorError: 28.46`, `colorMatchPct: 67.17%` | **Severe defect:** linear-chord fallback collapses the ellipse to zero area (`IoU=0`), yet background dilution still reports `67.17%` color match. |
| Same 10×10 red square recolored to blue on `20×20` canvas (`iou: 0`) | `meanColorError: 39.58`, `colorMatchPct: 75%` | Background accounts for 75% of `totalPx`, masking 100% foreground color error. |
| Same 10×10 red square recolored to blue on `100×100` canvas (`iou: 0`) | `meanColorError: 1.58`, `colorMatchPct: 99%` | Identical artwork defect looks **99% accurate** on a larger transparent canvas. |
| Clean `80×80` square (`60×60`) with `24×24` hole | `iou: 1`, `boundaryF1: 1`, `meanColorError: 0`, `colorMatchPct: 100%`, `holeLoops: 1`, `topologyValid: true` | Baseline sanity check for non-arc rectilinear geometry passes. |

---

## 7. Missing Ground-Truth Datasets & Reference SVGs

The workspace contains 47 files in `public/assets/aistudio/` (mostly Chrome screenshots, attachment pastes, and single PNGs like `O780035_...png` and `uji-warna-teks_598a64eb.png`), **none** of which form a paired `(raster, ground-truth SVG)` benchmark dataset. Specifically missing:
1. Paired real-world **logos & brand marks** (clean PNG + degraded JPEG + reference SVG).
2. Paired **typography & lettering** (small 12–30 px, script, serif, Indonesian/Latin glyphs, curved text on arcs).
3. Paired **DTF printing artwork** (transparent PNGs with anti-aliased edges, distress/halftone textures, multi-color spot palettes).
4. Paired **mascots & outlined illustrations** (closed outlines, varying stroke widths, overlapping shapes with holes).
5. Paired **complex topological shapes** (nested islands inside holes, thin 0.5–1.5 px bridges, concentric rings).
6. Paired **low-resolution & compressed rasters** (JPEG Q30/Q50/Q70, WebP lossy, WhatsApp-style rescaling, screenshots).
7. **SVG round-trip consistency fixtures** comparing rasterized exported SVG (via `sharp`/`resvg`) against `rasterizeVectorResult`.

---

## 8. Phase 0.1 Addendum — Corrected Metrics Output (Do Not Equate with Legacy Metrics)

> Original Phase 0 sections (1–7 above) remain unchanged. The values below were produced after correcting `validationMetrics.ts` (W3C elliptical arc sampling, CIEDE2000 foreground-only color accuracy, symmetric IoU/P/R, Felzenszwalb-Huttenlocher EDT boundary metrics, and topology validation). **Production vectorization algorithms were NOT modified.**

### 8.1 `npx tsx bench/run.ts` (render 4×, `non_white` fg, `bTol=1.5px@4x`, `dE2000<=5.0`)

| Kasus uji | Bentuk | Warna | SVG (KB) | Legacy Mismatch* | Pixel IoU | Fg Prec | Fg Rec | bF1 | Chamfer (px) | Fg Color Acc | Mean Fg dE2000 | Topo Valid |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Lingkaran + bintang | 3 / 3 | 3 | 1.3 | 0.00% | 0.9998 | 1.0000 | 0.9999 | 1.0000 | 0.03 | 99.73% | 0.04 | true |
| Bingkai rounded rect | 3 / 3 | 2 | 1.7 | 0.01% | 0.9993 | 0.9994 | 0.9999 | 1.0000 | 0.01 | 97.17% | 0.19 | true |
| Teks 30 px | 24 / 24 | 2 | 20.5 | 11.80% | 0.9112 | 0.9464 | 0.9608 | 0.9888 | 0.21 | 85.92% | 3.86 | **false** |
| Garis miring 0.6 / 1 / 2 px | 4 / 4 | 2 | 3.0 | 1.82% | 0.9625 | 0.9747 | 0.9871 | 0.9999 | 0.04 | **70.20%** | **3.53** | true |

### 8.2 `npx tsx bench/quality.ts` Averages (24 runs: 3 scenes × 4 degradations × 2 presets)

- `RATA-RATA`: `legacy=6.06%` | `IoU=0.956` | `P=0.970` | `R=0.984` | `bF1=0.924` | `Chamfer=0.53px` | `fgAcc=94.83%` | `meanFgDE=1.86`
- Notable finding exposed by symmetric metrics: on `logo jpeg70`, `high_fidelity` scored **worse** than `default` (`IoU=0.935, bF1=0.887, Chamfer=1.53px` vs `IoU=0.964, bF1=0.927, Chamfer=0.80px`) even though legacy mismatch looked slightly better (`2.40%` vs `2.63%`).
- Worst scene remains `huruf kecil default` (`legacy=20.38%`, `IoU=0.850`, `P=0.908`, `R=0.930`, `bF1=0.812`, `Chamfer=0.86px`, `fgAcc=89.5%`, `meanFgDE=5.88`, `topo=DIFF`).
- Key improvement on metric reliability: `uji` probe for exact mathematical `elliptical_arc` ellipse moved from **`IoU=0, bF1=0`** (Phase 0 linear-chord bug) to **`IoU >= 0.99, bF1 >= 0.99, fgAcc=100%, meanFgDE=0.00`**.

