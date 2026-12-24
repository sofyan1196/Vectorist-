# APP_AUDIT.md — Audit Menyeluruh Aplikasi Vektoris Studio

**Tanggal Audit Awal:** 2026-12-10  
**Pembaruan Terakhir:** 2026-12-24 (Pasca Prioritas 7 Benchmark 10 Kategori & `DEPLOYMENT_GUIDE.md`)  
**Target Referensi:** Kelas platform profesional (seperti `id.vectorizer.ai`)  
**Aturan Audit:** Seluruh status diverifikasi langsung terhadap implementasi aktual, unit test (`44/44` TypeScript + `10/10` kategori benchmark + `3/3` Python `unittest` & `py_compile`), ESLint security rules (`npx eslint firestore.rules`), `npm run lint`, dan `npm run build`. Tidak ada fitur lama yang dihapus.

---

## 1. Ringkasan Eksekutif & Status Saat Ini

Vektoris Studio adalah **aplikasi SPA React + Vite dengan server Express ringan** yang menjalankan mesin vektorisasi **Geometri Komputasi deterministik berbasis Web Worker (`src/workers/vectorizer.worker.ts`) dengan Transferable `ArrayBuffer` & Stage Caching 5 tahap** (`src/engine/*`), **Interactive Vector Editor (`src/editor/*`, `EditorCanvas.tsx`, `LayerPanel.tsx`)**, **Persistensi Cloud Firebase Firestore + Google Auth (`src/firebase.ts`, `src/services/historyService.ts`, `HistoryDrawer.tsx`)**, **AI Vision Advisor** (`/api/ai/analyze` via `@google/genai`), serta **Pipeline Deep Learning Python & PyTorch terisolasi (`ml/`)** yang terhubung opsional melalui `/api/ml/status` & `/api/ml/segment` dengan *graceful fallback* penuh ke mesin Geometri Komputasi TypeScript (bobot `model.pt` terlatih belum disertakan sebelum `train.py` & `evaluate.py` dijalankan di lingkungan PyTorch target).

---

## 2. Inventaris Struktur Project & Tech Stack

### 2.1 Struktur Direktori
- `/` (Root): `package.json`, `tsconfig.json`, `vite.config.ts`, `server.ts`, `index.html`, `metadata.json`, `.env.example`, `.gitignore`, `firebase-applet-config.json`, `firebase-blueprint.json`, `firestore.rules`, `eslint.config.mjs`, `security_spec.md`, `DEPLOYMENT_GUIDE.md`, `bun.lock` (sisa lockfile tidak terpakai).
- `/src`: `App.tsx`, `main.tsx` (dibungkus `ErrorBoundary`), `firebase.ts`, `index.css`.
- `/src/editor`:
  - `VectorDocument.ts` — Model dokumen vektor editable (`VectorDocument`, `VectorLayer`), mutator layer (visibilitas, kunci, urutan-z, warna/alfa, hapus, latar kustom), `moveLayerNode` (anchor & handle Bézier), serta serializer SVG & `buildVectorResultFromDocument` untuk ekspor dokumen hidup / objek terpilih saja.
  - `svgHydrator.ts` — Parser SVG deterministik (`parseSvgPathToLoops`, `hydrateVectorDocumentFromSvg`) untuk merehidrasi snapshot SVG tersimpan di cloud menjadi `VectorDocument` + `VectorizeResult` editable lengkap.
  - `useEditorHistory.ts` — Stack **Undo / Redo** terpadu (`createHistoryState`, `pushHistoryState`, `replacePresentState`, `pushCheckpointState`, `undoHistoryState`, `redoHistoryState`).
