#!/usr/bin/env node
'use strict';
const path = require('node:path');
const { recoverCase } = require('../lib/case-recovery');
const target = process.argv[2];
if (!target) { process.stderr.write('Usage: node tools/recover-case.js <unsealed-case-directory>\n'); process.exit(2); }
try { const result = recoverCase(path.resolve(target)); process.stdout.write(`${JSON.stringify({ ok: true, ...result, manifest: undefined }, null, 2)}\nRecovered (not sealed). Verify with: node tools/verify-case.js "${result.caseDir}"\n`); }
catch (error) { process.stderr.write(`Recovery failed: ${error.message}\n`); process.exit(1); }
