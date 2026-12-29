import React, { useEffect, useState } from 'react';
import {
  BookmarkPlus,
  Check,
  Clock,
  FolderOpen,
  LogIn,
  Pencil,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { SavedConversionRecord } from '../services/historyService';

interface HistoryDrawerProps {
  open: boolean;
  onClose: () => void;
  userUid: string | null;
  userName: string | null;
  authReady: boolean;
  items: SavedConversionRecord[];
  loading: boolean;
  saving: boolean;
  error: string | null;
  canSaveCurrent: boolean;
  defaultTitle: string;
  onSignIn: () => void;
  onSaveCurrent: (title: string) => void;
  onLoadItem: (item: SavedConversionRecord) => void;
  onRenameItem: (id: string, nextTitle: string) => void;
  onDeleteItem: (id: string) => void;
}

export const HistoryDrawer: React.FC<HistoryDrawerProps> = ({
  open,
  onClose,
  userUid,
  userName,
  authReady,
  items,
  loading,
  saving,
  error,
  canSaveCurrent,
  defaultTitle,
  onSignIn,
  onSaveCurrent,
  onLoadItem,
  onRenameItem,
  onDeleteItem,
}) => {
  const [titleDraft, setTitleDraft] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const filtered = searchTerm.trim()
    ? items.filter((item) =>
        item.title.toLowerCase().includes(searchTerm.trim().toLowerCase())
      )
    : items;

  const formatDate = (ms: number) => {
    try {
      return new Intl.DateTimeFormat('id-ID', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(ms));
    } catch {
      return '';
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Riwayat Konversi Tersimpan"
      className="fixed inset-0 z-50 flex justify-end bg-[#2d2c2b]/45 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-surface-1 h-full border-l border-hairline shadow-[var(--shadow-float)] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-hairline flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-primary-text" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-ink">
              Riwayat Konversi
            </h2>
          </div>
          <button
            type="button"
            aria-label="Tutup panel riwayat"
            onClick={onClose}
            className="p-1.5 rounded-lg text-ink-subtle hover:bg-surface-2 hover:text-ink cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {!authReady ? (
            <div className="py-10 text-center text-xs text-ink-subtle">
              Memeriksa sesi akun...
            </div>
          ) : !userUid ? (
            <div className="p-5 rounded-xl bg-surface-2 border border-hairline space-y-3 text-center">
              <p className="text-xs text-ink-muted leading-relaxed">
                Masuk dengan akun Google untuk menyimpan parameter, hasil vektor
                SVG, dan riwayat konversi Anda ke cloud agar dapat dimuat ulang
                kapan saja.
              </p>
              <button
                type="button"
                onClick={onSignIn}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 bg-primary hover:bg-primary-hover text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
              >
                <LogIn className="w-4 h-4" aria-hidden="true" />
                <span>Masuk dengan Google</span>
              </button>
            </div>
          ) : (
            <>
              <div className="p-3.5 rounded-xl bg-surface-2 border border-path/40 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-ink">
                    Simpan Konversi Saat Ini
                  </span>
                  <span className="text-xs text-ink-muted truncate max-w-[160px]">
                    {userName ?? 'Akun Aktif'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    maxLength={120}
                    aria-label="Judul konversi untuk disimpan"
                    placeholder={defaultTitle}
                    value={titleDraft}
                    onChange={(e) => setTitleDraft(e.target.value)}
                    className="flex-1 px-3 py-1.5 text-xs bg-surface-1 text-ink placeholder:text-ink-subtle border border-hairline-strong rounded-lg focus:outline-none focus:border-path"
                  />
                  <button
                    type="button"
                    disabled={!canSaveCurrent || saving}
                    onClick={() => {
                      const finalTitle = titleDraft.trim() || defaultTitle;
                      onSaveCurrent(finalTitle);
                      setTitleDraft('');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-primary hover:bg-primary-hover disabled:opacity-40 text-white text-xs font-semibold rounded-lg transition-colors shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{saving ? 'Menyimpan...' : 'Simpan'}</span>
                  </button>
                </div>
              </div>

              {error && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-surface-2 border border-danger/40 text-xs text-danger"
                >
                  {error}
                </div>
              )}

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-ink-subtle absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  aria-label="Cari riwayat konversi"
                  placeholder="Cari nama konversi..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-hairline rounded-lg bg-surface-2 text-ink placeholder:text-ink-subtle focus:outline-none focus:border-path"
                />
              </div>

              {loading ? (
                <div className="space-y-2.5 animate-pulse">
                  <div className="h-20 bg-surface-2 rounded-xl" />
                  <div className="h-20 bg-surface-2 rounded-xl" />
                </div>
              ) : filtered.length === 0 ? (
                <div className="py-8 text-center text-xs text-ink-subtle">
                  {items.length === 0
                    ? 'Belum ada riwayat konversi tersimpan.'
                    : 'Tidak ada riwayat yang cocok dengan pencarian.'}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filtered.map((item) => {
                    const thumbDataUrl =
                      !item.svgTruncated && item.svgContent
                        ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(item.svgContent)}`
                        : null;
                    const isEditing = editingId === item.id;

                    return (
                      <div
                        key={item.id}
                        className="p-3 rounded-xl border border-hairline bg-surface-2 hover:border-hairline-strong transition-colors flex gap-3 items-start"
                      >
                        <div className="w-16 h-16 rounded-lg border border-hairline checkerboard-bg shrink-0 overflow-hidden flex items-center justify-center">
                          {thumbDataUrl ? (
                            <img
                              src={thumbDataUrl}
                              alt={item.title}
                              className="w-full h-full object-contain"
                            />
                          ) : (
                            <div className="grid grid-cols-2 gap-0.5 p-1.5 w-full h-full">
                              {item.paletteHexes.slice(0, 4).map((hex, i) => (
                                <span
                                  key={`${item.id}-${i}`}
                                  className="rounded-xs border border-hairline-strong"
                                  style={{ backgroundColor: hex }}
                                />
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex-1 min-w-0 space-y-1">
                          {isEditing ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                maxLength={120}
                                value={editingTitle}
                                onChange={(e) => setEditingTitle(e.target.value)}
                                className="flex-1 min-w-0 px-2 py-0.5 text-xs bg-surface-1 text-ink border border-path rounded"
                              />
                              <button
                                type="button"
                                aria-label="Simpan nama baru"
                                onClick={() => {
                                  if (editingTitle.trim()) {
                                    onRenameItem(item.id, editingTitle.trim());
                                  }
                                  setEditingId(null);
                                }}
                                className="p-1 text-success hover:bg-surface-3 rounded cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between gap-1">
                              <div className="text-xs font-semibold text-ink truncate">
                                {item.title}
                              </div>
                              <button
                                type="button"
                                aria-label="Ubah judul riwayat"
                                onClick={() => {
                                  setEditingId(item.id);
                                  setEditingTitle(item.title);
                                }}
                                className="p-1 text-ink-subtle hover:text-ink rounded cursor-pointer shrink-0"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                            </div>
                          )}

                          <div className="text-xs font-mono tabular-nums text-ink-muted">
                            {item.width}×{item.height} · {item.outputShapes}{' '}
                            bentuk · {(item.svgByteSize / 1024).toFixed(1)} KB
                          </div>

                          <div className="flex items-center justify-between gap-2 pt-1">
                            <span className="text-xs text-ink-subtle">
                              {formatDate(item.createdAtMs)}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  onLoadItem(item);
                                  onClose();
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 bg-surface-3 hover:bg-primary border border-hairline-strong hover:border-primary text-ink hover:text-white text-xs font-medium rounded-lg cursor-pointer"
                              >
                                <FolderOpen className="w-3 h-3" />
                                <span>Muat</span>
                              </button>
                              <button
                                type="button"
                                aria-label="Hapus riwayat"
                                onClick={() => onDeleteItem(item.id)}
                                className="p-1 text-ink-subtle hover:text-danger rounded cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
