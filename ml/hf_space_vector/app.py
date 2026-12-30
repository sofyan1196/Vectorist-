"""Hugging Face Space khusus untuk Vectorist AI Vectorizer (StarVector 1B).

Endpoint API:
  - GET  /health
  - POST /v1/vectorize
"""

from __future__ import annotations

import base64
import hmac
import importlib.util
import io
import os
import re
import subprocess
import sys
import types
from typing import Any, Literal, Optional

from PIL import Image, UnidentifiedImageError  # type: ignore
from pydantic import BaseModel, Field  # type: ignore
from starlette.middleware.base import BaseHTTPMiddleware  # type: ignore
from starlette.requests import Request  # type: ignore
from starlette.responses import JSONResponse  # type: ignore

from svg_security import SvgSecurityError, validate_and_sanitize_svg

try:
    import torch  # type: ignore
except Exception:  # pragma: no cover - verified gracefully at runtime
    torch = None  # type: ignore[assignment]

try:
    import gradio as gr  # type: ignore
    import gradio.routes as gr_routes  # type: ignore
except Exception:  # pragma: no cover - allows headless unit tests without gradio
    gr = None  # type: ignore[assignment]
    gr_routes = None  # type: ignore[assignment]

try:
    import spaces  # type: ignore

    _gpu_decorator = spaces.GPU
except Exception:
    def _gpu_decorator(fn=None, **_kwargs):
        return fn if fn is not None else (lambda f: f)


STARVECTOR_MODEL_ID = os.environ.get(
    "STARVECTOR_MODEL_ID",
    "starvector/starvector-1b-im2svg",
)
DATA_URL_PREFIX_RE = re.compile(r"^data:image/(png|jpeg|jpg|webp);base64,", re.IGNORECASE)
MAX_IMAGE_BASE64_LEN = 14_000_000  # ~10 MB decoded
MAX_IMAGE_BYTES = 10 * 1024 * 1024
SUPPORTED_FORMATS = {"PNG", "JPEG", "JPG", "WEBP"}


class VectorizeRequest(BaseModel):
    image_base64: str = Field(..., min_length=16, max_length=MAX_IMAGE_BASE64_LEN)
    max_length: int = Field(default=2048, ge=256, le=8192)
    output_mode: Literal["pure_vector", "editable_svg"] = Field(default="pure_vector")


def decode_and_validate_image(image_base64: str) -> Image.Image:
    clean_b64 = DATA_URL_PREFIX_RE.sub("", image_base64.strip())
    if not clean_b64:
        raise ValueError("Payload gambar kosong.")
    try:
        raw_bytes = base64.b64decode(clean_b64, validate=True)
    except Exception as exc:
        raise ValueError("Encoding base64 gambar tidak valid.") from exc

    if len(raw_bytes) == 0 or len(raw_bytes) > MAX_IMAGE_BYTES:
        raise ValueError("Ukuran gambar tidak valid atau melebihi batas 10 MB.")

    try:
        img = Image.open(io.BytesIO(raw_bytes))
        fmt = (img.format or "").upper()
        if fmt and fmt not in SUPPORTED_FORMATS:
            raise ValueError(f"Format gambar '{fmt}' tidak didukung. Gunakan PNG, JPG, atau WebP.")
        rgb = img.convert("RGB")
    except UnidentifiedImageError as exc:
        raise ValueError("Berkas bukan gambar PNG/JPG/WebP yang valid.") from exc

    return rgb


class StarVectorRuntime:
    def __init__(self, model_id: str = STARVECTOR_MODEL_ID, autoload: bool = True) -> None:
        self.model_id = model_id
        self.model: Any = None
        self.processor: Any = None
        self.model_loaded = False
        self.load_error: Optional[str] = None
        self.device = "cuda" if (torch is not None and torch.cuda.is_available()) else "cpu"
        if autoload:
            self.load_model()

    def load_model(self) -> None:
        if torch is None:
            self.model_loaded = False
            self.load_error = "PyTorch belum terpasang di runtime Space."
            return

        if os.environ.get("SKIP_MODEL_LOAD", "0").strip() == "1":
            self.model_loaded = False
            self.load_error = "Model belum dimuat (SKIP_MODEL_LOAD=1)."
            return

        try:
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

            import json as _json
            from pathlib import Path as _Path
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
            snapshot_dir = snapshot_download(self.model_id, token=hf_token)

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

            config = AutoConfig.from_pretrained(snapshot_dir, trust_remote_code=True)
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

            snap_path = _Path(snapshot_dir)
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
            print(f"[starvector] Loaded {self.model_id} directly on CPU->{dtype} (cuda_ready={has_cuda})")
        except Exception as exc:
            self.model = None
            self.processor = None
            self.model_loaded = False
            self.load_error = f"Gagal memuat model {self.model_id}: {exc}"
            print(f"[starvector] {self.load_error}")


