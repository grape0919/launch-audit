#!/usr/bin/env node
// Launch Kit — live site audit. Zero dependencies, Node 18+.
// Usage: node audit.mjs <url> [--json]
// Exit code: 0 = no failures, 1 = at least one failure, 2 = could not run.

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const target = args.find((a) => !a.startsWith('--'));

if (!target) {
  console.error('Usage: node audit.mjs <url> [--json]');
  process.exit(2);
}

let base;
try {
  base = new URL(/^https?:\/\//i.test(target) ? target : `https://${target}`);
} catch {
  console.error(`Not a valid URL: ${target}`);
  process.exit(2);
}

const UA = 'Mozilla/5.0 (compatible; LaunchKitAudit/1.0)';
const results = [];
const add = (group, name, status, detail, fix) =>
  results.push({ group, name, status, detail, ...(fix && status !== 'pass' ? { fix } : {}) });

async function get(url, opts = {}) {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      redirect: opts.redirect ?? 'follow',
      method: opts.method ?? 'GET',
      headers: { 'user-agent': UA, 'accept-encoding': 'gzip, br', ...(opts.headers ?? {}) },
      signal: AbortSignal.timeout(15000),
    });
    const body = opts.noBody ? '' : await res.text();
    return { ok: true, res, body, ms: Date.now() - started };
  } catch (err) {
    return { ok: false, error: err?.cause?.code || err?.name || String(err), ms: Date.now() - started };
  }
}

// --- tiny HTML helpers (regex is enough for head tags) ---
const decode = (s) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();

function attrs(tag) {
  const out = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let m;
  while ((m = re.exec(tag))) out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  return out;
}

const tags = (html, name) =>
  [...html.matchAll(new RegExp(`<${name}\\b[^>]*>`, 'gi'))].map((m) => attrs(m[0]));

function meta(html, key) {
  const k = key.toLowerCase();
  const hit = tags(html, 'meta').find(
    (a) => (a.name || '').toLowerCase() === k || (a.property || '').toLowerCase() === k,
  );
  return hit?.content;
}

const abs = (href, from) => {
  try {
    return new URL(href, from).href;
  } catch {
    return null;
  }
};

// --- run ---
const page = await get(base.href);
if (!page.ok) {
  console.error(`Could not load ${base.href}: ${page.error}`);
  process.exit(2);
}

const html = page.body;
const finalUrl = page.res.url || base.href;
const origin = new URL(finalUrl).origin;
const head = html.split(/<\/head>/i)[0] ?? html;
const h = page.res.headers;

// Reachability
add(
  'Reachability',
  'Page loads',
  page.res.status === 200 ? 'pass' : 'fail',
  `HTTP ${page.res.status} in ${page.ms} ms`,
  'The launch URL must return 200. Fix the deploy or the route before anything else.',
);
add(
  'Reachability',
  'HTTPS',
  finalUrl.startsWith('https://') ? 'pass' : 'fail',
  finalUrl,
  'Serve the site over HTTPS. Browsers flag plain HTTP pages and payment providers reject them.',
);
if (finalUrl.startsWith('https://')) {
  const plain = await get(`http://${new URL(finalUrl).host}/`, { redirect: 'manual', noBody: true });
  const loc = plain.ok ? plain.res.headers.get('location') || '' : '';
  const redirects = plain.ok && plain.res.status >= 300 && plain.res.status < 400 && loc.startsWith('https://');
  add(
    'Reachability',
    'HTTP redirects to HTTPS',
    redirects ? 'pass' : 'warn',
    plain.ok ? `HTTP ${plain.res.status}${loc ? ` -> ${loc}` : ''}` : `no answer on port 80 (${plain.error})`,
    'Redirect http:// to https:// at the host or CDN so old links and typed URLs still land.',
  );
}
add(
  'Reachability',
  'Response time',
  page.ms < 1500 ? 'pass' : page.ms < 4000 ? 'warn' : 'fail',
  `${page.ms} ms for the HTML document`,
  'Slow first byte loses launch-day visitors. Cache the page or render it statically.',
);
const missing = await get(`${origin}/launch-kit-audit-${Date.now()}`, { noBody: true });
add(
  'Reachability',
  'Unknown URLs return 404',
  missing.ok && missing.res.status === 404 ? 'pass' : 'warn',
  missing.ok ? `HTTP ${missing.res.status} for a made-up path` : missing.error,
  'A made-up path should return a real 404 status. A 200 here ("soft 404") lets search engines index junk URLs.',
);

