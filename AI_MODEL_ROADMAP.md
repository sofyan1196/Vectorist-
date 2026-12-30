# AI_MODEL_ROADMAP.md — Peta Jalan Pengembangan Deep Learning (Python & PyTorch)

> **Catatan Kejujuran Teknis (Aturan Wajib #8):**  
> Seluruh kode sumber pipeline Deep Learning Python & PyTorch terisolasi di `/ml` (`generate_dataset.py`, `pipeline.py`, `architectures.py`, `train.py`, `evaluate.py`, `ml/inference/app.py`, `ml/README.md`) sudah diimplementasikan dan terverifikasi kompilasinya (`test_ml_pipeline.py`). Namun **belum ada checkpoint bobot terlatih (`model.pt`) ataupun metrik evaluasi hasil training di dalam repositori** karena runtime container web tidak menyertakan wheel PyTorch/CUDA; jalankan langkah di `ml/README.md` pada lingkungan Python/GPU untuk menghasilkan dataset raster penuh dan melatih model.

---

## 1. Tujuan Pipeline AI (Phase 3)

Meningkatkan kualitas segmentasi semantik, restorasi artefak kompresi, deteksi tepi halus (*sub-pixel edge affinity*), serta klasifikasi bentuk di luar batas heuristik RGB biasa—terutama untuk **foto, ilustrasi kompleks dengan gradasi, garis sketsa buram, dan gambar resolusi rendah**.

```
Input Image
  → Preprocessing (Normalisasi, Padding, Tiling)
  → AI Segmentation (U-Net / DeepLabV3+)
  → Edge & Corner Probability Map (CNN Edge Detector)
  → Shape & Junction Recognition
  → Color Analysis (Clean Flat Region Palette)
  → Vector Path Generation (Planar Graph + Sub-pixel Fitting)
  → Path Optimization (Cubic/Arc/Line Simplification)
  → SVG Output
```

---

## 2. Evaluasi Arsitektur Model (`ml/models/architectures.py`)

| Tugas | Arsitektur Terimplementasi | Catatan Teknis | Output Tensor |
|---|---|---|---|
| Foreground & Region Segmentation | **`VectorUNet`** (Encoder-Decoder + Skip Connections) | Presisi spasial kuat pada batas tipis logo, ikon, dan line art; mendukung ekspor ONNX dinamis. | `seg` `[B, 1, H, W]` |
| Multi-scale Complex Scene Segmentation | **`DeepLabV3PlusBackbone`** (ASPP dilasi 2/4/8 + Skip) | Arsitektur pembanding dengan konteks multi-skala lebih luas untuk ilustrasi kompleks. | `seg` `[B, 1, H, W]` |
| Sub-Pixel Edge & Corner Detection | **`MultiTaskHeads`** (Dual Spatial Conv Heads) | Memprediksi batas piksel 1px dan heatmap sudut tajam di gambar buram/JPEG. | `edge`, `corner` `[B, 1, H, W]` |
| Primitive Guidance | **Global Pool + Linear Head** | Memberi hint primitif (`circle`, `ellipse`, `rounded_rect`, `triangle`, `star`, `freeform`). | `primitive` `[B, 6]` |

---

## 3. Struktur Direktori Terpisah (`ml/`) — **TERIMPLEMENTASI**

1. **`ml/datasets/generate_dataset.py`** — Generator dataset sintetis berpasangan *(SVG ground truth → raster bersih & terdegradasi JPEG/blur/nearest)* untuk 5 kategori grafik dengan pembagian ketat **70% Train / 15% Validation / 15% Hold-out Test Set** (`manifest.json` + SHA-256).
2. **`ml/preprocessing/pipeline.py`** — `VectorSegmentationDataset`, loader tensor RGBA 4-channel, binarizer target mask/edge/corner, serta augmentasi flip/rotasi 90° sinkron.
3. **`ml/training/train.py`** — PyTorch training loop (CUDA AMP + CPU fallback, BCE + Soft Dice + Edge + Corner loss), pencatatan `metrics.json` & `metrics_history.csv`, checkpoint terversi di `ml/checkpoints/v{version}/model.pt`, `latest.json`, dan opsional `--export-onnx`.
4. **`ml/evaluation/evaluate.py`** — Evaluasi independen pada hold-out `test` split (`test_loss`, `mIoU`, `boundary_f1`, `pixel_accuracy`, `chamfer_px` per kategori) dan laporan `eval_test_report.json`.
5. **`ml/inference/app.py`** — Server FastAPI (`/health`, `/v1/models`, `/v1/infer/restore-segment`) dengan akselerasi GPU CUDA + fallback CPU serta penolakan eksplisit (HTTP `503`) bila checkpoint terlatih belum tersedia; dihubungkan ke Express (`server.ts`) via `/api/ml/status` & `/api/ml/segment` (`ML_INFERENCE_URL`).

---

## 4. Dokumentasi Re-Training

Lihat **`ml/README.md`** untuk perintah lengkap instalasi `ml/requirements.txt`, pembuatan dataset, eksekusi `train.py` & `evaluate.py`, ekspor ONNX, serta menjalankan server FastAPI.

---

## 5. AI Image-to-SVG Bertahap (`ml/hf_space_vector/`)

### Fase 1 — StarVector 1B (`starvector/starvector-1b-im2svg`) — **TERIMPLEMENTASI**
- **Direktori Space terpisah:** `ml/hf_space_vector/` (`app.py`, `svg_security.py`, `requirements.txt`, `README.md`, `tests/test_vectorize.py`).
- **Endpoint API:** `GET /health` & `POST /v1/vectorize` (ZeroGPU `@spaces.GPU` ready), terhubung ke backend `server.ts` melalui `GET /api/vectorize/ai/status` & `POST /api/vectorize/ai`.
- **Cakupan jujur Fase 1:** Ditujukan untuk **ikon, logo, tipografi, diagram, dan ilustrasi flat/grafis sederhana** dalam format PNG/JPG ke *pure editable SVG*.
- **Keamanan:** `svg_security.py` + `src/engine/svgSecurity.ts` memblokir `<script>`, `on*`, URL eksternal, `<foreignObject>`, XML/path rusak, dan menolak raster tersemat (`<image>`, `data:image/*`) pada mode `pure_vector`.

### Fase 2 — Foto Alamiah & Ilustrasi Kompleks (*Roadmap*)
- Model awal StarVector 1B belum ditujukan untuk foto alamiah bergradasi penuh atau pemandangan fotografi padat.
- Rancangan Fase 2 untuk target *ALL IMAGE TYPES*:
  1. **Pre-segmentation Semantik (SAM2 / BiRefNet / VectorUNet)** untuk memisahkan objek utama & wilayah warna berlapis sebelum pembuatan path.
  2. **Differentiable Vector Graphics / Layered Vectorizer (Live / DiffVG / VTracer-guided Neural Curves)** untuk menghasilkan layer gradien & kurva Bezier tersusun rapi tanpa menyematkan raster.
  3. **Routing Otomatis Jenis Gambar:** classifier ringan memilih Classic Vectorizer (planar/foto detail tinggi), StarVector 1B (logo/ikon/grafis), atau model Fase 2 ketika sudah tervalidasi pada benchmark hold-out.

