import React from 'react';
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  History,
  LogIn,
  LogOut,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  User as UserIcon,
} from 'lucide-react';
import type { EffectiveEntitlement } from '../services/accessGrants';
import {
  CREDIT_ACTION_LABELS,
  CreditUsageEventRecord,
  formatIdr,
  getCreditUsagePercent,
  getPlanDefinition,
  UpgradeRequestRecord,
  UserSubscriptionRecord,
} from '../services/plans';
import {
  buildPlanOrderWhatsAppUrl,
  SUPPORT_WHATSAPP_DISPLAY,
} from '../utils/contact';
import type { WorkspaceId } from './TopBar';

interface AccountWorkspaceProps {
  isSignedIn: boolean;
  isOwner: boolean;
  userDisplayName: string | null;
  userEmail: string | null;
  emailVerified: boolean;
  loadingBilling: boolean;
  billingError: string | null;
  subscription: UserSubscriptionRecord | null;
  entitlement: EffectiveEntitlement;
  usageEvents: CreditUsageEventRecord[];
  upgradeRequests: UpgradeRequestRecord[];
  onSignIn: () => void;
  onSignOut: () => void;
  onNavigateWorkspace: (workspace: WorkspaceId) => void;
}

function formatDateId(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(new Date(ms));
}

function formatDateTimeId(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '-';
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(ms));
}

function computeRenewalInfo(subscription: UserSubscriptionRecord | null) {
  if (!subscription || subscription.plan === 'free' || subscription.periodStartMs <= 0) {
    return null;
  }
  const durationDays = subscription.billingCycle === 'annual' ? 365 : 30;
  const endMs = subscription.periodStartMs + durationDays * 24 * 60 * 60 * 1000;
  const diffDays = Math.ceil((endMs - Date.now()) / (24 * 60 * 60 * 1000));
  return {
    startMs: subscription.periodStartMs,
    endMs,
    daysLeft: diffDays,
    isExpired: diffDays <= 0,
    isExpiringSoon: diffDays > 0 && diffDays <= 7,
  };
}

