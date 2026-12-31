import {
  DEFAULT_CURVE_SAMPLE_DEVIATION_PX,
  sampleEllipticalArc,
} from './curveSampling';
import { averageHexColors, hexToRgba, RgbaColor } from './quantize';
import { normalizeMlGuidanceMaps } from './stageCache';
import {
  CurvePrimitiveType,
  CurveSegment,
  MlGuidanceMaps,
  PathOptimizationLevel,
  PlanarEdge,
  PlanarLoop,
  Point2D,
} from './types';

function sampleGuidanceBilinear(
  plane: Uint8Array,
  mapW: number,
  mapH: number,
  x: number,
  y: number,
  dstW: number,
  dstH: number
): number {
  const gx =
    dstW > 1 && mapW > 1
      ? Math.max(0, Math.min(mapW - 1, (x / Math.max(1, dstW)) * mapW))
      : 0;
  const gy =
    dstH > 1 && mapH > 1
      ? Math.max(0, Math.min(mapH - 1, (y / Math.max(1, dstH)) * mapH))
      : 0;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = Math.min(mapW - 1, x0 + 1);
  const y1 = Math.min(mapH - 1, y0 + 1);
  const fx = gx - x0;
  const fy = gy - y0;
  const v00 = plane[y0 * mapW + x0];
  const v10 = plane[y0 * mapW + x1];
  const v01 = plane[y1 * mapW + x0];
  const v11 = plane[y1 * mapW + x1];
  const top = v00 + (v10 - v00) * fx;
  const bot = v01 + (v11 - v01) * fx;
  return Math.max(0, Math.min(1, (top + (bot - top) * fy) / 255));
}

export interface RegionInfo {
  regionId: number;
  paletteId: number;
  colorHex: string;
  pixelCount: number;
  alphaAreaPx: number;
  interiorPoint: Point2D;
}

export interface PlanarGraphData {
  regions: Map<number, RegionInfo>;
  edges: PlanarEdge[];
  loopsByRegion: Map<number, PlanarLoop[]>;
  removedNoiseShapes: number;
  vertexCount: number;
  sharpCorners: number;
  smoothNodes: number;
}

export interface PlanarTopologyData {
  width: number;
  height?: number;
  sampleScale: number;
  subpixelPrecision: boolean;
  regions: Map<number, RegionInfo>;
  edges: PlanarEdge[];
  edgeAaRings: Point2D[][];
  removedNoiseShapes: number;
  vertexCount: number;
  guidanceMaps?: MlGuidanceMaps | null;
}

/**
 * Stage 3: Extracts connected components, cleans noise below minAreaPx,
 * resolves diagonal saddles, builds half-edge planar boundary topology,
 * and computes raw 32-bit RGBA sub-pixel boundary rings.
 */
export function extractPlanarTopology(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  labelMap: Int32Array,
  alphaMap: Float32Array,
  paletteHexes: string[],
  options: {
    minAreaPx: number;
    subpixelPrecision: boolean;
    sampleScale?: number;
    guidanceMaps?: MlGuidanceMaps | null;
  }
): PlanarTopologyData {
  const sampleScale = Math.max(1, options.sampleScale ?? 1);
  const validGuidance = normalizeMlGuidanceMaps(options.guidanceMaps);
  const total = width * height;
  const regionMap = new Int32Array(total).fill(-1);
  const regions = new Map<number, RegionInfo>();

  // 1. 4-connected component labeling
  const queue = new Int32Array(total);
  let nextRegionId = 0;

  for (let i = 0; i < total; i++) {
    const palId = labelMap[i];
    if (palId < 0 || regionMap[i] !== -1) continue;

    const rId = nextRegionId++;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    regionMap[i] = rId;

    let pixelCount = 0;
    let alphaAreaPx = 0;
    let bestInteriorX = (i % width) + 0.5;
    let bestInteriorY = ((i - (i % width)) / width) + 0.5;
    let foundDeepInterior = false;

    while (head < tail) {
      const curr = queue[head++];
      pixelCount++;
      alphaAreaPx += Math.max(0.25, alphaMap[curr]);

      const x = curr % width;
      const y = (curr - x) / width;

      const sameRight = x + 1 < width && labelMap[curr + 1] === palId;
      const sameLeft = x - 1 >= 0 && labelMap[curr - 1] === palId;
      const sameDown = y + 1 < height && labelMap[curr + width] === palId;
      const sameUp = y - 1 >= 0 && labelMap[curr - width] === palId;

      if (!foundDeepInterior && sameRight && sameLeft && sameDown && sameUp) {
        bestInteriorX = x + 0.5;
        bestInteriorY = y + 0.5;
        foundDeepInterior = true;
      }

      // Right
      if (sameRight) {
        const n = curr + 1;
        if (regionMap[n] === -1) {
          regionMap[n] = rId;
          queue[tail++] = n;
        }
      }
      // Left
      if (sameLeft) {
        const n = curr - 1;
        if (regionMap[n] === -1) {
          regionMap[n] = rId;
          queue[tail++] = n;
        }
      }
      // Down
      if (sameDown) {
        const n = curr + width;
        if (regionMap[n] === -1) {
          regionMap[n] = rId;
          queue[tail++] = n;
        }
      }
      // Up
      if (sameUp) {
        const n = curr - width;
        if (regionMap[n] === -1) {
          regionMap[n] = rId;
          queue[tail++] = n;
        }
      }
    }

    regions.set(rId, {
      regionId: rId,
      paletteId: palId,
      colorHex: paletteHexes[palId],
      pixelCount,
      alphaAreaPx,
      interiorPoint: { x: bestInteriorX, y: bestInteriorY },
    });
  }

  // 1b. Kopf-Lischinski diagonal saddle resolution:
  // Bridge continuous 1px diagonal strokes across checkerboard 4-way vertices
  // before minAreaPx cleanup so thin diagonal outlines don't shatter into 1px islands.
  const stride = width + 1;
  const saddleMode = new Uint8Array(stride * (height + 1)); // 0=none, 1=TL-BR (\), 2=TR-BL (/)

  if (width >= 3 && height >= 3) {
    const parent = new Int32Array(nextRegionId);
    for (let i = 0; i < nextRegionId; i++) parent[i] = i;
    const findRoot = (r: number): number => {
      if (r < 0) return -1;
      let curr = r;
      while (parent[curr] !== curr) {
        parent[curr] = parent[parent[curr]];
        curr = parent[curr];
      }
      return curr;
    };
    const unionRegions = (a: number, b: number) => {
      const ra = findRoot(a);
      const rb = findRoot(b);
      if (ra < 0 || rb < 0 || ra === rb) return;
      const infoA = regions.get(ra);
      const infoB = regions.get(rb);
      if (!infoA || !infoB) return;
      // Keep larger region (or lower id on tie) as root
      const keepA = infoA.pixelCount >= infoB.pixelCount;
      const keep = keepA ? ra : rb;
      const drop = keepA ? rb : ra;
      const kInfo = keepA ? infoA : infoB;
      const dInfo = keepA ? infoB : infoA;
      parent[drop] = keep;
      kInfo.pixelCount += dInfo.pixelCount;
      kInfo.alphaAreaPx += dInfo.alphaAreaPx;
      regions.delete(drop);
    };

    const countWindowPalette = (vx: number, vy: number, palId: number): number => {
      let c = 0;
      const x0 = Math.max(0, vx - 2);
      const x1 = Math.min(width - 1, vx + 1);
      const y0 = Math.max(0, vy - 2);
      const y1 = Math.min(height - 1, vy + 1);
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          if (labelMap[py * width + px] === palId) c++;
        }
      }
      return c;
    };

    const palLuma = (palId: number): number => {
      if (palId < 0 || palId >= paletteHexes.length) return 255;
      const c = hexToRgba(paletteHexes[palId]);
      return 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
    };

    const countOrtho4 = (px: number, py: number, palId: number): number => {
      let c = 0;
      if (px + 1 < width && labelMap[py * width + px + 1] === palId) c++;
      if (px - 1 >= 0 && labelMap[py * width + px - 1] === palId) c++;
      if (py + 1 < height && labelMap[(py + 1) * width + px] === palId) c++;
      if (py - 1 >= 0 && labelMap[(py - 1) * width + px] === palId) c++;
      return c;
    };

    for (let vy = 1; vy < height; vy++) {
      for (let vx = 1; vx < width; vx++) {
        const iTL = (vy - 1) * width + (vx - 1);
        const iTR = (vy - 1) * width + vx;
        const iBL = vy * width + (vx - 1);
        const iBR = vy * width + vx;

        const pTL = labelMap[iTL];
        const pTR = labelMap[iTR];
        const pBL = labelMap[iBL];
        const pBR = labelMap[iBR];

        const diag1Match = pTL >= 0 && pTL === pBR && pTR !== pTL && pBL !== pTL;
        const diag2Match = pTR >= 0 && pTR === pBL && pTL !== pTR && pBR !== pTR;
        if (!diag1Match && !diag2Match) continue;

        let chosen: 0 | 1 | 2 = 0;
        if (diag1Match && diag2Match) {
          // Symmetric 2x2 checkerboard: thin/sparse or darker stroke wins
          const w1 = countWindowPalette(vx, vy, pTL);
          const w2 = countWindowPalette(vx, vy, pTR);
          if (w1 !== w2) {
            chosen = w1 < w2 ? 1 : 2;
          } else {
            const l1 = palLuma(pTL);
            const l2 = palLuma(pTR);
            chosen = l1 <= l2 ? 1 : 2;
          }
        } else if (diag1Match) {
          const sameBg = pTR === pBL;
          const wA = countWindowPalette(vx, vy, pTL);
          const orthoMin = Math.min(countOrtho4(vx - 1, vy - 1, pTL), countOrtho4(vx, vy, pTL));
          if (sameBg) {
            const wB = countWindowPalette(vx, vy, pTR);
            if (wA < wB || (wA === wB && palLuma(pTL) <= palLuma(pTR)) || orthoMin <= 1) {
              chosen = 1;
            }
          } else if (wA <= 6 || orthoMin <= 1) {
            chosen = 1;
          }
        } else if (diag2Match) {
          const sameBg = pTL === pBR;
          const wA = countWindowPalette(vx, vy, pTR);
          const orthoMin = Math.min(countOrtho4(vx, vy - 1, pTR), countOrtho4(vx - 1, vy, pTR));
          if (sameBg) {
            const wB = countWindowPalette(vx, vy, pTL);
            if (wA < wB || (wA === wB && palLuma(pTR) <= palLuma(pTL)) || orthoMin <= 1) {
              chosen = 2;
            }
          } else if (wA <= 6 || orthoMin <= 1) {
            chosen = 2;
          }
        }

        if (chosen === 1) {
          saddleMode[vy * stride + vx] = 1;
          unionRegions(regionMap[iTL], regionMap[iBR]);
        } else if (chosen === 2) {
          saddleMode[vy * stride + vx] = 2;
          unionRegions(regionMap[iTR], regionMap[iBL]);
        }
      }
    }

    // Remap regionMap to merged roots
    for (let i = 0; i < total; i++) {
      if (regionMap[i] >= 0) {
        regionMap[i] = findRoot(regionMap[i]);
      }
    }
  }

  // 2. Clean noise shapes smaller than minAreaPx by merging into dominant/color-matched neighbor
  let removedNoiseShapes = 0;
  if (options.minAreaPx > 0) {
    // Sort smallest first
    const smallRegions = Array.from(regions.values())
      .filter((r) => r.alphaAreaPx < options.minAreaPx)
      .sort((a, b) => a.alphaAreaPx - b.alphaAreaPx);

    if (smallRegions.length > 0) {
      // Build pixel index lists for small regions
      const smallPixels = new Map<number, number[]>();
      for (const sr of smallRegions) {
        smallPixels.set(sr.regionId, []);
      }
      for (let i = 0; i < total; i++) {
        const rId = regionMap[i];
        if (rId >= 0 && smallPixels.has(rId)) {
          smallPixels.get(rId)!.push(i);
        }
      }

      const regionRgba = new Map<number, RgbaColor>();
      for (const [rId, info] of regions.entries()) {
        regionRgba.set(rId, hexToRgba(info.colorHex));
      }

      for (const sr of smallRegions) {
        const pixels = smallPixels.get(sr.regionId);
        if (!pixels || pixels.length === 0) continue;

        const neighborCounts = new Map<number, number>();
        for (const p of pixels) {
          const x = p % width;
          const y = (p - x) / width;
          const neighbors = [
            x + 1 < width ? regionMap[p + 1] : -1,
            x - 1 >= 0 ? regionMap[p - 1] : -1,
            y + 1 < height ? regionMap[p + width] : -1,
            y - 1 >= 0 ? regionMap[p - width] : -1,
          ];
          for (const nr of neighbors) {
            if (nr !== sr.regionId) {
              neighborCounts.set(nr, (neighborCounts.get(nr) || 0) + 1);
            }
          }
        }

        const srCol = regionRgba.get(sr.regionId);
        let bestNeighbor = -1;
        let bestScore = -Infinity;
        for (const [nr, count] of neighborCounts.entries()) {
          let colorAffinity = 0;
          if (nr >= 0 && srCol) {
            const nrCol = regionRgba.get(nr);
            if (nrCol) {
              const d = Math.hypot(srCol.r - nrCol.r, srCol.g - nrCol.g, srCol.b - nrCol.b);
              colorAffinity = d <= 48 ? (1 - d / 48) * 1.5 : -d * 0.008;
            }
          }
          // Prefer merging into another valid region with matching/close color if touching
          const score = count + (nr >= 0 ? 0.5 + colorAffinity : 0);
          if (score > bestScore) {
            bestScore = score;
            bestNeighbor = nr;
          }
        }

        for (const p of pixels) {
          regionMap[p] = bestNeighbor;
        }
        if (bestNeighbor >= 0 && regions.has(bestNeighbor)) {
          const target = regions.get(bestNeighbor)!;
          target.pixelCount += sr.pixelCount;
          target.alphaAreaPx += sr.alphaAreaPx;
          if (smallPixels.has(bestNeighbor)) {
            smallPixels.get(bestNeighbor)!.push(...pixels);
          }
        }
        regions.delete(sr.regionId);
        removedNoiseShapes++;
      }
    }
  }

  // 2b. Absorb razor-thin 1px anti-aliasing bridge slivers (e.g. orange/gold 1x10..21px ribbons
  // trapped along curved purple <-> yellow letter borders in "THE ROASTERY" logo, or 1px gray
  // JPEG collars around flat artwork) while strictly preserving genuine isolated 1px strokes
  // and 2px dark outlines.
  if (options.minAreaPx > 0) {
    const sc = Math.max(1, options.sampleScale ?? 1);
    const maxSliverPx = Math.round(70 * sc * sc);
    const minSliverPx = 2;
    const sliverCandidates = Array.from(regions.values())
      .filter((r) => r.pixelCount >= minSliverPx && r.pixelCount <= maxSliverPx)
      .sort((a, b) => a.pixelCount - b.pixelCount);

    if (sliverCandidates.length > 0) {
      const candSet = new Set(sliverCandidates.map((r) => r.regionId));
      const candPixels = new Map<number, number[]>();
      for (const r of sliverCandidates) candPixels.set(r.regionId, []);
      for (let i = 0; i < total; i++) {
        const rid = regionMap[i];
        if (rid >= 0 && candSet.has(rid)) candPixels.get(rid)!.push(i);
      }

      const regionRgba2b = new Map<number, RgbaColor>();
      for (const [rId, info] of regions.entries()) {
        regionRgba2b.set(rId, hexToRgba(info.colorHex));
      }

      for (const sr of sliverCandidates) {
        const curInfo = regions.get(sr.regionId);
        if (!curInfo) continue;
        const pixels = candPixels.get(sr.regionId);
        if (!pixels || pixels.length === 0) continue;

        let interiorPx = 0;
        let borderEdges = 0;
        const nbCounts = new Map<number, number>();
        for (const p of pixels) {
          const x = p % width;
          const y = (p - x) / width;
          const rN = x + 1 < width ? regionMap[p + 1] : -1;
          const lN = x - 1 >= 0 ? regionMap[p - 1] : -1;
          const dN = y + 1 < height ? regionMap[p + width] : -1;
          const uN = y - 1 >= 0 ? regionMap[p - width] : -1;
          const sameR = rN === sr.regionId;
          const sameL = lN === sr.regionId;
          const sameD = dN === sr.regionId;
          const sameU = uN === sr.regionId;
          if (sameR && sameL && sameD && sameU) {
            interiorPx++;
          } else {
            if (!sameR) { borderEdges++; if (rN >= 0) nbCounts.set(rN, (nbCounts.get(rN) || 0) + 1); }
            if (!sameL) { borderEdges++; if (lN >= 0) nbCounts.set(lN, (nbCounts.get(lN) || 0) + 1); }
            if (!sameD) { borderEdges++; if (dN >= 0) nbCounts.set(dN, (nbCounts.get(dN) || 0) + 1); }
            if (!sameU) { borderEdges++; if (uN >= 0) nbCounts.set(uN, (nbCounts.get(uN) || 0) + 1); }
          }
        }

        if (borderEdges === 0 || nbCounts.size === 0) continue;
        // Must be genuinely razor-thin (1px ribbon): almost zero interior & low area/perimeter ratio
        const interiorRatio = interiorPx / pixels.length;
        const thickness = (pixels.length / (sc * sc)) / (borderEdges / sc);
        if (interiorRatio > 0.12 || thickness > 0.56) continue;

        const srCol = regionRgba2b.get(sr.regionId);
        if (!srCol) continue;

        let maxNeighborPx = 0;
        let closeNeighborId = -1;
        let closeNeighborDist = Infinity;
        let dominantNeighborId = -1;
        let dominantNeighborEdge = -1;
        const distinctBigColorHexes = new Set<string>();
        const touchingLargeIds: number[] = [];

        for (const [nr, eCnt] of nbCounts.entries()) {
          const nInfo = regions.get(nr);
          if (!nInfo) continue;
          if (nInfo.pixelCount > maxNeighborPx) maxNeighborPx = nInfo.pixelCount;
          if (eCnt > dominantNeighborEdge) {
            dominantNeighborEdge = eCnt;
            dominantNeighborId = nr;
          }
          if (nInfo.pixelCount >= pixels.length * 2.5) {
            distinctBigColorHexes.add(nInfo.colorHex);
            touchingLargeIds.push(nr);
          }
          const nCol = regionRgba2b.get(nr);
          if (nCol) {
            const d = Math.hypot(srCol.r - nCol.r, srCol.g - nCol.g, srCol.b - nCol.b);
            if (d < closeNeighborDist) {
              closeNeighborDist = d;
              closeNeighborId = nr;
            }
          }
        }

        // Only merge if trapped beside a much larger region AND either:
        // (a) bridges >= 2 distinct neighboring colors (classic AA seam ribbon), OR
        // (b) is nearly identical in color to an adjacent region (dRGB <= 32).
        // Isolated 1px dark strokes on a single contrasting background stay 100% intact.
        if (maxNeighborPx < pixels.length * 3) continue;
        const isBridgeSliver = distinctBigColorHexes.size >= 2;
        const isNearColorSliver = closeNeighborDist <= 32 && closeNeighborId >= 0;
        if (!isBridgeSliver && !isNearColorSliver) continue;

        // Assign each sliver pixel to its closest touching non-sliver neighbor color so edges
        // stay centered along the true subpixel boundary rather than pulling one side across.
        for (const p of pixels) {
          let target = isNearColorSliver ? closeNeighborId : dominantNeighborId;
          if (isBridgeSliver && touchingLargeIds.length >= 2) {
            const pi = p * 4;
            const pr = data[pi], pg = data[pi + 1], pb = data[pi + 2];
            let bestD = Infinity;
            for (const candNb of touchingLargeIds) {
              const nc = regionRgba2b.get(candNb);
              if (!nc) continue;
              const d = Math.hypot(pr - nc.r, pg - nc.g, pb - nc.b);
              if (d < bestD) {
                bestD = d;
                target = candNb;
              }
            }
          }
          if (target < 0 || !regions.has(target)) target = dominantNeighborId;
          regionMap[p] = target;
          const tInfo = regions.get(target);
          if (tInfo) {
            tInfo.pixelCount++;
            tInfo.alphaAreaPx += 1;
            const tList = candPixels.get(target);
            if (tList) tList.push(p);
          }
        }
        regions.delete(sr.regionId);
        removedNoiseShapes++;
      }
    }
  }

  // Re-validate saddle flags after noise merging so bevel steps stay 100% consistent
  for (let vy = 1; vy < height; vy++) {
    for (let vx = 1; vx < width; vx++) {
      const m = saddleMode[vy * stride + vx];
      if (m === 0) continue;
      const rTL = regionMap[(vy - 1) * width + (vx - 1)];
      const rTR = regionMap[(vy - 1) * width + vx];
      const rBL = regionMap[vy * width + (vx - 1)];
      const rBR = regionMap[vy * width + vx];
      if (m === 1) {
        if (!(rTL >= 0 && rTL === rBR && rTR !== rTL && rBL !== rTL)) {
          saddleMode[vy * stride + vx] = 0;
        }
      } else if (m === 2) {
        if (!(rTR >= 0 && rTR === rBL && rTL !== rTR && rBR !== rTR)) {
          saddleMode[vy * stride + vx] = 0;
        }
      }
    }
  }

  // 3. Extract oriented planar half-edge segments on the quarter-grid (handling diagonal saddle bevels)
  interface GridStep {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
    leftRegion: number;
    rightRegion: number;
    used: boolean;
  }

  const steps: GridStep[] = [];
  const vertexOutMap = new Map<number, number[]>(); // key = (vy*4) * ((width+1)*4) + (vx*4) -> step indices
  const stride4 = stride * 4;
  const vKey = (vx: number, vy: number) =>
    Math.round(vy * 4) * stride4 + Math.round(vx * 4);

  const addCanonicalStep = (
    ax: number,
    ay: number,
    bx: number,
    by: number,
    regLeftWhenAB: number,
    regRightWhenAB: number
  ) => {
    if (regLeftWhenAB === regRightWhenAB) return;
    let x0 = ax,
      y0 = ay,
      x1 = bx,
      y1 = by,
      leftRegion = regLeftWhenAB,
      rightRegion = regRightWhenAB;

    // Canonicalize direction so leftRegion > rightRegion
    if (leftRegion < rightRegion) {
      x0 = bx;
      y0 = by;
      x1 = ax;
      y1 = ay;
      leftRegion = regRightWhenAB;
      rightRegion = regLeftWhenAB;
    }

    const idx = steps.length;
    steps.push({ x0, y0, x1, y1, leftRegion, rightRegion, used: false });
    const k0 = vKey(x0, y0);
    const k1 = vKey(x1, y1);
    if (!vertexOutMap.has(k0)) vertexOutMap.set(k0, []);
    if (!vertexOutMap.has(k1)) vertexOutMap.set(k1, []);
    vertexOutMap.get(k0)!.push(idx);
    vertexOutMap.get(k1)!.push(idx);
  };

  // Horizontal grid edges (trimmed by 0.25 at resolved saddle endpoints)
  for (let y = 0; y <= height; y++) {
    for (let x = 0; x < width; x++) {
      const topReg = y > 0 ? regionMap[(y - 1) * width + x] : -1;
      const botReg = y < height ? regionMap[y * width + x] : -1;
      if (topReg === botReg) continue;
      const ax = saddleMode[y * stride + x] !== 0 ? x + 0.25 : x;
      const bx = saddleMode[y * stride + (x + 1)] !== 0 ? x + 0.75 : x + 1;
      addCanonicalStep(ax, y, bx, y, topReg, botReg);
    }
  }

  // Vertical grid edges (trimmed by 0.25 at resolved saddle endpoints)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x <= width; x++) {
      const leftPixReg = x > 0 ? regionMap[y * width + (x - 1)] : -1;
      const rightPixReg = x < width ? regionMap[y * width + x] : -1;
      if (leftPixReg === rightPixReg) continue;
      const ay = saddleMode[y * stride + x] !== 0 ? y + 0.25 : y;
      const by = saddleMode[(y + 1) * stride + x] !== 0 ? y + 0.75 : y + 1;
      addCanonicalStep(x, ay, x, by, rightPixReg, leftPixReg);
    }
  }

  // Diagonal saddle bevel steps separating the bridged stroke from each opposing side
  for (let vy = 1; vy < height; vy++) {
    for (let vx = 1; vx < width; vx++) {
      const m = saddleMode[vy * stride + vx];
      if (m === 0) continue;
      const rTL = regionMap[(vy - 1) * width + (vx - 1)];
      const rTR = regionMap[(vy - 1) * width + vx];
      const rBL = regionMap[vy * width + (vx - 1)];
      const rBR = regionMap[vy * width + vx];
      if (m === 1) {
        // TL-BR bridged: upper-right bevel (vx, vy-0.25) -> (vx+0.25, vy) has rTR on left, rTL on right
        addCanonicalStep(vx, vy - 0.25, vx + 0.25, vy, rTR, rTL);
        // lower-left bevel (vx-0.25, vy) -> (vx, vy+0.25) has rBR on left, rBL on right
        addCanonicalStep(vx - 0.25, vy, vx, vy + 0.25, rBR, rBL);
      } else {
        // TR-BL bridged: upper-left bevel (vx-0.25, vy) -> (vx, vy-0.25) has rTL on left, rTR on right
        addCanonicalStep(vx - 0.25, vy, vx, vy - 0.25, rTL, rTR);
        // lower-right bevel (vx, vy+0.25) -> (vx+0.25, vy) has rBL on left, rBR on right
        addCanonicalStep(vx, vy + 0.25, vx + 0.25, vy, rBL, rBR);
      }
    }
  }

  // Identify topological junction vertices: any vertex whose incident step count !== 2
  // OR where incident steps don't share the exact same (leftRegion, rightRegion) pair.
  const isJunction = new Set<number>();
  for (const [vk, inc] of vertexOutMap.entries()) {
    if (inc.length !== 2) {
      isJunction.add(vk);
    } else {
      const s0 = steps[inc[0]];
      const s1 = steps[inc[1]];
      if (s0.leftRegion !== s1.leftRegion || s0.rightRegion !== s1.rightRegion) {
        isJunction.add(vk);
      }
    }
  }

  // 4. Trace maximal PlanarEdge chains between junctions (or closed loops)
  const edges: PlanarEdge[] = [];

  const traceChainFrom = (startStepIdx: number, reverseStart: boolean) => {
    const startStep = steps[startStepIdx];
    const leftR = startStep.leftRegion;
    const rightR = startStep.rightRegion;

    const pts: Point2D[] = [];
    let currStepIdx = startStepIdx;
    let goingForward = !reverseStart;

    if (goingForward) {
      pts.push({ x: startStep.x0, y: startStep.y0 });
    } else {
      pts.push({ x: startStep.x1, y: startStep.y1 });
    }

    let safety = steps.length + 5;
    while (safety-- > 0) {
      const st = steps[currStepIdx];
      st.used = true;
      const nextX = goingForward ? st.x1 : st.x0;
      const nextY = goingForward ? st.y1 : st.y0;
      pts.push({ x: nextX, y: nextY });

      const nextVk = vKey(nextX, nextY);
      if (isJunction.has(nextVk)) {
        break;
      }

      // Check if we returned to start point on a closed loop
      if (nextX === pts[0].x && nextY === pts[0].y && pts.length > 2) {
        break;
      }

      const inc = vertexOutMap.get(nextVk) || [];
      let foundNext = -1;
      let foundForward = true;

      for (const candIdx of inc) {
        if (candIdx === currStepIdx) continue;
        const cand = steps[candIdx];
        if (cand.used) continue;
        if (cand.leftRegion !== leftR || cand.rightRegion !== rightR) continue;
        if (cand.x0 === nextX && cand.y0 === nextY) {
          foundNext = candIdx;
          foundForward = true;
          break;
        }
        if (cand.x1 === nextX && cand.y1 === nextY) {
          foundNext = candIdx;
          foundForward = false;
          break;
        }
      }

      if (foundNext === -1) break;
      currStepIdx = foundNext;
      goingForward = foundForward;
    }

    // If reverseStart was true, we walked backward along the canonical edge,
    // so reversing once restores canonical (leftRegion, rightRegion) orientation.
    const finalPts = reverseStart ? [...pts].reverse() : pts;

    const isClosedLoop =
      finalPts.length > 3 &&
      finalPts[0].x === finalPts[finalPts.length - 1].x &&
      finalPts[0].y === finalPts[finalPts.length - 1].y;

    const leftHex = regions.get(leftR)?.colorHex ?? null;
    const rightHex = regions.get(rightR)?.colorHex ?? null;
    const avgGapColorHex =
      leftHex && rightHex ? averageHexColors(leftHex, rightHex) : null;

    edges.push({
      id: edges.length,
      leftRegion: leftR,
      rightRegion: rightR,
      startVertex: finalPts[0],
      endVertex: finalPts[finalPts.length - 1],
      rawPoints: finalPts,
      simplifiedPoints: finalPts,
      cornerIndices: [],
      segments: [],
      isClosedLoop,
      avgGapColorHex,
    });
  };

  // First pass: trace chains starting from junction vertices
  for (let i = 0; i < steps.length; i++) {
    if (steps[i].used) continue;
    const k0 = vKey(steps[i].x0, steps[i].y0);
    const k1 = vKey(steps[i].x1, steps[i].y1);
    if (isJunction.has(k0)) {
      traceChainFrom(i, false);
    } else if (isJunction.has(k1)) {
      traceChainFrom(i, true);
    }
  }

  // Second pass: trace remaining isolated closed loops
  for (let i = 0; i < steps.length; i++) {
    if (!steps[i].used) {
      traceChainFrom(i, false);
    }
  }

  // 5A) Compute 32-bit RGBA sub-pixel boundary rings (immutable topology artifact for Stage 3 cache)
  const edgeColors = edges.map((edge) => ({
    left: regions.get(edge.leftRegion)
      ? hexToRgba(regions.get(edge.leftRegion)!.colorHex)
      : { r: 0, g: 0, b: 0, a: 0 },
    right: regions.get(edge.rightRegion)
      ? hexToRgba(regions.get(edge.rightRegion)!.colorHex)
      : { r: 0, g: 0, b: 0, a: 0 },
  }));

  const edgeAaRings: Point2D[][] = edges.map((edge, idx) =>
    options.subpixelPrecision
      ? computeSubpixelAaRing(
          edge.rawPoints,
          edge.isClosedLoop,
          data,
          width,
          height,
          edgeColors[idx].left,
          edgeColors[idx].right,
          regionMap,
          edge.leftRegion,
          edge.rightRegion,
          validGuidance
        )
      : edge.rawPoints.map((p) => ({ ...p }))
  );

  return {
    width,
    height,
    sampleScale,
    subpixelPrecision: options.subpixelPrecision,
    regions,
    edges,
    edgeAaRings,
    removedNoiseShapes,
    vertexCount: isJunction.size,
    ...(validGuidance ? { guidanceMaps: validGuidance } : {}),
  };
}

