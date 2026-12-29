import React, { useMemo, useState } from 'react';
import {
  Eraser,
  ImagePlus,
  Lock,
  Merge,
  Trash2,
  Unlock,
} from 'lucide-react';
import { SAMPLE_IMAGES, SampleRasterItem } from '../engine/sampleImages';
import { PaletteEntry, PaletteRule } from '../engine/types';
import {
  getSampleDisplayMeta,
  getSampleThumbnailUrl,
} from './samplePresets';

interface PalettePanelProps {
  activeSampleId: string | null;
  uploadedFileName: string | null;
  onSelectSample: (sample: SampleRasterItem) => void;
  onTriggerUpload: () => void;
  palette: PaletteEntry[];
  paletteRules: PaletteRule[];
  paletteTolerance: number;
  gapFillerColors: string[];
  onChangeTolerance: (val: number) => void;
  onAddPaletteRule: (rule: Omit<PaletteRule, 'id'>) => void;
  onRemovePaletteRule: (id: string) => void;
  embedded?: boolean;
}

export const PalettePanel: React.FC<PalettePanelProps> = ({
  activeSampleId,
  uploadedFileName,
  onSelectSample,
  onTriggerUpload,
  palette,
  paletteRules,
  paletteTolerance,
  gapFillerColors,
  onChangeTolerance,
  onAddPaletteRule,
  onRemovePaletteRule,
  embedded = false,
}) => {
  const [mergeSource, setMergeSource] = useState<string | null>(null);

  const sampleThumbs = useMemo(() => {
    const map: Record<string, string> = {};
    for (const sample of SAMPLE_IMAGES) {
      map[sample.id] = getSampleThumbnailUrl(sample);
    }
    return map;
  }, []);

  const handleMergeClick = (hex: string) => {
    if (!mergeSource) {
      setMergeSource(hex);
      return;
    }
    if (mergeSource !== hex) {
      onAddPaletteRule({
        sourceHex: mergeSource,
        targetHex: hex,
        locked: false,
        action: 'merge',
      });
    }
    setMergeSource(null);
  };

  const containerClass = embedded
    ? 'flex flex-col gap-5'
    : 'bg-surface-1 border border-hairline rounded-[20px] p-4 flex flex-col gap-5';

  return (
    <aside className={containerClass}>
      <div>
        <div className="flex items-center justify-between mb-2.5">
          <h2 className="text-sm font-bold text-ink">
            Contoh Siap Uji
          </h2>
          <button
            type="button"
            onClick={onTriggerUpload}
            className="text-xs font-bold text-primary-text hover:underline inline-flex items-center gap-1 min-h-[44px] md:min-h-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Unggah File</span>
          </button>
        </div>

        {uploadedFileName && (
          <div className="mb-2.5 px-3 py-2 rounded-xl bg-brand-orange-soft border border-brand-orange/40 text-xs text-ink flex items-center justify-between gap-2">
            <span className="truncate font-semibold">{uploadedFileName}</span>
            <span className="font-bold text-[#a8440e] shrink-0">Kustom</span>
          </div>
        )}

        <div className="flex flex-col gap-2">
          {SAMPLE_IMAGES.map((sample) => {
            const isSelected = activeSampleId === sample.id;
            const meta = getSampleDisplayMeta(sample);
            const thumb = sampleThumbs[sample.id];
            return (
              <button
                key={sample.id}
                type="button"
                onClick={() => onSelectSample(sample)}
                className={`w-full text-left p-2 min-h-[56px] rounded-xl border transition-all cursor-pointer flex items-center gap-2.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                  isSelected
                    ? 'bg-brand-orange-soft/65 text-ink border-brand-orange shadow-[0_2px_8px_rgba(244,125,49,0.14)]'
                    : 'bg-app hover:bg-surface-2 text-ink border-hairline hover:border-hairline-strong'
                }`}
              >
                <div className="w-11 h-11 rounded-lg bg-white border border-hairline overflow-hidden shrink-0 flex items-center justify-center p-0.5">
                  {thumb ? (
                    <img
                      src={thumb}
                      alt={meta.name}
                      className="w-full h-full object-contain"
                    />
                  ) : null}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    {isSelected && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-brand-orange shrink-0"
                        aria-hidden="true"
                      />
                    )}
                    <span className="text-xs font-bold text-ink truncate">
                      {meta.name}
                    </span>
                  </div>
                  <p className="text-[11px] leading-snug text-ink-muted line-clamp-2 mt-0.5">
                    {meta.subtitle}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="border-t border-hairline pt-4">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-sm font-semibold text-ink">
            Palet &amp; Segmentasi ARGB
          </h2>
          <span className="font-mono text-xs tabular-nums text-ink-subtle">
            {palette.length} warna
          </span>
        </div>

        <div className="mb-3">
          <div className="flex items-center justify-between text-xs text-ink-muted mb-1">
            <label htmlFor="argb-tolerance">Toleransi Jarak ARGB</label>
            <span className="font-mono tabular-nums font-medium text-ink">
              {paletteTolerance}
            </span>
          </div>
          <input
            id="argb-tolerance"
            type="range"
            min={2}
            max={96}
            step={2}
            value={paletteTolerance}
            onChange={(e) => onChangeTolerance(Number(e.target.value))}
            className="w-full accent-primary cursor-pointer"
          />
          <p className="text-xs text-ink-subtle mt-1 leading-snug">
            Turunkan nilai jika warna mirip ikut tergabung; naikkan untuk meredam bintik JPEG.
          </p>
        </div>

        {mergeSource && (
          <div className="mb-2.5 px-2.5 py-2 rounded-lg bg-surface-2 border border-warning/50 text-xs text-warning flex items-center justify-between gap-2">
            <span>Pilih warna tujuan penggabungan</span>
            <button
              type="button"
              onClick={() => setMergeSource(null)}
              className="font-semibold underline cursor-pointer"
            >
              Batal
            </button>
          </div>
        )}

        <div className="flex flex-col gap-1.5 max-h-[260px] overflow-y-auto pr-1">
          {palette.length === 0 ? (
            <p className="text-xs text-ink-subtle py-2">
              Tidak ada warna aktif (semua dipetakan ke transparan).
            </p>
          ) : (
            palette.map((entry) => {
              const isMergePending = mergeSource === entry.hex;
              return (
                <div
                  key={entry.hex}
                  className={`flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs ${
                    isMergePending
                      ? 'border-warning bg-surface-2'
                      : 'border-hairline bg-surface-2'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-7 h-7 rounded border border-hairline-strong shrink-0"
                      style={{
                        backgroundColor: entry.displayHex,
                        opacity: entry.alpha / 255,
                      }}
                      title={entry.hex}
                    />
                    <div className="min-w-0">
                      <div className="font-mono text-xs font-medium text-ink truncate">
                        {entry.hex}
                      </div>
                      <div className="font-mono text-xs tabular-nums text-ink-subtle">
                        {entry.percentage.toFixed(1)}%
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-0.5 shrink-0 ml-auto">
                    <button
                      type="button"
                      aria-label={`Kunci warna ${entry.hex}`}
                      title="Kunci warna"
                      onClick={() =>
                        onAddPaletteRule({
                          sourceHex: entry.hex,
                          targetHex: entry.hex,
                          locked: !entry.locked,
                          action: 'keep',
                        })
                      }
                      className={`w-11 h-11 md:w-7 md:h-7 inline-flex items-center justify-center rounded hover:bg-surface-3 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                        entry.locked ? 'text-primary-text' : 'text-ink-subtle hover:text-ink'
                      }`}
                    >
                      {entry.locked ? (
                        <Lock className="w-3.5 h-3.5" />
                      ) : (
                        <Unlock className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      aria-label={`Gabungkan warna ${entry.hex}`}
                      title="Gabungkan ke warna lain"
                      onClick={() => handleMergeClick(entry.hex)}
                      className={`w-11 h-11 md:w-7 md:h-7 inline-flex items-center justify-center rounded hover:bg-surface-3 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                        isMergePending ? 'text-warning' : 'text-ink-subtle hover:text-ink'
                      }`}
                    >
                      <Merge className="w-3.5 h-3.5" />
                    </button>

                    <label
                      className="w-11 h-11 md:w-7 md:h-7 inline-flex items-center justify-center rounded hover:bg-surface-3 text-ink-subtle transition-colors cursor-pointer"
                      title="Petakan ulang warna"
                    >
                      <span className="sr-only">
                        Petakan ulang warna {entry.hex}
                      </span>
                      <span
                        className="block w-3.5 h-3.5 rounded-full border border-hairline-strong"
                        style={{ backgroundColor: entry.displayHex }}
                      />
                      <input
                        type="color"
                        value={entry.displayHex}
                        onChange={(e) =>
                          onAddPaletteRule({
                            sourceHex: entry.hex,
                            targetHex: `${e.target.value.toUpperCase()}FF`,
                            locked: false,
                            action: 'remap',
                          })
                        }
                        className="sr-only"
                      />
                    </label>

                    <button
                      type="button"
                      aria-label={`Hapus latar warna ${entry.hex}`}
                      title="Petakan ke transparan (#00000000)"
                      onClick={() =>
                        onAddPaletteRule({
                          sourceHex: entry.hex,
                          targetHex: '#00000000',
                          locked: false,
                          action: 'transparent',
                        })
                      }
                      className="w-11 h-11 md:w-7 md:h-7 inline-flex items-center justify-center rounded hover:bg-surface-3 text-ink-subtle hover:text-danger transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
                    >
                      <Eraser className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {paletteRules.length > 0 && (
          <div className="mt-3 pt-3 border-t border-hairline">
            <div className="text-xs font-medium text-ink-muted mb-1.5">
              Aturan Palet Aktif ({paletteRules.length})
            </div>
            <div className="flex flex-col gap-1">
              {paletteRules.map((rule) => (
                <div
                  key={rule.id}
                  className="flex items-center justify-between gap-2 text-xs font-mono bg-surface-2 border border-hairline rounded px-2 py-1"
                >
                  <span className="truncate text-ink-muted">
                    {rule.sourceHex} →{' '}
                    {rule.action === 'transparent'
                      ? '#00000000'
                      : rule.locked
                        ? 'Terkunci'
                        : rule.targetHex}
                  </span>
                  <button
                    type="button"
                    aria-label={`Hapus aturan ${rule.sourceHex}`}
                    onClick={() => onRemovePaletteRule(rule.id)}
                    className="text-ink-subtle hover:text-danger cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {gapFillerColors.length > 0 && (
          <div className="mt-3 pt-3 border-t border-hairline">
            <div className="text-xs text-ink-subtle leading-relaxed">
              <span className="font-medium text-ink">
                Warna Campuran Gap Filler ({gapFillerColors.length}):
              </span>{' '}
              dihasilkan di belakang batas bertetangga untuk mencegah celah
              render putih tipis.
            </div>
            <div className="flex flex-wrap gap-1 mt-1.5">
              {gapFillerColors.slice(0, 12).map((hex) => (
                <span
                  key={hex}
                  title={`Gap filler: ${hex}`}
                  className="w-3.5 h-3.5 rounded border border-hairline-strong"
                  style={{ backgroundColor: hex.slice(0, 7) }}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
