#!/usr/bin/env node
'use strict';
// Syntax-check every JavaScript source in the project without external tooling.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const dirs = ['app', 'lib', 'ui', 'tools', 'test-fixtures'];
const files = [];
for (const dir of dirs) {
  const full = path.join(root, dir);
  if (!fs.existsSync(full)) continue;
  const walk = (folder) => { for (const entry of fs.readdirSync(folder, { withFileTypes: true })) { const file = path.join(folder, entry.name); if (entry.isDirectory()) walk(file); else if (entry.name.endsWith('.js')) files.push(file); } };
  walk(full);
}
let failed = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) { failed += 1; process.stdout.write(`SYNTAX ERROR ${path.relative(root, file)}\n${result.stderr}\n`); }
}
// The ES5 model and viewer keep every helper in one function scope: a second declaration of a name silently replaces the first
// (function declarations hoist), so a helper added later can break an unrelated one. Two declarations of one name fail here.
for (const rel of ['lib/case-model.js', 'lib/viewer/viewer.js']) {
  const file = path.join(root, rel); if (!fs.existsSync(file)) continue; const seen = new Map();
  fs.readFileSync(file, 'utf8').split(String.fromCharCode(10)).forEach((line, i) => { const m = /^  function ([A-Za-z0-9_$]+)[(]/.exec(line); if (!m) return; if (seen.has(m[1])) { failed += 1; process.stdout.write(`DUPLICATE ${rel}: function ${m[1]} declared on lines ${seen.get(m[1])} and ${i + 1}\n`); } else seen.set(m[1], i + 1); });
}
process.stdout.write(`${files.length} files checked, ${failed} with errors\n`);
process.exit(failed ? 1 : 0);
