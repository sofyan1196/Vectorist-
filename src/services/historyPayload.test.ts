import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG } from '../engine/types';
import {
  buildConversionPayload,
  MAX_PALETTE_HEXES,
  MAX_SVG_HISTORY_CHARS,
  MAX_TITLE_LENGTH,
  restoreConfigFromSnapshot,
  toConfigSnapshot,
} from './historyPayload';

test('restoration_mode flat round-trips cleanly through config snapshot', () => {
  const cfg = {
    ...DEFAULT_CONFIG,
    processing: {
      ...DEFAULT_CONFIG.processing,
      restoration_mode: 'flat' as const,
    },
  };
  const snap = toConfigSnapshot(cfg);
  assert.equal(snap.restoration_mode, 'flat');
  const restored = restoreConfigFromSnapshot(snap, 'full_color');
  assert.equal(restored.processing.restoration_mode, 'flat');
});

test('buildConversionPayload enforces title, palette, and SVG size limits', () => {
  const oversizedSvg = '<svg>' + 'a'.repeat(MAX_SVG_HISTORY_CHARS + 50) + '</svg>';
  const palette = Array.from({ length: MAX_PALETTE_HEXES + 10 }, (_, i) => ({
    hex: '#112233FF',
    displayHex: `#${String(i % 9).repeat(6)}`,
    alpha: 255,
    pixelCount: 10,
    percentage: 1,
    locked: false,
    isTransparent: false,
  }));
  const payload = buildConversionPayload({
    ownerId: 'user-123',
    title: 'T'.repeat(MAX_TITLE_LENGTH + 40),
    sourceType: 'upload',
    config: {
      ...DEFAULT_CONFIG,
      processing: {
        ...DEFAULT_CONFIG.processing,
        restoration_mode: 'flat',
      },
    },
    svgText: oversizedSvg,
    result: {
      svg: oversizedSvg,
      dxf: '',
      palette,
      shapes: [],
      edges: [],
      gapFillerColors: [],
      stats: {
        width: 320,
        height: 240,
        detectedColors: palette.length,
        outputShapes: 0,
        holeLoops: 0,
        planarEdges: 0,
        vertices: 0,
        sharpCorners: 0,
        smoothNodes: 0,
        removedNoiseShapes: 0,
        parameterizedCount: 0,
        parameterizedBreakdown: {},
        curveCounts: {
          line: 0,
          cubic: 0,
          quadratic: 0,
          circular_arc: 0,
          elliptical_arc: 0,
        },
        symmetrySummary: '',
        processingTimeMs: 12,
        svgByteSize: oversizedSvg.length,
      },
    },
  });

  assert.equal(payload.title.length, MAX_TITLE_LENGTH);
  assert.equal(payload.paletteHexes.length, MAX_PALETTE_HEXES);
  assert.equal(payload.svgTruncated, true);
  assert.equal(payload.svgContent, '');
  assert.equal(payload.configSnapshot.restoration_mode, 'flat');
});
