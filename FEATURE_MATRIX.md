# FEATURE_MATRIX.md — Matriks Kapabilitas vs Target Profesional

Dokumen ini membandingkan kondisi aplikasi saat ini terhadap target platform kelas profesional (`id.vectorizer.ai` dan spesifikasi Master Prompt Fase 2–9).

Legenda Status:
- **Tersedia (Berfungsi)** — Berjalan end-to-end dengan hasil nyata.
- **Parsial / Perlu Perbaikan** — Ada implementasi dasar, namun memiliki keterbatasan, bug, atau belum sesuai spesifikasi penuh.
- **Belum Tersedia** — Belum ada implementasi sama sekali.

---

## 1. Core Vectorization Engine (Phase 2)

| Fitur / Kapabilitas | Status Saat Ini | Detail Implementasi / Kesenjangan |
|---|---|---|
| Upload PNG, JPG, JPEG, WEBP | **Tersedia** | Dimensi asli dipertahankan (`High Quality`) + pilihan `Fast Preview` (≤800px) dan peringatan memori untuk gambar besar (`resolutionPolicy.ts`). Masih belum mendukung impor TIFF/SVG input. |
| Automatic image preprocessing | **Tersedia** | `preprocess.ts` + Stage 2B/2C (`adaptivePreprocess.ts`) dengan mode auto-gating `adaptive_preprocess: boolean \| 'auto'` (aktif hanya untuk profil terdegradasi/JPEG; jalur clean/thin-line/text tetap legacy 0 drift, cache `s1Key` terisolasi), bilateral filter, 2× upsample, `grayscale`, & `monochrome`. |
| Automatic background detection | **Tersedia** | `detectBorderBackgroundColor` di `quantize.ts` memindai perimeter & sudut gambar secara deterministik saat `auto_remove_background` aktif, plus opsi AI Vision & hapus manual di palet. |
| Object segmentation | **Parsial** | Berbasis regionalisasi warna 4-connected + resolusi saddle diagonal (`planarGraph.ts`). Kontrak opsional *ML probability guidance maps* (`MlGuidanceMaps`) sudah *ready-to-wire*, tetapi bobot `model.pt` belum ada/belum terlatih sehingga default memakai geometri lokal. |
| Edge detection & sub-pixel tracing | **Tersedia** | Tracing half-edge planar dengan bobot anti-aliasing sub-piksel (`computeSubpixelAaRing`) dan hook opsional *soft-weighting* `edgeProb` / `cornerProb` saat `MlGuidanceMaps` valid tersedia (tanpa map = byte-identical). |
| Contour extraction & hole nesting | **Tersedia** | Loop luar positif + loop lubang negatif + containment hierarchy (`cutouts` & `stacked`). |
| Color recognition & quantization | **Tersedia** | Kuantisasi 32-bit ARGB, default `color_space: 'redmean'` (`palette_tolerance: 22`, `min_area_px: 3.0`), `oklabDeltaE` unscaled standar (`A-10`), konsistensi OKLab pada `medianCut`/`isBlendBetweenCentroids`/`paletteRules` (`A-01`), pembobotan alpha centroid di `averageBucket`, serta cutoff `a < 124` dipertahankan demi `AlphaExact` (`A-05`; stroke tipis seragam `alpha < 124` masih terbuang). |
| Bezier curve fitting & path opt | **Tersedia** | 5 primitif (`line`, `cubic`, `quadratic`, `circular_arc`, `elliptical_arc`), Taubin smoothing, Schneider spline, serta fitting `tryFitEllipticalArc` berbasis Halíř–Flusser (1998) + validasi `sampleEllipticalArc`. |
| Noise removal | **Tersedia** | `min_area_px` (default `3.0`) + bilateral denoise + pembersihan komponen kecil. |
| Automatic vector generation (non-raster SVG) | **Tersedia** | Menghasilkan `<path>`, `<circle>`, `<ellipse>`, `<rect>` murni tanpa `<image>` tertanam. |