/**
 * Stage 4: Runs Taubin smoothing, junction refinement, corner detection,
 * adaptive simplification, and 5-primitive curve fitting on cached Stage 3 topology.
 */
export function fitPlanarCurves(
  topology: PlanarTopologyData,
  options: {
    cornerThresholdDeg: number;
    curveErrorTolerance: number;
    allowedCurves: Record<CurvePrimitiveType, boolean>;
    pathOptimization?: PathOptimizationLevel;
    guidanceMaps?: MlGuidanceMaps | null;
  }
): PlanarGraphData {
  const { width, sampleScale, subpixelPrecision, removedNoiseShapes, vertexCount } =
    topology;
  const height = topology.height ?? 0;
  const validGuidance =
    options.guidanceMaps !== undefined
      ? normalizeMlGuidanceMaps(options.guidanceMaps)
      : normalizeMlGuidanceMaps(topology.guidanceMaps);
  const cornerGuidance =
    validGuidance?.cornerProb && height > 0
      ? {
          plane: validGuidance.cornerProb,
          mapW: validGuidance.width,
          mapH: validGuidance.height,
          dstW: width,
          dstH: height,
        }
      : undefined;

  const pathOpt = options.pathOptimization ?? 'balanced';
  const optMult =
    pathOpt === 'minimal' ? 0.72 : pathOpt === 'aggressive' ? 1.38 : 1.0;
  const effectiveTol = Math.max(0.15, options.curveErrorTolerance * optMult);

  // Clone regions and edges so Stage 3 cache remains strictly immutable
  const regions = new Map<number, RegionInfo>();
  for (const [k, v] of topology.regions.entries()) {
    regions.set(k, { ...v, interiorPoint: { ...v.interiorPoint } });
  }
  const edges: PlanarEdge[] = topology.edges.map((e) => ({
    ...e,
    startVertex: { ...e.startVertex },
    endVertex: { ...e.endVertex },
    rawPoints: e.rawPoints,
    simplifiedPoints: e.rawPoints.map((p) => ({ ...p })),
    cornerIndices: [],
    segments: [],
  }));

  let sharpCorners = 0;
  let smoothNodes = 0;

  const edgeSubpixelPts: Point2D[][] = edges.map((edge, idx) =>
    subpixelPrecision
      ? taubinSmoothRing(
          topology.edgeAaRings[idx],
          edge.isClosedLoop,
          options.cornerThresholdDeg,
          sampleScale,
          cornerGuidance
        )
      : topology.edgeAaRings[idx].map((p) => ({ ...p }))
  );

  if (subpixelPrecision) {
    refineSharedJunctions(edges, edgeSubpixelPts, width);
  }

  for (let idx = 0; idx < edges.length; idx++) {
    const edge = edges[idx];
    const subpixelPts = edgeSubpixelPts[idx];

    const corners = addStraightRunCorners(
      topology.edgeAaRings[idx],
      subpixelPts,
      detectCorners(
        subpixelPts,
        edge.isClosedLoop,
        options.cornerThresholdDeg,
        sampleScale,
        cornerGuidance
      ),
      edge.isClosedLoop,
      sampleScale
    );

    if (edge.isClosedLoop && corners.length === 2) {
      snapTwoCornerTipApexes(subpixelPts, corners);
    }

    refineCornerIntersections(subpixelPts, corners, edge.isClosedLoop);

    const {
      points: simpPts,
      cornerIndices,
      spanSubSlices,
      spanIdxMaps,
    } = simplifyBetweenCorners(
      subpixelPts,
      corners,
      edge.isClosedLoop,
      effectiveTol
    );

    const fitResult = fitCurvesToChain(
      simpPts,
      cornerIndices,
      edge.isClosedLoop,
      options.allowedCurves,
      effectiveTol,
      spanSubSlices,
      spanIdxMaps
    );

    edge.simplifiedPoints = fitResult.simplifiedPoints;
    edge.cornerIndices = fitResult.cornerIndices;
    edge.segments =
      pathOpt === 'aggressive'
        ? mergeCollinearLineSegments(fitResult.segments)
        : fitResult.segments;
    const uniqueVertexCount = edge.isClosedLoop
      ? Math.max(0, edge.simplifiedPoints.length - 1)
      : edge.simplifiedPoints.length;
    sharpCorners += edge.cornerIndices.length;
    smoothNodes += Math.max(0, uniqueVertexCount - edge.cornerIndices.length);
  }

  // 6. Assemble directed edge references per region into closed PlanarLoops
  const regionEdgeRefs = new Map<
    number,
    Array<{ edgeId: number; reversed: boolean; start: Point2D; end: Point2D }>
  >();

  for (const edge of edges) {
    if (edge.leftRegion >= 0) {
      if (!regionEdgeRefs.has(edge.leftRegion)) {
        regionEdgeRefs.set(edge.leftRegion, []);
      }
      regionEdgeRefs.get(edge.leftRegion)!.push({
        edgeId: edge.id,
        reversed: false,
        start: edge.startVertex,
        end: edge.endVertex,
      });
    }
    if (edge.rightRegion >= 0) {
      if (!regionEdgeRefs.has(edge.rightRegion)) {
        regionEdgeRefs.set(edge.rightRegion, []);
      }
      regionEdgeRefs.get(edge.rightRegion)!.push({
        edgeId: edge.id,
        reversed: true,
        start: edge.endVertex,
        end: edge.startVertex,
      });
    }
  }

  const loopsByRegion = new Map<number, PlanarLoop[]>();
  const ptKey = (p: Point2D) => `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`;

  for (const [rId, refs] of regionEdgeRefs.entries()) {
    const used = new Array(refs.length).fill(false);
    const loops: PlanarLoop[] = [];

    for (let i = 0; i < refs.length; i++) {
      if (used[i]) continue;
      const loopRefs: Array<{ edgeId: number; reversed: boolean }> = [];
      let currIdx = i;

      while (currIdx !== -1 && !used[currIdx]) {
        used[currIdx] = true;
        const ref = refs[currIdx];
        loopRefs.push({ edgeId: ref.edgeId, reversed: ref.reversed });

        const endK = ptKey(ref.end);
        const startLoopK = ptKey(refs[i].start);
        if (endK === startLoopK && loopRefs.length >= 1) {
          if (loopRefs.length === 1 && !edges[ref.edgeId].isClosedLoop) {
            // keep searching
          } else {
            break;
          }
        }

        const candidates: number[] = [];
        for (let j = 0; j < refs.length; j++) {
          if (!used[j] && ptKey(refs[j].start) === endK) {
            candidates.push(j);
          }
        }

        let nextIdx = -1;
        if (candidates.length === 1) {
          nextIdx = candidates[0];
        } else if (candidates.length > 1) {
          const inEdge = edges[ref.edgeId];
          const inPts = ref.reversed
            ? [...inEdge.rawPoints].reverse()
            : inEdge.rawPoints;
          const prevPt = inPts[Math.max(0, inPts.length - 2)];
          const currPt = inPts[inPts.length - 1];
          const inAngle = Math.atan2(currPt.y - prevPt.y, currPt.x - prevPt.x);

          let bestTurn = Infinity;
          for (const candIdx of candidates) {
            const candRef = refs[candIdx];
            const outEdge = edges[candRef.edgeId];
            const outPts = candRef.reversed
              ? [...outEdge.rawPoints].reverse()
              : outEdge.rawPoints;
            const nxtPt = outPts[Math.min(outPts.length - 1, 1)];
            const outAngle = Math.atan2(nxtPt.y - currPt.y, nxtPt.x - currPt.x);
            let delta = (outAngle - (inAngle + Math.PI)) % (Math.PI * 2);
            if (delta <= 0) delta += Math.PI * 2;
            if (delta < bestTurn) {
              bestTurn = delta;
              nextIdx = candIdx;
            }
          }
        }
        currIdx = nextIdx;
      }

      if (loopRefs.length > 0) {
        const { areaSigned, bbox } = computeLoopMetrics(loopRefs, edges);
        loops.push({ edgeRefs: loopRefs, areaSigned, bbox });
      }
    }

    loopsByRegion.set(rId, loops);
  }

  return {
    regions,
    edges,
    loopsByRegion,
    removedNoiseShapes,
    vertexCount,
    sharpCorners,
    smoothNodes,
  };
}

function mergeCollinearLineSegments(segs: CurveSegment[]): CurveSegment[] {
  if (segs.length < 2) return segs;
  const out: CurveSegment[] = [];
  for (const seg of segs) {
    const prev = out[out.length - 1];
    if (prev && prev.type === 'line' && seg.type === 'line') {
      const dx1 = prev.p1.x - prev.p0.x;
      const dy1 = prev.p1.y - prev.p0.y;
      const dx2 = seg.p1.x - seg.p0.x;
      const dy2 = seg.p1.y - seg.p0.y;
      const m1 = Math.hypot(dx1, dy1);
      const m2 = Math.hypot(dx2, dy2);
      if (m1 > 1e-4 && m2 > 1e-4) {
        const cos = (dx1 * dx2 + dy1 * dy2) / (m1 * m2);
        if (cos > 0.9994) {
          // < 2 degrees collinear deviation
          out[out.length - 1] = { type: 'line', p0: prev.p0, p1: seg.p1 };
          continue;
        }
      }
    }
    out.push(seg);
  }
  return out;
}

/**
 * Convenience single-call wrapper combining Stage 3 topology + Stage 4 curve fitting.
 */
export function buildPlanarGraph(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  labelMap: Int32Array,
  alphaMap: Float32Array,
  paletteHexes: string[],
  options: {
    minAreaPx: number;
    subpixelPrecision: boolean;
    cornerThresholdDeg: number;
    curveErrorTolerance: number;
    allowedCurves: Record<CurvePrimitiveType, boolean>;
    pathOptimization?: PathOptimizationLevel;
    sampleScale?: number;
  }
): PlanarGraphData {
  const topology = extractPlanarTopology(
    data,
    width,
    height,
    labelMap,
    alphaMap,
    paletteHexes,
    {
      minAreaPx: options.minAreaPx,
      subpixelPrecision: options.subpixelPrecision,
      sampleScale: options.sampleScale,
    }
  );
  return fitPlanarCurves(topology, {
    cornerThresholdDeg: options.cornerThresholdDeg,
    curveErrorTolerance: options.curveErrorTolerance,
    allowedCurves: options.allowedCurves,
    pathOptimization: options.pathOptimization,
  });
}

function computeSubpixelAaRing(
  raw: Point2D[],
  isClosed: boolean,
  data: Uint8ClampedArray,
  width: number,
  height: number,
  leftColor: RgbaColor,
  rightColor: RgbaColor,
  regionMap: Int32Array,
  leftRegion: number,
  rightRegion: number,
  guidanceMaps?: MlGuidanceMaps | null
): Point2D[] {
  const n = raw.length;
  const ringLen = isClosed ? n - 1 : n;
  if (n < 3 || ringLen < 3) {
    return raw.slice(0, Math.max(0, ringLen)).map((p) => ({ ...p }));
  }

  // Exact perpendicular edge-wall 32-bit RGBA anti-aliasing coverage placement
  const stepCount = isClosed ? ringLen : ringLen - 1;
  const wallShiftX = new Float64Array(stepCount);
  const wallShiftY = new Float64Array(stepCount);
  const wallMidX = new Float64Array(stepCount);
  const wallMidY = new Float64Array(stepCount);
  const wallDx = new Int8Array(stepCount);
  const wallDy = new Int8Array(stepCount);
  const wallHoriz = new Uint8Array(stepCount);
  const wallAxisAligned = new Uint8Array(stepCount);

  const isAlphaBoundary = leftColor.a === 0 || rightColor.a === 0;

  const sampleLocalInteriorColor = (
    mx: number,
    my: number,
    dirX: number,
    dirY: number,
    targetRegion: number,
    fallback: RgbaColor
  ): RgbaColor => {
    if (targetRegion < 0) return fallback;
    for (const dist of [1.8, 2.6]) {
      const sx = Math.floor(mx + dirX * dist);
      const sy = Math.floor(my + dirY * dist);
      if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
      const pIdx = sy * width + sx;
      if (regionMap[pIdx] !== targetRegion) continue;
      const dIdx = pIdx * 4;
      if (data[dIdx + 3] < 225) continue;
      return {
        r: data[dIdx],
        g: data[dIdx + 1],
        b: data[dIdx + 2],
        a: data[dIdx + 3],
      };
    }
    return fallback;
  };

  const projectPixelT = (
    px: number,
    py: number,
    lCol: RgbaColor,
    dR: number,
    dG: number,
    dB: number,
    rgbLenSq: number,
    fallbackT: number
  ): number => {
    if (px < 0 || px >= width || py < 0 || py >= height) return fallbackT;
    const idx = (py * width + px) * 4;
    if (data[idx + 3] < 24) return lCol.a === 0 ? 0 : 1;
    const r = data[idx];
    const g = data[idx + 1];
    const b = data[idx + 2];
    const rawT = ((r - lCol.r) * dR + (g - lCol.g) * dG + (b - lCol.b) * dB) / rgbLenSq;
    const t = Math.max(0, Math.min(1, rawT));
    const perpDist = Math.hypot(
      r - (lCol.r + t * dR),
      g - (lCol.g + t * dG),
      b - (lCol.b + t * dB)
    );
    // Ignore unrelated 3rd-region colors at T-junction corners
    if (perpDist > 42) return fallbackT;
    return t;
  };

  for (let k = 0; k < stepCount; k++) {
    const a = raw[k];
    const b = raw[(k + 1) % ringLen];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 0.1) continue;
    const ux = dx / len;
    const uy = dy / len;
    // Left normal in screen coords (+X right, +Y down)
    const nx = uy;
    const ny = -ux;
    const isAxis = Math.abs(dx) < 1e-4 || Math.abs(dy) < 1e-4;
    wallAxisAligned[k] = isAxis ? 1 : 0;
    wallHoriz[k] = Math.abs(ux) > Math.abs(uy) ? 1 : 0;
    wallDx[k] = Math.sign(dx);
    wallDy[k] = Math.sign(dy);

    const mx = (a.x + b.x) * 0.5;
    const my = (a.y + b.y) * 0.5;
    wallMidX[k] = mx;
    wallMidY[k] = my;

    if (!isAxis) {
      // Diagonal bevel step already sits at sub-pixel 45deg bridge center
      continue;
    }

    const lx = Math.floor(mx + nx * 0.5);
    const ly = Math.floor(my + ny * 0.5);
    const rx = Math.floor(mx - nx * 0.5);
    const ry = Math.floor(my - ny * 0.5);

    let shift = 0; // signed shift toward -normal (right side)
    if (isAlphaBoundary) {
      const aL =
        lx >= 0 && lx < width && ly >= 0 && ly < height
          ? data[(ly * width + lx) * 4 + 3] / 255
          : 0;
      const aR =
        rx >= 0 && rx < width && ry >= 0 && ry < height
          ? data[(ry * width + rx) * 4 + 3] / 255
          : 0;
      const rawShift = rightColor.a === 0 ? aL + aR - 1.0 : -(aL + aR - 1.0);
      shift = Math.max(-0.48, Math.min(0.48, rawShift));
    } else {
      const lCol = sampleLocalInteriorColor(mx, my, nx, ny, leftRegion, leftColor);
      const rCol = sampleLocalInteriorColor(mx, my, -nx, -ny, rightRegion, rightColor);
      const dR = rCol.r - lCol.r;
      const dG = rCol.g - lCol.g;
      const dB = rCol.b - lCol.b;
      const rgbLenSq = dR * dR + dG * dG + dB * dB;
      if (rgbLenSq > 64) {
        const tL = projectPixelT(lx, ly, lCol, dR, dG, dB, rgbLenSq, 0);
        const tR = projectPixelT(rx, ry, lCol, dR, dG, dB, rgbLenSq, 1);
        shift = Math.max(-0.48, Math.min(0.48, (1 - tR) - tL));
      }
    }

    const regionAt = (x: number, y: number) =>
      x >= 0 && x < width && y >= 0 && y < height ? regionMap[y * width + x] : -1;
    if (shift > 0 && rightRegion >= 0 &&
        regionAt(Math.floor(mx - nx * 1.5), Math.floor(my - ny * 1.5)) !== rightRegion) shift *= 0.5;
    if (shift < 0 && leftRegion >= 0 &&
        regionAt(Math.floor(mx + nx * 1.5), Math.floor(my + ny * 1.5)) !== leftRegion) shift *= 0.5;
    if (guidanceMaps?.edgeProb) {
      const pEdge = sampleGuidanceBilinear(
        guidanceMaps.edgeProb,
        guidanceMaps.width,
        guidanceMaps.height,
        mx,
        my,
        width,
        height
      );
      shift *= 0.75 + 0.5 * pEdge;
    }
    wallShiftX[k] = -nx * shift;
    wallShiftY[k] = -ny * shift;
  }

  const aaRing: Point2D[] = [];
  for (let idx = 0; idx < ringLen; idx++) {
    const p = raw[idx];
    if (!isClosed && (idx === 0 || idx === ringLen - 1)) {
      aaRing.push({ x: p.x, y: p.y });
      continue;
    }
    const prevK = (idx - 1 + stepCount) % stepCount;
    const nextK = idx % stepCount;

    if (!wallAxisAligned[prevK] || !wallAxisAligned[nextK] || wallHoriz[prevK] === wallHoriz[nextK]) {
      aaRing.push({
        x: p.x + 0.5 * (wallShiftX[prevK] + wallShiftX[nextK]),
        y: p.y + 0.5 * (wallShiftY[prevK] + wallShiftY[nextK]),
      });
      continue;
    }

    // Distinguish monotonic 1px diagonal staircase turns from true >=2x2 axis-aligned corners or 1px U-turn caps
    const hasPrev2 = isClosed || idx >= 2;
    const hasNext2 = isClosed || idx <= ringLen - 3;
    const prev2K = (prevK - 1 + stepCount) % stepCount;
    const next2K = (nextK + 1) % stepCount;

    const isStraightArmCorner =
      hasPrev2 &&
      hasNext2 &&
      wallAxisAligned[prev2K] &&
      wallAxisAligned[next2K] &&
      wallHoriz[prev2K] === wallHoriz[prevK] &&
      wallHoriz[next2K] === wallHoriz[nextK];

    const isHairlineUTurn =
      (hasPrev2 && wallDx[prev2K] * wallDx[nextK] + wallDy[prev2K] * wallDy[nextK] < 0) ||
      (hasNext2 && wallDx[prevK] * wallDx[next2K] + wallDy[prevK] * wallDy[next2K] < 0);

    const continuesStaircase =
      (hasPrev2 && wallDx[prev2K] * wallDx[nextK] + wallDy[prev2K] * wallDy[nextK] > 0) ||
      (hasNext2 && wallDx[prevK] * wallDx[next2K] + wallDy[prevK] * wallDy[next2K] > 0);

    if (!isStraightArmCorner && !isHairlineUTurn && continuesStaircase) {
      // Midpoint of the two shifted wall centers eliminates convex-corner diagonal overshoot on smooth arcs
      aaRing.push({
        x: 0.5 * (wallMidX[prevK] + wallShiftX[prevK] + wallMidX[nextK] + wallShiftX[nextK]),
        y: 0.5 * (wallMidY[prevK] + wallShiftY[prevK] + wallMidY[nextK] + wallShiftY[nextK]),
      });
    } else {
      // Orthogonal corner / cap intersection: horizontal wall supplies Y, vertical wall supplies X
      aaRing.push({
        x: p.x + wallShiftX[prevK] + wallShiftX[nextK],
        y: p.y + wallShiftY[prevK] + wallShiftY[nextK],
      });
    }
  }

  return aaRing;
}

