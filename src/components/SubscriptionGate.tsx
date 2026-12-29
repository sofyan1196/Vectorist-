import React from 'react';
import {
  ArrowRight,
  Check,
  Lock,
  LogIn,
  MessageCircle,
  ShieldCheck,
} from 'lucide-react';
import { formatIdr, PLANS } from '../services/plans';
import {
  buildPlanOrderWhatsAppUrl,
  SUPPORT_WHATSAPP_DISPLAY,
} from '../utils/contact';

interface SubscriptionGateProps {
  workspaceLabel: string;
  isSignedIn: boolean;
  userEmail: string | null;
  authReady: boolean;
  loadingBilling: boolean;
  onSignIn: () => void;
  onOpenPricing: () => void;
  onBackHome: () => void;
}

export const SubscriptionGate: React.FC<SubscriptionGateProps> = ({
  workspaceLabel,
  isSignedIn,
  userEmail,
  authReady,
  loadingBilling,
  onSignIn,
  onOpenPricing,
  onBackHome,
}) => {
  if (!authReady || (isSignedIn && loadingBilling)) {
    return (
      <section className="max-w-[760px] mx-auto px-4 sm:px-6 py-20 text-center space-y-3">
        <div className="w-10 h-10 rounded-full border-2 border-hairline border-t-primary animate-spin mx-auto" />
        <p className="text-sm font-medium text-ink-muted">
          Memeriksa status langganan akun Anda...
        </p>
      </section>
    );
  }

  return (
    <section
      aria-label="Akses khusus pelanggan berlangganan"
      className="max-w-[960px] mx-auto px-4 sm:px-6 py-12 sm:py-16 space-y-8"
    >
      <div className="bg-surface-1 border border-hairline rounded-[32px] p-7 sm:p-10 text-center space-y-4 shadow-[var(--shadow-card)]">
        <div className="w-14 h-14 rounded-2xl bg-brand-orange-soft text-[#c95212] flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6" aria-hidden="true" />
        </div>

        <div className="space-y-2 max-w-xl mx-auto">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-[-0.025em] text-ink text-balance">
            {isSignedIn
              ? `Langganan diperlukan untuk membuka ${workspaceLabel}`
              : `Masuk & berlangganan untuk membuka ${workspaceLabel}`}
          </h1>
          <p className="text-sm sm:text-[15px] text-ink-muted leading-relaxed">
            Seluruh studio produksi di <strong className="text-ink">Naysoft Studio</strong>{' '}
            khusus untuk pelanggan aktif (<strong className="text-ink">Pro</strong> atau{' '}
            <strong className="text-ink">Studio</strong>). Tidak tersedia paket gratis atau uji coba tanpa langganan.
          </p>
        </div>

        {isSignedIn && userEmail && (
          <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-app border border-hairline text-xs text-ink-muted">
            <span>Masuk sebagai</span>
            <strong className="text-ink font-mono">{userEmail}</strong>
            <span>· Belum aktif</span>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          {!isSignedIn && (
            <button
              type="button"
              onClick={onSignIn}
              className="btn-headspace-primary inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-bold cursor-pointer"
            >
              <LogIn className="w-4 h-4" aria-hidden="true" />
              <span>Sudah Langganan? Masuk</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenPricing}
            className="btn-headspace-dark inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-bold cursor-pointer"
          >
            <span>Lihat Detail Paket</span>
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onBackHome}
            className="text-sm font-bold text-ink-muted hover:text-ink underline underline-offset-4 cursor-pointer px-3 py-2"
          >
            Kembali ke Beranda
          </button>
        </div>
      </div>

      {/* 2 Paid Plan Cards with direct WhatsApp order */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-stretch">
        {(['pro', 'studio'] as const).map((planId) => {
          const plan = PLANS[planId];
          const isPro = planId === 'pro';
          const waUrl = buildPlanOrderWhatsAppUrl({
            planName: plan.name,
            billingCycle: 'monthly',
            priceLabel: `${formatIdr(plan.monthlyPriceIdr)}/bulan`,
            note: userEmail ? `Akun email: ${userEmail}` : undefined,
          });

          return (
            <article
              key={plan.id}
              className={`bg-surface-1 rounded-[24px] p-6 sm:p-7 flex flex-col gap-5 border ${
                isPro
                  ? 'border-2 border-primary shadow-[var(--shadow-card)]'
                  : 'border-hairline'
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-ink-subtle font-medium">
                    {plan.audience}
                  </span>
                  {isPro && (
                    <span className="font-bold text-primary-text">
                      Paling populer
                    </span>
                  )}
                </div>
                <h2 className="text-2xl font-bold text-ink">{plan.name}</h2>
                <div className="flex items-baseline gap-1.5 pt-1">
                  <span className="font-mono text-3xl font-bold tabular-nums text-ink">
                    {formatIdr(plan.monthlyPriceIdr)}
                  </span>
                  <span className="text-xs text-ink-subtle">/ bulan</span>
                </div>
              </div>

              <ul className="space-y-2 flex-1">
                {plan.features.map((feat) => (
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

              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-3 px-5 rounded-full bg-[#128c4a] hover:bg-[#0e723c] text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
              >
                <MessageCircle className="w-4 h-4" aria-hidden="true" />
                <span>Aktivasi {plan.name} via WhatsApp</span>
              </a>
            </article>
          );
        })}
      </div>

      <p className="text-center text-xs text-ink-subtle flex flex-wrap items-center justify-center gap-1.5">
        <ShieldCheck className="w-4 h-4 text-success" aria-hidden="true" />
        <span>
          Aktivasi cepat oleh admin melalui WhatsApp{' '}
          <strong className="text-ink">{SUPPORT_WHATSAPP_DISPLAY}</strong> ·
          Perlindungan refund 7 hari kerja jika kendala teknis.
        </span>
      </p>
    </section>
  );
};
