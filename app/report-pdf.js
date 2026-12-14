'use strict';
// Prints the case report to PDF in a hidden window. The report has no script; JavaScript is off in the window as well.
const { BrowserWindow } = require('electron');

const escapeHtml = (value) => String(value || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Resolves with the PDF bytes, or rejects (a timeout included) so sealing can go on without a PDF. */
// opts: { timeoutMs, note } (a number is accepted as timeoutMs). The note, such as the seal time and the first characters of the
// manifest SHA-256, is printed on every page so a loose page can be tied to one specific case.
async function printReportPdf(htmlPath, caseId, opts = {}) {
  const timeoutMs = typeof opts === 'number' ? opts : (opts && opts.timeoutMs) || 45000;
  const note = opts && typeof opts === 'object' && opts.note ? String(opts.note).slice(0, 160) : '';
  const win = new BrowserWindow({ show: false, width: 1100, height: 1400, webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, partition: 'fwr-report-print' } });
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('will-redirect', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const allowed = require('node:url').pathToFileURL(htmlPath).href;
  win.webContents.session.webRequest.onBeforeRequest((details, done) => { const u = String(details.url || ''); done({ cancel: !(u === allowed || u.startsWith('data:') || u.startsWith('devtools:')) }); });
  let timer = null;
  try {
    const work = (async () => {
      await win.loadFile(htmlPath);
      const foot = `<div style="width:100%;font:8px 'Segoe UI',sans-serif;color:#4c5a50;padding:0 12mm;display:flex;justify-content:space-between"><span>Forensic Web Recorder \u00b7 case report \u00b7 ${escapeHtml(caseId)}${note ? ` \u00b7 ${escapeHtml(note)}` : ''}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span></div>`;
      return win.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true, headerTemplate: '<span></span>', footerTemplate: foot, generateTaggedPDF: true, generateDocumentOutline: true });
    })();
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`report PDF did not finish within ${timeoutMs} ms`)), timeoutMs); });
    return await Promise.race([work, timeout]);
  } finally { clearTimeout(timer); try { win.destroy(); } catch (_) { /* already gone */ } }
}

module.exports = { printReportPdf };
