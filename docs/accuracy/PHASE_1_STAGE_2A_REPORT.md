# PHASE_1_STAGE_2A_REPORT.md — Adaptive Image Analysis (Stage 2A)

**Project:** Naysoft Tracing Vectori (`sofyan1196/Vectorist-`)  
**Stage:** Phase 1 — Stage 2A (Adaptive Image Analysis Only)  
**Date Recorded:** 2026-12-27  
**Status:** **SELESAI — Menunggu persetujuan pengguna sebelum memulai Stage 2B.**  
**Scope Boundary:** Modul ini hanya menganalisis gambar raster secara *read-only*. Tidak ada perubahan pada pipeline tracing, preprocessing lama, kuantisasi, planar graph, curve fitting, export, ML, maupun UI.

---

## 1. Files Created & Files Modified

### Files Created
- `src/engine/imageAnalysis.ts` — Modul analisis gambar raster deterministik (*read-only*, RGB & RGBA, 9 profil klasifikasi, confidence scoring kontinu & alasan klasifikasi).
- `src/engine/imageAnalysis.test.ts` — Suite 16 unit test deterministik yang mencakup 15 skenario wajib + 1 test tambahan gambar kosong/seragam.
- `docs/accuracy/PHASE_1_STAGE_2A_REPORT.md` — Laporan ini.

### Files Modified
- **Tidak ada** file kode produksi maupun file test lama yang dimodifikasi pada Stage 2A.
- File terlarang (`preprocess.ts`, `quantize.ts`, `planarGraph.ts`, `graphTopology.ts`, `curveSampling.ts`, `shapesAndExport.ts`, `validationMetrics.ts`, `svgRoundTrip.ts`, `vectorizer.ts`, `vectorizer.worker.ts`) **100% tidak disentuh**.

---

## 2. Output TypeScript (`ImageAnalysisResult`)

`analyzeImage(data, width, height, options?)` mengembalikan objek `ImageAnalysisResult` yang memuat seluruh field wajib serta flag `isValid`:

- `isValid` (`boolean`) — `false` untuk input kosong, dimensi invalid/non-integer/<=0, atau panjang buffer tidak cocok RGB/RGBA.
- `dimensions` — `width`, `height`, `pixelCount`, `aspectRatio`, `channels` (`0 | 3 | 4`), `maxDimension`, `isLowResolution` (`< 160 px`), `sampleStep`, `sampledPixelCount`.
- `colorStatistics` — `estimatedColorCount`, `quantizedColorBins`, `dominantColorCoverage`, `borderUniformity`, `foregroundBackgroundContrast`, `borderColor`, `meanSaturation`, `highSaturationRatio`, `darkInkRatio`, `isGrayscaleLike`, `isMonochromeLike`.
- `edgeStatistics` — `edgeDensity`, `strongEdgeDensity`, `sharpEdgeRatio`, `gradientEdgeRatio`, `staircaseRatio`, `antiAliasingLikelihood`, `meanGradientMagnitude`.
- `noiseStatistics` — `estimatedNoiseLevel`, `lumaNoise`, `chromaNoise`, `flatRegionRatio`, `highFrequencyRatio`, `isNoisy`.
- `compressionStatistics` — `jpegArtifactLikelihood`, `blockiness8x8`, `edgeRingingRatio`, `chromaRingingRatio`, `nearWhiteHaloRatio`.
- `alphaStatistics` — `hasAlphaChannel`, `hasTransparency`, `hasSemiTransparency`, `transparencyRatio`, `semiTransparentRatio`, `opaqueRatio`, `transparentPixelEstimate`, `opaquePixelEstimate`.
- `structureStatistics` — `thinLineDensity`, `strokeToFillRatio`, `smallComponentDensity`, `estimatedComponentCount`, `mediumComponentRatio`, `largeComponentRatio`, `medianComponentHeightPx`, `componentHeightConsistency`, `horizontalRunDensity`, `foregroundRatio`, serta skor kontinu `typographyLikelihood`, `smallTextLikelihood`, `largeTypographyLikelihood`, `logoLikelihood`, `illustrationLikelihood`, `detailedIllustrationLikelihood`, `thinLineArtLikelihood`.
- `classification` — salah satu dari 9 profil: `CLEAN_LOGO`, `JPEG_LOGO`, `SMALL_TEXT`, `LARGE_TYPOGRAPHY`, `SOLID_ILLUSTRATION`, `DETAILED_ILLUSTRATION`, `THIN_LINE_ART`, `TRANSPARENT_ARTWORK`, `UNKNOWN`.
- `confidence` — skor numerik terkalibrasi `[0, 1]`.
- `alternativeProfiles` — hingga 4 kandidat alternatif berurut (`profile`, `confidence`, `reasons`) dengan skor `>= 0.15`.
- `reasons` — penjelasan deterministik berbasis metrik terukur.

