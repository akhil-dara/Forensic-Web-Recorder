'use strict';
// Also covers the grouping of repeated observations and the Cloudflare and event-stream rules added with it.
// WebRTC ICE candidates must reach the peer-connection record, both as journaled now and as older cases hold them.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../lib/case-model');

let seq = 0;
const hook = (name, data, ms) => ({ type: 'main-world-hook-event', hook_event_name: name, hook_data: data, tab_id: 'TAB-1', origin: 'https://rtc.example', page_url: 'https://rtc.example/', timestamp_utc: new Date(Date.UTC(2026, 0, 1, 0, 0, 0, ms)).toISOString(), monotonic_ms: ms, event_sequence: ++seq, event_id: `E${seq}` });
const events = [
  { type: 'session-start', timestamp_utc: '2026-01-01T00:00:00.000Z', monotonic_ms: 0, event_sequence: ++seq, event_id: 'E0' },
  hook('webrtc-peer-connection', { capability: 'webrtc', pc_id: 'PC-1', ice_servers: [{ urls: ['stun:stun.example:3478'], has_credential: false }], turn: false }, 10),
  // as journaled now
  hook('webrtc-ice-candidate', { capability: 'webrtc', pc_id: 'PC-1', side: 'local', foundation: '1', component: 1, protocol: 'udp', priority: 1, address: '198.51.100.7', port: 50000, candidate_type: 'srflx', mdns: false }, 20),
  // as older cases hold it: the candidate's type took the place of the event name
  hook('host', { capability: 'webrtc', pc_id: 'PC-1', side: 'local', foundation: '2', component: 1, protocol: 'udp', priority: 2, address: 'abcd.local', port: 50001, mdns: true }, 30),
  hook('relay', { capability: 'webrtc', pc_id: 'PC-1', side: 'local', foundation: '3', component: 1, protocol: 'udp', priority: 3, address: '203.0.113.9', port: 3478, mdns: false }, 40)
];
const model = M.buildCaseModel({ manifest: { case_id: 'CASE-T' }, events, artifacts: [] });
const ind = M.extractIndicators(model, events);
const pcs = ind.channels.webrtc;
assert.equal(pcs.length, 1, 'one peer connection');
assert.deepEqual(pcs[0].candidates.map((c) => c.type), ['srflx', 'host', 'relay'], 'all three candidates are attached, each with its type');
assert.equal(pcs[0].candidates[0].address, '198.51.100.7');
assert.equal(pcs[0].relay_candidates, 1);

// The page hook must not let a field of the data replace the event name.
const hooks = fs.readFileSync(path.join(__dirname, '..', 'app', 'page-hooks.js'), 'utf8');
assert.ok(hooks.includes('candidate_type:m[7]'), 'the candidate type is journaled as candidate_type');
assert.ok(/data,data&&data\.type!==undefined\?\{data_type:data\.type\}:\{\},\{type:type,nonce:NONCE\}/.test(hooks), 'the event name is applied last');
console.log(JSON.stringify({ ok: true, candidates: pcs[0].candidates.length }));

