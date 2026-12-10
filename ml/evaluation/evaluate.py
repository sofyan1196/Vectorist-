"""Independent hold-out evaluation script for trained Vektoris checkpoints.

Evaluates a saved checkpoint strictly on the unseen `test` split (or `val`),
measuring:
  - test_loss
  - mIoU
  - boundary_f1
  - pixel_accuracy
  - chamfer_distance_px
and breaks down metrics by dataset category.
"""

from __future__ import annotations

import argparse
import json
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List

import torch  # type: ignore
import torch.nn as nn  # type: ignore
from torch.utils.data import DataLoader  # type: ignore

from ml.models.architectures import build_model
from ml.preprocessing.pipeline import VectorSegmentationDataset
from ml.training.train import compute_batch_metrics, soft_dice_loss


@torch.no_grad()
def evaluate_checkpoint(
    checkpoint_path: Path,
    dataset_dir: Path,
    split: str = "test",
    batch_size: int = 8,
) -> Dict[str, object]:
    if not checkpoint_path.exists():
        raise FileNotFoundError(f"Checkpoint not found: {checkpoint_path}")

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    ckpt = torch.load(checkpoint_path, map_location=device)
    arch = str(ckpt.get("arch", "unet"))
    base_channels = int(ckpt.get("base_channels", 32))
    image_size = int(ckpt.get("image_size", 256))
    in_channels = int(ckpt.get("in_channels", 4))

    model = build_model(
        arch=arch, in_channels=in_channels, base_channels=base_channels
    ).to(device)
    model.load_state_dict(ckpt["model_state_dict"])
    model.eval()

    ds = VectorSegmentationDataset(
        dataset_dir=dataset_dir, split=split, image_size=image_size, augment=False
    )
    loader = DataLoader(ds, batch_size=batch_size, shuffle=False, num_workers=0)
    bce_loss = nn.BCEWithLogitsLoss()

    per_category: Dict[str, List[Dict[str, float]]] = defaultdict(list)
    total_loss = 0.0
    n_batches = 0

    for batch in loader:
        images = batch["image"].to(device)
        masks = batch["mask"].to(device)
        edges = batch["edge"].to(device)
        corners = batch["corner"].to(device)
        cats = batch["category"]

        out = model(images)
        loss = (
            bce_loss(out["seg"], masks)
            + soft_dice_loss(out["seg"], masks)
            + 1.25 * bce_loss(out["edge"], edges)
            + 0.75 * bce_loss(out["corner"], corners)
        )
        total_loss += float(loss.item())
        n_batches += 1

        for i in range(images.shape[0]):
            m = compute_batch_metrics(
                out["seg"][i : i + 1],
                out["edge"][i : i + 1],
                masks[i : i + 1],
                edges[i : i + 1],
            )
            per_category[str(cats[i])].append(m)

    all_rows = [row for rows in per_category.values() for row in rows]

    def avg_dict(rows: List[Dict[str, float]]) -> Dict[str, float]:
        if not rows:
            return {"miou": 0.0, "pixel_accuracy": 0.0, "boundary_f1": 0.0, "chamfer_px": 0.0}
        keys = rows[0].keys()
        return {k: round(sum(r[k] for r in rows) / len(rows), 5) for k in keys}

    report = {
        "checkpoint": str(checkpoint_path),
        "version": str(ckpt.get("version", "unknown")),
        "arch": arch,
        "split": split,
        "num_samples": len(all_rows),
        "test_loss": round(total_loss / max(1, n_batches), 5),
        "overall_metrics": avg_dict(all_rows),
        "by_category": {
            cat: {"count": len(rows), **avg_dict(rows)}
            for cat, rows in sorted(per_category.items())
        },
        "evaluated_at_utc": datetime.now(timezone.utc).isoformat(),
    }

    report_path = checkpoint_path.parent / f"eval_{split}_report.json"
    report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    return report


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Evaluate trained Vektoris PyTorch checkpoint on hold-out test split."
    )
    parser.add_argument("--dataset-dir", type=Path, default=Path("ml/data/synthetic_v1"))
    parser.add_argument("--checkpoint", type=Path, required=True)
    parser.add_argument("--split", choices=["val", "test"], default="test")
    parser.add_argument("--batch-size", type=int, default=8)
    args = parser.parse_args()

    report = evaluate_checkpoint(
        checkpoint_path=args.checkpoint,
        dataset_dir=args.dataset_dir,
        split=args.split,
        batch_size=args.batch_size,
    )
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
