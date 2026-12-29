import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  BillingCycle,
  clampUpgradeNote,
  clampUsageLabel,
  computeRemainingAfterSpend,
  CREDIT_COSTS,
  CreditAction,
  CreditUsageEventRecord,
  FREE_STARTER_CREDITS,
  PlanId,
  UpgradeRequestRecord,
  UserSubscriptionRecord,
} from './plans';

const SUBSCRIPTIONS_COLLECTION = 'subscriptions';
const USAGE_EVENTS_COLLECTION = 'usage_events';
const UPGRADE_REQUESTS_COLLECTION = 'upgrade_requests';

function toTimestampMs(val: unknown): number {
  if (val && typeof val === 'object' && 'toMillis' in val) {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

function normalizePlanId(raw: unknown): PlanId {
  if (raw === 'pro' || raw === 'studio') return raw;
  return 'free';
}

function normalizeBillingCycle(raw: unknown): BillingCycle {
  return raw === 'annual' ? 'annual' : 'monthly';
}

function normalizeCreditAction(raw: unknown): CreditAction {
  if (
    raw === 'ml_segment' ||
    raw === 'ml_upscale' ||
    raw === 'ml_remove_bg' ||
    raw === 'ml_restore_face' ||
    raw === 'ml_scribble' ||
    raw === 'ml_image_to_3d'
  ) {
    return raw;
  }
  return 'ai_analyze';
}

/**
 * Loads the signed-in user's subscription record.
 * Creates a Free starter subscription (10 credits) if none exists yet.
 */
export async function ensureUserSubscription(
  uid: string
): Promise<UserSubscriptionRecord> {
  const ref = doc(db, SUBSCRIPTIONS_COLLECTION, uid);
  const docPath = `${SUBSCRIPTIONS_COLLECTION}/${uid}`;
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as Record<string, unknown>;
      return {
        ownerId: String(data.ownerId ?? uid),
        plan: normalizePlanId(data.plan),
        billingCycle: normalizeBillingCycle(data.billingCycle),
        status: data.status === 'cancelled' ? 'cancelled' : 'active',
        creditsRemaining: Math.max(0, Math.floor(Number(data.creditsRemaining ?? 0))),
        creditsLimit: Math.max(0, Math.floor(Number(data.creditsLimit ?? FREE_STARTER_CREDITS))),
        periodStartMs: toTimestampMs(data.periodStart),
        updatedAtMs: toTimestampMs(data.updatedAt),
      };
    }

    await setDoc(ref, {
      ownerId: uid,
      plan: 'free',
      billingCycle: 'monthly',
      status: 'active',
      creditsRemaining: FREE_STARTER_CREDITS,
      creditsLimit: FREE_STARTER_CREDITS,
      periodStart: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = Date.now();
    return {
      ownerId: uid,
      plan: 'free',
      billingCycle: 'monthly',
      status: 'active',
      creditsRemaining: FREE_STARTER_CREDITS,
      creditsLimit: FREE_STARTER_CREDITS,
      periodStartMs: now,
      updatedAtMs: now,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

export async function listUsageEvents(
  ownerId: string,
  maxItems = 20
): Promise<CreditUsageEventRecord[]> {
  try {
    const q = query(
      collection(db, USAGE_EVENTS_COLLECTION),
      where('ownerId', '==', ownerId),
      limit(Math.max(1, Math.min(50, maxItems)))
    );
    const snap = await getDocs(q);
    const items: CreditUsageEventRecord[] = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        ownerId: String(data.ownerId ?? ownerId),
        action: normalizeCreditAction(data.action),
        cost: Math.max(1, Math.floor(Number(data.cost ?? 1))),
        label: String(data.label ?? ''),
        createdAtMs: toTimestampMs(data.createdAt),
      };
    });
    items.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, USAGE_EVENTS_COLLECTION);
  }
}

/**
 * Atomically decrements the user's remaining credits and appends an immutable usage ledger entry.
 */
export async function consumeUserCredit(params: {
  subscription: UserSubscriptionRecord;
  action: CreditAction;
  label?: string;
}): Promise<{
  subscription: UserSubscriptionRecord;
  event: CreditUsageEventRecord;
} | null> {
  const { subscription, action } = params;
  const nextRemaining = computeRemainingAfterSpend(subscription.creditsRemaining, action);
  if (nextRemaining === null) return null;

  const cost = CREDIT_COSTS[action];
  const cleanLabel = clampUsageLabel(params.label ?? '', action);
  const subRef = doc(db, SUBSCRIPTIONS_COLLECTION, subscription.ownerId);
  const eventRef = doc(collection(db, USAGE_EVENTS_COLLECTION));
  const docPath = `${SUBSCRIPTIONS_COLLECTION}/${subscription.ownerId}`;

  try {
    const batch = writeBatch(db);
    batch.update(subRef, {
      creditsRemaining: nextRemaining,
      updatedAt: serverTimestamp(),
    });
    batch.set(eventRef, {
      ownerId: subscription.ownerId,
      action,
      cost,
      label: cleanLabel,
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    const now = Date.now();
    return {
      subscription: {
        ...subscription,
        creditsRemaining: nextRemaining,
        updatedAtMs: now,
      },
      event: {
        id: eventRef.id,
        ownerId: subscription.ownerId,
        action,
        cost,
        label: cleanLabel,
        createdAtMs: now,
      },
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, docPath);
  }
}

export async function listUpgradeRequests(
  ownerId: string,
  maxItems = 10
): Promise<UpgradeRequestRecord[]> {
  try {
    const q = query(
      collection(db, UPGRADE_REQUESTS_COLLECTION),
      where('ownerId', '==', ownerId),
      limit(Math.max(1, Math.min(20, maxItems)))
    );
    const snap = await getDocs(q);
    const items: UpgradeRequestRecord[] = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        ownerId: String(data.ownerId ?? ownerId),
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

export async function submitUpgradeRequest(params: {
  ownerId: string;
  requestedPlan: 'pro' | 'studio';
  billingCycle: BillingCycle;
  note?: string;
}): Promise<UpgradeRequestRecord> {
  const cleanNote = clampUpgradeNote(params.note ?? '');
  try {
    const ref = await addDoc(collection(db, UPGRADE_REQUESTS_COLLECTION), {
      ownerId: params.ownerId,
      requestedPlan: params.requestedPlan,
      billingCycle: params.billingCycle,
      note: cleanNote,
      status: 'pending',
      createdAt: serverTimestamp(),
    });
    return {
      id: ref.id,
      ownerId: params.ownerId,
      requestedPlan: params.requestedPlan,
      billingCycle: params.billingCycle,
      note: cleanNote,
      status: 'pending',
      createdAtMs: Date.now(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, UPGRADE_REQUESTS_COLLECTION);
  }
}
