import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Download,
  FileDown,
  FileImage,
  FolderUp,
  Play,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  buildBatchZipBytes,
  BatchZipEntry,
  encodeUtf8,
  formatFileSize,
} from '../services/batchHelpers';
import {
  buildConvertedFilename,
  buildMultiImagePdfBytes,
  computeResizeDimensions,
  computeSavingsPercent,
  ConvertOutputFormat,
  getMimeForFormat,
  PdfImagePage,
} from '../services/convertHelpers';
import { SAMPLE_IMAGES } from '../engine/sampleImages';

interface BatchConvertPanelProps {
  fileLimit: number;
}

interface ConvertQueueItem {
  id: string;
  name: string;
  originalBytes: number;
  width: number;
  height: number;
  thumbnailUrl: string;
  sourceDataUrl: string;
  status: 'ready' | 'processing' | 'done' | 'error';
  outputBytes?: number;
  outputWidth?: number;
  outputHeight?: number;
  outputFilename?: string;
  outputData?: Uint8Array;
  outputMime?: string;
  usedFallbackMime?: string;
  errorMessage?: string;
}

const FORMAT_OPTIONS: Array<{ id: ConvertOutputFormat; label: string; hint: string }> = [
  { id: 'webp', label: 'WebP', hint: 'Ringan web' },
  { id: 'jpeg', label: 'JPG', hint: 'Foto/cetak' },
  { id: 'png', label: 'PNG', hint: 'Transparan' },
  { id: 'avif', label: 'AVIF', hint: 'Modern' },
  { id: 'pdf', label: 'PDF', hint: '1 dokumen' },
];

const RESIZE_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0, label: 'Ukuran Asli' },
  { value: 1920, label: 'Maks 1920 px' },
  { value: 1280, label: 'Maks 1280 px' },
  { value: 800, label: 'Maks 800 px' },
];

