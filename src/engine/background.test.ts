import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createVectorDocumentFromResult,
  serializeDocumentToSvg,
} from '../editor/VectorDocument';
import { EMPTY_BACKGROUND, toggleBackgroundAt } from './background';
import { DEFAULT_CONFIG, VectorizerConfig } from './types';
import { vectorizeImageData } from './vectorizer';

// White canvas, red square with a white centre
function sample() {
  const size = 80;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  for (let y = 20; y < 60; y++) {
    for (let x = 20; x < 60; x++) {
      if (x >= 32 && x < 48 && y >= 32 && y < 48) continue;
      data.set([200, 0, 0, 255], (y * size + x) * 4);
    }
  }
  return vectorizeImageData(data, size, size, DEFAULT_CONFIG);
}

const withBackground = (background: VectorizerConfig['background']) => ({
  ...DEFAULT_CONFIG,
  background,
});

test('removing the background keeps the inner white area', () => {
  const doc = createVectorDocumentFromResult(sample(), withBackground({ ...EMPTY_BACKGROUND, remove: true }));
  assert.deepEqual(doc.layers.map((l) => l.visible).sort(), [false, true, true]);
  assert.ok(!doc.gapFillers.some((g) => g.segments.some((s) => s.p0.x < 1)));
});

test('clicking a shape flips it, clicking again restores it', () => {
  const doc = createVectorDocumentFromResult(sample(), DEFAULT_CONFIG);
  const centre = { x: 40, y: 40 };
  const once = toggleBackgroundAt(doc.layers, EMPTY_BACKGROUND, centre);
  assert.equal(once.remove, true);
  assert.equal(once.points.length, 1);
  assert.equal(toggleBackgroundAt(doc.layers, once, centre).points.length, 0);
});

test('color mode flips every shape of that color', () => {
  const result = sample();
  const doc = createVectorDocumentFromResult(result, DEFAULT_CONFIG);
  const edit = toggleBackgroundAt(doc.layers, { ...EMPTY_BACKGROUND, mode: 'color' }, { x: 25, y: 25 });
  const next = createVectorDocumentFromResult(result, withBackground(edit));
  const red = next.layers.filter((l) => l.colorHex.startsWith('#C8'));
  assert.ok(red.length > 0 && red.every((l) => !l.visible));
  assert.ok(!serializeDocumentToSvg(next).includes('fill="#C80000"'));
});

test('transparent canvas keeps foreground shapes visible when background removal is on', () => {
  const size = 80;
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = 16; y < 64; y++) {
    for (let x = 16; x < 64; x++) {
      data.set([22, 57, 46, 255], (y * size + x) * 4);
    }
  }
  const result = vectorizeImageData(data, size, size, DEFAULT_CONFIG);
  assert.equal(result.shapes.filter((s) => s.isBackgroundCandidate).length, 0);
  const doc = createVectorDocumentFromResult(
    result,
    withBackground({ ...EMPTY_BACKGROUND, remove: true })
  );
  assert.ok(doc.layers.length > 0);
  assert.ok(doc.layers.every((l) => l.visible));
});

