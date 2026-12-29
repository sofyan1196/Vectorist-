import {
  collection,
  doc,
  getDoc,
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
  deriveReferralCodeFromUid,
  isValidReferralCode,
  normalizeReferralCode,
  REFERRAL_BONUS_CREDITS,
} from './referralHelpers';

export interface ReferralClaimRecord {
  id: string;
  referredUid: string;
  referrerUid: string;
  code: string;
  bonusCredits: number;
  status: 'pending' | 'credited';
  createdAtMs: number;
}

const CODES_COLLECTION = 'referral_codes';
const REFERRALS_COLLECTION = 'referrals';

function toTimestampMs(val: unknown): number {
  if (val && typeof val === 'object' && 'toMillis' in val) {
    return (val as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

export async function ensureMyReferralCode(uid: string): Promise<string> {
  const code = deriveReferralCodeFromUid(uid);
  const ref = doc(db, CODES_COLLECTION, code);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      return code;
    }
    await setDoc(ref, {
      ownerId: uid,
      code,
      createdAt: serverTimestamp(),
    });
    return code;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${CODES_COLLECTION}/${code}`);
  }
}

export async function getMyReferralSummary(uid: string): Promise<{
  code: string;
  invitedCount: number;
  creditedBonus: number;
  myClaim: ReferralClaimRecord | null;
}> {
  const code = await ensureMyReferralCode(uid);
  try {
    const invitedQuery = query(
      collection(db, REFERRALS_COLLECTION),
      where('referrerUid', '==', uid),
      limit(50)
    );
    const invitedSnap = await getDocs(invitedQuery);
    let creditedBonus = 0;
    for (const d of invitedSnap.docs) {
      const data = d.data() as Record<string, unknown>;
      if (data.status === 'credited') {
        creditedBonus += Math.max(0, Math.floor(Number(data.bonusCredits ?? REFERRAL_BONUS_CREDITS)));
      }
    }

    const claimRef = doc(db, REFERRALS_COLLECTION, uid);
    const claimSnap = await getDoc(claimRef);
    const myClaim: ReferralClaimRecord | null = claimSnap.exists()
      ? {
          id: claimSnap.id,
          referredUid: String(claimSnap.data().referredUid ?? uid),
          referrerUid: String(claimSnap.data().referrerUid ?? ''),
          code: String(claimSnap.data().code ?? ''),
          bonusCredits: Math.max(
            0,
            Math.floor(Number(claimSnap.data().bonusCredits ?? REFERRAL_BONUS_CREDITS))
          ),
          status: claimSnap.data().status === 'credited' ? 'credited' : 'pending',
          createdAtMs: toTimestampMs(claimSnap.data().createdAt),
        }
      : null;

    return {
      code,
      invitedCount: invitedSnap.size,
      creditedBonus,
      myClaim,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, REFERRALS_COLLECTION);
  }
}

export async function claimReferralCode(
  referredUid: string,
  rawCode: string
): Promise<{ ok: true; claim: ReferralClaimRecord } | { ok: false; message: string }> {
  const normalized = normalizeReferralCode(rawCode);
  if (!isValidReferralCode(normalized)) {
    return { ok: false, message: 'Format kode referral tidak valid (6–12 huruf/angka).' };
  }

  try {
    const existingRef = doc(db, REFERRALS_COLLECTION, referredUid);
    const existingSnap = await getDoc(existingRef);
    if (existingSnap.exists()) {
      return { ok: false, message: 'Akun ini sudah pernah memakai kode referral.' };
    }

    const codeRef = doc(db, CODES_COLLECTION, normalized);
    const codeSnap = await getDoc(codeRef);
    if (!codeSnap.exists()) {
      return { ok: false, message: 'Kode referral tidak ditemukan.' };
    }

    const referrerUid = String(codeSnap.data().ownerId ?? '');
    if (!referrerUid || referrerUid === referredUid) {
      return { ok: false, message: 'Anda tidak dapat memakai kode referral sendiri.' };
    }

    await setDoc(existingRef, {
      referredUid,
      referrerUid,
      code: normalized,
      bonusCredits: REFERRAL_BONUS_CREDITS,
      status: 'pending',
      createdAt: serverTimestamp(),
    });

    return {
      ok: true,
      claim: {
        id: referredUid,
        referredUid,
        referrerUid,
        code: normalized,
        bonusCredits: REFERRAL_BONUS_CREDITS,
        status: 'pending',
        createdAtMs: Date.now(),
      },
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${REFERRALS_COLLECTION}/${referredUid}`);
  }
}

export async function listAllReferralsForOwner(
  maxItems = 50
): Promise<ReferralClaimRecord[]> {
  try {
    const q = query(
      collection(db, REFERRALS_COLLECTION),
      limit(Math.max(1, Math.min(100, maxItems)))
    );
    const snap = await getDocs(q);
    const list: ReferralClaimRecord[] = snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        id: d.id,
        referredUid: String(data.referredUid ?? d.id),
        referrerUid: String(data.referrerUid ?? ''),
        code: String(data.code ?? ''),
        bonusCredits: Math.max(
          0,
          Math.floor(Number(data.bonusCredits ?? REFERRAL_BONUS_CREDITS))
        ),
        status: data.status === 'credited' ? 'credited' : 'pending',
        createdAtMs: toTimestampMs(data.createdAt),
      };
    });
    list.sort((a, b) => b.createdAtMs - a.createdAtMs);
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, REFERRALS_COLLECTION);
  }
}

export async function setReferralStatusForOwner(
  referredUid: string,
  status: 'pending' | 'credited'
): Promise<void> {
  const ref = doc(db, REFERRALS_COLLECTION, referredUid);
  try {
    await updateDoc(ref, { status });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${REFERRALS_COLLECTION}/${referredUid}`);
  }
}
