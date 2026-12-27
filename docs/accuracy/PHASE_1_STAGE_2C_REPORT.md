# PHASE 1 — STAGE 2C REPORT: Selective Reconstruction & Detail Preservation

**Project:** Naysoft Tracing Vectori (`sofyan1196/Vectorist-`)  
**Status:** Selesai — menunggu persetujuan eksplisit sebelum Stage 2D  
**Default Feature Flag:** `config.processing.adaptive_preprocess = false` (tetap *opt-in*, *legacy-safe*)

---

## 1. Ringkasan Eksekutif

Stage 2C mengintegrasikan modul rekonstruksi selektif dan perlindungan detail langsung ke dalam pipeline adaptif tunggal `src/engine/adaptivePreprocess.ts` (versi cache dinaikkan dari `2b.1` ke `2c.1`). Tidak ada pipeline kedua yang dibuat dan tidak ada file terlarang (`quantize.ts`, `planarGraph.ts`, `graphTopology.ts`, `curveSampling.ts`, `shapesAndExport.ts`, `validationMetrics.ts`, `svgRoundTrip.ts`, `imageAnalysis.ts`, `vectorizer.worker.ts`, `thinRidges.ts`) yang dimodifikasi.

Capaian utama terukur:
- **`huruf_jpeg70`:** Ghost shapes turun dari **792 (legacy) → 104 (Stage 2B) → 0 (Stage 2C)**, area ghost **1.134 px → 370 px → 0 px**, extra holes **`+9` → `+5` → `+0` (36 → 36 sempurna)**, false-positive pixels @4× **14.184 → 11.858 → 7.623**, IoU naik **0,9089 → 0,9216 → 0,9344**, ukuran SVG turun **777,0 KB → 465,4 KB → 430,5 KB**.
- **`logo_jpeg70` (default & high_fidelity):** Tetap **0 ghost shapes**, `FP@4x` lebih rendah daripada Stage 2B (**5.605 → 5.489** default; **4.695 → 4.571** high_fidelity), IoU naik (**0,9837 → 0,9840**; **0,9854 → 0,9857**), Chamfer turun (**0,25 → 0,24**; **0,22 → 0,21**), `ΔE2000` membaik (**1,22 → 1,21**; **1,20 → 1,19**).
- **`solid_illustration` (`stage2c+sharp`):** `shapes` turun **26 (legacy) → 18 (2B) → 16 (2C+sharp)**, `FP@4x` turun **558 → 397 → 218**, `bF1` naik **0,9887 → 0,9915 → 0,9932**, SVG turun **14,6 → 9,3 → 8,4 KB**.
- **Kasus bersih & proteksi DTF (`logo_bersih`, `near_white_fg`, `small_text_30px`, `thin_lines`, `transparent_png`, `detailed_mascot`):** Tidak ada regresi pada mode `stage2c` (bit-identik dengan legacy/2B). `thin_lines` mempertahankan Thin-Line Recall **93,02%** dan `stage2c+sharp` menurunkan `FP@4x` (**3.323 → 3.274**).
- **Regresi/trade-off yang dicatat jujur:** Lihat Bagian 7.

---

## 2. File yang Dibuat dan Dimodifikasi

**Dibuat:**
- `bench/stage2c.ts` — Benchmark 10 kategori membandingkan `legacy`, `stage2b`, `stage2c`, dan `stage2c+sharp`.
- `src/engine/stage2c.test.ts` — 14 unit & regression test Stage 2C (0,6/1,0/1,5 px diagonal, small typography, O/B & A/R, narrow 2 px counter, JPEG lettering, clean logo, near-white foreground, transparent/semi-transparent PNG, detailed mascot, `[min3x3, max3x3]` sharpening invariant, determinism, cancellation, dan cache isolation).
- `docs/accuracy/PHASE_1_STAGE_2C_REPORT.md` — Laporan ini.

**Dimodifikasi (minimal & terisolasi):**
- `src/engine/types.ts` — Menambahkan flag dan parameter Stage 2C opsional pada `AdaptivePreprocessOptions`.
- `src/engine/adaptivePreprocess.ts` — Menambahkan fungsi Stage 2C, pemisahan guard `baseThinGuard` vs `thinGuard`, adaptasi 9 profil, bump versi `ADAPTIVE_PREPROCESS_VERSION = '2c.1'`, dan perluasan `buildAdaptiveCacheKeySegment(...)`.

