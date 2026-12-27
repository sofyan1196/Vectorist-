import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import { Download, Layers, Palette, Sliders, Upload } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AboutModal } from './components/AboutModal';
import { ArchitectureDocs } from './components/ArchitectureDocs';
import { EditorToolMode } from './components/EditorCanvas';
import { HistoryDrawer } from './components/HistoryDrawer';
import { InspectorPanel, InspectorTab } from './components/InspectorPanel';
import { PalettePanel } from './components/PalettePanel';
import { TopBar } from './components/TopBar';
import { VectorViewport, ViewportMode } from './components/VectorViewport';
import { hydrateVectorDocumentFromSvg } from './editor/svgHydrator';
import { useEditorHistory } from './editor/useEditorHistory';
import {
  createVectorDocumentFromResult,
  deleteLayer,
  moveLayerNode,
  moveLayerOrder,
  NodeHandleRole,
  serializeDocumentToSvg,
  setCanvasBackground,
  toggleLayerLock,
  toggleLayerVisibility,
  updateLayerColor,
  VectorDocument,
} from './editor/VectorDocument';
import { auth, googleProvider } from './firebase';
import {
  CornerMarker,
  DEFAULT_CORNER_EDIT,
  listCornerMarkersFromEdges,
} from './engine/cornerModel';
import { getAllowedCurvesForPreset, normalizeArgbHex } from './engine/presets';
import {
  detectRasterDegradation,
  RasterDegradationReport,
} from './engine/preprocess';
import { BackgroundPanel } from './components/BackgroundPanel';
import { ColorToolPanel } from './components/ColorToolPanel';
import { GeometryPanel, GeometrySection } from './components/GeometryPanel';
import { EMPTY_BACKGROUND, toggleBackgroundAt } from './engine/background';
import { BackgroundEdit, GeometryEditSettings } from './engine/types';
import {
  applyRestorationMode,
  applyStrongRestorationPreset,
} from './engine/restorationSettings';
import {
  assessInputResolution,
  getDimensionsForResolutionMode,
  ResolutionAssessment,
} from './engine/resolutionPolicy';
import {
  renderSampleToImageData,
  SAMPLE_IMAGES,
  SampleRasterItem,
} from './engine/sampleImages';
import { computeRasterSignature } from './engine/stageCache';
import {
  AIAnalysisResult,
  CornerEditSettings,
  DEFAULT_CONFIG,
  InputResolutionMode,
  PaletteRule,
  PipelineProgress,
  Point2D,
  VectorizerConfig,
  VectorizeResult,
} from './engine/types';
import {
  deleteConversionHistory,
  listConversionHistory,
  renameConversionHistory,
  restoreConfigFromSnapshot,
  saveConversionHistory,
  SavedConversionRecord,
} from './services/historyService';
import {
  fetchMlServiceStatus,
  MlInferenceGuidance,
  MlServiceStatus,
  runMlSegmentAnalysis,
} from './services/mlInferenceClient';
import { VectorJobClient } from './services/vectorJobClient';

interface EditorSnapshot {
  config: VectorizerConfig;
  doc: VectorDocument | null;
  configRev: number;
  docSyncedRev: number;
  hasManualDocEdits?: boolean;
}

interface RasterVariant {
  imageData: ImageData;
  dataUrl: string;
  sourceKey: string;
}

interface RasterSource {
  highQuality: RasterVariant;
  fastPreview: RasterVariant | null;
  aiThumbnailDataUrl: string;
  assessment: ResolutionAssessment;
  sampleId: string | null;
  fileName: string | null;
}

function renderScaledCanvasVariant(
  img: HTMLImageElement,
  w: number,
  h: number
): RasterVariant | null {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  return {
    imageData,
    dataUrl: canvas.toDataURL('image/png'),
    sourceKey: computeRasterSignature(imageData.data, w, h),
  };
}

const AUTO_REMOVE_KEY = 'vectorist:auto-remove-bg';

