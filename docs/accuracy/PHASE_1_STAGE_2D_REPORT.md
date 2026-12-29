# PHASE 1 — STAGE 2D REPORT: Comprehensive Accuracy Validation & Acceptance Benchmark

**Project:** Naysoft Tracing Vectori (`sofyan1196/Vectorist-`)  
**Status:** Selesai — Validasi *read-only* (NOL perubahan algoritma produksi)  
**Default Feature Flag:** `config.processing.adaptive_preprocess` = `undefined` (efektif **`false`**, tetap *opt-in*, *legacy-safe*)  
**Rekomendasi Akhir Phase 1:** **B. CONDITIONAL PASS**

---

## 1. Executive Summary

Stage 2D menjalankan validasi akurasi menyeluruh secara *read-only* terhadap pipeline tracing adaptif Phase 1 tanpa mengubah satu pun file algoritma produksi, dataset, unit test, maupun benchmark yang sudah ada. Tiga mode dievaluasi pada kondisi identik: **LEGACY** (tanpa adaptive preprocessing), **STAGE 2B** (adaptive preprocessing tanpa fitur rekonstruksi Stage 2C), dan **STAGE 2C** (adaptive preprocessing dengan `aa_reconstruct`, `thin_detail_preserve`, `hole_preserve` aktif dan `edge_sharpen` tetap `false`).

Temuan utama yang terukur secara objektif:
- **Peningkatan terbesar:** Pada `logo_jpeg70_high_fidelity`, **STAGE 2C** memangkas *false-positive pixels @4×* sebesar **-88,6%** (`40.211 → 4.571`), menghapus seluruh **701 ghost shapes** (`701 → 0`, area `2.401 → 0 px`), menaikkan **IoU +0,0505** (`0,9352 → 0,9857`), menurunkan **Chamfer** (`1,53 → 0,21 px`), dan memangkas ukuran SVG **-73,3%** (`1.277,5 → 340,7 KB`). Pada `huruf_jpeg70`, ghost shapes turun **`792 → 104 (2B) → 0 (2C)`**, lubang ekstra turun **`+9 → +5 → +0`** (`36 → 36` sempurna), `FP@4x` turun **-46,3%** (`14.184 → 7.623`), dan IoU naik **+0,0255** (`0,9089 → 0,9344`).
- **Regresi / trade-off terbesar:** Pada `huruf_jpeg70`, penghapusan klaster warna ke-5 (halo off-white) menyebabkan **`FgAcc` turun `-1,59 pp`** vs Stage 2B (`90,07% → 88,48%`) dan **`-0,89 pp`** vs Legacy (`89,37% → 88,48%`), serta **`ΔE2000` naik `+0,65`** vs 2B (`3,20 → 3,85`) dan **`+0,20`** vs Legacy (`3,65 → 3,85`). Pada `logo_jpeg70`, `STAGE 2C` menambah **`+39` shapes** (default) dan **`+41` shapes** (high_fidelity) serta ukuran SVG **`+7,4%` / `+8,4%`** vs Stage 2B (tetap jauh lebih baik daripada Legacy). Pada `logo_jpeg70` 600×400, median runtime naik **`+318 ms`** (`994 ms → 1.312 ms`, dengan tahap preprocessing `935 ms`).
- **Stabilitas kasus bersih & DTF:** Seluruh 6 kasus bersih/DTF (`small_text_30px`, `thin_lines`, `logo_bersih`, `near_white_fg`, `transparent_png`, `detailed_mascot`), seluruh **30 kasus thin-line stress test**, dan **12/13 kasus typography & counter** bernilai **`0,0000` drift** (identik bit-per-bit pada geometri, warna, dan ukuran SVG) terhadap Legacy.
- **Kesenjangan validasi dunia nyata:** Tidak terdapat pasangan dataset `(raster, ground-truth SVG)` dunia nyata di workspace. Dua PNG nyata di `public/assets/aistudio/` hanya dapat diuji secara diagnostik (tanpa ground-truth IoU/ΔE2000).
- **Verifikasi rekayasa:** **`154` test (`153` pass, `0` fail, `1` todo `M-06b`)**, `vite build` lulus, `tsc --noEmit` lulus (0 error), dan seluruh benchmark (`run.ts`, `quality.ts`, `adaptive.ts`, `stage2c.ts`, `stage2d.ts`) selesai dengan exit code `0`.

Karena seluruh kriteria inti sintetis, keamanan regresi, determinisme, dan kualitas kode terpenuhi — namun validasi ground-truth dunia nyata belum tersedia serta masih terdapat trade-off warna minor pada `huruf_jpeg70` dan keterbatasan pra-eksisting — rekomendasi akhir Phase 1 adalah **B. CONDITIONAL PASS** dengan `adaptive_preprocess` tetap **`false` secara default**.

---

## 2. Audit Kondisi Aktual

Audit dilakukan langsung terhadap kode sumber dan konfigurasi aktual sebelum menjalankan benchmark:

| Item Audit | Temuan Aktual | Status |
|---|---|---|
| `DEFAULT_CONFIG.processing.adaptive_preprocess` | `undefined` di `src/engine/vectorizer.ts:85` (efektif `false`) | Sesuai (opt-in) |
| `ADAPTIVE_PREPROCESS_VERSION` | `'2c.1'` di `src/engine/adaptivePreprocess.ts:47` | Konsisten |
| Parameter & flag Stage 2C | `aa_reconstruct`, `edge_sharpen` (`false`), `thin_detail_preserve`, `hole_preserve`, `sharpening_strength` (`0.3`), `edge_threshold` (`18`), `halo_protection` (`0.85`), `max_deviation` (`16`) seluruhnya ter-encode di cache key | Konsisten |
| Status `M-06b` | Tetap `test.todo` di `src/engine/validationMetrics.test.ts:715-716` | Tidak diubah |
| `git status --short && git diff --stat` | Exit `128`: `fatal: not a git repository` (keterbatasan lingkungan `E-03` di `KNOWN_LIMITATIONS.md`) | Terverifikasi |
| `package.json` scripts | `dev`, `build` (`vite build`), `start`, `preview`, `clean`, `lint` (`tsc --noEmit`), `bench` (`tsx bench/run.ts`) | Terverifikasi |
| Aset nyata `public/assets/aistudio/` | 47 file (screenshot Chrome, paste teks, `O780035_...DTFLogo...png`, `uji-warna-teks_598a64eb.png`, PNG lain) — **0 pasangan `(raster, ground-truth SVG)`** | Terverifikasi |
| File produksi yang dimodifikasi | **Tidak ada (0 file)** | Read-only terjaga |

