// server.ts
import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import { getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import helmet from "helmet";

// src/services/mlStatusHelpers.ts
function validateMlInferenceBaseUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
function createFallbackMlStatus(message) {
  return {
    configured: false,
    available: false,
    checkpointLoaded: false,
    version: null,
    arch: null,
    device: null,
    fallbackEngine: "typescript_planar_worker",
    message
  };
}

// src/services/paymentHelpers.ts
import crypto from "crypto";

// src/services/plans.ts
var FREE_STARTER_CREDITS = 10;
var PLANS = {
  free: {
    id: "free",
    name: "Gratis",
    audience: "Untuk mencoba alur kerja",
    description: "Semua alat lokal tetap gratis tanpa batas, ditambah kuota kredit bulanan untuk mencoba AI Vision dan GPU.",
    monthlyPriceIdr: 0,
    annualPriceIdr: 0,
    monthlyCredits: FREE_STARTER_CREDITS,
    maxCloudHistory: 5,
    maxBatchFiles: 3,
    maxSeats: 1,
    gpuPriority: "Standar",
    exportFormats: "SVG, PNG",
    commercialUse: false,
    supportLabel: "Dokumentasi",
    ctaLabel: "Paket Aktif",
    features: [
      "10 kredit / bulan untuk AI Vision & GPU",
      "Trace Vector & Upscale Lokal tanpa batas",
      "Proses Massal (Batch \u2192 ZIP) hingga 3 file",
      "5 riwayat cloud tersimpan",
      "Ekspor SVG & PNG standar"
    ]
  },
  pro: {
    id: "pro",
    name: "Pro",
    audience: "Untuk desainer & percetakan",
    description: "Dirancang untuk kebutuhan sablon, stiker, dan produksi harian dengan kredit GPU dan ekspor vektor lengkap.",
    monthlyPriceIdr: 49e3,
    annualPriceIdr: 47e4,
    monthlyCredits: 150,
    maxCloudHistory: 100,
    maxBatchFiles: 15,
    maxSeats: 1,
    gpuPriority: "Prioritas",
    exportFormats: "SVG, EPS, PDF, DXF",
    commercialUse: true,
    supportLabel: "Email (1\xD724 jam)",
    highlighted: true,
    ctaLabel: "Pilih Pro",
    features: [
      "150 kredit / bulan untuk AI Vision & GPU",
      "Proses Massal (Batch \u2192 ZIP) hingga 15 file",
      "Upscale GPU Real-ESRGAN 2\xD7 / 4\xD7 prioritas",
      "100 riwayat cloud tersimpan",
      "Ekspor penuh SVG, EPS, PDF & DXF CAD",
      "Lisensi penggunaan komersial"
    ]
  },
  studio: {
    id: "studio",
    name: "Studio",
    audience: "Untuk tim & produksi tinggi",
    description: "Kapasitas kredit besar untuk biro desain, konveksi, dan agensi dengan banyak berkas produksi tiap bulan.",
    monthlyPriceIdr: 149e3,
    annualPriceIdr: 143e4,
    monthlyCredits: 600,
    maxCloudHistory: 500,
    maxBatchFiles: 50,
    maxSeats: 3,
    gpuPriority: "Tertinggi",
    exportFormats: "SVG, EPS, PDF, DXF",
    commercialUse: true,
    supportLabel: "WhatsApp & Email prioritas",
    ctaLabel: "Pilih Studio",
    features: [
      "600 kredit / bulan untuk AI Vision & GPU",
      "Proses Massal (Batch \u2192 ZIP) hingga 50 file",
      "Antrean GPU prioritas tertinggi",
      "500 riwayat cloud tersimpan",
      "Hingga 3 kursi anggota tim",
      "Dukungan langsung WhatsApp & Email"
    ]
  }
};

// src/services/paymentHelpers.ts
function resolveCheckoutAmountIdr(planId, billingCycle) {
  if (planId !== "pro" && planId !== "studio") return null;
  if (billingCycle !== "monthly" && billingCycle !== "annual") return null;
  const plan = PLANS[planId];
  const amountIdr = billingCycle === "annual" ? plan.annualPriceIdr : plan.monthlyPriceIdr;
  const periodLabel = billingCycle === "annual" ? "Tahunan" : "Bulanan";
  return {
    planId,
    billingCycle,
    amountIdr,
    itemName: `Naysoft ${plan.name} (${periodLabel})`
  };
}
function createMidtransOrderId(planId, uid, nowMs = Date.now()) {
  const uidDigest = crypto.createHash("sha256").update(uid).digest("hex").slice(0, 8).toUpperCase();
  const planCode = planId === "studio" ? "STD" : "PRO";
  const ts = Math.max(0, Math.floor(nowMs)).toString(36).toUpperCase();
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `NSV-${planCode}-${uidDigest}-${ts}-${rand}`.slice(0, 50);
}
function computeMidtransSignature(params) {
  const payload = `${params.orderId}${params.statusCode}${params.grossAmount}${params.serverKey}`;
  return crypto.createHash("sha512").update(payload).digest("hex");
}
function verifyMidtransSignature(params) {
  if (!params.orderId || !params.statusCode || !params.grossAmount || !params.signatureKey || !params.serverKey) {
    return false;
  }
  const expected = computeMidtransSignature(params);
  const actual = params.signatureKey.trim().toLowerCase();
  if (expected.length !== actual.length) return false;
  try {
    return crypto.timingSafeEqual(
      Buffer.from(expected, "utf8"),
      Buffer.from(actual, "utf8")
    );
  } catch {
    return false;
  }
}
function mapMidtransTransactionStatus(transactionStatus, fraudStatus) {
  const status = typeof transactionStatus === "string" ? transactionStatus.toLowerCase() : "";
  const fraud = typeof fraudStatus === "string" ? fraudStatus.toLowerCase() : "";
  if (status === "settlement") return "paid";
  if (status === "capture") {
    return fraud === "accept" || fraud === "" ? "paid" : "pending";
  }
  if (status === "pending" || status === "authorize") return "pending";
  return "failed";
}
function getMidtransSnapEndpoint(isProduction) {
  return isProduction ? "https://app.midtrans.com/snap/v1/transactions" : "https://app.sandbox.midtrans.com/snap/v1/transactions";
}
function isSafeMidtransRedirectUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return false;
    return parsed.hostname === "app.midtrans.com" || parsed.hostname === "app.sandbox.midtrans.com";
  } catch {
    return false;
  }
}

