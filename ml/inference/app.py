"""Isolated FastAPI Inference Service for Vektoris Studio PyTorch models.

Endpoints:
  - GET  /health
  - GET  /v1/models
  - POST /v1/infer/restore-segment
  - POST /v1/infer/upscale
  - POST /v1/infer/remove-bg
  - POST /v1/infer/restore-face

Supports CUDA GPU acceleration with automatic CPU fallback. When no trained
checkpoint is mounted (`checkpoint_loaded=False` / `upscale_loaded=False` /
`remove_bg_loaded=False` / `restore_face_loaded=False`), inference endpoints
honestly return HTTP 503 rather than fabricating results.
"""

from __future__ import annotations

import base64
import io
import json
import os
import re
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional

import numpy as np  # type: ignore
import torch  # type: ignore
from fastapi import FastAPI, HTTPException  # type: ignore
from PIL import Image  # type: ignore
from pydantic import BaseModel, Field  # type: ignore

from ml.models.architectures import build_model


MAX_BASE64_CHARS = 10_000_000
MAX_INFER_DIM = 1024
MAX_UPSCALER_DOWNLOAD_BYTES = 120 * 1024 * 1024
MAX_FACE_DOWNLOAD_BYTES = 450 * 1024 * 1024
DEFAULT_UPSCALER_FILENAME = "RealESRGAN_x4plus_anime_6B.pth"
DEFAULT_UPSCALER_URLS = (
    "https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.2.4/RealESRGAN_x4plus_anime_6B.pth",
)
DEFAULT_BG_MODEL_ID = "ZhengPeng7/BiRefNet"
DEFAULT_FACE_MODEL_URLS = {
    "gfpgan": (
        "GFPGANv1.4.pth",
        "https://github.com/TencentARC/GFPGAN/releases/download/v1.3.0/GFPGANv1.4.pth",
    ),
    "codeformer": (
        "codeformer.pth",
        "https://github.com/sczhou/CodeFormer/releases/download/v0.1.0/codeformer.pth",
    ),
}
DATA_URL_PREFIX_RE = re.compile(r"^data:image/(png|jpeg|jpg|webp);base64,", re.IGNORECASE)

PRIMITIVE_LABELS = (
    "circle",
    "ellipse",
    "rounded_rect",
    "isosceles_triangle",
    "star",
    "freeform",
)


class InferenceRequest(BaseModel):
    image_base64: str = Field(..., min_length=16, max_length=MAX_BASE64_CHARS)
    return_maps: bool = False


class InferenceResponse(BaseModel):
    model_version: str
    arch: str
    device: str
    width: int
    height: int
    foreground_ratio: float
    edge_density: float
    corner_count_estimate: int
    primitive_hint: str
    recommended_restoration: str
    mask_png_base64: Optional[str] = None
    edge_png_base64: Optional[str] = None
    corner_png_base64: Optional[str] = None


class UpscaleRequest(BaseModel):
    image_base64: str = Field(..., min_length=16, max_length=MAX_BASE64_CHARS)
    scale: int = Field(default=2, ge=2, le=4)


class UpscaleResponse(BaseModel):
    model_version: str
    engine: str
    device: str
    width: int
    height: int
    scale: int
    image_base64: str


class RemoveBgRequest(BaseModel):
    image_base64: str = Field(..., min_length=16, max_length=MAX_BASE64_CHARS)
    return_mask: bool = False


class RemoveBgResponse(BaseModel):
    model_version: str
    engine: str
    device: str
    width: int
    height: int
    image_base64: str
    mask_base64: Optional[str] = None


class RestoreFaceRequest(BaseModel):
    image_base64: str = Field(..., min_length=16, max_length=MAX_BASE64_CHARS)
    fidelity: float = Field(default=0.7, ge=0.0, le=1.0)
    upscale: int = Field(default=1, ge=1, le=2)


class RestoreFaceResponse(BaseModel):
    model_version: str
    engine: str
    device: str
    width: int
    height: int
    fidelity: float
    upscale: int
    image_base64: str


