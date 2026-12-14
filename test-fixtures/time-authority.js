'use strict';
// A time-stamping authority for tests: it answers RFC 3161 requests on 127.0.0.1 with replies signed by a key and a
// self-signed certificate made here, so the tests need no network. `mode` makes it misbehave in one named way.
const crypto = require('node:crypto');
const http = require('node:http');
const { OID, der: D } = require('../lib/time-stamp');

const { der, derSeq, derSet, derInt, derOid, derOctets, derNull, readDer, children, oidText } = D;
const utf8 = (text) => der(0x0c, Buffer.from(text, 'utf8'));
const utcTime = (date) => der(0x17, Buffer.from(date.toISOString().replace(/[-:T]/g, '').slice(2, 14) + 'Z', 'latin1'));
const generalizedTime = (date) => der(0x18, Buffer.from(date.toISOString().replace(/[-:T]/g, '').slice(0, 14) + 'Z', 'latin1'));
const algorithm = (oid, withNull = true) => (withNull ? derSeq(derOid(oid), derNull()) : derSeq(derOid(oid)));

/** A key and a self-signed certificate. kind: 'ec' (P-256) or 'rsa'. timeStamping: whether the certificate says it is for time-stamping. */
function makeAuthority({ kind = 'ec', name = 'Test Time Authority', timeStamping = true, validFrom = new Date(Date.now() - 86400000), validTo = new Date(Date.now() + 86400000 * 365) } = {}) {
  const { privateKey, publicKey } = kind === 'rsa' ? crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }) : crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const signatureAlgorithm = kind === 'rsa' ? algorithm(OID.sha256WithRsa) : algorithm(OID.ecdsaSha256, false);
  const subject = derSeq(derSet(derSeq(derOid('2.5.4.3'), utf8(name))));
  const serial = derInt(crypto.randomBytes(8));
  const extensions = [derSeq(derOid('2.5.29.19'), der(0x01, [0xff]), derOctets(derSeq(der(0x01, [0xff]))))];
  if (timeStamping) extensions.push(derSeq(derOid('2.5.29.37'), der(0x01, [0xff]), derOctets(derSeq(derOid(OID.timeStamping)))));
  const tbs = derSeq(der(0xa0, derInt([2])), serial, signatureAlgorithm, subject, derSeq(utcTime(validFrom), utcTime(validTo)), subject, publicKey.export({ type: 'spki', format: 'der' }), der(0xa3, derSeq(...extensions)));
  const certificate = derSeq(tbs, signatureAlgorithm, der(0x03, Buffer.from([0]), crypto.sign('sha256', tbs, privateKey)));
  return { kind, privateKey, certificate, issuer: subject, serial, signatureAlgorithm, pem: new crypto.X509Certificate(certificate).toString() };
}

/** The reply to one request. mode: good | wrong-imprint | wrong-nonce | bad-signature | refuse | no-certificate. */
function replyTo(request, authority, { mode = 'good', time = new Date() } = {}) {
  if (mode === 'refuse') return derSeq(derSeq(derInt([2]), derSeq(utf8('the request was refused'))));
  const parts = children(request, readDer(request));
  const imprintParts = children(request, parts[1]);
  let digest = Buffer.from(imprintParts[1].content); if (mode === 'wrong-imprint') { digest = Buffer.from(digest); digest[0] ^= 0xff; }
  let nonce = parts.find((p, i) => i > 1 && p.tag === 0x02); nonce = nonce ? Buffer.from(nonce.content) : null; if (nonce && mode === 'wrong-nonce') { nonce = Buffer.from(nonce); nonce[nonce.length - 1] ^= 0x01; }
  const tst = derSeq(derInt([1]), derOid('1.3.6.1.4.1.99999.1'), derSeq(algorithm(OID.sha256), derOctets(digest)), derInt(crypto.randomBytes(8)), generalizedTime(time), ...(nonce ? [derInt(nonce)] : []));
  const attributes = [
    derSeq(derOid(OID.contentType), derSet(derOid(OID.tstInfo))),
    derSeq(derOid(OID.messageDigest), derSet(derOctets(crypto.createHash('sha256').update(tst).digest()))),
    derSeq(derOid(OID.signingCertificateV2), derSet(derSeq(derSeq(derSeq(derOctets(crypto.createHash('sha256').update(authority.certificate).digest()))))))
  ].sort(Buffer.compare);
  const signedAttributes = Buffer.concat(attributes);
  let signature = crypto.sign('sha256', derSet(signedAttributes), authority.privateKey); if (mode === 'bad-signature') { signature = Buffer.from(signature); signature[signature.length - 1] ^= 0x01; }
  const signerInfo = derSeq(derInt([1]), derSeq(authority.issuer, authority.serial), algorithm(OID.sha256), der(0xa0, signedAttributes), authority.signatureAlgorithm, derOctets(signature));
  const signedData = derSeq(derInt([3]), derSet(algorithm(OID.sha256)), derSeq(derOid(OID.tstInfo), der(0xa0, derOctets(tst))), ...(mode === 'no-certificate' ? [] : [der(0xa0, authority.certificate)]), derSet(signerInfo));
  return derSeq(derSeq(derInt([0])), derSeq(derOid(OID.signedData), der(0xa0, signedData)));
}

/** Starts the authority on 127.0.0.1. Extra modes for the transport: hang (never answers), http-500, not-a-reply (wrong content type). */
function startAuthority(authority, options = {}) {
  const state = { mode: options.mode || 'good', requests: [], time: options.time || null };
  const server = http.createServer((req, res) => {
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      const body = Buffer.concat(chunks); state.requests.push({ method: req.method, type: req.headers['content-type'], body });
      if (state.mode === 'hang') return;
      if (state.mode === 'http-500') { res.writeHead(500); res.end('no'); return; }
      if (state.mode === 'not-a-reply') { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end('<p>hello</p>'); return; }
      let reply; try { reply = replyTo(body, authority, { mode: state.mode, time: state.time || new Date() }); } catch (error) { res.writeHead(400); res.end(error.message); return; }
      res.writeHead(200, { 'Content-Type': 'application/timestamp-reply' }); res.end(reply);
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}/tsa`, state, close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(() => done()); }) })));
}

module.exports = { makeAuthority, replyTo, startAuthority, oidText };
