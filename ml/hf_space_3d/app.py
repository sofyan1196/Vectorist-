"""Space Hugging Face terpisah (ZeroGPU Free) untuk model berat:
  - POST /v1/infer/scribble     (ControlNet Scribble -> Konsep Realistis)
  - POST /v1/infer/image-to-3d  (TripoSR -> Mesh 3D .GLB)
  - GET  /health

Dipisahkan dari `naysoft-vector-ml` agar server utama tetap ringan & cepat.
"""

from __future__ import annotations

import base64
import io
import os
import re
import subprocess
import sys
import tempfile
import types
from pathlib import Path
from typing import Optional

import numpy as np  # type: ignore
import torch  # type: ignore
from PIL import Image  # type: ignore
from pydantic import BaseModel, Field  # type: ignore
from starlette.middleware.base import BaseHTTPMiddleware  # type: ignore
from starlette.requests import Request  # type: ignore
from starlette.responses import JSONResponse  # type: ignore

import gradio as gr  # type: ignore
import gradio.routes as gr_routes  # type: ignore

try:
    import spaces  # type: ignore

    _gpu_decorator = spaces.GPU
except Exception:
    def _gpu_decorator(fn=None, **_kwargs):
        return fn if fn is not None else (lambda f: f)


DATA_URL_PREFIX_RE = re.compile(r"^data:image/(png|jpeg|jpg|webp);base64,", re.IGNORECASE)
MAX_B64 = 10_000_000
TRIPOSR_DIR = Path(os.environ.get("TRIPOSR_REPO_DIR", "/tmp/triposr_repo"))


def _ensure_triposr_on_path() -> bool:
    """Clones VAST-AI-Research/TripoSR (which has no setup.py/pyproject.toml) onto sys.path."""
    if not (TRIPOSR_DIR / "tsr" / "system.py").exists():
        TRIPOSR_DIR.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(
            [
                "git",
                "clone",
                "--depth",
                "1",
                "https://github.com/VAST-AI-Research/TripoSR.git",
                str(TRIPOSR_DIR),
            ],
            check=True,
            timeout=120,
        )
    repo_str = str(TRIPOSR_DIR)
    if repo_str not in sys.path:
        sys.path.insert(0, repo_str)
    return (TRIPOSR_DIR / "tsr" / "system.py").exists()


def _install_torchmcubes_shim() -> None:
    """Provides a lightweight torchmcubes replacement if native CUDA extension is absent."""
    try:
        import torchmcubes  # type: ignore # noqa: F401
        return
    except Exception:
        pass

    def _marching_cubes(volume: torch.Tensor, threshold: float):
        vol_np = volume.detach().float().cpu().numpy()
        try:
            import mcubes  # type: ignore

            verts, faces = mcubes.marching_cubes(vol_np, float(threshold))
        except Exception:
            from skimage import measure  # type: ignore

            verts, faces, _normals, _vals = measure.marching_cubes(
                vol_np, level=float(threshold)
            )
        # Keep coordinate order matching TripoSR's torchmcubes output (x, y, z float32 / int64)
        verts_t = torch.from_numpy(np.ascontiguousarray(verts, dtype=np.float32)).to(volume.device)
        faces_t = torch.from_numpy(np.ascontiguousarray(faces, dtype=np.int64)).to(volume.device)
        return verts_t, faces_t

    shim = types.ModuleType("torchmcubes")
    shim.marching_cubes = _marching_cubes  # type: ignore[attr-defined]
    sys.modules["torchmcubes"] = shim


class ScribbleRequest(BaseModel):
    image_base64: str = Field(..., min_length=16, max_length=MAX_B64)
    prompt: str = Field(default="studio product photography, clean lighting", max_length=240)
    style: str = Field(default="product", max_length=32)


class ImageTo3DRequest(BaseModel):
    image_base64: str = Field(..., min_length=16, max_length=MAX_B64)


class HeavyRuntime:
    def __init__(self) -> None:
        self.scribble_pipe = None
        self.scribble_loaded = False
        self.triposr_model = None
        self.image_to_3d_loaded = False
        self._load_scribble()
        self._load_triposr()

    def _load_scribble(self) -> None:
        if os.environ.get("ENABLE_SCRIBBLE", "1").strip().lower() not in ("1", "true", "yes"):
            return
        try:
            from diffusers import (  # type: ignore
                ControlNetModel,
                StableDiffusionControlNetPipeline,
                UniPCMultistepScheduler,
            )

            controlnet = ControlNetModel.from_pretrained(
                "lllyasviel/sd-controlnet-scribble",
                torch_dtype=torch.float16,
            )
            pipe = StableDiffusionControlNetPipeline.from_pretrained(
                "runwayml/stable-diffusion-v1-5",
                controlnet=controlnet,
                torch_dtype=torch.float16,
                safety_checker=None,
            )
            pipe.scheduler = UniPCMultistepScheduler.from_config(pipe.scheduler.config)
            self.scribble_pipe = pipe
            self.scribble_loaded = True
            print("[scribble] Loaded sd-controlnet-scribble")
        except Exception as exc:
            print(f"[scribble] Gagal memuat ControlNet Scribble: {exc}")

    def _load_triposr(self) -> None:
        if os.environ.get("ENABLE_TRIPOSR", "1").strip().lower() not in ("1", "true", "yes"):
            return
        try:
            _install_torchmcubes_shim()
            _ensure_triposr_on_path()
            from tsr.system import TSR  # type: ignore

            model = TSR.from_pretrained(
                "stabilityai/TripoSR",
                config_name="config.yaml",
                weight_name="model.ckpt",
            )
            model.renderer.set_chunk_size(8192)
            self.triposr_model = model
            self.image_to_3d_loaded = True
            print("[3d] Loaded stabilityai/TripoSR")
        except Exception as exc:
            print(f"[3d] Gagal memuat TripoSR: {exc}")


