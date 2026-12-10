"""PyTorch Dataset and deterministic raster preprocessing/augmentation pipeline."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import numpy as np  # type: ignore
import torch  # type: ignore
from PIL import Image  # type: ignore
from torch.utils.data import Dataset  # type: ignore


def load_rgba_tensor(path: Path, target_size: Optional[int] = None) -> torch.Tensor:
    """Loads an image as a normalized float32 RGBA tensor [4, H, W] in range [0, 1]."""
    img = Image.open(path).convert("RGBA")
    if target_size is not None and img.size != (target_size, target_size):
        img = img.resize((target_size, target_size), resample=Image.Resampling.BILINEAR)
    arr = np.asarray(img, dtype=np.float32) / 255.0
    return torch.from_numpy(arr.transpose(2, 0, 1).copy())


def load_mask_tensor(path: Path, target_size: Optional[int] = None) -> torch.Tensor:
    """Loads a grayscale supervision map [1, H, W] normalized to [0, 1]."""
    img = Image.open(path).convert("L")
    if target_size is not None and img.size != (target_size, target_size):
        img = img.resize((target_size, target_size), resample=Image.Resampling.NEAREST)
    arr = np.asarray(img, dtype=np.float32) / 255.0
    return torch.from_numpy(arr[None, ...].copy())


def apply_paired_augmentations(
    x: torch.Tensor,
    mask: torch.Tensor,
    edge: torch.Tensor,
    corner: torch.Tensor,
    rng: np.random.Generator,
) -> Tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
    """Applies geometry-preserving flips and 90-degree rotations simultaneously."""
    if rng.random() < 0.5:
        x = torch.flip(x, dims=[2])
        mask = torch.flip(mask, dims=[2])
        edge = torch.flip(edge, dims=[2])
        corner = torch.flip(corner, dims=[2])
    if rng.random() < 0.5:
        x = torch.flip(x, dims=[1])
        mask = torch.flip(mask, dims=[1])
        edge = torch.flip(edge, dims=[1])
        corner = torch.flip(corner, dims=[1])
    k = int(rng.integers(0, 4))
    if k > 0:
        x = torch.rot90(x, k=k, dims=[1, 2])
        mask = torch.rot90(mask, k=k, dims=[1, 2])
        edge = torch.rot90(edge, k=k, dims=[1, 2])
        corner = torch.rot90(corner, k=k, dims=[1, 2])
    return x, mask, edge, corner


class VectorSegmentationDataset(Dataset):
    """Loads manifest-indexed raster pairs and segmentation/edge/corner supervision maps."""

    def __init__(
        self,
        dataset_dir: Path,
        split: str = "train",
        image_size: int = 256,
        augment: bool = False,
        seed: int = 42,
    ) -> None:
        self.dataset_dir = Path(dataset_dir)
        manifest_path = self.dataset_dir / "manifest.json"
        if not manifest_path.exists():
            raise FileNotFoundError(
                f"Dataset manifest not found at {manifest_path}. Run ml.datasets.generate_dataset first."
            )
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        self.samples: List[Dict[str, object]] = [
            s
            for s in manifest["samples"]
            if s["split"] == split and s.get("degraded_relpath") and s.get("mask_relpath")
        ]
        if not self.samples:
            raise ValueError(
                f"No rendered raster samples found for split='{split}' in {manifest_path}."
            )
        self.image_size = image_size
        self.augment = augment
        self.rng = np.random.default_rng(seed)

    def __len__(self) -> int:
        return len(self.samples)

    def __getitem__(self, index: int) -> Dict[str, torch.Tensor | str]:
        item = self.samples[index]
        x = load_rgba_tensor(
            self.dataset_dir / str(item["degraded_relpath"]), self.image_size
        )
        mask = load_mask_tensor(
            self.dataset_dir / str(item["mask_relpath"]), self.image_size
        )
        edge = load_mask_tensor(
            self.dataset_dir / str(item["edge_relpath"]), self.image_size
        )
        corner = load_mask_tensor(
            self.dataset_dir / str(item["corner_relpath"]), self.image_size
        )

        # Binarize target mask cleanly
        mask = (mask > 0.5).float()
        edge = (edge > 0.5).float()

        if self.augment:
            x, mask, edge, corner = apply_paired_augmentations(
                x, mask, edge, corner, self.rng
            )

        return {
            "image": x,
            "mask": mask,
            "edge": edge,
            "corner": corner,
            "sample_id": str(item["sample_id"]),
            "category": str(item["category"]),
        }
