'use strict';
process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true'; // the engine's own development notice, printed into every page's console, is not page output

const { app, BrowserWindow, ipcMain, session, webContents, dialog, shell, netLog, clipboard, Menu } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const crypto = require('node:crypto');
const { CaseManager, RESERVED_EVENT_FIELDS } = require('../lib/case-manager');
const { authoritiesFrom } = require('../lib/time-stamp');
const { loadProfiles } = require('../lib/profiles');
const { BrowserRegistry } = require('../lib/browser-registry');
const { PopupCoordinator } = require('../lib/popup-coordinator');
const { CaptureHealthLedger } = require('../lib/capture-health');
const { decodedWhere, decodeBodies, withFullText } = require('./body-decoder');
// A decoded body's whole text for the live matchers (in memory, not journaled), and where it was, saying so when the journal keeps only its first 1 MiB
const decodedTextOf = (d) => (typeof d.decoded_text_full === 'string' ? d.decoded_text_full : d.decoded_text);
const decodedWhereOf = (d) => decodedWhere(d) + (d.decoded_text_truncated && typeof d.decoded_text_full === 'string' ? ' (read in full: the journal keeps the first 1 MiB of its decoded text, and the exact bytes sent)' : '');
const { VideoCaptureManager } = require('./video-capture');
const { attachInstrumentation } = require('./cdp-instrumentation');
const { installMainWorldHooks } = require('./page-hooks'); const { scrubSensitiveValues } = require('./snapshot-scrub');
const { buildMenu, isAllowedCommand } = require('./context-menu');
const { wireDownloads } = require('./downloads');

const UI_INDEX = path.join(__dirname, '..', 'ui', 'index.html');
const PRELOAD = path.join(__dirname, 'preload.js');
const INTERACTION_TYPES = new Set(['click', 'dblclick', 'auxclick', 'contextmenu', 'pointerdown', 'pointerup', 'keydown', 'input', 'change', 'submit', 'copy', 'cut', 'paste', 'dragstart', 'drop', 'file-selected', 'analyst-address-navigation', 'analyst-navigation', 'manual-screenshot', 'analyst-note']);
const GESTURE_TYPES = new Set(['click', 'dblclick', 'auxclick', 'pointerdown', 'pointerup', 'keydown', 'submit', 'contextmenu', 'drop']); // only real user gestures can make a page-initiated popup 'derived'
const SCREENSHOT_TYPES = new Set(['click', 'dblclick', 'submit', 'copy', 'paste', 'clipboard-write-attempt', 'file-selected', 'drop']);
const VIDEO_FPS = Number(process.env.FWR_VIDEO_FPS || 10);
const MAX_POPUP_WINDOWS = Number(process.env.FWR_MAX_POPUP_WINDOWS || 6);
const POPUP_RATE = { windowMs: 10000, max: 20 };
// Electron puts the app's own name and version into the default User-Agent ("... forensic-web-recorder/0.2.0 Chrome/..."). Web firewalls reset the connection on that
// unknown product token (seen as ERR_HTTP2_PROTOCOL_ERROR on a site that answers every ordinary browser), and it names the tool to whoever is being recorded.
// Removed once, at the source, so the network stack and navigator.userAgent stay identical: the "native" identity is the engine's, minus the app name.
// The "Electron/<version>" token goes too: it tells every server the visitor is not an ordinary browser, and traffic-distribution
// servers in front of lures hold their answer back on it (seen 2026-12-02: a lure server sent part of its script and stalled for
// "... Chrome/156.0.8078.96 Electron/45.3.0 Safari/537.36"). What is left states the engine truthfully: the real Chromium version
// and platform, with no product named that the engine is not.
function withoutAppToken(ua) { const s = String(ua || ''); const a = s.indexOf('(KHTML, like Gecko) '); const b = s.indexOf('Chrome/'); const t = a >= 0 && b > a ? s.slice(0, a + 20) + s.slice(b) : s; return t.replace(/ Electron\/[^\s]+/, ''); }
app.userAgentFallback = withoutAppToken(app.userAgentFallback);
const ALLOWED_NAVIGATION = /^(https?:|about:blank$)/i;
const ALLOWABLE_PERMISSIONS = new Set(['notifications', 'clipboard-read', 'clipboard-sanitized-write', 'geolocation', 'media', 'midi', 'midiSysex', 'pointerLock', 'fullscreen', 'openExternal', 'idle-detection', 'window-management', 'display-capture', 'storage-access', 'top-level-storage-access', 'persistent-storage', 'background-sync', 'speaker-selection', 'keyboardLock', 'screen-wake-lock', 'unknown']);
const PERMISSION_PROMPT_TIMEOUT_MS = 60000;
const GEO_PRESETS = { none: null, 'new-york': { label: 'New York, US', latitude: 40.7128, longitude: -74.006, accuracy: 50 }, london: { label: 'London, UK', latitude: 51.5074, longitude: -0.1278, accuracy: 50 }, frankfurt: { label: 'Frankfurt, DE', latitude: 50.1109, longitude: 8.6821, accuracy: 50 }, mumbai: { label: 'Mumbai, IN', latitude: 19.076, longitude: 72.8777, accuracy: 50 }, singapore: { label: 'Singapore, SG', latitude: 1.3521, longitude: 103.8198, accuracy: 50 }, tokyo: { label: 'Tokyo, JP', latitude: 35.6762, longitude: 139.6503, accuracy: 50 }, sydney: { label: 'Sydney, AU', latitude: -33.8688, longitude: 151.2093, accuracy: 50 }, 'sao-paulo': { label: 'São Paulo, BR', latitude: -23.5505, longitude: -46.6333, accuracy: 50 }, dubai: { label: 'Dubai, AE', latitude: 25.2048, longitude: 55.2708, accuracy: 50 } };
// Pages never reach the host camera/microphone: Chromium serves synthetic test devices instead. Must be set before app.whenReady.
// Machines with little memory (6 GB or less) run the engine in its low-memory mode: smaller caches and fewer page processes kept alive.
// FWR_LOW_MEMORY=1 forces it, =0 turns it off. The choice is written into the case so a reader knows how the session was run.
const LOW_MEMORY = process.env.FWR_LOW_MEMORY === '1' || (process.env.FWR_LOW_MEMORY !== '0' && os.totalmem() <= 6 * 1024 * 1024 * 1024);
if (LOW_MEMORY) { app.commandLine.appendSwitch('enable-low-end-device-mode'); app.commandLine.appendSwitch('renderer-process-limit', '6'); app.commandLine.appendSwitch('js-flags', '--optimize-for-size'); }
app.commandLine.appendSwitch('use-fake-device-for-media-stream');
// A recorder window that another window covers, or that sits behind a locked screen, is not treated as hidden. Chromium on
// Windows reports the pages of such a window as hidden and slows their timers and frames, so a recording depended on whether the
// analyst's window was covered. From 2026-12-05 21:14 UTC every recording on the test machine had its pages hidden for most of their
// events; the same test then gave 31 of 40 events hidden without this switch and 2 of 36 with it (while the page loaded).
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// Bot gates read Blink's automation marker; the recorder is a browser an analyst drives, not a bot, and the journal already records that it is instrumented.
app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
// What a page sends as it is left (a beacon or a keepalive fetch from pagehide) had no DevTools network event, so a case knew
// it only from the session's network layer, without request headers or an initiator. The cause was found by leaving one page six ways
// with every DevTools message logged: the browser gives each navigation a new frame (its RenderDocument feature), and the DevTools
// session stops receiving network events from the old document before its pagehide handlers run. With the frame kept across a
// navigation that stays in the process (to about:blank, as the recorder does at finish, or to a page of the same site) DevTools reports
// those requests. A move to another site still gets a new process, and the network layer remains the record of what is sent then.
app.commandLine.appendSwitch('disable-features', 'RenderDocument');
function resolveSimulation(policy) {
  const sim = policy?.simulation || {};
  let geolocation = null;
  if (sim.geolocation === 'custom') { const lat = Number(sim.latitude); const lon = Number(sim.longitude); const acc = Number(sim.accuracy); if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) geolocation = { label: 'Custom', latitude: lat, longitude: lon, accuracy: Number.isFinite(acc) && acc > 0 ? Math.min(acc, 100000) : 50 }; }
  else if (sim.geolocation && GEO_PRESETS[sim.geolocation]) geolocation = { ...GEO_PRESETS[sim.geolocation], preset: sim.geolocation };
  const passkeys = sim.passkeys === 'deny' ? 'deny' : 'simulate'; const nearbyDevices = sim.nearbyDevices === 'deny' || sim.nearby_devices === 'deny' ? 'deny' : 'simulate';
  return { geolocation, passkeys, passkeys_note: passkeys === 'simulate' ? 'a recorder-owned virtual authenticator (CDP WebAuthn, CTAP2 internal, resident keys, user verified) answers create()/get(); every ceremony and minted credential is journaled; no real identity is involved' : 'passkey ceremonies fail with NotAllowedError before reaching any authenticator; the request is still journaled', nearby_devices: nearbyDevices, nearby_devices_note: nearbyDevices === 'simulate' ? 'Bluetooth/USB/HID/Serial/NFC requests receive a simulated device object that exposes no services; every request, the simulated answer and later interactions are journaled' : 'device requests fail as a cancelled chooser; the request is still journaled', device_name: 'FWR Sim Device', media_devices: 'synthetic-test-devices', media_devices_note: 'Chromium --use-fake-device-for-media-stream: getUserMedia returns a generated test pattern and tone; the host camera and microphone are never exposed', timezone: null, locale: null };
}
const ALLOWED_ANALYST_NAVIGATION = /^(https?:|about:blank$|file:)/i;

/** All mutable recorder state for the active case lives here and is reset on finish. */
const rec = {
  mainWindow: null,
  windows: new Map(),       // windowId -> { windowId, browserWindow, kind, popupId, openerTabId }
  tabs: new Map(),          // tabId -> { tabId, windowId, contents, instrumentation, title, url, openerTabId, popupId }
  pendingMenus: new Map(),  // menuId -> { tabId, windowId, context, actionId, items }
  pendingMenuDownloads: new Map(),
  permissionChecks: new Map(),
  permissionGrants: new Map(),   // `${origin}\u0000${permission}` -> { decision, decided_by, at, event_id }
  permissionPrompts: new Map(),  // promptId -> { resolve, timer, ... }
  permissionSequence: 0,
  popupTimestamps: new Map(),
  pendingVideoStops: new Set(),
  screenshotCooldown: new Map(),
  activeCase: null, profile: null, mode: 'standard', policy: null,
  registry: null, popups: null, health: null, video: null,
  netLogPath: null, captureRoot: null, actionSequence: 0, windowSequence: 0,
  liveFeed: [], liveTimer: null, finishing: false, leavingAtFinish: false
};

function utcNow() { return new Date().toISOString(); }
function safeName(value) { return String(value || 'file').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 120); }
/* A request with a streamed body (DevTools does not report it): 2.6 s later, what scripts on that tab put into streams from 15 s before it left until 2.5 s after is compared with typed text. A match is journaled as typed-text-in-streamed-body, a link by timing; the body itself is not read */
function watchStreamedBody(data, saved) { const at = Date.now(); const tabId = data.tab_id; setTimeout(() => { try { if (!rec.activeCase || !rec.secretWatch || !saved) return; const list = ((rec.streamChunks || new Map()).get(tabId) || []).filter((c) => c.at >= at - 15000 && c.at <= at + 2500); const by = new Map(); for (const c of list) { const b = by.get(c.label) || { text: '', first: c.at, last: c.at }; if (b.text.length < 262144) b.text += c.text; b.last = c.at; by.set(c.label, b); } let host = ''; try { host = new URL(String(data.url || '')).hostname; } catch (_) { host = ''; } for (const [label, b] of by) { for (const f of rec.secretWatch.outgoing({ tabId, where: 'in what a script put into a stream', text: b.text, url: String(data.url || ''), refEventId: saved.event_id, probe: true, at })) { const from = Math.round((b.first - at) / 100) / 10; const until = Math.round((b.last - at) / 100) / 10; const rel = (x) => (x < 0 ? -x + ' s before' : x + ' s after') + ' it left'; record('typed-text-in-streamed-body', { tab_id: f.tab_id || tabId, field_label: f.field_label, sensitive: f.sensitive, value_length: f.value_length, matched_chars: f.matched_chars, whole_value: f.whole_value, encoding: f.encoding, match_kind: f.kind || undefined, host: host || f.host, url: String(data.url || ''), ref_event_id: saved.event_id, stream_label: label, stream_data_from_s: from, stream_data_until_s: until, message_kept: false, note: (f.whole_value ? 'The text' : 'The first ' + f.matched_chars + ' of ' + f.value_length + ' characters of the text') + ' typed into "' + f.field_label + '"' + (f.sensitive === false ? '' : ' (a field whose value the recorder does not keep)') + ' was in what a script put into a stream on the page (' + f.encoding + '), read in memory; a request with a streamed body left for ' + (host || 'an address') + '; that stream\u2019s data reached the recorder ' + (from === until ? rel(from) : 'from ' + rel(from) + ' to ' + rel(until)) + ' (the page hook hands a stream\u2019s data over 0.4 s after its last chunk). DevTools does not report a streamed body, so the recorder could not read the body itself: the link between the two is their timing. Neither the stream nor the value is kept.' }); } } } catch (_) { /* derived */ } }, 2600); }
function record(type, data = {}) { if (!rec.activeCase || rec.activeCase.journalFd === null) return null; let saved = null; try { saved = rec.activeCase.addEvent(type, data); } catch (error) { console.error('journal write failed', type, error.message); return null; } try { watchOutgoing(type, data, saved); } catch (_) { /* the watch is derived; the event above is the record */ } if (type === 'request-body-streamed' && saved) { try { watchStreamedBody(data, saved); } catch (_) { /* derived */ } } return saved; }
// Sensitive field values live only in memory (app/secret-watch.js); outgoing payloads are checked against them as they are journaled.
const { SecretWatch, pathKey, pageContentKind } = require('./secret-watch');
const { ValueWatch } = require('./value-watch');
const { ClipboardWatch } = require('./clipboard-watch');
const { PageTextWatch } = require('./page-text-watch');
function watchOutgoing(type, data, saved) {
  if (data && type === 'main-world-hook-event' && data.hook_event_name === 'main-world-hooks-ready' && data.hook_data && data.hook_data.hooks && typeof data.hook_data.hooks === 'object') { try { const failed = Object.keys(data.hook_data.hooks).filter((k) => data.hook_data.hooks[k] === 'failed'); rec.health?.increment('page.main-world-hooks', failed.length ? 'reported-with-failures' : 'reported'); if (failed.length) rec.health?.issue('page.main-world-hooks', `Hooks could not wrap: ${failed.slice(0, 20).join(', ')}`, { tab_id: data.tab_id, page_url: data.page_url }); } catch (_) { /* derived */ } }
  if (data && data.url && (type === 'websocket-open' || type === 'websocket-handshake-request')) { (rec.wsJournaled || (rec.wsJournaled = new Set())).add(String(data.url)); }
  if (rec.backstop && data && data.url && type === 'did-navigate') { try { rec.backstop.sawPage(data.tab_id, data.url); } catch (_) { /* derived */ } }
  if (rec.backstop && data && type === 'main-world-hook-event' && data.hook_event_name === 'shared-worker-created' && data.hook_data && data.hook_data.url) { try { rec.backstop.sawSharedWorker(data.tab_id, data.hook_data.url); } catch (_) { /* derived */ } }
  if (rec.backstop && data && data.url && ((type === 'network-request' && data.source_id === 'cdp.network') || type === 'websocket-open' || type === 'websocket-handshake-request')) { try { rec.backstop.sawDevtools(data.tab_id, type === 'network-request' ? data.method : 'GET', data.url, Date.now(), type === 'network-request' && typeof data.post_data === 'string' ? data.post_data : null, { bodyMissing: type === 'network-request' && data.has_post_data === true && typeof data.post_data !== 'string' && !data.post_data_base64, hasPostData: type === 'network-request' && data.has_post_data === true && !data.post_data_base64, eventId: saved && saved.event_id }); /* How far behind the DevTools events are just now (the time this one was journaled, less the time its request was sent) */ if (type === 'network-request' && data.wall_time) { const b = Date.now() - data.wall_time * 1000; if (b >= 0 && b < 600000) rec.devtoolsBehind = { ms: b, at: Date.now() }; } } catch (_) { /* derived */ } }
  if (rec.valueWatch && data && type !== 'stored-value-sent') { try { watchStoredValues(type, data, saved); } catch (_) { /* derived; the event above is the record */ } }
  if (rec.clipWatch && data && type !== 'clipboard-text-sent') { try { watchClipboard(type, data, saved); } catch (_) { /* derived; the event above is the record */ } }
  // text shown on the page (from the recorder's own DOM snapshots, app/page-text-watch.js) found in what leaves the page
  if (rec.pageTextWatch && data && type !== 'page-text-sent' && type !== 'page-markup-sent') { try { for (const p of payloadsOf(type, data, saved && saved.event_id)) for (const f of rec.pageTextWatch.outgoing(p)) record(pageTextType(f), f); } catch (_) { /* derived; the event above is the record */ } }
  if (type === 'main-world-hook-event' && saved && data.tab_id) { const hn = data.hook_event_name || ''; const hd = data.hook_data || {}; const cs = rec.channelState || (rec.channelState = {}); const at = (k) => cs[k] || (cs[k] = {});
    if (hn === 'webrtc-datachannel-traffic' && hd.direction === 'sent') at(data.tab_id + '|dc:' + String(hd.label || '').slice(0, 80)).lastEvent = saved.event_id;
    else if (hn === 'webtransport-traffic' && hd.direction === 'sent') at(data.tab_id + '|wt:' + String(hd.wt_id === undefined ? '' : hd.wt_id).slice(0, 80)).lastEvent = saved.event_id;
    else if (hn === 'cross-context-message' && hd.via === 'window.postMessage' && hd.cross_origin) at(data.tab_id + '|pm:' + (String(hd.origin || '') + '>' + String(data.origin || '')).slice(0, 80)).lastEvent = saved.event_id; /* The message event an out-probe of a message cites */
    else if (hn === 'webtransport-open-call') at(data.tab_id + '|wt:' + String(hd.wt_id === undefined ? '' : hd.wt_id).slice(0, 80)).url = String(hd.url || '').slice(0, 500); }
  const watch = rec.secretWatch; if (!watch || !data || type === 'typed-secret-sent' || type === 'typed-value-hash-sent' || type === 'typed-text-stored' || type === 'typed-text-encrypted' || type === 'typed-text-sent-encrypted' || type === 'web-crypto-encrypt' || type === 'script-crypto-encrypt' || type === 'encrypted-page-content-sent') return;
  const tabId = data.tab_id; const ref = saved && saved.event_id;
  let found = [];
  if (type === 'submit') { watch.submitted(tabId); return; }
  // an ordinary field's value is already in the journal; it is handed over only so hashes of it can be recognised in what leaves
  // The page as it is when a sensitive field is first typed into (once per page address and tab, ten at most), unless a snapshot of the tab was taken in the last 2 s: a sign-in form put on a page after it loaded, with no navigation, was in no snapshot
  if (type === 'input' && data.field && data.field.sensitive && data.is_trusted !== false && tabId) { try { const t = rec.tabs.get(tabId); if (t) { const seen = t.sensitiveSnapped || (t.sensitiveSnapped = new Set()); const key = String(data.page_url || '').split('#')[0].slice(0, 2000); if (!seen.has(key) && seen.size < 10) { seen.add(key); if (Date.now() - (t.lastSnapAt || 0) > 2000) snapshotSoon(t, tabId, 'sensitive-field-input', 300); } } } catch (_) { /* a convenience: the input event is the record */ } }
  if (type === 'input' && data.field && !data.field.sensitive && typeof data.field.value === 'string' && data.field.value.length >= 5 && inputKind(data.field) === 'text') { const t0 = data.target || {}; const label = String(t0.accessible_name || data.field.name || data.field.id || data.field.type || 'a field').slice(0, 80); for (const f of watch.note(tabId, { label, value: data.field.value, sensitive: false, pageUrl: String(data.page_url || '') })) record(secretEventType(f), f); return; }
  if (type === 'resource-hint' && data.url) found = watch.addressMatch({ tabId, url: String(data.url), refEventId: ref, hint: String(data.rel || 'dns-prefetch') });
  else if (type === 'network-request') { const u = String(data.url || ''); const q = u.indexOf('?'); /* When the request was sent (DevTools wallTime, or the network layer's own time), for the rules that go by time */ const sentAt = data.wall_time ? data.wall_time * 1000 : data.sent_utc ? Date.parse(data.sent_utc) : undefined; if (q >= 0 && /^(https?|wss?):/i.test(u)) found = found.concat(watch.outgoing({ tabId, where: 'in the address', text: u.slice(q), url: u, refEventId: ref, sentAt, initiator: data.initiator })); found = found.concat(watch.addressMatch({ tabId, url: u, refEventId: ref })); { const pk = pathKey(u); if (pk) found = found.concat(watch.outgoing({ tabId, where: 'in the last part of the address path', text: pk, url: u, refEventId: ref, sentAt, initiator: data.initiator, keyOnly: true })); } if (data.post_data) found = found.concat(watch.outgoing({ tabId, where: 'in the body', text: data.post_data, bytes: typeof data.post_data_base64 === 'string' ? Buffer.from(data.post_data_base64, 'base64') : undefined, url: u, refEventId: ref, sentAt, initiator: data.initiator })); rememberRequestUrl(data, u); for (const [where, text] of headerPayloads(data.request_headers)) found = found.concat(watch.outgoing({ tabId, where, text, url: u, refEventId: ref, sentAt })); }
  // a WebSocket's own address (new WebSocket(url)): the handshake is a request, journaled as websocket-open rather than network-request
  else if (type === 'websocket-open' && data.url) { const u = String(data.url); const q = u.indexOf('?'); if (q >= 0) found = found.concat(watch.outgoing({ tabId, where: 'in the address of a WebSocket', text: u.slice(q), url: u, refEventId: ref, initiator: data.initiator })); found = found.concat(watch.addressMatch({ tabId, url: u, refEventId: ref })); const pk = pathKey(u); if (pk) found = found.concat(watch.outgoing({ tabId, where: 'in the last part of a WebSocket address path', text: pk, url: u, refEventId: ref, initiator: data.initiator, keyOnly: true })); }
  else if (type === 'network-request-cookies' && data.extra_headers) { const cu = requestUrls.get(`${data.tab_id}|${data.request_id}`) || data.url || ''; for (const [where, text] of headerPayloads(data.extra_headers, 'cookie')) found = found.concat(watch.outgoing({ tabId, where, text, url: cu, refEventId: ref })); }
  else if ((type === 'network-body-decoded' || type === 'websocket-frame-decoded') && data.decoded && typeof data.decoded_text === 'string') found = watch.outgoing({ tabId, where: decodedWhereOf(data), text: decodedTextOf(data), url: data.url || '', refEventId: ref });
  else if (type === 'websocket-frame-sent' && data.payload) found = watch.outgoing({ tabId, sentAt: data.wall_time ? data.wall_time * 1000 : undefined, where: frameWhere(data), text: frameText(data), bytes: data.opcode === 2 && typeof data.payload === 'string' ? Buffer.from(data.payload, 'base64') : undefined, url: data.url || '', refEventId: ref });
  else if (type === 'main-world-hook-event' && data.hook_event_name === 'sendBeacon-attempt' && data.url) found = watch.outgoing({ tabId, where: 'in a beacon address', text: data.url, url: data.url, refEventId: ref });
  // WebRTC ICE servers a script gave to RTCPeerConnection (stun:, turn:): their host names are checked like DNS hints (no request is made for them)
  else if (type === 'main-world-hook-event' && data.hook_event_name === 'webrtc-peer-connection' && data.hook_data && Array.isArray(data.hook_data.ice_servers)) { for (const sv of data.hook_data.ice_servers.slice(0, 8)) for (const iu of [].concat(sv && sv.urls || []).slice(0, 8)) { const mm = /^(stuns?|turns?):([^:?/;\s]+)/i.exec(String(iu)); if (mm) found = found.concat(watch.addressMatch({ tabId, url: 'https://' + mm[2] + '/', refEventId: ref, ice: mm[1] })); } }
  for (const f of found) record(secretEventType(f), f);
}
// values scripts wrote to cookies and storage (app/value-watch.js): link the journal event of each write, and check each payload
// a stored value that is one typed into a sensitive field: the finding keeps no hash of it
function noTypedHash(f) { try { if (f && f.value_sha256 && rec.secretWatch && rec.secretWatch.holdsHashOf('sha16', String(f.value_sha256).slice(0, 16))) { f = { ...f, value_sha256: undefined, value_hash_withheld: 'the stored value is one typed into a sensitive field: its length only' }; } } catch (_) { /* as found */ } return f; }
function watchStoredValues(type, data, saved) {
  const vw = rec.valueWatch; const ref = saved && saved.event_id; const tabId = data.tab_id;
  if (type === 'main-world-hook-event' && data.hook_data && ref) { const d = data.hook_data; const vh = d.value_hash || (rec.withheldWriteHashes && rec.withheldWriteHashes.get(d)) || undefined; if (data.hook_event_name === 'storage-write' && d.action === 'set') vw.linkEvent(tabId, 'storage', d.store, d.key, vh, ref); else if (data.hook_event_name === 'cookie-write') vw.linkEvent(tabId, 'cookie', 'document.cookie', d.name, vh, ref); return; }
  let found = [];
  if (type === 'resource-hint' && data.url) { for (const p of payloadsOf(type, data, ref)) found = found.concat(vw.outgoing(p)); }
  else if (type === 'network-request') { const u = String(data.url || ''); const q = u.indexOf('?'); if (q >= 0 && /^(https?|wss?):/i.test(u)) found = found.concat(vw.outgoing({ tabId, where: 'in the address', text: u.slice(q), url: u, refEventId: ref })); if (data.post_data) found = found.concat(vw.outgoing({ tabId, where: 'in the body', text: data.post_data, url: u, refEventId: ref })); for (const [where, text] of headerPayloads(data.request_headers)) if (!/ Referer request header$/i.test(where)) found = found.concat(vw.outgoing({ tabId, where, text, url: u, refEventId: ref })); }
  else if (type === 'websocket-frame-sent' && data.payload) found = vw.outgoing({ tabId, where: frameWhere(data), text: frameText(data), url: data.url || '', refEventId: ref });
  else if (type === 'websocket-open' && data.url) { const u = String(data.url); const q = u.indexOf('?'); if (q >= 0) found = vw.outgoing({ tabId, where: 'in the address of a WebSocket', text: u.slice(q), url: u, refEventId: ref }); }
  else if (type === 'main-world-hook-event' && data.hook_event_name === 'sendBeacon-attempt' && data.url) found = vw.outgoing({ tabId, where: 'in a beacon address', text: data.url, url: data.url, refEventId: ref });
  else if ((type === 'network-body-decoded' || type === 'websocket-frame-decoded') && data.decoded && typeof data.decoded_text === 'string') found = vw.outgoing({ tabId, where: decodedWhereOf(data), text: decodedTextOf(data), url: data.url || '', refEventId: ref });
  for (const f of found) record('stored-value-sent', noTypedHash(f));
}
// the payloads an event carries out of the page, in the form the watches take
// a binary socket frame (opcode 2) arrives from DevTools as base64: matchers read the bytes it carried (lib/case-model.js frameText)
const { frameText, frameWhere, headerPayloads, inputKind } = require('../lib/case-model');
// the address of each request, for its Cookie header (Network.requestWillBeSentExtraInfo carries no address); bounded
const requestUrls = new Map(); function rememberRequestUrl(d, u) { if (!d.request_id) return; requestUrls.set(`${d.tab_id}|${d.request_id}`, u); if (requestUrls.size > 5000) requestUrls.delete(requestUrls.keys().next().value); }
function payloadsOf(type, data, ref) {
  const tabId = data.tab_id; const out = [];
  if (type === 'network-request') { const u = String(data.url || ''); if (/^(https?|wss?):/i.test(u)) out.push({ tabId, where: 'in the address', text: u, url: u, refEventId: ref, initiator: data.initiator }); if (data.post_data) out.push({ tabId, where: 'in the body', text: data.post_data, url: u, refEventId: ref, initiator: data.initiator }); }
  else if (type === 'resource-hint' && data.url) { let h = ''; try { h = new URL(String(data.url)).hostname; } catch (_) { /* not an address */ } if (h) out.push({ tabId, where: `in the host name of a ${data.rel || 'dns-prefetch'} hint`, text: h, url: String(data.url), refEventId: ref, hint: String(data.rel || 'dns-prefetch') }); }
  else if (type === 'websocket-frame-sent' && data.payload) out.push({ tabId, where: frameWhere(data), text: frameText(data), url: data.url || '', refEventId: ref });
  else if (type === 'websocket-open' && data.url && /^wss?:/i.test(String(data.url))) out.push({ tabId, where: 'in the address of a WebSocket', text: String(data.url), url: String(data.url), refEventId: ref, initiator: data.initiator });
  else if (type === 'main-world-hook-event' && data.hook_event_name === 'sendBeacon-attempt' && data.url) out.push({ tabId, where: 'in a beacon address', text: data.url, url: data.url, refEventId: ref });
  else if ((type === 'network-body-decoded' || type === 'websocket-frame-decoded') && data.decoded && typeof data.decoded_text === 'string') out.push({ tabId, where: decodedWhereOf(data), text: decodedTextOf(data), url: data.url || '', refEventId: ref });
  return out;
}
// clipboard text a page read (app/clipboard-watch.js): link the read event, and check each payload
function watchClipboard(type, data, saved) {
  const cw = rec.clipWatch; const ref = saved && saved.event_id;
  if (type === 'clipboard-read-result') { if (ref && data.content_hash) cw.linkEvent(data.tab_id, data.content_hash, ref); else if (ref && data.content_hash_withheld && typeof data.content_length === 'number') cw.linkEventByLength(data.tab_id, data.content_length, ref); return; }
  for (const p of payloadsOf(type, data, ref)) for (const f of cw.outgoing(p)) record('clipboard-text-sent', f);
}
function safeContentsUrl(contents) { try { return contents && !contents.isDestroyed() ? contents.getURL() : ''; } catch (_) { return ''; } }
function nextActionId() { rec.actionSequence += 1; return `ACT-${String(rec.actionSequence).padStart(5, '0')}`; }
function getCase() { return rec.activeCase; }
function resolveContents(webContentsId) { return rec.registry ? rec.registry.resolveContents(webContentsId) : { tab_id: 'unknown', window_id: null, state: 'unknown' }; }
function windowForContents(contents) { const win = BrowserWindow.fromWebContents(contents); for (const entry of rec.windows.values()) if (entry.browserWindow === win) return entry; return null; }
function hostWindowForTab(tabId) { const tab = rec.tabs.get(tabId); return tab ? rec.windows.get(tab.windowId) : null; }
async function capturePageWithTimeout(contents, timeoutMs = 4000) { let timeout; try { return await Promise.race([contents.capturePage(), new Promise((resolve) => { timeout = setTimeout(() => resolve(null), timeoutMs); })]); } finally { clearTimeout(timeout); } }
/**
 * Stall record. A one-second timer that fires late shows that the recorder's main process did not run in between. The interval is
 * journaled as observed, with the CPU time the process used meanwhile. A cause is named only when Windows itself reports one (sleep).
 */