runtime = HeavyRuntime()


def _decode_pil(b64_str: str) -> Image.Image:
    clean = DATA_URL_PREFIX_RE.sub("", b64_str.strip())
    raw = base64.b64decode(clean, validate=True)
    return Image.open(io.BytesIO(raw)).convert("RGB")


@_gpu_decorator
def _run_scribble_gpu(image_b64: str, prompt: str, style: str) -> dict:
    if not runtime.scribble_loaded or runtime.scribble_pipe is None:
        return {"error": "Model ControlNet Scribble belum termuat.", "status": 503}
    device = "cuda" if torch.cuda.is_available() else "cpu"
    pipe = runtime.scribble_pipe.to(device)
    img = _decode_pil(image_b64).resize((512, 512))
    style_suffix = {
        "product": "commercial product photo, studio softbox lighting, crisp details",
        "render3d": "3d octane render, cinema4d, soft global illumination, matte clay and metal",
        "flat": "clean modern flat vector illustration, bold shapes, balanced palette",
        "interior": "architectural interior design render, daylight, photorealistic materials",
    }.get(style, "clean realistic studio concept")
    full_prompt = f"{prompt.strip()}, {style_suffix}" if prompt.strip() else style_suffix
    out = pipe(
        full_prompt,
        image=img,
        num_inference_steps=20,
        guidance_scale=7.5,
    ).images[0]
    buf = io.BytesIO()
    out.save(buf, format="PNG")
    return {
        "engine": "controlnet-scribble",
        "width": out.size[0],
        "height": out.size[1],
        "image_base64": base64.b64encode(buf.getvalue()).decode("ascii"),
    }


@_gpu_decorator
def _run_triposr_gpu(image_b64: str) -> dict:
    if not runtime.image_to_3d_loaded or runtime.triposr_model is None:
        return {"error": "Model TripoSR belum termuat.", "status": 503}
    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = runtime.triposr_model.to(device)
    img = _decode_pil(image_b64).resize((512, 512))
    with torch.no_grad():
        scene_codes = model([img], device=device)
        meshes = model.extract_mesh(scene_codes, has_vertex_color=True, resolution=192)
    with tempfile.NamedTemporaryFile(suffix=".glb", delete=True) as tmp:
        meshes[0].export(tmp.name)
        glb_bytes = open(tmp.name, "rb").read()
    return {
        "engine": "triposr",
        "glb_base64": base64.b64encode(glb_bytes).decode("ascii"),
    }


class _HeavyApiMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        path = request.url.path.rstrip("/") or "/"
        if request.method == "GET" and path == "/health":
            return JSONResponse(
                {
                    "ok": True,
                    "scribble_loaded": runtime.scribble_loaded,
                    "image_to_3d_loaded": runtime.image_to_3d_loaded,
                }
            )
        if request.method == "POST" and path == "/v1/infer/scribble":
            try:
                req = ScribbleRequest(**(await request.json()))
                res = _run_scribble_gpu(req.image_base64, req.prompt, req.style)
                if "error" in res:
                    return JSONResponse({"detail": res["error"]}, status_code=res.get("status", 503))
                return JSONResponse(res)
            except Exception as exc:
                return JSONResponse({"detail": str(exc)}, status_code=400)
        if request.method == "POST" and path == "/v1/infer/image-to-3d":
            try:
                req = ImageTo3DRequest(**(await request.json()))
                res = _run_triposr_gpu(req.image_base64)
                if "error" in res:
                    return JSONResponse({"detail": res["error"]}, status_code=res.get("status", 503))
                return JSONResponse(res)
            except Exception as exc:
                return JSONResponse({"detail": str(exc)}, status_code=400)
        return await call_next(request)


_orig_create_app = gr_routes.App.create_app


def _patched_create_app(*args, **kwargs):
    app = _orig_create_app(*args, **kwargs)
    if not getattr(app, "_heavy_api_attached", False):
        app.add_middleware(_HeavyApiMiddleware)
        app._heavy_api_attached = True
    return app


gr_routes.App.create_app = staticmethod(_patched_create_app)

with gr.Blocks(title="Naysoft AI 3D & Scribble") as demo:
    gr.Markdown(
        "# Naysoft Tracing Vectori — Space AI Berat (3D & Sketsa)\n"
        f"Status: **`scribble_loaded={runtime.scribble_loaded}`** · "
        f"**`image_to_3d_loaded={runtime.image_to_3d_loaded}`**"
    )

if __name__ == "__main__":
    port = int(os.environ.get("GRADIO_SERVER_PORT", os.environ.get("PORT", "7860")))
    demo.launch(server_name="0.0.0.0", server_port=port, ssr_mode=False)
