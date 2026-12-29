# Prosedur Intake Dataset Dunia Nyata — Naysoft Tracing Vectori

**Fase:** Phase 1.1 — Dataset Acquisition Readiness  
**Dokumen Pendamping:** `docs/accuracy/REAL_WORLD_DATASET_GUIDE.md`, `bench/datasets/real-world/manifest.json`  
**Validator & Benchmark:** `bench/realworldValidator.ts`, `bench/realworld.ts`, `bench/realworld.test.ts`  
**Status Dataset Saat Ini:** **0 pasangan valid** (`CONDITIONAL — INSUFFICIENT REAL-WORLD DATASET`)

---

## 1. Alur Intake Praktis (Step-by-Step)

Gunakan alur berikut setiap kali menambahkan pasangan `(raster, ground-truth SVG)` nyata ke dataset. **Dilarang** memasukkan data sintetis/buatan atau hasil tracing otomatis sebagai ground truth.

### 1.1 Menambahkan File Raster
1. Pastikan Anda memiliki izin/hak pakai artwork dan sudah menghapus metadata EXIF/XMP/IPTC.
2. Pilih folder kategori yang sesuai di bawah `bench/datasets/real-world/`:
   - `logos/`
   - `typography/`
   - `dtf/`
   - `illustrations/`
   - `difficult-inputs/`
3. Simpan file dengan format `png`, `jpeg`/`jpg`, atau `webp` menggunakan nama file anonim (mis. `logos/rw_logo_001.jpg`).
4. Jangan gunakan nama pelanggan, nomor telepon, nama file kamera (`IMG_YYYYMMDD_HHMMSS`), atau nama file WhatsApp (`WhatsApp Image ...`) — pola tersebut otomatis memicu *privacy warning* (`NEEDS_REVIEW`).

### 1.2 Menambahkan Referensi Ground-Truth SVG Independen
1. Ekspor file master vektor independen (bukan output tracer otomatis) sebagai **Plain SVG** ke `bench/datasets/real-world/references/<sample_id>.svg`.
2. Konversi semua teks (`<text>`) menjadi outline (`<path>`).
3. Pastikan elemen `<svg>` memiliki `viewBox="minX minY width height"` yang positif, valid, dan tidak memuat referensi eksternal (`http://`, `https://`, `file://`, `@import`).
4. Pertahankan lubang/counter (`evenodd` atau orientasi subpath konsisten) dan nested shapes.

### 1.3 Memberikan `sample_id` Anonim
Validator memeriksa pola `^[a-z0-9][a-z0-9_-]{2,63}$` (case-insensitive). Gunakan konvensi standar:
- Logos: `rw_logo_001` s.d. `rw_logo_006`
- Typography: `rw_typo_001` s.d. `rw_typo_005`
- DTF: `rw_dtf_001` s.d. `rw_dtf_007`
- Illustrations: `rw_illus_001` s.d. `rw_illus_006`
- Difficult inputs: `rw_diff_001` s.d. `rw_diff_006`

Tambahkan entri baru ke array `"samples"` pada `bench/datasets/real-world/manifest.json` mengikuti `example_sample_template` dengan nilai awal `"validation_status": "NEEDS_REVIEW"`:

```json
{
  "sample_id": "rw_logo_001",
  "category": "logos",
  "raster_file": "logos/rw_logo_001.png",
  "ground_truth_svg": "references/rw_logo_001.svg",
  "original_width": 800,
  "original_height": 600,
  "raster_format": "png",
  "source_type": "brand_export_rasterized",
  "transparency": false,
  "color_count_estimate": 4,
  "complexity": "medium",
  "notes": "Deskripsi teknis anonim (tanpa nama pelanggan/kontak).",
  "validation_status": "NEEDS_REVIEW"
}
```

