'use strict';
// The in-progress marker's checkpoint once Finish has been asked for. It was rewritten (opened, written, synced to disk,
// renamed) for every event; when Finish is asked for on a busy page thousands of events are still to be journaled, and those writes
// took 60 % of the recorder's thread. It is now written at most every 250 ms while events keep coming, once more after the last of
// them, and at every change of stage. The verifier, for a case that was interrupted in that state, accepts a checkpoint that is at
// or before the journal's last event when the journal's event there has the checkpoint's hash; a checkpoint past the journal, or
// with another hash, is still an issue.
const assert = require('node:assert'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { CaseManager } = require('../lib/case-manager'); const { verifyCase } = require('../lib/case-verifier');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-marker-'));
  try {
    const m = new CaseManager({ rootDir: root, profile: { id: 'test', label: 'test', viewport: { width: 800, height: 600 } }, mode: 'full', originalUrl: '' });
    const marker = () => JSON.parse(fs.readFileSync(path.join(m.caseDir, 'case-in-progress.json'), 'utf8'));
    for (let i = 0; i < 50; i++) m.addEvent('test-event', { n: i });
    assert.equal(marker().finalization_stage, 'capturing'); assert.equal(marker().last_event_sequence, 0, 'while capturing the marker is not rewritten per event, as before');
    // Finish asked for: a change of stage writes the checkpoint at once
    m.setFinalizationStage('flushing: waiting for open transfers'); assert.equal(marker().last_event_sequence, 50); assert.equal(marker().last_event_hash, m.previousEventHash);
    // a burst of events: the marker is not rewritten for each of them
    let writes = 0; const realRename = fs.renameSync; fs.renameSync = function (a, b) { if (String(b).endsWith('case-in-progress.json')) writes += 1; return realRename.apply(fs, arguments); };
    const t0 = Date.now(); for (let i = 0; i < 3000; i++) m.addEvent('test-event', { n: 50 + i }); const took = Date.now() - t0;
    assert.ok(writes <= Math.ceil(took / 250) + 1, 'at most one checkpoint per 250 ms during a burst: ' + writes + ' writes in ' + took + ' ms');
    const mid = marker(); assert.ok(mid.last_event_sequence <= 3050 && mid.last_event_sequence >= 50, 'the checkpoint is at or before the journal\'s last event');
    assert.ok(mid.last_event_sequence < 3050, 'right after a burst the checkpoint is behind the journal, so the next check is of that state');
    // interrupted here: the journal is ahead of the checkpoint; the case still verifies, and says how far
    fs.fsyncSync(m.journalFd); const v1 = await verifyCase(m.caseDir); assert.equal(v1.complete, false);
    if (mid.last_event_sequence < 3050) { assert.equal(v1.valid, true, JSON.stringify(v1.issues)); assert.equal(v1.events_after_checkpoint, 3050 - mid.last_event_sequence); assert.equal(v1.checkpoint_sequence, mid.last_event_sequence); }
    // 250 ms after the last event the checkpoint is at the journal's last event
    await wait(400); fs.renameSync = realRename; const end = marker(); assert.equal(end.last_event_sequence, 3050, 'the checkpoint catches up after the burst'); assert.equal(end.last_event_hash, m.previousEventHash);
    const v2 = await verifyCase(m.caseDir); assert.equal(v2.valid, true, JSON.stringify(v2.issues)); assert.equal(v2.events_after_checkpoint, undefined);
    // a checkpoint whose hash is not the journal's at that event
    const markerPath = path.join(m.caseDir, 'case-in-progress.json'); const good = fs.readFileSync(markerPath, 'utf8');
    fs.writeFileSync(markerPath, JSON.stringify({ ...end, last_event_sequence: 2000 })); const v3 = await verifyCase(m.caseDir); assert.equal(v3.valid, false); assert.ok(v3.issues.some((x) => /Recovery checkpoint hash does not match the journal at event 2000/.test(x)), JSON.stringify(v3.issues));
    // the journal cut short of the checkpoint: events that had been journaled are missing
    fs.writeFileSync(markerPath, good); fs.closeSync(m.journalFd); m.journalFd = null; const jp = path.join(m.caseDir, 'events.ndjson'); const lines = fs.readFileSync(jp, 'utf8').split('\n').filter(Boolean); fs.writeFileSync(jp, lines.slice(0, 3000).join('\n') + '\n');
    const v4 = await verifyCase(m.caseDir); assert.equal(v4.valid, false); assert.ok(v4.issues.some((x) => /Recovery checkpoint sequence mismatch: marker=3050, journal=3000/.test(x)), JSON.stringify(v4.issues));
    console.log(JSON.stringify({ ok: true, test: 'in-progress marker checkpoint during finalization', burst_events: 3000, burst_ms: took, marker_writes: writes, checkpoint_after_burst: mid.last_event_sequence }));
  } finally { try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) { /* best effort */ } }
})().catch((e) => { console.error(e && e.stack || e); process.exit(1); });
