# design.md — Vectorist menuju hasil dan API seperti vectorizer.ai

Dasar: repo `sofyan1196/Vectorist-` commit `e153c4e` (27 Des 2026) dan dokumentasi publik vectorizer.ai/api.

## 1. Tujuan dan batas

**Tujuan**
1. Hasil vektor bersih: tepi halus, garis tipis utuh, warna tidak pecah.
2. API HTTP yang nama parameternya sama dengan vectorizer.ai, sehingga klien yang sudah ada mudah dipindahkan.

**Bukan tujuan (untuk saat ini):** sistem kredit dan langganan, serta desain ulang UI.

**Batas yang perlu dipahami**
- vectorizer.ai menyatakan memakai jaringan deep learning dengan dataset sendiri. "Seperti vectorizer.ai" di sini diukur dengan kriteria terima di bagian 6, bukan janji hasil identik.
- Belum ada perbandingan langsung keluaran vectorizer.ai pada gambar uji yang sama. Target angka di bawah adalah usulan.

**Prioritas:** P0 kerjakan dulu, lalu P1, P2, P3. Kualitas (bagian 3) dan API (bagian 4) tidak saling bergantung.

## 2. Kondisi sekarang

**Sudah ada, jangan dibangun ulang:** grafik planar dengan tepi bersama, 5 jenis kurva, deteksi bentuk (lingkaran, elips, rounded rect, segitiga, bintang, bentuk D), panel palet/latar/sudut/geometri/layer (termasuk gabung region), ekspor SVG/DXF/PDF/EPS/PNG, Web Worker.

**Fakta yang memengaruhi rancangan**
- Engine di `src/engine/` adalah TypeScript murni dan bisa dijalankan di Node. API server tidak perlu menulis ulang engine.
- Endpoint ML (`/api/ml/segment`) hanya menghasilkan angka saran di panel. **Model ML tidak mengubah bentuk vektor secara langsung**; paling jauh menyarankan pengaturan, misalnya mode restorasi.
- 43 tes di 9 berkas lulus. `vectorizer.test.ts` tidak dijalankan karena paket `react` tidak terpasang di lingkungan uji.

**Baseline (preset default)**

| Kasus uji (600×400) | Bentuk hasil / seharusnya | Piksel meleset* |
|---|---|---|
| Lingkaran + bintang | 3 / 3 | 0% |
| Bingkai rounded rect | 3 / 3 | 0,22% |
| Teks 30 px | 24 / 24 | 13,7% |
| Garis miring 0,6 / 1 / 2 px | **32 / 4** | **55,9%** |

\*Render asli dan hasil pada 4× di latar putih. Hitung piksel yang salah satu kanal RGB-nya berbeda > 64, lalu bagi dengan jumlah piksel tinta pada gambar asli.

Bentuk besar sudah sangat akurat. Masalah ada pada detail tipis, teks kecil, dan warna halo.

## 3. Kualitas hasil

### 3.1 (P0) Garis tipis hilang atau terputus

**Gejala:** garis 0,6 px dan 1 px hampir lenyap. Hanya garis 2 px yang selamat.

**Perkiraan luas vektor dibanding luas sebenarnya**

| Lebar garis | Sekarang | Dengan perbaikan 1 + 2 |
|---|---|---|
| 0,6 px | 0,4% | 56% |
| 1 px | 11% | 90% |
| 2 px | 117% | 112% |

**Perbaikan 1: tebal dihitung dua kali** (`planarGraph.ts`, `computeSubpixelAaRing`)

Pada region selebar 1 px, kedua dinding membaca piksel parsial yang sama. Masing-masing bergeser ke dalam sebesar `1 − c` (c = cakupan tinta), sehingga lebarnya menjadi `2c − 1`, padahal seharusnya `c`. Untuk c = 0,6 lebarnya tinggal 0,2.

Sisipkan tepat sebelum `wallShiftX[k] = -nx * shift;`:

```ts
const regionAt = (x: number, y: number) =>
  x >= 0 && x < width && y >= 0 && y < height ? regionMap[y * width + x] : -1;
if (shift > 0 && rightRegion >= 0 &&
    regionAt(Math.floor(mx - nx * 1.5), Math.floor(my - ny * 1.5)) !== rightRegion) shift *= 0.5;
if (shift < 0 && leftRegion >= 0 &&
    regionAt(Math.floor(mx + nx * 1.5), Math.floor(my + ny * 1.5)) !== leftRegion) shift *= 0.5;
```

