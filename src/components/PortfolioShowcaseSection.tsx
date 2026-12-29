import React, { useRef, useState } from 'react';
import {
  ArrowRight,
  MessageCircle,
  MoveHorizontal,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import featureDtfImg from '../assets/images/feature_dtf_print_1798544528838.jpg';
import featureTypeImg from '../assets/images/feature_typography_trace_1798544529692.jpg';
import featureMascotImg from '../assets/images/feature_mascot_art_1798544528569.jpg';
import {
  buildWhatsAppUrl,
  SUPPORT_WHATSAPP_DISPLAY,
} from '../utils/contact';

type PortfolioCategory = 'all' | 'dtf' | 'sticker' | 'logo';

interface PortfolioCaseItem {
  id: string;
  category: Exclude<PortfolioCategory, 'all'>;
  categoryLabel: string;
  title: string;
  summary: string;
  image: string;
  beforeLabel: string;
  afterLabel: string;
  specs: Array<{ label: string; value: string }>;
}

const PORTFOLIO_CASES: PortfolioCaseItem[] = [
  {
    id: 'case-dtf',
    category: 'dtf',
    categoryLabel: 'Sablon DTF',
    title: 'Grafis Kaos DTF — Lapisan Warna Rapi',
    summary:
      'Memisahkan warna solid dan merapikan tepi berbayang dari gambar sumber agar hasil film DTF tajam tanpa garis putih bocor.',
    image: featureDtfImg,
    beforeLabel: 'Sumber low-res / blur',
    afterLabel: 'Siap cetak DTF',
    specs: [
      { label: 'Format', value: 'SVG · EPS · PDF' },
      { label: 'Target', value: 'Cetak 300 DPI / Vektor' },
      { label: 'Lapisan', value: 'Stacked anti-celah' },
    ],
  },
  {
    id: 'case-sticker',
    category: 'sticker',
    categoryLabel: 'Stiker Cutting',
    title: 'Tipografi & Stiker Vinyl — Sudut Bersih',
    summary:
      'Rekonstruksi huruf tebal dan kontur potong agar plotter vinyl tidak berhenti di node berlebih atau sudut bergerigi.',
    image: featureTypeImg,
    beforeLabel: 'JPEG ber-noise',
    afterLabel: 'Kontur cutting mulus',
    specs: [
      { label: 'Format', value: 'SVG · DXF · EPS' },
      { label: 'Target', value: 'Plotter & Die-cut' },
      { label: 'Kurva', value: 'Presisi sudut tajam' },
    ],
  },
  {
    id: 'case-logo',
    category: 'logo',
    categoryLabel: 'Logo Klien',
    title: 'Logo Emblem & Maskot — Siap Skalakan',
    summary:
      'Ubah logo lama yang pecah saat diperbesar menjadi file master vektor yang tajam dari ukuran favicon sampai spanduk toko.',
    image: featureMascotImg,
    beforeLabel: 'Screenshot pecah',
    afterLabel: 'Master vektor tajam',
    specs: [
      { label: 'Format', value: 'SVG · PDF · EPS' },
      { label: 'Target', value: 'Branding & Kemasan' },
      { label: 'Warna', value: 'Palet solid terkendali' },
    ],
  },
];

const CATEGORIES: Array<{ id: PortfolioCategory; label: string }> = [
  { id: 'all', label: 'Semua Karya' },
  { id: 'dtf', label: 'Sablon DTF' },
  { id: 'sticker', label: 'Stiker Cutting' },
  { id: 'logo', label: 'Logo Klien' },
];

const BeforeAfterCard: React.FC<{ item: PortfolioCaseItem }> = ({ item }) => {
  const [split, setSplit] = useState(52);
  const trackRef = useRef<HTMLDivElement>(null);

  const updateSplitFromClientX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplit(Math.max(8, Math.min(92, pct)));
  };

  return (
    <article className="bg-surface-1 border border-hairline rounded-[28px] overflow-hidden flex flex-col shadow-[var(--shadow-card)]">
      {/* Interactive Before/After Slider */}
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={`Geser perbandingan sebelum dan sesudah untuk ${item.title}`}
        aria-valuemin={8}
        aria-valuemax={92}
        aria-valuenow={Math.round(split)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') setSplit((s) => Math.max(8, s - 6));
          if (e.key === 'ArrowRight') setSplit((s) => Math.min(92, s + 6));
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          updateSplitFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (e.buttons !== 1) return;
          updateSplitFromClientX(e.clientX);
        }}
        className="relative aspect-[4/3] w-full overflow-hidden select-none touch-none cursor-ew-resize bg-app"
      >
        {/* Right side: crisp output */}
        <img
          src={item.image}
          alt={`Hasil akhir ${item.title}`}
          draggable={false}
          className="absolute inset-0 w-full h-full object-cover"
        />

        {/* Left side: simulated degraded/low-res source for comparison */}
        <div
          style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
          className="absolute inset-0 overflow-hidden"
        >
          <img
            src={item.image}
            alt={`Ilustrasi input awal ${item.title}`}
            draggable={false}
            className="w-full h-full object-cover blur-[2.2px] saturate-[0.72] contrast-[0.9] scale-[1.015]"
          />
          <div className="absolute inset-0 bg-[#2d2c2b]/10 pointer-events-none" />
        </div>

        {/* Labels */}
        <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-surface-1/90 backdrop-blur-sm text-[10px] font-bold uppercase tracking-wider text-ink-muted pointer-events-none">
          {item.beforeLabel}
        </span>
        <span className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-deep-indigo/90 backdrop-blur-sm text-[10px] font-bold uppercase tracking-wider text-white pointer-events-none">
          {item.afterLabel}
        </span>

        {/* Divider handle */}
        <div
          style={{ left: `${split}%` }}
          className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(45,44,43,0.18)] -translate-x-1/2 pointer-events-none"
        >
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white text-ink shadow-md border border-hairline flex items-center justify-center">
            <MoveHorizontal className="w-4 h-4" aria-hidden="true" />
          </div>
        </div>
      </div>

      {/* Case metadata */}
      <div className="p-5 sm:p-6 flex flex-col flex-1 gap-4">
        <div className="space-y-1.5">
          <div className="text-[11px] font-bold uppercase tracking-wider text-[#c95212]">
            {item.categoryLabel}
          </div>
          <h3 className="text-lg font-bold tracking-[-0.015em] text-ink leading-snug">
            {item.title}
          </h3>
          <p className="text-xs sm:text-[13px] text-ink-muted leading-relaxed">
            {item.summary}
          </p>
        </div>

        <dl className="mt-auto pt-3.5 border-t border-hairline grid grid-cols-3 gap-2">
          {item.specs.map((spec) => (
            <div key={spec.label} className="min-w-0">
              <dt className="text-[10px] font-semibold uppercase tracking-wide text-ink-subtle">
                {spec.label}
              </dt>
              <dd className="text-[11px] font-bold text-ink truncate mt-0.5">
                {spec.value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </article>
  );
};

interface PortfolioShowcaseSectionProps {
  onOpenPricing: () => void;
}

export const PortfolioShowcaseSection: React.FC<PortfolioShowcaseSectionProps> = ({
  onOpenPricing,
}) => {
  const [category, setCategory] = useState<PortfolioCategory>('all');

  const visibleCases =
    category === 'all'
      ? PORTFOLIO_CASES
      : PORTFOLIO_CASES.filter((item) => item.category === category);

  const sampleTestUrl = buildWhatsAppUrl(
    'Halo Admin Naysoft Studio, sebelum berlangganan saya ingin melihat contoh hasil tracing untuk file desain saya sendiri.'
  );
  const testimonialSubmitUrl = buildWhatsAppUrl(
    'Halo Admin Naysoft Studio, saya pelanggan Naysoft Studio dan ingin mengirim hasil cetak / testimoni asli untuk ditampilkan di portofolio.'
  );

  return (
    <section
      id="portofolio"
      className="max-w-[1200px] mx-auto px-4 sm:px-6 pb-16 sm:pb-20 space-y-8"
    >
      <div
        data-reveal
        className="flex flex-col md:flex-row md:items-end justify-between gap-5"
      >
        <div className="space-y-2 max-w-xl">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#c95212]">
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Portofolio Sebelum &amp; Sesudah</span>
          </div>
          <h2 className="text-[28px] sm:text-[36px] font-bold tracking-[-0.025em] leading-[1.15] text-ink">
            Geser langsung beda kualitas input vs hasil siap cetak.
          </h2>
          <p className="text-[14px] sm:text-[15px] text-ink-muted leading-relaxed">
            Demonstrasi visual untuk tiga kebutuhan produksi paling sering: sablon DTF, stiker cutting vinyl, dan restorasi logo klien.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Filter kategori portofolio"
          className="inline-flex flex-wrap items-center gap-1.5 bg-surface-1 border border-hairline p-1 rounded-full self-start md:self-auto"
        >
          {CATEGORIES.map((cat) => {
            const active = category === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setCategory(cat.id)}
                className={`px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-ink text-white'
                    : 'text-ink-muted hover:text-ink hover:bg-app'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>
      </div>

      <div
        className={`grid grid-cols-1 ${
          visibleCases.length === 1
            ? 'md:grid-cols-1 max-w-xl mx-auto'
            : visibleCases.length === 2
              ? 'md:grid-cols-2'
              : 'md:grid-cols-3'
        } gap-5`}
      >
        {visibleCases.map((item) => (
          <BeforeAfterCard key={item.id} item={item} />
        ))}
      </div>

      {/* Honest disclaimer & genuine customer verification block (no fake reviews) */}
      <div className="bg-surface-1 border border-hairline rounded-[28px] p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
        <div className="lg:col-span-7 space-y-2.5">
          <div className="inline-flex items-center gap-2 text-xs font-bold text-ink">
            <ShieldCheck className="w-4 h-4 text-success shrink-0" aria-hidden="true" />
            <span>Transparan — tanpa ulasan palsu</span>
          </div>
          <h3 className="text-xl sm:text-2xl font-bold tracking-[-0.02em] text-ink">
            Butuh bukti dengan file desain Anda sendiri sebelum berlangganan?
          </h3>
          <p className="text-xs sm:text-[14px] text-ink-muted leading-relaxed">
            Slider di atas adalah simulasi visual standar produksi kami. Kami tidak memasang testimoni karangan — pelanggan asli dapat mengirim foto hasil sablon/stiker dan ulasan nyata lewat WhatsApp untuk diverifikasi &amp; ditampilkan di halaman ini.
          </p>
        </div>

        <div className="lg:col-span-5 flex flex-col sm:flex-row lg:flex-col gap-2.5">
          <a
            href={sampleTestUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-full bg-[#16a34a] hover:bg-[#15803d] text-white text-xs sm:text-sm font-bold transition-colors"
          >
            <MessageCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Tanya Hasil Uji ({SUPPORT_WHATSAPP_DISPLAY})</span>
          </a>
          <div className="flex flex-wrap items-center justify-center lg:justify-between gap-3 pt-1">
            <a
              href={testimonialSubmitUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs font-semibold text-ink-muted hover:text-ink underline underline-offset-4"
            >
              Kirim testimoni pelanggan asli →
            </a>
            <button
              type="button"
              onClick={onOpenPricing}
              className="inline-flex items-center gap-1 text-xs font-bold text-[#c95212] hover:underline underline-offset-4 cursor-pointer"
            >
              <span>Lihat Paket</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
};
