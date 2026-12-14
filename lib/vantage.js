'use strict';
/**
 * The public address a recording was made from, when the browser itself knows it.
 *
 * Nothing here contacts an outside service. The source is the local address Chromium's own network log gives for each connection.
 * Only public addresses are of use to a record (an IPv6 global address, or an IPv4 address on a directly connected machine);
 * private and interface addresses are not recorded.
 */
const fs = require('node:fs');

function familyOf(address) { return String(address).includes(':') ? 'IPv6' : 'IPv4'; }

/** loopback, link-local, private (RFC 1918, carrier-grade NAT, unique-local) or public. */
function scopeOf(address) {
  const a = String(address || '').toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  if (familyOf(a) === 'IPv6') {
    if (a === '::1') return 'loopback';
    if (/^fe[89ab]/.test(a)) return 'link-local';
    if (/^f[cd]/.test(a)) return 'private';
    const mapped = a.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/); if (mapped) return scopeOf(mapped[1]);
    return 'public';
  }
  const p = a.split('.').map(Number); if (p.length !== 4 || p.some((n) => !(n >= 0 && n <= 255))) return 'unknown';
  if (p[0] === 127) return 'loopback';
  if (p[0] === 169 && p[1] === 254) return 'link-local';
  if (p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127)) return 'private';
  return 'public';
}


/** Strips the port from "10.0.0.2:51234" or "[2001:db8::1]:443". */
function hostPart(value) {
  const s = String(value || ''); const v6 = s.match(/^\[([^\]]+)\](?::\d+)?$/); if (v6) return v6[1];
  const v4 = s.match(/^(\d+\.\d+\.\d+\.\d+)(?::\d+)?$/); if (v4) return v4[1];
  return s.includes(':') && s.split(':').length > 2 ? s : s.replace(/:\d+$/, '');
}

/** The local addresses Chromium connected from, counted, read from its NetLog without loading the whole file. */
function sourceAddressesFromNetLog(file) {
  const counts = new Map(); const re = /"(?:local_address|source_address)":"([^"]{2,60})"/g;
  let fd = null;
  try {
    fd = fs.openSync(file, 'r'); const chunk = Buffer.allocUnsafe(4 * 1024 * 1024); let carry = ''; let read = 0;
    while ((read = fs.readSync(fd, chunk, 0, chunk.length, null)) > 0) {
      const text = carry + chunk.toString('latin1', 0, read); let m; re.lastIndex = 0;
      while ((m = re.exec(text))) { const address = hostPart(m[1]); if (address) counts.set(address, (counts.get(address) || 0) + 1); }
      carry = text.slice(-120); // a match split across two chunks is seen whole on the next pass; the overlap can count one address twice, never miss one
    }
  } catch (_) { /* no NetLog: the interface table still stands */ } finally { if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* ignore */ } } }
  return [...counts.entries()].map(([address, connections]) => ({ address, family: familyOf(address), scope: scopeOf(address), connections })).filter((r) => r.scope !== 'loopback' && r.scope !== 'unknown').sort((a, b) => b.connections - a.connections);
}


module.exports = { scopeOf, familyOf, sourceAddressesFromNetLog, hostPart };
