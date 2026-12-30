import { validateAndSanitizeSvg } from '../engine/svgSecurity';
import { buildVectorResultFromDocument, VectorDocument, VectorLayer } from './VectorDocument';
import {
  CurveSegment,
  DEFAULT_CONFIG,
  ParameterizedShapeMeta,
  Point2D,
  VectorizerConfig,
  VectorizeResult,
} from '../engine/types';

const CSS_NAMED_COLORS: Record<string, string> = {
  black: '#000000',
  white: '#FFFFFF',
  red: '#FF0000',
  green: '#008000',
  blue: '#0000FF',
  yellow: '#FFFF00',
  orange: '#FFA500',
  purple: '#800080',
  pink: '#FFC0CB',
  cyan: '#00FFFF',
  aqua: '#00FFFF',
  magenta: '#FF00FF',
  gray: '#808080',
  grey: '#808080',
  silver: '#C0C0C0',
  navy: '#000080',
  teal: '#008080',
  lime: '#00FF00',
  maroon: '#800000',
  olive: '#808000',
  indigo: '#4B0082',
  violet: '#EE82EE',
  gold: '#FFD700',
  coral: '#FF7F50',
  brown: '#A52A2A',
  currentcolor: '#0F172A',
};

type Matrix2D = [number, number, number, number, number, number]; // [a, b, c, d, e, f]
const IDENTITY_MATRIX: Matrix2D = [1, 0, 0, 1, 0, 0];

function mulMatrix(m1: Matrix2D, m2: Matrix2D): Matrix2D {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function applyMatrixToPoint(pt: Point2D, m: Matrix2D): Point2D {
  const out: Point2D = {
    x: m[0] * pt.x + m[2] * pt.y + m[4],
    y: m[1] * pt.x + m[3] * pt.y + m[5],
  };
  if (pt.isCorner !== undefined) out.isCorner = pt.isCorner;
  return out;
}

function parseTransformAttr(raw: string | null): Matrix2D {
  if (!raw || !raw.trim()) return IDENTITY_MATRIX;
  let acc: Matrix2D = [...IDENTITY_MATRIX];
  const fnRe = /([a-zA-Z]+)\s*\(([^)]*)\)/g;
  let m: RegExpExecArray | null;
  while ((m = fnRe.exec(raw)) !== null) {
    const fn = m[1].toLowerCase();
    const args = (m[2].match(/[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g) ?? []).map(Number);
    let next: Matrix2D = IDENTITY_MATRIX;
    if (fn === 'translate' && args.length >= 1) {
      next = [1, 0, 0, 1, args[0] || 0, args[1] || 0];
    } else if (fn === 'scale' && args.length >= 1) {
      const sx = Number.isFinite(args[0]) ? args[0] : 1;
      const sy = args.length >= 2 && Number.isFinite(args[1]) ? args[1] : sx;
      next = [sx, 0, 0, sy, 0, 0];
    } else if (fn === 'rotate' && args.length >= 1) {
      const rad = ((args[0] || 0) * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      if (args.length >= 3) {
        const cx = args[1] || 0;
        const cy = args[2] || 0;
        const t1: Matrix2D = [1, 0, 0, 1, cx, cy];
        const r: Matrix2D = [cos, sin, -sin, cos, 0, 0];
        const t2: Matrix2D = [1, 0, 0, 1, -cx, -cy];
        next = mulMatrix(mulMatrix(t1, r), t2);
      } else {
        next = [cos, sin, -sin, cos, 0, 0];
      }
    } else if (fn === 'matrix' && args.length >= 6) {
      next = [args[0], args[1], args[2], args[3], args[4], args[5]];
    }
    acc = mulMatrix(acc, next);
  }
  return acc;
}

function isIdentityMatrix(m: Matrix2D): boolean {
  return (
    Math.abs(m[0] - 1) < 1e-6 &&
    Math.abs(m[1]) < 1e-6 &&
    Math.abs(m[2]) < 1e-6 &&
    Math.abs(m[3] - 1) < 1e-6 &&
    Math.abs(m[4]) < 1e-6 &&
    Math.abs(m[5]) < 1e-6
  );
}

function transformSegments(segs: CurveSegment[], m: Matrix2D): CurveSegment[] {
  if (isIdentityMatrix(m)) return segs;
  const scaleApproxX = Math.hypot(m[0], m[1]);
  const scaleApproxY = Math.hypot(m[2], m[3]);
  const rotDeg = (Math.atan2(m[1], m[0]) * 180) / Math.PI;
  return segs.map((seg) => {
    switch (seg.type) {
      case 'line':
        return {
          type: 'line',
          p0: applyMatrixToPoint(seg.p0, m),
          p1: applyMatrixToPoint(seg.p1, m),
        };
      case 'quadratic':
        return {
          type: 'quadratic',
          p0: applyMatrixToPoint(seg.p0, m),
          p1: applyMatrixToPoint(seg.p1, m),
          p2: applyMatrixToPoint(seg.p2, m),
        };
      case 'cubic':
        return {
          type: 'cubic',
          p0: applyMatrixToPoint(seg.p0, m),
          p1: applyMatrixToPoint(seg.p1, m),
          p2: applyMatrixToPoint(seg.p2, m),
          p3: applyMatrixToPoint(seg.p3, m),
        };
      case 'circular_arc': {
        const c = applyMatrixToPoint({ x: seg.cx, y: seg.cy }, m);
        if (Math.abs(scaleApproxX - scaleApproxY) < 1e-3) {
          return {
            ...seg,
            p0: applyMatrixToPoint(seg.p0, m),
            p1: applyMatrixToPoint(seg.p1, m),
            r: Math.max(0.1, seg.r * scaleApproxX),
            cx: c.x,
            cy: c.y,
          };
        }
        return {
          type: 'elliptical_arc',
          p0: applyMatrixToPoint(seg.p0, m),
          p1: applyMatrixToPoint(seg.p1, m),
          rx: Math.max(0.1, seg.r * scaleApproxX),
          ry: Math.max(0.1, seg.r * scaleApproxY),
          xAxisRotation: rotDeg,
          largeArc: seg.largeArc,
          sweep: seg.sweep,
        };
      }
      case 'elliptical_arc':
        return {
          ...seg,
          p0: applyMatrixToPoint(seg.p0, m),
          p1: applyMatrixToPoint(seg.p1, m),
          rx: Math.max(0.1, seg.rx * scaleApproxX),
          ry: Math.max(0.1, seg.ry * scaleApproxY),
          xAxisRotation: seg.xAxisRotation + rotDeg,
        };
    }
  });
}

function parseStyleMap(styleStr: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!styleStr) return map;
  for (const decl of styleStr.split(';')) {
    const idx = decl.indexOf(':');
    if (idx <= 0) continue;
    const key = decl.slice(0, idx).trim().toLowerCase();
    const val = decl.slice(idx + 1).trim();
    if (key && val) map.set(key, val);
  }
  return map;
}

function extractAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = attrs.match(re);
  if (m) return m[1] ?? m[2] ?? '';
  const style = extractRawStyleAttr(attrs);
  if (style) {
    const map = parseStyleMap(style);
    if (map.has(name.toLowerCase())) return map.get(name.toLowerCase()) ?? null;
  }
  return null;
}

