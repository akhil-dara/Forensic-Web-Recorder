'use strict';
// Lib/safe-path.js inside() with fewer file-system calls (a directory's resolved form is kept for two seconds; a file that is
// not itself a link is where its folder resolves to). What it refuses is unchanged: a path that leaves the case directory, lexically
// or through a link, whether the link is the file or a folder on the way to it.
const assert = require('node:assert'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { inside, insideOrNull } = require('../lib/safe-path');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-safe-path-'));
try {
  const caseDir = path.join(root, 'case'); const outside = path.join(root, 'outside'); fs.mkdirSync(path.join(caseDir, 'artifacts'), { recursive: true }); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(caseDir, 'artifacts', 'a.bin'), 'in the case'); fs.writeFileSync(path.join(outside, 'secret.txt'), 'not in the case');
  // a file of the case, a file that does not exist yet, the case directory itself
  assert.equal(inside(caseDir, 'artifacts/a.bin'), path.join(caseDir, 'artifacts', 'a.bin')); assert.equal(inside(caseDir, 'artifacts/missing.bin'), path.join(caseDir, 'artifacts', 'missing.bin')); assert.equal(inside(caseDir, '.'), caseDir);
  for (let i = 0; i < 200; i++) inside(caseDir, 'artifacts/a.bin'); // many calls give the same answer
  // lexical escapes
  for (const bad of ['../outside/secret.txt', 'artifacts/../../outside/secret.txt', path.join(outside, 'secret.txt'), 'C:secret.txt', '', 'a\0b']) { assert.throws(() => inside(caseDir, bad), /not a path inside the case|escapes case directory/, JSON.stringify(bad)); assert.equal(insideOrNull(caseDir, bad), null); }
  // a folder of the case that is a link to a folder outside it (a junction on Windows needs no special rights)
  let linked = false; try { fs.symlinkSync(outside, path.join(caseDir, 'linked'), 'junction'); linked = true; } catch (_) { linked = false; }
  if (linked) { assert.throws(() => inside(caseDir, 'linked/secret.txt'), /resolves outside case directory/, 'a file reached through a linked folder'); assert.throws(() => inside(caseDir, 'linked'), /resolves outside case directory/, 'the linked folder itself'); assert.equal(insideOrNull(caseDir, 'linked/secret.txt'), null); }
  // a file that is itself a link to a file outside (may need rights on Windows: checked when it can be made)
  let fileLink = false; try { fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(caseDir, 'artifacts', 'link.txt'), 'file'); fileLink = true; } catch (_) { fileLink = false; }
  if (fileLink) assert.throws(() => inside(caseDir, 'artifacts/link.txt'), /resolves outside case directory/);
  // a link that stays inside the case is fine
  let innerLink = false; try { fs.symlinkSync(path.join(caseDir, 'artifacts'), path.join(caseDir, 'alias'), 'junction'); innerLink = true; } catch (_) { innerLink = false; }
  if (innerLink) assert.equal(inside(caseDir, 'alias/a.bin'), path.join(caseDir, 'alias', 'a.bin'));
  assert.ok(linked, 'a folder link could be made on this machine, so the link checks above were run');
  console.log(JSON.stringify({ ok: true, test: 'safe-path inside()', folder_link_checked: linked, file_link_checked: fileLink }));
} finally { try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) { /* best effort */ } }
