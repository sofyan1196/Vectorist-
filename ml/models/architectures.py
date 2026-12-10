"""Neural vectorization architectures (VectorUNet and DeepLabV3PlusBackbone).

Both architectures share a unified forward output dictionary:
  - seg:       [B, 1, H, W] foreground segmentation logits
  - edge:      [B, 1, H, W] sub-pixel boundary affinity logits
  - corner:    [B, 1, H, W] sharp corner heatmap logits
  - primitive: [B, P, H, W] optional primitive-category guidance (6 classes)
"""

from __future__ import annotations

from pathlib import Path
from typing import Dict, Tuple

import torch  # type: ignore
import torch.nn as nn  # type: ignore
import torch.nn.functional as F  # type: ignore


class ConvBnSilu(nn.Module):
    def __init__(
        self,
        in_ch: int,
        out_ch: int,
        kernel_size: int = 3,
        dilation: int = 1,
    ) -> None:
        super().__init__()
        pad = dilation * (kernel_size // 2)
        self.block = nn.Sequential(
            nn.Conv2d(
                in_ch,
                out_ch,
                kernel_size=kernel_size,
                padding=pad,
                dilation=dilation,
                bias=False,
            ),
            nn.BatchNorm2d(out_ch),
            nn.SiLU(inplace=True),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.block(x)


class DoubleConv(nn.Module):
    def __init__(self, in_ch: int, out_ch: int) -> None:
        super().__init__()
        self.net = nn.Sequential(
            ConvBnSilu(in_ch, out_ch),
            ConvBnSilu(out_ch, out_ch),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x)


class MultiTaskHeads(nn.Module):
    """Predicts segmentation mask, boundary edge map, corner heatmap, and primitive guidance."""

    def __init__(self, in_ch: int, num_primitives: int = 6) -> None:
        super().__init__()
        self.seg_head = nn.Sequential(
            ConvBnSilu(in_ch, in_ch // 2),
            nn.Conv2d(in_ch // 2, 1, kernel_size=1),
        )
        self.edge_head = nn.Sequential(
            ConvBnSilu(in_ch, in_ch // 2),
            nn.Conv2d(in_ch // 2, 1, kernel_size=1),
        )
        self.corner_head = nn.Sequential(
            ConvBnSilu(in_ch, in_ch // 2),
            nn.Conv2d(in_ch // 2, 1, kernel_size=1),
        )
        self.primitive_head = nn.Sequential(
            nn.AdaptiveAvgPool2d(1),
            nn.Flatten(),
            nn.Linear(in_ch, num_primitives),
        )

    def forward(self, feat: torch.Tensor) -> Dict[str, torch.Tensor]:
        return {
            "seg": self.seg_head(feat),
            "edge": self.edge_head(feat),
            "corner": self.corner_head(feat),
            "primitive": self.primitive_head(feat),
        }


class VectorUNet(nn.Module):
    """High-resolution U-Net with skip connections tailored for crisp vector edges."""

    def __init__(
        self,
        in_channels: int = 4,
        base_channels: int = 32,
        num_primitives: int = 6,
    ) -> None:
        super().__init__()
        c = base_channels
        self.enc1 = DoubleConv(in_channels, c)
        self.enc2 = DoubleConv(c, c * 2)
        self.enc3 = DoubleConv(c * 2, c * 4)
        self.enc4 = DoubleConv(c * 4, c * 8)

        self.pool = nn.MaxPool2d(2)
        self.bottleneck = DoubleConv(c * 8, c * 16)

        self.up4 = nn.ConvTranspose2d(c * 16, c * 8, kernel_size=2, stride=2)
        self.dec4 = DoubleConv(c * 16, c * 8)

        self.up3 = nn.ConvTranspose2d(c * 8, c * 4, kernel_size=2, stride=2)
        self.dec3 = DoubleConv(c * 8, c * 4)

        self.up2 = nn.ConvTranspose2d(c * 4, c * 2, kernel_size=2, stride=2)
        self.dec2 = DoubleConv(c * 4, c * 2)

        self.up1 = nn.ConvTranspose2d(c * 2, c, kernel_size=2, stride=2)
        self.dec1 = DoubleConv(c * 2, c)

        self.heads = MultiTaskHeads(c, num_primitives=num_primitives)

    @staticmethod
    def _match_and_cat(upsampled: torch.Tensor, skip: torch.Tensor) -> torch.Tensor:
        if upsampled.shape[2:] != skip.shape[2:]:
            upsampled = F.interpolate(
                upsampled, size=skip.shape[2:], mode="bilinear", align_corners=False
            )
        return torch.cat([upsampled, skip], dim=1)

    def forward(self, x: torch.Tensor) -> Dict[str, torch.Tensor]:
        s1 = self.enc1(x)
        s2 = self.enc2(self.pool(s1))
        s3 = self.enc3(self.pool(s2))
        s4 = self.enc4(self.pool(s3))

        b = self.bottleneck(self.pool(s4))

        d4 = self.dec4(self._match_and_cat(self.up4(b), s4))
        d3 = self.dec3(self._match_and_cat(self.up3(d4), s3))
        d2 = self.dec2(self._match_and_cat(self.up2(d3), s2))
        d1 = self.dec1(self._match_and_cat(self.up1(d2), s1))
        return self.heads(d1)


class ASPP(nn.Module):
    """Atrous Spatial Pyramid Pooling module for DeepLabV3+."""

    def __init__(self, in_ch: int, out_ch: int, dilations: Tuple[int, int, int] = (2, 4, 8)) -> None:
        super().__init__()
        self.b0 = ConvBnSilu(in_ch, out_ch, kernel_size=1)
        self.b1 = ConvBnSilu(in_ch, out_ch, kernel_size=3, dilation=dilations[0])
        self.b2 = ConvBnSilu(in_ch, out_ch, kernel_size=3, dilation=dilations[1])
        self.b3 = ConvBnSilu(in_ch, out_ch, kernel_size=3, dilation=dilations[2])
        self.pool = nn.Sequential(
            nn.AdaptiveAvgPool2d(1),
            ConvBnSilu(in_ch, out_ch, kernel_size=1),
        )
        self.proj = ConvBnSilu(out_ch * 5, out_ch, kernel_size=1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h, w = x.shape[2:]
        p = F.interpolate(self.pool(x), size=(h, w), mode="bilinear", align_corners=False)
        out = torch.cat([self.b0(x), self.b1(x), self.b2(x), self.b3(x), p], dim=1)
        return self.proj(out)


class DeepLabV3PlusBackbone(nn.Module):
    """Multi-scale DeepLabV3+ semantic segmentation + edge/corner heads."""

    def __init__(
        self,
        in_channels: int = 4,
        base_channels: int = 32,
        num_primitives: int = 6,
    ) -> None:
        super().__init__()
        c = base_channels
        self.stem = DoubleConv(in_channels, c)
        self.stage2 = nn.Sequential(nn.MaxPool2d(2), DoubleConv(c, c * 2))
        self.stage3 = nn.Sequential(nn.MaxPool2d(2), DoubleConv(c * 2, c * 4))
        self.stage4 = nn.Sequential(nn.MaxPool2d(2), DoubleConv(c * 4, c * 8))

        self.aspp = ASPP(c * 8, c * 4)
        self.low_proj = ConvBnSilu(c * 2, c, kernel_size=1)
        self.decoder = nn.Sequential(
            DoubleConv(c * 5, c * 2),
            DoubleConv(c * 2, c),
        )
        self.heads = MultiTaskHeads(c, num_primitives=num_primitives)

    def forward(self, x: torch.Tensor) -> Dict[str, torch.Tensor]:
        in_size = x.shape[2:]
        x1 = self.stem(x)
        x2 = self.stage2(x1)
        x3 = self.stage3(x2)
        x4 = self.stage4(x3)

        aspp_feat = self.aspp(x4)
        aspp_up = F.interpolate(
            aspp_feat, size=x2.shape[2:], mode="bilinear", align_corners=False
        )
        low = self.low_proj(x2)
        fused = self.decoder(torch.cat([aspp_up, low], dim=1))
        full_res = F.interpolate(fused, size=in_size, mode="bilinear", align_corners=False)
        return self.heads(full_res)


def build_model(
    arch: str = "unet",
    in_channels: int = 4,
    base_channels: int = 32,
    num_primitives: int = 6,
) -> nn.Module:
    norm = arch.strip().lower()
    if norm == "unet":
        return VectorUNet(
            in_channels=in_channels,
            base_channels=base_channels,
            num_primitives=num_primitives,
        )
    if norm == "deeplabv3plus":
        return DeepLabV3PlusBackbone(
            in_channels=in_channels,
            base_channels=base_channels,
            num_primitives=num_primitives,
        )
    raise ValueError(f"Unsupported architecture '{arch}'. Expected 'unet' or 'deeplabv3plus'.")


def count_parameters(model: nn.Module) -> int:
    return sum(p.numel() for p in model.parameters() if p.requires_grad)


def export_model_to_onnx(
    model: nn.Module,
    output_path: Path,
    image_size: int = 256,
    in_channels: int = 4,
) -> Path:
    """Exports a trained model checkpoint to ONNX for CPU/edge runtime."""
    model.eval()
    device = next(model.parameters()).device
    dummy = torch.randn(1, in_channels, image_size, image_size, device=device)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    torch.onnx.export(
        model,
        dummy,
        str(output_path),
        input_names=["image"],
        output_names=["seg", "edge", "corner", "primitive"],
        dynamic_axes={
            "image": {0: "batch", 2: "height", 3: "width"},
            "seg": {0: "batch", 2: "height", 3: "width"},
            "edge": {0: "batch", 2: "height", 3: "width"},
            "corner": {0: "batch", 2: "height", 3: "width"},
        },
        opset_version=17,
    )
    return output_path