class ModelRuntime:
    def __init__(self) -> None:
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self.model: Optional[torch.nn.Module] = None
        self.version: str = "untrained"
        self.arch: str = "none"
        self.checkpoint_path: Optional[str] = None
        self.checkpoint_loaded: bool = False
        self.upscaler_model: Optional[object] = None
        self.upscaler_version: str = "untrained"
        self.upscale_loaded: bool = False
        self.bg_remover_model: Optional[object] = None
        self.bg_remover_model_id: str = "none"
        self.remove_bg_loaded: bool = False
        self.face_restorer_model: Optional[object] = None
        self.face_restorer_version: str = "untrained"
        self.restore_face_loaded: bool = False
        self._load_configured_checkpoint()
        self._load_configured_upscaler()
        self._load_configured_bg_remover()
        self._load_configured_face_restorer()

    def _resolve_checkpoint_path(self) -> Optional[Path]:
        env_path = os.environ.get("VEKTORIS_CHECKPOINT_PATH", "").strip()
        if env_path:
            p = Path(env_path)
            return p if p.exists() else None
        latest_json = Path("ml/checkpoints/latest.json")
        if latest_json.exists():
            try:
                data = json.loads(latest_json.read_text(encoding="utf-8"))
                ckpt_p = Path(str(data.get("checkpoint_path", "")))
                return ckpt_p if ckpt_p.exists() else None
            except Exception:
                return None
        return None

    def _load_configured_checkpoint(self) -> None:
        ckpt_path = self._resolve_checkpoint_path()
        if ckpt_path is None:
            return
        ckpt = torch.load(ckpt_path, map_location=self.device, weights_only=False)
        arch = str(ckpt.get("arch", "unet"))
        base_channels = int(ckpt.get("base_channels", 32))
        in_channels = int(ckpt.get("in_channels", 4))

        model = build_model(
            arch=arch, in_channels=in_channels, base_channels=base_channels
        ).to(self.device)
        model.load_state_dict(ckpt["model_state_dict"])
        model.eval()

        self.model = model
        self.arch = arch
        self.version = str(ckpt.get("version", "0.1.0"))
        self.checkpoint_path = str(ckpt_path)
        self.checkpoint_loaded = True

    def _download_default_upscaler(self, dest_path: Path) -> Optional[Path]:
        dest_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = dest_path.with_suffix(".pth.part")
        for url in DEFAULT_UPSCALER_URLS:
            if not url.startswith("https://"):
                continue
            try:
                req = urllib.request.Request(
                    url, headers={"User-Agent": "naysoft-vector-ml/1.0"}
                )
                downloaded = 0
                with urllib.request.urlopen(req, timeout=60) as resp, tmp_path.open("wb") as fh:
                    while True:
                        chunk = resp.read(1024 * 1024)
                        if not chunk:
                            break
                        downloaded += len(chunk)
                        if downloaded > MAX_UPSCALER_DOWNLOAD_BYTES:
                            raise ValueError("Ukuran checkpoint melebihi batas aman.")
                        fh.write(chunk)
                if downloaded > 1_000_000:
                    tmp_path.replace(dest_path)
                    return dest_path
            except Exception as exc:
                print(f"[upscaler] Gagal mengunduh dari {url}: {exc}")
                if tmp_path.exists():
                    try:
                        tmp_path.unlink()
                    except OSError:
                        pass
        return None

    def _load_configured_upscaler(self) -> None:
        # Supports custom checkpoints via VEKTORIS_UPSCALER_CHECKPOINT_PATH, or
        # auto-downloads official RealESRGAN_x4plus_anime_6B.pth when enabled.
        upscaler_env = os.environ.get("VEKTORIS_UPSCALER_CHECKPOINT_PATH", "").strip()
        ckpt_path: Optional[Path] = None
        if upscaler_env:
            candidate = Path(upscaler_env)
            if candidate.exists():
                ckpt_path = candidate
        else:
            default_path = Path("ml/checkpoints/upscalers") / DEFAULT_UPSCALER_FILENAME
            if default_path.exists():
                ckpt_path = default_path
            elif os.environ.get("VEKTORIS_AUTO_DOWNLOAD_UPSCALER", "").strip() in (
                "1",
                "true",
                "yes",
            ):
                ckpt_path = self._download_default_upscaler(default_path)

        if ckpt_path is None or not ckpt_path.exists():
            return
        try:
            import spandrel  # type: ignore

            descriptor = spandrel.ModelLoader(device="cpu").load_from_file(str(ckpt_path))
            descriptor.model.eval()
            self.upscaler_model = descriptor
            self.upscaler_version = ckpt_path.stem
            self.upscale_loaded = True
            print(f"[upscaler] Loaded {self.upscaler_version} (scale={descriptor.scale}x)")
        except Exception as exc:
            print(f"[upscaler] Gagal memuat model upscale ({ckpt_path}): {exc}")
            self.upscaler_model = None
            self.upscale_loaded = False

    def _download_https_file(
        self, url: str, dest_path: Path, max_bytes: int
    ) -> Optional[Path]:
        if not url.startswith("https://"):
            return None
        dest_path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path = dest_path.with_suffix(dest_path.suffix + ".part")
        try:
            req = urllib.request.Request(
                url, headers={"User-Agent": "naysoft-vector-ml/1.0"}
            )
            downloaded = 0
            with urllib.request.urlopen(req, timeout=120) as resp, tmp_path.open("wb") as fh:
                while True:
                    chunk = resp.read(1024 * 1024)
                    if not chunk:
                        break
                    downloaded += len(chunk)
                    if downloaded > max_bytes:
                        raise ValueError("Ukuran checkpoint melebihi batas aman.")
                    fh.write(chunk)
            if downloaded > 1_000_000:
                tmp_path.replace(dest_path)
                return dest_path
        except Exception as exc:
            print(f"[download] Gagal mengunduh dari {url}: {exc}")
            if tmp_path.exists():
                try:
                    tmp_path.unlink()
                except OSError:
                    pass
        return None

    def _load_configured_bg_remover(self) -> None:
        auto_bg = os.environ.get("VEKTORIS_AUTO_DOWNLOAD_BG", "").strip().lower() in (
            "1",
            "true",
            "yes",
        )
        model_id = os.environ.get("VEKTORIS_BG_MODEL_ID", "").strip() or DEFAULT_BG_MODEL_ID
        if not auto_bg and not os.environ.get("VEKTORIS_BG_MODEL_ID", "").strip():
            return
        try:
            from transformers import AutoModelForImageSegmentation  # type: ignore

            hf_token = os.environ.get("HF_TOKEN", "").strip() or None
            kwargs: Dict[str, object] = {"trust_remote_code": True}
            if hf_token:
                kwargs["token"] = hf_token
            model = AutoModelForImageSegmentation.from_pretrained(model_id, **kwargs)
            model.eval()
            self.bg_remover_model = model
            self.bg_remover_model_id = model_id
            self.remove_bg_loaded = True
            print(f"[remove-bg] Loaded {model_id}")
        except Exception as exc:
            print(f"[remove-bg] Gagal memuat model ({model_id}): {exc}")
            self.bg_remover_model = None
            self.bg_remover_model_id = "none"
            self.remove_bg_loaded = False

    def _load_configured_face_restorer(self) -> None:
        custom_path = os.environ.get("VEKTORIS_FACE_CHECKPOINT_PATH", "").strip()
        choice = (
            os.environ.get("VEKTORIS_FACE_MODEL_CHOICE", "gfpgan").strip().lower()
        )
        if choice not in DEFAULT_FACE_MODEL_URLS:
            choice = "gfpgan"
        default_filename, default_url = DEFAULT_FACE_MODEL_URLS[choice]

        ckpt_path: Optional[Path] = None
        if custom_path:
            candidate = Path(custom_path)
            if candidate.exists():
                ckpt_path = candidate
        else:
            default_path = Path("ml/checkpoints/face") / default_filename
            if default_path.exists():
                ckpt_path = default_path
            elif os.environ.get("VEKTORIS_AUTO_DOWNLOAD_FACE", "").strip().lower() in (
                "1",
                "true",
                "yes",
            ):
                ckpt_path = self._download_https_file(
                    default_url, default_path, MAX_FACE_DOWNLOAD_BYTES
                )

        if ckpt_path is None or not ckpt_path.exists():
            return
        try:
            import spandrel  # type: ignore

            descriptor = spandrel.ModelLoader(device="cpu").load_from_file(str(ckpt_path))
            descriptor.model.eval()
            self.face_restorer_model = descriptor
            self.face_restorer_version = ckpt_path.stem
            self.restore_face_loaded = True
            print(f"[restore-face] Loaded {self.face_restorer_version}")
        except Exception as exc:
            print(f"[restore-face] Gagal memuat model wajah ({ckpt_path}): {exc}")
            self.face_restorer_model = None
            self.face_restorer_version = "untrained"
            self.restore_face_loaded = False


