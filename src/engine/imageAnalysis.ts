/**
 * Stage 2A — Deterministic Adaptive Image Analysis Engine
 *
 * Strictly read-only raster analyzer designed to characterize an image prior to
 * adaptive preprocessing (Stage 2B). Never mutates the input pixel buffer, uses
 * zero external APIs, supports both RGB (3-channel) and RGBA (4-channel)
 * inputs, and bounds working memory deterministically.
 */

export type ImageAnalysisProfile =
  | 'CLEAN_LOGO'
  | 'JPEG_LOGO'
  | 'SMALL_TEXT'
  | 'LARGE_TYPOGRAPHY'
  | 'SOLID_ILLUSTRATION'
  | 'DETAILED_ILLUSTRATION'
  | 'THIN_LINE_ART'
  | 'TRANSPARENT_ARTWORK'
  | 'UNKNOWN';

export interface ImageAnalysisOptions {
  /** Explicit input channel count (3 = RGB, 4 = RGBA). Auto-detected if omitted. */
  channels?: 3 | 4;
  /** Maximum deterministic sample count for global color/edge/noise passes. */
  maxSamples?: number;
  /** Maximum longest side of the compact mask used for connected-component analysis. */
  maxStructureDim?: number;
}

export interface ImageDimensionsInfo {
  width: number;
  height: number;
  pixelCount: number;
  aspectRatio: number;
  channels: 0 | 3 | 4;
  maxDimension: number;
  isLowResolution: boolean;
  sampleStep: number;
  sampledPixelCount: number;
}

export interface ColorStatistics {
  /** Count of significant 4-bit quantized color clusters (suppresses rare noise hits). */
  estimatedColorCount: number;
  /** Raw count of non-empty 4-bit RGB histogram bins (max 4096). */
  quantizedColorBins: number;
  /** Fraction of opaque pixels represented by the top 4 color bins (0..1). */
  dominantColorCoverage: number;
  /** Fraction of opaque pixels within distance 28 of the dominant border color (border uniformity, 0..1). */
  borderUniformity: number;
  /** Normalized foreground-vs-background contrast (0..1). */
  foregroundBackgroundContrast: number;
  /** Dominant border color in RGB, or null when border is mostly transparent / empty. */
  borderColor: [number, number, number] | null;
  meanSaturation: number;
  highSaturationRatio: number;
  darkInkRatio: number;
  isGrayscaleLike: boolean;
  isMonochromeLike: boolean;
}

export interface EdgeStatistics {
  /** Fraction of sampled pixels on any noticeable edge (0..1). */
  edgeDensity: number;
  /** Fraction of sampled pixels on strong step edges (0..1). */
  strongEdgeDensity: number;
  /** Share of edge pixels that are crisp single-pixel transitions (0..1). */
  sharpEdgeRatio: number;
  /** Share of edge pixels that are soft/intermediate transitions (0..1). */
  gradientEdgeRatio: number;
  /** Share of strong edge pixels showing classic hard-aliased staircases (0..1). */
  staircaseRatio: number;
  /** Estimated likelihood that edges exhibit smooth anti-aliasing ramps (0..1). */
  antiAliasingLikelihood: number;
  /** Mean normalized gradient magnitude across sampled pixels (0..1). */
  meanGradientMagnitude: number;
}

export interface NoiseStatistics {
  /** Overall estimated noise level (0..1), combining luma and chroma residuals. */
  estimatedNoiseLevel: number;
  /** Luma high-frequency residual in non-edge regions (0..1). */
  lumaNoise: number;
  /** Chroma (Cb/Cr) high-frequency residual in non-edge regions (0..1). */
  chromaNoise: number;
  /** Fraction of opaque sampled pixels sitting in flat, quiet neighborhoods (0..1). */
  flatRegionRatio: number;
  /** Fraction of non-edge pixels that are local extrema (random oscillation indicator, 0..1). */
  highFrequencyRatio: number;
  isNoisy: boolean;
}

export interface CompressionStatistics {
  /** Combined likelihood of lossy JPEG / ringing artifacts (0..1). */
  jpegArtifactLikelihood: number;
  /** Discontinuity excess along 8x8 DCT block boundaries vs interiors (0..1). */
  blockiness8x8: number;
  /** Excess oscillating luma/RGB pixels in the 2..6 px band around strong edges (0..1). */
  edgeRingingRatio: number;
  /** Chroma (Cb/Cr) ringing oscillations in the 2..6 px band around strong edges (0..1). */
  chromaRingingRatio: number;
  /** Share of near-edge near-white pixels displaying faint tinted halos (0..1). */
  nearWhiteHaloRatio: number;
}

export interface AlphaStatistics {
  hasAlphaChannel: boolean;
  hasTransparency: boolean;
  hasSemiTransparency: boolean;
  transparencyRatio: number;
  semiTransparentRatio: number;
  opaqueRatio: number;
  transparentPixelEstimate: number;
  opaquePixelEstimate: number;
}

export interface StructureStatistics {
  /** Density of continuous 1..3 px wide stroke pixels relative to sampled pixels (0..1). */
  thinLineDensity: number;
  /** Fraction of sampled foreground pixels belonging to thin strokes (0..1). */
  strokeToFillRatio: number;
  /** Normalized density/share of small isolated components (0..1). */
  smallComponentDensity: number;
  estimatedComponentCount: number;
  mediumComponentRatio: number;
  largeComponentRatio: number;
  /** Median height of non-speck components mapped back to original pixel units. */
  medianComponentHeightPx: number;
  /** Consistency of component heights (1 = very uniform, typical of text lines). */
  componentHeightConsistency: number;
  /** Fraction of active foreground rows with >= 4 foreground/background crossings (0..1). */
  horizontalRunDensity: number;
  /** Combined foreground fraction of the image (0..1). */
  foregroundRatio: number;
  /** Continuous multi-indicator likelihood scores (0..1). */
  typographyLikelihood: number;
  smallTextLikelihood: number;
  largeTypographyLikelihood: number;
  logoLikelihood: number;
  illustrationLikelihood: number;
  detailedIllustrationLikelihood: number;
  thinLineArtLikelihood: number;
}

export interface ProfileCandidate {
  profile: ImageAnalysisProfile;
  confidence: number;
  reasons: string[];
}

export interface ImageAnalysisResult {
  isValid: boolean;
  dimensions: ImageDimensionsInfo;
  colorStatistics: ColorStatistics;
  edgeStatistics: EdgeStatistics;
  noiseStatistics: NoiseStatistics;
  compressionStatistics: CompressionStatistics;
  alphaStatistics: AlphaStatistics;
  structureStatistics: StructureStatistics;
  classification: ImageAnalysisProfile;
  confidence: number;
  alternativeProfiles: ProfileCandidate[];
  reasons: string[];
}

type PixelData = Uint8ClampedArray | Uint8Array;

const DEFAULT_MAX_SAMPLES = 40_000;
const DEFAULT_MAX_STRUCTURE_DIM = 160;
const LOW_RES_THRESHOLD_PX = 160;
const ALPHA_TRANSPARENT_CUTOFF = 16;
const ALPHA_OPAQUE_CUTOFF = 240;
const ALPHA_VISIBLE_CUTOFF = 40;
const BG_MATCH_RGB_DIST = 28;
const BG_MATCH_RGB_DIST_SQ = BG_MATCH_RGB_DIST * BG_MATCH_RGB_DIST;

const ALL_PROFILES: ImageAnalysisProfile[] = [
  'CLEAN_LOGO',
  'JPEG_LOGO',
  'SMALL_TEXT',
  'LARGE_TYPOGRAPHY',
  'SOLID_ILLUSTRATION',
  'DETAILED_ILLUSTRATION',
  'THIN_LINE_ART',
  'TRANSPARENT_ARTWORK',
  'UNKNOWN',
];

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function round3(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1000) / 1000;
}

function lerpBand(value: number, low: number, high: number): number {
  if (high === low) return value >= high ? 1 : 0;
  return clamp01((value - low) / (high - low));
}

function invLerpBand(value: number, low: number, high: number): number {
  return 1 - lerpBand(value, low, high);
}

