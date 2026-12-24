# DEVELOPMENT_ROADMAP.md — Peta Jalan Pengembangan Bertahap

Setiap fase harus diselesaikan, diuji (`npm run lint`, `npm run build`, automated test), divalidasi, dan didokumentasikan sebelum melanjutkan ke fase berikutnya.

---

## Daftar Klasifikasi Audit (Ringkasan Terkini — Pasca Prioritas 7 Benchmark & Deployment Guide)

1. **Fitur yang Sudah Tersedia & Teruji (`44/44` test TypeScript + `10/10` kategori benchmark + `3/3` test Python `ml/` + ESLint security rules):**
   - Upload PNG/JPG/JPEG/WebP (klik atau *full-viewport visual Drag & Drop overlay*) dengan dimensi asli (`High Quality`), pilihan `Fast Preview` (≤800px), serta peringatan memori untuk gambar besar (`>1.2 MP`) + 3 gambar sampel.
   - Engine vektorisasi planar 32-bit RGBA 5 tahap di Web Worker (`src/workers/vectorizer.worker.ts`) dengan Transferable `ArrayBuffer`, `PipelineStageCache`, pembatalan job, debounce `60ms`, progres bertahap, dan proteksi hasil usang.
   - **Interactive Vector Editor (`src/editor/*`, `EditorCanvas.tsx`, `LayerPanel.tsx`)**: Model `VectorDocument` terstruktur menggantikan `dangerouslySetInnerHTML`, seleksi objek langsung di kanvas, Panel Layer (lihat/sembunyikan/kunci/urutan-z), edit warna & opasitas per objek, edit anchor & handle Bézier (`cp1`/`cp2`), pemilih warna latar belakang kanvas kustom, hapus & ekspor objek terpilih saja (SVG/DXF/PDF/EPS/PNG), serta **Undo / Redo** terpadu (`Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y`).
   - **Cloud Conversion History & Google Auth (`src/firebase.ts`, `historyService.ts`, `svgHydrator.ts`, `HistoryDrawer.tsx`, `ErrorBoundary.tsx`)**: Autentikasi Google, CRUD Firestore `/conversions/{conversionId}` bervalidasi `firestore.rules` (lulus ESLint & terdeploy), simpan parameter + snapshot SVG (dengan batas aman ukuran `250.000` karakter), ubah nama, hapus, serta muat ulang ke editor vector editable.
   - **Pipeline Deep Learning Python & PyTorch Terisolasi (`ml/`)**: Generator pasangan SVG–raster (`generate_dataset.py` 70/15/15 split), PyTorch `VectorSegmentationDataset`, arsitektur **`VectorUNet`** & **`DeepLabV3PlusBackbone`** + ekspor ONNX, skrip `train.py` & `evaluate.py`, server FastAPI `ml/inference/app.py`, panduan `ml/README.md`, serta integrasi opsional `/api/ml/status` & `/api/ml/segment` dengan *graceful fallback* ke engine TypeScript *(catatan jujur: bobot `model.pt` perlu dilatih di environment GPU/CPU ber-PyTorch)*.
   - **Suite Benchmark 10 Kategori & Panduan Deployment (`src/engine/benchmark.test.ts`, `DEPLOYMENT_GUIDE.md`)**: Pengujian otomatis terukur pada 10 jenis gambar (logo sederhana/kompleks, kartun, ilustrasi, line art, banyak warna, foto/gradasi, transparan, resolusi rendah, resolusi tinggi `1280×720`) beserta checklist deployment produksi lengkap.
   - Viewport zoom `10%–800%` (tanpa blokir `maxWidth`), *drag-pan*, *Ctrl+Wheel zoom*, dan *Fit to Screen* dinamis via `ResizeObserver`.
   - Ekspor profesional multi-format (`src/engine/exporters/*`): **SVG Optimizer** (hapus metadata, presisi `1d/2d/3d`, minifikasi), **DXF** (`R12`/`R2000`/`R2018` sampling adaptif), **PDF Vektor 1.4**, **EPS PostScript (`EPSF-3.0`)**, **PNG High-DPI (`1×/2×/4×`)**, serta pemilih warna latar belakang ekspor kustom & ekspor objek terpilih.
   - Pengaturan Vektor Profesional terhubung penuh ke engine: `Color Mode` (`full_color`, `limited_color`, `grayscale`, `monochrome` Otsu/manual, `pure_outline` + ketebalan stroke), `Detail Level` (`low`/`medium`/`high`/`custom`), `Corner Threshold` (`15°–120°`), `Path Optimization` (`minimal`/`balanced`/`aggressive`), serta `Auto Background Removal`.
   - Dokumentasi in-app (`ArchitectureDocs.tsx`) jujur terhadap arsitektur Web Worker + Geometri Komputasi + AI Vision Advisor, dan helper preset/hex sudah dikonsolidasi (`src/engine/presets.ts`).
