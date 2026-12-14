'use strict';
// Records a list of live lures one by one with tools/live-lure-run.js and prints a comparison table.
// Usage: node tools/live-lure-batch.js <lures.json> [startIndex] [count]
// lures.json: [{ "id": "...", "url": "https://...", "expected_sha256": "<sha256 of the staged command>" }]
// Cases and per-lure summaries land under test-artifacts/ (gitignored). Never open captured payloads outside an isolated VM.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const [listPath, startArg, countArg] = process.argv.slice(2);
if (!listPath) { console.error('Usage: node tools/live-lure-batch.js <lures.json> [startIndex] [count]'); process.exit(2); }
const lures = JSON.parse(fs.readFileSync(listPath, 'utf8')).slice(Number(startArg || 0), Number(startArg || 0) + Number(countArg || 1000));
const electron = require('electron'); // resolves to the Electron binary path when required from Node
const outDir = path.join(__dirname, '..', 'test-artifacts', 'live-runs');
const rows = [];
for (const lure of lures) {
  const started = Date.now();
  const run = spawnSync(electron, [path.join(__dirname, 'live-lure-run.js')], { env: { ...process.env, FWR_LURE: JSON.stringify(lure) }, encoding: 'utf8', timeout: 180000 });
  let summary = null; try { summary = JSON.parse(fs.readFileSync(path.join(outDir, `${lure.id}.json`), 'utf8')); } catch (_) { /* no summary written */ }
  const fresh = summary && Date.parse(summary.started_utc) >= started - 5000;
  const row = fresh ? { id: lure.id, url: lure.url, ok: summary.ok, clicked: Boolean(summary.lure_control), clipboard: (summary.clipboard_writes || []).map((c) => c.classification).join(',') || '-', hash_match: summary.hash_match, case_id: summary.case_id, error: summary.error } : { id: lure.id, url: lure.url, ok: false, error: run.error ? run.error.message : `no summary (exit ${run.status})` };
  rows.push(row);
  console.log(JSON.stringify(row));
}
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'batch-summary.json'), JSON.stringify(rows, null, 2));
const n = (f) => rows.filter(f).length;
console.log(JSON.stringify({ total: rows.length, recorded: n((r) => r.ok), clicked: n((r) => r.clicked), staged_clipboard: n((r) => r.clipboard && r.clipboard !== '-'), hash_match: n((r) => r.hash_match === true) }));
