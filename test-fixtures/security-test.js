'use strict';
// Guards added by the security review. Each check names the thing a hostile page or a tampered case must not be able to do.
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { inside, insideOrNull } = require('../lib/safe-path');
const doh = require('../lib/protocol-decoders/doh');
const { renderCaseReport } = require('../lib/case-report');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-security-'));
try {
  // ---- a manifest path cannot leave the case folder
  const caseDir = path.join(root, 'CASE'); fs.mkdirSync(path.join(caseDir, 'artifacts'), { recursive: true });
  fs.writeFileSync(path.join(root, 'outside.txt'), 'secret'); fs.writeFileSync(path.join(caseDir, 'artifacts', 'ok.bin'), 'x');
  assert.equal(inside(caseDir, 'artifacts/ok.bin'), path.join(caseDir, 'artifacts', 'ok.bin'));
  for (const bad of ['../outside.txt', '..\\outside.txt', 'artifacts/../../outside.txt', path.join(root, 'outside.txt'), 'C:\\Windows\\win.ini', '/etc/passwd', '', 'a\0b']) assert.throws(() => inside(caseDir, bad), /case/i, `refused: ${JSON.stringify(bad)}`);
  // On Linux and macOS a backslash is an ordinary character in a file name, so "..\\outside.txt" was one name inside the case there and
  // was not refused (the platform tests on GitHub failed here), while the same manifest checked on Windows leaves the folder. A manifest
  // path is written with forward slashes; a backslash is read as a separator on every platform. Checked here with POSIX path rules.
  { const Module = require('node:module'); const load = Module._load; const file = require.resolve('../lib/safe-path'); const keep = require.cache[file]; delete require.cache[file];
    Module._load = function (req, ...rest) { return req === 'node:path' || req === 'path' ? path.posix : load.call(this, req, ...rest); };
    let posixInside; try { posixInside = require('../lib/safe-path').inside; } finally { Module._load = load; delete require.cache[file]; if (keep) require.cache[file] = keep; }
    for (const bad of ['..\\outside.txt', 'artifacts\\..\\..\\outside.txt', '..\\..\\etc\\passwd']) assert.throws(() => posixInside('/srv/cases/CASE', bad), /case/i, `refused with POSIX path rules: ${JSON.stringify(bad)}`);
    assert.equal(posixInside('/srv/cases/CASE', 'artifacts\\ok.bin'), '/srv/cases/CASE/artifacts/ok.bin', 'a backslash inside the case is a separator'); }
  assert.equal(insideOrNull(caseDir, '../outside.txt'), null);

  // ---- a report built from a tampered manifest does not read files outside the case
  const mk = (n, o) => Object.assign({ event_id: 'E' + n, event_sequence: n, monotonic_ms: n * 1000, timestamp_utc: new Date(1794386700000 + n * 1000).toISOString(), tab_id: 'T1' }, o);
  const events = [mk(1, { type: 'session-start', original_url: 'https://x.example/', tab_id: undefined }), mk(2, { type: 'screenshot', artifact_id: 'A1', reason: 'load' }), mk(3, { type: 'screenshot', artifact_id: 'A1', reason: 'load' }), mk(4, { type: 'download-complete', filename: 'p.pdf', artifact_id: 'A2', artifact_status: 'captured', size: 6, sha256: 'aa'.repeat(32) })];
  const artifacts = [{ artifact_id: 'A1', kind: 'screenshot', name: 's.png', path: '../outside.txt', mime: 'image/png', size: 6 }, { artifact_id: 'A2', kind: 'download', name: 'p.pdf', path: '../outside.txt', mime: 'application/pdf', size: 6 }];
  const html = renderCaseReport({ case_id: 'CASE-T', original_url: 'https://x.example/', mode: 'full' }, events, artifacts, { caseDir });
  assert.ok(!html.includes(Buffer.from('secret').toString('base64')), 'a file outside the case is not embedded as a picture');
  assert.ok(!/Links inside p\.pdf/.test(html), 'a file outside the case is not read as a kept PDF');

  // ---- a crafted PDF cannot stall the link reader
  fs.writeFileSync(path.join(caseDir, 'artifacts', 'big.download'), '%PDF-1.7\n' + '/URI('.repeat(600000));
  // CPU time of this process, not wall-clock time: other processes on the machine stretch wall-clock time
  const cpuMs = (c0) => { const c = process.cpuUsage(c0); return Math.round((c.user + c.system) / 1000); };
  const t0 = process.cpuUsage();
  renderCaseReport({ case_id: 'CASE-T', original_url: 'https://x.example/', mode: 'full' }, [events[0], mk(2, { type: 'download-complete', filename: 'big.pdf', artifact_id: 'A3', artifact_status: 'captured', size: 3000000, sha256: 'bb'.repeat(32) })], [{ artifact_id: 'A3', kind: 'download', name: 'big.pdf', path: 'artifacts/big.download', mime: 'application/pdf', size: 3000000 }], { caseDir });
  assert.ok(cpuMs(t0) < 8000, `PDF link reader took ${cpuMs(t0)} ms of CPU time on a crafted file`);

  // ---- long hostile strings do not stall the address handling
  const t1 = process.cpuUsage();
  const longUrl = 'http://a.example/?' + '.'.repeat(200000) + 'x';
  renderCaseReport({ case_id: 'CASE-T', original_url: 'https://x.example/', mode: 'full' }, [events[0], mk(2, { type: 'analyst-note', text: 'see ' + longUrl })], [], {});
  assert.ok(cpuMs(t1) < 8000, `report took ${cpuMs(t1)} ms of CPU time on a long address`);
  const t2 = process.cpuUsage(); doh.isDoh('https://r.example/' + '/resolve?'.repeat(400000), '', {}); assert.ok(cpuMs(t2) < 1000, 'DoH check is fast on a long address: ' + cpuMs(t2) + ' ms of CPU time');
  assert.ok(doh.isDoh('https://dns.google/resolve?name=example.com&type=A', '', {})); assert.ok(doh.isDoh('https://cloudflare-dns.com/dns-query', '', {})); assert.ok(doh.isDoh('https://x.example/dns-query?dns=AAAB', '', {}));
  assert.ok(!doh.isDoh('https://x.example/page?resolve=1&name=a', 'text/html', {}));

  // ---- what an artifact may be called on disk
  const source = fs.readFileSync(path.join(__dirname, '..', 'lib', 'case-manager.js'), 'utf8');
  const m = source.match(/const KEEP_EXT[\s\S]*?\nfunction inertExtension\(name\) \{[^\n]*\}/); assert.ok(m, 'inertExtension is present');
  const inertExtension = new Function('path', `${m[0]}; return inertExtension;`)(path);
  assert.equal(inertExtension('page.html'), '.html.txt'); assert.equal(inertExtension('x.SVG'), '.svg.txt'); assert.equal(inertExtension('run.exe'), '.bin'); assert.equal(inertExtension('a.lnk'), '.bin'); assert.equal(inertExtension('shot.png'), '.png'); assert.equal(inertExtension('noext'), '');

  // ---- source-level checks on the privilege boundary (the behaviour itself is exercised by the Electron suites)
  const main = fs.readFileSync(path.join(__dirname, '..', 'app', 'main.js'), 'utf8');
  assert.ok(/ipcMain\.handle = \(channel, listener\)/.test(main) && /isRecorderWindow\(event\)/.test(main), 'every privileged call checks who is calling');
  assert.ok(/webPreferences\.partition = rec\.partition/.test(main) && /webPreferences\.sandbox = true/.test(main), 'guests are pinned to the case session and sandboxed');
  assert.ok(/select-client-certificate/.test(main), 'client certificates are never presented');
  assert.ok(/on\('will-navigate', \(event, legacyUrl\) => \{[\s\S]{0,500}pathToFileURL\(UI_INDEX\)\.href\) return;\s*event\.preventDefault\(\);/.test(main), 'the recorder window cannot be navigated away (only its own page may reload; new-case-test.js checks the behaviour)');
  assert.ok(!/partition: rec\.activeCase \? `fwr-/.test(main), 'popup windows use the same session as the case');
  const hooks = fs.readFileSync(path.join(__dirname, '..', 'app', 'page-hooks.js'), 'utf8');
  assert.ok(!hooks.includes("Symbol.for('fwr.hooks.__NONCE__')") && hooks.includes("'fwr-runtime-event:'+NONCE") && hooks.includes('Document.prototype') && hooks.includes('window.Clipboard.prototype'), 'hook secret is not exposed; clipboard prototypes are covered');
  const viewer = fs.readFileSync(path.join(__dirname, '..', 'lib', 'viewer', 'viewer.js'), 'utf8');
  assert.ok(viewer.includes("out.push('-X ' + q(r.method))"), 'the copied curl command quotes the method');
  console.log(JSON.stringify({ ok: true, test: 'security' }));
} finally { fs.rmSync(root, { recursive: true, force: true }); }
