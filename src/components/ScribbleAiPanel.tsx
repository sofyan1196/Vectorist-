import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Brush,
  Download,
  Eraser,
  PencilRuler,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { ScribbleStyle, stylizeScribbleLocal } from '../engine/scribbleLocal';
import { MlServiceStatus, runMlScribble } from '../services/mlInferenceClient';
import { CREDIT_COSTS } from '../services/plans';

interface ScribbleAiPanelProps {
  mlStatus: MlServiceStatus | null;
  isSignedIn: boolean;
  isUnlimited: boolean;
  creditsRemaining: number | null;
  onOpenPricing?: () => void;
  onConsumeScribbleCredit?: (label: string) => Promise<void>;
  onSendToTraceVector: (payload: {
    dataUrl: string;
    imageData: ImageData;
    fileName: string;
  }) => void;
}

const CANVAS_SIZE = 512;

const STYLE_OPTIONS: Array<{ id: ScribbleStyle; label: string; hint: string }> = [
  { id: 'product', label: 'Produk Studio', hint: 'Blueprint bersih' },
  { id: 'render3d', label: 'Render 3D', hint: 'Nuansa gelap modern' },
  { id: 'flat', label: 'Ilustrasi Flat', hint: 'Hangat & editorial' },
  { id: 'interior', label: 'Interior', hint: 'Arsitektur krem' },
];

