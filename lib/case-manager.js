'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const archiver = require('archiver');

// What a stored artifact may be called on disk. Anything a shell or browser would run or render gets .txt added (page.html becomes <hash>.html.txt);
// anything unknown becomes .bin. The real name stays in the manifest.
const KEEP_EXT = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.webm', '.mp4', '.json', '.gz', '.txt', '.body', '.download', '.har', '.saz', '.zip', '.ndjson', '.log', '.csv', '.pdf']);
const TEXT_EXT = new Set(['.html', '.htm', '.xhtml', '.svg', '.xml', '.js', '.mjs', '.css', '.hta', '.mhtml', '.mht']);
/** Every file of a case folder, relative paths, sorted so two packagings of the same folder list files in the same order. Links are not followed. */
function listCaseFiles(root) { const out = []; const walk = (dir, rel) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) { const next = rel ? path.join(rel, entry.name) : entry.name; if (entry.isDirectory()) walk(path.join(dir, entry.name), next); else if (entry.isFile()) out.push(next); } }; walk(root, ''); return out; }
function inertExtension(name) { const ext = path.extname(String(name || '')).toLowerCase(); if (!ext) return ''; if (KEEP_EXT.has(ext)) return ext; if (TEXT_EXT.has(ext)) return `${ext}.txt`; return '.bin'; }
const { pipeline } = require('node:stream/promises');
const { renderReport } = require('./report');
const { exportTraffic } = require('./traffic-export');
const { CaptureHealthLedger } = require('./capture-health');
const { stampDigest, authoritiesFrom, DEFAULT_DEADLINE_MS } = require('./time-stamp');

const EVENT_SCHEMA_VERSION = '0.3.1';
const RESERVED_EVENT_FIELDS = Object.freeze(['event_id', 'event_sequence', 'event_schema_version', 'type', 'timestamp_utc', 'monotonic_ms', 'monotonic_ns', 'monotonic_clock', 'previous_event_hash', 'event_hash']);
const MANIFEST_SCHEMA_VERSION = '0.3.0';

function utcStamp(date = new Date()) { return date.toISOString(); }
const MARKER_EVERY_MS = 250; // How often, at most, the in-progress marker's checkpoint is rewritten while events keep coming
function sha256(data) { return crypto.createHash('sha256').update(data).digest('hex'); }

function sha256FileSync(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const hash = crypto.createHash('sha256');
  const chunk = Buffer.allocUnsafe(4 * 1024 * 1024);
  let size = 0;
  try { let count; do { count = fs.readSync(fd, chunk, 0, chunk.length, null); if (count > 0) { hash.update(chunk.subarray(0, count)); size += count; } } while (count > 0); }
  finally { fs.closeSync(fd); }
  return { sha256: hash.digest('hex'), size };
}

function safeName(value) { return String(value || 'artifact').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120); }

