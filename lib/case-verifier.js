'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { verifyTimeStamp } = require('./time-stamp');
// A journal line ends only at \n. node:readline also ends a line at U+2028 and U+2029, which JSON allows unescaped inside
// strings (journals written before the writer escaped them hold them raw), so it would split one event in two.
async function* journalLines(stream) {
  stream.setEncoding('utf8'); let rest = '';
  for await (const chunk of stream) { const s = rest + chunk; let start = 0; let i; while ((i = s.indexOf('\n', start)) >= 0) { yield s.slice(start, s.charCodeAt(i - 1) === 13 && i > start ? i - 1 : i); start = i + 1; } rest = s.slice(start); }
  if (rest) yield rest;
}

function sha256(data) { return crypto.createHash('sha256').update(data).digest('hex'); }

// The SHA-256 of one file inside the case package beside the case folder, read from the zip's directory at its end and
// that one entry only (the package can be large). Null when there is no package, the entry is absent, encrypted, in zip64 form or
// larger than 512 MB, or anything about the zip is not as expected: this is a pointer for the analyst, never part of the verdict.
function packageEntrySha256(zipPath, entryName) {
  let fd = null;
  try {
    fd = fs.openSync(zipPath, 'r'); const size = fs.fstatSync(fd).size; const tailLen = Math.min(size, 65557); const tail = Buffer.alloc(tailLen); fs.readSync(fd, tail, 0, tailLen, size - tailLen);
    let eocd = -1; for (let i = tailLen - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) return null;
    const count = tail.readUInt16LE(eocd + 10); const cdSize = tail.readUInt32LE(eocd + 12); const cdOffset = tail.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdOffset === 0xffffffff || cdSize > 64 * 1024 * 1024 || cdOffset + cdSize > size) return null;
    const cd = Buffer.alloc(cdSize); fs.readSync(fd, cd, 0, cdSize, cdOffset); let q = 0;
    for (let i = 0; i < count && q + 46 <= cd.length; i++) {
      if (cd.readUInt32LE(q) !== 0x02014b50) return null;
      const flags = cd.readUInt16LE(q + 8); const method = cd.readUInt16LE(q + 10); const csize = cd.readUInt32LE(q + 20); const usize = cd.readUInt32LE(q + 24); const nameLen = cd.readUInt16LE(q + 28); const extraLen = cd.readUInt16LE(q + 30); const commentLen = cd.readUInt16LE(q + 32); const local = cd.readUInt32LE(q + 42);
      const name = cd.subarray(q + 46, q + 46 + nameLen).toString('utf8'); q += 46 + nameLen + extraLen + commentLen;
      if (name !== entryName) continue;
      if ((flags & 1) || (method !== 0 && method !== 8) || csize === 0xffffffff || usize === 0xffffffff || local === 0xffffffff || usize > 512 * 1024 * 1024) return null;
      const lh = Buffer.alloc(30); fs.readSync(fd, lh, 0, 30, local); if (lh.readUInt32LE(0) !== 0x04034b50) return null;
      const data = Buffer.alloc(csize); fs.readSync(fd, data, 0, csize, local + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28));
      const plain = method === 8 ? zlib.inflateRawSync(data) : data; if (plain.length !== usize) return null;
      return crypto.createHash('sha256').update(plain).digest('hex');
    }
    return null;
  } catch (_) { return null; } finally { if (fd !== null) { try { fs.closeSync(fd); } catch (_) { /* closed */ } } }
}
function sha256File(filePath) {
  const fd = fs.openSync(filePath, 'r');
  const hash = crypto.createHash('sha256');
  const chunk = Buffer.allocUnsafe(4 * 1024 * 1024);
  try { let bytesRead; do { bytesRead = fs.readSync(fd, chunk, 0, chunk.length, null); if (bytesRead > 0) hash.update(chunk.subarray(0, bytesRead)); } while (bytesRead > 0); }
  finally { fs.closeSync(fd); }
  return hash.digest('hex');
}

