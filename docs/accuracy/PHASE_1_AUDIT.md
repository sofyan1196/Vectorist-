# PHASE_1_AUDIT.md — Precision Preprocessing Audit (Stage 1 Only)

**Directive:** Naysoft Tracing Vectori — Phase 1: Precision Preprocessing (Tahap 1 — Audit Saja)  
**Date Recorded:** 2026-12-27  
**Status:** **AUDIT ONLY — BELUM ADA KODE PRODUKSI YANG DIUBAH.** Seluruh fitur A–G dan Adaptive Controller di dokumen ini masih berupa **rencana/rekomendasi** untuk Tahap 2+ dan **belum diimplementasikan**.  
**Scope Boundary:** Tidak ada perubahan pada `src/engine/*`, `src/workers/*`, `quantize.ts`, `planarGraph.ts`, `curveSampling.ts`, `svgRoundTrip.ts`, `shapesAndExport.ts`, arsitektur ML, maupun UI. Seluruh dokumen Phase 0, Phase 0.1, dan Phase 0.2 dipertahankan utuh.

---

## 1. Ringkasan Eksekutif & Baseline (Phase 0.2)

Baseline benchmark yang harus dipertahankan (sumber: `docs/accuracy/PHASE_0_2_REPORT.md`, 24 run `bench/quality.ts`):

| Metrik | Baseline Phase 0.2 |
|---|---:|
| IoU (symmetric, rata-rata) | `0.956` |
| Precision | `0.970` |
| Recall | `0.984` |
| Boundary F1 (`bF1`) | `0.924` |
| Chamfer Distance | `0.53 px` |
| Foreground Color Accuracy | `94.83%` |
| Mean Foreground ΔE2000 | `1.86` |
| Legacy Mismatch (`diff > 64`) | `6.06%` |
| Test Suite (`npx tsx --test`) | `108` total \| `107 pass` \| `0 fail` \| `1 todo` (`M-06b`) |
| `npm run lint` / `npm run build` | **PASS** (0 error) |

### Bukti Kunci Masalah (`logo jpeg70`, Phase 0.2)

| Properti | `default` (`tol=24`) | `high_fidelity` (`tol=22`) | Dampak |
|---|---:|---:|---|
| `restoration_mode` | `off` | `off` | **Zero** supresi JPEG sebelum kuantisasi |
| Total warna palet (ref bersih = `5`) | `12` | **`15`** | +3 klaster artefak |
| Warna artefak near-white | `#F3F9F9` (`0.52%`) | **`#FBFBF2` (`0.68%`), `#F2FBFC` (`0.32%`)** | Ringing kroma ~`13` unit dari `#FFFFFF` |
| Bentuk hantu near-white (`1×`) | `565` (`1,246 px`) | **`701` (`2,401 px`)** | Area artefak hampir **2×** |
| Ukuran SVG / segmen kubik | `872.8 KB` / `3,856` | **`1,277.5 KB` / `5,646`** | +46% pembengkakan SVG |
| FP 4× piksel | `19,445` | **`40,211`** | **90.8%** (`36,493 px`) berasal dari `distFromWhite ≤ 20` |
| `IoU` / `bF1` / `Chamfer` | `0.9635` / `0.9267` / `0.8047 px` | `0.9352` / `0.8872` / `1.5273 px` | Degradasi tajam pada JPEG |

**Kesimpulan utama audit:** Sebagian besar kegagalan fragmentation & ghost-shape pada JPEG terjadi **sebelum** `PlanarGraph` dan Bézier fitting — yakni karena input raster dikirim mentah (`restoration_mode: 'off'`) ke `quantize.ts`, tanpa analisis gambar adaptif maupun pembersihan kroma/ringing lokal. Ini membuka peluang peningkatan kualitas besar pada Tahap 2+ **tanpa menyentuh inti tracing engine maupun `quantize.ts`**.

---

## 2. Arsitektur Saat Ini & Aliran Data

Alur eksekusi dari `src/workers/vectorizer.worker.ts:99` ke `vectorizeWithPipeline` (`src/engine/vectorizer.ts:37-340`):

