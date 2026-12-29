# Panduan Pengumpulan Dataset Dunia Nyata — Naysoft Tracing Vectori

**Fase:** Phase 1.1 — Real-World Dataset Validation  
**Lokasi dataset:** `bench/datasets/real-world/`  
**Target awal:** minimal **20 pasangan valid** (disarankan **30 pasangan valid**).

---

## 1. Aturan Prinsipil: Larangan Ground Truth Palsu

**Hasil tracing otomatis dari Naysoft Tracing Vectori (maupun auto-tracer lain yang belum diperiksa) DILARANG dijadikan ground truth untuk menilai dirinya sendiri.**

Ground-truth SVG **wajib** berasal dari sumber vektor independen yang telah diperiksa secara visual oleh manusia, misalnya:
- File master vektor asli (`.svg`, atau ekspor bersih dari `.ai`, `.cdr`, `.eps`, `.fig`) yang menjadi asal pembuatan file raster.
- Tracing manual presisi tinggi oleh desainer yang dibuat secara independen dan terverifikasi identik terhadap artwork raster.

---

## 2. Jenis Gambar yang Perlu Dikumpulkan

Usahakan mencakup kelima kategori berikut (distribusi dicatat apa adanya; tidak perlu memaksakan jumlah sama jika data nyata belum tersedia):

1. **`logos/` (Logo & Brand Mark):**
   - Logo geometris, logo kompleks, logo dengan lubang/counter, logo dengan warna berdekatan (termasuk *near-white*), serta logo JPEG terkompresi.
2. **`typography/` (Typography):**
   - Huruf tebal, huruf tipis, teks kecil (`12–24 px`), lettering dekoratif, dan huruf dengan counter tertutup (`A, B, D, O, P, R, Q`).
3. **`dtf/` (DTF Artwork):**
   - Desain sablon satu warna, desain multicolor, outline tipis, detail kecil, dan artwork berlatar transparan (PNG RGBA).
4. **`illustrations/` (Illustration):**
   - Maskot, karakter kartun, ilustrasi flat, ilustrasi dengan outline, serta detail rambut, mata, dan ekspresi.
5. **`difficult-inputs/` (Difficult Input):**
   - JPEG WhatsApp (kompresi berat/berulang), screenshot, gambar resolusi rendah, gambar blur, dan gambar dengan noise / *compression artifacts*.

---

## 3. Resolusi Minimum & Format Raster

- **Resolusi yang disarankan:** sisi terpanjang `400–1600 px` (batas peringatan evaluator default: `> 2400 px`). Untuk sub-kategori *low-resolution* (`difficult-inputs`), resolusi `< 300 px` diperbolehkan dan wajib dicatat di field `notes`.
- **Format raster yang didukung:** `png` (disarankan untuk transparansi/DTF/screenshot), `jpeg` / `jpg` (wajib untuk kasus artefak kompresi nyata), atau `webp`.
- **Konsistensi transparansi:** Jangan menyimpan PNG berlatar putih datar lalu menandai `transparency: true`, dan sebaliknya.

---

## 4. Cara Memperoleh & Mempersiapkan Ground-Truth SVG

1. Ekspor vektor referensi ke format **SVG 1.1 / Plain SVG**.
2. Konversi seluruh teks (`<text>`) menjadi outline/kurva (`Convert to Curves` / `Create Outlines`) agar evaluasi tidak bergantung pada font eksternal.
3. Hindari atau tandai untuk review (`NEEDS_REVIEW`) bila SVG memuat:
   - `<filter>` (blur/shadow),
   - `<linearGradient>` / `<radialGradient>` / `<pattern>`,
   - `<clipPath>` atau `<mask>`,
   - `<image>` / raster embedded (`data:image/...`),
   - referensi eksternal (`http://`, `https://`, `@import`, font eksternal).
