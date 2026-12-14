'use strict';
// HAR and SAZ exports: what HAR 1.2 readers and Fiddler need to show each session correctly.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { exportTraffic } = require('../lib/traffic-export');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-traffic-test-'));
  try {
    fs.mkdirSync(path.join(dir, 'artifacts'));
    const body = Buffer.from('<html>hello</html>');
    fs.writeFileSync(path.join(dir, 'artifacts', 'a.body'), body);
    fs.writeFileSync(path.join(dir, 'artifacts', 'empty.body'), Buffer.alloc(0));
    const base = { tab_id: 'TAB-1', target_session_id: null };
    const events = [
      // HTTP/2 page: CDP gives no Host header; the body was decoded from brotli.
      { ...base, type: 'network-request', request_id: 'r1', url: 'https://www.example.org/doc.pdf#page=2', method: 'GET', resource_type: 'Document', request_headers: { 'User-Agent': 'UA' }, timestamp_utc: '2026-11-13T10:00:00.000Z', timestamp_browser: 100.0 },
      { ...base, type: 'network-request-cookies', request_id: 'r1', extra_headers: { ':authority': 'www.example.org', ':method': 'GET', ':path': '/doc.pdf', ':scheme': 'https', cookie: 'a=1' } },
      { ...base, type: 'network-response', request_id: 'r1', status: 200, status_text: '', protocol: 'h2', mime_type: 'text/html', remote_ip: '[2606:4700::1]', remote_port: 443, response_headers: { 'content-type': 'text/html', 'content-encoding': 'br', 'content-length': '7' }, encoded_data_length: 120, timestamp_utc: '2026-11-13T10:00:00.300Z', timestamp_browser: 100.3,
        timing: { request_time: 100.0, dns_start: 1, dns_end: 11, connect_start: 11, connect_end: 61, ssl_start: 30, ssl_end: 61, send_start: 62, send_end: 63, receive_headers_end: 263 } },
      { ...base, type: 'network-complete', request_id: 'r1', encoded_data_length: 127, timestamp_browser: 100.5 },
      // HTTP/1.1 page with a reason phrase and chunked transfer.
      { ...base, type: 'network-request', request_id: 'r2', url: 'http://plain.example:8080/a?x=1', method: 'POST', request_headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, post_data: 'x=1', has_post_data: true, upload_body_status: 'captured-text', timestamp_utc: '2026-11-13T10:00:01.000Z', timestamp_browser: 101.0 },
      { ...base, type: 'network-response', request_id: 'r2', status: 404, status_text: 'Not Found', protocol: 'http/1.1', mime_type: 'text/html', remote_ip: '93.184.216.34', remote_port: 8080, response_headers: { 'Content-Type': 'text/html', 'Transfer-Encoding': 'chunked' }, timestamp_utc: '2026-11-13T10:00:01.100Z', timestamp_browser: 101.1 },
      // Captured body that is empty.
      { ...base, type: 'network-request', request_id: 'r3', url: 'https://beacon.example/e', method: 'POST', request_headers: {}, timestamp_utc: '2026-11-13T10:00:02.000Z' },
      { ...base, type: 'network-response', request_id: 'r3', status: 204, status_text: '', protocol: 'h2', response_headers: {}, encoded_data_length: 326, timestamp_utc: '2026-11-13T10:00:02.100Z' },
      // A binary body: the browser's text form is Latin-1, the exact bytes are journaled beside it and are what is exported.
      { ...base, type: 'network-request', request_id: 'rb', url: 'https://binary.example/up', method: 'POST', request_headers: { 'Content-Type': 'application/octet-stream' }, has_post_data: true, upload_body_status: 'captured-text', post_data: Buffer.from([0x00, 0xe9, 0xff, 0x41, 0x80]).toString('latin1'), post_data_base64: Buffer.from([0x00, 0xe9, 0xff, 0x41, 0x80]).toString('base64'), timestamp_utc: '2026-11-13T10:00:02.500Z' },
      { ...base, type: 'network-response', request_id: 'rb', status: 204, status_text: '', protocol: 'h2', response_headers: {}, encoded_data_length: 10, timestamp_utc: '2026-11-13T10:00:02.600Z' },
      // Failed request: never answered.
      { ...base, type: 'network-request', request_id: 'r4', url: 'https://blocked.example/x.js', method: 'GET', request_headers: {}, timestamp_utc: '2026-11-13T10:00:03.000Z' },
      { ...base, type: 'network-failed', request_id: 'r4', error_text: 'net::ERR_NAME_NOT_RESOLVED', canceled: false, cors_error: null, timestamp_utc: '2026-11-13T10:00:03.050Z' },
      // Redirect chain sharing one request id: a.example -> b.example. Each hop's extra info (cookies, Set-Cookie) belongs to that hop only.
      { ...base, type: 'network-request', request_id: 'rc', url: 'https://a.example/start', method: 'GET', request_headers: {}, timestamp_utc: '2026-11-13T10:00:06.000Z' },
      { ...base, type: 'network-request-cookies', request_id: 'rc', extra_headers: { ':authority': 'a.example', ':path': '/start', cookie: 'hopA=1' } },
      { ...base, type: 'network-response-cookies', request_id: 'rc', status_code: 302, set_cookie_lines: ['fromA=1; Path=/'], extra_headers: {} },
      { ...base, type: 'network-request', request_id: 'rc', url: 'https://b.example/landing', method: 'GET', request_headers: {}, redirect_response: { status: 302, status_text: 'Found', url: 'https://a.example/start', headers: { location: 'https://b.example/landing' }, protocol: 'h2', remote_ip: '192.0.2.1', remote_port: 443 }, timestamp_utc: '2026-11-13T10:00:06.100Z' },
      { ...base, type: 'network-request-cookies', request_id: 'rc', extra_headers: { ':authority': 'b.example', ':path': '/landing', cookie: 'hopB=2' } },
      { ...base, type: 'network-response-cookies', request_id: 'rc', status_code: 200, set_cookie_lines: ['fromB=2; Path=/'], extra_headers: {} },
      { ...base, type: 'network-response', request_id: 'rc', status: 200, status_text: '', protocol: 'h2', remote_ip: '192.0.2.2', remote_port: 443, response_headers: { 'content-type': 'text/html' }, timestamp_utc: '2026-11-13T10:00:06.200Z' },
      // Out-of-process frame: the response and its body were recorded, the request event was not (it started before recording attached).
      { tab_id: 'TAB-1', target_session_id: 'S-IFRAME', type: 'network-response', request_id: 'orphan', url: 'https://ads.example/pixel.gif', status: 200, status_text: 'OK', protocol: 'h2', mime_type: 'image/gif', response_headers: { 'content-type': 'image/gif' }, timestamp_utc: '2026-11-13T10:00:07.000Z' },
      // Worker script: requested by the page (page session), answered in the worker's own session. One request.
      { tab_id: 'TAB-1', target_session_id: null, type: 'network-request', request_id: 'handoff', url: 'https://w.example/worker.js', method: 'GET', request_headers: { 'Accept': '*/*' }, resource_type: 'Script', timestamp_utc: '2026-11-13T10:00:08.000Z' },
      { tab_id: 'TAB-1', target_session_id: 'S-WORKER', type: 'network-response', request_id: 'handoff', url: 'https://w.example/worker.js', status: 200, status_text: 'OK', protocol: 'h2', mime_type: 'text/javascript', response_headers: { 'content-type': 'text/javascript' }, timestamp_utc: '2026-11-13T10:00:08.100Z' },
      // WebSocket: handshake, a text frame each way and a binary frame.
      { ...base, type: 'websocket-open', request_id: 'w1', url: 'wss://chat.example/socket', timestamp_utc: '2026-11-13T10:00:04.000Z' },
      { ...base, type: 'websocket-handshake-request', request_id: 'w1', headers: { 'Upgrade': 'websocket', 'Sec-WebSocket-Version': '13' }, timestamp_utc: '2026-11-13T10:00:04.010Z' },
      { ...base, type: 'websocket-handshake-response', request_id: 'w1', status: 101, headers: { 'Upgrade': 'websocket', 'Connection': 'Upgrade' }, timestamp_utc: '2026-11-13T10:00:04.050Z' },
      { ...base, type: 'websocket-frame-sent', request_id: 'w1', event_id: 'F1', opcode: 1, mask: true, payload: 'hello', payload_length: 5, timestamp_utc: '2026-11-13T10:00:04.100Z' },
      { ...base, type: 'websocket-frame-received', request_id: 'w1', event_id: 'F2', opcode: 1, mask: false, payload: 'x'.repeat(300), payload_length: 300, timestamp_utc: '2026-11-13T10:00:04.200Z' },
      { ...base, type: 'websocket-frame-received', request_id: 'w1', event_id: 'F3', opcode: 2, mask: false, payload: Buffer.from([1, 2, 3]).toString('base64'), payload_length: 4, timestamp_utc: '2026-11-13T10:00:04.300Z' },
      { ...base, type: 'websocket-closed', request_id: 'w1', timestamp_utc: '2026-11-13T10:00:05.000Z' }
    ];
    const artifacts = [
      { kind: 'response-body', tab_id: 'TAB-1', target_session_id: null, request_id: 'r1', path: 'artifacts/a.body', size: body.length, sha256: 'x' },
      { kind: 'response-body', tab_id: 'TAB-1', target_session_id: null, request_id: 'r3', path: 'artifacts/empty.body', size: 0, sha256: 'e' },
      { kind: 'response-body', tab_id: 'TAB-1', target_session_id: 'S-IFRAME', request_id: 'orphan', path: 'artifacts/a.body', size: body.length, sha256: 'x' },
      { kind: 'response-body', tab_id: 'TAB-1', target_session_id: 'S-WORKER', request_id: 'handoff', path: 'artifacts/a.body', size: body.length, sha256: 'x' }
    ];
    await exportTraffic({ caseDir: dir, caseId: 'CASE-T', events, artifacts });

    // ---- HAR
    const har = JSON.parse(fs.readFileSync(path.join(dir, 'traffic.har'), 'utf8')).log;
    assert.equal(har.creator.version, require('../package.json').version, 'creator version is the app version');
    const by = (u) => har.entries.find((e) => e.request.url.startsWith(u));
    const e1 = by('https://www.example.org/'); const e2 = by('http://plain.example'); const e3 = by('https://beacon.example'); const e4 = by('https://blocked.example');
    assert.ok(e4, 'failed request is in the HAR');
    assert.equal(e4.response.status, 0); assert.equal(e4.response._error, 'net::ERR_NAME_NOT_RESOLVED'); assert.equal(e4.response.httpVersion, ''); assert.equal(e4.request.httpVersion, '');
    assert.equal(e1.response.httpVersion, 'http/2.0'); assert.equal(e1.request.httpVersion, 'http/2.0'); assert.equal(e2.response.httpVersion, 'http/1.1'); assert.equal(e1._resourceType, 'document');
    assert.equal(e2.response.statusText, 'Not Found');
    assert.equal(e1.serverIPAddress, '2606:4700::1');
    for (const e of har.entries) { for (const k of ['send', 'wait', 'receive']) assert.ok(e.timings[k] >= 0, `${k} >= 0 for ${e.request.url}`); assert.ok(e.time >= 0, 'time >= 0'); }
    assert.equal(e1.timings.dns, 10); assert.equal(e1.timings.connect, 50); assert.equal(e1.timings.ssl, 31); assert.equal(e1.timings.send, 1); assert.equal(e1.timings.wait, 200); assert.equal(e1.timings.receive, 237);
    assert.equal(e1.time, e1.timings.blocked + 10 + 50 + 1 + 200 + 237);
    assert.equal(e3.response.content.size, 0, 'an empty captured body has size 0');
    { const eb = by('https://binary.example'); assert.equal(eb.request.bodySize, 5, 'a binary body counts its bytes, not its text form as UTF-8'); assert.equal(Buffer.from(eb.request.postData._bytesBase64, 'base64').toString('hex'), '00e9ff4180', 'the exact bytes are in the HAR'); }
    assert.equal(Buffer.from(e1.response.content.text, 'base64').toString(), '<html>hello</html>');

    // ---- SAZ
    const zip = new AdmZip(path.join(dir, 'traffic.saz'));
    const read = (n) => zip.readFile(n).toString('latin1');
    const sessions = zip.getEntries().map((x) => x.entryName).filter((n) => /^raw\/\d+_c\.txt$/.test(n)).map((n) => n.slice(4, -6));
    const find = (u) => sessions.find((id) => read(`raw/${id}_c.txt`).split('\r\n')[0].includes(u));
    const s1 = find('www.example.org'); const s2 = find('plain.example'); const s4 = find('blocked.example');
    { const cb = zip.readFile(`raw/${find('binary.example')}_c.txt`); const sep = cb.indexOf('\r\n\r\n'); assert.equal(cb.subarray(sep + 4).toString('hex'), '00e9ff4180', 'the SAZ request holds the bytes that were sent'); }
    const c1 = read(`raw/${s1}_c.txt`).split('\r\n');
    assert.equal(c1[0], 'GET https://www.example.org/doc.pdf HTTP/1.1', 'absolute URL without the fragment');
    assert.ok(c1.includes('Host: www.example.org'), 'Host header added');
    assert.ok(!c1.some((l) => l.startsWith(':')), 'no HTTP/2 pseudo-headers');
    assert.ok(c1.includes('cookie: a=1'), 'cookie kept');
    assert.ok(read(`raw/${s2}_c.txt`).startsWith('POST http://plain.example:8080/a?x=1 HTTP/1.1\r\nHost: plain.example:8080\r\n'));
    const r1 = zip.readFile(`raw/${s1}_s.txt`); const at = r1.indexOf('\r\n\r\n'); const h1 = r1.subarray(0, at).toString('latin1').split('\r\n');
    assert.equal(h1[0], 'HTTP/1.1 200 OK');
    assert.ok(!h1.some((l) => /^content-encoding:/i.test(l)), 'Content-Encoding removed: the stored body is decoded');
    assert.ok(h1.includes('X-FWR-Original-Content-Encoding: br'), 'original encoding kept under a marked name');
    assert.ok(h1.includes(`Content-Length: ${body.length}`), 'Content-Length matches the stored body');
    assert.ok(h1.includes('X-FWR-Original-Content-Length: 7'));
    assert.equal(r1.subarray(at + 4).toString(), '<html>hello</html>');
    const h2 = read(`raw/${s2}_s.txt`).split('\r\n');
    assert.equal(h2[0], 'HTTP/1.1 404 Not Found');
    assert.ok(s4, 'failed request is a session');
    assert.ok(!zip.getEntry(`raw/${s4}_s.txt`), 'a request that was never answered has no invented response');
    assert.match(read(`raw/${s4}_m.xml`), /net::ERR_NAME_NOT_RESOLVED/);
    const ws = find('wss://chat.example') || sessions.find((id) => read(`raw/${id}_c.txt`).startsWith('GET https://chat.example/socket'));
    assert.ok(ws, 'WebSocket session present');
    assert.ok(read(`raw/${ws}_c.txt`).startsWith('GET https://chat.example/socket HTTP/1.1\r\nHost: chat.example\r\n'), 'handshake uses the absolute https URL, as Fiddler writes it');
    assert.match(read(`raw/${ws}_m.xml`), /BitFlags="40001"/, 'WebSocket + HTTPS session flags');
    const w = zip.readFile(`raw/${ws}_w.txt`);
    assert.ok(w.subarray(0, 2).equals(Buffer.from('\r\n')), 'frame file starts with a blank line');
    const t = w.toString('latin1');
    assert.ok(t.includes('Request-Length: 7\r\nID: 1\r\nBitFlags: 0\r\nDoneRead: '), 'client frame header');
    const f1 = w.indexOf('\r\n\r\n', 2) + 4; assert.deepEqual([...w.subarray(f1, f1 + 7)], [0x81, 5, ...Buffer.from('hello')], 'text frame bytes');
    assert.ok(t.includes('Response-Length: 304\r\nID: 2'), '300-byte payload uses the 16-bit length form');
    const f3 = w.lastIndexOf('\r\n\r\n') + 4; assert.deepEqual([...w.subarray(f3, f3 + 5)], [0x82, 3, 1, 2, 3], 'binary frame bytes'); assert.ok(w.subarray(w.length - 2).equals(Buffer.from('\r\n')));
    assert.ok(zip.getEntry(`fwr/${ws}_websocket-log.txt`), 'readable frame log kept');
    if (process.env.FWR_KEEP_EXPORT) { fs.copyFileSync(path.join(dir, 'traffic.saz'), process.env.FWR_KEEP_EXPORT); }
    const hopA = har.entries.find((e) => e.request.url === 'https://a.example/start'); const hopB = har.entries.find((e) => e.request.url === 'https://b.example/landing');
    assert.deepEqual(hopA.request.cookies.map((c) => c.name), ['hopA'], 'first hop keeps its own Cookie');
    assert.deepEqual(hopB.request.cookies.map((c) => c.name), ['hopB'], 'second hop keeps its own Cookie');
    assert.deepEqual(hopA.response.cookies.map((c) => c.name), ['fromA'], 'Set-Cookie of the redirect stays on the redirect');
    assert.deepEqual(hopB.response.cookies.map((c) => c.name), ['fromB']);
    assert.equal(hopA.response.status, 302); assert.equal(hopA.response.statusText, 'Found'); assert.equal(hopA.response.httpVersion, 'http/2.0'); assert.equal(hopA.serverIPAddress, '192.0.2.1'); assert.equal(hopA.response.redirectURL, 'https://b.example/landing');
    const sa = find('https://a.example/start'); const sb = find('https://b.example/landing');
    assert.ok(read(`raw/${sa}_c.txt`).includes('\r\nHost: a.example\r\n') && read(`raw/${sa}_c.txt`).includes('cookie: hopA=1'), 'SAZ first hop: own Host and Cookie');
    assert.ok(read(`raw/${sb}_c.txt`).includes('\r\nHost: b.example\r\n') && !read(`raw/${sb}_c.txt`).includes('hopA'), 'SAZ second hop: own Host, no first-hop cookie');
    assert.ok(read(`raw/${sa}_s.txt`).startsWith('HTTP/1.1 302 Found\r\n') && read(`raw/${sa}_s.txt`).includes('fromA=1') && !read(`raw/${sa}_s.txt`).includes('fromB'), 'SAZ redirect response: its own Set-Cookie');
    const orphan = har.entries.find((e) => e.request.url === 'https://ads.example/pixel.gif');
    assert.ok(orphan, 'a response without a journaled request is still in the HAR');
    assert.equal(orphan.request.method, '', 'the method was not recorded, so none is invented');
    assert.ok(orphan._fwr.requestNotJournaled, 'marked as such');
    assert.equal(Buffer.from(orphan.response.content.text, 'base64').toString(), '<html>hello</html>', 'its body is kept');
    assert.ok(!find('https://ads.example/pixel.gif'), 'not a Fiddler session (Fiddler needs a real request line)');
    const meta = JSON.parse(zip.readFile('FWR-traffic-metadata.json').toString('utf8'));
    assert.equal(meta.responses_without_request.length, 1); assert.equal(meta.responses_without_request[0].url, 'https://ads.example/pixel.gif');
    const handoff = har.entries.filter((e) => e.request.url === 'https://w.example/worker.js');
    assert.equal(handoff.length, 1, 'request in the page session and response in the worker session make one entry');
    assert.equal(handoff[0].request.method, 'GET'); assert.equal(handoff[0].response.status, 200); assert.ok(handoff[0].response.content.text, 'with its body');
    assert.equal(handoff[0]._fwr.responseSessionId, 'S-WORKER', 'the session that delivered the response is kept');
    assert.ok(find('https://w.example/worker.js') && zip.getEntry(`raw/${find('https://w.example/worker.js')}_s.txt`), 'one SAZ session with a response');
    console.log('traffic-export-test: ok');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
})().catch((error) => { console.error(error); process.exit(1); });
