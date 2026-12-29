import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampGrantMaxHistory,
  clampGrantNote,
  computeGrantDocId,
  defaultHistoryForTier,
  isOwnerAccount,
  isValidEmail,
  MAX_GRANT_NOTE_LENGTH,
  normalizeEmail,
  OWNER_EMAIL,
  resolveEffectiveEntitlement,
  UNLIMITED_HISTORY_LIMIT,
} from './accessGrants';
import type { AccessGrantRecord } from './accessGrants';
import type { UserSubscriptionRecord } from './plans';

const baseSub: UserSubscriptionRecord = {
  ownerId: 'user-123',
  plan: 'free',
  billingCycle: 'monthly',
  status: 'active',
  creditsRemaining: 0,
  creditsLimit: 10,
  periodStartMs: 1000,
  updatedAtMs: 1000,
};

const baseGrant: AccessGrantRecord = {
  id: 'a'.repeat(64),
  email: 'vip@example.com',
  tier: 'unlimited',
  unlimitedCredits: true,
  maxCloudHistory: 9999,
  note: 'Klien VIP',
  active: true,
  grantedBy: 'owner-uid',
  createdAtMs: 1000,
  updatedAtMs: 1000,
};

test('isOwnerAccount requires both exact email and emailVerified === true', () => {
  assert.equal(
    isOwnerAccount({ email: OWNER_EMAIL.toUpperCase(), emailVerified: true }),
    true
  );
  assert.equal(
    isOwnerAccount({ email: OWNER_EMAIL, emailVerified: false }),
    false
  );
  assert.equal(
    isOwnerAccount({ email: 'other@example.com', emailVerified: true }),
    false
  );
  assert.equal(isOwnerAccount(null), false);
});

test('normalizeEmail and isValidEmail validate properly and reject junk', () => {
  assert.equal(normalizeEmail('  User@Example.COM  '), 'user@example.com');
  assert.equal(isValidEmail('user@example.com'), true);
  assert.equal(isValidEmail('not-an-email'), false);
  assert.equal(isValidEmail('a@b'), false);
  assert.equal(isValidEmail(`${'a'.repeat(120)}@example.com`), false);
});

test('computeGrantDocId produces deterministic Firestore-safe SHA-256 hex IDs', async () => {
  const id1 = await computeGrantDocId('VIP@Example.com ');
  const id2 = await computeGrantDocId('vip@example.com');
  const id3 = await computeGrantDocId('other@example.com');
  assert.equal(id1, id2);
  assert.notEqual(id1, id3);
  assert.match(id1, /^[a-f0-9]{64}$/);
});

test('resolveEffectiveEntitlement prioritizes owner, then active grant, then subscription', () => {
  const ownerEnt = resolveEffectiveEntitlement({
    subscription: baseSub,
    activeGrant: null,
    isOwner: true,
  });
  assert.equal(ownerEnt.isUnlimited, true);
  assert.equal(ownerEnt.isOwner, true);
  assert.equal(ownerEnt.source, 'owner');
  assert.equal(ownerEnt.maxCloudHistory, UNLIMITED_HISTORY_LIMIT);

  const vipEnt = resolveEffectiveEntitlement({
    subscription: baseSub,
    activeGrant: baseGrant,
    isOwner: false,
  });
  assert.equal(vipEnt.isUnlimited, true);
  assert.equal(vipEnt.isOwner, false);
  assert.equal(vipEnt.source, 'grant');

  const proGrantEnt = resolveEffectiveEntitlement({
    subscription: baseSub,
    activeGrant: {
      ...baseGrant,
      tier: 'pro',
      unlimitedCredits: false,
      maxCloudHistory: 50,
    },
    isOwner: false,
  });
  assert.equal(proGrantEnt.isUnlimited, false);
  assert.equal(proGrantEnt.plan, 'pro');
  assert.equal(proGrantEnt.maxCloudHistory, 100);

  const revokedEnt = resolveEffectiveEntitlement({
    subscription: baseSub,
    activeGrant: { ...baseGrant, active: false },
    isOwner: false,
  });
  assert.equal(revokedEnt.isUnlimited, false);
  assert.equal(revokedEnt.source, 'subscription');
  assert.equal(revokedEnt.plan, 'free');
});

test('clampGrantNote and clampGrantMaxHistory enforce strict bounds', () => {
  assert.equal(clampGrantNote('a'.repeat(400)).length, MAX_GRANT_NOTE_LENGTH);
  assert.equal(clampGrantMaxHistory(1, 'pro'), 5);
  assert.equal(clampGrantMaxHistory(999999, 'unlimited'), 10000);
  assert.equal(clampGrantMaxHistory(NaN, 'studio'), defaultHistoryForTier('studio'));
});
