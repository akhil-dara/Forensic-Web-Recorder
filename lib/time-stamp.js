'use strict';

// RFC 3161 time-stamps: an outside time-stamping authority signs "this SHA-256 existed at this time".
// Only the digest leaves the machine. The reply is kept whole (a TimeStampResp, the .tsr file) so it can be
// checked without this program:  openssl ts -verify -data <file> -in <file>.tsr -CAfile <authority root>.pem
//
// What verifyTimeStamp checks is listed check by check in its result. It does not check certificate revocation,
// and "anchored" only says whether the authority's chain ends in a root this Node build ships with.

const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const tls = require('node:tls');

const DEFAULT_AUTHORITIES = Object.freeze(['http://timestamp.digicert.com', 'http://timestamp.sectigo.com']);
const DEFAULT_DEADLINE_MS = 15000;
const MAX_REPLY_BYTES = 256 * 1024;

const OID = Object.freeze({
  sha1: '1.3.14.3.2.26', sha256: '2.16.840.1.101.3.4.2.1', sha384: '2.16.840.1.101.3.4.2.2', sha512: '2.16.840.1.101.3.4.2.3',
  signedData: '1.2.840.113549.1.7.2', tstInfo: '1.2.840.113549.1.9.16.1.4', contentType: '1.2.840.113549.1.9.3', messageDigest: '1.2.840.113549.1.9.4',
  signingCertificate: '1.2.840.113549.1.9.16.2.12', signingCertificateV2: '1.2.840.113549.1.9.16.2.47',
  rsaEncryption: '1.2.840.113549.1.1.1', sha1WithRsa: '1.2.840.113549.1.1.5', sha256WithRsa: '1.2.840.113549.1.1.11', sha384WithRsa: '1.2.840.113549.1.1.12', sha512WithRsa: '1.2.840.113549.1.1.13',
  ecdsaSha256: '1.2.840.10045.4.3.2', ecdsaSha384: '1.2.840.10045.4.3.3', ecdsaSha512: '1.2.840.10045.4.3.4',
  timeStamping: '1.3.6.1.5.5.7.3.8'
});
const HASH_OF = Object.freeze({ [OID.sha1]: 'sha1', [OID.sha256]: 'sha256', [OID.sha384]: 'sha384', [OID.sha512]: 'sha512' });
const SIGNATURE_HASH = Object.freeze({ [OID.sha1WithRsa]: 'sha1', [OID.sha256WithRsa]: 'sha256', [OID.sha384WithRsa]: 'sha384', [OID.sha512WithRsa]: 'sha512', [OID.ecdsaSha256]: 'sha256', [OID.ecdsaSha384]: 'sha384', [OID.ecdsaSha512]: 'sha512' });

// ---- DER: just enough to write a request and read a reply ----
function derLength(n) { if (n < 0x80) return Buffer.from([n]); const bytes = []; let v = n; while (v > 0) { bytes.unshift(v & 0xff); v = Math.floor(v / 256); } return Buffer.from([0x80 | bytes.length, ...bytes]); }
function der(tag, ...parts) { const body = Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p)))); return Buffer.concat([Buffer.from([tag]), derLength(body.length), body]); }
function derOid(dotted) { const n = dotted.split('.').map(Number); const out = [n[0] * 40 + n[1]]; for (const v of n.slice(2)) { const chunk = [v & 0x7f]; let r = Math.floor(v / 128); while (r > 0) { chunk.unshift((r & 0x7f) | 0x80); r = Math.floor(r / 128); } out.push(...chunk); } return der(0x06, Buffer.from(out)); }
/** A non-negative INTEGER from bytes: leading zeros dropped, one zero byte added when the top bit is set. */
function derInt(bytes) { let b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes); let i = 0; while (i < b.length - 1 && b[i] === 0) i += 1; b = b.subarray(i); if (!b.length) b = Buffer.from([0]); if (b[0] & 0x80) b = Buffer.concat([Buffer.from([0]), b]); return der(0x02, b); }
const derSeq = (...parts) => der(0x30, ...parts);
const derSet = (...parts) => der(0x31, ...parts);
const derOctets = (bytes) => der(0x04, bytes);
const derNull = () => Buffer.from([0x05, 0x00]);

