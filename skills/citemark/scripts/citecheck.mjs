#!/usr/bin/env node
/* citecheck: can Google read, index and quote these pages? Reads the HTML a Next.js site serves, before any JavaScript runs.
   No dependencies, Node 18+. What each rule means and how to fix it: references/rules.md. */
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { all, isHidden, parse, rawText, visibleText } from './html.mjs';

const VERSION = '0.1.0';
const USAGE = `usage:
  citecheck.mjs <dir>                a Next.js project that has been built, or a folder of .html files
  citecheck.mjs --url <url> ...      pages on a running or live site
options:
  --crawl <n>        with --url: follow the sitemap and internal links, up to n pages
  --private <path>   a page meant to stay out of search, such as /login or "/admin/*" (repeatable)
  --save <file>      record the figures and text on the pages now, before editing
  --against <file>   compare with that record: new figures fail, lost text warns
  --allow <figure>   a new figure you have a source for (repeatable)
  --json             machine-readable output
exit codes: 0 no failures, 1 failures, 2 could not check`;

class Stop extends Error {}

/* ---------- text and figures ---------- */

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
export const words = (s) => [...segmenter.segment(s)].filter((w) => w.isWordLike).map((w) => w.segment.toLowerCase());
const squash = (s) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const clip = (s, n = 70) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** Every reading of a written number: "1,299.00" is 1299; "1.299" is 1.299 or 1299. */
function readings(raw) {
  const s = raw.replace(/[ \u00a0\u202f]/g, '');
  const out = new Set();
  const add = (v) => {
    if (!/^\d+(\.\d+)?$/.test(v)) return;
    const n = v.replace(/^0+(?=\d)/, '');
    out.add(n.includes('.') ? n.replace(/0+$/, '').replace(/\.$/, '') : n);
  };
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) add(s.replace(/,/g, ''));
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) add(s.replace(/\./g, '').replace(',', '.'));
  if (/^\d+,\d+$/.test(s)) add(s.replace(',', '.'));
  if (/^\d+(\.\d+)?$/.test(s)) add(s);
  if (!out.size) s.split(/[.,]/).filter(Boolean).forEach(add);
  return [...out];
}

/** Numbers in a text, each with its readings and a little context. */
export function figures(text) {
  const found = [];
  for (const m of text.matchAll(/\d{1,3}(?:[ \u00a0\u202f]\d{3})+(?!\d)(?:[.,]\d+)?|\d+(?:[.,]\d+)*/g)) {
    const around = text.slice(Math.max(0, m.index - 30), m.index + m[0].length + 30).replace(/\s+/g, ' ').trim();
    const figure = { raw: m[0], values: readings(m[0]), around };
    // "Room 12 500 guests" may be two numbers, so keep the parts as well.
    if (/[ \u00a0\u202f]/.test(m[0])) figure.parts = m[0].split(/[ \u00a0\u202f]/).flatMap(readings);
    found.push(figure);
  }
  return found;
}
const figureSet = (text) => new Set(figures(text).flatMap((f) => [...f.values, ...(f.parts ?? [])]));

const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/;
/** Is this ISO date written in the squashed text in some usual form? */
function dateShown(iso, squashed) {
  const [, y, mm, dd] = ISO_DATE.exec(iso);
  const month = MONTHS[+mm - 1];
  if (!month) return false;
  const [m, d] = [String(+mm), String(+dd)];
  const names = [month, month.slice(0, 3), ...(month === 'september' ? ['sept'] : [])];
  const forms = [y + mm + dd, dd + mm + y, mm + dd + y, d + m + y, m + d + y];
  for (const n of names) {
    forms.push(n + d + y, n + dd + y, d + n + y, dd + n + y);
    for (const o of ['st', 'nd', 'rd', 'th']) forms.push(n + d + o + y, d + o + n + y);
  }
  return forms.some((form) => squashed.includes(form));
}

/** Is a longer text on the page, allowing small edits? */
function textShown(value, page) {
  const wanted = squash(value);
  if (!wanted || page.squashed.includes(wanted)) return true;
  const list = words(value);
  if (list.length < 8) return false;
  const runs = list.slice(0, -3).map((_, i) => squash(list.slice(i, i + 4).join('')));
  return runs.filter((r) => page.squashed.includes(r)).length / runs.length >= 0.6;
}

/* ---------- robots ---------- */

