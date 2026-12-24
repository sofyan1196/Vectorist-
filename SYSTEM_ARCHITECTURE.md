# SYSTEM_ARCHITECTURE.md — Arsitektur Sistem & Ketergantungan Antar-Modul

Dokumen ini memetakan arsitektur aplikasi Vektoris Studio saat ini serta arsitektur modular target yang akan dibangun secara bertahap (Fase 2–9).

---

## 1. Arsitektur Saat Ini (Pasca Prioritas 7 Benchmark & Deployment Guide)

```
+-------------------------------------------------------------------+
| Browser SPA (React 19 + Vite + Tailwind 4 + ErrorBoundary)        |
|                                                                   |
|  TopBar / PalettePanel / VectorViewport / InspectorPanel          |
|    |-- Full-Viewport Drag & Drop Upload Overlay                   |
|    |-- EditorCanvas + LayerPanel (VectorDocument + Undo/Redo)     |
|    |-- HistoryDrawer + svgHydrator (Muat Ulang Snapshot SVG)      |
|    |-- Zoom 10%-800% + Drag-Pan + ResizeObserver Fit-to-Screen    |
|    '-- Upload Resolusi Asli + Pilihan Fast Preview (<=800px)      |
|         |                                     |                   |
|         v                                     v                   |
|  VectorJobClient (vectorJobClient.ts)   Firebase SDK (firebase.ts)|
|    |-- Debounce 60ms + Cancellation       |-- Google Auth Popup   |
|    '-- Transferable ArrayBuffer           '-- Firestore /conversions|
|         |                                     (firestore.rules)   |
|         v                                                         |
|  Web Worker (src/workers/vectorizer.worker.ts)                    |
|    |-- PipelineStageCache (5-Tahap: src/engine/stageCache.ts)     |
|    |-- 1. preprocess.ts (degradasi, bilateral, 2x, grayscale/BW)  |
|    |-- 2. quantize.ts   (RGBA 32b, auto-BG perimeter, halo clean) |
|    |-- 3. planarGraph.ts (extractPlanarTopology: CCL, saddle, AA) |
|    |-- 4. planarGraph.ts (fitPlanarCurves: sudut, 5 primitif)     |
|    '-- 5. shapesAndExport.ts (bentuk, SVG, DXF kurva adaptif)     |
|         |                                                         |
|         '-- [HTTP /api/ai/analyze & /api/ml/{status,segment}]     |
+-------------------------------------------------------------------+
                   |
                   v
+-------------------------------------------------------------------+
| Node.js Express Server (server.ts :3000)                          |
|  - GET  /api/health                                               |
|  - GET  /api/ml/status & POST /api/ml/segment (Fallback TS aman)  |
|  - POST /api/ai/analyze -> GoogleGenAI (@google/genai)            |
|  - Vite Middleware (dev) / static dist (prod)                     |
+-------------------------------------------------------------------+
                   | (Opsional bila ML_INFERENCE_URL aktif)
                   v
+-------------------------------------------------------------------+
| Isolated Python PyTorch Service (ml/inference/app.py :8001)       |
|  - VectorUNet / DeepLabV3PlusBackbone (CUDA GPU + CPU fallback)   |
|  - Dataset Generator, Training, & Eval Hold-out Test di ml/       |
+-------------------------------------------------------------------+
```

### Karakteristik & Keterbatasan Tersisa Saat Ini:
1. **Non-Blocking Web Worker & Stage Cache**: Proses berat berjalan di `vectorizer.worker.ts` dengan cache 5 tahap dan laporan progres real-time.
2. **Interactive Vector Editor (`src/editor/*`)**: `VectorDocument` + `EditorCanvas` + `LayerPanel` + `useEditorHistory` mendukung seleksi objek di kanvas, edit node/handle Bézier, kelola layer, edit warna per objek, latar belakang kustom, Undo/Redo, serta ekspor objek terpilih saja.
3. **Ekspor Multi-Format Profesional (`src/engine/exporters/*`)**: Sudah mendukung SVG (teroptimasi & standar), DXF (`R12`, `R2000`, `R2018` dengan sampling kurva adaptif), **PDF Vektor 1.4**, **EPS PostScript**, serta **PNG High-DPI (`1×/2×/4×`)** dengan warna latar kustom.
4. **Cloud Persistence & Auth**: Google Sign-In dan riwayat konversi Firestore aktif (`/conversions/{conversionId}` dengan aturan Eight-Pillars terdeploy) plus rehidrasi snapshot SVG (`svgHydrator.ts`).
5. **Pipeline PyTorch Terisolasi (`ml/`)**: Seluruh modul dataset SVG–raster, preprocessing, `VectorUNet`/`DeepLabV3PlusBackbone`, skrip training/evaluasi hold-out, serta server FastAPI tersedia dan terkompilasi; bobot checkpoint terlatih dihasilkan saat training dijalankan pada environment PyTorch target.
6. **Pengujian & Deployment Produksi**: Suite benchmark otomatis 10 kategori (`src/engine/benchmark.test.ts`) memvalidasi akurasi warna, kurva, non-raster SVG, optimasi ukuran, dan latensi; panduan operasional produksi lengkap tersedia di `DEPLOYMENT_GUIDE.md`.