**Perbaikan 2: penghalusan melipat bentuk tipis** (`planarGraph.ts`, `taubinSmoothRing`)

Sisipkan sebelum komentar `// Pin true macro-corners`:

```ts
if (isClosed) {
  let area2 = 0, per = 0;
  for (let i = 0; i < ringLen; i++) {
    const u = aaRing[i], v = aaRing[(i + 1) % ringLen];
    area2 += u.x * v.y - v.x * u.y;
    per += Math.hypot(v.x - u.x, v.y - u.y);
  }
  if (per > 0 && Math.abs(area2) / per < 2.5) {
    return [...aaRing.map((q) => ({ ...q })), { ...aaRing[0] }];
  }
}
```

**Status:** perbaikan 1 dan 2 diuji pada salinan sementara, **belum diterapkan ke repo**. 43 tes tetap lulus, piksel meleset pada kasus garis turun dari 55,9% ke 38,6%, dan teks kecil dari 13,7% ke 12,7%. Garis tipis kini terlihat, tetapi masih putus-putus. Itu ditangani dua perbaikan berikut.

**Perbaikan 3: sambungan diagonal** (belum diuji)
- Pelabelan komponen di `extractPlanarTopology` memakai 4 tetangga. Garis 1 px yang miring pecah di setiap anak tangga.
- Gunakan 8 tetangga hanya untuk struktur tipis berwarna tinta. Warna latar tetap 4 tetangga agar tidak saling silang.
- Penelusuran tepi di titik pelana harus mengikuti aturan yang sama.

**Perbaikan 4: garis di bawah 1 px** (belum diuji)
- Setelah segmentasi, hanya 300 dari 520 kolom garis 0,6 px yang berlabel tinta, karena piksel dengan cakupan < 50% menjadi latar.
- Deteksi ridge (piksel lebih gelap atau terang daripada kedua sisinya) sebelum pelabelan keras.
- Telusuri garis tengahnya, hitung lebar dari total cakupan melintang, lalu keluarkan sebagai poligon isi.
- `centerline.ts` bisa dipakai ulang untuk penelusuran.

### 3.2 (P0) Warna halo pada preset Fidelitas Tinggi

Pada `uji-warna-teks.png`:

| `palette_tolerance` | Warna | Bentuk | Ukuran SVG |
|---|---|---|---|
| 18 (sekarang) | 9 | 221 | 195 KB |
| 20–24 | 7 | 90 | 83 KB |

Dua warna tambahan (`#DA1E30`, `#1352C5`) hampir sama dengan merah dan biru aslinya, tidak punya satu pun piksel bagian dalam, dan menjadi serpihan di sepanjang tepi. Kemungkinan asalnya efek *ringing* saat gambar dikecilkan.

- **Cepat:** di `presets.ts`, preset `high_fidelity`, ubah `palette_tolerance` 18 menjadi 22.
- **Struktural:** di `quantize.ts`, gabungkan warna yang (a) tidak punya piksel bagian dalam (kedelapan tetangganya sewarna) **dan** (b) jaraknya sangat dekat dengan warna tetangganya. Syarat (b) penting, karena garis tipis asli juga tidak punya piksel bagian dalam.
- **Wajib diuji:** putih dan krem yang bersebelahan tetap dua warna.

### 3.3 (P1) Teks kecil bergelombang

Huruf utuh dan jumlah bentuknya benar, tetapi tepinya bergelombang.

Jangan diatasi dengan pengaturan berikut, karena pada uji hasilnya lebih buruk:

| Pengaturan | Piksel meleset |
|---|---|
| Default | 13,7% |
| Restorasi `light` | 16,2% |
| Restorasi `strong` | 19,7% |
| Sub-piksel dimatikan | 26,4% |

Preset Fidelitas Tinggi menghasilkan 9,6%, jadi toleransi kurva yang lebih ketat membantu.

**Hipotesis yang perlu diuji, satu per satu**
1. Batasi pergeseran penghalusan menurut lebar goresan lokal (sekarang sampai 1,8 px).
2. Untuk goresan < 4 px, pengambilan warna dalam pada jarak 1,8–2,6 px jatuh di luar huruf, lalu memakai warna palet. Coba ambil piksel paling pekat di sepanjang garis normal.
3. Gunakan toleransi kurva adaptif: lebih ketat pada bentuk kecil.

