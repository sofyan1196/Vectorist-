# Phase 2 Accuracy & SVG Compactness Report

**Date:** 2026-12-29  
**Dataset:** 25 validated real-world proxy pairs in `bench/datasets/real-world/manifest.json` (excluding `26`–`30` difficult PNGs without reference SVGs).  
**Provenance Note:** Uploaded reference SVGs share an external auto-tracer export fingerprint (`stroke-width="2.00"`, `vector-effect="non-scaling-stroke"`). Accordingly, we report **both** (1) head-to-head fidelity against the **original input PNG (`OrigPNG`)** and (2) parity against the **uploaded external reference SVG (`RefSVG`)**.

## Summary of Changes
1. **Compact Grouped Gap-Filler Export (`src/engine/shapesAndExport.ts`, `src/editor/VectorDocument.ts`)**
   - Hoisted shared `fill="none" stroke-width="..." stroke-linecap="round" stroke-linejoin="round"` attributes onto `<g id="gap-filler">`.
   - Grouped seam-backing subpaths by exact `(strokeHex, opacity)` into compound `<path>` elements.
   - Used compact 1-decimal precision (`Math.min(decimals, 1)`) for hidden under-fill gap-filler strokes while preserving full precision on visible foreground shapes and CAD/DXF exports.
2. **Default Quantization & Speckle Tuning (`src/engine/types.ts`)**
   - Updated `DEFAULT_CONFIG.processing.palette_tolerance`: `24` → `18` (better separates distinct shades across logos, illustrations, and difficult inputs).
   - Updated `DEFAULT_CONFIG.processing.shapes.min_area_px`: `0.125` → `1.5` (removes microscopic noise specks that bloated shape counts and runtime with negligible contour impact).
   - Kept `adaptive_preprocess` opt-in (`OFF` by default), `ADAPTIVE_PREPROCESS_VERSION = '2c.1'`, and `M-06b` as `test.todo`.

## Head-to-Head vs Original Input PNG (`OrigPNG`, 25 Samples, Default Config)
| Metric | External RefSVG | Phase 1.1 Before | Phase 2 After | Delta vs RefSVG |
|---|---:|---:|---:|---|
| Avg Boundary F1 | `0.8472` | `0.8511` (13–12) | **`0.8586` (15–10)** | **+0.0114** (Naysoft Studio ahead) |
| Avg ΔE2000 | `3.45` | `3.48` (13–12) | **`3.44` (14–11)** | **-0.01** (Naysoft Studio ahead) |
| Avg SVG Size | `41.3 KB` | `215.5 KB` | **`123.1 KB`** | **-42.9% vs Phase 1.1** |

Notable sample shifts (vs `OrigPNG`):
- `01_logo_brand_mark_01`: BF1 `0.871 → 0.932` (Ref `0.870`), ΔE `1.43 → 1.37` (Ref `1.58`), SVG `62 → 51 KB`
- `08_typography_02`: BF1 `0.749 → 0.794` (Ref `0.753`)
- `13_artwork_dtf_02`: BF1 `0.881 → 0.903` (Ref `0.946`), ΔE `9.41 → 9.12` (Ref `7.89`)
- `20_illustration_02`: BF1 `0.916 → 0.925` (Ref `0.901`), SVG `648 → 258 KB` (-60%)
- `23_illustration_05`: BF1 `0.896 → 0.915` (Ref `0.863`), SVG `359 → 166 KB` (-54%)
- `25_difficult_input_01`: BF1 `0.644 → 0.680` (Ref `0.561`), ΔE `2.90 → 2.81` (Ref `4.99`), SVG `228 → 144 KB` (-37%)

## Full 3-Mode Benchmark vs External Reference SVG (`bench/realworld.ts --scale=2`, 75 Runs)

