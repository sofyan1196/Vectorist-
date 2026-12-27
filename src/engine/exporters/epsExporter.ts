import {
  CurveSegment,
  PlanarEdge,
  PlanarLoop,
  Point2D,
  VectorizerConfig,
  VectorizeResult,
} from '../types';
import {
  blendRgbaOverHex,
  buildEllipseCubics,
  buildRoundedRectSegments,
  formatCoord,
  getLoopCurveSegments,
  LineOrCubicSegment,
  parseHexRgba,
  rotateLineOrCubicSegments,
  segmentToLinesAndCubics,
} from './geometryMath';

export interface EpsExportOptions {
  backgroundColor?: string | null;
}

function emitPostScriptPath(
  lines: string[],
  segs: LineOrCubicSegment[],
  canvasHeight: number,
  closePath: boolean
): void {
  if (segs.length === 0) return;
  const fx = (x: number) => formatCoord(x, 3);
  const fy = (y: number) => formatCoord(canvasHeight - y, 3);

  let currentEnd: Point2D | null = null;
  for (const s of segs) {
    if (
      !currentEnd ||
      Math.hypot(s.p0.x - currentEnd.x, s.p0.y - currentEnd.y) > 1e-3
    ) {
      lines.push(`${fx(s.p0.x)} ${fy(s.p0.y)} m`);
    }
    if (s.type === 'line') {
      lines.push(`${fx(s.p1.x)} ${fy(s.p1.y)} l`);
      currentEnd = s.p1;
    } else if (s.p2 && s.p3) {
      lines.push(
        `${fx(s.p1.x)} ${fy(s.p1.y)} ${fx(s.p2.x)} ${fy(s.p2.y)} ${fx(s.p3.x)} ${fy(s.p3.y)} c`
      );
      currentEnd = s.p3;
    }
  }
  if (closePath) {
    lines.push('cp');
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

/**
 * Generates an Adobe Illustrator / CorelDRAW compatible Encapsulated PostScript (EPSF-3.0)
 * vector document using moveto, lineto, curveto, and eofill/stroke operators.
 */
export function generateEpsVector(
  result: VectorizeResult,
  config: VectorizerConfig,
  options: EpsExportOptions = {}
): string {
  const width = Math.max(1, result.stats.width);
  const height = Math.max(1, result.stats.height);
  const isPureOutline = config.processing.color_mode === 'pure_outline';
  const outlineWidth = Math.max(0.5, config.output.outline_stroke_width ?? 1.5);
  const compositeBg = options.backgroundColor || '#FFFFFFFF';

  const lines: string[] = [
    '%!PS-Adobe-3.0 EPSF-3.0',
    '%%Creator: Naysoft Tracing Vectori (Sofyan Cititex Jember)',
    '%%Title: Naysoft Tracing Vectori Export',
    `%%BoundingBox: 0 0 ${Math.ceil(width)} ${Math.ceil(height)}`,
    `%%HiResBoundingBox: 0 0 ${formatCoord(width, 3)} ${formatCoord(height, 3)}`,
    '%%LanguageLevel: 2',
    '%%Pages: 1',
    '%%EndComments',
    '%%BeginProlog',
    '/m { moveto } bind def',
    '/l { lineto } bind def',
    '/c { curveto } bind def',
    '/cp { closepath } bind def',
    '/np { newpath } bind def',
    '/f { eofill } bind def',
    '/F { fill } bind def',
    '/S { stroke } bind def',
    '/rgb { setrgbcolor } bind def',
    '/w { setlinewidth } bind def',
    '%%EndProlog',
    '%%Page: 1 1',
    'gsave',
    '1 setlinecap',
    '1 setlinejoin',
  ];

  // Optional solid background rectangle
  if (options.backgroundColor) {
    const bg = parseHexRgba(options.backgroundColor);
    if (bg.a > 0) {
      const rgb = blendRgbaOverHex(options.backgroundColor, '#FFFFFFFF');
      lines.push(
        `${formatCoord(rgb.r, 4)} ${formatCoord(rgb.g, 4)} ${formatCoord(rgb.b, 4)} rgb`
      );
      lines.push(
        `np 0 0 m ${formatCoord(width, 3)} 0 l ${formatCoord(width, 3)} ${formatCoord(height, 3)} l 0 ${formatCoord(height, 3)} l cp F`
      );
    }
  }

  if (config.output.draw_style === 'centerline' && result.centerlineStrokes?.length) {
    for (const stroke of result.centerlineStrokes) {
      if (stroke.points.length < 2) continue;
      const rgb = blendRgbaOverHex(stroke.colorHex, compositeBg);
      lines.push(
        `${formatCoord(rgb.r, 4)} ${formatCoord(rgb.g, 4)} ${formatCoord(rgb.b, 4)} rgb`
      );
      lines.push(`${formatCoord(stroke.strokeWidth, 2)} w`);
      lines.push('np');
      lines.push(
        `${formatCoord(stroke.points[0].x, 2)} ${formatCoord(height - stroke.points[0].y, 2)} m`
      );
      for (let i = 1; i < stroke.points.length; i++) {
        lines.push(
          `${formatCoord(stroke.points[i].x, 2)} ${formatCoord(height - stroke.points[i].y, 2)} l`
        );
      }
      if (stroke.isClosed) lines.push('cp');
      lines.push('S');
    }
  } else if (config.output.draw_style === 'stroke_edges') {
    lines.push('0.0588 0.0902 0.1647 rgb');
    lines.push('1.25 w');
    for (const edge of result.edges) {
      const segs = curveSegmentsToLinesAndCubics(edge.segments);
      if (segs.length === 0) continue;
      lines.push('np');
      emitPostScriptPath(lines, segs, height, edge.isClosedLoop);
      lines.push('S');
    }
  } else {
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
          const rgb = blendRgbaOverHex(edge.avgGapColorHex, compositeBg);
          lines.push(
            `${formatCoord(rgb.r, 4)} ${formatCoord(rgb.g, 4)} ${formatCoord(rgb.b, 4)} rgb`
          );
          lines.push(
            `${formatCoord(config.output.gap_filler.stroke_width, 3)} w`
          );
          lines.push('np');
          emitPostScriptPath(lines, segs, height, edge.isClosedLoop);
          lines.push('S');
        }
      }
    }

    for (const sh of result.shapes) {
      const rgba = parseHexRgba(sh.colorHex);
      if (rgba.a === 0) continue;
      const rgb = blendRgbaOverHex(sh.colorHex, compositeBg);
      lines.push(
        `${formatCoord(rgb.r, 4)} ${formatCoord(rgb.g, 4)} ${formatCoord(rgb.b, 4)} rgb`
      );
      if (isPureOutline) {
        lines.push(`${formatCoord(outlineWidth, 3)} w`);
      }

      if (
        !config.output.parameterized_shapes.flatten &&
        sh.parameterized &&
        sh.holeLoops.length === 0
      ) {
        const p = sh.parameterized;
        if (p.kind === 'circle') {
          lines.push('np');
          emitPostScriptPath(
            lines,
            buildEllipseCubics(p.cx, p.cy, p.rx, p.rx),
            height,
            true
          );
          lines.push(isPureOutline ? 'S' : 'F');
          continue;
        }
        if (p.kind === 'ellipse') {
          lines.push('np');
          emitPostScriptPath(
            lines,
            rotateLineOrCubicSegments(
              buildEllipseCubics(p.cx, p.cy, p.rx, p.ry),
              p.cx,
              p.cy,
              p.rotationDeg
            ),
            height,
            true
          );
          lines.push(isPureOutline ? 'S' : 'F');
          continue;
        }
        if (p.kind === 'rounded_rect' && p.width && p.height) {
          lines.push('np');
          emitPostScriptPath(
            lines,
            rotateLineOrCubicSegments(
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
            ),
            height,
            true
          );
          lines.push(isPureOutline ? 'S' : 'F');
          continue;
        }
      }

      const outerSegs = loopToLinesAndCubics(sh.outerLoop, result.edges);
      if (outerSegs.length === 0) continue;
      lines.push('np');
      emitPostScriptPath(lines, outerSegs, height, true);

      const useHoles =
        (isPureOutline || config.output.shape_stacking === 'cutouts') &&
        sh.holeLoops.length > 0;
      if (useHoles) {
        for (const hole of sh.holeLoops) {
          const holeSegs = loopToLinesAndCubics(hole, result.edges);
          if (holeSegs.length > 0) {
            emitPostScriptPath(lines, holeSegs, height, true);
          }
        }
      }

      lines.push(isPureOutline ? 'S' : useHoles ? 'f' : 'F');
    }
  }

  lines.push('grestore', 'showpage', '%%Trailer', '%%EOF', '');
  return lines.join('\n');
}
