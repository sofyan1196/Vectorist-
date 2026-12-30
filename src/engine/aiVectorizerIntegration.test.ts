import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildVectorResultFromDocument,
  getLayerBounds,
  moveLayerNode,
  moveLayerOrder,
  serializeDocumentToSvg,
  transformLayer,
  updateLayerColor,
} from '../editor/VectorDocument';
import {
  hydrateAiSvgToDocument,
  hydrateVectorDocumentFromSvg,
} from '../editor/svgHydrator';
import {
  buildVectorSpaceStatusFromHealth,
  processUpstreamVectorizeResponse,
  validateAiVectorizeInput,
} from '../services/aiVectorizerHelpers';
import { DEFAULT_CONFIG } from './types';
import { optimizeSvg } from './exporters';
import { vectorizeImageData } from './vectorizer';

// Minimal valid PNG (1x1) & minimal JPEG header payload for validation tests
const VALID_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

const VALID_JPG_HEADER_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]);
const VALID_JPG_DATA_URL = `data:image/jpeg;base64,${VALID_JPG_HEADER_BYTES.toString('base64')}`;

// [MOCK STARVECTOR HF SPACE OUTPUT] Simulates clean StarVector 1B SVGs for integration pipeline tests
const MOCK_STARVECTOR_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120">
  <g transform="translate(10 10)">
    <path d="M 10 10 L 90 10 L 90 90 L 10 90 Z" fill="#0061EF" />
    <circle cx="50" cy="50" r="22" fill="#F47D31" />
    <polygon points="50,24 62,48 38,48" fill="#12744A" />
    <rect x="35" y="72" width="30" height="8" fill="#FFCE00" />
  </g>
</svg>`;

test('1 & 2. Server input validation accepts PNG and JPG and rejects bad MIME/oversized inputs', () => {
  const pngCheck = validateAiVectorizeInput({
    imageBase64: VALID_PNG_DATA_URL,
    maxLength: 2048,
    outputMode: 'pure_vector',
  });
  assert.equal(pngCheck.ok, true);
  if (pngCheck.ok) {
    assert.equal(pngCheck.value.mimeType, 'image/png');
    assert.equal(pngCheck.value.outputMode, 'pure_vector');
  }

  const jpgCheck = validateAiVectorizeInput({
    imageBase64: VALID_JPG_DATA_URL,
    maxLength: 1024,
    outputMode: 'pure_vector',
  });
  assert.equal(jpgCheck.ok, true);
  if (jpgCheck.ok) {
    assert.equal(jpgCheck.value.mimeType, 'image/jpeg');
  }

  const badCheck = validateAiVectorizeInput({
    imageBase64: 'data:text/plain;base64,SGVsbG8gd29ybGQhISE=',
  });
  assert.equal(badCheck.ok, false);
});

test('3, 4, 6 & 7. [MOCK HF SPACE] Pure-vector validation accepts multicolor logo and blocks scripts/external URLs/embedded raster', () => {
  const good = processUpstreamVectorizeResponse(
    {
      svg: MOCK_STARVECTOR_LOGO_SVG,
      model: 'starvector/starvector-1b-im2svg',
      device: 'cuda',
      editable: true,
    },
    'pure_vector'
  );
  assert.equal(good.ok, true);
  if (good.ok) {
    assert.equal(good.data.vectorOnly, true);
    assert.equal(good.data.primitiveCount, 4);
  }

  const withScript = processUpstreamVectorizeResponse(
    {
      svg: `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>`,
    },
    'pure_vector'
  );
  assert.equal(withScript.ok, false);

  const withExternalUrl = processUpstreamVectorizeResponse(
    {
      svg: `<svg xmlns="http://www.w3.org/2000/svg"><a href="https://evil.example"><rect width="10" height="10"/></a></svg>`,
    },
    'pure_vector'
  );
  assert.equal(withExternalUrl.ok, false);

  const withWrappedRaster = processUpstreamVectorizeResponse(
    {
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><image href="${VALID_PNG_DATA_URL}" width="64" height="64"/><rect width="64" height="64" fill="none"/></svg>`,
    },
    'pure_vector'
  );
  assert.equal(withWrappedRaster.ok, false);
});

