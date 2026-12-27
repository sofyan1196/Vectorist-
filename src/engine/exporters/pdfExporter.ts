import {
  CurveSegment,
  PlanarEdge,
  PlanarLoop,
  Point2D,
  VectorizerConfig,
  VectorizeResult,
} from '../types';
import {
  buildEllipseCubics,
  buildRoundedRectSegments,
  formatCoord,
  getLoopCurveSegments,
  LineOrCubicSegment,
  parseHexRgba,
  rotateLineOrCubicSegments,
  segmentToLinesAndCubics,
} from './geometryMath';

export interface PdfExportOptions {
  backgroundColor?: string | null;
}

function emitLineOrCubicOps(
  cmds: string[],
  segs: LineOrCubicSegment[],
  canvasHeight: number,
  closePath: boolean
): void {
  if (segs.length === 0) return;
  const fy = (y: number) => formatCoord(canvasHeight - y, 3);
  const fx = (x: number) => formatCoord(x, 3);

  let currentEnd: Point2D | null = null;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (
      !currentEnd ||
      Math.hypot(s.p0.x - currentEnd.x, s.p0.y - currentEnd.y) > 1e-3
    ) {
      cmds.push(`${fx(s.p0.x)} ${fy(s.p0.y)} m`);
    }
    if (s.type === 'line') {
      cmds.push(`${fx(s.p1.x)} ${fy(s.p1.y)} l`);
      currentEnd = s.p1;
    } else if (s.p2 && s.p3) {
      cmds.push(
        `${fx(s.p1.x)} ${fy(s.p1.y)} ${fx(s.p2.x)} ${fy(s.p2.y)} ${fx(s.p3.x)} ${fy(s.p3.y)} c`
      );
      currentEnd = s.p3;
    }
  }
  if (closePath) {
    cmds.push('h');
  }
}

function curveSegmentsToLinesAndCubics(
  segs: CurveSegment[]
): LineOrCubicSegment[] {
  const out: LineOrCubicSegment[] = [];
  for (const s of segs) {
    out.push(...segmentToLinesAndCubics(s));
  }
  return out;
}

function loopToLinesAndCubics(
  loop: PlanarLoop,
  edges: PlanarEdge[]
): LineOrCubicSegment[] {
  return curveSegmentsToLinesAndCubics(getLoopCurveSegments(loop, edges));
}

function encodeAscii(str: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str);
  }
  return new Uint8Array(Buffer.from(str, 'utf8'));
}

/**
 * Generates a pure vector PDF 1.4 document with move (m), line (l), cubic Bezier (c),
 * and fill/even-odd fill/stroke (f, f*, S) operators without raster embedding.
 */