const STALL_MS = Number(process.env.FWR_STALL_MS || 4000);
function startStallWatch() {
  let sleep = null;
  try { const { powerMonitor } = require('electron'); powerMonitor.on('suspend', () => { sleep = { suspended_utc: new Date().toISOString() }; }); powerMonitor.on('resume', () => { if (sleep) sleep.resumed_utc = new Date().toISOString(); }); } catch (_) { /* no power events on this system */ }
  let last = Date.now(); let lastCpu = process.cpuUsage();
  const timer = setInterval(() => {
    const now = Date.now(); const used = process.cpuUsage(lastCpu); const late = now - last - 1000;
    if (late >= STALL_MS && rec.activeCase) {
      const fromUtc = new Date(last + 1000).toISOString(); const toUtc = new Date(now).toISOString(); const cpuMs = Math.round((used.user + used.system) / 1000);
      const slept = sleep && sleep.resumed_utc ? sleep : null;
      record('recording-stalled', { from_utc: fromUtc, to_utc: toUtc, stalled_ms: late, main_process_cpu_ms: cpuMs, os_reported_sleep: slept || undefined,
        note: slept ? 'Windows reported that the computer slept and resumed in this interval. The recorder did not run meanwhile; anything the pages did then may be missing from the journal.'
          : `The recorder's main process did not run for ${Math.round(late / 1000)} s and used ${cpuMs} ms of CPU in that time. Windows reported no sleep. Anything the pages did then may be missing from the journal.` });
      for (const id of rec.windows.keys()) sendToUi(id, 'recording-stalled', { from_utc: fromUtc, to_utc: toUtc, stalled_ms: late, os_sleep: Boolean(slept) });
    }
    if (sleep && sleep.resumed_utc) sleep = null;
    last = now; lastCpu = process.cpuUsage();
  }, 1000);
  timer.unref?.();
}
function sendToUi(windowId, channel, payload) { const entry = rec.windows.get(windowId); try { entry?.browserWindow?.webContents?.send(channel, payload); } catch (_) { /* window gone */ } }
function broadcast(channel, payload) { for (const entry of rec.windows.values()) { try { entry.browserWindow.webContents.send(channel, payload); } catch (_) { /* ignore */ } } }

// The folder cases are written to. FWR_CASE_ROOT (tests, scripted runs) wins; otherwise it is the folder the user chose, remembered in the app's settings.
// Nothing is assumed: until a folder is chosen this returns null and no case can start.
function settingsPath() { return path.join(app.getPath('userData'), 'settings.json'); }
function readSettings() { try { const s = JSON.parse(fs.readFileSync(settingsPath(), 'utf8')); return s && typeof s === 'object' ? s : {}; } catch (_) { return {}; } }
function writeSettings(patch) { try { const next = { ...readSettings(), ...patch }; fs.mkdirSync(path.dirname(settingsPath()), { recursive: true }); fs.writeFileSync(settingsPath(), JSON.stringify(next, null, 2), { mode: 0o600 }); } catch (_) { /* the choice then lasts for this run only */ } }
function useCaptureRoot(root) { fs.mkdirSync(root, { recursive: true, mode: 0o700 }); try { fs.chmodSync(root, 0o700); } catch (_) { /* non-POSIX */ } return root; }
function resolveCaptureRoot() {
  const fromEnv = process.env.FWR_CASE_ROOT;
  if (fromEnv) return useCaptureRoot(path.resolve(fromEnv));
  const saved = readSettings().caseRoot;
  if (typeof saved === 'string' && saved && path.isAbsolute(saved)) { try { return useCaptureRoot(saved); } catch (_) { return null; /* the drive or folder is gone: ask again */ } }
  return null;
}

// ---------------------------------------------------------------------------
// Windows
// ---------------------------------------------------------------------------
function createRecorderWindow({ kind = 'main', popupId = null, openerTabId = null, url = '', title = '' } = {}) {
  rec.windowSequence += 1;
  const windowId = kind === 'main' ? 'WIN-main' : `WIN-popup-${String(rec.windowSequence).padStart(3, '0')}`;
  // Fit the work area of the display under the cursor: a fixed 1500x980 window ran off smaller or scaled screens,
  // hiding the header actions, the evidence panel and the bottom of every recorded page.
  const { screen: electronScreen, nativeTheme } = require('electron');
  const area = electronScreen.getDisplayNearestPoint(electronScreen.getCursorScreenPoint()).workArea;
  const want = kind === 'main' ? { w: 1500, h: 980 } : { w: 1100, h: 760 };
  const width = Math.max(760, Math.min(want.w, area.width - 24)); const height = Math.max(520, Math.min(want.h, area.height - 24));
  const browserWindow = new BrowserWindow({
    width, height, x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2), minWidth: 760, minHeight: 520, backgroundColor: nativeTheme.shouldUseDarkColors ? '#121814' : '#e9efe2', title: title || (kind === 'main' ? 'Forensic Web Recorder' : 'Forensic Web Recorder — popup window'),
    show: true, autoHideMenuBar: true, icon: path.join(__dirname, '..', 'ui', 'assets', 'icon.png'),
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, webviewTag: true, spellcheck: false, sandbox: false, additionalArguments: [`--fwr-window-id=${windowId}`, `--fwr-window-kind=${kind}`, popupId ? `--fwr-popup-id=${popupId}` : '--fwr-popup-id=', openerTabId ? `--fwr-opener-tab=${openerTabId}` : '--fwr-opener-tab=']
    }
  });
  const entry = { windowId, browserWindow, kind, popupId, openerTabId, nativeWindowId: browserWindow.id };
  rec.windows.set(windowId, entry);
  if (kind === 'main') rec.mainWindow = browserWindow;
  if (kind === 'main') browserWindow.maximize(); // the recorder is the analyst's whole screen while a case runs
  // The recorder window never leaves its own page. Reloading that same page is allowed: "New case" starts afresh that way.
  browserWindow.webContents.on('will-navigate', (event, legacyUrl) => {
    const target = String((event && event.url) || legacyUrl || '').split('#')[0]; const current = String(browserWindow.webContents.getURL() || '').split('#')[0];
    if (target && target === current && target.split('?')[0] === require('node:url').pathToFileURL(UI_INDEX).href) return;
    event.preventDefault();
  });
  browserWindow.webContents.on('will-redirect', (event) => event.preventDefault());
  browserWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  browserWindow.loadFile(UI_INDEX, { query: { window: windowId, kind, popup: popupId || '', opener: openerTabId || '', url } });
  browserWindow.on('close', (event) => { if (rec.finishing && kind === 'main') { event.preventDefault(); dialog.showMessageBox(browserWindow, { type: 'info', icon: path.join(__dirname, '..', 'ui', 'assets', 'icon.png'), buttons: ['OK'], title: 'Finalizing', message: 'The case is being sealed.', detail: 'The window closes automatically once the manifest, video tracks and package are written. Closing now would leave the case unsealed.' }).catch(() => {}); return; } if (kind === 'main' && rec.activeCase && !rec.finishing) { const choice = dialog.showMessageBoxSync(browserWindow, { type: 'warning', buttons: ['Cancel', 'Finish and seal case', 'Quit without sealing'], defaultId: 1, cancelId: 0, title: 'A case is still recording', message: 'The active case has not been sealed.', detail: 'Finish writes the manifest, video tracks and verifier seal. Quitting leaves the case unsealed and recoverable; it will be reported as incomplete.' }); if (choice === 0) { event.preventDefault(); return; } if (choice === 1) { event.preventDefault(); browserWindow.webContents.send('request-finish', { reason: 'window-close' }); return; } record('app-shutdown-unsealed', { reason: 'main-window-closed-by-analyst', open_tabs: rec.tabs.size }); } });
  browserWindow.on('closed', () => { onWindowClosed(windowId, 'closed'); });
  browserWindow.on('resize', () => { const [w, hgt] = browserWindow.getContentSize(); record('window-resized', { window_id: windowId, width: w, height: hgt }); });
  browserWindow.on('minimize', () => record('window-minimized', { window_id: windowId }));
  browserWindow.on('restore', () => record('window-restored', { window_id: windowId }));
  browserWindow.on('blur', () => record('window-blur', { window_id: windowId }));
  browserWindow.on('focus', () => record('window-focus', { window_id: windowId }));
  if (rec.activeCase) registerWindowWithCase(entry);
  return entry;
}

function registerWindowWithCase(entry) {
  if (!rec.registry || rec.registry.getWindow(entry.windowId)) return;
  const [width, height] = entry.browserWindow.getContentSize();
  rec.registry.registerWindow({ windowId: entry.windowId, nativeWindowId: entry.nativeWindowId, webContentsId: entry.browserWindow.webContents.id, kind: entry.kind, openerTabId: entry.openerTabId, popupId: entry.popupId, title: entry.browserWindow.getTitle() });
  record('window-registered', { window_id: entry.windowId, window_kind: entry.kind, native_window_id: entry.nativeWindowId, popup_id: entry.popupId || undefined, opener_tab_id: entry.openerTabId || undefined, width, height, title: entry.browserWindow.getTitle() });
  rec.video?.startWindow({ windowId: entry.windowId, browserWindow: entry.browserWindow, kind: entry.kind, label: entry.kind === 'main' ? 'Forensic Web Recorder' : `Popup ${entry.popupId || ''}` }).catch((error) => record('video-capture-error', { window_id: entry.windowId, message: error.message }));
}

async function onWindowClosed(windowId, reason) {
  const entry = rec.windows.get(windowId);
  if (!entry) return;
  rec.windows.delete(windowId);
  if (entry.kind === 'main') rec.mainWindow = null;
  if (rec.activeCase && !rec.finishing) {
    for (const tab of [...rec.tabs.values()].filter((t) => t.windowId === windowId)) closeTab(tab.tabId, `window-${reason}`);
    const closed = rec.registry?.closeWindow(windowId, reason);
    record('window-closed', { window_id: windowId, window_kind: entry.kind, reason, tabs_closed: closed?.tabs?.length || 0 });
    if (rec.video) { const stop = rec.video.stopWindow(windowId, 'window-closed', { caseManager: rec.activeCase, deadlineMs: 15000 }).then((track) => { if (track) rec.closedTracks.push(track); }).catch((error) => record('video-capture-error', { window_id: windowId, message: error.message })); rec.pendingVideoStops.add(stop); stop.finally(() => rec.pendingVideoStops.delete(stop)); await stop; }
  }
}

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------
async function captureScreenshot(tabId, reason = 'manual', force = false) {
  if (rec.leavingAtFinish && reason !== 'finish') return null; // the blank page a tab is taken to at finish gets no picture
  if (!rec.activeCase) return null;
  const tab = rec.tabs.get(tabId); const contents = tab?.contents;
  if (!contents || contents.isDestroyed()) return null;
  const last = rec.screenshotCooldown.get(tabId) || 0;
  if (!force && Date.now() - last < 700) return null;
  rec.screenshotCooldown.set(tabId, Date.now());
  let image = null;
  try { image = await capturePageWithTimeout(contents); } catch (error) { record('screenshot-error', { tab_id: tabId, window_id: tab.windowId, page_url: safeContentsUrl(contents), reason, message: error.message }); rec.health.increment('screenshots', 'errors'); return null; }
  if (!image || image.isEmpty()) { record('screenshot-unavailable', { tab_id: tabId, window_id: tab.windowId, page_url: safeContentsUrl(contents), reason, timeout_ms: 4000 }); rec.health.increment('screenshots', 'unavailable'); return null; }
  if (!rec.activeCase || rec.activeCase.journalFd === null) return null;
  const artifact = rec.activeCase.addArtifact({ kind: 'screenshot', name: `${safeName(reason)}-${Date.now()}.png`, data: image.toPNG(), mime: 'image/png', metadata: { tab_id: tabId, window_id: tab.windowId, page_url: safeContentsUrl(contents), reason } });
  rec.health.increment('screenshots', 'captured');
  record('screenshot', { tab_id: tabId, window_id: tab.windowId, page_url: safeContentsUrl(contents), reason, artifact_id: artifact.artifact_id, sha256: artifact.sha256, size: artifact.size, scope: 'tab-viewport' });
  return artifact;
}

