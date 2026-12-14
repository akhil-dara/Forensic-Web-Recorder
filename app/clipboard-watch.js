'use strict';
// Text a page reads from the clipboard (navigator.clipboard.readText) is the analyst's own clipboard: the journal keeps only its
// length and hash. To still notice when a page sends that text somewhere, the page preload hands the text it read to the main
// process, which keeps it in memory for the life of the case only and checks outgoing request addresses, bodies, beacons, socket
// frames and decoded bodies for it, in the forms app/secret-watch.js recognises (as written, URL- or form-encoded, base64,
// character codes, or inside a payload encoded as a whole). What is journaled is the fact: the read event, the text's length and
// SHA-256 prefix, how many characters matched, how it was written, where it went. Never the text.
//
// Any destination counts (a page that reads the clipboard and uploads it to its own server has still sent it). Text of 8
// characters or more, compared up to its first 256, also trimmed and JSON-escaped; a match is the whole compared text, or at
// least 64 characters of it. The request that carried it is journaled as sent, so the text is in that request event.
// Payloads are kept for 15 s, so a read that is reported after the request that carried it is still matched.
// Pure logic, no Electron: main.js feeds it and records what it returns.

const crypto = require('node:crypto');
const { matchPayload } = require('./secret-watch');
const { siteOf } = require('../lib/case-model');

const MIN_LENGTH = 8;
const COMPARED = 256;
const MIN_MATCH = 64;
const RECENT_MS = 15000;
/** The address a finding names, without its query: a path that itself holds the text is withheld, since the event never holds the text. */
function withheld(base, variants) { const holds = (variants || []).some((x) => x.v.length >= 8 && base.includes(x.v.slice(0, 64))); return holds ? base.replace(/^([a-z][a-z0-9+.-]*:\/\/[^/]*).*$/i, '$1') + '/[path withheld: it holds the matched text]' : base.slice(0, 500); }
const MAX_RECENT = 300;
const MAX_READS = 100;
const MAX_REPORTS = 25;      // per read text and destination host

function hostOf(url) { try { return new URL(url).hostname; } catch (_) { return ''; } }

// text whose hash could be reversed by trying values (app/page-preload.js guessable): 12 characters or fewer, or 19 digits or fewer
function guessable(text) { const t = String(text || ''); return t.length <= 12 || (/^[0-9 .-]+$/.test(t) && t.replace(/[^0-9]/g, '').length <= 19); }

class ClipboardWatch {
  constructor() { this.reads = new Map(); this.events = new Map(); this.recent = []; this.reported = new Map(); }

  /** Text the page read: { text, pageUrl }. Returns findings for payloads already seen. */
  note(tabId, p) {
    if (!tabId || !p || typeof p.text !== 'string') return [];
    const full = p.text; if (full.trim().length < MIN_LENGTH) return [];
    const sha = crypto.createHash('sha256').update(full).digest('hex');
    const pageHost = hostOf(p.pageUrl || '');
    const value = full.slice(0, COMPARED); const variants = [{ v: value, how: '' }]; const trimmed = full.trim().slice(0, COMPARED); if (trimmed !== value) variants.push({ v: trimmed, how: 'trimmed' }); const js = JSON.stringify(value).slice(1, -1); if (js !== value) variants.push({ v: js, how: 'JSON-escaped' });
    const entry = { tabId, value, variants, length: full.length, sha, pageHost, pageSite: pageHost ? siteOf(pageHost) : '', at: Date.now() };
    const key = `${tabId}|${sha}`; this.reads.delete(key); this.reads.set(key, entry);
    if (this.reads.size > MAX_READS) this.reads.delete(this.reads.keys().next().value);
    this.recent = this.recent.filter((r) => entry.at - r.at < RECENT_MS);
    const found = [];
    for (const r of this.recent) if (r.tabId === tabId) { const f = this.match(entry, r); if (f) found.push(f); }
    return found;
  }

