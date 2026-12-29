import { SampleRasterItem } from '../engine/sampleImages';

export interface SampleDisplayPreset {
  name: string;
  subtitle: string;
  category: string;
}

export const SAMPLE_DISPLAY_META: Record<string, SampleDisplayPreset> = {
  'geometric-emblem': {
    name: 'Logo Emblem & Badge',
    subtitle: 'Tepi tajam & warna solid untuk stiker/kaos',
    category: 'Logo',
  },
  'botanical-badge': {
    name: 'Desain Sablon DTF',
    subtitle: 'Lapisan organik halus, bebas bintik noise',
    category: 'DTF',
  },
  'cnc-mechanical': {
    name: 'Pola Cutting & CNC',
    subtitle: 'Sudut presisi & busur siap mesin potong',
    category: 'Cutting',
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
