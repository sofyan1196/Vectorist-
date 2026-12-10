"""Synthetic paired Raster + Ground-Truth SVG dataset generator.

Produces reproducible 70% train / 15% validation / 15% hold-out test splits
covering five vector graphic families:
  - geometric_emblem
  - layered_botanical
  - mechanical_cad
  - curved_typography
  - multi_primitive_icon

Each sample stores:
  - clean ground-truth SVG (`svg/<id>.svg`)
  - degraded raster input (`degraded/<id>.png`) simulating JPEG ringing, blur, and aliasing
  - clean anti-aliased raster (`clean/<id>.png`)
  - pixel-aligned supervision targets (`mask/<id>.png`, `edge/<id>.png`, `corner/<id>.png`)
  - dataset split manifest (`manifest.json`) with SHA-256 integrity hashes.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import math
import random
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple


CATEGORIES = (
    "geometric_emblem",
    "layered_botanical",
    "mechanical_cad",
    "curved_typography",
    "multi_primitive_icon",
)

PALETTE_RGB: List[Tuple[int, int, int]] = [
    (37, 99, 235),   # Cobalt Blue
    (16, 185, 129),  # Emerald
    (245, 158, 11),  # Amber
    (225, 29, 72),   # Crimson
    (15, 23, 42),    # Slate Ink
    (251, 191, 36),  # Gold
    (13, 148, 136),  # Teal
]


@dataclass
class SampleSpec:
    sample_id: str
    category: str
    split: str
    width: int
    height: int
    svg_relpath: str
    clean_relpath: Optional[str]
    degraded_relpath: Optional[str]
    mask_relpath: Optional[str]
    edge_relpath: Optional[str]
    corner_relpath: Optional[str]
    degradation_type: str
    corner_count: int
    svg_sha256: str


def _hex(rgb: Tuple[int, int, int]) -> str:
    return f"#{rgb[0]:02X}{rgb[1]:02X}{rgb[2]:02X}"


def generate_vector_scene(
    category: str, size: int, rng: random.Random
) -> Tuple[
    str,
    Callable[[float, float], Optional[Tuple[int, int, int, int]]],
    List[Tuple[float, float]],
]:
    """Builds a parametric SVG document, exact pixel-coverage evaluator, and sharp corner coordinates."""
    s = float(size)
    cx = s * (0.5 + rng.uniform(-0.04, 0.04))
    cy = s * (0.5 + rng.uniform(-0.04, 0.04))
    c1, c2, c3 = rng.sample(PALETTE_RGB, 3)
    corners: List[Tuple[float, float]] = []

    if category == "geometric_emblem":
        r_outer = s * rng.uniform(0.32, 0.38)
        r_inner = r_outer * rng.uniform(0.45, 0.62)
        star_pts: List[Tuple[float, float]] = []
        for k in range(10):
            ang = -math.pi / 2 + k * math.pi / 5
            rad = r_inner * 0.9 if k % 2 == 0 else r_inner * 0.42
            px = cx + rad * math.cos(ang)
            py = cy + rad * math.sin(ang)
            star_pts.append((px, py))
            corners.append((px, py))

        pts_str = " ".join(f"{x:.2f},{y:.2f}" for x, y in star_pts)
        svg = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" '
            f'width="{size}" height="{size}">'
            f'<circle cx="{cx:.2f}" cy="{cy:.2f}" r="{r_outer:.2f}" fill="{_hex(c1)}" />'
            f'<polygon points="{pts_str}" fill="{_hex(c2)}" />'
            f"</svg>"
        )

        def eval_px(px: float, py: float) -> Optional[Tuple[int, int, int, int]]:
            if _point_in_polygon(px, py, star_pts):
                return (*c2, 255)
            if math.hypot(px - cx, py - cy) <= r_outer:
                return (*c1, 255)
            return None

        return svg, eval_px, corners

    if category == "mechanical_cad":
        rw = s * rng.uniform(0.56, 0.68)
        rh = s * rng.uniform(0.42, 0.54)
        x0 = cx - rw * 0.5
        y0 = cy - rh * 0.5
        rx = s * rng.uniform(0.05, 0.09)
        hole_r = min(rw, rh) * rng.uniform(0.18, 0.25)
        corners.extend(
            [
                (x0 + rx, y0),
                (x0 + rw - rx, y0),
                (x0 + rw, y0 + ry_safe(rx)),
                (x0 + rw, y0 + rh - rx),
                (x0 + rw - rx, y0 + rh),
                (x0 + rx, y0 + rh),
                (x0, y0 + rh - rx),
                (x0, y0 + rx),
            ]
        )
        svg = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" '
            f'width="{size}" height="{size}">'
            f'<rect x="{x0:.2f}" y="{y0:.2f}" width="{rw:.2f}" height="{rh:.2f}" '
            f'rx="{rx:.2f}" fill="{_hex(c1)}" />'
            f'<circle cx="{cx:.2f}" cy="{cy:.2f}" r="{hole_r:.2f}" fill="#FFFFFF" />'
            f"</svg>"
        )

        def eval_px(px: float, py: float) -> Optional[Tuple[int, int, int, int]]:
            if math.hypot(px - cx, py - cy) <= hole_r:
                return None
            if _point_in_rounded_rect(px, py, x0, y0, rw, rh, rx):
                return (*c1, 255)
            return None

        return svg, eval_px, corners

    if category == "layered_botanical":
        r_badge = s * 0.36
        ell_rx = s * 0.12
        ell_ry = s * 0.24
        rot = rng.uniform(-0.45, -0.20)
        tip_top = (cx, cy - r_badge * 0.65)
        tip_bot = (cx, cy + r_badge * 0.65)
        corners.extend([tip_top, tip_bot])
        deg = math.degrees(rot)
        svg = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" '
            f'width="{size}" height="{size}">'
            f'<circle cx="{cx:.2f}" cy="{cy:.2f}" r="{r_badge:.2f}" fill="{_hex(c3)}" />'
            f'<ellipse cx="{cx - s * 0.06:.2f}" cy="{cy:.2f}" rx="{ell_rx:.2f}" ry="{ell_ry:.2f}" '
            f'transform="rotate({deg:.2f} {cx - s * 0.06:.2f} {cy:.2f})" fill="{_hex(c2)}" />'
            f'<ellipse cx="{cx + s * 0.07:.2f}" cy="{cy + s * 0.02:.2f}" rx="{ell_rx * 0.85:.2f}" ry="{ell_ry * 0.85:.2f}" '
            f'transform="rotate({-deg:.2f} {cx + s * 0.07:.2f} {cy + s * 0.02:.2f})" fill="{_hex(c1)}" />'
            f"</svg>"
        )

        def eval_px(px: float, py: float) -> Optional[Tuple[int, int, int, int]]:
            if _point_in_rot_ellipse(px, py, cx + s * 0.07, cy + s * 0.02, ell_rx * 0.85, ell_ry * 0.85, -rot):
                return (*c1, 255)
            if _point_in_rot_ellipse(px, py, cx - s * 0.06, cy, ell_rx, ell_ry, rot):
                return (*c2, 255)
            if math.hypot(px - cx, py - cy) <= r_badge:
                return (*c3, 255)
            return None

        return svg, eval_px, corners

    if category == "curved_typography":
        ring_r = s * 0.24
        ring_thick = s * 0.08
        bar_w = s * 0.11
        bar_h = s * 0.46
        bar_x = cx + ring_r + s * 0.04
        bar_y = cy - bar_h * 0.5
        corners.extend(
            [
                (bar_x, bar_y),
                (bar_x + bar_w, bar_y),
                (bar_x + bar_w, bar_y + bar_h),
                (bar_x, bar_y + bar_h),
            ]
        )
        o_cx = cx - s * 0.11
        svg = (
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" '
            f'width="{size}" height="{size}">'
            f'<path fill-rule="evenodd" d="M {o_cx + ring_r:.2f} {cy:.2f} '
            f'A {ring_r:.2f} {ring_r:.2f} 0 1 0 {o_cx - ring_r:.2f} {cy:.2f} '
            f'A {ring_r:.2f} {ring_r:.2f} 0 1 0 {o_cx + ring_r:.2f} {cy:.2f} Z '
            f'M {o_cx + (ring_r - ring_thick):.2f} {cy:.2f} '
            f'A {ring_r - ring_thick:.2f} {ring_r - ring_thick:.2f} 0 1 1 {o_cx - (ring_r - ring_thick):.2f} {cy:.2f} '
            f'A {ring_r - ring_thick:.2f} {ring_r - ring_thick:.2f} 0 1 1 {o_cx + (ring_r - ring_thick):.2f} {cy:.2f} Z" '
            f'fill="{_hex(c1)}" />'
            f'<rect x="{bar_x:.2f}" y="{bar_y:.2f}" width="{bar_w:.2f}" height="{bar_h:.2f}" fill="{_hex(c2)}" />'
            f"</svg>"
        )

        def eval_px(px: float, py: float) -> Optional[Tuple[int, int, int, int]]:
            if bar_x <= px <= bar_x + bar_w and bar_y <= py <= bar_y + bar_h:
                return (*c2, 255)
            d_o = math.hypot(px - o_cx, py - cy)
            if (ring_r - ring_thick) <= d_o <= ring_r:
                return (*c1, 255)
            return None

        return svg, eval_px, corners

    # multi_primitive_icon
    tri_pts = [
        (cx, cy - s * 0.30),
        (cx + s * 0.28, cy + s * 0.22),
        (cx - s * 0.28, cy + s * 0.22),
    ]
    corners.extend(tri_pts)
    orb_r = s * 0.14
    svg = (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" '
        f'width="{size}" height="{size}">'
        f'<polygon points="{" ".join(f"{x:.2f},{y:.2f}" for x, y in tri_pts)}" fill="{_hex(c1)}" />'
        f'<circle cx="{cx:.2f}" cy="{cy + s * 0.06:.2f}" r="{orb_r:.2f}" fill="{_hex(c2)}" />'
        f"</svg>"
    )

    def eval_px(px: float, py: float) -> Optional[Tuple[int, int, int, int]]:
        if math.hypot(px - cx, py - (cy + s * 0.06)) <= orb_r:
            return (*c2, 255)
        if _point_in_polygon(px, py, tri_pts):
            return (*c1, 255)
        return None

    return svg, eval_px, corners


def ry_safe(rx: float) -> float:
    return max(0.5, rx)


def _point_in_polygon(px: float, py: float, pts: List[Tuple[float, float]]) -> bool:
    inside = False
    n = len(pts)
    j = n - 1
    for i in range(n):
        xi, yi = pts[i]
        xj, yj = pts[j]
        if ((yi > py) != (yj > py)) and (
            px < (xj - xi) * (py - yi) / ((yj - yi) if abs(yj - yi) > 1e-9 else 1e-9) + xi
        ):
            inside = not inside
        j = i
    return inside


def _point_in_rounded_rect(
    px: float, py: float, x0: float, y0: float, w: float, h: float, r: float
) -> bool:
    if px < x0 or px > x0 + w or py < y0 or py > y0 + h:
        return False
    r = min(r, w * 0.5, h * 0.5)
    cx = max(x0 + r, min(x0 + w - r, px))
    cy = max(y0 + r, min(y0 + h - r, py))
    return math.hypot(px - cx, py - cy) <= r


def _point_in_rot_ellipse(
    px: float, py: float, cx: float, cy: float, rx: float, ry: float, ang: float
) -> bool:
    dx = px - cx
    dy = py - cy
    c = math.cos(-ang)
    s = math.sin(-ang)
    u = dx * c - dy * s
    v = dx * s + dy * c
    return (u * u) / max(1e-6, rx * rx) + (v * v) / max(1e-6, ry * ry) <= 1.0


def assign_splits(
    total: int,
    train_ratio: float = 0.70,
    val_ratio: float = 0.15,
    seed: int = 42,
) -> List[str]:
    """Deterministically partitions sample indices into 70% train / 15% val / 15% test."""
    indices = list(range(total))
    rng = random.Random(seed)
    rng.shuffle(indices)
    n_train = int(round(total * train_ratio))
    n_val = int(round(total * val_ratio))
    splits = ["test"] * total
    for rank, idx in enumerate(indices):
        if rank < n_train:
            splits[idx] = "train"
        elif rank < n_train + n_val:
            splits[idx] = "val"
        else:
            splits[idx] = "test"
    return splits


def build_dataset(
    output_dir: Path,
    num_samples: int = 600,
    image_size: int = 256,
    seed: int = 42,
    render_rasters: bool = True,
) -> Dict[str, object]:
    """Generates paired SVG + raster samples and writes manifest.json."""
    output_dir.mkdir(parents=True, exist_ok=True)
    svg_dir = output_dir / "svg"
    svg_dir.mkdir(exist_ok=True)

    has_imaging = False
    if render_rasters:
        try:
            import numpy as np  # type: ignore
            from PIL import Image, ImageFilter  # type: ignore

            has_imaging = True
        except ImportError:
            has_imaging = False

    if has_imaging:
        for sub in ("clean", "degraded", "mask", "edge", "corner"):
            (output_dir / sub).mkdir(exist_ok=True)

    splits = assign_splits(num_samples, seed=seed)
    rng = random.Random(seed)
    records: List[SampleSpec] = []
    degradation_modes = ("jpeg_artifacts", "lowres_nearest", "gaussian_blur_noise")

    for idx in range(num_samples):
        sample_id = f"vec_{idx:05d}"
        category = CATEGORIES[idx % len(CATEGORIES)]
        split = splits[idx]
        deg_mode = degradation_modes[idx % len(degradation_modes)]
        sample_rng = random.Random(seed * 10000 + idx)

        svg_text, eval_px, corners = generate_vector_scene(
            category, image_size, sample_rng
        )
        svg_path = svg_dir / f"{sample_id}.svg"
        svg_path.write_text(svg_text, encoding="utf-8")
        svg_sha = hashlib.sha256(svg_text.encode("utf-8")).hexdigest()

        clean_rel: Optional[str] = None
        deg_rel: Optional[str] = None
        mask_rel: Optional[str] = None
        edge_rel: Optional[str] = None
        corner_rel: Optional[str] = None

        if has_imaging:
            import numpy as np  # type: ignore
            from PIL import Image, ImageFilter  # type: ignore

            clean_rgba = np.zeros((image_size, image_size, 4), dtype=np.uint8)
            mask_arr = np.zeros((image_size, image_size), dtype=np.uint8)
            # 2x2 supersampled anti-aliasing + binary foreground mask
            bg_rgb = (248, 250, 252)
            for y in range(image_size):
                for x in range(image_size):
                    acc = [0.0, 0.0, 0.0, 0.0]
                    fg_hits = 0
                    for sy in (0.25, 0.75):
                        for sx in (0.25, 0.75):
                            col = eval_px(x + sx, y + sy)
                            if col is not None:
                                fg_hits += 1
                                acc[0] += col[0]
                                acc[1] += col[1]
                                acc[2] += col[2]
                                acc[3] += col[3]
                            else:
                                acc[0] += bg_rgb[0]
                                acc[1] += bg_rgb[1]
                                acc[2] += bg_rgb[2]
                                acc[3] += 255
                    clean_rgba[y, x] = [
                        int(round(acc[0] * 0.25)),
                        int(round(acc[1] * 0.25)),
                        int(round(acc[2] * 0.25)),
                        int(round(acc[3] * 0.25)),
                    ]
                    if fg_hits >= 2:
                        mask_arr[y, x] = 255

            # Extract crisp 1px boundary edge map via 4-neighbor gradient on mask
            padded = np.pad(mask_arr > 0, 1, mode="constant")
            edge_bool = (
                (padded[1:-1, 1:-1] != padded[:-2, 1:-1])
                | (padded[1:-1, 1:-1] != padded[2:, 1:-1])
                | (padded[1:-1, 1:-1] != padded[1:-1, :-2])
                | (padded[1:-1, 1:-1] != padded[1:-1, 2:])
            )
            edge_arr = (edge_bool.astype(np.uint8)) * 255

            # Corner Gaussian target heatmap
            corner_arr = np.zeros((image_size, image_size), dtype=np.uint8)
            yy, xx = np.mgrid[0:image_size, 0:image_size]
            for cx_pt, cy_pt in corners:
                d2 = (xx - cx_pt) ** 2 + (yy - cy_pt) ** 2
                blob = np.exp(-d2 / (2.0 * (2.5 ** 2))) * 255.0
                corner_arr = np.maximum(corner_arr, blob.astype(np.uint8))

            clean_img = Image.fromarray(clean_rgba, mode="RGBA")
            if deg_mode == "jpeg_artifacts":
                buf = io.BytesIO()
                clean_img.convert("RGB").save(buf, format="JPEG", quality=rng.randint(25, 48))
                buf.seek(0)
                deg_img = Image.open(buf).convert("RGBA")
            elif deg_mode == "lowres_nearest":
                down = clean_img.resize(
                    (max(16, image_size // 3), max(16, image_size // 3)),
                    resample=Image.Resampling.BILINEAR,
                )
                deg_img = down.resize(
                    (image_size, image_size), resample=Image.Resampling.NEAREST
                )
            else:
                blurred = clean_img.filter(ImageFilter.GaussianBlur(radius=1.2))
                arr = np.array(blurred, dtype=np.int16)
                noise = np.random.default_rng(seed + idx).integers(-12, 13, size=arr.shape)
                arr[:, :, :3] = np.clip(arr[:, :, :3] + noise[:, :, :3], 0, 255)
                deg_img = Image.fromarray(arr.astype(np.uint8), mode="RGBA")

            clean_rel = f"clean/{sample_id}.png"
            deg_rel = f"degraded/{sample_id}.png"
            mask_rel = f"mask/{sample_id}.png"
            edge_rel = f"edge/{sample_id}.png"
            corner_rel = f"corner/{sample_id}.png"

            clean_img.save(output_dir / clean_rel)
            deg_img.save(output_dir / deg_rel)
            Image.fromarray(mask_arr, mode="L").save(output_dir / mask_rel)
            Image.fromarray(edge_arr, mode="L").save(output_dir / edge_rel)
            Image.fromarray(corner_arr, mode="L").save(output_dir / corner_rel)

        records.append(
            SampleSpec(
                sample_id=sample_id,
                category=category,
                split=split,
                width=image_size,
                height=image_size,
                svg_relpath=f"svg/{sample_id}.svg",
                clean_relpath=clean_rel,
                degraded_relpath=deg_rel,
                mask_relpath=mask_rel,
                edge_relpath=edge_rel,
                corner_relpath=corner_rel,
                degradation_type=deg_mode,
                corner_count=len(corners),
                svg_sha256=svg_sha,
            )
        )

    split_counts = {
        "train": sum(1 for r in records if r.split == "train"),
        "val": sum(1 for r in records if r.split == "val"),
        "test": sum(1 for r in records if r.split == "test"),
    }
    manifest = {
        "version": "1.0",
        "seed": seed,
        "image_size": image_size,
        "total_samples": num_samples,
        "rasters_rendered": has_imaging,
        "split_counts": split_counts,
        "categories": list(CATEGORIES),
        "samples": [asdict(r) for r in records],
    }
    (output_dir / "manifest.json").write_text(
        json.dumps(manifest, indent=2), encoding="utf-8"
    )
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate paired SVG + raster training dataset for Vektoris Studio."
    )
    parser.add_argument("--output-dir", type=Path, default=Path("ml/data/synthetic_v1"))
    parser.add_argument("--num-samples", type=int, default=600)
    parser.add_argument("--image-size", type=int, default=256)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()
    manifest = build_dataset(
        output_dir=args.output_dir,
        num_samples=args.num_samples,
        image_size=args.image_size,
        seed=args.seed,
    )
    print(
        f"Generated {manifest['total_samples']} samples "
        f"(train={manifest['split_counts']['train']}, "
        f"val={manifest['split_counts']['val']}, "
        f"test={manifest['split_counts']['test']}), "
        f"rasters_rendered={manifest['rasters_rendered']}"
    )


if __name__ == "__main__":
    main()
