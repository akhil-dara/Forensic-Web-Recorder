#!/usr/bin/env node
'use strict';
// Prints the release notes of one version: that version's section of CHANGELOG.md, word for word.
// The release workflow runs it before anything is built, so a tag with no changelog section, or a tag that
// disagrees with package.json, stops there.
//
// Usage: node tools/release-notes.js [version] [--tag vX.Y.Z] [--changelog file] [--out file]
//   version      defaults to the version in package.json
//   --tag        the pushed tag; it must be "v" followed by the version in package.json
//   --changelog  defaults to CHANGELOG.md beside package.json
//   --out        write the notes to this file as well as printing them
const fs = require('node:fs');
const path = require('node:path');

/** The lines under "## <version>" up to the next "## " heading, without leading or trailing blank lines. Null when the changelog has no such section. */
function sectionOf(changelog, version) {
  const out = []; let inside = false; let found = false;
  for (const line of String(changelog).split(/\r?\n/)) {
    if (/^## /.test(line)) { if (inside) break; if (line.trim() === `## ${version}`) { inside = true; found = true; } continue; }
    if (inside) out.push(line);
  }
  if (!found) return null;
  while (out.length && !out[0].trim()) out.shift();
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out.join('\n');
}

/** Every version the changelog has a section for, newest first as written. */
function versionsIn(changelog) { return String(changelog).split(/\r?\n/).filter((l) => /^## /.test(l)).map((l) => l.slice(3).trim()); }

/** What stops a release, as sentences. Empty when the tag, package.json and the changelog agree. */
function problems({ version, packageVersion, tag, changelog }) {
  const found = [];
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(String(version))) found.push(`"${version}" is not a version such as 1.2.3`);
  if (tag !== undefined && tag !== `v${packageVersion}`) found.push(`tag ${tag} does not match version ${packageVersion} in package.json (expected v${packageVersion})`);
  const notes = sectionOf(changelog, version);
  if (notes === null) found.push(`CHANGELOG.md has no "## ${version}" section`);
  else if (!notes.trim()) found.push(`the "## ${version}" section of CHANGELOG.md is empty`);
  const listed = versionsIn(changelog);
  if (notes !== null && listed.length && listed[0] !== String(version)) found.push(`"## ${version}" is not the first section of CHANGELOG.md (the first is "## ${listed[0]}"): the newest release goes first`);
  return found;
}

if (require.main === module) {
  const args = process.argv.slice(2); const opt = {}; const rest = [];
  for (let i = 0; i < args.length; i += 1) { if (['--tag', '--changelog', '--out'].includes(args[i])) { opt[args[i].slice(2)] = args[i + 1]; i += 1; } else rest.push(args[i]); }
  const root = path.join(__dirname, '..');
  const packageVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const version = rest[0] || packageVersion;
  const changelogFile = opt.changelog || path.join(root, 'CHANGELOG.md');
  if (!fs.existsSync(changelogFile)) { process.stderr.write(`No changelog at ${changelogFile}\n`); process.exit(1); }
  const changelog = fs.readFileSync(changelogFile, 'utf8');
  const found = problems({ version, packageVersion, tag: opt.tag, changelog });
  if (found.length) { for (const p of found) process.stderr.write(`${p}\n`); process.exit(1); }
  const notes = `${sectionOf(changelog, version)}\n`;
  if (opt.out) fs.writeFileSync(opt.out, notes);
  process.stdout.write(notes);
}

module.exports = { sectionOf, versionsIn, problems };
