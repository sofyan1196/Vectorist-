import React, { useState } from 'react';
import {
  BrainCircuit,
  Check,
  Copy,
  Download,
  RotateCcw,
  Sliders,
  Code2,
} from 'lucide-react';
import {
  AIAnalysisResult,
  CurvePreset,
  CurvePrimitiveType,
  DEFAULT_CONFIG,
  DxfCompatibilityLevel,
  RasterRestorationMode,
  VectorizerConfig,
  VectorizeResult,
} from '../engine/types';

export type InspectorTab = 'parameters' | 'ai' | 'export';

interface InspectorPanelProps {
  config: VectorizerConfig;
  onChangeConfig: (next: VectorizerConfig) => void;
  result: VectorizeResult | null;
  aiAnalysis: AIAnalysisResult | null;
  aiLoading: boolean;
  aiError: string | null;
  onRunAIAnalysis: () => void;
  onApplyAIRecommendation: (rec: AIAnalysisResult, alsoRemoveBg?: boolean) => void;
  onRemoveRecommendedBg: (hex: string) => void;
}

const CURVE_LABELS: Record<CurvePrimitiveType, string> = {
  line: 'Garis Lurus (Line)',
  cubic: 'Bézier Kubik (Cubic)',
  quadratic: 'Bézier Kuadrat (Quadratic)',
  circular_arc: 'Busur Lingkaran (Circular Arc)',
  elliptical_arc: 'Busur Elips (Elliptical Arc)',
};

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  config,
  onChangeConfig,
  result,
  aiAnalysis,
  aiLoading,
  aiError,
  onRunAIAnalysis,
  onApplyAIRecommendation,
  onRemoveRecommendedBg,
}) => {
  const [activeTab, setActiveTab] = useState<InspectorTab>('parameters');
  const [copiedSvg, setCopiedSvg] = useState(false);

  const applyCurvePreset = (preset: CurvePreset) => {
    const allowed: Record<CurvePrimitiveType, boolean> =
      preset === 'full'
        ? {
            line: true,
            cubic: true,
            quadratic: true,
            circular_arc: true,
            elliptical_arc: true,
          }
        : preset === 'illustrator'
          ? {
              line: true,
              cubic: true,
              quadratic: false,
              circular_arc: false,
              elliptical_arc: false,
            }
          : {
              line: true,
              cubic: false,
              quadratic: false,
              circular_arc: true,
              elliptical_arc: true,
            };

    onChangeConfig({
      ...config,
      output: {
        ...config.output,
        allowed_curves: allowed,
      },
    });
  };

  const toggleCurve = (key: CurvePrimitiveType) => {
    const next = {
      ...config.output.allowed_curves,
      [key]: !config.output.allowed_curves[key],
    };
    // Ensure at least line remains enabled
    if (!Object.values(next).some(Boolean)) {
      next.line = true;
    }
    onChangeConfig({
      ...config,
      output: {
        ...config.output,
        allowed_curves: next,
      },
    });
  };

  const handleDownload = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleCopySvg = async () => {
    if (!result?.svg) return;
    try {
      await navigator.clipboard.writeText(result.svg);
      setCopiedSvg(true);
      setTimeout(() => setCopiedSvg(false), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const activeCurveCounts = result?.stats.curveCounts;

  return (
    <aside className="bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
      {/* Tab Selector */}
      <div
        role="tablist"
        aria-label="Panel inspeksi dan ekspor"
        className="grid grid-cols-3 border-b border-slate-200 bg-slate-50/70 p-1 gap-1"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'parameters'}
          onClick={() => setActiveTab('parameters')}
          className={`flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'parameters'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Sliders className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Parameter</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'ai'}
          onClick={() => setActiveTab('ai')}
          className={`flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'ai'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <BrainCircuit className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>AI Vision</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'export'}
          onClick={() => setActiveTab('export')}
          className={`flex items-center justify-center gap-1.5 py-2 px-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'export'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Code2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Ekspor</span>
        </button>
      </div>

      <div className="p-4 flex flex-col gap-5">
        {activeTab === 'parameters' && (
          <>
            {/* 1. Segmentasi Warna & Pembersihan Noise */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-semibold text-slate-900">
                  Segmentasi &amp; Pembersihan Noise
                </h3>
                <button
                  type="button"
                  onClick={() =>
                    onChangeConfig({
                      ...DEFAULT_CONFIG,
                      processing: {
                        ...DEFAULT_CONFIG.processing,
                        palette: config.processing.palette,
                      },
                    })
                  }
                  className="text-[11px] font-medium text-slate-500 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  <span>Reset</span>
                </button>
              </div>

              <div className="space-y-3">
                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <label
                      htmlFor="max-colors-input"
                      className="font-mono text-[11px] text-slate-700"
                    >
                      processing.max_colors
                    </label>
                    <span className="font-mono text-xs tabular-nums font-medium text-slate-900">
                      {config.processing.max_colors === 0
                        ? '0 (Otomatis)'
                        : config.processing.max_colors}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      id="max-colors-input"
                      type="range"
                      min={0}
                      max={64}
                      step={1}
                      value={Math.min(64, config.processing.max_colors)}
                      onChange={(e) =>
                        onChangeConfig({
                          ...config,
                          processing: {
                            ...config.processing,
                            max_colors: Number(e.target.value),
                          },
                        })
                      }
                      className="w-full accent-blue-600 cursor-pointer"
                    />
                    <input
                      aria-label="Nilai numerik max_colors"
                      type="number"
                      min={0}
                      max={256}
                      value={config.processing.max_colors}
                      onChange={(e) =>
                        onChangeConfig({
                          ...config,
                          processing: {
                            ...config.processing,
                            max_colors: Math.max(
                              0,
                              Math.min(256, Number(e.target.value) || 0)
                            ),
                          },
                        })
                      }
                      className="w-14 px-2 py-1 text-xs font-mono tabular-nums border border-slate-300 rounded text-right"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <label
                      htmlFor="min-area-input"
                      className="font-mono text-[11px] text-slate-700"
                    >
                      processing.shapes.min_area_px
                    </label>
                    <span className="font-mono text-xs tabular-nums font-medium text-slate-900">
                      {config.processing.shapes.min_area_px} px
                    </span>
                  </div>
                  <input
                    id="min-area-input"
                    type="range"
                    min={0}
                    max={12}
                    step={0.125}
                    value={config.processing.shapes.min_area_px}
                    onChange={(e) =>
                      onChangeConfig({
                        ...config,
                        processing: {
                          ...config.processing,
                          shapes: {
                            min_area_px: Number(e.target.value),
                          },
                        },
                      })
                    }
                    className="w-full accent-blue-600 cursor-pointer"
                  />
                </div>

                <label className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer">
                  <span>Presisi Sub-Piksel 32-bit &amp; Alfa</span>
                  <input
                    type="checkbox"
                    checked={config.subpixel_precision}
                    onChange={(e) =>
                      onChangeConfig({
                        ...config,
                        subpixel_precision: e.target.checked,
                      })
                    }
                    className="rounded accent-blue-600 w-4 h-4 cursor-pointer"
                  />
                </label>

                <div className="pt-1 border-t border-slate-100 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-800">
                      Pemulihan Gambar Pecah
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeConfig({
                          ...config,
                          processing: {
                            ...config.processing,
                            restoration_mode: 'strong',
                            palette_tolerance: Math.max(
                              36,
                              config.processing.palette_tolerance
                            ),
                            shapes: {
                              min_area_px: Math.max(
                                2.0,
                                config.processing.shapes.min_area_px
                              ),
                            },
                          },
                          curve_error_tolerance: Math.max(
                            0.75,
                            config.curve_error_tolerance
                          ),
                        })
                      }
                      className="text-[11px] font-medium text-blue-700 hover:text-blue-900 cursor-pointer"
                    >
                      Preset Gambar Pecah
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        ['off', 'Normal'],
                        ['light', 'Ringan'],
                        ['strong', 'Kuat'],
                      ] as Array<[RasterRestorationMode, string]>
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() =>
                          onChangeConfig({
                            ...config,
                            processing: {
                              ...config.processing,
                              restoration_mode: mode,
                            },
                          })
                        }
                        className={`py-1 px-2 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                          config.processing.restoration_mode === mode
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Untuk gambar beresolusi kecil, buram, atau artefak JPEG: pilih{' '}
                    <span className="font-medium text-slate-700">Ringan/Kuat</span>{' '}
                    untuk denoise bilateral, super-sampling 2×, dan pembuangan bintik.
                  </p>

                  <div>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <label
                        htmlFor="curve-tol-input"
                        className="text-[11px] text-slate-700"
                      >
                        Kehalusan Kurva (curve_error_tolerance)
                      </label>
                      <span className="font-mono text-xs tabular-nums font-medium text-slate-900">
                        {config.curve_error_tolerance.toFixed(2)} px
                      </span>
                    </div>
                    <input
                      id="curve-tol-input"
                      type="range"
                      min={0.2}
                      max={1.5}
                      step={0.05}
                      value={config.curve_error_tolerance}
                      onChange={(e) =>
                        onChangeConfig({
                          ...config,
                          curve_error_tolerance: Number(e.target.value),
                        })
                      }
                      className="w-full accent-blue-600 cursor-pointer"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 2. Bentuk Terparameterisasi & 5 Primitif Kurva */}
            <div className="border-t border-slate-200 pt-4">
              <h3 className="text-xs font-semibold text-slate-900 mb-2.5">
                Bentuk Terparameterisasi &amp; Kurva
              </h3>

              <label className="flex items-center justify-between gap-2 text-xs text-slate-700 mb-3 cursor-pointer">
                <span className="font-mono text-[11px]">
                  parameterized_shapes.flatten
                </span>
                <input
                  type="checkbox"
                  checked={config.output.parameterized_shapes.flatten}
                  onChange={(e) =>
                    onChangeConfig({
                      ...config,
                      output: {
                        ...config.output,
                        parameterized_shapes: { flatten: e.target.checked },
                      },
                    })
                  }
                  className="rounded accent-blue-600 w-4 h-4 cursor-pointer"
                />
              </label>

              <div className="mb-2.5">
                <div className="text-[11px] text-slate-500 mb-1.5">
                  Preset Kompatibilitas Kurva
                </div>
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    onClick={() => applyCurvePreset('full')}
                    className="px-2 py-1.5 text-[11px] font-medium border border-slate-200 rounded-md hover:bg-slate-100 text-slate-800 cursor-pointer"
                  >
                    5 Primitif
                  </button>
                  <button
                    type="button"
                    onClick={() => applyCurvePreset('illustrator')}
                    className="px-2 py-1.5 text-[11px] font-medium border border-slate-200 rounded-md hover:bg-slate-100 text-slate-800 cursor-pointer"
                  >
                    Illustrator
                  </button>
                  <button
                    type="button"
                    onClick={() => applyCurvePreset('cad')}
                    className="px-2 py-1.5 text-[11px] font-medium border border-slate-200 rounded-md hover:bg-slate-100 text-slate-800 cursor-pointer"
                  >
                    CAD / CNC
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                {(Object.keys(CURVE_LABELS) as CurvePrimitiveType[]).map(
                  (key) => (
                    <label
                      key={key}
                      className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer"
                    >
                      <span className="truncate">{CURVE_LABELS[key]}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        {activeCurveCounts && (
                          <span className="font-mono text-[11px] tabular-nums text-slate-400">
                            {activeCurveCounts[key]}
                          </span>
                        )}
                        <input
                          type="checkbox"
                          checked={config.output.allowed_curves[key]}
                          onChange={() => toggleCurve(key)}
                          className="rounded accent-blue-600 w-3.5 h-3.5 cursor-pointer"
                        />
                      </div>
                    </label>
                  )
                )}
              </div>
            </div>

            {/* 3. Draw Style, Stacking & Gap Filler */}
            <div className="border-t border-slate-200 pt-4 space-y-3">
              <h3 className="text-xs font-semibold text-slate-900">
                Penyusunan Bentuk &amp; Output
              </h3>

              <div>
                <div className="font-mono text-[11px] text-slate-700 mb-1">
                  output.draw_style
                </div>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeConfig({
                        ...config,
                        output: { ...config.output, draw_style: 'fill_shapes' },
                      })
                    }
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      config.output.draw_style === 'fill_shapes'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    fill_shapes
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeConfig({
                        ...config,
                        output: {
                          ...config.output,
                          draw_style: 'stroke_edges',
                        },
                      })
                    }
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      config.output.draw_style === 'stroke_edges'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    stroke_edges
                  </button>
                </div>
              </div>

              <div>
                <div className="font-mono text-[11px] text-slate-700 mb-1">
                  output.shape_stacking
                </div>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeConfig({
                        ...config,
                        output: { ...config.output, shape_stacking: 'cutouts' },
                      })
                    }
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      config.output.shape_stacking === 'cutouts'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    cutouts
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeConfig({
                        ...config,
                        output: { ...config.output, shape_stacking: 'stacked' },
                      })
                    }
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                      config.output.shape_stacking === 'stacked'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    stacked
                  </button>
                </div>
              </div>

              <div className="pt-1">
                <label className="flex items-center justify-between gap-2 text-xs text-slate-700 mb-1.5 cursor-pointer">
                  <span className="font-mono text-[11px]">
                    output.gap_filler
                  </span>
                  <input
                    type="checkbox"
                    checked={config.output.gap_filler.enabled}
                    onChange={(e) =>
                      onChangeConfig({
                        ...config,
                        output: {
                          ...config.output,
                          gap_filler: {
                            ...config.output.gap_filler,
                            enabled: e.target.checked,
                          },
                        },
                      })
                    }
                    className="rounded accent-blue-600 w-4 h-4 cursor-pointer"
                  />
                </label>
                {config.output.gap_filler.enabled && (
                  <div>
                    <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                      <label htmlFor="gap-width">stroke_width</label>
                      <span className="font-mono tabular-nums text-slate-900">
                        {config.output.gap_filler.stroke_width.toFixed(1)} px
                      </span>
                    </div>
                    <input
                      id="gap-width"
                      type="range"
                      min={0.5}
                      max={4}
                      step={0.5}
                      value={config.output.gap_filler.stroke_width}
                      onChange={(e) =>
                        onChangeConfig({
                          ...config,
                          output: {
                            ...config.output,
                            gap_filler: {
                              ...config.output.gap_filler,
                              stroke_width: Number(e.target.value),
                            },
                          },
                        })
                      }
                      className="w-full accent-blue-600 cursor-pointer"
                    />
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="dxf-compat"
                  className="block font-mono text-[11px] text-slate-700 mb-1"
                >
                  output.dxf.compatibility_level
                </label>
                <select
                  id="dxf-compat"
                  value={config.output.dxf.compatibility_level}
                  onChange={(e) =>
                    onChangeConfig({
                      ...config,
                      output: {
                        ...config.output,
                        dxf: {
                          compatibility_level: e.target
                            .value as DxfCompatibilityLevel,
                        },
                      },
                    })
                  }
                  className="w-full px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg bg-white text-slate-900"
                >
                  <option value="R12">R12 (AC1009 · Garis Poligon)</option>
                  <option value="R2000">R2000 (AC1015 · Garis &amp; Busur)</option>
                  <option value="R2018">R2018 (AC1032 · CAD Modern)</option>
                </select>
              </div>
            </div>
          </>
        )}

        {activeTab === 'ai' && (
          <div className="flex flex-col gap-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 mb-1">
                Analisis Struktur Deep Learning AI
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Gunakan visi multimodal AI untuk memahami jenis subjek, sumbu
                simetri, kandidat primitif geometris, serta menyarankan
                konfigurasi vektorisasi optimal.
              </p>
            </div>

            <button
              type="button"
              disabled={aiLoading || !result}
              onClick={onRunAIAnalysis}
              className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
            >
              {aiLoading
                ? 'Menganalisis Struktur Gambar...'
                : 'Analisis Struktur dengan AI'}
            </button>

            {aiLoading && (
              <div className="space-y-2.5 animate-pulse">
                <div className="h-4 bg-slate-200 rounded w-3/4" />
                <div className="h-16 bg-slate-100 rounded" />
                <div className="h-24 bg-slate-100 rounded" />
              </div>
            )}

            {aiError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800 leading-relaxed space-y-1.5"
              >
                <div>{aiError}</div>
                <div className="text-[11px] text-rose-700 border-t border-rose-200/80 pt-1.5">
                  Catatan: Engine vektorisasi planar &amp; pemulihan gambar pecah di tab{' '}
                  <span className="font-semibold">Parameter</span> tetap bekerja penuh
                  secara lokal di browser tanpa memerlukan koneksi AI Vision.
                </div>
              </div>
            )}

            {aiAnalysis && !aiLoading && (
              <div className="space-y-3.5 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900">
                      {aiAnalysis.subjectType}
                    </div>
                    <span className="font-mono text-[11px] font-semibold tabular-nums text-blue-700">
                      Skor {aiAnalysis.qualityScore}/100
                    </span>
                  </div>
                  <p className="text-slate-700 leading-relaxed">
                    {aiAnalysis.summary}
                  </p>
                  {aiAnalysis.isDegradedOrPixelated && (
                    <div className="text-[11px] text-amber-800 font-medium pt-1 border-t border-slate-200">
                      Terdeteksi resolusi rendah / artefak kompresi — disarankan mengaktifkan mode pemulihan.
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="font-semibold text-slate-900">
                    Simetri &amp; Karakteristik Tepi
                  </div>
                  <p className="text-slate-600 leading-relaxed">
                    {aiAnalysis.symmetryAssessment} ·{' '}
                    {aiAnalysis.edgeCharacteristics}
                  </p>
                </div>

                {aiAnalysis.detectedPrimitives.length > 0 && (
                  <div>
                    <div className="font-semibold text-slate-900 mb-1">
                      Primitif Geometris Teridentifikasi
                    </div>
                    <div className="text-slate-600">
                      {aiAnalysis.detectedPrimitives.join(' · ')}
                    </div>
                  </div>
                )}

                {aiAnalysis.backgroundRecommendation.shouldRemove &&
                  aiAnalysis.backgroundRecommendation.targetHex && (
                    <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 space-y-2">
                      <div className="font-semibold text-amber-950">
                        Saran Penghapusan Latar (
                        <span className="font-mono">
                          {aiAnalysis.backgroundRecommendation.targetHex}
                        </span>
                        )
                      </div>
                      <p className="text-amber-900 leading-relaxed">
                        {aiAnalysis.backgroundRecommendation.reason}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          onRemoveRecommendedBg(
                            aiAnalysis.backgroundRecommendation.targetHex!
                          )
                        }
                        className="px-3 py-1.5 bg-amber-900 text-white text-xs font-medium rounded-md hover:bg-amber-800 cursor-pointer"
                      >
                        Petakan ke #00000000 Transparan
                      </button>
                    </div>
                  )}

                <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 space-y-2">
                  <div className="font-semibold text-blue-950">
                    Rekomendasi Parameter AI
                  </div>
                  <div className="font-mono text-[11px] text-blue-900 space-y-0.5">
                    <div>
                      max_colors: {aiAnalysis.recommendedConfig.max_colors} ·
                      min_area_px: {aiAnalysis.recommendedConfig.min_area_px}
                    </div>
                    <div>
                      pemulihan: {aiAnalysis.recommendedConfig.restoration_mode} ·
                      toleransi: {aiAnalysis.recommendedConfig.palette_tolerance} ·
                      kurva_tol: {aiAnalysis.recommendedConfig.curve_error_tolerance.toFixed(2)}
                    </div>
                    <div>
                      stacking: {aiAnalysis.recommendedConfig.shape_stacking} ·
                      kurva: {aiAnalysis.recommendedConfig.curve_preset}
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => onApplyAIRecommendation(aiAnalysis, false)}
                      className="w-full py-2 px-3 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded-md transition-colors cursor-pointer"
                    >
                      Terapkan Rekomendasi AI
                    </button>
                    {aiAnalysis.backgroundRecommendation.shouldRemove &&
                      aiAnalysis.backgroundRecommendation.targetHex && (
                        <button
                          type="button"
                          onClick={() => onApplyAIRecommendation(aiAnalysis, true)}
                          className="w-full py-1.5 px-3 bg-white hover:bg-blue-100 text-blue-900 border border-blue-300 text-xs font-medium rounded-md transition-colors cursor-pointer"
                        >
                          Terapkan Semua + Hapus Latar
                        </button>
                      )}
                  </div>
                </div>

                <div>
                  <div className="font-semibold text-slate-900 mb-1">
                    Deskripsi Pemodelan Pipeline
                  </div>
                  <p className="text-slate-600 leading-relaxed">
                    {aiAnalysis.pipelineExplanation}
                  </p>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTab === 'export' && (
          <div className="flex flex-col gap-4">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!result}
                onClick={() =>
                  result &&
                  handleDownload(
                    result.svg,
                    'vektoris-output.svg',
                    'image/svg+xml'
                  )
                }
                className="inline-flex items-center justify-center gap-1.5 py-2 px-3 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Unduh SVG</span>
              </button>

              <button
                type="button"
                disabled={!result}
                onClick={() =>
                  result &&
                  handleDownload(
                    result.dxf,
                    `vektoris-${config.output.dxf.compatibility_level}.dxf`,
                    'application/dxf'
                  )
                }
                className="inline-flex items-center justify-center gap-1.5 py-2 px-3 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Unduh DXF</span>
              </button>
            </div>

            <button
              type="button"
              disabled={!result}
              onClick={handleCopySvg}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 border border-slate-300 hover:bg-slate-50 text-slate-800 text-xs font-medium rounded-lg transition-colors cursor-pointer"
            >
              {copiedSvg ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Kode SVG Disalin</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Salin Kode SVG</span>
                </>
              )}
            </button>

            <div>
              <div className="text-xs font-semibold text-slate-900 mb-1.5">
                Konfigurasi Aktif (JSON)
              </div>
              <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto max-h-48">
                {JSON.stringify(
                  {
                    processing: {
                      max_colors: config.processing.max_colors,
                      palette_rules: config.processing.palette.length,
                      shapes: config.processing.shapes,
                    },
                    output: config.output,
                  },
                  null,
                  2
                )}
              </pre>
            </div>

            {result && (
              <div>
                <div className="text-xs font-semibold text-slate-900 mb-1.5">
                  Pratinjau XML SVG
                </div>
                <pre
                  data-testid="svg-source-preview"
                  className="p-3 rounded-lg bg-slate-900 text-slate-200 font-mono text-[10px] overflow-x-auto max-h-56"
                >
                  {result.svg}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
