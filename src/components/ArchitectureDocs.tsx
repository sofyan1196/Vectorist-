import React from 'react';

export const ArchitectureDocs: React.FC = () => {
  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-14 space-y-16">
      {/* Intro & Overview */}
      <section id="arsitektur" className="scroll-mt-20">
        <div className="max-w-[72ch] mb-10">
          <p className="text-xs font-semibold tracking-wide text-primary-text mb-2">
            Arsitektur &amp; Deskripsi Teknis Engine
          </p>
          <h2 className="text-2xl sm:text-3xl font-bold text-ink tracking-tight text-balance">
            Geometri Komputasi Planar Web Worker &amp; Analisis Struktur AI Vision
          </h2>
          <p className="mt-3 text-base text-ink-muted leading-relaxed">
            Berbeda dari auto-trace konvensional yang menelusuri tiap blok warna
            secara terpisah, arsitektur ini menggabungkan Web Worker
            berbasis stage-cache di browser dengan algoritme Geometri Komputasi
            planar (sub-piksel 32-bit, kurva Bézier &amp; busur lingkaran) serta
            analisis visi multimodal AI opsional untuk menyarankan konfigurasi
            vektor yang siap produksi cetak maupun CAD/CNC.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {/* Pillar 1 */}
          <article className="bg-surface-2 border border-hairline rounded-xl p-6 flex flex-col justify-between gap-5">
            <div>
              <div className="text-xs font-mono text-ink-subtle mb-2">
                01. Sub-Piksel &amp; 32-Bit ARGB
              </div>
              <h3 className="text-lg font-semibold text-ink mb-2">
                Pembacaan Warna 32-bit, Alpha, &amp; Presisi Sub-Piksel
              </h3>
              <p className="text-sm text-ink-muted leading-relaxed">
                Saluran transparansi/alfa penuh maupun parsial (anti-aliasing)
                diproses sejak awal. Batas kurva ditempatkan pada level
                sub-piksel berdasarkan bobot nilai piksel anti-aliasing, sehingga
                detail tipis di bawah 1 piksel tetap terbaca akurat tanpa gerigi
                tangga piksel.
              </p>
            </div>
            <div className="bg-surface-1 border border-hairline rounded-lg p-3">
              <svg
                viewBox="0 0 280 100"
                className="w-full h-24"
                aria-label="Diagram perbandingan batas piksel bergerigi vs batas kurva sub-piksel"
              >
                <rect x="8" y="10" width="16" height="16" fill="#d9d1c9" />
                <rect x="24" y="26" width="16" height="16" fill="#b9afa5" />
                <rect x="40" y="42" width="16" height="16" fill="#7d746c" />
                <rect x="56" y="58" width="16" height="16" fill="#2d2c2b" />
                <polyline
                  points="8,10 24,10 24,26 40,26 40,42 56,42 56,58 72,58"
                  fill="none"
                  stroke="#c02626"
                  strokeWidth="1.8"
                />
                <text x="8" y="92" fontSize="12" fill="#44423f" fontWeight="600">
                  Tangga Piksel
                </text>

                <line
                  x1="108"
                  y1="44"
                  x2="140"
                  y2="44"
                  stroke="#63605d"
                  strokeWidth="1.6"
                />
                <polygon points="140,44 134,40 134,48" fill="#63605d" />

                <rect x="158" y="10" width="16" height="16" fill="#d9d1c9" />
                <rect x="174" y="26" width="16" height="16" fill="#b9afa5" />
                <rect x="190" y="42" width="16" height="16" fill="#7d746c" />
                <rect x="206" y="58" width="16" height="16" fill="#2d2c2b" />
                <line
                  x1="158"
                  y1="12"
                  x2="224"
                  y2="72"
                  stroke="#0061ef"
                  strokeWidth="2.6"
                />
                <text x="150" y="92" fontSize="12" fill="#0052cc" fontWeight="600">
                  Batas Sub-Piksel
                </text>
              </svg>
            </div>
          </article>

          {/* Pillar 2 */}
          <article className="bg-surface-2 border border-hairline rounded-xl p-6 flex flex-col justify-between gap-5">
            <div>
              <div className="text-xs font-mono text-ink-subtle mb-2">
                02. Segmentasi &amp; Pembersihan
              </div>
              <h3 className="text-lg font-semibold text-ink mb-2">
                Segmentasi Warna &amp; Pembersihan Noise
              </h3>
              <ul className="text-sm text-ink-muted space-y-2 leading-relaxed">
                <li>
                  <span className="font-mono text-xs text-ink">
                    processing.max_colors
                  </span>
                  : Deteksi otomatis (<span className="font-mono">0</span>) atau
                  batasi hingga maksimal 256 warna.
                </li>
                <li>
                  <span className="font-mono text-xs text-ink">
                    processing.palette
                  </span>
                  : Kunci, gabungkan, petakan ulang warna, atau hapus latar ke{' '}
                  <span className="font-mono">#00000000</span> sesuai toleransi
                  jarak ARGB.
                </li>
                <li>
                  <span className="font-mono text-xs text-ink">
                    processing.shapes.min_area_px
                  </span>
                  : Membuang bintik kecil di bawah luas piksel minimum (default{' '}
                  <span className="font-mono">0.125 px</span>).
                </li>
              </ul>
            </div>
            <div className="bg-surface-1 border border-hairline rounded-lg p-3 flex items-center justify-between text-xs font-mono text-ink-muted">
              <span>#E2E8F0FF → #00000000</span>
              <span>min_area: 0.125 px</span>
            </div>
          </article>

          {/* Pillar 3 */}
          <article className="bg-surface-2 border border-hairline rounded-xl p-6 flex flex-col justify-between gap-5">
            <div>
              <div className="text-xs font-mono text-ink-subtle mb-2">
                03. Topologi Planar
              </div>
              <h3 className="text-lg font-semibold text-ink mb-2">
                Representasi Vector Graph (Grafik Vektor Planar)
              </h3>
              <p className="text-sm text-ink-muted leading-relaxed">
                Bentuk-bentuk bertetangga berbagi batas setengah-tepi (half-edge)
                yang persis sama—tanpa tumpang-tindih sembarangan dan tanpa
                celah. Dari grafik ini dilakukan analisis sudut (tajam vs
                membulat), pemodelan simetri cermin/rotasi, dan penyederhanaan
                adaptif pada tepi kabur.
              </p>
            </div>
            <div className="bg-surface-1 border border-hairline rounded-lg p-3">
              <svg
                viewBox="0 0 280 96"
                className="w-full h-24"
                aria-label="Diagram grafik vektor planar dengan batas bersama antara dua wilayah"
              >
                <path
                  d="M16 14 L136 14 C148 36, 126 58, 138 80 L16 80 Z"
                  fill="#e6f0ff"
                  stroke="#0061ef"
                  strokeWidth="1.6"
                />
                <path
                  d="M136 14 L264 14 L264 80 L138 80 C126 58, 148 36, 136 14 Z"
                  fill="#fdebe0"
                  stroke="#f47d31"
                  strokeWidth="1.6"
                />
                <path
                  d="M136 14 C148 36, 126 58, 138 80"
                  fill="none"
                  stroke="#2d2c2b"
                  strokeWidth="2.4"
                />
                <rect x="133" y="11" width="6" height="6" fill="#0061ef" stroke="#ffffff" strokeWidth="1" />
                <rect x="135" y="77" width="6" height="6" fill="#f47d31" stroke="#ffffff" strokeWidth="1" />
                <text x="46" y="51" fontSize="12" fill="#0052cc" fontWeight="700">
                  Wilayah A
                </text>
                <text x="172" y="51" fontSize="12" fill="#b44b12" fontWeight="700">
                  Wilayah B
                </text>
              </svg>
            </div>
          </article>
        </div>
      </section>

      {/* Pillar 4: Parameterized Shapes & 5 Curve Primitives */}
      <section id="primitif" className="scroll-mt-20 border-t border-hairline pt-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-5 space-y-4 max-w-[72ch]">
            <div className="text-xs font-mono text-ink-subtle">
              04. Geometri Terparameterisasi &amp; Primitif Kurva
            </div>
            <h2 className="text-2xl font-bold text-ink tracking-tight text-balance">
              Deteksi Bentuk Terparameterisasi &amp; 5 Jenis Primitif Kurva
            </h2>
            <p className="text-sm text-ink-muted leading-relaxed">
              Engine mengenali bentuk geometris utuh beserta sudut rotasi dan
              radius sudutnya: lingkaran, elips, persegi panjang bersudut bulat,
              segitiga sama kaki, bintang, dan bentuk D. Opsi{' '}
              <span className="font-mono text-xs text-ink">
                output.parameterized_shapes.flatten=true
              </span>{' '}
              dapat meratakannya menjadi kurva standar kapan saja.
            </p>
            <p className="text-sm text-ink-muted leading-relaxed">
              Selain garis lurus dan Bézier kubik, engine mendukung Bézier
              kuadrat, busur lingkaran, dan busur elips—serta pembatasan jenis
              kurva untuk Adobe Illustrator atau CAD/CNC lewat{' '}
              <span className="font-mono text-xs text-ink">
                output.dxf.compatibility_level
              </span>
              . Mode{' '}
              <span className="font-mono text-xs text-ink">
                output.draw_style=stroke_edges
              </span>{' '}
              menggores setiap batas antarbentuk tepat satu kali untuk
              pemotongan laser/cutting, sedangkan{' '}
              <span className="font-mono text-xs text-ink">
                output.draw_style=centerline
              </span>{' '}
              mengekstrak garis tengah tunggal (penipisan Zhang-Suen) untuk
              tanda tangan, sketsa tinta, dan plotter pena.
            </p>
          </div>

          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-surface-2 border border-hairline rounded-xl p-5">
              <h3 className="text-sm font-semibold text-ink mb-3">
                6 Bentuk Terparameterisasi
              </h3>
              <div className="grid grid-cols-3 gap-3 text-center text-xs text-ink-muted">
                <div className="p-2.5 bg-surface-1 rounded-lg border border-hairline flex flex-col items-center gap-1.5">
                  <svg viewBox="0 0 36 36" className="w-8 h-8">
                    <circle cx="18" cy="18" r="12" fill="#2563EB" />
                  </svg>
                  <span>Lingkaran</span>
                </div>
                <div className="p-2.5 bg-surface-1 rounded-lg border border-hairline flex flex-col items-center gap-1.5">
                  <svg viewBox="0 0 36 36" className="w-8 h-8">
                    <ellipse cx="18" cy="18" rx="14" ry="9" fill="#0D9488" />
                  </svg>
                  <span>Elips</span>
                </div>
                <div className="p-2.5 bg-surface-1 rounded-lg border border-hairline flex flex-col items-center gap-1.5">
                  <svg viewBox="0 0 36 36" className="w-8 h-8">
                    <rect x="5" y="7" width="26" height="22" rx="6" fill="#94A3B8" />
                  </svg>
                  <span>Persegi Bulat</span>
                </div>
                <div className="p-2.5 bg-surface-1 rounded-lg border border-hairline flex flex-col items-center gap-1.5">
                  <svg viewBox="0 0 36 36" className="w-8 h-8">
                    <polygon points="18,5 31,30 5,30" fill="#D97706" />
                  </svg>
                  <span>Segitiga</span>
                </div>
                <div className="p-2.5 bg-surface-1 rounded-lg border border-hairline flex flex-col items-center gap-1.5">
                  <svg viewBox="0 0 36 36" className="w-8 h-8">
                    <polygon
                      points="18,4 22,13 32,14 24,21 26,31 18,26 10,31 12,21 4,14 14,13"
                      fill="#F59E0B"
                    />
                  </svg>
                  <span>Bintang</span>
                </div>
                <div className="p-2.5 bg-surface-1 rounded-lg border border-hairline flex flex-col items-center gap-1.5">
                  <svg viewBox="0 0 36 36" className="w-8 h-8">
                    <path d="M8 6 H18 A12 12 0 0 1 18 30 H8 Z" fill="#64748B" />
                  </svg>
                  <span>Bentuk D</span>
                </div>
              </div>
            </div>

            <div className="bg-surface-2 border border-hairline rounded-xl p-5">
              <h3 className="text-sm font-semibold text-ink mb-3">
                5 Jenis Primitif Kurva
              </h3>
              <ul className="space-y-2.5 text-xs text-ink-muted">
                <li className="flex items-center justify-between border-b border-hairline pb-1.5">
                  <span>1. Garis Lurus (Line)</span>
                  <span className="font-mono text-ink-subtle">L x y</span>
                </li>
                <li className="flex items-center justify-between border-b border-hairline pb-1.5">
                  <span>2. Bézier Kubik (Cubic)</span>
                  <span className="font-mono text-ink-subtle">C x1 y1 x2 y2 x y</span>
                </li>
                <li className="flex items-center justify-between border-b border-hairline pb-1.5">
                  <span>3. Bézier Kuadrat (Quadratic)</span>
                  <span className="font-mono text-ink-subtle">Q x1 y1 x y</span>
                </li>
                <li className="flex items-center justify-between border-b border-hairline pb-1.5">
                  <span>4. Busur Lingkaran (Circular Arc)</span>
                  <span className="font-mono text-ink-subtle">A r r ...</span>
                </li>
                <li className="flex items-center justify-between">
                  <span>5. Busur Elips (Elliptical Arc)</span>
                  <span className="font-mono text-ink-subtle">A rx ry rot ...</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* Pillar 5: Cutouts vs Stacked & Gap Filler + Parameter Reference */}
      <section id="spesifikasi" className="scroll-mt-20 border-t border-hairline pt-12">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div className="bg-surface-2 border border-hairline rounded-xl p-6 space-y-4">
            <div className="text-xs font-mono text-ink-subtle">
              05. Penyusunan Bentuk &amp; Gap Filler
            </div>
            <h3 className="text-xl font-bold text-ink">
              Cutouts vs Stacked &amp; Pencegahan Celah Render
            </h3>
            <p className="text-sm text-ink-muted leading-relaxed max-w-[72ch]">
              Setiap bentuk terdiri dari 1 loop positif (area isi) dan opsional
              loop negatif (lubang). Pilihan{' '}
              <span className="font-mono text-xs text-ink">
                output.shape_stacking
              </span>{' '}
              menentukan apakah bentuk depan memotong bentuk di bawahnya (
              <span className="font-mono">cutouts</span>, satu lapisan rata
              tanpa bagian tersembunyi) atau ditumpuk berlapis di atas bentuk
              yang lebih besar (<span className="font-mono">stacked</span>,
              ukuran file lebih kecil).
            </p>
            <p className="text-sm text-ink-muted leading-relaxed max-w-[72ch]">
              Saat{' '}
              <span className="font-mono text-xs text-ink">
                output.gap_filler
              </span>{' '}
              aktif (default{' '}
              <span className="font-mono text-xs">stroke_width: 2.0</span>),
              engine menambahkan goresan tipis berwarna rata-rata dari dua
              bentuk bersebelahan tepat di belakang batasnya untuk mencegah bug
              render &ldquo;garis putih tipis&rdquo; di browser maupun penampil
              PDF/SVG. Warna campuran garis tersebut ikut tampil di output
              selama fitur ini diaktifkan.
            </p>
          </div>

          <div className="bg-surface-2 border border-hairline rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-hairline bg-surface-1">
              <h3 className="text-sm font-semibold text-ink">
                Tabel Referensi Parameter Engine
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-surface-1 text-ink-muted border-b border-hairline">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Kunci Parameter</th>
                    <th className="py-2.5 px-4 font-medium">Default</th>
                    <th className="py-2.5 px-4 font-medium">Fungsi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline text-ink-muted">
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-xs text-ink">
                      processing.color_mode
                    </td>
                    <td className="py-2.5 px-4 font-mono">full_color</td>
                    <td className="py-2.5 px-4">
                      Mode penuh, terbatas, grayscale, monokrom Otsu, atau pure outline
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-xs text-ink">
                      processing.max_colors
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">0</td>
                    <td className="py-2.5 px-4">
                      Otomatis (0) atau batas maksimal 256 warna
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-xs text-ink">
                      processing.palette_tolerance
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">24</td>
                    <td className="py-2.5 px-4">
                      Toleransi jarak warna perseptual ARGB (2–96)
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-xs text-ink">
                      processing.auto_remove_background
                    </td>
                    <td className="py-2.5 px-4 font-mono">false</td>
                    <td className="py-2.5 px-4">
                      Deteksi latar tepi/sudut otomatis dan petakan ke #00000000
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-xs text-ink">
                      processing.shapes.min_area_px
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">0.125</td>
                    <td className="py-2.5 px-4">
                      Membuang bintik noise di bawah luas piksel minimum
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-xs text-ink">
                      processing.restoration_mode
                    </td>
                    <td className="py-2.5 px-4 font-mono">off</td>
                    <td className="py-2.5 px-4">
                      Denoise bilateral &amp; super-sampling 2× untuk gambar pecah (light/strong)
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-xs text-ink">
                      corner_threshold_deg
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">42°</td>
                    <td className="py-2.5 px-4">
                      Ambang sudut belok untuk membedakan sudut tajam vs simpul halus
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-xs text-ink">
                      curve_error_tolerance
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">0.45</td>
                    <td className="py-2.5 px-4">
                      Batas deviasi error penyederhanaan &amp; fitting kurva (px)
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-xs text-ink">
                      output.path_optimization
                    </td>
                    <td className="py-2.5 px-4 font-mono">balanced</td>
                    <td className="py-2.5 px-4">
                      Tingkat optimasi node, penggabungan garis segaris, &amp; presisi SVG
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-xs text-ink">
                      output.shape_stacking
                    </td>
                    <td className="py-2.5 px-4 font-mono">cutouts</td>
                    <td className="py-2.5 px-4">
                      Lapisan rata berlubang (cutouts) vs bertumpuk (stacked)
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-xs text-ink">
                      output.gap_filler
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">
                      true (1.25)
                    </td>
                    <td className="py-2.5 px-4">
                      Goresan rata-rata warna di belakang batas antarsel
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
