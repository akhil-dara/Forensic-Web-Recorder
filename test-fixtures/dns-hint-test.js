'use strict';
// DNS hints (dns-prefetch, preconnect) and speculative lookups: a host name can carry data with no request in the network log.
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { speculativeLookupsFromNetLog, hostOfResolverKey } = require('../lib/netlog-dns');
const { SecretWatch } = require('../app/secret-watch');
const { ValueWatch } = require('../app/value-watch');
const { ClipboardWatch } = require('../app/clipboard-watch');
const model = require('../lib/case-model');

// 1. the NetLog reader: speculative lookups only, host from the resolver key, a match split across the 4 MB read is counted once
assert.equal(hostOfResolverKey('http://A.Example:80'), 'a.example');
assert.equal(hostOfResolverKey('https://[2001:db8::1]:443'), '2001:db8::1');
assert.equal(hostOfResolverKey('b.example.:443'), 'b.example');
{ const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-dns-')); const file = path.join(dir, 'netlog.json');
  const ev = (host, spec) => `{"params":{"allow_cached_response":true,"dns_query_type":"UNSPECIFIED","host":"${host}","is_speculative":${spec},"network_anonymization_key":"null"},"phase":1,"source":{"id":7,"start_time":"1","type":30},"time":"2","type":12},\n`;
  const head = '{"constants":{},"events":[\n' + ev('http://one.example', true) + ev('http://one.example', true) + ev('https://requested.example:443', false);
  const target = 4 * 1024 * 1024; const straddle = ev('http://straddle.example', true); const pad = target - Buffer.byteLength(head) - 60; // the straddling event starts 60 bytes before the boundary
  fs.writeFileSync(file, head + ' '.repeat(pad) + straddle + ev('http://two.example', true) + ']}\n');
  const r = speculativeLookupsFromNetLog(file);
  assert.deepEqual(r.hosts, [{ host: 'one.example', lookups: 2 }, { host: 'straddle.example', lookups: 1 }, { host: 'two.example', lookups: 1 }], JSON.stringify(r));
  assert.equal(r.distinct, 3); assert.equal(r.lookups, 4);
  assert.deepEqual(speculativeLookupsFromNetLog(path.join(dir, 'missing.json')), { hosts: [], distinct: 0, lookups: 0 }, 'no NetLog: nothing');
  fs.rmSync(dir, { recursive: true, force: true }); }

// 2. a typed secret in a host-name label of a hint: found, said to be a hint, the host withheld; a hint's path is never compared
{ const w = new SecretWatch(); const PW = 'Kq7vPz2mWx'; const hex = Buffer.from(PW).toString('hex');
  w.note('TA', { label: 'Password', value: PW, value_hash: 'hpw', sensitive: true, pageUrl: 'https://shop.example/login' });
  const f = w.addressMatch({ tabId: 'TA', url: 'https://' + hex + '.t.exfil.example/', refEventId: 'H1', hint: 'dns-prefetch' });
  assert.equal(f.length, 1, JSON.stringify(f)); assert.equal(f[0].where, 'in a host-name label of a dns-prefetch hint'); assert.equal(f[0].hint, 'dns-prefetch'); assert.equal(f[0].encoding, 'hex'); assert.equal(f[0].host, 'exfil.example');
  assert.match(f[0].note, /<link rel="dns-prefetch"> hint/); assert.match(f[0].note, /no request to it need appear in the network log/); assert.ok(!/request to exfil/.test(f[0].note));
  assert.ok(!JSON.stringify(f).includes(hex) && !JSON.stringify(f).includes(PW), 'the label is withheld and the value is not in the finding');
  assert.deepEqual(w.addressMatch({ tabId: 'TA', url: 'https://cdn.example/k/' + encodeURIComponent(PW) + '/', refEventId: 'H2', hint: 'preconnect' }), [], 'a hint sends no path: a segment is not compared');
  const late = new SecretWatch(); late.addressMatch({ tabId: 'TB', url: 'https://' + hex + '.exfil.example/', refEventId: 'H3', hint: 'preconnect' });
  const lf = late.note('TB', { label: 'Password', value: PW, value_hash: 'hpw', sensitive: true, pageUrl: 'https://shop.example/login' });
  assert.equal(lf.length, 1, 'a hint seen before the value arrived is checked again'); }

