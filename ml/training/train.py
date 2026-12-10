"""PyTorch training script for Vektoris Studio neural segmentation & edge detector.

Features:
  - Mixed-precision training (CUDA AMP) with seamless CPU fallback
  - Composite loss: BCEWithLogits + Soft Dice + Boundary Edge BCE + Corner Heatmap BCE
  - Epoch metrics logging (`train_loss`, `val_loss`, `val_miou`, `val_boundary_f1`, `val_chamfer_px`)
  - Strict versioned checkpoints (`ml/checkpoints/v{version}/model.pt`, `config.yaml`, `metrics.json`)
  - Optional ONNX export (`--export-onnx`).
"""

from __future__ import annotations

import argparse
import csv
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Tuple

import numpy as np  # type: ignore
import torch  # type: ignore
import torch.nn as nn  # type: ignore
from torch.utils.data import DataLoader  # type: ignore
import yaml  # type: ignore

from ml.models.architectures import build_model, count_parameters, export_model_to_onnx
from ml.preprocessing.pipeline import VectorSegmentationDataset


def soft_dice_loss(logits: torch.Tensor, targets: torch.Tensor, eps: float = 1e-6) -> torch.Tensor:
    probs = torch.sigmoid(logits)
    num = 2.0 * torch.sum(probs * targets, dim=(1, 2, 3)) + eps
    den = torch.sum(probs, dim=(1, 2, 3)) + torch.sum(targets, dim=(1, 2, 3)) + eps
    return 1.0 - torch.mean(num / den)


def compute_batch_metrics(
    seg_logits: torch.Tensor,
    edge_logits: torch.Tensor,
    target_mask: torch.Tensor,
    target_edge: torch.Tensor,
) -> Dict[str, float]:
    with torch.no_grad():
        pred_mask = (torch.sigmoid(seg_logits) > 0.5).float()
        pred_edge = (torch.sigmoid(edge_logits) > 0.5).float()

        inter = torch.sum(pred_mask * target_mask).item()
        union = torch.sum(((pred_mask + target_mask) > 0).float()).item()
        miou = inter / union if union > 0 else 1.0

        pixel_acc = float(torch.mean((pred_mask == target_mask).float()).item())

        tp_e = torch.sum(pred_edge * target_edge).item()
        fp_e = torch.sum(pred_edge * (1.0 - target_edge)).item()
        fn_e = torch.sum((1.0 - pred_edge) * target_edge).item()
        denom = 2.0 * tp_e + fp_e + fn_e
        boundary_f1 = (2.0 * tp_e / denom) if denom > 0 else 1.0

        chamfer_px = approximate_boundary_chamfer(
            pred_edge.cpu().numpy(), target_edge.cpu().numpy()
        )
        return {
            "miou": float(miou),
            "pixel_accuracy": float(pixel_acc),
            "boundary_f1": float(boundary_f1),
            "chamfer_px": float(chamfer_px),
        }


def approximate_boundary_chamfer(
    pred_edges: np.ndarray, target_edges: np.ndarray, max_points: int = 512
) -> float:
    """Computes symmetric mean nearest-neighbor distance (px) between predicted and target edges."""
    distances: List[float] = []
    batch = pred_edges.shape[0]
    for b in range(batch):
        p_pts = np.argwhere(pred_edges[b, 0] > 0.5)
        t_pts = np.argwhere(target_edges[b, 0] > 0.5)
        if len(p_pts) == 0 and len(t_pts) == 0:
            distances.append(0.0)
            continue
        if len(p_pts) == 0 or len(t_pts) == 0:
            distances.append(float(pred_edges.shape[2]) * 0.25)
            continue
        if len(p_pts) > max_points:
            p_pts = p_pts[np.linspace(0, len(p_pts) - 1, max_points, dtype=int)]
        if len(t_pts) > max_points:
            t_pts = t_pts[np.linspace(0, len(t_pts) - 1, max_points, dtype=int)]

        diff = p_pts[:, None, :].astype(np.float32) - t_pts[None, :, :].astype(np.float32)
        dmat = np.sqrt(np.sum(diff * diff, axis=2))
        d_p2t = float(np.mean(np.min(dmat, axis=1)))
        d_t2p = float(np.mean(np.min(dmat, axis=0)))
        distances.append(0.5 * (d_p2t + d_t2p))
    return float(np.mean(distances)) if distances else 0.0