### 3.4 (P2) Konsistensi geometri

| Hal | Sekarang | Target |
|---|---|---|
| Simetri | Hanya menggeser pusat bentuk primitif | Kurva bentuk bebas ikut dicerminkan dan dirata-rata |
| Bentuk berulang | Hanya menyamakan ukuran primitif | Berbagi satu outline (translasi/rotasi) |
| Lingkaran berlubang | `detectParameterizedShape` menolak jika ada lubang | Mode `stacked` tetap keluarkan `<circle>` |

### 3.5 (P3) Machine learning

Kerjakan setelah 3.1–3.3 selesai dan benchmark ada di repo. Agar berpengaruh, server inferensi harus mengirim peta tepi/sudut (`return_maps: true`) dan engine memakainya di `computeSubpixelAaRing` serta `detectCorners`. Terima hanya jika benchmark membaik.

## 4. API kompatibel vectorizer.ai

### 4.1 Endpoint

| Endpoint | Fungsi |
|---|---|
| `POST /api/v1/vectorize` | multipart masuk, berkas vektor keluar |
| `POST /api/v1/download` | format lain dari `image.token` |
| `POST /api/v1/delete` | hapus gambar tersimpan, balas `success` |
| `GET /api/v1/account` | `subscriptionPlan`, `subscriptionState`, `credits` |

- **Autentikasi:** HTTP Basic (API Id dan API Secret). Simpan secret dalam bentuk hash.
- **Header balasan:** `X-Image-Token` (jika `policy.retention_days > 0`), `X-Credits-Charged`, `X-Credits-Calculated` (mode test). `X-Receipt` hanya diperlukan jika kelak ada mode preview berbayar.
- **Format error:** `{"error":{"status":400,"code":1006,"message":"..."}}`

| HTTP | Kode | Arti |
|---|---|---|
| 400 | 1005 / 1006 / 1019 | gambar tidak ada / tidak terbaca / parameter salah |
| 401 | 1001 / 1004 | API Id tidak dikenal / secret salah |
| 413 | 1012 / 1013 | berkas terlalu besar / piksel terlalu banyak |
| 429 | 1015 | kena batas laju |

### 4.2 Parameter

Status: **Ada** = engine sudah mendukung, tinggal dipetakan. **Sebagian** = perlu penyesuaian. **Belum** = dibuat baru.

| Parameter | Default | Status |
|---|---|---|
| `image`, `image.base64` (maks 1 MB), `image.url`, `image.token` | – | Belum |
| `mode`: production, preview, test, test_preview | production | Belum (mulai dari production dan test) |
| `input.max_pixels` (100 – 3.145.828) | 2.097.252 | Belum |
| `policy.retention_days` (0–30) | 0 | Belum |
| `processing.max_colors` (0–256) | 0 | Ada |
| `processing.palette` | kosong | Sebagian (format `PaletteRule` berbeda) |
| `processing.shapes.min_area_px` | 0,125 | Ada |
| `output.file_format`: svg, eps, pdf, dxf, png | svg | Sebagian (PNG butuh rasterizer server) |
| `output.svg.version` | svg_1_1 | Belum |
| `output.svg.fixed_size` | false | Belum (sekarang selalu menulis width/height) |
| `output.svg.adobe_compatibility_mode` | false | Sebagian (preset kurva `illustrator`) |
| `output.dxf.compatibility_level`: lines_only, lines_and_arcs, lines_arcs_and_splines | lines_and_arcs | Sebagian (sekarang R12/R2000/R2018, tanpa SPLINE) |
| `output.bitmap.anti_aliasing_mode` | anti_aliased | Belum |
| `output.draw_style`: fill_shapes, stroke_shapes, stroke_edges | fill_shapes | Ada (`stroke_shapes` = mode `pure_outline`) |
| `output.shape_stacking`: cutouts, stacked | cutouts | Ada |
| `output.group_by`: none, color, parent, layer | none | Belum (`parentRegionId` dan `depth` sudah ada) |
| `output.parameterized_shapes.flatten` | false | Ada |
| `output.curves.allowed.*` | semua true | Ada |
| `output.curves.line_fit_tolerance` | 0,1 | Sebagian |
| `output.gap_filler.enabled` | true | Ada |
| `output.gap_filler.stroke_width` | 2,0 | Sebagian (default sekarang 1,25) |
| `output.gap_filler.clip`, `.non_scaling_stroke` | false, true | Belum |
| `output.strokes.*` | lebar 1,0 | Sebagian (warna `stroke_edges` masih tetap) |
| `output.size.*` (scale, width, height, unit, aspect_ratio, align, dpi) | – | Belum |

