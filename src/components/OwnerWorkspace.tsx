import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Infinity as InfinityIcon,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  AccessGrantRecord,
  clampGrantMaxHistory,
  defaultHistoryForTier,
  GrantTier,
  isValidEmail,
  MAX_GRANT_HISTORY,
  MAX_GRANT_NOTE_LENGTH,
  MIN_GRANT_HISTORY,
  normalizeEmail,
  OWNER_EMAIL,
} from '../services/accessGrants';
import { UpgradeRequestRecord } from '../services/plans';
import {
  listAllReferralsForOwner,
  ReferralClaimRecord,
  setReferralStatusForOwner,
} from '../services/referralService';

interface OwnerWorkspaceProps {
  isOwner: boolean;
  ownerEmail: string | null;
  loading: boolean;
  error: string | null;
  grants: AccessGrantRecord[];
  upgradeRequests: UpgradeRequestRecord[];
  onRefresh: () => Promise<void>;
  onSaveGrant: (params: {
    email: string;
    tier: GrantTier;
    maxCloudHistory: number;
    note: string;
  }) => Promise<AccessGrantRecord>;
  onToggleGrantActive: (grant: AccessGrantRecord, nextActive: boolean) => Promise<void>;
  onDeleteGrant: (grantId: string) => Promise<void>;
  onUpdateUpgradeStatus: (
    requestId: string,
    status: 'pending' | 'reviewed'
  ) => Promise<void>;
  onBackToStudio: () => void;
}

