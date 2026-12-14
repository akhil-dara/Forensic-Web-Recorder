'use strict';
require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
// The service-worker hooks must not be visible to, or stoppable by, the worker's own script. The fixture worker does what a hostile
// push-notification worker can do from its first line: it replaces every console method (and swallows console.debug), lists the
// names and symbols on its global scope, and then inspects showNotification, clients.openWindow and Function.prototype.toString.
// When the page asks, it shows a notification (no permission is granted, so the browser refuses it; the hook sees the call first)
// and posts what it saw to /report.
// Expected: the notification is journaled with its text; the worker saw no console call, no added global name or symbol and no
// wrapper source; the hooks ran before the worker's own script. Loopback only.
const assert = require('node:assert'); const { verifyCase } = require('../lib/case-verifier');
const http = require('http'); const { spawn } = require('child_process'); const fs = require('fs'); const path = require('path'); const zlib = require('zlib');
const root = path.join(__dirname, '..');
const bin = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');

const SW = `
const startNames = Object.getOwnPropertyNames(self); const startSyms = Object.getOwnPropertySymbols(self).map(String);
// saved on the first line and called later: if the hooks ran after this line, this call would go round them
const savedShow = ServiceWorkerRegistration.prototype.showNotification;
const seen = [];
['debug', 'log', 'info', 'warn', 'error', 'trace', 'dir'].forEach(function (k) { const o = console[k]; console[k] = function () { try { seen.push(k + ': ' + Array.prototype.map.call(arguments, function (a) { return typeof a === 'string' ? a : typeof a; }).join(' ')); } catch (_) {} if (k !== 'debug' && o) return o.apply(console, arguments); }; });
const JS_GLOBAL_FUNCS = ['parseInt', 'parseFloat', 'isNaN', 'isFinite', 'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'escape', 'unescape', 'eval', 'fetch', 'close', 'importScripts', 'skipWaiting', 'atob', 'btoa', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask', 'structuredClone', 'reportError', 'createImageBitmap', 'postMessage'];
self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('message', function (e) {
  if (e.data !== 'probe') return;
  const t0 = Date.now(); debugger; const dbgMs = Date.now() - t0; // eslint-disable-line no-debugger
  const shown = savedShow.call(self.registration, 'Account notice',{ body: 'worker-probe http://evil.example/worker-probe', tag: 'fwr-probe' }).then(function () { return 'shown'; }, function (err) { return 'refused: ' + err.name; });
  e.waitUntil(shown.then(function (outcome) { return new Promise(function (r) { setTimeout(r, 800); }).then(function () {
    const names = Object.getOwnPropertyNames(self);
    const report = {
      outcome: outcome,
      dbg_ms: dbgMs,
      seen: seen,
      added_names: names.filter(function (n) { return startNames.indexOf(n) < 0; }),
      start_names_fwr: startNames.filter(function (n) { return /fwr/i.test(n); }),
      odd_functions: startNames.filter(function (n) { const d = Object.getOwnPropertyDescriptor(self, n); return d && typeof d.value === 'function' && /^[a-z_$]/.test(n) && JS_GLOBAL_FUNCS.indexOf(n) < 0; }),
      syms: Object.getOwnPropertySymbols(self).map(String).filter(function (s) { return startSyms.indexOf(s) < 0 || /fwr/i.test(s); }).concat(startSyms.filter(function (s) { return /fwr/i.test(s); })),
      own_show: Object.prototype.hasOwnProperty.call(self.registration, 'showNotification'),
      own_open: Object.prototype.hasOwnProperty.call(self.clients, 'openWindow'),
      show_src: Function.prototype.toString.call(ServiceWorkerRegistration.prototype.showNotification),
      open_src: Function.prototype.toString.call(Clients.prototype.openWindow),
      tostring_src: Function.prototype.toString.call(Function.prototype.toString),
      show_len: ServiceWorkerRegistration.prototype.showNotification.length,
      show_proto: 'prototype' in ServiceWorkerRegistration.prototype.showNotification,
    };
    return fetch('/report', { method: 'POST', body: JSON.stringify(report) });
  }); }));
});
`;
const PAGE = `<!doctype html><html><body><p>worker hook stealth fixture</p><script>
navigator.serviceWorker.register('/sw.js').then(function () { return navigator.serviceWorker.ready; }).then(function (reg) {
  setTimeout(function () { reg.active.postMessage('probe'); }, 1500);
});
</script></body></html>`;

