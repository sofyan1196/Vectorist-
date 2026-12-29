import React, { useEffect } from 'react';
import { FileText, ShieldCheck, X } from 'lucide-react';

export type LegalTab = 'privacy' | 'terms' | 'refund';

interface LegalModalProps {
  open: boolean;
  activeTab: LegalTab;
  onChangeTab: (tab: LegalTab) => void;
  onClose: () => void;
}

const LAST_UPDATED = '28 Desember 2026';

export const LegalModal: React.FC<LegalModalProps> = ({
  open,
  activeTab,
  onChangeTab,
  onClose,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-[#2d2c2b]/45 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="legal-modal-title"
        className="w-full max-w-2xl max-h-[85dvh] bg-surface-1 border border-hairline rounded-[24px] shadow-[var(--shadow-float)] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-hairline flex items-start justify-between gap-3 shrink-0">
          <div className="space-y-0.5">
            <h2
              id="legal-modal-title"
              className="text-base font-semibold text-ink flex items-center gap-2"
            >
              {activeTab === 'privacy' ? (
                <ShieldCheck className="w-4 h-4 text-primary-text" aria-hidden="true" />
              ) : (
                <FileText className="w-4 h-4 text-primary-text" aria-hidden="true" />
              )}
              <span>
                {activeTab === 'privacy'
                  ? 'Kebijakan Privasi'
                  : activeTab === 'terms'
                    ? 'Syarat & Ketentuan Layanan'
                    : 'Kebijakan Pengembalian Dana'}
              </span>
            </h2>
            <p className="text-xs text-ink-subtle">
              Naysoft Studio · Diperbarui {LAST_UPDATED}
            </p>
          </div>
          <button
            type="button"
            aria-label="Tutup dokumen legal"
            onClick={onClose}
            className="p-1.5 text-ink-muted hover:text-ink hover:bg-surface-2 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 border-b border-hairline shrink-0">
          <div
            role="tablist"
            aria-label="Pilih dokumen legal"
            className="inline-flex items-center gap-1 p-1 bg-surface-2 rounded-lg mb-3"
          >
            {(
              [
                ['privacy', 'Privasi'],
                ['terms', 'Syarat Layanan'],
                ['refund', 'Pengembalian Dana'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={activeTab === id}
                onClick={() => onChangeTab(id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === id
                    ? 'bg-surface-3 text-ink'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-5 text-xs sm:text-[13px] text-ink-muted leading-relaxed">
          {activeTab === 'privacy' && (
            <>
              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-ink">
                  1. Pemrosesan Lokal di Browser
                </h3>
                <p>
                  Proses <strong className="text-ink">Trace Vector lokal</strong> dan{' '}
                  <strong className="text-ink">Upscale Lokal</strong> dijalankan sepenuhnya di
                  perangkat Anda melalui Web Worker dan Canvas browser. Gambar yang Anda olah
                  secara lokal tidak diunggah atau disimpan ke server kami.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-ink">
                  2. Data yang Kami Simpan Saat Anda Masuk
                </h3>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    Identitas akun Google melalui Firebase Authentication (nama tampilan, alamat
                    email, dan ID pengguna) untuk verifikasi login.
                  </li>
                  <li>
                    Riwayat konversi cloud yang sengaja Anda simpan (judul, parameter vektorisasi,
                    ringkasan palet, serta potongan SVG berukuran aman).
                  </li>
                  <li>
                    Status paket, sisa kredit bulanan, riwayat pemakaian kredit, dan permintaan
                    upgrade paket tanpa menyimpan nomor kartu kredit atau kata sandi bank.
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-ink">
                  3. Fitur AI Vision &amp; Upscale GPU Eksternal
                </h3>
                <p>
                  Saat Anda secara aktif menekan fitur <strong className="text-ink">AI Vision</strong>,{' '}
                  <strong className="text-ink">Segmentasi ML</strong>, atau{' '}
                  <strong className="text-ink">HF Real-ESRGAN</strong>, salinan gambar dikirim
                  melalui koneksi terenkripsi HTTPS ke server kami lalu diteruskan ke penyedia
                  pemrosesan terkait hanya untuk menghasilkan respons saat itu.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-ink">
                  4. Keamanan &amp; Hak Pengguna
                </h3>
                <p>
                  Akses data riwayat dan kuota dilindungi aturan keamanan per pemilik akun. Anda
                  dapat menghapus riwayat konversi cloud kapan saja melalui panel Riwayat di dalam
                  aplikasi, atau menghubungi pengelola (<strong className="text-ink">Sofyan Cititex Jember</strong>)
                  untuk permintaan penghapusan akun dan data.
                </p>
              </section>
            </>
          )}

          {activeTab === 'terms' && (
            <>
              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-ink">
                  1. Hak Kepemilikan Karya
                </h3>
                <p>
                  Seluruh hak cipta atas gambar asli yang Anda unggah dan hasil vektor/upscale yang
                  dihasilkan tetap sepenuhnya milik Anda. Anda bertanggung jawab memastikan berkas
                  yang diproses tidak melanggar hak kekayaan intelektual pihak lain atau hukum yang
                  berlaku.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-ink">
                  2. Paket, Kredit, &amp; Penggunaan Komersial
                </h3>
                <ul className="list-disc pl-5 space-y-1.5">
                  <li>
                    Akses ke seluruh fitur studio (Trace Vector, Upscale, Batch ZIP, AI Foto, dan
                    Studio 3D) memerlukan langganan aktif <strong className="text-ink">Pro</strong>{' '}
                    atau <strong className="text-ink">Studio</strong>. Tidak tersedia paket gratis
                    atau uji coba tanpa langganan.
                  </li>
                  <li>
                    Paket <strong className="text-ink">Pro</strong> (150 kredit/bln) dan{' '}
                    <strong className="text-ink">Studio</strong> (600 kredit/bln) mencakup izin
                    penggunaan komersial seperti produksi sablon, stiker, desain klien, dan cetak.
                  </li>
                  <li>
                    Biaya kredit standar: AI Vision (1 kredit), Segmentasi ML (1 kredit), dan
                    Upscale GPU Real-ESRGAN (2 kredit).
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-ink">
                  3. Ketersediaan Layanan &amp; Penggunaan Wajar
                </h3>
                <p>
                  Kami berupaya menjaga layanan tetap stabil, namun layanan GPU eksternal dapat
                  mengalami antrean atau jeda pemeliharaan. Bila GPU tidak terjangkau, sistem
                  otomatis menawarkan atau beralih ke pemrosesan lokal agar pekerjaan Anda tetap
                  berjalan. Penyalahgunaan API, otomatisasi berlebihan, atau upaya memanipulasi
                  kuota kredit dilarang dan dapat menyebabkan pembatasan akses akun.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-ink">
                  4. Perubahan Ketentuan
                </h3>
                <p>
                  Ketentuan layanan dan harga paket dapat diperbarui sewaktu-waktu seiring
                  pengembangan fitur. Perubahan harga tidak berlaku surut terhadap periode yang
                  sudah dibayar.
                </p>
              </section>
            </>
          )}

          {activeTab === 'refund' && (
            <>
              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-ink">
                  1. Kegagalan Proses AI &amp; GPU
                </h3>
                <p>
                  Kredit hanya dipotong ketika layanan AI Vision, Segmentasi ML, atau Upscale GPU
                  berhasil mengembalikan hasil yang valid. Jika terjadi timeout, gangguan server,
                  atau fallback otomatis ke mesin Lokal, <strong className="text-ink">tidak ada kredit yang terpotong</strong>.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-ink">
                  2. Penagihan Ganda atau Kesalahan Teknis
                </h3>
                <p>
                  Setelah pembayaran otomatis aktif, apabila terjadi transaksi ganda atau kesalahan
                  penagihan akibat kendala sistem, Anda dapat mengajukan pengembalian dana penuh
                  maksimal 7 hari kerja setelah tanggal transaksi dengan menyertakan kode referensi
                  pesanan (<span className="font-mono text-ink">NSV-...</span>).
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="text-sm font-semibold text-ink">
                  3. Pembatalan Langganan
                </h3>
                <p>
                  Langganan dapat dihentikan kapan saja sebelum tanggal perpanjangan berikutnya.
                  Paket dan sisa kredit yang sudah dibayarkan tetap dapat digunakan hingga akhir
                  periode aktif berjalan, dan tidak ada pengembalian prorata untuk sisa hari yang
                  sudah dimulai kecuali diwajibkan oleh hukum.
                </p>
              </section>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-hairline flex items-center justify-between gap-3 shrink-0 bg-surface-1">
          <span className="text-[11px] text-ink-subtle">
            Pengelola: Sofyan Cititex Jember
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-ink bg-surface-2 hover:bg-surface-3 border border-hairline-strong rounded-lg transition-colors cursor-pointer"
          >
            Tutup
          </button>
        </div>
      </div>
    </div>
  );
};
