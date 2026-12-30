import { validateAndSanitizeSvg } from '../engine/svgSecurity.ts';
import type { AiVectorizerOutputMode, AiVectorizerStatus } from './aiVectorizerClient';

export const MAX_AI_VECTOR_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const DEFAULT_AI_VECTOR_TIMEOUT_MS = 90_000;

const DATA_URL_MIME_RE = /^data:image\/(png|jpeg|jpg|webp);base64,/i;

export interface ValidatedVectorizeInput {
  imageBase64: string;
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  byteLength: number;
  maxLength: number;
  outputMode: AiVectorizerOutputMode;
}

function detectImageFormatFromBytes(
  bytes: Buffer
): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (bytes.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // WEBP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function validateAiVectorizeInput(
  body: unknown
): { ok: true; value: ValidatedVectorizeInput } | { ok: false; status: number; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, status: 400, error: 'Payload permintaan JSON tidak valid.' };
  }
  const obj = body as Record<string, unknown>;
  const rawImage = obj.imageBase64;
  if (typeof rawImage !== 'string' || rawImage.trim().length < 16) {
    return { ok: false, status: 400, error: 'Data gambar imageBase64 tidak ditemukan.' };
  }

  const trimmed = rawImage.trim();
  if (trimmed.length > 14_500_000) {
    return {
      ok: false,
      status: 413,
      error: 'Ukuran gambar melebihi batas maksimal 10 MB.',
    };
  }

  const dataUrlMatch = trimmed.match(DATA_URL_MIME_RE);
  if (trimmed.startsWith('data:') && !dataUrlMatch) {
    return {
      ok: false,
      status: 400,
      error: 'Format gambar tidak didukung. Hanya PNG, JPG/JPEG, dan WebP yang diizinkan.',
    };
  }

  const cleanB64 = trimmed.replace(DATA_URL_MIME_RE, '');
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(cleanB64)) {
    return { ok: false, status: 400, error: 'Encoding base64 gambar tidak valid.' };
  }

  const bytes = Buffer.from(cleanB64, 'base64');
  if (bytes.length === 0 || bytes.length > MAX_AI_VECTOR_IMAGE_BYTES) {
    return {
      ok: false,
      status: 413,
      error: 'Ukuran gambar kosong atau melebihi batas maksimal 10 MB.',
    };
  }

  const detectedMime = detectImageFormatFromBytes(bytes);
  if (!detectedMime) {
    return {
      ok: false,
      status: 400,
      error: 'Berkas bukan gambar PNG, JPG, atau WebP yang valid.',
    };
  }

  const rawMaxLen = Number(obj.maxLength ?? 2048);
  const maxLength = Number.isFinite(rawMaxLen)
    ? Math.max(256, Math.min(8192, Math.round(rawMaxLen)))
    : 2048;

  const outputMode: AiVectorizerOutputMode =
    obj.outputMode === 'editable_svg' ? 'editable_svg' : 'pure_vector';

  return {
    ok: true,
    value: {
      imageBase64: `data:${detectedMime};base64,${bytes.toString('base64')}`,
      mimeType: detectedMime,
      byteLength: bytes.length,
      maxLength,
      outputMode,
    },
  };
}

