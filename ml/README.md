# Vektoris Studio — Isolated Python & PyTorch Deep Learning Pipeline (`ml/`)

Pipeline Deep Learning terpisah untuk segmentasi semantik objek, deteksi tepi sub-piksel (*edge affinity*), deteksi sudut (*corner heatmap*), dan pemulihan raster terdegradasi. Seluruh modul berada di folder terpisah `/ml` agar aplikasi web TypeScript/Web Worker tetap berjalan mandiri tanpa ketergantungan Python.

> **Status Kejujuran Model:**
> Repositori ini menyediakan arsitektur lengkap (dataset generator SVG–raster, preprocessing, model **U-Net** & **DeepLabV3+**, skrip training dengan pencatatan metrik, skrip evaluasi hold-out test set, model versioning, serta FastAPI inference server). **Belum ada checkpoint bobot terlatih (`model.pt`) yang disertakan** sampai Anda menjalankan pembuatan dataset dan proses training pada lingkungan Python/GPU Anda.

---

## Struktur Direktori

```
ml/
├── requirements.txt
├── README.md
├── configs/
│   └── default_train.yaml
├── datasets/
│   └── generate_dataset.py      # Generator pasangan SVG ground-truth + raster terdegradasi (70/15/15 split)
├── preprocessing/
│   └── pipeline.py              # PyTorch Dataset, target mask/edge/corner generator, & augmentasi
├── models/
│   └── architectures.py         # Dual-head VectorUNet, DeepLabV3PlusBackbone, & export ONNX
├── training/
│   └── train.py                 # Training loop AMP + Dice/BCE/Edge loss + versioned checkpoints
├── evaluation/
│   └── evaluate.py              # Evaluasi kuantitatif mIoU, Boundary-F1, Chamfer Distance pada hold-out test
├── inference/
│   └── app.py                   # FastAPI inference API (/health, /v1/models, /v1/infer/restore-segment)
└── tests/
    └── test_ml_pipeline.py      # Verifikasi struktur SVG generator, split 70/15/15, dan manifest deterministik
```

---

## Cara Instalasi & Re-Training

### 1. Siapkan Environment Python
```bash
python3 -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install --upgrade pip
pip install -r ml/requirements.txt
```

### 2. Bangun Dataset Sintetis (Raster + Ground-Truth SVG)
Membuat pasangan gambar raster bersih & terdegradasi beserta ground-truth SVG dan peta target (`mask`, `edge`, `corner`) dengan pembagian ketat **70% Train / 15% Validation / 15% Hold-out Test**:
```bash
python3 -m ml.datasets.generate_dataset \
  --output-dir ml/data/synthetic_v1 \
  --num-samples 600 \
  --image-size 256 \
  --seed 42
```

### 3. Jalankan Training & Simpan Checkpoint Terversi
Setiap run otomatis membuat folder versi terstruktur di `ml/checkpoints/v{version}/` berisi `model.pt`, `config.yaml`, `metrics.json`, `metrics_history.csv`, dan memperbarui `ml/checkpoints/latest.json`:
```bash
python3 -m ml.training.train \
  --dataset-dir ml/data/synthetic_v1 \
  --arch unet \
  --epochs 30 \
  --batch-size 8 \
  --lr 3e-4 \
  --version 0.1.0 \
  --export-onnx
```
Untuk membandingkan dengan arsitektur pembanding **DeepLabV3+**:
```bash
python3 -m ml.training.train \
  --dataset-dir ml/data/synthetic_v1 \
  --arch deeplabv3plus \
  --epochs 30 \
  --version 0.1.0-deeplab
```

### 4. Evaluasi pada Hold-out Test Set (Data yang Tidak Dipakai Saat Training)
```bash
python3 -m ml.evaluation.evaluate \
  --dataset-dir ml/data/synthetic_v1 \
  --checkpoint ml/checkpoints/v0.1.0/model.pt \
  --split test
```
Hasil evaluasi dicatat ke `ml/checkpoints/v0.1.0/eval_test_report.json` mencakup `test_loss`, `mIoU`, `boundary_f1`, `pixel_accuracy`, dan `chamfer_distance_px`.

### 5. Jalankan FastAPI Inference Server (GPU CUDA + Fallback CPU)
```bash
VEKTORIS_CHECKPOINT_PATH=ml/checkpoints/v0.1.0/model.pt \
uvicorn ml.inference.app:app --host 127.0.0.1 --port 8001
```
Lalu hubungkan ke Express backend (`server.ts`) dengan mengatur variabel lingkungan di `.env`:
```env
ML_INFERENCE_URL=http://127.0.0.1:8001
```
Jika `ML_INFERENCE_URL` belum diatur atau server Python sedang mati, aplikasi web utama tetap berfungsi penuh menggunakan mesin Geometri Komputasi TypeScript di Web Worker.
