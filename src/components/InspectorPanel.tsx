import React, { useMemo, useState } from 'react';
import {
  BookmarkPlus,
  BrainCircuit,
  Check,
  Code2,
  Copy,
  Download,
  Layers,
  RotateCcw,
  Sliders,
  SplinePointer,
} from 'lucide-react';
import {
  buildVectorResultFromDocument,
  VectorDocument,
} from '../editor/VectorDocument';
import {
  exportSvgToPngBlob,
  generateEpsVector,
  generatePdfVector,
  injectSvgBackground,
  optimizeSvg,
  PngExportScale,
} from '../engine/exporters';
import {
  applyDetailLevelPreset,
  applyQualityPreset,
  getAllowedCurvesForPreset,
  QUALITY_PRESET_LIST,
} from '../engine/presets';
import { CornerMarker } from '../engine/cornerModel';
import {
  AIAnalysisResult,
  ColorMode,
  CornerEditSettings,
  CurvePreset,
  CurvePrimitiveType,
  DEFAULT_CONFIG,
  DetailLevel,
  DxfCompatibilityLevel,
  PathOptimizationLevel,
  RasterRestorationMode,
  VectorizerConfig,
  VectorizeResult,
} from '../engine/types';
import { ImageOff, Palette, Shapes } from 'lucide-react';
import { ToolMenu } from './ToolMenu';
import {
  applyRestorationMode,
  applyStrongRestorationPreset,
} from '../engine/restorationSettings';
import {
  MlInferenceGuidance,
  MlServiceStatus,
} from '../services/mlInferenceClient';
import { CornerPanel } from './CornerPanel';
import { EditorToolMode } from './EditorCanvas';
import { LayerPanel } from './LayerPanel';

export type InspectorTab =
  | 'parameters'
  | 'sudut'
  | 'latar'
  | 'palet'
  | 'geometri'
  | 'layers'
  | 'ai'
  | 'export';