function extractRawStyleAttr(attrs: string): string | null {
  const m = attrs.match(/(?:^|\s)style\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  return m ? (m[1] ?? m[2] ?? '') : null;
}

function toHexByte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
}

function normalizeColorBase(colorAttr: string | null): { hex6: string; inlineAlpha?: number } {
  const raw = (colorAttr || '#0F172A').trim();
  const lower = raw.toLowerCase();
  if (CSS_NAMED_COLORS[lower]) {
    return { hex6: CSS_NAMED_COLORS[lower] };
  }
  if (/^#[0-9a-fA-F]{3}$/.test(raw)) {
    const r = raw[1];
    const g = raw[2];
    const b = raw[3];
    return { hex6: `#${r}${r}${g}${g}${b}${b}`.toUpperCase() };
  }
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) {
    return { hex6: raw.toUpperCase() };
  }
  if (/^#[0-9a-fA-F]{8}$/.test(raw)) {
    const a = parseInt(raw.slice(7, 9), 16);
    return {
      hex6: raw.slice(0, 7).toUpperCase(),
      inlineAlpha: Number.isFinite(a) ? a / 255 : 1,
    };
  }
  const rgbMatch = raw.match(
    /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i
  );
  if (rgbMatch) {
    const hex6 = `#${toHexByte(Number(rgbMatch[1]))}${toHexByte(Number(rgbMatch[2]))}${toHexByte(Number(rgbMatch[3]))}`;
    let inlineAlpha: number | undefined;
    if (rgbMatch[4] !== undefined) {
      inlineAlpha = rgbMatch[4].endsWith('%')
        ? parseFloat(rgbMatch[4]) / 100
        : Number(rgbMatch[4]);
    }
    return { hex6, inlineAlpha };
  }
  return { hex6: '#0F172A' };
}

