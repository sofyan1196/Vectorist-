import type { CenterlineStroke } from '../engine/centerline';
import { formatCoord, parseHexRgba } from '../engine/exporters/geometryMath';
import { generateDxf } from '../engine/shapesAndExport';
import {
  CurveSegment,
  DrawStyle,
  ParameterizedShapeMeta,
  PlanarEdge,
  PlanarLoop,
  PlanarShape,
  Point2D,
  VectorizerConfig,
  VectorizeResult,
} from '../engine/types';

import { selectBackground } from '../engine/background';

export interface VectorGapFiller {
  id: string;
  colorHex: string;
  strokeWidth: number;
  segments: CurveSegment[];
  isClosedLoop: boolean;
}

export interface VectorLayer {
  id: string;
  shapeId: number;
  regionId?: number;
  neighborRegionIds?: number[];
  isBackgroundCandidate?: boolean;
  name: string;
  visible: boolean;
  locked: boolean;
  colorHex: string; // #RRGGBBAA
  areaPx: number;
  parameterized: ParameterizedShapeMeta | null;
  flattenParameterized: boolean;
  outerSegs: CurveSegment[];
  holeSegs: CurveSegment[][];
  useCutouts: boolean;
  isPureOutline: boolean;
  outlineStrokeWidth: number;
}

export interface VectorDocument {
  width: number;
  height: number;
  canvasBackground: string | null;
  drawStyle: DrawStyle;
  layers: VectorLayer[];
  gapFillers: VectorGapFiller[];
  strokeEdges: PlanarEdge[];
  centerlineStrokes?: CenterlineStroke[];
  decimals: number;
}

function clonePoint(pt: Point2D): Point2D {
  return pt.isCorner !== undefined
    ? { x: pt.x, y: pt.y, isCorner: pt.isCorner }
    : { x: pt.x, y: pt.y };
}

export function cloneCurveSegment(seg: CurveSegment): CurveSegment {
  switch (seg.type) {
    case 'line':
      return { type: 'line', p0: clonePoint(seg.p0), p1: clonePoint(seg.p1) };
    case 'quadratic':
      return {
        type: 'quadratic',
        p0: clonePoint(seg.p0),
        p1: clonePoint(seg.p1),
        p2: clonePoint(seg.p2),
      };
    case 'cubic':
      return {
        type: 'cubic',
        p0: clonePoint(seg.p0),
        p1: clonePoint(seg.p1),
        p2: clonePoint(seg.p2),
        p3: clonePoint(seg.p3),
      };
    case 'circular_arc':
      return {
        ...seg,
        p0: clonePoint(seg.p0),
        p1: clonePoint(seg.p1),
      };
    case 'elliptical_arc':
      return {
        ...seg,
        p0: clonePoint(seg.p0),
        p1: clonePoint(seg.p1),
      };
  }
}

function reverseSeg(seg: CurveSegment): CurveSegment {
  switch (seg.type) {
    case 'line':
      return { type: 'line', p0: clonePoint(seg.p1), p1: clonePoint(seg.p0) };
    case 'quadratic':
      return {
        type: 'quadratic',
        p0: clonePoint(seg.p2),
        p1: clonePoint(seg.p1),
        p2: clonePoint(seg.p0),
      };
    case 'cubic':
      return {
        type: 'cubic',
        p0: clonePoint(seg.p3),
        p1: clonePoint(seg.p2),
        p2: clonePoint(seg.p1),
        p3: clonePoint(seg.p0),
      };
    case 'circular_arc':
      return {
        ...seg,
        p0: clonePoint(seg.p1),
        p1: clonePoint(seg.p0),
        sweep: seg.sweep === 1 ? 0 : 1,
      };
    case 'elliptical_arc':
      return {
        ...seg,
        p0: clonePoint(seg.p1),
        p1: clonePoint(seg.p0),
        sweep: seg.sweep === 1 ? 0 : 1,
      };
  }
}

function extractLoopSegments(
  loop: PlanarLoop,
  edges: PlanarEdge[]
): CurveSegment[] {
  const segs: CurveSegment[] = [];
  for (const ref of loop.edgeRefs) {
    const edge = edges[ref.edgeId];
    if (!edge) continue;
    const edgeSegs = ref.reversed
      ? [...edge.segments].reverse().map(reverseSeg)
      : edge.segments.map(cloneCurveSegment);
    segs.push(...edgeSegs);
  }
  return segs;
}

const KIND_LABELS: Record<string, string> = {
  circle: 'Lingkaran',
  ellipse: 'Elips',
  rounded_rect: 'Persegi Tumpul',
  isosceles_triangle: 'Segitiga',
  star: 'Bintang',
  d_shape: 'Bentuk-D',
};

