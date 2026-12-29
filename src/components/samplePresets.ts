import presetLogoEmblem from '../assets/images/preset_logo_emblem_1798546847024.jpg';
import presetDtfArtwork from '../assets/images/preset_dtf_artwork_1798546847994.jpg';
import presetCuttingStencil from '../assets/images/preset_cutting_stencil_1798546847923.jpg';
import { SampleRasterItem } from '../engine/sampleImages';

export interface SampleDisplayPreset {
  name: string;
  subtitle: string;
  category: string;
  imageUrl?: string;
}

export const SAMPLE_DISPLAY_META: Record<string, SampleDisplayPreset> = {
  'geometric-emblem': {
    name: 'Logo Emblem & Badge',
    subtitle: 'Tepi tajam & warna solid untuk stiker/kaos',
    category: 'Logo',
    imageUrl: presetLogoEmblem,
  },
  'botanical-badge': {
    name: 'Desain Sablon DTF',
    subtitle: 'Lapisan organik halus, bebas bintik noise',
    category: 'DTF',
    imageUrl: presetDtfArtwork,
  },
  'cnc-mechanical': {
    name: 'Pola Cutting & CNC',
    subtitle: 'Sudut presisi & busur siap mesin potong',
    category: 'Cutting',
    imageUrl: presetCuttingStencil,
  },
};

export function getSampleDisplayMeta(sample: SampleRasterItem): SampleDisplayPreset {
  return (
    SAMPLE_DISPLAY_META[sample.id] ?? {
      name: sample.name,
      subtitle: sample.subtitle,
      category: 'Contoh',
    }
  );
}

const thumbCache = new Map<string, string>();

export function getSampleThumbnailUrl(sample: SampleRasterItem): string {
  const metaUrl = SAMPLE_DISPLAY_META[sample.id]?.imageUrl;
  if (metaUrl) return metaUrl;
  const existing = thumbCache.get(sample.id);
  if (existing) return existing;
  if (typeof document === 'undefined') return '';
  try {
    const canvas = document.createElement('canvas');
    canvas.width = sample.width;
    canvas.height = sample.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    sample.renderToCanvas(ctx, sample.width, sample.height);
    const url = canvas.toDataURL('image/png');
    thumbCache.set(sample.id, url);
    return url;
  } catch {
    return '';
  }
}

export function loadSampleAssetAsImageData(
  imageUrl: string,
  maxDim = 768
): Promise<{ imageData: ImageData; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const naturalW = img.naturalWidth || 512;
        const naturalH = img.naturalHeight || 512;
        const scale = Math.min(1, maxDim / Math.max(naturalW, naturalH));
        const width = Math.max(1, Math.round(naturalW * scale));
        const height = Math.max(1, Math.round(naturalH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable'));
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const imageData = ctx.getImageData(0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/png');
        resolve({ imageData, dataUrl });
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error(`Gagal memuat gambar preset: ${imageUrl}`));
    img.src = imageUrl;
  });
}
