# PHASE 1.1 REPORT — Real-World Dataset Acquisition & Validation

**Project:** Naysoft Tracing Vectori (`sofyan1196/Vectorist-`)  
**Status Akhir Phase 1.1:** **CONDITIONAL — UNPAIRED RASTER THUMBNAILS FOUND, 0 VALID SVG PAIRS**  
**Default Pipeline:** **LEGACY** (`config.processing.adaptive_preprocess` = `undefined` / efektif `false`)  
**Versi Preprocessing Adaptif:** `ADAPTIVE_PREPROCESS_VERSION = '2c.1'`  
**Status `M-06b`:** Tetap `test.todo`

---

## 1. Executive Summary & Keterbatasan Akses GitHub

Audit aktual dilakukan langsung terhadap isi workspace lokal proyek (`bench/datasets/real-world/` dan seluruh repositori di luar `node_modules/` serta `dist/`). **Keterbatasan akses:** lingkungan ini bukan repositori Git (`fatal: not a git repository`) dan tidak mengakses URL GitHub (`https://github.com/sofyan1196/Vectorist-/tree/main/bench/datasets/real-world/references`) secara langsung; seluruh temuan didasarkan pada salinan file aktual di workspace saat audit dijalankan.

**Temuan utama yang benar-benar diverifikasi:**
- Ditemukan **30 file PNG raster** baru di dalam `bench/datasets/real-world/references/` (`01_logo_brand_mark_01.png` s.d. `30_difficult_input_06.png`) dengan **0 duplikat SHA-256**.
- Ditemukan **0 file `.svg`** di seluruh repositori (baik di `references/` maupun di folder lain).
- Karena **0 pasangan `(raster, ground-truth SVG)`** tersedia, **`manifest.json` dipertahankan kosong (`samples: []`)** dan **benchmark penuh `npx tsx bench/realworld.ts` TIDAK dijalankan** (tidak ada skor akurasi yang dikarang).
- Seluruh 30 PNG juga memiliki catatan QA penting (lihat Bagian 8): ditempatkan di folder `references/` (bukan subfolder kategori), beresolusi thumbnail kecil (`122–192 × 149–184 px`), seluruhnya `RGB` tanpa kanal alpha (termasuk 7 file DTF), dan sampel yang diperiksa secara visual tampak memiliki bingkai kartu gelap melengkung (*rounded dark card border*) di tepi gambar.

---

## 2. Jumlah File yang Ditemukan

| Lokasi | Jumlah File | Detail |
|---|---:|---|
| `bench/datasets/real-world/manifest.json` | 1 | Schema `1.1.0`, `samples: []` (dipertahankan kosong) |
| `bench/datasets/real-world/README.md` + 5 subfolder kategori `README.md` | 6 | Dokumentasi struktur & kategori |
| `bench/datasets/real-world/references/README.md` | 1 | File `1 byte` (kosong/newline; termodifikasi di sesi lain) |
| `bench/datasets/real-world/references/*.png` | **30** | Seluruhnya raster PNG, 3-channel RGB, tanpa alpha |
| File raster di `logos/`, `typography/`, `dtf/`, `illustrations/`, `difficult-inputs/` | **0** | Kosong (hanya `README.md`) |
| File `.svg` di seluruh repositori (`find . -iname '*.svg'`) | **0** | Tidak ada ground-truth SVG |
| **Total file di `bench/datasets/real-world/`** | **38** | 30 PNG + 7 README + 1 manifest |

---

## 3. Ringkasan Pasangan & Status Validasi

- **Total pasangan raster + SVG terdaftar di `manifest.json`:** **0**
- **`VALID`:** **0** (target minimal **20**, target ideal **30**)
- **`NEEDS_REVIEW`:** **0**
- **`INVALID`:** **0** *(catatan: ke-30 PNG di `references/` belum dapat didaftarkan karena tidak memiliki pasangan SVG ground-truth)*
- **Duplikat SHA-256 antar 30 PNG:** **0** (seluruh 30 hash unik)

---

## 4. Distribusi Lima Kategori

| Kategori | File PNG Ditemukan (di `references/`) | Target Ideal | Pasangan SVG Valid | Status |
|---|---:|---:|---:|---|
| `logos` | 6 (`01..06_logo_brand_mark_*.png`) | 6 | **0** | Raster thumbnail ada, SVG belum ada |
| `typography` | 5 (`07..11_typography_*.png`) | 5 | **0** | Raster thumbnail ada, SVG belum ada |
| `dtf` | 7 (`12..18_artwork_dtf_*.png`) | 7 | **0** | Raster thumbnail ada (tanpa alpha), SVG belum ada |
| `illustrations` | 6 (`19..24_illustration_*.png`) | 6 | **0** | Raster thumbnail ada, SVG belum ada |
| `difficult-inputs` | 6 (`25..30_difficult_input_*.png`) | 6 | **0** | Raster thumbnail ada, SVG belum ada |
| **Total** | **30** | **30** | **0** | **Belum memenuhi syarat validasi** |