- `/src/components`:
  - `TopBar.tsx` — Header navigasi, tombol `Riwayat` (dengan badge jumlah), kontrol Masuk/Keluar Google Auth, dan tombol unggah.
  - `HistoryDrawer.tsx` — Panel geser riwayat konversi cloud (simpan konversi, pencarian judul, pratinjau SVG aman via `data:image/svg+xml`, ubah nama inline, muat ulang, hapus).
  - `ErrorBoundary.tsx` — Penangkap error runtime React & parser pesan `FirestoreErrorInfo`.
  - `PalettePanel.tsx` — Pemilih 3 sampel bawaan, daftar warna ARGB, slider toleransi, dan aturan palet (kunci, gabung, remap, transparan).
  - `EditorCanvas.tsx` — Renderer React SVG terkelola (menggantikan `dangerouslySetInnerHTML`) dengan seleksi objek klik langsung, outline seleksi adaptif zoom, dan drag handle anchor/Bézier (`cp1`/`cp2`).
  - `LayerPanel.tsx` — Manajemen layer urut-z (tampil/sembunyi, kunci, maju/mundur), edit warna & opasitas per objek, hapus, dan ekspor objek terpilih.
  - `VectorViewport.tsx` & `viewportMath.ts` — Pratinjau 4 mode (`vector`, `split`, `planar`, `raster`), toolbar alat `Pilih`/`Node`, tombol `Undo`/`Redo`, warna latar kanvas (`Alfa`/`Terang`/`Gelap`/`Latar` kustom), zoom `10%–800%` tanpa blokir `maxWidth`, *drag-pan*, *Ctrl+Wheel zoom*, *Fit to Screen* dinamis via `ResizeObserver`, indikator progres 5 tahap, dan statistik kuantitatif.
  - `InspectorPanel.tsx` — 4 tab: `Parameter` (`ColorMode`, `DetailLevel`, `CornerThreshold`, `PathOptimization`, `Auto Background Removal`), `Layer`, `AI`, dan `Ekspor` (ekspor dokumen penuh atau objek terpilih ke SVG teroptimasi, DXF, PDF Vektor, EPS PostScript, PNG High-DPI `1×/2×/4×`, warna latar ekspor kustom, salin XML SVG, tombol `Simpan ke Riwayat Cloud`, pratinjau JSON/XML).
  - `ArchitectureDocs.tsx` — Dokumentasi arsitektur aktual (Web Worker + Geometri Komputasi + AI Vision Advisor) dan tabel parameter terbaru.
- `/src/engine/exporters`:
  - `geometryMath.ts` — Konversi kurva (`quadratic`, `circular_arc`, `elliptical_arc`, `circle`, `ellipse`, `rounded_rect`) ke Bézier kubik presisi & komposisi warna latar.
  - `svgOptimizer.ts` — Penghapusan metadata editor (`data-*`, `id`), pembulatan presisi koordinat (`1d/2d/3d`), minifikasi spasi path, dan injeksi latar opsional.
  - `pdfExporter.ts` — Generator dokumen vektor murni PDF 1.4 (`m`/`l`/`c`/`h`/`f`/`f*`/`S`, `/ExtGState` alfa parsial, tanpa gambar raster).
  - `epsExporter.ts` — Generator vektor Encapsulated PostScript (`EPSF-3.0`) untuk kompatibilitas Illustrator/CorelDRAW.
  - `pngExporter.ts` — Rasterizer PNG High-DPI (`1×/2×/4×`) berbasis SVG ke Canvas 2D dengan latar transparan atau warna kustom.
  - `dxfExporter.ts` & `index.ts` — Ekspor DXF terpadu & barrel module.
- `/src/engine`:
  - `types.ts` — Skema tipe konfigurasi (`ColorMode`, `DetailLevel`, `PathOptimizationLevel`, `InputResolutionMode`, `PipelineProgress`, `PipelineStageReport`), segmen kurva, grafik planar, dan hasil AI.
  - `presets.ts` — Konsolidasi `getAllowedCurvesForPreset`, `normalizeArgbHex`, dan `applyDetailLevelPreset`.
  - `resolutionPolicy.ts` — Kebijakan resolusi asli (`High Quality`), `Fast Preview` (≤800px), deteksi gambar besar, dan estimasi memori RGBA/grafik.
  - `preprocess.ts` — Deteksi degradasi (`detectRasterDegradation`), filter bilateral, upsampling 2× *edge-directed*, feathering Gaussian, transformasi `grayscale` & `monochrome` (Otsu/manual threshold).
  - `quantize.ts` — Kuantisasi warna 32-bit ARGB, jarak perseptual *redmean*, *median-cut* + *k-means*, pembersihan halo AA/JPEG multi-pass, deteksi warna background perimeter (`detectBorderBackgroundColor`).
  - `planarGraph.ts` — Terpisah menjadi **Tahap 3** `extractPlanarTopology` (*Connected components*, saddle Kopf-Lischinski, sub-piksel AA) dan **Tahap 4** `fitPlanarCurves` (Taubin smoothing, `corner_threshold_deg`, fitting 5 primitif kurva, `path_optimization`).
  - `shapesAndExport.ts` — Deteksi 6 bentuk terparameterisasi, hierarki kontur + lubang, generator SVG (`pure_outline`, `path_optimization` presisi desimal) + DXF (`R12`, `R2000`, `R2018`) dengan sampling adaptif untuk kurva `cubic`, `quadratic`, `circular_arc`, & `elliptical_arc`.
  - `stageCache.ts` — Cache 5 tahap (`PipelineStageCache`), signature FNV-1a raster (`computeRasterSignature`), dan `JobCancelledError`.
  - `vectorizer.ts` — Orkestrator pipeline lokal (`vectorizeWithPipeline` dengan stage cache + progress + cancellation, serta wrapper `vectorizeImageData`).
  - `sampleImages.ts` — 3 gambar sampel deterministik berbasis Canvas 2D.
  - `vectorizer.test.ts` — 44 unit/integration test berbasis `node:test` (`npx tsx --test`).
  - `benchmark.test.ts` — Suite benchmark otomatis 10 kategori gambar (menguji pure-vector non-raster, warna, kurva, optimasi SVG, dan latensi).