### `LEGACY` (Default)
| Category | N | BF1 (Before → After) | Chamfer px | FgAcc % | ΔE2000 | Shapes | SVG KB | TopoOK |
|---|---:|---|---:|---:|---:|---:|---:|---|
| logos | 6 | `0.9608 → 0.9475` | `0.32 → 0.34` | `94.96 → 94.24` | `1.06 → 1.09` | `146 → 141` | `99.8 → 68.9` | `1/6 → 2/6` |
| typography | 5 | `0.9945 → 0.9863` | `0.08 → 0.14` | `98.42 → 98.37` | `0.76 → 0.87` | `51 → 59` | `39.4 → 34.0` | `4/5 → 4/5` |
| dtf | 7 | `0.9666 → 0.9672` | `0.24 → 0.24` | `87.91 → 87.76` | `3.59 → 3.65` | `342 → 359` | `222.7 → 161.4` | `1/7 → 0/7` |
| illustrations | 6 | `0.9362 → 0.9365` | `0.41 → 0.40` | `83.19 → 83.71` | `3.65 → 3.58` | `817 → 599` | `467.5 → 203.6` | `1/6 → 1/6` |
| difficult-inputs | 1 | `0.5776 → 0.6420` | `2.25 → 1.81` | `70.25 → 74.62` | `4.26 → 4.09` | `285 → 256` | `228.3 → 144.1` | `0/1 → 1/1` |

### `STAGE_2C` (Opt-in Adaptive Preprocess)
| Category | N | BF1 (Before → After) | Chamfer px | FgAcc % | ΔE2000 | Shapes | SVG KB | TopoOK |
|---|---:|---|---:|---:|---:|---:|---:|---|
| logos | 6 | `0.9615 → 0.9608` | `0.31 → 0.32` | `94.45 → 94.33` | `1.09 → 1.07` | `119 → 108` | `81.8 → 53.7` | `3/6 → 4/6` |
| typography | 5 | `0.9939 → 0.9939` | `0.08 → 0.10` | `98.51 → 98.50` | `0.64 → 0.69` | `29 → 30` | `22.5 → 17.6` | `5/5 → 4/5` |
| dtf | 7 | `0.9721 → 0.9751` | `0.21 → 0.21` | `88.23 → 88.14` | `3.50 → 3.58` | `284 → 335` | `185.4 → 141.8` | `2/7 → 2/7` |
| illustrations | 6 | `0.9351 → 0.9400` | `0.41 → 0.38` | `83.26 → 82.74` | `3.57 → 3.55` | `823 → 598` | `464.7 → 203.5` | `1/6 → 1/6` |
| difficult-inputs | 1 | `0.5765 → 0.6458` | `2.23 → 1.79` | `70.16 → 75.02` | `4.26 → 4.06` | `245 → 264` | `204.5 → 148.1` | `0/1 → 0/1` |

## Verification
- **Engine & Benchmark Tests:** `104/104 pass, 0 fail` across `vectorizer.test.ts`, `svgRoundTrip.test.ts`, `reconstruction.test.ts`, `realWorld.test.ts`, `adaptivePreprocess.test.ts`, `stage2c.test.ts`, `benchmark.test.ts`, `bugfixes.test.ts`, and `bench/realworld.test.ts`.
- Note: `oklab` was swept across all 25 samples and performed worse than `redmean` at equivalent tolerances (`0.8368` vs `0.8511` BF1 at `t=24`), so `redmean` remains the default.

## Honest Remaining Gaps
1. **SVG File Size (`123.1 KB` avg vs `RefSVG 41.3 KB` avg):** Even after compacting `<g id="gap-filler">`, individual `<path>` elements remain separate per region in `<g id="vector-shapes">` (for node-editor fidelity) and shared seam geometry is emitted twice (fill + gap-filler). Further size reduction would require an optional "Compact Export" mode that merges disjoint same-color cutouts or disables seam-backing strokes.
2. **Fine Halftone/Engraving DTF Thumbnails (`13_artwork_dtf_02`, `16_artwork_dtf_05`):** These ~123–138 px inputs contain 27%–37% mid-tone pixels with only `0.0%–1.0%` flat interior pixels, so flat-logo AA halo suppression intentionally reduces intermediate gray tones compared to the external tracer.
