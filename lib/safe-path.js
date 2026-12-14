'use strict';
/*
 * Paths taken from a case's manifest are data: a case folder or package can come from someone else.
 * Every read of a manifest path goes through inside(), which refuses a path that leaves the case
 * directory, lexically or through a link.
 */
const fs = require('node:fs');
const path = require('node:path');

const REAL_TTL_MS = 2000; const realDirs = new Map();
/** Where a directory resolves to (links followed), kept for two seconds. */
function realDir(dir) { const now = Date.now(); const c = realDirs.get(dir); if (c && now - c.at < REAL_TTL_MS) return c.real; const real = fs.realpathSync(dir); if (realDirs.size > 500) realDirs.clear(); realDirs.set(dir, { real, at: now }); return real; }

function inside(root, relativePath) {
  const base = path.resolve(String(root || ''));
  /* A manifest path is written with forward slashes. A backslash is read as a separator on every platform: on Linux and macOS it is an
     ordinary character in a name, so "..\\x" passed there as one name, while the same manifest checked on Windows leaves the case folder. */
  const rel = String(relativePath || '').replace(/\\/g, '/');
  if (!rel || path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel) || rel.includes('\0')) throw new Error(`Manifest path is not a path inside the case: ${rel.slice(0, 200)}`);
  const full = path.resolve(base, rel);
  if (full !== base && !full.startsWith(`${base}${path.sep}`)) throw new Error(`Manifest path escapes case directory: ${rel.slice(0, 200)}`);
  // The same check with far fewer file-system calls. It resolved the case directory and the file through every folder of
  // their paths on each call (some twenty calls into the file system for one file), and sealing a case with thousands of response
  // bodies spent a quarter of its time here. The resolved form of a directory is now kept for two seconds; a file that is not itself
  // a link is where its folder resolves to, and a file that is a link is resolved in full, as before.
  let st = null; try { st = fs.lstatSync(full); } catch (_) { st = null; }
  if (st) {
    const realBase = realDir(base); let actual = null;
    if (st.isSymbolicLink()) { try { actual = fs.realpathSync(full); } catch (_) { actual = null; /* a link that leads nowhere: as before, nothing to read through it */ } }
    else actual = full === base ? realBase : path.join(realDir(path.dirname(full)), path.basename(full));
    if (actual !== null && actual !== realBase && !actual.startsWith(`${realBase}${path.sep}`)) throw new Error(`Case file resolves outside case directory: ${rel.slice(0, 200)}`);
  }
  return full;
}

/** inside(), or null when the path is refused: for callers that skip a bad entry and carry on. */
function insideOrNull(root, relativePath) { try { return inside(root, relativePath); } catch (_) { return null; } }

module.exports = { inside, insideOrNull };
