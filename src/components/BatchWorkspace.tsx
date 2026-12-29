import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowUpRight,
  CheckCircle2,
  Download,
  FileImage,
  FolderUp,
  Layers,
  Lock,
  Play,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  generateDxf,
  generateEpsVector,
  generatePdfVector,
} from '../engine/exporters';
import { applyQualityPreset, QUALITY_PRESET_LIST } from '../engine/presets';
import { SAMPLE_IMAGES } from '../engine/sampleImages';
import { computeRasterSignature } from '../engine/stageCache';
import {
  DEFAULT_CONFIG,
  QualityPreset,
  VectorizerConfig,
  VectorizeResult,
} from '../engine/types';
import {
  UpscaleFactor,
  upscaleImageData,
  UpscaleStyle,
} from '../engine/upscale';
import {
  BatchMode,
  BatchSummaryRow,
  BatchVectorFormat,
  BatchZipEntry,
  buildBatchArchiveFilename,
  buildBatchSummaryCsv,
  buildBatchZipBytes,
  canUseBatchVectorFormat,
  encodeUtf8,
  formatFileSize,
  getBatchFileLimit,
  sanitizeZipEntryName,
} from '../services/batchHelpers';
import { PlanId } from '../services/plans';
import { VectorJobClient } from '../services/vectorJobClient';
import { BatchConvertPanel } from './BatchConvertPanel';

interface BatchWorkspaceProps {
  planId: PlanId;
  isUnlimited?: boolean;
  onOpenPricing: () => void;
}

type BatchItemStatus = 'ready' | 'processing' | 'done' | 'error';

interface BatchOutputArtifact {
  format: BatchVectorFormat | 'png';
  filename: string;
  data: Uint8Array;
  store?: boolean;
}

interface BatchItem {
  id: string;
  name: string;
  sizeBytes: number;
  width: number;
  height: number;
  thumbnailUrl: string;
  imageData: ImageData;
  sourceKey: string;
  status: BatchItemStatus;
  progressPct: number;
  progressLabel: string;
  errorMessage?: string;
  durationMs?: number;
  detail?: string;
  outputs: BatchOutputArtifact[];
}

const MAX_INPUT_DECODE_DIM = 2048;

const VECTOR_FORMATS: Array<{
  id: BatchVectorFormat;
  label: string;
  hint: string;
}> = [
  { id: 'svg', label: 'SVG', hint: 'Web & editor' },
  { id: 'eps', label: 'EPS', hint: 'Cetak & AI' },
  { id: 'pdf', label: 'PDF', hint: 'Siap cetak' },
  { id: 'dxf', label: 'DXF', hint: 'Cutting/CNC' },
];