runtime = ModelRuntime()
app = FastAPI(title="Vektoris Studio PyTorch Inference API", version="0.1.0")


def _encode_gray_png(arr_0_1: np.ndarray) -> str:
    img = Image.fromarray(
        np.clip(arr_0_1 * 255.0, 0, 255).astype(np.uint8), mode="L"
    )
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def _decode_rgba_image(b64_payload: str) -> Image.Image:
    clean = DATA_URL_PREFIX_RE.sub("", b64_payload.strip())
    try:
        raw = base64.b64decode(clean, validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Payload gambar base64 tidak valid.") from exc

    try:
        img = Image.open(io.BytesIO(raw)).convert("RGBA")
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Berkas gambar tidak dapat didekode.") from exc

    w, h = img.size
    if w > MAX_INFER_DIM or h > MAX_INFER_DIM:
        scale = min(MAX_INFER_DIM / w, MAX_INFER_DIM / h)
        img = img.resize(
            (max(8, int(round(w * scale))), max(8, int(round(h * scale)))),
            resample=Image.Resampling.BILINEAR,
        )
    return img


@app.get("/health")
def health() -> Dict[str, object]:
    return {
        "ok": True,
        "checkpoint_loaded": runtime.checkpoint_loaded,
        "upscale_loaded": runtime.upscale_loaded,
        "remove_bg_loaded": runtime.remove_bg_loaded,
        "remove_bg_model": runtime.bg_remover_model_id if runtime.remove_bg_loaded else None,
        "restore_face_loaded": runtime.restore_face_loaded,
        "restore_face_model": (
            runtime.face_restorer_version if runtime.restore_face_loaded else None
        ),
        "version": runtime.version,
        "arch": runtime.arch,
        "device": str(runtime.device),
    }


@app.get("/v1/models")
def list_models() -> Dict[str, object]:
    ckpt_root = Path("ml/checkpoints")
    versions: List[Dict[str, object]] = []
    if ckpt_root.exists():
        for entry in sorted(ckpt_root.iterdir()):
            if entry.is_dir() and (entry / "model.pt").exists():
                metrics_file = entry / "metrics.json"
                best_miou = None
                if metrics_file.exists():
                    try:
                        best_miou = json.loads(metrics_file.read_text(encoding="utf-8")).get("best_val_miou")
                    except Exception:
                        best_miou = None
                versions.append(
                    {
                        "version": entry.name,
                        "checkpoint": str(entry / "model.pt"),
                        "best_val_miou": best_miou,
                    }
                )
    return {
        "active_version": runtime.version if runtime.checkpoint_loaded else None,
        "active_arch": runtime.arch if runtime.checkpoint_loaded else None,
        "device": str(runtime.device),
        "available_checkpoints": versions,
    }


@app.post("/v1/infer/restore-segment", response_model=InferenceResponse)
@torch.no_grad()
def infer_restore_segment(req: InferenceRequest) -> InferenceResponse:
    if not runtime.checkpoint_loaded or runtime.model is None:
        raise HTTPException(
            status_code=503,
            detail=(
                "Belum ada checkpoint model PyTorch terlatih yang dimuat. "
                "Jalankan ml.datasets.generate_dataset dan ml.training.train terlebih dahulu, "
                "atau gunakan engine Geometri Komputasi lokal."
            ),
        )

    img = _decode_rgba_image(req.image_base64)
    w, h = img.size
    arr = np.asarray(img, dtype=np.float32) / 255.0
    tensor = torch.from_numpy(arr.transpose(2, 0, 1)).unsqueeze(0).to(runtime.device)

    out = runtime.model(tensor)
    seg_prob = torch.sigmoid(out["seg"])[0, 0].cpu().numpy()
    edge_prob = torch.sigmoid(out["edge"])[0, 0].cpu().numpy()
    corner_prob = torch.sigmoid(out["corner"])[0, 0].cpu().numpy()
    prim_idx = int(torch.argmax(out["primitive"][0]).item()) % len(PRIMITIVE_LABELS)

    fg_ratio = float(np.mean(seg_prob > 0.5))
    edge_density = float(np.mean(edge_prob > 0.45))
    corner_est = int(np.sum(corner_prob > 0.55) // 4)
    restoration = "strong" if edge_density > 0.14 else "light" if edge_density > 0.06 else "off"

    return InferenceResponse(
        model_version=runtime.version,
        arch=runtime.arch,
        device=str(runtime.device),
        width=w,
        height=h,
        foreground_ratio=round(fg_ratio, 4),
        edge_density=round(edge_density, 4),
        corner_count_estimate=corner_est,
        primitive_hint=PRIMITIVE_LABELS[prim_idx],
        recommended_restoration=restoration,
        mask_png_base64=_encode_gray_png(seg_prob) if req.return_maps else None,
        edge_png_base64=_encode_gray_png(edge_prob) if req.return_maps else None,
        corner_png_base64=_encode_gray_png(corner_prob) if req.return_maps else None,
    )


def _run_sr_tiled(
    model: torch.nn.Module,
    rgb_tensor: torch.Tensor,
    model_scale: int,
    device: torch.device,
    tile_size: int = 384,
    tile_pad: int = 16,
) -> torch.Tensor:
    """Runs super-resolution in overlapping tiles to prevent GPU OOM."""
    _, _, h, w = rgb_tensor.shape
    if h <= tile_size and w <= tile_size:
        return model(rgb_tensor.to(device)).clamp(0.0, 1.0).cpu()

    out = torch.zeros((1, 3, h * model_scale, w * model_scale), dtype=torch.float32)
    tiles_y = (h + tile_size - 1) // tile_size
    tiles_x = (w + tile_size - 1) // tile_size

    for ty in range(tiles_y):
        for tx in range(tiles_x):
            y0 = ty * tile_size
            x0 = tx * tile_size
            y1 = min(y0 + tile_size, h)
            x1 = min(x0 + tile_size, w)

            py0 = max(0, y0 - tile_pad)
            px0 = max(0, x0 - tile_pad)
            py1 = min(h, y1 + tile_pad)
            px1 = min(w, x1 + tile_pad)

            patch = rgb_tensor[:, :, py0:py1, px0:px1].to(device)
            sr_patch = model(patch).clamp(0.0, 1.0).cpu()

            sy0 = (y0 - py0) * model_scale
            sx0 = (x0 - px0) * model_scale
            sy1 = sy0 + (y1 - y0) * model_scale
            sx1 = sx0 + (x1 - x0) * model_scale

            out[
                :,
                :,
                y0 * model_scale : y1 * model_scale,
                x0 * model_scale : x1 * model_scale,
            ] = sr_patch[:, :, sy0:sy1, sx0:sx1]

    return out


@app.post("/v1/infer/upscale", response_model=UpscaleResponse)
@torch.no_grad()
def infer_upscale(req: UpscaleRequest) -> UpscaleResponse:
    if req.scale not in (2, 4):
        raise HTTPException(status_code=400, detail="Skala upscale hanya mendukung 2 atau 4.")

    if not runtime.upscale_loaded or runtime.upscaler_model is None:
        raise HTTPException(
            status_code=503,
            detail=(
                "Model upscale Real-ESRGAN belum termuat di server Hugging Face. "
                "Aktifkan VEKTORIS_AUTO_DOWNLOAD_UPSCALER=1 atau atur "
                "VEKTORIS_UPSCALER_CHECKPOINT_PATH."
            ),
        )

    img = _decode_rgba_image(req.image_base64)
    rgba = np.asarray(img, dtype=np.float32) / 255.0
    rgb = rgba[:, :, :3]
    alpha = rgba[:, :, 3]

    # Composite transparent background onto white before SR to prevent black edge fringes.
    alpha_3 = alpha[:, :, None]
    rgb_clean = rgb * alpha_3 + (1.0 - alpha_3)
    tensor = torch.from_numpy(rgb_clean.transpose(2, 0, 1)).unsqueeze(0)

    descriptor = runtime.upscaler_model
    model_scale = int(getattr(descriptor, "scale", 4))
    target_device = runtime.device
    descriptor.model.to(target_device)  # type: ignore[attr-defined]
    sr_tensor = _run_sr_tiled(descriptor.model, tensor, model_scale, target_device)[0]  # type: ignore[attr-defined]
    sr_rgb = (sr_tensor.numpy().transpose(1, 2, 0) * 255.0).round().astype(np.uint8)
    out_img = Image.fromarray(sr_rgb, mode="RGB")

    target_w = img.size[0] * req.scale
    target_h = img.size[1] * req.scale
    if out_img.size != (target_w, target_h):
        out_img = out_img.resize((target_w, target_h), resample=Image.Resampling.LANCZOS)

    alpha_img = Image.fromarray(
        np.clip(alpha * 255.0, 0, 255).astype(np.uint8), mode="L"
    ).resize((target_w, target_h), resample=Image.Resampling.BICUBIC)
    out_rgba = out_img.convert("RGBA")
    out_rgba.putalpha(alpha_img)

    buf = io.BytesIO()
    out_rgba.save(buf, format="PNG")
    return UpscaleResponse(
        model_version=runtime.upscaler_version,
        engine="real-esrgan-anime-6b",
        device=str(target_device),
        width=target_w,
        height=target_h,
        scale=req.scale,
        image_base64=base64.b64encode(buf.getvalue()).decode("ascii"),
    )


def _prepare_tensor_for_model(
    model: object, target_device: torch.device, tensor: torch.Tensor
) -> torch.Tensor:
    """Aligns input tensor dtype/device with model weights (e.g. fp16 BiRefNet on ZeroGPU)."""
    model_dtype = torch.float32
    params_fn = getattr(model, "parameters", None)
    if callable(params_fn):
        try:
            first_param = next(iter(params_fn()))
            model_dtype = first_param.dtype
        except StopIteration:
            model_dtype = torch.float32
    if target_device.type == "cpu" and model_dtype == torch.float16:
        model.to(device=target_device, dtype=torch.float32)  # type: ignore[attr-defined]
        return tensor.to(device=target_device, dtype=torch.float32)
    return tensor.to(device=target_device, dtype=model_dtype)


@app.post("/v1/infer/remove-bg", response_model=RemoveBgResponse)
@torch.no_grad()
def infer_remove_bg(req: RemoveBgRequest) -> RemoveBgResponse:
    if not runtime.remove_bg_loaded or runtime.bg_remover_model is None:
        raise HTTPException(
            status_code=503,
            detail=(
                "Model hapus background (BiRefNet / RMBG) belum termuat di server Hugging Face. "
                "Aktifkan VEKTORIS_AUTO_DOWNLOAD_BG=1 (atau atur VEKTORIS_BG_MODEL_ID) lalu Restart Space."
            ),
        )

    img = _decode_rgba_image(req.image_base64)
    orig_w, orig_h = img.size
    rgb_img = img.convert("RGB")
    target_device = runtime.device

    infer_size = 1024
    resized = rgb_img.resize((infer_size, infer_size), resample=Image.Resampling.BILINEAR)
    arr = np.asarray(resized, dtype=np.float32) / 255.0
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
    norm = (arr - mean) / std
    inp_tensor = torch.from_numpy(norm.transpose(2, 0, 1)).unsqueeze(0)

    model = runtime.bg_remover_model
    model.to(target_device)  # type: ignore[attr-defined]
    inp_tensor = _prepare_tensor_for_model(model, target_device, inp_tensor)
    preds = model(inp_tensor)  # type: ignore[operator]
    if isinstance(preds, (list, tuple)):
        pred = preds[-1]
    elif hasattr(preds, "logits"):
        pred = preds.logits
    else:
        pred = preds

    prob = torch.sigmoid(pred.float())[0, 0].cpu().numpy()
    prob = np.clip(prob, 0.0, 1.0)
    mask_pil = Image.fromarray((prob * 255.0).round().astype(np.uint8), mode="L").resize(
        (orig_w, orig_h), resample=Image.Resampling.BILINEAR
    )

    out_rgba = rgb_img.convert("RGBA")
    out_rgba.putalpha(mask_pil)

    buf = io.BytesIO()
    out_rgba.save(buf, format="PNG")
    mask_b64: Optional[str] = None
    if req.return_mask:
        mbuf = io.BytesIO()
        mask_pil.save(mbuf, format="PNG")
        mask_b64 = base64.b64encode(mbuf.getvalue()).decode("ascii")

    return RemoveBgResponse(
        model_version=runtime.bg_remover_model_id,
        engine="birefnet" if "birefnet" in runtime.bg_remover_model_id.lower() else "rmbg",
        device=str(target_device),
        width=orig_w,
        height=orig_h,
        image_base64=base64.b64encode(buf.getvalue()).decode("ascii"),
        mask_base64=mask_b64,
    )


@app.post("/v1/infer/restore-face", response_model=RestoreFaceResponse)
@torch.no_grad()
def infer_restore_face(req: RestoreFaceRequest) -> RestoreFaceResponse:
    if not runtime.restore_face_loaded or runtime.face_restorer_model is None:
        raise HTTPException(
            status_code=503,
            detail=(
                "Model restorasi foto & wajah (GFPGAN / CodeFormer) belum termuat di server Hugging Face. "
                "Aktifkan VEKTORIS_AUTO_DOWNLOAD_FACE=1 atau atur VEKTORIS_FACE_CHECKPOINT_PATH lalu Restart Space."
            ),
        )

    img = _decode_rgba_image(req.image_base64)
    orig_w, orig_h = img.size
    rgb_img = img.convert("RGB")
    alpha_ch = img.split()[3]
    target_device = runtime.device
    fidelity = float(max(0.0, min(1.0, req.fidelity)))
    upscale = 2 if req.upscale == 2 else 1

    # Letterbox to 512x512 square so portrait aspect ratios are never distorted
    side = max(orig_w, orig_h)
    pad_left = (side - orig_w) // 2
    pad_top = (side - orig_h) // 2
    square = Image.new("RGB", (side, side), (128, 128, 128))
    square.paste(rgb_img, (pad_left, pad_top))
    inp_512 = square.resize((512, 512), resample=Image.Resampling.LANCZOS)

    arr = np.asarray(inp_512, dtype=np.float32) / 255.0
    tensor = torch.from_numpy(arr.transpose(2, 0, 1)).unsqueeze(0)

    descriptor = runtime.face_restorer_model
    descriptor.model.to(target_device)  # type: ignore[attr-defined]
    model_fn = descriptor.model  # type: ignore[attr-defined]
    tensor = _prepare_tensor_for_model(model_fn, target_device, tensor)
    try:
        raw_out = model_fn(tensor, w=fidelity)
    except TypeError:
        raw_out = model_fn(tensor)

    if isinstance(raw_out, (list, tuple)):
        out_tensor = raw_out[0]
    else:
        out_tensor = raw_out

    restored_np = out_tensor.float().clamp(0.0, 1.0)[0].cpu().numpy().transpose(1, 2, 0)
    # Smoothly blend with input according to fidelity so users keep identity control
    blended_np = restored_np * (1.0 - fidelity * 0.45) + arr * (fidelity * 0.45)
    blended_u8 = np.clip(blended_np * 255.0, 0, 255).round().astype(np.uint8)
    restored_square = Image.fromarray(blended_u8, mode="RGB").resize(
        (side * upscale, side * upscale), resample=Image.Resampling.LANCZOS
    )
    target_w = orig_w * upscale
    target_h = orig_h * upscale
    crop_box = (
        pad_left * upscale,
        pad_top * upscale,
        pad_left * upscale + target_w,
        pad_top * upscale + target_h,
    )
    out_rgb = restored_square.crop(crop_box)
    out_rgba = out_rgb.convert("RGBA")
    if upscale > 1:
        out_rgba.putalpha(alpha_ch.resize((target_w, target_h), resample=Image.Resampling.BICUBIC))
    else:
        out_rgba.putalpha(alpha_ch)

    buf = io.BytesIO()
    out_rgba.save(buf, format="PNG")
    ver_lower = runtime.face_restorer_version.lower()
    engine = "codeformer" if "codeformer" in ver_lower else "gfpgan"

    return RestoreFaceResponse(
        model_version=runtime.face_restorer_version,
        engine=engine,
        device=str(target_device),
        width=target_w,
        height=target_h,
        fidelity=round(fidelity, 2),
        upscale=upscale,
        image_base64=base64.b64encode(buf.getvalue()).decode("ascii"),
    )
