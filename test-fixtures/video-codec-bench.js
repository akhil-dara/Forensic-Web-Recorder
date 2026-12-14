'use strict';
// Video encoder benchmark on identical frames.
// Records one scripted 20 s session (text page, CAPTCHA-style spinner, scroll bursts, still periods) with
// BrowserWindow.capturePage() at 10 fps and feeds every frame live to several encoders at once, plus a lossless
// reference. Reports size, encoder lag (can it keep up live) and SSIM against the reference.
// Run: npx electron test-fixtures/video-codec-bench.js
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { app, BrowserWindow } = require('electron');
const ffmpeg = require('ffmpeg-static');

const FPS = 10; const SECONDS = Number(process.env.FWR_BENCH_SECONDS || 20);
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-video-bench-'));
const PAGE = `<!doctype html><title>bench</title><style>body{margin:0;font:15px/1.5 Segoe UI,sans-serif;color:#222;background:#fff}main{max-width:900px;margin:40px auto;padding:0 24px}h1{font-size:28px}.box{border:1px solid #ccc;border-radius:6px;padding:16px;margin:16px 0;display:flex;gap:12px;align-items:center}.spin{width:28px;height:28px;border:4px solid #ddd;border-top-color:#f38020;border-radius:50%;animation:s 1s linear infinite}@keyframes s{to{transform:rotate(360deg)}}p{margin:8px 0}</style><main><h1>Verify you are human by completing the action below.</h1><div class="box"><div class="spin"></div><b>Verification Steps</b></div>${Array.from({ length: 120 }, (_, i) => `<p>Paragraph ${i + 1}: The quick brown fox jumps over the lazy dog. Evidence is journaled with hash, time and relation; nothing leaves this machine.</p>`).join('')}</main>`;

const encoders = {
  'A-current-jpeg-vp9': { input: 'jpeg', args: ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-crf', '34', '-b:v', '0', '-g', String(FPS * 5)], ext: 'webm' },
  'B-raw-vp9-screen': { input: 'raw', args: ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-tune-content', 'screen', '-crf', '38', '-b:v', '0', '-g', String(FPS * 30), '-aq-mode', '0'], ext: 'webm' },
  'C-raw-av1-screen': { input: 'raw', args: ['-c:v', 'libaom-av1', '-usage', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-tiles', '2x2', '-crf', '40', '-b:v', '0', '-g', String(FPS * 30), '-aom-params', 'tune-content=screen:enable-palette=1'], ext: 'webm' },
  'REF-lossless-ffv1': { input: 'raw', args: ['-c:v', 'ffv1', '-level', '3'], ext: 'mkv', reference: true }
};

(async () => {
  await app.whenReady();
  const win = new BrowserWindow({ show: true, width: 1400, height: 820, useContentSize: true, webPreferences: { sandbox: true } });
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(PAGE)}`);
  await new Promise((r) => setTimeout(r, 800));
  const first = await win.capturePage(); const dip = first.getSize(); const bmpLen = first.toBitmap().length; const scale = Math.sqrt(bmpLen / 4 / (dip.width * dip.height)); const sz = { width: Math.round(dip.width * scale), height: Math.round(dip.height * scale) }; if (sz.width * sz.height * 4 !== bmpLen) throw new Error('cannot derive bitmap size: ' + JSON.stringify({ dip, bmpLen, scale })); const W = sz.width - (sz.width % 2); const H = sz.height - (sz.height % 2);
  const procs = {};
  for (const [name, e] of Object.entries(encoders)) {
    const file = path.join(out, `${name}.${e.ext}`);
    const input = e.input === 'jpeg' ? ['-f', 'image2pipe', '-framerate', String(FPS), '-vcodec', 'mjpeg', '-i', 'pipe:0'] : ['-f', 'rawvideo', '-pix_fmt', 'bgra', '-s', `${sz.width}x${sz.height}`, '-framerate', String(FPS), '-i', 'pipe:0'];
    const vf = ['-vf', `crop=${W}:${H}:0:0,format=${e.reference ? 'bgr0' : 'yuv420p'}`];
    const child = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', ...input, ...vf, ...e.args, file], { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = ''; child.stderr.on('data', (d) => { err += d; }); child.stdin.on('error', () => { /* encoder exited; reported below */ });
    procs[name] = { e, file, child, maxLag: 0, done: new Promise((r) => child.on('close', (code) => r({ code, err }))) };
  }
  const frames = FPS * SECONDS; const t0 = Date.now();
  for (let i = 0; i < frames; i++) {
    const tsec = i / FPS;
    // Script: still 0-4 s, scroll burst 4-6 s, still 6-10 s, scroll burst 10-12 s, still with spinner to the end.
    if ((tsec >= 4 && tsec < 6) || (tsec >= 10 && tsec < 12)) await win.webContents.executeJavaScript('window.scrollBy(0, 60)');
    const img = await win.capturePage();
    const raw = img.toBitmap(); const jpeg = img.toJPEG(72);
    for (const p of Object.values(procs)) { if (p.child.exitCode !== null || !p.child.stdin.writable) continue; p.child.stdin.write(p.e.input === 'jpeg' ? jpeg : raw); p.maxLag = Math.max(p.maxLag, p.child.stdin.writableLength); }
    const due = t0 + (i + 1) * (1000 / FPS); const now = Date.now(); if (due > now) await new Promise((r) => setTimeout(r, due - now));
  }
  const captureMs = Date.now() - t0;
  const flushStart = Date.now();
  for (const p of Object.values(procs)) p.child.stdin.end();
  const results = {};
  for (const [name, p] of Object.entries(procs)) { const r = await p.done; results[name] = { exit: r.code, kb: fs.existsSync(p.file) ? Math.round(fs.statSync(p.file).size / 1024) : null, max_backlog_mb: +(p.maxLag / 1048576).toFixed(1), flush_s: +((Date.now() - flushStart) / 1000).toFixed(1), err: r.err.trim().slice(-160) || undefined }; }
  const ref = procs['REF-lossless-ffv1'].file;
  for (const [name, p] of Object.entries(procs)) {
    if (p.e.reference || !fs.existsSync(p.file)) continue;
    const s = spawnSync(ffmpeg, ['-hide_banner', '-i', p.file, '-i', ref, '-lavfi', `[0:v]format=yuv444p[a];[1:v]format=yuv444p[b];[a][b]ssim`, '-f', 'null', '-'], { encoding: 'utf8' });
    const m = /SSIM .*All:([0-9.]+)/.exec(s.stderr || ''); results[name].ssim = m ? +(+m[1]).toFixed(4) : null;
  }
  console.log(JSON.stringify({ ok: true, frames, size: `${W}x${H}`, capture_s: +(captureMs / 1000).toFixed(1), out, results }, null, 1));
  app.quit();
})().catch((e) => { console.error(e.stack || e); app.exit(1); });