/** Resolve a promise or reject after a deadline; used to keep Finish bounded. */
function withDeadline(promise, ms, label) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label} exceeded ${ms} ms deadline`)), ms); })]).finally(() => clearTimeout(timer));
}

class CaseManager {
  constructor({ rootDir, profile, mode = 'standard', originalUrl = '', policy = {}, health = null }) {
    this.rootDir = rootDir;
    this.profile = profile;
    this.mode = mode;
    this.originalUrl = originalUrl;
    this.policy = policy;
    this.caseId = `CASE-${new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}`;
    this.caseDir = path.join(rootDir, this.caseId);
    this.artifactsDir = path.join(this.caseDir, 'artifacts');
    this.events = [];
    this.artifacts = [];
    this.startedAt = utcStamp();
    this.startedMs = Date.now();
    this.startedMonotonicNs = process.hrtime.bigint();
    this.endedAt = null;
    this.nextEventId = 1;
    this.previousEventHash = '0'.repeat(64);
    this.finalizationStage = 'capturing';
    this.sealed = false;
    fs.mkdirSync(this.artifactsDir, { recursive: true });
    try { fs.chmodSync(this.caseDir, 0o700); fs.chmodSync(this.artifactsDir, 0o700); } catch (_) { /* platform without POSIX modes */ }
    fs.writeFileSync(path.join(this.caseDir, 'profile.json'), JSON.stringify(this.profile, null, 2), { mode: 0o600 });
    this.inProgressPath = path.join(this.caseDir, 'case-in-progress.json');
    this.journalPath = path.join(this.caseDir, 'events.ndjson');
    this.journalFd = fs.openSync(this.journalPath, 'a', 0o600);
    this.lastJournalSync = Date.now();
    this.health = health || new CaptureHealthLedger();
    this.health.onChange = (change) => { if (this.journalFd !== null) this.addEvent('health-status', { source_id: change.source_id, status: change.status, reason: change.reason, change_kind: change.kind, previous_status: change.previous_status, message: change.message }); };
    this.clock = { nowMs: () => Date.now(), nowNs: () => process.hrtime.bigint() };
    this.setFinalizationStage('capturing');
  }

  /** The directory is final but the package failed: keep a marker that says exactly that. */
  setFinalizationStageAfterSealFailure(stage) { try { fs.writeFileSync(this.inProgressPath, `${JSON.stringify({ case_id: this.caseId, status: 'directory-final-package-failed', finalization_stage: stage, updated_utc: utcStamp(), last_event_sequence: this.nextEventId - 1, last_event_hash: this.previousEventHash, journal_status: 'closed', recovery_note: 'All case files are final; only the .webcase.zip package failed. Re-package the directory or verify it in place.' }, null, 2)}\n`, { mode: 0o600 }); } catch (_) { /* best effort */ } }

  setFinalizationStage(stage) {
    if (this.sealed) return;
    const normalizedStage = String(stage).slice(0, 240);
    const marker = {
      case_id: this.caseId, created_utc: this.startedAt, updated_utc: utcStamp(), mode: this.mode, original_url: this.originalUrl,
      status: 'in-progress', finalization_stage: normalizedStage, journal_status: this.journalFd === null ? 'closed' : 'open',
      last_event_sequence: this.nextEventId - 1, last_event_hash: this.previousEventHash,
      recovery_note: 'A remaining marker indicates an interrupted or unsealed case. Run the verifier before analysis.'
    };
    const temporaryPath = `${this.inProgressPath}.tmp`;
    const fd = fs.openSync(temporaryPath, 'w', 0o600);
    try { fs.writeFileSync(fd, `${JSON.stringify(marker, null, 2)}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(temporaryPath, this.inProgressPath);
    this.finalizationStage = normalizedStage;
    this.lastMarkerWrite = Date.now(); if (this.markerTimer) { clearTimeout(this.markerTimer); this.markerTimer = null; }
  }

  /**
   * The marker's checkpoint (the last event's sequence and hash) once Finish has been asked for. It was rewritten for
   * every event: a file opened, written, synced to disk and renamed each time. When Finish is asked for on a busy page the
   * recorder still has thousands of events to journal, and a CPU profile of such a run showed 60 % of the recorder's thread in
   * these writes (about 200 events a second, three minutes to drain what a 14 s flood left). The checkpoint is now written at
   * most every 250 ms while events keep coming, once more 250 ms after the last of them, and at every change of stage, so it is
   * never more than a quarter of a second behind the journal; the journal itself is synced to disk every second, as before.
   */
  checkpointSoon() {
    if (this.sealed || this.finalizationStage === 'capturing') return;
    const since = Date.now() - (this.lastMarkerWrite || 0);
    if (since >= MARKER_EVERY_MS) { try { this.setFinalizationStage(this.finalizationStage); } catch (_) { /* best effort */ } return; }
    if (this.markerTimer) return;
    this.markerTimer = setTimeout(() => { this.markerTimer = null; if (this.sealed || this.finalizationStage === 'capturing') return; try { this.setFinalizationStage(this.finalizationStage); } catch (_) { /* best effort */ } }, MARKER_EVERY_MS - since);
    if (this.markerTimer.unref) this.markerTimer.unref();
  }

  addEvent(type, data = {}) {
    if (this.journalFd === null) throw new Error(`Case ${this.caseId} is sealed; cannot add ${type}`);
    // Caller data goes first; reserved provenance fields are assigned afterwards so no source can override them.
    const supplied = data && typeof data === 'object' ? data : {};
    const event = { ...supplied };
    for (const key of RESERVED_EVENT_FIELDS) if (key in supplied) { event.rejected_reserved_fields = event.rejected_reserved_fields || []; event.rejected_reserved_fields.push(key); delete event[key]; }
    event.event_id = `${this.caseId}-E${String(this.nextEventId++).padStart(6, '0')}`;
    event.event_sequence = this.nextEventId - 1;
    event.event_schema_version = EVENT_SCHEMA_VERSION;
    event.type = type;
    event.timestamp_utc = utcStamp();
    event.monotonic_ms = Math.round(performance.now());
    event.monotonic_ns = process.hrtime.bigint().toString();
    event.monotonic_clock = 'node-process-hrtime';
    event.previous_event_hash = this.previousEventHash;
    event.event_hash = sha256(JSON.stringify(event));
    this.previousEventHash = event.event_hash;
    this.events.push(event);
    // U+2028 and U+2029 written as \\u escapes (the same JSON, the same hash), so a reader that also ends lines there still sees one event per line
    fs.writeSync(this.journalFd, `${JSON.stringify(event).replace(/[\u2028\u2029]/g, (c) => (c === '\u2028' ? '\\u2028' : '\\u2029'))}\n`);
    if (Date.now() - this.lastJournalSync >= 1000) { fs.fsyncSync(this.journalFd); this.lastJournalSync = Date.now(); }
    if (this.finalizationStage !== 'capturing') this.checkpointSoon();
    if (typeof this.onEvent === 'function') { try { this.onEvent(event); } catch (_) { /* observers never break capture */ } }
    return event;
  }

  addArtifact({ kind, name, data, mime = 'application/octet-stream', metadata = {} }) { /* stored extension: see inertExtension() */
    this.assertOpen('artifact');
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
    const hash = sha256(buffer);
    const ext = inertExtension(name);
    const filename = `${hash}${ext}`;
    const target = path.join(this.artifactsDir, filename);
    if (!fs.existsSync(target)) fs.writeFileSync(target, buffer, { mode: 0o600 });
    const artifact = { artifact_id: `${this.caseId}-A${String(this.artifacts.length + 1).padStart(6, '0')}`, kind, name: safeName(name), path: path.relative(this.caseDir, target).split(path.sep).join('/'), mime, size: buffer.length, sha256: hash, created_utc: utcStamp(), ...metadata };
    this.artifacts.push(artifact);
    return artifact;
  }

  assertOpen(what) { if (this.journalFd === null) throw new Error(`Case ${this.caseId} is sealed; cannot add ${what}`); }

  addTextArtifact(options) { return this.addArtifact({ ...options, data: Buffer.from(options.data, 'utf8') }); }

  /** Register a file already inside the case directory (NetLog, video) without loading it into memory. Optionally move it under artifacts/ by hash. */
  addFileArtifact({ kind, name, sourcePath, mime = 'application/octet-stream', metadata = {}, contentAddress = false }) {
    this.assertOpen('artifact');
    const absolutePath = path.resolve(sourcePath);
    let relativePath = path.relative(this.caseDir, absolutePath);
    if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) throw new Error('File artifact must be inside the case directory');
    const digest = sha256FileSync(absolutePath);
    if (contentAddress) {
      const ext = path.extname(name || '') || path.extname(absolutePath) || '';
      const target = path.join(this.artifactsDir, `${digest.sha256}${ext}`);
      if (!fs.existsSync(target)) fs.renameSync(absolutePath, target); else fs.unlinkSync(absolutePath);
      relativePath = path.relative(this.caseDir, target);
    }
    const artifact = { artifact_id: `${this.caseId}-A${String(this.artifacts.length + 1).padStart(6, '0')}`, kind, name: safeName(name), path: relativePath.split(path.sep).join('/'), mime, size: digest.size, sha256: digest.sha256, created_utc: utcStamp(), ...metadata };
    this.artifacts.push(artifact);
    return artifact;
  }

  /** Import a file from outside the case directory (temporary download/video) into content-addressed storage. */
  importFileArtifact({ kind, name, sourcePath, mime = 'application/octet-stream', metadata = {} }) {
    this.assertOpen('artifact');
    const digest = sha256FileSync(sourcePath);
    // A downloaded file keeps its real name in the manifest only. On disk it has no extension the shell would run or open, so a double-click in the case folder does nothing.
    const ext = kind === 'download' ? '.download' : inertExtension(name || sourcePath);
    const target = path.join(this.artifactsDir, `${digest.sha256}${ext}`);
    if (!fs.existsSync(target)) { try { fs.renameSync(sourcePath, target); } catch (_) { fs.copyFileSync(sourcePath, target); try { fs.unlinkSync(sourcePath); } catch (__) { /* ignore */ } } } else { try { fs.unlinkSync(sourcePath); } catch (_) { /* ignore */ } }
    // Mark of the Web: if the file is ever renamed back and opened on Windows, SmartScreen and Office treat it as an internet download. An alternate stream; the file's bytes and hash are untouched.
    if (kind === 'download' && process.platform === 'win32') { try { fs.writeFileSync(`${target}:Zone.Identifier`, `[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=${String(metadata.source_url || '').replace(/[\r\n]/g, '').slice(0, 2000)}\r\n`); } catch (_) { /* not NTFS */ } }
    try { fs.chmodSync(target, kind === 'download' ? 0o400 : 0o600); } catch (_) { /* ignore */ }
    const artifact = { artifact_id: `${this.caseId}-A${String(this.artifacts.length + 1).padStart(6, '0')}`, kind, name: safeName(name), path: path.relative(this.caseDir, target).split(path.sep).join('/'), mime, size: digest.size, sha256: digest.sha256, created_utc: utcStamp(), ...(kind === 'download' ? { stored_inert: true } : {}), ...metadata };
    this.artifacts.push(artifact);
    return artifact;
  }

  legacyCounters() {
    const count = (predicate) => this.events.reduce((total, event) => total + (predicate(event) ? 1 : 0), 0);
    return {
      network_requests: count((e) => e.type === 'network-request'),
      network_responses: count((e) => e.type === 'network-response'),
      request_bodies_captured: count((e) => e.type === 'network-request' && ['captured-text', 'truncated'].includes(e.upload_body_status)),
      request_bodies_unavailable: count((e) => e.type === 'network-request' && e.upload_body_status === 'unavailable-to-cdp'),
      response_bodies_captured: count((e) => e.type === 'response-body-captured'),
      response_bodies_unavailable: count((e) => e.type === 'response-body-unavailable'),
      response_bodies_partial: count((e) => e.type === 'response-body-partial'),
      requests_open_at_finish: count((e) => e.type === 'network-open-at-finish'),
      response_bodies_skipped_by_policy: count((e) => e.type === 'response-body-not-requested'),
      cdp_source_errors: count((e) => e.type === 'capture-source-error'),
      related_targets_attached: count((e) => e.type === 'related-target-attached'),
      screenshots: count((e) => e.type === 'screenshot'),
      dom_snapshots: count((e) => e.type === 'dom-snapshot'),
      interactions: count((e) => ['click', 'dblclick', 'contextmenu', 'keydown', 'input', 'change', 'submit', 'pointerdown', 'pointerup', 'scroll'].includes(e.type)),
      popups_requested: count((e) => e.type === 'popup-request'),
      downloads: count((e) => e.type === 'download-start'),
      clipboard_related_events: count((e) => String(e.type).includes('clipboard') || ['copy', 'paste', 'cut'].includes(e.type)),
      video_frames_indexed: count((e) => e.type === 'video-frame-index')
    };
  }

  async finish(extra = {}, { deadlineMs = 180000 } = {}) {
    if (this.journalFd === null) throw new Error('Case journal is already closed; this case cannot be sealed again in place');
    const { tabs = [], windows = [], video_tracks: videoTracks = [], browser = null, finish_timings: finishTimings = null, ...rest } = extra;
    this.setFinalizationStage('finalizing-health-ledger');
    this.health.finalize();
    this.addEvent('session-sealing', { event_count_before_seal: this.events.length, artifact_count: this.artifacts.length, video_track_count: videoTracks.length });
    this.setFinalizationStage('sealing-journal');
    this.endedAt = utcStamp();
    fs.fsyncSync(this.journalFd);
    fs.closeSync(this.journalFd);
    this.journalFd = null;
    this.setFinalizationStage('compressing-journal');
    const profileFile = path.join(this.caseDir, 'profile.json');
    fs.writeFileSync(profileFile, JSON.stringify(this.profile, null, 2), { mode: 0o600 });
    const eventGzip = path.join(this.caseDir, 'events.ndjson.gz');
    await withDeadline(pipeline(fs.createReadStream(this.journalPath), zlib.createGzip({ level: 6 }), fs.createWriteStream(eventGzip, { mode: 0o600 })), deadlineMs, 'Journal compression');
    fs.unlinkSync(this.journalPath);

    this.setFinalizationStage('writing-traffic-exports');
    let trafficExports = [];
    let exportStatus = { status: 'captured', reason: null };
    try {
      trafficExports = (await withDeadline(exportTraffic({ caseDir: this.caseDir, caseId: this.caseId, events: this.events, artifacts: this.artifacts }), deadlineMs, 'Traffic export')).map((item) => ({ ...item, ...sha256FileSync(path.join(this.caseDir, item.path)), derived: true, authoritative_source: 'events.ndjson.gz' }));
    } catch (error) { exportStatus = { status: 'unavailable', reason: `export-failed: ${error.message}` }; }

    this.setFinalizationStage('writing-manifest-and-report');
    const healthSnapshot = this.health.snapshot();
    healthSnapshot.sources['derived.traffic-exports'] = { source_id: 'derived.traffic-exports', description: 'HAR and SAZ projections of observed HTTP events', scope: 'derived', status: exportStatus.status, reason: exportStatus.reason, counters: { files: trafficExports.length }, details: {}, history: [] };
    const manifest = {
      schema_version: MANIFEST_SCHEMA_VERSION,
      event_schema_version: EVENT_SCHEMA_VERSION,
      acquisition: {
        topology: 'local-electron-recorder',
        browser_surface: 'Electron webview plus Chrome DevTools Protocol and Chromium NetLog',
        isolation_boundary: 'case-scoped Electron session partition; shares the host operating system and kernel; not a virtual machine',
        remote_worker: false,
        visual_scope: 'recorder application windows only (toolbar, tab strip, visible page, recorder-managed popup windows); no desktop capture; audio disabled',
        completeness_note: 'Per-source status in capture_health is the only completeness claim. A valid hash chain proves package integrity since capture, not source completeness.'
      },
      case_id: this.caseId, created_utc: this.startedAt, finished_utc: this.endedAt, mode: this.mode, original_url: this.originalUrl, policy: this.policy, profile: this.profile,
      event_count: this.events.length, event_chain_head: this.previousEventHash,
      capture_health: { ...healthSnapshot, counters: this.legacyCounters(), noteworthy_events: this.events.filter((event) => ['capture-source-error', 'netlog-start-error', 'netlog-stop-error', 'response-body-unavailable', 'render-process-gone', 'video-error', 'video-capture-error', 'video-track-unavailable', 'popup-failed', 'debugger-attach-error'].includes(event.type)).slice(0, 500).map((event) => ({ event_id: event.event_id, type: event.type, source: event.source, reason: event.reason, message: event.message, request_id: event.request_id, tab_id: event.tab_id, window_id: event.window_id })) },
      browser: browser || { windows, tabs, targets: [] },
      tabs, windows,
      video_tracks: videoTracks,
      finish_timings: finishTimings,
      artifact_count: this.artifacts.length + trafficExports.length,
      artifacts: [
        ...this.artifacts,
        ...trafficExports,
        { kind: 'events', path: 'events.ndjson.gz', ...sha256FileSync(eventGzip) },
        { kind: 'profile', path: 'profile.json', ...sha256FileSync(profileFile) }
      ],
      limitations: [
        'This recorder captures browser-owned activity and does not perform endpoint malware execution analysis.',
        'Plaintext HTTPS capture depends on the browser instrumentation and protocol surface available to the build.',
        'Electron NetLog is process-wide during the case interval and may include recorder-process network activity; everything mode records socket bytes and can contain credentials or sensitive content.',
        'HAR and SAZ exports are derived views of observed HTTP events; they do not prove complete network coverage and can omit unavailable, uncaptured, oversized, cached, service-worker, or unsupported-protocol payloads.',
        'HAR/SAZ request bodies may include sensitive form data when Chromium exposes them to the recorder. Protect exported cases as sensitive evidence.',
        'WebSocket and streaming protocol activity remains in the authoritative event stream and is included as supplemental metadata in the SAZ; it is not represented as ordinary HTTP request/response exchanges.',
        'Video tracks record recorder application windows. Seeks resolve to the nearest indexed frame and the viewer reports the delta; exact event-to-frame alignment is not claimed.',
        'User-Agent, locale, timezone and viewport profiles are emulation. The browser engine and host operating system remain Chromium/Electron on the capture host.'
      ],
      ...rest
    };
    const manifestFile = path.join(this.caseDir, 'manifest.json');
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2), { mode: 0o600 });
    const viewerHtml = renderReport(manifest, this.events, this.artifacts, { caseDir: this.caseDir, manifestSha256: sha256(fs.readFileSync(manifestFile)) });
    fs.writeFileSync(path.join(this.caseDir, 'case-viewer.html'), viewerHtml, { mode: 0o600 });
    // The report is the readable record of the session; the viewer is the working tool. Both are derived from the journal and bound by the seal.
    const sealedUtc = utcStamp();
    const sealPreview = { sealed_utc: sealedUtc, manifest_sha256: sha256(fs.readFileSync(manifestFile)), event_chain_head: this.previousEventHash, event_count: this.events.length };
    let reportHtml = viewerHtml; let reportNote = 'written';
    try { reportHtml = require('./case-report').renderCaseReport(manifest, this.events, this.artifacts, { caseDir: this.caseDir, seal: sealPreview }); } catch (error) { reportNote = `report could not be written (${error.message}); report.html is a copy of the viewer`; }
    const reportFile = path.join(this.caseDir, 'report.html');
    fs.writeFileSync(reportFile, reportHtml, { mode: 0o600 });
    let pdfSha = null; let pdfBytes = null; let pdfNote = 'not produced: no PDF printer on this host';
    if (typeof this.pdfPrinter === 'function') { try { const pdf = await withDeadline(this.pdfPrinter(reportFile, this.caseId, { note: `sealed ${sealPreview.sealed_utc.replace('T', ' ').replace(/(\.\d+)?Z$/, ' UTC')} · manifest SHA-256 ${sealPreview.manifest_sha256.slice(0, 12)}` }), 60000, 'report PDF'); if (pdf && pdf.length) { fs.writeFileSync(path.join(this.caseDir, 'report.pdf'), pdf, { mode: 0o600 }); pdfSha = sha256(pdf); pdfNote = 'written'; pdfBytes = Buffer.from(pdf); } } catch (error) { pdfNote = `not produced: ${error.message}`; } }
    const seal = { case_id: this.caseId, sealed_utc: sealedUtc, manifest_sha256: sha256(fs.readFileSync(manifestFile)), event_chain_head: this.previousEventHash, event_count: this.events.length, viewer_sha256: sha256(viewerHtml), report_sha256: sha256(reportHtml), report: reportNote, report_pdf: pdfNote, files: { 'manifest.json': sha256(fs.readFileSync(manifestFile)), 'case-viewer.html': sha256(viewerHtml), 'report.html': sha256(reportHtml), ...(pdfSha ? { 'report.pdf': pdfSha } : {}), 'profile.json': sha256FileSync(profileFile).sha256, 'events.ndjson.gz': sha256FileSync(eventGzip).sha256 }, note: 'The seal binds manifest, event chain head and the top-level case files at finish time. It is not a cryptographic signature.' };
    const sealText = JSON.stringify(seal, null, 2);
    fs.writeFileSync(path.join(this.caseDir, 'seal.json'), sealText, { mode: 0o600 });
    // The package takes the viewer, the report, the PDF and the seal from memory, not from the folder. They are derived files written a moment ago;
    // a folder copy that cannot be opened again (seen 10 Dec 2026: permission refused on the viewer just written) made packaging fail and Finish end with no package.
    const fromMemory = { 'case-viewer.html': Buffer.from(viewerHtml), 'report.html': Buffer.from(reportHtml), 'seal.json': Buffer.from(sealText) }; if (pdfBytes) fromMemory['report.pdf'] = pdfBytes;
    // An independent time for the seal, only when the session asked for one: a time-stamping authority signs the SHA-256 of seal.json (RFC 3161).
    // Nothing but that digest is sent, from this process and not through the recorded browser. The reply is kept whole beside the seal as seal.json.tsr,
    // so it can be checked without this program. The seal cannot name it (it is made from the seal). No answer is a note, never a failed finish.
    let timeStamp = null; const stampAuthorities = authoritiesFrom(this.policy && this.policy.seal_time_stamp);
    if (stampAuthorities.length) { const sealDigest = sha256(sealText); const got = await stampDigest(sealDigest, { authorities: stampAuthorities, deadlineMs: this.timeStampDeadlineMs || DEFAULT_DEADLINE_MS }); timeStamp = { requested: true, written: false, seal_sha256: sealDigest, attempts: got.attempts }; if (got.ok) { try { fs.writeFileSync(path.join(this.caseDir, 'seal.json.tsr'), got.reply, { mode: 0o600 }); fromMemory['seal.json.tsr'] = Buffer.from(got.reply); Object.assign(timeStamp, { written: true, file: 'seal.json.tsr', authority_url: got.url, authority: got.result.authority, gen_time: got.result.gen_time, serial: got.result.serial, anchored: got.result.anchored }); } catch (error) { timeStamp.attempts = got.attempts.concat([{ url: got.url, error: `the reply could not be saved (${error.message})` }]); } } }
    this.setFinalizationStage('writing-portable-case-package');
    const zipPath = path.join(this.rootDir, `${this.caseId}.webcase.zip`);
    const partialPath = `${zipPath}.partial`;
    this.journalClosedForPackaging = true;
    try { fs.unlinkSync(this.inProgressPath); } catch (_) { /* already removed */ }
    try {
      await withDeadline(new Promise((resolve, reject) => {
        const output = fs.createWriteStream(partialPath, { mode: 0o600 });
        const zip = archiver('zip', { zlib: { level: 1 } });
        output.once('close', resolve); output.once('error', reject); zip.once('error', reject);
        this.packaging = { entries: 0, last: null, warnings: [], started: Date.now() };
        zip.on('entry', (entry) => { this.packaging.entries += 1; this.packaging.last = String(entry && entry.name || '').split('/').slice(1).join('/'); this.packaging.at = Date.now(); });
        zip.on('warning', (warning) => { if (this.packaging.warnings.length < 10) this.packaging.warnings.push(String(warning && (warning.code || warning.message))); });
        if (process.env.FWR_PACKAGING_TRACE) { const trace = (m) => { try { fs.appendFileSync(process.env.FWR_PACKAGING_TRACE, `${Date.now()} ${m}
`); } catch (_) { /* tracing only */ } }; trace('start'); zip.on('entry', (entry) => trace(`entry ${entry.name} ${entry.stats ? entry.stats.size : ''}`)); zip.on('progress', (p) => trace(`progress ${p.entries.processed}/${p.entries.total} bytes ${p.fs.processedBytes}`)); zip.on('end', () => trace('zip end')); zip.on('close', () => trace('zip close')); output.on('finish', () => trace('output finish')); output.on('close', () => trace('output close')); output.on('drain', () => trace('output drain')); }
        zip.pipe(output); for (const rel of listCaseFiles(this.caseDir)) { const name = rel.split(path.sep).join('/'); if (Object.prototype.hasOwnProperty.call(fromMemory, name) || Object.keys(fromMemory).some((k) => name.startsWith(`${k}/`))) continue; zip.file(path.join(this.caseDir, rel), { name: `${this.caseId}/${name}` }); } for (const name of Object.keys(fromMemory)) zip.append(fromMemory[name], { name: `${this.caseId}/${name}` }); zip.finalize().catch(reject);
      }), deadlineMs, 'Case packaging');
      fs.renameSync(partialPath, zipPath);
    } catch (error) { try { fs.unlinkSync(partialPath); } catch (_) { /* nothing to remove */ } this.setFinalizationStageAfterSealFailure(`packaging-failed: ${error.message}`); throw error; }
    this.sealed = true;
    // The package is written after the seal, so the seal cannot name it. Its hash goes into a sidecar beside it (outside the case),
    // in the sha256sum format, so whoever receives the zip can check the file that arrived. It is not part of the seal.
    let zipSha256 = null;
    try { zipSha256 = sha256FileSync(zipPath).sha256; fs.writeFileSync(`${zipPath}.sha256`, `${zipSha256} *${path.basename(zipPath)}\n`, { mode: 0o600 }); } catch (_) { zipSha256 = null; }
    // which folder copies of those files are not what the seal names, as found now: told to the caller, never a reason to fail (the package holds them)
    const folderCopiesNotAsSealed = []; for (const name of Object.keys(fromMemory)) { const file = path.join(this.caseDir, name); let state = null; try { if (!fs.existsSync(file)) state = 'missing'; else if (sha256FileSync(file).sha256 !== sha256(fromMemory[name])) state = 'differs'; } catch (error) { state = `could not be read (${(error && error.code) || 'error'})`; } if (state) folderCopiesNotAsSealed.push({ file: name, state }); }
    return { caseId: this.caseId, caseDir: this.caseDir, zipPath, zipSha256, manifest, seal, folderCopiesNotAsSealed, timeStamp };
  }
}

module.exports = { CaseManager, sha256FileSync, sha256, utcStamp, EVENT_SCHEMA_VERSION, MANIFEST_SCHEMA_VERSION, RESERVED_EVENT_FIELDS };
