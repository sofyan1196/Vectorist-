# Panduan Lengkap Pelatihan Model GPU di Google Colab (Untuk Pemula)

> **Catatan Jujur:**
> Sampai Anda menjalankan langkah di bawah ini, **Naysoft Tracing Vectori belum memiliki file bobot model PyTorch terlatih (`model.pt`)**. Tanpa model AI ini pun, aplikasi web utama **tetap bekerja penuh** memakai mesin geometri TypeScript (Oklab, sub-piksel 32-bit, primitif miring PCA, dan Centerline Tracing).
>
> Panduan ini dibuat khusus untuk pemula yang baru pertama kali memakai **Google Colab** (komputer GPU gratis dari Google yang dijalankan langsung lewat browser Chrome, tidak butuh laptop mahal).

---

## Istilah Sederhana (Biar Tidak Bingung)

- **Google Colab**: Halaman browser seperti dokumen biasa, tetapi di dalamnya ada kotak-kotak perintah (*Sel / Cell*) dengan tombol **▶️ (Play)** untuk menjalankan program di komputer milik Google.
- **GPU T4**: Kartu grafis khusus di server Google yang mempercepat proses "belajar" AI berkali-kali lipat dibanding CPU biasa.
- **Dataset**: Kumpulan gambar latihan (input gambar kotor/pecah + kunci jawaban bentuk vektor bersih).
- **Training (Pelatihan)**: Proses AI belajar mengenali bentuk, tepi, dan sudut dari ratusan gambar latihan.
- **Checkpoint (`model.pt`)**: File "otak" hasil belajar AI yang sudah selesai dilatih dan bisa disimpan/dipakai ulang.

---

## Tahap 0 — Siapkan File `ml` di Komputer Anda

