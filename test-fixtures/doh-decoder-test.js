'use strict';
// DNS over HTTPS: the decoder (JSON and wire forms), the lookups derived from a journal, and how the report tells them.
const assert = require('node:assert');
const D = require('../lib/protocol-decoders/doh');
const M = require('../lib/case-model');
const { renderCaseReport } = require('../lib/case-report');

// ---- wire form: a query and an answer built by hand (header, question, one A record using a name pointer)
const name = (n) => { const out = []; n.split('.').forEach((p) => { out.push(p.length); for (const ch of p) out.push(ch.charCodeAt(0)); }); out.push(0); return out; };
const query = [0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0].concat(name('c2.example'), [0, 1, 0, 1]);
const answer = [0, 0, 0x81, 0x80, 0, 1, 0, 2, 0, 0, 0, 0].concat(name('c2.example'), [0, 1, 0, 1],
  [0xc0, 12, 0, 5, 0, 1, 0, 0, 0, 60, 0, name('edge.example').length], name('edge.example'), // CNAME edge.example
  [0xc0, 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 203, 0, 113, 7]);
const q = D.decodeWire(query); assert.deepEqual(q.questions, [{ name: 'c2.example', type: 'A' }]); assert.equal(q.is_response, false);
const a = D.decodeWire(Buffer.from(answer)); assert.equal(a.rcode, 'NOERROR'); assert.equal(a.is_response, true);
assert.deepEqual(a.answers.map((x) => x.type + ' ' + x.data), ['CNAME edge.example', 'A 203.0.113.7']); assert.equal(a.answers[1].ttl, 60);
assert.equal(D.decodeWire([1, 2, 3]), null, 'too short is not a DNS message');
assert.equal(D.decodeWire(Buffer.from('<html><body>not dns</body></html>')), null, 'a web page is not a DNS message');

// ---- JSON form, including a quoted TXT record and a name that does not exist
const j = D.decodeJson(JSON.stringify({ Status: 0, Question: [{ name: 'cfg.example.', type: 16 }], Answer: [{ name: 'cfg.example.', type: 16, TTL: 30, data: '"run=1;host=203.0.113.9"' }] }));
assert.deepEqual(j.questions, [{ name: 'cfg.example', type: 'TXT' }]); assert.equal(j.answers[0].data, 'run=1;host=203.0.113.9');
assert.equal(D.decodeJson(JSON.stringify({ Status: 3, Question: [{ name: 'gone.example', type: 1 }] })).rcode, 'NXDOMAIN');
assert.equal(D.decodeJson('{"hello":"world"}'), null, 'other JSON is not a DNS answer');

// ---- the question as the address alone tells it
const b64 = Buffer.from(query).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
assert.deepEqual(D.questionFromUrl('https://r.example/dns-query?dns=' + b64).questions, [{ name: 'c2.example', type: 'A' }]);
assert.deepEqual(D.questionFromUrl('https://r.example/resolve?name=x.example&type=AAAA').questions, [{ name: 'x.example', type: 'AAAA' }]);
assert.equal(D.questionFromUrl('https://r.example/dns-query'), null);
assert.ok(D.isDoh('https://r.example/anything', 'application/dns-message', {})); assert.ok(D.isDoh('https://r.example/x', '', { Accept: 'application/dns-json' })); assert.ok(!D.isDoh('https://site.example/page?name=1', 'text/html', {}));

// ---- a journal: a script resolves a name, then contacts the address that came back
const ev = []; let seq = 0; const at = (o) => { seq += 1; ev.push(Object.assign({ event_id: 'E' + seq, event_sequence: seq, monotonic_ms: seq * 100, timestamp_utc: new Date(1794386700000 + seq * 100).toISOString(), tab_id: 'TAB-1' }, o)); };
at({ type: 'session-start', original_url: 'https://lure.example/', tab_id: undefined });
at({ type: 'did-navigate', url: 'https://lure.example/', http_response_code: 200 });
at({ type: 'network-request', request_id: 'R1', method: 'OPTIONS', url: 'https://r.example/dns-query' });
at({ type: 'network-request', request_id: 'R2', method: 'POST', url: 'https://r.example/dns-query', request_headers: { 'content-type': 'application/dns-message' }, initiator: { stack: { callFrames: [{ functionName: 'findServer', url: 'https://lure.example/app.js', lineNumber: 41 }] } } });
at({ type: 'dns-over-https-answer', request_id: 'R2', url: 'https://r.example/dns-query', resolver: 'r.example', form: 'wire', rcode: 'NOERROR', questions: a.questions, answers: a.answers });
at({ type: 'network-request', request_id: 'R3', method: 'POST', url: 'http://203.0.113.7/gate' });
at({ type: 'network-request', request_id: 'R4', method: 'GET', url: 'https://r.example/resolve?name=unanswered.example&type=TXT' });
const model = M.buildCaseModel({ manifest: { case_id: 'CASE-DOH' }, events: ev, artifacts: [] });
const lookups = M.deriveDoh(model, ev);
assert.equal(lookups.length, 2, 'the preflight is not a lookup');
assert.deepEqual(lookups[0].questions, [{ name: 'c2.example', type: 'A' }]); assert.equal(lookups[0].caller.fn, 'findServer'); assert.equal(lookups[0].caller.line, 42);
assert.deepEqual(lookups[0].contacts.map((c) => c.host + '|' + c.why + '|' + c.count), ['203.0.113.7|an address in the answer|1']);
assert.equal(lookups[1].answered, false); assert.deepEqual(lookups[1].questions, [{ name: 'unanswered.example', type: 'TXT' }]);
const obs = M.deriveObservations(model, ev).filter((o) => o.id === 'doh-resolver-used');
assert.equal(obs.length, 1, 'one row per resolver'); assert.ok(/resolved 2 names over HTTPS through r\.example/.test(obs[0].title), obs[0].title);
assert.ok(/c2\.example A . CNAME edge\.example, 203\.0\.113\.7/.test(obs[0].detail), obs[0].detail); assert.ok(/Afterwards the page contacted 203\.0\.113\.7 \(an address in the answer, 1 request\)/.test(obs[0].detail)); assert.ok(/unanswered\.example TXT . answer not held/.test(obs[0].detail));
const text = renderCaseReport({ case_id: 'CASE-DOH', original_url: 'https://lure.example/', mode: 'full' }, ev, [], {}).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
for (const want of ['Names resolved over HTTPS', 'c2[.]example A', 'asked of r[.]example', 'DNS message (POST)', 'by function findServer in hxxps://lure[.]example/app.js, line 42', 'CNAME edge[.]example', 'A 203[.]0[.]113[.]7', 'an address in the answer', 'the answer was not held']) assert.ok(text.includes(want), 'report says: ' + want);
console.log(JSON.stringify({ ok: true, lookups: lookups.length }));