---

## 2. Arsitektur Target Modular (To-Be)

Agar kode tetap bersih, teruji, dan tidak membebani aplikasi utama, pengembangan dibagi menjadi modul-modul terpisah dengan kontrak antarmuka yang tegas:

```
+---------------------------------------------------------------------------+
| 1. FRONTEND WORKSPACE & VECTOR EDITOR (React + TypeScript)                |
|  - Upload & Dropzone Overlay + Resolution Choice (asli vs cepat)          |
|  - Web Worker Client Bridge (Job Queue, Cancelable Tasks, Progress %)     |
|  - Interactive SVG Editor (Pan/Zoom/Fit, Select, Node Edit, Layer, Undo)  |
|  - Professional Settings Sidebar (Color Mode, Corner, Detail, Curve, BG)  |
|  - History Drawer (terhubung ke Database / Store persisten)               |
+---------------------------------------------------------------------------+
         |                                      |
         v (Lokal: Web Worker)                  v (Server API: Express :3000)
+-------------------------------+    +--------------------------------------+
| 2. CORE GEOMETRY ENGINE       |    | 3. EXPRESS API GATEWAY & QUEUE       |
|  (src/engine/* + Worker)      |    |  - /api/vectorize (async job queue)  |
|  - Stage 1: Preprocess        |    |  - /api/jobs/:id (progress & result) |
|  - Stage 2: Background & Seg  |    |  - /api/export (PDF/EPS/SVG/DXF/PNG) |
|  - Stage 3: Planar Graph      |    |  - /api/history (CRUD Database)      |
|  - Stage 4: Curve & Export    |    |  - /api/ai/analyze (Gemini Advisor)  |
|  - Stage Cache per Tahap      |    |  - TTL Temp File Cleanup             |
+-------------------------------+    +--------------------------------------+
                                                |
                                                v (Optional / Phase 3)
                                     +--------------------------------------+
                                     | 4. PYTHON PYTORCH INFERENCE SERVICE  |
                                     |  - FastAPI (/infer/segment, /edges)  |
                                     |  - GPU CUDA / CPU Fallback           |
                                     |  - Checkpoint Registry & Versioning  |
                                     +--------------------------------------+
```

---

## 3. Peta Ketergantungan Antar-Modul

1. **`src/engine/*` (Core Engine + Stage Cache)** adalah fondasi bagi:
   - **Web Worker (`src/workers/vectorizer.worker.ts`)** (Phase 8) — agar gambar resolusi penuh tidak membekukan UI.
   - **Color Mode / Corner Threshold UI / Auto Background Removal** (Phase 4) — bergantung pada pemisahan opsi di `types.ts`, `quantize.ts`, dan `preprocess.ts`.
   - **Multi-format Exporter (`src/engine/exporters/*`)** (Phase 6) — bergantung pada model `PlanarShape` & `CurveSegment` yang akurat (perbaikan DXF + generator vektor PDF/EPS + rasterizer PNG).
2. **Structured Vector Document Model (`VectorDocument` di `src/editor/*`)** adalah fondasi bagi:
   - **Interactive SVG Canvas (`Pan`, `Zoom`, `Fit`)** dan **Object Selection / Layer Manager / Path Node Editing / Undo-Redo** (Phase 5).
   - **Export Selected Object** (Phase 5 & 6) — mengambil subset `PlanarShape` terpilih dari `VectorDocument`.
3. **Database & Conversion History Service (`server.ts` / Firestore atau penyimpanan terstruktur)** (Phase 7) bergantung pada hasil ekspor yang terstandarisasi dan manajemen aset gambar aman.
4. **Python PyTorch Training & Inference (`ml/`)** (Phase 3) dikembangkan **terisolasi** di direktori terpisah (`ml/`) dengan kontrak API JSON/Mask/Edge Map yang jelas agar tidak merusak engine TypeScript utama ketika layanan Python belum aktif (selalu tersedia *graceful CPU TypeScript fallback*).
