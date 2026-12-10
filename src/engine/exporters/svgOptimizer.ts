import { formatCoord, parseHexRgba } from './geometryMath';

export interface SvgOptimizeOptions {
  stripEditorMetadata?: boolean;
  precision?: 1 | 2 | 3;
  minifyWhitespace?: boolean;
  backgroundColor?: string | null;
}

export interface SvgOptimizeResult {
  svg: string;
  originalBytes: number;
  optimizedBytes: number;
  savingsPercent: number;
}

function byteLengthUtf8(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return Buffer.byteLength(text, 'utf8');
}

function compactPathD(d: string, precision?: 1 | 2 | 3): string {
  // Round numeric values if requested, then remove unnecessary spaces around commands
  let out = d.trim().replace(/\s+/g, ' ');
  if (precision !== undefined) {
    out = out.replace(/-?\d+(?:\.\d+)?/g, (numStr) => {
      const n = Number(numStr);
      return Number.isFinite(n) ? formatCoord(n, precision) : numStr;
    });
  }
  // Safe command compacting: strip space right after path command letters and before command letters
  out = out
    .replace(/([MLCQAZmlcqaz])\s+/g, '$1')
    .replace(/\s+([MLCQAZmlcqaz])/g, '$1')
    .replace(/\s+-\s*/g, '-');
  return out;
}

function roundAttrValue(val: string, precision: 1 | 2 | 3): string {
  return val.replace(/-?\d+(?:\.\d+)?/g, (numStr) => {
    const n = Number(numStr);
    return Number.isFinite(n) ? formatCoord(n, precision) : numStr;
  });
}

export function injectSvgBackground(
  svg: string,
  backgroundColor: string | null | undefined
): string {
  if (!backgroundColor) return svg;
  const rgba = parseHexRgba(backgroundColor);
  if (rgba.a === 0) return svg;
  const baseHex = `#${rgba.r.toString(16).padStart(2, '0')}${rgba.g
    .toString(16)
    .padStart(2, '0')}${rgba.b.toString(16).padStart(2, '0')}`.toUpperCase();
  const opacityAttr =
    rgba.a < 255
      ? ` fill-opacity="${formatCoord(rgba.a / 255, 3)}"`
      : '';
  const bgRect = `<rect width="100%" height="100%" fill="${baseHex}"${opacityAttr} />`;
  return svg.replace(/(<svg\b[^>]*>)/i, `$1${bgRect}`);
}

/**
 * Optimizes SVG output by stripping editor metadata attributes, rounding numeric
 * coordinate precision, minifying whitespace, and optionally inserting a solid background rect.
 */
export function optimizeSvg(
  rawSvg: string,
  options: SvgOptimizeOptions = {}
): SvgOptimizeResult {
  const {
    stripEditorMetadata = true,
    precision,
    minifyWhitespace = true,
    backgroundColor = null,
  } = options;

  const originalBytes = byteLengthUtf8(rawSvg);
  let out = rawSvg;

  if (stripEditorMetadata) {
    out = out.replace(
      /\s+(?:data-(?:shape|edge-id|stacking|color-mode)|id)="[^"]*"/g,
      ''
    );
  }

  // Round numeric coordinate attributes (never touching viewBox or hex colors)
  if (precision !== undefined) {
    out = out.replace(
      /\b(cx|cy|r|rx|ry|x|y|width|height|stroke-width|fill-opacity|stroke-opacity)="([^"]*)"/g,
      (_, attr: string, val: string) =>
        `${attr}="${roundAttrValue(val, precision)}"`
    );
  }

  // Compact d="..." path data
  out = out.replace(/\bd="([^"]*)"/g, (_, dVal: string) => {
    const compacted = minifyWhitespace
      ? compactPathD(dVal, precision)
      : precision !== undefined
        ? dVal.replace(/-?\d+(?:\.\d+)?/g, (numStr) => {
            const n = Number(numStr);
            return Number.isFinite(n) ? formatCoord(n, precision) : numStr;
          })
        : dVal;
    return `d="${compacted}"`;
  });

  if (backgroundColor) {
    out = injectSvgBackground(out, backgroundColor);
  }

  if (minifyWhitespace) {
    out = out
      .replace(/>\s+</g, '><')
      .replace(/\s{2,}/g, ' ')
      .replace(/\s+\/>/g, '/>')
      .trim();
  }

  const optimizedBytes = byteLengthUtf8(out);
  const savingsPercent =
    originalBytes > 0
      ? Math.round(((originalBytes - optimizedBytes) / originalBytes) * 1000) / 10
      : 0;

  return {
    svg: out,
    originalBytes,
    optimizedBytes,
    savingsPercent,
  };
}