export function createVectorDocumentFromResult(
  result: VectorizeResult,
  config: VectorizerConfig,
  canvasBackground: string | null = null
): VectorDocument {
  const pathOpt = config.output.path_optimization ?? 'balanced';
  const decimals = pathOpt === 'minimal' ? 3 : pathOpt === 'aggressive' ? 1 : 2;
  const isPureOutline = config.processing.color_mode === 'pure_outline';
  const outlineStrokeWidth = Math.max(0.5, config.output.outline_stroke_width ?? 1.5);

  const layers: VectorLayer[] = [];
  for (const sh of result.shapes) {
    const rgba = parseHexRgba(sh.colorHex);
    if (rgba.a === 0) continue;
    const outerSegs = extractLoopSegments(sh.outerLoop, result.edges);
    if (outerSegs.length === 0) continue;
    const holeSegs = sh.holeLoops
      .map((hl) => extractLoopSegments(hl, result.edges))
      .filter((s) => s.length > 0);

    const kindName = sh.parameterized
      ? KIND_LABELS[sh.parameterized.kind] ?? 'Primitif'
      : holeSegs.length > 0
        ? 'Kontur Berlubang'
        : 'Bentuk Kurva';

    layers.push({
      id: `layer-${sh.id}`,
      shapeId: sh.id,
      regionId: sh.regionId,
      neighborRegionIds: sh.neighborRegionIds ? [...sh.neighborRegionIds] : [],
      isBackgroundCandidate: Boolean(sh.isBackgroundCandidate),
      name: `${kindName} #${sh.colorHex.slice(1, 7)}`,
      visible: true,
      locked: false,
      colorHex: sh.colorHex,
      areaPx: sh.areaPx,
      parameterized: sh.parameterized ? { ...sh.parameterized } : null,
      flattenParameterized: config.output.parameterized_shapes.flatten,
      outerSegs,
      holeSegs,
      useCutouts:
        (isPureOutline || config.output.shape_stacking === 'cutouts') &&
        holeSegs.length > 0,
      isPureOutline,
      outlineStrokeWidth,
    });
  }

  // Background removal: hide the chosen layers and punch real holes around them
  const hiddenRegions = new Set<number>();
  if (config.background?.remove) {
    const selected = selectBackground(layers, config.background);
    if (selected.some(Boolean)) {
      layers.forEach((layer, i) => {
        if (selected[i]) {
          layer.visible = false;
          if (layer.regionId !== undefined) hiddenRegions.add(layer.regionId);
        }
        layer.useCutouts = layer.holeSegs.length > 0;
      });
    }
  }

  const gapFillers: VectorGapFiller[] = [];
  if (
    !isPureOutline &&
    config.output.draw_style === 'fill_shapes' &&
    config.output.gap_filler.enabled
  ) {
    for (const edge of result.edges) {
      if (
        edge.leftRegion >= 0 &&
        edge.rightRegion >= 0 &&
        !hiddenRegions.has(edge.leftRegion) &&
        !hiddenRegions.has(edge.rightRegion) &&
        edge.avgGapColorHex
      ) {
        const rgba = parseHexRgba(edge.avgGapColorHex);
        if (rgba.a === 0 || edge.segments.length === 0) continue;
        gapFillers.push({
          id: `gap-${edge.id}`,
          colorHex: edge.avgGapColorHex,
          strokeWidth: config.output.gap_filler.stroke_width,
          segments: edge.segments.map(cloneCurveSegment),
          isClosedLoop: edge.isClosedLoop,
        });
      }
    }
  }

  return {
    width: result.stats.width,
    height: result.stats.height,
    canvasBackground,
    drawStyle: config.output.draw_style,
    layers,
    gapFillers,
    strokeEdges:
      config.output.draw_style === 'stroke_edges'
        ? result.edges.map((e) => ({
            ...e,
            segments: e.segments.map(cloneCurveSegment),
          }))
        : [],
    centerlineStrokes:
      config.output.draw_style === 'centerline' && result.centerlineStrokes
        ? result.centerlineStrokes.map((s) => ({
            ...s,
            points: s.points.map((p) => ({ ...p })),
          }))
        : undefined,
    decimals,
  };
}

export function segmentsToPathD(
  segs: CurveSegment[],
  decimals = 2,
  closed = true
): string {
  if (segs.length === 0) return '';
  const parts: string[] = [
    `M ${formatCoord(segs[0].p0.x, decimals)} ${formatCoord(segs[0].p0.y, decimals)}`,
  ];
  for (const s of segs) {
    switch (s.type) {
      case 'line':
        parts.push(
          `L ${formatCoord(s.p1.x, decimals)} ${formatCoord(s.p1.y, decimals)}`
        );
        break;
      case 'quadratic':
        parts.push(
          `Q ${formatCoord(s.p1.x, decimals)} ${formatCoord(s.p1.y, decimals)} ${formatCoord(s.p2.x, decimals)} ${formatCoord(s.p2.y, decimals)}`
        );
        break;
      case 'cubic':
        parts.push(
          `C ${formatCoord(s.p1.x, decimals)} ${formatCoord(s.p1.y, decimals)} ${formatCoord(s.p2.x, decimals)} ${formatCoord(s.p2.y, decimals)} ${formatCoord(s.p3.x, decimals)} ${formatCoord(s.p3.y, decimals)}`
        );
        break;
      case 'circular_arc':
        parts.push(
          `A ${formatCoord(s.r, decimals)} ${formatCoord(s.r, decimals)} 0 ${s.largeArc} ${s.sweep} ${formatCoord(s.p1.x, decimals)} ${formatCoord(s.p1.y, decimals)}`
        );
        break;
      case 'elliptical_arc':
        parts.push(
          `A ${formatCoord(s.rx, decimals)} ${formatCoord(s.ry, decimals)} ${formatCoord(s.xAxisRotation, decimals)} ${s.largeArc} ${s.sweep} ${formatCoord(s.p1.x, decimals)} ${formatCoord(s.p1.y, decimals)}`
        );
        break;
    }
  }
  if (closed) parts.push('Z');
  return parts.join(' ');
}

