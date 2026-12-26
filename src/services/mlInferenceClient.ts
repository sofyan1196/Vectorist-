export interface MlServiceStatus {
  configured: boolean;
  available: boolean;
  checkpointLoaded: boolean;
  version: string | null;
  arch: string | null;
  device: string | null;
  fallbackEngine: 'typescript_planar_worker';
  message: string;
}

export interface MlInferenceGuidance {
  active: boolean;
  fallbackEngine: 'typescript_planar_worker';
  modelVersion?: string;
  arch?: string;
  foregroundRatio?: number;
  edgeDensity?: number;
  cornerCountEstimate?: number;
  primitiveHint?: string;
  recommendedRestoration?: 'off' | 'light' | 'strong';
  reason?: string;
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

export async function fetchMlServiceStatus(): Promise<MlServiceStatus> {
  try {
    const res = await fetch('/api/ml/status', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return createFallbackMlStatus(
        `Status ML service tidak tersedia (HTTP ${res.status}); berjalan di engine TypeScript lokal.`
      );
    }
    return (await res.json()) as MlServiceStatus;
  } catch {
    return createFallbackMlStatus(
      'Layanan inferensi PyTorch eksternal tidak aktif; berjalan di engine TypeScript lokal.'
    );
  }
}

export async function runMlSegmentAnalysis(
  imageBase64: string
): Promise<MlInferenceGuidance> {
  try {
    const res = await fetch('/api/ml/segment', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ imageBase64 }),
    });
    const raw = (await res.json()) as MlInferenceGuidance & { error?: string };
    if (!res.ok) {
      return {
        active: false,
        fallbackEngine: 'typescript_planar_worker',
        reason: raw.error ?? `HTTP ${res.status}`,
      };
    }
    return raw;
  } catch {
    return {
      active: false,
      fallbackEngine: 'typescript_planar_worker',
      reason: 'Gagal menghubungi endpoint /api/ml/segment.',
    };
  }
}

