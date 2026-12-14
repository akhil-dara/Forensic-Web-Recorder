'use strict';
// Requests with no DevTools network event (app/request-backstop.js): what counts as seen, redirects, bodies, tab by referrer,
// and the model's observation.
const assert = require('node:assert');
const { RequestBackstop, uploadText, keyOf } = require('../app/request-backstop');
const model = require('../lib/case-model');

assert.equal(keyOf('post', 'https://a.example/x#f'), 'POST https://a.example/x');
{ const u = uploadText([{ bytes: Buffer.from('pw=') }, { bytes: Buffer.from('fwrtest') }, { file: 'C:\\x' }]); assert.deepEqual(u, { text: 'pw=fwrtest', bytes: 10, truncated: false, other_parts: 1 }); }
assert.equal(uploadText(undefined), null);
{ const big = uploadText([{ bytes: Buffer.alloc(3 * 1024 * 1024, 97) }]); assert.equal(big.truncated, true); assert.equal(big.text.length, 2 * 1024 * 1024); assert.equal(big.bytes, 3 * 1024 * 1024); }

const T0 = 1_800_000_000_000;
// seen by DevTools for the same tab: not journaled again; another tab's sighting does not count for this tab
{ const one = () => { const b = new RequestBackstop(); b.sawDevtools('TAB-1', 'GET', 'https://a.example/p', T0 - 200); b.before({ id: 1, url: 'https://a.example/p', method: 'GET', resourceType: 'xhr', webContentsId: 5 }, T0); return [b, b.finish({ id: 1 })]; };
  { const [b, p] = one(); assert.equal(b.unseen(p, 'TAB-1', T0 + 1500), false, 'DevTools saw it for this tab'); }
  { const [b, p] = one(); assert.equal(b.unseen(p, 'TAB-2', T0 + 1500), true, 'a sighting in another tab does not cover this one'); }
  { const [b, p] = one(); assert.equal(b.unseen(p, null, T0 + 1500), false, 'a request of no tab is covered by a sighting in any tab'); }
  const old = new RequestBackstop(); old.sawDevtools('TAB-1', 'GET', 'https://a.example/p', T0 - 130000); old.before({ id: 1, url: 'https://a.example/p', method: 'GET' }, T0);
  assert.equal(old.unseen(old.finish({ id: 1 }), 'TAB-1', T0 + 1500), true, 'a sighting more than 2 minutes before it was sent is another request'); }
// a request the page queued long after DevTools reported it (13 to 29 s on a real site) is still the same request
{ const b = new RequestBackstop(); b.sawDevtools('TAB-1', 'GET', 'https://cdn.example/a.js', T0 - 29000); b.before({ id: 2, url: 'https://cdn.example/a.js', method: 'GET' }, T0);
  assert.equal(b.unseen(b.finish({ id: 2 }), 'TAB-1', T0 + 21000), false); }
// one DevTools event accounts for one request: a second POST with a body is unseen; a second bodiless GET is a counted repeat
{ const b = new RequestBackstop(); b.sawDevtools('TAB-1', 'POST', 'https://a.example/beat', T0 - 100, null);
  b.before({ id: 3, url: 'https://a.example/beat', method: 'POST', uploadData: [{ bytes: Buffer.from('k=1') }] }, T0); b.before({ id: 4, url: 'https://a.example/beat', method: 'POST', uploadData: [{ bytes: Buffer.from('k=2') }] }, T0 + 500);
  const p3 = b.finish({ id: 3 }); const p4 = b.finish({ id: 4 });
  assert.deepEqual([b.unseen(p3, 'TAB-1', T0 + 21000), b.unseen(p4, 'TAB-1', T0 + 21000)], [false, true]);
  const g = new RequestBackstop(); g.sawDevtools('TAB-1', 'GET', 'https://cdn.example/f.woff2', T0 - 100);
  g.before({ id: 5, url: 'https://cdn.example/f.woff2', method: 'GET', resourceType: 'font' }, T0); g.before({ id: 6, url: 'https://cdn.example/f.woff2', method: 'GET', resourceType: 'font' }, T0 + 300);
  assert.deepEqual([g.unseen(g.finish({ id: 5 }), 'TAB-1', T0 + 21000), g.unseen(g.finish({ id: 6 }), 'TAB-1', T0 + 21000)], [false, false], 'a bodiless repeat of a reported address is not journaled again');
  assert.deepEqual(g.takeRepeats(), { font: 1 }, 'it is counted'); assert.deepEqual(g.takeRepeats(), {}, 'and the count is taken once');
  const t2 = new RequestBackstop(); t2.sawDevtools('TAB-2', 'GET', 'https://cdn.example/f.woff2', T0 - 100); t2.before({ id: 7, url: 'https://cdn.example/f.woff2', method: 'GET' }, T0);
  assert.equal(t2.unseen(t2.finish({ id: 7 }), 'TAB-1', T0 + 21000), true, 'another tab\'s report does not make it a repeat'); }