def run_epoch(
    model: nn.Module,
    loader: DataLoader,
    optimizer: torch.optim.Optimizer | None,
    scaler: torch.cuda.amp.GradScaler | None,
    device: torch.device,
    bce_loss: nn.Module,
) -> Tuple[float, Dict[str, float]]:
    is_train = optimizer is not None
    model.train(is_train)

    total_loss = 0.0
    agg_metrics = {"miou": 0.0, "pixel_accuracy": 0.0, "boundary_f1": 0.0, "chamfer_px": 0.0}
    batches = 0

    for batch in loader:
        images = batch["image"].to(device, non_blocking=True)
        masks = batch["mask"].to(device, non_blocking=True)
        edges = batch["edge"].to(device, non_blocking=True)
        corners = batch["corner"].to(device, non_blocking=True)

        if is_train and optimizer is not None:
            optimizer.zero_grad(set_to_none=True)

        use_amp = device.type == "cuda" and scaler is not None
        with torch.set_grad_enabled(is_train):
            with torch.amp.autocast(device_type=device.type, enabled=use_amp):
                out = model(images)
                loss_seg = bce_loss(out["seg"], masks) + soft_dice_loss(out["seg"], masks)
                loss_edge = 1.25 * bce_loss(out["edge"], edges)
                loss_corner = 0.75 * bce_loss(out["corner"], corners)
                loss = loss_seg + loss_edge + loss_corner

            if is_train and optimizer is not None:
                if use_amp and scaler is not None:
                    scaler.scale(loss).backward()
                    scaler.step(optimizer)
                    scaler.update()
                else:
                    loss.backward()
                    optimizer.step()

        total_loss += float(loss.item())
        m = compute_batch_metrics(out["seg"], out["edge"], masks, edges)
        for k in agg_metrics:
            agg_metrics[k] += m[k]
        batches += 1

    denom = max(1, batches)
    return total_loss / denom, {k: v / denom for k, v in agg_metrics.items()}


