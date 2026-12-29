import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Columns2,
  Download,
  Image as ImageIcon,
  PencilRuler,
  RotateCcw,
  ScanText,
  Scissors,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  enhancePortraitLocal,
  removeSolidBackgroundLocal,
} from '../engine/aiPhotoLocal';
import {
  MlServiceStatus,
  runMlRemoveBg,
  runMlRestoreFace,
} from '../services/mlInferenceClient';
import { CREDIT_COSTS } from '../services/plans';
import { DocumentScannerPanel } from './DocumentScannerPanel';
import { ScribbleAiPanel } from './ScribbleAiPanel';

type AiPhotoMode = 'remove_bg' | 'restore_face';
type AiPhotoEngine = 'hf_gpu' | 'local';
type PreviewMode = 'split' | 'after' | 'before';
type BackdropMode = 'checker' | 'light' | 'dark';

interface DecodedPhoto {
  dataUrl: string;
  imageData: ImageData;
  width: number;
  height: number;
  fileName: string;
}

interface PhotoRunMeta {
  mode: AiPhotoMode;
  engineUsed: AiPhotoEngine;
  engineLabel: string;
  width: number;
  height: number;
  creditCharged: number;
  notice: string | null;
  removedPercent?: number;
}

interface AiPhotoWorkspaceProps {
  mlStatus: MlServiceStatus | null;
  isSignedIn?: boolean;
  isUnlimited?: boolean;
  creditsRemaining?: number | null;
  onOpenPricing?: () => void;
  onConsumeRemoveBgCredit?: (label: string) => Promise<void>;
  onConsumeRestoreFaceCredit?: (label: string) => Promise<void>;
  onConsumeScribbleCredit?: (label: string) => Promise<void>;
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
  onSendToUpscale: (payload: {
    dataUrl: string;
    imageData: ImageData;
    fileName: string;
  }) => void;
}

