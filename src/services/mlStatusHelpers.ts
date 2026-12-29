export interface MlServiceStatus {
  configured: boolean;
  available: boolean;
  checkpointLoaded: boolean;
  upscaleAvailable?: boolean;
  removeBgAvailable?: boolean;
  removeBgModel?: string | null;
  restoreFaceAvailable?: boolean;
  restoreFaceModel?: string | null;
  scribbleAvailable?: boolean;
  imageTo3dAvailable?: boolean;
  version: string | null;
  arch: string | null;
  device: string | null;
  fallbackEngine: 'typescript_planar_worker';
  message: string;
}

/**
 * Validates server-side ML_INFERENCE_URL ensuring strictly http:/https: scheme.
 */
export function validateMlInferenceBaseUrl(rawUrl: string | undefined | null): URL | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function createFallbackMlStatus(message: string): MlServiceStatus {
  return {
    configured: false,
    available: false,
    checkpointLoaded: false,
    version: null,
    arch: null,
    device: null,
    fallbackEngine: 'typescript_planar_worker',
    message,
  };
}
