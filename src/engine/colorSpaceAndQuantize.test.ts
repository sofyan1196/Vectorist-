import assert from 'node:assert/strict';
import test from 'node:test';
import {
  OKLAB_LEGACY_DISTANCE_SCALE,
  oklabColorDistance,
  oklabDeltaE,
  rgbaToOklab,
  toleranceToOklabDeltaE,
} from './colorSpace';
import {
  isBlendBetweenCentroids,
  medianCut,
  segmentImageColors,
  type RgbaColor,
} from './quantize';
import type { PaletteRule } from './types';

function bucket(
  r: number,
  g: number,
  b: number,
  a: number,
  count: number
) {
  return {
    r,
    g,
    b,
    a,
    count,
    rawPixels: count,
    coreCount: count,
    deepCoreCount: count,
    coherentCount: count,
    aaTransitionCount: 0,
  };
}

test('oklabDeltaE returns standard unscaled perceptual distance and keeps oklabColorDistance backward-compatible', () => {
  const black: RgbaColor = { r: 0, g: 0, b: 0, a: 255 };
  const white: RgbaColor = { r: 255, g: 255, b: 255, a: 255 };
  const red: RgbaColor = { r: 220, g: 40, b: 40, a: 255 };
  const redHalfAlpha: RgbaColor = { r: 220, g: 40, b: 40, a: 128 };

  assert.equal(oklabDeltaE(red, red), 0);
  assert.ok(Math.abs(oklabDeltaE(black, white) - 1) < 1e-3);
  assert.equal(oklabDeltaE(red, white), oklabDeltaE(white, red));

  // Without includeAlpha, identical RGB with different alpha has ΔE = 0
  assert.equal(oklabDeltaE(red, redHalfAlpha, false), 0);
  const expectedAlphaDe = (255 - 128) / 255;
  assert.ok(
    Math.abs(oklabDeltaE(red, redHalfAlpha, true) - expectedAlphaDe) < 1e-6
  );

  // Neutral grays have zero chroma diff, so legacy oklabColorDistance === oklabDeltaE * OKLAB_LEGACY_DISTANCE_SCALE
  assert.ok(
    Math.abs(
      oklabColorDistance(black, white) -
        oklabDeltaE(black, white, true) * OKLAB_LEGACY_DISTANCE_SCALE
    ) < 1e-6
  );

  // Chromatic colors verify legacy 1.35× chroma weighting and 265× scale
  const c1: RgbaColor = { r: 200, g: 80, b: 60, a: 255 };
  const c2: RgbaColor = { r: 60, g: 160, b: 120, a: 200 };
  const o1 = rgbaToOklab(c1);
  const o2 = rgbaToOklab(c2);
  const dL = o1.L - o2.L;
  const dA = o1.a - o2.a;
  const dB = o1.b - o2.b;
  const dAlpha = (c1.a - c2.a) / 255;
  const expectedLegacy =
    Math.sqrt(dL * dL + 1.35 * dA * dA + 1.35 * dB * dB + dAlpha * dAlpha) *
    OKLAB_LEGACY_DISTANCE_SCALE;
  assert.ok(Math.abs(oklabColorDistance(c1, c2) - expectedLegacy) < 1e-6);

  assert.ok(
    Math.abs(
      toleranceToOklabDeltaE(22) - 22 / OKLAB_LEGACY_DISTANCE_SCALE
    ) < 1e-9
  );
  assert.equal(toleranceToOklabDeltaE(-5), 0);
});

test('medianCut with oklab splits perceptually and weights centroid RGB by alpha', () => {
  // Two clusters clearly separated in OKLab lightness (dark vs light) plus two distinct hues
  const buckets = [
    bucket(18, 22, 30, 255, 50),
    bucket(24, 28, 36, 255, 50),
    bucket(245, 240, 225, 255, 50), // warm cream
    bucket(255, 255, 255, 255, 50), // pure white
    bucket(210, 40, 40, 255, 50),
    bucket(40, 175, 95, 255, 50),
  ];

  const oklabCenters = medianCut(buckets, 4, 'oklab');
  assert.equal(oklabCenters.length, 4);
  // Every resulting centroid must be well-formed finite 0..255 RGBA
  for (const c of oklabCenters) {
    assert.ok(c.r >= 0 && c.r <= 255 && c.g >= 0 && c.g <= 255 && c.b >= 0 && c.b <= 255);
    assert.ok(c.a >= 0 && c.a <= 255);
  }
  // Dark cluster, red cluster, green cluster, and light cluster should all stay separated
  assert.ok(oklabCenters.some((c) => c.r < 40 && c.g < 40 && c.b < 45));
  assert.ok(oklabCenters.some((c) => c.r > 180 && c.g < 80));
  assert.ok(oklabCenters.some((c) => c.g > 140 && c.r < 80));
  assert.ok(oklabCenters.some((c) => c.r > 235 && c.g > 230));

  // Premultiplied alpha weighting in averageBucket prevents low-alpha white matte bleed
  const matted = [
    bucket(220, 20, 30, 255, 100),
    bucket(255, 255, 255, 16, 100),
  ];
  const avg = medianCut(matted, 1, 'oklab')[0];
  assert.ok(
    avg.r >= 218 && avg.g <= 40 && avg.b <= 50,
    `Expected low-alpha white matte not to bleach red centroid, got rgb(${avg.r},${avg.g},${avg.b})`
  );
});