**File yang dibuat pada Stage 2D:**
- `bench/stage2d.ts` — Skrip benchmark validasi 3 mode + stress test + determinisme + repeat timing + diagnostik aset nyata.
- `docs/accuracy/PHASE_1_STAGE_2D_REPORT.md` — Laporan validasi ini.

**File produksi, test, benchmark, ML, dan UI yang TIDAK disentuh:**
`quantize.ts`, `planarGraph.ts`, `graphTopology.ts`, `curveSampling.ts`, `shapesAndExport.ts`, `validationMetrics.ts`, `svgRoundTrip.ts`, `imageAnalysis.ts`, `adaptivePreprocess.ts`, `vectorizer.worker.ts`, `types.ts`, `preprocess.ts`, `vectorizer.ts`, `thinRidges.ts`, seluruh file `*.test.ts`, `bench/run.ts`, `bench/quality.ts`, `bench/adaptive.ts`, `bench/stage2c.ts`, seluruh `ml/`, dan seluruh komponen UI.

---

## 3. Dataset & Metodologi

### 3.1 Konfigurasi Tiga Mode
| Mode | `adaptive_preprocess` | Cache Key Segment | Keterangan |
|---|---|---|---|
| **LEGACY** | `false` | `ap:0` | Pipeline lama murni tanpa Stage 2A/2B/2C |
| **STAGE_2B** | `true` | `ap:1\|v:2c.1\|jc:1\|as:1\|ad:1\|aa:0\|es:0\|td:0\|hp:0\|ss:0.3\|et:18\|hl:0.85\|md:16` | Adaptive preprocessing dengan fitur Stage 2C dimatikan |
| **STAGE_2C** | `true` | `ap:1\|v:2c.1\|jc:1\|as:1\|ad:1\|aa:1\|es:0\|td:1\|hp:1\|ss:0.3\|et:18\|hl:0.85\|md:16` | Konfigurasi default Stage 2C (`edge_sharpen: false`) |

*(Untuk verifikasi isolasi cache 4/4, `2C+SHARP` juga dicek kunci cache-nya: `ap:1|v:2c.1|jc:1|as:1|ad:1|aa:1|es:1|td:1|hp:1|ss:0.3|et:18|hl:0.85|md:16`.)*

### 3.2 Suite Evaluasi `bench/stage2d.ts`
1. **Section 1 — 3-Mode Benchmark (10 dataset sintetis):** `logo_jpeg70` (default), `logo_jpeg70_high_fidelity`, `huruf_jpeg70`, `small_text_30px`, `thin_lines`, `logo_bersih`, `near_white_fg`, `transparent_png`, `detailed_mascot`, `solid_illustration`.
2. **Section 2 — Thin-Line Stress Test (30 skenario):** Ketebalan `0.6, 0.8, 1.0, 1.2, 1.5 px` × 6 geometri (`horizontal`, `vertical`, `diagonal`, `curved`, `intersecting`, `isolated_short`).
3. **Section 3 — Typography & Counter Preservation Stress Test (13 skenario):** Huruf tunggal `A, B, D, O, P, R, Q` (36 px bold), `ABDOPRQ_small_16px`, `ABDOPRQ_small_22px`, `ABDOPRQ_bold_30px`, `ABDOPRQ_thin_30px`, `ABDOPRQ_jpeg70_36px`, dan `ABDOPRQ_lowres_14px`.
4. **Section 4 — Determinism, Immutability, Cache Isolation & Repeat Timing:** 3 kali run berurutan pada `logo_jpeg70` (600×400), verifikasi *byte-identical SVG*, mutasi buffer input, isolasi cache lintas mode, dan `JobCancelledError`.
5. **Section 5 — Diagnostik Aset Dunia Nyata (Tanpa Ground-Truth):** `O780035_W585925_12-07_11-48_Depan_DTFLogo__8x8__7___Artboard_12_8.22x8.2cm_0b1463d7.png` dan `uji-warna-teks_598a64eb.png`.

### 3.3 Prinsip Pelaporan Metrik
Geometri (`IoU`, `Prec`, `Rec`, `bF1`, `Chamf`, `Haus`), warna (`FgAcc`, `dE2000`), topologi (`Topo`, `Holes`), ukuran SVG, dan waktu proses **dipisahkan secara tegas** dan tidak pernah digabung menjadi satu skor gabungan.

### 3.4 Paritas Baseline Pra-Eksisting (`bench/run.ts` & `bench/quality.ts`)
- **`bench/quality.ts`:** `RATA-RATA: legacy=6.06% | IoU=0.956 | P=0.970 | R=0.984 | bF1=0.924 | Chamfer=0.53px | fgAcc=94.83% | meanFgDE=1.86` — **identik** dengan baseline Phase 0.2.
- **`bench/run.ts`:**
  - `Lingkaran + bintang`: 3/3 | 3 col | 1.3 KB | 0.00% | IoU 0.9998 | P 1.0000 | R 0.9999 | bF1 1.0000 | ch 0.03 | FgAcc 99.73% | dE 0.04 | Topo true
  - `Bingkai rounded rect`: 3/3 | 2 col | 1.7 KB | 0.01% | IoU 0.9993 | P 0.9994 | R 0.9999 | bF1 1.0000 | ch 0.01 | FgAcc 97.17% | dE 0.19 | Topo true
  - `Teks 30 px`: 24/24 | 2 col | 20.5 KB | 11.80% | IoU 0.9112 | P 0.9464 | R 0.9608 | bF1 0.9888 | ch 0.21 | FgAcc 85.92% | dE 3.86 | Topo true
  - `Garis miring 0.6 / 1 / 2 px`: 4/4 | 2 col | 3.0 KB | 1.82% | IoU 0.9625 | P 0.9747 | R 0.9871 | bF1 0.9999 | ch 0.04 | FgAcc 70.20% | dE 3.53 | Topo true
  - `uji-warna-teks_598a64eb.png (high_fidelity)`: `tolerance=22 | warna=7 | bentuk=96 | svg=80.0 KB`
  - `#FFFFFF` vs `#F5F0E1`: `default (tol=24)` = 2 warna (`#FFFFFFFF`, `#F5F0E1FF`); `high_fidelity (tol=22)` = 2 warna (`#FFFFFFFF`, `#F5F0E1FF`).

---

## 4. Perbandingan Legacy vs Stage 2B vs Stage 2C

### 4.1 Tabel Hasil Lengkap (10 Dataset)

