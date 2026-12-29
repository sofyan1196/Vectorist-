# PHASE 1.1 REPORT — Dataset Validation & External Reference Benchmark

**Project:** Naysoft Studio (sebelumnya *Naysoft Tracing Vectori*, `sofyan1196/Vectorist-`)
**Tanggal Pembaruan:** 2026-12-29
**Status Phase 1:** **CLOSED — CONDITIONAL PASS**
**Status Phase 1.1:** **CONDITIONAL PASS — 25/25 TEKNIS VALID (PROXY BENCHMARK, 5 DIFFICULT-INPUTS DILEWATI)**
**Status Phase 2:** **NOT STARTED** *(menunggu keputusan pengembangan)*
**Default Pipeline:** **LEGACY** (`config.processing.adaptive_preprocess` = `undefined` / efektif `false`)
**Versi Preprocessing Adaptif:** `ADAPTIVE_PREPROCESS_VERSION = '2c.1'`
**Status `M-06b`:** Tetap `test.todo`

---

## 1. Ringkasan Eksekutif & Catatan Provenance

- **Total pasangan terdaftar & lolos validator (`manifest.json`):** **25 pasangan** (`01` s.d. `25`), **0 `NEEDS_REVIEW`**, **0 `INVALID`**, **0 duplikat SHA-256**.
- **5 sampel dilewati atas permintaan pemilik proyek:** `26_difficult_input_02.png` s.d. `30_difficult_input_06.png` belum memiliki pasangan SVG dan tidak dimasukkan ke `manifest.json`.
- **Total eksekusi benchmark:** **75 run** (25 sampel × 3 mode: `LEGACY`, `STAGE_2B`, `STAGE_2C`), **0 gagal**.
- **Catatan kejujuran provenance (penting):** Struktur XML ke-25 file `.svg` yang diunggah memiliki pola khas keluaran *auto-tracer* eksternal (`<!DOCTYPE svg ...>`, `viewBox="0.00 0.00 W.00 H.00"`, `<g stroke-width="2.00" fill="none" stroke-linecap="butt">`, `vector-effect="non-scaling-stroke"`). Oleh karena itu, hasil benchmark ini diklasifikasikan sebagai **External Reference / Proxy Parity Benchmark** (`"source_type": "external_reference_svg"`), bukan klaim ground-truth vektor buatan manusia murni.
- **Isolasi kode produksi:** Tidak ada file algoritma produksi di `src/engine/*` yang diubah.

---

## 2. Distribusi Kategori & Status Validasi

| Kategori | Total PNG di `references/` | Pasangan Terdaftar (`VALID`) | `NEEDS_REVIEW` | `INVALID` | Dilewati (tanpa SVG) |
|---|---:|---:|---:|---:|---:|
| `logos` | 6 | **6** | 0 | 0 | 0 |
| `typography` | 5 | **5** | 0 | 0 | 0 |
| `dtf` | 7 | **7** | 0 | 0 | 0 |
| `illustrations` | 6 | **6** | 0 | 0 | 0 |
| `difficult-inputs` | 6 | **1** | 0 | 0 | 5 |
| **Total** | **30** | **25** | **0** | **0** | **5** |

Verifikasi perintah resmi:
```bash
npx tsx bench/realworld.ts --validate-only --json=/tmp/realworld-validation.json
# Samples: total=25 | VALID=25 | NEEDS_REVIEW=0 | INVALID=0 | duplicates=0
# Status: PASS — 25 valid real-world pairs (target >= 20)
```

Seluruh 25 pasangan memenuhi:
- Dimensi PNG ↔ SVG `viewBox` cocok tepat **1:1**.
- Bebas `<image>`, `<script>`, `<text>`, `<foreignObject>`, dan referensi URL eksternal.
- 0 duplikat hash SHA-256 pada file PNG maupun SVG.

---

## 3. Hasil Agregat Per Kategori (`LEGACY` vs `STAGE_2B` vs `STAGE_2C`, `--scale=2`)