function buildHexRgba(
  colorAttr: string | null,
  opacityAttr: string | null,
  groupOpacity = 1
): string {
  const { hex6, inlineAlpha } = normalizeColorBase(colorAttr);
  const opVal = opacityAttr !== null ? Number(opacityAttr) : 1;
  const alphaFloat =
    (Number.isFinite(opVal) ? opVal : 1) *
    (inlineAlpha !== undefined && Number.isFinite(inlineAlpha) ? inlineAlpha : 1) *
    (Number.isFinite(groupOpacity) ? groupOpacity : 1);
  return `${hex6}${toHexByte(alphaFloat * 255)}`;
}

/**
 * Parses an SVG path `d` attribute into one or more closed CurveSegment subpaths.
 */
export function parseSvgPathToLoops(d: string): CurveSegment[][] {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g);
  if (!tokens) return [];

  const loops: CurveSegment[][] = [];
  let current: CurveSegment[] = [];
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let lastCubicCp2: Point2D | null = null;
  let lastQuadCp: Point2D | null = null;
  let cmd = '';
  let i = 0;

  const nextNum = (): number => {
    const val = Number(tokens[i++]);
    return Number.isFinite(val) ? val : 0;
  };

  const isNum = (idx: number): boolean =>
    idx < tokens.length && !/^[a-zA-Z]$/.test(tokens[idx]);

  const closeCurrent = () => {
    if (current.length > 0) {
      if (Math.hypot(cx - startX, cy - startY) > 1e-3) {
        current.push({
          type: 'line',
          p0: { x: cx, y: cy },
          p1: { x: startX, y: startY },
        });
      }
      loops.push(current);
      current = [];
    }
    cx = startX;
    cy = startY;
    lastCubicCp2 = null;
    lastQuadCp = null;
  };

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
      if (cmd === 'Z' || cmd === 'z') {
        closeCurrent();
        continue;
      }
    }

    if (!cmd) break;

    if (cmd === 'M' || cmd === 'm') {
      const rel = cmd === 'm';
      if (current.length > 0) closeCurrent();
      const nx = (rel ? cx : 0) + nextNum();
      const ny = (rel ? cy : 0) + nextNum();
      cx = nx;
      cy = ny;
      startX = nx;
      startY = ny;
      lastCubicCp2 = null;
      lastQuadCp = null;
      cmd = rel ? 'l' : 'L';
      continue;
    }

    if (cmd === 'L' || cmd === 'l') {
      const rel = cmd === 'l';
      while (isNum(i)) {
        const nx = (rel ? cx : 0) + nextNum();
        const ny = (rel ? cy : 0) + nextNum();
        current.push({
          type: 'line',
          p0: { x: cx, y: cy },
          p1: { x: nx, y: ny },
        });
        cx = nx;
        cy = ny;
      }
      lastCubicCp2 = null;
      lastQuadCp = null;
      continue;
    }

    if (cmd === 'H' || cmd === 'h') {
      const rel = cmd === 'h';
      while (isNum(i)) {
        const nx = (rel ? cx : 0) + nextNum();
        current.push({
          type: 'line',
          p0: { x: cx, y: cy },
          p1: { x: nx, y: cy },
        });
        cx = nx;
      }
      lastCubicCp2 = null;
      lastQuadCp = null;
      continue;
    }

    if (cmd === 'V' || cmd === 'v') {
      const rel = cmd === 'v';
      while (isNum(i)) {
        const ny = (rel ? cy : 0) + nextNum();
        current.push({
          type: 'line',
          p0: { x: cx, y: cy },
          p1: { x: cx, y: ny },
        });
        cy = ny;
      }
      lastCubicCp2 = null;
      lastQuadCp = null;
      continue;
    }

    if (cmd === 'Q' || cmd === 'q') {
      const rel = cmd === 'q';
      while (isNum(i)) {
        const x1 = (rel ? cx : 0) + nextNum();
        const y1 = (rel ? cy : 0) + nextNum();
        const x2 = (rel ? cx : 0) + nextNum();
        const y2 = (rel ? cy : 0) + nextNum();
        current.push({
          type: 'quadratic',
          p0: { x: cx, y: cy },
          p1: { x: x1, y: y1 },
          p2: { x: x2, y: y2 },
        });
        lastQuadCp = { x: x1, y: y1 };
        lastCubicCp2 = null;
        cx = x2;
        cy = y2;
      }
      continue;
    }

    if (cmd === 'T' || cmd === 't') {
      const rel = cmd === 't';
      while (isNum(i)) {
        const x1 = lastQuadCp ? 2 * cx - lastQuadCp.x : cx;
        const y1 = lastQuadCp ? 2 * cy - lastQuadCp.y : cy;
        const x2 = (rel ? cx : 0) + nextNum();
        const y2 = (rel ? cy : 0) + nextNum();
        current.push({
          type: 'quadratic',
          p0: { x: cx, y: cy },
          p1: { x: x1, y: y1 },
          p2: { x: x2, y: y2 },
        });
        lastQuadCp = { x: x1, y: y1 };
        lastCubicCp2 = null;
        cx = x2;
        cy = y2;
      }
      continue;
    }

    if (cmd === 'C' || cmd === 'c') {
      const rel = cmd === 'c';
      while (isNum(i)) {
        const x1 = (rel ? cx : 0) + nextNum();
        const y1 = (rel ? cy : 0) + nextNum();
        const x2 = (rel ? cx : 0) + nextNum();
        const y2 = (rel ? cy : 0) + nextNum();
        const x3 = (rel ? cx : 0) + nextNum();
        const y3 = (rel ? cy : 0) + nextNum();
        current.push({
          type: 'cubic',
          p0: { x: cx, y: cy },
          p1: { x: x1, y: y1 },
          p2: { x: x2, y: y2 },
          p3: { x: x3, y: y3 },
        });
        lastCubicCp2 = { x: x2, y: y2 };
        lastQuadCp = null;
        cx = x3;
        cy = y3;
      }
      continue;
    }

    if (cmd === 'S' || cmd === 's') {
      const rel = cmd === 's';
      while (isNum(i)) {
        const x1 = lastCubicCp2 ? 2 * cx - lastCubicCp2.x : cx;
        const y1 = lastCubicCp2 ? 2 * cy - lastCubicCp2.y : cy;
        const x2 = (rel ? cx : 0) + nextNum();
        const y2 = (rel ? cy : 0) + nextNum();
        const x3 = (rel ? cx : 0) + nextNum();
        const y3 = (rel ? cy : 0) + nextNum();
        current.push({
          type: 'cubic',
          p0: { x: cx, y: cy },
          p1: { x: x1, y: y1 },
          p2: { x: x2, y: y2 },
          p3: { x: x3, y: y3 },
        });
        lastCubicCp2 = { x: x2, y: y2 };
        lastQuadCp = null;
        cx = x3;
        cy = y3;
      }
      continue;
    }

    if (cmd === 'A' || cmd === 'a') {
      const rel = cmd === 'a';
      while (isNum(i)) {
        const rx = Math.abs(nextNum());
        const ry = Math.abs(nextNum());
        const xAxisRotation = nextNum();
        const largeArc = nextNum() ? 1 : 0;
        const sweep = nextNum() ? 1 : 0;
        const nx = (rel ? cx : 0) + nextNum();
        const ny = (rel ? cy : 0) + nextNum();
        if (Math.abs(rx - ry) < 0.05 && Math.abs(xAxisRotation) < 0.1) {
          current.push({
            type: 'circular_arc',
            p0: { x: cx, y: cy },
            p1: { x: nx, y: ny },
            r: Math.max(0.1, rx),
            largeArc: largeArc as 0 | 1,
            sweep: sweep as 0 | 1,
            cx: (cx + nx) * 0.5,
            cy: (cy + ny) * 0.5,
          });
        } else {
          current.push({
            type: 'elliptical_arc',
            p0: { x: cx, y: cy },
            p1: { x: nx, y: ny },
            rx: Math.max(0.1, rx),
            ry: Math.max(0.1, ry),
            xAxisRotation,
            largeArc: largeArc as 0 | 1,
            sweep: sweep as 0 | 1,
          });
        }
        cx = nx;
        cy = ny;
        lastCubicCp2 = null;
        lastQuadCp = null;
      }
      continue;
    }

    // Skip unknown token to avoid infinite loop
    i++;
  }

  if (current.length > 0) {
    closeCurrent();
  }
  return loops;
}

