import test from 'node:test';
import assert from 'node:assert/strict';
import { optimizeSvg } from './exporters';
import { applyDetailLevelPreset } from './presets';
import { DEFAULT_CONFIG, VectorizerConfig } from './types';
import { vectorizeImageData } from './vectorizer';

function cloneConfig(): VectorizerConfig {
  return JSON.parse(JSON.stringify(DEFAULT_CONFIG)) as VectorizerConfig;
}

function makeCanvas(w: number, h: number): Uint8ClampedArray {
  return new Uint8ClampedArray(w * h * 4);
}

function paintRect(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  x0: number,
  y0: number,
  rw: number,
  rh: number,
  r: number,
  g: number,
  b: number,
  a = 255
): void {
  const minX = Math.max(0, Math.floor(x0));
  const maxX = Math.min(w, Math.ceil(x0 + rw));
  const minY = Math.max(0, Math.floor(y0));
  const maxY = Math.min(h, Math.ceil(y0 + rh));
  for (let y = minY; y < maxY; y++) {
    for (let x = minX; x < maxX; x++) {
      const i = (y * w + x) * 4;
      buf[i] = r;
      buf[i + 1] = g;
      buf[i + 2] = b;
      buf[i + 3] = a;
    }
  }
}

function paintCircleAA(
  buf: Uint8ClampedArray,
  w: number,
  h: number,
  cx: number,
  cy: number,
  radius: number,
  r: number,
  g: number,
  b: number,
  a = 255
): void {
  const minX = Math.max(0, Math.floor(cx - radius - 2));
  const maxX = Math.min(w - 1, Math.ceil(cx + radius + 2));
  const minY = Math.max(0, Math.floor(cy - radius - 2));
  const maxY = Math.min(h - 1, Math.ceil(cy + radius + 2));
  const alphaNorm = a / 255;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      let cov = 0;
      for (let sy = 0; sy < 2; sy++) {
        for (let sx = 0; sx < 2; sx++) {
          const dx = x + (sx + 0.5) / 2 - cx;
          const dy = y + (sy + 0.5) / 2 - cy;
          if (Math.hypot(dx, dy) <= radius) cov += 0.25;
        }
      }
      if (cov === 0) continue;
      const srcA = cov * alphaNorm;
      const i = (y * w + x) * 4;
      const dstA = buf[i + 3] / 255;
      const outA = srcA + dstA * (1 - srcA);
      if (outA <= 0) continue;
      buf[i] = Math.round((r * srcA + buf[i] * dstA * (1 - srcA)) / outA);
      buf[i + 1] = Math.round((g * srcA + buf[i + 1] * dstA * (1 - srcA)) / outA);
      buf[i + 2] = Math.round((b * srcA + buf[i + 2] * dstA * (1 - srcA)) / outA);
      buf[i + 3] = Math.round(outA * 255);
    }
  }
}

interface BenchmarkFixture {
  id: string;
  label: string;
  width: number;
  height: number;
  config: VectorizerConfig;
  build: (buf: Uint8ClampedArray, w: number, h: number) => void;
  minShapes: number;
  maxShapes: number;
  minColors: number;
  maxColors: number;
  requireCurves?: boolean;
  maxTimeMs: number;
}

