'use strict';

/**
 * Main-process-owned registry of recorder browser entities.
 *
 * Every window, logical tab, and CDP target gets a stable case-local identity.
 * Native identifiers (BrowserWindow id, WebContents id, CDP target/session ids)
 * are stored alongside but never used as the case identity. Closed entities are
 * retained as immutable tombstones so late events can still be attributed.
 */

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/;
const WINDOW_KINDS = new Set(['main', 'popup', 'devtools', 'other']);
const DISPOSITIONS = new Set(['default', 'foreground-tab', 'background-tab', 'new-window', 'save-to-disk', 'other', 'initial', 'analyst']);

function assertId(value, label) {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) throw new TypeError(`${label} must be a short identifier string, got ${JSON.stringify(value)}`);
  return value;
}

function freeze(record) { return Object.freeze({ ...record }); }

class BrowserRegistry {
  constructor({ clock = () => new Date().toISOString() } = {}) {
    this.clock = clock;
    this.windows = new Map();
    this.tabs = new Map();
    this.targets = new Map();
    this.targetsBySession = new Map();
    this.contentsIndex = new Map();
    this.closedWindows = new Map();
    this.closedTabs = new Map();
    this.closedContentsIndex = new Map();
  }

  registerWindow({ windowId, nativeWindowId = null, webContentsId = null, kind = 'main', openerTabId = null, popupId = null, title = '' }) {
    assertId(windowId, 'windowId');
    if (this.windows.has(windowId) || this.closedWindows.has(windowId)) throw new Error(`Window ${windowId} is already registered`);
    if (!WINDOW_KINDS.has(kind)) throw new Error(`Unknown window kind ${kind}`);
    if (openerTabId !== null) assertId(openerTabId, 'openerTabId');
    const record = { window_id: windowId, native_window_id: nativeWindowId, web_contents_id: webContentsId, kind, opener_tab_id: openerTabId, popup_id: popupId, title: String(title || ''), created_utc: this.clock(), closed_utc: null, tab_ids: [] };
    this.windows.set(windowId, record);
    return freeze(record);
  }

  registerTab({ tabId, windowId, webContentsId, openerTabId = null, disposition = 'default', popupId = null, frameName = '', url = '' }) {
    assertId(tabId, 'tabId');
    assertId(windowId, 'windowId');
    if (this.tabs.has(tabId) || this.closedTabs.has(tabId)) throw new Error(`Tab ${tabId} is already registered`);
    const window = this.windows.get(windowId);
    if (!window) throw new Error(`Tab ${tabId} references unknown window ${windowId}`);
    if (!Number.isInteger(webContentsId) || webContentsId < 0) throw new TypeError('webContentsId must be a non-negative integer');
    if (this.contentsIndex.has(webContentsId)) throw new Error(`WebContents ${webContentsId} is already mapped to tab ${this.contentsIndex.get(webContentsId)}`);
    if (!DISPOSITIONS.has(disposition)) throw new Error(`Unknown disposition ${disposition}`);
    if (openerTabId !== null) {
      assertId(openerTabId, 'openerTabId');
      if (!this.tabs.has(openerTabId) && !this.closedTabs.has(openerTabId)) throw new Error(`Opener tab ${openerTabId} is unknown`);
    }
    const record = { tab_id: tabId, window_id: windowId, web_contents_id: webContentsId, opener_tab_id: openerTabId, disposition, popup_id: popupId, frame_name: String(frameName || ''), url: String(url || ''), title: '', created_utc: this.clock(), closed_utc: null, close_reason: null, target_ids: [] };
    this.tabs.set(tabId, record);
    this.contentsIndex.set(webContentsId, tabId);
    window.tab_ids.push(tabId);
    return freeze(record);
  }

  updateTab(tabId, patch = {}) {
    const record = this.tabs.get(tabId);
    if (!record) return null;
    if (patch.url !== undefined) record.url = String(patch.url || '');
    if (patch.title !== undefined) record.title = String(patch.title || '');
    return freeze(record);
  }

  registerTarget({ tabId, targetId, targetSessionId = null, targetType = 'page', frameId = null, url = '' }) {
    assertId(tabId, 'tabId');
    if (typeof targetId !== 'string' || !targetId) throw new TypeError('targetId must be a non-empty string');
    const tab = this.tabs.get(tabId);
    if (!tab) throw new Error(`Target ${targetId} references unknown or closed tab ${tabId}`);
    const key = `${tabId}\u0000${targetId}`;
    if (this.targets.has(key)) throw new Error(`Target ${targetId} is already registered for tab ${tabId}`);
    const record = { tab_id: tabId, window_id: tab.window_id, target_id: targetId, target_session_id: targetSessionId, target_type: String(targetType || 'page'), frame_id: frameId, url: String(url || ''), attached_utc: this.clock(), detached_utc: null };
    this.targets.set(key, record);
    if (targetSessionId) this.targetsBySession.set(targetSessionId, key);
    tab.target_ids.push(targetId);
    return freeze(record);
  }

