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
import hmac
import importlib.util
import io
import os
import re
import shutil
import subprocess
import sys
import threading
import types
from pathlib import Path
from typing import Any, Literal, Optional, Tuple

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
from PIL import Image, UnidentifiedImageError  # type: ignore
from pydantic import BaseModel, Field  # type: ignore
from starlette.middleware.base import BaseHTTPMiddleware  # type: ignore
from starlette.requests import Request  # type: ignore
from starlette.responses import JSONResponse  # type: ignore

from svg_security import SvgSecurityError, validate_and_sanitize_svg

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


STARVECTOR_MODEL_ID = os.environ.get(
    "STARVECTOR_MODEL_ID",
    "starvector/starvector-1b-im2svg",
)
VECTOR_DATA_URL_PREFIX_RE = re.compile(
    r"^data:image/(png|jpeg|jpg|webp);base64,", re.IGNORECASE
)
MAX_VECTOR_IMAGE_BASE64_LEN = 14_000_000
MAX_VECTOR_IMAGE_BYTES = 10 * 1024 * 1024
SUPPORTED_VECTOR_FORMATS = {"PNG", "JPEG", "JPG", "WEBP"}


class VectorizeRequest(BaseModel):
    image_base64: str = Field(..., min_length=16, max_length=MAX_VECTOR_IMAGE_BASE64_LEN)
    max_length: int = Field(default=2048, ge=256, le=8192)
    output_mode: Literal["pure_vector", "editable_svg"] = Field(default="pure_vector")


