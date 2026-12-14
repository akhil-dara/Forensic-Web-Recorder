'use strict';
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const tests = ['browser-registry-test.js', 'copy-compare-test.js', 'journal-line-separator-test.js', 'marker-checkpoint-test.js', 'safe-path-test.js', 'safe-port-test.js', 'time-stamp-test.js', 'release-notes-test.js', 'secret-watch-test.js', 'value-watch-test.js', 'clipboard-watch-test.js', 'page-text-watch-test.js', 'dns-hint-test.js', 'request-backstop-test.js', 'capture-channels-test.js', 'encrypted-zip-test.js', 'popup-coordinator-test.js', 'capture-health-test.js', 'video-track-manager-test.js', 'case-model-test.js', 'page-changes-test.js', 'viewer-bundle-test.js', 'verifier-sealed-file-test.js', 'finish-readback-test.js', 'webrtc-channels-test.js', 'jsonrpc-decoder-test.js', 'ddp-decoder-test.js', 'doh-decoder-test.js', 'security-test.js', 'etag-test.js', 'device-code-test.js', 'attribution-test.js', 'live-story-test.js', 'lure-patterns-test.js', 'case-report-test.js', 'staged-decode-test.js', 'body-decoder-test.js', 'matcher-edge-cases-test.js', 'listener-attribution-test.js', 'snapshot-scrub-test.js', 'code-boxes-rules-test.js', 'self-test.js'];
const results = [];
let failed = 0;
for (const file of tests) {
  const started = Date.now();
  const run = spawnSync(process.execPath, [path.join(__dirname, file)], { encoding: 'utf8', timeout: 120000, env: { ...process.env, FWR_TEST_ROOT: process.env.FWR_TEST_ROOT || '' } });
  const ok = run.status === 0;
  if (!ok) failed += 1;
  results.push({ file, ok, ms: Date.now() - started });
  process.stdout.write(`${ok ? 'PASS' : 'FAIL'} ${file} (${Date.now() - started} ms)\n`);
  if (!ok) process.stdout.write(`${run.stdout}\n${run.stderr}\n`);
}
process.stdout.write(`${JSON.stringify({ ok: failed === 0, passed: results.length - failed, failed })}\n`);
process.exit(failed ? 1 : 0);
