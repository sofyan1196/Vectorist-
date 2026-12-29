# Panduan Aktifkan Upscale Deep Learning (Real-ESRGAN) di Hugging Face Space

Model yang dipakai adalah **`RealESRGAN_x4plus_anime_6B.pth`** (~18 MB, ringan & cepat di ZeroGPU Free, sangat cocok untuk logo, tipografi, ikon, dan ilustrasi datar). Untuk skala `2×`, server otomatis melakukan supersampling dari `4×` lalu *downsample* Lanczos agar tepi lebih tajam.

## 1. File yang Perlu Di-upload / Di-replace ke Space `Sofyana/naysoft-vector-ml`
Unggah 3 file ini (timpa file lama dengan nama & folder yang sama):
1. `app.py` (dari `ml/hf_space/app.py`)
2. `requirements.txt` (dari `ml/hf_space/requirements.txt`)
3. `ml/inference/app.py` (dari `ml/inference/app.py` — atau `inference/app.py` sesuai struktur Space Anda)

## 2. Restart Space
Setelah file ter-upload, Hugging Face akan otomatis *rebuild* dengan `spandrel` dan `einops`, lalu mengunduh `RealESRGAN_x4plus_anime_6B.pth` otomatis pada saat startup pertama (disimpan di `ml/checkpoints/upscalers/`).

> **Catatan:** Jika Anda ingin memakai checkpoint upscale kustom (`.pth` atau `.safetensors` lain yang didukung `spandrel`), cukup tambahkan **Repository Secret/Variable** di Space:
> ```env
> VEKTORIS_UPSCALER_CHECKPOINT_PATH=/path/ke/model_anda.pth
> ```

## 3. Verifikasi
Buka URL `<space-url>/health` di browser. Jika sudah berhasil, akan terlihat:
```json
{
  "ok": true,
  "checkpoint_loaded": true,
  "upscale_loaded": true
}
```
Setelah `upscale_loaded` bernilai `true`, buka kembali aplikasi **Naysoft Tracing Vectori**, pilih mesin **HF ML** pada panel **Upscale Gambar**, dan klik **Upscale 2× / 4× & Trace Ulang**.
