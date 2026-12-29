import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Columns2,
  Download,
  Image as ImageIcon,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  computeUpscaleTargetDimensions,
  MAX_UPSCALE_OUTPUT_DIM,
  UpscaleEngine,
  UpscaleFactor,
  upscaleImageData,
  UpscaleStyle,
} from '../engine/upscale';
import { MlServiceStatus, runMlUpscale } from '../services/mlInferenceClient';
import { CREDIT_COSTS } from '../services/plans';

interface DecodedImage {
  dataUrl: string;
  imageData: ImageData;
  width: number;
  height: number;
  fileName: string;
}

interface UpscaleRunMeta {
  scale: UpscaleFactor;
  effectiveScale: number;
  style: UpscaleStyle;
  engine: UpscaleEngine;
  engineLabel: string;
  width: number;
  height: number;
  notice: string | null;
}

interface UpscaleWorkspaceProps {
  mlStatus: MlServiceStatus | null;
  isSignedIn?: boolean;
  isUnlimited?: boolean;
  creditsRemaining?: number | null;
  onOpenPricing?: () => void;
  onConsumeGpuCredit?: (label: string) => Promise<void>;
  studioImage: {
    dataUrl: string;
    imageData: ImageData;
    fileName: string;
  } | null;
  onSendToTraceVector: (payload: {
    dataUrl: string;
    imageData: ImageData;
    fileName: string;
  }) => void;
}

type PreviewMode = 'split' | 'after' | 'before';

function decodeImageFile(file: File): Promise<DecodedImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('Format gambar tidak dapat dibaca.'));
      img.onload = () => {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          reject(new Error('Dimensi gambar tidak valid.'));
          return;
        }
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
          dataUrl: canvas.toDataURL('image/png'),
          imageData,
          width: w,
          height: h,
          fileName: file.name || 'gambar.png',
        });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function decodeDataUrl(
  dataUrl: string,
  expectedW: number,
  expectedH: number,
  fileName: string
): Promise<DecodedImage | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve(null);
    img.onload = () => {
      const w = img.naturalWidth || expectedW;
      const h = img.naturalHeight || expectedH;
      if (!w || !h) {
        resolve(null);
        return;
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      resolve({
        dataUrl: canvas.toDataURL('image/png'),
        imageData: ctx.getImageData(0, 0, w, h),
        width: w,
        height: h,
        fileName,
      });
    };
    img.src = dataUrl;
  });
}

function imageDataToDecoded(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  fileName: string
): DecodedImage | null {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const imageData = new ImageData(new Uint8ClampedArray(data), width, height);
  ctx.putImageData(imageData, 0, 0);
  return {
    dataUrl: canvas.toDataURL('image/png'),
    imageData,
    width,
    height,
    fileName,
  };
}