### 1.4 Memvalidasi Dimensi & Rasio Aspek
`bench/realworldValidator.ts` memeriksa secara otomatis:
- **`original_width` / `original_height` vs raster aktual:** selisih `> 1 px` ditandai `NEEDS_REVIEW` (`manifest_dimension_mismatch`).
- **Resolusi raster:** sisi terpanjang `> 2400 px` diberi peringatan `NEEDS_REVIEW` (`high_resolution_sample`). Resolusi kecil (`< 300 px`) tetap diperbolehkan untuk `difficult-inputs` bila dicatat di `notes`.
- **Rasio aspek raster vs `viewBox` SVG:**
  - `<= 1,0%`: **OK**
  - `> 1,0%` s.d. `<= 5,0%`: **`NEEDS_REVIEW`** (`aspect_ratio_drift`)
  - `> 5,0%`: **`INVALID`** (`aspect_ratio_mismatch`)
- **Overlay manual:** Sebelum menyetujui sample, tumpuk render SVG (`opacity 50%`) di atas raster pada zoom 100% dan 400% untuk memastikan tidak ada pergeseran posisi atau crop.

### 1.5 Memeriksa Fitur SVG
Validator memanggil `inspectSvgSupport` (`src/engine/svgRoundTrip.ts`) ditambah pemeriksaan keamanan ground-truth:
- **Otomatis `INVALID`:** XML root/closing rusak, `viewBox` hilang/invalid, referensi eksternal (`href`/`xlink:href` ke `http(s)://`/`file://`/`//`, `url(http...)`, `@import`), `<script>`/`<foreignObject>`, tidak ada primitif vektor, tidak ada `fill`/`stroke`, segmen kurva invalid, atau gagal render di `sharp`.
- **Otomatis `NEEDS_REVIEW`:** `<text>` / referensi font, `<filter>`, `<linearGradient>` / `<radialGradient>`, `<pattern>`, `<clipPath>`, `<mask>`, `<image>` / `data:image/...`, fitur tidak didukung software rasterizer (`gap_filler`, `pure_outline`, `stroke_edges`), atau ukuran SVG `> 5 MB`.
- Perbaiki/outline fitur yang tidak kompatibel di salinan referensi bila memungkinkan, atau biarkan `NEEDS_REVIEW` agar tidak mencemari skor akurasi.

### 1.6 Memverifikasi Transparansi
- **PNG transparan (`transparency: true`):** pastikan raster benar-benar memiliki kanal alpha (`hasAlphaChannel` / piksel `alpha < 250`) dan SVG **tidak** memiliki `<rect>` latar belakang opaque yang menutup seluruh kanvas.
- **Raster opaque (`transparency: false`):** pastikan tidak ada piksel transparan tak terduga; sertakan `<rect>` latar solid pada SVG yang sesuai dengan warna latar raster (validator memberi peringatan bila raster opaque dipasangkan dengan SVG berlatar transparan).

### 1.7 Menghindari Sample Duplikat
Validator menghitung hash **SHA-256** untuk setiap file:
- `sample_id` ganda → **`INVALID`** (`duplicate_sample_id`).
- Pasangan `(raster + SVG)` identik → **`INVALID`** (`duplicate_pair_of`).
- Hash raster sama (SVG beda) → **`NEEDS_REVIEW`** (`duplicate_raster_content_of`).
- Hash SVG sama (raster beda, mis. JPEG kompresi vs PNG bersih dari master sama) → **`NEEDS_REVIEW`** (`duplicate_svg_content_of`). Pastikan memang disengaja dan catat jelas di `notes`.

### 1.8 Menyetujui atau Menolak Sample (`VALID` / `NEEDS_REVIEW` / `INVALID`)
- **Approve → ubah `validation_status` menjadi `"VALID"`** hanya jika:
  1. Validator otomatis menghasilkan `computed_status: "VALID"` (0 `reasons`, tanpa konflik aspek rasio/transparansi/privasi).
  2. Asal ground-truth SVG telah terverifikasi independen (bukan output tracing otomatis).
  3. Overlay visual raster vs SVG sejajar.
- **Tahan → biarkan `"NEEDS_REVIEW"`** jika masih ada fitur SVG kompleks, peringatan privasi, atau drift dimensi/transparansi yang belum diselesaikan. Sample ini **tidak** ikut dihitung dalam skor akurasi.
- **Reject → tetapkan `"INVALID"`** jika file rusak, rasio aspek melenceng `> 5%`, duplikat penuh, tidak punya referensi independen, atau memuat referensi eksternal/script. Validator tidak akan pernah mempromosikan sample yang sudah ditandai `INVALID` di manifest.
- **Larangan:** Jangan menghapus sample berstatus `VALID` hanya karena skor tracing engine buruk.

