export interface SampleRasterItem {
  id: string;
  name: string;
  subtitle: string;
  width: number;
  height: number;
  renderToCanvas: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
}

export const SAMPLE_IMAGES: SampleRasterItem[] = [
  {
    id: 'geometric-emblem',
    name: 'Emblem Geometri & Bintang',
    subtitle: 'Bentuk terparameterisasi, alfa parsial, & detail tipis',
    width: 320,
    height: 240,
    renderToCanvas: (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);

      // Soft warm slate backdrop to test background removal & gap filler
      ctx.fillStyle = '#E2E8F0';
      ctx.fillRect(0, 0, w, h);

      // Rounded rect badge
      ctx.fillStyle = '#0F172A';
      roundRect(ctx, 36, 28, 248, 184, 28);
      ctx.fill();

      // Inner blue circle
      ctx.fillStyle = '#2563EB';
      ctx.beginPath();
      ctx.arc(116, 120, 56, 0, Math.PI * 2);
      ctx.fill();

      // Inner hole ring (light cyan)
      ctx.fillStyle = '#F8FAFC';
      ctx.beginPath();
      ctx.arc(116, 120, 24, 0, Math.PI * 2);
      ctx.fill();

      // Gold 5-point star
      ctx.fillStyle = '#F59E0B';
      drawStar(ctx, 212, 88, 5, 36, 16);
      ctx.fill();

      // D-shape teal block
      ctx.fillStyle = '#0D9488';
      ctx.beginPath();
      ctx.moveTo(188, 138);
      ctx.lineTo(222, 138);
      ctx.arc(222, 162, 24, -Math.PI / 2, Math.PI / 2);
      ctx.lineTo(188, 186);
      ctx.closePath();
      ctx.fill();

      // Sub-pixel thin accent bar (< 1.5px stroke)
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(56, 194.5);
      ctx.lineTo(264, 194.5);
      ctx.stroke();
    },
  },
  {
    id: 'botanical-badge',
    name: 'Lencana Botani Berlapis',
    subtitle: 'Cutouts vs Stacked, noise kecil, & kurva organik',
    width: 320,
    height: 240,
    renderToCanvas: (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);

      // Transparent perimeter with circular emblem + holes + tiny noise specks
      ctx.fillStyle = '#1E293B';
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, 92, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#10B981';
      ctx.beginPath();
      ctx.ellipse(w / 2 - 22, h / 2 + 4, 34, 62, -0.35, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#34D399';
      ctx.beginPath();
      ctx.ellipse(w / 2 + 24, h / 2 + 8, 30, 54, 0.42, 0, Math.PI * 2);
      ctx.fill();

      // Inner cutout droplet
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.arc(w / 2, h / 2 - 24, 18, 0, Math.PI * 2);
      ctx.fill();

      // Triangle accent
      ctx.fillStyle = '#FBBF24';
      ctx.beginPath();
      ctx.moveTo(w / 2, 42);
      ctx.lineTo(w / 2 - 18, 72);
      ctx.lineTo(w / 2 + 18, 72);
      ctx.closePath();
      ctx.fill();

      // Intentional 1px noise specks to test min_area_px filtering
      ctx.fillStyle = '#EF4444';
      ctx.fillRect(24, 24, 1, 1);
      ctx.fillRect(290, 210, 1, 1);
    },
  },
  {
    id: 'cnc-mechanical',
    name: 'Pelat Mekanik CAD/CNC',
    subtitle: 'Sudut tajam, busur lingkaran, & mode stroke_edges',
    width: 320,
    height: 240,
    renderToCanvas: (ctx, w, h) => {
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);

      // Outer mechanical flange
      ctx.fillStyle = '#334155';
      roundRect(ctx, 44, 34, 232, 172, 18);
      ctx.fill();

      // Inner recessed pocket
      ctx.fillStyle = '#94A3B8';
      roundRect(ctx, 74, 62, 172, 116, 10);
      ctx.fill();

      // Central bore + 4 corner bolt holes
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(160, 120, 32, 0, Math.PI * 2);
      ctx.fill();

      const bolts: Array<[number, number]> = [
        [60, 50],
        [260, 50],
        [60, 190],
        [260, 190],
      ];
      for (const [bx, by] of bolts) {
        ctx.beginPath();
        ctx.arc(bx, by, 7, 0, Math.PI * 2);
        ctx.fill();
      }

      // Red alignment notch
      ctx.fillStyle = '#DC2626';
      ctx.fillRect(152, 34, 16, 18);
    },
  },
];

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  spikes: number,
  outerR: number,
  innerR: number
) {
  let rot = (Math.PI / 2) * 3;
  const step = Math.PI / spikes;
  ctx.beginPath();
  ctx.moveTo(cx, cy - outerR);
  for (let i = 0; i < spikes; i++) {
    ctx.lineTo(cx + Math.cos(rot) * outerR, cy + Math.sin(rot) * outerR);
    rot += step;
    ctx.lineTo(cx + Math.cos(rot) * innerR, cy + Math.sin(rot) * innerR);
    rot += step;
  }
  ctx.lineTo(cx, cy - outerR);
  ctx.closePath();
}

export function renderSampleToImageData(sample: SampleRasterItem): {
  imageData: ImageData;
  dataUrl: string;
} {
  const canvas = document.createElement('canvas');
  canvas.width = sample.width;
  canvas.height = sample.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context tidak tersedia');
  }
  sample.renderToCanvas(ctx, sample.width, sample.height);
  return {
    imageData: ctx.getImageData(0, 0, sample.width, sample.height),
    dataUrl: canvas.toDataURL('image/png'),
  };
}
