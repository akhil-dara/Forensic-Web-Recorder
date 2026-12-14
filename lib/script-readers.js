'use strict';
// Reading a script for what it does, at capture only: a response body that is a PowerShell script, what such a script's
// text fetches, saves, starts and sends, and a kept download that is a Windows Script Host or PowerShell script (round
// 117). Read as text, never run. Kept apart from lib/lure-patterns.js since That file is embedded in every case viewer and
// in the page hook, and the signs written out here (call names of PowerShell and Windows Script Host) made a viewer file read, to a
// program that guards files, as the thing the recorder looks for.
// What a PowerShell script's text does, read out of it and never run: what it fetches and where it saves it, what it
// starts and how, and what it sends where. Simple $name = "text" assignments are filled in once; all else stays as it is written.
const PS_SYSTEM_NAMES = /^(?:svchost|explorer|lsass|csrss|winlogon|services|smss|conhost|dllhost|taskhostw|runtimebroker|spoolsv|wininit|dwm|ctfmon|sihost|fontdrvhost|searchindexer|rundll32|regsvr32|wuauclt|taskmgr)\.exe$/i;
const PS_ARG = '(?:"[^"\\n]*"|\'[^\'\\n]*\'|\\([^)\\n]*\\)|[^\\s;|)}]+)';
function psActions(t) {
  const vars = {}; let m; let nv = 0; const VAR = /\$([a-z_][a-z0-9_]*)\s*=\s*(?:"([^"\n]{1,400})"|'([^'\n]{1,400})')/gi;
  while ((m = VAR.exec(t)) && nv++ < 80) { const n = m[1].toLowerCase(); if (!Object.prototype.hasOwnProperty.call(vars, n)) vars[n] = m[2] != null ? m[2] : m[3]; }
  const sub = (s) => String(s).replace(/\$([a-z_][a-z0-9_]*)(?![a-z0-9_]*:)/gi, (all, n) => (Object.prototype.hasOwnProperty.call(vars, n.toLowerCase()) ? vars[n.toLowerCase()] : all));
  const val = (tok) => { let s = String(tok == null ? '' : tok).trim(); if (/^\(.*\)$/.test(s)) s = s.slice(1, -1).trim(); s = s.replace(/["']\s*\+\s*["']/g, '').replace(/["']\s*\+\s*(?=\$)/g, '').replace(/(\$[a-z_][\w:]*)\s*\+\s*["']/gi, '$1').replace(/^["']|["']$/g, ''); return sub(s).slice(0, 300); };
  const URL_RE = /https?:\/\/[^\s"'<>)]+/i; const lineOf = (i) => { const a = t.lastIndexOf('\n', i) + 1; let b = t.indexOf('\n', i); if (b < 0) b = t.length; return t.slice(a, Math.min(b, a + 2000)); };
  const TOLD = [[/\$env:computername|\[(?:system\.)?environment\]::machinename|\bhostname\b/i, 'computer name'], [/\$env:username|\[(?:system\.)?environment\]::username|\bwhoami\b/i, 'user name'], [/\$env:userdomain/i, 'domain name']];
  const fetches = []; const runs = []; const sends = []; const fk = {}; const rk = {}; const sk = {};
  const addFetch = (urlTok, outTok, at) => { const expr = val(urlTok); const um = URL_RE.exec(expr); if (!um) return; const told = TOLD.filter((x) => x[0].test(expr)).map((x) => x[1]);
    if (told.length) { const base = um[0].split('?')[0].slice(0, 300); if (!sk[base] && sends.length < 8) { sk[base] = true; sends.push({ url: base, values: told }); } return; }
    const saved = outTok ? val(outTok) : ''; const key = um[0] + '|' + saved; if (fk[key] || fetches.length >= 8) return; fk[key] = true; const o = { url: um[0].slice(0, 300) }; if (saved) o.saved_as = saved; else if (/\b(?:iex|invoke-expression)\b/i.test(lineOf(at))) o.run_as_code = true; fetches.push(o); };
  const each = (src, fn) => { const re = new RegExp(src, 'gi'); let x; let n = 0; while ((x = re.exec(t)) && n++ < 200) fn(x); };
  each('\\b(?:iwr|invoke-webrequest|irm|invoke-restmethod|curl(?:\\.exe)?|wget)\\s+(?:-uri\\s+)?(' + PS_ARG + ')([^\\n;}]*)', (x) => { const o = new RegExp('-(?:outfile|o)\\s+(' + PS_ARG + ')', 'i').exec(x[2] || ''); addFetch(x[1], o && o[1], x.index); });
  each('certutil(?:\\.exe)?\\s+-urlcache\\s+(?:-split\\s+)?-f\\s+(' + PS_ARG + ')\\s+(' + PS_ARG + ')', (x) => addFetch(x[1], x[2], x.index));
  each('\\.downloadfile\\(\\s*(' + PS_ARG + ')\\s*,\\s*(' + PS_ARG + ')\\s*\\)', (x) => addFetch(x[1], x[2], x.index));
  each('\\.downloadstring\\(\\s*(' + PS_ARG + ')\\s*\\)', (x) => addFetch(x[1], null, x.index));
  each('start-bitstransfer\\b([^\\n;}]*)', (x) => { const a = new RegExp('-source\\s+(' + PS_ARG + ')', 'i').exec(x[1]); const b = new RegExp('-destination\\s+(' + PS_ARG + ')', 'i').exec(x[1]); if (a) addFetch(a[1], b && b[1], x.index); });
  each('\\bstart-process\\s+(?:-filepath\\s+)?(' + PS_ARG + ')([^\\n;}]*)', (x) => { const target = val(x[1]); if (!target || /^-/.test(target) || rk[target] || runs.length >= 8) return; rk[target] = true; const tail = x[2] || ''; const am = new RegExp('-argumentlist\\s+(' + PS_ARG + ')', 'i').exec(tail) || /^\s+("[^"\n]*"|'[^'\n]*')/.exec(tail); const o = { target: target }; if (am) o.arguments = val(am[1]); if (/-w(?:indowstyle)?\s+hidden\b/i.test(tail)) o.hidden = true; runs.push(o); });
  if (!fetches.length && !runs.length && !sends.length) return null; const res = { fetches: fetches, runs: runs, sends: sends };
  const sysn = fetches.map((f) => f.saved_as || '').concat(runs.map((r) => r.target)).map((p) => String(p).split(/[\\/]/).pop()).find((n) => PS_SYSTEM_NAMES.test(n)); if (sysn) res.system_name = sysn;
  return res;
}
/**
 * A response body that is a PowerShell script (what a pasted ClickFix command fetches and runs). Read as text, never run.
 * Two signs or more are needed, and a body that starts as an HTML document is left out. Obfuscated when it builds its names with
 * the format operator or breaks them with backticks.
 */
function scanBodyForScriptPayload(text) {
  const t = String(text || '').slice(0, 400000); if (t.length < 40 || /<!doctype html|<html[\s>]|<head[\s>]|<body[\s>]/i.test(t.slice(0, 4000))) return null;
  const sig = []; const add = (name, re) => { if (re.test(t)) sig.push(name); };
  add('type accelerators ([type], [byte[]], [System.\u2026])', /\[(?:type|byte\[\]|char\[\]|system\.[a-z.]+|convert|text\.encoding|reflection\.assembly|scriptblock)\]/i);
  add('the format operator building strings ("{1}{0}" -f \u2026)', /"(?:\{\d+\}){2,}"\s*-f\s*['"]/i);
  add('backtick-broken names (${a`b})', /\$\{[a-z0-9]*`[a-z0-9`]+\}/i);
  add('FromBase64String', /frombase64string/i);
  add('Invoke-Expression or iex', /\b(?:invoke-expression|iex)\b/i);
  add('New-Object', /\bnew-object\s+[a-z]/i);
  add('a fetch (DownloadString, DownloadFile, Invoke-WebRequest, Invoke-RestMethod, certutil -urlcache or BITS)', /\.downloadstring\(|\.downloadfile\(|\binvoke-webrequest\b|\biwr\s|\binvoke-restmethod\b|\birm\s|net\.webclient|certutil(?:\.exe)?\s+-urlcache|start-bitstransfer|bitsadmin\s+\/transfer/i);
  add('a start of a program (Start-Process)', /\bstart-process\b|\[(?:system\.)?diagnostics\.process\]::start/i);
  add('a hidden window (-WindowStyle Hidden)', /-w(?:indowstyle)?\s+hidden\b/i);
  add('paths under $env: (TEMP, APPDATA, \u2026)', /\$env:(?:temp|tmp|appdata|localappdata|programdata|public|userprofile)\b/i);
  add('an antivirus exclusion (Add-MpPreference)', /\badd-mppreference\b/i);
  add('a scheduled task or a Run key', /\bregister-scheduledtask\b|\bschtasks(?:\.exe)?\s+\/create|currentversion\\run\b/i);
  add('-bxor on data', /-bxor\b/i);
  if (sig.length < 2) return null;
  const obf = sig.some((x) => /format operator|backtick/.test(x));
  // A text that tells a reader which commands to type is not a script. Lines that begin as a sentence does are counted.
  const lines = t.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 400); const prose = lines.filter((l) => /^[A-Z][a-z]+(?:,? [a-z]+){3,}/.test(l)).length;
  if (!obf && lines.length && prose * 2 >= lines.length) return null;
  const res = { language: 'PowerShell', obfuscated: obf, signals: sig.slice(0, 10) }; const actions = psActions(t); if (actions) res.actions = actions;
  return res;
}
// A file a page handed over that is a script (a Windows Script Host .js or .vbs, or PowerShell), read for what its text
// does and never run: the requests it makes (method, address, the length of a body it sends, whether it reads the reply and has a
// call that runs text as code), what it starts, where it saves. Simple name = "text" assignments are filled in once.
function scanScriptFileForActions(text, fileName) {
  const t = String(text || '').slice(0, 600000); if (t.length < 40 || /^\s*<(?:!doctype|html)/i.test(t)) return null; const name = String(fileName || '');
  const sig = []; const add = (n, re) => { if (re.test(t)) sig.push(n); };
  add('an object made by name (ActiveXObject, CreateObject)', /ActiveXObject|\bCreateObject\s*\(|\bGetObject\s*\(/);
  add('an HTTP request object (XMLHTTP, WinHttp)', /MSXML2\.(?:Server)?XMLHTTP|Microsoft\.XMLHTTP|WinHttp\.WinHttpRequest/i);
  add('a shell object (WScript.Shell, Shell.Application)', /WScript\.Shell|Shell\.Application/i);
  add('a file or stream object (FileSystemObject, ADODB.Stream)', /Scripting\.FileSystemObject|ADODB\.Stream/i);
  add('text run as code (eval, new Function, execScript, ExecuteGlobal)', /\beval\s*\(|new\s+Function\s*\(|\bexecScript\s*\(|\bExecuteGlobal\b/);
  add('the reply of a request read (responseText, responseBody)', /response(?:Text|Body)/);
  if (!(sig.length >= 2 && /ActiveXObject|\bCreateObject\s*\(|\bGetObject\s*\(|WScript\./.test(t))) { const ps = scanBodyForScriptPayload(t); return ps && ps.actions ? { language: 'PowerShell', signals: ps.signals, actions: ps.actions } : null; }
  const vars = {}; let m; let nv = 0; const VAR = /([A-Za-z_$][\w$]*)\s*=\s*(?:"([^"\n]{1,600})"|'([^'\n]{1,600})')/g; while ((m = VAR.exec(t)) && nv++ < 120) { if (!Object.prototype.hasOwnProperty.call(vars, m[1])) vars[m[1]] = m[2] != null ? m[2] : m[3]; }
  const val = (tok) => { const s = String(tok || '').trim(); const lit = /^"([^"]*)"$|^'([^']*)'$/.exec(s); if (lit) return lit[1] != null ? lit[1] : lit[2]; return Object.prototype.hasOwnProperty.call(vars, s) ? vars[s] : ''; };
  const codeCall = (/new\s+Function\s*\(/.exec(t) && 'new Function') || (/\beval\s*\(/.exec(t) && 'eval') || (/\bexecScript\s*\(/.exec(t) && 'execScript') || (/\bExecuteGlobal\b/.exec(t) && 'ExecuteGlobal') || ''; const readsReply = /response(?:Text|Body)/.test(t);
  const sendM = /(?:\.\s*send|\[\s*['"]send['"]\s*\])\s*\(?\s*(?:"([^"\n]*)"|'([^'\n]*)')/i.exec(t); const bodyLen = sendM ? String(sendM[1] != null ? sendM[1] : sendM[2]).length : 0;
  const fetches = []; const seen = {}; const OPEN = /(?:\.\s*open|\[\s*['"]open['"]\s*\])\s*\(?\s*["'](GET|POST|PUT|HEAD)["']\s*,\s*("[^"\n]*"|'[^'\n]*'|[A-Za-z_$][\w$]*)/gi;
  while ((m = OPEN.exec(t)) && fetches.length < 8) { const url = val(m[2]); if (!/^https?:\/\//i.test(url) || seen[url]) continue; seen[url] = true; const o = { url: url.slice(0, 400), method: m[1].toUpperCase() }; if (bodyLen && o.method !== 'GET') o.body_length = bodyLen; if (readsReply && codeCall) { o.run_as_code = true; o.code_call = codeCall; } fetches.push(o); }
  const runs = []; const RUN = /\.\s*(?:Run|Exec|ShellExecute)\s*\(?\s*(?:"([^"\n]{1,400})"|'([^'\n]{1,400})')/g; while ((m = RUN.exec(t)) && runs.length < 8) runs.push({ target: String(m[1] != null ? m[1] : m[2]).slice(0, 300) });
  const saves = []; const SAVE = /\.\s*SaveToFile\s*\(?\s*(?:"([^"\n]{1,300})"|'([^'\n]{1,300})')/g; while ((m = SAVE.exec(t)) && saves.length < 4) saves.push(String(m[1] != null ? m[1] : m[2]));
  const res = { language: /\.vb[se]$/i.test(name) || (/\bCreateObject\s*\(/.test(t) && !/\bvar\s|function\s*\(|=>/.test(t)) ? 'VBScript' : 'JScript', signals: sig.slice(0, 8), actions: { fetches: fetches, runs: runs } }; if (saves.length) res.actions.saves = saves;
  return res;
}
// Code that looks a host up on a blockchain and can add a script to the page. A fake installer page held an inline script
// that, on the first click of a button, asked an Ethereum name record for a host and loaded a script from it; nothing was clicked,
// nothing ran, and the case read clear. One script (an inline block of a page, or a script file of at most 200 KB) must hold both a
// contract call and a script element made, so a wallet library bundled with a page's loader is not read. Text only, never run.
const CHAIN_RPC_HOST = /rpc|publicnode|infura|alchemy|ankr|dataseed|llamarpc|drpc|quiknode|blastapi|blockpi|chainstack|nodereal|binance|bsc|polygon|arbitrum|base\.org|optimism|avax/i;
function scanCodeForChainLookup(text, mime) {
  const t = String(text || '').slice(0, 2097152); const html = /html/i.test(String(mime || '')) || /^\s*<(?:!doctype|html|head|body|script)/i.test(t);
  const units = []; if (html) { const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi; let m; let n = 0; while ((m = re.exec(t)) && n < 400) { n++; if (m[2].trim()) units.push({ where: 'inline script ' + n, attrs: m[1], code: m[2] }); } } else units.push({ where: 'script', attrs: '', code: t });
  const out = [];
  for (const u of units) {
    if (u.code.length > 204800 || !/["'`]eth_call["'`]/.test(u.code) || !/createElement\s*\(\s*["'`]script["'`]\s*\)/i.test(u.code)) continue;
    const attributes = {}; let am; const AT = /\b(data-[\w-]{1,40})\s*=\s*(?:"([^"]{0,200})"|'([^']{0,200})')/g; while ((am = AT.exec(u.attrs)) && Object.keys(attributes).length < 10) attributes[am[1].toLowerCase()] = String(am[2] != null ? am[2] : am[3]).slice(0, 100);
    const both = u.attrs + '\n' + u.code; const rpcUrls = []; const seenU = {}; let um; const URL_RE = /["'`](https?:\/\/[^"'`\s<>]{4,300})["'`]/g;
    while ((um = URL_RE.exec(both)) && rpcUrls.length < 6) { let host = ''; try { host = new URL(um[1]).hostname.toLowerCase(); } catch (_) { continue; } if (seenU[um[1]] || !CHAIN_RPC_HOST.test(host + new URL(um[1]).pathname)) continue; seenU[um[1]] = true; rpcUrls.push(um[1]); }
    const rpcHosts = []; rpcUrls.forEach((x) => { const h = new URL(x).hostname.toLowerCase(); if (rpcHosts.indexOf(h) < 0) rpcHosts.push(h); });
    const names = []; let nm; const NAME = /["'`]((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+eth)["'`]/gi; while ((nm = NAME.exec(both)) && names.length < 6) { const v = nm[1].toLowerCase(); if (names.indexOf(v) < 0) names.push(v); }
    const contracts = []; let cm; const ADDR = /\b0x[0-9a-fA-F]{40}\b/g; while ((cm = ADDR.exec(both)) && contracts.length < 6) { const v = cm[0].toLowerCase(); if (!/^0x0{40}$/.test(v) && contracts.indexOf(v) < 0) contracts.push(v); }
    const signals = ['a contract call', 'a script element made'];
    if (/0x59d1d43c/i.test(u.code)) signals.push('a name-record text read');
    if (/0x0{11}c2e074ec69a0dfb2997ba6c7d2e1e/i.test(both)) signals.push('the name registry’s address');
    if (/\.src\s*=/.test(u.code)) signals.push('a script address set');
    if (/\b(?:eval|Function)\s*\(/.test(u.code)) signals.push('text run as code');
    out.push({ where: u.where, rpc_urls: rpcUrls, rpc_hosts: rpcHosts, names, contracts, attributes, signals, code_length: u.code.length });
    if (out.length >= 4) break;
  }
  return out;
}
module.exports = { scanBodyForScriptPayload, psActions, scanScriptFileForActions, scanCodeForChainLookup };
