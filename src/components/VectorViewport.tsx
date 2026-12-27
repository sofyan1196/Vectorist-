import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Eye,
  Maximize2,
  MousePointer2,
  Move,
  PenTool,
  Redo2,
  ScanSearch,
  Trash2,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { NodeHandleRole, VectorDocument,
  getLayerSvgPathD,
} from '../editor/VectorDocument';
import { CornerMarker } from '../engine/cornerModel';
import { edgeToSvgPathD } from '../engine/shapesAndExport';
import { PipelineProgress, Point2D, VectorizeResult } from '../engine/types';
import { CornerOverlay } from './CornerOverlay';
import { EditorCanvas, EditorToolMode } from './EditorCanvas';
import {
  clampPanOffset,
  clampViewportZoom,
  computeFitZoom,
  computeZoomedCanvasSize,
  PointOffset,
} from './viewportMath';

import { BackgroundPreview } from './BackgroundPreview';
import { GeometryOverlay } from './GeometryOverlay';
import type { GeometrySection } from './GeometryPanel';
import {
  BackgroundEdit,
  GeometryEditSettings,
  GeometryReport,
} from '../engine/types';

export type ViewportMode = 'vector' | 'split' | 'outline' | 'planar' | 'raster';
export type BackdropStyle = 'checker' | 'white' | 'dark' | 'custom';

interface VectorViewportProps {
  rasterDataUrl: string | null;
  result: VectorizeResult | null;
  doc: VectorDocument | null;
  isProcessing: boolean;
  progress?: PipelineProgress | null;
  viewMode: ViewportMode;
  onChangeViewMode: (mode: ViewportMode) => void;
  selectedLayerId: string | null;
  toolMode: EditorToolMode;
  canUndo: boolean;
  canRedo: boolean;
  onSelectLayer: (layerId: string | null) => void;
  onChangeToolMode: (mode: EditorToolMode) => void;
  onUndo: () => void;
  onRedo: () => void;
  onDeleteSelected: () => void;
  onBeginNodeDrag: () => void;
  onMoveNode: (
    layerId: string,
    loopIndex: number,
    segIndex: number,
    role: NodeHandleRole,
    nextPos: Point2D
  ) => void;
  onEndNodeDrag: () => void;
  onChangeCanvasBackground: (hex: string | null) => void;
  cornerModeActive?: boolean;
  backgroundModeActive?: boolean;
  backgroundEdit?: BackgroundEdit;
  onPickBackground?: (pt: Point2D) => void;
  cornerMarkers?: CornerMarker[];
  onToggleCornerType?: (marker: CornerMarker) => void;
  onResetCorner?: (marker: CornerMarker) => void;
  onCommitCornerRadius?: (marker: CornerMarker, radius: number) => void;
  geometryModeActive?: boolean;
  geometrySection?: GeometrySection;
  geometryReport?: GeometryReport;
  geometryEdit?: GeometryEditSettings;
}