export function getLayerSvgPathD(
  layer: VectorLayer,
  decimals = 2
): string {
  const outerD = segmentsToPathD(layer.outerSegs, decimals, true);
  if (!outerD) return '';
  if (layer.useCutouts && layer.holeSegs.length > 0) {
    const holes = layer.holeSegs
      .map((hl) => segmentsToPathD(hl, decimals, true))
      .filter(Boolean);
    return [outerD, ...holes].join(' ');
  }
  return outerD;
}

export function getSegmentEndPoint(seg: CurveSegment): Point2D {
  switch (seg.type) {
    case 'line':
    case 'circular_arc':
    case 'elliptical_arc':
      return seg.p1;
    case 'quadratic':
      return seg.p2;
    case 'cubic':
      return seg.p3;
  }
}

function withSegmentStart(seg: CurveSegment, p0: Point2D): CurveSegment {
  return { ...seg, p0: clonePoint(p0) };
}

function withSegmentEnd(seg: CurveSegment, end: Point2D): CurveSegment {
  switch (seg.type) {
    case 'line':
    case 'circular_arc':
    case 'elliptical_arc':
      return { ...seg, p1: clonePoint(end) };
    case 'quadratic':
      return { ...seg, p2: clonePoint(end) };
    case 'cubic':
      return { ...seg, p3: clonePoint(end) };
  }
}

export function toggleLayerVisibility(
  doc: VectorDocument,
  layerId: string
): VectorDocument {
  return {
    ...doc,
    layers: doc.layers.map((l) =>
      l.id === layerId ? { ...l, visible: !l.visible } : l
    ),
  };
}

export function toggleLayerLock(
  doc: VectorDocument,
  layerId: string
): VectorDocument {
  return {
    ...doc,
    layers: doc.layers.map((l) =>
      l.id === layerId ? { ...l, locked: !l.locked } : l
    ),
  };
}

export function moveLayerOrder(
  doc: VectorDocument,
  layerId: string,
  direction: 'up' | 'down' | 'top' | 'bottom'
): VectorDocument {
  const idx = doc.layers.findIndex((l) => l.id === layerId);
  if (idx < 0) return doc;
  const next = [...doc.layers];
  const [item] = next.splice(idx, 1);

  if (direction === 'up') {
    next.splice(Math.min(next.length, idx + 1), 0, item);
  } else if (direction === 'down') {
    next.splice(Math.max(0, idx - 1), 0, item);
  } else if (direction === 'top') {
    next.push(item);
  } else {
    next.unshift(item);
  }

  return { ...doc, layers: next };
}

export function updateLayerColor(
  doc: VectorDocument,
  layerId: string,
  colorHex: string
): VectorDocument {
  const norm = colorHex.startsWith('#') ? colorHex.toUpperCase() : `#${colorHex.toUpperCase()}`;
  const fullHex = norm.length === 7 ? `${norm}FF` : norm;
  return {
    ...doc,
    layers: doc.layers.map((l) => {
      if (l.id !== layerId || l.locked) return l;
      const baseName = l.name.replace(/#[0-9A-Fa-f]{6}$/, '').trim();
      return {
        ...l,
        colorHex: fullHex,
        name: `${baseName} #${fullHex.slice(1, 7)}`,
      };
    }),
  };
}

export function deleteLayer(
  doc: VectorDocument,
  layerId: string
): VectorDocument {
  const target = doc.layers.find((l) => l.id === layerId);
  if (!target || target.locked) return doc;
  return {
    ...doc,
    layers: doc.layers.filter((l) => l.id !== layerId),
  };
}

export interface LayerBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
}

function collectSegmentPoints(seg: CurveSegment): Point2D[] {
  switch (seg.type) {
    case 'line':
    case 'circular_arc':
    case 'elliptical_arc':
      return [seg.p0, seg.p1];
    case 'quadratic':
      return [seg.p0, seg.p1, seg.p2];
    case 'cubic':
      return [seg.p0, seg.p1, seg.p2, seg.p3];
  }
}