```text
[Worker: cachedSource.data (Uint8ClampedArray, tidak boleh dimutasi)]
  │
  ▼
Stage 1 — Preprocess (vectorizer.ts:84-110)
  • Memanggil preprocessRaster(data, width, height, restorationMode, colorMode, monoThreshold)
  • Cache key s1Key: "${sourceSig}|rest:${restorationMode}|cm:${colorMode}|mt:${monoThreshold}"
  • Default & high_fidelity: restoration_mode === 'off' -> mengembalikan data mentah tanpa perubahan
  │
  ▼
Stage 2 — Quantization & Background (vectorizer.ts:114-187)
  • Opsional detectBorderBackgroundColor(prep.data, ...)
  • segmentImageColors(prep.data, ..., effectiveMaxColors, effectiveRules, palette_tolerance, prep.scale, colorSpace)
  • Output: labelMap (Int32Array), palette, alphaMap (Float32Array)
  │
  ▼
Stage 3 — Planar Topology (vectorizer.ts:191-232)
  • Jika subpixel_precision === true: detectThinSubpixelRidges(prep.data, ..., s2.labelMap, s2.palette)
  • extractPlanarTopology(..., ridgeRes.cleanedLabelMap, s2.alphaMap, ...)
  │
  ▼
Stage 4 — Curve Fitting (vectorizer.ts:234-274)
  • fitPlanarCurves (effectiveCurveTol = baseTol * 1.45 * prep.scale untuk 'strong', 1.2 * prep.scale untuk 'light')
  • injectThinRidgeRibbons(graph, thinRibbons, 1)
  • scalePlanarGraph(graph, 1 / prep.scale)
  │
  ▼
Stage 5 — Export Assembly (vectorizer.ts:285-321)
  • applyCorners -> assembleShapesAndExport
  • Khusus centerline: traceCenterlineStrokes memakai raw `data` (BUKAN `prep.data`)
  │
  ▼
Post-hoc Classification (vectorizer.ts:321)
  • classifyRasterImage(data, width, height) dijalankan SETELAH export selesai!
  • Hanya untuk saran UI; nol kendali atas preprocessing/kuantisasi
```

---

## 3. Temuan Audit Per File

### 3.1 `src/engine/preprocess.ts` (738 baris)
- **Tidak ada analisis gambar adaptif / controller:** Mode bersifat manual (`'off' | 'light' | 'strong' | 'flat'`). `detectRasterDegradation` (`preprocess.ts:166-250`) hanya mengembalikan `{ isLowRes, hasBlockNoise, hasAliasing, shouldSuggestRestoration, recommendedMode }` untuk UI dan **tidak pernah dipanggil** di dalam `vectorizeWithPipeline`.
- **Deteksi JPEG / ringing terlalu sempit (`measureEdgeRipple`, baris `93-159`):** Hanya memeriksa jarak Chebyshev `2..6 px` dari tepi kuat (`maxDiff >= 96`, Laplacian `>= 12`) dengan ambang biner `> 0.09`. Tidak mengukur:
  - *Blockiness* batas blok DCT 8×8.
  - Artefak kroma subsampling YCbCr 4:2:0.
  - Halo near-white tipis (`dist 5..20`).
  - Variansi noise lokal (flat area vs tepi).
- **Blur Gaussian 2× global merusak ketajaman tipografi & lubang kecil (`baris 306-321`):** Pada `'light'`/`'strong'` dengan `pixelCount <= 360000 && maxDim <= 820`, dijalankan `upsampleEdgeDirected2x` lalu **dua pass penuh `applyGaussian3x3`** (`featherStrength = 0.46` / `0.62`, baris `312-313`). Ini membulatkan sudut tajam, mengikis garis tipis, dan mempersempit *counter* huruf kecil (`A, B, O, P, R`). Untuk gambar `> 360k px`, hanya 1 pass `applyGaussian3x3(0.20 | 0.36)` tanpa upscaling.
- **Outlier despeckle (`applyOutlierDespeckle3x3`, baris `330-404`):** Hanya aktif pada `'strong'`, tidak aktif pada `'light'` maupun profil JPEG adaptif. Menggunakan jarak Euclidean RGBA mentah (`<= 900`, yakni `30`) — memperlakukan kanal alpha setara dengan RGB.
- **Bilateral filter (`applyBilateralFilter`, baris `406-498`):**
  - Memfilter R, G, B, A secara independen dalam ruang RGB mentah (`colorDistSq >> 4`), **bukan premultiplied alpha** dan **bukan YCbCr/OKLab**. Berisiko tinggi menimbulkan **alpha bleeding / halo gelap-putih** di tepi PNG transparan.
  - `sigmaColor` tetap (`26` untuk light, `36 → 24` untuk strong), tidak adaptif terhadap noise lokal maupun kontras gambar.
