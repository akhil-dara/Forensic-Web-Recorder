'use strict';
const assert = require('node:assert');
const { VideoTrackManager } = require('../lib/video-track-manager');

let nowMs = 1_700_000_000_000;
let nowNs = 5_000_000_000n;
const clock = { nowMs: () => nowMs, nowNs: () => nowNs };
const manager = new VideoTrackManager({ targetFps: 30, clock });

const main = manager.startTrack({ windowId: 'WIN-main', sourceId: 'window:1:0', sourceKind: 'media-recorder', width: 1500, height: 980, codec: 'vp9', windowKind: 'main' });
assert.equal(main.track_id, 'VT-001');
assert.throws(() => manager.startTrack({ windowId: 'WIN-main' }), /already has a live/);
assert.throws(() => manager.startTrack({ windowId: '' }), /windowId/);
const popup = manager.startTrack({ windowId: 'WIN-popup', sourceId: 'window:2:0', sourceKind: 'sampled-capture-page', width: 800, height: 600, codec: 'vp9', targetFps: 10, windowKind: 'popup' });
assert.equal(popup.track_id, 'VT-002');

// 30 fps requested, frames arriving every 40 ms → observed 25 fps, with a presented-frame gap.
for (let i = 0; i < 10; i++) { nowMs += 40; nowNs += 40_000_000n; const result = manager.recordFrame('WIN-main', { mediaTimeMs: i * 40, capturedAtMs: nowMs, monotonicNs: nowNs, presentedFrames: i < 5 ? i : i + 2 }); assert.equal(result.accepted, true); assert.equal(result.frame.frame_index, i); }
assert.equal(manager.summary('WIN-main').frame_count, 10);
assert.equal(manager.summary('WIN-main').dropped_frames, 2, 'presented-frame counter gap is accounted as dropped');
assert.equal(manager.summary('WIN-main').observed_fps, 25);
assert.equal(manager.summary('WIN-main').requested_fps, 30);

// Non-monotonic media time is rejected and counted, not thrown.
const rejected = manager.recordFrame('WIN-main', { mediaTimeMs: 100, capturedAtMs: nowMs + 1 });
assert.equal(rejected.accepted, false);
assert.equal(rejected.reason, 'non-monotonic-media-time');
assert.equal(manager.summary('WIN-main').non_monotonic_frames, 1);
assert.throws(() => manager.recordFrame('WIN-main', { mediaTimeMs: 'x' }), /finite number/);

// Chunks are bytes, not frames.
manager.appendChunk('WIN-main', { byteLength: 1024 });
manager.appendChunk('WIN-main', { byteLength: 2048 });
assert.equal(manager.summary('WIN-main').chunk_count, 2);
assert.equal(manager.summary('WIN-main').byte_count, 3072);
assert.equal(manager.summary('WIN-main').frame_count, 10);

// Popup track data never crosses into main track.
nowMs += 100;
manager.recordFrame('WIN-popup', { mediaTimeMs: 0, capturedAtMs: nowMs });
manager.recordDrop('WIN-popup', { mediaTimeMs: 50, count: 3, reason: 'capture-timeout' });
assert.equal(manager.summary('WIN-popup').frame_count, 1);
assert.equal(manager.summary('WIN-popup').dropped_frames, 3);
assert.equal(manager.summary('WIN-main').dropped_frames, 2);
assert.throws(() => manager.recordFrame('WIN-nope', { mediaTimeMs: 1 }), /No live video track/);

// Nearest frame: exact, between (tie → earlier), before first, after last, preferred/cross-track.
const frames = manager.frameIndex('WIN-main').frames;
const t3 = frames[3][2];
assert.equal(manager.nearestFrame({ windowId: 'WIN-main', timestampMs: t3 }).frame_index, 3);
assert.equal(manager.nearestFrame({ windowId: 'WIN-main', timestampMs: t3 }).delta_ms, 0);
const tie = manager.nearestFrame({ windowId: 'WIN-main', timestampMs: t3 + 20 });
assert.equal(tie.frame_index, 3, 'ties resolve to the earlier frame');
assert.equal(tie.abs_delta_ms, 20);
const near4 = manager.nearestFrame({ windowId: 'WIN-main', timestampMs: t3 + 21 });
assert.equal(near4.frame_index, 4);
assert.equal(near4.range, 'inside-track');
const early = manager.nearestFrame({ windowId: 'WIN-main', timestampMs: frames[0][2] - 5000 });
assert.equal(early.frame_index, 0);
assert.equal(early.range, 'before-first-frame');
assert.equal(early.delta_ms, 5000);
const lateFrame = manager.nearestFrame({ windowId: 'WIN-main', timestampMs: frames[9][2] + 9000 });
assert.equal(lateFrame.frame_index, 9);
assert.equal(lateFrame.range, 'after-last-frame');
assert.equal(manager.nearestFrame({ windowId: 'WIN-missing', timestampMs: t3 }), null);
assert.equal(manager.nearestFrameAcrossTracks({ timestampMs: nowMs, preferredWindowId: 'WIN-popup' }).window_id, 'WIN-popup');
assert.equal(manager.nearestFrameAcrossTracks({ timestampMs: t3, preferredWindowId: 'WIN-missing' }).window_id, 'WIN-main');

// Frame index serialization includes a monotonic string per frame and drops.
const index = manager.frameIndex('WIN-main');
assert.deepEqual(index.columns, ['frame_index', 'media_time_ms', 'captured_at_ms', 'monotonic_ns', 'presented_frames']);
assert.equal(typeof index.frames[0][3], 'string');
assert.equal(JSON.parse(JSON.stringify(index)).frames.length, 10);
const empty = new VideoTrackManager({ clock });
empty.startTrack({ windowId: 'W' });
assert.equal(empty.nearestFrame({ windowId: 'W', timestampMs: 1 }), null);
assert.equal(empty.stopTrack('W', 'permission-denied').status, 'unavailable');

// Stop / summaries / status semantics.
nowMs += 10;
const popupSummary = manager.stopTrack('WIN-popup', 'window-closed');
assert.equal(popupSummary.status, 'partial', 'drops make a track partial even when it stopped cleanly');
assert.equal(popupSummary.track_status, 'stopped');
assert.throws(() => manager.recordFrame('WIN-popup', { mediaTimeMs: 5 }), /No live video track/);
assert.equal(manager.liveWindowIds().length, 1);
const mainSummary = manager.stopTrack('WIN-main', 'finish');
assert.equal(mainSummary.status, 'partial', 'dropped + non-monotonic frames are partial');
assert.equal(mainSummary.covered_ms, 360);
assert.equal(mainSummary.stopped_utc.length > 0, true);
assert.equal(manager.allSummaries().length, 2);
manager.recordError('WIN-main', 'encoder flush timeout');
assert.equal(manager.summary('WIN-main').errors.length, 1);

const clean = new VideoTrackManager({ clock });
clean.startTrack({ windowId: 'A', width: 10, height: 10 });
for (let i = 0; i < 3; i++) { nowMs += 100; clean.recordFrame('A', { mediaTimeMs: i * 100, capturedAtMs: nowMs }); }
assert.equal(clean.stopTrack('A', 'finish').status, 'captured');
assert.equal(clean.summary('A').observed_fps, 10);

console.log(JSON.stringify({ ok: true, test: 'video-track-manager' }));
