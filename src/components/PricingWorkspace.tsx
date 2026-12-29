import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  CreditCard,
  ExternalLink,
  LogIn,
  MessageCircle,
  X,
} from 'lucide-react';
import {
  buildPlanOrderWhatsAppUrl,
  SUPPORT_WHATSAPP_DISPLAY,
} from '../utils/contact';
import { getFirebaseAuthHeaders } from '../services/authToken';
import type { EffectiveEntitlement } from '../services/accessGrants';
import type { LegalTab } from './LegalWorkspace';
import { ReferralCard } from './ReferralCard';
import {
  BillingCycle,
  CREDIT_ACTION_LABELS,
  CREDIT_COSTS,
  CreditUsageEventRecord,
  formatIdr,
  getAnnualSavingsIdr,
  getCreditUsagePercent,
  getDisplayMonthlyPrice,
  getPlanDefinition,
  MAX_UPGRADE_NOTE_LENGTH,
  PLAN_ORDER,
  PlanId,
  PLANS,
  UpgradeRequestRecord,
  UserSubscriptionRecord,
} from '../services/plans';

interface PricingWorkspaceProps {
  isSignedIn: boolean;
  loadingBilling: boolean;
  billingError: string | null;
  subscription: UserSubscriptionRecord | null;
  entitlement?: EffectiveEntitlement | null;
  usageEvents: CreditUsageEventRecord[];
  upgradeRequests: UpgradeRequestRecord[];
  onSignIn: () => void;
  onActivateFreePlan: () => Promise<void>;
  onSubmitUpgradeRequest: (params: {
    requestedPlan: 'pro' | 'studio';
    billingCycle: BillingCycle;
    note: string;
  }) => Promise<UpgradeRequestRecord | null>;
  onNavigateWorkspace: (workspace: 'studio' | 'upscale') => void;
  onOpenLegal?: (tab: LegalTab) => void;
}

function formatDateTimeId(ms: number): string {
  try {
    return new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '-';
  }
}

