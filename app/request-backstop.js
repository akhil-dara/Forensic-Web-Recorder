'use strict';
// Requests the network layer made with no DevTools network event for them. Checked in A fetch(keepalive) and a
// navigator.sendBeacon sent from pagehide, while a page navigates itself away, reach the server and leave no Network event in the
// tab's DevTools target, so they were missing from the journal (a key logger that flushes its buffer as the page is left).
// The case session's webRequest sees every request of the case partition. Each DevTools network event for a method and address
// accounts for one such request of that tab (any tab, when the request belongs to none) sent within 2 minutes of it, either side:
// a page can queue a request long after DevTools reports it (13 to 29 s on a real site), and DevTools events can reach
// the journal seconds after the network layer is done. With a body on both sides the bodies must agree. A request no DevTools event
// is left to account for is journaled from here, decided 20 s after it ended, or at finish once DevTools is detached.
// Observed only: nothing is changed, delayed on purpose or blocked.
// Pure logic, no Electron: main.js feeds it and records what it returns.

const MAX_BODY = 2 * 1024 * 1024;
const MAX_PENDING = 5000;
// How much longer to wait before deciding that no DevTools event names a request: until the request is 5 s older than
// DevTools was last seen to be behind, and no longer than 3 minutes in all; 0 when the decision can be made now.
function decisionDelay(waitedMs, behindMs) { const w = Math.max(0, Number(waitedMs) || 0); const b = Math.max(0, Number(behindMs) || 0); return w < b + 5000 && w < 180000 ? Math.min(30000, b + 5000 - w, 180000 - w) : 0; }
const WINDOW_MS = 120000;   // a DevTools event within 2 minutes of the send, either side, can account for it
const BODY_COMPARED = 4096;

/** A body as compared: its first 4 KiB, or null (unknown) when there is none or it is not clean text (binary bodies can be written differently by DevTools and by the network layer). */
function comparable(t) { if (typeof t !== 'string' || !t.length) return null; const x = t.slice(0, BODY_COMPARED); return x.indexOf(String.fromCharCode(0xFFFD)) >= 0 ? null : x; }

function keyOf(method, url) { return String(method || 'GET').toUpperCase() + ' ' + String(url || '').split('#')[0]; }

/** The text of a webRequest uploadData list: bytes parts as UTF-8, files and blobs named, at most 2 MiB. blobs: the bytes
 *  of blob parts read from the session by their id (a beacon sent as a Blob gives only the id here), a Map of id to Buffer. */
function uploadText(uploadData, blobs) {
  if (!Array.isArray(uploadData) || !uploadData.length) return null;
  const parts = []; let size = 0; let kept = 0; let truncated = false; let other = 0;
  for (const u of uploadData) {
    const got = u && u.bytes && typeof u.bytes.length === 'number' ? u.bytes : u && u.blobUUID && blobs && blobs.get(u.blobUUID) ? blobs.get(u.blobUUID) : null; if (got) { const b = Buffer.from(got); size += b.length; if (kept < MAX_BODY) { parts.push(b); kept += b.length; } else truncated = true; }
    else other += 1;
  }
  let buf = Buffer.concat(parts); if (buf.length > MAX_BODY) { buf = buf.subarray(0, MAX_BODY); truncated = true; }
  // A body that is not text (a gzip-compressed session-recording upload, as posthog.com sends when it is left) is also kept as
  // its exact bytes, base64: read as UTF-8 its bytes are lost, and nothing can be decoded from it
  const text = buf.toString('utf8'); const exact = Buffer.from(text, 'utf8').equals(buf) ? undefined : buf.toString('base64');
  const out = { text, bytes: size, truncated, other_parts: other }; if (exact) out.base64 = exact; return out;
}

class RequestBackstop {
  constructor() { this.seen = new Map(); this.pending = new Map(); this.pages = []; this.workers = []; this.repeats = {}; }

  /** A SharedWorker a tab created (its script address, from the page hook): its requests carry that script as their referrer. */
  sawSharedWorker(tabId, url, at = Date.now()) { if (!tabId || !url) return; this.workers.push({ tabId, url: String(url).split('#')[0], at }); if (this.workers.length > 500) this.workers.splice(0, 100); }

  /** A page a tab showed (did-navigate): used to attribute a request that arrives with no web contents, by its referrer. */
  sawPage(tabId, url, at = Date.now()) { if (!tabId || !url) return; this.pages.push({ tabId, url: String(url).split('#')[0], at }); if (this.pages.length > 2000) this.pages.splice(0, 500); }