// 3. a stored value as a hint label (compared without case), and clipboard text, are said to be in a hint, not a request
{ const vw = new ValueWatch(); vw.note('T1', { kind: 'storage', store: 'localStorage', key: 'uid', value: 'Lx9Qw2Er7Ty5', valueHash: 'h1', pageUrl: 'https://shop.example/a' });
  const f = vw.outgoing({ tabId: 'T1', where: 'in the host name of a dns-prefetch hint', text: 'lx9qw2er7ty5.d.adnet.test', url: 'https://lx9qw2er7ty5.d.adnet.test/', refEventId: 'H4', hint: 'dns-prefetch' });
  assert.equal(f.length, 1, JSON.stringify(f)); assert.match(f[0].note, /dns-prefetch hint asks the browser to look the name up/); assert.match(f[0].note, /compared without case/); assert.ok(!/of a request to/.test(f[0].note));
  assert.deepEqual(vw.outgoing({ tabId: 'T1', where: 'in the host name of a dns-prefetch hint', text: 'xlx9qw2er7ty5.adnet.test', url: 'https://xlx9qw2er7ty5.adnet.test/', refEventId: 'H5', hint: 'dns-prefetch' }), [], 'only a whole label counts'); }
{ const cw = new ClipboardWatch(); cw.note('T1', { text: 'zq81mv0k2rp7', pageUrl: 'https://lure.example/' });
  const f = cw.outgoing({ tabId: 'T1', where: 'in the host name of a preconnect hint', text: 'zq81mv0k2rp7.c.collect.test', url: 'https://zq81mv0k2rp7.c.collect.test/', refEventId: 'H6', hint: 'preconnect' });
  assert.equal(f.length, 1, JSON.stringify(f)); assert.match(f[0].note, /preconnect hint asks the browser/); assert.ok(!/of a request to/.test(f[0].note)); assert.ok(!JSON.stringify(f).includes('zq81mv0k2rp7'), 'the address that holds the text is withheld'); }

// 4. the model: names never requested, shaped like data or many under one site, reported by site with label lengths only
{ const t0 = Date.parse('2026-11-26T10:00:00Z'); const at = (ms) => new Date(t0 + ms).toISOString(); let n = 0; const events = [];
  const push = (e) => events.push(Object.assign({ event_id: 'E' + (++n), timestamp_utc: at(n * 10), tab_id: 'TAB-a' }, e));
  push({ type: 'page-navigation', url: 'https://lure.example/' });
  push({ type: 'network-request', url: 'https://fonts.cdn.example/a.css', request_id: 'R1' });
  push({ type: 'resource-hint', rel: 'preconnect', url: 'https://fonts.cdn.example/', page_url: 'https://lure.example/' }); // requested: not counted
  push({ type: 'resource-hint', rel: 'dns-prefetch', url: 'https://4b71377650a3c2d9e1f0.k.exfil.example/', page_url: 'https://lure.example/' });
  push({ type: 'resource-hint', rel: 'dns-prefetch', url: 'https://9e1f04b71377650a3c2d.k.exfil.example/', page_url: 'https://lure.example/' });
  for (const s of ['a', 'b', 'c', 'd', 'e', 'f']) push({ type: 'resource-hint', rel: 'dns-prefetch', url: 'https://' + s + '.many.example/', page_url: 'https://lure.example/' });
  push({ type: 'resource-hint', rel: 'dns-prefetch', url: 'https://www.analytics.example/', page_url: 'https://lure.example/' });
  push({ type: 'dns-speculative-lookups', hosts: [{ host: 'fonts.cdn.example', lookups: 1 }, { host: 'q1w2e3r4t5y6u7i8.spec.example', lookups: 2 }], distinct: 2, listed: 2, lookups: 3 });
  const built = model.buildCaseModel({ manifest: { case_id: 'CASE-DNS' }, events, artifacts: [] }); const obs = model.deriveObservations(built, events);
  const by = (id) => obs.filter((o) => o.id === id);
  const data = by('dns-hint-data-like-names'); assert.equal(data.length, 2, JSON.stringify(obs.map((o) => o.id + ': ' + o.title)));
  const ex = data.find((o) => /exfil\.example/.test(o.title)); assert.ok(ex && ex.weight === 'notable'); assert.match(ex.title, /^2 host names under exfil\.example .* given as DNS hints by the page, and never requested$/); assert.match(ex.detail, /2 label\(s\) of 20 characters/);
  assert.ok(!JSON.stringify(obs).includes('4b71377650a3c2d9e1f0'), 'titles and details give lengths, not the labels');
  const sp = data.find((o) => /spec\.example/.test(o.title)); assert.ok(sp && /looked up by the browser ahead of any request/.test(sp.title) && /NetLog artifact\) records the lookups/.test(sp.detail));
  const many = by('dns-hint-many-names'); assert.equal(many.length, 1); assert.match(many[0].title, /^6 different host names under many\.example/);
  const plain = by('dns-hints-unrequested'); assert.equal(plain.length, 1); assert.equal(plain[0].weight, 'info'); assert.match(plain[0].detail, /Sites: analytics\.example\./);
  assert.ok(!obs.some((o) => /cdn\.example/.test(o.title + o.detail)), 'a hinted name that was requested is not reported');
  const hintEvent = events.find((e) => e.type === 'resource-hint'); const lookEvent = events.find((e) => e.type === 'dns-speculative-lookups');
  assert.equal(hintEvent._category, 'network', 'hints are filed under network'); assert.equal(lookEvent._category, 'network'); }

console.log(JSON.stringify({ ok: true, test: 'dns-hint' }));
