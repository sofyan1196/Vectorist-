import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeColors, originalsOf, recolor, splitColor } from './paletteOps';

const A = '#AA0000FF';
const B = '#00BB00FF';
const C = '#0000CCFF';
const X = '#123456FF';

test('merging chains originals into the final color, split restores them', () => {
  const rules = mergeColors(mergeColors([], A, B), B, C);
  assert.deepEqual(originalsOf(rules, C).sort(), [A, B].sort());
  assert.deepEqual(splitColor(rules, C), []);
});

test('recoloring a merged color keeps its originals together', () => {
  const rules = recolor(mergeColors([], A, B), B, X);
  assert.deepEqual(originalsOf(rules, X).sort(), [A, B].sort());
});

test('recoloring twice and back leaves no rule', () => {
  const rules = recolor(recolor([], A, X), X, A);
  assert.deepEqual(rules, []);
});
