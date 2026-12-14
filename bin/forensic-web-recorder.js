#!/usr/bin/env node
'use strict';
// Starts the recorder from an npm install: runs the installed Electron with this package as the app.
const path = require('node:path');
const { spawn } = require('node:child_process');
let electron;
try { electron = require('electron'); } catch (_) { electron = null; }
if (typeof electron !== 'string') {
  console.error('Forensic Web Recorder runs on Electron, which is not installed next to it.\nInstall it with:  npm install electron');
  process.exit(1);
}
const child = spawn(electron, [path.join(__dirname, '..'), ...process.argv.slice(2)], { stdio: 'inherit' });
child.on('error', (error) => { console.error('Could not start Electron: ' + error.message); process.exit(1); });
child.on('exit', (code, signal) => process.exit(signal ? 1 : (code == null ? 0 : code)));