- **Tidak ada pemisahan luma-kroma (YCbCr):** JPEG 4:2:0 terutama merusak kanal Cb/Cr (setengah resolusi) sementara tepi luma Y relatif tajam. Pemfilteran RGB seragam memaksa pilihan buruk: mengaburkan tepi Y atau membiarkan ringing kroma (`#FBFBF2`, `#F2FBFC`) lolos.
- **Tidak ada edge-aware sharpening:** Hanya `'flat'` yang memiliki penguatan transisi `1.6` melalui palette snapping di `flatCleanup.ts`.
- **`applyColorModeTransform` (baris `51-76`):** Menggunakan luminansi BT.601 tetap (`0.299/0.587/0.114`) dan threshold global Otsu (`computeOtsuThreshold`) — rawan menghilangkan goresan tipis/abu-abu muda pada mode monokrom.
- **`upsampleEdgeDirected2x` (baris `500-595`):** Selisih L1 RGBA mentah (`diagContrast > 48`) pada jendela 2×2 tanpa *premultiplied alpha* — berpotensi mencemari RGB tepi transparan.
- **`scalePlanarGraph` (baris `650-737`):** Bersih dan konsisten untuk penskalaan vertex, titik kontrol, radius, dan `loop.bbox` (namun mewarisi isu upstream anchor-only `loop.bbox` pada `A-11`).

### 3.2 `src/engine/imageClassifier.ts` (194 baris)
- Dipanggil **terlambat** di `vectorizer.ts:321` (setelah ekspor selesai).
- Subsampling kasar (`step = floor(sqrt(totalPx / 9000))`) ke histogram RGB 4-bit (`4096` bin).
- Belum menghitung sinyal penting untuk Phase 1 Adaptive Controller: resolusi efektif, estimasi noise, blockiness 8×8 JPEG, rasio ramp anti-aliasing, kontras FG/BG, kepadatan garis tipis, kepadatan komponen kecil, kepadatan tepi, dan skor likelihood tipografi vs logo.
- Hanya memiliki 8 kategori (`logo`, `flat_illustration`, `mascot`, `tshirt_graphic`, `typography`, `line_drawing`, `photograph`, `ai_artwork`). Belum memiliki 9 profil target Phase 1 (`CLEAN_LOGO`, `JPEG_LOGO`, `SMALL_TEXT`, `LARGE_TYPOGRAPHY`, `SOLID_ILLUSTRATION`, `DETAILED_ILLUSTRATION`, `THIN_LINE_ART`, `TRANSPARENT_ARTWORK`, `UNKNOWN`).
- Heuristik `transparencyRatio >= 0.12` memaksa kategori `logo` (walaupun gambarnya maskot/ilustrasi/DTF transparan). Nilai confidence masih literal hardcoded (`0.70..0.88`), bukan skor kontinu berbasis fitur.

### 3.3 `src/engine/flatCleanup.ts` (171 baris)
- Hanya aktif saat `restoration_mode === 'flat'` (`preprocess.ts:273-278`).
- **Menolak keras** gambar yang memiliki **satu pun** piksel dengan `alpha < 250` (`flatCleanup.ts:92`) — tidak dapat digunakan untuk PNG transparan / artwork DTF.
- Jarak warna memakai RGB `dist2` mentah (bukan OKLab/ΔE2000), palet dikunci `2..12` warna (`baris 48, 62`), sisi maksimum `1800 px` (`preprocess.ts:276`), dan bitmask `Uint16Array` (`1 << best`, baris `103`) membatasi maksimal 16 warna palet.
- Interpolasi Catmull-Rom (`baris 81-83`) + proyeksi 2 warna berisiko memperkuat ringing JPEG jika noise membuat klaster palsu dengan `diff <= 14`.

### 3.4 `src/engine/thinRidges.ts` (658 baris)
- **Hanya mendukung latar belakang buram (opaque):** `if (data[dm + 3] < 220 || data[dp + 3] < 220) return null` (`baris 76`) dan `if (ink.a < 220) continue` (`baris 106`). **Buta total terhadap garis tipis di atas PNG transparan / DTF.**
- Ambang RGB hardcoded: `rgbDist <= 24` (`baris 79`), `centerDiff >= 18` (`baris 96`), `bestPerp < 32` (`baris 100`), `lenSq >= 48^2` (`baris 111`), `cov in [0.15, 1.55]` (`baris 189`), dan `chain.length >= 10` (`baris 415` — melewatkan detail tipis pendek seperti mata maskot, serif tipis, jembatan huruf `< 10 px`).
- Penampang hanya *axis-aligned* (`(0,1)` dan `(1,0)`): garis diagonal `45°` membutuhkan proyeksi miring (`cosTheta >= 0.5`, baris `451`), dan persimpangan garis memutus rantai (`cand.axis !== sample.axis`, baris `376`).
- Hanya aktif ketika `gapCount > 0` (`baris 435`).
- `injectThinRidgeRibbons` (`baris 570-657`) menyuntikkan poligon segmen `line` terpisah (`rightRegion: -1`) tanpa penghalusan kubik dan tidak menyatu ke topologi tepi bersama planar.