1. Ambil folder **`ml/`** dari proyek ini (jika memakai GitHub, Anda bisa *clone* langsung di Tahap 2; jika belum memakai GitHub, kompres folder `ml/` menjadi **`ml.zip`**).
2. Jika memakai cara upload file:
   - Buka [Google Drive](https://drive.google.com).
   - Buat folder baru bernama **`NaysoftML`**.
   - Upload **`ml.zip`** ke dalam folder **`NaysoftML`** tersebut.

---

## Tahap 1 — Buka Google Colab & Nyalakan GPU Gratis

1. Buka [colab.research.google.com](https://colab.research.google.com) menggunakan Chrome.
2. Login dengan akun Google Anda.
3. Klik tombol **New Notebook** (Notebook Baru).
4. **WAJIB nyalakan GPU:**
   - Klik menu **`Runtime`** di atas.
   - Pilih **`Change runtime type`**.
   - Di bagian **Hardware accelerator**, pilih **`T4 GPU`**.
   - Klik **`Save`**.

---

## Tahap 2 — Salin & Jalankan Kotak Perintah (Sel 1–7)

Di Google Colab, klik tombol **`+ Code`** untuk membuat sel baru, tempelkan kode di bawah, lalu klik tombol **▶️ (Play)** di kiri sel. **Tunggu sampai muncul tanda centang hijau ✅ sebelum lanjut ke sel berikutnya.**

### Sel 1 — Pastikan GPU Sudah Nyala
```python
!nvidia-smi
import torch
print("GPU Aktif (CUDA):", torch.cuda.is_available())
```
- **Harus muncul:** `GPU Aktif (CUDA): True`
- Kalau tertulis `False`, ulangi **Tahap 1 langkah 4** (`Runtime → Change runtime type → T4 GPU`).

---

### Sel 2 — Hubungkan Google Drive & Buka Folder `ml`
*(Pakai cara **A** jika Anda meng-upload `ml.zip` ke Google Drive. Pakai cara **B** jika kode sudah ada di GitHub.)*

**Cara A — Dari Google Drive (`ml.zip`):**
```python
from google.colab import drive
drive.mount('/content/drive')

# Ekstrak ml.zip ke folder kerja Colab
!mkdir -p /content/project
!unzip -o /content/drive/MyDrive/NaysoftML/ml.zip -d /content/project
%cd /content/project
!ls -la ml
```
*(Saat muncul jendela izin Google Drive, klik **Connect to Google Drive → Allow**.)*

**Cara B — Dari GitHub (lewatkan Cara A jika pakai ini):**
```python
!git clone https://github.com/USERNAME_ANDA/NAMA_REPO_ANDA.git /content/project
%cd /content/project
!ls -la ml
```

---

### Sel 3 — Pasang Paket Pendukung Python
```python
!pip install --upgrade pip
!pip install -r ml/requirements.txt
```
*(Tunggu sekitar 1–2 menit sampai selesai. Jika muncul pesan kuning kecil tentang versi paket lain, abaikan selama tidak ada tulisan merah `ERROR:`.)*

---

### Sel 4 — Buat Dataset Latihan Otomatis (600 Gambar Sintetis)
```python
!python3 -m ml.datasets.generate_dataset \
  --output-dir ml/data/synthetic_v1 \
  --num-samples 600 \
  --image-size 256 \
  --seed 42
```
- Skrip ini membuat **600 pasang gambar** (input terdegradasi + target masker, tepi, sudut, dan SVG bersih) lalu otomatis membagi:
  - **70% Train** (420 gambar untuk belajar)
  - **15% Validation** (90 gambar untuk latihan ulangan tiap putaran)
  - **15% Test** (90 gambar untuk ujian akhir)
- *(Opsional: setelah mahir, Anda bisa menambahkan gambar dunia nyata seperti logo kompresi WhatsApp, scan tanda tangan, dan sablon Anda sendiri ke folder dataset agar hasil jauh lebih mirip Vectorizer.AI.)*

---

### Sel 5 — Mulai Melatih Model AI (`VectorUNet`)
```python
!python3 -m ml.training.train \
  --dataset-dir ml/data/synthetic_v1 \
  --checkpoint-root ml/checkpoints \
  --arch unet \
  --version 0.1.0 \
  --epochs 30 \
  --batch-size 8 \
  --image-size 256 \
  --lr 3e-4 \
  --seed 42 \
  --export-onnx
```
- Arti pengaturan singkat:
  - `--epochs 30`: AI mengulang belajar 30 putaran penuh (untuk coba-coba cepat pertama kali, boleh ganti `--epochs 5`).
  - `--batch-size 8`: Memproses 8 gambar sekaligus per langkah GPU. *(Kalau muncul error memori GPU habis, ganti jadi `--batch-size 4`.)*
  - `--arch unet`: Menggunakan model `VectorUNet`. *(Untuk membandingkan dengan arsitektur kedua, bisa ganti `--arch deeplabv3plus --version 0.1.0-deeplab`.)*
- Hasil otomatis tersimpan di **`ml/checkpoints/v0.1.0/`**:
  - `model.pt` → bobot utama PyTorch
  - `metrics.json` & `metrics_history.csv` → catatan nilai akurasi tiap putaran
  - `config.yaml` → pengaturan yang dipakai
  - `model.onnx` → versi ekspor ringan (jika `--export-onnx` aktif)

---

### Sel 6 — Ujian Akhir Model (Data yang Belum Pernah Dilihat)
```python
!python3 -m ml.evaluation.evaluate \
  --dataset-dir ml/data/synthetic_v1 \
  --checkpoint ml/checkpoints/v0.1.0/model.pt \
  --split test \
  --batch-size 8
```
Hasil ujian akan tampil di layar dan tersimpan di **`ml/checkpoints/v0.1.0/eval_test_report.json`**.

---

### Sel 7 — Backup Hasil ke Google Drive & Download ke Komputer
> **PENTING:** File di Colab **akan terhapus otomatis** jika tab browser ditutup lama. Selalu backup ke Google Drive setelah selesai!

```python
# Salin semua hasil training ke Google Drive
!mkdir -p /content/drive/MyDrive/NaysoftML/hasil_training
!cp -r ml/checkpoints/v0.1.0 /content/drive/MyDrive/NaysoftML/hasil_training/

# Kompres dan download langsung ke laptop/PC Anda
!zip -r /content/naysoft_model_v0.1.0.zip ml/checkpoints/v0.1.0
from google.colab import files
files.download('/content/naysoft_model_v0.1.0.zip')
```

---

## Cara Membaca Nilai Hasil (Bahasa Sederhana)

| Metrik | Artinya | Target Bagus |
| --- | --- | --- |
| **`train_loss` & `val_loss`** | Tingkat kesalahan tebakan AI. Harus **makin turun** dari putaran 1 ke 30. | Semakin kecil semakin bagus (di bawah `0.25` bagus awal) |
| **`mIoU`** | Seberapa tepat area bentuk hasil AI menempel pada bentuk asli (0 sampai 1). | Di atas **`0.85`** bagus, di atas **`0.92`** sangat bagus |
| **`boundary_f1`** | Seberapa tajam dan akurat garis tepi objek (0 sampai 1). | Di atas **`0.80`** bagus |
| **`chamfer_distance_px`** | Rata-rata melesetnya garis tepi dalam satuan piksel. | Semakin kecil semakin bagus (mendekati **`1.0 px`** atau kurang) |

> **Waspada Overfitting:** Jika `train_loss` sangat kecil (`0.05`) tetapi `val_loss` justru **naik**, artinya AI terlalu menghafal gambar latihan dan kurang bisa menebak gambar baru. Solusinya: tambah jumlah gambar latihan (`--num-samples 1200`) atau tambahkan gambar nyata yang bervariasi.

---

## Tahap 3 — Menghubungkan `model.pt` ke Naysoft Tracing Vectori

Jika Anda sudah punya server GPU atau komputer Linux/Windows ber-Python untuk menjalankan server model:

1. Letakkan hasil `model.pt` di folder `ml/checkpoints/v0.1.0/model.pt`.
2. Jalankan server API FastAPI:
   ```bash
   VEKTORIS_CHECKPOINT_PATH=ml/checkpoints/v0.1.0/model.pt \
   uvicorn ml.inference.app:app --host 127.0.0.1 --port 8001
   ```
3. Pada file environment (`.env`) backend web **Naysoft Tracing Vectori**, tambahkan:
   ```env
   ML_INFERENCE_URL=http://127.0.0.1:8001
   ```
4. Jika `ML_INFERENCE_URL` kosong atau server Python sedang mati, aplikasi web tetap bekerja penuh memakai engine TypeScript Web Worker.

---

## Masalah Umum Pemula & Solusinya

| Masalah | Solusi |
| --- | --- |
| `GPU Aktif (CUDA): False` | Klik `Runtime → Change runtime type → T4 GPU → Save`, lalu ulangi dari Sel 1. |
| `No such file or directory: ml/requirements.txt` | Pastikan Anda sudah menjalankan Sel 2 dan folder `ml/` muncul di hasil `!ls -la ml`. |
| `CUDA out of memory` | Memori GPU penuh. Ubah `--batch-size 8` di Sel 5 menjadi `--batch-size 4` (atau `2`). |
| Colab tiba-tiba terputus (*disconnected*) | Klik `Reconnect`, jalankan ulang Sel 2 & Sel 3, lalu lanjutkan. Jika sudah selesai training, file aman selama sudah dicopy ke Google Drive (Sel 7). |
| `zip` / `unzip` gagal menemukan `ml.zip` | Cek nama folder di Google Drive harus persis **`NaysoftML`** dan nama file **`ml.zip`** (huruf besar-kecil berpengaruh). |
