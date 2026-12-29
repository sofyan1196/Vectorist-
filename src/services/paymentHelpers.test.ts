import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeMidtransSignature,
  createMidtransOrderId,
  isSafeMidtransRedirectUrl,
  mapMidtransTransactionStatus,
  resolveCheckoutAmountIdr,
  verifyMidtransSignature,
} from './paymentHelpers';

test('resolveCheckoutAmountIdr enforces server-authoritative plan pricing', () => {
  const proMonthly = resolveCheckoutAmountIdr('pro', 'monthly');
  assert.deepEqual(proMonthly, {
    planId: 'pro',
    billingCycle: 'monthly',
    amountIdr: 49_000,
    itemName: 'Naysoft Pro (Bulanan)',
  });

  const studioAnnual = resolveCheckoutAmountIdr('studio', 'annual');
  assert.equal(studioAnnual?.amountIdr, 1_430_000);

  assert.equal(resolveCheckoutAmountIdr('free', 'monthly'), null);
  assert.equal(resolveCheckoutAmountIdr('enterprise', 'monthly'), null);
  assert.equal(resolveCheckoutAmountIdr('pro', 'lifetime'), null);
});

test('createMidtransOrderId returns unique Midtrans-safe bounded IDs', () => {
  const id1 = createMidtransOrderId('pro', 'user-abc-123', 1735380000000);
  const id2 = createMidtransOrderId('pro', 'user-abc-123', 1735380000000);
  assert.ok(id1.length <= 50);
  assert.match(id1, /^[A-Z0-9-]+$/);
  assert.notEqual(id1, id2);
  assert.ok(id1.startsWith('NSV-PRO-'));
});

test('verifyMidtransSignature accepts valid SHA-512 signature and rejects tampering', () => {
  const base = {
    orderId: 'NSV-PRO-12345678-ABC-DEF',
    statusCode: '200',
    grossAmount: '49000.00',
    serverKey: 'SB-Mid-server-TESTKEY',
  };
  const validSig = computeMidtransSignature(base);
  assert.equal(
    verifyMidtransSignature({ ...base, signatureKey: validSig }),
    true
  );
  assert.equal(
    verifyMidtransSignature({ ...base, signatureKey: validSig.toUpperCase() }),
    true
  );
  assert.equal(
    verifyMidtransSignature({ ...base, grossAmount: '1000.00', signatureKey: validSig }),
    false
  );
  assert.equal(
    verifyMidtransSignature({ ...base, signatureKey: 'deadbeef' }),
    false
  );
  assert.equal(
    verifyMidtransSignature({ ...base, serverKey: '', signatureKey: validSig }),
    false
  );
});

test('mapMidtransTransactionStatus classifies settlement, capture, pending, and failures', () => {
  assert.equal(mapMidtransTransactionStatus('settlement'), 'paid');
  assert.equal(mapMidtransTransactionStatus('capture', 'accept'), 'paid');
  assert.equal(mapMidtransTransactionStatus('capture', 'challenge'), 'pending');
  assert.equal(mapMidtransTransactionStatus('pending'), 'pending');
  assert.equal(mapMidtransTransactionStatus('expire'), 'failed');
  assert.equal(mapMidtransTransactionStatus('cancel'), 'failed');
});

test('isSafeMidtransRedirectUrl only allows HTTPS Midtrans Snap hosts', () => {
  assert.equal(
    isSafeMidtransRedirectUrl('https://app.sandbox.midtrans.com/snap/v4/redirection/abc'),
    true
  );
  assert.equal(
    isSafeMidtransRedirectUrl('https://app.midtrans.com/snap/v4/redirection/abc'),
    true
  );
  assert.equal(
    isSafeMidtransRedirectUrl('http://app.midtrans.com/snap/v4/redirection/abc'),
    false
  );
  assert.equal(
    isSafeMidtransRedirectUrl('https://evil.example.com/snap/pay'),
    false
  );
});