// src/services/seoHelpers.ts
var SAFE_HOST_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::\d{1,5})?$/i;
var DEFAULT_FALLBACK_ORIGIN = "https://localhost:3000";
function resolvePublicBaseUrl(options) {
  const envRaw = options.envAppUrl?.trim();
  if (envRaw) {
    try {
      const parsed = new URL(envRaw);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.origin;
      }
    } catch {
    }
  }
  const rawHost = options.host?.split(",")[0]?.trim() ?? "";
  if (rawHost && SAFE_HOST_PATTERN.test(rawHost)) {
    const rawProto = options.protocol?.split(",")[0]?.trim().toLowerCase();
    const protocol = rawProto === "http" || rawProto === "https" ? rawProto : "https";
    return `${protocol}://${rawHost}`;
  }
  return DEFAULT_FALLBACK_ORIGIN;
}
function buildRobotsTxt(baseUrl) {
  const safeBase = baseUrl.replace(/\/+$/, "");
  return [
    "User-agent: *",
    "Allow: /",
    "Disallow: /api/",
    "",
    `Sitemap: ${safeBase}/sitemap.xml`,
    ""
  ].join("\n");
}
function escapeXml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}
function buildSitemapXml(baseUrl, lastmod) {
  const safeBase = baseUrl.replace(/\/+$/, "");
  const isoDate = lastmod && /^\d{4}-\d{2}-\d{2}$/.test(lastmod) ? lastmod : (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    "  <url>",
    `    <loc>${escapeXml(`${safeBase}/`)}</loc>`,
    `    <lastmod>${isoDate}</lastmod>`,
    "    <changefreq>weekly</changefreq>",
    "    <priority>1.0</priority>",
    "  </url>",
    "</urlset>",
    ""
  ].join("\n");
}

