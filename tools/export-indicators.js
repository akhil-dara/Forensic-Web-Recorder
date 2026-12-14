#!/usr/bin/env node
'use strict';
// Export indicators and observations from a case for SIEM/threat-intel pipelines without opening the viewer.
// Usage: node tools/export-indicators.js <case-directory> [--format json|csv|stix-lite] [--out file]
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const model = require('../lib/case-model');

const args = process.argv.slice(2);
let format = 'json'; let out = null; const positional = [];
for (let i = 0; i < args.length; i++) { if (args[i] === '--format') format = args[++i] || 'json'; else if (args[i] === '--out') out = args[++i] || null; else if (args[i].startsWith('--')) { process.stderr.write(`Unknown option ${args[i]}\n`); process.exit(2); } else positional.push(args[i]); }
const target = positional[0];
if (!target || !['json', 'csv', 'stix-lite'].includes(format)) { process.stderr.write('Usage: node tools/export-indicators.js <case-directory> [--format json|csv|stix-lite] [--out file]\n'); process.exit(2); }
const root = path.resolve(target);
if (!fs.existsSync(path.join(root, 'manifest.json'))) { process.stderr.write(`No manifest.json in ${root} (unsealed case? run tools/recover-case.js first)\n`); process.exit(1); }
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
const gz = path.join(root, 'events.ndjson.gz'); const raw = path.join(root, 'events.ndjson');
const text = fs.existsSync(gz) ? zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8') : fs.readFileSync(raw, 'utf8');
const events = text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
const built = model.buildCaseModel({ manifest, events, artifacts: (manifest.artifacts || []).filter((a) => a.artifact_id) });
const indicators = model.extractIndicators(built, events);
const observations = model.deriveObservations(built, events, indicators);
const payload = { case_id: manifest.case_id, generated_utc: new Date().toISOString(), derived: true, authoritative_source: 'events.ndjson.gz', sealed: !manifest.recovered && fs.existsSync(path.join(root, 'seal.json')), recovered: Boolean(manifest.recovered), acquisition: manifest.capture_health?.summary, summary: indicators.summary, hosts: indicators.hosts, ips: indicators.ips, urls: indicators.urls, redirects: indicators.redirects, files: indicators.files, clipboard: indicators.clipboard, credential_inputs: indicators.credential_inputs.map((c) => ({ ...c, hash: undefined })), popups: indicators.popups, sockets: indicators.sockets, rpc: indicators.rpc, permissions: indicators.permissions, observations: observations.map((o) => ({ id: o.id, weight: o.weight, title: o.title, detail: o.detail, tab_id: o.tab_id, event_ids: o.event_indexes.map((i) => events[i]?.event_id).filter(Boolean) })) };
let output;
if (format === 'csv') {
  const rows = [['type', 'value', 'first_seen_utc', 'context']];
  indicators.hosts.forEach((h) => rows.push(['domain', h.host, new Date(h.first_ms).toISOString(), `${h.requests} requests; ${h.address_spaces.join('/')}; ${h.servers.join('/')}`]));
  indicators.ips.forEach((i) => rows.push(['ipv4', i.ip, new Date(i.first_ms).toISOString(), `${i.address_space}; hosts ${i.hosts.join(' ')}`]));
  indicators.urls.forEach((u) => rows.push(['url', u.url, new Date(u.first_ms).toISOString(), `${u.visits} visits`]));
  indicators.files.forEach((f) => rows.push(['sha256', f.sha256, new Date(f.ms).toISOString(), `${f.filename} from ${f.url}`]));
  const cell = (v) => { let t = String(v); if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`; return /[",\n\r\t']/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  output = rows.map((r) => r.map(cell).join(',')).join('\n');
} else if (format === 'stix-lite') {
  const objects = [];
  indicators.hosts.forEach((h) => objects.push({ type: 'indicator', pattern_type: 'stix', pattern: `[domain-name:value = '${h.host}']`, valid_from: new Date(h.first_ms).toISOString(), name: `Host contacted during ${manifest.case_id}`, description: `${h.requests} requests; address space ${h.address_spaces.join('/')}` }));
  indicators.ips.forEach((i) => objects.push({ type: 'indicator', pattern_type: 'stix', pattern: `[ipv4-addr:value = '${i.ip}']`, valid_from: new Date(i.first_ms).toISOString(), name: `Remote address during ${manifest.case_id}` }));
  indicators.files.forEach((f) => objects.push({ type: 'indicator', pattern_type: 'stix', pattern: `[file:hashes.'SHA-256' = '${f.sha256}']`, valid_from: new Date(f.ms).toISOString(), name: f.filename }));
  output = JSON.stringify({ type: 'bundle', note: 'STIX-like objects derived from observed activity; they are observations from one recording, not curated threat intelligence.', case_id: manifest.case_id, objects }, null, 2);
} else output = JSON.stringify(payload, null, 2);
if (out) { fs.writeFileSync(path.resolve(out), output); process.stdout.write(`${JSON.stringify({ ok: true, out: path.resolve(out), hosts: indicators.hosts.length, observations: observations.length })}\n`); } else process.stdout.write(`${output}\n`);