  /** The one tab that showed the referring page in the last 5 minutes (exact address first, then origin), or null. */
  tabByReferrer(referrer, now = Date.now()) {
    const r = String(referrer || '').split('#')[0]; if (!/^https?:/i.test(r)) return null; const recent = this.pages.filter((p) => now - p.at < 300000);
    const one = (list) => { const tabs = [...new Set(list.map((p) => p.tabId))]; return tabs.length === 1 ? tabs[0] : null; };
    const exact = recent.filter((p) => p.url === r); if (exact.length) return one(exact) ? { tabId: one(exact), how: 'the referring page was shown in this tab, and in no other' } : null;
    const workers = this.workers.filter((w) => w.url === r && now - w.at < 1800000); if (workers.length) return one(workers) ? { tabId: one(workers), how: 'the referrer is the script of a SharedWorker this tab created, and no other tab created it' } : null;
    let origin = ''; try { origin = new URL(r).origin; } catch (_) { return null; } if (r !== origin && r !== origin + '/') return null;
    const same = recent.filter((p) => { try { return new URL(p.url).origin === origin; } catch (_) { return false; } }); const t = one(same);
    return t ? { tabId: t, how: 'the referrer gave only the origin, and only this tab showed a page of that origin in the last 5 minutes' } : null;
  }

  /** A DevTools event that names a request: its tab, method, address, when it was journaled, and its body when DevTools gave one. */
  sawDevtools(tabId, method, url, at = Date.now(), body = null, opts = null) {
    // Opts.bodyMissing says DevTools named a request that has a body and could not give it (a beacon sent as a page is left);
    // opts.eventId is that event in the journal. The network layer's body for it is then journaled as part of that request.
    const k = keyOf(method, url); const list = (this.seen.get(k) || []).filter((s) => at - s.at < WINDOW_MS); /* A body DevTools gave as empty text for a request it said has a body is checked against the network layer like a missing one (an empty body counted as none and accounted for whatever the network layer held) */ const emptyGiven = Boolean(opts && opts.hasPostData) && typeof body === 'string' && body.length === 0; list.push({ tabId: tabId || null, at, body: comparable(body), used: false, bodyMissing: Boolean(opts && opts.bodyMissing) || emptyGiven, emptyGiven, eventId: (opts && opts.eventId) || null }); if (list.length > 400) list.shift(); this.seen.set(k, list);
    if (this.seen.size > 20000) { for (const [key, l] of this.seen) { if (!l.length || at - l[l.length - 1].at >= WINDOW_MS) this.seen.delete(key); if (this.seen.size <= 15000) break; } }
  }

  /** onBeforeRequest details. Redirects reuse the id: the last address is kept. */
  before(d, at = Date.now()) {
    if (!d || !/^(https?|wss?):/i.test(String(d.url || ''))) return;
    const prior = this.pending.get(d.id); if (!prior && this.pending.size >= MAX_PENDING) return;
    this.pending.set(d.id, { at: prior ? prior.at : at, url: d.url, method: d.method, resourceType: d.resourceType, webContentsId: d.webContentsId, referrer: d.referrer || '', body: prior ? prior.body : uploadText(d.uploadData), hops: prior ? prior.hops + 1 : 0 });
    return this.pending.get(d.id);
  }
  /** The ids of the blob parts of a request's body, to be read from the session (at most four). */
  blobIds(d) { const out = []; for (const u of (d && Array.isArray(d.uploadData) ? d.uploadData : [])) if (u && typeof u.blobUUID === 'string' && u.blobUUID && out.length < 4) out.push(u.blobUUID); return out; }
  /** The body again, once blob parts were read: on the entry before() gave, and on the one now pending for that id (a redirect makes a new one). */
  withBlobs(entry, d, blobs) { const body = uploadText(d.uploadData, blobs); if (entry) entry.body = body; const cur = this.pending.get(d.id); if (cur && cur !== entry && cur.url === d.url) cur.body = body; return body; }

  /** onCompleted / onErrorOccurred: the pending entry, removed; decide() is called with it later. */
  finish(d) { const p = this.pending.get(d && d.id); if (p) this.pending.delete(d.id); return p || null; }

