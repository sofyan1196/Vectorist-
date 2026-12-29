import { zipSync, strToU8 } from 'fflate';
import type { PlanId } from './plans';

export type BatchMode = 'trace' | 'upscale';
export type BatchVectorFormat = 'svg' | 'eps' | 'pdf' | 'dxf';

export const BATCH_FILE_LIMITS: Record<PlanId, number> = {
  free: 3,
  pro: 15,
  studio: 50,
};

export interface BatchZipEntry {
  filename: string;
  data: Uint8Array;
  store?: boolean;
}

export interface BatchSummaryRow {
  sourceName: string;
  mode: BatchMode;
  status: 'done' | 'error';
  outputs: string[];
  detail: string;
  durationMs: number;
  totalOutputBytes: number;
}

export function getBatchFileLimit(
  planId: PlanId | undefined | null,
  isUnlimited = false
): number {
  if (isUnlimited) return BATCH_FILE_LIMITS.studio;
  if (planId === 'studio') return BATCH_FILE_LIMITS.studio;
  if (planId === 'pro') return BATCH_FILE_LIMITS.pro;
  return BATCH_FILE_LIMITS.free;
}

export function canUseBatchVectorFormat(
  format: BatchVectorFormat,
  planId: PlanId | undefined | null,
  isUnlimited = false
): boolean {
  if (format === 'svg') return true;
  if (isUnlimited) return true;
  return planId === 'pro' || planId === 'studio';
}

/**
 * Strips path separators, traversal segments, null bytes, and unsafe chars
 * so ZIP entries can never escape target extraction folders (anti zip-slip).
 */
export function sanitizeZipEntryName(
  rawFilename: string,
  extension: string,
  usedNames: Set<string>
): string {
  const cleanExt = extension.replace(/^\.+/, '').toLowerCase() || 'bin';
  const normalizedRaw = (rawFilename ?? '')
    .replace(/\0/g, '')
    .replace(/\\/g, '/');
  const leaf = normalizedRaw.split('/').pop() ?? 'gambar';
  const withoutExt = leaf.replace(/\.[^.]+$/, '');
  const safeStem =
    withoutExt
      .replace(/\.{2,}/g, '-')
      .replace(/[^a-zA-Z0-9._\- ]+/g, '-')
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[-.]+|[-.]+$/g, '')
      .slice(0, 64) || 'gambar';

  let candidate = `${safeStem}.${cleanExt}`;
  let counter = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${safeStem}-${counter}.${cleanExt}`;
    counter += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

export function buildBatchZipBytes(entries: BatchZipEntry[]): Uint8Array {
  const files: Record<string, [Uint8Array, { level: 0 | 6 }]> = {};
  for (const entry of entries) {
    files[entry.filename] = [
      entry.data,
      { level: entry.store ? 0 : 6 },
    ];
  }
  return zipSync(files);
}

function escapeCsvCell(raw: string): string {
  // Neutralize spreadsheet formula injection on exported CSV cells
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildBatchSummaryCsv(rows: BatchSummaryRow[]): string {
  const header = [
    'Berkas Sumber',
    'Mode',
    'Status',
    'Berkas Keluaran',
    'Detail',
    'Durasi (ms)',
    'Ukuran Keluaran (byte)',
  ].join(',');

  const lines = rows.map((row) =>
    [
      escapeCsvCell(row.sourceName),
      escapeCsvCell(row.mode === 'trace' ? 'Trace Vector' : 'Upscale Lokal'),
      escapeCsvCell(row.status === 'done' ? 'Selesai' : 'Gagal'),
      escapeCsvCell(row.outputs.join(' | ')),
      escapeCsvCell(row.detail),
      String(Math.max(0, Math.round(row.durationMs))),
      String(Math.max(0, Math.round(row.totalOutputBytes))),
    ].join(',')
  );

  return `${header}\n${lines.join('\n')}\n`;
}

export function encodeUtf8(text: string): Uint8Array {
  return strToU8(text);
}

export function formatFileSize(bytes: number): string {
  const safe = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  if (safe < 1024) return `${Math.round(safe)} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  return `${(safe / (1024 * 1024)).toFixed(2)} MB`;
}

export function buildBatchArchiveFilename(mode: BatchMode, now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const h = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  return `naysoft-batch-${mode}-${y}${m}${d}-${h}${min}.zip`;
}