// bodies: a second POST to the same address with another body is not covered by the first; a binary body compares as unknown
{ const b = new RequestBackstop(); b.sawDevtools('TAB-1', 'POST', 'https://c.example/collect', T0 - 100, 'e=pageview');
  b.before({ id: 5, url: 'https://c.example/collect', method: 'POST', uploadData: [{ bytes: Buffer.from('e=keys&v=hunter') }] }, T0);
  assert.equal(b.unseen(b.finish({ id: 5 }), 'TAB-1', T0 + 21000), true, 'another body: not the request DevTools reported');
  b.before({ id: 6, url: 'https://c.example/collect', method: 'POST', uploadData: [{ bytes: Buffer.from('e=pageview') }] }, T0 + 50);
  assert.equal(b.unseen(b.finish({ id: 6 }), 'TAB-1', T0 + 21000), false, 'the same body: the reported request');
  const bin = new RequestBackstop(); bin.sawDevtools('TAB-1', 'POST', 'https://c.example/up', T0, 'x' + String.fromCharCode(0xFFFD) + 'y');
  bin.before({ id: 7, url: 'https://c.example/up', method: 'POST', uploadData: [{ bytes: Buffer.from([0xff, 0x00, 0x01]) }] }, T0 + 10);
  assert.equal(bin.unseen(bin.finish({ id: 7 }), 'TAB-1', T0 + 21000), false, 'binary bodies are not compared'); }
// redirect hops reuse the id: the last address is kept, the first time and body stay; non-http schemes are ignored
{ const b = new RequestBackstop(); b.before({ id: 7, url: 'https://a.example/r', method: 'POST', uploadData: [{ bytes: Buffer.from('k=1') }] }, T0); b.before({ id: 7, url: 'https://b.example/final', method: 'POST' }, T0 + 50);
  const p = b.finish({ id: 7 }); assert.equal(p.url, 'https://b.example/final'); assert.equal(p.at, T0); assert.equal(p.hops, 1); assert.equal(p.body.text, 'k=1');
  b.before({ id: 8, url: 'data:text/plain,x', method: 'GET' }); assert.equal(b.finish({ id: 8 }), null); assert.equal(b.finish({ id: 999 }), null); }
// tab by referrer: exact page in one tab; origin-only referrer when one tab showed that origin; ambiguity gives none
{ const b = new RequestBackstop(); b.sawPage('TAB-1', 'https://lure.example/login?x=1', T0 - 5000); b.sawPage('TAB-2', 'https://other.example/', T0 - 4000);
  assert.equal(b.tabByReferrer('https://lure.example/login?x=1', T0).tabId, 'TAB-1');
  assert.match(b.tabByReferrer('https://lure.example/', T0).how, /only the origin/);
  assert.equal(b.tabByReferrer('https://lure.example/elsewhere', T0), null, 'a full referrer that no tab showed is not guessed');
  b.sawPage('TAB-3', 'https://lure.example/login?x=1', T0 - 3000); assert.equal(b.tabByReferrer('https://lure.example/login?x=1', T0), null, 'two tabs showed it: none is named');
  assert.equal(b.tabByReferrer('https://lure.example/login?x=1', T0 + 400000), null, 'older than 5 minutes');
  /* a SharedWorker's request carries the worker script as its referrer: named when exactly one tab created that worker */
  b.sawSharedWorker('TAB-4', 'https://lure.example/shw.js', T0 - 1000); assert.match(b.tabByReferrer('https://lure.example/shw.js', T0).how, /SharedWorker this tab created/); assert.equal(b.tabByReferrer('https://lure.example/shw.js', T0).tabId, 'TAB-4');
  b.sawSharedWorker('TAB-5', 'https://lure.example/shw.js', T0 - 500); assert.equal(b.tabByReferrer('https://lure.example/shw.js', T0), null, 'two tabs created it: none is named');
  const r = b.record({ at: T0, url: 'https://c.example/k', method: 'POST', resourceType: 'ping', referrer: 'https://lure.example/', body: { text: 'b=1', bytes: 3, truncated: false, other_parts: 0 }, hops: 0 }, { id: 42 }, { statusCode: 200 }, null, { tabId: 'TAB-1', how: 'x' });
  assert.equal(r.tab_id, 'TAB-1'); assert.equal(r.source_id, 'session.webrequest'); assert.equal(r.request_id, 'wr-42'); assert.equal(r.devtools_event, false); assert.equal(r.post_data, 'b=1'); assert.match(r.tab_attribution, /^by referrer/); assert.equal(r.window_id, undefined, 'no window is named for a tab found by referrer');
  const none = b.record({ at: T0, url: 'https://c.example/k', method: 'GET', body: null }, { id: 43 }, { error: 'net::ERR_ABORTED' }, null, null); assert.equal(none.tab_id, 'unknown'); assert.match(none.tab_attribution, /^none/); assert.equal(none.webrequest_error, 'net::ERR_ABORTED'); assert.equal(none.has_post_data, false); }