  /** True when no DevTools event is left to account for this request (tabId null: any tab). Each DevTools event accounts for one
      request only, the earliest that fits; with a body on both sides the bodies must agree, so a second POST to the same address
      with another body is not covered by the first. */
  unseen(p, tabId, now = Date.now()) {
    const list = this.seen.get(keyOf(p.method, p.url)) || []; const mine = comparable(p.body && p.body.text);
    const fits = list.filter((s) => !s.used && Math.abs(s.at - p.at) < WINDOW_MS && s.at <= now && (!tabId || !s.tabId || s.tabId === tabId));
    const pick = (mine !== null && fits.find((s) => s.body === mine)) || fits.find((s) => s.body === null || mine === null);
    if (pick) { pick.used = true; /* DevTools named it without its body, and the network layer has the body */ if (pick.bodyMissing && p.body && (p.body.text || p.body.base64)) return pick.emptyGiven ? { body_for: pick.eventId, devtools_body_empty: true } : { body_for: pick.eventId }; return false; }
    /* a repeat: no body, and DevTools already reported this exact address for this tab (that event accounted for another request).
       The journal holds the address; the repeat is counted, not journaled one by one (seen for web fonts on real sites) */
    if (!(p.body && (p.body.bytes || p.body.other_parts)) && list.some((s) => s.used && s.body === null && Math.abs(s.at - p.at) < WINDOW_MS && (!tabId || !s.tabId || s.tabId === tabId))) { const k = p.resourceType || 'other'; this.repeats[k] = (this.repeats[k] || 0) + 1; return false; }
    return true;
  }

  /** Repeats counted so far, by resource type, and reset: { font: 6 }. */
  takeRepeats() { const r = this.repeats; this.repeats = {}; return r; }

  /** The journal record for a request DevTools did not report (no headers: this source does not give them). */
  record(p, d, outcome, who, byReferrer, bodyFor = null) {
    const own = who && who.tab_id && who.tab_id !== 'unknown' ? who.tab_id : null; const tabId = own || (byReferrer && byReferrer.tabId) || null;
    const b = p.body;
    return {
      tab_id: tabId || 'unknown', window_id: own && who.window_id ? who.window_id : undefined, source_id: 'session.webrequest',
      tab_attribution: own ? 'the request named this tab\'s web contents' : tabId ? 'by referrer: ' + byReferrer.how : 'none: the request named no web contents, and its referrer did not single out one tab', request_id: 'wr-' + String(d.id),
      url: p.url, method: p.method, resource_type: p.resourceType, referrer: p.referrer ? String(p.referrer).slice(0, 2000) : undefined,
      has_post_data: Boolean(b && (b.bytes || b.other_parts)), post_data: b && b.text ? b.text : undefined, post_data_base64: b && b.base64 ? b.base64 : undefined, post_data_base64_source: b && b.base64 ? 'session.webrequest uploadData (the body is not text)' : undefined, post_data_bytes: b ? b.bytes : undefined, post_data_truncated: b ? b.truncated : undefined, post_data_other_parts: b && b.other_parts ? b.other_parts : undefined,
      sent_utc: new Date(p.at).toISOString(), redirects: p.hops || undefined,
      webrequest_status_code: outcome.statusCode, webrequest_from_cache: outcome.fromCache, webrequest_ip: outcome.ip || undefined, webrequest_error: outcome.error || undefined,
      devtools_event: Boolean(bodyFor), body_for_event_id: bodyFor ? bodyFor.body_for || undefined : undefined,
      note: bodyFor ? (bodyFor.devtools_body_empty ? 'DevTools named this request, said it had a body and gave its body as empty; the network layer had the body.' : 'DevTools named this request and could not give its body (a request sent as a page is left is one such case).') + ' This record is the same request as seen by the case session\'s network layer, journaled for its body, which is as the network layer gave it; the request\'s headers and initiator are in the DevTools event named in body_for_event_id. The event is written when the request ended; sent_utc is when it started.' : 'Seen by the case session\'s network layer, with no DevTools network event for this ' + (tabId ? 'tab' : 'case') + ', method and address (a request sent while a page is being left is one such case). Request headers are not recorded from this source; the body is as the network layer gave it. The event is written when the request ended; sent_utc is when it started.'
    };
  }

  clear() { this.seen.clear(); this.pending.clear(); this.repeats = {}; }
}

module.exports = { decisionDelay, RequestBackstop, uploadText, keyOf };
