'use strict';
// What changed between two versions of a page: the HTML a page was served and the DOM snapshots the recorder took of it.
// Read when the viewer is built, from the case's own files, so a page of any size can be compared; only the differences go into the
// viewer. The HTML is read by a small tokenizer that builds a tree: nothing runs and nothing loads. Text is taken from the innermost
// block elements (a heading, a paragraph, a list item, a cell) and as the loose text beside the blocks inside one, so words split by
// inline tags stay together. Shadow roots kept in a snapshot as <template shadowrootmode> are read as part of their host. Elements are
// counted by tag, id and first class; a script by its address or its length; a frame by its address. Not in the viewer: this file is
// used by lib/report.js only.

const fs = require('node:fs');
const path = require('node:path');

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr', 'keygen']);
const RAW = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);
const BLOCK = new Set(['div', 'p', 'li', 'dt', 'dd', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'td', 'th', 'caption', 'section', 'article', 'header', 'footer', 'main', 'nav', 'aside', 'form', 'fieldset', 'legend', 'label', 'button', 'blockquote', 'pre', 'figcaption', 'summary', 'details', 'dialog', 'option', 'body', 'title', 'textarea']);
const SKIP_TEXT = new Set(['script', 'style', 'noscript', 'template', 'link', 'meta', 'iframe', 'frame', 'embed', 'object']);
const MAX_ROWS = 300;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decode(t) {
  return String(t).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => { const k = e.toLowerCase(); if (NAMED[k] !== undefined) return NAMED[k]; if (k[0] === '#') { const n = k[1] === 'x' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10); try { return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; } catch (_) { return m; } } return m; });
}

/** A tree of { tag, attrs, children, raw } and { text } nodes, read without running anything. */
function parse(html) {
  const src = String(html || ''); const root = { tag: '#root', attrs: {}, children: [] }; const stack = [root]; let i = 0;
  const top = () => stack[stack.length - 1]; const text = (t) => { if (t) top().children.push({ text: t }); };
  while (i < src.length) {
    const lt = src.indexOf('<', i); if (lt < 0) { text(src.slice(i)); break; } if (lt > i) text(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) { const end = src.indexOf('-->', lt + 4); i = end < 0 ? src.length : end + 3; continue; }
    if (src[lt + 1] === '!' || src[lt + 1] === '?') { const end = src.indexOf('>', lt); i = end < 0 ? src.length : end + 1; continue; }
    const close = src[lt + 1] === '/'; const m = /^<\/?([a-zA-Z][a-zA-Z0-9:-]*)/.exec(src.slice(lt, lt + 64)); if (!m) { text('<'); i = lt + 1; continue; }
    const tag = m[1].toLowerCase(); let j = lt + m[0].length; let q = null; while (j < src.length) { const c = src[j]; if (q) { if (c === q) q = null; } else if (c === '"' || c === "'") q = c; else if (c === '>') break; j++; }
    const inner = src.slice(lt + m[0].length, j); i = j + 1;
    if (close) { for (let k = stack.length - 1; k > 0; k--) if (stack[k].tag === tag) { stack.length = k; break; } continue; }
    const attrs = {}; const re = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g; let a; while ((a = re.exec(inner))) { const k = a[1].toLowerCase(); if (attrs[k] === undefined) attrs[k] = decode(a[2] !== undefined ? a[2] : a[3] !== undefined ? a[3] : a[4] !== undefined ? a[4] : ''); }
    /* a <p> or <li> starting while one is open closes it (the parser's implied end), up to the nearest other block */ if (tag === 'p' || tag === 'li') { for (let k = stack.length - 1; k > 0; k--) { if (stack[k].tag === tag) { stack.length = k; break; } if (BLOCK.has(stack[k].tag)) break; } }
    const node = { tag, attrs, children: [] }; top().children.push(node);
    if (RAW.has(tag)) { const endRe = new RegExp('</' + tag + '\\s*>', 'ig'); endRe.lastIndex = i; const e = endRe.exec(src); const raw = src.slice(i, e ? e.index : src.length); node.raw = raw; if (tag === 'title' || tag === 'textarea') node.children.push({ text: raw }); i = e ? e.index + e[0].length : src.length; continue; }
    if (VOID.has(tag) || /\/\s*$/.test(inner)) continue;
    stack.push(node);
  }
  return root;
}

function short(t, n) { t = String(t); return t.length > n ? t.slice(0, n - 1) + '…' : t; }
function sig(n) { const id = n.attrs.id; const src = n.attrs.src; if (n.tag === 'script') return 'script' + (id ? '#' + id : '') + (src ? ' ' + short(src, 120) : ' inline ' + String(n.raw || '').length + ' chars'); if (n.tag === 'iframe' || n.tag === 'frame' || n.tag === 'embed') return n.tag + (id ? '#' + id : '') + (src ? ' ' + short(src, 120) : ''); const c = String(n.attrs.class || '').trim().split(/\s+/)[0]; return n.tag + (id ? '#' + id : '') + (c ? '.' + short(c, 40) : ''); }
function textOf(n) { if (n.text !== undefined) return n.text; if (SKIP_TEXT.has(n.tag)) return ''; let out = ''; for (const k of n.children) out += k.text !== undefined ? k.text : ' ' + textOf(k) + ' '; return out; }