runtime = StarVectorRuntime(
    autoload=os.environ.get("STARVECTOR_AUTOLOAD", "1").strip().lower() not in ("0", "false", "no")
)


def _extract_generated_text(raw_out: Any) -> str:
    if isinstance(raw_out, str):
        return raw_out
    if isinstance(raw_out, (list, tuple)) and raw_out:
        return _extract_generated_text(raw_out[0])
    if isinstance(raw_out, dict):
        for key in ("svg", "text", "output"):
            if key in raw_out and isinstance(raw_out[key], str):
                return raw_out[key]
    return str(raw_out or "")


@_gpu_decorator
def run_starvector_inference(
    image: Image.Image,
    max_length: int = 2048,
    output_mode: str = "pure_vector",
    *,
    active_runtime: Optional[StarVectorRuntime] = None,
) -> dict:
    rt = active_runtime or runtime
    if not rt.model_loaded or rt.model is None:
        return {
            "error": rt.load_error or f"Model {rt.model_id} belum termuat di Hugging Face Space.",
            "status": 503,
        }

    allow_cpu = os.environ.get("ALLOW_CPU_FALLBACK", "0").strip().lower() in ("1", "true", "yes")
    has_cuda = bool(torch is not None and torch.cuda.is_available())
    if not has_cuda and not allow_cpu:
        return {
            "error": "GPU CUDA / ZeroGPU tidak tersedia saat ini untuk menjalankan inferensi StarVector 1B.",
            "status": 503,
        }

    device = "cuda" if has_cuda else "cpu"
    model = rt.model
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
            processor = getattr(getattr(model, "model", None), "processor", None) or rt.processor
            if processor is None:
                return {
                    "error": "Processor gambar StarVector tidak tersedia pada model.",
                    "status": 500,
                }
            pixel_tensor = processor(images=image, return_tensors="pt")["pixel_values"]
            if pixel_tensor.ndim == 3:
                pixel_tensor = pixel_tensor.unsqueeze(0)
            pixel_tensor = pixel_tensor.to(device)
            if has_cuda and hasattr(model, "dtype"):
                pixel_tensor = pixel_tensor.to(dtype=model.dtype)
            with torch.no_grad():
                raw_out = model.generate_im2svg({"image": pixel_tensor}, max_length=max_length)
            raw_svg = _extract_generated_text(raw_out)
        elif rt.processor is not None and hasattr(model, "generate"):
            inputs = rt.processor(images=image, return_tensors="pt")
            inputs = {k: v.to(device) for k, v in inputs.items()}
            with torch.no_grad():
                generated_ids = model.generate(**inputs, max_new_tokens=max_length)
            if hasattr(rt.processor, "batch_decode"):
                raw_svg = rt.processor.batch_decode(generated_ids, skip_special_tokens=True)[0]
            else:
                raw_svg = _extract_generated_text(generated_ids)
        else:
            return {
                "error": "Antarmuka inferensi StarVector (generate_im2svg/generate) tidak ditemukan.",
                "status": 500,
            }
    except Exception as exc:
        return {
            "error": f"Inferensi StarVector 1B gagal dijalankan: {exc}",
            "status": 500,
        }

    pure_vector = output_mode == "pure_vector"
    try:
        validated = validate_and_sanitize_svg(raw_svg, pure_vector=pure_vector)
    except SvgSecurityError as first_exc:
        print(
            f"[starvector-warn] pass-1 failed ({first_exc}) "
            f"raw_len={len(raw_svg)} head={raw_svg[:160]!r} tail={raw_svg[-160:]!r}"
        )
        if hasattr(model, "generate_im2svg"):
            retry_svg = ""
            try:
                processor = getattr(getattr(model, "model", None), "processor", None) or rt.processor
                pixel_tensor = processor(images=image, return_tensors="pt")["pixel_values"]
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
                retry_svg = _extract_generated_text(retry_out)
                validated = validate_and_sanitize_svg(retry_svg, pure_vector=pure_vector)
            except SvgSecurityError as retry_exc:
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
        "model": rt.model_id,
        "device": device,
        "editable": True,
        "vector_only": not validated.has_embedded_raster,
        "warnings": validated.warnings,
        "unsupported_elements": validated.unsupported_elements,
        "primitive_count": validated.primitive_count,
    }


