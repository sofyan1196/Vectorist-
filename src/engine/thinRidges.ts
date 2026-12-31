import { rdpSimplify } from './centerline';
import { PlanarGraphData, RegionInfo } from './planarGraph';
import { hexToRgba, RgbaColor } from './quantize';
import {
  CurveSegment,
  PaletteEntry,
  PlanarEdge,
  PlanarLoop,
  Point2D,
} from './types';

export interface ThinRidgeRibbon {
  paletteId: number;
  bgPaletteId: number;
  colorHex: string;
  polygon: Point2D[]; // closed ring (last point !== first point; closed explicitly when emitted)
  areaPx: number;
  widthPx: number;
  interiorPoint: Point2D;
  sourcePixels: number[]; // flat indices belonging to this ridge's band to suppress from labelMap
}

export interface ThinRidgeDetectionResult {
  cleanedLabelMap: Int32Array;
  ribbons: ThinRidgeRibbon[];
}

interface RidgeSample {
  x: number;
  y: number;
  axis: 1 | 2; // 1 = vertical cross-section (horiz/shallow line), 2 = horizontal cross-section (vert/steep line)
  inkPalId: number;
  bgPalId: number;
  cx: number;
  cy: number;
  cov: number; // integrated linear coverage along cross-section axis
  spanMin: number; // offset from (x,y) along axis, e.g. -2..0
  spanMax: number; // offset from (x,y) along axis, e.g. 0..2
}

function rgbDist(r1: number, g1: number, b1: number, r2: number, g2: number, b2: number): number {
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}

/**
 * Evaluates a cross-section axis (dx, dy) at pixel (x, y) to determine if it sits
 * on the local coverage ridge of a thin (<= ~1.55 px) anti-aliased line over a uniform background.
 */