const BENCHMARKS: BenchmarkFixture[] = [
  {
    id: 'logo_sederhana',
    label: 'Logo Sederhana',
    width: 160,
    height: 160,
    config: cloneConfig(),
    build: (buf, w, h) => {
      paintRect(buf, w, h, 0, 0, w, h, 255, 255, 255);
      paintCircleAA(buf, w, h, 80, 80, 56, 37, 99, 235);
      paintCircleAA(buf, w, h, 80, 80, 26, 255, 255, 255);
    },
    minShapes: 2,
    maxShapes: 6,
    minColors: 2,
    maxColors: 4,
    requireCurves: true,
    maxTimeMs: 2500,
  },
  {
    id: 'logo_kompleks',
    label: 'Logo Kompleks',
    width: 240,
    height: 200,
    config: cloneConfig(),
    build: (buf, w, h) => {
      paintRect(buf, w, h, 0, 0, w, h, 248, 250, 252);
      paintRect(buf, w, h, 28, 24, 184, 152, 15, 23, 42);
      paintCircleAA(buf, w, h, 92, 100, 48, 37, 99, 235);
      paintCircleAA(buf, w, h, 92, 100, 20, 248, 250, 252);
      paintCircleAA(buf, w, h, 164, 76, 28, 245, 158, 11);
      paintRect(buf, w, h, 140, 118, 52, 34, 16, 185, 129);
      paintRect(buf, w, h, 44, 158, 152, 4, 56, 189, 248);
    },
    minShapes: 5,
    maxShapes: 20,
    minColors: 5,
    maxColors: 12,
    requireCurves: true,
    maxTimeMs: 3500,
  },
  {
    id: 'kartun',
    label: 'Kartun Outline Tegas',
    width: 180,
    height: 180,
    config: cloneConfig(),
    build: (buf, w, h) => {
      paintRect(buf, w, h, 0, 0, w, h, 255, 255, 255);
      // Bold dark ink silhouette + sunny face + cheeks + eyes + smile bar
      paintCircleAA(buf, w, h, 90, 90, 66, 15, 23, 42);
      paintCircleAA(buf, w, h, 90, 90, 58, 250, 204, 21);
      paintCircleAA(buf, w, h, 68, 76, 9, 15, 23, 42);
      paintCircleAA(buf, w, h, 112, 76, 9, 15, 23, 42);
      paintCircleAA(buf, w, h, 56, 104, 11, 244, 63, 94);
      paintCircleAA(buf, w, h, 124, 104, 11, 244, 63, 94);
      paintRect(buf, w, h, 68, 116, 44, 8, 15, 23, 42);
    },
    minShapes: 6,
    maxShapes: 18,
    minColors: 4,
    maxColors: 8,
    requireCurves: true,
    maxTimeMs: 3000,
  },
  {
    id: 'ilustrasi',
    label: 'Ilustrasi Berlapis',
    width: 220,
    height: 160,
    config: cloneConfig(),
    build: (buf, w, h) => {
      // Sky, sun, distant hills, lake, foreground tree
      paintRect(buf, w, h, 0, 0, w, 92, 186, 230, 253);
      paintCircleAA(buf, w, h, 168, 42, 22, 251, 191, 36);
      paintCircleAA(buf, w, h, 70, 122, 72, 16, 185, 129);
      paintCircleAA(buf, w, h, 160, 130, 68, 5, 150, 105);
      paintRect(buf, w, h, 0, 104, w, 56, 37, 99, 235);
      paintRect(buf, w, h, 36, 78, 10, 38, 120, 53, 15);
      paintCircleAA(buf, w, h, 41, 66, 20, 22, 163, 74);
    },
    minShapes: 5,
    maxShapes: 24,
    minColors: 5,
    maxColors: 12,
    requireCurves: true,
    maxTimeMs: 3500,
  },
  {
    id: 'line_art',
    label: 'Line Art (Pure Outline)',
    width: 160,
    height: 160,
    config: (() => {
      const c = cloneConfig();
      c.processing.color_mode = 'pure_outline';
      c.output.outline_stroke_width = 2;
      return c;
    })(),
    build: (buf, w, h) => {
      paintRect(buf, w, h, 0, 0, w, h, 255, 255, 255);
      paintRect(buf, w, h, 24, 24, 112, 112, 15, 23, 42);
      paintRect(buf, w, h, 32, 32, 96, 96, 255, 255, 255);
      paintCircleAA(buf, w, h, 80, 80, 32, 15, 23, 42);
      paintCircleAA(buf, w, h, 80, 80, 24, 255, 255, 255);
    },
    minShapes: 3,
    maxShapes: 10,
    minColors: 2,
    maxColors: 4,
    maxTimeMs: 2500,
  },
  {
    id: 'banyak_warna',
    label: 'Banyak Warna (16 Swatch)',
    width: 160,
    height: 160,
    config: (() => {
      const c = cloneConfig();
      c.processing.max_colors = 16;
      return c;
    })(),
    build: (buf, w, h) => {
      const palette: Array<[number, number, number]> = [
        [239, 68, 68], [249, 115, 22], [245, 158, 11], [234, 179, 8],
        [132, 204, 22], [34, 197, 94], [16, 185, 129], [20, 184, 166],
        [6, 182, 212], [14, 165, 233], [59, 130, 246], [99, 102, 241],
        [139, 92, 246], [168, 85, 247], [217, 70, 239], [236, 72, 153],
      ];
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 4; col++) {
          const [r, g, b] = palette[row * 4 + col];
          paintRect(buf, w, h, col * 40, row * 40, 40, 40, r, g, b);
        }
      }
    },
    minShapes: 16,
    maxShapes: 24,
    minColors: 12,
    maxColors: 16,
    maxTimeMs: 3000,
  },
  {
    id: 'foto_gradasi',
    label: 'Foto-like Gradasi & Tekstur',
    width: 160,
    height: 120,
    config: (() => {
      const c = applyDetailLevelPreset(cloneConfig(), 'medium');
      c.processing.max_colors = 12;
      c.processing.palette_tolerance = 28;
      return c;
    })(),
    build: (buf, w, h) => {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const tx = x / w;
          const ty = y / h;
          const ripple = ((x * 7 + y * 13) % 7) - 3;
          const i = (y * w + x) * 4;
          buf[i] = Math.max(0, Math.min(255, Math.round(40 + 180 * tx + ripple)));
          buf[i + 1] = Math.max(0, Math.min(255, Math.round(80 + 130 * ty + ripple)));
          buf[i + 2] = Math.max(0, Math.min(255, Math.round(200 - 120 * tx + ripple)));
          buf[i + 3] = 255;
        }
      }
      paintCircleAA(buf, w, h, 80, 56, 28, 250, 204, 21);
    },
    minShapes: 2,
    maxShapes: 250,
    minColors: 3,
    maxColors: 12,
    maxTimeMs: 5000,
  },
  {
    id: 'transparan_alfa',
    label: 'Transparan & Alfa Parsial',
    width: 160,
    height: 160,
    config: cloneConfig(),
    build: (buf, w, h) => {
      // Leave perimeter fully transparent (alpha=0)
      paintCircleAA(buf, w, h, 64, 80, 40, 37, 99, 235, 255);
      paintCircleAA(buf, w, h, 102, 80, 36, 225, 29, 72, 160);
    },
    minShapes: 2,
    maxShapes: 8,
    minColors: 2,
    maxColors: 5,
    requireCurves: true,
    maxTimeMs: 2500,
  },
  {
    id: 'resolusi_rendah',
    label: 'Resolusi Rendah / Pecah',
    width: 120,
    height: 120,
    config: (() => {
      const c = cloneConfig();
      c.processing.restoration_mode = 'strong';
      c.processing.palette_tolerance = 36;
      c.processing.shapes.min_area_px = 2.0;
      c.curve_error_tolerance = 0.75;
      return c;
    })(),
    build: (buf, w, h) => {
      paintRect(buf, w, h, 0, 0, w, h, 255, 255, 255);
      // Chunky 4x4 blocky aliased emblem + speckle noise
      for (let by = 0; by < h; by += 4) {
        for (let bx = 0; bx < w; bx += 4) {
          if (Math.hypot(bx + 2 - 60, by + 2 - 60) <= 38) {
            paintRect(buf, w, h, bx, by, 4, 4, 225, 29, 72);
          }
        }
      }
      // Subtle isolated pixel noise
      paintRect(buf, w, h, 12, 14, 1, 1, 180, 180, 180);
      paintRect(buf, w, h, 104, 96, 1, 1, 200, 190, 190);
    },
    minShapes: 2,
    maxShapes: 8,
    minColors: 2,
    maxColors: 5,
    requireCurves: true,
    maxTimeMs: 3500,
  },
  {
    id: 'resolusi_tinggi',
    label: 'Resolusi Tinggi (1280×720)',
    width: 1280,
    height: 720,
    config: (() => {
      const c = applyDetailLevelPreset(cloneConfig(), 'medium');
      c.processing.palette_tolerance = 24;
      return c;
    })(),
    build: (buf, w, h) => {
      paintRect(buf, w, h, 0, 0, w, h, 248, 250, 252);
      paintRect(buf, w, h, 160, 100, 960, 520, 15, 23, 42);
      paintCircleAA(buf, w, h, 440, 360, 170, 37, 99, 235);
      paintCircleAA(buf, w, h, 840, 360, 160, 16, 185, 129);
      paintCircleAA(buf, w, h, 640, 360, 80, 245, 158, 11);
    },
    minShapes: 4,
    maxShapes: 18,
    minColors: 4,
    maxColors: 8,
    requireCurves: true,
    maxTimeMs: 8000,
  },
];