// ---- repeated observations are one row each, with every event still attached ----
{
  const ev = []; let seq = 0; const at = (o) => { seq += 1; ev.push(Object.assign({ event_id: 'E' + seq, event_sequence: seq, monotonic_ms: seq * 10, timestamp_utc: new Date(1794386700000 + seq * 10).toISOString(), tab_id: 'TAB-1' }, o)); };
  at({ type: 'page-navigation', frame_id: 'MAIN', url: 'https://site.example/', target_type: 'page' });
  at({ type: 'network-request', request_id: 'r0', frame_id: 'MAIN', resource_type: 'Document', url: 'https://landing.example/', redirect_response: { url: 'https://site.example/go', status: 302 } });
  for (let n = 0; n < 4; n += 1) at({ type: 'network-request', request_id: 'img' + n, frame_id: 'MAIN', resource_type: 'Image', url: 'https://b.example/p?' + n, redirect_response: { url: 'https://a.example/sync?' + n, status: 302 } });
  at({ type: 'network-request', request_id: 'fr', frame_id: 'CHILD', resource_type: 'Document', url: 'https://c.example/f', redirect_response: { url: 'https://a.example/frame', status: 302 } });
  for (let n = 0; n < 3; n += 1) at({ type: 'main-world-hook-event', hook_event_name: 'sendBeacon-attempt', url: 'https://collect.example/c?n=' + n, data_size: 100 });
  at({ type: 'network-request', request_id: 'sse1', url: 'https://site.example/stream', resource_type: 'EventSource' });
  at({ type: 'eventsource-message', request_id: 'sse1', event_name: 'message', data: 'one', data_length: 3 });
  at({ type: 'network-request', request_id: 'sse2', url: 'https://site.example/stream', resource_type: 'EventSource' });
  at({ type: 'eventsource-message', request_id: 'sse2', event_name: 'message', data: 'two', data_length: 3 });
  at({ type: 'lure-text-detected', page_url: 'https://site.example/', families: ['fake-cloudflare'], matches: [{ family: 'fake-cloudflare', text: 'Ray ID: 0123456789abcdef' }] });
  const model = M.buildCaseModel({ manifest: { case_id: 'CASE-G' }, events: ev, artifacts: [] });
  const obs = model.observations || M.deriveObservations(model, ev);
  const redirects = obs.filter((o) => o.id === 'cross-origin-redirect');
  assert.equal(redirects.length, 2, 'one row for the page redirect and one for the loaded resources');
  assert.ok(redirects.some((o) => o.weight === 'notable' && /site\.example . landing\.example/.test(o.title)), 'the page redirect keeps its own row');
  const grouped = redirects.find((o) => o.weight === 'info'); assert.ok(/^5 redirects of loaded resources crossed origins \(2 host pairs\)/.test(grouped.title), grouped.title);
  assert.equal(grouped.event_indexes.length, 5, 'every grouped redirect stays attached as evidence');
  const beacons = obs.filter((o) => o.id === 'send-beacon'); assert.equal(beacons.length, 1); assert.ok(/used 3 times/.test(beacons[0].title)); assert.equal(beacons[0].event_indexes.length, 3);
  const cf = obs.find((o) => /cloudflare/.test(o.id)); assert.equal(cf.id, 'fake-cloudflare-page'); assert.ok(/no request to Cloudflare/.test(cf.title), cf.title); assert.ok(!/look-alike|imitates/.test(cf.title + cf.detail), 'no verdict wording');
  at({ type: 'network-request', request_id: 'cf1', url: 'https://challenges.cloudflare.com/turnstile/v0/api.js' });
  const model2 = M.buildCaseModel({ manifest: { case_id: 'CASE-G' }, events: ev, artifacts: [] });
  const cf2 = (model2.observations || M.deriveObservations(model2, ev)).find((o) => /cloudflare/.test(o.id)); assert.equal(cf2.id, 'cloudflare-challenge-page'); assert.equal(cf2.weight, 'info');
  const streams = M.deriveSockets(model, ev); assert.equal(streams.length, 1, 'reconnects to one address are one event stream'); assert.equal(streams[0].url, 'https://site.example/stream'); assert.equal(streams[0].requests, 2); assert.equal(streams[0].frames.length, 2);
}
console.log('grouping ok');

