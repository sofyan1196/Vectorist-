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
  AdaptivePreprocessMode,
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
import {
  AiVectorizerOutputMode,
  AiVectorizeResponse,
  AiVectorizerStatus,
} from '../services/aiVectorizerClient';
import { CornerPanel } from './CornerPanel';
import { EditorToolMode } from './EditorCanvas';
import { LayerPanel } from './LayerPanel';

export type InspectorTab =
  | 'warna'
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
  onRunLocalAutoAnalysis?: () => void;
  onApplyAIRecommendation: (rec: AIAnalysisResult, alsoRemoveBg?: boolean) => void;
  onRemoveRecommendedBg: (hex: string) => void;
  mlStatus: MlServiceStatus | null;
  mlGuidance: MlInferenceGuidance | null;
  mlLoading: boolean;
  onRunMlInference: () => void;
  onApplyMlRestoration: (mode: RasterRestorationMode) => void;
  toolPanel: React.ReactNode;
  palettePanel?: React.ReactNode;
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
  onCloseMobileSheet?: () => void;
  vectorEngineMode?: 'classic' | 'ai';
  appliedVectorEngine?: 'classic' | 'ai';
  onChangeVectorEngineMode?: (mode: 'classic' | 'ai') => void;
  aiVectorizerStatus?: AiVectorizerStatus | null;
  aiVectorLoading?: boolean;
  aiVectorError?: string | null;
  aiVectorResult?: AiVectorizeResponse | null;
  onRunAiVectorize?: (options: {
    maxLength: number;
    outputMode: AiVectorizerOutputMode;
  }) => void;
  onApplyAiVectorToEditor?: () => void;
  onUseClassicVectorizerFallback?: () => void;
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
  onRunLocalAutoAnalysis,
  onApplyAIRecommendation,
  onRemoveRecommendedBg,
  mlStatus,
  mlGuidance,
  mlLoading,
  onRunMlInference,
  onApplyMlRestoration,
  toolPanel,
  palettePanel,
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
  onCloseMobileSheet,
  vectorEngineMode = 'classic',
  appliedVectorEngine = 'classic',
  onChangeVectorEngineMode,
  aiVectorizerStatus,
  aiVectorLoading = false,
  aiVectorError,
  aiVectorResult,
  onRunAiVectorize,
  onApplyAiVectorToEditor,
  onUseClassicVectorizerFallback,
}) => {
  const [internalActiveTab, setInternalActiveTab] =
    useState<InspectorTab>('parameters');
  const [aiVectorMaxLength, setAiVectorMaxLength] = useState<number>(2048);
  const [aiVectorOutputMode, setAiVectorOutputMode] =
    useState<AiVectorizerOutputMode>('pure_vector');
  const [aiAppliedFeedback, setAiAppliedFeedback] = useState(false);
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
  const [mergeSameColorPaths, setMergeSameColorPaths] = useState(false);
  const [omitGapFiller, setOmitGapFiller] = useState(false);
  const [pngScale, setPngScale] = useState<PngExportScale>(2);
  const [pngExporting, setPngExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const canMergeSameColorPaths =
    config.output.shape_stacking === 'cutouts' &&
    config.processing.color_mode !== 'pure_outline';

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

    const shouldMergePaths = canMergeSameColorPaths && mergeSameColorPaths;
    // Annotate exported VectorDocument SVG only inside the optimizer input when safe cutouts mode is active.
    const exportSourceSvg =
      shouldMergePaths &&
      activeResult.svg.includes('<g id="vector-shapes">') &&
      !activeResult.svg.includes('data-stacking=')
        ? activeResult.svg.replace(
            '<g id="vector-shapes">',
            '<g id="vector-shapes" data-stacking="cutouts">'
          )
        : activeResult.svg;

    const svgForExport = optimizeSvgEnabled
      ? optimizeSvg(exportSourceSvg, {
          stripEditorMetadata: true,
          precision: svgPrecision,
          minifyWhitespace: true,
          backgroundColor: effectiveExportBg,
          mergeSameColorPaths: shouldMergePaths,
          omitGapFiller,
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
    canMergeSameColorPaths,
    config,
    doc,
    effectiveExportBg,
    effectiveSelectedOnly,
    mergeSameColorPaths,
    omitGapFiller,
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
    <aside className="bg-surface-1 border border-hairline rounded-t-xl md:rounded-xl flex flex-col">
      {onCloseMobileSheet && (
        <div className="md:hidden flex items-center justify-between px-4 py-2 border-b border-hairline bg-surface-1 rounded-t-xl shrink-0">
          <div className="flex items-center gap-2">
            <span className="w-8 h-1 rounded-full bg-hairline-strong" aria-hidden="true" />
            <span className="text-xs font-semibold text-ink">
              {activeTab === 'warna'
                ? 'Warna & Sumber'
                : activeTab === 'layers'
                  ? 'Layer'
                  : activeTab === 'export'
                    ? 'Ekspor'
                    : activeTab === 'ai'
                      ? 'Analisis AI'
                      : activeTab === 'sudut'
                        ? 'Sudut'
                        : 'Alat'}
            </span>
          </div>
          <button
            type="button"
            onClick={onCloseMobileSheet}
            aria-label="Tutup panel"
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-lg text-ink-muted hover:text-ink hover:bg-surface-2 cursor-pointer"
          >
            <span className="text-sm font-semibold">Tutup</span>
          </button>
        </div>
      )}
      {/* Tab Selector */}
      <div
        role="tablist"
        aria-label="Panel parameter, sudut, layer, dan ekspor"
        className={`grid ${palettePanel ? 'grid-cols-6 lg:grid-cols-5' : 'grid-cols-5'} border-b border-hairline bg-surface-1 p-1 gap-0.5 shrink-0`}
      >
        {palettePanel && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'warna'}
            onClick={() => setActiveTab('warna')}
            className={`lg:hidden flex flex-col items-center justify-center gap-0.5 py-1.5 px-0.5 min-h-[44px] md:min-h-0 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
              activeTab === 'warna'
                ? 'bg-surface-3 text-ink'
                : 'text-ink-muted hover:text-ink hover:bg-surface-2'
            }`}
          >
            <Palette className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Warna</span>
          </button>
        )}

        <button
          type="button"
          role="tab"
          aria-selected={
            activeTab === 'parameters' ||
            activeTab === 'latar' ||
            activeTab === 'palet' ||
            activeTab === 'geometri'
          }
          onClick={() => setActiveTab('parameters')}
          className={`flex flex-col items-center justify-center gap-0.5 py-1.5 px-0.5 min-h-[44px] md:min-h-0 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
            activeTab === 'parameters' ||
            activeTab === 'latar' ||
            activeTab === 'palet' ||
            activeTab === 'geometri'
              ? 'bg-surface-3 text-ink'
              : 'text-ink-muted hover:text-ink hover:bg-surface-2'
          }`}
        >
          <Sliders className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>Alat</span>
        </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'sudut'}
            onClick={() => setActiveTab('sudut')}
            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 px-0.5 min-h-[44px] md:min-h-0 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
              activeTab === 'sudut'
                ? 'bg-surface-3 text-ink'
                : 'text-ink-muted hover:text-ink hover:bg-surface-2'
            }`}
          >
            <SplinePointer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Sudut</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'layers'}
            onClick={() => setActiveTab('layers')}
            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 px-0.5 min-h-[44px] md:min-h-0 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
              activeTab === 'layers'
                ? 'bg-surface-3 text-ink'
                : 'text-ink-muted hover:text-ink hover:bg-surface-2'
            }`}
          >
            <Layers className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Layer</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ai'}
            onClick={() => setActiveTab('ai')}
            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 px-0.5 min-h-[44px] md:min-h-0 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
              activeTab === 'ai'
                ? 'bg-surface-3 text-ink'
                : 'text-ink-muted hover:text-ink hover:bg-surface-2'
            }`}
          >
            <BrainCircuit className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>AI</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'export'}
            onClick={() => setActiveTab('export')}
            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 px-0.5 min-h-[44px] md:min-h-0 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
              activeTab === 'export'
                ? 'bg-surface-3 text-ink'
                : 'text-ink-muted hover:text-ink hover:bg-surface-2'
            }`}
          >
            <Code2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Ekspor</span>
          </button>
        </div>

      <div className="p-4 flex flex-col gap-5">
        {onChangeVectorEngineMode && (
          <div className="p-2.5 rounded-lg bg-surface-2 border border-hairline space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-ink">Engine Vectorizer</span>
              <span className="font-mono text-xs text-ink-subtle">
                Aktif: {appliedVectorEngine === 'ai' ? 'AI StarVector' : 'Classic'}
              </span>
            </div>
            <div
              role="group"
              aria-label="Pilih mode engine vectorization"
              className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-surface-1 border border-hairline"
            >
              <button
                type="button"
                onClick={() => {
                  onChangeVectorEngineMode('classic');
                  if (activeTab === 'ai') setActiveTab('parameters');
                }}
                className={`py-1.5 px-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  vectorEngineMode === 'classic'
                    ? 'bg-surface-3 text-ink font-semibold'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Classic Vectorizer
              </button>
              <button
                type="button"
                onClick={() => {
                  onChangeVectorEngineMode('ai');
                  setActiveTab('ai');
                }}
                className={`py-1.5 px-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  vectorEngineMode === 'ai'
                    ? 'bg-primary text-white font-semibold'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                AI Vectorizer
              </button>
            </div>
          </div>
        )}
        {activeTab === 'warna' && palettePanel}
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
            {/* 1. Segmentasi Warna & Pembersihan Noise */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-semibold text-ink">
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
                  className="text-xs font-medium text-ink-subtle hover:text-ink inline-flex items-center gap-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 rounded"
                >
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />
                  <span>Reset</span>
                </button>
              </div>

              <div className="space-y-3">
                {/* Mode Warna Profesional */}
                <div>
                  <div className="text-xs font-medium text-ink mb-1.5">
                    Mode Warna Vektor
                  </div>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-surface-2 rounded-lg">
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
                          className={`py-1.5 px-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                            activeMode === mode
                              ? 'bg-surface-3 text-ink'
                              : 'text-ink-muted hover:text-ink'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {(config.processing.color_mode ?? 'full_color') === 'monochrome' && (
                  <div className="p-2.5 rounded-lg bg-surface-2 border border-hairline space-y-2">
                    <div className="flex items-center justify-between text-xs gap-2">
                      <span className="font-medium text-ink">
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
                        className="text-xs font-medium text-primary-text hover:underline cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 rounded"
                      >
                        {(config.processing.monochrome_threshold ?? -1) < 0
                          ? 'Otomatis (Otsu)'
                          : 'Beralih ke Otsu'}
                      </button>
                    </div>
                    {(config.processing.monochrome_threshold ?? -1) >= 0 && (
                      <div>
                        <div className="flex items-center justify-between text-xs text-ink-muted mb-1">
                          <label htmlFor="mono-threshold-input">Threshold</label>
                          <span className="font-mono tabular-nums text-ink">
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
                          className="w-full accent-primary cursor-pointer"
                        />
                      </div>
                    )}
                  </div>
                )}

                {(config.processing.color_mode ?? 'full_color') === 'pure_outline' && (
                  <div className="p-2.5 rounded-lg bg-surface-2 border border-hairline">
                    <div className="flex items-center justify-between text-xs text-ink-muted mb-1">
                      <label htmlFor="outline-width-input">
                        Ketebalan Garis Outline
                      </label>
                      <span className="font-mono tabular-nums font-medium text-ink">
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
                      className="w-full accent-primary cursor-pointer"
                    />
                  </div>
                )}

                {/* Tingkat Detail Terpadu */}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="font-medium text-ink">
                      Tingkat Detail (Detail Level)
                    </span>
                    <span className="font-mono text-xs text-ink-subtle">
                      {config.processing.detail_level ?? 'custom'}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-surface-2 rounded-lg">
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
                        className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                          config.processing.detail_level === lvl
                            ? 'bg-surface-3 text-ink'
                            : 'text-ink-muted hover:text-ink'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Hapus Latar Otomatis */}
                <div className="space-y-1">
                  <label className="flex items-center justify-between gap-2 text-xs text-ink-muted cursor-pointer">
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
                      className="rounded accent-primary w-4 h-4 cursor-pointer shrink-0"
                    />
                  </label>
                  {config.processing.auto_remove_background &&
                    result?.detectedBackgroundHex && (
                      <div className="text-xs text-ink-subtle font-mono">
                        Latar terdeteksi dihapus: {result.detectedBackgroundHex}
                      </div>
                    )}
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <label
                      htmlFor="max-colors-input"
                      className="font-mono text-xs text-ink-muted"
                    >
                      processing.max_colors
                    </label>
                    <span className="font-mono text-xs tabular-nums font-medium text-ink">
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
                      className="w-full accent-primary cursor-pointer"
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
                      className="w-14 px-2 py-1 text-xs font-mono tabular-nums bg-surface-2 border border-hairline-strong text-ink rounded-lg text-right focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <label
                      htmlFor="min-area-input"
                      className="font-mono text-xs text-ink-muted"
                    >
                      processing.shapes.min_area_px
                    </label>
                    <span className="font-mono text-xs tabular-nums font-medium text-ink">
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
                    className="w-full accent-primary cursor-pointer"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <label
                      htmlFor="corner-threshold-input"
                      className="text-xs text-ink-muted"
                    >
                      Ambang Sudut Tajam (corner_threshold)
                    </label>
                    <span className="font-mono text-xs tabular-nums font-medium text-ink">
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
                    className="w-full accent-primary cursor-pointer"
                  />
                </div>

                <label className="flex items-center justify-between gap-2 text-xs text-ink-muted cursor-pointer">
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
                    className="rounded accent-primary w-4 h-4 cursor-pointer shrink-0"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 text-xs text-ink-muted cursor-pointer">
                  <span>Sederhanakan Gradasi (Agresif)</span>
                  <input
                    type="checkbox"
                    checked={Boolean(config.processing.simplify_gradients)}
                    onChange={(e) =>
                      onChangeConfig({
                        ...config,
                        processing: {
                          ...config.processing,
                          simplify_gradients: e.target.checked,
                        },
                      })
                    }
                    className="rounded accent-primary w-4 h-4 cursor-pointer shrink-0"
                  />
                </label>

                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-ink">
                    Ruang Warna Kuantisasi
                  </div>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-surface-2 rounded-lg">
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
                          className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                            activeSpace === space
                              ? 'bg-surface-3 text-ink'
                              : 'text-ink-muted hover:text-ink'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <label className="flex items-center justify-between gap-2 text-xs text-ink-muted cursor-pointer">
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
                    className="rounded accent-primary w-4 h-4 cursor-pointer shrink-0"
                  />
                </label>

                <div className="pt-2 border-t border-hairline space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-ink">
                      Pemulihan Gambar Pecah
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onChangeConfig(applyStrongRestorationPreset(config))
                      }
                      className="text-xs font-medium text-primary-text hover:underline cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 rounded"
                    >
                      Preset Gambar Pecah
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-surface-2 rounded-lg">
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
                        className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                          config.processing.restoration_mode === mode
                            ? 'bg-surface-3 text-ink'
                            : 'text-ink-muted hover:text-ink'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-ink-subtle leading-relaxed">
                    Untuk gambar beresolusi kecil, buram, atau artefak JPEG: pilih{' '}
                    <span className="font-medium text-ink-muted">Ringan/Kuat</span>{' '}
                    untuk denoise bilateral, super-sampling 2×, dan pembuangan bintik.
                  </p>

                  <div className="pt-2 border-t border-hairline space-y-1.5">
                    <div className="text-xs text-ink-muted">
                      Pra-pemrosesan Adaptif (Anti-JPEG)
                    </div>
                    <div className="grid grid-cols-3 gap-1 p-1 bg-surface-2 rounded-lg">
                      {(
                        [
                          [false, 'Nonaktif'],
                          ['auto', 'Otomatis'],
                          [true, 'Aktif (2C)'],
                        ] as Array<[AdaptivePreprocessMode, string]>
                      ).map(([mode, label]) => {
                        const activeMode: AdaptivePreprocessMode =
                          config.processing.adaptive_preprocess ?? false;
                        const isSelected = activeMode === mode;
                        return (
                          <button
                            key={String(mode)}
                            type="button"
                            onClick={() =>
                              onChangeConfig({
                                ...config,
                                processing: {
                                  ...config.processing,
                                  adaptive_preprocess: mode,
                                },
                              })
                            }
                            className={`py-1.5 px-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                              isSelected
                                ? 'bg-surface-3 text-ink'
                                : 'text-ink-muted hover:text-ink'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                    <p className="text-xs text-ink-subtle leading-relaxed">
                      <span className="font-medium text-ink-muted">Otomatis (Disarankan)</span>{' '}
                      mengaktifkan Stage 2C hanya untuk input terkompresi/ber-noise JPEG; logo bersih, garis tipis, dan teks tajam tetap memakai jalur Legacy.
                    </p>
                  </div>

                  <div>
                    <div className="flex items-center justify-between text-xs mb-1">
                      <label
                        htmlFor="curve-tol-input"
                        className="text-xs text-ink-muted"
                      >
                        Kehalusan Kurva (curve_error_tolerance)
                      </label>
                      <span className="font-mono text-xs tabular-nums font-medium text-ink">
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
                      className="w-full accent-primary cursor-pointer"
                    />
                  </div>

                  <div>
                    <div className="text-xs text-ink-muted mb-1">
                      Optimasi Path (path_optimization)
                    </div>
                    <div className="grid grid-cols-3 gap-1 p-1 bg-surface-2 rounded-lg">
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
                          className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                            (config.output.path_optimization ?? 'balanced') === opt
                              ? 'bg-surface-3 text-ink'
                              : 'text-ink-muted hover:text-ink'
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

            <div className="space-y-4">
              {result?.imageClassification && (
                <div
                  className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                    result.imageClassification.isPhotoStylizedWarning
                      ? 'bg-surface-2 border-warning/50 text-ink'
                      : 'bg-surface-2 border-hairline text-ink-muted'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-ink">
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
                      className="text-xs font-semibold text-primary-text hover:underline cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 rounded"
                    >
                      Pakai Preset
                    </button>
                  </div>
                  <p className="leading-snug text-xs text-ink-muted">
                    {result.imageClassification.advisory}
                  </p>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-ink">
                  Preset Kualitas Rekonstruksi
                </div>
                <div className="grid grid-cols-2 gap-1 p-1 bg-surface-2 rounded-lg">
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
                        className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                          active
                            ? 'bg-surface-3 text-ink'
                            : 'text-ink-muted hover:text-ink'
                        }`}
                      >
                        {preset.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

            {/* 2. Bentuk Terparameterisasi & 5 Primitif Kurva */}
            <div className="border-t border-hairline pt-4">
              <h3 className="text-xs font-semibold text-ink mb-2.5">
                Bentuk Terparameterisasi &amp; Kurva
              </h3>

              <label className="flex items-center justify-between gap-2 text-xs text-ink-muted mb-3 cursor-pointer">
                <span className="font-mono text-xs">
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
                  className="rounded accent-primary w-4 h-4 cursor-pointer shrink-0"
                />
              </label>

              <div className="mb-2.5">
                <div className="text-xs text-ink-subtle mb-1.5">
                  Preset Kompatibilitas Kurva
                </div>
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    onClick={() => applyCurvePreset('full')}
                    className="px-2 py-1.5 text-xs font-medium bg-surface-2 border border-hairline-strong rounded-lg hover:bg-surface-3 text-ink cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
                  >
                    5 Primitif
                  </button>
                  <button
                    type="button"
                    onClick={() => applyCurvePreset('illustrator')}
                    className="px-2 py-1.5 text-xs font-medium bg-surface-2 border border-hairline-strong rounded-lg hover:bg-surface-3 text-ink cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
                  >
                    Illustrator
                  </button>
                  <button
                    type="button"
                    onClick={() => applyCurvePreset('cad')}
                    className="px-2 py-1.5 text-xs font-medium bg-surface-2 border border-hairline-strong rounded-lg hover:bg-surface-3 text-ink cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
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
                      className="flex items-center justify-between gap-2 text-xs text-ink-muted cursor-pointer"
                    >
                      <span className="truncate">{CURVE_LABELS[key]}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        {activeCurveCounts && (
                          <span className="font-mono text-xs tabular-nums text-ink-subtle">
                            {activeCurveCounts[key]}
                          </span>
                        )}
                        <input
                          type="checkbox"
                          checked={config.output.allowed_curves[key]}
                          onChange={() => toggleCurve(key)}
                          className="rounded accent-primary w-3.5 h-3.5 cursor-pointer"
                        />
                      </div>
                    </label>
                  )
                )}
              </div>
            </div>

            {/* 3. Draw Style, Stacking & Gap Filler */}
            <div className="border-t border-hairline pt-4 space-y-3">
              <h3 className="text-xs font-semibold text-ink">
                Penyusunan Bentuk &amp; Output
              </h3>

              <div>
                <div className="font-mono text-xs text-ink-muted mb-1">
                  output.draw_style
                </div>
                <div className="grid grid-cols-3 gap-1 p-1 bg-surface-2 rounded-lg">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeConfig({
                        ...config,
                        output: { ...config.output, draw_style: 'fill_shapes' },
                      })
                    }
                    className={`py-1.5 px-1 text-xs font-medium rounded-md transition-colors cursor-pointer truncate focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                      config.output.draw_style === 'fill_shapes'
                        ? 'bg-surface-3 text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                    title="fill_shapes"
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
                    className={`py-1.5 px-1 text-xs font-medium rounded-md transition-colors cursor-pointer truncate focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                      config.output.draw_style === 'stroke_edges'
                        ? 'bg-surface-3 text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                    title="stroke_edges"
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
                    className={`py-1.5 px-1 text-xs font-medium rounded-md transition-colors cursor-pointer truncate focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                      config.output.draw_style === 'centerline'
                        ? 'bg-surface-3 text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                    title="centerline"
                  >
                    centerline
                  </button>
                </div>
              </div>

              <div>
                <div className="font-mono text-xs text-ink-muted mb-1">
                  output.shape_stacking
                </div>
                <div className="grid grid-cols-2 gap-1 p-1 bg-surface-2 rounded-lg">
                  <button
                    type="button"
                    onClick={() =>
                      onChangeConfig({
                        ...config,
                        output: { ...config.output, shape_stacking: 'cutouts' },
                      })
                    }
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                      config.output.shape_stacking === 'cutouts'
                        ? 'bg-surface-3 text-ink'
                        : 'text-ink-muted hover:text-ink'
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
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                      config.output.shape_stacking === 'stacked'
                        ? 'bg-surface-3 text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    stacked
                  </button>
                </div>
              </div>

              <div className="pt-1">
                <label className="flex items-center justify-between gap-2 text-xs text-ink-muted mb-1.5 cursor-pointer">
                  <span className="font-mono text-xs">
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
                    className="rounded accent-primary w-4 h-4 cursor-pointer shrink-0"
                  />
                </label>
                {config.output.gap_filler.enabled && (
                  <div>
                    <div className="flex items-center justify-between text-xs text-ink-subtle mb-1">
                      <label htmlFor="gap-width">stroke_width</label>
                      <span className="font-mono tabular-nums text-ink">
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
                      className="w-full accent-primary cursor-pointer"
                    />
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="dxf-compat"
                  className="block font-mono text-xs text-ink-muted mb-1"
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
                  className="w-full px-2.5 py-2 text-xs font-mono border border-hairline-strong rounded-lg bg-surface-2 text-ink focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
                >
                  <option value="R12">R12 (AC1009 · Garis Poligon)</option>
                  <option value="R2000">R2000 (AC1015 · Garis &amp; Busur)</option>
                  <option value="R2018">R2018 (AC1032 · CAD Modern)</option>
                </select>
              </div>
            </div>
            </div>
          </>
        )}

        {activeTab === 'ai' && (
          <div className="flex flex-col gap-4">
            <div className="p-3.5 rounded-lg bg-surface-2 border border-hairline-strong space-y-3 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-ink">
                    AI Image → Editable SVG
                  </h3>
                  <p className="text-xs font-mono text-ink-subtle mt-0.5">
                    {aiVectorizerStatus?.model ?? 'starvector/starvector-1b-im2svg'}
                  </p>
                </div>
                <span
                  data-testid="ai-vectorizer-status-label"
                  className={`font-mono text-xs font-semibold px-2 py-0.5 rounded shrink-0 border ${
                    aiVectorizerStatus?.available && aiVectorizerStatus?.modelLoaded
                      ? 'bg-surface-1 text-success border-success/40'
                      : aiVectorizerStatus?.configured
                        ? 'bg-surface-1 text-warning border-warning/40'
                        : 'bg-surface-1 text-ink-muted border-hairline'
                  }`}
                >
                  {aiVectorizerStatus?.available && aiVectorizerStatus?.modelLoaded
                    ? `Aktif · ${aiVectorizerStatus.device ?? 'cuda'}`
                    : aiVectorizerStatus?.configured
                      ? 'Belum Siap'
                      : 'Space Belum Diset'}
                </span>
              </div>

              <p className="text-xs text-ink-muted leading-relaxed">
                {aiVectorizerStatus?.message ??
                  'Menggunakan StarVector 1B di Hugging Face Space khusus untuk menghasilkan pure editable SVG dari PNG/JPG.'}
              </p>

              <div className="p-2 rounded bg-surface-1 border border-hairline text-xs text-ink-muted leading-relaxed">
                Cakupan Tahap 1: Optimal untuk logo, ikon, tipografi, diagram, dan grafis datar. Foto alamiah/gradasi kompleks masih disarankan memakai <span className="font-semibold text-ink">Classic Vectorizer</span>.
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="ai-vector-output-mode"
                    className="block text-xs font-medium text-ink-muted mb-1"
                  >
                    Mode Output
                  </label>
                  <select
                    id="ai-vector-output-mode"
                    value={aiVectorOutputMode}
                    onChange={(e) =>
                      setAiVectorOutputMode(e.target.value as AiVectorizerOutputMode)
                    }
                    className="w-full px-2 py-1.5 text-xs font-mono bg-surface-1 border border-hairline-strong rounded-lg text-ink"
                  >
                    <option value="pure_vector">Pure Vector (Tanpa Raster)</option>
                    <option value="editable_svg">Editable SVG Standar</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="ai-vector-max-length"
                    className="block text-xs font-medium text-ink-muted mb-1"
                  >
                    Panjang Token
                  </label>
                  <select
                    id="ai-vector-max-length"
                    value={aiVectorMaxLength}
                    onChange={(e) => setAiVectorMaxLength(Number(e.target.value))}
                    className="w-full px-2 py-1.5 text-xs font-mono bg-surface-1 border border-hairline-strong rounded-lg text-ink"
                  >
                    <option value={1024}>1024 token (Cepat)</option>
                    <option value={2048}>2048 token (Standar)</option>
                    <option value={3072}>3072 token (Detail)</option>
                  </select>
                </div>
              </div>

              <button
                type="button"
                data-testid="btn-ai-vectorize"
                disabled={aiVectorLoading || !onRunAiVectorize}
                onClick={() => {
                  setAiAppliedFeedback(false);
                  onRunAiVectorize?.({
                    maxLength: aiVectorMaxLength,
                    outputMode: aiVectorOutputMode,
                  });
                }}
                className="w-full py-2.5 px-4 bg-primary hover:bg-primary-hover disabled:bg-surface-3 disabled:text-ink-subtle disabled:cursor-not-allowed text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer"
              >
                {aiVectorLoading
                  ? 'Memproses AI Vectorize (StarVector 1B)...'
                  : 'AI Vectorize'}
              </button>

              {aiVectorLoading && (
                <div
                  role="status"
                  className="p-2.5 rounded-lg bg-surface-1 border border-primary/40 text-xs text-ink-muted flex items-center gap-2"
                >
                  <span className="w-2.5 h-2.5 rounded-full bg-primary animate-pulse shrink-0" />
                  <span>Menghubungi Space StarVector 1B &amp; memvalidasi keamanan SVG...</span>
                </div>
              )}

              {aiVectorError && !aiVectorLoading && (
                <div
                  role="alert"
                  data-testid="ai-vectorize-error"
                  className="p-2.5 rounded-lg bg-surface-1 border border-danger/50 text-xs space-y-2"
                >
                  <div className="text-danger font-medium leading-relaxed">
                    {aiVectorError}
                  </div>
                  {onUseClassicVectorizerFallback && (
                    <button
                      type="button"
                      onClick={() => {
                        onUseClassicVectorizerFallback();
                        setActiveTab('parameters');
                      }}
                      className="w-full py-1.5 px-2.5 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-ink font-semibold cursor-pointer"
                    >
                      Jalankan Classic Vectorizer (Hasil Classic Vectorizer)
                    </button>
                  )}
                </div>
              )}

              {aiVectorResult?.active && aiVectorResult.svg && !aiVectorLoading && (
                <div
                  data-testid="ai-vectorize-result"
                  className="pt-2.5 border-t border-hairline space-y-2.5"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-ink">
                      Preview Hasil SVG ({aiVectorResult.primitiveCount ?? 0} objek vektor)
                    </span>
                    <span className="font-mono text-ink-muted">
                      {aiVectorResult.device ?? 'cuda'} ·{' '}
                      {aiVectorResult.vectorOnly ? 'Pure Vector' : 'SVG'}
                    </span>
                  </div>

                  <div className="checkerboard-bg border border-hairline rounded-lg p-2 flex items-center justify-center max-h-44 overflow-hidden">
                    <img
                      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(
                        aiVectorResult.svg
                      )}`}
                      alt="Preview SVG hasil AI Vectorizer StarVector 1B"
                      className="max-h-36 w-auto object-contain"
                    />
                  </div>

                  <div className="font-mono text-xs text-ink-muted">
                    Model: {aiVectorResult.model} · Editable: {aiVectorResult.editable ? 'Ya' : 'Tidak'}
                  </div>

                  {((aiVectorResult.unsupportedElements?.length ?? 0) > 0 ||
                    (aiVectorResult.warnings?.length ?? 0) > 0) && (
                    <div
                      role="status"
                      className="p-2 rounded bg-surface-1 border border-warning/50 text-xs text-warning leading-relaxed"
                    >
                      {aiVectorResult.warnings?.join(' ')}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      data-testid="btn-apply-ai-to-editor"
                      disabled={!onApplyAiVectorToEditor}
                      onClick={() => {
                        onApplyAiVectorToEditor?.();
                        setAiAppliedFeedback(true);
                      }}
                      className="py-2 px-3 bg-primary hover:bg-primary-hover text-white text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      {aiAppliedFeedback ? 'Diterapkan ke Editor ✓' : 'Apply to Editor'}
                    </button>
                    <button
                      type="button"
                      data-testid="btn-download-ai-svg"
                      onClick={() =>
                        handleDownload(
                          aiVectorResult.svg!,
                          'vektoris-starvector.svg',
                          'image/svg+xml'
                        )
                      }
                      className="inline-flex items-center justify-center gap-1 py-2 px-3 bg-surface-1 hover:bg-surface-3 border border-hairline-strong text-ink text-xs font-semibold rounded-lg cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download SVG</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div>
              <h3 className="text-sm font-semibold text-ink mb-1">
                Analisis Struktur AI Vision
              </h3>
              <p className="text-xs text-ink-muted leading-relaxed">
                Gunakan visi multimodal AI untuk memahami jenis subjek, sumbu
                simetri, kandidat primitif geometris, serta menyarankan
                konfigurasi vektorisasi optimal.
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                disabled={aiLoading || !result}
                onClick={onRunAIAnalysis}
                className="w-full py-2.5 px-4 bg-primary hover:bg-primary-hover disabled:bg-surface-3 disabled:text-ink-subtle disabled:cursor-not-allowed text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
              >
                {aiLoading
                  ? 'Menganalisis Struktur Gambar...'
                  : 'Analisis Struktur dengan AI'}
              </button>
              {onRunLocalAutoAnalysis && (
                <button
                  type="button"
                  disabled={aiLoading || !result}
                  onClick={onRunLocalAutoAnalysis}
                  className="w-full py-2 px-4 bg-surface-1 hover:bg-surface-3 disabled:opacity-50 disabled:cursor-not-allowed text-ink border border-hairline-strong text-xs font-semibold rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
                >
                  Analisa Otomatis Lokal (0 kredit)
                </button>
              )}
            </div>

            <div className="p-3 rounded-lg bg-surface-2 border border-hairline space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="font-semibold text-ink">
                  Model PyTorch (ZeroGPU)
                </div>
                <span
                  className={`font-mono text-xs font-semibold px-1.5 py-0.5 rounded shrink-0 ${
                    mlStatus?.available && mlStatus?.checkpointLoaded
                      ? 'bg-surface-1 text-success border border-success/40'
                      : 'bg-surface-1 text-ink-muted border border-hairline'
                  }`}
                >
                  {mlStatus?.available && mlStatus?.checkpointLoaded
                    ? `v${mlStatus.version ?? '0.1.0'} · ${mlStatus.device ?? 'cpu'}`
                    : mlStatus?.configured
                    ? 'Offline / tidur'
                    : 'Lokal TS'}
                </span>
              </div>
              <p className="text-xs text-ink-muted leading-relaxed">
                {mlStatus?.message ??
                  'Memeriksa status layanan ML_INFERENCE_URL...'}
              </p>
              <p className="text-xs text-ink-subtle leading-relaxed">
                {mlStatus?.available && mlStatus?.checkpointLoaded
                  ? 'Guidance maps opsional siap dipakai untuk pembobotan tepi/sudut.'
                  : 'Kontrak guidance maps opsional siap pakai, namun bobot model.pt belum dimuat — rekonstruksi memakai engine Geometri Komputasi lokal.'}
              </p>
              <button
                type="button"
                disabled={mlLoading || !result || !mlStatus?.configured}
                onClick={onRunMlInference}
                className="w-full py-2 px-3 bg-surface-1 hover:bg-surface-3 disabled:bg-surface-2 disabled:text-ink-subtle disabled:cursor-not-allowed text-ink border border-hairline-strong text-xs font-semibold rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
              >
                {mlLoading
                  ? 'Meminta Analisis PyTorch...'
                  : 'Analisis dengan Model PyTorch'}
              </button>
              {mlGuidance && !mlLoading && (
                <div className="pt-2 border-t border-hairline space-y-1.5 text-xs">
                  {mlGuidance.active ? (
                    <>
                      <div className="text-ink-muted">
                        Objek{' '}
                        <span className="font-mono font-semibold text-ink tabular-nums">
                          {((mlGuidance.foregroundRatio ?? 0) * 100).toFixed(1)}%
                        </span>{' '}
                        · Tepi{' '}
                        <span className="font-mono font-semibold text-ink tabular-nums">
                          {((mlGuidance.edgeDensity ?? 0) * 100).toFixed(1)}%
                        </span>{' '}
                        · Sudut{' '}
                        <span className="font-mono font-semibold text-ink tabular-nums">
                          {mlGuidance.cornerCountEstimate ?? 0}
                        </span>
                      </div>
                      <div className="text-ink-muted">
                        Bentuk: <span className="font-semibold text-ink">{mlGuidance.primitiveHint ?? '-'}</span> · Saran restorasi:{' '}
                        <span className="font-mono font-semibold text-ink">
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
                          className="w-full mt-1 py-2 px-3 bg-surface-1 hover:bg-surface-3 text-success border border-success/50 font-semibold rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
                        >
                          Terapkan Saran Restorasi ({mlGuidance.recommendedRestoration})
                        </button>
                      )}
                      <p className="text-xs text-ink-subtle leading-relaxed pt-1">
                        Catatan: model v{mlGuidance.modelVersion ?? '0.1.0'} memberi saran restorasi &amp; segmentasi awal (bukan menggambar kurva SVG secara langsung).
                      </p>
                    </>
                  ) : (
                    <div className="text-danger">
                      {mlGuidance.reason ?? 'Inferensi PyTorch tidak tersedia.'}
                    </div>
                  )}
                </div>
              )}
            </div>

            {aiLoading && (
              <div className="space-y-2.5 animate-pulse">
                <div className="h-4 bg-surface-3 rounded w-3/4" />
                <div className="h-16 bg-surface-2 rounded" />
                <div className="h-24 bg-surface-2 rounded" />
              </div>
            )}

            {aiError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-surface-2 border border-danger/50 text-xs text-ink leading-relaxed space-y-1.5"
              >
                <div className="text-danger">{aiError}</div>
                <div className="text-xs text-ink-muted border-t border-hairline pt-1.5">
                  Catatan: Engine vektorisasi planar &amp; pemulihan gambar pecah di tab{' '}
                  <span className="font-semibold text-ink">Parameter</span> tetap bekerja penuh
                  secara lokal di browser tanpa memerlukan koneksi AI Vision.
                </div>
              </div>
            )}

            {aiAnalysis && !aiLoading && (
              <div className="space-y-3.5 text-xs">
                <div className="p-3 rounded-lg bg-surface-2 border border-hairline space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-ink">
                      {aiAnalysis.subjectType}
                    </div>
                    <span className="font-mono text-xs font-semibold tabular-nums text-primary-text shrink-0">
                      Skor {aiAnalysis.qualityScore}/100
                    </span>
                  </div>
                  <p className="text-ink-muted leading-relaxed">
                    {aiAnalysis.summary}
                  </p>
                  {aiAnalysis.isDegradedOrPixelated && (
                    <div className="text-xs text-warning font-medium pt-1 border-t border-hairline">
                      Terdeteksi resolusi rendah / artefak kompresi — disarankan mengaktifkan mode pemulihan.
                    </div>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="font-semibold text-ink">
                    Simetri &amp; Karakteristik Tepi
                  </div>
                  <p className="text-ink-muted leading-relaxed">
                    {aiAnalysis.symmetryAssessment} ·{' '}
                    {aiAnalysis.edgeCharacteristics}
                  </p>
                </div>

                {aiAnalysis.detectedPrimitives.length > 0 && (
                  <div>
                    <div className="font-semibold text-ink mb-1">
                      Primitif Geometris Teridentifikasi
                    </div>
                    <div className="text-ink-muted">
                      {aiAnalysis.detectedPrimitives.join(' · ')}
                    </div>
                  </div>
                )}

                {aiAnalysis.backgroundRecommendation.shouldRemove &&
                  aiAnalysis.backgroundRecommendation.targetHex && (
                    <div className="p-3 rounded-lg bg-surface-2 border border-warning/50 space-y-2">
                      <div className="font-semibold text-warning">
                        Saran Penghapusan Latar (
                        <span className="font-mono">
                          {aiAnalysis.backgroundRecommendation.targetHex}
                        </span>
                        )
                      </div>
                      <p className="text-ink-muted leading-relaxed">
                        {aiAnalysis.backgroundRecommendation.reason}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          onRemoveRecommendedBg(
                            aiAnalysis.backgroundRecommendation.targetHex!
                          )
                        }
                        className="px-3 py-1.5 bg-surface-1 border border-warning/60 text-warning text-xs font-medium rounded-lg hover:bg-surface-3 cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
                      >
                        Petakan ke #00000000 Transparan
                      </button>
                    </div>
                  )}

                <div className="p-3 rounded-lg bg-surface-2 border border-hairline-strong space-y-2">
                  <div className="font-semibold text-ink">
                    Rekomendasi Parameter AI
                  </div>
                  <div className="font-mono text-xs text-ink-muted space-y-0.5">
                    <div>
                      mode_warna: {aiAnalysis.recommendedConfig.color_mode ?? 'full_color'} ·
                      detail: {aiAnalysis.recommendedConfig.detail_level ?? 'custom'}
                    </div>
                    <div>
                      optimasi_path: {aiAnalysis.recommendedConfig.path_optimization ?? 'balanced'} ·
                      pemulihan: {aiAnalysis.recommendedConfig.restoration_mode}
                    </div>
                    <div>
                      max_colors: {aiAnalysis.recommendedConfig.max_colors} ·
                      min_area_px: {aiAnalysis.recommendedConfig.min_area_px} ·
                      toleransi: {aiAnalysis.recommendedConfig.palette_tolerance}
                    </div>
                    <div>
                      kurva_tol: {aiAnalysis.recommendedConfig.curve_error_tolerance.toFixed(2)} ·
                      stacking: {aiAnalysis.recommendedConfig.shape_stacking} ·
                      kurva: {aiAnalysis.recommendedConfig.curve_preset}
                    </div>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => onApplyAIRecommendation(aiAnalysis, false)}
                      className="w-full py-2 px-3 bg-primary hover:bg-primary-hover text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
                    >
                      Terapkan Rekomendasi AI
                    </button>
                    {aiAnalysis.backgroundRecommendation.shouldRemove &&
                      aiAnalysis.backgroundRecommendation.targetHex && (
                        <button
                          type="button"
                          onClick={() => onApplyAIRecommendation(aiAnalysis, true)}
                          className="w-full py-1.5 px-3 bg-surface-1 hover:bg-surface-3 text-ink border border-hairline-strong text-xs font-medium rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
                        >
                          Terapkan Semua + Hapus Latar
                        </button>
                      )}
                  </div>
                </div>

                <div>
                  <div className="font-semibold text-ink mb-1">
                    Deskripsi Pemodelan Pipeline
                  </div>
                  <p className="text-ink-muted leading-relaxed">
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
            <div className="p-3 rounded-lg bg-surface-2 border border-hairline space-y-1.5">
              <label
                className={`flex items-center justify-between gap-2 text-xs font-medium ${
                  selectedLayer
                    ? 'text-ink cursor-pointer'
                    : 'text-ink-subtle cursor-not-allowed'
                }`}
              >
                <span>Ekspor Hanya Objek Terpilih</span>
                <input
                  type="checkbox"
                  disabled={!selectedLayer}
                  checked={effectiveSelectedOnly}
                  onChange={(e) => setExportSelectedOnly(e.target.checked)}
                  className="rounded accent-primary w-4 h-4 cursor-pointer disabled:cursor-not-allowed shrink-0"
                />
              </label>
              <div className="text-xs text-ink-subtle truncate">
                {selectedLayer
                  ? `Objek terpilih: ${selectedLayer.name}`
                  : 'Klik objek di kanvas atau tab Layer untuk mengekspor objek terpisah.'}
              </div>
            </div>

            {/* Latar Belakang Ekspor */}
            <div className="p-3 rounded-lg bg-surface-2 border border-hairline space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-ink">
                  Latar Belakang Ekspor
                </div>
                {exportBgOverride !== 'follow' && (
                  <button
                    type="button"
                    onClick={() => setExportBgOverride('follow')}
                    className="text-xs font-medium text-primary-text hover:underline cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 rounded"
                  >
                    Ikuti Kanvas
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setExportBgOverride(null)}
                  className={`py-1.5 px-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                    effectiveExportBg === null
                      ? 'bg-surface-3 border-path text-ink'
                      : 'bg-surface-1 border-hairline text-ink-muted hover:text-ink'
                  }`}
                >
                  Transparan
                </button>
                <button
                  type="button"
                  onClick={() => setExportBgOverride('#FFFFFF')}
                  className={`py-1.5 px-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                    effectiveExportBg === '#FFFFFF'
                      ? 'bg-surface-3 border-path text-ink'
                      : 'bg-surface-1 border-hairline text-ink-muted hover:text-ink'
                  }`}
                >
                  Putih
                </button>
                <button
                  type="button"
                  onClick={() => setExportBgOverride('#0F172A')}
                  className={`py-1.5 px-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                    effectiveExportBg === '#0F172A'
                      ? 'bg-surface-3 border-path text-ink'
                      : 'bg-surface-1 border-hairline text-ink-muted hover:text-ink'
                  }`}
                >
                  Gelap
                </button>
                <label className="flex items-center justify-center gap-1.5 py-1.5 px-2 text-xs font-medium rounded-lg border border-hairline-strong bg-surface-1 text-ink cursor-pointer">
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
              <div className="text-xs text-ink-subtle font-mono">
                Latar aktif: {effectiveExportBg ?? 'Transparan (#00000000)'}
              </div>
            </div>

            {/* Pengaturan Optimasi SVG */}
            <div className="p-3 rounded-lg bg-surface-2 border border-hairline space-y-2">
              <label className="flex items-center justify-between gap-2 text-xs font-medium text-ink cursor-pointer">
                <span>Optimasi SVG &amp; Hapus Metadata</span>
                <input
                  type="checkbox"
                  checked={optimizeSvgEnabled}
                  onChange={(e) => setOptimizeSvgEnabled(e.target.checked)}
                  className="rounded accent-primary w-4 h-4 cursor-pointer shrink-0"
                />
              </label>

              {optimizeSvgEnabled && (
                <>
                  <div className="flex items-center justify-between text-xs text-ink-muted">
                    <span>Presisi Koordinat</span>
                    <div className="flex items-center gap-1">
                      {([1, 2, 3] as const).map((p) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setSvgPrecision(p)}
                          className={`px-2 py-0.5 rounded font-mono text-xs cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                            svgPrecision === p
                              ? 'bg-primary text-white'
                              : 'bg-surface-1 border border-hairline-strong text-ink-muted hover:text-ink'
                          }`}
                        >
                          {p}d
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="pt-1.5 border-t border-hairline space-y-2">
                    <label
                      className={`flex items-start justify-between gap-2 text-xs ${
                        canMergeSameColorPaths
                          ? 'text-ink-muted cursor-pointer'
                          : 'text-ink-subtle cursor-not-allowed'
                      }`}
                    >
                      <span>Gabungkan Path Sewarna (compound evenodd)</span>
                      <input
                        type="checkbox"
                        checked={canMergeSameColorPaths && mergeSameColorPaths}
                        disabled={!canMergeSameColorPaths}
                        onChange={(e) => setMergeSameColorPaths(e.target.checked)}
                        className="rounded accent-primary w-4 h-4 cursor-pointer disabled:cursor-not-allowed shrink-0 mt-0.5"
                      />
                    </label>
                    {!canMergeSameColorPaths && (
                      <p className="text-xs text-ink-subtle leading-relaxed">
                        Hanya aman pada mode <span className="font-mono">cutouts</span> (bukan <span className="font-mono">stacked</span> atau <span className="font-mono">pure_outline</span>).
                      </p>
                    )}

                    <label className="flex items-start justify-between gap-2 text-xs text-ink-muted cursor-pointer">
                      <span>Hapus Gap-Filler Saat Ekspor (Ultra-Ringkas Web)</span>
                      <input
                        type="checkbox"
                        checked={omitGapFiller}
                        onChange={(e) => setOmitGapFiller(e.target.checked)}
                        className="rounded accent-primary w-4 h-4 cursor-pointer shrink-0 mt-0.5"
                      />
                    </label>
                    <p className="text-xs text-ink-subtle leading-relaxed">
                      Memangkas ukuran SVG ~35–40% tanpa mengubah editor node kanvas; berpotensi memunculkan celah anti-alias tipis pada beberapa artwork kompleks.
                    </p>
                  </div>

                  {exportArtifacts && (
                    <div className="text-xs font-mono tabular-nums text-ink-muted pt-1.5 border-t border-hairline flex items-center justify-between">
                      <span>
                        {formatKb(exportArtifacts.svgResult.originalBytes)} →{' '}
                        {formatKb(exportArtifacts.svgResult.optimizedBytes)}
                      </span>
                      <span className="text-success font-semibold">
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
              <div className="text-xs font-semibold text-ink">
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
                  className="flex flex-col items-start gap-0.5 py-2 px-3 bg-primary hover:bg-primary-hover disabled:bg-surface-3 disabled:text-ink-subtle disabled:cursor-not-allowed text-white rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    SVG
                  </span>
                  <span className="text-xs font-mono tabular-nums opacity-90">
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
                  className="flex flex-col items-start gap-0.5 py-2 px-3 bg-surface-2 hover:bg-surface-3 border border-hairline-strong disabled:opacity-50 disabled:cursor-not-allowed text-ink rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    DXF ({config.output.dxf.compatibility_level})
                  </span>
                  <span className="text-xs font-mono tabular-nums text-ink-subtle">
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
                  className="flex flex-col items-start gap-0.5 py-2 px-3 bg-surface-2 hover:bg-surface-3 border border-hairline-strong disabled:opacity-50 disabled:cursor-not-allowed text-ink rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    PDF Vektor
                  </span>
                  <span className="text-xs font-mono tabular-nums text-ink-subtle">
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
                  className="flex flex-col items-start gap-0.5 py-2 px-3 bg-surface-2 hover:bg-surface-3 border border-hairline-strong disabled:opacity-50 disabled:cursor-not-allowed text-ink rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    EPS PostScript
                  </span>
                  <span className="text-xs font-mono tabular-nums text-ink-subtle">
                    {exportArtifacts
                      ? formatKb(exportArtifacts.epsBytes)
                      : '—'}
                  </span>
                </button>
              </div>
            </div>

            {/* High-DPI PNG Export */}
            <div className="p-3 rounded-lg bg-surface-2 border border-hairline space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-ink">
                  PNG High-DPI
                </span>
                {result && (
                  <span className="font-mono text-xs tabular-nums text-ink-muted">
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
                    className={`py-1.5 text-xs font-mono tabular-nums font-medium rounded-lg border cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                      pngScale === s
                        ? 'bg-surface-3 border-path text-ink'
                        : 'bg-surface-1 border-hairline text-ink-muted hover:text-ink'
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
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 bg-surface-1 hover:bg-surface-3 border border-hairline-strong disabled:opacity-50 disabled:cursor-not-allowed text-ink text-xs font-semibold rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
              >
                <Download className="w-3.5 h-3.5 text-success" aria-hidden="true" />
                <span>
                  {pngExporting
                    ? 'Merender PNG...'
                    : `Unduh PNG (${pngScale}×)`}
                </span>
              </button>
              {exportError && (
                <div
                  role="alert"
                  className="text-xs text-danger font-medium"
                >
                  {exportError}
                </div>
              )}
            </div>

            <button
              type="button"
              disabled={!result}
              onClick={handleCopySvg}
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 bg-surface-2 border border-hairline-strong hover:bg-surface-3 disabled:opacity-50 disabled:cursor-not-allowed text-ink text-xs font-medium rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
            >
              {copiedSvg ? (
                <>
                  <Check className="w-3.5 h-3.5 text-success" />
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
              className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 bg-surface-2 border border-hairline-strong hover:bg-surface-3 disabled:opacity-50 disabled:cursor-not-allowed text-ink text-xs font-medium rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
            >
              <BookmarkPlus className="w-3.5 h-3.5 text-primary-text" />
              <span>
                {savingHistory
                  ? 'Menyimpan ke Riwayat...'
                  : 'Simpan ke Riwayat Cloud'}
              </span>
            </button>

            {historySavedFeedback && (
              <div className="text-xs text-success font-medium text-center">
                {historySavedFeedback}
              </div>
            )}

            <div>
              <div className="text-xs font-semibold text-ink mb-1.5">
                Konfigurasi Aktif (JSON)
              </div>
              <pre className="p-3 rounded-lg bg-app border border-hairline text-ink-muted font-mono text-xs overflow-x-auto max-h-48">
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
                <div className="text-xs font-semibold text-ink mb-1.5">
                  Pratinjau XML SVG
                </div>
                <pre
                  data-testid="svg-source-preview"
                  className="p-3 rounded-lg bg-app border border-hairline text-ink-muted font-mono text-xs overflow-x-auto max-h-56"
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
