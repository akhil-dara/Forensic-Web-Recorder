'use strict';
// A page's HTML as saved in a DOM snapshot holds the value attribute of each input. Frameworks that keep the attribute in step
// with what is typed (asos.com and chewy.com search boxes did, seen snapshots) would put a password or code typed into a
// sensitive field into the case, which keeps such values out of the journal. Before a snapshot is saved:
//  1. the value attribute of a text-entry input that the sensitive-field rule matches (the rule the page preload uses,
//     app/page-preload.js isSensitiveField: type, name, id, autocomplete, aria-label, placeholder) is emptied in the copy;
//  2. any attribute whose whole value is a value typed into a sensitive field on that tab (held in memory by SecretWatch, four
//     characters or more) is emptied too: a field shown as text after typing (a show-password button), or a copy in a data- attribute.
// A one-character box (maxlength 1) is emptied as well: a row of them holds a code, one character each.
// The snapshot says how many of each. Not touched: hidden inputs matched only by the rule (a page's own tokens), check boxes and
// buttons, text inside a textarea or an editable element, and anything inside script, style or comment text (page code is kept as it
// is). After Tags are found in the text as it is (a lower-cased copy can differ in length), an input type the
// browser does not know counts as text entry, and entities in names and labels are read before the rule is applied.
// "key" and "private" matched inside other words. A search box named or labelled "keyword" (eight shops in the saved
// cases) and one that says "Search privately" were treated as password fields: their text withheld from the journal, and reported
// as a secret when the site's own suggestions got it. "key" now counts as a word of its own (key, api_key, "private key", key1) or
// joined to a word that says what key it is (apikey, privatekey, passkey, accesskey...); "private" alone no longer counts.
const SENSITIVE = /password|passwd|secret|token|authorization|cookie|otp|cvv|cvc|card|security|(^|[^a-z])key([^a-z]|$)|(api|private|access|pass|auth|licen[cs]e|recovery|encryption|master|product|activation|signing)key|pin\b|ssn|iban|account.?number|cc-|credit|one-time-code|one.?time.?(code|pass)|(2fa|mfa).?code|(^|[^a-z])cc.?(num|number|no)([^a-z]|$)|ccnum|(^|[^a-z])csc([^a-z]|$)/;
const NOT_TEXT = { hidden: 1, checkbox: 1, radio: 1, submit: 1, button: 1, reset: 1, image: 1, file: 1, range: 1, color: 1, date: 1, 'datetime-local': 1, month: 1, week: 1, time: 1 };
const WS = ' \t\n\r\f';
const NBSP = String.fromCharCode(160);