class LazyStarVectorRuntime:
    """Lazy-loads StarVector 1B on first /v1/vectorize call to protect existing Space startup RAM."""

    def __init__(self, model_id: str = STARVECTOR_MODEL_ID) -> None:
        self.model_id = model_id
        self.model: Any = None
        self.processor: Any = None
        self.model_loaded = False
        self.load_error: Optional[str] = None
        self._lock = threading.Lock()
        if os.environ.get("STARVECTOR_AUTOLOAD", "0").strip().lower() in ("1", "true", "yes"):
            self.ensure_loaded()

    def _ensure_starvector_package(self) -> None:
        if importlib.util.find_spec("cairosvg") is None and "cairosvg" not in sys.modules:
            sys.modules["cairosvg"] = types.ModuleType("cairosvg")
        if importlib.util.find_spec("starvector") is None:
            subprocess.check_call(
                [
                    sys.executable,
                    "-m",
                    "pip",
                    "install",
                    "--no-deps",
                    "--no-cache-dir",
                    "git+https://github.com/joanrod/star-vector.git",
                ]
            )
            importlib.invalidate_caches()

    def ensure_loaded(self) -> bool:
        if self.model_loaded and self.model is not None:
            return True
        with self._lock:
            if self.model_loaded and self.model is not None:
                return True
            try:
                self._ensure_starvector_package()
                import json as _json
                from huggingface_hub import snapshot_download  # type: ignore
                from safetensors.torch import load_file as _load_safetensors  # type: ignore
                from transformers import (  # type: ignore
                    AutoConfig,
                    AutoModelForCausalLM,
                    AutoProcessor,
                    AutoTokenizer,
                    GPTBigCodeConfig,
                )
                from transformers.dynamic_module_utils import get_class_from_dynamic_module  # type: ignore

                hf_token = (
                    os.environ.get("HF_TOKEN")
                    or os.environ.get("HUGGINGFACE_HUB_TOKEN")
                    or None
                )
                if hf_token:
                    try:
                        from huggingface_hub import login  # type: ignore

                        login(token=hf_token, add_to_git_credential=False)
                    except Exception:
                        pass

                has_cuda = bool(torch.cuda.is_available())
                dtype = torch.float16 if has_cuda else torch.float32

                snapshot_dir = snapshot_download(
                    self.model_id,
                    token=hf_token,
                )

                # Patch StarCoderModel agar membangun kerangka GPTBigCode di CPU tanpa from_pretrained (hindari meta device di transformers 5.x)
                import starvector.model.llm.starcoder as _sv_starcoder  # type: ignore

                if not getattr(_sv_starcoder.StarCoderModel, "_naysoft_direct_patched", False):
                    def _direct_init_tokenizer(sc_self, _model_name: str):
                        sc_self.tokenizer = AutoTokenizer.from_pretrained(snapshot_dir, use_fast=False)
                        if sc_self.tokenizer.eos_token_id is None:
                            sc_self.tokenizer.add_special_tokens({"eos_token": "[EOS]"})
                        if sc_self.tokenizer.pad_token_id is None:
                            sc_self.tokenizer.add_special_tokens({"pad_token": "[PAD]"})
                        sc_self.svg_start_token = "<svg-start>"
                        sc_self.image_start_token = "<image-start>"
                        sc_self.text_start_token = "<caption-start>"
                        sc_self.tokenizer.add_tokens(
                            [sc_self.svg_start_token, sc_self.image_start_token, sc_self.text_start_token]
                        )
                        sc_self.svg_start_token_id = sc_self.tokenizer.encode(sc_self.svg_start_token)[0]

                    def _direct_sc_init(sc_self, sc_cfg, **sc_kwargs):
                        import torch.nn as _nn
                        _nn.Module.__init__(sc_self)
                        sc_self.init_tokenizer(sc_cfg.starcoder_model_name)
                        sc_self.max_length = sc_cfg.max_length
                        try:
                            tr_cfg = AutoConfig.from_pretrained(
                                sc_cfg.starcoder_model_name,
                                trust_remote_code=True,
                                token=hf_token,
                            )
                        except Exception:
                            tr_cfg = GPTBigCodeConfig(
                                vocab_size=49152,
                                n_positions=int(getattr(sc_cfg, "max_length", 8192)),
                                n_embd=int(getattr(sc_cfg, "hidden_size", 2048)),
                                n_layer=int(getattr(sc_cfg, "num_hidden_layers", 24)),
                                n_head=int(getattr(sc_cfg, "num_attention_heads", 16)),
                                n_inner=int(getattr(sc_cfg, "hidden_size", 2048)) * 4,
                                multi_query=True,
                                activation_function="gelu_pytorch_tanh",
                                layer_norm_epsilon=1e-5,
                            )
                        tr_cfg.eos_token_id = sc_self.tokenizer.eos_token_id
                        tr_cfg.pad_token_id = sc_self.tokenizer.pad_token_id
                        tr_cfg.bos_token_id = sc_self.tokenizer.bos_token_id
                        tr_cfg.torch_dtype = sc_cfg.torch_dtype
                        with torch.device("cpu"):
                            tr_model = AutoModelForCausalLM.from_config(tr_cfg)
                            tr_model.resize_token_embeddings(len(sc_self.tokenizer))
                        sc_self.transformer = tr_model
                        sc_self.prompt = "<svg"

                    _sv_starcoder.StarCoderModel.init_tokenizer = _direct_init_tokenizer  # type: ignore[method-assign]
                    _sv_starcoder.StarCoderModel.__init__ = _direct_sc_init  # type: ignore[method-assign]
                    _sv_starcoder.StarCoderModel._naysoft_direct_patched = True  # type: ignore[attr-defined]

                config = AutoConfig.from_pretrained(
                    snapshot_dir,
                    trust_remote_code=True,
                )
                config._name_or_path = snapshot_dir
                if hasattr(config, "use_flash_attn"):
                    config.use_flash_attn = False
                config.torch_dtype = dtype

                model_cls = get_class_from_dynamic_module(
                    "starvector_arch.StarVectorForCausalLM",
                    snapshot_dir,
                )
                with torch.device("cpu"):
                    model = model_cls(config)

                snap_path = Path(snapshot_dir)
                index_file = snap_path / "model.safetensors.index.json"
                if index_file.exists():
                    weight_map = _json.loads(index_file.read_text(encoding="utf-8")).get("weight_map", {})
                    shard_names = sorted(set(weight_map.values()))
                else:
                    shard_names = ["model.safetensors"]

                for shard_name in shard_names:
                    shard_path = snap_path / shard_name
                    if shard_path.exists():
                        shard_sd = _load_safetensors(str(shard_path), device="cpu")
                        model.load_state_dict(shard_sd, strict=False)
                        del shard_sd

                # Pastikan bobot lm_head terikat ke wte.weight setelah memuat safetensors
                try:
                    base_tr = model.model.svg_transformer.transformer
                    if hasattr(base_tr, "tie_weights"):
                        base_tr.tie_weights()
                except Exception:
                    pass

                model = model.to(dtype=dtype)
                processor = getattr(getattr(model, "model", None), "processor", None)
                if processor is None:
                    try:
                        processor = AutoProcessor.from_pretrained(
                            snapshot_dir,
                            trust_remote_code=True,
                        )
                    except Exception:
                        processor = None

                model.eval()
                self.model = model
                self.processor = processor
                self.model_loaded = True
                self.load_error = None
                print(f"[starvector-lazy] Loaded {self.model_id} directly on CPU-> {dtype} (cuda_ready={has_cuda})")
                return True
            except Exception as exc:
                self.model = None
                self.processor = None
                self.model_loaded = False
                raw_msg = str(exc)
                if "gated" in raw_msg.lower() or "401" in raw_msg or "403" in raw_msg or "starcoderbase" in raw_msg.lower():
                    self.load_error = (
                        f"Model StarVector memerlukan izin akses `bigcode/starcoderbase-1b` dan Secret `HF_TOKEN` "
                        f"di Space Hugging Face. Pastikan Anda telah menyetujui lisensi di huggingface.co/bigcode/starcoderbase-1b "
                        f"lalu isi HF_TOKEN di Settings Space. Detail: {raw_msg}"
                    )
                else:
                    self.load_error = f"Gagal memuat model {self.model_id}: {raw_msg}"
                print(f"[starvector-lazy] {self.load_error}")
                return False


