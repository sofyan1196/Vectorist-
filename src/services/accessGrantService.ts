import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  AccessGrantRecord,
  clampGrantMaxHistory,
  clampGrantNote,
  computeGrantDocId,
  GrantTier,
  isValidEmail,
  normalizeEmail,
} from './accessGrants';
import type { BillingCycle, UpgradeRequestRecord } from './plans';

const ACCESS_GRANTS_COLLECTION = 'access_grants';
const UPGRADE_REQUESTS_COLLECTION = 'upgrade_requests';

function toTimestampMs(val: unknown): number {
  if (val && typeof val === 'object' && 'toMillis' in val) {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

function normalizeTier(raw: unknown): GrantTier {
  if (raw === 'studio' || raw === 'pro') return raw;
  return 'unlimited';
}

function normalizeBillingCycle(raw: unknown): BillingCycle {
  return raw === 'annual' ? 'annual' : 'monthly';
}

function mapGrantDoc(id: string, data: Record<string, unknown>): AccessGrantRecord {
  const tier = normalizeTier(data.tier);
  return {
    id,
    email: normalizeEmail(String(data.email ?? '')),
    tier,
    unlimitedCredits: tier === 'unlimited' ? true : Boolean(data.unlimitedCredits),
    maxCloudHistory: clampGrantMaxHistory(Number(data.maxCloudHistory), tier),
    note: String(data.note ?? ''),
    active: Boolean(data.active),
    grantedBy: String(data.grantedBy ?? ''),
    createdAtMs: toTimestampMs(data.createdAt),
    updatedAtMs: toTimestampMs(data.updatedAt),
  };
}

/**
 * Checks whether the currently signed-in verified email has an active access grant.
 * Uses a bounded email-scoped list query so non-granted users receive an empty list
 * cleanly without triggering a permission error on a missing document get().
 */
export async function getMyActiveAccessGrant(
  userEmail: string
): Promise<AccessGrantRecord | null> {
  const normalized = normalizeEmail(userEmail);
  if (!isValidEmail(normalized)) return null;
  try {
    const q = query(
      collection(db, ACCESS_GRANTS_COLLECTION),
      where('email', '==', normalized),
      limit(1)
    );
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const d = snap.docs[0];
    const mapped = mapGrantDoc(d.id, d.data() as Record<string, unknown>);
    return mapped.active ? mapped : null;
  } catch {
    return null;
  }
}

export async function listAllAccessGrants(
  maxItems = 100
): Promise<AccessGrantRecord[]> {
  try {
    const q = query(
      collection(db, ACCESS_GRANTS_COLLECTION),
      limit(Math.max(1, Math.min(200, maxItems)))
    );
    const snap = await getDocs(q);
    const items = snap.docs.map((d) =>
      mapGrantDoc(d.id, d.data() as Record<string, unknown>)
    );
    items.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, ACCESS_GRANTS_COLLECTION);
  }
}

export async function upsertAccessGrant(params: {
  email: string;
  tier: GrantTier;
  maxCloudHistory: number;
  note?: string;
  active?: boolean;
  grantedByUid: string;
  existingCreatedAtMs?: number | null;
}): Promise<AccessGrantRecord> {
  const email = normalizeEmail(params.email);
  if (!isValidEmail(email)) {
    throw new Error('Format email Google tidak valid.');
  }
  const id = await computeGrantDocId(email);
  const tier = params.tier;
  const unlimitedCredits = tier === 'unlimited';
  const maxCloudHistory = clampGrantMaxHistory(params.maxCloudHistory, tier);
  const note = clampGrantNote(params.note ?? '');
  const active = params.active ?? true;
  const ref = doc(db, ACCESS_GRANTS_COLLECTION, id);
  const docPath = `${ACCESS_GRANTS_COLLECTION}/${id}`;

  try {
    if (params.existingCreatedAtMs) {
      await updateDoc(ref, {
        email,
        tier,
        unlimitedCredits,
        maxCloudHistory,
        note,
        active,
        grantedBy: params.grantedByUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        email,
        tier,
        unlimitedCredits,
        maxCloudHistory,
        note,
        active,
        grantedBy: params.grantedByUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const now = Date.now();
    return {
      id,
      email,
      tier,
      unlimitedCredits,
      maxCloudHistory,
      note,
      active,
      grantedBy: params.grantedByUid,
      createdAtMs: params.existingCreatedAtMs ?? now,
      updatedAtMs: now,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

export async function toggleAccessGrantActive(params: {
  grant: AccessGrantRecord;
  active: boolean;
  grantedByUid: string;
}): Promise<AccessGrantRecord> {
  const ref = doc(db, ACCESS_GRANTS_COLLECTION, params.grant.id);
  const docPath = `${ACCESS_GRANTS_COLLECTION}/${params.grant.id}`;
  try {
    await updateDoc(ref, {
      email: params.grant.email,
      tier: params.grant.tier,
      unlimitedCredits: params.grant.tier === 'unlimited' ? true : params.grant.unlimitedCredits,
      maxCloudHistory: params.grant.maxCloudHistory,
      note: clampGrantNote(params.grant.note),
      active: params.active,
      grantedBy: params.grantedByUid,
      updatedAt: serverTimestamp(),
    });
    return {
      ...params.grant,
      active: params.active,
      grantedBy: params.grantedByUid,
      updatedAtMs: Date.now(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
  }
}

export async function deleteAccessGrant(grantId: string): Promise<void> {
  const docPath = `${ACCESS_GRANTS_COLLECTION}/${grantId}`;
  try {
    await deleteDoc(doc(db, ACCESS_GRANTS_COLLECTION, grantId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, docPath);
  }
}

export async function listAllUpgradeRequestsForOwner(
  maxItems = 50
): Promise<UpgradeRequestRecord[]> {
  try {
    const q = query(
      collection(db, UPGRADE_REQUESTS_COLLECTION),
      limit(Math.max(1, Math.min(100, maxItems)))
    );
    const snap = await getDocs(q);
    const items: UpgradeRequestRecord[] = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        ownerId: String(data.ownerId ?? ''),
        requestedPlan: data.requestedPlan === 'studio' ? 'studio' : 'pro',
        billingCycle: normalizeBillingCycle(data.billingCycle),
        note: String(data.note ?? ''),
        status: data.status === 'reviewed' ? 'reviewed' : 'pending',
        createdAtMs: toTimestampMs(data.createdAt),
      };
    });
    items.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, UPGRADE_REQUESTS_COLLECTION);
  }
}

export async function setUpgradeRequestStatus(
  requestId: string,
  status: 'pending' | 'reviewed'
): Promise<void> {
  const docPath = `${UPGRADE_REQUESTS_COLLECTION}/${requestId}`;
  try {
    await updateDoc(doc(db, UPGRADE_REQUESTS_COLLECTION, requestId), {
      status,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, docPath);
  }
}