### 4.3 Struktur server

```
server/api/v1/
  routes.ts    endpoint di atas
  auth.ts      HTTP Basic, batas laju per API Id
  params.ts    nama bertitik -> VectorizerConfig, validasi rentang
  decode.ts    sharp -> RGBA (BMP perlu decoder tambahan)
  pool.ts      worker_threads yang memanggil vectorizeWithPipeline
  render.ts    SVG/PDF/EPS/DXF dari exporter yang ada, PNG lewat sharp
  store.ts     image.token, kedaluwarsa otomatis
  errors.ts    format error di 4.1
```

Paket baru: `sharp` dan parser multipart (misalnya `busboy`).

**Keamanan (wajib sebelum dibuka ke publik)**
- `image.url`: hanya http/https, tolak alamat privat dan loopback (termasuk setelah redirect), batasi ukuran dan waktu.
- Periksa dimensi dari header gambar sebelum decode penuh. Batas vectorizer.ai: 33.554.432 piksel.
- Batasi waktu tiap job dan jumlah worker. Balas 429 jika antrean penuh.
- Jangan menulis isi gambar atau secret ke log.

## 5. UI

Panel "Refine result" vectorizer.ai (tangkapan layar di `public/assets/aistudio/`) berisi Background, Palette, Regions, Geometry, dan Corners. Vectorist sudah punya padanannya. Yang perlu menyusul hanya tombol simetri dan bentuk berulang setelah 3.4 selesai.

## 6. Tahapan dan kriteria terima

| Tahap | Isi | Selesai jika |
|---|---|---|
| M0 | Benchmark di `bench/` (lampiran) | Angka baseline tercatat dan bisa diulang |
| M1 | 3.1 perbaikan 1–2, dan 3.2 | Garis ≤ 40% meleset; `uji-warna-teks` Fidelitas Tinggi ≤ 100 bentuk |
| M2 | 3.1 perbaikan 3–4 | Garis: tepat 4 bentuk, ≤ 10% meleset |
| M3 | 3.3 | Teks ≤ 5% meleset |
| M4 | API: vectorize, auth, error, parameter berstatus Ada | `curl -u id:secret -F image=@logo.png` menghasilkan SVG |
| M5 | Token, download, delete, account, parameter sisanya | Semua parameter 4.2 tervalidasi dan teruji |
| M6 | 3.4, lalu 3.5 | Benchmark tidak turun |

**Berlaku di semua tahap:** lingkaran + bintang tetap 0%, bingkai ≤ 0,3%, semua tes lulus.

**Aturan untuk AI coding agent**
1. Kerjakan satu perbaikan per commit.
2. Jalankan tes dan benchmark sebelum dan sesudah, tulis angkanya di pesan commit.
3. Jika angka memburuk, batalkan perubahan.
4. Jangan menyebut sesuatu "selesai" tanpa angka benchmark.

## Lampiran: kasus uji

Semua berukuran 600×400 dengan latar `<rect width="600" height="400" fill="#FFFFFF"/>`, dirasterkan lalu divektorkan.

```xml
<!-- 1. lingkaran + bintang: 3 bentuk -->
<circle cx="160" cy="180" r="110.3" fill="#DC2832"/>
<!-- bintang 5 sudut #FFC814, pusat (160,180), radius luar 82, dalam 34, puncak di atas -->

<!-- 2. garis tipis: 4 bentuk -->
<path d="M40 60.3L560 75.3"   stroke="#111111" stroke-width="0.6"/>
<path d="M40 140.3L560 155.3" stroke="#111111" stroke-width="1"/>
<path d="M40 220.3L560 235.3" stroke="#111111" stroke-width="2"/>

<!-- 3. bingkai: 3 bentuk -->
<rect x="100.4" y="120.4" width="400" height="120" rx="32" fill="none" stroke="#1E5AC8" stroke-width="16"/>

<!-- 4. teks kecil: 24 bentuk -->
<text x="40" y="200" font-family="DejaVu Sans" font-size="30" fill="#143C2D">Jember sejak 2026</text>
```
