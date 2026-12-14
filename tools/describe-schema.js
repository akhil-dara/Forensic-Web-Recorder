#!/usr/bin/env node
'use strict';
// Derive a field inventory of the event journal from one or more cases (for SIEM parsers and documentation).
// Usage: node tools/describe-schema.js <case-dir> [<case-dir> ...] [--markdown]
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const args = process.argv.slice(2);
const dirs = args.filter((a) => !a.startsWith('--'));
const markdown = args.includes('--markdown');
if (!dirs.length) { process.stderr.write('Usage: node tools/describe-schema.js <case-dir> [...] [--markdown]\n'); process.exit(2); }
const RESERVED = ['event_id', 'event_sequence', 'event_schema_version', 'type', 'timestamp_utc', 'monotonic_ms', 'monotonic_ns', 'monotonic_clock', 'previous_event_hash', 'event_hash'];
const types = {};
function typeOf(v) { return v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v; }
for (const dir of dirs) {
  const root = path.resolve(dir);
  const gz = path.join(root, 'events.ndjson.gz'); const raw = path.join(root, 'events.ndjson');
  const text = fs.existsSync(gz) ? zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8') : fs.readFileSync(raw, 'utf8');
  for (const line of text.split('\n')) { if (!line) continue; let e; try { e = JSON.parse(line); } catch (_) { continue; } const entry = types[e.type] || (types[e.type] = { count: 0, fields: {}, sources: {} }); entry.count += 1; if (e.source_id) entry.sources[e.source_id] = (entry.sources[e.source_id] || 0) + 1; for (const [k, v] of Object.entries(e)) { if (RESERVED.includes(k)) continue; const f = entry.fields[k] || (entry.fields[k] = { count: 0, types: {}, example: undefined }); f.count += 1; f.types[typeOf(v)] = (f.types[typeOf(v)] || 0) + 1; if (f.example === undefined && v !== null && v !== '' && typeof v !== 'object') f.example = String(v).slice(0, 60); } }
}
const names = Object.keys(types).sort();
if (!markdown) { process.stdout.write(`${JSON.stringify({ reserved_fields: RESERVED, event_types: Object.fromEntries(names.map((n) => [n, types[n]])) }, null, 2)}\n`); process.exit(0); }
const out = [];
out.push('# Event journal schema (derived)', '', `Derived from ${dirs.length} case(s) with \`tools/describe-schema.js\`. Every event carries the reserved provenance fields \`${RESERVED.join('`, `')}\` assigned by the journal (callers cannot override them). Field presence is per event type; "always" means present on every observed event of that type.`, '');
for (const name of names) { const t = types[name]; out.push(`## \`${name}\``, '', `${t.count} observed${Object.keys(t.sources).length ? ` · source: ${Object.keys(t.sources).join(', ')}` : ''}`, '', '| Field | Presence | Type | Example |', '|---|---|---|---|'); for (const [k, f] of Object.entries(t.fields).sort((a, b) => a[0].localeCompare(b[0]))) out.push(`| \`${k}\` | ${f.count === t.count ? 'always' : `${Math.round(f.count / t.count * 100)}%`} | ${Object.keys(f.types).join('/')} | ${f.example === undefined ? '' : `\`${f.example.replace(/\|/g, '\\|')}\``} |`); out.push(''); }
process.stdout.write(`${out.join('\n')}\n`);
