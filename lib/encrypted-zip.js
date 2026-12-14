'use strict';
// Password-protected zip writer for handing evidence files (downloads, bodies, artifacts) to another analyst or a sandbox.
// Two ciphers:
//   aes256    — WinZip AES-256 (AE-2: AES-CTR with little-endian counter, PBKDF2-HMAC-SHA1 1000 rounds, HMAC-SHA1 auth code). Opened by 7-Zip, WinZip, WinRAR, pyzipper, macOS Keka, p7zip.
//   zipcrypto — traditional PKWARE encryption. Weak by design, but every unzip tool opens it; it is the malware-sharing convention ("infected").
// Streaming: members are read, hashed (sha256 of the plaintext), deflated, encrypted and written without buffering whole files. Sizes beyond 4 GiB per member are refused (no zip64 here).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const MAX_MEMBER = 0xFFFFFFFF;
const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32Update(crc, byte) { return (CRC_TABLE[(crc ^ byte) & 0xFF] ^ (crc >>> 8)) >>> 0; }

function dosDateTime(date) {
  const d = date instanceof Date && Number.isFinite(date.getTime()) ? date : new Date();
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107);
  const time = ((d.getHours() & 0x1F) << 11) | ((d.getMinutes() & 0x3F) << 5) | ((d.getSeconds() >> 1) & 0x1F);
  const day = (((year - 1980) & 0x7F) << 9) | (((d.getMonth() + 1) & 0x0F) << 5) | (d.getDate() & 0x1F);
  return { time, date: day };
}
function sanitizeName(name) { const parts = String(name).replace(/\\/g, '/').split('/').filter((p) => p && p !== '.' && p !== '..'); const clean = parts.join('/'); return clean || 'file'; }

/** AES-256-CTR with the little-endian counter WinZip uses (starts at 1); Node's aes-256-ctr increments big-endian, so the keystream is produced with ECB. */
class WinZipAesEncrypt extends Transform {
  constructor({ aesKey, hmacKey }) {
    super();
    this.ecb = crypto.createCipheriv('aes-256-ecb', aesKey, null); this.ecb.setAutoPadding(false);
    this.hmac = crypto.createHmac('sha1', hmacKey);
    this.counter = Buffer.alloc(16); this.counter[0] = 1; this.keystream = Buffer.alloc(0); this.used = 0; this.compressedSize = 0;
  }
  _nextKeystream(blocks) {
    const counters = Buffer.alloc(16 * blocks);
    for (let b = 0; b < blocks; b++) { this.counter.copy(counters, b * 16); for (let i = 0; i < 16; i++) { this.counter[i] = (this.counter[i] + 1) & 0xFF; if (this.counter[i] !== 0) break; } }
    return this.ecb.update(counters);
  }
  _transform(chunk, _enc, done) {
    const out = Buffer.alloc(chunk.length);
    let o = 0;
    while (o < chunk.length) {
      if (this.used >= this.keystream.length) { const blocks = Math.max(1, Math.min(4096, Math.ceil((chunk.length - o) / 16))); this.keystream = this._nextKeystream(blocks); this.used = 0; }
      const n = Math.min(chunk.length - o, this.keystream.length - this.used);
      for (let i = 0; i < n; i++) out[o + i] = chunk[o + i] ^ this.keystream[this.used + i];
      o += n; this.used += n;
    }
    this.hmac.update(out); this.compressedSize += out.length;
    done(null, out);
  }
  authCode() { return this.hmac.digest().subarray(0, 10); }
}