const DIRECTIVES = new Set(['all', 'noindex', 'index', 'nofollow', 'follow', 'none', 'noarchive', 'nosnippet', 'max-snippet', 'max-image-preview', 'max-video-preview', 'notranslate', 'noimageindex', 'unavailable_after', 'indexifembedded', 'nocache', 'nositelinkssearchbox']);

/** Directives that reach Googlebot, from meta tags and X-Robots-Tag values. Google applies the most restrictive. */
export function robotsDirectives(metas, headers) {
  const out = [];
  const take = (value, from, scoped) => {
    let agent = null;
    for (let part of value.split(',')) {
      const named = scoped && /^\s*([\w-]+)\s*:\s*(.*)$/.exec(part);
      if (named && !DIRECTIVES.has(named[1].toLowerCase())) { agent = named[1].toLowerCase(); part = named[2]; }
      const [name, arg] = part.trim().toLowerCase().split(/\s*:\s*/);
      if (name && (!agent || agent === 'googlebot')) out.push({ name, arg, from });
    }
  };
  for (const { name, content } of metas) if (name === 'robots' || name === 'googlebot') take(content, `<meta name="${name}">`, false);
  for (const value of headers) take(value, 'The X-Robots-Tag header', true);
  return out;
}

const pattern = (s) => s.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*');

