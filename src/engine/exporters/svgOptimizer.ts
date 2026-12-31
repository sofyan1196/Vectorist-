import { formatCoord, parseHexRgba } from './geometryMath';

export interface SvgOptimizeOptions {
  stripEditorMetadata?: boolean;
  precision?: 1 | 2 | 3;
  minifyWhitespace?: boolean;
  backgroundColor?: string | null;
  /** Remove the <g id="gap-filler"> anti-seam stroke layer for smaller web export. */
  omitGapFiller?: boolean;
  /**
   * Merge disjoint same-color cutout <path> elements inside <g data-stacking="cutouts">
   * into compound paths using fill-rule="evenodd". Safely skipped for stacked/outline SVGs.
   */
  mergeSameColorPaths?: boolean;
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

export function compactPathD(d: string, precision?: 1 | 2 | 3): string {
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

function getAttr(attrStr: string, name: string): string | null {
  const re = new RegExp(`(?:^|\\s)${name}="([^"]*)"`, 'i');
  const m = attrStr.match(re);
  return m ? m[1] : null;
}

function hasDisallowedMergeAttr(attrStr: string): boolean {
  return /(?:^|\s)(?:stroke|transform|style|clip-path|mask|filter|opacity)=/i.test(attrStr);
}

/**
 * Safely merges disjoint same-color <path> elements inside a cutouts vector-shapes group.
 * Because cutout planar faces never overlap, their evenodd compound path equals their exact union.
 */
function mergeCutoutPathsInSvg(svg: string): string {
  const groupRe = /(<g\b([^>]*\bid="vector-shapes"[^>]*)>)([\s\S]*?)(<\/g>)/i;
  const match = svg.match(groupRe);
  if (!match) return svg;

  const [fullMatch, openTag, groupAttrs, body, closeTag] = match;
  if (getAttr(groupAttrs, 'data-stacking') !== 'cutouts') return svg;
  if (getAttr(groupAttrs, 'data-color-mode') === 'pure_outline') return svg;

  const elementRe = /<([a-zA-Z][\w:-]*)\b([^>]*?)\/>/g;
  const nonMerged: string[] = [];
  const groups = new Map<
    string,
    { fill: string; fillOpacity: string | null; subpaths: string[]; hadEvenOdd: boolean }
  >();
  let cursor = 0;
  let elemMatch: RegExpExecArray | null;

  while ((elemMatch = elementRe.exec(body)) !== null) {
    const between = body.slice(cursor, elemMatch.index);
    if (between.trim().length > 0) {
      // Unexpected nested element or non-self-closing markup: abort merge safely.
      return svg;
    }
    cursor = elemMatch.index + elemMatch[0].length;

    const tag = elemMatch[1].toLowerCase();
    const attrs = elemMatch[2];
    if (tag !== 'path') {
      nonMerged.push(elemMatch[0]);
      continue;
    }

    const fill = getAttr(attrs, 'fill');
    const d = getAttr(attrs, 'd');
    if (!fill || fill.toLowerCase() === 'none' || !d || hasDisallowedMergeAttr(attrs)) {
      nonMerged.push(elemMatch[0]);
      continue;
    }

    const fillOpacity = getAttr(attrs, 'fill-opacity');
    const fillRule = getAttr(attrs, 'fill-rule');
    const key = `${fill.toUpperCase()}|${fillOpacity ?? ''}`;
    let entry = groups.get(key);
    if (!entry) {
      entry = { fill, fillOpacity, subpaths: [], hadEvenOdd: false };
      groups.set(key, entry);
    }
    entry.subpaths.push(d.trim());
    if (fillRule === 'evenodd') {
      entry.hadEvenOdd = true;
    }
  }

  if (body.slice(cursor).trim().length > 0) {
    // Trailing non-self-closing markup: abort merge safely.
    return svg;
  }

  const rebuilt: string[] = [...nonMerged];
  for (const entry of groups.values()) {
    const opAttr = entry.fillOpacity !== null ? ` fill-opacity="${entry.fillOpacity}"` : '';
    const ruleAttr =
      entry.subpaths.length > 1 || entry.hadEvenOdd ? ' fill-rule="evenodd"' : '';
    rebuilt.push(
      `    <path d="${entry.subpaths.join(' ')}" fill="${entry.fill}"${opAttr}${ruleAttr} />`
    );
  }

  const replacement = `${openTag}\n${rebuilt.join('\n')}\n  ${closeTag}`;
  return svg.replace(fullMatch, replacement);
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
 * Optimizes SVG output by optionally removing gap-filler layers, safely merging
 * disjoint same-color cutout paths, stripping editor metadata attributes, rounding
 * numeric coordinate precision, minifying whitespace, and optionally inserting a solid background rect.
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
    omitGapFiller = false,
    mergeSameColorPaths = false,
  } = options;

  const originalBytes = byteLengthUtf8(rawSvg);
  let out = rawSvg;

  if (omitGapFiller) {
    out = out.replace(/<g\b[^>]*\bid="gap-filler"[^>]*>[\s\S]*?<\/g>\s*/gi, '');
  }

  // Must run BEFORE stripping editor metadata so data-stacking="cutouts" can be verified.
  if (mergeSameColorPaths) {
    out = mergeCutoutPathsInSvg(out);
  }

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