function fitLinePca(pts: Point2D[]): {
  mx: number;
  my: number;
  ux: number;
  uy: number;
  maxPerp: number;
} | null {
  if (pts.length < 2) return null;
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
  const ux = Math.cos(angle);
  const uy = Math.sin(angle);
  let maxPerp = 0;
  for (const p of pts) {
    const dx = p.x - mx;
    const dy = p.y - my;
    maxPerp = Math.max(maxPerp, Math.abs(-dx * uy + dy * ux));
  }
  return { mx, my, ux, uy, maxPerp };
}

function refineSharedJunctions(
  edges: PlanarEdge[],
  edgeAaRings: Point2D[][],
  width: number
): void {
  const stride4 = (width + 1) * 4;
  const vKey = (vx: number, vy: number) =>
    Math.round(vy * 4) * stride4 + Math.round(vx * 4);

  interface JunctionInc {
    edgeIdx: number;
    atStart: boolean;
  }
  const byVertex = new Map<number, JunctionInc[]>();

  for (let i = 0; i < edges.length; i++) {
    const edge = edges[i];
    if (edge.isClosedLoop || edgeAaRings[i].length < 2) continue;
    const k0 = vKey(edge.startVertex.x, edge.startVertex.y);
    const k1 = vKey(edge.endVertex.x, edge.endVertex.y);
    if (!byVertex.has(k0)) byVertex.set(k0, []);
    if (!byVertex.has(k1)) byVertex.set(k1, []);
    byVertex.get(k0)!.push({ edgeIdx: i, atStart: true });
    byVertex.get(k1)!.push({ edgeIdx: i, atStart: false });
  }

  for (const incidents of byVertex.values()) {
    if (incidents.length < 3) continue;
    const first = incidents[0];
    const rawV = first.atStart
      ? edges[first.edgeIdx].startVertex
      : edges[first.edgeIdx].endVertex;
    const vx = rawV.x;
    const vy = rawV.y;

    interface ArmInfo {
      inc: JunctionInc;
      armPts: Point2D[];
      ux: number;
      uy: number;
      isShort: boolean;
      farAnchor: Point2D | null;
    }
    const arms: ArmInfo[] = [];

    for (const inc of incidents) {
      const ring = edgeAaRings[inc.edgeIdx];
      if (ring.length < 2) continue;
      const armPts: Point2D[] = [];
      let baseUx = 0;
      let baseUy = 0;
      let hasBaseDir = false;

      const maxSteps = Math.min(9, ring.length - 1);
      for (let step = 1; step <= maxSteps; step++) {
        const pt = inc.atStart ? ring[step] : ring[ring.length - 1 - step];
        const dx = pt.x - vx;
        const dy = pt.y - vy;
        const dist = Math.hypot(dx, dy);
        if (dist > 9.5) break;
        if (!hasBaseDir && dist >= 2.2) {
          baseUx = dx / dist;
          baseUy = dy / dist;
          hasBaseDir = true;
        } else if (hasBaseDir && armPts.length >= 2) {
          const prev = armPts[armPts.length - 1];
          const sdx = pt.x - prev.x;
          const sdy = pt.y - prev.y;
          const sLen = Math.hypot(sdx, sdy);
          if (sLen > 0.2 && (sdx / sLen) * baseUx + (sdy / sLen) * baseUy < 0.45) {
            break;
          }
        }
        armPts.push(pt);
      }

      if (armPts.length < 1) continue;
      const refPt = armPts[Math.min(armPts.length - 1, ring.length < 4 ? 0 : 3)];
      const dx = refPt.x - vx;
      const dy = refPt.y - vy;
      const d = Math.hypot(dx, dy);
      if (d < 0.5) continue;
      const farAnchor = ring.length <= 3 ? (inc.atStart ? ring[1] : ring[ring.length - 2]) : null;
      arms.push({
        inc,
        armPts,
        ux: dx / d,
        uy: dy / d,
        isShort: ring.length < 4 || armPts.length < 3,
        farAnchor,
      });
    }

    if (arms.length < 2) continue;

    type ThroughCurve =
      | { kind: 'line'; mx: number; my: number; ux: number; uy: number; score: number }
      | { kind: 'circle'; cx: number; cy: number; r: number; score: number };

    let bestThrough: ThroughCurve | null = null;
    let bestPair: [number, number] | null = null;

    for (let i = 0; i < arms.length; i++) {
      for (let j = i + 1; j < arms.length; j++) {
        const dot = arms[i].ux * arms[j].ux + arms[i].uy * arms[j].uy;
        if (dot > -0.55) continue;

        if (arms[i].isShort || arms[j].isShort) {
          // Allow a short 1-2px arm only when paired with a strong straight partner
          const longArm = arms[i].isShort ? arms[j] : arms[i];
          const shortArm = arms[i].isShort ? arms[i] : arms[j];
          if (longArm.isShort || longArm.armPts.length < 4 || dot > -0.85) continue;
          const longLine = fitLinePca(longArm.armPts);
          if (!longLine || longLine.maxPerp > 0.16) continue;
          const anchor = shortArm.armPts[0];
          const perp = Math.abs(-(anchor.x - longLine.mx) * longLine.uy + (anchor.y - longLine.my) * longLine.ux);
          if (perp <= 0.28) {
            const score = dot - 0.2;
            if (!bestThrough || score < bestThrough.score) {
              bestThrough = {
                kind: 'line',
                mx: longLine.mx,
                my: longLine.my,
                ux: longLine.ux,
                uy: longLine.uy,
                score,
              };
              bestPair = [i, j];
            }
          }
          continue;
        }

        const combined = [...arms[i].armPts.slice().reverse(), ...arms[j].armPts];
        const lineFit = fitLinePca(combined);
        if (lineFit && lineFit.maxPerp <= 0.22) {
          const score = dot - 0.3;
          if (!bestThrough || score < bestThrough.score) {
            bestThrough = {
              kind: 'line',
              mx: lineFit.mx,
              my: lineFit.my,
              ux: lineFit.ux,
              uy: lineFit.uy,
              score,
            };
            bestPair = [i, j];
          }
          continue;
        }

        const innerCombined = [
          ...arms[i].armPts.slice(0, 6).reverse(),
          ...arms[j].armPts.slice(0, 6),
        ];
        for (const samplePts of [combined, innerCombined]) {
          if (samplePts.length < 5) continue;
          const circ = fitCircleLeastSquares(samplePts);
          if (circ && circ.r >= 4 && circ.r <= 800 && circ.maxErr <= 0.34) {
            // Confirm points stay on one consistent arc around (cx, cy) without S-inflection
            const radialCheck = Math.hypot(vx - circ.cx, vy - circ.cy);
            if (Math.abs(radialCheck - circ.r) <= 0.90) {
              const score = dot + circ.maxErr * 0.2;
              if (!bestThrough || score < bestThrough.score) {
                bestThrough = {
                  kind: 'circle',
                  cx: circ.cx,
                  cy: circ.cy,
                  r: circ.r,
                  score,
                };
                bestPair = [i, j];
              }
              break;
            }
          }
        }
      }
    }

    let refined: Point2D | null = null;

    if (bestThrough && bestPair) {
      // Try intersecting a stem arm against the smooth through-curve
      for (let k = 0; k < arms.length; k++) {
        if (k === bestPair[0] || k === bestPair[1]) continue;
        if (arms[k].armPts.length < 2) continue;
        const stemPts = arms[k].armPts.slice(0, 5);
        const stemLine = fitLinePca(stemPts);
        if (!stemLine || stemLine.maxPerp > 0.35) continue;

        if (bestThrough.kind === 'line') {
          const det =
            bestThrough.ux * stemLine.uy - bestThrough.uy * stemLine.ux;
          if (Math.abs(det) >= 0.25) {
            const dx = stemLine.mx - bestThrough.mx;
            const dy = stemLine.my - bestThrough.my;
            const s = (dx * stemLine.uy - dy * stemLine.ux) / det;
            const cand = {
              x: bestThrough.mx + s * bestThrough.ux,
              y: bestThrough.my + s * bestThrough.uy,
            };
            if (Math.hypot(cand.x - vx, cand.y - vy) <= 0.85) {
              refined = cand;
              break;
            }
          }
        } else {
          const ox = stemLine.mx - bestThrough.cx;
          const oy = stemLine.my - bestThrough.cy;
          const b = ox * stemLine.ux + oy * stemLine.uy;
          const c = ox * ox + oy * oy - bestThrough.r * bestThrough.r;
          const disc = b * b - c;
          if (disc >= 0) {
            const sq = Math.sqrt(disc);
            const t1 = -b - sq;
            const t2 = -b + sq;
            const p1 = {
              x: stemLine.mx + t1 * stemLine.ux,
              y: stemLine.my + t1 * stemLine.uy,
            };
            const p2 = {
              x: stemLine.mx + t2 * stemLine.ux,
              y: stemLine.my + t2 * stemLine.uy,
            };
            const d1 = Math.hypot(p1.x - vx, p1.y - vy);
            const d2 = Math.hypot(p2.x - vx, p2.y - vy);
            const cand = d1 <= d2 ? p1 : p2;
            if (Math.min(d1, d2) <= 0.85) {
              refined = cand;
              break;
            }
          }
        }
      }

      // Orthogonal projection fallback onto the through-curve
      if (!refined) {
        if (bestThrough.kind === 'line') {
          const proj =
            (vx - bestThrough.mx) * bestThrough.ux +
            (vy - bestThrough.my) * bestThrough.uy;
          const cand = {
            x: bestThrough.mx + proj * bestThrough.ux,
            y: bestThrough.my + proj * bestThrough.uy,
          };
          if (Math.hypot(cand.x - vx, cand.y - vy) <= 0.80) {
            refined = cand;
          }
        } else {
          const dx = vx - bestThrough.cx;
          const dy = vy - bestThrough.cy;
          const dist = Math.hypot(dx, dy);
          if (dist > 1e-4) {
            const cand = {
              x: bestThrough.cx + (dx / dist) * bestThrough.r,
              y: bestThrough.cy + (dy / dist) * bestThrough.r,
            };
            if (Math.hypot(cand.x - vx, cand.y - vy) <= 0.80) {
              refined = cand;
            }
          }
        }
      }
    } else {
      // 3-way corner/Y-junction intersection: when a sharp straight wall meets a smooth curve or another straight arm
      for (let i = 0; i < arms.length && !refined; i++) {
        if (arms[i].isShort || arms[i].armPts.length < 4) continue;
        const lineA = fitLinePca(arms[i].armPts);
        if (!lineA || lineA.maxPerp > 0.16) continue;
        for (let j = 0; j < arms.length && !refined; j++) {
          if (i === j || arms[j].isShort || arms[j].armPts.length < 4) continue;
          const lineB = fitLinePca(arms[j].armPts.slice(0, 5));
          if (!lineB || lineB.maxPerp > 0.22) continue;
          const det = lineA.ux * lineB.uy - lineA.uy * lineB.ux;
          if (Math.abs(det) < 0.28) continue;
          const dx = lineB.mx - lineA.mx;
          const dy = lineB.my - lineA.my;
          const s = (dx * lineB.uy - dy * lineB.ux) / det;
          const cand = {
            x: lineA.mx + s * lineA.ux,
            y: lineA.my + s * lineA.uy,
          };
          if (Math.hypot(cand.x - vx, cand.y - vy) <= 0.95) {
            refined = cand;
          }
        }
      }
    }

    if (!refined) continue;

    // Ensure short 2-3px edges do not collapse onto or overshoot past their immediate neighbor
    for (const arm of arms) {
      if (arm.farAnchor) {
        const dFar = Math.hypot(refined.x - arm.farAnchor.x, refined.y - arm.farAnchor.y);
        if (dFar < 0.20) {
          refined = null;
          break;
        }
      }
    }
    if (!refined) continue;

    // Apply exact shared coordinate across every incident edge and gently relax immediate neighbors
    for (const inc of incidents) {
      const edge = edges[inc.edgeIdx];
      const ring = edgeAaRings[inc.edgeIdx];
      if (inc.atStart) {
        ring[0] = { ...refined };
        edge.startVertex = { ...refined };
      } else {
        ring[ring.length - 1] = { ...refined };
        edge.endVertex = { ...refined };
      }
      if (ring.length >= 5) {
        const passes = [0.5, -0.5, 0.5, -0.5];
        const maxRelax = Math.min(4, ring.length - 2);
        for (const f of passes) {
          for (let s = 1; s <= maxRelax; s++) {
            const idx = inc.atStart ? s : ring.length - 1 - s;
            const prev = ring[idx - 1];
            const curr = ring[idx];
            const nxt = ring[idx + 1];
            const dP = Math.hypot(curr.x - prev.x, curr.y - prev.y);
            const dN = Math.hypot(nxt.x - curr.x, nxt.y - curr.y);
            const dS = dP + dN;
            if (dS > 1e-6) {
              const tx = (prev.x * dN + nxt.x * dP) / dS;
              const ty = (prev.y * dN + nxt.y * dP) / dS;
              ring[idx] = {
                x: curr.x + f * (tx - curr.x),
                y: curr.y + f * (ty - curr.y),
              };
            }
          }
        }
      }
    }
  }
}

function taubinSmoothRing(
  aaRing: Point2D[],
  isClosed: boolean,
  cornerThresholdDeg: number,
  sampleScale = 1,
  cornerGuidance?: {
    plane: Uint8Array;
    mapW: number;
    mapH: number;
    dstW: number;
    dstH: number;
  }
): Point2D[] {
  const ringLen = aaRing.length;
  if (ringLen < 3) {
    return isClosed && ringLen >= 2
      ? [...aaRing.map((p) => ({ ...p })), { ...aaRing[0] }]
      : aaRing.map((p) => ({ ...p }));
  }

  if (isClosed) {
    let area2 = 0, per = 0;
    for (let i = 0; i < ringLen; i++) {
      const u = aaRing[i], v = aaRing[(i + 1) % ringLen];
      area2 += u.x * v.y - v.x * u.y;
      per += Math.hypot(v.x - u.x, v.y - u.y);
    }
    if (per > 0 && Math.abs(area2) / per < 2.5) {
      return [...aaRing.map((q) => ({ ...q })), { ...aaRing[0] }];
    }
  }

  // Pin true macro-corners (staircase-immune detection so jagged steps remain free to smooth)
  const closedForDetect = isClosed ? [...aaRing, { ...aaRing[0] }] : aaRing;
  const macroCorners = detectCorners(
    closedForDetect,
    isClosed,
    cornerThresholdDeg,
    sampleScale,
    cornerGuidance
  );
  const pinnedMask = new Uint8Array(ringLen);
  for (const cIdx of macroCorners) {
    if (cIdx >= 0 && cIdx < ringLen) {
      pinnedMask[cIdx] = 1;
    }
  }
  const cornerDamp = cornerGuidance ? new Float64Array(ringLen) : null;
  if (cornerGuidance && cornerDamp) {
    for (let i = 0; i < ringLen; i++) {
      const pCorner = sampleGuidanceBilinear(
        cornerGuidance.plane,
        cornerGuidance.mapW,
        cornerGuidance.mapH,
        aaRing[i].x,
        aaRing[i].y,
        cornerGuidance.dstW,
        cornerGuidance.dstH
      );
      if (pCorner >= 0.55) {
        pinnedMask[i] = 1;
      }
      cornerDamp[i] = 1 - 0.65 * pCorner;
    }
  }

  // Measure unpinned staircase / sawtooth roughness to adapt smoothing strength automatically
  let unpinnedCount = 0;
  let zigzagCount = 0;
  let prevSignedTurn = 0;
  for (let i = 0; i < ringLen; i++) {
    if (pinnedMask[i] || (!isClosed && (i === 0 || i === ringLen - 1))) {
      prevSignedTurn = 0;
      continue;
    }
    const prev = aaRing[(i - 1 + ringLen) % ringLen];
    const curr = aaRing[i];
    const nxt = aaRing[(i + 1) % ringLen];
    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const v2x = nxt.x - curr.x;
    const v2y = nxt.y - curr.y;
    const m1 = Math.hypot(v1x, v1y);
    const m2 = Math.hypot(v2x, v2y);
    if (m1 > 1e-4 && m2 > 1e-4) {
      unpinnedCount++;
      const dot = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)));
      const ang = Math.acos(dot);
      const cross = v1x * v2y - v1y * v2x;
      const signed = cross >= 0 ? ang : -ang;
      if (ang >= 1.15 || (ang >= 0.38 && prevSignedTurn * signed < 0 && Math.abs(prevSignedTurn) >= 0.38)) {
        zigzagCount++;
      }
      prevSignedTurn = signed;
    }
  }

  const isStaircased = unpinnedCount >= 8 && zigzagCount / unpinnedCount >= 0.18;

  // Arc-length-weighted non-shrinking Taubin smoothing:
  // - Standard 10 gentle passes on clean AA / flat-restored edges (preserves sharp corners)
  // - Extended 22 clamped passes only when aliased staircases / JPEG teeth are actually present
  let current = aaRing.map((p) => ({ ...p }));
  const taubinFactors = isStaircased
    ? [
        0.48, -0.49, 0.48, -0.49, 0.48, -0.49, 0.48, -0.49,
        0.48, -0.49, 0.48, -0.49, 0.48, -0.49, 0.48, -0.49,
        0.46, -0.47, 0.46, -0.47, 0.45, -0.44,
      ]
    : [
        0.45, -0.46, 0.45, -0.46, 0.45, -0.46, 0.45, -0.46, 0.45, -0.44,
      ];
  const maxDriftPx = isStaircased ? 1.12 * sampleScale : 1.8;

  for (const factor of taubinFactors) {
    const nextPts: Point2D[] = [];
    for (let i = 0; i < ringLen; i++) {
      if (pinnedMask[i] || (!isClosed && (i === 0 || i === ringLen - 1))) {
        nextPts.push({ ...current[i] });
        continue;
      }
      const prev = current[(i - 1 + ringLen) % ringLen];
      const curr = current[i];
      const nxt = current[(i + 1) % ringLen];
      const dPrev = Math.hypot(curr.x - prev.x, curr.y - prev.y);
      const dNext = Math.hypot(nxt.x - curr.x, nxt.y - curr.y);
      const dSum = dPrev + dNext;
      let targetX: number;
      let targetY: number;
      if (dSum > 1e-6) {
        // Chord-length interpolation eliminates tangential drift on unevenly spaced AA steps
        targetX = (prev.x * dNext + nxt.x * dPrev) / dSum;
        targetY = (prev.y * dNext + nxt.y * dPrev) / dSum;
      } else {
        targetX = (prev.x + nxt.x) * 0.5;
        targetY = (prev.y + nxt.y) * 0.5;
      }
      const effFactor = cornerDamp ? factor * cornerDamp[i] : factor;
      let nx = curr.x + effFactor * (targetX - curr.x);
      let ny = curr.y + effFactor * (targetY - curr.y);
      if (isStaircased) {
        const dx0 = nx - aaRing[i].x;
        const dy0 = ny - aaRing[i].y;
        const dist0 = Math.hypot(dx0, dy0);
        if (dist0 > maxDriftPx) {
          const s = maxDriftPx / dist0;
          nx = aaRing[i].x + dx0 * s;
          ny = aaRing[i].y + dy0 * s;
        }
      }
      nextPts.push({ x: nx, y: ny });
    }
    current = nextPts;
  }

  if (isClosed) {
    return [...current, { ...current[0] }];
  }
  return current;
}

/**
 * Sudut di antara dua ruas lurus pendek (ujung palang huruf, serif) yang lolos dari detectCorners.
 * Lengkungan tidak ikut terpilih karena ruasnya tidak lurus.
 */
function addStraightRunCorners(
  raw: Point2D[],
  pts: Point2D[],
  corners: number[],
  isClosed: boolean,
  sampleScale = 1
): number[] {
  // raw tidak pernah memuat titik penutup ganda; pts loop tertutup memuatnya di indeks len
  const len = raw.length;
  const sc = Math.max(1, sampleScale);
  const K = 3 * Math.round(sc);
  if (len < 2 * K + 2) return corners;
  const at = (i: number) => ((i % len) + len) % len;
  const run = (i: number, dir: 1 | -1): Point2D | null => {
    const a = raw[i];
    const b = raw[at(i + dir * K)];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.hypot(dx, dy);
    if (d < K * 0.7) return null;
    for (let s = 1; s < K; s++) {
      const p = raw[at(i + dir * s)];
      if (Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / d > 0.12 * sc) return null;
    }
    return { x: dx / d, y: dy / d };
  };
  const found: number[] = [];
  for (let i = isClosed ? 0 : K; i < (isClosed ? len : len - K); i++) {
    const back = run(i, -1);
    const fwd = run(i, 1);
    // cos sudut belok; di bawah 0.57 berarti belok lebih dari 55 derajat
    // indeks harus juga sah di pts (tanpa subpixel, pts tidak punya titik penutup)
    if (isClosed && i >= pts.length - 1) continue;
    if (back && fwd && -(back.x * fwd.x + back.y * fwd.y) < 0.57) found.push(i);
  }
  if (!found.length) return corners;

  const near = (a: number, b: number) =>
    (isClosed ? Math.min(Math.abs(a - b), len - Math.abs(a - b)) : Math.abs(a - b)) <= 2;
  const kept = corners.filter(
    (c) => (!isClosed && (c === 0 || c === len - 1)) || !found.some((f) => near(c, f))
  );
  for (const i of found) {
    for (let s = -K; s <= K; s++) {
      const j = at(i + s);
      if (!isClosed && (j === 0 || j === len - 1)) continue;
      pts[j] = { ...raw[j] };
    }
  }
  if (isClosed && pts.length > len) pts[len] = { ...pts[0] };
  return [...new Set([...kept, ...found])].sort((a, b) => a - b);
}