function readAutoRemoveBg(): boolean {
  try {
    return localStorage.getItem(AUTO_REMOVE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Background choices never carry over to a new image, except the auto option. */
function initialBackground(): BackgroundEdit | undefined {
  return readAutoRemoveBg() ? { ...EMPTY_BACKGROUND, remove: true } : undefined;
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const jobClientRef = useRef<VectorJobClient | null>(null);
  const prevSourceKeyRef = useRef<string>('');
  const nextConfigRevRef = useRef<number>(1);
  const dragBaselineRef = useRef<EditorSnapshot | null>(null);
  const dragDepthRef = useRef<number>(0);

  const {
    present,
    canUndo,
    canRedo,
    commit,
    commitFromBaseline,
    replacePresent,
    undo,
    redo,
    reset,
  } = useEditorHistory<EditorSnapshot>({
    config: DEFAULT_CONFIG,
    doc: null,
    configRev: 1,
    docSyncedRev: 0,
  });

  const config = present.config;
  const doc = present.doc;

  const setConfig = useCallback(
    (
      updater:
        | VectorizerConfig
        | ((prev: VectorizerConfig) => VectorizerConfig)
    ) => {
      commit((prev) => {
        const nextConfig =
          typeof updater === 'function' ? updater(prev.config) : updater;
        if (Object.is(nextConfig, prev.config)) return prev;
        const nextRev = ++nextConfigRevRef.current;
        return {
          config: nextConfig,
          doc: prev.doc,
          configRev: nextRev,
          docSyncedRev: prev.docSyncedRev,
        };
      });
    },
    [commit]
  );

  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [isAboutOpen, setIsAboutOpen] = useState(false);
  const [toolMode, setToolMode] = useState<EditorToolMode>('select');
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('parameters');
  const [geometrySection, setGeometrySection] = useState<GeometrySection>('menu');
  const [cornerConfirmOpen, setCornerConfirmOpen] = useState(false);
  const pendingCornerEditRef = useRef<CornerEditSettings | undefined | null>(null);
  const cornerDragBaselineRef = useRef<EditorSnapshot | null>(null);
  const [source, setSource] = useState<RasterSource | null>(null);
  const [resolutionMode, setResolutionMode] =
    useState<InputResolutionMode>('high_quality');
  const [result, setResult] = useState<VectorizeResult | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState<PipelineProgress | null>(null);
  const [viewMode, setViewMode] = useState<ViewportMode>('vector');
  const pendingUploadTraceRef = useRef<boolean>(false);
  const [traceAnimationId, setTraceAnimationId] = useState<number>(0);

  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : true
  );
  const [mobileSheetOpen, setMobileSheetOpen] = useState<boolean>(false);
  const [mobileSheetClosing, setMobileSheetClosing] = useState<boolean>(false);
  const sheetCloseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    if (isDesktop && inspectorTab === 'warna') {
      setInspectorTab('parameters');
    }
  }, [isDesktop, inspectorTab]);

  useEffect(() => {
    return () => {
      if (sheetCloseTimerRef.current !== null) {
        window.clearTimeout(sheetCloseTimerRef.current);
      }
    };
  }, []);

  const closeMobileSheet = useCallback(() => {
    if (sheetCloseTimerRef.current !== null) {
      window.clearTimeout(sheetCloseTimerRef.current);
    }
    setMobileSheetClosing(true);
    sheetCloseTimerRef.current = window.setTimeout(() => {
      setMobileSheetOpen(false);
      setMobileSheetClosing(false);
      sheetCloseTimerRef.current = null;
    }, 150);
  }, []);

  const handleMobileTabClick = useCallback(
    (tab: InspectorTab) => {
      if (mobileSheetOpen && !mobileSheetClosing && inspectorTab === tab) {
        closeMobileSheet();
        return;
      }
      if (sheetCloseTimerRef.current !== null) {
        window.clearTimeout(sheetCloseTimerRef.current);
        sheetCloseTimerRef.current = null;
      }
      setMobileSheetClosing(false);
      setInspectorTab(tab);
      setMobileSheetOpen(true);
    },
    [mobileSheetOpen, mobileSheetClosing, inspectorTab, closeMobileSheet]
  );

  const [aiAnalysis, setAiAnalysis] = useState<AIAnalysisResult | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [mlStatus, setMlStatus] = useState<MlServiceStatus | null>(null);
  const [mlGuidance, setMlGuidance] = useState<MlInferenceGuidance | null>(null);
  const [mlLoading, setMlLoading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [degradedReport, setDegradedReport] =
    useState<RasterDegradationReport | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Firebase Auth & Cloud Conversion History state
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyItems, setHistoryItems] = useState<SavedConversionRecord[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historySaving, setHistorySaving] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historySavedFeedback, setHistorySavedFeedback] = useState<string | null>(
    null
  );

  // Initialize persistent Web Worker client
  useEffect(() => {
    const client = new VectorJobClient();
    jobClientRef.current = client;
    return () => {
      client.dispose();
      jobClientRef.current = null;
    };
  }, []);

  // Check optional external PyTorch ML_INFERENCE_URL status once on mount
  useEffect(() => {
    let cancelled = false;
    fetchMlServiceStatus().then((status) => {
      if (!cancelled) setMlStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Listen to Firebase Auth session
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Fetch user's cloud history once upon sign-in (no polling)
  useEffect(() => {
    if (!authReady) return;
    if (!user?.uid) {
      setHistoryItems([]);
      setHistoryLoading(false);
      return;
    }
    let cancelled = false;
    setHistoryLoading(true);
    setHistoryError(null);
    listConversionHistory(user.uid, 40)
      .then((items) => {
        if (!cancelled) setHistoryItems(items);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const raw = err instanceof Error ? err.message : String(err);
        try {
          const parsed = JSON.parse(raw) as { error?: string };
          setHistoryError(
            parsed.error ?? 'Gagal memuat riwayat konversi dari cloud.'
          );
        } catch {
          setHistoryError(raw);
        }
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, user?.uid]);

  const loadSample = useCallback(
    (sample: SampleRasterItem, overrideConfig?: VectorizerConfig) => {
      const rendered = renderSampleToImageData(sample);
      const assessment = assessInputResolution(
        rendered.imageData.width,
        rendered.imageData.height
      );
      const key = computeRasterSignature(
        rendered.imageData.data,
        rendered.imageData.width,
        rendered.imageData.height
      );
      setSource({
        highQuality: {
          imageData: rendered.imageData,
          dataUrl: rendered.dataUrl,
          sourceKey: key,
        },
        fastPreview: null,
        aiThumbnailDataUrl: rendered.dataUrl,
        assessment,
        sampleId: sample.id,
        fileName: null,
      });
      setResolutionMode('high_quality');
      const nextRev = ++nextConfigRevRef.current;
      const cleanCfg = applyRestorationMode(config, 'off');
      const baseCfg = overrideConfig ?? {
        ...cleanCfg,
        corner_edit: undefined,
        geometry_edit: undefined,
        background: initialBackground(),
        processing: { ...cleanCfg.processing, palette: [] },
      };
      reset({
        config: baseCfg,
        doc: null,
        configRev: nextRev,
        docSyncedRev: 0,
      });
      setSelectedLayerId(null);
      setToolMode('select');
      setAiAnalysis(null);
      setAiError(null);
      setUploadError(null);
      setDegradedReport(null);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reset]
  );

  // Load initial deterministic sample on first mount
  useEffect(() => {
    loadSample(SAMPLE_IMAGES[0]);
  }, [loadSample]);

  const activeVariant =
    source &&
    resolutionMode === 'fast_preview' &&
    source.fastPreview
      ? source.fastPreview
      : source?.highQuality ?? null;

  // Dispatch non-blocking Web Worker vectorization with debounced parameter updates & stage cache
  useEffect(() => {
    if (!activeVariant || !jobClientRef.current) return;

    // Skip worker vectorization when viewing an SVG snapshot directly hydrated from cloud history
    if (
      activeVariant.sourceKey.startsWith('history-') &&
      present.docSyncedRev === present.configRev
    ) {
      return;
    }

    const isNewSource = prevSourceKeyRef.current !== activeVariant.sourceKey;
    prevSourceKeyRef.current = activeVariant.sourceKey;
    const dispatchedRev = present.configRev;

    setIsProcessing(true);
    setProgress({
      stage: 'preprocess',
      percent: 6,
      label: 'Menyiapkan antrian worker...',
    });

    jobClientRef.current.schedule(
      {
        sourceKey: activeVariant.sourceKey,
        data: activeVariant.imageData.data,
        width: activeVariant.imageData.width,
        height: activeVariant.imageData.height,
        config,
        debounceMs: isNewSource ? 0 : 60,
      },
      {
        onProgress: (p) => setProgress(p),
        onSuccess: (vecResult) => {
          setResult(vecResult);
          setIsProcessing(false);
          setProgress(null);
          if (pendingUploadTraceRef.current) {
            pendingUploadTraceRef.current = false;
            const prefersReduced =
              typeof window !== 'undefined' &&
              window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
            if (!prefersReduced && vecResult.stats.outputShapes <= 300) {
              setTraceAnimationId((n) => n + 1);
            }
          }
          replacePresent((curr) => {
            if (
              curr.configRev !== dispatchedRev ||
              (!isNewSource && curr.docSyncedRev === dispatchedRev)
            ) {
              return curr;
            }
            return {
              ...curr,
              doc: createVectorDocumentFromResult(
                vecResult,
                curr.config,
                curr.doc?.canvasBackground ?? null
              ),
              docSyncedRev: dispatchedRev,
              hasManualDocEdits: false,
            };
          });
        },
        onError: (errMsg) => {
          setUploadError(errMsg);
          setIsProcessing(false);
          setProgress(null);
        },
        onCancelled: () => {
          // Newer job has already taken over
        },
      }
    );
  }, [activeVariant, config, present.configRev, present.docSyncedRev, replacePresent]);

  const handleFileUpload = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setUploadError(
        'Format berkas tidak didukung. Unggah gambar PNG, JPG, JPEG, atau WebP.'
      );
      return;
    }
    setUploadError(null);

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const img = new Image();
      img.onload = () => {
        // Preserve full natural image dimensions (zero silent truncation to 800px)
        const assessment = assessInputResolution(img.width, img.height);
        const hqVariant = renderScaledCanvasVariant(
          img,
          assessment.naturalWidth,
          assessment.naturalHeight
        );
        if (!hqVariant) return;

        const fastVariant = assessment.hasSeparateFastPreview
          ? renderScaledCanvasVariant(
              img,
              assessment.fastPreviewWidth,
              assessment.fastPreviewHeight
            )
          : null;

        // Compact AI Vision payload <= 1024px so Gemini analysis remains fast on multi-megapixel uploads
        const aiScale = Math.min(
          1,
          1024 / Math.max(assessment.naturalWidth, assessment.naturalHeight)
        );
        const aiThumbVariant =
          aiScale < 1
            ? renderScaledCanvasVariant(
                img,
                Math.max(8, Math.round(assessment.naturalWidth * aiScale)),
                Math.max(8, Math.round(assessment.naturalHeight * aiScale))
              )
            : null;

        const degradation = detectRasterDegradation(
          hqVariant.imageData.data,
          hqVariant.imageData.width,
          hqVariant.imageData.height
        );
        const recMode = degradation.recommendedMode ?? 'off';
        const autoRestore: boolean = false;

        pendingUploadTraceRef.current = true;
        setSource({
          highQuality: hqVariant,
          fastPreview: fastVariant,
          aiThumbnailDataUrl: aiThumbVariant?.dataUrl ?? hqVariant.dataUrl,
          assessment,
          sampleId: null,
          fileName: file.name,
        });
        // Keep full original dimensions active by default
        setResolutionMode('high_quality');
        const nextRev = ++nextConfigRevRef.current;
        reset({
          config: {
            ...config,
            corner_edit: undefined,
            geometry_edit: undefined,
            background: initialBackground(),
            curve_error_tolerance: autoRestore
              ? recMode === 'strong'
                ? 0.6
                : 0.5
              : DEFAULT_CONFIG.curve_error_tolerance,
            processing: {
              ...DEFAULT_CONFIG.processing,
              color_space: 'oklab',
              palette: [],
              restoration_mode: autoRestore ? recMode : 'off',
              palette_tolerance: autoRestore
                ? recMode === 'strong'
                  ? 30
                  : 26
                : DEFAULT_CONFIG.processing.palette_tolerance,
              shapes: {
                min_area_px: autoRestore
                  ? recMode === 'strong'
                    ? 5
                    : 2.5
                  : DEFAULT_CONFIG.processing.shapes.min_area_px,
              },
            },
          },
          doc: null,
          configRev: nextRev,
          docSyncedRev: 0,
        });
        setSelectedLayerId(null);
        setToolMode('select');
        setDegradedReport(
          degradation.shouldSuggestRestoration ? degradation : null
        );
        setAiAnalysis(null);
        setAiError(null);
      };
      img.onerror = () => {
        setUploadError('Gambar gagal dimuat. Pastikan berkas tidak rusak.');
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const handleAddPaletteRule = (ruleInput: Omit<PaletteRule, 'id'>) => {
    setConfig((prev) => {
      const filtered = prev.processing.palette.filter(
        (r) => r.sourceHex !== ruleInput.sourceHex
      );
      if (ruleInput.action === 'keep' && !ruleInput.locked) {
        return {
          ...prev,
          processing: { ...prev.processing, palette: filtered },
        };
      }
      const nextRule: PaletteRule = {
        ...ruleInput,
        id: `${ruleInput.sourceHex}-${Date.now()}`,
      };
      return {
        ...prev,
        processing: {
          ...prev.processing,
          palette: [...filtered, nextRule],
        },
      };
    });
  };

  const handleRemovePaletteRule = (id: string) => {
    setConfig((prev) => ({
      ...prev,
      processing: {
        ...prev.processing,
        palette: prev.processing.palette.filter((r) => r.id !== id),
      },
    }));
  };

  const handleRunMlInference = async () => {
    if (!source?.aiThumbnailDataUrl) return;
    setMlLoading(true);
    try {
      const guidance = await runMlSegmentAnalysis(source.aiThumbnailDataUrl);
      setMlGuidance(guidance);
    } finally {
      setMlLoading(false);
    }
  };

  const handleApplyMlRestoration = (
    mode: VectorizerConfig['processing']['restoration_mode']
  ) => {
    setConfig((prev) => applyRestorationMode(prev, mode));
  };

  const handleRunAIAnalysis = async () => {
    if (!source || !activeVariant || !result) return;
    setAiLoading(true);
    setAiError(null);

    const degradationInfo = detectRasterDegradation(
      activeVariant.imageData.data,
      activeVariant.imageData.width,
      activeVariant.imageData.height
    );

    try {
      const response = await fetch('/api/ai/analyze', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          imageBase64: source.aiThumbnailDataUrl,
          mimeType: 'image/png',
          currentStats: {
            width: result.stats.width,
            height: result.stats.height,
            detectedColors: result.stats.detectedColors,
            outputShapes: result.stats.outputShapes,
            planarEdges: result.stats.planarEdges,
            parameterizedCount: result.stats.parameterizedCount,
          },
          paletteHexes: result.palette.map((p) => p.hex),
          degradationInfo,
        }),
      });

      const rawText = await response.text();
      let payload: { analysis?: AIAnalysisResult; error?: string } | null = null;
      try {
        payload = JSON.parse(rawText) as {
          analysis?: AIAnalysisResult;
          error?: string;
        };
      } catch {
        if (rawText.trim().startsWith('<')) {
          if (response.status === 403) {
            throw new Error(
              'Akses endpoint AI diblokir oleh proxy pratinjau (HTTP 403 HTML). Buka pratinjau di tab browser baru atau periksa kunci GEMINI_API_KEY pada panel Settings > Secrets AI Studio.'
            );
          }
          throw new Error(
            `Server AI mengembalikan respons HTML non-JSON (HTTP ${response.status}). Pastikan layanan backend aktif atau muat ulang pratinjau.`
          );
        }
        throw new Error(
          `Respons server AI tidak valid (HTTP ${response.status}).`
        );
      }

      if (!response.ok) {
        throw new Error(
          payload?.error ||
            `Gagal menjalankan analisis AI (HTTP ${response.status}).`
        );
      }
      setAiAnalysis(payload.analysis as AIAnalysisResult);
    } catch (err: unknown) {
      setAiError(
        err instanceof Error
          ? err.message
          : 'Terjadi kesalahan saat menghubungi server AI.'
      );
    } finally {
      setAiLoading(false);
    }
  };

  const handleApplyAIRecommendation = (
    rec: AIAnalysisResult,
    alsoRemoveBg = false
  ) => {
    const r = rec.recommendedConfig;
    const allowedCurves = getAllowedCurvesForPreset(r.curve_preset);

    setConfig((prev) => {
      let nextPalette = prev.processing.palette;
      if (
        alsoRemoveBg &&
        rec.backgroundRecommendation.shouldRemove &&
        rec.backgroundRecommendation.targetHex
      ) {
        const fullHex = normalizeArgbHex(rec.backgroundRecommendation.targetHex);
        nextPalette = [
          ...nextPalette.filter((rule) => rule.sourceHex !== fullHex),
          {
            id: `${fullHex}-${Date.now()}`,
            sourceHex: fullHex,
            targetHex: '#00000000',
            locked: false,
            action: 'transparent',
          },
        ];
      }

      return {
        ...prev,
        curve_error_tolerance: Math.max(
          0.2,
          Math.min(1.5, r.curve_error_tolerance ?? prev.curve_error_tolerance)
        ),
        processing: {
          ...prev.processing,
          max_colors: Math.max(0, Math.min(256, r.max_colors)),
          palette_tolerance: Math.max(
            2,
            Math.min(96, r.palette_tolerance ?? prev.processing.palette_tolerance)
          ),
          restoration_mode: r.restoration_mode ?? prev.processing.restoration_mode,
          restoration_backup: undefined,
          detail_level: 'custom',
          palette: nextPalette,
          shapes: {
            min_area_px: Math.max(0, r.min_area_px),
          },
        },
        output: {
          ...prev.output,
          parameterized_shapes: {
            flatten: r.flatten_parameterized,
          },
          allowed_curves: allowedCurves,
          shape_stacking: r.shape_stacking,
          gap_filler: {
            ...prev.output.gap_filler,
            enabled: r.gap_filler_enabled,
          },
        },
      };
    });
  };

  const handleRemoveRecommendedBg = (hex: string) => {
    const fullHex = normalizeArgbHex(hex);
    handleAddPaletteRule({
      sourceHex: fullHex,
      targetHex: '#00000000',
      locked: false,
      action: 'transparent',
    });
  };

  // The banner starts gently ('light'); the strong preset is an explicit step up.
  const handleApplyLightRestoration = () => {
    setConfig((prev) => applyRestorationMode(prev, 'light'));
  };

  const handleApplyRestorationPreset = () => {
    setConfig(applyStrongRestorationPreset);
  };

  const [autoRemoveBg, setAutoRemoveBg] = useState(readAutoRemoveBg);

  const handleChangeAutoRemoveBg = (value: boolean) => {
    setAutoRemoveBg(value);
    try {
      localStorage.setItem(AUTO_REMOVE_KEY, value ? '1' : '0');
    } catch {
      // private mode: the choice simply lasts for this visit
    }
  };

  const changeBackground = (next: BackgroundEdit) => {
    if (
      present.hasManualDocEdits &&
      !window.confirm('Editan manual pada node/layer akan hilang. Lanjutkan?')
    ) {
      return;
    }
    setConfig((prev) => ({ ...prev, background: next }));
  };

  const changePalette = (rules: PaletteRule[], maxColors: number) => {
    if (
      present.hasManualDocEdits &&
      !window.confirm('Editan manual pada node/layer akan hilang. Lanjutkan?')
    ) {
      return;
    }
    setConfig((prev) => ({
      ...prev,
      processing: { ...prev.processing, palette: rules, max_colors: maxColors },
    }));
  };

  const changeGeometryEdit = (next: GeometryEditSettings) => {
    if (
      present.hasManualDocEdits &&
      !window.confirm('Editan manual pada node/layer akan hilang. Lanjutkan?')
    ) {
      return;
    }
    setConfig((prev) => ({ ...prev, geometry_edit: next }));
  };

  const handlePickBackground = (pt: Point2D) => {
    if (!doc) return;
    const edit = config.background ?? EMPTY_BACKGROUND;
    changeBackground(toggleBackgroundAt(doc.layers, edit, pt));
  };

  const formatHistoryError = (err: unknown, fallback: string): string => {
    const raw = err instanceof Error ? err.message : String(err);
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      return parsed.error ?? fallback;
    } catch {
      return raw || fallback;
    }
  };

  const handleSignIn = async () => {
    setHistoryError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      setHistoryError(
        formatHistoryError(err, 'Gagal masuk dengan akun Google.')
      );
    }
  };

  const handleSignOut = async () => {
    try {
      await signOut(auth);
      setHistoryItems([]);
      setHistorySavedFeedback(null);
    } catch (err: unknown) {
      setHistoryError(formatHistoryError(err, 'Gagal keluar dari akun.'));
    }
  };

  const defaultHistoryTitle = useMemo(() => {
    if (source?.fileName) return source.fileName.replace(/\.[^.]+$/, '');
    if (source?.sampleId) {
      const match = SAMPLE_IMAGES.find((s) => s.id === source.sampleId);
      if (match) return match.name;
    }
    return 'Konversi Vektoris';
  }, [source?.fileName, source?.sampleId]);

  const handleSaveToHistory = async (customTitle?: string) => {
    if (!user?.uid) {
      setHistoryOpen(true);
      return;
    }
    if (!result) return;
    setHistorySaving(true);
    setHistoryError(null);
    setHistorySavedFeedback(null);
    try {
      const svgText = doc ? serializeDocumentToSvg(doc) : result.svg;
      const saved = await saveConversionHistory({
        ownerId: user.uid,
        title: customTitle?.trim() || defaultHistoryTitle,
        sourceType: source?.sampleId ? 'sample' : 'upload',
        sampleId: source?.sampleId ?? null,
        result,
        config,
        svgText,
        canvasBackground: doc?.canvasBackground ?? null,
      });
      setHistoryItems((prev) => [saved, ...prev]);
      setHistorySavedFeedback(
        saved.svgTruncated
          ? 'Parameter tersimpan ke cloud (SVG terlalu besar untuk snapshot).'
          : 'Tersimpan ke Riwayat Cloud.'
      );
      setTimeout(() => setHistorySavedFeedback(null), 3200);
    } catch (err: unknown) {
      setHistoryError(
        formatHistoryError(err, 'Gagal menyimpan konversi ke cloud.')
      );
      setHistoryOpen(true);
    } finally {
      setHistorySaving(false);
    }
  };

  const handleRenameHistoryItem = async (id: string, nextTitle: string) => {
    setHistoryError(null);
    try {
      await renameConversionHistory(id, nextTitle);
      setHistoryItems((prev) =>
        prev.map((item) =>
          item.id === id
            ? { ...item, title: nextTitle, updatedAtMs: Date.now() }
            : item
        )
      );
    } catch (err: unknown) {
      setHistoryError(formatHistoryError(err, 'Gagal mengganti nama riwayat.'));
    }
  };

  const handleDeleteHistoryItem = async (id: string) => {
    setHistoryError(null);
    try {
      await deleteConversionHistory(id);
      setHistoryItems((prev) => prev.filter((item) => item.id !== id));
    } catch (err: unknown) {
      setHistoryError(formatHistoryError(err, 'Gagal menghapus riwayat.'));
    }
  };

  const handleLoadHistoryItem = (item: SavedConversionRecord) => {
    const restoredConfig = restoreConfigFromSnapshot(
      item.configSnapshot,
      item.colorMode
    );

    if (item.sourceType === 'sample') {
      const sample =
        SAMPLE_IMAGES.find((s) => s.id === item.sampleId) ?? SAMPLE_IMAGES[0];
      loadSample(sample, restoredConfig);
      return;
    }

    if (item.svgTruncated || !item.svgContent) {
      setUploadError(
        'Snapshot SVG untuk riwayat ini melebihi batas penyimpanan cloud. Hanya konfigurasi parameter yang dipulihkan.'
      );
      setConfig(restoredConfig);
      return;
    }

    const hydrated = hydrateVectorDocumentFromSvg(
      item.svgContent,
      restoredConfig,
      item.canvasBackground || null,
      { width: item.width, height: item.height }
    );
    const w = hydrated.doc.width;
    const h = hydrated.doc.height;
    const assessment = assessInputResolution(w, h);
    const svgDataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      item.svgContent
    )}`;
    const placeholderData = new ImageData(w, h);
    const historySourceKey = `history-${item.id}`;
    prevSourceKeyRef.current = historySourceKey;

    setSource({
      highQuality: {
        imageData: placeholderData,
        dataUrl: svgDataUrl,
        sourceKey: historySourceKey,
      },
      fastPreview: null,
      aiThumbnailDataUrl: svgDataUrl,
      assessment,
      sampleId: null,
      fileName: `${item.title}.svg`,
    });
    setResolutionMode('high_quality');

    const nextRev = ++nextConfigRevRef.current;
    reset({
      config: restoredConfig,
      doc: hydrated.doc,
      configRev: nextRev,
      docSyncedRev: nextRev,
    });
    setResult(hydrated.result);
    setIsProcessing(false);
    setProgress(null);
    setSelectedLayerId(null);
    setToolMode('select');
    setDegradedReport(null);
    setAiAnalysis(null);
    setAiError(null);
    setUploadError(null);

    // Asynchronously rasterize the SVG onto an offscreen canvas so subsequent slider tweaks can re-vectorize
    const img = new Image();
    img.onload = () => {
      const variant = renderScaledCanvasVariant(img, w, h);
      if (!variant) return;
      setSource((curr) =>
        curr && curr.highQuality.sourceKey === historySourceKey
          ? {
              ...curr,
              highQuality: {
                ...variant,
                sourceKey: historySourceKey,
              },
              aiThumbnailDataUrl: variant.dataUrl,
            }
          : curr
      );
    };
    img.src = svgDataUrl;
  };

  // Derive valid selected layer ID so deleted/absent IDs never linger
  const activeSelectedLayerId = useMemo(
    () =>
      doc && selectedLayerId && doc.layers.some((l) => l.id === selectedLayerId)
        ? selectedLayerId
        : null,
    [doc, selectedLayerId]
  );

  // Interactive VectorDocument mutators recorded into unified history stack
  const updateDoc = useCallback(
    (mutator: (d: VectorDocument) => VectorDocument) => {
      commit((prev) =>
        prev.doc
          ? { ...prev, doc: mutator(prev.doc), hasManualDocEdits: true }
          : prev
      );
    },
    [commit]
  );

  const handleToggleLayerVisibility = useCallback(
    (layerId: string) => updateDoc((d) => toggleLayerVisibility(d, layerId)),
    [updateDoc]
  );

  const handleToggleLayerLock = useCallback(
    (layerId: string) => updateDoc((d) => toggleLayerLock(d, layerId)),
    [updateDoc]
  );

  const handleMoveLayerOrder = useCallback(
    (layerId: string, dir: 'up' | 'down') =>
      updateDoc((d) => moveLayerOrder(d, layerId, dir)),
    [updateDoc]
  );

  const handleUpdateLayerColor = useCallback(
    (layerId: string, hex: string) =>
      updateDoc((d) => updateLayerColor(d, layerId, hex)),
    [updateDoc]
  );

  const handleDeleteLayer = useCallback(
    (layerId: string) => {
      updateDoc((d) => deleteLayer(d, layerId));
      setSelectedLayerId((curr) => (curr === layerId ? null : curr));
    },
    [updateDoc]
  );

  const handleApplyDocTransform = useCallback(
    (
      updater: (doc: VectorDocument) => VectorDocument,
      nextSelectedId?: string | null
    ) => {
      updateDoc(updater);
      if (nextSelectedId !== undefined) {
        setSelectedLayerId(nextSelectedId);
      }
    },
    [updateDoc]
  );

  const handleDeleteSelected = useCallback(() => {
    if (!activeSelectedLayerId) return;
    handleDeleteLayer(activeSelectedLayerId);
  }, [activeSelectedLayerId, handleDeleteLayer]);

  const handleChangeCanvasBackground = useCallback(
    (hex: string | null) => updateDoc((d) => setCanvasBackground(d, hex)),
    [updateDoc]
  );

  const handleBeginNodeDrag = useCallback(() => {
    dragBaselineRef.current = present;
  }, [present]);

  const handleMoveNode = useCallback(
    (
      layerId: string,
      loopIndex: number,
      segIndex: number,
      role: NodeHandleRole,
      nextPos: Point2D
    ) => {
      replacePresent((prev) =>
        prev.doc
          ? {
              ...prev,
              hasManualDocEdits: true,
              doc: moveLayerNode(
                prev.doc,
                layerId,
                loopIndex,
                segIndex,
                role,
                nextPos
              ),
            }
          : prev
      );
    },
    [replacePresent]
  );

  const handleEndNodeDrag = useCallback(() => {
    if (dragBaselineRef.current) {
      commitFromBaseline(dragBaselineRef.current);
      dragBaselineRef.current = null;
    }
  }, [commitFromBaseline]);

  // Global corner editing helpers (reusing stage4 cache & protecting manual doc edits)
  const cornerMarkers = useMemo<CornerMarker[]>(() => {
    if (inspectorTab !== 'sudut' || !result) return [];
    const baseEdges = result.baseEdges ?? result.edges;
    const img = activeVariant?.imageData;
    return listCornerMarkersFromEdges(
      baseEdges,
      config.corner_edit,
      img ? { width: img.width, height: img.height } : undefined
    );
  }, [inspectorTab, result, config.corner_edit, activeVariant]);

  const applyCornerEditCommitted = useCallback(
    (next: CornerEditSettings | undefined) => {
      commit((prev) => {
        const nextRev = ++nextConfigRevRef.current;
        return {
          ...prev,
          config: { ...prev.config, corner_edit: next },
          configRev: nextRev,
          hasManualDocEdits: false,
        };
      });
    },
    [commit]
  );

  const requestCornerEdit = useCallback(
    (next: CornerEditSettings | undefined) => {
      if (present.hasManualDocEdits) {
        pendingCornerEditRef.current = next;
        setCornerConfirmOpen(true);
        return;
      }
      applyCornerEditCommitted(next);
    },
    [present.hasManualDocEdits, applyCornerEditCommitted]
  );

  const handleBeginCornerDrag = useCallback(() => {
    if (present.hasManualDocEdits) return;
    cornerDragBaselineRef.current = present;
  }, [present]);

  const handlePreviewCornerEdit = useCallback(
    (next: CornerEditSettings) => {
      if (present.hasManualDocEdits) {
        pendingCornerEditRef.current = next;
        setCornerConfirmOpen(true);
        return;
      }
      replacePresent((prev) => {
        const nextRev = ++nextConfigRevRef.current;
        return {
          ...prev,
          config: { ...prev.config, corner_edit: next },
          configRev: nextRev,
        };
      });
    },
    [present.hasManualDocEdits, replacePresent]
  );

  const handleEndCornerDrag = useCallback(() => {
    if (cornerDragBaselineRef.current) {
      commitFromBaseline(cornerDragBaselineRef.current);
      cornerDragBaselineRef.current = null;
    }
  }, [commitFromBaseline]);

  const getBaseCornerSettings = useCallback((): CornerEditSettings => {
    const c = config.corner_edit;
    return c
      ? {
          mode: c.mode ?? 'auto',
          sharpCount: c.sharpCount ?? null,
          radiusMode: c.radiusMode ?? 'default',
          relative: c.relative ?? 0,
          manual: [...(c.manual ?? [])],
        }
      : { ...DEFAULT_CORNER_EDIT, manual: [] };
  }, [config.corner_edit]);

  const handleToggleCornerType = useCallback(
    (marker: CornerMarker) => {
      const curr = getBaseCornerSettings();
      const nextType = marker.type === 'sharp' ? 'rounded' : 'sharp';
      const filtered = curr.manual.filter(
        (m) => Math.hypot(m.x - marker.x, m.y - marker.y) > 1.5
      );
      filtered.push({
        x: marker.x,
        y: marker.y,
        type: nextType,
      });
      requestCornerEdit({ ...curr, manual: filtered });
    },
    [getBaseCornerSettings, requestCornerEdit]
  );

  const handleResetCorner = useCallback(
    (marker: CornerMarker) => {
      const curr = getBaseCornerSettings();
      const filtered = curr.manual.filter(
        (m) => Math.hypot(m.x - marker.x, m.y - marker.y) > 1.5
      );
      requestCornerEdit({ ...curr, manual: filtered });
    },
    [getBaseCornerSettings, requestCornerEdit]
  );

  const handleCommitCornerRadius = useCallback(
    (marker: CornerMarker, radius: number) => {
      const curr = getBaseCornerSettings();
      const filtered = curr.manual.filter(
        (m) => Math.hypot(m.x - marker.x, m.y - marker.y) > 1.5
      );
      filtered.push({
        x: marker.x,
        y: marker.y,
        type: 'rounded',
        radius: Math.max(0, Math.min(marker.maxRadius, radius)),
      });
      requestCornerEdit({ ...curr, manual: filtered });
    },
    [getBaseCornerSettings, requestCornerEdit]
  );

  const handleResetAllCorners = useCallback(() => {
    requestCornerEdit(undefined);
  }, [requestCornerEdit]);

  const handleConfirmCornerRebuild = useCallback(() => {
    const pending = pendingCornerEditRef.current;
    pendingCornerEditRef.current = null;
    setCornerConfirmOpen(false);
    applyCornerEditCommitted(pending ?? undefined);
  }, [applyCornerEditCommitted]);

  const handleCancelCornerRebuild = useCallback(() => {
    pendingCornerEditRef.current = null;
    cornerDragBaselineRef.current = null;
    setCornerConfirmOpen(false);
  }, []);

  // Global keyboard shortcuts: Undo (Ctrl/Cmd+Z), Redo (Ctrl/Cmd+Shift+Z / Ctrl+Y), Delete selected layer
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
        return;
      }
      if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        activeSelectedLayerId
      ) {
        e.preventDefault();
        handleDeleteSelected();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeSelectedLayerId, handleDeleteSelected, redo, undo]);

  const activeDims = source
    ? getDimensionsForResolutionMode(source.assessment, resolutionMode)
    : null;

  const palettePanelNode = (
    <PalettePanel
      embedded={!isDesktop}
      activeSampleId={source?.sampleId ?? null}
      uploadedFileName={source?.fileName ?? null}
      onSelectSample={loadSample}
      onTriggerUpload={() => fileInputRef.current?.click()}
      palette={result?.palette ?? []}
      paletteRules={config.processing.palette}
      paletteTolerance={config.processing.palette_tolerance}
      gapFillerColors={result?.gapFillerColors ?? []}
      onChangeTolerance={(val) =>
        setConfig((prev) => ({
          ...prev,
          processing: { ...prev.processing, palette_tolerance: val },
        }))
      }
      onAddPaletteRule={handleAddPaletteRule}
      onRemovePaletteRule={handleRemovePaletteRule}
    />
  );

  return (
    <div
      className="min-h-screen flex flex-col bg-app text-ink relative pb-[calc(56px+env(safe-area-inset-bottom))] md:pb-0"
      onDragEnter={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          dragDepthRef.current += 1;
          setIsDraggingFile(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          dragDepthRef.current -= 1;
          if (dragDepthRef.current <= 0) {
            dragDepthRef.current = 0;
            setIsDraggingFile(false);
          }
        }
      }}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        dragDepthRef.current = 0;
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file) handleFileUpload(file);
      }}
    >
      {isDraggingFile && (
        <div
          aria-live="polite"
          className="fixed inset-0 z-50 pointer-events-none bg-app/75 flex items-center justify-center p-6"
        >
          <div className="max-w-md w-full bg-surface-1 border-2 border-dashed border-path rounded-xl p-8 text-center shadow-[0_12px_32px_rgb(0_0_0/0.45)] space-y-3">
            <div className="w-12 h-12 rounded-xl bg-surface-2 border border-hairline text-primary-text flex items-center justify-center mx-auto">
              <Upload className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="text-base font-semibold text-ink">
              Lepaskan Gambar untuk Vektorisasi
            </div>
            <p className="text-xs text-ink-muted">
              Mendukung PNG, JPG, JPEG, dan WebP pada dimensi resolusi penuh.
            </p>
          </div>
        </div>
      )}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        aria-label="Pilih berkas gambar raster"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) handleFileUpload(file);
          e.target.value = '';
        }}
      />

      <TopBar
        onTriggerUpload={() => fileInputRef.current?.click()}
        onOpenHistory={() => setHistoryOpen(true)}
        onOpenAbout={() => setIsAboutOpen(true)}
        historyCount={historyItems.length}
        userDisplayName={user?.displayName ?? user?.email ?? null}
        isSignedIn={Boolean(user)}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
      />

      <main className="flex-1">
        {/* Interactive Vectorization Studio */}
        <section
          id="studio"
          className="max-w-[1440px] lg:max-w-none mx-auto px-4 sm:px-6 lg:px-3 pt-3 pb-6 lg:pb-3 lg:h-[calc(100dvh-52px)] lg:flex lg:flex-col"
        >
          <h1 className="sr-only">Naysoft Tracing Vectori</h1>
          {result && (
            <div className="mb-2 flex items-center justify-end gap-3 shrink-0 flex-wrap text-xs text-ink-subtle">
              <span>Simetri: {result.stats.symmetrySummary}</span>
            </div>
          )}

          {uploadError && (
            <div
              role="alert"
              className="mb-3 px-4 py-2.5 rounded-lg bg-surface-2 border border-danger/40 text-xs text-danger shrink-0"
            >
              {uploadError}
            </div>
          )}

          {/* Resolution Policy & Large Image Memory Warning */}
          {source?.assessment.hasSeparateFastPreview && (
            <div
              className={`mb-3 px-4 py-2.5 rounded-lg bg-surface-2 border flex flex-wrap items-center justify-between gap-3 text-xs shrink-0 ${
                source.assessment.isVeryLargeImage
                  ? 'border-warning/40 text-ink'
                  : 'border-hairline text-ink'
              }`}
            >
              <div className="space-y-0.5">
                <div className="font-medium">
                  Resolusi Input Aktif: {activeDims?.width}×{activeDims?.height} px
                  <span className="font-normal text-ink-muted">
                    {' '}
                    (Asli: {source.assessment.naturalWidth}×
                    {source.assessment.naturalHeight} px · ~
                    {source.assessment.estimatedMemoryMb} MB)
                  </span>
                </div>
                {source.assessment.memoryWarning && (
                  <div className="text-xs text-warning">
                    {source.assessment.memoryWarning}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-1 p-1 bg-surface-1 border border-hairline rounded-lg shrink-0">
                <button
                  type="button"
                  onClick={() => setResolutionMode('fast_preview')}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                    resolutionMode === 'fast_preview'
                      ? 'bg-surface-3 text-ink border border-hairline-strong'
                      : 'text-ink-muted hover:text-ink border border-transparent'
                  }`}
                >
                  Fast Preview ({source.assessment.fastPreviewWidth}×
                  {source.assessment.fastPreviewHeight})
                </button>
                <button
                  type="button"
                  onClick={() => setResolutionMode('high_quality')}
                  className={`px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                    resolutionMode === 'high_quality'
                      ? 'bg-primary text-white border border-primary'
                      : 'text-ink-muted hover:text-ink border border-transparent'
                  }`}
                >
                  High Quality ({source.assessment.naturalWidth}×
                  {source.assessment.naturalHeight})
                </button>
              </div>
            </div>
          )}

          {degradedReport &&
            config.processing.restoration_mode === 'off' && (
              <div className="mb-3 px-4 py-2.5 rounded-lg bg-surface-2 border border-warning/40 flex flex-wrap items-center justify-between gap-3 text-xs text-ink shrink-0">
                <span>
                  Gambar terdeteksi{' '}
                  {degradedReport.isLowRes
                    ? 'beresolusi rendah (pecah/kotak-kotak)'
                    : degradedReport.hasAliasing
                      ? 'memiliki tepi bergerigi atau artefak kompresi'
                      : 'memiliki noise atau artefak kompresi'}
                  . Aktifkan pemulihan untuk menghaluskan tepi sebelum
                  vektorisasi.
                </span>
                <button
                  type="button"
                  onClick={handleApplyLightRestoration}
                  className="px-3 py-1.5 rounded-lg bg-surface-3 border border-warning/60 hover:bg-warning/15 text-warning font-medium cursor-pointer shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
                >
                  Atasi Gambar Pecah
                </button>
              </div>
            )}

          {degradedReport &&
            config.processing.restoration_mode !== 'off' && (
              <div className="mb-3 px-4 py-2 rounded-lg bg-surface-2 border border-primary/40 flex flex-wrap items-center justify-between gap-3 text-xs text-ink shrink-0">
                <span>
                  Pemulihan tepi otomatis aktif (
                  <span className="font-semibold text-primary-text">
                    {config.processing.restoration_mode === 'strong'
                      ? 'Kuat'
                      : 'Ringan'}
                  </span>
                  ) untuk meredam tepi bergerigi &amp; artefak JPEG.
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  {config.processing.restoration_mode !== 'strong' && (
                    <button
                      type="button"
                      onClick={handleApplyRestorationPreset}
                      className="px-2.5 py-1 rounded-lg bg-primary hover:bg-primary-hover text-white font-medium cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
                    >
                      Tingkatkan ke Kuat
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setConfig((prev) => applyRestorationMode(prev, 'off'))
                    }
                    className="px-2.5 py-1 rounded-lg bg-surface-1 border border-hairline-strong hover:bg-surface-3 text-ink font-medium cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
                  >
                    Mode Normal
                  </button>
                </div>
              </div>
            )}

          <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_300px] lg:grid-cols-[272px_minmax(0,1fr)_320px] gap-4 lg:gap-3 lg:flex-1 lg:min-h-0 items-stretch">
            {isDesktop && (
              <div className="lg:min-h-0 lg:overflow-y-auto">
                {palettePanelNode}
              </div>
            )}

            <div className="min-w-0 lg:min-h-0 lg:overflow-y-auto">
            <VectorViewport
              rasterDataUrl={activeVariant?.dataUrl ?? null}
              result={result}
              doc={doc}
              isProcessing={isProcessing}
              progress={progress}
              viewMode={viewMode}
              onChangeViewMode={setViewMode}
              selectedLayerId={activeSelectedLayerId}
              toolMode={toolMode}
              canUndo={canUndo}
              canRedo={canRedo}
              onSelectLayer={setSelectedLayerId}
              onChangeToolMode={setToolMode}
              onUndo={undo}
              onRedo={redo}
              onDeleteSelected={handleDeleteSelected}
              onBeginNodeDrag={handleBeginNodeDrag}
              onMoveNode={handleMoveNode}
              onEndNodeDrag={handleEndNodeDrag}
              onChangeCanvasBackground={handleChangeCanvasBackground}
              cornerModeActive={inspectorTab === 'sudut'}
              backgroundModeActive={inspectorTab === 'latar'}
              backgroundEdit={config.background}
              onPickBackground={handlePickBackground}
              cornerMarkers={cornerMarkers}
              onToggleCornerType={handleToggleCornerType}
              onResetCorner={handleResetCorner}
              onCommitCornerRadius={handleCommitCornerRadius}
              geometryModeActive={inspectorTab === 'geometri'}
              geometrySection={geometrySection}
              geometryReport={result?.geometryReport}
              geometryEdit={config.geometry_edit}
              pathTraceTrigger={traceAnimationId}
            />
            </div>

            {mobileSheetOpen && (
              <div
                aria-hidden="true"
                onClick={closeMobileSheet}
                className="md:hidden fixed inset-0 z-30 bg-black/60"
              />
            )}

            <div
              className={`${
                mobileSheetOpen
                  ? `fixed inset-x-0 bottom-[calc(56px+env(safe-area-inset-bottom))] z-40 max-h-[60dvh] overflow-y-auto shadow-[0_12px_32px_rgb(0_0_0/0.45)] rounded-t-xl ${
                      mobileSheetClosing ? 'surface-exit' : 'surface-enter'
                    }`
                  : 'hidden'
              } md:block md:static md:z-auto md:max-h-none md:shadow-none md:rounded-none md:min-w-0 lg:min-h-0 lg:overflow-y-auto`}
            >
            <InspectorPanel
              config={config}
              onChangeConfig={setConfig}
              result={result}
              doc={doc}
              selectedLayerId={activeSelectedLayerId}
              toolMode={toolMode}
              onSelectLayer={setSelectedLayerId}
              onChangeToolMode={setToolMode}
              onToggleLayerVisibility={handleToggleLayerVisibility}
              onToggleLayerLock={handleToggleLayerLock}
              onMoveLayerOrder={handleMoveLayerOrder}
              onUpdateLayerColor={handleUpdateLayerColor}
              onDeleteLayer={handleDeleteLayer}
              onApplyDocTransform={handleApplyDocTransform}
              aiAnalysis={aiAnalysis}
              aiLoading={aiLoading}
              aiError={aiError}
              onRunAIAnalysis={handleRunAIAnalysis}
              onApplyAIRecommendation={handleApplyAIRecommendation}
              onRemoveRecommendedBg={handleRemoveRecommendedBg}
              mlStatus={mlStatus}
              mlGuidance={mlGuidance}
              mlLoading={mlLoading}
              onRunMlInference={handleRunMlInference}
              onApplyMlRestoration={handleApplyMlRestoration}
              palettePanel={!isDesktop ? palettePanelNode : undefined}
              onCloseMobileSheet={mobileSheetOpen ? closeMobileSheet : undefined}
              paletteCount={result?.palette.filter((p) => !p.isTransparent && !p.isGapFillerColor).length}
              geometryCount={
                result?.geometryReport
                  ? result.geometryReport.symmetryCount +
                    result.geometryReport.repeatedGroups.length +
                    result.geometryReport.primitives.length
                  : undefined
              }
              toolPanel={
                inspectorTab === 'palet' ? (
                <ColorToolPanel
                  palette={result?.palette ?? []}
                  rules={config.processing.palette}
                  maxColors={config.processing.max_colors}
                  canUndo={canUndo}
                  canRedo={canRedo}
                  onBack={() => setInspectorTab('parameters')}
                  onChange={changePalette}
                  onUndo={undo}
                  onRedo={redo}
                />
                ) : inspectorTab === 'geometri' ? (
                <GeometryPanel
                  section={geometrySection}
                  onChangeSection={setGeometrySection}
                  settings={config.geometry_edit}
                  symmetryReport={result?.symmetryReport}
                  geometryReport={result?.geometryReport}
                  canUndo={canUndo}
                  canRedo={canRedo}
                  onBack={() => setInspectorTab('parameters')}
                  onChange={changeGeometryEdit}
                  onUndo={undo}
                  onRedo={redo}
                />
                ) : (
                <BackgroundPanel
                  edit={config.background ?? EMPTY_BACKGROUND}
                  autoRemove={autoRemoveBg}
                  canUndo={canUndo}
                  canRedo={canRedo}
                  onBack={() => setInspectorTab('parameters')}
                  onChange={changeBackground}
                  onChangeAutoRemove={handleChangeAutoRemoveBg}
                  onUndo={undo}
                  onRedo={redo}
                />
                )
              }
              onSaveToHistory={() => void handleSaveToHistory()}
              savingHistory={historySaving}
              historySavedFeedback={historySavedFeedback}
              activeTab={inspectorTab}
              onChangeActiveTab={setInspectorTab}
              cornerMarkers={cornerMarkers}
              onChangeCornerEdit={requestCornerEdit}
              onBeginCornerDrag={handleBeginCornerDrag}
              onPreviewCornerEdit={handlePreviewCornerEdit}
              onEndCornerDrag={handleEndCornerDrag}
              onResetCornerEdit={handleResetAllCorners}
            />
            </div>
          </div>

          {/* Mobile fixed bottom navigation bar (<768px) */}
          <nav
            aria-label="Navigasi panel seluler"
            className="md:hidden fixed inset-x-0 bottom-0 z-40 bg-surface-1 border-t border-hairline pb-[env(safe-area-inset-bottom)]"
          >
            <div className="grid grid-cols-4">
              {(
                [
                  { id: 'warna', label: 'Warna', icon: Palette },
                  { id: 'parameters', label: 'Atur', icon: Sliders },
                  { id: 'layers', label: 'Layer', icon: Layers },
                  { id: 'export', label: 'Ekspor', icon: Download },
                ] as const
              ).map(({ id, label, icon: Icon }) => {
                const isActive =
                  mobileSheetOpen &&
                  !mobileSheetClosing &&
                  (id === 'parameters'
                    ? inspectorTab === 'parameters' ||
                      inspectorTab === 'sudut' ||
                      inspectorTab === 'latar' ||
                      inspectorTab === 'palet' ||
                      inspectorTab === 'geometri' ||
                      inspectorTab === 'ai'
                    : inspectorTab === id);
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => handleMobileTabClick(id)}
                    className={`flex flex-col items-center justify-center gap-0.5 h-14 min-h-[44px] text-xs font-medium transition-colors cursor-pointer ${
                      isActive
                        ? 'text-ink bg-surface-2 border-t-2 border-t-path'
                        : 'text-ink-muted hover:text-ink border-t-2 border-t-transparent'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </nav>
        </section>

        <HistoryDrawer
          open={historyOpen}
          onClose={() => setHistoryOpen(false)}
          userUid={user?.uid ?? null}
          userName={user?.displayName ?? user?.email ?? null}
          authReady={authReady}
          items={historyItems}
          loading={historyLoading}
          saving={historySaving}
          error={historyError}
          canSaveCurrent={Boolean(result)}
          defaultTitle={defaultHistoryTitle}
          onSignIn={() => void handleSignIn()}
          onSaveCurrent={(title) => void handleSaveToHistory(title)}
          onLoadItem={handleLoadHistoryItem}
          onRenameItem={(id, title) => void handleRenameHistoryItem(id, title)}
          onDeleteItem={(id) => void handleDeleteHistoryItem(id)}
        />

        {/* Full Technical Description & Engine Architecture */}
        <div className="bg-surface-1 border-t border-hairline">
          <ArchitectureDocs />
        </div>
      </main>

      <AboutModal
        isOpen={isAboutOpen}
        onClose={() => setIsAboutOpen(false)}
      />

      {cornerConfirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="corner-rebuild-title"
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-surface-1 border border-hairline rounded-xl shadow-[0_12px_32px_rgb(0_0_0/0.45)] p-5 space-y-4">
            <div className="space-y-1.5">
              <h2
                id="corner-rebuild-title"
                className="text-sm font-semibold text-ink"
              >
                Bangun ulang dokumen?
              </h2>
              <p className="text-xs text-ink-muted leading-relaxed">
                Anda sudah melakukan editan manual pada node atau layer. Mengubah
                pengaturan sudut global akan membangun ulang dokumen dan mengganti
                editan manual tersebut.
              </p>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={handleCancelCornerRebuild}
                className="px-3 py-1.5 rounded-lg border border-hairline-strong bg-surface-2 hover:bg-surface-3 text-xs font-medium text-ink cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleConfirmCornerRebuild}
                className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-xs font-medium text-white cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
              >
                Terapkan &amp; Bangun Ulang
              </button>
            </div>
          </div>
        </div>
      )}

      <footer className="border-t border-hairline bg-app py-6">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-ink-subtle">
          <span>Naysoft Tracing Vectori</span>
          <div className="flex items-center gap-5">
            <a href="#studio" className="hover:text-ink">
              Studio
            </a>
            <a href="#arsitektur" className="hover:text-ink">
              Arsitektur
            </a>
            <a href="#spesifikasi" className="hover:text-ink">
              Spesifikasi
            </a>
            <button
              type="button"
              onClick={() => setIsAboutOpen(true)}
              className="hover:text-ink cursor-pointer"
            >
              About
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
