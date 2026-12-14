'use strict';
// Values a page script writes to cookies (document.cookie) and to localStorage/sessionStorage are journaled only as length and hash
// (they can be tokens). To still notice when such a value is sent to another site, the page hook hands the current value to the
// main process, which keeps it in memory for the life of the case only and looks for it in outgoing request addresses, bodies,
// beacons, socket frames and decoded bodies. What is journaled is the fact: the store, the key, the value's length and hash,
// where it appeared and where it went. Never the value.
//
// Only identifier-like values (8 to 400 characters, 5+ distinct characters, not a plain number, not a URL) and only requests to a
// site other than the page that wrote it; matched as whole tokens, so a value inside a longer value does not count.
// Pure logic, no Electron: main.js feeds it and records what it returns.

const crypto = require('node:crypto');
const { siteOf } = require('../lib/case-model');

const MAX_VALUES = 500;
const MAX_REPORTS = 25;      // per value and destination host

function hostOf(url) { try { return new URL(url).hostname; } catch (_) { return ''; } }
// an identifier mixes letters and digits; words, dates, paths, lists and addresses are not identifiers
function idLike(v) { if (v.length < 8 || v.length > 400 || !/[A-Za-z]/.test(v) || !/[0-9]/.test(v) || /[\s,;:]/.test(v) || /^\//.test(v) || /^\d{4}-\d{2}-\d{2}/.test(v) || /^[a-z][a-z0-9+.-]*:\/\//i.test(v)) return false; return new Set(v).size >= 5; }
function tokensOf(text) { const out = new Set(); const flat = String(text).slice(0, 262144).replace(/%25/gi, '%').replace(/%[0-9a-f]{2}/gi, ' '); for (const m of flat.matchAll(/[A-Za-z0-9._~-]{8,}/g)) out.add(m[0]); return out; }

// the address a finding names: no query or fragment, and no path that holds the stored value itself
function addressWithout(url, e) { const base = String(url).split(/[?#]/)[0]; const m = /^([a-z][a-z0-9+.-]*:\/\/[^\/]*)(\/.*)?$/i.exec(base); if (!m || !m[2]) return base.slice(0, 500); let path = m[2]; try { path = decodeURIComponent(m[2]); } catch (_) { /* as written */ } return (path.includes(e.value) || m[2].includes(e.enc) ? m[1] + '/[path withheld: it holds the value]' : base).slice(0, 500); }

class ValueWatch {
  constructor() { this.values = new Map(); this.reported = new Map(); }

  /** A value a script wrote: { kind: 'storage'|'cookie', store, key, value, valueHash, pageUrl }. */
  note(tabId, p) {
    if (!tabId || !p || typeof p.value !== 'string') return;
    let v = p.value; try { if (/%[0-9a-f]{2}/i.test(v)) v = decodeURIComponent(v); } catch (_) { /* as written */ } v = v.replace(/^"|"$/g, '');
    if (!idLike(v)) return;
    const pageHost = hostOf(p.pageUrl || '');
    const key = `${tabId}|${p.kind}|${p.store}|${p.key}`;
    const entry = { tabId, kind: p.kind === 'cookie' ? 'cookie' : 'storage', store: String(p.store || '').slice(0, 40), key: String(p.key || '').slice(0, 120), value: v, token: /^[A-Za-z0-9._~-]+$/.test(v), enc: encodeURIComponent(v), valueHash: String(p.valueHash || '').slice(0, 32), sha: crypto.createHash('sha256').update(v).digest('hex').slice(0, 16), pageHost, pageSite: pageHost ? siteOf(pageHost) : '', at: Date.now(), eventId: null };
    const prior = this.values.get(key); if (prior && prior.valueHash === entry.valueHash) { entry.eventId = prior.eventId; }
    this.values.delete(key); this.values.set(key, entry);
    if (this.values.size > MAX_VALUES) this.values.delete(this.values.keys().next().value);
  }

  /** The journal event that recorded the write (storage-write or cookie-write), so findings can cite it. */
  linkEvent(tabId, kind, store, key, valueHash, eventId) {
    const e = this.values.get(`${tabId}|${kind}|${store}|${key}`); if (e && (!valueHash || e.valueHash === String(valueHash)) && !e.eventId) e.eventId = eventId;
  }

  /** An outgoing payload: { tabId, where, text, url, refEventId }. Returns findings (no values). */
  outgoing(item) {
    if (!item || !item.text || !item.url) return [];
    /* a peer channel (WebRTC data channel, WebTransport) carries the message out of the browser to the connection's peer, whatever the site */
    const peer = item.peer === true; const host = peer ? '' : hostOf(item.url); if (!peer && !host) return []; const site = peer ? '' : siteOf(host);
    let toks = null; const found = [];
    for (const e of this.values.values()) {
      if (!e.pageSite || (!peer && e.pageSite === site)) continue;
      if (item.hint) { /* a host name: whole labels, without case, as DNS compares them */ if (!toks) toks = new Set(String(item.text).toLowerCase().split('.')); if (!toks.has(e.value.toLowerCase())) continue; }
      else if (e.token) { if (!toks) toks = tokensOf(item.text); if (!toks.has(e.value)) continue; }
      else { const t = String(item.text).slice(0, 262144); if (!t.includes(e.value) && !t.includes(e.enc)) continue; }
      const rk = `${e.tabId}|${e.kind}|${e.store}|${e.key}|${host || item.url}`; const n = (this.reported.get(rk) || 0) + 1; if (n > MAX_REPORTS) continue; this.reported.set(rk, n);
      found.push({
        tab_id: item.tabId || e.tabId, source_tab_id: e.tabId, value_kind: e.kind, store: e.store, key: e.key, value_length: e.value.length, value_sha256: e.sha,
        set_event_id: e.eventId || undefined, page_host: e.pageHost, host: host || undefined, where: item.where, url: addressWithout(item.url, e), ref_event_id: item.refEventId || undefined, occurrence: n,
        note: `The value a script on ${e.pageHost} wrote to ${e.kind === 'cookie' ? `the cookie "${e.key}"` : `${e.store} key "${e.key}"`} (${e.value.length} characters) appeared ${peer ? `${item.where}, which goes to ${item.rtc ? 'the connection’s peer; the peer’s address is not part of the message (the connection’s ICE candidates are recorded with it)' : 'a WebTransport server whose address was not recorded'}. This event does not hold the value, only its length and SHA-256 prefix.` : item.hint ? `${item.where} (under ${siteOf(host) || host}), another site, as a whole label compared without case. A ${item.hint} hint asks the browser to look the name up ahead of any request, which sends the name to the DNS resolver and the servers that answer for that domain. This event does not hold the value, only its length and SHA-256 prefix; the hint it cites is journaled as the page wrote it.` : `${item.where}${item.message ? ` to ${host}` : ` of a request to ${host}`}, another site. This event does not hold the value, only its length and SHA-256 prefix; the request it cites is journaled as it was sent.`}`
      });
    }
    return found;
  }

  clear() { this.values.clear(); this.reported.clear(); }
}

module.exports = { ValueWatch, idLike, tokensOf };
