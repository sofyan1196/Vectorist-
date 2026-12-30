/**
 * Validasi keamanan, integritas XML, dan pengecekan mode Pure Vector untuk output SVG.
 * Dirancang isomorfik (berjalan di Node.js server maupun browser tanpa ketergantungan DOMParser).
 */

export const MAX_SVG_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_VECTOR_PRIMITIVES = 12_000;

const VECTOR_PRIMITIVE_TAGS = new Set([
  'path',
  'polygon',
  'rect',
  'circle',
  'ellipse',
  'polyline',
  'line',
]);

const FORBIDDEN_TAGS = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'audio',
  'video',
  'canvas',
  'applet',
  'meta',
  'link',
]);

const UNSUPPORTED_EDITOR_TAGS = new Set([
  'lineargradient',
  'radialgradient',
  'filter',
  'clippath',
  'mask',
  'pattern',
  'text',
  'tspan',
  'use',
  'symbol',
  'marker',
  'style',
  'animate',
  'animatetransform',
]);

const VOID_OR_AUTO_CLOSE_SKIP = new Set<string>();
const EXTERNAL_URL_RE = /(https?:\/\/|\/\/|ftp:\/\/|javascript:|vbscript:|data:text\/html)/i;
const EMBEDDED_RASTER_RE = /data:image\/(png|jpe?g|gif|webp|bmp|tiff|ico)/i;
const DOCTYPE_ENTITY_RE = /<!\s*(DOCTYPE|ENTITY)\b/i;
const SVG_BLOCK_RE = /<svg\b[\s\S]*?<\/svg>/i;
const PATH_TOKEN_RE = /[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g;
const VALID_PATH_COMMANDS = new Set('MLHVCSQTAZmlhvcsqtaz'.split(''));

export interface SvgValidationOptions {
  pureVector?: boolean;
  maxBytes?: number;
}

export interface SvgValidationResult {
  valid: boolean;
  svg: string;
  error?: string;
  primitiveCount: number;
  hasEmbeddedRaster: boolean;
  vectorOnly: boolean;
  unsupportedElements: string[];
  warnings: string[];
  width: number;
  height: number;
}

function byteLengthUtf8(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return Buffer.byteLength(text, 'utf8');
}

export function normalizeSvgNamespacePrefix(raw: string): string {
  if (!/<\/?svg:/i.test(raw)) return raw;
  return raw
    .replace(/<(\/?)svg:/gi, '<$1')
    .replace(/\bxmlns:svg="http:\/\/www\.w3\.org\/2000\/svg"/gi, 'xmlns="http://www.w3.org/2000/svg"');
}

export function extractSvgFragment(raw: string): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('Output SVG kosong.');
  }
  const normalized = normalizeSvgNamespacePrefix(raw);
  const match = normalized.match(SVG_BLOCK_RE);
  if (!match) {
    throw new Error('Markup tidak mengandung blok <svg>...</svg> yang utuh.');
  }
  return match[0].trim();
}

export function validateSvgPathD(d: string): void {
  const clean = d.trim();
  if (!clean) {
    throw new Error('Elemen <path> memiliki atribut d yang kosong.');
  }
  if (/\b(nan|infinity)\b/i.test(clean)) {
    throw new Error('Atribut d pada <path> mengandung nilai NaN/Infinity yang tidak valid.');
  }
  const tokens = clean.match(PATH_TOKEN_RE);
  if (!tokens || tokens.length === 0) {
    throw new Error('Atribut d pada <path> tidak memiliki perintah geometri yang valid.');
  }
  const leftover = clean.replace(PATH_TOKEN_RE, '').replace(/[\s,]+/g, '');
  if (leftover.length > 0) {
    throw new Error(
      `Atribut d pada <path> mengandung karakter tidak valid: "${leftover.slice(0, 24)}".`
    );
  }
  if (tokens[0] !== 'M' && tokens[0] !== 'm') {
    throw new Error('Atribut d pada <path> harus diawali perintah M atau m.');
  }
  for (const tok of tokens) {
    if (tok.length === 1 && /^[a-zA-Z]$/.test(tok) && !VALID_PATH_COMMANDS.has(tok)) {
      throw new Error(`Perintah SVG path tidak dikenal: "${tok}".`);
    }
  }
}