---

## 5. Daftar Lengkap 30 File PNG yang Ditemukan (Metadata Aktual & SHA-256)

| File (`references/`) | Format | Dimensi | Channels / Alpha | Ukuran (B) | SHA-256 (10 hex) |
|---|---|---:|---|---:|---|
| `01_logo_brand_mark_01.png` | png | 146×184 | ch=3 / false (0.0%) | 26531 | `bc0b5d97c9` |
| `02_logo_brand_mark_02.png` | png | 146×184 | ch=3 / false (0.0%) | 33464 | `610bfb0f92` |
| `03_logo_brand_mark_03.png` | png | 148×184 | ch=3 / false (0.0%) | 26416 | `86d501a035` |
| `04_logo_brand_mark_04.png` | png | 148×184 | ch=3 / false (0.0%) | 32017 | `2e06faf354` |
| `05_logo_brand_mark_05.png` | png | 153×184 | ch=3 / false (0.0%) | 29446 | `6dfed50b19` |
| `06_logo_brand_mark_06.png` | png | 146×184 | ch=3 / false (0.0%) | 31066 | `039558e475` |
| `07_typography_01.png` | png | 171×160 | ch=3 / false (0.0%) | 20676 | `b66263478d` |
| `08_typography_02.png` | png | 163×160 | ch=3 / false (0.0%) | 22376 | `80d91c8ee1` |
| `09_typography_03.png` | png | 185×160 | ch=3 / false (0.0%) | 24883 | `58a151e958` |
| `10_typography_04.png` | png | 177×160 | ch=3 / false (0.0%) | 25416 | `955a095d3c` |
| `11_typography_05.png` | png | 192×160 | ch=3 / false (0.0%) | 23102 | `e2a68bfc87` |
| `12_artwork_dtf_01.png` | png | 122×170 | ch=3 / false (0.0%) | 35578 | `45c5860e87` |
| `13_artwork_dtf_02.png` | png | 138×170 | ch=3 / false (0.0%) | 47683 | `2d446c313f` |
| `14_artwork_dtf_03.png` | png | 132×170 | ch=3 / false (0.0%) | 36293 | `923b44c7d6` |
| `15_artwork_dtf_04.png` | png | 122×170 | ch=3 / false (0.0%) | 36292 | `d2c0b6c0a6` |
| `16_artwork_dtf_05.png` | png | 123×170 | ch=3 / false (0.0%) | 36157 | `5cf485697a` |
| `17_artwork_dtf_06.png` | png | 122×170 | ch=3 / false (0.0%) | 32060 | `8107679283` |
| `18_artwork_dtf_07.png` | png | 124×170 | ch=3 / false (0.0%) | 31492 | `2c4e3a2c8b` |
| `19_illustration_01.png` | png | 146×149 | ch=3 / false (0.0%) | 34215 | `82675fcc3a` |
| `20_illustration_02.png` | png | 147×149 | ch=3 / false (0.0%) | 37463 | `fd1f4635be` |
| `21_illustration_03.png` | png | 148×149 | ch=3 / false (0.0%) | 39170 | `6494b8d053` |
| `22_illustration_04.png` | png | 148×149 | ch=3 / false (0.0%) | 37382 | `d7c4596b53` |
| `23_illustration_05.png` | png | 153×149 | ch=3 / false (0.0%) | 32358 | `e3c13b7798` |
| `24_illustration_06.png` | png | 146×149 | ch=3 / false (0.0%) | 33373 | `e7e4dbdb5b` |
| `25_difficult_input_01.png` | png | 146×158 | ch=3 / false (0.0%) | 26252 | `df48196d9d` |
| `26_difficult_input_02.png` | png | 147×158 | ch=3 / false (0.0%) | 21794 | `23ba3c2877` |
| `27_difficult_input_03.png` | png | 148×158 | ch=3 / false (0.0%) | 27705 | `ffcc35a7ff` |
| `28_difficult_input_04.png` | png | 148×158 | ch=3 / false (0.0%) | 30542 | `64612fbb58` |
| `29_difficult_input_05.png` | png | 153×158 | ch=3 / false (0.0%) | 26634 | `ab5307274f` |
| `30_difficult_input_06.png` | png | 146×158 | ch=3 / false (0.0%) | 26177 | `b1edd62e4c` |

---

## 6. Detail Masalah QA pada File yang Ditemukan

Berdasarkan inspeksi metadata seluruh 30 file serta inspeksi visual terhadap 7 sampel perwakilan (`01_logo_brand_mark_01.png`, `02_logo_brand_mark_02.png`, `07_typography_01.png`, `12_artwork_dtf_01.png`, `13_artwork_dtf_02.png`, `19_illustration_01.png`, `25_difficult_input_01.png`):