test('isBlendBetweenCentroids with oklab uses perceptual projection and OKLab L monotonicity', () => {
  const red: RgbaColor = { r: 220, g: 30, b: 30, a: 255 };
  const white: RgbaColor = { r: 255, g: 255, b: 255, a: 255 };

  // Compute exact OKLab midpoint between red and white (converted back to nearby sRGB approximation)
  const midBlend: RgbaColor = { r: 240, g: 165, b: 165, a: 255 };
  assert.equal(
    isBlendBetweenCentroids(midBlend, [red, white], 40, true, 'oklab'),
    true
  );

  // Dark outline between red and white fails monotonic OKLab L guard
  const darkOutline: RgbaColor = { r: 15, g: 15, b: 20, a: 255 };
  assert.equal(
    isBlendBetweenCentroids(darkOutline, [red, white], 80, true, 'oklab'),
    false
  );

  // Unrelated vivid green is far off the red-white OKLab segment
  const green: RgbaColor = { r: 20, g: 210, b: 60, a: 255 };
  assert.equal(
    isBlendBetweenCentroids(green, [red, white], 40, false, 'oklab'),
    false
  );
});

test('segmentImageColors oklab applies palette rules in OKLab space and keeps cream distinct from white', () => {
  const w = 64;
  const h = 32;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      if (x < 32) {
        data[idx] = 255;
        data[idx + 1] = 255;
        data[idx + 2] = 255;
      } else {
        data[idx] = 245;
        data[idx + 1] = 240;
        data[idx + 2] = 225;
      }
      data[idx + 3] = 255;
    }
  }

  // Without rules, pure white (#FFFFFF) and cream (#F5F0E1) stay separated at tol=10 in both spaces
  const sep = segmentImageColors(data, w, h, 0, [], 10, 1, 'oklab', false);
  assert.equal(sep.palette.length, 2);

  // Palette transparent rule matching cream in OKLab space removes the cream region cleanly
  const rules: PaletteRule[] = [
    {
      id: 'rule-cream-transparent',
      sourceHex: '#F3EEE0FF',
      targetHex: '#00000000',
      action: 'transparent',
      locked: false,
    },
  ];
  const distOk = oklabColorDistance(
    { r: 245, g: 240, b: 225, a: 255 },
    { r: 243, g: 238, b: 224, a: 255 }
  );
  assert.ok(distOk <= 10, `Expected rule color within OKLab tol=10, got ${distOk}`);

  const removed = segmentImageColors(data, w, h, 0, rules, 10, 1, 'oklab', false);
  assert.equal(removed.palette.length, 1);
  assert.equal(removed.palette[0].hex, '#FFFFFFFF');
});

test('A-05 safeguard: transparent PNG low-alpha drop-shadow halo produces zero phantom bleed in both color spaces', () => {
  const w = 128;
  const h = 128;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const inCore = x >= 36 && x < 92 && y >= 36 && y < 92;
      if (inCore) {
        data[idx] = 15;
        data[idx + 1] = 23;
        data[idx + 2] = 42;
        data[idx + 3] = 255;
      } else {
        const dist = Math.hypot(
          Math.max(0, 36 - x, x - 91),
          Math.max(0, 36 - y, y - 91)
        );
        if (dist > 0 && dist <= 12) {
          data[idx] = 240;
          data[idx + 1] = 240;
          data[idx + 2] = 245;
          data[idx + 3] = Math.round((1 - dist / 12) * 105);
        }
      }
    }
  }

  for (const cs of ['redmean', 'oklab'] as const) {
    const seg = segmentImageColors(data, w, h, 0, [], 22, 1, cs, false);
    assert.equal(seg.palette.length, 1, `${cs}: expected only core logo color`);
    assert.equal(seg.palette[0].hex, '#0F172AFF');
    for (let i = 0; i < w * h; i++) {
      if (data[i * 4 + 3] < 124) {
        assert.equal(seg.labelMap[i], -1, `${cs}: low-alpha halo pixel must remain unassigned`);
      }
    }
  }
});