def _check_space_bearer_auth(request: Request) -> Optional[JSONResponse]:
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


def health_payload(active_runtime: Optional[StarVectorRuntime] = None) -> dict:
    rt = active_runtime or runtime
    gpu_available = bool(torch is not None and torch.cuda.is_available())
    cuda_name = None
    if gpu_available and torch is not None:
        try:
            cuda_name = torch.cuda.get_device_name(0)
        except Exception:
            cuda_name = None
    return {
        "ok": True,
        "model": rt.model_id,
        "model_loaded": rt.model_loaded,
        "device": "cuda" if gpu_available else rt.device,
        "gpu_available": gpu_available,
        "cuda_device_name": cuda_name,
        "error": rt.load_error,
    }


class VectorApiMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, active_runtime: Optional[StarVectorRuntime] = None, runner=None):
        super().__init__(app)
        self.active_runtime = active_runtime
        self.runner = runner or run_starvector_inference

    async def dispatch(self, request: Request, call_next):
        path = request.url.path.rstrip("/") or "/"
        if request.method == "GET" and path == "/health":
            return JSONResponse(health_payload(self.active_runtime))

        if request.method == "POST" and path == "/v1/vectorize":
            auth_err = _check_space_bearer_auth(request)
            if auth_err is not None:
                return auth_err
            try:
                body = await request.json()
                req = VectorizeRequest(**body)
            except Exception as exc:
                return JSONResponse({"detail": f"Permintaan tidak valid: {exc}"}, status_code=400)

            try:
                img = decode_and_validate_image(req.image_base64)
            except ValueError as exc:
                return JSONResponse({"detail": str(exc)}, status_code=400)

            res = self.runner(
                img,
                req.max_length,
                req.output_mode,
                active_runtime=self.active_runtime or runtime,
            )
            if "error" in res:
                return JSONResponse({"detail": res["error"]}, status_code=int(res.get("status", 500)))
            return JSONResponse(res)

        return await call_next(request)


def _gradio_vectorize(image: Optional[Image.Image], max_length: int, output_mode: str):
    if image is None:
        return None, "Unggah gambar PNG atau JPG terlebih dahulu."
    res = run_starvector_inference(image.convert("RGB"), int(max_length), output_mode)
    if "error" in res:
        return None, f"Error ({res.get('status', 500)}): {res['error']}"
    info = (
        f"Model: {res['model']} | Device: {res['device']} | "
        f"Vector Primitives: {res.get('primitive_count', 0)}"
    )
    if res.get("warnings"):
        info += "\nPeringatan: " + " ; ".join(res["warnings"])
    return res["svg"], info


if gr_routes is not None:
    _orig_create_app = gr_routes.App.create_app

    def _patched_create_app(*args, **kwargs):
        app = _orig_create_app(*args, **kwargs)
        if not getattr(app, "_vector_api_attached", False):
            app.add_middleware(VectorApiMiddleware)
            app._vector_api_attached = True
        return app

    gr_routes.App.create_app = staticmethod(_patched_create_app)


def build_gradio_demo():
    if gr is None:
        return None
    with gr.Blocks(title="Vectorist AI Vectorizer (StarVector 1B)") as blocks:
        gr.Markdown(
            "# Vectorist AI Vectorizer — StarVector 1B\n"
            f"Model: `{runtime.model_id}` · `model_loaded={runtime.model_loaded}`\n\n"
            "Endpoint REST: `GET /health` & `POST /v1/vectorize`"
        )
        with gr.Row():
            in_img = gr.Image(type="pil", label="Input PNG / JPG (Ikon, Logo, Grafis)")
            out_svg = gr.Code(language="html", label="Hasil Editable SVG")
        with gr.Row():
            max_len = gr.Slider(256, 8192, value=2048, step=256, label="Max Tokens")
            mode = gr.Radio(["pure_vector", "editable_svg"], value="pure_vector", label="Output Mode")
            btn = gr.Button("Vectorize dengan StarVector 1B", variant="primary")
        status_box = gr.Textbox(label="Status Model & Validasi", interactive=False)
        btn.click(_gradio_vectorize, inputs=[in_img, max_len, mode], outputs=[out_svg, status_box])
    return blocks


demo = build_gradio_demo()

if __name__ == "__main__" and demo is not None:
    port = int(os.environ.get("GRADIO_SERVER_PORT", os.environ.get("PORT", "7860")))
    demo.launch(server_name="0.0.0.0", server_port=port, ssr_mode=False)
