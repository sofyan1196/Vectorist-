import React, { useEffect } from 'react';
import { Info, X } from 'lucide-react';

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
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/45 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-modal-title"
        className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0">
              <Info className="w-4 h-4 text-blue-600" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="about-modal-title"
                className="text-sm font-semibold text-slate-900 truncate"
              >
                About Naysoft Tracing Vectori
              </h2>
              <p className="text-[11px] text-slate-500">
                Informasi Aplikasi &amp; Pembuat
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Tutup jendela About"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-sm text-slate-700">
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="text-slate-500">Nama Aplikasi</span>
              <span className="font-semibold text-slate-900 text-right">
                Naysoft Tracing Vectori
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 text-xs pt-2 border-t border-slate-200/80">
              <span className="text-slate-500">Pembuat</span>
              <span className="font-semibold text-blue-700 text-right">
                Sofyan Cititex Jember
              </span>
            </div>
          </div>

          <p className="text-xs leading-relaxed text-slate-600">
            <strong className="text-slate-900">Naysoft Tracing Vectori</strong>{' '}
            di buat oleh <strong className="text-slate-900">Sofyan Cititex Jember</strong>.
            Aplikasi ini mengonversi gambar raster 32-bit menjadi vektor bersih
            (SVG, DXF, PDF, EPS, dan PNG) dengan presisi sub-piksel, grafik
            vektor planar berbasis batas bersama, deteksi primitif geometris,
            serta editor layer dan node Bézier langsung di browser.
          </p>

          <div className="flex justify-end pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors cursor-pointer"
            >
              Tutup
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
