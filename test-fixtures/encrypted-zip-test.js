'use strict';
// Round-trips the encrypted evidence export with both ciphers, through the CLI module against a real sealed case, and checks the receipt.
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createEncryptedZip, openEncryptedZip } = require('../lib/encrypted-zip');
const { exportCaseFiles, selectArtifacts } = require('../tools/export-files');
const { CaseManager } = require('../lib/case-manager');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-zip-test-'));
  const files = { 'invoice.exe': crypto.randomBytes(70000), 'note.txt': Buffer.from('ClickFix payload text\n'.repeat(200)), 'empty.bin': Buffer.alloc(0), 'big-text.html': Buffer.from('<html>' + 'x'.repeat(200000) + '</html>') };
  for (const [name, data] of Object.entries(files)) fs.writeFileSync(path.join(root, name), data);
  const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
  for (const cipher of ['aes256', 'zipcrypto']) {
    const out = path.join(root, `out-${cipher}.zip`);
    const result = await createEncryptedZip({ outPath: out, password: 'infected', cipher, members: Object.keys(files).map((n) => ({ name: `downloads/${n}`, sourcePath: path.join(root, n) })).concat([{ name: 'downloads/note.txt', sourcePath: path.join(root, 'note.txt') }]), comment: 'test' });
    assert.equal(result.members.length, 5); assert.equal(result.members[4].name, 'downloads/note (1).txt', 'duplicate names are made unique');
    assert.equal(result.zip_sha256, sha(fs.readFileSync(out)));
    const zip = openEncryptedZip(out, 'infected');
    assert.equal(zip.comment, 'test');
    const verified = zip.verifyAll();
    for (const m of verified) { const original = files[path.basename(m.name).replace(' (1)', '')]; assert.equal(m.sha256, sha(original), `${cipher} ${m.name} round-trips`); assert.equal(m.cipher, cipher); }
    assert.throws(() => openEncryptedZip(out, 'wrong').extract('downloads/invoice.exe'), /wrong password/);
    // Tampering with ciphertext must be detected (AES: auth code; ZipCrypto: CRC after inflate, or inflate failure).
    const tampered = Buffer.from(fs.readFileSync(out)); tampered[120] ^= 0x55; const tPath = path.join(root, `t-${cipher}.zip`); fs.writeFileSync(tPath, tampered);
    assert.throws(() => openEncryptedZip(tPath, 'infected').verifyAll(), /auth code mismatch|damaged or tampered/i, `${cipher} tampering detected`);
  }
  // Through the CLI module against a sealed case with a download artifact.
  const manager = new CaseManager({ rootDir: root, profile: { id: 'test', label: 'test', viewport: { width: 800, height: 600 } }, mode: 'full', originalUrl: '' });
  manager.addEvent('session-start', {});
  manager.importFileArtifact({ kind: 'download', name: 'invoice.exe', sourcePath: path.join(root, 'invoice.exe'), mime: 'application/octet-stream', metadata: { source_url: 'http://evil.test/invoice.exe' } });
  manager.addTextArtifact({ kind: 'response-body', name: 'index.html', data: '<html>body</html>', mime: 'text/html' });
  const finished = await manager.finish({ video_tracks: [], tabs: [], windows: [] });
  const manifest = JSON.parse(fs.readFileSync(path.join(finished.caseDir, 'manifest.json'), 'utf8'));
  assert.equal(selectArtifacts(manifest, 'downloads').length, 1); assert.ok(selectArtifacts(manifest, 'all').length >= 2);
  const zipOut = path.join(root, 'evidence.zip');
  const receipt = await exportCaseFiles({ caseDir: finished.caseDir, outPath: zipOut, password: 'infected', cipher: 'aes256', select: 'downloads' });
  assert.equal(receipt.members.length, 1); assert.equal(receipt.members[0].hash_matches_case, true); assert.equal(receipt.members[0].sha256, sha(files['invoice.exe'])); assert.ok(/^download\/invoice__[0-9a-f]{12}\.exe$/.test(receipt.members[0].name));
  assert.ok(fs.existsSync(receipt.receipt_path)); assert.ok(!JSON.stringify(receipt).includes('infected'), 'the password never lands in the receipt');
  const extracted = openEncryptedZip(zipOut, 'infected').verifyAll(); assert.equal(extracted[0].sha256, receipt.members[0].sha256);
  const byId = await exportCaseFiles({ caseDir: finished.caseDir, outPath: path.join(root, 'byid.zip'), password: 'pw', cipher: 'zipcrypto', select: manifest.artifacts[1].artifact_id });
  assert.equal(byId.members.length, 1); assert.equal(byId.members[0].kind, 'response-body');
  await assert.rejects(exportCaseFiles({ caseDir: finished.caseDir, outPath: path.join(root, 'none.zip'), password: 'pw', cipher: 'aes256', select: 'nothing-matches' }), /No artifacts match/);
  // Optional cross-check with pyzipper when present (developer machines), skipped silently otherwise.
  try { const { execFileSync } = require('node:child_process'); const py = execFileSync('python3', ['-c', `import pyzipper,hashlib\nz=pyzipper.AESZipFile(${JSON.stringify(zipOut)}); z.setpassword(b'infected'); print(hashlib.sha256(z.read(z.namelist()[0])).hexdigest())`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); assert.equal(py, receipt.members[0].sha256, 'pyzipper agrees'); console.error('encrypted-zip: cross-checked with pyzipper'); } catch (error) { if (error.code === 'ERR_ASSERTION') throw error; }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  console.log(JSON.stringify({ ok: true, test: 'encrypted-zip' }));
})().catch((error) => { console.error(error.stack || error); process.exit(1); });