function makeEllipseSegs(cx: number, cy: number, rx: number, ry: number): CurveSegment[] {
  const pts: Point2D[] = [
    { x: cx + rx, y: cy },
    { x: cx, y: cy + ry },
    { x: cx - rx, y: cy },
    { x: cx, y: cy - ry },
  ];
  return [0, 1, 2, 3].map((idx) => {
    const p0 = pts[idx];
    const p1 = pts[(idx + 1) % 4];
    if (Math.abs(rx - ry) < 0.05) {
      return {
        type: 'circular_arc',
        p0,
        p1,
        r: rx,
        largeArc: 0,
        sweep: 1,
        cx,
        cy,
      };
    }
    return {
      type: 'elliptical_arc',
      p0,
      p1,
      rx,
      ry,
      xAxisRotation: 0,
      largeArc: 0,
      sweep: 1,
    };
  });
}

function makeRectSegs(x: number, y: number, w: number, h: number): CurveSegment[] {
  const tl = { x, y, isCorner: true };
  const tr = { x: x + w, y, isCorner: true };
  const br = { x: x + w, y: y + h, isCorner: true };
  const bl = { x, y: y + h, isCorner: true };
  return [
    { type: 'line', p0: tl, p1: tr },
    { type: 'line', p0: tr, p1: br },
    { type: 'line', p0: br, p1: bl },
    { type: 'line', p0: bl, p1: tl },
  ];
}

