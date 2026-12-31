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

export const MAX_ML_MAP_BASE64_CHARS = 4_000_000;
export const MAX_ML_MAP_DIMENSION = 2048;
export const MAX_ML_SEGMENT_RESPONSE_BYTES = 14_000_000;

const PNG_MAGIC_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function decodeFirstBase64Bytes(cleanB64: string, maxBytes: number): Uint8Array | null {
  const sliceLen = Math.min(cleanB64.length, Math.ceil(maxBytes / 3) * 4);
  const head = cleanB64.slice(0, sliceLen);
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(head, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, Math.min(buf.byteLength, maxBytes));
  }
  if (typeof atob === 'function') {
    const bin = atob(head);
    const len = Math.min(bin.length, maxBytes);
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return null;
}

/**
 * Strictly validates an upstream grayscale guidance map encoded as raw base64 PNG:
 * checks string bounds, valid base64 alphabet/padding, and PNG magic header bytes.
 */
export function validateGuidanceMapPngBase64(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (
    trimmed.length < 16 ||
    trimmed.length > MAX_ML_MAP_BASE64_CHARS ||
    trimmed.length % 4 !== 0
  ) {
    return null;
  }
  if (!STRICT_BASE64_RE.test(trimmed)) return null;
  const header = decodeFirstBase64Bytes(trimmed, PNG_MAGIC_BYTES.length);
  if (!header || header.length < PNG_MAGIC_BYTES.length) return null;
  for (let i = 0; i < PNG_MAGIC_BYTES.length; i++) {
    if (header[i] !== PNG_MAGIC_BYTES[i]) return null;
  }
  return trimmed;
}

export interface ValidatedGuidanceMapsResponse {
  mapWidth?: number;
  mapHeight?: number;
  maskPngBase64?: string;
  edgePngBase64?: string;
  cornerPngBase64?: string;
}

/**
 * Validates optional probability map fields returned by FastAPI `/v1/infer/restore-segment`.
 * Drops oversized, malformed, or non-PNG fields safely without throwing.
 */
export function validateMlGuidancePayload(
  payload: Record<string, unknown>,
  returnMapsRequested: boolean
): ValidatedGuidanceMapsResponse {
  if (!returnMapsRequested) return {};
  const rawW = payload.width;
  const rawH = payload.height;
  const validDims =
    typeof rawW === 'number' &&
    typeof rawH === 'number' &&
    Number.isInteger(rawW) &&
    Number.isInteger(rawH) &&
    rawW > 0 &&
    rawH > 0 &&
    rawW <= MAX_ML_MAP_DIMENSION &&
    rawH <= MAX_ML_MAP_DIMENSION;
  if (!validDims) return {};

  const maskPngBase64 = validateGuidanceMapPngBase64(payload.mask_png_base64);
  const edgePngBase64 = validateGuidanceMapPngBase64(payload.edge_png_base64);
  const cornerPngBase64 = validateGuidanceMapPngBase64(payload.corner_png_base64);
  if (!maskPngBase64 && !edgePngBase64 && !cornerPngBase64) return {};

  return {
    mapWidth: rawW,
    mapHeight: rawH,
    ...(maskPngBase64 ? { maskPngBase64 } : {}),
    ...(edgePngBase64 ? { edgePngBase64 } : {}),
    ...(cornerPngBase64 ? { cornerPngBase64 } : {}),
  };
}