function createConvertId(): string {
  return `c-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function triggerDownload(bytes: Uint8Array, mime: string, filename: string): void {
  const safeBytes = new Uint8Array(bytes.byteLength);
  safeBytes.set(bytes);
  const blob = new Blob([safeBytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal membaca berkas gambar.'));
    img.src = src;
  });
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Format berkas tidak terbaca.'));
      }
    };
    reader.onerror = () => reject(new Error('Gagal memuat berkas.'));
    reader.readAsDataURL(file);
  });
}

function canvasToBytes(
  canvas: HTMLCanvasElement,
  mime: string,
  quality: number
): Promise<{ bytes: Uint8Array; actualMime: string }> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('Browser gagal mengenkode format ini.'));
          return;
        }
        const buf = await blob.arrayBuffer();
        resolve({ bytes: new Uint8Array(buf), actualMime: blob.type || mime });
      },
      mime,
      quality
    );
  });
}

function probeBrowserMimeSupport(mime: string): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const c = document.createElement('canvas');
    c.width = 4;
    c.height = 4;
    const url = c.toDataURL(mime, 0.7);
    return url.startsWith(`data:${mime}`);
  } catch {
    return false;
  }
}

export const BatchConvertPanel: React.FC<BatchConvertPanelProps> = ({ fileLimit }) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [items, setItems] = useState<ConvertQueueItem[]>([]);
  const [outputFormat, setOutputFormat] = useState<ConvertOutputFormat>('webp');
  const [quality, setQuality] = useState<number>(82);
  const [maxSidePx, setMaxSidePx] = useState<number>(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [archiveBytes, setArchiveBytes] = useState<Uint8Array | null>(null);
  const [archiveName, setArchiveName] = useState('');
  const [archiveMime, setArchiveMime] = useState('application/zip');
  const [notice, setNotice] = useState<string | null>(null);

  const avifSupported = useMemo(() => probeBrowserMimeSupport('image/avif'), []);

  useEffect(() => {
    setArchiveBytes(null);
    setNotice(null);
  }, [outputFormat, quality, maxSidePx]);

  const totals = useMemo(() => {
    const done = items.filter((i) => i.status === 'done' && typeof i.outputBytes === 'number');
    const origSum = done.reduce((acc, i) => acc + i.originalBytes, 0);
    const outSum = done.reduce((acc, i) => acc + (i.outputBytes ?? 0), 0);
    const queueOrig = items.reduce((acc, i) => acc + i.originalBytes, 0);
    return {
      doneCount: done.length,
      origSum,
      outSum,
      queueOrig,
      savingsPct: computeSavingsPercent(origSum, outSum),
    };
  }, [items]);

  const addFiles = useCallback(
    async (fileList: FileList | File[]) => {
      setNotice(null);
      const files = Array.from(fileList).filter((f) => f.type.startsWith('image/'));
      if (files.length === 0) {
        setNotice('Pilih berkas gambar (PNG, JPG, WebP, AVIF, atau BMP).');
        return;
      }
      const remainingSlots = Math.max(0, fileLimit - items.length);
      if (remainingSlots <= 0) {
        setNotice(`Batas paket tercapai (${fileLimit} file). Hapus beberapa item untuk menambah baru.`);
        return;
      }
      const accepted = files.slice(0, remainingSlots);
      if (accepted.length < files.length) {
        setNotice(`Hanya ${accepted.length} file pertama ditambahkan sesuai batas ${fileLimit} file.`);
      }

      const loaded: ConvertQueueItem[] = [];
      for (const file of accepted) {
        try {
          const dataUrl = await fileToDataUrl(file);
          const img = await loadHtmlImage(dataUrl);
          loaded.push({
            id: createConvertId(),
            name: file.name,
            originalBytes: file.size,
            width: img.naturalWidth || img.width,
            height: img.naturalHeight || img.height,
            thumbnailUrl: dataUrl,
            sourceDataUrl: dataUrl,
            status: 'ready',
          });
        } catch {
          // Skip unreadable files
        }
      }
      if (loaded.length > 0) {
        setItems((prev) => [...prev, ...loaded]);
        setArchiveBytes(null);
      }
    },
    [fileLimit, items.length]
  );

  const handleLoadSamples = useCallback(async () => {
    setNotice(null);
    const remainingSlots = Math.max(0, fileLimit - items.length);
    if (remainingSlots <= 0) {
      setNotice(`Batas paket tercapai (${fileLimit} file).`);
      return;
    }
    const sampleSubset = SAMPLE_IMAGES.slice(0, Math.min(3, remainingSlots));
    const loaded: ConvertQueueItem[] = [];
    for (let i = 0; i < sampleSubset.length; i++) {
      const sample = sampleSubset[i];
      try {
        const scale = 2;
        const w = sample.width * scale;
        const h = sample.height * scale;
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        if (!ctx) continue;
        ctx.scale(scale, scale);
        sample.renderToCanvas(ctx, sample.width, sample.height);
        const dataUrl = c.toDataURL('image/png');
        const blob = await new Promise<Blob | null>((resolve) =>
          c.toBlob((b) => resolve(b), 'image/png')
        );
        loaded.push({
          id: createConvertId(),
          name: `${sample.id || `sampel-${i + 1}`}.png`,
          originalBytes: blob?.size || Math.round(dataUrl.length * 0.75),
          width: w,
          height: h,
          thumbnailUrl: dataUrl,
          sourceDataUrl: dataUrl,
          status: 'ready',
        });
      } catch {
        // Ignore broken sample render
      }
    }
    if (loaded.length > 0) {
      setItems((prev) => [...prev, ...loaded]);
      setArchiveBytes(null);
    }
  }, [fileLimit, items.length]);

  const handleRemove = (id: string) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
    setArchiveBytes(null);
  };

  const handleClearAll = () => {
    setItems([]);
    setArchiveBytes(null);
    setNotice(null);
  };

  const handleProcessAll = async () => {
    if (items.length === 0 || isRunning) return;
    setIsRunning(true);
    setArchiveBytes(null);
    setNotice(null);

    const working: ConvertQueueItem[] = items.map((it) => ({
      ...it,
      status: 'ready',
      outputBytes: undefined,
      outputData: undefined,
      errorMessage: undefined,
      usedFallbackMime: undefined,
    }));
    setItems([...working]);

    const pdfPages: PdfImagePage[] = [];
    const zipEntries: BatchZipEntry[] = [];
    const csvRows: string[] = [
      'nama_asli,nama_hasil,ukuran_asli_bytes,ukuran_hasil_bytes,hemat_persen,dimensi_hasil',
    ];
    let fallbackToWebpCount = 0;

    for (let i = 0; i < working.length; i++) {
      working[i] = { ...working[i], status: 'processing' };
      setItems([...working]);

      try {
        const img = await loadHtmlImage(working[i].sourceDataUrl);
        const natW = img.naturalWidth || img.width;
        const natH = img.naturalHeight || img.height;
        const dims = computeResizeDimensions(natW, natH, maxSidePx);

        const canvas = document.createElement('canvas');
        canvas.width = dims.width;
        canvas.height = dims.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Canvas tidak tersedia di browser.');
        }

        if (outputFormat === 'jpeg' || outputFormat === 'pdf') {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, dims.width, dims.height);
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, dims.width, dims.height);

        const targetMime =
          outputFormat === 'avif' && !avifSupported
            ? 'image/webp'
            : getMimeForFormat(outputFormat);
        const effectiveFormat: ConvertOutputFormat =
          outputFormat === 'avif' && !avifSupported ? 'webp' : outputFormat;

        if (outputFormat === 'avif' && !avifSupported) {
          fallbackToWebpCount += 1;
        }

        const q = Math.max(0.1, Math.min(1, quality / 100));
        const { bytes, actualMime } = await canvasToBytes(canvas, targetMime, q);

        const outFilename =
          outputFormat === 'pdf'
            ? buildConvertedFilename(working[i].name, 'jpeg')
            : buildConvertedFilename(working[i].name, effectiveFormat);

        if (outputFormat === 'pdf') {
          pdfPages.push({
            jpegBytes: bytes,
            widthPx: dims.width,
            heightPx: dims.height,
          });
        } else {
          zipEntries.push({
            filename: outFilename,
            data: bytes,
            store: true,
          });
        }

        const pct = computeSavingsPercent(working[i].originalBytes, bytes.length);
        csvRows.push(
          `"${working[i].name.replace(/"/g, '""')}","${outFilename}",${working[i].originalBytes},${bytes.length},${pct},"${dims.width}x${dims.height}"`
        );

        working[i] = {
          ...working[i],
          status: 'done',
          outputBytes: bytes.length,
          outputWidth: dims.width,
          outputHeight: dims.height,
          outputFilename: outFilename,
          outputData: bytes,
          outputMime: actualMime,
          usedFallbackMime:
            outputFormat === 'avif' && !avifSupported ? 'WebP' : undefined,
        };
      } catch (err) {
        working[i] = {
          ...working[i],
          status: 'error',
          errorMessage: err instanceof Error ? err.message : 'Gagal mengonversi gambar.',
        };
      }

      setItems([...working]);
    }

    if (outputFormat === 'pdf') {
      if (pdfPages.length > 0) {
        const pdfBytes = buildMultiImagePdfBytes(pdfPages);
        setArchiveBytes(pdfBytes);
        setArchiveMime('application/pdf');
        setArchiveName(`naysoft-dokumen-${pdfPages.length}hal.pdf`);
      }
    } else if (zipEntries.length > 0) {
      zipEntries.push({
        filename: 'laporan-kompresi.csv',
        data: encodeUtf8(csvRows.join('\n')),
      });
      const zipBytes = buildBatchZipBytes(zipEntries);
      setArchiveBytes(zipBytes);
      setArchiveMime('application/zip');
      setArchiveName(`naysoft-konversi-${outputFormat}-${zipEntries.length - 1}file.zip`);
    }

    if (fallbackToWebpCount > 0) {
      setNotice(
        'Browser ini belum mendukung enkoding AVIF secara lokal; file otomatis dikonversi ke WebP agar ukuran tetap hemat.'
      );
    }

    setIsRunning(false);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-6 items-start">
      {/* Control Rail */}
      <aside className="bg-surface-1 border border-hairline rounded-xl p-5 space-y-5 lg:sticky lg:top-[76px]">
        <div className="space-y-2.5">
          <label className="text-xs font-medium text-ink block">
            Format Keluaran
          </label>
          <div className="grid grid-cols-3 gap-1.5">
            {FORMAT_OPTIONS.map((fmt) => {
              const active = outputFormat === fmt.id;
              return (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => setOutputFormat(fmt.id)}
                  aria-pressed={active}
                  className={`px-2.5 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                    active
                      ? 'bg-primary-muted border-primary text-ink'
                      : 'bg-surface-2 border-hairline text-ink-muted hover:text-ink hover:border-hairline-strong'
                  }`}
                >
                  <div className="text-xs font-semibold">{fmt.label}</div>
                  <div className="text-[10px] text-ink-subtle truncate">{fmt.hint}</div>
                </button>
              );
            })}
          </div>
          {outputFormat === 'avif' && !avifSupported && (
            <p className="text-[11px] text-warning leading-relaxed">
              Browser Anda tidak mendukung encoder AVIF lokal — hasil akan memakai WebP.
            </p>
          )}
        </div>

        {/* Quality Slider */}
        {outputFormat !== 'png' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-ink">Kualitas Kompresi</span>
              <span className="font-mono tabular-nums text-primary-text font-semibold">
                {quality}%
              </span>
            </div>
            <input
              type="range"
              min={30}
              max={98}
              step={2}
              value={quality}
              onChange={(e) => setQuality(Number(e.target.value))}
              aria-label="Kualitas kompresi"
              className="w-full accent-primary cursor-pointer"
            />
            <div className="flex justify-between text-[10px] text-ink-subtle">
              <span>Ukuran kecil</span>
              <span>Seimbang</span>
              <span>Tajam</span>
            </div>
          </div>
        )}

        {/* Resize Preset */}
        <div className="space-y-2">
          <label className="text-xs font-medium text-ink block">
            Batas Ukuran Sisi Terpanjang
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            {RESIZE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setMaxSidePx(opt.value)}
                aria-pressed={maxSidePx === opt.value}
                className={`px-2.5 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                  maxSidePx === opt.value
                    ? 'bg-primary-muted border-primary text-ink font-medium'
                    : 'bg-surface-2 border-hairline text-ink-muted hover:text-ink'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Summary KPIs */}
        {totals.doneCount > 0 && (
          <div className="bg-surface-2/70 border border-hairline rounded-lg p-3 space-y-1.5 text-xs">
            <div className="flex justify-between text-ink-muted">
              <span>Ukuran asli</span>
              <span className="font-mono tabular-nums text-ink">
                {formatFileSize(totals.origSum)}
              </span>
            </div>
            <div className="flex justify-between text-ink-muted">
              <span>Ukuran hasil</span>
              <span className="font-mono tabular-nums text-ink">
                {formatFileSize(totals.outSum)}
              </span>
            </div>
            <div className="flex justify-between pt-1 border-t border-hairline">
              <span className="font-medium text-ink">Penghematan</span>
              <span
                className={`font-mono tabular-nums font-semibold ${
                  totals.savingsPct >= 0 ? 'text-emerald-300' : 'text-warning'
                }`}
              >
                {totals.savingsPct >= 0 ? `-${totals.savingsPct}%` : `+${Math.abs(totals.savingsPct)}%`}
              </span>
            </div>
          </div>
        )}

        {/* Primary Actions */}
        <div className="space-y-2 pt-1">
          <button
            type="button"
            disabled={items.length === 0 || isRunning}
            onClick={() => void handleProcessAll()}
            className="w-full py-2.5 px-4 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-45 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            {isRunning
              ? 'Memproses…'
              : outputFormat === 'pdf'
                ? `Gabung ${items.length} Gambar ke PDF`
                : `Konversi ${items.length} File`}
          </button>

          {archiveBytes && (
            <button
              type="button"
              onClick={() => triggerDownload(archiveBytes, archiveMime, archiveName)}
              className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {outputFormat === 'pdf' ? (
                <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Archive className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {outputFormat === 'pdf' ? 'Unduh Dokumen PDF' : 'Unduh Semua (.ZIP)'}
            </button>
          )}
        </div>
      </aside>

      {/* Queue & Dropzone */}
      <div className="space-y-4 min-w-0">
        {/* Dropzone */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDragging(false);
            if (e.dataTransfer.files) {
              void addFiles(e.dataTransfer.files);
            }
          }}
          className={`border border-dashed rounded-xl p-6 text-center transition-colors ${
            isDragging
              ? 'border-primary bg-primary-muted/40'
              : 'border-hairline-strong bg-surface-1 hover:border-primary/60'
          }`}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) {
                void addFiles(e.target.files);
              }
              e.target.value = '';
            }}
          />
          <FolderUp className="w-7 h-7 text-primary-text mx-auto mb-2.5" aria-hidden="true" />
          <p className="text-sm font-medium text-ink">
            Tarik &amp; lepas banyak gambar untuk dikompres atau dikonversi
          </p>
          <p className="text-xs text-ink-subtle mt-1">
            PNG, JPG, WebP, AVIF, BMP · Maks {fileLimit} file · 100% lokal di browser (0 kredit)
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 mt-4">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="px-4 py-2 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-xs font-medium text-ink cursor-pointer"
            >
              Pilih Gambar
            </button>
            <button
              type="button"
              onClick={() => void handleLoadSamples()}
              className="px-4 py-2 rounded-lg bg-transparent hover:bg-surface-2 border border-hairline text-xs font-medium text-ink-muted hover:text-ink cursor-pointer"
            >
              Muat 3 Contoh Demo
            </button>
            {items.length > 0 && (
              <button
                type="button"
                onClick={handleClearAll}
                className="px-3 py-2 rounded-lg text-xs text-ink-subtle hover:text-red-300 cursor-pointer"
              >
                Kosongkan Antrean
              </button>
            )}
          </div>
        </div>

        {notice && (
          <div className="bg-surface-2 border border-hairline-strong rounded-lg px-4 py-2.5 text-xs text-ink-muted">
            {notice}
          </div>
        )}

        {/* File List */}
        {items.length === 0 ? (
          <div className="bg-surface-1 border border-hairline rounded-xl p-10 text-center space-y-2">
            <FileImage className="w-8 h-8 text-ink-subtle mx-auto" aria-hidden="true" />
            <p className="text-sm text-ink-muted">Belum ada file di antrean konversi.</p>
            <p className="text-xs text-ink-subtle">
              Pilih beberapa gambar atau klik &ldquo;Muat 3 Contoh Demo&rdquo; untuk mencoba langsung.
            </p>
          </div>
        ) : (
          <div className="bg-surface-1 border border-hairline rounded-xl divide-y divide-hairline overflow-hidden">
            {items.map((item) => {
              const savedPct =
                typeof item.outputBytes === 'number'
                  ? computeSavingsPercent(item.originalBytes, item.outputBytes)
                  : null;
              return (
                <div
                  key={item.id}
                  className="p-3.5 flex items-center gap-3.5 hover:bg-surface-2/40 transition-colors"
                >
                  <img
                    src={item.thumbnailUrl}
                    alt={item.name}
                    className="w-12 h-12 rounded-lg object-cover border border-hairline bg-surface-2 shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-medium text-ink truncate">
                        {item.name}
                      </span>
                      {item.status === 'done' && (
                        <CheckCircle2
                          className="w-3.5 h-3.5 text-emerald-400 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      {item.status === 'error' && (
                        <XCircle
                          className="w-3.5 h-3.5 text-red-400 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-ink-subtle flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>
                        {item.width}×{item.height} px · {formatFileSize(item.originalBytes)}
                      </span>
                      {item.status === 'done' && typeof item.outputBytes === 'number' && (
                        <span className="text-ink-muted">
                          → {item.outputWidth}×{item.outputHeight} px ·{' '}
                          {formatFileSize(item.outputBytes)}
                          {item.usedFallbackMime ? ` (${item.usedFallbackMime})` : ''}
                        </span>
                      )}
                      {savedPct !== null && (
                        <span
                          className={
                            savedPct >= 0
                              ? 'text-emerald-300 font-semibold'
                              : 'text-warning font-semibold'
                          }
                        >
                          {savedPct >= 0 ? `Hemat ${savedPct}%` : `+${Math.abs(savedPct)}%`}
                        </span>
                      )}
                      {item.status === 'error' && (
                        <span className="text-red-300">{item.errorMessage}</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {item.status === 'done' &&
                      item.outputData &&
                      item.outputFilename &&
                      outputFormat !== 'pdf' && (
                        <button
                          type="button"
                          onClick={() =>
                            triggerDownload(
                              item.outputData!,
                              item.outputMime || 'application/octet-stream',
                              item.outputFilename!
                            )
                          }
                          aria-label={`Unduh ${item.outputFilename}`}
                          className="p-2 rounded-lg border border-hairline-strong bg-surface-2 hover:bg-surface-3 text-ink cursor-pointer"
                        >
                          <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      )}
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => handleRemove(item.id)}
                      aria-label={`Hapus ${item.name}`}
                      className="p-2 rounded-lg border border-hairline hover:border-red-500/40 text-ink-subtle hover:text-red-300 cursor-pointer disabled:opacity-40"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
