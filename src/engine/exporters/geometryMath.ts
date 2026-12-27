import {
  CurveSegment,
  PlanarEdge,
  PlanarLoop,
  Point2D,
} from '../types';

export const KAPPA = 0.552284749831;

export interface CubicSegment {
  type: 'cubic';
  p0: Point2D;
  p1: Point2D;
  p2: Point2D;
  p3: Point2D;
}

export interface LineOrCubicSegment {
  type: 'line' | 'cubic';
  p0: Point2D;
  p1: Point2D;
  p2?: Point2D;
  p3?: Point2D;
}

export function formatCoord(n: number, decimals = 3): string {
  if (!Number.isFinite(n)) return '0';
  const factor =
    decimals === 1 ? 10 : decimals === 2 ? 100 : decimals === 4 ? 10000 : 1000;
  const rounded = Math.round(n * factor) / factor;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

export function parseHexRgba(hex: string): {
  r: number;
  g: number;
  b: number;
  a: number;
} {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 6
      ? `${clean}ff`
      : clean.length === 3
        ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}ff`
        : clean.padEnd(8, 'f').slice(0, 8);
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  const a = parseInt(full.slice(6, 8), 16);
  return {
    r: Number.isFinite(r) ? r : 0,
    g: Number.isFinite(g) ? g : 0,
    b: Number.isFinite(b) ? b : 0,
    a: Number.isFinite(a) ? a : 255,
  };
}

export function blendRgbaOverHex(
  fgHex: string,
  bgHex: string | null | undefined
): { r: number; g: number; b: number } {
  const fg = parseHexRgba(fgHex);
  const bg = parseHexRgba(bgHex || '#FFFFFFFF');
  const alpha = Math.max(0, Math.min(1, fg.a / 255));
  return {
    r: (fg.r * alpha + bg.r * (1 - alpha)) / 255,
    g: (fg.g * alpha + bg.g * (1 - alpha)) / 255,
    b: (fg.b * alpha + bg.b * (1 - alpha)) / 255,
  };
}

export function reverseSegment(seg: CurveSegment): CurveSegment {
  switch (seg.type) {
    case 'line':
      return { type: 'line', p0: seg.p1, p1: seg.p0 };
    case 'quadratic':
      return { type: 'quadratic', p0: seg.p2, p1: seg.p1, p2: seg.p0 };
    case 'cubic':
      return {
        type: 'cubic',
        p0: seg.p3,
        p1: seg.p2,
        p2: seg.p1,
        p3: seg.p0,
      };
    case 'circular_arc':
      return {
        ...seg,
        p0: seg.p1,
        p1: seg.p0,
        sweep: seg.sweep === 1 ? 0 : 1,
      };
    case 'elliptical_arc':
      return {
        ...seg,
        p0: seg.p1,
        p1: seg.p0,
        sweep: seg.sweep === 1 ? 0 : 1,
      };
  }
}

export function getLoopCurveSegments(
  loop: PlanarLoop,
  edges: PlanarEdge[]
): CurveSegment[] {
  const segs: CurveSegment[] = [];
  for (const ref of loop.edgeRefs) {
    const edge = edges[ref.edgeId];
    if (!edge) continue;
    const edgeSegs = ref.reversed
      ? [...edge.segments].reverse().map(reverseSegment)
      : edge.segments;
    segs.push(...edgeSegs);
  }
  return segs;
}

export function quadraticToCubic(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D
): CubicSegment {
  return {
    type: 'cubic',
    p0,
    p1: {
      x: p0.x + (2 / 3) * (p1.x - p0.x),
      y: p0.y + (2 / 3) * (p1.y - p0.y),
    },
    p2: {
      x: p2.x + (2 / 3) * (p1.x - p2.x),
      y: p2.y + (2 / 3) * (p1.y - p2.y),
    },
    p3: p2,
  };
}

/**
 * Converts an SVG elliptical arc (W3C SVG 1.1 F.6.5/F.6.6) into exact <=90deg cubic Bezier segments.
 */
export function ellipticalArcToCubics(
  p0: Point2D,
  p1: Point2D,
  rxIn: number,
  ryIn: number,
  xAxisRotationDeg: number,
  largeArc: 0 | 1,
  sweep: 0 | 1
): LineOrCubicSegment[] {
  if (Math.hypot(p1.x - p0.x, p1.y - p0.y) < 1e-6) {
    return [];
  }
  let rx = Math.abs(rxIn);
  let ry = Math.abs(ryIn);
  if (rx < 1e-4 || ry < 1e-4) {
    return [{ type: 'line', p0, p1 }];
  }

  const phi = (xAxisRotationDeg * Math.PI) / 180;
  const cosPhi = Math.cos(phi);
  const sinPhi = Math.sin(phi);

  const dx2 = (p0.x - p1.x) * 0.5;
  const dy2 = (p0.y - p1.y) * 0.5;
  const x1p = cosPhi * dx2 + sinPhi * dy2;
  const y1p = -sinPhi * dx2 + cosPhi * dy2;

  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    const scale = Math.sqrt(lambda);
    rx *= scale;
    ry *= scale;
  }

  const rxSq = rx * rx;
  const rySq = ry * ry;
  const x1pSq = x1p * x1p;
  const y1pSq = y1p * y1p;
  const denom = rxSq * y1pSq + rySq * x1pSq;
  const num = Math.max(0, rxSq * rySq - denom);
  const factor =
    denom > 1e-9 ? Math.sqrt(num / denom) * (largeArc === sweep ? -1 : 1) : 0;

  const cxp = factor * ((rx * y1p) / ry);
  const cyp = factor * (-(ry * x1p) / rx);

  const cx = cosPhi * cxp - sinPhi * cyp + (p0.x + p1.x) * 0.5;
  const cy = sinPhi * cxp + cosPhi * cyp + (p0.y + p1.y) * 0.5;

  const vecAngle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy;
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy);
    const ratio = len > 1e-9 ? Math.max(-1, Math.min(1, dot / len)) : 1;
    const sign = ux * vy - uy * vx < 0 ? -1 : 1;
    return sign * Math.acos(ratio);
  };

  const theta1 = vecAngle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let dTheta = vecAngle(
    (x1p - cxp) / rx,
    (y1p - cyp) / ry,
    (-x1p - cxp) / rx,
    (-y1p - cyp) / ry
  );
  if (sweep === 0 && dTheta > 0) dTheta -= Math.PI * 2;
  if (sweep === 1 && dTheta < 0) dTheta += Math.PI * 2;

  const segCount = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI * 0.5)));
  const stepAngle = dTheta / segCount;
  const alpha = (4 / 3) * Math.tan(stepAngle / 4);

  const mapPoint = (cosT: number, sinT: number): Point2D => {
    const ex = rx * cosT;
    const ey = ry * sinT;
    return {
      x: cosPhi * ex - sinPhi * ey + cx,
      y: sinPhi * ex + cosPhi * ey + cy,
    };
  };

  const result: LineOrCubicSegment[] = [];
  let prevPt = p0;
  for (let i = 0; i < segCount; i++) {
    const t0 = theta1 + i * stepAngle;
    const t1 = theta1 + (i + 1) * stepAngle;
    const cos0 = Math.cos(t0);
    const sin0 = Math.sin(t0);
    const cos1 = Math.cos(t1);
    const sin1 = Math.sin(t1);

    const endPt = i === segCount - 1 ? p1 : mapPoint(cos1, sin1);
    const c1 = mapPoint(cos0 - alpha * sin0, sin0 + alpha * cos0);
    const c2 = mapPoint(cos1 + alpha * sin1, sin1 - alpha * cos1);
    result.push({
      type: 'cubic',
      p0: prevPt,
      p1: c1,
      p2: c2,
      p3: endPt,
    });
    prevPt = endPt;
  }

  return result;
}

export function segmentToLinesAndCubics(
  seg: CurveSegment
): LineOrCubicSegment[] {
  switch (seg.type) {
    case 'line':
      return [{ type: 'line', p0: seg.p0, p1: seg.p1 }];
    case 'quadratic':
      return [quadraticToCubic(seg.p0, seg.p1, seg.p2)];
    case 'cubic':
      return [
        {
          type: 'cubic',
          p0: seg.p0,
          p1: seg.p1,
          p2: seg.p2,
          p3: seg.p3,
        },
      ];
    case 'circular_arc':
      return ellipticalArcToCubics(
        seg.p0,
        seg.p1,
        seg.r,
        seg.r,
        0,
        seg.largeArc,
        seg.sweep
      );
    case 'elliptical_arc':
      return ellipticalArcToCubics(
        seg.p0,
        seg.p1,
        seg.rx,
        seg.ry,
        seg.xAxisRotation,
        seg.largeArc,
        seg.sweep
      );
  }
}

export function buildEllipseCubics(
  cx: number,
  cy: number,
  rx: number,
  ry: number
): CubicSegment[] {
  const ox = rx * KAPPA;
  const oy = ry * KAPPA;
  const top: Point2D = { x: cx, y: cy - ry };
  const right: Point2D = { x: cx + rx, y: cy };
  const bottom: Point2D = { x: cx, y: cy + ry };
  const left: Point2D = { x: cx - rx, y: cy };

  return [
    {
      type: 'cubic',
      p0: top,
      p1: { x: cx + ox, y: cy - ry },
      p2: { x: cx + rx, y: cy - oy },
      p3: right,
    },
    {
      type: 'cubic',
      p0: right,
      p1: { x: cx + rx, y: cy + oy },
      p2: { x: cx + ox, y: cy + ry },
      p3: bottom,
    },
    {
      type: 'cubic',
      p0: bottom,
      p1: { x: cx - ox, y: cy + ry },
      p2: { x: cx - rx, y: cy + oy },
      p3: left,
    },
    {
      type: 'cubic',
      p0: left,
      p1: { x: cx - rx, y: cy - oy },
      p2: { x: cx - ox, y: cy - ry },
      p3: top,
    },
  ];
}

export function buildRoundedRectSegments(
  x: number,
  y: number,
  w: number,
  h: number,
  rIn: number
): LineOrCubicSegment[] {
  const r = Math.max(0, Math.min(rIn, w * 0.5, h * 0.5));
  if (r <= 0.5) {
    const tl = { x, y };
    const tr = { x: x + w, y };
    const br = { x: x + w, y: y + h };
    const bl = { x, y: y + h };
    return [
      { type: 'line', p0: tl, p1: tr },
      { type: 'line', p0: tr, p1: br },
      { type: 'line', p0: br, p1: bl },
      { type: 'line', p0: bl, p1: tl },
    ];
  }
  const k = r * KAPPA;
  const p0 = { x: x + r, y };
  const p1 = { x: x + w - r, y };
  const p2 = { x: x + w, y: y + r };
  const p3 = { x: x + w, y: y + h - r };
  const p4 = { x: x + w - r, y: y + h };
  const p5 = { x: x + r, y: y + h };
  const p6 = { x, y: y + h - r };
  const p7 = { x, y: y + r };

  return [
    { type: 'line', p0, p1 },
    {
      type: 'cubic',
      p0: p1,
      p1: { x: x + w - r + k, y },
      p2: { x: x + w, y: y + r - k },
      p3: p2,
    },
    { type: 'line', p0: p2, p1: p3 },
    {
      type: 'cubic',
      p0: p3,
      p1: { x: x + w, y: y + h - r + k },
      p2: { x: x + w - r + k, y: y + h },
      p3: p4,
    },
    { type: 'line', p0: p4, p1: p5 },
    {
      type: 'cubic',
      p0: p5,
      p1: { x: x + r - k, y: y + h },
      p2: { x, y: y + h - r + k },
      p3: p6,
    },
    { type: 'line', p0: p6, p1: p7 },
    {
      type: 'cubic',
      p0: p7,
      p1: { x, y: y + r - k },
      p2: { x: x + r - k, y },
      p3: p0,
    },
  ];
}

export function rotateLineOrCubicSegments(
  segs: LineOrCubicSegment[],
  cx: number,
  cy: number,
  rotationDeg: number
): LineOrCubicSegment[] {
  if (!Number.isFinite(rotationDeg) || Math.abs(rotationDeg) < 0.25) {
    return segs;
  }
  const rad = (rotationDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const rotPt = (pt: Point2D): Point2D => {
    const dx = pt.x - cx;
    const dy = pt.y - cy;
    return {
      x: cx + dx * cos - dy * sin,
      y: cy + dx * sin + dy * cos,
    };
  };
  return segs.map((s) => ({
    ...s,
    p0: rotPt(s.p0),
    p1: rotPt(s.p1),
    ...(s.p2 ? { p2: rotPt(s.p2) } : {}),
    ...(s.p3 ? { p3: rotPt(s.p3) } : {}),
  }));
}