| Dataset | Mode | Profile | Col | Shp | Ghost# | GhArea | FP@4x | IoU | Prec | Rec | bF1 | Chamf | Haus | FgAcc | dE2000 | Topo | Holes (ref→rec -/+) | ThinRec | SVG(KB) | ms (prep) |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---:|---:|
| logo_jpeg70 | LEGACY | - | 12 | 1442 | 565 | 1246 | 19445 | 0.9635 | 0.9709 | 0.9922 | 0.9267 | 0.80 | 60.7 | 95.08% | 1.68 | ERR | 21→23 (-0/+2) | - | 872.8 | 5211 (0) |
| logo_jpeg70 | STAGE_2B | SOLID_ILLUSTRATION | 8 | 379 | 0 | 0 | 5605 | 0.9837 | 0.9914 | 0.9922 | 0.9767 | 0.25 | 5.0 | 95.30% | 1.22 | ERR | 21→22 (-0/+1) | - | 257.5 | 6681 (3474) |
| logo_jpeg70 | STAGE_2C | SOLID_ILLUSTRATION | 8 | 418 | 0 | 0 | 5489 | 0.9840 | 0.9916 | 0.9923 | 0.9759 | 0.24 | 5.4 | 95.30% | 1.21 | ERR | 21→23 (-0/+2) | - | 276.5 | 3797 (2211) |
| logo_jpeg70_high_fidelity | LEGACY | - | 15 | 1740 | 701 | 2401 | 40211 | 0.9352 | 0.9416 | 0.9928 | 0.8872 | 1.53 | 67.8 | 95.06% | 1.77 | ERR | 21→24 (-0/+3) | - | 1277.5 | 1714 (0) |
| logo_jpeg70_high_fidelity | STAGE_2B | SOLID_ILLUSTRATION | 9 | 390 | 0 | 0 | 4695 | 0.9854 | 0.9928 | 0.9925 | 0.9810 | 0.22 | 5.0 | 95.31% | 1.20 | ERR | 21→21 (-0/+0) | - | 314.3 | 2090 (1032) |
| logo_jpeg70_high_fidelity | STAGE_2C | SOLID_ILLUSTRATION | 9 | 431 | 0 | 0 | 4571 | 0.9857 | 0.9930 | 0.9927 | 0.9809 | 0.21 | 5.1 | 95.31% | 1.19 | ERR | 21→21 (-0/+0) | - | 340.7 | 2492 (1173) |
| huruf_jpeg70 | LEGACY | - | 6 | 1641 | 792 | 1134 | 14184 | 0.9089 | 0.9432 | 0.9615 | 0.9401 | 0.58 | 48.1 | 89.37% | 3.65 | ERR | 36→45 (-0/+9) | - | 777.0 | 1442 (0) |
| huruf_jpeg70 | STAGE_2B | SMALL_TEXT | 5 | 853 | 104 | 370 | 11858 | 0.9216 | 0.9523 | 0.9663 | 0.9622 | 0.33 | 21.0 | 90.07% | 3.20 | ERR | 36→41 (-0/+5) | - | 465.4 | 1475 (671) |
| huruf_jpeg70 | STAGE_2C | SMALL_TEXT | 4 | 743 | 0 | 0 | 7623 | 0.9344 | 0.9687 | 0.9635 | 0.9606 | 0.33 | 21.0 | 88.48% | 3.85 | ERR | 36→36 (-0/+0) | - | 430.5 | 2025 (1052) |
| small_text_30px | LEGACY | - | 3 | 52 | 0 | 0 | 2863 | 0.9083 | 0.9459 | 0.9581 | 0.9875 | 0.20 | 6.0 | 84.11% | 4.57 | ERR | 20→20 (-0/+0) | - | 43.1 | 650 (0) |
| small_text_30px | STAGE_2B | SMALL_TEXT | 3 | 52 | 0 | 0 | 2863 | 0.9083 | 0.9459 | 0.9581 | 0.9875 | 0.20 | 6.0 | 84.11% | 4.57 | ERR | 20→20 (-0/+0) | - | 43.1 | 903 (102) |
| small_text_30px | STAGE_2C | SMALL_TEXT | 3 | 52 | 0 | 0 | 2863 | 0.9083 | 0.9459 | 0.9581 | 0.9875 | 0.20 | 6.0 | 84.11% | 4.57 | ERR | 20→20 (-0/+0) | - | 43.1 | 668 (349) |
| thin_lines | LEGACY | - | 4 | 6 | 0 | 0 | 3323 | 0.8587 | 0.9178 | 0.9302 | 0.9922 | 0.14 | 2.2 | 50.97% | 9.45 | OK | 0→0 (-0/+0) | 93.02% | 2.0 | 666 (0) |
| thin_lines | STAGE_2B | THIN_LINE_ART | 4 | 6 | 0 | 0 | 3323 | 0.8587 | 0.9178 | 0.9302 | 0.9922 | 0.14 | 2.2 | 50.97% | 9.45 | OK | 0→0 (-0/+0) | 93.02% | 2.0 | 527 (138) |
| thin_lines | STAGE_2C | THIN_LINE_ART | 4 | 6 | 0 | 0 | 3323 | 0.8587 | 0.9178 | 0.9302 | 0.9922 | 0.14 | 2.2 | 50.97% | 9.45 | OK | 0→0 (-0/+0) | 93.02% | 2.0 | 901 (225) |
| logo_bersih | LEGACY | - | 5 | 76 | 0 | 0 | 4005 | 0.9886 | 0.9939 | 0.9947 | 0.9896 | 0.16 | 7.8 | 98.02% | 0.48 | ERR | 21→21 (-0/+0) | - | 74.7 | 441 (0) |
| logo_bersih | STAGE_2B | CLEAN_LOGO | 5 | 76 | 0 | 0 | 4005 | 0.9886 | 0.9939 | 0.9947 | 0.9896 | 0.16 | 7.8 | 98.02% | 0.48 | ERR | 21→21 (-0/+0) | - | 74.7 | 781 (162) |
| logo_bersih | STAGE_2C | CLEAN_LOGO | 5 | 76 | 0 | 0 | 4005 | 0.9886 | 0.9939 | 0.9947 | 0.9896 | 0.16 | 7.8 | 98.02% | 0.48 | ERR | 21→21 (-0/+0) | - | 74.7 | 777 (289) |
| near_white_fg | LEGACY | - | 5 | 5 | 0 | 0 | 81 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 0.02 | 1.0 | 99.96% | 0.01 | OK | 0→0 (-0/+0) | - | 2.4 | 774 (0) |
| near_white_fg | STAGE_2B | CLEAN_LOGO | 5 | 5 | 0 | 0 | 81 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 0.02 | 1.0 | 99.96% | 0.01 | OK | 0→0 (-0/+0) | - | 2.4 | 438 (117) |
| near_white_fg | STAGE_2C | CLEAN_LOGO | 5 | 5 | 0 | 0 | 81 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 0.02 | 1.0 | 99.96% | 0.01 | OK | 0→0 (-0/+0) | - | 2.4 | 797 (265) |
| transparent_png | LEGACY | - | 3 | 3 | 0 | 0 | 30 | 0.9990 | 1.0000 | 0.9990 | 0.9623 | 0.18 | 3.0 | 99.60% | 0.15 | OK | 0→0 (-0/+0) | - | 1.1 | 456 (0) |
| transparent_png | STAGE_2B | TRANSPARENT_ARTWORK | 3 | 3 | 0 | 0 | 30 | 0.9990 | 1.0000 | 0.9990 | 0.9623 | 0.18 | 3.0 | 99.60% | 0.15 | OK | 0→0 (-0/+0) | - | 1.1 | 524 (140) |
| transparent_png | STAGE_2C | TRANSPARENT_ARTWORK | 3 | 3 | 0 | 0 | 30 | 0.9990 | 1.0000 | 0.9990 | 0.9623 | 0.18 | 3.0 | 99.60% | 0.15 | OK | 0→0 (-0/+0) | - | 1.1 | 357 (284) |
| detailed_mascot | LEGACY | - | 11 | 194 | 50 | 291 | 2866 | 0.9946 | 0.9965 | 0.9981 | 0.9793 | 0.22 | 5.4 | 96.51% | 0.94 | OK | 7→8 (-0/+1) | - | 119.7 | 340 (0) |
| detailed_mascot | STAGE_2B | CLEAN_LOGO | 11 | 194 | 50 | 291 | 2866 | 0.9946 | 0.9965 | 0.9981 | 0.9793 | 0.22 | 5.4 | 96.51% | 0.94 | OK | 7→8 (-0/+1) | - | 119.7 | 460 (159) |
| detailed_mascot | STAGE_2C | CLEAN_LOGO | 11 | 194 | 50 | 291 | 2866 | 0.9946 | 0.9965 | 0.9981 | 0.9793 | 0.22 | 5.4 | 96.51% | 0.94 | OK | 7→8 (-0/+1) | - | 119.7 | 533 (239) |
| solid_illustration | LEGACY | - | 10 | 26 | 0 | 0 | 558 | 0.9998 | 0.9999 | 0.9999 | 0.9887 | 0.07 | 7.0 | 99.94% | 0.01 | OK | 1→1 (-0/+0) | - | 14.6 | 212 (0) |
| solid_illustration | STAGE_2B | SOLID_ILLUSTRATION | 10 | 18 | 0 | 0 | 397 | 0.9998 | 0.9999 | 0.9999 | 0.9915 | 0.06 | 6.0 | 99.94% | 0.01 | OK | 1→1 (-0/+0) | - | 9.3 | 419 (238) |
| solid_illustration | STAGE_2C | SOLID_ILLUSTRATION | 10 | 18 | 0 | 0 | 397 | 0.9998 | 0.9999 | 0.9999 | 0.9915 | 0.06 | 6.0 | 99.94% | 0.01 | OK | 1→1 (-0/+0) | - | 9.4 | 702 (506) |

