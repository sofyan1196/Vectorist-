import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileDown,
  RotateCcw,
  ScanText,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  applyScanFilter,
  defaultDocumentQuad,
  DocumentQuad,
  estimateQuadOutputSize,
  QuadPoint,
  ScanFilterMode,
  warpPerspectiveRgba,
} from '../engine/documentScanner';
import { buildSingleImagePdfBytes } from '../services/convertHelpers';

const HANDLE_LABELS = ['Kiri Atas', 'Kanan Atas', 'Kanan Bawah', 'Kiri Bawah'];

const FILTER_OPTIONS: Array<{ id: ScanFilterMode; label: string; hint: string }> = [
  { id: 'color_clean', label: 'Warna Bersih', hint: 'Kertas putih, stempel utuh' },
  { id: 'bw_crisp', label: 'Hitam Putih Tajam', hint: 'Kontras teks struk' },
  { id: 'grayscale', label: 'Abu-abu', hint: 'Dokumen fotokopi' },
  { id: 'original', label: 'Asli', hint: 'Hanya luruskan sudut' },
];

function triggerBytesDownload(bytes: Uint8Array, mime: string, filename: string): void {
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

/**
 * Generates a realistic tilted receipt demo on a wooden desk with diagonal shadow
 * so users can test perspective warp & shadow removal in one click.
 */
function createDemoReceiptCanvas(): {
  dataUrl: string;
  imageData: ImageData;
  width: number;
  height: number;
  quad: DocumentQuad;
} | null {
  const w = 640;
  const h = 480;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Desk background
  const desk = ctx.createLinearGradient(0, 0, w, h);
  desk.addColorStop(0, '#3a2d24');
  desk.addColorStop(1, '#241b15');
  ctx.fillStyle = desk;
  ctx.fillRect(0, 0, w, h);

  // Subtle wood streaks
  ctx.strokeStyle = 'rgba(255,220,180,0.05)';
  ctx.lineWidth = 2;
  for (let y = 12; y < h; y += 26) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y + ((y % 52 === 0 ? 1 : -1) * 8));
    ctx.stroke();
  }

  // Tilted receipt polygon (matching demo quad)
  const corners: [number, number][] = [
    [168, 44],
    [470, 68],
    [512, 430],
    [122, 408],
  ];

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(corners[0][0], corners[0][1]);
  ctx.lineTo(corners[1][0], corners[1][1]);
  ctx.lineTo(corners[2][0], corners[2][1]);
  ctx.lineTo(corners[3][0], corners[3][1]);
  ctx.closePath();

  // Paper shadow on desk
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 18;
  ctx.shadowOffsetX = 6;
  ctx.shadowOffsetY = 8;

  // Uneven lighting across paper
  const paper = ctx.createLinearGradient(120, 40, 510, 430);
  paper.addColorStop(0, '#f3efe6');
  paper.addColorStop(0.55, '#ddd6c7');
  paper.addColorStop(1, '#b8b0a1');
  ctx.fillStyle = paper;
  ctx.fill();
  ctx.restore();

  // Clip receipt text inside the tilted polygon
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(corners[0][0], corners[0][1]);
  ctx.lineTo(corners[1][0], corners[1][1]);
  ctx.lineTo(corners[2][0], corners[2][1]);
  ctx.lineTo(corners[3][0], corners[3][1]);
  ctx.closePath();
  ctx.clip();

  // Subtle tilt transform to align text with paper
  ctx.translate(316, 236);
  ctx.rotate(0.065);
  ctx.fillStyle = '#242220';
  ctx.textAlign = 'center';
  ctx.font = 'bold 20px monospace';
  ctx.fillText('NAYSOFT MART JEMBER', 0, -142);
  ctx.font = '12px monospace';
  ctx.fillStyle = '#4a4540';
  ctx.fillText('Jl. Sultan Agung No. 88 · Demo Nota', 0, -120);

  ctx.strokeStyle = '#5c5750';
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(-132, -104);
  ctx.lineTo(132, -104);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.textAlign = 'left';
  ctx.font = '13px monospace';
  ctx.fillStyle = '#242220';
  const rows = [
    ['Kertas Stiker A3+ x2', 'Rp 44.000'],
    ['Tinta Sublimasi 100ml', 'Rp 85.000'],
    ['Jasa Tracing Vector', 'Rp 35.000'],
    ['Laminasi Doff x1', 'Rp 18.000'],
  ];
  rows.forEach(([label, price], idx) => {
    const y = -74 + idx * 32;
    ctx.fillText(label, -130, y);
    ctx.textAlign = 'right';
    ctx.fillText(price, 130, y);
    ctx.textAlign = 'left';
  });

  ctx.strokeStyle = '#44403c';
  ctx.beginPath();
  ctx.moveTo(-132, 56);
  ctx.lineTo(132, 56);
  ctx.stroke();

  ctx.font = 'bold 16px monospace';
  ctx.fillText('TOTAL', -130, 86);
  ctx.textAlign = 'right';
  ctx.fillText('Rp 182.000', 130, 86);

  // Colored stamp to prove Color Clean keeps stamp color intact
  ctx.save();
  ctx.translate(72, 132);
  ctx.rotate(-0.18);
  ctx.strokeStyle = '#1e50a2';
  ctx.lineWidth = 2.5;
  ctx.strokeRect(-42, -16, 84, 32);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#1e50a2';
  ctx.font = 'bold 14px sans-serif';
  ctx.fillText('LUNAS', 0, 5);
  ctx.restore();

  // Diagonal cast shadow over lower-right corner
  const sh = ctx.createLinearGradient(0, -100, 170, 200);
  sh.addColorStop(0, 'rgba(30,25,20,0)');
  sh.addColorStop(0.55, 'rgba(30,25,20,0.22)');
  sh.addColorStop(1, 'rgba(30,25,20,0.44)');
  ctx.fillStyle = sh;
  ctx.fillRect(-200, -200, 400, 400);

  ctx.restore();

  return {
    dataUrl: canvas.toDataURL('image/png'),
    imageData: ctx.getImageData(0, 0, w, h),
    width: w,
    height: h,
    quad: [
      { x: corners[0][0] / w, y: corners[0][1] / h },
      { x: corners[1][0] / w, y: corners[1][1] / h },
      { x: corners[2][0] / w, y: corners[2][1] / h },
      { x: corners[3][0] / w, y: corners[3][1] / h },
    ],
  };
}

