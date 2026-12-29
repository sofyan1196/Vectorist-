import React, { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import {
  ArrowRight,
  Box,
  Calculator,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Download,
  Layers,
  MessageCircle,
  Play,
  ShieldCheck,
  Sliders,
  Sparkles,
  Upload,
  Wand2,
  ZoomIn,
} from 'lucide-react';
import {
  buildWhatsAppUrl,
  SUPPORT_WHATSAPP_DISPLAY,
} from '../utils/contact';
import featureDtfImg from '../assets/images/feature_dtf_print_1798544528838.jpg';
import featureTypeImg from '../assets/images/feature_typography_trace_1798544529692.jpg';
import featureMascotImg from '../assets/images/feature_mascot_art_1798544528569.jpg';
import { SAMPLE_IMAGES } from '../engine/sampleImages';
import { getSampleDisplayMeta } from './samplePresets';
import { PortfolioShowcaseSection } from './PortfolioShowcaseSection';
import {
  BillingCycle,
  CREDIT_COSTS,
  PLAN_ORDER,
  PLANS,
  PlanId,
  formatIdr,
  getAnnualSavingsIdr,
  getDisplayMonthlyPrice,
} from '../services/plans';
import { HeroVectorCompare } from './HeroVectorCompare';
import { LegalTab } from './LegalWorkspace';
import { MagneticButton } from './MagneticButton';
import { WorkspaceId } from './TopBar';

gsap.registerPlugin(ScrollTrigger);

interface LandingShowcaseProps {
  onNavigateWorkspace: (ws: WorkspaceId) => void;
  onTriggerUpload: () => void;
  onDropFile: (file: File) => void;
  onLoadSample: (sampleId: string) => void;
  onOpenLegal: (tab: LegalTab) => void;
}

interface FaqItem {
  q: string;
  a: string;
}

type UsageMode = 'local' | 'balanced' | 'gpu';
type ExportFormatId = 'SVG' | 'EPS' | 'PDF' | 'DXF' | 'PNG';

const AnimatedIdr: React.FC<{ value: number; className?: string }> = ({
  value,
  className = '',
}) => {
  const [display, setDisplay] = useState<number>(value);
  const proxyRef = useRef<{ n: number }>({ n: value });

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      proxyRef.current.n = value;
      setDisplay(value);
      return;
    }
    const tween = gsap.to(proxyRef.current, {
      n: value,
      duration: 0.45,
      ease: 'power2.out',
      onUpdate: () => setDisplay(Math.round(proxyRef.current.n)),
    });
    return () => {
      tween.kill();
    };
  }, [value]);

  return <span className={className}>{formatIdr(display)}</span>;
};

const MARQUEE_ITEMS = [
  'SVG Presisi Sub-Piksel',
  'EPS Siap CorelDraw',
  'PDF Print-Ready',
  'DXF Laser & Cutting',
  'PNG Transparan',
  'Sablon DTF',
  'Stiker Die-Cut',
  'Logo & Tipografi Tajam',
  '100% Lokal di Browser',
  'Tanpa Watermark',
];

const FAQ_ITEMS: FaqItem[] = [
  {
    q: 'Apakah gambar saya aman dan tidak disimpan diam-diam?',
    a: 'Ya. Pemrosesan Trace Vector dan Upscale lokal berjalan 100% di browser perangkat Anda — berkas gambar tidak diunggah ke server mana pun. Hanya fitur opsional berbasis AI atau GPU yang mengirim salinan sementara untuk diproses.',
  },
  {
    q: 'Format ekspor apa saja yang siap dipakai di CorelDraw, Illustrator, atau mesin cutting?',
    a: 'Semua pelanggan aktif (Pro dan Studio) langsung bisa mengekspor SVG, EPS, PDF, DXF, dan PNG tanpa watermark — termasuk mode goresan batas tunggal (stroke_edges) dan garis tengah (centerline) untuk mesin cutting maupun plotter.',
  },
  {
    q: 'Apakah ada paket gratis atau uji coba tanpa langganan?',
    a: 'Saat ini seluruh studio di Naysoft Studio khusus untuk pelanggan berlangganan aktif (Pro atau Studio). Anda dapat melihat simulasi interaktif di halaman utama terlebih dahulu, lalu memilih paket sesuai kebutuhan produksi Anda.',
  },
  {
    q: 'Bagaimana cara pembayaran dan jaminan pengembalian dana?',
    a: `Saat ini aktivasi paket Pro dan Studio dapat langsung dilakukan melalui WhatsApp resmi di ${SUPPORT_WHATSAPP_DISPLAY} sementara integrasi otomatis Midtrans disiapkan. Jika terjadi penagihan ganda atau kendala teknis pada transaksi NSV-, pengajuan refund dapat dilakukan dalam 7 hari kerja.`,
  },
];

const WORKSPACE_TILES: Array<{
  id: WorkspaceId;
  title: string;
  subtitle: string;
  icon: React.FC<{ className?: string }>;
  iconBg: string;
  iconColor: string;
}> = [
  {
    id: 'studio',
    title: 'Trace Vector',
    subtitle: 'Ubah PNG/JPG ke SVG, EPS, PDF & DXF presisi sub-piksel.',
    icon: Wand2,
    iconBg: 'bg-[#fdebe0]',
    iconColor: 'text-[#c95212]',
  },
  {
    id: 'upscale',
    title: 'Upscale Gambar',
    subtitle: 'Perbesar gambar pecah 2× atau 4× di browser atau GPU.',
    icon: ZoomIn,
    iconBg: 'bg-[#e6f0ff]',
    iconColor: 'text-[#0052cc]',
  },
  {
    id: 'batch',
    title: 'Batch → ZIP',
    subtitle: 'Konversi dan kompres banyak desain sekaligus dalam satu ZIP.',
    icon: Layers,
    iconBg: 'bg-[#fff4cc]',
    iconColor: 'text-[#9a5a00]',
  },
  {
    id: 'aiphoto',
    title: 'AI Foto',
    subtitle: 'Hapus latar otomatis, restorasi wajah, dan olah sketsa.',
    icon: Sparkles,
    iconBg: 'bg-[#f1e9fa]',
    iconColor: 'text-[#5f2b89]',
  },
  {
    id: 'studio3d',
    title: 'Studio 3D',
    subtitle: 'Bangun relief 3D lokal atau model interaktif dari foto.',
    icon: Box,
    iconBg: 'bg-[#e4f5ee]',
    iconColor: 'text-[#12744a]',
  },
  {
    id: 'pricing',
    title: 'Paket & Harga',
    subtitle: 'Transparan mulai Rp0 tanpa kartu kredit, upgrade kapan saja.',
    icon: CreditCard,
    iconBg: 'bg-[#e0f4ff]',
    iconColor: 'text-[#006399]',
  },
];

const EXPORT_FORMATS: Record<
  ExportFormatId,
  { title: string; software: string; detail: string; tier: string; ext: string }