**Tidak diubah (read-only):** `quantize.ts`, `planarGraph.ts`, `graphTopology.ts`, `curveSampling.ts`, `shapesAndExport.ts`, `validationMetrics.ts`, `svgRoundTrip.ts`, `imageAnalysis.ts`, `vectorizer.worker.ts`, `thinRidges.ts`, arsitektur ML, dan komponen UI.

---

## 3. Arsitektur Algoritma Stage 2C

### 3.1 Selective Anti-Aliasing Reconstruction (`applySelectiveAaReconstruction`)
- Bekerja hanya pada piksel transisi monotonik sejati (`rangeY >= minPlateauContrast`, `cy` di dalam `[minY+5, maxY-5]`).
- **Sharp-corner guard:** Mengukur isotropi gradien ortogonal dan diagonal; piksel sudut tajam (L-corner, serif, ujung lancip) dilewati agar sudut tidak tumpul.
- **Ringing vs blur check:** Memerlukan stabilitas sepanjang arah tangen pada kedua sisi anchor (`p1`, `p2`) dan menolak overshoot/undershoot non-monotonik khas JPEG.
- **Tanpa warna palsu:** Titik direkonstruksi dengan proyeksi ketat ke segmen warna nyata `p1 <-> p2`, disertai *soft-S tightening* ringan hanya di dalam `[0.08, 0.92]`.
- **Clamp ketat:** Hasil di-clamp per channel ke `[min3x3, max3x3]`, dan perubahan `< 3` L1 diabaikan agar tepi bersih tidak berubah.
- Dilewati otomatis untuk `CLEAN_LOGO`, `THIN_LINE_ART`, `UNKNOWN`, dan saat `confidence < minConfidence`.

### 3.2 Edge-Aware Sharpening (`applyEdgeAwareSharpening`)
- Diaktifkan secara eksplisit melalui feature flag `edge_sharpen` (default `false`).
- Parameter terkontrol (dinormalisasi aman oleh `clampRange`):
  - `sharpening_strength` (`0..1`, default `0.3`)
  - `edge_threshold` (`0..120`, default `18`)
  - `halo_protection` (`0..1`, default `0.85`)
  - `max_deviation` (`0..64`, default `16`)
- Menggunakan residual unsharp 3×3 Gaussian dalam ruang RGB premultiplied (alpha-safe), diredam oleh estimasi risiko ringing (`lapY` tetangga) dan `thinGuard` (`0.35×` agar stroke tidak menebal berlebih).
- **Invarian keras:** Setiap kanal RGB hasil di-clamp ke `[-max_deviation, +max_deviation]` **dan** secara matematis dikunci ke `[min3x3, max3x3]` dari tetangga yang terlihat — overshoot/halo baru di luar rentang lokal mustahil terbentuk.
- Alpha asli disalin ulang bit-per-bit di akhir pipeline.

### 3.3 Thin-Detail Preservation (`buildEnhancedThinDetailMask`)
- Mengacu pada konsep `thinRidges.ts` tanpa memodifikasi file tersebut.
- Memperluas `buildThinDetailGuardMask` Stage 2B dengan:
  1. Deteksi ridge AA tipis 0,6–1,5 px (kontras L1 `>= 30`, dengan syarat kontinuitas tangen agar speck noise terisolasi tidak ikut terkunci).
  2. Deteksi detail pendek `< 10 px` (kilau mata, garis mulut, ujung serif, diakritik) yang memiliki `1..5` tetangga serupa di 3×3 dan kontras tinggi terhadap cincin 5×5 luar.
  3. Perhitungan premultiplied alpha + selisih alpha sehingga garis tipis pada PNG transparan (`alpha < 220`) tetap terlindungi.
- **Temuan krusial dari ablasi Stage 2C:** Awalnya, memakai `enhancedThinGuard` langsung di dalam tahap *ringing suppression* Stage 2B menyebabkan speck ringing JPEG ikut terlindungi pada `logo_jpeg70` (shapes membengkak `379 → 582`). Memisahkan **`baseThinGuard`** (Stage 2B) untuk tahap *chroma/ringing cleanup* dan **`thinGuard`** (enhanced Stage 2C) untuk *denoising, AA reconstruction,* dan *sharpening* menyelesaikan lonjakan tersebut sekaligus tetap melindungi detail tipis.

