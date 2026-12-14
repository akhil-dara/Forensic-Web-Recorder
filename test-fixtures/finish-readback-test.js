'use strict';
// Finish does not depend on reading the viewer and the report back from the case folder.
// On 10 Dec 2026 the build of the last commit could not finish a small case on this machine: the viewer file it had just written
// could not be opened again (permission refused), packaging read every case file from the folder, and Finish ended with that error
// and no package. The viewer, the report and the PDF are in memory when the seal is written; the package now takes those bytes from
// memory, so it holds exactly what the seal names whatever happened to the folder copies in between, and Finish says which folder
// copies were not as sealed when it looked. Here the folder copy of the viewer is taken away between the seal's hashing and the
// packaging (a folder is put in its place, so it cannot be opened as a file).
const assert = require('node:assert'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const crypto = require('node:crypto'); const AdmZip = require('adm-zip');
const { buildFixtureCase } = require('./build-fixture-case'); const { verifyCase } = require('../lib/case-verifier');
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-finish-readback-test-'));
  let took = false;
  const made = await buildFixtureCase({ rootDir: root, frames: 6, fps: 10, pdfPrinter: async (reportFile) => { const viewer = path.join(path.dirname(reportFile), 'case-viewer.html'); assert.ok(fs.existsSync(viewer), 'the viewer is written before the report is printed'); fs.rmSync(viewer); fs.mkdirSync(viewer); took = true; return null; } });
  assert.ok(took, 'the test took the folder copy away'); assert.ok(fs.existsSync(made.zipPath), 'Finish completed and wrote the package');
  const seal = JSON.parse(fs.readFileSync(path.join(made.caseDir, 'seal.json'), 'utf8')); const zip = new AdmZip(made.zipPath); const base = path.basename(made.caseDir);
  for (const name of ['case-viewer.html', 'report.html', 'seal.json', 'manifest.json', 'events.ndjson.gz']) { const e = zip.getEntry(base + '/' + name); assert.ok(e, 'the package holds ' + name); if (seal.files[name]) assert.equal(sha(e.getData()), seal.files[name], name + ' in the package has the sealed hash'); }
  assert.equal(sha(zip.getEntry(base + '/seal.json').getData()), sha(fs.readFileSync(path.join(made.caseDir, 'seal.json'))), 'the package holds the seal as written');
  assert.equal(zip.getEntries().filter((e) => e.entryName === base + '/case-viewer.html').length, 1, 'one entry for the viewer');
  assert.deepEqual((made.folderCopiesNotAsSealed || []).map((x) => x.file), ['case-viewer.html'], 'Finish says which folder copy was not as sealed: ' + JSON.stringify(made.folderCopiesNotAsSealed));
  assert.match(made.folderCopiesNotAsSealed[0].state, /^could not be read \((EISDIR|EPERM|EACCES)\)$/);
  const v = await verifyCase(made.caseDir); assert.ok(v.issues.some((i) => /^Sealed file could not be read: case-viewer\.html/.test(i)), JSON.stringify(v.issues)); assert.ok((v.warnings || []).some((w) => /holds case-viewer\.html with the sealed hash/.test(w)), 'the verifier points to the package copy: ' + JSON.stringify(v.warnings));
  // an untouched case: nothing is listed, and the package is as before
  const root2 = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-finish-readback-test-')); const plain = await buildFixtureCase({ rootDir: root2, frames: 6, fps: 10 });
  assert.deepEqual(plain.folderCopiesNotAsSealed || [], []); const v2 = await verifyCase(plain.caseDir); assert.deepEqual(v2.issues, []);
  const zip2 = new AdmZip(plain.zipPath); const base2 = path.basename(plain.caseDir); const seal2 = JSON.parse(fs.readFileSync(path.join(plain.caseDir, 'seal.json'), 'utf8'));
  for (const name of Object.keys(seal2.files)) assert.equal(sha(zip2.getEntry(base2 + '/' + name).getData()), seal2.files[name], name);
  const inFolder = []; (function walk(d, rel) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const r = rel ? rel + '/' + e.name : e.name; if (e.isDirectory()) walk(path.join(d, e.name), r); else inFolder.push(base2 + '/' + r); } })(plain.caseDir, '');
  assert.deepEqual(zip2.getEntries().map((e) => e.entryName).sort(), inFolder.sort(), 'the package of an untouched case holds every file of the folder, once');
  fs.rmSync(root, { recursive: true, force: true }); fs.rmSync(root2, { recursive: true, force: true });
  console.log(JSON.stringify({ ok: true, test: 'finish packages the viewer and report from memory and says which folder copy was not as sealed' }));
})().catch((e) => { console.error(e); process.exit(1); });