/** One element at `offset`: its tag, where its content is, and the element as raw bytes. Indefinite lengths are refused (DER has none). */
function readDer(buf, offset = 0, limit = buf.length) {
  if (offset + 2 > limit) throw new Error('DER: element runs past the end');
  const tag = buf[offset]; if ((tag & 0x1f) === 0x1f) throw new Error('DER: multi-byte tags are not read here');
  let len = buf[offset + 1]; let header = 2;
  if (len & 0x80) { const n = len & 0x7f; if (n === 0 || n > 4) throw new Error('DER: length form not accepted'); if (offset + 2 + n > limit) throw new Error('DER: length runs past the end'); len = 0; for (let i = 0; i < n; i += 1) len = len * 256 + buf[offset + 2 + i]; header = 2 + n; }
  const start = offset + header; const end = start + len; if (end > limit) throw new Error('DER: content runs past the end');
  return { tag, start, end, offset, raw: buf.subarray(offset, end), content: buf.subarray(start, end) };
}
function children(buf, node) { const out = []; let at = node.start; while (at < node.end) { const child = readDer(buf, at, node.end); out.push(child); at = child.end; } return out; }
function oidText(node) { const b = node.content; if (!b.length) return ''; const out = [Math.floor(b[0] / 40), b[0] % 40]; let v = 0; for (let i = 1; i < b.length; i += 1) { v = v * 128 + (b[i] & 0x7f); if (!(b[i] & 0x80)) { out.push(v); v = 0; } } return out.join('.'); }
function intHex(node) { let b = node.content; let i = 0; while (i < b.length - 1 && b[i] === 0) i += 1; b = b.subarray(i); return b.toString('hex').toUpperCase(); }
function timeOf(node) { const s = node.content.toString('latin1'); const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.(\d+))?Z$/.exec(s); if (!m) throw new Error(`time-stamp: time not in the expected form (${s})`); return new Date(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${(m[7] || '0').padEnd(3, '0').slice(0, 3)}Z`).toISOString(); }
function expectTag(node, tag, what) { if (!node || node.tag !== tag) throw new Error(`time-stamp: ${what} is missing or not what the format says`); return node; }

// ---- request ----
/** A TimeStampReq for a SHA-256 digest (hex). Returns the bytes and the nonce (hex) the reply has to repeat. */
function buildRequest(digestHex, nonceBytes = crypto.randomBytes(8)) {
  if (!/^[0-9a-f]{64}$/i.test(String(digestHex))) throw new Error('time-stamp: the digest has to be a SHA-256 in hex');
  const nonce = derInt(nonceBytes);
  const request = derSeq(derInt([1]), derSeq(derSeq(derOid(OID.sha256), derNull()), derOctets(Buffer.from(digestHex, 'hex'))), nonce, Buffer.from([0x01, 0x01, 0xff]));
  return { request, nonce: intHex(readDer(nonce)) };
}

/** POST a request to one authority. Resolves with the reply bytes; rejects on a transport problem, a non-200 answer, the wrong content type, or the deadline. */
function postRequest(url, request, deadlineMs = DEFAULT_DEADLINE_MS) {
  return new Promise((resolve, reject) => {
    let target; try { target = new URL(url); } catch (_) { reject(new Error(`not an address: ${url}`)); return; }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') { reject(new Error(`only http and https authorities are used: ${url}`)); return; }
    let settled = false; const done = (fn, value) => { if (settled) return; settled = true; clearTimeout(timer); fn(value); };
    const req = (target.protocol === 'https:' ? https : http).request(target, { method: 'POST', agent: false, headers: { 'Content-Type': 'application/timestamp-query', 'Content-Length': request.length, Accept: 'application/timestamp-reply', 'User-Agent': 'timestamp-client' } }, (res) => {
      const parts = []; let size = 0;
      res.on('data', (chunk) => { size += chunk.length; if (size > MAX_REPLY_BYTES) { req.destroy(); done(reject, new Error('reply larger than a time-stamp can be')); return; } parts.push(chunk); });
      res.on('end', () => { if (res.statusCode !== 200) { done(reject, new Error(`the authority answered HTTP ${res.statusCode}`)); return; } const type = String(res.headers['content-type'] || '').toLowerCase(); if (!type.startsWith('application/timestamp-reply')) { done(reject, new Error(`the authority answered with ${type || 'no content type'}, not a time-stamp reply`)); return; } done(resolve, Buffer.concat(parts)); });
      res.on('error', (error) => done(reject, error));
    });
    const timer = setTimeout(() => { req.destroy(); done(reject, new Error(`no answer within ${deadlineMs} ms`)); }, deadlineMs);
    req.on('error', (error) => done(reject, error));
    req.end(request);
  });
}

// ---- reply ----
/** Reads a TimeStampResp. Throws when it is not one. A refused request parses fine: status says so and token is null. */
function parseResponse(reply) {
  const top = expectTag(readDer(reply), 0x30, 'the reply');
  const [statusInfo, tokenNode] = children(reply, top);
  const statusParts = children(reply, expectTag(statusInfo, 0x30, 'the status'));
  const status = parseInt(intHex(expectTag(statusParts[0], 0x02, 'the status number')), 16);
  let statusText = ''; const textNode = statusParts.find((p) => p.tag === 0x30); if (textNode) statusText = children(reply, textNode).map((t) => t.content.toString('utf8')).join(' ');
  const out = { status, status_text: statusText, granted: status === 0 || status === 1, token: null };
  if (!tokenNode) return out;
  const contentInfo = children(reply, expectTag(tokenNode, 0x30, 'the token'));
  if (oidText(expectTag(contentInfo[0], 0x06, 'the token type')) !== OID.signedData) throw new Error('time-stamp: the token is not signed data');
  const signedData = readDer(reply, expectTag(contentInfo[1], 0xa0, 'the token body').start, contentInfo[1].end);
  const sd = children(reply, expectTag(signedData, 0x30, 'the signed data'));
  const encap = children(reply, expectTag(sd[2], 0x30, 'the signed content'));
  const contentType = oidText(expectTag(encap[0], 0x06, 'the signed content type'));
  if (contentType !== OID.tstInfo) throw new Error('time-stamp: the signed content is not time-stamp information');
  const tstOctets = readDer(reply, expectTag(encap[1], 0xa0, 'the time-stamp information').start, encap[1].end);
  if (tstOctets.tag !== 0x04) throw new Error('time-stamp: the time-stamp information is not in the expected form');
  const tstBytes = tstOctets.content;
  const tst = children(tstBytes, expectTag(readDer(tstBytes), 0x30, 'the time-stamp information'));
  const imprint = children(tstBytes, expectTag(tst[2], 0x30, 'the message imprint'));
  const info = { version: parseInt(intHex(tst[0]), 16), policy: oidText(expectTag(tst[1], 0x06, 'the policy')), hash_algorithm: HASH_OF[oidText(children(tstBytes, imprint[0])[0])] || oidText(children(tstBytes, imprint[0])[0]), imprint: expectTag(imprint[1], 0x04, 'the imprint').content.toString('hex'), serial: intHex(expectTag(tst[3], 0x02, 'the serial number')), gen_time: timeOf(expectTag(tst[4], 0x18, 'the time')), nonce: null, accuracy_ms: null };
  for (const extra of tst.slice(5)) {
    if (extra.tag === 0x02) info.nonce = intHex(extra);
    else if (extra.tag === 0x30) { let ms = 0; for (const a of children(tstBytes, extra)) { const v = parseInt(a.content.toString('hex') || '0', 16); if (a.tag === 0x02) ms += v * 1000; else if (a.tag === 0x80) ms += v; else if (a.tag === 0x81) ms += v / 1000; } info.accuracy_ms = ms; }
  }
  const certificates = []; let signerInfos = null;
  for (const part of sd.slice(3)) { if (part.tag === 0xa0) for (const c of children(reply, part)) { if (c.tag === 0x30) certificates.push(Buffer.from(c.raw)); } else if (part.tag === 0x31) signerInfos = part; }
  const signers = children(reply, expectTag(signerInfos, 0x31, 'the signer list'));
  if (signers.length !== 1) throw new Error(`time-stamp: one signer is expected, the token has ${signers.length}`);
  const si = children(reply, expectTag(signers[0], 0x30, 'the signer'));
  const signer = { sid: si[1], digest_oid: oidText(children(reply, expectTag(si[2], 0x30, 'the signer digest'))[0]), signed_attrs: null, signature_oid: null, signature: null };
  let at = 3; if (si[at] && si[at].tag === 0xa0) { signer.signed_attrs = si[at]; at += 1; }
  signer.signature_oid = oidText(children(reply, expectTag(si[at], 0x30, 'the signature algorithm'))[0]);
  signer.signature = Buffer.from(expectTag(si[at + 1], 0x04, 'the signature').content);
  if (signer.sid.tag === 0x30) { const ias = children(reply, signer.sid); signer.issuer = Buffer.from(ias[0].raw); signer.serial = intHex(ias[1]); } else signer.key_id = signer.sid.content.toString('hex');
  const attrs = {}; let signedAttrBytes = null;
  if (signer.signed_attrs) { signedAttrBytes = Buffer.from(signer.signed_attrs.raw); signedAttrBytes[0] = 0x31; for (const attr of children(reply, signer.signed_attrs)) { const [type, values] = children(reply, attr); attrs[oidText(type)] = children(reply, values).map((v) => ({ tag: v.tag, raw: Buffer.from(v.raw), content: Buffer.from(v.content) })); } }
  out.token = { der: Buffer.from(tokenNode.raw), info, tst_bytes: Buffer.from(tstBytes), certificates, signer: { issuer: signer.issuer || null, serial: signer.serial || null, key_id: signer.key_id || null, digest_oid: signer.digest_oid, signature_oid: signer.signature_oid, signature: signer.signature }, signed_attr_bytes: signedAttrBytes, attributes: attrs };
  return out;
}

function certIdentity(certDer) { const tbs = children(certDer, children(certDer, readDer(certDer))[0]); const base = tbs[0].tag === 0xa0 ? 1 : 0; return { serial: intHex(tbs[base]), issuer: Buffer.from(tbs[base + 2].raw) }; }
let bundledRoots = null;
function rootStore() { if (!bundledRoots) { bundledRoots = []; for (const pem of tls.rootCertificates) { try { bundledRoots.push(new crypto.X509Certificate(pem)); } catch (_) { /* a root this build cannot read is not an anchor */ } } } return bundledRoots; }
function issuedBy(cert, issuer) { try { return cert.checkIssued(issuer) && cert.verify(issuer.publicKey); } catch (_) { return false; } }

/**
 * Checks a reply against the digest it should cover. `expected.nonce` (hex) is checked when given: it is only known to whoever made the request.
 * `roots`: extra trusted roots (PEM or DER) beside the ones this Node build ships with.
 * Returns { ok, checks: [{ name, ok, detail }], ... } where ok means every check that could be made passed; anchoring is reported apart.
 */
function verifyTimeStamp(reply, expected = {}, { roots = [] } = {}) {
  const checks = []; const add = (name, ok, detail) => { checks.push({ name, ok, detail: detail || '' }); return ok; };
  let parsed; try { parsed = parseResponse(reply); } catch (error) { add('reply is a time-stamp response', false, error.message); return { ok: false, anchored: false, checks }; }
  add('reply is a time-stamp response', true);
  if (!add('the authority granted the request', parsed.granted && Boolean(parsed.token), parsed.granted ? (parsed.token ? '' : 'no token in the reply') : `status ${parsed.status}${parsed.status_text ? ` (${parsed.status_text})` : ''}`)) return { ok: false, anchored: false, status: parsed.status, checks };
  const { info, tst_bytes: tstBytes, certificates, signer, signed_attr_bytes: signedAttrBytes, attributes } = parsed.token;
  const result = { ok: false, anchored: false, status: parsed.status, gen_time: info.gen_time, serial: info.serial, policy: info.policy, hash_algorithm: info.hash_algorithm, imprint: info.imprint, nonce: info.nonce, accuracy_ms: info.accuracy_ms, authority: null, signer_sha256: null, chain: [], anchor: null, checks };
  if (expected.digest) add('the token covers this digest', info.hash_algorithm === 'sha256' && info.imprint === String(expected.digest).toLowerCase(), info.hash_algorithm === 'sha256' ? (info.imprint === String(expected.digest).toLowerCase() ? '' : `the token covers ${info.imprint}`) : `the token uses ${info.hash_algorithm}`);
  if (expected.nonce) add('the token repeats the request nonce', info.nonce === String(expected.nonce).toUpperCase(), info.nonce === String(expected.nonce).toUpperCase() ? '' : `sent ${expected.nonce}, got ${info.nonce || 'none'}`);
  // the signer: the embedded certificate the token names
  let x509s = []; try { x509s = certificates.map((c) => new crypto.X509Certificate(c)); } catch (error) { add('the embedded certificates can be read', false, error.message); }
  let signerCert = null;
  if (signer.serial) { const at = certificates.findIndex((c) => { try { const id = certIdentity(c); return id.serial === signer.serial && id.issuer.equals(signer.issuer); } catch (_) { return false; } }); if (at >= 0) signerCert = x509s[at] || null; }
  const digestName = HASH_OF[signer.digest_oid]; const signatureHash = signer.signature_oid === OID.rsaEncryption ? digestName : SIGNATURE_HASH[signer.signature_oid];
  const signedBytes = signedAttrBytes || tstBytes;
  const verifies = (cert) => { try { return crypto.verify(signatureHash, signedBytes, cert.publicKey, signer.signature); } catch (_) { return false; } };
  if (!signerCert && signer.key_id && signatureHash) signerCert = x509s.find(verifies) || null;
  if (!add('the signer certificate is in the token', Boolean(signerCert), signerCert ? '' : 'the token names a signer whose certificate it does not carry')) return result;
  result.authority = signerCert.subject.replace(/\n/g, ', ').replace(/\\,/g, ','); result.signer_sha256 = signerCert.fingerprint256.replace(/:/g, '').toLowerCase();
  if (!digestName || !signatureHash) add('the signature algorithm is one this program checks', false, `digest ${signer.digest_oid}, signature ${signer.signature_oid}`);
  else {
    if (signedAttrBytes) {
      const md = attributes[OID.messageDigest] && attributes[OID.messageDigest][0];
      add('the signed digest matches the time-stamp information', Boolean(md) && md.content.equals(crypto.createHash(digestName).update(tstBytes).digest()), md ? '' : 'no message digest among the signed attributes');
      const ct = attributes[OID.contentType] && attributes[OID.contentType][0];
      add('the signed content type is time-stamp information', Boolean(ct) && oidText({ content: ct.content }) === OID.tstInfo);
      const v2 = attributes[OID.signingCertificateV2] && attributes[OID.signingCertificateV2][0]; const v1 = attributes[OID.signingCertificate] && attributes[OID.signingCertificate][0];
      if (v2 || v1) {
        let bound = false; let detail = '';
        try { const raw = (v2 || v1).raw; const first = children(raw, children(raw, children(raw, readDer(raw))[0])[0]); let alg = v2 ? 'sha256' : 'sha1'; let hashNode = first[0]; if (v2 && hashNode.tag === 0x30) { alg = HASH_OF[oidText(children(raw, hashNode)[0])] || null; hashNode = first[1]; } bound = Boolean(alg) && hashNode.content.equals(crypto.createHash(alg).update(signerCert.raw).digest()); } catch (error) { detail = error.message; }
        add('the token is bound to the signer certificate', bound, detail);
      } else add('the token is bound to the signer certificate', false, 'no signing-certificate attribute');
    }
    add('the signature is the signer certificate\'s', verifies(signerCert));
  }
  let eku = []; try { eku = signerCert.keyUsage || []; } catch (_) { eku = []; }
  add('the signer certificate is for time-stamping', eku.includes(OID.timeStamping), eku.length ? '' : 'no extended key usage');
  const at = Date.parse(info.gen_time);
  add('the signer certificate was valid at the stamped time', at >= Date.parse(signerCert.validFrom) && at <= Date.parse(signerCert.validTo), `${signerCert.validFrom} to ${signerCert.validTo}`);
  // the chain, as far as the token carries it, then whether it ends in a known root
  const extra = []; for (const r of roots) { try { extra.push(new crypto.X509Certificate(r)); } catch (_) { /* not a certificate */ } }
  const selfSigned = (c) => issuedBy(c, c);
  let top = signerCert; const seen = new Set([top.fingerprint256]); result.chain.push(top.subject.replace(/\n/g, ', ').replace(/\\,/g, ','));
  for (let guard = 0; guard < 8 && !selfSigned(top); guard += 1) { const next = x509s.find((c) => !seen.has(c.fingerprint256) && issuedBy(top, c)); if (!next) break; top = next; seen.add(top.fingerprint256); result.chain.push(top.subject.replace(/\n/g, ', ').replace(/\\,/g, ',')); }
  const known = extra.concat(rootStore());
  const anchor = known.find((r) => r.fingerprint256 === top.fingerprint256) || known.find((r) => issuedBy(top, r));
  result.anchored = Boolean(anchor); result.anchor = anchor ? anchor.subject.replace(/\n/g, ', ').replace(/\\,/g, ',') : null;
  result.ok = checks.every((c) => c.ok);
  return result;
}

/**
 * Asks the authorities in turn for a time-stamp over a SHA-256 digest and checks the reply before accepting it.
 * Resolves, never rejects: { ok, url, reply, result, attempts: [{ url, error }] }.
 */
async function stampDigest(digestHex, { authorities = DEFAULT_AUTHORITIES, deadlineMs = DEFAULT_DEADLINE_MS, roots = [] } = {}) {
  const attempts = []; const until = Date.now() + deadlineMs;
  for (const url of authorities) {
    const left = until - Date.now(); if (left < 500) { attempts.push({ url, error: 'no time left before the deadline' }); continue; }
    try {
      const { request, nonce } = buildRequest(digestHex);
      const reply = await postRequest(url, request, left);
      const result = verifyTimeStamp(reply, { digest: digestHex, nonce }, { roots });
      if (!result.ok) { const bad = result.checks.find((c) => !c.ok); attempts.push({ url, error: `reply not accepted: ${bad.name}${bad.detail ? ` (${bad.detail})` : ''}` }); continue; }
      return { ok: true, url, reply, result, attempts };
    } catch (error) { attempts.push({ url, error: error.message }); }
  }
  return { ok: false, url: null, reply: null, result: null, attempts };
}

/** The authorities to ask, from a setting: true or 'on' means the defaults; one address or a list means those. Anything else means none. */
function authoritiesFrom(setting) {
  if (setting === true || setting === 'on' || setting === '1') return [...DEFAULT_AUTHORITIES];
  const list = (Array.isArray(setting) ? setting : typeof setting === 'string' ? setting.split(/[\s,]+/) : []).map((s) => String(s).trim()).filter((s) => /^https?:\/\/[^\s]+$/i.test(s));
  return list.slice(0, 4);
}

module.exports = { DEFAULT_AUTHORITIES, DEFAULT_DEADLINE_MS, OID, buildRequest, postRequest, parseResponse, verifyTimeStamp, stampDigest, authoritiesFrom, der: { der, derSeq, derSet, derInt, derOid, derOctets, derNull, readDer, children, oidText, intHex } };
