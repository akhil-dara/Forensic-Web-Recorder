'use strict';
// Renders the app icon (build/icon.png, 1024 px) from the authored SVG mark used in the recorder and viewer headers.
// Run: npx electron tools/render-icon.js
const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

// The mark: half globe, half fingerprint, with the record light as the core of both. The headers use a cut of it drawn for small sizes.
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2d58c9"/><stop offset="1" stop-color="#152b70"/></linearGradient>
    <radialGradient id="glow" cx="0.5" cy="0.5" r="0.5"><stop offset="0" stop-color="#ff5a4d" stop-opacity="0.55"/><stop offset="1" stop-color="#ff5a4d" stop-opacity="0"/></radialGradient>
  </defs>
  <rect x="48" y="48" width="928" height="928" rx="208" fill="url(#tile)"/>
  <rect x="48" y="48" width="928" height="928" rx="208" fill="none" stroke="#ffffff" stroke-opacity="0.12" stroke-width="6"/>
  <g transform="translate(48 48) scale(14.5)">
    <circle cx="32" cy="32" r="13" fill="url(#glow)"/>
    <g fill="none" stroke="#f7faf3" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">
      <path d="M32 10A22 22 0 0 0 32 54"/><path d="M32 10A11 22 0 0 0 32 54"/><path d="M12.6 22H22"/><path d="M12.6 42H22"/>
      <path d="M32 10A22 22 0 0 1 54 32v7"/><path d="M38 18.3A15 15 0 0 1 47 32v13"/><path d="M34.5 24.4A8 8 0 0 1 40 32v18"/>
    </g>
    <circle cx="32" cy="32" r="5" fill="#ff5a4d"/>
  </g>
</svg>`;

(async () => {
  await app.whenReady();
  const win = new BrowserWindow({ show: false, width: 1024, height: 1024, useContentSize: true, transparent: true, frame: false, webPreferences: { offscreen: true } });
  // The SVG fills the viewport so display scaling (125 %, 150 %) cannot crop it; the capture is resized to 1024 below.
  await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html><style>html,body{margin:0;background:transparent;overflow:hidden}svg{display:block;width:100vw;height:100vh}</style>${SVG}`)}`);
  await new Promise((r) => setTimeout(r, 300));
  const image = await win.webContents.capturePage();
  const out = path.join(__dirname, '..', 'build', 'icon.png');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  // The offscreen window is not always square; crop the centred square (the SVG keeps its aspect) before resizing.
  const { width: w, height: h } = image.getSize(); const side = Math.min(w, h);
  const square = image.crop({ x: Math.floor((w - side) / 2), y: Math.floor((h - side) / 2), width: side, height: side });
  fs.writeFileSync(out, square.resize({ width: 1024, height: 1024, quality: 'best' }).toPNG());
  fs.writeFileSync(path.join(__dirname, '..', 'build', 'icon.svg'), SVG);
  // The running app shows this copy in the title bar and taskbar; build/ is only read by the packager.
  fs.writeFileSync(path.join(__dirname, '..', 'ui', 'assets', 'icon.png'), square.resize({ width: 256, height: 256, quality: 'best' }).toPNG());
  // The raster is rendered from the authored SVG mark (build/icon.svg).
  console.log(JSON.stringify({ ok: true, out }));
  app.quit();
})().catch((error) => { console.error(error.stack || error); app.exit(1); });
