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
  PenTool,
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
  getNeighborLayers,
  mergeRegions,
  removeBackgroundRegions,
  splitHoleToLayer,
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
      <div className="py-8 text-center text-xs text-slate-500 space-y-2">
        <Layers className="w-5 h-5 mx-auto text-slate-400" />
        <p>Belum ada layer vektor yang terbentuk.</p>
      </div>
    );
  }

  const selectedRgba = selectedLayer
    ? parseHexRgba(selectedLayer.colorHex)
    : null;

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
          className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-2.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 text-[11px] font-medium rounded-lg transition-colors cursor-pointer"
        >
          <Eraser className="w-3.5 h-3.5 text-slate-600" />
          <span>Hapus Latar Terhubung ({bgCandidateCount} region)</span>
        </button>
      )}

      {selectedLayer && selectedRgba ? (
        <div className="p-3 rounded-lg bg-blue-50/70 border border-blue-200 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 truncate">
                {selectedLayer.name}
              </div>
              <div className="text-[11px] font-mono text-slate-600">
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
              className={`px-2 py-1 rounded text-[11px] font-medium inline-flex items-center gap-1 border cursor-pointer shrink-0 ${
                toolMode === 'node'
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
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
                className="text-[11px] font-medium text-slate-700"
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
                  className="w-6 h-6 rounded border border-slate-300 p-0 bg-transparent cursor-pointer disabled:opacity-40"
                />
                <span className="font-mono text-[11px] text-slate-800">
                  {selectedLayer.colorHex}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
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
                className="w-28 accent-blue-600 cursor-pointer"
              />
              <span className="font-mono tabular-nums w-9 text-right">
                {Math.round((selectedRgba.a / 255) * 100)}%
              </span>
            </div>
          </div>

          {/* Operasi Region Vector Graph */}
          <div className="pt-1.5 border-t border-blue-200/70 space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-800">
              Region Graph ({neighborLayers.length} tetangga)
            </div>
            {neighborLayers.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {neighborLayers.slice(0, 5).map((nb) => (
                  <button
                    key={nb.id}
                    type="button"
                    onClick={() => onSelectLayer(nb.id)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-slate-300 hover:border-blue-400 text-[10px] font-mono text-slate-700 cursor-pointer"
                    title={`Pilih region tetangga: ${nb.name}`}
                  >
                    <span
                      className="w-2 h-2 rounded-xs border border-slate-300"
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
                className="inline-flex items-center justify-center gap-1 py-1 px-2 bg-white hover:bg-slate-50 disabled:opacity-40 border border-slate-300 text-slate-800 text-[11px] font-medium rounded-md cursor-pointer"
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
                className="inline-flex items-center justify-center gap-1 py-1 px-2 bg-white hover:bg-slate-50 disabled:opacity-40 border border-slate-300 text-slate-800 text-[11px] font-medium rounded-md cursor-pointer"
              >
                <Scissors className="w-3 h-3" />
                <span>Pecah Lubang</span>
              </button>
            </div>
          </div>

          {/* Kontrol Sudut (Corner Editing) */}
          {activeCorner && (
            <div className="pt-1.5 border-t border-blue-200/70 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-800 inline-flex items-center gap-1">
                  <CornerUpRight className="w-3 h-3 text-blue-600" />
                  Sudut ({cornerList.length} terdeteksi)
                </span>
                <span className="font-mono text-slate-600">
                  {activeCorner.turnAngleDeg}°
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <select
                  aria-label="Pilih sudut region"
                  value={Math.min(cornerIdx, cornerList.length - 1)}
                  onChange={(e) => setCornerIdx(Number(e.target.value))}
                  className="flex-1 min-w-0 text-[11px] bg-white border border-slate-300 rounded px-1.5 py-1 text-slate-800"
                >
                  {cornerList.map((c, idx) => (
                    <option key={`${c.segIndex}-${idx}`} value={idx}>
                      #{idx + 1} · {c.style === 'sharp' ? 'Tajam' : 'Bulat'} ({c.turnAngleDeg}°)
                    </option>
                  ))}
                </select>
                <div className="flex rounded border border-slate-300 overflow-hidden bg-white shrink-0">
                  <button
                    type="button"
                    onClick={() => setCornerStyle('sharp')}
                    className={`px-1.5 py-1 text-[10px] font-medium cursor-pointer ${
                      cornerStyle === 'sharp'
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Tajam
                  </button>
                  <button
                    type="button"
                    onClick={() => setCornerStyle('rounded')}
                    className={`px-1.5 py-1 text-[10px] font-medium cursor-pointer ${
                      cornerStyle === 'rounded'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    Bulat
                  </button>
                </div>
              </div>
              {cornerStyle === 'rounded' && (
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                  <label htmlFor="corner-radius-slider">Radius</label>
                  <input
                    id="corner-radius-slider"
                    type="range"
                    min={0.5}
                    max={Math.max(1, activeCorner.maxRadiusPx)}
                    step={0.5}
                    value={Math.min(cornerRadius, Math.max(1, activeCorner.maxRadiusPx))}
                    onChange={(e) => setCornerRadius(Number(e.target.value))}
                    className="w-28 accent-blue-600 cursor-pointer"
                  />
                  <span className="font-mono tabular-nums w-10 text-right">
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
                className="w-full py-1 px-2 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white text-[11px] font-medium rounded-md cursor-pointer"
              >
                Terapkan Perubahan Sudut
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => onExportSelectedSvg(selectedLayer.id)}
              className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2 bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-[11px] font-medium rounded-md cursor-pointer"
            >
              <Download className="w-3 h-3" />
              <span>Ekspor Objek</span>
            </button>
            <button
              type="button"
              disabled={selectedLayer.locked}
              onClick={() => onDeleteLayer(selectedLayer.id)}
              className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2 bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 text-white text-[11px] font-medium rounded-md cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>Hapus Objek</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-600">
          Klik objek di kanvas atau daftar layer di bawah untuk memilih, ubah warna, kelola region tetangga, atur sudut tajam/bulat, edit node Bézier, hapus, atau ekspor terpisah.
        </div>
      )}

      <div>
        <div className="flex items-center justify-between text-xs font-semibold text-slate-900 mb-2">
          <span>Daftar Layer ({doc.layers.length})</span>
          <span className="text-[11px] font-normal text-slate-500">
            Atas = Depan
          </span>
        </div>

        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg">
          {orderedVisual.map((layer, visualIdx) => {
            const isSelected = layer.id === selectedLayerId;
            return (
              <div
                key={layer.id}
                onClick={() => onSelectLayer(layer.id)}
                className={`flex items-center gap-2 px-2.5 py-2 text-xs transition-colors cursor-pointer ${
                  isSelected ? 'bg-blue-50' : 'bg-white hover:bg-slate-50'
                }`}
              >
                <span
                  className="w-3.5 h-3.5 rounded-xs border border-slate-300 shrink-0"
                  style={{ backgroundColor: layer.colorHex.slice(0, 7) }}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <div
                    className={`truncate font-medium ${
                      layer.visible ? 'text-slate-900' : 'text-slate-400 line-through'
                    }`}
                  >
                    {layer.name}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500">
                    {layer.outerSegs.length} seg · {Math.round(layer.areaPx)} px²
                  </div>
                </div>

                <div
                  className="flex items-center gap-0.5 shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    aria-label={
                      layer.visible ? 'Sembunyikan layer' : 'Tampilkan layer'
                    }
                    title={layer.visible ? 'Sembunyikan' : 'Tampilkan'}
                    onClick={() => onToggleVisibility(layer.id)}
                    className="p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
                  >
                    {layer.visible ? (
                      <Eye className="w-3.5 h-3.5" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5 text-slate-400" />
                    )}
                  </button>

                  <button
                    type="button"
                    aria-label={layer.locked ? 'Buka kunci layer' : 'Kunci layer'}
                    title={layer.locked ? 'Buka kunci' : 'Kunci'}
                    onClick={() => onToggleLock(layer.id)}
                    className="p-1 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
                  >
                    {layer.locked ? (
                      <Lock className="w-3.5 h-3.5 text-amber-600" />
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
                    className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 rounded cursor-pointer"
                  >
                    <ArrowUp className="w-3 h-3" />
                  </button>

                  <button
                    type="button"
                    aria-label="Turunkan urutan layer"
                    title="Mundur ke belakang"
                    disabled={visualIdx === orderedVisual.length - 1}
                    onClick={() => onMoveOrder(layer.id, 'down')}
                    className="p-1 text-slate-500 hover:text-slate-900 disabled:opacity-30 rounded cursor-pointer"
                  >
                    <ArrowDown className="w-3 h-3" />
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
