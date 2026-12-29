import React, { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import {
  ChevronLeft,
  ChevronRight,
  GitBranch,
  MoveHorizontal,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

type CompareSceneId = 'logo' | 'dtf' | 'typography';

interface HeroVectorCompareProps {
  onDropFile: (file: File) => void;
  onOpenStudio: () => void;
}

const SCENES: Array<{
  id: CompareSceneId;
  label: string;
  caption: string;
}> = [
  {
    id: 'logo',
    label: 'Logo',
    caption: 'Batas kurva mulus & lingkaran presisi tanpa gerigi',
  },
  {
    id: 'dtf',
    label: 'Sablon DTF',
    caption: 'Warna solid terkunci, siap cetak & cutting stiker',
  },
  {
    id: 'typography',
    label: 'Tipografi',
    caption: 'Sudut huruf tajam & lubang tengah presisi sub-piksel',
  },
];

const renderSceneSvgContent = (scene: CompareSceneId, wireframe: boolean) => {
  const strokeOnly = (color: string) =>
    wireframe ? { fill: 'rgba(255,255,255,0.22)', stroke: color, strokeWidth: 2 } : { fill: color };

  if (scene === 'logo') {
    return (
      <>
        <rect x="0" y="0" width="480" height="360" fill={wireframe ? '#f9f4f2' : '#f4eee9'} />
        {wireframe && (
          <g stroke="#e2ded9" strokeWidth="1">
            {Array.from({ length: 12 }).map((_, i) => (
              <line key={`v-${i}`} x1={i * 40} y1="0" x2={i * 40} y2="360" />
            ))}
            {Array.from({ length: 9 }).map((_, i) => (
              <line key={`h-${i}`} x1="0" y1={i * 40} x2="480" y2={i * 40} />
            ))}
          </g>
        )}
        {/* Outer rounded emblem */}
        <rect
          x="96"
          y="46"
          width="288"
          height="268"
          rx="64"
          {...strokeOnly('#2d2c2b')}
        />
        {/* Sun circle */}
        <circle cx="240" cy="148" r="68" {...strokeOnly('#f47d31')} />
        {/* Warm yellow crest */}
        <path
          d="M148 240 C176 196, 224 196, 240 226 C262 184, 312 184, 336 240 L336 266 C336 282, 324 290, 306 290 L174 290 C156 290, 148 282, 148 266 Z"
          {...strokeOnly('#ffce00')}
        />
        {/* Mindful blue accent star/diamond */}
        <path
          d="M240 106 L254 134 L284 148 L254 162 L240 190 L226 162 L196 148 L226 134 Z"
          {...strokeOnly('#0061ef')}
        />
        {wireframe && (
          <g>
            {/* Bezier handle guides */}
            <line x1="148" y1="240" x2="176" y2="196" stroke="#0061ef" strokeWidth="1.2" strokeDasharray="3 3" />
            <line x1="240" y1="226" x2="224" y2="196" stroke="#0061ef" strokeWidth="1.2" strokeDasharray="3 3" />
            <line x1="240" y1="226" x2="262" y2="184" stroke="#0061ef" strokeWidth="1.2" strokeDasharray="3 3" />
            <line x1="336" y1="240" x2="312" y2="184" stroke="#0061ef" strokeWidth="1.2" strokeDasharray="3 3" />
            {/* Anchor nodes */}
            {[
              [96, 110],
              [160, 46],
              [320, 46],
              [384, 110],
              [240, 80],
              [308, 148],
              [240, 216],
              [172, 148],
              [148, 240],
              [240, 226],
              [336, 240],
              [240, 106],
              [284, 148],
              [240, 190],
              [196, 148],
            ].map(([cx, cy], idx) => (
              <rect
                key={idx}
                x={cx - 3.5}
                y={cy - 3.5}
                width="7"
                height="7"
                fill="#ffffff"
                stroke="#0061ef"
                strokeWidth="1.6"
              />
            ))}
            {[
              [176, 196],
              [224, 196],
              [262, 184],
              [312, 184],
            ].map(([cx, cy], idx) => (
              <circle
                key={`h-${idx}`}
                cx={cx}
                cy={cy}
                r="3"
                fill="#f47d31"
                stroke="#ffffff"
                strokeWidth="1.2"
              />
            ))}
          </g>
        )}
      </>
    );
  }

  if (scene === 'dtf') {
    return (
      <>
        <rect x="0" y="0" width="480" height="360" fill={wireframe ? '#f9f4f2' : '#3b197f'} />
        {wireframe && (
          <g stroke="#e2ded9" strokeWidth="1">
            {Array.from({ length: 12 }).map((_, i) => (
              <line key={`v-${i}`} x1={i * 40} y1="0" x2={i * 40} y2="360" />
            ))}
            {Array.from({ length: 9 }).map((_, i) => (
              <line key={`h-${i}`} x1="0" y1={i * 40} x2="480" y2={i * 40} />
            ))}
          </g>
        )}
        {/* Die-cut sticker border */}
        <path
          d="M110 264 C84 232, 92 146, 144 98 C194 52, 290 50, 342 104 C394 158, 392 238, 362 268 C332 298, 136 296, 110 264 Z"
          {...(wireframe
            ? { fill: 'rgba(255,255,255,0.3)', stroke: '#3b197f', strokeWidth: 2, strokeDasharray: '6 4' }
            : { fill: '#ffffff' })}
        />
        {/* Mascot body */}
        <path
          d="M138 250 C122 214, 132 138, 184 108 C236 78, 308 92, 336 146 C362 198, 346 250, 316 266 L166 266 C152 266, 142 258, 138 250 Z"
          {...strokeOnly('#f47d31')}
        />
        {/* Cheek arcs */}
        <circle cx="192" cy="198" r="18" {...strokeOnly('#ffce00')} />
        <circle cx="290" cy="198" r="18" {...strokeOnly('#ffce00')} />
        {/* Eyes & smile */}
        <path d="M188 172 C192 158, 212 158, 216 172" fill="none" stroke="#2d2c2b" strokeWidth="7" strokeLinecap="round" />
        <path d="M266 172 C270 158, 290 158, 294 172" fill="none" stroke="#2d2c2b" strokeWidth="7" strokeLinecap="round" />
        <path d="M214 206 C228 228, 254 228, 268 206" fill="none" stroke="#2d2c2b" strokeWidth="7" strokeLinecap="round" />
        {/* Floating celeste badge */}
        <circle cx="338" cy="108" r="24" {...strokeOnly('#00a4ff')} />
        <path d="M328 108 L335 115 L350 99" fill="none" stroke={wireframe ? '#0061ef' : '#ffffff'} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
        {wireframe && (
          <g>
            {[
              [144, 98],
              [342, 104],
              [362, 268],
              [110, 264],
              [184, 108],
              [336, 146],
              [192, 198],
              [290, 198],
              [338, 108],
            ].map(([cx, cy], idx) => (
              <rect
                key={idx}
                x={cx - 3.5}
                y={cy - 3.5}
                width="7"
                height="7"
                fill="#ffffff"
                stroke="#0061ef"
                strokeWidth="1.6"
              />
            ))}
          </g>
        )}
      </>
    );
  }

  // typography
  return (
    <>
      <rect x="0" y="0" width="480" height="360" fill={wireframe ? '#f9f4f2' : '#ffce00'} />
      {wireframe && (
        <g stroke="#e2ded9" strokeWidth="1">
          {Array.from({ length: 12 }).map((_, i) => (
            <line key={`v-${i}`} x1={i * 40} y1="0" x2={i * 40} y2="360" />
          ))}
          {Array.from({ length: 9 }).map((_, i) => (
            <line key={`h-${i}`} x1="0" y1={i * 40} x2="480" y2={i * 40} />
          ))}
        </g>
      )}
      <text
        x="240"
        y="196"
        textAnchor="middle"
        fontSize="126"
        fontWeight="800"
        letterSpacing="-6"
        fontFamily="Plus Jakarta Sans, sans-serif"
        {...(wireframe
          ? { fill: 'rgba(255,255,255,0.2)', stroke: '#0061ef', strokeWidth: 2.2 }
          : { fill: '#2d2c2b' })}
      >
        DTF
      </text>
      <text
        x="240"
        y="254"
        textAnchor="middle"
        fontSize="26"
        fontWeight="700"
        letterSpacing="6"
        fontFamily="Plus Jakarta Sans, sans-serif"
        {...(wireframe
          ? { fill: 'rgba(255,255,255,0.2)', stroke: '#f47d31', strokeWidth: 1.4 }
          : { fill: '#2d2c2b' })}
      >
        SIAP CETAK
      </text>
      <rect
        x="104"
        y="272"
        width="272"
        height="10"
        rx="5"
        {...strokeOnly('#f47d31')}
      />
      {wireframe && (
        <g>
          {[
            [118, 110],
            [196, 110],
            [240, 196],
            [360, 110],
            [104, 277],
            [376, 277],
            [168, 196],
            [316, 196],
          ].map(([cx, cy], idx) => (
            <rect
              key={idx}
              x={cx - 3.5}
              y={cy - 3.5}
              width="7"
              height="7"
              fill="#ffffff"
              stroke="#0061ef"
              strokeWidth="1.6"
            />
          ))}
          <line x1="104" y1="196" x2="376" y2="196" stroke="#c02626" strokeWidth="1" strokeDasharray="4 4" />
        </g>
      )}
    </>
  );
};

export const HeroVectorCompare: React.FC<HeroVectorCompareProps> = ({
  onDropFile,
  onOpenStudio,
}) => {
  const [scene, setScene] = useState<CompareSceneId>('logo');
  const [splitPct, setSplitPct] = useState<number>(50);
  const [wireframe, setWireframe] = useState<boolean>(false);
  const [zoomed, setZoomed] = useState<boolean>(false);
  const [isDraggingSplit, setIsDraggingSplit] = useState<boolean>(false);
  const [isDragOverFile, setIsDragOverFile] = useState<boolean>(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const rasterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const userInteractedRef = useRef<boolean>(false);
  const mountedRef = useRef<boolean>(false);

  // Snappy spring feedback on scene switch or wireframe toggle
  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }
    const el = stageRef.current;
    if (!el) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;
    gsap.fromTo(
      el,
      { scale: 0.975 },
      { scale: 1, duration: 0.42, ease: 'back.out(1.8)', overwrite: 'auto' }
    );
  }, [scene, wireframe]);

  // Render an authentic pixelated low-res raster version onto the left canvas
  useEffect(() => {
    const canvas = rasterCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const svgEl = document.getElementById(`hero-svg-src-${scene}`);
    if (!svgEl) return;

    const serializer = new XMLSerializer();
    const svgString = serializer.serializeToString(svgEl);
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    const img = new Image();
    img.onload = () => {
      // Draw downsampled tiny bitmap (creates genuine stair-stepped raster pixels!)
      const lowW = scene === 'typography' ? 54 : 44;
      const lowH = Math.round((lowW * 360) / 480);
      const tmp = document.createElement('canvas');
      tmp.width = lowW;
      tmp.height = lowH;
      const tctx = tmp.getContext('2d');
      if (!tctx) return;
      tctx.imageSmoothingEnabled = true;
      tctx.drawImage(img, 0, 0, lowW, lowH);

      canvas.width = 480;
      canvas.height = 360;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, 480, 360);
      ctx.drawImage(tmp, 0, 0, 480, 360);
      URL.revokeObjectURL(url);
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  }, [scene]);

  // Subtle one-time sweep inviting interaction (respects reduced motion)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) return;

    let raf = 0;
    const start = performance.now() + 500;
    const duration = 1500;
    const animate = (now: number) => {
      if (userInteractedRef.current) return;
      if (now < start) {
        raf = requestAnimationFrame(animate);
        return;
      }
      const t = Math.min(1, (now - start) / duration);
      // Smooth wave: 50 -> 28 -> 68 -> 50
      const pct = 50 - Math.sin(t * Math.PI * 2) * 20 * (1 - t * 0.35);
      setSplitPct(pct);
      if (t < 1) {
        raf = requestAnimationFrame(animate);
      } else {
        setSplitPct(50);
      }
    };
    raf = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(raf);
  }, []);

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(4, Math.min(96, pct)));
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    userInteractedRef.current = true;
    setIsDraggingSplit(true);
    e.currentTarget.setPointerCapture(e.pointerId);
    updateSplitFromClientX(e.clientX);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplit) return;
    updateSplitFromClientX(e.clientX);
  };

  const handlePointerUp = () => {
    setIsDraggingSplit(false);
  };

  const activeScene = SCENES.find((s) => s.id === scene) ?? SCENES[0];
  const scaleTransform = zoomed ? 'scale(2.1)' : 'scale(1)';

  return (
    <div className="space-y-3">
      {/* Hidden clean SVG source used to rasterize authentic pixelated comparison */}
      <svg
        id={`hero-svg-src-${scene}`}
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 480 360"
        width="480"
        height="360"
        className="sr-only"
        aria-hidden="true"
      >
        {renderSceneSvgContent(scene, false)}
      </svg>

      {/* Top scene & inspector controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Pilih contoh perbandingan"
          className="inline-flex items-center gap-1 p-1 bg-surface-1 border border-hairline rounded-full"
        >
          {SCENES.map((item) => {
            const active = item.id === scene;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  userInteractedRef.current = true;
                  setScene(item.id);
                }}
                className={`px-3 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-ink text-white'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-pressed={wireframe}
            onClick={() => {
              userInteractedRef.current = true;
              setWireframe((v) => !v);
            }}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
              wireframe
                ? 'bg-primary text-white border-primary'
                : 'bg-surface-1 text-ink-muted hover:text-ink border-hairline'
            }`}
          >
            <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Node Kurva</span>
          </button>
          <button
            type="button"
            aria-pressed={zoomed}
            aria-label={zoomed ? 'Perkecil tampilan' : 'Perbesar detail tepi'}
            onClick={() => {
              userInteractedRef.current = true;
              setZoomed((v) => !v);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-xs font-bold border transition-colors cursor-pointer whitespace-nowrap ${
              zoomed
                ? 'bg-ink text-white border-ink'
                : 'bg-surface-1 text-ink-muted hover:text-ink border-hairline'
            }`}
          >
            {zoomed ? (
              <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{zoomed ? '2×' : '1×'}</span>
          </button>
        </div>
      </div>

      {/* Interactive Before / After Stage */}
      <div
        ref={stageRef}
        role="slider"
        tabIndex={0}
        aria-label="Geser perbandingan raster pecah dan hasil vektor tajam"
        aria-valuemin={4}
        aria-valuemax={96}
        aria-valuenow={Math.round(splitPct)}
        onKeyDown={(e) => {
          userInteractedRef.current = true;
          if (e.key === 'ArrowLeft') setSplitPct((p) => Math.max(4, p - 4));
          if (e.key === 'ArrowRight') setSplitPct((p) => Math.min(96, p + 4));
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes('Files')) {
            e.preventDefault();
            setIsDragOverFile(true);
          }
        }}
        onDragLeave={() => setIsDragOverFile(false)}
        onDrop={(e) => {
          if (e.dataTransfer?.files?.length) {
            e.preventDefault();
            setIsDragOverFile(false);
            const file = e.dataTransfer.files[0];
            if (file) onDropFile(file);
          }
        }}
        className={`relative rounded-[28px] overflow-hidden bg-surface-1 border aspect-[4/3] shadow-[var(--shadow-card)] select-none touch-none ${
          isDraggingSplit ? 'cursor-ew-resize' : 'cursor-ew-resize'
        } ${
          isDragOverFile
            ? 'border-2 border-dashed border-brand-orange ring-4 ring-brand-orange/20'
            : 'border-hairline'
        }`}
      >
        {/* Right / Bottom Layer: Crisp Vector SVG */}
        <div
          className="absolute inset-0 transition-transform duration-300 ease-out"
          style={{ transform: scaleTransform }}
        >
          <svg
            viewBox="0 0 480 360"
            className="w-full h-full block"
            aria-hidden="true"
          >
            {renderSceneSvgContent(scene, wireframe)}
          </svg>
        </div>

        {/* Left / Clipped Layer: Pixelated Raster Canvas */}
        <div
          className="absolute inset-0 overflow-hidden"
          style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
        >
          <div
            className="w-full h-full transition-transform duration-300 ease-out"
            style={{ transform: scaleTransform }}
          >
            <canvas
              ref={rasterCanvasRef}
              className="w-full h-full block"
              style={{ imageRendering: 'pixelated' }}
            />
          </div>
        </div>

        {/* Labels */}
        <span className="pointer-events-none absolute top-3.5 left-3.5 px-2.5 py-1 rounded-full bg-[#2d2c2b]/80 text-white text-[11px] font-bold tracking-tight backdrop-blur-xs">
          Piksel pecah
        </span>
        <span className="pointer-events-none absolute top-3.5 right-3.5 px-2.5 py-1 rounded-full bg-primary text-white text-[11px] font-bold tracking-tight shadow-xs">
          {wireframe ? 'Node kurva' : 'Vektor tajam'}
        </span>

        {/* Divider line + tactile drag handle */}
        <div
          className="pointer-events-none absolute inset-y-0 w-[2.5px] bg-white shadow-[0_0_12px_rgba(45,44,43,0.35)]"
          style={{ left: `${splitPct}%`, transform: 'translateX(-50%)' }}
        >
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-white text-ink border border-hairline shadow-[var(--shadow-float)] flex items-center justify-center">
            <ChevronLeft className="w-3.5 h-3.5 -mr-1" aria-hidden="true" />
            <ChevronRight className="w-3.5 h-3.5 -ml-1" aria-hidden="true" />
          </div>
        </div>

        {/* File Drag-Over Overlay */}
        {isDragOverFile && (
          <div className="absolute inset-0 bg-brand-orange/90 text-white flex flex-col items-center justify-center gap-2 p-6 text-center z-20">
            <Upload className="w-8 h-8" aria-hidden="true" />
            <p className="text-base font-bold">Lepaskan untuk langsung trace di Studio!</p>
          </div>
        )}
      </div>

      {/* Caption & quick interaction prompt */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-subtle px-1">
        <span className="inline-flex items-center gap-1.5">
          <MoveHorizontal className="w-3.5 h-3.5 text-brand-orange" aria-hidden="true" />
          <span>{activeScene.caption}</span>
        </span>
        <button
          type="button"
          onClick={onOpenStudio}
          className="font-bold text-primary-text hover:underline cursor-pointer whitespace-nowrap"
        >
          Coba dengan gambar Anda →
        </button>
      </div>
    </div>
  );
};
