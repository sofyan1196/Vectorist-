import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArchitectureDocs } from './components/ArchitectureDocs';
import { InspectorPanel } from './components/InspectorPanel';
import { PalettePanel } from './components/PalettePanel';
import { TopBar } from './components/TopBar';
import { VectorViewport, ViewportMode } from './components/VectorViewport';
import {
  renderSampleToImageData,
  SAMPLE_IMAGES,
  SampleRasterItem,
} from './engine/sampleImages';
import {
  AIAnalysisResult,
  DEFAULT_CONFIG,
  PaletteRule,
  VectorizerConfig,
  VectorizeResult,
} from './engine/types';
import { vectorizeImageData } from './engine/vectorizer';
import {
  detectRasterDegradation,
  RasterDegradationReport,
} from './engine/preprocess';

interface RasterSource {
  imageData: ImageData;
  dataUrl: string;
  sampleId: string | null;
  fileName: string | null;
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [config, setConfig] = useState<VectorizerConfig>(DEFAULT_CONFIG);
  const [source, setSource] = useState<RasterSource | null>(null);
  const [result, setResult] = useState<VectorizeResult | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [viewMode, setViewMode] = useState<ViewportMode>('vector');

  const [aiAnalysis, setAiAnalysis] = useState<AIAnalysisResult | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [degradedReport, setDegradedReport] =
    useState<RasterDegradationReport | null>(null);

  const loadSample = useCallback((sample: SampleRasterItem) => {
    const rendered = renderSampleToImageData(sample);
    setSource({
      imageData: rendered.imageData,
      dataUrl: rendered.dataUrl,
      sampleId: sample.id,
      fileName: null,
    });
    setConfig((prev) => ({
      ...prev,
      processing: {
        ...prev.processing,
        palette: [],
        restoration_mode: 'off',
      },
    }));
    setAiAnalysis(null);
    setAiError(null);
    setUploadError(null);
    setDegradedReport(null);
  }, []);

  // Load initial deterministic sample on first mount
  useEffect(() => {
    loadSample(SAMPLE_IMAGES[0]);
  }, [loadSample]);

  // Run computational geometry vectorization whenever source or config changes
  useEffect(() => {
    if (!source) return;
    setIsProcessing(true);
    const timer = window.setTimeout(() => {
      try {
        const vecResult = vectorizeImageData(
          source.imageData.data,
          source.imageData.width,
          source.imageData.height,
          config
        );
        setResult(vecResult);
      } finally {
        setIsProcessing(false);
      }
    }, 16);
    return () => window.clearTimeout(timer);
  }, [source, config]);

