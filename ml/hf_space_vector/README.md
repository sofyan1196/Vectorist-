---
title: Vectorist AI Vectorizer (StarVector 1B)
emoji: 🎯
colorFrom: blue
colorTo: orange
sdk: gradio
app_file: app.py
suggested_hardware: zero-a10g
pinned: false
---

# Vectorist AI Vectorizer Space (StarVector 1B)

Space Hugging Face khusus untuk layanan **AI Image to Vector** Vectorist menggunakan model [`starvector/starvector-1b-im2svg`](https://huggingface.co/starvector/starvector-1b-im2svg). Space ini terpisah dari Space `ml/hf_space` dan `ml/hf_space_3d` agar deployment dan kuota GPU tidak saling mengganggu.

## Cakupan Model Saat Ini (Fase 1)
- Optimal untuk: **ikon, logo, tipografi, diagram, ilustrasi flat/grafis sederhana** dalam format PNG atau JPG.
- Foto alamiah/kompleks dengan gradasi berat masih ditangani oleh Classic Vectorizer lokal sampai fase pengembangan model lanjutan.

## Endpoint HTTP

- `GET /health`  
  Mengembalikan status model (`model`, `model_loaded`, `device`, `gpu_available`, `error`).

- `POST /v1/vectorize`  
  Header opsional: `Authorization: Bearer <VECTOR_SPACE_TOKEN>` (wajib jika secret `VECTOR_SPACE_TOKEN` diatur di Space).  
  Body JSON:
  ```json
  {
    "image_base64": "data:image/png;base64,...",
    "max_length": 2048,
    "output_mode": "pure_vector"
  }
  ```
  Respons sukses (`200`):
  ```json
  {
    "svg": "<svg xmlns=\"http://www.w3.org/2000/svg\" ...>...</svg>",
    "model": "starvector/starvector-1b-im2svg",
    "device": "cuda",
    "editable": true,
    "vector_only": true,
    "warnings": [],
    "unsupported_elements": [],
    "primitive_count": 4
  }
  ```

## Variabel Environment di Hugging Face Space
- `VECTOR_SPACE_TOKEN` (opsional, disarankan sebagai Space Secret agar endpoint hanya menerima request dari backend Vectorist).
- `STARVECTOR_MODEL_ID` (default: `starvector/starvector-1b-im2svg`).
- `HF_TOKEN` (opsional jika perlu autentikasi ke Hugging Face Hub).
