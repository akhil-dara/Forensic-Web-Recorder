'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { inside } = require('./safe-path');

const VIEWER_DIR = path.join(__dirname, 'viewer');
const VIEWER_VERSION = '2.0.0';

function esc(value) { return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function json(value) { return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'); }
function readAsset(name) { return fs.readFileSync(path.join(VIEWER_DIR, name), 'utf8'); }
function readCaseModelSource() { return `${fs.readFileSync(path.join(__dirname, 'protocol-decoders', 'jsonrpc.js'), 'utf8')}\n${fs.readFileSync(path.join(__dirname, 'etag.js'), 'utf8')}\n${fs.readFileSync(path.join(__dirname, 'protocol-decoders', 'doh.js'), 'utf8')}\n${fs.readFileSync(path.join(__dirname, 'case-model.js'), 'utf8')}\n;(function () { var module = { exports: {} }; ${fs.readFileSync(path.join(__dirname, 'lure-patterns.js'), 'utf8')}\n; self.FWRLure = module.exports; })();`; }

const MAX_INLINE_STRING = 16384;
const MAX_BODY_PREVIEW = 256 * 1024; // per response body embedded for inline reading
const MAX_BODY_PREVIEW_TOTAL = 8 * 1024 * 1024;
const VIEWER_EVENT_CAP = Number(process.env.FWR_VIEWER_EVENT_CAP || Infinity); // every event: the viewer holds the whole journal unless a cap is asked for
const LOW_VALUE_TYPES = ['dom-mutation-summary', 'hover', 'scroll', 'visibility-change', 'capability-call', 'permission-check', 'network-complete', 'websocket-frame-received', 'websocket-frame-sent'];

/** Keep the viewer responsive on very large journals by omitting the highest-volume low-value types first. The journal stays complete. */
function selectViewerEvents(events, cap = VIEWER_EVENT_CAP) {
  if (events.length <= cap) return { events, omitted: null };
  const counts = {};
  for (const event of events) counts[event.type] = (counts[event.type] || 0) + 1;
  const omitTypes = new Set();
  let projected = events.length;
  for (const type of LOW_VALUE_TYPES) { if (projected <= cap) break; if (counts[type]) { omitTypes.add(type); projected -= counts[type]; } }
  const kept = []; const omittedByType = {}; const cutByType = {};
  for (const event of events) { if (omitTypes.has(event.type)) { omittedByType[event.type] = (omittedByType[event.type] || 0) + 1; continue; } kept.push(event); }
  let cutAfter = null;
  if (kept.length > cap) { const extra = kept.splice(cap); for (const event of extra) { omittedByType[event.type] = (omittedByType[event.type] || 0) + 1; cutByType[event.type] = (cutByType[event.type] || 0) + 1; } cutAfter = kept[kept.length - 1]?.event_sequence; omittedByType._truncated_after_sequence = cutAfter; }
  // one row per type with anything left out: how many the journal holds, how many this viewer holds, and why the rest are not here
  const rows = Object.keys(omittedByType).filter((t) => t !== '_truncated_after_sequence').map((type) => ({ type, in_journal: counts[type], in_viewer: counts[type] - omittedByType[type], left_out: omittedByType[type], why: omitTypes.has(type) ? 'High-volume type' : `After event ${cutAfter}` }));
  rows.sort((a, b) => b.left_out - a.left_out);
  return { events: kept, omitted: { total: events.length, shown: kept.length, by_type: omittedByType, rows, cut_after_sequence: cutAfter, note: 'The viewer omits high-volume low-value event types on very large cases; events.ndjson.gz is complete and authoritative.' } };
}

/** Trim very large string fields so the viewer stays responsive; the journal keeps the full value. */
function viewerEvent(event) {
  const out = {};
  for (const [key, value] of Object.entries(event)) {
    if (key.charAt(0) === '_') continue;
    // Page-written clipboard text is kept whole but base64-encoded so the viewer file does not carry raw lure commands (antivirus quarantines those).
    if (key === 'content_text' && typeof value === 'string') { out.content_text_b64 = Buffer.from(value, 'utf8').toString('base64'); continue; }
    if (typeof value === 'string' && value.length > MAX_INLINE_STRING) out[key] = `${value.slice(0, MAX_INLINE_STRING)} … [${Buffer.byteLength(value)} bytes; full value is in events.ndjson.gz]`;
    else if (value && typeof value === 'object' && !Array.isArray(value)) { const serialized = JSON.stringify(value); out[key] = serialized.length > 20000 ? { _truncated: true, _bytes: serialized.length, _note: 'object omitted from viewer; see events.ndjson.gz' } : value; }
    else out[key] = value;
  }
  return out;
}

/** Text response bodies, base64, so the viewer can show what each request fetched without touching the network or the file system. */
function viewerBodies(artifacts, caseDir) {
  const out = {}; let total = 0;
  if (!caseDir) return out;
  for (const a of artifacts) {
    // Page snapshots (kind dom) too, so the inert preview can draw them: a snapshot is stored as <hash>.html.txt, and a frame
    // loading that file by its path shows the source as plain text
    if ((a.kind !== 'response-body' && a.kind !== 'response-body-partial' && !(a.kind === 'dom' && /html/i.test(a.mime || ''))) || !a.path || !(a.size > 0) || a.size > MAX_BODY_PREVIEW) continue;
    const textual = /json|javascript|ecmascript|text|xml|html|css|x-www-form|svg/i.test(a.mime || '') || /.(js|mjs|json|txt|html?|css|xml|svg|ps1|bat|cmd|vbs|hta|sh).body$/i.test(a.name || '');
    if (!textual || total + a.size > MAX_BODY_PREVIEW_TOTAL) continue;
    try { out[a.artifact_id] = fs.readFileSync(inside(caseDir, a.path)).toString('base64'); total += a.size; } catch (_) { /* unreadable: the download link remains */ }
  }
  return out;
}

/** Collect video tracks with their frame index inlined when the index artifact is readable. */
function viewerVideoTracks(manifest, artifacts, caseDir) {
  const byId = new Map(artifacts.map((a) => [a.artifact_id, a]));
  return (manifest.video_tracks || []).map((track) => {
    const copy = { ...track };
    const indexArtifact = track.frame_index_artifact_id ? byId.get(track.frame_index_artifact_id) : null;
    if (indexArtifact && caseDir) {
      try { copy.frame_index = JSON.parse(fs.readFileSync(inside(caseDir, indexArtifact.path), 'utf8')); copy.frame_index_inlined = true; }
      catch (error) { copy.frame_index_inlined = false; copy.frame_index_error = error.message; }
    }
    return copy;
  });
}

/** Rules that read request bodies or socket frames run here, on the full events: the viewer's inline copy cuts long strings. Indexes refer to the viewer's event list. */
/**
 * Event indexes in derived results point into the full journal; the viewer holds only the kept events. Map each index to its place
 * among the kept events; an index whose event was left out becomes null (single) or is dropped (list), and the count dropped from a
 * list is kept beside it as <key>_left_out. frame_index is a video frame, not an event.
 */
function remapIndexes(value, map) {
  if (Array.isArray(value)) return value.map((v) => remapIndexes(v, map));
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (k !== 'frame_index' && /(^|_)index$/.test(k) && typeof v === 'number') { const m = map[v]; out[k] = m === undefined || m < 0 ? null : m; }
    else if (/(^|_)indexes$/.test(k) && Array.isArray(v) && v.every((n) => typeof n === 'number')) { const kept = v.map((n) => map[n]).filter((n) => n !== undefined && n >= 0); out[k] = kept; if (kept.length < v.length) out[`${k}_left_out`] = v.length - kept.length; }
    else out[k] = remapIndexes(v, map);
  }
  return out;
}

function derivedForViewer(manifest, events, artifacts, kept) {
  try {
    const M = require('./case-model');
    const copy = events.map((e) => ({ ...e })); const model = M.buildCaseModel({ manifest, events: copy, artifacts: artifacts || [] }); const ev = model.events || copy;
    const ind = M.extractIndicators(model, ev);
    const out = { basis: 'derived when the viewer was written, from every event in the journal (the inline copy shortens strings over 16 KiB)', observations: M.deriveObservations(model, ev, ind), data_flows: M.deriveDataFlows(Object.assign({}, model, { _indicators_for_flows: ind }), ev), capture_channels: M.deriveCaptureChannels(model, ev) };
    if (!kept || kept.length === events.length) return out;
    const pos = new Map(kept.map((e, i) => [e, i])); const map = events.map((e) => (pos.has(e) ? pos.get(e) : -1));
    return { ...remapIndexes(out, map), basis: `derived when the viewer was written, from all ${events.length} events in the journal; this viewer holds ${kept.length}, so evidence links reach only those, and cited events it left out are counted` };
  } catch (error) { return { error: String(error && error.message || error).slice(0, 300) }; }
}

function renderReport(manifest, events, artifacts, options = {}) {
  try { return renderReportOnce(manifest, events, artifacts, options); } catch (error) {
    // one viewer file is one string, and a string has a size limit: past it, hold the events that fit and say so (the journal is untouched)
    if (!(error instanceof RangeError) || options.viewerEventCap) throw error;
    let cap = Math.floor(events.length / 2);
    while (cap >= 1000) { try { return renderReportOnce(manifest, events, artifacts, { ...options, viewerEventCap: cap, capReason: 'This journal is larger than one viewer file can hold.' }); } catch (e) { if (!(e instanceof RangeError)) throw e; cap = Math.floor(cap / 2); } }
    throw error;
  }
}

function renderReportOnce(manifest, events, artifacts, options = {}) {
  const selected = selectViewerEvents(events, options.viewerEventCap); if (selected.omitted && options.capReason) selected.omitted.reason = options.capReason;
  const derived = derivedForViewer(manifest, events, artifacts, selected.events);
  const viewerEvents = selected.events.map(viewerEvent);
  const tracks = viewerVideoTracks(manifest, artifacts, options.caseDir);
  const bodies = viewerBodies(artifacts, options.caseDir);
  /* What changed between the served HTML and each DOM snapshot, and between snapshots, read from the files (any size); only the differences are embedded */ let pageChanges = {}; try { pageChanges = require('./page-changes').viewerPageChanges(artifacts, options.caseDir, inside); } catch (_) { pageChanges = {}; }
  const health = manifest.capture_health || {};
  const title = `${manifest.case_id || 'case'} · Forensic Web Recorder`;
  const noscriptRows = events.slice(0, 2000).map((event) => `<tr><td>${esc(event.timestamp_utc)}</td><td>${esc(event.type)}</td><td>${esc(event.tab_id || '')}</td><td>${esc(event.url || event.page_url || event.message || '')}</td></tr>`).join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' file: data: blob:; media-src 'self' file: blob:; frame-src 'self' file:; connect-src 'none'; form-action 'none'; base-uri 'none'">
<meta name="referrer" content="no-referrer"><meta name="generator" content="Forensic Web Recorder viewer ${VIEWER_VERSION}">
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCIgd2lkdGg9IjI4IiBoZWlnaHQ9IjI4Ij48ZGVmcz48bGluZWFyR3JhZGllbnQgaWQ9ImZ3clRpbGUiIHgxPSIwIiB5MT0iMCIgeDI9IjAiIHkyPSIxIj48c3RvcCBvZmZzZXQ9IjAiIHN0b3AtY29sb3I9IiMyYjU1YzQiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiMxNzJmNzgiLz48L2xpbmVhckdyYWRpZW50PjwvZGVmcz48cmVjdCB4PSIyIiB5PSIyIiB3aWR0aD0iNjAiIGhlaWdodD0iNjAiIHJ4PSIxNCIgZmlsbD0idXJsKCNmd3JUaWxlKSIvPjxnIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2Y3ZmFmMyIgc3Ryb2tlLXdpZHRoPSI0IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwYXRoIGQ9Ik0zMiAxMEEyMiAyMiAwIDAgMCAzMiA1NCIvPjxwYXRoIGQ9Ik0zMiAxMEExMSAyMiAwIDAgMCAzMiA1NCIvPjxwYXRoIGQ9Ik0xMi42MDAgMjJIMjIiLz48cGF0aCBkPSJNMTIuNjAwIDQySDIyIi8+PHBhdGggZD0iTTMyIDEwQTIyIDIyIDAgMCAxIDU0IDMydjgiLz48cGF0aCBkPSJNMzcuNTAwIDE5LjIwMEExNCAxNCAwIDAgMSA0NiAzMnYxNSIvPjwvZz48Y2lyY2xlIGN4PSIzMiIgY3k9IjMyIiByPSI1LjYwMCIgZmlsbD0iI2ZmNWE0ZCIvPjwvc3ZnPg==">
<title>${esc(title)}</title>
<style>${readAsset('viewer.css')}</style>
</head><body>
<div id="app" class="app"><p class="fwr-loading" role="status">Loading the journal: ${Number(events.length).toLocaleString('en-US')} event${events.length === 1 ? '' : 's'}…</p></div><div id="fwr-status" class="sr" aria-live="polite"></div>
<noscript><main style="padding:24px;font:14px system-ui;color:#e6edf7;background:#0b1220"><h1>${esc(manifest.case_id || 'Case')}</h1>${manifest.sample ? `<p><b>Sample case.</b> ${esc(manifest.sample_note || 'Every event is made up for practice; it is not a recording.')}</p>` : ''}<p>This offline viewer needs JavaScript (local, inline, no network). Summary: ${esc(manifest.event_count || events.length)} events · acquisition ${esc(health.summary?.overall || 'unknown')} · created ${esc(manifest.created_utc)}.</p><table border="1" cellpadding="4"><thead><tr><th>UTC</th><th>Type</th><th>Tab</th><th>Detail</th></tr></thead><tbody>${noscriptRows}</tbody></table></main></noscript>
<script>${readCaseModelSource()}</script>
<script>window.CASE_MANIFEST=${json(manifest)};window.CASE_EVENTS=${json(viewerEvents)};window.CASE_DERIVED=${json(derived)};window.CASE_VIDEO=${json(tracks)};window.CASE_ARTIFACTS=${json(artifacts)};window.CASE_BODIES=${json(bodies)};window.CASE_PAGE_CHANGES=${json(pageChanges)};window.CASE_VIEWER_VERSION=${json(VIEWER_VERSION)};window.CASE_VIEWER_OMITTED=${json(selected.omitted)};window.FWR_CASE=${json({ manifestSha256: options.manifestSha256 || '' })};</script>
<script>${readAsset('viewer.js')}</script>
</body></html>`;
}

module.exports = { renderReport, viewerEvent, selectViewerEvents, VIEWER_VERSION, VIEWER_EVENT_CAP, remapIndexes, derivedForViewer };
