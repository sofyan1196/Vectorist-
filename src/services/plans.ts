export type PlanId = 'free' | 'pro' | 'studio';
export type BillingCycle = 'monthly' | 'annual';
export type CreditAction =
  | 'ai_analyze'
  | 'ml_segment'
  | 'ml_upscale'
  | 'ml_remove_bg'
  | 'ml_restore_face'
  | 'ml_scribble'
  | 'ml_image_to_3d';

export interface PlanDefinition {
  id: PlanId;
  name: string;
  audience: string;
  description: string;
  monthlyPriceIdr: number;
  annualPriceIdr: number;
  monthlyCredits: number;
  maxCloudHistory: number;
  maxBatchFiles: number;
  maxSeats: number;
  gpuPriority: string;
  exportFormats: string;
  commercialUse: boolean;
  supportLabel: string;
  highlighted?: boolean;
  ctaLabel: string;
  features: string[];
}

export interface UserSubscriptionRecord {
  ownerId: string;
  plan: PlanId;
  billingCycle: BillingCycle;
  status: 'active' | 'cancelled';
  creditsRemaining: number;
  creditsLimit: number;
  periodStartMs: number;
  updatedAtMs: number;
}

export interface CreditUsageEventRecord {
  id: string;
  ownerId: string;
  action: CreditAction;
  cost: number;
  label: string;
  createdAtMs: number;
}

export interface UpgradeRequestRecord {
  id: string;
  ownerId: string;
  requestedPlan: 'pro' | 'studio';
  billingCycle: BillingCycle;
  note: string;
  status: 'pending' | 'reviewed';
  createdAtMs: number;
}

export const FREE_STARTER_CREDITS = 10;
export const MAX_USAGE_LABEL_LENGTH = 80;
export const MAX_UPGRADE_NOTE_LENGTH = 240;

export const CREDIT_COSTS: Record<CreditAction, number> = {
  ai_analyze: 1,
  ml_segment: 1,
  ml_upscale: 2,
  ml_remove_bg: 1,
  ml_restore_face: 2,
  ml_scribble: 2,
  ml_image_to_3d: 3,
};

export const CREDIT_ACTION_LABELS: Record<CreditAction, string> = {
  ai_analyze: 'Analisis AI Vision',
  ml_segment: 'Segmentasi ML',
  ml_upscale: 'Upscale GPU Real-ESRGAN',
  ml_remove_bg: 'Hapus Background AI',
  ml_restore_face: 'Restorasi Foto & Wajah AI',
  ml_scribble: 'Sketsa ke Realistis AI',
  ml_image_to_3d: 'Foto ke Model 3D AI',
};