function probeRidgeAtAxis(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  labelMap: Int32Array,
  paletteRgba: RgbaColor[],
  x: number,
  y: number,
  dx: number,
  dy: number,
  axis: 1 | 2
): RidgeSample | null {
  const bx0 = x - dx * 2;
  const by0 = y - dy * 2;
  const bx1 = x + dx * 2;
  const by1 = y + dy * 2;
  if (bx0 < 0 || bx0 >= width || by0 < 0 || by0 >= height) return null;
  if (bx1 < 0 || bx1 >= width || by1 < 0 || by1 >= height) return null;

  const idxM = by0 * width + bx0;
  const idxP = by1 * width + bx1;
  const bgM = labelMap[idxM];
  const bgP = labelMap[idxP];
  if (bgM < 0 || bgM !== bgP) return null;

  const dm = idxM * 4;
  const dp = idxP * 4;
  if (data[dm + 3] < 220 || data[dp + 3] < 220) return null;

  // Both sides at +/- 2 px must be uniform background color (rejects solid shape edges)
  if (rgbDist(data[dm], data[dm + 1], data[dm + 2], data[dp], data[dp + 1], data[dp + 2]) > 24) {
    return null;
  }

  const bgR = (data[dm] + data[dp]) * 0.5;
  const bgG = (data[dm + 1] + data[dp + 1]) * 0.5;
  const bgB = (data[dm + 2] + data[dp + 2]) * 0.5;

  const i0 = y * width + x;
  const d0 = i0 * 4;
  if (data[d0 + 3] < 24) return null;
  const r0 = data[d0];
  const g0 = data[d0 + 1];
  const b0 = data[d0 + 2];

  // Center pixel must differ noticeably from local background
  const centerDiff = rgbDist(r0, g0, b0, bgR, bgG, bgB);
  if (centerDiff < 18) return null;

  const currCenterPal = labelMap[i0];
  // Check whether the center pixel already strongly matches its assigned palette color
  // (whether that color differs from bgM, or equals bgM inside a 4-5px letter stem whose
  // flanking edges were darkened by AA against a dark surround). On a real sub-pixel line,
  // the center pixel is far (> 28 RGB) from the background palette color.
  if (currCenterPal >= 0) {
    const currInk = paletteRgba[currCenterPal];
    if (currInk && currInk.a >= 220 && rgbDist(r0, g0, b0, currInk.r, currInk.g, currInk.b) <= 28) {
      return null;
    }
  }
  // Both flanking +/-2px samples must actually sit near the background palette color itself,
  // not on darkened opposite edges of a narrow filled stroke.
  const bgPal = paletteRgba[bgM];
  if (
    bgPal &&
    bgPal.a >= 220 &&
    (rgbDist(data[dm], data[dm + 1], data[dm + 2], bgPal.r, bgPal.g, bgPal.b) > 30 ||
      rgbDist(data[dp], data[dp + 1], data[dp + 2], bgPal.r, bgPal.g, bgPal.b) > 30)
  ) {
    return null;
  }

  // Find best matching contrasting ink palette color
  let bestPal = -1;
  let bestPerp = 32;
  let bestT0 = 0;

  for (let p = 0; p < paletteRgba.length; p++) {
    if (p === bgM) continue;
    const ink = paletteRgba[p];
    if (ink.a < 220) continue;
    const vR = ink.r - bgR;
    const vG = ink.g - bgG;
    const vB = ink.b - bgB;
    const lenSq = vR * vR + vG * vG + vB * vB;
    if (lenSq < 48 * 48) continue;

    const rawT = ((r0 - bgR) * vR + (g0 - bgG) * vG + (b0 - bgB) * vB) / lenSq;
    if (rawT < 0.08 || rawT > 1.25) continue;
    const tClamped = Math.max(0, Math.min(1, rawT));
    const perp = rgbDist(
      r0,
      g0,
      b0,
      bgR + tClamped * vR,
      bgG + tClamped * vG,
      bgB + tClamped * vB
    );
    // Reject hallucinated partial-coverage match when center pixel is near-exact solid of another color
    if (p !== currCenterPal && rawT < 0.72 && currCenterPal >= 0 && currCenterPal !== bgM) {
      const cInk = paletteRgba[currCenterPal];
      if (cInk && cInk.a >= 220 && rgbDist(r0, g0, b0, cInk.r, cInk.g, cInk.b) <= 40) {
        continue;
      }
    }
    if (perp < bestPerp || (Math.abs(perp - bestPerp) < 2 && tClamped > bestT0)) {
      bestPerp = perp;
      bestT0 = tClamped;
      bestPal = p;
    }
  }

  if (bestPal < 0) return null;

  const ink = paletteRgba[bestPal];
  const vR = ink.r - bgR;
  const vG = ink.g - bgG;
  const vB = ink.b - bgB;
  const lenSq = vR * vR + vG * vG + vB * vB;

  // Compute linear coverage c(k) for k = -2, -1, 0, 1, 2
  const covs = [0, 0, 0, 0, 0];
  const perps = [0, 0, 0, 0, 0];
  for (let k = -2; k <= 2; k++) {
    const px = x + dx * k;
    const py = y + dy * k;
    const d = (py * width + px) * 4;
    if (data[d + 3] < 24) return null;
    const rawT = ((data[d] - bgR) * vR + (data[d + 1] - bgG) * vG + (data[d + 2] - bgB) * vB) / lenSq;
    const tc = Math.max(0, Math.min(1, rawT));
    covs[k + 2] = tc;
    perps[k + 2] = rgbDist(
      data[d],
      data[d + 1],
      data[d + 2],
      bgR + tc * vR,
      bgG + tc * vG,
      bgB + tc * vB
    );
  }

  // Must return to pure background on both outer sides (rejects wide strokes & filled shapes)
  if (covs[0] > 0.06 || covs[4] > 0.06) return null;

  const cM1 = covs[1];
  const c0 = covs[2];
  const cP1 = covs[3];

  // Strict ridge peak check (ties resolve consistently toward the smaller coordinate)
  if (c0 <= cM1 || c0 < cP1) return null;

  // Sum connected coverage band around k=0
  let sumC = c0;
  let weightedK = 0;
  let spanMin = 0;
  let spanMax = 0;
  if (cM1 >= 0.025) {
    if (perps[1] > 38) return null;
    sumC += cM1;
    weightedK -= cM1;
    spanMin = -1;
  }
  if (cP1 >= 0.025) {
    if (perps[3] > 38) return null;
    sumC += cP1;
    weightedK += cP1;
    spanMax = 1;
  }

  // Only recover thin sub-pixel / 1px strokes (wider strokes >= 2px stay in planar graph)
  if (sumC < 0.15 || sumC > 1.55) return null;

  const offset = weightedK / sumC;
  return {
    x,
    y,
    axis,
    inkPalId: bestPal,
    bgPalId: bgM,
    cx: x + 0.5 + dx * offset,
    cy: y + 0.5 + dy * offset,
    cov: sumC,
    spanMin,
    spanMax,
  };
}

