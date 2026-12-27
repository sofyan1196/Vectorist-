import { segmentToLinesAndCubics } from './exporters/geometryMath';
import { BackgroundEdit, CurveSegment, Point2D } from './types';

export interface BackgroundShape {
  colorHex: string;
  isBackgroundCandidate?: boolean;
  outerSegs: CurveSegment[];
  holeSegs: CurveSegment[][];
}

export const EMPTY_BACKGROUND: BackgroundEdit = {
  remove: false,
  mode: 'mask',
  points: [],
  colors: [],
};

function flatten(segments: CurveSegment[]): Point2D[] {
  const out: Point2D[] = [];
  for (const seg of segments) {
    for (const part of segmentToLinesAndCubics(seg)) {
      if (part.type === 'line') {
        out.push(part.p0);
        continue;
      }
      for (let i = 0; i < 12; i++) {
        const t = i / 12;
        const u = 1 - t;
        out.push({
          x: u * u * u * part.p0.x + 3 * u * u * t * part.p1.x + 3 * u * t * t * part.p2!.x + t * t * t * part.p3!.x,
          y: u * u * u * part.p0.y + 3 * u * u * t * part.p1.y + 3 * u * t * t * part.p2!.y + t * t * t * part.p3!.y,
        });
      }
    }
  }
  return out;
}

function inside(pt: Point2D, poly: Point2D[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) {
      hit = !hit;
    }
  }
  return hit;
}

/** Index of the shape whose own area (outline minus holes) contains the point. */
export function shapeAtPoint(shapes: BackgroundShape[], pt: Point2D): number {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (!inside(pt, flatten(s.outerSegs))) continue;
    if (s.holeSegs.some((h) => inside(pt, flatten(h)))) continue;
    return i;
  }
  return -1;
}

/** Which shapes count as background (shown in the preview even when not yet removed). */
export function selectBackground(
  shapes: BackgroundShape[],
  edit: BackgroundEdit
): boolean[] {
  const selected = shapes.map(
    (s) => Boolean(s.isBackgroundCandidate) !== edit.colors.includes(s.colorHex)
  );
  for (const pt of edit.points) {
    const i = shapeAtPoint(shapes, pt);
    if (i >= 0) selected[i] = !selected[i];
  }
  return selected;
}

/** Result of clicking a shape. Clicking also switches removal on. */
export function toggleBackgroundAt(
  shapes: BackgroundShape[],
  edit: BackgroundEdit,
  pt: Point2D
): BackgroundEdit {
  const hit = shapeAtPoint(shapes, pt);
  if (hit < 0) return edit;
  if (edit.mode === 'color') {
    const color = shapes[hit].colorHex;
    const colors = edit.colors.includes(color)
      ? edit.colors.filter((c) => c !== color)
      : [...edit.colors, color];
    // Drop single-shape flips of this color so the whole color behaves alike
    const points = edit.points.filter((p) => {
      const i = shapeAtPoint(shapes, p);
      return i < 0 || shapes[i].colorHex !== color;
    });
    return { ...edit, remove: true, colors, points };
  }
  const rest = edit.points.filter((p) => shapeAtPoint(shapes, p) !== hit);
  const points = rest.length < edit.points.length ? rest : [...edit.points, pt];
  return { ...edit, remove: true, points };
}