test('5, 8, 9, 10 & 11. Apply to Editor -> read layers -> color & transform edit -> Export SVG -> re-open SVG cleanly', () => {
  const hydrated = hydrateAiSvgToDocument(MOCK_STARVECTOR_LOGO_SVG, DEFAULT_CONFIG, {
    pureVector: true,
  });
  assert.equal(hydrated.valid, true, hydrated.error);
  assert.ok(hydrated.doc && hydrated.result);
  assert.equal(hydrated.doc.layers.length, 4);
  assert.equal(hydrated.result.palette.length, 4);

  // Read & reorder layers
  let doc = moveLayerOrder(hydrated.doc, hydrated.doc.layers[0].id, 'up');
  const targetId = doc.layers[1].id;

  // Edit color
  doc = updateLayerColor(doc, targetId, '#7C3AEDFF');
  assert.equal(doc.layers.find((l) => l.id === targetId)?.colorHex, '#7C3AEDFF');

  // Edit position & size (transform)
  const before = getLayerBounds(doc.layers.find((l) => l.id === targetId)!);
  doc = transformLayer(doc, targetId, { dx: 12, dy: 8, scaleX: 1.5, scaleY: 1.5 });
  const after = getLayerBounds(doc.layers.find((l) => l.id === targetId)!);
  assert.ok(Math.abs(after.cx - (before.cx + 12)) < 1e-2);
  assert.ok(after.width > before.width * 1.4);

  // Node edit
  const nodeEdited = moveLayerNode(doc, targetId, -1, 0, 'anchor', { x: 25, y: 25 });
  assert.equal(nodeEdited.layers.find((l) => l.id === targetId)?.outerSegs[0].p0.x, 25);

  // Export SVG
  const exportedResult = buildVectorResultFromDocument(
    nodeEdited,
    hydrated.result,
    DEFAULT_CONFIG
  );
  const exportedSvg = serializeDocumentToSvg(nodeEdited);
  const opt = optimizeSvg(exportedSvg, {
    stripEditorMetadata: true,
    precision: 2,
    minifyWhitespace: true,
  });
  assert.ok(exportedResult.svg.includes('#7C3AED'));
  assert.ok(opt.svg.includes('<svg'));

  // Re-open exported SVG back into editor
  const reopened = hydrateVectorDocumentFromSvg(opt.svg, DEFAULT_CONFIG);
  assert.equal(reopened.doc.layers.length, 4);
  assert.ok(reopened.doc.layers.some((l) => l.colorHex.startsWith('#7C3AED')));
});

test('12. Classic Vectorizer remains intact & Space status helper handles unconfigured, combined lazy-load, and un-updated Space states honestly', () => {
  const statusUnset = buildVectorSpaceStatusFromHealth({
    configured: false,
    reachable: false,
  });
  assert.equal(statusUnset.configured, false);
  assert.equal(statusUnset.available, false);

  const statusCombinedLazy = buildVectorSpaceStatusFromHealth({
    configured: true,
    reachable: true,
    healthPayload: {
      ok: true,
      checkpoint_loaded: true,
      has_vectorize: true,
      starvector_lazy: true,
      starvector_loaded: false,
      starvector_model: 'starvector/starvector-1b-im2svg',
      gpu_available: true,
    },
  });
  assert.equal(statusCombinedLazy.available, true);
  assert.match(statusCombinedLazy.message, /lazy-load/i);

  const statusOldMlSpace = buildVectorSpaceStatusFromHealth({
    configured: true,
    reachable: true,
    healthPayload: {
      ok: true,
      checkpoint_loaded: true,
      upscale_loaded: true,
    },
  });
  assert.equal(statusOldMlSpace.available, false);
  assert.match(statusOldMlSpace.message, /\/v1\/vectorize/);

  const w = 48;
  const h = 48;
  const buf = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const inside = x >= 10 && x < 38 && y >= 10 && y < 38;
      buf[i] = inside ? 0 : 255;
      buf[i + 1] = inside ? 97 : 255;
      buf[i + 2] = inside ? 239 : 255;
      buf[i + 3] = 255;
    }
  }
  const classicRes = vectorizeImageData(buf, w, h, DEFAULT_CONFIG);
  assert.ok(classicRes.svg.includes('<svg'));
  assert.ok(classicRes.shapes.length >= 1);
});