export function getLayerBounds(layer: VectorLayer): LayerBounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const visitSegs = (segs: CurveSegment[]) => {
    for (const seg of segs) {
      for (const pt of collectSegmentPoints(seg)) {
        if (pt.x < minX) minX = pt.x;
        if (pt.y < minY) minY = pt.y;
        if (pt.x > maxX) maxX = pt.x;
        if (pt.y > maxY) maxY = pt.y;
      }
    }
  };

  visitSegs(layer.outerSegs);
  for (const hole of layer.holeSegs) visitSegs(hole);

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
    return { minX: 0, minY: 0, maxX: 0, maxY: 0, width: 0, height: 0, cx: 0, cy: 0 };
  }
  const width = Math.max(0, maxX - minX);
  const height = Math.max(0, maxY - minY);
  return {
    minX,
    minY,
    maxX,
    maxY,
    width,
    height,
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5,
  };
}

/**
 * Translates, scales (around layer center), and/or rotates a VectorLayer cleanly,
 * preserving undo/redo immutability and respecting layer lock.
 */
export function transformLayer(
  doc: VectorDocument,
  layerId: string,
  params: {
    dx?: number;
    dy?: number;
    scaleX?: number;
    scaleY?: number;
    rotateDeg?: number;
  }
): VectorDocument {
  const target = doc.layers.find((l) => l.id === layerId);
  if (!target || target.locked) return doc;

  const dx = Number.isFinite(params.dx) ? Number(params.dx) : 0;
  const dy = Number.isFinite(params.dy) ? Number(params.dy) : 0;
  const sx =
    Number.isFinite(params.scaleX) && Number(params.scaleX) > 0.05
      ? Number(params.scaleX)
      : 1;
  const sy =
    Number.isFinite(params.scaleY) && Number(params.scaleY) > 0.05
      ? Number(params.scaleY)
      : 1;
  const rotDeg = Number.isFinite(params.rotateDeg) ? Number(params.rotateDeg) : 0;

  if (dx === 0 && dy === 0 && sx === 1 && sy === 1 && rotDeg === 0) {
    return doc;
  }

  const bounds = getLayerBounds(target);
  const rad = (rotDeg * Math.PI) / 180;
  const cosR = Math.cos(rad);
  const sinR = Math.sin(rad);

  const mapPoint = (pt: Point2D): Point2D => {
    const lx = (pt.x - bounds.cx) * sx;
    const ly = (pt.y - bounds.cy) * sy;
    const rx = lx * cosR - ly * sinR;
    const ry = lx * sinR + ly * cosR;
    const next: Point2D = {
      x: bounds.cx + rx + dx,
      y: bounds.cy + ry + dy,
    };
    if (pt.isCorner !== undefined) next.isCorner = pt.isCorner;
    return next;
  };

  const mapSegs = (segs: CurveSegment[]): CurveSegment[] =>
    segs.map((seg) => {
      switch (seg.type) {
        case 'line':
          return { type: 'line', p0: mapPoint(seg.p0), p1: mapPoint(seg.p1) };
        case 'quadratic':
          return {
            type: 'quadratic',
            p0: mapPoint(seg.p0),
            p1: mapPoint(seg.p1),
            p2: mapPoint(seg.p2),
          };
        case 'cubic':
          return {
            type: 'cubic',
            p0: mapPoint(seg.p0),
            p1: mapPoint(seg.p1),
            p2: mapPoint(seg.p2),
            p3: mapPoint(seg.p3),
          };
        case 'circular_arc':
          if (Math.abs(sx - sy) < 1e-4) {
            const center = mapPoint({ x: seg.cx, y: seg.cy });
            return {
              ...seg,
              p0: mapPoint(seg.p0),
              p1: mapPoint(seg.p1),
              r: Math.max(0.1, seg.r * sx),
              cx: center.x,
              cy: center.y,
            };
          }
          return {
            type: 'elliptical_arc',
            p0: mapPoint(seg.p0),
            p1: mapPoint(seg.p1),
            rx: Math.max(0.1, seg.r * sx),
            ry: Math.max(0.1, seg.r * sy),
            xAxisRotation: rotDeg,
            largeArc: seg.largeArc,
            sweep: seg.sweep,
          };
        case 'elliptical_arc':
          return {
            ...seg,
            p0: mapPoint(seg.p0),
            p1: mapPoint(seg.p1),
            rx: Math.max(0.1, seg.rx * sx),
            ry: Math.max(0.1, seg.ry * sy),
            xAxisRotation: seg.xAxisRotation + rotDeg,
          };
      }
    });

  return {
    ...doc,
    layers: doc.layers.map((layer) => {
      if (layer.id !== layerId) return layer;
      return {
        ...layer,
        areaPx: Math.max(1, layer.areaPx * sx * sy),
        flattenParameterized: true,
        parameterized: null,
        outerSegs: mapSegs(layer.outerSegs),
        holeSegs: layer.holeSegs.map(mapSegs),
      };
    }),
  };
}

export type NodeHandleRole = 'anchor' | 'cp1' | 'cp2';

/**
 * Moves an anchor point or Bezier control handle inside a layer's outer contour (-1)
 * or hole contour (0..N-1), updating connected neighbor segment endpoints seamlessly.
 */