// ---- a session that starts on a blank tab, with typing, a tab opened by page code and a popup window ----
{
  const { renderCaseReport } = require('../lib/case-report');
  const ev = []; let seq = 0; const at = (o) => { seq += 1; ev.push(Object.assign({ event_id: 'E' + seq, event_sequence: seq, monotonic_ms: seq * 100, timestamp_utc: new Date(1794386700000 + seq * 100).toISOString() }, o)); };
  at({ type: 'session-start', original_url: '' });
  at({ type: 'tab-created', tab_id: 'TAB-A', disposition: 'initial', url: 'about:blank' });
  at({ type: 'analyst-address-navigation', tab_id: 'TAB-A', url: 'https://one.example/' });
  at({ type: 'analyst-navigation', tab_id: 'TAB-A', url: 'https://one.example/' });
  at({ type: 'did-navigate', tab_id: 'TAB-A', url: 'https://one.example/', http_response_code: 200 });
  at({ type: 'input', tab_id: 'TAB-A', page_url: 'https://one.example/', field: { name: 'q', type: 'text', value: 'he', value_length: 2 }, target: { accessible_name: 'Search' } });
  at({ type: 'input', tab_id: 'TAB-A', page_url: 'https://one.example/', field: { name: 'q', type: 'text', value: 'hello', value_length: 5 }, target: { accessible_name: 'Search' } });
  at({ type: 'input', tab_id: 'TAB-A', page_url: 'https://one.example/', field: { name: 'pw', type: 'password', value_length: 9, sensitive: true }, target: { accessible_name: 'Password' } });
  at({ type: 'main-world-hook-event', hook_event_name: 'window-open-call', tab_id: 'TAB-A', url: 'https://two.example/', caller: [{ fn: 'openIt', url: 'https://one.example/app.js', line: 12, col: 3 }] });
  at({ type: 'page-window-open', tab_id: 'TAB-A', url: 'https://two.example/', user_gesture: false });
  at({ type: 'tab-created', tab_id: 'TAB-B', opener_tab_id: 'TAB-A', disposition: 'new-window', url: 'https://two.example/' });
  at({ type: 'did-navigate', tab_id: 'TAB-B', url: 'https://two.example/', http_response_code: 200 });
  at({ type: 'tab-activated', tab_id: 'TAB-A', page_url: 'https://one.example/' });
  at({ type: 'tab-closed', tab_id: 'TAB-B', page_url: 'https://two.example/', close_reason: 'analyst' });
  const html = renderCaseReport({ case_id: 'CASE-B', original_url: '', mode: 'full' }, ev, [], {});
  const text = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const want of ['Session started on a blank tab', '2 sites opened, in order', 'The first address the analyst opened was hxxp', 'Analyst typed in a field', '\u201chello\u201d in \u201cSearch\u201d', '9 characters in \u201cPassword\u201d', 'A page opened a popup window', 'as a separate popup window', 'window.open with no click or key press before it', 'Called by function openIt in hxxps://one[.]example/app.js, line 12, column 3', 'Analyst switched tab', 'Analyst closed a tab', 'closed by the analyst']) assert.ok(text.includes(want), 'report says: ' + want);
  assert.equal((text.match(/Analyst opened an address/g) || []).length, 1, 'an address typed once is one step');
  assert.ok(!text.includes('\u201che\u201d'), 'typing in one field is one step with the final text');
}
console.log('blank-start report ok');

// ---- one tab, several pages: each page keeps its own title and the redirect that led to it ----
{
  const { renderCaseReport } = require('../lib/case-report');
  const ev = []; let seq = 0; const at = (o) => { seq += 1; ev.push(Object.assign({ event_id: 'E' + seq, event_sequence: seq, monotonic_ms: seq * 1000, timestamp_utc: new Date(1794386700000 + seq * 1000).toISOString(), tab_id: 'TAB-A' }, o)); };
  at({ type: 'session-start', original_url: '', tab_id: undefined });
  at({ type: 'tab-created', disposition: 'initial', url: 'about:blank' });
  at({ type: 'analyst-navigation', url: 'https://slow.example/' });
  at({ type: 'network-failed', error_text: 'net::ERR_ABORTED' });
  at({ type: 'analyst-navigation', url: 'http://short.example/x' });
  at({ type: 'did-redirect-navigation', url: 'https://landing.example/a', is_main_frame: true });
  at({ type: 'did-navigate', url: 'https://landing.example/a', http_response_code: 200 });
  at({ type: 'page-title', title: 'First title' });
  at({ type: 'page-title', title: 'Second title' });
  at({ type: 'analyst-navigation', url: 'https://other.example/' });
  at({ type: 'did-navigate', url: 'https://other.example/', http_response_code: 200 });
  at({ type: 'page-title', title: 'Other page' });
  const model = M.buildCaseModel({ manifest: { case_id: 'CASE-P' }, events: ev, artifacts: [] });
  const pages = model.tabs['TAB-A'].pages;
  assert.equal(pages.length, 2); assert.deepEqual(pages[0].titles, ['First title', 'Second title']); assert.deepEqual(pages[0].redirected_from, ['http://short.example/x']); assert.deepEqual(pages[1].titles, ['Other page']); assert.equal(model.tabs['TAB-A'].title, 'Other page');
  const text = renderCaseReport({ case_id: 'CASE-P', original_url: '', mode: 'full' }, ev, [], {}).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const want of ['Pages, in order', 'titled \u201cFirst title\u201d, then \u201cSecond title\u201d', 'reached by redirect from hxxp://short[.]example/x', 'the last title of 2 pages', 'Page loaded after a redirect', 'Address did not load', 'hxxps://slow[.]example/ gave no page in the 2.0 s before the analyst opened the next address in that tab. The request ended with net::ERR_ABORTED']) assert.ok(text.includes(want), 'report says: ' + want);
}
console.log('tab pages ok');

