import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildReferralShareUrl,
  deriveReferralCodeFromUid,
  extractRefCodeFromSearch,
  isValidReferralCode,
  normalizeReferralCode,
} from './referralHelpers';

describe('referralHelpers', () => {
  it('derives deterministic valid 8-char codes prefixed with NY', () => {
    const c1 = deriveReferralCodeFromUid('uid_abc_123');
    const c2 = deriveReferralCodeFromUid('uid_abc_123');
    const c3 = deriveReferralCodeFromUid('uid_xyz_789');
    assert.equal(c1, c2);
    assert.notEqual(c1, c3);
    assert.ok(c1.startsWith('NY'));
    assert.equal(c1.length, 8);
    assert.ok(isValidReferralCode(c1));
  });

  it('normalizes and validates codes cleanly', () => {
    assert.equal(normalizeReferralCode('  ny-ab1234 '), 'NYAB1234');
    assert.equal(isValidReferralCode('ny-ab1234'), true);
    assert.equal(isValidReferralCode('abc'), false);
    assert.equal(isValidReferralCode('TOOLONGCODE123456'), false);
  });

  it('builds share links and extracts ref query safely', () => {
    const url = buildReferralShareUrl('https://naysoft.id/', 'nyab1234');
    assert.equal(url, 'https://naysoft.id/?ref=NYAB1234');
    assert.equal(extractRefCodeFromSearch('?foo=1&ref=ny-ab1234'), 'NYAB1234');
    assert.equal(extractRefCodeFromSearch('?ref=bad'), null);
  });
});
