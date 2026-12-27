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
    <header className="sticky top-0 z-30 bg-surface-1 border-b border-hairline">
      <div className="max-w-[1440px] mx-auto px-3 sm:px-6 h-[52px] flex items-center justify-between gap-2 sm:gap-4">
        <a
          href="#studio"
          className="text-[13px] sm:text-base font-semibold tracking-tight text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text rounded truncate min-w-0 sm:shrink-0"
        >
          Naysoft Tracing Vectori
        </a>

        <nav
          aria-label="Navigasi utama"
          className="hidden lg:flex items-center gap-6 text-[13px] font-medium text-ink-muted"
        >
          <a
            href="#studio"
            className="hover:text-ink hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text rounded transition-colors duration-[120ms] ease-out whitespace-nowrap shrink-0"
          >
            Studio
          </a>
          <a
            href="#arsitektur"
            className="hover:text-ink hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text rounded transition-colors duration-[120ms] ease-out whitespace-nowrap shrink-0"
          >
            Arsitektur Engine
          </a>
          <a
            href="#primitif"
            className="hover:text-ink hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text rounded transition-colors duration-[120ms] ease-out whitespace-nowrap shrink-0"
          >
            Primitif Kurva
          </a>
          <a
            href="#spesifikasi"
            className="hover:text-ink hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text rounded transition-colors duration-[120ms] ease-out whitespace-nowrap shrink-0"
          >
            Spesifikasi Parameter
          </a>
          <button
            type="button"
            onClick={onOpenAbout}
            className="hover:text-ink hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text rounded transition-colors duration-[120ms] ease-out whitespace-nowrap shrink-0 cursor-pointer"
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
            className="lg:hidden inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:w-10 sm:h-10 text-xs font-medium text-ink bg-surface-2 border border-hairline-strong rounded-lg hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text transition-colors duration-[120ms] ease-out shrink-0 cursor-pointer"
          >
            <Info className="w-4 h-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-label="Riwayat"
            onClick={onOpenHistory}
            className="inline-flex items-center justify-center gap-1.5 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 px-2 sm:px-3 sm:h-10 text-[13px] font-medium text-ink bg-surface-2 border border-hairline-strong rounded-lg hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text transition-colors duration-[120ms] ease-out whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
            <span className="hidden sm:inline">Riwayat</span>
            {isSignedIn && historyCount > 0 && (
              <span className="font-mono tabular-nums text-xs text-primary-text">
                ({historyCount})
              </span>
            )}
          </button>

          {isSignedIn ? (
            <button
              type="button"
              title={`Masuk sebagai ${userDisplayName ?? 'Pengguna'} — Klik untuk keluar`}
              onClick={onSignOut}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 h-10 text-[13px] font-medium text-ink bg-surface-2 border border-hairline-strong hover:bg-surface-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text transition-colors duration-[120ms] ease-out whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span className="max-w-[110px] truncate">
                {userDisplayName ?? 'Akun'}
              </span>
              <LogOut className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 h-10 text-[13px] font-medium text-ink bg-surface-2 border border-hairline-strong hover:bg-surface-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text transition-colors duration-[120ms] ease-out whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
              <span>Masuk</span>
            </button>
          )}

          <button
            type="button"
            onClick={onTriggerUpload}
            className="inline-flex items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-4 min-h-[44px] sm:min-h-0 sm:h-10 text-[13px] font-medium text-white bg-primary rounded-lg hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text transition-colors duration-[120ms] ease-out whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="sm:hidden">Unggah</span>
            <span className="hidden sm:inline">Unggah gambar</span>
          </button>
        </div>
      </div>
    </header>
  );
};