---

## 2. Deep Learning Pipeline — Python & PyTorch (Phase 3)

| Komponen | Status Saat Ini | Kesenjangan |
|---|---|---|
| Dataset raster & ground-truth SVG | **Tersedia (Generator)** | `ml/datasets/generate_dataset.py` menghasilkan 5 keluarga grafik SVG ground-truth + pasangan raster terdegradasi (split 70/15/15 + hash SHA-256). |
| Data preprocessing pipeline (Python) | **Tersedia** | `ml/preprocessing/pipeline.py` memuat tensor RGBA 4-channel, mask segmentasi, peta edge/corner, dan augmentasi berpasangan. |
| Arsitektur AI (U-Net, DeepLabV3+, Edge/Corner Heads) | **Tersedia (Kode)** | `ml/models/architectures.py` mengimplementasikan `VectorUNet` & `DeepLabV3PlusBackbone` multi-task + ekspor ONNX (belum dilatih bobot `model.pt` di repo). |
| Training & validation scripts + metrics logging | **Tersedia** | `ml/training/train.py` mendukung AMP CUDA/CPU, Dice+BCE+Edge loss, logging CSV/JSON (`train_loss`, `val_loss`, `mIoU`, `boundary_f1`, `chamfer_px`), serta evaluasi hold-out test di `ml/evaluation/evaluate.py`. |
| Checkpoint & model versioning | **Tersedia** | Checkpoint terversi disimpan ke `ml/checkpoints/v{version}/` beserta `config.yaml`, `metrics.json`, dan `latest.json` (bobot belum disertakan sebelum training dijalankan di env PyTorch). |
| Inference API terpisah + fallback CPU | **Tersedia (Siap Pakai / Tanpa Bobot `model.pt`)** | `ml/inference/app.py` (FastAPI, kini mendukung `corner_png_base64` opsional saat `return_maps=True`) & proxy `/api/ml/status`, `/api/ml/segment` (`returnMaps` opsional default `false`, validasi ketat magic PNG + base64 + batas ukuran respons) terhubung ke `MlGuidanceMaps` & isolasi cache Stage 3/4. Bobot `model.pt` terlatih belum ada; teruji dengan *synthetic guidance maps* dan fallback penuh ke engine TypeScript Web Worker. |

---

## 3. Pengaturan Vektor Profesional (Phase 4)

| Pengaturan | Status Saat Ini | Detail / Kesenjangan |
|---|---|---|
| Detail level (`low` / `medium` / `high` / `custom`) | **Tersedia** | Preset terpadu di `InspectorPanel.tsx` & `presets.ts` yang otomatis menyetel `min_area_px`, `curve_error_tolerance`, dan `path_optimization` (atau kembali ke `custom` saat diubah manual). |
| Number of colors (`max_colors`) | **Tersedia** | 0 (Otomatis) hingga 256 warna, serta mode `limited_color` yang mengunci batas warna maksimum (`<= 16`). |
| Color precision / tolerance | **Tersedia** | `palette_tolerance` (2–96, default `22`) dan `color_space` (`'redmean'` default / `'oklab'`). |
| Noise reduction / Restoration | **Tersedia** | `restoration_mode` (`off`, `light`, `strong`, `flat`) + `adaptive_preprocess` (`false` / `true` / `'auto'`). |
| Corner threshold | **Tersedia** | `corner_threshold_deg` (`15°–120°`) terhubung langsung dari `InspectorPanel.tsx` ke `fitPlanarCurves` di `planarGraph.ts`. |
| Curve smoothness | **Tersedia** | Slider `curve_error_tolerance` (0.20–1.50 px). |
| Path optimization (`minimal` / `balanced` / `aggressive`) | **Tersedia** | Mengatur toleransi penyederhanaan kurva, penggabungan segmen kolinear (`aggressive`), dan presisi angka SVG (`3` / `2` / `1` desimal). |
| Background removal toggle | **Tersedia** | Sakelar satu-klik `auto_remove_background` di `InspectorPanel.tsx` + per-warna di `PalettePanel`. |
| Transparent background | **Tersedia** | Output SVG transparan secara default jika latar dihapus atau alfa asli transparan. |
| Black & White mode (`monochrome`) | **Tersedia** | Mode konversi hitam-putih dengan Otsu adaptive thresholding otomatis atau slider threshold manual (`1–254`). |
| Outline mode (`pure_outline`) | **Tersedia** | Mengubah seluruh bentuk hasil menjadi garis tepi murni (`fill="none"`) dengan pengaturan lebar stroke (`outline_stroke_width`). |
| Color mode (`full_color` / `limited_color` / `grayscale` / `monochrome` / `pure_outline`) | **Tersedia** | Seluruh 5 mode warna terhubung penuh ke engine `preprocess.ts`, `quantize.ts`, `shapesAndExport.ts`, dan `InspectorPanel.tsx`. |