function detectCorners(
  pts: Point2D[],
  isClosed: boolean,
  thresholdDeg: number,
  sampleScale = 1,
  cornerGuidance?: {
    plane: Uint8Array;
    mapW: number;
    mapH: number;
    dstW: number;
    dstH: number;
  }
): number[] {
  const n = pts.length;
  const ringLen = isClosed ? n - 1 : n;
  if (ringLen < 6) return isClosed ? [] : [0, n - 1];

  const relaxRing = (src: Point2D[], passes: number): Point2D[] => {
    let curr = src.slice(0, ringLen).map((p) => ({ ...p }));
    for (let pass = 0; pass < passes; pass++) {
      const nxt: Point2D[] = [];
      for (let i = 0; i < ringLen; i++) {
        if (!isClosed && (i === 0 || i === ringLen - 1)) {
          nxt.push({ ...curr[i] });
          continue;
        }
        const p = curr[(i - 1 + ringLen) % ringLen];
        const c = curr[i];
        const q = curr[(i + 1) % ringLen];
        nxt.push({
          x: c.x * 0.5 + (p.x + q.x) * 0.25,
          y: c.y * 0.5 + (p.y + q.y) * 0.25,
        });
      }
      curr = nxt;
    }
    return curr;
  };

  // Keep fine-scale relaxation gentle so sharp typography corners (T, E, U) are not rounded off at 2x
  const sc = Math.max(1, sampleScale);
  const work1 = relaxRing(pts, 1);
  const work2 = relaxRing(work1, 1);
  const work4 = relaxRing(work2, sc > 1 ? 3 : 2);

  let perimPx = 0;
  for (let i = 0; i < (isClosed ? ringLen : ringLen - 1); i++) {
    const a = work2[i];
    const b = work2[(i + 1) % ringLen];
    perimPx += Math.hypot(b.x - a.x, b.y - a.y);
  }
  const armMacroPx = Math.min(8.2 * sc, Math.max(4.8 * sc, perimPx / 12));
  const armScalePx = Math.min(5.5 * sc, Math.max(3.2 * sc, perimPx / 16));
  const armTightPx = 2.2 * sc;
  const armMicroPx = 1.5 * sc;

  const stepByChord = (
    ring: Point2D[],
    startIdx: number,
    dir: -1 | 1,
    minDist: number
  ): number => {
    const maxSteps = Math.min(16, Math.floor(ringLen * 0.42));
    const origin = ring[startIdx];
    let best = startIdx;
    for (let s = 1; s <= maxSteps; s++) {
      const rawIdx = startIdx + dir * s;
      if (!isClosed && (rawIdx < 0 || rawIdx >= ringLen)) {
        return rawIdx < 0 ? 0 : ringLen - 1;
      }
      const idx = (rawIdx + ringLen) % ringLen;
      best = idx;
      if (Math.hypot(ring[idx].x - origin.x, ring[idx].y - origin.y) >= minDist) {
        return idx;
      }
    }
    return best;
  };

  const measureSignedChordAngle = (
    ring: Point2D[],
    i: number,
    minDist: number,
    minValidArm: number
  ): number => {
    const prevIdx = stepByChord(ring, i, -1, minDist);
    const nextIdx = stepByChord(ring, i, 1, minDist);
    if (prevIdx === i || nextIdx === i || prevIdx === nextIdx) return 0;
    const curr = ring[i];
    const prev = ring[prevIdx];
    const next = ring[nextIdx];
    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const m1 = Math.hypot(v1x, v1y);
    const m2 = Math.hypot(v2x, v2y);
    if (m1 < minValidArm || m2 < minValidArm) return 0;
    const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (m1 * m2)));
    const ang = Math.acos(cos);
    const cross = v1x * v2y - v1y * v2x;
    return cross >= 0 ? ang : -ang;
  };

  const effThresholdDeg = Math.max(24, thresholdDeg);
  const thresholdRad = (effThresholdDeg * Math.PI) / 180;

  const scores = new Float64Array(ringLen);
  const signedTight = new Float64Array(ringLen);
  const macroAngles = new Float64Array(ringLen);
  const startIdx = isClosed ? 0 : 1;
  const endIdx = isClosed ? ringLen - 1 : ringLen - 2;

  for (let i = startIdx; i <= endIdx; i++) {
    const pCorner = cornerGuidance
      ? sampleGuidanceBilinear(
          cornerGuidance.plane,
          cornerGuidance.mapW,
          cornerGuidance.mapH,
          pts[i].x,
          pts[i].y,
          cornerGuidance.dstW,
          cornerGuidance.dstH
        )
      : 0;
    const mlSupported = pCorner >= 0.6;
    signedTight[i] = measureSignedChordAngle(work1, i, armTightPx, 1.5 * sc);
    const aScale = Math.abs(measureSignedChordAngle(work2, i, armScalePx, 2.2 * sc));
    if (aScale < (mlSupported ? thresholdRad * 0.72 : thresholdRad)) continue;
    const aTight = Math.abs(signedTight[i]);
    if (aTight < (mlSupported ? thresholdRad * 0.5 : thresholdRad * 0.65)) continue;

    // Macro turn check over work4: suppresses oscillating 2px staircase teeth on smooth edges
    const aMacro = perimPx >= 24 * sc
      ? Math.abs(measureSignedChordAngle(work4, i, armMacroPx, 2.6 * sc))
      : aScale;
    macroAngles[i] = aMacro;
    if (perimPx >= 28 * sc && aMacro < (mlSupported ? thresholdRad * 0.55 : thresholdRad * 0.72)) {
      continue;
    }

    // Require sharp angular concentration at the apex (tighter ratio for 36-56deg bends so R>=5px lobes stay smooth)
    const aMicro = Math.abs(measureSignedChordAngle(work1, i, armMicroPx, 1.0 * sc));
    const reqMicroRatio = aScale < 0.98 ? 0.68 : 0.52;
    if (aMicro >= Math.max(0.45, aScale * reqMicroRatio)) {
      const baseScore = aScale + aTight * 0.35;
      scores[i] = cornerGuidance ? baseScore * (1 + 0.45 * pCorner) : baseScore;
    }
  }

  // Reject oscillating sawtooth/staircase teeth where an immediate opposite-sign turn cancels the bend
  for (let i = startIdx; i <= endIdx; i++) {
    if (scores[i] <= 0) continue;
    const sgnI = signedTight[i];
    if (macroAngles[i] >= Math.max(thresholdRad * 1.18, 0.95)) continue;
    let hasCancelingOscillation = false;
    const oscWin = 3 * sc;
    for (let d = -oscWin; d <= oscWin; d++) {
      if (d === 0) continue;
      const rawJ = i + d;
      if (!isClosed && (rawJ < 1 || rawJ > ringLen - 2)) continue;
      const j = (rawJ + ringLen) % ringLen;
      const dist = Math.hypot(work1[j].x - work1[i].x, work1[j].y - work1[i].y);
      if (dist > 3.4 * sc) continue;
      const sgnJ = signedTight[j];
      if (sgnI * sgnJ < 0 && Math.abs(sgnJ) >= Math.abs(sgnI) * 0.52) {
        hasCancelingOscillation = true;
        break;
      }
    }
    if (hasCancelingOscillation) {
      scores[i] = 0;
    }
  }

  // Greedy non-maximum suppression sorted by score descending (handles closed wrap-around cleanly)
  const candidates: number[] = [];
  for (let i = startIdx; i <= endIdx; i++) {
    if (scores[i] > 0) candidates.push(i);
  }
  candidates.sort((a, b) => scores[b] - scores[a] || a - b);

  const picked: number[] = [];
  if (!isClosed) {
    picked.push(0, n - 1);
  }

  for (const idx of candidates) {
    const pt = work1[idx];
    const minSepPx = scores[idx] >= 1.35 ? 2.2 : 3.2;
    let tooClose = false;
    for (const kept of picked) {
      const distPx = Math.hypot(pt.x - work1[kept].x, pt.y - work1[kept].y);
      const stepDiff = isClosed
        ? Math.min(Math.abs(idx - kept), ringLen - Math.abs(idx - kept))
        : Math.abs(idx - kept);
      if (distPx < minSepPx || stepDiff < 2) {
        tooClose = true;
        break;
      }
      if (!isClosed && (kept === 0 || kept === n - 1) && distPx < 3.2) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) {
      picked.push(idx);
    }
  }

  picked.sort((a, b) => a - b);
  return picked;
}

interface FittedArmLine {
  mx: number;
  my: number;
  ux: number;
  uy: number;
}

/**
 * On thin closed 2-tip shapes (crescents, lenses, leaves, needles) whose tip is
 * only 1-2px wide, detectCorners can land 1-4 vertices off the true apex on a
 * pixel corner box. Re-anchor each corner to the locally farthest extremal tip
 * within +-5 steps so curves converge cleanly at the true point without wrapping
 * micro-bevels around the end.
 */
function snapTwoCornerTipApexes(
  pts: Point2D[],
  cornerIndices: number[]
): void {
  if (cornerIndices.length !== 2) return;
  const ringLen = pts.length - 1;
  if (ringLen < 16) return;

  let area2 = 0;
  let per = 0;
  for (let i = 0; i < ringLen; i++) {
    const u = pts[i];
    const v = pts[(i + 1) % ringLen];
    area2 += u.x * v.y - v.x * u.y;
    per += Math.hypot(v.x - u.x, v.y - u.y);
  }
  if (per <= 0 || Math.abs(area2) / per >= 2.5) return;

  let [c0, c1] = cornerIndices;
  c0 = ((c0 % ringLen) + ringLen) % ringLen;
  c1 = ((c1 % ringLen) + ringLen) % ringLen;
  const origDist = Math.hypot(pts[c1].x - pts[c0].x, pts[c1].y - pts[c0].y);
  if (origDist < 8) return;

  const snapOne = (idx: number, otherIdx: number): number => {
    const other = pts[otherIdx];
    let bestIdx = idx;
    let bestD = Math.hypot(pts[idx].x - other.x, pts[idx].y - other.y);
    const origD = bestD;
    const maxStep = Math.min(5, Math.floor(ringLen * 0.12));
    for (let d = -maxStep; d <= maxStep; d++) {
      if (d === 0) continue;
      const cand = (idx + d + ringLen) % ringLen;
      const dist = Math.hypot(pts[cand].x - other.x, pts[cand].y - other.y);
      if (dist > bestD + 0.05) {
        bestD = dist;
        bestIdx = cand;
      }
    }
    return bestD - origD >= 0.5 ? bestIdx : idx;
  };

  // Two alternating sweeps stabilize both tips simultaneously
  const s0 = snapOne(c0, c1);
  const s1 = snapOne(c1, s0);
  const f0 = snapOne(s0, s1);
  const f1 = snapOne(s1, f0);
  if (f0 !== f1 && (f0 !== c0 || f1 !== c1)) {
    cornerIndices[0] = f0;
    cornerIndices[1] = f1;
    cornerIndices.sort((a, b) => a - b);
  }
}

function refineCornerIntersections(
  pts: Point2D[],
  cornerIndices: number[],
  isClosed: boolean
): void {
  const ringLen = isClosed ? pts.length - 1 : pts.length;
  if (ringLen < 8 || cornerIndices.length === 0) return;

  const cornerSet = new Set<number>();
  for (const c of cornerIndices) {
    cornerSet.add(isClosed ? ((c % ringLen) + ringLen) % ringLen : c);
  }

  const fitStraightArm = (cIdx: number, dir: -1 | 1): FittedArmLine | null => {
    const cPt = pts[cIdx];
    const armPts: Point2D[] = [];
    const maxSteps = Math.min(18, Math.floor(ringLen * 0.45));

    for (let s = 1; s <= maxSteps; s++) {
      const rawIdx = cIdx + dir * s;
      if (!isClosed && (rawIdx <= 0 || rawIdx >= ringLen - 1)) break;
      const idx = (rawIdx + ringLen) % ringLen;
      if (cornerSet.has(idx)) break;

      // Avoid sampling the rounded shoulder right beside an adjacent corner
      const nextRaw = cIdx + dir * (s + 1);
      if (isClosed || (nextRaw >= 0 && nextRaw < ringLen)) {
        const nextIdx = (nextRaw + ringLen) % ringLen;
        if (
          cornerSet.has(nextIdx) &&
          Math.hypot(pts[idx].x - pts[nextIdx].x, pts[idx].y - pts[nextIdx].y) < 1.8
        ) {
          break;
        }
      }

      const dFromC = Math.hypot(pts[idx].x - cPt.x, pts[idx].y - cPt.y);
      if (dFromC >= 2.0 || (s >= 2 && dFromC >= 1.8)) {
        armPts.push(pts[idx]);
      }
      if (armPts.length >= 6 && dFromC >= 12.0) break;
    }

    if (armPts.length < 3) return null;

    let mx = 0;
    let my = 0;
    for (const p of armPts) {
      mx += p.x;
      my += p.y;
    }
    mx /= armPts.length;
    my /= armPts.length;

    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    for (const p of armPts) {
      const dx = p.x - mx;
      const dy = p.y - my;
      sxx += dx * dx;
      syy += dy * dy;
      sxy += dx * dy;
    }

    const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    let ux = Math.cos(angle);
    let uy = Math.sin(angle);
    // Orient unit vector outward from corner toward the arm
    if ((mx - cPt.x) * ux + (my - cPt.y) * uy < 0) {
      ux = -ux;
      uy = -uy;
    }

    let minT = Infinity;
    let maxT = -Infinity;
    let maxPerp = 0;
    for (const p of armPts) {
      const dx = p.x - mx;
      const dy = p.y - my;
      const t = dx * ux + dy * uy;
      const perp = Math.abs(-dx * uy + dy * ux);
      if (t < minT) minT = t;
      if (t > maxT) maxT = t;
      if (perp > maxPerp) maxPerp = perp;
    }

    if (maxT - minT < 4.0 || maxPerp > 0.35) return null;
    return { mx, my, ux, uy };
  };

  for (const cIdx of cornerIndices) {
    if (!isClosed && (cIdx === 0 || cIdx === ringLen - 1)) continue;

    const armIn = fitStraightArm(cIdx, -1);
    const armOut = fitStraightArm(cIdx, 1);
    if (!armIn || !armOut) continue;

    const det = armIn.ux * armOut.uy - armIn.uy * armOut.ux;
    if (Math.abs(det) < 0.25) continue;

    const dx = armOut.mx - armIn.mx;
    const dy = armOut.my - armIn.my;
    const s = (dx * armOut.uy - dy * armOut.ux) / det;
    const ix = armIn.mx + s * armIn.ux;
    const iy = armIn.my + s * armIn.uy;

    if (!isFinite(ix) || !isFinite(iy)) continue;
    const maxSnap = Math.min(2.2, 0.95 + Math.max(0, 1.4 - Math.abs(det)) * 1.15);
    if (Math.hypot(ix - pts[cIdx].x, iy - pts[cIdx].y) > maxSnap) continue;

    pts[cIdx] = { x: ix, y: iy };

    // Cleanly align immediate 1-2px neighborhood points onto the intersected straight arms
    const alignImmediateNeighbors = (dir: -1 | 1, arm: FittedArmLine) => {
      const armReach = (arm.mx - ix) * arm.ux + (arm.my - iy) * arm.uy;
      if (armReach <= 0.5) return;
      for (let step = 1; step <= 2; step++) {
        const rawIdx = cIdx + dir * step;
        if (!isClosed && (rawIdx <= 0 || rawIdx >= ringLen - 1)) break;
        const nIdx = (rawIdx + ringLen) % ringLen;
        if (cornerSet.has(nIdx)) break;
        const p = pts[nIdx];
        if (Math.hypot(p.x - ix, p.y - iy) >= 2.4) break;
        const proj = (p.x - ix) * arm.ux + (p.y - iy) * arm.uy;
        if (proj > 0.05 && proj < armReach) {
          const px = ix + proj * arm.ux;
          const py = iy + proj * arm.uy;
          if (Math.hypot(px - p.x, py - p.y) <= 1.2) {
            pts[nIdx] = { x: px, y: py };
          }
        }
      }
    };

    alignImmediateNeighbors(-1, armIn);
    alignImmediateNeighbors(1, armOut);
  }

  if (isClosed && pts.length > 1) {
    pts[pts.length - 1] = { ...pts[0] };
  }
}

function simplifyBetweenCorners(
  pts: Point2D[],
  cornerIndices: number[],
  isClosed: boolean,
  tolerance: number
): {
  points: Point2D[];
  cornerIndices: number[];
  spanSubSlices: Point2D[][];
  spanIdxMaps: number[][];
} {
  if (pts.length <= 3) {
    return {
      points: pts,
      cornerIndices,
      spanSubSlices: [pts],
      spanIdxMaps: [pts.map((_, idx) => idx)],
    };
  }

  const eps = Math.max(0.24, tolerance * 0.65);
  if (cornerIndices.length === 0) {
    const { pts: simp, idxMap } = douglasPeuckerWithIndices(pts, eps);
    return {
      points: simp,
      cornerIndices: [],
      spanSubSlices: [pts],
      spanIdxMaps: [idxMap],
    };
  }

  const resultPts: Point2D[] = [];
  const newCornerIndices: number[] = [];
  const spanSubSlices: Point2D[][] = [];
  const spanIdxMaps: number[][] = [];

  if (isClosed) {
    for (let c = 0; c < cornerIndices.length; c++) {
      const start = cornerIndices[c];
      const end = cornerIndices[(c + 1) % cornerIndices.length];
      const slice: Point2D[] = [];
      let idx = start;
      while (true) {
        slice.push(pts[idx]);
        if (idx === end && slice.length > 1) break;
        idx = (idx + 1) % (pts.length - 1);
        if (slice.length > pts.length + 2) break;
      }
      const { pts: simp, idxMap } = douglasPeuckerWithIndices(slice, eps);
      spanSubSlices.push(slice);
      spanIdxMaps.push(idxMap);
      newCornerIndices.push(resultPts.length);
      for (let k = 0; k < simp.length - 1; k++) {
        resultPts.push({ ...simp[k], isCorner: k === 0 });
      }
    }
    if (resultPts.length > 0) {
      resultPts.push({ ...resultPts[0], isCorner: true });
    }
  } else {
    for (let c = 0; c < cornerIndices.length - 1; c++) {
      const start = cornerIndices[c];
      const end = cornerIndices[c + 1];
      const slice = pts.slice(start, end + 1);
      const { pts: simp, idxMap } = douglasPeuckerWithIndices(slice, eps);
      spanSubSlices.push(slice);
      spanIdxMaps.push(idxMap);
      newCornerIndices.push(resultPts.length);
      for (let k = 0; k < simp.length - 1; k++) {
        resultPts.push({ ...simp[k], isCorner: k === 0 });
      }
    }
    newCornerIndices.push(resultPts.length);
    resultPts.push({ ...pts[pts.length - 1], isCorner: true });
  }

  return {
    points: resultPts,
    cornerIndices: newCornerIndices,
    spanSubSlices,
    spanIdxMaps,
  };
}