function formatDateId(ms: number): string {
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

function tierLabel(tier: GrantTier): string {
  if (tier === 'unlimited') return 'Unlimited';
  if (tier === 'studio') return 'Studio Gratis';
  return 'Pro Gratis';
}

export const OwnerWorkspace: React.FC<OwnerWorkspaceProps> = ({
  isOwner,
  ownerEmail,
  loading,
  error,
  grants,
  upgradeRequests,
  onRefresh,
  onSaveGrant,
  onToggleGrantActive,
  onDeleteGrant,
  onUpdateUpgradeStatus,
  onBackToStudio,
}) => {
  const [emailInput, setEmailInput] = useState('');
  const [tierInput, setTierInput] = useState<GrantTier>('unlimited');
  const [historyLimitInput, setHistoryLimitInput] = useState<string>(
    String(defaultHistoryForTier('unlimited'))
  );
  const [noteInput, setNoteInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [referrals, setReferrals] = useState<ReferralClaimRecord[]>([]);
  const [loadingReferrals, setLoadingReferrals] = useState(false);

  const loadReferrals = async () => {
    if (!isOwner) return;
    setLoadingReferrals(true);
    try {
      const list = await listAllReferralsForOwner(50);
      setReferrals(list);
    } catch {
      // Keep non-blocking empty state if rules not yet deployed
    } finally {
      setLoadingReferrals(false);
    }
  };

  useEffect(() => {
    if (isOwner) {
      void loadReferrals();
    }
  }, [isOwner]);

  const stats = useMemo(() => {
    const activeGrants = grants.filter((g) => g.active);
    const unlimitedCount = activeGrants.filter((g) => g.tier === 'unlimited').length;
    const paidGrantCount = activeGrants.filter((g) => g.tier !== 'unlimited').length;
    const pendingRequests = upgradeRequests.filter((r) => r.status === 'pending').length;
    return {
      activeTotal: activeGrants.length,
      unlimitedCount,
      paidGrantCount,
      pendingRequests,
    };
  }, [grants, upgradeRequests]);

  const filteredGrants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return grants.filter((g) => {
      if (statusFilter === 'active' && !g.active) return false;
      if (statusFilter === 'inactive' && g.active) return false;
      if (!q) return true;
      return (
        g.email.toLowerCase().includes(q) ||
        g.note.toLowerCase().includes(q) ||
        tierLabel(g.tier).toLowerCase().includes(q)
      );
    });
  }, [grants, searchQuery, statusFilter]);

  if (!isOwner) {
    return (
      <section
        id="owner"
        aria-label="Panel Pemilik"
        className="max-w-[720px] mx-auto px-4 sm:px-6 py-20 text-center space-y-4"
      >
        <div className="w-12 h-12 rounded-xl bg-surface-2 border border-hairline flex items-center justify-center mx-auto">
          <ShieldCheck className="w-6 h-6 text-ink-muted" aria-hidden="true" />
        </div>
        <h1 className="text-2xl font-semibold text-ink tracking-tight">
          Akses Terbatas Pemilik
        </h1>
        <p className="text-sm text-ink-muted leading-relaxed">
          Halaman ini hanya dapat dibuka oleh akun pemilik terverifikasi aplikasi Naysoft Tracing Vectori.
        </p>
        <button
          type="button"
          onClick={onBackToStudio}
          className="inline-flex items-center justify-center px-4 py-2 text-sm font-medium text-white bg-primary hover:bg-primary-hover rounded-lg cursor-pointer transition-colors"
        >
          Kembali ke Studio
        </button>
      </section>
    );
  }

  const handleTierChange = (nextTier: GrantTier) => {
    setTierInput(nextTier);
    setHistoryLimitInput(String(defaultHistoryForTier(nextTier)));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    const normalized = normalizeEmail(emailInput);
    if (!isValidEmail(normalized)) {
      setFormError('Masukkan alamat email Google yang valid (contoh: nama@gmail.com).');
      return;
    }

    const parsedLimit = clampGrantMaxHistory(Number(historyLimitInput), tierInput);
    setSaving(true);
    try {
      const saved = await onSaveGrant({
        email: normalized,
        tier: tierInput,
        maxCloudHistory: parsedLimit,
        note: noteInput,
      });
      setFormSuccess(
        `Akses ${tierLabel(saved.tier)} berhasil disimpan untuk ${saved.email}.`
      );
      setEmailInput('');
      setNoteInput('');
      setHistoryLimitInput(String(defaultHistoryForTier(tierInput)));
    } catch (err: unknown) {
      setFormError(
        err instanceof Error ? err.message : 'Gagal menyimpan akses akun khusus.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([onRefresh(), loadReferrals()]);
    } finally {
      setRefreshing(false);
    }
  };

  const handleToggleReferral = async (rec: ReferralClaimRecord) => {
    const nextStatus = rec.status === 'pending' ? 'credited' : 'pending';
    setBusyId(`ref-${rec.referredUid}`);
    setFormError(null);
    try {
      await setReferralStatusForOwner(rec.referredUid, nextStatus);
      setReferrals((prev) =>
        prev.map((item) =>
          item.referredUid === rec.referredUid ? { ...item, status: nextStatus } : item
        )
      );
    } catch (err: unknown) {
      setFormError(
        err instanceof Error ? err.message : 'Gagal memperbarui status klaim referral.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleToggle = async (grant: AccessGrantRecord) => {
    setBusyId(grant.id);
    setFormError(null);
    try {
      await onToggleGrantActive(grant, !grant.active);
    } catch (err: unknown) {
      setFormError(
        err instanceof Error ? err.message : 'Gagal memperbarui status akses.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async (grantId: string) => {
    setBusyId(grantId);
    setFormError(null);
    try {
      await onDeleteGrant(grantId);
      setPendingDeleteId(null);
    } catch (err: unknown) {
      setFormError(
        err instanceof Error ? err.message : 'Gagal menghapus akses akun.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleRequest = async (req: UpgradeRequestRecord) => {
    const nextStatus = req.status === 'pending' ? 'reviewed' : 'pending';
    setBusyId(req.id);
    setFormError(null);
    try {
      await onUpdateUpgradeStatus(req.id, nextStatus);
    } catch (err: unknown) {
      setFormError(
        err instanceof Error ? err.message : 'Gagal memperbarui status permintaan.'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section
      id="owner"
      aria-label="Panel Pemilik"
      className="max-w-[1200px] mx-auto px-4 sm:px-6 pt-6 pb-16 space-y-7"
    >
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-hairline pb-5">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs font-medium text-primary-text flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Panel Pemilik · {ownerEmail ?? OWNER_EMAIL}</span>
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
            Kelola Akses Unlimited &amp; Permintaan Upgrade
          </h1>
          <p className="text-sm text-ink-muted leading-relaxed">
            Akun pemilik otomatis mendapatkan akses Unlimited. Tambahkan email Google tertentu di bawah untuk memberi kuota kredit AI/GPU tanpa batas atau paket Pro/Studio gratis.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={refreshing || loading}
          className="inline-flex items-center justify-center gap-2 px-3.5 h-10 text-xs font-medium text-ink bg-surface-2 hover:bg-surface-3 border border-hairline-strong rounded-lg cursor-pointer disabled:opacity-60 transition-colors self-start md:self-auto"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 text-ink-muted ${refreshing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>Muat ulang</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-surface-1 border border-hairline rounded-xl p-4 space-y-1">
          <p className="text-xs text-ink-subtle">Grant Aktif</p>
          <p className="text-2xl font-semibold text-ink font-mono tabular-nums">
            {stats.activeTotal}
          </p>
        </div>
        <div className="bg-surface-1 border border-hairline rounded-xl p-4 space-y-1">
          <p className="text-xs text-ink-subtle">Akun Unlimited</p>
          <p className="text-2xl font-semibold text-primary-text font-mono tabular-nums flex items-center gap-2">
            <span>{stats.unlimitedCount}</span>
            <InfinityIcon className="w-4 h-4 opacity-80" aria-hidden="true" />
          </p>
        </div>
        <div className="bg-surface-1 border border-hairline rounded-xl p-4 space-y-1">
          <p className="text-xs text-ink-subtle">Grant Pro / Studio</p>
          <p className="text-2xl font-semibold text-ink font-mono tabular-nums">
            {stats.paidGrantCount}
          </p>
        </div>
        <div className="bg-surface-1 border border-hairline rounded-xl p-4 space-y-1">
          <p className="text-xs text-ink-subtle">Permintaan Pending</p>
          <p className="text-2xl font-semibold text-ink font-mono tabular-nums">
            {stats.pendingRequests}
          </p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200"
        >
          {error}
        </div>
      )}

      {/* Add / Update Grant Form */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="bg-surface-1 border border-hairline rounded-xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">
              Tambah atau Perbarui Akses Khusus
            </h2>
            <p className="text-xs text-ink-muted mt-0.5">
              Jika email sudah terdaftar, menyimpan ulang akan memperbarui tier dan batas riwayatnya.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5">
          <div className="md:col-span-5 space-y-1.5">
            <label
              htmlFor="grant-email"
              className="block text-xs font-medium text-ink-muted"
            >
              Email Google penerima
            </label>
            <input
              id="grant-email"
              type="email"
              required
              autoComplete="off"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              placeholder="klien@gmail.com"
              className="w-full h-10 px-3 text-sm text-ink bg-surface-2 border border-hairline-strong rounded-lg placeholder:text-ink-subtle focus:outline-none focus:border-primary"
            />
          </div>

          <div className="md:col-span-4 space-y-1.5">
            <label
              htmlFor="grant-tier"
              className="block text-xs font-medium text-ink-muted"
            >
              Tingkat akses
            </label>
            <select
              id="grant-tier"
              value={tierInput}
              onChange={(e) => handleTierChange(e.target.value as GrantTier)}
              className="w-full h-10 px-3 text-sm text-ink bg-surface-2 border border-hairline-strong rounded-lg focus:outline-none focus:border-primary cursor-pointer"
            >
              <option value="unlimited">Unlimited (kredit &amp; riwayat bebas)</option>
              <option value="studio">Studio Gratis (fitur &amp; 500 riwayat)</option>
              <option value="pro">Pro Gratis (fitur &amp; 100 riwayat)</option>
            </select>
          </div>

          <div className="md:col-span-3 space-y-1.5">
            <label
              htmlFor="grant-history-limit"
              className="block text-xs font-medium text-ink-muted"
            >
              Batas riwayat cloud
            </label>
            <input
              id="grant-history-limit"
              type="number"
              min={MIN_GRANT_HISTORY}
              max={MAX_GRANT_HISTORY}
              value={historyLimitInput}
              onChange={(e) => setHistoryLimitInput(e.target.value)}
              className="w-full h-10 px-3 text-sm font-mono tabular-nums text-ink bg-surface-2 border border-hairline-strong rounded-lg focus:outline-none focus:border-primary"
            />
          </div>

          <div className="md:col-span-9 space-y-1.5">
            <label
              htmlFor="grant-note"
              className="block text-xs font-medium text-ink-muted"
            >
              Catatan (opsional, maks. {MAX_GRANT_NOTE_LENGTH} karakter)
            </label>
            <input
              id="grant-note"
              type="text"
              maxLength={MAX_GRANT_NOTE_LENGTH}
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="Contoh: Tim internal sablon Cititex / Klien VIP beta"
              className="w-full h-10 px-3 text-sm text-ink bg-surface-2 border border-hairline-strong rounded-lg placeholder:text-ink-subtle focus:outline-none focus:border-primary"
            />
          </div>

          <div className="md:col-span-3 flex items-end">
            <button
              type="submit"
              disabled={saving}
              className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 text-sm font-medium text-white bg-primary hover:bg-primary-hover disabled:opacity-60 rounded-lg cursor-pointer transition-colors"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>{saving ? 'Menyimpan…' : 'Simpan Akses'}</span>
            </button>
          </div>
        </div>

        {formError && (
          <p role="alert" className="text-xs text-red-300">
            {formError}
          </p>
        )}
        {formSuccess && (
          <p role="status" className="text-xs text-emerald-300 flex items-center gap-1.5">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{formSuccess}</span>
          </p>
        )}
      </form>

      {/* Granted Accounts List */}
      <div className="bg-surface-1 border border-hairline rounded-xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-hairline flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-ink">
              Daftar Akun Khusus ({filteredGrants.length})
            </h2>
            <p className="text-xs text-ink-muted mt-0.5">
              Perubahan langsung aktif saat akun tersebut membuka ulang aplikasi atau masuk dengan Google.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="relative">
              <Search
                className="w-3.5 h-3.5 text-ink-subtle absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Cari email atau catatan"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari email…"
                className="h-9 pl-8 pr-3 text-xs text-ink bg-surface-2 border border-hairline-strong rounded-lg placeholder:text-ink-subtle focus:outline-none focus:border-primary w-full sm:w-48"
              />
            </div>

            <div
              role="group"
              aria-label="Filter status akses"
              className="inline-flex p-0.5 bg-surface-2 border border-hairline rounded-lg text-xs"
            >
              {(['all', 'active', 'inactive'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={statusFilter === mode}
                  onClick={() => setStatusFilter(mode)}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition-colors ${
                    statusFilter === mode
                      ? 'bg-surface-3 text-ink font-medium'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {mode === 'all' ? 'Semua' : mode === 'active' ? 'Aktif' : 'Nonaktif'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-ink-muted">
            Memuat daftar akses khusus…
          </div>
        ) : filteredGrants.length === 0 ? (
          <div className="p-8 text-center text-sm text-ink-muted">
            {grants.length === 0
              ? 'Belum ada akun khusus ditambahkan. Akun pemilik tetap otomatis Unlimited.'
              : 'Tidak ada akun yang cocok dengan filter atau pencarian Anda.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-hairline text-ink-subtle bg-surface-2/50">
                  <th className="py-2.5 px-4 font-medium">Email</th>
                  <th className="py-2.5 px-4 font-medium">Tingkat</th>
                  <th className="py-2.5 px-4 font-medium">Riwayat</th>
                  <th className="py-2.5 px-4 font-medium">Catatan</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Diperbarui</th>
                  <th className="py-2.5 px-4 font-medium text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {filteredGrants.map((grant) => {
                  const isBusy = busyId === grant.id;
                  const confirmingDelete = pendingDeleteId === grant.id;
                  return (
                    <tr key={grant.id} className="hover:bg-surface-2/40">
                      <td className="py-3 px-4 font-medium text-ink whitespace-nowrap">
                        {grant.email}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={
                            grant.tier === 'unlimited'
                              ? 'text-primary-text font-medium'
                              : 'text-ink'
                          }
                        >
                          {tierLabel(grant.tier)}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-ink-muted whitespace-nowrap">
                        {grant.maxCloudHistory.toLocaleString('id-ID')}
                      </td>
                      <td className="py-3 px-4 text-ink-muted max-w-[220px] truncate">
                        {grant.note || '—'}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`inline-block font-medium ${
                            grant.active ? 'text-emerald-300' : 'text-ink-subtle'
                          }`}
                        >
                          {grant.active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-ink-subtle font-mono tabular-nums whitespace-nowrap">
                        {formatDateId(grant.updatedAtMs)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggle(grant)}
                            className="px-2.5 py-1 rounded border border-hairline-strong bg-surface-2 hover:bg-surface-3 text-ink cursor-pointer disabled:opacity-50"
                          >
                            {grant.active ? 'Nonaktifkan' : 'Aktifkan'}
                          </button>

                          {confirmingDelete ? (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleConfirmDelete(grant.id)}
                                className="px-2.5 py-1 rounded bg-red-600 hover:bg-red-500 text-white cursor-pointer disabled:opacity-50"
                              >
                                Hapus
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingDeleteId(null)}
                                className="px-2 py-1 rounded border border-hairline-strong text-ink-muted hover:text-ink cursor-pointer"
                              >
                                Batal
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              aria-label={`Hapus akses ${grant.email}`}
                              disabled={isBusy}
                              onClick={() => setPendingDeleteId(grant.id)}
                              className="p-1.5 rounded border border-hairline hover:border-red-500/50 text-ink-muted hover:text-red-300 cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Incoming Upgrade Requests Queue */}
      <div className="bg-surface-1 border border-hairline rounded-xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-hairline">
          <h2 className="text-base font-semibold text-ink">
            Antrean Permintaan Upgrade ({upgradeRequests.length})
          </h2>
          <p className="text-xs text-ink-muted mt-0.5">
            Demi privasi, permintaan upgrade tidak menyimpan email otomatis; gunakan ID pengguna atau catatan yang diisi pemohon untuk tindak lanjut.
          </p>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-ink-muted">
            Memuat permintaan upgrade…
          </div>
        ) : upgradeRequests.length === 0 ? (
          <div className="p-8 text-center text-sm text-ink-muted">
            Belum ada permintaan upgrade masuk.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-hairline text-ink-subtle bg-surface-2/50">
                  <th className="py-2.5 px-4 font-medium">ID Pengguna</th>
                  <th className="py-2.5 px-4 font-medium">Paket</th>
                  <th className="py-2.5 px-4 font-medium">Siklus</th>
                  <th className="py-2.5 px-4 font-medium">Catatan</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Waktu</th>
                  <th className="py-2.5 px-4 font-medium text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {upgradeRequests.map((req) => {
                  const isBusy = busyId === req.id;
                  return (
                    <tr key={req.id} className="hover:bg-surface-2/40">
                      <td className="py-3 px-4 font-mono text-ink-muted whitespace-nowrap">
                        {req.ownerId.slice(0, 10)}…
                      </td>
                      <td className="py-3 px-4 font-medium text-ink capitalize whitespace-nowrap">
                        {req.requestedPlan}
                      </td>
                      <td className="py-3 px-4 text-ink-muted whitespace-nowrap">
                        {req.billingCycle === 'annual' ? 'Tahunan' : 'Bulanan'}
                      </td>
                      <td className="py-3 px-4 text-ink-muted max-w-[260px] truncate">
                        {req.note || '—'}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            req.status === 'pending'
                              ? 'text-primary-text'
                              : 'text-emerald-300'
                          }`}
                        >
                          {req.status === 'pending' ? 'Pending' : 'Ditinjau'}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-ink-subtle whitespace-nowrap">
                        {formatDateId(req.createdAtMs)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleRequest(req)}
                          className="px-2.5 py-1 rounded border border-hairline-strong bg-surface-2 hover:bg-surface-3 text-ink cursor-pointer disabled:opacity-50"
                        >
                          {req.status === 'pending' ? 'Tandai Ditinjau' : 'Buka Lagi'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Klaim Referral Review Queue */}
      <div className="bg-surface-1 border border-hairline rounded-xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-hairline">
          <h2 className="text-base font-semibold text-ink">
            Klaim Referral ({referrals.length})
          </h2>
          <p className="text-xs text-ink-muted mt-0.5">
            Verifikasi klaim bonus kode referral sebelum menandai sebagai &ldquo;Dikreditkan&rdquo;. Bonus tidak ditambahkan otomatis dari sisi klien demi mencegah manipulasi kuota.
          </p>
        </div>

        {loadingReferrals ? (
          <div className="p-8 text-center text-sm text-ink-muted">
            Memuat klaim referral…
          </div>
        ) : referrals.length === 0 ? (
          <div className="p-8 text-center text-sm text-ink-muted">
            Belum ada klaim referral masuk.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-hairline text-ink-subtle bg-surface-2/50">
                  <th className="py-2.5 px-4 font-medium">Pengklaim</th>
                  <th className="py-2.5 px-4 font-medium">Pengundang</th>
                  <th className="py-2.5 px-4 font-medium">Kode</th>
                  <th className="py-2.5 px-4 font-medium">Bonus</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium">Waktu</th>
                  <th className="py-2.5 px-4 font-medium text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {referrals.map((rec) => {
                  const isBusy = busyId === `ref-${rec.referredUid}`;
                  return (
                    <tr key={rec.referredUid} className="hover:bg-surface-2/40">
                      <td className="py-3 px-4 font-mono text-ink-muted whitespace-nowrap">
                        {rec.referredUid.slice(0, 10)}…
                      </td>
                      <td className="py-3 px-4 font-mono text-ink-muted whitespace-nowrap">
                        {rec.referrerUid.slice(0, 10)}…
                      </td>
                      <td className="py-3 px-4 font-mono font-semibold text-ink whitespace-nowrap">
                        {rec.code}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-ink whitespace-nowrap">
                        +{rec.bonusCredits}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            rec.status === 'credited' ? 'text-emerald-300' : 'text-primary-text'
                          }`}
                        >
                          {rec.status === 'credited' ? 'Dikreditkan' : 'Pending'}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-ink-subtle whitespace-nowrap">
                        {formatDateId(rec.createdAtMs)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleReferral(rec)}
                          className="px-2.5 py-1 rounded border border-hairline-strong bg-surface-2 hover:bg-surface-3 text-ink cursor-pointer disabled:opacity-50"
                        >
                          {rec.status === 'pending' ? 'Tandai Dikreditkan' : 'Kembalikan Pending'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </section>
  );
};
