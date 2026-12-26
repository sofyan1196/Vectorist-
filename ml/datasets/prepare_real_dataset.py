"""Prepare a real-world raster dataset (and optionally merge with synthetic_v1)
for training VectorUNet / DeepLabV3+ v0.2.0 in Google Colab or GPU servers.

Features:
  - Accepts real logos, mascots, t-shirt prints, typography, and sketches (.png/.jpg/.webp)
  - Builds foreground mask (alpha-aware or border-color distance fallback)
  - Builds multi-color boundary edge map (captures internal color transitions, not only outer silhouette)
  - Builds structure-tensor (Harris) corner heatmap for sharp corners
  - Synthesizes realistic degradations (JPEG/WhatsApp compression, blur+noise, low-res aliasing)
  - Outputs manifest.json compatible with ml.training.train and ml.evaluation.evaluate
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import random
import shutil
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np  # type: ignore
from PIL import Image, ImageFilter  # type: ignore

IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp"}


def _estimate_bg_rgb(arr_rgba: np.ndarray) -> np.ndarray:
    """Estimates dominant border RGB color using median of the 4 outer edges."""
    top = arr_rgba[0, :, :3]
    bottom = arr_rgba[-1, :, :3]
    left = arr_rgba[:, 0, :3]
    right = arr_rgba[:, -1, :3]
    border = np.concatenate([top, bottom, left, right], axis=0)
    return np.median(border, axis=0)


def _extract_mask_and_edges(arr_rgba: np.ndarray) -> Tuple[np.ndarray, np.ndarray]:
    """Extracts foreground mask and internal multi-color boundary edge map."""
    alpha = arr_rgba[:, :, 3]
    rgb = arr_rgba[:, :, :3].astype(np.float32)

    if np.mean(alpha < 240) > 0.03:
        mask = (alpha >= 128).astype(np.uint8) * 255
    else:
        bg = _estimate_bg_rgb(arr_rgba).astype(np.float32)
        dist = np.linalg.norm(rgb - bg[None, None, :], axis=2)
        mask = (dist > 28.0).astype(np.uint8) * 255

    # Internal color boundary edge map (detects edges between adjacent colors too!)
    dx = np.linalg.norm(rgb[:, 1:, :] - rgb[:, :-1, :], axis=2)
    dy = np.linalg.norm(rgb[1:, :, :] - rgb[:-1, :, :], axis=2)
    edge = np.zeros(mask.shape, dtype=np.float32)
    edge[:, :-1] = np.maximum(edge[:, :-1], dx)
    edge[1:, :] = np.maximum(edge[1:, :], dy)
    edge_bin = (edge > 28.0).astype(np.uint8) * 255

    # Also union outer silhouette mask transitions
    padded = np.pad(mask > 0, 1, mode="constant")
    sil = (
        (padded[1:-1, 1:-1] != padded[:-2, 1:-1])
        | (padded[1:-1, 1:-1] != padded[2:, 1:-1])
        | (padded[1:-1, 1:-1] != padded[1:-1, :-2])
        | (padded[1:-1, 1:-1] != padded[1:-1, 2:])
    )
    edge_out = np.maximum(edge_bin, sil.astype(np.uint8) * 255)
    return mask, edge_out


def _extract_corner_heatmap(arr_rgba: np.ndarray, sigma: float = 2.0) -> np.ndarray:
    """Computes lightweight Harris structure-tensor corner response normalized to [0, 255]."""
    rgb = arr_rgba[:, :, :3].astype(np.float32)
    gray = 0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]

    gx = np.zeros_like(gray)
    gy = np.zeros_like(gray)
    gx[:, 1:-1] = (gray[:, 2:] - gray[:, :-2]) * 0.5
    gy[1:-1, :] = (gray[2:, :] - gray[:-2, :]) * 0.5

    ixx = gx * gx
    iyy = gy * gy
    ixy = gx * gy

    # Box-blur structure tensor entries via PIL for fast pure-NumPy+PIL execution
    def _smooth(m: np.ndarray) -> np.ndarray:
        scale = float(max(1.0, np.max(np.abs(m))))
        img = Image.fromarray(
            np.clip((m / scale + 1.0) * 127.5, 0, 255).astype(np.uint8), mode="L"
        )
        sm = np.asarray(img.filter(ImageFilter.GaussianBlur(radius=sigma)), dtype=np.float32)
        return (sm / 127.5 - 1.0) * scale

    sxx = _smooth(ixx)
    syy = _smooth(iyy)
    sxy = _smooth(ixy)

    det = sxx * syy - sxy * sxy
    trace = sxx + syy
    r = det - 0.04 * (trace * trace)
    r = np.maximum(r, 0.0)
    r_max = float(np.percentile(r, 99.7)) if np.any(r > 0) else 0.0
    if r_max < 1e-4:
        return np.zeros(gray.shape, dtype=np.uint8)
    norm = np.clip(r / r_max, 0.0, 1.0)
    # Suppress weak edge ripples so only real corner peaks light up
    norm[norm < 0.25] = 0.0
    return (norm * 255.0).astype(np.uint8)


def _degrade_image(clean_img: Image.Image, mode: str, rng: random.Random, seed: int) -> Image.Image:
    w, h = clean_img.size
    if mode == "whatsapp_jpeg":
        buf = io.BytesIO()
        clean_img.convert("RGB").save(buf, format="JPEG", quality=rng.randint(22, 52))
        buf.seek(0)
        deg = Image.open(buf).convert("RGBA")
        deg.putalpha(clean_img.split()[3])
        return deg
    if mode == "lowres_resize":
        factor = rng.choice([2, 3])
        small = clean_img.resize((max(16, w // factor), max(16, h // factor)), Image.Resampling.BILINEAR)
        return small.resize((w, h), Image.Resampling.NEAREST)
    blurred = clean_img.filter(ImageFilter.GaussianBlur(radius=rng.uniform(0.7, 1.4)))
    arr = np.array(blurred, dtype=np.int16)
    noise = np.random.default_rng(seed).integers(-14, 15, size=arr.shape)
    arr[:, :, :3] = np.clip(arr[:, :, :3] + noise[:, :, :3], 0, 255)
    return Image.fromarray(arr.astype(np.uint8), mode="RGBA")


def build_real_and_mixed_dataset(
    real_dir: Path,
    output_dir: Path,
    synthetic_dir: Path | None = None,
    image_size: int = 256,
    copies_per_image: int = 3,
    seed: int = 42,
) -> Dict[str, object]:
    rng = random.Random(seed)
    for sub in ("clean", "degraded", "mask", "edge", "corner"):
        (output_dir / sub).mkdir(parents=True, exist_ok=True)

    samples: List[Dict[str, object]] = []

    # 1. Optionally copy synthetic base samples first
    if synthetic_dir is not None and (synthetic_dir / "manifest.json").exists():
        syn_manifest = json.loads((synthetic_dir / "manifest.json").read_text(encoding="utf-8"))
        for item in syn_manifest.get("samples", []):
            new_item = dict(item)
            for key in ("clean_relpath", "degraded_relpath", "mask_relpath", "edge_relpath", "corner_relpath"):
                rel = item.get(key)
                if not rel:
                    continue
                src = synthetic_dir / str(rel)
                dst = output_dir / str(rel)
                if src.exists():
                    dst.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copy2(src, dst)
            samples.append(new_item)

    # 2. Process real images into paired degraded/mask/edge/corner samples
    real_files = sorted(
        p for p in real_dir.rglob("*") if p.is_file() and p.suffix.lower() in IMAGE_EXTS
    )
    if not real_files:
        raise FileNotFoundError(f"Tidak ada gambar (.png/.jpg/.webp) di folder {real_dir}")

    # Assign splits per SOURCE IMAGE so degraded copies never leak across train/val/test!
    file_indices = list(range(len(real_files)))
    rng.shuffle(file_indices)
    n_files = len(file_indices)
    n_train = max(1, int(round(n_files * 0.70)))
    n_val = max(0, int(round(n_files * 0.15)))
    split_by_file: Dict[int, str] = {}
    for rank, fi in enumerate(file_indices):
        if rank < n_train:
            split_by_file[fi] = "train"
        elif rank < n_train + n_val:
            split_by_file[fi] = "val"
        else:
            split_by_file[fi] = "test"

    modes = ("whatsapp_jpeg", "lowres_resize", "blur_noise")
    for fi, img_path in enumerate(real_files):
        raw = Image.open(img_path).convert("RGBA")
        # Fit with transparent/border padding onto square image_size x image_size without distortion
        w, h = raw.size
        scale = image_size / max(w, h)
        nw = max(8, int(round(w * scale)))
        nh = max(8, int(round(h * scale)))
        resized = raw.resize((nw, nh), Image.Resampling.LANCZOS)
        raw_arr = np.asarray(raw)
        bg = _estimate_bg_rgb(raw_arr)
        pad_color = (0, 0, 0, 0) if np.mean(raw_arr[:, :, 3] < 240) > 0.03 else (int(bg[0]), int(bg[1]), int(bg[2]), 255)
        canvas = Image.new("RGBA", (image_size, image_size), pad_color)
        canvas.paste(resized, ((image_size - nw) // 2, (image_size - nh) // 2))

        clean_arr = np.asarray(canvas, dtype=np.uint8)
        mask_arr, edge_arr = _extract_mask_and_edges(clean_arr)
        corner_arr = _extract_corner_heatmap(clean_arr)
        split = split_by_file[fi]

        for copy_idx in range(max(1, copies_per_image)):
            mode = modes[(fi + copy_idx) % len(modes)]
            sid = f"real_{fi:04d}_{copy_idx}"
            deg_img = _degrade_image(canvas, mode, rng, seed + fi * 31 + copy_idx)

            clean_rel = f"clean/{sid}.png"
            deg_rel = f"degraded/{sid}.png"
            mask_rel = f"mask/{sid}.png"
            edge_rel = f"edge/{sid}.png"
            corner_rel = f"corner/{sid}.png"

            canvas.save(output_dir / clean_rel)
            deg_img.save(output_dir / deg_rel)
            Image.fromarray(mask_arr, mode="L").save(output_dir / mask_rel)
            Image.fromarray(edge_arr, mode="L").save(output_dir / edge_rel)
            Image.fromarray(corner_arr, mode="L").save(output_dir / corner_rel)

            digest = hashlib.sha256(str(img_path.name).encode("utf-8")).hexdigest()
            samples.append(
                {
                    "sample_id": sid,
                    "category": "real_artwork",
                    "split": split,
                    "width": image_size,
                    "height": image_size,
                    "svg_relpath": "",
                    "clean_relpath": clean_rel,
                    "degraded_relpath": deg_rel,
                    "mask_relpath": mask_rel,
                    "edge_relpath": edge_rel,
                    "corner_relpath": corner_rel,
                    "degradation_type": mode,
                    "corner_count": int(np.sum(corner_arr > 160) // 4),
                    "svg_sha256": digest,
                }
            )

    split_counts = {
        "train": sum(1 for s in samples if s["split"] == "train"),
        "val": sum(1 for s in samples if s["split"] == "val"),
        "test": sum(1 for s in samples if s["split"] == "test"),
    }
    manifest = {
        "version": "2.0",
        "seed": seed,
        "image_size": image_size,
        "total_samples": len(samples),
        "real_source_images": len(real_files),
        "rasters_rendered": True,
        "split_counts": split_counts,
        "samples": samples,
    }
    (output_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description="Build real-world + synthetic dataset for VectorUNet/DeepLabV3+ v0.2.0.")
    parser.add_argument("--real-dir", type=Path, required=True, help="Folder containing real PNG/JPG/WebP artwork.")
    parser.add_argument("--output-dir", type=Path, default=Path("ml/data/mixed_v2"))
    parser.add_argument("--synthetic-dir", type=Path, default=None, help="Optional synthetic dataset dir to merge.")
    parser.add_argument("--image-size", type=int, default=256)
    parser.add_argument("--copies", type=int, default=3, help="Degraded variants per real image.")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    manifest = build_real_and_mixed_dataset(
        real_dir=args.real_dir,
        output_dir=args.output_dir,
        synthetic_dir=args.synthetic_dir,
        image_size=args.image_size,
        copies_per_image=args.copies,
        seed=args.seed,
    )
    print(
        f"Built mixed_v2 dataset: {manifest['total_samples']} samples "
        f"(real_sources={manifest['real_source_images']}, "
        f"train={manifest['split_counts']['train']}, "
        f"val={manifest['split_counts']['val']}, "
        f"test={manifest['split_counts']['test']})"
    )


if __name__ == "__main__":
    main()
