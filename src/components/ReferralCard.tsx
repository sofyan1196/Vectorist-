import React, { useEffect, useState } from 'react';
import { Check, Copy, Gift, LogIn, Share2, Users } from 'lucide-react';
import { auth } from '../firebase';
import {
  buildReferralShareUrl,
  extractRefCodeFromSearch,
  normalizeReferralCode,
  REFERRAL_BONUS_CREDITS,
} from '../services/referralHelpers';
import {
  claimReferralCode,
  getMyReferralSummary,
  ReferralClaimRecord,
} from '../services/referralService';

interface ReferralCardProps {
  isSignedIn: boolean;
  onSignIn: () => void;
}

export const ReferralCard: React.FC<ReferralCardProps> = ({ isSignedIn, onSignIn }) => {
  const [loading, setLoading] = useState(false);
  const [myCode, setMyCode] = useState<string | null>(null);
  const [invitedCount, setInvitedCount] = useState(0);
  const [creditedBonus, setCreditedBonus] = useState(0);
  const [myClaim, setMyClaim] = useState<ReferralClaimRecord | null>(null);
  const [claimInput, setClaimInput] = useState('');
  const [claiming, setClaiming] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<'code' | 'link' | null>(null);

  useEffect(() => {
    const fromUrl = extractRefCodeFromSearch(window.location.search);
    if (fromUrl) {
      setClaimInput(fromUrl);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const uid = auth.currentUser?.uid;
    if (!isSignedIn || !uid) {
      setMyCode(null);
      setInvitedCount(0);
      setCreditedBonus(0);
      setMyClaim(null);
      return;
    }

    setLoading(true);
    getMyReferralSummary(uid)
      .then((summary) => {
        if (cancelled) return;
        setMyCode(summary.code);
        setInvitedCount(summary.invitedCount);
        setCreditedBonus(summary.creditedBonus);
        setMyClaim(summary.myClaim);
      })
      .catch(() => {
        // Keep silent UI fallback if offline or rules not ready
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [isSignedIn]);

  const shareUrl = myCode
    ? buildReferralShareUrl(window.location.origin, myCode)
    : '';

  const handleCopy = async (kind: 'code' | 'link', value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(kind);
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      setFeedback({ kind: 'err', text: 'Gagal menyalin otomatis. Silakan salin manual.' });
    }
  };

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    const uid = auth.currentUser?.uid;
    if (!uid || claiming) return;
    setClaiming(true);
    setFeedback(null);
    try {
      const res = await claimReferralCode(uid, claimInput);
      if (res.ok) {
        setMyClaim(res.claim);
        setFeedback({
          kind: 'ok',
          text: `Kode ${res.claim.code} berhasil dicatat! Bonus +${res.claim.bonusCredits} kredit akan diverifikasi pemilik.`,
        });
      } else {
        setFeedback({ kind: 'err', text: res.message });
      }
    } catch {
      setFeedback({ kind: 'err', text: 'Gagal mengirim klaim referral. Silakan coba lagi.' });
    } finally {
      setClaiming(false);
    }
  };

  return (
    <div
      id="referral"
      className="bg-surface-1 border border-hairline rounded-xl p-5 sm:p-6 space-y-5"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-hairline pb-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-primary-muted border border-primary/40 flex items-center justify-center shrink-0">
            <Gift className="w-5 h-5 text-primary-text" aria-hidden="true" />
          </div>
          <div className="space-y-0.5">
            <h2 className="text-base font-semibold text-ink">
              Program Ajak Teman (Bonus +{REFERRAL_BONUS_CREDITS} Kredit AI)
            </h2>
            <p className="text-xs text-ink-muted leading-relaxed">
              Bagikan tautan undangan Anda. Setiap teman baru yang memasukkan kode berhak atas pengajuan bonus {REFERRAL_BONUS_CREDITS} kredit AI/GPU setelah diverifikasi pemilik.
            </p>
          </div>
        </div>

        {isSignedIn && (
          <div className="flex items-center gap-4 text-xs shrink-0">
            <div>
              <div className="text-ink-subtle flex items-center gap-1">
                <Users className="w-3.5 h-3.5" aria-hidden="true" />
                Diundang
              </div>
              <div className="font-mono tabular-nums font-semibold text-ink text-sm">
                {invitedCount} teman
              </div>
            </div>
            <div>
              <div className="text-ink-subtle">Bonus Terkredit</div>
              <div className="font-mono tabular-nums font-semibold text-emerald-300 text-sm">
                +{creditedBonus} kredit
              </div>
            </div>
          </div>
        )}
      </div>

      {!isSignedIn ? (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-surface-2/60 border border-hairline rounded-lg p-4">
          <p className="text-xs text-ink-muted">
            Masuk dengan akun Google untuk melihat kode referral pribadi Anda atau mengklaim kode teman.
          </p>
          <button
            type="button"
            onClick={onSignIn}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold shrink-0 cursor-pointer"
          >
            <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
            Masuk Google
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Personal Share Code */}
          <div className="bg-surface-2/60 border border-hairline rounded-lg p-4 space-y-3">
            <div className="text-xs font-medium text-ink">
              Kode &amp; Tautan Undangan Anda
            </div>
            <div className="flex items-center gap-2">
              <div className="flex-1 px-3 py-2 rounded-lg bg-surface-1 border border-hairline-strong font-mono text-sm font-semibold tracking-wider text-ink select-all">
                {loading ? 'Memuat…' : myCode || '—'}
              </div>
              <button
                type="button"
                disabled={!myCode}
                onClick={() => myCode && void handleCopy('code', myCode)}
                className="px-3 py-2 rounded-lg border border-hairline-strong bg-surface-1 hover:bg-surface-3 text-xs font-medium text-ink flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
              >
                {copiedKey === 'code' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                ) : (
                  <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                Salin
              </button>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={shareUrl}
                aria-label="Tautan undangan referral"
                className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-surface-1 border border-hairline text-[11px] font-mono text-ink-muted"
              />
              <button
                type="button"
                disabled={!shareUrl}
                onClick={() => void handleCopy('link', shareUrl)}
                className="px-3 py-1.5 rounded-lg border border-hairline-strong bg-surface-1 hover:bg-surface-3 text-[11px] font-medium text-ink flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-40"
              >
                {copiedKey === 'link' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                ) : (
                  <Share2 className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                Salin Link
              </button>
            </div>
          </div>

          {/* Claim Friend Code */}
          <div className="bg-surface-2/60 border border-hairline rounded-lg p-4 space-y-3">
            <div className="text-xs font-medium text-ink">
              Punya Kode Referral dari Teman?
            </div>
            {myClaim ? (
              <div className="rounded-lg bg-surface-1 border border-hairline px-3.5 py-2.5 text-xs space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-ink">{myClaim.code}</span>
                  <span
                    className={`font-medium ${
                      myClaim.status === 'credited' ? 'text-emerald-300' : 'text-warning'
                    }`}
                  >
                    {myClaim.status === 'credited'
                      ? `Dikreditkan (+${myClaim.bonusCredits})`
                      : 'Menunggu verifikasi pemilik'}
                  </span>
                </div>
                <p className="text-[11px] text-ink-subtle">
                  Satu akun hanya dapat menggunakan satu kode undangan.
                </p>
              </div>
            ) : (
              <form onSubmit={(e) => void handleClaim(e)} className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={claimInput}
                    onChange={(e) => setClaimInput(normalizeReferralCode(e.target.value))}
                    placeholder="Contoh: AB12CD34"
                    maxLength={12}
                    aria-label="Masukkan kode referral teman"
                    className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-surface-1 border border-hairline-strong font-mono text-xs uppercase text-ink placeholder:text-ink-subtle"
                  />
                  <button
                    type="submit"
                    disabled={claiming || claimInput.trim().length < 6}
                    className="px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold cursor-pointer disabled:opacity-45 shrink-0"
                  >
                    {claiming ? 'Mengirim…' : 'Klaim'}
                  </button>
                </div>
                <p className="text-[11px] text-ink-subtle leading-relaxed">
                  Demi keamanan kuota, klaim dicatat dengan status verifikasi pemilik dan tidak langsung menambah saldo secara sepihak.
                </p>
              </form>
            )}
            {feedback && (
              <p
                className={`text-[11px] ${
                  feedback.kind === 'ok' ? 'text-emerald-300' : 'text-red-300'
                }`}
              >
                {feedback.text}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
