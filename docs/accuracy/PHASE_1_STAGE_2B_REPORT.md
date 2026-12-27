# PHASE_1_STAGE_2B_REPORT.md — Adaptive Preprocessing (Stage 2B)

**Project:** Naysoft Tracing Vectori (`sofyan1196/Vectorist-`)  
**Stage:** Phase 1 — Stage 2B (Adaptive Preprocessing Only)  
**Date Recorded:** 2026-12-27  
**Status:** **SELESAI — Menunggu persetujuan eksplisit pengguna sebelum memulai Stage 2C.**  
**Scope Boundary:** Tidak ada perubahan pada `quantize.ts`, `planarGraph.ts`, `graphTopology.ts`, `curveSampling.ts`, `shapesAndExport.ts`, `validationMetrics.ts`, `svgRoundTrip.ts`, `flatCleanup.ts`, `thinRidges.ts`, `imageAnalysis.ts`, arsitektur ML, maupun UI. Jalur default (`adaptive_preprocess` tidak aktif) **100% legacy-safe**.

---

## 1. Files Created & Files Modified

### Files Created
- `src/engine/adaptivePreprocess.ts` — Engine preprocessing adaptif deterministik yang mengonsumsi `ImageAnalysisResult` dari Stage 2A (`src/engine/imageAnalysis.ts`).
- `src/engine/adaptivePreprocess.test.ts` — Suite 16 unit & regression tests (12 skenario wajib + flag-off parity, isolasi cache Stage 1, `shouldCancel`, determinisme).
- `bench/adaptive.ts` — Benchmark khusus Stage 2B membandingkan `legacy` vs `adaptive` (termasuk `logo_jpeg70`, `huruf_jpeg70`, `near_white_fg`, `small_text_30px`, `thin_lines`, `transparent_png`).
- `docs/accuracy/PHASE_1_STAGE_2B_REPORT.md` — Laporan ini.

### Files Modified (Minimal, Terkontrol)
- `src/engine/types.ts` — Menambah interface opsional `AdaptivePreprocessOptions`, `AdaptivePreprocessSummary`, field opsional `adaptive_preprocess` / `adaptive_options` pada `VectorizerConfig.processing`, dan field read-only `adaptivePreprocess` pada `VectorizeResult`.
- `src/engine/stageCache.ts` — Menambah field opsional `adaptiveReport` pada `Stage1CacheEntry` agar Stage 1 cache hit tetap membawa ringkasan diagnostik.
- `src/engine/preprocess.ts` — Menambah parameter opsional ke-7 (`adaptive?: PreprocessAdaptiveParams`) pada `preprocessRaster` yang mendelegasikan ke `adaptivePreprocessRaster` saat `enabled: true` dan melakukan fallback aman ke jalur legacy bila `usedLegacyFallback: true`. Jalur legacy `off/light/strong/flat` tidak berubah.
- `src/engine/vectorizer.ts` — Memasukkan `buildAdaptiveCacheKeySegment(...)` ke `s1Key`, meneruskan `adaptive` + `shouldCancel`, dan menyertakan `adaptivePreprocess` pada objek hasil saat aktif.
- *(Catatan)* `src/workers/vectorizer.worker.ts` sudah meneruskan `cachedSource.data` (non-mutated), `cache`, `sourceKey`, dan `shouldCancel: () => latestJobId !== msg.jobId` serta menangkap `JobCancelledError`, sehingga tidak memerlukan modifikasi kode.

---

## 2. Algoritma & Parameter Stage 2B

1. **Y-Guided YCbCr Chroma Ringing Cleanup (`applyAlphaSafeChromaCleanup`):**
   - Menghitung plane BT.601 `Y, Cb, Cr, A` (`Float32Array`, 16 byte/px total).
   - Smoothing kanal `Cb/Cr` dipandu oleh kesamaan luma `|dY|` dan bobot *quietness* (`1 / (1 + lapY * 0.25)`) sehingga halo kuning/sian JPEG 4:2:0 (`#FBFBF2`, `#F2FBFC`) kembali ke warna plateau sekitarnya tanpa memudarkan tepi berwarna tajam.
   - **Dilarang & tidak dilakukan:** *global clipping* terhadap putih atau abu-abu.
   - Piksel yang sudah konsisten (`deltaC < 0.45`) dilewati tanpa drift.
