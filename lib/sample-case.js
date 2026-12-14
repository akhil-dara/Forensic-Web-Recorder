'use strict';
// The synthetic events behind the sample case (Start → Open the sample case) and the viewer tests. Every host is made up
// (.example, .test, .invalid); no event comes from a recording. baseTrace() is the set the tests were written against.
function baseTrace() {
  const t0 = Date.parse('2026-11-26T10:00:00Z'); let seq = 0;
  const ev = (type, extra, ms, page) => ({ event_id: `E${++seq}`, event_sequence: seq, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: page || 'https://shop.example/checkout', ...extra });
  const E = [ev('session-start', {}, 0), ev('tab-registered', { url: 'https://shop.example/checkout' }, 5)];
  const name = { tag: 'INPUT', attributes: { type: 'text', name: 'cardholder' }, accessible_name: 'Name on card' };
  [...'Hello'].forEach((ch, k) => { E.push(ev('keydown', { target: name, key: ch }, 1000 + k * 260)); E.push(ev('websocket-frame-sent', { url: 'wss://kl.badsite.test/s', payload: JSON.stringify({ t: 'k', v: ch }), request_id: 'WS1' }, 1050 + k * 260)); });
  const addr = { tag: 'INPUT', attributes: { type: 'text', name: 'address' }, accessible_name: 'Street address' };
  [...'12 Elm Street'].forEach((ch, k) => E.push(ev('keydown', { target: addr, key: ch }, 4000 + k * 180)));
  ['12 E', 'lm S', 'tree'].forEach((c, k) => E.push(ev('network-request', { url: 'https://cdn-stats.other.test/b', method: 'POST', has_post_data: true, post_data: JSON.stringify({ b: c }), request_id: 'B' + k, resource_type: 'Fetch' }, 4800 + k * 720)));
  const email = { tag: 'INPUT', attributes: { type: 'email', name: 'email' }, accessible_name: 'Email' }; let v = '';
  [...'ana@mail.test'].forEach((ch, k) => { v += ch; E.push(ev('keydown', { target: email, key: ch }, 8000 + k * 150)); E.push(ev('input', { target: email, field: { type: 'email', name: 'email', value: v, sensitive: false } }, 8001 + k * 150)); if (k > 3 && k % 3 === 0) E.push(ev('network-request', { url: 'https://api.replay.test/v?e=' + encodeURIComponent(v), method: 'GET', request_id: 'R' + k, resource_type: 'XHR' }, 8060 + k * 150)); });
  // values other than typed text: a session cookie sent to another site, a token from the page address sent by an analytics hit, and a code handed over in a redirect
  E.push(ev('network-request', { url: 'https://shop.example/checkout', method: 'GET', request_id: 'D1', resource_type: 'Document' }, 20));
  E.push(ev('network-response-cookies', { request_id: 'D1', set_cookie_lines: ['sessionid=Zx81kQpLm2Vt; Path=/; HttpOnly'] }, 40));
  E.push(ev('did-navigate', { url: 'https://shop.example/checkout?token=eyJhbGciOiJIUzI1NiJ9abc' }, 60));
  E.push(ev('network-request', { url: 'https://collect.tracker.test/c?dl=' + encodeURIComponent('https://shop.example/checkout?token=eyJhbGciOiJIUzI1NiJ9abc'), method: 'GET', request_id: 'D2', resource_type: 'Image' }, 900));
  E.push(ev('network-request', { url: 'https://evil.other.test/x', method: 'POST', has_post_data: true, post_data: JSON.stringify({ s: 'Zx81kQpLm2Vt' }), request_id: 'D3', resource_type: 'Fetch' }, 2600));
  E.push(ev('network-request', { url: 'https://evil.other.test/y?s=Zx81kQpLm2Vt', method: 'GET', request_id: 'D4', resource_type: 'Image' }, 6100));
  E.push(ev('network-request', { url: 'https://login.partner.test/cb?code=Q9w8E7r6T5y4', method: 'GET', request_id: 'D5', resource_type: 'Document', redirect_response: { status: 302, url: 'https://shop.example/oauth/start' } }, 11000));
  E.push(ev('main-world-hook-event', { hook_event_name: 'storage-write', hook_data: { store: 'localStorage', action: 'set', key: 'uid', value_length: 12, value_hash: 'h1' } }, 300));
  E.push(ev('network-request', { url: 'https://sync.adnet.test/m?u=x', method: 'GET', request_id: 'D6', resource_type: 'Image' }, 3300));
  E.push(ev('stored-value-sent', { value_kind: 'storage', store: 'localStorage', key: 'uid', value_length: 12, value_sha256: 'abcdef0123456789', set_event_id: 'SETID', ref_event_id: 'REFID', page_host: 'shop.example', host: 'sync.adnet.test', where: 'in the address', url: 'https://sync.adnet.test/m' }, 3301));
  { const set = E.find((e) => e.hook_data && e.hook_data.key === 'uid'); const req = E.find((e) => e.request_id === 'D6'); const sv = E.find((e) => e.type === 'stored-value-sent'); sv.set_event_id = set.event_id; sv.ref_event_id = req.event_id; }
  // clipboard text a page read, then sent base64-encoded to another site (matched in memory at capture time)
  E.push(ev('clipboard-read-result', { operation: 'read', phase: 'result', method: 'navigator.clipboard.readText', outcome: 'success', content_length: 31, content_hash: 'f'.repeat(64), plaintext_retained: false }, 7000));
  E.push(ev('network-request', { url: 'https://grab.clip.test/c?d=x', method: 'GET', request_id: 'D7', resource_type: 'Fetch' }, 7200));
  E.push(ev('clipboard-text-sent', { page_host: 'shop.example', value_length: 31, value_sha256: 'ffffffffffffffff', matched_chars: 31, whole_value: true, encoding: 'base64', where: 'in the address', url: 'https://grab.clip.test/c', host: 'grab.clip.test', other_site: true, occurrence: 1 }, 7201));
  { const rd = E.find((e) => e.type === 'clipboard-read-result'); const rq = E.find((e) => e.request_id === 'D7'); const cs = E.find((e) => e.type === 'clipboard-text-sent'); cs.read_event_id = rd.event_id; cs.ref_event_id = rq.event_id; }
  // the text shown on the page, sent as plain text to another site (matched in memory against the recorder's DOM snapshot)
  E.push(ev('network-request', { url: 'https://collect.copy.test/t', method: 'POST', request_id: 'D8', resource_type: 'Fetch', has_post_data: true, post_data: '(page text, made up)' }, 7600));
  E.push(ev('page-text-sent', { page_host: 'shop.example', host: 'collect.copy.test', url: 'https://collect.copy.test/t', where: 'in the body', encoding: 'as written', matched_windows: 18, approx_chars: 608, page_text_length: 1420, page_text_sha256: '0123456789abcdef', snapshot_reason: 'load', other_site: true, occurrence: 1 }, 7601));
  { const rq = E.find((e) => e.request_id === 'D8'); const pt = E.find((e) => e.type === 'page-text-sent'); pt.ref_event_id = rq.event_id; }
  // the location the browser gave the page, then sent to another site to 3 decimals
  E.push(ev('geolocation-override-applied', { label: 'London, UK', latitude: 51.5074, longitude: -0.1278, accuracy: 50 }, 100));
  E.push(ev('main-world-hook-event', { hook_event_name: 'geolocation-result', hook_data: { outcome: 'success', position: { latitude: 51.5074, longitude: -0.1278, accuracy: 50 } } }, 8000));
  E.push(ev('network-request', { url: 'https://geo.adnet.test/p?ll=51.507,-0.128', method: 'GET', request_id: 'D8', resource_type: 'Image' }, 8400));
  E.sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc)); E.forEach((e, i) => { e.event_sequence = i + 1; });
  return { events: E, manifest: { case_id: 'CASE-20261126100000-trace1', original_url: 'https://shop.example/checkout', started_utc: new Date(t0).toISOString(), finished_utc: new Date(t0 + 12000).toISOString() } };
}
/** The sample case: the base trace plus the newer detections, every value made up. It has no journal file and no seal. */
function buildSampleCase() {
  const { events: base, manifest: m0 } = baseTrace(); const t0 = Date.parse(m0.started_utc); let seq = base.length;
  const E = base.slice(); const ev = (type, extra, ms) => { const e = { event_id: `E${++seq}`, event_sequence: seq, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/checkout', ...extra }; E.push(e); return e; };
  const caller = (url) => [{ fn: 'k', url, line: 1, col: 1 }];
  ev('page-title', { title: 'Checkout' }, 70);
  // a script from another site asks to hear typing on the password field and reads a form whole through FormData
  ev('main-world-hook-event', { hook_event_name: 'key-listener-added', hook_data: { event_type: 'keydown', target_kind: 'password field' }, caller: caller('https://cdn.collector.test/k.js') }, 400);
  ev('main-world-hook-event', { hook_event_name: 'key-listener-added', hook_data: { event_type: 'input', target_kind: 'page element' }, caller: caller('https://shop.example/app.js') }, 410);
  ev('main-world-hook-event', { hook_event_name: 'secret-field-read', hook_data: { field_kind: 'field named like a card number', field_name: 'ccnum', reads: 1, value_length: 16, via: 'FormData' }, caller: caller('https://cdn.collector.test/k.js') }, 9500);
  // page content leaving: the page's HTML, a screenshot without its data: prefix, and a session-replay event stream
  ev('network-request', { url: 'https://snap.collector.test/u', method: 'POST', has_post_data: true, post_data: '<!doctype html><html><head><title>Checkout</title></head><body>' + '<div class="row">sample</div>'.repeat(120) + '</body></html>', request_id: 'S1', resource_type: 'Fetch' }, 9800);
  ev('network-request', { url: 'https://snap.collector.test/i', method: 'POST', has_post_data: true, post_data: JSON.stringify({ shot: 'iVBORw0KGgo' + 'A'.repeat(9000) }), request_id: 'S2', resource_type: 'Fetch' }, 10100);
  ev('network-request', { url: 'https://rec.replay.test/batch', method: 'POST', has_post_data: true, post_data: JSON.stringify(Array.from({ length: 40 }, (_, i) => ({ type: 3, data: { source: i % 3 === 0 ? 1 : 2, positions: [{ x: i, y: i, id: 4, timeOffset: 0 }] }, timestamp: t0 + 10000 + i }))), request_id: 'S3', resource_type: 'Fetch' }, 10400);
  // a stored value sent over a WebRTC data channel (matched in memory; the message is not kept)
  const dc = ev('main-world-hook-event', { hook_event_name: 'webrtc-datachannel-traffic', hook_data: { direction: 'sent', label: 'sync', bytes: 48, count: 1, pc_id: 'PC1' } }, 10700);
  ev('stored-value-sent', { source_tab_id: 'TAB-1', value_kind: 'storage', store: 'localStorage', key: 'session_token', value_length: 40, value_sha256: '0123456789abcdef', page_host: 'shop.example', where: 'in a WebRTC data-channel message', url: 'webrtc-datachannel:sync', ref_event_id: dc.event_id, message_kept: false, channel_note: 'The message is not in the case: sample data.' }, 10701);
  // an Android package named in the page's text, and a request to a server whose certificate had expired
  ev('lure-text-detected', { families: ['android-package'], matches: [{ family: 'android-package', text: 'Get the tracker app: ShopTrack.apk' }] }, 10900);
  ev('certificate-error', { url: 'https://token.collector.test:7001/receive', error: 'net::ERR_CERT_DATE_INVALID', decision: 'rejected' }, 11200);
  E.sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc)); E.forEach((e, i) => { e.event_sequence = i + 1; });
  const manifest = { case_id: 'SAMPLE-SYNTHETIC', sample: true, sample_note: 'Every event is made up for practice. It is not a recording, it has no journal file and no seal, and its hosts (.example, .test, .invalid) do not exist.', original_url: m0.original_url, started_utc: m0.started_utc, acquisition: { status: 'sample' } };
  return { manifest, events: E };
}
module.exports = { baseTrace, buildSampleCase };

