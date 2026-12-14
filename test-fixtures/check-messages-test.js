'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// The kinds of messages a frame sends a page are counted, so that what an embedded bot check told the page can be read
// from the journal. Seen on 9 Dec 2026: a kit page showed only a Cloudflare check; over five minutes the check sent the page
// thousands of messages, the journal kept five samples of each group, and whether the check ever handed the page a token could not
// be told (nor could it in a case where a person had passed the check).
// Pages (loopback, made up): http://127.0.0.1:<port>/ holds a frame from http://localhost:<port>/frame, which posts to its parent
// one message named init, forty named food, and, when asked to, one named complete that carries a token field. The messages have
// the shape of such a check's (a source name and an event name); the frame is not a bot check and nothing is pressed.
// Expected: the journaled message events carry a tally by kind ("source:event") that holds all forty-two, and a count of messages
// with a token field: 1 in the first run, absent in the second. The token's text is not what is counted. Every case verifies.
const assert = require('node:assert'); const http = require('node:http'); const { spawn } = require('node:child_process');
const fs = require('node:fs'); const path = require('node:path'); const zlib = require('node:zlib');
const { verifyCase } = require('../lib/case-verifier');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');
let port = 0;
const page = (pass) => '<!doctype html><html><head><title>A page with a frame</title></head><body><p>Please wait.</p><iframe src="http://localhost:' + port + '/frame' + (pass ? '?pass=1' : '') + '" width="300" height="80"></iframe></body></html>';
const frame = (pass) => '<!doctype html><html><body><script>\nvar say = function (o) { o.source = "made-up-check"; o.widgetId = "t1"; parent.postMessage(o, "*"); };\nsay({ event: "init", mode: "managed" });\nvar n = 0; var t = setInterval(function () { n += 1; say({ event: "food", seq: n }); if (n >= 40) { clearInterval(t); ' + (pass ? 'say({ event: "complete", token: "' + 'T'.repeat(48) + '" });' : '') + ' } }, 20);\n</script></body></html>';
const srv = http.createServer((q, s) => { s.setHeader('content-type', 'text/html; charset=utf-8'); const u = new URL(q.url, 'http://x'); if (u.pathname === '/frame') return s.end(frame(u.searchParams.get('pass') === '1')); s.end(page(u.searchParams.get('pass') === '1')); });
function runOnce(id, url) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, FWR_LURE: JSON.stringify({ id: id, url: url }), FWR_LURE_NO_CLICK: '1', FWR_LURE_DOWNLOADS: 'block', FWR_LURE_LOAD_MS: '6000' }; delete env.FWR_LURE_STEPS; delete env.FWR_LURE_STEP_DIR; delete env.FWR_LURE_TYPE;
    const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
    const timer = setTimeout(() => { child.kill(); }, 240000);
    child.on('exit', async (code) => {
      clearTimeout(timer);
      try {
        assert.equal(code, 0, id + ': the recorder run ended normally:\n' + log.slice(-2000)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, id + ': a case was written');
        const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const ev = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map(JSON.parse);
        const v = await verifyCase(dir); assert.equal(v.valid, true, id + ': the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 600));
        resolve(ev.filter((e) => e.type === 'main-world-hook-event' && e.hook_event_name === 'cross-context-message' && e.hook_data && e.hook_data.direction === 'received' && e.hook_data.origin === 'http://localhost:' + port));
      } catch (e) { reject(e); }
    });
  });
}
const tally = (msgs) => { const k = {}; let tokens = 0; let single = 0; msgs.forEach((e) => { const d = e.hook_data; if (d.coalesced) { Object.keys(d.kinds || {}).forEach((n) => { k[n] = Math.max(k[n] || 0, d.kinds[n]); }); tokens = Math.max(tokens, d.tokens || 0); } else if (d.kind) single += 1; }); return { kinds: k, tokens: tokens, single: single }; };
srv.listen(0, async () => {
  port = srv.address().port; const base = 'http://127.0.0.1:' + port + '/';
  try {
    const a = await runOnce('check-messages-pass', base + '?pass=1'); const ta = tally(a);
    assert.ok(a.length >= 6 && ta.single >= 5, 'pass: the first messages are journaled one by one, each with its kind: ' + JSON.stringify(a.slice(0, 6).map((e) => [e.hook_data.coalesced, e.hook_data.kind])));
    assert.deepStrictEqual(ta.kinds, { 'made-up-check:init': 1, 'made-up-check:food': 40, 'made-up-check:complete': 1 }, 'pass: every message is in the tally by kind: ' + JSON.stringify(ta)); assert.equal(ta.tokens, 1, 'pass: one message carried a token field');
    const b = await runOnce('check-messages-none', base); const tb = tally(b);
    assert.deepStrictEqual(tb.kinds, { 'made-up-check:init': 1, 'made-up-check:food': 40 }, 'none: ' + JSON.stringify(tb)); assert.equal(tb.tokens, 0, 'none: no message carried a token field');
    assert.ok(!b.some((e) => 'tokens' in e.hook_data || e.hook_data.token_field), 'none: the token fields are absent, not zero');
    srv.close(); console.log(JSON.stringify({ ok: true, test: 'the kinds of messages a frame sends a page are counted, and those with a token field', pass: ta, none: tb }));
  } catch (e) { srv.close(); console.error(e && e.stack || e); process.exit(1); }
});
