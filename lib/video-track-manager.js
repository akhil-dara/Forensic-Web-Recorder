'use strict';

/**
 * Pure, testable manager for synchronized application-window video tracks.
 *
 * One track per recorder-owned window. All tracks share the case clock
 * (UTC epoch milliseconds plus the process monotonic clock). Frames are indexed
 * from presented-frame callbacks or sampler captures, never from encoder chunks.
 * Seeking is explicitly "nearest frame": the result always carries the delta.
 */

const TRACK_STATUSES = new Set(['live', 'stopped']);

function assertFinite(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError(`${label} must be a finite number, got ${value}`);
  return value;
}

class VideoTrackManager {
  constructor({ targetFps = 30, clock = null, maxFramesIndexed = 1_000_000 } = {}) {
    this.targetFps = assertFinite(targetFps, 'targetFps');
    this.clock = clock || { nowMs: () => Date.now(), nowNs: () => process.hrtime.bigint() };
    this.maxFramesIndexed = maxFramesIndexed;
    this.tracks = new Map();
    this.stopped = new Map();
    this.sequence = 0;
  }

  startTrack({ windowId, sourceId = null, sourceKind = 'unknown', width = 0, height = 0, codec = 'unknown', container = 'webm', targetFps = this.targetFps, startedAtMs = this.clock.nowMs(), startedMonotonicNs = this.clock.nowNs(), windowKind = 'main', label = '' }) {
    if (typeof windowId !== 'string' || !windowId) throw new TypeError('windowId is required');
    if (this.tracks.has(windowId)) throw new Error(`Window ${windowId} already has a live video track`);
    const track = {
      track_id: `VT-${String(++this.sequence).padStart(3, '0')}`,
      window_id: windowId,
      window_kind: windowKind,
      label: String(label || ''),
      source_id: sourceId,
      source_kind: sourceKind,
      codec, container,
      width: assertFinite(width, 'width'), height: assertFinite(height, 'height'),
      requested_fps: assertFinite(targetFps, 'targetFps'),
      started_at_ms: assertFinite(startedAtMs, 'startedAtMs'),
      started_monotonic_ns: BigInt(startedMonotonicNs),
      status: 'live',
      frames: [],
      frame_count: 0,
      dropped_frames: 0,
      drops: [],
      chunk_count: 0,
      byte_count: 0,
      non_monotonic_frames: 0,
      errors: [],
      first_frame_ms: null,
      last_frame_ms: null,
      last_media_time_ms: -1,
      stop_reason: null,
      stopped_at_ms: null
    };
    this.tracks.set(windowId, track);
    return this.publicTrack(track);
  }

  live(windowId) { const track = this.tracks.get(windowId); if (!track) throw new Error(`No live video track for window ${windowId}`); return track; }

  appendChunk(windowId, { byteLength, mediaTimeMs = null }) {
    const track = this.live(windowId);
    assertFinite(byteLength, 'byteLength');
    track.chunk_count += 1;
    track.byte_count += byteLength;
    return { accepted: true, chunk_count: track.chunk_count, byte_count: track.byte_count, media_time_ms: mediaTimeMs };
  }

