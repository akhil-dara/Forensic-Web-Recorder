'use strict';
// Evidence integrity of the HAR and SAZ exports in the cases an independent review found: cookie records only exist for hops that
// carried cookies, failures after a response, request ids reused without a redirect, server answers seen only in extra info,
// multi-valued headers and WebSocket handshakes that were not observed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { exportTraffic } = require('../lib/traffic-export');

const t0 = Date.parse('2026-11-13T10:00:00.000Z'); const at = (ms) => new Date(t0 + ms).toISOString();
const tab = { tab_id: 'TAB-1', target_session_id: null };
async function run(events, artifacts = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-hops-test-'));
  try {
    fs.mkdirSync(path.join(dir, 'artifacts'));
    await exportTraffic({ caseDir: dir, caseId: 'CASE-T', events, artifacts });
    const har = JSON.parse(fs.readFileSync(path.join(dir, 'traffic.har'), 'utf8')).log;
    const zip = new AdmZip(path.join(dir, 'traffic.saz'));
    const sessions = zip.getEntries().map((x) => x.entryName).filter((n) => /^raw\/\d+_c\.txt$/.test(n)).map((n) => n.slice(4, -6));
    const read = (n) => { const b = zip.readFile(n); return b ? b.toString('latin1') : null; };
    const saz = (url) => { const id = sessions.find((s) => read(`raw/${s}_c.txt`).split('\r\n')[0].includes(` ${url} `)); return id ? { c: read(`raw/${id}_c.txt`), s: read(`raw/${id}_s.txt`), m: read(`raw/${id}_m.xml`) } : null; };
    const meta = JSON.parse(zip.readFile('FWR-traffic-metadata.json').toString('utf8'));
    return { har, saz, meta, entries: (url) => har.entries.filter((e) => e.request.url === url) };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const names = (cookies) => cookies.map((c) => c.name).sort();

(async () => {
  // 1. ad -> trk -> land; only the trk hop set a cookie, so only it has a response cookie record (status 302, Location to land).
  {
    const r = await run([
      { ...tab, type: 'network-request', request_id: 'c1', url: 'https://ad.example/c', method: 'GET', request_headers: {}, timestamp_utc: at(0) },
      { ...tab, type: 'network-request', request_id: 'c1', url: 'https://trk.example/t', method: 'GET', request_headers: {}, redirect_response: { status: 302, url: 'https://ad.example/c', headers: { location: 'https://trk.example/t' } }, timestamp_utc: at(10) },
      { ...tab, type: 'network-response-cookies', request_id: 'c1', status_code: 302, set_cookie_lines: ['trk=1; Path=/'], extra_headers: { location: 'https://land.example/' }, timestamp_utc: at(15) },
      { ...tab, type: 'network-request', request_id: 'c1', url: 'https://land.example/', method: 'GET', request_headers: {}, redirect_response: { status: 302, url: 'https://trk.example/t', headers: { location: 'https://land.example/' } }, timestamp_utc: at(20) },
      { ...tab, type: 'network-response', request_id: 'c1', url: 'https://land.example/', status: 200, response_headers: {}, timestamp_utc: at(30) }
    ]);
    assert.deepEqual(names(r.entries('https://ad.example/c')[0].response.cookies), [], 'the first redirect set no cookie');
    assert.deepEqual(names(r.entries('https://trk.example/t')[0].response.cookies), ['trk'], 'the tracker hop set the cookie');
    assert.deepEqual(names(r.entries('https://land.example/')[0].response.cookies), []);
    assert.ok(!r.saz('https://ad.example/c').s.includes('trk=1') && r.saz('https://trk.example/t').s.includes('trk=1'), 'SAZ: Set-Cookie on the tracker hop only');
  }
  // 2. http -> https; the cookie went only on the https hop. Its record arrives before its request event (ExtraInfo can come first).
  {
    const r = await run([
      { ...tab, type: 'network-request', request_id: 'c2', url: 'http://x.example/', method: 'GET', request_headers: {}, timestamp_utc: at(0) },
      { ...tab, type: 'network-request-cookies', request_id: 'c2', extra_headers: { ':authority': 'x.example', ':path': '/', ':scheme': 'https', cookie: 'secret=1' }, timestamp_utc: at(9) },
      { ...tab, type: 'network-request', request_id: 'c2', url: 'https://x.example/', method: 'GET', request_headers: {}, redirect_response: { status: 307, url: 'http://x.example/', headers: { location: 'https://x.example/' } }, timestamp_utc: at(10) },
      { ...tab, type: 'network-response', request_id: 'c2', url: 'https://x.example/', status: 200, response_headers: {}, timestamp_utc: at(20) }
    ]);
    assert.deepEqual(names(r.entries('http://x.example/')[0].request.cookies), [], 'no cookie on the plain-http hop');
    assert.deepEqual(names(r.entries('https://x.example/')[0].request.cookies), ['secret'], 'the cookie belongs to the https hop');
    assert.ok(!r.saz('http://x.example/').c.includes('secret=1'), 'SAZ: no cookie on the http request');
  }
  // 3. A failure after the response (connection reset while the body was arriving).
  {
    const r = await run([
      { ...tab, type: 'network-request', request_id: 'c3', url: 'https://reset.example/big', method: 'GET', request_headers: {}, timestamp_utc: at(0) },
      { ...tab, type: 'network-response', request_id: 'c3', url: 'https://reset.example/big', status: 200, status_text: 'OK', response_headers: {}, timestamp_utc: at(10) },
      { ...tab, type: 'network-failed', request_id: 'c3', error_text: 'net::ERR_CONNECTION_RESET', canceled: false, timestamp_utc: at(20) }
    ]);
    const e = r.entries('https://reset.example/big')[0];
    assert.equal(e.response.status, 200); assert.equal(e.response._error, 'net::ERR_CONNECTION_RESET', 'HAR keeps the failure after the response');
    assert.match(r.saz('https://reset.example/big').m, /x-fwr-failed" V="net::ERR_CONNECTION_RESET/, 'SAZ keeps it too');
  }
  // 4. A request id reused without a redirect response: the earlier request is kept, unanswered, and the response goes to the last one only.
  {
    const r = await run([
      { ...tab, type: 'network-request', request_id: 'c4', url: 'https://a.example/1', method: 'POST', request_headers: {}, timestamp_utc: at(0) },
      { ...tab, type: 'network-request', request_id: 'c4', url: 'https://a.example/2', method: 'GET', request_headers: {}, timestamp_utc: at(10) },
      { ...tab, type: 'network-response', request_id: 'c4', url: 'https://a.example/2', status: 200, response_headers: {}, timestamp_utc: at(20) }
    ]);
    const first = r.entries('https://a.example/1'); const second = r.entries('https://a.example/2');
    assert.equal(first.length, 1, 'the earlier request is in the HAR'); assert.equal(first[0].response.status, 0, 'and was not given the later response');
    assert.ok(first[0]._fwr.superseded, 'marked as followed by another request with the same id');
    assert.equal(second.length, 1); assert.equal(second[0].response.status, 200);
    assert.ok(r.saz('https://a.example/1') && !r.saz('https://a.example/1').s, 'SAZ: earlier request kept without a response file');
  }
  // 5. The server answered (seen only in the response extra info) but Chromium blocked the response: the answer is not dropped.
  {
    const r = await run([
      { ...tab, type: 'network-request', request_id: 'c5', url: 'https://orb.example/x', method: 'GET', request_headers: {}, timestamp_utc: at(0) },
      { ...tab, type: 'network-response-cookies', request_id: 'c5', status_code: 403, set_cookie_lines: ['blk=1'], extra_headers: { server: 'orb' }, timestamp_utc: at(10) },
      { ...tab, type: 'network-failed', request_id: 'c5', error_text: 'net::ERR_BLOCKED_BY_RESPONSE', timestamp_utc: at(11) }
    ]);
    const e = r.entries('https://orb.example/x')[0];
    assert.equal(e.response.status, 0, 'no response event, so no status is claimed for the response');
    assert.equal(e._fwr.serverAnswerSeenInExtraInfo.status_code, 403, 'but the server answer from the extra info is kept');
    assert.deepEqual(e._fwr.serverAnswerSeenInExtraInfo.set_cookie_lines, ['blk=1']);
    assert.match(r.saz('https://orb.example/x').m, /x-fwr-server-answer-extra-info" V="403/);
  }
  // 6. Multi-valued headers (CDP joins them with a line feed) become one header line per value.
  {
    const r = await run([
      { ...tab, type: 'network-request', request_id: 'c6', url: 'https://mv.example/', method: 'GET', request_headers: {}, timestamp_utc: at(0) },
      { ...tab, type: 'network-response', request_id: 'c6', url: 'https://mv.example/', status: 200, response_headers: { vary: 'Accept\nOrigin' }, timestamp_utc: at(10) }
    ]);
    const head = r.saz('https://mv.example/').s.split('\r\n\r\n')[0];
    assert.ok(!/[^\r]\n/.test(head), 'no bare line feed inside a SAZ header block');
    assert.ok(head.includes('\r\nvary: Accept\r\n') && head.includes('\r\nvary: Origin'), 'one line per value');
    assert.deepEqual(r.entries('https://mv.example/')[0].response.headers.filter((h) => h.name === 'vary').map((h) => h.value), ['Accept', 'Origin'], 'HAR: one header object per value, as Chrome writes');
  }
  // 7. A WebSocket whose handshake was not observed gets no invented handshake; a refused handshake keeps its real reason.
  {
    const r = await run([
      { ...tab, type: 'websocket-open', request_id: 'w1', url: 'wss://nohs.example/s', timestamp_utc: at(0) },
      { ...tab, type: 'websocket-frame-received', request_id: 'w1', event_id: 'F1', opcode: 1, payload: 'hi', payload_length: 2, timestamp_utc: at(10) },
      { ...tab, type: 'websocket-open', request_id: 'w2', url: 'wss://refused.example/s', timestamp_utc: at(20) },
      { ...tab, type: 'websocket-handshake-request', request_id: 'w2', headers: { Upgrade: 'websocket' }, timestamp_utc: at(21) },
      { ...tab, type: 'websocket-handshake-response', request_id: 'w2', status: 403, headers: { server: 'x' }, timestamp_utc: at(22) }
    ]);
    const a = r.saz('https://nohs.example/s');
    assert.ok(a && !a.s, 'no response file when the handshake answer was not observed');
    assert.ok(!/Upgrade|Connection/i.test(a.c.split('\r\n').slice(1).join('\n')), 'no invented handshake headers');
    assert.match(a.m, /x-fwr-handshake" V="not observed/);
    assert.ok(r.saz('https://refused.example/s').s.startsWith('HTTP/1.1 403 Forbidden\r\n'), 'real reason phrase for the status');
  }
  // 8. A cookie record that fits no hop is reported, not attached somewhere and not silently dropped; an unreadable request body has bodySize -1.
  {
    const r = await run([
      { ...tab, type: 'network-request', request_id: 'c8', url: 'https://one.example/', method: 'POST', has_post_data: true, upload_body_status: 'not-retrievable', request_headers: {}, timestamp_utc: at(0) },
      { ...tab, type: 'network-request-cookies', request_id: 'c8', extra_headers: { ':authority': 'other.example', ':path': '/', cookie: 'z=1' }, timestamp_utc: at(5) },
      { ...tab, type: 'network-response', request_id: 'c8', url: 'https://one.example/', status: 200, response_headers: {}, timestamp_utc: at(10) }
    ]);
    const e = r.entries('https://one.example/')[0];
    assert.deepEqual(names(e.request.cookies), [], 'a record for another host is not attached');
    assert.equal(r.har._fwrUnassignedExtraInfo.length, 1, 'HAR lists the record it could not place'); assert.equal(r.meta.unassigned_extra_info.length, 1, 'and so does the SAZ');
    assert.equal(e.request.bodySize, -1, 'a request body that existed but could not be read has bodySize -1');
  }
  // 9. An HTTP/1.1 record (Host header, no scheme) that fits both the http and the https hop is reported, not given to either.
  {
    const r = await run([
      { ...tab, type: 'network-request', request_id: 'c9', url: 'http://y.example/', method: 'GET', request_headers: {}, timestamp_utc: at(0) },
      { ...tab, type: 'network-request-cookies', request_id: 'c9', extra_headers: { Host: 'y.example', Cookie: 'which=1' }, timestamp_utc: at(9) },
      { ...tab, type: 'network-request', request_id: 'c9', url: 'https://y.example/', method: 'GET', request_headers: {}, redirect_response: { status: 307, url: 'http://y.example/', headers: { location: 'https://y.example/' } }, timestamp_utc: at(10) },
      { ...tab, type: 'network-response', request_id: 'c9', url: 'https://y.example/', status: 200, response_headers: {}, timestamp_utc: at(20) }
    ]);
    assert.deepEqual(names(r.entries('http://y.example/')[0].request.cookies), []); assert.deepEqual(names(r.entries('https://y.example/')[0].request.cookies), [], 'not guessed');
    assert.equal(r.har._fwrUnassignedExtraInfo.length, 1); assert.match(r.har._fwrUnassignedExtraInfo[0].reason, /two hops/);
  }
  // 10. Cookies sent and set in a WebSocket's opening handshake belong to the WebSocket entry, not to the unassigned list.
  {
    const r = await run([
      { ...tab, type: 'websocket-open', request_id: 'w9', url: 'wss://chat.example/s', timestamp_utc: at(0) },
      { ...tab, type: 'websocket-handshake-request', request_id: 'w9', headers: { Upgrade: 'websocket' }, timestamp_utc: at(1) },
      { ...tab, type: 'network-request-cookies', request_id: 'w9', extra_headers: { Host: 'chat.example', Cookie: 'sess=1' }, timestamp_utc: at(2) },
      { ...tab, type: 'websocket-handshake-response', request_id: 'w9', status: 101, headers: { Upgrade: 'websocket' }, timestamp_utc: at(3) },
      { ...tab, type: 'network-response-cookies', request_id: 'w9', status_code: 101, set_cookie_lines: ['ws=2; Path=/'], extra_headers: {}, timestamp_utc: at(4) }
    ]);
    const ws = r.har.entries.find((e) => e._resourceType === 'websocket' && e.request.url === 'wss://chat.example/s');
    assert.deepEqual(names(ws.request.cookies), ['sess'], 'handshake Cookie on the WebSocket entry');
    assert.deepEqual(names(ws.response.cookies), ['ws'], 'handshake Set-Cookie on the WebSocket entry');
    assert.equal(r.har._fwrUnassignedExtraInfo.length, 0, 'nothing left unassigned');
    const s = r.saz('https://chat.example/s'); assert.ok(s.c.includes('Cookie: sess=1') && s.s.includes('ws=2'), 'SAZ handshake carries them too');
  }
  console.log('traffic-export-hops-test: ok');
})().catch((error) => { console.error(error); process.exit(1); });
