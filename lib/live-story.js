'use strict';

/**
 * Live case story: the pages the recording has been on, in order, with what each one did.
 * Folded incrementally from journaled events so the recorder panel can show the analyst
 * where they are and what happened, without rebuilding the case model on every tick.
 * Pure and testable; the sealed viewer derives the same facts from the journal itself.
 */

function hostOf(url) { try { const u = new URL(String(url || '')); return u.hostname || (u.protocol === 'about:' ? 'about:blank' : ''); } catch (_) { return ''; } }
const PAGE_LIMIT = 40; const TAB_LIMIT = 60;

function createStory() {
  const windows = new Map(); const tabs = new Map(); let sequence = 0;
  function window_(id, init) { if (!id) return null; let w = windows.get(id); if (!w && init) { w = { window_id: id, kind: id === 'WIN-main' ? 'main' : 'popup', opener_tab_id: null, popup_id: null, tab_ids: [], order: ++sequence }; windows.set(id, w); } return w; }
  function tab_(id, init) { if (!id || id === 'unknown') return null; let t = tabs.get(id); if (!t && init) { if (tabs.size >= TAB_LIMIT) return null; t = { tab_id: id, window_id: null, opener_tab_id: null, popup_id: null, title: '', url: '', host: '', pages: [], pending_redirects: 0, closed: false, first_at: null, last_at: null, order: ++sequence, counts: { requests: 0, hosts: 0, popups: 0, clipboard: 0, downloads: 0, credentials: 0, permissions: 0, contract_reads: 0, console_errors: 0, dialogs: 0 }, _hosts: new Set(), flags: new Set() }; tabs.set(id, t); } return t; }
  function page(t) { return t.pages.length ? t.pages[t.pages.length - 1] : null; }
  function place(t, e) { if (e.window_id && !t.window_id) { t.window_id = e.window_id; const w = window_(e.window_id, true); if (w && w.tab_ids.indexOf(t.tab_id) < 0) w.tab_ids.push(t.tab_id); } }

  function fold(e) {
    if (!e || typeof e !== 'object') return;
    const type = String(e.type || ''); const at = e.timestamp_utc || null;
    if (type === 'popup-window-created') { const w = window_(e.window_id, true); if (w) { w.kind = 'popup'; w.opener_tab_id = e.opener_tab_id || e.tab_id || null; w.popup_id = e.popup_id || null; } return; }
    const t = tab_(e.tab_id, /^(tab-created|tab-registered|did-navigate|page-title|network-request|popup-request|clipboard-write-attempt|download-start|permission-request|device-permission-request|display-media-request|javascript-dialog|credential-input|credential-field-focus|console)$/.test(type) || /^credential-/.test(type));
    if (!t) return;
    place(t, e); if (!t.first_at) t.first_at = at; t.last_at = at;
    switch (type) {
      case 'tab-created': case 'tab-registered': if (e.opener_tab_id) t.opener_tab_id = e.opener_tab_id; if (e.popup_id) t.popup_id = e.popup_id; if (e.disposition) t.disposition = e.disposition; if (e.url && !t.url) { t.url = e.url; t.host = hostOf(e.url); } break;
      case 'did-navigate': { const url = String(e.url || ''); const current = page(t); if (current && current.url === url) break; if (t.pages.length >= PAGE_LIMIT) t.pages.shift(); t.pages.push({ url, host: hostOf(url), title: '', at, redirects: t.pending_redirects }); t.pending_redirects = 0; t.url = url; t.host = hostOf(url); t.title = ''; break; }
      case 'did-redirect-navigation': case 'will-redirect': t.pending_redirects += 1; break;
      case 'page-title': { t.title = String(e.title || '').slice(0, 120); const p = page(t); if (p) p.title = t.title; break; }
      case 'network-request': { t.counts.requests += 1; const h = hostOf(e.url); if (h && !t._hosts.has(h)) { t._hosts.add(h); t.counts.hosts = t._hosts.size; } if ((typeof e.post_data === 'string' && /"eth_(call|getStorageAt|getCode)"/.test(e.post_data)) || /[/](wallet|walletsolidity)[/](triggerconstantcontract|triggersmartcontract)([?#]|$)/i.test(String(e.url || ''))) { t.counts.contract_reads += 1; t.flags.add('etherhiding'); } break; }
      case 'websocket-frame-sent': if (typeof e.payload === 'string' && /"eth_(call|getStorageAt|getCode)"/.test(e.payload)) { t.counts.contract_reads += 1; t.flags.add('etherhiding'); } break;
      case 'popup-request': t.counts.popups += 1; break;
      case 'clipboard-write-attempt': t.counts.clipboard += 1; if (e.risk && e.risk !== 'none') t.flags.add('clickfix'); break;
      case 'download-start': t.counts.downloads += 1; t.flags.add('download'); break;
      case 'permission-request': case 'device-permission-request': case 'display-media-request': t.counts.permissions += 1; break;
      case 'javascript-dialog': t.counts.dialogs += 1; break;
      case 'console': if (/error/i.test(String(e.level || ''))) t.counts.console_errors += 1; break;
      default: if (/^credential-/.test(type)) { t.counts.credentials += 1; t.flags.add('credentials'); } break;
    }
    if (type === 'tab-closed') t.closed = true;
  }
  function snapshot() {
    return {
      windows: [...windows.values()].sort((a, b) => a.order - b.order).map((w) => ({ window_id: w.window_id, kind: w.kind, opener_tab_id: w.opener_tab_id, popup_id: w.popup_id, tab_ids: w.tab_ids.slice() })),
      tabs: [...tabs.values()].sort((a, b) => a.order - b.order).map((t) => ({ tab_id: t.tab_id, window_id: t.window_id, opener_tab_id: t.opener_tab_id, popup_id: t.popup_id, disposition: t.disposition || null, title: t.title, url: t.url, host: t.host, closed: t.closed, first_at: t.first_at, last_at: t.last_at, counts: { ...t.counts }, flags: [...t.flags], pages: t.pages.map((p) => ({ url: p.url, host: p.host, title: p.title, at: p.at, redirects: p.redirects })) }))
    };
  }
  return { fold, snapshot };
}

module.exports = { createStory, hostOf };
