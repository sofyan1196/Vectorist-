import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Camera,
  Download,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Upload,
} from 'lucide-react';
import { MlServiceStatus, runMlImageTo3d } from '../services/mlInferenceClient';
import { CREDIT_COSTS } from '../services/plans';
import { Model3DViewer, Model3DViewerHandle, ReliefBuildParams } from './Model3DViewer';

interface Studio3DWorkspaceProps {
  mlStatus: MlServiceStatus | null;
  isSignedIn: boolean;
  isUnlimited: boolean;
  creditsRemaining: number | null;
  onOpenPricing?: () => void;
  onConsume3dCredit?: (label: string) => Promise<void>;
  studioImage: {
    dataUrl: string;
    imageData: ImageData;
    fileName: string;
  } | null;
}

function createDemoEmblemImageData(): {
  dataUrl: string;
  imageData: ImageData;
  fileName: string;
} | null {
  const size = 384;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  // Deep slate backing plate
  const bg = ctx.createRadialGradient(size / 2, size / 2, 20, size / 2, size / 2, size * 0.62);
  bg.addColorStop(0, '#1e293b');
  bg.addColorStop(1, '#090e1a');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Outer gold medallion ring
  const ring = ctx.createLinearGradient(40, 40, size - 40, size - 40);
  ring.addColorStop(0, '#fde68a');
  ring.addColorStop(0.5, '#f59e0b');
  ring.addColorStop(1, '#b45309');
  ctx.strokeStyle = ring;
  ctx.lineWidth = 22;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 134, 0, Math.PI * 2);
  ctx.stroke();

  // Inner subtle highlight bevel ring
  ctx.strokeStyle = '#93c5fd';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 108, 0, Math.PI * 2);
  ctx.stroke();

  // Center bright geometric star/crest so luminance creates clear raised 3D relief
  const crestGrad = ctx.createLinearGradient(120, 100, 260, 280);
  crestGrad.addColorStop(0, '#ffffff');
  crestGrad.addColorStop(0.55, '#bae6fd');
  crestGrad.addColorStop(1, '#3b82f6');
  ctx.fillStyle = crestGrad;
  ctx.beginPath();
  const cx = size / 2;
  const cy = size / 2 - 4;
  for (let i = 0; i < 8; i++) {
    const angle = (Math.PI / 4) * i - Math.PI / 2;
    const rad = i % 2 === 0 ? 82 : 34;
    const x = cx + Math.cos(angle) * rad;
    const y = cy + Math.sin(angle) * rad;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fill();

  // Bright center jewel
  ctx.fillStyle = '#fef3c7';
  ctx.beginPath();
  ctx.arc(cx, cy, 22, 0, Math.PI * 2);
  ctx.fill();

  // Small crisp label
  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 20px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('NAYSOFT 3D', cx, size - 22);

  return {
    dataUrl: c.toDataURL('image/png'),
    imageData: ctx.getImageData(0, 0, size, size),
    fileName: 'demo-emblem-3d.png',
  };
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const clean = b64.includes(',') ? b64.split(',')[1] : b64;
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

export const Studio3DWorkspace: React.FC<Studio3DWorkspaceProps> = ({
  mlStatus,
  isSignedIn,
  isUnlimited,
  creditsRemaining,
  onOpenPricing,
  onConsume3dCredit,
  studioImage,
}) => {
  const viewerRef = useRef<Model3DViewerHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const gpuReady = Boolean(mlStatus?.imageTo3dAvailable);
  const [engine, setEngine] = useState<'relief' | 'triposr'>(gpuReady ? 'triposr' : 'relief');
  const [sourcePhoto, setSourcePhoto] = useState<{
    dataUrl: string;
    imageData: ImageData;
    fileName: string;
  } | null>(null);
  const [glbBytes, setGlbBytes] = useState<Uint8Array | null>(null);
  const [depth, setDepth] = useState(0.32);
  const [thickness, setThickness] = useState(0.18);
  const [metalness, setMetalness] = useState(0.45);
  const [roughness, setRoughness] = useState(0.32);
  const [invertRelief, setInvertRelief] = useState(false);
  const [autoRotate, setAutoRotate] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [stats, setStats] = useState<{ triangles: number; mode: 'relief' | 'glb' | 'empty' }>({
    triangles: 0,
    mode: 'empty',
  });

  const handleLoadDemo = useCallback(() => {
    setNotice(null);
    setGlbBytes(null);
    const demo = createDemoEmblemImageData();
    if (demo) setSourcePhoto(demo);
  }, []);

  // Load demo emblem immediately on first mount so WebGL scene is never empty
  useEffect(() => {
    if (!sourcePhoto && !glbBytes) {
      handleLoadDemo();
    }
  }, [glbBytes, handleLoadDemo, sourcePhoto]);

  const handleFileUpload = (file: File | undefined | null) => {
    if (!file) return;
    setNotice(null);
    const lower = file.name.toLowerCase();
    if (lower.endsWith('.glb')) {
      file.arrayBuffer().then((buf) => {
        setGlbBytes(new Uint8Array(buf));
        setNotice(`Model 3D "${file.name}" dimuat langsung.`);
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      const img = new Image();
      img.onload = () => {
        const maxSide = 480;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(32, Math.round(img.width * scale));
        const h = Math.max(32, Math.round(img.height * scale));
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const ctx = c.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, w, h);
        setGlbBytes(null);
        setSourcePhoto({
          dataUrl: c.toDataURL('image/png'),
          imageData: ctx.getImageData(0, 0, w, h),
          fileName: file.name,
        });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  };

  const handleRunTripoSR = async () => {
    if (!sourcePhoto || generating) return;
    if (
      isSignedIn &&
      !isUnlimited &&
      creditsRemaining !== null &&
      creditsRemaining < CREDIT_COSTS.ml_image_to_3d
    ) {
      setNotice(
        `Kredit tidak cukup (butuh ${CREDIT_COSTS.ml_image_to_3d} kredit). Menggunakan Relief 3D Lokal gratis.`
      );
      onOpenPricing?.();
      return;
    }
    setGenerating(true);
    setNotice(null);
    try {
      const res = await runMlImageTo3d(sourcePhoto.dataUrl);
      if (res.active && res.glbBase64) {
        setGlbBytes(decodeBase64ToBytes(res.glbBase64));
        setNotice(`Berhasil dibuat dengan GPU AI (${res.engine || 'TripoSR'}).`);
        if (onConsume3dCredit) {
          await onConsume3dCredit('Foto → Model 3D (TripoSR)');
        }
      } else {
        setNotice(
          res.reason ||
            'Space TripoSR belum aktif — tetap menampilkan Relief 3D Lokal (0 kredit).'
        );
      }
    } finally {
      setGenerating(false);
    }
  };

  const handleDownloadGlb = async () => {
    if (!viewerRef.current || exporting) return;
    setExporting(true);
    try {
      if (glbBytes) {
        const copy = new Uint8Array(glbBytes.byteLength);
        copy.set(glbBytes);
        const blob = new Blob([copy], { type: 'model/gltf-binary' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'naysoft-model-3d.glb';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } else {
        const blob = await viewerRef.current.exportGlb();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        const stem = (sourcePhoto?.fileName || 'relief').replace(/\.[^.]+$/, '');
        a.download = `${stem}-3d.glb`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch {
      setNotice('Gagal mengekspor berkas .GLB.');
    } finally {
      setExporting(false);
    }
  };

  const handleSnapshot = () => {
    const url = viewerRef.current?.capturePng();
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = 'naysoft-3d-snapshot.png';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const reliefParams = useMemo<ReliefBuildParams | null>(
    () =>
      !glbBytes && sourcePhoto
        ? {
            imageData: sourcePhoto.imageData,
            depth,
            thickness,
            metalness,
            roughness,
            invertRelief,
          }
        : null,
    [depth, glbBytes, invertRelief, metalness, roughness, sourcePhoto, thickness]
  );

  const handleStatsChange = useCallback(
    (next: { triangles: number; mode: 'relief' | 'glb' | 'empty' }) => {
      setStats((prev) =>
        prev.triangles === next.triangles && prev.mode === next.mode ? prev : next
      );
    },
    []
  );

  return (
    <section
      id="studio3d"
      aria-label="Studio Model 3D Interaktif"
      className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6"
    >
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-hairline pb-5">
        <div className="space-y-1.5 max-w-2xl">
          <p className="text-xs font-medium text-ink-subtle">
            Studio 3D Interaktif · Three.js WebGL &amp; Ekspor .GLB
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
            Foto &amp; Logo → Model 3D Interaktif
          </h1>
          <p className="text-sm text-ink-muted leading-relaxed">
            Putar, perbesar, dan ekspor file <code className="font-mono text-xs">.GLB</code> untuk Blender, web, atau presentasi klien. Mode Relief 3D Lokal selalu gratis; mode TripoSR GPU otomatis aktif saat Space <code className="font-mono text-xs">ML_3D_URL</code> dipasang.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs text-ink-muted shrink-0">
          <span
            className={`inline-block w-2 h-2 rounded-full ${
              gpuReady ? 'bg-success' : 'bg-warning'
            }`}
            aria-hidden="true"
          />
          <span>
            {gpuReady
              ? 'GPU TripoSR 3D siap'
              : 'TripoSR belum aktif · Relief 3D Lokal siap'}
          </span>
        </div>
      </div>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-5 items-start">
        {/* Left Rail */}
        <aside className="bg-surface-1 border border-hairline rounded-xl p-4 sm:p-5 space-y-5 order-2 lg:order-1">
          {/* Source Upload */}
          <div className="space-y-2.5">
            <span className="text-xs font-semibold text-ink flex items-center gap-2">
              <Box className="w-4 h-4 text-primary-text" aria-hidden="true" />
              Sumber Gambar atau .GLB
            </span>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,.glb"
              className="hidden"
              onChange={(e) => {
                handleFileUpload(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="py-2 px-3 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-xs font-medium text-ink flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                Unggah
              </button>
              <button
                type="button"
                onClick={handleLoadDemo}
                className="py-2 px-3 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline text-xs font-medium text-ink-muted hover:text-ink flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                Demo Emblem
              </button>
            </div>
            {studioImage && (
              <button
                type="button"
                onClick={() => {
                  setGlbBytes(null);
                  setNotice(null);
                  setSourcePhoto(studioImage);
                }}
                className="w-full py-1.5 px-3 rounded-lg border border-hairline bg-surface-2 hover:bg-surface-3 text-xs text-ink-muted hover:text-ink cursor-pointer"
              >
                Gunakan Gambar Studio Aktif
              </button>
            )}
          </div>

          {/* Engine Selector */}
          <div className="space-y-2 pt-2 border-t border-hairline">
            <span className="text-xs font-medium text-ink block">Mode Pembentukan 3D</span>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setEngine('relief');
                  setGlbBytes(null);
                }}
                className={`p-2 rounded-lg border text-left cursor-pointer ${
                  engine === 'relief'
                    ? 'border-primary bg-primary/10 text-ink'
                    : 'border-hairline bg-surface-2 text-ink-muted hover:text-ink'
                }`}
              >
                <div className="text-xs font-medium">Relief 3D Lokal</div>
                <div className="text-[10px] text-ink-subtle">Gratis · 0 kr</div>
              </button>
              <button
                type="button"
                onClick={() => setEngine('triposr')}
                className={`p-2 rounded-lg border text-left cursor-pointer ${
                  engine === 'triposr'
                    ? 'border-primary bg-primary/10 text-ink'
                    : 'border-hairline bg-surface-2 text-ink-muted hover:text-ink'
                }`}
              >
                <div className="text-xs font-medium">HF TripoSR</div>
                <div className="text-[10px] text-ink-subtle">
                  {gpuReady ? 'Siap' : 'Belum aktif'} · {isUnlimited ? '0' : CREDIT_COSTS.ml_image_to_3d} kr
                </div>
              </button>
            </div>
            {engine === 'triposr' && (
              <button
                type="button"
                disabled={generating || !sourcePhoto}
                onClick={() => void handleRunTripoSR()}
                className="w-full py-2 px-3 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold cursor-pointer disabled:opacity-45"
              >
                {generating ? 'Memproses TripoSR…' : 'Bangun Mesh 3D Penuh (TripoSR)'}
              </button>
            )}
          </div>

          {/* Relief Material Controls */}
          {!glbBytes && (
            <div className="space-y-3 pt-2 border-t border-hairline text-xs">
              <div className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-ink-muted">Kedalaman Emboss</span>
                  <span className="font-mono tabular-nums text-ink">{depth.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0.08}
                  max={0.65}
                  step={0.02}
                  value={depth}
                  onChange={(e) => setDepth(Number(e.target.value))}
                  aria-label="Kedalaman emboss 3D"
                  className="w-full accent-primary cursor-pointer"
                />
              </div>
              <div className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-ink-muted">Ketebalan Plat</span>
                  <span className="font-mono tabular-nums text-ink">{thickness.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={0.06}
                  max={0.45}
                  step={0.02}
                  value={thickness}
                  onChange={(e) => setThickness(Number(e.target.value))}
                  aria-label="Ketebalan plat 3D"
                  className="w-full accent-primary cursor-pointer"
                />
              </div>
              <div className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-ink-muted">Metalik</span>
                  <span className="font-mono tabular-nums text-ink">{Math.round(metalness * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={metalness}
                  onChange={(e) => setMetalness(Number(e.target.value))}
                  aria-label="Kilap metalik"
                  className="w-full accent-primary cursor-pointer"
                />
              </div>
              <div className="space-y-1">
                <div className="flex justify-between">
                  <span className="text-ink-muted">Kekasaran (Roughness)</span>
                  <span className="font-mono tabular-nums text-ink">{Math.round(roughness * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={0.95}
                  step={0.05}
                  value={roughness}
                  onChange={(e) => setRoughness(Number(e.target.value))}
                  aria-label="Kekasaran permukaan"
                  className="w-full accent-primary cursor-pointer"
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-ink-muted cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={invertRelief}
                  onChange={(e) => setInvertRelief(e.target.checked)}
                  className="accent-primary"
                />
                <span>Balik tinggi/rendah (ukiran cekung)</span>
              </label>
            </div>
          )}

          {/* Export Buttons */}
          <div className="space-y-2 pt-2 border-t border-hairline">
            <button
              type="button"
              disabled={exporting || stats.mode === 'empty'}
              onClick={() => void handleDownloadGlb()}
              className="w-full py-2.5 px-4 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{exporting ? 'Menyiapkan GLB…' : 'Unduh Model .GLB'}</span>
            </button>
            <button
              type="button"
              disabled={stats.mode === 'empty'}
              onClick={handleSnapshot}
              className="w-full py-2 px-4 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-ink text-xs font-medium flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45"
            >
              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Simpan Snapshot PNG</span>
            </button>
          </div>
        </aside>

        {/* Right Interactive 3D Stage */}
        <div className="order-1 lg:order-2 space-y-3 min-w-0">
          <div className="relative h-[460px] sm:h-[520px] w-full">
            <Model3DViewer
              ref={viewerRef}
              reliefParams={reliefParams}
              glbBytes={glbBytes}
              autoRotate={autoRotate}
              onStatsChange={handleStatsChange}
            />
            {/* Minimal Floating Toolbar */}
            <div className="absolute top-3 right-3 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setAutoRotate((prev) => !prev)}
                aria-label={autoRotate ? 'Jeda putaran otomatis' : 'Putar otomatis'}
                className="px-2.5 py-1.5 rounded-lg bg-surface-1/85 backdrop-blur border border-hairline-strong text-xs text-ink hover:bg-surface-2 flex items-center gap-1.5 cursor-pointer"
              >
                {autoRotate ? (
                  <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>{autoRotate ? 'Putar' : 'Diam'}</span>
              </button>
              <button
                type="button"
                onClick={() => viewerRef.current?.resetCamera()}
                aria-label="Reset sudut kamera"
                className="p-1.5 rounded-lg bg-surface-1/85 backdrop-blur border border-hairline-strong text-ink hover:bg-surface-2 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
            <div className="absolute bottom-3 left-3 px-2.5 py-1 rounded-md bg-surface-1/80 backdrop-blur border border-hairline text-[11px] font-mono tabular-nums text-ink-muted">
              {stats.mode === 'glb' ? 'Mesh GLB' : 'Relief 3D'} · {stats.triangles.toLocaleString('id-ID')} segitiga · Seret untuk putar / scroll zoom
            </div>
          </div>

          {notice && (
            <p className="text-xs text-warning bg-surface-1 border border-hairline rounded-lg px-4 py-2.5">
              {notice}
            </p>
          )}
        </div>
      </div>
    </section>
  );
};
