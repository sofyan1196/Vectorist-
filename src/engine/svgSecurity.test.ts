import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_SVG_BYTES, validateAndSanitizeSvg } from './svgSecurity';

test('svgSecurity: accepts clean pure vector SVG and preserves colors, paths, and transforms', () => {
  const clean = `<svg width="128" height="128" viewBox="0 0 128 128">
    <g fill="#0061EF" transform="translate(8 4)">
      <path d="M 10 10 L 100 10 L 100 100 Z" />
      <circle cx="64" cy="64" r="16" fill="#F47D31" />
      <polygon points="10,10 30,10 20,30" fill="#12744A" />
    </g>
  </svg>`;

  const res = validateAndSanitizeSvg(clean, { pureVector: true });
  assert.equal(res.valid, true, res.error);
  assert.equal(res.primitiveCount, 3);
  assert.equal(res.hasEmbeddedRaster, false);
  assert.equal(res.vectorOnly, true);
  assert.ok(res.svg.includes('xmlns="http://www.w3.org/2000/svg"'));
  assert.ok(res.svg.includes('translate(8 4)'));
  assert.ok(res.svg.includes('#0061EF'));
});

test('svgSecurity: blocks XSS scripts, inline event handlers, external URLs, and foreignObject', () => {
  const badSamples = [
    `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="10" height="10"/></svg>`,
    `<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" onclick="alert('xss')"/></svg>`,
    `<svg xmlns="http://www.w3.org/2000/svg"><path d="M 0 0 L 10 10" onload="fetch('https://evil.test')"/></svg>`,
    `<svg xmlns="http://www.w3.org/2000/svg"><a href="https://evil.test"><rect width="10" height="10"/></a></svg>`,
    `<svg xmlns="http://www.w3.org/2000/svg"><path d="M 0 0 L 10 10" fill="url(https://evil.test/g.svg#a)"/></svg>`,
    `<svg xmlns="http://www.w3.org/2000/svg"><foreignObject width="20" height="20"><div>HTML</div></foreignObject><rect width="10" height="10"/></svg>`,
  ];

  for (const sample of badSamples) {
    const res = validateAndSanitizeSvg(sample, { pureVector: true });
    assert.equal(res.valid, false, `Expected rejection for: ${sample}`);
    assert.ok(res.error && res.error.length > 0);
  }
});

test('svgSecurity: blocks wrapped raster PNG/JPG images and empty/broken XML or path syntax', () => {
  const wrappedPng = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
    <image href="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=" width="64" height="64"/>
    <rect width="64" height="64" fill="none"/>
  </svg>`;
  const rPng = validateAndSanitizeSvg(wrappedPng, { pureVector: true });
  assert.equal(rPng.valid, false);
  assert.match(rPng.error ?? '', /pure vector|raster/i);

  const brokenXml = `<svg xmlns="http://www.w3.org/2000/svg"><path d="M 0 0 L 10 10"></svg>`;
  assert.equal(validateAndSanitizeSvg(brokenXml, { pureVector: true }).valid, false);

  const badPath = `<svg xmlns="http://www.w3.org/2000/svg"><path d="M NaN 0 L 10 10"/></svg>`;
  assert.equal(validateAndSanitizeSvg(badPath, { pureVector: true }).valid, false);

  const emptyVector = `<svg xmlns="http://www.w3.org/2000/svg"><g></g></svg>`;
  assert.equal(validateAndSanitizeSvg(emptyVector, { pureVector: true }).valid, false);

  const huge = `<svg xmlns="http://www.w3.org/2000/svg"><path d="M 0 0 ${'L 1 1 '.repeat(400_000)}"/></svg>`;
  assert.equal(huge.length > MAX_SVG_BYTES, true);
  assert.equal(validateAndSanitizeSvg(huge, { pureVector: true }).valid, false);
});

test('svgSecurity: detects unsupported editor tags with explicit warning', () => {
  const withGrad = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
    <defs><linearGradient id="g"><stop offset="0" stop-color="#000"/></linearGradient><filter id="f"/></defs>
    <path d="M 0 0 L 80 0 L 80 80 Z" fill="#0061EF"/>
    <text x="10" y="90">Logo</text>
  </svg>`;
  const res = validateAndSanitizeSvg(withGrad, { pureVector: true });
  assert.equal(res.valid, true, res.error);
  assert.deepEqual(res.unsupportedElements.sort(), ['filter', 'lineargradient', 'text'].sort());
  assert.equal(res.warnings.length > 0, true);
});
