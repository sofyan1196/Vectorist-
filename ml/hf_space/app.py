"""Entry point gratis untuk Hugging Face Spaces (SDK: Gradio + ZeroGPU Free).

Menjalankan:
  - Halaman uji coba visual Gradio di `/`
  - FastAPI JSON API untuk backend Naysoft Tracing Vectori (dipasang lewat
    ASGI middleware SEBELUM route catch-all Gradio):
      GET  /health
      GET  /v1/models
      POST /v1/infer/restore-segment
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
    health as api_health,
    infer_restore_segment,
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


with gr.Blocks(title="Naysoft Tracing Vectori — ML Inference") as demo:
    gr.Markdown(
        "# Naysoft Tracing Vectori — Server Inferensi ML\n"
        "Model `VectorUNet` aktif (ZeroGPU Free scale-to-zero) untuk analisis segmentasi, tepi, dan saran restorasi raster. "
        "Endpoint API: `/health`, `/v1/models`, dan `/v1/infer/restore-segment` "
        f"(checkpoint loaded: **`{runtime.checkpoint_loaded}`**)."
    )
    with gr.Row():
        inp = gr.Image(type="pil", label="Upload Gambar Logo / Sketsa")
        with gr.Column():
            btn = gr.Button("Analisis Gambar", variant="primary")
            out_md = gr.Markdown()
    with gr.Row():
        out_mask = gr.Image(label="Peta Segmentasi (Mask)")
        out_edge = gr.Image(label="Peta Tepi (Edge Affinity)")

    btn.click(_run_analysis, inputs=[inp], outputs=[out_md, out_mask, out_edge])


if __name__ == "__main__":
    port = int(os.environ.get("GRADIO_SERVER_PORT", os.environ.get("PORT", "7860")))
    demo.launch(server_name="0.0.0.0", server_port=port, ssr_mode=False)