function decodeEntities(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(?:nbsp|#160|#xa0);/gi, ' ').replace(/&quot;/gi, '"').replace(/&#0*39;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&amp;/gi, '&');
}
function escapeAttr(v) { return String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').split(NBSP).join('&nbsp;'); }
function escapeAttrFull(v) { return escapeAttr(v).replace(/</g, '&lt;').replace(/>/g, '&gt;'); }

function parseTag(html, start, nameLength) {
  // start: index of '<'. Returns { end, attrs: [{ name, vs, ve }] } (vs..ve: the value's characters, without quotes), or null when cut off
  let i = start + 1 + nameLength; const attrs = []; const n = html.length;
  while (i < n) {
    while (i < n && (WS.includes(html[i]) || html[i] === '/')) i++;
    if (i >= n) return null; if (html[i] === '>') return { end: i + 1, attrs };
    const ns = i; while (i < n && !WS.includes(html[i]) && html[i] !== '=' && html[i] !== '>' && html[i] !== '/') i++;
    const name = html.slice(ns, i).toLowerCase(); while (i < n && WS.includes(html[i])) i++;
    if (html[i] !== '=') { attrs.push({ name, vs: -1, ve: -1 }); continue; }
    i++; while (i < n && WS.includes(html[i])) i++;
    if (html[i] === '"' || html[i] === "'") { const q = html[i]; const vs = i + 1; const ve = html.indexOf(q, vs); if (ve < 0) return null; attrs.push({ name, vs, ve }); i = ve + 1; }
    else { const vs = i; while (i < n && !WS.includes(html[i]) && html[i] !== '>') i++; attrs.push({ name, vs, ve: i }); }
  }
  return null;
}

/** html: the page's serialised markup. typedValues: values typed into sensitive fields on that tab (in memory only). */
function scrubSensitiveValues(html, typedValues) {
  if (typeof html !== 'string' || !html) return { html, withheld: 0, typed_withheld: 0 };
  const typed = {}; let anyTyped = false; (Array.isArray(typedValues) ? typedValues : []).forEach((v) => { v = String(v || ''); if (v.length >= 4) { typed[escapeAttr(v)] = true; typed[escapeAttrFull(v)] = true; typed[v] = true; anyTyped = true; } });
  const cuts = []; let withheld = 0; let typedWithheld = 0;
  const re = anyTyped ? /<(input(?=[\s>\/])|script(?=[\s>])|style(?=[\s>])|textarea(?=[\s>])|!--|[a-z][a-z0-9:-]*(?=[\s>\/]))/gi : /<(input(?=[\s>\/])|script(?=[\s>])|style(?=[\s>])|textarea(?=[\s>])|!--)/gi;
  let m;
  while ((m = re.exec(html))) {
    const what = m[1].toLowerCase(); const at = m.index;
    if (what === '!--') { const e = html.indexOf('-->', at + 4); if (e < 0) break; re.lastIndex = e + 3; continue; }
    const tag = parseTag(html, at, m[1].length); if (!tag) { re.lastIndex = at + 1 + m[1].length; continue; } // a cut-off or odd tag: left as it is, the search goes on
    if (what === 'script' || what === 'style' || what === 'textarea') { const close = new RegExp('</' + what + '[\\s>]', 'gi'); close.lastIndex = tag.end; const c = close.exec(html); if (!c) break; re.lastIndex = c.index + 2 + what.length; continue; } // its text is page code or page text: not markup
    const get = (k) => { const a = tag.attrs.find((x) => x.name === k); return a && a.vs >= 0 ? decodeEntities(html.slice(a.vs, a.ve)) : ''; };
    let ruled = -1;
    if (what === 'input') {
      const type = get('type').trim().toLowerCase(); const val = tag.attrs.find((x) => x.name === 'value' && x.vs >= 0 && x.ve > x.vs);
      if (val && NOT_TEXT[type] !== 1) {
        const descriptor = sensitiveDescriptor(get);
        if (type === 'password' || SENSITIVE.test(descriptor) || get('maxlength').trim() === '1') { cuts.push([val.vs, val.ve]); withheld += 1; ruled = val.vs; } // maxlength 1: a one-character box, as the boxes of a code typed one character per box are
      }
    }
    if (anyTyped) for (const a of tag.attrs) { if (a.vs < 0 || a.ve - a.vs < 4 || a.vs === ruled) continue; if (typed[html.slice(a.vs, a.ve)] === true) { cuts.push([a.vs, a.ve]); typedWithheld += 1; } }
    re.lastIndex = tag.end;
  }
  // an element whose whole text is a typed value (a page that shows the digits clicked on its keypad in a div): emptied too
  let textCuts = 0; const emptyText = (h) => { if (!anyTyped) return h; for (const v of Object.keys(typed)) { if (h.indexOf(v) < 0) continue; /* with spaces or &nbsp; around it (calculator.net's display) */ const re = new RegExp('>(?:\\s|&nbsp;)*' + v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:\\s|&nbsp;)*<', 'g'); h = h.replace(re, () => { textCuts += 1; return '><'; }); } return h; };
  if (!cuts.length) { const h2 = emptyText(html); return { html: h2, withheld: 0, typed_withheld: textCuts }; }
  cuts.sort((x, y) => x[0] - y[0]); let out = ''; let from = 0; for (const [s, e] of cuts) { out += html.slice(from, s); from = e; }
  const done = emptyText(out + html.slice(from)); return { html: done, withheld, typed_withheld: typedWithheld + textCuts };
}

/**
 * What the rule is tested against: the type, name, id, autocomplete, aria-label and placeholder of a field, in lower case. get(name)
 * gives an attribute's value. Autocomplete="new-password" is set aside on a field that is not of type password and says
 * it is a search box (type search, role searchbox or combobox, enterkeyhint search): pages put new-password on search and address
 * boxes to keep the browser from offering saved values (zillow.com's search box does), and it says nothing about what is typed.
 * The preload (isSensitiveField) and the page hook (sensEl) do the same.
 */
// The parts the rule reads, each in lower case. The label and the placeholder are words for a reader: "cookie" in them is
// not counted (a consent dialog's "Cookie list search" box, on 35 sites of the saved cases, was a sensitive field by it); in a name,
// an id or an autocomplete value it is.
function sensitiveParts(get) {
  const type = String(get('type') || '').trim().toLowerCase(); let ac = String(get('autocomplete') || '');
  if (ac.trim().toLowerCase() === 'new-password' && type !== 'password' && (type === 'search' || /^(searchbox|combobox)$/.test(String(get('role') || '').trim().toLowerCase()) || String(get('enterkeyhint') || '').trim().toLowerCase() === 'search')) ac = '';
  const prose = (v) => String(v || '').toLowerCase().replace(/cookies?/g, ' ');
  return [['type', type], ['name', String(get('name') || '').toLowerCase()], ['id', String(get('id') || '').toLowerCase()], ['autocomplete', ac.toLowerCase()], ['aria-label', prose(get('aria-label'))], ['placeholder', prose(get('placeholder'))]];
}
/** Why a field is sensitive, in a few words for the journal: the attribute and the words of it that matched ("placeholder: cvv"), or null. Never anything typed. */
function sensitiveBy(get) {
  const parts = sensitiveParts(get); if (parts[0][1] === 'password') return 'type: password'; const said = (m) => m[0].replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '').replace(/\s+/g, ' ').slice(0, 40);
  for (const [k, v] of parts) { const m = SENSITIVE.exec(v); if (m) return k + ': ' + said(m); }
  const all = SENSITIVE.exec(parts.map((x) => x[1]).join(' ')); return all ? 'several attributes together: ' + said(all) : null;
}
function sensitiveDescriptor(get) { return sensitiveParts(get).map((x) => x[1]).join(' '); }
module.exports = { scrubSensitiveValues, SENSITIVE, sensitiveDescriptor, sensitiveBy };
