import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  createFallbackMlStatus,
  validateMlInferenceBaseUrl,
} from './src/services/mlInferenceClient.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 10;

function createIpRateLimiter(maxRequests: number, windowMs: number): express.RequestHandler {
  const buckets = new Map<string, number[]>();

  return (req, res, next) => {
    const now = Date.now();
    const cutoff = now - windowMs;
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${ip}:${req.path}`;

    if (buckets.size > 5000) {
      for (const [k, stamps] of buckets) {
        const recent = stamps.filter((t) => t > cutoff);
        if (recent.length === 0) {
          buckets.delete(k);
        } else {
          buckets.set(k, recent);
        }
      }
    }

    const recent = (buckets.get(key) ?? []).filter((t) => t > cutoff);
    if (recent.length >= maxRequests) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).type('application/json').json({
        errorCode: 'RATE_LIMITED',
        error:
          'Terlalu banyak permintaan. Batas maksimal 10 permintaan per 10 menit. Silakan coba lagi nanti.',
        retryAfterSeconds,
      });
      return;
    }

    recent.push(now);
    buckets.set(key, recent);
    next();
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '15mb' }));
  const heavyApiRateLimiter = createIpRateLimiter(
    RATE_LIMIT_MAX_REQUESTS,
    RATE_LIMIT_WINDOW_MS
  );

  app.get('/api/health', (_req, res) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    const hasKey = Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
    const hasMlUrl = Boolean(validateMlInferenceBaseUrl(process.env.ML_INFERENCE_URL));
    res.type('application/json').json({ ok: true, hasApiKey: hasKey, hasMlInference: hasMlUrl });
  });

  app.get('/api/ml/status', async (_req, res) => {
    const baseUrl = validateMlInferenceBaseUrl(process.env.ML_INFERENCE_URL);
    if (!baseUrl) {
      res.type('application/json').json(
        createFallbackMlStatus(
          'ML_INFERENCE_URL belum diatur. Menggunakan engine Geometri Komputasi TypeScript di Web Worker.'
        )
      );
      return;
    }

    try {
      const target = new URL('/health', baseUrl);
      const upstream = await fetch(target.toString(), {
        method: 'GET',
        signal: AbortSignal.timeout(8000),
        headers: { Accept: 'application/json' },
      });
      if (!upstream.ok) {
        res.type('application/json').json({
          ...createFallbackMlStatus(
            `Layanan ML merespons HTTP ${upstream.status}; fallback ke engine TypeScript lokal.`
          ),
          configured: true,
        });
        return;
      }
      const data = (await upstream.json()) as {
        checkpoint_loaded?: boolean;
        version?: string;
        arch?: string;
        device?: string;
      };
      res.type('application/json').json({
        configured: true,
        available: true,
        checkpointLoaded: Boolean(data.checkpoint_loaded),
        version: data.version ?? null,
        arch: data.arch ?? null,
        device: data.device ?? null,
        fallbackEngine: 'typescript_planar_worker',
        message: data.checkpoint_loaded
          ? `Model PyTorch ${data.arch ?? 'unet'} v${data.version ?? '0.1.0'} aktif (${data.device ?? 'cpu'}).`
          : 'Server FastAPI aktif namun checkpoint model terlatih belum dimuat; berjalan pada fallback engine TypeScript.',
      });
    } catch {
      res.type('application/json').json({
        ...createFallbackMlStatus(
          'Layanan ML eksternal tidak terjangkau; menggunakan fallback engine TypeScript lokal.'
        ),
        configured: true,
      });
    }
  });

  app.post('/api/ml/segment', heavyApiRateLimiter, async (req, res) => {
    const { imageBase64 } = req.body as { imageBase64?: unknown };
    if (
      typeof imageBase64 !== 'string' ||
      imageBase64.length < 16 ||
      imageBase64.length > 10_000_000
    ) {
      res.status(400).type('application/json').json({
        error: 'Data imageBase64 tidak valid atau melebihi batas ukuran (10 MB).',
      });
      return;
    }

    const baseUrl = validateMlInferenceBaseUrl(process.env.ML_INFERENCE_URL);
    if (!baseUrl) {
      res.type('application/json').json({
        active: false,
        fallbackEngine: 'typescript_planar_worker',
        reason: 'ML_INFERENCE_URL belum dikonfigurasi.',
      });
      return;
    }

    try {
      const target = new URL('/v1/infer/restore-segment', baseUrl);
      const upstream = await fetch(target.toString(), {
        method: 'POST',
        signal: AbortSignal.timeout(25000),
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          image_base64: imageBase64,
          return_maps: false,
        }),
      });
      const payload = (await upstream.json()) as Record<string, unknown>;
      if (!upstream.ok) {
        res.type('application/json').json({
          active: false,
          fallbackEngine: 'typescript_planar_worker',
          reason: String(payload.detail ?? `Inference HTTP ${upstream.status}`),
        });
        return;
      }
      res.type('application/json').json({
        active: true,
        fallbackEngine: 'typescript_planar_worker',
        modelVersion: payload.model_version,
        arch: payload.arch,
        foregroundRatio: payload.foreground_ratio,
        edgeDensity: payload.edge_density,
        cornerCountEstimate: payload.corner_count_estimate,
        primitiveHint: payload.primitive_hint,
        recommendedRestoration: payload.recommended_restoration,
      });
    } catch {
      res.type('application/json').json({
        active: false,
        fallbackEngine: 'typescript_planar_worker',
        reason: 'Timeout atau gagal terhubung ke layanan inferensi PyTorch.',
      });
    }
  });

  app.post('/api/ai/analyze', heavyApiRateLimiter, async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).type('application/json').json({
        errorCode: 'MISSING_API_KEY',
        error:
          'GEMINI_API_KEY belum dikonfigurasi pada panel Settings > Secrets. Silakan atur kunci API di Settings > Secrets untuk mengaktifkan AI Vision.',
      });
      return;
    }

    try {
      const { imageBase64, mimeType, currentStats, paletteHexes, degradationInfo } = req.body as {
        imageBase64?: string;
        mimeType?: string;
        currentStats?: {
          width: number;
          height: number;
          detectedColors: number;
          outputShapes: number;
          planarEdges: number;
          parameterizedCount: number;
        };
        paletteHexes?: string[];
        degradationInfo?: {
          isLowRes?: boolean;
          hasBlockNoise?: boolean;
          hasAliasing?: boolean;
          shouldSuggestRestoration?: boolean;
        };
      };

      if (!imageBase64 || typeof imageBase64 !== 'string') {
        res
          .status(400)
          .type('application/json')
          .json({ error: 'Data gambar base64 wajib disertakan.' });
        return;
      }

      const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, '');
      const safeMime = mimeType && mimeType.startsWith('image/') ? mimeType : 'image/png';

      const prompt = `Anda adalah arsitek Deep Learning & Geometri Komputasi untuk engine vektorisasi Naysoft Tracing Vectori (di buat oleh Sofyan Cititex Jember, serupa Vectorizer.AI).
Analisis gambar raster ini secara mendalam dalam Bahasa Indonesia untuk membantu proses vektorisasi presisi tinggi.

Konteks hasil awal engine planar:
- Dimensi: ${currentStats?.width ?? '-'}x${currentStats?.height ?? '-'} px
- Warna terdeteksi: ${currentStats?.detectedColors ?? '-'}
- Bentuk planar awal: ${currentStats?.outputShapes ?? '-'} (primitif terparameterisasi: ${currentStats?.parameterizedCount ?? '-'})
- Palet dominan: ${(paletteHexes || []).slice(0, 10).join(', ')}
- Deteksi degradasi awal: lowRes=${Boolean(degradationInfo?.isLowRes)}, blockNoise=${Boolean(degradationInfo?.hasBlockNoise)}, aliasing=${Boolean(degradationInfo?.hasAliasing)}

Tugas Anda:
1. Identifikasi jenis subjek gambar (tipografi/banner teks, logo, ikon geometris, ilustrasi berlapis, diagram teknis/CNC, stiker, dll).
2. Nilai qualityScore (0-100) kejernihan struktur raster dan apakah isDegradedOrPixelated (gambar pecah, resolusi rendah, blok JPEG/chroma halo di tepi teks, atau tepi bergerigi).
3. Nilai simetri (cermin/rotasi), sudut tajam vs sudut membulat, tepi kabur/anti-aliasing, atau detail tipis di bawah 1 px.
4. Identifikasi bentuk terparameterisasi yang tampak (lingkaran, elips, persegi panjang bersudut bulat, segitiga sama kaki, bintang, bentuk D).
5. Berikan rekomendasi apakah ada warna latar belakang yang sebaiknya dipetakan ke #00000000 (transparan) dari daftar palet di atas.
6. Berikan konfigurasi optimal:
   - max_colors: gunakan 0 (otomatis) untuk menjaga seluruh warna asli pada ilustrasi/stiker multi-warna, atau tentukan angka tepat (misal 2 atau 3) untuk logo/tipografi dua-warna yang mengalami halo warna campuran JPEG agar tepi teks bersih
   - min_area_px: 0.125 untuk gambar bersih, atau 1.5-3.0 untuk gambar bergerigi/pecah/artefak JPEG
   - palette_tolerance: 12-22 untuk gambar bersih/ilustrasi (agar warna mirip seperti putih vs krem tidak tergabung), 28-40 untuk gambar kompresi/JPEG dengan halo tepi
   - restoration_mode: 'off' (gambar vektor/bersih sangat tajam), 'light' (anti-aliasing kasar/tepi bergerigi ringan), atau 'strong' (gambar pecah/resolusi rendah/artefak JPEG/tepi bergerigi parah)
   - curve_error_tolerance: 0.35-0.48 untuk presisi tajam, 0.55-0.85 untuk meratakan kurva huruf/tepi yang bergerigi
   - shape_stacking: 'cutouts' atau 'stacked'
   - flatten_parameterized: boolean
   - curve_preset: 'full' | 'illustrator' | 'cad'
   - gap_filler_enabled: boolean
7. Tulis deskripsi teknis ringkas yang menjelaskan bagaimana jaringan Deep Learning & grafik vektor planar memodelkan gambar ini.`;

      let responseText = '{}';
      const maxAttempts = 3;
      let lastErr: unknown = null;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const response = await ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: safeMime,
                    data: cleanBase64,
                  },
                },
                { text: prompt },
              ],
            },
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              systemInstruction:
                'Berikan jawaban JSON terstruktur yang akurat, ringkas, dan teknis dalam Bahasa Indonesia.',
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  summary: { type: Type.STRING },
                  subjectType: { type: Type.STRING },
                  qualityScore: { type: Type.INTEGER },
                  isDegradedOrPixelated: { type: Type.BOOLEAN },
                  symmetryAssessment: { type: Type.STRING },
                  detectedPrimitives: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  edgeCharacteristics: { type: Type.STRING },
                  backgroundRecommendation: {
                    type: Type.OBJECT,
                    properties: {
                      shouldRemove: { type: Type.BOOLEAN },
                      targetHex: { type: Type.STRING },
                      reason: { type: Type.STRING },
                    },
                    required: ['shouldRemove', 'reason'],
                  },
                  recommendedConfig: {
                    type: Type.OBJECT,
                    properties: {
                      max_colors: { type: Type.INTEGER },
                      min_area_px: { type: Type.NUMBER },
                      palette_tolerance: { type: Type.INTEGER },
                      restoration_mode: { type: Type.STRING },
                      curve_error_tolerance: { type: Type.NUMBER },
                      shape_stacking: { type: Type.STRING },
                      flatten_parameterized: { type: Type.BOOLEAN },
                      curve_preset: { type: Type.STRING },
                      gap_filler_enabled: { type: Type.BOOLEAN },
                    },
                    required: [
                      'max_colors',
                      'min_area_px',
                      'palette_tolerance',
                      'restoration_mode',
                      'curve_error_tolerance',
                      'shape_stacking',
                      'flatten_parameterized',
                      'curve_preset',
                      'gap_filler_enabled',
                    ],
                  },
                  pipelineExplanation: { type: Type.STRING },
                },
                required: [
                  'summary',
                  'subjectType',
                  'qualityScore',
                  'isDegradedOrPixelated',
                  'symmetryAssessment',
                  'detectedPrimitives',
                  'edgeCharacteristics',
                  'backgroundRecommendation',
                  'recommendedConfig',
                  'pipelineExplanation',
                ],
              },
            },
          });

          responseText = (response.text || '{}').trim();
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          const errStatus = (err as { status?: number })?.status;
          const transient = errStatus === 429 || (typeof errStatus === 'number' && errStatus >= 500);
          if (transient && attempt < maxAttempts) {
            await sleep(400 * Math.pow(2, attempt - 1));
            continue;
          }
          throw err;
        }
      }

      if (lastErr) throw lastErr;

      const rawParsed = JSON.parse(responseText) as Record<string, unknown>;
      const rawRec = (rawParsed.recommendedConfig ?? {}) as Record<string, unknown>;
      const restMode =
        rawRec.restoration_mode === 'light' || rawRec.restoration_mode === 'strong'
          ? rawRec.restoration_mode
          : 'off';
      const stacking = rawRec.shape_stacking === 'stacked' ? 'stacked' : 'cutouts';
      const preset =
        rawRec.curve_preset === 'illustrator' || rawRec.curve_preset === 'cad'
          ? rawRec.curve_preset
          : 'full';

      const normalized = {
        ...rawParsed,
        qualityScore: Math.max(
          0,
          Math.min(100, Math.round(Number(rawParsed.qualityScore ?? 85) || 85))
        ),
        isDegradedOrPixelated: Boolean(rawParsed.isDegradedOrPixelated),
        recommendedConfig: {
          max_colors: Math.max(
            0,
            Math.min(256, Math.round(Number(rawRec.max_colors ?? 0) || 0))
          ),
          min_area_px: Math.max(
            0,
            Math.min(12, Number(rawRec.min_area_px ?? 0.125) || 0.125)
          ),
          palette_tolerance: Math.max(
            2,
            Math.min(96, Math.round(Number(rawRec.palette_tolerance ?? 24) || 24))
          ),
          restoration_mode: restMode,
          curve_error_tolerance: Math.max(
            0.2,
            Math.min(1.5, Number(rawRec.curve_error_tolerance ?? 0.45) || 0.45)
          ),
          shape_stacking: stacking,
          flatten_parameterized: Boolean(rawRec.flatten_parameterized),
          curve_preset: preset,
          gap_filler_enabled:
            rawRec.gap_filler_enabled === undefined
              ? true
              : Boolean(rawRec.gap_filler_enabled),
        },
      };

      res.type('application/json').json({ analysis: normalized });
    } catch (err: unknown) {
      const errObj = err as { status?: number; message?: string };
      let upstreamCode = typeof errObj?.status === 'number' ? errObj.status : 0;
      let rawMessage =
        err instanceof Error ? err.message : 'Gagal menghubungi layanan Gemini AI.';

      try {
        const parsed = JSON.parse(rawMessage) as {
          error?: { code?: number; message?: string; status?: string };
        };
        if (parsed?.error) {
          if (typeof parsed.error.code === 'number') {
            upstreamCode = parsed.error.code;
          }
          if (parsed.error.message) {
            rawMessage = parsed.error.message;
          }
        }
      } catch {
        // Not pure JSON
      }

      const isPermissionDenied =
        upstreamCode === 403 ||
        rawMessage.includes('PERMISSION_DENIED') ||
        rawMessage.includes('403') ||
        rawMessage.includes('ACCESS_TOKEN_SCOPE_INSUFFICIENT');

      const isInvalidKey =
        upstreamCode === 400 ||
        rawMessage.includes('API_KEY_INVALID') ||
        rawMessage.includes('INVALID_ARGUMENT');

      const isQuotaExceeded =
        upstreamCode === 429 || rawMessage.includes('RESOURCE_EXHAUSTED');

      // Use HTTP 502/400/429 (never raw HTTP 403) so reverse proxies do not replace JSON errors with an HTML 403 page.
      let httpStatus = 502;
      let errorCode = 'UPSTREAM_ERROR';
      let userMessage = rawMessage;

      if (isPermissionDenied) {
        httpStatus = 502;
        errorCode = 'GEMINI_PERMISSION_DENIED';
        userMessage =
          'Akses Gemini API ditolak (403 PERMISSION_DENIED). Periksa atau pilih kunci GEMINI_API_KEY yang valid pada panel Settings > Secrets AI Studio.';
      } else if (isInvalidKey) {
        httpStatus = 400;
        errorCode = 'GEMINI_INVALID_KEY';
        userMessage =
          'Permintaan atau kunci GEMINI_API_KEY tidak valid (400). Periksa kembali kunci API di panel Settings > Secrets.';
      } else if (isQuotaExceeded) {
        httpStatus = 429;
        errorCode = 'GEMINI_QUOTA_EXCEEDED';
        userMessage =
          'Batas kuota permintaan Gemini API tercapai (429). Coba lagi beberapa saat atau gunakan kunci API dengan paket berbayar di Settings > Secrets.';
      }

      res.status(httpStatus).type('application/json').json({
        errorCode,
        upstreamStatus: upstreamCode || httpStatus,
        error: userMessage,
      });
    }
  });

  // Ensure unmatched /api/* endpoints return JSON rather than SPA HTML
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'Endpoint API tidak ditemukan.' });
  });

  // Global JSON error handler for Express middleware errors (e.g., payload too large / bad JSON)
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith('/api/')) {
        const statusErr = err as { status?: number; statusCode?: number; message?: string };
        const status =
          typeof statusErr?.status === 'number'
            ? statusErr.status
            : typeof statusErr?.statusCode === 'number'
              ? statusErr.statusCode
              : 500;
        const msg =
          err instanceof Error
            ? err.message
            : 'Terjadi kesalahan internal pada server API.';
        res.status(status).json({ error: msg });
        return;
      }
      next(err);
    }
  );

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Naysoft Tracing Vectori running on http://localhost:${PORT}`);
  });
}

startServer();
