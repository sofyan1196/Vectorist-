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
  pathTraceTrigger?: number;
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
  pathTraceTrigger = 0,
}) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const lastTraceIdRef = useRef<number>(0);
  const [playingTraceId, setPlayingTraceId] = useState<number>(0);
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

  // Trigger single path-trace outline animation after a new upload finishes
  useEffect(() => {
    if (!pathTraceTrigger || pathTraceTrigger === lastTraceIdRef.current) return;
    lastTraceIdRef.current = pathTraceTrigger;
    if (doc && doc.layers.length > 300) return;
    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }
    setPlayingTraceId(pathTraceTrigger);
    const timer = window.setTimeout(() => {
      setPlayingTraceId(0);
    }, 760);
    return () => window.clearTimeout(timer);
  }, [pathTraceTrigger, doc]);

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
      className="bg-surface-1 border border-hairline rounded-xl flex flex-col overflow-hidden lg:h-full"
    >
      {/* Viewport Toolbar */}
      <div className="px-3 sm:px-4 py-2 border-b border-hairline flex flex-wrap items-center justify-between gap-2 bg-surface-1 shrink-0">
        {cornerModeActive ? (
          <>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-ink">
                Editor Sudut
              </span>
              <span className="text-xs text-ink-subtle hidden sm:inline">
                {cornerPreview ? 'Pratinjau warna akhir' : 'Original + penanda sudut'}
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center border border-hairline bg-surface-2 rounded-lg overflow-hidden">
                <button
                  type="button"
                  aria-label="Undo"
                  title="Undo (Ctrl+Z)"
                  disabled={!canUndo}
                  onClick={onUndo}
                  className="p-1.5 text-ink hover:bg-surface-3 disabled:opacity-35 cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Redo"
                  title="Redo (Ctrl+Shift+Z)"
                  disabled={!canRedo}
                  onClick={onRedo}
                  className="p-1.5 text-ink hover:bg-surface-3 disabled:opacity-35 border-l border-hairline cursor-pointer"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center border border-hairline bg-surface-2 rounded-lg overflow-hidden">
                <button
                  type="button"
                  aria-label="Perkecil zoom"
                  title="Perkecil"
                  onClick={() => applyZoom(zoom / 1.25)}
                  className="p-1.5 text-ink-muted hover:text-ink hover:bg-surface-3 cursor-pointer"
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
                  className="px-2 py-1 font-mono text-xs tabular-nums text-ink hover:bg-surface-3 cursor-pointer"
                >
                  1:1
                </button>
                <button
                  type="button"
                  aria-label="Perbesar zoom"
                  title="Perbesar"
                  onClick={() => applyZoom(zoom * 1.25)}
                  className="p-1.5 text-ink-muted hover:text-ink hover:bg-surface-3 cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Paskan layar"
                  title="Paskan ke layar"
                  onClick={handleFitToScreen}
                  className="px-2 py-1.5 text-ink-muted hover:text-ink hover:bg-surface-3 border-l border-hairline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span className="text-xs font-medium">Paskan</span>
                </button>
              </div>

              <button
                type="button"
                aria-pressed={cornerPreview}
                onClick={() => setCornerPreview((prev) => !prev)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                  cornerPreview
                    ? 'bg-primary border-primary text-white hover:bg-primary-hover'
                    : 'bg-surface-2 border-hairline-strong text-ink hover:bg-surface-3'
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
          className="flex items-center gap-1 p-1 bg-surface-2 border border-hairline rounded-lg overflow-x-auto max-w-full"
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
              className={`px-2.5 sm:px-3 py-1.5 min-h-[44px] md:min-h-0 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                viewMode === mode
                  ? 'bg-surface-3 text-ink border border-hairline-strong'
                  : 'text-ink-muted hover:text-ink border border-transparent'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Interactive Editor Tools & Undo/Redo */}
          <div className="flex items-center gap-0.5 p-0.5 bg-surface-2 border border-hairline rounded-lg">
            <button
              type="button"
              title="Pilih Objek & Pan Kanvas"
              onClick={() => onChangeToolMode('select')}
              className={`px-2 py-1 text-xs font-medium rounded inline-flex items-center gap-1 transition-colors cursor-pointer ${
                toolMode === 'select'
                  ? 'bg-surface-3 text-ink border border-hairline-strong'
                  : 'text-ink-muted hover:text-ink border border-transparent'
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
              className={`px-2 py-1 text-xs font-medium rounded inline-flex items-center gap-1 transition-colors cursor-pointer ${
                toolMode === 'node'
                  ? 'bg-primary text-white border border-primary'
                  : 'text-ink-muted hover:text-ink border border-transparent'
              }`}
            >
              <PenTool className="w-3 h-3" />
              <span>Node</span>
            </button>
          </div>

          <div className="flex items-center border border-hairline bg-surface-2 rounded-lg overflow-hidden">
            <button
              type="button"
              aria-label="Undo"
              title="Undo (Ctrl+Z)"
              disabled={!canUndo}
              onClick={onUndo}
              className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 p-1.5 inline-flex items-center justify-center text-ink hover:bg-surface-3 disabled:opacity-35 cursor-pointer"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Redo"
              title="Redo (Ctrl+Shift+Z)"
              disabled={!canRedo}
              onClick={onRedo}
              className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 p-1.5 inline-flex items-center justify-center text-ink hover:bg-surface-3 disabled:opacity-35 border-l border-hairline cursor-pointer"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-1 p-1 bg-surface-2 border border-hairline rounded-lg">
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
                className={`px-2 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  backdrop === bg
                    ? 'bg-surface-3 text-ink border border-hairline-strong'
                    : 'text-ink-muted hover:text-ink border border-transparent'
                }`}
              >
                {label}
              </button>
            ))}
            <label
              title="Pilih warna latar belakang kanvas"
              className={`px-1.5 py-0.5 rounded inline-flex items-center gap-1 text-xs font-medium cursor-pointer ${
                backdrop === 'custom'
                  ? 'bg-surface-3 text-ink border border-hairline-strong'
                  : 'text-ink-muted hover:text-ink border border-transparent'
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

          <div className="flex items-center border border-hairline bg-surface-2 rounded-lg overflow-hidden">
            <button
              type="button"
              aria-label="Perkecil zoom"
              title="Perkecil zoom"
              onClick={() => applyZoom(zoom / 1.25)}
              className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 p-1.5 inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-3 cursor-pointer"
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
              className="min-h-[44px] md:min-h-0 px-2 py-1 font-mono text-xs tabular-nums text-ink hover:bg-surface-3 cursor-pointer"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              aria-label="Perbesar zoom"
              title="Perbesar zoom (hingga 800%)"
              onClick={() => applyZoom(zoom * 1.25)}
              className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 p-1.5 inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-3 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Fit to screen"
              title="Sesuaikan ke ukuran layar (Fit to Screen)"
              onClick={handleFitToScreen}
              className="min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 p-1.5 text-ink-muted hover:text-ink hover:bg-surface-3 border-l border-hairline inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="text-xs font-medium pr-0.5 hidden sm:inline">Fit</span>
            </button>
          </div>
        </div>
        </>
        )}
      </div>

      {/* Active Selected Object Quick Bar */}
      {!cornerModeActive && selectedLayer && (
        <div className="px-3 sm:px-4 py-1.5 bg-surface-2 border-b border-path/50 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-1.5 h-1.5 bg-path shrink-0" aria-hidden="true" />
            <span
              className="w-3 h-3 rounded-xs border border-hairline-strong shrink-0"
              style={{ backgroundColor: selectedLayer.colorHex.slice(0, 7) }}
            />
            <span className="font-medium text-ink truncate">
              Terpilih: {selectedLayer.name}
            </span>
            {selectedLayer.locked && (
              <span className="text-xs text-warning font-medium">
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
              className="px-2 py-0.5 rounded-lg bg-surface-1 border border-hairline-strong text-ink text-xs font-medium hover:bg-surface-3 cursor-pointer"
            >
              {toolMode === 'node' ? 'Mode Pilih' : 'Edit Node'}
            </button>
            <button
              type="button"
              disabled={selectedLayer.locked}
              onClick={onDeleteSelected}
              className="px-2 py-0.5 rounded-lg bg-surface-1 border border-danger/50 hover:bg-danger/15 disabled:opacity-40 text-danger text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              <span>Hapus</span>
            </button>
            <button
              type="button"
              aria-label="Bersihkan seleksi"
              onClick={() => onSelectLayer(null)}
              className="p-1 text-ink-subtle hover:text-ink cursor-pointer"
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
        className={`relative min-h-[55dvh] md:min-h-[440px] lg:min-h-0 lg:flex-1 flex items-center justify-center overflow-hidden select-none touch-none ${
          isDragging ? 'cursor-grabbing' : 'cursor-grab'
        } ${cornerModeActive ? 'checkerboard-bg' : backdropClass}`}
      >
        {isProcessing && (
          <div className="absolute top-3 right-3 z-20 px-3 py-2 rounded-lg bg-surface-1 border border-hairline text-ink text-xs shadow-[0_12px_32px_rgb(0_0_0/0.45)] min-w-[200px] pointer-events-none">
            <div className="flex items-center justify-between gap-3 font-medium">
              <span>{progress?.label ?? 'Memproses grafik planar...'}</span>
              <span className="font-mono tabular-nums text-xs text-primary-text">
                {progress ? `${Math.round(progress.percent)}%` : ''}
              </span>
            </div>
            {progress && (
              <div className="mt-1.5 h-1.5 w-full bg-surface-3 rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary transition-all duration-150"
                  style={{ width: `${Math.max(4, Math.min(100, progress.percent))}%` }}
                />
              </div>
            )}
          </div>
        )}

        <div className="absolute bottom-2.5 right-3 z-10 pointer-events-none hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-surface-1/95 border border-hairline text-xs text-ink-muted shadow-[0_12px_32px_rgb(0_0_0/0.45)]">
          <Move className="w-3 h-3" aria-hidden="true" />
          <span>Seret untuk pan · Ctrl+Scroll zoom · Klik ganda Fit</span>
        </div>

        {!doc || !result || !rasterDataUrl ? (
          <div className="text-center text-sm text-ink-subtle bg-surface-1/90 border border-hairline rounded-xl px-6 py-4">
            <ScanSearch className="w-6 h-6 mx-auto mb-2 text-ink-subtle" />
            Pilih contoh atau unggah gambar raster untuk memulai vektorisasi.
          </div>
        ) : (
          <div
            data-testid="zoomed-canvas-wrapper"
            className="relative shadow-[0_12px_32px_rgb(0_0_0/0.35)] border border-hairline-strong/60 shrink-0"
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
                className="absolute -top-7 left-0 text-xs font-semibold text-ink bg-surface-1 px-2 py-0.5 rounded border border-hairline pointer-events-none whitespace-nowrap"
              >
                Original
              </div>
            )}

            {cornerModeActive && (
              <div
                aria-hidden="true"
                className="absolute -bottom-7 left-0 text-xs font-mono tabular-nums text-ink-muted bg-surface-1 px-2 py-0.5 rounded border border-hairline pointer-events-none whitespace-nowrap"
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
                          stroke="#141414"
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
                <div className="absolute -top-7 left-0 text-xs font-semibold text-ink bg-surface-1 px-2 py-0.5 rounded border border-hairline pointer-events-none whitespace-nowrap">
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
                {playingTraceId > 0 && doc.layers.length <= 300 && (
                  <svg
                    key={`trace-${playingTraceId}`}
                    viewBox={`0 0 ${w} ${h}`}
                    aria-hidden="true"
                    data-testid="path-trace-overlay"
                    className="absolute inset-0 w-full h-full pointer-events-none"
                  >
                    {doc.layers.map((layer) => {
                      if (!layer.visible) return null;
                      const d = getLayerSvgPathD(layer, 1);
                      if (!d) return null;
                      return (
                        <path
                          key={layer.id}
                          d={d}
                          pathLength={1}
                          fill="none"
                          stroke="var(--color-path)"
                          strokeWidth={1.6}
                          vectorEffect="non-scaling-stroke"
                          strokeDasharray="1"
                          className="path-trace-stroke"
                        />
                      );
                    })}
                  </svg>
                )}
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
                  className="absolute top-0 bottom-0 w-0.5 bg-path pointer-events-none"
                  style={{ left: `${splitPercent}%` }}
                />
                <div
                  onPointerDown={(e) => e.stopPropagation()}
                  className="absolute bottom-3 left-3 right-3 z-10 flex items-center gap-3 bg-surface-1/95 px-3 py-1.5 rounded-lg border border-hairline shadow-[0_12px_32px_rgb(0_0_0/0.45)] cursor-default"
                >
                  <span className="text-xs font-medium text-ink-muted whitespace-nowrap">
                    Raster Asli
                  </span>
                  <input
                    aria-label="Geser pembanding raster dan vektor"
                    type="range"
                    min={0}
                    max={100}
                    value={splitPercent}
                    onChange={(e) => setSplitPercent(Number(e.target.value))}
                    className="w-full accent-primary cursor-pointer"
                  />
                  <span className="text-xs font-medium text-primary-text whitespace-nowrap">
                    Vektor
                  </span>
                </div>
              </div>
            )}

            {viewMode === 'outline' && (
              <div className="relative w-full h-full" data-testid="outline-preview">
                <div className="absolute -top-7 left-0 text-xs font-semibold text-ink bg-surface-1 px-2 py-0.5 rounded border border-hairline pointer-events-none whitespace-nowrap">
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
                        stroke="var(--color-path)"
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
                        stroke={isInterior ? 'var(--color-path)' : '#333333'}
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
                            fill="var(--color-warning)"
                            stroke="#141414"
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
                          stroke="var(--color-path)"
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
                            stroke="var(--color-success)"
                            strokeWidth={0.9}
                          />
                          <line
                            x1={p.cx - 4}
                            y1={p.cy}
                            x2={p.cx + 4}
                            y2={p.cy}
                            stroke="var(--color-success)"
                            strokeWidth={0.7}
                          />
                          <line
                            x1={p.cx}
                            y1={p.cy - 4}
                            x2={p.cx}
                            y2={p.cy + 4}
                            stroke="var(--color-success)"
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
        <div className="border-t border-hairline px-4 py-2 bg-surface-1 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-ink-muted shrink-0">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 bg-path inline-block" aria-hidden="true" />
            <span>Batas Bersama Planar</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 bg-warning border border-app inline-block" aria-hidden="true" />
            <span>Sudut Tajam</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-white border-2 border-path inline-block" aria-hidden="true" />
            <span>Simpul Kurva Halus</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full border-2 border-success inline-block" aria-hidden="true" />
            <span>Bentuk Terparameterisasi</span>
          </span>
        </div>
      )}

      {/* Quantitative Tabular Readout Strip */}
      {stats && (
        <div className="border-t border-hairline px-4 py-2.5 bg-surface-2 grid grid-cols-2 sm:grid-cols-4 gap-x-5 gap-y-2 text-xs shrink-0">
          <div>
            <div className="text-ink-subtle">Dimensi</div>
            <div className="font-mono font-semibold tabular-nums text-ink">
              {stats.width}×{stats.height} px
            </div>
          </div>
          <div>
            <div className="text-ink-subtle">Bentuk Output</div>
            <div className="font-mono font-semibold tabular-nums text-ink">
              {stats.outputShapes} ({stats.holeLoops} lubang)
            </div>
          </div>
          <div>
            <div className="text-ink-subtle">Tepi &amp; Simpul Planar</div>
            <div className="font-mono font-semibold tabular-nums text-ink">
              {stats.planarEdges} tepi
              {result?.topologyReport
                ? ` (${result.topologyReport.sharedEdgeCount} bersama)`
                : ''}{' '}
              · {stats.sharpCorners} tajam / {stats.smoothNodes} halus
            </div>
          </div>
          <div>
            <div className="text-ink-subtle">Primitif &amp; Output</div>
            <div className="font-mono font-semibold tabular-nums text-ink">
              {stats.parameterizedCount} bentuk · {(stats.svgByteSize / 1024).toFixed(1)} KB ({stats.processingTimeMs} ms)
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
