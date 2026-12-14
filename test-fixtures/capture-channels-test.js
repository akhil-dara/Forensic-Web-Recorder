'use strict';
// Typed text, keystrokes, page snapshots and session-recording services leaving a page: derived from the journal, every item cites its events.
const assert = require('node:assert');
const M = require('../lib/case-model');

const t0 = Date.parse('2026-11-26T10:00:00Z'); let seq = 0;
const ev = (type, extra, ms) => ({ event_id: `E${++seq}`, event_sequence: seq, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/login', ...extra });
const field = { tag: 'INPUT', attributes: { type: 'email', name: 'email' }, accessible_name: 'Email' };
const pw = { tag: 'INPUT', attributes: { type: 'password', name: 'pass' }, accessible_name: 'Password' };
const events = [];
events.push(ev('session-start', {}, 0));
// the analyst types an email address; each keystroke is followed by a request to another site carrying the text so far
const typed = 'analyst@corp.example';
for (let k = 1; k <= 8; k++) {
  events.push(ev('keydown', { target: field, key: typed[k - 1] }, 1000 + k * 300));
  events.push(ev('input', { target: field, field: { name: 'email', type: 'email', value: typed.slice(0, 12 + k), value_length: 12 + k, sensitive: false } }, 1001 + k * 300));
  events.push(ev('network-request', { url: `https://collector.badsite.test/k?v=${encodeURIComponent(typed.slice(0, 12 + k))}`, method: 'GET', resource_type: 'Image', request_id: `R${k}` }, 1100 + k * 300));
}
// a password whose text was matched at capture time (typed-secret-sent); the value is not in the event
events.push(ev('typed-secret-sent', { field_label: 'Password', value_length: 12, value_hash: 'abc', matched_chars: 12, whole_value: true, encoding: 'as written', where: 'in the body', url: 'https://collector.badsite.test/p', host: 'collector.badsite.test', before_submit: true }, 5000));
// a page snapshot sent as an image, after html2canvas loaded; a session-recording service
events.push(ev('network-request', { url: 'https://cdn.example/html2canvas.min.js', method: 'GET', resource_type: 'Script', request_id: 'S1' }, 5200));
events.push(ev('network-request', { url: 'https://collector.badsite.test/shot', method: 'POST', resource_type: 'XHR', request_id: 'P1', post_data: 'img=data:image/png;base64,' + 'A'.repeat(12000) }, 6000));
events.push(ev('network-request', { url: 'https://collector.badsite.test/dom', method: 'POST', resource_type: 'Fetch', request_id: 'P2', post_data: '{"html":"<!DOCTYPE html><html><body>' + 'x'.repeat(3000) + '</body></html>"}' }, 6100));
events.push(ev('network-request', { url: 'https://static.hotjar.com/c/hotjar-1.js', method: 'GET', resource_type: 'Script', request_id: 'H1' }, 6200));
events.push(ev('network-request', { url: 'https://in.hotjar.com/api/v2/client', method: 'POST', resource_type: 'XHR', request_id: 'H2', post_data: '{"events":[1,2,3]}' }, 6300));
// a credential-like input exists in the case (makes the recording service notable)
events.push(ev('input', { target: pw, field: { name: 'pass', type: 'password', value_length: 12, sensitive: true } }, 4000));

const model = M.buildCaseModel({ manifest: { case_id: 'CASE-C' }, events, artifacts: [] });
const c = M.deriveCaptureChannels(model, model.events || events);
assert.equal(c.secrets.length, 1); assert.equal(c.secrets[0].before_submit, 1);
assert.ok(c.typed_while_typing.some((t) => t.host === 'collector.badsite.test' && t.same_site === false), JSON.stringify(c.typed_while_typing));
assert.ok(c.keystroke_requests.some((k) => k.host === 'collector.badsite.test' && k.followed >= 6), JSON.stringify(c.keystroke_requests));
assert.deepEqual(c.page_content_sent.map((p) => p.kind).sort(), ['html', 'image']);
assert.equal(c.replay_services[0].service, 'Hotjar'); assert.equal(c.capture_libraries[0].library, 'html2canvas');

const obs = M.deriveObservations(model, model.events || events);
const byId = (id) => obs.filter((o) => o.id === id);
assert.equal(byId('typed-secret-sent-while-typing')[0].weight, 'high');
assert.equal(byId('typed-text-sent-while-typing')[0].weight, 'notable', 'another site, while typing');
assert.equal(byId('keystroke-requests')[0].weight, 'notable'); assert.match(byId('keystroke-requests')[0].detail, /Time correlation only/);
assert.equal(byId('page-content-sent').length, 2);
assert.equal(byId('session-recording-service')[0].weight, 'notable');
assert.match(byId('page-capture-library')[0].title, /html2canvas, then image data was sent/);
for (const o of obs) { assert.ok(o.event_indexes.length, `${o.id} cites events`); assert.ok(!/malicious|phishing|keylogger|steal/i.test(o.title + o.detail), `${o.id} states facts, not verdicts: ${o.title}`); }
const tags = M.verdictOf(obs).tags.map((t) => t.label);
assert.ok(tags.includes('typed text sent while typing') && tags.includes('page content sent') && tags.includes('session-recording service'), tags.join(', '));

// a key logger on an ordinary field: each key goes alone in its own socket frame to another site
let s3 = 0; const ev3 = (type, extra, ms) => ({ event_id: `G${++s3}`, event_sequence: s3, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/checkout', ...extra });
const nameField = { tag: 'INPUT', attributes: { type: 'text', name: 'cardholder' }, accessible_name: 'Name on card' };
const e3 = [ev3('session-start', {}, 0)];
[...'Hello'].forEach((ch, k) => { e3.push(ev3('keydown', { target: nameField, key: ch }, 1000 + k * 250)); e3.push(ev3('websocket-frame-sent', { url: 'wss://kl.badsite.test/s', payload: JSON.stringify({ t: 'k', v: ch }), request_id: 'WS1' }, 1040 + k * 250)); });
const m3 = M.buildCaseModel({ manifest: { case_id: 'CASE-K' }, events: e3, artifacts: [] });
const c3 = M.deriveCaptureChannels(m3, m3.events || e3);
assert.equal(c3.keys_one_by_one.length, 1, JSON.stringify(c3.keys_one_by_one)); assert.equal(c3.keys_one_by_one[0].keys, 5); assert.equal(c3.keys_one_by_one[0].same_site, false);
const o3 = M.deriveObservations(m3, m3.events || e3).filter((o) => o.id === 'keystrokes-sent-one-by-one');
assert.equal(o3.length, 1); assert.equal(o3[0].weight, 'notable'); assert.match(o3[0].title, /one at a time/); assert.equal(o3[0].event_indexes.length, 10, 'each key and the frame that carried it');
// redacted (sensitive) keys are never matched from the journal
const e4 = e3.map((e) => e.type === 'keydown' ? { ...e, key: '[REDACTED]' } : e);
assert.equal(M.deriveCaptureChannels(M.buildCaseModel({ manifest: { case_id: 'CASE-K2' }, events: e4, artifacts: [] }), e4).keys_one_by_one.length, 0);
// stylesheet rules that load one image per character (a CSS key logger): a key typed again makes no new request; the run goes on past it
{ const e5 = [ev3('session-start', {}, 0)]; const seen = new Set(); let n = 0;
  [...'Hello world'].forEach((ch, k) => { e5.push(ev3('keydown', { target: nameField, key: ch }, 1000 + k * 250)); if (!seen.has(ch)) { seen.add(ch); e5.push(ev3('network-request', { url: 'https://css.badsite.test/k?c=' + encodeURIComponent(ch), method: 'GET', resource_type: 'Image', request_id: 'C' + (++n), initiator: { type: 'parser', url: 'https://css.badsite.test/kl.css?x=1' } }, 1040 + k * 250)); } });
  const m5 = M.buildCaseModel({ manifest: { case_id: 'CASE-K5' }, events: e5, artifacts: [] }); const c5 = M.deriveCaptureChannels(m5, e5);
  assert.equal(c5.keys_one_by_one.length, 1, JSON.stringify(c5.keys_one_by_one)); const k5 = c5.keys_one_by_one[0];
  assert.equal(k5.keys, 11, 'all 11 keys: 8 sent alone, 3 typed again (l, o, l)'); assert.equal(k5.repeats, 3); assert.deepEqual(k5.initiators, ['the document or stylesheet at https://css.badsite.test/kl.css']);
  const o5 = M.deriveObservations(m5, e5).filter((o) => o.id === 'keystrokes-sent-one-by-one'); assert.equal(o5.length, 1); assert.match(o5[0].detail, /Of 11 consecutive keys [(]of 11 typed[)], 8 were each carried alone/); assert.match(o5[0].detail, /the other 3 were keys pressed again/); assert.match(o5[0].detail, /made by the document or stylesheet at https:[/][/]css[.]badsite[.]test[/]kl[.]css/);
  // the socket key logger above sends every key, so nothing is counted as typed again there
  assert.equal(c3.keys_one_by_one[0].repeats, 0); }
// the same with the character in the last part of the address path (url(/k/a.gif)), and ordinary short path parts that are not keys
{ const e6 = [ev3('session-start', {}, 0)]; const seen = new Set(); let n = 0;
  [...'Hello world'].forEach((ch, k) => { e6.push(ev3('keydown', { target: nameField, key: ch }, 1000 + k * 250)); if (!seen.has(ch)) { seen.add(ch); e6.push(ev3('network-request', { url: 'https://css.badsite.test/k/' + encodeURIComponent(ch) + '.gif', method: 'GET', resource_type: 'Image', request_id: 'P' + (++n), initiator: { type: 'parser', url: 'https://css.badsite.test/kl.css' } }, 1040 + k * 250)); } e6.push(ev3('network-request', { url: 'https://shop.example/api/v1', method: 'GET', resource_type: 'Fetch', request_id: 'A' + k }, 1100 + k * 250)); });
  const m6 = M.buildCaseModel({ manifest: { case_id: 'CASE-K6' }, events: e6, artifacts: [] }); const k6 = M.deriveCaptureChannels(m6, e6).keys_one_by_one;
  assert.equal(k6.length, 1, 'only the host that carried the keys: ' + JSON.stringify(k6.map((k) => k.host))); assert.equal(k6[0].keys, 11); assert.equal(k6[0].repeats, 3); assert.deepEqual(k6[0].where, ['in the last part of the address path']); }
// a font face per character, the character as a bare query (url(/f?a)); "@" and the space are escaped (/f?%40, /f?%20)
{ const e7 = [ev3('session-start', {}, 0)]; const seen = new Set(); let n = 0;
  [...'Hi @me now'].forEach((ch, k) => { e7.push(ev3('keydown', { target: nameField, key: ch }, 1000 + k * 250)); if (!seen.has(ch)) { seen.add(ch); e7.push(ev3('network-request', { url: 'https://font.badsite.test/f?' + encodeURIComponent(ch), method: 'GET', resource_type: 'Font', request_id: 'F' + (++n), initiator: { type: 'parser', url: 'https://font.badsite.test/fl.css' } }, 1040 + k * 250)); } });
  const m7 = M.buildCaseModel({ manifest: { case_id: 'CASE-K7' }, events: e7, artifacts: [] }); const k7 = M.deriveCaptureChannels(m7, e7).keys_one_by_one;
  assert.equal(k7.length, 1); assert.equal(k7[0].keys, 10, 'all 10 keys: ' + JSON.stringify(k7[0])); assert.equal(k7[0].repeats, 1, 'the second space'); }
// typed text in the host name of a WebRTC STUN server (RTCPeerConnection iceServers), and the count of what carried typed text:
// one request found by every typed prefix is one request
{ const e8 = [ev3('session-start', {}, 0)]; const v8 = 'hello world 42'; const qf = { tag: 'INPUT', attributes: { type: 'text', name: 'q' }, accessible_name: 'Search' };
  for (let i = 1; i <= v8.length; i++) e8.push(ev3('input', { target: qf, field: { name: 'q', type: 'text', value: v8.slice(0, i), sensitive: false } }, 1000 + i * 200));
  e8.push(ev3('network-request', { url: 'https://other.test/c', method: 'POST', post_data: JSON.stringify({ q: v8 }), request_id: 'Q1' }, 5000));
  const hex8 = Buffer.from(v8).toString('hex'); e8.push(ev3('main-world-hook-event', { hook_event_name: 'webrtc-peer-connection', hook_data: { pc_id: 'PC-1', ice_servers: [{ urls: ['stun:' + hex8 + '.collector.test:3478'] }] } }, 5200));
  const m8 = M.buildCaseModel({ manifest: { case_id: 'CASE-K8' }, events: e8, artifacts: [] }); const tw = M.deriveCaptureChannels(m8, e8).typed_while_typing;
  const body = tw.find((t) => t.host === 'other.test'); assert.ok(body && body.count === 1, 'one request is counted once: ' + JSON.stringify(tw.map((t) => [t.host, t.count])));
  const stun = tw.find((t) => /WebRTC STUN server address/.test(t.where)); assert.ok(stun && stun.host === 'collector.test' && stun.count === 1 && /hex/.test(stun.encoding), 'the STUN host name, reported as its site: ' + JSON.stringify(stun));
  // the same text in the address of a WebSocket (new WebSocket(url)): its handshake is journaled as websocket-open
  { const e9 = e8.filter((e) => e.type !== 'network-request' && e.type !== 'main-world-hook-event'); e9.push(ev3('websocket-open', { url: 'wss://sock.other.test/s?d=' + encodeURIComponent(v8), request_id: 'W1' }, 5100));
    const m9 = M.buildCaseModel({ manifest: { case_id: 'CASE-K9' }, events: e9, artifacts: [] }); const t9 = M.deriveCaptureChannels(m9, e9).typed_while_typing;
    assert.ok(t9.length === 1 && t9[0].host === 'sock.other.test' && t9[0].where === 'in the address of a WebSocket' && t9[0].count === 1, 'typed text in a WebSocket address: ' + JSON.stringify(t9)); }
  // one socket per key (ws://.../k?c=<key>): one key per request, and the keystroke correlation counts the sockets opened
  { const e10 = [ev3('session-start', {}, 0)]; [...'Hello'].forEach((ch, k) => { e10.push(ev3('keydown', { target: nameField, key: ch }, 1000 + k * 250)); e10.push(ev3('websocket-open', { url: 'ws://kl.badsite.test/k?c=' + encodeURIComponent(ch), request_id: 'WK' + k }, 1030 + k * 250)); });
    const m10 = M.buildCaseModel({ manifest: { case_id: 'CASE-K10' }, events: e10, artifacts: [] }); const k10 = M.deriveCaptureChannels(m10, e10).keys_one_by_one;
    assert.ok(k10.length === 1 && k10[0].keys === 5 && k10[0].where[0] === 'in the address of a WebSocket', 'one socket per key: ' + JSON.stringify(k10)); }
  // typed text as a whole path segment (/c/<value>/x.gif, /b/<base64>.gif, /h/<hex>): 8 characters or more, the whole segment only;
  // an image named after part of what was typed (/im/hello-world-poster.jpg) is not counted
  { const e11 = e8.filter((e) => e.type !== 'network-request' && e.type !== 'main-world-hook-event'); const b11 = Buffer.from(v8).toString('base64').replace(/=+$/, '');
    e11.push(ev3('network-request', { url: 'https://path.other.test/c/' + encodeURIComponent(v8) + '/x.gif', method: 'GET', resource_type: 'Image', request_id: 'P1' }, 5100));
    e11.push(ev3('network-request', { url: 'https://path.other.test/b/' + b11 + '.gif', method: 'GET', resource_type: 'Image', request_id: 'P2' }, 5150));
    e11.push(ev3('network-request', { url: 'https://hex.other.test/h/' + Buffer.from(v8).toString('hex'), method: 'GET', resource_type: 'Fetch', request_id: 'P3' }, 5200));
    e11.push(ev3('network-request', { url: 'https://cdn.shop.test/im/hello-world-poster.jpg', method: 'GET', resource_type: 'Image', request_id: 'P4' }, 5250));
    const m11 = M.buildCaseModel({ manifest: { case_id: 'CASE-K11' }, events: e11, artifacts: [] }); const f11 = M.deriveDataFlows(m11, e11).flows.filter((r) => r.source.kind === 'typed');
    const by = (h) => f11.find((r) => r.host === h); assert.ok(by('path.other.test') && by('path.other.test').count === 2 && by('path.other.test').where === 'in a path segment of the address', JSON.stringify(f11.map((r) => [r.host, r.where, r.encoding, r.count])));
    assert.ok(by('hex.other.test') && by('hex.other.test').encoding === 'hex'); assert.ok(!by('cdn.shop.test'), 'part of the text inside an image name is not counted'); }
  // a short typed value counts only as a whole token: "comp" typed is not found in "complete" (seen in Page telemetry with
  // loadState "complete"), and is found when it is a value of its own
  { const e12 = [ev3('session-start', {}, 0)]; const sf = { tag: 'INPUT', attributes: { type: 'text', name: 's' }, accessible_name: 'Search' };
    for (let i = 1; i <= 4; i++) e12.push(ev3('input', { target: sf, field: { name: 's', type: 'text', value: 'comp'.slice(0, i), sensitive: false } }, 1000 + i * 200));
    e12.push(ev3('network-request', { url: 'https://telemetry.other.test/e', method: 'POST', post_data: JSON.stringify({ data: { loadState: 'complete' } }), request_id: 'T1' }, 3000));
    const f12 = () => M.deriveDataFlows(M.buildCaseModel({ manifest: { case_id: 'CASE-K12' }, events: e12, artifacts: [] }), e12).flows.filter((r) => r.source.kind === 'typed');
    assert.equal(f12().length, 0, 'part of a word is not the typed text: ' + JSON.stringify(f12().map((r) => [r.host, r.source.value])));
    e12.push(ev3('network-request', { url: 'https://suggest.other.test/q?term=comp', method: 'GET', request_id: 'T2' }, 3200));
    assert.ok(f12().some((r) => r.host === 'suggest.other.test'), 'the same four letters as a value of their own are found'); }
  const o8 = M.deriveObservations(m8, e8).filter((o) => o.id === 'typed-text-sent-while-typing'); assert.ok(o8.some((o) => /^1 peer connection[(]s[)] a script created carried the text/.test(o.detail)), JSON.stringify(o8.map((o) => o.detail.slice(0, 80)))); assert.ok(o8.some((o) => /^1 request[(]s[)] carried the text/.test(o.detail))); }

// hashes of a typed value, matched at capture time: another site is notable, the page's own site is information
let s5 = 0; const ev5 = (type, extra, ms) => ({ event_id: `H${++s5}`, event_sequence: s5, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/signup', ...extra });
const e5 = [ev5('session-start', {}, 0), ev5('input', { target: field, field: { name: 'email', type: 'email', value: 'a@b.example', sensitive: false } }, 100),
  ev5('typed-value-hash-sent', { field_label: 'Email', sensitive: false, value_length: 11, algorithm: 'SHA-256', normalised: 'trimmed and lower-cased', where: 'in the address', host: 'analytics.adnet.test', url: 'https://analytics.adnet.test/i', before_submit: true }, 200),
  ev5('typed-value-hash-sent', { field_label: 'Email', sensitive: false, value_length: 11, algorithm: 'SHA-256', normalised: 'as typed', where: 'in the body', host: 'www.shop.example', url: 'https://www.shop.example/t', before_submit: false }, 300)];
const m5 = M.buildCaseModel({ manifest: { case_id: 'CASE-H' }, events: e5, artifacts: [] });
const h5 = M.deriveCaptureChannels(m5, m5.events || e5).hashes; assert.equal(h5.length, 2);
const o5 = M.deriveObservations(m5, m5.events || e5).filter((o) => o.id === 'typed-value-hash-sent');
assert.equal(o5.find((o) => /adnet/.test(o.title)).weight, 'notable'); assert.equal(o5.find((o) => /shop.example/.test(o.title)).weight, 'info');
assert.match(o5[0].detail, /same value always gives the same hash/);
assert.ok(M.verdictOf(M.deriveObservations(m5, m5.events || e5)).tags.some((t) => t.label === 'hash of typed text sent'));

// a search box on the same site that sends suggestions as you type is information, not notable
let s2 = 0; const ev2 = (type, extra, ms) => ({ event_id: `F${++s2}`, event_sequence: s2, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://www.example.com/', ...extra });
const search = { tag: 'INPUT', attributes: { type: 'search', name: 'q' }, accessible_name: 'Search' };
const e2 = [ev2('session-start', {}, 0)];
for (let k = 1; k <= 8; k++) { e2.push(ev2('keydown', { target: search, key: 'a' }, k * 200)); e2.push(ev2('input', { target: search, field: { name: 'q', type: 'search', value: 'weather in'.slice(0, 3 + k), sensitive: false } }, k * 200 + 1)); e2.push(ev2('network-request', { url: `https://www.example.com/suggest?q=${encodeURIComponent('weather in'.slice(0, 3 + k))}`, method: 'GET', resource_type: 'XHR', request_id: `Q${k}` }, k * 200 + 50)); }
const o2 = M.deriveObservations(M.buildCaseModel({ manifest: { case_id: 'CASE-S' }, events: e2, artifacts: [] }), e2);
assert.ok(o2.filter((o) => /typed-text-sent-while-typing|keystroke-requests/.test(o.id)).every((o) => o.weight === 'info'), 'same-site suggestions are informational');
// page captures made in the page: a large canvas exported then a binary upload elsewhere; a small (fingerprint-sized) canvas is ignored;
// the whole HTML read with no upload after is information; page HTML hidden in base64 or URL-encoding; an image uploaded as binary
let s6 = 0; const ev6 = (type, extra, ms) => ({ event_id: `G${++s6}`, event_sequence: s6, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://bank.example/login', ...extra });
const caller = [{ fn: 'snap', url: 'https://cdn.grabber.test/g.js', line: 1, col: 9 }];
const hook = (name, data, ms, tab) => ev6('main-world-hook-event', { hook_event_name: name, hook_data: data, capability: 'page-capture', caller, tab_id: tab || 'TAB-1' }, ms);
const b64 = Buffer.from('<!DOCTYPE html><html><head><title>t</title></head><body>' + 'y'.repeat(4000) + '</body></html>').toString('base64');
const e6 = [ev6('session-start', {}, 0),
  hook('canvas-exported', { api: 'toDataURL', width: 220, height: 30, format: 'image/png', output_length: 900 }, 500),
  hook('canvas-exported', { api: 'toBlob', width: 1280, height: 720, viewport_width: 1280, viewport_height: 720, format: 'image/jpeg', output_length: 180000 }, 1000),
  ev6('network-request', { url: 'https://drop.grabber.test/up', method: 'POST', resource_type: 'Fetch', request_id: 'U1', has_post_data: true, request_headers: { 'Content-Type': 'image/jpeg' } }, 1600),
  hook('page-html-read', { api: 'html.outerHTML', length: 52000 }, 3000, 'TAB-2'),
  ev6('network-request', { url: 'https://drop.grabber.test/b', method: 'POST', resource_type: 'XHR', request_id: 'U2', has_post_data: true, post_data: 'd=' + b64 }, 20000),
  ev6('network-request', { url: 'https://drop.grabber.test/u', method: 'POST', resource_type: 'XHR', request_id: 'U3', has_post_data: true, post_data: 'h=' + encodeURIComponent('<html><body>' + 'z'.repeat(3000)) }, 21000)];
const m6 = M.buildCaseModel({ manifest: { case_id: 'CASE-P' }, events: e6, artifacts: [] }); const c6 = M.deriveCaptureChannels(m6, m6.events || e6);
assert.equal(c6.page_captures.length, 2, JSON.stringify(c6.page_captures));
const canv = c6.page_captures.find((g) => g.kind === 'canvas'); assert.equal(canv.max_width, 1280); assert.equal(canv.script, 'https://cdn.grabber.test/g.js');
assert.equal(canv.sent.length, 1); assert.equal(canv.sent[0].host, 'drop.grabber.test'); assert.equal(canv.sent[0].unread, 1); assert.equal(canv.sent[0].same_site, false);
assert.equal(c6.page_captures.find((g) => g.kind === 'html').sent.length, 0, 'no upload from that tab within 10 s');
const enc = c6.page_content_sent.map((p) => p.kind + ':' + (p.encoding || '')).sort();
assert.deepEqual(enc, ['html:URL-encoded', 'html:base64', 'image:binary upload (image/jpeg)'], JSON.stringify(enc));
const o6 = M.deriveObservations(m6, m6.events || e6);
const drawn = o6.find((o) => o.id === 'page-drawn-to-image'); assert.equal(drawn.weight, 'info', 'an unreadable body alone does not make it notable'); assert.match(drawn.title, /1280×720 canvas was turned into an image, then an upload the recorder could not read went to drop\.grabber\.test/); assert.match(drawn.detail, /timing and size only/);
assert.equal(o6.find((o) => o.id === 'page-html-read').weight, 'info');
assert.ok(M.verdictOf(o6).tags.some((t) => t.label === 'page content sent'));
// review fixes: repeated exports and uploads are each counted once; an unreadable body is not called large and alone is information;
// an image uploaded after a file was chosen is the analyst's file; repeats with different weights are not merged
let s8 = 0; const ev8 = (type, extra, ms, tab) => ({ event_id: `K${++s8}`, event_sequence: s8, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: tab || 'TAB-1', page_url: 'https://bank.example/login', ...extra });
const hook8 = (ms, tab) => ev8('main-world-hook-event', { hook_event_name: 'canvas-exported', hook_data: { api: 'toDataURL', width: 1000, height: 600, output_length: 1000 }, caller }, ms, tab);
const e8 = [ev8('session-start', {}, 0)];
for (let k = 0; k < 15; k++) { e8.push(hook8(1000 + k * 1000)); e8.push(ev8('network-request', { url: 'https://drop.grabber.test/s', method: 'POST', resource_type: 'XHR', request_id: `S${k}`, has_post_data: true, post_data: 'x'.repeat(900) }, 1500 + k * 1000)); }
e8.push(hook8(1000, 'TAB-2')); e8.push(ev8('network-request', { url: 'https://beacon.other.test/b', method: 'POST', resource_type: 'Ping', request_id: 'B1', has_post_data: true }, 1200, 'TAB-2'));
e8.push(ev8('file-selected', { files: [{ name: 'avatar.png', size: 12 }] }, 500, 'TAB-3')); e8.push(ev8('network-request', { url: 'https://cdn.uploads.test/up', method: 'POST', resource_type: 'Fetch', request_id: 'F1', has_post_data: true, request_headers: { 'content-type': 'image/png' } }, 900, 'TAB-3'));
const m8 = M.buildCaseModel({ manifest: { case_id: 'CASE-R' }, events: e8, artifacts: [] }); const c8 = M.deriveCaptureChannels(m8, m8.events || e8);
const g1 = c8.page_captures.find((g) => g.tab_id === 'TAB-1'); assert.equal(g1.sent[0].requests, 15, `each upload counted once: ${g1.sent[0].requests}`); assert.equal(g1.sent[0].bytes, 15 * 900);
const o8 = M.deriveObservations(m8, m8.events || e8);
const unreadObs = o8.find((o) => o.id === 'page-drawn-to-image' && /could not read/.test(o.title)); assert.ok(unreadObs, JSON.stringify(o8.map((o) => o.title))); assert.equal(unreadObs.weight, 'info'); assert.ok(!/large|half/.test(unreadObs.title));
assert.ok(o8.some((o) => o.id === 'page-drawn-to-image' && o.weight === 'notable' && /at least half as large went to drop\.grabber\.test/.test(o.title)));
const upl = o8.find((o) => o.id === 'file-upload-sent'); assert.ok(upl && upl.weight === 'info' && /after a file was chosen/.test(upl.title)); assert.ok(!o8.some((o) => o.id === 'page-content-sent'), 'a chosen file is not reported as page content');
// grouping keeps a notable line apart from an info line of the same rule
const gEv = [ev8('session-start', {}, 0)]; const fieldA = { tag: 'INPUT', attributes: { type: 'search', name: 'q' }, accessible_name: 'q' };
for (const [tab, host, base] of [['TAB-5', '10.0.0.5', 0], ['TAB-6', '10.0.0.6', 5000]]) for (let k = 1; k <= 3; k++) { gEv.push({ ...ev8('input', { target: fieldA, field: { name: 'q', type: 'search', value: 'weather'.slice(0, 3 + k), sensitive: false } }, base + k * 200, tab), page_url: 'http://10.0.0.5/' }); gEv.push({ ...ev8('network-request', { url: `https://${host}/s?q=${'weather'.slice(0, 3 + k)}`, method: 'GET', resource_type: 'XHR', request_id: `Q${tab}${k}` }, base + k * 200 + 50, tab), page_url: 'http://10.0.0.5/' }); }
const oG = M.deriveObservations(M.buildCaseModel({ manifest: { case_id: 'CASE-G' }, events: gEv, artifacts: [] }), gEv).filter((o) => o.id === 'typed-text-sent-while-typing');
assert.ok(oG.some((o) => o.weight === 'notable' && /10\.0\.0\.6/.test(o.title)) && oG.some((o) => o.weight === 'info' && /10\.0\.0\.5/.test(o.title)), `the cross-site line survives grouping: ${JSON.stringify(oG.map((o) => [o.weight, o.title]))}`);

// recording-service hosts seen on real pages: Yandex Webvisor's own host, Inspectlet's .io host
const e7 = [ev6('session-start', {}, 0), ev6('network-request', { url: 'https://mc.webvisor.org/metrika/tag_ww.js', method: 'GET', resource_type: 'Script', request_id: 'W1' }, 10), ev6('network-request', { url: 'https://www.inspectlet.io/i.js', method: 'GET', resource_type: 'Script', request_id: 'W2' }, 20)];
const m7 = M.buildCaseModel({ manifest: { case_id: 'CASE-W' }, events: e7, artifacts: [] });
assert.deepEqual(M.deriveCaptureChannels(m7, m7.events || e7).replay_services.map((s) => s.service).sort(), ['Inspectlet', 'Yandex Metrica (Webvisor)']);

// F19 / F35: the not-sealed line and the clock come from the manifest and the session-start runtime only
assert.equal(M.unsealedNotice({ finished_utc: '2026-11-26T01:00:00Z' }), null);
const rn = M.unsealedNotice({ recovered: true, recovered_utc: '2026-11-26T02:00:00Z', event_count: 4812, interrupted_after_utc: '2026-11-26T01:03:11.5Z', missing_artifacts: [{}, {}, {}] });
assert.equal(rn.kind, 'recovered'); assert.match(rn.text, /journal ends after 4,812 events, the last at 2026-11-26 01:03:11 UTC\. 3 files listed in the journal were not found\./);
assert.equal(M.unsealedNotice({}).kind, 'unsealed');
assert.match(M.clockFact({ host_timezone: 'Asia/Calcutta', host_utc_offset: '+05:30', clock_source: 'x' }), /^Asia\/Calcutta \(UTC\+05:30\) at the start of recording\. .*not compared with an external time source/);
assert.match(M.clockFact({ host_timezone: 'Europe/Paris' }), /offset not recorded/); assert.equal(M.clockFact({}), null);
// a key logger that buffers: an ordinary field's text goes out in pieces of three, each a value on its own, after it was typed
{
  let s5 = 0; const ev5 = (type, extra, ms) => ({ event_id: `P${++s5}`, event_sequence: s5, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/checkout', ...extra });
  const build = (order, early) => { s5 = 0; const e5 = [ev5('session-start', {}, 0)]; const typed = 'Jane Q Doe'; [...typed].forEach((ch, k) => e5.push(ev5('keydown', { target: nameField, key: ch }, 1000 + k * 200)));
    const chunks = ['Jan', 'e Q', ' Do']; const at = early ? [500, 600, 700] : [1500, 2100, 2700]; order.forEach((n, k) => e5.push(ev5('network-request', { url: 'https://kl.badsite.test/b', method: 'POST', has_post_data: true, post_data: JSON.stringify({ b: chunks[n] }), request_id: 'R' + k }, at[k])));
    e5.sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc)); const m5 = M.buildCaseModel({ manifest: { case_id: 'CASE-P' }, events: e5, artifacts: [] }); return { m5, e5: m5.events || e5 }; };
  const { m5, e5 } = build([0, 1, 2]); const c5 = M.deriveCaptureChannels(m5, e5);
  assert.equal(c5.keys_in_pieces.length, 1, JSON.stringify(c5.keys_in_pieces)); assert.equal(c5.keys_in_pieces[0].matched, 9); assert.equal(c5.keys_in_pieces[0].pieces, 3); assert.equal(c5.keys_in_pieces[0].same_site, false);
  const o5 = M.deriveObservations(m5, e5).filter((o) => o.id === 'typed-text-sent-in-pieces'); assert.equal(o5.length, 1); assert.equal(o5[0].weight, 'notable'); assert.match(o5[0].title, /in 3 pieces$/); assert.match(o5[0].detail, /^9 consecutive characters \(of 10 typed\)/);
  // out of order, or sent before the characters were typed: not pieces of the text
  { const r = build([1, 0, 2]); assert.equal(M.deriveCaptureChannels(r.m5, r.e5).keys_in_pieces.length, 0, 'pieces out of order'); }
  { const r = build([0, 1, 2], true); assert.equal(M.deriveCaptureChannels(r.m5, r.e5).keys_in_pieces.length, 0, 'pieces before typing'); }
  // A search box that sends the whole text typed so far after every key (as Algolia's search does: {"query":"f"}, {"query":"fw"}, ...) is not a text sent in pieces: one request carried the run whole. hn.algolia.com reported such typing 'in 2 pieces': 'fwrprobe' from one request and a lone '7' from the next, which was the search's own setting minProximity: 7, while that request also carried 'fwrprobe7' whole.
  { s5 = 0; const typed = 'fwrprobe7q2 hello'; const e6 = [ev5('session-start', {}, 0)]; [...typed].forEach((ch, k) => { e6.push(ev5('keydown', { target: nameField, key: ch }, 1000 + k * 140)); e6.push(ev5('network-request', { url: 'https://search.example-dsn.test/1/indexes/items/query', method: 'POST', has_post_data: true, post_data: JSON.stringify({ query: typed.slice(0, k + 1), page: 0, hitsPerPage: 30, minProximity: 7 }), request_id: 'Q' + k }, 1060 + k * 140)); });
    const m6 = M.buildCaseModel({ manifest: { case_id: 'CASE-Q' }, events: e6, artifacts: [] }); const c6 = M.deriveCaptureChannels(m6, m6.events || e6); assert.equal(c6.keys_in_pieces.length, 0, 'a growing query is not pieces: ' + JSON.stringify(c6.keys_in_pieces)); }
  // the matcher itself: single characters only within 1.5 s of being typed; case-insensitive letters are said so
  const one = M.piecesOf('abcdefg', [{ at: 10, atoms: ['ab'] }, { at: 20, atoms: ['C'] }, { at: 30, atoms: ['defg'] }], [1, 2, 3, 4, 5, 6, 7]); assert.equal(one.matched, 7); assert.equal(one.caseDiffers, true);
  assert.equal(M.piecesOf('abcdefg', [{ at: 10, atoms: ['ab'] }, { at: 5000, atoms: ['c'] }, { at: 5010, atoms: ['defg'] }], [1, 2, 3, 4, 5, 6, 7]), null, 'a lone character long after it was typed breaks the run');
  assert.equal(M.piecesOf('abcdefg', [{ at: 10, atoms: ['abc'] }, { at: 20, atoms: ['xyz'] }], null), null, 'one piece is not pieces');
}
// typed text as character codes, and inside a decoded (gzip) body; page HTML inside a decoded body
{
  let s6 = 0; const ev6 = (type, extra, ms) => ({ event_id: `Q${++s6}`, event_sequence: s6, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/login', ...extra });
  const e6 = [ev6('session-start', {}, 0), ev6('input', { target: field, field: { type: 'email', name: 'email', value: 'abc@d.test', sensitive: false } }, 1000)];
  e6.push(ev6('network-request', { url: 'https://cc.other.test/c', method: 'POST', has_post_data: true, post_data: [...'abc@d.test'].map((c) => c.charCodeAt(0)).join(','), request_id: 'C1' }, 1200));
  e6.push(ev6('network-request', { url: 'https://rp.replay.test/r', method: 'POST', has_post_data: true, post_data: '\u001f\u008b...', request_id: 'G1' }, 1300));
  e6.push(ev6('network-body-decoded', { url: 'https://rp.replay.test/r', transport: 'http', direction: 'request', request_id: 'G1', derived: true, format: 'gzip', decoded: true, decoded_bytes: 9000, decoded_text: JSON.stringify({ events: [{ t: 3, d: { text: 'abc@d.test' } }, { t: 2, html: '<!doctype html><html><body>' + 'x'.repeat(3000) + '</body></html>' }] }) }, 1301));
  const m6 = M.buildCaseModel({ manifest: { case_id: 'CASE-Q' }, events: e6, artifacts: [] }); const c6 = M.deriveCaptureChannels(m6, m6.events || e6);
  const flows6 = c6.typed_while_typing.map((t) => t.host + '|' + t.where + '|' + t.encoding);
  assert.ok(flows6.includes('cc.other.test|in the request body|as character codes'), JSON.stringify(flows6));
  assert.ok(flows6.includes('rp.replay.test|in the gzip-compressed request body|as written'), JSON.stringify(flows6));
  const html6 = c6.page_content_sent.filter((p) => p.kind === 'html'); assert.equal(html6.length, 1, JSON.stringify(c6.page_content_sent)); assert.equal(html6[0].encoding, 'gzip-compressed'); assert.equal(html6[0].bytes, 9000); assert.equal(html6[0].where, 'request body');
}
// on a very large case the viewer leaves out sent frames; capture channels still come from every event, with indexes mapped to the viewer's copy
{
  const R = require('../lib/report'); if (!process.env.FWR_VIEWER_EVENT_CAP) assert.equal(R.VIEWER_EVENT_CAP, Infinity, 'the viewer holds every event unless a cap is asked for'); assert.equal(R.selectViewerEvents(new Array(200000).fill({ type: 'scroll' })).omitted, null, 'nothing left out by default');
  const big = e3.concat(Array.from({ length: 30 }, (_, k) => ev3('scroll', { y: k }, 3000 + k)));
  const sel = R.selectViewerEvents(big, 8); assert.ok(!sel.events.some((e) => e.type === 'websocket-frame-sent'), 'frames left out of the viewer');
  const row = sel.omitted.rows.find((r) => r.type === 'websocket-frame-sent'); assert.deepEqual(row, { type: 'websocket-frame-sent', in_journal: 5, in_viewer: 0, left_out: 5, why: 'High-volume type' });
  const d = R.derivedForViewer({ case_id: 'CASE-BIG' }, big, [], sel.events); assert.ok(!d.error, d.error); assert.match(d.basis, /from all 41 events in the journal; this viewer holds 6/);
  assert.equal(d.capture_channels.keys_one_by_one.length, 1, 'the socket key logger is still found');
  const o = d.observations.find((x) => x.id === 'keystrokes-sent-one-by-one'); assert.ok(o, 'and observed'); assert.equal(o.event_indexes_left_out, 5, 'the five frames are counted as left out');
  assert.ok(o.event_indexes.length === 5 && o.event_indexes.every((i) => sel.events[i] && sel.events[i].type === 'keydown'), 'the remaining evidence points at the keys in the viewer copy');
  { const html = R.renderReport({ case_id: 'CASE-BIG' }, big, [], { viewerEventCap: 8 }); const m = html.match(/window\.CASE_DERIVED=(.*?);window\.CASE_VIDEO=/); const inline = JSON.parse(m[1]);
    assert.equal(inline.capture_channels.keys_one_by_one.length, 1, 'the written viewer carries what was derived from every event'); }
  // a journal too large for one viewer file (simulated: an event whose serialisation hits the string limit) still gives a viewer, which says why it holds fewer events
  { const huge = e3.concat(Array.from({ length: 3000 }, (_, k) => ev3('scroll', { y: k, box: k === 2999 ? { toJSON() { throw new RangeError('Invalid string length'); } } : { k } }, 4000 + k)));
    const html = R.renderReport({ case_id: 'CASE-HUGE' }, huge, []); const om = JSON.parse(html.match(/window\.CASE_VIEWER_OMITTED=(.*?);window\./)[1]);
    assert.ok(om && om.shown < om.total && /larger than one viewer file can hold/.test(om.reason), JSON.stringify(om && { shown: om.shown, total: om.total, reason: om.reason })); }
  assert.equal(R.remapIndexes({ event_index: 3, frame_index: 3, a: [{ event_index: 1 }] }, [0, -1, 2, -1]).event_index, null); assert.equal(R.remapIndexes({ frame_index: 3 }, []).frame_index, 3);
}
{
  let s7 = 0; const ev7 = (type, extra, ms, page) => ({ event_id: `S${++s7}`, event_sequence: s7, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: page, ...extra });
  const box = { tag: 'INPUT', attributes: { type: 'search', name: 'q' }, accessible_name: 'Search' }; const e7 = [ev7('session-start', {}, 0, 'https://www.example.com/')];
  [...'shoes'].forEach((ch, k) => e7.push(ev7('keydown', { target: box, key: ch }, 1000 + k * 150, 'https://www.example.com/')));
  e7.push(ev7('network-request', { url: 'https://www.example.com/search?q=shoes', method: 'GET', request_id: 'N1', resource_type: 'Document' }, 2000, 'https://www.example.com/'));
  [...'boots'].forEach((ch, k) => e7.push(ev7('keydown', { target: box, key: ch }, 4000 + k * 150, 'https://www.example.com/search?q=shoes')));
  e7.push(ev7('network-request', { url: 'https://www.example.com/search?q=boots', method: 'GET', request_id: 'N2', resource_type: 'Document' }, 5000, 'https://www.example.com/search?q=shoes'));
  const m7 = M.buildCaseModel({ manifest: { case_id: 'CASE-S' }, events: e7, artifacts: [] }); assert.equal(M.deriveCaptureChannels(m7, m7.events || e7).keys_in_pieces.length, 0, 'two searches on two pages are not one text sent in pieces');
  // Ctrl+A then retyping starts a new run too
  const e8 = e7.slice(0, 6).concat([ev7('keydown', { target: box, key: 'a', modifiers: { ctrl: true } }, 1900, 'https://www.example.com/')]); assert.ok(e8.length > 6);
  // typed "123456" and a payload holding an ascending list of numbers
  let s9 = 0; const ev9 = (type, extra, ms) => ({ event_id: `T${++s9}`, event_sequence: s9, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/', ...extra });
  const e9 = [ev9('session-start', {}, 0), ev9('input', { target: field, field: { type: 'text', name: 'code', value: '123456', sensitive: false } }, 1000), ev9('network-request', { url: 'https://x.other.test/p', method: 'POST', has_post_data: true, post_data: '{"seq":[47,48,49,50,51,52,53,54,55]}', request_id: 'P9' }, 1100)];
  const m9 = M.buildCaseModel({ manifest: { case_id: 'CASE-T' }, events: e9, artifacts: [] }); assert.equal(M.deriveCaptureChannels(m9, m9.events || e9).typed_while_typing.filter((t) => t.encoding === 'as character codes').length, 0, 'an ascending list is not the typed text as codes');
}
// any value: cookie values, page-address values and values handed over in a redirect, found in requests to other sites
{
  let sa = 0; const eva = (type, extra, ms, page) => ({ event_id: `V${++sa}`, event_sequence: sa, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: page || 'https://shop.example/', ...extra });
  const ev = [eva('session-start', {}, 0)];
  ev.push(eva('network-request', { url: 'https://shop.example/', method: 'GET', request_id: 'A1', resource_type: 'Document' }, 100));
  ev.push(eva('network-response-cookies', { request_id: 'A1', set_cookie_lines: ['sessionid=Zx81kQpLm2Vt; Path=/; HttpOnly', 'theme=dark', 'ts=1732600000'] }, 120));
  ev.push(eva('network-request', { url: 'https://shop.example/api', method: 'GET', request_id: 'A2', resource_type: 'XHR' }, 200));
  ev.push(eva('network-request-cookies', { request_id: 'A2', extra_headers: { Cookie: '_ga=GA1.1.9988776655.1732600000; sessionid=Zx81kQpLm2Vt' } }, 201));
  ev.push(eva('did-navigate', { url: 'https://shop.example/welcome?token=eyJhbGciOiJIUzI1NiJ9abc&lang=en-GB' }, 300));
  ev.push(eva('network-request', { url: 'https://shop.example/api/me?sid=Zx81kQpLm2Vt', method: 'GET', request_id: 'A3', resource_type: 'XHR' }, 400));
  ev.push(eva('network-request', { url: 'https://collect.tracker.test/c?cid=GA1.1.9988776655.1732600000&dl=' + encodeURIComponent('https://shop.example/welcome?token=eyJhbGciOiJIUzI1NiJ9abc&lang=en-GB') + '&t=1732600000', method: 'GET', request_id: 'A4', resource_type: 'Image' }, 500));
  ev.push(eva('network-request', { url: 'https://evil.other.test/x', method: 'POST', has_post_data: true, post_data: JSON.stringify({ s: 'Zx81kQpLm2Vt' }), request_id: 'A5', resource_type: 'Fetch' }, 600));
  ev.push(eva('network-request', { url: 'https://sync.adnet.test/match?uid=ZZZx81kQpLm2Vtq', method: 'GET', request_id: 'A6', resource_type: 'Image' }, 650));
  ev.push(eva('network-request', { url: 'https://login.partner.test/cb?code=Q9w8E7r6T5y4&state=xyz', method: 'GET', request_id: 'A7', resource_type: 'Document', redirect_response: { status: 302, url: 'https://shop.example/oauth/start' } }, 700));
  const mv = M.buildCaseModel({ manifest: { case_id: 'CASE-V' }, events: ev, artifacts: [] }); const ev2 = mv.events || ev; const fl = M.deriveDataFlows(mv, ev2).flows;
  const got = fl.filter((r) => r.source.kind !== 'typed').map((r) => r.source.kind + ':' + r.source.name + '->' + r.host).sort();
  assert.deepEqual(got, ['cookie:_ga->collect.tracker.test', 'cookie:sessionid->evil.other.test', 'page-address:token->collect.tracker.test', 'redirect:code->login.partner.test'], JSON.stringify(got));
  // not listed: the same site (shop.example/api/me), a timestamp (ts, t=), short or common values (theme=dark, lang), a value inside a longer token (sync.adnet.test)
  const ob = M.deriveObservations(mv, ev2); const pick = (id) => ob.filter((o) => o.id === id).map((o) => o.weight + ': ' + o.title);
  assert.deepEqual(pick('cookie-value-sent-elsewhere').sort(), ['info: The value of cookie “_ga” of shop.example was sent to collect.tracker.test', 'notable: The value of cookie “sessionid” of shop.example was sent to evil.other.test']);
  assert.deepEqual(pick('address-value-sent-elsewhere'), ['notable: A value from the address of a page on shop.example (parameter “token”) was sent to collect.tracker.test']);
  assert.deepEqual(pick('value-handed-in-redirect'), ['info: shop.example handed a value (parameter “code”) to login.partner.test in a redirect'], 'a redirect\'s code parameter is ordinary sign-in hand-over: information');
  const cs = ob.find((o) => o.id === 'cookie-value-sent-elsewhere' && /sessionid/.test(o.title)); assert.ok(cs.event_indexes.every((i) => ev2[i]) && cs.event_indexes.length === 2, 'cites where the cookie came from and the request that carried it');
}
// shared hosting: each customer name is its own site; a URL in a cookie is not an identifier
assert.equal(M.siteOf('paypal-verify.vercel.app'), 'paypal-verify.vercel.app'); assert.notEqual(M.siteOf('paypal-verify.vercel.app'), M.siteOf('metamask-web.vercel.app')); assert.equal(M.siteOf('a.b.github.io'), 'b.github.io'); assert.equal(M.siteOf('www.bbc.co.uk'), 'bbc.co.uk');
{ let sb = 0; const evb = (type, extra, ms) => ({ event_id: `W${++sb}`, event_sequence: sb, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://paypal-verify.vercel.app/auth/signin', ...extra });
  const eb = [evb('session-start', {}, 0), evb('network-request', { url: 'https://paypal-verify.vercel.app/auth/signin', method: 'GET', request_id: 'B1', resource_type: 'Document' }, 10), evb('network-response-cookies', { request_id: 'B1', set_cookie_lines: ['__Secure-authjs.callback-url=https%3A%2F%2Fpaypal-verify.vercel.app%2Fauth%2Fsignin; Path=/', 'sid=Ab12Cd34Ef56Gh; Path=/'] }, 20), evb('network-request', { url: 'https://metamask-web.vercel.app/p?u=' + encodeURIComponent('https://paypal-verify.vercel.app/auth/signin') + '&s=Ab12Cd34Ef56Gh', method: 'GET', request_id: 'B2', resource_type: 'Image' }, 30)];
  const mb = M.buildCaseModel({ manifest: { case_id: 'CASE-W' }, events: eb, artifacts: [] }); const fb = M.deriveDataFlows(mb, mb.events || eb).flows.map((r) => r.source.name + '->' + r.host);
  assert.deepEqual(fb, ['sid->metamask-web.vercel.app'], 'another vercel.app customer is another site; the URL-valued cookie is not an identifier: ' + JSON.stringify(fb)); }
// values scripts stored in the browser, matched at capture time: rows without the value, cited from the write to the request
{ let sc = 0; const evc = (type, extra, ms) => ({ event_id: `X${++sc}`, event_sequence: sc, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/', ...extra });
  const ec = [evc('session-start', {}, 0), evc('main-world-hook-event', { hook_event_name: 'storage-write', hook_data: { store: 'localStorage', action: 'set', key: 'uid', value_length: 12, value_hash: 'h1' } }, 100), evc('network-request', { url: 'https://sync.adnet.test/m?u=REDACTED', method: 'GET', request_id: 'C1', resource_type: 'Image' }, 300)];
  ec.push(evc('stored-value-sent', { value_kind: 'storage', store: 'localStorage', key: 'uid', value_length: 12, value_sha256: 'abcdef0123456789', set_event_id: 'X2', ref_event_id: 'X3', page_host: 'shop.example', host: 'sync.adnet.test', where: 'in the address', url: 'https://sync.adnet.test/m' }, 301));
  const mc = M.buildCaseModel({ manifest: { case_id: 'CASE-X' }, events: ec, artifacts: [] }); const e2c = mc.events || ec; const rc = M.deriveDataFlows(mc, e2c).flows.filter((r) => r.source.kind === 'storage');
  assert.equal(rc.length, 1, JSON.stringify(rc)); assert.equal(rc[0].source.value, '', 'the value is not in the case'); assert.deepEqual(rc[0].event_indexes.map((i) => e2c[i].type), ['main-world-hook-event', 'network-request', 'stored-value-sent']);
  const oc = M.deriveObservations(mc, e2c).filter((o) => o.id === 'stored-value-sent-elsewhere'); assert.equal(oc.length, 1); assert.equal(oc[0].title, 'A value a script wrote to localStorage (key “uid”) on shop.example was sent to sync.adnet.test'); assert.match(oc[0].detail, /did not keep the value from the store, only its length \(12 characters\)/); }
// review r6: four ordinary cookie values to one tracker fold into one summary without losing the other observations; words, dates and paths are not identifiers
{ let sd = 0; const evd = (type, extra, ms) => ({ event_id: `Y${++sd}`, event_sequence: sd, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/', ...extra });
  const vals = ['Ka1b2c3d4e', 'Kb2c3d4e5f', 'Kc3d4e5f6g', 'Kd4e5f6g7h']; const ed = [evd('session-start', {}, 0), evd('network-request', { url: 'https://shop.example/', method: 'GET', request_id: 'F1', resource_type: 'Document' }, 10), evd('network-response-cookies', { request_id: 'F1', set_cookie_lines: vals.map((v, k) => 'c' + k + '=' + v).concat(['consent=accepted', 'tz=Europe%2FBerlin', 'day=2026-11-26', 'author_id=Zz9Yy8Xx7W']) }, 20)];
  ed.push(evd('network-request', { url: 'https://t.tracker.test/p?' + vals.map((v, k) => 'v' + k + '=' + v).join('&') + '&c=accepted&z=Europe%2FBerlin&d=2026-11-26&a=Zz9Yy8Xx7W', method: 'GET', request_id: 'F2', resource_type: 'Image' }, 30));
  ed.push(evd('network-request', { url: 'https://evil.other.test/x', method: 'POST', has_post_data: true, post_data: '<!doctype html><html><body>' + 'x'.repeat(3000) + '</body></html>', request_id: 'F3', resource_type: 'Fetch' }, 40));
  const md = M.buildCaseModel({ manifest: { case_id: 'CASE-Y' }, events: ed, artifacts: [] }); const e2d = md.events || ed; const od = M.deriveObservations(md, e2d);
  const cookieObs = od.filter((o) => o.id === 'cookie-value-sent-elsewhere'); assert.equal(cookieObs.length, 1, JSON.stringify(cookieObs.map((o) => o.title))); assert.equal(cookieObs[0].title, '5 cookie values were sent to other sites (1 host)'); assert.equal(cookieObs[0].weight, 'info', 'author_id is not a sign-in name');
  assert.ok(od.some((o) => o.id === 'page-content-sent'), 'observations after the fold survive');
  const names = M.deriveDataFlows(md, e2d).flows.filter((r) => r.source.kind === 'cookie').map((r) => r.source.name).sort(); assert.deepEqual(names, ['author_id', 'c0', 'c1', 'c2', 'c3'], 'accepted, Europe/Berlin and a date are not identifiers'); }
// an empty frame document read as HTML (39 bytes) is not a page capture, whatever is sent after it
{ let se = 0; const eve = (type, extra, ms) => ({ event_id: `Z${++se}`, event_sequence: se, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://login.example/', ...extra });
  const ee = [eve('session-start', {}, 0), eve('main-world-hook-event', { hook_event_name: 'page-html-read', hook_data: { api: 'html.outerHTML', length: 39 } }, 100), eve('network-request', { url: 'https://www.analytics.test/g/collect', method: 'POST', has_post_data: true, post_data: 'x'.repeat(2000), request_id: 'Z1' }, 200)];
  const me = M.buildCaseModel({ manifest: { case_id: 'CASE-Z' }, events: ee, artifacts: [] }); assert.equal(M.deriveCaptureChannels(me, me.events || ee).page_captures.length, 0, 'a 39-byte read is not a capture'); assert.ok(!M.deriveObservations(me, me.events || ee).some((o) => o.id === 'page-html-read')); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels' }));
// a heartbeat (one request a second, already before the first key) is not following the keys: informational, with the reason
{ const t1 = Date.parse('2026-11-26T11:00:00Z'); let n = 0; const e2 = (type, extra, ms) => ({ event_id: 'H' + (++n), event_sequence: n, type, timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://vendor.example/demo', ...extra });
  const list = [e2('session-start', {}, 0)]; for (let s = 0; s < 30; s++) list.push(e2('network-request', { url: 'https://beat.adnet.test/b.gif?t=' + s + '&q=1', method: 'GET', resource_type: 'Image', request_id: 'B' + s }, 1000 + s * 1000));
  for (let k = 0; k < 10; k++) list.push(e2('keydown', { key: 'abcdefghij'[k], target: { tag: 'INPUT', attributes: { type: 'text', name: 'first' }, accessible_name: 'First name' } }, 15000 + k * 300 + 50));
  list.sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc));
  const m2 = M.buildCaseModel({ manifest: { case_id: 'H' }, events: list, artifacts: [] }); const c2 = M.deriveCaptureChannels(m2, list); const kr = c2.keystroke_requests.find((k) => k.host === 'beat.adnet.test');
  assert.ok(kr && kr.steady === true && kr.before_10s >= 9, JSON.stringify(c2.keystroke_requests));
  const o = M.deriveObservations(m2, list, M.extractIndicators(m2, list)).find((x) => x.id === 'keystroke-requests'); assert.equal(o.weight, 'info', 'a heartbeat stays informational'); assert.match(o.title, /at the rate they were already leaving/); assert.match(o.detail, /in the 10 s before the first key/); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels heartbeat' }));
// a heartbeat that starts just before typing: fewer requests than keys, so informational with the counts
{ const t1 = Date.parse('2026-11-26T12:00:00Z'); let n = 0; const e3 = (type, extra, ms) => ({ event_id: 'S' + (++n), event_sequence: n, type, timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://vendor.example/demo', ...extra });
  const list = [e3('session-start', {}, 0)]; for (let s = 0; s < 12; s++) list.push(e3('network-request', { url: 'https://beat.adnet.test/b.gif?t=' + s + '&q=1', method: 'GET', resource_type: 'Image', request_id: 'C' + s }, 8000 + s * 1000));
  for (let k = 0; k < 24; k++) list.push(e3('keydown', { key: 'abcdefghijklmnopqrstuvwx'[k], target: { tag: 'INPUT', attributes: { type: 'text', name: 'mail' }, accessible_name: 'Mail' } }, 9500 + k * 300));
  list.sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc));
  const m3 = M.buildCaseModel({ manifest: { case_id: 'S' }, events: list, artifacts: [] }); const o = M.deriveObservations(m3, list, M.extractIndicators(m3, list)).find((x) => x.id === 'keystroke-requests');
  assert.ok(o && o.weight === 'info' && /fewer requests than keys/.test(o.title) && /fewer than one per key/.test(o.detail), JSON.stringify(o)); }
// a key logger (one request per key) to a host that also pings every 2 s is not a heartbeat match: it speeds up with the typing
{ const t1 = Date.parse('2026-11-26T13:00:00Z'); let n = 0; const e4 = (type, extra, ms) => ({ event_id: 'K' + (++n), event_sequence: n, type, timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://vendor.example/demo', ...extra });
  const list = [e4('session-start', {}, 0)]; for (let s = 0; s < 20; s++) list.push(e4('network-request', { url: 'https://kl.bad.test/p?t=' + s, method: 'GET', resource_type: 'Fetch', request_id: 'P' + s }, s * 2000));
  for (let k = 0; k < 12; k++) { list.push(e4('keydown', { key: 'abcdefghijkl'[k], target: { tag: 'INPUT', attributes: { type: 'text', name: 'q' }, accessible_name: 'Query' } }, 21000 + k * 300)); list.push(e4('network-request', { url: 'https://kl.bad.test/k?c=' + k, method: 'GET', resource_type: 'Fetch', request_id: 'KK' + k }, 21000 + k * 300 + 40)); }
  list.sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc));
  const m4 = M.buildCaseModel({ manifest: { case_id: 'K' }, events: list, artifacts: [] }); const o = M.deriveObservations(m4, list, M.extractIndicators(m4, list)).find((x) => x.id === 'keystroke-requests'); assert.ok(o && o.weight === 'notable', JSON.stringify(o)); }
// Keys that reach the page in a burst (a busy page delivered 11 keys within 12 ms: nytimes.com Wordle) are not counted one by one: one batch of requests in the next second is not a request after each key
{ const t1 = Date.parse('2026-12-07T10:00:00Z'); let n = 0; const e5 = (type, extra, ms) => ({ event_id: 'B' + (++n), event_sequence: n, type, timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://games.example/play', ...extra });
  const body = { tag: 'BODY', selector: 'body' }; const mk = (gap, burstAt) => { const list = [e5('session-start', {}, 0)]; for (let k = 0; k < 11; k++) list.push(e5('keydown', { key: 'craneslatex'[k], is_trusted: true, modifiers: {}, target: body }, 20000 + k * gap)); if (burstAt) for (let b = 0; b < 3; b++) list.push(e5('keydown', { key: 'xyz'[b], is_trusted: true, modifiers: {}, target: body }, burstAt + b * 4)); for (let r = 0; r < 14; r++) list.push(e5('network-request', { url: 'https://tags.other.test/a?n=' + r, method: 'GET', resource_type: 'Fetch', request_id: 'BR' + r }, gap < 50 ? 20400 + r * 30 : 20000 + r * gap + 60)); list.sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc)); const m5 = M.buildCaseModel({ manifest: { case_id: 'B' }, events: list, artifacts: [] }); return { c: M.deriveCaptureChannels(m5, list), o: M.deriveObservations(m5, list, M.extractIndicators(m5, list)).filter((x) => x.id === 'keystroke-requests') }; };
  const burst = mk(1); assert.equal(burst.c.keystroke_requests.length, 0, 'eleven keys within 11 ms are one moment: ' + JSON.stringify(burst.c.keystroke_requests)); assert.equal(burst.o.length, 0);
  const spaced = mk(300); assert.equal(spaced.c.keystroke_requests.length, 1); assert.equal(spaced.c.keystroke_requests[0].keystrokes, 11); assert.equal(spaced.c.keystroke_requests[0].keys_in_bursts, undefined); assert.ok(!/reached the page less than 50 ms/.test(spaced.o[0].detail));
  const mixed = mk(300, 20000 + 10 * 300 + 5); assert.equal(mixed.c.keystroke_requests[0].keystrokes, 11); assert.equal(mixed.c.keystroke_requests[0].keys_in_bursts, 3); assert.match(mixed.o[0].detail, /3 more keys reached the page less than 50 ms after another key and are not counted/); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels sparse' }));
// scripts that listen to typing and read password fields: attributed per script, third-party weighted, events cited, no value
{ const t1 = Date.parse('2026-11-26T14:00:00Z'); let n = 0; const e5 = (type, extra, ms) => ({ event_id: 'L' + (++n), event_sequence: n, type, timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/checkout', ...extra });
  const hook = (name, data, url, ms) => e5('main-world-hook-event', { hook_event_name: name, hook_data: data, caller: [{ fn: 'x', url, line: 1, col: 1 }], source: 'main-world-hook' }, ms);
  const list = [e5('session-start', {}, 0),
    hook('key-listener-added', { event_type: 'keydown', target_kind: 'document', capture: true }, 'https://cdn.skim.test/s.js?v=2', 100),
    hook('key-listener-added', { event_type: 'input', target_kind: 'password field', capture: false }, 'https://cdn.skim.test/s.js?v=2', 110),
    hook('key-listener-added', { event_type: 'keydown', target_kind: 'field', capture: false }, 'https://shop.example/app.js', 120),
    hook('secret-field-read', { field_kind: 'password field', field_name: 'pass', reads: 1, value_length: 9 }, 'https://cdn.skim.test/s.js?v=2', 2000),
    hook('secret-field-read', { field_kind: 'password field', field_name: 'pass', reads: 10, value_length: 10 }, 'https://cdn.skim.test/s.js?v=2', 3000),
    hook('secret-field-read', { field_kind: 'card field', field_name: 'cc', reads: 1, value_length: 16 }, 'https://shop.example/app.js', 3100)];
  const m5 = M.buildCaseModel({ manifest: { case_id: 'L' }, events: list, artifacts: [] }); const c5 = M.deriveCaptureChannels(m5, list);
  const third = c5.typing_listeners.find((g) => g.host === 'cdn.skim.test'); assert.ok(third && third.same_site === false && third.script === 'https://cdn.skim.test/s.js' && third.types.join() === 'keydown,input' && third.targets.join() === 'document,password field', JSON.stringify(c5.typing_listeners));
  const read = c5.secret_reads.find((r) => r.host === 'cdn.skim.test'); assert.ok(read && read.reads === 10 && read.value_length === 10 && read.field_names.join() === 'pass' && read.event_indexes.length === 2, JSON.stringify(c5.secret_reads));
  const obs = M.deriveObservations(m5, list, M.extractIndicators(m5, list)); const ids = obs.map((o) => o.id + ':' + o.weight);
  assert.ok(ids.includes('script-read-secret-field:notable') && ids.includes('script-read-secret-field:info'), ids.join());
  const lt = obs.filter((o) => o.id === 'script-listens-to-typing'); assert.equal(lt.length, 1, 'only the other-site script is listed'); assert.equal(lt[0].weight, 'notable'); assert.match(lt[0].title, /asked to hear typing in a password field/); assert.match(lt[0].detail, /not what it did with them/);
  const so = obs.find((o) => o.id === 'script-read-secret-field' && o.weight === 'notable'); assert.match(so.detail, /read it 10 or more times through the field\u2019s value property \(field \u201cpass\u201d\)/);
  const sc = M.deriveScripts ? M.deriveScripts(m5, list) : null; if (sc) { const row = (sc.scripts || sc).find((x) => /cdn\.skim\.test/.test(x.url)); assert.ok(row && row.counts.key_listeners === 2 && row.counts.secret_reads === 10, JSON.stringify(row && row.counts)); } }
console.log(JSON.stringify({ ok: true, test: 'capture-channels listeners' }));
// a form read whole through new FormData(form), a field classed by its name, and a listener on a page element
{ const t1 = Date.parse('2026-11-26T14:30:00Z'); let n = 0; const e6 = (type, extra, ms) => ({ event_id: 'F' + (++n), event_sequence: n, type, timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/pay', ...extra });
  const hook = (name, data, url, ms) => e6('main-world-hook-event', { hook_event_name: name, hook_data: data, caller: [{ fn: 'x', url, line: 1, col: 1 }], source: 'main-world-hook' }, ms);
  const list = [e6('session-start', {}, 0),
    hook('key-listener-added', { event_type: 'keydown', target_kind: 'page element' }, 'https://cdn.skim.test/f.js', 50),
    hook('secret-field-read', { field_kind: 'field named like a card number', field_name: 'ccnum', reads: 1, value_length: 16, via: 'FormData' }, 'https://cdn.skim.test/f.js', 900),
    hook('secret-field-read', { field_kind: 'one-time code field', field_name: 'otp', reads: 1, value_length: 6, via: 'value' }, 'https://cdn.skim.test/f.js', 950)];
  const m6 = M.buildCaseModel({ manifest: { case_id: 'F' }, events: list, artifacts: [] }); const c6 = M.deriveCaptureChannels(m6, list);
  const card = c6.secret_reads.find((r) => r.field_kind === 'field named like a card number'); assert.ok(card && card.vias.join() === 'FormData' && card.same_site === false, JSON.stringify(c6.secret_reads));
  const obs = M.deriveObservations(m6, list, M.extractIndicators(m6, list));
  const co = obs.find((o) => o.id === 'script-read-secret-field' && /card number/.test(o.title)); assert.ok(co && co.weight === 'notable', JSON.stringify(obs.map((o) => o.id + ':' + o.title)));
  assert.match(co.detail, /through new FormData\(form\), which collects every field of the form at once/); assert.match(co.detail, /classed the field by its name or id, not by its type or autocomplete/); assert.ok(!/16 digits|\d{12}/.test(co.detail), 'no value in the detail');
  const oo = obs.find((o) => o.id === 'script-read-secret-field' && /one-time code field/.test(o.title)); assert.ok(oo && !/classed the field by its name/.test(oo.detail));
  const lo = obs.find((o) => o.id === 'script-listens-to-typing'); assert.ok(lo && lo.weight === 'info' && /page element/.test(lo.title), JSON.stringify(lo)); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels form data and named fields' }));
// a script on the same brand's known domains (paypalobjects.com on paypal.com) stays informational and says so
{ const t1 = Date.parse('2026-11-26T15:00:00Z'); const list = [{ event_id: 'P1', event_sequence: 1, type: 'session-start', timestamp_utc: new Date(t1).toISOString() }, { event_id: 'P2', event_sequence: 2, type: 'main-world-hook-event', timestamp_utc: new Date(t1 + 10).toISOString(), tab_id: 'TAB-1', page_url: 'https://www.paypal.com/signin', hook_event_name: 'key-listener-added', hook_data: { event_type: 'input', target_kind: 'password field', capture: false }, caller: [{ url: 'https://www.paypalobjects.com/web/res/x.js', line: 1, col: 1 }] }];
  const m6 = M.buildCaseModel({ manifest: { case_id: 'P' }, events: list, artifacts: [] }); const o = M.deriveObservations(m6, list, M.extractIndicators(m6, list)).find((x) => x.id === 'script-listens-to-typing');
  assert.ok(o && o.weight === 'info' && /both on the PayPal domains this recorder knows/.test(o.detail), JSON.stringify(o)); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels same brand' }));
// a read through a framework's own getter: the framework is first in the stack, another site deeper in it is the one counted
{ const t1 = Date.parse('2026-11-26T16:00:00Z'); const list = [{ event_id: 'R1', event_sequence: 1, type: 'session-start', timestamp_utc: new Date(t1).toISOString() }, { event_id: 'R2', event_sequence: 2, type: 'main-world-hook-event', timestamp_utc: new Date(t1 + 10).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/pay', hook_event_name: 'secret-field-read', hook_data: { field_kind: 'card field', field_name: 'cc', reads: 1, value_length: 16 }, caller: [{ url: 'https://shop.example/static/react-dom.js', line: 1, col: 1 }, { url: 'https://cdn.grab.test/g.js?x=1', line: 2, col: 2 }] }];
  const m7 = M.buildCaseModel({ manifest: { case_id: 'R' }, events: list, artifacts: [] }); const r = M.deriveCaptureChannels(m7, list).secret_reads[0]; assert.ok(r.host === 'cdn.grab.test' && r.same_site === false && r.stack.length === 2, JSON.stringify(r));
  const o = M.deriveObservations(m7, list, M.extractIndicators(m7, list)).find((x) => x.id === 'script-read-secret-field'); assert.ok(o.weight === 'notable' && /was read by a call that went through scripts from cdn\.grab\.test/.test(o.title) && /innermost first: \(unnamed\) \(shop\.example\), \(unnamed\) \(cdn\.grab\.test\)/.test(o.detail) && /does not show which script made the read/.test(o.detail), 'a mixed stack names the other site without saying it made the read: ' + JSON.stringify(o));
  const pureList = [list[0], Object.assign({}, list[1], { caller: [list[1].caller[1]] })]; const pure = M.deriveObservations(M.buildCaseModel({ manifest: { case_id: 'R2' }, events: pureList, artifacts: [] }), pureList).find((x) => x.id === 'script-read-secret-field'); assert.ok(/^A script from cdn\.grab\.test read the value of a card field/.test(pure.title), 'a stack of the other site alone still says that script read it: ' + pure.title); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels stack attribution' }));
// page images without the data: prefix or URL-encoded, and a replay stream of incremental events only
{ const t1 = Date.parse('2026-11-26T17:00:00Z'); let n = 0; const req = (body, ms) => ({ event_id: 'S' + (++n), event_sequence: n, type: 'network-request', timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/', url: 'https://collect.example/up', method: 'POST', post_data: body, request_id: 'R' + n });
  const b64 = (head) => head + 'A'.repeat(9000);
  const inc = JSON.stringify(Array.from({ length: 40 }, (_, i) => ({ type: 3, data: { source: i % 3 === 0 ? 1 : 2, positions: [{ x: i, y: i, id: 4, timeOffset: 0 }] }, timestamp: 1700000000000 + i })));
  const list = [{ event_id: 'S0', event_sequence: 0, type: 'session-start', timestamp_utc: new Date(t1).toISOString() },
    req(JSON.stringify({ shot: b64('iVBORw0KGgo') }), 100), req(JSON.stringify({ shot: b64('/9j/') }), 200), req('img=' + encodeURIComponent('data:image/png;base64,') + ('iVBORw0KGgo' + 'A'.repeat(12000)).replace(/A{3}/g, 'A%2B'), 300), req(inc, 400),
    req(JSON.stringify({ blob: 'Q' + b64('xyz') }), 500), req(JSON.stringify({ id: 'iVBORw0KGgoAAAA' }) + ' '.repeat(3000), 600)];
  const m7 = M.buildCaseModel({ manifest: { case_id: 'S' }, events: list, artifacts: [] }); const c7 = M.deriveCaptureChannels(m7, list);
  const got = c7.page_content_sent.map((p) => p.kind + ':' + (p.format || '') + ':' + (p.encoding || '')).sort();
  assert.deepEqual(got, ['image:JPEG:base64 without a data: prefix', 'image:PNG:URL-encoded', 'image:PNG:base64 without a data: prefix', 'replay-events::'], JSON.stringify(got));
  const o = M.deriveObservations(m7, list, M.extractIndicators(m7, list)).filter((x) => x.id === 'page-content-sent'); assert.ok(o.some((x) => /session-replay event stream/.test(x.title)), JSON.stringify(o.map((x) => x.title))); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels bare images and replay events' }));
// session-replay shapes seen on real sites in Rrweb events written type, timestamp, data (not type, data, timestamp), and
// rrweb events each written as a JSON string inside the body (Amplitude Session Replay); Microsoft Clarity's layout (its envelope
// with a "p" list of Discover or Mutation events, which carry the page's elements and text). Plus shapes that are not page content.
{ const t1 = Date.parse('2026-12-03T08:00:00Z'); let n = 0; const req = (body, ms, host) => ({ event_id: 'Q' + (++n), event_sequence: n, type: 'network-request', timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/', url: 'https://' + (host || 'collect' + n + '.example') + '/up', method: 'POST', post_data: body, request_id: 'Q' + n });
  const tree = { node: { type: 0, id: 1, childNodes: [{ type: 2, id: 2, tagName: 'html', attributes: {}, childNodes: [{ type: 3, id: 3, textContent: 'Welcome to the shop. '.repeat(120) }] }] } };
  const full = { type: 2, timestamp: 1795834807094, data: tree };
  const inc = Array.from({ length: 40 }, (_, i) => ({ type: 3, timestamp: 1795834807100 + i, data: { source: i % 3 === 0 ? 1 : 2, positions: [{ x: i, y: i, id: 4, timeOffset: 0 }] } }));
  const clarityP = [[1631, 5, 1, null, '*D', 'html', 2, 1, 'html', 'lang=en', 3, 2, 'body', 4, 3, '*T', 'Welcome to the shop and see the offers of the week. '.repeat(60)], [1700, 6, 5, 4, 'div', 'class=promo']];
  const list = [{ event_id: 'Q0', event_sequence: 0, type: 'session-start', timestamp_utc: new Date(t1).toISOString() },
    req(JSON.stringify(full), 100, 'a.replay.test'),                                                         // dom-tree, key order type, timestamp, data
    req(JSON.stringify(inc), 200, 'b.replay.test'),                                                          // replay-events, key order type, timestamp, data
    req(JSON.stringify({ version: 1, events: [JSON.stringify(full)] }), 300, 'c.replay.test'),               // dom-tree written as a JSON string
    req(JSON.stringify({ version: 1, events: inc.map((x) => JSON.stringify(x)) }), 400, 'd.replay.test'),   // replay-events written as JSON strings
    req(JSON.stringify({ e: ['0.8.40', 2, 307, 1324, 'abc123', 'u1', 's1', 1, 0, 0, 0, 'https://shop.example/'], a: [[305, 4, 1, 1149, 9071]], p: clarityP }), 500, 'e.replay.test'), // Clarity layout
    req(JSON.stringify({ e: ['0.8.40', 3, 1631, 2485, 'abc123', 'u1', 's1', 1, 0, 0, 0, 'https://shop.example/'], a: Array.from({ length: 200 }, (_, i) => [2611 + i, 29, 3, 143, 247]) }), 600, 'f.replay.test'), // Clarity without a layout: not page content
    req(JSON.stringify({ version: 1, events: Array.from({ length: 60 }, (_, i) => JSON.stringify({ name: 'click', type: 3, value: i })) }), 700, 'g.replay.test'), // strings that are not replay events
    req(JSON.stringify({ items: Array.from({ length: 80 }, (_, i) => ({ type: 3, timestamp: i, data: { label: 'x' + i } })) }), 800, 'h.replay.test')]; // "type":3 without a source: not replay events
  const m8 = M.buildCaseModel({ manifest: { case_id: 'Q' }, events: list, artifacts: [] }); const c8 = M.deriveCaptureChannels(m8, list);
  const got = c8.page_content_sent.map((p) => p.host + ':' + p.kind + ':' + (p.encoding || '')).sort();
  assert.deepEqual(got, ['a.replay.test:dom-tree:', 'b.replay.test:replay-events:', 'c.replay.test:dom-tree:events written as JSON strings', 'd.replay.test:replay-events:events written as JSON strings', 'e.replay.test:clarity-layout:'], JSON.stringify(got));
  const o = M.deriveObservations(m8, list, M.extractIndicators(m8, list)).filter((x) => x.id === 'page-content-sent');
  const cl = o.find((x) => /e\.replay\.test/.test(x.title)); assert.ok(cl && /Microsoft Clarity/.test(cl.title) && /elements, attributes and text/.test(cl.detail), JSON.stringify(o.map((x) => [x.title, x.detail])));
  assert.equal(M.deriveCaptureChannels(M.buildCaseModel({ manifest: { case_id: 'Q' }, events: [list[0], req('', 900, 'api-sr.amplitude.com')], artifacts: [] }), [list[0], req('', 900, 'api-sr.amplitude.com')]).replay_services.map((s) => s.service).join(), 'Amplitude Session Replay'); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels replay shapes: key order, events as JSON strings, Clarity layout' }));
// Session-recording formats seen on real sites, recognised by their content so that a copy sent to any address (the
// site's own domain, a proxy, a self-hosted copy) is still named: FullStory's event bundle ({"Seq","When","Evts":[{"Kind","Args"}]},
// gzip-compressed on fullstory.com) and LogRocket's protobuf stream (binary, message names such as lr.browser.NodeInitEvent and
// lr.browser.NodeChangeEvent, on logrocket.com). Bodies here are made up in those shapes; two look-alikes are not page content.
{ const t1 = Date.parse('2026-12-05T08:00:00Z'); let n = 0; const req = (body, ms, host) => ({ event_id: 'F' + (++n), event_sequence: n, type: 'network-request', timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/', url: 'https://' + host + '/rec', method: 'POST', post_data: body, request_id: 'F' + n });
  const evts = (k0) => Array.from({ length: 60 }, (_, i) => ({ Kind: k0 + (i % 4), Args: [[1, i], 'made up text ' + i], When: 12000 + i }));
  const fsFirst = JSON.stringify({ Seq: 1, When: 7, Evts: [{ Kind: 25, Args: ['https://shop.example/', '<!DOCTYPE html>', 'https://shop.example/', ''], When: 7 }].concat(evts(60)) });
  const fsLater = JSON.stringify({ Seq: 4, When: 40211, Evts: evts(2) });
  const C = String.fromCharCode; const pb = (name, payload) => C(10) + C(payload.length & 127) + C(18) + C(name.length) + name + C(26) + payload;
  const lr = [pb('lr.Metadata', 'https://shop.example/ en-US Win32')].concat(Array.from({ length: 30 }, (_, i) => pb(i % 3 === 0 ? 'lr.browser.NodeChangeEvent' : i % 3 === 1 ? 'lr.network.RequestEvent' : 'lr.browser.ScrollEvent', 'DIV class=promo made up ' + i + ' '.repeat(40)))).join('') + pb('lr.browser.NodeInitEvent', 'HTML BODY made up page '.repeat(30));
  const list = [{ event_id: 'F0', event_sequence: 0, type: 'session-start', timestamp_utc: new Date(t1).toISOString() },
    req(fsFirst, 100, 'rec.shop.example'),            // FullStory, first bundle (holds the page's DOCTYPE): the format, not "page HTML"
    req(fsLater, 200, 'cdn-relay.example'),           // FullStory, a later bundle with no HTML, at an address that is not FullStory's
    req(lr, 300, 'telemetry.example'),                // LogRocket's protobuf stream at another address
    req(JSON.stringify({ Evts: Array.from({ length: 300 }, (_, i) => i), note: 'x'.repeat(2000) }), 400, 'n1.example'), // "Evts" alone: not a bundle
    req('error report: failed in lr.browser.NodeInitEvent handler. ' + 'stack line\n'.repeat(300), 500, 'n2.example')]; // one name in text: not a stream
  const m9 = M.buildCaseModel({ manifest: { case_id: 'F' }, events: list, artifacts: [] }); const c9 = M.deriveCaptureChannels(m9, list);
  const got = c9.page_content_sent.map((p) => p.host + ':' + p.kind + (p.holds_html ? ':holds html' : '')).sort();
  assert.deepEqual(got, ['cdn-relay.example:fullstory-events', 'rec.shop.example:fullstory-events:holds html', 'telemetry.example:logrocket-events'], JSON.stringify(got));
  const lrp = c9.page_content_sent.find((p) => p.kind === 'logrocket-events'); assert.ok(lrp.messages.includes('lr.browser.NodeInitEvent') && lrp.messages.includes('lr.network.RequestEvent'), JSON.stringify(lrp));
  const o = M.deriveObservations(m9, list, M.extractIndicators(m9, list)).filter((x) => x.id === 'page-content-sent');
  const fsO = o.find((x) => /cdn-relay\.example/.test(x.title)); assert.ok(fsO && /FullStory/.test(fsO.title) && /the format, not the address/.test(fsO.detail), JSON.stringify(o.map((x) => [x.title, x.detail])));
  const lrO = o.find((x) => /telemetry\.example/.test(x.title)); assert.ok(lrO && /LogRocket/.test(lrO.title) && /lr\.browser\.NodeInitEvent/.test(lrO.detail), JSON.stringify(o.map((x) => [x.title, x.detail]))); }
// LogRocket's intake host seen with LogRocket-format uploads on a real retail site (r.intake-lr.com): named by its host as well
{ const t1 = Date.parse('2026-12-05T09:00:00Z'); const ev = [{ event_id: 'G0', event_sequence: 0, type: 'session-start', timestamp_utc: new Date(t1).toISOString() }, { event_id: 'G1', event_sequence: 1, type: 'network-request', timestamp_utc: new Date(t1 + 50).toISOString(), tab_id: 'TAB-1', url: 'https://r.intake-lr.com/i?a=abc', method: 'POST', post_data: '', request_id: 'G1' }];
  assert.equal(M.deriveCaptureChannels(M.buildCaseModel({ manifest: { case_id: 'G' }, events: ev, artifacts: [] }), ev).replay_services.map((s) => s.service).join(), 'LogRocket'); }
// LogRocket's logger loaded from cdn.lr-hv-in.com and its LogRocket-format uploads sent to r.lr-hv-in.com (ally.com, 2026-12-06)
{ const t1 = Date.parse('2026-12-06T09:00:00Z'); const ev = [{ event_id: 'H0', event_sequence: 0, type: 'session-start', timestamp_utc: new Date(t1).toISOString() }, { event_id: 'H1', event_sequence: 1, type: 'network-request', timestamp_utc: new Date(t1 + 50).toISOString(), tab_id: 'TAB-1', url: 'https://r.lr-hv-in.com/i?a=abc', method: 'POST', post_data: '', request_id: 'H1' }];
  assert.equal(M.deriveCaptureChannels(M.buildCaseModel({ manifest: { case_id: 'H' }, events: ev, artifacts: [] }), ev).replay_services.map((s) => s.service).join(), 'LogRocket'); }
// Raw image signatures in multipart bodies count only at the start of a part typed octet-stream or not typed;
// a PDF that carries a JPEG (DCTDecode, FF D8 FF E0 .. JFIF) and a DOCX/ZIP that carries a PNG are not images
{ const t1 = Date.parse('2026-12-06T10:00:00Z'); const B = (s) => Buffer.from(s, 'latin1'); const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'); const jfif = Buffer.from('ffd8ffe000104a46494600', 'hex');
  const body = (type, data) => Buffer.concat([B('------bnd' + String.fromCharCode(13, 10) + 'Content-Disposition: form-data; name="f"; filename="x"' + String.fromCharCode(13, 10) + 'Content-Type: ' + type + String.fromCharCode(13, 10, 13, 10)), data, B(String.fromCharCode(13, 10) + '------bnd--')]);
  const ev = (id, buf) => ({ event_id: id, event_sequence: 1, type: 'network-request', timestamp_utc: new Date(t1 + 50).toISOString(), tab_id: 'TAB-1', url: 'https://up.example/' + id, method: 'POST', has_post_data: true, request_headers: { 'Content-Type': 'multipart/form-data; boundary=----bnd' }, post_data_base64: buf.toString('base64'), request_id: id });
  const evs = [{ event_id: 'R0', event_sequence: 0, type: 'session-start', timestamp_utc: new Date(t1).toISOString() }, ev('pdf', body('application/pdf', Buffer.concat([B('%PDF-1.7 1 0 obj << /Filter /DCTDecode >> stream' + String.fromCharCode(10)), jfif]))), ev('docx', body('application/vnd.openxmlformats-officedocument.wordprocessingml.document', Buffer.concat([B('PK' + String.fromCharCode(3, 4) + 'word/media/image1.png'), png]))), ev('octet', body('application/octet-stream', png)), ev('untyped-later', body('application/octet-stream', Buffer.concat([B('xx'), png])))];
  const got = M.deriveCaptureChannels(M.buildCaseModel({ manifest: { case_id: 'R' }, events: evs, artifacts: [] }), evs).page_content_sent.filter((p) => p.kind === 'image').map((p) => String(p.url).split('/').pop());
  assert.deepEqual(got, ['octet'], 'only the PNG at the start of an octet-stream part is an image: ' + JSON.stringify(got)); }
// A page tree in a recorder's own JSON format, element names as whole string values (Lucky Orange's recording data, decoded from LZ-UTF8): listed as page content; the same names in lower case, or a few of them, are not
{ const t1 = Date.parse('2026-12-07T13:30:00Z'); const nodes = []; for (let k = 0; k < 60; k++) nodes.push({ i: k, n: 1, g: ['DIV', 'SPAN', 'SECTION', 'BUTTON', 'LABEL', 'INPUT'][k % 6], a: { class: 'row-' + k }, c: [{ i: 1000 + k, n: 3, t: 'text ' + k }] });
  const tree = (names) => JSON.stringify([{ ts: 1, t: 'd', a: { c: [{ t: 'a', m: 'mount', n: [{ i: 1, n: 1, g: names('HTML'), c: [{ i: 2, n: 1, g: names('BODY'), c: nodes.map((x) => Object.assign({}, x, { g: names(x.g) })) }] }] }] } }]);
  const run = (text, extra) => { const evs = [{ event_id: 'S', event_sequence: 0, type: 'session-start', timestamp_utc: new Date(t1).toISOString() }, Object.assign({ event_id: 'D1', event_sequence: 1, type: 'websocket-frame-decoded', timestamp_utc: new Date(t1 + 500).toISOString(), tab_id: 'TAB-1', url: 'wss://in.recorder.test/socket', transport: 'websocket', format: 'lz-utf8', decoded: true, decoded_bytes: text.length, decoded_text: text, found_at: 'base64 text' }, extra || {})]; evs.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mm = M.buildCaseModel({ manifest: { case_id: 'LO' }, events: evs, artifacts: [] }); const es = mm.events || evs; return { p: M.deriveCaptureChannels(mm, es).page_content_sent, o: M.deriveObservations(mm, es, M.extractIndicators(mm, es)).filter((x) => x.id === 'page-content-sent') }; };
  const a = run(tree((n) => n)); assert.equal(a.p.length, 1); assert.equal(a.p[0].kind, 'element-names'); assert.equal(a.p[0].as_values, true); assert.equal(a.p[0].encoding, 'lz-utf8-compressed'); assert.equal(a.p[0].where, 'socket frame'); assert.ok(a.p[0].names.some((x) => x[0] === 'DIV' && x[1] === 10));
  assert.ok(a.o.length === 1 && /^Data whose values are page element names/.test(a.o[0].title) && /in\.recorder\.test/.test(a.o[0].title) && /The text is JSON; among its string values/.test(a.o[0].detail), JSON.stringify(a.o));
  assert.equal(run(tree((n) => n.toLowerCase())).p.length, 0, 'lower-case names (as ordinary data uses them) are not counted'); assert.equal(run(JSON.stringify({ clicks: Array.from({ length: 40 }, (_, k) => ({ id: k, tag: k % 2 ? 'BUTTON' : 'DIV', label: 'a click on the page number ' + k, x: k * 7, y: k * 3 })) })).p.length, 0, 'two element names many times are not a page tree'); }
// A Clarity upload whose playback list begins with other events (animations, type 44) before the layout event is still a page layout; a list with no layout event is not
{ const t1 = Date.parse('2026-12-07T14:00:00Z'); const layout = [4, 5, 2, '*D', 'name=html', 3, 1, 2, 'HTML', 'lang=en', 4, 3, 'HEAD', 5, 3, 4, 'BODY', [12]]; for (let k = 0; k < 150; k++) layout.push(6 + k, 5, 'DIV', 'class=row-' + k, 'A line of the page, number ' + k);
  const anim = [[29, 44, '1fm6n4z', 0, '[{"offset":0}]', '{"delay":0}', null, 153], [29, 44, '1fm6n4z', 1, null, null, null, null]];
  const up = (p) => JSON.stringify({ e: ['0.8.78', 1, 0, 106, 'abc', 'def', 'ghi', 1, 0, 0, 0, 'https://shop.example/'], a: [[3, 8, 1154, 8795], [30, 11, 1154, 631]], p });
  const run = (text) => { const evs = [{ event_id: 'S', event_sequence: 0, type: 'session-start', timestamp_utc: new Date(t1).toISOString() }, { event_id: 'D1', event_sequence: 1, type: 'network-body-decoded', timestamp_utc: new Date(t1 + 500).toISOString(), tab_id: 'TAB-1', url: 'https://g.clarity.ms/collect', format: 'gzip', decoded: true, decoded_bytes: text.length, decoded_text: text, found_at: 'whole body' }]; evs.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mm = M.buildCaseModel({ manifest: { case_id: 'CL' }, events: evs, artifacts: [] }); return M.deriveCaptureChannels(mm, mm.events || evs).page_content_sent; };
  const a = run(up(anim.concat([layout]))); assert.equal(a.length, 1, 'animation events before the layout'); assert.equal(a[0].kind, 'clarity-layout'); assert.equal(run(up([layout]))[0].kind, 'clarity-layout', 'the layout first, as before'); assert.equal(run(up(anim.concat([layout])).replace('"0.8.78"', '"0.8.83-beta"'))[0].kind, 'clarity-layout', 'a version with a suffix');
  const filler = []; for (let k = 0; k < 120; k++) filler.push([29 + k, 44, 'id' + k, 0, '[{"offset":0}]', '{"delay":0}', null, 5, 6, 7]); assert.equal(run(up(filler)).length, 0, 'a playback list with no layout event is not a page layout'); }
// A page tree as a map of nodes, each naming its element under a tag-name key in lower case (Contentsquare's recording, seen on contentsquare.com), and session-replay events URL-encoded in a form field (Plerdy's, seen on plerdy.com): both are page content sent; a handful of click paths with tag names are not
{ const t1 = Date.parse('2026-12-08T11:00:00Z'); const mkEv = (body, url) => { const evs = [{ event_id: 'S', event_sequence: 0, type: 'session-start', timestamp_utc: new Date(t1).toISOString() }, { event_id: 'R1', event_sequence: 1, type: 'network-request', timestamp_utc: new Date(t1 + 500).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/', request_id: 'r1', method: 'POST', url: url, has_post_data: true, post_data: body }]; evs.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const mm = M.buildCaseModel({ manifest: { case_id: 'CS' }, events: evs, artifacts: [] }); const es = mm.events || evs; return { p: M.deriveCaptureChannels(mm, es).page_content_sent, o: M.deriveObservations(mm, es, M.extractIndicators(mm, es)).filter((x) => x.id === 'page-content-sent') }; };
  const nodes = { 1: { type: 9, baseURI: 'https://shop.example/', firstChild: 3 }, 3: { type: 10, name: 'html', nextSibling: 4 }, 4: { type: 1, localName: 'html', attributes: { lang: 'en' }, firstChild: 5 }, 5: { type: 1, localName: 'head', nextSibling: 6 }, 6: { type: 1, localName: 'body', firstChild: 7 } }; const names = ['div', 'span', 'li', 'img', 'button', 'ul', 'section', 'a', 'p', 'input', 'label', 'form']; for (let k = 7; k < 407; k++) nodes[k] = { type: 1, localName: names[k % names.length], attributes: { class: 'c-' + k }, nextSibling: k + 1 };
  const cs = mkEv(JSON.stringify([{ date: 1796674381992, type: 72, args: ['tag-version', '15.288.1'] }, { type: 102, date: 1796674381994, args: [nodes] }]), 'https://k.recorder.test/v2/recording'); assert.equal(cs.p.length, 1, 'a node map with tag names under localName is a page tree'); assert.equal(cs.p[0].kind, 'contentsquare-events', 'named by its format'); assert.equal(cs.p[0].tag_key, 'localName'); assert.ok(cs.p[0].names.some((x) => x[0] === 'div' && x[1] >= 30));
  assert.ok(cs.o.length === 1 && /^A session-recording upload in Contentsquare\u2019s format/.test(cs.o[0].title) && /under the name “localName”/.test(cs.o[0].detail), JSON.stringify(cs.o));
  const clicks = []; for (let k = 0; k < 12; k++) clicks.push({ event: '$autocapture', elements: ['button', 'div', 'div', 'section', 'main', 'body', 'html'].map((t) => ({ tag_name: t, nth_child: k })) }); assert.equal(mkEv(JSON.stringify({ batch: clicks, pad: 'x'.repeat(2100) }), 'https://a.analytics.test/batch').p.length, 0, 'twelve click paths (84 tag names) are not a page tree');
  const inc = []; for (let i = 0; i < 60; i++) inc.push({ type: 3, data: { source: 1, positions: [{ x: i * 3, y: i * 2, id: 40 + i, timeOffset: -i }] }, timestamp: 1796674900000 + i * 50 });
  const pl = mkEv('params=' + encodeURIComponent(JSON.stringify({ id_page: 27, url: 'https://shop.example/' })) + '&video=' + encodeURIComponent(JSON.stringify({ p_events_vid: inc })) + '&id_page=27', 'https://a.recorder.test/click/vs'); assert.equal(pl.p.length, 1, 'replay events URL-encoded in a form field'); assert.equal(pl.p[0].kind, 'replay-events'); assert.match(pl.p[0].encoding, /URL-encoded/);
  const full = { type: 2, data: { node: { type: 0, childNodes: [{ type: 2, tagName: 'html', attributes: {}, childNodes: [{ type: 2, tagName: 'body', attributes: {}, childNodes: [] }] }] } }, timestamp: 1 }; const pf = mkEv('video=' + encodeURIComponent(JSON.stringify({ p_events_vid: [full], pad: 'y'.repeat(2100) })), 'https://a.recorder.test/click/vs'); assert.equal(pf.p.length, 1); assert.equal(pf.p[0].kind, 'dom-tree'); assert.match(pf.p[0].encoding, /URL-encoded/);
  assert.equal(mkEv('q=' + encodeURIComponent('a search for something that is long enough to pass the size check ' + 'z'.repeat(2100)) + '&page=2', 'https://shop.example/search').p.length, 0, 'an ordinary form body is nothing'); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels FullStory and LogRocket formats by content' }));
// Requests that only happen to follow the keys. On a real site (quantummetric.com) the page was fetching its own route data
// (GET /platform/...?_rsc=..., a different address each time, no body) while 24 keys were pressed, and the case said "Requests to
// www.quantummetric.com followed 16 of 24 keystrokes". A sender that follows keys asks one address again and again or carries a body.
{ const t1 = Date.parse('2026-12-09T08:20:00Z'); let n = 0; const e3 = (type, extra, ms, page) => ({ event_id: 'L' + (++n), event_sequence: n, type, timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: page || 'https://www.shop.example/', ...extra });
  const fld = { tag: 'INPUT', attributes: { type: 'text', name: 'q' }, accessible_name: 'Search' };
  const build = (urlOf, extra) => { n = 0; const list = [e3('session-start', {}, 0)]; for (let k = 0; k < 12; k++) { list.push(e3('keydown', { key: 'abcdefghijkl'[k], target: fld }, 3000 + k * 300)); list.push(e3('network-request', Object.assign({ url: urlOf(k), method: 'GET', resource_type: 'Fetch', request_id: 'Q' + k }, extra || {}), 3080 + k * 300)); } const m3 = M.buildCaseModel({ manifest: { case_id: 'L' }, events: list, artifacts: [] }); return { c: M.deriveCaptureChannels(m3, list), o: M.deriveObservations(m3, list, M.extractIndicators(m3, list)).filter((x) => x.id === 'keystroke-requests') }; };
  const own = build((k) => 'https://www.shop.example/platform/section-' + k + '?_rsc=x92vo'); assert.ok(own.o.length === 1 && own.o[0].weight === 'info' && /, each to a different address$/.test(own.o[0].title) && /loads its own parts/.test(own.o[0].detail), JSON.stringify(own.o.map((x) => [x.weight, x.title, x.detail])));
  const other = build((k) => 'https://cdn.assets.example/chunks/part-' + k + '.js'); assert.ok(other.o.length === 1 && other.o[0].weight === 'info' && /each to a different address/.test(other.o[0].title), 'also on another site it is not weighed as a sender: ' + JSON.stringify(other.o.map((x) => [x.weight, x.title])));
  const sender = build((k) => 'https://collector.other.example/k?n=' + k); assert.ok(sender.o.length === 1 && sender.o[0].weight === 'notable' && !/different address/.test(sender.o[0].title), 'one address asked again after each key is still told as before: ' + JSON.stringify(sender.o.map((x) => [x.weight, x.title])));
  const posts = build((k) => 'https://collector.other.example/e/' + k, { method: 'POST', has_post_data: true, post_data: '{"k":1}' }); assert.ok(posts.o.length === 1 && posts.o[0].weight === 'notable' && !/different address/.test(posts.o[0].title), 'requests with a body are still told as before, whatever their addresses: ' + JSON.stringify(posts.o.map((x) => [x.weight, x.title]))); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels requests that only happen to follow the keys' }));
// A canvas fingerprint is not a copy of the page. On a real site (pikabu.ru) a bot-protection report to the site's own
// /.well-known/ddos-guard/mark/ carried a PNG, and the case said "Image data (PNG) sent to pikabu.ru in a request body" (notable, page
// content), with "a page that copies what it shows". The image was a 2000x200 canvas the script had drawn and exported 22 s earlier.
{ const t1 = Date.parse('2026-12-09T09:16:00Z'); let n = 0; const e4 = (type, extra, ms) => ({ event_id: 'C' + (++n), event_sequence: n, type, timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://www.shop.example/', ...extra });
  const B64 = 'iVBORw0KGgo' + 'A'.repeat(16000 - 11); const body = '{"webdriver":false,"colorDepth":24,"canvas":"data:image/png;base64,' + B64 + '","fonts":12}';
  const exp = (w, h) => e4('main-world-hook-event', { hook_event_name: 'canvas-exported', hook_data: { capability: 'page-capture', api: 'toDataURL', width: w, height: h, viewport_width: 1164, viewport_height: 631, format: 'image/png', output_length: 22 + B64.length, seq: 1 } }, 2000);
  const post = () => e4('network-request', { url: 'https://www.shop.example/.well-known/guard/mark/', method: 'POST', resource_type: 'Fetch', request_id: 'P1', has_post_data: true, post_data: body }, 9000);
  const run = (list) => { n = 0; const evs = [e4('session-start', {}, 0)].concat(list()); const m4 = M.buildCaseModel({ manifest: { case_id: 'CV' }, events: evs, artifacts: [] }); const es = m4.events || evs; return { c: M.deriveCaptureChannels(m4, es), o: M.deriveObservations(m4, es, M.extractIndicators(m4, es)) }; };
  const a = run(() => [exp(2000, 200), post()]); const cv = a.o.find((x) => x.id === 'canvas-image-sent');
  assert.ok(cv && cv.weight === 'info' && cv.title === 'A canvas image drawn by script (2000\u00d7200 px, PNG) was sent to www.shop.example in a request body', JSON.stringify(a.o.filter((x) => /canvas|page-content/.test(x.id)).map((x) => [x.id, x.weight, x.title]))); assert.match(cv.detail, /not a copy of the page view/); assert.match(cv.detail, /1164\u00d7631/); assert.ok(!a.o.some((x) => x.id === 'page-content-sent'), 'and is not told as page content');
  const b = run(() => [post()]); assert.ok(b.o.some((x) => x.id === 'page-content-sent' && /Image data \(PNG\)/.test(x.title)) && !b.o.some((x) => x.id === 'canvas-image-sent'), 'an image with no canvas export to match stays what it was: ' + JSON.stringify(b.o.filter((x) => /canvas|page-content/.test(x.id)).map((x) => [x.id, x.title])));
  const c5 = run(() => [exp(1164, 631), post()]); assert.ok(c5.o.some((x) => x.id === 'page-content-sent' && /Image data \(PNG\)/.test(x.title)) && !c5.o.some((x) => x.id === 'canvas-image-sent'), 'an image that matches a canvas the size of the page view is still page content: ' + JSON.stringify(c5.o.filter((x) => /canvas|page-content/.test(x.id)).map((x) => [x.id, x.title]))); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels a canvas image drawn by script is not a copy of the page' }));
// The finding for requests that follow keys says what the addresses of those requests end in. On a real site keys pressed
// outside any field were the site's shortcuts, and the requests that followed them went to addresses ending in hotkey_use,
// scroll_start, content_showed: the finding said only that requests followed 13 of 13 keys, "time correlation only".
{ const T0 = Date.parse('2026-12-10T08:00:00Z'); let n = 0; const P = 'https://forum.site.example/'; const mk = (type, ms, extra) => ({ event_id: 'KR' + (++n), event_sequence: n, type, timestamp_utc: new Date(T0 + ms).toISOString(), tab_id: 'TAB-1', page_url: P, ...extra });
  const list = [mk('did-navigate', 0, { url: P })]; const names = ['hotkey_use', 'scroll_start', 'hotkey_use', 'content_showed', 'hotkey_use', 'video_play', 'hotkey_use', 'content_showed', 'hotkey_use', 'hotkey_use'];
  names.forEach((nm, i) => { list.push(mk('keydown', 20000 + i * 400, { key: 'abcdefghij'[i], is_trusted: true, target: { tag: 'BODY', selector: 'body', attributes: {} } })); list.push(mk('network-request', 20000 + i * 400 + 150, { url: 'https://stats.site.example/v2/event/j/3/' + nm + '?t=' + i, method: 'POST', request_id: 'Q' + i, resource_type: 'Fetch', has_post_data: true })); });
  list.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); }); const m = M.buildCaseModel({ manifest: { case_id: 'KR' }, events: list, artifacts: [] }); const es = m.events || list; const c = M.deriveCaptureChannels(m, es); const kr = c.keystroke_requests.find((k) => k.host === 'stats.site.example');
  assert.ok(kr && kr.followed === 10, JSON.stringify(c.keystroke_requests)); assert.deepStrictEqual(kr.path_ends, [['hotkey_use', 6], ['content_showed', 2], ['scroll_start', 1], ['video_play', 1]], JSON.stringify(kr.path_ends));
  const o = M.deriveObservations(m, es).find((x) => x.id === 'keystroke-requests'); assert.ok(o && /The addresses of the requests counted end in: hotkey_use \(6\), content_showed \(2\), scroll_start \(1\), video_play \(1\)\./.test(o.detail) && /Time correlation only/.test(o.detail), JSON.stringify(o && o.detail)); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels requests that follow keys are told with what their addresses end in' }));
// Keys typed quickly share the requests that follow them. On a job site (10 Dec 2026) the visit was held on a check page;
// ten keys were pressed there within 1.2 s while an analytics script was starting, and its first five requests left at two moments
// (two, then three, a second and a half apart). Every key with one of those requests inside its next second was counted, so the case
// read "notable: Requests to mc.yandex.com followed 7 of 10 keystrokes". A request can be the answer to one key at most: each request
// is now given to the last key pressed before it, and when the keys that have a request of their own are too few, the finding is
// information and says so. A sender that sends once per key is told as before.
{ const t1 = Date.parse('2026-12-10T20:20:47Z'); let n = 0; const e6 = (type, extra, ms) => ({ event_id: 'Q' + (++n), event_sequence: n, type, timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://jobs.example/check?back=%2F', ...extra });
  const body = { tag: 'BODY', selector: 'body' }; const keyAt = [0, 180, 360, 500, 640, 790, 910, 1060, 1190, 1330];
  const mk = (reqAt) => { n = 0; const list = [e6('session-start', {}, 0)]; keyAt.forEach((ms, k) => list.push(e6('keydown', { key: 'bluekettle'[k], is_trusted: true, modifiers: {}, target: body }, 20000 + ms))); reqAt.forEach((ms, r) => list.push(e6('network-request', { url: 'https://stats.other.test/' + (r < 2 ? 'sync_check' : 'watch/100') + '?r=' + r, method: 'GET', resource_type: r < 2 ? 'Image' : 'XHR', request_id: 'QR' + r }, 20000 + ms))); list.sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc)); const m6 = M.buildCaseModel({ manifest: { case_id: 'Q' }, events: list, artifacts: [] }); return { c: M.deriveCaptureChannels(m6, list).keystroke_requests, o: M.deriveObservations(m6, list, M.extractIndicators(m6, list)).filter((x) => x.id === 'keystroke-requests') }; };
  const two = mk([500, 500, 1890, 1890, 1890]); assert.equal(two.c.length, 1, JSON.stringify(two.c)); assert.ok(two.c[0].followed >= 6, 'by the old count most keys had a request within their next second: ' + JSON.stringify(two.c[0]));
  assert.equal(two.c[0].keys_with_own_request, 2, 'the five requests left at two moments: two keys were the last key before a request'); assert.equal(two.c[0].request_moments, 2);
  assert.equal(two.o.length, 1); assert.equal(two.o[0].weight, 'info', JSON.stringify(two.o[0])); assert.match(two.o[0].title, /^Requests to stats\.other\.test followed \d+ of 10 keystrokes in "the page, outside any field", though only 2 keys had a request of their own$/);
  assert.match(two.o[0].detail, /^The 5 requests counted left at 2 moments\. Each request is given to the last key pressed before it; 2 of the 10 keys have one\. Keys typed quickly share the requests that follow: one request inside the next second of several keys was counted for each of them\. Time correlation only: it does not show what the requests carried\./);
  // one request after each key, as a sender that follows the keys makes: unchanged
  const each = mk(keyAt.map((ms) => ms + 40)); assert.equal(each.c[0].keys_with_own_request, 10); assert.equal(each.o[0].weight, 'notable', JSON.stringify(each.o[0])); assert.match(each.o[0].title, /^Requests to stats\.other\.test followed 10 of 10 keystrokes in "the page, outside any field"$/);
}
console.log(JSON.stringify({ ok: true, test: 'capture-channels keys typed quickly share the requests that follow them' }));
// One burst of typing is told once when many hosts each had a few requests during it. On a job site (10 Dec 2026) ten keys
// pressed on the page gave nine information lines, eight of them the same sentence with a different host ("Requests to <host> followed
// 6 of 10 keystrokes ..., with fewer requests than keys"). Three or more such lines for the same keys and the same reason are now one
// line that lists the hosts with their counts. One or two stay as they were, and a notable line is never folded in.
{ const t1 = Date.parse('2026-12-10T20:20:47Z'); let n = 0; const e7 = (type, extra, ms) => ({ event_id: 'G' + (++n), event_sequence: n, type, timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://jobs.example/', ...extra });
  const body = { tag: 'BODY', selector: 'body' };
  const mk = (hosts, loud) => { n = 0; const list = [e7('session-start', {}, 0)]; for (let k = 0; k < 10; k++) list.push(e7('keydown', { key: 'bluekettle'[k], is_trusted: true, modifiers: {}, target: body }, 20000 + k * 300)); hosts.forEach((h, hi) => [950, 1950, 2950].forEach((ms, r) => list.push(e7('network-request', { url: 'https://' + h + '/collect?n=' + r, method: 'GET', resource_type: 'XHR', request_id: 'GR' + hi + '-' + r }, 20000 + ms + hi * 7))));
    if (loud) for (let k = 0; k < 10; k++) list.push(e7('network-request', { url: 'https://keys.other.test/k?c=' + k, method: 'GET', resource_type: 'Fetch', request_id: 'GL' + k }, 20000 + k * 300 + 40));
    list.sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc)); const m7 = M.buildCaseModel({ manifest: { case_id: 'G' }, events: list, artifacts: [] }); return M.deriveObservations(m7, list, M.extractIndicators(m7, list)).filter((x) => x.id === 'keystroke-requests'); };
  const four = mk(['a.ads.test', 'b.stats.test', 'c.pixel.test', 'd.tags.test'], true);
  const info = four.filter((x) => x.weight === 'info'); assert.equal(info.length, 1, 'four hosts with the same reason are one line: ' + JSON.stringify(four.map((x) => [x.weight, x.title])));
  assert.equal(info[0].title, 'Requests to 4 hosts each followed most of the 10 keystrokes in "the page, outside any field", with fewer requests than keys');
  assert.match(info[0].detail, /^a\.ads\.test \(3 requests, 10 of 10 keys\), b\.stats\.test \(3 requests, 10 of 10 keys\), c\.pixel\.test \(3 requests, 10 of 10 keys\), d\.tags\.test \(3 requests, 10 of 10 keys\)\. Each was sent fewer requests than there were keys in the 2\.7 s they were typed \(and the second after\), so most keys had a request within 1 s by timing alone\. Time correlation only: it does not show what the requests carried\./);
  assert.ok(info[0].event_indexes.length >= 5, 'keys and a request of each host are behind it: ' + info[0].event_indexes.length);
  const loud = four.filter((x) => x.weight === 'notable'); assert.equal(loud.length, 1); assert.equal(loud[0].title, 'Requests to keys.other.test followed 10 of 10 keystrokes in "the page, outside any field"', 'a host with a request after each key keeps its own line');
  const two = mk(['a.ads.test', 'b.stats.test'], false); assert.deepEqual(two.map((x) => x.title), ['Requests to a.ads.test followed 10 of 10 keystrokes in "the page, outside any field", with fewer requests than keys', 'Requests to b.stats.test followed 10 of 10 keystrokes in "the page, outside any field", with fewer requests than keys'], 'two stay as two');
}
console.log(JSON.stringify({ ok: true, test: 'capture-channels one burst of typing is told once for many hosts' }));
// Datadog's session replay (docs.datadoghq.com, 2026-12-12) sends each recording segment compressed in a multipart body,
// with a JSON part that describes it (raw_segment_size, records_count, has_full_snapshot, index_in_view, creation_reason). Its newer
// segments are change records (type 12) that no page-tree reader knew, and the upload was not named. Named by that description, so a
// copy sent to any address is named too. Bodies made up in that shape; a look-alike with only some of the names is not one.
{ const t1 = Date.parse('2026-12-12T04:30:00Z'); let n = 0; const req = (body, ms, host, ct) => ({ event_id: 'D' + (++n), event_sequence: n, type: 'network-request', timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://docs.shop.example/', url: 'https://' + host + '/api/v2/replay?ddsource=browser', method: 'POST', request_headers: { 'Content-Type': ct || 'multipart/form-data; boundary=----B' }, post_data: body, request_id: 'D' + n });
  const C = String.fromCharCode; const bin = Array.from({ length: 3000 }, (_, i) => C(120 + (i * 37) % 130)).join('');
  const part = (meta) => '------B\r\nContent-Disposition: form-data; name="segment"; filename="made-up-1"\r\nContent-Type: application/octet-stream\r\n\r\n' + bin + '\r\n------B\r\nContent-Disposition: form-data; name="event"; filename="blob"\r\nContent-Type: application/json\r\n\r\n' + JSON.stringify(meta) + '\r\n------B--\r\n';
  const meta = (i, full, count) => ({ raw_segment_size: 1307430, compressed_segment_size: 191290, start: t1, end: t1 + 236, creation_reason: i ? 'segment_bytes_limit' : 'init', records_count: count, has_full_snapshot: full, index_in_view: i, source: 'browser', application: { id: 'app' }, session: { id: 'ses' }, view: { id: 'view' } });
  const list = [{ event_id: 'D0', event_sequence: 0, type: 'session-start', timestamp_utc: new Date(t1).toISOString() },
    req(part(meta(0, true, 6)), 100, 'rum-proxy.shop.example'),   // first segment: says it holds a full snapshot
    req(part(meta(1, false, 21)), 3300, 'rum-proxy.shop.example'), // a later one
    req(part({ records_count: 4, note: 'x' }), 3400, 'n3.example')]; // only one of the names: not a segment description
  const m = M.buildCaseModel({ manifest: { case_id: 'D' }, events: list, artifacts: [] }); const c = M.deriveCaptureChannels(m, list);
  const got = c.page_content_sent.map((x) => x.host + ':' + x.kind + (x.full_snapshot ? ':full' : '')).sort();
  assert.deepEqual(got, ['rum-proxy.shop.example:datadog-segment', 'rum-proxy.shop.example:datadog-segment:full'], JSON.stringify(got));
  const o = M.deriveObservations(m, list, M.extractIndicators(m, list)).filter((x) => x.id === 'page-content-sent');
  assert.equal(o.length, 1, JSON.stringify(o.map((x) => x.title)));
  assert.ok(/Datadog/.test(o[0].title) && /rum-proxy\.shop\.example/.test(o[0].title) && o[0].weight === 'notable', o[0].title);
  assert.ok(/has_full_snapshot/.test(o[0].detail) && /the format, not the address/.test(o[0].detail) && /2 request bodies/.test(o[0].detail), o[0].detail); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels a session recording in Datadog\u2019s format is named' }));
// A consent manager's five requests while eleven keys were typed read as notable "Requests to
// global.ketchcdn.com followed 10 of 11 keystrokes", because the browser's own CORS preflights (OPTIONS, sent before each cross-site
// POST) were counted as requests of the page: seven in the window, not fewer than half the keys. A preflight is not a request of the
// page and carries nothing of it; the five page requests are fewer than one per key, an information line that says so.
{ const t1 = Date.parse('2026-12-13T09:21:25Z'); let n = 0; const e5 = (type, extra, ms) => ({ event_id: 'Q' + (++n), event_sequence: n, type, timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://www.shop.example/', ...extra });
  const list = [e5('session-start', {}, 0), e5('network-request', { url: 'https://cdn.consent.test/boot.js', method: 'GET', resource_type: 'Script', request_id: 'W0' }, 22570), e5('network-request', { url: 'https://cdn.consent.test/ip', method: 'GET', resource_type: 'XHR', request_id: 'W1' }, 22571)];
  [25050, 25220, 25330, 25570, 25710, 25860, 26010, 26150, 26690, 26860, 26980].forEach((ms, k) => list.push(e5('keydown', { key: 'fwrprobe7q2'[k], is_trusted: true, target: { tag: 'INPUT', attributes: { type: 'text', name: 'q' }, accessible_name: 'Search' } }, ms)));
  const pf = { type: 'preflight', url: 'https://www.shop.example/' };
  [[25550, 'GET', 'Fetch', 'https://cdn.consent.test/ip'], [25610, 'GET', 'Fetch', 'https://cdn.consent.test/config.json'], [26000, 'POST', 'Ping', 'https://cdn.consent.test/log'], [26010, 'POST', 'Fetch', 'https://cdn.consent.test/consent/get'], [26020, 'OPTIONS', 'Other', 'https://cdn.consent.test/consent/get', pf], [27180, 'POST', 'Fetch', 'https://cdn.consent.test/consent/update'], [27190, 'OPTIONS', 'Other', 'https://cdn.consent.test/consent/update', pf]].forEach((r, k) => list.push(e5('network-request', { url: r[3], method: r[1], resource_type: r[2], request_id: 'R' + k, has_post_data: r[1] === 'POST', post_data: r[1] === 'POST' ? '{"consent":false}' : undefined, initiator: r[4] || { type: 'script' } }, r[0])));
  list.sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc));
  const m5 = M.buildCaseModel({ manifest: { case_id: 'Q' }, events: list, artifacts: [] }); const k5 = M.deriveCaptureChannels(m5, list).keystroke_requests.find((k) => k.host === 'cdn.consent.test');
  assert.ok(k5 && k5.during === 5 && k5.requests_counted === 5, 'preflights are not counted: ' + JSON.stringify(k5 && { during: k5.during, counted: k5.requests_counted }));
  const o5 = M.deriveObservations(m5, list, M.extractIndicators(m5, list)).find((x) => x.id === 'keystroke-requests' && /cdn\.consent\.test/.test(x.title));
  assert.ok(o5 && o5.weight === 'info' && /fewer requests than keys/.test(o5.title), JSON.stringify(o5 && { w: o5.weight, t: o5.title }));
  // one cross-site POST per key, each after its own preflight, is still one request per key: notable
  const kl = [e5('session-start', {}, 0)]; for (let k = 0; k < 10; k++) { kl.push(e5('keydown', { key: 'abcdefghij'[k], is_trusted: true, target: { tag: 'INPUT', attributes: { type: 'text', name: 'q' }, accessible_name: 'Search' } }, 5000 + k * 300)); kl.push(e5('network-request', { url: 'https://kl.bad.test/k', method: 'OPTIONS', resource_type: 'Other', request_id: 'O' + k, initiator: pf }, 5000 + k * 300 + 40)); kl.push(e5('network-request', { url: 'https://kl.bad.test/k', method: 'POST', resource_type: 'Fetch', request_id: 'P' + k, has_post_data: true, post_data: '{"k":1}', initiator: { type: 'script' } }, 5000 + k * 300 + 90)); }
  const m6 = M.buildCaseModel({ manifest: { case_id: 'Q6' }, events: kl, artifacts: [] }); const o6 = M.deriveObservations(m6, kl, M.extractIndicators(m6, kl)).find((x) => x.id === 'keystroke-requests' && /kl\.bad\.test/.test(x.title));
  assert.ok(o6 && o6.weight === 'notable' && /followed 10 of 10 keystrokes/.test(o6.title), JSON.stringify(o6 && { w: o6.weight, t: o6.title })); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels CORS preflights are not requests of the page' }));
// "Text typed into Search was sent to rs.fullstory.com while it was being typed" was
// timed at the last keystroke (+00:26.7), though FullStory got the text in an upload 9.7 s later; the steps showed data leaving before the
// host was contacted. The line is now timed by the first request that carried the text, says how long after the last keystroke it left,
// and says "after it was typed" when that was more than a second later.
{ const t1 = Date.parse('2026-12-13T13:41:35Z'); let n = 0; const e7 = (type, extra, ms) => ({ event_id: 'T' + (++n), event_sequence: n, type, timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://www.shop.example/', ...extra });
  const box = { tag: 'INPUT', attributes: { type: 'text', name: 'q' }, accessible_name: 'Search' }; const word = 'fwrprobe7q2'; const list = [e7('session-start', {}, 0)];
  for (let k = 1; k <= word.length; k++) { list.push(e7('keydown', { key: word[k - 1], is_trusted: true, target: box }, 25000 + k * 150)); list.push(e7('input', { is_trusted: true, target: box, field: { name: 'q', type: 'text', value: word.slice(0, k), value_length: k, sensitive: false } }, 25001 + k * 150)); }
  const lastKey = 25001 + word.length * 150;
  list.push(e7('network-request', { url: 'https://suggest.vendor.test/api/v2/suggest?q=' + word, method: 'GET', resource_type: 'XHR', request_id: 'Q1' }, lastKey + 205));
  list.push(e7('network-request', { url: 'https://rs.recorder.test/rec/bundle', method: 'POST', resource_type: 'XHR', request_id: 'B1', has_post_data: true, post_data: '{"evts":[{"Kind":7,"Args":["' + word + '"]}]}' }, lastKey + 9741));
  list.sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc));
  const m7 = M.buildCaseModel({ manifest: { case_id: 'T7' }, events: list, artifacts: [] }); const o7 = M.deriveObservations(m7, m7.events || list).filter((o) => o.id === 'typed-text-sent-while-typing');
  const sug = o7.find((o) => /suggest\.vendor\.test/.test(o.title)); const rec = o7.find((o) => /rs\.recorder\.test/.test(o.title));
  assert.ok(sug && /while it was being typed$/.test(sug.title) && sug.ms === t1 + lastKey + 205 && /0\.2 s after the last keystroke/.test(sug.detail), 'sent at once: ' + JSON.stringify(sug && [sug.title, sug.ms - t1, sug.detail]));
  assert.ok(rec && /was sent to rs\.recorder\.test after it was typed$/.test(rec.title) && rec.ms === t1 + lastKey + 9741 && /9\.7 s after the last keystroke/.test(rec.detail), 'sent later: ' + JSON.stringify(rec && [rec.title, rec.ms - t1, rec.detail])); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels typed text timed by the request that carried it' }));
// A typed-text line said where the text went and how, but not which request carried
// it nor which script sent it, so a finding could not quote what was sent and the site owner could not tell which tag to change. The line
// now names the first request that carried the text (method and address) and the script that started it; for a compressed upload the
// decoded body names its request.
{ const t1 = Date.parse('2026-12-13T18:13:05Z'); let n = 0; const e8 = (type, extra, ms) => ({ event_id: 'U' + (++n), event_sequence: n, type, timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://www.shop.example/', ...extra });
  const box = { tag: 'INPUT', attributes: { type: 'text', name: 'q' }, accessible_name: 'Search' }; const word = 'fwrprobe7q2'; const list = [e8('session-start', {}, 0)];
  for (let k = 1; k <= word.length; k++) { list.push(e8('keydown', { key: word[k - 1], is_trusted: true, target: box }, 5000 + k * 150)); list.push(e8('input', { is_trusted: true, target: box, field: { name: 'q', type: 'text', value: word.slice(0, k), value_length: k, sensitive: false } }, 5001 + k * 150)); }
  list.push(e8('network-request', { url: 'https://suggest.vendor.test/api/v2/suggest/?q=' + word + '&request_id=839570571366', method: 'GET', resource_type: 'XHR', request_id: 'Q1', initiator: { type: 'script', stack: { callFrames: [{ functionName: 'fetchSuggestions', lineNumber: 4, columnNumber: 991427, url: 'https://www.shop.example/_next/static/chunks/pages/_app-3f2a.js?v=9' }] } } }, 6900));
  list.push(e8('network-request', { url: 'https://rs.recorder.test/rec/bundle/v2?OrgId=PPE96', method: 'POST', resource_type: 'XHR', request_id: 'B1', has_post_data: true, post_data: 'GZIPBYTES', initiator: { type: 'script', stack: { callFrames: [{ functionName: '', lineNumber: 0, columnNumber: 10, url: 'https://edge.recorder.test/s/fs.js' }] } } }, 15000));
  list.push(e8('network-body-decoded', { url: 'https://rs.recorder.test/rec/bundle/v2?OrgId=PPE96', request_id: 'B1', derived: true, raw_event_id: 'U' + (n), transport: 'http', direction: 'request', format: 'gzip', decoded: true, decoded_is_text: true, decoded_text: '{"evts":[{"Kind":7,"Args":["' + word + '"]}]}', decoded_bytes: 40 }, 15010));
  list.sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc));
  const m8 = M.buildCaseModel({ manifest: { case_id: 'U8' }, events: list, artifacts: [] }); const o8 = M.deriveObservations(m8, m8.events || list).filter((o) => o.id === 'typed-text-sent-while-typing');
  const sug = o8.find((o) => /suggest\.vendor\.test/.test(o.title)); const rec = o8.find((o) => /rs\.recorder\.test/.test(o.title));
  assert.ok(sug && /The first request that carried it, GET https:\/\/suggest\.vendor\.test\/api\/v2\/suggest\/\?q=fwrprobe7q2&request_id=839570571366, left [\d.]+ s after the last keystroke in the tab, and the browser recorded its caller as https:\/\/www\.shop\.example\/_next\/static\/chunks\/pages\/_app-3f2a\.js \(function fetchSuggestions\)\./.test(sug.detail), 'the request and its script: ' + (sug && sug.detail));
  assert.ok(rec && /The first request that carried it, POST https:\/\/rs\.recorder\.test\/rec\/bundle\/v2\?OrgId=PPE96, left [\d.]+ s after the last keystroke in the tab, and the browser recorded its caller as https:\/\/edge\.recorder\.test\/s\/fs\.js\./.test(rec.detail), 'a compressed upload names its request: ' + (rec && rec.detail)); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels typed text names the request that carried it and its script' }));
// FullStory's second upload carrying the typed search left after Finish was pressed,
// and the case did not say so; a send made while the recorder ends the session is told apart from one made while the person was on the page.
{ const t1 = Date.parse('2026-12-13T13:41:35Z'); let n = 0; const e9 = (type, extra, ms) => ({ event_id: 'V' + (++n), event_sequence: n, type, timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://www.shop.example/', ...extra });
  const box = { tag: 'INPUT', attributes: { type: 'text', name: 'q' }, accessible_name: 'Search' }; const word = 'fwrprobe7q2'; const list = [e9('session-start', {}, 0)];
  for (let k = 1; k <= word.length; k++) { list.push(e9('keydown', { key: word[k - 1], is_trusted: true, target: box }, 25000 + k * 150)); list.push(e9('input', { is_trusted: true, target: box, field: { name: 'q', type: 'text', value: word.slice(0, k), value_length: k, sensitive: false } }, 25001 + k * 150)); }
  const up = (ms, rid) => e9('network-request', { url: 'https://rs.recorder.test/rec/bundle', method: 'POST', resource_type: 'XHR', request_id: rid, has_post_data: true, post_data: '{"evts":[{"Kind":7,"Args":["' + word + '"]}]}' }, ms);
  list.push(up(36000, 'B1'), e9('session-finish-requested', { tab_id: undefined, open_tabs: 1 }, 42860), up(44280, 'B2'), e9('finish-page-left', { to: 'about:blank', by: 'recorder' }, 46810), up(47000, 'B3'));
  list.sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc));
  const m9 = M.buildCaseModel({ manifest: { case_id: 'V9' }, events: list, artifacts: [] }); const o9 = M.deriveObservations(m9, m9.events || list).find((o) => o.id === 'typed-text-sent-while-typing' && /rs\.recorder\.test/.test(o.title));
  assert.ok(o9 && /3 request\(s\) carried the text/.test(o9.detail) && /Of these, 1 was sent after Finish was pressed, before the recorder left the page, and 1 after the recorder left the page\./.test(o9.detail), 'sends at Finish are told apart: ' + (o9 && o9.detail)); }
console.log(JSON.stringify({ ok: true, test: 'capture-channels sends made at Finish are told apart' }));
