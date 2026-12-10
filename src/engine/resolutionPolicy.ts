import { InputResolutionMode } from './types';

export interface ResolutionAssessment {
  naturalWidth: number;
  naturalHeight: number;
  naturalPixels: number;
  fastPreviewWidth: number;
  fastPreviewHeight: number;
  hasSeparateFastPreview: boolean;
  estimatedMemoryMb: number;
  isLargeImage: boolean;
  isVeryLargeImage: boolean;
  memoryWarning: string | null;
}

export const FAST_PREVIEW_MAX_DIM = 800;
export const LARGE_IMAGE_PIXEL_THRESHOLD = 1_200_000;
export const VERY_LARGE_IMAGE_PIXEL_THRESHOLD = 4_000_000;

/**
 * Computes exact natural dimensions (never silently cropping to 800px),
 * Fast Preview downscale bounds (<= 800px), and memory usage estimates for large uploads.
 */
export function assessInputResolution(
  naturalWidth: number,
  naturalHeight: number
): ResolutionAssessment {
  const w = Math.max(1, Math.round(naturalWidth));
  const h = Math.max(1, Math.round(naturalHeight));
  const naturalPixels = w * h;

  const fastScale = Math.min(1, FAST_PREVIEW_MAX_DIM / Math.max(w, h));
  const fastPreviewWidth = Math.max(8, Math.round(w * fastScale));
  const fastPreviewHeight = Math.max(8, Math.round(h * fastScale));
  const hasSeparateFastPreview = fastScale < 1;

  // Approximate memory footprint across RGBA source + label/region/graph buffers (~44 bytes/px)
  const estimatedMemoryMb = Math.round(((naturalPixels * 44) / (1024 * 1024)) * 10) / 10;
  const isLargeImage = naturalPixels >= LARGE_IMAGE_PIXEL_THRESHOLD;
  const isVeryLargeImage = naturalPixels >= VERY_LARGE_IMAGE_PIXEL_THRESHOLD;

  let memoryWarning: string | null = null;
  if (isVeryLargeImage) {
    memoryWarning = `Gambar beresolusi sangat tinggi (${w}×${h} px, estimasi memori ~${estimatedMemoryMb} MB). Gunakan Fast Preview untuk penyetelan cepat, lalu beralih ke High Quality untuk hasil akhir.`;
  } else if (isLargeImage) {
    memoryWarning = `Gambar berukuran besar (${w}×${h} px, estimasi memori ~${estimatedMemoryMb} MB). Diproses di Web Worker agar antarmuka tetap responsif.`;
  }

  return {
    naturalWidth: w,
    naturalHeight: h,
    naturalPixels,
    fastPreviewWidth,
    fastPreviewHeight,
    hasSeparateFastPreview,
    estimatedMemoryMb,
    isLargeImage,
    isVeryLargeImage,
    memoryWarning,
  };
}

export function getDimensionsForResolutionMode(
  assessment: ResolutionAssessment,
  mode: InputResolutionMode
): { width: number; height: number } {
  if (mode === 'fast_preview' && assessment.hasSeparateFastPreview) {
    return {
      width: assessment.fastPreviewWidth,
      height: assessment.fastPreviewHeight,
    };
  }
  return {
    width: assessment.naturalWidth,
    height: assessment.naturalHeight,
  };
}