---

## 3. Algoritma Analisis (100% Deterministik, Zero API)

Seluruh perhitungan dilakukan tanpa API eksternal dan tanpa memodifikasi buffer input:

1. **Deteksi Kanal & Validasi Input:** Mendukung buffer RGB (3 byte/piksel) dan RGBA (4 byte/piksel), baik `Uint8ClampedArray` maupun `Uint8Array`. Input kosong, `null`/`undefined`, dimensi non-integer/negatif/0/`NaN`, atau ukuran buffer tidak sesuai mengembalikan `isValid: false`, `classification: 'UNKNOWN'`, `confidence: 0`.
2. **Border Background Estimation:** Sampling deterministik perimeter gambar (maks. ~1.024 titik) ke histogram RGB 4-bit (`Uint32Array(4096)`, 16 KB) untuk menghitung `borderColor`, `borderUniformity`, dan basis kontras FG/BG.
3. **Color Statistics (Coverage-Aware):** Menggunakan histogram tetap 4-bit RGB (`16 KB`, tanpa `Set` tak terbatas). Menghitung `quantizedColorBins` (seluruh bin terisi), `significantBins` (`>= 0.25%` piksel terlihat), dan `binsForCoverage` (jumlah bin untuk menutup `88%` massa warna). Pendekatan *coverage-aware* ini memastikan gambar gradasi / ilustrasi detail **tidak pernah jatuh ke `estimatedColorCount = 0`**, sementara bin halo tipis pada logo tetap tidak membengkakkan jumlah warna.
4. **Edge & Anti-Aliasing Analysis:** Mengukur gradien L1 4-tetangga (termasuk delta alpha), `sharpEdgeRatio`, `gradientEdgeRatio`, `staircaseRatio`, serta uji ramp monotonik `1–2 px` pada sumbu X/Y untuk `antiAliasingLikelihood` (diredam saat `estimatedNoiseLevel` tinggi agar noise acak tidak salah dibaca sebagai anti-aliasing).
5. **Noise Estimation (Luma + Chroma Masked Laplacian):** Pada piksel non-tepi (`maxGradY < 85`), menghitung residual Laplacian kanal luma `Y` dan kroma `Cb/Cr` (BT.601) beserta rasio ekstremum lokal (`highFrequencyRatio`) untuk membedakan noise acak dari gradasi halus maupun tepi tajam.
6. **JPEG Artifact Detection (4 Sinyal Terpadu):**
   - `blockiness8x8`: kelebihan diskontinuitas low-amplitude (`<= 36`) di batas blok `8×8` dibanding interior blok.
   - `edgeRingingRatio`: osilasi Laplacian pada pita `2..6 px` dari tepi kuat (dengan probe 4-arah *zero-allocation*, tanpa buffer seukuran gambar), dikurangi tingkat osilasi region datar agar noise seragam tidak disalahartikan sebagai ringing JPEG.
   - `chromaRingingRatio`: osilasi Laplacian kanal `Cb/Cr` pada pita `2..6 px` dekat tepi kuat.
   - `nearWhiteHaloRatio`: piksel near-white (`Y >= 225`, jarak `3..34` dari `#FFFFFF`) di pita tepi yang membawa tint kroma atau osilasi halus.