// server.ts
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var PORT = Number(process.env.PORT || 3e3);
var isProd = process.env.NODE_ENV === "production";
function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
}
async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function loadFirebaseProjectId() {
  const candidates = [
    path.resolve(__dirname, "firebase-applet-config.json"),
    path.resolve(__dirname, "../firebase-applet-config.json")
  ];
  for (const filePath of candidates) {
    try {
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, "utf8");
        const parsed = JSON.parse(raw);
        if (typeof parsed.projectId === "string" && parsed.projectId.trim()) {
          return parsed.projectId.trim();
        }
      }
    } catch {
    }
  }
  return process.env.FIREBASE_PROJECT_ID?.trim() || null;
}
function getFirebaseAdminAuth() {
  const projectId = loadFirebaseProjectId();
  if (!projectId || projectId === "remixed-project-id") {
    return null;
  }
  const adminApp = getApps().length ? getApp() : initializeApp({ projectId });
  return getAuth(adminApp);
}
async function requireFirebaseAuth(req, res, next) {
  const authHeader = req.headers.authorization;
  const match = typeof authHeader === "string" ? authHeader.match(/^Bearer\s+(.+)$/i) : null;
  const idToken = match?.[1]?.trim();
  if (!idToken) {
    res.status(401).type("application/json").json({
      errorCode: "AUTH_REQUIRED",
      error: "Silakan masuk dengan akun Google terlebih dahulu untuk menggunakan fitur ini."
    });
    return;
  }
  const adminAuth = getFirebaseAdminAuth();
  if (!adminAuth) {
    res.status(503).type("application/json").json({
      errorCode: "AUTH_NOT_CONFIGURED",
      error: "Layanan autentikasi belum tersedia saat ini. Silakan coba lagi nanti."
    });
    return;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    if (decoded.email_verified !== true) {
      res.status(403).type("application/json").json({
        errorCode: "EMAIL_NOT_VERIFIED",
        error: "Email akun Google Anda belum terverifikasi. Silakan verifikasi email terlebih dahulu."
      });
      return;
    }
    res.locals.uid = decoded.uid;
    res.locals.email = typeof decoded.email === "string" ? decoded.email.toLowerCase() : "";
    next();
  } catch {
    res.status(401).type("application/json").json({
      errorCode: "AUTH_REQUIRED",
      error: "Sesi masuk tidak valid atau telah berakhir. Silakan masuk ulang."
    });
  }
}
function buildMlUpstreamHeaders(extra) {
  const headers = {
    Accept: "application/json",
    ...extra
  };
  const mlSecret = process.env.ML_INFERENCE_SECRET?.trim();
  if (mlSecret) {
    headers.Authorization = `Bearer ${mlSecret}`;
  }
  return headers;
}
var RATE_LIMIT_WINDOW_MS = 10 * 60 * 1e3;
var RATE_LIMIT_MAX_REQUESTS = 10;
function createRateLimiter(maxRequests, windowMs) {
  const buckets = /* @__PURE__ */ new Map();
  return (req, res, next) => {
    const now = Date.now();
    const cutoff = now - windowMs;
    const uid = typeof res.locals.uid === "string" ? res.locals.uid : "";
    const principal = uid ? `uid:${uid}` : `ip:${req.ip || req.socket.remoteAddress || "unknown"}`;
    const key = `${principal}:${req.path}`;
    if (buckets.size > 5e3) {
      for (const [k, stamps] of buckets) {
        const recent2 = stamps.filter((t) => t > cutoff);
        if (recent2.length === 0) {
          buckets.delete(k);
        } else {
          buckets.set(k, recent2);
        }
      }
    }
    const recent = (buckets.get(key) ?? []).filter((t) => t > cutoff);
    if (recent.length >= maxRequests) {
      const oldest = recent[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1e3));
      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.status(429).type("application/json").json({
        errorCode: "RATE_LIMITED",
        error: "Terlalu banyak permintaan. Batas maksimal 10 permintaan per 10 menit. Silakan coba lagi nanti.",
        retryAfterSeconds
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
  app.set("trust proxy", 1);
  app.disable("x-powered-by");
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
      crossOriginResourcePolicy: { policy: "cross-origin" },
      referrerPolicy: { policy: "strict-origin-when-cross-origin" },
      frameguard: false
    })
  );
  app.use(express.json({ limit: "15mb" }));
  const heavyApiRateLimiter = createRateLimiter(
    RATE_LIMIT_MAX_REQUESTS,
    RATE_LIMIT_WINDOW_MS
  );
  app.get("/api/health", (_req, res) => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    const hasKey = Boolean(apiKey && apiKey !== "MY_GEMINI_API_KEY");
    const hasMlUrl = Boolean(validateMlInferenceBaseUrl(process.env.ML_INFERENCE_URL));
    res.type("application/json").json({ ok: true, hasApiKey: hasKey, hasMlInference: hasMlUrl });
  });
  const probeOptional3dSpace = async () => {
    const url3d = validateMlInferenceBaseUrl(process.env.ML_3D_URL);
    if (!url3d) {
      return { scribbleAvailable: false, imageTo3dAvailable: false };
    }
    try {
      const target = new URL("/health", url3d);
      const res3d = await fetch(target.toString(), {
        method: "GET",
        signal: AbortSignal.timeout(3e3),
        headers: buildMlUpstreamHeaders()
      });
      if (!res3d.ok) {
        return { scribbleAvailable: false, imageTo3dAvailable: false };
      }
      const d = await res3d.json();
      return {
        scribbleAvailable: Boolean(d.scribble_loaded),
        imageTo3dAvailable: Boolean(d.image_to_3d_loaded)
      };
    } catch {
      return { scribbleAvailable: false, imageTo3dAvailable: false };
    }
  };
  app.get("/api/ml/status", async (_req, res) => {
    const baseUrl = validateMlInferenceBaseUrl(process.env.ML_INFERENCE_URL);
    const extra3dPromise = probeOptional3dSpace();
    if (!baseUrl) {
      const extra3d = await extra3dPromise;
      res.type("application/json").json({
        ...createFallbackMlStatus(
          "ML_INFERENCE_URL belum diatur. Menggunakan engine Geometri Komputasi TypeScript di Web Worker."
        ),
        scribbleAvailable: extra3d.scribbleAvailable,
        imageTo3dAvailable: extra3d.imageTo3dAvailable
      });
      return;
    }
    try {
      const target = new URL("/health", baseUrl);
      const [upstream, extra3d] = await Promise.all([
        fetch(target.toString(), {
          method: "GET",
          signal: AbortSignal.timeout(8e3),
          headers: buildMlUpstreamHeaders()
        }),
        extra3dPromise
      ]);
      if (!upstream.ok) {
        res.type("application/json").json({
          ...createFallbackMlStatus(
            `Layanan ML merespons HTTP ${upstream.status}; fallback ke engine TypeScript lokal.`
          ),
          configured: true,
          scribbleAvailable: extra3d.scribbleAvailable,
          imageTo3dAvailable: extra3d.imageTo3dAvailable
        });
        return;
      }
      const data = await upstream.json();
      res.type("application/json").json({
        configured: true,
        available: true,
        checkpointLoaded: Boolean(data.checkpoint_loaded),
        upscaleAvailable: Boolean(data.upscale_loaded),
        removeBgAvailable: Boolean(data.remove_bg_loaded),
        removeBgModel: typeof data.remove_bg_model === "string" ? data.remove_bg_model : null,
        restoreFaceAvailable: Boolean(data.restore_face_loaded),
        restoreFaceModel: typeof data.restore_face_model === "string" ? data.restore_face_model : null,
        scribbleAvailable: Boolean(data.scribble_loaded) || extra3d.scribbleAvailable,
        imageTo3dAvailable: Boolean(data.image_to_3d_loaded) || extra3d.imageTo3dAvailable,
        version: data.version ?? null,
        arch: data.arch ?? null,
        device: data.device ?? null,
        fallbackEngine: "typescript_planar_worker",
        message: data.checkpoint_loaded ? `Model PyTorch ${data.arch ?? "unet"} v${data.version ?? "0.1.0"} aktif (${data.device ?? "cpu"}).` : "Server FastAPI aktif namun checkpoint model terlatih belum dimuat; berjalan pada fallback engine TypeScript."
      });
    } catch {
      const extra3d = await extra3dPromise;
      res.type("application/json").json({
        ...createFallbackMlStatus(
          "Layanan ML eksternal tidak terjangkau; menggunakan fallback engine TypeScript lokal."
        ),
        configured: true,
        scribbleAvailable: extra3d.scribbleAvailable,
        imageTo3dAvailable: extra3d.imageTo3dAvailable
      });
    }
  });
  app.post("/api/ml/segment", requireFirebaseAuth, heavyApiRateLimiter, async (req, res) => {
    const { imageBase64 } = req.body;
    if (typeof imageBase64 !== "string" || imageBase64.length < 16 || imageBase64.length > 1e7) {
      res.status(400).type("application/json").json({
        error: "Data imageBase64 tidak valid atau melebihi batas ukuran (10 MB)."
      });
      return;
    }
    const baseUrl = validateMlInferenceBaseUrl(process.env.ML_INFERENCE_URL);
    if (!baseUrl) {
      res.type("application/json").json({
        active: false,
        fallbackEngine: "typescript_planar_worker",
        reason: "ML_INFERENCE_URL belum dikonfigurasi."
      });
      return;
    }
    try {
      const target = new URL("/v1/infer/restore-segment", baseUrl);
      const upstream = await fetch(target.toString(), {
        method: "POST",
        signal: AbortSignal.timeout(25e3),
        headers: buildMlUpstreamHeaders({
          "Content-Type": "application/json"
        }),
        body: JSON.stringify({
          image_base64: imageBase64,
          return_maps: false
        })
      });
      const payload = await upstream.json();
      if (!upstream.ok) {
        res.type("application/json").json({
          active: false,
          fallbackEngine: "typescript_planar_worker",
          reason: String(payload.detail ?? `Inference HTTP ${upstream.status}`)
        });
        return;
      }
      res.type("application/json").json({
        active: true,
        fallbackEngine: "typescript_planar_worker",
        modelVersion: payload.model_version,
        arch: payload.arch,
        foregroundRatio: payload.foreground_ratio,
        edgeDensity: payload.edge_density,
        cornerCountEstimate: payload.corner_count_estimate,
        primitiveHint: payload.primitive_hint,
        recommendedRestoration: payload.recommended_restoration
      });
    } catch {
      res.type("application/json").json({
        active: false,
        fallbackEngine: "typescript_planar_worker",
        reason: "Timeout atau gagal terhubung ke layanan inferensi PyTorch."
      });
    }
  });
  app.post("/api/ml/upscale", requireFirebaseAuth, heavyApiRateLimiter, async (req, res) => {
    const { imageBase64, scale } = req.body;
    if (typeof imageBase64 !== "string" || imageBase64.length < 16 || imageBase64.length > 1e7) {
      res.status(400).type("application/json").json({
        error: "Data imageBase64 tidak valid atau melebihi batas ukuran (10 MB)."
      });
      return;
    }
    const parsedScale = scale === 4 ? 4 : scale === 2 ? 2 : null;
    if (!parsedScale) {
      res.status(400).type("application/json").json({
        error: "Skala upscale hanya mendukung 2 atau 4."
      });
      return;
    }
    const baseUrl = validateMlInferenceBaseUrl(process.env.ML_INFERENCE_URL);
    if (!baseUrl) {
      res.type("application/json").json({
        active: false,
        fallbackEngine: "typescript_upscaler",
        reason: "ML_INFERENCE_URL belum dikonfigurasi; menggunakan upscale lokal."
      });
      return;
    }
    try {
      const target = new URL("/v1/infer/upscale", baseUrl);
      const upstream = await fetch(target.toString(), {
        method: "POST",
        signal: AbortSignal.timeout(45e3),
        headers: buildMlUpstreamHeaders({
          "Content-Type": "application/json"
        }),
        body: JSON.stringify({
          image_base64: imageBase64,
          scale: parsedScale
        })
      });
      const payload = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        const rawDetail = typeof payload.detail === "string" ? payload.detail.trim() : "";
        const friendlyReason = upstream.status === 404 ? "Endpoint /v1/infer/upscale belum dipasang di Space Hugging Face; otomatis beralih ke upscale Lokal." : rawDetail && rawDetail.toLowerCase() !== "not found" ? rawDetail : `Model upscale Hugging Face belum tersedia (HTTP ${upstream.status}); otomatis beralih ke upscale Lokal.`;
        res.type("application/json").json({
          active: false,
          fallbackEngine: "typescript_upscaler",
          reason: friendlyReason
        });
        return;
      }
      const outB64 = typeof payload.image_base64 === "string" ? payload.image_base64 : "";
      const outW = Number(payload.width);
      const outH = Number(payload.height);
      if (outB64.length < 16 || !Number.isFinite(outW) || outW <= 0 || !Number.isFinite(outH) || outH <= 0) {
        res.type("application/json").json({
          active: false,
          fallbackEngine: "typescript_upscaler",
          reason: "Respons upscale dari Hugging Face tidak lengkap; beralih ke upscale lokal."
        });
        return;
      }
      res.type("application/json").json({
        active: true,
        fallbackEngine: "typescript_upscaler",
        imageBase64: outB64,
        width: Math.round(outW),
        height: Math.round(outH),
        scale: parsedScale,
        engine: typeof payload.engine === "string" ? payload.engine : "huggingface",
        modelVersion: typeof payload.model_version === "string" ? payload.model_version : void 0
      });
    } catch {
      res.type("application/json").json({
        active: false,
        fallbackEngine: "typescript_upscaler",
        reason: "Timeout atau gagal terhubung ke layanan upscale Hugging Face."
      });
    }
  });
  app.post("/api/ml/remove-bg", requireFirebaseAuth, heavyApiRateLimiter, async (req, res) => {
    const { imageBase64 } = req.body;
    if (typeof imageBase64 !== "string" || imageBase64.length < 16 || imageBase64.length > 1e7) {
      res.status(400).type("application/json").json({
        error: "Data imageBase64 tidak valid atau melebihi batas ukuran (10 MB)."
      });
      return;
    }
    const baseUrl = validateMlInferenceBaseUrl(process.env.ML_INFERENCE_URL);
    if (!baseUrl) {
      res.type("application/json").json({
        active: false,
        fallbackEngine: "local_flood_fill",
        reason: "Server Hugging Face belum dikonfigurasi; otomatis memakai Hapus Background Lokal."
      });
      return;
    }
    try {
      const target = new URL("/v1/infer/remove-bg", baseUrl);
      const upstream = await fetch(target.toString(), {
        method: "POST",
        signal: AbortSignal.timeout(45e3),
        headers: buildMlUpstreamHeaders({
          "Content-Type": "application/json"
        }),
        body: JSON.stringify({
          image_base64: imageBase64,
          return_mask: false
        })
      });
      const payload = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        const rawDetail = typeof payload.detail === "string" ? payload.detail.trim() : "";
        const friendlyReason = upstream.status === 404 ? "Endpoint Hapus Background AI (BiRefNet / RMBG) belum dipasang di Space Hugging Face; otomatis beralih ke mesin Lokal." : rawDetail && rawDetail.toLowerCase() !== "not found" ? rawDetail : `Model Hapus Background AI belum tersedia (HTTP ${upstream.status}); otomatis beralih ke mesin Lokal.`;
        res.type("application/json").json({
          active: false,
          fallbackEngine: "local_flood_fill",
          reason: friendlyReason
        });
        return;
      }
      const outB64 = typeof payload.image_base64 === "string" ? payload.image_base64 : "";
      const outW = Number(payload.width);
      const outH = Number(payload.height);
      if (outB64.length < 16 || !Number.isFinite(outW) || outW <= 0 || !Number.isFinite(outH) || outH <= 0) {
        res.type("application/json").json({
          active: false,
          fallbackEngine: "local_flood_fill",
          reason: "Respons hapus background dari Hugging Face tidak lengkap; beralih ke mesin Lokal."
        });
        return;
      }
      res.type("application/json").json({
        active: true,
        fallbackEngine: "local_flood_fill",
        imageBase64: outB64,
        width: Math.round(outW),
        height: Math.round(outH),
        engine: typeof payload.engine === "string" ? payload.engine : "birefnet",
        modelVersion: typeof payload.model_version === "string" ? payload.model_version : void 0
      });
    } catch {
      res.type("application/json").json({
        active: false,
        fallbackEngine: "local_flood_fill",
        reason: "Timeout atau gagal terhubung ke layanan Hapus Background Hugging Face."
      });
    }
  });
  app.post("/api/ml/restore-face", requireFirebaseAuth, heavyApiRateLimiter, async (req, res) => {
    const { imageBase64, fidelity, upscale } = req.body;
    if (typeof imageBase64 !== "string" || imageBase64.length < 16 || imageBase64.length > 1e7) {
      res.status(400).type("application/json").json({
        error: "Data imageBase64 tidak valid atau melebihi batas ukuran (10 MB)."
      });
      return;
    }
    const rawFidelity = Number(fidelity ?? 0.7);
    if (!Number.isFinite(rawFidelity) || rawFidelity < 0 || rawFidelity > 1) {
      res.status(400).type("application/json").json({
        error: "Nilai fidelity harus berada di antara 0.0 sampai 1.0."
      });
      return;
    }
    const safeFidelity = Math.round(rawFidelity * 100) / 100;
    const safeUpscale = upscale === 2 ? 2 : 1;
    const baseUrl = validateMlInferenceBaseUrl(process.env.ML_INFERENCE_URL);
    if (!baseUrl) {
      res.type("application/json").json({
        active: false,
        fallbackEngine: "local_clarity",
        reason: "Server Hugging Face belum dikonfigurasi; otomatis memakai Pertajam & Kontras Lokal."
      });
      return;
    }
    try {
      const target = new URL("/v1/infer/restore-face", baseUrl);
      const upstream = await fetch(target.toString(), {
        method: "POST",
        signal: AbortSignal.timeout(45e3),
        headers: buildMlUpstreamHeaders({
          "Content-Type": "application/json"
        }),
        body: JSON.stringify({
          image_base64: imageBase64,
          fidelity: safeFidelity,
          upscale: safeUpscale
        })
      });
      const payload = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        const rawDetail = typeof payload.detail === "string" ? payload.detail.trim() : "";
        const friendlyReason = upstream.status === 404 ? "Endpoint Restorasi Wajah AI (GFPGAN / CodeFormer) belum dipasang di Space Hugging Face; otomatis beralih ke mesin Lokal." : rawDetail && rawDetail.toLowerCase() !== "not found" ? rawDetail : `Model Restorasi Wajah AI belum tersedia (HTTP ${upstream.status}); otomatis beralih ke mesin Lokal.`;
        res.type("application/json").json({
          active: false,
          fallbackEngine: "local_clarity",
          reason: friendlyReason
        });
        return;
      }
      const outB64 = typeof payload.image_base64 === "string" ? payload.image_base64 : "";
      const outW = Number(payload.width);
      const outH = Number(payload.height);
      if (outB64.length < 16 || !Number.isFinite(outW) || outW <= 0 || !Number.isFinite(outH) || outH <= 0) {
        res.type("application/json").json({
          active: false,
          fallbackEngine: "local_clarity",
          reason: "Respons restorasi wajah dari Hugging Face tidak lengkap; beralih ke mesin Lokal."
        });
        return;
      }
      res.type("application/json").json({
        active: true,
        fallbackEngine: "local_clarity",
        imageBase64: outB64,
        width: Math.round(outW),
        height: Math.round(outH),
        fidelity: safeFidelity,
        upscale: safeUpscale,
        engine: typeof payload.engine === "string" ? payload.engine : "gfpgan",
        modelVersion: typeof payload.model_version === "string" ? payload.model_version : void 0
      });
    } catch {
      res.type("application/json").json({
        active: false,
        fallbackEngine: "local_clarity",
        reason: "Timeout atau gagal terhubung ke layanan Restorasi Wajah Hugging Face."
      });
    }
  });
  const ALLOWED_SCRIBBLE_STYLES = /* @__PURE__ */ new Set(["product", "render3d", "flat", "interior"]);
  app.post("/api/ml/scribble", requireFirebaseAuth, heavyApiRateLimiter, async (req, res) => {
    const { imageBase64, prompt, style } = req.body;
    if (typeof imageBase64 !== "string" || imageBase64.length < 16 || imageBase64.length > 1e7) {
      res.status(400).type("application/json").json({
        error: "Data sketsa imageBase64 tidak valid atau melebihi batas ukuran (10 MB)."
      });
      return;
    }
    const safePrompt = typeof prompt === "string" ? prompt.trim().slice(0, 240) : "";
    const rawStyle = typeof style === "string" ? style.trim() : "product";
    const safeStyle = ALLOWED_SCRIBBLE_STYLES.has(rawStyle) ? rawStyle : "product";
    const baseUrl = validateMlInferenceBaseUrl(
      process.env.ML_3D_URL || process.env.ML_INFERENCE_URL
    );
    if (!baseUrl) {
      res.type("application/json").json({
        active: false,
        fallbackEngine: "local_sketch_stylizer",
        reason: "Server Space AI Sketsa (ControlNet Scribble) belum dikonfigurasi; otomatis memakai Blueprint Konsep Lokal."
      });
      return;
    }
    try {
      const target = new URL("/v1/infer/scribble", baseUrl);
      const upstream = await fetch(target.toString(), {
        method: "POST",
        signal: AbortSignal.timeout(6e4),
        headers: buildMlUpstreamHeaders({
          "Content-Type": "application/json"
        }),
        body: JSON.stringify({
          image_base64: imageBase64,
          prompt: safePrompt,
          style: safeStyle
        })
      });
      const payload = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        const rawDetail = typeof payload.detail === "string" ? payload.detail.trim() : "";
        const friendlyReason = upstream.status === 404 ? "Endpoint Sketsa AI (ControlNet Scribble) belum dipasang di Space Hugging Face; otomatis beralih ke Blueprint Lokal." : rawDetail && rawDetail.toLowerCase() !== "not found" ? rawDetail : `Model Sketsa AI belum tersedia (HTTP ${upstream.status}); otomatis beralih ke Blueprint Lokal.`;
        res.type("application/json").json({
          active: false,
          fallbackEngine: "local_sketch_stylizer",
          reason: friendlyReason
        });
        return;
      }
      const outB64 = typeof payload.image_base64 === "string" ? payload.image_base64 : "";
      const outW = Number(payload.width);
      const outH = Number(payload.height);
      if (outB64.length < 16 || !Number.isFinite(outW) || outW <= 0 || !Number.isFinite(outH) || outH <= 0) {
        res.type("application/json").json({
          active: false,
          fallbackEngine: "local_sketch_stylizer",
          reason: "Respons Sketsa AI dari Hugging Face tidak lengkap; beralih ke Blueprint Lokal."
        });
        return;
      }
      res.type("application/json").json({
        active: true,
        fallbackEngine: "local_sketch_stylizer",
        imageBase64: outB64,
        width: Math.round(outW),
        height: Math.round(outH),
        engine: typeof payload.engine === "string" ? payload.engine : "controlnet-scribble"
      });
    } catch {
      res.type("application/json").json({
        active: false,
        fallbackEngine: "local_sketch_stylizer",
        reason: "Timeout atau gagal terhubung ke layanan Sketsa AI Hugging Face."
      });
    }
  });
  app.post("/api/ml/image-to-3d", requireFirebaseAuth, heavyApiRateLimiter, async (req, res) => {
    const { imageBase64 } = req.body;
    if (typeof imageBase64 !== "string" || imageBase64.length < 16 || imageBase64.length > 1e7) {
      res.status(400).type("application/json").json({
        error: "Data imageBase64 tidak valid atau melebihi batas ukuran (10 MB)."
      });
      return;
    }
    const baseUrl = validateMlInferenceBaseUrl(
      process.env.ML_3D_URL || process.env.ML_INFERENCE_URL
    );
    if (!baseUrl) {
      res.type("application/json").json({
        active: false,
        fallbackEngine: "local_relief_3d",
        reason: "Server Space AI 3D (TripoSR) belum dikonfigurasi; gunakan Mode Relief 3D Lokal (Gratis & Instan)."
      });
      return;
    }
    try {
      const target = new URL("/v1/infer/image-to-3d", baseUrl);
      const upstream = await fetch(target.toString(), {
        method: "POST",
        signal: AbortSignal.timeout(6e4),
        headers: buildMlUpstreamHeaders({
          "Content-Type": "application/json"
        }),
        body: JSON.stringify({
          image_base64: imageBase64
        })
      });
      const payload = await upstream.json().catch(() => ({}));
      if (!upstream.ok) {
        const rawDetail = typeof payload.detail === "string" ? payload.detail.trim() : "";
        const friendlyReason = upstream.status === 404 ? "Endpoint AI Foto \u2192 3D (TripoSR) belum dipasang di Space Hugging Face; gunakan Relief 3D Lokal." : rawDetail && rawDetail.toLowerCase() !== "not found" ? rawDetail : `Model TripoSR belum tersedia (HTTP ${upstream.status}); gunakan Relief 3D Lokal.`;
        res.type("application/json").json({
          active: false,
          fallbackEngine: "local_relief_3d",
          reason: friendlyReason
        });
        return;
      }
      const glbB64 = typeof payload.glb_base64 === "string" ? payload.glb_base64 : "";
      if (glbB64.length < 32) {
        res.type("application/json").json({
          active: false,
          fallbackEngine: "local_relief_3d",
          reason: "File GLB 3D dari Hugging Face kosong atau tidak lengkap; gunakan Relief 3D Lokal."
        });
        return;
      }
      res.type("application/json").json({
        active: true,
        fallbackEngine: "local_relief_3d",
        glbBase64: glbB64,
        engine: typeof payload.engine === "string" ? payload.engine : "triposr"
      });
    } catch {
      res.type("application/json").json({
        active: false,
        fallbackEngine: "local_relief_3d",
        reason: "Timeout atau gagal terhubung ke layanan AI 3D Hugging Face."
      });
    }
  });
  app.post("/api/ai/analyze", requireFirebaseAuth, heavyApiRateLimiter, async (req, res) => {
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).type("application/json").json({
        errorCode: "MISSING_API_KEY",
        error: "Layanan analisis AI belum tersedia saat ini. Silakan coba lagi nanti."
      });
      return;
    }
    try {
      const { imageBase64, mimeType, currentStats, paletteHexes, degradationInfo } = req.body;
      if (!imageBase64 || typeof imageBase64 !== "string" || imageBase64.length > 1e7) {
        res.status(400).type("application/json").json({ error: "Data gambar base64 wajib disertakan dan maksimal 10 MB." });
        return;
      }
      const cleanBase64 = imageBase64.replace(/^data:[^;]+;base64,/, "");
      const safeMime = mimeType && mimeType.startsWith("image/") ? mimeType : "image/png";
      const prompt = `Anda adalah arsitek Deep Learning & Geometri Komputasi untuk engine vektorisasi Naysoft Tracing Vectori (di buat oleh Sofyan Cititex Jember, serupa Vectorizer.AI).
Analisis gambar raster ini secara mendalam dalam Bahasa Indonesia untuk membantu proses vektorisasi presisi tinggi.

Konteks hasil awal engine planar:
- Dimensi: ${currentStats?.width ?? "-"}x${currentStats?.height ?? "-"} px
- Warna terdeteksi: ${currentStats?.detectedColors ?? "-"}
- Bentuk planar awal: ${currentStats?.outputShapes ?? "-"} (primitif terparameterisasi: ${currentStats?.parameterizedCount ?? "-"})
- Palet dominan: ${(paletteHexes || []).slice(0, 10).join(", ")}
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
      let responseText = "{}";
      const maxAttempts = 3;
      let lastErr = null;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const response = await ai.models.generateContent({
            model: "gemini-4-hydrogen",
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: safeMime,
                    data: cleanBase64
                  }
                },
                { text: prompt }
              ]
            },
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              systemInstruction: "Berikan jawaban JSON terstruktur yang akurat, ringkas, dan teknis dalam Bahasa Indonesia.",
              responseMimeType: "application/json",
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
                    items: { type: Type.STRING }
                  },
                  edgeCharacteristics: { type: Type.STRING },
                  backgroundRecommendation: {
                    type: Type.OBJECT,
                    properties: {
                      shouldRemove: { type: Type.BOOLEAN },
                      targetHex: { type: Type.STRING },
                      reason: { type: Type.STRING }
                    },
                    required: ["shouldRemove", "reason"]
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
                      gap_filler_enabled: { type: Type.BOOLEAN }
                    },
                    required: [
                      "max_colors",
                      "min_area_px",
                      "palette_tolerance",
                      "restoration_mode",
                      "curve_error_tolerance",
                      "shape_stacking",
                      "flatten_parameterized",
                      "curve_preset",
                      "gap_filler_enabled"
                    ]
                  },
                  pipelineExplanation: { type: Type.STRING }
                },
                required: [
                  "summary",
                  "subjectType",
                  "qualityScore",
                  "isDegradedOrPixelated",
                  "symmetryAssessment",
                  "detectedPrimitives",
                  "edgeCharacteristics",
                  "backgroundRecommendation",
                  "recommendedConfig",
                  "pipelineExplanation"
                ]
              }
            }
          });
          responseText = (response.text || "{}").trim();
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          const errStatus = err?.status;
          const transient = errStatus === 429 || typeof errStatus === "number" && errStatus >= 500;
          if (transient && attempt < maxAttempts) {
            await sleep(400 * Math.pow(2, attempt - 1));
            continue;
          }
          throw err;
        }
      }
      if (lastErr) throw lastErr;
      const rawParsed = JSON.parse(responseText);
      const rawRec = rawParsed.recommendedConfig ?? {};
      const restMode = rawRec.restoration_mode === "light" || rawRec.restoration_mode === "strong" ? rawRec.restoration_mode : "off";
      const stacking = rawRec.shape_stacking === "stacked" ? "stacked" : "cutouts";
      const preset = rawRec.curve_preset === "illustrator" || rawRec.curve_preset === "cad" ? rawRec.curve_preset : "full";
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
          gap_filler_enabled: rawRec.gap_filler_enabled === void 0 ? true : Boolean(rawRec.gap_filler_enabled)
        }
      };
      res.type("application/json").json({ analysis: normalized });
    } catch (err) {
      const errObj = err;
      let upstreamCode = typeof errObj?.status === "number" ? errObj.status : 0;
      let rawMessage = err instanceof Error ? err.message : "Gagal menghubungi layanan Gemini AI.";
      try {
        const parsed = JSON.parse(rawMessage);
        if (parsed?.error) {
          if (typeof parsed.error.code === "number") {
            upstreamCode = parsed.error.code;
          }
          if (parsed.error.message) {
            rawMessage = parsed.error.message;
          }
        }
      } catch {
      }
      const isPermissionDenied = upstreamCode === 403 || rawMessage.includes("PERMISSION_DENIED") || rawMessage.includes("403") || rawMessage.includes("ACCESS_TOKEN_SCOPE_INSUFFICIENT");
      const isInvalidKey = upstreamCode === 400 || rawMessage.includes("API_KEY_INVALID") || rawMessage.includes("INVALID_ARGUMENT");
      const isQuotaExceeded = upstreamCode === 429 || rawMessage.includes("RESOURCE_EXHAUSTED");
      let httpStatus = 502;
      let errorCode = "UPSTREAM_ERROR";
      let userMessage = "Layanan analisis AI sedang mengalami gangguan. Silakan coba lagi beberapa saat.";
      if (isPermissionDenied) {
        httpStatus = 502;
        errorCode = "GEMINI_PERMISSION_DENIED";
        userMessage = "Akses layanan analisis AI sedang ditolak oleh penyedia. Silakan coba lagi nanti.";
      } else if (isInvalidKey) {
        httpStatus = 400;
        errorCode = "GEMINI_INVALID_KEY";
        userMessage = "Permintaan analisis AI tidak dapat diproses saat ini. Silakan coba lagi nanti.";
      } else if (isQuotaExceeded) {
        httpStatus = 429;
        errorCode = "GEMINI_QUOTA_EXCEEDED";
        userMessage = "Batas kuota layanan analisis AI sedang penuh. Silakan coba lagi beberapa saat.";
      }
      res.status(httpStatus).type("application/json").json({
        errorCode,
        error: userMessage
      });
    }
  });
  app.get("/api/billing/status", (_req, res) => {
    const serverKey = process.env.MIDTRANS_SERVER_KEY?.trim();
    const configured = Boolean(serverKey);
    const isProduction = process.env.MIDTRANS_IS_PRODUCTION === "true";
    res.type("application/json").json({
      configured,
      provider: "midtrans",
      mode: configured ? isProduction ? "production" : "sandbox" : null
    });
  });
  app.post(
    "/api/billing/checkout",
    requireFirebaseAuth,
    heavyApiRateLimiter,
    async (req, res) => {
      const serverKey = process.env.MIDTRANS_SERVER_KEY?.trim();
      if (!serverKey) {
        res.status(503).type("application/json").json({
          errorCode: "PAYMENT_NOT_CONFIGURED",
          error: "Pembayaran otomatis belum diaktifkan pada server saat ini. Silakan simpan permintaan upgrade Anda terlebih dahulu."
        });
        return;
      }
      const { requestedPlan, billingCycle } = req.body;
      const resolved = resolveCheckoutAmountIdr(requestedPlan, billingCycle);
      if (!resolved) {
        res.status(400).type("application/json").json({
          errorCode: "INVALID_PLAN",
          error: "Pilihan paket atau siklus tagihan tidak valid."
        });
        return;
      }
      const uid = String(res.locals.uid ?? "");
      const orderId = createMidtransOrderId(resolved.planId, uid);
      const isProduction = process.env.MIDTRANS_IS_PRODUCTION === "true";
      const snapUrl = getMidtransSnapEndpoint(isProduction);
      const basicAuth = Buffer.from(`${serverKey}:`).toString("base64");
      try {
        const upstream = await fetch(snapUrl, {
          method: "POST",
          signal: AbortSignal.timeout(15e3),
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            Authorization: `Basic ${basicAuth}`
          },
          body: JSON.stringify({
            transaction_details: {
              order_id: orderId,
              gross_amount: resolved.amountIdr
            },
            item_details: [
              {
                id: `${resolved.planId}-${resolved.billingCycle}`,
                price: resolved.amountIdr,
                quantity: 1,
                name: resolved.itemName.slice(0, 50)
              }
            ],
            custom_field1: uid,
            custom_field2: resolved.planId,
            custom_field3: resolved.billingCycle
          })
        });
        const payload = await upstream.json().catch(() => ({}));
        if (!upstream.ok || !isSafeMidtransRedirectUrl(payload.redirect_url)) {
          res.status(502).type("application/json").json({
            errorCode: "PAYMENT_UPSTREAM_ERROR",
            error: "Gagal membuat sesi pembayaran pada penyedia. Silakan coba lagi beberapa saat."
          });
          return;
        }
        res.type("application/json").json({
          orderId,
          redirectUrl: payload.redirect_url,
          token: typeof payload.token === "string" ? payload.token : null,
          grossAmount: resolved.amountIdr,
          currency: "IDR"
        });
      } catch {
        res.status(502).type("application/json").json({
          errorCode: "PAYMENT_UPSTREAM_ERROR",
          error: "Koneksi ke layanan pembayaran sedang terganggu. Silakan coba lagi beberapa saat."
        });
      }
    }
  );
  app.post("/api/billing/webhook/midtrans", (req, res) => {
    const serverKey = process.env.MIDTRANS_SERVER_KEY?.trim();
    if (!serverKey) {
      res.status(503).type("application/json").json({
        errorCode: "PAYMENT_NOT_CONFIGURED",
        error: "Webhook pembayaran belum diaktifkan."
      });
      return;
    }
    const body = req.body;
    const orderId = typeof body?.order_id === "string" ? body.order_id.trim() : "";
    const statusCode = typeof body?.status_code === "string" ? body.status_code.trim() : "";
    const grossAmount = typeof body?.gross_amount === "string" ? body.gross_amount.trim() : "";
    const signatureKey = typeof body?.signature_key === "string" ? body.signature_key.trim() : "";
    const valid = verifyMidtransSignature({
      orderId,
      statusCode,
      grossAmount,
      signatureKey,
      serverKey
    });
    if (!valid) {
      res.status(401).type("application/json").json({
        errorCode: "INVALID_SIGNATURE",
        error: "Tanda tangan webhook tidak valid."
      });
      return;
    }
    const paymentState = mapMidtransTransactionStatus(
      body?.transaction_status,
      body?.fraud_status
    );
    console.info(
      `[billing:webhook] order=${orderId} state=${paymentState} amount=${grossAmount}`
    );
    res.status(200).type("application/json").json({
      received: true,
      orderId,
      paymentState
    });
  });
  app.all("/api/*", (_req, res) => {
    res.status(404).json({ error: "Endpoint API tidak ditemukan." });
  });
  app.use(
    (err, req, res, next) => {
      if (req.path.startsWith("/api/")) {
        const statusErr = err;
        const status = typeof statusErr?.status === "number" ? statusErr.status : typeof statusErr?.statusCode === "number" ? statusErr.statusCode : 500;
        const msg = status === 413 ? "Ukuran permintaan terlalu besar. Gunakan gambar dengan ukuran lebih kecil." : status >= 400 && status < 500 ? "Format permintaan tidak valid." : "Terjadi kesalahan internal pada server API.";
        res.status(status).json({ error: msg });
        return;
      }
      next(err);
    }
  );
  app.get("/robots.txt", (req, res) => {
    const baseUrl = resolvePublicBaseUrl({
      envAppUrl: process.env.APP_URL,
      protocol: req.protocol,
      host: req.get("host")
    });
    res.type("text/plain; charset=utf-8").send(buildRobotsTxt(baseUrl));
  });
  app.get("/sitemap.xml", (req, res) => {
    const baseUrl = resolvePublicBaseUrl({
      envAppUrl: process.env.APP_URL,
      protocol: req.protocol,
      host: req.get("host")
    });
    res.type("application/xml; charset=utf-8").send(buildSitemapXml(baseUrl));
  });
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = fs.existsSync(path.resolve(__dirname, "dist")) ? path.resolve(__dirname, "dist") : path.resolve(__dirname, "../dist");
    app.use(
      "/assets",
      express.static(path.join(distDir, "assets"), {
        maxAge: "1y",
        immutable: true
      })
    );
    app.use(
      express.static(distDir, {
        index: false
      })
    );
    app.get("*", (_req, res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(path.join(distDir, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Naysoft Tracing Vectori running on http://localhost:${PORT}`);
  });
}
startServer();