2. **Spatial Edge-Band Ringing Suppression (`applyEdgeBandRingingSuppression`):**
   - Membangun peta jarak Manhattan ke tepi kuat (`maxRgbDiff >= 75`, dibatasi `12 px`, 1 byte/px).
   - Bekerja **hanya** pada pita tepi (`1 <= edgeDist <= bandRadius`), tidak pernah menyentuh inti tepi kuat (`edgeDist === 0`) maupun interior datar yang jauh.
   - Melindungi patch datar seragam (mis. bentuk foreground near-white/krem asli dengan `localOsc === false && uniformSameRatio >= 0.72`).
   - Melindungi garis tipis & counter huruf melalui `buildThinDetailGuardMask`.
   - Menarik osilasi ringing kecil (`|dY| <= 22`, `dC <= 18`) ke plateau tenang lebih jauh dari tepi.
   - **Temuan Penting Saat Benchmark (`huruf_jpeg70`):** Menetralkan kroma pada teks JPEG **tanpa** menekan pita ringing luma menggabungkan halo warna-warni tipis menjadi satu klaster abu-abu near-white yang lebih besar di `quantize.ts` (sempat menaikkan ghost shapes `792 → 1,395`). Mengaktifkan `edge_band_ringing_suppress` (tetap dilindungi `thinGuard`) pada `SMALL_TEXT` ber-JPEG membalikkan hasil tersebut menjadi penurunan ghost shapes **`792 → 104` (-86.9%)** dan kenaikan `IoU`/`bF1`.
3. **8×8 DCT Block-Boundary Deblocking (`applyBlockBoundaryDeblock`):**
   - Filter 2-tap lemah mirip H.264 khusus batas `x % 8 === 0` dan `y % 8 === 0` untuk lonjakan kecil (`0.8..18`) dengan kedua sisi datar (`grad <= 10`).
   - Hanya dijalankan bila `blockiness >= 0.12` (dan dilewati pada `THIN_LINE_ART` / `DETAILED_ILLUSTRATION`).
4. **Alpha-Safe Handling (`alpha_safe_filter`):**
   - `sanitizeFullyTransparentRgb` mengenolkan RGB pada piksel `a === 0` agar warna tersembunyi tidak pernah bocor ke tepi terlihat.
   - `applyAlphaSafeBilateral` dan `applyAlphaSafeOutlierDespeckle` memakai *premultiplied alpha* + bobot alpha coverage dan *safe un-premultiply*.
   - Invarian akhir menyalin ulang seluruh byte alpha asli (`work[i + 3] = src[i + 3]`) sehingga transparansi & semi-transparansi tidak berubah satu bit pun.
5. **Thin-Detail & Counter Guard (`buildThinDetailGuardMask`):**
   - Melindungi stroke & celah selebar `1–2 px` di 4 sumbu (horizontal, vertikal, diagonal `45°/-45°`) dengan verifikasi kontinuitas sepanjang sumbu tegak lurus.
6. **Gate Artefak JPEG (`hasJpegArtifacts`):**
   - Diperketat agar `blockiness8x8` saja (mis. ilustrasi kotak grid sejajar kelipatan 8 tanpa ringing) **tidak** memicu smoothing pada `DETAILED_ILLUSTRATION` bersih.
   - Syarat aktif: `jpegScore >= 0.16 || edgeRingingRatio >= 0.10 || chromaRingingRatio >= 0.10 || nearWhiteHaloRatio >= 0.025 || (blockiness >= 0.22 && (edgeRingingRatio >= 0.04 || chromaRingingRatio >= 0.04 || jpegScore >= 0.12))`.

---

## 3. Feature Flags, Cache Isolation & Worker Cancellation

- **Feature flags (default legacy-safe):**
  - `config.processing.adaptive_preprocess` (`boolean`, default `false`).
  - `config.processing.adaptive_options`: `{ jpeg_cleanup?: boolean; alpha_safe_filter?: boolean; adaptive_denoise?: boolean }` (ketiganya default `true` saat `adaptive_preprocess: true`).
- **Cache key `s1Key` (`buildAdaptiveCacheKeySegment`):**
  - Saat nonaktif: `...|ap:0`.
  - Saat aktif: `...|ap:1|v:2b.1|jc:<0|1>|as:<0|1>|ad:<0|1>`.
  - Terbukti terisolasi di unit test #14: beralih legacy/adaptive membatalkan cache Stage 1; mengubah parameter hilir (`curve_error_tolerance`) tetap *cache hit* Stage 1 dan mempertahankan `adaptivePreprocess`.
- **Buffer safety & cancellation:**
  - `adaptivePreprocessRaster` selalu mengalokasikan buffer baru (`new Uint8ClampedArray(src)`); tidak pernah memutasi `cachedSource.data`.
  - Memeriksa `shouldCancel?.()` setiap 16 baris pada setiap loop filter berat dan melempar `JobCancelledError`.