2. **Fitur yang Memerlukan Environment Eksternal:**
   - Eksekusi training bobot aktual `ml/checkpoints/v0.1.0/model.pt` pada mesin dengan `torch`/`CUDA` (lihat `ml/README.md`).
   - Konfigurasi env opsional `GEMINI_API_KEY` (fitur AI Vision Advisor) dan `ML_INFERENCE_URL` (layanan FastAPI PyTorch) di environment produksi (lihat `DEPLOYMENT_GUIDE.md`).
3. **Aset/Dependensi Sisa yang Sengaja Dipertahankan:**
   - Dependensi tak terpakai (`motion`, `autoprefixer`, `bun.lock`) & aset screenshot sisa di `public/assets/aistudio/` tidak dihapus agar tetap aman dan non-destruktif.

---

## Prioritas & Tahapan Eksekusi

### Prioritas 1 — Fondasi Engine, Perbaikan Bug Kritis & Pengaturan Profesional — **SELESAI**
**Modul yang dikerjakan:** `src/engine/types.ts`, `src/engine/presets.ts`, `src/engine/resolutionPolicy.ts`, `src/engine/preprocess.ts`, `src/engine/quantize.ts`, `src/engine/planarGraph.ts`, `src/engine/shapesAndExport.ts`, `src/components/viewportMath.ts`, `src/components/VectorViewport.tsx`, `src/components/InspectorPanel.tsx`, `src/components/ArchitectureDocs.tsx`, `src/App.tsx`.
- [x] Perbaikan bug zoom `maxWidth` di `VectorViewport.tsx` + *drag-pan* + *Fit-to-Screen* dinamis.
- [x] Perbaikan ekspor DXF `R12`/`R2000`/`R2018` dengan sampling kurva adaptif untuk `cubic`, `quadratic`, `circular_arc`, dan `elliptical_arc`.
- [x] Hapus pemotongan paksa 800px pada upload, pertahankan dimensi asli + mode `Fast Preview` & peringatan memori.
- [x] Tambah deteksi & penghapusan background otomatis deterministik (`detectBorderBackgroundColor`).
- [x] Tambah `ColorMode`, `DetailLevel`, `CornerThreshold`, `PathOptimization`, `Monochrome` Otsu/manual, dan `Pure Outline`.
- [x] Konsolidasi kode duplikat (`presets.ts`) & pembaruan dokumentasi `ArchitectureDocs.tsx`.
- [x] Tervalidasi oleh 28 test lama + test baru (total 34 test lulus).

### Prioritas 2 — Performa Web Worker & Pipeline Bertahap Non-Blocking — **SELESAI**
**Modul yang dikerjakan:** `src/workers/vectorizer.worker.ts`, `src/engine/stageCache.ts`, `src/services/vectorJobClient.ts`, `src/engine/vectorizer.ts`, `src/engine/planarGraph.ts`.
- [x] Pemisahan 5 tahap tegas: `Preprocessing → Quantization → Planar Graph → Curve Fitting → Export`.
- [x] Web Worker off-main-thread dengan Transferable `ArrayBuffer` satu kali per gambar, laporan progres real-time, pembatalan job lama, debounce `60ms`, dan guard hasil usang.
- [x] Cache antar-tahap (`PipelineStageCache`) sehingga perubahan parameter hilir melewati tahap hulu.
- [x] Tervalidasi oleh unit test Stage Cache dan `VectorJobClient`.

