import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampUpgradeNote,
  clampUsageLabel,
  computeRemainingAfterSpend,
  CREDIT_COSTS,
  formatIdr,
  FREE_STARTER_CREDITS,
  getAnnualSavingsIdr,
  getCloudHistoryLimit,
  getCreditUsagePercent,
  getDisplayMonthlyPrice,
  getPlanDefinition,
  hasEnoughCredits,
  MAX_UPGRADE_NOTE_LENGTH,
  MAX_USAGE_LABEL_LENGTH,
  PLANS,
} from './plans';

test('annual billing applies ~20% savings across paid plans', () => {
  assert.equal(getDisplayMonthlyPrice(PLANS.free, 'annual'), 0);
  assert.equal(getAnnualSavingsIdr(PLANS.free), 0);

  const proMonthlyEq = getDisplayMonthlyPrice(PLANS.pro, 'annual');
  assert.ok(proMonthlyEq < PLANS.pro.monthlyPriceIdr);
  assert.equal(getAnnualSavingsIdr(PLANS.pro), PLANS.pro.monthlyPriceIdr * 12 - PLANS.pro.annualPriceIdr);
  assert.equal(getAnnualSavingsIdr(PLANS.pro), 118_000);

  const studioMonthlyEq = getDisplayMonthlyPrice(PLANS.studio, 'annual');
  assert.ok(studioMonthlyEq < PLANS.studio.monthlyPriceIdr);
  assert.equal(getAnnualSavingsIdr(PLANS.studio), 358_000);
});

test('formatIdr renders Indonesian thousand separators cleanly', () => {
  assert.equal(formatIdr(0), 'Rp0');
  assert.equal(formatIdr(49000), 'Rp49.000');
  assert.equal(formatIdr(1430000), 'Rp1.430.000');
  assert.equal(formatIdr(-500), 'Rp0');
});

test('credit checks and spend math block overdraft and never mutate inputs', () => {
  assert.equal(FREE_STARTER_CREDITS, 10);
  assert.equal(CREDIT_COSTS.ai_analyze, 1);
  assert.equal(CREDIT_COSTS.ml_segment, 1);
  assert.equal(CREDIT_COSTS.ml_upscale, 2);

  assert.equal(hasEnoughCredits(null, 'ai_analyze'), false);
  assert.equal(hasEnoughCredits({ creditsRemaining: 1 }, 'ml_upscale'), false);
  assert.equal(hasEnoughCredits({ creditsRemaining: 2 }, 'ml_upscale'), true);
  assert.equal(hasEnoughCredits({ creditsRemaining: 1 }, 'ai_analyze'), true);

  assert.equal(computeRemainingAfterSpend(1, 'ml_upscale'), null);
  assert.equal(computeRemainingAfterSpend(10, 'ml_upscale'), 8);
  assert.equal(computeRemainingAfterSpend(1, 'ai_analyze'), 0);
  assert.equal(computeRemainingAfterSpend(0, 'ai_analyze'), null);
});

test('getPlanDefinition and cloud history limits fall back safely to free', () => {
  assert.equal(getPlanDefinition('unknown').id, 'free');
  assert.equal(getCloudHistoryLimit('free'), 5);
  assert.equal(getCloudHistoryLimit('pro'), 100);
  assert.equal(getCloudHistoryLimit('studio'), 500);
});

test('label and upgrade note sanitizers enforce strict length bounds', () => {
  const longLabel = 'L'.repeat(MAX_USAGE_LABEL_LENGTH + 30);
  assert.equal(clampUsageLabel(longLabel, 'ai_analyze').length, MAX_USAGE_LABEL_LENGTH);
  assert.equal(clampUsageLabel('   ', 'ml_upscale'), 'Upscale GPU Real-ESRGAN');

  const longNote = 'N'.repeat(MAX_UPGRADE_NOTE_LENGTH + 50);
  assert.equal(clampUpgradeNote(longNote).length, MAX_UPGRADE_NOTE_LENGTH);
});

test('getCreditUsagePercent clamps cleanly between 0 and 100', () => {
  assert.equal(getCreditUsagePercent(null), 0);
  assert.equal(getCreditUsagePercent({ creditsRemaining: 0, creditsLimit: 0 }), 0);
  assert.equal(getCreditUsagePercent({ creditsRemaining: 5, creditsLimit: 10 }), 50);
  assert.equal(getCreditUsagePercent({ creditsRemaining: 99, creditsLimit: 10 }), 100);
  assert.equal(getCreditUsagePercent({ creditsRemaining: -4, creditsLimit: 10 }), 0);
});