| Category | Mode | N | Fail | MeanIoU | MeanBF1 | MeanChamf | MaxHaus | MeanFgAcc% | MeanDE2000 | MissH | ExtH | TopoOK | MeanShp | MeanCol | MeanSVG(KB) | MeanMs |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|
| `logos` | `LEGACY` | 6 | 0 | 0.9995 | 0.9608 | 0.32 | 31.0 | 94.96% | 1.06 | 0 | 0 | 1/6 | 146.3 | 20.8 | 99.8 | 192 |
| `logos` | `STAGE_2B` | 6 | 0 | 0.9991 | 0.9622 | 0.31 | 30.4 | 94.43% | 1.10 | 0 | 0 | 3/6 | 114.2 | 19.2 | 79.9 | 326 |
| `logos` | `STAGE_2C` | 6 | 0 | 0.9991 | 0.9615 | 0.31 | 30.4 | 94.45% | 1.09 | 0 | 0 | 3/6 | 118.7 | 19.2 | 81.8 | 342 |
| `typography` | `LEGACY` | 5 | 0 | 0.9997 | 0.9945 | 0.08 | 6.0 | 98.42% | 0.76 | 0 | 5 | 4/5 | 51.4 | 3.0 | 39.4 | 65 |
| `typography` | `STAGE_2B` | 5 | 0 | 0.9992 | 0.9938 | 0.08 | 9.0 | 98.52% | 0.63 | 0 | 3 | 5/5 | 28.8 | 3.0 | 21.8 | 147 |
| `typography` | `STAGE_2C` | 5 | 0 | 0.9993 | 0.9939 | 0.08 | 13.0 | 98.51% | 0.64 | 0 | 2 | 5/5 | 29.4 | 3.0 | 22.5 | 143 |
| `dtf` | `LEGACY` | 7 | 0 | 1.0000 | 0.9666 | 0.24 | 12.0 | 87.91% | 3.59 | 0 | 1 | 1/7 | 342.3 | 4.3 | 222.7 | 170 |
| `dtf` | `STAGE_2B` | 7 | 0 | 1.0000 | 0.9694 | 0.23 | 11.7 | 88.09% | 3.55 | 0 | 1 | 2/7 | 329.0 | 4.1 | 205.7 | 249 |
| `dtf` | `STAGE_2C` | 7 | 0 | 1.0000 | 0.9721 | 0.21 | 11.7 | 88.23% | 3.50 | 0 | 0 | 2/7 | 283.6 | 4.1 | 185.4 | 261 |
| `illustrations` | `LEGACY` | 6 | 0 | 1.0000 | 0.9362 | 0.41 | 28.8 | 83.19% | 3.65 | 0 | 0 | 1/6 | 816.8 | 11.5 | 467.5 | 257 |
| `illustrations` | `STAGE_2B` | 6 | 0 | 1.0000 | 0.9353 | 0.41 | 31.9 | 83.28% | 3.57 | 0 | 0 | 0/6 | 817.8 | 11.5 | 461.7 | 317 |
| `illustrations` | `STAGE_2C` | 6 | 0 | 1.0000 | 0.9351 | 0.41 | 31.9 | 83.26% | 3.57 | 0 | 0 | 1/6 | 822.8 | 11.5 | 464.7 | 373 |
| `difficult-inputs` | `LEGACY` | 1 | 0 | 1.0000 | 0.5776 | 2.25 | 45.0 | 70.25% | 4.26 | 0 | 0 | 0/1 | 285.0 | 21.0 | 228.3 | 194 |
| `difficult-inputs` | `STAGE_2B` | 1 | 0 | 1.0000 | 0.5765 | 2.23 | 41.4 | 70.16% | 4.26 | 0 | 0 | 0/1 | 245.0 | 20.0 | 204.5 | 199 |
| `difficult-inputs` | `STAGE_2C` | 1 | 0 | 1.0000 | 0.5765 | 2.23 | 41.4 | 70.16% | 4.26 | 0 | 0 | 0/1 | 245.0 | 20.0 | 204.5 | 201 |