interface BenchmarkRow {
  category: string;
  dims: string;
  colors: number;
  shapes: number;
  curves: number;
  svgKb: number;
  optKb: number;
  savingsPct: number;
  timeMs: number;
}

test('10-category vectorization benchmark suite verifies pure vector output, quality bounds, and performance', () => {
  const rows: BenchmarkRow[] = [];

  for (const fx of BENCHMARKS) {
    const buf = makeCanvas(fx.width, fx.height);
    fx.build(buf, fx.width, fx.height);

    const t0 = performance.now();
    const res = vectorizeImageData(buf, fx.width, fx.height, fx.config);
    const elapsedMs = Math.round((performance.now() - t0) * 10) / 10;

    // Strict pure-vector check (never embed raster <image>)
    assert.ok(res.svg.startsWith('<svg'), `[${fx.id}] Output must start with <svg`);
    assert.ok(
      res.svg.includes(`viewBox="0 0 ${fx.width} ${fx.height}"`),
      `[${fx.id}] Output must preserve viewBox`
    );
    assert.ok(!res.svg.includes('<image'), `[${fx.id}] SVG must not embed raster <image>`);

    assert.ok(
      res.stats.outputShapes >= fx.minShapes && res.stats.outputShapes <= fx.maxShapes,
      `[${fx.id}] Expected ${fx.minShapes}..${fx.maxShapes} shapes, got ${res.stats.outputShapes}`
    );
    assert.ok(
      res.stats.detectedColors >= fx.minColors && res.stats.detectedColors <= fx.maxColors,
      `[${fx.id}] Expected ${fx.minColors}..${fx.maxColors} colors, got ${res.stats.detectedColors}`
    );
    assert.ok(
      elapsedMs <= fx.maxTimeMs,
      `[${fx.id}] Expected runtime <= ${fx.maxTimeMs}ms, got ${elapsedMs}ms`
    );

    const cc = res.stats.curveCounts;
    const smoothCurves = cc.cubic + cc.quadratic + cc.circular_arc + cc.elliptical_arc;
    if (fx.requireCurves) {
      assert.ok(
        smoothCurves > 0 || res.stats.parameterizedCount > 0,
        `[${fx.id}] Expected smooth curves or parameterized primitives, got ${JSON.stringify(cc)}`
      );
    }

    const opt = optimizeSvg(res.svg, {
      stripEditorMetadata: true,
      precision: 2,
      minifyWhitespace: true,
    });
    assert.ok(opt.optimizedBytes > 0 && opt.optimizedBytes <= opt.originalBytes);

    rows.push({
      category: fx.id,
      dims: `${fx.width}x${fx.height}`,
      colors: res.stats.detectedColors,
      shapes: res.stats.outputShapes,
      curves: smoothCurves,
      svgKb: Number((opt.originalBytes / 1024).toFixed(2)),
      optKb: Number((opt.optimizedBytes / 1024).toFixed(2)),
      savingsPct: opt.savingsPercent,
      timeMs: elapsedMs,
    });
  }

  console.log('\n=== Vektoris Studio 10-Category Benchmark ===');
  for (const r of rows) {
    console.log(
      `${r.category.padEnd(18)} | ${r.dims.padEnd(9)} | c=${String(r.colors).padStart(2)} | s=${String(r.shapes).padStart(3)} | curves=${String(r.curves).padStart(3)} | svg=${r.svgKb.toFixed(2)}KB -> ${r.optKb.toFixed(2)}KB (-${r.savingsPct}%) | ${r.timeMs}ms`
    );
  }
});
