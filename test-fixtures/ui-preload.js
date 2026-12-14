'use strict';
// Mock of the preload bridge for UI-only smoke tests (no main-process recorder).
const { contextBridge } = require('electron');
const listeners = {};
const focusTabCalls = [];
const on = (channel) => (callback) => { listeners[channel] = callback; return () => { delete listeners[channel]; }; };
contextBridge.exposeInMainWorld('fwr', {
  windowArgs: { windowId: 'WIN-main', windowKind: 'main', popupId: '', openerTabId: '' },
  getProfiles: async () => [{ id: 'test-profile', label: 'Test Profile', userAgent: 'FWR-Test/1', platform: 'Test', locale: 'en-US', timezone: 'UTC', viewport: { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false, touch: false } }],
  getAppInfo: async () => ({ version: 'test', platform: process.platform, arch: process.arch, electron: '45.0.0-test', chromium: '140.0.0-test', node: '22.0.0-test', packaged: false, captureRoot: '/tmp/test-cases', windowId: 'WIN-main', windowKind: 'main', popupId: null, openerTabId: null, pagePreload: '', videoFps: 10 }),
  startCase: async () => ({ caseId: 'CASE-UI-TEST', partition: 'persist:fwr-ui-test', root: '/tmp/test-cases/CASE-UI-TEST', windowId: 'WIN-main' }),
  registerTab: async () => ({ tabId: 'TAB-UI-TEST', instrumentation_ready: true }),
  loadPopup: async () => true,
  recordEvent: async (event) => ({ event_id: 'E', action_id: event.type === 'click' ? 'ACT-1' : undefined }),
  setActiveTab: async () => true,
  captureScreenshot: async () => ({ artifact_id: 'A-UI-TEST' }),
  captureDom: async () => ({ artifact_id: 'A-UI-TEST' }),
  closeTab: async () => true,
  navigateTab: async () => true,
  tabHistory: async () => true,
  focusTab: async (p) => { focusTabCalls.push(p.tabId); return true; },
  findInPage: async () => 1,
  allowCertificate: async () => true,
  setViewport: async (p) => { (window.__viewportCalls = window.__viewportCalls || []).push(p); return { ok: true, reloaded: false }; },
  contextMenuCommand: async () => ({ outcome: 'success' }),
  contextMenuDismissed: async () => true,
  addNote: async () => ({ event_id: 'E-note' }),
  permissionExtend: async (payload) => { window.__permCalls = (window.__permCalls || []).concat(['extend:' + payload.promptId]); return { ok: true, remainingMs: 110000, paused: true, extensions: 1, maxExtensions: 10 }; },
  permissionHold: async (payload) => { window.__permCalls = (window.__permCalls || []).concat([(payload.hold ? 'hold:' : 'release:') + payload.promptId]); return { ok: true, remainingMs: 50000, paused: Boolean(payload.hold) }; },
  permissionDecision: async (payload) => { listeners['permission-prompt-closed']?.({ promptId: payload.promptId }); return { ok: true, decision: payload.decision }; },
  finishCase: async () => { listeners['finish-progress']?.({ stage: 'video', message: 'Stopping video' }); return { caseId: 'CASE-UI-TEST', caseDir: '/tmp/test-cases/CASE-UI-TEST', zipPath: '/tmp/test-cases/CASE-UI-TEST.webcase.zip', viewerPath: '/tmp/test-cases/CASE-UI-TEST/case-viewer.html', health: { overall: 'captured', sources: 12, issue_count: 0 }, video_tracks: [{ window_id: 'WIN-main', status: 'captured', frame_count: 120, observed_fps: 10 }] }; },
  chooseCaseRoot: async () => '/tmp/test-cases',
  openCaseFolder: async () => '',
  openViewer: async () => '',
  recoverCase: async () => ({ ok: true, viewerPath: '/tmp/x', recovered: { events: 5, artifacts: 1, missing: 0 }, result: { valid: true } }),
  reviewExistingCase: async () => ({ ok: true, caseDir: '/tmp/test-cases/CASE-OLD', extracted: false, viewerPath: '/tmp/test-cases/CASE-OLD/case-viewer.html', result: { case_id: 'CASE-OLD', valid: true, complete: true, sealed: true, event_count: 10, checked_file_count: 4, issues: [], warnings: [], acquisition: { overall: 'partial' }, video_tracks: [{ status: 'captured', frame_count: 50 }] } }),
  popupWindowClose: async () => true,
  onClipboardQuarantined: on('clipboard-quarantined'), releaseQuarantined: async () => ({ ok: true }),
  onPopupRequested: on('popup-requested'), onPopupReused: on('popup-reused'), onContextMenu: on('context-menu'), onFinishProgress: on('finish-progress'), onLiveFeed: on('live-feed'), onRequestFinish: on('request-finish'), onHttpsUpgrade: on('https-upgrade'), buildCustomReport: async () => ({ ok: true, pdfPath: '/tmp/report.pdf', bytes: 1 }), onDownloadCaptured: on('download-captured'), onDownloadStarted: on('download-started'), onDownloadEnded: on('download-ended'), onDownloadHashed: on('download-hashed'), setDownloadHandling: async () => ({ ok: true }), cancelDownload: async () => ({ ok: true }), onCaseClosed: on('case-closed'), onShortcut: on('shortcut'), onFound: on('found-in-page'), onContextMenuClosed: on('context-menu-closed'), onPermissionPrompt: on('permission-prompt'), onPermissionPromptClosed: on('permission-prompt-closed'),
  __test: { fire: (channel, payload) => listeners[channel]?.(payload), focusTabCalls: () => focusTabCalls.slice() }
});
