# DEPLOYMENT_GUIDE.md — Panduan Deployment Produksi Vektoris Studio

Panduan ringkas untuk membangun, mengonfigurasi, dan menjalankan Vektoris Studio di lingkungan produksi secara aman.

---

## 1. Prasyarat
- **Node.js** `20+` dan `npm`
- Proyek **Firebase** (Firestore + Google Authentication aktif) dengan `firebase-applet-config.json`
- **Gemini API Key** (`GEMINI_API_KEY`) untuk fitur opsional *AI Vision Advisor* (`/api/ai/analyze`)
- *(Opsional)* **Python 3.10+** dengan PyTorch (`ml/requirements.txt`) apabila menjalankan layanan inferensi FastAPI eksternal

---

## 2. Konfigurasi Variabel Lingkungan

Salin `.env.example` menjadi `.env` (atau atur pada panel *Settings > Secrets* di platform hosting):

```env
GEMINI_API_KEY=your_server_side_gemini_api_key
ML_INFERENCE_URL=
PORT=3000
NODE_ENV=production
```

Catatan keamanan:
- Jangan pernah menambahkan awalan `VITE_` pada `GEMINI_API_KEY` atau kredensial server lainnya.
- `ML_INFERENCE_URL` hanya menerima skema `http:` atau `https:`. Jika dibiarkan kosong atau layanan Python mati, aplikasi otomatis memakai engine Geometri Komputasi TypeScript di Web Worker.

---

## 3. Build, Lint & Pengujian Sebelum Deploy

```bash
# 1. Instal dependensi
npm install

# 2. Type-check & lint aturan keamanan Firestore
npm run lint
npx eslint firestore.rules

# 3. Jalankan unit test TypeScript & benchmark 10 kategori gambar
npx tsx --test src/engine/vectorizer.test.ts
npx tsx --test src/engine/benchmark.test.ts

# 4. Jalankan verifikasi sintaks & manifest pipeline Python (ml/)
python3 -m unittest ml/tests/test_ml_pipeline.py -v

# 5. Build bundle frontend produksi
npm run build
```

---

## 4. Deploy Aturan Keamanan Firebase Firestore

Pastikan proyek Firebase terhubung (`firebase-applet-config.json` sudah ada), lalu deploy `firestore.rules`:

```bash
npx firebase deploy --only firestore:rules
```

Pastikan Google Sign-In diaktifkan di Firebase Console (*Authentication > Sign-in method > Google*) dan domain produksi ditambahkan ke **Authorized Domains**.

---

## 5. Menjalankan Server Produksi Node.js

```bash
NODE_ENV=production PORT=3000 npm run start
```

Atau jalankan langsung dengan `tsx` bila server belum dikompilasi ke JS murni:
```bash
NODE_ENV=production PORT=3000 npx tsx server.ts
```

> **Catatan `package.json`**: Script `"start": "node server.ts"` memakai dukungan strip-types Node.js modern; pastikan runtime produksi menjalankan Node 22.6+ atau gunakan `npx tsx server.ts` bila memakai Node 20.

---

## 6. Menjalankan Layanan PyTorch Opsional (`ml/`)

Apabila Anda telah melatih checkpoint (`ml/checkpoints/v0.1.0/model.pt`) sesuai instruksi `ml/README.md`:

```bash
VEKTORIS_CHECKPOINT_PATH=ml/checkpoints/v0.1.0/model.pt \
uvicorn ml.inference.app:app --host 127.0.0.1 --port 8001
```

Set `ML_INFERENCE_URL=http://127.0.0.1:8001` pada server Node.js. Endpoint `/api/ml/status` akan melaporkan status aktif model dan fallback otomatis bila layanan tidak terjangkau.

---

## 7. Pemeriksaan Kesehatan & Smoke Test Pasca-Deploy

1. `GET /api/health` → mengembalikan `{ ok: true, hasApiKey: <bool>, hasMlInference: <bool> }`.
2. `GET /api/ml/status` → mengembalikan status layanan PyTorch atau fallback `typescript_planar_worker`.
3. Buka aplikasi di browser, pastikan sampel default ter-render sebagai SVG murni (`EditorCanvas`), uji mode `Vector / Split / Planar`, tab `Parameter / Layer / AI / Ekspor`, dan tombol `Riwayat`.
