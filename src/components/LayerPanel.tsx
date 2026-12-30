import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Combine,
  CornerUpRight,
  Download,
  Eraser,
  Eye,
  EyeOff,
  Layers,
  Lock,
  Move,
  PenTool,
  RotateCw,
  Scissors,
  Trash2,
  Unlock,
} from 'lucide-react';
import {
  applyCornerEditToLayer,
  CornerStyle,
  inspectLayerCorners,
} from '../editor/cornerEditor';
import {
  getLayerBounds,
  getNeighborLayers,
  mergeRegions,
  removeBackgroundRegions,
  splitHoleToLayer,
  transformLayer,
  VectorDocument,
  VectorLayer,
} from '../editor/VectorDocument';
import { parseHexRgba } from '../engine/exporters/geometryMath';
import { EditorToolMode } from './EditorCanvas';

interface LayerPanelProps {
  doc: VectorDocument | null;
  selectedLayerId: string | null;
  toolMode: EditorToolMode;
  onSelectLayer: (layerId: string | null) => void;
  onChangeToolMode: (mode: EditorToolMode) => void;
  onToggleVisibility: (layerId: string) => void;
  onToggleLock: (layerId: string) => void;
  onMoveOrder: (layerId: string, dir: 'up' | 'down') => void;
  onUpdateColor: (layerId: string, hex: string) => void;
  onDeleteLayer: (layerId: string) => void;
  onExportSelectedSvg: (layerId: string) => void;
  onApplyDocTransform: (
    updater: (doc: VectorDocument) => VectorDocument,
    nextSelectedId?: string | null
  ) => void;
}