function decodeImageFile(file: File): Promise<{
  dataUrl: string;
  imageData: ImageData;
  width: number;
  height: number;
  fileName: string;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Gagal membaca berkas gambar.'));
        return;
      }
      const dataUrl = reader.result;
      const img = new Image();
      img.onload = () => {
        const maxSide = 1100;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(32, Math.round(img.width * scale));
        const h = Math.max(32, Math.round(img.height * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas tidak tersedia.'));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve({
          dataUrl: c.toDataURL('image/png'),
          imageData: ctx.getImageData(0, 0, w, h),
          width: w,
          height: h,
          fileName: file.name,
        });
      };
      img.onerror = () => reject(new Error('Format gambar tidak didukung.'));
      img.src = dataUrl;
    };
    reader.onerror = () => reject(new Error('Gagal memuat berkas.'));
    reader.readAsDataURL(file);
  });
}

export const DocumentScannerPanel: React.FC = () => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeHandleRef = useRef<number | null>(null);

  const [source, setSource] = useState<{
    dataUrl: string;
    imageData: ImageData;
    width: number;
    height: number;
    fileName: string;
  } | null>(null);
  const [quad, setQuad] = useState<DocumentQuad>(() => defaultDocumentQuad(0.06));
  const [filterMode, setFilterMode] = useState<ScanFilterMode>('color_clean');
  const [strength, setStrength] = useState<number>(75);
  const [outputDims, setOutputDims] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleLoadDemo = useCallback(() => {
    setErrorMsg(null);
    const demo = createDemoReceiptCanvas();
    if (!demo) return;
    setSource({
      dataUrl: demo.dataUrl,
      imageData: demo.imageData,
      width: demo.width,
      height: demo.height,
      fileName: 'demo-nota-miring.png',
    });
    setQuad(demo.quad);
    setFilterMode('color_clean');
  }, []);

  // Auto-load demo receipt on first mount so users immediately see it working
  useEffect(() => {
    if (!source) {
      handleLoadDemo();
    }
  }, [handleLoadDemo, source]);

  const handleFileChange = async (file: File | undefined | null) => {
    if (!file) return;
    setErrorMsg(null);
    try {
      const decoded = await decodeImageFile(file);
      setSource(decoded);
      setQuad(defaultDocumentQuad(0.06));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat foto dokumen.');
    }
  };

  // Live straightened preview calculation
  useEffect(() => {
    if (!source || !previewCanvasRef.current) return;
    const est = estimateQuadOutputSize(quad, source.width, source.height, 920);
    const warped = warpPerspectiveRgba(
      source.imageData.data,
      source.width,
      source.height,
      quad,
      est.width,
      est.height
    );
    const filtered = applyScanFilter(
      warped,
      est.width,
      est.height,
      filterMode,
      strength / 100
    );
    const canvas = previewCanvasRef.current;
    canvas.width = est.width;
    canvas.height = est.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(filtered), est.width, est.height), 0, 0);
    }
    setOutputDims(est);
  }, [filterMode, quad, source, strength]);

  const updateHandleFromClient = useCallback((clientX: number, clientY: number, idx: number) => {
    const el = overlayRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    setQuad((prev) => {
      const next = [...prev] as DocumentQuad;
      next[idx] = { x: nx, y: ny };
      return next;
    });
  }, []);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (activeHandleRef.current === null) return;
      updateHandleFromClient(e.clientX, e.clientY, activeHandleRef.current);
    };
    const onUp = () => {
      activeHandleRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [updateHandleFromClient]);

  const polygonPoints = useMemo(
    () => quad.map((p: QuadPoint) => `${(p.x * 100).toFixed(2)},${(p.y * 100).toFixed(2)}`).join(' '),
    [quad]
  );

  const handleDownloadPng = () => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const stem = (source?.fileName || 'dokumen').replace(/\.[^.]+$/, '');
      a.download = `${stem}-scan.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'image/png');
  };

  const handleDownloadPdf = () => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    canvas.toBlob(
      async (blob) => {
        if (!blob) return;
        const buf = await blob.arrayBuffer();
        const pdfBytes = buildSingleImagePdfBytes(
          new Uint8Array(buf),
          canvas.width,
          canvas.height
        );
        const stem = (source?.fileName || 'dokumen').replace(/\.[^.]+$/, '');
        triggerBytesDownload(pdfBytes, 'application/pdf', `${stem}-scan.pdf`);
      },
      'image/jpeg',
      0.92
    );
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[310px_minmax(0,1fr)] gap-5 items-start">
      {/* Control Rail */}
      <aside className="bg-surface-1 border border-hairline rounded-xl p-4 sm:p-5 space-y-5 lg:sticky lg:top-[76px]">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-ink">
            <ScanText className="w-4 h-4 text-primary-text" aria-hidden="true" />
            <span>Perapi Dokumen &amp; Nota</span>
          </div>
          <p className="text-[11px] text-ink-muted leading-relaxed">
            Geser 4 titik sudut pada foto asli di sebelah kanan untuk meluruskan dokumen miring dan menghapus bayangan secara instan (0 kredit).
          </p>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            void handleFileChange(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-2 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-xs font-medium text-ink flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Unggah</span>
          </button>
          <button
            type="button"
            onClick={handleLoadDemo}
            className="px-3 py-2 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline text-xs font-medium text-ink-muted hover:text-ink flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Demo Nota</span>
          </button>
        </div>

        {/* Filter Buttons */}
        <div className="space-y-2 pt-2 border-t border-hairline">
          <label className="text-xs font-medium text-ink block">Filter Kertas</label>
          <div className="grid grid-cols-2 gap-1.5">
            {FILTER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={filterMode === opt.id}
                onClick={() => setFilterMode(opt.id)}
                className={`p-2 rounded-lg border text-left transition-colors cursor-pointer ${
                  filterMode === opt.id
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

        {/* Strength */}
        {filterMode !== 'original' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-ink-muted">Kekuatan Pembersih Bayangan</span>
              <span className="font-mono tabular-nums text-ink">{strength}%</span>
            </div>
            <input
              type="range"
              min={15}
              max={100}
              value={strength}
              onChange={(e) => setStrength(Number(e.target.value))}
              aria-label="Kekuatan pembersih bayangan"
              className="w-full accent-primary cursor-pointer"
            />
          </div>
        )}

        <button
          type="button"
          onClick={() => setQuad(defaultDocumentQuad(0.06))}
          className="w-full px-3 py-1.5 rounded-lg border border-hairline text-xs text-ink-muted hover:text-ink hover:bg-surface-2 flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Reset 4 Sudut</span>
        </button>

        <div className="space-y-2 pt-2 border-t border-hairline">
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={!source}
            className="w-full py-2.5 px-4 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45"
          >
            <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Unduh PDF Siap Kirim</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadPng}
            disabled={!source}
            className="w-full py-2 px-4 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-ink text-xs font-medium flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Unduh PNG</span>
          </button>
          {outputDims.width > 0 && (
            <p className="text-[11px] font-mono tabular-nums text-ink-subtle text-center">
              Ukuran hasil: {outputDims.width}×{outputDims.height} px
            </p>
          )}
        </div>

        {errorMsg && (
          <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
            {errorMsg}
          </p>
        )}
      </aside>

      {/* Dual Stage: Corner Picker + Straightened Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 min-w-0">
        {/* Source with 4 Draggable Corners */}
        <div className="bg-surface-1 border border-hairline rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-ink">1. Foto Asli (Geser 4 Sudut)</span>
            <span className="text-ink-subtle truncate max-w-[180px]">{source?.fileName}</span>
          </div>
          {source ? (
            <div className="flex items-center justify-center bg-surface-2 rounded-lg p-2 min-h-[280px]">
              <div
                ref={overlayRef}
                className="relative inline-block max-w-full select-none touch-none"
              >
                <img
                  src={source.dataUrl}
                  alt="Foto dokumen asli"
                  draggable={false}
                  className="block max-h-[420px] w-auto rounded"
                />
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="absolute inset-0 w-full h-full pointer-events-none"
                >
                  <polygon
                    points={polygonPoints}
                    fill="rgba(59,130,246,0.14)"
                    stroke="#60a5fa"
                    strokeWidth="0.7"
                  />
                </svg>
                {quad.map((pt, idx) => (
                  <button
                    key={HANDLE_LABELS[idx]}
                    type="button"
                    aria-label={`Geser sudut ${HANDLE_LABELS[idx]}`}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      activeHandleRef.current = idx;
                    }}
                    style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full bg-primary border-2 border-white shadow-lg cursor-grab active:cursor-grabbing focus:outline-none focus:ring-2 focus:ring-white/80"
                  />
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {/* Live Straightened Result */}
        <div className="bg-surface-1 border border-hairline rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-ink">2. Hasil Scanner Lurus &amp; Bersih</span>
            <span className="text-emerald-300 font-medium">Live Preview</span>
          </div>
          <div className="flex items-center justify-center bg-surface-2 rounded-lg p-3 min-h-[280px]">
            <canvas
              ref={previewCanvasRef}
              aria-label="Pratinjau hasil scanner dokumen"
              className="max-h-[420px] max-w-full w-auto h-auto rounded border border-hairline bg-white shadow"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