  detachTarget({ tabId, targetId = null, targetSessionId = null }) {
    let key = targetSessionId ? this.targetsBySession.get(targetSessionId) : null;
    if (!key && targetId && tabId) key = `${tabId}\u0000${targetId}`;
    const record = key ? this.targets.get(key) : null;
    if (!record) return null;
    record.detached_utc = this.clock();
    this.targets.delete(key);
    if (record.target_session_id) this.targetsBySession.delete(record.target_session_id);
    return freeze(record);
  }

  getWindow(windowId) { const record = this.windows.get(windowId); return record ? freeze(record) : null; }
  getTab(tabId) { const record = this.tabs.get(tabId); return record ? freeze(record) : null; }
  getTabByContentsId(webContentsId) { const tabId = this.contentsIndex.get(webContentsId); return tabId ? this.getTab(tabId) : null; }
  getTargetBySession(targetSessionId) { const key = this.targetsBySession.get(targetSessionId); const record = key ? this.targets.get(key) : null; return record ? freeze(record) : null; }
  getClosedTab(tabId) { const record = this.closedTabs.get(tabId); return record ? freeze(record) : null; }
  getAnyTab(tabId) { return this.getTab(tabId) || this.getClosedTab(tabId); }

  /** Resolve a WebContents to a tab identity even after close; never guesses from a shared active-tab variable. */
  resolveContents(webContentsId) {
    const live = this.getTabByContentsId(webContentsId);
    if (live) return { tab_id: live.tab_id, window_id: live.window_id, state: 'live' };
    const closed = this.closedContentsIndex.get(webContentsId);
    if (closed) return { tab_id: closed, window_id: this.closedTabs.get(closed)?.window_id || null, state: 'closed' };
    return { tab_id: 'unknown', window_id: null, state: 'unknown' };
  }

  listTabs({ windowId = null, includeClosed = false } = {}) {
    const live = [...this.tabs.values()].filter((tab) => !windowId || tab.window_id === windowId);
    const closed = includeClosed ? [...this.closedTabs.values()].filter((tab) => !windowId || tab.window_id === windowId) : [];
    return [...live, ...closed].map(freeze);
  }

  listWindows({ includeClosed = false } = {}) {
    return [...this.windows.values(), ...(includeClosed ? this.closedWindows.values() : [])].map(freeze);
  }

  closeTab(tabId, reason = 'closed') {
    const record = this.tabs.get(tabId);
    if (!record) return null;
    for (const key of [...this.targets.keys()]) if (key.startsWith(`${tabId}\u0000`)) { const target = this.targets.get(key); target.detached_utc = this.clock(); this.targets.delete(key); if (target.target_session_id) this.targetsBySession.delete(target.target_session_id); }
    record.closed_utc = this.clock();
    record.close_reason = String(reason);
    this.tabs.delete(tabId);
    this.contentsIndex.delete(record.web_contents_id);
    this.closedContentsIndex.set(record.web_contents_id, tabId);
    this.closedTabs.set(tabId, record);
    const window = this.windows.get(record.window_id);
    if (window) window.tab_ids = window.tab_ids.filter((id) => id !== tabId);
    return freeze(record);
  }

  closeWindow(windowId, reason = 'closed') {
    const record = this.windows.get(windowId);
    if (!record) return null;
    const tabs = [...record.tab_ids].map((tabId) => this.closeTab(tabId, `window-${reason}`)).filter(Boolean);
    record.closed_utc = this.clock();
    this.windows.delete(windowId);
    this.closedWindows.set(windowId, record);
    return { window: freeze(record), tabs };
  }

  snapshot() {
    return {
      windows: [...this.windows.values(), ...this.closedWindows.values()].map((w) => ({ ...w })),
      tabs: [...this.tabs.values(), ...this.closedTabs.values()].map((t) => ({ ...t })),
      targets: [...this.targets.values()].map((t) => ({ ...t })),
      live_counts: { windows: this.windows.size, tabs: this.tabs.size, targets: this.targets.size }
    };
  }
}

module.exports = { BrowserRegistry, DISPOSITIONS: [...DISPOSITIONS], WINDOW_KINDS: [...WINDOW_KINDS] };