  /**
   * Index a presented frame. `capturedAtMs` is epoch ms on the case clock; `mediaTimeMs` is the
   * position inside the encoded media. Non-monotonic media time is rejected (not thrown) and counted.
   */
  recordFrame(windowId, { mediaTimeMs, capturedAtMs = this.clock.nowMs(), monotonicNs = null, presentedFrames = null, width = null, height = null, cursor = null }) {
    const track = this.live(windowId);
    // The OS draws the pointer, so window captures never contain it; its position is kept beside the frames (fractions of the window, 0..1).
    if (cursor && Number.isFinite(cursor.fx) && Number.isFinite(cursor.fy)) { track.cursor = track.cursor || []; if (track.cursor.length < this.maxFramesIndexed) track.cursor.push([capturedAtMs, Math.round(cursor.fx * 10000) / 10000, Math.round(cursor.fy * 10000) / 10000, cursor.inside ? 1 : 0]); }
    assertFinite(mediaTimeMs, 'mediaTimeMs');
    assertFinite(capturedAtMs, 'capturedAtMs');
    if (mediaTimeMs <= track.last_media_time_ms) {
      track.non_monotonic_frames += 1;
      return { accepted: false, reason: 'non-monotonic-media-time', last_media_time_ms: track.last_media_time_ms };
    }
    const frameIndex = track.frame_count;
    const expectedPresented = presentedFrames !== null ? presentedFrames : null;
    if (expectedPresented !== null && track.frames.length) {
      const previous = track.frames[track.frames.length - 1];
      if (previous.presented_frames !== null && expectedPresented > previous.presented_frames + 1) {
        const missed = expectedPresented - previous.presented_frames - 1;
        track.dropped_frames += missed;
        track.drops.push({ media_time_ms: mediaTimeMs, count: missed, reason: 'presented-frame-counter-gap' });
      }
    }
    const frame = { frame_index: frameIndex, media_time_ms: Math.round(mediaTimeMs * 1000) / 1000, captured_at_ms: capturedAtMs, monotonic_ns: monotonicNs === null ? (track.started_monotonic_ns + BigInt(Math.round((capturedAtMs - track.started_at_ms) * 1e6))).toString() : BigInt(monotonicNs).toString(), presented_frames: expectedPresented };
    if (width !== null && height !== null && (width !== track.width || height !== track.height)) { track.width = width; track.height = height; frame.resized = true; }
    if (track.frames.length < this.maxFramesIndexed) track.frames.push(frame);
    track.frame_count += 1;
    track.last_media_time_ms = frame.media_time_ms;
    if (track.first_frame_ms === null) track.first_frame_ms = capturedAtMs;
    track.last_frame_ms = capturedAtMs;
    return { accepted: true, frame };
  }

  recordDrop(windowId, { mediaTimeMs = null, count = 1, reason = 'unknown' }) {
    const track = this.live(windowId);
    track.dropped_frames += count;
    track.drops.push({ media_time_ms: mediaTimeMs, count, reason: String(reason) });
    return this.publicTrack(track);
  }

  recordError(windowId, message) {
    const track = this.tracks.get(windowId) || this.stopped.get(windowId);
    if (!track) throw new Error(`No video track for window ${windowId}`);
    track.errors.push({ message: String(message).slice(0, 500), at_ms: this.clock.nowMs() });
    return this.publicTrack(track);
  }

  stopTrack(windowId, reason = 'finish', { stoppedAtMs = this.clock.nowMs() } = {}) {
    const track = this.live(windowId);
    track.status = 'stopped';
    track.stop_reason = String(reason);
    track.stopped_at_ms = stoppedAtMs;
    this.tracks.delete(windowId);
    this.stopped.set(windowId, track);
    return this.summary(windowId);
  }

  summary(windowId) {
    const track = this.tracks.get(windowId) || this.stopped.get(windowId);
    if (!track) return null;
    const coveredMs = track.first_frame_ms === null ? 0 : Math.max(0, track.last_frame_ms - track.first_frame_ms);
    const observedFps = track.frame_count > 1 && coveredMs > 0 ? Math.round(((track.frame_count - 1) / (coveredMs / 1000)) * 100) / 100 : track.frame_count === 1 ? 0 : 0;
    let longestGapMs = 0; for (let i = 1; i < track.frames.length; i++) { const gap = track.frames[i].captured_at_ms - track.frames[i - 1].captured_at_ms; if (gap > longestGapMs) longestGapMs = gap; }
    const attempted = track.frame_count + track.dropped_frames; const lossRatio = attempted ? track.dropped_frames / attempted : 0;
    const gapped = longestGapMs > 3000 || lossRatio > 0.5;
    const status = track.frame_count === 0 ? 'unavailable' : (gapped || track.errors.length > 0 || track.non_monotonic_frames > 0 || (track.stop_reason && track.stop_reason !== 'finish' && track.stop_reason !== 'window-closed')) ? 'partial' : 'captured';
    return {
      track_id: track.track_id, window_id: track.window_id, window_kind: track.window_kind, label: track.label,
      source_id: track.source_id, source_kind: track.source_kind, codec: track.codec, container: track.container,
      width: track.width, height: track.height,
      requested_fps: track.requested_fps, observed_fps: observedFps,
      started_at_ms: track.started_at_ms, started_utc: new Date(track.started_at_ms).toISOString(),
      stopped_at_ms: track.stopped_at_ms, stopped_utc: track.stopped_at_ms === null ? null : new Date(track.stopped_at_ms).toISOString(),
      first_frame_at_ms: track.first_frame_ms, last_frame_at_ms: track.last_frame_ms,
      first_frame_utc: track.first_frame_ms === null ? null : new Date(track.first_frame_ms).toISOString(),
      last_frame_utc: track.last_frame_ms === null ? null : new Date(track.last_frame_ms).toISOString(),
      covered_ms: coveredMs, longest_gap_ms: Math.round(longestGapMs), skipped_sample_ratio: Math.round(lossRatio * 1000) / 1000,
      frame_count: track.frame_count, indexed_frame_count: track.frames.length, dropped_frames: track.dropped_frames, drop_events: track.drops.length,
      non_monotonic_frames: track.non_monotonic_frames, chunk_count: track.chunk_count, byte_count: track.byte_count,
      errors: track.errors.slice(), status, track_status: track.status, stop_reason: track.stop_reason,
      clock_domain: 'case-clock-utc-ms+process-hrtime-ns',
      alignment_note: 'Seeks resolve to the nearest indexed frame; the delta between an event and the frame is always reported and may be up to one frame interval plus encoder latency.'
    };
  }

