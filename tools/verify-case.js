#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { verifyCase } = require('../lib/case-verifier');

const target = process.argv[2];
const asJson = process.argv.includes('--json');
if (!target) { process.stderr.write('Usage: node tools/verify-case.js <case-directory | case.webcase.zip> [--json]\n'); process.exit(2); }

function extractZip(zipPath) {
  const AdmZip = require('adm-zip');
  const zip = new AdmZip(zipPath);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-verify-'));
  for (const entry of zip.getEntries()) {
    const full = path.resolve(dir, entry.entryName);
    if (!full.startsWith(`${dir}${path.sep}`)) throw new Error(`Zip entry escapes extraction directory: ${entry.entryName}`);
  }
  zip.extractAllTo(dir, true);
  const roots = fs.readdirSync(dir).map((name) => path.join(dir, name)).filter((p) => fs.statSync(p).isDirectory());
  const caseRoot = roots.find((p) => fs.existsSync(path.join(p, 'manifest.json')) || fs.existsSync(path.join(p, 'case-in-progress.json'))) || dir;
  return { dir, caseRoot };
}

function print(result) {
  if (asJson) { process.stdout.write(`${JSON.stringify(result, null, 2)}\n`); return; }
  const ok = result.valid ? 'VALID' : 'INVALID';
  process.stdout.write(`${result.case_id || 'case'}: integrity ${ok} · ${result.complete ? (result.recovered ? 'RECOVERED (unsealed)' : result.sealed ? 'sealed' : 'complete but UNSEALED') : `UNSEALED (${result.finalization_stage})`} · ${result.event_count} events · ${result.checked_file_count} files checked\n`);
  process.stdout.write(`acquisition: ${result.acquisition?.overall || 'unknown'}${result.acquisition?.degraded_sources?.length ? ` · degraded sources: ${result.acquisition.degraded_sources.join(', ')}` : ''}\n`);
  for (const track of result.video_tracks || []) process.stdout.write(`video ${track.track_id || track.window_id}: ${track.status} · ${track.frame_count} frames · ${track.ok ? 'index ok' : 'index problems'}\n`);
  if (result.time_stamp) { const t = result.time_stamp; process.stdout.write(`time-stamp of the seal: ${t.ok ? 'GOOD' : 'NOT GOOD'} · ${t.gen_time ? t.gen_time.replace('T', ' ').replace(/(\.\d+)?Z$/, ' UTC') : 'no time read'}${t.seconds_after_seal !== null ? ` (${t.seconds_after_seal} s after the seal was written)` : ''}\n  authority: ${t.authority || 'not read'}\n  serial ${t.serial || '?'} · chain ${t.anchored ? `ends in a root this program ships with (${t.anchor})` : 'does not end in a root this program ships with'}\n`); for (const c of t.checks) process.stdout.write(`  ${c.ok ? 'ok ' : 'BAD'} ${c.name}${c.detail && !c.ok ? ` (${c.detail})` : ''}\n`); process.stdout.write(`  not checked: ${t.not_checked.join(', ')}. Without this program: openssl ts -verify -data seal.json -in seal.json.tsr -CAfile <the authority's root certificate>\n`); }
  for (const issue of result.issues) process.stdout.write(`ISSUE: ${issue}\n`);
  for (const warning of result.warnings || []) process.stdout.write(`warning: ${warning}\n`);
  if (result.note) process.stdout.write(`${result.note}\n`);
  process.stdout.write('Integrity (valid) and completeness (acquisition) are independent judgements.\n');
}

(async () => {
  let extracted = null;
  try {
    let caseDir = path.resolve(target);
    if (fs.statSync(caseDir).isFile() && /\.zip$/i.test(caseDir)) { extracted = extractZip(caseDir); caseDir = extracted.caseRoot; }
    const result = await verifyCase(caseDir);
    print(result);
    if (!result.valid) process.exitCode = 1;
  } catch (error) {
    process.stderr.write(`Case verification failed: ${error.message}\n`);
    process.exitCode = 1;
  } finally { if (extracted) fs.rmSync(extracted.dir, { recursive: true, force: true }); }
})();
