# Panduan Upgrade & Uji Banding Model `v0.2.0` (`VectorUNet` vs `DeepLabV3+`) di Google Colab GPU

Panduan ini melanjutkan keberhasilan `v0.1.0` Anda agar model menjadi **jauh lebih pintar pada gambar nyata** (logo sablon Cititex, maskot, tipografi, hasil kompresi WhatsApp, dan sketsa tinta).

> **Catatan Jujur:** `v0.1.0` sebelumnya hanya dilatih pada **600 gambar sintetis geometris**. Dengan mencampur **gambar asli Anda** + **batas tepi multi-warna** + **peta sudut Harris**, serta membandingkan dua arsitektur (`VectorUNet` vs `DeepLabV3+`), akurasi analisis tepi/sudut/restorasi pada gambar nyata akan meningkat nyata. Namun penggambaran kurva Bézier SVG akhir tetap dikerjakan oleh engine geometri TypeScript **Naysoft Tracing Vectori** (`Oklab` + sub-piksel 32-bit + PCA primitives).

---

## Persiapan di Google Drive (5 menit)

1. Di Google Drive, buka folder **`NaysoftML`**.
2. Buat folder baru bernama **`real_images`**.
3. Upload **20–100 gambar bersih Anda** (`.png` / `.jpg` / `.webp` — logo pelanggan, maskot, sablon kaos, tulisan melengkung, emblem).
4. Upload file terbaru **`ml.zip`** (pastikan berisi file baru `ml/datasets/prepare_real_dataset.py`).

---

## Langkah di Google Colab (Aktifkan **`T4 GPU`**)

### Sel 1 — Mount Google Drive & Siapkan Proyek
```python
from google.colab import drive
drive.mount('/content/drive')

import os, shutil, zipfile
dest = '/content/project'
if os.path.exists(dest):
    shutil.rmtree(dest)
os.makedirs(dest, exist_ok=True)
with zipfile.ZipFile('/content/drive/MyDrive/NaysoftML/ml.zip', 'r') as z:
    z.extractall(dest)
if os.path.isfile(f'{dest}/requirements.txt') and not os.path.isdir(f'{dest}/ml'):
    tmp = '/content/project_ml_tmp'
    shutil.move(dest, tmp)
    os.makedirs(dest, exist_ok=True)
    shutil.move(tmp, f'{dest}/ml')

%cd /content/project
!pip install -q -r ml/requirements.txt
import torch
print("GPU Aktif:", torch.cuda.is_available())
```

### Sel 2 — Buat Dataset Gabungan (`1200` Sintetis + Gambar Nyata Anda)
```python
!python3 -m ml.datasets.generate_dataset \
  --output-dir ml/data/synthetic_v2 \
  --num-samples 1200 \
  --image-size 256 \
  --seed 42

!python3 -m ml.datasets.prepare_real_dataset \
  --real-dir /content/drive/MyDrive/NaysoftML/real_images \
  --synthetic-dir ml/data/synthetic_v2 \
  --output-dir ml/data/mixed_v2 \
  --image-size 256 \
  --copies 3 \
  --seed 42
```

### Sel 3 — Latih & Bandingkan **2 Model** (`VectorUNet` vs `DeepLabV3+`)
```python
# Model A: VectorUNet v0.2.0
!python3 -m ml.training.train \
  --dataset-dir ml/data/mixed_v2 \
  --checkpoint-root ml/checkpoints \
  --arch unet \
  --version 0.2.0-unet \
  --epochs 40 \
  --batch-size 8 \
  --image-size 256 \
  --lr 3e-4 \
  --seed 42

# Model B: DeepLabV3+ v0.2.0
!python3 -m ml.training.train \
  --dataset-dir ml/data/mixed_v2 \
  --checkpoint-root ml/checkpoints \
  --arch deeplabv3plus \
  --version 0.2.0-deeplab \
  --epochs 40 \
  --batch-size 8 \
  --image-size 256 \
  --lr 3e-4 \
  --seed 42
```

