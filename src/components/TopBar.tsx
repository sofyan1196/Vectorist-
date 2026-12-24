import React from 'react';
import { Clock, Info, LogIn, LogOut, Upload } from 'lucide-react';

interface TopBarProps {
  onTriggerUpload: () => void;
  onOpenHistory: () => void;
  onOpenAbout: () => void;
  historyCount: number;
  userDisplayName: string | null;
  isSignedIn: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  onTriggerUpload,
  onOpenHistory,
  onOpenAbout,
  historyCount,
  userDisplayName,
  isSignedIn,
  onSignIn,
  onSignOut,
}) => {
  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur border-b border-slate-200">
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-2 sm:gap-4">
        <a
          href="#studio"
          className="text-sm sm:text-lg font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          Naysoft Tracing Vectori
        </a>

        <nav
          aria-label="Navigasi utama"
          className="hidden lg:flex items-center gap-6 text-sm font-medium text-slate-600"
        >
          <a
            href="#studio"
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Studio
          </a>
          <a
            href="#arsitektur"
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Arsitektur Engine
          </a>
          <a
            href="#primitif"
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Primitif Kurva
          </a>
          <a
            href="#spesifikasi"
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Spesifikasi Parameter
          </a>
          <button
            type="button"
            onClick={onOpenAbout}
            className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            About
          </button>
        </nav>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            aria-label="About"
            title="About"
            onClick={onOpenAbout}
            className="lg:hidden inline-flex items-center justify-center p-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors shrink-0 cursor-pointer"
          >
            <Info className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-label="Riwayat"
            onClick={onOpenHistory}
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Riwayat</span>
            {isSignedIn && historyCount > 0 && (
              <span className="font-mono text-[11px] text-blue-700">
                ({historyCount})
              </span>
            )}
          </button>

          {isSignedIn ? (
            <button
              type="button"
              title={`Masuk sebagai ${userDisplayName ?? 'Pengguna'} — Klik untuk keluar`}
              onClick={onSignOut}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span className="max-w-[110px] truncate">
                {userDisplayName ?? 'Akun'}
              </span>
              <LogOut className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Masuk</span>
            </button>
          )}

          <button
            type="button"
            onClick={onTriggerUpload}
            className="inline-flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="sm:hidden">Unggah</span>
            <span className="hidden sm:inline">Unggah Gambar</span>
          </button>
        </div>
      </div>
    </header>
  );
};
