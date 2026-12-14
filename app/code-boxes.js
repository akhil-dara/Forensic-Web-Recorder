'use strict';
// A code typed one character per box (a one-time code or PIN in four to eight boxes). The page preload recognises the row
// of boxes and hands their characters to the main process in memory; this module holds the rules by which the joined code is looked
// for in what a page sends. A code is short and often all digits, so the rules for typed text (prefixes, text read backwards, values
// inside any word) would find it by chance: a 4-digit value turns up in about one payload in ten thousand
// per code on real traffic, and common PINs far more often. Here a code counts only:
//  - as the whole value of a named field (a query or form pair, a JSON leaf) whose name is one of the boxes' names or reads like a
//    code's name (otp, pin, code, passcode, verification...), for any code of four characters or more;
//  - for a strong code (six or more characters, not a weak pattern such as 000000, 123456 or a year), also as a run of its own in the
//    text (no letter, digit or underscore beside it, not after # or 0x, not a part of a longer number, date, version or address), or
//    as base64 or hex of the whole code, a token of its own;
//  - as one value per box under the boxes' own names.
// Whole codes only. No prefixes, no backwards text, no one-character-per-request rule (a single digit is in a third of all payloads).

const CODE_WORDS = { otp: 1, totp: 1, passcode: 1, pin: 1, code: 1, verification: 1, verify: 1, '2fa': 1, mfa: 1, sms: 1, onetime: 1, token: 1 };
const NOT_CODE_WORDS = { zip: 1, post: 1, postal: 1, country: 1, currency: 1, status: 1, error: 1, promo: 1, coupon: 1, discount: 1, area: 1, bar: 1, language: 1, lang: 1, region: 1, state: 1, http: 1, response: 1, exit: 1, event: 1, key: 1, product: 1, item: 1, color: 1, colour: 1, tracking: 1, campaign: 1, referral: 1, invite: 1, gift: 1, voucher: 1, reason: 1, city: 1, qr: 1, csrf: 1, access: 1, refresh: 1, session: 1, id: 1, auth: 1, bearer: 1, device: 1, push: 1 };

/** The words of a field name: split at case changes, digits and punctuation, lower-cased ("smsCode_1" -> sms, code). */
function nameWords(name) {
  const s = String(name || '').replace(/2fa/gi, ' 2fa ').replace(/one[-_ ]?time/gi, ' onetime ').replace(/([a-z])([A-Z])/g, '$1 $2');
  return s.toLowerCase().split(/[^a-z0-9]+|(?<=[a-z])(?=[0-9])|(?<=[0-9])(?=[a-z])/).filter((w) => w && (w === '2fa' || !/^[0-9]+$/.test(w)));
}
/** A name that reads like a code's: holds a code word and no word that makes it something else (zip code, status code, access token). */
function codeLikeName(name) { const w = nameWords(name); if (!w.length || w.length > 6) return false; return w.some((x) => CODE_WORDS[x] === 1) && !w.some((x) => NOT_CODE_WORDS[x] === 1); }

/** A code many people would type as a test, or that ordinary data holds: one digit repeated, a run up or down, a repeated pair or
 *  triple, trailing zeros, a year. Such a code counts only under a code's name. */
function weakCode(code) {
  const c = String(code); if (!/^[0-9]+$/.test(c)) return /^(.)\1+$/.test(c);
  if (/^(.)\1+$/.test(c)) return true;
  let up = true; let down = true; for (let i = 1; i < c.length; i++) { const d = c.charCodeAt(i) - c.charCodeAt(i - 1); if (d !== 1 && !(c[i - 1] === '9' && c[i] === '0')) up = false; if (d !== -1 && !(c[i - 1] === '0' && c[i] === '9')) down = false; }
  if (up || down) return true;
  if (/^(..)\1+$/.test(c) || /^(...)\1+$/.test(c)) return true;
  if (/0000$/.test(c)) return true;
  if (c.length === 4 && Number(c) >= 1900 && Number(c) <= 2099) return true;
  return false;
}
function strongCode(code) { const c = String(code); return c.length >= 6 && !weakCode(c) && (/^[0-9]+$/.test(c) || (/[0-9]/.test(c) && /[A-Za-z]/.test(c)) || c.length >= 8); }

