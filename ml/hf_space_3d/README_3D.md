# Panduan Space Kedua: AI Sketsa → Realistis (`ControlNet`) & AI Foto → 3D (`TripoSR`)

Agar Space utama **`Sofyana/naysoft-vector-ml`** tetap ringan dan cepat, kedua model berat ini disiapkan untuk **1 Space Hugging Face ZeroGPU Free terpisah** (misalnya `Sofyana/naysoft-3d-ai`).

## Langkah Pemasangan
1. Buat Space baru di Hugging Face dengan SDK **Gradio** dan hardware **ZeroGPU Free**.
2. Unggah 2 file dari folder ini:
   - `ml/hf_space_3d/app.py` → `app.py`
   - `ml/hf_space_3d/requirements.txt` → `requirements.txt`
3. Setelah Space **Running**, tambahkan URL Space tersebut ke environment variable backend aplikasi:
   ```env
   ML_3D_URL=https://sofyana-naysoft-3d-ai.hf.space
   ```
4. Verifikasi dengan membuka `<ML_3D_URL>/health`.

> Selama `ML_3D_URL` belum diatur, aplikasi **Naysoft Tracing Vectori** tetap berjalan penuh dengan mesin **Relief 3D Lokal (0 kredit, bisa putar 360° & ekspor `.GLB`)** dan **Konsep Sketsa Lokal (0 kredit)**.