---

## 4. Vector Editor (Phase 5)

| Fitur Editor | Status Saat Ini | Kesenjangan |
|---|---|---|
| Original / Vector / Planar / Split preview | **Tersedia** | 4 tab viewport + split slider bekerja. |
| Zoom in/out | **Tersedia** | `maxWidth: '100%'` dihapus; mendukung zoom `10%–800%`, tombol +/-, serta *Ctrl+Wheel zoom* (`VectorViewport.tsx`, `viewportMath.ts`). |
| Pan canvas (geser drag) | **Tersedia** | *Pointer drag-pan* langsung pada kanvas dengan batas klem aman (`clampPanOffset`) dan isolasi kontrol split slider. |
| Fit to screen | **Tersedia** | `computeFitZoom` dinamis berbasis `ResizeObserver` pada viewport + klik tombol Fit atau klik ganda kanvas. |
| Transparent checkerboard | **Tersedia** | Checker terang (`Alfa`) dan gelap (`Gelap`). |
| Background color selection | **Tersedia** | 3 preset (`Alfa`/`Terang`/`Gelap`) + color picker latar belakang kanvas kustom (`Latar`) yang tersinkron ke `VectorDocument.canvasBackground` & ekspor. |
| Undo / Redo | **Tersedia** | `useEditorHistory` + pintasan keyboard (`Ctrl+Z`, `Ctrl+Shift+Z`, `Ctrl+Y`) untuk parameter, palet, layer, warna, latar, hapus objek, dan drag node Bézier. |
| Layer management | **Tersedia** | `LayerPanel.tsx` di tab `Layer`: daftar layer urut-z (`Atas = Depan`), toggle tampil/sembunyi, kunci/buka kunci, serta naik/turun urutan. |
| Object selection (klik pada kanvas) | **Tersedia** | `EditorCanvas.tsx` merender elemen React SVG terkelola (tanpa `dangerouslySetInnerHTML`) dengan seleksi klik langsung & indikator batas aktif. |
| Path editing (node/anchor/handle Bézier) | **Tersedia** | Mode alat `Node` menampilkan titik anchor (sudut tajam vs kurva halus) dan handle kontrol Bézier `cp1`/`cp2` yang dapat digeser langsung. |
| Color editing per objek | **Tersedia** | Color picker `#RRGGBB` + slider opasitas per objek terpilih di `LayerPanel.tsx`. |
| Delete & Export selected object | **Tersedia** | Hapus objek terpilih (`Delete`/`Backspace` atau tombol Hapus) serta centang `Ekspor Hanya Objek Terpilih` untuk SVG, DXF, PDF, EPS, dan PNG. |

---

## 5. Ekspor Profesional (Phase 6)