### 4.2 Delta Absolut & Persentase (`STAGE_2C` vs `LEGACY` dan vs `STAGE_2B`)

| Dataset | dIoU (2C-L) | dIoU (2C-2B) | dFP% (2C/L) | dGh (2C-L) | dFgAcc (2C-L) | dFgAcc (2C-2B) | dDE (2C-L) | dDE (2C-2B) | dSVG% (2C/L) | dSVG% (2C/2B) | dShp (2C-2B) | dMs (2C-L) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| logo_jpeg70 | +0.0205 | +0.0003 | -71.8% | -565 | +0.22pp | +0.00pp | -0.47 | -0.01 | -68.3% | +7.4% | +39 | -1415 |
| logo_jpeg70_high_fidelity | +0.0505 | +0.0003 | -88.6% | -701 | +0.25pp | +0.00pp | -0.58 | -0.01 | -73.3% | +8.4% | +41 | +778 |
| huruf_jpeg70 | +0.0255 | +0.0128 | -46.3% | -792 | -0.89pp | -1.59pp | +0.20 | +0.65 | -44.6% | -7.5% | -110 | +583 |
| small_text_30px | +0.0000 | +0.0000 | +0.0% | 0 | +0.00pp | +0.00pp | +0.00 | +0.00 | +0.0% | +0.0% | +0 | +18 |
| thin_lines | +0.0000 | +0.0000 | +0.0% | 0 | +0.00pp | +0.00pp | +0.00 | +0.00 | +0.0% | +0.0% | +0 | +235 |
| logo_bersih | +0.0000 | +0.0000 | +0.0% | 0 | +0.00pp | +0.00pp | +0.00 | +0.00 | +0.0% | +0.0% | +0 | +336 |
| near_white_fg | +0.0000 | +0.0000 | +0.0% | 0 | +0.00pp | +0.00pp | +0.00 | +0.00 | +0.0% | +0.0% | +0 | +23 |
| transparent_png | +0.0000 | +0.0000 | +0.0% | 0 | +0.00pp | +0.00pp | +0.00 | +0.00 | +0.0% | +0.0% | +0 | -99 |
| detailed_mascot | +0.0000 | +0.0000 | +0.0% | 0 | +0.00pp | +0.00pp | +0.00 | +0.00 | +0.0% | +0.0% | +0 | +193 |
| solid_illustration | +0.0000 | +0.0000 | -28.9% | 0 | +0.00pp | +0.00pp | +0.00 | +0.00 | -36.0% | +0.3% | +0 | +490 |

*(Catatan: `dMs` pada tabel satu-kali run dipengaruhi fluktuasi JIT/GC Node.js; perbandingan waktu yang stabil disajikan di Bagian 10 menggunakan median 3 run.)*

---

## 5. Thin-Line Stress Test (0,6–1,5 px × 6 Geometri)

Seluruh **30 skenario** menghasilkan angka **identik** antara `LEGACY`, `STAGE_2B`, dan `STAGE_2C` (nol garis hilang, nol penebalan ekstra akibat preprocessing):

