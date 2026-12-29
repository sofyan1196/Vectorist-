export const REFERRAL_BONUS_CREDITS = 5;

const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const REF_CODE_REGEX = /^[A-Z0-9]{6,12}$/;

export function normalizeReferralCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isValidReferralCode(raw: string): boolean {
  return REF_CODE_REGEX.test(normalizeReferralCode(raw));
}

/**
 * Generates a deterministic, readable 8-character referral code derived from a user UID.
 * Same UID always yields the same code without extra collisions or server round-trips.
 */
export function deriveReferralCodeFromUid(uid: string): string {
  const clean = uid.trim() || 'user';
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < clean.length; i++) {
    const c = clean.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  const suffix: string[] = [];
  for (let i = 0; i < 6; i++) {
    const mix = (i % 2 === 0 ? h1 : h2) >>> (Math.floor(i / 2) * 8);
    suffix.push(REF_ALPHABET[mix % REF_ALPHABET.length]);
  }
  return `NY${suffix.join('')}`;
}

export function buildReferralShareUrl(origin: string, code: string): string {
  const cleanCode = normalizeReferralCode(code);
  const safeOrigin = origin.trim().replace(/\/+$/, '');
  if (!safeOrigin || !cleanCode) return '';
  return `${safeOrigin}/?ref=${encodeURIComponent(cleanCode)}`;
}

export function extractRefCodeFromSearch(search: string): string | null {
  try {
    const params = new URLSearchParams(search);
    const raw = params.get('ref');
    if (!raw) return null;
    const normalized = normalizeReferralCode(raw);
    return isValidReferralCode(normalized) ? normalized : null;
  } catch {
    return null;
  }
}