### Prioritas 3 — Professional Export Suite: PDF, EPS, PNG, & SVG Optimizer (Fase 6) — **SELESAI**
**Modul yang dikerjakan:** `src/engine/exporters/geometryMath.ts`, `src/engine/exporters/svgOptimizer.ts`, `src/engine/exporters/pdfExporter.ts`, `src/engine/exporters/epsExporter.ts`, `src/engine/exporters/pngExporter.ts`, `src/engine/exporters/dxfExporter.ts`, `src/engine/exporters/index.ts`, `src/components/InspectorPanel.tsx`.
- [x] Ekspor vektor PDF 1.4 murni (operator path `m`/`l`/`c`/`h`/`f`/`f*`/`S` + `/ExtGState` alfa parsial tanpa gambar raster).
- [x] Ekspor vektor EPS PostScript (`EPSF-3.0`) standar Illustrator/CorelDRAW dengan komposit warna latar.
- [x] Ekspor PNG High-DPI (`1×/2×/4×`) dengan pilihan latar transparan atau warna kustom.
- [x] Optimizer SVG (hapus metadata editor, presisi koordinat `1d/2d/3d`, minifikasi spasi & path, estimasi ukuran file).
- [x] Tervalidasi oleh 4 test ekspor baru (total 38 test lulus).

### Prioritas 4 — Interactive Vector Editor & Manajemen Dokumen (Fase 5) — **SELESAI**
**Modul yang dikerjakan:** `src/editor/useEditorHistory.ts`, `src/editor/VectorDocument.ts`, `src/components/LayerPanel.tsx`, `src/components/EditorCanvas.tsx`, `src/components/VectorViewport.tsx`, `src/components/InspectorPanel.tsx`, `src/App.tsx`.
- [x] Ganti `dangerouslySetInnerHTML` di kanvas editor menjadi struktur `VectorDocument` editable dengan React SVG elements (`EditorCanvas.tsx`).
- [x] Seleksi objek langsung di kanvas, Panel Layer (lihat/sembunyikan/kunci/urutan-z), Edit warna & opasitas per objek, Edit titik/node & handle Bézier (`cp1`/`cp2`), Hapus objek terpilih, Ekspor hanya objek terpilih lintas format (SVG/DXF/PDF/EPS/PNG), pemilih warna latar belakang kanvas kustom, dan **Undo / Redo** menyeluruh (`Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y`).
- [x] Tervalidasi oleh 3 test baru untuk `VectorDocument`, `moveLayerNode` + ekspor objek terpilih, dan `useEditorHistory` (total 41 test lulus).

### Prioritas 5 — Modern UX, Database, & Riwayat Konversi (Fase 7 & Fase 8B) — **SELESAI**
**Modul yang dikerjakan:** `firebase-blueprint.json`, `firestore.rules`, `eslint.config.mjs`, `security_spec.md`, `src/firebase.ts`, `src/services/historyPayload.ts`, `src/services/historyService.ts`, `src/editor/svgHydrator.ts`, `src/components/ErrorBoundary.tsx`, `src/components/HistoryDrawer.tsx`, `src/components/TopBar.tsx`, `src/components/InspectorPanel.tsx`, `src/main.tsx`, `src/App.tsx`.
- [x] Provisioning Firebase Firestore + Google Authentication beserta `firebase-blueprint.json`, `security_spec.md`, dan `firestore.rules` (Eight Pillars, tervalidasi ESLint & terdeploy).
- [x] Persistensi riwayat konversi persisten (simpan, cari, ubah nama, hapus, muat ulang) beserta rehidrasi snapshot SVG (`svgHydrator.ts`) menjadi `VectorDocument` editable.
- [x] Overlay Drag & Drop visual layar-penuh (`dragDepthRef`), `ErrorBoundary`, serta tombol `Simpan ke Riwayat Cloud` pada tab Ekspor.
- [x] Tervalidasi oleh 2 test baru (`historyPayload` & `svgHydrator`, total 43 test lulus) serta `npx eslint firestore.rules`.