/** Traditional PKWARE encryption. */
class ZipCryptoEncrypt extends Transform {
  constructor(password) {
    super();
    this.k0 = 0x12345678; this.k1 = 0x23456789; this.k2 = 0x34567890; this.compressedSize = 0;
    for (const byte of Buffer.from(password, 'utf8')) this._update(byte);
  }
  _update(byte) {
    this.k0 = crc32Update(this.k0, byte);
    this.k1 = (Math.imul((this.k1 + (this.k0 & 0xFF)) >>> 0, 134775813) + 1) >>> 0;
    this.k2 = crc32Update(this.k2, this.k1 >>> 24);
  }
  _streamByte() { const t = (this.k2 | 2) & 0xFFFF; return (Math.imul(t, t ^ 1) >>> 8) & 0xFF; }
  encryptByte(plain) { const c = plain ^ this._streamByte(); this._update(plain); return c; }
  _transform(chunk, _enc, done) { const out = Buffer.alloc(chunk.length); for (let i = 0; i < chunk.length; i++) out[i] = this.encryptByte(chunk[i]); this.compressedSize += out.length; done(null, out); }
}

class Hasher extends Transform { constructor() { super(); this.hash = crypto.createHash('sha256'); this.crc = 0xFFFFFFFF; this.size = 0; } _transform(chunk, _e, done) { this.hash.update(chunk); for (let i = 0; i < chunk.length; i++) this.crc = crc32Update(this.crc, chunk[i]); this.size += chunk.length; done(null, chunk); } digest() { return { sha256: this.hash.digest('hex'), crc32: (this.crc ^ 0xFFFFFFFF) >>> 0, size: this.size }; } }

function u16(n) { const b = Buffer.alloc(2); b.writeUInt16LE(n & 0xFFFF); return b; }
function u32(n) { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b; }

/**
 * @param {{ outPath: string, password: string, cipher?: 'aes256'|'zipcrypto', members: Array<{ name: string, sourcePath: string, mtime?: Date }>, comment?: string, level?: number }} options
 * @returns {Promise<{ path: string, size: number, zip_sha256: string, cipher: string, members: Array<{ name, size, sha256, compressed_size, crc32 }> }>}
 */
