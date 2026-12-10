import { buildVectorResultFromDocument, VectorDocument, VectorLayer } from './VectorDocument';
import {
  CurveSegment,
  DEFAULT_CONFIG,
  ParameterizedShapeMeta,
  Point2D,
  VectorizerConfig,
  VectorizeResult,
} from '../engine/types';

function extractAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = attrs.match(re);
  return m ? (m[1] ?? m[2] ?? '') : null;
}

function toHexByte(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n)))
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
}

function buildHexRgba(colorAttr: string | null, opacityAttr: string | null): string {
  const raw = (colorAttr || '#0F172A').trim();
  const base = /^#[0-9a-fA-F]{6}$/.test(raw) ? raw.toUpperCase() : '#0F172A';
  const alphaFloat = opacityAttr !== null ? Number(opacityAttr) : 1;
  const alphaByte = Number.isFinite(alphaFloat)
    ? toHexByte(alphaFloat * 255)
    : 'FF';
  return `${base}${alphaByte}`;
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

/**
 * Rehydrates an editable VectorDocument + VectorizeResult from saved SVG markup,
 * allowing saved upload conversions to be inspected, edited, and exported in all formats.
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

  const elemRegex = /<(circle|ellipse|rect|path)\b([^>]*?)\/?>/gi;
  let m: RegExpExecArray | null;
  let idx = 0;

  while ((m = elemRegex.exec(svgText)) !== null) {
    const tag = m[1].toLowerCase();
    const attrs = m[2];
    const fillAttr = extractAttr(attrs, 'fill');
    const strokeAttr = extractAttr(attrs, 'stroke');
    const fillOpacity = extractAttr(attrs, 'fill-opacity');
    const strokeOpacity = extractAttr(attrs, 'stroke-opacity');

    // Skip explicit full-canvas background rect
    if (
      tag === 'rect' &&
      extractAttr(attrs, 'width') === '100%' &&
      extractAttr(attrs, 'height') === '100%'
    ) {
      continue;
    }

    const elemOutline =
      isPureOutline || (fillAttr === 'none' && Boolean(strokeAttr && strokeAttr !== 'none'));
    const colorHex = elemOutline
      ? buildHexRgba(strokeAttr, strokeOpacity)
      : buildHexRgba(fillAttr, fillOpacity);

    let outerSegs: CurveSegment[] = [];
    let holeSegs: CurveSegment[][] = [];
    let parameterized: ParameterizedShapeMeta | null = null;
    let areaPx = 100;
    let namePrefix = 'Bentuk Kurva';

    if (tag === 'circle') {
      const cx = Number(extractAttr(attrs, 'cx') ?? 0);
      const cy = Number(extractAttr(attrs, 'cy') ?? 0);
      const r = Math.max(0.5, Number(extractAttr(attrs, 'r') ?? 1));
      outerSegs = makeEllipseSegs(cx, cy, r, r);
      areaPx = Math.PI * r * r;
      parameterized = {
        kind: 'circle',
        cx,
        cy,
        rx: r,
        ry: r,
        rotationDeg: 0,
        confidence: 1,
      };
      namePrefix = 'Lingkaran';
    } else if (tag === 'ellipse') {
      const cx = Number(extractAttr(attrs, 'cx') ?? 0);
      const cy = Number(extractAttr(attrs, 'cy') ?? 0);
      const rx = Math.max(0.5, Number(extractAttr(attrs, 'rx') ?? 1));
      const ry = Math.max(0.5, Number(extractAttr(attrs, 'ry') ?? 1));
      outerSegs = makeEllipseSegs(cx, cy, rx, ry);
      areaPx = Math.PI * rx * ry;
      parameterized = {
        kind: 'ellipse',
        cx,
        cy,
        rx,
        ry,
        rotationDeg: 0,
        confidence: 1,
      };
      namePrefix = 'Elips';
    } else if (tag === 'rect') {
      const x = Number(extractAttr(attrs, 'x') ?? 0);
      const y = Number(extractAttr(attrs, 'y') ?? 0);
      const rw = Math.max(0.5, Number(extractAttr(attrs, 'width') ?? 1));
      const rh = Math.max(0.5, Number(extractAttr(attrs, 'height') ?? 1));
      const rx = Number(extractAttr(attrs, 'rx') ?? 0);
      outerSegs = makeRectSegs(x, y, rw, rh);
      areaPx = rw * rh;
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
      namePrefix = 'Persegi Tumpul';
    } else if (tag === 'path') {
      const d = extractAttr(attrs, 'd') ?? '';
      const loops = parseSvgPathToLoops(d);
      if (loops.length === 0) continue;
      outerSegs = loops[0];
      holeSegs = loops.slice(1);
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
      flattenParameterized: config.output.parameterized_shapes.flatten,
      outerSegs,
      holeSegs,
      useCutouts: holeSegs.length > 0,
      isPureOutline: elemOutline,
      outlineStrokeWidth: Number(extractAttr(attrs, 'stroke-width')) || outlineStrokeWidth,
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
      symmetrySummary: 'Dimuat dari Riwayat Tersimpan',
      svgByteSize: svgText.length,
      processingTimeMs: 0,
    },
  };

  const rebuilt = buildVectorResultFromDocument(doc, baseResult, config);
  return { doc, result: rebuilt };
}