export function moveLayerNode(
  doc: VectorDocument,
  layerId: string,
  loopIndex: number,
  segIndex: number,
  role: NodeHandleRole,
  nextPos: Point2D
): VectorDocument {
  const clampedPos: Point2D = {
    x: Math.max(0, Math.min(doc.width, nextPos.x)),
    y: Math.max(0, Math.min(doc.height, nextPos.y)),
  };

  // Capture original vertex coordinates so anchor drags propagate across shared boundaries
  let origAnchor: Point2D | null = null;
  if (role === 'anchor') {
    const srcLayer = doc.layers.find((l) => l.id === layerId && !l.locked);
    const srcLoop = srcLayer
      ? loopIndex < 0
        ? srcLayer.outerSegs
        : srcLayer.holeSegs[loopIndex]
      : null;
    if (srcLoop && srcLoop[segIndex]) {
      origAnchor = { x: srcLoop[segIndex].p0.x, y: srcLoop[segIndex].p0.y };
    }
  }

  const snapSharedVertex = (segs: CurveSegment[], target: Point2D): { segs: CurveSegment[]; changed: boolean } => {
    const n = segs.length;
    if (n === 0) return { segs, changed: false };
    let changed = false;
    const out = segs.map(cloneCurveSegment);
    for (let i = 0; i < n; i++) {
      if (Math.hypot(out[i].p0.x - target.x, out[i].p0.y - target.y) <= 0.35) {
        out[i] = withSegmentStart(out[i], clampedPos);
        const prevIdx = (i - 1 + n) % n;
        out[prevIdx] = withSegmentEnd(out[prevIdx], clampedPos);
        changed = true;
      }
    }
    return { segs: out, changed };
  };

  return {
    ...doc,
    layers: doc.layers.map((layer) => {
      if (layer.locked) return layer;

      if (layer.id !== layerId) {
        if (!origAnchor) return layer;
        const outerRes = snapSharedVertex(layer.outerSegs, origAnchor);
        let holeChanged = false;
        const nextHoles = layer.holeSegs.map((hl) => {
          const hr = snapSharedVertex(hl, origAnchor!);
          if (hr.changed) holeChanged = true;
          return hr.segs;
        });
        if (!outerRes.changed && !holeChanged) return layer;
        return {
          ...layer,
          flattenParameterized: true,
          outerSegs: outerRes.segs,
          holeSegs: nextHoles,
        };
      }

      const targetLoop =
        loopIndex < 0 ? layer.outerSegs : layer.holeSegs[loopIndex];
      if (!targetLoop || segIndex < 0 || segIndex >= targetLoop.length) {
        return layer;
      }

      const updatedLoop = targetLoop.map(cloneCurveSegment);
      const n = updatedLoop.length;
      const seg = updatedLoop[segIndex];

      if (role === 'anchor') {
        updatedLoop[segIndex] = withSegmentStart(seg, clampedPos);
        const prevIdx = (segIndex - 1 + n) % n;
        updatedLoop[prevIdx] = withSegmentEnd(updatedLoop[prevIdx], clampedPos);
      } else if (role === 'cp1') {
        if (seg.type === 'quadratic' || seg.type === 'cubic') {
          updatedLoop[segIndex] = { ...seg, p1: clonePoint(clampedPos) };
        }
      } else if (role === 'cp2') {
        if (seg.type === 'cubic') {
          updatedLoop[segIndex] = { ...seg, p2: clonePoint(clampedPos) };
        }
      }

      if (loopIndex < 0) {
        return {
          ...layer,
          flattenParameterized: true,
          outerSegs: updatedLoop,
        };
      }

      const nextHoles = layer.holeSegs.map((hl, idx) =>
        idx === loopIndex ? updatedLoop : hl
      );
      return {
        ...layer,
        flattenParameterized: true,
        holeSegs: nextHoles,
      };
    }),
  };
}

/**
 * Returns neighboring VectorLayers adjacent to the given layer in the planar Vector Graph.
 */
export function getNeighborLayers(
  doc: VectorDocument,
  layerId: string
): VectorLayer[] {
  const layer = doc.layers.find((l) => l.id === layerId);
  if (!layer || !layer.neighborRegionIds || layer.neighborRegionIds.length === 0) {
    return [];
  }
  const nSet = new Set(layer.neighborRegionIds);
  return doc.layers.filter(
    (other) => other.id !== layerId && other.regionId !== undefined && nSet.has(other.regionId)
  );
}

/**
 * Removes all border-connected background candidate layers while preserving internal white regions.
 */
export function removeBackgroundRegions(doc: VectorDocument): VectorDocument {
  return {
    ...doc,
    layers: doc.layers.filter((l) => l.locked || !l.isBackgroundCandidate),
  };
}

/**
 * Merges sourceLayerId into targetLayerId (combining area, neighbor references,
 * and preserving compound cutout loops inside the unified region layer).
 */