export const VectorViewport: React.FC<VectorViewportProps> = ({
  rasterDataUrl,
  result,
  doc,
  isProcessing,
  progress,
  viewMode,
  onChangeViewMode,
  selectedLayerId,
  toolMode,
  canUndo,
  canRedo,
  onSelectLayer,
  onChangeToolMode,
  onUndo,
  onRedo,
  onDeleteSelected,
  onBeginNodeDrag,
  onMoveNode,
  onEndNodeDrag,
  onChangeCanvasBackground,
  cornerModeActive = false,
  backgroundModeActive = false,
  backgroundEdit,
  onPickBackground,
  cornerMarkers = [],
  onToggleCornerType,
  onResetCorner,
  onCommitCornerRadius,
  geometryModeActive = false,
  geometrySection = 'menu',
  geometryReport,
  geometryEdit,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({
    width: 720,
    height: 480,
  });
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<PointOffset>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const dragStartRef = useRef<{
    clientX: number;
    clientY: number;
    panX: number;
    panY: number;
  } | null>(null);

  const [backdrop, setBackdrop] = useState<BackdropStyle>('checker');
  const [customStageBg, setCustomStageBg] = useState('#F1F5F9');
  const [splitPercent, setSplitPercent] = useState<number>(50);
  const [cornerPreview, setCornerPreview] = useState<boolean>(false);

  // Toggle corner preview with keyboard 'P' while Sudut tab is active
  useEffect(() => {
    if (!cornerModeActive) {
      setCornerPreview(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target) {
        const isTextInput =
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          (target.tagName === 'INPUT' &&
            !['radio', 'checkbox', 'range', 'button'].includes(
              (target as HTMLInputElement).type
            ));
        if (isTextInput) {
          return;
        }
      }
      if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        setCornerPreview((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cornerModeActive]);

  const stats = result?.stats;
  const w = doc?.width ?? stats?.width ?? 320;
  const h = doc?.height ?? stats?.height ?? 240;

  // Measure actual stage container size for dynamic Fit-to-Screen
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const handleFitToScreen = useCallback(() => {
    const fit = computeFitZoom(stageSize.width, stageSize.height, w, h, 36);
    setZoom(fit);
    setPan({ x: 0, y: 0 });
  }, [stageSize.width, stageSize.height, w, h]);

  // Auto-fit when image dimensions change (new upload or sample selected)
  const lastDimsRef = useRef<string>('');
  useEffect(() => {
    const key = `${w}x${h}`;
    if (key !== lastDimsRef.current && w > 0 && h > 0) {
      lastDimsRef.current = key;
      const fit = computeFitZoom(stageSize.width, stageSize.height, w, h, 36);
      setZoom(fit);
      setPan({ x: 0, y: 0 });
    }
  }, [w, h, stageSize.width, stageSize.height]);

  const zoomedSize = computeZoomedCanvasSize(w, h, zoom);

  const applyZoom = (nextZoom: number) => {
    const clamped = clampViewportZoom(nextZoom);
    setZoom(clamped);
    const nextSize = computeZoomedCanvasSize(w, h, clamped);
    setPan((prev) =>
      clampPanOffset(
        prev,
        stageSize.width,
        stageSize.height,
        nextSize.width,
        nextSize.height
      )
    );
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // Ignore drags starting on range inputs or buttons
    const target = e.target as HTMLElement;
    if (target.closest('input, button, select, label')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsDragging(true);
    dragStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging || !dragStartRef.current) return;
    const dx = e.clientX - dragStartRef.current.clientX;
    const dy = e.clientY - dragStartRef.current.clientY;
    setPan(
      clampPanOffset(
        {
          x: dragStartRef.current.panX + dx,
          y: dragStartRef.current.panY + dy,
        },
        stageSize.width,
        stageSize.height,
        zoomedSize.width,
        zoomedSize.height
      )
    );
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return;
    setIsDragging(false);
    dragStartRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
    applyZoom(zoom * factor);
  };

  const backdropClass =
    backdrop === 'checker'
      ? 'checkerboard-bg'
      : backdrop === 'white'
        ? 'bg-white'
        : backdrop === 'dark'
          ? 'checkerboard-dark'
          : '';

  const selectedLayer =
    doc && selectedLayerId
      ? doc.layers.find((l) => l.id === selectedLayerId) ?? null
      : null;

  return (
    <section
      aria-label="Viewport hasil vektorisasi"
      className="bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden"
    >
      {/* Viewport Toolbar */}
      <div className="px-3 sm:px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 bg-slate-50/70">
        {cornerModeActive ? (
          <>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-slate-900">
                Editor Sudut
              </span>
              <span className="text-[11px] text-slate-500 hidden sm:inline">
                {cornerPreview ? 'Pratinjau warna akhir' : 'Original + penanda sudut'}
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center border border-slate-200 bg-white rounded-lg overflow-hidden">
                <button
                  type="button"
                  aria-label="Undo"
                  title="Undo (Ctrl+Z)"
                  disabled={!canUndo}
                  onClick={onUndo}
                  className="p-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Redo"
                  title="Redo (Ctrl+Shift+Z)"
                  disabled={!canRedo}
                  onClick={onRedo}
                  className="p-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-35 border-l border-slate-200 cursor-pointer"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center border border-slate-200 bg-white rounded-lg overflow-hidden">
                <button
                  type="button"
                  aria-label="Perkecil zoom"
                  title="Perkecil"
                  onClick={() => applyZoom(zoom / 1.25)}
                  className="p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Reset zoom 1:1"
                  title="Skala 1:1 (100%)"
                  onClick={() => {
                    applyZoom(1);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="px-2 py-1 font-mono text-[11px] tabular-nums text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  1:1
                </button>
                <button
                  type="button"
                  aria-label="Perbesar zoom"
                  title="Perbesar"
                  onClick={() => applyZoom(zoom * 1.25)}
                  className="p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Paskan layar"
                  title="Paskan ke layar"
                  onClick={handleFitToScreen}
                  className="px-2 py-1.5 text-slate-600 hover:bg-slate-100 border-l border-slate-200 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span className="text-[11px] font-medium">Paskan</span>
                </button>
              </div>

              <button
                type="button"
                aria-pressed={cornerPreview}
                onClick={() => setCornerPreview((prev) => !prev)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                  cornerPreview
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-white border-slate-200 text-slate-800 hover:bg-slate-100'
                }`}
              >
                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Pratinjau (P)</span>
              </button>
            </div>
          </>
        ) : (
        <>
        <div
          role="tablist"
          aria-label="Mode tampilan viewport"
          className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto max-w-full"
        >
          {(
            [
              ['vector', 'Hasil Vektor'],
              ['split', 'Perbandingan Split'],
              ['outline', 'Garis Luar'],
              ['planar', 'Grafik Planar'],
              ['raster', 'Raster Asli'],
            ] as Array<[ViewportMode, string]>
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              role="tab"
              aria-selected={viewMode === mode}
              onClick={() => onChangeViewMode(mode)}
              className={`px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === mode
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Interactive Editor Tools & Undo/Redo */}
          <div className="flex items-center gap-0.5 p-0.5 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              title="Pilih Objek & Pan Kanvas"
              onClick={() => onChangeToolMode('select')}
              className={`px-2 py-1 text-[11px] font-medium rounded inline-flex items-center gap-1 transition-colors cursor-pointer ${
                toolMode === 'select'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MousePointer2 className="w-3 h-3" />
              <span>Pilih</span>
            </button>
            <button
              type="button"
              title="Edit Titik & Handle Bézier"
              onClick={() => {
                onChangeToolMode('node');
                if (viewMode === 'raster') onChangeViewMode('vector');
              }}
              className={`px-2 py-1 text-[11px] font-medium rounded inline-flex items-center gap-1 transition-colors cursor-pointer ${
                toolMode === 'node'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <PenTool className="w-3 h-3" />
              <span>Node</span>
            </button>
          </div>

          <div className="flex items-center border border-slate-200 bg-white rounded-lg overflow-hidden">
            <button
              type="button"
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              disabled={!canUndo}
              onClick={onUndo}
              className="p-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-35 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Redo"
              title="Redo (Ctrl+Shift+Z)"
              disabled={!canRedo}
              onClick={onRedo}
              className="p-1.5 text-slate-700 hover:bg-slate-100 disabled:opacity-35 border-l border-slate-200 cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            {(
              [
                ['checker', 'Alfa'],
                ['white', 'Terang'],
                ['dark', 'Gelap'],
              ] as Array<[Exclude<BackdropStyle, 'custom'>, string]>
            ).map(([bg, label]) => (
              <button
                key={bg}
                type="button"
                onClick={() => {
                  setBackdrop(bg);
                  onChangeCanvasBackground(null);
                }}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  backdrop === bg
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
            <label
              title="Pilih warna latar belakang kanvas"
              className={`px-1.5 py-0.5 rounded inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer ${
                backdrop === 'custom'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <input
                type="color"
                aria-label="Warna latar kanvas kustom"
                value={doc?.canvasBackground?.slice(0, 7) || customStageBg}
                onChange={(e) => {
                  const hex = e.target.value.toUpperCase();
                  setCustomStageBg(hex);
                  setBackdrop('custom');
                  onChangeCanvasBackground(`${hex}FF`);
                }}
                className="w-3.5 h-3.5 border-0 p-0 bg-transparent cursor-pointer"
              />
              <span>Latar</span>
            </label>
          </div>

          <div className="flex items-center border border-slate-200 bg-white rounded-lg overflow-hidden">
            <button
              type="button"
              aria-label="Perkecil zoom"
              title="Perkecil zoom"
              onClick={() => applyZoom(zoom / 1.25)}
              className="p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Reset zoom 100%"
              title="Atur skala 100% piksel asli"
              onClick={() => {
                applyZoom(1);
                setPan({ x: 0, y: 0 });
              }}
              className="px-2 py-1 font-mono text-[11px] tabular-nums text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              aria-label="Perbesar zoom"
              title="Perbesar zoom (hingga 800%)"
              onClick={() => applyZoom(zoom * 1.25)}
              className="p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Fit to screen"
              title="Sesuaikan ke ukuran layar (Fit to Screen)"
              onClick={handleFitToScreen}
              className="p-1.5 text-slate-600 hover:bg-slate-100 border-l border-slate-200 inline-flex items-center gap-1 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="text-[11px] font-medium pr-0.5 hidden sm:inline">Fit</span>
            </button>
          </div>
        </div>
        </>
        )}
      </div>

      {/* Active Selected Object Quick Bar */}
      {!cornerModeActive && selectedLayer && (
        <div className="px-3 sm:px-4 py-1.5 bg-blue-50 border-b border-blue-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className="w-3 h-3 rounded-xs border border-slate-300 shrink-0"
              style={{ backgroundColor: selectedLayer.colorHex.slice(0, 7) }}
            />
            <span className="font-medium text-blue-950 truncate">
              Terpilih: {selectedLayer.name}
            </span>
            {selectedLayer.locked && (
              <span className="text-[11px] text-amber-800 font-medium">
                (Terkunci)
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                onChangeToolMode(toolMode === 'node' ? 'select' : 'node')
              }
              className="px-2 py-0.5 rounded bg-white border border-blue-200 text-blue-900 text-[11px] font-medium hover:bg-blue-100 cursor-pointer"
            >
              {toolMode === 'node' ? 'Mode Pilih' : 'Edit Node'}
            </button>
            <button
              type="button"
              disabled={selectedLayer.locked}
              onClick={onDeleteSelected}
              className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 text-white text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>Hapus</span>
            </button>
            <button
              type="button"
              aria-label="Bersihkan seleksi"
              onClick={() => onSelectLayer(null)}
              className="p-1 text-blue-700 hover:text-blue-950 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Canvas Stage with real unconstrained zoom + drag pan */}
      <div
        ref={stageRef}
        data-testid="vector-canvas-stage"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onWheel={handleWheel}
        onDoubleClick={handleFitToScreen}
        style={
          !cornerModeActive && backdrop === 'custom'
            ? { backgroundColor: customStageBg }
            : undefined
        }
        className={`relative min-h-[320px] sm:min-h-[440px] lg:min-h-[500px] flex items-center justify-center overflow-hidden select-none touch-none ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        } ${cornerModeActive ? 'checkerboard-bg' : backdropClass}`}
      >
        {isProcessing && (
          <div className="absolute top-3 right-3 z-20 px-3 py-2 rounded-lg bg-slate-900/95 text-white text-xs shadow-sm min-w-[200px] pointer-events-none">
            <div className="flex items-center justify-between gap-3 font-medium">
              <span>{progress?.label ?? 'Memproses grafik planar...'}</span>
              <span className="font-mono tabular-nums text-[11px] text-blue-300">
                {progress ? `${Math.round(progress.percent)}%` : ''}
              </span>
            </div>
            {progress && (
              <div className="mt-1.5 h-1.5 w-full bg-slate-700 rounded-full overflow-hidden">
                <div
                  className="h-full bg-blue-400 transition-all duration-150"
                  style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
                />
              </div>
            )}
          </div>
        )}

        <div className="absolute bottom-2.5 right-3 z-10 pointer-events-none hidden sm:flex items-center gap-1.5 px-2 py-1 rounded bg-white/85 backdrop-blur border border-slate-200 text-[10px] text-slate-600">
          <Move className="w-3 h-3" aria-hidden="true" />
          <span>Seret untuk pan · Ctrl+Scroll zoom · Klik ganda Fit</span>
        </div>

        {!doc || !result || !rasterDataUrl ? (
          <div className="text-center text-sm text-slate-500 px-6">
            <ScanSearch className="w-6 h-6 mx-auto mb-2 text-slate-400" />
            Pilih contoh atau unggah gambar raster untuk memulai vektorisasi.
          </div>
        ) : (
          <div
            data-testid="zoomed-canvas-wrapper"
            className="relative shadow-sm border border-slate-300/60 shrink-0"
            style={{
              width: `${zoomedSize.width}px`,
              height: `${zoomedSize.height}px`,
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`,
              willChange: isDragging ? 'transform' : undefined,
            }}
          >
            {cornerModeActive && !cornerPreview && (
              <div
                aria-hidden="true"
                className="absolute -top-6 left-0 text-[11px] font-semibold text-slate-700 bg-white/90 px-1.5 py-0.5 rounded border border-slate-200 pointer-events-none whitespace-nowrap"
              >
                Original
              </div>
            )}

            {cornerModeActive && (
              <div
                aria-hidden="true"
                className="absolute -bottom-6 left-0 text-[11px] font-mono tabular-nums text-slate-600 bg-white/90 px-1.5 py-0.5 rounded border border-slate-200 pointer-events-none whitespace-nowrap"
              >
                {w} × {h} px
              </div>
            )}

            {cornerModeActive ? (
              cornerPreview ? (
                <div
                  data-testid="corner-preview-canvas"
                  className="w-full h-full"
                >
                  <EditorCanvas
                    doc={doc}
                    zoom={zoom}
                    interactive={false}
                  />
                </div>
              ) : (
                <div
                  data-testid="corner-edit-canvas"
                  className="relative w-full h-full"
                >
                  <img
                    src={rasterDataUrl}
                    alt="Gambar raster asli (diredupkan)"
                    draggable={false}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain block pointer-events-none"
                    style={{
                      opacity: 0.35,
                      imageRendering: zoom > 1.5 ? 'pixelated' : 'auto',
                    }}
                  />
                  <svg
                    viewBox={`0 0 ${w} ${h}`}
                    className="absolute inset-0 w-full h-full pointer-events-none"
                  >
                    {result.edges.map((edge) => {
                      const d = edgeToSvgPathD(edge);
                      if (!d) return null;
                      return (
                        <path
                          key={edge.id}
                          d={d}
                          fill="none"
                          stroke="#0F172A"
                          strokeWidth={1.15}
                          vectorEffect="non-scaling-stroke"
                        />
                      );
                    })}
                  </svg>
                  <CornerOverlay
                    width={w}
                    height={h}
                    zoom={zoom}
                    markers={cornerMarkers}
                    onToggleCornerType={onToggleCornerType ?? (() => {})}
                    onResetCorner={onResetCorner ?? (() => {})}
                    onCommitCornerRadius={onCommitCornerRadius ?? (() => {})}
                  />
                </div>
              )
            ) : backgroundModeActive ? (
              <div className="relative w-full h-full checkerboard-bg" data-testid="background-preview">
                <div className="absolute -top-6 left-0 text-[11px] font-semibold text-slate-700 bg-white/90 px-1.5 py-0.5 rounded border border-slate-200 pointer-events-none whitespace-nowrap">
                  Pratinjau hapus latar
                </div>
                <BackgroundPreview doc={doc} edit={backgroundEdit} onPick={onPickBackground ?? (() => {})} />
              </div>
            ) : (
            <>
            {viewMode === 'raster' && (
              <img
                src={rasterDataUrl}
                alt="Gambar raster asli"
                draggable={false}
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain block"
                style={{ imageRendering: zoom > 1.5 ? 'pixelated' : 'auto' }}
              />
            )}

            {viewMode === 'vector' && (
              <div
                data-testid="svg-preview-container"
                className="relative w-full h-full"
              >
                <EditorCanvas
                  doc={doc}
                  zoom={zoom}
                  interactive={true}
                  toolMode={toolMode}
                  selectedLayerId={selectedLayerId}
                  onSelectLayer={onSelectLayer}
                  onBeginNodeDrag={onBeginNodeDrag}
                  onMoveNode={onMoveNode}
                  onEndNodeDrag={onEndNodeDrag}
                />
                {geometryModeActive && (
                  <GeometryOverlay
                    width={w}
                    height={h}
                    shapes={result.shapes}
                    symmetryReport={result.symmetryReport}
                    geometryReport={geometryReport ?? result.geometryReport}
                    geometryEdit={geometryEdit}
                    section={geometrySection}
                  />
                )}
              </div>
            )}

            {viewMode === 'split' && (
              <div className="relative w-full h-full select-none">
                <div
                  className="absolute inset-0"
                  style={{
                    clipPath: `inset(0 0 0 ${splitPercent}%)`,
                  }}
                >
                  <EditorCanvas
                    doc={doc}
                    zoom={zoom}
                    interactive={true}
                    toolMode={toolMode}
                    selectedLayerId={selectedLayerId}
                    onSelectLayer={onSelectLayer}
                    onBeginNodeDrag={onBeginNodeDrag}
                    onMoveNode={onMoveNode}
                    onEndNodeDrag={onEndNodeDrag}
                  />
                </div>
                <div
                  className="absolute inset-0 overflow-hidden"
                  style={{
                    clipPath: `inset(0 ${100 - splitPercent}% 0 0)`,
                  }}
                >
                  <img
                    src={rasterDataUrl}
                    alt="Lapisan raster asli untuk perbandingan"
                    draggable={false}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain block"
                  />
                </div>
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-blue-600 pointer-events-none"
                  style={{ left: `${splitPercent}%` }}
                />
                <div
                  onPointerDown={(e) => e.stopPropagation()}
                  className="absolute bottom-3 left-3 right-3 z-10 flex items-center gap-3 bg-white/95 backdrop-blur px-3 py-1.5 rounded-lg border border-slate-200 cursor-default"
                >
                  <span className="text-[11px] font-medium text-slate-700 whitespace-nowrap">
                    Raster Asli
                  </span>
                  <input
                    aria-label="Geser pembanding raster dan vektor"
                    type="range"
                    min={0}
                    max={100}
                    value={splitPercent}
                    onChange={(e) => setSplitPercent(Number(e.target.value))}
                    className="w-full accent-blue-600 cursor-pointer"
                  />
                  <span className="text-[11px] font-medium text-blue-700 whitespace-nowrap">
                    Vektor
                  </span>
                </div>
              </div>
            )}

            {viewMode === 'outline' && (
              <div className="relative w-full h-full" data-testid="outline-preview">
                <div className="absolute -top-6 left-0 text-[11px] font-semibold text-slate-700 bg-white/90 px-1.5 py-0.5 rounded border border-slate-200 pointer-events-none whitespace-nowrap">
                  Asli dengan garis vektor
                </div>
                <img
                  src={rasterDataUrl}
                  alt="Gambar asli dengan garis luar vektor"
                  draggable={false}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain block pointer-events-none"
                />
                <svg
                  viewBox={`0 0 ${w} ${h}`}
                  className="absolute inset-0 w-full h-full pointer-events-none"
                >
                  {doc.layers.map((layer) =>
                    layer.visible ? (
                      <path
                        key={layer.id}
                        d={getLayerSvgPathD(layer)}
                        fill="none"
                        stroke="#22D3EE"
                        strokeWidth={1.25}
                        vectorEffect="non-scaling-stroke"
                      />
                    ) : null
                  )}
                </svg>
                {geometryModeActive && (
                  <GeometryOverlay
                    width={w}
                    height={h}
                    shapes={result.shapes}
                    symmetryReport={result.symmetryReport}
                    geometryReport={geometryReport ?? result.geometryReport}
                    geometryEdit={geometryEdit}
                    section={geometrySection}
                  />
                )}
              </div>
            )}

            {viewMode === 'planar' && (
              <div className="relative w-full h-full">
                <div className="w-full h-full">
                  <EditorCanvas
                    doc={doc}
                    zoom={zoom}
                    interactive={false}
                    opacity={0.25}
                  />
                </div>
                <svg
                  viewBox={`0 0 ${w} ${h}`}
                  className="absolute inset-0 w-full h-full pointer-events-none"
                >
                  {/* Shared Planar Graph Edges */}
                  {result.edges.map((edge) => {
                    const d = edgeToSvgPathD(edge);
                    const isInterior =
                      edge.leftRegion >= 0 && edge.rightRegion >= 0;
                    return (
                      <path
                        key={edge.id}
                        d={d}
                        fill="none"
                        stroke={isInterior ? '#2563EB' : '#0F172A'}
                        strokeWidth={isInterior ? 1.15 : 0.9}
                        strokeDasharray={isInterior ? undefined : '2 1.5'}
                      />
                    );
                  })}

                  {/* Corner vs Smooth Curve Nodes */}
                  {result.edges.flatMap((edge) =>
                    edge.simplifiedPoints.map((pt, idx) => {
                      if (
                        edge.isClosedLoop &&
                        idx === edge.simplifiedPoints.length - 1
                      ) {
                        return null;
                      }
                      const isCorner = edge.cornerIndices.includes(idx);
                      if (isCorner) {
                        return (
                          <rect
                            key={`c-${edge.id}-${idx}`}
                            x={pt.x - 1.6}
                            y={pt.y - 1.6}
                            width={3.2}
                            height={3.2}
                            fill="#F59E0B"
                            stroke="#0F172A"
                            strokeWidth={0.5}
                          />
                        );
                      }
                      return (
                        <circle
                          key={`s-${edge.id}-${idx}`}
                          cx={pt.x}
                          cy={pt.y}
                          r={1.1}
                          fill="#FFFFFF"
                          stroke="#2563EB"
                          strokeWidth={0.6}
                        />
                      );
                    })
                  )}

                  {/* Parameterized Shape Center & Bounding Indicators */}
                  {result.shapes
                    .filter((sh) => sh.parameterized)
                    .map((sh) => {
                      const p = sh.parameterized!;
                      return (
                        <g key={`p-${sh.id}`}>
                          <circle
                            cx={p.cx}
                            cy={p.cy}
                            r={2.5}
                            fill="none"
                            stroke="#10B981"
                            strokeWidth={0.9}
                          />
                          <line
                            x1={p.cx - 4}
                            y1={p.cy}
                            x2={p.cx + 4}
                            y2={p.cy}
                            stroke="#10B981"
                            strokeWidth={0.7}
                          />
                          <line
                            x1={p.cx}
                            y1={p.cy - 4}
                            x2={p.cx}
                            y2={p.cy + 4}
                            stroke="#10B981"
                            strokeWidth={0.7}
                          />
                        </g>
                      );
                    })}
                </svg>
              </div>
            )}
            </>
            )}
          </div>
        )}
      </div>

      {/* Non-overlapping Planar Graph Legend Bar */}
      {!cornerModeActive && viewMode === 'planar' && result && (
        <div className="border-t border-slate-200 px-4 py-2 bg-white flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11px] text-slate-700">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-blue-600 inline-block" aria-hidden="true" />
            <span>Batas Bersama Planar</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-amber-500 border border-slate-900 inline-block" aria-hidden="true" />
            <span>Sudut Tajam</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-white border-2 border-blue-600 inline-block" aria-hidden="true" />
            <span>Simpul Kurva Halus</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full border-2 border-emerald-500 inline-block" aria-hidden="true" />
            <span>Bentuk Terparameterisasi</span>
          </span>
        </div>
      )}

      {/* Quantitative Tabular Readout Strip */}
      {stats && (
        <div className="border-t border-slate-200 px-4 py-3 bg-slate-50 grid grid-cols-2 sm:grid-cols-4 gap-x-5 gap-y-2.5 text-xs">
          <div>
            <div className="text-slate-500">Dimensi</div>
            <div className="font-mono font-semibold tabular-nums text-slate-900">
              {stats.width}×{stats.height} px
            </div>
          </div>
          <div>
            <div className="text-slate-500">Bentuk Output</div>
            <div className="font-mono font-semibold tabular-nums text-slate-900">
              {stats.outputShapes} ({stats.holeLoops} lubang)
            </div>
          </div>
          <div>
            <div className="text-slate-500">Tepi &amp; Simpul Planar</div>
            <div className="font-mono font-semibold tabular-nums text-slate-900">
              {stats.planarEdges} tepi
              {result?.topologyReport
                ? ` (${result.topologyReport.sharedEdgeCount} bersama)`
                : ''}{' '}
              · {stats.sharpCorners} tajam / {stats.smoothNodes} halus
            </div>
          </div>
          <div>
            <div className="text-slate-500">Primitif &amp; Output</div>
            <div className="font-mono font-semibold tabular-nums text-slate-900">
              {stats.parameterizedCount} bentuk · {(stats.svgByteSize / 1024).toFixed(1)} KB ({stats.processingTimeMs} ms)
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