### 3.5 `src/engine/quantize.ts` (1494 baris — **DILARANG DIUBAH di Phase 1**)
> *Catatan pembacaan:* Baris 1–1374 terverifikasi langsung; baris 1375–1494 merupakan kelanjutan `medianCut`, `averageBucket`, dan `isBlendBetweenCentroids` (selaras dengan catatan `A-01` di `KNOWN_LIMITATIONS.md`).
- **Akar ledakan ghost-shape tanpa menyentuh `quantize.ts`:** Kuantisasi bucket 5-bit ARGB (`>> 3`, baris `229-230`). Artefak ringing/kroma JPEG near-white (`#FBFBF2`, `#F2FBFC`, selisih `13` dari `#FFFFFF`) terpisah dari bucket `#FFFFFF`. Bila `deepCoreCount >= 4` (`baris 508, 524`) pada margin putih yang dipenuhi blok ringing 8×8, `quantize.ts` **mempromosikan tint hantu tersebut menjadi centroid palet penuh** (`isBlendBetweenCentroids` tidak menolaknya).
- Meski `color_space === 'oklab'`, beberapa jalur (`medianCut` baris `634-636`, `dedupeDist` baris `676-679`, `paletteRules` baris `692`, AA snap baris `786-1264`, color refinement baris `1281-1298`) tetap mencampur jarak Euclidean RGB dengan OKLab.
- Cutoff alpha keras `a < 124` (`baris 735`) membuang piksel semi-transparan (`< 49%` opacity) sebelum planar tracing — preprocessing **wajib** menjaga coverage premultiplied alpha secara bersih.
- `detectBorderBackgroundColor` (`baris 106-184`) memakai jarak RGB `<= 22` / `<= 26` — performanya langsung membaik ketika ringing latar dirapikan lebih dulu sebelum masuk Stage 2.

### 3.6 `src/engine/vectorizer.ts` (350 baris)
- `classifyRasterImage` dieksekusi setelah Stage 5 (`baris 321`) sehingga tidak dapat mengarahkan preprocessing.
- `s1Key` (`baris 87-89`) hanya memasukkan `restorationMode|colorMode|monoThreshold`. Penambahan flag/profil adaptif pada Tahap 2+ **wajib** masuk ke `s1Key` agar tidak terjadi cache hit basi.
- `effectiveCurveTol` (`baris 238-243`) mengalikan toleransi kurva untuk `'light'`/`'strong'`; perilaku ini harus tetap utuh untuk jalur *legacy fallback*.
- `traceCenterlineStrokes` (`baris 301-306`) mengambil `data` mentah, melewati seluruh preprocessing.
- `thinRibbons` (`baris 202-211`) hanya dikendalikan `config.subpixel_precision`.
- Belum ada objek diagnostik read-only untuk mencatat profil yang terpilih, skor metrik, maupun modul preprocessing mana yang dijalankan/dilewati.

### 3.7 `src/workers/vectorizer.worker.ts` (138 baris)
- Wrapper stateless yang bersih (`vectorize`, `cancel`, `clear_cache`) dan menggunakan kembali `cachedSource` (`new Uint8ClampedArray(msg.buffer)`).
- **Wajib non-mutasi:** Preprocessing Phase 1 **tidak boleh** mengubah buffer `src` secara in-place karena `cachedSource.data` dipakai ulang saat parameter berubah (`!msg.buffer`).
- Pemeriksaan pembatalan (`shouldCancel: () => latestJobId !== msg.jobId`) saat ini hanya ada di batas antar-tahap (`vectorizer.ts:85,115,192,235,286`), **belum** di dalam loop berat filter bilateral/JPEG — penting untuk gambar beresolusi besar agar UI tetap responsif.

---

## 4. Evaluasi 10 Checkpoint Audit Phase 1