### 3.4 Hole & Letter-Counter Preservation (`buildHoleCounterGuardMask` & `applyCounterInteriorRingingCleanup`)
- Memindai secara terbatas (ray-probe 4 arah kardinal, radius `16` px atau `22` px untuk `LARGE_TYPOGRAPHY`, tanpa flood-fill berat) untuk mendeteksi interior kontras tertutup (`A, B, D, O, P, R, Q`) dan celah sempit antar-stroke.
- `holeGuard` digabungkan ke `smoothingGuard` sehingga denoising, AA, dan sharpening tidak menutup lubang huruf.
- Untuk tipografi/logo JPEG, `applyCounterInteriorRingingCleanup` menargetkan **hanya** piksel ringing terang yang terperangkap di dalam `holeGuard` (jarak luma `1.5..40` dari plateau latar belakang putih tenang, chroma `<= 18`), lalu melonggarkannya kembali ke warna plateau latar tanpa menyentuh tinta gelap stroke. Langkah inilah yang menghapus sisa **104 ghost shapes** dan **5 extra holes** pada `huruf_jpeg70`.

---

## 4. Feature Flags & Kompatibilitas Cache

Semua flag berada di `config.processing.adaptive_options` (hanya aktif bila `adaptive_preprocess: true`):

| Flag / Parameter | Tipe | Default | Keterangan |
|---|---|---|---|
| `aa_reconstruct` | `boolean` | `true` | Rekonstruksi tepi AA selektif |
| `edge_sharpen` | `boolean` | `false` | Sharpening selektif (*opt-in* wajib) |
| `thin_detail_preserve` | `boolean` | `true` | Guard detail tipis 0,6–1,5 px & `< 10 px` |
| `hole_preserve` | `boolean` | `true` | Guard counter/lubang + cleanup ringing counter JPEG |
| `sharpening_strength` | `number` | `0.3` | Clamped `[0, 1]` |
| `edge_threshold` | `number` | `18` | Clamped `[0, 120]` |
| `halo_protection` | `number` | `0.85` | Clamped `[0, 1]` |
| `max_deviation` | `number` | `16` | Clamped `[0, 64]` + clamp keras `[min3x3, max3x3]` |

`ADAPTIVE_PREPROCESS_VERSION` dinaikkan ke **`2c.1`**, dan `buildAdaptiveCacheKeySegment(...)` meng-encode seluruh flag dan keempat parameter numerik sharpening (dibulatkan 3 desimal) sehingga cache Stage 1 tidak pernah bertabrakan saat flag/parameter berubah. Pengujian membuktikan 9 kombinasi flag/parameter menghasilkan 9 cache key unik.

---

## 5. Adaptasi 9 Profil Stage 2A

- **`CLEAN_LOGO`:** Minimal (0 piksel dimodifikasi; AA & sharpening dilewati).
- **`JPEG_LOGO`:** Cleanup Stage 2B + `hole_counter_guard_2c` + `counter_interior_ringing_cleanup` + AA selektif (`strength 0.52`).
- **`SMALL_TEXT`:** `thin_detail_guard_2c` + `hole_counter_guard_2c` + cleanup ringing counter saat JPEG + AA konservatif (`0.38` hanya jika JPEG).
- **`LARGE_TYPOGRAPHY`:** Radius counter `22` px + guard sudut kuat + AA selektif (`0.48` JPEG / `0.28` bersih).
- **`SOLID_ILLUSTRATION`:** Warna & geometri datar terjaga; AA selektif hanya jika artefak JPEG terdeteksi.
- **`DETAILED_ILLUSTRATION`:** Proteksi detail kecil `< 10 px`; AA sangat konservatif (`0.22`) hanya bila JPEG/noisy; sharpening `0.55×`.
- **`THIN_LINE_ART`:** Proteksi 0,6–1,5 px & diagonal; tanpa smoothing (0 piksel dimodifikasi pada `stage2c`).
- **`TRANSPARENT_ARTWORK`:** Sanitasi RGB alpha=0 + premultiplied alpha + delegasi logika ke `secondaryProfile`; alpha asli bit-identik.
- **`UNKNOWN`:** *Legacy safe passthrough* jika confidence `< 0.35` dan tanpa sinyal noise/JPEG kuat; tidak pernah memaksa AA atau sharpening.

---

## 6. Hasil Benchmark 10 Kategori (`npx tsx bench/stage2c.ts`)