export const PLANS: Record<PlanId, PlanDefinition> = {
  free: {
    id: 'free',
    name: 'Gratis',
    audience: 'Untuk mencoba alur kerja',
    description:
      'Semua alat lokal tetap gratis tanpa batas, ditambah kuota kredit bulanan untuk mencoba AI Vision dan GPU.',
    monthlyPriceIdr: 0,
    annualPriceIdr: 0,
    monthlyCredits: FREE_STARTER_CREDITS,
    maxCloudHistory: 5,
    maxBatchFiles: 3,
    maxSeats: 1,
    gpuPriority: 'Standar',
    exportFormats: 'SVG, PNG',
    commercialUse: false,
    supportLabel: 'Dokumentasi',
    ctaLabel: 'Paket Aktif',
    features: [
      '10 kredit / bulan untuk AI Vision & GPU',
      'Trace Vector & Upscale Lokal tanpa batas',
      'Proses Massal (Batch → ZIP) hingga 3 file',
      '5 riwayat cloud tersimpan',
      'Ekspor SVG & PNG standar',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    audience: 'Untuk desainer & percetakan',
    description:
      'Dirancang untuk kebutuhan sablon, stiker, dan produksi harian dengan kredit GPU dan ekspor vektor lengkap.',
    monthlyPriceIdr: 49_000,
    annualPriceIdr: 470_000,
    monthlyCredits: 150,
    maxCloudHistory: 100,
    maxBatchFiles: 15,
    maxSeats: 1,
    gpuPriority: 'Prioritas',
    exportFormats: 'SVG, EPS, PDF, DXF',
    commercialUse: true,
    supportLabel: 'Email (1×24 jam)',
    highlighted: true,
    ctaLabel: 'Pilih Pro',
    features: [
      '150 kredit / bulan untuk AI Vision & GPU',
      'Proses Massal (Batch → ZIP) hingga 15 file',
      'Upscale GPU Real-ESRGAN 2× / 4× prioritas',
      '100 riwayat cloud tersimpan',
      'Ekspor penuh SVG, EPS, PDF & DXF CAD',
      'Lisensi penggunaan komersial',
    ],
  },
  studio: {
    id: 'studio',
    name: 'Studio',
    audience: 'Untuk tim & produksi tinggi',
    description:
      'Kapasitas kredit besar untuk biro desain, konveksi, dan agensi dengan banyak berkas produksi tiap bulan.',
    monthlyPriceIdr: 149_000,
    annualPriceIdr: 1_430_000,
    monthlyCredits: 600,
    maxCloudHistory: 500,
    maxBatchFiles: 50,
    maxSeats: 3,
    gpuPriority: 'Tertinggi',
    exportFormats: 'SVG, EPS, PDF, DXF',
    commercialUse: true,
    supportLabel: 'WhatsApp & Email prioritas',
    ctaLabel: 'Pilih Studio',
    features: [
      '600 kredit / bulan untuk AI Vision & GPU',
      'Proses Massal (Batch → ZIP) hingga 50 file',
      'Antrean GPU prioritas tertinggi',
      '500 riwayat cloud tersimpan',
      'Hingga 3 kursi anggota tim',
      'Dukungan langsung WhatsApp & Email',
    ],
  },
};

export const PLAN_ORDER: PlanId[] = ['free', 'pro', 'studio'];

export function getPlanDefinition(planId: PlanId | string | undefined | null): PlanDefinition {
  if (planId === 'pro') return PLANS.pro;
  if (planId === 'studio') return PLANS.studio;
  return PLANS.free;
}

export function getDisplayMonthlyPrice(plan: PlanDefinition, cycle: BillingCycle): number {
  if (plan.monthlyPriceIdr === 0) return 0;
  if (cycle === 'annual') {
    return Math.round(plan.annualPriceIdr / 12);
  }
  return plan.monthlyPriceIdr;
}

export function getAnnualSavingsIdr(plan: PlanDefinition): number {
  if (plan.monthlyPriceIdr === 0) return 0;
  return Math.max(0, plan.monthlyPriceIdr * 12 - plan.annualPriceIdr);
}

export function formatIdr(amount: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(amount) ? amount : 0));
  if (safe === 0) return 'Rp0';
  return `Rp${safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;
}

export function getCreditCost(action: CreditAction): number {
  return CREDIT_COSTS[action];
}

export function hasEnoughCredits(
  subscription: Pick<UserSubscriptionRecord, 'creditsRemaining'> | null | undefined,
  action: CreditAction
): boolean {
  if (!subscription) return false;
  return subscription.creditsRemaining >= CREDIT_COSTS[action];
}

export function computeRemainingAfterSpend(
  creditsRemaining: number,
  action: CreditAction
): number | null {
  const cost = CREDIT_COSTS[action];
  const current = Math.floor(Number.isFinite(creditsRemaining) ? creditsRemaining : 0);
  if (current < cost) return null;
  return current - cost;
}

export function getCloudHistoryLimit(planId: PlanId | undefined | null): number {
  return getPlanDefinition(planId).maxCloudHistory;
}

export function clampUsageLabel(raw: string, fallbackAction: CreditAction): string {
  const clean = raw.replace(/[\r\n\t]+/g, ' ').trim();
  const base = clean || CREDIT_ACTION_LABELS[fallbackAction];
  return base.slice(0, MAX_USAGE_LABEL_LENGTH);
}

export function clampUpgradeNote(raw: string): string {
  return raw.replace(/\r\n/g, '\n').trim().slice(0, MAX_UPGRADE_NOTE_LENGTH);
}

export function getCreditUsagePercent(
  subscription: Pick<UserSubscriptionRecord, 'creditsRemaining' | 'creditsLimit'> | null | undefined
): number {
  if (!subscription || subscription.creditsLimit <= 0) return 0;
  const ratio = (subscription.creditsRemaining / subscription.creditsLimit) * 100;
  return Math.max(0, Math.min(100, Math.round(ratio)));
}