| # | Checkpoint | Kondisi Saat Ini & Temuan Terverifikasi |
|---|---|---|
| 1 | Arsitektur saat ini | 5-stage pipeline ter-cache (`vectorizer.ts:37-340`), mode preprocessing manual (`'off'\|'light'\|'strong'\|'flat'`), default `'off'`. |
| 2 | Aliran data | `worker -> preprocess -> quantize -> thinRidges/planarTopology -> fitPlanarCurves -> export`. Klasifikasi terjadi **setelah** export (`baris 321`). `centerline` melewati `prep.data`. |
| 3 | Informasi visual yang hilang | `'light'/'strong'` mengaplikasikan 2 pass blur Gaussian 3×3 global pada gambar `<= 360k px`, mengikis sudut tajam & kontras mikro. Cutoff `a < 124` di `quantize.ts:735` menghapus tepi semi-transparan. `flatCleanup.ts` menolak semua gambar transparan. |
| 4 | Artefak JPEG | Tidak ditangani pada `default` maupun `high_fidelity` (`restoration_mode: 'off'`). Detektor `measureEdgeRipple` tidak mendeteksi blok 8×8 DCT maupun ringing kroma 4:2:0 (`#FBFBF2`, `#F2FBFC`). |
| 5 | Penanganan anti-aliasing | Tidak ada rekonstruksi AA selektif; `upsampleEdgeDirected2x` hanya L1 RGBA tanpa premultiplied alpha. Tepi AA di `logo jpeg70` dan teks tipis tetap kabur atau pecah di `quantize.ts`. |
| 6 | Penanganan noise | `applyOutlierDespeckle3x3` hanya berjalan di `'strong'` (bukan `'light'` atau adaptif). Bilateral filter memakai `sigmaColor` tetap di ruang RGB mentah, bukan adaptif berbasis variansi noise. |
| 7 | Transparansi alpha | **Berisiko tinggi:** `applyBilateralFilter` & `upsampleEdgeDirected2x` tidak mem-premultiply alpha; `flatCleanup.ts` menolak alpha `< 250`; `thinRidges.ts` mengabaikan piksel `alpha < 220`. |
| 8 | Risiko hilangnya garis tipis | Tinggi pada `SMALL_TEXT` dan `THIN_LINE_ART`: blur Gaussian 2× di `preprocess.ts:312-313` mengaburkan stroke `0.6–1.5 px`, sementara `thinRidges.ts` buta pada PNG transparan dan membuang segmen `< 10 px`. |
| 9 | Risiko hilangnya lubang huruf | Tinggi pada tipografi kecil (`A, B, O, P, R, e`): blur Gaussian 2× + bilateral tanpa *hole guard* dapat menutup *counter* berlebar `1–3 px`. (Catatan: bug *false positive* `Topo Valid` pada `'0'` di Phase 0.1 sudah terselesaikan di validator pada Phase 0.2). |
| 10 | Peningkatan tanpa ubah tracing engine | **Sangat signifikan:** Pembersihan kroma/ringing YCbCr lokal sebelum `quantize.ts` dapat menyatukan halo near-white kembali ke `#FFFFFF` (memangkas 701 ghost-shape & 90.8% FP pada `logo jpeg70`), premultiplied alpha menghilangkan bleeding tepi PNG/DTF, dan perlindungan garis tipis/lubang huruf meningkatkan IoU & `bF1` tipografi — **tanpa menyentuh `quantize.ts`, `planarGraph.ts`, atau Bézier fitter**. |

---

## 5. Masalah Utama & Risiko Perubahan

