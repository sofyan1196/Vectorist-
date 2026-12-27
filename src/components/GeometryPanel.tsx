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
    'px-2.5 py-1.5 bg-surface-2 border border-hairline-strong text-ink rounded-lg disabled:opacity-40 cursor-pointer hover:bg-surface-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text';

  return (
    <div className="flex flex-col gap-3 text-xs text-ink">
      {section === 'menu' ? (
        <button
          type="button"
          onClick={onBack}
          className="self-start inline-flex items-center gap-1 text-primary-text hover:underline font-medium cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Semua alat
        </button>
      ) : (
        <button
          type="button"
          onClick={() => onChangeSection('menu')}
          className="self-start inline-flex items-center gap-1 text-primary-text hover:underline font-medium cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Geometri
        </button>
      )}

      <div className="flex items-center justify-between gap-2">
        <h3 className="text-lg font-semibold text-ink">
          {section === 'menu'
            ? 'Geometri'
            : section === 'symmetry'
              ? 'Simetri'
              : section === 'repeated'
                ? 'Bentuk berulang'
                : 'Bentuk disederhanakan'}
        </h3>
      </div>

      <label className="flex items-center gap-2 p-2.5 rounded-lg bg-surface-2 border border-hairline cursor-pointer">
        <input
          type="checkbox"
          checked={edit.enabled}
          onChange={(e) => onChange({ ...edit, enabled: e.target.checked })}
          className="rounded accent-primary w-4 h-4 cursor-pointer"
        />
        <span className="font-medium text-ink">Aktifkan geometri</span>
      </label>

      {section === 'menu' && (
        <div
          className={`flex flex-col gap-1.5 ${edit.enabled ? '' : 'opacity-55'}`}
        >
          <button
            type="button"
            onClick={() => onChangeSection('symmetry')}
            className="flex items-center gap-3 text-left p-2.5 rounded-lg bg-surface-2 border border-hairline hover:bg-surface-3 cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-primary-text shrink-0" aria-hidden="true" />
            <span className="flex-1 min-w-0">
              <span className="flex items-center gap-2 text-xs font-semibold text-ink">
                Simetri
                <span className="px-1.5 rounded-full bg-surface-1 border border-hairline text-xs text-ink-muted tabular-nums">
                  {symCount}
                </span>
              </span>
              <span className="block text-xs text-ink-subtle truncate">
                {symmetryReport?.summary ?? 'Belum ada analisis simetri.'}
              </span>
            </span>
            <ChevronRight className="w-4 h-4 text-ink-subtle shrink-0" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => onChangeSection('repeated')}
            className="flex items-center gap-3 text-left p-2.5 rounded-lg bg-surface-2 border border-hairline hover:bg-surface-3 cursor-pointer"
          >
            <Copy className="w-4 h-4 text-warning shrink-0" aria-hidden="true" />
            <span className="flex-1 min-w-0">
              <span className="flex items-center gap-2 text-xs font-semibold text-ink">
                Bentuk berulang
                <span className="px-1.5 rounded-full bg-surface-1 border border-hairline text-xs text-ink-muted tabular-nums">
                  {repeatedGroups.length}
                </span>
              </span>
              <span className="block text-xs text-ink-subtle">
                Kelompok bentuk mirip warna &amp; ukuran.
              </span>
            </span>
            <ChevronRight className="w-4 h-4 text-ink-subtle shrink-0" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => onChangeSection('simplified')}
            className="flex items-center gap-3 text-left p-2.5 rounded-lg bg-surface-2 border border-hairline hover:bg-surface-3 cursor-pointer"
          >
            <Shapes className="w-4 h-4 text-success shrink-0" aria-hidden="true" />
            <span className="flex-1 min-w-0">
              <span className="flex items-center gap-2 text-xs font-semibold text-ink">
                Bentuk disederhanakan
                <span className="px-1.5 rounded-full bg-surface-1 border border-hairline text-xs text-ink-muted tabular-nums">
                  {primitives.length}
                </span>
              </span>
              <span className="block text-xs text-ink-subtle">
                Lingkaran, elips, persegi, segitiga &amp; bintang.
              </span>
            </span>
            <ChevronRight className="w-4 h-4 text-ink-subtle shrink-0" aria-hidden="true" />
          </button>
        </div>
      )}

      {section === 'symmetry' && (
        <div
          className={`flex flex-col gap-2.5 ${edit.enabled ? '' : 'opacity-50 pointer-events-none'}`}
        >
          <p className="text-xs text-ink-muted leading-relaxed">
            {symmetryReport?.summary ?? 'Tidak ada data simetri.'}
          </p>

          <div className="grid grid-cols-2 gap-2 text-xs bg-surface-2 border border-hairline rounded-lg p-2.5">
            <div>
              <div className="text-ink-subtle">Horizontal</div>
              <div className="font-mono font-semibold tabular-nums text-ink">
                {symmetryReport
                  ? `${Math.round(symmetryReport.horizontalScore * 100)}%`
                  : '—'}
              </div>
            </div>
            <div>
              <div className="text-ink-subtle">Vertikal</div>
              <div className="font-mono font-semibold tabular-nums text-ink">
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
              className="rounded accent-primary w-4 h-4 cursor-pointer"
            />
            <span className="font-medium text-ink">Aktifkan penyesuaian simetri</span>
          </label>

          <div className="flex flex-col gap-2 pl-6">
            <label
              className={`flex items-center gap-2 text-ink-muted ${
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
                className="rounded accent-primary w-3.5 h-3.5"
              />
              <span>
                Cermin Horizontal{' '}
                {!symmetryReport?.hasHorizontal && (
                  <span className="text-xs text-ink-subtle">(tidak terdeteksi)</span>
                )}
              </span>
            </label>

            <label
              className={`flex items-center gap-2 text-ink-muted ${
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
                className="rounded accent-cyan-500 w-3.5 h-3.5"
              />
              <span>
                Cermin Vertikal{' '}
                {!symmetryReport?.hasVertical && (
                  <span className="text-xs text-ink-subtle">(tidak terdeteksi)</span>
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
          <p className="text-xs text-ink-subtle">
            Centang kelompok untuk menyamakan ukuran bentuk primitif di dalamnya.
          </p>
          {repeatedGroups.length === 0 ? (
            <div className="p-3 rounded-lg bg-surface-2 border border-hairline text-xs text-ink-subtle">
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
                        ? 'bg-surface-3 border-warning/60'
                        : 'bg-surface-2 border-hairline hover:bg-surface-3'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleGroup(group.id)}
                      className="rounded accent-warning w-3.5 h-3.5 shrink-0 cursor-pointer"
                    />
                    <span
                      className="w-4 h-4 rounded-sm border border-hairline-strong shrink-0"
                      style={{ backgroundColor: group.colorHex.slice(0, 7) }}
                    />
                    <span className="flex-1 min-w-0">
                      <span className="block font-medium text-ink truncate">
                        {label} ({group.regionIds.length} bentuk)
                      </span>
                      <span className="block text-xs font-mono tabular-nums text-ink-subtle">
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
          <p className="text-xs text-ink-subtle">
            Matikan jenis bentuk jika ingin mengekspornya sebagai kurva bebas.
          </p>
          {primitiveBuckets.length === 0 ? (
            <div className="p-3 rounded-lg bg-surface-2 border border-hairline text-xs text-ink-subtle">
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
                        ? 'bg-surface-3 border-success/50'
                        : 'bg-surface-2 border-hairline text-ink-subtle'
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={isKindEnabled}
                        onChange={(e) => togglePrimitiveKind(kind, e.target.checked)}
                        className="rounded accent-success w-3.5 h-3.5 cursor-pointer"
                      />
                      <span className="font-medium text-ink">
                        {PRIMITIVE_KIND_LABELS[kind]}
                      </span>
                    </span>
                    <span className="px-1.5 rounded-full bg-surface-1 border border-hairline text-xs font-mono tabular-nums text-ink-muted">
                      {count}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className="flex gap-2 pt-2 border-t border-hairline">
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