7. **Alpha Statistics:** Mendeteksi keberadaan kanal alpha, piksel transparan (`a < 16`), semi-transparan (`16 <= a <= 239`), dan opaque (`a >= 240`), beserta estimasi rasio dan jumlah piksel.
8. **Thin-Line & Stroke Detection:** Pemeriksaan ridge selebar `1–3 px` pada resolusi asli di 4 sumbu (horizontal, vertikal, diagonal `45°` dan `-45°`) dengan penjaga kontinuitas sepanjang sumbu tegak lurus agar titik noise terisolasi tidak terhitung sebagai garis tipis.
9. **Connected-Component & Typography Layout:** Masking biner pada grid terkompresi terbatas (sisi terpanjang maks. `160 px`, alokasi kerja `~128 KB`), BFS 8-terhubung iteratif (tanpa rekursi). Mengukur `estimatedComponentCount`, `smallComponentDensity`, `mediumComponentRatio`, `largeComponentRatio`, `medianComponentHeightPx`, `componentHeightConsistency`, dan `horizontalRunDensity`.

---

## 4. Cara Kerja Klasifikasi 9 Profil & Confidence Scoring

- Tidak ada profil yang ditentukan dari satu indikator tunggal. Setiap profil menggabungkan beberapa indikator kontinu `[0, 1]` via fungsi ramp linier (`lerpBand` / `invLerpBand`).
- Perlindungan lintas-kelas penting yang ditemukan dan diperbaiki saat verifikasi awal:
  - **Detailed illustration vs Clean logo:** `estimatedColorCount` berbasis cakupan 88% mencegah ilustrasi kaya gradasi terlihat seperti logo berpalet kecil.
  - **Thin line art vs Small text:** Ketika `strokeToFillRatio >= 0.82` dan `medianComponentHeightPx < 9 px` (ciri khas garis diagonal `1 px` yang terfragmentasi pada grid sampling), skor `typographyLikelihood` diredam agar `THIN_LINE_ART` tidak kalah dari `SMALL_TEXT`.
  - **JPEG logo vs High noise:** `edgeRingingRatio` dan `chromaRingingRatio` diukur sebagai *excess* di atas noise datar; noise seragam tanpa blok 8×8 atau excess ringing diarahkan ke `UNKNOWN`.
  - **Solid illustration vs Clean logo:** Pembobotan ketat pada `CLEAN_LOGO` untuk palet `> 7` warna menjaga ilustrasi bidang datar multi-warna terklasifikasi sebagai `SOLID_ILLUSTRATION`.
- **Aturan `UNKNOWN`:** Dipilih jika input invalid, tidak ada foreground terlihat, noise seragam berat (`estimatedNoiseLevel >= 0.48` tanpa bukti JPEG/transparansi), skor kandidat terbaik `< 0.42`, atau selisih margin `< 0.04` saat skor terbaik `< 0.56`.
- **Confidence Scoring:** Nilai akhir `best.confidence * (0.78 + 0.22 * clamp01(margin / 0.28))`, selalu dibatasi `[0, 1]` sehingga tidak pernah melampaui kekuatan bukti aktual.

---

## 5. Performance & Memory Characteristics

- **Zero mutation:** Tidak pernah menulis satu byte pun ke input buffer (diverifikasi via snapshot byte-per-byte pada seluruh unit test gambar valid).
- **Bounded memory:** Histogram 4-bit tetap `16 KB`; grid connected-component dibatasi maks. `160×160` (`mask + visited + queue ≈ 150 KB`); probe ringing 4-arah berjalan *zero-allocation*. Tidak ada alokasi buffer seukuran gambar penuh.
- **Deterministic sampling:** Menggunakan langkah sampling ganjil (`sampleStep | 1`) saat `pixelCount > maxSamples` (`40.000`) sehingga tidak terkunci pada grid blok `2/4/8 px`.
- **Iterative BFS:** Menghindari risiko stack overflow pada gambar besar/kompleks.

---

## 6. Hasil Pengujian Aktual

### Stage 2A Unit Tests (`npx tsx --test src/engine/imageAnalysis.test.ts`)
- Total: **16 tests | 16 pass | 0 fail** (durasi ~`2.69 s`).
- Mencakup seluruh 15 skenario wajib + 1 test tambahan (blank white & fully transparent -> `UNKNOWN`).
- Verifikasi eksplisit: determinisme berulang (*deepEqual*), rentang confidence `0–1`, non-mutasi buffer, penanganan RGB & RGBA, input invalid/kosong tanpa crash, akurasi `dimensions`, dan fallback `UNKNOWN`.