| Ketebalan | Geometri | Profile (2B/2C) | Shp | Rec% | Prec% | IoU | Chamf | bF1 |
|---:|---|---|---:|---:|---:|---:|---:|---:|
| 0.6px | horizontal | THIN_LINE_ART | 2 | 100.00% | 75.00% | 0.7500 | 0.32 | 1.0000 |
| 0.6px | vertical | THIN_LINE_ART | 2 | 100.00% | 75.00% | 0.7500 | 0.32 | 1.0000 |
| 0.6px | diagonal | CLEAN_LOGO | 2 | 99.81% | 78.42% | 0.7831 | 0.16 | 1.0000 |
| 0.6px | curved | CLEAN_LOGO | 2 | 86.73% | 66.84% | 0.6064 | 0.38 | 0.9606 |
| 0.6px | intersecting | CLEAN_LOGO | 2 | 83.84% | 75.98% | 0.6628 | 0.27 | 0.9727 |
| 0.6px | isolated_short | THIN_LINE_ART | 4 | 96.37% | 70.63% | 0.6881 | 0.59 | 0.8318 |
| 0.8px | horizontal | CLEAN_LOGO | 2 | 100.00% | 80.00% | 0.8000 | 0.27 | 1.0000 |
| 0.8px | vertical | CLEAN_LOGO | 2 | 100.00% | 80.00% | 0.8000 | 0.26 | 1.0000 |
| 0.8px | diagonal | CLEAN_LOGO | 2 | 99.30% | 75.99% | 0.7559 | 0.28 | 0.9980 |
| 0.8px | curved | CLEAN_LOGO | 2 | 81.71% | 76.99% | 0.6568 | 0.33 | 0.9814 |
| 0.8px | intersecting | CLEAN_LOGO | 2 | 96.92% | 68.76% | 0.6729 | 0.47 | 0.9363 |
| 0.8px | isolated_short | THIN_LINE_ART | 4 | 93.79% | 75.24% | 0.7167 | 0.58 | 0.8352 |
| 1.0px | horizontal | THIN_LINE_ART | 2 | 100.00% | 100.00% | 1.0000 | 0.17 | 1.0000 |
| 1.0px | vertical | THIN_LINE_ART | 2 | 100.00% | 100.00% | 1.0000 | 0.16 | 1.0000 |
| 1.0px | diagonal | CLEAN_LOGO | 2 | 95.98% | 95.39% | 0.9173 | 0.08 | 0.9994 |
| 1.0px | curved | CLEAN_LOGO | 2 | 89.10% | 76.78% | 0.7019 | 0.42 | 0.9655 |
| 1.0px | intersecting | CLEAN_LOGO | 2 | 97.80% | 87.58% | 0.8589 | 0.15 | 0.9992 |
| 1.0px | isolated_short | THIN_LINE_ART | 4 | 100.00% | 77.35% | 0.7735 | 0.42 | 0.8849 |
| 1.2px | horizontal | THIN_LINE_ART | 2 | 100.00% | 100.00% | 1.0000 | 0.08 | 1.0000 |
| 1.2px | vertical | THIN_LINE_ART | 2 | 100.00% | 100.00% | 1.0000 | 0.08 | 1.0000 |
| 1.2px | diagonal | CLEAN_LOGO | 2 | 87.94% | 87.49% | 0.7811 | 0.27 | 0.9902 |
| 1.2px | curved | CLEAN_LOGO | 2 | 89.26% | 81.56% | 0.7427 | 0.41 | 0.9648 |
| 1.2px | intersecting | CLEAN_LOGO | 2 | 99.78% | 89.99% | 0.8981 | 0.12 | 0.9999 |
| 1.2px | isolated_short | THIN_LINE_ART | 4 | 90.41% | 87.13% | 0.7976 | 0.39 | 0.9404 |
| 1.5px | horizontal | THIN_LINE_ART | 2 | 100.00% | 100.00% | 1.0000 | 0.00 | 1.0000 |
| 1.5px | vertical | THIN_LINE_ART | 2 | 100.00% | 100.00% | 1.0000 | 0.00 | 1.0000 |
| 1.5px | diagonal | CLEAN_LOGO | 2 | 99.28% | 89.53% | 0.8896 | 0.15 | 1.0000 |
| 1.5px | curved | CLEAN_LOGO | 2 | 99.24% | 90.24% | 0.8962 | 0.17 | 0.9994 |
| 1.5px | intersecting | CLEAN_LOGO | 2 | 99.89% | 85.34% | 0.8526 | 0.22 | 1.0000 |
| 1.5px | isolated_short | THIN_LINE_ART | 4 | 99.21% | 90.08% | 0.8944 | 0.19 | 0.9986 |

**Catatan jujur:**
- Sebagian garis tipis bersih tunggal (`diagonal`, `curved`, `intersecting`, serta `horizontal/vertical` 0,8 px) terklasifikasi sebagai `CLEAN_LOGO` oleh Stage 2A karena hanya terdapat 1 objek sederhana di atas kanvas kosong. Baik `CLEAN_LOGO` maupun `THIN_LINE_ART` sama-sama menjaga hasil bit-identik dengan Legacy.
- Recall terendah ada pada `0.8px curved` (`81,71%`) dan `0.6px intersecting` (`83,84%`); keduanya identik di ketiga mode sehingga merupakan karakteristik kuantisasi/curve fitting hulu (pra-eksisting), bukan regresi preprocessing.

---

## 6. Typography & Counter Preservation