/** robots.txt as Googlebot reads it: its own group if there is one, longest match wins, allow wins ties. */
export function robotsAllows(txt, path) {
  const groups = [];
  let naming = false;
  for (const line of txt.split(/\r?\n/)) {
    const m = /^\s*([a-z-]+)\s*:\s*(.*?)\s*$/i.exec(line.replace(/#.*/, ''));
    if (!m) continue;
    const key = m[1].toLowerCase();
    if (key === 'user-agent') {
      if (!naming) groups.push({ agents: [], rules: [] });
      groups.at(-1).agents.push(m[2].toLowerCase());
      naming = true;
    } else if (key === 'allow' || key === 'disallow') {
      naming = false;
      if (groups.length && m[2]) groups.at(-1).rules.push({ allow: key === 'allow', path: m[2] });
    }
  }
  const own = groups.filter((g) => g.agents.includes('googlebot'));
  const rules = (own.length ? own : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
  let best = null;
  for (const r of rules) {
    const end = r.path.endsWith('$');
    const re = new RegExp(`^${pattern(end ? r.path.slice(0, -1) : r.path)}${end ? '$' : ''}`);
    if (!re.test(path)) continue;
    if (!best || r.path.length > best.path.length || (r.path.length === best.path.length && r.allow)) best = r;
  }
  return { allowed: !best || best.allow, rule: best?.path };
}

/* ---------- structured data ---------- */

function* nodes(value) {
  if (Array.isArray(value)) for (const v of value) yield* nodes(v);
  else if (value && typeof value === 'object') { yield value; for (const v of Object.values(value)) yield* nodes(v); }
}
const plain = (v) => (typeof v === 'string' ? visibleText(parse(v)) : typeof v === 'number' ? String(v) : '');

/** Claims in JSON-LD that a reader should be able to see on the page. `hard` ones break Google's structured data policy. */
function claims(json) {
  const out = [];
  const add = (hard, kind, what, v) => { const value = plain(v); if (value) out.push({ hard, kind, what, value }); };
  for (const o of nodes(json)) {
    const is = (re) => [o['@type']].flat().some((t) => typeof t === 'string' && re.test(t));
    if (is(/^Question$/)) {
      add(true, 'text', 'the FAQ question', o.name);
      [o.acceptedAnswer].flat().forEach((a) => add(true, 'text', 'the FAQ answer', a?.text));
    }
    if (is(/Offer$/)) for (const k of ['price', 'lowPrice', 'highPrice']) add(true, 'number', k, o[k]);
    if (is(/^AggregateRating$/)) for (const k of ['ratingValue', 'ratingCount', 'reviewCount']) add(true, 'number', k, o[k]);
    if (is(/^Review$/)) add(true, 'text', 'the review', o.reviewBody);
    if (is(/(Article|Posting)$/)) {
      add(false, 'text', 'the headline', o.headline);
      [o.author].flat().forEach((a) => add(false, 'text', 'the author', typeof a === 'string' ? a : a?.name));
      for (const k of ['datePublished', 'dateModified']) add(false, 'date', k, o[k]);
    }
    if (is(/^Product$/)) add(false, 'text', 'the product name', o.name);
  }
  return out;
}
function claimShown({ kind, value }, page) {
  // A price of 0 is usually written "Free".
  if (kind === 'number') return Number(value) === 0 || readings(value).some((v) => page.figures.has(v));
  if (kind === 'date') return !ISO_DATE.test(value) || dateShown(value, page.squashed);
  return textShown(value, page);
}

/* ---------- one page ---------- */

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$/;
const decoded = (p) => { try { return decodeURI(p); } catch { return p; } };
const tidy = (p) => decoded(p).replace(/\/+$/, '') || '/';
const samePath = (a, b) => tidy(a) === tidy(b);
const toUrl = (s, base) => { try { return new URL(s, base); } catch { return null; } };
const within = (n, tag) => { for (let p = n.parent; p; p = p.parent) if (p.tag === tag) return true; return false; };

/** input: { path, html, status, partial, headers: { 'x-robots-tag': [] } } */
export function readPage(input) {
  const doc = parse(input.html);
  const metas = all(doc, 'meta').map((m) => ({ name: (m.attrs.name ?? '').toLowerCase(), content: m.attrs.content ?? '' }));
  const body = all(doc, 'body')[0] ?? doc;
  const main = all(doc, 'main').find((m) => !isHidden(m));
  const chrome = (n) => !main && ['nav', 'header', 'footer', 'aside'].includes(n.tag);
  const title = all(doc, 'title').find((n) => !within(n, 'svg'));
  const times = all(doc, 'time').map((t) => t.attrs.datetime ?? '').join(' ');
  const text = visibleText(body);
  const apart = visibleText(body, { apart: true });
  const content = main ?? body;
  const jsonld = all(doc, 'script').filter((s) => (s.attrs.type ?? '').toLowerCase() === 'application/ld+json').map((s) => {
    const src = rawText(s).trim();
    try { return { data: JSON.parse(src) }; } catch (e) { return { error: e.message, escaped: /&quot;|&#34;/.test(src) }; }
  });
  return {
    path: input.path,
    status: input.status ?? 200,
    partial: Boolean(input.partial),
    title: title ? rawText(title).trim() : '',
    description: metas.find((m) => m.name === 'description')?.content.trim() ?? '',
    directives: robotsDirectives(metas, input.headers?.['x-robots-tag'] ?? []),
    canonicals: [...new Set(all(doc, 'link').filter((l) => /(^|\s)canonical(\s|$)/i.test(l.attrs.rel ?? '')).map((l) => l.attrs.href ?? ''))],
    text,
    apart,
    mainWords: words(visibleText(content, { skip: chrome })).length,
    quotableWords: words(visibleText(content, { skip: (n) => chrome(n) || 'data-nosnippet' in n.attrs })).length,
    squashed: squash(`${text} ${times}`),
    figures: figureSet(`${apart} ${text}`),
    h1: all(body, 'h1').filter((h) => visibleText(h) || all(h, 'img').some((i) => i.attrs.alt)).length,
    subheads: all(content, 'h2', 'h3').length,
    deadLinks: all(body, 'a').filter((a) => !a.attrs.href && visibleText(a)).length,
    noAlt: all(content, 'img').filter((i) => !('alt' in i.attrs)).length,
    // React's marks for a part left to the browser: `<!--$!-->` in place, or a `$RX("B:…")` call when streamed.
    clientOnly: (input.html.match(/<!--\$!-->|\$RX\("B:/g) ?? []).length,
    sentences: visibleText(body, { lines: true }).split(/\n|(?<=[.!?。！？])\s+/).filter((s) => words(s).length >= 6),
    jsonld,
  };
}

const noindexOf = (page) => page.directives.find((d) => d.name === 'noindex' || d.name === 'none');

export function checkPage(page, site = {}) {
  const found = [];
  const add = (level) => (rule, message) => { if (!found.some((f) => f.message === message)) found.push({ level, rule, page: page.path, message }); };
  const fail = add('FAIL');
  const warn = add('WARN');

  if (page.status !== 200) {
    fail('status', `Answers with HTTP ${page.status}. Google only indexes pages that answer 200.`);
    return found;
  }

  // Can Google crawl, index and quote it?
  if (site.robotsTxt) {
    const { allowed, rule } = robotsAllows(site.robotsTxt, page.path);
    if (!allowed) fail('robots-txt', `robots.txt blocks Googlebot here (Disallow: ${rule}).`);
  }
  const noindex = noindexOf(page);
  if (noindex) fail('noindex', `${noindex.from} says ${noindex.name}. If the page is meant to stay out of search, pass --private "${page.path}".`);
  if (noindex) return found;
  const nosnippet = page.directives.find((d) => d.name === 'nosnippet' || (d.name === 'max-snippet' && Number(d.arg) === 0));
  const short = page.directives.find((d) => d.name === 'max-snippet' && Number(d.arg) > 0);
  if (nosnippet) fail('nosnippet', `${nosnippet.from} says ${nosnippet.name}${nosnippet.arg ? `:${nosnippet.arg}` : ''}, so AI Overviews and AI Mode can't use this page's text.`);
  else if (short) warn('max-snippet', `max-snippet:${short.arg} also limits how much text AI Overviews and AI Mode can use.`);
  const barred = page.mainWords - page.quotableWords;
  if (barred > page.mainWords / 2) fail('data-nosnippet', `data-nosnippet covers ${barred} of ${page.mainWords} words in the main content.`);
  else if (barred > 0) warn('data-nosnippet', `data-nosnippet keeps ${barred} of ${page.mainWords} words out of AI answers. Check that none of them matter.`);

  // Is the content in the HTML?
  if (page.partial) warn('dynamic-part', 'Part of this page renders per request, so the build output is incomplete. Run "next start" and check it with --url.');
  else if (page.mainWords < 20) fail('empty-html', `Only ${page.mainWords} word(s) of main content in the HTML${page.clientOnly ? `; ${page.clientOnly} part(s) render only in the browser` : ''}.`);
  else {
    if (page.clientOnly) warn('client-only', `${page.clientOnly} part(s) of the page render only in the browser and are missing from the HTML.`);
    if (page.mainWords < 80) warn('thin-html', `${page.mainWords} words of main content in the HTML. Fine for a contact page; otherwise check that nothing is missing.`);
  }

  // Does it say what it is?
  if (!page.title) fail('title', 'No <title>.');
  else if (/^create next app$/i.test(page.title)) fail('placeholder', 'The title is still "Create Next App".');
  if (!page.description) warn('description', 'No meta description. Google will pick its own text for the result.');
  else if (/^generated by create next app$/i.test(page.description)) fail('placeholder', 'The description is still "Generated by create next app".');
  if (/lorem ipsum/i.test(page.text)) fail('placeholder', 'The page contains lorem ipsum text.');
  if (page.canonicals.length > 1) fail('canonical', `${page.canonicals.length} different canonical URLs: ${page.canonicals.join(', ')}.`);
  else if (page.canonicals.length === 1) checkCanonical(page, fail, warn);
  if (!page.partial) {
    if (!page.h1) warn('h1', 'No <h1> with text in the HTML.');
    if (page.mainWords > 400 && !page.subheads) warn('headings', `${page.mainWords} words and no <h2> or <h3> to break them up.`);
  }
  if (page.deadLinks) warn('links', `${page.deadLinks} <a> element(s) without an href. Google can't follow them.`);
  if (page.noAlt) warn('alt', `${page.noAlt} image(s) in the main content without an alt attribute.`);

  // Does the structured data match what a reader sees?
  for (const block of page.jsonld) {
    if (block.error) {
      fail('schema-invalid', block.escaped ? "JSON-LD is HTML-escaped, so Google can't read it. Put it in the script tag with dangerouslySetInnerHTML." : `JSON-LD doesn't parse: ${block.error}.`);
      continue;
    }
    if (page.partial) continue;
    for (const claim of claims(block.data)) {
      if (!claimShown(claim, page)) (claim.hard ? fail : warn)('schema-mismatch', `JSON-LD gives ${claim.what} as "${clip(claim.value)}", which isn't in the page's visible text.`);
    }
  }
  return found;
}

function checkCanonical(page, fail, warn) {
  const href = page.canonicals[0];
  const url = toUrl(href, 'http://relative.invalid');
  if (!url) { fail('canonical', `The canonical URL isn't valid: ${href}.`); return; }
  if (LOCAL_HOST.test(url.hostname)) { fail('canonical', `The canonical points to ${url.origin}. Set metadataBase to the live address.`); return; }
  if (url.hostname === 'relative.invalid') warn('canonical', `The canonical is relative (${href}). Set metadataBase so it becomes a full URL.`);
  if (samePath(url.pathname, page.path)) return;
  if (url.pathname === '/') fail('canonical', 'The canonical points to the home page, which asks Google to drop this one. Often inherited from the root layout.');
  else warn('canonical', `The canonical points to another page (${url.pathname}). Right only if this page duplicates it.`);
}

/* ---------- the whole site ---------- */

const listed = (items, n = 8) => `${items.slice(0, n).join(', ')}${items.length > n ? `, and ${items.length - n} more` : ''}`;

export function checkSite(pages, site = {}) {
  const found = pages.flatMap((p) => checkPage(p, site));
  const whole = (level, rule, message) => found.push({ level, rule, page: null, message });
  const live = pages.filter((p) => p.status === 200 && !noindexOf(p));
  for (const key of ['title', 'description']) {
    const groups = new Map();
    for (const p of live) if (p[key]) groups.set(p[key], [...(groups.get(p[key]) ?? []), p.path]);
    for (const [value, paths] of groups) if (paths.length > 1) whole('WARN', `duplicate-${key}`, `${paths.length} pages share the ${key} "${clip(value, 50)}": ${listed(paths, 5)}.`);
  }
  // null: there is no sitemap. undefined: there is one, but its entries can't be read here.
  if (site.sitemap === null) whole('WARN', 'sitemap', 'No sitemap found. Add app/sitemap.ts.');
  else if (site.sitemap) {
    const urls = site.sitemap.map((u) => toUrl(u)).filter(Boolean);
    const local = urls.find((u) => LOCAL_HOST.test(u.hostname));
    if (local) whole('FAIL', 'sitemap', `The sitemap lists ${local.origin} addresses. Use the live address.`);
    const known = new Set(urls.map((u) => tidy(u.pathname)));
    const missing = live.filter((p) => !known.has(tidy(p.path))).map((p) => p.path);
    if (missing.length) whole('WARN', 'sitemap', `Not in the sitemap: ${listed(missing)}.`);
  }
  return found;
}

/* ---------- the fact record: nothing invented, nothing lost ---------- */

/** Strings in JSON-LD that make a claim, leaving out URLs, ids and types. */
function schemaStrings(json, out = []) {
  if (Array.isArray(json)) json.forEach((v) => schemaStrings(v, out));
  else if (json && typeof json === 'object') { for (const [k, v] of Object.entries(json)) if (!k.startsWith('@')) schemaStrings(v, out); }
  else if (typeof json === 'number' || (typeof json === 'string' && !/^(https?:|\/|#|mailto:|tel:)/.test(json))) out.push(String(json));
  return out;
}
const spoken = (p) => [p.apart, p.title, p.description].join(' \n ');
const schemaOf = (p) => p.jsonld.filter((b) => !b.error).flatMap((b) => schemaStrings(b.data));

export function record(pages) {
  const everything = pages.map((p) => `${spoken(p)} \n ${p.text} \n ${schemaOf(p).join(' \n ')}`).join(' \n ');
  return {
    version: VERSION,
    saved: new Date().toISOString(),
    figures: [...figureSet(everything)],
    text: squash(everything) + pages.map((p) => p.squashed).join(''),
    pages: Object.fromEntries(pages.map((p) => [p.path, { sentences: p.sentences }])),
  };
}

export function compare(pages, before, allow = []) {
  const known = new Set([...before.figures, ...allow.flatMap((a) => [...figureSet(a)])]);
  const found = [];
  for (const p of pages) {
    const seen = new Set();
    const flag = (raw, around) => {
      if (seen.has(raw)) return;
      seen.add(raw);
      found.push({ level: 'FAIL', rule: 'new-figure', page: p.path, message: `"${raw}" wasn't on the site before: "${clip(around, 80)}". Name its source and pass --allow "${raw}", or remove it.` });
    };
    const scan = (text) => {
      for (const f of figures(text)) if (!f.values.some((v) => known.has(v)) && !f.parts?.every((v) => known.has(v))) flag(f.raw, f.around);
    };
    scan(spoken(p));
    for (const s of schemaOf(p)) {
      if (!ISO_DATE.test(s)) scan(s);
      else if (!allow.includes(s) && !allow.includes(s.slice(0, 10)) && !dateShown(s, before.text)) flag(s, s);
    }
    const lost = (before.pages[p.path]?.sentences ?? []).filter((s) => !textShown(s, p));
    if (lost.length) found.push({ level: 'WARN', rule: 'lost-text', page: p.path, message: `${lost.length} sentence(s) are gone or rewritten since the record, such as "${clip(lost[0], 80)}".` });
  }
  const gone = Object.keys(before.pages).filter((path) => !pages.some((p) => p.path === path));
  if (gone.length) found.push({ level: 'WARN', rule: 'page-gone', page: null, message: `In the record but not checked now: ${listed(gone)}.` });
  return found;
}

/* ---------- reading a build ---------- */

const readJson = (file) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
const readText = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null);
const ignored = (name) => name === 'node_modules' || name.startsWith('.');
function* files(dir) {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (ignored(e.name)) continue;
    if (e.isDirectory()) yield* files(join(dir, e.name));
    else if (e.isFile()) yield join(dir, e.name);
  }
}
const htmlPath = (root, file) => {
  const p = `/${relative(root, file).split(sep).join('/').replace(/\.html$/, '')}`;
  return p.replace(/\/index$/, '') || '/';
};
const locs = (xml) => [...xml.matchAll(/<loc>\s*([\s\S]*?)\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
const isTag = ([key]) => key.toLowerCase() === 'x-robots-tag';

export function readBuild(dir) {
  const given = resolve(dir);
  const dist = existsSync(join(given, 'BUILD_ID')) ? given : join(given, '.next');
  if (!existsSync(dist)) return readFolder(given);
  if (!existsSync(join(dist, 'prerender-manifest.json'))) throw new Stop(`${dist} has no finished build. Run "next build" and fix any errors first.`);
  const root = dirname(dist);

  const notes = [];
  const builtAt = statSync(join(dist, 'prerender-manifest.json')).mtimeMs;
  const sources = ['app', 'pages', 'src', 'components', 'lib', 'content'].flatMap((d) => [...files(join(root, d))]);
  const newer = sources.find((f) => /\.([cm]?[jt]sx?|mdx?|json)$/.test(f) && statSync(f).mtimeMs > builtAt);
  if (newer) notes.push({ level: 'WARN', rule: 'stale-build', page: null, message: `${relative(root, newer)} changed after the last build, so these results are out of date. Run "next build" again.` });

  const routes = readJson(join(dist, 'routes-manifest.json')) ?? {};
  const base = routes.basePath ?? '';
  const at = (path) => base + (path === '/' && base ? '' : path);
  const headerRules = (routes.headers ?? []).filter((h) => !h.has && !h.missing)
    .map((h) => ({ re: new RegExp(h.regex, 'i'), tags: h.headers.filter((x) => isTag([x.key])).map((x) => x.value) }));

  const pages = [];
  for (const folder of [join(dist, 'server', 'app'), join(dist, 'server', 'pages')]) {
    for (const file of files(folder)) {
      const path = htmlPath(folder, file);
      if (!file.endsWith('.html') || path.includes('[') || /^\/(_not-found|_global-error|_error|404|500)$/.test(path)) continue;
      const meta = readJson(file.replace(/\.html$/, '.meta')) ?? {};
      const own = Object.entries(meta.headers ?? {}).filter(isTag).flatMap(([, v]) => v);
      const tags = [...own, ...headerRules.filter((r) => r.re.test(at(path))).flatMap((r) => r.tags)];
      pages.push({ path: at(path), html: readFileSync(file, 'utf8'), status: meta.status ?? 200, partial: Boolean(meta.postponed), headers: { 'x-robots-tag': tags } });
    }
  }

  const appRoutes = Object.entries(readJson(join(dist, 'app-path-routes-manifest.json')) ?? {});
  const pageRoutes = Object.keys(readJson(join(dist, 'server', 'pages-manifest.json')) ?? {}).filter((r) => !/^\/(_|api(\/|$)|404$|500$)/.test(r));
  const done = new Set(pages.map((p) => p.path));
  const unchecked = [...new Set([...appRoutes.filter(([file, r]) => file.endsWith('/page') && !r.startsWith('/_')).map(([, r]) => r), ...pageRoutes])].map(at).filter((r) => !done.has(r));

  const served = (name) => readText(join(dist, 'server', 'app', `${name}.body`)) ?? readText(join(root, 'public', name));
  const parts = [...files(join(dist, 'server', 'app', 'sitemap'))].filter((f) => f.endsWith('.xml.body')).map((f) => readFileSync(f, 'utf8'));
  const maps = [served('sitemap.xml'), ...parts].filter(Boolean);
  const elsewhere = appRoutes.some(([, r]) => /\/sitemap(\.xml|\/\[)/.test(r)) || [...files(join(root, 'public'))].some((f) => /sitemap[^/\\]*\.xml$/.test(f));
  const readable = maps.length && !maps.some((m) => /<sitemapindex/i.test(m));
  return { pages, unchecked, notes, site: { robotsTxt: served('robots.txt'), sitemap: readable ? maps.flatMap(locs) : elsewhere ? undefined : null } };
}

function readFolder(root) {
  if (!existsSync(root)) throw new Stop(`${root} doesn't exist.`);
  const html = existsSync(join(root, 'package.json')) ? [] : [...files(root)].filter((f) => f.endsWith('.html') && !/^\/(404|500|_not-found)$/.test(htmlPath(root, f)));
  if (!html.length) throw new Stop(`No Next.js build in ${root}. Run "next build" first, or point at the output folder of a static export.`);
  const map = readText(join(root, 'sitemap.xml'));
  return {
    pages: html.map((f) => ({ path: htmlPath(root, f), html: readFileSync(f, 'utf8') })),
    unchecked: [],
    notes: [],
    site: { robotsTxt: readText(join(root, 'robots.txt')), sitemap: map ? locs(map) : null },
  };
}

/* ---------- reading a site ---------- */

async function get(url) {
  const res = await fetch(url, { headers: { 'user-agent': `citecheck/${VERSION}`, accept: 'text/html,*/*' }, signal: AbortSignal.timeout(20000) });
  return { res, body: await res.text() };
}

export async function readUrls(urls, crawl = 0) {
  const { origin } = new URL(urls[0]);
  if (urls.some((u) => new URL(u).origin !== origin)) throw new Stop('Check one site at a time: every --url must share the same origin.');
  const extra = async (path) => { try { const { res, body } = await get(origin + path); return res.ok ? body : null; } catch { return null; } };
  const here = (address) => toUrl(address, origin)?.pathname ?? '/sitemap.xml';

  const robotsTxt = await extra('/robots.txt');
  let xml = await extra(here(/^\s*sitemap\s*:\s*(\S+)/im.exec(robotsTxt ?? '')?.[1] ?? '/sitemap.xml'));
  if (/<sitemapindex/i.test(xml ?? '')) xml = (await Promise.all(locs(xml).slice(0, 10).map((l) => extra(here(l))))).filter(Boolean).join('');
  const sitemap = /<urlset/i.test(xml ?? '') ? locs(xml) : null;

  const clean = (u) => origin + u.pathname;
  const queue = [...new Set([...urls, ...(crawl ? (sitemap ?? []).map((l) => toUrl(l)).filter(Boolean).map(clean) : [])])];
  const seen = new Set(queue);
  const limit = Math.max(crawl, urls.length);
  const [pages, notes, unchecked] = [[], [], []];
  while (queue.length && pages.length < limit) {
    const url = queue.shift();
    const path = new URL(url).pathname;
    let got;
    try { got = await get(url); } catch (e) {
      const why = e.cause?.code ?? e.message;
      if (!pages.length) throw new Stop(`Can't reach ${url}: ${why}.`);
      notes.push({ level: 'FAIL', rule: 'status', page: path, message: `No answer: ${why}.` });
      continue;
    }
    const { res, body } = got;
    const landed = new URL(res.url);
    if (landed.origin !== origin) { unchecked.push(`${path} (redirects to ${landed.origin})`); continue; }
    if (!samePath(landed.pathname, path)) {
      if (!seen.has(clean(landed))) { seen.add(clean(landed)); queue.unshift(clean(landed)); }
      continue;
    }
    if (res.ok && !/html/i.test(res.headers.get('content-type') ?? '')) continue;
    const tag = res.headers.get('x-robots-tag');
    pages.push({ path, html: body, status: res.status, headers: { 'x-robots-tag': tag ? [tag] : [] } });
    if (!crawl || !res.ok) continue;
    for (const a of all(parse(body), 'a')) {
      const to = a.attrs.href ? toUrl(a.attrs.href, url) : null;
      if (to?.origin !== origin || /^\/api\/|\.(?!html?$)[a-z0-9]{2,5}$/i.test(to.pathname) || seen.has(clean(to))) continue;
      seen.add(clean(to));
      queue.push(clean(to));
    }
  }
  return { pages, unchecked: [...unchecked, ...queue.map((u) => new URL(u).pathname)], notes, site: { robotsTxt, sitemap } };
}

/* ---------- command line ---------- */

function parseArgs(argv) {
  const o = { dir: null, urls: [], crawl: 0, private: [], allow: [], save: null, against: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => { const v = argv[++i]; if (v === undefined) throw new Stop(`${a} needs a value.\n${USAGE}`); return v; };
    if (a === '--url') o.urls.push(value());
    else if (a === '--crawl') o.crawl = Number(value());
    else if (a === '--private') o.private.push(value());
    else if (a === '--allow') o.allow.push(value());
    else if (a === '--save') o.save = value();
    else if (a === '--against') o.against = value();
    else if (a === '--json') o.json = true;
    else if (a.startsWith('--')) throw new Stop(`Unknown option ${a}.\n${USAGE}`);
    else if (o.dir) throw new Stop(`Pass one folder, not two.\n${USAGE}`);
    else o.dir = a;
  }
  if (!o.dir && !o.urls.length) throw new Stop(USAGE);
  if (o.dir && o.urls.length) throw new Stop(`Pass a folder or --url, not both.\n${USAGE}`);
  if (!Number.isInteger(o.crawl) || o.crawl < 0) throw new Stop('--crawl takes a whole number of pages.');
  if (o.crawl && !o.urls.length) throw new Stop('--crawl works with --url.');
  if (o.save && o.against) throw new Stop('--save records and --against compares. Pass one.');
  for (const u of o.urls) if (!/^https?:$/.test(toUrl(u)?.protocol ?? '')) throw new Stop(`--url takes an http or https address, not "${u}".`);
  return o;
}

function print({ findings, checked, unchecked, skipped }) {
  // The same finding on three or more pages usually has one cause, such as the root layout, so say it once.
  const spread = new Map();
  for (const f of findings) if (f.page) spread.set(f.message, [...(spread.get(f.message) ?? []), f.page]);
  const groups = new Map([['Whole site', []]]);
  const told = new Set();
  for (const f of findings) {
    const on = spread.get(f.message) ?? [];
    if (on.length < 3) { groups.set(f.page ?? 'Whole site', [...(groups.get(f.page ?? 'Whole site') ?? []), f]); continue; }
    if (!told.has(f.message)) groups.get('Whole site').push({ ...f, message: `${f.message} (${on.length} pages: ${listed(on, 5)})` });
    told.add(f.message);
  }
  if (!groups.get('Whole site').length) groups.delete('Whole site');
  for (const [where, list] of groups) {
    console.log(where);
    for (const f of list.sort((a, b) => a.level.localeCompare(b.level))) console.log(`  ${f.level}  ${f.rule}: ${f.message}`);
    console.log('');
  }
  const count = (level) => findings.filter((f) => f.level === level).length;
  console.log(`${checked.length} page(s) checked: ${count('FAIL')} failure(s), ${count('WARN')} warning(s).`);
  if (skipped.length) console.log(`Private, not checked: ${listed(skipped)}.`);
  if (unchecked.length) console.log(`NOT checked: ${listed(unchecked, 15)}. Start the site and pass these pages with --url, or raise --crawl.`);
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const hidden = o.private.map((p) => new RegExp(`^${pattern(p)}/?$`));
  const isPrivate = (path) => hidden.some((re) => re.test(path));
  const source = o.dir ? readBuild(o.dir) : await readUrls(o.urls, o.crawl);
  const pages = source.pages.filter((p) => !isPrivate(p.path)).sort((a, b) => a.path.localeCompare(b.path)).map(readPage);
  const unchecked = source.unchecked.filter((p) => !isPrivate(p));
  if (!pages.length) throw new Stop(`No pages to check.${unchecked.length ? ` These render per request, so start the site and use --url: ${listed(unchecked)}.` : ''}`);

  const findings = [...source.notes.filter((n) => !n.page || !isPrivate(n.page)), ...checkSite(pages, source.site)];
  if (o.against) {
    const before = readJson(o.against);
    if (!before?.pages || !before.figures) throw new Stop(`${o.against} isn't a record made with --save.`);
    for (const path of Object.keys(before.pages)) if (isPrivate(path)) delete before.pages[path];
    findings.push(...compare(pages, before, o.allow));
  }
  if (o.save) {
    const folder = dirname(resolve(o.save));
    mkdirSync(folder, { recursive: true });
    if (basename(folder) === '.citemark') writeFileSync(join(folder, '.gitignore'), '*\n');
    writeFileSync(o.save, JSON.stringify(record(pages)));
    console.error(`Recorded ${pages.length} page(s) in ${o.save}.`);
  }
  const result = { findings, checked: pages.map((p) => p.path), unchecked, skipped: source.pages.map((p) => p.path).filter(isPrivate) };
  if (o.json) console.log(JSON.stringify(result, null, 2));
  else print(result);
  process.exitCode = findings.some((f) => f.level === 'FAIL') ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e instanceof Stop ? e.message : e);
    process.exitCode = 2;
  });
}
