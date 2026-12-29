import React from 'react';
import { Clock, Info, LogIn, LogOut, ShieldCheck, Upload } from 'lucide-react';

interface TopBarProps {
  activeWorkspace: 'studio' | 'upscale' | 'batch' | 'aiphoto' | 'studio3d' | 'pricing' | 'owner';
  onChangeWorkspace: (workspace: 'studio' | 'upscale' | 'batch' | 'aiphoto' | 'studio3d' | 'pricing' | 'owner') => void;
  isOwner?: boolean;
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
  activeWorkspace,
  onChangeWorkspace,
  isOwner = false,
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
          onClick={() => onChangeWorkspace('studio')}
          className="text-[13px] sm:text-base font-semibold tracking-tight text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text rounded truncate min-w-0 sm:shrink-0"
        >
          Naysoft Tracing Vectori
        </a>

        <nav
          aria-label="Navigasi utama"
          className="hidden lg:flex items-center gap-4 xl:gap-5 text-[13px] font-medium text-ink-muted"
        >
          <div className="flex items-center gap-1 p-0.5 bg-surface-2 border border-hairline rounded-lg shrink-0">
            <button
              type="button"
              aria-current={activeWorkspace === 'studio' ? 'page' : undefined}
              onClick={() => onChangeWorkspace('studio')}
              className={`px-3 py-1 rounded-md text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                activeWorkspace === 'studio'
                  ? 'bg-surface-3 text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Trace Vector
            </button>
            <button
              type="button"
              aria-current={activeWorkspace === 'upscale' ? 'page' : undefined}
              onClick={() => onChangeWorkspace('upscale')}
              className={`px-3 py-1 rounded-md text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                activeWorkspace === 'upscale'
                  ? 'bg-surface-3 text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Upscale
            </button>
            <button
              type="button"
              aria-current={activeWorkspace === 'batch' ? 'page' : undefined}
              onClick={() => onChangeWorkspace('batch')}
              className={`px-3 py-1 rounded-md text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                activeWorkspace === 'batch'
                  ? 'bg-surface-3 text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Batch
            </button>
            <button
              type="button"
              aria-current={activeWorkspace === 'aiphoto' ? 'page' : undefined}
              onClick={() => onChangeWorkspace('aiphoto')}
              className={`px-3 py-1 rounded-md text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                activeWorkspace === 'aiphoto'
                  ? 'bg-surface-3 text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              AI Foto
            </button>
            <button
              type="button"
              aria-current={activeWorkspace === 'studio3d' ? 'page' : undefined}
              onClick={() => onChangeWorkspace('studio3d')}
              className={`px-3 py-1 rounded-md text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                activeWorkspace === 'studio3d'
                  ? 'bg-surface-3 text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              3D
            </button>
            <button
              type="button"
              aria-current={activeWorkspace === 'pricing' ? 'page' : undefined}
              onClick={() => onChangeWorkspace('pricing')}
              className={`px-3 py-1 rounded-md text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                activeWorkspace === 'pricing'
                  ? 'bg-surface-3 text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Harga
            </button>
            {isOwner && (
              <button
                type="button"
                aria-current={activeWorkspace === 'owner' ? 'page' : undefined}
                onClick={() => onChangeWorkspace('owner')}
                className={`inline-flex items-center gap-1 px-3 py-1 rounded-md text-[13px] font-medium transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                  activeWorkspace === 'owner'
                    ? 'bg-surface-3 text-primary-text'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Owner</span>
              </button>
            )}
          </div>
          <a
            href="#arsitektur"
            onClick={() => onChangeWorkspace('studio')}
            className="hidden xl:inline hover:text-ink hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text rounded transition-colors duration-[120ms] ease-out whitespace-nowrap shrink-0"
          >
            Arsitektur
          </a>
          <a
            href="#primitif"
            onClick={() => onChangeWorkspace('studio')}
            className="hidden xl:inline hover:text-ink hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text rounded transition-colors duration-[120ms] ease-out whitespace-nowrap shrink-0"
          >
            Kurva
          </a>
          <a
            href="#spesifikasi"
            onClick={() => onChangeWorkspace('studio')}
            className="hidden xl:inline hover:text-ink hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text rounded transition-colors duration-[120ms] ease-out whitespace-nowrap shrink-0"
          >
            Parameter
          </a>
          <button
            type="button"
            onClick={onOpenAbout}
            className="hidden xl:inline hover:text-ink hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text rounded transition-colors duration-[120ms] ease-out whitespace-nowrap shrink-0 cursor-pointer"
          >
            About
          </button>
        </nav>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <div className="hidden md:flex lg:hidden items-center gap-0.5 p-0.5 bg-surface-2 border border-hairline rounded-lg shrink-0">
            <button
              type="button"
              aria-current={activeWorkspace === 'studio' ? 'page' : undefined}
              onClick={() => onChangeWorkspace('studio')}
              className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
                activeWorkspace === 'studio'
                  ? 'bg-surface-3 text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Trace Vector
            </button>
            <button
              type="button"
              aria-current={activeWorkspace === 'upscale' ? 'page' : undefined}
              onClick={() => onChangeWorkspace('upscale')}
              className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
                activeWorkspace === 'upscale'
                  ? 'bg-surface-3 text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Upscale
            </button>
            <button
              type="button"
              aria-current={activeWorkspace === 'batch' ? 'page' : undefined}
              onClick={() => onChangeWorkspace('batch')}
              className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
                activeWorkspace === 'batch'
                  ? 'bg-surface-3 text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Batch
            </button>
            <button
              type="button"
              aria-current={activeWorkspace === 'aiphoto' ? 'page' : undefined}
              onClick={() => onChangeWorkspace('aiphoto')}
              className={`px-2 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
                activeWorkspace === 'aiphoto'
                  ? 'bg-surface-3 text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              AI Foto
            </button>
            <button
              type="button"
              aria-current={activeWorkspace === 'studio3d' ? 'page' : undefined}
              onClick={() => onChangeWorkspace('studio3d')}
              className={`px-2 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
                activeWorkspace === 'studio3d'
                  ? 'bg-surface-3 text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              3D
            </button>
            <button
              type="button"
              aria-current={activeWorkspace === 'pricing' ? 'page' : undefined}
              onClick={() => onChangeWorkspace('pricing')}
              className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
                activeWorkspace === 'pricing'
                  ? 'bg-surface-3 text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Harga
            </button>
            {isOwner && (
              <button
                type="button"
                aria-current={activeWorkspace === 'owner' ? 'page' : undefined}
                onClick={() => onChangeWorkspace('owner')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap ${
                  activeWorkspace === 'owner'
                    ? 'bg-surface-3 text-primary-text'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                <ShieldCheck className="w-3 h-3" aria-hidden="true" />
                <span>Owner</span>
              </button>
            )}
          </div>
          <button
            type="button"
            aria-label="About"
            title="About"
            onClick={onOpenAbout}
            className="xl:hidden inline-flex items-center justify-center min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 sm:w-9 sm:h-9 text-xs font-medium text-ink bg-surface-2 border border-hairline-strong rounded-lg hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text transition-colors duration-[120ms] ease-out shrink-0 cursor-pointer"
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
            <span className="xl:hidden">Unggah</span>
            <span className="hidden xl:inline">Unggah gambar</span>
          </button>
        </div>
      </div>
      <div className="md:hidden border-t border-hairline bg-surface-1 px-2.5 py-1.5">
        <div
          role="group"
          aria-label="Pilih alat"
          className="flex items-center gap-0.5 p-0.5 bg-surface-2 border border-hairline rounded-lg overflow-x-auto"
        >
          <button
            type="button"
            aria-current={activeWorkspace === 'studio' ? 'page' : undefined}
            onClick={() => onChangeWorkspace('studio')}
            className={`flex-1 shrink-0 py-1.5 px-2 rounded-md text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
              activeWorkspace === 'studio'
                ? 'bg-surface-3 text-ink'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Vector
          </button>
          <button
            type="button"
            aria-current={activeWorkspace === 'upscale' ? 'page' : undefined}
            onClick={() => onChangeWorkspace('upscale')}
            className={`flex-1 shrink-0 py-1.5 px-2 rounded-md text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
              activeWorkspace === 'upscale'
                ? 'bg-surface-3 text-ink'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Upscale
          </button>
          <button
            type="button"
            aria-current={activeWorkspace === 'batch' ? 'page' : undefined}
            onClick={() => onChangeWorkspace('batch')}
            className={`flex-1 shrink-0 py-1.5 px-2 rounded-md text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
              activeWorkspace === 'batch'
                ? 'bg-surface-3 text-ink'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Batch
          </button>
          <button
            type="button"
            aria-current={activeWorkspace === 'aiphoto' ? 'page' : undefined}
            onClick={() => onChangeWorkspace('aiphoto')}
            className={`flex-1 shrink-0 py-1.5 px-2 rounded-md text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
              activeWorkspace === 'aiphoto'
                ? 'bg-surface-3 text-ink'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            AI Foto
          </button>
          <button
            type="button"
            aria-current={activeWorkspace === 'studio3d' ? 'page' : undefined}
            onClick={() => onChangeWorkspace('studio3d')}
            className={`flex-1 shrink-0 py-1.5 px-2 rounded-md text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
              activeWorkspace === 'studio3d'
                ? 'bg-surface-3 text-ink'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            3D
          </button>
          <button
            type="button"
            aria-current={activeWorkspace === 'pricing' ? 'page' : undefined}
            onClick={() => onChangeWorkspace('pricing')}
            className={`flex-1 shrink-0 py-1.5 px-2 rounded-md text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
              activeWorkspace === 'pricing'
                ? 'bg-surface-3 text-ink'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Harga
          </button>
          {isOwner && (
            <button
              type="button"
              aria-current={activeWorkspace === 'owner' ? 'page' : undefined}
              onClick={() => onChangeWorkspace('owner')}
              className={`flex-1 shrink-0 py-1.5 px-2 rounded-md text-[11px] font-medium cursor-pointer transition-colors whitespace-nowrap ${
                activeWorkspace === 'owner'
                  ? 'bg-surface-3 text-primary-text'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              Owner
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