export function buildVectorSpaceStatusFromHealth(params: {
  configured: boolean;
  reachable: boolean;
  httpStatus?: number;
  healthPayload?: Record<string, unknown> | null;
}): AiVectorizerStatus {
  if (!params.configured) {
    return {
      configured: false,
      available: false,
      modelLoaded: false,
      gpuAvailable: false,
      model: 'starvector/starvector-1b-im2svg',
      device: null,
      message:
        'VECTOR_SPACE_URL belum dikonfigurasi. Anda tetap bisa memakai Classic Vectorizer lokal.',
    };
  }

  if (!params.reachable) {
    return {
      configured: true,
      available: false,
      modelLoaded: false,
      gpuAvailable: false,
      model: 'starvector/starvector-1b-im2svg',
      device: null,
      message: params.httpStatus
        ? `Vector Space merespons HTTP ${params.httpStatus}. Pastikan Space aktif dan tidak error.`
        : 'Tidak dapat terhubung ke Vector Space (Hugging Face Space mungkin sedang tidur atau URL salah).',
    };
  }

  const p = params.healthPayload ?? {};
  const isCombinedMlSpace =
    'checkpoint_loaded' in p ||
    'upscale_loaded' in p ||
    'has_vectorize' in p ||
    'starvector_lazy' in p;
  const hasVectorize = Boolean(p.has_vectorize ?? !isCombinedMlSpace);

  if (!hasVectorize) {
    return {
      configured: true,
      available: false,
      modelLoaded: false,
      gpuAvailable: Boolean(p.gpu_available),
      model: 'starvector/starvector-1b-im2svg',
      device: typeof p.device === 'string' ? p.device : null,
      message:
        'Space ML terhubung, namun pembaruan endpoint /v1/vectorize (StarVector 1B) belum di-upload ke Space tersebut. Classic Vectorizer tetap aktif.',
    };
  }

  const model =
    typeof p.starvector_model === 'string' && p.starvector_model.trim()
      ? p.starvector_model.trim()
      : typeof p.model === 'string' && p.model.trim()
        ? p.model.trim()
        : 'starvector/starvector-1b-im2svg';
  const starvectorLazy = Boolean(p.starvector_lazy);
  const modelLoaded = Boolean(p.starvector_loaded ?? p.model_loaded);
  const gpuAvailable = Boolean(p.gpu_available);
  const device = typeof p.device === 'string' ? p.device : null;
  const loadErr =
    typeof p.starvector_error === 'string' && p.starvector_error.trim()
      ? p.starvector_error.trim()
      : typeof p.error === 'string' && p.error.trim()
        ? p.error.trim()
        : null;

  let message: string;
  if (loadErr) {
    message = `Space terhubung, namun model StarVector bermasalah: ${loadErr}`;
  } else if (!modelLoaded && starvectorLazy) {
    message = `Model ${model} siap di Space (lazy-load: otomatis dimuat saat tombol AI Vectorize dijalankan).`;
  } else if (!modelLoaded) {
    message = 'Space terhubung, namun model StarVector 1B belum termuat.';
  } else if (!gpuAvailable) {
    message = `Model ${model} termuat (${device ?? 'cpu'}), menunggu slot ZeroGPU / GPU CUDA.`;
  } else {
    message = `Model ${model} aktif pada ${device ?? 'cuda'} dan siap memvektorisasi.`;
  }

  return {
    configured: true,
    available: hasVectorize && !loadErr,
    modelLoaded,
    gpuAvailable,
    model,
    device,
    message,
  };
}

export function processUpstreamVectorizeResponse(
  upstreamJson: Record<string, unknown>,
  outputMode: AiVectorizerOutputMode
):
  | {
      ok: true;
      data: {
        svg: string;
        model: string;
        device: string;
        editable: boolean;
        vectorOnly: boolean;
        primitiveCount: number;
        width: number;
        height: number;
        warnings: string[];
        unsupportedElements: string[];
      };
    }
  | { ok: false; status: number; error: string } {
  const rawSvg = typeof upstreamJson.svg === 'string' ? upstreamJson.svg : '';
  if (!rawSvg.trim()) {
    return {
      ok: false,
      status: 502,
      error: 'Hugging Face Space tidak mengembalikan data SVG.',
    };
  }

  const pureVector = outputMode === 'pure_vector';
  const check = validateAndSanitizeSvg(rawSvg, { pureVector });
  if (!check.valid) {
    return {
      ok: false,
      status: 422,
      error: check.error ?? 'Output SVG gagal melewati validasi keamanan.',
    };
  }

  return {
    ok: true,
    data: {
      svg: check.svg,
      model:
        typeof upstreamJson.model === 'string' && upstreamJson.model.trim()
          ? upstreamJson.model.trim()
          : 'starvector/starvector-1b-im2svg',
      device:
        typeof upstreamJson.device === 'string' && upstreamJson.device.trim()
          ? upstreamJson.device.trim()
          : 'cuda',
      editable: Boolean(upstreamJson.editable ?? true),
      vectorOnly: check.vectorOnly,
      primitiveCount: check.primitiveCount,
      width: check.width,
      height: check.height,
      warnings: check.warnings,
      unsupportedElements: check.unsupportedElements,
    },
  };
}