| Case | Mode | Profile | Col | Shp | Ghost# | GhArea | FP@4x | IoU | Prec | Rec | bF1 | Chamf | Haus | FgAcc | dE2000 | Topo | Holes (ref→rec -/+) | ThinRec | SVG (KB) | ms |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---:|---:|
| logo_jpeg70 | legacy | - | 12 | 1442 | 565 | 1246 | 19445 | 0.9635 | 0.9709 | 0.9922 | 0.9267 | 0.80 | 60.7 | 95.08% | 1.68 | ERR | 21→23 (-0/+2) | - | 872.8 | 2834 |
| logo_jpeg70 | stage2b | SOLID_ILLUSTRATION | 8 | 379 | 0 | 0 | 5605 | 0.9837 | 0.9914 | 0.9922 | 0.9767 | 0.25 | 5.0 | 95.30% | 1.22 | ERR | 21→22 (-0/+1) | - | 257.5 | 2372 |
| logo_jpeg70 | stage2c | SOLID_ILLUSTRATION | 8 | 418 | 0 | 0 | 5489 | 0.9840 | 0.9916 | 0.9923 | 0.9759 | 0.24 | 5.4 | 95.30% | 1.21 | ERR | 21→23 (-0/+2) | - | 276.5 | 1874 |
| logo_jpeg70 | stage2c+sharp | SOLID_ILLUSTRATION | 8 | 422 | 0 | 0 | 5246 | 0.9841 | 0.9920 | 0.9920 | 0.9745 | 0.25 | 5.4 | 95.30% | 1.21 | ERR | 21→23 (-0/+2) | - | 282.5 | 1594 |
| logo_jpeg70 high_fidelity | legacy | - | 15 | 1740 | 701 | 2401 | 40211 | 0.9352 | 0.9416 | 0.9928 | 0.8872 | 1.53 | 67.8 | 95.06% | 1.77 | ERR | 21→24 (-0/+3) | - | 1277.5 | 1436 |
| logo_jpeg70 high_fidelity | stage2b | SOLID_ILLUSTRATION | 9 | 390 | 0 | 0 | 4695 | 0.9854 | 0.9928 | 0.9925 | 0.9810 | 0.22 | 5.0 | 95.31% | 1.20 | ERR | 21→21 (-0/+0) | - | 314.3 | 1673 |
| logo_jpeg70 high_fidelity | stage2c | SOLID_ILLUSTRATION | 9 | 431 | 0 | 0 | 4571 | 0.9857 | 0.9930 | 0.9927 | 0.9809 | 0.21 | 5.1 | 95.31% | 1.19 | ERR | 21→21 (-0/+0) | - | 340.7 | 1627 |
| logo_jpeg70 high_fidelity | stage2c+sharp | SOLID_ILLUSTRATION | 9 | 435 | 0 | 0 | 4652 | 0.9857 | 0.9929 | 0.9927 | 0.9794 | 0.22 | 5.1 | 95.31% | 1.20 | ERR | 21→21 (-0/+0) | - | 345.4 | 1409 |
| huruf_jpeg70 | legacy | - | 6 | 1641 | 792 | 1134 | 14184 | 0.9089 | 0.9432 | 0.9615 | 0.9401 | 0.58 | 48.1 | 89.37% | 3.65 | ERR | 36→45 (-0/+9) | - | 777.0 | 1388 |
| huruf_jpeg70 | stage2b | SMALL_TEXT | 5 | 853 | 104 | 370 | 11858 | 0.9216 | 0.9523 | 0.9663 | 0.9622 | 0.33 | 21.0 | 90.07% | 3.20 | ERR | 36→41 (-0/+5) | - | 465.4 | 1258 |
| huruf_jpeg70 | stage2c | SMALL_TEXT | 4 | 743 | 0 | 0 | 7623 | 0.9344 | 0.9687 | 0.9635 | 0.9606 | 0.33 | 21.0 | 88.48% | 3.85 | ERR | 36→36 (-0/+0) | - | 430.5 | 1843 |
| huruf_jpeg70 | stage2c+sharp | SMALL_TEXT | 4 | 742 | 0 | 0 | 7619 | 0.9344 | 0.9687 | 0.9635 | 0.9607 | 0.33 | 21.0 | 88.47% | 3.85 | ERR | 36→36 (-0/+0) | - | 429.7 | 1405 |
| small_text_30px | legacy | - | 3 | 52 | 0 | 0 | 2863 | 0.9083 | 0.9459 | 0.9581 | 0.9875 | 0.20 | 6.0 | 84.11% | 4.57 | ERR | 20→20 (-0/+0) | - | 43.1 | 523 |
| small_text_30px | stage2b | SMALL_TEXT | 3 | 52 | 0 | 0 | 2863 | 0.9083 | 0.9459 | 0.9581 | 0.9875 | 0.20 | 6.0 | 84.11% | 4.57 | ERR | 20→20 (-0/+0) | - | 43.1 | 426 |
| small_text_30px | stage2c | SMALL_TEXT | 3 | 52 | 0 | 0 | 2863 | 0.9083 | 0.9459 | 0.9581 | 0.9875 | 0.20 | 6.0 | 84.11% | 4.57 | ERR | 20→20 (-0/+0) | - | 43.1 | 904 |
| small_text_30px | stage2c+sharp | SMALL_TEXT | 3 | 52 | 0 | 0 | 2846 | 0.9088 | 0.9462 | 0.9584 | 0.9874 | 0.20 | 6.0 | 84.17% | 4.55 | ERR | 20→20 (-0/+0) | - | 43.5 | 626 |
| thin_lines | legacy | - | 4 | 6 | 0 | 0 | 3323 | 0.8587 | 0.9178 | 0.9302 | 0.9922 | 0.14 | 2.2 | 50.97% | 9.45 | OK | 0→0 (-0/+0) | 93.02% | 2.0 | 496 |
| thin_lines | stage2b | THIN_LINE_ART | 4 | 6 | 0 | 0 | 3323 | 0.8587 | 0.9178 | 0.9302 | 0.9922 | 0.14 | 2.2 | 50.97% | 9.45 | OK | 0→0 (-0/+0) | 93.02% | 2.0 | 364 |
| thin_lines | stage2c | THIN_LINE_ART | 4 | 6 | 0 | 0 | 3323 | 0.8587 | 0.9178 | 0.9302 | 0.9922 | 0.14 | 2.2 | 50.97% | 9.45 | OK | 0→0 (-0/+0) | 93.02% | 2.0 | 814 |
| thin_lines | stage2c+sharp | THIN_LINE_ART | 4 | 6 | 0 | 0 | 3274 | 0.8597 | 0.9190 | 0.9302 | 0.9922 | 0.14 | 2.2 | 50.97% | 9.44 | OK | 0→0 (-0/+0) | 93.02% | 2.0 | 557 |
| logo_bersih | legacy / 2b / 2c / 2c+sharp | CLEAN_LOGO | 5 | 76 | 0 | 0 | 4005 | 0.9886 | 0.9939 | 0.9947 | 0.9896 | 0.16 | 7.8 | 98.02% | 0.48 | ERR | 21→21 (-0/+0) | - | 74.7 | 463–882 |
| near_white_fg | legacy / 2b / 2c / 2c+sharp | CLEAN_LOGO | 5 | 5 | 0 | 0 | 81 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 0.02 | 1.0 | 99.96% | 0.01 | OK | 0→0 (-0/+0) | - | 2.4 | 379–901 |
| transparent_png | legacy / 2b / 2c / 2c+sharp | TRANSPARENT_ARTWORK | 3 | 3 | 0 | 0 | 30 | 0.9990 | 1.0000 | 0.9990 | 0.9623 | 0.18 | 3.0 | 99.60% | 0.15 | OK | 0→0 (-0/+0) | - | 1.1 | 272–552 |
| detailed_mascot | legacy / 2b / 2c / 2c+sharp | CLEAN_LOGO | 11 | 194 | 50 | 291 | 2866 | 0.9946 | 0.9965 | 0.9981 | 0.9793 | 0.22 | 5.4 | 96.51% | 0.94 | OK | 7→8 (-0/+1) | - | 119.7 | 311–578 |
| solid_illustration | legacy | - | 10 | 26 | 0 | 0 | 558 | 0.9998 | 0.9999 | 0.9999 | 0.9887 | 0.07 | 7.0 | 99.94% | 0.01 | OK | 1→1 (-0/+0) | - | 14.6 | 184 |
| solid_illustration | stage2b | SOLID_ILLUSTRATION | 10 | 18 | 0 | 0 | 397 | 0.9998 | 0.9999 | 0.9999 | 0.9915 | 0.06 | 6.0 | 99.94% | 0.01 | OK | 1→1 (-0/+0) | - | 9.3 | 415 |
| solid_illustration | stage2c | SOLID_ILLUSTRATION | 10 | 18 | 0 | 0 | 397 | 0.9998 | 0.9999 | 0.9999 | 0.9915 | 0.06 | 6.0 | 99.94% | 0.01 | OK | 1→1 (-0/+0) | - | 9.4 | 607 |
| solid_illustration | stage2c+sharp | SOLID_ILLUSTRATION | 10 | 16 | 0 | 0 | 218 | 0.9998 | 0.9999 | 0.9999 | 0.9932 | 0.06 | 6.0 | 99.95% | 0.01 | OK | 1→1 (-0/+0) | - | 8.4 | 678 |

