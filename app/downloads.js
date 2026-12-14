'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { sha256FileSync } = require('../lib/case-manager');
const MODES = ['keep', 'hash', 'block'];

function safeName(value) { return String(value || 'download.bin').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/^\.+/, '_').slice(0, 120) || 'download.bin'; }

/**
 * Journal every download of the case session with a random download_id, the initiating
 * tab/window (from the registry, never from the active tab), state transitions, byte counts,
 * and the imported artifact hash. Temporary files are collision-safe and removed on every outcome.
 */
// Per case: how many downloads, how many at once, how large one file and all files may be.
const LIMITS = { concurrent: 8, perCase: 500, fileBytes: 2 * 1024 * 1024 * 1024, caseBytes: 8 * 1024 * 1024 * 1024 };
function wireDownloads(caseSession, ctx) {
  const { record, health, resolveContents, tempDir, getCase, pendingMenuDownloads, onComplete, onStart, onEnd, onHashed } = ctx;
  const defaultMode = () => { const m = ctx.getMode ? ctx.getMode() : 'keep'; return MODES.includes(m) ? m : 'keep'; };
  const active = new Map();
  health.declare('downloads', { description: 'Session download items (Electron DownloadItem lifecycle)', scope: 'session' });
  health.setSource('downloads', 'captured', 'listener-attached');
  const limits = { count: 0, bytes: 0 };
  caseSession.on('will-download', (_event, item, wc) => {
    const activeCase = getCase();
    if (!activeCase) { item.cancel(); return; }
    const who = resolveContents(wc?.id);
    const downloadId = `DL-${crypto.randomUUID()}`;
    const filename = safeName(item.getFilename());
    const url = item.getURL();
    if (defaultMode() === 'block') { record('download-blocked', { tab_id: who.tab_id, window_id: who.window_id, download_id: downloadId, url, filename, suggested_filename: item.getFilename(), mime_type: item.getMimeType(), total_bytes: item.getTotalBytes(), url_chain: item.getURLChain?.() || undefined, has_user_gesture: item.hasUserGesture?.(), reason: 'case-policy-block-downloads' }); health.increment('downloads', 'blocked'); item.cancel(); if (onEnd) onEnd({ downloadId, tabId: who.tab_id, state: 'blocked', name: item.getFilename(), url }); return; }
    const menuKey = `${wc?.id}\u0000${url}`;
    if (pendingMenuDownloads) for (const [key, value] of pendingMenuDownloads) if (Date.now() - value.at > 30000) pendingMenuDownloads.delete(key);
    const menuLink = pendingMenuDownloads ? pendingMenuDownloads.get(menuKey) : null;
    if (menuLink) pendingMenuDownloads.delete(menuKey);
    if (active.size >= LIMITS.concurrent || limits.count >= LIMITS.perCase || limits.bytes >= LIMITS.caseBytes) { record('download-blocked', { tab_id: who.tab_id, window_id: who.window_id, download_id: downloadId, url, filename, suggested_filename: item.getFilename(), mime_type: item.getMimeType(), total_bytes: item.getTotalBytes(), reason: active.size >= LIMITS.concurrent ? `more than ${LIMITS.concurrent} downloads at once` : limits.count >= LIMITS.perCase ? `more than ${LIMITS.perCase} downloads in this case` : 'the case has reached its download size limit', decision: 'blocked-by-limit' }); health.increment('downloads', 'blocked-by-limit'); item.cancel(); return; }
    limits.count += 1;
    fs.mkdirSync(tempDir, { recursive: true, mode: 0o700 });
    // No original name or extension on disk: a half-written or finished .exe/.lnk/.js in a temp folder is one double-click from running.
    const destination = path.join(tempDir, `${downloadId}.fwrdownload`);
    try { item.setSavePath(destination); } catch (error) { record('download-error', { tab_id: who.tab_id, window_id: who.window_id, download_id: downloadId, url, message: error.message }); item.cancel(); return; }
    const base = { tab_id: who.tab_id, window_id: who.window_id, tab_state: who.state, download_id: downloadId, url, filename, suggested_filename: item.getFilename(), mime_type: item.getMimeType(), total_bytes: item.getTotalBytes(), menu_id: menuLink?.menuId, action_id: menuLink?.actionId, relation_confidence: menuLink ? 'direct' : undefined, initiator: menuLink ? 'recorder-context-menu' : 'page-or-analyst' };
    record('download-start', { ...base, url_chain: item.getURLChain?.() || undefined, has_user_gesture: item.hasUserGesture?.(), content_disposition: item.getContentDisposition?.() || undefined, start_time: item.getStartTime?.() });
    health.increment('downloads', 'started');
    active.set(downloadId, { item, who, cancelledByAnalyst: false, mode: defaultMode() });
    if (onStart) onStart({ downloadId, tabId: who.tab_id, name: item.getFilename(), url, size: item.getTotalBytes(), mime: item.getMimeType(), mode: defaultMode() });
    let lastState = null; let lastReport = 0;
    item.on('updated', (_e, state) => { if (item.getReceivedBytes() > LIMITS.fileBytes) { record('download-stopped', { tab_id: who.tab_id, window_id: who.window_id, download_id: downloadId, received_bytes: item.getReceivedBytes(), limit_bytes: LIMITS.fileBytes, reason: 'the file is larger than the recorder keeps', decision: 'stopped-by-limit' }); try { item.cancel(); } catch (_) { /* already ended */ } return; } const now = Date.now(); if (state === lastState && now - lastReport < 1000) return; lastState = state; lastReport = now; record('download-progress', { tab_id: who.tab_id, window_id: who.window_id, download_id: downloadId, state, received_bytes: item.getReceivedBytes(), total_bytes: item.getTotalBytes(), paused: item.isPaused?.() }); });
    item.once('done', (_e, state) => {
      const entry = active.get(downloadId); active.delete(downloadId);
      if (onEnd) onEnd({ downloadId, tabId: who.tab_id, state, cancelledByAnalyst: Boolean(entry && entry.cancelledByAnalyst) });
      const current = getCase();
      const received = item.getReceivedBytes(); limits.bytes += Number(received) || 0;
      if (current && current.journalFd === null) { try { if (fs.existsSync(destination)) fs.unlinkSync(destination); } catch (_) { /* ignore */ } return; }
      if (state === 'completed' && current && fs.existsSync(destination) && entry && entry.mode === 'hash') {
        // Hash only: the bytes are measured and thrown away, so nothing that could run is left on this machine.
        try { const digest = sha256FileSync(destination); record('download-complete', { tab_id: who.tab_id, window_id: who.window_id, download_id: downloadId, state, filename, received_bytes: received, total_bytes: item.getTotalBytes(), sha256: digest.sha256, size: digest.size, artifact_status: 'hash-only', reason: 'file-discarded-by-choice' }); health.increment('downloads', 'hash-only'); if (onHashed) onHashed({ downloadId, tabId: who.tab_id, name: filename, size: digest.size, sha256: digest.sha256 }); }
        catch (error) { record('download-complete', { tab_id: who.tab_id, window_id: who.window_id, download_id: downloadId, state, filename, received_bytes: received, artifact_status: 'hash-failed', message: error.message }); }
      } else if (state === 'completed' && current && fs.existsSync(destination)) {
        try {
          // A small kept file with a script's extension is read as text for what it does (never run, never opened): a page handed
          // over a 322-byte .js whose one request names a host that was nowhere in the case
          let scriptRead = null; try { if (/\.(js|jse|vbs|vbe|wsf|wsh|hta|ps1|psm1|bat|cmd)$/i.test(String(filename || '')) && fs.statSync(destination).size <= 524288) scriptRead = require('../lib/script-readers').scanScriptFileForActions(fs.readFileSync(destination, 'utf8'), filename); } catch (_) { scriptRead = null; }
          const artifact = current.importFileArtifact({ kind: 'download', name: filename, sourcePath: destination, mime: item.getMimeType() || 'application/octet-stream', metadata: { tab_id: who.tab_id, window_id: who.window_id, source_url: url, download_id: downloadId } });
          record('download-complete', { tab_id: who.tab_id, window_id: who.window_id, download_id: downloadId, state, filename, received_bytes: received, total_bytes: item.getTotalBytes(), artifact_id: artifact.artifact_id, sha256: artifact.sha256, size: artifact.size, artifact_status: 'captured' });
          record('artifact-created', { tab_id: who.tab_id, window_id: who.window_id, artifact_id: artifact.artifact_id, artifact_kind: 'download', sha256: artifact.sha256, size: artifact.size, source_url: url, download_id: downloadId });
          if (scriptRead) record('download-script-read', { tab_id: who.tab_id, window_id: who.window_id, download_id: downloadId, filename, artifact_id: artifact.artifact_id, sha256: artifact.sha256, byte_length: artifact.size, ...scriptRead, derived: true, note: 'Read from the text of the kept file. The file was not run or opened, and nothing it names was asked for by the recorder.' });
          health.increment('downloads', 'completed');
          if (onComplete) onComplete({ downloadId, artifact, tabId: who.tab_id });
        } catch (error) { record('download-complete', { tab_id: who.tab_id, window_id: who.window_id, download_id: downloadId, state, filename, received_bytes: received, artifact_status: 'import-failed', message: error.message }); health.issue('downloads', `Artifact import failed: ${error.message}`, { download_id: downloadId }); }
      } else {
        record('download-complete', { tab_id: who.tab_id, window_id: who.window_id, download_id: downloadId, state, filename, received_bytes: received, total_bytes: item.getTotalBytes(), artifact_status: state === 'completed' ? 'file-missing' : 'not-captured', reason: state === 'completed' ? 'temporary-file-missing' : entry && entry.cancelledByAnalyst ? 'cancelled-by-analyst' : state });
        health.increment('downloads', state === 'cancelled' ? 'cancelled' : 'failed');
      }
      try { if (fs.existsSync(destination)) fs.unlinkSync(destination); } catch (_) { /* best effort cleanup */ }
    });
  });
  /** The analyst declined a download that is still arriving: stop it and keep only the journal entries. */
  return { setMode(downloadId, mode) { const entry = active.get(String(downloadId || '')); if (!entry || !MODES.includes(mode) || mode === 'block') return false; entry.mode = mode; record('download-handling-chosen', { tab_id: entry.who.tab_id, window_id: entry.who.window_id, download_id: downloadId, handling: mode === 'hash' ? 'hash-only' : 'keep-file-inert', chosen_by: 'analyst' }); return true; }, cancel(downloadId) { const entry = active.get(String(downloadId || '')); if (!entry) return false; entry.cancelledByAnalyst = true; record('download-cancelled-by-analyst', { tab_id: entry.who.tab_id, window_id: entry.who.window_id, download_id: downloadId, received_bytes: entry.item.getReceivedBytes(), total_bytes: entry.item.getTotalBytes() }); try { entry.item.cancel(); } catch (_) { return false; } return true; } };
}

module.exports = { wireDownloads, safeName };