function parseAttributes(attrString: string): Array<{ name: string; value: string }> {
  const attrs: Array<{ name: string; value: string }> = [];
  const attrRe = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  let matchedSegments = 0;
  let coveredChars = 0;
  while ((m = attrRe.exec(attrString)) !== null) {
    matchedSegments++;
    coveredChars += m[0].length;
    attrs.push({
      name: m[1],
      value: m[2] ?? m[3] ?? '',
    });
  }
  // Reject malformed unclosed quotes inside attributes
  const quoteCount = (attrString.match(/["']/g) ?? []).length;
  if (matchedSegments === 0 && quoteCount > 0) {
    throw new Error('Atribut XML SVG tidak terformat dengan benar.');
  }
  if (attrString.trim().length > 0 && coveredChars === 0) {
    throw new Error(`Atribut XML SVG rusak: "${attrString.trim().slice(0, 32)}".`);
  }
  return attrs;
}

function extractDimensions(svgAttrs: Array<{ name: string; value: string }>): {
  width: number;
  height: number;
  hasViewBox: boolean;
} {
  const map = new Map(svgAttrs.map((a) => [a.name.toLowerCase(), a.value]));
  const vbRaw = map.get('viewbox');
  let width = 0;
  let height = 0;
  if (vbRaw) {
    const nums = vbRaw
      .trim()
      .split(/[\s,]+/)
      .map((n) => Number(n));
    if (nums.length === 4 && Number.isFinite(nums[2]) && Number.isFinite(nums[3])) {
      width = Math.max(1, Math.round(nums[2]));
      height = Math.max(1, Math.round(nums[3]));
    }
  }
  if (!width) {
    const wNum = Number((map.get('width') ?? '').replace(/[^0-9.]/g, ''));
    width = Number.isFinite(wNum) && wNum > 0 ? Math.round(wNum) : 512;
  }
  if (!height) {
    const hNum = Number((map.get('height') ?? '').replace(/[^0-9.]/g, ''));
    height = Number.isFinite(hNum) && hNum > 0 ? Math.round(hNum) : 512;
  }
  return { width, height, hasViewBox: Boolean(vbRaw) };
}

export function assertSafeSvg(
  rawSvg: string,
  options: SvgValidationOptions = {}
): Omit<SvgValidationResult, 'valid' | 'error'> {
  const pureVector = options.pureVector ?? true;
  const maxBytes = options.maxBytes ?? MAX_SVG_BYTES;

  const svg = extractSvgFragment(rawSvg);
  const byteSize = byteLengthUtf8(svg);
  if (byteSize > maxBytes) {
    throw new Error(
      `Ukuran SVG (${byteSize} byte) melebihi batas maksimal ${Math.round(maxBytes / 1024)} KB.`
    );
  }

  if (DOCTYPE_ENTITY_RE.test(svg)) {
    throw new Error('Deklarasi DOCTYPE atau ENTITY pada SVG diblokir demi keamanan XML.');
  }

  // Strip comments & XML processing instructions before validating tag balance
  const stripped = svg
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '');

  const stack: string[] = [];
  let rootSeen = false;
  let rootClosed = false;
  let primitiveCount = 0;
  let hasEmbeddedRaster = false;
  const unsupportedSeen = new Set<string>();
  const unsupportedElements: string[] = [];
  const warnings: string[] = [];
  let dims = { width: 512, height: 512, hasViewBox: false };

  const tokenRe = /<\/?([a-zA-Z_][\w:.-]*)([^>]*)>|([^<]+)/g;
  let cursor = 0;
  let m: RegExpExecArray | null;

  while ((m = tokenRe.exec(stripped)) !== null) {
    if (m.index !== cursor) {
      throw new Error('Struktur XML SVG rusak atau memiliki tag tidak tertutup.');
    }
    cursor = tokenRe.lastIndex;

    const fullToken = m[0];
    const rawTag = m[1];
    const rawAttrAndClose = m[2] ?? '';
    const textContent = m[3];

    if (textContent !== undefined) {
      if (EXTERNAL_URL_RE.test(textContent)) {
        throw new Error('Konten teks SVG mengandung URL eksternal atau skrip berbahaya.');
      }
      continue;
    }

    const isClosing = fullToken.startsWith('</');
    const localTag = rawTag.includes(':')
      ? rawTag.split(':').slice(1).join(':').toLowerCase()
      : rawTag.toLowerCase();

    if (isClosing) {
      if (stack.length === 0) {
        throw new Error(`Tag penutup </${rawTag}> tidak memiliki pasangan pembuka.`);
      }
      const expected = stack.pop();
      if (expected !== localTag) {
        throw new Error(
          `Struktur XML SVG tidak seimbang: diharapkan </${expected}>, ditemukan </${localTag}>.`
        );
      }
      if (stack.length === 0 && localTag === 'svg') {
        rootClosed = true;
      }
      continue;
    }

    if (rootClosed) {
      throw new Error('Ditemukan elemen XML setelah tag penutup </svg>.');
    }

    const selfClosing = rawAttrAndClose.trimEnd().endsWith('/');
    const attrPart = selfClosing
      ? rawAttrAndClose.replace(/\/\s*$/, '')
      : rawAttrAndClose;

    if (attrPart.includes('<')) {
      throw new Error('Tag XML SVG mengandung karakter "<" tidak valid.');
    }

    if (FORBIDDEN_TAGS.has(localTag)) {
      throw new Error(`Elemen berbahaya <${localTag}> diblokir dari SVG.`);
    }

    if (localTag === 'image') {
      hasEmbeddedRaster = true;
      if (pureVector) {
        throw new Error(
          'Mode pure vector menolak elemen raster <image> di dalam SVG.'
        );
      }
    }

    if (UNSUPPORTED_EDITOR_TAGS.has(localTag) && !unsupportedSeen.has(localTag)) {
      unsupportedSeen.add(localTag);
      unsupportedElements.push(localTag);
    }

    const attrs = parseAttributes(attrPart);

    if (!rootSeen) {
      if (localTag !== 'svg') {
        throw new Error('Elemen root SVG harus berupa <svg>.');
      }
      rootSeen = true;
      dims = extractDimensions(attrs);
    }

    for (const attr of attrs) {
      const attrNameLower = attr.name.toLowerCase();
      const attrLocal = attrNameLower.includes(':')
        ? attrNameLower.split(':').slice(1).join(':')
        : attrNameLower;

      if (attrLocal.startsWith('on')) {
        throw new Error(
          `Event handler inline "${attr.name}" diblokir dari SVG demi keamanan.`
        );
      }

      const isXmlns = attrNameLower === 'xmlns' || attrNameLower.startsWith('xmlns:');
      if (!isXmlns && EXTERNAL_URL_RE.test(attr.value)) {
        throw new Error(
          `URL eksternal atau skrip berbahaya pada atribut "${attr.name}" diblokir.`
        );
      }

      if (EMBEDDED_RASTER_RE.test(attr.value)) {
        hasEmbeddedRaster = true;
        if (pureVector) {
          throw new Error(
            'Mode pure vector menolak gambar raster PNG/JPG yang disematkan (data:image/*).'
          );
        }
      }

      if (localTag === 'path' && attrLocal === 'd') {
        validateSvgPathD(attr.value);
      }
    }

    if (VECTOR_PRIMITIVE_TAGS.has(localTag)) {
      primitiveCount++;
      if (primitiveCount > MAX_VECTOR_PRIMITIVES) {
        throw new Error(
          `Jumlah objek vektor (${primitiveCount}) melebihi batas aman (${MAX_VECTOR_PRIMITIVES}).`
        );
      }
      if (localTag === 'path' && !attrs.some((a) => a.name.toLowerCase() === 'd')) {
        throw new Error('Elemen <path> wajib memiliki atribut d.');
      }
    }

    if (!selfClosing && !VOID_OR_AUTO_CLOSE_SKIP.has(localTag)) {
      stack.push(localTag);
    } else if (localTag === 'svg' && selfClosing) {
      rootClosed = true;
    }
  }

  if (cursor !== stripped.length) {
    throw new Error('XML SVG mengandung fragmen tag tidak lengkap atau rusak.');
  }
  if (!rootSeen || stack.length > 0 || !rootClosed) {
    throw new Error('Struktur XML <svg> tidak lengkap atau ada tag yang belum ditutup.');
  }

  if (pureVector && primitiveCount === 0) {
    throw new Error(
      'SVG mode pure vector wajib memiliki minimal satu objek vektor (<path>, <polygon>, <rect>, <circle>, dll.).'
    );
  }

  let normalizedSvg = svg;
  if (!/\bxmlns\s*=/i.test(normalizedSvg.slice(0, normalizedSvg.indexOf('>') + 1))) {
    normalizedSvg = normalizedSvg.replace(
      /^<svg\b/i,
      '<svg xmlns="http://www.w3.org/2000/svg"'
    );
  }
  if (!dims.hasViewBox) {
    normalizedSvg = normalizedSvg.replace(
      /^<svg\b/i,
      `<svg viewBox="0 0 ${dims.width} ${dims.height}"`
    );
    warnings.push('ViewBox default ditambahkan otomatis agar kanvas editor sinkron.');
  }
  if (unsupportedElements.length > 0) {
    warnings.push(
      `Elemen berikut belum didukung penuh oleh editor layer dan dapat dilewati saat diedit per-layer: ${unsupportedElements
        .map((t) => `<${t}>`)
        .join(', ')}.`
    );
  }

  return {
    svg: normalizedSvg,
    primitiveCount,
    hasEmbeddedRaster,
    vectorOnly: !hasEmbeddedRaster && primitiveCount > 0,
    unsupportedElements,
    warnings,
    width: dims.width,
    height: dims.height,
  };
}

export function validateAndSanitizeSvg(
  rawSvg: string,
  options: SvgValidationOptions = {}
): SvgValidationResult {
  try {
    const res = assertSafeSvg(rawSvg, options);
    return { valid: true, ...res };
  } catch (err: unknown) {
    return {
      valid: false,
      svg: '',
      error: err instanceof Error ? err.message : 'SVG gagal melewati validasi keamanan.',
      primitiveCount: 0,
      hasEmbeddedRaster: false,
      vectorOnly: false,
      unsupportedElements: [],
      warnings: [],
      width: 0,
      height: 0,
    };
  }
}