### Temuan Utama
1. **Typography (sangat kuat):** `STAGE_2C` mempertahankan BF1 **0.9939** & FgAcc **98.51%** (ΔE **0.64**), memangkas lubang ekstra dari **5 → 2**, mencapai **TopoOK 5/5**, sekaligus memangkas jumlah shape **43%** (`51.4 → 29.4`) dan ukuran SVG **43%** (`39.4 → 22.5 KB`).
2. **Logos (kuat):** Akurasi warna **94.45–94.96%**, ΔE **1.06–1.10**, BF1 **0.9608–0.9622**. `STAGE_2B/2C` meningkatkan **TopoOK 1/6 → 3/6** sambil mengurangi jumlah shape **~19–22%**.
3. **DTF Artwork (cukup kuat):** `STAGE_2C` unggul di seluruh metrik kualitas dibanding `LEGACY` (BF1 `0.9666 → 0.9721`, Chamfer `0.24 → 0.21 px`, FgAcc `87.91% → 88.23%`, ΔE `3.59 → 3.50`, lubang ekstra `1 → 0`, shape `342.3 → 283.6`, SVG `222.7 → 185.4 KB`).
4. **Illustrations (area perbaikan utama):** Akurasi warna masih **~83.2%** (ΔE **3.57**) dan jumlah shape sangat tinggi (**~817–823 shape / ~465 KB** dibanding referensi 18–79 KB).
5. **Difficult Inputs (area perbaikan kritis — 1 sampel):** BF1 masih **0.5765–0.5776**, Chamfer **2.23–2.25 px**, FgAcc **70.16–70.25%**, ΔE **4.26**, `TopoOK 0/1`.
6. **Topologi & Performa:** `TopoOK` masih rendah di `logos` (3/6), `dtf` (2/7), `illustrations` (1/6), dan `difficult-inputs` (0/1). Overhead waktu `STAGE_2B/2C` sekitar **1.3×–2.2×** dibanding `LEGACY`.

---

## 4. Rekomendasi Prioritas Berikutnya (Menuju Phase 2)

1. **Pertahankan `adaptive_preprocess` OFF secara default** sampai peningkatan kualitas pada `difficult-inputs` dan `illustrations` terverifikasi menyeluruh (dan tambahkan 5 SVG `difficult-inputs` bila tersedia).
2. **Prioritas #1 — Reduksi over-segmentation & warna pada `illustrations` dan `dtf`:** kurangi pembengkakan jumlah shape (~817 shape pada ilustrasi) dan perbaiki konsistensi warna (ΔE `3.50–3.65 → <2.0`).
3. **Prioritas #2 — Pemulihan tepi & kontur untuk `difficult-inputs`:** perbaiki deblocking/denoise agar BF1 naik dari **0.578** dan Chamfer turun jauh di bawah **2.25 px**.
4. **Prioritas #3 — Konsistensi topologi komponen (`TopoOK`):** audit penyebab kegagalan `TopoOK` di `logos`, `dtf`, dan `illustrations`.
5. **Prioritas #4 — Optimasi latensi `STAGE_2B/2C`:** kurangi overhead preprocessing agar mendekati kecepatan `LEGACY`.

---

## 5. Detail Hasil Per Sampel (75 Run)

