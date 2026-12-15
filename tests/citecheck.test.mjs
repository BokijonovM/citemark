// Run with: node --test
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkPage, checkSite, compare, figures, readBuild, readPage, readUrls, record, robotsAllows, robotsDirectives } from '../skills/citemark/scripts/citecheck.mjs';

const SCRIPT = fileURLToPath(new URL('../skills/citemark/scripts/citecheck.mjs', import.meta.url));
const FILLER = 'Acme sends invoices for small studios and chases late payers by email, so you get paid on time without writing reminders yourself. '.repeat(5);
const page = ({ head = '', body = '', path = '/a', title = 'Acme', ...rest } = {}) => readPage({
  path,
  html: `<!DOCTYPE html><html><head><title>${title}</title><meta name="description" content="About ${path}">${head}</head><body><main><h1>Acme</h1><p>${FILLER}</p>${body}</main></body></html>`,
  ...rest,
});
const ld = (data) => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
const rules = (found, level) => found.filter((f) => !level || f.level === level).map((f) => f.rule);

const temp = [];
after(() => temp.forEach((d) => rmSync(d, { recursive: true, force: true })));
function folder(tree) {
  const root = mkdtempSync(join(tmpdir(), 'citecheck-'));
  temp.push(root);
  for (const [name, content] of Object.entries(tree)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return root;
}
const doc = (title, text = FILLER) => `<html><head><title>${title}</title><meta name="description" content="${title} page"></head><body><main><h1>${title}</h1><p>${text}</p></main></body></html>`;

test('a sound page has no findings', () => {
  assert.deepEqual(checkPage(page({ head: '<link rel="canonical" href="https://acme.com/a"/>' })), []);
});

test('indexing and snippet rules', () => {
  assert.deepEqual(rules(checkPage(page({ head: '<meta name="robots" content="noindex, follow">' }))), ['noindex']);
  assert.deepEqual(rules(checkPage(page({ head: '<meta name="googlebot" content="max-snippet:0">' }))), ['nosnippet']);
  assert.deepEqual(rules(checkPage(page({ head: '<meta name="robots" content="max-snippet:-1, max-image-preview:large">' }))), []);
  assert.deepEqual(rules(checkPage(page({ head: '<meta name="robots" content="max-snippet:50">' })), 'WARN'), ['max-snippet']);
  assert.deepEqual(rules(checkPage(page({ status: 404 }))), ['status']);
  assert.deepEqual(rules(checkPage(page({ body: `<div data-nosnippet>${FILLER.repeat(2)}</div>` })), 'FAIL'), ['data-nosnippet']);
});

test('X-Robots-Tag only counts when it is addressed to Googlebot or to everyone', () => {
  const names = (...h) => robotsDirectives([], h).map((d) => d.name);
  assert.deepEqual(names('noindex'), ['noindex']);
  assert.deepEqual(names('otherbot: noindex'), []);
  assert.deepEqual(names('otherbot: noindex, googlebot: nosnippet'), ['nosnippet']);
  assert.deepEqual(names('max-snippet: 20'), ['max-snippet']);
});

test('robots.txt is read as Googlebot reads it', () => {
  const allowed = (txt, path) => robotsAllows(txt, path).allowed;
  assert.equal(allowed('User-agent: *\nDisallow: /', '/a'), false);
  assert.equal(allowed('User-agent: *\nDisallow:', '/a'), true);
  assert.equal(allowed('User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nAllow: /', '/a'), true);
  assert.equal(allowed('User-agent: GPTBot\nDisallow: /', '/a'), true);
  assert.equal(allowed('User-agent: Google-Extended\nDisallow: /', '/a'), true);
  assert.equal(allowed('User-agent: *\nDisallow: /docs\nAllow: /docs/public', '/docs/public/x'), true);
  assert.equal(allowed('User-agent: *\nDisallow: /*.pdf$', '/a.pdf'), false);
  assert.equal(allowed('User-agent: *\nDisallow: /*.pdf$', '/a.pdf.html'), true);
});

test('content missing from the HTML', () => {
  const bare = (html) => readPage({ path: '/a', html: `<title>A</title><meta name="description" content="A"><body><main><h1>Posts</h1>${html}</main></body>` });
  assert.ok(rules(checkPage(bare('Loading')), 'FAIL').includes('empty-html'));
  assert.ok(rules(checkPage(bare(`<!--$!--><template data-dgst="X"></template><p>Loading</p><!--/$--><p>${FILLER}</p>`)), 'WARN').includes('client-only'));
  assert.ok(rules(checkPage(bare(`<p>${FILLER}</p><script>$RX("B:0","")</script>`)), 'WARN').includes('client-only'));
});

test('streamed Suspense content counts; hidden content, scripts and templates do not', () => {
  const p = readPage({ path: '/', html: `<body><div hidden id="S:0">streamed</div><div hidden>secret</div><p style="display:none">gone</p><template>t</template><script>var a = "<p>js</p>"</script></body>` });
  assert.equal(p.text, 'streamed');
});

test('canonical mistakes', () => {
  const canonical = (href, path = '/a') => checkPage(page({ path, head: `<link rel="canonical" href="${href}"/>` })).map((f) => f.level);
  assert.deepEqual(canonical('https://acme.com/a/'), []);
  assert.deepEqual(canonical('https://acme.com'), ['FAIL']);
  assert.deepEqual(canonical('https://acme.com', '/'), []);
  assert.deepEqual(canonical('http://localhost:3000/a'), ['FAIL']);
  assert.deepEqual(canonical('https://acme.com/b'), ['WARN']);
  assert.deepEqual(canonical('/a'), ['WARN']);
});

test('structured data must match the visible text', () => {
  const faq = { '@type': 'FAQPage', mainEntity: [{ '@type': 'Question', name: 'Can I cancel?', acceptedAnswer: { '@type': 'Answer', text: '<p>Yes, at any time from the billing page.</p>' } }] };
  const visible = '<h2>Can I cancel?</h2><p>Yes, at any time from the billing page.</p>';
  assert.deepEqual(rules(checkPage(page({ body: ld(faq) + visible }))), []);
  assert.deepEqual(rules(checkPage(page({ body: `${ld(faq)}<h2>Can I cancel?</h2>` }))), ['schema-mismatch']);
  assert.deepEqual(rules(checkPage(page({ body: '<script type="application/ld+json">{&quot;a&quot;:1}</script>' }))), ['schema-invalid']);
});

test('prices match however they are written', () => {
  const offer = (price, text) => rules(checkPage(page({ body: `${ld({ '@type': 'Offer', price })}<p>${text}</p>` })));
  for (const text of ['$1,299', '1.299,00 €', '1 299 so‘m', 'USD 1299.00', '$<!-- -->1,299']) assert.deepEqual(offer('1299.00', text), [], text);
  assert.deepEqual(offer(0, 'Free'), []);
  assert.deepEqual(offer('1299.00', '$999'), ['schema-mismatch']);
});

test('article dates match in words, in numbers and in <time>', () => {
  const article = (text) => rules(checkPage(page({ body: ld({ '@type': 'BlogPosting', datePublished: '2026-03-05T09:00:00Z' }) + text })));
  for (const text of ['<p>March 5, 2026</p>', '<p>5 Mar 2026</p>', '<p>05.03.2026</p>', '<time datetime="2026-03-05">last spring</time>']) assert.deepEqual(article(text), [], text);
  assert.deepEqual(article('<p>April 5, 2026</p>'), ['schema-mismatch']);
});

test('site-wide: duplicates and the sitemap, leaving noindex pages out', () => {
  const pages = [page({ path: '/a' }), page({ path: '/b' }), page({ path: '/c', head: '<meta name="robots" content="noindex">' })];
  const whole = (sitemap) => checkSite(pages, { sitemap }).filter((f) => !f.page);
  assert.deepEqual(rules(whole(['https://acme.com/a', 'https://acme.com/b/'])), ['duplicate-title']);
  assert.match(whole(['https://acme.com/a'])[1].message, /Not in the sitemap: \/b\./);
  assert.equal(whole(['http://localhost:3000/a', 'http://localhost:3000/b'])[1].level, 'FAIL');
  assert.deepEqual(rules(whole(null)), ['duplicate-title', 'sitemap']);
  assert.deepEqual(rules(whole(undefined)), ['duplicate-title']);
});

test('the record catches invented figures and lost text', () => {
  const before = record([page({ body: '<p>We serve 1,200 studios and answer every email within one working day.</p>' })]);
  const now = (body, allow) => compare([page({ body })], before, allow);
  assert.deepEqual(now('<p>We serve 1200 studios and answer every email within one working day.</p>'), []);
  assert.deepEqual(rules(now('<p>We serve 1,200 studios and answer every email within one working day. 98% stay.</p>')), ['new-figure']);
  assert.deepEqual(rules(now('<p>We serve 1,200 studios and answer every email within one working day. 98% stay.</p>', ['98'])), []);
  assert.deepEqual(rules(now('')), ['lost-text']);
  const kept = '<p>We serve 1,200 studios and answer every email within one working day.</p>';
  assert.deepEqual(rules(now(kept + ld({ '@type': 'AggregateRating', ratingValue: 4.9 }))), ['new-figure']);
  assert.deepEqual(rules(now(kept + ld({ '@type': 'Article', datePublished: '2026-01-02' }))), ['new-figure']);
  assert.deepEqual(rules(compare([], before)), ['page-gone']);
});

test('figures keep their context', () => {
  assert.deepEqual(figures('from $1,299.00 a year').map((f) => [f.raw, f.values]), [['1,299.00', ['1299']]]);
});

test('reads a Next.js build: headers, partial pages, unchecked routes', () => {
  const root = folder({
    '.next/BUILD_ID': 'x',
    '.next/prerender-manifest.json': '{}',
    '.next/routes-manifest.json': JSON.stringify({ basePath: '', headers: [{ source: '/about', regex: '^/about(?:/)?$', headers: [{ key: 'X-Robots-Tag', value: 'noindex' }] }] }),
    '.next/app-path-routes-manifest.json': JSON.stringify({ '/page': '/', '/about/page': '/about', '/blog/[slug]/page': '/blog/[slug]', '/_not-found/page': '/_not-found', '/robots.txt/route': '/robots.txt' }),
    '.next/server/app/index.html': doc('Home'),
    '.next/server/app/about.html': doc('About'),
    '.next/server/app/blog/one.html': doc('One'),
    '.next/server/app/blog/one.meta': JSON.stringify({ status: 200, postponed: '1' }),
    '.next/server/app/blog/[slug].html': doc('Shell'),
    '.next/server/app/_not-found.html': doc('404'),
    '.next/server/app/robots.txt.body': 'User-agent: *\nAllow: /',
    'app/page.tsx': '',
  });
  const old = new Date(Date.now() - 60000);
  utimesSync(join(root, 'app/page.tsx'), old, old);
  const build = readBuild(root);
  assert.deepEqual(build.pages.map((p) => p.path).sort(), ['/', '/about', '/blog/one']);
  assert.deepEqual(build.pages.find((p) => p.path === '/about').headers['x-robots-tag'], ['noindex']);
  assert.equal(build.pages.find((p) => p.path === '/blog/one').partial, true);
  assert.deepEqual(build.unchecked, ['/blog/[slug]']);
  assert.equal(build.site.sitemap, null);
  assert.deepEqual(build.notes, []);
  const later = new Date(Date.now() + 60000);
  utimesSync(join(root, 'app/page.tsx'), later, later);
  assert.deepEqual(rules(readBuild(root).notes), ['stale-build']);
});

test('refuses a failed build and a project that was never built', () => {
  assert.throws(() => readBuild(folder({ '.next/BUILD_ID': 'x' })), /no finished build/);
  assert.throws(() => readBuild(folder({ 'package.json': '{}', 'public/a.html': doc('A') })), /next build/);
});

test('crawls a running site from its links and sitemap', async () => {
  const site = {
    '/': doc('Home', `${FILLER}<a href="/a">A</a><a href="/old">Old</a><a href="/api/x">API</a><a href="/f.pdf">PDF</a><a href="https://other.example/">Other</a>`),
    '/a': doc('A'), '/new': doc('New'), '/b': doc('B'),
    '/robots.txt': 'User-agent: *\nDisallow: /b\nSitemap: https://acme.com/sitemap.xml',
    '/sitemap.xml': '<urlset><url><loc>https://acme.com/</loc></url><url><loc>https://acme.com/b</loc></url></urlset>',
  };
  const asked = [];
  const server = createServer((req, res) => {
    asked.push(req.url);
    if (req.url === '/old') { res.writeHead(308, { location: '/new' }).end(); return; }
    res.writeHead(site[req.url] ? 200 : 404, { 'content-type': 'text/html' }).end(site[req.url] ?? 'no');
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const all = await readUrls([`${origin}/`], 10);
    assert.deepEqual(all.pages.map((p) => p.path).sort(), ['/', '/a', '/b', '/new']);
    assert.ok(!asked.includes('/api/x') && !asked.includes('/f.pdf'));
    assert.ok(rules(checkSite(all.pages.map(readPage), all.site)).includes('robots-txt'));
    const some = await readUrls([`${origin}/`], 1);
    assert.equal(some.pages.length, 1);
    assert.ok(some.unchecked.length > 0);
  } finally { server.close(); }
});

test('command line: exit codes, --private and the record file', () => {
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  const root = folder({ 'index.html': doc('Home'), 'login.html': doc('Log in').replace('</head>', '<meta name="robots" content="noindex"></head>') });
  assert.equal(run(root).status, 1);
  const ok = run(root, '--private', '/login');
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /Private, not checked: \/login\./);
  const file = join(root, '.citemark', 'before.json');
  run(root, '--private', '/login', '--save', file);
  assert.equal(readFileSync(join(root, '.citemark', '.gitignore'), 'utf8'), '*\n');
  writeFileSync(join(root, 'index.html'), doc('Home', `${FILLER} Rated 4.9 by 812 people.`));
  const edited = JSON.parse(run(root, '--private', '/login', '--against', file, '--json').stdout);
  assert.deepEqual(rules(edited.findings, 'FAIL'), ['new-figure', 'new-figure']);
  run(root, '--save', file);
  assert.ok(!rules(JSON.parse(run(root, '--private', '/login', '--against', file, '--json').stdout).findings).includes('page-gone'));
  assert.equal(run().status, 2);
  assert.equal(run('--wat').status, 2);
  assert.equal(run(join(root, 'missing')).status, 2);
});