- `/src/workers`:
  - `vectorizer.worker.ts` — Web Worker off-main-thread dengan cache buffer per `sourceKey`, stage cache, progres per tahap, dan pembatalan job.
- `/src/services`:
  - `vectorJobClient.ts` — Klien Web Worker dengan transfer `ArrayBuffer` sekali per gambar, debounce `60ms`, pembatalan job lama, dan guard `jobId` monotonik anti-hasil usang.
  - `historyPayload.ts` & `historyService.ts` — Normalisasi & batasan payload riwayat konversi (`ConversionHistoryPayload`, `MAX_SVG_HISTORY_CHARS`) serta operasi CRUD Firestore `/conversions/{conversionId}` dengan penanganan error `handleFirestoreError`.
  - `mlInferenceClient.ts` — Validator URL (`ML_INFERENCE_URL` `http:`/`https:`) dan klien status/fallback untuk layanan inferensi PyTorch opsional.
- `/ml` (Terisolasi dari aplikasi web utama):
  - `requirements.txt`, `README.md`, `configs/default_train.yaml`
  - `datasets/generate_dataset.py` — Generator pasangan ground-truth SVG + raster terdegradasi (split 70/15/15 + hash SHA-256).
  - `preprocessing/pipeline.py` — `VectorSegmentationDataset`, loader tensor 4-channel RGBA, peta edge/corner, & augmentasi berpasangan.
  - `models/architectures.py` — `VectorUNet` & `DeepLabV3PlusBackbone` multi-task (`seg`, `edge`, `corner`, `primitive`) + ekspor ONNX.
  - `training/train.py` — Training loop PyTorch AMP + Dice/BCE/Edge loss + checkpoint terversi `ml/checkpoints/v{version}/`.
  - `evaluation/evaluate.py` — Evaluasi kuantitatif `mIoU`, `boundary_f1`, `pixel_accuracy`, dan `chamfer_px` pada split `test` terpisah.
  - `inference/app.py` — Server FastAPI `/health`, `/v1/models`, `/v1/infer/restore-segment` (GPU CUDA + CPU fallback; menolak klaim prediksi bila checkpoint belum ada).
  - `tests/test_ml_pipeline.py` — Verifikasi generator SVG, split 70/15/15, manifest JSON, dan `py_compile` seluruh file Python.
- `/public/assets/aistudio`: 17 berkas gambar/screenshot lampiran lama yang tidak direferensikan oleh kode aplikasi.