// the model: grouped by tab and host; notable for a body after typing or to another site, info otherwise
{ const t = Date.parse('2026-11-27T10:00:00Z'); const at = (ms) => new Date(t + ms).toISOString(); let n = 0; const events = [];
  const push = (e) => events.push(Object.assign({ event_id: 'E' + (++n), timestamp_utc: at(n * 100), tab_id: 'TAB-a' }, e));
  push({ type: 'did-navigate', url: 'https://lure.example/login' }); push({ type: 'keydown', key: 'a' });
  push({ type: 'network-request', source_id: 'session.webrequest', request_id: 'wr-1', url: 'https://lure.example/k', method: 'POST', resource_type: 'xhr', referrer: 'https://lure.example/login', has_post_data: true, post_data: 'pw=x', post_data_bytes: 4 });
  push({ type: 'network-request', source_id: 'session.webrequest', request_id: 'wr-2', url: 'https://collect.test/b', method: 'POST', resource_type: 'ping', referrer: 'https://lure.example/', has_post_data: true, post_data: 'b=1', post_data_bytes: 3, tab_id: 'TAB-b' });
  push({ type: 'network-request', source_id: 'session.webrequest', request_id: 'wr-3', url: 'https://cdn.test/f.png', method: 'GET', resource_type: 'image', tab_id: 'TAB-c' });
  push({ type: 'network-request', source_id: 'cdp.network', request_id: 'R9', url: 'https://lure.example/app.js', method: 'GET' });
  const built = model.buildCaseModel({ manifest: { case_id: 'CASE-BS' }, events, artifacts: [] }); const obs = model.deriveObservations(built, events).filter((o) => o.id === 'request-without-devtools-event');
  assert.equal(obs.length, 3, JSON.stringify(obs.map((o) => o.title)));
  const typed = obs.find((o) => /lure\.example/.test(o.title)); assert.equal(typed.weight, 'notable'); assert.match(typed.title, /^1 request to lure\.example with no DevTools record, 1 with a body, after typing on that tab$/);
  const other = obs.find((o) => /collect\.test/.test(o.title)); assert.equal(other.weight, 'notable'); assert.match(other.title, /from a page of another site/);
  const plain = obs.find((o) => /cdn\.test/.test(o.title)); assert.equal(plain.weight, 'info');
  assert.match(typed.detail, /does not say why the DevTools target missed these/); }

console.log(JSON.stringify({ ok: true, test: 'request-backstop' }));
// A body that is not text keeps its exact bytes (base64) beside the text reading, and a text body does not
{ const { uploadText } = require('../app/request-backstop'); const zlib = require('node:zlib'); const gz = zlib.gzipSync(Buffer.from(JSON.stringify({ events: ['snapshot'] })));
  if (typeof uploadText === 'function') { const b = uploadText([{ bytes: gz }]); assert.equal(Buffer.from(b.base64, 'base64').equals(gz), true, 'the bytes of a gzip body are kept as they were'); assert.equal(uploadText([{ bytes: Buffer.from('a=1&b=2') }]).base64, undefined, 'a text body has no base64 copy'); assert.equal(uploadText([{ bytes: Buffer.from('caf\u00e9 \u2603', 'utf8') }]).base64, undefined, 'UTF-8 text is text'); console.log(JSON.stringify({ ok: true, test: 'request backstop binary bodies' })); } else { throw new Error('uploadText is not exported'); } }
// The decision that no DevTools event names a request waits while DevTools is known to be behind
{ const { decisionDelay } = require('../app/request-backstop');
  assert.equal(decisionDelay(20000, 0), 0, 'DevTools not behind: decided at 20 s, as before'); assert.equal(decisionDelay(20000, 12000), 0, 'the request is already 5 s older than the lag');
  assert.equal(decisionDelay(20000, 40000), 25000, 'DevTools 40 s behind: wait until the request is 45 s old'); assert.equal(decisionDelay(20000, 84000), 30000, 'checked again at least every 30 s'); assert.equal(decisionDelay(50000, 84000), 30000); assert.equal(decisionDelay(80000, 84000), 9000); assert.equal(decisionDelay(89000, 84000), 0);
  assert.equal(decisionDelay(175000, 400000), 5000, 'never past 3 minutes in all'); assert.equal(decisionDelay(180000, 400000), 0); assert.equal(decisionDelay(0, 0), 5000); assert.equal(decisionDelay(undefined, undefined), 5000); }