1. **Tidak ada ground-truth SVG:** Seluruh 30 file adalah PNG tanpa file `.svg` referensi independen, sehingga tidak dapat digunakan untuk evaluasi `IoU`, `bF1`, `Chamfer`, `Hausdorff`, maupun `ΔE2000`.
2. **Penempatan folder terbalik:** File raster diletakkan di `references/` (yang dirancang khusus untuk file `.svg`), sedangkan folder `logos/`, `typography/`, `dtf/`, `illustrations/`, dan `difficult-inputs/` kosong. *(File asli pengguna TIDAK dipindahkan maupun dihapus.)*
3. **Resolusi thumbnail sangat kecil:** Seluruh 30 PNG berukuran **`122–192 × 149–184 px`**, jauh di bawah rekomendasi **`400–1600 px`**. Pada kasus normal, ukuran ini mengurangi akurasi tepi dan detail halus; gambar tampak dipotong dari tampilan *grid card*.
4. **Bingkai kartu gelap melengkung (*rounded dark card border*):** Ketujuh sampel visual yang diperiksa memperlihatkan sudut gelap melengkung di tepi kiri/atas/kanan hasil *crop* kartu. Ini akan terbaca sebagai objek foreground tambahan oleh engine tracing dan mencemari ground truth bila tidak di-crop bersih.
5. **Tidak ada transparansi pada file DTF:** Seluruh 7 file `12..18_artwork_dtf_*.png` memiliki `channels=3` (`hasAlpha=false`, `0.0%` transparan), sehingga belum menguji skenario DTF berlatar transparan.
6. **Karakteristik konten khusus:**
   - `01_logo_brand_mark_01.png` dan `02_logo_brand_mark_02.png` menggunakan gradasi warna kompleks (bila dibuat SVG referensi dengan `<linearGradient>`, otomatis masuk `NEEDS_REVIEW`).
   - `25_difficult_input_01.png` adalah foto kucing yang sangat blur tanpa geometri vektor tajam (kurang cocok dijadikan pasangan ground-truth SVG deterministik tanpa catatan khusus).
7. **`references/README.md` kosong (`1 byte`):** Tercatat berubah di sesi lain menjadi baris kosong.

---

## 7. Hasil Validasi & Eksekusi Perintah

| Perintah | Hasil |
|---|---|
| `npx tsx bench/realworld.ts --validate-only` | Exit `0` — `total=0 \| VALID=0 \| NEEDS_REVIEW=0 \| INVALID=0 \| duplicates=0 \| Status: CONDITIONAL — INSUFFICIENT REAL-WORLD DATASET` |
| `npx tsx bench/realworld.ts --validate-only --json=/tmp/realworld-validation.json` | Exit `0` — laporan JSON tersimpan di `/tmp/realworld-validation.json` |
| `npx tsx --test bench/realworld.test.ts` | **6/6 pass**, **0** fail |
| `vite build` (`compile_applet`) | **PASS** (0 error) |
| `tsc --noEmit` (`lint_applet`) | **PASS** (0 error) |

*(Catatan: `bench/datasets/real-world/manifest.json` tidak diubah karena tidak ada pasangan `(raster, ground-truth SVG)` valid.)*

---

## 8. Hasil Benchmark 3 Mode (`LEGACY` vs `STAGE_2B` vs `STAGE_2C`)

**TIDAK DIJALANKAN** — Jumlah pasangan `VALID` adalah **`0` (< `20`)**. Sesuai aturan Phase 1.1, benchmark penuh tidak dijalankan dan tidak ada skor akurasi yang dikarang.

- **`LEGACY`:** Belum dievaluasi pada dataset dunia nyata (`0` pasangan `VALID`).
- **`STAGE_2B`:** Belum dievaluasi pada dataset dunia nyata (`0` pasangan `VALID`).
- **`STAGE_2C`:** Belum dievaluasi pada dataset dunia nyata (`0` pasangan `VALID`).

---

## 9. Rekomendasi Langkah Selanjutnya

1. **Sediakan file master/referensi `.svg` independen** untuk minimal 20 (ideal 30) pasangan nyata — jangan memakai output auto-trace Naysoft sebagai ground truth.
2. **Gunakan file raster resolusi penuh (`400–1600 px`) tanpa *rounded dark card border*** (pindahkan atau tambahkan file raster bersih ke `logos/`, `typography/`, `dtf/`, `illustrations/`, dan `difficult-inputs/`).
3. **Pastikan minimal sebagian file `dtf/` berbentuk PNG RGBA transparan** yang sesungguhnya.
4. **Daftarkan pasangan ke `manifest.json`** dengan ID anonim (`rw_<kategori>_NNN`), lalu jalankan kembali `npx tsx bench/realworld.ts --validate-only` hingga `VALID >= 20`.
5. Setelah `VALID >= 20`, barulah jalankan `npx tsx bench/realworld.ts --scale=4` untuk membandingkan `LEGACY`, `STAGE_2B`, dan `STAGE_2C`.

*(Kondisi produksi tetap terkunci: `adaptive_preprocess` OFF / Legacy default, `ADAPTIVE_PREPROCESS_VERSION = '2c.1'`, `M-06b` tetap `test.todo`, Phase 2 belum dimulai.)*