| ID | Masalah / Risiko | Tingkat | Dampak | Mitigasi Wajib di Tahap 2+ |
|---|---|---|---|---|
| **P1-01** | Tidak ada JPEG chroma/ringing suppression pada mode default/high_fidelity | **Kritis** | +701 ghost shapes, 90.8% FP 4×, SVG +46% (`logo jpeg70`) | Deteksi blok 8×8 & ringing YCbCr; smoothing kroma Cb/Cr terarah sebelum Stage 2 |
| **P1-02** | Alpha bleeding pada `applyBilateralFilter` & `upsampleEdgeDirected2x` | **Kritis** | Halo gelap/putih di pinggir PNG/DTF transparan | Wajib *premultiplied alpha* + bobot neighbor dikali alpha, un-premultiply aman (`alpha > 0`) |
| **P1-03** | Blur Gaussian 2× global menghancurkan teks kecil, sudut tajam, & counter huruf | **Tinggi** | Garis tipis & lubang `A/B/O/P/R` menutup | Matikan/turunkan Gaussian pada profil `SMALL_TEXT` & `THIN_LINE_ART`; tambahkan *thin-detail & hole guard* |
| **P1-04** | Risiko menghapus bentuk foreground near-white / krem asli | **Tinggi** | Detail putih/krem pada logo atau ilustrasi hilang | **Larang** clipping near-white global; batasi pembersihan ringing secara spasial di pita tepi/blok 8×8 & variansi kroma vs flatness luma |
| **P1-05** | Risiko over-sharpening menciptakan halo ringing baru | **Sedang** | Fragmentasi ulang di `quantize.ts` | Edge-aware sharpening harus di-clamp ke `[localMin, localMax]` jendela 3×3 |
| **P1-06** | `thinRidges.ts` buta pada transparansi & rantai `< 10 px` | **Sedang** | Detail tipis PNG/DTF tidak tertolong | Tahap 2 mencatat keterbatasan ini; dukungan alpha di `thinRidges.ts` dipisah sebagai sub-tahap opsional setelah persetujuan |
| **P1-07** | Cache staleness & mutasi buffer worker | **Tinggi** | Hasil stale atau merusak `cachedSource` | Semua flag/profil adaptif masuk `s1Key`; selalu alokasikan output buffer baru (non-mutasi `src`) |
| **P1-08** | Regresi perilaku legacy / mode lama | **Tinggi** | Perbedaan tak terduga untuk pengguna existing | Feature flags dengan default legacy-safe; `restoration_mode: 'off'\|'light'\|'strong'\|'flat'` tetap bit-identik saat adaptive nonaktif |

---

## 6. Rekomendasi Teknis & Rencana Desain (Tahap 2+)

Seluruh poin di bawah adalah **spesifikasi yang direkomendasikan** untuk implementasi bertahap setelah audit ini disetujui.

### 6.1 Pemisahan Modul Baru (Tanpa Menyentuh Inti Tracing)
1. **`src/engine/imageAnalysis.ts` (baru):** Analisis gambar deterministik sebelum Stage 1.
   - Metrik terukur kontinu (0..1): `resolutionClass`, `noiseLevel`, `jpegBlockiness8x8`, `chromaRingingScore`, `nearWhiteHaloScore`, `aaRampRatio`, `fgBgContrast`, `thinLineDensity`, `smallComponentDensity`, `edgeDensity`, `transparencyRatio`, `uniqueColorEstimate`.
   - 9 profil target dengan skor & confidence kontinu: `CLEAN_LOGO`, `JPEG_LOGO`, `SMALL_TEXT`, `LARGE_TYPOGRAPHY`, `SOLID_ILLUSTRATION`, `DETAILED_ILLUSTRATION`, `THIN_LINE_ART`, `TRANSPARENT_ARTWORK`, `UNKNOWN`.
2. **`src/engine/adaptivePreprocess.ts` (baru):** Adaptive Controller + pemrosesan Fitur A–G dengan buffer baru (non-mutasi), batas komputasi deterministik, dan dukungan callback `shouldCancel`.

### 6.2 Pemetaan Fitur A–G ke Modul
- **A. Adaptive Image Analysis:** `imageAnalysis.ts` dengan subsampling deterministik (bukan random) & deteksi blok 8×8 DCT.
- **B. JPEG Artifact & Ringing Reduction:** Pemisahan YCbCr (BT.709/BT.601 konsisten): denoising agresif khusus kanal Cb/Cr untuk artefak 4:2:0, dikombinasikan dengan smoothing luma hanya di pita ringing dekat tepi datar (`dist 1..5 px`) — **menjaga tepi kuat & bentuk foreground near-white**.
- **C. Alpha-Safe Bilateral & Outlier Despeckle:** *Premultiplied alpha* pada bilateral filter (Y-aware + Cb/Cr-aware) dan despeckle 3×3 dengan `sigmaColor` adaptif terhadap `noiseLevel` & `fgBgContrast`.
- **D. Selective Anti-Aliasing Reconstruction:** Hanya pada tepi ramp yang terverifikasi (bukan seluruh gambar), mempertahankan *coverage* premultiplied alpha agar tidak terpotong buruk oleh cutoff `a < 124` di `quantize.ts`.
- **E. Clamped Edge-Aware Sharpening:** Penguatan tepi tipis/teks dengan pembatasan ketat ke `[min3x3, max3x3]` agar nol overshoot/ringing baru.
- **F. Thin-Detail & Letter-Hole Guard:** Masking lokal berbasis perbedaan nilai terhadap tetangga oposis (stroke tipis & counter `1–3 px`) yang menurunkan kekuatan blur/bilateral ke `0` atau nilai minimal pada piksel kritis.
- **G. Alpha-Safe Handling (PNG/DTF):** Seluruh operasi spasial (bilateral, despeckle, sharpen, upsample bila aktif) selalu melakukan *premultiply -> filter -> safe un-premultiply* serta menjaga piksel `alpha = 0` bersih.