async function createEncryptedZip({ outPath, password, cipher = 'aes256', members, comment = '', level = 6 }) {
  if (!password || typeof password !== 'string') throw new Error('A password is required');
  if (!['aes256', 'zipcrypto'].includes(cipher)) throw new Error(`Unknown cipher ${cipher}`);
  if (!Array.isArray(members) || !members.length) throw new Error('No members to export');
  const fd = fs.openSync(outPath, 'w', 0o600);
  const zipHash = crypto.createHash('sha256');
  let offset = 0;
  const writeSync = (buf) => { let written = 0; while (written < buf.length) written += fs.writeSync(fd, buf, written, buf.length - written); zipHash.update(buf); offset += buf.length; };
  const central = []; const report = []; const names = new Set();
  try {
    for (const member of members) {
      let name = sanitizeName(member.name); let suffix = 1; while (names.has(name)) { const ext = path.extname(name); name = `${name.slice(0, name.length - ext.length)} (${suffix++})${ext}`; } names.add(name);
      const stat = fs.statSync(member.sourcePath);
      if (stat.size > MAX_MEMBER) throw new Error(`${name} is larger than 4 GiB; zip64 is not supported by this exporter`);
      const nameBuf = Buffer.from(name, 'utf8');
      const { time, date } = dosDateTime(member.mtime || stat.mtime);
      const flags = 0x0001 | 0x0008 | 0x0800; // encrypted, data descriptor follows, UTF-8 names
      const aes = cipher === 'aes256';
      const extra = aes ? Buffer.concat([u16(0x9901), u16(7), u16(2), Buffer.from('AE'), Buffer.from([3]), u16(8)]) : Buffer.alloc(0);
      const versionNeeded = aes ? 51 : 20; const method = aes ? 99 : 8;
      const localOffset = offset;
      writeSync(Buffer.concat([u32(0x04034b50), u16(versionNeeded), u16(flags), u16(method), u16(time), u16(date), u32(0), u32(0), u32(0), u16(nameBuf.length), u16(extra.length), nameBuf, extra]));
      const hasher = new Hasher();
      const deflate = zlib.createDeflateRaw({ level });
      let encryptor; let prefix; let salt;
      if (aes) {
        salt = crypto.randomBytes(16);
        const derived = crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), salt, 1000, 66, 'sha1');
        encryptor = new WinZipAesEncrypt({ aesKey: derived.subarray(0, 32), hmacKey: derived.subarray(32, 64) });
        prefix = Buffer.concat([salt, derived.subarray(64, 66)]);
      } else {
        encryptor = new ZipCryptoEncrypt(password);
        const header = crypto.randomBytes(12); header[11] = (time >> 8) & 0xFF; // with a data descriptor the check byte is the high byte of the DOS time
        prefix = Buffer.from(header.map((b) => encryptor.encryptByte(b)));
      }
      writeSync(prefix);
      const sink = new Transform({ transform(chunk, _e, done) { writeSync(chunk); done(); } });
      await pipeline(fs.createReadStream(member.sourcePath), hasher, deflate, encryptor, sink);
      const plain = hasher.digest();
      let compressedSize = prefix.length + encryptor.compressedSize;
      if (aes) { const auth = encryptor.authCode(); writeSync(auth); compressedSize += auth.length; }
      const crc = aes ? 0 : plain.crc32; // AE-2 stores no CRC
      writeSync(Buffer.concat([u32(0x08074b50), u32(crc), u32(compressedSize), u32(plain.size)]));
      central.push(Buffer.concat([u32(0x02014b50), u16(0x0033), u16(versionNeeded), u16(flags), u16(method), u16(time), u16(date), u32(crc), u32(compressedSize), u32(plain.size), u16(nameBuf.length), u16(extra.length), u16(0), u16(0), u16(0), u32(0), u32(localOffset), nameBuf, extra]));
      report.push({ name, size: plain.size, sha256: plain.sha256, crc32: plain.crc32.toString(16).padStart(8, '0'), compressed_size: compressedSize, source: member.sourcePath });
    }
    const cdOffset = offset; const cdBuf = Buffer.concat(central); writeSync(cdBuf);
    const commentBuf = Buffer.from(comment || '', 'utf8').subarray(0, 0xFFFF);
    writeSync(Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length), u32(cdBuf.length), u32(cdOffset), u16(commentBuf.length), commentBuf]));
  } finally { fs.closeSync(fd); }
  return { path: outPath, size: offset, zip_sha256: zipHash.digest('hex'), cipher, members: report };
}

/** Decrypt one member's stored bytes (prefix + ciphertext + auth code) back to the deflated stream, verifying the password and the auth code. */
function decryptMember(entry, stored, password) {
  if (entry.aes) {
    const saltLen = 16; const salt = stored.subarray(0, saltLen); const pv = stored.subarray(saltLen, saltLen + 2);
    const derived = crypto.pbkdf2Sync(Buffer.from(password, 'utf8'), salt, 1000, 66, 'sha1');
    if (!derived.subarray(64, 66).equals(pv)) throw new Error(`wrong password for ${entry.name}`);
    const body = stored.subarray(saltLen + 2, stored.length - 10); const auth = stored.subarray(stored.length - 10);
    const expected = crypto.createHmac('sha1', derived.subarray(32, 64)).update(body).digest().subarray(0, 10);
    if (!expected.equals(auth)) throw new Error(`auth code mismatch for ${entry.name} (tampered or truncated)`);
    const dec = new WinZipAesEncrypt({ aesKey: derived.subarray(0, 32), hmacKey: derived.subarray(32, 64) }); // CTR: encrypt === decrypt
    const out = []; dec.on('data', (d) => out.push(d)); dec.write(body); dec.end();
    return Buffer.concat(out);
  }
  const zc = new ZipCryptoEncrypt(password);
  const out = Buffer.alloc(stored.length);
  for (let i = 0; i < stored.length; i++) { const c = stored[i]; const p = c ^ zc._streamByte(); zc._update(p); out[i] = p; }
  if (out[11] !== ((entry.time >> 8) & 0xFF)) throw new Error(`wrong password for ${entry.name}`);
  return out.subarray(12);
}

