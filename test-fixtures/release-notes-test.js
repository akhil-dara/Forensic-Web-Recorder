'use strict';
// The release notes of a version are its changelog section word for word, and a tag that disagrees with
// package.json or has no section stops the release.
const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sectionOf, versionsIn, problems } = require('../tools/release-notes');

const changelog = ['# Changelog', '', 'Notable changes in each release.', '', '## 1.3.0', '', 'Second release.', '', '- **One**: a change.', '', '### Downloads', '', '- `App-1.3.0.exe`: the installer.', '', '## 1.2.0', '', 'First release.', ''].join('\r\n');

assert.strictEqual(sectionOf(changelog, '1.3.0'), 'Second release.\n\n- **One**: a change.\n\n### Downloads\n\n- `App-1.3.0.exe`: the installer.', 'a section is everything up to the next version heading, sub-headings included');
assert.strictEqual(sectionOf(changelog, '1.2.0'), 'First release.', 'the last section runs to the end of the file');
assert.strictEqual(sectionOf(changelog, '1.3'), null, 'a version is matched whole, not by its beginning');
assert.strictEqual(sectionOf(changelog, '9.9.9'), null);
assert.deepStrictEqual(versionsIn(changelog), ['1.3.0', '1.2.0']);

assert.deepStrictEqual(problems({ version: '1.3.0', packageVersion: '1.3.0', tag: 'v1.3.0', changelog }), [], 'tag, package.json and changelog agree');
assert.deepStrictEqual(problems({ version: '1.3.0', packageVersion: '1.3.0', changelog }), [], 'a run without a tag only needs the section');
assert.ok(problems({ version: '1.3.0', packageVersion: '1.3.0', tag: 'v1.3.1', changelog }).some((p) => /does not match version 1\.3\.0/.test(p)), 'a tag for another version is refused');
assert.ok(problems({ version: '1.3.0', packageVersion: '1.3.0', tag: '1.3.0', changelog }).some((p) => /expected v1\.3\.0/.test(p)), 'a tag without the v is refused');
assert.ok(problems({ version: '1.4.0', packageVersion: '1.4.0', tag: 'v1.4.0', changelog }).some((p) => /no "## 1\.4\.0" section/.test(p)), 'a version with no section is refused');
assert.ok(problems({ version: '1.2.0', packageVersion: '1.2.0', tag: 'v1.2.0', changelog }).some((p) => /not the first section/.test(p)), 'an older section is not released again');
assert.ok(problems({ version: '1.5.0', packageVersion: '1.5.0', changelog: `${changelog}\n## 1.5.0\n\n` }).some((p) => /empty|not the first/.test(p)), 'an empty section is refused');
assert.ok(problems({ version: 'next', packageVersion: 'next', changelog }).some((p) => /not a version/.test(p)));

// the command itself: prints the notes, writes them where asked, and fails with the reason
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-release-notes-'));
try {
  const version = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).version;
  const file = path.join(dir, 'CHANGELOG.md'); const out = path.join(dir, 'notes.md');
  fs.writeFileSync(file, `# Changelog\n\n## ${version}\n\nThis release.\n\n## 0.0.1\n\nAn older one.\n`);
  const tool = path.join(__dirname, '..', 'tools', 'release-notes.js');
  const good = spawnSync(process.execPath, [tool, '--tag', `v${version}`, '--changelog', file, '--out', out], { encoding: 'utf8' });
  assert.strictEqual(good.status, 0, good.stderr);
  assert.strictEqual(good.stdout, 'This release.\n');
  assert.strictEqual(fs.readFileSync(out, 'utf8'), 'This release.\n');
  const bad = spawnSync(process.execPath, [tool, '--tag', 'v99.0.0', '--changelog', file], { encoding: 'utf8' });
  assert.strictEqual(bad.status, 1);
  assert.ok(/does not match version/.test(bad.stderr), bad.stderr);
  const none = spawnSync(process.execPath, [tool, '--changelog', path.join(dir, 'missing.md')], { encoding: 'utf8' });
  assert.strictEqual(none.status, 1);
} finally { fs.rmSync(dir, { recursive: true, force: true }); }

console.log(JSON.stringify({ ok: true, test: 'release notes come from the changelog' }));
