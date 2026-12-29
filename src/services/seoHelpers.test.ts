import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOgMetaInjection,
  buildRobotsTxt,
  buildSitemapXml,
  resolvePublicBaseUrl,
} from './seoHelpers';

test('resolvePublicBaseUrl prefers valid APP_URL and strips path/query', () => {
  assert.equal(
    resolvePublicBaseUrl({
      envAppUrl: 'https://vectori.naysoft.id/studio?foo=1',
      protocol: 'http',
      host: 'evil.example',
    }),
    'https://vectori.naysoft.id'
  );
});

test('resolvePublicBaseUrl accepts valid host header and rejects injection', () => {
  assert.equal(
    resolvePublicBaseUrl({
      envAppUrl: '',
      protocol: 'https',
      host: 'app.example.com',
    }),
    'https://app.example.com'
  );

  assert.equal(
    resolvePublicBaseUrl({
      envAppUrl: 'ftp://invalid.example',
      protocol: 'https',
      host: 'evil.com/path?x=1',
    }),
    'https://localhost:3000'
  );
});

test('buildRobotsTxt disallows /api/ and links sitemap.xml', () => {
  const txt = buildRobotsTxt('https://vectori.naysoft.id/');
  assert.match(txt, /^User-agent: \*/m);
  assert.match(txt, /^Allow: \//m);
  assert.match(txt, /^Disallow: \/api\//m);
  assert.match(txt, /^Sitemap: https:\/\/vectori\.naysoft\.id\/sitemap\.xml$/m);
});

test('buildSitemapXml emits valid escaped XML with lastmod', () => {
  const xml = buildSitemapXml('https://vectori.naysoft.id', '2026-12-28');
  assert.match(xml, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
  assert.match(xml, /<loc>https:\/\/vectori\.naysoft\.id\/<\/loc>/);
  assert.match(xml, /<lastmod>2026-12-28<\/lastmod>/);
});

test('buildOgMetaInjection produces absolute canonical and og:image URLs', () => {
  const meta = buildOgMetaInjection('https://vectori.naysoft.id/');
  assert.deepEqual(meta, {
    canonicalUrl: 'https://vectori.naysoft.id/',
    ogImageUrl: 'https://vectori.naysoft.id/og-cover.jpg',
  });
});