function rgbToY(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function rgbToCb(r: number, g: number, b: number): number {
  return -0.168736 * r - 0.331264 * g + 0.5 * b + 128;
}

function rgbToCr(r: number, g: number, b: number): number {
  return 0.5 * r - 0.418688 * g - 0.081312 * b + 128;
}

function rgbDistSq(
  r1: number,
  g1: number,
  b1: number,
  r2: number,
  g2: number,
  b2: number
): number {
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return dr * dr + dg * dg + db * db;
}

function detectChannels(
  data: PixelData,
  pixelCount: number,
  explicit?: 3 | 4
): 0 | 3 | 4 {
  if (explicit === 3 || explicit === 4) {
    return data.length === pixelCount * explicit ? explicit : 0;
  }
  if (data.length === pixelCount * 4) return 4;
  if (data.length === pixelCount * 3) return 3;
  return 0;
}

function makeInvalidResult(
  width: number,
  height: number,
  reason: string
): ImageAnalysisResult {
  const safeW = Number.isFinite(width) && width > 0 ? Math.floor(width) : 0;
  const safeH = Number.isFinite(height) && height > 0 ? Math.floor(height) : 0;
  const pixelCount = safeW * safeH;
  return {
    isValid: false,
    dimensions: {
      width: safeW,
      height: safeH,
      pixelCount,
      aspectRatio: safeH > 0 ? round3(safeW / safeH) : 0,
      channels: 0,
      maxDimension: Math.max(safeW, safeH),
      isLowResolution: Math.max(safeW, safeH) < LOW_RES_THRESHOLD_PX,
      sampleStep: 1,
      sampledPixelCount: 0,
    },
    colorStatistics: {
      estimatedColorCount: 0,
      quantizedColorBins: 0,
      dominantColorCoverage: 0,
      borderUniformity: 0,
      foregroundBackgroundContrast: 0,
      borderColor: null,
      meanSaturation: 0,
      highSaturationRatio: 0,
      darkInkRatio: 0,
      isGrayscaleLike: false,
      isMonochromeLike: false,
    },
    edgeStatistics: {
      edgeDensity: 0,
      strongEdgeDensity: 0,
      sharpEdgeRatio: 0,
      gradientEdgeRatio: 0,
      staircaseRatio: 0,
      antiAliasingLikelihood: 0,
      meanGradientMagnitude: 0,
    },
    noiseStatistics: {
      estimatedNoiseLevel: 0,
      lumaNoise: 0,
      chromaNoise: 0,
      flatRegionRatio: 0,
      highFrequencyRatio: 0,
      isNoisy: false,
    },
    compressionStatistics: {
      jpegArtifactLikelihood: 0,
      blockiness8x8: 0,
      edgeRingingRatio: 0,
      chromaRingingRatio: 0,
      nearWhiteHaloRatio: 0,
    },
    alphaStatistics: {
      hasAlphaChannel: false,
      hasTransparency: false,
      hasSemiTransparency: false,
      transparencyRatio: 0,
      semiTransparentRatio: 0,
      opaqueRatio: 0,
      transparentPixelEstimate: 0,
      opaquePixelEstimate: 0,
    },
    structureStatistics: {
      thinLineDensity: 0,
      strokeToFillRatio: 0,
      smallComponentDensity: 0,
      estimatedComponentCount: 0,
      mediumComponentRatio: 0,
      largeComponentRatio: 0,
      medianComponentHeightPx: 0,
      componentHeightConsistency: 0,
      horizontalRunDensity: 0,
      foregroundRatio: 0,
      typographyLikelihood: 0,
      smallTextLikelihood: 0,
      largeTypographyLikelihood: 0,
      logoLikelihood: 0,
      illustrationLikelihood: 0,
      detailedIllustrationLikelihood: 0,
      thinLineArtLikelihood: 0,
    },
    classification: 'UNKNOWN',
    confidence: 0,
    alternativeProfiles: [],
    reasons: [reason],
  };
}

/**
 * Computes a deterministic RGB border-background estimate from the perimeter
 * pixels without allocating any image-sized buffer.
 */
function estimateBorderBackground(
  data: PixelData,
  width: number,
  height: number,
  channels: 3 | 4
): {
  borderColor: [number, number, number] | null;
  borderUniformity: number;
  borderTransparentRatio: number;
} {
  const perimeter = Math.max(1, 2 * (width + height) - 4);
  const step = Math.max(1, Math.floor(perimeter / 1024));
  const bins = new Uint32Array(4096);
  let transparentCount = 0;
  let opaqueCount = 0;

  const visit = (x: number, y: number) => {
    const idx = (y * width + x) * channels;
    const a = channels === 4 ? data[idx + 3] : 255;
    if (a < ALPHA_VISIBLE_CUTOFF) {
      transparentCount++;
      return;
    }
    opaqueCount++;
    const bin = ((data[idx] >> 4) << 8) | ((data[idx + 1] >> 4) << 4) | (data[idx + 2] >> 4);
    bins[bin]++;
  };

  for (let x = 0; x < width; x += step) {
    visit(x, 0);
    if (height > 1) visit(x, height - 1);
  }
  for (let y = step; y < height - 1; y += step) {
    visit(0, y);
    if (width > 1) visit(width - 1, y);
  }

  const total = Math.max(1, transparentCount + opaqueCount);
  const borderTransparentRatio = transparentCount / total;
  if (opaqueCount === 0 || borderTransparentRatio > 0.75) {
    return {
      borderColor: null,
      borderUniformity: clamp01(borderTransparentRatio),
      borderTransparentRatio,
    };
  }

  let bestBin = 0;
  let bestCount = 0;
  for (let i = 0; i < 4096; i++) {
    if (bins[i] > bestCount) {
      bestCount = bins[i];
      bestBin = i;
    }
  }

  // Average exact RGB values belonging to the winning border bin.
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let hitCount = 0;
  const accum = (x: number, y: number) => {
    const idx = (y * width + x) * channels;
    const a = channels === 4 ? data[idx + 3] : 255;
    if (a < ALPHA_VISIBLE_CUTOFF) return;
    const bin = ((data[idx] >> 4) << 8) | ((data[idx + 1] >> 4) << 4) | (data[idx + 2] >> 4);
    if (bin === bestBin) {
      sumR += data[idx];
      sumG += data[idx + 1];
      sumB += data[idx + 2];
      hitCount++;
    }
  };
  for (let x = 0; x < width; x += step) {
    accum(x, 0);
    if (height > 1) accum(x, height - 1);
  }
  for (let y = step; y < height - 1; y += step) {
    accum(0, y);
    if (width > 1) accum(width - 1, y);
  }

  const borderColor: [number, number, number] =
    hitCount > 0
      ? [
          Math.round(sumR / hitCount),
          Math.round(sumG / hitCount),
          Math.round(sumB / hitCount),
        ]
      : [
          ((bestBin >> 8) & 15) * 17,
          ((bestBin >> 4) & 15) * 17,
          (bestBin & 15) * 17,
        ];

  let matchCount = 0;
  const checkMatch = (x: number, y: number) => {
    const idx = (y * width + x) * channels;
    const a = channels === 4 ? data[idx + 3] : 255;
    if (a < ALPHA_VISIBLE_CUTOFF) return;
    if (
      rgbDistSq(
        data[idx],
        data[idx + 1],
        data[idx + 2],
        borderColor[0],
        borderColor[1],
        borderColor[2]
      ) <= BG_MATCH_RGB_DIST_SQ
    ) {
      matchCount++;
    }
  };
  for (let x = 0; x < width; x += step) {
    checkMatch(x, 0);
    if (height > 1) checkMatch(x, height - 1);
  }
  for (let y = step; y < height - 1; y += step) {
    checkMatch(0, y);
    if (width > 1) checkMatch(width - 1, y);
  }

  return {
    borderColor,
    borderUniformity: clamp01(matchCount / opaqueCount),
    borderTransparentRatio,
  };
}

/**
 * Measures 8x8 DCT grid boundary discontinuities relative to interior pixel
 * steps on low-amplitude regions (so legitimate large straight edges aligned on
 * multiples of 8 do not trigger false positives).
 */
function measureBlockiness8x8(
  data: PixelData,
  width: number,
  height: number,
  channels: 3 | 4
): number {
  if (width < 16 || height < 16) return 0;
  const stepY = Math.max(1, Math.floor(height / 160)) | 1;
  const stepX = Math.max(1, Math.floor(width / 160)) | 1;

  let bSum = 0;
  let bCnt = 0;
  let iSum = 0;
  let iCnt = 0;

  const isVisible = (idx: number) => (channels === 4 ? data[idx + 3] >= 200 : true);

  // Horizontal transitions across vertical 8-px block edges.
  for (let y = 0; y < height; y += stepY) {
    const rowBase = y * width;
    for (let x = 1; x < width; x++) {
      const il = (rowBase + x - 1) * channels;
      const ir = (rowBase + x) * channels;
      if (!isVisible(il) || !isVisible(ir)) continue;
      const yL = rgbToY(data[il], data[il + 1], data[il + 2]);
      const yR = rgbToY(data[ir], data[ir + 1], data[ir + 2]);
      const diff = Math.abs(yR - yL);
      if (diff > 36) continue;
      if (x % 8 === 0) {
        bSum += diff;
        bCnt++;
      } else {
        iSum += diff;
        iCnt++;
      }
    }
  }

  // Vertical transitions across horizontal 8-px block edges.
  for (let x = 0; x < width; x += stepX) {
    for (let y = 1; y < height; y++) {
      const iu = ((y - 1) * width + x) * channels;
      const id = (y * width + x) * channels;
      if (!isVisible(iu) || !isVisible(id)) continue;
      const yU = rgbToY(data[iu], data[iu + 1], data[iu + 2]);
      const yD = rgbToY(data[id], data[id + 1], data[id + 2]);
      const diff = Math.abs(yD - yU);
      if (diff > 36) continue;
      if (y % 8 === 0) {
        bSum += diff;
        bCnt++;
      } else {
        iSum += diff;
        iCnt++;
      }
    }
  }

  if (bCnt < 24 || iCnt < 96) return 0;
  const bMean = bSum / bCnt;
  const iMean = iSum / iCnt;
  if (bMean < 0.45) return 0;
  const excess = bMean - iMean;
  if (excess <= 0.12) return 0;
  const ratioScore = lerpBand(bMean / Math.max(0.4, iMean), 1.08, 2.2);
  const magScore = lerpBand(excess, 0.2, 4.5);
  return clamp01(0.55 * ratioScore + 0.45 * magScore);
}

/**
 * Connected-component & typography layout analyzer on a bounded compact grid.
 * Total extra allocation is capped at ~160*160*5 bytes (~128 KB).
 */
function analyzeConnectedComponents(
  data: PixelData,
  width: number,
  height: number,
  channels: 3 | 4,
  borderColor: [number, number, number] | null,
  transparencyRatio: number,
  maxStructureDim: number,
  isHighNoise: boolean
): {
  estimatedComponentCount: number;
  smallComponentDensity: number;
  mediumComponentRatio: number;
  largeComponentRatio: number;
  medianComponentHeightPx: number;
  componentHeightConsistency: number;
  horizontalRunDensity: number;
  foregroundRatio: number;
} {
  const maxDim = Math.max(width, height);
  const scale = maxDim > maxStructureDim ? maxStructureDim / maxDim : 1;
  const gw = Math.max(1, Math.min(width, Math.round(width * scale)));
  const gh = Math.max(1, Math.min(height, Math.round(height * scale)));
  const gridArea = gw * gh;
  const mask = new Uint8Array(gridArea);
  const useAlphaMask = transparencyRatio >= 0.06 || borderColor === null;

  let fgPixels = 0;
  const sx = width / gw;
  const sy = height / gh;

  for (let gy = 0; gy < gh; gy++) {
    const oy = Math.min(height - 1, Math.floor((gy + 0.5) * sy));
    const rowBase = oy * width;
    for (let gx = 0; gx < gw; gx++) {
      const ox = Math.min(width - 1, Math.floor((gx + 0.5) * sx));
      const idx = (rowBase + ox) * channels;
      const a = channels === 4 ? data[idx + 3] : 255;
      let isFg = false;
      if (useAlphaMask) {
        isFg = a >= ALPHA_VISIBLE_CUTOFF;
      } else if (a >= ALPHA_VISIBLE_CUTOFF && borderColor !== null) {
        isFg =
          rgbDistSq(
            data[idx],
            data[idx + 1],
            data[idx + 2],
            borderColor[0],
            borderColor[1],
            borderColor[2]
          ) > BG_MATCH_RGB_DIST_SQ;
      }
      if (isFg) {
        mask[gy * gw + gx] = 1;
        fgPixels++;
      }
    }
  }

  // Horizontal foreground/background run transitions across active rows.
  let activeRows = 0;
  let busyRows = 0;
  for (let gy = 0; gy < gh; gy++) {
    const base = gy * gw;
    let crossings = 0;
    let rowFg = mask[base];
    for (let gx = 1; gx < gw; gx++) {
      const v = mask[base + gx];
      rowFg += v;
      if (v !== mask[base + gx - 1]) crossings++;
    }
    if (rowFg > 0) {
      activeRows++;
      if (crossings >= 6) busyRows++;
    }
  }
  const horizontalRunDensity = activeRows > 0 ? clamp01(busyRows / activeRows) : 0;
  const foregroundRatio = gridArea > 0 ? fgPixels / gridArea : 0;

  if (fgPixels === 0 || gridArea < 4) {
    return {
      estimatedComponentCount: 0,
      smallComponentDensity: 0,
      mediumComponentRatio: 0,
      largeComponentRatio: 0,
      medianComponentHeightPx: 0,
      componentHeightConsistency: 0,
      horizontalRunDensity,
      foregroundRatio,
    };
  }

  // Iterative 8-connected BFS (no recursion).
  const visited = new Uint8Array(gridArea);
  const queue = new Int32Array(gridArea);
  const minCompArea = isHighNoise ? Math.max(4, Math.round(gridArea * 0.0005)) : 2;
  const smallAreaCap = Math.max(6, Math.round(gridArea * 0.025));
  const largeAreaMin = Math.max(smallAreaCap + 1, Math.round(gridArea * 0.08));

  const heightsPx: number[] = [];
  let componentCount = 0;
  let smallCount = 0;
  let mediumArea = 0;
  let largeArea = 0;
  let countedFgArea = 0;

  for (let p = 0; p < gridArea; p++) {
    if (mask[p] === 0 || visited[p] !== 0) continue;
    visited[p] = 1;
    let head = 0;
    let tail = 0;
    queue[tail++] = p;

    let minX = p % gw;
    let maxX = minX;
    let minY = (p / gw) | 0;
    let maxY = minY;

    while (head < tail) {
      const cur = queue[head++];
      const cy = (cur / gw) | 0;
      const cx = cur - cy * gw;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;

      for (let dy = -1; dy <= 1; dy++) {
        const ny = cy + dy;
        if (ny < 0 || ny >= gh) continue;
        const nRow = ny * gw;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cx + dx;
          if (nx < 0 || nx >= gw) continue;
          const np = nRow + nx;
          if (mask[np] === 1 && visited[np] === 0) {
            visited[np] = 1;
            queue[tail++] = np;
          }
        }
      }
    }

    const area = tail;
    if (area < minCompArea) continue;
    componentCount++;
    countedFgArea += area;

    const compHeightPx = (maxY - minY + 1) * sy;
    heightsPx.push(compHeightPx);

    if (area <= smallAreaCap || compHeightPx <= 38) {
      smallCount++;
    }
    if (area >= largeAreaMin) {
      largeArea += area;
    } else if (area > smallAreaCap) {
      mediumArea += area;
    }
  }

  let medianComponentHeightPx = 0;
  let componentHeightConsistency = 0;
  if (heightsPx.length > 0) {
    heightsPx.sort((a, b) => a - b);
    const mid = heightsPx.length >> 1;
    medianComponentHeightPx =
      heightsPx.length % 2 === 1
        ? heightsPx[mid]
        : 0.5 * (heightsPx[mid - 1] + heightsPx[mid]);

    if (heightsPx.length >= 2) {
      let sum = 0;
      for (let i = 0; i < heightsPx.length; i++) sum += heightsPx[i];
      const mean = sum / heightsPx.length;
      let varSum = 0;
      for (let i = 0; i < heightsPx.length; i++) {
        const d = heightsPx[i] - mean;
        varSum += d * d;
      }
      const std = Math.sqrt(varSum / heightsPx.length);
      componentHeightConsistency = mean > 0 ? clamp01(1 - std / mean) : 0;
    }
  }

  const fgDenom = Math.max(1, countedFgArea);
  const smallShare = componentCount > 0 ? smallCount / componentCount : 0;
  const smallCountFactor = lerpBand(smallCount, 0.5, 4);
  const smallComponentDensity = clamp01(smallShare * (0.4 + 0.6 * smallCountFactor));

  return {
    estimatedComponentCount: componentCount,
    smallComponentDensity,
    mediumComponentRatio: clamp01(mediumArea / fgDenom),
    largeComponentRatio: clamp01(largeArea / fgDenom),
    medianComponentHeightPx,
    componentHeightConsistency,
    horizontalRunDensity,
    foregroundRatio,
  };
}