---

## 2. Target Distribusi 30 Sample

Target minimal kelulusan awal Phase 1.1 adalah **20 pasangan `VALID`**. Target ideal **30 pasangan `VALID`** didistribusikan sebagai berikut:

| Kategori | Folder | Prefix ID | Target Ideal (30) | Tersedia Saat Ini | Kekurangan |
|---|---|---|---:|---:|---:|
| **Logos** | `logos/` | `rw_logo_` | **6** | 0 | 6 |
| **Typography** | `typography/` | `rw_typo_` | **5** | 0 | 5 |
| **DTF Artwork** | `dtf/` | `rw_dtf_` | **7** | 0 | 7 |
| **Illustrations** | `illustrations/` | `rw_illus_` | **6** | 0 | 6 |
| **Difficult Inputs** | `difficult-inputs/` | `rw_diff_` | **6** | 0 | 6 |
| **Total** | — | — | **30** | **0** | **30** |

---

## 3. Checklist Submission per Kategori

### A. Logo (`logos/`, target: 6)
- [ ] File raster asli tersimpan anonim di `logos/rw_logo_NNN.<ext>` (minimal mencakup logo geometris, logo kompleks, logo berlubang, warna berdekatan/near-white, dan minimal 1 JPEG terkompresi).
- [ ] Ground-truth SVG independen di `references/rw_logo_NNN.svg` dengan `viewBox` valid dan seluruh teks sudah di-outline.
- [ ] `original_width`, `original_height`, `raster_format`, `transparency`, dan `color_count_estimate` sesuai file aktual.
- [ ] Rasio aspek raster vs SVG `<= 1,0%` dan overlay visual sejajar.
- [ ] Tidak ada nama merek/pelanggan sensitif atau kontak pribadi di nama file/`notes`.

### B. Typography (`typography/`, target: 5)
- [ ] Raster mencakup huruf tebal, huruf tipis, teks kecil (`12–24 px`), lettering dekoratif, dan counter tertutup (`A, B, D, O, P, R, Q`).
- [ ] **Wajib:** Seluruh `<text>` pada SVG referensi sudah dikonversi menjadi outline `<path>` (tidak bergantung font eksternal).
- [ ] Winding rule lubang huruf (`evenodd` / arah subpath) terverifikasi saat dirender di `sharp`.
- [ ] Kontras dan warna latar raster cocok dengan SVG.
- [ ] Metadata anonim dan `source_type` terisi jelas (mis. `font_export_outlined`, `manual_lettering_master`).

### C. DTF Artwork (`dtf/`, target: 7)
- [ ] Raster mencakup sablon 1 warna, multicolor, outline tipis, detail kecil, dan artwork PNG berlatar transparan.
- [ ] Untuk artwork transparan: `transparency: true`, raster memiliki kanal alpha aktual, dan SVG **tidak** memiliki `<rect>` latar opaque.
- [ ] Metadata EXIF/pelanggan dihapus dari file DTF produksi.
- [ ] Ukuran file tidak melebihi batas rekomendasi (`2400 px` / SVG `5 MB`), atau dicatat di `notes` bila memang diperlukan resolusi cetak tinggi.
- [ ] Detail kecil & outline tipis tetap cocok saat overlay zoom 400%.

### D. Illustration (`illustrations/`, target: 6)
- [ ] Raster mencakup maskot, karakter kartun, ilustrasi flat, ilustrasi ber-outline, dan detail rambut/mata/ekspresi.
- [ ] Ground-truth SVG bebas `<filter>`, `<image>`, atau *external reference*; jika memuat gradasi/clipPath/mask, dicatat eksplisit di `notes` dan ditandai `NEEDS_REVIEW` sampai ditinjau.
- [ ] Jumlah estimasi warna dan level `complexity` (`low`/`medium`/`high`/`very_high`) tercatat akurat.
- [ ] Aspek rasio raster vs SVG `<= 1,0%`.
- [ ] Tidak menggunakan output auto-trace sebagai ground truth.