---

## 4. Hasil Benchmark Stage 2B (`npx tsx bench/adaptive.ts`)

| Case | Mode | Profile | Colors | Shapes | Ghost# | GhostArea | FP@4x | IoU | Prec | Rec | bF1 | Chamfer | Haus | FgAcc | dE2000 | Topo | Hole(-/+) | SVG(KB) | Cubics | ms |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---:|---:|
| logo_jpeg70 (default) | legacy | - | 12 | 1442 | 565 | 1246 | 19445 | 0.9635 | 0.9709 | 0.9922 | 0.9267 | 0.80 | 60.7 | 95.08% | 1.68 | ERR | 0/2 | 872.8 | 3856 | 1586 |
| logo_jpeg70 (default) | **adaptive** | SOLID_ILLUSTRATION | **8** | **379** | **0** | **0** | **5605** | **0.9837** | **0.9914** | 0.9922 | **0.9767** | **0.25** | **5.0** | **95.30%** | **1.22** | ERR | 0/1 | **257.5** | **1023** | 1837 |
| logo_jpeg70 (high_fidelity) | legacy | - | 15 | 1740 | 701 | 2401 | 40211 | 0.9352 | 0.9416 | 0.9928 | 0.8872 | 1.53 | 67.8 | 95.06% | 1.77 | ERR | 0/3 | 1277.5 | 5646 | 1775 |
| logo_jpeg70 (high_fidelity) | **adaptive** | SOLID_ILLUSTRATION | **9** | **390** | **0** | **0** | **4695** | **0.9854** | **0.9928** | 0.9925 | **0.9810** | **0.22** | **5.0** | **95.31%** | **1.20** | ERR | **0/0** | **314.3** | **1290** | **1561** |
| logo_bersih (default) | legacy | - | 5 | 76 | 0 | 0 | 4005 | 0.9886 | 0.9939 | 0.9947 | 0.9896 | 0.16 | 7.8 | 98.02% | 0.48 | ERR | 0/0 | 74.7 | 404 | 1024 |
| logo_bersih (default) | **adaptive** | CLEAN_LOGO | 5 | 76 | 0 | 0 | 4005 | 0.9886 | 0.9939 | 0.9947 | 0.9896 | 0.16 | 7.8 | 98.02% | 0.48 | ERR | 0/0 | 74.7 | 404 | 751 |
| huruf_jpeg70 (default) | legacy | - | 6 | 1641 | 792 | 1134 | 14184 | 0.9089 | 0.9432 | 0.9615 | 0.9401 | 0.58 | 48.1 | 89.37% | 3.65 | ERR | 0/9 | 777.0 | 3012 | 1421 |
| huruf_jpeg70 (default) | **adaptive** | SMALL_TEXT | **5** | **853** | **104** | **370** | **11858** | **0.9216** | **0.9523** | **0.9663** | **0.9622** | **0.33** | **21.0** | **90.07%** | **3.20** | ERR | 0/5 | **465.4** | **1670** | 1507 |
| near_white_fg (high_fidelity) | legacy/adaptive | CLEAN_LOGO | 5 | 5 | 0 | 0 | 81 | 1.0000 | 1.0000 | 1.0000 | 1.0000 | 0.02 | 1.0 | 99.96% | 0.01 | OK | 0/0 | 2.4 | 0 | 472/613 |
| small_text_30px (default) | legacy/adaptive | SMALL_TEXT | 2 | 24 | 0 | 0 | 1686 | 0.9112 | 0.9464 | 0.9608 | 0.9888 | 0.21 | 5.1 | 85.92% | 3.86 | OK | 0/0 | 20.5 | 119 | 565/452 |
| thin_lines (default) | legacy/adaptive | THIN_LINE_ART | 2 | 4 | 0 | 0 | 918 | 0.9625 | 0.9747 | 0.9871 | 0.9999 | 0.04 | 2.0 | 70.20% | 3.53 | OK | 0/0 | 3.0 | 4 | 408/373 |
| transparent_png (default) | legacy/adaptive | TRANSPARENT_ARTWORK | 3 | 3 | 0 | 0 | 30 | 0.9990 | 1.0000 | 0.9990 | 0.9623 | 0.18 | 3.0 | 99.60% | 0.15 | OK | 0/0 | 1.1 | 0 | 412/520 |