### Sel 4 — Ujian Akhir Berdampingan pada Data `test` (Data yang Tidak Pernah Dilihat)
```python
print("=== UJIAN FINAL: VectorUNet v0.2.0 ===")
!python3 -m ml.evaluation.evaluate \
  --dataset-dir ml/data/mixed_v2 \
  --checkpoint ml/checkpoints/v0.2.0-unet/model.pt \
  --split test \
  --batch-size 8

print("\n=== UJIAN FINAL: DeepLabV3+ v0.2.0 ===")
!python3 -m ml.evaluation.evaluate \
  --dataset-dir ml/data/mixed_v2 \
  --checkpoint ml/checkpoints/v0.2.0-deeplab/model.pt \
  --split test \
  --batch-size 8
```

### Sel 5 — Uji Visual Langsung pada 1 Gambar Maskot Asli Anda
```python
import numpy as np
import torch
import matplotlib.pyplot as plt
from PIL import Image
from ml.models.architectures import build_model

# Ganti nama file di bawah dengan salah satu gambar Anda di real_images
SAMPLE_PATH = next(
    (p for p in __import__('pathlib').Path('/content/drive/MyDrive/NaysoftML/real_images').iterdir()
     if p.suffix.lower() in {'.png', '.jpg', '.jpeg', '.webp'})
)
img = Image.open(SAMPLE_PATH).convert('RGBA').resize((256, 256))
arr = np.asarray(img, dtype=np.float32) / 255.0
x = torch.from_numpy(arr.transpose(2, 0, 1)).unsqueeze(0).cuda()

fig, axes = plt.subplots(2, 3, figsize=(12, 8))
for row, ver in enumerate(['v0.2.0-unet', 'v0.2.0-deeplab']):
    ckpt = torch.load(f'ml/checkpoints/{ver}/model.pt', map_location='cuda', weights_only=False)
    m = build_model(arch=ckpt['arch'], in_channels=4, base_channels=ckpt['base_channels']).cuda()
    m.load_state_dict(ckpt['model_state_dict'])
    m.eval()
    with torch.no_grad():
        out = m(x)
        seg = torch.sigmoid(out['seg'])[0, 0].cpu().numpy()
        edge = torch.sigmoid(out['edge'])[0, 0].cpu().numpy()
    axes[row, 0].imshow(img); axes[row, 0].set_title(f'{ver}: Asli')
    axes[row, 1].imshow(seg, cmap='gray'); axes[row, 1].set_title('Mask Segmentasi')
    axes[row, 2].imshow(edge, cmap='gray'); axes[row, 2].set_title('Peta Tepi Multi-Warna')
    for c in range(3): axes[row, c].axis('off')
plt.tight_layout()
plt.show()
```

### Sel 6 — Backup Kedua Model ke Google Drive
```python
!mkdir -p /content/drive/MyDrive/NaysoftML/hasil_training
!cp -r ml/checkpoints/v0.2.0-unet /content/drive/MyDrive/NaysoftML/hasil_training/
!cp -r ml/checkpoints/v0.2.0-deeplab /content/drive/MyDrive/NaysoftML/hasil_training/
print("BACKUP SELESAI!")
```

---

## Cara Pasang Model Pemenang ke Hugging Face Spaces (Gratis)

1. Lihat hasil Sel 4 — pilih model dengan **`real_artwork` `boundary_f1` paling tinggi** dan **`chamfer_px` paling kecil**.
2. Buka Space Anda (`Sofyana/naysoft-vector-ml`) → tab **`Files`** → **`checkpoints/v0.1.0/`**.
3. Upload file **`model.pt` pemenang** menimpa `model.pt` lama (nama filenya tetap `model.pt` supaya tidak perlu ubah `app.py`).
4. Tunggu beberapa detik sampai Space restart → cek **`https://sofyana-naysoft-vector-ml.hf.space/health`** (otomatis berubah jadi `version: "0.2.0-..."`!).
5. **Matikan Google Colab** (`Runtime → Disconnect and delete runtime`) agar jatah GPU gratis tetap hemat.
