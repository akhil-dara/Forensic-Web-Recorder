#!/usr/bin/env node
'use strict';
// Writes the case report for an existing case with the current report code.
//   node tools/render-report.js <case-directory> [output.html]            HTML only
//   npx electron tools/render-report.js <case-directory> --pdf            HTML and PDF
// Output defaults to <case>.report.html beside the case directory, so a sealed directory keeps matching its seal.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { renderCaseReport } = require('../lib/case-report');

const args = process.argv.slice(process.versions.electron ? 2 : 2).filter((a) => !/^--/.test(a) && !/render-report\.js$/.test(a));
const wantPdf = process.argv.includes('--pdf');
const caseDir = args[0];
if (!caseDir) { process.stderr.write('Usage: node tools/render-report.js <case-directory> [output.html] [--pdf with electron]\n'); process.exit(2); }
const root = path.resolve(caseDir);
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const gz = path.join(root, 'events.ndjson.gz');
const text = fs.existsSync(gz) ? zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8') : fs.readFileSync(path.join(root, 'events.ndjson'), 'utf8');
const events = text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
let seal = null; try { seal = JSON.parse(fs.readFileSync(path.join(root, 'seal.json'), 'utf8')); } catch (_) { seal = null; }
const output = path.resolve(args[1] || path.join(path.dirname(root), `${path.basename(root)}.report.html`));
fs.writeFileSync(output, renderCaseReport(manifest, events, (manifest.artifacts || []).filter((a) => a.artifact_id), { caseDir: root, seal }), { mode: 0o600 });
const done = (extra) => { process.stdout.write(`${JSON.stringify({ ok: true, output, events: events.length, ...extra })}\n`); };
if (!wantPdf) done({});
else {
  if (!process.versions.electron) { process.stderr.write('--pdf needs Electron: npx electron tools/render-report.js <case-directory> --pdf\n'); process.exit(2); }
  const { app } = require('electron'); const { printReportPdf } = require('../app/report-pdf');
  app.whenReady().then(() => printReportPdf(output, manifest.case_id)).then((buffer) => { const pdf = output.replace(/\.html?$/i, '.pdf'); fs.writeFileSync(pdf, buffer, { mode: 0o600 }); done({ pdf, pdf_bytes: buffer.length }); app.quit(); }).catch((error) => { process.stderr.write(`${error.stack || error}\n`); app.exit(1); });
}