---

## 7. Analisis Regresi & Keterbatasan (Jujur & Transparan)

1. **`huruf_jpeg70` akurasi warna tepi (`FgAcc` & `dE2000`):** `stage2c` menurunkan `FgAcc` dari `90.07%` (Stage 2B) menjadi `88.48%` dan menaikkan `dE2000` dari `3.20` ke `3.85`. Penyebabnya: saat cluster warna ke-5 (halo near-white) hilang bersih (ghosts `104 → 0`, holes `+5 → +0`), piksel AA tipis di pinggir huruf terserap ke 4 warna tinta/latar murni. Secara geometri (`IoU 0.9216 → 0.9344`, `FP@4x 11858 → 7623`, `holes 41 → 36`, `SVG 465.4 → 430.5 KB`) hasilnya jauh lebih bersih, namun ada trade-off `~1.6%` pada toleransi warna AA tepi.
2. **`logo_jpeg70` jumlah shape & ukuran SVG dibanding Stage 2B:** `stage2c` masih memiliki sedikit lebih banyak shape dibanding Stage 2B (`379 → 418` default, `257.5 → 276.5 KB`; `390 → 431` high_fidelity, `314.3 → 340.7 KB`) akibat proteksi ekstra dari `hole_counter_guard_2c` dan `thin_detail_guard_2c` pada bilateral denoising di beberapa sudut tepi JPEG, meskipun keduanya tetap jauh lebih baik dibanding legacy (`1.442` / `872.8 KB` dan `1.740` / `1.277.5 KB`).
3. **`detailed_mascot` sintetis terklasifikasi `CLEAN_LOGO`:** Karena SVG maskot bersih hanya memiliki 11 warna datar tajam tanpa noise/JPEG, Stage 2A mengklasifikasikannya `CLEAN_LOGO` sehingga Stage 2C melewatinya tanpa modifikasi (50 ghost pada benchmark berasal dari antialiasing warna terang di tepi oval/telinga yang dihasilkan oleh `quantize.ts`, bukan preprocessing).
4. **Status `Topo = ERR` pra-eksisting:** Pada `logo_jpeg70`, `huruf_jpeg70`, `small_text_30px`, dan `logo_bersih`, `Topo = ERR` muncul identik pada `legacy`, `stage2b`, `stage2c`, dan `stage2c+sharp` (diagnostik dari `evaluateReconstructionAccuracy` di `validationMetrics.ts`, tidak diubah sesuai batasan scope).
5. **Validasi sintetis vs foto/scan nyata:** Semua angka di atas berasal dari benchmark sintetis (`sharp` SVG/JPEG). Kinerja pada foto cetak DTF nyata, scan kertas bertekstur, atau kompresi JPEG berat/berulang masih memerlukan evaluasi dataset nyata di tahap berikutnya.
6. **Overhead waktu preprocessing:** Penambahan `buildEnhancedThinDetailMask` dan `buildHoleCounterGuardMask` menambah waktu pemrosesan ~100–400 ms pada kanvas 600×400 (tidak mengubah alokasi buffer besar dan tetap menghormati `shouldCancel`).

---

## 8. Verifikasi Akhir

- `npx tsx --test src/engine/*.test.ts` → **154 tests | 153 pass | 0 fail | 1 todo** (`M-06b` pra-eksisting)
- `npx tsx --test src/engine/stage2c.test.ts src/engine/adaptivePreprocess.test.ts` → **30/30 pass**
- `npx tsx bench/run.ts` → PASS (exit 0)
- `npx tsx bench/quality.ts` → PASS (`RATA-RATA: legacy=6.06% | IoU=0.956 | P=0.970 | R=0.984 | bF1=0.924 | Chamfer=0.53px | fgAcc=94.83% | meanFgDE=1.86`, identik dengan baseline Phase 0.2)
- `npx tsx bench/adaptive.ts` → PASS (exit 0)
- `npx tsx bench/stage2c.ts` → PASS (exit 0)
- `npm run build` (`compile_applet`) & `npm run lint` (`lint_applet`) → dijalankan bersama pada pengecekan akhir.

---

**Stage 2C selesai.** Pipeline berhenti di sini dan menunggu persetujuan eksplisit pengguna sebelum memulai Stage 2D.