### 2.2 Framework, Backend, Database & Dependencies
| Lapisan | Teknologi / Versi | Status |
|---|---|---|
| Frontend | React `19.0.1`, TypeScript `7.0.2`, Vite `8.3.0`, Tailwind CSS `4.3.3` | Aktif |
| Ikon | `lucide-react` `0.546.0` | Aktif |
| Backend | Express `4.21.2` + `tsx` `4.21.0` (`server.ts`, port `3000`) | Aktif (`/api/ai/analyze`, `/api/ml/status`, `/api/ml/segment`, `/api/health`) |
| AI SDK | `@google/genai` `2.4.0` (`gemini-4-hydrogen`) | Aktif untuk rekomendasi parameter saja |
| Database & Auth | Firebase Firestore + Google Auth (`firebase`, `@firebase/eslint-plugin-security-rules`, `firestore.rules` terdeploy) | **Aktif** (`/conversions/{conversionId}` tervalidasi rules) |
| Python / PyTorch (`ml/`) | Python 3.11 + `ml/` (U-Net, DeepLabV3+, FastAPI) | **Kode Siap & Terkompilasi** (training & evaluasi bobot dilakukan di environment GPU/CPU ber-PyTorch) |
| Penyimpanan Lokal | Tidak diperlukan untuk riwayat (menggunakan Cloud Firestore); edit undo/redo berjalan in-memory | Aktif |

---

## 3. Audit API & Koneksi Antar-Modul

1. **`GET /api/health`** (`server.ts`): Mengecek ketersediaan `GEMINI_API_KEY` dan validitas konfigurasi `ML_INFERENCE_URL`.
2. **`GET /api/ml/status` & `POST /api/ml/segment`** (`server.ts`): Proxy aman ke layanan FastAPI PyTorch (`ML_INFERENCE_URL` tervalidasi `http:`/`https:`), dengan timeout ketat dan *fallback* otomatis ke engine Geometri Komputasi TypeScript bila layanan Python belum dijalankan.
3. **`POST /api/ai/analyze`** (`server.ts`): Menerima `imageBase64`, `mimeType`, `currentStats`, `paletteHexes`, dan `degradationInfo`; memanggil Gemini Vision dengan *structured JSON schema*; mengembalikan `AIAnalysisResult`.
4. **Aliran Data Klien**:
   - `App.tsx` menerima file via `<input type="file">` atau overlay Drag & Drop, mempertahankan dimensi asli pada `highQuality` sekaligus menyediakan `fastPreview` (`≤800px`) opsional serta peringatan memori untuk gambar besar (`>1.2 MP`).
   - Pemrosesan berjalan asinkron di Web Worker melalui `VectorJobClient` dengan debounce `60ms`, pembatalan job lama, transfer `ArrayBuffer` satu kali per `sourceKey`, serta cache 5 tahap sehingga perubahan parameter hilir tidak mengulang tahap awal.

---

## 4. Status Temuan Sebelumnya & Sisa Kesenjangan Teknis

1. **Kejujuran Klaim Arsitektur (Sudah Diperbaiki)**:
   - Judul dan `ArchitectureDocs.tsx` kini menjelaskan arsitektur aktual: **Geometri Komputasi 32-bit di Web Worker + AI Vision Advisor Opsional**, bukan klaim Deep Learning GPU yang belum ada.
2. **Duplikasi & Dokumentasi Parameter (Sudah Diperbaiki)**:
   - Preset kurva dan normalisasi hex telah dikonsolidasi ke `src/engine/presets.ts`.
   - `ArchitectureDocs.tsx` telah diperbarui dengan parameter aktif terbaru (`color_mode`, `detail_level`, `corner_threshold_deg`, `path_optimization`, `palette_tolerance`, `curve_error_tolerance`, `subpixel_precision`, `allowed_curves`).
3. **Aset/Dependensi Sisa (Belum Dibersihkan)**:
   - `motion`, `autoprefixer`, `bun.lock`, serta 17 berkas lampiran di `public/assets/aistudio/` masih ada di repo (dipertahankan sesuai aturan konservatif fase ini).

---

## 5. Audit Bug, Performa, Bottleneck & Keamanan

### 5.1 Status Bug Fungsional Phase 1
1. **Zoom Viewport Terblokir (`maxWidth: '100%'`) — TERSELESAIKAN**:
   - `maxWidth` dihilangkan; zoom mendukung `10%–800%`, *drag-pan*, *Ctrl+Wheel zoom*, dan *Fit to Screen* dinamis via `ResizeObserver`.
2. **DXF R2000/R2018 Memotong Kurva Menjadi Garis Lurus — TERSELESAIKAN**:
   - `cubic`, `quadratic`, `circular_arc`, dan `elliptical_arc` kini disampling adaptif sesuai `curve_error_tolerance`, serta orientasi sudut `ARC` (`sweep === 1`) sudah benar pada koordinat Y-up di `R12`, `R2000`, dan `R2018`.