interface InspectorPanelProps {
  config: VectorizerConfig;
  onChangeConfig: (next: VectorizerConfig) => void;
  result: VectorizeResult | null;
  doc: VectorDocument | null;
  selectedLayerId: string | null;
  toolMode: EditorToolMode;
  onSelectLayer: (layerId: string | null) => void;
  onChangeToolMode: (mode: EditorToolMode) => void;
  onToggleLayerVisibility: (layerId: string) => void;
  onToggleLayerLock: (layerId: string) => void;
  onMoveLayerOrder: (layerId: string, dir: 'up' | 'down') => void;
  onUpdateLayerColor: (layerId: string, hex: string) => void;
  onDeleteLayer: (layerId: string) => void;
  onApplyDocTransform: (
    updater: (doc: VectorDocument) => VectorDocument,
    nextSelectedId?: string | null
  ) => void;
  aiAnalysis: AIAnalysisResult | null;
  aiLoading: boolean;
  aiError: string | null;
  onRunAIAnalysis: () => void;
  onApplyAIRecommendation: (rec: AIAnalysisResult, alsoRemoveBg?: boolean) => void;
  onRemoveRecommendedBg: (hex: string) => void;
  mlStatus: MlServiceStatus | null;
  mlGuidance: MlInferenceGuidance | null;
  mlLoading: boolean;
  onRunMlInference: () => void;
  onApplyMlRestoration: (mode: RasterRestorationMode) => void;
  toolPanel: React.ReactNode;
  paletteCount?: number;
  geometryCount?: number;
  onSaveToHistory: () => void;
  savingHistory: boolean;
  historySavedFeedback: string | null;
  activeTab?: InspectorTab;
  onChangeActiveTab?: (tab: InspectorTab) => void;
  cornerMarkers?: CornerMarker[];
  onChangeCornerEdit?: (next: CornerEditSettings) => void;
  onBeginCornerDrag?: () => void;
  onPreviewCornerEdit?: (next: CornerEditSettings) => void;
  onEndCornerDrag?: () => void;
  onResetCornerEdit?: () => void;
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
  doc,
  selectedLayerId,
  toolMode,
  onSelectLayer,
  onChangeToolMode,
  onToggleLayerVisibility,
  onToggleLayerLock,
  onMoveLayerOrder,
  onUpdateLayerColor,
  onDeleteLayer,
  onApplyDocTransform,
  aiAnalysis,
  aiLoading,
  aiError,
  onRunAIAnalysis,
  onApplyAIRecommendation,
  onRemoveRecommendedBg,
  mlStatus,
  mlGuidance,
  mlLoading,
  onRunMlInference,
  onApplyMlRestoration,
  toolPanel,
  paletteCount,
  geometryCount,
  onSaveToHistory,
  savingHistory,
  historySavedFeedback,
  activeTab: controlledActiveTab,
  onChangeActiveTab,
  cornerMarkers = [],
  onChangeCornerEdit,
  onBeginCornerDrag,
  onPreviewCornerEdit,
  onEndCornerDrag,
  onResetCornerEdit,
}) => {
  const [internalActiveTab, setInternalActiveTab] =
    useState<InspectorTab>('parameters');
  const activeTab = controlledActiveTab ?? internalActiveTab;
  const setActiveTab = (tab: InspectorTab) => {
    setInternalActiveTab(tab);
    onChangeActiveTab?.(tab);
  };
  const [copiedSvg, setCopiedSvg] = useState(false);

  // Professional export options ('follow' follows live canvasBackground from VectorDocument)
  const [exportBgOverride, setExportBgOverride] = useState<'follow' | string | null>('follow');
  const [customBgHex, setCustomBgHex] = useState('#FFFFFF');
  const [exportSelectedOnly, setExportSelectedOnly] = useState(false);
  const [optimizeSvgEnabled, setOptimizeSvgEnabled] = useState(true);
  const [svgPrecision, setSvgPrecision] = useState<1 | 2 | 3>(2);
  const [pngScale, setPngScale] = useState<PngExportScale>(2);
  const [pngExporting, setPngExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const selectedLayer = useMemo(
    () =>
      doc && selectedLayerId
        ? doc.layers.find((l) => l.id === selectedLayerId) ?? null
        : null,
    [doc, selectedLayerId]
  );

  const effectiveSelectedOnly = exportSelectedOnly && Boolean(selectedLayer);
  const effectiveExportBg =
    exportBgOverride === 'follow'
      ? doc?.canvasBackground ?? null
      : exportBgOverride;

  const exportArtifacts = useMemo(() => {
    if (!result || activeTab !== 'export') return null;

    const activeResult = doc
      ? buildVectorResultFromDocument(
          doc,
          result,
          config,
          effectiveSelectedOnly && selectedLayer ? [selectedLayer.id] : undefined
        )
      : result;

    const svgForExport = optimizeSvgEnabled
      ? optimizeSvg(activeResult.svg, {
          stripEditorMetadata: true,
          precision: svgPrecision,
          minifyWhitespace: true,
          backgroundColor: effectiveExportBg,
        })
      : {
          svg: effectiveExportBg
            ? injectSvgBackground(activeResult.svg, effectiveExportBg)
            : activeResult.svg,
          originalBytes: activeResult.stats.svgByteSize,
          optimizedBytes: new Blob([
            effectiveExportBg
              ? injectSvgBackground(activeResult.svg, effectiveExportBg)
              : activeResult.svg,
          ]).size,
          savingsPercent: 0,
        };

    const pdfBytes = generatePdfVector(activeResult, config, {
      backgroundColor: effectiveExportBg,
    });
    const epsText = generateEpsVector(activeResult, config, {
      backgroundColor: effectiveExportBg,
    });
    const epsBytes = new Blob([epsText]).size;
    const dxfBytes = new Blob([activeResult.dxf]).size;

    return {
      activeResult,
      svgResult: svgForExport,
      pdfBytes,
      epsText,
      epsBytes,
      dxfBytes,
    };
  }, [
    activeTab,
    config,
    doc,
    effectiveExportBg,
    effectiveSelectedOnly,
    optimizeSvgEnabled,
    result,
    selectedLayer,
    svgPrecision,
  ]);

  const applyCurvePreset = (preset: CurvePreset) => {
    onChangeConfig({
      ...config,
      output: {
        ...config.output,
        allowed_curves: getAllowedCurvesForPreset(preset),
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

  const handleDownload = (
    content: string | Uint8Array | Blob,
    filename: string,
    mime: string
  ) => {
    const blob =
      content instanceof Blob
        ? content
        : content instanceof Uint8Array
          ? new Blob([content.slice().buffer], { type: mime })
          : new Blob([content], { type: mime });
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
    const svgText = exportArtifacts?.svgResult.svg ?? result?.svg;
    if (!svgText) return;
    try {
      await navigator.clipboard.writeText(svgText);
      setCopiedSvg(true);
      setTimeout(() => setCopiedSvg(false), 1800);
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  const handleExportPng = async () => {
    if (!result) return;
    const activeResult =
      exportArtifacts?.activeResult ??
      (doc
        ? buildVectorResultFromDocument(
            doc,
            result,
            config,
            effectiveSelectedOnly && selectedLayer ? [selectedLayer.id] : undefined
          )
        : result);
    setExportError(null);
    setPngExporting(true);
    try {
      const { blob } = await exportSvgToPngBlob(
        activeResult.svg,
        activeResult.stats.width,
        activeResult.stats.height,
        {
          scale: pngScale,
          backgroundColor: effectiveExportBg,
        }
      );
      handleDownload(
        blob,
        effectiveSelectedOnly
          ? `vektoris-objek-${pngScale}x.png`
          : `vektoris-${pngScale}x.png`,
        'image/png'
      );
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Gagal mengekspor PNG.'
      );
    } finally {
      setPngExporting(false);
    }
  };

  const formatKb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

  const activeCurveCounts = result?.stats.curveCounts;

  return (
    <aside className="bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden">
      {/* Tab Selector */}
      <div
        role="tablist"
        aria-label="Panel inspeksi, sudut, layer, dan ekspor"
        className="grid grid-cols-5 border-b border-slate-200 bg-slate-50/70 p-1 gap-0.5"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'parameters'}
          onClick={() => setActiveTab('parameters')}
          className={`flex items-center justify-center gap-0.5 py-2 px-1 text-[10px] font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'parameters'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Sliders className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>Alat</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'sudut'}
          onClick={() => setActiveTab('sudut')}
          className={`flex items-center justify-center gap-0.5 py-2 px-1 text-[10px] font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'sudut'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <SplinePointer className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>Sudut</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'layers'}
          onClick={() => setActiveTab('layers')}
          className={`flex items-center justify-center gap-0.5 py-2 px-1 text-[10px] font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'layers'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Layers className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>Layer</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'ai'}
          onClick={() => setActiveTab('ai')}
          className={`flex items-center justify-center gap-0.5 py-2 px-1 text-[10px] font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'ai'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <BrainCircuit className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>AI</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'export'}
          onClick={() => setActiveTab('export')}
          className={`flex items-center justify-center gap-0.5 py-2 px-1 text-[10px] font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
            activeTab === 'export'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Code2 className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>Ekspor</span>
        </button>
      </div>

      <div className="p-4 flex flex-col gap-5">
        {(activeTab === 'latar' || activeTab === 'palet' || activeTab === 'geometri') && toolPanel}
        {activeTab === 'parameters' && (
          <ToolMenu
            onOpen={(id) => setActiveTab(id as InspectorTab)}
            items={[
              { id: 'latar', title: 'Latar Belakang', description: 'Hapus latar dan pilih yang dipertahankan.', icon: ImageOff },
              { id: 'palet', title: 'Palet', description: 'Pilih, gabung, dan ubah warna.', icon: Palette, count: paletteCount },
              { id: 'geometri', title: 'Geometri', description: 'Simetri, bentuk berulang, dan disederhanakan.', icon: Shapes, count: geometryCount },
              { id: 'sudut', title: 'Sudut', description: 'Tajamkan atau tumpulkan sudut.', icon: SplinePointer, count: cornerMarkers?.length || undefined },
              { id: 'layers', title: 'Area', description: 'Warnai ulang, gabung, atau hapus area.', icon: Layers, count: doc?.layers.length },
            ]}
          />
        )}
        {activeTab === 'sudut' && onChangeCornerEdit && onResetCornerEdit && (
          <CornerPanel
            settings={config.corner_edit}
            markers={cornerMarkers}
            isCenterlineMode={config.output.draw_style === 'centerline'}
            onBackToAllTools={() => setActiveTab('parameters')}
            onChangeCornerEdit={onChangeCornerEdit}
            onBeginDragEdit={onBeginCornerDrag ?? (() => {})}
            onPreviewCornerEdit={onPreviewCornerEdit ?? onChangeCornerEdit}
            onEndDragEdit={onEndCornerDrag ?? (() => {})}
            onResetAll={onResetCornerEdit}
          />
        )}
        {activeTab === 'layers' && (
          <LayerPanel
            doc={doc}
            selectedLayerId={selectedLayerId}
            toolMode={toolMode}
            onSelectLayer={onSelectLayer}
            onChangeToolMode={onChangeToolMode}
            onToggleVisibility={onToggleLayerVisibility}
            onToggleLock={onToggleLayerLock}
            onMoveOrder={onMoveLayerOrder}
            onUpdateColor={onUpdateLayerColor}
            onDeleteLayer={onDeleteLayer}
            onExportSelectedSvg={(layerId) => {
              onSelectLayer(layerId);
              setExportSelectedOnly(true);
              setActiveTab('export');
            }}
            onApplyDocTransform={onApplyDocTransform}
          />
        )}
        {activeTab === 'parameters' && (
          <>
            {/* Klasifikasi Tipe Gambar & Preset Kualitas */}
            {result?.imageClassification && (
              <div
                className={`p-2.5 rounded-lg border text-[11px] space-y-1.5 ${
                  result.imageClassification.isPhotoStylizedWarning
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900">
                    Tipe: {result.imageClassification.label}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeConfig(
                        applyQualityPreset(
                          config,
                          result.imageClassification!.recommendedPreset
                        )
                      )
                    }
                    className="text-[10px] font-semibold text-blue-700 hover:text-blue-900 cursor-pointer shrink-0"
                  >
                    Pakai Preset
                  </button>
                </div>
                <p className="leading-snug text-[11px]">
                  {result.imageClassification.advisory}
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-slate-900">
                Preset Kualitas Rekonstruksi
              </div>
              <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-lg">
                {QUALITY_PRESET_LIST.map((preset) => {
                  const active = config.processing.quality_preset === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      title={preset.description}
                      onClick={() =>
                        onChangeConfig(applyQualityPreset(config, preset.id))
                      }
                      className={`py-1 px-1.5 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                        active
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {preset.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>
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
                {/* Mode Warna Profesional */}
                <div>
                  <div className="text-xs font-medium text-slate-800 mb-1.5">
                    Mode Warna Vektor
                  </div>
                  <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        ['full_color', 'Penuh'],
                        ['limited_color', 'Terbatas'],
                        ['grayscale', 'Abu-abu'],
                        ['monochrome', 'Hitam-Putih'],
                        ['pure_outline', 'Outline'],
                      ] as Array<[ColorMode, string]>
                    ).map(([mode, label]) => {
                      const activeMode = config.processing.color_mode ?? 'full_color';
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() =>
                            onChangeConfig({
                              ...config,
                              processing: {
                                ...config.processing,
                                color_mode: mode,
                                detail_level: config.processing.detail_level ?? 'high',
                              },
                            })
                          }
                          className={`py-1 px-1.5 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                            activeMode === mode
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {(config.processing.color_mode ?? 'full_color') === 'monochrome' && (
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-slate-800">
                        Ambang Hitam-Putih
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeConfig({
                            ...config,
                            processing: {
                              ...config.processing,
                              monochrome_threshold:
                                (config.processing.monochrome_threshold ?? -1) < 0
                                  ? 128
                                  : -1,
                            },
                          })
                        }
                        className="text-[11px] font-medium text-blue-700 hover:text-blue-900 cursor-pointer"
                      >
                        {(config.processing.monochrome_threshold ?? -1) < 0
                          ? 'Otomatis (Otsu)'
                          : 'Beralih ke Otsu'}
                      </button>
                    </div>
                    {(config.processing.monochrome_threshold ?? -1) >= 0 && (
                      <div>
                        <div className="flex items-center justify-between text-[11px] text-slate-600 mb-1">
                          <label htmlFor="mono-threshold-input">Threshold</label>
                          <span className="font-mono tabular-nums text-slate-900">
                            {config.processing.monochrome_threshold}
                          </span>
                        </div>
                        <input
                          id="mono-threshold-input"
                          type="range"
                          min={16}
                          max={240}
                          step={2}
                          value={config.processing.monochrome_threshold ?? 128}
                          onChange={(e) =>
                            onChangeConfig({
                              ...config,
                              processing: {
                                ...config.processing,
                                monochrome_threshold: Number(e.target.value),
                              },
                            })
                          }
                          className="w-full accent-blue-600 cursor-pointer"
                        />
                      </div>
                    )}
                  </div>
                )}

                {(config.processing.color_mode ?? 'full_color') === 'pure_outline' && (
                  <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                    <div className="flex items-center justify-between text-[11px] text-slate-700 mb-1">
                      <label htmlFor="outline-width-input">
                        Ketebalan Garis Outline
                      </label>
                      <span className="font-mono tabular-nums font-medium text-slate-900">
                        {(config.output.outline_stroke_width ?? 1.5).toFixed(1)} px
                      </span>
                    </div>
                    <input
                      id="outline-width-input"
                      type="range"
                      min={0.5}
                      max={6}
                      step={0.25}
                      value={config.output.outline_stroke_width ?? 1.5}
                      onChange={(e) =>
                        onChangeConfig({
                          ...config,
                          output: {
                            ...config.output,
                            outline_stroke_width: Number(e.target.value),
                          },
                        })
                      }
                      className="w-full accent-blue-600 cursor-pointer"
                    />
                  </div>
                )}

                {/* Tingkat Detail Terpadu */}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-medium text-slate-800">
                      Tingkat Detail (Detail Level)
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {config.processing.detail_level ?? 'custom'}
                    </span>
                  </div>
                  <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        ['low', 'Rendah'],
                        ['medium', 'Sedang'],
                        ['high', 'Tinggi'],
                      ] as Array<[Exclude<DetailLevel, 'custom'>, string]>
                    ).map(([lvl, label]) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() =>
                          onChangeConfig(applyDetailLevelPreset(config, lvl))
                        }
                        className={`py-1 px-2 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                          config.processing.detail_level === lvl
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Hapus Latar Otomatis */}
                <div className="space-y-1">
                  <label className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer">
                    <span>Hapus Latar Otomatis (Border Flood)</span>
                    <input
                      type="checkbox"
                      checked={Boolean(config.processing.auto_remove_background)}
                      onChange={(e) =>
                        onChangeConfig({
                          ...config,
                          processing: {
                            ...config.processing,
                            auto_remove_background: e.target.checked,
                          },
                        })
                      }
                      className="rounded accent-blue-600 w-4 h-4 cursor-pointer"
                    />
                  </label>
                  {config.processing.auto_remove_background &&
                    result?.detectedBackgroundHex && (
                      <div className="text-[11px] text-slate-500 font-mono">
                        Latar terdeteksi dihapus: {result.detectedBackgroundHex}
                      </div>
                    )}
                </div>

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
                          detail_level: 'custom',
                          shapes: {
                            min_area_px: Number(e.target.value),
                          },
                        },
                      })
                    }
                    className="w-full accent-blue-600 cursor-pointer"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <label
                      htmlFor="corner-threshold-input"
                      className="text-[11px] text-slate-700"
                    >
                      Ambang Sudut Tajam (corner_threshold)
                    </label>
                    <span className="font-mono text-xs tabular-nums font-medium text-slate-900">
                      {config.corner_threshold_deg}°
                    </span>
                  </div>
                  <input
                    id="corner-threshold-input"
                    type="range"
                    min={15}
                    max={120}
                    step={1}
                    value={config.corner_threshold_deg}
                    onChange={(e) =>
                      onChangeConfig({
                        ...config,
                        corner_threshold_deg: Number(e.target.value),
                        processing: {
                          ...config.processing,
                          detail_level: 'custom',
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

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-slate-800">
                    Ruang Warna Kuantisasi
                  </div>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        ['redmean', 'Redmean RGB'],
                        ['oklab', 'Oklab Perseptual'],
                      ] as const
                    ).map(([space, label]) => {
                      const activeSpace = config.processing.color_space ?? 'redmean';
                      return (
                        <button
                          key={space}
                          type="button"
                          onClick={() =>
                            onChangeConfig({
                              ...config,
                              processing: {
                                ...config.processing,
                                color_space: space,
                              },
                            })
                          }
                          className={`py-1 px-2 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                            activeSpace === space
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className="flex items-center justify-between gap-2 text-xs text-slate-700 cursor-pointer">
                  <span>Koreksi Simetri Primitif (Snap)</span>
                  <input
                    type="checkbox"
                    checked={Boolean(config.processing.symmetry_snap)}
                    onChange={(e) =>
                      onChangeConfig({
                        ...config,
                        processing: {
                          ...config.processing,
                          symmetry_snap: e.target.checked,
                        },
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
                        onChangeConfig(applyStrongRestorationPreset(config))
                      }
                      className="text-[11px] font-medium text-blue-700 hover:text-blue-900 cursor-pointer"
                    >
                      Preset Gambar Pecah
                    </button>
                  </div>
                  <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        ['off', 'Normal'],
                        ['light', 'Ringan'],
                        ['strong', 'Kuat'],
                        ['flat', 'Logo/Teks'],
                      ] as Array<[RasterRestorationMode, string]>
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() =>
                          onChangeConfig(applyRestorationMode(config, mode))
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
                          processing: {
                            ...config.processing,
                            detail_level: 'custom',
                          },
                        })
                      }
                      className="w-full accent-blue-600 cursor-pointer"
                    />
                  </div>

                  <div>
                    <div className="text-[11px] text-slate-700 mb-1">
                      Optimasi Path (path_optimization)
                    </div>
                    <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-lg">
                      {(
                        [
                          ['minimal', 'Minimal'],
                          ['balanced', 'Seimbang'],
                          ['aggressive', 'Agresif'],
                        ] as Array<[PathOptimizationLevel, string]>
                      ).map(([opt, label]) => (
                        <button
                          key={opt}
                          type="button"
                          onClick={() =>
                            onChangeConfig({
                              ...config,
                              output: {
                                ...config.output,
                                path_optimization: opt,
                              },
                            })
                          }
                          className={`py-1 px-2 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                            (config.output.path_optimization ?? 'balanced') === opt
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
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
                <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeConfig({
                        ...config,
                        output: { ...config.output, draw_style: 'fill_shapes' },
                      })
                    }
                    className={`py-1.5 px-1.5 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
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
                    className={`py-1.5 px-1.5 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                      config.output.draw_style === 'stroke_edges'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    stroke_edges
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeConfig({
                        ...config,
                        output: {
                          ...config.output,
                          draw_style: 'centerline',
                        },
                      })
                    }
                    className={`py-1.5 px-1.5 text-[11px] font-medium rounded-md transition-colors cursor-pointer ${
                      config.output.draw_style === 'centerline'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    centerline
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
                Analisis Struktur AI Vision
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

            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-slate-900">
                  Model PyTorch (ZeroGPU)
                </div>
                <span
                  className={`font-mono text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                    mlStatus?.available && mlStatus?.checkpointLoaded
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border border-slate-200'
                  }`}
                >
                  {mlStatus?.available && mlStatus?.checkpointLoaded
                    ? `v${mlStatus.version ?? '0.1.0'} · ${mlStatus.device ?? 'cpu'}`
                    : mlStatus?.configured
                    ? 'Offline / tidur'
                    : 'Lokal TS'}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                {mlStatus?.message ??
                  'Memeriksa status layanan ML_INFERENCE_URL...'}
              </p>
              <button
                type="button"
                disabled={mlLoading || !result || !mlStatus?.configured}
                onClick={onRunMlInference}
                className="w-full py-2 px-3 bg-white hover:bg-slate-100 disabled:bg-slate-100 disabled:text-slate-400 text-slate-800 border border-slate-300 text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                {mlLoading
                  ? 'Meminta Analisis PyTorch...'
                  : 'Analisis dengan Model PyTorch'}
              </button>
              {mlGuidance && !mlLoading && (
                <div className="pt-2 border-t border-slate-200 space-y-1.5 text-[11px]">
                  {mlGuidance.active ? (
                    <>
                      <div className="text-slate-700">
                        Objek{' '}
                        <span className="font-mono font-semibold">
                          {((mlGuidance.foregroundRatio ?? 0) * 100).toFixed(1)}%
                        </span>{' '}
                        · Tepi{' '}
                        <span className="font-mono font-semibold">
                          {((mlGuidance.edgeDensity ?? 0) * 100).toFixed(1)}%
                        </span>{' '}
                        · Sudut{' '}
                        <span className="font-mono font-semibold">
                          {mlGuidance.cornerCountEstimate ?? 0}
                        </span>
                      </div>
                      <div className="text-slate-700">
                        Bentuk: <span className="font-semibold">{mlGuidance.primitiveHint ?? '-'}</span> · Saran restorasi:{' '}
                        <span className="font-mono font-semibold">
                          {mlGuidance.recommendedRestoration ?? 'off'}
                        </span>
                      </div>
                      {mlGuidance.recommendedRestoration && (
                        <button
                          type="button"
                          onClick={() =>
                            onApplyMlRestoration(
                              mlGuidance.recommendedRestoration!
                            )
                          }
                          className="w-full mt-1 py-1.5 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-md transition-colors cursor-pointer"
                        >
                          Terapkan Saran Restorasi ({mlGuidance.recommendedRestoration})
                        </button>
                      )}
                      <p className="text-[10px] text-slate-500 leading-relaxed pt-1">
                        Catatan: model v{mlGuidance.modelVersion ?? '0.1.0'} memberi saran restorasi &amp; segmentasi awal (bukan menggambar kurva SVG secara langsung).
                      </p>
                    </>
                  ) : (
                    <div className="text-rose-700">
                      {mlGuidance.reason ?? 'Inferensi PyTorch tidak tersedia.'}
                    </div>
                  )}
                </div>
              )}
            </div>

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
            {/* Cakupan Ekspor: Dokumen Penuh vs Objek Terpilih */}
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
              <label
                className={`flex items-center justify-between gap-2 text-xs font-medium ${
                  selectedLayer
                    ? 'text-slate-800 cursor-pointer'
                    : 'text-slate-400 cursor-not-allowed'
                }`}
              >
                <span>Ekspor Hanya Objek Terpilih</span>
                <input
                  type="checkbox"
                  disabled={!selectedLayer}
                  checked={effectiveSelectedOnly}
                  onChange={(e) => setExportSelectedOnly(e.target.checked)}
                  className="rounded accent-blue-600 w-4 h-4 cursor-pointer disabled:cursor-not-allowed"
                />
              </label>
              <div className="text-[11px] text-slate-500 truncate">
                {selectedLayer
                  ? `Objek terpilih: ${selectedLayer.name}`
                  : 'Klik objek di kanvas atau tab Layer untuk mengekspor objek terpisah.'}
              </div>
            </div>

            {/* Latar Belakang Ekspor */}
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-slate-900">
                  Latar Belakang Ekspor
                </div>
                {exportBgOverride !== 'follow' && (
                  <button
                    type="button"
                    onClick={() => setExportBgOverride('follow')}
                    className="text-[11px] font-medium text-blue-700 hover:text-blue-900 cursor-pointer"
                  >
                    Ikuti Kanvas
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setExportBgOverride(null)}
                  className={`py-1.5 px-2 text-[11px] font-medium rounded border transition-colors cursor-pointer ${
                    effectiveExportBg === null
                      ? 'bg-white border-blue-500 text-slate-900 shadow-xs'
                      : 'bg-slate-100 border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Transparan
                </button>
                <button
                  type="button"
                  onClick={() => setExportBgOverride('#FFFFFF')}
                  className={`py-1.5 px-2 text-[11px] font-medium rounded border transition-colors cursor-pointer ${
                    effectiveExportBg === '#FFFFFF'
                      ? 'bg-white border-blue-500 text-slate-900 shadow-xs'
                      : 'bg-slate-100 border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Putih
                </button>
                <button
                  type="button"
                  onClick={() => setExportBgOverride('#0F172A')}
                  className={`py-1.5 px-2 text-[11px] font-medium rounded border transition-colors cursor-pointer ${
                    effectiveExportBg === '#0F172A'
                      ? 'bg-white border-blue-500 text-slate-900 shadow-xs'
                      : 'bg-slate-100 border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Gelap
                </button>
                <label className="flex items-center justify-center gap-1.5 py-1.5 px-2 text-[11px] font-medium rounded border border-slate-200 bg-white text-slate-700 cursor-pointer">
                  <input
                    type="color"
                    aria-label="Pilih warna latar ekspor kustom"
                    value={customBgHex}
                    onChange={(e) => {
                      const val = e.target.value.toUpperCase();
                      setCustomBgHex(val);
                      setExportBgOverride(val);
                    }}
                    className="w-4 h-4 shrink-0 border-0 p-0 bg-transparent cursor-pointer"
                  />
                  <span>Kustom</span>
                </label>
              </div>
              <div className="text-[11px] text-slate-500 font-mono">
                Latar aktif: {effectiveExportBg ?? 'Transparan (#00000000)'}
              </div>
            </div>

            {/* Pengaturan Optimasi SVG */}
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
              <label className="flex items-center justify-between gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                <span>Optimasi SVG &amp; Hapus Metadata</span>
                <input
                  type="checkbox"
                  checked={optimizeSvgEnabled}
                  onChange={(e) => setOptimizeSvgEnabled(e.target.checked)}
                  className="rounded accent-blue-600 w-4 h-4 cursor-pointer"
                />
              </label>

              {optimizeSvgEnabled && (
                <>
                  <div className="flex items-center justify-between text-[11px] text-slate-600">
                    <span>Presisi Koordinat</span>
                    <div className="flex items-center gap-1">
                      {([1, 2, 3] as const).map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setSvgPrecision(p)}
                          className={`px-2 py-0.5 rounded font-mono text-[11px] cursor-pointer ${
                            svgPrecision === p
                              ? 'bg-blue-600 text-white'
                              : 'bg-white border border-slate-200 text-slate-700'
                          }`}
                        >
                          {p}d
                        </button>
                      ))}
                    </div>
                  </div>
                  {exportArtifacts && (
                    <div className="text-[11px] font-mono text-slate-600 pt-1 border-t border-slate-200 flex items-center justify-between">
                      <span>
                        {formatKb(exportArtifacts.svgResult.originalBytes)} →{' '}
                        {formatKb(exportArtifacts.svgResult.optimizedBytes)}
                      </span>
                      <span className="text-emerald-700 font-semibold">
                        {exportArtifacts.svgResult.savingsPercent >= 0
                          ? `-${exportArtifacts.svgResult.savingsPercent}%`
                          : `+${Math.abs(exportArtifacts.svgResult.savingsPercent)}%`}
                      </span>
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Multi-Format Vector Downloads */}
            <div className="space-y-2">
              <div className="text-xs font-semibold text-slate-900">
                {effectiveSelectedOnly
                  ? 'Ekspor Objek Terpilih'
                  : 'Ekspor Vektor Profesional'}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={!result || !exportArtifacts}
                  onClick={() =>
                    exportArtifacts &&
                    handleDownload(
                      exportArtifacts.svgResult.svg,
                      effectiveSelectedOnly
                        ? 'vektoris-objek.svg'
                        : optimizeSvgEnabled
                          ? 'vektoris-optimized.svg'
                          : 'vektoris-output.svg',
                      'image/svg+xml'
                    )
                  }
                  className="flex flex-col items-start gap-0.5 py-2 px-3 bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white rounded-lg transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    SVG
                  </span>
                  <span className="text-[10px] font-mono opacity-90">
                    {exportArtifacts
                      ? formatKb(exportArtifacts.svgResult.optimizedBytes)
                      : '—'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!result || !exportArtifacts}
                  onClick={() =>
                    exportArtifacts &&
                    handleDownload(
                      exportArtifacts.activeResult.dxf,
                      effectiveSelectedOnly
                        ? `vektoris-objek-${config.output.dxf.compatibility_level}.dxf`
                        : `vektoris-${config.output.dxf.compatibility_level}.dxf`,
                      'application/dxf'
                    )
                  }
                  className="flex flex-col items-start gap-0.5 py-2 px-3 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white rounded-lg transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    DXF ({config.output.dxf.compatibility_level})
                  </span>
                  <span className="text-[10px] font-mono opacity-90">
                    {exportArtifacts
                      ? formatKb(exportArtifacts.dxfBytes)
                      : '—'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!result || !exportArtifacts}
                  onClick={() =>
                    exportArtifacts &&
                    handleDownload(
                      exportArtifacts.pdfBytes,
                      effectiveSelectedOnly
                        ? 'vektoris-objek.pdf'
                        : 'vektoris-vector.pdf',
                      'application/pdf'
                    )
                  }
                  className="flex flex-col items-start gap-0.5 py-2 px-3 bg-slate-800 hover:bg-slate-700 disabled:bg-slate-300 text-white rounded-lg transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    PDF Vektor
                  </span>
                  <span className="text-[10px] font-mono opacity-90">
                    {exportArtifacts
                      ? formatKb(exportArtifacts.pdfBytes.byteLength)
                      : '—'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!result || !exportArtifacts}
                  onClick={() =>
                    exportArtifacts &&
                    handleDownload(
                      exportArtifacts.epsText,
                      effectiveSelectedOnly
                        ? 'vektoris-objek.eps'
                        : 'vektoris-vector.eps',
                      'application/postscript'
                    )
                  }
                  className="flex flex-col items-start gap-0.5 py-2 px-3 bg-slate-800 hover:bg-slate-700 disabled:bg-slate-300 text-white rounded-lg transition-colors cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    EPS PostScript
                  </span>
                  <span className="text-[10px] font-mono opacity-90">
                    {exportArtifacts
                      ? formatKb(exportArtifacts.epsBytes)
                      : '—'}
                  </span>
                </button>
              </div>
            </div>

            {/* High-DPI PNG Export */}
            <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-900">
                  PNG High-DPI
                </span>
                {result && (
                  <span className="font-mono text-[11px] text-slate-600">
                    {result.stats.width * pngScale}×
                    {result.stats.height * pngScale} px
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1">
                {([1, 2, 4] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setPngScale(s)}
                    className={`py-1 text-[11px] font-mono font-medium rounded border cursor-pointer ${
                      pngScale === s
                        ? 'bg-white border-blue-500 text-slate-900 shadow-xs'
                        : 'bg-slate-100 border-transparent text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {s}× DPI
                  </button>
                ))}
              </div>
              <button
                type="button"
                disabled={!result || pngExporting}
                onClick={handleExportPng}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-300 text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {pngExporting
                    ? 'Merender PNG...'
                    : `Unduh PNG (${pngScale}×)`}
                </span>
              </button>
              {exportError && (
                <div
                  role="alert"
                  className="text-[11px] text-rose-700 font-medium"
                >
                  {exportError}
                </div>
              )}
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

            <button
              type="button"
              disabled={!result || savingHistory}
              onClick={onSaveToHistory}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-900 text-xs font-medium rounded-lg transition-colors cursor-pointer"
            >
              <BookmarkPlus className="w-3.5 h-3.5 text-blue-600" />
              <span>
                {savingHistory
                  ? 'Menyimpan ke Riwayat...'
                  : 'Simpan ke Riwayat Cloud'}
              </span>
            </button>

            {historySavedFeedback && (
              <div className="text-[11px] text-emerald-700 font-medium text-center">
                {historySavedFeedback}
              </div>
            )}

            <div>
              <div className="text-xs font-semibold text-slate-900 mb-1.5">
                Konfigurasi Aktif (JSON)
              </div>
              <pre className="p-3 rounded-lg bg-slate-900 text-slate-100 font-mono text-[11px] overflow-x-auto max-h-48">
                {JSON.stringify(
                  {
                    processing: {
                      max_colors: config.processing.max_colors,
                      color_mode: config.processing.color_mode ?? 'full_color',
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

            {exportArtifacts && (
              <div>
                <div className="text-xs font-semibold text-slate-900 mb-1.5">
                  Pratinjau XML SVG
                </div>
                <pre
                  data-testid="svg-source-preview"
                  className="p-3 rounded-lg bg-slate-900 text-slate-200 font-mono text-[10px] overflow-x-auto max-h-56"
                >
                  {exportArtifacts.svgResult.svg}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
