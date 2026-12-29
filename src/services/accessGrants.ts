import { getCloudHistoryLimit, PlanId, UserSubscriptionRecord } from './plans';

export const OWNER_EMAIL = 'sofyanandreas1234@gmail.com';
export const MAX_GRANT_EMAIL_LENGTH = 120;
export const MAX_GRANT_NOTE_LENGTH = 240;
export const MIN_GRANT_HISTORY = 5;
export const MAX_GRANT_HISTORY = 10000;
export const UNLIMITED_HISTORY_LIMIT = 9999;

export type GrantTier = 'unlimited' | 'studio' | 'pro';

export interface AccessGrantRecord {
  id: string;
  email: string;
  tier: GrantTier;
  unlimitedCredits: boolean;
  maxCloudHistory: number;
  note: string;
  active: boolean;
  grantedBy: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface EffectiveEntitlement {
  plan: PlanId;
  isUnlimited: boolean;
  isOwner: boolean;
  source: 'owner' | 'grant' | 'subscription';
  badgeLabel: string | null;
  maxCloudHistory: number;
  grant: AccessGrantRecord | null;
}

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export function normalizeEmail(raw: string | null | undefined): string {
  return (raw ?? '').trim().toLowerCase();
}

export function isValidEmail(raw: string): boolean {
  const email = normalizeEmail(raw);
  return (
    email.length >= 3 &&
    email.length <= MAX_GRANT_EMAIL_LENGTH &&
    EMAIL_PATTERN.test(email)
  );
}

export function isOwnerAccount(
  user: { email?: string | null; emailVerified?: boolean | null } | null | undefined
): boolean {
  if (!user || user.emailVerified !== true) return false;
  return normalizeEmail(user.email) === OWNER_EMAIL;
}

export function clampGrantNote(raw: string): string {
  return raw.replace(/\r\n/g, '\n').trim().slice(0, MAX_GRANT_NOTE_LENGTH);
}

export function defaultHistoryForTier(tier: GrantTier): number {
  if (tier === 'unlimited') return UNLIMITED_HISTORY_LIMIT;
  if (tier === 'studio') return 500;
  return 100;
}

export function clampGrantMaxHistory(raw: number, tier: GrantTier): number {
  const fallback = defaultHistoryForTier(tier);
  if (!Number.isFinite(raw)) return fallback;
  return Math.max(MIN_GRANT_HISTORY, Math.min(MAX_GRANT_HISTORY, Math.floor(raw)));
}

/**
 * Computes a deterministic, Firestore-safe 64-char lowercase hex document ID
 * from a normalized email so raw email addresses never appear in document IDs.
 */
export async function computeGrantDocId(rawEmail: string): Promise<string> {
  const normalized = normalizeEmail(rawEmail);
  const encoder = new TextEncoder();
  const data = encoder.encode(`nsv-grant:${normalized}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export function resolveEffectiveEntitlement(params: {
  subscription: UserSubscriptionRecord | null;
  activeGrant: AccessGrantRecord | null;
  isOwner: boolean;
}): EffectiveEntitlement {
  const { subscription, activeGrant, isOwner } = params;

  if (isOwner) {
    return {
      plan: 'studio',
      isUnlimited: true,
      isOwner: true,
      source: 'owner',
      badgeLabel: 'Pemilik · Unlimited',
      maxCloudHistory: UNLIMITED_HISTORY_LIMIT,
      grant: activeGrant,
    };
  }

  if (activeGrant && activeGrant.active) {
    if (activeGrant.tier === 'unlimited' || activeGrant.unlimitedCredits) {
      return {
        plan: 'studio',
        isUnlimited: true,
        isOwner: false,
        source: 'grant',
        badgeLabel: 'Akses VIP Unlimited',
        maxCloudHistory: Math.max(
          defaultHistoryForTier('unlimited'),
          activeGrant.maxCloudHistory
        ),
        grant: activeGrant,
      };
    }

    const grantedPlan: PlanId = activeGrant.tier === 'studio' ? 'studio' : 'pro';
    return {
      plan: grantedPlan,
      isUnlimited: false,
      isOwner: false,
      source: 'grant',
      badgeLabel: grantedPlan === 'studio' ? 'Akses Grant Studio' : 'Akses Grant Pro',
      maxCloudHistory: Math.max(
        getCloudHistoryLimit(grantedPlan),
        activeGrant.maxCloudHistory
      ),
      grant: activeGrant,
    };
  }

  const plan = subscription?.plan ?? 'free';
  return {
    plan,
    isUnlimited: false,
    isOwner: false,
    source: 'subscription',
    badgeLabel: null,
    maxCloudHistory: getCloudHistoryLimit(plan),
    grant: null,
  };
}
