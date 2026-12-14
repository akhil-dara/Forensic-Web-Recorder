'use strict';
// Text shown on the page, sent somewhere. A script can take what a visitor sees (balances, messages, addresses) by reading the
// page's text (document.body.innerText, textContent) and sending it as plain text, which the page-HTML check does not recognise.
// The main process hands this module the visible text of each DOM snapshot it saves (scripts, styles and tags removed, entities
// decoded, whitespace collapsed) and every outgoing payload; it reports a payload that carries a long run of that text. Nothing is
// read from the page for this (no page hook): the text comes from the recorder's own snapshots, so text added after the last snapshot
// is not known. What is journaled is the fact: where the text went, roughly how much of it, and which snapshot it matched; never
// the text (a victim's page can show personal data). Pure logic, no Electron.

const crypto = require('node:crypto');
const { payloadViews, siteOf } = require('../lib/case-model');

const WIN = 64;              // characters per window
const STEP = 32;             // windows overlap by half
const MIN_WINDOWS = 4;       // at least this many page windows found in one payload (about 160 characters or more)
const MAX_PAGE_TEXT = 300000;
const LETTERS = new RegExp('[A-Za-z' + String.fromCharCode(0xc0) + '-' + String.fromCharCode(0xffff) + ']{3}'); // a window with some letters, not only digits and punctuation
const MAX_REPORTS = 10;      // per tab and destination host
const MAX_MARKUP_REPORTS = 40; // per tab and destination host (a snapshot sent in pieces is many payloads)
const RECENT_MS = 60000;     // a payload sent up to this long before a snapshot is checked against it when the snapshot arrives
const RECENT_CHARS = 4000000; // in memory, all tabs together
// The page's markup too. A script that sends document.body.innerHTML, a form's markup, or the document cut into pieces
// sends no outer tag (a doctype, <html>, <body>...</body>: what the page-HTML check knows a document by), and its text is broken up
// by tags, so the windows of visible text above do not match it. The snapshot's markup (comments and the contents of script and
// style elements taken out, whitespace collapsed) is cut into the same overlapping windows; a window counts only when it is
// markup (a whole tag in it, or a tag's end and an attribute), so a run inside an address, a text or a JSON value is never one.
const MIN_MARKUP_WINDOWS = 6; // about 220 characters of the page's markup in one payload
const MAX_MARKUP = 4000000;
const SNAPSHOTS_KEPT = 3;     // per tab
// The page's text sent as separate runs. A script can send what a page shows as a list of its runs of text (headlines as
// a JSON array, as api.panxo.ai got them on independent.co.uk; the text as Markdown with its links between the runs, as a chat
// service got it on newrelic.com): each run is shorter than MIN_WINDOWS windows, or is cut off from the next by quotes, link
// addresses or line breaks, so the windows above never match. A run is the text between two tags of the snapshot (one text node,
// whitespace collapsed), PIECE characters or more with a space and some letters in it; it is known by its first PIECE characters,
// looked for only where a word starts (not after a letter or a digit). MIN_PIECES different runs, MIN_PIECE_CHARS characters of
// them in all, in one payload are a finding. The title and other text of the document's head are not runs: every page view
// request carries a title.
const PIECE = 28; const MIN_PIECES = 6; const MIN_PIECE_CHARS = 240; const MAX_PIECES = 6000; const PIECE_KEPT = 240;
function entities(t) { return t.replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&#(\d{1,6});/g, (m, d) => { const n = Number(d); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' '; }).replace(/&#x([0-9a-f]{1,6});/gi, (m, h) => { const n = parseInt(h, 16); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' '; }).replace(/&amp;/gi, '&'); }
/** The runs of visible text of an HTML document: a Map from each run's first PIECE characters to the run (its first PIECE_KEPT characters). */
function textRunsOf(html) {
  const out = new Map(); const t = String(html || '').slice(0, 12000000).replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1\s*>/gi, '<x>');
  for (const part of t.split(/<[^>]*>/)) { if (part.length < PIECE) continue; const run = norm(entities(part)); if (run.length < PIECE || run.indexOf(' ') < 0 || !LETTERS.test(run)) continue; const k = run.slice(0, PIECE); if (!out.has(k)) { out.set(k, run.slice(0, PIECE_KEPT)); if (out.size >= MAX_PIECES) break; } }
  return out;
}
function wordChar(c) { return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122); }
const TAG_IN = /<\/?[a-z][^<>]*>/i; const TAG_EDGE = /[<>]/; const ATTR_IN = /[a-z-]=["']/i;
function markupOf(html) { return norm(String(html || '').slice(0, MAX_MARKUP).replace(/<!--[\s\S]*?-->/g, ' ').replace(/(<(script|style)\b[^>]*>)[\s\S]*?(<\/\2\s*>)/gi, '$1$3')); }
function markupWindow(w) { return TAG_IN.test(w) || (TAG_EDGE.test(w) && ATTR_IN.test(w)); }
/** JSON string escapes undone, for a body that carries markup as a JSON string (quotes as \", < as \u003c). */
function jsonUnescaped(t) { return t.replace(/\\u00([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(["\/'])/g, '$1').replace(/\\[nrt]/g, ' ').replace(/\\\\/g, '\\'); }

/** The visible text of an HTML document, as a reader would see it (approximately). */
function visibleTextOf(html) {
  let t = String(html || '').slice(0, 12000000);
  t = t.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<[^>]*>/g, ' ');
  t = t.replace(/&nbsp;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&#(\d{1,6});/g, (m, d) => { const n = Number(d); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' '; }).replace(/&#x([0-9a-f]{1,6});/gi, (m, h) => { const n = parseInt(h, 16); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' '; }).replace(/&amp;/gi, '&');
  return norm(t).slice(0, MAX_PAGE_TEXT);
}
/** The address with its path, query and fragment withheld: the matched text was in it (the request event keeps the address as sent). */
function withheldPath(u) { try { return new URL(String(u || '')).origin + '/[path withheld: it holds the matched text]'; } catch (_) { return ''; } }
function hostOf(u) { try { return new URL(String(u || '')).hostname; } catch (_) { return ''; } }
/** Addresses written in the page's HTML (src, href, srcset, poster), resolved against the page: the page's own markup named them. */
function markupAddresses(html, pageUrl) {
  const out = new Set(); const re = /[\s"'](?:src|href|srcset|poster|data-src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi; let m; let n = 0; const h = String(html || '').slice(0, 12000000);
  const add = (v) => { const t = v.trim().replace(/&amp;/gi, '&').replace(/&#38;/g, '&'); if (!t || /^(data|javascript|blob):/i.test(t)) return; try { out.add(new URL(t, pageUrl || undefined).href); } catch (_) { /* not an address */ } };
  while ((m = re.exec(h)) && n < 50000) { n += 1; const v = m[1] !== undefined ? m[1] : m[2]; if (/srcset/i.test(m[0].split('=')[0])) v.split(',').forEach((part) => add(part.trim().split(/\s+/)[0] || '')); else add(v); }
  return out;
}
function norm(t) { return String(t || '').replace(/\s+/g, ' ').trim(); }

class PageTextWatch {
  constructor() { this.pages = new Map(); this.reported = new Map(); this.recent = []; this.recentChars = 0; }
  /** A DOM snapshot's HTML for a tab: { tabId, html, reason, artifactId, pageUrl }. Returns findings for payloads sent shortly before it. */
  noteSnapshot(p) {
    if (!p || !p.tabId) return []; const text = visibleTextOf(p.html); const mk = markupOf(p.html); const markup = new Set(); for (let i = 0; i + WIN <= mk.length; i += STEP) { const w = mk.slice(i, i + WIN); if (markupWindow(w)) markup.add(w); }
    const pieces = textRunsOf(p.html);
    if (text.length < WIN * MIN_WINDOWS && markup.size < MIN_MARKUP_WINDOWS && pieces.size < MIN_PIECES) return [];
    const windows = new Set(); for (let i = 0; i + WIN <= text.length; i += STEP) { const w = text.slice(i, i + WIN); if (LETTERS.test(w)) windows.add(w); }
    // The last three different snapshots of a tab are kept (a single-page site shows a sign-in step and moves on: what a
    // script sends of that step is compared with the snapshot that held it, not only with the newest one)
    const page = { windows, markup, pieces, markupLength: mk.length, length: text.length, sha256: crypto.createHash('sha256').update(text).digest('hex'), markupSha: crypto.createHash('sha256').update(mk).digest('hex'), reason: p.reason || '', artifactId: p.artifactId || null, pageHost: hostOf(p.pageUrl), addresses: markupAddresses(p.html, p.pageUrl), at: Date.now() };
    const kept = (this.pages.get(p.tabId) || []).filter((x) => !(x.sha256 === page.sha256 && x.markupSha === page.markupSha)); kept.unshift(page); if (kept.length > SNAPSHOTS_KEPT) kept.length = SNAPSHOTS_KEPT; this.pages.set(p.tabId, kept);
    const now = Date.now(); const out = [];
    for (const r of this.recent) if (r.item.tabId === p.tabId && now - r.at <= RECENT_MS && !(r.matched && r.matchedMarkup)) { const f = this.matchPage(r.item, true, page).filter((x) => (x.kind === 'markup' ? !r.matchedMarkup : x.in_pieces ? !r.pieces : !r.matched)); for (const x of f) { if (x.kind === 'markup') r.matchedMarkup = true; else if (x.in_pieces) r.pieces = true; else r.matched = true; } out.push(...f); }
    return out;
  }
  /** An outgoing payload: { tabId, where, text, url, refEventId }. Returns page-text-sent findings. */
  outgoing(item) {
    if (!item || !item.tabId || !item.text) return [];
    const found = this.match(item, false); const text = found.some((x) => x.kind !== 'markup' && !x.in_pieces); const markup = found.some((x) => x.kind === 'markup'); /* Separate runs found now do not stand for a long run a later snapshot may show */ if (!text || !markup) this.remember(item, text, markup, found.some((x) => x.in_pieces)); return found;
  }
  remember(item, matched, matchedMarkup, pieces) {
    const n = Math.min(String(item.text).length, 262144); if (n < WIN * MIN_WINDOWS / 2) return; const now = Date.now();
    this.recent.push({ item: { ...item, text: String(item.text).slice(0, 262144) }, at: now, matched: Boolean(matched), matchedMarkup: Boolean(matchedMarkup), pieces: Boolean(pieces) }); this.recentChars += n;
    while (this.recent.length && (now - this.recent[0].at > RECENT_MS || this.recentChars > RECENT_CHARS)) { const r = this.recent.shift(); this.recentChars -= Math.min(String(r.item.text).length, 262144); }
  }
  /** Against the tab's kept snapshots, newest first: the first that gives a finding. */
  match(item, later) { for (const page of (this.pages.get(item.tabId) || [])) { const f = this.matchPage(item, later, page); if (f.length) return f; } return []; }
  matchPage(item, later, page) {
    if (!page) return [];
    // an address the page's own HTML names, loaded by the HTML parser (Chromium's initiator), such as an image whose file name is the
    // product title shown beside it: the page loaded what its markup names; no script read the page to send it
    if (item.where === 'in the address' && item.initiator && item.initiator.type === 'parser' && page.addresses && page.addresses.has(String(item.url || ''))) return [];
    const raw = String(item.text).slice(0, 262144); if (raw.length < WIN * MIN_WINDOWS / 2) return [];
    const forms = [['as written', norm(raw)]]; if (/%[0-9a-f]{2}/i.test(raw)) { try { forms.push(['URL-encoded', norm(decodeURIComponent(raw.replace(/[+]/g, ' ')))]); } catch (_) { /* not one URL-encoded string; decode its parts */ forms.push(['URL-encoded', norm(raw.replace(/[+]/g, ' ').replace(/(%[0-9a-f]{2})+/gi, (m) => { try { return decodeURIComponent(m); } catch (_) { return m; } }))]); } } try { for (const v of payloadViews(raw)) if (!v.fold && !/key log|backwards|reversed/.test(v.encoding)) forms.push([v.encoding, norm(v.text)]); } catch (_) { /* views are a refinement */ }
    let best = null;
    for (const [enc, t] of forms) { if (t.length < WIN) continue; let hits = 0; const seen = new Set(); for (let i = 0; i + WIN <= t.length; i++) { const w = t.slice(i, i + WIN); if (page.windows.has(w) && !seen.has(w)) { seen.add(w); hits += 1; i += STEP - 1; } } if (hits >= MIN_WINDOWS && (!best || hits > best.hits)) best = { hits, enc }; }
    const mark = this.matchMarkup(item, page, forms, later);
    if (!best) { const inPieces = this.matchPieces(item, page, forms, later); return inPieces.length ? inPieces.concat(mark) : mark; }
    const host = hostOf(item.url); const known = Boolean(host && page.pageHost); const other = known && siteOf(host) !== siteOf(page.pageHost);
    const rk = item.tabId + '|' + host; const n = (this.reported.get(rk) || 0) + 1; if (n > MAX_REPORTS) return []; this.reported.set(rk, n);
    const approx = best.hits * STEP + (WIN - STEP);
    return [{ tab_id: item.tabId, host, url: (item.where === 'in the address' ? withheldPath(item.url) : String(item.url || '').split(/[?#]/)[0]).slice(0, 500), where: item.where, encoding: best.enc, matched_windows: best.hits, approx_chars: approx, page_text_length: page.length, page_text_sha256: page.sha256.slice(0, 16), snapshot_reason: page.reason, snapshot_artifact_id: page.artifactId || undefined, snapshot_after_request: later || undefined, page_host: page.pageHost || undefined, other_site: known ? other : undefined, ref_event_id: item.refEventId || undefined, occurrence: n,
      note: `About ${approx} characters of the text shown on the page (from the recorder's ${page.reason || 'last'} snapshot of ${page.length} characters${later ? ', taken after the request was sent' : ''}) appeared ${item.where}${host ? ` of a request to ${host}` : ''}${best.enc !== 'as written' ? `, ${best.enc}` : ''}. The text is not kept here; the request it cites is journaled as it was sent.` }].concat(mark);
  }
  /** Runs of the page's text, each on its own, in a payload (in_pieces: journaled as page-text-sent). */
  matchPieces(item, page, forms, later) {
    if (!page.pieces || page.pieces.size < MIN_PIECES) return [];
    const all = forms.slice(); for (const [enc, t] of forms) if (t.indexOf('\\') >= 0 && /\\["\/unrt]/.test(t)) all.push([enc === 'as written' ? 'inside a JSON string' : enc + ', inside a JSON string', norm(jsonUnescaped(t))]);
    let best = null;
    for (const [enc, t] of all) { if (t.length < MIN_PIECE_CHARS) continue; let n = 0; let chars = 0; const seen = new Set();
      for (let i = 0; i + PIECE <= t.length; i++) { if (i > 0 && wordChar(t.charCodeAt(i - 1))) continue; const c = t.charCodeAt(i); if (c === 32) continue; const k = t.substr(i, PIECE); const run = page.pieces.get(k); if (run === undefined || seen.has(k)) continue; seen.add(k); let len = PIECE; while (len < run.length && t.charCodeAt(i + len) === run.charCodeAt(len)) len += 1; n += 1; chars += len; i += len - 1; }
      if (n >= MIN_PIECES && chars >= MIN_PIECE_CHARS && (!best || n > best.n)) best = { n, chars, enc }; }
    if (!best) return [];
    const host = hostOf(item.url); const known = Boolean(host && page.pageHost); const other = known && siteOf(host) !== siteOf(page.pageHost);
    const rk = item.tabId + '|' + host; const count = (this.reported.get(rk) || 0) + 1; if (count > MAX_REPORTS) return []; this.reported.set(rk, count);
    return [{ tab_id: item.tabId, host, url: (item.where === 'in the address' ? withheldPath(item.url) : String(item.url || '').split(/[?#]/)[0]).slice(0, 500), where: item.where, encoding: best.enc, in_pieces: true, matched_pieces: best.n, approx_chars: best.chars, page_text_length: page.length, page_text_runs: page.pieces.size, page_text_sha256: page.sha256.slice(0, 16), snapshot_reason: page.reason, snapshot_artifact_id: page.artifactId || undefined, snapshot_after_request: later || undefined, page_host: page.pageHost || undefined, other_site: known ? other : undefined, ref_event_id: item.refEventId || undefined, occurrence: count,
      note: `${best.n} separate runs of the text shown on the page, about ${best.chars} characters in all (each the start of one run of text between two tags in the recorder's ${page.reason || 'last'} snapshot, ${PIECE} characters or more, found where a word starts${later ? '; the snapshot was taken after the request was sent' : ''}), appeared ${item.where}${host ? ` of a request to ${host}` : ''}${best.enc !== 'as written' ? `, ${best.enc}` : ''}. The text is not kept here; the request it cites is journaled as it was sent.` }];
  }
  /** The page's markup in a payload (kind 'markup': journaled as page-markup-sent). */
  matchMarkup(item, page, forms, later) {
    if (!page.markup || page.markup.size < MIN_MARKUP_WINDOWS) return [];
    // the page's own document coming back to its server is not looked at here: only what the page sends
    const all = forms.slice(); for (const [enc, t] of forms) if (t.indexOf('\\') >= 0 && /\\["\/u]/.test(t)) all.push([enc === 'as written' ? 'inside a JSON string' : enc + ', inside a JSON string', norm(jsonUnescaped(t))]);
    let best = null;
    for (const [enc, t] of all) { if (t.length < WIN || t.indexOf('<') < 0) continue; let hits = 0; const seen = new Set(); for (let i = 0; i + WIN <= t.length; i++) { const w = t.slice(i, i + WIN); if (page.markup.has(w) && !seen.has(w)) { seen.add(w); hits += 1; i += STEP - 1; } } if (hits >= MIN_MARKUP_WINDOWS && (!best || hits > best.hits)) best = { hits, enc }; }
    if (!best) return [];
    const host = hostOf(item.url); const known = Boolean(host && page.pageHost); const other = known && siteOf(host) !== siteOf(page.pageHost);
    const rk = item.tabId + '|' + host + '|markup'; const n = (this.reported.get(rk) || 0) + 1; if (n > MAX_MARKUP_REPORTS) return []; this.reported.set(rk, n);
    const approx = best.hits * STEP + (WIN - STEP);
    return [{ kind: 'markup', tab_id: item.tabId, host, url: (item.where === 'in the address' ? withheldPath(item.url) : String(item.url || '').split(/[?#]/)[0]).slice(0, 500), where: item.where, encoding: best.enc, matched_windows: best.hits, approx_chars: approx, page_markup_length: page.markupLength, snapshot_reason: page.reason, snapshot_artifact_id: page.artifactId || undefined, snapshot_after_request: later || undefined, page_host: page.pageHost || undefined, other_site: known ? other : undefined, ref_event_id: item.refEventId || undefined, occurrence: n,
      note: `About ${approx} characters of the page's own markup (its HTML as in the recorder's ${page.reason || 'last'} snapshot, ${page.markupLength} characters without scripts and styles${later ? ', taken after the request was sent' : ''}) appeared ${item.where}${host ? ` of a request to ${host}` : ''}${best.enc !== 'as written' ? `, ${best.enc}` : ''}. The markup is not kept here; the request it cites is journaled as it was sent.` }];
  }
  clear() { this.pages.clear(); this.reported.clear(); this.recent = []; this.recentChars = 0; }
}

module.exports = { PageTextWatch, visibleTextOf, markupOf, markupAddresses, textRunsOf, WIN, STEP, MIN_WINDOWS, MIN_MARKUP_WINDOWS, PIECE, MIN_PIECES, MIN_PIECE_CHARS };