function createBatchId(): string {
  return `b-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function triggerBytesDownload(bytes: Uint8Array, mime: string, filename: string): void {
  const blob = new Blob([bytes as unknown as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function mimeForArtifact(format: BatchVectorFormat | 'png'): string {
  if (format === 'svg') return 'image/svg+xml;charset=utf-8';
  if (format === 'eps') return 'application/postscript;charset=utf-8';
  if (format === 'pdf') return 'application/pdf';
  if (format === 'dxf') return 'application/dxf;charset=utf-8';
  return 'image/png';
}

function makeThumbnailDataUrl(canvas: HTMLCanvasElement): string {
  const maxThumb = 96;
  const scale = Math.min(1, maxThumb / Math.max(canvas.width, canvas.height));
  const tw = Math.max(1, Math.round(canvas.width * scale));
  const th = Math.max(1, Math.round(canvas.height * scale));
  const thumb = document.createElement('canvas');
  thumb.width = tw;
  thumb.height = th;
  const ctx = thumb.getContext('2d');
  if (!ctx) return '';
  ctx.drawImage(canvas, 0, 0, tw, th);
  return thumb.toDataURL('image/png');
}

function decodeFileToBatchItem(file: File): Promise<BatchItem> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Gagal membaca ${file.name}.`));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error(`Format gambar tidak didukung: ${file.name}.`));
      img.onload = () => {
        const natW = img.naturalWidth || img.width;
        const natH = img.naturalHeight || img.height;
        if (natW < 1 || natH < 1) {
          reject(new Error(`Dimensi tidak valid: ${file.name}.`));
          return;
        }
        const scale = Math.min(1, MAX_INPUT_DECODE_DIM / Math.max(natW, natH));
        const w = Math.max(1, Math.round(natW * scale));
        const h = Math.max(1, Math.round(natH * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas browser tidak tersedia.'));
          return;
        }
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        resolve({
          id: createBatchId(),
          name: file.name || 'gambar.png',
          sizeBytes: file.size || 0,
          width: w,
          height: h,
          thumbnailUrl: makeThumbnailDataUrl(canvas),
          imageData,
          sourceKey: computeRasterSignature(imageData.data, w, h),
          status: 'ready',
          progressPct: 0,
          progressLabel: 'Siap',
          outputs: [],
        });
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

function renderSampleToBatchItem(sampleIndex: number): BatchItem | null {
  const sample = SAMPLE_IMAGES[sampleIndex];
  if (!sample) return null;
  const canvas = document.createElement('canvas');
  canvas.width = sample.width;
  canvas.height = sample.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  sample.renderToCanvas(ctx, sample.width, sample.height);
  const imageData = ctx.getImageData(0, 0, sample.width, sample.height);
  const slug = sample.id.replace(/[^a-z0-9-]+/gi, '-').toLowerCase();
  return {
    id: createBatchId(),
    name: `${slug}.png`,
    sizeBytes: imageData.data.byteLength,
    width: sample.width,
    height: sample.height,
    thumbnailUrl: makeThumbnailDataUrl(canvas),
    imageData,
    sourceKey: computeRasterSignature(imageData.data, sample.width, sample.height),
    status: 'ready',
    progressPct: 0,
    progressLabel: 'Siap',
    outputs: [],
  };
}

function imageDataToPngBytes(
  data: Uint8ClampedArray,
  width: number,
  height: number
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      reject(new Error('Canvas tidak tersedia untuk ekspor PNG.'));
      return;
    }
    ctx.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Gagal membuat file PNG hasil upscale.'));
        return;
      }
      blob
        .arrayBuffer()
        .then((buf) => resolve(new Uint8Array(buf)))
        .catch(() => reject(new Error('Gagal membaca buffer PNG.')));
    }, 'image/png');
  });
}

function runWorkerVectorize(
  client: VectorJobClient,
  item: BatchItem,
  config: VectorizerConfig,
  onProgress: (pct: number, label: string) => void
): Promise<VectorizeResult> {
  return new Promise((resolve, reject) => {
    client.schedule(
      {
        sourceKey: item.sourceKey,
        data: item.imageData.data,
        width: item.width,
        height: item.height,
        config,
        debounceMs: 0,
      },
      {
        onProgress: (p) => onProgress(p.percent, p.label),
        onSuccess: (res) => resolve(res),
        onError: (msg) => reject(new Error(msg)),
        onCancelled: () => reject(new Error('Dibatalkan.')),
      }
    );
  });
}