### E. Difficult JPEG Input (`difficult-inputs/`, target: 6)
- [ ] Raster mencakup JPEG WhatsApp (kompresi berat/berulang), screenshot, gambar resolusi rendah (`< 300 px`), gambar blur, dan gambar ber-noise / *compression artifacts*.
- [ ] Nama file sudah diganti ke `rw_diff_NNN.jpg` / `.png` (hapus nama asli `WhatsApp Image ...` / `Screenshot_...`).
- [ ] Ground-truth SVG berasal dari versi bersih independen artwork yang sama (bila sepasang dengan sample kategori lain, catat hubungan tersebut di `notes` agar peringatan `duplicate_svg_content_of` dapat dipahami saat audit).
- [ ] Kondisi degradasi dijelaskan singkat di `notes` (mis. `whatsapp_recompressed_jpeg`, `blur_motion`, `low_res_220px`).
- [ ] Rasio aspek dan alignment tetap cocok terhadap SVG referensi.

---

## 4. Prosedur Validasi yang Reproducible

Setelah menambahkan atau memperbarui entri di `bench/datasets/real-world/manifest.json`, jalankan validator tanpa menjalankan tracing:

```bash
npx tsx bench/realworld.ts --validate-only
```

Opsional — simpan laporan validasi lengkap dalam format JSON untuk audit:

```bash
npx tsx bench/realworld.ts --validate-only --json=/tmp/realworld-validation.json
```

Verifikasi keluaran:
1. Periksa baris `Samples: total=... | VALID=... | NEEDS_REVIEW=... | INVALID=... | duplicates=...`.
2. Periksa tabel `## CATEGORY DISTRIBUTION` terhadap target 30 sample.
3. Periksa seluruh daftar `## EXCLUDED / UNEVALUATED SAMPLES` dan perbaiki setiap `reasons` (`INVALID`) atau `warnings` (`NEEDS_REVIEW`) yang dapat diselesaikan.
4. Pastikan unit test validator tetap lulus jika menggunakan manifest/fixture terpisah:
   ```bash
   npx tsx --test bench/realworld.test.ts
   ```
5. Selama jumlah `VALID < 20`, status keluaran akan tetap `CONDITIONAL — INSUFFICIENT REAL-WORLD DATASET` (dan skor akurasi **tidak** dihitung).

---

## 5. Cara Menjalankan Benchmark Penuh (>= 20 Pasangan Valid)

Begitu `npx tsx bench/realworld.ts --validate-only` menunjukkan **`VALID >= 20`**:

```bash
# Jalankan benchmark 3 mode (LEGACY vs STAGE_2B vs STAGE_2C) pada skala evaluasi default 2x
npx tsx bench/realworld.ts

# Simpan hasil lengkap JSON + jalankan pada skala evaluasi 4x (opsional, lebih lambat)
npx tsx bench/realworld.ts --scale=4 --json=bench/datasets/real-world/results_stage2d_parity.json
```

Catatan penting saat membaca hasil:
- Benchmark membandingkan **LEGACY**, **STAGE_2B**, dan **STAGE_2C** (`edge_sharpen: false`) menggunakan evaluator yang sama dengan Phase 1.
- Hasil dilaporkan **per sample** dan **diagregasi per kategori** (`GEOMETRY`, `COLOR`, `TOPOLOGY`, `COMPLEXITY`, `PERFORMANCE`) — jangan mereduksi seluruh dataset menjadi satu skor tunggal.
- Sampel `NEEDS_REVIEW` dan `INVALID` otomatis dikecualikan dari skor akurasi.
- Perbarui `docs/accuracy/PHASE_1_1_REPORT.md` dengan hasil aktual dan tunggu persetujuan eksplisit pengguna sebelum mengubah `adaptive_preprocess` atau memulai Phase 2.
- Untuk menjaga reproduksibilitas, gunakan flag `--manifest=path/to/manifest.json` bila ingin menguji subset atau batch terpisah tanpa mengubah manifest utama.

---

## 6. Status Proyek Saat Ini

```text
PHASE 1: CLOSED — CONDITIONAL PASS
PHASE 1.1: CONDITIONAL — DATASET NOT AVAILABLE
PHASE 2: NOT STARTED
```