function douglasPeuckerWithIndices(
  points: Point2D[],
  epsilon: number
): { pts: Point2D[]; idxMap: number[] } {
  if (points.length <= 2) {
    return { pts: points, idxMap: points.map((_, idx) => idx) };
  }

  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;

  const recurse = (lo: number, hi: number) => {
    if (hi - lo <= 1) return;
    let maxDist = 0;
    let index = lo;
    const start = points[lo];
    const end = points[hi];
    for (let i = lo + 1; i < hi; i++) {
      const d = pointToLineDist(points[i], start, end);
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (maxDist > epsilon && index > lo && index < hi) {
      keep[index] = 1;
      recurse(lo, index);
      recurse(index, hi);
    }
  };

  recurse(0, points.length - 1);

  const pts: Point2D[] = [];
  const idxMap: number[] = [];
  for (let i = 0; i < points.length; i++) {
    if (keep[i]) {
      pts.push(points[i]);
      idxMap.push(i);
    }
  }
  return { pts, idxMap };
}

function pointToLineDist(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function signedPointToLineDist(p: Point2D, a: Point2D, b: Point2D): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return Math.hypot(p.x - a.x, p.y - a.y);
  return ((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
}

function fitCurvesToChain(
  pts: Point2D[],
  cornerIndices: number[],
  isClosed: boolean,
  allowed: Record<CurvePrimitiveType, boolean>,
  errorTol: number,
  spanSubSlices: Point2D[][],
  spanIdxMaps: number[][]
): { segments: CurveSegment[]; simplifiedPoints: Point2D[]; cornerIndices: number[] } {
  if (pts.length < 2) return { segments: [], simplifiedPoints: pts, cornerIndices };

  // Split into smooth spans between corners
  const spans: Point2D[][] = [];
  if (cornerIndices.length >= 2) {
    if (isClosed) {
      for (let c = 0; c < cornerIndices.length; c++) {
        const s = cornerIndices[c];
        const e = cornerIndices[(c + 1) % cornerIndices.length];
        if (e > s) {
          spans.push(pts.slice(s, e + 1));
        } else {
          spans.push([...pts.slice(s, pts.length - 1), ...pts.slice(0, e + 1)]);
        }
      }
    } else {
      for (let c = 0; c < cornerIndices.length - 1; c++) {
        spans.push(pts.slice(cornerIndices[c], cornerIndices[c + 1] + 1));
      }
    }
  } else {
    spans.push(pts);
  }

  const segments: CurveSegment[] = [];
  let updatedSimp = pts;
  let updatedCorners = cornerIndices;

  if (spans.length === 1) {
    const span = spans[0];
    const subSlice = spanSubSlices[0] ?? span;
    const idxMap = spanIdxMaps[0] ?? span.map((_, k) => k);
    const spanRes = fitSmoothSpan(span, subSlice, idxMap, allowed, errorTol);
    segments.push(...spanRes.segments);
    if (spanRes.overrideRing) {
      updatedSimp = spanRes.overrideRing;
      if (!isClosed && spanRes.overrideRing.length >= 2) {
        updatedCorners = [0, spanRes.overrideRing.length - 1];
      }
    }
  } else if (
    isClosed &&
    spans.length === 2 &&
    allowed.line &&
    spanSubSlices.length === 2 &&
    spanSubSlices[0].length >= 20 &&
    spanSubSlices[1].length >= 20
  ) {
    // 2-corner closed thin diagonal ribbon (e.g. 1px-2px anti-aliased line where corners sit on opposite ends):
    // collapse each side onto its own offset PCA line connected by crisp end caps — never onto the shared chord!
    const s0 = spanSubSlices[0];
    const s1 = spanSubSlices[1];
    const pca0 = fitLinePca(s0);
    const pca1 = fitLinePca(s1);
    const stairMaxTol = Math.min(0.72, Math.max(0.58, errorTol * 1.55));
    const stairRmsTol = Math.min(0.38, Math.max(0.30, errorTol * 0.80));
    if (pca0 && pca1) {
      const st0 = measureLineResiduals(s0, 0, s0.length - 1, pca0);
      const st1 = measureLineResiduals(s1, 0, s1.length - 1, pca1);
      const dot = Math.abs(pca0.ux * pca1.ux + pca0.uy * pca1.uy);
      if (
        dot > 0.999 &&
        st0.chordLen >= 28 &&
        st1.chordLen >= 28 &&
        st0.zeroCrossings >= 4 &&
        st1.zeroCrossings >= 4 &&
        st0.maxPerp <= stairMaxTol &&
        st1.maxPerp <= stairMaxTol &&
        st0.rmsPerp <= stairRmsTol &&
        st1.rmsPerp <= stairRmsTol
      ) {
        const a0 = projectPointOntoLine(s0[0], pca0);
        const a1 = projectPointOntoLine(s0[s0.length - 1], pca0);
        const b0 = projectPointOntoLine(s1[0], pca1);
        const b1 = projectPointOntoLine(s1[s1.length - 1], pca1);
        const ribbonSegs: CurveSegment[] = [
          { type: 'line', p0: a0, p1: a1 },
          { type: 'line', p0: a1, p1: b0 },
          { type: 'line', p0: b0, p1: b1 },
          { type: 'line', p0: b1, p1: a0 },
        ];
        // Ensure minimum visible non-crossing separation for ultra-thin ribbons
        const sep = Math.abs(-(pca1.mx - pca0.mx) * pca0.uy + (pca1.my - pca0.my) * pca0.ux);
        if (sep >= 0.35) {
          const rebuiltPts = ribbonSegs.map((s) => ({ ...s.p0, isCorner: true }));
          rebuiltPts.push({ ...a0, isCorner: true });
          const rebuiltCorners = [0, 1, 2, 3];
          return { segments: ribbonSegs, simplifiedPoints: rebuiltPts, cornerIndices: rebuiltCorners };
        }
      }
    }
    const rebuiltPts: Point2D[] = [];
    const rebuiltCorners: number[] = [];
    for (let sIdx = 0; sIdx < spans.length; sIdx++) {
      const span = spans[sIdx];
      const subSlice = spanSubSlices[sIdx] ?? span;
      const idxMap = spanIdxMaps[sIdx] ?? span.map((_, k) => k);
      const spanRes = fitSmoothSpan(span, subSlice, idxMap, allowed, errorTol);
      segments.push(...spanRes.segments);
      rebuiltCorners.push(rebuiltPts.length);
      if (spanRes.segments.length > 0) {
        for (let k = 0; k < spanRes.segments.length; k++) {
          rebuiltPts.push({ ...spanRes.segments[k].p0, isCorner: k === 0 });
        }
      } else {
        for (let k = 0; k < span.length - 1; k++) {
          rebuiltPts.push({ ...span[k], isCorner: k === 0 });
        }
      }
    }
    if (rebuiltPts.length > 0) {
      rebuiltPts.push({ ...rebuiltPts[0], isCorner: true });
    }
    if (rebuiltPts.length >= 2) {
      updatedSimp = rebuiltPts;
      updatedCorners = rebuiltCorners;
    }
  } else {
    const rebuiltPts: Point2D[] = [];
    const rebuiltCorners: number[] = [];
    for (let sIdx = 0; sIdx < spans.length; sIdx++) {
      const span = spans[sIdx];
      const subSlice = spanSubSlices[sIdx] ?? span;
      const idxMap = spanIdxMaps[sIdx] ?? span.map((_, k) => k);
      const spanRes = fitSmoothSpan(span, subSlice, idxMap, allowed, errorTol);
      segments.push(...spanRes.segments);
      rebuiltCorners.push(rebuiltPts.length);
      if (spanRes.segments.length > 0) {
        for (let k = 0; k < spanRes.segments.length; k++) {
          rebuiltPts.push({ ...spanRes.segments[k].p0, isCorner: k === 0 });
        }
      } else {
        for (let k = 0; k < span.length - 1; k++) {
          rebuiltPts.push({ ...span[k], isCorner: k === 0 });
        }
      }
    }
    if (isClosed && rebuiltPts.length > 0) {
      rebuiltPts.push({ ...rebuiltPts[0], isCorner: true });
    } else if (!isClosed && segments.length > 0) {
      const lastSeg = segments[segments.length - 1];
      const endPt =
        lastSeg.type === 'line'
          ? lastSeg.p1
          : lastSeg.type === 'quadratic'
            ? lastSeg.p2
            : lastSeg.type === 'cubic'
              ? lastSeg.p3
              : lastSeg.p1;
      rebuiltCorners.push(rebuiltPts.length);
      rebuiltPts.push({ ...endPt, isCorner: true });
    }
    if (rebuiltPts.length >= 2) {
      updatedSimp = rebuiltPts;
      updatedCorners = rebuiltCorners;
    }
  }

  const finalSegments = allowed.quadratic
    ? simplifySegmentsToQuadratic(segments, errorTol, isClosed)
    : segments;

  if (finalSegments !== segments && finalSegments.length > 0) {
    const cornerPts: Point2D[] = updatedCorners
      .filter((ci) => ci >= 0 && ci < updatedSimp.length)
      .map((ci) => updatedSimp[ci]);
    const qPts: Point2D[] = [];
    const qCorners: number[] = [];
    for (let k = 0; k < finalSegments.length; k++) {
      const p = finalSegments[k].p0;
      const isCorner = cornerPts.some(
        (cp) => Math.hypot(cp.x - p.x, cp.y - p.y) < 1e-3
      );
      if (isCorner) qCorners.push(k);
      qPts.push({ ...p, isCorner });
    }
    if (isClosed) {
      qPts.push({ ...qPts[0], isCorner: qPts[0].isCorner });
    } else {
      const last = finalSegments[finalSegments.length - 1];
      const endPt =
        last.type === 'line'
          ? last.p1
          : last.type === 'quadratic'
            ? last.p2
            : last.type === 'cubic'
              ? last.p3
              : last.p1;
      const isEndCorner = cornerPts.some(
        (cp) => Math.hypot(cp.x - endPt.x, cp.y - endPt.y) < 1e-3
      );
      if (isEndCorner) qCorners.push(qPts.length);
      qPts.push({ ...endPt, isCorner: isEndCorner });
    }
    return {
      segments: finalSegments,
      simplifiedPoints: qPts,
      cornerIndices: qCorners,
    };
  }

  return { segments, simplifiedPoints: updatedSimp, cornerIndices: updatedCorners };
}

function evalCubicPt(s: Extract<CurveSegment, { type: 'cubic' }>, t: number): Point2D {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * s.p0.x + 3 * mt2 * t * s.p1.x + 3 * mt * t2 * s.p2.x + t2 * t * s.p3.x,
    y: mt2 * mt * s.p0.y + 3 * mt2 * t * s.p1.y + 3 * mt * t2 * s.p2.y + t2 * t * s.p3.y,
  };
}

function evalQuadPt(s: Extract<CurveSegment, { type: 'quadratic' }>, t: number): Point2D {
  const mt = 1 - t;
  return {
    x: mt * mt * s.p0.x + 2 * mt * t * s.p1.x + t * t * s.p2.x,
    y: mt * mt * s.p0.y + 2 * mt * t * s.p1.y + t * t * s.p2.y,
  };
}

function segEndPt(s: CurveSegment): Point2D {
  return s.type === 'line'
    ? s.p1
    : s.type === 'quadratic'
      ? s.p2
      : s.type === 'cubic'
        ? s.p3
        : s.p1;
}

function segStartTangent(s: CurveSegment): Point2D | null {
  let dx = 0;
  let dy = 0;
  if (s.type === 'cubic') {
    dx = s.p1.x - s.p0.x;
    dy = s.p1.y - s.p0.y;
    if (Math.hypot(dx, dy) < 1e-4) {
      dx = s.p2.x - s.p0.x;
      dy = s.p2.y - s.p0.y;
    }
  } else if (s.type === 'quadratic') {
    dx = s.p1.x - s.p0.x;
    dy = s.p1.y - s.p0.y;
    if (Math.hypot(dx, dy) < 1e-4) {
      dx = s.p2.x - s.p0.x;
      dy = s.p2.y - s.p0.y;
    }
  } else {
    return null;
  }
  const len = Math.hypot(dx, dy);
  return len > 1e-4 ? { x: dx / len, y: dy / len } : null;
}

function segEndTangent(s: CurveSegment): Point2D | null {
  let dx = 0;
  let dy = 0;
  if (s.type === 'cubic') {
    dx = s.p3.x - s.p2.x;
    dy = s.p3.y - s.p2.y;
    if (Math.hypot(dx, dy) < 1e-4) {
      dx = s.p3.x - s.p1.x;
      dy = s.p3.y - s.p1.y;
    }
  } else if (s.type === 'quadratic') {
    dx = s.p2.x - s.p1.x;
    dy = s.p2.y - s.p1.y;
    if (Math.hypot(dx, dy) < 1e-4) {
      dx = s.p2.x - s.p0.x;
      dy = s.p2.y - s.p0.y;
    }
  } else {
    return null;
  }
  const len = Math.hypot(dx, dy);
  return len > 1e-4 ? { x: dx / len, y: dy / len } : null;
}

/**
 * Exact Chebyshev degree reduction of a cubic Bézier to a quadratic Bézier,
 * followed by single-pass G1-bounded adjacent pair merging into single Q segments.
 * Preserves endpoints exactly and stays strictly within sub-pixel error tolerance.
 */
function simplifySegmentsToQuadratic(
  segments: CurveSegment[],
  errorTol: number,
  isClosed: boolean
): CurveSegment[] {
  if (segments.length === 0) return segments;
  const qSingleTol = Math.max(0.10, errorTol * 0.35);
  const qPairTol = Math.max(0.10, errorTol * 0.30);
  const cosJoinLimit = Math.cos((28 * Math.PI) / 180);
  const cosEndTanLimit = Math.cos((24 * Math.PI) / 180);

  let changed = false;
  // Pass 1: degree-reduce individual cubic segments where exact max error sqrt(3)/72 * ||C3|| <= qSingleTol
  const step1: CurveSegment[] = new Array(segments.length);
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (s.type === 'cubic') {
      const c3x = s.p3.x - 3 * s.p2.x + 3 * s.p1.x - s.p0.x;
      const c3y = s.p3.y - 3 * s.p2.y + 3 * s.p1.y - s.p0.y;
      const maxErr = 0.0240562612 * Math.hypot(c3x, c3y);
      if (maxErr <= qSingleTol) {
        const qx = (3 * s.p1.x - s.p0.x + 3 * s.p2.x - s.p3.x) * 0.25;
        const qy = (3 * s.p1.y - s.p0.y + 3 * s.p2.y - s.p3.y) * 0.25;
        const chord = Math.hypot(s.p3.x - s.p0.x, s.p3.y - s.p0.y);
        const mx = (s.p0.x + s.p3.x) * 0.5;
        const my = (s.p0.y + s.p3.y) * 0.5;
        if (Math.hypot(qx - mx, qy - my) <= Math.max(chord * 0.9, 6)) {
          step1[i] = { type: 'quadratic', p0: s.p0, p1: { x: qx, y: qy }, p2: s.p3 };
          changed = true;
          continue;
        }
      }
    }
    step1[i] = s;
  }

  // Pass 2: merge consecutive smooth (C/Q, C/Q) pairs into one least-squares Q when within qPairTol
  const step2: CurveSegment[] = [];
  let i = 0;
  while (i < step1.length) {
    const a = step1[i];
    const b = i + 1 < step1.length ? step1[i + 1] : null;
    if (
      b &&
      (a.type === 'quadratic' || a.type === 'cubic') &&
      (b.type === 'quadratic' || b.type === 'cubic')
    ) {
      const taEnd = segEndTangent(a);
      const tbStart = segStartTangent(b);
      if (taEnd && tbStart && taEnd.x * tbStart.x + taEnd.y * tbStart.y >= cosJoinLimit) {
        const p0 = a.p0;
        const p2 = segEndPt(b);
        const samples: Point2D[] = [];
        for (let k = 1; k <= 4; k++) {
          const t = k / 4;
          samples.push(a.type === 'cubic' ? evalCubicPt(a, t) : evalQuadPt(a, t));
        }
        for (let k = 1; k <= 3; k++) {
          const t = k / 4;
          samples.push(b.type === 'cubic' ? evalCubicPt(b, t) : evalQuadPt(b, t));
        }
        // Chord-length parameterization along [p0, samples..., p2]
        const allPts = [p0, ...samples, p2];
        const cumLen = new Float64Array(allPts.length);
        for (let k = 1; k < allPts.length; k++) {
          cumLen[k] = cumLen[k - 1] + Math.hypot(allPts[k].x - allPts[k - 1].x, allPts[k].y - allPts[k - 1].y);
        }
        const totalLen = cumLen[allPts.length - 1];
        if (totalLen > 1.5) {
          let numX = 0;
          let numY = 0;
          let denom = 0;
          for (let k = 1; k < allPts.length - 1; k++) {
            const t = cumLen[k] / totalLen;
            const mt = 1 - t;
            const b0 = mt * mt;
            const b1 = 2 * mt * t;
            const b2 = t * t;
            const rx = allPts[k].x - b0 * p0.x - b2 * p2.x;
            const ry = allPts[k].y - b0 * p0.y - b2 * p2.y;
            numX += b1 * rx;
            numY += b1 * ry;
            denom += b1 * b1;
          }
          if (denom > 1e-6) {
            const q1: Point2D = { x: numX / denom, y: numY / denom };
            const chord = Math.hypot(p2.x - p0.x, p2.y - p0.y);
            const mx = (p0.x + p2.x) * 0.5;
            const my = (p0.y + p2.y) * 0.5;
            if (Math.hypot(q1.x - mx, q1.y - my) <= Math.max(chord * 0.9, 6)) {
              const cand: Extract<CurveSegment, { type: 'quadratic' }> = {
                type: 'quadratic',
                p0,
                p1: q1,
                p2,
              };
              let maxErr = 0;
              for (let k = 1; k < allPts.length - 1; k++) {
                const t = cumLen[k] / totalLen;
                const qp = evalQuadPt(cand, t);
                const err = Math.hypot(qp.x - allPts[k].x, qp.y - allPts[k].y);
                if (err > maxErr) maxErr = err;
                if (maxErr > qPairTol) break;
              }
              if (maxErr <= qPairTol) {
                const taStart = segStartTangent(a);
                const tbEnd = segEndTangent(b);
                const qcStart = segStartTangent(cand);
                const qcEnd = segEndTangent(cand);
                const startOk =
                  !taStart || !qcStart || taStart.x * qcStart.x + taStart.y * qcStart.y >= cosEndTanLimit;
                const endOk =
                  !tbEnd || !qcEnd || tbEnd.x * qcEnd.x + tbEnd.y * qcEnd.y >= cosEndTanLimit;
                // Avoid collapsing an entire closed loop to fewer than 2 curves
                const minKeep = isClosed && step2.length === 0 && step1.length === 2 ? false : true;
                if (startOk && endOk && minKeep) {
                  step2.push(cand);
                  changed = true;
                  i += 2;
                  continue;
                }
              }
            }
          }
        }
      }
    }
    step2.push(a);
    i++;
  }

  return changed ? step2 : segments;
}

interface LineResidualStats {
  chordLen: number;
  maxPerp: number;
  rmsPerp: number;
  zeroCrossings: number;
}

function measureLineResiduals(
  pts: Point2D[],
  lo: number,
  hi: number,
  line: { mx: number; my: number; ux: number; uy: number }
): LineResidualStats {
  const count = hi - lo + 1;
  if (count <= 0) {
    return { chordLen: 0, maxPerp: 0, rmsPerp: 0, zeroCrossings: 0 };
  }
  const chordLen = Math.hypot(pts[hi].x - pts[lo].x, pts[hi].y - pts[lo].y);
  let maxPerp = 0;
  let sumSq = 0;
  let lastSign = 0;
  let zeroCrossings = 0;
  const hyst = 0.06;
  for (let i = lo; i <= hi; i++) {
    const sd = -(pts[i].x - line.mx) * line.uy + (pts[i].y - line.my) * line.ux;
    const a = Math.abs(sd);
    if (a > maxPerp) maxPerp = a;
    sumSq += sd * sd;
    if (sd >= hyst) {
      if (lastSign === -1) zeroCrossings++;
      lastSign = 1;
    } else if (sd <= -hyst) {
      if (lastSign === 1) zeroCrossings++;
      lastSign = -1;
    }
  }
  return {
    chordLen,
    maxPerp,
    rmsPerp: Math.sqrt(sumSq / count),
    zeroCrossings,
  };
}

interface SubpixelStraightRun {
  start: number;
  end: number; // inclusive index into ring array
  mx: number;
  my: number;
  ux: number; // oriented from start -> end
  uy: number;
  kind: 'flat' | 'staircase';
}

function findSubpixelStraightRuns(
  ring: Point2D[],
  isClosed: boolean,
  errorTol: number
): SubpixelStraightRun[] {
  const n = ring.length;
  if (n < 8) return [];

  const at = (i: number) => (isClosed ? ((i % n) + n) % n : i);
  const used = new Uint8Array(n);
  const runs: SubpixelStraightRun[] = [];

  const orientLine = (
    lo: number,
    hi: number,
    line: { mx: number; my: number; ux: number; uy: number }
  ) => {
    const p0 = ring[at(lo)];
    const p1 = ring[at(hi)];
    let ux = line.ux;
    let uy = line.uy;
    if ((p1.x - p0.x) * ux + (p1.y - p0.y) * uy < 0) {
      ux = -ux;
      uy = -uy;
    }
    return { mx: line.mx, my: line.my, ux, uy };
  };

  const fitSlicePca = (lo: number, hi: number) => {
    const slice: Point2D[] = [];
    for (let i = lo; i <= hi; i++) slice.push(ring[at(i)]);
    return fitLinePca(slice);
  };

  const perpDist = (
    p: Point2D,
    line: { mx: number; my: number; ux: number; uy: number }
  ) => -(p.x - line.mx) * line.uy + (p.y - line.my) * line.ux;

  const isRunAvailable = (lo: number, hi: number) => {
    for (let i = lo; i <= hi; i++) {
      if (used[at(i)]) return false;
    }
    return true;
  };

  const markRunUsed = (lo: number, hi: number) => {
    for (let i = lo; i <= hi; i++) used[at(i)] = 1;
  };

  const computeStatsWrap = (
    lo: number,
    hi: number,
    line: { mx: number; my: number; ux: number; uy: number }
  ): LineResidualStats => {
    const count = hi - lo + 1;
    const p0 = ring[at(lo)];
    const p1 = ring[at(hi)];
    const chordLen = Math.hypot(p1.x - p0.x, p1.y - p0.y);
    let maxPerp = 0;
    let sumSq = 0;
    let lastSign = 0;
    let zeroCrossings = 0;
    const hyst = 0.06;
    for (let i = lo; i <= hi; i++) {
      const sd = perpDist(ring[at(i)], line);
      const a = Math.abs(sd);
      if (a > maxPerp) maxPerp = a;
      sumSq += sd * sd;
      if (sd >= hyst) {
        if (lastSign === -1) zeroCrossings++;
        lastSign = 1;
      } else if (sd <= -hyst) {
        if (lastSign === 1) zeroCrossings++;
        lastSign = -1;
      }
    }
    return { chordLen, maxPerp, rmsPerp: Math.sqrt(sumSq / count), zeroCrossings };
  };

  const stairMaxTol = Math.min(0.72, Math.max(0.58, errorTol * 1.55));
  const stairRmsTol = Math.min(0.38, Math.max(0.30, errorTol * 0.80));

  // Pass A: Long shallow staircase-straight runs (e.g. 1px-2px anti-aliased diagonal lines)
  const stairSeedLen = Math.min(48, n);
  if (n >= 28) {
    let i = 0;
    const maxStart = isClosed ? n : n - stairSeedLen;
    while (i <= maxStart - (isClosed ? 1 : 0)) {
      if (used[at(i)]) {
        i++;
        continue;
      }
      const hiSeed = i + stairSeedLen - 1;
      if (!isClosed && hiSeed >= n) break;
      if (!isRunAvailable(i, hiSeed)) {
        i++;
        continue;
      }
      const seedLine = fitSlicePca(i, hiSeed);
      if (!seedLine) {
        i++;
        continue;
      }
      const seedStats = computeStatsWrap(i, hiSeed, seedLine);
      if (
        seedStats.chordLen < 24 ||
        seedStats.maxPerp > stairMaxTol ||
        seedStats.rmsPerp > stairRmsTol
      ) {
        i += 2;
        continue;
      }

      // Extend symmetrically while points remain inside the staircase band
      let lo = i;
      let hi = hiSeed;
      let line = seedLine;
      const minLo = isClosed ? i - (n - stairSeedLen) : 0;
      const maxHi = isClosed ? i + n - 1 : n - 1;
      for (let pass = 0; pass < 2; pass++) {
        while (hi < maxHi && !used[at(hi + 1)]) {
          const d = Math.abs(perpDist(ring[at(hi + 1)], line));
          if (d <= stairMaxTol) {
            hi++;
          } else {
            break;
          }
        }
        while (lo > minLo && !used[at(lo - 1)]) {
          const d = Math.abs(perpDist(ring[at(lo - 1)], line));
          if (d <= stairMaxTol) {
            lo--;
          } else {
            break;
          }
        }
        const refit = fitSlicePca(lo, hi);
        if (!refit) break;
        line = refit;
      }

      // Trim end-cap overshoot points where distance from the fitted line strictly spikes near ends
      while (hi - lo > 24 && Math.abs(perpDist(ring[at(hi)], line)) > stairMaxTol * 0.92) hi--;
      while (hi - lo > 24 && Math.abs(perpDist(ring[at(lo)], line)) > stairMaxTol * 0.92) lo++;

      const finalLine = fitSlicePca(lo, hi);
      if (finalLine) {
        const finalStats = computeStatsWrap(lo, hi, finalLine);
        if (
          finalStats.chordLen >= 28 &&
          finalStats.zeroCrossings >= 4 &&
          finalStats.maxPerp <= stairMaxTol &&
          finalStats.rmsPerp <= stairRmsTol
        ) {
          const o = orientLine(lo, hi, finalLine);
          runs.push({
            start: at(lo),
            end: at(hi),
            mx: o.mx,
            my: o.my,
            ux: o.ux,
            uy: o.uy,
            kind: 'staircase',
          });
          markRunUsed(lo, hi);
          i = Math.max(i + 1, hi + 1);
          continue;
        }
      }
      i += 2;
    }
  }

  // Pass B: Exact flat straight walls (preserves exact tangent points on rounded rectangles, capsules, stems)
  // Strict sub-0.06px residual guarantees gentle superellipses, circles, and organic inflection points stay smooth Cubics.
  const flatSeedLen = 7;
  if (n >= flatSeedLen + 2) {
    let i = 0;
    const maxStart = isClosed ? n - 1 : n - flatSeedLen;
    while (i <= maxStart) {
      if (used[at(i)]) {
        i++;
        continue;
      }
      const hiSeed = i + flatSeedLen - 1;
      if (!isClosed && hiSeed >= n) break;
      if (!isRunAvailable(i, hiSeed)) {
        i++;
        continue;
      }
      const seedLine = fitSlicePca(i, hiSeed);
      if (!seedLine) {
        i++;
        continue;
      }
      const seedStats = computeStatsWrap(i, hiSeed, seedLine);
      if (seedStats.chordLen < 4.5 || seedStats.maxPerp > 0.025) {
        i++;
        continue;
      }

      let lo = i;
      let hi = hiSeed;
      let line = seedLine;
      const minLo = isClosed ? i - (n - flatSeedLen) : 0;
      const maxHi = isClosed ? i + n - 1 : n - 1;

      const canExtend = (idx: number, nextIdx: number, curLine: typeof line): boolean => {
        if (used[at(idx)]) return false;
        const d = perpDist(ring[at(idx)], curLine);
        const ad = Math.abs(d);
        if (ad <= 0.045) return true;
        if (ad <= 0.085) {
          // Stop strictly at the tangent point if the following point curves farther out the same side
          const inBounds = nextIdx >= minLo && nextIdx <= maxHi && !used[at(nextIdx)];
          if (!inBounds) return false;
          const dNext = perpDist(ring[at(nextIdx)], curLine);
          if (d * dNext > 0 && Math.abs(dNext) > ad + 0.015) return false;
          return true;
        }
        return false;
      };

      for (let pass = 0; pass < 2; pass++) {
        while (hi < maxHi && canExtend(hi + 1, hi + 2, line)) {
          hi++;
        }
        while (lo > minLo && canExtend(lo - 1, lo - 2, line)) {
          lo--;
        }
        const refit = fitSlicePca(lo, hi);
        if (!refit) break;
        line = refit;
      }

      // Trim any curving shoulder point at the ends so tangent points sit crisply on the flat wall
      while (hi - lo > 6 && Math.abs(perpDist(ring[at(hi)], line)) > 0.05) hi--;
      while (hi - lo > 6 && Math.abs(perpDist(ring[at(lo)], line)) > 0.05) lo++;

      let finalLine = fitSlicePca(lo, hi);
      if (finalLine) {
        let finalStats = computeStatsWrap(lo, hi, finalLine);
        if (finalStats.chordLen < 22 && finalStats.maxPerp > 0.025) {
          // For shorter walls (12-22px), trim shoulder points tighter to avoid rejecting a dead-flat wall
          // because of 1 curving tangent-entry point that crept within 0.045px.
          while (hi - lo > 10 && Math.abs(perpDist(ring[at(hi)], finalLine)) > 0.025) hi--;
          while (hi - lo > 10 && Math.abs(perpDist(ring[at(lo)], finalLine)) > 0.025) lo++;
          const tighter = fitSlicePca(lo, hi);
          if (tighter) {
            finalLine = tighter;
            finalStats = computeStatsWrap(lo, hi, finalLine);
          }
        }
        const okShort =
          finalStats.chordLen >= 12 &&
          finalStats.maxPerp <= 0.025 &&
          finalStats.rmsPerp <= 0.012;
        const okLong =
          finalStats.chordLen >= 22 &&
          finalStats.maxPerp <= 0.06 &&
          finalStats.rmsPerp <= 0.025;
        if (okShort || okLong) {
          const o = orientLine(lo, hi, finalLine);
          runs.push({
            start: at(lo),
            end: at(hi),
            mx: o.mx,
            my: o.my,
            ux: o.ux,
            uy: o.uy,
            kind: 'flat',
          });
          markRunUsed(lo, hi);
          i = Math.max(i + 1, hi + 1);
          continue;
        }
      }
      i++;
    }
  }

  if (runs.length === 0) return runs;

  // Sort runs in contour order and merge adjacent collinear flat walls split by a single tiny jitter point
  runs.sort((a, b) => a.start - b.start);
  const merged: SubpixelStraightRun[] = [runs[0]];
  for (let k = 1; k < runs.length; k++) {
    const prev = merged[merged.length - 1];
    const curr = runs[k];
    const gap = curr.start - prev.end;
    if (
      prev.kind === 'flat' &&
      curr.kind === 'flat' &&
      gap >= 0 &&
      gap <= 3 &&
      prev.ux * curr.ux + prev.uy * curr.uy > 0.999
    ) {
      const combLine = fitSlicePca(prev.start, curr.end);
      if (combLine) {
        const cs = computeStatsWrap(prev.start, curr.end, combLine);
        if (cs.maxPerp <= 0.06 && cs.rmsPerp <= 0.025) {
          const o = orientLine(prev.start, curr.end, combLine);
          merged[merged.length - 1] = {
            start: prev.start,
            end: curr.end,
            mx: o.mx,
            my: o.my,
            ux: o.ux,
            uy: o.uy,
            kind: 'flat',
          };
          continue;
        }
      }
    }
    merged.push(curr);
  }
  if (isClosed && merged.length >= 2) {
    const first = merged[0];
    const last = merged[merged.length - 1];
    const gap = (first.start + n) - last.end;
    if (
      first.kind === 'flat' &&
      last.kind === 'flat' &&
      gap >= 0 &&
      gap <= 3 &&
      last.ux * first.ux + last.uy * first.uy > 0.999
    ) {
      const combLine = fitSlicePca(last.start, first.end + n);
      if (combLine) {
        const cs = computeStatsWrap(last.start, first.end + n, combLine);
        if (cs.maxPerp <= 0.06 && cs.rmsPerp <= 0.025) {
          const o = orientLine(last.start, first.end + n, combLine);
          merged[0] = {
            start: last.start,
            end: first.end,
            mx: o.mx,
            my: o.my,
            ux: o.ux,
            uy: o.uy,
            kind: 'flat',
          };
          merged.pop();
        }
      }
    }
  }
  return merged;
}

function projectPointOntoLine(
  p: Point2D,
  line: { mx: number; my: number; ux: number; uy: number }
): Point2D {
  const t = (p.x - line.mx) * line.ux + (p.y - line.my) * line.uy;
  return { x: line.mx + t * line.ux, y: line.my + t * line.uy };
}

function fitWithAnchoredStraightWalls(
  subSlice: Point2D[],
  isSpanClosed: boolean,
  allowed: Record<CurvePrimitiveType, boolean>,
  errorTol: number
): { segments: CurveSegment[]; overrideRing: Point2D[] } | null {
  if (!allowed.line || (!allowed.cubic && !allowed.circular_arc)) return null;
  const ring = isSpanClosed ? subSlice.slice(0, -1) : subSlice;
  const n = ring.length;
  if (n < 16) return null;

  const runs = findSubpixelStraightRuns(ring, isSpanClosed, errorTol);
  if (runs.length === 0) return null;

  // Require a meaningful straight wall structure before overriding the default fit
  const hasStaircase = runs.some((r) => r.kind === 'staircase');
  if (!hasStaircase && runs.length < (isSpanClosed ? 2 : 1)) return null;

  const out: CurveSegment[] = [];
  const fitTol = Math.max(0.24, errorTol * 0.90);

  const buildArcPts = (fromIdx: number, toIdx: number): Point2D[] => {
    const pts: Point2D[] = [];
    let cur = fromIdx;
    while (true) {
      pts.push(ring[cur]);
      if (cur === toIdx) break;
      cur = (cur + 1) % n;
      if (pts.length > n + 2) break;
    }
    return pts;
  };

  const emitGap = (
    fromIdx: number,
    toIdx: number,
    pStart: Point2D,
    pEnd: Point2D,
    prevWall: SubpixelStraightRun | null,
    nextWall: SubpixelStraightRun | null
  ) => {
    if (fromIdx === toIdx && Math.hypot(pEnd.x - pStart.x, pEnd.y - pStart.y) < 1e-3) {
      return;
    }
    const rawGap = buildArcPts(fromIdx, toIdx);
    const denseSub = rawGap.map((p) => ({ ...p }));
    if (denseSub.length >= 1) denseSub[0] = { ...pStart };
    if (denseSub.length >= 2) denseSub[denseSub.length - 1] = { ...pEnd };
    const chord = Math.hypot(pEnd.x - pStart.x, pEnd.y - pStart.y);

    if (chord < 0.01) return;

    if (prevWall && nextWall && denseSub.length >= 4 && chord > 2.5) {
      const cornerArcTol = Math.min(0.42, Math.max(0.28, errorTol * 0.85));
      const candidateArc = tryFitCircularArc(denseSub, pStart, pEnd, cornerArcTol, chord);
      if (candidateArc && candidateArc.type === 'circular_arc') {
        const { cx, cy, r, sweep } = candidateArc;
        const dx0 = pStart.x - cx;
        const dy0 = pStart.y - cy;
        const dx1 = pEnd.x - cx;
        const dy1 = pEnd.y - cy;
        const arcT0x = (sweep === 1 ? -dy0 : dy0) / r;
        const arcT0y = (sweep === 1 ? dx0 : -dx0) / r;
        const arcT1x = (sweep === 1 ? -dy1 : dy1) / r;
        const arcT1y = (sweep === 1 ? dx1 : -dx1) / r;
        if (
          arcT0x * prevWall.ux + arcT0y * prevWall.uy > 0.985 &&
          arcT1x * nextWall.ux + arcT1y * nextWall.uy > 0.985
        ) {
          if (allowed.circular_arc) {
            out.push(candidateArc);
          } else {
            out.push(...circularArcToCubics(candidateArc));
          }
          return;
        }
      }

      if (allowed.cubic) {
        const singleCubic = tryFitSingleG1Cubic(
          denseSub,
          pStart,
          pEnd,
          prevWall.ux,
          prevWall.uy,
          nextWall.ux,
          nextWall.uy,
          Math.max(0.48, errorTol * 1.1)
        );
        if (singleCubic) {
          out.push(singleCubic);
          return;
        }
      }
    }

    if (allowed.cubic) {
      const tStartOpt = prevWall ? { x: prevWall.ux, y: prevWall.uy } : undefined;
      const tEndOpt = nextWall ? { x: -nextWall.ux, y: -nextWall.uy } : undefined;
      if (denseSub.length <= 2) {
        out.push({ type: 'line', p0: pStart, p1: pEnd });
      } else if (
        prevWall &&
        nextWall &&
        Math.hypot(pEnd.x - pStart.x, pEnd.y - pStart.y) < 3.5 &&
        denseSub.length <= 4
      ) {
        out.push({ type: 'line', p0: pStart, p1: pEnd });
      } else {
        const fitted = fitCubicSplineSchneider(denseSub, fitTol, tStartOpt, tEndOpt);
        if (fitted.length > 0) {
          out.push(...fitted);
        } else {
          out.push({ type: 'line', p0: pStart, p1: pEnd });
        }
      }
    } else if (allowed.circular_arc) {
      if (denseSub.length >= 4 && chord > 2) {
        const arc = tryFitCircularArc(
          denseSub,
          pStart,
          pEnd,
          Math.max(0.45, errorTol * 1.8),
          chord
        );
        if (arc) {
          out.push(arc);
          return;
        }
      }
      for (let k = 0; k < denseSub.length - 1; k++) {
        out.push({ type: 'line', p0: denseSub[k], p1: denseSub[k + 1] });
      }
    }
  };

  // Snap wall endpoints onto their PCA lines (never moving fixed endpoints of open spans!)
  const wallStartPts = runs.map((r) => {
    if (!isSpanClosed && r.start === 0) return { ...ring[0] };
    return projectPointOntoLine(ring[r.start], r);
  });
  const wallEndPts = runs.map((r) => {
    if (!isSpanClosed && r.end === n - 1) return { ...ring[n - 1] };
    return projectPointOntoLine(ring[r.end], r);
  });

  if (isSpanClosed) {
    for (let k = 0; k < runs.length; k++) {
      const r = runs[k];
      out.push({ type: 'line', p0: wallStartPts[k], p1: wallEndPts[k] });
      const nextK = (k + 1) % runs.length;
      emitGap(
        r.end,
        runs[nextK].start,
        wallEndPts[k],
        wallStartPts[nextK],
        r,
        runs[nextK]
      );
    }
  } else {
    if (runs[0].start > 0) {
      emitGap(0, runs[0].start, { ...ring[0] }, wallStartPts[0], null, runs[0]);
    }
    for (let k = 0; k < runs.length; k++) {
      const r = runs[k];
      out.push({ type: 'line', p0: wallStartPts[k], p1: wallEndPts[k] });
      if (k + 1 < runs.length) {
        emitGap(
          r.end,
          runs[k + 1].start,
          wallEndPts[k],
          wallStartPts[k + 1],
          r,
          runs[k + 1]
        );
      }
    }
    const lastR = runs[runs.length - 1];
    if (lastR.end < n - 1) {
      emitGap(
        lastR.end,
        n - 1,
        wallEndPts[runs.length - 1],
        { ...ring[n - 1] },
        lastR,
        null
      );
    }
  }

  if (out.length === 0) return null;

  const overrideRing = out.map((s) => ({ ...s.p0 }));
  if (isSpanClosed) {
    overrideRing.push({ ...out[0].p0 });
  } else {
    const last = out[out.length - 1];
    const endPt =
      last.type === 'line'
        ? last.p1
        : last.type === 'cubic'
          ? last.p3
          : last.type === 'quadratic'
            ? last.p2
            : last.p1;
    overrideRing.push({ ...endPt });
  }

  return { segments: out, overrideRing };
}

function fitSmoothSpan(
  span: Point2D[],
  subSlice: Point2D[],
  idxMap: number[],
  allowed: Record<CurvePrimitiveType, boolean>,
  errorTol: number
): { segments: CurveSegment[]; overrideRing?: Point2D[] } {
  if (span.length < 2) return { segments: [] };
  const p0 = span[0];
  const pLast = span[span.length - 1];
  const n = span.length;
  const m = n - 1;
  const isSpanClosed =
    n >= 4 && Math.hypot(pLast.x - p0.x, pLast.y - p0.y) < 0.05;

  // 0. Exact closed-loop circle detection on dense subpixel points
  if (
    isSpanClosed &&
    subSlice.length >= 12 &&
    (allowed.circular_arc || allowed.cubic)
  ) {
    const ringSub = subSlice.slice(0, -1);
    const circle = fitCircleLeastSquares(ringSub);
    const circleTol = Math.min(1.6, Math.max(0.36, errorTol * 0.85));
    if (
      circle &&
      circle.r >= 4 &&
      circle.r <= 3000 &&
      circle.maxErr <= circleTol
    ) {
      // Verify 360-degree sweep via signed polygon area & quadrant coverage
      let area2 = 0;
      let quadMask = 0;
      for (let i = 0; i < ringSub.length; i++) {
        const a = ringSub[i];
        const b = ringSub[(i + 1) % ringSub.length];
        area2 += a.x * b.y - b.x * a.y;
        const dx = a.x - circle.cx;
        const dy = a.y - circle.cy;
        if (dx >= 0 && dy >= 0) quadMask |= 1;
        else if (dx < 0 && dy >= 0) quadMask |= 2;
        else if (dx < 0 && dy < 0) quadMask |= 4;
        else quadMask |= 8;
      }
      const area = Math.abs(area2) * 0.5;
      const expectedArea = Math.PI * circle.r * circle.r;
      if (quadMask === 15 && Math.abs(area - expectedArea) <= expectedArea * 0.12) {
        const sweep: 0 | 1 = area2 >= 0 ? 1 : 0;
        const { cx, cy, r } = circle;
        const ringCount = Math.max(12, Math.min(24, Math.round(r / 5) * 4));
        const overrideRing: Point2D[] = [];
        for (let k = 0; k < ringCount; k++) {
          const theta = (sweep === 1 ? 1 : -1) * ((k * 2 * Math.PI) / ringCount) + Math.PI;
          overrideRing.push({
            x: cx + r * Math.cos(theta),
            y: cy + r * Math.sin(theta),
          });
        }
        overrideRing.push({ ...overrideRing[0] });

        if (allowed.circular_arc) {
          const leftPt: Point2D = { x: cx - r, y: cy };
          const rightPt: Point2D = { x: cx + r, y: cy };
          return {
            segments: [
              {
                type: 'circular_arc',
                p0: leftPt,
                p1: rightPt,
                r,
                largeArc: 0,
                sweep,
                cx,
                cy,
              },
              {
                type: 'circular_arc',
                p0: rightPt,
                p1: leftPt,
                r,
                largeArc: 0,
                sweep,
                cx,
                cy,
              },
            ],
            overrideRing,
          };
        }

        // Exact 4-quadrant kappa Bezier circle when circular_arc is disabled (e.g. Illustrator preset)
        const kappa = 0.5522847498 * r;
        const leftPt: Point2D = { x: cx - r, y: cy };
        const topPt: Point2D = { x: cx, y: cy - r };
        const rightPt: Point2D = { x: cx + r, y: cy };
        const botPt: Point2D = { x: cx, y: cy + r };
        if (sweep === 1) {
          return {
            segments: [
              { type: 'cubic', p0: leftPt, p1: { x: cx - r, y: cy - kappa }, p2: { x: cx - kappa, y: cy - r }, p3: topPt },
              { type: 'cubic', p0: topPt, p1: { x: cx + kappa, y: cy - r }, p2: { x: cx + r, y: cy - kappa }, p3: rightPt },
              { type: 'cubic', p0: rightPt, p1: { x: cx + r, y: cy + kappa }, p2: { x: cx + kappa, y: cy + r }, p3: botPt },
              { type: 'cubic', p0: botPt, p1: { x: cx - kappa, y: cy + r }, p2: { x: cx - r, y: cy + kappa }, p3: leftPt },
            ],
            overrideRing,
          };
        }
        return {
          segments: [
            { type: 'cubic', p0: leftPt, p1: { x: cx - r, y: cy + kappa }, p2: { x: cx - kappa, y: cy + r }, p3: botPt },
            { type: 'cubic', p0: botPt, p1: { x: cx + kappa, y: cy + r }, p2: { x: cx + r, y: cy + kappa }, p3: rightPt },
            { type: 'cubic', p0: rightPt, p1: { x: cx + r, y: cy - kappa }, p2: { x: cx + kappa, y: cy - r }, p3: topPt },
            { type: 'cubic', p0: topPt, p1: { x: cx - kappa, y: cy - r }, p2: { x: cx - r, y: cy - kappa }, p3: leftPt },
          ],
          overrideRing,
        };
      }
    }
  }

  // Check if entire open span is collinear (true straight edge vs curved arc bow)
  const chordLen = Math.hypot(pLast.x - p0.x, pLast.y - p0.y);
  if (!isSpanClosed && span.length === 2 && subSlice.length <= 3) {
    if (allowed.line) {
      return { segments: [{ type: 'line', p0, p1: pLast }] };
    }
    if (allowed.cubic) {
      return {
        segments: [
          {
            type: 'cubic',
            p0,
            p1: lerpPoint(p0, pLast, 1 / 3),
            p2: lerpPoint(p0, pLast, 2 / 3),
            p3: pLast,
          },
        ],
      };
    }
    if (allowed.quadratic) {
      return { segments: [{ type: 'quadratic', p0, p1: lerpPoint(p0, pLast, 0.5), p2: pLast }] };
    }
    return { segments: [{ type: 'line', p0, p1: pLast }] };
  }

  let maxLineErr = 0;
  let maxErrIdx = 0;
  let maxPos = 0;
  let maxNeg = 0;
  let midMaxErr = 0;
  const errCheckPts = subSlice.length >= 3 ? subSlice : span;
  const midLo = Math.max(1, Math.floor(errCheckPts.length * 0.25));
  const midHi = Math.min(errCheckPts.length - 2, Math.ceil(errCheckPts.length * 0.75));
  for (let i = 1; i < errCheckPts.length - 1; i++) {
    const sd = signedPointToLineDist(errCheckPts[i], p0, pLast);
    if (sd > maxPos) maxPos = sd;
    if (sd < maxNeg) maxNeg = sd;
    const absSd = Math.abs(sd);
    if (absSd > maxLineErr) {
      maxLineErr = absSd;
      maxErrIdx = i;
    }
    if (i >= midLo && i <= midHi) {
      midMaxErr = Math.max(midMaxErr, absSd);
    }
  }

  const peakFrac = errCheckPts.length > 2 ? maxErrIdx / (errCheckPts.length - 1) : 0.5;
  const isInteriorPeak = peakFrac >= 0.2 && peakFrac <= 0.8;
  const isSingleSided =
    (maxPos > 0.115 && Math.abs(maxNeg) < 0.085) ||
    (Math.abs(maxNeg) > 0.115 && maxPos < 0.085);
  const isRealArcBow =
    chordLen >= 3.0 &&
    isSingleSided &&
    isInteriorPeak &&
    midMaxErr >= Math.max(0.115, chordLen * 0.010) &&
    midMaxErr >= maxLineErr * 0.62;
  const straightTol = Math.min(0.75, Math.max(0.24, chordLen * 0.021));
  if (
    !isSpanClosed &&
    allowed.line &&
    !isRealArcBow &&
    (maxLineErr <= straightTol || (span.length === 2 && midMaxErr <= straightTol))
  ) {
    return { segments: [{ type: 'line', p0, p1: pLast }] };
  }

  // Try fitting Circular Arc on open curved spans (using dense subSlice least-squares fit)
  const arcTol = allowed.cubic
    ? Math.min(0.42, Math.max(0.30, errorTol * 0.80))
    : errorTol * 1.15;
  if (
    !isSpanClosed &&
    (allowed.circular_arc || allowed.cubic) &&
    errCheckPts.length >= 5 &&
    chordLen > 3 &&
    maxLineErr >= 0.28
  ) {
    const arcFit = tryFitCircularArc(errCheckPts, p0, pLast, arcTol, chordLen);
    if (arcFit) {
      if (allowed.circular_arc) {
        return { segments: [arcFit] };
      }
      if (allowed.cubic && arcFit.type === 'circular_arc') {
        return { segments: circularArcToCubics(arcFit) };
      }
    }
  }

  if (!isSpanClosed && span.length === 2 && allowed.line && !isRealArcBow) {
    return { segments: [{ type: 'line', p0, p1: pLast }] };
  }

  // Try fitting Elliptical Arc only when cubic is disabled or fit is tight (against dense sub-pixel contour)
  if (
    !isSpanClosed &&
    allowed.elliptical_arc &&
    errCheckPts.length >= 6 &&
    chordLen > 6 &&
    maxLineErr >= 2.0
  ) {
    const ellTol = allowed.cubic ? Math.min(0.28, errorTol * 0.65) : errorTol * 0.9;
    const ellFit = tryFitEllipticalArc(errCheckPts, ellTol);
    if (ellFit) return { segments: [ellFit] };
  }

  // Try fitting compact Quadratic Bézier whenever quadratic curves are allowed
  if (!isSpanClosed && allowed.quadratic && span.length >= 4 && span.length <= 12 && chordLen > 2) {
    const mid = span[Math.floor(span.length / 2)];
    const ctrl = {
      x: 2 * mid.x - 0.5 * (p0.x + pLast.x),
      y: 2 * mid.y - 0.5 * (p0.y + pLast.y),
    };
    const ctrlOffset = Math.hypot(
      ctrl.x - (p0.x + pLast.x) * 0.5,
      ctrl.y - (p0.y + pLast.y) * 0.5
    );
    const err = measureQuadraticError(span, p0, ctrl, pLast);
    const qLimit = allowed.cubic ? errorTol * 0.9 : errorTol * 1.15;
    if (err <= qLimit && ctrlOffset <= chordLen * 0.65) {
      return { segments: [{ type: 'quadratic', p0, p1: ctrl, p2: pLast }] };
    }
  }

  // Anchor exact straight walls & shallow staircase runs directly from dense subpixel contour
  // so Douglas-Peucker splits never break vertical/horizontal walls or skew rounded-corner tangents.
  if (allowed.line && (allowed.cubic || allowed.circular_arc) && subSlice.length >= 16) {
    const anchored = fitWithAnchoredStraightWalls(subSlice, isSpanClosed, allowed, errorTol);
    if (anchored) return anchored;
  }

  // Analyze chord lengths & genuinely flat straight walls inside compound smooth spans
  const segLengths = new Float64Array(m);
  const segUnitX = new Float64Array(m);
  const segUnitY = new Float64Array(m);
  const segSubMaxDev = new Float64Array(m);
  const segSubSingleSided = new Uint8Array(m);

  for (let i = 0; i < m; i++) {
    const dx = span[i + 1].x - span[i].x;
    const dy = span[i + 1].y - span[i].y;
    const len = Math.hypot(dx, dy);
    segLengths[i] = len;
    if (len > 0.001) {
      segUnitX[i] = dx / len;
      segUnitY[i] = dy / len;
    }
    const subStart = idxMap[i] ?? 0;
    const subEnd = idxMap[i + 1] ?? subSlice.length - 1;
    let maxDev = 0;
    let maxPos = 0;
    let maxNeg = 0;
    for (let k = subStart + 1; k < subEnd; k++) {
      const sd = signedPointToLineDist(subSlice[k], span[i], span[i + 1]);
      if (sd > maxPos) maxPos = sd;
      if (sd < maxNeg) maxNeg = sd;
      maxDev = Math.max(maxDev, Math.abs(sd));
    }
    segSubMaxDev[i] = maxDev;
    segSubSingleSided[i] =
      (maxPos > 0.09 && Math.abs(maxNeg) < 0.045) ||
      (Math.abs(maxNeg) > 0.09 && maxPos < 0.045)
        ? 1
        : 0;
  }

  // Only treat a chord as a straight wall when the underlying subpixel contour genuinely lies flat
  // without single-sided arc bowing — never flatten curved organic arcs!
  const maxWallTol = Math.max(0.45, errorTol * 0.80);
  const isStraight = new Uint8Array(m);
  for (let i = 0; i < m; i++) {
    const lenCurr = segLengths[i];
    const wallDevTol = Math.min(maxWallTol, Math.max(0.18, lenCurr * 0.005));
    if (lenCurr < 10 || segSubMaxDev[i] > wallDevTol) continue;
    const prevIdx = isSpanClosed ? (i - 1 + m) % m : i - 1;
    const nextIdx = isSpanClosed ? (i + 1) % m : i + 1;
    const lenIn = prevIdx >= 0 ? segLengths[prevIdx] : 0;
    const lenOut = nextIdx < m ? segLengths[nextIdx] : 0;
    const isTrulyFlatOscillation =
      lenCurr >= 20 &&
      segSubMaxDev[i] <= 0.16 &&
      segSubSingleSided[i] === 0;
    if (
      lenCurr > 48 ||
      isTrulyFlatOscillation ||
      (lenCurr > 16 &&
        !segSubSingleSided[i] &&
        ((lenIn > 0.5 && lenCurr > lenIn * 2.6) ||
          (lenOut > 0.5 && lenCurr > lenOut * 2.6)))
    ) {
      isStraight[i] = 1;
    }
  }

  // If a closed span mixes straight walls and curved corners, rotate so index 0 starts on a straight wall
  // so no corner arc is split across the closed-loop seam.
  if (isSpanClosed && isStraight[0] === 0) {
    let rotIdx = -1;
    for (let i = 1; i < m; i++) {
      if (isStraight[i] === 1) {
        rotIdx = i;
        break;
      }
    }
    if (rotIdx > 0) {
      const rotSpan = [...span.slice(rotIdx, m), ...span.slice(0, rotIdx), { ...span[rotIdx] }];
      const subOffset = idxMap[rotIdx] ?? 0;
      const ringSubLen = Math.max(1, subSlice.length - 1);
      const rotSub = [
        ...subSlice.slice(subOffset, ringSubLen),
        ...subSlice.slice(0, subOffset),
        { ...subSlice[subOffset] },
      ];
      const rotIdxMap = new Array<number>(n);
      for (let k = 0; k < m; k++) {
        if (k < m - rotIdx) {
          rotIdxMap[k] = (idxMap[rotIdx + k] ?? 0) - subOffset;
        } else {
          rotIdxMap[k] = (ringSubLen - subOffset) + (idxMap[k - (m - rotIdx)] ?? 0);
        }
      }
      rotIdxMap[m] = ringSubLen;

      const rotLengths = new Float64Array(m);
      const rotUnitX = new Float64Array(m);
      const rotUnitY = new Float64Array(m);
      const rotMaxDev = new Float64Array(m);
      const rotStraight = new Uint8Array(m);
      for (let k = 0; k < m; k++) {
        const src = (rotIdx + k) % m;
        rotLengths[k] = segLengths[src];
        rotUnitX[k] = segUnitX[src];
        rotUnitY[k] = segUnitY[src];
        rotMaxDev[k] = segSubMaxDev[src];
        rotStraight[k] = isStraight[src];
      }
      span = rotSpan;
      subSlice = rotSub;
      idxMap = rotIdxMap;
      segLengths.set(rotLengths);
      segUnitX.set(rotUnitX);
      segUnitY.set(rotUnitY);
      segSubMaxDev.set(rotMaxDev);
      isStraight.set(rotStraight);
    }
  }

  // CAD/CNC piecewise mode when Cubic is disallowed but Circular Arc is enabled
  if (!allowed.cubic && allowed.circular_arc) {
    const out: CurveSegment[] = [];
    let i = 0;
    while (i < m) {
      if (segLengths[i] < 0.01) {
        i++;
        continue;
      }
      if (isStraight[i]) {
        out.push({ type: 'line', p0: span[i], p1: span[i + 1] });
        i++;
        continue;
      }
      let endIdx = i + 1;
      while (endIdx < m && !isStraight[endIdx]) {
        endIdx++;
      }
      let cursor = i;
      while (cursor < endIdx) {
        let fitted: CurveSegment | null = null;
        let stopAt = endIdx;
        while (stopAt >= cursor + 2) {
          const subStart = idxMap[cursor] ?? 0;
          const subEnd = idxMap[stopAt] ?? subSlice.length - 1;
          const denseSub = subSlice.slice(subStart, subEnd + 1);
          const subChord = Math.hypot(
            span[stopAt].x - span[cursor].x,
            span[stopAt].y - span[cursor].y
          );
          if (denseSub.length >= 4 && subChord > 2) {
            const candidateArc = tryFitCircularArc(
              denseSub,
              span[cursor],
              span[stopAt],
              Math.max(0.45, errorTol * 1.8),
              subChord
            );
            if (candidateArc) {
              fitted = candidateArc;
              break;
            }
          }
          stopAt--;
        }
        if (fitted) {
          out.push(fitted);
          cursor = stopAt;
        } else {
          out.push({ type: 'line', p0: span[cursor], p1: span[cursor + 1] });
          cursor++;
        }
      }
      i = endIdx;
    }
    return { segments: out };
  }

  // Fit smooth Cubic Bézier chain via error-bounded Schneider least-squares splines
  // with straight-wall preservation and single-primitive rounded corner merging
  if (allowed.cubic) {
    // Special case: closed organic loop with NO straight walls and NO sharp corners
    // Split cleanly at two opposite extreme anchors with continuous shared G1 tangents
    const hasAnyStraight = isStraight.some((v) => v === 1);
    if (isSpanClosed && !hasAnyStraight && subSlice.length >= 8) {
      const ringSub = subSlice.slice(0, -1);
      const rN = ringSub.length;
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      let minXi = 0, maxXi = 0, minYi = 0, maxYi = 0;
      for (let k = 0; k < rN; k++) {
        if (ringSub[k].x < minX) { minX = ringSub[k].x; minXi = k; }
        if (ringSub[k].x > maxX) { maxX = ringSub[k].x; maxXi = k; }
        if (ringSub[k].y < minY) { minY = ringSub[k].y; minY = ringSub[k].y; minYi = k; }
        if (ringSub[k].y > maxY) { maxY = ringSub[k].y; maxYi = k; }
      }
      const useX = (maxX - minX) >= (maxY - minY);
      const a0 = useX ? minXi : minYi;
      const a1 = useX ? maxXi : maxYi;

      if (a0 !== a1) {
        const buildClosedArc = (fromIdx: number, toIdx: number): Point2D[] => {
          const out: Point2D[] = [];
          let cur = fromIdx;
          while (true) {
            out.push(ringSub[cur]);
            if (cur === toIdx) break;
            cur = (cur + 1) % rN;
            if (out.length > rN + 2) break;
          }
          return out;
        };

        const tAt0 = estimateRingTangent(ringSub, a0, 4.0);
        const tAt1 = estimateRingTangent(ringSub, a1, 4.0);
        const arcA = buildClosedArc(a0, a1);
        const arcB = buildClosedArc(a1, a0);
        const fitTol = Math.max(0.24, errorTol * 0.90);
        const segsA = fitCubicSplineSchneider(arcA, fitTol, tAt0, { x: -tAt1.x, y: -tAt1.y });
        const segsB = fitCubicSplineSchneider(arcB, fitTol, tAt1, { x: -tAt0.x, y: -tAt0.y });
        const combined = [...segsA, ...segsB];
        if (combined.length >= 2) {
          const overrideRing = combined.map((s) => ({ ...s.p0 }));
          overrideRing.push({ ...combined[0].p0 });
          return { segments: combined, overrideRing };
        }
      }
    }

    const cubics: CurveSegment[] = [];
    const fitTol = Math.max(0.24, errorTol * 0.90);

    let i = 0;
    while (i < m) {
      if (segLengths[i] < 0.01) {
        i++;
        continue;
      }

      if (isStraight[i]) {
        const b = span[i];
        const c = span[i + 1];
        if (allowed.line) {
          cubics.push({ type: 'line', p0: b, p1: c });
        } else {
          cubics.push({
            type: 'cubic',
            p0: b,
            p1: lerpPoint(b, c, 1 / 3),
            p2: lerpPoint(b, c, 2 / 3),
            p3: c,
          });
        }
        i++;
        continue;
      }

      // Contiguous curved run [i .. endIdx]
      let endIdx = i + 1;
      while (endIdx < m && !isStraight[endIdx]) {
        endIdx++;
      }
      const nextWallIdx = endIdx < m ? endIdx : isSpanClosed ? 0 : -1;
      const hasPrevWall = i > 0 && isStraight[i - 1] === 1;
      const hasNextWall = nextWallIdx >= 0 && isStraight[nextWallIdx] === 1;

      const subStart = idxMap[i] ?? 0;
      const subEnd = idxMap[endIdx] ?? subSlice.length - 1;
      const denseSub = subSlice.slice(subStart, subEnd + 1);

      if (hasPrevWall && hasNextWall && endIdx - i >= 2) {
        const cornerChord = Math.hypot(
          span[endIdx].x - span[i].x,
          span[endIdx].y - span[i].y
        );
        const t0x = segUnitX[i - 1];
        const t0y = segUnitY[i - 1];
        const t3x = segUnitX[nextWallIdx];
        const t3y = segUnitY[nextWallIdx];

        if (denseSub.length >= 4 && cornerChord > 2.5) {
          // Prefer exact tangent-aligned Circular Arc when truly circular
          const cornerArcTol = Math.min(0.32, Math.max(0.24, errorTol * 0.7));
          const candidateArc =
            allowed.circular_arc || allowed.cubic
              ? tryFitCircularArc(denseSub, span[i], span[endIdx], cornerArcTol, cornerChord)
              : null;
          if (candidateArc && candidateArc.type === 'circular_arc') {
            const { cx, cy, r, sweep } = candidateArc;
            const dx0 = span[i].x - cx;
            const dy0 = span[i].y - cy;
            const dx1 = span[endIdx].x - cx;
            const dy1 = span[endIdx].y - cy;
            const arcT0x = (sweep === 1 ? -dy0 : dy0) / r;
            const arcT0y = (sweep === 1 ? dx0 : -dx0) / r;
            const arcT1x = (sweep === 1 ? -dy1 : dy1) / r;
            const arcT1y = (sweep === 1 ? dx1 : -dx1) / r;
            if (arcT0x * t0x + arcT0y * t0y > 0.992 && arcT1x * t3x + arcT1y * t3y > 0.992) {
              if (allowed.circular_arc) {
                cubics.push(candidateArc);
              } else {
                cubics.push(...circularArcToCubics(candidateArc));
              }
              i = endIdx;
              continue;
            }
          }

          // Otherwise fit a single G1-tangent-aligned Cubic Bézier across the rounded corner
          const singleCubic = tryFitSingleG1Cubic(
            denseSub,
            span[i],
            span[endIdx],
            t0x,
            t0y,
            t3x,
            t3y,
            Math.max(0.45, errorTol * 1.0)
          );
          if (singleCubic) {
            cubics.push(singleCubic);
            i = endIdx;
            continue;
          }
        }
      }

      // Fit smooth error-bounded Schneider G1 cubic spline directly against dense subpixel points
      const tStartOpt = hasPrevWall ? { x: segUnitX[i - 1], y: segUnitY[i - 1] } : undefined;
      const tEndOpt = hasNextWall ? { x: -segUnitX[nextWallIdx], y: -segUnitY[nextWallIdx] } : undefined;
      const fittedRun =
        denseSub.length >= 3
          ? fitCubicSplineSchneider(denseSub, fitTol, tStartOpt, tEndOpt)
          : fitCubicSplineSchneider(span.slice(i, endIdx + 1), fitTol, tStartOpt, tEndOpt);

      if (fittedRun.length > 0) {
        cubics.push(...fittedRun);
      } else {
        for (let k = i; k < endIdx; k++) {
          const b = span[k];
          const c = span[k + 1];
          cubics.push({
            type: 'cubic',
            p0: b,
            p1: lerpPoint(b, c, 1 / 3),
            p2: lerpPoint(b, c, 2 / 3),
            p3: c,
          });
        }
      }

      i = endIdx;
    }

    if (cubics.length >= 1) {
      const overrideRing = cubics.map((s) => ({ ...s.p0 }));
      if (isSpanClosed) {
        overrideRing.push({ ...cubics[0].p0 });
      } else {
        const last = cubics[cubics.length - 1];
        const endPt =
          last.type === 'line'
            ? last.p1
            : last.type === 'cubic'
              ? last.p3
              : last.type === 'quadratic'
                ? last.p2
                : last.p1;
        overrideRing.push({ ...endPt });
      }
      return { segments: cubics, overrideRing };
    }
    return { segments: cubics };
  }

  if (allowed.quadratic) {
    const quads: CurveSegment[] = [];
    for (let i = 0; i < span.length - 1; i++) {
      const a = span[i];
      const b = span[i + 1];
      quads.push({ type: 'quadratic', p0: a, p1: lerpPoint(a, b, 0.5), p2: b });
    }
    return { segments: quads };
  }

  const lines: CurveSegment[] = [];
  for (let i = 0; i < span.length - 1; i++) {
    lines.push({ type: 'line', p0: span[i], p1: span[i + 1] });
  }
  return { segments: lines };
}

function fitCircleLeastSquares(
  pts: Point2D[]
): { cx: number; cy: number; r: number; maxErr: number } | null {
  const n = pts.length;
  if (n < 3) return null;
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p.x;
    my += p.y;
  }
  mx /= n;
  my /= n;

  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  let sxz = 0;
  let syz = 0;
  for (const p of pts) {
    const dx = p.x - mx;
    const dy = p.y - my;
    const z = dx * dx + dy * dy;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
    sxz += dx * z;
    syz += dy * z;
  }

  const det = sxx * syy - sxy * sxy;
  if (Math.abs(det) < 1e-6) return null;

  const cx = mx + (0.5 * (sxz * syy - syz * sxy)) / det;
  const cy = my + (0.5 * (sxx * syz - sxy * sxz)) / det;
  if (!isFinite(cx) || !isFinite(cy)) return null;

  let sumR = 0;
  for (const p of pts) {
    sumR += Math.hypot(p.x - cx, p.y - cy);
  }
  const r = sumR / n;
  if (!isFinite(r) || r <= 0) return null;

  let maxErr = 0;
  for (const p of pts) {
    maxErr = Math.max(maxErr, Math.abs(Math.hypot(p.x - cx, p.y - cy) - r));
  }
  return { cx, cy, r, maxErr };
}