### Full Regression Test Suite (`npx tsx --test src/engine/*.test.ts`)
- Total: **124 tests | 123 pass | 0 fail | 1 todo** (durasi ~`14.73 s`).
- 108 test lama dari baseline Phase 0.2 tetap identik (107 pass, 1 todo pre-existing `M-06b`), ditambah 16 test baru Stage 2A (16 pass). **0 regresi.**

### Lint & Build
- Akan dicatat pada verifikasi akhir `npm run lint` (`tsc --noEmit`) & `npm run build` (`vite build`).

---

## 7. Limitations (Jujur & Transparan)

1. **Validasi baru berbasis synthetic tests:** Hasil 16/16 pass pada test sintetis **tidak** membuktikan akurasi klasifikasi real-world. Evaluasi terhadap korpus foto/logo/DTF nyata masih wajib dilakukan pada Stage 2D (atau saat integrasi Stage 2B).
2. **Transparansi dominan:** Aset transparan (`transparencyRatio >= 0.06` / `semiTransparentRatio >= 0.04`) cenderung diprioritaskan ke `TRANSPARENT_ARTWORK`; karakteristik sekundernya (logo/teks/ilustrasi) tetap tersedia pada `alternativeProfiles` dan `structureStatistics` agar Stage 2B dapat menggabungkan perlakuan *alpha-safe* + *content-aware*.
3. **Subsampling komponen terhubung:** Pada gambar sangat besar (> 800 px), garis `1 px` yang terputus akibat nearest sampling pada grid `160 px` dapat menaikkan `estimatedComponentCount`; meskipun sudah ditangani oleh guard `strokeToFillRatio` + `thinLineDensity` (resolusi asli), evaluasi real-world tetap diperlukan.
4. **Deteksi JPEG hanya berbasis artefak visual:** Tidak membaca header file JPEG (DQT/SOF). Gambar JPEG ber-kualitas sangat tinggi (Q95+) dengan hampir nol artefak bisa wajar terklasifikasi sebagai `CLEAN_LOGO`.
5. **Belum terhubung ke pipeline produksi:** Sesuai batasan Stage 2A, `imageAnalysis.ts` belum dipanggil dari `preprocess.ts` maupun `vectorizer.ts`.

---

## 8. Rekomendasi untuk Stage 2B (`adaptivePreprocess.ts`)

1. Tambahkan field feature flag opsional di `src/engine/types.ts` (mis. `adaptive_preprocess?: boolean`, default `false` untuk menjaga jalur legacy bit-identik).
2. Gunakan `ImageAnalysisResult` dari `analyzeImage(...)` untuk menggerakkan keputusan Stage 2B:
   - **`JPEG_LOGO`:** aktifkan pemisahan YCbCr (smoothing kroma Cb/Cr terarah + luma ringing band `2..6 px` dengan perlindungan tepi kuat & foreground near-white).
   - **`TRANSPARENT_ARTWORK`:** paksa seluruh filter spasial (bilateral, despeckle, upsample) menggunakan *premultiplied alpha* + *safe un-premultiply* serta manfaatkan `alternativeProfiles` untuk menentukan apakah perlu penanganan JPEG/teks/garis tipis.
   - **`SMALL_TEXT` / `THIN_LINE_ART`:** nonaktifkan blur Gaussian 2× global, batasi smoothing kuat, dan siapkan hook untuk *thin-detail & letter-hole guard* (Stage 2C).
   - **`CLEAN_LOGO` / `UNKNOWN`:** jalur konservatif / minimal (tanpa degradasi berlebih).
3. Pastikan seluruh flag/versi parameter masuk ke `s1Key` cache di `vectorizer.ts`, dukung callback `shouldCancel`, dan alokasikan buffer output baru (tanpa mutasi `src`).
4. Uji Stage 2B secara langsung pada `logo jpeg70`, PNG transparan, dan uji negatif foreground near-white sebelum melangkah ke Stage 2C.
