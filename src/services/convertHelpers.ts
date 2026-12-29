export type ConvertOutputFormat = 'webp' | 'jpeg' | 'png' | 'avif' | 'pdf';

export interface ConvertResizeResult {
  width: number;
  height: number;
  resized: boolean;
}

export interface PdfImagePage {
  jpegBytes: Uint8Array;
  widthPx: number;
  heightPx: number;
}

export function computeResizeDimensions(
  width: number,
  height: number,
  maxSidePx: number
): ConvertResizeResult {
  const safeW = Math.max(1, Math.round(width));
  const safeH = Math.max(1, Math.round(height));
  if (!Number.isFinite(maxSidePx) || maxSidePx <= 0) {
    return { width: safeW, height: safeH, resized: false };
  }
  const longest = Math.max(safeW, safeH);
  if (longest <= maxSidePx) {
    return { width: safeW, height: safeH, resized: false };
  }
  const scale = maxSidePx / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    resized: true,
  };
}

export function buildConvertedFilename(
  originalName: string,
  format: ConvertOutputFormat
): string {
  const trimmed = originalName.trim() || 'gambar';
  const dotIdx = trimmed.lastIndexOf('.');
  const stemRaw = dotIdx > 0 ? trimmed.slice(0, dotIdx) : trimmed;
  const cleanStem = stemRaw.replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'gambar';
  const ext = format === 'jpeg' ? 'jpg' : format;
  return `${cleanStem}.${ext}`;
}

export function computeSavingsPercent(
  originalBytes: number,
  convertedBytes: number
): number {
  if (!Number.isFinite(originalBytes) || originalBytes <= 0) return 0;
  if (!Number.isFinite(convertedBytes) || convertedBytes < 0) return 0;
  const pct = ((originalBytes - convertedBytes) / originalBytes) * 100;
  return Math.round(pct);
}

export function getMimeForFormat(format: ConvertOutputFormat): string {
  switch (format) {
    case 'webp':
      return 'image/webp';
    case 'jpeg':
      return 'image/jpeg';
    case 'avif':
      return 'image/avif';
    case 'pdf':
      return 'image/jpeg';
    case 'png':
    default:
      return 'image/png';
  }
}

function concatUint8Arrays(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

const textEncoder = new TextEncoder();

function asciiBytes(str: string): Uint8Array {
  return textEncoder.encode(str);
}

/**
 * Builds a standards-compliant PDF 1.4 containing one or more JPEG images (DCTDecode).
 * Zero external dependencies — works directly in browser and Node.js.
 */
export function buildMultiImagePdfBytes(pages: PdfImagePage[]): Uint8Array {
  const validPages = pages.filter(
    (p) => p.jpegBytes.length > 0 && p.widthPx > 0 && p.heightPx > 0
  );
  if (validPages.length === 0) {
    return new Uint8Array(0);
  }

  // Object numbering:
  // 1: Catalog
  // 2: Pages
  // For each page i (0..N-1):
  //   pageObjId    = 3 + i * 3
  //   contentObjId = 4 + i * 3
  //   imgObjId     = 5 + i * 3
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [0]; // index 0 unused (free object)
  let cursor = 0;

  const push = (bytes: Uint8Array) => {
    chunks.push(bytes);
    cursor += bytes.length;
  };
  const pushStr = (s: string) => push(asciiBytes(s));
  const beginObj = (id: number) => {
    offsets[id] = cursor;
    pushStr(`${id} 0 obj\n`);
  };
  const endObj = () => pushStr('\nendobj\n');

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  const pageKids: string[] = [];
  for (let i = 0; i < validPages.length; i++) {
    pageKids.push(`${3 + i * 3} 0 R`);
  }

  beginObj(1);
  pushStr('<< /Type /Catalog /Pages 2 0 R >>');
  endObj();

  beginObj(2);
  pushStr(`<< /Type /Pages /Kids [${pageKids.join(' ')}] /Count ${validPages.length} >>`);
  endObj();

  for (let i = 0; i < validPages.length; i++) {
    const p = validPages[i];
    const pageObjId = 3 + i * 3;
    const contentObjId = 4 + i * 3;
    const imgObjId = 5 + i * 3;

    // Fit onto standard PDF point scale (max 595 x 842 A4 points, keeping natural aspect ratio)
    const maxPtW = 595;
    const maxPtH = 842;
    const scale = Math.min(maxPtW / p.widthPx, maxPtH / p.heightPx, 1);
    const ptW = Math.max(1, Number((p.widthPx * scale).toFixed(2)));
    const ptH = Math.max(1, Number((p.heightPx * scale).toFixed(2)));

    const contentStream = `q\n${ptW} 0 0 ${ptH} 0 0 cm\n/Im0 Do\nQ\n`;
    const contentBytes = asciiBytes(contentStream);

    beginObj(pageObjId);
    pushStr(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptW} ${ptH}] ` +
        `/Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> ` +
        `/Contents ${contentObjId} 0 R >>`
    );
    endObj();

    beginObj(contentObjId);
    pushStr(`<< /Length ${contentBytes.length} >>\nstream\n`);
    push(contentBytes);
    pushStr('endstream');
    endObj();

    beginObj(imgObjId);
    pushStr(
      `<< /Type /XObject /Subtype /Image /Width ${Math.round(p.widthPx)} ` +
        `/Height ${Math.round(p.heightPx)} /ColorSpace /DeviceRGB ` +
        `/BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.length} >>\nstream\n`
    );
    push(p.jpegBytes);
    pushStr('\nendstream');
    endObj();
  }

  const totalObjs = 3 + validPages.length * 3;
  const xrefPos = cursor;
  pushStr(`xref\n0 ${totalObjs}\n`);
  pushStr('0000000000 65535 f \n');
  for (let id = 1; id < totalObjs; id++) {
    const off = String(offsets[id] ?? 0).padStart(10, '0');
    pushStr(`${off} 00000 n \n`);
  }
  pushStr(
    `trailer\n<< /Size ${totalObjs} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`
  );

  return concatUint8Arrays(chunks);
}

export function buildSingleImagePdfBytes(
  jpegBytes: Uint8Array,
  widthPx: number,
  heightPx: number
): Uint8Array {
  return buildMultiImagePdfBytes([{ jpegBytes, widthPx, heightPx }]);
}
