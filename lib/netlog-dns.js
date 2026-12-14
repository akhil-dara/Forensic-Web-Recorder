'use strict';
/**
 * Host names Chromium looked up speculatively, read from its own network log (NetLog) for the case.
 *
 * A <link rel="dns-prefetch"> or rel="preconnect" hint makes the browser look a name up ahead of any request. The lookup
 * reaches the DNS resolver, and the servers that answer for that domain, without a request in the DevTools network log, so a
 * host name can carry data out of the page. Chromium marks such lookups is_speculative in HOST_RESOLVER_MANAGER_REQUEST.
 * The NetLog is process-wide: it does not say which tab or page asked. Nothing here contacts an outside service.
 */
const fs = require('node:fs');

const MAX_LISTED = 2000;

/** "http://a.example:443" or "a.example:443" or "[2001:db8::1]:443" -> "a.example" / "2001:db8::1", lower-cased. */
function hostOfResolverKey(value) {
  let s = String(value || '').trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/\/.*$/, '');
  const v6 = s.match(/^\[([^\]]+)\](?::\d+)?$/); if (v6) return v6[1];
  s = s.replace(/:\d+$/, ''); return s.replace(/\.$/, '');
}

/** { hosts: [{ host, lookups }], distinct, lookups }: speculative lookups only, most looked-up first, at most 2,000 listed. */
function speculativeLookupsFromNetLog(file) {
  const counts = new Map(); const re = /"host":"([^"]{1,400})","is_speculative":true/g; let fd = null; let total = 0;
  try {
    fd = fs.openSync(file, 'r'); const chunk = Buffer.allocUnsafe(4 * 1024 * 1024); let carry = ''; let read = 0;
    while ((read = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
      const text = carry + chunk.toString('latin1', 0, read); let m; re.lastIndex = 0; let lastEnd = 0;
      while ((m = re.exec(text))) { const host = hostOfResolverKey(m[1]); if (host) { counts.set(host, (counts.get(host) || 0) + 1); total += 1; } lastEnd = re.lastIndex; }
      /* keep the unmatched tail only: a match split across two chunks is seen whole next time, and none is counted twice */
      carry = text.slice(Math.max(lastEnd, text.length - 480));
    }
  } catch (_) { /* no NetLog: nothing to report */ } finally { if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* ignore */ } } }
  const hosts = [...counts.entries()].map(([host, lookups]) => ({ host, lookups })).sort((a, b) => b.lookups - a.lookups || (a.host < b.host ? -1 : 1));
  return { hosts: hosts.slice(0, MAX_LISTED), distinct: hosts.length, lookups: total };
}

/** WebSocket addresses (ws:, wss:) named in the NetLog, with how many events name each: { urls: [{ url, mentions }], distinct }.
    A SharedWorker's WebSocket reaches neither DevTools nor the session network layer (checked); the NetLog has it. */
function websocketUrlsFromNetLog(file) {
  const counts = new Map(); const re = /"url":"(wss?:\/\/[^"]{1,2000})"/g; let fd = null;
  try {
    fd = fs.openSync(file, 'r'); const chunk = Buffer.allocUnsafe(4 * 1024 * 1024); let carry = ''; let read = 0;
    while ((read = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
      const text = carry + chunk.toString('latin1', 0, read); let m; re.lastIndex = 0; let lastEnd = 0;
      while ((m = re.exec(text))) { counts.set(m[1], (counts.get(m[1]) || 0) + 1); lastEnd = re.lastIndex; }
      carry = text.slice(Math.max(lastEnd, text.length - 2100));
    }
  } catch (_) { /* no NetLog: nothing to report */ } finally { if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* ignore */ } } }
  const urls = [...counts.entries()].map(([url, mentions]) => ({ url, mentions })).sort((a, b) => (a.url < b.url ? -1 : 1));
  return { urls: urls.slice(0, 500), distinct: urls.length };
}

module.exports = { speculativeLookupsFromNetLog, websocketUrlsFromNetLog, hostOfResolverKey, MAX_LISTED };
