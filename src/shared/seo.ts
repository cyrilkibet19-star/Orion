/**
 * Search-engine optimisation helpers. Pure functions, used by the server to
 * (1) inject crawlable metadata + structured data into the SPA shell and
 * (2) serve robots.txt and sitemap.xml.
 *
 * Security: URLs are built only from the configured CLIENT_URL, never from the
 * request's Host header (which a client controls), so poisoned caches are not possible.
 */
export interface SeoBranch { name: string; location: string }

/** Pages that must never be indexed: sign-in, portals and the API. */
export const PRIVATE_PATH_RE = /^\/(staff|admin|superadmin|coach|parent|api)(\/|$)/;
/** Pages that belong in the sitemap. The public site is a single page today. */
export const PUBLIC_PATHS = ['/'];

export const SITE_NAME = 'Orion Aquatics';
export const DEFAULT_TITLE = 'Orion Aquatics | Swimming Academy in Nairobi, Kenya - The Swimming Constellation';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** JSON for a <script> block: "<" is escaped so data can never close the tag. */
const jsonForScript = (o: unknown) => JSON.stringify(o).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

/** Accepts only an absolute http(s) origin; anything else disables absolute URLs. */
export function cleanBaseUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.origin;
  } catch { return null; }
}

export function describeSite(branches: SeoBranch[]): string {
  const places = branches.map((b) => b.name).filter(Boolean);
  const where = places.length ? ` at ${places.join(' and ')}` : ' in Nairobi';
  return `Orion Aquatics is a swimming academy${where}, Kenya. A structured three-squad pathway, Rubber Ducks, Development and Constellation, with assessed placement and small coached lane groups.`;
}

export function buildJsonLd(base: string | null, branches: SeoBranch[]): unknown {
  const org: Record<string, unknown> = {
    '@type': 'SportsOrganization',
    '@id': base ? `${base}/#organization` : undefined,
    name: SITE_NAME,
    alternateName: 'The Swimming Constellation',
    sport: 'Swimming',
    url: base ?? undefined,
    logo: base ? `${base}/assets/orion-logo-512.webp` : undefined,
    areaServed: { '@type': 'City', name: 'Nairobi' },
  };
  const places = branches.map((b) => ({
    '@type': 'SportsActivityLocation',
    name: `${SITE_NAME} ${b.name}`,
    address: { '@type': 'PostalAddress', addressLocality: b.location, addressCountry: 'KE' },
    parentOrganization: base ? { '@id': `${base}/#organization` } : { '@type': 'SportsOrganization', name: SITE_NAME },
  }));
  return { '@context': 'https://schema.org', '@graph': [org, ...places] };
}

export function buildRobotsTxt(base: string | null, indexable: boolean): string {
  if (!indexable) return 'User-agent: *\nDisallow: /\n';
  const lines = ['User-agent: *', 'Allow: /', 'Disallow: /staff', 'Disallow: /admin', 'Disallow: /superadmin', 'Disallow: /coach', 'Disallow: /parent', 'Disallow: /api/'];
  if (base) lines.push('', `Sitemap: ${base}/sitemap.xml`);
  return lines.join('\n') + '\n';
}

export function buildSitemap(base: string, lastmod: string): string {
  const urls = PUBLIC_PATHS.map((p) => `  <url><loc>${esc(base + p)}</loc><lastmod>${lastmod}</lastmod></url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

/** Fills the SPA shell with per-page metadata. Private pages get noindex and no structured data. */
export function renderIndexHtml(template: string, opts: { base: string | null; path: string; indexable: boolean; branches: SeoBranch[] }): string {
  const { base, path, branches } = opts;
  const isPrivate = PRIVATE_PATH_RE.test(path) || !opts.indexable;
  const isPublicPage = !isPrivate && PUBLIC_PATHS.includes(path);
  const desc = describeSite(branches);
  const head: string[] = [];
  if (isPrivate || !isPublicPage) {
    head.push('<meta name="robots" content="noindex, nofollow" />');
  } else {
    head.push('<meta name="robots" content="index, follow, max-image-preview:large" />');
    head.push(`<meta name="description" content="${esc(desc)}" />`);
    head.push(`<meta property="og:description" content="${esc(desc)}" />`);
    head.push(`<meta name="twitter:description" content="${esc(desc)}" />`);
    if (base) {
      head.push(`<link rel="canonical" href="${esc(base + path)}" />`);
      head.push(`<meta property="og:url" content="${esc(base + path)}" />`);
      head.push(`<meta property="og:image" content="${esc(base)}/assets/orion-logo-bg.webp" />`);
      head.push(`<meta name="twitter:image" content="${esc(base)}/assets/orion-logo-bg.webp" />`);
    }
    head.push(`<script type="application/ld+json">${jsonForScript(buildJsonLd(base, branches))}</script>`);
  }
  let html = template.replace('<!--SEO_HEAD-->', head.join('\n    '));
  if (isPublicPage) {
    const list = branches.map((b) => `<li>${esc(b.name)}, ${esc(b.location)}</li>`).join('');
    const fallback = `<noscript><h1>${SITE_NAME}: swimming academy in Nairobi</h1><p>${esc(desc)}</p>${list ? `<ul>${list}</ul>` : ''}<p>Please enable JavaScript to join the academy.</p></noscript>`;
    html = html.replace('<!--SEO_BODY-->', fallback);
  } else {
    html = html.replace('<!--SEO_BODY-->', '');
  }
  return html;
}