starvector_runtime = LazyStarVectorRuntime()


def _decode_vector_image(image_base64: str) -> Image.Image:
    clean_b64 = VECTOR_DATA_URL_PREFIX_RE.sub("", image_base64.strip())
    if not clean_b64:
        raise ValueError("Payload gambar kosong.")
    try:
        raw_bytes = base64.b64decode(clean_b64, validate=True)
    except Exception as exc:
        raise ValueError("Encoding base64 gambar tidak valid.") from exc
    if len(raw_bytes) == 0 or len(raw_bytes) > MAX_VECTOR_IMAGE_BYTES:
        raise ValueError("Ukuran gambar tidak valid atau melebihi batas 10 MB.")
    try:
        img = Image.open(io.BytesIO(raw_bytes))
        fmt = (img.format or "").upper()
        if fmt and fmt not in SUPPORTED_VECTOR_FORMATS:
            raise ValueError(f"Format gambar '{fmt}' tidak didukung. Gunakan PNG, JPG, atau WebP.")
        return img.convert("RGB")
    except UnidentifiedImageError as exc:
        raise ValueError("Berkas bukan gambar PNG/JPG/WebP yang valid.") from exc


def _extract_svg_text(raw_out: Any) -> str:
    if isinstance(raw_out, str):
        return raw_out
    if isinstance(raw_out, (list, tuple)) and raw_out:
        return _extract_svg_text(raw_out[0])
    if isinstance(raw_out, dict):
        for key in ("svg", "text", "output"):
            if key in raw_out and isinstance(raw_out[key], str):
                return raw_out[key]
    return str(raw_out or "")