export const AccountWorkspace: React.FC<AccountWorkspaceProps> = ({
  isSignedIn,
  isOwner,
  userDisplayName,
  userEmail,
  emailVerified,
  loadingBilling,
  billingError,
  subscription,
  entitlement,
  usageEvents,
  upgradeRequests,
  onSignIn,
  onSignOut,
  onNavigateWorkspace,
}) => {
  if (!isSignedIn) {
    return (
      <section className="max-w-[760px] mx-auto px-4 sm:px-6 py-16 text-center space-y-5">
        <div className="bg-surface-1 border border-hairline rounded-[32px] p-8 sm:p-10 space-y-4 shadow-[var(--shadow-card)]">
          <div className="w-14 h-14 rounded-2xl bg-brand-orange-soft text-[#c95212] flex items-center justify-center mx-auto">
            <UserIcon className="w-6 h-6" aria-hidden="true" />
          </div>
          <div className="space-y-2 max-w-md mx-auto">
            <h1 className="text-2xl font-bold tracking-[-0.02em] text-ink">
              Akun &amp; Tagihan Pelanggan
            </h1>
            <p className="text-sm text-ink-muted leading-relaxed">
              Masuk dengan akun Google Anda untuk melihat sisa kredit, masa aktif langganan, riwayat transaksi, dan tombol perpanjang cepat.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={onSignIn}
              className="btn-headspace-primary inline-flex items-center gap-2 px-6 py-3 text-sm font-bold cursor-pointer"
            >
              <LogIn className="w-4 h-4" aria-hidden="true" />
              <span>Masuk dengan Google</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateWorkspace('pricing')}
              className="btn-headspace-dark inline-flex items-center gap-2 px-6 py-3 text-sm font-bold cursor-pointer"
            >
              <span>Lihat Paket</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>
    );
  }

  const hasPaidPlan =
    isOwner ||
    entitlement.isUnlimited ||
    entitlement.plan === 'pro' ||
    entitlement.plan === 'studio';

  const activePlanDef = getPlanDefinition(
    entitlement.plan === 'studio' ? 'studio' : 'pro'
  );
  const billingCycle = subscription?.billingCycle ?? 'monthly';
  const renewPrice =
    billingCycle === 'annual'
      ? activePlanDef.annualPriceIdr
      : activePlanDef.monthlyPriceIdr;

  const renewWhatsAppUrl = buildPlanOrderWhatsAppUrl({
    planName: activePlanDef.name,
    billingCycle,
    priceLabel: formatIdr(renewPrice),
    note: userEmail
      ? `${hasPaidPlan ? 'Perpanjangan' : 'Aktivasi'} untuk akun ${userEmail}`
      : hasPaidPlan
        ? 'Perpanjangan langganan'
        : 'Aktivasi langganan baru',
  });

  const renewalInfo = computeRenewalInfo(subscription);
  const creditPercent = entitlement.isUnlimited
    ? 100
    : getCreditUsagePercent(subscription);
  const initialLetter = (userDisplayName ?? userEmail ?? 'N')
    .trim()
    .charAt(0)
    .toUpperCase();

  return (
    <section
      aria-label="Ringkasan Akun dan Tagihan"
      className="max-w-[1080px] mx-auto px-4 sm:px-6 py-8 sm:py-12 space-y-6"
    >
      {/* Header & Profile Card */}
      <div className="bg-surface-1 border border-hairline rounded-[28px] p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-5 shadow-[var(--shadow-card)]">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-14 h-14 rounded-2xl bg-brand-orange text-white font-bold text-xl flex items-center justify-center shrink-0">
            {initialLetter}
          </div>
          <div className="min-w-0 space-y-1">
            <h1 className="text-xl sm:text-2xl font-bold tracking-[-0.02em] text-ink truncate">
              {userDisplayName ?? 'Akun Pelanggan'}
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-muted">
              <span className="font-mono truncate">{userEmail ?? '-'}</span>
              {emailVerified && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#e6f6ec] text-[#15803d] font-semibold">
                  <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                  <span>Terverifikasi</span>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {isOwner && (
            <button
              type="button"
              onClick={() => onNavigateWorkspace('owner')}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-xs font-bold text-ink cursor-pointer transition-colors"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#c95212]" aria-hidden="true" />
              <span>Panel Pemilik</span>
            </button>
          )}
          <button
            type="button"
            onClick={onSignOut}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-app hover:bg-surface-2 border border-hairline text-xs font-semibold text-ink-muted hover:text-ink cursor-pointer transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Keluar</span>
          </button>
        </div>
      </div>

      {billingError && (
        <div
          role="alert"
          className="rounded-2xl border border-danger/30 bg-surface-1 px-4 py-3 text-xs text-danger"
        >
          {billingError}
        </div>
      )}

      {/* Subscription, Credits & 1-Click Renewal Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        {/* Plan status */}
        <article className="bg-surface-1 border border-hairline rounded-[24px] p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-ink-subtle">
              Status Langganan
            </span>
            <CreditCard className="w-4 h-4 text-ink-muted" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <div className="text-2xl font-bold tracking-[-0.02em] text-ink">
              {isOwner
                ? 'Pemilik'
                : entitlement.isUnlimited
                  ? 'VIP Unlimited'
                  : entitlement.plan === 'studio'
                    ? 'Paket Studio'
                    : entitlement.plan === 'pro'
                      ? 'Paket Pro'
                      : 'Belum Aktif'}
            </div>
            <p className="text-xs text-ink-muted">
              {loadingBilling
                ? 'Memuat status akun...'
                : hasPaidPlan
                  ? `Akses penuh 5 studio produksi (${
                      billingCycle === 'annual' ? 'Tahunan' : 'Bulanan'
                    }).`
                  : 'Aktifkan paket Pro atau Studio untuk membuka seluruh studio.'}
            </p>
          </div>
          <div className="pt-2">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold ${
                hasPaidPlan
                  ? 'bg-[#e6f6ec] text-[#15803d]'
                  : 'bg-[#fff2e6] text-[#c95212]'
              }`}
            >
              <span>{hasPaidPlan ? 'Aktif' : 'Menunggu Langganan'}</span>
            </span>
          </div>
        </article>

        {/* Credits remaining */}
        <article className="bg-surface-1 border border-hairline rounded-[24px] p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold uppercase tracking-wider text-ink-subtle">
              Sisa Kredit AI / GPU
            </span>
            <Sparkles className="w-4 h-4 text-[#c95212]" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <div className="flex items-baseline gap-2">
              <span className="font-mono text-3xl font-bold tabular-nums text-ink">
                {entitlement.isUnlimited
                  ? '∞'
                  : (subscription?.creditsRemaining ?? 0)}
              </span>
              {!entitlement.isUnlimited && (
                <span className="text-xs font-mono text-ink-muted">
                  / {subscription?.creditsLimit ?? 0} kredit
                </span>
              )}
            </div>
            <div className="h-2.5 w-full rounded-full bg-app border border-hairline overflow-hidden">
              <div
                style={{ width: `${creditPercent}%` }}
                className="h-full rounded-full bg-brand-orange transition-all duration-300"
              />
            </div>
            <p className="text-[11px] text-ink-muted">
              {entitlement.isUnlimited
                ? 'Kredit tanpa batas aktif pada akun Anda.'
                : `Riwayat cloud maksimal ${entitlement.maxCloudHistory} file.`}
            </p>
          </div>
        </article>

        {/* Expiry & 1-click renewal */}
        <article className="bg-surface-1 border border-hairline rounded-[24px] p-6 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold uppercase tracking-wider text-ink-subtle">
                Masa Berlaku
              </span>
              <CalendarClock className="w-4 h-4 text-ink-muted" aria-hidden="true" />
            </div>

            {isOwner || entitlement.isUnlimited ? (
              <div className="space-y-1">
                <div className="text-lg font-bold text-ink">Tanpa Batas Waktu</div>
                <p className="text-xs text-ink-muted">
                  Akses dikelola langsung oleh pemilik Naysoft Studio.
                </p>
              </div>
            ) : renewalInfo ? (
              <div className="space-y-1">
                <div className="text-lg font-bold text-ink">
                  {formatDateId(renewalInfo.endMs)}
                </div>
                <p
                  className={`text-xs font-semibold ${
                    renewalInfo.isExpired
                      ? 'text-danger'
                      : renewalInfo.isExpiringSoon
                        ? 'text-[#c95212]'
                        : 'text-ink-muted'
                  }`}
                >
                  {renewalInfo.isExpired
                    ? 'Periode telah berakhir — perlu diperpanjang.'
                    : `Perkiraan sisa ${renewalInfo.daysLeft} hari (mulai ${formatDateId(
                        renewalInfo.startMs
                      )}).`}
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                <div className="text-lg font-bold text-ink">Belum Ada Paket Aktif</div>
                <p className="text-xs text-ink-muted">
                  Pilih paket Pro atau Studio untuk mengaktifkan masa berlaku 30 hari / tahunan.
                </p>
              </div>
            )}
          </div>

          <div className="space-y-2 pt-1">
            <a
              href={renewWhatsAppUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-full bg-[#16a34a] hover:bg-[#15803d] text-white text-xs font-bold transition-colors"
            >
              <MessageCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {hasPaidPlan
                  ? `Perpanjang 1 Klik (${activePlanDef.name})`
                  : `Aktifkan via WA (${SUPPORT_WHATSAPP_DISPLAY})`}
              </span>
            </a>
            <button
              type="button"
              onClick={() => onNavigateWorkspace('pricing')}
              className="w-full text-[11px] font-semibold text-ink-muted hover:text-ink underline underline-offset-4 cursor-pointer"
            >
              Bandingkan paket Pro &amp; Studio
            </button>
          </div>
        </article>
      </div>

      {/* Billing Requests & Credit Usage History */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Upgrade / Transaction Requests */}
        <article className="bg-surface-1 border border-hairline rounded-[24px] p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-ink inline-flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-[#c95212]" aria-hidden="true" />
              <span>Riwayat Permintaan &amp; Tagihan</span>
            </h2>
            <span className="text-xs font-mono text-ink-subtle">
              {upgradeRequests.length} item
            </span>
          </div>

          {upgradeRequests.length === 0 ? (
            <p className="text-xs text-ink-muted py-6 text-center bg-app rounded-2xl border border-hairline">
              Belum ada riwayat permintaan aktivasi atau perpanjangan paket pada akun ini.
            </p>
          ) : (
            <div className="divide-y divide-hairline">
              {upgradeRequests.slice(0, 10).map((req) => (
                <div
                  key={req.id}
                  className="py-3 flex items-start justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-bold text-ink">
                      Paket {req.requestedPlan === 'studio' ? 'Studio' : 'Pro'} ·{' '}
                      {req.billingCycle === 'annual' ? 'Tahunan' : 'Bulanan'}
                    </div>
                    <div className="text-ink-subtle">
                      {formatDateTimeId(req.createdAtMs)}
                    </div>
                    {req.note && (
                      <div className="text-ink-muted truncate">{req.note}</div>
                    )}
                  </div>
                  <span
                    className={`shrink-0 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                      req.status === 'reviewed'
                        ? 'bg-[#e6f6ec] text-[#15803d]'
                        : 'bg-[#fff2e6] text-[#c95212]'
                    }`}
                  >
                    {req.status === 'reviewed' ? 'Diproses' : 'Menunggu'}
                  </span>
                </div>
              ))}
            </div>
          )}
        </article>

        {/* Credit Usage Ledger */}
        <article className="bg-surface-1 border border-hairline rounded-[24px] p-6 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-ink inline-flex items-center gap-2">
              <History className="w-4 h-4 text-[#c95212]" aria-hidden="true" />
              <span>Riwayat Pemakaian Kredit</span>
            </h2>
            <span className="text-xs font-mono text-ink-subtle">
              {usageEvents.length} aktivitas
            </span>
          </div>

          {usageEvents.length === 0 ? (
            <p className="text-xs text-ink-muted py-6 text-center bg-app rounded-2xl border border-hairline">
              Belum ada pemakaian kredit AI atau GPU yang tercatat.
            </p>
          ) : (
            <div className="divide-y divide-hairline max-h-[340px] overflow-y-auto pr-1">
              {usageEvents.slice(0, 15).map((ev) => (
                <div
                  key={ev.id}
                  className="py-3 flex items-start justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-semibold text-ink truncate">
                      {ev.label || CREDIT_ACTION_LABELS[ev.action]}
                    </div>
                    <div className="text-ink-subtle">
                      {formatDateTimeId(ev.createdAtMs)}
                    </div>
                  </div>
                  <span className="shrink-0 font-mono font-bold text-[#c95212]">
                    -{ev.cost} kr
                  </span>
                </div>
              ))}
            </div>
          )}
        </article>
      </div>
    </section>
  );
};
