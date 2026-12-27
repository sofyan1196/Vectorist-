import React from 'react';
import { ArrowLeft, Redo2, Undo2 } from 'lucide-react';
import { BackgroundEdit } from '../engine/types';

interface BackgroundPanelProps {
  edit: BackgroundEdit;
  autoRemove: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onBack: () => void;
  onChange: (next: BackgroundEdit) => void;
  onChangeAutoRemove: (value: boolean) => void;
  onUndo: () => void;
  onRedo: () => void;
}

export const BackgroundPanel: React.FC<BackgroundPanelProps> = ({
  edit,
  autoRemove,
  canUndo,
  canRedo,
  onBack,
  onChange,
  onChangeAutoRemove,
  onUndo,
  onRedo,
}) => (
  <div className="flex flex-col gap-3 text-xs text-ink">
    <button type="button" onClick={onBack} className="self-start inline-flex items-center gap-1 text-primary-text hover:underline font-medium cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text">
      <ArrowLeft className="w-3.5 h-3.5" /> Semua alat
    </button>
    <h3 className="text-lg font-semibold text-ink">Latar Belakang</h3>
    <label className="flex items-center gap-2 cursor-pointer text-ink-muted">
      <input type="checkbox" className="accent-primary" checked={edit.remove} onChange={(e) => onChange({ ...edit, remove: e.target.checked })} />
      Hapus latar belakang
    </label>
    <fieldset className="flex items-center gap-4 text-ink-muted">
      <legend className="font-semibold text-ink mb-1">Mode</legend>
      {(['mask', 'color'] as const).map((mode) => (
        <label key={mode} className="flex items-center gap-1.5 cursor-pointer">
          <input type="radio" name="bg-mode" className="accent-primary" checked={edit.mode === mode} onChange={() => onChange({ ...edit, mode })} />
          {mode === 'mask' ? 'Bentuk' : 'Warna'}
        </label>
      ))}
    </fieldset>
    <p className="text-xs text-ink-subtle">
      {edit.mode === 'mask'
        ? 'Klik satu bentuk di gambar untuk menandai atau membatalkan sebagai latar.'
        : 'Klik bentuk untuk menandai semua bentuk berwarna sama.'}
    </p>
    <div className="flex gap-2">
      <button type="button" disabled={!canUndo} onClick={onUndo} className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-surface-2 border border-hairline-strong hover:bg-surface-3 text-ink rounded-lg disabled:opacity-40 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text">
        <Undo2 className="w-3.5 h-3.5" /> Urungkan
      </button>
      <button type="button" disabled={!canRedo} onClick={onRedo} className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-surface-2 border border-hairline-strong hover:bg-surface-3 text-ink rounded-lg disabled:opacity-40 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text">
        <Redo2 className="w-3.5 h-3.5" /> Ulangi
      </button>
      <button type="button" disabled={edit.points.length + edit.colors.length === 0} onClick={() => onChange({ ...edit, points: [], colors: [] })} className="ml-auto px-2.5 py-1.5 bg-surface-2 border border-hairline-strong hover:bg-surface-3 text-ink rounded-lg disabled:opacity-40 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text">
        Reset
      </button>
    </div>
    <label className="flex items-start gap-2 p-2.5 rounded-lg bg-surface-2 border border-hairline text-ink-muted cursor-pointer">
      <input type="checkbox" className="mt-0.5 accent-primary" checked={autoRemove} onChange={(e) => onChangeAutoRemove(e.target.checked)} />
      Hapus latar otomatis untuk gambar baru
    </label>
  </div>
);