/**
 * Read an encrypted zip written by createEncryptedZip (or any WinZip-AES / ZipCrypto zip without zip64). Returns members with plaintext sha256; `extract(name)` returns the bytes.
 * Used by the unit tests so an export can be checked without third-party software.
 */
function openEncryptedZip(zipPath, password) {
  const buf = fs.readFileSync(zipPath);
  let eocd = -1; for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('not a zip file (no end of central directory)');
  const count = buf.readUInt16LE(eocd + 10); const cdOffset = buf.readUInt32LE(eocd + 16); const comment = buf.subarray(eocd + 22, eocd + 22 + buf.readUInt16LE(eocd + 20)).toString('utf8');
  const entries = []; let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('corrupt central directory');
    const flags = buf.readUInt16LE(p + 8); const method = buf.readUInt16LE(p + 10); const time = buf.readUInt16LE(p + 12); const crc = buf.readUInt32LE(p + 16); const csize = buf.readUInt32LE(p + 20); const usize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28); const extraLen = buf.readUInt16LE(p + 30); const commentLen = buf.readUInt16LE(p + 32); const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8'); const extra = buf.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen);
    let aes = false; let realMethod = method;
    for (let e = 0; e + 4 <= extra.length;) { const id = extra.readUInt16LE(e); const len = extra.readUInt16LE(e + 2); if (id === 0x9901 && len >= 7) { aes = true; realMethod = extra.readUInt16LE(e + 9); if (extra[e + 8] !== 3) throw new Error(`${name}: only AES-256 is supported`); } e += 4 + len; }
    entries.push({ name, flags, method: realMethod, aes, time, crc, csize, usize, localOffset, encrypted: Boolean(flags & 1) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  const extract = (name) => {
    const entry = entries.find((e) => e.name === name); if (!entry) throw new Error(`no member ${name}`);
    const lp = entry.localOffset; if (buf.readUInt32LE(lp) !== 0x04034b50) throw new Error('corrupt local header');
    const dataStart = lp + 30 + buf.readUInt16LE(lp + 26) + buf.readUInt16LE(lp + 28);
    const stored = buf.subarray(dataStart, dataStart + entry.csize);
    const deflated = entry.encrypted ? decryptMember(entry, stored, password) : stored;
    // ZipCrypto carries no authentication code: changed bytes show up as data that will not decompress, or as a CRC or size mismatch below.
    const inflate = (data) => { try { return zlib.inflateRawSync(data); } catch (error) { throw new Error(`${name}: damaged or tampered${entry.aes ? "" : ", or the password is wrong"}: could not be decompressed (${error.message})`); } };
    const plain = entry.method === 8 ? inflate(deflated) : entry.method === 0 ? deflated : (() => { throw new Error(`${name}: unsupported compression method ${entry.method}`); })();
    if (plain.length !== entry.usize) throw new Error(`${name}: damaged or tampered${entry.aes ? "" : ", or the password is wrong"}: size mismatch`);
    if (!entry.aes) { let c = 0xFFFFFFFF; for (const b of plain) c = crc32Update(c, b); if (((c ^ 0xFFFFFFFF) >>> 0) !== entry.crc) throw new Error(`${name}: damaged or tampered, or the password is wrong: CRC mismatch`); }
    return plain;
  };
  return { comment, entries, extract, verifyAll() { return entries.map((e) => { const data = extract(e.name); return { name: e.name, size: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex'), cipher: e.aes ? 'aes256' : e.encrypted ? 'zipcrypto' : 'none' }; }); } };
}

module.exports = { createEncryptedZip, openEncryptedZip, sanitizeName };