console.log(JSON.stringify({ ok: true, test: 'request backstop: the decision waits while DevTools is behind' }));
// A DevTools event that names a request and could not give its body does not make the network layer's body go unjournaled.
// Once DevTools reported the requests a page sends as it is left, a gzip body sent from pagehide was in the case from neither source:
// DevTools named the request without its body, and the network layer's record, which had the exact bytes, was taken as accounted for.
{ const T1 = 1_800_000_100_000; const mk = (opts) => { const b = new RequestBackstop(); b.sawDevtools('TAB-1', 'POST', 'https://a.example/collect', T1 - 100, null, opts); b.before({ id: 7, url: 'https://a.example/collect', method: 'POST', resourceType: 'ping', webContentsId: 5, uploadData: [{ bytes: Buffer.from('typed=secret-marker') }] }, T1); return [b, b.finish({ id: 7 })]; };
  { const [b, p] = mk({ bodyMissing: true, eventId: 'E-41' }); const u = b.unseen(p, 'TAB-1', T1 + 1500); assert.deepStrictEqual(u, { body_for: 'E-41' }, 'the network layer has the body DevTools could not give: ' + JSON.stringify(u));
    const r = b.record(p, { id: 7 }, { statusCode: 200 }, { tab_id: 'TAB-1', window_id: 'WIN-main' }, null, u); assert.ok(r.source_id === 'session.webrequest' && r.devtools_event === true && r.body_for_event_id === 'E-41' && r.post_data === 'typed=secret-marker' && /could not give its body/.test(r.note) && !/with no DevTools network event/.test(r.note), JSON.stringify(r));
    assert.equal(b.unseen(p, 'TAB-1', T1 + 1600), true, 'that DevTools event accounts for one request only'); }
  { const [b, p] = mk({ bodyMissing: false, eventId: 'E-42' }); assert.equal(b.unseen(p, 'TAB-1', T1 + 1500), false, 'a DevTools event with no body to give (or one whose body it gave) accounts for the request as before'); }
  { const b = new RequestBackstop(); b.sawDevtools('TAB-1', 'GET', 'https://a.example/pixel', T1 - 100, null, { bodyMissing: true, eventId: 'E-43' }); b.before({ id: 8, url: 'https://a.example/pixel', method: 'GET', resourceType: 'image', webContentsId: 5 }, T1); assert.equal(b.unseen(b.finish({ id: 8 }), 'TAB-1', T1 + 1500), false, 'with no body on the network layer either, there is nothing to add'); } }
console.log('request-backstop a body DevTools could not give is journaled from the network layer ok');
// DevTools said a request had a body (has_post_data) and gave it as empty text; such an event accounted for the network layer's
// record of the request whatever that record held (an empty body counted as none), so bytes the network layer had would not reach the
// journal and the case would say the body was captured and empty (an upload to a session-recording service at Finish on a real site was
// journaled so). An empty body given for a request said to have one is now checked against the network layer: its bytes are journaled
// for that event; a body empty on both sides (a beacon sent with no data) accounts for the request as before.
{ const T1 = 1_800_000_200_000; const mk = (bytes) => { const b = new RequestBackstop(); b.sawDevtools('TAB-1', 'POST', 'https://r.rec.example/i', T1 - 100, '', { hasPostData: true, eventId: 'E-51' }); b.before({ id: 9, url: 'https://r.rec.example/i', method: 'POST', resourceType: 'xhr', webContentsId: 5, uploadData: [{ bytes: Buffer.from(bytes) }] }, T1); return [b, b.finish({ id: 9 })]; };
  { const [b, p] = mk('evts=typed-marker-7q2'); const u = b.unseen(p, 'TAB-1', T1 + 1500); assert.deepStrictEqual(u, { body_for: 'E-51', devtools_body_empty: true }, 'an empty DevTools body is checked against the network layer: ' + JSON.stringify(u));
    const r = b.record(p, { id: 9 }, { statusCode: 200 }, { tab_id: 'TAB-1', window_id: 'WIN-main' }, null, u); assert.ok(r.body_for_event_id === 'E-51' && r.post_data === 'evts=typed-marker-7q2' && /gave its body as empty/.test(r.note), JSON.stringify(r)); }
  { const [b, p] = mk(''); assert.equal(b.unseen(p, 'TAB-1', T1 + 1500), false, 'empty on both sides: accounted for as before'); }
  { const b = new RequestBackstop(); b.sawDevtools('TAB-1', 'POST', 'https://r.rec.example/i', T1 - 100, '', { hasPostData: false, eventId: 'E-52' }); b.before({ id: 10, url: 'https://r.rec.example/i', method: 'POST', resourceType: 'xhr', webContentsId: 5 }, T1); assert.equal(b.unseen(b.finish({ id: 10 }), 'TAB-1', T1 + 1500), false, 'no body on either side: as before'); } }
console.log('request-backstop an empty DevTools body is checked against the network layer ok');
