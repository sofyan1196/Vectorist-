import { getFirebaseAuthHeaders } from './authToken';
import {
  createFallbackMlStatus,
  MlServiceStatus,
  validateMlInferenceBaseUrl,
} from './mlStatusHelpers';

export { createFallbackMlStatus, validateMlInferenceBaseUrl };
export type { MlServiceStatus };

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
  mapWidth?: number;
  mapHeight?: number;
  maskPngBase64?: string;
  edgePngBase64?: string;
  cornerPngBase64?: string;
  reason?: string;
}

export interface MlUpscaleResult {
  active: boolean;
  fallbackEngine: 'typescript_upscaler';
  imageBase64?: string;
  width?: number;
  height?: number;
  scale?: 2 | 4;
  engine?: string;
  modelVersion?: string;
  reason?: string;
}

export interface MlRemoveBgResult {
  active: boolean;
  fallbackEngine: 'local_flood_fill';
  imageBase64?: string;
  width?: number;
  height?: number;
  engine?: string;
  modelVersion?: string;
  reason?: string;
}

export interface MlRestoreFaceResult {
  active: boolean;
  fallbackEngine: 'local_clarity';
  imageBase64?: string;
  width?: number;
  height?: number;
  fidelity?: number;
  upscale?: 1 | 2;
  engine?: string;
  modelVersion?: string;
  reason?: string;
}

export interface MlScribbleResult {
  active: boolean;
  fallbackEngine: 'local_sketch_stylizer';
  imageBase64?: string;
  width?: number;
  height?: number;
  engine?: string;
  reason?: string;
}

export interface MlImageTo3dResult {
  active: boolean;
  fallbackEngine: 'local_relief_3d';
  glbBase64?: string;
  engine?: string;
  reason?: string;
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
  imageBase64: string,
  options?: { returnMaps?: boolean }
): Promise<MlInferenceGuidance> {
  const returnMaps = options?.returnMaps === true;
  try {
    const authHeaders = await getFirebaseAuthHeaders();
    const res = await fetch('/api/ml/segment', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ imageBase64, returnMaps }),
    });
    const raw = (await res.json()) as MlInferenceGuidance & { error?: string };
    if (!res.ok) {
      return {
        active: false,
        fallbackEngine: 'typescript_planar_worker',
        reason:
          res.status === 401
            ? raw.error ?? 'Silakan masuk dengan akun Google terlebih dahulu untuk memakai analisis ML.'
            : raw.error ?? `HTTP ${res.status}`,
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

export async function runMlUpscale(
  imageBase64: string,
  scale: 2 | 4
): Promise<MlUpscaleResult> {
  try {
    const authHeaders = await getFirebaseAuthHeaders();
    const res = await fetch('/api/ml/upscale', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ imageBase64, scale }),
    });
    const raw = (await res.json()) as MlUpscaleResult & { error?: string };
    if (!res.ok) {
      return {
        active: false,
        fallbackEngine: 'typescript_upscaler',
        reason:
          res.status === 401
            ? raw.error ?? 'Silakan masuk dengan akun Google terlebih dahulu untuk memakai Upscale GPU; otomatis beralih ke mesin Lokal.'
            : raw.error ?? `HTTP ${res.status}`,
      };
    }
    return raw;
  } catch {
    return {
      active: false,
      fallbackEngine: 'typescript_upscaler',
      reason: 'Gagal menghubungi endpoint /api/ml/upscale.',
    };
  }
}

export async function runMlRemoveBg(
  imageBase64: string
): Promise<MlRemoveBgResult> {
  try {
    const authHeaders = await getFirebaseAuthHeaders();
    const res = await fetch('/api/ml/remove-bg', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ imageBase64 }),
    });
    const raw = (await res.json()) as MlRemoveBgResult & { error?: string };
    if (!res.ok) {
      return {
        active: false,
        fallbackEngine: 'local_flood_fill',
        reason:
          res.status === 401
            ? raw.error ??
              'Silakan masuk dengan akun Google terlebih dahulu untuk memakai Hapus Background AI; otomatis beralih ke mesin Lokal.'
            : raw.error ?? `HTTP ${res.status}`,
      };
    }
    return raw;
  } catch {
    return {
      active: false,
      fallbackEngine: 'local_flood_fill',
      reason: 'Gagal menghubungi endpoint /api/ml/remove-bg.',
    };
  }
}

export async function runMlRestoreFace(
  imageBase64: string,
  fidelity = 0.7,
  upscale: 1 | 2 = 1
): Promise<MlRestoreFaceResult> {
  try {
    const authHeaders = await getFirebaseAuthHeaders();
    const res = await fetch('/api/ml/restore-face', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ imageBase64, fidelity, upscale }),
    });
    const raw = (await res.json()) as MlRestoreFaceResult & { error?: string };
    if (!res.ok) {
      return {
        active: false,
        fallbackEngine: 'local_clarity',
        reason:
          res.status === 401
            ? raw.error ??
              'Silakan masuk dengan akun Google terlebih dahulu untuk memakai Restorasi Wajah AI; otomatis beralih ke mesin Lokal.'
            : raw.error ?? `HTTP ${res.status}`,
      };
    }
    return raw;
  } catch {
    return {
      active: false,
      fallbackEngine: 'local_clarity',
      reason: 'Gagal menghubungi endpoint /api/ml/restore-face.',
    };
  }
}

export async function runMlScribble(
  imageBase64: string,
  prompt: string,
  style: string
): Promise<MlScribbleResult> {
  try {
    const authHeaders = await getFirebaseAuthHeaders();
    const res = await fetch('/api/ml/scribble', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ imageBase64, prompt, style }),
    });
    const raw = (await res.json()) as MlScribbleResult & { error?: string };
    if (!res.ok) {
      return {
        active: false,
        fallbackEngine: 'local_sketch_stylizer',
        reason: raw.error ?? `HTTP ${res.status}`,
      };
    }
    return raw;
  } catch {
    return {
      active: false,
      fallbackEngine: 'local_sketch_stylizer',
      reason: 'Gagal menghubungi endpoint /api/ml/scribble.',
    };
  }
}

export async function runMlImageTo3d(
  imageBase64: string
): Promise<MlImageTo3dResult> {
  try {
    const authHeaders = await getFirebaseAuthHeaders();
    const res = await fetch('/api/ml/image-to-3d', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({ imageBase64 }),
    });
    const raw = (await res.json()) as MlImageTo3dResult & { error?: string };
    if (!res.ok) {
      return {
        active: false,
        fallbackEngine: 'local_relief_3d',
        reason: raw.error ?? `HTTP ${res.status}`,
      };
    }
    return raw;
  } catch {
    return {
      active: false,
      fallbackEngine: 'local_relief_3d',
      reason: 'Gagal menghubungi endpoint /api/ml/image-to-3d.',
    };
  }
}

