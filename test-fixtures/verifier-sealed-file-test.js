'use strict';
// A sealed file that cannot be opened is told as that file, and does not hide the files after it.
// On 10 Dec 2026 a case viewer could not be opened on the machine that wrote it (permission refused). The verifier said
// "seal.json unreadable: EPERM ... case-viewer.html": seal.json had been read without trouble, the case was reported as not sealed,
// and the sealed files listed after the viewer (the report, the journal) were never compared, so a change to one of them would not
// have been told. Here the viewer is made unopenable by putting a folder in its place, and the report is changed by one byte.
// When a sealed file is missing or cannot be opened and the case's package beside the folder holds that file with the sealed
// hash, the verifier says so: nothing is lost, and the analyst knows where the intact copy is.
const assert = require('node:assert'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { buildFixtureCase } = require('./build-fixture-case'); const { verifyCase } = require('../lib/case-verifier');
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-sealed-file-test-'));
  const made = await buildFixtureCase({ rootDir: root, frames: 6, fps: 10 });
  const clean = await verifyCase(made.caseDir); assert.deepEqual(clean.issues, [], JSON.stringify(clean.issues)); assert.equal(clean.sealed, true);
  const viewer = path.join(made.caseDir, 'case-viewer.html'); const report = path.join(made.caseDir, 'report.html');
  // 1. the viewer cannot be opened, and the report was changed
  fs.rmSync(viewer); fs.mkdirSync(viewer); fs.appendFileSync(report, ' ');
  const a = await verifyCase(made.caseDir);
  assert.ok(!a.issues.some((i) => /^seal\.json unreadable/.test(i)), 'seal.json was read: it is not called unreadable: ' + JSON.stringify(a.issues));
  assert.ok(a.issues.some((i) => /^Sealed file could not be read: case-viewer\.html \((EPERM|EISDIR|EACCES)\)/.test(i)), 'the file that could not be opened is named, with the reason: ' + JSON.stringify(a.issues));
  assert.ok(a.issues.some((i) => i === 'Sealed file modified after sealing: report.html'), 'a file listed after it is still compared: ' + JSON.stringify(a.issues));
  assert.equal(a.sealed, true, 'the case is still told as sealed'); assert.equal(a.valid, false);
  assert.ok((a.warnings || []).some((w) => /package .*\.webcase\.zip beside the case folder holds case-viewer\.html with the sealed hash/.test(w)), 'the intact copy in the package is pointed to: ' + JSON.stringify(a.warnings));
  assert.ok(!(a.warnings || []).some((w) => /holds report\.html/.test(w)), 'nothing is said about the package for a file that is present and was changed');
  // 2. the viewer is missing
  fs.rmdirSync(viewer);
  const b = await verifyCase(made.caseDir);
  assert.ok(b.issues.some((i) => i === 'Sealed file missing: case-viewer.html'), JSON.stringify(b.issues));
  assert.ok((b.warnings || []).some((w) => /holds case-viewer\.html with the sealed hash/.test(w)), JSON.stringify(b.warnings));
  // 3. no package beside the folder: nothing is said about one
  fs.rmSync(made.zipPath);
  const c = await verifyCase(made.caseDir); assert.ok(!(c.warnings || []).some((w) => /webcase\.zip/.test(w)), JSON.stringify(c.warnings));
  fs.rmSync(root, { recursive: true, force: true });
  console.log(JSON.stringify({ ok: true, test: 'verifier names a sealed file it could not read, checks the rest, and points to the package copy' }));
})().catch((e) => { console.error(e); process.exit(1); });