/**
 * Checks whether a pixel belongs to a continuous 1..3 px wide stroke along any
 * of the 4 primary axes (horizontal, vertical, or either 45° diagonal).
 * Requires at least one similar perpendicular neighbor so isolated noise dots
 * are not miscounted as thin lines.
 */
function isThinStrokePixel(
  data: PixelData,
  width: number,
  height: number,
  channels: 3 | 4,
  x: number,
  y: number
): boolean {
  const cIdx = (y * width + x) * channels;
  const cr = data[cIdx];
  const cg = data[cIdx + 1];
  const cb = data[cIdx + 2];
  const ca = channels === 4 ? data[cIdx + 3] : 255;
  if (ca < ALPHA_VISIBLE_CUTOFF) return false;

  const dist = (px: number, py: number): number => {
    const i = (py * width + px) * channels;
    const a = channels === 4 ? data[i + 3] : 255;
    if (ca >= ALPHA_VISIBLE_CUTOFF && a < ALPHA_VISIBLE_CUTOFF) return 255;
    return Math.abs(cr - data[i]) + Math.abs(cg - data[i + 1]) + Math.abs(cb - data[i + 2]);
  };

  const pairDist = (x1: number, y1: number, x2: number, y2: number): number => {
    const i1 = (y1 * width + x1) * channels;
    const i2 = (y2 * width + x2) * channels;
    const a1 = channels === 4 ? data[i1 + 3] : 255;
    const a2 = channels === 4 ? data[i2 + 3] : 255;
    if (a1 < ALPHA_VISIBLE_CUTOFF && a2 < ALPHA_VISIBLE_CUTOFF) return 0;
    if (Math.abs(a1 - a2) > 120) return 255;
    return (
      Math.abs(data[i1] - data[i2]) +
      Math.abs(data[i1 + 1] - data[i2 + 1]) +
      Math.abs(data[i1 + 2] - data[i2 + 2])
    );
  };

  const axes: ReadonlyArray<readonly [number, number, number, number]> = [
    [1, 0, 0, 1],
    [0, 1, 1, 0],
    [1, 1, 1, -1],
    [1, -1, 1, 1],
  ];

  for (let a = 0; a < axes.length; a++) {
    const [ux, uy, vx, vy] = axes[a];
    let hit = false;

    // 1 px ridge
    if (
      x - ux >= 0 &&
      x + ux < width &&
      y - uy >= 0 &&
      y + uy < height &&
      dist(x - ux, y - uy) >= 75 &&
      dist(x + ux, y + uy) >= 75 &&
      pairDist(x - ux, y - uy, x + ux, y + uy) <= 60
    ) {
      hit = true;
    }

    // 2..3 px ridge
    if (!hit && x - 2 * ux >= 0 && x + 2 * ux < width && y - 2 * uy >= 0 && y + 2 * uy < height) {
      if (
        dist(x - 2 * ux, y - 2 * uy) >= 75 &&
        dist(x + 2 * ux, y + 2 * uy) >= 75 &&
        pairDist(x - 2 * ux, y - 2 * uy, x + 2 * ux, y + 2 * uy) <= 60
      ) {
        hit = true;
      }
    }

    if (!hit) continue;

    // Continuity guard: at least one neighbor along the stroke direction must match.
    const hasPrev =
      x - vx >= 0 && x - vx < width && y - vy >= 0 && y - vy < height && dist(x - vx, y - vy) <= 75;
    const hasNext =
      x + vx >= 0 && x + vx < width && y + vy >= 0 && y + vy < height && dist(x + vx, y + vy) <= 75;
    if (hasPrev || hasNext) return true;
  }

  return false;
}