export const BatchWorkspace: React.FC<BatchWorkspaceProps> = ({
  planId,
  isUnlimited = false,
  onOpenPricing,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const workerClientRef = useRef<VectorJobClient | null>(null);
  const cancelRef = useRef(false);

  const fileLimit = useMemo(
    () => getBatchFileLimit(planId, isUnlimited),
    [planId, isUnlimited]
  );

  const [batchTab, setBatchTab] = useState<'trace_upscale' | 'convert'>('trace_upscale');
  const [mode, setMode] = useState<BatchMode>('trace');
  const [preset, setPreset] = useState<QualityPreset>('balanced');
  const [autoRemoveBg, setAutoRemoveBg] = useState(true);
  const [formats, setFormats] = useState<Record<BatchVectorFormat, boolean>>({
    svg: true,
    eps: false,
    pdf: false,
    dxf: false,
  });
  const [upscaleFactor, setUpscaleFactor] = useState<UpscaleFactor>(2);
  const [upscaleStyle, setUpscaleStyle] = useState<UpscaleStyle>('crisp');
  const [includeManifest, setIncludeManifest] = useState(true);

  const [items, setItems] = useState<BatchItem[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [lastZipBytes, setLastZipBytes] = useState<Uint8Array | null>(null);
  const [lastZipName, setLastZipName] = useState<string>('');

  useEffect(() => {
    const client = new VectorJobClient();
    workerClientRef.current = client;
    return () => {
      cancelRef.current = true;
      client.dispose();
      workerClientRef.current = null;
    };
  }, []);

  // Automatically deselect locked formats when plan changes
  useEffect(() => {
    setFormats((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const f of VECTOR_FORMATS) {
        if (next[f.id] && !canUseBatchVectorFormat(f.id, planId, isUnlimited)) {
          next[f.id] = false;
          changed = true;
        }
      }
      if (!next.svg && !next.eps && !next.pdf && !next.dxf) {
        next.svg = true;
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [planId, isUnlimited]);

  const selectedFormats = useMemo(
    () =>
      VECTOR_FORMATS.filter(
        (f) => formats[f.id] && canUseBatchVectorFormat(f.id, planId, isUnlimited)
      ).map((f) => f.id),
    [formats, planId, isUnlimited]
  );

  const stats = useMemo(() => {
    const done = items.filter((i) => i.status === 'done').length;
    const failed = items.filter((i) => i.status === 'error').length;
    const totalOutBytes = items.reduce(
      (sum, item) => sum + item.outputs.reduce((s, o) => s + o.data.byteLength, 0),
      0
    );
    return {
      total: items.length,
      done,
      failed,
      totalOutBytes,
      progressPct:
        items.length > 0 ? Math.round(((done + failed) / items.length) * 100) : 0,
    };
  }, [items]);

  const addFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const incoming = Array.from(fileList).filter((f) =>
        /^image\//i.test(f.type) || /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name)
      );
      if (incoming.length === 0) {
        setNotice('Pilih file gambar (PNG, JPG, WebP, GIF, atau BMP).');
        return;
      }

      const remaining = Math.max(0, fileLimit - items.length);
      if (remaining === 0) {
        setNotice(
          `Antrean sudah penuh (${fileLimit} file untuk paket Anda). Hapus sebagian file atau upgrade ke Studio untuk hingga 50 file.`
        );
        return;
      }

      const toDecode = incoming.slice(0, remaining);
      const skippedCount = incoming.length - toDecode.length;
      const decoded: BatchItem[] = [];
      const errors: string[] = [];

      for (const file of toDecode) {
        try {
          decoded.push(await decodeFileToBatchItem(file));
        } catch (err: unknown) {
          errors.push(
            err instanceof Error ? err.message : `Gagal memuat ${file.name}.`
          );
        }
      }

      if (decoded.length > 0) {
        setItems((prev) => [...prev, ...decoded].slice(0, fileLimit));
        setLastZipBytes(null);
        setLastZipName('');
      }

      if (skippedCount > 0) {
        setNotice(
          `${decoded.length} file ditambahkan. ${skippedCount} file dilewati karena batas paket Anda (${fileLimit} file / batch).`
        );
      } else if (errors.length > 0) {
        setNotice(errors[0]);
      } else {
        setNotice(null);
      }
    },
    [fileLimit, items.length]
  );

  const handleLoadDemoSamples = useCallback(() => {
    if (isRunning) return;
    const remaining = Math.max(0, fileLimit - items.length);
    if (remaining === 0) {
      setNotice(`Antrean sudah mencapai batas ${fileLimit} file.`);
      return;
    }
    const demos: BatchItem[] = [];
    for (let i = 0; i < Math.min(SAMPLE_IMAGES.length, remaining); i += 1) {
      const rendered = renderSampleToBatchItem(i);
      if (rendered) demos.push(rendered);
    }
    if (demos.length > 0) {
      setItems((prev) => [...prev, ...demos]);
      setLastZipBytes(null);
      setLastZipName('');
      setNotice(null);
    }
  }, [fileLimit, isRunning, items.length]);

  const handleToggleFormat = (format: BatchVectorFormat) => {
    if (!canUseBatchVectorFormat(format, planId, isUnlimited)) {
      setNotice(
        `Format ${format.toUpperCase()} dalam proses massal tersedia untuk paket Pro & Studio.`
      );
      return;
    }
    setFormats((prev) => {
      const nextVal = !prev[format];
      const next = { ...prev, [format]: nextVal };
      if (!next.svg && !next.eps && !next.pdf && !next.dxf) {
        return prev;
      }
      return next;
    });
    setNotice(null);
  };

  const handleRemoveItem = (id: string) => {
    if (isRunning) return;
    setItems((prev) => prev.filter((item) => item.id !== id));
    setLastZipBytes(null);
    setLastZipName('');
  };

  const handleClearQueue = () => {
    if (isRunning) return;
    setItems([]);
    setLastZipBytes(null);
    setLastZipName('');
    setNotice(null);
  };

  const buildZipFromItems = useCallback(
    (completedItems: BatchItem[], currentMode: BatchMode, addCsv: boolean) => {
      const zipEntries: BatchZipEntry[] = [];
      const summaryRows: BatchSummaryRow[] = [];

      for (const item of completedItems) {
        if (item.status === 'done' && item.outputs.length > 0) {
          for (const out of item.outputs) {
            zipEntries.push({
              filename: out.filename,
              data: out.data,
              store: out.store,
            });
          }
          summaryRows.push({
            sourceName: item.name,
            mode: currentMode,
            status: 'done',
            outputs: item.outputs.map((o) => o.filename),
            detail: item.detail ?? '',
            durationMs: item.durationMs ?? 0,
            totalOutputBytes: item.outputs.reduce(
              (sum, o) => sum + o.data.byteLength,
              0
            ),
          });
        } else if (item.status === 'error') {
          summaryRows.push({
            sourceName: item.name,
            mode: currentMode,
            status: 'error',
            outputs: [],
            detail: item.errorMessage ?? 'Gagal diproses',
            durationMs: item.durationMs ?? 0,
            totalOutputBytes: 0,
          });
        }
      }

      if (zipEntries.length === 0) return null;

      if (addCsv && summaryRows.length > 0) {
        zipEntries.push({
          filename: 'laporan-batch.csv',
          data: encodeUtf8(buildBatchSummaryCsv(summaryRows)),
        });
      }

      const bytes = buildBatchZipBytes(zipEntries);
      const filename = buildBatchArchiveFilename(currentMode);
      return { bytes, filename };
    },
    []
  );

  const handleCancelRun = () => {
    cancelRef.current = true;
    workerClientRef.current?.cancelActive();
    setNotice('Proses massal dihentikan.');
  };

  const handleStartBatch = async () => {
    if (isRunning || items.length === 0) return;
    if (mode === 'trace' && selectedFormats.length === 0) {
      setNotice('Pilih minimal satu format keluaran (SVG, EPS, PDF, atau DXF).');
      return;
    }

    cancelRef.current = false;
    setIsRunning(true);
    setNotice(null);
    setLastZipBytes(null);
    setLastZipName('');

    const usedNames = new Set<string>();
    const workingItems: BatchItem[] = items.map((item) => ({
      ...item,
      status: 'ready',
      progressPct: 0,
      progressLabel: 'Menunggu…',
      errorMessage: undefined,
      detail: undefined,
      durationMs: undefined,
      outputs: [],
    }));
    setItems([...workingItems]);

    const traceConfig = applyQualityPreset(
      {
        ...DEFAULT_CONFIG,
        processing: {
          ...DEFAULT_CONFIG.processing,
          auto_remove_background: autoRemoveBg,
        },
      },
      preset
    );
    traceConfig.processing.auto_remove_background = autoRemoveBg;

    const client = workerClientRef.current ?? new VectorJobClient();
    workerClientRef.current = client;

    for (let i = 0; i < workingItems.length; i += 1) {
      if (cancelRef.current) break;
      const item = workingItems[i];
      const startMs =
        typeof performance !== 'undefined' ? performance.now() : Date.now();

      workingItems[i] = {
        ...item,
        status: 'processing',
        progressPct: 5,
        progressLabel: mode === 'trace' ? 'Memulai trace…' : 'Memulai upscale…',
      };
      setItems([...workingItems]);

      try {
        const artifacts: BatchOutputArtifact[] = [];
        let detail = '';

        if (mode === 'trace') {
          const result = await runWorkerVectorize(
            client,
            item,
            traceConfig,
            (pct, label) => {
              workingItems[i] = {
                ...workingItems[i],
                progressPct: Math.max(5, Math.min(95, Math.round(pct))),
                progressLabel: label,
              };
              setItems([...workingItems]);
            }
          );

          for (const fmt of selectedFormats) {
            const filename = sanitizeZipEntryName(item.name, fmt, usedNames);
            if (fmt === 'svg') {
              artifacts.push({
                format: 'svg',
                filename,
                data: encodeUtf8(result.svg),
              });
            } else if (fmt === 'eps') {
              artifacts.push({
                format: 'eps',
                filename,
                data: encodeUtf8(generateEpsVector(result, traceConfig)),
              });
            } else if (fmt === 'pdf') {
              artifacts.push({
                format: 'pdf',
                filename,
                data: generatePdfVector(result, traceConfig),
              });
            } else if (fmt === 'dxf') {
              artifacts.push({
                format: 'dxf',
                filename,
                data: encodeUtf8(
                  generateDxf(
                    result.edges,
                    result.stats.height,
                    traceConfig.output.dxf.compatibility_level,
                    traceConfig.curve_error_tolerance
                  )
                ),
              });
            }
          }
          detail = `${result.stats.outputShapes} bentuk · ${result.stats.detectedColors} warna`;
        } else {
          // Yield briefly so UI paints the active row state
          await new Promise((r) => window.setTimeout(r, 16));
          const upscaled = upscaleImageData(
            item.imageData.data,
            item.width,
            item.height,
            { scale: upscaleFactor, style: upscaleStyle }
          );
          const pngBytes = await imageDataToPngBytes(
            upscaled.data,
            upscaled.width,
            upscaled.height
          );
          const filename = sanitizeZipEntryName(
            `${item.name.replace(/\.[^.]+$/, '')}-${upscaleFactor}x`,
            'png',
            usedNames
          );
          artifacts.push({
            format: 'png',
            filename,
            data: pngBytes,
            store: true,
          });
          detail = `${upscaled.width}×${upscaled.height} px (${upscaled.effectiveScale}×)`;
        }

        const endMs =
          typeof performance !== 'undefined' ? performance.now() : Date.now();
        workingItems[i] = {
          ...workingItems[i],
          status: 'done',
          progressPct: 100,
          progressLabel: 'Selesai',
          durationMs: Math.max(0, endMs - startMs),
          detail,
          outputs: artifacts,
        };
      } catch (err: unknown) {
        const endMs =
          typeof performance !== 'undefined' ? performance.now() : Date.now();
        workingItems[i] = {
          ...workingItems[i],
          status: 'error',
          progressPct: 0,
          progressLabel: 'Gagal',
          durationMs: Math.max(0, endMs - startMs),
          errorMessage:
            err instanceof Error ? err.message : 'Gagal memproses berkas.',
        };
      }

      setItems([...workingItems]);
    }

    const built = buildZipFromItems(workingItems, mode, includeManifest);
    if (built) {
      setLastZipBytes(built.bytes);
      setLastZipName(built.filename);
    }

    setIsRunning(false);
  };

  const handleDownloadZip = () => {
    if (!lastZipBytes) return;
    triggerBytesDownload(
      lastZipBytes,
      'application/zip',
      lastZipName || buildBatchArchiveFilename(mode)
    );
  };

  const handleDownloadSingleArtifact = (artifact: BatchOutputArtifact) => {
    triggerBytesDownload(
      artifact.data,
      mimeForArtifact(artifact.format),
      artifact.filename
    );
  };

  return (
    <section
      id="batch"
      aria-label="Proses Massal Batch ke ZIP"
      className="max-w-[1320px] mx-auto px-4 sm:px-6 pt-5 pb-16 space-y-6"
    >
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-hairline pb-5">
        <div className="space-y-1.5 max-w-2xl">
          <p className="text-xs font-medium text-ink-subtle">
            Proses Massal · 100% Lokal di Browser · 0 Kredit
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
            Konversi &amp; Upscale Massal ke Arsip ZIP
          </h1>
          <p className="text-sm text-ink-muted leading-relaxed">
            Unggah banyak logo atau desain sekaligus untuk di-trace ke vektor atau di-upscale otomatis, lalu unduh seluruh hasil beserta laporan CSV dalam satu file ZIP.
          </p>
        </div>

        <div className="flex items-center gap-3 bg-surface-1 border border-hairline rounded-lg px-3.5 py-2.5 shrink-0 self-start md:self-auto">
          <div className="text-xs">
            <div className="text-ink-subtle">Batas paket Anda</div>
            <div className="font-mono tabular-nums font-semibold text-ink">
              {fileLimit} file / batch
            </div>
          </div>
          {!isUnlimited && planId !== 'studio' && (
            <button
              type="button"
              onClick={onOpenPricing}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-primary-text bg-surface-2 hover:bg-surface-3 border border-hairline-strong rounded-md cursor-pointer whitespace-nowrap"
            >
              <span>Studio 50 file</span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Mode Switcher */}
      <div
        role="tablist"
        aria-label="Pilih alat proses massal"
        className="inline-flex items-center gap-1 p-1 bg-surface-1 border border-hairline rounded-lg"
      >
        <button
          type="button"
          role="tab"
          aria-selected={batchTab === 'trace_upscale'}
          onClick={() => setBatchTab('trace_upscale')}
          className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
            batchTab === 'trace_upscale'
              ? 'bg-primary text-white'
              : 'text-ink-muted hover:text-ink'
          }`}
        >
          Trace &amp; Upscale
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={batchTab === 'convert'}
          onClick={() => setBatchTab('convert')}
          className={`px-3.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
            batchTab === 'convert'
              ? 'bg-primary text-white'
              : 'text-ink-muted hover:text-ink'
          }`}
        >
          Kompres &amp; Konversi
        </button>
      </div>

      {batchTab === 'convert' ? (
        <BatchConvertPanel fileLimit={fileLimit} />
      ) : (
      <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-5 items-start">
        {/* Left Settings Rail */}
        <aside className="bg-surface-1 border border-hairline rounded-xl p-4 sm:p-5 space-y-5 lg:sticky lg:top-[68px]">
          <div className="space-y-2">
            <span className="block text-xs font-semibold text-ink">
              Mode Proses
            </span>
            <div
              role="group"
              aria-label="Pilih mode proses massal"
              className="grid grid-cols-2 gap-1 p-1 bg-surface-2 border border-hairline rounded-lg"
            >
              <button
                type="button"
                disabled={isRunning}
                aria-pressed={mode === 'trace'}
                onClick={() => {
                  setMode('trace');
                  setLastZipBytes(null);
                }}
                className={`py-2 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  mode === 'trace'
                    ? 'bg-surface-3 text-ink'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Trace Vector
              </button>
              <button
                type="button"
                disabled={isRunning}
                aria-pressed={mode === 'upscale'}
                onClick={() => {
                  setMode('upscale');
                  setLastZipBytes(null);
                }}
                className={`py-2 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                  mode === 'upscale'
                    ? 'bg-surface-3 text-ink'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Upscale Lokal
              </button>
            </div>
          </div>

          {mode === 'trace' ? (
            <>
              <div className="space-y-2">
                <label
                  htmlFor="batch-preset"
                  className="block text-xs font-semibold text-ink"
                >
                  Preset Kualitas
                </label>
                <select
                  id="batch-preset"
                  disabled={isRunning}
                  value={preset}
                  onChange={(e) => setPreset(e.target.value as QualityPreset)}
                  className="w-full h-10 px-3 text-xs text-ink bg-surface-2 border border-hairline-strong rounded-lg focus:outline-none focus:border-primary cursor-pointer disabled:opacity-50"
                >
                  {QUALITY_PRESET_LIST.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-ink-subtle leading-snug">
                  {QUALITY_PRESET_LIST.find((p) => p.id === preset)?.description}
                </p>
              </div>

              <label className="flex items-start gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  disabled={isRunning}
                  checked={autoRemoveBg}
                  onChange={(e) => setAutoRemoveBg(e.target.checked)}
                  className="mt-0.5 accent-primary w-4 h-4 rounded cursor-pointer"
                />
                <span className="text-xs text-ink-muted leading-snug">
                  <strong className="font-medium text-ink block">
                    Hapus Latar Otomatis
                  </strong>
                  Buang warna latar tepi solid (putih/polos) saat proses trace.
                </span>
              </label>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-ink">
                    Format Keluaran
                  </span>
                  <span className="text-[11px] text-ink-subtle">
                    {selectedFormats.length} dipilih
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {VECTOR_FORMATS.map((fmt) => {
                    const allowed = canUseBatchVectorFormat(
                      fmt.id,
                      planId,
                      isUnlimited
                    );
                    const checked = allowed && formats[fmt.id];
                    return (
                      <button
                        key={fmt.id}
                        type="button"
                        disabled={isRunning}
                        aria-pressed={checked}
                        onClick={() => handleToggleFormat(fmt.id)}
                        className={`flex items-center justify-between px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer disabled:opacity-50 ${
                          checked
                            ? 'border-primary bg-primary/10 text-ink'
                            : 'border-hairline bg-surface-2 text-ink-muted hover:border-hairline-strong'
                        }`}
                      >
                        <div>
                          <div className="text-xs font-semibold font-mono">
                            {fmt.label}
                          </div>
                          <div className="text-[10px] text-ink-subtle">
                            {fmt.hint}
                          </div>
                        </div>
                        {!allowed && (
                          <Lock
                            className="w-3.5 h-3.5 text-ink-subtle shrink-0"
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })}
                </div>
                {!isUnlimited && planId === 'free' && (
                  <p className="text-[11px] text-ink-subtle leading-snug">
                    EPS, PDF &amp; DXF massal terbuka di paket Pro dan Studio.
                  </p>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="space-y-2">
                <span className="block text-xs font-semibold text-ink">
                  Skala Resolusi
                </span>
                <div className="grid grid-cols-2 gap-1 p-1 bg-surface-2 border border-hairline rounded-lg">
                  {([2, 4] as UpscaleFactor[]).map((factor) => (
                    <button
                      key={factor}
                      type="button"
                      disabled={isRunning}
                      aria-pressed={upscaleFactor === factor}
                      onClick={() => setUpscaleFactor(factor)}
                      className={`py-2 text-xs font-medium rounded-md cursor-pointer disabled:opacity-50 ${
                        upscaleFactor === factor
                          ? 'bg-surface-3 text-ink'
                          : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {factor}× PNG
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-semibold text-ink">
                  Gaya Upscale
                </span>
                <div className="grid grid-cols-2 gap-1 p-1 bg-surface-2 border border-hairline rounded-lg">
                  {(
                    [
                      ['crisp', 'Tajam (Logo)'],
                      ['smooth', 'Halus (Foto)'],
                    ] as Array<[UpscaleStyle, string]>
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      disabled={isRunning}
                      aria-pressed={upscaleStyle === id}
                      onClick={() => setUpscaleStyle(id)}
                      className={`py-2 text-xs font-medium rounded-md cursor-pointer disabled:opacity-50 ${
                        upscaleStyle === id
                          ? 'bg-surface-3 text-ink'
                          : 'text-ink-muted hover:text-ink'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          <div className="pt-3 border-t border-hairline space-y-3">
            <label className="flex items-center gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                disabled={isRunning}
                checked={includeManifest}
                onChange={(e) => setIncludeManifest(e.target.checked)}
                className="accent-primary w-4 h-4 rounded cursor-pointer"
              />
              <span className="text-xs text-ink-muted">
                Sertakan laporan CSV di dalam ZIP
              </span>
            </label>

            {isRunning ? (
              <button
                type="button"
                onClick={handleCancelRun}
                className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 text-xs font-semibold text-ink bg-surface-2 hover:bg-surface-3 border border-hairline-strong rounded-lg cursor-pointer transition-colors"
              >
                <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                <span>Hentikan Proses</span>
              </button>
            ) : lastZipBytes ? (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={handleDownloadZip}
                  className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 text-xs font-semibold text-white bg-primary hover:bg-primary-hover rounded-lg cursor-pointer transition-colors"
                >
                  <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                  <span className="font-mono tabular-nums">
                    Unduh ZIP ({formatFileSize(lastZipBytes.byteLength)})
                  </span>
                </button>
                <button
                  type="button"
                  disabled={items.length === 0}
                  onClick={() => void handleStartBatch()}
                  className="w-full h-9 inline-flex items-center justify-center gap-2 px-4 text-xs font-medium text-ink bg-surface-2 hover:bg-surface-3 border border-hairline-strong rounded-lg cursor-pointer transition-colors"
                >
                  <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                  <span>Proses Ulang ({items.length} file)</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={items.length === 0}
                onClick={() => void handleStartBatch()}
                className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 text-xs font-semibold text-white bg-primary hover:bg-primary-hover disabled:bg-surface-3 disabled:text-ink-subtle disabled:cursor-not-allowed rounded-lg cursor-pointer transition-colors"
              >
                <Play className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                <span>
                  Mulai Proses ({items.length} file)
                </span>
              </button>
            )}
          </div>
        </aside>

        {/* Right Dropzone & Queue */}
        <div className="space-y-4 min-w-0">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                void addFiles(e.target.files);
              }
              e.target.value = '';
            }}
          />

          <div
            onDragOver={(e) => {
              e.preventDefault();
              if (!isRunning) setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (!isRunning && e.dataTransfer.files?.length) {
                void addFiles(e.dataTransfer.files);
              }
            }}
            className={`rounded-xl border-2 border-dashed text-center transition-colors ${
              items.length > 0 ? 'px-5 py-4' : 'p-6 sm:p-8'
            } ${
              isDragging
                ? 'border-primary bg-primary/10'
                : 'border-hairline-strong bg-surface-1'
            }`}
          >
            <div className="max-w-md mx-auto space-y-3">
              <div className="w-11 h-11 rounded-xl bg-surface-2 border border-hairline flex items-center justify-center mx-auto">
                <FolderUp className="w-5 h-5 text-ink-muted" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-medium text-ink">
                  Seret banyak gambar ke sini atau pilih file
                </p>
                <p className="text-xs text-ink-subtle">
                  PNG, JPG, WebP, GIF, BMP · Tersisa{' '}
                  <span className="font-mono tabular-nums text-ink">
                    {Math.max(0, fileLimit - items.length)}
                  </span>{' '}
                  dari {fileLimit} slot
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={isRunning || items.length >= fileLimit}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-primary hover:bg-primary-hover disabled:opacity-50 rounded-lg cursor-pointer transition-colors"
                >
                  <FileImage className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Pilih Gambar</span>
                </button>
                <button
                  type="button"
                  disabled={isRunning || items.length >= fileLimit}
                  onClick={handleLoadDemoSamples}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-ink bg-surface-2 hover:bg-surface-3 border border-hairline-strong disabled:opacity-50 rounded-lg cursor-pointer transition-colors"
                >
                  <Layers className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
                  <span>Muat 3 Contoh Demo</span>
                </button>
              </div>
            </div>
          </div>

          {notice && (
            <div
              role="status"
              className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-2.5 text-xs text-warning"
            >
              {notice}
            </div>
          )}

          {/* Progress Strip */}
          {items.length > 0 && (
            <div className="bg-surface-1 border border-hairline rounded-xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-3 text-ink-muted">
                  <span className="font-semibold text-ink">
                    Antrean ({items.length}/{fileLimit})
                  </span>
                  <span className="font-mono tabular-nums">
                    {stats.done} selesai
                    {stats.failed > 0 ? ` · ${stats.failed} gagal` : ''}
                  </span>
                  {stats.totalOutBytes > 0 && (
                    <span className="font-mono tabular-nums text-ink-subtle">
                      Total hasil {formatFileSize(stats.totalOutBytes)}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={handleClearQueue}
                  className="text-ink-subtle hover:text-ink disabled:opacity-40 cursor-pointer"
                >
                  Bersihkan antrean
                </button>
              </div>
              <div
                className="w-full h-2 bg-surface-2 rounded-full overflow-hidden"
                role="progressbar"
                aria-valuenow={stats.progressPct}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Progres proses massal"
              >
                <div
                  className="h-full bg-primary transition-all duration-200"
                  style={{ width: `${stats.progressPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Queue Table */}
          {items.length > 0 && (
            <div className="bg-surface-1 border border-hairline rounded-xl overflow-hidden">
              <div className="divide-y divide-hairline">
                {items.map((item) => (
                  <div
                    key={item.id}
                    className="flex flex-col sm:flex-row sm:items-center gap-3 p-3.5 hover:bg-surface-2/40"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-12 h-12 rounded-lg bg-surface-2 border border-hairline overflow-hidden shrink-0 flex items-center justify-center">
                        {item.thumbnailUrl ? (
                          <img
                            src={item.thumbnailUrl}
                            alt=""
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <FileImage
                            className="w-5 h-5 text-ink-subtle"
                            aria-hidden="true"
                          />
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="text-xs font-medium text-ink truncate">
                          {item.name}
                        </div>
                        <div className="text-[11px] text-ink-subtle font-mono tabular-nums flex flex-wrap items-center gap-x-2">
                          <span>
                            {item.width}×{item.height} px
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatFileSize(item.sizeBytes)}</span>
                          {item.detail && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-ink-muted">{item.detail}</span>
                            </>
                          )}
                        </div>
                        {item.status === 'processing' && (
                          <div className="text-[11px] text-primary-text font-mono tabular-nums">
                            {item.progressLabel} ({item.progressPct}%)
                          </div>
                        )}
                        {item.status === 'error' && item.errorMessage && (
                          <div className="text-[11px] text-danger">
                            {item.errorMessage}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                      <div className="flex items-center gap-1.5 text-xs">
                        {item.status === 'done' && (
                          <>
                            <CheckCircle2
                              className="w-3.5 h-3.5 text-emerald-300"
                              aria-hidden="true"
                            />
                            <span className="text-emerald-300 font-medium">
                              Selesai
                            </span>
                          </>
                        )}
                        {item.status === 'error' && (
                          <>
                            <XCircle
                              className="w-3.5 h-3.5 text-danger"
                              aria-hidden="true"
                            />
                            <span className="text-danger font-medium">Gagal</span>
                          </>
                        )}
                        {item.status === 'ready' && (
                          <span className="text-ink-subtle">Siap</span>
                        )}
                      </div>

                      {item.outputs.map((art) => (
                        <button
                          key={art.filename}
                          type="button"
                          aria-label={`Unduh ${art.filename}`}
                          onClick={() => handleDownloadSingleArtifact(art)}
                          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-mono uppercase text-ink bg-surface-2 hover:bg-surface-3 border border-hairline-strong rounded cursor-pointer"
                        >
                          <Download className="w-3 h-3" aria-hidden="true" />
                          <span>{art.format}</span>
                        </button>
                      ))}

                      <button
                        type="button"
                        disabled={isRunning}
                        aria-label={`Hapus ${item.name}`}
                        onClick={() => handleRemoveItem(item.id)}
                        className="p-1.5 text-ink-subtle hover:text-danger disabled:opacity-40 rounded border border-transparent hover:border-hairline cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
      )}
    </section>
  );
};