function parsePointsToSegs(pointsStr: string, closed: boolean): CurveSegment[] {
  const nums = (pointsStr.match(/[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g) ?? []).map(Number);
  const pts: Point2D[] = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    if (Number.isFinite(nums[i]) && Number.isFinite(nums[i + 1])) {
      pts.push({ x: nums[i], y: nums[i + 1], isCorner: true });
    }
  }
  if (pts.length < 2) return [];
  const segs: CurveSegment[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    segs.push({ type: 'line', p0: pts[i], p1: pts[i + 1] });
  }
  if (closed && pts.length >= 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) > 1e-3) {
      segs.push({ type: 'line', p0: last, p1: first });
    }
  }
  return segs;
}

function estimatePolygonArea(segs: CurveSegment[]): number {
  let sum = 0;
  for (const s of segs) {
    const end = s.type === 'cubic' ? s.p3 : s.type === 'quadratic' ? s.p2 : s.p1;
    sum += s.p0.x * end.y - end.x * s.p0.y;
  }
  return Math.max(1, Math.abs(sum) * 0.5);
}

interface InheritedGroupContext {
  fill: string | null;
  stroke: string | null;
  fillOpacity: string | null;
  strokeOpacity: string | null;
  opacity: number;
  strokeWidth: number | null;
  matrix: Matrix2D;
}

/**
 * Rehydrates an editable VectorDocument + VectorizeResult from SVG markup (saved history or AI Vectorizer output),
 * supporting <path>, <circle>, <ellipse>, <rect>, <polygon>, <polyline>, <line>, <g> paint/transform inheritance.
 */
