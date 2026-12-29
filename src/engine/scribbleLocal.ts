export type ScribbleStyle = 'product' | 'render3d' | 'flat' | 'interior';

function clampByte(v: number): number {
  if (!Number.isFinite(v)) return 0;
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

/**
 * Pure local concept renderer for hand-drawn sketches when ControlNet Scribble
 * Hugging Face endpoint is not yet deployed. Applies directional emboss shading,
 * crisp line darkening, and style-matched studio color grading (0 credits).
 */
export function stylizeScribbleLocal(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  style: ScribbleStyle = 'product'
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  if (width <= 0 || height <= 0) return out;

  const palettes: Record<
    ScribbleStyle,
    { bg: [number, number, number]; mid: [number, number, number]; ink: [number, number, number] }
  > = {
    product: { bg: [242, 245, 250], mid: [176, 190, 212], ink: [26, 36, 56] },
    render3d: { bg: [26, 34, 52], mid: [96, 130, 184], ink: [236, 242, 255] },
    flat: { bg: [252, 247, 238], mid: [222, 132, 86], ink: [36, 29, 32] },
    interior: { bg: [238, 233, 224], mid: [164, 146, 124], ink: [42, 34, 28] },
  };
  const pal = palettes[style] ?? palettes.product;

  const total = width * height;
  const inkMask = new Float32Array(total);
  for (let p = 0; p < total; p++) {
    const i = p * 4;
    const a = src[i + 3] / 255;
    const luma = 0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2];
    const effL = luma * a + 255 * (1 - a);
    inkMask[p] = Math.max(0, Math.min(1, (235 - effL) / 180));
  }

  for (let y = 0; y < height; y++) {
    const ym = Math.max(0, y - 1);
    const xm0 = Math.max(0, -1);
    void xm0;
    for (let x = 0; x < width; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(width - 1, x + 1);
      const yp = Math.min(height - 1, y + 1);
      const p = y * width + x;
      const center = inkMask[p];
      // Soft halo around sketch strokes for studio blueprint depth
      const avg =
        (inkMask[ym * width + xm] +
          inkMask[ym * width + x] +
          inkMask[ym * width + xp] +
          inkMask[y * width + xm] +
          inkMask[y * width + xp] +
          inkMask[yp * width + xm] +
          inkMask[yp * width + x] +
          inkMask[yp * width + xp]) /
        8;
      // Subtle top-left lighting bevel
      const gx = inkMask[y * width + xp] - inkMask[y * width + xm];
      const gy = inkMask[yp * width + x] - inkMask[ym * width + x];
      const bevel = Math.max(-0.22, Math.min(0.22, (gx + gy) * 0.45));

      const t = Math.max(0, Math.min(1, center * 0.92 + avg * 0.22));
      const baseR =
        t < 0.5
          ? pal.bg[0] + (pal.mid[0] - pal.bg[0]) * (t * 2)
          : pal.mid[0] + (pal.ink[0] - pal.mid[0]) * ((t - 0.5) * 2);
      const baseG =
        t < 0.5
          ? pal.bg[1] + (pal.mid[1] - pal.bg[1]) * (t * 2)
          : pal.mid[1] + (pal.ink[1] - pal.mid[1]) * ((t - 0.5) * 2);
      const baseB =
        t < 0.5
          ? pal.bg[2] + (pal.mid[2] - pal.bg[2]) * (t * 2)
          : pal.mid[2] + (pal.ink[2] - pal.mid[2]) * ((t - 0.5) * 2);

      const shade = 1 + bevel;
      const i = p * 4;
      out[i] = clampByte(baseR * shade);
      out[i + 1] = clampByte(baseG * shade);
      out[i + 2] = clampByte(baseB * shade);
      out[i + 3] = 255;
    }
  }

  return out;
}