/**
 * Analyzes a raster image buffer deterministically without modifying a single
 * byte of input data. Supports RGB (3-byte) and RGBA (4-byte) layouts.
 */
export function analyzeImage(
  data: PixelData | null | undefined,
  width: number,
  height: number,
  options: ImageAnalysisOptions = {}
): ImageAnalysisResult {
  if (!data || typeof data.length !== 'number' || data.length === 0) {
    return makeInvalidResult(width, height, 'Input pixel buffer is empty or missing.');
  }
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return makeInvalidResult(
      width,
      height,
      `Invalid image dimensions (${String(width)}x${String(height)}).`
    );
  }

  const pixelCount = width * height;
  const channels = detectChannels(data, pixelCount, options.channels);
  if (channels === 0) {
    return makeInvalidResult(
      width,
      height,
      `Buffer length (${data.length}) does not match RGB (${pixelCount * 3}) or RGBA (${pixelCount * 4}).`
    );
  }

  const maxSamples = Math.max(256, options.maxSamples ?? DEFAULT_MAX_SAMPLES);
  const maxStructureDim = Math.max(32, Math.min(256, options.maxStructureDim ?? DEFAULT_MAX_STRUCTURE_DIM));
  const rawStep = Math.max(1, Math.floor(Math.sqrt(pixelCount / maxSamples)));
  // Keep stride odd when subsampling so sampling never locks onto 2/4/8 px block grids.
  const sampleStep = rawStep > 1 ? rawStep | 1 : 1;

  // Border background estimate (computed before the main pass for contrast & FG checks).
  const borderInfo = estimateBorderBackground(data, width, height, channels);
  const borderColor = borderInfo.borderColor;

  // Fixed-size 4-bit RGB histogram (16 KB) avoids unbounded Set allocations.
  const colorHist = new Uint32Array(4096);

  let sampledCount = 0;
  let transparentCount = 0;
  let semiTransparentCount = 0;
  let opaqueStrictCount = 0;
  let visibleCount = 0;

  let satSum = 0;
  let highSatCount = 0;
  let darkInkCount = 0;
  let grayscaleCount = 0;

  // Edge / AA / thin-line accumulators
  let interiorCount = 0;
  let edgeCount = 0;
  let strongEdgeCount = 0;
  let sharpEdgeCount = 0;
  let gradientEdgeCount = 0;
  let staircaseEdgeCount = 0;
  let aaCandidateCount = 0;
  let gradMagSum = 0;
  let thinStrokeCount = 0;
  let fgSampledCount = 0;

  // Noise accumulators (masked non-edge pixels)
  let noiseSamples = 0;
  let flatSamples = 0;
  let lapYSum = 0;
  let lapCSum = 0;
  let extremumCount = 0;
  let flatOscillationCount = 0;

  // Band-limited ringing accumulators (2..6 px from sampled strong edges)
  let bandCheckedCount = 0;
  let bandRingingCount = 0;
  let bandChromaRingingCount = 0;
  let bandNearWhiteHaloCount = 0;

  // Keep a small fixed reservoir of foreground contrast samples for robust quantile estimation.
  const fgContrastBins = new Uint32Array(65); // 0..64 quantized contrast
  let fgContrastCount = 0;
  const fgLumBins = new Uint32Array(65);
  let fgLumCount = 0;

  const rowBytes = width * channels;
  const borderY = borderColor ? rgbToY(borderColor[0], borderColor[1], borderColor[2]) : -1;

  for (let y = 0; y < height; y += sampleStep) {
    const rowBase = y * width;
    for (let x = 0; x < width; x += sampleStep) {
      const idx = (rowBase + x) * channels;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = channels === 4 ? data[idx + 3] : 255;

      sampledCount++;
      if (a < ALPHA_TRANSPARENT_CUTOFF) {
        transparentCount++;
        continue;
      }
      if (a < ALPHA_OPAQUE_CUTOFF) {
        semiTransparentCount++;
      } else {
        opaqueStrictCount++;
      }
      if (a < ALPHA_VISIBLE_CUTOFF) continue;
      visibleCount++;

      // Color stats
      const bin = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      colorHist[bin]++;

      const maxC = r > g ? (r > b ? r : b) : g > b ? g : b;
      const minC = r < g ? (r < b ? r : b) : g < b ? g : b;
      const chromaSpread = maxC - minC;
      const sat = maxC > 0 ? chromaSpread / maxC : 0;
      const yVal = rgbToY(r, g, b);

      satSum += sat;
      if (sat >= 0.45) highSatCount++;
      if (yVal < 72) darkInkCount++;
      if (chromaSpread <= 14) grayscaleCount++;

      const lumBin = Math.min(64, Math.max(0, Math.round((yVal / 255) * 64)));
      fgLumBins[lumBin]++;
      fgLumCount++;

      const isFg =
        borderColor === null
          ? true
          : rgbDistSq(r, g, b, borderColor[0], borderColor[1], borderColor[2]) >
            BG_MATCH_RGB_DIST_SQ;
      if (isFg) {
        fgSampledCount++;
        if (borderColor !== null) {
          const rgbD = Math.sqrt(
            rgbDistSq(r, g, b, borderColor[0], borderColor[1], borderColor[2])
          ) / 441.67295593;
          const lumD = Math.abs(yVal - borderY) / 255;
          const cScore = clamp01(0.55 * rgbD + 0.45 * lumD);
          fgContrastBins[Math.min(64, Math.round(cScore * 64))]++;
          fgContrastCount++;
        }
      }

      // Neighborhood metrics (interior pixels only)
      if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) continue;
      const ir = idx + channels;
      const il = idx - channels;
      const id = idx + rowBytes;
      const iu = idx - rowBytes;

      const aR = channels === 4 ? data[ir + 3] : 255;
      const aL = channels === 4 ? data[il + 3] : 255;
      const aD = channels === 4 ? data[id + 3] : 255;
      const aU = channels === 4 ? data[iu + 3] : 255;

      interiorCount++;

      const dR =
        Math.abs(r - data[ir]) +
        Math.abs(g - data[ir + 1]) +
        Math.abs(b - data[ir + 2]) +
        Math.abs(a - aR);
      const dL =
        Math.abs(r - data[il]) +
        Math.abs(g - data[il + 1]) +
        Math.abs(b - data[il + 2]) +
        Math.abs(a - aL);
      const dD =
        Math.abs(r - data[id]) +
        Math.abs(g - data[id + 1]) +
        Math.abs(b - data[id + 2]) +
        Math.abs(a - aD);
      const dU =
        Math.abs(r - data[iu]) +
        Math.abs(g - data[iu + 1]) +
        Math.abs(b - data[iu + 2]) +
        Math.abs(a - aU);

      const maxX = dR > dL ? dR : dL;
      const maxY = dD > dU ? dD : dU;
      const minX = dR < dL ? dR : dL;
      const minY = dD < dU ? dD : dU;
      const maxDiff = maxX > maxY ? maxX : maxY;
      gradMagSum += Math.min(1, maxDiff / 450);

      if (maxDiff >= 30) {
        edgeCount++;
        if (maxDiff >= 96) {
          strongEdgeCount++;
          if (minX <= 18 && minY <= 18 && maxX >= 55 && maxY >= 55) {
            staircaseEdgeCount++;
          }
          if ((maxX >= 96 && minX <= 18) || (maxY >= 96 && minY <= 18)) {
            sharpEdgeCount++;
          }

          // Zero-allocation directional ringing probe in 2..6 px band from strong edge.
          if (bandCheckedCount < 24_000) {
            const dirs: ReadonlyArray<readonly [number, number]> = [
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ];
            for (let di = 0; di < dirs.length; di++) {
              const [dx, dy] = dirs[di];
              for (let dist = 2; dist <= 6; dist += 2) {
                const bx = x + dx * dist;
                const by = y + dy * dist;
                if (bx < 1 || by < 1 || bx >= width - 1 || by >= height - 1) continue;
                const bIdx = (by * width + bx) * channels;
                const ba = channels === 4 ? data[bIdx + 3] : 255;
                if (ba < 200) continue;
                const br = data[bIdx];
                const bg = data[bIdx + 1];
                const bb = data[bIdx + 2];

                const bR = bIdx + channels;
                const bL = bIdx - channels;
                const bD = bIdx + rowBytes;
                const bU = bIdx - rowBytes;
                if (channels === 4) {
                  if (
                    data[bR + 3] < 200 ||
                    data[bL + 3] < 200 ||
                    data[bD + 3] < 200 ||
                    data[bU + 3] < 200
                  ) {
                    continue;
                  }
                }

                // Skip pixels that are themselves strong edges so adjacent parallel
                // shapes aren't mistaken for ringing halos.
                const localStep = Math.max(
                  Math.abs(br - data[bR]) + Math.abs(bg - data[bR + 1]) + Math.abs(bb - data[bR + 2]),
                  Math.abs(br - data[bL]) + Math.abs(bg - data[bL + 1]) + Math.abs(bb - data[bL + 2]),
                  Math.abs(br - data[bD]) + Math.abs(bg - data[bD + 1]) + Math.abs(bb - data[bD + 2]),
                  Math.abs(br - data[bU]) + Math.abs(bg - data[bU + 1]) + Math.abs(bb - data[bU + 2])
                );
                if (localStep >= 84) continue;

                bandCheckedCount++;

                const lapR = Math.abs(br - 0.25 * (data[bR] + data[bL] + data[bD] + data[bU]));
                const lapG = Math.abs(bg - 0.25 * (data[bR + 1] + data[bL + 1] + data[bD + 1] + data[bU + 1]));
                const lapB = Math.abs(bb - 0.25 * (data[bR + 2] + data[bL + 2] + data[bD + 2] + data[bU + 2]));
                if (lapR + lapG + lapB >= 9) {
                  bandRingingCount++;
                }

                const cbC = rgbToCb(br, bg, bb);
                const crC = rgbToCr(br, bg, bb);
                const lapCb = Math.abs(
                  cbC -
                    0.25 *
                      (rgbToCb(data[bR], data[bR + 1], data[bR + 2]) +
                        rgbToCb(data[bL], data[bL + 1], data[bL + 2]) +
                        rgbToCb(data[bD], data[bD + 1], data[bD + 2]) +
                        rgbToCb(data[bU], data[bU + 1], data[bU + 2]))
                );
                const lapCr = Math.abs(
                  crC -
                    0.25 *
                      (rgbToCr(data[bR], data[bR + 1], data[bR + 2]) +
                        rgbToCr(data[bL], data[bL + 1], data[bL + 2]) +
                        rgbToCr(data[bD], data[bD + 1], data[bD + 2]) +
                        rgbToCr(data[bU], data[bU + 1], data[bU + 2]))
                );
                if (lapCb >= 1.8 || lapCr >= 1.8) {
                  bandChromaRingingCount++;
                }

                const bY = rgbToY(br, bg, bb);
                const distFromWhite = Math.sqrt(
                  (255 - br) * (255 - br) + (255 - bg) * (255 - bg) + (255 - bb) * (255 - bb)
                );
                const chromaTint =
                  Math.abs(br - bg) + Math.abs(bg - bb) + Math.abs(br - bb);
                if (
                  bY >= 225 &&
                  distFromWhite >= 3 &&
                  distFromWhite <= 34 &&
                  (chromaTint >= 4 || lapR + lapG + lapB >= 4)
                ) {
                  bandNearWhiteHaloCount++;
                }
              }
            }
          }
        } else {
          gradientEdgeCount++;
        }
      }

      // Smooth anti-aliasing ramp test (strictly monotonic gradient across center).
      if (a >= 200 && aR >= 200 && aL >= 200 && aD >= 200 && aU >= 200) {
        const yR = rgbToY(data[ir], data[ir + 1], data[ir + 2]);
        const yL = rgbToY(data[il], data[il + 1], data[il + 2]);
        const yD = rgbToY(data[id], data[id + 1], data[id + 2]);
        const yU = rgbToY(data[iu], data[iu + 1], data[iu + 2]);

        const spanX = Math.abs(yR - yL);
        const spanY = Math.abs(yD - yU);
        const isMonoX =
          spanX >= 36 &&
          ((yL < yVal && yVal < yR) || (yL > yVal && yVal > yR)) &&
          Math.abs(yVal - yL) / spanX >= 0.12 &&
          Math.abs(yVal - yL) / spanX <= 0.88;
        const isMonoY =
          spanY >= 36 &&
          ((yU < yVal && yVal < yD) || (yU > yVal && yVal > yD)) &&
          Math.abs(yVal - yU) / spanY >= 0.12 &&
          Math.abs(yVal - yU) / spanY <= 0.88;
        if (isMonoX || isMonoY) {
          aaCandidateCount++;
        }

        // Masked noise estimation on non-edge opaque pixels.
        const maxGradY = Math.max(Math.abs(yR - yL), Math.abs(yD - yU));
        if (maxGradY < 85) {
          noiseSamples++;
          const lapY = Math.abs(yVal - 0.25 * (yR + yL + yD + yU));
          const cbC = rgbToCb(r, g, b);
          const crC = rgbToCr(r, g, b);
          const lapCb = Math.abs(
            cbC -
              0.25 *
                (rgbToCb(data[ir], data[ir + 1], data[ir + 2]) +
                  rgbToCb(data[il], data[il + 1], data[il + 2]) +
                  rgbToCb(data[id], data[id + 1], data[id + 2]) +
                  rgbToCb(data[iu], data[iu + 1], data[iu + 2]))
          );
          const lapCr = Math.abs(
            crC -
              0.25 *
                (rgbToCr(data[ir], data[ir + 1], data[ir + 2]) +
                  rgbToCr(data[il], data[il + 1], data[il + 2]) +
                  rgbToCr(data[id], data[id + 1], data[id + 2]) +
                  rgbToCr(data[iu], data[iu + 1], data[iu + 2]))
          );
          lapYSum += lapY;
          lapCSum += Math.max(lapCb, lapCr);
          if (lapY < 3 && maxGradY < 16) {
            flatSamples++;
          }
          if (lapY >= 4) {
            flatOscillationCount++;
          }
          const isExtX = (yVal - yL) * (yVal - yR) > 0 && Math.abs(2 * yVal - yL - yR) > 10;
          const isExtY = (yVal - yU) * (yVal - yD) > 0 && Math.abs(2 * yVal - yU - yD) > 10;
          if (isExtX || isExtY) {
            extremumCount++;
          }
        }
      }

      // Thin-line / stroke detection (native neighbor spacing, continuity-guarded).
      if (isThinStrokePixel(data, width, height, channels, x, y)) {
        thinStrokeCount++;
      }
    }
  }

  // Finalize color histogram metrics.
  const visibleDenom = Math.max(1, visibleCount);
  const significantThreshold = visibleCount < 256 ? 1 : Math.max(2, Math.floor(visibleCount * 0.0025));
  let quantizedColorBins = 0;
  let significantBins = 0;
  let significantMass = 0;
  const nonZeroCounts: number[] = [];
  for (let i = 0; i < 4096; i++) {
    const c = colorHist[i];
    if (c === 0) continue;
    quantizedColorBins++;
    nonZeroCounts.push(c);
    if (c >= significantThreshold) {
      significantBins++;
      significantMass += c;
    }
  }
  nonZeroCounts.sort((a, b) => b - a);
  const top4Sum =
    (nonZeroCounts[0] ?? 0) +
    (nonZeroCounts[1] ?? 0) +
    (nonZeroCounts[2] ?? 0) +
    (nonZeroCounts[3] ?? 0);
  const dominantColorCoverage = clamp01(top4Sum / visibleDenom);

  // Measure how many bins are required to explain 88% of visible pixels.
  // Prevents smooth gradients / detailed illustrations from collapsing to 0
  // while still ignoring sparse 1-pixel noise/ringing bins on logos.
  let binsForCoverage = 0;
  let coverageAcc = 0;
  const coverageTarget = visibleCount * 0.88;
  for (let i = 0; i < nonZeroCounts.length; i++) {
    coverageAcc += nonZeroCounts[i];
    binsForCoverage++;
    if (coverageAcc >= coverageTarget) break;
  }
  const significantCoverage = significantMass / visibleDenom;
  const estimatedColorCount =
    visibleCount === 0
      ? 0
      : significantCoverage >= 0.7
        ? Math.max(1, significantBins)
        : Math.max(significantBins, binsForCoverage);

  const meanSaturation = satSum / visibleDenom;
  const highSaturationRatio = highSatCount / visibleDenom;
  const darkInkRatio = darkInkCount / visibleDenom;
  const grayscaleRatio = grayscaleCount / visibleDenom;
  const isGrayscaleLike = grayscaleRatio >= 0.92;
  const isMonochromeLike = isGrayscaleLike && estimatedColorCount <= 4;

  // Quantile FG/BG contrast.
  let foregroundBackgroundContrast = 0;
  if (fgContrastCount > 0) {
    const target = Math.floor(fgContrastCount * 0.7);
    let acc = 0;
    for (let b = 0; b <= 64; b++) {
      acc += fgContrastBins[b];
      if (acc >= target) {
        foregroundBackgroundContrast = b / 64;
        break;
      }
    }
  } else if (fgLumCount > 0) {
    let lowBin = 0;
    let highBin = 64;
    let acc = 0;
    for (let b = 0; b <= 64; b++) {
      acc += fgLumBins[b];
      if (acc >= fgLumCount * 0.05) {
        lowBin = b;
        break;
      }
    }
    acc = 0;
    for (let b = 64; b >= 0; b--) {
      acc += fgLumBins[b];
      if (acc >= fgLumCount * 0.05) {
        highBin = b;
        break;
      }
    }
    foregroundBackgroundContrast = clamp01((highBin - lowBin) / 64);
  }

  // Finalize alpha stats.
  const sampledDenom = Math.max(1, sampledCount);
  const transparencyRatio = transparentCount / sampledDenom;
  const semiTransparentRatio = semiTransparentCount / sampledDenom;
  const opaqueRatio = opaqueStrictCount / sampledDenom;
  const alphaScale = pixelCount / sampledDenom;

  const alphaStatistics: AlphaStatistics = {
    hasAlphaChannel: channels === 4,
    hasTransparency: transparentCount > 0 || semiTransparentCount > 0,
    hasSemiTransparency: semiTransparentCount > 0,
    transparencyRatio: round3(transparencyRatio),
    semiTransparentRatio: round3(semiTransparentRatio),
    opaqueRatio: round3(opaqueRatio),
    transparentPixelEstimate: Math.round(transparentCount * alphaScale),
    opaquePixelEstimate: Math.round((opaqueStrictCount + semiTransparentCount) * alphaScale),
  };

  // Finalize noise stats.
  const noiseDenom = Math.max(1, noiseSamples);
  const avgLapY = noiseSamples > 0 ? lapYSum / noiseDenom : 0;
  const avgLapC = noiseSamples > 0 ? lapCSum / noiseDenom : 0;
  const highFrequencyRatio = noiseSamples > 0 ? extremumCount / noiseDenom : 0;
  const flatOscillationRate = noiseSamples > 0 ? flatOscillationCount / noiseDenom : 0;
  const lumaNoise = lerpBand(avgLapY, 1.5, 20) * (0.45 + 0.55 * lerpBand(highFrequencyRatio, 0.04, 0.45));
  const chromaNoise = lerpBand(avgLapC, 1.2, 12);
  const estimatedNoiseLevel = clamp01(0.65 * lumaNoise + 0.35 * chromaNoise);
  const flatRegionRatio = visibleCount > 0 ? clamp01(flatSamples / Math.max(1, interiorCount)) : 0;

  const noiseStatistics: NoiseStatistics = {
    estimatedNoiseLevel: round3(estimatedNoiseLevel),
    lumaNoise: round3(lumaNoise),
    chromaNoise: round3(chromaNoise),
    flatRegionRatio: round3(flatRegionRatio),
    highFrequencyRatio: round3(highFrequencyRatio),
    isNoisy: estimatedNoiseLevel >= 0.25,
  };

  // Finalize edge & AA stats.
  const interiorDenom = Math.max(1, interiorCount);
  const edgeDensity = clamp01(edgeCount / interiorDenom);
  const strongEdgeDensity = clamp01(strongEdgeCount / interiorDenom);
  const edgeDenom = Math.max(1, edgeCount);
  const sharpEdgeRatio = edgeCount > 0 ? clamp01(sharpEdgeCount / edgeDenom) : 0;
  const gradientEdgeRatio = edgeCount > 0 ? clamp01(gradientEdgeCount / edgeDenom) : 0;
  const staircaseRatio = strongEdgeCount > 0 ? clamp01(staircaseEdgeCount / strongEdgeCount) : 0;
  const aaRaw =
    strongEdgeCount + aaCandidateCount > 0
      ? aaCandidateCount / (strongEdgeCount + aaCandidateCount)
      : 0;
  // Random noise generates accidental monotonic triples; damp AA likelihood when noisy.
  const antiAliasingLikelihood = clamp01(aaRaw * 1.45 * (1 - 0.85 * estimatedNoiseLevel));
  const meanGradientMagnitude = clamp01(gradMagSum / interiorDenom);

  const edgeStatistics: EdgeStatistics = {
    edgeDensity: round3(edgeDensity),
    strongEdgeDensity: round3(strongEdgeDensity),
    sharpEdgeRatio: round3(sharpEdgeRatio),
    gradientEdgeRatio: round3(gradientEdgeRatio),
    staircaseRatio: round3(staircaseRatio),
    antiAliasingLikelihood: round3(antiAliasingLikelihood),
    meanGradientMagnitude: round3(meanGradientMagnitude),
  };

  // Finalize compression / JPEG artifact stats.
  const blockiness8x8 = measureBlockiness8x8(data, width, height, channels);
  const rawRingingRatio = bandCheckedCount >= 24 ? bandRingingCount / bandCheckedCount : 0;
  const edgeRingingRatio = clamp01(Math.max(0, rawRingingRatio - flatOscillationRate * 0.75));
  const rawChromaRinging = bandCheckedCount >= 24 ? bandChromaRingingCount / bandCheckedCount : 0;
  const chromaRingingRatio = clamp01(Math.max(0, rawChromaRinging - chromaNoise * 0.65));
  const nearWhiteHaloRatio = bandCheckedCount >= 24 ? clamp01(bandNearWhiteHaloCount / bandCheckedCount) : 0;

  // Require real edge-band excess or 8x8 blockiness so clean or uniformly noisy images don't falsely spike JPEG likelihood.
  const jpegRaw =
    0.34 * lerpBand(edgeRingingRatio, 0.05, 0.45) +
    0.28 * lerpBand(chromaRingingRatio, 0.04, 0.4) +
    0.26 * blockiness8x8 +
    0.12 * lerpBand(nearWhiteHaloRatio, 0.02, 0.25);
  const noisePenalty =
    blockiness8x8 < 0.15 && edgeRingingRatio < 0.12 ? 1 - 0.85 * estimatedNoiseLevel : 1;
  const jpegArtifactLikelihood = clamp01(jpegRaw * noisePenalty);

  const compressionStatistics: CompressionStatistics = {
    jpegArtifactLikelihood: round3(jpegArtifactLikelihood),
    blockiness8x8: round3(blockiness8x8),
    edgeRingingRatio: round3(edgeRingingRatio),
    chromaRingingRatio: round3(chromaRingingRatio),
    nearWhiteHaloRatio: round3(nearWhiteHaloRatio),
  };

  // Structure & connected-component analysis.
  const cc = analyzeConnectedComponents(
    data,
    width,
    height,
    channels,
    borderColor,
    transparencyRatio,
    maxStructureDim,
    noiseStatistics.isNoisy
  );

  // Guard thin-line density against random high-noise pixels that accidentally pass 2-side contrast.
  const rawThinLineDensity = interiorCount > 0 ? clamp01(thinStrokeCount / interiorDenom) : 0;
  const rawStrokeToFill =
    fgSampledCount > 0 ? clamp01(thinStrokeCount / Math.max(1, fgSampledCount)) : 0;
  const thinNoiseDamp = estimatedNoiseLevel > 0.4 ? invLerpBand(estimatedNoiseLevel, 0.35, 0.75) : 1;
  const thinLineDensity = rawThinLineDensity * thinNoiseDamp;
  const strokeToFillRatio = rawStrokeToFill * thinNoiseDamp;

  const colorStatistics: ColorStatistics = {
    estimatedColorCount,
    quantizedColorBins,
    dominantColorCoverage: round3(dominantColorCoverage),
    borderUniformity: round3(borderInfo.borderUniformity),
    foregroundBackgroundContrast: round3(foregroundBackgroundContrast),
    borderColor,
    meanSaturation: round3(meanSaturation),
    highSaturationRatio: round3(highSaturationRatio),
    darkInkRatio: round3(darkInkRatio),
    isGrayscaleLike,
    isMonochromeLike,
  };

  // --- Multi-indicator continuous likelihoods (0..1) ---
  const compactPaletteScore = invLerpBand(estimatedColorCount, 4, 13);
  const lowNoiseScore = invLerpBand(estimatedNoiseLevel, 0.08, 0.38);
  const lowJpegScore = invLerpBand(jpegArtifactLikelihood, 0.14, 0.45);
  const contrastScore = lerpBand(foregroundBackgroundContrast, 0.2, 0.65);
  const crispEdgeScore = clamp01(0.65 * sharpEdgeRatio + 0.35 * invLerpBand(gradientEdgeRatio, 0.35, 0.85));
  const hasVisibleContent = visibleCount > 0 && cc.foregroundRatio >= 0.002 && edgeCount >= 4;

  // Fragmented sub-glyph line segments (e.g. diagonal 1px lines under nearest sampling)
  // are distinct from cohesive 10..40 px text characters.
  const pureThinStrokeGuard =
    strokeToFillRatio >= 0.82 && cc.medianComponentHeightPx < 9
      ? 0.25
      : strokeToFillRatio >= 0.7 && cc.estimatedComponentCount > 80
        ? 0.45
        : 1;

  // Typography likelihood (compact high-contrast multi-component horizontal rhythm).
  const textComponentEvidence = lerpBand(cc.estimatedComponentCount, 1.5, 6);
  const textColorEvidence = clamp01(
    0.55 * invLerpBand(estimatedColorCount, 4, 14) +
      0.45 * invLerpBand(meanSaturation, 0.15, 0.6)
  );
  const textRunEvidence = clamp01(
    0.6 * lerpBand(cc.horizontalRunDensity, 0.15, 0.75) +
      0.4 * cc.componentHeightConsistency
  );
  const typographyLikelihood = hasVisibleContent
    ? clamp01(
        (0.28 * contrastScore +
          0.26 * textColorEvidence +
          0.26 * textRunEvidence +
          0.2 * textComponentEvidence) *
          invLerpBand(transparencyRatio, 0.65, 0.99) *
          (0.45 + 0.55 * lowNoiseScore) *
          pureThinStrokeGuard
      )
    : 0;

  const smallHeightFactor =
    lerpBand(cc.medianComponentHeightPx, 6, 12) *
    invLerpBand(cc.medianComponentHeightPx, 28, 52);
  const smallTextLikelihood = hasVisibleContent
    ? clamp01(
        typographyLikelihood *
          (0.35 + 0.65 * (0.55 * smallHeightFactor + 0.45 * lerpBand(cc.smallComponentDensity, 0.2, 0.8))) *
          (cc.estimatedComponentCount >= 3 ? 1 : 0.6)
      )
    : 0;

  const largeHeightFactor = lerpBand(cc.medianComponentHeightPx, 36, 78);
  const largeTypographyLikelihood = hasVisibleContent
    ? clamp01(
        typographyLikelihood *
          (0.35 + 0.65 * (0.65 * largeHeightFactor + 0.35 * invLerpBand(strokeToFillRatio, 0.35, 0.85))) *
          (cc.estimatedComponentCount >= 2 ? 1 : 0.6)
      )
    : 0;

  // Thin-line art likelihood (high stroke-to-fill, continuous strokes, low noise).
  const thinLineArtLikelihood = hasVisibleContent
    ? clamp01(
        (0.45 * lerpBand(strokeToFillRatio, 0.25, 0.72) +
          0.25 * lerpBand(thinLineDensity, 0.012, 0.09) +
          0.15 * contrastScore +
          0.15 * compactPaletteScore) *
          (0.35 + 0.65 * lowNoiseScore) *
          invLerpBand(cc.largeComponentRatio, 0.55, 0.92)
      )
    : 0;

  // Logo likelihood (compact colors, strong contrast, cohesive shapes, uniform border).
  const cohesiveShapeScore = clamp01(
    0.5 * lerpBand(cc.largeComponentRatio + cc.mediumComponentRatio, 0.35, 0.9) +
      0.5 * invLerpBand(cc.smallComponentDensity, 0.45, 0.9)
  );
  const logoLikelihood = hasVisibleContent
    ? clamp01(
        (0.32 * compactPaletteScore +
          0.22 * contrastScore +
          0.22 * cohesiveShapeScore +
          0.14 * borderInfo.borderUniformity +
          0.1 * invLerpBand(strokeToFillRatio, 0.35, 0.8)) *
          (0.4 + 0.6 * lowNoiseScore) *
          (1 - 0.35 * lerpBand(textRunEvidence * textComponentEvidence, 0.5, 0.95))
      )
    : 0;

  // Illustration likelihood (richer color palette, filled areas, lower monochrome ink dominance).
  const richColorScore = lerpBand(estimatedColorCount, 4, 10);
  const detailedColorScore = clamp01(
    0.6 * lerpBand(estimatedColorCount, 12, 32) +
      0.4 * lerpBand(quantizedColorBins, 22, 96)
  );
  const filledShapeScore = clamp01(
    0.55 * invLerpBand(strokeToFillRatio, 0.25, 0.7) +
      0.45 * lerpBand(cc.largeComponentRatio + cc.mediumComponentRatio, 0.25, 0.85)
  );
  const illustrationLikelihood = hasVisibleContent
    ? clamp01(
        (0.38 * richColorScore +
          0.24 * filledShapeScore +
          0.2 * invLerpBand(dominantColorCoverage, 0.82, 0.99) +
          0.18 * lerpBand(meanSaturation, 0.08, 0.45)) *
          (0.4 + 0.6 * lowNoiseScore)
      )
    : 0;

  const detailedIllustrationLikelihood = hasVisibleContent
    ? clamp01(
        (0.4 * detailedColorScore +
          0.24 * lerpBand(edgeDensity, 0.05, 0.28) +
          0.2 * invLerpBand(dominantColorCoverage, 0.48, 0.86) +
          0.16 * lerpBand(gradientEdgeRatio + (1 - flatRegionRatio) * 0.5 + (1 - borderInfo.borderUniformity) * 0.35, 0.15, 0.95)) *
          (0.35 + 0.65 * lowNoiseScore)
      )
    : 0;

  const structureStatistics: StructureStatistics = {
    thinLineDensity: round3(thinLineDensity),
    strokeToFillRatio: round3(strokeToFillRatio),
    smallComponentDensity: round3(cc.smallComponentDensity),
    estimatedComponentCount: cc.estimatedComponentCount,
    mediumComponentRatio: round3(cc.mediumComponentRatio),
    largeComponentRatio: round3(cc.largeComponentRatio),
    medianComponentHeightPx: round3(cc.medianComponentHeightPx),
    componentHeightConsistency: round3(cc.componentHeightConsistency),
    horizontalRunDensity: round3(cc.horizontalRunDensity),
    foregroundRatio: round3(cc.foregroundRatio),
    typographyLikelihood: round3(typographyLikelihood),
    smallTextLikelihood: round3(smallTextLikelihood),
    largeTypographyLikelihood: round3(largeTypographyLikelihood),
    logoLikelihood: round3(logoLikelihood),
    illustrationLikelihood: round3(illustrationLikelihood),
    detailedIllustrationLikelihood: round3(detailedIllustrationLikelihood),
    thinLineArtLikelihood: round3(thinLineArtLikelihood),
  };

  // --- Multi-indicator 9-profile scoring ---
  const profileScores = new Map<ImageAnalysisProfile, number>();
  const profileReasons = new Map<ImageAnalysisProfile, string[]>();

  const pushScore = (
    profile: ImageAnalysisProfile,
    score: number,
    reasons: string[]
  ) => {
    profileScores.set(profile, clamp01(score));
    profileReasons.set(profile, reasons);
  };

  // 1. TRANSPARENT_ARTWORK
  if (
    channels === 4 &&
    visibleCount > 0 &&
    (transparencyRatio >= 0.06 || semiTransparentRatio >= 0.04) &&
    opaqueStrictCount + semiTransparentCount > 0
  ) {
    const score = clamp01(
      0.52 * lerpBand(transparencyRatio + semiTransparentRatio, 0.05, 0.35) +
        0.24 * lerpBand(semiTransparentRatio, 0.005, 0.1) +
        0.24 * lerpBand(edgeDensity + contrastScore * 0.5, 0.12, 0.6)
    );
    const rs = [
      `Alpha channel present with ${(transparencyRatio * 100).toFixed(1)}% transparent pixels`,
    ];
    if (semiTransparentRatio > 0.005) {
      rs.push(`Semi-transparent fringe detected (${(semiTransparentRatio * 100).toFixed(1)}%)`);
    }
    rs.push(`Edge/contrast support score ${(0.5 * edgeDensity + 0.5 * contrastScore).toFixed(2)}`);
    pushScore('TRANSPARENT_ARTWORK', score, rs);
  } else {
    pushScore('TRANSPARENT_ARTWORK', 0, []);
  }

  // 2. JPEG_LOGO
  if (hasVisibleContent && jpegArtifactLikelihood >= 0.24) {
    const score = clamp01(
      0.44 * lerpBand(jpegArtifactLikelihood, 0.2, 0.65) +
        0.28 * logoLikelihood +
        0.16 * compactPaletteScore +
        0.12 * contrastScore
    );
    const rs = [
      `JPEG artifact likelihood ${jpegArtifactLikelihood.toFixed(2)} (ringing=${edgeRingingRatio.toFixed(2)}, chroma=${chromaRingingRatio.toFixed(2)}, block8x8=${blockiness8x8.toFixed(2)})`,
      `Logo-like structure (${estimatedColorCount} significant colors, contrast=${foregroundBackgroundContrast.toFixed(2)})`,
    ];
    if (nearWhiteHaloRatio >= 0.02) {
      rs.push(`Near-white halo band ratio ${(nearWhiteHaloRatio * 100).toFixed(1)}%`);
    }
    pushScore('JPEG_LOGO', score, rs);
  } else {
    pushScore('JPEG_LOGO', 0, []);
  }

  // 3. CLEAN_LOGO
  {
    const cleanScore = hasVisibleContent
      ? clamp01(
          (0.45 * logoLikelihood +
            0.22 * crispEdgeScore +
            0.18 * lowNoiseScore +
            0.15 * lowJpegScore) *
            (1 - 0.55 * lerpBand(jpegArtifactLikelihood, 0.2, 0.5)) *
            (1 - 0.45 * lerpBand(transparencyRatio, 0.15, 0.5)) *
            (1 - 0.5 * lerpBand(estimatedColorCount, 7, 15)) *
            (1 - 0.4 * lerpBand(strokeToFillRatio, 0.6, 0.9))
        )
      : 0;
    pushScore('CLEAN_LOGO', cleanScore, [
      `Compact palette (${estimatedColorCount} significant colors) with contrast ${foregroundBackgroundContrast.toFixed(2)}`,
      `Low noise (${estimatedNoiseLevel.toFixed(2)}) and low JPEG artifacts (${jpegArtifactLikelihood.toFixed(2)})`,
      `Cohesive shape coverage (${(100 * (cc.mediumComponentRatio + cc.largeComponentRatio)).toFixed(0)}%)`,
    ]);
  }

  // 4. SMALL_TEXT
  {
    const score = clamp01(
      smallTextLikelihood *
        (0.75 + 0.25 * crispEdgeScore) *
        (1 - 0.3 * lerpBand(cc.largeComponentRatio, 0.45, 0.85))
    );
    pushScore('SMALL_TEXT', score, [
      `${cc.estimatedComponentCount} glyph-like components with median height ${cc.medianComponentHeightPx.toFixed(1)} px`,
      `High horizontal stroke rhythm (${cc.horizontalRunDensity.toFixed(2)}) and height consistency (${cc.componentHeightConsistency.toFixed(2)})`,
      `Compact palette (${estimatedColorCount} colors) with contrast ${foregroundBackgroundContrast.toFixed(2)}`,
    ]);
  }

  // 5. LARGE_TYPOGRAPHY
  {
    const score = clamp01(
      largeTypographyLikelihood *
        (0.75 + 0.25 * crispEdgeScore) *
        (1 - 0.25 * lerpBand(jpegArtifactLikelihood, 0.35, 0.7))
    );
    pushScore('LARGE_TYPOGRAPHY', score, [
      `${cc.estimatedComponentCount} glyph-like components with median height ${cc.medianComponentHeightPx.toFixed(1)} px`,
      `Horizontal stroke rhythm (${cc.horizontalRunDensity.toFixed(2)}) and height consistency (${cc.componentHeightConsistency.toFixed(2)})`,
      `Strong FG/BG contrast (${foregroundBackgroundContrast.toFixed(2)}) with compact palette (${estimatedColorCount} colors)`,
    ]);
  }

  // 6. THIN_LINE_ART
  {
    const isLikelyFragmentedLines = strokeToFillRatio >= 0.8 && cc.medianComponentHeightPx < 9;
    const textSuppression = isLikelyFragmentedLines
      ? 1
      : 1 - 0.3 * lerpBand(cc.horizontalRunDensity, 0.55, 0.95) * lerpBand(cc.estimatedComponentCount, 4, 12);
    const score = clamp01(thinLineArtLikelihood * textSuppression);
    pushScore('THIN_LINE_ART', score, [
      `High stroke-to-fill ratio (${strokeToFillRatio.toFixed(2)}) and thin-line density (${thinLineDensity.toFixed(3)})`,
      `Compact/contrasting strokes (${estimatedColorCount} significant colors, contrast=${foregroundBackgroundContrast.toFixed(2)})`,
    ]);
  }

  // 7. SOLID_ILLUSTRATION
  {
    const score = hasVisibleContent
      ? clamp01(
          illustrationLikelihood *
            (0.68 + 0.32 * lerpBand(flatRegionRatio, 0.35, 0.85)) *
            (1 - 0.55 * lerpBand(detailedIllustrationLikelihood, 0.5, 0.88)) *
            (1 - 0.45 * lerpBand(transparencyRatio, 0.15, 0.55)) *
            (estimatedColorCount >= 5 ? 1 : lerpBand(estimatedColorCount, 2, 5))
        )
      : 0;
    pushScore('SOLID_ILLUSTRATION', score, [
      `Multi-color palette (${estimatedColorCount} significant colors, ${quantizedColorBins} raw bins) with flat regions (${(flatRegionRatio * 100).toFixed(0)}%)`,
      `Filled cohesive regions (stroke-to-fill=${strokeToFillRatio.toFixed(2)}, saturation=${meanSaturation.toFixed(2)})`,
    ]);
  }

  // 8. DETAILED_ILLUSTRATION
  {
    const score = hasVisibleContent
      ? clamp01(
          detailedIllustrationLikelihood *
            (1 - 0.4 * lerpBand(transparencyRatio, 0.2, 0.6)) *
            (estimatedColorCount >= 12 || quantizedColorBins >= 24 ? 1 : 0.4)
        )
      : 0;
    pushScore('DETAILED_ILLUSTRATION', score, [
      `High color complexity (${estimatedColorCount} significant colors, ${quantizedColorBins} raw bins, top-4 coverage=${(dominantColorCoverage * 100).toFixed(0)}%)`,
      `High structural/edge complexity (edge density=${edgeDensity.toFixed(3)}, gradient edge ratio=${gradientEdgeRatio.toFixed(2)})`,
    ]);
  }

  // Sort non-UNKNOWN candidates.
  const ranked: ProfileCandidate[] = ALL_PROFILES.filter((p) => p !== 'UNKNOWN')
    .map((profile) => ({
      profile,
      confidence: round3(profileScores.get(profile) ?? 0),
      reasons: profileReasons.get(profile) ?? [],
    }))
    .sort((a, b) => b.confidence - a.confidence || a.profile.localeCompare(b.profile));

  const best = ranked[0];
  const second = ranked[1];
  const margin = best && second ? best.confidence - second.confidence : best?.confidence ?? 0;

  // Determine UNKNOWN when evidence is too weak, blank, or heavily corrupted by random noise.
  let classification: ImageAnalysisProfile = 'UNKNOWN';
  let confidence = 0;
  let reasons: string[] = [];

  if (!hasVisibleContent) {
    classification = 'UNKNOWN';
    confidence = visibleCount === 0 ? 0.1 : 0.18;
    reasons = [
      visibleCount === 0
        ? 'Image has no visible opaque foreground pixels.'
        : 'Image lacks sufficient contrast or edge structure for reliable classification.',
    ];
  } else if (
    estimatedNoiseLevel >= 0.48 &&
    jpegArtifactLikelihood < 0.35 &&
    transparentCount === 0
  ) {
    classification = 'UNKNOWN';
    confidence = round3(clamp01(0.25 + 0.2 * (1 - Math.min(1, estimatedNoiseLevel))));
    reasons = [
      `Severe uniform noise detected (noise=${estimatedNoiseLevel.toFixed(2)}, flat-region ratio=${flatRegionRatio.toFixed(2)}).`,
      'No reliable JPEG block/ringing pattern or clean structural silhouette to justify a specialized profile.',
    ];
  } else if (!best || best.confidence < 0.42) {
    classification = 'UNKNOWN';
    confidence = round3(best ? clamp01(best.confidence * 0.75) : 0.15);
    reasons = [
      `Top candidate (${best?.profile ?? 'none'}) confidence (${(best?.confidence ?? 0).toFixed(2)}) is below the minimum decision threshold (0.42).`,
      'Multiple weak or conflicting indicators detected; inspect alternativeProfiles.',
    ];
  } else if (margin < 0.04 && best.confidence < 0.56) {
    classification = 'UNKNOWN';
    confidence = round3(clamp01(best.confidence * 0.7));
    reasons = [
      `Ambiguous classification between ${best.profile} (${best.confidence.toFixed(2)}) and ${second.profile} (${second.confidence.toFixed(2)}).`,
      'Confidence margin is too narrow to commit without forcing a profile.',
    ];
  } else {
    classification = best.profile;
    // Honest confidence bounded by raw evidence score and margin over runner-up.
    const marginFactor = 0.78 + 0.22 * clamp01(margin / 0.28);
    confidence = round3(clamp01(best.confidence * marginFactor));
    reasons = best.reasons;
  }

  const alternativeProfiles = ranked
    .filter((c) => c.profile !== classification && c.confidence >= 0.15)
    .slice(0, 4);

  return {
    isValid: true,
    dimensions: {
      width,
      height,
      pixelCount,
      aspectRatio: round3(width / height),
      channels,
      maxDimension: Math.max(width, height),
      isLowResolution: Math.max(width, height) < LOW_RES_THRESHOLD_PX,
      sampleStep,
      sampledPixelCount: sampledCount,
    },
    colorStatistics,
    edgeStatistics,
    noiseStatistics,
    compressionStatistics,
    alphaStatistics,
    structureStatistics,
    classification,
    confidence,
    alternativeProfiles,
    reasons,
  };
}
