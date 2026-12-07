import { PlanarGraphData } from './planarGraph';
import { CurveSegment, Point2D, RasterRestorationMode } from './types';

export interface PreprocessResult {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  scale: number;
}

export interface RasterDegradationReport {
  isLowRes: boolean;
  hasBlockNoise: boolean;
  shouldSuggestRestoration: boolean;
}

/**
 * Detects whether an uploaded raster is low-resolution (< 160px) or exhibits
 * jagged aliasing / JPEG compression block noise so the UI can recommend restoration.
 */
export function detectRasterDegradation(
  data: Uint8ClampedArray,
  width: number,
  height: number
): RasterDegradationReport {
  const maxDim = Math.max(width, height);
  const isLowRes = maxDim < 160;

  let noisySamples = 0;
  let totalSamples = 0;
  const step = Math.max(1, Math.floor(Math.min(width, height) / 80));

  for (let y = 1; y < height - 1; y += step) {
    for (let x = 1; x < width - 1; x += step) {
      const i = (y * width + x) * 4;
      if (data[i + 3] < 40) continue;
      totalSamples++;

      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      const ir = (y * width + (x + 1)) * 4;
      const il = (y * width + (x - 1)) * 4;
      const id = ((y + 1) * width + x) * 4;
      const iu = ((y - 1) * width + x) * 4;

      const lapR = Math.abs(
        r - 0.25 * (data[ir] + data[il] + data[id] + data[iu])
      );
      const lapG = Math.abs(
        g - 0.25 * (data[ir + 1] + data[il + 1] + data[id + 1] + data[iu + 1])
      );
      const lapB = Math.abs(
        b - 0.25 * (data[ir + 2] + data[il + 2] + data[id + 2] + data[iu + 2])
      );
      const lapMag = lapR + lapG + lapB;

      const avgDiff =
        (Math.abs(r - data[ir]) +
          Math.abs(g - data[ir + 1]) +
          Math.abs(b - data[ir + 2]) +
          Math.abs(r - data[il]) +
          Math.abs(g - data[il + 1]) +
          Math.abs(b - data[il + 2]) +
          Math.abs(r - data[id]) +
          Math.abs(g - data[id + 1]) +
          Math.abs(b - data[id + 2]) +
          Math.abs(r - data[iu]) +
          Math.abs(g - data[iu + 1]) +
          Math.abs(b - data[iu + 2])) /
        4;

      // Oscillating 1px ringing / speckle noise (high Laplacian relative to smooth gradients)
      if (avgDiff >= 10 && avgDiff <= 65 && lapMag >= 8) {
        noisySamples++;
      }
    }
  }

  const noiseRatio = totalSamples > 0 ? noisySamples / totalSamples : 0;
  const hasBlockNoise = noiseRatio > 0.14;

  return {
    isLowRes,
    hasBlockNoise,
    shouldSuggestRestoration: isLowRes || hasBlockNoise,
  };
}

/**
 * Restores pixelated, low-resolution, or compression-noisy rasters prior to
 * color segmentation and planar graph tracing:
 * - 'light': edge-preserving bilateral denoise + 2x bilinear AA reconstruction (if small) or mild AA pass
 * - 'strong': 2-pass tight-sigma bilateral denoise + 2x bilinear super-sampling + controlled AA contour filter
 */
export function preprocessRaster(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  mode: RasterRestorationMode
): PreprocessResult {
  if (mode === 'off') {
    return { data: src, width, height, scale: 1 };
  }

  // 1. Edge-preserving bilateral denoise in native space (tight sigmaColor prevents distinct hues/outlines from bleeding)
  let work = applyBilateralFilter(
    src,
    width,
    height,
    mode === 'strong' ? 2 : 1,
    mode === 'strong' ? 1.8 : 1.1,
    mode === 'strong' ? 32 : 24
  );

  if (mode === 'strong') {
    work = applyBilateralFilter(work, width, height, 2, 1.5, 22);
  }

  // 2. Super-sample 2x via smooth bilinear interpolation when dimensions allow
  // so 1px staircases and low-res icons become smooth sub-pixel anti-aliased ramps
  const maxDim = Math.max(width, height);
  const canUpscale2x = maxDim <= 280;

  if (canUpscale2x) {
    const w2 = width * 2;
    const h2 = height * 2;
    let up = upsampleBilinear2x(work, width, height);
    // Gentle single-pass AA contour smoothing breaks upscaled 2px staircases without dissolving 1-2px outlines
    up = applyGaussian3x3(up, w2, h2, mode === 'strong' ? 0.55 : 0.32);
    return { data: up, width: w2, height: h2, scale: 2 };
  }

  // For larger already-upscaled blocky images (>= 281px), apply a single mild contour pass
  work = applyGaussian3x3(work, width, height, mode === 'strong' ? 0.38 : 0.22);
  return { data: work, width, height, scale: 1 };
}