// The recorder reads the page's HTML from its own isolated world: the page's getters do not run, so they cannot change what is saved and the read is not recorded as the page's.
const DOM_READ_WORLD = 1123;
/** The host's offset from UTC right now, as +HH:MM (recorded at case start; a later change of zone or daylight saving is not reflected). */
function utcOffsetNow() { const m = -new Date().getTimezoneOffset(); const a = Math.abs(m); return (m >= 0 ? '+' : '-') + String(Math.floor(a / 60)).padStart(2, '0') + ':' + String(a % 60).padStart(2, '0'); }
// A DOM snapshot and a picture of a page in between its loads, asked for by an in-page navigation or by the first input
// into a sensitive field of a page. Taken `wait` ms after the first request and never sooner than the tab's gap after its last
// snapshot (3 s; doubled, up to a minute, each time a snapshot comes out the same as the one before, and back to 3 s when it
// differs), so a page that rewrites its address many times a second costs one snapshot, and the last state is still taken.
// A page that changes what it shows by itself (a second step put on the screen by a script that polls, a timer, a message
// from a server) makes no load, no in-page navigation and no action, so nothing above asks for a snapshot: what it showed in between
// was in no snapshot, and when it was gone again by finish the case had no copy of it. The page preload now counts the text and the
// text-entry fields a page adds (dom-mutation-summary: added_text_chars, added_fields; counts only). 300 characters of added text or
// one added field in a window, on a page that has loaded (or has been loading for ten seconds after its document was parsed: a hanging resource keeps a page loading for ever), asks for a snapshot with the reason page-changed. So that a page which
// keeps changing (a ticker, rotating panels) does not fill the case: the first two are taken at once, the next no sooner than 8 s after,
// then 16 s, doubling up to five minutes; a trusted click, key or input on the tab, or a navigation, starts that over; twenty per page
// load at most, said once when reached. A snapshot that comes out the same as the one before is not kept, as for the other reasons.
const CHANGE_GAP_MS = 8000; const CHANGE_GAP_MAX_MS = 300000; const CHANGE_SNAPS = 20; const CHANGE_TEXT_CHARS = 300;
function changedSoon(tab, tabId) {
  if (!tab || !rec.activeCase || rec.leavingAtFinish || !tab.contents || tab.contents.isDestroyed()) return;
  let loading = false; try { loading = tab.contents.isLoading(); } catch (_) { loading = false; } if (loading && !tab.longLoading) return; // the load's own snapshot follows; a load that has gone on for ten seconds after the document was parsed is not waited for
  if ((tab.changedSnaps || 0) >= CHANGE_SNAPS) { if (!tab.changedSnapsSaid) { tab.changedSnapsSaid = true; try { record('dom-snapshot-limit', { tab_id: tabId, limit: CHANGE_SNAPS, reason: 'page-changed', note: 'Twenty DOM snapshots of this page were taken because it changed what it shows by itself; no more are taken for that reason until the tab loads another page. Snapshots at loads, in-page navigations, actions and finish go on.' }); } catch (_) { /* case closed */ } } return; }
  const streak = tab.changeStreak || 0; const gap = streak < 2 ? 0 : Math.min(CHANGE_GAP_MAX_MS, CHANGE_GAP_MS * Math.pow(2, Math.min(10, streak - 2))); const wait = (tab.lastChangedSnapAt || 0) + gap - Date.now();
  if (wait > 0) { if (!tab.changeTimer) { tab.changeTimer = setTimeout(() => { tab.changeTimer = null; changedSoon(tab, tabId); }, wait); if (tab.changeTimer.unref) tab.changeTimer.unref(); } return; }
  snapshotSoon(tab, tabId, 'page-changed', 1500);
}
function snapshotSoon(tab, tabId, reason, wait) {
  if (!tab || !rec.activeCase || rec.leavingAtFinish) return;
  // After a click, a submit, a paste, a drop, a chosen file or a clipboard write by the page (what the page shows next: a lure's instructions appear at a click). Sixty per tab at most, said once when reached.
  if (/^after-/.test(reason) && (tab.afterSnaps || 0) >= 60) { if (!tab.afterSnapsSaid) { tab.afterSnapsSaid = true; try { record('dom-snapshot-limit', { tab_id: tabId, limit: 60, note: 'Sixty DOM snapshots of this tab were taken after clicks and other actions; no more are taken for that reason. Snapshots at loads, in-page navigations and finish go on, and a picture is still taken at each action.' }); } catch (_) { /* case closed */ } } return; }
  const rank = (r) => (r === 'sensitive-field-input' ? 3 : r === 'after-clipboard-write' ? 2 : /^after-/.test(r) || r === 'page-changed' ? 0 : 1); /* Asked while a snapshot is being taken (its time is not known until it is saved, so the spacing below would not hold): asked again when that one is done */ if (tab.snapBusy) { if (!tab.snapAgain || rank(reason) > rank(tab.snapAgain.reason)) tab.snapAgain = { reason, wait }; return; } if (!tab.snapWanted || rank(reason) > rank(tab.snapWanted)) tab.snapWanted = reason; if (tab.snapTimer) return;
  const since = Date.now() - (tab.lastSnapAt || 0); const delay = Math.max(wait, (tab.snapGap || 3000) - since);
  tab.snapTimer = setTimeout(async () => { tab.snapTimer = null; const why = tab.snapWanted || reason; tab.snapWanted = null; tab.snapBusy = true; try { if (!rec.activeCase || rec.tabs.get(tabId) !== tab || !tab.contents || tab.contents.isDestroyed()) return; const before = tab.lastSnapSha; const artifact = await captureDom(tabId, why, { skipIfSame: true }); if (artifact) tab.snapGap = artifact.sha256 === before ? (why === 'lure-text-shown' ? (tab.snapGap || 3000) : Math.min(60000, (tab.snapGap || 3000) * 2)) : 3000; /* A lure-shown snapshot that comes out the same (the wording was there at load) does not lengthen the spacing, which would push back the snapshot after the click that shows the next step */ if (artifact && !artifact.same) { if (why === 'page-changed') { tab.changedSnaps = (tab.changedSnaps || 0) + 1; tab.lastChangedSnapAt = Date.now(); tab.changeStreak = (tab.changeStreak || 0) + 1; } if (/^after-/.test(why)) tab.afterSnaps = (tab.afterSnaps || 0) + 1; if (!/^after-/.test(why)) await captureScreenshot(tabId, why); /* a click has its own picture already */ } } catch (error) { try { record('page-load-capture-error', { tab_id: tabId, message: error.message }); } catch (_) { /* case closed */ } } finally { tab.snapBusy = false; const again = tab.snapAgain; tab.snapAgain = null; if (again) { if (again.reason === 'page-changed') changedSoon(tab, tabId); else snapshotSoon(tab, tabId, again.reason, again.wait); } } }, delay);
  if (tab.snapTimer.unref) tab.snapTimer.unref();
}
async function captureDom(tabId, reason = 'navigation', opts = null) {
  if (rec.leavingAtFinish && reason !== 'finish') return null; // nor a DOM snapshot
  if (!rec.activeCase) return null;
  const tab = rec.tabs.get(tabId); const contents = tab?.contents;
  if (!contents || contents.isDestroyed()) return null;
  // Two ways to read the page's HTML, neither running page script: the recorder's isolated world (Electron holds it until the page
  // stops loading: "code execution will be suspended until web page stop loading"), and DevTools (DOM.getOuterHTML, serialised by
  // the browser's DOM agent, not held). A page still loading is read through DevTools; otherwise the isolated world first, then
  // DevTools when it does not answer. The final snapshot waits longer (12 s in all). The artifact says which way it was read.
  const viaDevtools = async (ms) => { try { if (!contents.debugger || !contents.debugger.isAttached()) return null; let t; const timer = new Promise((resolve) => { t = setTimeout(() => resolve(null), ms); });
    const run = (async () => { const doc = await contents.debugger.sendCommand('DOM.getDocument', { depth: 1 }); const root = doc && doc.root; const html = (root && root.children || []).find((n) => n.nodeName === 'HTML') || root; if (!html) return null; let out = null; try { out = await contents.debugger.sendCommand('DOM.getOuterHTML', { nodeId: html.nodeId, includeShadowDOM: true }); } catch (_) { out = await contents.debugger.sendCommand('DOM.getOuterHTML', { nodeId: html.nodeId }); } return out && typeof out.outerHTML === 'string' ? out.outerHTML.slice(0, 12000000) : null; })().catch(() => null);
    return await Promise.race([run, timer]).finally(() => clearTimeout(t)); } catch (_) { return null; } };
  const total = reason === 'finish' ? 12000 : 4000; let readVia = null; let dom = null; const loading = (() => { try { return contents.isLoading(); } catch (_) { return false; } })();
  if (loading) { dom = await viaDevtools(total); if (dom !== null) readVia = 'devtools-dom (the page was still loading)'; }
  /* OuterHTML leaves out shadow roots, open or closed, and a kit can draw its check box in one (in five of thirteen saved real ClickFix cases the instructions shown were in no snapshot). DevTools reads them (includeShadowDOM), written as <template shadowrootmode> elements, so a loaded page is read through DevTools first, and through the isolated world only when DevTools does not answer */
  if (dom === null && !loading) { dom = await viaDevtools(reason === 'finish' ? 8000 : 4000); if (dom !== null) readVia = 'devtools-dom (shadow roots included)'; }
  if (dom === null && !loading) {
    const read = contents.executeJavaScriptInIsolatedWorld(DOM_READ_WORLD, [{ code: '(()=>{try{return document.documentElement ? document.documentElement.outerHTML.slice(0, 12000000) : ""}catch(e){return ""}})()' }]).catch(() => '');
    let t; dom = await Promise.race([read, new Promise((resolve) => { t = setTimeout(() => resolve(null), reason === 'finish' ? 8000 : 4000); })]).finally(() => clearTimeout(t)); if (dom !== null) readVia = 'isolated-world (the DevTools read did not answer; shadow roots not included)'; }
  if (dom === null) { record('dom-snapshot-unavailable', { tab_id: tabId, window_id: tab.windowId, page_url: safeContentsUrl(contents), reason, timeout_ms: total, page_loading: loading, note: loading ? `the page was still loading and the DevTools DOM read did not answer within ${total / 1000} s` : `neither the isolated-world read nor the DevTools DOM read answered within ${total / 1000} s` }); rec.health.increment('dom-snapshots', 'timeouts'); return null; }
  if (!dom || !rec.activeCase || rec.activeCase.journalFd === null) { rec.health?.increment('dom-snapshots', 'unavailable'); return null; }
  // The value attribute of a sensitive text-entry input is emptied in the saved copy (app/snapshot-scrub.js): frameworks keep it in
  // step with what is typed, and the case keeps a sensitive field's value out of the journal; the snapshot says how many were emptied
  let withheld = 0; let typedWithheld = 0; try { const sc = scrubSensitiveValues(dom, rec.secretWatch ? rec.secretWatch.sensitiveValues(tabId) : []); dom = sc.html; withheld = sc.withheld; typedWithheld = sc.typed_withheld; } catch (_) { /* the snapshot as read */ }
  // A snapshot asked for by an in-page navigation, a click or the first input into a sensitive field is not written when the page reads the same as in the tab's last snapshot (no file, no event): the last one already is that page
  if (opts && opts.skipIfSame && tab.lastSnapSha) { let same = false; try { same = require('node:crypto').createHash('sha256').update(Buffer.from(String(dom))).digest('hex') === tab.lastSnapSha; } catch (_) { same = false; } if (same) { tab.lastSnapAt = Date.now(); rec.health.increment('dom-snapshots', 'unchanged-not-written'); return { same: true, sha256: tab.lastSnapSha }; } }
  const artifact = rec.activeCase.addTextArtifact({ kind: 'dom', name: `${safeName(reason)}-${Date.now()}.html`, data: dom, mime: 'text/html', metadata: { tab_id: tabId, window_id: tab.windowId, page_url: safeContentsUrl(contents), reason, read_via: readVia, sensitive_values_withheld: withheld || undefined, typed_values_withheld: typedWithheld || undefined } });
  rec.health.increment('dom-snapshots', 'captured'); tab.lastSnapAt = Date.now(); tab.lastSnapSha = artifact.sha256;
  record('dom-snapshot', { tab_id: tabId, window_id: tab.windowId, page_url: safeContentsUrl(contents), reason, artifact_id: artifact.artifact_id, sha256: artifact.sha256, size: artifact.size, sensitive_values_withheld: withheld || undefined, typed_values_withheld: typedWithheld || undefined, note: withheld || typedWithheld ? 'emptied in this copy: ' + [withheld ? 'the value attribute of ' + withheld + ' text-entry input(s) that the sensitive-field rule matches (by type, name, id, autocomplete, label or placeholder)' : '', typedWithheld ? typedWithheld + ' other attribute(s) holding, whole, a value typed into a sensitive field' : ''].filter(Boolean).join('; ') + '. The page itself was not changed' : undefined });
  // Run-dialog or terminal instructions in the snapshot's markup (script code, or element text shown or hidden): what a ClickFix kit has loaded before it shows anything
  try { const seenMarkup = tab.markupLureSeen || (tab.markupLureSeen = new Set()); for (const f of require('../lib/lure-patterns').scanMarkupForInstructions(dom)) { const k = f.where + '|' + f.text; if (seenMarkup.has(k) || seenMarkup.size >= 20) continue; seenMarkup.add(k); try { if (tab.instrumentation && tab.instrumentation.watchRunTimeCode) tab.instrumentation.watchRunTimeCode('ClickFix steps were found in the page\u2019s markup'); } catch (_) { /* derived */ } record('lure-text-in-markup', { tab_id: tabId, window_id: tab.windowId, page_url: safeContentsUrl(contents), where: f.where, families: [f.family], matches: [{ family: f.family, text: f.text }], clipboard_write_in_same_script: f.clipboard_write, script_chars: f.script_chars, snapshot_reason: reason, snapshot_artifact_id: artifact.artifact_id, note: 'Found in the HTML of the DOM snapshot named here (' + (f.where === 'script code' ? 'inside a script element' : 'in the text of its elements, shown or hidden') + '). Whether these words were on screen is not said by this event: lure-text-detected is the record of displayed text.' }); } } catch (_) { /* derived; the snapshot above is the record */ }
  // A file the page links to download (an executable, script or archive extension), on another host or with the download attribute, and a password the page shows with it. Derived from the snapshot; one event for a link on a tab, 20 a tab at most.
  try { const seenDl = tab.markupDownloadSeen || (tab.markupDownloadSeen = new Set()); const pageNow = safeContentsUrl(contents); for (const f of require('../lib/lure-patterns').scanMarkupForDownloadLinks(dom, pageNow)) { if (!(f.other_host || f.download_attribute) || seenDl.has(f.href) || seenDl.size >= 20) continue; seenDl.add(f.href); record('download-link-in-markup', { tab_id: tabId, window_id: tab.windowId, page_url: pageNow, ...f, snapshot_reason: reason, snapshot_artifact_id: artifact.artifact_id, derived: true, note: 'A link found in the HTML of the DOM snapshot named here. It was not pressed by the recorder; whether it was on screen is not said by this event.' }); } } catch (_) { /* derived; the snapshot above is the record */ }
  // Words broken up in the markup (empty elements or hidden pieces of text inside words), once per page and kind
  try { const bw = require('../lib/lure-patterns').scanMarkupForBrokenWords(dom); if (bw) { const seenBw = tab.brokenWordsSeen || (tab.brokenWordsSeen = new Set()); const pageBw = safeContentsUrl(contents); const keyBw = bw.kind + '|' + String(pageBw).split(/[?#]/)[0]; if (!seenBw.has(keyBw) && seenBw.size < 5) { seenBw.add(keyBw); record('words-broken-in-markup', { tab_id: tabId, window_id: tab.windowId, page_url: pageBw, ...bw, snapshot_reason: reason, snapshot_artifact_id: artifact.artifact_id, derived: true, note: 'Read from the HTML of the DOM snapshot named here. Whether the page shows this text is not said by this event.' }); } } } catch (_) { /* derived; the snapshot above is the record */ }
  if (rec.pageTextWatch) { try { for (const f of rec.pageTextWatch.noteSnapshot({ tabId, html: dom, reason, artifactId: artifact.artifact_id, pageUrl: safeContentsUrl(contents) })) record(pageTextType(f), f); } catch (_) { /* derived; the snapshot above is the record */ } }
  return artifact;
}

function popupLoadOptions(popup) { const options = {}; if (popup.referrer_url) options.httpReferrer = popup.referrer_url; if (popup.postBody?.data?.length) { options.postData = popup.postBody.data; const contentType = popup.postBody.contentType === 'multipart/form-data' && popup.postBody.boundary ? `multipart/form-data; boundary=${popup.postBody.boundary}` : popup.postBody.contentType; if (contentType) options.extraHeaders = `Content-Type: ${contentType}\r\n`; } return options; }
/** The identity presented to pages: the chosen profile, or the machine itself while a bot gate is being passed. */
function nativeIdentity() { return { native: rec.nativeSurface || null, id: 'native-chromium', label: 'This machine\u2019s Chromium (no emulation)', userAgent: '', platform: process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux', locale: app.getLocale() || 'en-US', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', viewport: rec.profile?.viewport, fidelity: 'native' }; }
async function switchIdentity(target, reason, { reloadTabId = null } = {}) {
  if (!rec.activeCase) return;
  const prof = target === 'native' ? nativeIdentity() : rec.profile; const { acceptLanguageFor } = require('./cdp-instrumentation');
  const ua = prof.userAgent || app.userAgentFallback; const lang = prof.userAgent ? acceptLanguageFor(prof.locale) : (app.getPreferredSystemLanguages?.() || [app.getLocale() || 'en-US']).join(',');
  try { rec.caseSession?.setUserAgent(ua, lang); } catch (_) { /* session may be gone */ }
  // Not webContents.setUserAgent(): on a live webview guest mid-navigation it crashes Electron (SIGSEGV); the session UA and the per-target CDP override already cover the tab.
  for (const tab of rec.tabs.values()) { try { await tab.instrumentation?.setProfile?.(prof); } catch (_) { /* detached */ } }
  // A gate page first loaded under another identity has cookies minted for that identity (site and challenge provider); the reload must arrive as a fresh visitor, and the journal says which cookies went.
  let cleared = [];
  if (target === 'native' && reloadTabId && rec.caseSession) {
    try {
      const page = rec.identity.gate?.page_url || ''; const site = (() => { try { return new URL(page).hostname; } catch (_) { return ''; } })();
      const all = await rec.caseSession.cookies.get({});
      const doomed = all.filter((c) => { const d = String(c.domain || '').replace(/^\./, ''); return (site && (d === site || site.endsWith('.' + d) || d.endsWith('.' + site))) || /cloudflare\.com$|hcaptcha\.com$|arkoselabs\.com$/.test(d); });
      for (const c of doomed) { const url = (c.secure ? 'https://' : 'http://') + String(c.domain || '').replace(/^\./, '') + (c.path || '/'); try { await rec.caseSession.cookies.remove(url, c.name); cleared.push({ name: c.name, domain: c.domain, path: c.path }); } catch (_) { /* keep going */ } }
    } catch (_) { /* cookie store unavailable */ }
  }
  rec.identity.presented = target; rec.identity.switches += 1;
  record('identity-switch', { presented: target, profile_id: prof.id, profile_label: prof.label, user_agent: ua, reason, reload_tab_id: reloadTabId || undefined, cookies_cleared: cleared.length ? cleared : undefined, note: target === 'native' ? 'the gate sees the machine as it is, as a fresh visitor; the chosen profile returns from the next navigation on' : 'the chosen profile is presented again' });
  rec.health.increment('popups', 'identity-switches');
  if (reloadTabId) { const tab = rec.tabs.get(reloadTabId); const gateUrl = rec.identity.gate?.page_url; if (tab && !tab.contents.isDestroyed()) { const here = safeContentsUrl(tab.contents); if (gateUrl && here !== gateUrl && ALLOWED_NAVIGATION.test(gateUrl)) tab.contents.loadURL(gateUrl).catch(() => {}); /* the page had already moved: go back to the gate as the machine itself */ else tab.contents.reload(); } }
}
function onBotGate(tabId, gate) {
  if (!rec.activeCase || !rec.policy?.gate_identity || rec.profile?.fidelity !== 'emulation' || rec.identity.presented === 'native') return;
  rec.identity.presented = 'native'; /* set before the asynchronous switch so a second gate request on the same page does not switch again */
  rec.identity.gate = { tab_id: tabId, page_url: gate.page_url, provider: gate.provider };
  record('bot-gate-detected', { tab_id: tabId, provider: gate.provider, url: String(gate.url || '').slice(0, 2000), page_url: gate.page_url, action: 'pass-as-native-and-reload' });
  switchIdentity('native', `bot gate (${gate.provider}) on ${gate.page_url}`, { reloadTabId: tabId }).catch(() => {});
}
function onNavigationRequested(tabId, nav) {
  if (!rec.activeCase || rec.identity.presented !== 'native' || !rec.identity.gate || rec.profile?.fidelity !== 'emulation') return;
  const same = (a, b) => { try { const x = new URL(a), y = new URL(b); return x.origin + x.pathname === y.origin + y.pathname; } catch (_) { return a === b; } };
  if (same(String(nav.url || ''), String(rec.identity.gate.page_url || ''))) return; // the reload of the gate page itself
  const gate = rec.identity.gate; rec.identity.gate = null; rec.identity.presented = 'chosen';
  switchIdentity('chosen', `leaving the gate page (${gate.provider}) for ${String(nav.url || '').slice(0, 200)}`).catch(() => {});
}
function requestPopup({ openerTabId, url, frameName, disposition, referrer, postBody, userGesture, triggerActionId, origin, sourceFrameId }) {
  const opener = rec.tabs.get(openerTabId);
  const targetUrl = String(url || 'about:blank');
  if (!ALLOWED_NAVIGATION.test(targetUrl)) { rec.health.increment('popups', 'blocked-scheme'); record('popup-blocked', { tab_id: openerTabId, window_id: opener?.windowId || null, opener_tab_id: openerTabId, popup_url: targetUrl.slice(0, 2000), disposition, frame_name: frameName, reason: 'scheme-not-allowed', allowed: 'http, https, about:blank', origin: origin || 'page' }); return null; }
  const now = Date.now(); const stamps = (rec.popupTimestamps.get(openerTabId) || []).filter((t) => now - t < POPUP_RATE.windowMs); stamps.push(now); rec.popupTimestamps.set(openerTabId, stamps);
  const caseStamps = (rec.popupTimestamps.get('*') || []).filter((t) => now - t < 60000); caseStamps.push(now); rec.popupTimestamps.set('*', caseStamps);
  if (origin !== 'recorder' && (caseStamps.length > 60 || rec.tabs.size >= 40)) { rec.health.increment('popups', 'rate-limited'); if (caseStamps.length === 61 || rec.tabs.size === 40) record('popup-rate-limited', { tab_id: openerTabId, opener_tab_id: openerTabId, popup_url: targetUrl.slice(0, 2000), disposition, reason: rec.tabs.size >= 40 ? 'live-tab-cap-40' : 'more-than-60-popups-per-minute-case-wide', note: 'further popups are counted in capture health but not materialised' }); return null; }
  if (origin !== 'recorder' && stamps.length > POPUP_RATE.max) { rec.health.increment('popups', 'rate-limited'); if (stamps.length === POPUP_RATE.max + 1) record('popup-rate-limited', { tab_id: openerTabId, window_id: opener?.windowId || null, opener_tab_id: openerTabId, popup_url: targetUrl.slice(0, 2000), disposition, reason: `more-than-${POPUP_RATE.max}-popups-in-${POPUP_RATE.windowMs}ms`, note: 'further popups from this tab are counted in capture health but not materialised' }); return null; }
  const popupWindows = [...rec.windows.values()].filter((w) => w.kind === 'popup').length;
  if (disposition === 'new-window' && popupWindows >= MAX_POPUP_WINDOWS && origin !== 'recorder') { rec.health.increment('popups', 'window-cap-routed-to-tab'); record('popup-window-cap', { tab_id: openerTabId, opener_tab_id: openerTabId, popup_url: targetUrl.slice(0, 2000), open_popup_windows: popupWindows, cap: MAX_POPUP_WINDOWS, routing: 'recorder-tab-instead-of-window' }); disposition = 'foreground-tab'; }
  const popup = rec.popups.request({ openerTabId, openerWindowId: opener?.windowId || null, sourceFrameId, url, frameName, disposition, referrer, postBody, userGesture, triggerActionId, origin });
  record('popup-request', { tab_id: openerTabId, window_id: popup.opener_window_id, popup_id: popup.popup_id, opener_tab_id: openerTabId, opener_window_id: popup.opener_window_id, opener_state: popup.opener_state, popup_url: popup.url, frame_name: popup.frame_name, disposition: popup.disposition, referrer: popup.referrer_url, referrer_policy: popup.referrer_policy, post_body_present: popup.post_body_present, post_body_size: popup.post_body_size, post_body_content_type: popup.post_body_content_type, user_gesture: popup.user_gesture, relation_confidence: popup.relation_confidence, trigger_action_id: popup.trigger_action_id, relation_evidence: popup.relation_evidence, routing: popup.routing, reused_tab_id: popup.reused_tab_id, origin: origin || 'page', window_opener_preserved: false });
  rec.health.increment('popups', 'requested');
  // a window with this name was requested but its tab is not bound yet: wait for it, then reuse it (as a browser would)
  if (!popup.reused_tab_id) { const earlier = rec.popups.unboundNamed(openerTabId, popup.frame_name, popup.popup_id); if (earlier) { waitForNamedWindow(popup, earlier, openerTabId); return popup; } }
  return routePopup(popup, openerTabId);
}
function waitForNamedWindow(popup, earlierId, openerTabId) {
  const started = Date.now(); record('popup-waiting-for-named-window', { tab_id: openerTabId, popup_id: popup.popup_id, frame_name: popup.frame_name, waiting_for_popup_id: earlierId, note: 'a window with this name was requested but not yet bound; the request waits for it, up to 15 s' });
  const tick = () => { if (!rec.activeCase) return; if (rec.finishing) { record('popup-named-window-wait-ended', { tab_id: openerTabId, popup_id: popup.popup_id, waited_ms: Date.now() - started, reason: 'the case was being finished', routing: 'not opened' }); return; } const r = rec.popups.get(earlierId);
    // Reuse the window only once its own first load was asked for, else that load (a moment later) replaces this one
    const state = rec.popups.namedWindowState(earlierId, (id) => rec.tabs.has(id), Date.now() - started);
    if (state === 'closed') { record('popup-named-window-wait-ended', { tab_id: openerTabId, popup_id: popup.popup_id, waited_ms: Date.now() - started, reason: 'the earlier window with this name was closed', routing: 'opened as its own window or tab' }); routePopup(popup, openerTabId); return; }
    if (state === 'reuse') { rec.popups.markReuse(popup.popup_id, r.destination_tab_id); routePopup({ ...popup, reused_tab_id: r.destination_tab_id, routing: 'named-window-reuse' }, openerTabId, Date.now() - started); return; }
    if (state === 'give-up') { record('popup-named-window-wait-ended', { tab_id: openerTabId, popup_id: popup.popup_id, waited_ms: Date.now() - started, reason: !r ? 'earlier request not found' : r.status === 'failed' || r.status === 'expired' ? `earlier request ${r.status}` : 'earlier request not bound within 15 s', routing: 'opened as its own window or tab' }); routePopup(popup, openerTabId); return; }
    setTimeout(tick, 100); };
  setTimeout(tick, 100);
}
function routePopup(popup, openerTabId, waitedMs) {
  if (popup.reused_tab_id && rec.tabs.has(popup.reused_tab_id)) {
    const target = rec.tabs.get(popup.reused_tab_id);
    const consumed = rec.popups.consume(popup.popup_id); rec.popups.bindDestination(popup.popup_id, { tabId: target.tabId, windowId: target.windowId });
    record('popup-bound', { tab_id: target.tabId, window_id: target.windowId, popup_id: popup.popup_id, opener_tab_id: openerTabId, destination_tab_id: target.tabId, destination_window_id: target.windowId, relation_confidence: popup.relation_confidence, trigger_action_id: popup.trigger_action_id, routing: 'named-window-reuse', waited_for_named_window_ms: waitedMs });
    target.contents.loadURL(popup.url, popupLoadOptions(consumed || popup)).catch((error) => record('popup-failed', { tab_id: target.tabId, popup_id: popup.popup_id, failure_reason: error.message }));
    sendToUi(target.windowId, 'popup-reused', { popupId: popup.popup_id, tabId: target.tabId });
    return popup;
  }
  if (popup.disposition === 'new-window') {
    const entry = createRecorderWindow({ kind: 'popup', popupId: popup.popup_id, openerTabId, url: popup.url });
    record('popup-window-created', { tab_id: openerTabId, window_id: entry.windowId, popup_id: popup.popup_id, opener_tab_id: openerTabId, opener_window_id: popup.opener_window_id });
    return popup;
  }
  const openerWindow = rec.windows.get(popup.opener_window_id);
  const hostWindowId = openerWindow && openerWindow.kind === 'main' ? openerWindow.windowId : 'WIN-main';
  if (hostWindowId !== popup.opener_window_id) record('popup-routed-to-main-window', { tab_id: openerTabId, popup_id: popup.popup_id, opener_window_id: popup.opener_window_id, destination_window_id: hostWindowId, reason: 'popup-windows-host-a-single-page' });
  sendToUi(hostWindowId, 'popup-requested', { popupId: popup.popup_id, openerTabId, url: popup.url, frameName: popup.frame_name, disposition: popup.disposition, relationConfidence: popup.relation_confidence });
  return popup;
}

async function registerTab({ tabId, webContentsId, url, title, openerTabId, popupId, disposition, windowId }) {
  if (!rec.activeCase) throw new Error('No active case');
  const contents = webContents.fromId(webContentsId);
  if (!contents) throw new Error('Unknown webContents');
  const host = windowForContents(contents.hostWebContents || contents) || (windowId ? rec.windows.get(windowId) : null);
  if (!host) throw new Error('Tab does not belong to a live recorder window');
  if (rec.registry.getTabByContentsId(webContentsId)) throw new Error('WebContents already registered');
  const resolvedDisposition = disposition || (openerTabId ? 'foreground-tab' : rec.tabs.size === 0 ? 'initial' : 'analyst');
  rec.registry.registerTab({ tabId, windowId: host.windowId, webContentsId, openerTabId: openerTabId && rec.registry.getAnyTab(openerTabId) ? openerTabId : null, disposition: resolvedDisposition, popupId: popupId || null, url: url || '' });
  const tab = { tabId, windowId: host.windowId, contents, title: title || '', url: url || '', openerTabId: openerTabId || null, popupId: popupId || null, instrumentation: null, hookScriptName: crypto.randomBytes(5).toString('hex') + '.js', hookNonce: crypto.randomBytes(16).toString('hex') };
  try { contents.send('fwr-hook-nonce', tab.hookNonce); } catch (_) { /* guest not ready */ }
  rec.tabs.set(tabId, tab);
  // after the recorder has taken the tab to about:blank at finish, events still being journaled are about the page that was left:
  // on a busy page DevTools events reach the journal seconds late (dictionary.com, Most requests journaled after the leave had been
  // sent before it), and what a page sends as it goes is its own
  const pageUrl = () => safeContentsUrl(contents); const networkPageUrl = () => (rec.leftAtFinish && rec.leftAtFinish.get(tabId)) || safeContentsUrl(contents); // for DevTools network events only: the tab's own events (a load of the blank page) say what the tab shows
  contents.setWindowOpenHandler((details) => {
    if (!rec.activeCase || !rec.popups) return { action: 'deny' };
    requestPopup({ openerTabId: tabId, url: details.url || 'about:blank', frameName: details.frameName || '', disposition: details.disposition || 'other', referrer: details.referrer || null, postBody: details.postBody || null, userGesture: null, origin: 'page' });
    return { action: 'deny' };
  });
  // No per-tab webContents.setUserAgent(): it cannot be undone safely on a live guest, and it outlives a switch back to the native identity. The session User-Agent and the per-target CDP override carry the profile.
  tab.instrumentation = await attachInstrumentation(contents, { tabId, windowId: host.windowId, hookScriptName: tab.hookScriptName, record, health: rec.health, registry: rec.registry, getCase, mode: rec.mode, profile: rec.profile, onGate: (gate) => onBotGate(tabId, gate), onNavigationRequested: (nav) => onNavigationRequested(tabId, nav), pageUrl: networkPageUrl, hookNonce: tab.hookNonce, simulation: rec.policy.simulation, onWorkerCrypto: (probe, where) => onCryptoProbe(tabId, probe, where), scriptLog: process.env.FWR_SCRIPT_LOG === '1' ? 'always' : process.env.FWR_SCRIPT_LOG === '0' ? 'never' : 'signal', sensitiveIn: (text) => { try { const vals = rec.secretWatch ? rec.secretWatch.sensitiveValues(tabId) : []; return vals.some((v) => v && String(v).length >= 4 && text.indexOf(String(v)) >= 0); } catch (_) { return false; } } });
  const base = () => ({ tab_id: tabId, window_id: host.windowId, page_url: pageUrl() });
  contents.on('did-start-loading', () => record('page-load-start', base()));
  // Chromium reports a stop of loading after an in-page navigation too (history.pushState, replaceState, a change of #fragment),
  // and each one took a DOM snapshot and a picture named "load": a page that rewrote its address 30 times in 3 s got 30 of them. A stop
  // that follows only in-page navigations is now snapshotted as "in-page-navigation", a second after the first of them and at most
  // every 3 s (snapshotSoon); a stop after a document was navigated to, or with no navigation of the main frame at all, is a load as before.
  contents.on('did-stop-loading', async () => { record('page-load-stop', base()); const inPageOnly = Boolean(tab.inPageNav) && !tab.docNav; tab.inPageNav = false; tab.docNav = false; if (inPageOnly) { snapshotSoon(tab, tabId, 'in-page-navigation', 1000); return; } try { await captureDom(tabId, 'load'); await captureScreenshot(tabId, 'load'); } catch (error) { record('page-load-capture-error', { ...base(), message: error.message }); } });
  const live = () => Boolean(rec.activeCase && rec.registry && rec.tabs.get(tabId) === tab);
  contents.on('did-navigate', (_e, navUrl, code, text) => { if (!live()) return; tab.docNav = true; tab.changedSnaps = 0; tab.changedSnapsSaid = false; tab.changeStreak = 0; tab.longLoading = false; /* Another page, its own twenty */ tab.url = navUrl; rec.registry.updateTab(tabId, { url: navUrl }); record('did-navigate', { ...base(), url: navUrl, http_response_code: code, http_status_text: text });
    // a document whose DOM is not ready 10 s after it was navigated to (still parsing) would get no snapshot until its DOM is ready or the case is finished: read it as it stands, through DevTools
    const navSeq = (tab.navSeq || 0) + 1; tab.navSeq = navSeq; setTimeout(() => { try { if (live() && tab.navSeq === navSeq && tab.domReadySeq !== navSeq && !contents.isDestroyed() && contents.isLoading() && contents.getURL() === navUrl) captureDom(tabId, 'still-loading-before-dom-ready').catch(() => {}); } catch (_) { /* tab gone */ } }, 10000).unref?.();
    if (tab.popupId) record('popup-navigated', { ...base(), popup_id: tab.popupId, url: navUrl }); });
  contents.on('did-navigate-in-page', (_e, navUrl, main) => { if (!live()) return; if (main) { tab.inPageNav = true; tab.url = navUrl; rec.registry.updateTab(tabId, { url: navUrl }); } record('did-navigate-in-page', { ...base(), url: navUrl, is_main_frame: main }); });
  contents.on('did-redirect-navigation', (_e, navUrl, isInPlace, isMainFrame) => record('did-redirect-navigation', { ...base(), url: navUrl, in_place: isInPlace, is_main_frame: isMainFrame }));
  contents.on('did-fail-load', (_e, code, description, validatedUrl, isMainFrame) => record('did-fail-load', { ...base(), url: validatedUrl, error_code: code, error_description: description, is_main_frame: isMainFrame }));
  contents.on('page-title-updated', (_e, newTitle) => { if (!live()) return; tab.title = newTitle; rec.registry.updateTab(tabId, { title: newTitle }); record('page-title', { ...base(), title: newTitle }); });
  contents.on('dom-ready', () => { tab.domReadySeq = tab.navSeq || 0; record('dom-ready', base()); try { contents.send('fwr-hook-nonce', tab.hookNonce); } catch (_) { /* ignore */ } installMainWorldHooks(contents, { tabId, windowId: host.windowId, record, health: rec.health, pageUrl, nonce: tab.hookNonce, scriptName: tab.hookScriptName });
    // a page that keeps loading never reaches did-stop-loading, so it would get no snapshot until the case is finished: take one when it is still loading 10 s after its DOM was ready
    const readyUrl = (() => { try { return contents.getURL(); } catch (_) { return ''; } })(); setTimeout(() => { try { if (!contents.isDestroyed() && contents.isLoading() && contents.getURL() === readyUrl) { tab.longLoading = true; /* From here on a page that adds to what it shows is snapshotted though it is still loading */ captureDom(tabId, 'still-loading').catch(() => {}); } } catch (_) { /* tab gone */ } }, 10000).unref?.(); });
  contents.once('destroyed', () => { if (rec.tabs.get(tabId) === tab) closeTab(tabId, 'webcontents-destroyed'); });
  contents.on('zoom-changed', (_e, direction) => sendToUi(host.windowId, 'shortcut', { shortcut: direction === 'in' ? 'zoom-in' : 'zoom-out', tabId }));
  contents.on('found-in-page', (_e, result) => sendToUi(host.windowId, 'found-in-page', { tabId, result }));
  // #9 keyboard shortcuts must work while the page has focus: observe guest input in main and forward recorder shortcuts to the UI.
  contents.on('before-input-event', (event, input) => { if (input.type !== 'keyDown') return; const mod = input.control || input.meta; const key = String(input.key || '').toLowerCase(); let shortcut = null; if (input.key === 'Escape') shortcut = 'escape'; else if (input.key === 'F6' && !mod && !input.alt) shortcut = input.shift ? 'focus-prev' : 'focus-next'; else if (mod && input.shift && key === 'e') shortcut = 'toggle-panel'; else if (mod && input.shift && key === 'n') shortcut = 'note'; else if (mod && input.shift && key === 's') shortcut = 'screenshot'; else if (mod && input.shift && key === 'f') shortcut = 'finish'; else if (mod && !input.shift && key === 'l') shortcut = 'address'; else if (mod && !input.shift && key === 't') shortcut = 'new-tab'; else if (mod && !input.shift && key === 'w') shortcut = 'close-tab'; else if (mod && !input.shift && key === 'r') shortcut = 'reload'; else if (mod && !input.shift && key === 'f') shortcut = 'find'; else if (input.key === 'F3' || (mod && key === 'g')) shortcut = input.shift ? 'find-prev' : 'find-next'; else if (mod && (key === '=' || key === '+')) shortcut = 'zoom-in'; else if (mod && key === '-') shortcut = 'zoom-out'; else if (mod && key === '0') shortcut = 'zoom-reset'; else if (input.alt && input.key === 'ArrowLeft') shortcut = 'back'; else if (input.alt && input.key === 'ArrowRight') shortcut = 'forward'; if (!shortcut) return; if (shortcut !== 'escape') event.preventDefault(); sendToUi(host.windowId, 'shortcut', { shortcut, tabId }); });
  contents.on('render-process-gone', (_e, details) => { record('render-process-gone', { ...base(), reason: details.reason, exit_code: details.exitCode }); rec.health?.issue('cdp.page', `Renderer process gone (${details.reason})`, { tab_id: tabId }); });
  contents.on('will-prevent-unload', (event) => { record('page-prevent-unload-attempt', { ...base(), decision: 'overridden-by-recorder' }); event.preventDefault(); });
  contents.on('media-started-playing', () => record('media-started-playing', base()));
  contents.on('media-paused', () => record('media-paused', base()));
  contents.on('zoom-changed', (_e, direction) => sendToUi(host.windowId, 'shortcut', { shortcut: direction === 'in' ? 'zoom-in' : 'zoom-out', tabId }));
  contents.on('found-in-page', () => {});
  contents.on('context-menu', (event, params) => { event.preventDefault?.(); if (live()) openContextMenu(tabId, params); });
  contents.on('certificate-error', (event, certUrl, error, certificate, callback) => { let host = ''; try { host = new URL(certUrl).host; } catch (_) { host = ''; } const allowed = Boolean(host && rec.certificateExceptions && rec.certificateExceptions.has(host)); event.preventDefault(); record('certificate-error', { ...base(), url: certUrl, error, issuer: certificate?.issuerName, subject: certificate?.subjectName, fingerprint: certificate?.fingerprint, valid_from: certificate?.validStart, valid_until: certificate?.validExpiry, decision: allowed ? 'accepted-because-the-analyst-allowed-this-site' : 'rejected' }); /* answered on the next turn: in Electron 45 a callback made inside the event ends the process (SIGSEGV) for a script request; test-fixtures/tls-cert-test.js */ setImmediate(() => { try { callback(allowed); } catch (e) { try { record('certificate-error-answer-failed', { ...base(), url: certUrl, decision: allowed ? 'accept' : 'reject', error: String(e && e.message || e).slice(0, 300) }); } catch (_) { /* the case is closed */ } } }); });
  contents.on('login', (event, details, authInfo, callback) => { record('http-auth-challenge', { ...base(), url: details.url, realm: authInfo.realm, scheme: authInfo.scheme, host: authInfo.host, port: authInfo.port, is_proxy: authInfo.isProxy, decision: 'cancelled-by-recorder' }); event.preventDefault(); callback(); });
  record('tab-registered', { tab_id: tabId, window_id: host.windowId, web_contents_id: webContentsId, opener_tab_id: openerTabId || null, popup_id: popupId || undefined, disposition: resolvedDisposition, url: url || '', instrumentation_ready: tab.instrumentation.attached });
  if (popupId) { const popup = rec.popups.bindDestination(popupId, { tabId, windowId: host.windowId }); if (popup) record('popup-bound', { tab_id: tabId, window_id: host.windowId, popup_id: popupId, opener_tab_id: popup.opener_tab_id, destination_tab_id: tabId, destination_window_id: host.windowId, relation_confidence: popup.relation_confidence, trigger_action_id: popup.trigger_action_id, routing: popup.routing }); }
  return { tabId, windowId: host.windowId, instrumentation_ready: tab.instrumentation.attached };
}

function closeTab(tabId, reason = 'analyst') {
  const tab = rec.tabs.get(tabId);
  if (!tab) return false;
  try { tab.instrumentation?.detach(); } catch (_) { /* ignore */ }
  rec.tabs.delete(tabId);
  rec.popups?.forgetTab(tabId);
  const closed = rec.registry?.closeTab(tabId, reason);
  record('tab-closed', { tab_id: tabId, window_id: tab.windowId, page_url: tab.url, opener_tab_id: tab.openerTabId, popup_id: tab.popupId || undefined, close_reason: reason, targets_detached: closed ? closed.target_ids.length : 0 });
  return true;
}

// ---------------------------------------------------------------------------
// Context menus
// ---------------------------------------------------------------------------
function openContextMenu(tabId, params) {
  const tab = rec.tabs.get(tabId);
  if (!tab || !rec.activeCase) return;
  const menuId = `MENU-${crypto.randomUUID().slice(0, 8)}`;
  const actionId = nextActionId();
  const menu = buildMenu(params, { canGoBack: tab.contents.navigationHistory?.canGoBack?.() ?? tab.contents.canGoBack(), canGoForward: tab.contents.navigationHistory?.canGoForward?.() ?? tab.contents.canGoForward() });
  rec.pendingMenus.set(menuId, { tabId, windowId: tab.windowId, context: menu.context, actionId, items: menu.items, openedAt: Date.now() });
  rec.popups.noteInteraction(tabId, { actionId, type: 'context-menu' });
  rec.health.setSource('context-menu', 'captured', 'webcontents-context-menu-event');
  record('context-menu-opened', { tab_id: tabId, window_id: tab.windowId, menu_id: menuId, action_id: actionId, page_url: safeContentsUrl(tab.contents), ...menu.context, items: menu.items.filter((i) => i !== 'separator').map((i) => i.id), capability_status: 'captured' });
  sendToUi(tab.windowId, 'context-menu', { menuId, tabId, x: params.x, y: params.y, items: menu.items, contextKind: menu.context.context_kind });
  setTimeout(() => { if (rec.pendingMenus.has(menuId)) { rec.pendingMenus.delete(menuId); record('context-menu-dismissed', { tab_id: tabId, window_id: tab.windowId, menu_id: menuId, reason: 'timeout' }); sendToUi(tab.windowId, 'context-menu-closed', { menuId, reason: 'timeout' }); } }, 120000).unref?.();
}

async function runContextMenuCommand({ menuId, commandId }) {
  const menu = rec.pendingMenus.get(menuId);
  if (!menu) return { outcome: 'unknown-menu' };
  rec.pendingMenus.delete(menuId);
  if (!isAllowedCommand(commandId) || !menu.items.some((item) => item !== 'separator' && item.id === commandId && item.enabled)) { record('context-menu-command', { tab_id: menu.tabId, window_id: menu.windowId, menu_id: menuId, action_id: menu.actionId, command_id: String(commandId).slice(0, 60), outcome: 'rejected-not-in-menu' }); return { outcome: 'rejected' }; }
  const tab = rec.tabs.get(menu.tabId);
  const contents = tab?.contents;
  const ctx = menu.context;
  const commandActionId = nextActionId();
  const result = { outcome: 'success' };
  try {
    if (!contents || contents.isDestroyed()) throw new Error('tab-gone');
    switch (commandId) {
      case 'back': if (contents.navigationHistory?.canGoBack?.() ?? contents.canGoBack()) contents.goBack(); else result.outcome = 'no-history'; break;
      case 'forward': if (contents.navigationHistory?.canGoForward?.() ?? contents.canGoForward()) contents.goForward(); else result.outcome = 'no-history'; break;
      case 'reload': contents.reload(); break;
      case 'open-link-foreground-tab': case 'open-link-background-tab': case 'open-link-new-window': case 'open-image-new-tab': { const url = commandId === 'open-image-new-tab' ? ctx.src_url : ctx.link_url; const disposition = commandId === 'open-link-background-tab' ? 'background-tab' : commandId === 'open-link-new-window' ? 'new-window' : 'foreground-tab'; const popup = requestPopup({ openerTabId: menu.tabId, url, frameName: '', disposition, referrer: { url: safeContentsUrl(contents), policy: 'default' }, postBody: null, userGesture: true, triggerActionId: commandActionId, origin: 'recorder' }); result.popup_id = popup.popup_id; result.destination_tab_id = popup.reused_tab_id || undefined; break; }
      case 'copy-link-address': case 'copy-image-address': { const text = commandId === 'copy-link-address' ? ctx.link_url : ctx.src_url; writeHostClipboard(text); const retain = Boolean(rec.policy?.clipboard_plaintext_retained); record('analyst-clipboard-write', { tab_id: menu.tabId, window_id: menu.windowId, action_id: commandActionId, menu_id: menuId, operation: 'write', origin: 'recorder-context-menu', content_length: text.length, content_hash: crypto.createHash('sha256').update(text).digest('hex'), plaintext_retained: retain, value: retain ? text : undefined, redaction_reason: retain ? undefined : 'policy-clipboard-plaintext-disabled', note: 'the copied value is the link/image address already journaled on the context-menu event' }); break; }
      case 'save-link-as': case 'save-image-as': case 'save-media-as': { const url = commandId === 'save-link-as' ? ctx.link_url : ctx.src_url; if (!ALLOWED_NAVIGATION.test(url)) { result.outcome = 'rejected-scheme'; break; } rec.pendingMenuDownloads.set(`${contents.id}\u0000${url}`, { menuId, actionId: commandActionId, at: Date.now() }); contents.downloadURL(url); result.download_requested_url = url; break; }
      case 'copy-text': case 'copy': contents.copy(); record('analyst-clipboard-write', { tab_id: menu.tabId, window_id: menu.windowId, action_id: commandActionId, menu_id: menuId, operation: 'copy', origin: 'recorder-context-menu', content_length: ctx.selection_length, plaintext_retained: false, note: 'page selection copied by analyst; text not retained' }); break;
      case 'cut': contents.cut(); break;
      case 'paste': contents.paste(); record('analyst-clipboard-read', { tab_id: menu.tabId, window_id: menu.windowId, action_id: commandActionId, menu_id: menuId, operation: 'paste', origin: 'recorder-context-menu', plaintext_retained: false }); break;
      case 'select-all': contents.selectAll(); break;
      case 'capture-screenshot': { const artifact = await captureScreenshot(menu.tabId, 'context-menu', true); result.artifact_id = artifact?.artifact_id; if (!artifact) result.outcome = 'screenshot-unavailable'; break; }
      case 'capture-dom': case 'view-page-source-evidence': { const artifact = await captureDom(menu.tabId, commandId === 'capture-dom' ? 'context-menu' : 'page-source'); result.artifact_id = artifact?.artifact_id; if (!artifact) result.outcome = 'dom-unavailable'; break; }
      default: result.outcome = 'unsupported';
    }
  } catch (error) { result.outcome = `failed: ${error.message}`; }
  record('context-menu-command', { tab_id: menu.tabId, window_id: menu.windowId, menu_id: menuId, action_id: commandActionId, trigger_action_id: menu.actionId, relation_confidence: 'direct', command_id: commandId, context_kind: ctx.context_kind, link_url: ctx.link_url || undefined, src_url: ctx.src_url || undefined, ...result });
  rec.popups.noteInteraction(menu.tabId, { actionId: commandActionId, type: `menu:${commandId}` });
  return result;
}

// ---------------------------------------------------------------------------
// Case lifecycle
// ---------------------------------------------------------------------------
function declareHealthSources(health) {
  const sources = [
    ['cdp.network', 'Chrome DevTools Protocol network observations (requests, responses, bodies)', 'per-target'],
    ['cdp.transport', 'WebSocket, EventSource and WebTransport observations', 'per-target'],
    ['cdp.console', 'Console API, log entries and exceptions', 'per-target'],
    ['cdp.page', 'Frame, navigation, dialog and file-chooser observations', 'per-target'],
    ['netlog', 'Chromium NetLog', 'process-wide'],
    ['page.preload', 'Isolated-world page instrumentation (interactions, inputs, hooks)', 'per-document'],
    ['page.main-world-hooks', 'Main-world capability hooks', 'per-document'],
    ['page.clipboard', 'Clipboard operations observed through page hooks (not an OS clipboard monitor)', 'per-document'],
    ['screenshots', 'Event-triggered viewport screenshots', 'per-tab'],
    ['dom-snapshots', 'DOM serializations after load and on demand', 'per-tab'],
    ['permissions', 'Permission and device requests (denied by default)', 'session'],
    ['popups', 'Window-open requests and popup routing', 'session'],
    ['context-menu', 'Browser context menus and chosen commands', 'per-window'],
    ['decoder.ddp', 'Derived Meteor DDP interpretation of WebSocket frames', 'derived'],
    ['decoder.jsonrpc', 'Derived JSON-RPC (blockchain wallet/node) interpretation of request bodies and WebSocket frames', 'derived'],
    ['decoder.body', 'Derived decompression of gzip and zlib request bodies and sent binary WebSocket frames', 'derived']
  ];
  for (const [id, description, scope] of sources) health.declare(id, { description, scope });
  health.setSource('page.preload', 'captured', 'preload-attached-to-webviews');
  health.setSource('page.main-world-hooks', 'captured', 'installed-on-dom-ready');
  health.setSource('permissions', 'captured', 'deny-by-default-handlers');
  health.declare('cookies', { description: 'Cookies of the case session: each one set, changed or removed, and the whole jar at finish', scope: 'session' }); health.setSource('cookies', 'captured', 'session-cookie-jar-events-and-finish-snapshot');
  health.setSource('popups', 'captured', 'window-open-handler');
  health.setSource('screenshots', 'captured');
  health.setSource('dom-snapshots', 'captured');
  health.setSource('cdp.transport', 'captured', 'network-domain-enabled');
  health.setSource('cdp.console', 'captured', 'runtime-and-log-domains-enabled');
  health.setSource('cdp.page', 'captured', 'page-domain-enabled');
  health.setSource('decoder.ddp', 'captured', 'derived-only; raw frames remain authoritative');
  health.setSource('decoder.jsonrpc', 'captured', 'derived-only; raw bodies and frames remain authoritative');
  health.setSource('decoder.body', 'captured', 'derived-only; decoded from the exact bytes of the raw body or frame, which remain authoritative');
  health.setSource('context-menu', 'captured', 'listener-attached; events appear only when a menu is opened');
}

async function startCase({ profile, mode, originalUrl, policy, caseDetails }) {
  if (!rec.captureRoot) throw new Error('Choose where cases are saved before starting a recording');
  if (rec.activeCase) throw new Error('A case is already active');
  rec.closedTracks = [];
  rec.actionSequence = 0;
  rec.mode = mode || 'standard';
  const permissionMode = policy?.permissionsMode === 'ask' ? 'ask' : 'deny';
  const preallowed = Array.isArray(policy?.permissionsPreallowed) ? policy.permissionsPreallowed.filter((p) => ALLOWABLE_PERMISSIONS.has(p)).slice(0, 20) : [];
  const simulation = resolveSimulation(policy);
  rec.policy = { runtime_code: process.env.FWR_SCRIPT_LOG === '1' ? 'always' : process.env.FWR_SCRIPT_LOG === '0' ? 'never' : 'from a signal', runtime_code_note: 'code a tab compiles from text at run time (eval, Function; 256 characters or more) is recorded with its source from the moment that tab sends a JSON-RPC request or ClickFix steps are found in its markup (runtime-code-watch-started), through the browser\u2019s debugger interface, with pauses switched off; not from the start of every tab: recorded that way, a check page alone gave 80 pieces of such code, about 100 MB', snapshot_when_page_changes: true, snapshot_when_page_changes_note: 'a DOM snapshot and a picture are taken when a page that has loaded, or has been loading for ten seconds after its document was parsed, adds 300 characters of text or a text-entry field to what it shows (counted by the page preload; reason page-changed): at once the first two times, then no sooner than 8 s, 16 s and so on up to five minutes apart until a trusted click, key or input on the tab or a navigation, twenty per page load at most', keys_without_input_followed: true, keys_without_input_followed_note: 'keys that no input event follows (a field whose keys the page cancels, or keys pressed outside any field) are kept in memory as a run and compared with what the page sends, as a field\'s value is', pages_left_at_finish: process.env.FWR_NO_LEAVE_AT_FINISH === '1' ? false : true, pages_left_at_finish_note: 'at finish, after the final pictures and DOM snapshots, each open page is taken to about:blank so that what it sends when left is recorded (finish-page-left)', covered_window: 'pages stay visible', covered_window_note: 'a recorder window covered by another window or behind a locked screen is not reported hidden to its pages (Chromium switch disable-backgrounding-occluded-windows); without it Chromium on Windows reports such pages hidden and slows their timers and frames', https_upgrade: policy?.httpsUpgrade !== false, seal_time_stamp: authoritiesFrom(process.env.FWR_SEAL_TIME_STAMP || policy?.sealTimeStamp === true), seal_time_stamp_note: 'when addresses are listed, the SHA-256 of seal.json is sent to the first time-stamping authority that answers (RFC 3161) and its signed reply is kept as seal.json.tsr; nothing else is sent, and not through the recorded browser. Empty: no outside request is made', https_upgrade_note: 'an http:// address entered by the analyst is tried over https first, as Chrome and Edge do, falling back to http', downloads: ['keep', 'hash', 'block'].includes(policy?.downloads) ? policy.downloads : 'keep', downloads_note: 'keep: stored in the case as <sha256>.download, read-only, never opened; hash: sha256 and size journaled, file discarded; block: cancelled before any byte is written', clipboard_page_text: 'kept on the attempt event; quarantined from the host clipboard', clipboard_plaintext_retained_scope: 'text the analyst copies or pastes (page-written text is always kept)', gate_identity: policy?.gateIdentity !== false, gate_identity_note: 'bot gates (Cloudflare Turnstile and managed challenges, hCaptcha, reCAPTCHA, Arkose) are passed with the machine\u2019s own identity (the page is reloaded for that) and the chosen profile is presented again from the next navigation on; every switch is journaled', clipboard_plaintext_retained: Boolean(policy?.clipboardPlaintext), clipboard_quarantine: true, clipboard_quarantine_note: 'page clipboard writes (navigator.clipboard, copy commands, copy-event setData) are journaled with hash and classification but never reach the host clipboard', permissions_mode: permissionMode, permissions_preallowed: preallowed, simulation, permissions_note: permissionMode === 'ask' ? 'analyst is prompted per origin/permission; unanswered prompts deny after 60 s' : 'all permission requests denied', audio: 'disabled', visual_scope: 'recorder-application-windows', response_body_policy: rec.mode === 'full' ? 'all-cdp-visible-responses-up-to-50MiB' : rec.mode === 'minimal' ? 'none' : 'selected-text-and-pdf-up-to-50MiB', request_body_policy: 'best-effort-cdp-text-up-to-20MiB', video_fps: VIDEO_FPS, netlog_capture_mode: rec.mode === 'full' ? 'everything' : 'default' };
  const runtime = { low_memory_mode: LOW_MEMORY, machine_memory_gb: Math.round(os.totalmem() / 1073741824 * 10) / 10, media_devices: 'synthetic-test-devices', app: 'Forensic Web Recorder', app_version: app.getVersion(), electron: process.versions.electron, chromium: process.versions.chrome, v8: process.versions.v8, node: process.versions.node, platform: process.platform, platform_release: os.release(), architecture: process.arch, engine: 'Chromium/Electron', host_locale: app.getLocale(), host_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, host_utc_offset: utcOffsetNow(), clock_source: 'the capture host system clock; not compared with an external time source' };
  // The native profile is this machine as it is: no User-Agent claim, host locale and timezone. Bot gates (Cloudflare Turnstile among them) accept it where every emulated identity is challenged, because the emulation changes the claim but not the engine.
  const native = !profile.userAgent && (profile.id === 'native-chromium' || profile.locale === 'host');
  if (native) { profile = { ...profile, locale: app.getLocale() || 'en-US', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', platform: process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux' }; }
  rec.identity = { presented: 'chosen', gate: null, switches: 0 };
  // What this engine reports about itself when nothing is emulated, read from the recorder's own (never emulated) window: the exact values a return to the native identity must present.
  try { rec.nativeSurface = await rec.mainWindow.webContents.executeJavaScript(`(async () => ({ userAgent: navigator.userAgent, platform: navigator.platform, languages: [...navigator.languages], hints: navigator.userAgentData ? await navigator.userAgentData.getHighEntropyValues(['architecture', 'bitness', 'fullVersionList', 'model', 'platformVersion', 'wow64']) : null }))()`); } catch (_) { rec.nativeSurface = null; }
  rec.profile = { ...profile, simulation, fidelity: native ? 'native' : 'emulation', fidelity_note: native ? 'No emulation: the User-Agent, client hints, locale and timezone are those of the Chromium/Electron engine on the capture host.' : 'User-Agent, UA-CH, locale, timezone, and viewport emulation only; the browser engine and host operating system remain Chromium/Electron on the capture host. Bot gates that compare the claimed browser with the engine may challenge or refuse this identity; the native profile is accepted.', requested: { userAgent: profile.userAgent, locale: profile.locale, timezone: profile.timezone, viewport: profile.viewport, platform: profile.platform }, runtime };
  rec.health = new CaptureHealthLedger();
  declareHealthSources(rec.health);
  rec.secretWatch = new SecretWatch(); rec.cryptoCalls = new Map(); rec.peerContent = new Map(); rec.valueWatch = new ValueWatch(); rec.clipWatch = new ClipboardWatch(); rec.pageTextWatch = new PageTextWatch(); rec.copyCompare = null; rec.liveObservationsSeen = null;
  rec.activeCase = new CaseManager({ rootDir: rec.captureRoot, profile: rec.profile, mode: rec.mode, originalUrl: originalUrl || '', policy: rec.policy, health: rec.health });
  rec.activeCase.pdfPrinter = require('./report-pdf').printReportPdf; // the sealed case carries report.pdf beside report.html
  rec.activeCase.onEvent = (event) => pushLiveFeed(event);
  rec.registry = new BrowserRegistry();
  rec.popups = new PopupCoordinator({ registry: rec.registry, idFactory: () => `POP-${crypto.randomUUID().slice(0, 8)}` });
  rec.video = new VideoCaptureManager({ record, health: rec.health, tempDir: path.join(app.getPath('temp'), 'ForensicWebRecorder-video', rec.activeCase.caseId), targetFps: VIDEO_FPS });
  rec.health.setSource('page.clipboard', 'captured', rec.policy.clipboard_plaintext_retained ? 'page-written text kept; text the analyst copies or pastes kept by policy' : 'page-written text kept (quarantined from the host clipboard); text the analyst copies or pastes is not kept, only its length and hash');
  record('simulation-policy', { geolocation: simulation.geolocation, passkeys: simulation.passkeys, passkeys_note: simulation.passkeys_note, nearby_devices: simulation.nearby_devices, nearby_devices_note: simulation.nearby_devices_note, device_name: simulation.device_name, media_devices: simulation.media_devices, note: 'simulated values are what the page observes when a permission is granted; they are not host facts', window_frame: 'a top-level page is shown an outer window that is its own view plus a browser frame (window.outerWidth = innerWidth, window.outerHeight = innerHeight + 85), not the size of the recorder window', timezone: rec.profile.timezone, locale: rec.profile.locale, user_agent_emulated: Boolean(rec.profile.userAgent), viewport: rec.profile.viewport });
  { const ref = typeof caseDetails?.reference === 'string' ? caseDetails.reference.trim().slice(0, 120) : ''; const why = typeof caseDetails?.reason === 'string' ? caseDetails.reason.trim().slice(0, 500) : ''; if (ref || why) record('case-details-entered', { reference: ref || undefined, reason: why || undefined, entered_by: 'analyst', checked: false, note: 'typed by the analyst on the start screen before the first navigation; the recorder does not check it' }); }
  record('capture-policy', { mode: rec.mode, frame_reuse: 'a navigation that stays in the process keeps its frame (the browser feature RenderDocument is off), so that DevTools reports what a page sends as it is left; a move to another site still gets a new process, and requests sent as that page is left are journaled from the network layer', ...rec.policy, related_targets: ['worker', 'shared_worker', 'service_worker'], netlog_scope: 'process-wide-during-case', journal: 'hash-linked-ndjson-fsynced-at-least-every-second', clipboard_hooks_note: 'page hooks observe attempts and results; the OS clipboard is not monitored' });
  rec.netLogPath = path.join(rec.activeCase.caseDir, 'netlog.json');
  try { await netLog.startLogging(rec.netLogPath, { captureMode: rec.mode === 'full' ? 'everything' : 'default' }); rec.health.setSource('netlog', 'captured', rec.mode === 'full' ? 'everything-mode' : 'default-mode'); record('netlog-start', { capture_mode: rec.mode === 'full' ? 'everything' : 'default', path: 'netlog.json' }); }
  catch (error) { rec.health.setSource('netlog', 'unavailable', `start-failed: ${error.message}`); record('netlog-start-error', { message: error.message }); rec.netLogPath = null; }
  // A disk-backed partition, one per case: Chromium's PDF viewer does not draw in an in-memory one. Its storage is wiped when the case is sealed and any leftovers are removed at the next start.
  const partition = `persist:fwr-${rec.activeCase.caseId}`; rec.partition = partition; rec.certificateExceptions = new Set();
  const caseSession = session.fromPartition(partition); rec.caseSession = caseSession;
  // The emulated browser at the session level too, so requests from contexts the debugger has not attached yet (prefetches, early workers) never carry the Electron default.
  if (rec.profile?.userAgent) caseSession.setUserAgent(rec.profile.userAgent, require('./cdp-instrumentation').acceptLanguageFor(rec.profile.locale));
  // Chromium hands origins in several spellings (with trailing slash, sometimes a full URL); grants and checks must agree on one form.
  const normalizeOrigin = (value) => { const text = String(value || ''); if (!text) return ''; try { const u = new URL(text); return u.origin === 'null' ? text.replace(/\/$/, '') : u.origin; } catch (_) { return text.replace(/\/$/, ''); } };
  caseSession.setPermissionRequestHandler((wc, permission, callback, details = {}) => {
    if (!rec.activeCase) { callback(false); return; }
    const who = resolveContents(wc?.id);
    const origin = normalizeOrigin(details.requestingOrigin || details.securityOrigin || safeContentsUrl(wc));
    const detailSummary = { is_main_frame: details.isMainFrame, media_types: details.mediaTypes, external_url: details.externalURL ? String(details.externalURL).slice(0, 500) : undefined };
    /* an approval to open an external application covers only links of that scheme from that origin (as Chrome scopes it), never every external URL */
    const extScheme = permission === 'openExternal' ? ((/^([a-z][a-z0-9+.-]*):/i.exec(String(details.externalURL || '')) || [])[1] || '?').toLowerCase() : '';
    const grantKey = `${origin}\u0000${permission}${extScheme ? `\u0000${extScheme}` : ''}`;
    const cached = rec.permissionGrants.get(grantKey);
    const decide = (decision, decidedBy, extra = {}) => {
      const allowed = decision.startsWith('allowed');
      rec.health.increment('permissions', allowed ? 'requests-allowed' : 'requests-denied');
      const simulated = allowed ? (permission === 'geolocation' && rec.policy.simulation.geolocation ? { kind: 'geolocation', label: rec.policy.simulation.geolocation.label, latitude: rec.policy.simulation.geolocation.latitude, longitude: rec.policy.simulation.geolocation.longitude } : permission === 'media' ? { kind: 'media', devices: 'synthetic-test-devices' } : undefined) : undefined;
      const saved = record('permission-request', { tab_id: who.tab_id, window_id: who.window_id, page_url: safeContentsUrl(wc), origin, permission, decision, decided_by: decidedBy, policy_mode: rec.policy.permissions_mode, simulated, details: detailSummary, ...extra });
      if (decision === 'allowed-for-origin' || decision === 'allowed-by-policy') rec.permissionGrants.set(grantKey, { decision, decided_by: decidedBy, at: utcNow(), event_id: saved?.event_id });
      if (allowed && !rec.policy.permissions_allowed_log) rec.policy.permissions_allowed_log = [];
      callback(allowed);
    };
    if (cached) { decide(cached.decision, cached.decided_by, { reused_grant_event_id: cached.event_id, note: 'grant reused from an earlier analyst decision for this origin' }); return; }
    if (rec.policy.permissions_preallowed.includes(permission)) { decide('allowed-by-policy', 'case-policy'); return; }
    if (rec.policy.permissions_mode !== 'ask' || !ALLOWABLE_PERMISSIONS.has(permission)) { decide('denied-by-default', 'case-policy'); return; }
    rec.permissionSequence += 1;
    const promptId = `PERM-${String(rec.permissionSequence).padStart(4, '0')}`;
    const askedAt = Date.now();
    const prompted = record('permission-prompt', { tab_id: who.tab_id, window_id: who.window_id, page_url: safeContentsUrl(wc), origin, permission, prompt_id: promptId, details: detailSummary, timeout_ms: PERMISSION_PROMPT_TIMEOUT_MS });
    const finish = (decision, decidedBy) => { const entry = rec.permissionPrompts.get(promptId); if (!entry) return; clearTimeout(entry.timer); clearTimeout(entry.holdTimer); rec.permissionPrompts.delete(promptId); broadcast('permission-prompt-closed', { promptId }); decide(decision, decidedBy, { prompt_id: promptId, prompt_event_id: prompted?.event_id, decision_latency_ms: Date.now() - askedAt }); };
    const timer = setTimeout(() => finish('denied-timeout', 'recorder-timeout'), PERMISSION_PROMPT_TIMEOUT_MS);
    timer.unref?.();
    rec.permissionPrompts.set(promptId, { finish, timer, origin, permission, tabId: who.tab_id, windowId: who.window_id, promptEventId: prompted?.event_id, deadline: askedAt + PERMISSION_PROMPT_TIMEOUT_MS, pausedRemaining: null, extensions: 0 });
    sendToUi(who.window_id || 'WIN-main', 'permission-prompt', { promptId, tabId: who.tab_id, origin, permission, details: detailSummary, timeoutMs: PERMISSION_PROMPT_TIMEOUT_MS, pageUrl: safeContentsUrl(wc) });
  });
  caseSession.setPermissionCheckHandler((wc, permission, requestingOrigin, details = {}) => {
    if (!rec.activeCase) return false; const who = resolveContents(wc?.id);
    // Chromium often passes an empty requestingOrigin for the main frame; fall back to the frame's last URL, and for the main frame to the tab URL. Subframes never inherit the top origin's grants.
    const originSource = requestingOrigin ? 'requesting-origin' : details.requestingUrl ? 'requesting-url' : details.isMainFrame !== false ? 'tab-url' : 'none';
    requestingOrigin = normalizeOrigin(requestingOrigin || details.requestingUrl || (details.isMainFrame !== false ? safeContentsUrl(wc) : ''));
    const granted = rec.permissionGrants.get(`${requestingOrigin || ''}\u0000${permission}`) || (rec.policy.permissions_preallowed.includes(permission) ? { decision: 'allowed-by-policy' } : null);
    rec.health.increment('permissions', granted ? 'checks-allowed' : 'checks-denied');
    // Pages poll permission state constantly; journal the first check per (tab, origin, permission) and summarise repeats at finish.
    // Journal the first check per (tab, origin, permission, result): a result change (e.g. after a grant) is itself evidence of when the page started seeing the capability as available.
    const key = `${who.tab_id}\u0000${requestingOrigin || ''}\u0000${permission}\u0000${granted ? 1 : 0}`;
    const seen = rec.permissionChecks.get(key);
    if (seen) { seen.count += 1; seen.last = utcNow(); return Boolean(granted); }
    rec.permissionChecks.set(key, { tab_id: who.tab_id, window_id: who.window_id, origin: requestingOrigin || '', permission, count: 1, first: utcNow(), last: utcNow(), result: Boolean(granted) });
    record('permission-check', { tab_id: who.tab_id, window_id: who.window_id, page_url: safeContentsUrl(wc), origin: requestingOrigin, origin_source: originSource, permission, result: Boolean(granted), grant: granted ? granted.decision : undefined, coalesced: true, note: 'first check for this tab/origin/permission/result; repeat counts are in permission-check-summary', details: { is_main_frame: details.isMainFrame, embedding_origin: details.embeddingOrigin } });
    return Boolean(granted);
  });
  caseSession.setDevicePermissionHandler(() => false);
  rec.caseSession = caseSession;
  // Cookie lifecycle from the browser's own jar: catches HttpOnly cookies and header-set cookies that page hooks never see. Values are hashed in the journal; the sealed jar snapshot carries them.
  const cookieSummary = (c) => ({ name: c.name, domain: c.domain, path: c.path, secure: Boolean(c.secure), http_only: Boolean(c.httpOnly), same_site: c.sameSite, session: Boolean(c.session), expires_utc: c.expirationDate ? new Date(c.expirationDate * 1000).toISOString() : null, host_only: Boolean(c.hostOnly), value_length: String(c.value || '').length, value_sha256: crypto.createHash('sha256').update(String(c.value || '')).digest('hex').slice(0, 16) });
  caseSession.cookies.on('changed', (_event, cookie, cause, removed) => { if (!rec.activeCase) return; rec.health.increment('cookies', removed ? 'removed' : 'set'); record('cookie-changed', { source_id: 'session.cookies', cause, removed: Boolean(removed), ...cookieSummary(cookie) }); });
  rec.cookieSummary = cookieSummary;
  /* Requests with no DevTools network event (app/request-backstop.js): watched on the case session, never changed or blocked */
  { const { RequestBackstop, decisionDelay } = require('./request-backstop'); const bs = new RequestBackstop(); rec.backstop = bs; const all = { urls: ['<all_urls>'] };
    caseSession.webRequest.onBeforeRequest(all, (d, cb) => { try { if (rec.backstop === bs) { const entry = bs.before(d); /* A body given as a Blob (a beacon) is only an id here: its bytes are read from the session while the blob lives */ const ids = entry ? bs.blobIds(d) : []; if (ids.length) Promise.all(ids.map((id) => caseSession.getBlobData(id).then((buf) => [id, buf]).catch(() => null))).then((got) => { const m = new Map(got.filter(Boolean)); if (m.size && rec.backstop === bs) bs.withBlobs(entry, d, m); }).catch(() => { /* the body stays unread, and the event says a part was not bytes */ }); } } catch (_) { /* observation only */ } cb({}); });
    /* decided 20 s after the request ended: DevTools events can reach the journal seconds after the network layer is done
       (seen in 3 to 6 s on a real site). At finish, every waiting decision is made once DevTools is detached. */
    const jobs = new Set(); rec.flushBackstop = () => { for (const job of [...jobs]) job(true); const repeats = bs.takeRepeats(); const total = Object.values(repeats).reduce((n, v) => n + v, 0); if (total) record('network-repeats-without-devtools', { source_id: 'session.webrequest', total, by_resource_type: repeats, note: 'Requests the network layer of the case session made again for an address DevTools had already reported for that tab, with no body. The journal holds each address once from DevTools; these repeats are counted here, not journaled one by one.' }); };
    const ended = (d, outcome) => { let p = null; try { p = bs.finish(d); } catch (_) { p = null; } if (!p) return;
      let who = null; try { who = d.webContentsId ? resolveContents(d.webContentsId) : null; } catch (_) { who = null; }
      const endedAt = Date.now();
      /* Not decided while DevTools is known to be further behind than this request is old. On a page making hundreds of
         requests a second DevTools events reached the journal up to 84 s after the requests were sent, and 2,920 requests were
         journaled here as having no DevTools event and then again from DevTools. The decision waits until the request is 5 s older
         than DevTools was last seen to be behind (at most 3 minutes); at finish it is made at once, as before. */
      const job = (now) => { if (!jobs.has(job)) return; if (now !== true) { const behind = rec.devtoolsBehind && Date.now() - rec.devtoolsBehind.at < 60000 ? rec.devtoolsBehind.ms : 0; const more = decisionDelay(Date.now() - endedAt, behind); if (more > 0) { const t = setTimeout(job, more); if (t.unref) t.unref(); return; } } jobs.delete(job); try { if (!rec.activeCase || rec.backstop !== bs) return; const own = who && who.tab_id && who.tab_id !== 'unknown' ? who.tab_id : null; const byRef = own ? null : bs.tabByReferrer(p.referrer); const tabId = own || (byRef && byRef.tabId) || null; const unseenAs = bs.unseen(p, tabId); if (unseenAs) { const evData = bs.record(p, d, outcome, who, byRef, unseenAs === true ? null : unseenAs); const savedReq = record('network-request', evData); /* A compressed body from this source is decoded as one from DevTools is */ if (evData.has_post_data && (evData.post_data || evData.post_data_base64)) { let decs = []; try { decs = decodeBodies({ entries: evData.post_data_base64 ? [{ bytes: evData.post_data_base64 }] : undefined, text: evData.post_data }); } catch (_) { decs = []; } for (const dec of decs) { try { rec.health.increment('decoder.body', dec.decoded ? 'bodies-decoded' : 'bodies-not-decoded'); } catch (_) { /* counters only */ } record('network-body-decoded', withFullText({ tab_id: evData.tab_id, window_id: evData.window_id, source_id: 'decoder.body', transport: 'http', direction: 'request', request_id: evData.request_id, url: evData.url, derived: true, raw_event_id: savedReq && savedReq.event_id, ...dec }, dec)); } } } } catch (_) { /* observation only */ } };
      jobs.add(job); setTimeout(job, 20000); };
    caseSession.webRequest.onCompleted(all, (d) => ended(d, { statusCode: d.statusCode, fromCache: d.fromCache, ip: d.ip }));
    caseSession.webRequest.onErrorOccurred(all, (d) => ended(d, { error: d.error })); }
  caseSession.setDisplayMediaRequestHandler((request, callback) => { if (!rec.activeCase) { callback({}); return; } const who = resolveContents(request.frame?.processId ? null : null); record('display-media-request', { tab_id: who.tab_id, origin: request.securityOrigin, video_requested: Boolean(request.videoRequested), audio_requested: Boolean(request.audioRequested), decision: 'denied-by-default' }); callback({}); });
  caseSession.on('select-webauthn-account', (event, details, callback) => { let chosen; try { const accounts = (details && details.accounts) || []; const allow = (rec.profile && rec.profile.simulation && rec.profile.simulation.passkeys) !== 'deny'; chosen = allow && accounts[0] ? accounts[0].credentialId : undefined; let who = null; try { const wc = details && details.frame ? require('electron').webContents.fromFrame(details.frame) : null; who = wc ? resolveContents(wc.id) : null; } catch (_) { who = null; } record('passkey-account-selected', { tab_id: (who && who.tab_id) || undefined, relying_party: String((details && details.relyingPartyId) || '').slice(0, 300), accounts_offered: accounts.slice(0, 20).map((a) => ({ credential_id: String(a.credentialId || '').slice(0, 200), name: a.name ? String(a.name).slice(0, 200) : undefined, display_name: a.displayName ? String(a.displayName).slice(0, 200) : undefined })), chosen_credential_id: chosen || null, decision: chosen ? 'first-account-of-the-virtual-authenticator' : 'none', note: 'the page asked to sign in with a passkey without naming one; the recorder answered with its own virtual authenticator' }); } catch (_) { /* answer below regardless */ } finally { try { if (chosen) callback(chosen); else callback(); } catch (_) { /* already answered */ } } });
  caseSession.on('select-hid-device', (event, details, callback) => { event.preventDefault(); record('device-permission-request', { capability: 'hid', origin: details.frame?.url || '', device_count: details.deviceList?.length || 0, decision: 'denied-by-default' }); callback(); });
  caseSession.on('select-usb-device', (event, details, callback) => { event.preventDefault(); record('device-permission-request', { capability: 'usb', origin: details.frame?.url || '', device_count: details.deviceList?.length || 0, decision: 'denied-by-default' }); callback(); });
  caseSession.on('select-serial-port', (event, portList, wc, callback) => { event.preventDefault(); record('device-permission-request', { capability: 'serial', origin: safeContentsUrl(wc), device_count: portList?.length || 0, decision: 'denied-by-default' }); callback(''); });
  caseSession.setSpellCheckerEnabled?.(false);
  rec.downloads = wireDownloads(caseSession, { getMode: () => rec.policy?.downloads || 'keep', onHashed: (d) => sendToUi(rec.tabs.get(d.tabId)?.windowId || 'WIN-main', 'download-hashed', d), onStart: (d) => sendToUi(rec.tabs.get(d.tabId)?.windowId || 'WIN-main', 'download-started', d), onEnd: (d) => sendToUi(rec.tabs.get(d.tabId)?.windowId || 'WIN-main', 'download-ended', d), record, health: rec.health, resolveContents, tempDir: path.join(app.getPath('temp'), 'ForensicWebRecorder-downloads', rec.activeCase.caseId), getCase, pendingMenuDownloads: rec.pendingMenuDownloads, onComplete: ({ downloadId, artifact, tabId }) => sendToUi(rec.tabs.get(tabId)?.windowId || 'WIN-main', 'download-captured', { downloadId, name: artifact.name, size: artifact.size, sha256: artifact.sha256, stored_as: path.basename(artifact.path) }) });
  record('session-start', { original_url: originalUrl || '', profile_id: rec.profile.id, mode: rec.mode, partition, runtime });
  for (const entry of rec.windows.values()) registerWindowWithCase(entry);
  startLiveFeed();
  return { caseId: rec.activeCase.caseId, partition, root: rec.activeCase.caseDir, windowId: 'WIN-main', policy: rec.policy };
}

function feedDetail(event) { if (event.type === 'main-world-hook-event') return [event.hook_event_name, event.capability, event.outcome].filter(Boolean).join(' · ');
  const t = event.type;
  if (t === 'page-title') return `“${event.title || ''}”`;
  if (t === 'identity-switch') return `${event.presented === 'native' ? 'this machine' : event.profile_label || event.profile_id} · ${event.reason || ''}`;
  if (t === 'bot-gate-detected') return `${event.provider} · ${event.page_url || ''}`;
  if (t === 'web-crypto-encrypt') return `${event.algorithm || 'algorithm not reported'} · ${event.input_bytes} bytes in, ${event.output_bytes} out`;
  if (t === 'script-crypto-encrypt') return `${event.api || 'library call'} · ${event.input_bytes} bytes in, ${event.output_bytes} out`;
  if (t === 'encrypted-page-content-sent') return `${event.content_kind || 'page content'}, encrypted, to ${event.host || 'an address'} · ${event.encoding || ''}`;
  if (t === 'service-worker-event') return [event.worker_event, event.url || event.scope || ''].filter(Boolean).join(' · ');
  if (t === 'network-response') return `${event.status || ''} ${event.mime_type || ''} ${event.url || ''}`.trim();
  if (t === 'network-request') return `${event.method || 'GET'} ${event.url || ''}`;
  if (/^clipboard/.test(t)) return [event.operation || '', event.phase || '', event.outcome || '', event.classification || '', event.content_length !== undefined ? `${event.content_length} chars` : ''].filter(Boolean).join(' · ');
  if (t === 'input' || t === 'change' || t === 'keydown') return `${(event.field && (event.field.name || event.field.id)) || (event.target && event.target.selector) || ''}${event.field?.sensitive || event.key === '[REDACTED]' ? ' · redacted' : ''}`;
  return event.command_id || event.permission || event.capability || event.reason || event.message || event.error_text || (event.target && event.target.selector) || event.filename || event.url || event.popup_url || event.text || '';
}
function pushLiveFeed(event) { try { (rec.story || (rec.story = require('../lib/live-story').createStory())).fold(event); } catch (_) { /* story is a convenience view; the journal is the record */ } rec.liveFeed.push({ event_id: event.event_id, seq: event.event_sequence, type: event.type, tab_id: event.tab_id, window_id: event.window_id, t: event.timestamp_utc, url: event.url || event.popup_url || '', detail: String(feedDetail(event)).slice(0, 160), relation: event.relation_confidence }); if (rec.liveFeed.length > 400) rec.liveFeed.splice(0, rec.liveFeed.length - 400); }
function liveObservations() {
  // Derived, descriptive triage cues for the analyst while recording; the sealed viewer recomputes them from the journal.
  const caseModel = require('../lib/case-model');
  const source = rec.activeCase.events;
  // The window is the latest 60,000 events at most, and fewer when a pass takes long (rec.liveWindow, set by startLiveFeed):
  // the model runs on the recorder's own thread, and on a page making hundreds of requests a second a pass over everything took
  // tens of seconds, during which nothing was journaled
  const cap = Math.min(60000, rec.liveWindow || 60000);
  const events = source.length > cap ? source.slice(-cap) : source; // model annotations (_category/_ms/_index) are stripped by the viewer renderer
  const model = caseModel.buildCaseModel({ manifest: { case_id: rec.activeCase.caseId }, events, artifacts: rec.activeCase.artifacts });
  const indicators = caseModel.extractIndicators(model, events);
  const fresh = caseModel.deriveObservations(model, events, indicators).map((o) => ({ id: o.id, weight: o.weight, title: o.title, detail: String(o.detail || '').slice(0, 300), tab_id: o.tab_id || null, ms: o.ms, event_ids: o.event_indexes.slice(0, 3).map((i) => events[i]?.event_id).filter(Boolean) }));
  // the window above is the latest 60,000 events; observations already shown stay listed (keyed without their counts, so a growing count updates the row)
  const seen = rec.liveObservationsSeen || (rec.liveObservationsSeen = new Map());
  for (const o of fresh) { const key = `${o.id}|${o.tab_id || ''}|${String(o.title).replace(/\([^)]*\)/g, '').replace(/(^|\s)\d[\d,.]*×?(?=\s|$)/g, '$1#').trim()}`; const prior = seen.get(key); seen.set(key, prior && prior.ms < o.ms ? { ...o, ms: prior.ms } : o); }
  const rank = { high: 0, notable: 1, info: 2 };
  return [...seen.values()].sort((a, b) => (rank[a.weight] ?? 3) - (rank[b.weight] ?? 3) || (a.ms || 0) - (b.ms || 0));
}
// The live cues are computed on the recorder's own thread, so they are kept to a small share of it. A pass is made no more
// often than every 5 s and never sooner than twenty times the last pass's duration after it (at most a twentieth of the thread); not
// while the thread is running late (this timer firing 400 ms or more behind); and over fewer events when a pass took long: the window
// is halved after a pass of more than 1.5 s (down to 4,000 events) and doubled again after one under 300 ms. A change of window is
// journaled (recorder-live-analysis-window, at most 20 per case): the cues shown while recording then cover the latest events only;
// the sealed viewer computes its own from the whole journal.
function startLiveFeed() { clearInterval(rec.liveTimer); let lastSent = 0; let lastObservationsAt = 0; let lastObservationsCount = 0; let lastTook = 0; let lastTick = Date.now(); let windowNotes = 0; rec.liveWindow = 60000; rec.liveTimer = setInterval(() => { const tick = Date.now(); const late = tick - lastTick - 350; lastTick = tick; if (!rec.activeCase) return; const total = rec.activeCase.events.length; if (total === lastSent) return; const fresh = rec.liveFeed.splice(0, rec.liveFeed.length); lastSent = total; let observations; if (Date.now() - lastObservationsAt > Math.max(5000, lastTook * 20) && total - lastObservationsCount >= 10 && late < 400) { const started = Date.now(); try { observations = liveObservations(); } catch (error) { observations = undefined; record('recorder-live-analysis-error', { message: error.message }); } lastTook = Date.now() - started; lastObservationsAt = Date.now(); lastObservationsCount = total; lastTick = Date.now(); const before = rec.liveWindow; if (lastTook > 1500) rec.liveWindow = Math.max(4000, Math.floor(Math.min(before, total) / 2)); else if (lastTook < 300 && before < 60000) rec.liveWindow = Math.min(60000, before * 2); if (rec.liveWindow !== before && windowNotes < 20) { windowNotes += 1; record('recorder-live-analysis-window', { took_ms: lastTook, events_in_case: total, window_before: Math.min(before, total), window_now: rec.liveWindow, note: 'The cues shown while recording are computed on the recorder\'s own thread. The last pass took ' + lastTook + ' ms over ' + Math.min(before, total) + ' events; the next is made over the latest ' + rec.liveWindow + ' events' + (rec.liveWindow < before ? ', so that it does not hold back the recording' : '') + '. This changes only what is shown while recording: the journal holds every event, and the viewer computes its findings from all of it.' }); } } broadcast('live-feed', { total, artifacts: rec.activeCase.artifacts.length, story: rec.story ? rec.story.snapshot() : null, clipboard: rec.clipSeen ? [...rec.clipSeen.values()] : [], fresh: fresh.slice(-120), health: rec.health.summary(), observations, video: rec.video ? rec.video.summaries().map((t) => ({ window_id: t.window_id, status: t.status, frame_count: t.frame_count, observed_fps: t.observed_fps, dropped_frames: t.dropped_frames })) : [] }); }, 350); rec.liveTimer.unref?.(); }

function sendFinishProgress(stage, message, extra = {}) { try { if (rec.activeCase && !rec.activeCase.sealed && rec.activeCase.journalFd !== null && stage !== 'failed') rec.activeCase.setFinalizationStage(`${stage}: ${message}`); } catch (_) { /* ignore */ } broadcast('finish-progress', { stage, message, at: utcNow(), ...extra }); }

async function stopNetworkLog() {
  if (!rec.activeCase || !rec.netLogPath || !netLog.currentlyLogging) { if (rec.netLogPath && rec.activeCase) rec.health.setSource('netlog', 'unavailable', 'not-logging-at-finish'); return; }
  const targetPath = rec.netLogPath;
  try {
    await Promise.race([netLog.stopLogging(), new Promise((_, reject) => setTimeout(() => reject(new Error('netlog-stop-timeout')), 30000))]);
    if (fs.existsSync(targetPath)) { try { const sources = require('../lib/vantage').sourceAddressesFromNetLog(targetPath).filter((s) => s.scope === 'public'); if (sources.length) record('capture-vantage', { source_addresses: sources, note: 'public addresses the browser connected from, read from its own network log; private and interface addresses are not recorded, and no outside service was asked' }); } catch (_) { /* optional */ } }
    if (fs.existsSync(targetPath)) { try { fs.chmodSync(targetPath, 0o600); } catch (_) { /* ignore */ } const artifact = rec.activeCase.addFileArtifact({ kind: 'netlog', name: 'netlog.json', sourcePath: targetPath, mime: 'application/json', metadata: { capture_mode: rec.mode === 'full' ? 'everything' : 'default', scope: 'process-wide' } }); record('netlog-complete', { artifact_id: artifact.artifact_id, size: artifact.size, sha256: artifact.sha256, capture_mode: rec.mode === 'full' ? 'everything' : 'default' });
      try { const looks = require('../lib/netlog-dns').speculativeLookupsFromNetLog(targetPath); if (looks.distinct) record('dns-speculative-lookups', { netlog_artifact_id: artifact.artifact_id, hosts: looks.hosts, distinct: looks.distinct, listed: looks.hosts.length, lookups: looks.lookups, note: 'Host names Chromium looked up speculatively, ahead of any request (as dns-prefetch and preconnect hints ask), read from its own network log (the artifact cited). The log covers every tab and window of the case and does not say which page asked. A lookup reaches the DNS resolver and the servers that answer for that domain.' }); } catch (_) { /* derived from the NetLog artifact, which stands on its own */ }
      /* compared later, once DevTools is detached: its WebSocket events can reach the journal after the NetLog stops (seen on a real site) */
      rec.netlogScan = { file: targetPath, artifactId: artifact.artifact_id }; }
    else { rec.health.setSource('netlog', 'unavailable', 'log-file-not-created'); record('netlog-unavailable', { reason: 'log-file-not-created' }); }
  } catch (error) { rec.health.setSource('netlog', 'partial', `stop-error: ${error.message}`); record('netlog-stop-error', { message: error.message }); }
  finally { rec.netLogPath = null; }
}
/** WebSocket addresses only the NetLog names: run at finish after DevTools is detached, so no DevTools WebSocket event is still on its way. */
function recordNetlogWebsockets() {
  const scan = rec.netlogScan; rec.netlogScan = null; if (!scan || !rec.activeCase) return;
  try { const ws = require('../lib/netlog-dns').websocketUrlsFromNetLog(scan.file); const seen = rec.wsJournaled || new Set(); const missing = ws.urls.filter((u) => !seen.has(u.url)); if (missing.length) record('netlog-websockets-not-journaled', { netlog_artifact_id: scan.artifactId, urls: missing, distinct_in_netlog: ws.distinct, note: 'WebSocket addresses the browser’s own network log names that no DevTools WebSocket event in this case names (a SharedWorker’s WebSocket is one such case). The log covers every tab and window and does not say which page or worker opened them; the frames are not recorded from this source.' }); } catch (_) { /* derived from the NetLog artifact */ }
}

async function leavePagesAtFinish(tabs) {
  if (rec.policy && rec.policy.pages_left_at_finish === false) return;
  // Before the pages are left, every frame is asked for one more scan of its displayed text. A frame is no longer drawn by the time it is left, and an event it sends while it is torn down does not always arrive, so the last look at a frame that appeared just before finish is taken now, while it is on screen. Journaled, so the case says that it was asked.
  let askedFrames = 0; for (const tab of tabs) { try { const c = tab.contents; if (!c || c.isDestroyed()) continue; const url = safeContentsUrl(c); if (!/^https?:/i.test(url)) continue; let n = 0; for (const f of (c.mainFrame ? c.mainFrame.framesInSubtree : [])) { try { f.send('fwr-final-scan'); n += 1; } catch (_) { /* a frame that is gone */ } } askedFrames += n; record('finish-final-scan', { tab_id: tab.tabId, window_id: tab.windowId, page_url: url, frames_asked: n, by: 'recorder', note: 'at finish, before leaving this page, the recorder asked the page and each of its frames for a last scan of displayed text for lure wording; what a frame reports to that scan is marked scan_at: finish' }); } catch (_) { /* next tab */ } }
  if (askedFrames) await new Promise((resolve) => setTimeout(resolve, 700));
  const going = []; rec.leavingAtFinish = true;
  for (const tab of tabs) { try { const c = tab.contents; if (!c || c.isDestroyed()) continue; const url = safeContentsUrl(c); if (!/^https?:/i.test(url)) continue; record('finish-page-left', { tab_id: tab.tabId, window_id: tab.windowId, page_url: url, to: 'about:blank', by: 'recorder', note: 'at finish the recorder took this page to about:blank so that what it sends when it is left (pagehide, unload, beacons) is recorded; requests from this tab sent after this moment (their wall_time or sent_utc; the journal can run behind on a busy page) were sent as the page was left, and DevTools network events journaled after it keep this page as their page_url' }); (rec.leftAtFinish = rec.leftAtFinish || new Map()).set(tab.tabId, url); going.push(c.loadURL('about:blank').catch(() => null)); } catch (_) { /* next tab */ } }
  if (!going.length) return;
  await Promise.race([Promise.allSettled(going), new Promise((resolve) => setTimeout(resolve, 3000))]);
  await new Promise((resolve) => setTimeout(resolve, 1500)); // the requests a page starts as it goes
}
async function finishCase() {
  if (!rec.activeCase) throw new Error('No active case');
  if (rec.finishing) throw new Error('Finish already in progress');
  rec.finishing = true;
  const timings = {}; const started = Date.now(); const mark = (key, t0) => { timings[key] = Date.now() - t0; };
  try {
    record('session-finish-requested', { open_tabs: rec.tabs.size, open_windows: rec.windows.size });
    let t0 = Date.now(); sendFinishProgress('screenshots', 'Capturing final screenshots and DOM state');
    const openTabs = [...rec.tabs.values()];
    // A dialog a page left open is closed first (an alert is acknowledged, anything else is dismissed), and the closing is journaled: the page cannot be read or left while it is open
    for (const tab of openTabs) { try { const d = tab.instrumentation?.openDialog ? tab.instrumentation.openDialog() : null; if (d) { await tab.instrumentation.closeDialog(d.dialog_type === 'alert', 'recorder', 'finish'); await new Promise((resolve) => setTimeout(resolve, 400)); } } catch (_) { /* the case finishes without it */ } }
    for (let offset = 0; offset < openTabs.length; offset += 4) { const batch = openTabs.slice(offset, offset + 4); sendFinishProgress('screenshots', `Final screenshots ${Math.min(offset + batch.length, openTabs.length)}/${openTabs.length}`); await Promise.all(batch.map((tab) => Promise.all([captureScreenshot(tab.tabId, 'finish', true), captureDom(tab.tabId, 'finish')]).catch(() => null))); }
    // typed characters sent one per request: a run that grew after its last report (made at 4, 8, 16... characters) is reported now
    if (rec.secretWatch) { try { for (const f of rec.secretWatch.flush()) record(secretEventType(f), f); } catch (_) { /* derived */ } }
    mark('screenshots_ms', t0);
    // requests whose transfer has not ended: stated as open, and the bytes that arrived are kept (marked partial), before anything is detached
    t0 = Date.now(); sendFinishProgress('screenshots', 'Keeping the bytes of transfers that have not ended');
    await Promise.race([Promise.all(openTabs.map((tab) => { try { return tab.instrumentation?.flushOpen ? tab.instrumentation.flushOpen() : null; } catch (_) { return null; } })), new Promise((resolve) => setTimeout(resolve, 20000))]);
    mark('open_transfers_ms', t0);
    // Session-replay scripts and key loggers send their last batch when a page is left (pagehide, a beacon), and the pages of a
    // case were never left before it was sealed, so those requests went out after the recording had stopped. After the final pictures
    // and DOM snapshots and once the bytes of transfers still open have been kept (leaving a page ends them), each open page is now taken to about:blank, and what it sends in the next moments is journaled like any other
    // request (those not seen by DevTools come from the session's network layer, app/request-backstop.js)
    t0 = Date.now(); sendFinishProgress('screenshots', 'Leaving each page, to record what it sends when it is left');
    try { await leavePagesAtFinish(openTabs); } catch (_) { /* the case finishes without it */ }
    if (rec.secretWatch) { try { for (const f of rec.secretWatch.flush()) record(secretEventType(f), f); } catch (_) { /* derived */ } }
    mark('leave_ms', t0);
    t0 = Date.now(); sendFinishProgress('screenshots', 'Snapshotting the cookie jar');
    try { const jar = rec.caseSession ? await rec.caseSession.cookies.get({}) : []; const artifact = rec.activeCase.addTextArtifact({ kind: 'cookie-jar', name: 'cookies.json', data: JSON.stringify({ format: 'fwr-cookie-jar', captured_utc: utcNow(), note: 'Full cookie values as held by the case browser session at finish; treat as credentials.', cookies: jar.map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite, session: c.session, expirationDate: c.expirationDate, hostOnly: c.hostOnly })) }, null, 2), mime: 'application/json', metadata: { cookie_count: jar.length } }); record('cookie-jar-snapshot', { source_id: 'session.cookies', artifact_id: artifact.artifact_id, cookie_count: jar.length, cookies: jar.slice(0, 500).map(rec.cookieSummary) }); } catch (error) { record('cookie-jar-snapshot-error', { message: error.message }); }
    mark('cookies_ms', t0);
    t0 = Date.now(); { const n = rec.video && rec.video.captures ? rec.video.captures.size : 0; sendFinishProgress('video', n ? `Waiting for the video encoder to finish ${n} window track${n === 1 ? '' : 's'}, up to 25 s` : 'No window video is still recording'); }
    if (rec.pendingVideoStops.size) await Promise.race([Promise.allSettled([...rec.pendingVideoStops]), new Promise((resolve) => setTimeout(resolve, 20000))]);
    const stopped = rec.video ? await rec.video.stopAll('finish', { caseManager: rec.activeCase, deadlineMs: 25000 }) : [];
    const videoTracks = [...(rec.closedTracks || []), ...stopped];
    rec.finishingVideoDone = true;
    mark('video_ms', t0);
    t0 = Date.now(); sendFinishProgress('netlog', 'Flushing Chromium NetLog'); await stopNetworkLog(); mark('netlog_ms', t0);
    t0 = Date.now(); sendFinishProgress('instrumentation', 'Detaching browser instrumentation');
    for (const tab of rec.tabs.values()) { try { tab.instrumentation?.detach(); } catch (_) { /* ignore */ } }
    await new Promise((resolve) => setTimeout(resolve, 300)); try { if (rec.flushBackstop) rec.flushBackstop(); } catch (_) { /* derived; the DevTools record stands */ } recordNetlogWebsockets();
    rec.popups.expire(Date.now() + 10 * 60 * 1000).forEach((popup) => record('popup-expired', { popup_id: popup.popup_id, opener_tab_id: popup.opener_tab_id, popup_url: popup.url, reason: 'unconsumed-at-finish' }));
    mark('instrumentation_ms', t0);
    for (const entry of rec.permissionPrompts.values()) entry.finish('denied-finish', 'recorder-finish');
    record('permission-check-summary', { checks: [...rec.permissionChecks.values()].slice(0, 2000), distinct: rec.permissionChecks.size, total: [...rec.permissionChecks.values()].reduce((n, c) => n + c.count, 0), grants: [...rec.permissionGrants.entries()].map(([k, v]) => ({ origin: k.split('\u0000')[0], permission: k.split('\u0000')[1], ...v })), policy_mode: rec.policy.permissions_mode });
    record('session-finish', { open_tabs: rec.tabs.size, open_windows: rec.windows.size, action_count: rec.actionSequence });
    { const done = rec.caseSession; if (done) Promise.resolve().then(() => done.clearStorageData()).then(() => done.clearCache()).catch(() => { /* the session is going away anyway */ }); }
    const browser = rec.registry.snapshot();
    const tabs = rec.registry.listTabs({ includeClosed: true }).map((tab) => ({ ...tab, contents_destroyed: !rec.tabs.get(tab.tab_id) || rec.tabs.get(tab.tab_id).contents.isDestroyed() }));
    const windows = rec.registry.listWindows({ includeClosed: true });
    t0 = Date.now(); sendFinishProgress('manifest', 'Writing manifest, viewer and portable package');
    const result = await rec.activeCase.finish({ tabs, windows, browser, video_tracks: videoTracks, finish_timings: { ...timings, total_ms_before_seal: Date.now() - started }, host: { hostname: os.hostname(), user: os.userInfo().username, platform: process.platform, release: os.release(), arch: process.arch } });
    mark('manifest_ms', t0);
    rec.lastCaseDir = result.caseDir;
    sendFinishProgress('complete', 'Case sealed', { result: { caseId: result.caseId, caseDir: result.caseDir, zipPath: result.zipPath, viewer: path.join(result.caseDir, 'case-viewer.html'), reportPath: path.join(result.caseDir, 'report.html'), reportPdfPath: fs.existsSync(path.join(result.caseDir, 'report.pdf')) ? path.join(result.caseDir, 'report.pdf') : null, health: result.manifest.capture_health.summary, videoTracks: videoTracks.map((t) => ({ window_id: t.window_id, status: t.status, frame_count: t.frame_count })) } });
    const summary = { caseId: result.caseId, caseDir: result.caseDir, zipPath: result.zipPath, zipSha256: result.zipSha256 || null, folderCopiesNotAsSealed: result.folderCopiesNotAsSealed || [], manifestSha256: (result.seal && result.seal.manifest_sha256) || null, sealedUtc: (result.seal && result.seal.sealed_utc) || null, timeStamp: result.timeStamp || null, viewerPath: path.join(result.caseDir, 'case-viewer.html'), reportPath: path.join(result.caseDir, 'report.html'), reportPdfPath: fs.existsSync(path.join(result.caseDir, 'report.pdf')) ? path.join(result.caseDir, 'report.pdf') : null, health: result.manifest.capture_health.summary, video_tracks: videoTracks.map((t) => ({ window_id: t.window_id, status: t.status, frame_count: t.frame_count, observed_fps: t.observed_fps })), timings: result.manifest.finish_timings };
    resetCaseState();
    return summary;
  } catch (error) {
    record('session-finish-error', { message: error.message });
    const journalOpen = Boolean(rec.activeCase && rec.activeCase.journalFd !== null);
    if (journalOpen) {
      // Failed before sealing: keep the case open so the analyst can retry Finish or keep recording.
      rec.finishing = false; rec.leavingAtFinish = false; rec.leftAtFinish = null;
      sendFinishProgress('failed', `Finalization stopped before sealing: ${error.message}. The case is still open; you can retry Finish.`, { retryable: true });
      throw error;
    }
    // Failed after the journal closed (packaging/export): the directory is final, only the package is missing.
    const caseDir = rec.activeCase ? rec.activeCase.caseDir : null;
    broadcast('finish-progress', { stage: 'failed', message: `Case files are final but packaging failed: ${error.message}. Verify the folder or re-package it.`, at: utcNow(), retryable: false, result: { caseDir, viewer: caseDir ? path.join(caseDir, 'case-viewer.html') : null } });
    broadcast('case-closed', { reason: 'finalization-failed-after-seal', caseDir, message: error.message });
    resetCaseState();
    throw error;
  }
  finally { if (!rec.activeCase) rec.finishing = false; }
}

function resetCaseState() {
  clearInterval(rec.liveTimer); rec.liveTimer = null;
  if (rec.video && rec.video.liveWindowIds().length) { const orphan = rec.video; orphan.stopAll('abort', { caseManager: null, deadlineMs: 5000 }).catch(() => {}); }
  for (const tab of rec.tabs.values()) { try { tab.instrumentation?.detach(); } catch (_) { /* ignore */ } try { tab.contents.setWindowOpenHandler(() => ({ action: 'deny' })); } catch (_) { /* ignore */ } }
  rec.tabs.clear(); rec.pendingMenus.clear(); rec.pendingMenuDownloads.clear(); rec.permissionChecks.clear(); for (const entry of rec.permissionPrompts.values()) clearTimeout(entry.timer); rec.permissionPrompts.clear(); rec.permissionGrants.clear(); rec.screenshotCooldown.clear(); rec.liveFeed = []; rec.story = null; rec.clipSeen = null; rec.clipFlavour = null;
  if (rec.secretWatch) { rec.secretWatch.clear(); rec.secretWatch = null; }
  if (rec.valueWatch) { rec.valueWatch.clear(); rec.valueWatch = null; }
  if (rec.clipWatch) { rec.clipWatch.clear(); rec.clipWatch = null; }
  if (rec.pageTextWatch) { rec.pageTextWatch.clear(); rec.pageTextWatch = null; }
  rec.channelState = {}; rec.cryptoCalls = new Map(); rec.peerContent = new Map(); rec.wsJournaled = new Set(); rec.netlogScan = null;
  rec.activeCase = null; rec.registry = null; rec.popups = null; rec.health = null; rec.video = null; rec.closedTracks = []; rec.finishing = false; rec.leavingAtFinish = false; rec.leftAtFinish = null;
  for (const [windowId, entry] of rec.windows) if (entry.kind === 'popup') { try { entry.browserWindow.close(); } catch (_) { /* ignore */ } rec.windows.delete(windowId); }
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------
function senderWindowId(event) { const win = BrowserWindow.fromWebContents(event.sender); for (const entry of rec.windows.values()) if (entry.browserWindow === win) return entry.windowId; return null; }
function requireString(value, label, max = 200) { if (typeof value !== 'string' || !value || value.length > max) throw new TypeError(`${label} is invalid`); return value; }

// The clipboard call returns a value on older engines and a promise on newer ones; either way a failure must not crash the recorder.
function writeHostClipboard(text) { try { const r = clipboard.writeText(String(text)); if (r && typeof r.catch === 'function') r.catch(() => {}); } catch (_) { /* clipboard unavailable */ } }
const UI_URL = require('node:url').pathToFileURL(UI_INDEX).href;
const GUEST_CHANNELS = new Set(['fwr-get-hook-nonce']); // the only call a page's own preload may make; it is answered by sender identity
function isRecorderWindow(event) { try { const wc = event.sender; for (const entry of rec.windows.values()) { if (entry.browserWindow.isDestroyed() || entry.browserWindow.webContents !== wc) continue; const frame = event.senderFrame; return Boolean(frame && frame === wc.mainFrame && String(frame.url || '').split(/[?#]/)[0] === UI_URL); } } catch (_) { /* treated as not ours */ } return false; }
const handleUnchecked = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) => handleUnchecked(channel, (event, ...args) => { if (!GUEST_CHANNELS.has(channel) && !isRecorderWindow(event)) { try { if (rec.activeCase) record('ipc-call-refused', { channel: String(channel).slice(0, 80), sender_id: event.sender && event.sender.id, sender_url: String((event.senderFrame && event.senderFrame.url) || '').slice(0, 300), note: 'a privileged call came from something other than the recorder window and was refused' }); } catch (_) { /* refusing matters more than journaling */ } throw new Error('This call is only available to the recorder window'); } return listener(event, ...args); });
ipcMain.handle('get-profiles', () => loadProfiles(path.join(__dirname, '..')));
ipcMain.handle('app-info', (event) => { const entry = rec.windows.get(senderWindowId(event)); if (rec.activeCase && entry?.kind === 'main' && rec.tabs.size) { for (const tab of [...rec.tabs.values()]) if (tab.contents.isDestroyed()) closeTab(tab.tabId, 'ui-reloaded'); record('recorder-ui-reloaded', { window_id: entry.windowId, note: 'the recorder renderer reloaded while a case was active; tabs were destroyed and the case stays open' }); } return { version: app.getVersion(), platform: process.platform, arch: process.arch, electron: process.versions.electron, chromium: process.versions.chrome, node: process.versions.node, packaged: app.isPackaged, captureRoot: rec.captureRoot, windowId: entry?.windowId || null, windowKind: entry?.kind || 'main', popupId: entry?.popupId || null, openerTabId: entry?.openerTabId || null, popup: entry?.popupId ? rec.popups?.get(entry.popupId) || null : null, caseId: rec.activeCase?.caseId || null, partition: rec.activeCase ? (rec.partition || `persist:fwr-${rec.activeCase.caseId}`) : null, legacy_partition_unused: rec.activeCase ? `fwr-${rec.activeCase.caseId}` : null, pagePreload: `file://${path.join(__dirname, 'page-preload.js')}`, videoFps: VIDEO_FPS }; });
ipcMain.handle('start-case', (_event, payload) => startCase(payload || {}));
ipcMain.handle('register-tab', (event, payload) => registerTab({ ...payload, windowId: senderWindowId(event) }));
ipcMain.handle('load-popup', async (_event, { tabId, popupId }) => {
  requireString(tabId, 'tabId'); requireString(popupId, 'popupId');
  const popup = rec.popups?.consume(popupId); const tab = rec.tabs.get(tabId);
  if (!popup || !tab || tab.contents.isDestroyed()) { if (popup) { rec.popups.fail(popupId, 'destination-unavailable'); record('popup-failed', { popup_id: popupId, tab_id: tabId, failure_reason: 'destination-unavailable' }); } throw new Error('Popup request or target tab is no longer available'); }
  const options = popupLoadOptions(popup);
  record('popup-load', { tab_id: tabId, window_id: tab.windowId, popup_id: popupId, url: popup.url, with_post_body: Boolean(options.postData), with_referrer: Boolean(options.httpReferrer) });
  try { await tab.contents.loadURL(popup.url, options); } catch (error) {
    // Chromium stopped this load before it finished (net::ERR_ABORTED, -3), as when the page opens the same named window again
    // meanwhile; what the tab did next is journaled as its own navigation. Recorded as that fact, not as a capture failure.
    if (error && (error.code === 'ERR_ABORTED' || error.errno === -3)) { record('popup-load-aborted', { popup_id: popupId, tab_id: tabId, window_id: tab.windowId, url: popup.url, error_code: -3, error: String(error.message || '').slice(0, 300), note: 'Chromium stopped loading this address before it finished (ERR_ABORTED). The tab’s next navigation, if any, is journaled as popup-navigated or did-navigate.' }); rec.health.increment('popups', 'load-aborted'); return { aborted: true }; }
    record('popup-failed', { popup_id: popupId, tab_id: tabId, window_id: tab.windowId, failure_reason: error.message, url: popup.url }); rec.health.increment('popups', 'load-failures'); throw error; }
  return true;
});
ipcMain.handle('record-event', async (event, payload) => {
  if (!rec.activeCase || !payload || typeof payload !== 'object') return null;
  // one event is one line of the journal: anything larger than this is refused and said so, instead of filling the disk
  let payloadBytes = 0; try { payloadBytes = JSON.stringify(payload).length; } catch (_) { return null; }
  if (payloadBytes > 262144) { record('event-too-large', { tab_id: typeof payload.tab_id === 'string' ? payload.tab_id.slice(0, 60) : undefined, refused_type: String(payload.type || '').slice(0, 80), bytes: payloadBytes, limit: 262144 }); return null; }
  const windowId = senderWindowId(event);
  const tabId = typeof payload.tab_id === 'string' ? payload.tab_id : 'unknown';
  const tab = rec.tabs.get(tabId);
  const type = String(payload.type || 'page-event').slice(0, 80);
  const data = { ...payload };
  for (const key of [...RESERVED_EVENT_FIELDS, 'type', 'action_id', 'trigger_action_id', 'relation_confidence', 'artifact_id', 'sha256', 'window_id', 'menu_id', 'popup_id', 'download_id', 'request_id', 'source_id', 'rejected_reserved_fields']) if (key in data) { data.stripped_fields = data.stripped_fields || []; data.stripped_fields.push(key); delete data[key]; }
  Object.assign(data, { tab_id: tabId, window_id: tab?.windowId || windowId || undefined, page_url: tab ? safeContentsUrl(tab.contents) : String(payload.page_url || '').slice(0, 2000), frame_url: payload.frame === 'subframe' ? String(payload.page_url || '').slice(0, 2000) : undefined, source_id: payload.source === 'main-world-hook' ? 'page.main-world-hooks' : 'page.preload' });
  if (data.is_trusted === false) { data.synthetic = true; data.synthetic_note = 'dispatched by page script (event.isTrusted=false); not an analyst action and excluded from gesture attribution'; rec.health.increment('page.preload', 'synthetic-events'); }
  else if (INTERACTION_TYPES.has(type)) { data.action_id = nextActionId(); if (GESTURE_TYPES.has(type)) rec.popups.noteInteraction(tabId, { actionId: data.action_id, type }); rec.health.increment('page.preload', 'interactions'); }
  // Where in the recorded window a pointer gesture happened (fractions of the window content), so the viewer can mark it on the video.
  // Exact for real and synthetic clicks: the page's clientX/Y plus the tab's rectangle in the window; the OS cursor is the fallback (subframes).
  if (/^(click|dblclick|contextmenu|pointerdown|pointerup|auxclick)$/.test(type) && data.is_trusted !== false && data.position_withheld !== true) { // No position for a click on a key of an on-screen keypad
    try {
      const host = rec.windows.get(tab?.windowId || windowId);
      if (host && !host.browserWindow.isDestroyed()) {
        let pos = null;
        if (Number.isFinite(data.x) && Number.isFinite(data.y) && payload.frame !== 'subframe' && /^TAB-[A-Za-z0-9_-]{1,40}$/.test(String(tabId)) && rec.tabs.has(tabId)) {
          const r = await host.browserWindow.webContents.executeJavaScript(`(() => { const v = document.querySelector('webview[data-tab-id=${JSON.stringify(String(tabId))}]'); if (!v) return null; const b = v.getBoundingClientRect(); return { x: b.left, y: b.top, w: innerWidth, h: innerHeight }; })()`).catch(() => null);
          if (r && r.w && r.h) pos = { fx: (r.x + data.x) / r.w, fy: (r.y + data.y) / r.h, source: 'page-coordinates' };
        }
        if (!pos) { const c = require('./video-capture').cursorInWindow(host.browserWindow); if (c) pos = { ...c, source: 'os-cursor' }; }
        if (pos) { data.window_fx = Math.round(pos.fx * 10000) / 10000; data.window_fy = Math.round(pos.fy * 10000) / 10000; data.window_pos_source = pos.source; }
      }
    } catch (_) { /* position is best effort */ }
  }
  // Text a page wrote toward the clipboard is attacker-supplied evidence (it is quarantined, never reaching the host); only reads of the analyst's clipboard follow the plaintext policy.
  const pageWrite = data.source === 'main-world-hook' && data.operation === 'write' && typeof data.content_text === 'string';
  if (pageWrite) { try { const dec = require('../lib/lure-patterns').decodeStaged(data.content_text); Object.assign(data, { decoded_command: dec.decoded_command, decoded_encoding: dec.decoded_encoding, base64_decoded: dec.base64_decoded, deobfuscated: dec.deobfuscated, ip_literals: dec.ip_literals, stage2_urls: dec.urls }); } catch (_) { /* decoding is a convenience; the text itself is the evidence */ } }
  if (/clipboard|copy|paste|cut/.test(type)) rec.health.increment('page.clipboard', 'events');
  // the analyst's selection at a copy is their own text: kept in memory to compare with what the page wrote, journaled as length, hash and kind only
  // A storage or cookie write whose value is one typed into a sensitive field keeps no hash of it (the page hook's
  // hash is fast and unsalted); the hash is still used, in memory, to link a later stored-value finding to this write
  if (type === 'main-world-hook-event' && (data.hook_event_name === 'storage-write' || data.hook_event_name === 'cookie-write') && data.hook_data && typeof data.hook_data.value_hash === 'string' && rec.secretWatch) { try { if (rec.secretWatch.holdsHashOf('fnv', data.hook_data.value_hash)) { rec.withheldWriteHashes = rec.withheldWriteHashes || new WeakMap(); rec.withheldWriteHashes.set(data.hook_data, data.hook_data.value_hash); delete data.hook_data.value_hash; data.hook_data.value_hash_withheld = 'the value written is one typed into a sensitive field: its length only'; } } catch (_) { /* as sent */ } }
  let copySelection = null; let copySensitive = false; if ((type === 'copy' || type === 'cut') && typeof data.selection_text === 'string') { copySelection = data.selection_text; delete data.selection_text; copySensitive = data.selection_sensitive === true; delete data.selection_sensitive; if (copySensitive) data.selection_withheld = 'copied from a field that looks sensitive: its length only, no hash'; else data.selection_sha256 = crypto.createHash('sha256').update(copySelection).digest('hex'); data.selection_kind = addressKindOf(copySelection) || undefined; }
  const pageWriteResult = data.source === 'main-world-hook' && data.operation === 'write' && data.phase === 'result';
  if (pageWriteResult) { delete data.plaintext_retained; data.text_on = 'the attempt event'; }
  if (/clipboard|copy|paste|cut/.test(type) && !pageWrite && !pageWriteResult) { if (data.plaintext_retained === undefined) data.plaintext_retained = Boolean(rec.policy?.clipboard_plaintext_retained && data.value !== undefined); if (!rec.policy?.clipboard_plaintext_retained) { delete data.value; delete data.text; data.redaction_reason = data.redaction_reason || 'policy-clipboard-plaintext-disabled'; } }
  const saved = record(type, data);
  if (saved && data.is_trusted !== false && copySelection !== null) pairCopy(tabId, { selection: copySelection, event_id: saved.event_id, sensitive: copySensitive });
  if (saved && pageWrite && data.phase !== 'result') pairCopy(tabId, { written: data.content_text, event_id: saved.event_id, method: data.method });
  // Quarantined text is offered to the analyst, who alone decides whether it reaches the real clipboard.
  if (pageWrite && saved && data.phase !== 'result') { rec.clipSeen = rec.clipSeen || new Map(); const ck = String(data.content_hash || saved.event_id); /* Which writes belong to one copy (app/clipboard-watch.js linkClipWrite): another flavour of a copy is told with its plain text, and so is the copied selection that began it */ const clipFmt = String(data.format || '').toLowerCase(); rec.clipFlavour = rec.clipFlavour || {}; const clipLink = require('./clipboard-watch').linkClipWrite(rec.clipFlavour[tabId] || (rec.clipFlavour[tabId] = {}), { hash: ck, event_id: saved.event_id, method: data.method, format: clipFmt, length: data.content_text.length }, Date.now()); for (const h of clipLink.absorbs) { const o = rec.clipSeen.get(h); if (o) o.flavour_of = ck; } const clipFlavourOf = clipLink.flavour_of; const clipAlso = clipLink.also; const seenClip = rec.clipSeen.get(ck) || { hash: ck, count: 0, first_at: saved.timestamp_utc, tab_id: tabId, page_url: data.page_url }; Object.assign(seenClip, { event_id: saved.event_id, count: seenClip.count + 1, last_at: saved.timestamp_utc, text: data.content_text.slice(0, 4000), length: data.content_text.length, format: clipFmt, flavour_of: clipFlavourOf ? clipFlavourOf.hash : seenClip.flavour_of, risk: data.risk || 'none', signals: data.signals || [], classification: data.classification, method: data.method, reaches: (data.stage2_urls || []).slice(0, 6), layers: [data.decoded_command ? 'encoded command' : null].concat((data.deobfuscated || []).map((p) => p.method), (data.base64_decoded || []).length ? ['base64'] : []).filter(Boolean) }); rec.clipSeen.delete(ck); rec.clipSeen.set(ck, seenClip); if (rec.clipSeen.size > 40) rec.clipSeen.delete(rec.clipSeen.keys().next().value);
    rec.quarantined = rec.quarantined || new Map(); rec.quarantined.set(saved.event_id, { text: data.content_text, tab_id: tabId }); if (rec.quarantined.size > 50) rec.quarantined.delete(rec.quarantined.keys().next().value); broadcast('clipboard-quarantined', { event_id: saved.event_id, tab_id: tabId, page_url: data.page_url, preview: data.content_text.slice(0, 400), length: data.content_text.length, ...require('./clipboard-watch').clipStats(data.content_text), risk: data.risk || 'none', signals: data.signals || [], method: data.method, format: clipFmt, flavour_of_event: clipFlavourOf ? clipFlavourOf.event_id : null, also: clipAlso }); }
  // A page that added text or a field by itself is snapshotted (changedSoon); a trusted action on the tab starts its spacing over
  if (type === 'dom-mutation-summary' && tab && (Number(data.added_fields) >= 1 || Number(data.added_text_chars) >= CHANGE_TEXT_CHARS)) changedSoon(tab, tabId);
  if (tab && data.is_trusted !== false && /^(click|keydown|input|submit|paste)$/.test(type)) tab.changeStreak = 0;
  /* The moment a page shows lure wording (a check box, run-dialog instructions) is snapshotted and pictured: a kit can draw it after load with little text and take it away again, so neither the page-changed rule (300 characters) nor the finish snapshot holds it. Once per page address and set of families, five times per tab at most */
  if (type === 'lure-text-detected' && tab && saved && !/not visible/.test(String(data.text_source || '')) && Array.isArray(data.families) && data.families.length) { const lk = String(data.page_url || '') + '|' + data.families.slice().sort().join(','); const seenL = tab.lureShownSnaps || (tab.lureShownSnaps = new Set()); if (!seenL.has(lk) && seenL.size < 5) { seenL.add(lk); snapshotSoon(tab, tabId, 'lure-text-shown', 0); await captureScreenshot(tabId, 'lure-text-shown'); } }
  if (SCREENSHOT_TYPES.has(type) && tab && data.position_withheld !== true) { if (data.is_trusted !== false || type === 'clipboard-write-attempt') snapshotSoon(tab, tabId, type === 'clipboard-write-attempt' ? 'after-clipboard-write' : type === 'dblclick' ? 'after-click' : 'after-' + (type === 'file-selected' ? 'file-chosen' : type), 800); await captureScreenshot(tabId, type); } // No picture per key of an on-screen keypad (a pressed key would show)
  return saved ? { event_id: saved.event_id, action_id: saved.action_id } : null;
});
const { addressKind: addressKindOf } = require('../lib/case-model');
const { CopyCompare } = require('./copy-compare');
/** A copy whose text the page replaced (app/copy-compare.js): pairs the analyst's selection at a trusted copy with the page's write, and journals the comparison once per pair. */
function pairCopy(tabId, item) { rec.copyCompare = rec.copyCompare || new CopyCompare(); const c = rec.copyCompare.add(tabId, item); if (c) record('clipboard-selection-compared', c); }
ipcMain.handle('set-active-tab', (event, { tabId }) => { const tab = rec.tabs.get(tabId); if (tab) record('tab-activated', { tab_id: tabId, window_id: tab.windowId, page_url: safeContentsUrl(tab.contents), note: 'visual recording follows the window; a hidden tab keeps its own event stream' }); return true; });
ipcMain.handle('set-download-handling', (_event, { downloadId, mode }) => ({ ok: Boolean(rec.activeCase && rec.downloads && rec.downloads.setMode(downloadId, mode)) }));
ipcMain.handle('cancel-download', (_event, { downloadId }) => ({ ok: Boolean(rec.activeCase && rec.downloads && rec.downloads.cancel(downloadId)) }));
ipcMain.handle('release-quarantined-clipboard', (_event, { eventId }) => { const item = rec.quarantined && rec.quarantined.get(String(eventId || '')); if (!item || !rec.activeCase) return { ok: false }; writeHostClipboard(item.text); record('analyst-clipboard-release', { tab_id: item.tab_id, source_event_id: String(eventId), content_length: item.text.length, content_hash: require('node:crypto').createHash('sha256').update(item.text).digest('hex'), origin: 'recorder-quarantine-notice', note: 'the analyst copied quarantined page text to the host clipboard' }); return { ok: true }; });
ipcMain.handle('close-tab', (_event, { tabId, reason }) => closeTab(requireString(tabId, 'tabId'), typeof reason === 'string' ? reason.slice(0, 40) : 'analyst'));
ipcMain.handle('capture-screenshot', (_event, { tabId, reason }) => captureScreenshot(tabId, reason || 'manual', true));
ipcMain.handle('capture-dom', (_event, { tabId, reason }) => captureDom(tabId, reason || 'manual'));
/**
 * Chrome and Edge try https first when an http:// address is entered, and only fall back to http if that fails. Electron does not, and some sites answer
 * the two differently (a compromised site may serve its whole page on https and only an injected script on http), so without this the recorder would show
 * something a victim's browser never does. Public host names only: IP literals, single-label names, test domains and explicit ports stay as typed.
 */
const HTTPS_FIRST_WAIT_MS = Number(process.env.FWR_HTTPS_FIRST_WAIT_MS || 3000);
function httpsUpgradeFor(url) {
  if (rec.policy && rec.policy.https_upgrade === false) return null;
  try { const u = new URL(url); const h = u.hostname; if (u.protocol !== 'http:' || u.port || !h.includes('.') || h.includes(':') || /^[0-9.]+$/.test(h) || /[.](test|localhost|invalid|example|local|internal|lan|home|onion)$/i.test(h)) return null; u.protocol = 'https:'; return u.href; } catch (_) { return null; }
}
ipcMain.handle('navigate-tab', async (_event, { tabId, url }) => {
  const tab = rec.tabs.get(tabId); if (!tab) throw new Error('Unknown tab'); if (!ALLOWED_ANALYST_NAVIGATION.test(String(url || ''))) throw new Error('Only http, https, file and about:blank URLs can be opened');
  const actionId = nextActionId(); const aborted = (error) => error && (error.code === 'ERR_ABORTED' || error.errno === -3);
  const upgraded = httpsUpgradeFor(url);
  record('analyst-navigation', { tab_id: tabId, window_id: tab.windowId, action_id: actionId, url, https_first: upgraded || undefined });
  if (upgraded) {
    record('https-upgrade', { tab_id: tabId, window_id: tab.windowId, action_id: actionId, entered_url: url, tried_url: upgraded, note: 'http address entered by the analyst; https is tried first, as Chrome and Edge do, with a fall back to http' });
    sendToUi(tab.windowId, 'https-upgrade', { tabId, from: url, to: upgraded, outcome: 'trying' });
    // Chromium's HTTPS-Upgrades throttle gives the upgraded load 3 s, then cancels it and opens the http address; the same here.
    // A main-frame commit or redirect of this load within that time counts as an answer, and the load then runs to its end.
    // Frames of the page still on screen are ignored: their redirects say nothing about the https server.
    let answered = false; const onNavigate = (_e, _u, code) => { if (code > 0) answered = true; };
    const onRedirect = (details, _u, _inPlace, isMainFrame) => { const main = details && typeof details.isMainFrame === 'boolean' ? details.isMainFrame : isMainFrame; if (main) answered = true; };
    tab.contents.on('did-navigate', onNavigate); tab.contents.on('did-redirect-navigation', onRedirect);
    const started = Date.now(); let timer = null;
    const outcome = await new Promise((resolve) => {
      let settled = false; const done = (v) => { if (!settled) { settled = true; resolve(v); } };
      tab.contents.loadURL(upgraded).then((v) => done({ value: v }), (error) => done({ error }));
      timer = setTimeout(() => { if (!answered) done({ timeout: true }); }, HTTPS_FIRST_WAIT_MS);
    });
    clearTimeout(timer);
    tab.contents.removeListener('did-navigate', onNavigate); tab.contents.removeListener('did-redirect-navigation', onRedirect);
    if (!outcome.timeout && !outcome.error) return outcome.value;
    if (outcome.error && aborted(outcome.error)) return null;
    record('https-upgrade-fallback', { tab_id: tabId, window_id: tab.windowId, action_id: actionId, entered_url: url, tried_url: upgraded, waited_ms: Date.now() - started, error: outcome.timeout ? `the https load had neither committed a page nor redirected within ${HTTPS_FIRST_WAIT_MS / 1000} s` : String(outcome.error && (outcome.error.code || outcome.error.message) || 'failed').slice(0, 120), note: outcome.timeout ? 'the https load was cancelled and the address is opened over http as entered (Chromium HTTPS-Upgrades gives an upgraded load 3 s the same way); whatever the https server sent before that is in the journal' : 'https did not load; the address is opened over http as entered' });
    sendToUi(tab.windowId, 'https-upgrade', { tabId, from: url, to: upgraded, outcome: 'fell-back' });
  }
  return tab.contents.loadURL(url).catch((error) => { if (aborted(error)) return null; throw error; });
});
// The analyst picks a viewport (a phone, a tablet, a custom size). journal: false is a re-fit after the window changed size, not a new choice.
ipcMain.handle('set-viewport', async (_event, { tabId, viewport, journal }) => { const tab = rec.tabs.get(tabId); if (!tab || !tab.instrumentation?.setViewport) return false; const v = viewport ? { width: Math.max(200, Math.min(7680, Number(viewport.width) || 0)), height: Math.max(200, Math.min(7680, Number(viewport.height) || 0)), deviceScaleFactor: Math.max(0.5, Math.min(5, Number(viewport.deviceScaleFactor) || 1)), mobile: Boolean(viewport.mobile), touch: Boolean(viewport.touch), scale: Math.max(0.1, Math.min(1, Number(viewport.scale) || 1)), label: String(viewport.label || '').slice(0, 80) } : null; if (v && viewport.deviceProfileId) { try { const dp = loadProfiles(path.join(__dirname, '..')).find((p) => p.id === String(viewport.deviceProfileId)); if (dp && dp.userAgent) { v.userAgent = dp.userAgent; v.platform = dp.platform; v.navigatorPlatform = dp.navigatorPlatform; v.deviceProfileId = dp.id; } } catch (_) { /* size only */ } } const uaBefore = tab.deviceUserAgent || ''; try { await tab.instrumentation.setViewport(v); } catch (error) { record('analyst-viewport-error', { tab_id: tabId, window_id: tab.windowId, message: String(error?.message || error).slice(0, 300) }); return false; } tab.deviceUserAgent = v && v.userAgent ? v.userAgent : ''; const uaChanged = tab.deviceUserAgent !== uaBefore; if (journal !== false) record('analyst-viewport', { tab_id: tabId, window_id: tab.windowId, action_id: nextActionId(), viewport: v ? { label: v.label, width: v.width, height: v.height, device_scale_factor: v.deviceScaleFactor, mobile: v.mobile, touch: v.touch, drawn_at_scale: v.scale } : null, user_agent: v && v.userAgent ? v.userAgent : undefined, device_profile_id: v && v.deviceProfileId ? v.deviceProfileId : undefined, reloaded: uaChanged, note: v ? (v.userAgent ? 'the analyst chose a device: the page is laid out at its size and the tab presents its User-Agent from here on' : 'the analyst set the size the page is laid out in; the User-Agent stays that of the Visit as profile') : 'the analyst returned the page to the size of the tab and to the Visit as profile' }); if (uaChanged) { try { const u = safeContentsUrl(tab.contents); if (/^https?:/i.test(u)) tab.contents.reload(); } catch (_) { /* nothing to reload */ } } return { ok: true, reloaded: uaChanged, user_agent: tab.deviceUserAgent }; });
ipcMain.handle('allow-certificate', (_event, { tabId, url }) => { const tab = rec.tabs.get(tabId); if (!rec.activeCase || !tab) throw new Error('No active tab'); let host = ''; try { const u = new URL(String(url)); if (u.protocol !== 'https:') throw new Error('not https'); host = u.host; } catch (_) { throw new Error('Not an https address'); } (rec.certificateExceptions = rec.certificateExceptions || new Set()).add(host); record('analyst-certificate-exception', { tab_id: tabId, window_id: tab.windowId, action_id: nextActionId(), host, url: String(url).slice(0, 2000), scope: 'this site, this case', note: 'the analyst chose to open a site whose certificate was not accepted; connections to it from here on are not proven to be with the real site' }); return true; });
ipcMain.handle('find-in-page', (_event, { tabId, text, forward, findNext }) => { const tab = rec.tabs.get(tabId); if (!tab || tab.contents.isDestroyed()) return 0; const query = String(text || '').slice(0, 500); if (!query) { tab.contents.stopFindInPage('clearSelection'); return 0; } /* Electron: findNext true begins a new search, false continues the current one */ return tab.contents.findInPage(query, { forward: forward !== false, findNext: !findNext }); });
ipcMain.handle('focus-tab', (_event, { tabId }) => { const tab = rec.tabs.get(tabId); if (!tab || !tab.contents || tab.contents.isDestroyed()) return false; tab.contents.focus(); return true; });
ipcMain.handle('page-dialog', async (_event, { tabId, action }) => { const tab = rec.tabs.get(tabId); if (!tab || !tab.instrumentation || !tab.instrumentation.openDialog) return { open: false }; const d = tab.instrumentation.openDialog(); if (!d) return { open: false }; if (action === 'accept' || action === 'dismiss') { const r = await tab.instrumentation.closeDialog(action === 'accept', 'analyst', 'during the session'); return { open: false, closed: true, dialog_type: d.dialog_type, message: d.message, error: r && r.error ? r.error : undefined }; } return { open: true, dialog_type: d.dialog_type, message: d.message }; });
ipcMain.handle('tab-history', (_event, { tabId, direction }) => { const tab = rec.tabs.get(tabId); if (!tab) return false; const actionId = nextActionId(); record('analyst-history-navigation', { tab_id: tabId, window_id: tab.windowId, action_id: actionId, direction }); if (direction === 'back') tab.contents.goBack(); else if (direction === 'forward') tab.contents.goForward(); else tab.contents.reload(); return true; });
ipcMain.handle('context-menu-command', (_event, { menuId, commandId }) => runContextMenuCommand({ menuId: requireString(menuId, 'menuId'), commandId: requireString(commandId, 'commandId', 60) }));
ipcMain.handle('context-menu-dismissed', (_event, { menuId, reason }) => { const menu = rec.pendingMenus.get(menuId); if (menu) { rec.pendingMenus.delete(menuId); record('context-menu-dismissed', { tab_id: menu.tabId, window_id: menu.windowId, menu_id: menuId, action_id: menu.actionId, reason: /^[a-z-]{1,30}$/.test(String(reason || '')) ? reason : 'analyst' }); } return true; });
// F23: more time and a paused countdown. Deny on time-out stays; each change is journaled and the bar is told the new remaining time.
const PERMISSION_EXTEND_MS = 60000; const PERMISSION_MAX_EXTENSIONS = 10;
function armPermissionTimer(promptId, entry, ms) { clearTimeout(entry.timer); entry.deadline = Date.now() + ms; entry.timer = setTimeout(() => entry.finish('denied-timeout', 'recorder-timeout'), ms); entry.timer.unref?.(); }
ipcMain.handle('permission-extend', (_event, { promptId }) => { const id = requireString(promptId, 'promptId'); const entry = rec.permissionPrompts.get(id); if (!entry) return { ok: false, reason: 'prompt-expired' }; if (entry.extensions >= PERMISSION_MAX_EXTENSIONS) return { ok: false, reason: 'limit', remainingMs: entry.pausedRemaining ?? Math.max(0, entry.deadline - Date.now()) };
  entry.extensions += 1; let remainingMs;
  if (entry.pausedRemaining !== null) { entry.pausedRemaining += PERMISSION_EXTEND_MS; remainingMs = entry.pausedRemaining; } else { remainingMs = Math.max(0, entry.deadline - Date.now()) + PERMISSION_EXTEND_MS; armPermissionTimer(id, entry, remainingMs); }
  record('permission-prompt-extended', { tab_id: entry.tabId, window_id: entry.windowId, prompt_id: id, prompt_event_id: entry.promptEventId, permission: entry.permission, origin: entry.origin, added_ms: PERMISSION_EXTEND_MS, remaining_ms: remainingMs, extension: entry.extensions, max_extensions: PERMISSION_MAX_EXTENSIONS, extended_by: 'analyst' });
  return { ok: true, remainingMs, paused: entry.pausedRemaining !== null, extensions: entry.extensions, maxExtensions: PERMISSION_MAX_EXTENSIONS }; });
ipcMain.handle('permission-hold', (_event, { promptId, hold }) => { const id = requireString(promptId, 'promptId'); const entry = rec.permissionPrompts.get(id); if (!entry) return { ok: false, reason: 'prompt-expired' };
  if (hold && entry.pausedRemaining === null) { clearTimeout(entry.timer); entry.pausedRemaining = Math.max(1000, entry.deadline - Date.now()); clearTimeout(entry.holdTimer); entry.holdTimer = setTimeout(() => { if (entry.pausedRemaining === null || !rec.permissionPrompts.has(id)) return; const ms = entry.pausedRemaining; entry.pausedRemaining = null; armPermissionTimer(id, entry, ms); record('permission-prompt-resumed', { tab_id: entry.tabId, window_id: entry.windowId, prompt_id: id, prompt_event_id: entry.promptEventId, remaining_ms: ms, reason: 'the pause reached its 5-minute limit' }); }, 300000); entry.holdTimer.unref?.(); record('permission-prompt-paused', { tab_id: entry.tabId, window_id: entry.windowId, prompt_id: id, prompt_event_id: entry.promptEventId, remaining_ms: entry.pausedRemaining, reason: 'keyboard focus moved into the permission bar' }); }
  else if (!hold && entry.pausedRemaining !== null) { clearTimeout(entry.holdTimer); const ms = entry.pausedRemaining; entry.pausedRemaining = null; armPermissionTimer(id, entry, ms); record('permission-prompt-resumed', { tab_id: entry.tabId, window_id: entry.windowId, prompt_id: id, prompt_event_id: entry.promptEventId, remaining_ms: ms, reason: 'keyboard focus left the permission bar' }); }
  return { ok: true, remainingMs: entry.pausedRemaining ?? Math.max(0, entry.deadline - Date.now()), paused: entry.pausedRemaining !== null }; });
ipcMain.handle('permission-decision', (_event, { promptId, decision }) => { const entry = rec.permissionPrompts.get(requireString(promptId, 'promptId')); if (!entry) return { ok: false, reason: 'prompt-expired' }; const map = { 'allow-once': 'allowed-once', 'allow-origin': 'allowed-for-origin', deny: 'denied-by-analyst' }; if (!map[decision]) throw new Error('Unknown decision'); entry.finish(map[decision], 'analyst'); return { ok: true }; });
ipcMain.handle('add-note', (event, { text, tabId }) => { if (!rec.activeCase) return null; const note = String(text || '').slice(0, 4000); const tab = rec.tabs.get(tabId); const actionId = nextActionId(); return record('analyst-note', { tab_id: tab ? tabId : undefined, window_id: tab?.windowId || senderWindowId(event) || undefined, action_id: actionId, text: note, page_url: tab ? safeContentsUrl(tab.contents) : undefined, author: os.userInfo().username }); });
ipcMain.handle('finish-case', () => finishCase());
function knownPath(p) { const target = path.resolve(String(p || '')); const roots = [rec.captureRoot, rec.lastCaseDir, ...(rec.reviewTempDirs || []), ...(rec.reviewedDirs || [])].filter(Boolean).map((r) => path.resolve(r)); if (!roots.some((r) => target === r || target.startsWith(`${r}${path.sep}`))) throw new Error('Path is not a case location known to the recorder'); return target; }
ipcMain.handle('open-case-folder', (_event, targetPath) => { const target = knownPath(targetPath); if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) throw new Error('Not a case folder'); return shell.openPath(fs.realpathSync(target)); });
ipcMain.handle('recover-case', async (_event, caseDir) => { const { recoverCase } = require('../lib/case-recovery'); const { verifyCase } = require('../lib/case-verifier'); const target = knownPath(caseDir); if (!fs.existsSync(path.join(target, 'case-in-progress.json')) && !fs.existsSync(path.join(target, 'events.ndjson'))) throw new Error('Not an unsealed case directory'); const recovered = recoverCase(target); const result = await verifyCase(target); return { ok: true, caseDir: target, viewerPath: path.join(target, 'case-viewer.html'), recovered: { events: recovered.events, artifacts: recovered.artifacts, missing: recovered.missing }, result }; });
ipcMain.handle('review-existing-case', async (event) => {
  const { verifyCase } = require('../lib/case-verifier');
  const win = BrowserWindow.fromWebContents(event.sender);
  const choice = await dialog.showOpenDialog(win, { title: 'Open a case folder or .webcase.zip', properties: ['openFile', 'openDirectory'], filters: [{ name: 'Case packages', extensions: ['zip'] }, { name: 'All files', extensions: ['*'] }], defaultPath: rec.captureRoot || undefined });
  if (choice.canceled || !choice.filePaths[0]) return null;
  let target = choice.filePaths[0]; let extracted = null;
  try {
    if (fs.statSync(target).isFile() && /\.zip$/i.test(target)) {
      for (const old of rec.reviewTempDirs || []) { try { fs.rmSync(old, { recursive: true, force: true }); } catch (_) { /* ignore */ } } rec.reviewTempDirs = [];
      const AdmZip = require('adm-zip'); const zip = new AdmZip(target); const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'fwr-review-')); rec.reviewTempDirs.push(dir);
      const declaredBytes = zip.getEntries().reduce((n, entry) => n + (entry.header.size || 0), 0); if (declaredBytes > 8 * 1024 * 1024 * 1024) throw new Error(`Package declares ${Math.round(declaredBytes / 1048576)} MiB uncompressed; extract it manually and open the folder instead`);
      for (const entry of zip.getEntries()) { const full = path.resolve(dir, entry.entryName); if (!full.startsWith(`${dir}${path.sep}`)) throw new Error(`Zip entry escapes extraction directory: ${entry.entryName}`); }
      let written = 0; let count = 0;
      for (const entry of zip.getEntries()) {
        count += 1; if (count > 200000) throw new Error('The package holds too many entries to open here');
        const full = path.resolve(dir, entry.entryName);
        if (entry.isDirectory) { fs.mkdirSync(full, { recursive: true }); continue; }
        if ((entry.header.size || 0) > 2 * 1024 * 1024 * 1024) throw new Error(`Package entry ${entry.entryName.slice(0, 120)} is larger than 2 GiB; extract the package manually and open the folder instead`);
        const data = entry.getData(); written += data.length;
        if (written > 8 * 1024 * 1024 * 1024) throw new Error('The package unpacks to more than 8 GiB; extract it manually and open the folder instead');
        fs.mkdirSync(path.dirname(full), { recursive: true }); fs.writeFileSync(full, data, { mode: 0o600 });
      }
      extracted = dir;
      const roots = fs.readdirSync(dir).map((name) => path.join(dir, name)).filter((p) => fs.statSync(p).isDirectory() && (fs.existsSync(path.join(p, 'manifest.json')) || fs.existsSync(path.join(p, 'case-in-progress.json'))));
      if (!roots.length) throw new Error('The package does not contain a case directory');
      target = roots[0];
    }
    const result = await verifyCase(target);
    (rec.reviewedDirs = rec.reviewedDirs || []).push(target);
    const viewer = ['case-viewer.html', 'report.html'].map((name) => path.join(target, name)).find((p) => fs.existsSync(p)) || null;
    return { ok: true, caseDir: target, extracted: Boolean(extracted), viewerPath: viewer, result };
  } catch (error) { if (extracted) { try { fs.rmSync(extracted, { recursive: true, force: true }); } catch (_) { /* ignore */ } } return { ok: false, error: error.message }; }
});
// F36: the sample case is built from made-up events (lib/sample-case.js) into a new temporary folder and opened like any viewer; it has no journal and no seal
ipcMain.handle('open-sample-case', async () => { const { buildSampleCase } = require('../lib/sample-case'); const s = buildSampleCase(); /* earlier sample folders from this app are removed first; each holds only the two generated pages */ for (const old of rec.sampleDirs || []) { try { fs.rmSync(old, { recursive: true, force: true }); } catch (_) { /* a browser may still hold it */ } } const dir = fs.mkdtempSync(path.join(app.getPath('temp'), 'fwr-sample-')); rec.sampleDirs = [dir]; const file = path.join(dir, 'case-viewer.html'); fs.writeFileSync(file, require('../lib/report').renderReport(s.manifest, s.events, [], { caseDir: dir })); fs.writeFileSync(path.join(dir, 'report.html'), require('../lib/case-report').renderCaseReport(s.manifest, s.events, [], { caseDir: dir })); const err = await shell.openPath(file); if (err) throw new Error(err); return { ok: true, events: s.events.length }; });
app.on('will-quit', () => { for (const d of rec.sampleDirs || []) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* best effort */ } } });
ipcMain.handle('open-viewer', async (event, viewerPath) => {
  const target = knownPath(viewerPath); if (!['case-viewer.html', 'report.html', 'report.pdf'].includes(path.basename(target).toLowerCase()) || !fs.existsSync(target) || !fs.statSync(target).isFile()) throw new Error('Only a case viewer or report can be opened');
  const real = fs.realpathSync(target); knownPath(real);
  // A viewer inside a package someone else supplied was written by whoever made the package. The seal cannot prove otherwise, so the analyst decides.
  const foreign = [...(rec.reviewTempDirs || []), ...(rec.reviewedDirs || [])].map((r) => path.resolve(r)).some((r) => real.startsWith(`${r}${path.sep}`)) && path.dirname(real) !== (rec.lastCaseDir ? path.resolve(rec.lastCaseDir) : '');
  if (foreign) { const choice = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), { type: 'warning', buttons: ['Cancel', 'Open anyway'], defaultId: 0, cancelId: 0, title: 'Viewer from an opened package', message: 'This viewer file is part of the package you opened.', detail: 'The recorder did not write it in this session, and a package can be edited by whoever sent it. It will open in your default browser as an ordinary local web page. Open it only if you trust where the package came from.' }); if (choice.response !== 1) return 'cancelled'; }
  return shell.openPath(real);
});
/** Every frame's preload asks for its tab's hook nonce (webContents.send reaches the main frame only, and iframes run hooks too). */
// The current value of a sensitive field, from a page's preload (isolated world; the page cannot reach this). Kept in memory only.
/** The event a secret-watch finding is journaled as: typed text sent, a hash of it sent, or typed text a script stored. */
/* The page-text watcher also finds the page's markup (kind 'markup') */ function pageTextType(f) { return f && f.kind === 'markup' ? 'page-markup-sent' : 'page-text-sent'; }
function secretEventType(f) { return f.kind === 'ordinary-encrypted' ? 'typed-text-sent-encrypted' : f.kind === 'encrypted-content' ? 'encrypted-page-content-sent' : f.kind === 'hash' ? 'typed-value-hash-sent' : f.kind === 'stored' ? 'typed-text-stored' : f.kind === 'encrypted' ? 'typed-text-encrypted' : 'typed-secret-sent'; }
ipcMain.on('fwr-value-probe', (event, probe) => { try { if (!rec.valueWatch || !probe || typeof probe !== 'object') return; const who = resolveContents(event.sender && event.sender.id); if (!who || !who.tab_id || who.tab_id === 'unknown') return; if (rec.secretWatch && typeof probe.value === 'string') { for (const f of rec.secretWatch.stored({ tabId: who.tab_id, kind: probe.kind === 'cookie' ? 'cookie' : 'storage', store: String(probe.store || ''), key: String(probe.key || ''), text: probe.value })) record('typed-text-stored', f); } rec.valueWatch.note(who.tab_id, { kind: String(probe.kind || ''), store: String(probe.store || ''), key: String(probe.key || ''), value: String(probe.value || ''), valueHash: String(probe.value_hash || ''), pageUrl: String(probe.page_url || '') }); } catch (_) { /* best effort */ } });
// What a page sent over a WebRTC data channel or WebTransport (app/page-hooks.js probeOut), from its preload. In memory only, never journaled.
// what a peer-channel message is, when it is the page's content: read from text (a binary message arrives here decoded as UTF-8, so an
// image is known by the readable part of its signature)
function peerContentKind(text) {
  try { const t = String(text || ''); if (t.length < 12) return null;
    if (t.slice(1, 8) === 'PNG' + String.fromCharCode(13, 10, 26, 10) && t.indexOf('IHDR') > 0 && t.indexOf('IHDR') < 24) return { kind: 'image', format: 'PNG' };
    if ((t.slice(0, 6) === 'GIF87a' || t.slice(0, 6) === 'GIF89a') && t.length >= 64) return { kind: 'image', format: 'GIF' };
    if (t.slice(0, 4) === 'RIFF' && t.indexOf('WEBP') >= 5 && t.indexOf('WEBP') <= 12) return { kind: 'image', format: 'WEBP' };
    { const j = t.indexOf('JFIF'); const x = t.indexOf('Exif'); const at = j >= 0 && (x < 0 || j < x) ? j : x; if (at >= 4 && at <= 8 && t.charCodeAt(0) === 0xfffd && t.charCodeAt(1) === 0xfffd && t.length >= 64) return { kind: 'image', format: 'JPEG' }; }
    const k = pageContentKind(t); if (k) return { kind: k === 'an HTML document' ? 'html' : k === 'a serialized page tree (DOM)' ? 'dom-tree' : 'replay-events', words: k };
    return null; } catch (_) { return null; }
}
ipcMain.on('fwr-out-probe', (event, probe) => { try {
  if (!rec.activeCase || !probe || typeof probe !== 'object' || typeof probe.text !== 'string') return; const who = resolveContents(event.sender && event.sender.id); if (!who || !who.tab_id || who.tab_id === 'unknown') return; const tabId = who.tab_id;
  /* What a script put into a stream (gathered per stream by the page hook): kept here for 30 s, compared with typed text only when a request with a streamed body leaves from that tab (watchStreamedBody) */ if (probe.channel === 'stream-chunk') { const list = (rec.streamChunks = rec.streamChunks || new Map()).get(tabId) || []; const now = Date.now(); list.push({ label: String(probe.label || '').slice(0, 40), text: probe.text.slice(0, 8192), at: now }); while (list.length && (now - list[0].at > 30000 || list.length > 400)) list.shift(); rec.streamChunks.set(tabId, list); return; }
  const channel = { 'webrtc-datachannel': 'WebRTC data-channel', 'webtransport-stream': 'WebTransport stream', 'webtransport-datagram': 'WebTransport datagram', 'post-message': 'message between windows', 'message-port': 'message through a MessageChannel port' }[probe.channel]; if (!channel) return;
  const rtc = probe.channel === 'webrtc-datachannel'; const port = probe.channel === 'message-port'; const pm = probe.channel === 'post-message' || port; /* A port that came with a message from another origin */ const label = String(probe.label || '').slice(0, 80); const text = probe.text.slice(0, 8192); const at = Date.now();
  /* matched 300 ms later: the journaled traffic event travels through the host page, the probe comes straight here */
  setTimeout(() => { try {
    if (!rec.activeCase) return; const ch = (rec.channelState || {})[tabId + '|' + (rtc ? 'dc:' : pm ? 'pm:' : 'wt:') + label] || {};
    const server = !rtc && /^https:\/\//i.test(ch.url || '') ? ch.url : '';
    /* A message one window posted to another origin's window or frame (the label is sender>receiver): only typed text is looked for in it, and the receiving origin is where it went */ if (pm) { const cut = label.indexOf('>'); const from = cut >= 0 ? label.slice(0, cut) : label; const into = cut >= 0 ? label.slice(cut + 1) : ''; const tailPm = port ? 'The message is not in the case: messages through a MessageChannel port are not journaled; the port came to that frame with a message from ' + from + ', and the match was made in memory when the frame received it.' + (ch.lastEvent ? ' The cited event is the most recent message recorded from ' + from + ' into that frame (one of them brought the port).' : ' No message from ' + from + ' into that frame had been recorded when the match was made.') : 'The message is not in the case: the recorder keeps samples of messages between windows (at most 300 characters each, and the first five from each sender); the match was made in memory when the frame received it.' + (ch.lastEvent ? ' The cited event is the most recent message recorded from ' + from + ' into that frame.' : ' No message from ' + from + ' into that frame had been recorded when the match was made.'); const pp = { tabId, where: (port ? 'in a message sent through a MessageChannel port from ' : 'in a message posted from ') + from + ' to a frame of ' + (into || 'another origin'), text, url: /^https?:\/\//i.test(into) ? into + '/' : 'postmessage:' + into, refEventId: ch.lastEvent || null, peer: false, rtc: false, message: true, probe: true, at }; if (rec.secretWatch) for (const f of rec.secretWatch.outgoing(pp)) record(secretEventType(f), { ...f, message_kept: false, via_port: port || undefined, posted_from: from, posted_to: into || 'another origin', channel_note: tailPm, note: String(f.note || '').replace(/[;.]?\s*the request it cites is journaled as it was sent\.?/i, '. ' + tailPm) }); /* The page's content (an HTML document, a serialized page tree, session-replay events) passed to another origin's frame: a snapshot can be handed over before an encrypted upload. Pictures are not read here */ const pkm = peerContentKind(text); if (pkm && pkm.kind !== 'image') { const ck = tabId + (port ? '|port|' : '|pm|') + label + '|' + pkm.kind; const seenN = (rec.peerContent = rec.peerContent || new Map()).get(ck) || 0; rec.peerContent.set(ck, seenN + 1); if (seenN < 20) record('page-content-sent-over-channel', { tab_id: tabId, channel: port ? 'message-port' : 'post-message', channel_label: label, content_kind: pkm.kind, message_bytes: Number(probe.bytes) || undefined, read_chars: text.length, url: pp.url, host: (() => { try { return new URL(into).hostname; } catch (_) { return undefined; } })(), posted_from: from, posted_to: into || 'another origin', ref_event_id: ch.lastEvent || undefined, occurrence: seenN + 1, message_kept: false, note: (port ? 'A message sent through a MessageChannel port from ' : 'A message posted from ') + from + ' to a frame of ' + (into || 'another origin') + ' holds ' + pkm.words + ', read from its first ' + text.length + ' characters. ' + tailPm + (seenN === 19 ? ' This is the 20th such message from that sender into that frame; later ones are not journaled.' : '') }); } return; }
    const p = { tabId, where: 'in a ' + channel + ' message', text, url: server || ((rtc ? 'webrtc-datachannel:' : 'webtransport:') + label), refEventId: ch.lastEvent || null, peer: !server, rtc, message: true, at };
    const tail = 'The message is not in the case: the recorder keeps samples of ' + channel + ' traffic (at most 300 characters each, and only some messages); the match was made in memory when the page sent it.' + (ch.lastEvent ? ' The cited event is the most recent traffic event recorded for this ' + (rtc ? 'data channel (“' + label + '”)' : 'WebTransport connection') + '.' : ' No traffic event for this channel had been recorded when the match was made.');
    const fix = (f) => ({ ...f, message_kept: false, channel_note: tail, note: String(f.note || '').replace(/[;.]?\s*the request it cites is journaled as it was sent\.?/i, '. ' + tail) });
    if (rec.secretWatch) for (const f of rec.secretWatch.outgoing(p)) record(secretEventType(f), fix(f));
    if (rec.valueWatch) for (const f of rec.valueWatch.outgoing(p)) record('stored-value-sent', noTypedHash(fix(f)));
    if (rec.clipWatch) for (const f of rec.clipWatch.outgoing(p)) record('clipboard-text-sent', fix(f));
    if (rec.pageTextWatch) for (const f of rec.pageTextWatch.outgoing(p)) record(pageTextType(f), fix(f));
    // A message that is the page's content (an HTML document, a serialized page tree, session-replay events, or the start of a
    // picture): these channels bypass the HTTP journal and only samples of their traffic are kept, so what a message is has to be read
    // here, from the first 8,192 characters the page hook hands over; the message itself is not kept
    const pk = peerContentKind(text); if (pk) { const ck = tabId + '|' + probe.channel + '|' + label + '|' + pk.kind; const seenN = (rec.peerContent = rec.peerContent || new Map()).get(ck) || 0; rec.peerContent.set(ck, seenN + 1);
      if (seenN < 20) record('page-content-sent-over-channel', { tab_id: tabId, channel: probe.channel, channel_label: label, content_kind: pk.kind, format: pk.format || undefined, message_bytes: Number(probe.bytes) || undefined, read_chars: text.length, url: p.url, host: server ? (() => { try { return new URL(server).hostname; } catch (_) { return undefined; } })() : undefined, peer: !server, ref_event_id: ch.lastEvent || undefined, occurrence: seenN + 1, message_kept: false, note: 'A ' + channel + ' message the page sent ' + (pk.kind === 'image' ? 'starts as ' + pk.format + ' image data does' : 'holds ' + pk.words) + ', read from its first ' + text.length + ' characters. ' + tail + (seenN === 19 ? ' This is the 20th such message on this channel; later ones are not journaled.' : '') }); }
  } catch (_) { /* best effort */ } }, 300);
} catch (_) { /* best effort */ } });
// A Web Crypto encrypt call (app/page-hooks.js), from its preload: a copy of what went in and what came out, in memory only. The call
// is journaled with the algorithm, the sizes and the calling script, never the bytes (the first 200 calls on a tab, then only calls
// whose input held typed text). The input is matched against what was typed into sensitive fields on that tab; when it holds such
// text, typed-text-encrypted is recorded and the output is looked for in what the page sends (app/secret-watch.js).
ipcMain.on('fwr-crypto-probe', (event, probe) => { try { const who = resolveContents(event.sender && event.sender.id); if (!who || !who.tab_id || who.tab_id === 'unknown') return; onCryptoProbe(who.tab_id, probe); } catch (_) { /* best effort */ } });
// The same call made in a worker (app/cdp-instrumentation.js worker hooks, through the DevTools binding): `where` names the worker.
function onCryptoProbe(tabId, probe, where) { try {
  if (!rec.activeCase || !probe || typeof probe !== 'object' || !tabId) return;
  const w = where && typeof where === 'object' ? { target_type: String(where.target_type || '').slice(0, 40) || undefined, target_url: String(where.target_url || '').slice(0, 2000) || undefined, target_id: String(where.target_id || '').slice(0, 80) || undefined, target_session_id: String(where.target_session_id || '').slice(0, 80) || undefined, source_id: 'worker.hooks' } : null;
  const buf = (b) => { try { return b ? Buffer.from(b.buffer ? Buffer.from(b.buffer, b.byteOffset || 0, b.byteLength) : b).subarray(0, 65536) : Buffer.alloc(0); } catch (_) { return Buffer.alloc(0); } };
  const input = buf(probe.input); const output = buf(probe.output); const outputAlt = buf(probe.output_alt); const algorithm = String(probe.algorithm || '').slice(0, 40);
  const matches = rec.secretWatch && input.length ? rec.secretWatch.encryptedInput(tabId, input.toString('utf8')) : [];
  const counts = rec.cryptoCalls || (rec.cryptoCalls = new Map()); const n = (counts.get(tabId) || 0) + 1; counts.set(tabId, n);
  // What the call was given, when it is the page's content (an HTML document, a serialized page tree, session-replay events)
  let contentKind = null; try { contentKind = input.length ? pageContentKind(input.toString('utf8')) : null; } catch (_) { contentKind = null; }
  if (n > 200 && !matches.length && !contentKind) return;
  const inBytes = Number(probe.input_bytes) || input.length; const outBytes = Number(probe.output_bytes) || output.length; const held = Number(probe.held_ms) > 0 ? Math.min(Math.round(Number(probe.held_ms)), 5000) : 0;
  const caller = Array.isArray(probe.caller) ? probe.caller.slice(0, 8).map((x) => ({ fn: String(x && x.fn || '').slice(0, 120), url: String(x && x.url || '').slice(0, 600), line: Number(x && x.line) || 0, col: Number(x && x.col) || 0 })) : undefined;
  // a call to a page-script library (CryptoJS; JSEncrypt; sjcl, tweetnacl and JSEncrypt encryptLong; node-forge) is journaled under its own type, named by the function the page called
  const api = typeof probe.api === 'string' && /^(?:CryptoJS\.[A-Za-z0-9]{2,16}\.encrypt|JSEncrypt\.prototype\.encrypt(?:Long)?|sjcl\.encrypt|nacl\.secretbox|nacl\.box(?:\.after)?|forge\.cipher\.createCipher|forge\.pki\.publicKey\.encrypt)$/.test(probe.api) ? probe.api : null;
  const saved = record(api ? 'script-crypto-encrypt' : 'web-crypto-encrypt', { tab_id: tabId, page_url: String(probe.page_url || '').slice(0, 2000), algorithm: algorithm || undefined, api: api || undefined, input_is: contentKind || undefined, input_bytes: inBytes, output_bytes: outBytes, input_read: input.length < inBytes ? input.length : undefined, call_on_tab: n, caller, journaled_after_ms: held || undefined, ...(w || {}), note: (w ? 'A script in a ' + (w.target_type === 'worker' ? 'Web Worker' : String(w.target_type || 'worker').replace('_', ' ')) + ' called ' + (api || 'crypto.subtle.encrypt') : 'A script called ' + (api || 'crypto.subtle.encrypt')) + (algorithm && !api ? ' (' + algorithm + ')' : '') + ' with ' + inBytes + ' bytes and got ' + outBytes + ' bytes back. Neither is kept; the recorder compared them in memory with what was typed into sensitive fields and with what the page sent.' + (n === 200 ? ' This is the 200th call on this tab: later calls are journaled only when their input held typed text.' : '') + (held ? ' The call was journaled ' + held + ' ms after it was made: a key had just been pressed, and the recorder waited to learn whether an input event followed it.' : '') });
  if (saved && contentKind && rec.secretWatch) { try { for (const f of rec.secretWatch.encryptedContent({ tabId, content: contentKind, inputBytes: inBytes, output, outputAlt: outputAlt.length ? outputAlt : undefined, outputBytes: outBytes, algorithm, api, refEventId: saved.event_id })) record(secretEventType(f), f); } catch (_) { /* derived; the call above is the record */ } }
  if (!saved || !matches.length || !rec.secretWatch) return;
  for (const f of rec.secretWatch.encrypted({ tabId, matches, output, outputAlt: outputAlt.length ? outputAlt : undefined, outputBytes: outBytes, algorithm, api, refEventId: saved.event_id })) record(secretEventType(f), f);
} catch (_) { /* best effort */ } }
// Text a page read from the clipboard, from its preload (isolated world). Kept in memory only, never journaled.
ipcMain.on('fwr-clip-probe', (event, probe) => { try { if (!rec.clipWatch || !probe || typeof probe !== 'object' || typeof probe.text !== 'string') return; const who = resolveContents(event.sender && event.sender.id); if (!who || !who.tab_id || who.tab_id === 'unknown') return; for (const f of rec.clipWatch.note(who.tab_id, { text: probe.text, pageUrl: String(probe.page_url || '') })) record('clipboard-text-sent', f); } catch (_) { /* best effort */ } });
// The characters of a row of one-character boxes (app/page-preload.js codeProbe), in memory only: SecretWatch joins them and looks
// for the code in what the page sends (app/code-boxes.js)
ipcMain.on('fwr-code-probe', (event, probe) => { try { if (!rec.secretWatch || !probe || typeof probe !== 'object' || !Array.isArray(probe.chars)) return; const who = resolveContents(event.sender && event.sender.id); if (!who || !who.tab_id || who.tab_id === 'unknown') return; for (const f of rec.secretWatch.noteGroup(who.tab_id, { at: Number(probe.at) || undefined, pageUrl: safeContentsUrl(event.sender), kind: probe.kind === 'keypad' ? 'keypad' : 'boxes', group_id: String(probe.group_id || '') + '|' + String(probe.page_url || '').slice(0, 200), label: String(probe.label || ''), chars: probe.chars.slice(0, probe.kind === 'keypad' ? 64 : 8).map((c) => String(c || '')), entered: Array.isArray(probe.entered) ? probe.entered.slice(0, 64) : [], names: Array.isArray(probe.names) ? probe.names.slice(0, 8).map((n) => String(n || '')) : [] })) record(secretEventType(f), f); } catch (_) { /* best effort */ } });
ipcMain.on('fwr-secret-probe', (event, probe) => { try { if (!rec.secretWatch || !probe || typeof probe !== 'object') return; const who = resolveContents(event.sender && event.sender.id); if (!who || !who.tab_id || who.tab_id === 'unknown') return; /* A run of keys that gave no input event (app/page-preload.js keyRun); `ordinary` marks keys that are in the journal */ const ordinary = probe.key_run === true && probe.ordinary === true; if (ordinary && String(probe.value || '').length < 8) return; for (const f of rec.secretWatch.note(who.tab_id, { pageUrl: safeContentsUrl(event.sender), label: String(probe.label || ''), value: String(probe.value || ''), sensitive: ordinary ? false : undefined, keyRun: probe.key_run === true, at: Number(probe.at) || undefined })) record(secretEventType(f), f); } catch (_) { /* best effort */ } });
ipcMain.on('fwr-get-hook-nonce-sync', (event) => { try { const who = resolveContents(event.sender && event.sender.id); const tab = who && rec.tabs.get(who.tab_id); event.returnValue = tab ? tab.hookNonce : null; } catch (_) { event.returnValue = null; } });
ipcMain.handle('fwr-get-hook-nonce', (event) => { const who = resolveContents(event.sender?.id); const tab = who && rec.tabs.get(who.tab_id); return tab ? tab.hookNonce : null; });
/** Files inside a sealed (or reviewed) case that can be handed over: downloads first, then captured bodies and other artifacts. Read-only. */
ipcMain.handle('list-case-files', (_event, caseDir) => {
  const dir = knownPath(caseDir); const manifestPath = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return { ok: false, error: 'This case has no manifest yet (unsealed); recover or finish it first.' };
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const files = (manifest.artifacts || []).filter((a) => a.artifact_id && a.path).map((a) => ({ artifact_id: a.artifact_id, kind: a.kind, name: a.name, mime: a.mime, size: a.size, sha256: a.sha256, source_url: a.metadata?.source_url || a.source_url || '', present: fs.existsSync(path.join(dir, a.path)) }));
  const order = { download: 0, 'response-body': 1 };
  files.sort((x, y) => (order[x.kind] ?? 2) - (order[y.kind] ?? 2) || String(x.name).localeCompare(String(y.name)));
  return { ok: true, case_id: manifest.case_id, files, counts: files.reduce((acc, f) => { acc[f.kind] = (acc[f.kind] || 0) + 1; return acc; }, {}) };
});
/** Export chosen artifacts as a password-protected zip next to a receipt; the case itself is never modified. */
/** A custom copy of the case report for a recipient: chosen sections, the analyst's own summary, optional withholding. Written outside the case. */
ipcMain.handle('build-custom-report', async (event, { caseDir, custom } = {}) => {
  const root = knownPath(caseDir); if (!root || !fs.existsSync(path.join(root, 'manifest.json'))) return { ok: false, error: 'That folder is not a case.' };
  const zlib = require('node:zlib'); const { renderCaseReport, REPORT_SECTIONS } = require('../lib/case-report');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  const gz = path.join(root, 'events.ndjson.gz'); const text = fs.existsSync(gz) ? zlib.gunzipSync(fs.readFileSync(gz)).toString('utf8') : fs.readFileSync(path.join(root, 'events.ndjson'), 'utf8');
  const events = text.split('\n').filter(Boolean).map((line) => { try { return JSON.parse(line); } catch (_) { return null; } }).filter(Boolean);
  let seal = null; try { seal = JSON.parse(fs.readFileSync(path.join(root, 'seal.json'), 'utf8')); } catch (_) { seal = null; }
  const known = new Set(REPORT_SECTIONS.map((s) => s[0])); const clean = (v, n) => String(v || '').slice(0, n);
  const options = { sections: Array.isArray(custom?.sections) ? custom.sections.filter((id) => known.has(id)) : null, reference: clean(custom?.reference, 200), preparedBy: clean(custom?.preparedBy, 200), preparedFor: clean(custom?.preparedFor, 200), analystSummary: clean(custom?.analystSummary, 20000), hideOperator: Boolean(custom?.hideOperator), hideSource: Boolean(custom?.hideSource), pictures: custom?.pictures !== false, defang: custom?.defang !== false };
  const owner = BrowserWindow.fromWebContents(event.sender);
  const picked = await dialog.showSaveDialog(owner, { title: 'Save the case report', defaultPath: path.join(app.getPath('downloads'), `${manifest.case_id}-report.pdf`), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (picked.canceled || !picked.filePath) return { ok: false, cancelled: true };
  const pdfPath = picked.filePath.replace(/\.pdf$/i, '') + '.pdf'; const htmlPath = pdfPath.replace(/\.pdf$/i, '.html');
  try {
    fs.writeFileSync(htmlPath, renderCaseReport(manifest, events, (manifest.artifacts || []).filter((a) => a.artifact_id), { caseDir: root, seal, custom: options }), { mode: 0o600 });
    const pdf = await require('./report-pdf').printReportPdf(htmlPath, manifest.case_id, { note: seal ? `copy for a recipient · case sealed ${String(seal.sealed_utc || '').replace('T', ' ').replace(/(\.\d+)?Z$/, ' UTC')} · manifest SHA-256 ${String(seal.manifest_sha256 || '').slice(0, 12)}` : (manifest.recovered ? 'copy for a recipient · recovered, not sealed' : 'copy for a recipient · not sealed') }); fs.writeFileSync(pdfPath, pdf, { mode: 0o600 });
    return { ok: true, pdfPath, htmlPath, bytes: pdf.length, sha256: require('node:crypto').createHash('sha256').update(pdf).digest('hex') };
  } catch (error) { return { ok: false, error: error.message }; }
});
ipcMain.handle('export-case-files', async (event, { caseDir, artifactIds, password, cipher } = {}) => {
  const dir = knownPath(caseDir);
  const ids = Array.isArray(artifactIds) ? artifactIds.map((v) => requireString(v, 'artifactId', 120)) : [];
  if (!ids.length) throw new Error('Choose at least one file');
  const pw = requireString(password, 'password', 512);
  const chosenCipher = cipher === 'zipcrypto' ? 'zipcrypto' : 'aes256';
  const owner = BrowserWindow.fromWebContents(event.sender) || rec.mainWindow;
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  const defaultName = `${manifest.case_id || 'case'}-evidence-${chosenCipher}.zip`;
  const picked = await dialog.showSaveDialog(owner, { title: 'Save encrypted evidence zip', defaultPath: path.join(app.getPath('downloads'), defaultName), filters: [{ name: 'Zip archive', extensions: ['zip'] }] });
  if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };
  const { exportCaseFiles } = require('../tools/export-files');
  const receipt = await exportCaseFiles({ caseDir: dir, outPath: picked.filePath, password: pw, cipher: chosenCipher, select: ids.join(',') });
  return { ok: true, zip: receipt.zip, receipt_path: receipt.receipt_path, members: receipt.members.map((m) => ({ name: m.name, size: m.size, sha256: m.sha256, hash_matches_case: m.hash_matches_case })), cipher: chosenCipher };
});
ipcMain.handle('choose-case-root', async (event) => { if (rec.activeCase) throw new Error('The save location cannot change while a case is being recorded'); const result = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { title: 'Choose where cases are saved', buttonLabel: 'Save cases here', defaultPath: rec.captureRoot || undefined, properties: ['openDirectory', 'createDirectory'] }); if (result.canceled || !result.filePaths[0]) return null; const chosen = path.resolve(result.filePaths[0]); const root = /[\\/]cases$/i.test(chosen) ? chosen : path.join(chosen, 'cases'); try { rec.captureRoot = useCaptureRoot(root); } catch (error) { throw new Error(`That folder cannot be written to: ${error.message}`); } if (!process.env.FWR_CASE_ROOT) writeSettings({ caseRoot: rec.captureRoot }); return { root: rec.captureRoot }; });
ipcMain.handle('popup-window-close', (event) => { const windowId = senderWindowId(event); const entry = rec.windows.get(windowId); if (entry && entry.kind === 'popup') entry.browserWindow.close(); return true; });

/** Browser storage of earlier cases (cookies, cache) must not outlive them: every case gets a fresh partition, and old ones are deleted before any session opens. */
function removeStalePartitions() { try { const dir = path.join(app.getPath('userData'), 'Partitions'); for (const name of fs.readdirSync(dir)) { if (/^fwr-/i.test(name)) { try { fs.rmSync(path.join(dir, name), { recursive: true, force: true }); } catch (_) { /* in use or already gone */ } } } } catch (_) { /* no partitions yet */ } }
app.whenReady().then(() => {
  removeStalePartitions();
  startStallWatch();
  Menu.setApplicationMenu(null); // no reload/devtools/close/quit accelerators reachable from page keystrokes
  rec.captureRoot = resolveCaptureRoot();
  createRecorderWindow({ kind: 'main' });
  if (process.env.FWR_SMOKE_RECORD_MS) {
    // Packaged-build recording smoke: start a blank case through the real UI, record briefly, finish, verify, report, exit.
    (async () => {
      const facts = { ok: false, packaged: app.isPackaged, stage: 'ui' };
      try {
        const win = rec.mainWindow; const ui = (code) => win.webContents.executeJavaScript(code);
        const until = async (fn, ms, label) => { const start = Date.now(); while (Date.now() - start < ms) { let v = null; try { v = await fn(); } catch (_) { v = null; } if (v) return v; await new Promise((r) => setTimeout(r, 150)); } throw new Error(`timeout: ${label}`); };
        await until(() => ui('document.readyState === "complete" && !!window.fwr'), 60000, 'ui ready');
        await until(() => ui('!document.querySelector("#startBtn").disabled && document.querySelectorAll("#profile option").length > 0'), 60000, 'intake populated');
        facts.stage = 'start'; await ui(`document.querySelector("#mode").value = "full"; if (${JSON.stringify(process.env.FWR_SMOKE_PROFILE || '')}) document.querySelector("#profile").value = ${JSON.stringify(process.env.FWR_SMOKE_PROFILE || '')}; document.querySelector("#initialUrl").value = ${JSON.stringify(process.env.FWR_SMOKE_URL || '')}; document.querySelector("#startBtn").click()`);
        await until(() => ui('document.querySelector("#caseIdLabel").textContent.startsWith("CASE-")'), 60000, 'case start');
        await new Promise((r) => setTimeout(r, Number(process.env.FWR_SMOKE_RECORD_MS)));
        if (process.env.FWR_SMOKE_CLICK) { /* diagnostic: a trusted click at an offset inside the first element matching a selector, then wait */ const pause = (ms) => new Promise((r) => setTimeout(r, ms)); const tab = [...rec.tabs.values()][0]; const [sel, off] = process.env.FWR_SMOKE_CLICK.split('@'); const [ox, oy] = (off || '0,0').split(',').map(Number); const rect = await tab.contents.executeJavaScript(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return null; const b = el.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; })()`).catch(() => null); if (rect) { const x = Math.round(rect.x + ox), y = Math.round(rect.y + oy); for (let i = 6; i >= 1; i--) { tab.contents.sendInputEvent({ type: 'mouseMove', x: x - i * 9, y: y + i * 5 }); await pause(35); } tab.contents.sendInputEvent({ type: 'mouseMove', x, y }); await pause(180); tab.contents.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 }); await pause(70); tab.contents.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 }); facts.clicked = { x, y, rect }; await pause(Number(process.env.FWR_SMOKE_AFTER_CLICK_MS || 10000)); } else facts.clicked = null; }
        await ui(`window.fwr.captureScreenshot({ tabId: document.querySelector("webview").dataset.tabId, reason: "smoke-final" })`).catch(() => {});
        facts.stage = 'finish'; await ui('window.confirm = () => true; document.querySelector("#finishBtn").click()');
        await until(() => ui('document.querySelector("#finishResult")?.textContent.includes("sealed")'), 120000, 'finish');
        const { verifyCase } = require('../lib/case-verifier');
        const cases = fs.readdirSync(rec.captureRoot).filter((n) => n.startsWith('CASE-') && fs.statSync(path.join(rec.captureRoot, n)).isDirectory());
        const caseDir = path.join(rec.captureRoot, cases.sort().pop());
        const verified = await verifyCase(caseDir);
        const manifest = JSON.parse(fs.readFileSync(path.join(caseDir, 'manifest.json'), 'utf8'));
        Object.assign(facts, { ok: verified.valid && verified.sealed, stage: 'done', case_dir: caseDir, valid: verified.valid, sealed: verified.sealed, issues: verified.issues, events: manifest.event_count, video: manifest.video_tracks.map((t) => ({ window: t.window_id, status: t.status, frames: t.frame_count })), netlog: manifest.capture_health.sources.netlog?.status, acquisition: manifest.capture_health.summary.overall });
      } catch (error) { facts.error = error.message; try { facts.toast = await rec.mainWindow.webContents.executeJavaScript('document.querySelector("#toast")?.textContent || ""'); facts.status = await rec.mainWindow.webContents.executeJavaScript('document.querySelector("#statusHint")?.textContent || ""'); } catch (_) { /* ignore */ } }
      process.stdout.write(`${JSON.stringify(facts)}\n`); app.exit(facts.ok ? 0 : 3);
    })();
  }
  if (process.env.FWR_SMOKE_QUIT_MS) {
    // Packaged-build smoke: report runtime facts and exit without recording anything.
    setTimeout(() => { const { ffmpegPath } = require('./video-capture'); const ffmpeg = ffmpegPath(); let ffmpegRuns = false; try { const probe = require('node:child_process').spawnSync(ffmpeg, ['-version'], { encoding: 'utf8', timeout: 10000 }); ffmpegRuns = probe.status === 0 && /ffmpeg version/.test(probe.stdout || ''); } catch (_) { ffmpegRuns = false; } const facts = { ok: true, packaged: app.isPackaged, version: app.getVersion(), electron: process.versions.electron, chromium: process.versions.chrome, ffmpeg_path: ffmpeg, ffmpeg_exists: Boolean(ffmpeg && fs.existsSync(ffmpeg)), ffmpeg_runs: ffmpegRuns, windows: BrowserWindow.getAllWindows().length, ui_loaded: Boolean(rec.mainWindow && !rec.mainWindow.webContents.isLoading()), capture_root: rec.captureRoot }; process.stdout.write(`${JSON.stringify(facts)}\n`); app.exit(facts.ffmpeg_runs && facts.windows === 1 ? 0 : 3); }, Number(process.env.FWR_SMOKE_QUIT_MS));
  }
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createRecorderWindow({ kind: 'main' }); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin' || process.env.FWR_E2E) app.quit(); });
app.on('before-quit', (event) => { if (rec.finishing) { event.preventDefault(); return; } if (rec.activeCase) record('app-quit', { sealed: false, reason: 'before-quit-with-active-case' }); for (const dir of rec.reviewTempDirs || []) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ } } });
app.on('select-client-certificate', (event, webContents, url, list, callback) => { event.preventDefault(); try { if (rec.activeCase) { const who = resolveContents(webContents && webContents.id); record('client-certificate-requested', { tab_id: (who && who.tab_id) || undefined, url: String(url || '').slice(0, 2000), offered_by_system: Array.isArray(list) ? list.length : 0, decision: 'none-presented', note: 'the site asked for a client certificate; the recorder presents none' }); } } catch (_) { /* never present one */ } callback(); });
app.on('web-contents-created', (_event, contents) => { contents.on('will-attach-webview', (event, webPreferences, params) => { if (!rec.activeCase || !rec.partition) { event.preventDefault(); return; } /* no page is loaded outside a case */ if (params && params.src && params.src !== 'about:blank') { event.preventDefault(); return; } /* a tab starts blank; the main process loads addresses after checking them */ webPreferences.partition = rec.partition; if (params) params.partition = rec.partition; webPreferences.sandbox = true; webPreferences.webSecurity = true; webPreferences.allowRunningInsecureContent = false; webPreferences.nodeIntegration = false; webPreferences.nodeIntegrationInWorker = false; webPreferences.contextIsolation = true; webPreferences.plugins = true; /* Chromium's built-in PDF viewer: lures are often PDFs, and without it the tab stays blank */ webPreferences.nodeIntegrationInSubFrames = true; /* run the isolated-world instrumentation in cross-origin iframes too (no Node access is granted) */ delete webPreferences.preloadURL; webPreferences.preload = path.join(__dirname, 'page-preload.js'); }); });

module.exports = { rec, createRecorderWindow, startCase, finishCase, registerTab, closeTab, requestPopup, resolveCaptureRoot };