export const LayerPanel: React.FC<LayerPanelProps> = ({
  doc,
  selectedLayerId,
  toolMode,
  onSelectLayer,
  onChangeToolMode,
  onToggleVisibility,
  onToggleLock,
  onMoveOrder,
  onUpdateColor,
  onDeleteLayer,
  onExportSelectedSvg,
  onApplyDocTransform,
}) => {
  const [cornerIdx, setCornerIdx] = useState(0);
  const [cornerStyle, setCornerStyle] = useState<CornerStyle>('rounded');
  const [cornerRadius, setCornerRadius] = useState(4);

  const selectedLayer: VectorLayer | null = useMemo(
    () => (doc ? doc.layers.find((l) => l.id === selectedLayerId) ?? null : null),
    [doc, selectedLayerId]
  );

  const neighborLayers = useMemo(
    () => (doc && selectedLayer ? getNeighborLayers(doc, selectedLayer.id) : []),
    [doc, selectedLayer]
  );

  const cornerList = useMemo(
    () => (selectedLayer ? inspectLayerCorners(selectedLayer) : []),
    [selectedLayer]
  );

  const bgCandidateCount = useMemo(
    () => (doc ? doc.layers.filter((l) => l.isBackgroundCandidate && !l.locked).length : 0),
    [doc]
  );

  if (!doc || doc.layers.length === 0) {
    return (
      <div className="py-8 text-center text-xs text-ink-subtle space-y-2">
        <Layers className="w-5 h-5 mx-auto text-ink-subtle" />
        <p>Belum ada layer vektor yang terbentuk.</p>
      </div>
    );
  }

  const selectedRgba = selectedLayer
    ? parseHexRgba(selectedLayer.colorHex)
    : null;

  const selectedBounds = selectedLayer ? getLayerBounds(selectedLayer) : null;

  const activeCorner =
    cornerList.length > 0 ? cornerList[Math.min(cornerIdx, cornerList.length - 1)] : null;

  // Show front-most (last rendered) layer at top of the list
  const orderedVisual = [...doc.layers].reverse();

  return (
    <div className="flex flex-col gap-3.5">
      {bgCandidateCount > 0 && (
        <button
          type="button"
          onClick={() => onApplyDocTransform((d) => removeBackgroundRegions(d), null)}
          className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-ink text-xs font-medium rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
        >
          <Eraser className="w-3.5 h-3.5 text-ink-muted" />
          <span>Hapus Latar Terhubung ({bgCandidateCount} region)</span>
        </button>
      )}

      {selectedLayer && selectedRgba ? (
        <div className="p-3 rounded-lg bg-surface-2 border border-path/60 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-1.5 h-1.5 bg-path shrink-0" aria-hidden="true" />
                <div className="text-xs font-semibold text-ink truncate">
                  {selectedLayer.name}
                </div>
              </div>
              <div className="text-xs font-mono tabular-nums text-ink-muted">
                {selectedLayer.outerSegs.length} segmen ·{' '}
                {Math.round(selectedLayer.areaPx)} px²
                {selectedLayer.holeSegs.length > 0
                  ? ` · ${selectedLayer.holeSegs.length} lubang`
                  : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={() =>
                onChangeToolMode(toolMode === 'node' ? 'select' : 'node')
              }
              className={`px-2 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1 border cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                toolMode === 'node'
                  ? 'bg-primary border-primary text-white hover:bg-primary-hover'
                  : 'bg-surface-1 border-hairline-strong text-ink hover:bg-surface-3'
              }`}
            >
              <PenTool className="w-3 h-3" />
              <span>{toolMode === 'node' ? 'Selesai Node' : 'Edit Node'}</span>
            </button>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="selected-layer-color"
                className="text-xs font-medium text-ink-muted"
              >
                Warna Objek Terpilih
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="selected-layer-color"
                  type="color"
                  disabled={selectedLayer.locked}
                  value={selectedLayer.colorHex.slice(0, 7)}
                  onChange={(e) => {
                    const alphaHex = selectedLayer.colorHex.slice(7, 9) || 'FF';
                    onUpdateColor(
                      selectedLayer.id,
                      `${e.target.value.toUpperCase()}${alphaHex}`
                    );
                  }}
                  className="w-6 h-6 rounded border border-hairline-strong p-0 bg-transparent cursor-pointer disabled:opacity-40"
                />
                <span className="font-mono text-xs text-ink">
                  {selectedLayer.colorHex}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 text-xs text-ink-muted">
              <label htmlFor="selected-layer-alpha">Opasitas</label>
              <input
                id="selected-layer-alpha"
                type="range"
                min={10}
                max={255}
                step={5}
                disabled={selectedLayer.locked}
                value={selectedRgba.a}
                onChange={(e) => {
                  const alphaHex = Number(e.target.value)
                    .toString(16)
                    .padStart(2, '0')
                    .toUpperCase();
                  onUpdateColor(
                    selectedLayer.id,
                    `${selectedLayer.colorHex.slice(0, 7)}${alphaHex}`
                  );
                }}
                className="w-28 accent-primary cursor-pointer"
              />
              <span className="font-mono tabular-nums w-10 text-right text-ink">
                {Math.round((selectedRgba.a / 255) * 100)}%
              </span>
            </div>
          </div>

          {selectedBounds && (
            <div className="pt-2 border-t border-hairline space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-ink inline-flex items-center gap-1">
                  <Move className="w-3.5 h-3.5 text-primary-text" />
                  Posisi &amp; Ukuran Objek
                </span>
                <span className="font-mono tabular-nums text-ink-muted">
                  {Math.round(selectedBounds.width)}×{Math.round(selectedBounds.height)} px
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-xs font-mono tabular-nums text-ink-muted">
                <div>X: {Math.round(selectedBounds.minX)} px</div>
                <div>Y: {Math.round(selectedBounds.minY)} px</div>
              </div>
              <div className="grid grid-cols-4 gap-1">
                <button
                  type="button"
                  disabled={selectedLayer.locked}
                  aria-label="Geser objek ke kiri 5px"
                  onClick={() =>
                    onApplyDocTransform((d) =>
                      transformLayer(d, selectedLayer.id, { dx: -5 })
                    )
                  }
                  className="py-1 px-1.5 rounded bg-surface-1 hover:bg-surface-3 border border-hairline-strong disabled:opacity-40 text-xs font-mono text-ink cursor-pointer"
                >
                  ← 5px
                </button>
                <button
                  type="button"
                  disabled={selectedLayer.locked}
                  aria-label="Geser objek ke atas 5px"
                  onClick={() =>
                    onApplyDocTransform((d) =>
                      transformLayer(d, selectedLayer.id, { dy: -5 })
                    )
                  }
                  className="py-1 px-1.5 rounded bg-surface-1 hover:bg-surface-3 border border-hairline-strong disabled:opacity-40 text-xs font-mono text-ink cursor-pointer"
                >
                  ↑ 5px
                </button>
                <button
                  type="button"
                  disabled={selectedLayer.locked}
                  aria-label="Geser objek ke bawah 5px"
                  onClick={() =>
                    onApplyDocTransform((d) =>
                      transformLayer(d, selectedLayer.id, { dy: 5 })
                    )
                  }
                  className="py-1 px-1.5 rounded bg-surface-1 hover:bg-surface-3 border border-hairline-strong disabled:opacity-40 text-xs font-mono text-ink cursor-pointer"
                >
                  ↓ 5px
                </button>
                <button
                  type="button"
                  disabled={selectedLayer.locked}
                  aria-label="Geser objek ke kanan 5px"
                  onClick={() =>
                    onApplyDocTransform((d) =>
                      transformLayer(d, selectedLayer.id, { dx: 5 })
                    )
                  }
                  className="py-1 px-1.5 rounded bg-surface-1 hover:bg-surface-3 border border-hairline-strong disabled:opacity-40 text-xs font-mono text-ink cursor-pointer"
                >
                  → 5px
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1">
                <button
                  type="button"
                  disabled={selectedLayer.locked}
                  onClick={() =>
                    onApplyDocTransform((d) =>
                      transformLayer(d, selectedLayer.id, { scaleX: 0.9, scaleY: 0.9 })
                    )
                  }
                  className="py-1 px-1.5 rounded bg-surface-1 hover:bg-surface-3 border border-hairline-strong disabled:opacity-40 text-xs font-mono text-ink cursor-pointer"
                >
                  -10%
                </button>
                <button
                  type="button"
                  disabled={selectedLayer.locked}
                  onClick={() =>
                    onApplyDocTransform((d) =>
                      transformLayer(d, selectedLayer.id, { scaleX: 1.1, scaleY: 1.1 })
                    )
                  }
                  className="py-1 px-1.5 rounded bg-surface-1 hover:bg-surface-3 border border-hairline-strong disabled:opacity-40 text-xs font-mono text-ink cursor-pointer"
                >
                  +10%
                </button>
                <button
                  type="button"
                  disabled={selectedLayer.locked}
                  onClick={() =>
                    onApplyDocTransform((d) =>
                      transformLayer(d, selectedLayer.id, { rotateDeg: 15 })
                    )
                  }
                  className="inline-flex items-center justify-center gap-1 py-1 px-1.5 rounded bg-surface-1 hover:bg-surface-3 border border-hairline-strong disabled:opacity-40 text-xs font-mono text-ink cursor-pointer"
                >
                  <RotateCw className="w-3 h-3" />
                  <span>15°</span>
                </button>
              </div>
            </div>
          )}

          {/* Operasi Region Vector Graph */}
          <div className="pt-2 border-t border-hairline space-y-1.5">
            <div className="text-xs font-semibold text-ink">
              Region Graph ({neighborLayers.length} tetangga)
            </div>
            {neighborLayers.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {neighborLayers.slice(0, 5).map((nb) => (
                  <button
                    key={nb.id}
                    type="button"
                    onClick={() => onSelectLayer(nb.id)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-surface-1 border border-hairline hover:border-path text-xs font-mono text-ink-muted hover:text-ink cursor-pointer"
                    title={`Pilih region tetangga: ${nb.name}`}
                  >
                    <span
                      className="w-2.5 h-2.5 rounded-xs border border-hairline-strong"
                      style={{ backgroundColor: nb.colorHex.slice(0, 7) }}
                    />
                    <span>{nb.colorHex.slice(0, 7)}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                disabled={
                  selectedLayer.locked ||
                  !neighborLayers.some((nb) => !nb.locked)
                }
                onClick={() => {
                  const target = neighborLayers.find((nb) => !nb.locked);
                  if (!target) return;
                  onApplyDocTransform(
                    (d) => mergeRegions(d, selectedLayer.id, target.id),
                    target.id
                  );
                }}
                className="inline-flex items-center justify-center gap-1 py-1.5 px-2 bg-surface-1 hover:bg-surface-3 disabled:opacity-40 border border-hairline-strong text-ink text-xs font-medium rounded-lg cursor-pointer"
              >
                <Combine className="w-3 h-3" />
                <span>Gabung</span>
              </button>
              <button
                type="button"
                disabled={
                  selectedLayer.locked || selectedLayer.holeSegs.length === 0
                }
                onClick={() => {
                  if (!doc) return;
                  const res = splitHoleToLayer(doc, selectedLayer.id, 0);
                  onApplyDocTransform(() => res.doc, res.newLayerId);
                }}
                className="inline-flex items-center justify-center gap-1 py-1.5 px-2 bg-surface-1 hover:bg-surface-3 disabled:opacity-40 border border-hairline-strong text-ink text-xs font-medium rounded-lg cursor-pointer"
              >
                <Scissors className="w-3 h-3" />
                <span>Pecah Lubang</span>
              </button>
            </div>
          </div>

          {/* Kontrol Sudut (Corner Editing) */}
          {activeCorner && (
            <div className="pt-2 border-t border-hairline space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-ink inline-flex items-center gap-1">
                  <CornerUpRight className="w-3.5 h-3.5 text-primary-text" />
                  Sudut ({cornerList.length} terdeteksi)
                </span>
                <span className="font-mono tabular-nums text-ink-muted">
                  {activeCorner.turnAngleDeg}°
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Pilih sudut region"
                  value={Math.min(cornerIdx, cornerList.length - 1)}
                  onChange={(e) => setCornerIdx(Number(e.target.value))}
                  className="flex-1 min-w-0 text-xs bg-surface-1 border border-hairline-strong rounded-lg px-1.5 py-1 text-ink"
                >
                  {cornerList.map((c, idx) => (
                    <option key={`${c.segIndex}-${idx}`} value={idx}>
                      #{idx + 1} · {c.style === 'sharp' ? 'Tajam' : 'Bulat'} ({c.turnAngleDeg}°)
                    </option>
                  ))}
                </select>
                <div className="flex rounded-lg border border-hairline-strong overflow-hidden bg-surface-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => setCornerStyle('sharp')}
                    className={`px-2 py-1 text-xs font-medium cursor-pointer ${
                      cornerStyle === 'sharp'
                        ? 'bg-surface-3 text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    Tajam
                  </button>
                  <button
                    type="button"
                    onClick={() => setCornerStyle('rounded')}
                    className={`px-2 py-1 text-xs font-medium cursor-pointer ${
                      cornerStyle === 'rounded'
                        ? 'bg-primary text-white'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    Bulat
                  </button>
                </div>
              </div>
              {cornerStyle === 'rounded' && (
                <div className="flex items-center justify-between gap-2 text-xs text-ink-muted">
                  <label htmlFor="corner-radius-slider">Radius</label>
                  <input
                    id="corner-radius-slider"
                    type="range"
                    min={0.5}
                    max={Math.max(1, activeCorner.maxRadiusPx)}
                    step={0.5}
                    value={Math.min(cornerRadius, Math.max(1, activeCorner.maxRadiusPx))}
                    onChange={(e) => setCornerRadius(Number(e.target.value))}
                    className="w-24 accent-primary cursor-pointer"
                  />
                  <span className="font-mono tabular-nums w-11 text-right text-ink">
                    {Math.min(cornerRadius, Math.max(1, activeCorner.maxRadiusPx)).toFixed(1)}px
                  </span>
                </div>
              )}
              <button
                type="button"
                disabled={selectedLayer.locked}
                onClick={() =>
                  onApplyDocTransform((d) =>
                    applyCornerEditToLayer(
                      d,
                      selectedLayer.id,
                      activeCorner.segIndex,
                      cornerStyle,
                      cornerRadius
                    )
                  )
                }
                className="w-full py-1.5 px-2 bg-surface-1 hover:bg-surface-3 border border-hairline-strong disabled:opacity-40 text-ink text-xs font-medium rounded-lg cursor-pointer"
              >
                Terapkan Perubahan Sudut
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => onExportSelectedSvg(selectedLayer.id)}
              className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2 bg-surface-1 hover:bg-surface-3 border border-hairline-strong text-ink text-xs font-medium rounded-lg cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Ekspor Objek</span>
            </button>
            <button
              type="button"
              disabled={selectedLayer.locked}
              onClick={() => onDeleteLayer(selectedLayer.id)}
              className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2 bg-surface-1 hover:bg-danger/15 border border-danger/50 disabled:opacity-40 text-danger text-xs font-medium rounded-lg cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Hapus Objek</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="p-2.5 rounded-lg bg-surface-2 border border-hairline text-xs text-ink-muted">
          Klik objek di kanvas atau daftar layer di bawah untuk memilih, ubah warna, kelola region tetangga, atur sudut tajam/bulat, edit node Bézier, hapus, atau ekspor terpisah.
        </div>
      )}

      <div>
        <div className="flex items-center justify-between text-xs font-semibold text-ink mb-2">
          <span>Daftar Layer ({doc.layers.length})</span>
          <span className="text-xs font-normal text-ink-subtle">
            Atas = Depan
          </span>
        </div>

        <div className="max-h-72 overflow-y-auto divide-y divide-hairline border border-hairline rounded-lg bg-surface-1">
          {orderedVisual.map((layer, visualIdx) => {
            const isSelected = layer.id === selectedLayerId;
            return (
              <div
                key={layer.id}
                onClick={() => onSelectLayer(layer.id)}
                className={`flex flex-wrap sm:flex-nowrap items-center gap-2 px-2.5 py-2 text-xs transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-surface-2 border-l-2 border-l-path'
                    : 'bg-surface-1 hover:bg-surface-2'
                }`}
              >
                {isSelected && (
                  <span className="w-1.5 h-1.5 bg-path shrink-0" aria-hidden="true" />
                )}
                <span
                  className="w-3.5 h-3.5 rounded-xs border border-hairline-strong shrink-0"
                  style={{ backgroundColor: layer.colorHex.slice(0, 7) }}
                  aria-hidden="true"
                />
                <div className="min-w-[120px] flex-1">
                  <div
                    className={`truncate font-medium ${
                      layer.visible ? 'text-ink' : 'text-ink-subtle line-through'
                    }`}
                  >
                    {layer.name}
                  </div>
                  <div className="text-xs font-mono tabular-nums text-ink-subtle">
                    {layer.outerSegs.length} seg · {Math.round(layer.areaPx)} px²
                  </div>
                </div>

                <div
                  className="flex items-center gap-0.5 shrink-0 ml-auto"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    aria-label={
                      layer.visible ? 'Sembunyikan layer' : 'Tampilkan layer'
                    }
                    title={layer.visible ? 'Sembunyikan' : 'Tampilkan'}
                    onClick={() => onToggleVisibility(layer.id)}
                    className="w-11 h-11 sm:w-7 sm:h-7 inline-flex items-center justify-center text-ink-subtle hover:text-ink rounded cursor-pointer"
                  >
                    {layer.visible ? (
                      <Eye className="w-3.5 h-3.5" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5 text-ink-subtle" />
                    )}
                  </button>

                  <button
                    type="button"
                    aria-label={layer.locked ? 'Buka kunci layer' : 'Kunci layer'}
                    title={layer.locked ? 'Buka kunci' : 'Kunci'}
                    onClick={() => onToggleLock(layer.id)}
                    className="w-11 h-11 sm:w-7 sm:h-7 inline-flex items-center justify-center text-ink-subtle hover:text-ink rounded cursor-pointer"
                  >
                    {layer.locked ? (
                      <Lock className="w-3.5 h-3.5 text-warning" />
                    ) : (
                      <Unlock className="w-3.5 h-3.5" />
                    )}
                  </button>

                  <button
                    type="button"
                    aria-label="Naikkan urutan layer"
                    title="Maju ke depan"
                    disabled={visualIdx === 0}
                    onClick={() => onMoveOrder(layer.id, 'up')}
                    className="w-11 h-11 sm:w-7 sm:h-7 inline-flex items-center justify-center text-ink-subtle hover:text-ink disabled:opacity-30 rounded cursor-pointer"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    aria-label="Turunkan urutan layer"
                    title="Mundur ke belakang"
                    disabled={visualIdx === orderedVisual.length - 1}
                    onClick={() => onMoveOrder(layer.id, 'down')}
                    className="w-11 h-11 sm:w-7 sm:h-7 inline-flex items-center justify-center text-ink-subtle hover:text-ink disabled:opacity-30 rounded cursor-pointer"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