/**
 * Smooths a polyline with a gentle moving average while pinning both endpoints.
 */
function smoothOpenChain(pts: Point2D[], passes = 2): Point2D[] {
  if (pts.length <= 2) return pts.map((p) => ({ ...p }));
  let curr = pts.map((p) => ({ ...p }));
  for (let pass = 0; pass < passes; pass++) {
    const next: Point2D[] = [{ ...curr[0] }];
    for (let i = 1; i < curr.length - 1; i++) {
      next.push({
        x: (curr[i - 1].x + 2 * curr[i].x + curr[i + 1].x) * 0.25,
        y: (curr[i - 1].y + 2 * curr[i].y + curr[i + 1].y) * 0.25,
      });
    }
    next.push({ ...curr[curr.length - 1] });
    curr = next;
  }
  return curr;
}

/**
 * Fits a straight-line orthogonal regression (total least squares) to a sequence of points
 * and returns the maximum perpendicular deviation and unit direction.
 */
function fitLineDeviation(pts: Point2D[]): {
  maxDev: number;
  rmsDev: number;
  p0: Point2D;
  p1: Point2D;
  tx: number;
  ty: number;
} {
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p.x;
    my += p.y;
  }
  mx /= pts.length;
  my /= pts.length;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of pts) {
    const dx = p.x - mx;
    const dy = p.y - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  let tx = Math.cos(angle);
  let ty = Math.sin(angle);
  // Orient from first point toward last point
  const endDx = pts[pts.length - 1].x - pts[0].x;
  const endDy = pts[pts.length - 1].y - pts[0].y;
  if (endDx * tx + endDy * ty < 0) {
    tx = -tx;
    ty = -ty;
  }

  let tMin = Infinity;
  let tMax = -Infinity;
  let maxDev = 0;
  let sumDevSq = 0;
  for (const p of pts) {
    const rx = p.x - mx;
    const ry = p.y - my;
    const t = rx * tx + ry * ty;
    const dev = Math.abs(-rx * ty + ry * tx);
    if (t < tMin) tMin = t;
    if (t > tMax) tMax = t;
    if (dev > maxDev) maxDev = dev;
    sumDevSq += dev * dev;
  }

  return {
    maxDev,
    rmsDev: Math.sqrt(sumDevSq / pts.length),
    p0: { x: mx + tx * tMin, y: my + ty * tMin },
    p1: { x: mx + tx * tMax, y: my + ty * tMax },
    tx,
    ty,
  };
}

/**
 * Computes signed polygon area (shoelace formula).
 */
function signedPolygonArea(poly: Point2D[]): number {
  let a2 = 0;
  for (let i = 0; i < poly.length; i++) {
    const u = poly[i];
    const v = poly[(i + 1) % poly.length];
    a2 += u.x * v.y - v.x * u.y;
  }
  return a2 * 0.5;
}

/**
 * Detects and reconstructs fragmented thin / sub-1px anti-aliased strokes over uniform
 * backgrounds directly from raw RGBA coverage before hard segmentation drops them.
 *
 * Only replaces strokes that actually suffered threshold gaps (so intact planar shapes,
 * solid 1px hard-aliased strokes, text glyphs, and wider >= 2px lines remain untouched).
 */