export function mergeRegions(
  doc: VectorDocument,
  sourceLayerId: string,
  targetLayerId: string
): VectorDocument {
  if (sourceLayerId === targetLayerId) return doc;
  const src = doc.layers.find((l) => l.id === sourceLayerId && !l.locked);
  const tgt = doc.layers.find((l) => l.id === targetLayerId && !l.locked);
  if (!src || !tgt) return doc;

  const mergedNeighbors = new Set<number>([
    ...(tgt.neighborRegionIds ?? []),
    ...(src.neighborRegionIds ?? []),
  ]);
  if (tgt.regionId !== undefined) mergedNeighbors.delete(tgt.regionId);
  if (src.regionId !== undefined) mergedNeighbors.delete(src.regionId);

  const mergedLayer: VectorLayer = {
    ...tgt,
    areaPx: tgt.areaPx + src.areaPx,
    neighborRegionIds: Array.from(mergedNeighbors),
    flattenParameterized: true,
    holeSegs: [
      ...tgt.holeSegs,
      ...src.holeSegs.map((hl) => hl.map(cloneCurveSegment)),
    ],
  };

  return {
    ...doc,
    layers: doc.layers
      .filter((l) => l.id !== sourceLayerId)
      .map((l) => (l.id === targetLayerId ? mergedLayer : l)),
  };
}

/**
 * Splits a hole loop out of a compound region layer into its own independent editable VectorLayer.
 */
export function splitHoleToLayer(
  doc: VectorDocument,
  layerId: string,
  holeIndex = 0
): { doc: VectorDocument; newLayerId: string | null } {
  const parent = doc.layers.find((l) => l.id === layerId && !l.locked);
  if (!parent || holeIndex < 0 || holeIndex >= parent.holeSegs.length) {
    return { doc, newLayerId: null };
  }

  const extractedSegs = parent.holeSegs[holeIndex].map(cloneCurveSegment);
  const nextShapeId =
    doc.layers.reduce((max, l) => Math.max(max, l.shapeId), 0) + 1;
  const newLayerId = `layer-split-${nextShapeId}`;

  const childLayer: VectorLayer = {
    id: newLayerId,
    shapeId: nextShapeId,
    regionId: undefined,
    neighborRegionIds: parent.regionId !== undefined ? [parent.regionId] : [],
    isBackgroundCandidate: false,
    name: `Region Pecahan #${parent.colorHex.slice(1, 7)}`,
    visible: true,
    locked: false,
    colorHex: parent.colorHex,
    areaPx: Math.max(1, Math.round(parent.areaPx * 0.12)),
    parameterized: null,
    flattenParameterized: true,
    outerSegs: extractedSegs,
    holeSegs: [],
    useCutouts: false,
    isPureOutline: parent.isPureOutline,
    outlineStrokeWidth: parent.outlineStrokeWidth,
  };

  const nextHoles = parent.holeSegs.filter((_, idx) => idx !== holeIndex);
  const updatedParent: VectorLayer = {
    ...parent,
    holeSegs: nextHoles,
    useCutouts: parent.useCutouts && nextHoles.length > 0,
  };

  const nextLayers: VectorLayer[] = [];
  for (const l of doc.layers) {
    if (l.id === layerId) {
      nextLayers.push(updatedParent, childLayer);
    } else {
      nextLayers.push(l);
    }
  }

  return {
    doc: { ...doc, layers: nextLayers },
    newLayerId,
  };
}

export function setCanvasBackground(
  doc: VectorDocument,
  background: string | null
): VectorDocument {
  return {
    ...doc,
    canvasBackground: background,
  };
}