> = {
  SVG: {
    title: 'Scalable Vector Graphics',
    software: 'Illustrator, Figma, Inkscape, Web',
    detail: 'Kurva Bézier bersih, layer rapi, dukungan cutouts atau stacked tanpa celah putih.',
    tier: 'Pro & Studio',
    ext: 'desain-siap-cetak.svg',
  },
  EPS: {
    title: 'Encapsulated PostScript',
    software: 'CorelDraw, RIP Sablon DTF, Percetakan',
    detail: 'Standar cetak offset & sablon dengan presisi warna solid siap separasi.',
    tier: 'Pro & Studio',
    ext: 'desain-siap-cetak.eps',
  },
  PDF: {
    title: 'Vector PDF Print-Ready',
    software: 'Acrobat, RIP Digital Print, Proof Klien',
    detail: 'Aman dikirim langsung ke percetakan atau klien untuk tinjauan resolusi tanpa batas.',
    tier: 'Pro & Studio',
    ext: 'desain-siap-cetak.pdf',
  },
  DXF: {
    title: 'Drawing Exchange Format (CAD)',
    software: 'Mesin Cutting Stiker, Laser, CNC, AutoCAD',
    detail: 'Mendukung mode stroke_edges (garis batas tunggal) dan centerline (garis tengah).',
    tier: 'Pro & Studio',
    ext: 'desain-siap-cetak.dxf',
  },
  PNG: {
    title: 'Raster Resolusi Tinggi',
    software: 'Shopee, Instagram, WhatsApp, Mockup',
    detail: 'Ekspor latar belakang transparan siap kirim cepat atau pasang di katalog produk.',
    tier: 'Pro & Studio',
    ext: 'desain-siap-cetak.png',
  },
};

