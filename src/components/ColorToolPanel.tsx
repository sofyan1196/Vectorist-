import React, { useState } from 'react';
import { ArrowLeft, Redo2, Undo2 } from 'lucide-react';
import { mergeColors, originalsOf, recolor, splitColor } from '../engine/paletteOps';
import { PaletteEntry, PaletteRule } from '../engine/types';

type Action = 'merge' | 'split' | 'edit';

interface ColorToolPanelProps {
  palette: PaletteEntry[];
  rules: PaletteRule[];
  maxColors: number;
  canUndo: boolean;
  canRedo: boolean;
  onBack: () => void;
  onChange: (rules: PaletteRule[], maxColors: number) => void;
  onUndo: () => void;
  onRedo: () => void;
}

const HINTS: Record<Action, string> = {
  merge: 'Klik warna yang akan dilebur, lalu klik warna tujuan.',
  split: 'Klik warna gabungan untuk memisahkannya kembali.',
  edit: 'Klik warna, lalu pilih warna penggantinya.',
};

export const ColorToolPanel: React.FC<ColorToolPanelProps> = ({
  palette,
  rules,
  maxColors,
  canUndo,
  canRedo,
  onBack,
  onChange,
  onUndo,
  onRedo,
}) => {
  const [action, setAction] = useState<Action>('merge');
  const [picked, setPicked] = useState<string | null>(null);
  const [draft, setDraft] = useState('#000000');
  const colors = palette.filter((p) => !p.isTransparent && !p.isGapFillerColor);
  const current = colors.find((p) => p.hex === picked);

  const handlePick = (entry: PaletteEntry) => {
    if (action === 'split') {
      onChange(splitColor(rules, entry.hex), maxColors);
      return;
    }
    if (action === 'merge' && picked && picked !== entry.hex) {
      onChange(mergeColors(rules, picked, entry.hex), maxColors);
      setPicked(null);
      return;
    }
    setPicked(picked === entry.hex ? null : entry.hex);
    setDraft(entry.displayHex);
  };

  const button = 'px-2.5 py-1.5 bg-surface-2 border border-hairline-strong hover:bg-surface-3 text-ink rounded-lg disabled:opacity-40 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text';

  return (
    <div className="flex flex-col gap-3 text-xs text-ink">
      <button type="button" onClick={onBack} className="self-start inline-flex items-center gap-1 text-primary-text hover:underline font-medium cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text">
        <ArrowLeft className="w-3.5 h-3.5" /> Semua alat
      </button>
      <h3 className="text-lg font-semibold text-ink">
        Palet <span className="text-xs font-normal text-ink-subtle tabular-nums">{colors.length} warna</span>
      </h3>

      <div className="flex flex-wrap items-center justify-center gap-2 py-2">
        {colors.map((entry) => {
          const size = Math.round(30 + Math.sqrt(entry.percentage) * 6);
          const originals = originalsOf(rules, entry.hex);
          return (
            <button
              key={entry.hex}
              type="button"
              title={`${entry.displayHex} · ${entry.percentage.toFixed(1)}%`}
              aria-label={`Warna ${entry.displayHex}`}
              aria-pressed={picked === entry.hex}
              onClick={() => handlePick(entry)}
              className={`rounded-full flex flex-wrap items-center justify-center content-center gap-0.5 shadow-md border cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                picked === entry.hex ? 'border-path ring-2 ring-primary-text' : 'border-hairline-strong'
              }`}
              style={{ width: size, height: size, backgroundColor: entry.displayHex }}
            >
              {originals.slice(0, 6).map((hex) => (
                <span key={hex} className="w-2.5 h-2.5 rounded-full border border-white/80 shadow-sm" style={{ backgroundColor: hex.slice(0, 7) }} />
              ))}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-3 gap-1 p-1 bg-surface-2 border border-hairline rounded-lg">
        {(
          [
            ['merge', 'Gabung'],
            ['split', 'Pisah'],
            ['edit', 'Ubah'],
          ] as Array<[Action, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={action === id}
            onClick={() => {
              setAction(id);
              setPicked(null);
            }}
            className={`py-1 rounded-md font-medium cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${action === id ? 'bg-surface-3 text-ink border border-hairline-strong' : 'text-ink-muted hover:text-ink border border-transparent'}`}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="text-xs text-ink-subtle">{HINTS[action]}</p>

      {action === 'edit' && current && (
        <div className="flex items-center gap-2">
          <input type="color" aria-label="Warna pengganti" value={draft} onChange={(e) => setDraft(e.target.value)} className="w-10 h-8 bg-surface-2 border border-hairline-strong rounded cursor-pointer" />
          <span className="font-mono text-ink">{draft.toUpperCase()}</span>
          <button
            type="button"
            className={`${button} ml-auto`}
            onClick={() => {
              onChange(recolor(rules, current.hex, `${draft.toUpperCase()}${current.hex.slice(7)}`), maxColors);
              setPicked(null);
            }}
          >
            Terapkan
          </button>
        </div>
      )}

      <div>
        <div className="font-semibold text-ink mb-1.5">Preset jumlah warna</div>
        <div className="flex flex-wrap gap-1">
          {[0, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16].map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={maxColors === n}
              onClick={() => onChange(rules, n)}
              className={`h-7 min-w-7 px-2 rounded-full border text-xs tabular-nums cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                maxColors === n ? 'bg-primary border-primary text-white' : 'bg-surface-2 border-hairline text-ink-muted hover:border-hairline-strong hover:text-ink'
              }`}
            >
              {n === 0 ? 'Otomatis' : n}
            </button>
          ))}
        </div>
      </div>

      <div className="flex gap-2">
        <button type="button" disabled={!canUndo} onClick={onUndo} className={button} aria-label="Urungkan">
          <Undo2 className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={!canRedo} onClick={onRedo} className={button} aria-label="Ulangi">
          <Redo2 className="w-3.5 h-3.5" />
        </button>
        <button type="button" disabled={rules.length === 0 && maxColors === 0} onClick={() => onChange([], 0)} className={`${button} ml-auto`}>
          Reset semua
        </button>
      </div>
    </div>
  );
};