function circularArcToCubics(
  arc: Extract<CurveSegment, { type: 'circular_arc' }>
): CurveSegment[] {
  const { cx, cy, r, p0, p1, sweep, largeArc } = arc;
  const a0 = Math.atan2(p0.y - cy, p0.x - cx);
  const a1 = Math.atan2(p1.y - cy, p1.x - cx);
  let delta = a1 - a0;
  if (sweep === 1 && delta < 0) delta += Math.PI * 2;
  if (sweep === 0 && delta > 0) delta -= Math.PI * 2;
  if (largeArc === 1 && Math.abs(delta) < Math.PI) {
    delta += sweep === 1 ? Math.PI * 2 : -Math.PI * 2;
  }
  const numSegs = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI * 0.5)));
  const step = delta / numSegs;
  const k = (4 / 3) * Math.tan(step * 0.25);

  const out: CurveSegment[] = [];
  for (let i = 0; i < numSegs; i++) {
    const t0 = a0 + i * step;
    const t1 = t0 + step;
    const start = i === 0 ? p0 : { x: cx + r * Math.cos(t0), y: cy + r * Math.sin(t0) };
    const end = i === numSegs - 1 ? p1 : { x: cx + r * Math.cos(t1), y: cy + r * Math.sin(t1) };
    const sin0 = Math.sin(t0);
    const cos0 = Math.cos(t0);
    const sin1 = Math.sin(t1);
    const cos1 = Math.cos(t1);
    out.push({
      type: 'cubic',
      p0: start,
      p1: { x: start.x - k * r * sin0, y: start.y + k * r * cos0 },
      p2: { x: end.x + k * r * sin1, y: end.y - k * r * cos1 },
      p3: end,
    });
  }
  return out;
}

