"""Isolated FastAPI Inference Service for Vektoris Studio PyTorch models.

Endpoints:
  - GET  /health
  - GET  /v1/models
  - POST /v1/infer/restore-segment

Supports CUDA GPU acceleration with automatic CPU fallback. When no trained
checkpoint is mounted (`checkpoint_loaded=False`), `/v1/infer/restore-segment`
honestly returns HTTP 503 rather than fabricating predictions from random weights.
"""

from __future__ import annotations

import base64
import io
import json
import os
import re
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


class ModelRuntime:
    def __init__(self) -> None:
        self.device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
        self.model: Optional[torch.nn.Module] = None
        self.version: str = "untrained"
        self.arch: str = "none"
        self.checkpoint_path: Optional[str] = None
        self.checkpoint_loaded: bool = False
        self._load_configured_checkpoint()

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
    )