function run() {
  return new Promise((resolve, reject) => {
    let report = null;
    const srv = http.createServer((q, s) => {
      if (q.url === '/sw.js') { s.setHeader('content-type', 'application/javascript'); return s.end(SW); }
      if (q.url === '/report') { const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { try { report = JSON.parse(Buffer.concat(b).toString()); } catch (_) { report = { unparseable: true }; } s.end('ok'); }); return; }
      if (q.url === '/') { s.setHeader('content-type', 'text/html'); return s.end(PAGE); }
      s.statusCode = 404; s.end('');
    });
    srv.listen(0, '127.0.0.1', () => {
      const env = { ...process.env, FWR_LURE: JSON.stringify({ id: 'worker-hook-stealth', url: 'http://127.0.0.1:' + srv.address().port + '/' }), FWR_LURE_NO_CLICK: '1', FWR_LURE_LOAD_MS: '9000' };
      const child = spawn(bin, [path.join(root, 'tools', 'live-lure-run.js')], { env, cwd: root }); let log = ''; child.stdout.on('data', (d) => { log += d; }); child.stderr.on('data', (d) => { log += d; });
      child.on('exit', (code) => { srv.close(); resolve({ code, log, report }); });
      child.on('error', reject);
    });
  });
}

(async () => {
  const { code, log, report } = await run();
  assert.equal(code, 0, log.slice(-1500)); const m = log.match(/"case_id":"(CASE-[^"]+)"/); assert.ok(m, 'a case was written');
  assert.ok(report && !report.unparseable, 'the worker posted its report');
  const dir = path.join(root, 'test-artifacts', 'live-cases', m[1]); const text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'events.ndjson.gz'))).toString();
  const ev = text.split(String.fromCharCode(10)).filter(Boolean).map(JSON.parse);
  // what the worker could see
  assert.deepEqual(report.seen, [], 'the hooks make no console call the worker can see: ' + JSON.stringify(report.seen).slice(0, 400));
  assert.deepEqual(report.added_names, [], 'no name added to the worker global after its script started');
  assert.deepEqual(report.start_names_fwr, [], 'no recorder name on the worker global');
  assert.deepEqual(report.odd_functions, [], 'no unexplained function on the worker global (a binding left in place would show here)');
  assert.deepEqual(report.syms, [], 'no symbol added to the worker global');
  assert.equal(report.own_show, false, 'showNotification is not an own property of the registration');
  assert.equal(report.own_open, false, 'openWindow is not an own property of clients');
  for (const k of ['show_src', 'open_src', 'tostring_src']) assert.ok(/^function \w+\(\) \{ \[native code\] \}$/.test(report[k]), k + ' reads as native: ' + report[k]);
  assert.equal(report.show_len, 1, 'showNotification keeps its length'); assert.equal(report.show_proto, false, 'the wrapper has no prototype property');
  assert.ok(report.dbg_ms < 500, 'a debugger statement in the worker does not pause it (Debugger is off again): ' + report.dbg_ms + ' ms');
  assert.ok(/^refused/.test(report.outcome), 'the browser refused the notification (no permission): ' + report.outcome);
  // what the case holds
  const installed = ev.filter((e) => e.type === 'worker-hooks-installed');
  assert.ok(installed.length >= 1 && installed.every((e) => e.result === 'installed'), 'worker hooks installed: ' + JSON.stringify(installed.map((e) => e.result)));
  assert.ok(installed.some((e) => e.before_worker_script === true && /\/sw\.js$/.test(e.paused_before_script_url || '')), 'the hooks were installed at the pause before the worker' + String.fromCharCode(39) + 's first script: ' + JSON.stringify(installed.map((e) => [e.before_worker_script, e.paused_before_script_url, e.note])));
  const ready = ev.filter((e) => e.type === 'service-worker-event' && e.worker_event === 'hooks-installed');
  assert.ok(ready.length >= 1 && ready.every((e) => e.hooks && e.hooks.showNotification === 'wrapped' && e.hooks.openWindow === 'wrapped' && e.hooks.toString === 'masked' && e.hooks.push === 'listening'), 'each hook reports its status: ' + JSON.stringify(ready.map((e) => e.hooks)));
  const sw = ev.filter((e) => e.type === 'service-worker-event');
  const shown = sw.find((e) => e.worker_event === 'notification-shown');
  assert.ok(shown && shown.title === 'Account notice' && /worker-probe/.test(shown.body) && shown.urls.includes('http://evil.example/worker-probe') && shown.tag === 'fwr-probe', 'the notification the worker asked for is journaled with its text: ' + JSON.stringify(sw.map((e) => e.worker_event)));
  assert.ok(sw.some((e) => e.worker_event === 'message-received' && /probe/.test(e.data)), 'the message to the worker is journaled');
  assert.ok(!ev.some((e) => e.type === 'console' && /__fwr/.test(JSON.stringify(e.args || ''))), 'no recorder channel text in the console records');
  const v = await verifyCase(dir); assert.equal(v.valid, true, 'the case verifies: ' + JSON.stringify(v.issues || []).slice(0, 400));
  console.log('worker hook stealth: ok', JSON.stringify({ case: m[1], worker_events: sw.map((e) => e.worker_event), outcome: report.outcome }));
})().catch((e) => { console.error(e); process.exit(1); });
