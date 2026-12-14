#!/usr/bin/env node
'use strict';
// Writes traffic.har and traffic.saz for an existing case with the current exporter, into another folder, plus
// export-provenance.json saying which case, which journal and which exporter they came from.
// The case folder is only read: a sealed case keeps matching its seal. The case is verified first.
//
// Usage: node tools/export-traffic.js <case-folder> <output-folder> [--force] [--allow-unverified]
//   --force             replace traffic.har / traffic.saz / export-provenance.json already in the output folder
//   --allow-unverified  export even when the case does not verify (the provenance file says so)
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { exportTraffic } = require('../lib/traffic-export');
const { verifyCase } = require('../lib/case-verifier');
const { inside } = require('../lib/safe-path');

const args = process.argv.slice(2); const flags = new Set(args.filter((a) => a.startsWith('--'))); const [caseArg, outArg] = args.filter((a) => !a.startsWith('--'));
const fail = (message, code = 2) => { process.stderr.write(`${message}\n`); process.exit(code); };
if (!caseArg || !outArg) fail('Usage: node tools/export-traffic.js <case-folder> <output-folder> [--force] [--allow-unverified]');
const caseDir = path.resolve(caseArg); const outDir = path.resolve(outArg);
const same = (a, b) => (process.platform === 'win32' || process.platform === 'darwin' ? a.toLowerCase() === b.toLowerCase() : a === b);
const within = (child, parent) => same(child, parent) || (process.platform === 'win32' || process.platform === 'darwin' ? child.toLowerCase().startsWith(parent.toLowerCase() + path.sep) : child.startsWith(parent + path.sep));
if (within(outDir, caseDir)) fail('Choose an output folder outside the case folder, so the sealed case is not changed.');
const outputs = ['traffic.har', 'traffic.saz', 'export-provenance.json'].map((n) => path.join(outDir, n));
if (!flags.has('--force') && outputs.some((p) => fs.existsSync(p))) fail(`The output folder already holds an export (${outputs.filter((p) => fs.existsSync(p)).map((p) => path.basename(p)).join(', ')}). Choose an empty folder or add --force.`);

(async () => {
  const verification = await verifyCase(caseDir);
  if (!verification.valid && !flags.has('--allow-unverified')) fail(`The case does not verify, so nothing was exported:\n  ${(verification.issues || []).slice(0, 10).join('\n  ')}\nAdd --allow-unverified to export it anyway (the provenance file will say it did not verify).`, 1);
  const manifest = JSON.parse(fs.readFileSync(inside(caseDir, 'manifest.json'), 'utf8'));
  const gz = path.join(caseDir, 'events.ndjson.gz'); const journalPath = fs.existsSync(gz) ? inside(caseDir, 'events.ndjson.gz') : inside(caseDir, 'events.ndjson');
  const journalBytes = fs.readFileSync(journalPath);
  const text = journalPath.endsWith('.gz') ? zlib.gunzipSync(journalBytes).toString('utf8') : journalBytes.toString('utf8');
  const events = text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
  fs.mkdirSync(outDir, { recursive: true });
  const files = await exportTraffic({ caseDir, caseId: manifest.case_id, events, artifacts: (manifest.artifacts || []).filter((a) => a.artifact_id), outDir });
  const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
  const provenance = {
    kind: 'traffic re-export', exported_utc: new Date().toISOString(), exporter: { tool: 'tools/export-traffic.js', version: require('../package.json').version },
    source_case: { case_id: manifest.case_id, folder: caseDir, journal_file: path.basename(journalPath), journal_sha256: crypto.createHash('sha256').update(journalBytes).digest('hex'), event_count: events.length, verified: Boolean(verification.valid), sealed: Boolean(verification.sealed), verification_issues: verification.issues || [] },
    outputs: files.map((f) => ({ file: f.path, size: fs.statSync(path.join(outDir, f.path)).size, sha256: sha(path.join(outDir, f.path)) })),
    note: 'Written from the case journal by the exporter version above. The sealed case itself was only read; its own traffic.har and traffic.saz are unchanged.'
  };
  fs.writeFileSync(path.join(outDir, 'export-provenance.json'), JSON.stringify(provenance, null, 2));
  for (const f of provenance.outputs) process.stdout.write(`${path.join(outDir, f.file)}  ${f.size} bytes  sha256 ${f.sha256}\n`);
  process.stdout.write(`${path.join(outDir, 'export-provenance.json')}  (case ${verification.valid ? 'verified' : 'DID NOT VERIFY'})\n`);
})().catch((error) => fail(`export failed: ${error.message}`, 1));
