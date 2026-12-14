#!/usr/bin/env node
'use strict';
// Gets an independent time-stamp (RFC 3161) for a sealed case, or for any file such as a .webcase.zip.
//
//   node tools/timestamp-case.js <case folder>      writes seal.json.tsr beside seal.json, over the SHA-256 of seal.json
//   node tools/timestamp-case.js <file>             writes <file>.tsr beside the file, over the SHA-256 of the file
//   --tsa <address>   the time-stamping authority to ask (may be given more than once; otherwise the built-in ones are asked in turn)
//   --force           replace a .tsr that is already there
//
// Only the SHA-256 is sent. The seal does not list seal.json.tsr (it is made from the seal), so adding it leaves a sealed case verifying as before.
// To check the result without this program:  openssl ts -verify -data <file> -in <file>.tsr -CAfile <the authority's root certificate>
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { stampDigest, DEFAULT_AUTHORITIES } = require('../lib/time-stamp');

const args = process.argv.slice(2); const authorities = []; const rest = []; let force = false;
for (let i = 0; i < args.length; i += 1) { if (args[i] === '--tsa') { authorities.push(args[i + 1]); i += 1; } else if (args[i] === '--force') force = true; else rest.push(args[i]); }
const fail = (message, code = 2) => { process.stderr.write(`${message}\n`); process.exit(code); };
if (rest.length !== 1 || authorities.some((a) => !/^https?:\/\//i.test(String(a)))) fail('Usage: node tools/timestamp-case.js <case folder | file> [--tsa <http(s) address>] [--force]');

function sha256Of(file) { const hash = crypto.createHash('sha256'); const fd = fs.openSync(file, 'r'); try { const buf = Buffer.allocUnsafe(1 << 20); let n; while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, n)); } finally { fs.closeSync(fd); } return hash.digest('hex'); }

(async () => {
  let target = path.resolve(rest[0]);
  if (!fs.existsSync(target)) fail(`Not found: ${target}`);
  if (fs.statSync(target).isDirectory()) { const seal = path.join(target, 'seal.json'); if (!fs.existsSync(seal)) fail('This folder has no seal.json: only a sealed case can be time-stamped. Finish the case first.'); target = seal; }
  const out = `${target}.tsr`;
  if (fs.existsSync(out) && !force) fail(`${out} is already there. Use --force to replace it.`);
  const digest = sha256Of(target);
  const got = await stampDigest(digest, { authorities: authorities.length ? authorities : DEFAULT_AUTHORITIES });
  for (const a of got.attempts) process.stdout.write(`not used: ${a.url}: ${a.error}\n`);
  if (!got.ok) fail('No time-stamp was written.', 1);
  fs.writeFileSync(out, got.reply, { mode: 0o600 });
  const r = got.result;
  process.stdout.write(`${path.basename(target)} SHA-256 ${digest}\ntime-stamped ${r.gen_time.replace('T', ' ').replace(/(\.\d+)?Z$/, ' UTC')} by ${r.authority}\nserial ${r.serial} · asked ${got.url}\nchain ${r.anchored ? `ends in a root this program ships with (${r.anchor})` : 'does not end in a root this program ships with'}\nwritten: ${out}\ncheck without this program: openssl ts -verify -data "${path.basename(target)}" -in "${path.basename(out)}" -CAfile <the authority's root certificate>\n`);
})().catch((error) => fail(`Time-stamping failed: ${error.message}`, 1));
