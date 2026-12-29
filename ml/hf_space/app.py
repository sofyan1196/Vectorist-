"""Entry point gratis untuk Hugging Face Spaces (SDK: Gradio + ZeroGPU Free).

Menjalankan:
  - Halaman uji coba visual Gradio di `/`
  - FastAPI JSON API untuk backend Naysoft Tracing Vectori (dipasang lewat
    ASGI middleware SEBELUM route catch-all Gradio):
      GET  /health
      GET  /v1/models
      POST /v1/infer/restore-segment
      POST /v1/infer/upscale
      POST /v1/infer/remove-bg
      POST /v1/infer/restore-face
  - Menggunakan decorator @spaces.GPU (wajib untuk ZeroGPU Free, aman di CPU lokal).
"""

from __future__ import annotations

import base64
import io
import os
import shutil
import sys
from pathlib import Path
from typing import Tuple

# Otomatis rapikan ke folder `ml/` jika file di-upload tanpa folder pembungkus `ml/`
_BASE = Path(__file__).resolve().parent
if (
    not (_BASE / "ml").is_dir()
    and (_BASE / "inference").is_dir()
    and (_BASE / "models").is_dir()
):
    _ml_dir = _BASE / "ml"
    _ml_dir.mkdir(exist_ok=True)
    for _name in ("__init__.py", "inference", "models", "checkpoints"):
        _src = _BASE / _name
        _dst = _ml_dir / _name
        if _src.exists() and not _dst.exists():
            if _src.is_dir():
                shutil.copytree(_src, _dst)
            else:
                shutil.copy2(_src, _dst)

if str(_BASE) not in sys.path:
    sys.path.insert(0, str(_BASE))

# Pastikan checkpoint v0.1.0 langsung dimuat walau `latest.json` tidak ikut ter-upload
os.environ.setdefault(
    "VEKTORIS_CHECKPOINT_PATH",
    str(_BASE / "ml" / "checkpoints" / "v0.1.0" / "model.pt"),
)
# Unduh otomatis model RealESRGAN_x4plus_anime_6B (~18 MB) untuk endpoint /v1/infer/upscale
os.environ.setdefault("VEKTORIS_AUTO_DOWNLOAD_UPSCALER", "1")
# Unduh otomatis BiRefNet (hapus background kelas studio) & GFPGANv1.4 (restorasi wajah)
os.environ.setdefault("VEKTORIS_AUTO_DOWNLOAD_BG", "1")
os.environ.setdefault("VEKTORIS_BG_MODEL_ID", "ZhengPeng7/BiRefNet")
os.environ.setdefault("VEKTORIS_AUTO_DOWNLOAD_FACE", "1")
os.environ.setdefault("VEKTORIS_FACE_MODEL_CHOICE", "gfpgan")

import gradio as gr  # type: ignore
import gradio.routes as gr_routes  # type: ignore
import torch  # type: ignore
from fastapi import HTTPException  # type: ignore
from PIL import Image  # type: ignore
from starlette.middleware.base import BaseHTTPMiddleware  # type: ignore
from starlette.requests import Request  # type: ignore
from starlette.responses import JSONResponse  # type: ignore

# ZeroGPU decorator (wajib di Hugging Face ZeroGPU Free; fallback otomatis jika di CPU lokal)
try:
    import spaces  # type: ignore

    _gpu_decorator = spaces.GPU
except Exception:
    def _gpu_decorator(fn=None, **_kwargs):
        return fn if fn is not None else (lambda f: f)

from ml.inference.app import (
    InferenceRequest,
    RemoveBgRequest,
    RestoreFaceRequest,
    UpscaleRequest,
    health as api_health,
    infer_remove_bg,
    infer_restore_face,
    infer_restore_segment,
    infer_upscale,
    list_models as api_list_models,
    runtime,
)