export const PricingWorkspace: React.FC<PricingWorkspaceProps> = ({
  isSignedIn,
  loadingBilling,
  billingError,
  subscription,
  entitlement = null,
  usageEvents,
  upgradeRequests,
  onSignIn,
  onActivateFreePlan,
  onSubmitUpgradeRequest,
  onNavigateWorkspace,
  onOpenLegal,
}) => {
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [selectedPaidPlan, setSelectedPaidPlan] = useState<'pro' | 'studio' | null>(null);
  const [upgradeNote, setUpgradeNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedRequest, setSubmittedRequest] = useState<UpgradeRequestRecord | null>(null);
  const [activatingFree, setActivatingFree] = useState(false);
  const [gatewayStatus, setGatewayStatus] = useState<{
    configured: boolean;
    mode: 'sandbox' | 'production' | null;
  }>({ configured: false, mode: null });
  const [checkoutUrl, setCheckoutUrl] = useState<string | null>(null);
  const [checkoutOrderId, setCheckoutOrderId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/billing/status', { headers: { Accept: 'application/json' } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { configured?: boolean; mode?: 'sandbox' | 'production' | null } | null) => {
        if (!cancelled && data) {
          setGatewayStatus({
            configured: Boolean(data.configured),
            mode: data.mode ?? null,
          });
        }
      })
      .catch(() => {
        // Leave gatewayStatus as unconfigured fallback
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const activePlan = useMemo(
    () => getPlanDefinition(subscription?.plan),
    [subscription?.plan]
  );

  const remainingPct = useMemo(
    () => getCreditUsagePercent(subscription),
    [subscription]
  );

  const latestPendingForPlan = useMemo(() => {
    const map: Partial<Record<'pro' | 'studio', UpgradeRequestRecord>> = {};
    for (const req of upgradeRequests) {
      if (req.status === 'pending' && !map[req.requestedPlan]) {
        map[req.requestedPlan] = req;
      }
    }
    return map;
  }, [upgradeRequests]);

  const handlePlanAction = async (planId: PlanId) => {
    setSubmitError(null);
    setSubmittedRequest(null);

    if (planId === 'free') {
      if (!isSignedIn) {
        onSignIn();
        return;
      }
      if (!subscription) {
        setActivatingFree(true);
        try {
          await onActivateFreePlan();
        } finally {
          setActivatingFree(false);
        }
        return;
      }
      onNavigateWorkspace('studio');
      return;
    }

    if (!isSignedIn) {
      onSignIn();
      return;
    }
    setUpgradeNote('');
    setCheckoutUrl(null);
    setCheckoutOrderId(null);
    setSelectedPaidPlan(planId);
  };

  const handleStartMidtransCheckout = async () => {
    if (!selectedPaidPlan || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...authHeaders,
        },
        body: JSON.stringify({
          requestedPlan: selectedPaidPlan,
          billingCycle,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        redirectUrl?: string;
        orderId?: string;
        error?: string;
      };
      if (!res.ok || !data.redirectUrl) {
        setSubmitError(
          data.error ?? 'Gagal menyiapkan tautan pembayaran. Silakan coba lagi.'
        );
        return;
      }
      setCheckoutUrl(data.redirectUrl);
      setCheckoutOrderId(data.orderId ?? null);
    } catch {
      setSubmitError('Gagal terhubung ke layanan pembayaran.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmUpgradeRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPaidPlan || submitting) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const created = await onSubmitUpgradeRequest({
        requestedPlan: selectedPaidPlan,
        billingCycle,
        note: upgradeNote,
      });
      if (created) {
        setSubmittedRequest(created);
        setUpgradeNote('');
      } else {
        setSubmitError('Gagal menyimpan permintaan upgrade. Silakan coba lagi.');
      }
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Gagal menyimpan permintaan upgrade. Silakan coba lagi.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const selectedPlanDef = selectedPaidPlan ? PLANS[selectedPaidPlan] : null;

  return (
    <section
      id="pricing"
      aria-label="Paket dan Kredit"
      className="max-w-[1200px] mx-auto px-4 sm:px-6 pt-6 pb-16 space-y-7"
    >
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-5 border-b border-hairline pb-5">
        <div className="space-y-3 max-w-2xl">
          <p className="text-xs font-medium text-ink-subtle">
            Paket &amp; Kuota Kredit · Naysoft Studio
          </p>
          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-ink text-balance">
            Pilih paket untuk membuka seluruh studio Naysoft
          </h1>
          <p className="text-sm sm:text-base text-ink-muted leading-relaxed">
            Setiap akun memerlukan langganan aktif (<strong>Pro</strong> atau <strong>Studio</strong>) untuk menggunakan Trace Vector, Upscale, Batch ZIP, AI Foto, dan Studio 3D. Tidak tersedia paket gratis. Kredit dipakai untuk AI Vision ({CREDIT_COSTS.ai_analyze} kr), Segmentasi ML ({CREDIT_COSTS.ml_segment} kr), Hapus BG AI ({CREDIT_COSTS.ml_remove_bg} kr), Upscale GPU ({CREDIT_COSTS.ml_upscale} kr), Restorasi Wajah ({CREDIT_COSTS.ml_restore_face} kr), Sketsa AI ({CREDIT_COSTS.ml_scribble} kr), dan TripoSR 3D ({CREDIT_COSTS.ml_image_to_3d} kr).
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
            className={`px-4 py-2 text-xs font-bold rounded-full transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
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
            className={`px-4 py-2 text-xs font-bold rounded-full transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
              billingCycle === 'annual'
                ? 'bg-ink text-white'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Tahunan · Hemat 20%
          </button>
        </div>
      </div>

      {/* Status Paket & Kredit Pengguna */}
      <div className="bg-surface-1 border border-hairline rounded-xl p-5 sm:p-6">
        {!isSignedIn ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-ink">
                Langganan diperlukan sebelum menggunakan studio
              </h2>
              <p className="text-xs text-ink-muted leading-relaxed">
                Masuk dengan akun Google atau pilih paket Pro / Studio lalu konfirmasi melalui WhatsApp {SUPPORT_WHATSAPP_DISPLAY} untuk aktivasi cepat.
              </p>
            </div>
            <button
              type="button"
              onClick={onSignIn}
              className="btn-headspace-dark inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Masuk dengan Google</span>
            </button>
          </div>
        ) : loadingBilling ? (
          <div className="space-y-3 animate-pulse" aria-busy="true">
            <div className="h-4 w-48 bg-surface-2 rounded" />
            <div className="h-2.5 w-full bg-surface-2 rounded" />
            <div className="h-3 w-64 bg-surface-2 rounded" />
          </div>
        ) : billingError ? (
          <div className="text-xs text-danger" role="alert">
            {billingError}
          </div>
        ) : subscription ? (
          <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_280px] gap-6 items-center">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-subtle">
                <span className="font-semibold text-ink">
                  {entitlement?.badgeLabel
                    ? entitlement.badgeLabel
                    : `Paket ${activePlan.name}`}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {entitlement?.isUnlimited
                    ? 'Tanpa batas kredit'
                    : subscription.billingCycle === 'annual'
                      ? 'Tahunan'
                      : 'Bulanan'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  Maks{' '}
                  {(entitlement?.maxCloudHistory ?? activePlan.maxCloudHistory).toLocaleString(
                    'id-ID'
                  )}{' '}
                  riwayat cloud
                </span>
              </div>
              {entitlement?.isUnlimited ? (
                <>
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono text-2xl font-semibold text-primary-text">
                      Unlimited
                    </span>
                    <span className="text-xs text-ink-muted">
                      kredit AI Vision, Segmentasi ML &amp; GPU aktif
                    </span>
                  </div>
                  <p className="text-xs text-ink-muted leading-relaxed">
                    {entitlement.isOwner
                      ? 'Akun pemilik tidak dikenai pemotongan kredit untuk semua fitur AI maupun GPU.'
                      : 'Akun Anda mendapatkan akses VIP Unlimited dari pemilik aplikasi.'}
                  </p>
                </>
              ) : (
                <>
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono text-2xl font-semibold tabular-nums text-ink">
                      {subscription.creditsRemaining}
                    </span>
                    <span className="text-xs text-ink-muted font-mono tabular-nums">
                      / {subscription.creditsLimit} kredit tersisa
                    </span>
                  </div>
                  <div
                    className="w-full h-2 bg-surface-2 rounded-full overflow-hidden"
                    role="progressbar"
                    aria-valuenow={subscription.creditsRemaining}
                    aria-valuemin={0}
                    aria-valuemax={subscription.creditsLimit}
                    aria-label="Sisa kredit"
                  >
                    <div
                      className={`h-full transition-transform origin-left duration-200 ${
                        subscription.creditsRemaining === 0
                          ? 'bg-danger'
                          : subscription.creditsRemaining <= 2
                            ? 'bg-warning'
                            : 'bg-primary'
                      }`}
                      style={{ width: `${remainingPct}%` }}
                    />
                  </div>
                  {subscription.creditsRemaining === 0 && (
                    <p className="text-xs text-warning">
                      Kredit AI &amp; GPU bulan ini habis. Hubungi WhatsApp {SUPPORT_WHATSAPP_DISPLAY} jika Anda membutuhkan tambahan kuota atau upgrade ke Studio.
                    </p>
                  )}
                </>
              )}
            </div>

            <div className="flex flex-col gap-2 text-xs">
              <div className="flex items-center justify-between text-ink-muted">
                <span>AI Vision</span>
                <span className="font-mono tabular-nums text-ink">
                  {CREDIT_COSTS.ai_analyze} kredit
                </span>
              </div>
              <div className="flex items-center justify-between text-ink-muted">
                <span>Segmentasi ML</span>
                <span className="font-mono tabular-nums text-ink">
                  {CREDIT_COSTS.ml_segment} kredit
                </span>
              </div>
              <div className="flex items-center justify-between text-ink-muted">
                <span>Hapus Background AI (BiRefNet)</span>
                <span className="font-mono tabular-nums text-ink">
                  {CREDIT_COSTS.ml_remove_bg} kredit
                </span>
              </div>
              <div className="flex items-center justify-between text-ink-muted">
                <span>Upscale GPU Real-ESRGAN</span>
                <span className="font-mono tabular-nums text-ink">
                  {CREDIT_COSTS.ml_upscale} kredit
                </span>
              </div>
              <div className="flex items-center justify-between text-ink-muted">
                <span>Restorasi Wajah AI (GFPGAN/CF)</span>
                <span className="font-mono tabular-nums text-ink">
                  {CREDIT_COSTS.ml_restore_face} kredit
                </span>
              </div>
              <div className="flex items-center justify-between text-ink-muted">
                <span>Sketsa → Konsep AI (ControlNet)</span>
                <span className="font-mono tabular-nums text-ink">
                  {CREDIT_COSTS.ml_scribble} kredit
                </span>
              </div>
              <div className="flex items-center justify-between text-ink-muted">
                <span>Foto → Model 3D AI (TripoSR)</span>
                <span className="font-mono tabular-nums text-ink">
                  {CREDIT_COSTS.ml_image_to_3d} kredit
                </span>
              </div>
              <div className="flex items-center justify-between text-ink-muted pt-1 border-t border-hairline">
                <span>Trace Vector &amp; Semua Alat Lokal</span>
                <span className="font-mono tabular-nums text-success">
                  0 kredit
                </span>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-sm font-bold text-ink">
                Akun belum memiliki paket berlangganan aktif
              </h2>
              <p className="text-xs text-ink-muted">
                Pilih paket Pro ({formatIdr(PLANS.pro.monthlyPriceIdr)}/bln) atau Studio ({formatIdr(PLANS.studio.monthlyPriceIdr)}/bln) lalu hubungi WhatsApp {SUPPORT_WHATSAPP_DISPLAY} untuk mengaktifkan akses studio.
              </p>
            </div>
            <a
              href={buildPlanOrderWhatsAppUrl({
                planName: 'Pro',
                billingCycle,
                priceLabel:
                  billingCycle === 'annual'
                    ? `${formatIdr(PLANS.pro.annualPriceIdr)}/tahun`
                    : `${formatIdr(PLANS.pro.monthlyPriceIdr)}/bulan`,
              })}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 bg-[#128c4a] hover:bg-[#0e723c] text-white text-xs font-bold rounded-full transition-colors whitespace-nowrap shrink-0"
            >
              <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Aktivasi via WhatsApp</span>
            </a>
          </div>
        )}
      </div>

      {/* 2-Column Paid Plan Cards (no free tier) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-stretch max-w-[920px] mx-auto">
        {PLAN_ORDER.filter((id) => id !== 'free').map((planId) => {
          const plan = PLANS[planId];
          const monthlyPrice = getDisplayMonthlyPrice(plan, billingCycle);
          const annualSavings = getAnnualSavingsIdr(plan);
          const isCurrent = isSignedIn && subscription?.plan === planId;
          const pendingReq =
            planId === 'pro' || planId === 'studio'
              ? latestPendingForPlan[planId]
              : undefined;

          return (
            <article
              key={plan.id}
              className={`flex flex-col bg-surface-1 rounded-[24px] p-6 border ${
                plan.highlighted
                  ? 'border-2 border-primary shadow-[var(--shadow-card)]'
                  : 'border-hairline'
              }`}
            >
              <div className="space-y-1.5 pb-4 border-b border-hairline">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-ink-subtle">
                    {plan.audience}
                  </span>
                  {plan.highlighted && (
                    <span className="text-xs font-medium text-primary-text">
                      Pilihan utama
                    </span>
                  )}
                </div>
                <h2 className="text-xl font-semibold text-ink">{plan.name}</h2>
                <p className="text-xs text-ink-muted leading-relaxed min-h-[36px]">
                  {plan.description}
                </p>
              </div>

              <div className="py-4 border-b border-hairline space-y-1">
                <div className="flex items-baseline gap-1.5">
                  <span className="font-mono text-3xl font-semibold tabular-nums text-ink">
                    {formatIdr(monthlyPrice)}
                  </span>
                  <span className="text-xs text-ink-subtle">/ bulan</span>
                </div>
                <p className="text-xs text-ink-subtle min-h-[18px] font-mono tabular-nums">
                  {billingCycle === 'annual'
                    ? `${formatIdr(plan.annualPriceIdr)}/thn · hemat ${formatIdr(annualSavings)}`
                    : `Hemat ${formatIdr(annualSavings)} jika tahunan`}
                </p>
              </div>

              <ul className="py-4 space-y-2 flex-1">
                {plan.features.map((feat) => (
                  <li
                    key={feat}
                    className="flex items-start gap-2.5 text-xs text-ink-muted leading-relaxed"
                  >
                    <Check
                      className="w-3.5 h-3.5 text-success shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>

              <div className="pt-2 space-y-2">
                {isCurrent ? (
                  <button
                    type="button"
                    onClick={() => onNavigateWorkspace('studio')}
                    className="w-full py-2.5 px-4 bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-ink text-xs font-semibold rounded-lg transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
                  >
                    <span>Paket Aktif · Buka Studio</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handlePlanAction(plan.id)}
                    className={`w-full py-3 px-4 text-xs font-bold rounded-full transition-colors cursor-pointer inline-flex items-center justify-center gap-1.5 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                      plan.highlighted
                        ? 'btn-headspace-primary'
                        : 'btn-headspace-dark'
                    }`}
                  >
                    <span>
                      {pendingReq
                        ? `Permintaan Terkirim (${pendingReq.requestedPlan === 'pro' ? 'Pro' : 'Studio'})`
                        : plan.ctaLabel}
                    </span>
                  </button>
                )}
                <p className="text-[11px] text-ink-subtle text-center min-h-[16px]">
                  {gatewayStatus.configured
                    ? `Pembayaran Midtrans (${gatewayStatus.mode === 'production' ? 'Aktif' : 'Sandbox'})`
                    : `Langganan via WhatsApp · ${SUPPORT_WHATSAPP_DISPLAY}`}
                </p>
              </div>
            </article>
          );
        })}
      </div>

      {/* Comparison Table */}
      <div className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold text-ink">
            Perbandingan Batas &amp; Fitur
          </h2>
          <p className="text-xs text-ink-muted">
            Semua batas angka diterapkan transparan agar biaya produksi desain mudah diperkirakan.
          </p>
        </div>

        <div className="bg-surface-1 border border-hairline rounded-xl overflow-x-auto">
          <table className="w-full min-w-[560px] text-xs border-collapse">
            <thead>
              <tr className="border-b border-hairline text-ink-subtle">
                <th className="text-left font-medium px-5 py-3">Fitur / Batas</th>
                <th className="text-right font-medium px-5 py-3 text-primary-text">Pro</th>
                <th className="text-right font-medium px-5 py-3">Studio</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              <tr className="hover:bg-surface-2/40 transition-colors">
                <td className="px-5 py-3 text-ink">Akses 5 studio (Vector, Upscale, Batch, AI Foto, 3D)</td>
                <td className="px-5 py-3 text-right text-ink">Penuh</td>
                <td className="px-5 py-3 text-right text-ink">Penuh</td>
              </tr>
              <tr className="hover:bg-surface-2/40 transition-colors">
                <td className="px-5 py-3 text-ink">Kredit AI &amp; GPU per bulan</td>
                <td className="px-5 py-3 text-right font-mono tabular-nums text-ink">150</td>
                <td className="px-5 py-3 text-right font-mono tabular-nums text-ink">600</td>
              </tr>
              <tr className="hover:bg-surface-2/40 transition-colors">
                <td className="px-5 py-3 text-ink">Trace Vector &amp; Upscale Lokal</td>
                <td className="px-5 py-3 text-right text-ink">Tanpa batas</td>
                <td className="px-5 py-3 text-right text-ink">Tanpa batas</td>
              </tr>
              <tr className="hover:bg-surface-2/40 transition-colors">
                <td className="px-5 py-3 text-ink">Proses Massal (Batch → ZIP)</td>
                <td className="px-5 py-3 text-right font-mono tabular-nums text-ink">15 file</td>
                <td className="px-5 py-3 text-right font-mono tabular-nums text-ink">50 file</td>
              </tr>
              <tr className="hover:bg-surface-2/40 transition-colors">
                <td className="px-5 py-3 text-ink">Riwayat cloud tersimpan</td>
                <td className="px-5 py-3 text-right font-mono tabular-nums text-ink">100 berkas</td>
                <td className="px-5 py-3 text-right font-mono tabular-nums text-ink">500 berkas</td>
              </tr>
              <tr className="hover:bg-surface-2/40 transition-colors">
                <td className="px-5 py-3 text-ink">Prioritas GPU Real-ESRGAN</td>
                <td className="px-5 py-3 text-right text-ink">Prioritas</td>
                <td className="px-5 py-3 text-right text-ink">Tertinggi</td>
              </tr>
              <tr className="hover:bg-surface-2/40 transition-colors">
                <td className="px-5 py-3 text-ink">Format ekspor</td>
                <td className="px-5 py-3 text-right text-ink">SVG, EPS, PDF, DXF</td>
                <td className="px-5 py-3 text-right text-ink">SVG, EPS, PDF, DXF</td>
              </tr>
              <tr className="hover:bg-surface-2/40 transition-colors">
                <td className="px-5 py-3 text-ink">Lisensi penggunaan komersial</td>
                <td className="px-5 py-3 text-right text-ink">Komersial</td>
                <td className="px-5 py-3 text-right text-ink">Komersial</td>
              </tr>
              <tr className="hover:bg-surface-2/40 transition-colors">
                <td className="px-5 py-3 text-ink">Jumlah anggota tim</td>
                <td className="px-5 py-3 text-right font-mono tabular-nums text-ink">1 kursi</td>
                <td className="px-5 py-3 text-right font-mono tabular-nums text-ink">3 kursi</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Program Ajak Teman / Referral */}
      <ReferralCard isSignedIn={isSignedIn} onSignIn={onSignIn} />

      {/* Riwayat Pemakaian Kredit (Signed In) */}
      {isSignedIn && (
        <div className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold text-ink">
              Riwayat Pemakaian Kredit
            </h2>
            <p className="text-xs text-ink-muted">
              Setiap pemotongan kredit dicatat otomatis setelah layanan AI atau GPU selesai berhasil.
            </p>
          </div>

          <div className="bg-surface-1 border border-hairline rounded-xl overflow-hidden">
            {loadingBilling ? (
              <div className="p-5 space-y-3 animate-pulse">
                <div className="h-4 w-full bg-surface-2 rounded" />
                <div className="h-4 w-5/6 bg-surface-2 rounded" />
              </div>
            ) : usageEvents.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <p className="text-xs text-ink-muted">
                  Belum ada pemakaian kredit pada akun ini.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigateWorkspace('studio')}
                    className="px-3.5 py-2 bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-ink text-xs font-medium rounded-lg cursor-pointer transition-colors"
                  >
                    Buka Trace Vector
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateWorkspace('upscale')}
                    className="px-3.5 py-2 bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-ink text-xs font-medium rounded-lg cursor-pointer transition-colors"
                  >
                    Buka Upscale
                  </button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-hairline text-ink-subtle">
                      <th className="text-left font-medium px-5 py-3">Waktu</th>
                      <th className="text-left font-medium px-5 py-3">Aktivitas</th>
                      <th className="text-left font-medium px-5 py-3">Keterangan</th>
                      <th className="text-right font-medium px-5 py-3">Kredit</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {usageEvents.map((ev) => (
                      <tr key={ev.id} className="hover:bg-surface-2/40 transition-colors">
                        <td className="px-5 py-3 font-mono tabular-nums text-ink-subtle whitespace-nowrap">
                          {formatDateTimeId(ev.createdAtMs)}
                        </td>
                        <td className="px-5 py-3 text-ink whitespace-nowrap">
                          {CREDIT_ACTION_LABELS[ev.action]}
                        </td>
                        <td className="px-5 py-3 text-ink-muted truncate max-w-[260px]">
                          {ev.label || '-'}
                        </td>
                        <td className="px-5 py-3 text-right font-mono tabular-nums text-ink whitespace-nowrap">
                          -{ev.cost}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Daftar Permintaan Upgrade Tersimpan */}
      {isSignedIn && upgradeRequests.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-sm font-semibold text-ink">
            Permintaan Upgrade Anda
          </h2>
          <div className="bg-surface-1 border border-hairline rounded-xl divide-y divide-hairline">
            {upgradeRequests.map((req) => (
              <div
                key={req.id}
                className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="text-ink font-medium">
                    Paket {req.requestedPlan === 'pro' ? 'Pro' : 'Studio'} ·{' '}
                    {req.billingCycle === 'annual' ? 'Tahunan' : 'Bulanan'}
                  </div>
                  <div className="text-ink-subtle font-mono tabular-nums text-[11px]">
                    {formatDateTimeId(req.createdAtMs)} · Ref {req.id.slice(0, 8)}
                  </div>
                </div>
                <span className="text-xs text-warning font-medium">
                  {req.status === 'reviewed' ? 'Sedang diproses' : 'Menunggu pembayaran aktif'}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modal Konfirmasi Permintaan Upgrade */}
      {selectedPlanDef && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="upgrade-dialog-title"
          className="fixed inset-0 z-50 bg-[#2d2c2b]/45 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!submitting) {
              setSelectedPaidPlan(null);
              setSubmittedRequest(null);
            }
          }}
        >
          <div
            className="w-full max-w-md bg-surface-1 border border-hairline rounded-[24px] shadow-[var(--shadow-float)] p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <h3
                  id="upgrade-dialog-title"
                  className="text-base font-semibold text-ink flex items-center gap-2"
                >
                  <CreditCard className="w-4 h-4 text-primary-text" aria-hidden="true" />
                  <span>Konfirmasi Paket {selectedPlanDef.name}</span>
                </h3>
                <p className="text-xs text-ink-muted">
                  {formatIdr(getDisplayMonthlyPrice(selectedPlanDef, billingCycle))}/bulan ·{' '}
                  {billingCycle === 'annual'
                    ? `ditagih ${formatIdr(selectedPlanDef.annualPriceIdr)}/tahun`
                    : 'ditagih bulanan'}{' '}
                  · {selectedPlanDef.monthlyCredits} kredit/bln
                </p>
              </div>
              <button
                type="button"
                aria-label="Tutup dialog"
                onClick={() => {
                  setSelectedPaidPlan(null);
                  setSubmittedRequest(null);
                }}
                className="p-1.5 text-ink-muted hover:text-ink rounded-lg hover:bg-surface-2 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {checkoutUrl ? (
              <div className="space-y-4">
                <div className="p-4 rounded-lg bg-surface-2 border border-hairline space-y-1.5 text-xs">
                  <p className="font-semibold text-success">
                    Tautan pembayaran siap
                  </p>
                  <p className="text-ink-muted leading-relaxed">
                    Nomor pesanan:{' '}
                    <span className="font-mono text-ink">
                      {checkoutOrderId ?? '-'}
                    </span>
                    . Lanjutkan ke halaman pembayaran aman Midtrans untuk menyelesaikan transaksi.
                  </p>
                </div>
                <a
                  href={checkoutUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-2.5 px-4 bg-primary hover:bg-primary-hover text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <span>Lanjut ke Pembayaran Midtrans</span>
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPaidPlan(null);
                    setCheckoutUrl(null);
                    setCheckoutOrderId(null);
                  }}
                  className="w-full py-2 px-4 bg-surface-2 hover:bg-surface-3 border border-hairline text-ink text-xs font-medium rounded-lg cursor-pointer transition-colors"
                >
                  Tutup
                </button>
              </div>
            ) : submittedRequest ? (
              <div className="space-y-4">
                <div className="p-4 rounded-lg bg-surface-2 border border-hairline space-y-1.5 text-xs">
                  <p className="font-semibold text-success">
                    Permintaan upgrade berhasil disimpan
                  </p>
                  <p className="text-ink-muted leading-relaxed">
                    Referensi Anda:{' '}
                    <span className="font-mono text-ink">
                      {submittedRequest.id.slice(0, 8)}
                    </span>
                    . Kirim konfirmasi melalui WhatsApp agar paket Anda segera diaktifkan oleh admin.
                  </p>
                </div>
                <a
                  href={buildPlanOrderWhatsAppUrl({
                    planName: selectedPlanDef.name,
                    billingCycle,
                    priceLabel:
                      billingCycle === 'annual'
                        ? `${formatIdr(selectedPlanDef.annualPriceIdr)}/tahun`
                        : `${formatIdr(selectedPlanDef.monthlyPriceIdr)}/bulan`,
                    referenceId: submittedRequest.id.slice(0, 8),
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-3 px-4 bg-[#128c4a] hover:bg-[#0e723c] text-white text-xs font-bold rounded-full inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <MessageCircle className="w-4 h-4" aria-hidden="true" />
                  <span>Konfirmasi via WhatsApp ({SUPPORT_WHATSAPP_DISPLAY})</span>
                </a>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPaidPlan(null);
                    setSubmittedRequest(null);
                  }}
                  className="w-full py-2.5 px-4 bg-surface-2 hover:bg-surface-3 border border-hairline text-ink text-xs font-semibold rounded-full cursor-pointer transition-colors"
                >
                  Selesai
                </button>
              </div>
            ) : (
              <form onSubmit={(e) => void handleConfirmUpgradeRequest(e)} className="space-y-4">
                <p className="text-xs text-ink-muted leading-relaxed">
                  {gatewayStatus.configured
                    ? 'Anda dapat langsung membuat transaksi Midtrans (QRIS / Virtual Account / Kartu) atau menyimpan catatan permintaan upgrade.'
                    : `Pembayaran otomatis Midtrans sedang disiapkan. Untuk aktivasi cepat sekarang, hubungi WhatsApp ${SUPPORT_WHATSAPP_DISPLAY} atau simpan catatan pesanan Anda.`}
                </p>

                <div className="space-y-1.5">
                  <label
                    htmlFor="upgrade-note"
                    className="block text-xs font-medium text-ink"
                  >
                    Catatan kebutuhan (opsional)
                  </label>
                  <textarea
                    id="upgrade-note"
                    rows={3}
                    maxLength={MAX_UPGRADE_NOTE_LENGTH}
                    value={upgradeNote}
                    onChange={(e) => setUpgradeNote(e.target.value)}
                    placeholder="Contoh: kebutuhan sablon DTF sekitar 100 desain per bulan."
                    className="w-full rounded-lg bg-surface-2 border border-hairline px-3 py-2 text-xs text-ink placeholder:text-ink-subtle focus-visible:outline-2 focus-visible:outline-primary-text resize-none"
                  />
                  <div className="text-[11px] font-mono tabular-nums text-ink-subtle text-right">
                    {upgradeNote.length} / {MAX_UPGRADE_NOTE_LENGTH}
                  </div>
                </div>

                {onOpenLegal && (
                  <p className="text-[11px] text-ink-subtle leading-relaxed">
                    Dengan melanjutkan, Anda menyetujui{' '}
                    <button
                      type="button"
                      onClick={() => onOpenLegal('terms')}
                      className="text-ink-muted hover:text-ink underline underline-offset-2 cursor-pointer"
                    >
                      Syarat Layanan
                    </button>
                    ,{' '}
                    <button
                      type="button"
                      onClick={() => onOpenLegal('privacy')}
                      className="text-ink-muted hover:text-ink underline underline-offset-2 cursor-pointer"
                    >
                      Kebijakan Privasi
                    </button>
                    , dan{' '}
                    <button
                      type="button"
                      onClick={() => onOpenLegal('refund')}
                      className="text-ink-muted hover:text-ink underline underline-offset-2 cursor-pointer"
                    >
                      Pengembalian Dana
                    </button>
                    .
                  </p>
                )}

                {submitError && (
                  <p role="alert" className="text-xs text-danger">
                    {submitError}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => setSelectedPaidPlan(null)}
                    className="px-4 py-2 bg-surface-2 hover:bg-surface-3 border border-hairline text-ink text-xs font-medium rounded-lg cursor-pointer transition-colors disabled:opacity-50"
                  >
                    Batal
                  </button>
                  {gatewayStatus.configured ? (
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleStartMidtransCheckout()}
                      className="px-4 py-2.5 btn-headspace-primary text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      {submitting ? 'Memproses...' : 'Bayar via Midtrans'}
                    </button>
                  ) : (
                    <>
                      <a
                        href={buildPlanOrderWhatsAppUrl({
                          planName: selectedPlanDef.name,
                          billingCycle,
                          priceLabel:
                            billingCycle === 'annual'
                              ? `${formatIdr(selectedPlanDef.annualPriceIdr)}/tahun`
                              : `${formatIdr(selectedPlanDef.monthlyPriceIdr)}/bulan`,
                          note: upgradeNote,
                        })}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-[#128c4a] hover:bg-[#0e723c] text-white text-xs font-bold rounded-full transition-colors"
                      >
                        <MessageCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Pesan via WhatsApp</span>
                      </a>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="px-4 py-2.5 btn-headspace-primary text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        {submitting ? 'Menyimpan...' : 'Simpan Pesanan'}
                      </button>
                    </>
                  )}
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
