import React from 'react';
import { Clock, Info, LogIn, LogOut, ShieldCheck, Upload } from 'lucide-react';
import { BrandLogo } from './BrandLogo';

export type WorkspaceId =
  | 'home'
  | 'studio'
  | 'upscale'
  | 'batch'
  | 'aiphoto'
  | 'studio3d'
  | 'pricing'
  | 'account'
  | 'owner';

interface TopBarProps {
  activeWorkspace: WorkspaceId;
  onChangeWorkspace: (workspace: WorkspaceId) => void;
  isOwner?: boolean;
  onTriggerUpload: () => void;
  onOpenHistory: () => void;
  onOpenAbout: () => void;
  historyCount: number;
  userDisplayName: string | null;
  isSignedIn: boolean;
  hasStudioAccess?: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
}

const NAV_ITEMS: Array<{ id: WorkspaceId; label: string; shortLabel: string }> = [
  { id: 'home', label: 'Beranda', shortLabel: 'Beranda' },
  { id: 'studio', label: 'Trace Vector', shortLabel: 'Vector' },
  { id: 'upscale', label: 'Upscale', shortLabel: 'Upscale' },
  { id: 'batch', label: 'Batch', shortLabel: 'Batch' },
  { id: 'aiphoto', label: 'AI Foto', shortLabel: 'AI Foto' },
  { id: 'studio3d', label: '3D', shortLabel: '3D' },
  { id: 'pricing', label: 'Harga', shortLabel: 'Harga' },
];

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
  hasStudioAccess = false,
  onSignIn,
  onSignOut,
}) => {
  return (
    <header className="sticky top-0 z-30 bg-surface-1/95 backdrop-blur-sm border-b border-hairline">
      <div className="max-w-[1440px] mx-auto px-3 sm:px-6 h-[64px] flex items-center justify-between gap-2 sm:gap-4">
        {/* Brand wordmark with bespoke Naysoft Studio logo mark */}
        <button
          type="button"
          onClick={() => onChangeWorkspace('home')}
          className="inline-flex items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary min-w-0 sm:shrink-0 cursor-pointer"
        >
          <BrandLogo size="sm" />
        </button>

        {/* Desktop navigation */}
        <nav
          aria-label="Navigasi utama"
          className="hidden lg:flex items-center gap-1 xl:gap-1.5 text-[14px] font-medium"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeWorkspace === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onChangeWorkspace(item.id)}
                className={`px-3 py-1.5 rounded-full text-[13px] xl:text-[14px] transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-surface-2 text-ink font-bold'
                    : 'text-ink-muted hover:text-ink hover:bg-app'
                }`}
              >
                {item.label}
              </button>
            );
          })}
          {isOwner && (
            <button
              type="button"
              aria-current={activeWorkspace === 'owner' ? 'page' : undefined}
              onClick={() => onChangeWorkspace('owner')}
              className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[13px] xl:text-[14px] transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                activeWorkspace === 'owner'
                  ? 'bg-brand-orange-soft text-[#a8440e] font-bold'
                  : 'text-ink-muted hover:text-ink hover:bg-app'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Owner</span>
            </button>
          )}
        </nav>

        {/* Right actions */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Tablet mid-width workspace nav */}
          <div className="hidden md:flex lg:hidden items-center gap-0.5 p-1 bg-app border border-hairline rounded-full shrink-0">
            {NAV_ITEMS.map((item) => {
              const isActive = activeWorkspace === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => onChangeWorkspace(item.id)}
                  className={`px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer whitespace-nowrap transition-colors ${
                    isActive
                      ? 'bg-surface-1 text-ink font-bold shadow-[0_1px_2px_rgba(45,44,43,0.08)]'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {item.shortLabel}
                </button>
              );
            })}
            {isOwner && (
              <button
                type="button"
                aria-current={activeWorkspace === 'owner' ? 'page' : undefined}
                onClick={() => onChangeWorkspace('owner')}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium cursor-pointer whitespace-nowrap ${
                  activeWorkspace === 'owner'
                    ? 'bg-brand-orange-soft text-[#a8440e] font-bold'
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
            aria-label="Tentang aplikasi"
            title="Tentang Naysoft Studio"
            onClick={onOpenAbout}
            className="hidden sm:inline-flex items-center justify-center w-9 h-9 text-ink-muted hover:text-ink bg-surface-1 hover:bg-app border border-hairline rounded-full transition-colors shrink-0 cursor-pointer"
          >
            <Info className="w-4 h-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            aria-label="Riwayat"
            onClick={onOpenHistory}
            className="inline-flex items-center justify-center gap-1.5 min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 px-2.5 sm:px-3.5 sm:h-10 text-[13px] font-semibold text-ink bg-surface-1 hover:bg-app border border-hairline rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
            <div className="hidden sm:inline-flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                aria-current={activeWorkspace === 'account' ? 'page' : undefined}
                title="Buka Akun & Tagihan"
                onClick={() => onChangeWorkspace('account')}
                className={`inline-flex items-center gap-1.5 px-3.5 h-10 text-[13px] font-semibold rounded-full border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeWorkspace === 'account'
                    ? 'bg-ink text-white border-ink'
                    : 'text-ink bg-surface-1 hover:bg-app border-hairline'
                }`}
              >
                <span className="max-w-[104px] truncate">
                  {userDisplayName ?? 'Akun'}
                </span>
              </button>
              <button
                type="button"
                aria-label="Keluar dari akun"
                title="Keluar dari akun"
                onClick={onSignOut}
                className="inline-flex items-center justify-center w-9 h-9 text-ink-muted hover:text-ink bg-surface-1 hover:bg-app border border-hairline rounded-full transition-colors shrink-0 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 h-10 text-[13px] font-semibold text-ink bg-surface-1 hover:bg-app border border-hairline rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
              <span>Masuk</span>
            </button>
          )}

          <button
            type="button"
            onClick={() =>
              hasStudioAccess ? onTriggerUpload() : onChangeWorkspace('pricing')
            }
            className="btn-headspace-primary inline-flex items-center justify-center gap-1.5 sm:gap-2 px-3.5 sm:px-5 min-h-[40px] sm:min-h-0 sm:h-10 text-[13px] font-bold whitespace-nowrap shrink-0 cursor-pointer"
          >
            {hasStudioAccess ? (
              <>
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                <span className="xl:hidden">Unggah</span>
                <span className="hidden xl:inline">Unggah gambar</span>
              </>
            ) : (
              <span>Langganan</span>
            )}
          </button>
        </div>
      </div>

      {/* Compact mobile workspace switcher */}
      <div className="md:hidden border-t border-hairline bg-surface-1 px-2.5 py-1.5">
        <div
          role="group"
          aria-label="Pilih alat"
          className="flex items-center gap-1 overflow-x-auto no-scrollbar"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activeWorkspace === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onChangeWorkspace(item.id)}
                className={`shrink-0 py-1.5 px-3 rounded-full text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-ink text-white'
                    : 'bg-app text-ink-muted hover:text-ink'
                }`}
              >
                {item.shortLabel}
              </button>
            );
          })}
          {isSignedIn && (
            <button
              type="button"
              aria-current={activeWorkspace === 'account' ? 'page' : undefined}
              onClick={() => onChangeWorkspace('account')}
              className={`shrink-0 py-1.5 px-3 rounded-full text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                activeWorkspace === 'account'
                  ? 'bg-ink text-white'
                  : 'bg-app text-ink-muted hover:text-ink'
              }`}
            >
              Akun
            </button>
          )}
          {isOwner && (
            <button
              type="button"
              aria-current={activeWorkspace === 'owner' ? 'page' : undefined}
              onClick={() => onChangeWorkspace('owner')}
              className={`shrink-0 py-1.5 px-3 rounded-full text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                activeWorkspace === 'owner'
                  ? 'bg-brand-orange text-white'
                  : 'bg-app text-ink-muted hover:text-ink'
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
