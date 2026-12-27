import React, { useMemo } from 'react';
import {
  ArrowLeft,
  ChevronRight,
  Copy,
  Redo2,
  Shapes,
  Sparkles,
  Undo2,
} from 'lucide-react';
import {
  DEFAULT_GEOMETRY_EDIT,
  isDefaultGeometryEdit,
  normalizeGeometryEdit,
  PRIMITIVE_KIND_LABELS,
} from '../engine/geometryModel';
import {
  GeometryEditSettings,
  GeometryReport,
  ParameterizedShapeKind,
  SymmetryReport,
} from '../engine/types';

export type GeometrySection = 'menu' | 'symmetry' | 'repeated' | 'simplified';

interface GeometryPanelProps {
  section: GeometrySection;
  onChangeSection: (section: GeometrySection) => void;
  settings?: GeometryEditSettings;
  symmetryReport?: SymmetryReport;
  geometryReport?: GeometryReport;
  canUndo: boolean;
  canRedo: boolean;
  onBack: () => void;
  onChange: (next: GeometryEditSettings) => void;
  onUndo: () => void;
  onRedo: () => void;
}

export const GeometryPanel: React.FC<GeometryPanelProps> = ({
  section,
  onChangeSection,
  settings,
  symmetryReport,
  geometryReport,
  canUndo,
  canRedo,
  onBack,
  onChange,
  onUndo,
  onRedo,
}) => {
  const edit = useMemo(() => normalizeGeometryEdit(settings), [settings]);
  const isDefault = isDefaultGeometryEdit(edit);

  const symCount = geometryReport?.symmetryCount ?? 0;
  const repeatedGroups = geometryReport?.repeatedGroups ?? [];
  const primitives = geometryReport?.primitives ?? [];

  const primitiveBuckets = useMemo(() => {
    const map = new Map<ParameterizedShapeKind, number>();
    for (const p of primitives) {
      map.set(p.kind, (map.get(p.kind) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [primitives]);

  const toggleGroup = (id: string) => {
    const exists = edit.repeatedGroupIds.includes(id);
    const nextIds = exists
      ? edit.repeatedGroupIds.filter((g) => g !== id)
      : [...edit.repeatedGroupIds, id];
    onChange({ ...edit, repeatedGroupIds: nextIds });
  };

  const togglePrimitiveKind = (kind: ParameterizedShapeKind, enabled: boolean) => {
    const next = enabled
      ? edit.disabledPrimitiveKinds.filter((k) => k !== kind)
      : edit.disabledPrimitiveKinds.includes(kind)
        ? edit.disabledPrimitiveKinds
        : [...edit.disabledPrimitiveKinds, kind];
    onChange({ ...edit, disabledPrimitiveKinds: next });
  };

  const buttonClass =
    'px-2.5 py-1.5 border border-slate-200 rounded-md disabled:opacity-40 cursor-pointer hover:bg-slate-50';

  return (
    <div className="flex flex-col gap-3 text-xs text-slate-800">
      {section === 'menu' ? (
        <button
          type="button"
          onClick={onBack}
          className="self-start inline-flex items-center gap-1 text-blue-700 font-medium cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Semua alat
        </button>
      ) : (
        <button
          type="button"
          onClick={() => onChangeSection('menu')}
          className="self-start inline-flex items-center gap-1 text-blue-700 font-medium cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Geometri
        </button>
      )}

      <div className="flex items-center justify-between gap-2">
        <h3 className="text-lg font-semibold text-slate-900">
          {section === 'menu'
            ? 'Geometri'
            : section === 'symmetry'
              ? 'Simetri'
              : section === 'repeated'
                ? 'Bentuk berulang'
                : 'Bentuk disederhanakan'}
        </h3>
      </div>

      <label className="flex items-center gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
        <input
          type="checkbox"
          checked={edit.enabled}
          onChange={(e) => onChange({ ...edit, enabled: e.target.checked })}
          className="rounded accent-blue-600 w-4 h-4 cursor-pointer"
        />
        <span className="font-medium text-slate-900">Aktifkan geometri</span>
      </label>

      {section === 'menu' && (
        <div
          className={`flex flex-col gap-1 ${edit.enabled ? '' : 'opacity-55'}`}
        >
          <button
            type="button"
            onClick={() => onChangeSection('symmetry')}
            className="flex items-center gap-3 text-left p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
            <span className="flex-1 min-w-0">
              <span className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                Simetri
                <span className="px-1.5 rounded-full bg-slate-100 text-[10px] text-slate-600 tabular-nums">
                  {symCount}
                </span>
              </span>
              <span className="block text-[11px] text-slate-500 truncate">
                {symmetryReport?.summary ?? 'Belum ada analisis simetri.'}
              </span>
            </span>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => onChangeSection('repeated')}
            className="flex items-center gap-3 text-left p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
          >
            <Copy className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
            <span className="flex-1 min-w-0">
              <span className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                Bentuk berulang
                <span className="px-1.5 rounded-full bg-slate-100 text-[10px] text-slate-600 tabular-nums">
                  {repeatedGroups.length}
                </span>
              </span>
              <span className="block text-[11px] text-slate-500">
                Kelompok bentuk mirip warna &amp; ukuran.
              </span>
            </span>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => onChangeSection('simplified')}
            className="flex items-center gap-3 text-left p-2.5 rounded-lg border border-slate-200 hover:bg-slate-50 cursor-pointer"
          >
            <Shapes className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span className="flex-1 min-w-0">
              <span className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                Bentuk disederhanakan
                <span className="px-1.5 rounded-full bg-slate-100 text-[10px] text-slate-600 tabular-nums">
                  {primitives.length}
                </span>
              </span>
              <span className="block text-[11px] text-slate-500">
                Lingkaran, elips, persegi, segitiga &amp; bintang.
              </span>
            </span>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
          </button>
        </div>
      )}

      {section === 'symmetry' && (
        <div
          className={`flex flex-col gap-2.5 ${edit.enabled ? '' : 'opacity-50 pointer-events-none'}`}
        >
          <p className="text-[11px] text-slate-600 leading-relaxed">
            {symmetryReport?.summary ?? 'Tidak ada data simetri.'}
          </p>

          <div className="grid grid-cols-2 gap-2 text-[11px] bg-slate-50 border border-slate-200 rounded-lg p-2.5">
            <div>
              <div className="text-slate-500">Horizontal</div>
              <div className="font-mono font-semibold tabular-nums text-slate-900">
                {symmetryReport
                  ? `${Math.round(symmetryReport.horizontalScore * 100)}%`
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-slate-500">Vertikal</div>
              <div className="font-mono font-semibold tabular-nums text-slate-900">
                {symmetryReport
                  ? `${Math.round(symmetryReport.verticalScore * 100)}%`
                  : '—'}
              </div>
            </div>
          </div>

          <label className="flex items-center gap-2 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={edit.symmetry.enabled}
              onChange={(e) =>
                onChange({
                  ...edit,
                  symmetry: { ...edit.symmetry, enabled: e.target.checked },
                })
              }
              className="rounded accent-blue-600 w-4 h-4 cursor-pointer"
            />
            <span className="font-medium">Aktifkan penyesuaian simetri</span>
          </label>

          <div className="flex flex-col gap-2 pl-6">
            <label
              className={`flex items-center gap-2 ${
                edit.symmetry.enabled && symmetryReport?.hasHorizontal
                  ? 'cursor-pointer'
                  : 'opacity-50'
              }`}
            >
              <input
                type="checkbox"
                disabled={!edit.symmetry.enabled || !symmetryReport?.hasHorizontal}
                checked={edit.symmetry.horizontal}
                onChange={(e) =>
                  onChange({
                    ...edit,
                    symmetry: { ...edit.symmetry, horizontal: e.target.checked },
                  })
                }
                className="rounded accent-blue-600 w-3.5 h-3.5"
              />
              <span>
                Cermin Horizontal{' '}
                {!symmetryReport?.hasHorizontal && (
                  <span className="text-[10px] text-slate-400">(tidak terdeteksi)</span>
                )}
              </span>
            </label>

            <label
              className={`flex items-center gap-2 ${
                edit.symmetry.enabled && symmetryReport?.hasVertical
                  ? 'cursor-pointer'
                  : 'opacity-50'
              }`}
            >
              <input
                type="checkbox"
                disabled={!edit.symmetry.enabled || !symmetryReport?.hasVertical}
                checked={edit.symmetry.vertical}
                onChange={(e) =>
                  onChange({
                    ...edit,
                    symmetry: { ...edit.symmetry, vertical: e.target.checked },
                  })
                }
                className="rounded accent-cyan-600 w-3.5 h-3.5"
              />
              <span>
                Cermin Vertikal{' '}
                {!symmetryReport?.hasVertical && (
                  <span className="text-[10px] text-slate-400">(tidak terdeteksi)</span>
                )}
              </span>
            </label>
          </div>
        </div>
      )}

      {section === 'repeated' && (
        <div
          className={`flex flex-col gap-2 ${edit.enabled ? '' : 'opacity-50 pointer-events-none'}`}
        >
          <p className="text-[11px] text-slate-500">
            Centang kelompok untuk menyamakan ukuran bentuk primitif di dalamnya.
          </p>
          {repeatedGroups.length === 0 ? (
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-500">
              Tidak ada kelompok bentuk berulang terdeteksi pada gambar ini.
            </div>
          ) : (
            <div className="flex flex-col gap-1.5 max-h-60 overflow-y-auto pr-0.5">
              {repeatedGroups.map((group) => {
                const checked = edit.repeatedGroupIds.includes(group.id);
                const label =
                  group.kind === 'freeform'
                    ? 'Bentuk bebas'
                    : PRIMITIVE_KIND_LABELS[group.kind];
                return (
                  <label
                    key={group.id}
                    className={`flex items-center gap-2.5 p-2 rounded-lg border cursor-pointer ${
                      checked
                        ? 'bg-amber-50 border-amber-300'
                        : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleGroup(group.id)}
                      className="rounded accent-amber-600 w-3.5 h-3.5 shrink-0 cursor-pointer"
                    />
                    <span
                      className="w-4 h-4 rounded-sm border border-slate-300 shrink-0"
                      style={{ backgroundColor: group.colorHex.slice(0, 7) }}
                    />
                    <span className="flex-1 min-w-0">
                      <span className="block font-medium text-slate-900 truncate">
                        {label} ({group.regionIds.length} bentuk)
                      </span>
                      <span className="block text-[10px] font-mono tabular-nums text-slate-500">
                        ~{Math.round(group.avgWidth)}×{Math.round(group.avgHeight)} px
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}

      {section === 'simplified' && (
        <div
          className={`flex flex-col gap-2 ${edit.enabled ? '' : 'opacity-50 pointer-events-none'}`}
        >
          <p className="text-[11px] text-slate-500">
            Matikan jenis bentuk jika ingin mengekspornya sebagai kurva bebas.
          </p>
          {primitiveBuckets.length === 0 ? (
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-500">
              Tidak ada bentuk primitif geometris terdeteksi.
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {primitiveBuckets.map(([kind, count]) => {
                const isKindEnabled = !edit.disabledPrimitiveKinds.includes(kind);
                return (
                  <label
                    key={kind}
                    className={`flex items-center justify-between gap-2 p-2 rounded-lg border cursor-pointer ${
                      isKindEnabled
                        ? 'bg-emerald-50/70 border-emerald-200'
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={isKindEnabled}
                        onChange={(e) => togglePrimitiveKind(kind, e.target.checked)}
                        className="rounded accent-emerald-600 w-3.5 h-3.5 cursor-pointer"
                      />
                      <span className="font-medium text-slate-900">
                        {PRIMITIVE_KIND_LABELS[kind]}
                      </span>
                    </span>
                    <span className="px-1.5 rounded-full bg-white border border-slate-200 text-[10px] font-mono tabular-nums text-slate-700">
                      {count}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="flex gap-2 pt-1 border-t border-slate-100">
        <button
          type="button"
          disabled={!canUndo}
          onClick={onUndo}
          className={buttonClass}
          aria-label="Urungkan"
        >
          <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          disabled={!canRedo}
          onClick={onRedo}
          className={buttonClass}
          aria-label="Ulangi"
        >
          <Redo2 className="w-3.5 h-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          disabled={isDefault}
          onClick={() => onChange({ ...DEFAULT_GEOMETRY_EDIT, symmetry: { ...DEFAULT_GEOMETRY_EDIT.symmetry }, repeatedGroupIds: [], disabledPrimitiveKinds: [], disabledShapeIds: [] })}
          className={`${buttonClass} ml-auto`}
        >
          Reset semua
        </button>
      </div>
    </div>
  );
};