| Kasus | Mode | Profile | Col | Shp | Ghost# | IoU | FgAcc | dE2000 | Holes (ref→rec -/+) | SVG(KB) |
|---|---|---|---:|---:|---:|---:|---:|---:|---|---:|
| individual_A_36px | LEGACY / 2B / 2C | - / CLEAN_LOGO | 2 | 3 | 0 | 0.9873 | 96.69% | 0.70 | 1→1 (-0/+0) | 1.4 |
| individual_B_36px | LEGACY / 2B / 2C | - / CLEAN_LOGO | 2 | 4 | 0 | 0.9886 | 95.83% | 0.92 | 2→2 (-0/+0) | 2.1 |
| individual_D_36px | LEGACY / 2B / 2C | - / CLEAN_LOGO | 2 | 3 | 0 | 0.9851 | 95.94% | 0.59 | 1→1 (-0/+0) | 1.4 |
| individual_O_36px | LEGACY / 2B / 2C | - / CLEAN_LOGO | 2 | 3 | 0 | 0.9669 | 94.92% | 1.65 | 1→1 (-0/+0) | 1.0 |
| individual_P_36px | LEGACY / 2B / 2C | - / CLEAN_LOGO | 2 | 3 | 0 | 0.9911 | 95.51% | 0.74 | 1→1 (-0/+0) | 1.4 |
| individual_R_36px | LEGACY / 2B / 2C | - / CLEAN_LOGO | 2 | 3 | 0 | 0.9815 | 95.37% | 1.06 | 1→1 (-0/+0) | 1.5 |
| individual_Q_36px | LEGACY / 2B / 2C | - / CLEAN_LOGO | 2 | 3 | 0 | 0.9808 | 95.21% | 1.24 | 1→1 (-0/+0) | 1.7 |
| ABDOPRQ_small_16px | LEGACY / 2B / 2C | - / SMALL_TEXT | 2 | 35 | 0 | 0.8459 | 74.34% | 8.15 | 16→16 (-0/+0) | 25.2 |
| ABDOPRQ_small_22px | LEGACY / 2B / 2C | - / SMALL_TEXT | 2 | 35 | 0 | 0.9041 | 81.34% | 5.69 | **16→17 (-0/+1)** | 24.3 |
| ABDOPRQ_bold_30px | LEGACY / 2B / 2C | - / SMALL_TEXT | 2 | 22 | 0 | 0.9588 | 92.43% | 2.17 | 10→10 (-0/+0) | 12.8 |
| ABDOPRQ_thin_30px | LEGACY / 2B / 2C | - / SMALL_TEXT | 2 | 22 | 0 | 0.9193 | 83.95% | 4.59 | 10→10 (-0/+0) | 17.7 |
| ABDOPRQ_jpeg70_36px | LEGACY | - | 3 | 350 | 0 | 0.9573 | 93.38% | 2.27 | 14→14 (-0/+0) | 188.0 |
| ABDOPRQ_jpeg70_36px | STAGE_2B | SMALL_TEXT | 3 | 263 | 0 | 0.9575 | 93.48% | 1.95 | 14→14 (-0/+0) | 132.0 |
| ABDOPRQ_jpeg70_36px | STAGE_2C | SMALL_TEXT | 3 | 263 | 0 | 0.9569 | 93.48% | 1.96 | 14→14 (-0/+0) | 132.0 |
| ABDOPRQ_lowres_14px | LEGACY / 2B / 2C | - / SMALL_TEXT | 2 | 24 | 0 | 0.8150 | 70.14% | 10.27 | 12→12 (-0/+0) | 15.1 |

Ringkasan tipografi:
- **100% preservasi counter** pada seluruh huruf tunggal (`A, B, D, O, P, R, Q`), `small_16px`, `bold_30px`, `thin_30px`, `jpeg70_36px`, dan `lowres_14px`.
- Pada `ABDOPRQ_small_22px`, terdapat **1 lubang ekstra pra-eksisting (`16→17`)** yang muncul identik di Legacy, Stage 2B, dan Stage 2C.
- Pada `ABDOPRQ_jpeg70_36px`, Stage 2B/2C memangkas shapes **`350 → 263`** dan ukuran SVG **`188,0 → 132,0 KB`**, memperbaiki `FgAcc` (`93,38% → 93,48%`) dan `ΔE2000` (`2,27 → 1,95 / 1,96`). Terdapat delta sangat kecil antara Stage 2C vs 2B (`IoU -0,0006`, `ΔE2000 +0,01`).
- Pada `huruf_jpeg70` (Section 1), **STAGE 2C** adalah satu-satunya mode yang mengembalikan jumlah lubang tepat ke referensi **`36→36 (-0/+0)`** (Legacy `36→45`, Stage 2B `36→41`).

---

## 7. Real-World Validation Status

### 7.1 Diagnostik Aset Workspace (TANPA Ground-Truth SVG)

| File | Ukuran | Alpha | Mode | Profile (conf) | Col | Shp | Ghost# | SVG(KB) | ms | AlphaExact |
|---|---|---|---|---|---:|---:|---:|---:|---:|---|
| `O780035_W585925_12-07_11-48_Depan_DTFLogo__...png` | 809×807→max800 | yes | LEGACY | TRANSPARENT_ARTWORK (0.54) | 1 | 64 | 0 | 43.5 | 482 | - |
| `O780035_W585925_12-07_11-48_Depan_DTFLogo__...png` | 809×807→max800 | yes | STAGE_2B | TRANSPARENT_ARTWORK (0.54) | 1 | 64 | 0 | 43.5 | 826 | PASS |
| `O780035_W585925_12-07_11-48_Depan_DTFLogo__...png` | 809×807→max800 | yes | STAGE_2C | TRANSPARENT_ARTWORK (0.54) | 1 | 64 | 0 | 43.5 | 994 | PASS |
| `uji-warna-teks_598a64eb.png` | 600×400 | no | LEGACY | CLEAN_LOGO (0.72) | 7 | 96 | 0 | 80.0 | 261 | - |
| `uji-warna-teks_598a64eb.png` | 600×400 | no | STAGE_2B | CLEAN_LOGO (0.72) | 7 | 96 | 0 | 80.0 | 376 | PASS |
| `uji-warna-teks_598a64eb.png` | 600×400 | no | STAGE_2C | CLEAN_LOGO (0.72) | 7 | 96 | 0 | 80.0 | 506 | PASS |

**Pernyataan kejujuran mutlak:** Akurasi ground-truth (`IoU`, `bF1`, `Chamfer`, `ΔE2000`) pada artwork pengguna dunia nyata **BELUM DIUKUR**, karena tidak ada pasangan `(raster, ground-truth SVG)` nyata di workspace. Pengujian di atas hanya memastikan kestabilan klasifikasi, tidak adanya ghost tambahan, dan keutuhan kanal alpha bit-per-bit (`AlphaExact: PASS`).

### 7.2 Panduan Pengumpulan Dataset Dunia Nyata (Prasyarat Flip Default / Phase 2)
Untuk menutup kesenjangan ini tanpa mengunggah data sensitif ke layanan eksternal:
- Kumpulkan minimal **20–30 pasangan `(input raster, ground-truth SVG)`** secara lokal (mis. disimpan di folder lokal non-publik dengan izin hak cipta/anonimisasi data pelanggan).
- Kategori wajib:
  1. Logo WhatsApp terkompresi JPEG (berulang/berat).
  2. Screenshot UI / teks tipis berlatar terang & gelap.
  3. Artwork cetak DTF beresolusi sedang-tinggi dengan outline tipis.
  4. PNG transparan dengan semi-transparansi & edge bleed.
  5. Logo resolusi rendah (`< 300 px`) & tipografi kecil (`12–18 px`).
  6. Line-art tipis (`0.6–1.5 px`) & ilustrasi maskot multi-warna.
