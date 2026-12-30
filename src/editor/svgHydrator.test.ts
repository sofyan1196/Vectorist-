import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getLayerBounds,
  transformLayer,
  updateLayerColor,
} from './VectorDocument';
import { hydrateAiSvgToDocument, hydrateVectorDocumentFromSvg } from './svgHydrator';
import { DEFAULT_CONFIG } from '../engine/types';

test('svgHydrator: hydrates multi-element StarVector SVG (<path>, <polygon>, <circle>, <g transform>)', () => {
  const starSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
    <g fill="blue" transform="translate(20 10)">
      <path d="M 10 10 L 90 10 L 90 90 Z" />
      <polygon points="0,100 40,100 20,140" fill="#F47D31" />
    </g>
    <circle cx="150" cy="50" r="20" fill="#12744a" />
  </svg>`;

  const outcome = hydrateAiSvgToDocument(starSvg, DEFAULT_CONFIG, {
    pureVector: true,
  });

  assert.equal(outcome.valid, true, outcome.error);
  assert.ok(outcome.doc && outcome.result);
  assert.equal(outcome.doc.layers.length, 3);
  assert.equal(outcome.doc.layers[0].colorHex, '#0000FFFF');
  assert.equal(outcome.doc.layers[1].colorHex, '#F47D31FF');
  assert.equal(outcome.doc.layers[2].colorHex, '#12744AFF');

  // Verify group translate(20, 10) flattened onto path points (10+20 = 30, 10+10 = 20)
  const pathStart = outcome.doc.layers[0].outerSegs[0].p0;
  assert.ok(Math.abs(pathStart.x - 30) < 1e-3);
  assert.ok(Math.abs(pathStart.y - 20) < 1e-3);
});

test('VectorDocument: object color update & transformLayer (move + resize) update SVG output', () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <rect x="20" y="20" width="20" height="20" fill="#0061EF" />
  </svg>`;

  const { doc } = hydrateVectorDocumentFromSvg(svg, DEFAULT_CONFIG);
  assert.equal(doc.layers.length, 1);
  const id = doc.layers[0].id;

  const colored = updateLayerColor(doc, id, '#F47D31FF');
  assert.equal(colored.layers[0].colorHex, '#F47D31FF');

  const beforeBounds = getLayerBounds(colored.layers[0]);
  assert.equal(Math.round(beforeBounds.width), 20);
  assert.equal(Math.round(beforeBounds.cx), 30);

  const movedAndScaled = transformLayer(colored, id, {
    dx: 15,
    dy: -5,
    scaleX: 2,
    scaleY: 1.5,
  });
  const afterBounds = getLayerBounds(movedAndScaled.layers[0]);
  assert.ok(Math.abs(afterBounds.width - 40) < 1e-3);
  assert.ok(Math.abs(afterBounds.height - 30) < 1e-3);
  assert.ok(Math.abs(afterBounds.cx - 45) < 1e-3);
  assert.ok(Math.abs(afterBounds.cy - 25) < 1e-3);
});

test('svgHydrator: rejects unsafe scripts/raster in pure_vector and warns on unsupported SVG tags', () => {
  const unsafe = `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>`;
  const bad = hydrateAiSvgToDocument(unsafe, DEFAULT_CONFIG, { pureVector: true });
  assert.equal(bad.valid, false);
  assert.equal(bad.doc, null);

  const withUnsupported = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <defs><filter id="blur1"/></defs>
    <path d="M 10 10 L 80 10 L 80 80 Z" fill="#0061EF" />
    <text x="10" y="90">Brand</text>
  </svg>`;
  const warnRes = hydrateAiSvgToDocument(withUnsupported, DEFAULT_CONFIG, {
    pureVector: true,
  });
  assert.equal(warnRes.valid, true);
  assert.deepEqual(warnRes.unsupportedElements.sort(), ['filter', 'text'].sort());
  assert.equal(warnRes.warnings.length > 0, true);
  assert.equal(warnRes.doc?.layers.length, 1);
});