3. **Pemotongan Resolusi Upload Diam-Diam ke 800px — TERSELESAIKAN**:
   - Dimensi asli gambar dipertahankan, dilengkapi pilihan `High Quality (Asli)` vs `Fast Preview` dan peringatan penggunaan memori untuk gambar besar.

### 5.2 Performa & Concurrency (Pasca Phase 1)
1. **Web Worker & Stage Caching — TERSELESAIKAN**:
   - Pipeline dipisah menjadi 5 tahap dengan cache bertingkat (`Preprocess → Quantization → Planar Graph → Curve Fitting → Export`), progres persentase real-time, Transferable `ArrayBuffer`, job cancellation, dan guard hasil usang.
2. **Keterbatasan Tersisa untuk Gambar Ultra-Besar (`>4 MP`)**:
   - Meskipun UI tetap responsif karena berjalan di Web Worker, gambar sangat besar (`>4 MP`) tetap membutuhkan RAM browser yang signifikan untuk buffer RGBA 2× upsampling dan struktur planar graph; dianjurkan mode `Fast Preview` atau pemrosesan server/tile pada fase lanjutan.

### 5.3 Audit Keamanan
1. **API Key & Backend**: `GEMINI_API_KEY` dijaga dengan baik di sisi server (`server.ts`), tidak bocor ke bundle klien. `express.json({ limit: '15mb' })` aman untuk batas upload JSON saat ini, namun belum ada *rate limiting* pada `POST /api/ai/analyze`.
2. **Validasi File Upload**: Saat ini hanya memeriksa `file.type.startsWith('image/')` di klien; perlu validasi ekstensi/ukuran file dan pemeriksaan MIME di backend bila backend mulai memproses gambar/job di server.
3. **Penghapusan `dangerouslySetInnerHTML` SVG (`EditorCanvas.tsx`)**: Seluruh pratinjau dan editor kanvas (`vector`, `split`, `planar`) kini merender elemen React SVG terkelola (`<path>`, `<circle>`, `<ellipse>`, `<rect>`) langsung dari `VectorDocument`, sehingga bebas dari risiko injeksi HTML mentah (`dangerouslySetInnerHTML`).
4. **Header Keamanan & Pembersihan File**: Ketika upload backend/inference API Python ditambahkan (Phase 3/8), wajib ada validasi *magic bytes*, batas ukuran ketat, dan cron/lifecycle pembersihan berkas sementara.

---

## 6. Hasil Benchmark 10 Kategori Gambar (`src/engine/benchmark.test.ts`)

| Kategori | Resolusi | Warna | Bentuk | Kurva | SVG Asli → Optimasi | Penghematan | Waktu |
|---|---:|---:|---:|---:|---:|---:|---:|
| `logo_sederhana` | 160×160 | 2 | 3 | 4 | 0.86KB → 0.70KB | -18.7% | 144.1ms |
| `logo_kompleks` | 240×200 | 6 | 7 | 13 | 3.21KB → 2.84KB | -11.7% | 369.7ms |
| `kartun` | 180×180 | 4 | 8 | 12 | 2.61KB → 2.23KB | -14.6% | 180.1ms |
| `ilustrasi` | 220×160 | 7 | 9 | 19 | 4.91KB → 4.44KB | -9.7% | 166.0ms |
| `line_art` | 160×160 | 2 | 5 | 4 | 1.16KB → 0.96KB | -17.0% | 89.9ms |
| `banyak_warna` | 160×160 | 16 | 16 | 0 | 4.65KB → 3.87KB | -16.8% | 145.5ms |
| `foto_gradasi` | 160×120 | 12 | 28 | 97 | 20.31KB → 18.76KB | -7.7% | 231.5ms |
| `transparan_alfa` | 160×160 | 3 | 3 | 17 | 1.92KB → 1.73KB | -9.5% | 86.8ms |
| `resolusi_rendah` | 120×120 | 2 | 2 | 32 | 3.98KB → 3.67KB | -7.9% | 242.6ms |
| `resolusi_tinggi` | 1280×720 | 5 | 5 | 6 | 2.07KB → 1.81KB | -12.8% | 871.8ms |

Seluruh kategori menghasilkan path vektor murni tanpa tag raster `<image>` tertanam. Panduan produksi tersedia di `DEPLOYMENT_GUIDE.md`.