function drawSampleMugSketch(ctx: CanvasRenderingContext2D): void {
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
  ctx.strokeStyle = '#18181b';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Mug body
  ctx.beginPath();
  ctx.moveTo(148, 178);
  ctx.lineTo(158, 378);
  ctx.quadraticCurveTo(162, 412, 248, 412);
  ctx.quadraticCurveTo(334, 412, 338, 378);
  ctx.lineTo(348, 178);
  ctx.stroke();

  // Rim ellipse
  ctx.beginPath();
  ctx.ellipse(248, 178, 100, 26, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Handle
  ctx.beginPath();
  ctx.moveTo(345, 224);
  ctx.bezierCurveTo(426, 220, 426, 356, 340, 350);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(343, 248);
  ctx.bezierCurveTo(396, 248, 396, 330, 340, 326);
  ctx.stroke();

  // Steam curves
  ctx.lineWidth = 5;
  [210, 250, 290].forEach((x, idx) => {
    ctx.beginPath();
    ctx.moveTo(x, 140);
    ctx.bezierCurveTo(x - 16, 114 - idx * 4, x + 16, 94, x - 4, 68);
    ctx.stroke();
  });

  // Base shadow line
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(118, 428);
  ctx.lineTo(394, 428);
  ctx.stroke();
}

export const ScribbleAiPanel: React.FC<ScribbleAiPanelProps> = ({
  mlStatus,
  isSignedIn,
  isUnlimited,
  creditsRemaining,
  onOpenPricing,
  onConsumeScribbleCredit,
  onSendToTraceVector,
}) => {
  const sketchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const drawingRef = useRef(false);
  const lastPtRef = useRef<{ x: number; y: number } | null>(null);

  const gpuReady = Boolean(mlStatus?.scribbleAvailable);
  const [tool, setTool] = useState<'brush' | 'eraser'>('brush');
  const [brushSize, setBrushSize] = useState(7);
  const [style, setStyle] = useState<ScribbleStyle>('product');
  const [prompt, setPrompt] = useState('ceramic coffee mug product shot, soft studio lighting');
  const [engine, setEngine] = useState<'hf_gpu' | 'local'>(gpuReady ? 'hf_gpu' : 'local');
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<{
    dataUrl: string;
    imageData: ImageData;
    engineLabel: string;
    notice: string | null;
  } | null>(null);

  useEffect(() => {
    setEngine(gpuReady ? 'hf_gpu' : 'local');
  }, [gpuReady]);

  // Initialize white canvas with sample mug sketch on first mount
  useEffect(() => {
    const c = sketchCanvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    drawSampleMugSketch(ctx);
  }, []);

  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = sketchCanvasRef.current!;
    const rect = c.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * c.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * c.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = sketchCanvasRef.current;
    if (!c) return;
    c.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getCanvasPoint(e);
    lastPtRef.current = pt;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = tool === 'eraser' ? '#FFFFFF' : '#18181b';
    ctx.beginPath();
    ctx.arc(pt.x, pt.y, brushSize / 2, 0, Math.PI * 2);
    ctx.fill();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !sketchCanvasRef.current || !lastPtRef.current) return;
    const ctx = sketchCanvasRef.current.getContext('2d');
    if (!ctx) return;
    const pt = getCanvasPoint(e);
    ctx.strokeStyle = tool === 'eraser' ? '#FFFFFF' : '#18181b';
    ctx.lineWidth = brushSize;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lastPtRef.current.x, lastPtRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPtRef.current = pt;
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
    lastPtRef.current = null;
  };

  const handleClear = () => {
    const c = sketchCanvasRef.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, c.width, c.height);
    setResult(null);
  };

  const handleLoadSample = () => {
    const ctx = sketchCanvasRef.current?.getContext('2d');
    if (!ctx) return;
    drawSampleMugSketch(ctx);
    setPrompt('ceramic coffee mug product shot, soft studio lighting');
  };

  const handleUploadSketch = (file: File | undefined | null) => {
    if (!file || !sketchCanvasRef.current) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const img = new Image();
      img.onload = () => {
        const c = sketchCanvasRef.current!;
        const ctx = c.getContext('2d');
        if (!ctx) return;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, c.width, c.height);
        const scale = Math.min(c.width / img.width, c.height / img.height);
        const dw = img.width * scale;
        const dh = img.height * scale;
        ctx.drawImage(img, (c.width - dw) / 2, (c.height - dh) / 2, dw, dh);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  const runLocalBlueprint = useCallback(
    (notice: string | null) => {
      const c = sketchCanvasRef.current;
      const ctx = c?.getContext('2d');
      if (!c || !ctx) return;
      const src = ctx.getImageData(0, 0, c.width, c.height);
      const outBytes = stylizeScribbleLocal(src.data, c.width, c.height, style);
      const outData = new ImageData(new Uint8ClampedArray(outBytes), c.width, c.height);
      const outCanvas = document.createElement('canvas');
      outCanvas.width = c.width;
      outCanvas.height = c.height;
      outCanvas.getContext('2d')?.putImageData(outData, 0, 0);
      setResult({
        dataUrl: outCanvas.toDataURL('image/png'),
        imageData: outData,
        engineLabel: 'Blueprint Konsep Lokal (0 kredit)',
        notice,
      });
    },
    [style]
  );

  const handleGenerate = async () => {
    const c = sketchCanvasRef.current;
    if (!c || isRunning) return;
    setIsRunning(true);
    try {
      if (engine === 'hf_gpu') {
        if (
          isSignedIn &&
          !isUnlimited &&
          creditsRemaining !== null &&
          creditsRemaining < CREDIT_COSTS.ml_scribble
        ) {
          runLocalBlueprint(
            `Kredit tidak cukup (butuh ${CREDIT_COSTS.ml_scribble} kredit). Menampilkan Blueprint Konsep Lokal gratis.`
          );
          onOpenPricing?.();
          return;
        }
        const dataUrl = c.toDataURL('image/png');
        const res = await runMlScribble(dataUrl, prompt, style);
        if (res.active && res.imageBase64) {
          const fullUrl = res.imageBase64.startsWith('data:')
            ? res.imageBase64
            : `data:image/png;base64,${res.imageBase64}`;
          const img = new Image();
          await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = () => reject(new Error('Gagal mendekode hasil AI.'));
            img.src = fullUrl;
          });
          const outCanvas = document.createElement('canvas');
          outCanvas.width = img.width;
          outCanvas.height = img.height;
          const outCtx = outCanvas.getContext('2d')!;
          outCtx.drawImage(img, 0, 0);
          const outData = outCtx.getImageData(0, 0, img.width, img.height);
          setResult({
            dataUrl: outCanvas.toDataURL('image/png'),
            imageData: outData,
            engineLabel: `GPU AI (${res.engine || 'ControlNet Scribble'})`,
            notice: null,
          });
          if (onConsumeScribbleCredit) {
            await onConsumeScribbleCredit(`Sketsa AI (${style})`);
          }
          return;
        }
        runLocalBlueprint(
          res.reason ||
            'Space ControlNet Scribble belum aktif — otomatis memakai Blueprint Konsep Lokal (0 kredit).'
        );
      } else {
        runLocalBlueprint(null);
      }
    } finally {
      setIsRunning(false);
    }
  };

  // Auto-generate initial blueprint preview once on mount
  useEffect(() => {
    runLocalBlueprint(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDownload = () => {
    if (!result) return;
    const a = document.createElement('a');
    a.href = result.dataUrl;
    a.download = `sketsa-konsep-${style}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[310px_minmax(0,1fr)] gap-5 items-start">
      {/* Controls */}
      <aside className="bg-surface-1 border border-hairline rounded-xl p-4 sm:p-5 space-y-4 lg:sticky lg:top-[76px]">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-ink">
            <PencilRuler className="w-4 h-4 text-primary-text" aria-hidden="true" />
            <span>Coretan → Konsep Realistis</span>
          </div>
          <p className="text-[11px] text-ink-muted leading-relaxed">
            Gambar coretan sederhana atau unggah foto sketsa kertas. Mode GPU ControlNet aktif saat Space <code className="font-mono text-[10px]">ML_3D_URL</code> dipasang; selama belum aktif tersedia Blueprint Lokal gratis.
          </p>
        </div>

        {/* Engine Switch */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setEngine('hf_gpu')}
            className={`p-2 rounded-lg border text-left cursor-pointer ${
              engine === 'hf_gpu'
                ? 'border-primary bg-primary/10 text-ink'
                : 'border-hairline bg-surface-2 text-ink-muted hover:text-ink'
            }`}
          >
            <div className="text-xs font-medium">HF AI GPU</div>
            <div className="text-[10px] text-ink-subtle">
              {gpuReady ? 'Siap' : 'Belum aktif'} · {isUnlimited ? '0' : CREDIT_COSTS.ml_scribble} kr
            </div>
          </button>
          <button
            type="button"
            onClick={() => setEngine('local')}
            className={`p-2 rounded-lg border text-left cursor-pointer ${
              engine === 'local'
                ? 'border-primary bg-primary/10 text-ink'
                : 'border-hairline bg-surface-2 text-ink-muted hover:text-ink'
            }`}
          >
            <div className="text-xs font-medium">Blueprint Lokal</div>
            <div className="text-[10px] text-ink-subtle">Gratis · 0 kr</div>
          </button>
        </div>

        {/* Style Presets */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-ink block">Gaya Konsep</label>
          <div className="grid grid-cols-2 gap-1.5">
            {STYLE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={style === opt.id}
                onClick={() => setStyle(opt.id)}
                className={`p-2 rounded-lg border text-left cursor-pointer ${
                  style === opt.id
                    ? 'border-primary bg-primary/10 text-ink'
                    : 'border-hairline bg-surface-2 text-ink-muted hover:text-ink'
                }`}
              >
                <div className="text-xs font-medium leading-tight">{opt.label}</div>
                <div className="text-[10px] text-ink-subtle mt-0.5 truncate">{opt.hint}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Prompt */}
        <div className="space-y-1.5">
          <label htmlFor="scribble-prompt" className="text-xs font-medium text-ink block">
            Deskripsi Konsep (untuk Mode GPU)
          </label>
          <textarea
            id="scribble-prompt"
            rows={2}
            maxLength={240}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Contoh: ceramic mug, minimalist studio lighting"
            className="w-full rounded-lg bg-surface-2 border border-hairline-strong px-3 py-2 text-xs text-ink placeholder:text-ink-subtle focus:outline-none focus:border-primary resize-none"
          />
        </div>

        {/* Brush Toolbar */}
        <div className="space-y-2 pt-2 border-t border-hairline">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTool('brush')}
              className={`flex-1 py-1.5 px-2.5 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                tool === 'brush'
                  ? 'border-primary bg-primary/10 text-ink'
                  : 'border-hairline bg-surface-2 text-ink-muted'
              }`}
            >
              <Brush className="w-3.5 h-3.5" aria-hidden="true" />
              Kuas
            </button>
            <button
              type="button"
              onClick={() => setTool('eraser')}
              className={`flex-1 py-1.5 px-2.5 rounded-lg border text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                tool === 'eraser'
                  ? 'border-primary bg-primary/10 text-ink'
                  : 'border-hairline bg-surface-2 text-ink-muted'
              }`}
            >
              <Eraser className="w-3.5 h-3.5" aria-hidden="true" />
              Hapus
            </button>
            <button
              type="button"
              onClick={handleClear}
              aria-label="Bersihkan kanvas sketsa"
              className="p-1.5 rounded-lg border border-hairline hover:border-red-500/40 text-ink-subtle hover:text-red-300 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
          <div className="flex items-center justify-between text-[11px] text-ink-muted">
            <span>Ukuran Kuas</span>
            <span className="font-mono tabular-nums">{brushSize} px</span>
          </div>
          <input
            type="range"
            min={2}
            max={28}
            value={brushSize}
            onChange={(e) => setBrushSize(Number(e.target.value))}
            aria-label="Ukuran kuas"
            className="w-full accent-primary cursor-pointer"
          />
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              handleUploadSketch(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="py-1.5 px-2.5 rounded-lg border border-hairline-strong bg-surface-2 hover:bg-surface-3 text-xs text-ink flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              Unggah Sketsa
            </button>
            <button
              type="button"
              onClick={handleLoadSample}
              className="py-1.5 px-2.5 rounded-lg border border-hairline bg-surface-2 hover:bg-surface-3 text-xs text-ink-muted hover:text-ink cursor-pointer"
            >
              Contoh Mug
            </button>
          </div>
        </div>

        <button
          type="button"
          disabled={isRunning}
          onClick={() => void handleGenerate()}
          className="w-full py-2.5 px-4 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45"
        >
          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
          <span>{isRunning ? 'Merender…' : 'Ubah Jadi Konsep'}</span>
        </button>
      </aside>

      {/* Dual Stage */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 min-w-0">
        <div className="bg-surface-1 border border-hairline rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-ink">1. Kanvas Coretan (Gambar Langsung)</span>
            <span className="text-ink-subtle font-mono">512×512</span>
          </div>
          <div className="flex items-center justify-center bg-surface-2 rounded-lg p-3">
            <canvas
              ref={sketchCanvasRef}
              width={CANVAS_SIZE}
              height={CANVAS_SIZE}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              aria-label="Kanvas menggambar sketsa"
              className="w-full max-w-[400px] aspect-square bg-white rounded-lg border border-hairline-strong cursor-crosshair touch-none shadow"
            />
          </div>
        </div>

        <div className="bg-surface-1 border border-hairline rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-medium text-ink">2. Hasil Konsep</span>
            <span className="text-ink-subtle truncate">{result?.engineLabel || 'Siap'}</span>
          </div>
          <div className="flex items-center justify-center bg-surface-2 rounded-lg p-3">
            {result ? (
              <img
                src={result.dataUrl}
                alt="Hasil konsep dari sketsa"
                className="w-full max-w-[400px] aspect-square object-contain rounded-lg border border-hairline shadow"
              />
            ) : (
              <div className="w-full max-w-[400px] aspect-square rounded-lg border border-dashed border-hairline flex items-center justify-center text-xs text-ink-subtle">
                Klik &ldquo;Ubah Jadi Konsep&rdquo;
              </div>
            )}
          </div>
          {result?.notice && (
            <p className="text-[11px] text-warning bg-surface-2 border border-hairline rounded-lg px-3 py-2">
              {result.notice}
            </p>
          )}
          {result && (
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() =>
                  onSendToTraceVector({
                    dataUrl: result.dataUrl,
                    imageData: result.imageData,
                    fileName: `sketsa-konsep-${style}.png`,
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline text-xs font-medium text-ink cursor-pointer"
              >
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Kirim ke Trace Vector</span>
              </button>
              <button
                type="button"
                onClick={handleDownload}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-medium cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Unduh PNG</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