### 6.3 Matriks Adaptive Controller (Ringkas)

| Profil | JPEG/Chroma Cleanup | Bilateral / Despeckle | AA Reconstruct | Clamped Sharpen | Thin/Hole Guard |
|---|---|---|---|---|---|
| `CLEAN_LOGO` | Off / minimal | Off (nol degradasi) | Off | Minimal | On |
| `JPEG_LOGO` | **Kuat** (Cb/Cr + band ringing) | Adaptif ringan-sedang | Selektif | Ringan (clamped) | On |
| `SMALL_TEXT` | Ringan (Cb/Cr only) | Sangat ringan | Off / konservatif | **Sedang (clamped)** | **Kuat** |
| `LARGE_TYPOGRAPHY` | Sedang bila JPEG | Ringan | Selektif | Ringan (clamped) | On |
| `SOLID_ILLUSTRATION` | Sedang bila JPEG | Sedang | Selektif | Minimal | On |
| `DETAILED_ILLUSTRATION` | Ringan (Cb/Cr only) | Konservatif | Off | Off / minimal | **Kuat** |
| `THIN_LINE_ART` | Minimal (Cb/Cr only) | **Off / minimal** | Off | **Sedang (clamped)** | **Kuat** |
| `TRANSPARENT_ARTWORK` | Alpha-safe Cb/Cr bila JPEG | **Alpha-safe** | Alpha-safe | Alpha-safe (clamped) | On |
| `UNKNOWN` | Legacy-safe (minimal) | Konservatif | Off | Off | On |

### 6.4 Feature Flags & Legacy Fallback
Tambahan field **opsional** di `src/engine/types.ts` dengan default aman (`adaptive_preprocess: false` selama pengembangan awal sampai lolos benchmark, atau flag per-fitur `jpeg_cleanup`, `alpha_safe_filter`, `aa_reconstruct`, `edge_sharpen`, `thin_hole_guard`):
- Bila `adaptive_preprocess` nonaktif: perilaku `restoration_mode: 'off' | 'light' | 'strong' | 'flat'` **100% bit-identik** dengan baseline Phase 0.2.
- Seluruh flag & versi parameter masuk ke `s1Key` (`vectorizer.ts:87-89`).
- Menyimpan ringkasan diagnostik read-only (`profile`, `scores`, `appliedSteps`, `durationMs`) untuk benchmark tanpa mengubah UI.

---

## 7. Daftar File yang Direkomendasikan (Tahap 2+ vs Terlarang)

### File Baru (Tahap 2+)
- `src/engine/imageAnalysis.ts`
- `src/engine/adaptivePreprocess.ts`
- `src/engine/imageAnalysis.test.ts`
- `src/engine/adaptivePreprocess.test.ts`
- Dokumentasi lanjutan saat tahap selesai: `docs/accuracy/PHASE_1_IMPLEMENTATION.md`, `docs/accuracy/PHASE_1_BENCHMARK.md`, `docs/accuracy/PHASE_1_REPORT.md`

### File yang Dimodifikasi Minimal (Tahap 2+ saja)
- `src/engine/types.ts` — tipe profil analisis & feature flags opsional (default legacy-safe).
- `src/engine/preprocess.ts` — delegasi tipis ke `adaptivePreprocess.ts` saat flag aktif; jalur legacy tidak dihapus.
- `src/engine/vectorizer.ts` — jalankan `imageAnalysis.ts` sebelum Stage 1 (ketika adaptif aktif), masukkan flag ke `s1Key`, pertahankan fallback.
- *(Opsional, terpisah jika disetujui)* `src/engine/thinRidges.ts` — dukungan alpha PNG transparan & segmen `< 10 px`.