@_gpu_decorator
def _run_inference_gpu(image_b64: str, return_maps: bool = True) -> dict:
    target_device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    if runtime.model is not None and runtime.device != target_device:
        runtime.model = runtime.model.to(target_device)
        runtime.device = target_device
    res = infer_restore_segment(
        InferenceRequest(image_base64=image_b64, return_maps=return_maps)
    )
    return res.model_dump()


@_gpu_decorator
def _run_upscale_gpu(image_b64: str, scale: int = 2) -> dict:
    target_device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    runtime.device = target_device
    res = infer_upscale(UpscaleRequest(image_base64=image_b64, scale=scale))
    return res.model_dump()


@_gpu_decorator
def _run_remove_bg_gpu(image_b64: str, return_mask: bool = False) -> dict:
    target_device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    runtime.device = target_device
    res = infer_remove_bg(
        RemoveBgRequest(image_base64=image_b64, return_mask=return_mask)
    )
    return res.model_dump()


@_gpu_decorator
def _run_restore_face_gpu(
    image_b64: str, fidelity: float = 0.7, upscale: int = 1
) -> dict:
    target_device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    runtime.device = target_device
    res = infer_restore_face(
        RestoreFaceRequest(
            image_base64=image_b64, fidelity=fidelity, upscale=upscale
        )
    )
    return res.model_dump()


class _NaysoftApiMiddleware(BaseHTTPMiddleware):
    """Mencegat endpoint JSON API sebelum catch-all SPA milik Gradio."""

    async def dispatch(self, request: Request, call_next):
        path = request.url.path.rstrip("/") or "/"
        if request.method == "GET" and path == "/health":
            return JSONResponse(api_health())
        if request.method == "GET" and path == "/v1/models":
            return JSONResponse(api_list_models())
        if request.method == "POST" and path == "/v1/infer/restore-segment":
            try:
                body = await request.json()
                req = InferenceRequest(**body)
                return JSONResponse(_run_inference_gpu(req.image_base64, req.return_maps))
            except HTTPException as exc:
                return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
            except Exception as exc:
                return JSONResponse({"detail": str(exc)}, status_code=400)
        if request.method == "POST" and path == "/v1/infer/upscale":
            try:
                body = await request.json()
                req = UpscaleRequest(**body)
                return JSONResponse(_run_upscale_gpu(req.image_base64, req.scale))
            except HTTPException as exc:
                return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
            except Exception as exc:
                return JSONResponse({"detail": str(exc)}, status_code=400)
        if request.method == "POST" and path == "/v1/infer/remove-bg":
            try:
                body = await request.json()
                req = RemoveBgRequest(**body)
                return JSONResponse(
                    _run_remove_bg_gpu(req.image_base64, req.return_mask)
                )
            except HTTPException as exc:
                return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
            except Exception as exc:
                return JSONResponse({"detail": str(exc)}, status_code=400)
        if request.method == "POST" and path == "/v1/infer/restore-face":
            try:
                body = await request.json()
                req = RestoreFaceRequest(**body)
                return JSONResponse(
                    _run_restore_face_gpu(req.image_base64, req.fidelity, req.upscale)
                )
            except HTTPException as exc:
                return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)
            except Exception as exc:
                return JSONResponse({"detail": str(exc)}, status_code=400)
        return await call_next(request)


# Pasang middleware pada App.create_app() SEBELUM uvicorn/Gradio mulai melayani request
_orig_create_app = gr_routes.App.create_app


def _patched_create_app(*args, **kwargs):
    app = _orig_create_app(*args, **kwargs)
    if not getattr(app, "_naysoft_api_attached", False):
        app.add_middleware(_NaysoftApiMiddleware)
        app._naysoft_api_attached = True
    return app


gr_routes.App.create_app = staticmethod(_patched_create_app)