function applyBilateralFilter(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  radius: number,
  sigmaSpace: number,
  sigmaColor: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  const twoSigmaSpaceSq = 2 * sigmaSpace * sigmaSpace;
  const twoSigmaColorSq = 2 * sigmaColor * sigmaColor;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const centerIdx = (y * width + x) * 4;
      const cr = src[centerIdx];
      const cg = src[centerIdx + 1];
      const cb = src[centerIdx + 2];
      const ca = src[centerIdx + 3];

      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;
      let sumW = 0;

      const yMin = Math.max(0, y - radius);
      const yMax = Math.min(height - 1, y + radius);
      const xMin = Math.max(0, x - radius);
      const xMax = Math.min(width - 1, x + radius);

      for (let ny = yMin; ny <= yMax; ny++) {
        const dy = ny - y;
        for (let nx = xMin; nx <= xMax; nx++) {
          const dx = nx - x;
          const nIdx = (ny * width + nx) * 4;
          const nr = src[nIdx];
          const ng = src[nIdx + 1];
          const nb = src[nIdx + 2];
          const na = src[nIdx + 3];

          const spaceDistSq = dx * dx + dy * dy;
          const colorDistSq =
            (nr - cr) * (nr - cr) +
            (ng - cg) * (ng - cg) +
            (nb - cb) * (nb - cb) +
            (na - ca) * (na - ca);

          const w = Math.exp(
            -spaceDistSq / twoSigmaSpaceSq - colorDistSq / twoSigmaColorSq
          );
          sumR += nr * w;
          sumG += ng * w;
          sumB += nb * w;
          sumA += na * w;
          sumW += w;
        }
      }

      if (sumW > 0) {
        out[centerIdx] = Math.round(sumR / sumW);
        out[centerIdx + 1] = Math.round(sumG / sumW);
        out[centerIdx + 2] = Math.round(sumB / sumW);
        out[centerIdx + 3] = Math.round(sumA / sumW);
      } else {
        out[centerIdx] = cr;
        out[centerIdx + 1] = cg;
        out[centerIdx + 2] = cb;
        out[centerIdx + 3] = ca;
      }
    }
  }

  return out;
}

function upsampleBilinear2x(
  src: Uint8ClampedArray,
  width: number,
  height: number
): Uint8ClampedArray {
  const w2 = width * 2;
  const h2 = height * 2;
  const out = new Uint8ClampedArray(w2 * h2 * 4);

  for (let y2 = 0; y2 < h2; y2++) {
    const fy = (y2 + 0.5) * 0.5 - 0.5;
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(fy)));
    const y1 = Math.max(0, Math.min(height - 1, y0 + 1));
    const ty = Math.max(0, Math.min(1, fy - y0));

    for (let x2 = 0; x2 < w2; x2++) {
      const fx = (x2 + 0.5) * 0.5 - 0.5;
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(fx)));
      const x1 = Math.max(0, Math.min(width - 1, x0 + 1));
      const tx = Math.max(0, Math.min(1, fx - x0));

      const i00 = (y0 * width + x0) * 4;
      const i10 = (y0 * width + x1) * 4;
      const i01 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;

      const w00 = (1 - tx) * (1 - ty);
      const w10 = tx * (1 - ty);
      const w01 = (1 - tx) * ty;
      const w11 = tx * ty;

      const dstIdx = (y2 * w2 + x2) * 4;
      for (let c = 0; c < 4; c++) {
        out[dstIdx + c] = Math.round(
          src[i00 + c] * w00 +
            src[i10 + c] * w10 +
            src[i01 + c] * w01 +
            src[i11 + c] * w11
        );
      }
    }
  }

  return out;
}

