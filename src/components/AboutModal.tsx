import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { BrandLogo } from './BrandLogo';

interface AboutModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const AboutModal: React.FC<AboutModalProps> = ({ isOpen, onClose }) => {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#2d2c2b]/45 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-modal-title"
        className="w-full max-w-md bg-surface-1 border border-hairline rounded-[24px] shadow-[var(--shadow-float)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-hairline flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <BrandLogo size="md" showWordmark={false} />
            <div className="min-w-0">
              <h2
                id="about-modal-title"
                className="text-sm font-bold text-ink truncate"
              >
                Tentang Naysoft Studio
              </h2>
              <p className="text-xs text-ink-subtle">
                Informasi Aplikasi &amp; Pembuat
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Tutup jendela About"
            onClick={onClose}
            className="p-1.5 text-ink-subtle hover:text-ink hover:bg-surface-2 rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-sm text-ink-muted">
          <div className="p-3.5 rounded-xl bg-surface-2 border border-hairline space-y-2">
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="text-ink-subtle">Nama Aplikasi</span>
              <span className="font-semibold text-ink text-right">
                Naysoft Studio
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 text-xs pt-2 border-t border-hairline">
              <span className="text-ink-subtle">Pembuat</span>
              <span className="font-semibold text-primary-text text-right">
                Sofyan Cititex Jember
              </span>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-ink-muted">
            <strong className="text-ink">Naysoft Studio</strong>{' '}
            dibuat oleh <strong className="text-ink">Sofyan Cititex Jember</strong>.
            Aplikasi ini menggabungkan trace gambar ke vector (SVG, DXF, PDF,
            EPS, dan PNG) presisi sub-piksel, upscale gambar, batch ZIP, AI foto,
            serta Studio 3D langsung di browser Anda.
          </p>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-ink bg-surface-2 border border-hairline-strong hover:bg-surface-3 rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
            >
              Tutup
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
