# DEPLOYMENT_GUIDE.md — Panduan Deployment Produksi Naysoft Tracing Vectori

Panduan ringkas untuk membangun, mengonfigurasi, dan meluncurkan **Naysoft Tracing Vectori** (SaaS) ke lingkungan produksi secara aman.

---

## 1. Prasyarat
- **Node.js** `20+` dan `npm`
- Proyek **Firebase** (Firestore + Google Authentication aktif) dengan `firebase-applet-config.json`
- **Gemini API Key** (`GEMINI_API_KEY`) untuk fitur *AI Vision Advisor* (`/api/ai/analyze`)
- **Midtrans** Server Key (`MIDTRANS_SERVER_KEY`) saat mengaktifkan pembayaran otomatis
- *(Opsional)* Layanan inferensi FastAPI PyTorch/Real-ESRGAN (`ML_INFERENCE_URL`) untuk segmentasi ML & upscale GPU

---

## 2. Konfigurasi Variabel Lingkungan

Salin `.env.example` menjadi `.env` (atau atur di panel *Secrets / Environment Variables* pada platform hosting):

```env
GEMINI_API_KEY=your_server_side_gemini_api_key
ML_INFERENCE_URL=
ML_INFERENCE_SECRET=
MIDTRANS_SERVER_KEY=
MIDTRANS_IS_PRODUCTION=false
APP_URL=https://domain-anda.com
PORT=3000
NODE_ENV=production
```

Catatan keamanan:
- Jangan pernah menambahkan awalan `VITE_` pada kunci server (`GEMINI_API_KEY`, `ML_INFERENCE_SECRET`, `MIDTRANS_SERVER_KEY`).
- `ML_INFERENCE_URL` hanya menerima skema `http:` atau `https:`. Jika kosong atau tidak terjangkau, aplikasi otomatis fallback ke engine Geometri Komputasi TypeScript lokal di Web Worker.
- `APP_URL` dipakai oleh `/robots.txt` dan `/sitemap.xml` untuk URL kanonis domain produksi.
- Selama `MIDTRANS_SERVER_KEY` belum diisi, endpoint checkout & webhook mengembalikan `503 PAYMENT_NOT_CONFIGURED` secara aman dan tab **Harga** menampilkan formulir permintaan upgrade.

---

## 3. Build, Lint & Pengujian Sebelum Deploy

```bash
# 1. Instal dependensi
npm install

# 2. Type-check TypeScript & lint aturan keamanan Firestore
npm run lint
npx eslint firestore.rules

# 3. Jalankan unit test layanan SaaS & engine
npx tsx --test src/services/plans.test.ts src/services/paymentHelpers.test.ts src/services/seoHelpers.test.ts src/services/historyPayload.test.ts src/engine/upscale.test.ts

# 4. Build bundle frontend (dist/) + server produksi (dist-server/server.js)
npm run build
```

---

## 4. Deploy Aturan Keamanan Firebase & Domain Otorisasi

1. Deploy aturan keamanan Firestore:
   ```bash
   npx firebase deploy --only firestore:rules
   ```
2. Di **Firebase Console → Authentication → Sign-in method**, pastikan **Google** aktif.
3. Di **Authentication → Settings → Authorized domains**, tambahkan domain produksi Anda.

> **Catatan aktivasi webhook Midtrans otomatis:** Verifikasi token login (`verifyIdToken`) sudah berjalan di server saat ini. Namun untuk pembaruan paket & saldo kredit otomatis dari webhook Midtrans ke Firestore, proyek Firebase perlu menggunakan paket Blaze/milik sendiri dengan izin IAM server (`roles/datastore.user`) atau Cloud Function terpisah.

---

## 5. Menjalankan Server Produksi

```bash
NODE_ENV=production PORT=3000 npm run start
```

Script `npm run start` menjalankan hasil bundel `dist-server/server.js` dengan Node.js murni, header keamanan `helmet` (COOP ramah popup Google Sign-In), rate limiting per-UID pada endpoint berat, serta cache jangka panjang (`immutable`) untuk `/assets/*` dan `no-cache` untuk `index.html`.

---

## 6. Checklist Pembayaran Midtrans (Saat Siap Live)

1. Uji terlebih dahulu di mode sandbox: isi `MIDTRANS_SERVER_KEY=SB-Mid-server-...` dan `MIDTRANS_IS_PRODUCTION=false`.
2. Di dashboard Midtrans (**Settings → Configuration → Payment Notification URL**), arahkan webhook ke:
   ```
   https://domain-anda.com/api/billing/webhook/midtrans
   ```
3. Setelah verifikasi sandbox selesai, ganti ke Server Key produksi dan atur `MIDTRANS_IS_PRODUCTION=true`.
4. Verifikasi tampilan & alur **Kebijakan Privasi**, **Syarat Layanan**, dan **Pengembalian Dana** di footer serta dialog konfirmasi upgrade.

---

## 7. Smoke Test Pasca-Deploy

1. `GET /api/health` → `200 { ok: true, hasApiKey, hasMlInference }`
2. `GET /api/ml/status` → `200` (melaporkan status layanan PyTorch/GPU atau fallback lokal)
3. `GET /api/billing/status` → `200 { configured, provider: "midtrans", mode }`
4. `POST /api/billing/checkout` (tanpa token) → `401 AUTH_REQUIRED`
5. `GET /robots.txt` dan `GET /sitemap.xml` → `200` dengan URL domain produksi yang sesuai
6. `GET /favicon.svg` dan `GET /og-cover.jpg` → `200`
7. Cek pratinjau tautan di WhatsApp / LinkedIn / X untuk memastikan kartu **OpenGraph** tampil rapi.
8. Uji langsung alur **Trace Vector**, **Upscale**, **Harga**, **Riwayat Cloud**, dan ketiga halaman legal di desktop & ponsel.
