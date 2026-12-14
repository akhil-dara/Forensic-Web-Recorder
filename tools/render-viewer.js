#!/usr/bin/env node
'use strict';
// Re-render the offline viewer for an existing case with the current viewer code.
// Output defaults to case-viewer.regenerated.html so the sealed viewer (hashed in seal.json) stays untouched.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { renderReport } = require('../lib/report');

const caseDir = process.argv[2];
if (!caseDir) { process.stderr.write('Usage: node tools/render-viewer.js <case-directory> [output.html]\n'); process.exit(2); }
const root = path.resolve(caseDir);
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const gz = path.join(root, 'events.ndjson.gz');
const raw = path.join(root, 'events.ndjson');
const text = fs.existsSync(gz) ? zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8') : fs.readFileSync(raw, 'utf8');
const events = text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
const artifacts = (manifest.artifacts || []).filter((a) => a.artifact_id);
// Default output lands beside the case directory so a sealed directory keeps matching its package.
const output = path.resolve(process.argv[3] || path.join(path.dirname(root), `${path.basename(root)}.case-viewer.regenerated.html`));
fs.writeFileSync(output, renderReport(manifest, events, artifacts, { caseDir: root }), { mode: 0o600 });
process.stdout.write(`${JSON.stringify({ ok: true, output, events: events.length, artifacts: artifacts.length })}\n`);
