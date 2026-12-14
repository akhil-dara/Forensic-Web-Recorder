#!/usr/bin/env node
'use strict';
// Export evidence files from a sealed case as a password-protected zip, with a receipt that ties every member to its case artifact.
// Usage: node tools/export-files.js <case-directory> --out <file.zip> [--password infected] [--cipher aes256|zipcrypto]
//        [--select downloads|bodies|all|<artifact ids or sha256 prefixes, comma separated>]
// The case is read only; nothing in it changes. The receipt (<file.zip>.receipt.json) records the case id, every member's sha256 and the zip's sha256 — never the password.
const fs = require('node:fs');
const path = require('node:path');
const { inside } = require('../lib/safe-path');
const crypto = require('node:crypto');
const { createEncryptedZip } = require('../lib/encrypted-zip');


/** Pick case artifacts by selector. Exposed for the recorder UI, which uses the same rules. */
function selectArtifacts(manifest, select) {
  const artifacts = (manifest.artifacts || []).filter((a) => a.artifact_id && a.path);
  if (select === 'all') return artifacts;
  if (select === 'downloads') return artifacts.filter((a) => a.kind === 'download');
  if (select === 'bodies') return artifacts.filter((a) => a.kind === 'response-body');
  const wanted = String(select || '').split(',').map((s) => s.trim()).filter(Boolean);
  return artifacts.filter((a) => wanted.some((w) => a.artifact_id === w || (a.sha256 || '').startsWith(w) || a.name === w));
}
function memberName(artifact) {
  const base = artifact.name || path.basename(artifact.path);
  const ext = path.extname(base) || (artifact.mime === 'text/html' ? '.html' : '');
  const stem = path.basename(base, path.extname(base)).replace(/[^\w.() -]+/g, '_').slice(0, 80) || artifact.artifact_id;
  return `${artifact.kind || 'artifact'}/${stem}__${(artifact.sha256 || '').slice(0, 12)}${ext}`;
}

async function exportCaseFiles({ caseDir, outPath, password, cipher, select }) {
  const manifestPath = path.join(caseDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) throw new Error(`No manifest.json in ${caseDir} (unsealed case? run tools/recover-case.js first)`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const chosen = selectArtifacts(manifest, select);
  if (!chosen.length) throw new Error(`No artifacts match --select ${select}`);
  const members = chosen.map((a) => ({ name: memberName(a), sourcePath: inside(caseDir, a.path), mtime: a.created_utc ? new Date(a.created_utc) : undefined, artifact: a }));
  for (const m of members) if (!fs.existsSync(m.sourcePath)) throw new Error(`Artifact file missing: ${m.sourcePath}`);
  const result = await createEncryptedZip({ outPath, password, cipher, members, comment: `Forensic Web Recorder evidence export · case ${manifest.case_id} · ${cipher}` });
  const receipt = {
    format: 'fwr-evidence-export-receipt', version: 1, generated_utc: new Date().toISOString(), case_id: manifest.case_id, case_dir: caseDir, sealed: Boolean(manifest.sealed_utc || manifest.seal), cipher,
    zip: { path: outPath, size: result.size, sha256: result.zip_sha256 },
    members: result.members.map((m, i) => ({ name: m.name, size: m.size, sha256: m.sha256, compressed_size: m.compressed_size, artifact_id: chosen[i].artifact_id, kind: chosen[i].kind, original_name: chosen[i].name, mime: chosen[i].mime, source_url: chosen[i].metadata?.source_url || chosen[i].source_url, case_sha256: chosen[i].sha256, hash_matches_case: chosen[i].sha256 ? chosen[i].sha256 === m.sha256 : null })),
    note: 'Member sha256 values are of the plaintext files inside the zip and must equal the case artifact hashes; the password is not recorded here.'
  };
  const receiptPath = `${outPath}.receipt.json`;
  fs.writeFileSync(receiptPath, JSON.stringify(receipt, null, 2), { mode: 0o600 });
  receipt.receipt_path = receiptPath;
  receipt.receipt_sha256 = crypto.createHash('sha256').update(fs.readFileSync(receiptPath)).digest('hex');
  return receipt;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opts = { out: null, password: 'infected', cipher: 'aes256', select: 'downloads' }; const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--out') opts.out = args[++i]; else if (a === '--password') opts.password = args[++i]; else if (a === '--cipher') opts.cipher = args[++i]; else if (a === '--select') opts.select = args[++i];
    else if (a.startsWith('--')) { process.stderr.write(`Unknown option ${a}\n`); process.exit(2); } else positional.push(a);
  }
  if (!positional[0] || !opts.out) { process.stderr.write('Usage: node tools/export-files.js <case-directory> --out <file.zip> [--password P] [--cipher aes256|zipcrypto] [--select downloads|bodies|all|<ids>]\n'); process.exit(2); }
  exportCaseFiles({ caseDir: path.resolve(positional[0]), outPath: path.resolve(opts.out), password: opts.password, cipher: opts.cipher, select: opts.select })
    .then((receipt) => { process.stdout.write(`${JSON.stringify({ ok: true, zip: receipt.zip, members: receipt.members.length, mismatches: receipt.members.filter((m) => m.hash_matches_case === false).length, receipt: receipt.receipt_path })}\n`); })
    .catch((error) => { process.stderr.write(`${error.message}\n`); process.exit(1); });
}

module.exports = { exportCaseFiles, selectArtifacts, memberName };
