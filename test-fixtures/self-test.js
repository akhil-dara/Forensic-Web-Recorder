'use strict';
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const AdmZip = require('adm-zip');
const fixture = require('./build-fixture-case');
const verifier = require('../lib/case-verifier');

// This test has stalled without output on rare runs. The watchdog names the step it was in, so the next stall can be traced.
let step = 'start'; let stepCount = 0;
const tracked = (name, fn) => async (...args) => { stepCount += 1; step = `${name} call ${stepCount}`; const value = await fn(...args); step += ' (returned)'; return value; };
const buildFixtureCase = tracked('buildFixtureCase', fixture.buildFixtureCase);
const verifyCase = tracked('verifyCase', verifier.verifyCase);
setTimeout(() => { console.error(`self-test stalled; last step: ${step}`); process.exit(1); }, 100000).unref();

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-self-test-'));
  const result = await buildFixtureCase({ rootDir: root, frames: 20, fps: 10 });
  assert.ok(fs.existsSync(result.zipPath), 'zip should exist');
  { // the package hash sits beside the zip (it is written after the seal), and the viewer shows the manifest hash for a Get-FileHash comparison
    const zipHex = require('node:crypto').createHash('sha256').update(fs.readFileSync(result.zipPath)).digest('hex');
    assert.equal(result.zipSha256, zipHex, 'finish returns the zip SHA-256');
    assert.equal(fs.readFileSync(result.zipPath + '.sha256', 'utf8'), zipHex + ' *' + require('node:path').basename(result.zipPath) + String.fromCharCode(10), 'sidecar in sha256sum format');
    const manifestHex = require('node:crypto').createHash('sha256').update(fs.readFileSync(require('node:path').join(result.caseDir, 'manifest.json'))).digest('hex');
    assert.ok(fs.readFileSync(require('node:path').join(result.caseDir, 'case-viewer.html'), 'utf8').includes(manifestHex), 'viewer carries the manifest SHA-256');
  }
  for (const file of ['manifest.json', 'report.html', 'case-viewer.html', 'events.ndjson.gz', 'seal.json', 'traffic.har', 'traffic.saz', 'profile.json']) assert.ok(fs.existsSync(path.join(result.caseDir, file)), `${file} should exist`);
  assert.ok(!fs.existsSync(path.join(result.caseDir, 'case-in-progress.json')), 'in-progress marker must be removed after sealing');
  // Traffic exports carry WebSocket connections: HAR in Chrome's _webSocketMessages shape with decoded protocol messages, SAZ with a frame-log sidecar and structured frames.
  const har = JSON.parse(fs.readFileSync(path.join(result.caseDir, 'traffic.har'), 'utf8'));
  const wsEntry = har.log.entries.find((e) => e._resourceType === 'websocket');
  assert.ok(wsEntry && /sockjs\/websocket/.test(wsEntry.request.url), 'HAR must contain the WebSocket connection');
  assert.equal(wsEntry.response.status, 101); assert.equal(wsEntry._webSocketMessages.length, 2); assert.equal(wsEntry._webSocketMessages[0].type, 'receive'); assert.equal(wsEntry._webSocketMessages[1].type, 'send'); assert.ok(wsEntry._webSocketMessages[1].data.includes('ping'));
  assert.ok(wsEntry._fwr_decoded.some((m) => m.protocol === 'meteor-ddp' && m.raw_event_id), 'decoded DDP messages link to raw frame events');
  const { openEncryptedZip } = require('../lib/encrypted-zip'); const saz = openEncryptedZip(path.join(result.caseDir, 'traffic.saz'), '');
  const wFile = saz.entries.find((e) => /^raw\/\d+_w\.txt$/.test(e.name)); assert.ok(wFile, 'SAZ must hold the WebSocket frames in Fiddler\'s _w.txt');
  const wRaw = saz.extract(wFile.name).toString('latin1'); assert.ok(/Request-Length: \d+\r\nID: /.test(wRaw) && /Response-Length: \d+\r\nID: /.test(wRaw), 'Fiddler frame file has both directions');
  const wLog = saz.entries.find((e) => /^fwr\/\d+_websocket-log\.txt$/.test(e.name)); assert.ok(wLog, 'SAZ must hold the readable WebSocket frame log');
  const wText = saz.extract(wLog.name).toString('utf8'); assert.ok(/CLIENT->SERVER/.test(wText) && /SERVER->CLIENT/.test(wText) && /meteor-ddp/.test(wText), 'frame log lists both directions with decodings');
  const meta = JSON.parse(saz.extract('FWR-traffic-metadata.json').toString('utf8')); assert.equal(meta.websocket_sessions.length, 1); assert.equal(meta.websocket_sessions[0].frames.length, 2); assert.ok(meta.websocket_sessions[0].frames[0].decoded.length >= 1);
  const manifest = JSON.parse(fs.readFileSync(path.join(result.caseDir, 'manifest.json'), 'utf8'));
  assert.equal(manifest.schema_version, '0.3.0');
  assert.equal(manifest.capture_health.sources['cdp.network'].status, 'captured');
  assert.equal(manifest.capture_health.sources['page.clipboard'].status, 'redacted');
  assert.equal(manifest.capture_health.summary.overall, 'partial', 'redacted clipboard source keeps the ledger partial');
  assert.ok(manifest.capture_health.issues.length >= 2);
  assert.ok(manifest.video_tracks.length === 1);
  assert.equal(manifest.video_tracks[0].status, 'captured');
  assert.ok(manifest.video_tracks[0].frame_count >= 10, `expected frames, got ${manifest.video_tracks[0].frame_count}`);
  assert.ok(manifest.artifacts.some((a) => a.kind === 'video'), 'video artifact missing');
  assert.ok(manifest.artifacts.some((a) => a.kind === 'video-frame-index'), 'frame index artifact missing');
  assert.ok(manifest.artifacts.some((a) => a.kind === 'har' && a.derived === true), 'HAR must be labeled derived');
  const events = zlib.gunzipSync(fs.readFileSync(path.join(result.caseDir, 'events.ndjson.gz'))).toString('utf8').trim().split('\n').map((line) => JSON.parse(line));
  assert.equal(events.length, manifest.event_count);
  assert.ok(events.some((e) => e.type === 'health-status' && e.source_id === 'netlog' && e.status === 'captured'), 'health changes must be journaled');
  assert.equal(events.at(-1).type, 'session-sealing', 'sealing marker must be the last journaled event');
  assert.ok(events.some((e) => e.type === 'session-sealing'));

  const report = fs.readFileSync(path.join(result.caseDir, 'case-viewer.html'), 'utf8'); const readable = fs.readFileSync(path.join(result.caseDir, 'report.html'), 'utf8'); assert.ok(readable.includes('The session, step by step') && !/<script/i.test(readable), 'report.html is the script-free case report');
  for (const marker of ['Forensic Web Recorder', 'FWRCaseModel', 'CASE_EVENTS', 'CASE_MANIFEST', 'CASE_VIDEO', 'timeline', 'nearest frame', 'relation', 'POP-0001', 'derived', 'invoice.pdf', 'Capture health', 'extractIndicators', 'CASE_VIEWER_OMITTED']) assert.ok(report.includes(marker), `report should include ${marker}`);
  assert.ok(!/<script[^>]*src=["']https?:/.test(report), 'viewer must not load remote scripts');
  assert.ok(!/href=["']https?:\/\/login-example/.test(report), 'viewer must not link to captured URLs');

  // Reserved provenance fields cannot be overridden by callers (hostile-page injection).
  const { CaseManager } = require('../lib/case-manager');
  const injRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-self-test-inject-'));
  const inj = new CaseManager({ rootDir: injRoot, profile: { id: 'p', label: 'p', viewport: { width: 1, height: 1 } }, mode: 'standard', originalUrl: '' });
  const first = inj.addEvent('session-start', {});
  const forged = inj.addEvent('evil', { event_id: 'FORGED', event_sequence: 999, previous_event_hash: 'f'.repeat(64), timestamp_utc: '2031-01-01T00:00:00.000Z', monotonic_ns: '1', event_hash: 'x', type: 'cdp-forged' });
  assert.equal(forged.type, 'evil'); assert.equal(forged.event_sequence, 2); assert.equal(forged.previous_event_hash, first.event_hash); assert.notEqual(forged.event_id, 'FORGED'); assert.ok(forged.timestamp_utc < '2030'); assert.deepEqual(forged.rejected_reserved_fields.sort(), ['event_hash', 'event_id', 'event_sequence', 'monotonic_ns', 'previous_event_hash', 'timestamp_utc', 'type']);
  await inj.finish({});
  assert.throws(() => inj.addArtifact({ kind: 'x', name: 'x.bin', data: Buffer.from('late') }), /sealed/, 'artifacts cannot be added after sealing');
  assert.throws(() => inj.addEvent('late', {}), /sealed/);
  const injVerified = await verifyCase(inj.caseDir); assert.deepEqual(injVerified.issues, []);
  // Planting an undeclared file into artifacts/ or touching a sealed top-level file is rejected.
  fs.writeFileSync(path.join(inj.caseDir, 'artifacts', `${'a'.repeat(64)}.html`), '<html>planted</html>');
  const planted = await verifyCase(inj.caseDir); assert.ok(planted.issues.some((i) => /Undeclared file in artifacts/.test(i)) && planted.issues.some((i) => /do not match filename hash/.test(i)), planted.issues.join('\n'));
  fs.appendFileSync(path.join(inj.caseDir, 'report.html'), '<!-- tampered -->');
  const reportTamper = await verifyCase(inj.caseDir); assert.ok(reportTamper.issues.some((i) => /Sealed file modified after sealing: report.html/.test(i)), reportTamper.issues.join('\n'));
  fs.rmSync(injRoot, { recursive: true, force: true });
  const { selectViewerEvents } = require('../lib/report');
  const many = []; for (let i = 0; i < 1000; i++) many.push({ type: i % 2 ? 'dom-mutation-summary' : 'click', event_sequence: i + 1 });
  const capped = selectViewerEvents(many, 600);
  assert.equal(capped.events.length, 500, 'low-value types are omitted first');
  assert.equal(capped.omitted.by_type['dom-mutation-summary'], 500);
  assert.ok(capped.events.every((e) => e.type === 'click'));
  assert.equal(selectViewerEvents(many, 5000).omitted, null);
  const zip = new AdmZip(result.zipPath);
  const names = zip.getEntries().map((entry) => entry.entryName);
  for (const name of ['manifest.json', 'report.html', 'seal.json', 'events.ndjson.gz']) assert.ok(names.some((n) => n.endsWith(`/${name}`)), `zip missing ${name}`);

  const verified = await verifyCase(result.caseDir);
  assert.deepEqual(verified.issues, [], `valid case should have no issues: ${JSON.stringify(verified.issues)}`);
  assert.equal(verified.valid, true); assert.equal(verified.complete, true); assert.equal(verified.sealed, true);
  assert.equal(verified.acquisition.overall, 'partial', 'verifier must not report completeness from integrity alone');
  assert.ok(verified.acquisition.degraded_sources.includes('page.clipboard'));
  assert.equal(verified.video_tracks[0].ok, true);

  // Corrupt an artifact → rejected with a specific issue.
  const corruptRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-self-test-corrupt-'));
  const corruptCase = await buildFixtureCase({ rootDir: corruptRoot, withVideo: false, frames: 0 });
  const corruptManifest = JSON.parse(fs.readFileSync(path.join(corruptCase.caseDir, 'manifest.json'), 'utf8'));
  const download = corruptManifest.artifacts.find((a) => a.kind === 'download');
  fs.appendFileSync(path.join(corruptCase.caseDir, download.path), 'tampered');
  const corruptResult = await verifyCase(corruptCase.caseDir);
  assert.equal(corruptResult.valid, false);
  assert.ok(corruptResult.issues.some((i) => /Artifact bytes do not match filename hash/.test(i)), corruptResult.issues.join('\n'));
  assert.ok(corruptResult.issues.some((i) => /SHA-256 mismatch/.test(i)));
  assert.equal(corruptResult.video_tracks.length, 0, 'fixture built without video declares no tracks');
  assert.equal(corruptResult.acquisition.sources['video.window-main'].status, 'unavailable');

  // Corrupt an event → chain rejected.
  const eventRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-self-test-event-'));
  const eventCase = await buildFixtureCase({ rootDir: eventRoot, withVideo: false, frames: 0 });
  const gz = path.join(eventCase.caseDir, 'events.ndjson.gz');
  const lines = zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8').trim().split('\n');
  const tampered = JSON.parse(lines[5]); tampered.url = 'https://attacker.invalid/'; tampered.event_hash = 'f'.repeat(64); lines[5] = JSON.stringify(tampered);
  fs.writeFileSync(gz, zlib.gzipSync(`${lines.join('\n')}\n`));
  const eventResult = await verifyCase(eventCase.caseDir);
  assert.equal(eventResult.valid, false);
  assert.ok(eventResult.issues.some((i) => /Event hash mismatch/.test(i)));
  assert.ok(eventResult.issues.some((i) => /Event chain link mismatch/.test(i)));
  assert.ok(eventResult.issues.some((i) => /SHA-256 mismatch: events.ndjson.gz/.test(i)));

  // Unsealed case stays reviewable and is reported as incomplete, never complete.
  const unsealedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-self-test-unsealed-'));
  const unsealed = await buildFixtureCase({ rootDir: unsealedRoot, withVideo: false, frames: 0, unsealed: true });
  fs.closeSync(unsealed.manager.journalFd); unsealed.manager.journalFd = null;
  const unsealedResult = await verifyCase(unsealed.caseDir);
  assert.equal(unsealedResult.complete, false);
  assert.equal(unsealedResult.sealed, false);
  assert.equal(unsealedResult.valid, true, JSON.stringify(unsealedResult.issues));
  assert.match(unsealedResult.note, /not sealed/);

  // Recovery of an unsealed case produces a reviewable, verifiable, explicitly unsealed manifest + viewer.
  const { recoverCase } = require('../lib/case-recovery');
  const recRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-self-test-recover-'));
  const interrupted = await buildFixtureCase({ rootDir: recRoot, withVideo: false, frames: 0, unsealed: true });
  fs.closeSync(interrupted.manager.journalFd); interrupted.manager.journalFd = null;
  const recovered = recoverCase(interrupted.caseDir);
  assert.ok(recovered.artifacts >= 4, `recovered artifacts: ${recovered.artifacts}`); assert.equal(recovered.missing, 0);
  assert.ok(fs.existsSync(path.join(interrupted.caseDir, 'case-viewer.html'))); assert.ok(fs.existsSync(path.join(interrupted.caseDir, 'recovery.json')));
  const recManifest = JSON.parse(fs.readFileSync(path.join(interrupted.caseDir, 'manifest.json'), 'utf8')); assert.equal(recManifest.recovered, true); assert.equal(recManifest.capture_health.summary.overall, 'partial'); assert.equal(recManifest.capture_health.sources.recovery.status, 'partial');
  const recVerified = await verifyCase(interrupted.caseDir); assert.deepEqual(recVerified.issues, [], recVerified.issues.join('\n')); assert.equal(recVerified.complete, true); assert.equal(recVerified.recovered, true); assert.equal(recVerified.sealed, false); assert.ok(recVerified.warnings.some((w) => /Recovered case/.test(w)));
  assert.throws(() => recoverCase(result.caseDir), /already exists/, 'a finalized case is not recovered');
  // Torn-tail journal (crash mid-write) and a corrupt gzip beside an intact raw journal both recover and verify.
  const tornRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-self-test-torn-'));
  const torn = await buildFixtureCase({ rootDir: tornRoot, withVideo: false, frames: 0, unsealed: true });
  fs.closeSync(torn.manager.journalFd); torn.manager.journalFd = null;
  fs.appendFileSync(path.join(torn.caseDir, 'events.ndjson'), '{"event_id":"CASE-X-E9999","type":"half-written');
  fs.writeFileSync(path.join(torn.caseDir, 'events.ndjson.gz'), Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x00]));
  const tornRecovered = recoverCase(torn.caseDir);
  const tornManifest = JSON.parse(fs.readFileSync(path.join(torn.caseDir, 'manifest.json'), 'utf8'));
  assert.equal(tornManifest.unparseable_lines, 1); assert.equal(tornManifest.event_count, tornManifest.parsed_event_count + 1, 'event_count counts journal lines like the verifier'); assert.ok(tornManifest.journal_gzip_error, 'gzip failure is recorded and the raw journal is used');
  assert.ok(fs.existsSync(path.join(torn.caseDir, 'events.ndjson.gz.corrupt')) && !fs.existsSync(path.join(torn.caseDir, 'events.ndjson.gz')), 'unreadable gzip is set aside so the raw journal is authoritative');
  const tornVerified = await verifyCase(torn.caseDir);
  assert.ok(tornVerified.issues.every((i) => /Invalid event JSON/.test(i)), `only the torn line may be reported: ${tornVerified.issues.join('\n')}`); assert.equal(tornVerified.recovered, true);
  assert.ok(tornRecovered.events >= 10);
  fs.rmSync(tornRoot, { recursive: true, force: true });
  fs.rmSync(recRoot, { recursive: true, force: true });
  console.log(JSON.stringify({ ok: true, caseId: result.caseId, zipPath: result.zipPath, events: events.length, video_frames: manifest.video_tracks[0].frame_count }));
  for (const dir of [root, corruptRoot, eventRoot, unsealedRoot]) fs.rmSync(dir, { recursive: true, force: true });
})().catch((error) => { console.error(error.stack || error); process.exit(1); });
