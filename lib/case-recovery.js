'use strict';

/**
 * Recover an unsealed case directory (crash, power loss, killed recorder) into a reviewable
 * state: parse the raw journal, index the artifacts that exist, write a manifest marked
 * `recovered: true`, a health ledger that says what finalization never ran, and the viewer.
 * It never fabricates a seal and never rewrites the journal.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { renderReport } = require('./report');

function sha256File(filePath) { const hash = crypto.createHash('sha256'); const fd = fs.openSync(filePath, 'r'); const chunk = Buffer.allocUnsafe(4 * 1024 * 1024); let size = 0; try { let n; do { n = fs.readSync(fd, chunk, 0, chunk.length, null); if (n > 0) { hash.update(chunk.subarray(0, n)); size += n; } } while (n > 0); } finally { fs.closeSync(fd); } return { sha256: hash.digest('hex'), size }; }

function readJournal(caseDir) {
  const gz = path.join(caseDir, 'events.ndjson.gz'); const raw = path.join(caseDir, 'events.ndjson');
  let text = null; let source = null; let gzipError = null;
  if (fs.existsSync(gz)) { try { text = zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8'); source = 'events.ndjson.gz'; } catch (error) { gzipError = error.message; if (fs.existsSync(raw)) { try { fs.renameSync(gz, `${gz}.corrupt`); } catch (_) { /* keep both */ } } } }
  if (text === null && fs.existsSync(raw)) { text = fs.readFileSync(raw, 'utf8'); source = 'events.ndjson'; }
  if (text === null) throw new Error(gzipError ? `events.ndjson.gz is unreadable (${gzipError}) and no raw journal exists` : 'No journal found (events.ndjson or events.ndjson.gz)');
  const events = []; let truncated = 0; let lines = 0;
  for (const line of text.split('\n')) { if (!line) continue; lines += 1; try { events.push(JSON.parse(line)); } catch (_) { truncated += 1; } }
  return { events, truncated_lines: truncated, journal_line_count: lines, source, gzip_error: gzipError };
}

