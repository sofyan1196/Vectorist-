import crypto from 'crypto';
import { BillingCycle, PLANS } from './plans.ts';

export type PaidPlanId = 'pro' | 'studio';
export type PaymentState = 'paid' | 'pending' | 'failed';

export interface BillingGatewayStatus {
  configured: boolean;
  provider: 'midtrans';
  mode: 'sandbox' | 'production' | null;
}

/**
 * Looks up the authoritative IDR checkout amount strictly on the server.
 * Never trusts client-supplied amounts.
 */
export function resolveCheckoutAmountIdr(
  planId: unknown,
  billingCycle: unknown
): { planId: PaidPlanId; billingCycle: BillingCycle; amountIdr: number; itemName: string } | null {
  if (planId !== 'pro' && planId !== 'studio') return null;
  if (billingCycle !== 'monthly' && billingCycle !== 'annual') return null;

  const plan = PLANS[planId];
  const amountIdr =
    billingCycle === 'annual' ? plan.annualPriceIdr : plan.monthlyPriceIdr;
  const periodLabel = billingCycle === 'annual' ? 'Tahunan' : 'Bulanan';
  return {
    planId,
    billingCycle,
    amountIdr,
    itemName: `Naysoft ${plan.name} (${periodLabel})`,
  };
}

/**
 * Produces a bounded Midtrans-safe order ID (<= 50 chars, alphanumeric + hyphens).
 */
export function createMidtransOrderId(
  planId: PaidPlanId,
  uid: string,
  nowMs: number = Date.now()
): string {
  const uidDigest = crypto
    .createHash('sha256')
    .update(uid)
    .digest('hex')
    .slice(0, 8)
    .toUpperCase();
  const planCode = planId === 'studio' ? 'STD' : 'PRO';
  const ts = Math.max(0, Math.floor(nowMs)).toString(36).toUpperCase();
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `NSV-${planCode}-${uidDigest}-${ts}-${rand}`.slice(0, 50);
}

/**
 * Computes Midtrans SHA-512 webhook signature:
 * sha512(order_id + status_code + gross_amount + serverKey)
 */
export function computeMidtransSignature(params: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  serverKey: string;
}): string {
  const payload = `${params.orderId}${params.statusCode}${params.grossAmount}${params.serverKey}`;
  return crypto.createHash('sha512').update(payload).digest('hex');
}

/**
 * Verifies Midtrans webhook signature using constant-time comparison.
 */
export function verifyMidtransSignature(params: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  signatureKey: string;
  serverKey: string;
}): boolean {
  if (
    !params.orderId ||
    !params.statusCode ||
    !params.grossAmount ||
    !params.signatureKey ||
    !params.serverKey
  ) {
    return false;
  }
  const expected = computeMidtransSignature(params);
  const actual = params.signatureKey.trim().toLowerCase();
  if (expected.length !== actual.length) return false;
  try {
    return crypto.timingSafeEqual(
      Buffer.from(expected, 'utf8'),
      Buffer.from(actual, 'utf8')
    );
  } catch {
    return false;
  }
}

export function mapMidtransTransactionStatus(
  transactionStatus: unknown,
  fraudStatus?: unknown
): PaymentState {
  const status = typeof transactionStatus === 'string' ? transactionStatus.toLowerCase() : '';
  const fraud = typeof fraudStatus === 'string' ? fraudStatus.toLowerCase() : '';

  if (status === 'settlement') return 'paid';
  if (status === 'capture') {
    return fraud === 'accept' || fraud === '' ? 'paid' : 'pending';
  }
  if (status === 'pending' || status === 'authorize') return 'pending';
  return 'failed';
}

export function getMidtransSnapEndpoint(isProduction: boolean): string {
  return isProduction
    ? 'https://app.midtrans.com/snap/v1/transactions'
    : 'https://app.sandbox.midtrans.com/snap/v1/transactions';
}

/**
 * Validates that a returned checkout redirect URL uses HTTPS on an expected Midtrans domain.
 */
export function isSafeMidtransRedirectUrl(rawUrl: unknown): rawUrl is string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    return (
      parsed.hostname === 'app.midtrans.com' ||
      parsed.hostname === 'app.sandbox.midtrans.com'
    );
  } catch {
    return false;
  }
}
