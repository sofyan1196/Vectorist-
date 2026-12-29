# Panduan Aktifkan AI Hapus Background (BiRefNet / RMBG-2.0) & Restorasi Wajah (GFPGAN / CodeFormer)

Space `Sofyana/naysoft-vector-ml` sekarang mendukung 2 endpoint AI kelas studio tambahan:
- **`POST /v1/infer/remove-bg`** — Default memakai **`ZhengPeng7/BiRefNet`** (terbuka & tanpa *gated token*, tajam untuk rambut, bulu, produk, dan ilustrasi). Bisa diganti ke **`briaai/RMBG-2.0`** jika Anda sudah menyetujui lisensinya di Hugging Face dan menambahkan secret `HF_TOKEN`.
- **`POST /v1/infer/restore-face`** — Default memakai **`GFPGANv1.4.pth`** (otomatis diunduh saat startup pertama dan dimuat melalui `spandrel`). Bisa diganti ke **`CodeFormer`** lewat variabel `VEKTORIS_FACE_MODEL_CHOICE=codeformer`.

## 1. File yang Perlu Di-upload / Di-replace ke Space `Sofyana/naysoft-vector-ml`
Timpa 3 file ini di repository Hugging Face Space Anda:
1. `app.py` (dari `ml/hf_space/app.py`)
2. `requirements.txt` (dari `ml/hf_space/requirements.txt`)
3. `ml/inference/app.py` (dari `ml/inference/app.py` — atau `inference/app.py` sesuai struktur folder Space Anda)

## 2. Opsional — Ganti Model lewat Repository Variables / Secrets
- Gunakan **RMBG-2.0** untuk hapus background:
  ```env
  VEKTORIS_BG_MODEL_ID=briaai/RMBG-2.0
  HF_TOKEN=hf_token_anda
  ```
- Gunakan **CodeFormer** untuk restorasi foto & wajah:
  ```env
  VEKTORIS_FACE_MODEL_CHOICE=codeformer
  ```
- Gunakan checkpoint kustom (`.pth` / `.safetensors`):
  ```env
  VEKTORIS_FACE_CHECKPOINT_PATH=/path/ke/model_wajah.pth
  ```

## 3. Verifikasi
Setelah Space selesai *rebuild* & *running*, buka `<space-url>/health` di browser:
```json
{
  "ok": true,
  "checkpoint_loaded": true,
  "upscale_loaded": true,
  "remove_bg_loaded": true,
  "remove_bg_model": "ZhengPeng7/BiRefNet",
  "restore_face_loaded": true,
  "restore_face_model": "GFPGANv1.4"
}
```
Selama salah satu model belum termuat di Space, aplikasi **Naysoft Tracing Vectori** tetap berjalan normal dengan mesin **Fallback Lokal (0 kredit)** tanpa pernah memotong kredit pengguna.
