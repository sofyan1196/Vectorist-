import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  buildConversionPayload,
  ConversionConfigSnapshot,
  ConversionHistoryPayload,
  MAX_PALETTE_HEXES,
  MAX_SVG_HISTORY_CHARS,
  MAX_TITLE_LENGTH,
  restoreConfigFromSnapshot,
  sanitizeHexOrEmpty,
  SavedConversionRecord,
  toConfigSnapshot,
} from './historyPayload';

export {
  buildConversionPayload,
  MAX_PALETTE_HEXES,
  MAX_SVG_HISTORY_CHARS,
  MAX_TITLE_LENGTH,
  restoreConfigFromSnapshot,
  sanitizeHexOrEmpty,
  toConfigSnapshot,
};
export type {
  ConversionConfigSnapshot,
  ConversionHistoryPayload,
  SavedConversionRecord,
};

const CONVERSIONS_COLLECTION = 'conversions';

function toTimestampMs(val: unknown): number {
  if (val && typeof val === 'object' && 'toMillis' in val) {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

export async function listConversionHistory(
  ownerId: string,
  maxItems = 40
): Promise<SavedConversionRecord[]> {
  try {
    const q = query(
      collection(db, CONVERSIONS_COLLECTION),
      where('ownerId', '==', ownerId),
      limit(Math.max(1, Math.min(100, maxItems)))
    );
    const snap = await getDocs(q);
    const items: SavedConversionRecord[] = snap.docs.map((d) => {
      const data = d.data() as ConversionHistoryPayload & {
        createdAt?: unknown;
        updatedAt?: unknown;
      };
      return {
        id: d.id,
        ownerId: data.ownerId,
        title: data.title,
        sourceType: data.sourceType,
        sampleId: data.sampleId ?? '',
        width: data.width,
        height: data.height,
        detectedColors: data.detectedColors,
        outputShapes: data.outputShapes,
        svgByteSize: data.svgByteSize,
        processingTimeMs: data.processingTimeMs,
        colorMode: data.colorMode,
        canvasBackground: data.canvasBackground ?? '',
        paletteHexes: Array.isArray(data.paletteHexes) ? data.paletteHexes : [],
        svgContent: data.svgContent ?? '',
        svgTruncated: Boolean(data.svgTruncated),
        configSnapshot: data.configSnapshot,
        createdAtMs: toTimestampMs(data.createdAt),
        updatedAtMs: toTimestampMs(data.updatedAt),
      };
    });
    items.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, CONVERSIONS_COLLECTION);
  }
}

export async function saveConversionHistory(
  params: Parameters<typeof buildConversionPayload>[0]
): Promise<SavedConversionRecord> {
  const payload = buildConversionPayload(params);
  try {
    const ref = await addDoc(collection(db, CONVERSIONS_COLLECTION), {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = Date.now();
    return {
      ...payload,
      id: ref.id,
      createdAtMs: now,
      updatedAtMs: now,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, CONVERSIONS_COLLECTION);
  }
}

export async function renameConversionHistory(
  conversionId: string,
  newTitle: string
): Promise<void> {
  const cleanTitle = newTitle.trim().slice(0, MAX_TITLE_LENGTH);
  if (!cleanTitle) return;
  const docPath = `${CONVERSIONS_COLLECTION}/${conversionId}`;
  try {
    await updateDoc(doc(db, CONVERSIONS_COLLECTION, conversionId), {
      title: cleanTitle,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
  }
}

export async function deleteConversionHistory(
  conversionId: string
): Promise<void> {
  const docPath = `${CONVERSIONS_COLLECTION}/${conversionId}`;
  try {
    await deleteDoc(doc(db, CONVERSIONS_COLLECTION, conversionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}
