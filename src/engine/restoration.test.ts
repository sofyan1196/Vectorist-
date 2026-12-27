import test from 'node:test';
import assert from 'node:assert/strict';
import { detectRasterDegradation } from './preprocess';
import {
  applyRestorationMode,
  applyStrongRestorationPreset,
} from './restorationSettings';
import { DEFAULT_CONFIG, VectorizerConfig } from './types';

/** Anti-aliased disc on white, optionally with a ripple that fades away from the edge. */
function disc(size: number, ripple: number): Uint8ClampedArray {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2) - size / 3;
      const cover = Math.max(0, Math.min(1, 0.5 - d));
      const noise = Math.abs(d) < 8 && (x + y) % 2 === 0 ? ripple : 0;
      const i = (y * size + x) * 4;
      data.set(
        [255 - cover * 235 - noise, 255 - cover * 225 - noise, 255 - cover * 195 - noise, 255],
        i
      );
    }
  }
  return data;
}

const clone = (): VectorizerConfig => JSON.parse(JSON.stringify(DEFAULT_CONFIG));

test('clean anti-aliased art does not suggest restoration, small or large', () => {
  for (const size of [120, 320, 900]) {
    const report = detectRasterDegradation(disc(size, 0), size, size);
    assert.equal(report.shouldSuggestRestoration, false, `size ${size}`);
    assert.equal(report.recommendedMode, 'off');
  }
});

test('ripple around edges suggests light restoration only', () => {
  const report = detectRasterDegradation(disc(320, 12), 320, 320);
  assert.equal(report.hasBlockNoise, true);
  assert.equal(report.recommendedMode, 'light');
});

test('turning restoration off restores every preset value', () => {
  const start = clone();
  for (const mode of ['off', 'light'] as const) {
    const back = applyRestorationMode(applyStrongRestorationPreset(start), mode);
    const expected = clone();
    expected.processing.restoration_mode = mode;
    assert.deepEqual(JSON.parse(JSON.stringify(back)), expected);
  }
});

test('pressing the preset twice still remembers the original values', () => {
  const twice = applyStrongRestorationPreset(applyStrongRestorationPreset(clone()));
  const back = applyRestorationMode(twice, 'off');
  assert.equal(back.curve_error_tolerance, DEFAULT_CONFIG.curve_error_tolerance);
});

test('values edited by hand after the preset are kept', () => {
  const preset = applyStrongRestorationPreset(clone());
  preset.processing.palette_tolerance = 50;
  const back = applyRestorationMode(preset, 'off');
  assert.equal(back.processing.palette_tolerance, 50);
  assert.equal(back.curve_error_tolerance, DEFAULT_CONFIG.curve_error_tolerance);
});