/** Whether the code stands in the text as a run of its own. */
function standsAlone(text, code) {
  let at = text.indexOf(code); const digits = /^[0-9]+$/.test(code);
  while (at >= 0) {
    const b = at > 0 ? text[at - 1] : ''; const a = text[at + code.length] || ''; const b2 = at > 1 ? text[at - 2] : ''; const a2 = text[at + code.length + 1] || '';
    let ok = !/[A-Za-z0-9_]/.test(b) && !/[A-Za-z0-9_]/.test(a) && b !== '#' && !(b === 'x' && b2 === '0');
    // part of a longer number, date, time, version or address: a separator with a digit beyond it, on either side
    if (ok && digits && ((/[.,:\/-]/.test(b) && /[0-9]/.test(b2)) || (/[.,:\/-]/.test(a) && /[0-9]/.test(a2)))) ok = false;
    if (ok && b === '%' ) ok = false; // a percent escape
    if (ok) return true;
    at = text.indexOf(code, at + 1);
  }
  return false;
}

/** Named values of a payload: query and form pairs, and the leaves of JSON (numbers included), as [name, value] with the value as text. */
function namedPairs(text) {
  const out = []; const t = String(text || ''); if (!t) return out;
  const trimmed = t.trim();
  if ((trimmed[0] === '{' || trimmed[0] === '[') && trimmed.length <= 1048576) {
    try { const walk = (v, name, depth) => { if (out.length >= 2000 || depth > 12) return; if (v === null || v === undefined) return; if (typeof v === 'string' || typeof v === 'number') { out.push([name, String(v)]); return; } if (Array.isArray(v)) { v.slice(0, 200).forEach((x) => walk(x, name, depth + 1)); return; } if (typeof v === 'object') Object.keys(v).slice(0, 400).forEach((k) => walk(v[k], k, depth + 1)); }; walk(JSON.parse(trimmed), '', 0); return out; } catch (_) { /* not JSON as a whole: read as pairs */ }
  }
  const q = t.indexOf('?') >= 0 && /^[a-z][a-z0-9+.-]*:\/\//i.test(t) ? t.slice(t.indexOf('?') + 1).split('#')[0] : t;
  if (q.length <= 262144 && q.indexOf('=') > 0) q.split('&').slice(0, 400).forEach((p) => { const eq = p.indexOf('='); if (eq <= 0) return; let k = p.slice(0, eq); let v = p.slice(eq + 1); try { k = decodeURIComponent(k.replace(/\+/g, ' ')); } catch (_) { /* as written */ } try { v = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (_) { /* as written */ } if (k.length <= 120) out.push([k, v]); });
  return out;
}

/**
 * Look for a group's code in one payload text. group: { code, chars: [...], names: [...] } (names: each box's name or id, '' when none).
 * Returns how it was found, or null.
 */
function codeIn(text, group, pairsCache) {
  const code = String(group.code || ''); if (code.length < 4 || !text) return null;
  const pairs = pairsCache && pairsCache.pairs ? pairsCache.pairs : namedPairs(text); if (pairsCache) pairsCache.pairs = pairs;
  const boxNames = {}; (group.names || []).forEach((n) => { if (n) boxNames[n] = true; });
  for (const [name, value] of pairs) { if (value !== code) continue; if (boxNames[name] === true) return 'the boxes joined, as the value of a field named after one of the boxes'; if (codeLikeName(name)) return `the boxes joined, as the value of "${String(name).slice(0, 60)}"`; }
  // one value per box, under the boxes' own names (each box named, all names different)
  const names = group.names || []; const chars = group.chars || [];
  if (names.length >= 4 && names.length === chars.length && names.every((n) => n) && new Set(names).size === names.length) {
    const byName = {}; for (const [name, value] of pairs) if (boxNames[name] === true && byName[name] === undefined) byName[name] = value;
    if (names.every((n, i) => byName[n] === chars[i])) return 'one value per box, under the boxes’ own names';
  }
  if (strongCode(code)) {
    if (standsAlone(text, code)) return 'the boxes joined, as written';
    const b = Buffer.from(code, 'utf8').toString('base64'); const bn = b.replace(/=+$/, ''); if (bn.length >= 8 && standsAlone(text, bn)) return 'the boxes joined, base64';
    const hx = Buffer.from(code, 'utf8').toString('hex'); if (standsAlone(text.toLowerCase(), hx)) return 'the boxes joined, hex';
  }
  return null;
}

/** Digit runs of four to eight digits in a text (for knowing that a code's digits had been sent before they were typed). */
function digitRuns(text, max = 4000) { const out = []; const re = /[0-9]{4,8}/g; let m; const t = String(text || '').slice(0, 262144); while ((m = re.exec(t)) && out.length < max) out.push(m[0]); return out; }

module.exports = { codeIn, namedPairs, standsAlone, weakCode, strongCode, codeLikeName, nameWords, digitRuns };