// ---- how a page was reached: the analyst, a script on the previous page, or a request that never became a page ----
{
  const { renderCaseReport } = require('../lib/case-report');
  const ev = []; let seq = 0; const at = (o) => { seq += 1; ev.push(Object.assign({ event_id: 'E' + seq, event_sequence: seq, monotonic_ms: seq * 1000, timestamp_utc: new Date(1794386700000 + seq * 1000).toISOString(), tab_id: 'TAB-A' }, o)); };
  at({ type: 'session-start', original_url: '', tab_id: undefined });
  at({ type: 'tab-created', disposition: 'initial', url: 'about:blank' });
  at({ type: 'analyst-navigation', url: 'https://hop.example/?https://dest.example/' });
  at({ type: 'page-navigation', frame_id: 'F1', url: 'https://hop.example/?https://dest.example/' });
  at({ type: 'did-navigate', url: 'https://hop.example/?https://dest.example/', http_response_code: 200 });
  at({ type: 'frame-requested-navigation', frame_id: 'F1', url: 'https://dest.example/', reason: 'scriptInitiated', disposition: 'currentTab' });
  at({ type: 'did-navigate', url: 'https://dest.example/', http_response_code: 200 });
  at({ type: 'frame-requested-navigation', frame_id: 'F1', url: 'https://never.example/', reason: 'metaTagRefresh', disposition: 'currentTab' });
  at({ type: 'analyst-navigation', url: 'https://last.example/' });
  at({ type: 'did-navigate', url: 'https://last.example/', http_response_code: 200 });
  const model = M.buildCaseModel({ manifest: { case_id: 'CASE-H' }, events: ev, artifacts: [] });
  const t = model.tabs['TAB-A'];
  assert.deepEqual(t.pages.map((p) => p.how.kind), ['analyst', 'scriptInitiated', 'analyst']);
  assert.equal(t.pages[1].how.from_url, 'https://hop.example/?https://dest.example/');
  assert.equal(t.unfinished.length, 1); assert.equal(t.unfinished[0].url, 'https://never.example/');
  const text = renderCaseReport({ case_id: 'CASE-H', original_url: '', mode: 'full' }, ev, [], {}).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const want of ['a script on the previous page sent the tab here (hxxps://hop[.]example/?hxxps://dest[.]example/)', 'Page asked to send the tab elsewhere', 'asked to go to hxxps://never[.]example/ by a refresh tag. No page had loaded from there when the analyst opened the next address', 'opened by the analyst']) assert.ok(text.includes(want), 'report says: ' + want);
  assert.ok(!/\?https:\/\/dest\.example/.test(text), 'an address inside a query is defanged');
}
console.log('how reached ok');

// ---- defanging is a choice for a custom copy; the default stays defanged ----
{
  const { renderCaseReport } = require('../lib/case-report');
  const ev = [{ event_id: 'E1', event_sequence: 1, monotonic_ms: 0, timestamp_utc: '2026-11-11T00:00:00.000Z', type: 'session-start', original_url: 'https://site.example/a?next=https://other.example/b' }, { event_id: 'E2', event_sequence: 2, monotonic_ms: 500, timestamp_utc: '2026-11-11T00:00:00.500Z', type: 'did-navigate', tab_id: 'T1', url: 'https://site.example/a?next=https://other.example/b', http_response_code: 200 }];
  const man = { case_id: 'CASE-DF', original_url: 'https://site.example/a?next=https://other.example/b', mode: 'full' };
  const plain = (h) => h.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '');
  const sealed = plain(renderCaseReport(man, ev, [], {}));
  assert.ok(sealed.includes('hxxps://site[.]example/a?next=hxxps://other[.]example/b') && !sealed.includes('https://site.example'), 'the default report is defanged');
  const asRecorded = plain(renderCaseReport(man, ev, [], { custom: { defang: false } }));
  assert.ok(asRecorded.includes('https://site.example/a?next=https://other.example/b') && !asRecorded.includes('hxxp') && !asRecorded.includes('[.]'), 'a copy can carry addresses as recorded');
  assert.ok(asRecorded.includes('not defanged'), 'and says so');
  assert.ok(plain(renderCaseReport(man, ev, [], { custom: {} })).includes('hxxps://site[.]example'), 'the choice does not leak into the next report');
}
console.log('defang choice ok');

