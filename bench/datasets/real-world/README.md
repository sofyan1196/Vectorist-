# Real-World Validation Dataset — Naysoft Tracing Vectori

Direktori ini menampung dataset validasi dunia nyata untuk **Phase 1.1** menggunakan pasangan:
1. File raster input (`logos/`, `typography/`, `dtf/`, `illustrations/`, `difficult-inputs/`).
2. File ground-truth SVG referensi independen (`references/` atau subfolder kategori yang sama).
3. Metadata terstruktur dalam `manifest.json`.

## Struktur Direktori

```text
bench/datasets/real-world/
  README.md
  manifest.json
  logos/
  typography/
  dtf/
  illustrations/
  difficult-inputs/
  references/
```

## Status Saat Ini

**0 pasangan valid tersedia.** Manifest sengaja dibiarkan kosong sesuai kebijakan kejujuran ilmiah: **tidak ada data sintetis atau hasil tracing otomatis yang dipalsukan sebagai ground truth dunia nyata**.

## Cara Menjalankan Validasi & Benchmark

```bash
# Validasi manifest & ground-truth SVG saja (tanpa menjalankan tracing)
npx tsx bench/realworld.ts --validate-only

# Menjalankan evaluasi penuh Legacy vs Stage 2B vs Stage 2C pada seluruh sample VALID
npx tsx bench/realworld.ts

# Menggunakan manifest kustom
npx tsx bench/realworld.ts --manifest=path/to/manifest.json
```

Lihat panduan lengkap pengumpulan data, syarat SVG, dan privasi di `docs/accuracy/REAL_WORLD_DATASET_GUIDE.md`.
