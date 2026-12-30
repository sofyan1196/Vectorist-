import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import { AlertTriangle, Check, Copy, Download, ExternalLink, Layers, Palette, Sliders, Upload, X } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AboutModal } from './components/AboutModal';
import { AccountWorkspace } from './components/AccountWorkspace';
import { AiPhotoWorkspace } from './components/AiPhotoWorkspace';
import { ArchitectureDocs } from './components/ArchitectureDocs';
import { BatchWorkspace } from './components/BatchWorkspace';
import { BrandLogo } from './components/BrandLogo';
import { EditorToolMode } from './components/EditorCanvas';
import { HistoryDrawer } from './components/HistoryDrawer';
import { InspectorPanel, InspectorTab } from './components/InspectorPanel';
import { LandingShowcase } from './components/LandingShowcase';
import { LegalModal, LegalTab } from './components/LegalWorkspace';
import { OwnerWorkspace } from './components/OwnerWorkspace';
import { PalettePanel } from './components/PalettePanel';
import { PricingWorkspace } from './components/PricingWorkspace';
import {
  getSampleDisplayMeta,
  loadSampleAssetAsImageData,
} from './components/samplePresets';
import { Studio3DWorkspace } from './components/Studio3DWorkspace';
import { SubscriptionGate } from './components/SubscriptionGate';
import { UpscaleWorkspace } from './components/UpscaleWorkspace';
import { TopBar, WorkspaceId } from './components/TopBar';
import { VectorViewport, ViewportMode } from './components/VectorViewport';
import { buildWhatsAppUrl, SUPPORT_WHATSAPP_DISPLAY } from './utils/contact';
import { recommendLocalTracingConfig } from './utils/autoAnalyze';
import {
  hydrateAiSvgToDocument,
  hydrateVectorDocumentFromSvg,
} from './editor/svgHydrator';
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
import { auth, firebaseProjectId, googleProvider } from './firebase';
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
import {
  AiVectorizerOutputMode,
  AiVectorizeResponse,
  AiVectorizerStatus,
  fetchAiVectorizerStatus,
  runAiVectorize,
} from './services/aiVectorizerClient';
import {
  consumeUserCredit,
  ensureUserSubscription,
  listUpgradeRequests,
  listUsageEvents,
  submitUpgradeRequest,
} from './services/billingService';
import { getFirebaseAuthHeaders } from './services/authToken';
import {
  AccessGrantRecord,
  GrantTier,
  isOwnerAccount,
  resolveEffectiveEntitlement,
} from './services/accessGrants';
import {
  deleteAccessGrant,
  getMyActiveAccessGrant,
  listAllAccessGrants,
  listAllUpgradeRequestsForOwner,
  setUpgradeRequestStatus,
  toggleAccessGrantActive,
  upsertAccessGrant,
} from './services/accessGrantService';
import {
  BillingCycle,
  CREDIT_COSTS,
  CreditAction,
  CreditUsageEventRecord,
  getPlanDefinition,
  hasEnoughCredits,
  UpgradeRequestRecord,
  UserSubscriptionRecord,
} from './services/plans';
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

function imageDataToVariant(
  data: Uint8ClampedArray,
  w: number,
  h: number
): RasterVariant | null {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const imageData = new ImageData(new Uint8ClampedArray(data), w, h);
  ctx.putImageData(imageData, 0, 0);
  return {
    imageData,
    dataUrl: canvas.toDataURL('image/png'),
    sourceKey: computeRasterSignature(imageData.data, w, h),
  };
}

