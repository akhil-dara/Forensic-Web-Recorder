'use strict';
// Values scripts write to cookies and storage are matched in memory against what leaves; findings never carry the value.
const assert = require('node:assert');
const { ValueWatch, idLike } = require('../app/value-watch');
const vw = new ValueWatch();
vw.note('T1', { kind: 'storage', store: 'localStorage', key: 'uid', value: 'Lx9Qw2Er7Ty5', valueHash: 'h1', pageUrl: 'https://shop.example/a' });
vw.note('T1', { kind: 'cookie', store: 'document.cookie', key: 'theme', value: 'dark', valueHash: 'h2', pageUrl: 'https://shop.example/a' });
vw.note('T1', { kind: 'storage', store: 'localStorage', key: 'ts', value: '1732600000000', valueHash: 'h3', pageUrl: 'https://shop.example/a' });
vw.linkEvent('T1', 'storage', 'localStorage', 'uid', 'h1', 'E7');
assert.deepEqual(vw.outgoing({ tabId: 'T1', where: 'in the address', text: '?u=Lx9Qw2Er7Ty5', url: 'https://cdn.shop.example/p?u=x', refEventId: 'R0' }), [], 'same site is not reported');
const f = vw.outgoing({ tabId: 'T1', where: 'in the address', text: '?u=Lx9Qw2Er7Ty5&t=1732600000000&c=dark', url: 'https://sync.adnet.test/m?u=x', refEventId: 'R1' });
assert.equal(f.length, 1, JSON.stringify(f)); assert.equal(f[0].key, 'uid'); assert.equal(f[0].set_event_id, 'E7'); assert.equal(f[0].host, 'sync.adnet.test'); assert.equal(f[0].url, 'https://sync.adnet.test/m');
assert.ok(!JSON.stringify(f).includes('Lx9Qw2Er7Ty5'), 'the finding does not hold the value');
assert.deepEqual(vw.outgoing({ tabId: 'T1', where: 'in the body', text: 'v=XLx9Qw2Er7Ty5', url: 'https://other.test/x', refEventId: 'R2' }), [], 'inside a longer token is not the value');
assert.equal(vw.outgoing({ tabId: 'T2', where: 'in the body', text: JSON.stringify({ u: 'Lx9Qw2Er7Ty5' }), url: 'https://other.test/x', refEventId: 'R3' })[0].source_tab_id, 'T1', 'a popup sending the opener value is found, with both tabs');
assert.equal(vw.outgoing({ tabId: 'T1', where: 'in the address', text: '?d=' + encodeURIComponent('https://x.test/?u=Lx9Qw2Er7Ty5'), url: 'https://ga.test/c', refEventId: 'R4' }).length, 1, 'inside a URL-encoded address');
assert.equal(idLike('1732600000000'), false); assert.equal(idLike('https://x.test/a'), false); assert.equal(idLike('aaaaaaaaaa'), false); assert.equal(idLike('Ab3dE6gH'), true); for (const x of ['accepted', 'dark-mode', '2026-11-26', 'Europe/Berlin', 'en-US,en;q=0.9', '/checkout/cart', 'newsletter']) assert.equal(idLike(x), false, x);
console.log(JSON.stringify({ ok: true, test: 'value-watch' }));
// a peer channel (WebRTC data channel, WebTransport) carries the value to the connection's peer, whatever the site
{ const pw = new ValueWatch(); pw.note('T9', { kind: 'storage', store: 'localStorage', key: 'tok', value: 'Rk3Vn8Qp2Lz6Wd', valueHash: 'h9', pageUrl: 'https://shop.example/a' });
  const f = pw.outgoing({ tabId: 'T9', where: 'in a WebRTC data-channel message', text: '{"t":"Rk3Vn8Qp2Lz6Wd"}', url: 'webrtc-datachannel:exfil', refEventId: 'E9', peer: true, rtc: true });
  assert.equal(f.length, 1); assert.equal(f[0].host, undefined); assert.match(f[0].note, /goes to the connection’s peer/); assert.ok(!JSON.stringify(f).includes('Rk3Vn8Qp2Lz6Wd'), 'no value');
  assert.deepEqual(pw.outgoing({ tabId: 'T9', where: 'in the address', text: 'x', url: 'webrtc-datachannel:exfil', refEventId: 'E10' }), [], 'without the peer flag an address with no host is not matched'); }
console.log(JSON.stringify({ ok: true, test: 'value-watch peer channel' }));
// A stored value carried in the path of the address: the finding's address does not hold it
{ const w = new ValueWatch(); w.note('T1', { kind: 'storage', store: 'localStorage', key: 'uid', value: 'Lx9Qw2Er7Ty5', valueHash: 'h1', pageUrl: 'https://shop.example/a' });
  const f = w.outgoing({ tabId: 'T1', where: 'in the address', text: '/c/Lx9Qw2Er7Ty5/p.gif', url: 'https://track.other.test/c/Lx9Qw2Er7Ty5/p.gif?x=1', refEventId: 'P1' });
  assert.equal(f.length, 1); assert.equal(f[0].url, 'https://track.other.test/[path withheld: it holds the value]'); assert.ok(!JSON.stringify(f).includes('Lx9Qw2Er7Ty5'), 'the finding does not hold the value');
  const g = w.outgoing({ tabId: 'T1', where: 'in the body', text: 'u=Lx9Qw2Er7Ty5', url: 'https://track.other.test/collect?x=1', refEventId: 'P2' }); assert.equal(g[0].url, 'https://track.other.test/collect', 'an address without it is kept'); }
console.log(JSON.stringify({ ok: true, test: 'value-watch address of a finding' }));
