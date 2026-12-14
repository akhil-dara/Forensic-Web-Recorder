// A page whose scripts reach a server with an expired, self-signed certificate (fetch POST, XHR, image) must not end the
// recorder: each certificate error is journaled as rejected, nothing reaches that server, and the case seals and verifies.
// Electron 45 ended the process (SIGSEGV) when the certificate-error callback ran inside the event for a script request.
// The key and certificate in test-fixtures/tls are a test-only pair for 127.0.0.1 that expired on 2021-01-01.
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path'); const http = require('http'); const https = require('https'); const zlib = require('zlib'); const { spawn } = require('child_process');
const electron = require('electron'); const { verifyCase } = require('../lib/case-verifier');
(async () => {
  const dir = path.join(__dirname, 'tls'); let tlsHits = 0;
  const tls = https.createServer({ key: fs.readFileSync(path.join(dir, 'expired-127.0.0.1-TEST-ONLY.key.pem')), cert: fs.readFileSync(path.join(dir, 'expired-127.0.0.1-TEST-ONLY.cert.pem')) }, (req, res) => { tlsHits += 1; res.end('ok'); });
  await new Promise((r) => tls.listen(0, '127.0.0.1', r)); const tp = tls.address().port; const base = 'https://127.0.0.1:' + tp;
  const page = http.createServer((req, res) => { res.setHeader('content-type', 'text/html'); res.end(`<!doctype html><title>TLS fixture</title><p>tls</p><script>setTimeout(function(){fetch('${base}/receive_token?x=1',{method:'POST',body:'{"t":"abc"}'}).catch(function(){});var x=new XMLHttpRequest();x.open('POST','${base}/x');x.send('a=1');new Image().src='${base}/p.png';},200)</script>`); });
  await new Promise((r) => page.listen(0, '127.0.0.1', r));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-tls-')); const env = Object.assign({}, process.env, { FWR_LURE: JSON.stringify({ id: 'tls-fixture', url: 'http://127.0.0.1:' + page.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '10000', FWR_CASE_ROOT: path.join(tmp, 'cases'), FWR_LURE_OUT: path.join(tmp, 'runs') });
  let out = ''; const child = spawn(electron, [path.join(__dirname, '..', 'tools', 'live-lure-run.js')], { env }); child.stdout.on('data', (d) => { out += d; }); let errOut = ''; child.stderr.on('data', (d) => { errOut += d; });
  const code = await new Promise((r) => child.on('exit', (c, sig) => r(sig || c))); tls.close(); page.close();
  assert.equal(code, 0, 'the recorder exits normally (it ended with ' + code + ')');
  const m = out.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'the run reports a case: ' + out.slice(-300)); const caseDir = path.join(tmp, 'cases', m[1]);
  const v = await verifyCase(caseDir); assert.equal(v.valid, true); assert.equal(v.sealed, true);
  const events = zlib.gunzipSync(fs.readFileSync(path.join(caseDir, 'events.ndjson.gz'))).toString().split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const ce = events.filter((e) => e.type === 'certificate-error'); const paths = ce.map((e) => new URL(e.url).pathname).sort();
  const toTls = events.filter((e) => String(e.url || '').startsWith(base)).map((e) => e.type + ' ' + new URL(e.url).pathname + (e.error ? ' ' + e.error : '') + (e.error_text ? ' ' + e.error_text : ''));
  assert.ok(['/p.png', '/receive_token', '/x'].every((p) => paths.includes(p)), 'each script request is journaled: ' + paths.join() + ' | events for that server: ' + toTls.join('; ') + ' | page title events: ' + events.filter((e) => e.type === 'page-title').length + ' | navigation: ' + events.filter((e) => /navigat|load-fail|did-fail/.test(e.type)).map((e) => e.type + ' ' + String(e.url || '').slice(0, 60) + (e.error_description || e.error_code || '')).join('; ') + ' | steps: ' + errOut.split('\n').filter((l) => /^lure:/.test(l)).join(' / '));
  assert.ok(ce.every((e) => e.decision === 'rejected' && /CERT_/.test(e.error)), JSON.stringify(ce.map((e) => [e.error, e.decision])));
  assert.equal(tlsHits, 0, 'no request reached the server with the expired certificate');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* Windows may hold a file briefly */ }
  console.log(JSON.stringify({ ok: true, test: 'tls certificate errors from scripts', errors: ce.length }));
})().catch((e) => { console.error(e); process.exit(1); });