export function generatePdfVectorString(
  result: VectorizeResult,
  config: VectorizerConfig,
  options: PdfExportOptions = {}
): string {
  const width = Math.max(1, result.stats.width);
  const height = Math.max(1, result.stats.height);
  const isPureOutline = config.processing.color_mode === 'pure_outline';
  const outlineWidth = Math.max(0.5, config.output.outline_stroke_width ?? 1.5);

  const extGStates = new Map<string, string>();
  const ensureAlphaState = (alpha255: number): string | null => {
    if (alpha255 >= 255) return null;
    const key = `GS${alpha255}`;
    if (!extGStates.has(key)) {
      const a = formatCoord(Math.max(0, Math.min(1, alpha255 / 255)), 3);
      extGStates.set(key, `<< /Type /ExtGState /ca ${a} /CA ${a} >>`);
    }
    return key;
  };

  const streamCmds: string[] = [];

  // Optional background rectangle
  if (options.backgroundColor) {
    const bg = parseHexRgba(options.backgroundColor);
    if (bg.a > 0) {
      streamCmds.push('q');
      const gs = ensureAlphaState(bg.a);
      if (gs) streamCmds.push(`/${gs} gs`);
      streamCmds.push(
        `${formatCoord(bg.r / 255, 4)} ${formatCoord(bg.g / 255, 4)} ${formatCoord(bg.b / 255, 4)} rg`
      );
      streamCmds.push(
        `0 0 ${formatCoord(width, 3)} ${formatCoord(height, 3)} re f`
      );
      streamCmds.push('Q');
    }
  }

  if (config.output.draw_style === 'centerline' && result.centerlineStrokes?.length) {
    for (const stroke of result.centerlineStrokes) {
      if (stroke.points.length < 2) continue;
      const rgba = parseHexRgba(stroke.colorHex);
      streamCmds.push('q');
      streamCmds.push(
        `${formatCoord(rgba.r / 255, 4)} ${formatCoord(rgba.g / 255, 4)} ${formatCoord(rgba.b / 255, 4)} RG ${formatCoord(stroke.strokeWidth, 2)} w 1 J 1 j`
      );
      streamCmds.push(
        `${formatCoord(stroke.points[0].x, 2)} ${formatCoord(height - stroke.points[0].y, 2)} m`
      );
      for (let i = 1; i < stroke.points.length; i++) {
        streamCmds.push(
          `${formatCoord(stroke.points[i].x, 2)} ${formatCoord(height - stroke.points[i].y, 2)} l`
        );
      }
      if (stroke.isClosed) streamCmds.push('h');
      streamCmds.push('S');
      streamCmds.push('Q');
    }
  } else if (config.output.draw_style === 'stroke_edges') {
    streamCmds.push('q');
    streamCmds.push('0.0588 0.0902 0.1647 RG 1.25 w 1 J 1 j');
    for (const edge of result.edges) {
      const segs = curveSegmentsToLinesAndCubics(edge.segments);
      if (segs.length === 0) continue;
      emitLineOrCubicOps(streamCmds, segs, height, edge.isClosedLoop);
      streamCmds.push('S');
    }
    streamCmds.push('Q');
  } else {
    // Gap fillers
    if (!isPureOutline && config.output.gap_filler.enabled) {
      for (const edge of result.edges) {
        if (
          edge.leftRegion >= 0 &&
          edge.rightRegion >= 0 &&
          edge.avgGapColorHex
        ) {
          const rgba = parseHexRgba(edge.avgGapColorHex);
          if (rgba.a === 0) continue;
          const segs = curveSegmentsToLinesAndCubics(edge.segments);
          if (segs.length === 0) continue;
          streamCmds.push('q');
          const gs = ensureAlphaState(rgba.a);
          if (gs) streamCmds.push(`/${gs} gs`);
          streamCmds.push(
            `${formatCoord(rgba.r / 255, 4)} ${formatCoord(rgba.g / 255, 4)} ${formatCoord(rgba.b / 255, 4)} RG`
          );
          streamCmds.push(
            `${formatCoord(config.output.gap_filler.stroke_width, 3)} w 1 J 1 j`
          );
          emitLineOrCubicOps(streamCmds, segs, height, edge.isClosedLoop);
          streamCmds.push('S');
          streamCmds.push('Q');
        }
      }
    }

    // Vector shapes
    for (const sh of result.shapes) {
      const rgba = parseHexRgba(sh.colorHex);
      if (rgba.a === 0) continue;
      const rStr = formatCoord(rgba.r / 255, 4);
      const gStr = formatCoord(rgba.g / 255, 4);
      const bStr = formatCoord(rgba.b / 255, 4);

      streamCmds.push('q');
      const gs = ensureAlphaState(rgba.a);
      if (gs) streamCmds.push(`/${gs} gs`);

      if (isPureOutline) {
        streamCmds.push(`${rStr} ${gStr} ${bStr} RG`);
        streamCmds.push(`${formatCoord(outlineWidth, 3)} w 1 J 1 j`);
      } else {
        streamCmds.push(`${rStr} ${gStr} ${bStr} rg`);
      }

      if (
        !config.output.parameterized_shapes.flatten &&
        sh.parameterized &&
        sh.holeLoops.length === 0
      ) {
        const p = sh.parameterized;
        if (p.kind === 'circle') {
          emitLineOrCubicOps(
            streamCmds,
            buildEllipseCubics(p.cx, p.cy, p.rx, p.rx),
            height,
            true
          );
          streamCmds.push(isPureOutline ? 'S' : 'f');
          streamCmds.push('Q');
          continue;
        }
        if (p.kind === 'ellipse') {
          emitLineOrCubicOps(
            streamCmds,
            rotateLineOrCubicSegments(
              buildEllipseCubics(p.cx, p.cy, p.rx, p.ry),
              p.cx,
              p.cy,
              p.rotationDeg
            ),
            height,
            true
          );
          streamCmds.push(isPureOutline ? 'S' : 'f');
          streamCmds.push('Q');
          continue;
        }
        if (p.kind === 'rounded_rect' && p.width && p.height) {
          const segs = rotateLineOrCubicSegments(
            buildRoundedRectSegments(
              p.cx - p.width * 0.5,
              p.cy - p.height * 0.5,
              p.width,
              p.height,
              p.cornerRadius ?? 0
            ),
            p.cx,
            p.cy,
            p.rotationDeg
          );
          emitLineOrCubicOps(streamCmds, segs, height, true);
          streamCmds.push(isPureOutline ? 'S' : 'f');
          streamCmds.push('Q');
          continue;
        }
      }

      const outerSegs = loopToLinesAndCubics(sh.outerLoop, result.edges);
      if (outerSegs.length === 0) {
        streamCmds.push('Q');
        continue;
      }
      emitLineOrCubicOps(streamCmds, outerSegs, height, true);

      const useHoles =
        (isPureOutline || config.output.shape_stacking === 'cutouts') &&
        sh.holeLoops.length > 0;
      if (useHoles) {
        for (const hole of sh.holeLoops) {
          const holeSegs = loopToLinesAndCubics(hole, result.edges);
          if (holeSegs.length > 0) {
            emitLineOrCubicOps(streamCmds, holeSegs, height, true);
          }
        }
      }

      streamCmds.push(isPureOutline ? 'S' : useHoles ? 'f*' : 'f');
      streamCmds.push('Q');
    }
  }

  const streamBody = streamCmds.join('\n') + '\n';
  const streamByteLen = encodeAscii(streamBody).length;

  const extDictEntries = Array.from(extGStates.entries())
    .map(([k, v]) => `/${k} ${v}`)
    .join(' ');
  const resourcesDict =
    extGStates.size > 0
      ? `<< /ProcSet [/PDF] /ExtGState << ${extDictEntries} >> >>`
      : `<< /ProcSet [/PDF] >>`;

  const objects: string[] = [
    `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`,
    `2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n`,
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${formatCoord(width, 3)} ${formatCoord(height, 3)}] /Resources ${resourcesDict} /Contents 4 0 R >>\nendobj\n`,
    `4 0 obj\n<< /Length ${streamByteLen} >>\nstream\n${streamBody}endstream\nendobj\n`,
  ];

  const header = '%PDF-1.4\n';
  let body = header;
  const offsets: number[] = [0];

  for (const obj of objects) {
    offsets.push(encodeAscii(body).length);
    body += obj;
  }

  const xrefOffset = encodeAscii(body).length;
  const xrefLines = [
    'xref',
    `0 ${objects.length + 1}`,
    '0000000000 65535 f ',
  ];
  for (let i = 1; i < offsets.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  }

  const trailer = [
    'trailer',
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    'startxref',
    String(xrefOffset),
    '%%EOF',
    '',
  ].join('\n');

  return body + xrefLines.join('\n') + '\n' + trailer;
}

export function generatePdfVector(
  result: VectorizeResult,
  config: VectorizerConfig,
  options: PdfExportOptions = {}
): Uint8Array {
  return encodeAscii(generatePdfVectorString(result, config, options));
}