| Format / Kemampuan | Status Saat Ini | Kesenjangan |
|---|---|---|
| SVG (Editable Vector Paths) | **Tersedia** | Mendukung `path`, `circle`, `ellipse`, `rect`, `fill-rule="evenodd"`, serta injeksi latar kustom/transparan. |
| DXF (`R12`, `R2000`, `R2018`) | **Tersedia** | Sampling adaptif berbasis toleransi error (`sampleCubicAdaptive`, `sampleQuadraticAdaptive`, `sampleCircularArcAdaptive`, `sampleEllipticalArcAdaptive`) dan orientasi sudut `ARC` akurat untuk `R12`, `R2000`, dan `R2018`. |
| PDF (Vector) | **Tersedia** | `pdfExporter.ts`: generator PDF 1.4 vektor murni (`m`/`l`/`c`/`h`/`f`/`f*`/`S`, `/ExtGState` alfa parsial, tanpa gambar raster). |
| EPS (PostScript Vector) | **Tersedia** | `epsExporter.ts`: generator vektor `EPSF-3.0` (`moveto`/`lineto`/`curveto`/`eofill`/`stroke`) dengan komposit latar untuk Illustrator/CorelDRAW. |
| PNG (Rasterized High-DPI Export) | **Tersedia** | `pngExporter.ts`: ekspor PNG `1×`, `2×`, `4×` dengan pilihan latar transparan atau warna solid kustom. |
| Pembersihan metadata & optimasi ukuran file | **Tersedia** | `svgOptimizer.ts` & `output.compact_export` (`omitGapFiller`, `mergeSameColorPaths` compound `evenodd`, penghapusan `data-*`/`id`, pembulatan koordinat, minifikasi path `d`). Trade-off: `omitGapFiller` mengecilkan SVG signifikan (~40% pada dataset real-world) namun berpotensi memunculkan celah anti-alias tipis antar-shape bila tanpa `<g id="gap-filler">`. |

---

## 6. Pengalaman Pengguna (Phase 7) & Performa (Phase 8)

| Fitur UX / Performa | Status Saat Ini | Kesenjangan |
|---|---|---|
| Drag and drop upload | **Tersedia** | Overlay dropzone layar-penuh visual dengan pelacakan `dragDepth` untuk PNG/JPG/JPEG/WebP pada resolusi penuh (`App.tsx`). |
| Progress indicator & loading state | **Tersedia** | Bar progres 5 tahap real-time (`Preprocess → Quantization → Planar Graph → Curve Fitting → Export`) dengan persentase langsung dari Web Worker. |
| Download panel terstruktur | **Tersedia** | Panel ekspor di `InspectorPanel.tsx` mendukung SVG (standar/teroptimasi), DXF, PDF Vektor, EPS PostScript, PNG `1×/2×/4×`, warna latar kustom, estimasi ukuran KB, salin XML SVG, dan `Simpan ke Riwayat Cloud`. |
| Conversion history + Database | **Tersedia** | Firebase Auth (Google Sign-In) + Cloud Firestore `/conversions/{conversionId}` dengan aturan keamanan `firestore.rules` tervalidasi ESLint, `HistoryDrawer`, ubah nama, hapus, serta rehidrasi snapshot SVG (`svgHydrator.ts`) ke `VectorDocument` editable. |
| Responsive layout | **Tersedia** | Grid adaptif 1 kolom (mobile) ke 3 kolom (desktop). |
| Off-main-thread Web Worker | **Tersedia** | `src/workers/vectorizer.worker.ts` + `VectorJobClient` dengan Transferable `ArrayBuffer` satu kali per sumber, debounce `60ms`, pembatalan job, dan proteksi hasil usang. |
| Stage caching, job queue, large image support (>800px) | **Tersedia** | `PipelineStageCache` menyimpan 5 tahap independen sehingga perubahan parameter hilir melewati tahap hulu; gambar besar diproses pada resolusi asli atau `Fast Preview`. |
| Benchmark 10 kategori gambar & Deployment Guide | **Tersedia** | `src/engine/benchmark.test.ts` lulus 10/10 kategori (pure-vector non-raster, optimasi SVG `-7.7%` s.d. `-18.7%`, `1280×720` selesai `871.8ms`) dan `DEPLOYMENT_GUIDE.md` siap digunakan. |
