import React, { useState } from 'react';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import { edgeToSvgPathD } from '../engine/shapesAndExport';
import { VectorizeResult } from '../engine/types';

export type ViewportMode = 'vector' | 'split' | 'planar' | 'raster';
export type BackdropStyle = 'checker' | 'white' | 'dark';

interface VectorViewportProps {
  rasterDataUrl: string | null;
  result: VectorizeResult | null;
  isProcessing: boolean;
  viewMode: ViewportMode;
  onChangeViewMode: (mode: ViewportMode) => void;
}

export const VectorViewport: React.FC<VectorViewportProps> = ({
  rasterDataUrl,
  result,
  isProcessing,
  viewMode,
  onChangeViewMode,
}) => {
  const [zoom, setZoom] = useState<number>(1);
  const [backdrop, setBackdrop] = useState<BackdropStyle>('checker');
  const [splitPercent, setSplitPercent] = useState<number>(50);

  const backdropClass =
    backdrop === 'checker'
      ? 'checkerboard-bg'
      : backdrop === 'white'
        ? 'bg-white'
        : 'checkerboard-dark';

  const stats = result?.stats;
  const w = stats?.width ?? 320;
  const h = stats?.height ?? 240;

  return (
    <section
      aria-label="Viewport hasil vektorisasi"
      className="bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden"
    >
      {/* Viewport Toolbar */}
      <div className="px-3 sm:px-4 py-2.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 bg-slate-50/70">
        <div
          role="tablist"
          aria-label="Mode tampilan viewport"
          className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto max-w-full"
        >
          {(
            [
              ['vector', 'Hasil Vektor'],
              ['split', 'Perbandingan Split'],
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

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            {(
              [
                ['checker', 'Alfa'],
                ['white', 'Terang'],
                ['dark', 'Gelap'],
              ] as Array<[BackdropStyle, string]>
            ).map(([bg, label]) => (
              <button
                key={bg}
                type="button"
                onClick={() => setBackdrop(bg)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  backdrop === bg
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center border border-slate-200 bg-white rounded-lg overflow-hidden">
            <button
              type="button"
              aria-label="Perkecil zoom"
              onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
              className="p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="px-2 font-mono text-[11px] tabular-nums text-slate-700">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              aria-label="Perbesar zoom"
              onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
              className="p-1.5 text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              aria-label="Reset zoom 100%"
              onClick={() => setZoom(1)}
              className="p-1.5 text-slate-600 hover:bg-slate-100 border-l border-slate-200 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Canvas Stage */}
      <div
        data-testid="vector-canvas-stage"
        className={`relative min-h-[280px] sm:min-h-[420px] lg:min-h-[480px] flex items-center justify-center p-4 sm:p-6 overflow-auto ${backdropClass}`}
      >
        {isProcessing && (
          <div className="absolute top-3 right-3 z-20 px-3 py-1.5 rounded-lg bg-slate-900/90 text-white text-xs font-medium">
            Memproses grafik planar...
          </div>
        )}

        {!result || !rasterDataUrl ? (
          <div className="text-center text-sm text-slate-500">
            Pilih contoh atau unggah gambar raster untuk memulai vektorisasi.
          </div>
        ) : (
          <div
            className="relative shadow-sm border border-slate-300/60 transition-transform duration-150 shrink-0"
            style={{
              width: w * 1.75 * zoom,
              aspectRatio: `${w} / ${h}`,
              maxWidth: '100%',
            }}
          >
            {viewMode === 'raster' && (
              <img
                src={rasterDataUrl}
                alt="Gambar raster asli"
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain block"
                style={{ imageRendering: zoom > 1.5 ? 'pixelated' : 'auto' }}
              />
            )}

            {viewMode === 'vector' && (
              <div
                data-testid="svg-preview-container"
                className="w-full h-full [&>svg]:w-full [&>svg]:h-full"
                dangerouslySetInnerHTML={{ __html: result.svg }}
              />
            )}

            {viewMode === 'split' && (
              <div className="relative w-full h-full select-none">
                <div
                  className="absolute inset-0 [&>svg]:w-full [&>svg]:h-full"
                  style={{
                    clipPath: `inset(0 0 0 ${splitPercent}%)`,
                  }}
                  dangerouslySetInnerHTML={{ __html: result.svg }}
                />
                <div
                  className="absolute inset-0 overflow-hidden"
                  style={{
                    clipPath: `inset(0 ${100 - splitPercent}% 0 0)`,
                  }}
                >
                  <img
                    src={rasterDataUrl}
                    alt="Lapisan raster asli untuk perbandingan"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain block"
                  />
                </div>
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-blue-600 pointer-events-none"
                  style={{ left: `${splitPercent}%` }}
                />
                <div className="absolute bottom-3 left-4 right-4 z-10 flex items-center gap-3 bg-white/90 backdrop-blur px-3 py-1.5 rounded-lg border border-slate-200">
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

            {viewMode === 'planar' && (
              <div className="relative w-full h-full">
                <div
                  className="w-full h-full opacity-25 [&>svg]:w-full [&>svg]:h-full"
                  dangerouslySetInnerHTML={{ __html: result.svg }}
                />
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
          </div>
        )}
      </div>

      {/* Non-overlapping Planar Graph Legend Bar */}
      {viewMode === 'planar' && result && (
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
              {stats.planarEdges} tepi · {stats.sharpCorners} tajam / {stats.smoothNodes} halus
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