def _pil_to_b64(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.convert("RGBA").save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _b64_to_pil(b64_str: str | None) -> Image.Image | None:
    if not b64_str:
        return None
    raw = base64.b64decode(b64_str)
    return Image.open(io.BytesIO(raw)).convert("L")


def _run_analysis(
    img: Image.Image | None,
) -> Tuple[str, Image.Image | None, Image.Image | None]:
    if img is None:
        return "Silakan upload gambar terlebih dahulu.", None, None
    if not runtime.checkpoint_loaded:
        return (
            "Model belum termuat. Pastikan file ada di `ml/checkpoints/v0.1.0/model.pt` lalu Restart Space.",
            None,
            None,
        )

    res = _run_inference_gpu(_pil_to_b64(img), return_maps=True)
    summary = (
        f"**Status:** Aktif (`v{res['model_version']}` · `{res['arch']}` · `{res['device']}`)\n\n"
        f"- **Rasio Objek (Foreground):** `{res['foreground_ratio'] * 100:.1f}%`\n"
        f"- **Kepadatan Tepi (Edge Density):** `{res['edge_density'] * 100:.1f}%`\n"
        f"- **Perkiraan Jumlah Sudut:** `{res['corner_count_estimate']}`\n"
        f"- **Tebakan Bentuk Dominan:** `{res['primitive_hint']}`\n"
        f"- **Saran Restorasi:** `{res['recommended_restoration']}`"
    )
    return (
        summary,
        _b64_to_pil(res.get("mask_png_base64")),
        _b64_to_pil(res.get("edge_png_base64")),
    )


def _b64_to_rgba_pil(b64_str: str | None) -> Image.Image | None:
    if not b64_str:
        return None
    raw = base64.b64decode(b64_str)
    return Image.open(io.BytesIO(raw)).convert("RGBA")


def _run_upscale_ui(
    img: Image.Image | None, scale_label: str
) -> Tuple[str, Image.Image | None]:
    if img is None:
        return "Silakan upload gambar terlebih dahulu.", None
    if not runtime.upscale_loaded:
        return (
            "Model Real-ESRGAN belum termuat. Pastikan `spandrel` sudah terinstal di "
            "`requirements.txt` dan koneksi download aktif, lalu Restart Space.",
            None,
        )
    scale = 4 if str(scale_label).startswith("4") else 2
    res = _run_upscale_gpu(_pil_to_b64(img), scale=scale)
    info = (
        f"**Upscale selesai:** `{res['width']}×{res['height']} px` "
        f"(`{res['scale']}×` · `{res['model_version']}` · `{res['device']}`)"
    )
    return info, _b64_to_rgba_pil(res.get("image_base64"))


def _run_remove_bg_ui(
    img: Image.Image | None,
) -> Tuple[str, Image.Image | None]:
    if img is None:
        return "Silakan upload foto terlebih dahulu.", None
    if not runtime.remove_bg_loaded:
        return (
            "Model BiRefNet / RMBG belum termuat. Pastikan `transformers`, `timm`, "
            "`kornia`, dan `safetensors` ada di `requirements.txt`, lalu Restart Space.",
            None,
        )
    res = _run_remove_bg_gpu(_pil_to_b64(img), return_mask=False)
    info = (
        f"**Hapus background selesai:** `{res['width']}×{res['height']} px` "
        f"(`{res['engine']}` · `{res['device']}`)"
    )
    return info, _b64_to_rgba_pil(res.get("image_base64"))


def _run_restore_face_ui(
    img: Image.Image | None, fidelity: float, upscale_label: str
) -> Tuple[str, Image.Image | None]:
    if img is None:
        return "Silakan upload foto potret terlebih dahulu.", None
    if not runtime.restore_face_loaded:
        return (
            "Model GFPGAN / CodeFormer belum termuat. Pastikan koneksi download aktif "
            "atau `VEKTORIS_FACE_CHECKPOINT_PATH` valid, lalu Restart Space.",
            None,
        )
    upscale = 2 if str(upscale_label).startswith("2") else 1
    res = _run_restore_face_gpu(_pil_to_b64(img), fidelity=float(fidelity), upscale=upscale)
    info = (
        f"**Restorasi wajah selesai:** `{res['width']}×{res['height']} px` "
        f"(`{res['engine']}` · fidelity `{res['fidelity']}` · `{res['device']}`)"
    )
    return info, _b64_to_rgba_pil(res.get("image_base64"))


with gr.Blocks(title="Naysoft Tracing Vectori — ML Inference") as demo:
    gr.Markdown(
        "# Naysoft Tracing Vectori — Server Inferensi ML\n"
        "Model `VectorUNet`, `RealESRGAN_x4plus_anime_6B`, `BiRefNet`, dan `GFPGAN/CodeFormer` "
        "(ZeroGPU Free scale-to-zero). "
        f"(checkpoint: **`{runtime.checkpoint_loaded}`**, upscale: **`{runtime.upscale_loaded}`**, "
        f"remove-bg: **`{runtime.remove_bg_loaded}`**, restore-face: **`{runtime.restore_face_loaded}`**)."
    )
    with gr.Tabs():
        with gr.Tab("Analisis Segmentasi (VectorUNet)"):
            with gr.Row():
                inp = gr.Image(type="pil", label="Upload Gambar Logo / Sketsa")
                with gr.Column():
                    btn = gr.Button("Analisis Gambar", variant="primary")
                    out_md = gr.Markdown()
            with gr.Row():
                out_mask = gr.Image(label="Peta Segmentasi (Mask)")
                out_edge = gr.Image(label="Peta Tepi (Edge Affinity)")
            btn.click(_run_analysis, inputs=[inp], outputs=[out_md, out_mask, out_edge])

        with gr.Tab("Upscale Gambar (Real-ESRGAN)"):
            with gr.Row():
                up_inp = gr.Image(type="pil", image_mode="RGBA", label="Upload Gambar Pecah / Kecil")
                with gr.Column():
                    up_scale = gr.Radio(
                        choices=["2× (Tajam)", "4× (Maksimal)"],
                        value="2× (Tajam)",
                        label="Skala Upscale",
                    )
                    up_btn = gr.Button("Upscale dengan Real-ESRGAN", variant="primary")
                    up_md = gr.Markdown()
            up_out = gr.Image(label="Hasil Upscale (RGBA PNG)", type="pil")
            up_btn.click(_run_upscale_ui, inputs=[up_inp, up_scale], outputs=[up_md, up_out])

        with gr.Tab("Hapus Background (BiRefNet)"):
            with gr.Row():
                bg_inp = gr.Image(type="pil", image_mode="RGBA", label="Upload Foto Produk / Potret")
                with gr.Column():
                    bg_btn = gr.Button("Hapus Background AI", variant="primary")
                    bg_md = gr.Markdown()
            bg_out = gr.Image(label="Hasil Transparan (RGBA PNG)", type="pil")
            bg_btn.click(_run_remove_bg_ui, inputs=[bg_inp], outputs=[bg_md, bg_out])

        with gr.Tab("Restorasi Wajah (GFPGAN / CodeFormer)"):
            with gr.Row():
                rf_inp = gr.Image(type="pil", image_mode="RGBA", label="Upload Foto Lama / Buram")
                with gr.Column():
                    rf_fidelity = gr.Slider(
                        minimum=0.0,
                        maximum=1.0,
                        value=0.7,
                        step=0.05,
                        label="Fidelity (0 = halus maksimal, 1 = paling mirip asli)",
                    )
                    rf_upscale = gr.Radio(
                        choices=["1× (Ukuran Asli)", "2× (Lebih Tajam)"],
                        value="1× (Ukuran Asli)",
                        label="Skala Output",
                    )
                    rf_btn = gr.Button("Restorasi Foto & Wajah", variant="primary")
                    rf_md = gr.Markdown()
            rf_out = gr.Image(label="Hasil Restorasi (PNG)", type="pil")
            rf_btn.click(
                _run_restore_face_ui,
                inputs=[rf_inp, rf_fidelity, rf_upscale],
                outputs=[rf_md, rf_out],
            )


if __name__ == "__main__":
    port = int(os.environ.get("GRADIO_SERVER_PORT", os.environ.get("PORT", "7860")))
    demo.launch(server_name="0.0.0.0", server_port=port, ssr_mode=False)