  const handleFileUpload = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setUploadError('Format berkas tidak didukung. Unggah gambar PNG, JPG, atau WebP.');
      return;
    }
    setUploadError(null);

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const img = new Image();
      img.onload = () => {
        const maxDim = 800;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(8, Math.round(img.width * scale));
        const h = Math.max(8, Math.round(img.height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const degradation = detectRasterDegradation(imageData.data, w, h);

        setSource({
          imageData,
          dataUrl: canvas.toDataURL('image/png'),
          sampleId: null,
          fileName: file.name,
        });
        setConfig((prev) => ({
          ...prev,
          curve_error_tolerance: DEFAULT_CONFIG.curve_error_tolerance,
          processing: {
            ...DEFAULT_CONFIG.processing,
            palette: [],
          },
        }));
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

  const handleRunAIAnalysis = async () => {
    if (!source || !result) return;
    setAiLoading(true);
    setAiError(null);

    const degradationInfo = detectRasterDegradation(
      source.imageData.data,
      source.imageData.width,
      source.imageData.height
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
          imageBase64: source.dataUrl,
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
          payload?.error || `Gagal menjalankan analisis AI (HTTP ${response.status}).`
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
    const allowedCurves =
      r.curve_preset === 'illustrator'
        ? {
            line: true,
            cubic: true,
            quadratic: false,
            circular_arc: false,
            elliptical_arc: false,
          }
        : r.curve_preset === 'cad'
          ? {
              line: true,
              cubic: false,
              quadratic: false,
              circular_arc: true,
              elliptical_arc: true,
            }
          : {
              line: true,
              cubic: true,
              quadratic: true,
              circular_arc: true,
              elliptical_arc: true,
            };

    setConfig((prev) => {
      let nextPalette = prev.processing.palette;
      if (
        alsoRemoveBg &&
        rec.backgroundRecommendation.shouldRemove &&
        rec.backgroundRecommendation.targetHex
      ) {
        const rawHex = rec.backgroundRecommendation.targetHex.trim();
        const normalized = rawHex.startsWith('#')
          ? rawHex.toUpperCase()
          : `#${rawHex.toUpperCase()}`;
        const fullHex = normalized.length === 7 ? `${normalized}FF` : normalized;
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
    const normalized = hex.startsWith('#') ? hex.toUpperCase() : `#${hex.toUpperCase()}`;
    const fullHex = normalized.length === 7 ? `${normalized}FF` : normalized;
    handleAddPaletteRule({
      sourceHex: fullHex,
      targetHex: '#00000000',
      locked: false,
      action: 'transparent',
    });
  };

  const handleApplyRestorationPreset = () => {
    setConfig((prev) => ({
      ...prev,
      processing: {
        ...prev.processing,
        restoration_mode: 'strong',
        palette_tolerance: Math.max(36, prev.processing.palette_tolerance),
        shapes: {
          min_area_px: Math.max(2.0, prev.processing.shapes.min_area_px),
        },
      },
      curve_error_tolerance: Math.max(0.75, prev.curve_error_tolerance),
    }));
  };

  return (
    <div
      className="min-h-screen flex flex-col bg-slate-50 text-slate-900"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const file = e.dataTransfer.files?.[0];
        if (file) handleFileUpload(file);
      }}
    >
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

      <TopBar onTriggerUpload={() => fileInputRef.current?.click()} />

      <main className="flex-1">
        {/* Interactive Vectorization Studio */}
        <section
          id="studio"
          className="max-w-[1440px] mx-auto px-4 sm:px-6 pt-6 pb-10"
        >
          <div className="mb-5 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight text-balance">
                Studio Vektorisasi Grafik Planar &amp; Deep Learning AI
              </h1>
              <p className="text-sm text-slate-600 mt-1">
                Konversi raster 32-bit ke vektor SVG &amp; DXF presisi sub-piksel
                dengan deteksi primitif geometris dan analisis struktur AI.
              </p>
            </div>
            {result && (
              <div className="text-xs text-slate-600 flex items-center gap-2 shrink-0">
                <span>Simetri: {result.stats.symmetrySummary}</span>
              </div>
            )}
          </div>

          {uploadError && (
            <div
              role="alert"
              className="mb-4 px-4 py-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-800"
            >
              {uploadError}
            </div>
          )}

          {degradedReport &&
            config.processing.restoration_mode === 'off' && (
              <div className="mb-4 px-4 py-2.5 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-950">
                <span>
                  Gambar terdeteksi{' '}
                  {degradedReport.isLowRes
                    ? 'beresolusi rendah (pecah/kotak-kotak)'
                    : 'memiliki noise atau artefak kompresi'}
                  . Aktifkan pemulihan untuk menghaluskan tepi sebelum
                  vektorisasi.
                </span>
                <button
                  type="button"
                  onClick={handleApplyRestorationPreset}
                  className="px-3 py-1.5 rounded-md bg-amber-900 hover:bg-amber-800 text-white font-medium cursor-pointer shrink-0"
                >
                  Atasi Gambar Pecah
                </button>
              </div>
            )}

          <div className="grid grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)_320px] gap-5 items-start">
            <PalettePanel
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

            <VectorViewport
              rasterDataUrl={source?.dataUrl ?? null}
              result={result}
              isProcessing={isProcessing}
              viewMode={viewMode}
              onChangeViewMode={setViewMode}
            />

            <InspectorPanel
              config={config}
              onChangeConfig={setConfig}
              result={result}
              aiAnalysis={aiAnalysis}
              aiLoading={aiLoading}
              aiError={aiError}
              onRunAIAnalysis={handleRunAIAnalysis}
              onApplyAIRecommendation={handleApplyAIRecommendation}
              onRemoveRecommendedBg={handleRemoveRecommendedBg}
            />
          </div>
        </section>

        {/* Full Technical Description & Engine Architecture */}
        <div className="bg-white border-t border-slate-200">
          <ArchitectureDocs />
        </div>
      </main>

      <footer className="border-t border-slate-200 bg-slate-50 py-6">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <span>Vektoris Studio · Grafik Vektor Planar &amp; Visi AI</span>
          <div className="flex items-center gap-5">
            <a href="#studio" className="hover:text-slate-900">
              Studio
            </a>
            <a href="#arsitektur" className="hover:text-slate-900">
              Arsitektur
            </a>
            <a href="#spesifikasi" className="hover:text-slate-900">
              Spesifikasi
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}