// ---- leaving a PDF by one of its links, going back, and the links read from a kept PDF ----
{
  const fsx = require('node:fs'); const osx = require('node:os'); const pathx = require('node:path');
  const { renderCaseReport } = require('../lib/case-report');
  const dir = fsx.mkdtempSync(pathx.join(osx.tmpdir(), 'fwr-pdflinks-')); fsx.mkdirSync(pathx.join(dir, 'artifacts'));
  const pdf = ['%PDF-1.7', '1 0 obj << /Type /Annot /Subtype /Link /A << /S /URI /URI (https://dest.example/info) >> >> endobj', '2 0 obj << /A << /URI (https://other.example/a' + String.fromCharCode(92) + '(1' + String.fromCharCode(92) + ')) >> >> endobj', ''].join(String.fromCharCode(10));
  fsx.writeFileSync(pathx.join(dir, 'artifacts', 'doc.download'), pdf);
  const ev = []; let seq = 0; const at = (o) => { seq += 1; ev.push(Object.assign({ event_id: 'E' + seq, event_sequence: seq, monotonic_ms: seq * 1000, timestamp_utc: new Date(1794386700000 + seq * 1000).toISOString(), tab_id: 'TAB-A' }, o)); };
  at({ type: 'session-start', original_url: 'https://docs.example/paper.pdf', tab_id: undefined });
  at({ type: 'analyst-navigation', url: 'https://docs.example/paper.pdf' });
  at({ type: 'page-navigation', frame_id: 'F1', url: 'https://docs.example/paper.pdf' });
  at({ type: 'did-navigate', url: 'https://docs.example/paper.pdf', http_response_code: 200 });
  at({ type: 'response-body-unavailable', reason: 'pdf-drawn-by-built-in-viewer' });
  at({ type: 'network-request', request_id: 'R9', frame_id: 'F1', resource_type: 'Document', url: 'https://dest.example/info/', redirect_response: { url: 'https://dest.example/info', status: 301 } });
  at({ type: 'did-redirect-navigation', url: 'https://dest.example/info/', is_main_frame: true });
  at({ type: 'did-navigate', url: 'https://dest.example/info/', http_response_code: 200 });
  at({ type: 'analyst-history-navigation', direction: 'back' });
  at({ type: 'did-navigate', url: 'https://docs.example/paper.pdf', http_response_code: 200 });
  at({ type: 'download-complete', filename: 'paper.pdf', artifact_id: 'A1', artifact_status: 'captured', size: 200, sha256: 'ab'.repeat(32) });
  const model = M.buildCaseModel({ manifest: { case_id: 'CASE-PDF' }, events: ev, artifacts: [] });
  const pages = model.tabs['TAB-A'].pages;
  assert.deepEqual(pages.map((p) => p.how.kind), ['analyst', 'from-pdf', 'history-back']); assert.equal(pages[0].pdf, true); assert.deepEqual(pages[1].redirected_from, ['https://dest.example/info']);
  const html = renderCaseReport({ case_id: 'CASE-PDF', original_url: 'https://docs.example/paper.pdf', mode: 'full' }, ev, [{ artifact_id: 'A1', kind: 'download', name: 'paper.pdf', path: 'artifacts/doc.download', mime: 'application/pdf', size: 200 }], { caseDir: dir });
  const text = html.split('<style').map((part, n) => (n ? part.slice(part.indexOf('</style>') + 8) : part)).join('').replace(/<[^>]+>/g, ' ').split(/\s+/).join(' ');
  for (const want of ['the tab moved here from a PDF shown in the built-in viewer', 'redirected from hxxps://dest[.]example/info', 'Analyst went back', 'the analyst went back', 'Links inside paper.pdf', '2 addresses read from the link annotations', 'hxxps://other[.]example/a(1)', 'hxxps://dest[.]example/info is one of these links', 'a PDF shown in the built-in viewer']) assert.ok(text.includes(want), 'report says: ' + want);
  assert.equal((text.match(/Page loaded/g) || []).length, 3, 'coming back to an address already seen is still a step');
  fsx.rmSync(dir, { recursive: true, force: true });
}
console.log('pdf links ok');

