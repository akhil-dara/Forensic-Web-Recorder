'use strict';
// A recorded value may hold U+2028 or U+2029 (LINE and PARAGRAPH SEPARATOR): JSON allows them unescaped in strings, and a page
// title or a decoded body carried them in a real recording. A journal line ends only at "\n", so such an event is one line: the
// case verifies, every event reads back as written, and the hash chain holds. Also: a journal written before the writer escaped
// these characters (raw U+2028 in the line) still verifies, with the same hashes.
const assert = require('node:assert/strict'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const zlib = require('node:zlib');
const { CaseManager } = require('../lib/case-manager'); const { verifyCase } = require('../lib/case-verifier');
const LS = String.fromCharCode(0x2028); const PS = String.fromCharCode(0x2029); const SEP = new RegExp('[' + LS + PS + ']');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-u2028-'));
(async () => {
  try {
    const TEXT = 'product intelligence' + LS + 'system for teams' + PS + 'from across the company'; // made up
    const m = new CaseManager({ rootDir: root, profile: { id: 'test', label: 'test', viewport: { width: 800, height: 600 } }, mode: 'full', originalUrl: '' });
    m.addEvent('session-start', {}); m.addEvent('page-title', { title: TEXT }); m.addEvent('console', { text: ('x' + LS).repeat(300) }); m.addEvent('page-title', { title: 'after' });
    const done = await m.finish({ video_tracks: [], tabs: [], windows: [] }); const dir = done.caseDir || done.case_dir || path.join(root, m.caseId);
    const v = await verifyCase(dir); assert.equal(v.valid, true, JSON.stringify(v.issues)); assert.deepEqual(v.issues, []);
    const gz = path.join(dir, 'events.ndjson.gz'); const text = zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8');
    const lines = text.split('\n').filter(Boolean); const ev = lines.map((l) => JSON.parse(l)); assert.equal(ev.find((e) => e.type === 'page-title').title, TEXT, 'the value reads back as recorded');
    assert.ok(!SEP.test(text), 'the journal escapes U+2028 and U+2029, so readers that also end lines there see one line per event');
    // an older journal with the characters raw: same events, same hashes; it must verify too
    const raw = lines.map((l) => l.split('\\u2028').join(LS).split('\\u2029').join(PS)).join('\n') + '\n'; assert.ok(raw.includes(LS) && raw.includes(PS));
    fs.writeFileSync(gz, zlib.gzipSync(Buffer.from(raw, 'utf8')));
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')); const crypto = require('node:crypto');
    const art = (manifest.artifacts || []).find((a) => a.path === 'events.ndjson.gz'); if (art) { const b = fs.readFileSync(gz); art.sha256 = crypto.createHash('sha256').update(b).digest('hex'); art.size = b.length; if ('bytes' in art) art.bytes = b.length; fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2)); }
    const v2 = await verifyCase(dir); const chain = v2.issues.filter((i) => /JSON|sequence|chain|Event hash/.test(i)); assert.deepEqual(chain, [], 'raw separators: ' + JSON.stringify(v2.issues));
    console.log(JSON.stringify({ ok: true, test: 'journal lines with U+2028 and U+2029', events: ev.length }));
  } catch (e) { console.error(e); process.exitCode = 1; } finally { fs.rmSync(root, { recursive: true, force: true }); }
})();
