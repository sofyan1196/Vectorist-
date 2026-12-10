import { injectSvgBackground } from './svgOptimizer';

export type PngExportScale = 1 | 2 | 4;

export interface PngExportOptions {
  scale: PngExportScale;
  backgroundColor?: string | null;
}

export function buildPngExportSvg(
  svg: string,
  baseWidth: number,
  baseHeight: number,
  options: PngExportOptions
): { svg: string; targetWidth: number; targetHeight: number } {
  const scale = options.scale;
  const targetWidth = Math.max(1, Math.round(baseWidth * scale));
  const targetHeight = Math.max(1, Math.round(baseHeight * scale));

  let scaledSvg = svg.replace(/<svg\b([^>]*)>/i, (_, attrs: string) => {
    const cleaned = attrs
      .replace(/\s+width="[^"]*"/gi, '')
      .replace(/\s+height="[^"]*"/gi, '');
    return `<svg${cleaned} width="${targetWidth}" height="${targetHeight}">`;
  });

  if (options.backgroundColor) {
    scaledSvg = injectSvgBackground(scaledSvg, options.backgroundColor);
  }

  return { svg: scaledSvg, targetWidth, targetHeight };
}

/**
 * Rasterizes the vector SVG to a lossless high-DPI PNG Blob at 1x, 2x, or 4x resolution
 * with optional transparent or custom solid background color.
 */
export async function exportSvgToPngBlob(
  svg: string,
  baseWidth: number,
  baseHeight: number,
  options: PngExportOptions
): Promise<{ blob: Blob; width: number; height: number }> {
  const { svg: scaledSvg, targetWidth, targetHeight } = buildPngExportSvg(
    svg,
    baseWidth,
    baseHeight,
    options
  );

  const svgBlob = new Blob([scaledSvg], {
    type: 'image/svg+xml;charset=utf-8',
  });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error('Gagal merender SVG ke gambar PNG.'));
      el.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Konteks Canvas 2D tidak tersedia untuk ekspor PNG.');
    }

    ctx.clearRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error('Gagal mengonversi kanvas ke PNG.'));
        },
        'image/png'
      );
    });

    return { blob, width: targetWidth, height: targetHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}