// ---- the same file delivered under two names: one hash, said plainly ----
{
  const { renderCaseReport } = require('../lib/case-report');
  const sha = 'cd'.repeat(32);
  const mk = (n, o) => Object.assign({ event_id: 'E' + n, event_sequence: n, monotonic_ms: n * 1000, timestamp_utc: new Date(1794386700000 + n * 1000).toISOString(), tab_id: 'T1' }, o);
  const ev = [mk(1, { type: 'session-start', original_url: 'https://files.example/', tab_id: undefined }), mk(2, { type: 'download-complete', filename: 'invoice.pdf', artifact_id: 'A1', artifact_status: 'captured', size: 10, sha256: sha }), mk(3, { type: 'download-complete', filename: 'update.exe', artifact_id: 'A2', artifact_status: 'captured', size: 10, sha256: sha }), mk(4, { type: 'download-complete', filename: 'other.bin', artifact_id: 'A3', artifact_status: 'captured', size: 5, sha256: 'ef'.repeat(32) })];
  const arts = [{ artifact_id: 'A1', kind: 'download', name: 'invoice.pdf', path: 'artifacts/' + sha + '.download', sha256: sha, size: 10 }, { artifact_id: 'A2', kind: 'download', name: 'update.exe', path: 'artifacts/' + sha + '.download', sha256: sha, size: 10 }, { artifact_id: 'A3', kind: 'download', name: 'other.bin', path: 'artifacts/x.download', sha256: 'ef'.repeat(32), size: 5 }];
  const html = renderCaseReport({ case_id: 'CASE-TWIN', original_url: 'https://files.example/', mode: 'full' }, ev, arts, {});
  const text = html.split('<style').map((part, n) => (n ? part.slice(part.indexOf('</style>') + 8) : part)).join('').replace(/<[^>]+>/g, ' ').split(/[ \t\r\n]+/).join(' ');
  assert.ok(text.includes('same content as \u201cinvoice.pdf\u201d') && text.includes('only the name differs. One copy is kept.'), 'the second name points at the first');
  assert.ok(text.includes('delivered once more with identical content'), 'the first row says it came again');
  assert.equal((text.match(/same content as/g) || []).length, 1, 'a file with another hash is not marked');
}
console.log('same file two names ok');

// ---- data flows: a value the page had, found again in a later request ----
{
  const ev = []; let seq = 0; const at = (o) => { seq += 1; ev.push(Object.assign({ event_id: 'E' + seq, event_sequence: seq, monotonic_ms: seq * 100, timestamp_utc: new Date(1794386700000 + seq * 100).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/' }, o)); };
  at({ type: 'analyst-navigation', url: 'https://shop.example/#victim@corp.example' });
  at({ type: 'input', field: { name: 'q', type: 'text', value: 'blue' }, target: { accessible_name: 'Search' } });
  at({ type: 'input', field: { name: 'q', type: 'text', value: 'blue shoes' }, target: { accessible_name: 'Search' } });
  at({ type: 'input', field: { name: 'pw', type: 'password', sensitive: true, value_length: 12 }, target: { accessible_name: 'Password' } });
  at({ type: 'network-request', request_id: 'r1', method: 'GET', url: 'https://shop.example/search?q=blue' });
  at({ type: 'network-request', request_id: 'r2', method: 'GET', url: 'https://shop.example/search?q=blue%20shoes' });
  at({ type: 'network-request', request_id: 'r3', method: 'POST', url: 'https://tracker.example/collect', post_data: JSON.stringify({ term: 'blue shoes', id: 7 }) });
  at({ type: 'network-request', request_id: 'r4', method: 'POST', url: 'https://collector.example/c', post_data: 'u=' + Buffer.from('victim@corp.example').toString('base64') });
  at({ type: 'network-request', request_id: 'r5', method: 'GET', url: 'https://cdn.example/app.js' });
  const model = M.buildCaseModel({ manifest: { case_id: 'CASE-F' }, events: ev, artifacts: [] });
  const d = M.deriveDataFlows(model, ev);
  const line = (r) => [r.source.kind, r.source.value, r.host, r.where, r.encoding, r.same_site].join(' | ');
  const lines = d.flows.map(line);
  assert.ok(lines.includes('typed | blue shoes | shop.example | in the address | URL-encoded | true'), lines.join('\n'));
  assert.ok(lines.includes('typed | blue shoes | tracker.example | in the request body | as written | false'), lines.join('\n'));
  assert.ok(lines.includes('fragment | victim@corp.example | collector.example | in the request body | base64 | false'), lines.join('\n'));
  assert.equal(d.flows.filter((r) => r.source.kind === 'typed' && r.host === 'shop.example').length, 1, 'letter-by-letter typing is one row, with the longest text');
  assert.ok(!d.flows.some((r) => r.host === 'cdn.example'), 'a request that carries none of the values is not listed');
  assert.ok(!JSON.stringify(d).includes('Password'), 'a field marked sensitive is never tracked');
}
console.log('data flows ok');