export function serializeDocumentToSvg(
  doc: VectorDocument,
  options: {
    selectedLayerIds?: string[];
    includeBackground?: boolean;
  } = {}
): string {
  const decimals = doc.decimals;
  const selectedSet =
    options.selectedLayerIds && options.selectedLayerIds.length > 0
      ? new Set(options.selectedLayerIds)
      : null;

  const lines: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${doc.width} ${doc.height}" width="${doc.width}" height="${doc.height}">`,
  ];

  if (options.includeBackground && doc.canvasBackground) {
    const bg = parseHexRgba(doc.canvasBackground);
    if (bg.a > 0) {
      const hex = `#${bg.r.toString(16).padStart(2, '0')}${bg.g
        .toString(16)
        .padStart(2, '0')}${bg.b.toString(16).padStart(2, '0')}`.toUpperCase();
      const op = bg.a < 255 ? ` fill-opacity="${formatCoord(bg.a / 255, decimals)}"` : '';
      lines.push(`  <rect width="100%" height="100%" fill="${hex}"${op} />`);
    }
  }

  if (doc.drawStyle === 'centerline' && doc.centerlineStrokes?.length && !selectedSet) {
    const strokeHex = doc.centerlineStrokes[0].colorHex || '#0F172A';
    lines.push(
      `  <g id="centerline-strokes" fill="none" stroke="${strokeHex}" stroke-linecap="round" stroke-linejoin="round" data-mode="centerline">`
    );
    for (const s of doc.centerlineStrokes) {
      if (s.points.length < 2) continue;
      const parts = [`M ${formatCoord(s.points[0].x, decimals)} ${formatCoord(s.points[0].y, decimals)}`];
      for (let i = 1; i < s.points.length; i++) {
        parts.push(`L ${formatCoord(s.points[i].x, decimals)} ${formatCoord(s.points[i].y, decimals)}`);
      }
      if (s.isClosed) parts.push('Z');
      lines.push(
        `    <path d="${parts.join(' ')}" stroke-width="${formatCoord(s.strokeWidth, 2)}" data-stroke-id="${s.id}" />`
      );
    }
    lines.push(`  </g>`);
  } else if (doc.drawStyle === 'stroke_edges' && !selectedSet) {
    lines.push(
      `  <g id="planar-stroke-edges" fill="none" stroke="#0F172A" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round">`
    );
    for (const edge of doc.strokeEdges) {
      const d = segmentsToPathD(edge.segments, decimals, edge.isClosedLoop);
      if (d) lines.push(`    <path d="${d}" data-edge-id="${edge.id}" />`);
    }
    lines.push(`  </g>`);
  } else {
    if (!selectedSet && doc.gapFillers.length > 0) {
      const gfGroups = new Map<string, string[]>();
      const gfDecimals = Math.min(decimals, 1);
      let gfStrokeWidth = '';
      for (const gf of doc.gapFillers) {
        const rgba = parseHexRgba(gf.colorHex);
        if (rgba.a === 0) continue;
        const d = segmentsToPathD(gf.segments, gfDecimals, gf.isClosedLoop);
        if (!d) continue;
        if (!gfStrokeWidth) gfStrokeWidth = formatCoord(gf.strokeWidth, decimals);
        const opacity =
          rgba.a < 255 ? formatCoord(rgba.a / 255, decimals) : '';
        const key = `${gf.colorHex.slice(0, 7)}|${opacity}`;
        let group = gfGroups.get(key);
        if (!group) {
          group = [];
          gfGroups.set(key, group);
        }
        group.push(d);
      }
      if (gfGroups.size > 0) {
        lines.push(
          `  <g id="gap-filler" fill="none" stroke-width="${gfStrokeWidth}" stroke-linecap="round" stroke-linejoin="round">`
        );
        for (const [key, subpaths] of gfGroups.entries()) {
          const sepIdx = key.indexOf('|');
          const fillHex = key.slice(0, sepIdx);
          const opacity = key.slice(sepIdx + 1);
          const opacityAttr = opacity ? ` stroke-opacity="${opacity}"` : '';
          lines.push(
            `    <path stroke="${fillHex}"${opacityAttr} d="${subpaths.join(' ')}" />`
          );
        }
        lines.push(`  </g>`);
      }
    }

    lines.push(`  <g id="vector-shapes">`);
    for (const layer of doc.layers) {
      if (!layer.visible) continue;
      if (selectedSet && !selectedSet.has(layer.id)) continue;

      const rgba = parseHexRgba(layer.colorHex);
      if (rgba.a === 0) continue;
      const colorBase = layer.colorHex.slice(0, 7);
      const opacityAttr =
        rgba.a < 255
          ? ` ${layer.isPureOutline ? 'stroke-opacity' : 'fill-opacity'}="${formatCoord(rgba.a / 255, decimals)}"`
          : '';
      const paintAttr = layer.isPureOutline
        ? `fill="none" stroke="${colorBase}" stroke-width="${formatCoord(layer.outlineStrokeWidth, decimals)}" stroke-linecap="round" stroke-linejoin="round"${opacityAttr}`
        : `fill="${colorBase}"${opacityAttr}`;

      if (
        !layer.flattenParameterized &&
        layer.parameterized &&
        layer.holeSegs.length === 0
      ) {
        const p = layer.parameterized;
        if (p.kind === 'circle') {
          lines.push(
            `    <circle cx="${formatCoord(p.cx, decimals)}" cy="${formatCoord(p.cy, decimals)}" r="${formatCoord(p.rx, decimals)}" ${paintAttr} data-shape="${p.kind}" />`
          );
          continue;
        }
        if (p.kind === 'ellipse') {
          const rotAttr =
            Math.abs(p.rotationDeg) >= 0.25
              ? ` transform="rotate(${formatCoord(p.rotationDeg, 2)} ${formatCoord(p.cx, decimals)} ${formatCoord(p.cy, decimals)})"`
              : '';
          lines.push(
            `    <ellipse cx="${formatCoord(p.cx, decimals)}" cy="${formatCoord(p.cy, decimals)}" rx="${formatCoord(p.rx, decimals)}" ry="${formatCoord(p.ry, decimals)}"${rotAttr} ${paintAttr} data-shape="${p.kind}" />`
          );
          continue;
        }
        if (p.kind === 'rounded_rect' && p.width && p.height) {
          const x = p.cx - p.width * 0.5;
          const y = p.cy - p.height * 0.5;
          const rAttr =
            p.cornerRadius && p.cornerRadius > 0.5
              ? ` rx="${formatCoord(p.cornerRadius, decimals)}" ry="${formatCoord(p.cornerRadius, decimals)}"`
              : '';
          const rotAttr =
            Math.abs(p.rotationDeg) >= 0.25
              ? ` transform="rotate(${formatCoord(p.rotationDeg, 2)} ${formatCoord(p.cx, decimals)} ${formatCoord(p.cy, decimals)})"`
              : '';
          lines.push(
            `    <rect x="${formatCoord(x, decimals)}" y="${formatCoord(y, decimals)}" width="${formatCoord(p.width, decimals)}" height="${formatCoord(p.height, decimals)}"${rAttr}${rotAttr} ${paintAttr} data-shape="${p.kind}" />`
          );
          continue;
        }
      }

      const d = getLayerSvgPathD(layer, decimals);
      if (!d) continue;
      const fillRule =
        layer.useCutouts && !layer.isPureOutline ? ' fill-rule="evenodd"' : '';
      lines.push(`    <path d="${d}" ${paintAttr}${fillRule} />`);
    }
    lines.push(`  </g>`);
  }

  lines.push(`</svg>`);
  return lines.join('\n');
}