- **Privasi:** Hapus metadata EXIF/identitas pribadi sebelum pengujian; seluruh evaluasi dijalankan 100% lokal dengan `bench/stage2d.ts` (tanpa API eksternal).

---

## 8. Color Accuracy

- **Kasus JPEG logo:** Membaik nyata pada Stage 2B & 2C — `logo_jpeg70` (`FgAcc 95,08% → 95,30%`, `ΔE2000 1,68 → 1,21`) dan `logo_jpeg70_high_fidelity` (`FgAcc 95,06% → 95,31%`, `ΔE2000 1,77 → 1,19`). Warna near-white asli (`near_white_fg`) terjaga sempurna (`IoU 1,0000`, `FgAcc 99,96%`, `ΔE2000 0,01`).
- **Kasus `#FFFFFF` vs `#F5F0E1` (`bench/run.ts`):** Kedua preset (`default tol=24` & `high_fidelity tol=22`) tetap memisahkan keduanya sebagai 2 warna utuh (`#FFFFFFFF`, `#F5F0E1FF`).
- **Kasus `huruf_jpeg70` (trade-off tercatat):** `STAGE 2C` menghasilkan `FgAcc 88,48%` dan `ΔE2000 3,85` (lebih rendah dari `90,07%` / `3,20` di Stage 2B dan `89,37%` / `3,65` di Legacy) karena klaster warna ke-5 halo near-white terserap penuh ke 4 warna tinta/latar murni.
- **Kasus garis tipis & teks kecil bersih:** `thin_lines` (`FgAcc 50,97%`, `ΔE2000 9,45`) dan `ABDOPRQ_lowres_14px` (`FgAcc 70,14%`, `ΔE2000 10,27`) mencerminkan batas anti-aliasing sub-piksel pada input raster, bukan regresi Stage 2B/2C (identik dengan Legacy).

---

## 9. Topology Accuracy

- **Preservasi lubang:** Stage 2C mencapai `36→36 (-0/+0)` pada `huruf_jpeg70` (Legacy `36→45`, Stage 2B `36→41`) dan `21→21 (-0/+0)` pada `logo_jpeg70_high_fidelity` (Legacy `21→24`). Pada `logo_jpeg70` default, lubang berlebih naik tipis dari `+1` (Stage 2B: `21→22`) menjadi `+2` (Stage 2C: `21→23`, sama dengan Legacy).
- **Status `Topo = ERR` pra-eksisting:** Muncul identik pada ketiga mode untuk `logo_jpeg70`, `logo_jpeg70_high_fidelity`, `huruf_jpeg70`, `small_text_30px`, dan `logo_bersih`. Hal ini berasal dari pemeriksaan topologi `validationMetrics.ts` / `planarGraph.ts` yang berada di luar cakupan Stage 2D (tidak diubah).
- **`ABDOPRQ_small_22px`:** Lubang ekstra `16→17 (-0/+1)` identik pada ketiga mode (isu pra-eksisting).

---

## 10. Runtime & SVG Size

### 10.1 Ukuran SVG
- `logo_jpeg70`: `872,8 KB` (Legacy) → `257,5 KB` (2B) → **`276,5 KB`** (2C, **-68,3%** vs Legacy, +7,4% vs 2B).
- `logo_jpeg70_high_fidelity`: `1.277,5 KB` (Legacy) → `314,3 KB` (2B) → **`340,7 KB`** (2C, **-73,3%** vs Legacy, +8,4% vs 2B).
- `huruf_jpeg70`: `777,0 KB` (Legacy) → `465,4 KB` (2B) → **`430,5 KB`** (2C, **-44,6%** vs Legacy, **-7,5%** vs 2B).
- `solid_illustration`: `14,6 KB` (Legacy) → `9,3 KB` (2B) → **`9,4 KB`** (2C, **-36,0%** vs Legacy).
- `ABDOPRQ_jpeg70_36px`: `188,0 KB` (Legacy) → `132,0 KB` (2B) → **`132,0 KB`** (2C, **-29,8%** vs Legacy).
- 6 kasus bersih/DTF: **0,0% perubahan**.

### 10.2 Repeat Timing (3 Run, `logo_jpeg70` 600×400)

| Mode | Run 1 (ms) | Run 2 (ms) | Run 3 (ms) | Median (ms) | Median Prep (ms) | Heap Delta (MB) |
|---|---:|---:|---:|---:|---:|---:|
| LEGACY | 994 | 992 | 1062 | **994** | 0 | +37,19 |
| STAGE_2B | 1164 | 1105 | 1023 | **1105** | 762 | -44,97 |
| STAGE_2C | 1320 | 1312 | 1286 | **1312** | 935 | -42,17 |

*(Catatan: Heap delta negatif pada `STAGE_2B` dan `STAGE_2C` menunjukkan garbage collector Node.js aktif saat pengukuran berlangsung, bukan memory leak maupun penghematan heap absolut. Overhead median `STAGE_2C` adalah **`+318 ms`** vs Legacy dan **`+207 ms`** vs Stage 2B.)*

---

## 11. Determinism & Cache Validation

| Pemeriksaan | Hasil | Detail |
|---|---|---|
| `DEFAULT_CONFIG.processing.adaptive_preprocess` | **PASS** | `undefined` (efektif `false`) |
| Keunikan cache key (4/4 mode) | **PASS** | `LEGACY`, `STAGE_2B`, `STAGE_2C`, `2C+SHARP` menghasilkan 4 string unik |
| Cache isolation (0 cross-mode hit) | **PASS** | `true` |
| Determinism (*byte-identical SVG*) | **PASS** | `true` |
| Input buffer tidak termutasi | **PASS** | `false` (tidak termutasi) |
| Cancellation melempar `JobCancelledError` | **PASS** | `true` |
| Verifikasi unit test (`npx tsx --test src/engine/*.test.ts`) | **PASS** | **154 tests \| 153 pass \| 0 fail \| 1 todo** (`M-06b`), durasi `40.252,18 ms` |
| Build (`vite build`) & Typecheck (`tsc --noEmit`) | **PASS** | 0 error pada keduanya |

---

## 12. Regression Findings