// Search basics
const title = decode((head.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
add(
  'Search',
  'Title',
  !title ? 'fail' : title.length < 10 || title.length > 65 ? 'warn' : 'pass',
  title ? `"${title}" (${title.length} chars)` : 'missing',
  'Add a <title> of 10-65 characters that says what the product does, not just its name.',
);
const desc = meta(head, 'description');
add(
  'Search',
  'Meta description',
  !desc ? 'fail' : desc.length < 50 || desc.length > 165 ? 'warn' : 'pass',
  desc ? `${desc.length} chars` : 'missing',
  'Add a meta description of 50-165 characters. It is the text under your link in search results.',
);
const canonical = tags(head, 'link').find((a) => (a.rel || '').toLowerCase() === 'canonical')?.href;
add(
  'Search',
  'Canonical URL',
  !canonical ? 'warn' : /^https?:\/\//.test(canonical) ? 'pass' : 'warn',
  canonical || 'missing',
  'Add <link rel="canonical"> with an absolute URL so duplicates (www, trailing slash, query strings) collapse into one.',
);
const robotsMeta = (meta(head, 'robots') || '').toLowerCase();
const xRobots = (h.get('x-robots-tag') || '').toLowerCase();
const noindex = robotsMeta.includes('noindex') || xRobots.includes('noindex');
add(
  'Search',
  'Indexable',
  noindex ? 'fail' : 'pass',
  noindex ? `noindex set (${robotsMeta ? 'meta robots' : 'X-Robots-Tag header'})` : 'no noindex directive',
  'Remove the noindex directive from the production page. It is often left over from a staging config.',
);
const htmlLang = attrs((html.match(/<html\b[^>]*>/i) || [''])[0]).lang;
add('Search', 'Language attribute', htmlLang ? 'pass' : 'warn', htmlLang || 'missing', 'Set <html lang="..."> for search engines and screen readers.');
const viewport = meta(head, 'viewport');
add('Search', 'Mobile viewport', viewport ? 'pass' : 'fail', viewport || 'missing', 'Add <meta name="viewport" content="width=device-width, initial-scale=1">.');
const h1s = (html.match(/<h1\b/gi) || []).length;
add(
  'Search',
  'One H1',
  h1s === 1 ? 'pass' : 'warn',
  `${h1s} found in the served HTML`,
  h1s === 0
    ? 'No <h1> in the HTML the server sends. If the page renders client-side only, crawlers and link previews see an empty shell.'
    : 'Keep a single <h1> that states the main promise of the page.',
);
const ldBlocks = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
let ldOk = ldBlocks.length > 0;
let ldDetail = `${ldBlocks.length} block(s)`;
for (const b of ldBlocks) {
  try {
    JSON.parse(b[1]);
  } catch {
    ldOk = false;
    ldDetail = 'a JSON-LD block does not parse';
  }
}
add(
  'Search',
  'Structured data',
  ldBlocks.length === 0 ? 'warn' : ldOk ? 'pass' : 'fail',
  ldBlocks.length === 0 ? 'none' : ldDetail,
  'Add valid JSON-LD (SoftwareApplication, Product or Organization) so search results can show richer listings.',
);

const robots = await get(`${origin}/robots.txt`);
const robotsOk = robots.ok && robots.res.status === 200 && !/<html/i.test(robots.body);
let blocksAll = false;
if (robotsOk) {
  let star = false;
  for (const raw of robots.body.split(/\r?\n/)) {
    const line = raw.split('#')[0].trim();
    const [k, ...rest] = line.split(':');
    const v = rest.join(':').trim();
    if (/^user-agent$/i.test(k)) star = v === '*';
    else if (star && /^disallow$/i.test(k) && v === '/') blocksAll = true;
  }
}
add(
  'Search',
  'robots.txt',
  !robotsOk ? 'warn' : blocksAll ? 'fail' : 'pass',
  !robotsOk ? `not found (${robots.ok ? `HTTP ${robots.res.status}` : robots.error})` : blocksAll ? 'Disallow: / for all crawlers' : 'present, crawling allowed',
  blocksAll ? 'robots.txt blocks every crawler. Remove "Disallow: /" under "User-agent: *".' : 'Add a robots.txt that allows crawling and points to the sitemap.',
);
const sitemapUrl = (robotsOk && (robots.body.match(/^\s*sitemap:\s*(\S+)/im) || [])[1]) || `${origin}/sitemap.xml`;
const sitemap = await get(sitemapUrl);
const sitemapOk = sitemap.ok && sitemap.res.status === 200 && /<(urlset|sitemapindex)\b/i.test(sitemap.body);
add(
  'Search',
  'Sitemap',
  sitemapOk ? 'pass' : 'warn',
  sitemapOk ? `${(sitemap.body.match(/<loc>/gi) || []).length} URL(s) at ${sitemapUrl}` : `not found at ${sitemapUrl}`,
  'Publish sitemap.xml listing every public page and reference it from robots.txt.',
);

// Sharing
const og = (k) => meta(head, `og:${k}`);
add('Sharing', 'og:title', og('title') ? 'pass' : 'fail', og('title') || 'missing', 'Add og:title. Without it, shared links show a bare URL.');
add('Sharing', 'og:description', og('description') ? 'pass' : 'warn', og('description') ? 'present' : 'missing', 'Add og:description for the text under the title in link previews.');
const ogImage = og('image');
if (!ogImage) {
  add('Sharing', 'og:image', 'fail', 'missing', 'Add a 1200x630 og:image. Posts with an image preview get far more clicks than bare links.');
} else {
  const imgUrl = abs(ogImage, finalUrl);
  const isAbsolute = /^https?:\/\//.test(ogImage);
  const img = imgUrl ? await get(imgUrl, { noBody: true }) : { ok: false, error: 'bad URL' };
  const type = img.ok ? img.res.headers.get('content-type') || '' : '';
  const good = img.ok && img.res.status === 200 && type.startsWith('image/');
  add(
    'Sharing',
    'og:image',
    !good ? 'fail' : !isAbsolute ? 'warn' : 'pass',
    good ? `${type}${isAbsolute ? '' : ' (relative URL)'}` : `does not load (${img.ok ? `HTTP ${img.res.status}, ${type || 'no content-type'}` : img.error})`,
    good ? 'Use an absolute https:// URL for og:image. Several platforms ignore relative ones.' : 'og:image points at something that does not return an image. Fix the URL.',
  );
}
add('Sharing', 'og:url', og('url') ? 'pass' : 'warn', og('url') || 'missing', 'Add og:url with the canonical address.');
const twCard = meta(head, 'twitter:card');
add(
  'Sharing',
  'twitter:card',
  twCard === 'summary_large_image' ? 'pass' : 'warn',
  twCard || 'missing',
  'Set twitter:card to summary_large_image so X shows the full-width preview.',
);
const iconLink = tags(head, 'link').find((a) => /(^|\s)icon(\s|$)/i.test(a.rel || ''));
const iconUrl = abs(iconLink?.href || '/favicon.ico', finalUrl);
const icon = iconUrl && !iconUrl.startsWith('data:') ? await get(iconUrl, { noBody: true }) : null;
const iconGood = iconUrl?.startsWith('data:') || (icon?.ok && icon.res.status === 200);
add('Sharing', 'Favicon', iconGood ? 'pass' : 'warn', iconGood ? 'loads' : 'missing or broken', 'Add a favicon. A blank tab icon reads as unfinished.');

// Trust
const anchors = [...html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({
  href: attrs(m[0]).href || '',
  text: m[1].replace(/<[^>]+>/g, ' ').trim(),
}));
const linkTo = (re) => anchors.find((a) => re.test(a.href) || re.test(a.text));
const privacy = linkTo(/privacy/i);
const terms = linkTo(/terms|tos\b|conditions/i);
add('Trust', 'Privacy policy link', privacy ? 'pass' : 'fail', privacy?.href || 'not linked from this page', 'Link a privacy policy. Payment providers, app stores and ad platforms require one.');
add('Trust', 'Terms link', terms ? 'pass' : 'warn', terms?.href || 'not linked from this page', 'Link terms of service before you take money.');
const contact = linkTo(/^mailto:|contact|support/i);
add('Trust', 'Contact route', contact ? 'pass' : 'warn', contact?.href || 'not found', 'Give visitors a way to reach you (email or contact page). Payment providers check for it during review.');

// Security headers
const hsts = h.get('strict-transport-security');
add('Security', 'HSTS', hsts ? 'pass' : 'warn', hsts || 'missing', 'Send Strict-Transport-Security so browsers never downgrade to HTTP.');
const nosniff = h.get('x-content-type-options');
add('Security', 'X-Content-Type-Options', nosniff ? 'pass' : 'warn', nosniff || 'missing', 'Send X-Content-Type-Options: nosniff.');
const csp = h.get('content-security-policy');
const xfo = h.get('x-frame-options');
const framed = xfo || /frame-ancestors/i.test(csp || '');
add('Security', 'Clickjacking protection', framed ? 'pass' : 'warn', framed ? 'set' : 'missing', 'Send X-Frame-Options: DENY or a CSP frame-ancestors directive.');
const mixed = finalUrl.startsWith('https://') ? [...html.matchAll(/(?:src|href)=["'](http:\/\/[^"']+)["']/gi)].map((m) => m[1]).filter((u) => !/^http:\/\/(www\.w3\.org|schema\.org)/.test(u)) : [];
add('Security', 'No mixed content', mixed.length === 0 ? 'pass' : 'warn', mixed.length ? `${mixed.length} http:// reference(s), e.g. ${mixed[0]}` : 'none found', 'Change http:// asset and link URLs to https://.');

// Performance
const enc = h.get('content-encoding');
const bytes = Buffer.byteLength(html);
add('Performance', 'Compression', enc ? 'pass' : bytes < 2048 ? 'pass' : 'warn', enc || 'none', 'Enable gzip or brotli at the host.');
add(
  'Performance',
  'HTML size',
  bytes < 300_000 ? 'pass' : 'warn',
  `${(bytes / 1024).toFixed(0)} KB uncompressed`,
  'The HTML document is heavy. Look for inlined images, large JSON payloads or unused markup.',
);

// --- report ---
const counts = { pass: 0, warn: 0, fail: 0 };
for (const r of results) counts[r.status]++;
const score = Math.round(((counts.pass + counts.warn * 0.5) / results.length) * 100);

if (asJson) {
  console.log(JSON.stringify({ url: finalUrl, score, counts, results }, null, 2));
} else {
  const mark = { pass: 'PASS', warn: 'WARN', fail: 'FAIL' };
  console.log(`\nLaunch audit: ${finalUrl}`);
  let group = '';
  for (const r of results) {
    if (r.group !== group) {
      group = r.group;
      console.log(`\n${group}`);
    }
    console.log(`  ${mark[r.status]}  ${r.name.padEnd(26)} ${r.detail}`);
    if (r.fix) console.log(`        -> ${r.fix}`);
  }
  console.log(`\nScore ${score}/100  (${counts.pass} pass, ${counts.warn} warn, ${counts.fail} fail)\n`);
}
process.exit(counts.fail > 0 ? 1 : 0);