function renderVariantFromDataUrl(
  dataUrl: string,
  targetW: number,
  targetH: number
): Promise<RasterVariant | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      resolve(renderScaledCanvasVariant(img, targetW, targetH));
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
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
  const [legalOpen, setLegalOpen] = useState(false);
  const [legalTab, setLegalTab] = useState<LegalTab>('privacy');
  const openLegal = useCallback((tab: LegalTab) => {
    setLegalTab(tab);
    setLegalOpen(true);
  }, []);
  const [toolMode, setToolMode] = useState<EditorToolMode>('select');
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceId>('home');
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
  const [vectorEngineMode, setVectorEngineMode] = useState<'classic' | 'ai'>('classic');
  const [appliedVectorEngine, setAppliedVectorEngine] = useState<'classic' | 'ai'>('classic');
  const [aiVectorizerStatus, setAiVectorizerStatus] = useState<AiVectorizerStatus | null>(null);
  const [aiVectorLoading, setAiVectorLoading] = useState(false);
  const [aiVectorError, setAiVectorError] = useState<string | null>(null);
  const [aiVectorResult, setAiVectorResult] = useState<AiVectorizeResponse | null>(null);
  const [aiEditorWarning, setAiEditorWarning] = useState<string | null>(null);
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
  const [authError, setAuthError] = useState<string | null>(null);
  const [authErrorCode, setAuthErrorCode] = useState<string | null>(null);
  const [domainCopied, setDomainCopied] = useState(false);
  const signInInFlightRef = useRef(false);
  const sampleLoadTokenRef = useRef(0);
  const [historySavedFeedback, setHistorySavedFeedback] = useState<string | null>(
    null
  );
  const [subscription, setSubscription] =
    useState<UserSubscriptionRecord | null>(null);
  const [usageEvents, setUsageEvents] = useState<CreditUsageEventRecord[]>([]);
  const [upgradeRequests, setUpgradeRequests] = useState<UpgradeRequestRecord[]>([]);
  const [billingLoading, setBillingLoading] = useState(false);
  const [billingError, setBillingError] = useState<string | null>(null);
  const [myAccessGrant, setMyAccessGrant] = useState<AccessGrantRecord | null>(null);
  const [ownerGrants, setOwnerGrants] = useState<AccessGrantRecord[]>([]);
  const [ownerUpgradeRequests, setOwnerUpgradeRequests] = useState<UpgradeRequestRecord[]>([]);
  const [ownerLoading, setOwnerLoading] = useState(false);
  const [ownerError, setOwnerError] = useState<string | null>(null);

  const isOwner = useMemo(() => isOwnerAccount(user), [user]);
  const entitlement = useMemo(
    () =>
      resolveEffectiveEntitlement({
        subscription,
        activeGrant: myAccessGrant,
        isOwner,
      }),
    [subscription, myAccessGrant, isOwner]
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

  // Check optional external PyTorch ML_INFERENCE_URL and StarVector VECTOR_SPACE_URL status once on mount
  useEffect(() => {
    let cancelled = false;
    fetchMlServiceStatus().then((status) => {
      if (!cancelled) setMlStatus(status);
    });
    fetchAiVectorizerStatus().then((status) => {
      if (!cancelled) setAiVectorizerStatus(status);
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
      if (currentUser) {
        setAuthError(null);
        setAuthErrorCode(null);
      }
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

  // Fetch subscription, credit usage ledger, and upgrade requests once upon sign-in
  useEffect(() => {
    if (!authReady) return;
    if (!user?.uid) {
      setSubscription(null);
      setMyAccessGrant(null);
      setUsageEvents([]);
      setUpgradeRequests([]);
      setOwnerGrants([]);
      setOwnerUpgradeRequests([]);
      setOwnerLoading(false);
      setOwnerError(null);
      setBillingLoading(false);
      setBillingError(null);
      return;
    }
    let cancelled = false;
    setBillingLoading(true);
    setBillingError(null);
    Promise.all([
      ensureUserSubscription(user.uid),
      listUsageEvents(user.uid, 20),
      listUpgradeRequests(user.uid, 10),
      user.emailVerified && user.email
        ? getMyActiveAccessGrant(user.email)
        : Promise.resolve(null),
    ])
      .then(([sub, events, reqs, grant]) => {
        if (cancelled) return;
        setSubscription(sub);
        setUsageEvents(events);
        setUpgradeRequests(reqs);
        setMyAccessGrant(grant);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const raw = err instanceof Error ? err.message : String(err);
        try {
          const parsed = JSON.parse(raw) as { error?: string };
          setBillingError(
            parsed.error ?? 'Gagal memuat informasi paket dan kuota kredit.'
          );
        } catch {
          setBillingError(raw);
        }
      })
      .finally(() => {
        if (!cancelled) setBillingLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, user?.uid, user?.email, user?.emailVerified]);

  const loadOwnerPanelData = useCallback(async () => {
    if (!isOwner) return;
    setOwnerLoading(true);
    setOwnerError(null);
    try {
      const [grants, allReqs] = await Promise.all([
        listAllAccessGrants(100),
        listAllUpgradeRequestsForOwner(50),
      ]);
      setOwnerGrants(grants);
      setOwnerUpgradeRequests(allReqs);
    } catch (err: unknown) {
      const raw = err instanceof Error ? err.message : String(err);
      try {
        const parsed = JSON.parse(raw) as { error?: string };
        setOwnerError(parsed.error ?? 'Gagal memuat data Panel Pemilik.');
      } catch {
        setOwnerError(raw);
      }
    } finally {
      setOwnerLoading(false);
    }
  }, [isOwner]);

  useEffect(() => {
    if (!authReady || !isOwner) return;
    void loadOwnerPanelData();
  }, [authReady, isOwner, loadOwnerPanelData]);

  useEffect(() => {
    if (activeWorkspace === 'owner' && authReady && !isOwner) {
      setActiveWorkspace('home');
    }
  }, [activeWorkspace, authReady, isOwner]);

  const hasStudioAccess =
    isOwner ||
    entitlement.isUnlimited ||
    entitlement.plan === 'pro' ||
    entitlement.plan === 'studio';

  const isLockedStudioView =
    !hasStudioAccess &&
    (activeWorkspace === 'studio' ||
      activeWorkspace === 'upscale' ||
      activeWorkspace === 'batch' ||
      activeWorkspace === 'aiphoto' ||
      activeWorkspace === 'studio3d');

  const activeWorkspaceLabel =
    activeWorkspace === 'upscale'
      ? 'Upscale Gambar'
      : activeWorkspace === 'batch'
        ? 'Batch → ZIP'
        : activeWorkspace === 'aiphoto'
          ? 'AI Foto'
          : activeWorkspace === 'studio3d'
            ? 'Studio 3D'
            : 'Trace Vector Studio';

  const handleActivateFreePlan = useCallback(async () => {
    if (!user?.uid) return;
    setBillingLoading(true);
    setBillingError(null);
    try {
      const sub = await ensureUserSubscription(user.uid);
      setSubscription(sub);
    } catch (err: unknown) {
      setBillingError(
        err instanceof Error
          ? err.message
          : 'Gagal mengaktifkan paket gratis.'
      );
    } finally {
      setBillingLoading(false);
    }
  }, [user?.uid]);

  const handleConsumeCredit = useCallback(
    async (action: CreditAction, label: string) => {
      if (entitlement.isUnlimited || !subscription) return;
      try {
        const res = await consumeUserCredit({ subscription, action, label });
        if (res) {
          setSubscription(res.subscription);
          setUsageEvents((prev) => [res.event, ...prev].slice(0, 20));
        }
      } catch {
        // Do not discard a completed result if ledger sync fails transiently
      }
    },
    [entitlement.isUnlimited, subscription]
  );

  const handleSaveAccessGrant = useCallback(
    async (params: {
      email: string;
      tier: GrantTier;
      maxCloudHistory: number;
      note: string;
    }): Promise<AccessGrantRecord> => {
      if (!user?.uid || !isOwner) {
        throw new Error('Hanya pemilik terverifikasi yang dapat mengelola akses.');
      }
      const existing = ownerGrants.find(
        (g) => g.email.toLowerCase() === params.email.trim().toLowerCase()
      );
      const saved = await upsertAccessGrant({
        email: params.email,
        tier: params.tier,
        maxCloudHistory: params.maxCloudHistory,
        note: params.note,
        active: existing ? existing.active : true,
        grantedByUid: user.uid,
        existingCreatedAtMs: existing?.createdAtMs ?? null,
      });
      setOwnerGrants((prev) => {
        const filtered = prev.filter((g) => g.id !== saved.id);
        return [saved, ...filtered];
      });
      return saved;
    },
    [isOwner, ownerGrants, user?.uid]
  );

  const handleToggleGrantActive = useCallback(
    async (grant: AccessGrantRecord, nextActive: boolean) => {
      if (!user?.uid || !isOwner) return;
      const updated = await toggleAccessGrantActive({
        grant,
        active: nextActive,
        grantedByUid: user.uid,
      });
      setOwnerGrants((prev) => prev.map((g) => (g.id === updated.id ? updated : g)));
    },
    [isOwner, user?.uid]
  );

  const handleDeleteAccessGrant = useCallback(
    async (grantId: string) => {
      if (!isOwner) return;
      await deleteAccessGrant(grantId);
      setOwnerGrants((prev) => prev.filter((g) => g.id !== grantId));
    },
    [isOwner]
  );

  const handleUpdateUpgradeStatus = useCallback(
    async (requestId: string, status: 'pending' | 'reviewed') => {
      if (!isOwner) return;
      await setUpgradeRequestStatus(requestId, status);
      setOwnerUpgradeRequests((prev) =>
        prev.map((r) => (r.id === requestId ? { ...r, status } : r))
      );
    },
    [isOwner]
  );

  const handleSubmitUpgradeRequest = useCallback(
    async (params: {
      requestedPlan: 'pro' | 'studio';
      billingCycle: BillingCycle;
      note: string;
    }): Promise<UpgradeRequestRecord | null> => {
      if (!user?.uid) return null;
      const created = await submitUpgradeRequest({
        ownerId: user.uid,
        requestedPlan: params.requestedPlan,
        billingCycle: params.billingCycle,
        note: params.note,
      });
      setUpgradeRequests((prev) => [created, ...prev].slice(0, 10));
      return created;
    },
    [user?.uid]
  );

  const applySamplePayload = useCallback(
    (
      sample: SampleRasterItem,
      imageData: ImageData,
      dataUrl: string,
      overrideConfig?: VectorizerConfig
    ) => {
      const assessment = assessInputResolution(imageData.width, imageData.height);
      const key = computeRasterSignature(
        imageData.data,
        imageData.width,
        imageData.height
      );
      setSource({
        highQuality: {
          imageData,
          dataUrl,
          sourceKey: key,
        },
        fastPreview: null,
        aiThumbnailDataUrl: dataUrl,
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
      setAppliedVectorEngine('classic');
      setAiVectorResult(null);
      setAiVectorError(null);
      setAiEditorWarning(null);
      setAiAnalysis(null);
      setAiError(null);
      setUploadError(null);
      setDegradedReport(null);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reset]
  );

  const loadSample = useCallback(
    (sample: SampleRasterItem, overrideConfig?: VectorizerConfig) => {
      const token = ++sampleLoadTokenRef.current;
      const meta = getSampleDisplayMeta(sample);
      if (meta.imageUrl) {
        void loadSampleAssetAsImageData(meta.imageUrl, 768)
          .then(({ imageData, dataUrl }) => {
            if (sampleLoadTokenRef.current !== token) return;
            applySamplePayload(sample, imageData, dataUrl, overrideConfig);
          })
          .catch(() => {
            if (sampleLoadTokenRef.current !== token) return;
            const rendered = renderSampleToImageData(sample);
            applySamplePayload(
              sample,
              rendered.imageData,
              rendered.dataUrl,
              overrideConfig
            );
          });
        return;
      }
      const rendered = renderSampleToImageData(sample);
      applySamplePayload(
        sample,
        rendered.imageData,
        rendered.dataUrl,
        overrideConfig
      );
    },
    [applySamplePayload]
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

    // Skip worker vectorization when viewing a saved history snapshot or applied AI Vectorizer document
    if (
      (activeVariant.sourceKey.startsWith('history-') ||
        appliedVectorEngine === 'ai') &&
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
  }, [
    activeVariant,
    appliedVectorEngine,
    config,
    present.configRev,
    present.docSyncedRev,
    replacePresent,
  ]);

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
        setAppliedVectorEngine('classic');
        setAiVectorResult(null);
        setAiVectorError(null);
        setAiEditorWarning(null);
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
    if (
      user?.uid &&
      !entitlement.isUnlimited &&
      subscription &&
      !hasEnoughCredits(subscription, 'ml_segment')
    ) {
      setMlGuidance({
        active: false,
        fallbackEngine: 'typescript_planar_worker',
        reason: `Kredit tidak cukup untuk Segmentasi ML (butuh ${CREDIT_COSTS.ml_segment} kredit, tersisa ${subscription.creditsRemaining}). Buka tab Harga untuk melihat paket.`,
      });
      return;
    }
    setMlLoading(true);
    try {
      const guidance = await runMlSegmentAnalysis(source.aiThumbnailDataUrl);
      setMlGuidance(guidance);
      if (guidance.active) {
        await handleConsumeCredit(
          'ml_segment',
          source.fileName || source.sampleId || 'Segmentasi ML'
        );
      }
    } finally {
      setMlLoading(false);
    }
  };

  const handleApplyMlRestoration = (
    mode: VectorizerConfig['processing']['restoration_mode']
  ) => {
    setConfig((prev) => applyRestorationMode(prev, mode));
  };

  const handleRunAiVectorize = async (options: {
    maxLength: number;
    outputMode: AiVectorizerOutputMode;
  }) => {
    const imgPayload = source?.highQuality.dataUrl ?? source?.aiThumbnailDataUrl;
    if (!imgPayload) {
      setAiVectorError('Unggah gambar PNG atau JPG terlebih dahulu.');
      return;
    }
    if (
      user?.uid &&
      !entitlement.isUnlimited &&
      subscription &&
      !hasEnoughCredits(subscription, 'ml_segment')
    ) {
      setAiVectorError(
        `Kredit tidak cukup untuk AI Vectorizer (butuh ${CREDIT_COSTS.ml_segment} kredit, tersisa ${subscription.creditsRemaining}).`
      );
      return;
    }

    setAiVectorLoading(true);
    setAiVectorError(null);
    try {
      const resp = await runAiVectorize({
        imageBase64: imgPayload,
        maxLength: options.maxLength,
        outputMode: options.outputMode,
      });
      if (!resp.active || !resp.svg) {
        setAiVectorResult(null);
        setAiVectorError(
          resp.error ?? 'Gagal menjalankan AI Vectorizer (StarVector 1B).'
        );
        return;
      }
      setAiVectorResult(resp);
      await handleConsumeCredit(
        'ml_segment',
        source?.fileName || source?.sampleId || 'AI Vectorizer (StarVector 1B)'
      );
    } finally {
      setAiVectorLoading(false);
    }
  };

  const handleApplyAiVectorToEditor = useCallback(() => {
    if (!aiVectorResult?.active || !aiVectorResult.svg) return;
    const outcome = hydrateAiSvgToDocument(aiVectorResult.svg, config, {
      pureVector: aiVectorResult.vectorOnly ?? true,
      canvasBackground: doc?.canvasBackground ?? null,
      fallbackDims: source
        ? {
            width: source.assessment.naturalWidth,
            height: source.assessment.naturalHeight,
          }
        : undefined,
    });
    if (!outcome.valid || !outcome.doc || !outcome.result) {
      setAiVectorError(
        outcome.error ?? 'SVG hasil AI Vectorizer tidak valid untuk dimuat ke editor.'
      );
      return;
    }

    const warnings = outcome.warnings.filter(Boolean);
    setAiEditorWarning(warnings.length > 0 ? warnings.join(' ') : null);
    setAppliedVectorEngine('ai');
    setVectorEngineMode('ai');

    const nextRev = ++nextConfigRevRef.current;
    commit({
      config,
      doc: outcome.doc,
      configRev: nextRev,
      docSyncedRev: nextRev,
      hasManualDocEdits: true,
    });
    setResult(outcome.result);
    setIsProcessing(false);
    setProgress(null);
    setSelectedLayerId(outcome.doc.layers[0]?.id ?? null);
    setToolMode('select');
    setViewMode('vector');
  }, [aiVectorResult, commit, config, doc?.canvasBackground, source]);

  const handleUseClassicVectorizer = useCallback(() => {
    setAppliedVectorEngine('classic');
    setVectorEngineMode('classic');
    setAiEditorWarning(null);
    prevSourceKeyRef.current = '';
    setConfig((prev) => ({
      ...prev,
      processing: { ...prev.processing },
    }));
  }, [setConfig]);

  const handleSendUpscaledToStudio = useCallback(
    async (payload: {
      dataUrl: string;
      imageData: ImageData;
      fileName: string;
    }) => {
      const w = payload.imageData.width;
      const h = payload.imageData.height;
      const variant =
        imageDataToVariant(payload.imageData.data, w, h) ?? {
          imageData: payload.imageData,
          dataUrl: payload.dataUrl,
          sourceKey: computeRasterSignature(payload.imageData.data, w, h),
        };
      const assessment = assessInputResolution(w, h);
      const fastVariant = assessment.hasSeparateFastPreview
        ? await renderVariantFromDataUrl(
            variant.dataUrl,
            assessment.fastPreviewWidth,
            assessment.fastPreviewHeight
          )
        : null;
      const aiScale = Math.min(1, 1024 / Math.max(w, h));
      const aiThumb =
        aiScale < 1
          ? await renderVariantFromDataUrl(
              variant.dataUrl,
              Math.max(8, Math.round(w * aiScale)),
              Math.max(8, Math.round(h * aiScale))
            )
          : null;

      pendingUploadTraceRef.current = true;
      setSource({
        highQuality: variant,
        fastPreview: fastVariant,
        aiThumbnailDataUrl: aiThumb?.dataUrl ?? variant.dataUrl,
        assessment,
        sampleId: null,
        fileName: payload.fileName,
      });
      setResolutionMode('high_quality');
      const nextRev = ++nextConfigRevRef.current;
      reset({
        config: {
          ...config,
          corner_edit: undefined,
          geometry_edit: undefined,
          background: initialBackground(),
          processing: {
            ...config.processing,
            palette: [],
          },
        },
        doc: null,
        configRev: nextRev,
        docSyncedRev: 0,
      });
      setSelectedLayerId(null);
      setToolMode('select');
      setAppliedVectorEngine('classic');
      setAiVectorResult(null);
      setAiVectorError(null);
      setAiEditorWarning(null);
      setDegradedReport(null);
      setAiAnalysis(null);
      setAiError(null);
      setUploadError(null);
      setActiveWorkspace('studio');
      if (typeof window !== 'undefined') {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    },
    [config, reset]
  );

  const handleRunAIAnalysis = async () => {
    if (!source || !activeVariant || !result) return;
    if (
      user?.uid &&
      !entitlement.isUnlimited &&
      subscription &&
      !hasEnoughCredits(subscription, 'ai_analyze')
    ) {
      setAiError(
        `Kredit tidak cukup untuk AI Vision (butuh ${CREDIT_COSTS.ai_analyze} kredit, tersisa ${subscription.creditsRemaining}). Buka tab Harga untuk melihat pilihan paket.`
      );
      return;
    }
    setAiLoading(true);
    setAiError(null);

    const degradationInfo = detectRasterDegradation(
      activeVariant.imageData.data,
      activeVariant.imageData.width,
      activeVariant.imageData.height
    );

    try {
      const authHeaders = await getFirebaseAuthHeaders();
      const response = await fetch('/api/ai/analyze', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...authHeaders,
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
              'Akses endpoint AI sementara dibatasi. Coba muat ulang halaman atau coba lagi beberapa saat.'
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
            (response.status === 401
              ? 'Silakan masuk dengan akun Google terlebih dahulu untuk memakai analisis AI.'
              : `Gagal menjalankan analisis AI (HTTP ${response.status}).`)
        );
      }
      setAiAnalysis(payload.analysis as AIAnalysisResult);
      await handleConsumeCredit(
        'ai_analyze',
        source.fileName || source.sampleId || 'Analisis AI Vision'
      );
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
          color_mode: r.color_mode ?? prev.processing.color_mode,
          max_colors: Math.max(0, Math.min(256, r.max_colors)),
          palette_tolerance: Math.max(
            2,
            Math.min(96, r.palette_tolerance ?? prev.processing.palette_tolerance)
          ),
          restoration_mode: r.restoration_mode ?? prev.processing.restoration_mode,
          restoration_backup: undefined,
          detail_level: r.detail_level ?? 'custom',
          palette: nextPalette,
          shapes: {
            min_area_px: Math.max(0, r.min_area_px),
          },
        },
        output: {
          ...prev.output,
          path_optimization: r.path_optimization ?? prev.output.path_optimization,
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

  const handleRunLocalAutoAnalysis = () => {
    if (!result) return;
    setAiError(null);
    const paletteHexes = result.palette
      .filter((p) => !p.isTransparent && !p.isGapFillerColor)
      .map((p) => p.hex);
    const localRec = recommendLocalTracingConfig({
      classification: result.imageClassification ?? null,
      degradation: degradedReport,
      paletteHexes,
      width: activeVariant?.imageData.width ?? 0,
      height: activeVariant?.imageData.height ?? 0,
    });
    setAiAnalysis(localRec);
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

  const formatAuthError = (err: unknown): string => {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    const hostname =
      typeof window !== 'undefined' ? window.location.hostname : 'domain ini';

    switch (code) {
      case 'auth/unauthorized-domain':
        return `Domain "${hostname}" belum diizinkan di Firebase Authentication. Tambahkan domain tersebut di Firebase Console → Authentication → Settings → Authorized domains. (${code})`;
      case 'auth/popup-blocked':
        return `Pop-up login Google diblokir browser. Izinkan pop-up untuk situs ini atau buka aplikasi di tab baru lalu coba lagi. (${code})`;
      case 'auth/popup-closed-by-user':
        return `Pop-up login Google tertutup sebelum selesai. Jika pop-up langsung hilang otomatis, coba izinkan pop-up/cookie pihak ketiga atau buka aplikasi di tab baru (di luar preview). (${code})`;
      case 'auth/cancelled-popup-request':
        return '';
      case 'auth/network-request-failed':
        return `Koneksi ke server login Google gagal. Periksa jaringan internet Anda lalu coba lagi. (${code})`;
      case 'auth/web-storage-unsupported':
        return `Browser memblokir penyimpanan sesi (cookie/storage). Izinkan cookie untuk situs ini atau buka aplikasi di tab baru. (${code})`;
      case 'auth/operation-not-allowed':
        return `Metode masuk Google belum aktif di Firebase Console → Authentication → Sign-in method. (${code})`;
      case 'auth/internal-error':
        return `Pop-up login Google gagal memproses sesi. Pastikan pop-up dan cookie pihak ketiga diizinkan, lalu coba buka aplikasi di tab baru. (${code})`;
      default: {
        const msg = formatHistoryError(err, 'Gagal masuk dengan akun Google.');
        return code ? `${msg} (${code})` : msg;
      }
    }
  };

  const handleSignIn = async () => {
    if (signInInFlightRef.current) return;
    signInInFlightRef.current = true;
    setHistoryError(null);
    setAuthError(null);
    setAuthErrorCode(null);
    setDomainCopied(false);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      console.error('Google sign-in failed:', err);
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code ?? '')
          : '';
      const message = formatAuthError(err);
      if (message) {
        setAuthError(message);
        setAuthErrorCode(code || null);
        setHistoryError(message);
      }
    } finally {
      signInInFlightRef.current = false;
    }
  };

  const handleCopyCurrentDomain = async () => {
    if (typeof window === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(window.location.hostname);
      setDomainCopied(true);
      window.setTimeout(() => setDomainCopied(false), 2000);
    } catch {
      // Clipboard blocked in restricted context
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
    const maxHistory = entitlement.maxCloudHistory;
    if (historyItems.length >= maxHistory) {
      setHistoryError(
        `Batas ${maxHistory} riwayat cloud untuk Paket ${getPlanDefinition(entitlement.plan).name} telah tercapai. Hapus riwayat lama atau buka tab Harga untuk upgrade.`
      );
      setHistoryOpen(true);
      return;
    }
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
    setAppliedVectorEngine('classic');
    setAiVectorResult(null);
    setAiVectorError(null);
    setAiEditorWarning(null);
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
        if (activeWorkspace !== 'studio' || !hasStudioAccess) return;
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          dragDepthRef.current += 1;
          setIsDraggingFile(true);
        }
      }}
      onDragLeave={(e) => {
        if (activeWorkspace !== 'studio' || !hasStudioAccess) return;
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
        if (activeWorkspace !== 'studio' || !hasStudioAccess) return;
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
          className="fixed inset-0 z-50 pointer-events-none bg-app/80 backdrop-blur-xs flex items-center justify-center p-6"
        >
          <div className="max-w-md w-full bg-surface-1 border-2 border-dashed border-brand-orange rounded-[24px] p-8 text-center shadow-[var(--shadow-float)] space-y-3">
            <div className="w-12 h-12 rounded-2xl bg-brand-orange-soft text-[#c95212] flex items-center justify-center mx-auto">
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
        activeWorkspace={activeWorkspace}
        isOwner={isOwner}
        hasStudioAccess={hasStudioAccess}
        onChangeWorkspace={(ws) => {
          setActiveWorkspace(ws);
          if (typeof window !== 'undefined') {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        }}
        onTriggerUpload={() => {
          if (!hasStudioAccess) {
            setActiveWorkspace('pricing');
            if (typeof window !== 'undefined') {
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }
            return;
          }
          setActiveWorkspace('studio');
          fileInputRef.current?.click();
        }}
        onOpenHistory={() => setHistoryOpen(true)}
        onOpenAbout={() => setIsAboutOpen(true)}
        historyCount={historyItems.length}
        userDisplayName={user?.displayName ?? user?.email ?? null}
        isSignedIn={Boolean(user)}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
      />

      {authError && !user && (
        <div
          role="alert"
          className="bg-surface-1 border-b border-danger/30 px-4 sm:px-6 py-3"
        >
          <div className="max-w-[1200px] mx-auto flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs sm:text-[13px] text-ink min-w-0 flex-1">
              <AlertTriangle
                className="w-4 h-4 text-danger shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <p className="leading-relaxed break-words">{authError}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {authErrorCode === 'auth/unauthorized-domain' && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleCopyCurrentDomain()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-xs font-semibold text-ink cursor-pointer transition-colors"
                  >
                    {domainCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-success" aria-hidden="true" />
                        <span>Domain Tersalin</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
                        <span>Salin Domain</span>
                      </>
                    )}
                  </button>
                  <a
                    href={`https://console.firebase.google.com/project/${firebaseProjectId}/authentication/settings`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-primary text-white hover:opacity-95 text-xs font-semibold transition-opacity"
                  >
                    <span>Buka Firebase Console</span>
                    <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                </>
              )}
              <button
                type="button"
                onClick={() => void handleSignIn()}
                className="px-3 py-1.5 rounded-full bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-xs font-semibold text-ink cursor-pointer transition-colors"
              >
                Coba Lagi
              </button>
              <button
                type="button"
                aria-label="Tutup pesan login"
                onClick={() => {
                  setAuthError(null);
                  setAuthErrorCode(null);
                }}
                className="p-1.5 rounded-full text-ink-muted hover:text-ink hover:bg-surface-2 cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      <main className="flex-1">
        {/* Commercial Marketing Home (Headspace warm-paper showcase) */}
        {activeWorkspace === 'home' && (
          <LandingShowcase
            onNavigateWorkspace={(ws) => {
              setActiveWorkspace(ws);
              if (typeof window !== 'undefined') {
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
            onTriggerUpload={() => {
              if (!hasStudioAccess) {
                setActiveWorkspace('pricing');
                if (typeof window !== 'undefined') {
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }
                return;
              }
              setActiveWorkspace('studio');
              fileInputRef.current?.click();
            }}
            onDropFile={(file) => {
              if (!hasStudioAccess) {
                setActiveWorkspace('pricing');
                if (typeof window !== 'undefined') {
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }
                return;
              }
              setActiveWorkspace('studio');
              handleFileUpload(file);
            }}
            onLoadSample={(sampleId) => {
              if (!hasStudioAccess) {
                setActiveWorkspace('studio');
                if (typeof window !== 'undefined') {
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }
                return;
              }
              const found = SAMPLE_IMAGES.find((s) => s.id === sampleId);
              if (found) {
                loadSample(found);
                setActiveWorkspace('studio');
                if (typeof window !== 'undefined') {
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }
              }
            }}
            onOpenLegal={openLegal}
          />
        )}

        {/* Paid Subscription Gate (blocks all 5 studios unless Pro/Studio/VIP/Owner) */}
        {isLockedStudioView && (
          <SubscriptionGate
            workspaceLabel={activeWorkspaceLabel}
            isSignedIn={Boolean(user)}
            userEmail={user?.email ?? null}
            authReady={authReady}
            loadingBilling={billingLoading}
            onSignIn={() => void handleSignIn()}
            onOpenPricing={() => {
              setActiveWorkspace('pricing');
              if (typeof window !== 'undefined') {
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
            onBackHome={() => {
              setActiveWorkspace('home');
              if (typeof window !== 'undefined') {
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
          />
        )}

        {/* Owner-Only Admin Panel */}
        {isOwner && (
          <div className={activeWorkspace === 'owner' ? 'block' : 'hidden'}>
            <OwnerWorkspace
              isOwner={isOwner}
              ownerEmail={user?.email ?? null}
              loading={ownerLoading}
              error={ownerError}
              grants={ownerGrants}
              upgradeRequests={ownerUpgradeRequests}
              onRefresh={loadOwnerPanelData}
              onSaveGrant={handleSaveAccessGrant}
              onToggleGrantActive={handleToggleGrantActive}
              onDeleteGrant={handleDeleteAccessGrant}
              onUpdateUpgradeStatus={handleUpdateUpgradeStatus}
              onBackToStudio={() => setActiveWorkspace('studio')}
            />
          </div>
        )}

        {/* Compact Account & Billing Workspace */}
        {activeWorkspace === 'account' && (
          <AccountWorkspace
            isSignedIn={Boolean(user)}
            isOwner={isOwner}
            userDisplayName={user?.displayName ?? null}
            userEmail={user?.email ?? null}
            emailVerified={Boolean(user?.emailVerified)}
            loadingBilling={billingLoading}
            billingError={billingError}
            subscription={subscription}
            entitlement={entitlement}
            usageEvents={usageEvents}
            upgradeRequests={upgradeRequests}
            onSignIn={() => void handleSignIn()}
            onSignOut={() => void handleSignOut()}
            onNavigateWorkspace={(ws) => {
              setActiveWorkspace(ws);
              if (typeof window !== 'undefined') {
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
          />
        )}

        {/* Dedicated Pricing & Credits Workspace */}
        <div className={activeWorkspace === 'pricing' ? 'block' : 'hidden'}>
          <PricingWorkspace
            isSignedIn={Boolean(user)}
            loadingBilling={billingLoading}
            billingError={billingError}
            subscription={subscription}
            entitlement={entitlement}
            usageEvents={usageEvents}
            upgradeRequests={upgradeRequests}
            onSignIn={() => void handleSignIn()}
            onActivateFreePlan={handleActivateFreePlan}
            onSubmitUpgradeRequest={handleSubmitUpgradeRequest}
            onNavigateWorkspace={(ws) => {
              setActiveWorkspace(ws);
              if (typeof window !== 'undefined') {
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
            onOpenLegal={openLegal}
          />
        </div>

        {/* Standalone Batch -> ZIP Tool */}
        <div className={activeWorkspace === 'batch' && hasStudioAccess ? 'block' : 'hidden'}>
          <BatchWorkspace
            planId={entitlement.plan}
            isUnlimited={entitlement.isUnlimited}
            onOpenPricing={() => {
              setActiveWorkspace('pricing');
              if (typeof window !== 'undefined') {
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
          />
        </div>

        {/* Standalone AI Foto Studio (BiRefNet/RMBG & GFPGAN/CodeFormer) */}
        <div className={activeWorkspace === 'aiphoto' && hasStudioAccess ? 'block' : 'hidden'}>
          <AiPhotoWorkspace
            mlStatus={mlStatus}
            isSignedIn={Boolean(user)}
            isUnlimited={entitlement.isUnlimited}
            creditsRemaining={subscription?.creditsRemaining ?? null}
            onOpenPricing={() => {
              setActiveWorkspace('pricing');
              if (typeof window !== 'undefined') {
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
            onConsumeRemoveBgCredit={(label) =>
              handleConsumeCredit('ml_remove_bg', label)
            }
            onConsumeRestoreFaceCredit={(label) =>
              handleConsumeCredit('ml_restore_face', label)
            }
            onConsumeScribbleCredit={(label) =>
              handleConsumeCredit('ml_scribble', label)
            }
            studioImage={
              source?.highQuality
                ? {
                    dataUrl: source.highQuality.dataUrl,
                    imageData: source.highQuality.imageData,
                    fileName: source.fileName || source.sampleId || 'gambar.png',
                  }
                : null
            }
            onSendToTraceVector={(payload) =>
              void handleSendUpscaledToStudio(payload)
            }
            onSendToUpscale={async (payload) => {
              await handleSendUpscaledToStudio(payload);
              setActiveWorkspace('upscale');
            }}
          />
        </div>

        {/* Standalone Interactive 3D Studio (mounted on demand so WebGL disposes cleanly) */}
        {activeWorkspace === 'studio3d' && hasStudioAccess && (
          <Studio3DWorkspace
            mlStatus={mlStatus}
            isSignedIn={Boolean(user)}
            isUnlimited={entitlement.isUnlimited}
            creditsRemaining={subscription?.creditsRemaining ?? null}
            onOpenPricing={() => {
              setActiveWorkspace('pricing');
              if (typeof window !== 'undefined') {
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
            onConsume3dCredit={(label) =>
              handleConsumeCredit('ml_image_to_3d', label)
            }
            studioImage={
              source?.highQuality
                ? {
                    dataUrl: source.highQuality.dataUrl,
                    imageData: source.highQuality.imageData,
                    fileName: source.fileName || source.sampleId || 'gambar.png',
                  }
                : null
            }
          />
        )}

        {/* Standalone Upscale Gambar Tool (kept completely separate from Trace Vector) */}
        <div className={activeWorkspace === 'upscale' && hasStudioAccess ? 'block' : 'hidden'}>
          <UpscaleWorkspace
            mlStatus={mlStatus}
            isSignedIn={Boolean(user)}
            isUnlimited={entitlement.isUnlimited}
            creditsRemaining={subscription?.creditsRemaining ?? null}
            onOpenPricing={() => {
              setActiveWorkspace('pricing');
              if (typeof window !== 'undefined') {
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }
            }}
            onConsumeGpuCredit={(label) => handleConsumeCredit('ml_upscale', label)}
            studioImage={
              source?.highQuality
                ? {
                    dataUrl: source.highQuality.dataUrl,
                    imageData: source.highQuality.imageData,
                    fileName: source.fileName || source.sampleId || 'gambar.png',
                  }
                : null
            }
            onSendToTraceVector={(payload) => void handleSendUpscaledToStudio(payload)}
          />
        </div>

        {/* Interactive Trace Vector Studio (kept mounted so switching Trace Vector <-> Upscale preserves pan/zoom) */}
        <section
          id="studio"
          className={
            activeWorkspace === 'studio' && hasStudioAccess
              ? 'max-w-[1440px] lg:max-w-none mx-auto px-4 sm:px-6 lg:px-3 pt-3 pb-6 lg:pb-3 lg:h-[calc(100dvh-64px)] lg:flex lg:flex-col'
              : 'hidden'
          }
        >
          <h2 className="sr-only">Studio Trace Vector Naysoft Studio</h2>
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

          {appliedVectorEngine === 'ai' && (
            <div className="mb-3 px-4 py-2.5 rounded-lg bg-surface-2 border border-primary/40 flex flex-wrap items-center justify-between gap-3 text-xs text-ink shrink-0">
              <div className="space-y-0.5">
                <div>
                  Dokumen editor aktif menggunakan{' '}
                  <span className="font-semibold text-primary-text">
                    AI Vectorizer ({aiVectorResult?.model ?? 'starvector/starvector-1b-im2svg'})
                  </span>
                  . Klik objek di kanvas atau buka tab Layer untuk mengedit warna, path, ukuran, dan posisi.
                </div>
                {aiEditorWarning && (
                  <div className="text-warning font-medium">{aiEditorWarning}</div>
                )}
              </div>
              <button
                type="button"
                onClick={handleUseClassicVectorizer}
                className="px-2.5 py-1 rounded-lg bg-surface-1 border border-hairline-strong hover:bg-surface-3 text-ink font-medium cursor-pointer shrink-0"
              >
                Kembali ke Classic Vectorizer
              </button>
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
                className="md:hidden fixed inset-0 z-30 bg-[#2d2c2b]/45"
              />
            )}

            <div
              className={`${
                mobileSheetOpen
                  ? `fixed inset-x-0 bottom-[calc(56px+env(safe-area-inset-bottom))] z-40 max-h-[60dvh] overflow-y-auto shadow-[var(--shadow-float)] rounded-t-[20px] ${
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
              onRunLocalAutoAnalysis={handleRunLocalAutoAnalysis}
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
              vectorEngineMode={vectorEngineMode}
              appliedVectorEngine={appliedVectorEngine}
              onChangeVectorEngineMode={(mode) => {
                if (mode === 'classic' && appliedVectorEngine === 'ai') {
                  handleUseClassicVectorizer();
                } else {
                  setVectorEngineMode(mode);
                }
              }}
              aiVectorizerStatus={aiVectorizerStatus}
              aiVectorLoading={aiVectorLoading}
              aiVectorError={aiVectorError}
              aiVectorResult={aiVectorResult}
              onRunAiVectorize={handleRunAiVectorize}
              onApplyAiVectorToEditor={handleApplyAiVectorToEditor}
              onUseClassicVectorizerFallback={handleUseClassicVectorizer}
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
                  inspectorTab === id;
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
                    <span>{label === 'Atur' ? 'Alat' : label}</span>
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

        {/* Full Technical Description & Engine Architecture (Studio only) */}
        {activeWorkspace === 'studio' && hasStudioAccess && (
          <div className="bg-surface-1 border-t border-hairline">
            <ArchitectureDocs />
          </div>
        )}
      </main>

      <AboutModal
        isOpen={isAboutOpen}
        onClose={() => setIsAboutOpen(false)}
      />

      <LegalModal
        open={legalOpen}
        activeTab={legalTab}
        onChangeTab={setLegalTab}
        onClose={() => setLegalOpen(false)}
      />

      {cornerConfirmOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="corner-rebuild-title"
          className="fixed inset-0 z-50 bg-[#2d2c2b]/45 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-surface-1 border border-hairline rounded-[20px] shadow-[var(--shadow-float)] p-6 space-y-4">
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

      <footer className="border-t border-hairline bg-app pt-14 pb-10">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 space-y-10">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-8 lg:gap-10">
            <div className="lg:col-span-5 space-y-3">
              <button
                type="button"
                onClick={() => {
                  setActiveWorkspace('home');
                  if (typeof window !== 'undefined') {
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }
                }}
                className="inline-flex items-center cursor-pointer"
              >
                <BrandLogo size="md" />
              </button>
              <p className="text-[14px] text-ink-muted leading-relaxed max-w-sm">
                Alat konversi raster ke vektor sub-piksel untuk kebutuhan sablon
                DTF, stiker, logo, percetakan, dan mesin cutting — cepat, privat,
                dan siap pakai langsung dari browser.
              </p>
              <p className="text-xs text-ink-subtle">
                Dikelola oleh <span className="font-semibold text-ink">Sofyan Cititex Jember</span>
              </p>
            </div>

            <div className="lg:col-span-2 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-ink-subtle">
                Produk
              </h3>
              <ul className="space-y-2.5 text-[14px] text-ink-muted">
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveWorkspace('studio');
                      if (typeof window !== 'undefined') {
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }
                    }}
                    className="hover:text-ink cursor-pointer"
                  >
                    Trace Vector
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveWorkspace('upscale');
                      if (typeof window !== 'undefined') {
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }
                    }}
                    className="hover:text-ink cursor-pointer"
                  >
                    Upscale Gambar
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveWorkspace('batch');
                      if (typeof window !== 'undefined') {
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }
                    }}
                    className="hover:text-ink cursor-pointer"
                  >
                    Batch → ZIP
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveWorkspace('aiphoto');
                      if (typeof window !== 'undefined') {
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }
                    }}
                    className="hover:text-ink cursor-pointer"
                  >
                    AI Foto
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveWorkspace('studio3d');
                      if (typeof window !== 'undefined') {
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }
                    }}
                    className="hover:text-ink cursor-pointer"
                  >
                    Studio 3D
                  </button>
                </li>
              </ul>
            </div>

            <div className="lg:col-span-2 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-ink-subtle">
                Akun &amp; Harga
              </h3>
              <ul className="space-y-2.5 text-[14px] text-ink-muted">
                <li>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveWorkspace('pricing');
                      if (typeof window !== 'undefined') {
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }
                    }}
                    className="hover:text-ink cursor-pointer"
                  >
                    Paket &amp; Kredit
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setHistoryOpen(true)}
                    className="hover:text-ink cursor-pointer"
                  >
                    Riwayat Cloud
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => setIsAboutOpen(true)}
                    className="hover:text-ink cursor-pointer"
                  >
                    Tentang Aplikasi
                  </button>
                </li>
                {isOwner && (
                  <li>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveWorkspace('owner');
                        if (typeof window !== 'undefined') {
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }
                      }}
                      className="text-primary-text font-semibold hover:underline cursor-pointer"
                    >
                      Panel Pemilik
                    </button>
                  </li>
                )}
              </ul>
            </div>

            <div className="lg:col-span-3 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-ink-subtle">
                Kepercayaan &amp; Legal
              </h3>
              <ul className="space-y-2.5 text-[14px] text-ink-muted">
                <li>
                  <button
                    type="button"
                    onClick={() => openLegal('privacy')}
                    className="hover:text-ink cursor-pointer"
                  >
                    Kebijakan Privasi
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => openLegal('terms')}
                    className="hover:text-ink cursor-pointer"
                  >
                    Syarat Layanan
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => openLegal('refund')}
                    className="hover:text-ink cursor-pointer"
                  >
                    Pengembalian Dana (7 Hari)
                  </button>
                </li>
                <li>
                  <a
                    href={buildWhatsAppUrl(
                      'Halo Admin Naysoft Studio, saya ingin bertanya tentang langganan paket.'
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-[#0e723c] hover:underline"
                  >
                    WhatsApp Langganan: {SUPPORT_WHATSAPP_DISPLAY}
                  </a>
                </li>
              </ul>
            </div>
          </div>

          <div className="border-t border-hairline pt-6 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-ink-subtle">
            <span>© {new Date().getFullYear()} Naysoft Studio · Sofyan Cititex Jember</span>
            <span>Trace Vector &amp; Upscale lokal berjalan langsung di browser Anda</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
