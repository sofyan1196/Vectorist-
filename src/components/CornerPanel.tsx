import React from 'react';
import { ArrowLeft, RotateCcw } from 'lucide-react';
import {
  CornerMarker,
  DEFAULT_CORNER_EDIT,
  isDefaultCornerEdit,
} from '../engine/cornerModel';
import { CornerEditMode, CornerEditSettings, CornerRadiusMode } from '../engine/types';

interface CornerPanelProps {
  settings: CornerEditSettings | undefined;
  markers: CornerMarker[];
  isCenterlineMode: boolean;
  onBackToAllTools: () => void;
  onChangeCornerEdit: (next: CornerEditSettings) => void;
  onBeginDragEdit: () => void;
  onPreviewCornerEdit: (next: CornerEditSettings) => void;
  onEndDragEdit: () => void;
  onResetAll: () => void;
}

export const CornerPanel: React.FC<CornerPanelProps> = ({
  settings,
  markers,
  isCenterlineMode,
  onBackToAllTools,
  onChangeCornerEdit,
  onBeginDragEdit,
  onPreviewCornerEdit,
  onEndDragEdit,
  onResetAll,
}) => {
  const current: CornerEditSettings = settings
    ? {
        mode: settings.mode ?? 'auto',
        sharpCount: settings.sharpCount ?? null,
        radiusMode: settings.radiusMode ?? 'default',
        relative: settings.relative ?? 0,
        manual: settings.manual ?? [],
      }
    : DEFAULT_CORNER_EDIT;

  const total = markers.length;
  const sharpTotal = markers.filter((m) => m.type === 'sharp').length;
  const roundedTotal = total - sharpTotal;
  const autoSharpCount = markers.filter((m) => m.autoType === 'sharp').length;

  const isAutoMode = current.mode === 'auto';
  const isRelativeRadius = current.radiusMode === 'relative';
  const isDefault = isDefaultCornerEdit(settings);

  const displayedSharpCount =
    current.sharpCount !== null
      ? Math.max(0, Math.min(total, current.sharpCount))
      : autoSharpCount;

  const setMode = (mode: CornerEditMode) => {
    onChangeCornerEdit({ ...current, mode });
  };

  const setRadiusMode = (radiusMode: CornerRadiusMode) => {
    onChangeCornerEdit({ ...current, radiusMode });
  };

  const handleSharpCountChange = (val: number, isDrag: boolean) => {
    const clamped = Math.max(0, Math.min(total, Math.round(val)));
    const next: CornerEditSettings = { ...current, sharpCount: clamped };
    if (isDrag) onPreviewCornerEdit(next);
    else onChangeCornerEdit(next);
  };

  const handleRelativeChange = (val: number, isDrag: boolean) => {
    const clamped = Math.max(-100, Math.min(100, Math.round(val)));
    const next: CornerEditSettings = {
      ...current,
      radiusMode: 'relative',
      relative: clamped,
    };
    if (isDrag) onPreviewCornerEdit(next);
    else onChangeCornerEdit(next);
  };

  return (
    <div className="flex flex-col gap-4" data-testid="corner-panel">
      {/* Top back button */}
      <div>
        <button
          type="button"
          onClick={onBackToAllTools}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-primary-text hover:underline cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Semua alat</span>
        </button>
      </div>

      {/* Heading + summary */}
      <div className="space-y-1.5">
        <h2 className="text-sm font-semibold text-ink">Sudut</h2>
        <p
          data-testid="corner-summary"
          className="text-xs font-medium text-ink-muted tabular-nums flex flex-wrap items-center gap-x-2 gap-y-1"
        >
          <span>{total} total</span>
          <span className="inline-flex items-center gap-1 text-success">
            <span aria-hidden="true">◆</span>
            <span>{sharpTotal} tajam</span>
          </span>
          <span className="inline-flex items-center gap-1 text-warning">
            <span aria-hidden="true">●</span>
            <span>{roundedTotal} tumpul</span>
          </span>
        </p>
      </div>

      {isCenterlineMode && (
        <div className="p-2.5 rounded-lg bg-surface-2 border border-warning/40 text-xs text-warning leading-snug">
          Edit sudut global dilewati saat mode gambar <strong>centerline</strong> aktif.
        </div>
      )}

      {/* Mode radios */}
      <fieldset className="space-y-1.5 border-t border-hairline pt-3">
        <legend className="sr-only">Mode sudut global</legend>
        {(
          [
            ['auto', 'Otomatis'],
            ['all_sharp', 'Jadikan semua sudut tajam'],
            ['all_round', 'Jadikan semua sudut tumpul'],
          ] as Array<[CornerEditMode, string]>
        ).map(([mode, label]) => (
          <label
            key={mode}
            className="flex items-center gap-2 text-xs text-ink cursor-pointer select-none py-0.5"
          >
            <input
              type="radio"
              name="corner-edit-mode"
              value={mode}
              checked={current.mode === mode}
              onChange={() => setMode(mode)}
              className="accent-primary w-3.5 h-3.5 cursor-pointer"
            />
            <span>{label}</span>
          </label>
        ))}
      </fieldset>

      {/* Sharp corners count slider */}
      <div
        className={`border-t border-hairline pt-3 space-y-2 transition-opacity ${
          isAutoMode ? '' : 'opacity-45'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="corner-sharp-count-num"
            className="text-xs font-semibold text-ink"
          >
            Sudut tajam
          </label>
          <div className="flex items-center gap-1">
            <input
              id="corner-sharp-count-num"
              type="number"
              min={0}
              max={total}
              step={1}
              disabled={!isAutoMode || total === 0}
              value={displayedSharpCount}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n)) handleSharpCountChange(n, false);
              }}
              className="w-14 px-2 py-1 text-xs font-mono tabular-nums border border-hairline-strong rounded-lg text-right bg-surface-2 text-ink disabled:opacity-50"
            />
            <button
              type="button"
              aria-label="Reset jumlah sudut tajam"
              title="Kembalikan jumlah sudut tajam ke otomatis"
              disabled={!isAutoMode || current.sharpCount === null}
              onClick={() =>
                onChangeCornerEdit({ ...current, sharpCount: null })
              }
              className="p-1.5 rounded-lg border border-hairline-strong bg-surface-2 text-ink-muted hover:text-ink hover:bg-surface-3 disabled:opacity-35 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
        <input
          id="corner-sharp-count-slider"
          aria-label="Slider jumlah sudut tajam"
          type="range"
          min={0}
          max={Math.max(0, total)}
          step={1}
          disabled={!isAutoMode || total === 0}
          value={displayedSharpCount}
          onPointerDown={onBeginDragEdit}
          onChange={(e) => handleSharpCountChange(Number(e.target.value), true)}
          onPointerUp={onEndDragEdit}
          onKeyUp={onEndDragEdit}
          onBlur={onEndDragEdit}
          className="w-full accent-primary cursor-pointer disabled:cursor-not-allowed"
        />
        <div className="flex items-center justify-between text-xs text-ink-subtle">
          <span>Lebih sedikit tajam</span>
          <span>Lebih banyak tajam</span>
        </div>
      </div>

      {/* Rounded corner radius */}
      <div className="border-t border-hairline pt-3 space-y-2.5">
        <div className="text-xs font-semibold text-ink">
          Radius sudut tumpul
        </div>
        <div className="space-y-1.5">
          <label className="flex items-center gap-2 text-xs text-ink cursor-pointer select-none">
            <input
              type="radio"
              name="corner-radius-mode"
              value="default"
              checked={!isRelativeRadius}
              onChange={() => setRadiusMode('default')}
              className="accent-primary w-3.5 h-3.5 cursor-pointer"
            />
            <span>Default</span>
          </label>
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs text-ink cursor-pointer select-none">
              <input
                type="radio"
                name="corner-radius-mode"
                value="relative"
                checked={isRelativeRadius}
                onChange={() => setRadiusMode('relative')}
                className="accent-primary w-3.5 h-3.5 cursor-pointer"
              />
              <span>Relatif</span>
            </label>
            <div
              className={`flex items-center gap-1 ${
                isRelativeRadius ? '' : 'opacity-45'
              }`}
            >
              <input
                id="corner-relative-num"
                aria-label="Nilai radius relatif"
                type="number"
                min={-100}
                max={100}
                step={1}
                disabled={!isRelativeRadius}
                value={current.relative}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  if (Number.isFinite(n)) handleRelativeChange(n, false);
                }}
                className="w-14 px-2 py-1 text-xs font-mono tabular-nums border border-hairline-strong rounded-lg text-right bg-surface-2 text-ink disabled:opacity-50"
              />
              <button
                type="button"
                aria-label="Reset radius relatif"
                title="Reset radius relatif ke 0"
                disabled={!isRelativeRadius || current.relative === 0}
                onClick={() =>
                  onChangeCornerEdit({ ...current, relative: 0 })
                }
                className="p-1.5 rounded-lg border border-hairline-strong bg-surface-2 text-ink-muted hover:text-ink hover:bg-surface-3 disabled:opacity-35 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        <div className={isRelativeRadius ? 'space-y-1' : 'space-y-1 opacity-45'}>
          <input
            id="corner-relative-slider"
            aria-label="Slider radius relatif sudut tumpul"
            type="range"
            min={-100}
            max={100}
            step={1}
            disabled={!isRelativeRadius}
            value={current.relative}
            onPointerDown={onBeginDragEdit}
            onChange={(e) => handleRelativeChange(Number(e.target.value), true)}
            onPointerUp={onEndDragEdit}
            onKeyUp={onEndDragEdit}
            onBlur={onEndDragEdit}
            className="w-full accent-primary cursor-pointer disabled:cursor-not-allowed"
          />
          <div className="flex items-center justify-between text-xs text-ink-subtle">
            <span>Lebih tajam</span>
            <span>Lebih bulat</span>
          </div>
        </div>
      </div>

      {/* Reset all button */}
      <button
        type="button"
        disabled={isDefault}
        onClick={onResetAll}
        className="w-full py-2 px-3 rounded-lg border border-hairline-strong bg-surface-2 hover:bg-surface-3 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-medium text-ink inline-flex items-center justify-center gap-1.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
      >
        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
        <span>Reset semua</span>
      </button>

      {/* Legend */}
      <div className="border-t border-hairline pt-3 space-y-1.5 text-xs text-ink-muted leading-snug">
        <div className="font-semibold text-ink">
          Arahkan kursor untuk memunculkan kontrol
        </div>
        <div className="flex items-center gap-2">
          <span className="text-success font-bold w-6 text-center" aria-hidden="true">
            ◆
          </span>
          <span>hijau = Tajam</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-warning font-bold w-6 text-center" aria-hidden="true">
            ●
          </span>
          <span>kuning = Tumpul</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-path font-bold w-6 text-center" aria-hidden="true">
            ◆●
          </span>
          <span>magenta = Manual</span>
        </div>
        <div className="pt-1 text-ink-subtle space-y-0.5">
          <div>klik ganda = tukar tajam/tumpul</div>
          <div>klik busur = atur radius</div>
          <div>↺ = kembalikan ke otomatis</div>
        </div>
      </div>
    </div>
  );
};
