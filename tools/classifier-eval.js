'use strict';
// Scores the recorder's clipboard classifier (app/page-preload.js classify) on a labelled corpus.
// Usage: node tools/classifier-eval.js <corpus.jsonl> [--misses N] [--fps N]
// Corpus lines: {"label":"malicious"|"benign","source":"...","text":"..."}. Prints counts and shapes only, never the commands.
const fs = require('node:fs');
const path = require('node:path');

const [corpusPath, ...flags] = process.argv.slice(2);
if (!corpusPath) { console.error('Usage: node tools/classifier-eval.js <corpus.jsonl> [--misses N] [--fps N]'); process.exit(2); }
const opt = (name) => { const i = flags.indexOf(name); return i >= 0 ? Number(flags[i + 1] || 10) : 0; };
const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'page-preload.js'), 'utf8');
const extract = (fname) => { const start = src.indexOf(`function ${fname}(`); if (start < 0) return null; let depth = 0; for (let i = src.indexOf('{', start); i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}') { depth--; if (!depth) return src.slice(start, i + 1); } } return null; };
const helpers = ['commandSignals', 'assessCommand'].map(extract).filter(Boolean).join('\n');
const classify = new Function(`${helpers}\n${extract('classify')}; return classify;`)();
const signalsOf = helpers ? new Function(`${helpers}; return commandSignals;`)() : null;
const assess = /assessCommand/.test(helpers) ? new Function(`${helpers}; return assessCommand;`)() : null;
const riskStats = { malicious_high: 0, malicious_command: 0, benign_high: 0, benign_command: 0 }; const benignHigh = [];
const flagged = (c) => /powershell|command|shell|encoded/.test(c);
// shape: letters -> a, digits -> 9, keeps punctuation, so a line can be discussed without printing the payload
const shape = (t) => String(t).replace(/[A-Za-z]/g, 'a').replace(/[0-9]/g, '9').replace(/a{3,}/g, 'aaa').slice(0, 90);
const rows = fs.readFileSync(corpusPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const by = {}; const misses = []; const fps = []; const sig = {};
for (const r of rows) {
  const c = classify(r.text); const hit = flagged(c); const k = `${r.source}|${r.label}`;
  const b = by[k] || (by[k] = { n: 0, flagged: 0 }); b.n++; if (hit) b.flagged++;
  if (r.label === 'malicious' && !hit) misses.push(r); if (r.label === 'benign' && hit) fps.push({ ...r, c });
  if (signalsOf && hit) for (const s of signalsOf(r.text)) sig[s] = (sig[s] || 0) + 1;
  if (assess) { const a = assess(r.text); if (a.risk !== 'none') riskStats[`${r.label}_${a.risk}`]++; if (r.label === 'benign' && a.risk === 'high') benignHigh.push({ ...r, sig: a.signals.join('+') }); }
}
const mal = rows.filter((r) => r.label === 'malicious'); const ben = rows.filter((r) => r.label === 'benign');
const report = { recall: +(1 - misses.length / mal.length).toFixed(4), malicious: mal.length, missed: misses.length, benign: ben.length, false_positives: fps.length, by_source: by, signals_on_flagged: sig, risk: riskStats };
console.log(JSON.stringify(report, null, 1));
if (opt('--misses')) misses.slice(0, opt('--misses')).forEach((m) => console.log('MISS', m.source, shape(m.text)));
if (opt('--benign-high')) benignHigh.slice(0, opt('--benign-high')).forEach((m) => console.log('BHI ', m.source, m.sig, shape(m.text)));
if (opt('--fps')) fps.slice(0, opt('--fps')).forEach((m) => console.log('FP  ', m.source, m.c, shape(m.text)));