function inside(root, relativePath) {
  const full = path.resolve(root, relativePath);
  if (full !== root && !full.startsWith(`${root}${path.sep}`)) throw new Error(`Manifest path escapes case directory: ${relativePath}`);
  if (fs.existsSync(full)) {
    const actual = fs.realpathSync(full);
    if (actual !== root && !actual.startsWith(`${root}${path.sep}`)) throw new Error(`Case file resolves outside case directory: ${relativePath}`);
  }
  return full;
}

/**
 * Verify a case directory. `valid` means package integrity (hash chain, artifact bytes,
 * declared references). `acquisition` reports per-source completeness separately and
 * never follows from `valid`.
 */
async function verifyCase(caseDir) {
  const root = fs.realpathSync(path.resolve(caseDir));
  const issues = [];
  const warnings = [];
  const manifestPath = inside(root, 'manifest.json');
  const complete = fs.existsSync(manifestPath);
  const markerPath = inside(root, 'case-in-progress.json');
  if (!complete && !fs.existsSync(markerPath)) throw new Error('Neither manifest.json nor case-in-progress.json exists; this is not a recorder case directory');
  const manifest = JSON.parse(fs.readFileSync(complete ? manifestPath : markerPath, 'utf8'));
  if (complete && fs.existsSync(markerPath) && !manifest.recovered) { let marker = null; try { marker = JSON.parse(fs.readFileSync(markerPath, 'utf8')); } catch (_) { marker = null; } if (marker && marker.status === 'directory-final-package-failed') warnings.push(`Case directory is final but the .webcase.zip package failed (${marker.finalization_stage}); re-package the directory`); else issues.push('Sealed case still contains case-in-progress.json; finalization may have been interrupted after the manifest was written'); }
  const gzipEventsPath = inside(root, 'events.ndjson.gz');
  const rawEventsPath = inside(root, 'events.ndjson');
  const hasGzipEvents = fs.existsSync(gzipEventsPath);
  if (!hasGzipEvents && !fs.existsSync(rawEventsPath)) throw new Error('No event journal (events.ndjson or events.ndjson.gz) found');
  const eventInput = fs.createReadStream(hasGzipEvents ? gzipEventsPath : rawEventsPath);
  const eventStream = hasGzipEvents ? eventInput.pipe(zlib.createGunzip()) : eventInput;
  const lines = journalLines(eventStream);
  const artifactsById = new Map((manifest.artifacts || []).filter((item) => item.artifact_id).map((item) => [item.artifact_id, item]));
  const knownTabs = new Set((manifest.browser?.tabs || manifest.tabs || []).map((tab) => tab.tab_id).filter(Boolean));
  const knownWindows = new Set((manifest.browser?.windows || manifest.windows || []).map((w) => w.window_id).filter(Boolean));
  let eventCount = 0;
  let previous = '0'.repeat(64);
  let checkpointHash = !complete && manifest && manifest.last_event_sequence === 0 ? previous : null; let eventsAfterCheckpoint = 0;
  let previousMonotonicNs = null;
  let previousTimestampMs = null;
  const eventArtifactRefs = [];
  const unknownTabRefs = new Set();
  const unknownWindowRefs = new Set();
  const videoFrameEvents = new Map();
  const typeCounts = {};
  const sourceSequences = new Map();
  let sealingSeen = false;
  for await (const line of lines) {
    if (!line) continue;
    eventCount += 1;
    let event;
    try { event = JSON.parse(line); } catch (error) { issues.push(`Invalid event JSON at line ${eventCount}: ${error.message}`); continue; }
    typeCounts[event.type] = (typeCounts[event.type] || 0) + 1;
    if (event.event_sequence !== undefined && event.event_sequence !== eventCount) issues.push(`Event sequence mismatch at ${event.event_id || eventCount}`);
    if (event.monotonic_ns !== undefined) {
      try {
        const currentMonotonicNs = BigInt(event.monotonic_ns);
        if (previousMonotonicNs !== null && currentMonotonicNs < previousMonotonicNs) issues.push(`Monotonic clock moved backwards at ${event.event_id || eventCount}`);
        previousMonotonicNs = currentMonotonicNs;
      } catch (_) { issues.push(`Invalid monotonic clock value at ${event.event_id || eventCount}`); }
    }
    const timestampMs = Date.parse(event.timestamp_utc);
    if (!Number.isFinite(timestampMs)) issues.push(`Invalid timestamp at ${event.event_id || eventCount}`);
    else { if (previousTimestampMs !== null && timestampMs + 5000 < previousTimestampMs) warnings.push(`Wall clock moved backwards by more than 5 s at ${event.event_id || eventCount}`); previousTimestampMs = timestampMs; }
    const payload = { ...event };
    delete payload.event_hash;
    if (event.previous_event_hash !== previous) issues.push(`Event chain link mismatch at ${event.event_id || eventCount}`);
    if (!event.event_hash || sha256(JSON.stringify(payload)) !== event.event_hash) issues.push(`Event hash mismatch at ${event.event_id || eventCount}`);
    previous = event.event_hash || '';
    if (!complete && manifest && eventCount === manifest.last_event_sequence) checkpointHash = previous; // The journal's hash at the marker's checkpoint
    if (event.artifact_id && event.sha256) eventArtifactRefs.push({ event_id: event.event_id, type: event.type, artifact_id: event.artifact_id, sha256: event.sha256 });
    if (event.type === 'session-sealing') sealingSeen = true;
    if (sealingSeen && !['session-sealing', 'health-status'].includes(event.type)) issues.push(`Event ${event.event_id} was journaled after sealing began`);
    if (complete && event.tab_id && event.tab_id !== 'unknown' && knownTabs.size && !knownTabs.has(event.tab_id)) unknownTabRefs.add(event.tab_id);
    if (complete && event.window_id && knownWindows.size && !knownWindows.has(event.window_id)) unknownWindowRefs.add(event.window_id);
    if (event.type === 'video-frame-index' && event.window_id) videoFrameEvents.set(event.window_id, (videoFrameEvents.get(event.window_id) || 0) + (event.frame_count || 0));
    if (event.source_sequence !== undefined && event.source_id) {
      const last = sourceSequences.get(event.source_id);
      if (last !== undefined && event.source_sequence !== last + 1) warnings.push(`Source ${event.source_id} sequence gap: ${last} -> ${event.source_sequence} at ${event.event_id}`);
      sourceSequences.set(event.source_id, event.source_sequence);
    }
  }
  if (complete && manifest.event_count !== eventCount) issues.push(`Event count mismatch: manifest=${manifest.event_count}, actual=${eventCount}`);
  if (complete && manifest.event_chain_head !== previous) issues.push('Manifest event chain head does not match final event');
  if (unknownTabRefs.size) warnings.push(`Events reference ${unknownTabRefs.size} tab id(s) absent from the manifest browser registry: ${[...unknownTabRefs].slice(0, 5).join(', ')}`);
  if (unknownWindowRefs.size) warnings.push(`Events reference ${unknownWindowRefs.size} window id(s) absent from the manifest browser registry: ${[...unknownWindowRefs].slice(0, 5).join(', ')}`);

  const contentAddressedFiles = new Map();
  const artifactsDir = inside(root, 'artifacts');
  if (fs.existsSync(artifactsDir)) {
    for (const filename of fs.readdirSync(artifactsDir)) {
      const filePath = inside(root, `artifacts/${filename}`);
      if (!fs.statSync(filePath).isFile()) continue;
      const declared = filename.match(/^([a-f0-9]{64})(?:\..*)?$/)?.[1];
      if (!declared) { issues.push(`Artifact filename is not content-addressed: ${filename}`); continue; }
      const digest = sha256File(filePath);
      if (digest !== declared) issues.push(`Artifact bytes do not match filename hash: ${filename}`);
      contentAddressedFiles.set(digest, filePath);
    }
  }
  if (complete) {
    const declaredDigests = new Set((manifest.artifacts || []).map((a) => a.sha256).filter(Boolean));
    for (const [digest, filePath] of contentAddressedFiles) if (!declaredDigests.has(digest)) issues.push(`Undeclared file in artifacts/: ${path.basename(filePath)} (not referenced by the manifest)`);
    if (manifest.artifact_count !== undefined && manifest.artifact_count !== (manifest.artifacts || []).filter((a) => a.kind !== 'events' && a.kind !== 'profile').length) issues.push(`Manifest artifact_count ${manifest.artifact_count} does not match ${(manifest.artifacts || []).filter((a) => a.kind !== 'events' && a.kind !== 'profile').length} declared artifacts`);
  }
  for (const ref of eventArtifactRefs) {
    const artifact = artifactsById.get(ref.artifact_id);
    if (complete && !artifact) issues.push(`Event ${ref.event_id} references missing artifact ${ref.artifact_id}`);
    else if (complete && artifact.sha256 !== ref.sha256) issues.push(`Artifact hash does not match event ${ref.event_id}`);
    else if (!complete && !contentAddressedFiles.has(ref.sha256) && !(ref.type === 'netlog-complete' && fs.existsSync(inside(root, 'netlog.json')))) issues.push(`Partial case is missing artifact bytes for ${ref.event_id}`);
  }

  const checkedFiles = [];
  for (const entry of manifest.artifacts || []) {
    try {
      const filePath = inside(root, entry.path);
      const hash = sha256File(filePath);
      if (entry.sha256 && entry.sha256 !== hash) issues.push(`SHA-256 mismatch: ${entry.path}`);
      if (entry.size !== undefined && entry.size !== fs.statSync(filePath).size) issues.push(`Byte count mismatch: ${entry.path}`);
      checkedFiles.push(entry.path);
    } catch (error) { issues.push(`Cannot verify ${entry.path}: ${error.message}`); }
  }

  // Video tracks: declared artifacts, frame index coverage, timestamp ordering.
  const videoReport = [];
  for (const track of manifest.video_tracks || []) {
    const entry = { window_id: track.window_id, track_id: track.track_id, status: track.status, frame_count: track.frame_count, ok: true };
    if (track.status !== 'unavailable') {
      const video = track.artifact_id ? artifactsById.get(track.artifact_id) : null;
      if (!video) { issues.push(`Video track ${track.track_id || track.window_id} declares status ${track.status} but has no video artifact`); entry.ok = false; }
      const index = track.frame_index_artifact_id ? artifactsById.get(track.frame_index_artifact_id) : null;
      if (!index) { issues.push(`Video track ${track.track_id || track.window_id} has no frame index artifact`); entry.ok = false; }
      else {
        try {
          const parsed = JSON.parse(fs.readFileSync(inside(root, index.path), 'utf8'));
          const frames = parsed.frames || [];
          if (frames.length !== (track.indexed_frame_count ?? track.frame_count)) issues.push(`Video track ${track.track_id}: frame index has ${frames.length} rows but track declares ${track.indexed_frame_count ?? track.frame_count}`);
          let lastMedia = -1; let lastCaptured = -1; let disorder = 0;
          for (const row of frames) { if (row[1] <= lastMedia || row[2] < lastCaptured) disorder += 1; lastMedia = row[1]; lastCaptured = row[2]; }
          if (disorder) issues.push(`Video track ${track.track_id}: ${disorder} frame index rows are out of order`);
          if (track.frame_count > 0 && frames.length && track.first_frame_at_ms && Math.abs(frames[0][2] - track.first_frame_at_ms) > 1) issues.push(`Video track ${track.track_id}: first frame timestamp disagrees with track summary`);
        } catch (error) { issues.push(`Video track ${track.track_id}: frame index unreadable: ${error.message}`); entry.ok = false; }
      }
      // Skipped samples alone do not make a sampled recording incomplete; errors, a gap long enough to hide an action, or most samples lost do.
      const attempted = (track.frame_count || 0) + (track.dropped_frames || 0); const lossy = (track.longest_gap_ms || 0) > 3000 || (attempted > 0 && (track.dropped_frames || 0) / attempted > 0.5);
      if (((track.errors || []).length > 0 || lossy) && track.status === 'captured') issues.push(`Video track ${track.track_id} has errors or long gaps but claims status captured`);
    }
    videoReport.push(entry);
  }

  // Seal consistency.
  const sealPath = inside(root, 'seal.json');
  let seal = null;
  if (complete) {
    if (fs.existsSync(sealPath)) {
      try {
        seal = JSON.parse(fs.readFileSync(sealPath, 'utf8'));
        if (seal.manifest_sha256 !== sha256File(manifestPath)) issues.push('seal.json manifest hash does not match manifest.json');
        if (seal.event_chain_head !== manifest.event_chain_head) issues.push('seal.json event chain head does not match manifest');
        const viewer = inside(root, 'case-viewer.html');
        // A sealed file that cannot be opened is that file's finding. It used to be thrown out of this block as "seal.json unreadable", which named the wrong file, told the case as not sealed, and left the files listed after it uncompared.
        const digestOf = (file) => { try { return { digest: sha256File(file) }; } catch (error) { return { code: (error && error.code) || 'error' }; } };
        const sealedFiles = seal.files && typeof seal.files === 'object' ? seal.files : {};
        if (fs.existsSync(viewer) && seal.viewer_sha256) { const v = digestOf(viewer); if (v.digest && seal.viewer_sha256 !== v.digest) issues.push('seal.json viewer hash does not match case-viewer.html'); else if (!v.digest && !sealedFiles['case-viewer.html']) issues.push(`Sealed file could not be read: case-viewer.html (${v.code})`); }
        const notCompared = [];
        for (const [name, digest] of Object.entries(sealedFiles)) { const target = inside(root, name); if (!fs.existsSync(target)) { issues.push(`Sealed file missing: ${name}`); notCompared.push([name, digest]); continue; } const got = digestOf(target); if (!got.digest) { issues.push(`Sealed file could not be read: ${name} (${got.code})`); notCompared.push([name, digest]); } else if (got.digest !== digest) issues.push(`Sealed file modified after sealing: ${name}`); }
        // where the case's package still holds such a file with the hash the seal gives, say so: the intact copy is there
        if (notCompared.length) { const base = path.basename(path.resolve(root)); const pkg = path.join(path.dirname(path.resolve(root)), `${base}.webcase.zip`); if (fs.existsSync(pkg)) for (const [name, digest] of notCompared) if (packageEntrySha256(pkg, `${base}/${name}`) === digest) warnings.unshift(`The package ${base}.webcase.zip beside the case folder holds ${name} with the sealed hash`); }
      } catch (error) { issues.push(`seal.json unreadable: ${error.message}`); }
    } else if (manifest.recovered) warnings.push('Recovered case: no seal exists because the recorder never finished; integrity below covers the journal and the artifacts that were present at recovery');
    else if (manifest.schema_version && manifest.schema_version >= '0.3.0') issues.push('Sealed case is missing seal.json');
  }

  // Acquisition completeness is reported separately from integrity.
  const health = manifest.capture_health || {};
  const sources = health.sources || {};
  const acquisition = { overall: health.summary?.overall || (complete ? 'unknown' : 'in-progress'), sources: Object.fromEntries(Object.entries(sources).map(([id, entry]) => [id, { status: entry.status, reason: entry.reason }])), degraded_sources: Object.values(sources).filter((entry) => !['captured', 'not-enabled', 'unsupported'].includes(entry.status)).map((entry) => entry.source_id), note: 'Integrity (valid) and completeness (acquisition) are independent. A valid package can still have partial or unavailable sources.' };
  if (complete && acquisition.overall === 'captured' && acquisition.degraded_sources.length) issues.push('capture_health summary claims captured while sources are degraded');

  if (!complete) {
    if (manifest.finalization_stage && manifest.finalization_stage !== 'capturing') {
      // Once Finish has been asked for, the checkpoint is written at most every 250 ms while events keep coming, so it can be
      // a little behind the journal. It must not be past it (events known to have been journaled would be missing), and the journal's
      // event at the checkpoint must have the checkpoint's hash; events after it are checked by the hash chain like all the others.
      if (!Number.isInteger(manifest.last_event_sequence) || manifest.last_event_sequence > eventCount) issues.push(`Recovery checkpoint sequence mismatch: marker=${manifest.last_event_sequence}, journal=${eventCount}`);
      else if (manifest.last_event_hash !== checkpointHash) issues.push(manifest.last_event_sequence === eventCount ? 'Recovery checkpoint hash does not match the journal head' : `Recovery checkpoint hash does not match the journal at event ${manifest.last_event_sequence}`);
      else if (manifest.last_event_sequence < eventCount) eventsAfterCheckpoint = eventCount - manifest.last_event_sequence;
    }
    if (!fs.existsSync(inside(root, 'profile.json'))) issues.push('Partial case is missing profile.json');
    return { valid: issues.length === 0, complete: false, sealed: false, case_id: manifest.case_id, finalization_stage: manifest.finalization_stage || 'unknown', journal_status: manifest.journal_status || 'unknown', event_count: eventCount, event_chain_head: previous, checkpoint_sequence: manifest.last_event_sequence, events_after_checkpoint: eventsAfterCheckpoint || undefined, checked_file_count: checkedFiles.length + contentAddressedFiles.size + (hasGzipEvents ? 1 : 0), issues, warnings, acquisition, event_types: typeCounts, note: 'This case was not sealed. The journal can be checked, but missing final artifacts, video encoding, NetLog flush, and exports cannot be ruled out.' };
  }
  // An independent time for the seal, when the case carries one (seal.json.tsr, RFC 3161): checked against seal.json as it is now.
  // What is checked is listed; certificate revocation is not, and 'anchored' only says the authority's chain ends in a root this program ships with.
  let timeStamp = null;
  const tsrPath = inside(root, 'seal.json.tsr');
  if (fs.existsSync(tsrPath)) {
    if (!fs.existsSync(sealPath)) issues.push('Time-stamp file seal.json.tsr is present but there is no seal.json for it to cover');
    else {
      try {
        const sealDigest = sha256File(sealPath); const r = verifyTimeStamp(fs.readFileSync(tsrPath), { digest: sealDigest });
        const sealedMs = seal && seal.sealed_utc ? Date.parse(seal.sealed_utc) : NaN; const stampedMs = r.gen_time ? Date.parse(r.gen_time) : NaN;
        timeStamp = { file: 'seal.json.tsr', ok: r.ok, seal_sha256: sealDigest, gen_time: r.gen_time || null, authority: r.authority || null, serial: r.serial || null, policy: r.policy || null, signer_sha256: r.signer_sha256 || null, chain: r.chain || [], anchored: Boolean(r.anchored), anchor: r.anchor || null, seconds_after_seal: Number.isFinite(sealedMs) && Number.isFinite(stampedMs) ? Math.round((stampedMs - sealedMs) / 1000) : null, checks: r.checks, not_checked: ['certificate revocation'] };
        for (const c of r.checks) if (!c.ok) issues.push(`Time-stamp of the seal: ${c.name}: failed${c.detail ? ` (${c.detail})` : ''}`);
        if (r.ok && !r.anchored) warnings.push('Time-stamp of the seal: the signature is good, but the authority\'s certificate chain does not end in a root this program ships with; check it against the authority\'s own root certificate');
        if (r.ok && timeStamp.seconds_after_seal !== null && timeStamp.seconds_after_seal < -5) warnings.push(`Time-stamp of the seal: the authority's time is ${-timeStamp.seconds_after_seal} s before the time this machine wrote in the seal, so this machine's clock was ahead`);
      } catch (error) { issues.push(`Time-stamp of the seal could not be checked: ${error.message}`); }
    }
  }
  return { valid: issues.length === 0, complete: true, recovered: Boolean(manifest.recovered), sealed: Boolean(seal) && !issues.some((issue) => issue.startsWith('seal.json')), case_id: manifest.case_id, schema_version: manifest.schema_version, event_count: eventCount, checked_file_count: checkedFiles.length, artifact_count: (manifest.artifacts || []).length, video_tracks: videoReport, issues, warnings, acquisition, event_types: typeCounts, time_stamp: timeStamp };
}

module.exports = { verifyCase };