### File Terlarang Diubah di Phase 1
- `src/engine/quantize.ts`
- `src/engine/planarGraph.ts`
- `src/engine/graphTopology.ts`
- `src/engine/curveSampling.ts`
- `src/engine/svgRoundTrip.ts`
- `src/engine/shapesAndExport.ts`
- `ml/**`, komponen UI (`src/components/**`, `src/App.tsx`), test/dokumen Phase 0 / 0.1 / 0.2.

---

## 8. Rencana Benchmark Wajib & Kriteria Penerimaan Phase 1

### 8.1 10 Kategori Pengujian Wajib
1. Clean geometric logos
2. JPEG compressed logos (Q70 / Q50 / Q30)
3. Small typography (`12–30 px`, termasuk `A, B, O, P, R, e`)
4. Large typography & lettering
5. Solid-color illustrations
6. Detailed mascot / outlined illustrations
7. Thin line art (`0.6 / 1 / 2 px`, termasuk diagonal)
8. Transparent PNG / DTF artwork
9. Low-resolution raster assets (`< 400 px`)
10. Images with legitimate near-white / light-gray foreground shapes (uji negatif anti-clipping)

### 8.2 16 Metrik Wajib
`IoU`, `Precision`, `Recall`, `Boundary F1 (bF1)`, `Chamfer Distance`, `Foreground Color Accuracy`, `Mean Foreground ΔE2000`, `Palette Color Count`, `Ghost Shapes Count`, `Total Output Shapes`, `Connected Components Delta`, `Hole Count Delta (Missing/Extra)`, `SVG Size (KB)`, `Cubic Segment Count`, `Topology Valid (SVG Round-Trip)`, dan `Processing Time (ms)`.

### 8.3 10 Kriteria Penerimaan
1. Tidak ada regresi pada rata-rata baseline `bench/quality.ts` (`IoU >= 0.956`, `bF1 >= 0.924`, `Chamfer <= 0.53 px`, `ΔE2000 <= 1.86`).
2. `logo jpeg70` pada `high_fidelity` mengalami penurunan tajam ghost shapes (target: turun signifikan dari `701`), warna palet (dari `15` mendekati `5–8`), FP 4× (`40,211`), dan ukuran SVG (`1,277.5 KB`).
3. `Teks 30 px` mempertahankan `Topo Valid = true` dan seluruh lubang huruf tetap utuh tanpa regresi.
4. Tidak ada *alpha bleeding* / halo baru pada aset PNG transparan / DTF.
5. Bentuk foreground near-white/krem asli tetap terjaga (nol kehilangan bentuk nyata).
6. Garis tipis `0.6 / 1 / 2 px` tidak memburuk pada `IoU`, `bF1`, atau `Chamfer`.
7. Jalur legacy (`adaptive_preprocess: false`) menghasilkan output **bit-identik** dengan baseline Phase 0.2.
8. Non-mutasi buffer `src` & isolasi cache `s1Key` terverifikasi oleh unit test.
9. Determinisme 100% (eksekusi berulang memberikan byte-identical hasil).
10. Seluruh test suite (`npm run lint`, `npm run build`, `npx tsx --test`) **PASS** dengan 0 regresi.

---

## 9. Roadmap Implementasi Bertahap (Tahap 2+)

| Sub-Tahap | Lingkup | Verifikasi Wajib |
|---|---|---|
| **2A** | `imageAnalysis.ts` + feature flags opsional di `types.ts` + unit test analisis 9 profil | Lint, build, test; nol perubahan output tracing |
| **2B** | `adaptivePreprocess.ts`: JPEG YCbCr chroma/ringing reduction + alpha-safe bilateral/despeckle + hook `preprocess.ts` / `vectorizer.ts` (`s1Key` + non-mutasi + `shouldCancel`) | Benchmark `logo jpeg70` & uji negatif near-white + PNG transparan |
| **2C** | Selective AA reconstruction + clamped edge-aware sharpening + thin-detail & letter-hole guard | Benchmark teks kecil, garis tipis, logo bersih, dan ilustrasi |
| **2D** | Benchmark penuh 10 kategori (16 metrik), regression tests, dan laporan `PHASE_1_IMPLEMENTATION.md`, `PHASE_1_BENCHMARK.md`, `PHASE_1_REPORT.md` | Full test suite + verifikasi 10 kriteria penerimaan |

---

## 10. Status Tahap 1

**SELESAI (Audit Saja).** Tidak ada kode produksi yang dimodifikasi dan tidak ada build/test yang dijalankan karena perubahan terbatas pada dokumentasi audit ini. **Menunggu persetujuan eksplisit pengguna sebelum memulai Tahap 2A.**
