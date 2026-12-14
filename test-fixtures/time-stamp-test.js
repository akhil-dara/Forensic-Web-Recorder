'use strict';
// The independent time-stamp of the seal (RFC 3161), offline: a test authority on 127.0.0.1 signs the replies.
// Covers the request, the checks made on a reply, each way a reply can be wrong, the finish step writing and packaging the
// reply, a dead authority not failing finish, the verifier, and the tool that stamps a case sealed earlier.
const assert = require('node:assert/strict'); const crypto = require('node:crypto'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const AdmZip = require('adm-zip');
const ts = require('../lib/time-stamp');
const { CaseManager } = require('../lib/case-manager'); const { verifyCase } = require('../lib/case-verifier');
const { makeAuthority, startAuthority } = require('./time-authority');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-timestamp-'));
const digestOf = (data) => crypto.createHash('sha256').update(data).digest('hex');
const failed = (result) => result.checks.filter((c) => !c.ok).map((c) => c.name);
async function newCase(policy) { const m = new CaseManager({ rootDir: root, profile: { id: 'test', label: 'test', viewport: { width: 800, height: 600 } }, mode: 'full', originalUrl: '', policy }); m.addEvent('session-start', {}); m.addEvent('page-title', { title: 'a page' }); return m; }

(async () => {
  const servers = [];
  try {
    // the request: version 1, a SHA-256 imprint, a nonce, and the certificate asked for
    const digest = digestOf('some sealed bytes');
    const { request, nonce } = ts.buildRequest(digest, Buffer.from('80aabbccddeeff01', 'hex'));
    const D = ts.der; const parts = D.children(request, D.readDer(request));
    assert.equal(D.intHex(parts[0]), '01'); assert.equal(D.children(request, parts[1])[1].content.toString('hex'), digest); assert.equal(nonce, '80AABBCCDDEEFF01'); assert.deepEqual([...parts[3].raw], [1, 1, 255]);
    assert.throws(() => ts.buildRequest('abc'), /SHA-256/);
    assert.deepEqual(ts.authoritiesFrom(true), ts.DEFAULT_AUTHORITIES); assert.deepEqual(ts.authoritiesFrom(false), []); assert.deepEqual(ts.authoritiesFrom(undefined), []); assert.deepEqual(ts.authoritiesFrom('http://a.test/tsa, ftp://b.test https://c.test'), ['http://a.test/tsa', 'https://c.test']);

    // a good reply, from an elliptic-curve authority and from an RSA one
    for (const kind of ['ec', 'rsa']) {
      const authority = makeAuthority({ kind, name: `Test Time Authority ${kind}` }); const server = await startAuthority(authority); servers.push(server);
      const got = await ts.stampDigest(digest, { authorities: [server.url], deadlineMs: 5000 });
      assert.equal(got.ok, true, JSON.stringify(got.attempts)); assert.deepEqual(failed(got.result), []);
      assert.equal(got.result.imprint, digest); assert.match(got.result.authority, /Test Time Authority/); assert.ok(Math.abs(Date.parse(got.result.gen_time) - Date.now()) < 60000);
      assert.equal(server.state.requests[0].type, 'application/timestamp-query');
      assert.equal(got.result.anchored, false, 'a self-signed test authority is not a root this program ships with');
      assert.equal(ts.verifyTimeStamp(got.reply, { digest }, { roots: [authority.pem] }).anchored, true, 'anchored once its certificate is given as a root');
      // the same reply against other bytes
      const other = ts.verifyTimeStamp(got.reply, { digest: digestOf('other bytes') }); assert.equal(other.ok, false); assert.deepEqual(failed(other), ['the token covers this digest']);
      // one byte of the time-stamp information changed after signing
      const bent = Buffer.from(got.reply); const at = bent.indexOf(Buffer.from(digest, 'hex')); bent[at + 40] ^= 0x01;
      const bentResult = ts.verifyTimeStamp(bent, {}); assert.equal(bentResult.ok, false, 'a reply altered after signing is refused');
    }

    // each way a reply can be wrong
    const authority = makeAuthority(); const server = await startAuthority(authority); servers.push(server);
    const expectRefusal = async (mode, pattern) => { server.state.mode = mode; const got = await ts.stampDigest(digest, { authorities: [server.url], deadlineMs: 1500 }); assert.equal(got.ok, false, mode); assert.match(got.attempts[0].error, pattern, `${mode}: ${got.attempts[0].error}`); };
    await expectRefusal('wrong-imprint', /covers this digest/);
    await expectRefusal('wrong-nonce', /request nonce/);
    await expectRefusal('bad-signature', /signature is the signer/);
    await expectRefusal('refuse', /granted the request.*status 2/);
    await expectRefusal('no-certificate', /signer certificate is in the token/);
    await expectRefusal('http-500', /HTTP 500/);
    await expectRefusal('not-a-reply', /not a time-stamp reply/);
    await expectRefusal('hang', /no answer within/);
    const notForStamping = makeAuthority({ timeStamping: false }); const s2 = await startAuthority(notForStamping); servers.push(s2);
    const wrongUse = await ts.stampDigest(digest, { authorities: [s2.url], deadlineMs: 3000 }); assert.equal(wrongUse.ok, false); assert.match(wrongUse.attempts[0].error, /for time-stamping/);
    const expired = makeAuthority({ validFrom: new Date(Date.now() - 86400000 * 30), validTo: new Date(Date.now() - 86400000) }); const s3 = await startAuthority(expired); servers.push(s3);
    const late = await ts.stampDigest(digest, { authorities: [s3.url], deadlineMs: 3000 }); assert.equal(late.ok, false); assert.match(late.attempts[0].error, /valid at the stamped time/);
    assert.equal(ts.verifyTimeStamp(Buffer.from('not a reply at all'), {}).ok, false);
    // the second authority is asked when the first gives nothing usable
    server.state.mode = 'http-500'; const good = await startAuthority(makeAuthority()); servers.push(good);
    const fallback = await ts.stampDigest(digest, { authorities: [server.url, good.url], deadlineMs: 5000 }); assert.equal(fallback.ok, true); assert.equal(fallback.url, good.url); assert.equal(fallback.attempts.length, 1);
    server.state.mode = 'good';

    // finish: no setting, no request and no file
    const before = server.state.requests.length;
    const plain = await (await newCase({})).finish({ video_tracks: [], tabs: [], windows: [] });
    assert.equal(plain.timeStamp, null); assert.equal(fs.existsSync(path.join(plain.caseDir, 'seal.json.tsr')), false); assert.equal(server.state.requests.length, before, 'nothing is asked unless the session asked for a time-stamp');
    const plainCheck = await verifyCase(plain.caseDir); assert.equal(plainCheck.valid, true, JSON.stringify(plainCheck.issues)); assert.equal(plainCheck.time_stamp, null);

    // finish with the setting: the reply is beside the seal and in the package, and covers the seal as written
    const stamped = await (await newCase({ seal_time_stamp: [server.url] })).finish({ video_tracks: [], tabs: [], windows: [] });
    assert.equal(stamped.timeStamp.written, true, JSON.stringify(stamped.timeStamp)); assert.equal(stamped.manifest.policy.seal_time_stamp[0], server.url, 'the manifest says a time-stamp was asked for, and where');
    const tsr = fs.readFileSync(path.join(stamped.caseDir, 'seal.json.tsr')); const sealBytes = fs.readFileSync(path.join(stamped.caseDir, 'seal.json'));
    assert.equal(ts.verifyTimeStamp(tsr, { digest: digestOf(sealBytes) }).ok, true);
    assert.equal(server.state.requests[server.state.requests.length - 1].body.includes(Buffer.from(digestOf(sealBytes), 'hex')), true, 'what was sent holds the digest of seal.json');
    assert.ok(server.state.requests[server.state.requests.length - 1].body.length < 120, 'and nothing else of any size');
    const zip = new AdmZip(stamped.zipPath); const inZip = zip.getEntry(`${stamped.caseId}/seal.json.tsr`); assert.ok(inZip, 'the package carries the time-stamp'); assert.ok(inZip.getData().equals(tsr)); assert.ok(zip.getEntry(`${stamped.caseId}/seal.json`).getData().equals(sealBytes));
    const v = await verifyCase(stamped.caseDir); assert.equal(v.valid, true, JSON.stringify(v.issues)); assert.equal(v.sealed, true); assert.equal(v.time_stamp.ok, true); assert.equal(v.time_stamp.anchored, false); assert.ok(v.time_stamp.seconds_after_seal >= -1 && v.time_stamp.seconds_after_seal < 30);
    assert.ok(v.warnings.some((w) => /does not end in a root/.test(w)), 'a good signature from an unknown authority is a warning, not an issue');
    const printed = spawnSync(process.execPath, [path.join(__dirname, '..', 'tools', 'verify-case.js'), stamped.caseDir], { encoding: 'utf8' }); assert.equal(printed.status, 0, printed.stdout + printed.stderr); assert.match(printed.stdout, /time-stamp of the seal: GOOD/); assert.match(printed.stdout, /openssl ts -verify/);
    // the seal changed after stamping: the time-stamp no longer covers it
    fs.writeFileSync(path.join(stamped.caseDir, 'seal.json'), sealBytes.toString('utf8').replace('"note"', '"note" '));
    const changed = await verifyCase(stamped.caseDir); assert.equal(changed.valid, false); assert.equal(changed.time_stamp.ok, false); assert.ok(changed.issues.some((i) => /Time-stamp of the seal: the token covers this digest/.test(i)), JSON.stringify(changed.issues));
    fs.writeFileSync(path.join(stamped.caseDir, 'seal.json'), sealBytes);
    // a file that is not a time-stamp
    fs.writeFileSync(path.join(stamped.caseDir, 'seal.json.tsr'), 'junk'); const junk = await verifyCase(stamped.caseDir); assert.equal(junk.valid, false); assert.ok(junk.issues.some((i) => /Time-stamp of the seal/.test(i)));
    fs.writeFileSync(path.join(stamped.caseDir, 'seal.json.tsr'), tsr);

    // an authority that never answers: the case is sealed and packaged all the same, and the result says why there is no time-stamp
    server.state.mode = 'hang'; const m = await newCase({ seal_time_stamp: [server.url] }); m.timeStampDeadlineMs = 1200; const started = Date.now();
    const dead = await m.finish({ video_tracks: [], tabs: [], windows: [] }); assert.ok(Date.now() - started < 15000);
    assert.equal(dead.timeStamp.requested, true); assert.equal(dead.timeStamp.written, false); assert.match(dead.timeStamp.attempts[0].error, /no answer within/); assert.equal(fs.existsSync(path.join(dead.caseDir, 'seal.json.tsr')), false); assert.ok(fs.existsSync(dead.zipPath));
    const deadCheck = await verifyCase(dead.caseDir); assert.equal(deadCheck.valid, true, JSON.stringify(deadCheck.issues)); assert.equal(deadCheck.sealed, true);
    server.state.mode = 'good';

    // the tool: a case sealed earlier, then a plain file
    const tool = path.join(__dirname, '..', 'tools', 'timestamp-case.js'); const run = (...a) => new Promise((resolve) => { const child = spawn(process.execPath, [tool, ...a]); let stdout = ''; let stderr = ''; child.stdout.on('data', (d) => { stdout += d; }); child.stderr.on('data', (d) => { stderr += d; }); child.on('close', (status) => resolve({ status, stdout, stderr })); }); // not spawnSync: the test authority answers from this process
    const later = await run(dead.caseDir, '--tsa', server.url); assert.equal(later.status, 0, later.stdout + later.stderr); assert.match(later.stdout, /time-stamped .* by .*Test Time Authority/);
    const laterCheck = await verifyCase(dead.caseDir); assert.equal(laterCheck.valid, true, JSON.stringify(laterCheck.issues)); assert.equal(laterCheck.time_stamp.ok, true);
    assert.equal((await run(dead.caseDir, '--tsa', server.url)).status, 2, 'an existing time-stamp is not replaced without --force'); assert.equal((await run(dead.caseDir, '--tsa', server.url, '--force')).status, 0);
    const again = await run(dead.zipPath, '--tsa', server.url); assert.equal(again.status, 0, again.stdout + again.stderr); assert.equal(ts.verifyTimeStamp(fs.readFileSync(`${dead.zipPath}.tsr`), { digest: digestOf(fs.readFileSync(dead.zipPath)) }).ok, true);
    const unsealed = fs.mkdtempSync(path.join(root, 'empty-')); assert.equal((await run(unsealed, '--tsa', server.url)).status, 2, 'a folder without a seal is refused');
    server.state.mode = 'http-500'; assert.equal((await run(dead.zipPath, '--tsa', server.url, '--force')).status, 1); server.state.mode = 'good';

    console.log(JSON.stringify({ ok: true, test: 'independent time-stamp of the seal' }));
  } catch (e) { console.error(e); process.exitCode = 1; } finally { for (const s of servers) await s.close(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
})();
