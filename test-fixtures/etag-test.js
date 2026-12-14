'use strict';
const assert = require('node:assert');
const E = require('../lib/etag');

const httpDate = (ms) => new Date(ms).toUTCString();
const near = (iso, ms, tol = 1000) => assert.ok(Math.abs(Date.parse(iso) - ms) <= tol, `${iso} vs ${new Date(ms).toISOString()}`);

// Weak / quoting.
assert.deepEqual(E.parseEtag('W/"abc"'), { raw: 'W/"abc"', value: 'abc', weak: true, quoted: true, wellformed: true });
assert.equal(E.parseEtag('abc').wellformed, false);
assert.deepEqual(E.splitValidators('"a", W/"b" , "c"'), ['"a"', 'W/"b"', '"c"']);

// Apache 2.2 default page "It works!": 45 bytes, ETag size-mtime(µs), a widely published real response.
let r = E.analyze('"2d-432a5e4a73a80"', { lastModified: 'Mon, 11 Jun 2007 18:53:14 GMT', size: 45 });
assert.equal(r.best.format, 'Apache httpd (size-mtime)'); assert.equal(r.best.size, 45); assert.equal(r.best.confirmed, true);
near(r.best.modified_utc, Date.UTC(2007, 5, 11, 18, 53, 14));

// nginx welcome page: 612 bytes, ETag mtime(s)-size, both hex.
const ngMs = 0x5e8b2c1a * 1000;
r = E.analyze('"5e8b2c1a-264"', { lastModified: httpDate(ngMs), size: 612 });
assert.equal(r.best.format, 'nginx (mtime-size)'); assert.equal(r.best.size, 612); assert.equal(r.best.modified_utc, new Date(ngMs).toISOString());
// Same shape, gzipped by nginx: weak, Content-Length differs, Last-Modified still confirms.
r = E.analyze('W/"5e8b2c1a-264"', { lastModified: httpDate(ngMs), size: 380 });
assert.equal(r.weak, true); assert.equal(r.best.format, 'nginx (mtime-size)'); assert.equal(r.best.checks.last_modified, true);

// Apache inode-size-mtime with mod_deflate suffix.
const apMs = Date.UTC(2026, 9, 27, 9, 12, 0, 250);
const apTag = `"${(1234567).toString(16)}-${(8192).toString(16)}-${(BigInt(apMs) * 1000n).toString(16)}-gzip"`;
r = E.analyze(apTag, { lastModified: httpDate(apMs), size: 2100 });
assert.equal(r.best.format, 'Apache httpd (inode-size-mtime)'); assert.equal(r.best.size, 8192); assert.ok(r.best.notes.some((n) => /inode 1234567/.test(n))); assert.equal(r.best.confirmed, true);

// Express / send: W/"size-mtime(ms)" hex; nginx and Apache readings of the same digits are implausible or contradicted.
const exMs = Date.UTC(2025, 2, 3, 4, 5, 6, 789);
r = E.analyze(`W/"${(5000).toString(16)}-${exMs.toString(16)}"`, { lastModified: httpDate(exMs), size: 5000 });
assert.equal(r.best.format, 'Express / send (size-mtime)'); near(r.best.modified_utc, exMs);

// IIS: FILETIME bytes printed least-significant first with %x (zero nibbles dropped) then :changeNumber.
const iisMs = Date.UTC(2015, 2, 27, 10, 20, 30);
const ft = (BigInt(iisMs) + 11644473600000n) * 10000n;
const leBytes = []; for (let i = 0n; i < 8n; i++) leBytes.push(Number((ft >> (8n * i)) & 0xffn).toString(16));
r = E.analyze(`"${leBytes.join('')}:0"`, { lastModified: httpDate(iisMs) });
assert.equal(r.best.format, 'Microsoft IIS (FILETIME:change number)'); assert.equal(r.best.confirmed, true); near(r.best.modified_utc, iisMs);

