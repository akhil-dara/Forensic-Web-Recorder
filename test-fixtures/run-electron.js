#!/usr/bin/env node
'use strict';
// Runs an Electron test and removes the temp folders it could not remove itself. An Electron test removes its temp root just before
// it exits, while Chromium in that same process still holds files there (EBUSY/EPERM), so test-fixtures/temp-root.js reports the
// folder ("temp-root: removing <path> after this process exits"). This runner outlives Electron and its helper processes, removes
// each reported folder once they let go (retrying for up to two minutes), and keeps the test's exit code. Only folders under the
// operating system's temp directory whose name starts with "fwr-" are removed.
const { spawn } = require('node:child_process');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const electron = require('electron'); // the path to the Electron binary
const args = process.argv.slice(2); if (!args.length) { process.stderr.write('Usage: node test-fixtures/run-electron.js <test.js> [args...]\n'); process.exit(2); }
const tmp = fs.realpathSync(os.tmpdir()); const reported = new Set();
const watch = (chunk, out) => { out.write(chunk); for (const m of String(chunk).matchAll(/temp-root: removing (.+?) after this process exits/g)) reported.add(m[1].trim()); };
const child = spawn(electron, args, { stdio: ['inherit', 'pipe', 'pipe'], windowsHide: true });
child.stdout.on('data', (d) => watch(d, process.stdout)); child.stderr.on('data', (d) => watch(d, process.stderr));
child.on('exit', async (code, signal) => {
  for (const dir of reported) {
    let real; try { real = path.resolve(dir); } catch (_) { continue; }
    if (path.dirname(real).toLowerCase() !== tmp.toLowerCase() || !/^fwr-/.test(path.basename(real))) { process.stderr.write(`run-electron: not removing ${dir} (not an fwr- folder in the temp directory)\n`); continue; }
    const t0 = Date.now(); let done = false;
    while (!done && Date.now() - t0 < 120000) { try { fs.rmSync(real, { recursive: true, force: true }); } catch (_) { /* still held */ } done = !fs.existsSync(real); if (!done) await new Promise((r) => setTimeout(r, 1000)); }
    process.stderr.write(`run-electron: ${done ? `removed ${real} after ${Math.round((Date.now() - t0) / 1000)} s` : `could not remove ${real} within 120 s`}\n`);
  }
  process.exit(code === null ? (signal ? 1 : 0) : code);
});
