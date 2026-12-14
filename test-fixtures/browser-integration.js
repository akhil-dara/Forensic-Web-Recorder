require('./safe-port'); // a random port Chromium refuses (net::ERR_UNSAFE_PORT) is asked again
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');
const { WebSocketServer } = require('ws');

const html = `<!doctype html><html><body><h1 id="title">fixture</h1><button id="action">Action</button><a id="popup" target="_blank" href="/popup">Popup</a><a id="download" href="/artifact.txt" download>Download</a><a id="pdf" href="/sample.pdf">PDF</a><pre id="out"></pre><script>
console.log('fixture-console');
document.querySelector('#action').onclick=async()=>{document.querySelector('#title').textContent='changed'; try{await navigator.clipboard.writeText('fixture clipboard')}catch(e){console.warn('clipboard:'+e.name)}; const ws=new WebSocket('ws://'+location.host+'/ws'); ws.onopen=()=>ws.send('hello'); ws.onmessage=e=>console.log(e.data)};
</script></body></html>`;
const pdf = Buffer.from('%PDF-1.4\\n%%EOF\\n');
let server; let port; let wsServer;

function startServer() { return new Promise((resolve) => { server = http.createServer((req, res) => { const u = new URL(req.url, `http://${req.headers.host}`); if (u.pathname === '/start') { res.writeHead(302, { Location: '/landing' }); return res.end(); } if (u.pathname === '/landing') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end(html); } if (u.pathname === '/popup') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('<title>popup</title>'); } if (u.pathname === '/artifact.txt') { res.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="artifact.txt"' }); return res.end('download fixture'); } if (u.pathname === '/sample.pdf') { res.writeHead(200, { 'content-type': 'application/pdf' }); return res.end(pdf); } res.writeHead(404); res.end('not found'); }); wsServer = new WebSocketServer({ noServer: true }); wsServer.on('connection', (ws) => { ws.on('message', (m) => ws.send(`echo:${m}`)); }); server.on('upgrade', (req, socket, head) => { if (req.url === '/ws') wsServer.handleUpgrade(req, socket, head, (ws) => wsServer.emit('connection', ws, req)); else socket.destroy(); }); server.listen(0, '127.0.0.1', () => { port = server.address().port; resolve(`http://127.0.0.1:${port}/start`); }); }); }
function wait(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

(async () => {
  const startUrl = await startServer(); console.error('fixture:server-ready', startUrl);
  await app.whenReady(); console.error('fixture:electron-ready');
  const win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: false } });
  const events = []; const downloads = []; let popupUrl = '';
  const record = (type, data = {}) => events.push({ type, ...data });
  win.webContents.setWindowOpenHandler((details) => { popupUrl = details.url; record('popup-request', details); return { action: 'deny' }; });
  const filter = { urls: ['<all_urls>'] }; win.webContents.session.webRequest.onBeforeRequest(filter, (details, callback) => { record('network-request', { url: details.url, method: details.method, resource_type: details.resourceType }); callback({}); }); win.webContents.session.webRequest.onBeforeRedirect(filter, (details) => record('redirect', { url: details.url, redirect_url: details.redirectURL, status: details.statusCode })); win.webContents.session.webRequest.onCompleted(filter, (details) => record('network-response', { url: details.url, status: details.statusCode, mime: details.mimeType })); win.webContents.on('console-message', (event) => record('console', { level: event.level, message: event.message, line: event.lineNumber, sourceId: event.sourceId }));
  win.webContents.session.on('will-download', (_e, item) => { downloads.push(item.getURL()); item.cancel(); });
  console.error('fixture:load-start'); await Promise.race([win.loadURL(startUrl), wait(15000).then(() => { throw new Error('timeout: initial loadURL'); })]); await wait(900); console.error('fixture:load-complete', win.webContents.getURL());
  const finalUrl = win.webContents.getURL(); assert.ok(finalUrl.endsWith('/landing'), `expected landing URL, got ${finalUrl}`); assert.ok(events.some((e) => e.type === 'network-request' && e.url.endsWith('/start')), 'initial request missing'); assert.ok(events.some((e) => e.type === 'network-response' && e.url.endsWith('/landing') && e.status === 200), 'landing response missing');
  console.error('fixture:action-start'); await Promise.race([win.webContents.executeJavaScript("document.querySelector('#action').click()"), wait(10000).then(() => { throw new Error('timeout: action click'); })]); await wait(900); console.error('fixture:action-complete');
  assert.ok(events.some((e) => e.type === 'console'), 'console event missing'); assert.ok(events.some((e) => e.type === 'network-request' && e.url.endsWith('/ws')), 'WebSocket transport request missing');
  console.error('fixture:popup-start'); await Promise.race([win.webContents.executeJavaScript("document.querySelector('#popup').click()"), wait(10000).then(() => { throw new Error('timeout: popup click'); })]); await wait(200); console.error('fixture:popup-complete', popupUrl); assert.ok(popupUrl.endsWith('/popup'), `popup missing: ${popupUrl}`);
  console.error('fixture:download-start'); await Promise.race([win.webContents.executeJavaScript("document.querySelector('#download').click()"), wait(10000).then(() => { throw new Error('timeout: download click'); })]); await wait(300); console.error('fixture:download-complete', downloads); assert.ok(downloads.some((u) => u.endsWith('/artifact.txt')), 'download missing');
  console.error('fixture:pdf-start'); await Promise.race([win.webContents.loadURL(`http://127.0.0.1:${port}/sample.pdf`), wait(15000).then(() => { throw new Error('timeout: PDF load'); })]); await wait(300); console.error('fixture:pdf-complete'); assert.ok(events.some((e) => e.type === 'network-request' && e.url.endsWith('/sample.pdf')), 'PDF request missing');
  console.error('fixture:cleanup'); await win.destroy(); for (const client of wsServer.clients) client.close(); wsServer.close(); await new Promise((resolve) => server.close(resolve)); app.quit();
  console.log(JSON.stringify({ ok: true, event_count: events.length, popup: popupUrl, downloads: downloads.length, final_url: finalUrl })); process.exit(0);
})().catch(async (error) => { console.error(error.stack || error); try { server?.close(); wsServer?.close(); } catch (_) {} app.exit(1); });