### Sorotan Peningkatan Utama
- **`logo_jpeg70 (high_fidelity)`:** Ghost shapes **`701 → 0` (-100%)**, FP@4× **`40,211 → 4,695` (-88.3%)**, total shapes **`1,740 → 390` (-77.6%)**, extra holes **`3 → 0`**, IoU **`0.9352 → 0.9854` (+0.0502)**, bF1 **`0.8872 → 0.9810` (+0.0938)**, Chamfer **`1.53 → 0.22 px` (-85.6%)**, Hausdorff **`67.8 → 5.0 px` (-92.6%)**, SVG **`1,277.5 → 314.3 KB` (-75.4%)**, waktu **`1,775 → 1,561 ms`**.
- **`logo_jpeg70 (default)`:** Ghost shapes **`565 → 0` (-100%)**, FP@4× **`19,445 → 5,605` (-71.2%)**, IoU **`0.9635 → 0.9837`**, bF1 **`0.9267 → 0.9767`**, SVG **`872.8 → 257.5 KB` (-70.5%)**.
- **`huruf_jpeg70 (default)`:** Ghost shapes **`792 → 104` (-86.9%)**, ghost area **`1,134 → 370 px` (-67.4%)**, shapes **`1,641 → 853` (-48.0%)**, IoU **`0.9089 → 0.9216`**, bF1 **`0.9401 → 0.9622`**, SVG **`777.0 → 465.4 KB` (-40.1%)**, extra holes **`9 → 5`**.
- **Kasus bersih & negatif:** `logo_bersih`, `near_white_fg`, `small_text_30px`, `thin_lines`, dan `transparent_png` mempertahankan metrik identik sempurna terhadap legacy.

---

## 5. Hasil Verifikasi Suite & Baseline Legacy

- **`npx tsx --test src/engine/*.test.ts`:** **`140 tests | 139 pass | 0 fail | 1 todo`** (`M-06b` pre-existing, durasi ~`16.0 s`) — 0 regresi.
- **`npx tsx bench/run.ts` (legacy default):** Seluruh 4 kasus (`Lingkaran + bintang`, `Bingkai rounded rect`, `Teks 30 px`, `Garis miring 0.6 / 1 / 2 px`) identik dengan baseline (`Topo Valid = true`, putih `#FFFFFF` vs krem `#F5F0E1` tetap 2 warna pada `default` dan `high_fidelity`).
- **`npx tsx bench/quality.ts` (legacy default):** Rata-rata **`IoU=0.956 | P=0.970 | R=0.984 | bF1=0.924 | Chamfer=0.53px | fgAcc=94.83% | meanFgDE=1.86 | legacy=6.06%`** — identik persis dengan baseline Phase 0.2.
- **`npm run lint` (`tsc --noEmit`) & `npm run build` (`vite build`):** Dicatat pada eksekusi akhir.

---

## 6. Keterbatasan & Temuan Terbuka (Jujur)

1. **`logo_jpeg70` terklasifikasi sebagai `SOLID_ILLUSTRATION` oleh Stage 2A:** Artefak JPEG menaikkan `estimatedColorCount` melampaui ambang `CLEAN_LOGO`/`JPEG_LOGO`, namun gate `hasJpegArtifacts` pada Stage 2B tetap memicu pembersihan YCbCr + ringing band dengan hasil optimal. Kalibrasi klasifikasi Stage 2A tidak diubah di Stage 2B sesuai batasan scope.
2. **`Topo = ERR` pada `logo_jpeg70`, `logo_bersih`, dan `huruf_jpeg70`:** Bersumber dari pemeriksaan topologi internal `evaluateReconstructionAccuracy` (pre-existing pada jalur legacy juga — `logo_bersih` sama-sama `ERR` pada legacy & adaptive). Tidak dimodifikasi karena `validationMetrics.ts` dan `planarGraph.ts` dilarang diubah di Stage 2B.
3. **`huruf_jpeg70` masih menyisakan `104` ghost shapes (turun dari `792`):** Sisa ringing di dalam counter huruf yang sangat sempit sengaja dibiarkan terlindungi oleh `thinGuard` agar lubang huruf tidak tertutup. Stage 2C dapat meninjau *hole-aware* & *selective AA reconstruction* lebih lanjut.
4. **Feature flag default masih `false`:** Belum diaktifkan otomatis di UI/preset produksi sampai Stage 2C/2D disetujui dan diuji pada korpus gambar dunia nyata yang lebih luas.
5. **Belum ada uji `bench/quality.ts` pada aset JPEG real-world kamera/DTF:** Validasi Stage 2B berbasis Sharp-encoded JPEG70 & test sintetis.