4. Pastikan elemen `<svg>` memiliki `viewBox="minX minY width height"` yang valid dengan nilai positif.
5. Pastikan lubang huruf/bentuk (counter) dan nested shapes menggunakan winding rule yang benar (`evenodd` atau orientasi subpath yang konsisten).
6. Bila raster memiliki latar belakang solid (mis. putih `#FFFFFF`), sertakan `<rect>` latar yang sama pada SVG (atau pastikan konsistensi *matte* didokumentasikan). Untuk PNG transparan, **jangan** menambahkan `<rect>` latar opaque.

---

## 5. Cara Mencocokkan Raster dengan SVG

- **Aspek rasio:** Selisih `|(rasterW/rasterH) - (svgW/svgH)| / (rasterW/rasterH)` harus **≤ 1%** (`> 1%` ditandai `NEEDS_REVIEW`, `> 5%` ditandai `INVALID`).
- **Crop & padding:** Pastikan area kanvas raster dan `viewBox` SVG membingkai artwork dengan margin yang identik (tidak ada salah satu file yang ter-crop atau bergeser).
- **Verifikasi visual overlay:** Tumpuk hasil render SVG (`opacity: 50%`) di atas raster pada zoom 100% dan 400% untuk memastikan kontur, lubang, dan warna sejajar.

---

## 6. Aturan Penamaan File & Metadata Anonim

Gunakan ID anonim dengan pola:
`rw_<kategori>_<nomor3digit>` (huruf kecil, angka, `_` atau `-`).

Contoh:
- Raster: `logos/rw_logo_001.jpg`
- Ground truth: `references/rw_logo_001.svg`
- Typography: `typography/rw_typo_001.png` + `references/rw_typo_001.svg`
- DTF: `dtf/rw_dtf_001.png` + `references/rw_dtf_001.svg`
- Illustrations: `illustrations/rw_illus_001.png` + `references/rw_illus_001.svg`
- Difficult inputs: `difficult-inputs/rw_diff_001.jpg` + `references/rw_diff_001.svg`

Daftarkan setiap pasangan di `bench/datasets/real-world/manifest.json` mengikuti `example_sample_template` dengan field wajib:
`sample_id`, `category`, `raster_file`, `ground_truth_svg`, `original_width`, `original_height`, `raster_format`, `source_type`, `transparency`, `color_count_estimate`, `complexity`, `notes`, `validation_status`.

---

## 7. Prosedur Pemeriksaan Kualitas

1. Jalankan validator otomatis:
   ```bash
   npx tsx bench/realworld.ts --validate-only
   ```
2. Pastikan setiap pasangan yang ingin dihitung pada metrik akurasi berstatus **`VALID`** (bukan `NEEDS_REVIEW` atau `INVALID`).
3. Periksa tidak ada duplikat (`sample_id`, hash raster, maupun hash SVG).
4. Setelah lolos validasi, jalankan evaluasi 3 mode:
   ```bash
   npx tsx bench/realworld.ts
   ```
5. **Jangan menghapus sampel** hanya karena skor tracing-nya buruk; sampel sulit justru merupakan bukti utama untuk perbaikan Phase 2.

---

## 8. Privasi & Hak Penggunaan Artwork

- **Anonimisasi wajib:** Jangan mencantumkan nama pelanggan, nama usaha pribadi tanpa izin, nomor telepon, email, alamat, maupun path lokal/nama file asli kamera/WhatsApp (mis. `WhatsApp Image 2026-...`).
- **Hapus metadata EXIF/XMP/IPTC** dari file JPEG/PNG sebelum dimasukkan ke dataset.
- **Hak penggunaan:** Hanya masukkan artwork yang Anda miliki hak/izin penggunaannya untuk pengujian internal.
- **Pemrosesan 100% lokal:** Jangan mengunggah artwork dataset ke API atau layanan eksternal. Seluruh validator dan benchmark di `bench/realworld.ts` berjalan sepenuhnya lokal.
