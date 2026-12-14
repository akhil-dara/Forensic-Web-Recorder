'use strict';

/**
 * Continuous recorder-window video capture.
 *
 * Source kinds:
 *  - sampled-capture-page : BrowserWindow.capturePage() on a wall-clock grid at the target
 *    cadence, piped live into ffmpeg as raw BGRA frames (no intermediate JPEG) and encoded as
 *    constant-frame-rate WebM with a screen-content codec: AV1 (libaom, palette + screen tuning)
 *    when available, otherwise screen-tuned VP9. Unchanged regions cost almost nothing, so a
 *    mostly static browsing session stays small (benchmark: 15x smaller than JPEG->VP9 at higher
 *    SSIM; test-fixtures/video-codec-bench.js). Every real capture is
 *    indexed with its case-clock timestamp; a missed slot repeats the previous frame and is
 *    counted as a drop. Works on every platform Electron runs on, needs no OS capture permission,
 *    and records only the recorder's own window (toolbar, tab strip, visible page).
 *
 * Finish is bounded: stop capture, close the encoder input, wait for flush under a deadline,
 * then import the file and frame index as content-addressed artifacts. Failures retain the
 * usable part of the track and are reported as partial/unavailable in the health ledger.
 */

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { VideoTrackManager } = require('../lib/video-track-manager');

