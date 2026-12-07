import React, { useState } from 'react';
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
}) => {
  const [mergeSource, setMergeSource] = useState<string | null>(null);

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

  return (
    <aside className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col gap-5">
      <div>
        <div className="flex items-center justify-between mb-2.5">
          <h2 className="text-sm font-semibold text-slate-900">
            Sumber Gambar Raster
          </h2>
          <button
            type="button"
            onClick={onTriggerUpload}
            className="text-xs font-medium text-blue-600 hover:text-blue-700 inline-flex items-center gap-1 cursor-pointer"
          >
            <ImagePlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Pilih File</span>
          </button>
        </div>

        {uploadedFileName && (
          <div className="mb-2.5 px-3 py-2 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-900 flex items-center justify-between gap-2">
            <span className="truncate font-medium">{uploadedFileName}</span>
            <span className="text-blue-700 shrink-0">Kustom</span>
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          {SAMPLE_IMAGES.map((sample) => {
            const isSelected = activeSampleId === sample.id;
            return (
              <button
                key={sample.id}
                type="button"
                onClick={() => onSelectSample(sample)}
                className={`w-full text-left px-3 py-2 rounded-lg border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200'
                }`}
              >
                <div className="text-xs font-semibold truncate">
                  {sample.name}
                </div>
                <div
                  className={`text-[11px] truncate mt-0.5 ${
                    isSelected ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  {sample.subtitle}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="border-t border-slate-200 pt-4">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Palet &amp; Segmentasi ARGB
          </h2>
          <span className="font-mono text-xs tabular-nums text-slate-500">
            {palette.length} warna
          </span>
        </div>

        <div className="mb-3">
          <div className="flex items-center justify-between text-xs text-slate-600 mb-1">
            <label htmlFor="argb-tolerance">Toleransi Jarak ARGB</label>
            <span className="font-mono tabular-nums font-medium text-slate-900">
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
            className="w-full accent-blue-600 cursor-pointer"
          />
          <p className="text-[11px] text-slate-500 mt-1 leading-snug">
            Turunkan nilai jika warna mirip ikut tergabung; naikkan untuk meredam bintik JPEG.
          </p>
        </div>

        {mergeSource && (
          <div className="mb-2.5 px-2.5 py-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-center justify-between gap-2">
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
            <p className="text-xs text-slate-500 py-2">
              Tidak ada warna aktif (semua dipetakan ke transparan).
            </p>
          ) : (
            palette.map((entry) => {
              const isMergePending = mergeSource === entry.hex;
              return (
                <div
                  key={entry.hex}
                  className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-xs ${
                    isMergePending
                      ? 'border-amber-400 bg-amber-50'
                      : 'border-slate-200 bg-slate-50/70'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-4 h-4 rounded border border-slate-300 shrink-0"
                      style={{
                        backgroundColor: entry.displayHex,
                        opacity: entry.alpha / 255,
                      }}
                      title={entry.hex}
                    />
                    <div className="min-w-0">
                      <div className="font-mono text-[11px] font-medium text-slate-900 truncate">
                        {entry.hex}
                      </div>
                      <div className="font-mono text-[10px] tabular-nums text-slate-500">
                        {entry.percentage.toFixed(1)}%
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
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
                      className={`p-1.5 rounded hover:bg-slate-200 transition-colors cursor-pointer ${
                        entry.locked ? 'text-blue-600' : 'text-slate-500'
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
                      className={`p-1.5 rounded hover:bg-slate-200 transition-colors cursor-pointer ${
                        isMergePending ? 'text-amber-600' : 'text-slate-500'
                      }`}
                    >
                      <Merge className="w-3.5 h-3.5" />
                    </button>

                    <label
                      className="p-1.5 rounded hover:bg-slate-200 text-slate-500 transition-colors cursor-pointer"
                      title="Petakan ulang warna"
                    >
                      <span className="sr-only">
                        Petakan ulang warna {entry.hex}
                      </span>
                      <span
                        className="block w-3.5 h-3.5 rounded-full border border-slate-400"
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
                      className="p-1.5 rounded hover:bg-rose-100 text-slate-500 hover:text-rose-700 transition-colors cursor-pointer"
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
          <div className="mt-3 pt-3 border-t border-slate-200">
            <div className="text-xs font-medium text-slate-700 mb-1.5">
              Aturan Palet Aktif ({paletteRules.length})
            </div>
            <div className="flex flex-col gap-1">
              {paletteRules.map((rule) => (
                <div
                  key={rule.id}
                  className="flex items-center justify-between gap-2 text-[11px] font-mono bg-slate-50 border border-slate-200 rounded px-2 py-1"
                >
                  <span className="truncate text-slate-700">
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
                    className="text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {gapFillerColors.length > 0 && (
          <div className="mt-3 pt-3 border-t border-slate-200">
            <div className="text-[11px] text-slate-600 leading-relaxed">
              <span className="font-medium text-slate-800">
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
                  className="w-3.5 h-3.5 rounded border border-slate-300"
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