| sample_id | category | mode | profile | BF1 | Chamf | FgAcc% | DE2000 | Miss/ExtH | Topo | Shapes | SVG(KB) | Ms |
|---|---|---|---|---:|---:|---:|---:|---|---|---:|---:|---:|
| `rw_logo_01` | `logos` | `LEGACY` | - | 0.9818 | 0.21 | 96.70% | 0.77 | 0/0 | ERR | 83 | 61.7 | 279 |
| `rw_logo_01` | `logos` | `STAGE_2B` | SOLID_ILLUSTRATION | 0.9780 | 0.25 | 96.55% | 0.79 | 0/0 | OK | 36 | 30.9 | 497 |
| `rw_logo_01` | `logos` | `STAGE_2C` | SOLID_ILLUSTRATION | 0.9736 | 0.27 | 96.86% | 0.75 | 0/0 | OK | 30 | 28.5 | 410 |
| `rw_logo_02` | `logos` | `LEGACY` | - | 0.9599 | 0.38 | 91.51% | 1.50 | 0/0 | OK | 261 | 167.2 | 261 |
| `rw_logo_02` | `logos` | `STAGE_2B` | DETAILED_ILLUSTRATION | 0.9601 | 0.38 | 91.51% | 1.48 | 0/0 | ERR | 206 | 144.5 | 502 |
| `rw_logo_02` | `logos` | `STAGE_2C` | DETAILED_ILLUSTRATION | 0.9608 | 0.38 | 91.53% | 1.47 | 0/0 | ERR | 207 | 145.2 | 488 |
| `rw_logo_03` | `logos` | `LEGACY` | - | 0.9905 | 0.11 | 97.86% | 0.61 | 0/0 | ERR | 84 | 64.1 | 123 |
| `rw_logo_03` | `logos` | `STAGE_2B` | SOLID_ILLUSTRATION | 0.9978 | 0.08 | 97.81% | 0.89 | 0/0 | ERR | 62 | 42.2 | 230 |
| `rw_logo_03` | `logos` | `STAGE_2C` | SOLID_ILLUSTRATION | 0.9977 | 0.08 | 97.76% | 0.87 | 0/0 | ERR | 63 | 44.6 | 326 |
| `rw_logo_04` | `logos` | `LEGACY` | - | 0.9215 | 0.65 | 90.61% | 1.68 | 0/0 | ERR | 219 | 144.0 | 183 |
| `rw_logo_04` | `logos` | `STAGE_2B` | DETAILED_ILLUSTRATION | 0.9334 | 0.57 | 90.54% | 1.65 | 0/0 | ERR | 203 | 138.7 | 259 |
| `rw_logo_04` | `logos` | `STAGE_2C` | DETAILED_ILLUSTRATION | 0.9321 | 0.57 | 90.53% | 1.66 | 0/0 | ERR | 229 | 148.3 | 281 |
| `rw_logo_05` | `logos` | `LEGACY` | - | 0.9536 | 0.29 | 97.16% | 0.68 | 0/0 | ERR | 86 | 63.5 | 193 |
| `rw_logo_05` | `logos` | `STAGE_2B` | SOLID_ILLUSTRATION | 0.9530 | 0.27 | 94.99% | 0.69 | 0/0 | OK | 61 | 41.6 | 296 |
| `rw_logo_05` | `logos` | `STAGE_2C` | SOLID_ILLUSTRATION | 0.9538 | 0.27 | 94.85% | 0.71 | 0/0 | OK | 64 | 41.0 | 344 |
| `rw_logo_06` | `logos` | `LEGACY` | - | 0.9577 | 0.26 | 95.93% | 1.11 | 0/0 | ERR | 145 | 98.6 | 112 |
| `rw_logo_06` | `logos` | `STAGE_2B` | DETAILED_ILLUSTRATION | 0.9508 | 0.32 | 95.18% | 1.11 | 0/0 | OK | 117 | 81.4 | 175 |
| `rw_logo_06` | `logos` | `STAGE_2C` | DETAILED_ILLUSTRATION | 0.9511 | 0.32 | 95.19% | 1.10 | 0/0 | OK | 119 | 82.9 | 201 |
| `rw_typo_07` | `typography` | `LEGACY` | - | 0.9998 | 0.04 | 98.78% | 0.74 | 0/0 | OK | 50 | 40.6 | 58 |
| `rw_typo_07` | `typography` | `STAGE_2B` | CLEAN_LOGO | 0.9998 | 0.04 | 98.78% | 0.74 | 0/0 | OK | 50 | 40.6 | 99 |
| `rw_typo_07` | `typography` | `STAGE_2C` | CLEAN_LOGO | 0.9998 | 0.04 | 98.78% | 0.74 | 0/0 | OK | 50 | 40.6 | 100 |
| `rw_typo_08` | `typography` | `LEGACY` | - | 1.0000 | 0.05 | 98.71% | 0.73 | 0/0 | OK | 5 | 4.4 | 36 |
| `rw_typo_08` | `typography` | `STAGE_2B` | SOLID_ILLUSTRATION | 1.0000 | 0.05 | 98.72% | 0.25 | 0/0 | OK | 5 | 4.3 | 151 |
| `rw_typo_08` | `typography` | `STAGE_2C` | SOLID_ILLUSTRATION | 1.0000 | 0.05 | 98.71% | 0.25 | 0/0 | OK | 5 | 4.7 | 180 |
| `rw_typo_09` | `typography` | `LEGACY` | - | 0.9998 | 0.09 | 98.17% | 0.61 | 0/0 | OK | 70 | 55.7 | 88 |
| `rw_typo_09` | `typography` | `STAGE_2B` | SOLID_ILLUSTRATION | 0.9989 | 0.08 | 98.71% | 0.38 | 0/0 | OK | 15 | 9.8 | 241 |
| `rw_typo_09` | `typography` | `STAGE_2C` | SOLID_ILLUSTRATION | 0.9989 | 0.07 | 98.70% | 0.38 | 0/0 | OK | 16 | 10.2 | 170 |
| `rw_typo_10` | `typography` | `LEGACY` | - | 0.9788 | 0.13 | 97.97% | 1.06 | 0/5 | ERR | 68 | 49.8 | 88 |
| `rw_typo_10` | `typography` | `STAGE_2B` | SOLID_ILLUSTRATION | 0.9763 | 0.15 | 97.94% | 1.10 | 0/3 | OK | 10 | 7.9 | 135 |
| `rw_typo_10` | `typography` | `STAGE_2C` | SOLID_ILLUSTRATION | 0.9768 | 0.15 | 97.89% | 1.17 | 0/2 | OK | 12 | 10.7 | 149 |
| `rw_typo_11` | `typography` | `LEGACY` | - | 0.9939 | 0.10 | 98.46% | 0.66 | 0/0 | OK | 64 | 46.4 | 57 |
| `rw_typo_11` | `typography` | `STAGE_2B` | CLEAN_LOGO | 0.9939 | 0.10 | 98.46% | 0.66 | 0/0 | OK | 64 | 46.4 | 107 |
| `rw_typo_11` | `typography` | `STAGE_2C` | CLEAN_LOGO | 0.9939 | 0.10 | 98.46% | 0.66 | 0/0 | OK | 64 | 46.4 | 116 |
| `rw_dtf_12` | `dtf` | `LEGACY` | - | 0.9890 | 0.15 | 91.99% | 2.47 | 0/1 | ERR | 193 | 136.8 | 131 |
| `rw_dtf_12` | `dtf` | `STAGE_2B` | DETAILED_ILLUSTRATION | 0.9908 | 0.13 | 92.55% | 2.25 | 0/0 | OK | 50 | 54.4 | 165 |
| `rw_dtf_12` | `dtf` | `STAGE_2C` | DETAILED_ILLUSTRATION | 0.9908 | 0.13 | 92.56% | 2.25 | 0/0 | OK | 50 | 54.4 | 167 |
| `rw_dtf_13` | `dtf` | `LEGACY` | - | 0.9352 | 0.32 | 84.05% | 6.16 | 0/0 | ERR | 203 | 202.8 | 162 |
| `rw_dtf_13` | `dtf` | `STAGE_2B` | DETAILED_ILLUSTRATION | 0.9454 | 0.31 | 83.26% | 6.51 | 0/1 | ERR | 598 | 393.2 | 339 |
| `rw_dtf_13` | `dtf` | `STAGE_2C` | DETAILED_ILLUSTRATION | 0.9355 | 0.32 | 83.95% | 6.20 | 0/0 | ERR | 202 | 201.8 | 303 |
| `rw_dtf_14` | `dtf` | `LEGACY` | - | 0.9985 | 0.09 | 94.95% | 1.66 | 0/0 | OK | 20 | 28.7 | 72 |
| `rw_dtf_14` | `dtf` | `STAGE_2B` | SOLID_ILLUSTRATION | 0.9989 | 0.08 | 94.95% | 1.64 | 0/0 | ERR | 49 | 42.1 | 175 |
| `rw_dtf_14` | `dtf` | `STAGE_2C` | SOLID_ILLUSTRATION | 0.9985 | 0.08 | 95.05% | 1.63 | 0/0 | OK | 20 | 28.2 | 287 |
| `rw_dtf_15` | `dtf` | `LEGACY` | - | 0.9779 | 0.22 | 74.25% | 5.36 | 0/0 | ERR | 942 | 498.5 | 383 |
| `rw_dtf_15` | `dtf` | `STAGE_2B` | DETAILED_ILLUSTRATION | 0.9579 | 0.30 | 75.96% | 5.46 | 0/0 | ERR | 730 | 401.3 | 330 |
| `rw_dtf_15` | `dtf` | `STAGE_2C` | DETAILED_ILLUSTRATION | 0.9795 | 0.20 | 76.18% | 5.14 | 0/0 | ERR | 842 | 460.0 | 329 |
| `rw_dtf_16` | `dtf` | `LEGACY` | - | 0.9467 | 0.35 | 84.58% | 4.30 | 0/0 | ERR | 509 | 321.4 | 210 |
| `rw_dtf_16` | `dtf` | `STAGE_2B` | DETAILED_ILLUSTRATION | 0.9517 | 0.33 | 83.93% | 4.34 | 0/0 | ERR | 539 | 314.0 | 342 |
| `rw_dtf_16` | `dtf` | `STAGE_2C` | DETAILED_ILLUSTRATION | 0.9517 | 0.33 | 83.92% | 4.32 | 0/0 | ERR | 530 | 310.0 | 341 |
| `rw_dtf_17` | `dtf` | `LEGACY` | - | 0.9641 | 0.25 | 90.89% | 3.23 | 0/0 | ERR | 266 | 184.0 | 116 |
| `rw_dtf_17` | `dtf` | `STAGE_2B` | DETAILED_ILLUSTRATION | 0.9633 | 0.25 | 90.86% | 3.29 | 0/0 | ERR | 269 | 184.9 | 163 |
| `rw_dtf_17` | `dtf` | `STAGE_2C` | DETAILED_ILLUSTRATION | 0.9640 | 0.25 | 90.87% | 3.28 | 0/0 | ERR | 267 | 183.4 | 182 |
| `rw_dtf_18` | `dtf` | `LEGACY` | - | 0.9548 | 0.26 | 94.65% | 1.96 | 0/0 | ERR | 263 | 186.5 | 118 |
| `rw_dtf_18` | `dtf` | `STAGE_2B` | SOLID_ILLUSTRATION | 0.9777 | 0.18 | 95.14% | 1.34 | 0/0 | OK | 68 | 49.9 | 228 |
| `rw_dtf_18` | `dtf` | `STAGE_2C` | SOLID_ILLUSTRATION | 0.9845 | 0.16 | 95.10% | 1.71 | 0/0 | ERR | 74 | 60.1 | 222 |
| `rw_illus_19` | `illustrations` | `LEGACY` | - | 0.9655 | 0.26 | 87.22% | 3.32 | 0/0 | ERR | 601 | 348.9 | 181 |
| `rw_illus_19` | `illustrations` | `STAGE_2B` | DETAILED_ILLUSTRATION | 0.9657 | 0.27 | 86.75% | 3.39 | 0/0 | ERR | 617 | 351.2 | 251 |
| `rw_illus_19` | `illustrations` | `STAGE_2C` | DETAILED_ILLUSTRATION | 0.9646 | 0.28 | 86.64% | 3.39 | 0/0 | OK | 619 | 355.9 | 276 |
| `rw_illus_20` | `illustrations` | `LEGACY` | - | 0.9275 | 0.46 | 86.86% | 2.99 | 0/0 | ERR | 1151 | 648.0 | 399 |
| `rw_illus_20` | `illustrations` | `STAGE_2B` | DETAILED_ILLUSTRATION | 0.9286 | 0.46 | 86.83% | 2.97 | 0/0 | ERR | 1140 | 645.1 | 523 |
| `rw_illus_20` | `illustrations` | `STAGE_2C` | DETAILED_ILLUSTRATION | 0.9278 | 0.46 | 86.86% | 2.96 | 0/0 | ERR | 1148 | 647.3 | 744 |
| `rw_illus_21` | `illustrations` | `LEGACY` | - | 0.9437 | 0.40 | 80.46% | 4.30 | 0/0 | ERR | 830 | 487.1 | 269 |
| `rw_illus_21` | `illustrations` | `STAGE_2B` | DETAILED_ILLUSTRATION | 0.9519 | 0.34 | 80.80% | 4.02 | 0/0 | ERR | 846 | 480.6 | 318 |
| `rw_illus_21` | `illustrations` | `STAGE_2C` | DETAILED_ILLUSTRATION | 0.9519 | 0.34 | 80.80% | 4.04 | 0/0 | ERR | 849 | 482.4 | 375 |
| `rw_illus_22` | `illustrations` | `LEGACY` | - | 0.9751 | 0.22 | 77.37% | 4.51 | 0/0 | ERR | 991 | 556.0 | 281 |
| `rw_illus_22` | `illustrations` | `STAGE_2B` | DETAILED_ILLUSTRATION | 0.9749 | 0.22 | 77.80% | 4.49 | 0/0 | ERR | 995 | 552.0 | 357 |
| `rw_illus_22` | `illustrations` | `STAGE_2C` | DETAILED_ILLUSTRATION | 0.9752 | 0.22 | 77.74% | 4.50 | 0/0 | ERR | 999 | 554.1 | 352 |
| `rw_illus_23` | `illustrations` | `LEGACY` | - | 0.9303 | 0.43 | 90.07% | 2.59 | 0/0 | ERR | 615 | 359.5 | 213 |
| `rw_illus_23` | `illustrations` | `STAGE_2B` | DETAILED_ILLUSTRATION | 0.9334 | 0.40 | 90.16% | 2.51 | 0/0 | ERR | 648 | 370.3 | 224 |
| `rw_illus_23` | `illustrations` | `STAGE_2C` | DETAILED_ILLUSTRATION | 0.9345 | 0.40 | 90.20% | 2.48 | 0/0 | ERR | 654 | 373.5 | 244 |
| `rw_illus_24` | `illustrations` | `LEGACY` | - | 0.8749 | 0.67 | 77.14% | 4.22 | 0/0 | OK | 713 | 405.5 | 199 |
| `rw_illus_24` | `illustrations` | `STAGE_2B` | DETAILED_ILLUSTRATION | 0.8572 | 0.74 | 77.32% | 4.02 | 0/0 | ERR | 661 | 371.0 | 229 |
| `rw_illus_24` | `illustrations` | `STAGE_2C` | DETAILED_ILLUSTRATION | 0.8567 | 0.74 | 77.30% | 4.03 | 0/0 | ERR | 668 | 375.2 | 249 |
| `rw_diff_25` | `difficult-inputs` | `LEGACY` | - | 0.5776 | 2.25 | 70.25% | 4.26 | 0/0 | ERR | 285 | 228.3 | 194 |
| `rw_diff_25` | `difficult-inputs` | `STAGE_2B` | DETAILED_ILLUSTRATION | 0.5765 | 2.23 | 70.16% | 4.26 | 0/0 | ERR | 245 | 204.5 | 199 |
| `rw_diff_25` | `difficult-inputs` | `STAGE_2C` | DETAILED_ILLUSTRATION | 0.5765 | 2.23 | 70.16% | 4.26 | 0/0 | ERR | 245 | 204.5 | 201 |