/** Encoder settings per codec. Long GOPs: screen content barely changes, and keyframes of a full window are the expensive part. */
function encoderArgs(codec, fps) {
  if (codec === 'av1') return { encoder: 'libaom-av1', args: ['-c:v', 'libaom-av1', '-usage', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-tiles', '2x2', '-crf', '40', '-b:v', '0', '-g', String(fps * 30), '-aom-params', 'tune-content=screen:enable-palette=1'] };
  return { encoder: 'libvpx-vp9', args: ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-tune-content', 'screen', '-crf', '38', '-b:v', '0', '-g', String(fps * 30), '-aq-mode', '0'] };
}
const encoderSupport = new Map();
/** True when this ffmpeg build ships the given encoder (probed once per binary). */
function hasEncoder(ffmpeg, name) {
  const key = `${ffmpeg}|${name}`; if (encoderSupport.has(key)) return encoderSupport.get(key);
  let ok = false; try { const r = require('node:child_process').spawnSync(ffmpeg, ['-hide_banner', '-encoders'], { encoding: 'utf8', timeout: 8000 }); ok = new RegExp(`\\s${name}\\s`).test(r.stdout || ''); } catch (_) { ok = false; }
  encoderSupport.set(key, ok); return ok;
}

/** Pointer position as fractions of a window's content area (0..1); captures never include the OS cursor, so it is sampled beside each frame. */
function cursorInWindow(win) {
  try {
    const { screen } = require('electron');
    const pt = screen.getCursorScreenPoint(); const b = win.getContentBounds();
    if (!b.width || !b.height) return null;
    const fx = (pt.x - b.x) / b.width; const fy = (pt.y - b.y) / b.height;
    return { fx, fy, inside: fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1 && win.isFocused() };
  } catch (_) { return null; }
}

/** Resolve the ffmpeg binary; inside a packaged Electron app the executable must come from app.asar.unpacked. */
function ffmpegPath() {
  let candidate = null;
  try { const electronApp = require('electron').app; if (electronApp && electronApp.isPackaged) { const shipped = path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', 'ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'); return fs.existsSync(shipped) ? shipped : null; } } catch (_) { /* not running inside Electron (tests): fall through */ }
  try { candidate = require('ffmpeg-static'); } catch (_) { candidate = null; }
  if (candidate && candidate.includes('app.asar')) { const unpacked = candidate.replace('app.asar', 'app.asar.unpacked'); if (fs.existsSync(unpacked)) return unpacked; }
  if (candidate && fs.existsSync(candidate)) return candidate;
  return ffmpegOnPath();
}

/** An npm install with scripts turned off leaves ffmpeg-static without its binary: use FWR_FFMPEG, or an ffmpeg found on PATH. */
function ffmpegOnPath() {
  const named = process.env.FWR_FFMPEG;
  if (named && fs.existsSync(named)) return named;
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    const full = path.join(dir, exe);
    try { if (fs.statSync(full).isFile()) return full; } catch (_) { /* not in this folder */ }
  }
  return null;
}

class VideoCaptureManager {
  constructor({ record, health, tempDir, targetFps = 10, jpegQuality = 72, captureTimeoutMs = 1500, clock = null, ffmpeg = ffmpegPath(), codec = process.env.FWR_VIDEO_CODEC || 'auto' }) {
    this.codecPreference = codec;
    this.record = record;
    this.health = health;
    this.tempDir = tempDir;
    this.targetFps = targetFps;
    this.jpegQuality = jpegQuality;
    this.captureTimeoutMs = captureTimeoutMs;
    this.ffmpeg = ffmpeg;
    this.tracks = new VideoTrackManager({ targetFps, clock: clock || { nowMs: () => Date.now(), nowNs: () => process.hrtime.bigint() } });
    this.captures = new Map();
    fs.mkdirSync(this.tempDir, { recursive: true, mode: 0o700 });
  }

  sourceId(windowId) { return `video.${String(windowId).toLowerCase().replace(/[^a-z0-9._-]+/g, '-')}`; }

  async startWindow({ windowId, browserWindow, kind = 'main', label = '' }) {
    const sourceId = this.sourceId(windowId);
    this.health.declare(sourceId, { description: `Application window video for ${windowId}`, scope: 'window' });
    if (this.captures.has(windowId)) return this.tracks.summary(windowId);
    if (!this.ffmpeg || !fs.existsSync(this.ffmpeg)) {
      this.health.setSource(sourceId, 'unavailable', 'ffmpeg-encoder-missing');
      this.record('video-track-unavailable', { window_id: windowId, reason: 'ffmpeg-encoder-missing' });
      return null;
    }
    let size;
    try { size = browserWindow.getContentSize(); } catch (error) { this.health.setSource(sourceId, 'unavailable', `window-not-capturable: ${error.message}`); this.record('video-track-unavailable', { window_id: windowId, reason: error.message }); return null; }
    // Encode at the window's real pixel size (display scaling included) so text stays crisp; the first capture tells us the scale.
    let scale = 1;
    try { const probe = await browserWindow.capturePage(); if (probe && !probe.isEmpty()) { const dip = probe.getSize(); const len = probe.toBitmap().length; const sc = Math.sqrt(len / 4 / (dip.width * dip.height)); if (Number.isFinite(sc) && sc >= 1 && sc <= 4) scale = sc; } } catch (_) { /* fall back to 1x */ }
    const pixelW = Math.max(2, Math.round(size[0] * scale)); const pixelH = Math.max(2, Math.round(size[1] * scale));
    const width = pixelW - (pixelW % 2); const height = pixelH - (pixelH % 2);
    const codec = this.codecPreference === 'vp9' ? 'vp9' : this.codecPreference === 'av1' ? 'av1' : (hasEncoder(this.ffmpeg, 'libaom-av1') ? 'av1' : 'vp9');
    const enc = encoderArgs(codec, this.targetFps);
    const outputPath = path.join(this.tempDir, `${String(windowId).replace(/[^A-Za-z0-9_-]+/g, '_')}-${Date.now()}.webm`);
    const interval = 1000 / this.targetFps;
    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${pixelW}x${pixelH}`, '-framerate', String(this.targetFps), '-i', 'pipe:0', '-vf', `crop=${width}:${height}:0:0,format=yuv420p`, ...enc.args, '-fps_mode', 'cfr', '-r', String(this.targetFps), outputPath];
    const child = spawn(this.ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    const capture = { windowId, browserWindow, child, outputPath, interval, pixelW, pixelH, frameBytes: pixelW * pixelH * 4, codec, startedAtMs: Date.now(), lastSlot: -1, lastJpeg: null, framesWritten: 0, inFlight: false, timer: null, stderr: '', closed: false, exitCode: null, closePromise: null, stdinError: null, backpressured: 0 };
    child.stderr.on('data', (chunk) => { capture.stderr = (capture.stderr + chunk.toString()).slice(-4000); });
    capture.closePromise = new Promise((resolve) => { child.once('close', (code) => { capture.closed = true; capture.exitCode = code; resolve(code); }); child.once('error', (error) => { capture.stdinError = error; capture.closed = true; resolve(-1); }); });
    child.stdin.on('error', (error) => { capture.stdinError = error; });
    this.captures.set(windowId, capture);
    const track = this.tracks.startTrack({ windowId, sourceId: `window:${browserWindow.id}`, sourceKind: 'sampled-capture-page', width, height, codec, container: 'webm', targetFps: this.targetFps, startedAtMs: capture.startedAtMs, windowKind: kind, label: label || windowId });
    this.health.setSource(sourceId, 'captured', 'sampled-capture-page', { requested_fps: this.targetFps, width, height, encoder: enc.encoder, input: 'raw-bgra', device_scale: +scale.toFixed(2), scope: 'recorder-window-only' });
    this.record('video-track-start', { window_id: windowId, track_id: track.track_id, source_kind: 'sampled-capture-page', requested_fps: this.targetFps, width, height, codec, encoder: enc.encoder, input: 'raw-bgra', device_scale: +scale.toFixed(2), container: 'webm', visual_scope: 'recorder-application-window', audio: 'disabled' });
    const tick = () => this.captureFrame(windowId).catch(() => {});
    capture.timer = setInterval(tick, interval);
    tick();
    return this.tracks.summary(windowId);
  }

  async captureFrame(windowId) {
    const capture = this.captures.get(windowId);
    if (!capture || capture.closed || capture.inFlight) return;
    const win = capture.browserWindow;
    if (!win || win.isDestroyed()) return;
    capture.inFlight = true;
    try {
      const startedAt = Date.now();
      let image = null; let timer;
      try { image = await Promise.race([win.capturePage(), new Promise((resolve) => { timer = setTimeout(() => resolve(null), this.captureTimeoutMs); })]); } catch (_) { image = null; } finally { clearTimeout(timer); }
      const capturedAt = Date.now();
      const cursor = cursorInWindow(win);
      const slot = Math.floor((capturedAt - capture.startedAtMs) / capture.interval);
      if (!image || image.isEmpty()) {
        this.tracks.recordDrop(windowId, { mediaTimeMs: slot * capture.interval, count: 1, reason: 'capture-page-timeout-or-empty' });
        this.health.increment(this.sourceId(windowId), 'samples-skipped'); /* a skipped sample of a sampled recording, not a lost observation: the ledger's 'dropped' is for evidence that existed and was lost */
        return;
      }
      if (capture.child.stdin.writableLength > capture.frameBytes * 4) { // encoder is behind by more than four frames: skip rather than buffer without bound
        capture.backpressured += 1;
        this.tracks.recordDrop(windowId, { mediaTimeMs: capture.framesWritten * capture.interval, count: 1, reason: 'encoder-backpressure' });
        this.health.increment(this.sourceId(windowId), 'dropped-backpressure');
        return;
      }
      // Raw pixels at the track size; a resized window is resampled to the track size so the raw stream never desynchronises.
      let jpeg = image.toBitmap();
      if (jpeg.length !== capture.frameBytes) { jpeg = image.resize({ width: capture.pixelW, height: capture.pixelH, quality: 'good' }).toBitmap(); this.health.increment(this.sourceId(windowId), 'resampled'); }
      if (jpeg.length !== capture.frameBytes) { this.tracks.recordDrop(windowId, { mediaTimeMs: slot * capture.interval, count: 1, reason: 'frame-size-mismatch' }); this.health.increment(this.sourceId(windowId), 'samples-skipped'); return; }
      // Media time is defined by the number of JPEGs actually piped (constant frame rate); wall-clock slots decide how many repeats keep it aligned.
      const missed = capture.lastSlot >= 0 ? slot - capture.lastSlot - 1 : 0;
      if (missed > 0 && capture.lastJpeg) {
        const fill = Math.min(missed, this.targetFps * 60);
        for (let i = 0; i < fill; i++) { this.write(capture, capture.lastJpeg); capture.framesWritten += 1; }
        this.tracks.recordDrop(windowId, { mediaTimeMs: (capture.framesWritten - fill) * capture.interval, count: missed, reason: fill < missed ? `capture-gap-${missed}-slots-only-${fill}-repeated-frames-written` : 'capture-cadence-gap-filled-with-repeated-frame' });
        this.health.increment(this.sourceId(windowId), 'repeated', fill);
        if (fill < missed) this.health.increment(this.sourceId(windowId), 'uncovered-slots', missed - fill);
      }
      if (slot <= capture.lastSlot) return; // two captures inside one slot: keep the first
      const mediaTimeMs = capture.framesWritten * capture.interval;
      this.write(capture, jpeg);
      capture.framesWritten += 1;
      capture.lastJpeg = jpeg; capture.lastSlot = slot;
      const size = image.getSize();
      const result = this.tracks.recordFrame(windowId, { mediaTimeMs, capturedAtMs: capturedAt, presentedFrames: null, width: size.width, height: size.height, cursor });
      if (result.accepted) this.health.increment(this.sourceId(windowId), 'frames');
      if (capturedAt - startedAt > capture.interval * 2) this.health.increment(this.sourceId(windowId), 'slow-captures');
    } finally { capture.inFlight = false; }
  }

  write(capture, buffer) { if (capture.closed || capture.stdinError || !capture.child.stdin.writable) return; try { capture.child.stdin.write(buffer); } catch (error) { capture.stdinError = error; } }

  liveWindowIds() { return [...this.captures.keys()]; }

  /** Stop one window track, flush the encoder under a deadline, and import the result into the case. */
  async stopWindow(windowId, reason = 'finish', { caseManager, deadlineMs = 20000 } = {}) {
    const capture = this.captures.get(windowId);
    if (!capture) return null;
    this.captures.delete(windowId);
    clearInterval(capture.timer);
    const waitStart = Date.now();
    while (capture.inFlight && Date.now() - waitStart < 3000) await new Promise((resolve) => setTimeout(resolve, 25));
    try { capture.child.stdin.end(); } catch (_) { /* already closed */ }
    let flushed = true;
    const exit = await Promise.race([capture.closePromise, new Promise((resolve) => setTimeout(() => resolve('timeout'), deadlineMs))]);
    if (exit === 'timeout') { flushed = false; try { capture.child.kill('SIGKILL'); } catch (_) { /* ignore */ } await Promise.race([capture.closePromise, new Promise((resolve) => setTimeout(resolve, 2000))]); }
    const sourceId = this.sourceId(windowId);
    if (!flushed) { this.tracks.recordError(windowId, `encoder flush exceeded ${deadlineMs} ms; process killed`); this.health.issue(sourceId, 'Encoder flush deadline exceeded', { deadline_ms: deadlineMs }); }
    else if (capture.exitCode !== 0) { this.tracks.recordError(windowId, `encoder exited with code ${capture.exitCode}: ${capture.stderr.trim().slice(-300)}`); this.health.issue(sourceId, 'Encoder exited abnormally', { exit_code: capture.exitCode }); }
    if (capture.stdinError) { this.tracks.recordError(windowId, `encoder input error: ${capture.stdinError.message}`); }
    const summary = this.tracks.stopTrack(windowId, reason);
    const exists = fs.existsSync(capture.outputPath) && fs.statSync(capture.outputPath).size > 0;
    let artifact = null; let indexArtifact = null;
    if (exists && summary.frame_count > 0 && caseManager) {
     try {
      artifact = caseManager.importFileArtifact({ kind: 'video', name: `window-${String(windowId).replace(/[^A-Za-z0-9_-]+/g, '_')}.webm`, sourcePath: capture.outputPath, mime: 'video/webm', metadata: { window_id: windowId, track_id: summary.track_id, source_kind: summary.source_kind, requested_fps: summary.requested_fps, observed_fps: summary.observed_fps, frame_count: summary.frame_count, dropped_frames: summary.dropped_frames } });
      indexArtifact = caseManager.addTextArtifact({ kind: 'video-frame-index', name: `window-${String(windowId).replace(/[^A-Za-z0-9_-]+/g, '_')}.frames.json`, data: JSON.stringify(this.tracks.frameIndex(windowId)), mime: 'application/json', metadata: { window_id: windowId, track_id: summary.track_id } });
      this.record('video-frame-index', { window_id: windowId, track_id: summary.track_id, frame_count: summary.frame_count, indexed_frame_count: summary.indexed_frame_count, artifact_id: indexArtifact.artifact_id, sha256: indexArtifact.sha256, size: indexArtifact.size });
      this.record('video-track-stop', { window_id: windowId, track_id: summary.track_id, reason, status: summary.status, frame_count: summary.frame_count, dropped_frames: summary.dropped_frames, observed_fps: summary.observed_fps, requested_fps: summary.requested_fps, covered_ms: summary.covered_ms, artifact_id: artifact.artifact_id, sha256: artifact.sha256, size: artifact.size, encoder_flushed: flushed, encoder_exit_code: capture.exitCode });
      const status = summary.status === 'captured' && flushed && capture.exitCode === 0 ? 'captured' : 'partial';
      this.health.setSource(sourceId, status, status === 'captured' ? `sampled-capture-page; ${summary.frame_count} frames at ${summary.observed_fps} fps, longest gap ${summary.longest_gap_ms} ms` : !flushed ? 'encoder-flush-timeout' : summary.errors.length ? 'track-has-errors' : `gaps-in-recording; longest ${summary.longest_gap_ms} ms, ${Math.round((summary.skipped_sample_ratio || 0) * 100)}% of samples skipped`);
     } catch (error) { artifact = null; indexArtifact = null; this.record('video-track-unavailable', { window_id: windowId, track_id: summary.track_id, reason: `artifact-import-failed: ${error.message}`, frame_count: summary.frame_count }); this.health.setSource(sourceId, 'unavailable', `artifact-import-failed: ${error.message}`); }
    } else {
      try { fs.unlinkSync(capture.outputPath); } catch (_) { /* nothing to remove */ }
      const why = !exists ? 'encoder-produced-no-output' : summary.frame_count === 0 ? 'no-frames-captured' : 'case-not-available';
      this.record('video-track-unavailable', { window_id: windowId, track_id: summary.track_id, reason: why, encoder_stderr: capture.stderr.trim().slice(-300) || undefined, frame_count: summary.frame_count });
      this.health.setSource(sourceId, 'unavailable', why);
    }
    return { ...summary, status: artifact ? (summary.status === 'captured' && flushed && capture.exitCode === 0 ? 'captured' : 'partial') : 'unavailable', artifact_id: artifact?.artifact_id || null, artifact_path: artifact?.path || null, sha256: artifact?.sha256 || null, size: artifact?.size || null, frame_index_artifact_id: indexArtifact?.artifact_id || null, frame_index_path: indexArtifact?.path || null, encoder_flushed: flushed, encoder_exit_code: capture.exitCode, reason: artifact ? undefined : 'see video-track-unavailable event' };
  }

  async stopAll(reason, options) {
    const results = [];
    for (const windowId of this.liveWindowIds()) results.push(await this.stopWindow(windowId, reason, options));
    return results.filter(Boolean);
  }

  summaries() { return this.tracks.allSummaries(); }
}

module.exports = { VideoCaptureManager, ffmpegPath, cursorInWindow };