export function hydrateVectorDocumentFromSvg(
  svgText: string,
  config: VectorizerConfig = DEFAULT_CONFIG,
  canvasBackground: string | null = null,
  fallbackDims: { width: number; height: number } = { width: 320, height: 240 }
): { doc: VectorDocument; result: VectorizeResult } {
  const vbMatch = svgText.match(
    /viewBox\s*=\s*["']\s*[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i
  );
  const wAttr = svgText.match(/<svg[^>]*\bwidth\s*=\s*["']([\d.]+)["']/i);
  const hAttr = svgText.match(/<svg[^>]*\bheight\s*=\s*["']([\d.]+)["']/i);

  const width = Math.max(
    1,
    Math.round(Number(vbMatch?.[1] ?? wAttr?.[1] ?? fallbackDims.width) || fallbackDims.width)
  );
  const height = Math.max(
    1,
    Math.round(Number(vbMatch?.[2] ?? hAttr?.[1] ?? fallbackDims.height) || fallbackDims.height)
  );

  const isPureOutline = config.processing.color_mode === 'pure_outline';
  const outlineStrokeWidth = Math.max(0.5, config.output.outline_stroke_width ?? 1.5);
  const layers: VectorLayer[] = [];

  const groupStack: InheritedGroupContext[] = [
    {
      fill: null,
      stroke: null,
      fillOpacity: null,
      strokeOpacity: null,
      opacity: 1,
      strokeWidth: null,
      matrix: IDENTITY_MATRIX,
    },
  ];
  let defsDepth = 0;
  let idx = 0;

  const cleaned = svgText
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '');
  const tagRe = /<\/?([a-zA-Z_][\w:.-]*)([^>]*)>/g;
  let m: RegExpExecArray | null;

  while ((m = tagRe.exec(cleaned)) !== null) {
    const full = m[0];
    const rawTag = m[1];
    const rawAttrAndClose = m[2] ?? '';
    const isClosing = full.startsWith('</');
    const localTag = rawTag.includes(':')
      ? rawTag.split(':').slice(1).join(':').toLowerCase()
      : rawTag.toLowerCase();

    if (isClosing) {
      if (localTag === 'defs' || localTag === 'clippath' || localTag === 'mask' || localTag === 'pattern') {
        defsDepth = Math.max(0, defsDepth - 1);
      } else if ((localTag === 'g' || localTag === 'svg') && groupStack.length > 1) {
        groupStack.pop();
      }
      continue;
    }

    const selfClosing = rawAttrAndClose.trimEnd().endsWith('/');
    const attrs = selfClosing ? rawAttrAndClose.replace(/\/\s*$/, '') : rawAttrAndClose;

    if (localTag === 'defs' || localTag === 'clippath' || localTag === 'mask' || localTag === 'pattern') {
      if (!selfClosing) defsDepth++;
      continue;
    }
    if (defsDepth > 0) continue;

    const top = groupStack[groupStack.length - 1];
    const ownFill = extractAttr(attrs, 'fill');
    const ownStroke = extractAttr(attrs, 'stroke');
    const ownFillOp = extractAttr(attrs, 'fill-opacity');
    const ownStrokeOp = extractAttr(attrs, 'stroke-opacity');
    const ownOpacity = extractAttr(attrs, 'opacity');
    const ownStrokeWidth = extractAttr(attrs, 'stroke-width');
    const ownTransform = extractAttr(attrs, 'transform');

    const combinedOp =
      top.opacity * (ownOpacity !== null && Number.isFinite(Number(ownOpacity)) ? Number(ownOpacity) : 1);
    const combinedMatrix = ownTransform
      ? mulMatrix(top.matrix, parseTransformAttr(ownTransform))
      : top.matrix;

    if (localTag === 'g' || localTag === 'svg') {
      if (!selfClosing) {
        groupStack.push({
          fill: ownFill ?? top.fill,
          stroke: ownStroke ?? top.stroke,
          fillOpacity: ownFillOp ?? top.fillOpacity,
          strokeOpacity: ownStrokeOp ?? top.strokeOpacity,
          opacity: combinedOp,
          strokeWidth: ownStrokeWidth !== null && Number.isFinite(Number(ownStrokeWidth))
            ? Number(ownStrokeWidth)
            : top.strokeWidth,
          matrix: combinedMatrix,
        });
      }
      continue;
    }

    if (
      localTag !== 'circle' &&
      localTag !== 'ellipse' &&
      localTag !== 'rect' &&
      localTag !== 'path' &&
      localTag !== 'polygon' &&
      localTag !== 'polyline' &&
      localTag !== 'line'
    ) {
      continue;
    }

    // Skip explicit full-canvas background rect
    if (
      localTag === 'rect' &&
      extractAttr(attrs, 'width') === '100%' &&
      extractAttr(attrs, 'height') === '100%'
    ) {
      continue;
    }

    const fillAttr = ownFill ?? top.fill;
    const strokeAttr = ownStroke ?? top.stroke;
    const fillOpacity = ownFillOp ?? top.fillOpacity;
    const strokeOpacity = ownStrokeOp ?? top.strokeOpacity;
    const resolvedStrokeWidth =
      Number(ownStrokeWidth) || top.strokeWidth || outlineStrokeWidth;

    // Skip elements explicitly invisible (both fill=none and no stroke)
    if (fillAttr === 'none' && (!strokeAttr || strokeAttr === 'none')) {
      continue;
    }

    const elemOutline =
      isPureOutline ||
      localTag === 'line' ||
      localTag === 'polyline' ||
      (fillAttr === 'none' && Boolean(strokeAttr && strokeAttr !== 'none'));
    const colorHex = elemOutline
      ? buildHexRgba(strokeAttr, strokeOpacity, combinedOp)
      : buildHexRgba(fillAttr, fillOpacity, combinedOp);

    let outerSegs: CurveSegment[] = [];
    let holeSegs: CurveSegment[][] = [];
    let parameterized: ParameterizedShapeMeta | null = null;
    let areaPx = 100;
    let namePrefix = 'Bentuk Kurva';

    const identity = isIdentityMatrix(combinedMatrix);

    if (localTag === 'circle') {
      const cx = Number(extractAttr(attrs, 'cx') ?? 0);
      const cy = Number(extractAttr(attrs, 'cy') ?? 0);
      const r = Math.max(0.5, Number(extractAttr(attrs, 'r') ?? 1));
      outerSegs = transformSegments(makeEllipseSegs(cx, cy, r, r), combinedMatrix);
      areaPx = Math.PI * r * r;
      if (identity) {
        parameterized = {
          kind: 'circle',
          cx,
          cy,
          rx: r,
          ry: r,
          rotationDeg: 0,
          confidence: 1,
        };
      }
      namePrefix = 'Lingkaran';
    } else if (localTag === 'ellipse') {
      const cx = Number(extractAttr(attrs, 'cx') ?? 0);
      const cy = Number(extractAttr(attrs, 'cy') ?? 0);
      const rx = Math.max(0.5, Number(extractAttr(attrs, 'rx') ?? 1));
      const ry = Math.max(0.5, Number(extractAttr(attrs, 'ry') ?? 1));
      outerSegs = transformSegments(makeEllipseSegs(cx, cy, rx, ry), combinedMatrix);
      areaPx = Math.PI * rx * ry;
      if (identity) {
        parameterized = {
          kind: 'ellipse',
          cx,
          cy,
          rx,
          ry,
          rotationDeg: 0,
          confidence: 1,
        };
      }
      namePrefix = 'Elips';
    } else if (localTag === 'rect') {
      const x = Number(extractAttr(attrs, 'x') ?? 0);
      const y = Number(extractAttr(attrs, 'y') ?? 0);
      const rw = Math.max(0.5, Number(extractAttr(attrs, 'width') ?? 1));
      const rh = Math.max(0.5, Number(extractAttr(attrs, 'height') ?? 1));
      const rx = Number(extractAttr(attrs, 'rx') ?? 0);
      outerSegs = transformSegments(makeRectSegs(x, y, rw, rh), combinedMatrix);
      areaPx = rw * rh;
      if (identity) {
        parameterized = {
          kind: 'rounded_rect',
          cx: x + rw * 0.5,
          cy: y + rh * 0.5,
          rx: rw * 0.5,
          ry: rh * 0.5,
          width: rw,
          height: rh,
          cornerRadius: rx,
          rotationDeg: 0,
          confidence: 1,
        };
      }
      namePrefix = 'Persegi Tumpul';
    } else if (localTag === 'polygon') {
      const pts = extractAttr(attrs, 'points') ?? '';
      outerSegs = transformSegments(parsePointsToSegs(pts, true), combinedMatrix);
      areaPx = estimatePolygonArea(outerSegs);
      namePrefix = 'Poligon';
    } else if (localTag === 'polyline') {
      const pts = extractAttr(attrs, 'points') ?? '';
      outerSegs = transformSegments(parsePointsToSegs(pts, false), combinedMatrix);
      areaPx = estimatePolygonArea(outerSegs);
      namePrefix = 'Garis Poligon';
    } else if (localTag === 'line') {
      const x1 = Number(extractAttr(attrs, 'x1') ?? 0);
      const y1 = Number(extractAttr(attrs, 'y1') ?? 0);
      const x2 = Number(extractAttr(attrs, 'x2') ?? 0);
      const y2 = Number(extractAttr(attrs, 'y2') ?? 0);
      outerSegs = transformSegments(
        [{ type: 'line', p0: { x: x1, y: y1, isCorner: true }, p1: { x: x2, y: y2, isCorner: true } }],
        combinedMatrix
      );
      areaPx = Math.max(1, Math.hypot(x2 - x1, y2 - y1));
      namePrefix = 'Garis';
    } else if (localTag === 'path') {
      const d = extractAttr(attrs, 'd') ?? '';
      const loops = parseSvgPathToLoops(d).map((lp) => transformSegments(lp, combinedMatrix));
      if (loops.length === 0) continue;
      outerSegs = loops[0];
      holeSegs = loops.slice(1);
      areaPx = estimatePolygonArea(outerSegs);
      namePrefix = holeSegs.length > 0 ? 'Kontur Berlubang' : 'Bentuk Kurva';
    }

    if (outerSegs.length === 0) continue;
    const shapeId = ++idx;
    layers.push({
      id: `layer-${shapeId}`,
      shapeId,
      name: `${namePrefix} #${colorHex.slice(1, 7)}`,
      visible: true,
      locked: false,
      colorHex,
      areaPx,
      parameterized,
      flattenParameterized: config.output.parameterized_shapes.flatten || !identity,
      outerSegs,
      holeSegs,
      useCutouts: holeSegs.length > 0,
      isPureOutline: elemOutline,
      outlineStrokeWidth: Math.max(0.5, resolvedStrokeWidth),
    });
  }

  const doc: VectorDocument = {
    width,
    height,
    canvasBackground,
    drawStyle: config.output.draw_style,
    layers,
    gapFillers: [],
    strokeEdges: [],
    decimals:
      config.output.path_optimization === 'minimal'
        ? 3
        : config.output.path_optimization === 'aggressive'
          ? 1
          : 2,
  };

  const paletteColors = new Map<string, number>();
  for (const l of layers) {
    paletteColors.set(l.colorHex, (paletteColors.get(l.colorHex) ?? 0) + l.areaPx);
  }
  const totalArea = Math.max(
    1,
    Array.from(paletteColors.values()).reduce((a, b) => a + b, 0)
  );

  const baseResult: VectorizeResult = {
    svg: svgText,
    dxf: '',
    palette: Array.from(paletteColors.entries()).map(([hex, area]) => {
      const parsedAlpha = parseInt(hex.slice(7, 9), 16);
      const alpha = Number.isNaN(parsedAlpha) ? 255 : parsedAlpha;
      return {
        hex,
        displayHex: hex.slice(0, 7),
        alpha,
        pixelCount: Math.round(area),
        percentage: Math.round((area / totalArea) * 1000) / 10,
        locked: false,
        isTransparent: alpha === 0,
      };
    }),
    gapFillerColors: [],
    edges: [],
    shapes: [],
    stats: {
      width,
      height,
      detectedColors: paletteColors.size,
      planarEdges: layers.length,
      vertices: layers.length,
      sharpCorners: 0,
      smoothNodes: 0,
      removedNoiseShapes: 0,
      outputShapes: layers.length,
      holeLoops: layers.reduce((acc, l) => acc + l.holeSegs.length, 0),
      parameterizedCount: layers.filter((l) => l.parameterized !== null).length,
      parameterizedBreakdown: {},
      curveCounts: {
        line: 0,
        cubic: 0,
        quadratic: 0,
        circular_arc: 0,
        elliptical_arc: 0,
      },
      symmetrySummary: 'Dimuat ke Editor Vektor',
      svgByteSize: svgText.length,
      processingTimeMs: 0,
    },
  };

  const rebuilt = buildVectorResultFromDocument(doc, baseResult, config);
  return { doc, result: rebuilt };
}

export interface HydrateAiSvgOutcome {
  valid: boolean;
  error?: string;
  doc: VectorDocument | null;
  result: VectorizeResult | null;
  unsupportedElements: string[];
  warnings: string[];
}

/**
 * Validates StarVector / AI-generated SVG via SVG security checks and hydrates
 * an editable VectorDocument + VectorizeResult with explicit warnings for unsupported tags.
 */
export function hydrateAiSvgToDocument(
  rawSvg: string,
  config: VectorizerConfig = DEFAULT_CONFIG,
  options: {
    pureVector?: boolean;
    canvasBackground?: string | null;
    fallbackDims?: { width: number; height: number };
  } = {}
): HydrateAiSvgOutcome {
  const security = validateAndSanitizeSvg(rawSvg, {
    pureVector: options.pureVector ?? true,
  });

  if (!security.valid) {
    return {
      valid: false,
      error: security.error ?? 'SVG gagal validasi keamanan.',
      doc: null,
      result: null,
      unsupportedElements: [],
      warnings: [],
    };
  }

  const { doc, result } = hydrateVectorDocumentFromSvg(
    security.svg,
    config,
    options.canvasBackground ?? null,
    options.fallbackDims ?? { width: security.width, height: security.height }
  );

  const warnings = [...security.warnings];
  if (doc.layers.length === 0) {
    warnings.push(
      'Tidak ada objek kurva/bentuk yang dapat diekstrak ke layer editor.'
    );
  }

  return {
    valid: true,
    doc,
    result,
    unsupportedElements: security.unsupportedElements,
    warnings,
  };
}
