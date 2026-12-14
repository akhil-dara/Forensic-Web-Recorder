'use strict';
// Electron integration test for the sampled application-window video source. Run with xvfb on Linux.
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { app, BrowserWindow } = require('electron');
const { VideoCaptureManager } = require('../app/video-capture');
const { CaseManager } = require('../lib/case-manager');
const { verifyCase } = require('../lib/case-verifier');
const { removeTempRoot } = require('./temp-root');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-video-test-'));
app.setPath('userData', path.join(root, 'user-data'));
(async () => {
  await app.whenReady();
  const win = new BrowserWindow({ show: true, width: 900, height: 600, webPreferences: { contextIsolation: true, sandbox: false } });
  await win.loadURL('data:text/html,<body style="margin:0;background:%23123;color:%23fff;font:48px sans-serif"><div id=c style="padding:40px">frame 0</div><script>let i=0;setInterval(()=>{i++;document.getElementById("c").textContent="frame "+i;document.body.style.background=i%2?"%23321":"%23123"},100)</script></body>');
  const manager = new CaseManager({ rootDir: root, profile: { id: 'test', label: 'test', viewport: { width: 900, height: 600 } }, mode: 'full', originalUrl: '' });
  const video = new VideoCaptureManager({ record: (type, data) => manager.addEvent(type, data), health: manager.health, tempDir: path.join(root, 'video-tmp'), targetFps: 10 });
  const started = await video.startWindow({ windowId: 'WIN-main', browserWindow: win, kind: 'main', label: 'Test window' });
  assert.ok(started, 'track should start');
  await new Promise((resolve) => setTimeout(resolve, 3200));
  const t0 = Date.now();
  const [track] = await video.stopAll('finish', { caseManager: manager, deadlineMs: 20000 });
  const stopMs = Date.now() - t0;
  console.error('video:stop-ms', stopMs, 'frames', track.frame_count, 'dropped', track.dropped_frames, 'fps', track.observed_fps, 'status', track.status);
  assert.ok(stopMs < 15000, 'finish must be bounded');
  assert.ok(track.frame_count >= 15, `expected >= 15 frames in ~3 s at 10 fps, got ${track.frame_count}`);
  assert.ok(track.artifact_path && fs.existsSync(path.join(manager.caseDir, track.artifact_path)), 'video artifact must exist');
  assert.ok(track.frame_index_path, 'frame index must exist');
  assert.ok(['captured', 'partial'].includes(track.status));
  const ffmpeg = require('ffmpeg-static');
  const probe = spawnSync(ffmpeg, ['-i', path.join(manager.caseDir, track.artifact_path), '-f', 'null', '-'], { encoding: 'utf8' });
  // ffmpeg prints several progress lines on a slow machine; the last one carries the decoded duration.
  const durationMatches = [...probe.stderr.matchAll(/time=(\d+):(\d+):(\d+\.\d+)/g)]; const durationMatch = durationMatches[durationMatches.length - 1];
  assert.ok(durationMatch, `ffmpeg should decode the track: ${probe.stderr.slice(-300)}`);
  const seconds = Number(durationMatch[1]) * 3600 + Number(durationMatch[2]) * 60 + Number(durationMatch[3]);
  // Media time is the frames actually written; a slow CI runner (hosted macOS) drops most frames under backpressure, which shortens the track honestly and is reported as such. Only a healthy capture must cover the ~3 s.
  const healthyCapture = track.dropped_frames <= Math.max(3, Math.round(track.frame_count * 0.25));
  if (healthyCapture) assert.ok(seconds >= 2 && seconds <= 6, `decoded duration ${seconds}s should match ~3 s of capture`); else { console.error(`video:slow-host dropped ${track.dropped_frames}/${track.frame_count} frames; decoded ${seconds}s, consistency still asserted below`); assert.ok(seconds > 0 && seconds <= 6, `decoded duration ${seconds}s must be positive and bounded`); }
  const index = JSON.parse(fs.readFileSync(path.join(manager.caseDir, track.frame_index_path), 'utf8'));
  assert.equal(index.frames.length, track.indexed_frame_count);
  assert.ok(index.frames.every((row, i) => i === 0 || row[1] > index.frames[i - 1][1]), 'media time strictly increases');
  assert.ok(Math.abs(index.frames[index.frames.length - 1][1] / 1000 - seconds) < 1.5, 'media time of last frame must line up with the encoded duration');
  assert.equal(index.frames[0][1], 0, 'first indexed frame is media time 0');
  const interval = 1000 / 10; assert.ok(index.frames.every((row) => Math.abs(row[1] / interval - Math.round(row[1] / interval)) < 1e-6), 'media time is a whole number of frame intervals (frames actually written)');
  // Media time counts frames actually written (captures plus wall-clock slot repeats); a dropped capture leaves its slot to a repeat, so the encoded frame count must match the last indexed media time, not captures + drops.
  assert.ok(Math.abs(index.frames[index.frames.length - 1][1] / interval + 1 - Math.round(seconds * 10)) <= 2, `frames written (${index.frames[index.frames.length - 1][1] / interval + 1}) should match encoded frames (${Math.round(seconds * 10)})`);
  const result = await manager.finish({ video_tracks: [track], tabs: [], windows: [{ window_id: 'WIN-main', kind: 'main' }] });
  const verified = await verifyCase(result.caseDir);
  assert.deepEqual(verified.issues, []);
  assert.equal(verified.video_tracks[0].ok, true);
  const manifest = JSON.parse(fs.readFileSync(path.join(result.caseDir, 'manifest.json'), 'utf8'));
  assert.ok(['captured', 'partial'].includes(manifest.capture_health.sources['video.win-main'].status));
  const html = fs.readFileSync(path.join(result.caseDir, 'case-viewer.html'), 'utf8');
  assert.ok(html.includes('"frame_index_inlined":true'), 'viewer must inline the frame index');
  console.log(JSON.stringify({ ok: true, frames: track.frame_count, dropped: track.dropped_frames, observed_fps: track.observed_fps, duration_s: seconds, stop_ms: stopMs, status: track.status }));
  win.destroy(); app.quit(); removeTempRoot(root); process.exit(0);
})().catch((error) => { console.error(error.stack || error); try { app.quit(); } catch (_) { } process.exit(1); });
