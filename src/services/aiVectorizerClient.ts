import { getFirebaseAuthHeaders } from './authToken';

export type AiVectorizerOutputMode = 'pure_vector' | 'editable_svg';

export interface AiVectorizerStatus {
  configured: boolean;
  available: boolean;
  modelLoaded: boolean;
  gpuAvailable: boolean;
  model: string;
  device: string | null;
  message: string;
}

export interface AiVectorizeResponse {
  active: boolean;
  svg?: string;
  model?: string;
  device?: string;
  editable?: boolean;
  vectorOnly?: boolean;
  primitiveCount?: number;
  width?: number;
  height?: number;
  warnings?: string[];
  unsupportedElements?: string[];
  error?: string;
  errorCode?: string;
  statusCode?: number;
}

export function createDefaultAiVectorizerStatus(
  message = 'Memeriksa status layanan AI Vectorizer (StarVector 1B)...'
): AiVectorizerStatus {
  return {
    configured: false,
    available: false,
    modelLoaded: false,
    gpuAvailable: false,
    model: 'starvector/starvector-1b-im2svg',
    device: null,
    message,
  };
}

export async function fetchAiVectorizerStatus(): Promise<AiVectorizerStatus> {
  try {
    const res = await fetch('/api/vectorize/ai/status', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return createDefaultAiVectorizerStatus(
        `Status AI Vectorizer tidak tersedia (HTTP ${res.status}). Classic Vectorizer tetap aktif.`
      );
    }
    return (await res.json()) as AiVectorizerStatus;
  } catch {
    return createDefaultAiVectorizerStatus(
      'Tidak dapat menghubungi endpoint /api/vectorize/ai/status. Classic Vectorizer lokal tetap aktif.'
    );
  }
}

export async function runAiVectorize(params: {
  imageBase64: string;
  maxLength?: number;
  outputMode?: AiVectorizerOutputMode;
}): Promise<AiVectorizeResponse> {
  try {
    const authHeaders = await getFirebaseAuthHeaders();
    const res = await fetch('/api/vectorize/ai', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...authHeaders,
      },
      body: JSON.stringify({
        imageBase64: params.imageBase64,
        maxLength: params.maxLength ?? 2048,
        outputMode: params.outputMode ?? 'pure_vector',
      }),
    });

    const rawText = await res.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      return {
        active: false,
        statusCode: res.status,
        error: `Server AI Vectorizer mengembalikan respons non-JSON (HTTP ${res.status}).`,
      };
    }

    if (!res.ok) {
      return {
        active: false,
        statusCode: res.status,
        errorCode: typeof parsed.errorCode === 'string' ? parsed.errorCode : undefined,
        error:
          typeof parsed.error === 'string'
            ? parsed.error
            : res.status === 401
              ? 'Silakan masuk dengan akun Google terverifikasi terlebih dahulu untuk memakai AI Vectorizer.'
              : `Inferensi AI Vectorizer gagal (HTTP ${res.status}).`,
      };
    }

    return {
      active: true,
      svg: String(parsed.svg ?? ''),
      model: typeof parsed.model === 'string' ? parsed.model : 'starvector/starvector-1b-im2svg',
      device: typeof parsed.device === 'string' ? parsed.device : 'cuda',
      editable: Boolean(parsed.editable ?? true),
      vectorOnly: Boolean(parsed.vectorOnly ?? true),
      primitiveCount:
        typeof parsed.primitiveCount === 'number' ? parsed.primitiveCount : undefined,
      width: typeof parsed.width === 'number' ? parsed.width : undefined,
      height: typeof parsed.height === 'number' ? parsed.height : undefined,
      warnings: Array.isArray(parsed.warnings)
        ? parsed.warnings.filter((w): w is string => typeof w === 'string')
        : [],
      unsupportedElements: Array.isArray(parsed.unsupportedElements)
        ? parsed.unsupportedElements.filter((u): u is string => typeof u === 'string')
        : [],
    };
  } catch {
    return {
      active: false,
      error: 'Koneksi ke /api/vectorize/ai gagal atau timeout. Periksa koneksi atau gunakan Classic Vectorizer.',
    };
  }
}