@_gpu_decorator
def _run_vectorize_gpu(
    image_b64: str,
    max_length: int = 2048,
    output_mode: str = "pure_vector",
) -> dict:
    try:
        img = _decode_vector_image(image_b64)
    except ValueError as exc:
        return {"error": str(exc), "status": 400}

    allow_cpu = os.environ.get("ALLOW_CPU_FALLBACK", "0").strip().lower() in ("1", "true", "yes")
    has_cuda = bool(torch.cuda.is_available())
    if not has_cuda and not allow_cpu:
        return {
            "error": "GPU CUDA / ZeroGPU tidak tersedia saat ini untuk menjalankan StarVector 1B.",
            "status": 503,
        }

    if not starvector_runtime.ensure_loaded():
        return {
            "error": starvector_runtime.load_error
            or f"Model {starvector_runtime.model_id} gagal dimuat.",
            "status": 503,
        }

    device = "cuda" if has_cuda else "cpu"
    model = starvector_runtime.model
    try:
        if hasattr(model, "to"):
            model = model.to(device)
            if has_cuda and hasattr(model, "half"):
                model = model.half()
    except Exception as exc:
        return {
            "error": f"Gagal memindahkan model StarVector ke device {device}: {exc}",
            "status": 503,
        }

    try:
        if hasattr(model, "generate_im2svg"):
            processor = (
                getattr(getattr(model, "model", None), "processor", None)
                or starvector_runtime.processor
            )
            if processor is None:
                return {
                    "error": "Processor gambar StarVector tidak tersedia pada model.",
                    "status": 500,
                }
            pixel_tensor = processor(images=img, return_tensors="pt")["pixel_values"]
            if pixel_tensor.ndim == 3:
                pixel_tensor = pixel_tensor.unsqueeze(0)
            pixel_tensor = pixel_tensor.to(device)
            if has_cuda and hasattr(model, "dtype"):
                pixel_tensor = pixel_tensor.to(dtype=model.dtype)
            with torch.no_grad():
                raw_out = model.generate_im2svg({"image": pixel_tensor}, max_length=max_length)
            raw_svg = _extract_svg_text(raw_out)
        elif starvector_runtime.processor is not None and hasattr(model, "generate"):
            inputs = starvector_runtime.processor(images=img, return_tensors="pt")
            inputs = {k: v.to(device) for k, v in inputs.items()}
            with torch.no_grad():
                generated_ids = model.generate(**inputs, max_new_tokens=max_length)
            if hasattr(starvector_runtime.processor, "batch_decode"):
                raw_svg = starvector_runtime.processor.batch_decode(
                    generated_ids, skip_special_tokens=True
                )[0]
            else:
                raw_svg = _extract_svg_text(generated_ids)
        else:
            return {
                "error": "Antarmuka inferensi StarVector (generate_im2svg/generate) tidak ditemukan.",
                "status": 500,
            }
    except Exception as exc:
        return {"error": f"Inferensi StarVector 1B gagal dijalankan: {exc}", "status": 500}

    pure_vector = output_mode == "pure_vector"
    try:
        validated = validate_and_sanitize_svg(raw_svg, pure_vector=pure_vector)
    except SvgSecurityError as first_exc:
        print(
            f"[starvector-warn] pass-1 failed ({first_exc}) "
            f"raw_len={len(raw_svg)} head={raw_svg[:160]!r} tail={raw_svg[-160:]!r}"
        )
        # Retry sekali dengan decoding deterministik (greedy) bila pass sampling pertama tidak valid/terpotong
        if hasattr(model, "generate_im2svg"):
            retry_svg = ""
            try:
                processor = (
                    getattr(getattr(model, "model", None), "processor", None)
                    or starvector_runtime.processor
                )
                pixel_tensor = processor(images=img, return_tensors="pt")["pixel_values"]
                if pixel_tensor.ndim == 3:
                    pixel_tensor = pixel_tensor.unsqueeze(0)
                pixel_tensor = pixel_tensor.to(device)
                if has_cuda and hasattr(model, "dtype"):
                    pixel_tensor = pixel_tensor.to(dtype=model.dtype)
                with torch.no_grad():
                    retry_out = model.generate_im2svg(
                        {"image": pixel_tensor},
                        max_length=max_length,
                        use_nucleus_sampling=False,
                        num_beams=1,
                        repetition_penalty=1.05,
                    )
                retry_svg = _extract_svg_text(retry_out)
                validated = validate_and_sanitize_svg(retry_svg, pure_vector=pure_vector)
            except SvgSecurityError as retry_exc:
                print(
                    f"[starvector-warn] pass-2 failed ({retry_exc}) "
                    f"raw_len={len(retry_svg)} head={retry_svg[:160]!r} tail={retry_svg[-160:]!r}"
                )
                return {
                    "error": f"Output model gagal validasi SVG: {retry_exc} (panjang output={len(retry_svg)} karakter). Coba naikkan Max Tokens atau gunakan gambar logo/ikon yang lebih sederhana.",
                    "status": 422,
                }
            except Exception as retry_err:
                return {
                    "error": f"Output model gagal validasi SVG: {first_exc} (retry gagal: {retry_err})",
                    "status": 422,
                }
        else:
            return {
                "error": f"Output model gagal validasi SVG: {first_exc}",
                "status": 422,
            }

    return {
        "svg": validated.svg,
        "model": starvector_runtime.model_id,
        "device": device,
        "editable": True,
        "vector_only": not validated.has_embedded_raster,
        "warnings": validated.warnings,
        "unsupported_elements": validated.unsupported_elements,
        "primitive_count": validated.primitive_count,
    }