function applyGaussian3x3(
  src: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  const kCorner = 1 * strength;
  const kEdge = 2 * strength;
  const kCenter = 4 + (1 - strength) * 12;

  for (let y = 0; y < height; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(height - 1, y + 1);
    for (let x = 0; x < width; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(width - 1, x + 1);

      const cIdx = (y * width + x) * 4;
      const weights = [
        (ym * width + xm) * 4, kCorner,
        (ym * width + x) * 4, kEdge,
        (ym * width + xp) * 4, kCorner,
        (y * width + xm) * 4, kEdge,
        cIdx, kCenter,
        (y * width + xp) * 4, kEdge,
        (yp * width + xm) * 4, kCorner,
        (yp * width + x) * 4, kEdge,
        (yp * width + xp) * 4, kCorner,
      ];

      let r = 0, g = 0, b = 0, a = 0, wSum = 0;
      for (let k = 0; k < weights.length; k += 2) {
        const pIdx = weights[k];
        const w = weights[k + 1];
        r += src[pIdx] * w;
        g += src[pIdx + 1] * w;
        b += src[pIdx + 2] * w;
        a += src[pIdx + 3] * w;
        wSum += w;
      }
      out[cIdx] = Math.round(r / wSum);
      out[cIdx + 1] = Math.round(g / wSum);
      out[cIdx + 2] = Math.round(b / wSum);
      out[cIdx + 3] = Math.round(a / wSum);
    }
  }
  return out;
}

/**
 * Scales all planar graph coordinates cleanly back to original raster space after supersampling.
 */
export function scalePlanarGraph(
  graph: PlanarGraphData,
  factor: number
): void {
  if (Math.abs(factor - 1) < 1e-6) return;

  const areaFactor = factor * factor;
  const scaledPoints = new Map<Point2D, Point2D>();
  const scalePt = (p: Point2D): Point2D => {
    const hit = scaledPoints.get(p);
    if (hit) return hit;
    const next: Point2D = {
      x: p.x * factor,
      y: p.y * factor,
      ...(p.isCorner !== undefined ? { isCorner: p.isCorner } : {}),
    };
    scaledPoints.set(p, next);
    return next;
  };

  for (const region of graph.regions.values()) {
    region.interiorPoint = scalePt(region.interiorPoint);
    region.pixelCount = Math.max(1, Math.round(region.pixelCount * areaFactor));
    region.alphaAreaPx *= areaFactor;
  }

  for (const edge of graph.edges) {
    edge.startVertex = scalePt(edge.startVertex);
    edge.endVertex = scalePt(edge.endVertex);
    edge.rawPoints = edge.rawPoints.map(scalePt);
    edge.simplifiedPoints = edge.simplifiedPoints.map(scalePt);
    edge.segments = edge.segments.map((seg): CurveSegment => {
      switch (seg.type) {
        case 'line':
          return { type: 'line', p0: scalePt(seg.p0), p1: scalePt(seg.p1) };
        case 'quadratic':
          return {
            type: 'quadratic',
            p0: scalePt(seg.p0),
            p1: scalePt(seg.p1),
            p2: scalePt(seg.p2),
          };
        case 'cubic':
          return {
            type: 'cubic',
            p0: scalePt(seg.p0),
            p1: scalePt(seg.p1),
            p2: scalePt(seg.p2),
            p3: scalePt(seg.p3),
          };
        case 'circular_arc':
          return {
            type: 'circular_arc',
            p0: scalePt(seg.p0),
            p1: scalePt(seg.p1),
            r: seg.r * factor,
            largeArc: seg.largeArc,
            sweep: seg.sweep,
            cx: seg.cx * factor,
            cy: seg.cy * factor,
          };
        case 'elliptical_arc':
          return {
            type: 'elliptical_arc',
            p0: scalePt(seg.p0),
            p1: scalePt(seg.p1),
            rx: seg.rx * factor,
            ry: seg.ry * factor,
            xAxisRotation: seg.xAxisRotation,
            largeArc: seg.largeArc,
            sweep: seg.sweep,
          };
      }
    });
  }

  for (const loops of graph.loopsByRegion.values()) {
    for (const loop of loops) {
      loop.areaSigned *= areaFactor;
      loop.bbox = {
        minX: loop.bbox.minX * factor,
        minY: loop.bbox.minY * factor,
        maxX: loop.bbox.maxX * factor,
        maxY: loop.bbox.maxY * factor,
      };
    }
  }
}