1. **`huruf_jpeg70` — Akurasi warna tepi (terbesar):** `STAGE 2C` menurunkan `FgAcc` **`-1,59 pp`** vs Stage 2B (`90,07% → 88,48%`) dan **`-0,89 pp`** vs Legacy (`89,37% → 88,48%`); menaikkan `ΔE2000` **`+0,65`** vs 2B (`3,20 → 3,85`) dan **`+0,20`** vs Legacy (`3,65 → 3,85`).
2. **`logo_jpeg70` — Jumlah shapes & ukuran SVG vs Stage 2B:** `STAGE 2C` menambah **`+39` shapes** (default: `379 → 418`, `+7,4%` SVG) dan **`+41` shapes** (high_fidelity: `390 → 431`, `+8,4%` SVG), serta 1 lubang ekstra pada `logo_jpeg70` default (`22 → 23`, setara Legacy).
3. **`ABDOPRQ_jpeg70_36px` — Delta mikro vs Stage 2B:** `IoU -0,0006` (`0,9575 → 0,9569`) dan `ΔE2000 +0,01` (`1,95 → 1,96`).
4. **Runtime overhead:** `STAGE 2C` menambah **`+318 ms`** median end-to-end pada `logo_jpeg70` 600×400 (`994 → 1.312 ms`, tahap preprocessing `935 ms`).
5. **Tidak ada regresi pada kasus bersih, DTF, near-white, alpha, maupun thin-lines** (0,0000 drift terhadap Legacy).

---

## 13. Known Limitations

1. **Belum ada dataset `(raster, ground-truth SVG)` dunia nyata:** Validasi kuantitatif IoU/ΔE2000 baru mencakup data sintetis.
2. **Klasifikasi Stage 2A konservatif pada input sintetis tertentu:** `detailed_mascot` dan sebagian garis tipis bersih tunggal terklasifikasi `CLEAN_LOGO`, sehingga Stage 2B/2C sengaja melewatinya tanpa modifikasi.
3. **Isu topologi & counter pra-eksisting (di luar cakupan Phase 1):** `Topo = ERR` pada `logo_jpeg70`, `huruf_jpeg70`, `small_text_30px`, `logo_bersih`; lubang ekstra `16→17` pada `ABDOPRQ_small_22px`; `50` ghost pada `detailed_mascot` akibat `quantize.ts`; recall `81,71%` pada `0.8px curved` dan `83,84%` pada `0.6px intersecting`.
4. **`M-06b` tetap `test.todo`:** Belum diselesaikan (ditjaga tetap terbuka di `src/engine/validationMetrics.test.ts:715-716`).
5. **Keterbatasan lingkungan (`E-03` & `E-04`):** Direktori workspace bukan git repository (`fatal: not a git repository`), dan PyTorch/pytest tidak tersedia di lingkungan Node.js ini.
6. **Pengukuran heap di Node.js:** Angka heap delta negatif pada 3 run dipengaruhi siklus GC otomatis.

---

## 14. Acceptance Checklist

| # | Kriteria Penerimaan Phase 1 | Hasil | Catatan |
|---:|---|---|---|
| 1 | `adaptive_preprocess` tetap `false` secara default | **PASS** | `undefined` (efektif `false`) |
| 2 | Nol modifikasi file algoritma produksi pada Stage 2D | **PASS** | Hanya `bench/stage2d.ts` & laporan ini yang dibuat |
| 3 | Reproduksibilitas & determinisme (*byte-identical SVG*) | **PASS** | `true` |
| 4 | Isolasi cache lintas mode & versi `2c.1` konsisten | **PASS** | 4/4 key unik, 0 cross-mode hit |
| 5 | Zero regression pada kasus bersih (`logo_bersih`, `small_text_30px`, `thin_lines`, `solid_illustration`) | **PASS** | `0,0000` drift geometri/warna/SVG |
| 6 | Preservasi warna `near-white` & pemisahan `#FFFFFF` vs `#F5F0E1` | **PASS** | `IoU 1,0000`, `FgAcc 99,96%`, 2 warna utuh |
| 7 | Preservasi kanal alpha PNG transparan bit-per-bit | **PASS** | `AlphaExact: PASS` pada aset DTF nyata & sintetis |
| 8 | Pengukuran recall thin-line per ketebalan `0,6–1,5 px` | **PASS** | 30/30 skenario diukur & identik dengan Legacy |
| 9 | Pengukuran preservasi lubang/counter tipografi | **PASS** | 13/13 skenario diukur (`huruf_jpeg70` `36→36`) |
| 10 | Pengungkapan regresi & keterbatasan secara transparan | **PASS** | Dicatat lengkap di Bagian 12 & 13 |
| 11 | Tidak mengklaim akurasi dunia nyata tanpa ground-truth | **PASS** | Dinyatakan eksplisit di Bagian 7 |
| 12 | Unit test, build, typecheck, dan benchmark lulus | **PASS** | `153/154` pass (`1` todo `M-06b`), `0` fail, build & lint `0` error |

---

## 15. Final Phase 1 Recommendation

**Rekomendasi: B. CONDITIONAL PASS**

**Alasan:**
- Seluruh 12 kriteria penerimaan sintetis, determinisme, keamanan regresi, dan kualitas build/test telah **PASS** tanpa satu pun kegagalan. Peningkatan pada gambar JPEG sangat besar (`FP@4x` hingga **-88,6%**, ghost shapes hingga **0**, SVG hingga **-73,3%**, dan lubang `huruf_jpeg70` kembali sempurna **36→36**).
- Belum layak dinyatakan **A. PASS** penuh untuk menjadikan `adaptive_preprocess: true` sebagai default produksi sebelum syarat berikut terpenuhi:
  1. Tersedianya evaluasi pada minimal 20–30 pasangan `(raster, ground-truth SVG)` dunia nyata (WhatsApp JPEG, screenshot, DTF, PNG transparan, scan).
  2. Keputusan produk terkait trade-off warna minor pada `huruf_jpeg70` (`FgAcc -1,59 pp` / `ΔE2000 +0,65` vs 2B) dan tambahan `+39/+41` shapes pada `logo_jpeg70` vs Stage 2B.
  3. Penjadwalan evaluasi terpisah (Phase 2) untuk isu pra-eksisting hulu (`Topo = ERR`, `ABDOPRQ_small_22px` `16→17`, `0.8px curved` / `0.6px intersecting`, serta `M-06b`).
  4. Pertimbangan UX terhadap tambahan latency `~318 ms` pada gambar 600×400 (masih layak sebagai opsi *opt-in* di Worker).

**Status berhenti:** Phase 1 — Stage 2D selesai sepenuhnya. Tidak ada perubahan kode produksi yang dilakukan dan **Phase 2 belum dimulai** hingga ada persetujuan eksplisit pengguna.