  /** The journal event that recorded the read (clipboard-read, result phase, whose content_hash is the full SHA-256). */
  linkEvent(tabId, contentHash, eventId) { if (tabId && contentHash && eventId && !this.events.has(`${tabId}|${contentHash}`)) { this.events.set(`${tabId}|${contentHash}`, eventId); if (this.events.size > MAX_READS * 2) this.events.delete(this.events.keys().next().value); } }

  /** A read event that holds no hash (short or digit-only text): linked to the newest read of that length on the tab not yet linked. */
  linkEventByLength(tabId, length, eventId) { if (!tabId || !eventId) return; const list = [...this.reads.values()]; for (let i = list.length - 1; i >= 0; i--) { const e = list[i]; const k = `${e.tabId}|${e.sha}`; if (e.tabId === tabId && e.length === length && !this.events.has(k)) { this.events.set(k, eventId); return; } } }
  /** An outgoing payload: { tabId, where, text, url, refEventId }. Returns findings (no text). */
  outgoing(item) {
    if (!item || !item.tabId || !item.text) return [];
    const r = { ...item, text: String(item.text).slice(0, 262144), at: item.at || Date.now() };
    this.recent.push(r); if (this.recent.length > MAX_RECENT) this.recent.shift();
    const found = [];
    for (const e of this.reads.values()) if (e.tabId === r.tabId) { const f = this.match(e, r); if (f) found.push(f); }
    return found;
  }