export const LandingShowcase: React.FC<LandingShowcaseProps> = ({
  onNavigateWorkspace,
  onTriggerUpload,
  onDropFile,
  onLoadSample,
  onOpenLegal,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const progressBarRef = useRef<HTMLDivElement | null>(null);
  const stepPreviewRef = useRef<HTMLDivElement | null>(null);
  const formatCardRef = useRef<HTMLDivElement | null>(null);
  const stepMountedRef = useRef<boolean>(false);
  const formatMountedRef = useRef<boolean>(false);

  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  // Interactive Credit & Plan Calculator state
  const [designsPerMonth, setDesignsPerMonth] = useState<number>(45);
  const [usageMode, setUsageMode] = useState<UsageMode>('balanced');

  // Interactive 3-Step Workflow Sandbox state
  const [activeStep, setActiveStep] = useState<1 | 2 | 3>(2);
  const [miniDropActive, setMiniDropActive] = useState<boolean>(false);
  const [sandboxColors, setSandboxColors] = useState<number>(5);
  const [sandboxCorner, setSandboxCorner] = useState<number>(28);
  const [selectedFormat, setSelectedFormat] = useState<ExportFormatId>('SVG');

  // Master GSAP + ScrollTrigger Choreography (cleaned up cleanly on unmount)
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    const ctx = gsap.context(() => {
      // 1. Continuous scroll progress bar along top viewport edge
      if (progressBarRef.current) {
        gsap.fromTo(
          progressBarRef.current,
          { scaleX: 0 },
          {
            scaleX: 1,
            ease: 'none',
            scrollTrigger: {
              trigger: root,
              start: 'top top',
              end: 'bottom bottom',
              scrub: 0.15,
            },
          }
        );
      }

      // 2. Hero Entrance Timeline (above the fold, immediate & joyful)
      const heroTl = gsap.timeline({ defaults: { ease: 'power3.out' } });
      heroTl
        .from('[data-hero="banner"]', { y: -14, opacity: 0, duration: 0.45 })
        .from('[data-hero="title"]', { y: 34, opacity: 0, duration: 0.65 }, '-=0.22')
        .from('[data-hero="copy"]', { y: 24, opacity: 0, duration: 0.55 }, '-=0.4')
        .from('[data-hero="ctas"]', { y: 20, opacity: 0, duration: 0.5 }, '-=0.38')
        .from('[data-hero="trust"]', { y: 12, opacity: 0, duration: 0.45 }, '-=0.32')
        .from(
          '[data-hero="stage"]',
          { scale: 0.94, y: 26, opacity: 0, duration: 0.72, ease: 'back.out(1.2)' },
          '-=0.58'
        )
        .from(
          '[data-hero="sample"]',
          { y: 16, opacity: 0, scale: 0.96, duration: 0.42, stagger: 0.06, ease: 'back.out(1.4)' },
          '-=0.3'
        );

      // 3. Ambient floating geometric shapes (GPU transform only)
      gsap.utils.toArray<HTMLElement>('[data-float]').forEach((el, idx) => {
        const amp = idx % 2 === 0 ? 12 : -10;
        gsap.to(el, {
          y: amp,
          x: idx % 2 === 0 ? 6 : -6,
          rotation: idx % 2 === 0 ? 8 : -7,
          duration: 3.4 + idx * 0.55,
          repeat: -1,
          yoyo: true,
          ease: 'sine.inOut',
        });
      });

      // 4. Generic section heading reveals
      gsap.utils.toArray<HTMLElement>('[data-reveal]').forEach((el) => {
        gsap.from(el, {
          y: 30,
          opacity: 0,
          duration: 0.65,
          ease: 'power3.out',
          clearProps: 'transform,opacity',
          scrollTrigger: {
            trigger: el,
            start: 'top 86%',
            once: true,
          },
        });
      });

      // 5. Feature cards staggered entrance + smooth scroll parallax on images
      gsap.from('[data-feature-card]', {
        y: 44,
        opacity: 0,
        duration: 0.72,
        stagger: 0.14,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
        scrollTrigger: {
          trigger: '[data-feature-grid]',
          start: 'top 82%',
          once: true,
        },
      });

      gsap.utils.toArray<HTMLElement>('[data-parallax-img]').forEach((img) => {
        gsap.fromTo(
          img,
          { yPercent: -5, scale: 1.1 },
          {
            yPercent: 5,
            scale: 1.1,
            ease: 'none',
            scrollTrigger: {
              trigger: img.parentElement ?? img,
              start: 'top bottom',
              end: 'bottom top',
              scrub: 0.6,
            },
          }
        );
      });

      // 6. Workspace 6-tile wave stagger
      gsap.from('[data-tile]', {
        y: 28,
        scale: 0.96,
        opacity: 0,
        duration: 0.52,
        stagger: { amount: 0.34, from: 'start' },
        ease: 'power2.out',
        clearProps: 'transform,opacity',
        scrollTrigger: {
          trigger: '[data-tile-grid]',
          start: 'top 84%',
          once: true,
        },
      });

      // 7. Sunbeam Yellow Calculator layered entrance
      gsap.from('[data-calc-band]', {
        scale: 0.97,
        y: 30,
        opacity: 0,
        duration: 0.7,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
        scrollTrigger: {
          trigger: '[data-calc-band]',
          start: 'top 84%',
          once: true,
        },
      });
      gsap.from('[data-calc-card]', {
        y: 42,
        opacity: 0,
        duration: 0.78,
        delay: 0.12,
        ease: 'back.out(1.25)',
        clearProps: 'transform,opacity',
        scrollTrigger: {
          trigger: '[data-calc-band]',
          start: 'top 84%',
          once: true,
        },
      });

      // 8. Deep Indigo workflow band reveal
      gsap.from('[data-workflow-band]', {
        y: 38,
        opacity: 0,
        duration: 0.72,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
        scrollTrigger: {
          trigger: '[data-workflow-band]',
          start: 'top 84%',
          once: true,
        },
      });

      // 9. Pricing cards cascade reveal
      gsap.from('[data-price-card]', {
        y: 38,
        scale: 0.97,
        opacity: 0,
        duration: 0.65,
        stagger: 0.1,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
        scrollTrigger: {
          trigger: '[data-price-grid]',
          start: 'top 84%',
          once: true,
        },
      });

      // 10. FAQ stagger reveal
      gsap.from('[data-faq-item]', {
        y: 20,
        opacity: 0,
        duration: 0.45,
        stagger: 0.07,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
        scrollTrigger: {
          trigger: '[data-faq-list]',
          start: 'top 86%',
          once: true,
        },
      });

      // 11. Closing callout pop-in
      gsap.from('[data-closing-band]', {
        y: 34,
        scale: 0.97,
        opacity: 0,
        duration: 0.68,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
        scrollTrigger: {
          trigger: '[data-closing-band]',
          start: 'top 86%',
          once: true,
        },
      });
    }, root);

    return () => ctx.revert();
  }, []);

  // Morph transition when switching workflow step 1 / 2 / 3
  useEffect(() => {
    if (!stepMountedRef.current) {
      stepMountedRef.current = true;
      return;
    }
    const el = stepPreviewRef.current;
    if (!el) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    gsap.fromTo(
      el,
      { y: 16, opacity: 0, scale: 0.985 },
      { y: 0, opacity: 1, scale: 1, duration: 0.36, ease: 'power3.out', overwrite: 'auto' }
    );
  }, [activeStep]);

  // Subtle swap transition when clicking export format tabs
  useEffect(() => {
    if (!formatMountedRef.current) {
      formatMountedRef.current = true;
      return;
    }
    const el = formatCardRef.current;
    if (!el) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    gsap.fromTo(
      el,
      { y: 8, opacity: 0.25 },
      { y: 0, opacity: 1, duration: 0.26, ease: 'power2.out', overwrite: 'auto' }
    );
  }, [selectedFormat]);

  // Tactile 3D perspective tilt on feature proof cards
  const handleTiltMove = (e: React.MouseEvent<HTMLElement>) => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width - 0.5;
    const py = (e.clientY - rect.top) / rect.height - 0.5;
    gsap.to(el, {
      rotateY: px * 5,
      rotateX: -py * 4,
      transformPerspective: 900,
      duration: 0.35,
      ease: 'power2.out',
      overwrite: 'auto',
    });
  };

  const handleTiltLeave = (e: React.MouseEvent<HTMLElement>) => {
    gsap.to(e.currentTarget, {
      rotateY: 0,
      rotateX: 0,
      duration: 0.55,
      ease: 'power3.out',
      overwrite: 'auto',
    });
  };

  const calcResult = useMemo(() => {
    const creditsPerDesign =
      usageMode === 'local'
        ? 0
        : usageMode === 'balanced'
          ? CREDIT_COSTS.ai_analyze
          : CREDIT_COSTS.ai_analyze + CREDIT_COSTS.ml_upscale;
    const neededCredits = designsPerMonth * creditsPerDesign;

    let recommendedPlan: PlanId = 'pro';
    if (neededCredits > PLANS.pro.monthlyCredits) {
      recommendedPlan = 'studio';
    }
    const plan = PLANS[recommendedPlan];
    const monthlyCost = getDisplayMonthlyPrice(plan, 'monthly');
    const costPerDesign =
      designsPerMonth > 0 ? Math.round(monthlyCost / designsPerMonth) : 0;

    return {
      creditsPerDesign,
      neededCredits,
      recommendedPlan,
      plan,
      monthlyCost,
      costPerDesign,
    };
  }, [designsPerMonth, usageMode]);

  const sandboxPalette = useMemo(() => {
    const full = ['#f47d31', '#ffce00', '#0061ef', '#00a4ff', '#8144a8', '#2d2c2b'];
    return full.slice(0, sandboxColors);
  }, [sandboxColors]);

  return (
    <div ref={rootRef} className="bg-app text-ink relative overflow-x-clip">
      {/* Scroll progress indicator bar */}
      <div
        ref={progressBarRef}
        aria-hidden="true"
        className="fixed top-0 left-0 right-0 h-[3px] z-50 origin-left pointer-events-none bg-gradient-to-r from-brand-orange via-sunbeam-yellow to-primary"
        style={{ transform: 'scaleX(0)' }}
      />

      {/* Compact Sunbeam Yellow Announcement Strip */}
      <div data-hero="banner" className="bg-sunbeam-yellow text-ink">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-center text-xs sm:text-[13px] font-medium">
          <span>
            Paket Pro mulai {formatIdr(PLANS.pro.monthlyPriceIdr)}/bln — aktivasi cepat melalui WhatsApp {SUPPORT_WHATSAPP_DISPLAY}.
          </span>
          <button
            type="button"
            onClick={() => onNavigateWorkspace('pricing')}
            className="underline underline-offset-4 font-bold text-ink hover:text-soft-black cursor-pointer whitespace-nowrap"
          >
            Lihat paket
          </button>
        </div>
      </div>

      {/* Hero Section with Floating Ambient Accents & Interactive Slider */}
      <section className="relative max-w-[1200px] mx-auto px-4 sm:px-6 pt-10 pb-14 sm:pt-14 sm:pb-16">
        {/* Ambient floating geometric shapes (warm Headspace studio accents) */}
        <span
          data-float
          aria-hidden="true"
          className="hidden lg:block pointer-events-none absolute -top-2 right-12 w-10 h-10 rounded-full bg-sunbeam-yellow/75"
        />
        <span
          data-float
          aria-hidden="true"
          className="hidden lg:block pointer-events-none absolute top-40 -left-5 w-7 h-7 rounded-full bg-brand-orange/65"
        />
        <span
          data-float
          aria-hidden="true"
          className="hidden lg:block pointer-events-none absolute bottom-20 -right-4 w-8 h-8 rounded-full border-[5px] border-celeste/55"
        />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-9 lg:gap-12 items-center relative z-10">
          <div className="lg:col-span-5 space-y-6">
            <h1
              data-hero="title"
              className="text-[38px] sm:text-[48px] lg:text-[52px] font-bold leading-[1.06] tracking-[-0.03em] text-ink text-balance"
            >
              Ubah gambar pecah jadi vektor siap cetak.
            </h1>
            <p
              data-hero="copy"
              className="text-base sm:text-[17px] leading-[1.6] text-ink-muted max-w-[48ch]"
            >
              Geser perbandingan di samping untuk melihat bedanya langsung — atau
              jatuhkan logo Anda sendiri untuk di-trace menjadi SVG, EPS, PDF,
              maupun DXF dari browser.
            </p>

            <div data-hero="ctas" className="flex flex-wrap items-center gap-3 pt-1">
              <MagneticButton
                type="button"
                onClick={() => onNavigateWorkspace('pricing')}
                className="btn-headspace-primary inline-flex items-center justify-center gap-2 px-7 py-3.5 text-[15px] font-bold cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span>Berlangganan &amp; Mulai</span>
              </MagneticButton>
              <MagneticButton
                strength={0.18}
                type="button"
                onClick={() => onNavigateWorkspace('pricing')}
                className="btn-headspace-dark inline-flex items-center justify-center gap-2 px-6 py-3.5 text-[15px] font-bold cursor-pointer whitespace-nowrap"
              >
                <span>Lihat Paket</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </MagneticButton>
            </div>

            <p data-hero="trust" className="text-[13px] text-ink-subtle leading-relaxed">
              100% lokal untuk Trace Vector &nbsp;·&nbsp; Tanpa watermark &nbsp;·&nbsp; Hak hasil milik Anda
            </p>
          </div>

          <div data-hero="stage" className="lg:col-span-7">
            <HeroVectorCompare
              onDropFile={onDropFile}
              onOpenStudio={() => onNavigateWorkspace('studio')}
            />
          </div>
        </div>

        {/* Instant Commercial Preset Showcase Strip */}
        <div className="mt-10 pt-7 border-t border-hairline flex flex-col md:flex-row md:items-center justify-between gap-4 relative z-10">
          <div className="text-[13px] font-semibold text-ink-muted shrink-0">
            Contoh hasil siap pakai di dalam studio (khusus pelanggan aktif):
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            {SAMPLE_IMAGES.slice(0, 3).map((sample) => {
              const meta = getSampleDisplayMeta(sample);
              return (
                <button
                  key={sample.id}
                  data-hero="sample"
                  type="button"
                  onClick={() => onLoadSample(sample.id)}
                  className="group inline-flex items-center gap-2 pl-1.5 pr-4 py-1.5 rounded-full bg-surface-1 hover:bg-ink hover:text-white border border-hairline hover:border-ink text-xs font-bold text-ink transition-colors cursor-pointer active:scale-[0.97]"
                >
                  {meta.imageUrl ? (
                    <img
                      src={meta.imageUrl}
                      alt={meta.name}
                      className="w-6 h-6 rounded-full object-contain bg-white border border-hairline shrink-0"
                    />
                  ) : (
                    <Play className="w-3 h-3 text-brand-orange group-hover:text-sunbeam-yellow fill-current transition-colors" aria-hidden="true" />
                  )}
                  <span>{meta.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Smooth Infinite GPU Marquee Ribbon */}
      <div className="marquee-wrap border-y border-hairline bg-surface-1 py-4 mb-16 sm:mb-20 overflow-hidden select-none">
        <div className="marquee-track items-center gap-8 pr-8">
          {[...MARQUEE_ITEMS, ...MARQUEE_ITEMS].map((item, idx) => (
            <div
              key={`${item}-${idx}`}
              className="inline-flex items-center gap-8 whitespace-nowrap text-sm font-bold text-ink-muted"
            >
              <span>{item}</span>
              <span
                aria-hidden="true"
                className="w-2 h-2 rounded-full bg-brand-orange shrink-0"
              />
            </div>
          ))}
        </div>
      </div>

      {/* Two Large Feature Showcase Cards with Parallax & 3D Tilt */}
      <section className="max-w-[1200px] mx-auto px-4 sm:px-6 pb-16 sm:pb-20">
        <div data-reveal className="max-w-2xl mb-8 space-y-2">
          <h2 className="text-[28px] sm:text-[36px] font-bold tracking-[-0.025em] leading-[1.15] text-ink">
            Dirancang untuk kerja cetak, bukan sekadar demo.
          </h2>
          <p className="text-[15px] sm:text-base text-ink-muted leading-relaxed">
            Hasil rapi sejak tarikan pertama agar tim sablon, percetakan, dan desainer lepas tidak menghabiskan jam hanya untuk tracing ulang.
          </p>
        </div>

        <div data-feature-grid className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <article
            data-feature-card
            onMouseMove={handleTiltMove}
            onMouseLeave={handleTiltLeave}
            className="group bg-surface-1 border border-hairline hover:border-hairline-strong hover:shadow-[var(--shadow-card)] transition-shadow duration-200 rounded-[32px] p-6 sm:p-8 flex flex-col gap-6 will-change-transform"
          >
            <div className="rounded-[20px] overflow-hidden bg-surface-2 aspect-[4/3]">
              <img
                data-parallax-img
                src={featureDtfImg}
                alt="Hasil cetak sablon DTF warna cerah dan stiker die-cut rapi di atas linen hangat"
                referrerPolicy="no-referrer"
                loading="lazy"
                className="w-full h-full object-cover will-change-transform"
              />
            </div>
            <div className="flex-1 flex flex-col justify-between gap-5">
              <div className="space-y-2">
                <h3 className="text-[22px] sm:text-[24px] font-bold tracking-[-0.02em] text-ink">
                  Sablon DTF, Stiker &amp; Merchandise
                </h3>
                <p className="text-[15px] leading-[1.6] text-ink-muted">
                  Hapus latar belakang dekat-putih, kunci jumlah warna produksi,
                  dan cegah celah putih halus antarbidang agar desain langsung
                  siap masuk RIP atau mesin cutting.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onNavigateWorkspace('studio')}
                  className="btn-headspace-dark inline-flex items-center gap-2 px-6 py-3 text-sm font-bold cursor-pointer"
                >
                  <span>Buka Trace Vector</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onLoadSample('botanical-badge')}
                  className="text-xs font-bold text-primary-text hover:underline cursor-pointer px-2 py-2"
                >
                  Coba contoh DTF
                </button>
              </div>
            </div>
          </article>

          <article
            data-feature-card
            onMouseMove={handleTiltMove}
            onMouseLeave={handleTiltLeave}
            className="group bg-surface-1 border border-hairline hover:border-hairline-strong hover:shadow-[var(--shadow-card)] transition-shadow duration-200 rounded-[32px] p-6 sm:p-8 flex flex-col gap-6 will-change-transform"
          >
            <div className="rounded-[20px] overflow-hidden bg-surface-2 aspect-[4/3]">
              <img
                data-parallax-img
                src={featureTypeImg}
                alt="Contoh tipografi geometris tajam hitam di atas kertas krem dengan penggaris kurva"
                referrerPolicy="no-referrer"
                loading="lazy"
                className="w-full h-full object-cover will-change-transform"
              />
            </div>
            <div className="flex-1 flex flex-col justify-between gap-5">
              <div className="space-y-2">
                <h3 className="text-[22px] sm:text-[24px] font-bold tracking-[-0.02em] text-ink">
                  Logo Bersih &amp; Huruf Presisi
                </h3>
                <p className="text-[15px] leading-[1.6] text-ink-muted">
                  Grafik vektor planar menjaga batas antarbentuk tetap menyatu
                  tanpa tumpang tindih liar. Edit sudut tajam, lubang huruf, dan
                  node Bézier langsung di satu kanvas.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => onNavigateWorkspace('studio')}
                  className="btn-headspace-dark inline-flex items-center gap-2 px-6 py-3 text-sm font-bold cursor-pointer"
                >
                  <span>Coba di Studio</span>
                  <ArrowRight className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => onLoadSample('cnc-mechanical')}
                  className="text-xs font-bold text-primary-text hover:underline cursor-pointer px-2 py-2"
                >
                  Coba contoh CAD/CNC
                </button>
              </div>
            </div>
          </article>
        </div>
      </section>

      {/* 6-Tile Workspace Category Grid */}
      <section className="max-w-[1200px] mx-auto px-4 sm:px-6 pb-16 sm:pb-20">
        <div data-reveal className="max-w-xl mb-8 space-y-2">
          <h2 className="text-[28px] sm:text-[34px] font-bold tracking-[-0.025em] leading-[1.15] text-ink">
            Semua alat produksi dalam satu langganan ringan.
          </h2>
          <p className="text-[15px] text-ink-muted">
            Pilih alat yang Anda butuhkan hari ini — tanpa perlu pindah aplikasi atau menginstal plugin berat.
          </p>
        </div>

        <div data-tile-grid className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {WORKSPACE_TILES.map((tile) => {
            const Icon = tile.icon;
            return (
              <button
                key={tile.id}
                data-tile
                type="button"
                onClick={() => onNavigateWorkspace(tile.id)}
                className="group text-left bg-surface-1 border border-hairline hover:border-hairline-strong hover:-translate-y-1 active:translate-y-0 rounded-[16px] p-5 flex items-center gap-4 transition-all duration-150 hover:shadow-[var(--shadow-card)] cursor-pointer"
              >
                <div
                  className={`w-12 h-12 rounded-[14px] ${tile.iconBg} ${tile.iconColor} flex items-center justify-center shrink-0 group-hover:scale-110 group-hover:-rotate-3 transition-transform duration-200`}
                >
                  <Icon className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="text-[16px] font-bold text-ink tracking-[-0.015em]">
                    {tile.title}
                  </div>
                  <p className="text-[13px] text-ink-subtle leading-snug">
                    {tile.subtitle}
                  </p>
                </div>
                <ChevronRight
                  className="w-4 h-4 text-ink-subtle group-hover:text-ink group-hover:translate-x-1 transition-all shrink-0"
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>
      </section>

      {/* Sunbeam Yellow Interactive Credit & Plan Calculator */}
      <section className="max-w-[1200px] mx-auto px-4 sm:px-6 pb-16 sm:pb-20">
        <div
          data-calc-band
          className="bg-sunbeam-yellow rounded-[32px] p-6 sm:p-10 lg:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center"
        >
          <div className="lg:col-span-5 space-y-5">
            <h2 className="text-[28px] sm:text-[36px] font-bold tracking-[-0.025em] leading-[1.12] text-ink">
              Hitung paket paling hemat untuk produksi Anda.
            </h2>
            <p className="text-[15px] leading-[1.6] text-[#3a3630]">
              Geser jumlah desain bulanan untuk melihat rekomendasi paket dan
              estimasi biaya per file. Fallback lokal otomatis selalu{' '}
              <strong className="text-ink">0 kredit</strong>.
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onOpenLegal('refund')}
                className="inline-flex items-center gap-2 text-sm font-bold text-ink underline underline-offset-4 hover:text-soft-black cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                <span>Dilindungi kebijakan refund 7 hari</span>
              </button>
            </div>
          </div>

          <div className="lg:col-span-7">
            <div
              data-calc-card
              className="bg-surface-1 rounded-[24px] p-6 sm:p-7 shadow-[var(--shadow-float)] space-y-5"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="inline-flex items-center gap-2 text-sm font-bold text-ink">
                  <Calculator className="w-4 h-4 text-primary" aria-hidden="true" />
                  <span>Kalkulator Kebutuhan Kredit</span>
                </div>
                <span className="font-mono text-lg font-bold tabular-nums text-ink">
                  {designsPerMonth} desain/bln
                </span>
              </div>

              {/* Volume slider */}
              <div className="space-y-1.5">
                <input
                  type="range"
                  min={5}
                  max={250}
                  step={5}
                  value={designsPerMonth}
                  aria-label="Jumlah desain per bulan"
                  onChange={(e) => setDesignsPerMonth(Number(e.target.value))}
                  className="w-full cursor-pointer"
                />
                <div className="flex justify-between text-[11px] font-mono text-ink-subtle tabular-nums">
                  <span>5</span>
                  <span>50</span>
                  <span>120</span>
                  <span>250+</span>
                </div>
              </div>

              {/* Mode toggle chips */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-ink-muted">
                  Seberapa sering memakai AI &amp; GPU?
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'local', label: 'Lokal Saja', sub: '0 kr / file' },
                      { id: 'balanced', label: 'AI Vision', sub: '1 kr / file' },
                      { id: 'gpu', label: 'AI + GPU', sub: '3 kr / file' },
                    ] as const
                  ).map((mode) => {
                    const active = usageMode === mode.id;
                    return (
                      <button
                        key={mode.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setUsageMode(mode.id)}
                        className={`rounded-[14px] px-3 py-2.5 text-center border transition-all active:scale-[0.97] cursor-pointer ${
                          active
                            ? 'bg-ink text-white border-ink shadow-[var(--shadow-subtle)]'
                            : 'bg-app text-ink border-hairline hover:border-hairline-strong'
                        }`}
                      >
                        <div className="text-xs font-bold leading-tight">
                          {mode.label}
                        </div>
                        <div
                          className={`text-[11px] font-mono mt-0.5 ${
                            active ? 'text-white/75' : 'text-ink-subtle'
                          }`}
                        >
                          {mode.sub}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Live Recommendation Output with Animated Counters */}
              <div className="border-t border-hairline pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="text-xs text-ink-subtle">
                    Rekomendasi paket ({calcResult.neededCredits} kredit/bln dibutuhkan):
                  </div>
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                    <span className="text-xl font-bold text-ink">
                      {calcResult.plan.name}
                    </span>
                    <span className="font-mono text-base font-bold text-primary-text tabular-nums">
                      <AnimatedIdr value={calcResult.monthlyCost} />/bln
                    </span>
                    <span className="text-xs text-ink-muted font-mono tabular-nums">
                      ≈ <AnimatedIdr value={calcResult.costPerDesign} />/desain
                    </span>
                  </div>
                </div>
                <MagneticButton
                  strength={0.2}
                  type="button"
                  onClick={() => onNavigateWorkspace('pricing')}
                  className="btn-headspace-primary inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
                >
                  <span>Pilih Paket {calcResult.plan.name}</span>
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                </MagneticButton>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Interactive 3-Step Deep Indigo Workflow Studio Preview */}
      <section className="max-w-[1200px] mx-auto px-4 sm:px-6 pb-16 sm:pb-20">
        <div
          data-workflow-band
          className="bg-deep-indigo text-white rounded-[32px] p-6 sm:p-10 lg:p-12 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center"
        >
          <div className="lg:col-span-5 space-y-6">
            <div className="space-y-2">
              <h2 className="text-[28px] sm:text-[34px] font-bold tracking-[-0.025em] leading-[1.15] text-white">
                Coba alur kerjanya langsung di sini.
              </h2>
              <p className="text-[14px] sm:text-[15px] text-white/80 leading-relaxed">
                Klik setiap langkah untuk melihat bagaimana gambar Anda diolah menjadi file siap produksi.
              </p>
            </div>

            <div className="space-y-2.5">
              {(
                [
                  {
                    step: 1 as const,
                    title: 'Unggah PNG, JPG, WebP, atau GIF',
                    desc: 'Deteksi otomatis gambar pecah, noise, & transparansi.',
                    icon: Upload,
                  },
                  {
                    step: 2 as const,
                    title: 'Atur palet warna & kelembutan sudut',
                    desc: 'Simulasi langsung bagaimana jumlah warna & radius kurva berubah.',
                    icon: Sliders,
                  },
                  {
                    step: 3 as const,
                    title: 'Ekspor siap cetak & cutting',
                    desc: 'Jelajahi kegunaan format SVG, EPS, PDF, DXF, dan PNG.',
                    icon: Download,
                  },
                ] as const
              ).map(({ step, title, desc, icon: Icon }) => {
                const isActive = activeStep === step;
                return (
                  <button
                    key={step}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => setActiveStep(step)}
                    className={`w-full text-left rounded-[20px] p-4 flex items-start gap-3.5 border transition-all duration-200 cursor-pointer ${
                      isActive
                        ? 'bg-white text-ink border-white shadow-[var(--shadow-float)] translate-x-1'
                        : 'bg-white/8 hover:bg-white/14 text-white border-white/15'
                    }`}
                  >
                    <div
                      className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                        isActive
                          ? 'bg-brand-orange text-white'
                          : 'bg-white/15 text-sunbeam-yellow'
                      }`}
                    >
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-mono text-[11px] font-bold ${
                            isActive ? 'text-primary-text' : 'text-sunbeam-yellow'
                          }`}
                        >
                          0{step}
                        </span>
                        <span className="text-[14px] sm:text-[15px] font-bold leading-snug">
                          {title}
                        </span>
                      </div>
                      <p
                        className={`text-[12px] sm:text-[13px] leading-relaxed ${
                          isActive ? 'text-ink-muted' : 'text-white/75'
                        }`}
                      >
                        {desc}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Interactive Live Preview Panel with GSAP Morph Transition */}
          <div className="lg:col-span-7">
            <div
              ref={stepPreviewRef}
              className="bg-surface-1 text-ink rounded-[24px] p-6 sm:p-7 shadow-[var(--shadow-float)] min-h-[340px] flex flex-col justify-between gap-5"
            >
              {activeStep === 1 && (
                <div className="flex-1 flex flex-col justify-between gap-5">
                  <div
                    onDragOver={(e) => {
                      if (e.dataTransfer?.types?.includes('Files')) {
                        e.preventDefault();
                        setMiniDropActive(true);
                      }
                    }}
                    onDragLeave={() => setMiniDropActive(false)}
                    onDrop={(e) => {
                      if (e.dataTransfer?.files?.length) {
                        e.preventDefault();
                        setMiniDropActive(false);
                        const file = e.dataTransfer.files[0];
                        if (file) onDropFile(file);
                      }
                    }}
                    onClick={onTriggerUpload}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onTriggerUpload();
                      }
                    }}
                    className={`flex-1 min-h-[210px] rounded-[20px] border-2 border-dashed flex flex-col items-center justify-center text-center p-6 gap-3 cursor-pointer transition-all ${
                      miniDropActive
                        ? 'border-brand-orange bg-brand-orange-soft scale-[0.98]'
                        : 'border-hairline-strong bg-app hover:border-primary hover:bg-[#f1f6ff]'
                    }`}
                  >
                    <div className="w-12 h-12 rounded-2xl bg-surface-1 border border-hairline flex items-center justify-center text-primary shadow-xs">
                      <Upload className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-[15px] font-bold text-ink">
                        Seret file gambar ke sini atau klik untuk memilih
                      </p>
                      <p className="text-xs text-ink-subtle">
                        PNG, JPG, WebP, GIF · Diproses lokal langsung di browser
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                    <span>Atau langsung muat contoh:</span>
                    <button
                      type="button"
                      onClick={() => onLoadSample('geometric-emblem')}
                      className="font-bold text-primary-text hover:underline cursor-pointer"
                    >
                      Buka Logo Emblem &amp; Badge →
                    </button>
                  </div>
                </div>
              )}

              {activeStep === 2 && (
                <div className="flex-1 flex flex-col justify-between gap-5">
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-5 items-center">
                    <div className="sm:col-span-6 rounded-[20px] overflow-hidden bg-app border border-hairline aspect-square max-h-[230px] mx-auto w-full flex items-center justify-center p-4">
                      <svg viewBox="0 0 180 180" className="w-full h-full">
                        <rect
                          x="18"
                          y="18"
                          width="144"
                          height="144"
                          rx={sandboxCorner}
                          fill={sandboxPalette[sandboxPalette.length - 1]}
                          style={{ transition: 'rx 180ms ease, fill 180ms ease' }}
                        />
                        <circle
                          cx="90"
                          cy="78"
                          r="40"
                          fill={sandboxPalette[0]}
                          style={{ transition: 'fill 180ms ease' }}
                        />
                        <rect
                          x="44"
                          y="108"
                          width="92"
                          height="34"
                          rx={Math.min(17, sandboxCorner / 2)}
                          fill={sandboxPalette[Math.min(1, sandboxPalette.length - 1)]}
                          style={{ transition: 'all 180ms ease' }}
                        />
                        <circle
                          cx="68"
                          cy="74"
                          r="15"
                          fill={sandboxPalette[Math.min(2, sandboxPalette.length - 1)]}
                          style={{ transition: 'fill 180ms ease' }}
                        />
                        <circle
                          cx="112"
                          cy="74"
                          r="15"
                          fill={sandboxPalette[Math.min(3, sandboxPalette.length - 1)]}
                          style={{ transition: 'fill 180ms ease' }}
                        />
                        <polygon
                          points="90,52 97,68 114,68 100,78 105,94 90,84 75,94 80,78 66,68 83,68"
                          fill={sandboxPalette[Math.min(4, sandboxPalette.length - 1)]}
                          style={{ transition: 'fill 180ms ease' }}
                        />
                      </svg>
                    </div>

                    <div className="sm:col-span-6 space-y-5">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-ink">Batas Warna Palet</span>
                          <span className="font-mono font-bold text-primary-text tabular-nums">
                            {sandboxColors} warna
                          </span>
                        </div>
                        <input
                          type="range"
                          min={2}
                          max={6}
                          step={1}
                          value={sandboxColors}
                          aria-label="Simulasi jumlah warna palet"
                          onChange={(e) => setSandboxColors(Number(e.target.value))}
                          className="w-full cursor-pointer"
                        />
                        <div className="flex items-center gap-1.5 pt-1">
                          {sandboxPalette.map((hex) => (
                            <span
                              key={hex}
                              className="w-6 h-6 rounded-full border border-hairline shadow-xs transition-transform hover:scale-110"
                              style={{ backgroundColor: hex }}
                              title={hex}
                            />
                          ))}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-bold text-ink">Radius Sudut Kurva</span>
                          <span className="font-mono font-bold text-primary-text tabular-nums">
                            {sandboxCorner} px
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={64}
                          step={2}
                          value={sandboxCorner}
                          aria-label="Simulasi radius sudut kurva"
                          onChange={(e) => setSandboxCorner(Number(e.target.value))}
                          className="w-full cursor-pointer"
                        />
                        <div className="flex justify-between text-[11px] text-ink-subtle">
                          <span>Tajam</span>
                          <span>Membulat halus</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-hairline pt-4 flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-ink-subtle">
                      Ini hanya simulasi ringan — versi penuh berjalan dengan grafik planar di Studio.
                    </span>
                    <button
                      type="button"
                      onClick={() => onNavigateWorkspace('studio')}
                      className="btn-headspace-primary inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold cursor-pointer"
                    >
                      <span>Buka Editor Penuh</span>
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              )}

              {activeStep === 3 && (
                <div className="flex-1 flex flex-col justify-between gap-5">
                  <div className="space-y-4">
                    <div className="flex flex-wrap gap-1.5">
                      {(['SVG', 'EPS', 'PDF', 'DXF', 'PNG'] as const).map((fmt) => {
                        const active = selectedFormat === fmt;
                        return (
                          <button
                            key={fmt}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setSelectedFormat(fmt)}
                            className={`px-4 py-2 rounded-full font-mono text-xs font-bold border transition-all active:scale-95 cursor-pointer ${
                              active
                                ? 'bg-primary text-white border-primary'
                                : 'bg-app text-ink-muted border-hairline hover:border-hairline-strong hover:text-ink'
                            }`}
                          >
                            .{fmt.toLowerCase()}
                          </button>
                        );
                      })}
                    </div>

                    <div
                      ref={formatCardRef}
                      className="rounded-[20px] bg-app border border-hairline p-5 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <h3 className="text-lg font-bold text-ink">
                            {EXPORT_FORMATS[selectedFormat].title}
                          </h3>
                          <p className="text-xs font-mono text-primary-text mt-0.5">
                            {EXPORT_FORMATS[selectedFormat].ext}
                          </p>
                        </div>
                        <span className="text-xs font-bold text-success bg-[#e4f5ee] px-3 py-1 rounded-full">
                          {EXPORT_FORMATS[selectedFormat].tier}
                        </span>
                      </div>
                      <p className="text-[14px] text-ink-muted leading-relaxed">
                        {EXPORT_FORMATS[selectedFormat].detail}
                      </p>
                      <div className="text-xs text-ink-subtle pt-1 border-t border-hairline">
                        Cocok untuk:{' '}
                        <span className="font-semibold text-ink">
                          {EXPORT_FORMATS[selectedFormat].software}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <img
                        src={featureMascotImg}
                        alt="Pratinjau ilustrasi vektor"
                        referrerPolicy="no-referrer"
                        loading="lazy"
                        className="w-10 h-10 rounded-xl object-cover border border-hairline"
                      />
                      <span className="text-xs text-ink-muted">
                        Tanpa watermark pada semua format ekspor.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onNavigateWorkspace('pricing')}
                      className="btn-headspace-dark inline-flex items-center gap-1.5 px-5 py-2 text-xs font-bold cursor-pointer"
                    >
                      <span>Bandingkan Paket</span>
                      <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Interactive Before/After Portfolio & Honest Proof Section */}
      <PortfolioShowcaseSection
        onOpenPricing={() => onNavigateWorkspace('pricing')}
      />

      {/* Transparent Pricing Preview with Animated Price Counters */}
      <section className="max-w-[1200px] mx-auto px-4 sm:px-6 pb-16 sm:pb-20">
        <div data-reveal className="flex flex-col md:flex-row md:items-end justify-between gap-5 mb-8">
          <div className="space-y-2 max-w-xl">
            <h2 className="text-[28px] sm:text-[36px] font-bold tracking-[-0.025em] leading-[1.15] text-ink">
              Harga jelas, mudah disesuaikan kebutuhan Anda.
            </h2>
            <p className="text-[15px] text-ink-muted">
              Akses seluruh 5 studio produksi dengan satu langganan aktif. Tidak tersedia paket gratis — aktivasi cepat melalui WhatsApp {SUPPORT_WHATSAPP_DISPLAY}.
            </p>
          </div>

          <div
            role="group"
            aria-label="Siklus penagihan"
            className="inline-flex items-center gap-1 p-1 bg-surface-1 border border-hairline rounded-full shrink-0 self-start md:self-auto"
          >
            <button
              type="button"
              aria-pressed={billingCycle === 'monthly'}
              onClick={() => setBillingCycle('monthly')}
              className={`px-4 py-2 text-xs font-bold rounded-full transition-colors cursor-pointer whitespace-nowrap ${
                billingCycle === 'monthly'
                  ? 'bg-ink text-white'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Bulanan
            </button>
            <button
              type="button"
              aria-pressed={billingCycle === 'annual'}
              onClick={() => setBillingCycle('annual')}
              className={`px-4 py-2 text-xs font-bold rounded-full transition-colors cursor-pointer whitespace-nowrap ${
                billingCycle === 'annual'
                  ? 'bg-ink text-white'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Tahunan · Hemat 20%
            </button>
          </div>
        </div>

        <div data-price-grid className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch max-w-[920px] mx-auto">
          {PLAN_ORDER.filter((id) => id !== 'free').map((planId) => {
            const plan = PLANS[planId];
            const monthlyPrice = getDisplayMonthlyPrice(plan, billingCycle);
            const annualSavings = getAnnualSavingsIdr(plan);
            const isHighlighted = Boolean(plan.highlighted);

            return (
              <article
                key={plan.id}
                data-price-card
                className={`flex flex-col rounded-[24px] p-6 sm:p-7 border transition-all duration-200 hover:-translate-y-1.5 ${
                  isHighlighted
                    ? 'bg-surface-1 border-2 border-primary shadow-[var(--shadow-card)]'
                    : 'bg-surface-1 border-hairline hover:shadow-[var(--shadow-card)]'
                }`}
              >
                <div className="space-y-1.5 pb-5 border-b border-hairline">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-medium text-ink-subtle">
                      {plan.audience}
                    </span>
                    {isHighlighted && (
                      <span className="font-bold text-primary-text">
                        Paling populer
                      </span>
                    )}
                  </div>
                  <h3 className="text-2xl font-bold tracking-[-0.02em] text-ink">
                    {plan.name}
                  </h3>
                  <p className="text-[13px] text-ink-muted leading-relaxed min-h-[40px]">
                    {plan.description}
                  </p>
                </div>

                <div className="py-5 border-b border-hairline space-y-1">
                  <div className="flex items-baseline gap-1.5">
                    <AnimatedIdr
                      value={monthlyPrice}
                      className="font-mono text-3xl font-bold tabular-nums text-ink"
                    />
                    <span className="text-xs font-medium text-ink-subtle">
                      / bulan
                    </span>
                  </div>
                  <p className="text-xs text-ink-subtle font-mono tabular-nums min-h-[18px]">
                    {billingCycle === 'annual'
                      ? `${formatIdr(plan.annualPriceIdr)}/thn · hemat ${formatIdr(annualSavings)}`
                      : `Hemat ${formatIdr(annualSavings)} jika tahunan`}
                  </p>
                </div>

                <ul className="py-5 space-y-2.5 flex-1">
                  {plan.features.slice(0, 6).map((feat) => (
                    <li
                      key={feat}
                      className="flex items-start gap-2.5 text-[13px] text-ink-muted leading-relaxed"
                    >
                      <Check
                        className="w-4 h-4 text-success shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>

                <button
                  type="button"
                  onClick={() => onNavigateWorkspace('pricing')}
                  className={`w-full py-3 px-5 text-sm font-bold cursor-pointer inline-flex items-center justify-center gap-1.5 ${
                    isHighlighted
                      ? 'btn-headspace-primary'
                      : 'btn-headspace-dark'
                  }`}
                >
                  <span>{plan.ctaLabel}</span>
                </button>
              </article>
            );
          })}
        </div>

        <div className="mt-6 text-center text-[13px] text-ink-muted flex flex-wrap items-center justify-center gap-2">
          <span>Mau langganan sekarang atau tanya kecocokan paket?</span>
          <a
            href={buildWhatsAppUrl(
              'Halo Admin Naysoft Studio, saya ingin bertanya tentang langganan paket Pro/Studio.'
            )}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 font-bold text-[#0e723c] hover:underline"
          >
            <MessageCircle className="w-4 h-4" aria-hidden="true" />
            <span>Chat WhatsApp {SUPPORT_WHATSAPP_DISPLAY}</span>
          </a>
        </div>
      </section>

      {/* Quiet Objection-Handling FAQ */}
      <section className="max-w-[820px] mx-auto px-4 sm:px-6 pb-16 sm:pb-20">
        <div data-reveal className="text-center mb-8 space-y-2">
          <h2 className="text-[28px] sm:text-[34px] font-bold tracking-[-0.025em] text-ink">
            Pertanyaan yang sering ditanyakan
          </h2>
          <p className="text-[15px] text-ink-muted">
            Semua hal penting sebelum Anda mulai berlangganan atau mengunggah desain klien.
          </p>
        </div>

        <div data-faq-list className="divide-y divide-hairline border-y border-hairline">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q} data-faq-item>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  className="w-full py-5 flex items-center justify-between gap-4 text-left cursor-pointer group"
                >
                  <span className="text-[15px] sm:text-base font-bold text-ink group-hover:text-primary-text transition-colors">
                    {item.q}
                  </span>
                  <ChevronDown
                    className={`w-5 h-5 text-ink-subtle shrink-0 transition-transform duration-200 ${
                      isOpen ? 'rotate-180 text-ink' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                {isOpen && (
                  <p className="faq-reveal pb-5 text-[14px] sm:text-[15px] text-ink-muted leading-[1.65] max-w-[66ch]">
                    {item.a}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Closing Conversion Band with Floating Shapes & Magnetic Button */}
      <section className="max-w-[1200px] mx-auto px-4 sm:px-6 pb-16 sm:pb-20">
        <div
          data-closing-band
          className="relative overflow-hidden bg-surface-2 border border-hairline rounded-[32px] px-6 py-12 sm:px-12 sm:py-16 text-center space-y-5"
        >
          <span
            data-float
            aria-hidden="true"
            className="hidden sm:block pointer-events-none absolute top-8 left-12 w-9 h-9 rounded-full bg-brand-orange/35"
          />
          <span
            data-float
            aria-hidden="true"
            className="hidden sm:block pointer-events-none absolute bottom-8 right-14 w-11 h-11 rounded-full bg-sunbeam-yellow/55"
          />

          <h2 className="relative z-10 text-[28px] sm:text-[38px] font-bold tracking-[-0.025em] leading-[1.15] text-ink max-w-2xl mx-auto">
            Siap mengubah desain berikutnya jadi vektor bersih?
          </h2>
          <p className="relative z-10 text-[15px] sm:text-base text-ink-muted max-w-xl mx-auto">
            Mulai langsung dari browser Anda tanpa instalasi. Dikelola langsung oleh{' '}
            <span className="font-semibold text-ink">Sofyan Cititex Jember</span>.
          </p>
          <div className="relative z-10 flex flex-wrap items-center justify-center gap-3 pt-1">
            <MagneticButton
              type="button"
              onClick={onTriggerUpload}
              className="btn-headspace-primary inline-flex items-center justify-center gap-2 px-7 py-3.5 text-[15px] font-bold cursor-pointer"
            >
              <Upload className="w-4 h-4" aria-hidden="true" />
              <span>Unggah Gambar Sekarang</span>
            </MagneticButton>
            <a
              href={buildWhatsAppUrl(
                'Halo Admin Naysoft Studio, saya ingin berlangganan / konsultasi paket.'
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-sm font-bold text-[#0e723c] hover:underline px-3 py-2"
            >
              <MessageCircle className="w-4 h-4" aria-hidden="true" />
              <span>WhatsApp {SUPPORT_WHATSAPP_DISPLAY}</span>
            </a>
            <button
              type="button"
              onClick={() => onOpenLegal('privacy')}
              className="text-sm font-bold text-ink-muted hover:text-ink underline underline-offset-4 cursor-pointer px-3 py-2"
            >
              Baca Kebijakan Privasi
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