def _check_vector_space_auth(request: Request) -> Optional[JSONResponse]:
    expected = (
        os.environ.get("VECTOR_SPACE_TOKEN")
        or os.environ.get("HF_API_TOKEN")
        or ""
    ).strip()
    if not expected:
        return None
    auth_header = request.headers.get("authorization", "")
    match = re.match(r"^Bearer\s+(.+)$", auth_header.strip(), re.IGNORECASE)
    provided = match.group(1).strip() if match else ""
    if not provided or not hmac.compare_digest(provided, expected):
        return JSONResponse(
            {"detail": "Token autentikasi Vector Space tidak valid atau tidak disertakan."},
            status_code=401,
        )
    return None


class _NaysoftApiMiddleware(BaseHTTPMiddleware):
    """Mencegat endpoint JSON API sebelum catch-all SPA milik Gradio."""

    async def dispatch(self, request: Request, call_next):
        path = request.url.path.rstrip("/") or "/"
        if request.method == "GET" and path == "/health":
            base_health = dict(api_health())
            base_health.update(
                {
                    "has_vectorize": True,
                    "gpu_available": bool(torch.cuda.is_available()),
                    "starvector_model": starvector_runtime.model_id,
                    "starvector_loaded": starvector_runtime.model_loaded,
                    "starvector_lazy": True,
                    "starvector_error": starvector_runtime.load_error,
                }
            )
            return JSONResponse(base_health)
        if request.method == "GET" and path == "/v1/models":
            return JSONResponse(api_list_models())
        if request.method == "POST" and path == "/v1/vectorize":
            auth_err = _check_vector_space_auth(request)
            if auth_err is not None:
                return auth_err
            try:
                body = await request.json()
                req = VectorizeRequest(**body)
            except Exception as exc:
                return JSONResponse({"detail": f"Permintaan tidak valid: {exc}"}, status_code=400)
            res = _run_vectorize_gpu(req.image_base64, req.max_length, req.output_mode)
            if "error" in res:
                return JSONResponse(
                    {"detail": res["error"]},
                    status_code=int(res.get("status", 500)),
                )
            return JSONResponse(res)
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


def _run_vectorize_ui(
    img: Image.Image | None, max_length: int, output_mode: str
) -> Tuple[str, str]:
    if img is None:
        return "", "Silakan upload gambar PNG atau JPG terlebih dahulu."
    res = _run_vectorize_gpu(_pil_to_b64(img), int(max_length), output_mode)
    if "error" in res:
        return "", f"Error ({res.get('status', 500)}): {res['error']}"
    info = (
        f"Model: {res['model']} | Device: {res['device']} | "
        f"Vector Primitives: {res.get('primitive_count', 0)}"
    )
    if res.get("warnings"):
        info += "\nPeringatan: " + " ; ".join(res["warnings"])
    return res["svg"], info


with gr.Blocks(title="Naysoft Tracing Vectori — ML Inference") as demo:
    gr.Markdown(
        "# Naysoft Tracing Vectori — Server Inferensi ML\n"
        "Model `VectorUNet`, `RealESRGAN_x4plus_anime_6B`, `BiRefNet`, `GFPGAN/CodeFormer`, "
        "dan `StarVector 1B` (lazy-load saat `/v1/vectorize` dipanggil). "
        f"(checkpoint: **`{runtime.checkpoint_loaded}`**, upscale: **`{runtime.upscale_loaded}`**, "
        f"remove-bg: **`{runtime.remove_bg_loaded}`**, restore-face: **`{runtime.restore_face_loaded}`**, "
        f"starvector-lazy: **`True`**)."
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

        with gr.Tab("AI Vectorizer (StarVector 1B)"):
            with gr.Row():
                vec_inp = gr.Image(type="pil", image_mode="RGB", label="Upload PNG / JPG (Logo, Ikon, Grafis)")
                vec_out = gr.Code(language="html", label="Hasil Editable SVG")
            with gr.Row():
                vec_max_len = gr.Slider(256, 8192, value=2048, step=256, label="Max Tokens")
                vec_mode = gr.Radio(["pure_vector", "editable_svg"], value="pure_vector", label="Output Mode")
                vec_btn = gr.Button("Vectorize dengan StarVector 1B", variant="primary")
            vec_status = gr.Textbox(label="Status Model & Validasi", interactive=False)
            vec_btn.click(_run_vectorize_ui, inputs=[vec_inp, vec_max_len, vec_mode], outputs=[vec_out, vec_status])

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