def train(args: argparse.Namespace) -> Path:
    torch.manual_seed(args.seed)
    np.random.seed(args.seed)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    train_ds = VectorSegmentationDataset(
        args.dataset_dir, split="train", image_size=args.image_size, augment=True, seed=args.seed
    )
    val_ds = VectorSegmentationDataset(
        args.dataset_dir, split="val", image_size=args.image_size, augment=False, seed=args.seed
    )

    train_loader = DataLoader(
        train_ds, batch_size=args.batch_size, shuffle=True, num_workers=0, pin_memory=(device.type == "cuda")
    )
    val_loader = DataLoader(
        val_ds, batch_size=args.batch_size, shuffle=False, num_workers=0, pin_memory=(device.type == "cuda")
    )

    model = build_model(
        arch=args.arch, in_channels=4, base_channels=args.base_channels
    ).to(device)
    optimizer = torch.optim.AdamW(
        model.parameters(), lr=args.lr, weight_decay=args.weight_decay
    )
    scheduler = torch.optim.lr_scheduler.CosineAnnealingLR(
        optimizer, T_max=max(1, args.epochs)
    )
    bce_loss = nn.BCEWithLogitsLoss()
    scaler = torch.cuda.amp.GradScaler() if device.type == "cuda" else None

    ckpt_dir = args.checkpoint_root / f"v{args.version}"
    ckpt_dir.mkdir(parents=True, exist_ok=True)
    ckpt_path = ckpt_dir / "model.pt"

    best_val_miou = -1.0
    history: List[Dict[str, float | int]] = []

    for epoch in range(1, args.epochs + 1):
        tr_loss, tr_m = run_epoch(
            model, train_loader, optimizer, scaler, device, bce_loss
        )
        va_loss, va_m = run_epoch(
            model, val_loader, None, None, device, bce_loss
        )
        scheduler.step()

        row: Dict[str, float | int] = {
            "epoch": epoch,
            "train_loss": round(tr_loss, 5),
            "val_loss": round(va_loss, 5),
            "train_miou": round(tr_m["miou"], 5),
            "val_miou": round(va_m["miou"], 5),
            "val_boundary_f1": round(va_m["boundary_f1"], 5),
            "val_pixel_accuracy": round(va_m["pixel_accuracy"], 5),
            "val_chamfer_px": round(va_m["chamfer_px"], 4),
        }
        history.append(row)
        print(
            f"[Epoch {epoch:03d}/{args.epochs:03d}] "
            f"train_loss={row['train_loss']:.4f} val_loss={row['val_loss']:.4f} "
            f"val_mIoU={row['val_miou']:.4f} val_F1={row['val_boundary_f1']:.4f} "
            f"chamfer={row['val_chamfer_px']:.2f}px"
        )

        if va_m["miou"] >= best_val_miou:
            best_val_miou = va_m["miou"]
            torch.save(
                {
                    "version": args.version,
                    "arch": args.arch,
                    "base_channels": args.base_channels,
                    "image_size": args.image_size,
                    "in_channels": 4,
                    "epoch": epoch,
                    "val_metrics": va_m,
                    "model_state_dict": model.state_dict(),
                },
                ckpt_path,
            )

    run_config = {
        "version": args.version,
        "arch": args.arch,
        "base_channels": args.base_channels,
        "image_size": args.image_size,
        "epochs": args.epochs,
        "batch_size": args.batch_size,
        "lr": args.lr,
        "weight_decay": args.weight_decay,
        "seed": args.seed,
        "device": str(device),
        "trainable_params": count_parameters(model),
        "trained_at_utc": datetime.now(timezone.utc).isoformat(),
    }
    (ckpt_dir / "config.yaml").write_text(yaml.safe_dump(run_config, sort_keys=False), encoding="utf-8")
    (ckpt_dir / "metrics.json").write_text(
        json.dumps({"best_val_miou": best_val_miou, "history": history}, indent=2),
        encoding="utf-8",
    )

    with (ckpt_dir / "metrics_history.csv").open("w", newline="", encoding="utf-8") as fp:
        writer = csv.DictWriter(fp, fieldnames=list(history[0].keys()))
        writer.writeheader()
        writer.writerows(history)

    latest_meta = {
        "version": args.version,
        "arch": args.arch,
        "checkpoint_path": str(ckpt_path),
        "best_val_miou": round(best_val_miou, 5),
        "updated_at_utc": datetime.now(timezone.utc).isoformat(),
    }
    args.checkpoint_root.mkdir(parents=True, exist_ok=True)
    (args.checkpoint_root / "latest.json").write_text(
        json.dumps(latest_meta, indent=2), encoding="utf-8"
    )

    if args.export_onnx:
        best_state = torch.load(ckpt_path, map_location=device)["model_state_dict"]
        model.load_state_dict(best_state)
        export_model_to_onnx(model, ckpt_dir / "model.onnx", image_size=args.image_size)

    return ckpt_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Train Vektoris Studio PyTorch model.")
    parser.add_argument("--dataset-dir", type=Path, default=Path("ml/data/synthetic_v1"))
    parser.add_argument("--checkpoint-root", type=Path, default=Path("ml/checkpoints"))
    parser.add_argument("--arch", choices=["unet", "deeplabv3plus"], default="unet")
    parser.add_argument("--version", type=str, default="0.1.0")
    parser.add_argument("--epochs", type=int, default=30)
    parser.add_argument("--batch-size", type=int, default=8)
    parser.add_argument("--image-size", type=int, default=256)
    parser.add_argument("--base-channels", type=int, default=32)
    parser.add_argument("--lr", type=float, default=3e-4)
    parser.add_argument("--weight-decay", type=float, default=1e-4)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--export-onnx", action="store_true")
    args = parser.parse_args()
    ckpt_path = train(args)
    print(f"Saved versioned checkpoint: {ckpt_path}")


if __name__ == "__main__":
    main()
