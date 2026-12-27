import {
  DetectedPrimitiveItem,
  GeometryEditSettings,
  GeometryReport,
  ParameterizedShapeKind,
  PlanarShape,
  RepeatedShapeGroup,
  SymmetryReport,
} from './types';

export const DEFAULT_GEOMETRY_EDIT: GeometryEditSettings = {
  enabled: true,
  symmetry: {
    enabled: false,
    horizontal: true,
    vertical: true,
  },
  repeatedGroupIds: [],
  disabledPrimitiveKinds: [],
  disabledShapeIds: [],
};

export const PRIMITIVE_KIND_LABELS: Record<ParameterizedShapeKind, string> = {
  circle: 'Lingkaran',
  ellipse: 'Elips',
  rounded_rect: 'Persegi Tumpul',
  isosceles_triangle: 'Segitiga',
  star: 'Bintang',
  d_shape: 'Bentuk D',
};

export function normalizeGeometryEdit(
  settings?: Partial<GeometryEditSettings> | null
): GeometryEditSettings {
  if (!settings) {
    return {
      enabled: true,
      symmetry: { enabled: false, horizontal: true, vertical: true },
      repeatedGroupIds: [],
      disabledPrimitiveKinds: [],
      disabledShapeIds: [],
    };
  }
  return {
    enabled: settings.enabled !== false,
    symmetry: {
      enabled: Boolean(settings.symmetry?.enabled),
      horizontal: settings.symmetry?.horizontal !== false,
      vertical: settings.symmetry?.vertical !== false,
    },
    repeatedGroupIds: Array.isArray(settings.repeatedGroupIds)
      ? [...settings.repeatedGroupIds]
      : [],
    disabledPrimitiveKinds: Array.isArray(settings.disabledPrimitiveKinds)
      ? [...settings.disabledPrimitiveKinds]
      : [],
    disabledShapeIds: Array.isArray(settings.disabledShapeIds)
      ? [...settings.disabledShapeIds]
      : [],
  };
}

export function isDefaultGeometryEdit(
  settings?: Partial<GeometryEditSettings> | null
): boolean {
  if (!settings) return true;
  const n = normalizeGeometryEdit(settings);
  return (
    n.enabled &&
    !n.symmetry.enabled &&
    n.symmetry.horizontal &&
    n.symmetry.vertical &&
    n.repeatedGroupIds.length === 0 &&
    n.disabledPrimitiveKinds.length === 0 &&
    n.disabledShapeIds.length === 0
  );
}

function sizeClose(a: number, b: number, relTol: number): boolean {
  const mx = Math.max(a, b, 1e-6);
  return Math.abs(a - b) / mx <= relTol;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) * 0.5;
}

/**
 * Groups non-background regions that share color, shape kind, and very similar
 * dimensions (e.g., repeated dots, pearls, icons, or badges).
 */
export function detectRepeatedShapeGroups(
  shapes: PlanarShape[],
  width: number,
  height: number
): RepeatedShapeGroup[] {
  const imgArea = Math.max(1, width * height);
  const eligible = shapes.filter((sh) => {
    if (sh.isBackgroundCandidate) return false;
    if (sh.depth === 0 && sh.areaPx / imgArea > 0.65) return false;
    const b = sh.outerLoop.bbox;
    const bw = b.maxX - b.minX;
    const bh = b.maxY - b.minY;
    return bw >= 3 && bh >= 3 && sh.areaPx >= 4;
  });

  const used = new Set<number>();
  const groups: RepeatedShapeGroup[] = [];

  for (let i = 0; i < eligible.length; i++) {
    const seed = eligible[i];
    if (used.has(seed.regionId)) continue;

    const sb = seed.outerLoop.bbox;
    const sw = sb.maxX - sb.minX;
    const sh = sb.maxY - sb.minY;
    const seedKind: ParameterizedShapeKind | 'freeform' =
      seed.parameterized?.kind ?? 'freeform';

    const members: PlanarShape[] = [seed];
    for (let j = i + 1; j < eligible.length; j++) {
      const other = eligible[j];
      if (used.has(other.regionId)) continue;
      if (other.colorHex !== seed.colorHex) continue;
      const otherKind: ParameterizedShapeKind | 'freeform' =
        other.parameterized?.kind ?? 'freeform';
      if (otherKind !== seedKind) continue;

      const ob = other.outerLoop.bbox;
      const ow = ob.maxX - ob.minX;
      const oh = ob.maxY - ob.minY;

      if (
        sizeClose(sw, ow, 0.16) &&
        sizeClose(sh, oh, 0.16) &&
        sizeClose(seed.areaPx, other.areaPx, 0.22)
      ) {
        members.push(other);
      }
    }

    if (members.length >= 2) {
      for (const m of members) used.add(m.regionId);
      const widths = members.map((m) => m.outerLoop.bbox.maxX - m.outerLoop.bbox.minX);
      const heights = members.map((m) => m.outerLoop.bbox.maxY - m.outerLoop.bbox.minY);
      const avgW = widths.reduce((a, b) => a + b, 0) / members.length;
      const avgH = heights.reduce((a, b) => a + b, 0) / members.length;
      const avgA = members.reduce((a, m) => a + m.areaPx, 0) / members.length;
      const sortedIds = members.map((m) => m.regionId).sort((a, b) => a - b);
      // Position-invariant stable ID derived from color + kind + quantized size + count
      const id = `rep:${seed.colorHex}:${seedKind}:${Math.round(avgW)}x${Math.round(avgH)}:${sortedIds.length}:${sortedIds[0]}`;
      groups.push({
        id,
        colorHex: seed.colorHex,
        regionIds: sortedIds,
        kind: seedKind,
        avgWidth: avgW,
        avgHeight: avgH,
        avgAreaPx: avgA,
      });
    }
  }

  return groups.sort((a, b) => b.regionIds.length - a.regionIds.length || b.avgAreaPx - a.avgAreaPx);
}