// Azure Storage: 0x + .NET ticks.
const azMs = Date.UTC(2024, 0, 15, 8, 0, 0);
r = E.analyze(`"0x${((BigInt(azMs) + 62135596800000n) * 10000n).toString(16).toUpperCase()}"`, {});
assert.equal(r.best.format, 'Azure Storage (.NET ticks)'); near(r.best.modified_utc, azMs);

// Tomcat and Werkzeug decimal shapes.
r = E.analyze('W/"1024-1700000000000"', { size: 1024 }); assert.equal(r.best.format, 'Apache Tomcat (size-mtime ms)'); assert.equal(r.best.modified_utc, new Date(1700000000000).toISOString());
r = E.analyze('"1700000000.123-77-123456"', { size: 77 }); assert.equal(r.best.format, 'Werkzeug / Flask (mtime-size-adler32)');

// Content hashes.
assert.equal(E.analyze('"d41d8cd98f00b204e9800998ecf8427e"').best.kind, 'content-hash');
assert.match(E.analyze('"d41d8cd98f00b204e9800998ecf8427e-3"').best.format, /multipart/);

// Generic shapes: unconfirmed without Last-Modified, rejected when Last-Modified disagrees.
r = E.analyze('"1700000000"', {}); assert.equal(r.best.format, 'Unix seconds'); assert.equal(r.best.confirmed, false); assert.ok(r.best.notes.some((n) => /unconfirmed/.test(n)));
r = E.analyze('"1700000000"', { lastModified: 'Mon, 01 Jan 2024 00:00:00 GMT' }); assert.equal(r.best, null); assert.equal(r.kind, 'opaque');
// A size check that fails drops the reading.
r = E.analyze('"2d-432a5e4a73a80"', { lastModified: 'Tue, 01 Jan 2019 00:00:00 GMT', size: 999 }); assert.equal(r.best, null);
// Opaque tokens stay opaque, and describe() says so.
r = E.analyze('"q9Zr7Xk2pL0vWm4sTb8yNc3h"'); assert.equal(r.kind, 'opaque'); assert.match(E.describe(r), /opaque/);

// Case-level analysis.
const ev = (type, extra, ms) => ({ type, _ms: ms, tab_id: 'TAB-1', ...extra });
const now = Date.UTC(2026, 10, 5, 12, 0, 0);
const events = [
  ev('did-navigate', { url: 'https://phish.example/login' }, 0),
  ev('network-response', { url: 'https://phish.example/login', status: 200, mime_type: 'text/html', response_headers: { etag: `"${Math.floor((now - 3 * 3600e3) / 1000).toString(16)}-1f4"`, 'last-modified': httpDate(now - 3 * 3600e3), date: httpDate(now), 'content-length': '500' } }, 10),
  ev('network-response', { url: 'https://px.tracker.example/p.gif', status: 200, mime_type: 'image/gif', response_headers: { etag: '"q9Zr7Xk2pL0vWm4sTb8yNc3hJ5"', 'content-length': '43' } }, 20),
  ev('network-request', { url: 'https://px.tracker.example/p.gif', request_headers: { 'If-None-Match': '"q9Zr7Xk2pL0vWm4sTb8yNc3hJ5"' } }, 30),
  ev('network-request', { url: 'https://px.tracker.example/q.gif', request_headers: { 'if-none-match': 'W/"never-issued-here"' } }, 40)
];
const c = E.analyzeCase(events);
assert.equal(c.rows.length, 2); assert.equal(c.rows[0].format, 'nginx (mtime-size)'); assert.equal(c.rows[0].age_hours, 3);
assert.equal(c.revalidations.length, 2); assert.deepEqual(c.revalidations[0].unknown, []); assert.deepEqual(c.revalidations[1].unknown, ['W/"never-issued-here"']);
const ids = c.findings.map((f) => f.id).sort();
assert.deepEqual(ids, ['etag-fresh-file', 'etag-tracking-candidate', 'etag-unissued-validator']);
console.log(JSON.stringify({ ok: true, findings: ids }));
