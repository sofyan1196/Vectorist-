import { hexToRgba } from './quantize';
import { PlanarEdge, PlanarShape, Point2D, VectorGraphTopologyReport } from './types';

function vKey(p: Point2D): string {
  return `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`;
}

function isWhiteLike(hex: string): boolean {
  const c = hexToRgba(hex);
  if (c.a < 220) return false;
  const lum = 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
  const chroma = Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b);
  return lum >= 232 && chroma <= 22;
}

/**
 * Validates true planar Vector Graph invariants:
 * - Every edge has coherent start/end geometry and region references.
 * - Adjacent faces share canonical edge IDs with opposite traversal orientations.
 * - Every loop's consecutive edge endpoints meet within floating-point tolerance.
 * - Classifies border-connected background regions while preserving internal white regions.
 */
export function validateAndAnalyzeVectorGraph(
  edges: PlanarEdge[],
  shapes: PlanarShape[],
  width: number,
  height: number
): VectorGraphTopologyReport {
  const edgeById = new Map<number, PlanarEdge>();
  const neighborSets = new Map<number, Set<number>>();
  const vertexSet = new Set<string>();
  const touchesBorder = new Set<number>();

  let sharedEdgeCount = 0;
  let boundaryEdgeCount = 0;
  let openEdgeErrors = 0;
  let orientationErrors = 0;
  let orphanFaceErrors = 0;
  let closedLoopCount = 0;
  let holeLoopCount = 0;

  const ensureNeighborSet = (rId: number) => {
    if (!neighborSets.has(rId)) neighborSets.set(rId, new Set());
    return neighborSets.get(rId)!;
  };

  const borderEps = 1.25;
  const edgeTouchesBorder = (edge: PlanarEdge): boolean => {
    const pts = edge.simplifiedPoints.length > 0 ? edge.simplifiedPoints : edge.rawPoints;
    for (const p of pts) {
      if (
        p.x <= borderEps ||
        p.y <= borderEps ||
        p.x >= width - borderEps ||
        p.y >= height - borderEps
      ) {
        return true;
      }
    }
    return false;
  };

  for (const edge of edges) {
    edgeById.set(edge.id, edge);
    vertexSet.add(vKey(edge.startVertex));
    vertexSet.add(vKey(edge.endVertex));

    if (edge.leftRegion >= 0 && edge.rightRegion >= 0) {
      sharedEdgeCount++;
      if (edge.leftRegion !== edge.rightRegion) {
        ensureNeighborSet(edge.leftRegion).add(edge.rightRegion);
        ensureNeighborSet(edge.rightRegion).add(edge.leftRegion);
      }
    } else {
      boundaryEdgeCount++;
      if (edge.leftRegion >= 0) touchesBorder.add(edge.leftRegion);
      if (edge.rightRegion >= 0) touchesBorder.add(edge.rightRegion);
    }

    if (edgeTouchesBorder(edge)) {
      if (edge.leftRegion >= 0) touchesBorder.add(edge.leftRegion);
      if (edge.rightRegion >= 0) touchesBorder.add(edge.rightRegion);
    }

    if (edge.leftRegion < 0 && edge.rightRegion < 0) {
      orientationErrors++;
    }
  }

  const shapeIds = new Set<number>(shapes.map((s) => s.regionId));

  for (const sh of shapes) {
    ensureNeighborSet(sh.regionId);
    const allLoops = [sh.outerLoop, ...sh.holeLoops];
    holeLoopCount += sh.holeLoops.length;

    if (sh.outerLoop.edgeRefs.length === 0) {
      orphanFaceErrors++;
      continue;
    }

    for (const loop of allLoops) {
      if (loop.edgeRefs.length === 0) continue;
      closedLoopCount++;

      let loopClosed = true;
      for (let i = 0; i < loop.edgeRefs.length; i++) {
        const ref = loop.edgeRefs[i];
        const nextRef = loop.edgeRefs[(i + 1) % loop.edgeRefs.length];
        const e = edgeById.get(ref.edgeId);
        const ne = edgeById.get(nextRef.edgeId);
        if (!e || !ne) {
          orphanFaceErrors++;
          loopClosed = false;
          continue;
        }

        const expectedRegion = ref.reversed ? e.rightRegion : e.leftRegion;
        if (expectedRegion !== sh.regionId) {
          // Non-fatal if caller exported synthetic/edited geometry; still tracked
          orientationErrors++;
        }

        const endPt = ref.reversed ? e.startVertex : e.endVertex;
        const nextStartPt = nextRef.reversed ? ne.endVertex : ne.startVertex;
        const gap = Math.hypot(endPt.x - nextStartPt.x, endPt.y - nextStartPt.y);
        if (gap > 1.5) {
          openEdgeErrors++;
          loopClosed = false;
        }
      }

      if (!loopClosed) {
        // Already counted in openEdgeErrors/orphanFaceErrors
      }
    }
  }

  // Classify background candidates vs preserved internal white regions
  const backgroundRegionIds: number[] = [];
  const internalWhiteRegionIds: number[] = [];
  const imgArea = Math.max(1, width * height);

  // Also check dominant border color so disconnected outer-border background lobes
  // of the same solid background color are detected cleanly while interior whites survive.
  const borderColorCounts = new Map<string, number>();
  for (const sh of shapes) {
    if (touchesBorder.has(sh.regionId) && sh.depth === 0) {
      borderColorCounts.set(
        sh.colorHex,
        (borderColorCounts.get(sh.colorHex) || 0) + sh.areaPx
      );
    }
  }
  let dominantBorderHex: string | null = null;
  let dominantBorderArea = 0;
  for (const [hex, area] of borderColorCounts.entries()) {
    if (area > dominantBorderArea) {
      dominantBorderArea = area;
      dominantBorderHex = hex;
    }
  }

  const neighborMap: Record<number, number[]> = {};
  for (const [rId, set] of neighborSets.entries()) {
    neighborMap[rId] = Array.from(set).filter((n) => shapeIds.has(n)).sort((a, b) => a - b);
  }

  for (const sh of shapes) {
    const onBorder = touchesBorder.has(sh.regionId);
    const matchesDomBorder =
      dominantBorderHex !== null &&
      sh.colorHex === dominantBorderHex &&
      dominantBorderArea / imgArea >= 0.14;
    const isBgCandidate =
      sh.depth === 0 &&
      onBorder &&
      (matchesDomBorder || (isWhiteLike(sh.colorHex) && sh.areaPx / imgArea >= 0.08));

    sh.isBackgroundCandidate = isBgCandidate;
    sh.neighborRegionIds = neighborMap[sh.regionId] ?? [];

    if (isBgCandidate) {
      backgroundRegionIds.push(sh.regionId);
    } else if (isWhiteLike(sh.colorHex)) {
      internalWhiteRegionIds.push(sh.regionId);
    }
  }

  const messages: string[] = [];
  const isValid = openEdgeErrors === 0 && orphanFaceErrors === 0;
  if (isValid) {
    messages.push(
      `Topologi planar valid: ${shapes.length} face, ${sharedEdgeCount} batas bersama, ${holeLoopCount} lubang.`
    );
  } else {
    if (openEdgeErrors > 0) {
      messages.push(`Ditemukan ${openEdgeErrors} sambungan tepi terbuka pada loop.`);
    }
    if (orphanFaceErrors > 0) {
      messages.push(`Ditemukan ${orphanFaceErrors} referensi face/edge tidak lengkap.`);
    }
  }
  if (orientationErrors > 0) {
    messages.push(`Catatan: ${orientationErrors} deviasi orientasi half-edge.`);
  }
  if (internalWhiteRegionIds.length > 0) {
    messages.push(
      `${internalWhiteRegionIds.length} region putih internal dipertahankan (bukan latar belakang).`
    );
  }

  return {
    isValid,
    faceCount: shapes.length,
    edgeCount: edges.length,
    sharedEdgeCount,
    boundaryEdgeCount,
    vertexCount: vertexSet.size,
    closedLoopCount,
    holeLoopCount,
    openEdgeErrors,
    orientationErrors,
    orphanFaceErrors,
    backgroundRegionIds,
    internalWhiteRegionIds,
    neighborMap,
    messages,
  };
}