### Prioritas 6 — Deep Learning Pipeline Python & PyTorch (Fase 3) — **SELESAI (Kode & Integrasi Siap; Training Bobot Menunggu Runtime PyTorch)**
**Modul yang dikerjakan:** `ml/requirements.txt`, `ml/README.md`, `ml/configs/default_train.yaml`, `ml/datasets/generate_dataset.py`, `ml/preprocessing/pipeline.py`, `ml/models/architectures.py`, `ml/training/train.py`, `ml/evaluation/evaluate.py`, `ml/inference/app.py`, `ml/tests/test_ml_pipeline.py`, `src/services/mlInferenceClient.ts`, `server.ts`, `.env.example`.
- [x] Generator dataset raster–SVG sintetis & terdegradasi dengan pembagian 70% train / 15% val / 15% hold-out test dan hash SHA-256.
- [x] Preprocessing dataset PyTorch + arsitektur `VectorUNet` & pembanding `DeepLabV3PlusBackbone` multi-task (`seg`, `edge`, `corner`, `primitive`) + ekspor ONNX.
- [x] Skrip `train.py` (AMP, Dice+BCE+Edge loss, pencatatan loss/mIoU/F1/Chamfer, checkpoint terversi `v{version}`) dan `evaluate.py` (evaluasi hold-out `test` split).
- [x] FastAPI Inference Service (`ml/inference/app.py`, GPU CUDA + fallback CPU) & rute Express `/api/ml/status`, `/api/ml/segment` dengan *graceful fallback* ke engine TypeScript.
- [x] Tervalidasi oleh 3 test Python `ml/tests/test_ml_pipeline.py` (`py_compile` seluruh file Python + manifest/split) dan test 44 `mlInferenceClient`. *(Tidak mengklaim bobot terlatih karena container Node.js tidak menyertakan wheel PyTorch/CUDA.)*

### Prioritas 7 — Pengujian Komprehensif 10 Kategori Gambar & Deployment Guide (Fase 9 & Final) — **SELESAI**
**Modul baru:** `src/engine/benchmark.test.ts`, `DEPLOYMENT_GUIDE.md`, dan pembaruan akhir seluruh dokumentasi teknis (`APP_AUDIT.md`, `FEATURE_MATRIX.md`, `SYSTEM_ARCHITECTURE.md`, `DEVELOPMENT_ROADMAP.md`).
- [x] Suite benchmark otomatis 10 kategori gambar lulus (`2.716s` total):
  - `logo_sederhana` (160×160): 2 warna, 3 bentuk, 4 kurva, SVG `0.86KB → 0.70KB (-18.7%)`, `144.1ms`
  - `logo_kompleks` (240×200): 6 warna, 7 bentuk, 13 kurva, SVG `3.21KB → 2.84KB (-11.7%)`, `369.7ms`
  - `kartun` (180×180): 4 warna, 8 bentuk, 12 kurva, SVG `2.61KB → 2.23KB (-14.6%)`, `180.1ms`
  - `ilustrasi` (220×160): 7 warna, 9 bentuk, 19 kurva, SVG `4.91KB → 4.44KB (-9.7%)`, `166ms`
  - `line_art` (160×160): 2 warna, 5 bentuk, 4 kurva, SVG `1.16KB → 0.96KB (-17.0%)`, `89.9ms`
  - `banyak_warna` (160×160): 16 warna, 16 bentuk, 0 kurva, SVG `4.65KB → 3.87KB (-16.8%)`, `145.5ms`
  - `foto_gradasi` (160×120): 12 warna, 28 bentuk, 97 kurva, SVG `20.31KB → 18.76KB (-7.7%)`, `231.5ms`
  - `transparan_alfa` (160×160): 3 warna, 3 bentuk, 17 kurva, SVG `1.92KB → 1.73KB (-9.5%)`, `86.8ms`
  - `resolusi_rendah` (120×120): 2 warna, 2 bentuk, 32 kurva, SVG `3.98KB → 3.67KB (-7.9%)`, `242.6ms`
  - `resolusi_tinggi` (1280×720): 5 warna, 5 bentuk, 6 kurva, SVG `2.07KB → 1.81KB (-12.8%)`, `871.8ms`
- [x] Seluruh 10 hasil dikonfirmasi berupa path vektor murni (tanpa raster `<image>` tertanam), terkompresi oleh SVG Optimizer (`-7.7%` hingga `-18.7%`), dan memenuhi batas kualitas warna/bentuk/kecepatan.
- [x] `DEPLOYMENT_GUIDE.md` dibuat lengkap (environment variables, security rules, build/test commands, produksi Node.js, dan layanan FastAPI PyTorch opsional).
