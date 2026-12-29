import React, { useMemo, useState } from 'react';
import { Download, RotateCcw, Sparkles } from 'lucide-react';
import {
  computeUpscaleTargetDimensions,
  MAX_UPSCALE_OUTPUT_DIM,
  UpscaleEngine,
  UpscaleFactor,
  UpscaleStyle,
} from '../engine/upscale';

export interface ActiveUpscaleInfo {
  scale: UpscaleFactor;
  effectiveScale: number;
  style: UpscaleStyle;
  engine: UpscaleEngine;
  engineLabel: string;
  originalWidth: number;
  originalHeight: number;
  width: number;
  height: number;
  notice: string | null;
}

interface UpscaleCardProps {
  originalWidth: number;
  originalHeight: number;
  upscaleInfo: ActiveUpscaleInfo | null;
  isUpscaling: boolean;
  hfConfigured: boolean;
  hfUpscaleAvailable: boolean;
  onUpscale: (
    scale: UpscaleFactor,
    style: UpscaleStyle,
    engine: UpscaleEngine
  ) => void;
  onResetUpscale: () => void;
  onDownloadUpscaled: () => void;
}

export const UpscaleCard: React.FC<UpscaleCardProps> = ({
  originalWidth,
  originalHeight,
  upscaleInfo,
  isUpscaling,
  hfConfigured,
  hfUpscaleAvailable,
  onUpscale,
  onResetUpscale,
  onDownloadUpscaled,
}) => {
  const [scale, setScale] = useState<UpscaleFactor>(2);
  const [style, setStyle] = useState<UpscaleStyle>('crisp');
  const [engine, setEngine] = useState<UpscaleEngine>('local');

  const target = useMemo(
    () => computeUpscaleTargetDimensions(originalWidth, originalHeight, scale),
    [originalWidth, originalHeight, scale]
  );

  const hasImage = originalWidth > 0 && originalHeight > 0;

  return (
    <div className="pt-2 border-t border-hairline space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-ink inline-flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-primary-text" aria-hidden="true" />
          <span>Upscale Gambar</span>
        </span>
        <span className="font-mono text-xs tabular-nums text-ink-subtle">
          {hasImage ? `${target.width}×${target.height} px` : '-'}
        </span>
      </div>

      {/* Skala */}
      <div className="grid grid-cols-2 gap-1 p-1 bg-surface-2 rounded-lg">
        {([2, 4] as UpscaleFactor[]).map((f) => (
          <button
            key={f}
            type="button"
            disabled={isUpscaling || !hasImage}
            onClick={() => setScale(f)}
            className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
              scale === f
                ? 'bg-surface-3 text-ink'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            {f}× Resolusi
          </button>
        ))}
      </div>

      {/* Gaya & Engine */}
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1">
          <div className="text-[11px] font-medium text-ink-muted">Gaya</div>
          <div className="grid grid-cols-2 gap-1 p-0.5 bg-surface-2 rounded-lg">
            {(
              [
                ['crisp', 'Tajam'],
                ['smooth', 'Halus'],
              ] as Array<[UpscaleStyle, string]>
            ).map(([s, label]) => (
              <button
                key={s}
                type="button"
                disabled={isUpscaling || !hasImage}
                onClick={() => setStyle(s)}
                className={`py-1 px-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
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

        <div className="space-y-1">
          <div className="text-[11px] font-medium text-ink-muted">Mesin</div>
          <div className="grid grid-cols-2 gap-1 p-0.5 bg-surface-2 rounded-lg">
            {(
              [
                ['local', 'Lokal'],
                ['huggingface', 'HF ML'],
              ] as Array<[UpscaleEngine, string]>
            ).map(([e, label]) => (
              <button
                key={e}
                type="button"
                disabled={isUpscaling || !hasImage}
                onClick={() => setEngine(e)}
                className={`py-1 px-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2 ${
                  engine === e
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

      {engine === 'huggingface' && !hfUpscaleAvailable && (
        <p className="text-[11px] text-warning leading-snug">
          {hfConfigured
            ? 'Model upscale di Hugging Face belum dipasang. Permintaan akan otomatis beralih ke mesin Lokal.'
            : 'ML_INFERENCE_URL belum diatur. Permintaan akan otomatis beralih ke mesin Lokal.'}
        </p>
      )}

      {hasImage && target.wasCapped && (
        <p className="text-[11px] text-ink-subtle leading-snug">
          {target.canUpscale
            ? `Dibatasi otomatis ke ${target.width}×${target.height} px (maks ${MAX_UPSCALE_OUTPUT_DIM} px) agar tetap ringan.`
            : `Gambar sudah mencapai batas resolusi maksimum (${MAX_UPSCALE_OUTPUT_DIM} px).`}
        </p>
      )}

      <button
        type="button"
        disabled={isUpscaling || !hasImage || !target.canUpscale}
        onClick={() => onUpscale(scale, style, engine)}
        className="w-full py-2 px-3 bg-primary hover:bg-primary-hover disabled:bg-surface-3 disabled:text-ink-subtle disabled:cursor-not-allowed text-white text-xs font-semibold rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
      >
        {isUpscaling
          ? 'Memproses Upscale...'
          : `Upscale ${scale}× & Trace Ulang`}
      </button>

      {upscaleInfo && (
        <div className="p-2.5 rounded-lg bg-surface-2 border border-hairline space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-ink">
              Aktif: {upscaleInfo.effectiveScale}× ({upscaleInfo.engineLabel})
            </span>
            <span className="font-mono text-[11px] tabular-nums text-ink-muted">
              {upscaleInfo.width}×{upscaleInfo.height} px
            </span>
          </div>
          {upscaleInfo.notice && (
            <p className="text-[11px] text-warning leading-snug">
              {upscaleInfo.notice}
            </p>
          )}
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={isUpscaling}
              onClick={onResetUpscale}
              className="py-1.5 px-2 bg-surface-1 hover:bg-surface-3 border border-hairline-strong text-ink text-[11px] font-medium rounded-md inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>Kembalikan Asli</span>
            </button>
            <button
              type="button"
              disabled={isUpscaling}
              onClick={onDownloadUpscaled}
              className="py-1.5 px-2 bg-surface-1 hover:bg-surface-3 border border-hairline-strong text-ink text-[11px] font-medium rounded-md inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-primary-text focus-visible:outline-offset-2"
            >
              <Download className="w-3 h-3" aria-hidden="true" />
              <span>Unduh PNG</span>
            </button>
          </div>
        </div>
      )}

      <p className="text-[11px] text-ink-subtle leading-relaxed">
        Memperbesar gambar sebelum tracing agar huruf kecil dan tepi tipis lebih
        mulus. Siap dihubungkan ke model Real-ESRGAN di Hugging Face kapan saja.
      </p>
    </div>
  );
};
