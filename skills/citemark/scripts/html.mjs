/* A small HTML reader: enough to say what text, tags and JSON-LD a page serves. No dependencies. */

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style', 'textarea', 'title']);
const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'data', 'em', 'font', 'i', 'kbd', 'mark', 'q', 's', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'wbr']);
const UNSEEN = new Set(['script', 'style', 'template', 'noscript', 'svg', 'head', 'iframe', 'object', 'title', 'textarea', 'select']);
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™', euro: '€', pound: '£', yen: '¥', cent: '¢', middot: '·', bull: '•', times: '×', deg: '°' };

export function decode(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

function readAttrs(src) {
  const attrs = {};
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (let m; (m = re.exec(src)); ) {
    const name = m[1].toLowerCase();
    if (!(name in attrs)) attrs[name] = decode(m[2] ?? m[3] ?? m[4] ?? '');
  }
  return attrs;
}

/** Index of the `>` that ends the tag opened at `from`, ignoring any inside quoted attribute values. */
function tagEnd(html, from) {
  let quote = '';
  for (let i = from; i < html.length; i++) {
    const c = html[i];
    if (quote) { if (c === quote) quote = ''; }
    else if ((c === '"' || c === "'") && /=\s*$/.test(html.slice(Math.max(from, i - 8), i))) quote = c;
    else if (c === '>') return i;
  }
  return html.length;
}

export function parse(html) {
  const root = { tag: '#root', attrs: {}, children: [], parent: null };
  let at = root;
  let pos = 0;
  const text = (s) => { if (s) at.children.push({ text: decode(s) }); };
  while (pos < html.length) {
    const lt = html.indexOf('<', pos);
    if (lt < 0) { text(html.slice(pos)); break; }
    text(html.slice(pos, lt));
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      pos = end < 0 ? html.length : end + 3;
    } else if (html[lt + 1] === '!' || html[lt + 1] === '?') {
      pos = tagEnd(html, lt) + 1;
    } else if (/^<\/[a-z]/i.test(html.slice(lt, lt + 3))) {
      const end = tagEnd(html, lt);
      const tag = html.slice(lt + 2, end).trim().toLowerCase();
      let open = at;
      while (open && open.tag !== tag) open = open.parent;
      if (open?.parent) at = open.parent;
      pos = end + 1;
    } else if (/[a-z]/i.test(html[lt + 1] ?? '')) {
      const end = tagEnd(html, lt);
      const [, tag, rest] = /^([^\s/>]+)([\s\S]*)$/.exec(html.slice(lt + 1, end));
      const node = { tag: tag.toLowerCase(), attrs: readAttrs(rest), children: [], parent: at };
      at.children.push(node);
      pos = end + 1;
      if (RAW.has(node.tag)) {
        const close = html.slice(pos).search(new RegExp(`</${node.tag}[\\s>/]`, 'i'));
        const stop = close < 0 ? html.length : pos + close;
        const body = html.slice(pos, stop);
        node.children.push({ text: node.tag === 'title' || node.tag === 'textarea' ? decode(body) : body });
        pos = close < 0 ? stop : tagEnd(html, stop) + 1;
      } else if (!VOID.has(node.tag)) {
        at = node;
      }
    } else {
      text('<');
      pos = lt + 1;
    }
  }
  return root;
}

export function* walk(node) {
  for (const child of node.children ?? []) {
    if (!child.tag) continue;
    yield child;
    yield* walk(child);
  }
}
export const all = (node, ...tags) => [...walk(node)].filter((n) => tags.includes(n.tag));
export const rawText = (node) => node.children.map((c) => c.text ?? '').join('');

/* React streams Suspense content into <div hidden id="S:0">, then a script moves it into place. Google runs that script, so it counts as visible. */
const isStreamed = (n) => /^S:/.test(n.attrs.id ?? '');
export function isHidden(n) {
  if (UNSEEN.has(n.tag)) return true;
  if ('hidden' in n.attrs && !isStreamed(n)) return true;
  return /display\s*:\s*none|visibility\s*:\s*hidden/i.test(n.attrs.style ?? '');
}

/** Visible text. `skip` drops subtrees, `apart` puts a space round inline elements too, `lines` gives each block its own line. */
export function visibleText(node, { skip = () => false, apart = false, lines = false } = {}) {
  let out = '';
  const space = lines ? '\n' : ' ';
  const visit = (n) => {
    if (n.text !== undefined) { out += n.text.replace(/\s+/g, ' '); return; }
    if (n.tag !== '#root' && (isHidden(n) || skip(n))) return;
    const gap = apart || !INLINE.has(n.tag);
    if (gap) out += space;
    n.children.forEach(visit);
    if (gap) out += space;
  };
  visit(node);
  return lines ? out.replace(/ *\n\s*/g, '\n').replace(/ +/g, ' ').trim() : out.replace(/\s+/g, ' ').trim();
}
