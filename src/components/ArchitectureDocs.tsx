import React from 'react';

export const ArchitectureDocs: React.FC = () => {
  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-14 space-y-16">
      {/* Intro & Overview */}
      <section id="arsitektur" className="scroll-mt-20">
        <div className="max-w-3xl mb-10">
          <p className="text-xs font-semibold tracking-wide text-blue-600 mb-2">
            Arsitektur &amp; Deskripsi Teknis Engine
          </p>
          <h2 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance">
            Geometri Komputasi Planar Web Worker &amp; Analisis Struktur AI Vision
          </h2>
          <p className="mt-3 text-base text-slate-600 leading-relaxed">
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
          <article className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5">
            <div>
              <div className="text-xs font-mono text-slate-500 mb-2">
                01. Sub-Piksel &amp; 32-Bit ARGB
              </div>
              <h3 className="text-lg font-semibold text-slate-900 mb-2">
                Pembacaan Warna 32-bit, Alpha, &amp; Presisi Sub-Piksel
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Saluran transparansi/alfa penuh maupun parsial (anti-aliasing)
                diproses sejak awal. Batas kurva ditempatkan pada level
                sub-piksel berdasarkan bobot nilai piksel anti-aliasing, sehingga
                detail tipis di bawah 1 piksel tetap terbaca akurat tanpa gerigi
                tangga piksel.
              </p>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <svg
                viewBox="0 0 240 84"
                className="w-full h-20"
                aria-label="Diagram perbandingan batas piksel bergerigi vs batas kurva sub-piksel"
              >
                <rect x="8" y="12" width="16" height="16" fill="#CBD5E1" />
                <rect x="24" y="28" width="16" height="16" fill="#94A3B8" />
                <rect x="40" y="44" width="16" height="16" fill="#64748B" />
                <rect x="56" y="60" width="16" height="16" fill="#334155" />
                <polyline
                  points="8,12 24,12 24,28 40,28 40,44 56,44 56,60 72,60"
                  fill="none"
                  stroke="#EF4444"
                  strokeWidth="1.5"
                />
                <text x="10" y="78" fontSize="8" fill="#475569">
                  Tangga Piksel
                </text>

                <line
                  x1="104"
                  y1="42"
                  x2="132"
                  y2="42"
                  stroke="#94A3B8"
                  strokeWidth="1.2"
                  markerEnd="url(#arrow)"
                />
                <rect x="148" y="12" width="16" height="16" fill="#DBEAFE" />
                <rect x="164" y="28" width="16" height="16" fill="#93C5FD" />
                <rect x="180" y="44" width="16" height="16" fill="#3B82F6" />
                <rect x="196" y="60" width="16" height="16" fill="#1D4ED8" />
                <line
                  x1="148"
                  y1="14"
                  x2="214"
                  y2="74"
                  stroke="#2563EB"
                  strokeWidth="2.2"
                />
                <text x="148" y="78" fontSize="8" fill="#1E40AF">
                  Batas Sub-Piksel Halus
                </text>
              </svg>
            </div>
          </article>

          {/* Pillar 2 */}
          <article className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5">
            <div>
              <div className="text-xs font-mono text-slate-500 mb-2">
                02. Segmentasi &amp; Pembersihan
              </div>
              <h3 className="text-lg font-semibold text-slate-900 mb-2">
                Segmentasi Warna &amp; Pembersihan Noise
              </h3>
              <ul className="text-sm text-slate-600 space-y-2 leading-relaxed">
                <li>
                  <span className="font-mono text-xs text-slate-900">
                    processing.max_colors
                  </span>
                  : Deteksi otomatis (<span className="font-mono">0</span>) atau
                  batasi hingga maksimal 256 warna.
                </li>
                <li>
                  <span className="font-mono text-xs text-slate-900">
                    processing.palette
                  </span>
                  : Kunci, gabungkan, petakan ulang warna, atau hapus latar ke{' '}
                  <span className="font-mono">#00000000</span> sesuai toleransi
                  jarak ARGB.
                </li>
                <li>
                  <span className="font-mono text-xs text-slate-900">
                    processing.shapes.min_area_px
                  </span>
                  : Membuang bintik kecil di bawah luas piksel minimum (default{' '}
                  <span className="font-mono">0.125 px</span>).
                </li>
              </ul>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3 flex items-center justify-between text-xs font-mono text-slate-700">
              <span>#E2E8F0FF → #00000000</span>
              <span>min_area: 0.125 px</span>
            </div>
          </article>

          {/* Pillar 3 */}
          <article className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5">
            <div>
              <div className="text-xs font-mono text-slate-500 mb-2">
                03. Topologi Planar
              </div>
              <h3 className="text-lg font-semibold text-slate-900 mb-2">
                Representasi Vector Graph (Grafik Vektor Planar)
              </h3>
              <p className="text-sm text-slate-600 leading-relaxed">
                Bentuk-bentuk bertetangga berbagi batas setengah-tepi (half-edge)
                yang persis sama—tanpa tumpang-tindih sembarangan dan tanpa
                celah. Dari grafik ini dilakukan analisis sudut (tajam vs
                membulat), pemodelan simetri cermin/rotasi, dan penyederhanaan
                adaptif pada tepi kabur.
              </p>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <svg
                viewBox="0 0 240 84"
                className="w-full h-20"
                aria-label="Diagram grafik vektor planar dengan batas bersama antara dua wilayah"
              >
                <path
                  d="M20 14 L118 14 C128 34, 108 54, 120 72 L20 72 Z"
                  fill="#DBEAFE"
                  stroke="#2563EB"
                  strokeWidth="1.5"
                />
                <path
                  d="M118 14 L220 14 L220 72 L120 72 C108 54, 128 34, 118 14 Z"
                  fill="#FEF3C7"
                  stroke="#D97706"
                  strokeWidth="1.5"
                />
                <path
                  d="M118 14 C128 34, 108 54, 120 72"
                  fill="none"
                  stroke="#0F172A"
                  strokeWidth="2.4"
                />
                <rect x="115" y="11" width="6" height="6" fill="#F59E0B" stroke="#0F172A" strokeWidth="1" />
                <rect x="117" y="69" width="6" height="6" fill="#F59E0B" stroke="#0F172A" strokeWidth="1" />
                <text x="52" y="46" fontSize="9" fill="#1E40AF" fontWeight="600">
                  Wilayah A
                </text>
                <text x="150" y="46" fontSize="9" fill="#92400E" fontWeight="600">
                  Wilayah B
                </text>
              </svg>
            </div>
          </article>
        </div>
      </section>

      {/* Pillar 4: Parameterized Shapes & 5 Curve Primitives */}
      <section id="primitif" className="scroll-mt-20 border-t border-slate-200 pt-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-5 space-y-4">
            <div className="text-xs font-mono text-slate-500">
              04. Geometri Terparameterisasi &amp; Primitif Kurva
            </div>
            <h2 className="text-2xl font-bold text-slate-900 tracking-tight text-balance">
              Deteksi Bentuk Terparameterisasi &amp; 5 Jenis Primitif Kurva
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed">
              Engine mengenali bentuk geometris utuh beserta sudut rotasi dan
              radius sudutnya: lingkaran, elips, persegi panjang bersudut bulat,
              segitiga sama kaki, bintang, dan bentuk D. Opsi{' '}
              <span className="font-mono text-xs text-slate-900">
                output.parameterized_shapes.flatten=true
              </span>{' '}
              dapat meratakannya menjadi kurva standar kapan saja.
            </p>
            <p className="text-sm text-slate-600 leading-relaxed">
              Selain garis lurus dan Bézier kubik, engine mendukung Bézier
              kuadrat, busur lingkaran, dan busur elips—serta pembatasan jenis
              kurva untuk Adobe Illustrator atau CAD/CNC lewat{' '}
              <span className="font-mono text-xs text-slate-900">
                output.dxf.compatibility_level
              </span>
              . Mode{' '}
              <span className="font-mono text-xs text-slate-900">
                output.draw_style=stroke_edges
              </span>{' '}
              menggores setiap batas antarbentuk tepat satu kali untuk
              pemotongan laser/cutting, sedangkan{' '}
              <span className="font-mono text-xs text-slate-900">
                output.draw_style=centerline
              </span>{' '}
              mengekstrak garis tengah tunggal (penipisan Zhang-Suen) untuk
              tanda tangan, sketsa tinta, dan plotter pena.
            </p>
          </div>

          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">
                6 Bentuk Terparameterisasi
              </h3>
              <div className="grid grid-cols-3 gap-3 text-center text-[11px] text-slate-700">
                <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 flex flex-col items-center gap-1.5">
                  <svg viewBox="0 0 36 36" className="w-8 h-8">
                    <circle cx="18" cy="18" r="12" fill="#2563EB" />
                  </svg>
                  <span>Lingkaran</span>
                </div>
                <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 flex flex-col items-center gap-1.5">
                  <svg viewBox="0 0 36 36" className="w-8 h-8">
                    <ellipse cx="18" cy="18" rx="14" ry="9" fill="#0D9488" />
                  </svg>
                  <span>Elips</span>
                </div>
                <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 flex flex-col items-center gap-1.5">
                  <svg viewBox="0 0 36 36" className="w-8 h-8">
                    <rect x="5" y="7" width="26" height="22" rx="6" fill="#0F172A" />
                  </svg>
                  <span>Persegi Bulat</span>
                </div>
                <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 flex flex-col items-center gap-1.5">
                  <svg viewBox="0 0 36 36" className="w-8 h-8">
                    <polygon points="18,5 31,30 5,30" fill="#D97706" />
                  </svg>
                  <span>Segitiga</span>
                </div>
                <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 flex flex-col items-center gap-1.5">
                  <svg viewBox="0 0 36 36" className="w-8 h-8">
                    <polygon
                      points="18,4 22,13 32,14 24,21 26,31 18,26 10,31 12,21 4,14 14,13"
                      fill="#F59E0B"
                    />
                  </svg>
                  <span>Bintang</span>
                </div>
                <div className="p-2.5 bg-slate-50 rounded-lg border border-slate-200 flex flex-col items-center gap-1.5">
                  <svg viewBox="0 0 36 36" className="w-8 h-8">
                    <path d="M8 6 H18 A12 12 0 0 1 18 30 H8 Z" fill="#475569" />
                  </svg>
                  <span>Bentuk D</span>
                </div>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">
                5 Jenis Primitif Kurva
              </h3>
              <ul className="space-y-2.5 text-xs text-slate-700">
                <li className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                  <span>1. Garis Lurus (Line)</span>
                  <span className="font-mono text-slate-500">L x y</span>
                </li>
                <li className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                  <span>2. Bézier Kubik (Cubic)</span>
                  <span className="font-mono text-slate-500">C x1 y1 x2 y2 x y</span>
                </li>
                <li className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                  <span>3. Bézier Kuadrat (Quadratic)</span>
                  <span className="font-mono text-slate-500">Q x1 y1 x y</span>
                </li>
                <li className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                  <span>4. Busur Lingkaran (Circular Arc)</span>
                  <span className="font-mono text-slate-500">A r r ...</span>
                </li>
                <li className="flex items-center justify-between">
                  <span>5. Busur Elips (Elliptical Arc)</span>
                  <span className="font-mono text-slate-500">A rx ry rot ...</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>

      {/* Pillar 5: Cutouts vs Stacked & Gap Filler + Parameter Reference */}
      <section id="spesifikasi" className="scroll-mt-20 border-t border-slate-200 pt-12">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="text-xs font-mono text-slate-500">
              05. Penyusunan Bentuk &amp; Gap Filler
            </div>
            <h3 className="text-xl font-bold text-slate-900">
              Cutouts vs Stacked &amp; Pencegahan Celah Render
            </h3>
            <p className="text-sm text-slate-600 leading-relaxed">
              Setiap bentuk terdiri dari 1 loop positif (area isi) dan opsional
              loop negatif (lubang). Pilihan{' '}
              <span className="font-mono text-xs text-slate-900">
                output.shape_stacking
              </span>{' '}
              menentukan apakah bentuk depan memotong bentuk di bawahnya (
              <span className="font-mono">cutouts</span>, satu lapisan rata
              tanpa bagian tersembunyi) atau ditumpuk berlapis di atas bentuk
              yang lebih besar (<span className="font-mono">stacked</span>,
              ukuran file lebih kecil).
            </p>
            <p className="text-sm text-slate-600 leading-relaxed">
              Saat{' '}
              <span className="font-mono text-xs text-slate-900">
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

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50">
              <h3 className="text-sm font-semibold text-slate-900">
                Tabel Referensi Parameter Engine
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50/70 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Kunci Parameter</th>
                    <th className="py-2.5 px-4 font-medium">Default</th>
                    <th className="py-2.5 px-4 font-medium">Fungsi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-slate-700">
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-[11px]">
                      processing.color_mode
                    </td>
                    <td className="py-2.5 px-4 font-mono">full_color</td>
                    <td className="py-2.5 px-4">
                      Mode penuh, terbatas, grayscale, monokrom Otsu, atau pure outline
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-[11px]">
                      processing.max_colors
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">0</td>
                    <td className="py-2.5 px-4">
                      Otomatis (0) atau batas maksimal 256 warna
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-[11px]">
                      processing.palette_tolerance
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">24</td>
                    <td className="py-2.5 px-4">
                      Toleransi jarak warna perseptual ARGB (2–96)
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-[11px]">
                      processing.auto_remove_background
                    </td>
                    <td className="py-2.5 px-4 font-mono">false</td>
                    <td className="py-2.5 px-4">
                      Deteksi latar tepi/sudut otomatis dan petakan ke #00000000
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-[11px]">
                      processing.shapes.min_area_px
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">0.125</td>
                    <td className="py-2.5 px-4">
                      Membuang bintik noise di bawah luas piksel minimum
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-[11px]">
                      processing.restoration_mode
                    </td>
                    <td className="py-2.5 px-4 font-mono">off</td>
                    <td className="py-2.5 px-4">
                      Denoise bilateral &amp; super-sampling 2× untuk gambar pecah (light/strong)
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-[11px]">
                      corner_threshold_deg
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">42°</td>
                    <td className="py-2.5 px-4">
                      Ambang sudut belok untuk membedakan sudut tajam vs simpul halus
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-[11px]">
                      curve_error_tolerance
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums">0.45</td>
                    <td className="py-2.5 px-4">
                      Batas deviasi error penyederhanaan &amp; fitting kurva (px)
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-[11px]">
                      output.path_optimization
                    </td>
                    <td className="py-2.5 px-4 font-mono">balanced</td>
                    <td className="py-2.5 px-4">
                      Tingkat optimasi node, penggabungan garis segaris, &amp; presisi SVG
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-[11px]">
                      output.shape_stacking
                    </td>
                    <td className="py-2.5 px-4 font-mono">cutouts</td>
                    <td className="py-2.5 px-4">
                      Lapisan rata berlubang (cutouts) vs bertumpuk (stacked)
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-4 font-mono text-[11px]">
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