/** The text pieces and element counts of a page, as multisets. */
function parts(html) {
  const texts = new Map(); const els = new Map(); const add = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  const walk = (n, depth, host) => {
    if (depth > 400) return false;
    if (n.tag === 'script' || n.tag === 'link' || n.tag === 'iframe' || n.tag === 'frame' || n.tag === 'embed') { add(els, sig(n)); return false; }
    if (n.tag === 'style' || n.tag === 'noscript' || n.tag === 'meta') return false;
    if (n.tag === 'template') { const mode = n.attrs.shadowrootmode; if (!mode) return false; add(els, 'shadow root (' + mode + ') in ' + (host ? sig(host) : 'the page')); let hb = false; let loose = ''; for (const k of n.children) { if (k.text !== undefined) { loose += k.text; continue; } if (walk(k, depth + 1, n)) hb = true; else if (!SKIP_TEXT.has(k.tag)) loose += ' ' + textOf(k) + ' '; } const tx = decode(loose).replace(/\s+/g, ' ').trim(); if (tx.length >= 2) add(texts, short(tx, 240)); return hb || tx.length >= 2; }
    if (n.tag !== '#root' && n.tag !== 'html' && n.tag !== 'head' && n.tag !== 'body') add(els, sig(n));
    let hasBlock = false; let loose = ''; for (const k of n.children) { if (k.text !== undefined) { loose += k.text; continue; } if (walk(k, depth + 1, n)) hasBlock = true; else if (!SKIP_TEXT.has(k.tag)) loose += ' ' + textOf(k) + ' '; }
    const isBlock = BLOCK.has(n.tag); if (isBlock || hasBlock) { const tx = decode(loose).replace(/\s+/g, ' ').trim(); if (tx.length >= 2) add(texts, short(tx, 240)); }
    return isBlock || hasBlock;
  };
  walk(parse(html), 0, null); return { texts, els };
}

const ORDER = { text: 0, 'shadow root': 1, script: 2, frame: 3, element: 4 };
/** The differences between two versions: rows { change: appeared | went away, kind, what, n }, the most telling first, at most 300. */
function compare(baseHtml, html) {
  const A = typeof baseHtml === 'string' ? parts(baseHtml) : baseHtml; const B = typeof html === 'string' ? parts(html) : html; const rows = [];
  const kindOf = (k) => (/^script\b/.test(k) ? 'script' : /^shadow root/.test(k) ? 'shadow root' : /^(iframe|frame|embed)\b/.test(k) ? 'frame' : 'element');
  for (const [field, kind] of [['texts', 'text'], ['els', null]]) { const a = A[field], b = B[field]; for (const [k, v] of b) { const d = v - (a.get(k) || 0); if (d > 0) rows.push({ change: 'appeared', kind: kind || kindOf(k), what: k, n: d }); } for (const [k, v] of a) { const d = v - (b.get(k) || 0); if (d > 0) rows.push({ change: 'went away', kind: kind || kindOf(k), what: k, n: d }); } }
  rows.sort((x, y) => (ORDER[x.kind] - ORDER[y.kind]) || (x.change < y.change ? -1 : x.change > y.change ? 1 : 0));
  const totals = { text_appeared: 0, text_went: 0, elements_added: 0, elements_removed: 0 }; for (const r of rows) { if (r.kind === 'text') totals[r.change === 'appeared' ? 'text_appeared' : 'text_went'] += r.n; else totals[r.change === 'appeared' ? 'elements_added' : 'elements_removed'] += r.n; }
  return { rows: rows.slice(0, MAX_ROWS), rows_total: rows.length, totals };
}

/** For each DOM snapshot of a case: its differences from the snapshot before it of the same address on that tab, and from the HTML served
 *  for that address, read from the case's files. A budget keeps what goes into the viewer bounded; what is left out is said. */
function viewerPageChanges(artifacts, caseDir, inside, budget = 2 * 1024 * 1024) {
  const out = {}; if (!caseDir || !Array.isArray(artifacts)) return out; const cache = new Map(); let used = 0;
  const read = (a) => { if (!a || !a.path) return null; if (cache.has(a.sha256 || a.artifact_id)) return cache.get(a.sha256 || a.artifact_id); let p = null; try { const t = fs.readFileSync(inside ? inside(caseDir, a.path) : path.join(caseDir, a.path), 'utf8'); p = parts(t); } catch (_) { p = null; } cache.set(a.sha256 || a.artifact_id, p); return p; };
  const at = (a) => Date.parse(a.created_utc || '') || 0; const noHash = (u) => String(u || '').split('#')[0];
  const html = artifacts.filter((a) => /html/i.test(a.mime || '') && (a.kind === 'dom' || a.kind === 'response-body')).sort((x, y) => at(x) - at(y));
  for (const a of html) {
    if (a.kind !== 'dom') continue; const earlier = html.filter((x) => x !== a && x.tab_id === a.tab_id && at(x) <= at(a));
    const prev = earlier.filter((x) => x.kind === 'dom' && noHash(x.page_url) === noHash(a.page_url)).pop(); const served = earlier.filter((x) => x.kind === 'response-body' && noHash(x.source_url) === noHash(a.page_url)).pop();
    const list = []; for (const base of [prev, served]) { if (!base) continue; if (used >= budget) { list.push({ base: base.artifact_id, omitted: 'the comparison budget of this viewer was used up' }); continue; } const B = read(a), A = read(base); if (!A || !B) { list.push({ base: base.artifact_id, omitted: 'one of the two files could not be read' }); continue; } const c = compare(A, B); used += JSON.stringify(c).length; list.push({ base: base.artifact_id, base_kind: base.kind === 'dom' ? 'snapshot' : 'served', ...c }); }
    if (list.length) out[a.artifact_id] = list;
  }
  return out;
}

module.exports = { parse, parts, compare, viewerPageChanges };