function recoverCase(caseDir, { now = () => new Date().toISOString() } = {}) {
  const root = path.resolve(caseDir);
  if (fs.existsSync(path.join(root, 'manifest.json'))) throw new Error('manifest.json already exists; this case was finalized (verify it instead of recovering)');
  const marker = fs.existsSync(path.join(root, 'case-in-progress.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'case-in-progress.json'), 'utf8')) : null;
  const profile = fs.existsSync(path.join(root, 'profile.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'profile.json'), 'utf8')) : {};
  const journal = readJournal(root);
  const events = journal.events;
  const caseId = marker?.case_id || events[0]?.event_id?.replace(/-E\d+$/, '') || path.basename(root);
  // Artifacts: every event that announced an artifact whose bytes exist on disk is recovered; others are listed as missing.
  const artifacts = []; const missing = []; const seen = new Set();
  const artifactsDir = path.join(root, 'artifacts');
  const onDisk = new Map();
  const allFiles = fs.existsSync(artifactsDir) ? fs.readdirSync(artifactsDir).filter((name) => { try { return fs.statSync(path.join(artifactsDir, name)).isFile(); } catch (_) { return false; } }) : [];
  for (const name of allFiles) { const m = name.match(/^([a-f0-9]{64})(\..*)?$/); if (m && !onDisk.has(m[1])) onDisk.set(m[1], name); }
  for (const event of events) {
    if (!event.artifact_id || !event.sha256 || seen.has(event.artifact_id)) continue;
    seen.add(event.artifact_id);
    const file = onDisk.get(event.sha256);
    const kind = event.artifact_kind || (event.type === 'screenshot' ? 'screenshot' : event.type === 'dom-snapshot' ? 'dom' : event.type === 'response-body-captured' ? 'response-body' : event.type === 'download-complete' ? 'download' : event.type === 'video-track-stop' ? 'video' : event.type === 'video-frame-index' ? 'video-frame-index' : event.type === 'netlog-complete' ? 'netlog' : 'artifact');
    if (!file) { missing.push({ artifact_id: event.artifact_id, sha256: event.sha256, kind, event_id: event.event_id }); continue; }
    const digest = sha256File(path.join(artifactsDir, file));
    artifacts.push({ artifact_id: event.artifact_id, kind, name: file, path: `artifacts/${file}`, mime: event.mime_type || (kind === 'screenshot' ? 'image/png' : kind === 'dom' ? 'text/html' : kind === 'video' ? 'video/webm' : kind === 'video-frame-index' ? 'application/json' : kind === 'response-body' ? 'application/octet-stream' : 'application/octet-stream'), size: digest.size, sha256: digest.sha256, tab_id: event.tab_id, window_id: event.window_id, source_url: event.url || event.source_url || undefined, request_id: event.request_id || undefined, download_id: event.download_id || undefined, created_utc: event.timestamp_utc, recovered: true, bytes_match_event: digest.sha256 === event.sha256 });
  }
  // Files present but announced by no journal event: listed with the hash they had at recovery, never as journal evidence.
  const used = new Set(artifacts.map((a) => a.name)); const unannounced = [];
  for (const name of allFiles) { if (used.has(name)) continue; const d = sha256File(path.join(artifactsDir, name)); const entry = { artifact_id: `${caseId}-UNANNOUNCED-${d.sha256.slice(0, 12)}`, kind: 'unannounced', name, path: `artifacts/${name}`, mime: /\.json$/i.test(name) ? 'application/json' : 'application/octet-stream', size: d.size, sha256: d.sha256, recovered: true, announced: false, note: 'present in artifacts/ at recovery; no journal event announced it, so the journal does not vouch for it' }; artifacts.push(entry); unannounced.push({ name, sha256: d.sha256, size: d.size }); }
  const netlogPath = path.join(root, 'netlog.json');
  if (fs.existsSync(netlogPath) && !artifacts.some((a) => a.kind === 'netlog')) { const d = sha256File(netlogPath); artifacts.push({ artifact_id: `${caseId}-NETLOG-RECOVERED`, kind: 'netlog', name: 'netlog.json', path: 'netlog.json', mime: 'application/json', size: d.size, sha256: d.sha256, recovered: true, note: 'NetLog file present but never flushed by the recorder; may be truncated' }); }
  const videoTracks = events.filter((e) => e.type === 'video-track-stop' && e.artifact_id).map((e) => { const art = artifacts.find((a) => a.artifact_id === e.artifact_id); const idx = events.find((x) => x.type === 'video-frame-index' && x.track_id === e.track_id); const idxArt = idx ? artifacts.find((a) => a.artifact_id === idx.artifact_id) : null; const flushed = e.encoder_flushed !== false && (e.encoder_exit_code === undefined || e.encoder_exit_code === 0); const status = !art ? 'unavailable' : (e.status === 'captured' && flushed && (e.dropped_frames || 0) === 0) ? 'captured' : 'partial'; return { track_id: e.track_id, window_id: e.window_id, status, frame_count: e.frame_count, indexed_frame_count: idx?.indexed_frame_count ?? e.frame_count, dropped_frames: e.dropped_frames || 0, observed_fps: e.observed_fps, requested_fps: e.requested_fps, covered_ms: e.covered_ms, encoder_flushed: e.encoder_flushed, encoder_exit_code: e.encoder_exit_code, errors: flushed ? [] : [{ message: 'encoder did not flush cleanly before the interruption' }], source_kind: 'sampled-capture-page', artifact_id: art?.artifact_id || null, artifact_path: art?.path || null, sha256: art?.sha256 || null, size: art?.size || null, frame_index_artifact_id: idxArt?.artifact_id || null, frame_index_path: idxArt?.path || null, recovered: true }; });
  for (const e of events.filter((x) => x.type === 'video-track-start')) if (!videoTracks.some((t) => t.window_id === e.window_id)) videoTracks.push({ track_id: e.track_id, window_id: e.window_id, status: 'unavailable', reason: 'track-started-but-never-stopped (recorder did not finish); encoder output was not imported', frame_count: 0, recovered: true });
  const last = events[events.length - 1];
  const lastHealth = {}; for (const e of events) if (e.type === 'health-status' && e.source_id) lastHealth[e.source_id] = { source_id: e.source_id, status: e.status, reason: e.reason, counters: {}, details: {}, history: [] };
  for (const id of Object.keys(lastHealth)) if (lastHealth[id].status === 'pending') { lastHealth[id].status = 'unavailable'; lastHealth[id].reason = 'recorder-never-finalized-this-source'; }
  lastHealth['recovery'] = { source_id: 'recovery', status: 'partial', reason: `recovered from an unsealed journal (${journal.source}); finalization stage at interruption: ${marker?.finalization_stage || 'unknown'}`, counters: { events: events.length, artifacts_recovered: artifacts.length - unannounced.length, artifacts_missing: missing.length, artifacts_unannounced: unannounced.length, unparseable_lines: journal.truncated_lines }, details: {}, history: [] };
  const counts = {}; for (const s of Object.values(lastHealth)) counts[s.status] = (counts[s.status] || 0) + 1;
  const manifest = {
    schema_version: '0.3.1', event_schema_version: events[0]?.event_schema_version || 'unknown', recovered: true, recovered_utc: now(), recovery_note: 'This manifest was reconstructed from the journal after an interrupted recording. There is no seal; finish-time steps (final screenshots, encoder flush, NetLog flush, exports) did not run. The hash chain can still be verified.',
    acquisition: { topology: 'local-electron-recorder', browser_surface: 'Electron webview plus Chrome DevTools Protocol and Chromium NetLog', isolation_boundary: 'case-scoped Electron session partition; not a virtual machine', remote_worker: false, visual_scope: 'recorder application windows only', completeness_note: 'Recovered case: per-source status reflects the last journaled state; sources never finalized are unavailable.' },
    case_id: caseId, created_utc: marker?.created_utc || events[0]?.timestamp_utc || null, finished_utc: null, interrupted_after_utc: last?.timestamp_utc || null, mode: marker?.mode || (events.find((e) => e.type === 'capture-policy') || {}).mode || 'unknown', original_url: marker?.original_url || (events.find((e) => e.type === 'session-start') || {}).original_url || '', profile,
    event_count: journal.journal_line_count, parsed_event_count: events.length, unparseable_lines: journal.truncated_lines, journal_gzip_error: journal.gzip_error || undefined, event_chain_head: last?.event_hash || null,
    capture_health: { ledger_version: '1.0.0', generated_utc: now(), summary: { sources: Object.keys(lastHealth).length, counts, overall: 'partial', issue_count: missing.length }, sources: lastHealth, issues: missing.map((m) => ({ source_id: 'recovery', message: `Artifact bytes missing for ${m.artifact_id} (${m.kind})`, event_id: m.event_id })), counters: {}, noteworthy_events: [] },
    browser: { windows: [], tabs: [], targets: [] }, tabs: [], windows: [], video_tracks: videoTracks, missing_artifacts: missing, unannounced_artifacts: unannounced,
    artifact_count: artifacts.length, artifacts: [...artifacts, ...(fs.existsSync(path.join(root, 'profile.json')) ? [{ kind: 'profile', path: 'profile.json', ...sha256File(path.join(root, 'profile.json')) }] : []), { kind: 'events', path: journal.source, ...sha256File(path.join(root, journal.source)) }],
    limitations: ['Recovered from an unsealed journal: final screenshots, encoder flush, NetLog flush, HAR/SAZ exports and the seal never happened.', 'Video tracks whose encoder was still running at interruption are unavailable even if a partial file exists.', 'User-Agent, locale, timezone and viewport profiles are emulation.']
  };
  fs.writeFileSync(path.join(root, 'manifest.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
  const html = renderReport(manifest, events, artifacts, { caseDir: root });
  fs.writeFileSync(path.join(root, 'case-viewer.html'), html, { mode: 0o600 });
  let reportHtml = html; try { reportHtml = require('./case-report').renderCaseReport(manifest, events, artifacts, { caseDir: root, seal: null }); } catch (_) { reportHtml = html; }
  fs.writeFileSync(path.join(root, 'report.html'), reportHtml, { mode: 0o600 });
  fs.writeFileSync(path.join(root, 'recovery.json'), JSON.stringify({ case_id: caseId, recovered_utc: manifest.recovered_utc, marker, journal_source: journal.source, unparseable_lines: journal.truncated_lines, artifacts_recovered: artifacts.length - unannounced.length, artifacts_missing: missing, artifacts_unannounced: unannounced, video_tracks: videoTracks.map((t) => ({ window_id: t.window_id, status: t.status })) }, null, 2), { mode: 0o600 });
  return { caseId, caseDir: root, manifest, events: events.length, artifacts: artifacts.length, missing: missing.length };
}

module.exports = { recoverCase };