/**
 * Rebuilds a VectorizeResult view from the live VectorDocument (or selected layers only),
 * allowing SVG, DXF, PDF, EPS, and PNG exporters to export edited or selected objects accurately.
 */
export function buildVectorResultFromDocument(
  doc: VectorDocument,
  baseResult: VectorizeResult,
  config: VectorizerConfig,
  selectedLayerIds?: string[]
): VectorizeResult {
  const selectedSet =
    selectedLayerIds && selectedLayerIds.length > 0
      ? new Set(selectedLayerIds)
      : null;

  const activeLayers = doc.layers.filter(
    (l) => l.visible && (!selectedSet || selectedSet.has(l.id))
  );

  const syntheticEdges: PlanarEdge[] = [];
  const syntheticShapes: PlanarShape[] = [];
  let edgeId = 0;

  const makeEdgeFromSegs = (segs: CurveSegment[]): PlanarEdge => {
    const id = edgeId++;
    const pts = segs.map((s) => s.p0);
    if (segs.length > 0) pts.push(getSegmentEndPoint(segs[segs.length - 1]));
    return {
      id,
      leftRegion: 0,
      rightRegion: -1,
      startVertex: pts[0] ?? { x: 0, y: 0 },
      endVertex: pts[pts.length - 1] ?? { x: 0, y: 0 },
      rawPoints: pts,
      simplifiedPoints: pts,
      cornerIndices: [],
      segments: segs,
      isClosedLoop: true,
      avgGapColorHex: null,
    };
  };

  const computeBbox = (segs: CurveSegment[]) => {
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    for (const s of segs) {
      const pts =
        s.type === 'cubic'
          ? [s.p0, s.p1, s.p2, s.p3]
          : s.type === 'quadratic'
            ? [s.p0, s.p1, s.p2]
            : [s.p0, s.p1];
      for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
    }
    return {
      minX: Number.isFinite(minX) ? minX : 0,
      minY: Number.isFinite(minY) ? minY : 0,
      maxX: Number.isFinite(maxX) ? maxX : doc.width,
      maxY: Number.isFinite(maxY) ? maxY : doc.height,
    };
  };

  for (let i = 0; i < activeLayers.length; i++) {
    const layer = activeLayers[i];
    const outerEdge = makeEdgeFromSegs(layer.outerSegs);
    syntheticEdges.push(outerEdge);
    const outerLoop: PlanarLoop = {
      edgeRefs: [{ edgeId: outerEdge.id, reversed: false }],
      areaSigned: layer.areaPx,
      bbox: computeBbox(layer.outerSegs),
    };

    const holeLoops: PlanarLoop[] = [];
    for (const holeSegs of layer.holeSegs) {
      const hEdge = makeEdgeFromSegs(holeSegs);
      syntheticEdges.push(hEdge);
      holeLoops.push({
        edgeRefs: [{ edgeId: hEdge.id, reversed: false }],
        areaSigned: -1,
        bbox: computeBbox(holeSegs),
      });
    }

    syntheticShapes.push({
      id: layer.shapeId,
      regionId: i,
      colorHex: layer.colorHex,
      areaPx: layer.areaPx,
      outerLoop,
      holeLoops,
      parameterized: layer.flattenParameterized ? null : layer.parameterized,
      parentRegionId: null,
      depth: i,
    });
  }

  const edgesForExport =
    doc.drawStyle === 'stroke_edges' && !selectedSet
      ? doc.strokeEdges
      : syntheticEdges;

  const svg = serializeDocumentToSvg(doc, { selectedLayerIds });
  const dxf =
    doc.drawStyle === 'centerline' && !selectedSet
      ? baseResult.dxf
      : generateDxf(
          edgesForExport,
          doc.height,
          config.output.dxf.compatibility_level,
          config.curve_error_tolerance
        );

  return {
    ...baseResult,
    svg,
    dxf,
    shapes: syntheticShapes,
    edges: edgesForExport,
    stats: {
      ...baseResult.stats,
      outputShapes: syntheticShapes.length,
      svgByteSize:
        typeof TextEncoder !== 'undefined'
          ? new TextEncoder().encode(svg).length
          : svg.length,
    },
  };
}