function decodeFileToPhoto(file: File): Promise<DecodedPhoto> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      reject(new Error('Format tidak didukung. Unggah PNG, JPG, JPEG, atau WebP.'));
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      reject(new Error('Ukuran file maksimal 12 MB.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => reject(new Error('Berkas gambar rusak atau tidak dapat dibaca.'));
      img.onload = () => {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          reject(new Error('Dimensi gambar tidak valid.'));
          return;
        }
        const maxSide = 1280;
        const scale = Math.min(1, maxSide / Math.max(w, h));
        const tw = Math.max(8, Math.round(w * scale));
        const th = Math.max(8, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas browser tidak tersedia.'));
          return;
        }
        ctx.clearRect(0, 0, tw, th);
        ctx.drawImage(img, 0, 0, tw, th);
        const imageData = ctx.getImageData(0, 0, tw, th);
        resolve({
          dataUrl: canvas.toDataURL('image/png'),
          imageData,
          width: tw,
          height: th,
          fileName: file.name || 'foto.png',
        });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function decodeBase64Png(
  b64: string,
  expectedW: number,
  expectedH: number,
  fileName: string
): Promise<DecodedPhoto | null> {
  return new Promise((resolve) => {
    const clean = b64.startsWith('data:image/')
      ? b64
      : `data:image/png;base64,${b64}`;
    const img = new Image();
    img.onerror = () => resolve(null);
    img.onload = () => {
      const w = img.naturalWidth || expectedW;
      const h = img.naturalHeight || expectedH;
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
    img.src = clean;
  });
}

function createDemoPhoto(mode: AiPhotoMode): DecodedPhoto | null {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  if (mode === 'remove_bg') {
    // Crisp product emblem on clean studio off-white background
    ctx.fillStyle = '#f3f5f9';
    ctx.fillRect(0, 0, size, size);

    // Subtle ground shadow
    const shadow = ctx.createRadialGradient(256, 398, 12, 256, 398, 128);
    shadow.addColorStop(0, 'rgba(30, 41, 59, 0.22)');
    shadow.addColorStop(1, 'rgba(30, 41, 59, 0)');
    ctx.fillStyle = shadow;
    ctx.fillRect(100, 360, 312, 76);

    // Stylized botanical coffee cup emblem (great for BG removal + trace handoff)
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.roundRect(146, 152, 220, 212, [18, 18, 86, 86]);
    ctx.fill();

    // Cup handle
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 28;
    ctx.beginPath();
    ctx.arc(366, 240, 52, -Math.PI * 0.45, Math.PI * 0.45);
    ctx.stroke();

    // Rim & crema
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.ellipse(256, 152, 110, 24, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#78350f';
    ctx.beginPath();
    ctx.ellipse(256, 152, 92, 15, 0, 0, Math.PI * 2);
    ctx.fill();

    // White inner accent leaf (verifies enclosed white areas stay intact!)
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(256, 260, 38, 56, -0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#10b981';
    ctx.beginPath();
    ctx.ellipse(266, 262, 24, 38, -0.32, 0, Math.PI * 2);
    ctx.fill();

    // Steam waves
    ctx.strokeStyle = '#3b82f6';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    for (const sx of [212, 256, 300]) {
      ctx.beginPath();
      ctx.moveTo(sx, 114);
      ctx.bezierCurveTo(sx - 16, 92, sx + 16, 76, sx, 54);
      ctx.stroke();
    }

    return {
      dataUrl: canvas.toDataURL('image/png'),
      imageData: ctx.getImageData(0, 0, size, size),
      width: size,
      height: size,
      fileName: 'demo-produk-kopi.png',
    };
  }

  // Soft, slightly hazy illustrative portrait sample to showcase clarity & contrast rescue
  const bg = ctx.createLinearGradient(0, 0, 0, size);
  bg.addColorStop(0, '#5a6678');
  bg.addColorStop(1, '#7c8492');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  ctx.filter = 'blur(1.4px)';
  // Shoulders
  ctx.fillStyle = '#3a4a5e';
  ctx.beginPath();
  ctx.ellipse(256, 470, 175, 130, 0, Math.PI, Math.PI * 2);
  ctx.fill();
  // Collar
  ctx.fillStyle = '#cfd4dc';
  ctx.beginPath();
  ctx.moveTo(212, 360);
  ctx.lineTo(256, 420);
  ctx.lineTo(300, 360);
  ctx.closePath();
  ctx.fill();
  // Neck
  ctx.fillStyle = '#c9a68b';
  ctx.fillRect(222, 308, 68, 72);
  // Head
  ctx.fillStyle = '#d3b297';
  ctx.beginPath();
  ctx.ellipse(256, 232, 92, 114, 0, 0, Math.PI * 2);
  ctx.fill();
  // Hair
  ctx.fillStyle = '#4a3d35';
  ctx.beginPath();
  ctx.ellipse(256, 178, 98, 82, 0, Math.PI * 0.92, Math.PI * 2.08);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(178, 210, 32, 0, Math.PI * 2);
  ctx.arc(334, 210, 32, 0, Math.PI * 2);
  ctx.fill();
  // Eyes
  ctx.fillStyle = '#3b332e';
  ctx.beginPath();
  ctx.ellipse(222, 226, 12, 9, 0, 0, Math.PI * 2);
  ctx.ellipse(290, 226, 12, 9, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#d5d8de';
  ctx.beginPath();
  ctx.arc(218, 223, 3.2, 0, Math.PI * 2);
  ctx.arc(286, 223, 3.2, 0, Math.PI * 2);
  ctx.fill();
  // Brows
  ctx.strokeStyle = '#53443a';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(202, 205);
  ctx.quadraticCurveTo(222, 198, 240, 205);
  ctx.moveTo(272, 205);
  ctx.quadraticCurveTo(290, 198, 310, 205);
  ctx.stroke();
  // Nose
  ctx.strokeStyle = '#a88369';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(256, 232);
  ctx.lineTo(252, 266);
  ctx.lineTo(264, 270);
  ctx.stroke();
  // Smile
  ctx.strokeStyle = '#9a685c';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(228, 294);
  ctx.quadraticCurveTo(256, 312, 284, 294);
  ctx.stroke();
  ctx.filter = 'none';

  // Mild vintage haze overlay
  ctx.fillStyle = 'rgba(218, 222, 230, 0.16)';
  ctx.fillRect(0, 0, size, size);

  return {
    dataUrl: canvas.toDataURL('image/png'),
    imageData: ctx.getImageData(0, 0, size, size),
    width: size,
    height: size,
    fileName: 'demo-potret-buram.png',
  };
}

function buildOutputFilename(origName: string, mode: AiPhotoMode): string {
  const stem = origName.replace(/\.(png|jpe?g|webp|gif|bmp)$/i, '') || 'foto';
  return mode === 'remove_bg' ? `${stem}-nobg.png` : `${stem}-restored.png`;
}

export const AiPhotoWorkspace: React.FC<AiPhotoWorkspaceProps> = ({
  mlStatus,
  isSignedIn = false,
  isUnlimited = false,
  creditsRemaining = null,
  onOpenPricing,
  onConsumeRemoveBgCredit,
  onConsumeRestoreFaceCredit,
  onConsumeScribbleCredit,
  studioImage,
  onSendToTraceVector,
  onSendToUpscale,
}) => {
  const [toolTab, setToolTab] = useState<'photo' | 'scanner' | 'scribble'>('photo');
  const [mode, setMode] = useState<AiPhotoMode>('remove_bg');
  const [engine, setEngine] = useState<AiPhotoEngine>('local');
  const [sourcePhoto, setSourcePhoto] = useState<DecodedPhoto | null>(null);
  const [outputPhoto, setOutputPhoto] = useState<DecodedPhoto | null>(null);
  const [runMeta, setRunMeta] = useState<PhotoRunMeta | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // Local Remove BG controls
  const [tolerance, setTolerance] = useState(34);
  const [featherPx, setFeatherPx] = useState(1);
  const [decontaminate, setDecontaminate] = useState(true);

  // Restore Face controls
  const [fidelity, setFidelity] = useState(0.7);
  const [restoreUpscale, setRestoreUpscale] = useState<1 | 2>(1);
  const [localStrength, setLocalStrength] = useState(0.65);
  const [localContrast, setLocalContrast] = useState(0.18);

  // Preview controls
  const [previewMode, setPreviewMode] = useState<PreviewMode>('split');
  const [backdrop, setBackdrop] = useState<BackdropMode>('checker');
  const [splitPos, setSplitPos] = useState(50);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const draggingSplitRef = useRef(false);

  const removeBgGpuReady = Boolean(mlStatus?.removeBgAvailable);
  const restoreFaceGpuReady = Boolean(mlStatus?.restoreFaceAvailable);
  const activeGpuReady =
    mode === 'remove_bg' ? removeBgGpuReady : restoreFaceGpuReady;
  const activeCreditCost =
    mode === 'remove_bg'
      ? CREDIT_COSTS.ml_remove_bg
      : CREDIT_COSTS.ml_restore_face;

  useEffect(() => {
    // Automatically pick GPU if ready when user switches mode, otherwise keep honest local default
    if (activeGpuReady) {
      setEngine('hf_gpu');
    } else {
      setEngine('local');
    }
  }, [activeGpuReady, mode]);

  const handleFilesSelected = useCallback(async (file: File | undefined | null) => {
    if (!file) return;
    setErrorMsg(null);
    try {
      const decoded = await decodeFileToPhoto(file);
      setSourcePhoto(decoded);
      setOutputPhoto(null);
      setRunMeta(null);
      setSplitPos(50);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memuat gambar.');
    }
  }, []);

  const handleLoadStudioImage = () => {
    if (!studioImage) return;
    setErrorMsg(null);
    setSourcePhoto({
      dataUrl: studioImage.dataUrl,
      imageData: studioImage.imageData,
      width: studioImage.imageData.width,
      height: studioImage.imageData.height,
      fileName: studioImage.fileName,
    });
    setOutputPhoto(null);
    setRunMeta(null);
    setSplitPos(50);
  };

  const handleLoadDemo = useCallback(
    (targetMode: AiPhotoMode = mode) => {
      setErrorMsg(null);
      const demo = createDemoPhoto(targetMode);
      if (!demo) {
        setErrorMsg('Browser tidak mendukung pembuatan kanvas demo.');
        return;
      }
      setSourcePhoto(demo);
      setOutputPhoto(null);
      setRunMeta(null);
      setSplitPos(50);
    },
    [mode]
  );

  const runLocalRemoveBg = useCallback(
    (photo: DecodedPhoto, notice: string | null) => {
      const res = removeSolidBackgroundLocal(
        photo.imageData.data,
        photo.width,
        photo.height,
        { tolerance, featherPx, decontaminateEdges: decontaminate }
      );
      const canvas = document.createElement('canvas');
      canvas.width = photo.width;
      canvas.height = photo.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas browser tidak tersedia.');
      }
      const nextImageData = new ImageData(
        new Uint8ClampedArray(res.pixels),
        photo.width,
        photo.height
      );
      ctx.putImageData(nextImageData, 0, 0);
      setOutputPhoto({
        dataUrl: canvas.toDataURL('image/png'),
        imageData: nextImageData,
        width: photo.width,
        height: photo.height,
        fileName: buildOutputFilename(photo.fileName, 'remove_bg'),
      });
      setRunMeta({
        mode: 'remove_bg',
        engineUsed: 'local',
        engineLabel: 'Lokal Latar Polos',
        width: photo.width,
        height: photo.height,
        creditCharged: 0,
        notice,
        removedPercent: Math.round(res.transparentRatio * 100),
      });
      setPreviewMode('split');
    },
    [decontaminate, featherPx, tolerance]
  );

  const runLocalRestoreFace = useCallback(
    (photo: DecodedPhoto, notice: string | null) => {
      const res = enhancePortraitLocal(
        photo.imageData.data,
        photo.width,
        photo.height,
        { strength: localStrength, contrastBoost: localContrast }
      );
      const canvas = document.createElement('canvas');
      canvas.width = photo.width;
      canvas.height = photo.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas browser tidak tersedia.');
      }
      const nextImageData = new ImageData(
        new Uint8ClampedArray(res.pixels),
        photo.width,
        photo.height
      );
      ctx.putImageData(nextImageData, 0, 0);
      setOutputPhoto({
        dataUrl: canvas.toDataURL('image/png'),
        imageData: nextImageData,
        width: photo.width,
        height: photo.height,
        fileName: buildOutputFilename(photo.fileName, 'restore_face'),
      });
      setRunMeta({
        mode: 'restore_face',
        engineUsed: 'local',
        engineLabel: 'Lokal Pertajam & Kontras',
        width: photo.width,
        height: photo.height,
        creditCharged: 0,
        notice,
      });
      setPreviewMode('split');
    },
    [localContrast, localStrength]
  );

  const handleProcess = async () => {
    if (!sourcePhoto || isProcessing) return;
    setErrorMsg(null);
    setIsProcessing(true);

    try {
      // Allow UI spinner frame to paint before synchronous local canvas work
      await new Promise((r) => setTimeout(r, 20));

      if (engine === 'hf_gpu') {
        if (!isSignedIn) {
          if (mode === 'remove_bg') {
            runLocalRemoveBg(
              sourcePhoto,
              'Masuk dengan akun Google untuk memakai BiRefNet / RMBG GPU. Otomatis diproses dengan mesin Lokal (0 kredit).'
            );
          } else {
            runLocalRestoreFace(
              sourcePhoto,
              'Masuk dengan akun Google untuk memakai GFPGAN / CodeFormer GPU. Otomatis diproses dengan mesin Lokal (0 kredit).'
            );
          }
          return;
        }

        if (
          !isUnlimited &&
          creditsRemaining !== null &&
          creditsRemaining < activeCreditCost
        ) {
          setErrorMsg(
            `Kredit tidak cukup (butuh ${activeCreditCost} kredit, tersisa ${creditsRemaining}). Gunakan mesin Lokal (0 kredit) atau buka tab Harga.`
          );
          return;
        }

        if (mode === 'remove_bg') {
          const gpuRes = await runMlRemoveBg(sourcePhoto.dataUrl);
          if (gpuRes.active && gpuRes.imageBase64) {
            const decoded = await decodeBase64Png(
              gpuRes.imageBase64,
              gpuRes.width ?? sourcePhoto.width,
              gpuRes.height ?? sourcePhoto.height,
              buildOutputFilename(sourcePhoto.fileName, 'remove_bg')
            );
            if (decoded) {
              setOutputPhoto(decoded);
              setRunMeta({
                mode: 'remove_bg',
                engineUsed: 'hf_gpu',
                engineLabel:
                  gpuRes.engine === 'rmbg'
                    ? 'HF GPU · RMBG-2.0'
                    : 'HF GPU · BiRefNet',
                width: decoded.width,
                height: decoded.height,
                creditCharged: isUnlimited ? 0 : CREDIT_COSTS.ml_remove_bg,
                notice: null,
              });
              setPreviewMode('split');
              if (onConsumeRemoveBgCredit) {
                await onConsumeRemoveBgCredit(sourcePhoto.fileName);
              }
              return;
            }
          }
          runLocalRemoveBg(
            sourcePhoto,
            gpuRes.reason ??
              'Server Hapus Background Hugging Face belum aktif; otomatis diproses dengan mesin Lokal (0 kredit).'
          );
          return;
        }

        const gpuRes = await runMlRestoreFace(
          sourcePhoto.dataUrl,
          fidelity,
          restoreUpscale
        );
        if (gpuRes.active && gpuRes.imageBase64) {
          const decoded = await decodeBase64Png(
            gpuRes.imageBase64,
            gpuRes.width ?? sourcePhoto.width,
            gpuRes.height ?? sourcePhoto.height,
            buildOutputFilename(sourcePhoto.fileName, 'restore_face')
          );
          if (decoded) {
            setOutputPhoto(decoded);
            setRunMeta({
              mode: 'restore_face',
              engineUsed: 'hf_gpu',
              engineLabel:
                gpuRes.engine === 'codeformer'
                  ? 'HF GPU · CodeFormer'
                  : 'HF GPU · GFPGAN v1.4',
              width: decoded.width,
              height: decoded.height,
              creditCharged: isUnlimited ? 0 : CREDIT_COSTS.ml_restore_face,
              notice: null,
            });
            setPreviewMode('split');
            if (onConsumeRestoreFaceCredit) {
              await onConsumeRestoreFaceCredit(sourcePhoto.fileName);
            }
            return;
          }
        }
        runLocalRestoreFace(
          sourcePhoto,
          gpuRes.reason ??
            'Server Restorasi Wajah Hugging Face belum aktif; otomatis diproses dengan mesin Lokal (0 kredit).'
        );
        return;
      }

      if (mode === 'remove_bg') {
        runLocalRemoveBg(sourcePhoto, null);
      } else {
        runLocalRestoreFace(sourcePhoto, null);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal memproses gambar.');
    } finally {
      setIsProcessing(false);
    }
  };

  const handleDownloadPng = () => {
    if (!outputPhoto) return;
    const link = document.createElement('a');
    link.href = outputPhoto.dataUrl;
    link.download = outputPhoto.fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleSplitPointerMove = useCallback((clientX: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPos(Math.max(0, Math.min(100, pct)));
  }, []);

  const backdropStyle = useMemo<React.CSSProperties>(() => {
    if (backdrop === 'light') {
      return { backgroundColor: '#f8fafc' };
    }
    if (backdrop === 'dark') {
      return { backgroundColor: '#0b0f17' };
    }
    return {
      backgroundColor: '#1a1f2b',
      backgroundImage:
        'linear-gradient(45deg, #252c3b 25%, transparent 25%), linear-gradient(-45deg, #252c3b 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #252c3b 75%), linear-gradient(-45deg, transparent 75%, #252c3b 75%)',
      backgroundSize: '20px 20px',
      backgroundPosition: '0 0, 0 10px, 10px -10px, -10px 0px',
    };
  }, [backdrop]);

  const handleModeSwitch = (nextMode: AiPhotoMode) => {
    if (nextMode === mode) return;
    setMode(nextMode);
    setOutputPhoto(null);
    setRunMeta(null);
    setErrorMsg(null);
  };

  return (
    <section
      aria-label="Workspace AI Foto"
      className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6"
    >
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-hairline pb-5">
        <div className="space-y-2 max-w-2xl">
          <p className="text-xs font-medium text-ink-subtle">
            AI Foto Studio · Hugging Face ZeroGPU &amp; Fallback Lokal
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-ink">
            Hapus Background &amp; Restorasi Foto
          </h1>
          <p className="text-sm text-ink-muted leading-relaxed">
            Potong latar belakang kelas studio (BiRefNet / RMBG-2.0) dan pulihkan foto atau wajah buram (GFPGAN / CodeFormer). Mesin lokal selalu tersedia gratis tanpa batas bila server GPU belum aktif.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs text-ink-muted shrink-0">
          <span
            className={`inline-block w-2 h-2 rounded-full ${
              activeGpuReady ? 'bg-success' : 'bg-warning'
            }`}
            aria-hidden="true"
          />
          <span>
            {activeGpuReady
              ? mode === 'remove_bg'
                ? 'GPU BiRefNet / RMBG siap'
                : 'GPU GFPGAN / CodeFormer siap'
              : 'GPU belum aktif · Fallback Lokal siap'}
          </span>
        </div>
      </div>

      {/* 4-Tool Segmented Bar */}
      <div
        role="tablist"
        aria-label="Pilih alat AI Foto Studio"
        className="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 bg-surface-1 border border-hairline rounded-lg w-full sm:w-fit max-w-full"
      >
        <button
          type="button"
          role="tab"
          aria-selected={toolTab === 'photo' && mode === 'remove_bg'}
          onClick={() => {
            setToolTab('photo');
            handleModeSwitch('remove_bg');
          }}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
            toolTab === 'photo' && mode === 'remove_bg'
              ? 'bg-primary text-white'
              : 'text-ink-muted hover:text-ink'
          }`}
        >
          <Scissors className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Hapus BG</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={toolTab === 'photo' && mode === 'restore_face'}
          onClick={() => {
            setToolTab('photo');
            handleModeSwitch('restore_face');
          }}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
            toolTab === 'photo' && mode === 'restore_face'
              ? 'bg-primary text-white'
              : 'text-ink-muted hover:text-ink'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Restorasi</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={toolTab === 'scanner'}
          onClick={() => setToolTab('scanner')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
            toolTab === 'scanner'
              ? 'bg-primary text-white'
              : 'text-ink-muted hover:text-ink'
          }`}
        >
          <ScanText className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Scanner</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={toolTab === 'scribble'}
          onClick={() => setToolTab('scribble')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
            toolTab === 'scribble'
              ? 'bg-primary text-white'
              : 'text-ink-muted hover:text-ink'
          }`}
        >
          <PencilRuler className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Sketsa AI</span>
        </button>
      </div>

      {toolTab === 'scanner' ? (
        <DocumentScannerPanel />
      ) : toolTab === 'scribble' ? (
        <ScribbleAiPanel
          mlStatus={mlStatus}
          isSignedIn={isSignedIn}
          isUnlimited={isUnlimited}
          creditsRemaining={creditsRemaining}
          onOpenPricing={onOpenPricing}
          onConsumeScribbleCredit={onConsumeScribbleCredit}
          onSendToTraceVector={onSendToTraceVector}
        />
      ) : (
      /* Main Split Workspace */
      <div className="grid grid-cols-1 lg:grid-cols-[320px_minmax(0,1fr)] gap-6 items-start">
        {/* Left Control Rail */}
        <aside className="order-2 lg:order-1 bg-surface-1 border border-hairline rounded-xl p-4 space-y-5">
          {/* Tool Mode Switcher */}
          <div className="space-y-2">
            <span className="text-xs font-medium text-ink-subtle block">
              Pilih Alat
            </span>
            <div
              role="tablist"
              aria-label="Pilih alat AI Foto"
              className="grid grid-cols-2 gap-1 p-1 bg-surface-2 border border-hairline rounded-lg"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'remove_bg'}
                onClick={() => handleModeSwitch('remove_bg')}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  mode === 'remove_bg'
                    ? 'bg-surface-3 text-ink'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                <Scissors className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Hapus BG</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'restore_face'}
                onClick={() => handleModeSwitch('restore_face')}
                className={`inline-flex items-center justify-center gap-1.5 py-2 px-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  mode === 'restore_face'
                    ? 'bg-surface-3 text-ink'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Restorasi</span>
              </button>
            </div>
          </div>

          {/* Engine Switcher */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-ink-subtle">
                Mesin Pemroses
              </span>
              <span className="text-[11px] font-mono tabular-nums text-ink-muted">
                {engine === 'hf_gpu'
                  ? isUnlimited
                    ? 'Unlimited · 0 kredit'
                    : `${activeCreditCost} kredit`
                  : 'Gratis · 0 kredit'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setEngine('hf_gpu')}
                className={`py-2 px-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer text-left ${
                  engine === 'hf_gpu'
                    ? 'border-primary bg-primary/10 text-ink'
                    : 'border-hairline bg-surface-2 text-ink-muted hover:text-ink'
                }`}
              >
                <div className="leading-tight">HF AI GPU</div>
                <div className="text-[11px] text-ink-subtle mt-0.5 truncate">
                  {mode === 'remove_bg' ? 'BiRefNet / RMBG' : 'GFPGAN / CF'}
                </div>
              </button>
              <button
                type="button"
                onClick={() => setEngine('local')}
                className={`py-2 px-2.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer text-left ${
                  engine === 'local'
                    ? 'border-primary bg-primary/10 text-ink'
                    : 'border-hairline bg-surface-2 text-ink-muted hover:text-ink'
                }`}
              >
                <div className="leading-tight">Lokal</div>
                <div className="text-[11px] text-ink-subtle mt-0.5 truncate">
                  Instan di browser
                </div>
              </button>
            </div>
            {engine === 'hf_gpu' && !activeGpuReady && (
              <p className="text-[11px] text-warning leading-snug">
                Endpoint Hugging Face belum aktif. Jika dijalankan, sistem otomatis beralih ke mesin Lokal tanpa memotong kredit.
              </p>
            )}
          </div>

          {/* Mode-Specific Controls */}
          <div className="space-y-4 pt-2 border-t border-hairline">
            {mode === 'remove_bg' ? (
              engine === 'local' || !removeBgGpuReady ? (
                <>
                  <label className="block space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-ink-muted">Toleransi Warna Latar</span>
                      <span className="font-mono tabular-nums text-ink">{tolerance}</span>
                    </div>
                    <input
                      type="range"
                      min={8}
                      max={90}
                      step={2}
                      value={tolerance}
                      onChange={(e) => setTolerance(Number(e.target.value))}
                      className="w-full accent-primary cursor-pointer"
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-ink-muted">Haluskan Tepi (Feather)</span>
                      <span className="font-mono tabular-nums text-ink">{featherPx} px</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={3}
                      step={1}
                      value={featherPx}
                      onChange={(e) => setFeatherPx(Number(e.target.value))}
                      className="w-full accent-primary cursor-pointer"
                    />
                  </label>

                  <label className="flex items-center gap-2 text-xs text-ink-muted cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={decontaminate}
                      onChange={(e) => setDecontaminate(e.target.checked)}
                      className="accent-primary rounded"
                    />
                    <span>Bersihkan sisa warna tepi</span>
                  </label>
                </>
              ) : (
                <p className="text-xs text-ink-muted leading-relaxed">
                  Model <span className="text-ink font-medium">{mlStatus?.removeBgModel ?? 'BiRefNet'}</span> otomatis memisahkan objek utama dari latar belakang kompleks, termasuk rambut, bulu, dan produk transparan.
                </p>
              )
            ) : engine === 'hf_gpu' && restoreFaceGpuReady ? (
              <>
                <label className="block space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-ink-muted">Fidelity Wajah</span>
                    <span className="font-mono tabular-nums text-ink">
                      {fidelity.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={fidelity}
                    onChange={(e) => setFidelity(Number(e.target.value))}
                    className="w-full accent-primary cursor-pointer"
                  />
                  <div className="flex justify-between text-[11px] text-ink-subtle">
                    <span>Halus maksimal</span>
                    <span>Mirip foto asli</span>
                  </div>
                </label>

                <div className="space-y-1.5">
                  <span className="text-xs text-ink-muted block">Skala Output</span>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setRestoreUpscale(1)}
                      className={`py-1.5 rounded-md border text-xs font-medium cursor-pointer ${
                        restoreUpscale === 1
                          ? 'border-primary bg-primary/10 text-ink'
                          : 'border-hairline bg-surface-2 text-ink-muted'
                      }`}
                    >
                      1× Asli
                    </button>
                    <button
                      type="button"
                      onClick={() => setRestoreUpscale(2)}
                      className={`py-1.5 rounded-md border text-xs font-medium cursor-pointer ${
                        restoreUpscale === 2
                          ? 'border-primary bg-primary/10 text-ink'
                          : 'border-hairline bg-surface-2 text-ink-muted'
                      }`}
                    >
                      2× Tajam
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <label className="block space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-ink-muted">Ketajaman Detail</span>
                    <span className="font-mono tabular-nums text-ink">
                      {Math.round(localStrength * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.1}
                    max={1.3}
                    step={0.05}
                    value={localStrength}
                    onChange={(e) => setLocalStrength(Number(e.target.value))}
                    className="w-full accent-primary cursor-pointer"
                  />
                </label>

                <label className="block space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-ink-muted">Kontras &amp; Kejernihan</span>
                    <span className="font-mono tabular-nums text-ink">
                      {Math.round(localContrast * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={0.45}
                    step={0.03}
                    value={localContrast}
                    onChange={(e) => setLocalContrast(Number(e.target.value))}
                    className="w-full accent-primary cursor-pointer"
                  />
                </label>
              </>
            )}
          </div>

          {/* Primary Action */}
          <div className="space-y-2.5 pt-2 border-t border-hairline">
            <button
              type="button"
              disabled={!sourcePhoto || isProcessing}
              onClick={() => void handleProcess()}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-primary hover:bg-primary-hover disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-medium transition-colors cursor-pointer"
            >
              {mode === 'remove_bg' ? (
                <Scissors className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Sparkles className="w-4 h-4" aria-hidden="true" />
              )}
              <span>
                {isProcessing
                  ? 'Memproses...'
                  : mode === 'remove_bg'
                    ? 'Hapus Background'
                    : 'Restorasi Foto & Wajah'}
              </span>
            </button>

            {errorMsg && (
              <div
                role="alert"
                className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg p-2.5 leading-snug space-y-1.5"
              >
                <p>{errorMsg}</p>
                {onOpenPricing && errorMsg.includes('Kredit') && (
                  <button
                    type="button"
                    onClick={onOpenPricing}
                    className="underline font-medium text-ink cursor-pointer"
                  >
                    Lihat paket &amp; kuota kredit
                  </button>
                )}
              </div>
            )}

            {runMeta?.notice && (
              <p className="text-xs text-warning bg-warning/10 border border-warning/30 rounded-lg p-2.5 leading-snug">
                {runMeta.notice}
              </p>
            )}
          </div>

          {/* Quick Source Helpers */}
          <div className="space-y-2 pt-2 border-t border-hairline">
            <span className="text-xs font-medium text-ink-subtle block">
              Sumber Cepat
            </span>
            <div className="flex flex-col gap-1.5">
              <button
                type="button"
                onClick={() => handleLoadDemo(mode)}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline text-xs font-medium text-ink transition-colors cursor-pointer"
              >
                <ImageIcon className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
                <span>
                  {mode === 'remove_bg'
                    ? 'Muat Contoh Produk'
                    : 'Muat Contoh Potret'}
                </span>
              </button>
              {studioImage && (
                <button
                  type="button"
                  onClick={handleLoadStudioImage}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline text-xs font-medium text-ink-muted hover:text-ink transition-colors cursor-pointer"
                >
                  <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Gunakan Gambar Studio</span>
                </button>
              )}
            </div>
          </div>
        </aside>

        {/* Right Interactive Preview Stage */}
        <div className="order-1 lg:order-2 space-y-4 min-w-0">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              void handleFilesSelected(e.target.files?.[0]);
              e.target.value = '';
            }}
          />

          {!sourcePhoto ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                void handleFilesSelected(e.dataTransfer.files?.[0]);
              }}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`min-h-[420px] rounded-xl border border-dashed flex flex-col items-center justify-center gap-4 p-8 text-center cursor-pointer transition-colors ${
                isDragging
                  ? 'border-primary bg-primary/10'
                  : 'border-hairline-strong bg-surface-1 hover:bg-surface-2/60'
              }`}
            >
              <div className="w-12 h-12 rounded-xl bg-surface-2 border border-hairline flex items-center justify-center text-primary-text">
                <Upload className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="space-y-1 max-w-md">
                <p className="text-base font-medium text-ink">
                  Seret &amp; lepas foto di sini, atau klik untuk memilih
                </p>
                <p className="text-xs text-ink-muted">
                  Mendukung PNG, JPG, dan WebP hingga 12 MB. Foto tidak disimpan di server.
                </p>
              </div>
              <div
                className="flex flex-wrap items-center justify-center gap-2"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-medium cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Pilih Foto</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleLoadDemo(mode)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline-strong text-ink text-xs font-medium cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {mode === 'remove_bg'
                      ? 'Coba Contoh Produk'
                      : 'Coba Contoh Potret'}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-surface-1 border border-hairline rounded-xl overflow-hidden">
              {/* Preview Toolbar */}
              <div className="px-4 py-2.5 border-b border-hairline flex flex-wrap items-center justify-between gap-2 bg-surface-1">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-xs font-medium text-ink truncate max-w-[180px] sm:max-w-[260px]">
                    {sourcePhoto.fileName}
                  </span>
                  <span className="text-xs font-mono tabular-nums text-ink-subtle shrink-0">
                    {outputPhoto ? outputPhoto.width : sourcePhoto.width}×
                    {outputPhoto ? outputPhoto.height : sourcePhoto.height} px
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {outputPhoto && (
                    <div className="inline-flex items-center p-0.5 bg-surface-2 border border-hairline rounded-md text-xs">
                      {(
                        [
                          { id: 'split', label: 'Bandingkan' },
                          { id: 'after', label: 'Sesudah' },
                          { id: 'before', label: 'Sebelum' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setPreviewMode(opt.id)}
                          className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                            previewMode === opt.id
                              ? 'bg-surface-3 text-ink'
                              : 'text-ink-muted hover:text-ink'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}

                  {mode === 'remove_bg' && (
                    <div
                      role="group"
                      aria-label="Latar pratinjau"
                      className="inline-flex items-center p-0.5 bg-surface-2 border border-hairline rounded-md text-xs"
                    >
                      {(
                        [
                          { id: 'checker', label: 'Catur' },
                          { id: 'light', label: 'Terang' },
                          { id: 'dark', label: 'Gelap' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setBackdrop(opt.id)}
                          className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer ${
                            backdrop === opt.id
                              ? 'bg-surface-3 text-ink'
                              : 'text-ink-muted hover:text-ink'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Canvas Area */}
              <div
                ref={stageRef}
                style={mode === 'remove_bg' ? backdropStyle : { backgroundColor: '#11151d' }}
                onPointerDown={(e) => {
                  if (!outputPhoto || previewMode !== 'split') return;
                  draggingSplitRef.current = true;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  handleSplitPointerMove(e.clientX);
                }}
                onPointerMove={(e) => {
                  if (!draggingSplitRef.current) return;
                  handleSplitPointerMove(e.clientX);
                }}
                onPointerUp={() => {
                  draggingSplitRef.current = false;
                }}
                className="relative w-full h-[380px] sm:h-[460px] flex items-center justify-center overflow-hidden select-none touch-none"
              >
                {/* Base layer: After (or Before if no output yet / preview=before) */}
                <img
                  src={
                    outputPhoto && previewMode !== 'before'
                      ? outputPhoto.dataUrl
                      : sourcePhoto.dataUrl
                  }
                  alt={
                    outputPhoto && previewMode !== 'before'
                      ? 'Hasil proses AI Foto'
                      : 'Foto asli'
                  }
                  draggable={false}
                  className="max-w-full max-h-full object-contain pointer-events-none"
                />

                {/* Split overlay: Before clipped on left side */}
                {outputPhoto && previewMode === 'split' && (
                  <>
                    <div
                      className="absolute inset-0 flex items-center justify-center overflow-hidden pointer-events-none"
                      style={{
                        clipPath: `inset(0 ${100 - splitPos}% 0 0)`,
                      }}
                    >
                      <img
                        src={sourcePhoto.dataUrl}
                        alt="Sebelum diproses"
                        draggable={false}
                        className="max-w-full max-h-full object-contain"
                      />
                    </div>
                    <div
                      aria-hidden="true"
                      className="absolute top-0 bottom-0 w-px bg-white/90 shadow pointer-events-none"
                      style={{ left: `${splitPos}%` }}
                    >
                      <div className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-7 h-7 rounded-full bg-surface-1 border border-white/80 flex items-center justify-center text-ink">
                        <Columns2 className="w-3.5 h-3.5" />
                      </div>
                    </div>
                    <span className="absolute top-3 left-3 px-2 py-0.5 rounded bg-black/65 text-[11px] font-medium text-white pointer-events-none">
                      Sebelum
                    </span>
                    <span className="absolute top-3 right-3 px-2 py-0.5 rounded bg-black/65 text-[11px] font-medium text-white pointer-events-none">
                      Sesudah
                    </span>
                  </>
                )}
              </div>

              {/* Keyboard-accessible split slider */}
              {outputPhoto && previewMode === 'split' && (
                <div className="px-4 py-2 border-t border-hairline bg-surface-2/40 flex items-center gap-3">
                  <span className="text-[11px] text-ink-subtle shrink-0">
                    Geser perbandingan
                  </span>
                  <input
                    type="range"
                    aria-label="Posisi perbandingan sebelum dan sesudah"
                    min={0}
                    max={100}
                    value={Math.round(splitPos)}
                    onChange={(e) => setSplitPos(Number(e.target.value))}
                    className="w-full accent-primary cursor-pointer"
                  />
                  <span className="text-[11px] font-mono tabular-nums text-ink-muted shrink-0 w-9 text-right">
                    {Math.round(splitPos)}%
                  </span>
                </div>
              )}

              {/* Output Info & Actions Bar */}
              <div className="px-4 py-3 border-t border-hairline bg-surface-1 flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs text-ink-muted flex flex-wrap items-center gap-x-2 gap-y-1">
                  {runMeta ? (
                    <>
                      <span className="text-ink font-medium">
                        {runMeta.engineLabel}
                      </span>
                      {typeof runMeta.removedPercent === 'number' && (
                        <>
                          <span aria-hidden="true" className="text-ink-subtle">·</span>
                          <span className="font-mono tabular-nums">
                            {runMeta.removedPercent}% latar dihapus
                          </span>
                        </>
                      )}
                      <span aria-hidden="true" className="text-ink-subtle">·</span>
                      <span className="font-mono tabular-nums">
                        {runMeta.creditCharged === 0
                          ? '0 kredit'
                          : `-${runMeta.creditCharged} kredit`}
                      </span>
                    </>
                  ) : (
                    <span>
                      Siap diproses. Tekan tombol di panel kiri untuk melihat perbandingan sebelum/sesudah.
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline text-xs font-medium text-ink-muted hover:text-ink cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Ganti Foto</span>
                  </button>

                  {outputPhoto && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          onSendToUpscale({
                            dataUrl: outputPhoto.dataUrl,
                            imageData: outputPhoto.imageData,
                            fileName: outputPhoto.fileName,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline text-xs font-medium text-ink cursor-pointer"
                      >
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Kirim ke Upscale</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onSendToTraceVector({
                            dataUrl: outputPhoto.dataUrl,
                            imageData: outputPhoto.imageData,
                            fileName: outputPhoto.fileName,
                          })
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-surface-2 hover:bg-surface-3 border border-hairline text-xs font-medium text-ink cursor-pointer"
                      >
                        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Kirim ke Trace Vector</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleDownloadPng}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-primary hover:bg-primary-hover text-white text-xs font-medium cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Unduh PNG</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
      )}
    </section>
  );
};