  match(e, r) {
    let m = null; for (const x of e.variants) { const y = matchPayload(x.v, r); if (!y || (y.matched < x.v.length && y.matched < MIN_MATCH)) continue; const whole = y.matched === x.v.length; if (!m || (whole && !m.whole) || (whole === m.whole && y.matched > m.matched)) m = { matched: whole ? e.length : Math.min(y.matched, e.length), encoding: x.how ? (y.encoding === 'as written' ? x.how : `${x.how}, ${y.encoding}`) : y.encoding, whole }; }
    if (!m) return null;
    const fullHost = hostOf(r.url); const inHost = (s) => e.variants.some((x) => x.v.length >= 8 && s.includes(x.v.slice(0, 64).toLowerCase()));
    /* a host name that holds the text is withheld too (DNS-style exfiltration): only its site, when the site itself does not hold it */
    const hostHolds = Boolean(fullHost) && inHost(fullHost); const siteHost = hostHolds ? siteOf(fullHost) : ''; const host = hostHolds ? (siteHost && !inHost(siteHost) ? siteHost : '[withheld: the host name holds the matched text]') : fullHost;
    const rk = `${e.tabId}|${e.sha}|${host}`; const prior = this.reported.get(rk) || { count: 0, refs: new Set() };
    if (prior.refs.has(r.refEventId) || prior.count >= MAX_REPORTS) return null;
    prior.count += 1; prior.refs.add(r.refEventId); this.reported.set(rk, prior);
    const known = Boolean(fullHost && e.pageSite); const other = known && siteOf(fullHost) !== e.pageSite;
    const whole = m.whole;
    return {
      tab_id: e.tabId, read_event_id: this.events.get(`${e.tabId}|${e.sha}`) || undefined, page_host: e.pageHost,
      value_length: e.length, value_sha256: guessable(e.value) ? undefined : e.sha.slice(0, 16), value_hash_withheld: guessable(e.value) ? 'short or digit-only text: a hash of it could be reversed by trying values' : undefined, matched_chars: m.matched, whole_value: whole, encoding: m.encoding,
      where: r.where, url: hostHolds ? String(r.url || '').replace(/^([a-z][a-z0-9+.-]*:\/\/).*$/i, '$1') + '[host withheld: it holds the matched text]' : withheld(String(r.url || '').split(/[?#]/)[0], e.variants), host, other_site: known ? other : undefined, ref_event_id: r.refEventId || undefined, occurrence: prior.count,
      note: `${whole ? 'The text' : `The first ${m.matched} of ${e.length} characters of the text`} a script on ${e.pageHost || 'the page'} read from the clipboard appeared ${r.where}${r.hint ? (hostHolds ? ` (under ${host})` : '') : host ? ` of a request to ${host}` : ''}${other ? ', another site' : ''}${m.encoding !== 'as written' ? `, ${m.encoding}` : ''}. ${r.hint ? `A ${r.hint} hint asks the browser to look the name up ahead of any request, which sends the name to the DNS resolver and the servers that answer for that domain. This event does not hold the text, only its length and SHA-256 prefix; the hint it cites is journaled as the page wrote it.` : 'This event does not hold the text, only its length and SHA-256 prefix; the request it cites is journaled as it was sent.'}`
    };
  }

  clear() { this.reads.clear(); this.events.clear(); this.recent = []; this.reported.clear(); }
}

/** F40: what the clipboard bar says about text a page wrote: lines, invisible or direction characters, and long runs of spaces (counted on the whole text). */
/** The invisible or direction characters, built from code points so the source holds none of them. */
const INVISIBLE_RANGES = [[0x200B, 0x200F], [0x202A, 0x202E], [0x2060, 0x2064], [0x2066, 0x2069], [0x2028, 0x2029], [0x061C, 0x061C], [0x180E, 0x180E], [0xFEFF, 0xFEFF], [0x00AD, 0x00AD], [0x0000, 0x0008], [0x000B, 0x000C], [0x000E, 0x001F], [0x007F, 0x009F], [0xE0000, 0xE007F]];
function invisibleRe() { return new RegExp('[' + INVISIBLE_RANGES.map((r) => String.fromCodePoint(r[0]) + '-' + String.fromCodePoint(r[1])).join('') + ']', 'gu'); }
function spaceRunRe(n) { return new RegExp('[' + [0x20, 0xA0, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200A, 0x202F, 0x205F, 0x3000].map((c) => String.fromCodePoint(c)).join('') + ']{' + n + ',}', 'gu'); }
function clipStats(text) { const t = String(text || ''); const lines = t.replace(/(\r\n|\r|\n)$/, '').split(/\r\n|\r|\n/).length; return { lines, invisible: (t.match(invisibleRe()) || []).length, long_space_runs: (t.match(spaceRunRe(8)) || []).length }; }
/** Which clipboard writes of a tab belong to one copy. A page's copy handler can give three writes within milliseconds: a copied
 *  selection (how the page starts a copy; often one invisible character), the text as text/plain, and the same text in markup as
 *  text/html. For a write as it arrives (hash, event_id, method, format, length) this says which earlier write it is another flavour of
 *  (flavour_of), which other flavour came before it (also), and which earlier writes are now part of it (absorbs: their hashes).
 *  st is the tab's state, kept by the caller; writes more than 1.5 s apart are separate copies. */
function linkClipWrite(st, w, now) {
  const fmt = String(w.format || '').toLowerCase(); const sel = /selection/i.test(String(w.method || '')); const plain = !sel && (!fmt || fmt === 'text/plain' || fmt === 'text'); const fresh = (x) => Boolean(x) && now - x.at <= 1500; const out = { flavour_of: null, also: null, absorbs: [] };
  if (sel) { st.sel = { at: now, hash: w.hash, event_id: w.event_id }; return out; }
  if (plain) { if (fresh(st.other)) { out.absorbs.push(st.other.hash); out.also = { format: st.other.format, length: st.other.length, event_id: st.other.event_id }; st.other = null; } if (fresh(st.sel) && /setData/i.test(String(w.method || ''))) { out.absorbs.push(st.sel.hash); st.sel = null; } st.plain = { at: now, hash: w.hash, event_id: w.event_id }; return out; }
  if (fresh(st.plain)) out.flavour_of = { hash: st.plain.hash, event_id: st.plain.event_id }; else st.other = { at: now, hash: w.hash, event_id: w.event_id, format: fmt, length: w.length };
  return out;
}
module.exports = { clipStats, linkClipWrite, ClipboardWatch, MIN_LENGTH, MIN_MATCH };