function tryFitCircularArc(
  pts: Point2D[],
  p0: Point2D,
  p1: Point2D,
  tol: number,
  chordLen: number
): CurveSegment | null {
  if (pts.length < 3 || chordLen < 1e-3) return null;
  const fit = fitCircleLeastSquares(pts);
  if (!fit) return null;

  let { cx, cy } = fit;
  // Project center onto perpendicular bisector of (p0, p1) so radius matches both endpoints identically
  const mx = (p0.x + p1.x) * 0.5;
  const my = (p0.y + p1.y) * 0.5;
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const perpX = -dy / chordLen;
  const perpY = dx / chordLen;
  const h = (cx - mx) * perpX + (cy - my) * perpY;
  cx = mx + h * perpX;
  cy = my + h * perpY;

  const r = Math.hypot(p0.x - cx, p0.y - cy);
  if (!isFinite(r) || r < 2 || r > Math.max(300, chordLen * 3.2)) return null;

  for (const pt of pts) {
    const err = Math.abs(Math.hypot(pt.x - cx, pt.y - cy) - r);
    if (err > tol) return null;
  }

  // Verify points stay on one winding direction (reject S-curves)
  const pm = pts[Math.floor(pts.length / 2)];
  const cross = (pm.x - p0.x) * (p1.y - p0.y) - (pm.y - p0.y) * (p1.x - p0.x);
  if (Math.abs(cross) < 1e-3) return null;
  const sweep: 0 | 1 = cross >= 0 ? 1 : 0;

  const a0 = Math.atan2(p0.y - cy, p0.x - cx);
  const a1 = Math.atan2(p1.y - cy, p1.x - cx);
  let delta = a1 - a0;
  if (sweep === 1 && delta < 0) delta += Math.PI * 2;
  if (sweep === 0 && delta > 0) delta -= Math.PI * 2;
  const am = Math.atan2(pm.y - cy, pm.x - cx);
  let dm = am - a0;
  if (sweep === 1 && dm < 0) dm += Math.PI * 2;
  if (sweep === 0 && dm > 0) dm -= Math.PI * 2;
  if (Math.abs(dm) > Math.abs(delta) + 0.05) {
    // Midpoint went the long way around
    delta = delta > 0 ? delta - Math.PI * 2 : delta + Math.PI * 2;
  }
  const largeArc: 0 | 1 = Math.abs(delta) > Math.PI ? 1 : 0;

  return {
    type: 'circular_arc',
    p0,
    p1,
    r,
    largeArc,
    sweep,
    cx,
    cy,
  };
}

function solveRealCubicRoots(c2: number, c1: number, c0: number): number[] {
  const shift = c2 / 3;
  const p = c1 - c2 * shift;
  const q = (2 * shift * shift - c1) * shift + c0;
  const disc = (q * q) / 4 + (p * p * p) / 27;

  if (disc < 0) {
    const m = 2 * Math.sqrt(-p / 3);
    if (!Number.isFinite(m) || m < 1e-15) return [-shift];
    const arg = Math.max(-1, Math.min(1, (3 * q) / (p * m)));
    const theta = Math.acos(arg) / 3;
    return [
      m * Math.cos(theta) - shift,
      m * Math.cos(theta - (2 * Math.PI) / 3) - shift,
      m * Math.cos(theta - (4 * Math.PI) / 3) - shift,
    ];
  }

  const sqrtD = Math.sqrt(Math.max(0, disc));
  const u = Math.cbrt(-q / 2 + sqrtD);
  const v = Math.cbrt(-q / 2 - sqrtD);
  const r0 = u + v - shift;
  if (Math.abs(disc) < 1e-12) {
    return [r0, -0.5 * (u + v) - shift];
  }
  return [r0];
}

function nullVec3x3(m: number[][]): [number, number, number] | null {
  const r0 = m[0];
  const r1 = m[1];
  const r2 = m[2];
  const cross = (u: number[], v: number[]): [number, number, number] => [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
  const candidates = [cross(r0, r1), cross(r0, r2), cross(r1, r2)];
  let best: [number, number, number] | null = null;
  let bestNorm = 0;
  for (const c of candidates) {
    const n = Math.hypot(c[0], c[1], c[2]);
    if (Number.isFinite(n) && n > bestNorm) {
      bestNorm = n;
      best = c;
    }
  }
  if (!best || bestNorm < 1e-15) return null;
  return [best[0] / bestNorm, best[1] / bestNorm, best[2] / bestNorm];
}

function invert3x3(m: number[][]): number[][] | null {
  const a00 = m[0][0], a01 = m[0][1], a02 = m[0][2];
  const a10 = m[1][0], a11 = m[1][1], a12 = m[1][2];
  const a20 = m[2][0], a21 = m[2][1], a22 = m[2][2];

  const c00 = a11 * a22 - a12 * a21;
  const c01 = -(a10 * a22 - a12 * a20);
  const c02 = a10 * a21 - a11 * a20;
  const det = a00 * c00 + a01 * c01 + a02 * c02;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;

  return [
    [
      c00 * inv,
      -(a01 * a22 - a02 * a21) * inv,
      (a01 * a12 - a02 * a11) * inv,
    ],
    [
      c01 * inv,
      (a00 * a22 - a02 * a20) * inv,
      -(a00 * a12 - a02 * a10) * inv,
    ],
    [
      c02 * inv,
      -(a00 * a21 - a01 * a20) * inv,
      (a00 * a11 - a01 * a10) * inv,
    ],
  ];
}

function pointToSegmentDistSq(p: Point2D, a: Point2D, b: Point2D): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq < 1e-12) {
    const dx = p.x - a.x;
    const dy = p.y - a.y;
    return dx * dx + dy * dy;
  }
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq));
  const dx = p.x - (a.x + t * abx);
  const dy = p.y - (a.y + t * aby);
  return dx * dx + dy * dy;
}

/**
 * Fits a general rotated SVG elliptical arc using Halíř–Flusser (1998) numerically
 * stable direct least-squares ellipse fitting with centering + RMS scaling.
 * Computes exact SVG `largeArc` and `sweep` from unwrapped parametric angles and
 * validates geometric deviation directly against W3C-compliant `sampleEllipticalArc`.
 */
