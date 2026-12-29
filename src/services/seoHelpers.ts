const SAFE_HOST_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*(?::\d{1,5})?$/i;

const DEFAULT_FALLBACK_ORIGIN = 'https://localhost:3000';

export function resolvePublicBaseUrl(options: {
  envAppUrl?: string;
  protocol?: string;
  host?: string;
}): string {
  const envRaw = options.envAppUrl?.trim();
  if (envRaw) {
    try {
      const parsed = new URL(envRaw);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.origin;
      }
    } catch {
      // Ignore invalid APP_URL and fall back to request host
    }
  }

  const rawHost = options.host?.split(',')[0]?.trim() ?? '';
  if (rawHost && SAFE_HOST_PATTERN.test(rawHost)) {
    const rawProto = options.protocol?.split(',')[0]?.trim().toLowerCase();
    const protocol = rawProto === 'http' || rawProto === 'https' ? rawProto : 'https';
    return `${protocol}://${rawHost}`;
  }

  return DEFAULT_FALLBACK_ORIGIN;
}

export function buildRobotsTxt(baseUrl: string): string {
  const safeBase = baseUrl.replace(/\/+$/, '');
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    '',
    `Sitemap: ${safeBase}/sitemap.xml`,
    '',
  ].join('\n');
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function buildSitemapXml(baseUrl: string, lastmod?: string): string {
  const safeBase = baseUrl.replace(/\/+$/, '');
  const isoDate =
    lastmod && /^\d{4}-\d{2}-\d{2}$/.test(lastmod)
      ? lastmod
      : new Date().toISOString().slice(0, 10);

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    '  <url>',
    `    <loc>${escapeXml(`${safeBase}/`)}</loc>`,
    `    <lastmod>${isoDate}</lastmod>`,
    '    <changefreq>weekly</changefreq>',
    '    <priority>1.0</priority>',
    '  </url>',
    '</urlset>',
    '',
  ].join('\n');
}

export function buildOgMetaInjection(baseUrl: string): {
  canonicalUrl: string;
  ogImageUrl: string;
} {
  const safeBase = baseUrl.replace(/\/+$/, '');
  return {
    canonicalUrl: `${safeBase}/`,
    ogImageUrl: `${safeBase}/og-cover.jpg`,
  };
}