export function detectThinSubpixelRidges(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  labelMap: Int32Array,
  palette: PaletteEntry[]
): ThinRidgeDetectionResult {
  if (palette.length < 2 || width < 5 || height < 5) {
    return { cleanedLabelMap: labelMap, ribbons: [] };
  }

  const paletteRgba = palette.map((p) => hexToRgba(p.hex));
  const total = width * height;
  const ridgeMap = new Array<RidgeSample | null>(total).fill(null);
  const ridgeIndices: number[] = [];

  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const rv = probeRidgeAtAxis(data, width, height, labelMap, paletteRgba, x, y, 0, 1, 1);
      const rh = probeRidgeAtAxis(data, width, height, labelMap, paletteRgba, x, y, 1, 0, 2);
      let chosen: RidgeSample | null = null;
      if (rv && rh) {
        chosen = rv.cov <= rh.cov ? rv : rh;
      } else {
        chosen = rv ?? rh;
      }
      if (chosen) {
        const idx = y * width + x;
        ridgeMap[idx] = chosen;
        ridgeIndices.push(idx);
      }
    }
  }

  if (ridgeIndices.length === 0) {
    return { cleanedLabelMap: labelMap, ribbons: [] };
  }

  const visited = new Uint8Array(total);
  const ribbons: ThinRidgeRibbon[] = [];
  const suppressPixels: Array<{ idx: number; bgPalId: number; inkPalId: number }> = [];

  const pickNeighbor = (
    sample: RidgeSample,
    dir: 1 | -1
  ): RidgeSample | null => {
    const stepX = sample.axis === 1 ? dir : 0;
    const stepY = sample.axis === 2 ? dir : 0;
    const perpX = sample.axis === 1 ? 0 : 1;
    const perpY = sample.axis === 1 ? 1 : 0;

    let best: RidgeSample | null = null;
    let bestScore = Infinity;

    for (const off of [0, -1, 1]) {
      const nx = sample.x + stepX + perpX * off;
      const ny = sample.y + stepY + perpY * off;
      if (nx < 2 || nx >= width - 2 || ny < 2 || ny >= height - 2) continue;
      const nIdx = ny * width + nx;
      if (visited[nIdx]) continue;
      const cand = ridgeMap[nIdx];
      if (!cand) continue;
      if (cand.inkPalId !== sample.inkPalId || cand.bgPalId !== sample.bgPalId) continue;
      if (cand.axis !== sample.axis) continue;

      const dist = Math.hypot(cand.cx - sample.cx, cand.cy - sample.cy);
      if (dist > 2.2) continue;
      if (dist < bestScore) {
        bestScore = dist;
        best = cand;
      }
    }
    return best;
  };

  for (const seedIdx of ridgeIndices) {
    if (visited[seedIdx]) continue;
    const seed = ridgeMap[seedIdx]!;
    visited[seedIdx] = 1;

    const backward: RidgeSample[] = [];
    let curr = seed;
    while (true) {
      const prev = pickNeighbor(curr, -1);
      if (!prev) break;
      visited[prev.y * width + prev.x] = 1;
      backward.push(prev);
      curr = prev;
    }

    const forward: RidgeSample[] = [];
    curr = seed;
    while (true) {
      const nxt = pickNeighbor(curr, 1);
      if (!nxt) break;
      visited[nxt.y * width + nxt.x] = 1;
      forward.push(nxt);
      curr = nxt;
    }

    backward.reverse();
    const chain: RidgeSample[] = [...backward, seed, ...forward];
    if (chain.length < 10) continue;

    // Count how many interior cross-sections actually suffered sub-pixel thresholding gaps.
    // Exclude outermost butt-cap endpoints so an otherwise continuous line whose center
    // transitions into solid ink (rgbDist <= 28) is never sliced into a detached tip stub.
    let gapCount = 0;
    for (let ci = 1; ci < chain.length - 1; ci++) {
      const s = chain[ci];
      let hasInkLabel = false;
      const dx = s.axis === 1 ? 0 : 1;
      const dy = s.axis === 2 ? 0 : 1;
      for (let k = s.spanMin; k <= s.spanMax; k++) {
        const px = s.x + dx * k;
        const py = s.y + dy * k;
        if (labelMap[py * width + px] === s.inkPalId) {
          hasInkLabel = true;
          break;
        }
      }
      if (!hasInkLabel) gapCount++;
    }

    // Leave intact regions (including hard-aliased 1px strokes and wide shapes) untouched
    if (gapCount === 0) continue;

    // Compute true perpendicular width along interior of the chain
    const widths: number[] = [];
    const pts: Point2D[] = chain.map((s) => ({ x: s.cx, y: s.cy }));
    const win = 4;
    for (let i = 0; i < chain.length; i++) {
      const a = pts[Math.max(0, i - win)];
      const b = pts[Math.min(chain.length - 1, i + win)];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 1e-4) continue;
      const tx = (b.x - a.x) / len;
      const ty = (b.y - a.y) / len;
      const s = chain[i];
      const cosTheta = s.axis === 1 ? Math.abs(tx) : Math.abs(ty);
      if (i >= 2 && i < chain.length - 2) {
        widths.push(s.cov * Math.max(0.5, cosTheta));
      }
    }

    if (widths.length === 0) continue;
    widths.sort((a, b) => a - b);
    const medianW = widths[Math.floor(widths.length * 0.5)];
    if (medianW < 0.15 || medianW > 1.45) continue;

    // Check straight-line fit for ultra-clean sub-pixel ribbon polygon
    const lineFit = fitLineDeviation(pts);
    let polygon: Point2D[];
    let interiorPoint: Point2D;
    const halfW = medianW * 0.5;

    if (lineFit.maxDev <= 0.45 && lineFit.rmsDev <= 0.22) {
      // Extend by 0.5px at both ends to span full pixel coverage of butt-capped strokes
      const s0 = { x: lineFit.p0.x - lineFit.tx * 0.5, y: lineFit.p0.y - lineFit.ty * 0.5 };
      const s1 = { x: lineFit.p1.x + lineFit.tx * 0.5, y: lineFit.p1.y + lineFit.ty * 0.5 };
      const nx = -lineFit.ty;
      const ny = lineFit.tx;
      polygon = [
        { x: s0.x + nx * halfW, y: s0.y + ny * halfW },
        { x: s1.x + nx * halfW, y: s1.y + ny * halfW },
        { x: s1.x - nx * halfW, y: s1.y - ny * halfW },
        { x: s0.x - nx * halfW, y: s0.y - ny * halfW },
      ];
      interiorPoint = { x: (s0.x + s1.x) * 0.5, y: (s0.y + s1.y) * 0.5 };
    } else {
      // Curved thin line: smooth + simplify centerline, then build left/right offset rails
      const smoothed = smoothOpenChain(pts, 2);
      const simplified = rdpSimplify(smoothed, 0.22);
      if (simplified.length < 2) continue;

      const leftRail: Point2D[] = [];
      const rightRail: Point2D[] = [];
      for (let i = 0; i < simplified.length; i++) {
        const pPrev = simplified[Math.max(0, i - 1)];
        const pNext = simplified[Math.min(simplified.length - 1, i + 1)];
        const dx = pNext.x - pPrev.x;
        const dy = pNext.y - pPrev.y;
        const len = Math.hypot(dx, dy) || 1;
        const tx = dx / len;
        const ty = dy / len;
        const nx = -ty;
        const ny = tx;

        let px = simplified[i].x;
        let py = simplified[i].y;
        if (i === 0) {
          px -= tx * 0.5;
          py -= ty * 0.5;
        } else if (i === simplified.length - 1) {
          px += tx * 0.5;
          py += ty * 0.5;
        }

        leftRail.push({ x: px + nx * halfW, y: py + ny * halfW });
        rightRail.push({ x: px - nx * halfW, y: py - ny * halfW });
      }
      rightRail.reverse();
      polygon = [...leftRail, ...rightRail];
      interiorPoint = simplified[Math.floor(simplified.length * 0.5)];
    }

    // Ensure consistent positive winding
    if (signedPolygonArea(polygon) < 0) {
      polygon.reverse();
    }
    const areaPx = Math.abs(signedPolygonArea(polygon));
    if (areaPx <= 0.1) continue;

    // Record existing fragmented ink pixels belonging strictly to this thin ridge band
    const sourcePixels: number[] = [];
    for (const s of chain) {
      const dx = s.axis === 1 ? 0 : 1;
      const dy = s.axis === 2 ? 0 : 1;
      for (let k = Math.max(-2, s.spanMin - 1); k <= Math.min(2, s.spanMax + 1); k++) {
        const px = s.x + dx * k;
        const py = s.y + dy * k;
        if (px < 0 || px >= width || py < 0 || py >= height) continue;
        const pIdx = py * width + px;
        if (labelMap[pIdx] === s.inkPalId) {
          sourcePixels.push(pIdx);
          suppressPixels.push({ idx: pIdx, bgPalId: s.bgPalId, inkPalId: s.inkPalId });
        }
      }
    }

    ribbons.push({
      paletteId: seed.inkPalId,
      bgPaletteId: seed.bgPalId,
      colorHex: palette[seed.inkPalId].hex,
      polygon,
      areaPx,
      widthPx: medianW,
      interiorPoint,
      sourcePixels,
    });
  }

  if (ribbons.length === 0) {
    return { cleanedLabelMap: labelMap, ribbons: [] };
  }

  const cleanedLabelMap = new Int32Array(labelMap);
  for (const sp of suppressPixels) {
    if (cleanedLabelMap[sp.idx] === sp.inkPalId) {
      cleanedLabelMap[sp.idx] = sp.bgPalId;
    }
  }

  return { cleanedLabelMap, ribbons };
}