/**
 * Counts detected symmetries, repeated shape groups, and fitted primitives
 * before any user overrides disable or snap them.
 */
export function buildGeometryReport(
  shapes: PlanarShape[],
  symmetry: SymmetryReport,
  width: number,
  height: number
): GeometryReport {
  let symmetryCount = 0;
  if (symmetry.hasHorizontal) symmetryCount++;
  if (symmetry.hasVertical) symmetryCount++;
  if (symmetry.rotationalOrder) symmetryCount++;
  else if (symmetry.hasRadial) symmetryCount++;

  const repeatedGroups = detectRepeatedShapeGroups(shapes, width, height);
  const primitives: DetectedPrimitiveItem[] = [];
  for (const sh of shapes) {
    if (!sh.parameterized) continue;
    const p = sh.parameterized;
    primitives.push({
      regionId: sh.regionId,
      colorHex: sh.colorHex,
      kind: p.kind,
      cx: p.cx,
      cy: p.cy,
      rx: p.rx,
      ry: p.ry,
      width: p.width,
      height: p.height,
      cornerRadius: p.cornerRadius,
      rotationDeg: p.rotationDeg,
    });
  }

  return {
    symmetryCount,
    repeatedGroups,
    primitives,
  };
}

/**
 * Applies Geometry panel overrides cleanly to the assembled shapes list.
 * Never mutates cached planar graph edges.
 */
export function applyGeometryOverrides(
  shapes: PlanarShape[],
  symmetry: SymmetryReport,
  geometryReport: GeometryReport,
  width: number,
  height: number,
  settings: GeometryEditSettings
): void {
  const norm = normalizeGeometryEdit(settings);

  if (!norm.enabled) {
    for (const sh of shapes) {
      sh.parameterized = null;
    }
    return;
  }

  // 1. Optional per-axis symmetry snapping for parameterized shapes
  if (norm.symmetry.enabled) {
    const snapTol = Math.max(1.5, Math.min(3.5, Math.hypot(width, height) * 0.012));
    if (norm.symmetry.horizontal && symmetry.hasHorizontal) {
      for (const sh of shapes) {
        if (!sh.parameterized) continue;
        if (Math.abs(sh.parameterized.cx - symmetry.axisX) <= snapTol) {
          sh.parameterized.cx = symmetry.axisX;
        }
      }
    }
    if (norm.symmetry.vertical && symmetry.hasVertical) {
      for (const sh of shapes) {
        if (!sh.parameterized) continue;
        if (Math.abs(sh.parameterized.cy - symmetry.axisY) <= snapTol) {
          sh.parameterized.cy = symmetry.axisY;
        }
      }
    }
  }

  // 2. Optional repeated-shape size equalization (guarded <= 16% spread)
  if (norm.repeatedGroupIds.length > 0) {
    const activeGroups = new Set(norm.repeatedGroupIds);
    const byRegion = new Map(shapes.map((s) => [s.regionId, s]));
    for (const group of geometryReport.repeatedGroups) {
      if (!activeGroups.has(group.id)) continue;
      const members = group.regionIds
        .map((rid) => byRegion.get(rid))
        .filter((s): s is PlanarShape => Boolean(s && s.parameterized));
      if (members.length < 2) continue;

      if (group.kind === 'circle') {
        const medR = median(members.map((m) => m.parameterized!.rx));
        for (const m of members) {
          if (sizeClose(m.parameterized!.rx, medR, 0.16)) {
            m.parameterized!.rx = medR;
            m.parameterized!.ry = medR;
          }
        }
      } else if (group.kind === 'ellipse') {
        const medRx = median(members.map((m) => m.parameterized!.rx));
        const medRy = median(members.map((m) => m.parameterized!.ry));
        for (const m of members) {
          if (
            sizeClose(m.parameterized!.rx, medRx, 0.16) &&
            sizeClose(m.parameterized!.ry, medRy, 0.16)
          ) {
            m.parameterized!.rx = medRx;
            m.parameterized!.ry = medRy;
          }
        }
      } else if (group.kind === 'rounded_rect') {
        const medW = median(members.map((m) => m.parameterized!.width ?? 0));
        const medH = median(members.map((m) => m.parameterized!.height ?? 0));
        if (medW > 0 && medH > 0) {
          for (const m of members) {
            const p = m.parameterized!;
            if (
              p.width &&
              p.height &&
              sizeClose(p.width, medW, 0.16) &&
              sizeClose(p.height, medH, 0.16)
            ) {
              p.width = medW;
              p.height = medH;
            }
          }
        }
      }
    }
  }

  // 3. Disable primitive kinds or individual regions if requested
  if (
    norm.disabledPrimitiveKinds.length > 0 ||
    norm.disabledShapeIds.length > 0
  ) {
    const disabledKinds = new Set(norm.disabledPrimitiveKinds);
    const disabledIds = new Set(norm.disabledShapeIds);
    for (const sh of shapes) {
      if (!sh.parameterized) continue;
      if (disabledKinds.has(sh.parameterized.kind) || disabledIds.has(sh.regionId)) {
        sh.parameterized = null;
      }
    }
  }
}