export function tryFitEllipticalArc(
  span: Point2D[],
  tol: number
): CurveSegment | null {
  const n = span.length;
  if (n < 6 || !Number.isFinite(tol) || tol <= 0) return null;

  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    const p = span[i];
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    sumX += p.x;
    sumY += p.y;
  }
  const mx = sumX / n;
  const my = sumY / n;

  let sumR2 = 0;
  let covXX = 0;
  let covXY = 0;
  let covYY = 0;
  let maxDist = 0;
  for (let i = 0; i < n; i++) {
    const dx = span[i].x - mx;
    const dy = span[i].y - my;
    const r2 = dx * dx + dy * dy;
    sumR2 += r2;
    covXX += dx * dx;
    covXY += dx * dy;
    covYY += dy * dy;
    const d = Math.sqrt(r2);
    if (d > maxDist) maxDist = d;
  }
  const scale = Math.sqrt(sumR2 / n);
  if (!Number.isFinite(scale) || scale < 1e-4 || maxDist < 3) return null;

  // Reject collinear / flat degenerate point sets via minor covariance eigenvalue
  covXX /= n;
  covXY /= n;
  covYY /= n;
  const covTrace = covXX + covYY;
  const covDiff = Math.hypot(covXX - covYY, 2 * covXY);
  const minorStd = Math.sqrt(Math.max(0, 0.5 * (covTrace - covDiff)));
  if (minorStd / scale < 1e-2) return null;

  // Build normalized Halíř–Flusser scatter matrices S1 (3x3), S2 (3x3), S3 (3x3)
  const S1 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const S2 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const S3 = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  const invScale = 1 / scale;
  for (let i = 0; i < n; i++) {
    const u = (span[i].x - mx) * invScale;
    const v = (span[i].y - my) * invScale;
    const d1 = [u * u, u * v, v * v];
    const d2 = [u, v, 1];
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        S1[r][c] += d1[r] * d1[c];
        S2[r][c] += d1[r] * d2[c];
        S3[r][c] += d2[r] * d2[c];
      }
    }
  }

  const S3Inv = invert3x3(S3);
  if (!S3Inv) return null;

  // T = -S3^-1 * S2^T
  const T = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      T[r][c] = -(
        S3Inv[r][0] * S2[c][0] +
        S3Inv[r][1] * S2[c][1] +
        S3Inv[r][2] * S2[c][2]
      );
    }
  }

  // M = S1 + S2 * T
  const M = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      M[r][c] =
        S1[r][c] +
        S2[r][0] * T[0][c] +
        S2[r][1] * T[1][c] +
        S2[r][2] * T[2][c];
    }
  }

  // N = C1^-1 * M where C1^-1 = [[0, 0, 0.5], [0, -1, 0], [0.5, 0, 0]]
  const N = [
    [0.5 * M[2][0], 0.5 * M[2][1], 0.5 * M[2][2]],
    [-M[1][0], -M[1][1], -M[1][2]],
    [0.5 * M[0][0], 0.5 * M[0][1], 0.5 * M[0][2]],
  ];

  // Solve characteristic polynomial λ^3 + c2 λ^2 + c1 λ + c0 = 0
  const c2 = -(N[0][0] + N[1][1] + N[2][2]);
  const c1 =
    N[0][0] * N[1][1] -
    N[0][1] * N[1][0] +
    (N[0][0] * N[2][2] - N[0][2] * N[2][0]) +
    (N[1][1] * N[2][2] - N[1][2] * N[2][1]);
  const detN =
    N[0][0] * (N[1][1] * N[2][2] - N[1][2] * N[2][1]) -
    N[0][1] * (N[1][0] * N[2][2] - N[1][2] * N[2][0]) +
    N[0][2] * (N[1][0] * N[2][1] - N[1][1] * N[2][0]);
  const roots = solveRealCubicRoots(c2, c1, -detN);

  // Pick eigenvector satisfying strict ellipse constraint 4ac - b^2 > 0 with smallest residual
  let bestA1: [number, number, number] | null = null;
  let bestScore = Infinity;
  for (const lam of roots) {
    if (!Number.isFinite(lam)) continue;
    const shifted = [
      [N[0][0] - lam, N[0][1], N[0][2]],
      [N[1][0], N[1][1] - lam, N[1][2]],
      [N[2][0], N[2][1], N[2][2] - lam],
    ];
    const vec = nullVec3x3(shifted);
    if (!vec) continue;
    const cond = 4 * vec[0] * vec[2] - vec[1] * vec[1];
    if (!Number.isFinite(cond) || cond <= 1e-12) continue;
    // Algebraic residual normalized by ellipse constraint: (a1^T M a1) / (4ac - b^2)
    let mQuad = 0;
    for (let r = 0; r < 3; r++) {
      mQuad += vec[r] * (M[r][0] * vec[0] + M[r][1] * vec[1] + M[r][2] * vec[2]);
    }
    const score = mQuad / cond;
    if (Number.isFinite(score) && score < bestScore) {
      bestScore = score;
      bestA1 = vec;
    }
  }
  if (!bestA1) return null;

  let [a, b, c] = bestA1;
  let d = T[0][0] * a + T[0][1] * b + T[0][2] * c;
  let e = T[1][0] * a + T[1][1] * b + T[1][2] * c;
  let f = T[2][0] * a + T[2][1] * b + T[2][2] * c;

  // Enforce positive definite quadratic part (a + c > 0)
  if (a + c < 0) {
    a = -a;
    b = -b;
    c = -c;
    d = -d;
    e = -e;
    f = -f;
  }

  const denom = b * b - 4 * a * c;
  if (!Number.isFinite(denom) || denom >= -1e-12) return null;

  const u0 = (2 * c * d - b * e) / denom;
  const v0 = (2 * a * e - b * d) / denom;
  const f0 = f + 0.5 * (d * u0 + e * v0);
  const scaleRHS = -f0;
  if (!Number.isFinite(u0) || !Number.isFinite(v0) || !Number.isFinite(scaleRHS) || scaleRHS <= 1e-12) {
    return null;
  }

  const qTrace = a + c;
  const qDiff = Math.hypot(a - c, b);
  const lamMajor = 0.5 * (qTrace - qDiff); // smaller eigenvalue => major axis rx
  const lamMinor = 0.5 * (qTrace + qDiff); // larger eigenvalue => minor axis ry
  if (!Number.isFinite(lamMajor) || !Number.isFinite(lamMinor) || lamMajor <= 1e-12 || lamMinor <= 1e-12) {
    return null;
  }

  let rx = scale * Math.sqrt(scaleRHS / lamMajor);
  let ry = scale * Math.sqrt(scaleRHS / lamMinor);
  let phi = 0.5 * Math.atan2(-b, c - a);
  if (rx < ry) {
    const tmp = rx;
    rx = ry;
    ry = tmp;
    phi += Math.PI * 0.5;
  }

  let xAxisRotation = (phi * 180) / Math.PI;
  while (xAxisRotation >= 90) xAxisRotation -= 180;
  while (xAxisRotation < -90) xAxisRotation += 180;
  if (Object.is(xAxisRotation, -0)) xAxisRotation = 0;

  const cx = mx + scale * u0;
  const cy = my + scale * v0;
  if (
    !Number.isFinite(cx) ||
    !Number.isFinite(cy) ||
    !Number.isFinite(rx) ||
    !Number.isFinite(ry) ||
    !Number.isFinite(xAxisRotation)
  ) {
    return null;
  }

  // Reject tiny, nearly circular, extreme aspect-ratio, or wildly oversized ellipses
  const spanExtent = Math.max(1, maxDist * 2);
  if (rx < 3 || ry < 2) return null;
  const aspect = rx / ry;
  if (aspect < 1.12 || aspect > 20) return null;
  if (rx > spanExtent * 10 || Math.hypot(cx - mx, cy - my) > spanExtent * 10) {
    return null;
  }

  // Compute exact unwrapped parametric angles along span in canonical rotated ellipse frame
  const phiRad = (xAxisRotation * Math.PI) / 180;
  const cosPhi = Math.cos(phiRad);
  const sinPhi = Math.sin(phiRad);
  const angleOf = (p: Point2D): number => {
    const dx = p.x - cx;
    const dy = p.y - cy;
    const ex = (cosPhi * dx + sinPhi * dy) / rx;
    const ey = (-sinPhi * dx + cosPhi * dy) / ry;
    return Math.atan2(ey, ex);
  };

  let totalDelta = 0;
  let posSum = 0;
  let negSum = 0;
  let maxPosStep = 0;
  let maxNegStep = 0;
  let prevTheta = angleOf(span[0]);
  for (let i = 1; i < n; i++) {
    const th = angleOf(span[i]);
    let step = th - prevTheta;
    while (step > Math.PI) step -= 2 * Math.PI;
    while (step <= -Math.PI) step += 2 * Math.PI;
    if (!Number.isFinite(step) || Math.abs(step) > Math.PI * 0.75) {
      return null;
    }
    totalDelta += step;
    if (step > 0) {
      posSum += step;
      if (step > maxPosStep) maxPosStep = step;
    } else if (step < 0) {
      negSum -= step;
      if (-step > maxNegStep) maxNegStep = -step;
    }
    prevTheta = th;
  }

  // Reject tiny arcs, full/wrapping loops, or non-monotonic angular ordering (S-curves/jumps)
  const absDelta = Math.abs(totalDelta);
  if (absDelta < 0.05 || absDelta >= 2 * Math.PI - 1e-3) return null;
  if (totalDelta > 0) {
    if (maxNegStep > 0.02 || negSum > 0.04) return null;
  } else {
    if (maxPosStep > 0.02 || posSum > 0.04) return null;
  }

  const sweep: 0 | 1 = totalDelta > 0 ? 1 : 0;
  const largeArc: 0 | 1 = absDelta > Math.PI ? 1 : 0;
  const p0 = span[0];
  const p1 = span[n - 1];
  const candidate: Extract<CurveSegment, { type: 'elliptical_arc' }> = {
    type: 'elliptical_arc',
    p0,
    p1,
    rx,
    ry,
    xAxisRotation,
    largeArc,
    sweep,
  };

  // Evaluate exact geometric error against W3C-compliant sampleEllipticalArc polyline
  const sampleDev = Math.min(DEFAULT_CURVE_SAMPLE_DEVIATION_PX, Math.max(0.05, tol * 0.25));
  const sampled = sampleEllipticalArc(candidate, sampleDev);
  if (!sampled.valid || sampled.degenerateLine || sampled.points.length === 0) {
    return null;
  }
  if (!Number.isFinite(sampled.dTheta) || Math.abs(sampled.dTheta) < 0.04) {
    return null;
  }
  const sampledSweep: 0 | 1 = sampled.dTheta > 0 ? 1 : 0;
  const sampledLargeArc: 0 | 1 = Math.abs(sampled.dTheta) > Math.PI ? 1 : 0;
  if (sampledSweep !== sweep || sampledLargeArc !== largeArc) {
    return null;
  }

  const arcPoly: Point2D[] = [p0, ...sampled.points];
  const tolSq = tol * tol;
  for (let i = 0; i < n; i++) {
    const pt = span[i];
    let minDistSq = Infinity;
    for (let j = 0; j < arcPoly.length - 1; j++) {
      const d2 = pointToSegmentDistSq(pt, arcPoly[j], arcPoly[j + 1]);
      if (d2 < minDistSq) minDistSq = d2;
    }
    if (!Number.isFinite(minDistSq) || minDistSq > tolSq) {
      return null;
    }
  }

  return candidate;
}

function tryFitSingleG1Cubic(
  pts: Point2D[],
  p0: Point2D,
  p3: Point2D,
  t0x: number,
  t0y: number,
  t3x: number,
  t3y: number,
  tol: number
): CurveSegment | null {
  const n = pts.length;
  if (n < 4) return null;
  const chordLen = Math.hypot(p3.x - p0.x, p3.y - p0.y);
  if (chordLen < 2.5) return null;

  const ux = (p3.x - p0.x) / chordLen;
  const uy = (p3.y - p0.y) / chordLen;
  if (t0x * ux + t0y * uy <= 0.12 || t3x * ux + t3y * uy <= 0.12) return null;
  if (t0x * t3x + t0y * t3y < -0.35) return null;

  // Ensure both tangents curve monotonically onto the same convex side of chord p0->p3
  const cross0 = ux * t0y - uy * t0x;
  const cross3 = t3x * uy - t3y * ux;
  if (cross0 * cross3 <= 0 && (Math.abs(cross0) > 0.05 || Math.abs(cross3) > 0.05)) {
    return null;
  }

  const cum = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    cum[i] = cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  const totalLen = cum[n - 1];
  if (totalLen < 2.5) return null;

  const ts = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    ts[i] = cum[i] / totalLen;
  }

  let h1 = 0;
  let h2 = 0;
  let p1: Point2D = { ...p0 };
  let p2: Point2D = { ...p3 };

  // Two-pass alternating least-squares + closest-t reprojection removes chord-length parameterization bias
  for (let pass = 0; pass < 2; pass++) {
    let a11 = 0;
    let a12 = 0;
    let a22 = 0;
    let rhs1 = 0;
    let rhs2 = 0;

    for (let i = 1; i < n - 1; i++) {
      const t = ts[i];
      const mt = 1 - t;
      const w0 = mt * mt * mt + 3 * mt * mt * t;
      const w3 = 3 * mt * t * t + t * t * t;
      const bx = w0 * p0.x + w3 * p3.x;
      const by = w0 * p0.y + w3 * p3.y;
      const rx = pts[i].x - bx;
      const ry = pts[i].y - by;

      const b1 = 3 * mt * mt * t;
      const b2 = 3 * mt * t * t;
      const v1x = b1 * t0x;
      const v1y = b1 * t0y;
      const v2x = -b2 * t3x;
      const v2y = -b2 * t3y;

      a11 += v1x * v1x + v1y * v1y;
      a12 += v1x * v2x + v1y * v2y;
      a22 += v2x * v2x + v2y * v2y;
      rhs1 += v1x * rx + v1y * ry;
      rhs2 += v2x * rx + v2y * ry;
    }

    const det = a11 * a22 - a12 * a12;
    if (det < 1e-6) return null;

    h1 = (rhs1 * a22 - rhs2 * a12) / det;
    h2 = (a11 * rhs2 - a12 * rhs1) / det;
    if (
      !isFinite(h1) ||
      !isFinite(h2) ||
      h1 < chordLen * 0.08 ||
      h1 > chordLen * 0.92 ||
      h2 < chordLen * 0.08 ||
      h2 > chordLen * 0.92
    ) {
      return null;
    }

    p1 = { x: p0.x + t0x * h1, y: p0.y + t0y * h1 };
    p2 = { x: p3.x - t3x * h2, y: p3.y - t3y * h2 };

    if (pass === 0) {
      // One Newton reprojection step per sample point toward closest parameter t on the cubic
      for (let i = 1; i < n - 1; i++) {
        const t = ts[i];
        const mt = 1 - t;
        const cx = mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x;
        const cy = mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y;
        const dx = 3 * (mt * mt * (p1.x - p0.x) + 2 * mt * t * (p2.x - p1.x) + t * t * (p3.x - p2.x));
        const dy = 3 * (mt * mt * (p1.y - p0.y) + 2 * mt * t * (p2.y - p1.y) + t * t * (p3.y - p2.y));
        const denom = dx * dx + dy * dy;
        if (denom > 1e-6) {
          const dt = ((pts[i].x - cx) * dx + (pts[i].y - cy) * dy) / denom;
          ts[i] = Math.max(0.01, Math.min(0.99, t + dt));
        }
      }
    }
  }

  // Measure true closest distance from dense subpixel contour to the fitted cubic
  const steps = 32;
  const poly: Point2D[] = [];
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const mt = 1 - t;
    poly.push({
      x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
      y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
    });
  }

  let maxGeomErr = 0;
  for (let i = 1; i < n - 1; i++) {
    const pt = pts[i];
    let bestD = Infinity;
    for (let s = 0; s < steps; s++) {
      const d = pointToLineDist(pt, poly[s], poly[s + 1]);
      if (d < bestD) bestD = d;
    }
    if (bestD > maxGeomErr) maxGeomErr = bestD;
    if (maxGeomErr > tol) return null;
  }

  return { type: 'cubic', p0, p1, p2, p3 };
}

function normalizeVec(dx: number, dy: number): Point2D {
  const m = Math.hypot(dx, dy);
  return m > 1e-9 ? { x: dx / m, y: dy / m } : { x: 1, y: 0 };
}

function estimateRingTangent(ring: Point2D[], idx: number, armPx: number): Point2D {
  const n = ring.length;
  const c = ring[idx];
  let prev = ring[(idx - 1 + n) % n];
  let next = ring[(idx + 1) % n];
  for (let s = 1; s < Math.min(12, Math.floor(n / 2)); s++) {
    const p = ring[(idx - s + n) % n];
    prev = p;
    if (Math.hypot(p.x - c.x, p.y - c.y) >= armPx) break;
  }
  for (let s = 1; s < Math.min(12, Math.floor(n / 2)); s++) {
    const p = ring[(idx + s) % n];
    next = p;
    if (Math.hypot(p.x - c.x, p.y - c.y) >= armPx) break;
  }
  return normalizeVec(next.x - prev.x, next.y - prev.y);
}

function estimateEndpointTangent(
  pts: Point2D[],
  fromStart: boolean,
  armPx: number
): Point2D {
  const n = pts.length;
  if (n < 2) return { x: 1, y: 0 };
  if (n === 2) {
    return fromStart
      ? normalizeVec(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      : normalizeVec(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }
  const p0 = fromStart ? pts[0] : pts[n - 1];
  let p1 = fromStart ? pts[1] : pts[n - 2];
  let p2 = p1;
  let i1 = fromStart ? 1 : n - 2;
  let s1 = Math.hypot(p1.x - p0.x, p1.y - p0.y);

  for (let step = 1; step < n; step++) {
    const idx = fromStart ? step : n - 1 - step;
    const d = Math.hypot(pts[idx].x - p0.x, pts[idx].y - p0.y);
    i1 = idx;
    p1 = pts[idx];
    s1 = d;
    if (d >= armPx * 0.55) break;
  }

  let s2 = s1;
  const startStep2 = fromStart ? i1 + 1 : n - i1;
  for (let step = startStep2; step < n; step++) {
    const idx = fromStart ? step : n - 1 - step;
    const d = Math.hypot(pts[idx].x - p0.x, pts[idx].y - p0.y);
    p2 = pts[idx];
    s2 = d;
    if (d >= armPx * 1.15) break;
  }

  const chordVec = normalizeVec(p2.x - p0.x, p2.y - p0.y);
  if (s1 > 0.3 && s2 - s1 > 0.4) {
    // 3-point Lagrange quadratic derivative at s=0 eliminates O(s) curvature lag
    const tx = ((p1.x - p0.x) * (s2 / s1) - (p2.x - p0.x) * (s1 / s2)) / (s2 - s1);
    const ty = ((p1.y - p0.y) * (s2 / s1) - (p2.y - p0.y) * (s1 / s2)) / (s2 - s1);
    const t = normalizeVec(tx, ty);
    if (t.x * chordVec.x + t.y * chordVec.y > 0.35) {
      return t;
    }
  }
  return chordVec;
}

function estimateCenterTangent(pts: Point2D[], idx: number, armPx: number): Point2D {
  const n = pts.length;
  const c = pts[idx];
  let prev = pts[Math.max(0, idx - 1)];
  let next = pts[Math.min(n - 1, idx + 1)];
  for (let k = idx - 1; k >= 0; k--) {
    prev = pts[k];
    if (Math.hypot(prev.x - c.x, prev.y - c.y) >= armPx) break;
  }
  for (let k = idx + 1; k < n; k++) {
    next = pts[k];
    if (Math.hypot(next.x - c.x, next.y - c.y) >= armPx) break;
  }
  return normalizeVec(next.x - prev.x, next.y - prev.y);
}

function fitCubicSplineSchneider(
  pts: Point2D[],
  tol: number,
  tStartFixed?: Point2D,
  tEndFixed?: Point2D
): CurveSegment[] {
  const n = pts.length;
  if (n < 2) return [];
  if (n === 2) {
    const p0 = pts[0];
    const p3 = pts[1];
    if (tStartFixed && tEndFixed) {
      const chord = Math.hypot(p3.x - p0.x, p3.y - p0.y);
      const h = chord / 3;
      return [{
        type: 'cubic',
        p0,
        p1: { x: p0.x + tStartFixed.x * h, y: p0.y + tStartFixed.y * h },
        p2: { x: p3.x + tEndFixed.x * h, y: p3.y + tEndFixed.y * h },
        p3,
      }];
    }
    return [{
      type: 'cubic',
      p0,
      p1: lerpPoint(p0, p3, 1 / 3),
      p2: lerpPoint(p0, p3, 2 / 3),
      p3,
    }];
  }

  const t1 = tStartFixed ? normalizeVec(tStartFixed.x, tStartFixed.y) : estimateEndpointTangent(pts, true, 4.2);
  const t2 = tEndFixed ? normalizeVec(tEndFixed.x, tEndFixed.y) : estimateEndpointTangent(pts, false, 4.2);

  const out: CurveSegment[] = [];

  const fitRange = (lo: number, hi: number, tanStart: Point2D, tanEnd: Point2D, depth: number) => {
    const p0 = pts[lo];
    const p3 = pts[hi];
    const count = hi - lo + 1;
    const chordLen = Math.hypot(p3.x - p0.x, p3.y - p0.y);

    if (count === 2 || (chordLen < 0.2 && count < 8)) {
      const h = chordLen / 3;
      out.push({
        type: 'cubic',
        p0,
        p1: { x: p0.x + tanStart.x * h, y: p0.y + tanStart.y * h },
        p2: { x: p3.x + tanEnd.x * h, y: p3.y + tanEnd.y * h },
        p3,
      });
      return;
    }

    // Chord-length parameterization
    const u = new Float64Array(count);
    for (let k = 1; k < count; k++) {
      u[k] = u[k - 1] + Math.hypot(pts[lo + k].x - pts[lo + k - 1].x, pts[lo + k].y - pts[lo + k - 1].y);
    }
    const arcLen = Math.max(1e-6, u[count - 1]);
    for (let k = 0; k < count; k++) u[k] /= arcLen;

    const solveCubic = (): { p1: Point2D; p2: Point2D; validHandles: boolean } => {
      let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
      for (let k = 1; k < count - 1; k++) {
        const t = u[k];
        const mt = 1 - t;
        const b0 = mt * mt * mt;
        const b1 = 3 * mt * mt * t;
        const b2 = 3 * mt * t * t;
        const b3 = t * t * t;

        const a1x = b1 * tanStart.x;
        const a1y = b1 * tanStart.y;
        const a2x = b2 * tanEnd.x;
        const a2y = b2 * tanEnd.y;

        const bx = (b0 + b1) * p0.x + (b2 + b3) * p3.x;
        const by = (b0 + b1) * p0.y + (b2 + b3) * p3.y;
        const rx = pts[lo + k].x - bx;
        const ry = pts[lo + k].y - by;

        c00 += a1x * a1x + a1y * a1y;
        c01 += a1x * a2x + a1y * a2y;
        c11 += a2x * a2x + a2y * a2y;
        x0 += rx * a1x + ry * a1y;
        x1 += rx * a2x + ry * a2y;
      }

      const det = c00 * c11 - c01 * c01;
      let alpha1 = det > 1e-8 ? (x0 * c11 - x1 * c01) / det : arcLen / 3;
      let alpha2 = det > 1e-8 ? (c00 * x1 - c01 * x0) / det : arcLen / 3;

      const maxAlpha = Math.max(chordLen * 0.95, arcLen * 0.62);
      const minAlpha = Math.min(0.1, chordLen * 0.02);
      const validHandles =
        det > 1e-8 &&
        isFinite(alpha1) &&
        isFinite(alpha2) &&
        alpha1 >= minAlpha &&
        alpha2 >= minAlpha &&
        alpha1 <= maxAlpha &&
        alpha2 <= maxAlpha;

      if (!validHandles) {
        const wu = Math.min(maxAlpha, Math.max(minAlpha, arcLen / 3));
        alpha1 = wu;
        alpha2 = wu;
      }

      return {
        p1: { x: p0.x + tanStart.x * alpha1, y: p0.y + tanStart.y * alpha1 },
        p2: { x: p3.x + tanEnd.x * alpha2, y: p3.y + tanEnd.y * alpha2 },
        validHandles,
      };
    };

    const measureError = (p1: Point2D, p2: Point2D) => {
      const steps = Math.max(16, Math.min(36, count * 2));
      const poly: Point2D[] = [];
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const mt = 1 - t;
        poly.push({
          x: mt * mt * mt * p0.x + 3 * mt * mt * t * p1.x + 3 * mt * t * t * p2.x + t * t * t * p3.x,
          y: mt * mt * mt * p0.y + 3 * mt * mt * t * p1.y + 3 * mt * t * t * p2.y + t * t * t * p3.y,
        });
      }
      let maxErr = 0;
      let splitLocal = Math.floor(count / 2);
      for (let k = 1; k < count - 1; k++) {
        const pt = pts[lo + k];
        let best = Infinity;
        for (let s = 0; s < steps; s++) {
          const d = pointToLineDist(pt, poly[s], poly[s + 1]);
          if (d < best) best = d;
        }
        if (best > maxErr) {
          maxErr = best;
          splitLocal = k;
        }
      }
      return { maxErr, splitIdx: lo + Math.max(1, Math.min(count - 2, splitLocal)) };
    };

    let bestFit = solveCubic();
    let evalRes = measureError(bestFit.p1, bestFit.p2);

    // Up to 3 Newton-Raphson reparameterization refinements
    if (evalRes.maxErr > tol * 0.75 && evalRes.maxErr <= Math.max(3.5, tol * 6.0)) {
      for (let iter = 0; iter < 3; iter++) {
        for (let k = 1; k < count - 1; k++) {
          const t = u[k];
          const mt = 1 - t;
          const qx = mt * mt * mt * p0.x + 3 * mt * mt * t * bestFit.p1.x + 3 * mt * t * t * bestFit.p2.x + t * t * t * p3.x;
          const qy = mt * mt * mt * p0.y + 3 * mt * mt * t * bestFit.p1.y + 3 * mt * t * t * bestFit.p2.y + t * t * t * p3.y;
          const dqx = 3 * (mt * mt * (bestFit.p1.x - p0.x) + 2 * mt * t * (bestFit.p2.x - bestFit.p1.x) + t * t * (p3.x - bestFit.p2.x));
          const dqy = 3 * (mt * mt * (bestFit.p1.y - p0.y) + 2 * mt * t * (bestFit.p2.y - bestFit.p1.y) + t * t * (p3.y - bestFit.p2.y));
          const denom = dqx * dqx + dqy * dqy;
          if (denom > 1e-6) {
            const dt = ((pts[lo + k].x - qx) * dqx + (pts[lo + k].y - qy) * dqy) / denom;
            u[k] = Math.max(u[k - 1] + 1e-4, Math.min(0.999, t + dt));
          }
        }
        const candidate = solveCubic();
        const candEval = measureError(candidate.p1, candidate.p2);
        if (candEval.maxErr <= evalRes.maxErr) {
          bestFit = candidate;
          evalRes = candEval;
          if (evalRes.maxErr <= tol) break;
        } else {
          break;
        }
      }
    }

    if ((evalRes.maxErr <= tol && bestFit.validHandles) || evalRes.maxErr <= tol * 0.65 || count <= 3 || depth >= 8) {
      out.push({ type: 'cubic', p0, p1: bestFit.p1, p2: bestFit.p2, p3 });
      return;
    }

    // Split at worst deviation point (clamped cleanly away from boundary when span is long)
    const splitIdx =
      count >= 6
        ? Math.max(lo + 2, Math.min(hi - 2, evalRes.splitIdx))
        : Math.max(lo + 1, Math.min(hi - 1, evalRes.splitIdx));
    const tMid = estimateCenterTangent(pts, splitIdx, 3.5);
    fitRange(lo, splitIdx, tanStart, { x: -tMid.x, y: -tMid.y }, depth + 1);
    fitRange(splitIdx, hi, tMid, tanEnd, depth + 1);
  };

  fitRange(0, n - 1, t1, t2, 0);
  return out;
}

function measureQuadraticError(
  span: Point2D[],
  p0: Point2D,
  p1: Point2D,
  p2: Point2D
): number {
  let maxErr = 0;
  for (let i = 1; i < span.length - 1; i++) {
    const t = i / (span.length - 1);
    const mt = 1 - t;
    const bx = mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x;
    const by = mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y;
    maxErr = Math.max(maxErr, Math.hypot(span[i].x - bx, span[i].y - by));
  }
  return maxErr;
}

function lerpPoint(a: Point2D, b: Point2D, t: number): Point2D {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function computeLoopMetrics(
  edgeRefs: Array<{ edgeId: number; reversed: boolean }>,
  edges: PlanarEdge[]
): {
  areaSigned: number;
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
} {
  const pts: Point2D[] = [];
  for (const ref of edgeRefs) {
    const e = edges[ref.edgeId];
    const list = ref.reversed ? [...e.simplifiedPoints].reverse() : e.simplifiedPoints;
    for (let i = 0; i < list.length - 1; i++) {
      pts.push(list[i]);
    }
  }
  let area = 0;
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    area += a.x * b.y - b.x * a.y;
    if (a.x < minX) minX = a.x;
    if (a.y < minY) minY = a.y;
    if (a.x > maxX) maxX = a.x;
    if (a.y > maxY) maxY = a.y;
  }
  return {
    areaSigned: area * 0.5,
    bbox: { minX, minY, maxX, maxY },
  };
}