export const UpscaleWorkspace: React.FC<UpscaleWorkspaceProps> = ({
  mlStatus,
  isSignedIn = true,
  isUnlimited = false,
  creditsRemaining = null,
  onOpenPricing,
  onConsumeGpuCredit,
  studioImage,
  onSendToTraceVector,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const splitBoxRef = useRef<HTMLDivElement | null>(null);
  const draggingSplitRef = useRef(false);

  const [original, setOriginal] = useState<DecodedImage | null>(null);
  const [upscaled, setUpscaled] = useState<DecodedImage | null>(null);
  const [meta, setMeta] = useState<UpscaleRunMeta | null>(null);
  const [scale, setScale] = useState<UpscaleFactor>(2);
  const [style, setStyle] = useState<UpscaleStyle>('crisp');
  const [engine, setEngine] = useState<UpscaleEngine>('local');
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewMode, setPreviewMode] = useState<PreviewMode>('split');
  const [splitPos, setSplitPos] = useState(50);
  const [backdrop, setBackdrop] = useState<'checker' | 'light' | 'dark'>('checker');
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  const hfConfigured = Boolean(mlStatus?.configured);
  const hfUpscaleAvailable = Boolean(mlStatus?.upscaleAvailable);

  const target = useMemo(
    () =>
      original
        ? computeUpscaleTargetDimensions(original.width, original.height, scale)
        : null,
    [original, scale]
  );

  const handleLoadFile = useCallback(async (file: File) => {
    if (!file.type.startsWith('image/')) {
      setError('Mohon pilih file gambar (PNG, JPG, WebP, atau GIF).');
      return;
    }
    setError(null);
    try {
      const decoded = await decodeImageFile(file);
      setOriginal(decoded);
      setUpscaled(null);
      setMeta(null);
      setPreviewMode('before');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat gambar.');
    }
  }, []);

  const handleUseStudioImage = useCallback(() => {
    if (!studioImage) return;
    setError(null);
    setOriginal({
      dataUrl: studioImage.dataUrl,
      imageData: studioImage.imageData,
      width: studioImage.imageData.width,
      height: studioImage.imageData.height,
      fileName: studioImage.fileName,
    });
    setUpscaled(null);
    setMeta(null);
    setPreviewMode('before');
  }, [studioImage]);

  const handleRunUpscale = useCallback(async () => {
    if (!original || isProcessing || !target?.canUpscale) return;
    setIsProcessing(true);
    setError(null);
    try {
      let nextImage: DecodedImage | null = null;
      let usedEngine: UpscaleEngine = 'local';
      let engineLabel = style === 'crisp' ? 'Lokal Tajam' : 'Lokal Halus';
      let effectiveScale: number = scale;
      let notice: string | null = null;

      if (engine === 'huggingface') {
        const gpuCost = CREDIT_COSTS.ml_upscale;
        if (!isUnlimited && isSignedIn && creditsRemaining !== null && creditsRemaining < gpuCost) {
          notice = `Kredit tidak cukup (butuh ${gpuCost} kredit, tersisa ${creditsRemaining}). Otomatis beralih ke mesin Lokal gratis.`;
        } else {
          const mlRes = await runMlUpscale(original.dataUrl, scale);
          if (mlRes.active && mlRes.imageBase64 && mlRes.width && mlRes.height) {
            const cleanB64 = mlRes.imageBase64.replace(
              /^data:image\/(png|jpeg|jpg|webp);base64,/i,
              ''
            );
            const decoded = await decodeDataUrl(
              `data:image/png;base64,${cleanB64}`,
              mlRes.width,
              mlRes.height,
              original.fileName
            );
            if (decoded) {
              nextImage = decoded;
              usedEngine = 'huggingface';
              engineLabel = mlRes.modelVersion
                ? `HF ${mlRes.modelVersion}`
                : 'Hugging Face';
              effectiveScale =
                Math.round(
                  ((decoded.width / original.width +
                    decoded.height / original.height) /
                    2) *
                    100
                ) / 100;
              if (onConsumeGpuCredit) {
                await onConsumeGpuCredit(
                  `Upscale ${scale}× ${original.fileName}`
                );
              }
            } else {
              notice =
                'Gagal membaca hasil dari Hugging Face; otomatis beralih ke mesin Lokal.';
            }
          } else {
            notice =
              mlRes.reason ??
              'Upscale Hugging Face belum tersedia; otomatis beralih ke mesin Lokal.';
          }
        }
      }

      if (!nextImage) {
        await new Promise((resolve) => window.setTimeout(resolve, 16));
        const res = upscaleImageData(
          original.imageData.data,
          original.width,
          original.height,
          { scale, style }
        );
        nextImage = imageDataToDecoded(
          res.data,
          res.width,
          res.height,
          original.fileName
        );
        effectiveScale = res.effectiveScale;
        if (res.wasCapped && !notice) {
          notice = `Output dibatasi ke ${res.width}×${res.height} px agar memori browser tetap aman.`;
        }
      }

      if (!nextImage) {
        setError('Gagal menghasilkan gambar upscale.');
        return;
      }

      setUpscaled(nextImage);
      setMeta({
        scale,
        effectiveScale,
        style,
        engine: usedEngine,
        engineLabel,
        width: nextImage.width,
        height: nextImage.height,
        notice,
      });
      setPreviewMode('split');
      setSplitPos(50);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Terjadi kesalahan saat melakukan upscale.'
      );
    } finally {
      setIsProcessing(false);
    }
  }, [
    original,
    isProcessing,
    target,
    scale,
    style,
    engine,
    isSignedIn,
    isUnlimited,
    creditsRemaining,
    onConsumeGpuCredit,
  ]);

  const handleResetResult = useCallback(() => {
    setUpscaled(null);
    setMeta(null);
    setPreviewMode('before');
  }, []);

  const handleDownload = useCallback(() => {
    if (!upscaled) return;
    const baseName = upscaled.fileName.replace(/\.[^.]+$/, '') || 'naysoft-image';
    const suffix = meta ? `-${meta.effectiveScale}x` : '-upscaled';
    const a = document.createElement('a');
    a.href = upscaled.dataUrl;
    a.download = `${baseName}${suffix}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }, [upscaled, meta]);

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const el = splitBoxRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = Math.max(0, Math.min(100, ((clientX - rect.left) / rect.width) * 100));
    setSplitPos(pct);
  }, []);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!draggingSplitRef.current) return;
      updateSplitFromClientX(e.clientX);
    };
    const onUp = () => {
      draggingSplitRef.current = false;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [updateSplitFromClientX]);

  const backdropStyle =
    backdrop === 'light'
      ? 'bg-white'
      : backdrop === 'dark'
        ? 'bg-[#0f172a]'
        : 'bg-[linear-gradient(45deg,#cbd5e1_25%,transparent_25%),linear-gradient(-45deg,#cbd5e1_25%,transparent_25%),linear-gradient(45deg,transparent_75%,#cbd5e1_75%),linear-gradient(-45deg,transparent_75%,#cbd5e1_75%)] bg-[length:16px_16px] bg-[position:0_0,0_8px,8px_-8px,-8px_0] bg-[#e2e8f0]';

  return (
    <section
      id="upscale"
      aria-label="Alat Upscale Gambar"
      className="max-w-[1440px] lg:max-w-none mx-auto px-4 sm:px-6 lg:px-3 pt-3 pb-6 lg:pb-3 lg:h-[calc(100dvh-52px)] lg:flex lg:flex-col"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          setIsDraggingFile(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setIsDraggingFile(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFile(false);
        const file = e.dataTransfer.files?.[0];
        if (file) void handleLoadFile(file);
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        aria-label="Pilih gambar untuk upscale"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleLoadFile(file);
          e.target.value = '';
        }}
      />

      {error && (
        <div
          role="alert"
          className="mb-3 px-4 py-2.5 rounded-lg bg-surface-2 border border-danger/40 text-xs text-danger shrink-0"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-3 flex-1 min-h-0">
        {/* Panel Kiri: Sumber & Pengaturan Upscale */}
        <aside className="bg-surface-1 border border-hairline rounded-xl p-4 flex flex-col gap-4 lg:overflow-y-auto">
          <div>
            <h1 className="text-base font-semibold text-ink flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-primary-text shrink-0" aria-hidden="true" />
              <span>Upscale Gambar</span>
            </h1>
            <p className="text-xs text-ink-muted mt-1 leading-relaxed">
              Perbesar resolusi foto, ilustrasi, atau logo (2× / 4×) secara terpisah dari proses Trace Vector.
            </p>
          </div>

          {/* Sumber Gambar */}
          <div className="space-y-2 pt-3 border-t border-hairline">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-ink">Sumber Gambar</span>
              {original && (
                <span className="font-mono text-[11px] tabular-nums text-ink-subtle">
                  {original.width}×{original.height} px
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="w-full py-2 px-3 bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-ink text-xs font-medium rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{original ? 'Ganti Gambar' : 'Pilih Gambar'}</span>
            </button>

            {studioImage && (
              <button
                type="button"
                onClick={handleUseStudioImage}
                className="w-full py-1.5 px-3 bg-surface-1 hover:bg-surface-2 border border-hairline text-ink-muted hover:text-ink text-xs font-medium rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
              >
                <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Pakai gambar dari Trace Vector</span>
              </button>
            )}

            {original && (
              <div className="text-[11px] text-ink-subtle truncate" title={original.fileName}>
                {original.fileName}
              </div>
            )}
          </div>

          {/* Pengaturan Upscale */}
          <div className="space-y-3 pt-3 border-t border-hairline">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-ink">Faktor Pembesaran</span>
                <span className="font-mono text-[11px] tabular-nums text-ink-subtle">
                  {target ? `${target.width}×${target.height} px` : '-'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1 p-1 bg-surface-2 rounded-lg">
                {([2, 4] as UpscaleFactor[]).map((f) => (
                  <button
                    key={f}
                    type="button"
                    disabled={isProcessing}
                    onClick={() => setScale(f)}
                    className={`py-2 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                      scale === f
                        ? 'bg-surface-3 text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    {f}× Resolusi
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-ink">Gaya Hasil</div>
              <div className="grid grid-cols-2 gap-1 p-1 bg-surface-2 rounded-lg">
                {(
                  [
                    ['crisp', 'Tajam (Logo/Teks)'],
                    ['smooth', 'Halus (Foto)'],
                  ] as Array<[UpscaleStyle, string]>
                ).map(([s, label]) => (
                  <button
                    key={s}
                    type="button"
                    disabled={isProcessing}
                    onClick={() => setStyle(s)}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                      style === s
                        ? 'bg-surface-3 text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-ink">Mesin Upscale</span>
                <span className="font-mono text-[11px] text-ink-subtle">
                  {hfUpscaleAvailable ? 'HF siap' : hfConfigured ? 'HF tidur' : 'Lokal saja'}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1 p-1 bg-surface-2 rounded-lg">
                {(
                  [
                    ['local', 'Lokal (Cepat)'],
                    ['huggingface', 'HF Real-ESRGAN'],
                  ] as Array<[UpscaleEngine, string]>
                ).map(([e, label]) => (
                  <button
                    key={e}
                    type="button"
                    disabled={isProcessing}
                    onClick={() => setEngine(e)}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                      engine === e
                        ? 'bg-surface-3 text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {engine === 'huggingface' && isSignedIn && isUnlimited && (
                <div className="text-[11px] font-medium text-primary-text">
                  Akses Unlimited aktif · Tanpa potongan kredit GPU
                </div>
              )}
              {engine === 'huggingface' && isSignedIn && !isUnlimited && creditsRemaining !== null && (
                <div className="flex items-center justify-between gap-2 text-[11px] text-ink-subtle">
                  <span className="font-mono tabular-nums">
                    Biaya {CREDIT_COSTS.ml_upscale} kredit · Sisa {creditsRemaining}
                  </span>
                  {onOpenPricing && (
                    <button
                      type="button"
                      onClick={onOpenPricing}
                      className="text-primary-text hover:underline cursor-pointer"
                    >
                      Lihat Paket
                    </button>
                  )}
                </div>
              )}
              {engine === 'huggingface' && isSignedIn && !isUnlimited && creditsRemaining !== null && creditsRemaining < CREDIT_COSTS.ml_upscale && (
                <p className="text-[11px] text-warning leading-snug">
                  Kredit tidak mencukupi untuk GPU. Proses otomatis memakai mesin Lokal (0 kredit).
                </p>
              )}
              {engine === 'huggingface' && !isSignedIn && (
                <p className="text-[11px] text-warning leading-snug">
                  Masuk dengan akun Google terlebih dahulu untuk memakai GPU Hugging Face; jika belum masuk, proses otomatis memakai mesin Lokal.
                </p>
              )}
              {engine === 'huggingface' && !hfUpscaleAvailable && (
                <p className="text-[11px] text-warning leading-snug">
                  {hfConfigured
                    ? 'Model upscale di Hugging Face belum aktif. Akan otomatis memakai mesin Lokal.'
                    : 'Server Hugging Face belum dikonfigurasi. Akan otomatis memakai mesin Lokal.'}
                </p>
              )}
            </div>

            {original && target?.wasCapped && (
              <p className="text-[11px] text-ink-subtle leading-snug">
                {target.canUpscale
                  ? `Dibatasi otomatis ke ${target.width}×${target.height} px (maks ${MAX_UPSCALE_OUTPUT_DIM} px).`
                  : `Gambar sudah mencapai batas resolusi maksimum (${MAX_UPSCALE_OUTPUT_DIM} px).`}
              </p>
            )}

            <button
              type="button"
              disabled={isProcessing || !original || !target?.canUpscale}
              onClick={() => void handleRunUpscale()}
              className="w-full py-2.5 px-4 bg-primary hover:bg-primary-hover disabled:bg-surface-3 disabled:text-ink-subtle disabled:cursor-not-allowed text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
            >
              {isProcessing ? 'Memproses Upscale...' : `Upscale ${scale}× Sekarang`}
            </button>
          </div>

          {/* Hasil & Aksi */}
          {upscaled && meta && (
            <div className="pt-3 border-t border-hairline space-y-2.5 text-xs">
              <div className="p-3 rounded-lg bg-surface-2 border border-hairline space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink">
                    Hasil {meta.effectiveScale}×
                  </span>
                  <span className="font-mono text-[11px] tabular-nums text-ink-muted">
                    {meta.width}×{meta.height} px
                  </span>
                </div>
                <div className="text-[11px] text-ink-subtle">
                  Mesin: {meta.engineLabel}
                </div>
                {meta.notice && (
                  <p className="text-[11px] text-warning leading-snug pt-0.5">
                    {meta.notice}
                  </p>
                )}
              </div>

              <button
                type="button"
                onClick={handleDownload}
                className="w-full py-2 px-3 bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-ink text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Unduh PNG Hasil Upscale</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  onSendToTraceVector({
                    dataUrl: upscaled.dataUrl,
                    imageData: upscaled.imageData,
                    fileName: upscaled.fileName,
                  })
                }
                className="w-full py-2 px-3 bg-surface-1 hover:bg-surface-2 border border-hairline text-primary-text text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text"
              >
                <span>Kirim ke Trace Vector</span>
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={handleResetResult}
                className="w-full py-1.5 px-3 text-ink-subtle hover:text-ink text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text rounded-lg"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                <span>Hapus Hasil</span>
              </button>
            </div>
          )}
        </aside>

        {/* Area Pratinjau Kanan */}
        <div className="bg-surface-1 border border-hairline rounded-xl flex flex-col min-h-[420px] lg:min-h-0 overflow-hidden">
          <div className="px-3 py-2 border-b border-hairline flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div
              role="tablist"
              aria-label="Mode pratinjau upscale"
              className="flex items-center gap-1 p-0.5 bg-surface-2 rounded-lg"
            >
              {(
                [
                  ['split', 'Split Sebelum / Sesudah', Columns2],
                  ['after', 'Hasil Upscale', Sparkles],
                  ['before', 'Gambar Asli', ImageIcon],
                ] as const
              ).map(([mode, label, Icon]) => {
                const disabled = mode !== 'before' && !upscaled;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="tab"
                    disabled={disabled}
                    aria-selected={previewMode === mode}
                    onClick={() => setPreviewMode(mode)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                      previewMode === mode
                        ? 'bg-surface-3 text-ink'
                        : 'text-ink-muted hover:text-ink'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span className="hidden sm:inline">{label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1 p-0.5 bg-surface-2 rounded-lg">
              {(
                [
                  ['checker', 'Alfa'],
                  ['light', 'Terang'],
                  ['dark', 'Gelap'],
                ] as const
              ).map(([bg, label]) => (
                <button
                  key={bg}
                  type="button"
                  onClick={() => setBackdrop(bg)}
                  className={`px-2 py-1 text-xs font-medium rounded transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-text ${
                    backdrop === bg
                      ? 'bg-surface-3 text-ink'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div
            className={`relative flex-1 min-h-0 flex items-center justify-center p-4 overflow-auto ${backdropStyle} ${
              isDraggingFile ? 'ring-2 ring-inset ring-primary' : ''
            }`}
          >
            {!original ? (
              <div className="max-w-sm w-full bg-surface-1/95 border border-dashed border-hairline-strong rounded-xl p-8 text-center space-y-3 shadow-lg">
                <div className="w-11 h-11 rounded-xl bg-surface-2 border border-hairline text-primary-text flex items-center justify-center mx-auto">
                  <Sparkles className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="text-sm font-semibold text-ink">
                  Unggah gambar untuk di-upscale
                </div>
                <p className="text-xs text-ink-muted leading-relaxed">
                  Tarik dan lepaskan file PNG, JPG, atau WebP ke sini, atau pilih dari perangkat Anda.
                </p>
                <div className="flex flex-col gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => inputRef.current?.click()}
                    className="w-full py-2 px-4 bg-primary hover:bg-primary-hover text-white text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Pilih Gambar</span>
                  </button>
                  {studioImage && (
                    <button
                      type="button"
                      onClick={handleUseStudioImage}
                      className="w-full py-2 px-4 bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-ink text-xs font-medium rounded-lg cursor-pointer transition-colors"
                    >
                      Pakai gambar dari Trace Vector
                    </button>
                  )}
                </div>
              </div>
            ) : previewMode === 'split' && upscaled ? (
              <div
                ref={splitBoxRef}
                onPointerDown={(e) => {
                  draggingSplitRef.current = true;
                  updateSplitFromClientX(e.clientX);
                }}
                className="relative max-w-full max-h-full select-none cursor-ew-resize shadow-lg rounded overflow-hidden"
              >
                <img
                  src={upscaled.dataUrl}
                  alt="Hasil upscale"
                  draggable={false}
                  className="block max-w-full max-h-[calc(100dvh-210px)] object-contain"
                />
                <div
                  className="absolute inset-0 overflow-hidden pointer-events-none"
                  style={{ clipPath: `inset(0 ${100 - splitPos}% 0 0)` }}
                >
                  <img
                    src={original.dataUrl}
                    alt="Gambar asli"
                    draggable={false}
                    className="block w-full h-full object-contain"
                  />
                </div>
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.65)] pointer-events-none"
                  style={{ left: `${splitPos}%` }}
                >
                  <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-surface-1 border border-hairline-strong text-ink flex items-center justify-center shadow-md">
                    <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </div>
                </div>
                <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/65 text-white text-[11px] font-medium pointer-events-none">
                  Asli ({original.width}×{original.height})
                </span>
                <span className="absolute top-2 right-2 px-2 py-0.5 rounded bg-black/65 text-white text-[11px] font-medium pointer-events-none">
                  Upscale ({upscaled.width}×{upscaled.height})
                </span>
              </div>
            ) : (
              <img
                src={previewMode === 'after' && upscaled ? upscaled.dataUrl : original.dataUrl}
                alt={previewMode === 'after' && upscaled ? 'Hasil upscale' : 'Gambar asli'}
                className="max-w-full max-h-[calc(100dvh-210px)] object-contain shadow-lg rounded"
              />
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