  /** Compact frame index suitable for persisting as an artifact and embedding in the viewer. */
  frameIndex(windowId) {
    const track = this.tracks.get(windowId) || this.stopped.get(windowId);
    if (!track) return null;
    return { track_id: track.track_id, window_id: track.window_id, columns: ['frame_index', 'media_time_ms', 'captured_at_ms', 'monotonic_ns', 'presented_frames'], frames: track.frames.map((f) => [f.frame_index, f.media_time_ms, f.captured_at_ms, f.monotonic_ns, f.presented_frames]), drops: track.drops.slice(), cursor_columns: ['captured_at_ms', 'fx', 'fy', 'inside'], cursor: (track.cursor || []).slice() };
  }

  /** Nearest indexed frame to an epoch-ms timestamp. Ties resolve to the earlier frame. */
  nearestFrame({ windowId, timestampMs }) {
    const track = this.tracks.get(windowId) || this.stopped.get(windowId);
    if (!track || !track.frames.length) return null;
    assertFinite(timestampMs, 'timestampMs');
    const frames = track.frames;
    let low = 0; let high = frames.length - 1;
    while (low < high) { const mid = (low + high) >> 1; if (frames[mid].captured_at_ms < timestampMs) low = mid + 1; else high = mid; }
    let best = frames[low];
    if (low > 0) { const previous = frames[low - 1]; if (Math.abs(previous.captured_at_ms - timestampMs) <= Math.abs(best.captured_at_ms - timestampMs)) best = previous; }
    const deltaMs = best.captured_at_ms - timestampMs;
    const outside = timestampMs < frames[0].captured_at_ms ? 'before-first-frame' : timestampMs > frames[frames.length - 1].captured_at_ms ? 'after-last-frame' : 'inside-track';
    return { track_id: track.track_id, window_id: windowId, frame_index: best.frame_index, media_time_ms: best.media_time_ms, captured_at_ms: best.captured_at_ms, delta_ms: deltaMs, abs_delta_ms: Math.abs(deltaMs), range: outside };
  }

  /** Nearest frame across tracks, preferring the requested window; returns null when no track has frames. */
  nearestFrameAcrossTracks({ timestampMs, preferredWindowId = null }) {
    if (preferredWindowId) { const preferred = this.nearestFrame({ windowId: preferredWindowId, timestampMs }); if (preferred) return preferred; }
    let best = null;
    for (const windowId of [...this.tracks.keys(), ...this.stopped.keys()]) { const candidate = this.nearestFrame({ windowId, timestampMs }); if (candidate && (!best || candidate.abs_delta_ms < best.abs_delta_ms)) best = candidate; }
    return best;
  }

  liveWindowIds() { return [...this.tracks.keys()]; }
  allSummaries() { return [...this.tracks.keys(), ...this.stopped.keys()].map((windowId) => this.summary(windowId)); }
  publicTrack(track) { return { track_id: track.track_id, window_id: track.window_id, status: track.status, frame_count: track.frame_count, dropped_frames: track.dropped_frames, byte_count: track.byte_count, width: track.width, height: track.height }; }
}

module.exports = { VideoTrackManager, TRACK_STATUSES: [...TRACK_STATUSES] };
