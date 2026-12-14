'use strict';
/**
 * Lure text and staged-command decoding (after ClickGrab's pattern families, adapted to runtime evidence).
 * Pure functions: the page preload runs them on live pages, the tests run them in Node.
 */
const LURE_TEXT = [
  ['clickfix-instructions', /(?:press|hit|hold)\s+(?:the\s+)?(?:windows|win|\u229e)\s*(?:key|logo)?\s*\+\s*r\b|\bwin\s*\+\s*r\b|(?:then|and)\s+(?:press\s+)?ctrl\s*\+\s*v\b|\bctrl\s*\+\s*v\b[^\n]{0,40}\b(?:enter|return)\b|\bwin\s*\+\s*x\b[^\n]{0,30}\b(?:terminal|powershell)\b|(?:press|hit)\s+(?:command|cmd|\u2318)\s*\+\s*space\b|open\s+(?:the\s+)?(?:run|terminal)\s+(?:dialog|window|app|box)|paste\s+(?:it\s+)?(?:in|into)\s+(?:the\s+)?(?:run|terminal|powershell|command)/i],
  // The same two families in French, Spanish, German, Portuguese, Italian, Dutch, Polish and Russian. Written with escapes so the file stays ASCII.
  ['clickfix-instructions', /\bwindows(?:[\s-]*(?:taste|touche|tecla|tasto|toets|klawisz))?\s*\+\s*r\b|(?:touche|tecla|tasto|taste|toets|klawisz|\u043a\u043b\u0430\u0432\u0438\u0448[\u0430-\u044f]*)\s+(?:windows|win)\s*\+\s*r\b|\bstrg\s*\+\s*v\b|(?:appuyez sur|presion[ae]|pulsa|pulse|dr[u\u00fc]cken sie|pressione|premi|premere|druk op|naci\u015bnij|\u043d\u0430\u0436\u043c\u0438\u0442\u0435)\s[^\n]{0,24}(?:ctrl|strg|control)\s*\+\s*v\b/i],
  ['fake-captcha', /je ne suis pas un robot|v[e\u00e9]rifi(?:ez|er|ons) que vous [e\u00ea]tes (?:bien )?(?:un )?(?:humain|\u00eatre humain)|confirm(?:ez|er) que vous (?:n['\u2019])?[e\u00ea]tes (?:pas )?(?:un )?(?:humain|robot)|no soy un robot|(?:verifi(?:ca|que)|confirm[ae]|comprueb[ae]) que (?:eres|es|usted es) (?:un )?humano|ich bin kein roboter|(?:best[a\u00e4]tigen|verifizieren|beweisen) sie,? dass sie (?:ein |kein )?(?:mensch|roboter) sind|n[a\u00e3]o sou um rob[o\u00f4]|(?:verifique|confirme|prove) (?:se|que) (?:voc[e\u00ea] )?[e\u00e9] (?:um )?humano|non sono un robot|(?:verifica|conferma|dimostra) di essere (?:un )?(?:umano|essere umano)|ik ben geen robot|nie jestem robotem|\u044f \u043d\u0435 \u0440\u043e\u0431\u043e\u0442|\u043f\u043e\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u0435,? \u0447\u0442\u043e \u0432\u044b (?:\u043d\u0435 \u0440\u043e\u0431\u043e\u0442|\u0447\u0435\u043b\u043e\u0432\u0435\u043a)/i],
  ['cloudflare-block', /sorry, you have been blocked|attention required! \| cloudflare|error 10(?:0[5-9]|1[0-5]|20)\b[^\n]{0,60}(?:access denied|banned|blocked)/i],
  ['visit-refused', /access (?:denied|blocked) for (?:isp\b|your (?:ip|network|isp|provider))|vpn(?: or proxy|\/proxy)? (?:detected|not allowed)|proxy(?: or vpn)? detected|(?:disable|turn off) your vpn/i],
  ['fake-captcha', /i['\u2019]m not a robot|verify you are human|prove you['\u2019]re human|verify that you are human|verification step|human verification|robot or human|(?:tick|check|select|click)(?: on)? the (?:check ?box|box)(?: below)? to (?:complete (?:the )?verification|(?:confirm|verify|prove) (?:that )?you(?:['\u2019]re| are) (?:a |not a )?(?:human|person|real|robot|bot))|(?:confirm|verify|prove) (?:that )?you(?:['\u2019]re| are) (?:a (?:real )?(?:human|person|user)|human|not a (?:ro)?bot)|\bi am a real (?:person|user|human)\b|\bi(?:['\u2019]m| am) not a bot\b|tick the box below/i],
  ['fake-cloudflare', /ray id\s*:?\s*[a-f0-9]{16}|ddos protection by cloudflare|cl0udflare|cloudfare|checking your browser before accessing|performance (?:&|and) security by cloudflare/i],
  ['fake-meeting', /can['\u2019]t join the meeting|unable to join (?:the )?meeting|meeting could not be joined|join now\b[\s\S]{0,60}(?:microphone|camera)|update to join/i],
  ['fake-browser-update', /your browser (?:is )?out of date|update (?:your )?browser to continue|browser[_\s-]?update\.(?:exe|dmg|pkg|zip|msi)|critical update required|chrome (?:is )?out of date/i],
  // A web page cannot update an operating system: a full-screen "Updating your Mac" or Windows update screen in a tab is a lure that ends in a pasted command or a download.
  ['fake-os-update', /updating your (?:mac|macbook|pc|computer|device)|(?:please )?don['\u2019]t turn off your (?:mac|macbook|pc|computer)|your (?:mac|pc) will restart (?:automatically|several times)|working on updates\s+\d+%|macbook update|macos update (?:required|is ready)|verify (?:your )?macbook/i],
  // An Android app package named in the page's text ("DHL-Express.apk"): installed from a web page, it does not come through an app store.
  ['android-package', /\b[a-z0-9][\w.-]{0,60}\.apk\b/i],
  ['fake-error-fix', /\b(?:fix it|fix now|repair now|resolve (?:the )?(?:issue|error))\b[\s\S]{0,80}\b(?:win|windows|press|copy)\b/i]
];
/** Hosts whose own text would match the fake-CAPTCHA family: the genuine challenge providers. */
const PROVIDER_HOST = /(^|\.)(challenges\.cloudflare\.com|hcaptcha\.com|google\.com|gstatic\.com|recaptcha\.net|arkoselabs\.com|funcaptcha\.com|captcha-delivery\.com)$|^captcha\.px-cloud\.net$/i; // DataDome (captcha-delivery.com) and HUMAN (captcha.px-cloud.net) too
/** Identity providers' sign-in URLs. Shown as page text on any other host, they are a drawn address bar: a browser-in-the-browser window. */
const IDP_URLS = [
  ['Google', 'google.com', /accounts\.google\.com\/(?:v\d\/)?(?:signin|ServiceLogin|o\/oauth2|AccountChooser|InteractiveLogin)/i],
  ['Microsoft', 'microsoftonline.com', /login\.microsoftonline\.com\/(?:common|organizations|consumers|[0-9a-f-]{36}|[\w.-]+)\/(?:oauth2|login|saml2|reprocess)/i],
  ['Microsoft', 'live.com', /login\.live\.com\/(?:login|oauth20|ppsecure)/i],
  ['Apple', 'apple.com', /(?:appleid|idmsa)\.apple\.com\/(?:auth|sign-?in|appleauth)/i],
  ['Facebook', 'facebook.com', /(?:www|m)\.facebook\.com\/(?:login|dialog\/oauth|v\d+\.\d+\/dialog)/i],
  ['GitHub', 'github.com', /github\.com\/(?:login|session)\b/i],
  ['Okta', 'okta.com', /[\w-]+\.okta(?:preview)?\.com\/(?:login|oauth2|app|signin)/i],
  ['Yahoo', 'yahoo.com', /login\.yahoo\.com\/(?:account|config)?/i],
  ['LinkedIn', 'linkedin.com', /www\.linkedin\.com\/(?:login|uas\/login|checkpoint)/i],
  ['PayPal', 'paypal.com', /www\.paypal\.com\/(?:signin|authflow)/i],
  ['Amazon', 'amazon.com', /(?:signin\.aws\.amazon\.com|www\.amazon\.com\/ap\/signin)/i],
  ['Steam', 'steampowered.com', /(?:store\.steampowered\.com|steamcommunity\.com)\/(?:login|openid)/i]
];
/** A provider sign-in URL displayed as text on a host that is not that provider. The address bar text is often split across elements ("https:" "//" "accounts…"), so whitespace around the separators is ignored. */
function scanFakeWindow(text, hostname) {
  const host = String(hostname || '').toLowerCase(); const t = String(text || '').slice(0, 200000).replace(/\s*(:\/\/|\/\/|:)\s*/g, '$1').replace(/(https?:)\s+/gi, '$1');
  for (const [name, domain, re] of IDP_URLS) { if (host === domain || host.endsWith('.' + domain)) continue; const m = t.match(re); if (!m) continue; const start = Math.max(0, m.index - 40); return { family: 'fake-browser-window', provider: name, text: t.slice(start, m.index + m[0].length + 40).replace(/\s+/g, ' ').trim().slice(0, 160) }; }
  return null;
}
function scanLureText(text, hostname) {
  const fake = scanFakeWindow(text, hostname);
  if (fake) return [fake].concat(scanLureTextOnly(text, hostname));
  return scanLureTextOnly(text, hostname);
}
/** The matched words with a little context, cut at word boundaries so a quote never ends mid-word. */
function snippet(t, index, length, pad) { let a = Math.max(0, index - pad); let b = Math.min(t.length, index + length + pad); while (a > 0 && index - a < pad + 16 && /\S/.test(t[a - 1])) a--; while (b < t.length && b - (index + length) < pad + 16 && /\S/.test(t[b])) b++; return t.slice(a, b).replace(/\s+/g, ' ').trim().slice(0, 190); }
function scanLureTextOnly(text, hostname) {
  if (hostname && PROVIDER_HOST.test(hostname)) return [];
  const t = String(text || '').slice(0, 200000); const out = [];
  // Steps drawn with each key in its own box ("Press" / "Ctrl" / "+" / "V", every one a line of the displayed text) were not
  // read: the instruction patterns look for the keys of a step on one line. They are also tried on the text with its line breaks
  // read as spaces; how far apart the words may be is unchanged.
  let flat = null;
  for (const [family, re] of LURE_TEXT) { if (out.some((o) => o.family === family)) continue; let src = t; let m = t.match(re); if (!m && family === 'clickfix-instructions' && t.indexOf('\n') >= 0) { if (flat === null) flat = t.replace(/[ \t]*\r?\n[ \t\r\n]*/g, ' '); src = flat; m = flat.match(re); } if (m) out.push({ family, text: snippet(src, m.index, m[0].length, 30) }); }
  return out;
}
function b64bytes(s) { try { const clean = String(s).replace(/\s+/g, ''); const bin = typeof atob === 'function' ? atob(clean) : Buffer.from(clean, 'base64').toString('binary'); const bytes = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i); return bytes; } catch (_) { return null; } }
function printable(s) { return s.length > 0 && s.replace(/[^\x20-\x7e\t\r\n]/g, '').length / s.length > 0.9; }
function utf16le(bytes) { let s = ''; for (let i = 0; i + 1 < bytes.length; i += 2) s += String.fromCharCode(bytes[i] | (bytes[i + 1] << 8)); return s; }
function utf8(bytes) { try { return new TextDecoder('utf-8', { fatal: false }).decode(bytes); } catch (_) { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return s; } }
const SCHEME_URL = /\b(?:https?|ftp):\/\/[^\s"'<>)\]|`]+/gi;
const HOSTPATH = '((?:(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)+[a-z]{2,24}|(?:\\d{1,3}\\.){3}\\d{1,3}|\\d{8,10}(?=[:/]))(?::\\d{2,5})?(?:\\/[^\\s"\'<>)\\]|`;]*)?)';
/** After one of these, a bare "host.tld/path" is where the command reaches, scheme or not ("irm 'host/x'|iex", "mshta host/x.hta", "msiexec /i host/x.msi"). */
const FETCH_THEN_HOST = new RegExp('(?:\\b(?:irm|iwr|curl(?:\\.exe)?|wget|mshta(?:\\.exe)?|invoke-webrequest|invoke-restmethod|start-bitstransfer|bitsadmin|msiexec(?:\\.exe)?|regsvr32(?:\\.exe)?|ssh|scp)\\b|download(?:string|file|data)|\\(\\s*gcm\\s+[a-z*?]+\\s*\\)|\\(\\s*gal\\s+ir[a-z*?]*\\s*\\)(?:\\.name)?|-uri\\b|-source\\b|\\/i:)[^\\n|;&]{0,80}?(?:^|[\\s"\'(=,])' + HOSTPATH, 'gi');
const FILE_EXT = /\.(?:exe|dll|ps1|psm1|bat|cmd|vbs|vbe|js|jse|hta|msi|scr|lnk|txt|dat|log|tmp|zip|rar|7z|png|jpe?g|gif|pdf|docx?|xlsx?|json|xml|html?|php|aspx?|py|sh|sct|cab|iso|bin|ini|cfg|identifier)$/i;
function pushUrl(u, seen, out) { u = String(u).replace(/[.,;:'"]+$/, ''); if (u.length < 4 || seen.has(u.toLowerCase())) return; seen.add(u.toLowerCase()); out.push(u); }
function extractUrls(s, seen, out) {
  const t = String(s);
  for (const m of t.matchAll(SCHEME_URL)) pushUrl(m[0], seen, out);
  for (const m of t.matchAll(FETCH_THEN_HOST)) { const hp = m[1]; const host = hp.split('/')[0].split(':')[0]; if (FILE_EXT.test(host) || /^\d+\.\d+$/.test(host)) continue; if (seen.has(('http://' + hp).toLowerCase()) || seen.has(('https://' + hp).toLowerCase())) continue; pushUrl(hp, seen, out); }
  // a quoted literal that is nothing but host/path ('host.tld/1/x.php') inside a command is a destination even when the verb is built elsewhere
  for (const m of t.matchAll(/['"]((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}(?::\d{2,5})?\/[^\s"'<>]{1,200})['"]/gi)) { if (!FILE_EXT.test(m[1].split('/')[0]) && !seen.has(('https://' + m[1]).toLowerCase()) && !seen.has(('http://' + m[1]).toLowerCase())) pushUrl(m[1], seen, out); }
  // New-Object UriBuilder('https','host',443,'/path')
  for (const m of t.matchAll(/uribuilder\s*\(\s*'(https?)'\s*,\s*'([^'\s]+)'\s*(?:,\s*(\d{2,5})\s*)?(?:,\s*'([^'\s]*)')?/gi)) pushUrl(m[1] + '://' + m[2] + (m[3] && m[3] !== '443' && m[3] !== '80' ? ':' + m[3] : '') + (m[4] || ''), seen, out);
  // bare destinations with no verb in reach (the verb is assembled from pieces): an address with a path, with decimal or hex octets, or a domain whose path ends in a file
  for (const m of t.matchAll(/(?:^|[\s"'(=,])((?:(?:0x[0-9a-f]{1,2}|\d{1,3})\.){3}(?:0x[0-9a-f]{1,2}|\d{1,3})(?::\d{2,5})?\/[^\s"'<>)|;]{1,200})/gi)) pushUrl(m[1], seen, out);
  for (const m of t.matchAll(/(?:^|[\s"'(=,])((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,24}(?::\d{2,5})?\/[^\s"'<>)|;]{0,200}\.(?:txt|ps1|img|jpe?g|png|gif|dat|hta|msi|php|bin|zip|exe|dll|js|vbs|bat|cmd|sh|mp4|ico|log|json|xml))(?=[\s"')|;]|$)/gi)) { if (!seen.has(('https://' + m[1]).toLowerCase()) && !seen.has(('http://' + m[1]).toLowerCase())) pushUrl(m[1], seen, out); }
  // a share on a named host: \\host.tld\path (SMB or WebDAV; "!s!" stands for a cmd variable that holds @SSL)
  for (const m of t.matchAll(/\\\\((?:[a-z0-9-]+\.)+[a-z]{2,24})(?:![a-z0-9_]+!)?((?:\\[^\s"'&\\,]+)+)/gi)) pushUrl('unc://' + m[1] + m[2].replace(/\\/g, '/'), seen, out);
  // for /f running a located tool with user@host and executing the reply: finger found by wildcard ("where f*n*er")
  for (const m of t.matchAll(/\bfor\s+\/f\b[^\n]{0,300}?["']\s*[\w.-]{2,64}@((?:\d{1,3}\.){3}\d{1,3}|(?:[a-z0-9-]+\.)+[a-z]{2,24})/gi)) pushUrl('finger://' + m[1], seen, out);
  // any tool handed user@address and piped into a shell is finger under another name
  for (const m of t.matchAll(/\b[\w.-]{1,64}@((?:\d{1,3}\.){3}\d{1,3})\s*\|\s*(?:cmd|powershell|pwsh)\b/gi)) pushUrl('finger://' + m[1], seen, out);
  // finger user@host: the reply is the next stage (also when the tool name is split, "fin"+"ger")
  for (const m of t.matchAll(/(?:\bfinger(?:\.exe)?|ger)["']?\s+["']?[\w.-]{1,64}@((?:\d{1,3}\.){3}\d{1,3}|(?:[a-z0-9-]+\.)+[a-z]{2,24})/gi)) pushUrl('finger://' + m[1], seen, out);
  // WebDAV over UNC: \\host@SSL\path or \\host@port\DavWWWRoot (a leading !var!. is a cmd variable the page fills in)
  for (const m of t.matchAll(/\\\\([^\s\\"'@&]{1,200})@(ssl|\d{2,5})((?:\\[^\s"'&\\]+)*)/gi)) { const host = m[1].replace(/^(?:![a-z0-9_]+!\.?|%[a-z0-9_]+%\.?)+/i, ''); if (!host) continue; pushUrl('webdav://' + host + (/^\d+$/.test(m[2]) ? ':' + m[2] : '') + String(m[3] || '').replace(/\\/g, '/'), seen, out); }
}
/** Undo the string tricks PowerShell one-liners use to hide a host: 'a'+'b', $h='x' then 'https://'+$h, '{1}{0}'-f'b','a', and reversed literals. */
function unhide(text) {
  let t = String(text).replace(/\^/g, '').replace(/\b(https?|ftp):[\\/]{1,3}(?=[a-z0-9])/gi, '$1://'); const extra = []; // carets are cmd escapes; "http:/\\host" and "http:\\\\host" are accepted by Windows and written that way to dodge URL matching
  // cmd variables set and used in the same line: set a=cdn&set b=.host&... irm !a!!b!
  const cmdVars = {}; for (const m of t.matchAll(/\bset\s+"?([a-z_]\w{0,30})=([^&"|\n]{0,200})/gi)) cmdVars[m[1].toLowerCase()] = m[2].replace(/\s+$/, '');
  if (Object.keys(cmdVars).length) t = t.replace(/!([a-z_]\w{0,30})!|%([a-z_]\w{0,30})%/gi, (all, a, b) => { const k = String(a || b).toLowerCase(); return Object.prototype.hasOwnProperty.call(cmdVars, k) ? cmdVars[k] : all; });
  const join = (s) => { let prev; let n = 0; do { prev = s; s = s.replace(/'([^'\n]*)'\s*\+\s*'([^'\n]*)'/g, "'$1$2'").replace(/"([^"\n$]*)"\s*\+\s*"([^"\n$]*)"/g, '"$1$2"').replace(/\(\s*('[^'\n]*')\s*\)/g, '$1'); } while (s !== prev && ++n < 40); return s; };
  t = join(t);
  t = t.replace(/'((?:\{\d+\})+)'\s*-f\s*((?:'[^'\n]*'\s*,\s*)*'[^'\n]*')/g, (all, fmt, args) => { const list = [...args.matchAll(/'([^'\n]*)'/g)].map((m) => m[1]); return "'" + fmt.replace(/\{(\d+)\}/g, (_, i) => (list[Number(i)] !== undefined ? list[Number(i)] : '')) + "'"; });
  // variables holding literals, resolved in rounds so $u=$a+$b+'.com' followed by "iwr $u" comes out as the host
  for (let round = 0; round < 3; round++) {
    const vars = {}; for (const m of t.matchAll(/\$([a-z_][\w]*)\s*=\s*'([^'\n]{1,200})'/gi)) vars[m[1].toLowerCase()] = m[2];
    if (!Object.keys(vars).length) break; const before = t;
    t = join(t.replace(/\$([a-z_][\w]*)\b(?!\s*=[^=])/gi, (all, name) => (Object.prototype.hasOwnProperty.call(vars, name.toLowerCase()) ? "'" + vars[name.toLowerCase()] + "'" : all)));
    if (t === before) break;
  }
  for (const m of t.matchAll(/'([^'\n]{8,400})'/g)) { if (/\/\/:s?ptth$|\/\/:ptf$/i.test(m[1]) || /^[^/]*\/\/:s?ptth/i.test(m[1].split('').reverse().join('').slice(-12).split('').reverse().join(''))) extra.push(m[1].split('').reverse().join('')); }
  for (const m of t.matchAll(/'([^'\n]{8,400})'\s*\[\s*-1\s*\.\.\s*-\d+\s*\]/g)) extra.push(m[1].split('').reverse().join(''));
  return [t].concat(extra).join('\n');
}
function hexBytes(h) { const out = new Uint8Array(h.length / 2); for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16); return out; }
/** Hex blob XORed with a short key that sits next to it in the same script (the common "$k='..';$d='hex'" loader). */
function xorLayers(text) {
  const out = []; const hexes = [...String(text).matchAll(/['"]((?:[0-9a-f]{2}){20,})['"]/gi)].map((m) => m[1]).slice(0, 4);
  if (!hexes.length) return out;
  const keys = [...new Set([...String(text).matchAll(/['"]([A-Za-z0-9_\-!@#%&*]{3,32})['"]/g)].map((m) => m[1]).filter((k) => !/^(?:[0-9a-f]{2})+$/i.test(k) || k.length < 12))].slice(0, 16);
  for (const h of hexes) { const bytes = hexBytes(h); for (const k of keys) { let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i] ^ k.charCodeAt(i % k.length)); if (printable(s) && /[a-z]{3}/i.test(s) && /[\s=$(.]/.test(s)) { out.push(s.slice(0, 4000)); break; } } }
  return out;
}
const looksLikeScript = (s) => printable(s) && /[a-z]{3}/i.test(s) && /https?:|\b(?:iex|irm|iwr|invoke|new-object|start-process|downloadstring|frombase64|powershell|cmd|curl|wget|mshta|function|\$[a-z_]\w*\s*=)/i.test(s);
/** Text spelled as numbers: a plain hex string, or a list of character codes (as they are, or all shifted or XORed by one value). */
function numberLayers(text) {
  const out = []; const t = String(text);
  for (const m of [...t.matchAll(/['"]((?:[0-9a-f]{2}){12,})['"]/gi)].slice(0, 4)) { const b = hexBytes(m[1]); let s = ''; for (const x of b) s += String.fromCharCode(x); if (looksLikeScript(s) || /^https?:\/\/\S+$/i.test(s)) out.push({ method: 'hex string', text: s.slice(0, 4000) }); }
  for (const m of [...t.matchAll(/(?:\(|@\(|\[)\s*((?:\d{1,5}\s*,\s*){11,}\d{1,5})\s*(?:\)|\])/g)].slice(0, 3)) {
    const nums = m[1].split(',').map((x) => Number(x.trim())); if (nums.some((n) => n > 65535)) continue;
    const str = (f) => { let s = ''; for (const n of nums) { const c = f(n); if (c < 0 || c > 65535) return ''; s += String.fromCharCode(c); } return s; };
    let found = null; const direct = str((n) => n); if (looksLikeScript(direct) || /https?:\/\//i.test(direct)) found = { method: 'character codes', text: direct };
    for (let k = 1; k < 256 && !found; k++) { const x = str((n) => n ^ k); if (/https?:\/\//i.test(x) && printable(x)) found = { method: 'character codes xor ' + k, text: x }; }
    for (let k = 1; k < 128 && !found; k++) { const a = str((n) => n - k); if (/https?:\/\//i.test(a) && printable(a)) { found = { method: 'character codes minus ' + k, text: a }; break; } const b = str((n) => n + k); if (/https?:\/\//i.test(b) && printable(b)) found = { method: 'character codes plus ' + k, text: b }; }
    if (found) out.push({ method: found.method, text: found.text.slice(0, 4000) });
  }
  return out;
}
/** Compressed scripts carried as base64 (raw deflate, zlib or gzip); only where zlib is at hand (the recorder's main process), never in a page. */
function inflateLayers(text) {
  let zlib = null; try { zlib = typeof require === 'function' ? require('node:zlib') : null; } catch (_) { zlib = null; } if (!zlib || typeof Buffer === 'undefined') return [];
  const out = [];
  for (const m of [...String(text).matchAll(/['"]([A-Za-z0-9+/]{60,}={0,2})['"]/g)].slice(0, 4)) {
    let buf; try { buf = Buffer.from(m[1], 'base64'); } catch (_) { continue; }
    for (const fn of ['inflateRawSync', 'gunzipSync', 'inflateSync']) { try { const plain = zlib[fn](buf, { maxOutputLength: 4 * 1024 * 1024 }); const s8 = plain.toString('utf8'); const s16 = plain.toString('utf16le'); const pick = printable(s8) ? s8 : printable(s16) ? s16 : null; if (pick && /[a-z]{3}/i.test(pick)) { out.push(pick.slice(0, 8000)); break; } } catch (_) { /* not this format */ } }
  }
  return out;
}
/** AES or 3DES in CBC with the key and IV as base64 literals in the same script; only where a crypto library is at hand (the recorder's main process), never in a page. */
function cipherLayers(text) {
  let crypto = null; try { crypto = typeof require === 'function' ? require('node:crypto') : null; } catch (_) { crypto = null; } if (!crypto || typeof Buffer === 'undefined') return [];
  const blobs = [...String(text).matchAll(/['"]([A-Za-z0-9+/]{11,}={0,2})['"]/g)].map((m) => { try { return Buffer.from(m[1], 'base64'); } catch (_) { return null; } }).filter(Boolean).slice(0, 12);
  const keys = blobs.filter((b) => [16, 24, 32].includes(b.length)); const ivs = blobs.filter((b) => b.length === 8 || b.length === 16); const datas = blobs.filter((b) => b.length >= 32 && b.length % 8 === 0).sort((a, b) => b.length - a.length).slice(0, 3);
  const out = [];
  for (const data of datas) { let done = false; for (const key of keys) { if (done) break; for (const iv of ivs) { if (key === data || iv === data || key === iv) continue; const algo = iv.length === 16 ? `aes-${key.length * 8}-cbc` : key.length === 24 ? 'des-ede3-cbc' : null; if (!algo) continue; try { const d = crypto.createDecipheriv(algo, key, iv); const plain = Buffer.concat([d.update(data), d.final()]); const s8 = plain.toString('utf8'); const s16 = plain.toString('utf16le'); const pick = printable(s8) ? s8 : printable(s16) ? s16 : null; if (pick && /[a-z]{3}/i.test(pick)) { out.push(pick.slice(0, 4000)); done = true; break; } } catch (_) { /* wrong pairing */ } } } }
  return out;
}
/** What a staged command would fetch or run. Peels the layers kits use (carets, string joins, variables, format strings, reversed text, -EncodedCommand in UTF-16LE, base64, XOR with an inline key, AES/3DES with inline key and IV) and reports every place the command reaches: URLs, bare hosts after a fetch verb, finger targets, WebDAV shares, IP literals. */
function decodeStaged(text, depth) {
  const raw = String(text == null ? '' : text); const out = { urls: [] }; const seen = new Set(); const level = depth || 0;
  const clear = unhide(raw); extractUrls(raw, seen, out.urls); extractUrls(clear, seen, out.urls);
  const enc = raw.match(/(?:^|[\s'"])[-/](?:e|en|enc|ec|enco|encod|encode|encodedcommand|encoded)\s+["']?([A-Za-z0-9+/=]{16,})/i);
  if (enc) { const bytes = b64bytes(enc[1]); if (bytes) { const t16 = utf16le(bytes); const t8 = utf8(bytes); const pick = printable(t16) ? t16 : printable(t8) ? t8 : null; if (pick) { out.decoded_command = pick.slice(0, 4000); out.decoded_encoding = pick === t16 ? 'utf-16le' : 'utf-8'; } } }
  for (const m of raw.matchAll(/FromBase64String\(\s*["']([A-Za-z0-9+/=]{16,})["']\s*\)|["']([A-Za-z0-9+/=]{40,})["']/gi)) { const bytes = b64bytes(m[1] || m[2]); if (!bytes) continue; const t8 = utf8(bytes); const t16 = utf16le(bytes); const pick = printable(t8) ? t8 : printable(t16) ? t16 : null; if (!pick) continue; out.base64_decoded = (out.base64_decoded || []).concat(pick.slice(0, 2000)).slice(0, 5); }
  const peeled = [];
  for (const s of xorLayers(clear)) peeled.push({ method: 'xor with inline key', text: s });
  for (const s of cipherLayers(clear)) peeled.push({ method: 'aes/3des-cbc with inline key and iv', text: s });
  for (const p of numberLayers(clear)) peeled.push(p);
  for (const s of inflateLayers(raw)) peeled.push({ method: 'base64 + deflate', text: s });
  if (peeled.length) out.deobfuscated = peeled.filter((p, i) => peeled.findIndex((q) => q.text === p.text) === i).slice(0, 4);
  // every decoded layer can hide the next one: look inside each, two levels down at most
  const inner = [out.decoded_command || ''].concat(out.base64_decoded || [], peeled.map((p) => p.text)).filter(Boolean);
  for (const layer of inner) { extractUrls(layer, seen, out.urls); extractUrls(unhide(layer), seen, out.urls); if (level < 2) { const d = decodeStaged(layer, level + 1); (d.urls || []).forEach((u) => pushUrl(u, seen, out.urls)); if (d.deobfuscated) out.deobfuscated = (out.deobfuscated || []).concat(d.deobfuscated.filter((p) => !(out.deobfuscated || []).some((q) => q.text === p.text))).slice(0, 4); if (d.ip_literals) out.ip_literals = (out.ip_literals || []).concat(d.ip_literals).slice(0, 5); if (d.decoded_command && !out.decoded_command) { out.decoded_command = d.decoded_command; out.decoded_encoding = d.decoded_encoding; } } }
  // integer IP literals only where a host goes (after // or \\), so verification numbers in the lure text are not mistaken for addresses
  for (const m of [raw, clear].concat(inner).join('\n').matchAll(/(?:\/\/|\\\\)(0x[0-9a-f]{8}|\d{8,10}|0[0-7]{10,11})(?=[\/:\\\s"'@]|$)/gim)) { const v = m[1]; const n = /^0x/i.test(v) ? parseInt(v, 16) : /^0[0-7]+$/.test(v) && v.length > 8 ? parseInt(v, 8) : parseInt(v, 10); if (!(n >= 0 && n <= 0xffffffff)) continue; const line = v + ' = ' + [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.'); if (!(out.ip_literals || []).includes(line)) out.ip_literals = (out.ip_literals || []).concat(line).slice(0, 5); }
  out.urls = out.urls.slice(0, 20); if (!out.urls.length) delete out.urls;
  return out;
}
/** Reverse analyst defanging so a pasted indicator loads: hxxp, [.], (.), [:]. */
function refang(url) { return String(url || '').trim().replace(/^hxxps?:\/\//i, (m) => m.replace(/xx/i, 'tt')).replace(/\[\.\]|\(\.\)|\{\.\}|\[dot\]/gi, '.').replace(/\[:\]/g, ':').replace(/\[\/\]/g, '/'); }
/**
 * Run-dialog or terminal instructions that are in a page's markup without being on screen. A ClickFix kit loads with
 * its steps already in the page: in the code that will draw them (a table of strings, beside the call that writes the clipboard),
 * or in elements kept hidden until the visitor ticks the fake check box. The scan of displayed text finds neither, so a visit
 * that clicks nothing saw only the check box (calguns.net, aironevirtual.com) or nothing at all (navyseals.com). Given a DOM
 * snapshot's HTML, this returns up to two findings: { where: 'script code', text, clipboard_write, script_chars } for the script
 * that holds such instructions (one that also writes the clipboard is preferred), and { where: 'element text', text } for the
 * text of the page's elements, shown or hidden. Whether the words were on screen is not known here: the displayed-text scan says.
 */
const CLICKFIX_RE = { exec(t) { let best = null; for (const x of LURE_TEXT) { if (x[0] !== 'clickfix-instructions') continue; const m = x[1].exec(t); if (m && (!best || m.index < best.index)) best = m; } return best; } };
const INSTRUCTION_HINT = /\bctrl\b|windows\s+key|\bwin\b|\u229e|\bterminal\b|powershell|run\s+(?:dialog|window|box)|command\s*\+\s*space/i; // a cheap first look at the raw markup: key names are often wrapped in tags there ("Windows key</b> + <b>R"), so single words, not the phrases
const CLIPBOARD_WRITE_CODE = /navigator\s*\.\s*clipboard\s*\.\s*write(?:Text)?\s*\(|execCommand\s*\(\s*["'`]copy["'`]|clipboardData\s*\.\s*setData\s*\(/;
function scanMarkupForInstructions(html) {
  const h = String(html || '').slice(0, 12000000); if (!INSTRUCTION_HINT.test(h)) return [];
  const out = []; const hit = (t) => { const m = CLICKFIX_RE.exec(t); return m ? snippet(t, m.index, m[0].length, 40) : null; };
  const re = /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi; let m; let n = 0; let best = null;
  while ((m = re.exec(h)) && n < 4000) { n += 1; const code = m[1]; if (code.length < 200 || !INSTRUCTION_HINT.test(code)) continue; const text = hit(code); if (!text) continue; const clip = CLIPBOARD_WRITE_CODE.test(code); if (!best || (clip && !best.clipboard_write)) best = { where: 'script code', family: 'clickfix-instructions', text, clipboard_write: clip, script_chars: code.length }; }
  if (best) out.push(best);
  const text = h.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|template|head)\b[\s\S]*?<\/\1\s*>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ');
  const shown = hit(text); if (shown) out.push({ where: 'element text', family: 'clickfix-instructions', text: shown });
  return out;
}
/** The same look at one piece of script source (code a page built and ran): { text, clipboard_write } or null. */
function scanCodeForInstructions(code) { const c = String(code || '').slice(0, 4000000); if (c.length < 200 || !INSTRUCTION_HINT.test(c)) return null; const m = CLICKFIX_RE.exec(c); return m ? { text: snippet(c, m.index, m[0].length, 40), clipboard_write: CLIPBOARD_WRITE_CODE.test(c) } : null; }
/**
 * The address of a Telegram bot or a Discord webhook in code a page loaded (a kit keeps its bot's token and chat in a script and
 * sends what it collects from the visitor's browser). Returns what was found without the token: the bot's number is the part of a token
 * before the colon; a chat is read from an assignment or property named chat_id; a webhook's number from its address.
 */
function scanCodeForBotEndpoints(text) {
  const t = String(text || '').slice(0, 2097152); const out = [];
  const tok = /(?<![\w-])(\d{8,10}):[A-Za-z0-9_-]{35}(?![\w-])/.exec(t); const api = /api\.telegram\.org\/bot/i.test(t);
  if (tok || api) { const chat = /chat_?id\W{0,12}(-?\d{6,14})(?!\d)/i.exec(t); const methods = []; const re = /api\.telegram\.org\/bot[^/\s"'\x60]{0,80}\/([A-Za-z]{4,30})/g; let m; while ((m = re.exec(t)) && methods.length < 6) { if (methods.indexOf(m[1]) < 0) methods.push(m[1]); }
    out.push({ kind: 'Telegram bot', bot_id: tok ? tok[1] : '', chat_id: chat ? chat[1] : '', token_in_code: Boolean(tok), api_address_in_code: api, methods }); }
  const wh = /discord(?:app)?\.com\/api\/(?:v\d+\/)?webhooks\/(\d{6,25})\//i.exec(t); if (wh) out.push({ kind: 'Discord webhook', webhook_id: wh[1], token_in_code: true, api_address_in_code: true, methods: [] });
  return out;
}
/**
 * Links in a page's markup that offer a file with an executable, script or archive extension, and a password the page shows.
 * A lure can hold its download as a plain link (with the download attribute, to a file on another site) and print the archive's
 * password beside it; nothing is downloaded until the link is pressed, so a visit that presses nothing saw no download at all.
 * Read from the HTML of a DOM snapshot. Whether the link or the password was on screen is not known here.
 */
const DOWNLOAD_EXT = /\.(zip|rar|7z|iso|img|vhd|vhdx|cab|msi|msix|appx|exe|scr|pif|bat|cmd|ps1|vbs|vbe|js|jse|wsf|hta|lnk|jar|dll|apk|dmg|pkg|one|chm)$/i;
const PASSWORD_SHOWN = /(?:contrase(?:\u00f1|n)a|clave(?: de acceso)?|password|passcode|passwort|kennwort|mot de passe|senha|\u043f\u0430\u0440\u043e\u043b\u044c)[^\n:\uFF1A]{0,40}[:\uFF1A]\s*([A-Za-z0-9!@#$%&*._+-]{3,32})(?![A-Za-z0-9])/i;
function scanMarkupForDownloadLinks(html, pageUrl) {
  const h = String(html || '').slice(0, 12000000); if (!/<a\b/i.test(h)) return [];
  const ent = (v) => String(v).replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, '\'').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&#x([0-9a-f]{1,6});/gi, (m, x) => String.fromCodePoint(parseInt(x, 16))).replace(/&#(\d{1,7});/g, (m, d) => String.fromCodePoint(Number(d)));
  let pageHost = ''; try { pageHost = new URL(pageUrl).hostname.toLowerCase(); } catch (_) { /* no page address */ }
  const out = []; const seen = new Set(); const re = /<a\b([^>]{0,4000})>([\s\S]{0,600}?)<\/a>/gi; let m;
  while ((m = re.exec(h)) && out.length < 12) { const attrs = m[1]; const hm = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs); if (!hm) continue; let u; try { u = new URL(ent(hm[1] || hm[2] || hm[3] || '').trim(), pageUrl || undefined); } catch (_) { continue; } if (!/^https?:$/.test(u.protocol)) continue;
    let p = u.pathname; try { p = decodeURIComponent(p); } catch (_) { /* as written */ } const em = DOWNLOAD_EXT.exec(p); if (!em || seen.has(u.href)) continue; seen.add(u.href);
    out.push({ href: u.href.slice(0, 600), host: u.hostname.toLowerCase(), file_name: (p.split('/').pop() || '').slice(0, 160), extension: em[1].toLowerCase(), other_host: Boolean(pageHost) && u.hostname.toLowerCase() !== pageHost, download_attribute: /(?:^|\s)download(?:\s*=|\s|$)/i.test(attrs), link_text: ent(m[2].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim().slice(0, 120) }); }
  if (!out.length) return out;
  const text = ent(h.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' '); const pm = PASSWORD_SHOWN.exec(text);
  if (pm) { const shown = text.slice(pm.index, pm.index + pm[0].length).trim().slice(0, 120); out.forEach((o) => { o.password_text = shown; }); }
  return out;
}
// Words broken up in a page's markup, so that a reader sees whole words and a program that looks for words in the
// source does not: empty elements inside words (one tag and class, eight or more), or short pieces of text inside words that are
// styled not to show (eight or more). In 369 saved cases of real sites only two sites, both lures, did either.
const BROKEN_EMPTY = /[A-Za-z\u00c0-\u024f]<(a|span|i|b|em|font|s|u|small|strong|label|div|p)\b([^>]*)><\/\1>(?=[A-Za-z\u00c0-\u024f])/gi;
const BROKEN_HIDDEN = /[A-Za-z\u00c0-\u024f]<(span|i|b|em|font|div|p|a|small|s|u)\b[^>]*style="[^"]*(?:display:\s*none|font-size:\s*0|visibility:\s*hidden|opacity:\s*0(?![.\d]))[^"]*"[^>]*>[^<]{1,30}<\/\1>(?=[A-Za-z\u00c0-\u024f])/gi;
function scanMarkupForBrokenWords(html) {
  let h = String(html || ''); if (h.length < 200 || h.length > 8000000) return null;
  h = h.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<svg[\s\S]*?<\/svg>/gi, ' ').slice(0, 2000000);
  const clean = (s) => s.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim(); const startOf = (i) => h.lastIndexOf('>', i) + 1;
  const by = {}; let m; BROKEN_EMPTY.lastIndex = 0; while ((m = BROKEN_EMPTY.exec(h))) { const cls = (/class="([^"]*)"/i.exec(m[2]) || [])[1] || ''; const k = m[1].toLowerCase() + '\n' + cls; const g = by[k] || (by[k] = { n: 0, first: m.index }); g.n += 1; }
  const top = Object.keys(by).sort((a, b) => by[b].n - by[a].n)[0];
  if (top && by[top].n >= 8) { const tag = top.split('\n')[0]; const cls = top.split('\n')[1]; const region = h.slice(startOf(by[top].first), startOf(by[top].first) + 1500);
    return { kind: 'empty elements', count: by[top].n, element: tag, class_name: cls.slice(0, 80), reads_as: clean(region.replace(new RegExp('<' + tag + '\\b[^>]*></' + tag + '>', 'gi'), '').replace(/<[^>]*>?/g, ' ')).slice(0, 240), in_markup: clean(region.replace(/<[^>]*>?/g, ' ')).slice(0, 160) }; }
  let n = 0; let first = -1; let el = ''; BROKEN_HIDDEN.lastIndex = 0; while ((m = BROKEN_HIDDEN.exec(h))) { n += 1; if (first < 0) { first = m.index; el = m[1].toLowerCase(); } }
  if (n >= 8) { const region = h.slice(startOf(first), startOf(first) + 1500); BROKEN_HIDDEN.lastIndex = 0;
    return { kind: 'hidden pieces of text', count: n, element: el, class_name: '', reads_as: clean(region.replace(new RegExp(BROKEN_HIDDEN.source.replace(/^\[[^\]]*\]/, '').replace(/\(\?=\[[^\]]*\]\)$/, ''), 'gi'), '').replace(/<[^>]*>?/g, ' ')).slice(0, 240), in_markup: clean(region.replace(/<[^>]*>?/g, '')).slice(0, 160) }; }
  return null;
}
// The functions that read a served or downloaded script for what it does (scanBodyForScriptPayload, psActions,
// scanScriptFileForActions) are in lib/script-readers.js. This file is embedded whole in every case viewer and in the page hook, and
// those functions are used at capture only; their signs for malicious scripts do not belong in what the recorder writes into a case.
module.exports = { LURE_TEXT, IDP_URLS, scanFakeWindow, scanLureText, decodeStaged, refang, scanMarkupForInstructions, scanCodeForInstructions, scanCodeForBotEndpoints, scanMarkupForDownloadLinks, scanMarkupForBrokenWords };