/**
 * Injects reconstructed thin sub-pixel ribbons into a fitted PlanarGraphData as
 * first-class closed vector shapes without modifying cached upstream stages.
 */
export function injectThinRidgeRibbons(
  graph: PlanarGraphData,
  ribbons: ThinRidgeRibbon[],
  scale = 1
): PlanarGraphData {
  if (ribbons.length === 0) return graph;

  const regions = new Map<number, RegionInfo>(graph.regions);
  const edges: PlanarEdge[] = [...graph.edges];
  const loopsByRegion = new Map<number, PlanarLoop[]>(graph.loopsByRegion);

  let nextRegionId = 0;
  for (const rId of regions.keys()) {
    if (rId >= nextRegionId) nextRegionId = rId + 1;
  }

  const invScale = scale !== 0 ? 1 / scale : 1;

  for (const ribbon of ribbons) {
    const rId = nextRegionId++;
    const poly = ribbon.polygon.map((p) => ({
      x: p.x * invScale,
      y: p.y * invScale,
    }));
    const closedPts = [...poly, { ...poly[0] }];
    const segments: CurveSegment[] = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      segments.push({ type: 'line', p0: a, p1: b });
      if (a.x < minX) minX = a.x;
      if (a.y < minY) minY = a.y;
      if (a.x > maxX) maxX = a.x;
      if (a.y > maxY) maxY = a.y;
    }

    const areaSigned = signedPolygonArea(poly);
    const edgeId = edges.length;

    const edge: PlanarEdge = {
      id: edgeId,
      leftRegion: rId,
      rightRegion: -1,
      startVertex: closedPts[0],
      endVertex: closedPts[closedPts.length - 1],
      rawPoints: closedPts,
      simplifiedPoints: closedPts,
      cornerIndices: poly.map((_, idx) => idx),
      segments,
      isClosedLoop: true,
      avgGapColorHex: null,
    };
    edges.push(edge);

    regions.set(rId, {
      regionId: rId,
      paletteId: ribbon.paletteId,
      colorHex: ribbon.colorHex,
      pixelCount: Math.max(1, Math.round(Math.abs(areaSigned))),
      alphaAreaPx: Math.abs(areaSigned),
      interiorPoint: {
        x: ribbon.interiorPoint.x * invScale,
        y: ribbon.interiorPoint.y * invScale,
      },
    });

    loopsByRegion.set(rId, [
      {
        edgeRefs: [{ edgeId, reversed: false }],
        areaSigned,
        bbox: { minX, minY, maxX, maxY },
      },
    ]);
  }

  return {
    ...graph,
    regions,
    edges,
    loopsByRegion,
    vertexCount: graph.vertexCount + ribbons.reduce((acc, r) => acc + r.polygon.length, 0),
  };
}
