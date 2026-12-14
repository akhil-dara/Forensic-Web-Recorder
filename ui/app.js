'use strict';
/* Recorder UI: main window (tabs + evidence panel) and popup-window mode (single page). */
const $ = (id) => document.getElementById(id);
const CM = window.FWRCaseModel;
const state = { info: null, profiles: [], session: null, tabs: new Map(), activeTabId: null, kind: 'main', startedAt: null, timer: null, eventsTotal: 0, artifactsTotal: 0, feed: [], panelOpen: true, panelTab: 'analysis', story: null, observations: [], pendingMenu: null, finishing: false, tabCounter: 0 };

function toast(message, variant = '') { const el = $('toast'); el.textContent = message; el.className = `toast ${variant}`; clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.add('hidden'), variant === 'error' ? 8000 : 4500); }
function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function el(tag, attrs, ...children) { const node = document.createElement(tag); if (attrs) for (const [k, v] of Object.entries(attrs)) { if (v === null || v === undefined || v === false) continue; if (k === 'class') node.className = v; else if (k === 'text') node.textContent = v; else if (k.startsWith('on')) node.addEventListener(k.slice(2), v); else node.setAttribute(k, v === true ? '' : v); } for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child); return node; }
function safeUrl(url) { const text = CM.refang ? CM.refang(url) : String(url || '').trim(); if (!text) return 'about:blank'; if (/^(javascript|vbscript|data):/i.test(text)) { toast('Script and data URLs cannot be entered directly; they would execute in the recorder tab without a page origin.', 'error'); return 'about:blank'; } if (/^[a-z][a-z0-9+.-]*:/i.test(text)) return text; if (/\s/.test(text) || !/^[^\/?#]*[.:][^\/?#]*|^localhost([:\/]|$)/i.test(text)) { toast('That is not a web address. Enter one like example.com or https://example.com/page. The recorder does not send what you type to a search engine.', 'error'); return 'about:blank'; } return `https://${text}`; }
function viewUrl(view, fallback = '') { try { return view?.getURL?.() || fallback || ''; } catch (_) { return fallback || ''; } }
function emit(event) { if (!state.session) return Promise.resolve(null); return window.fwr.recordEvent(event).catch(() => null); }
function pad(n) { return String(n).padStart(2, '0'); }
function elapsedText() { if (!state.startedAt) return '00:00:00'; const s = Math.floor((Date.now() - state.startedAt) / 1000); return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`; }
function relTime(iso) { if (!state.startedAt) return ''; const d = Date.parse(iso) - state.startedAt; const s = Math.floor(Math.max(0, d) / 1000); return `+${pad(Math.floor(s / 60))}:${pad(s % 60)}.${String(Math.max(0, d) % 1000).padStart(3, '0')}`; }

// ---------------------------------------------------------------- init
async function init() {
  state.info = await window.fwr.getAppInfo();
  state.kind = window.fwr.windowArgs.windowKind || state.info.windowKind || 'main';
  $('app').dataset.kind = state.kind;
  wireCommon();
  if (state.kind === 'popup') { await initPopupWindow(); return; }
  state.profiles = await window.fwr.getProfiles();
  $('profile').innerHTML = state.profiles.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`).join('');
  $('profile').onchange = () => { const custom = $('profile').value === 'custom'; $('customProfileFields').classList.toggle('hidden', !custom); };
  $('geoPreset').onchange = () => $('geoCustom').classList.toggle('hidden', $('geoPreset').value !== 'custom');
  showCaseRoot(state.info.captureRoot);
  $('chooseRootBtn').onclick = () => chooseCaseRoot(); $('chooseRootInline').onclick = () => chooseCaseRoot();
  $('startForm').addEventListener('submit', (event) => { event.preventDefault(); startCase(); });
  // Advanced groups show their current values while collapsed, so nothing is hidden, only folded away.
  const summarize = () => {
    const modeText = { full: 'Full forensic', standard: 'Standard bodies', minimal: 'Minimal triage' }[$('mode').value] || $('mode').value;
    $('sumCapture').textContent = `${modeText} · clipboard plaintext ${$('clipboardPlaintext').checked ? 'retained' : 'not retained'}${$('sealTimeStamp').checked ? ' · seal time-stamped' : ''}`;
    const pre = [...document.querySelectorAll('#preallow input:checked')].map((i) => i.value);
    $('sumPermissions').textContent = ($('permissionsMode').value === 'ask' ? 'Ask me for each request' : 'Deny every request') + (pre.length ? ` · pre-allowed: ${pre.join(', ')}` : '') + ' · all journaled';
    const geo = $('geoPreset'); const geoText = geo.value === 'none' ? 'no location' : geo.value === 'custom' ? `custom location ${$('geoLat').value}, ${$('geoLon').value}` : `location ${geo.options[geo.selectedIndex].textContent}`;
    $('sumSimulation').textContent = `${geoText} · passkeys ${$('simPasskeys').value === 'deny' ? 'denied' : 'simulated'} · devices ${$('simNearby').value === 'deny' ? 'denied' : 'simulated'} · synthetic camera/mic`;
    $('sumRoot').textContent = $('rootLabel').textContent;
    $('sumRootInline').textContent = state.info && state.info.captureRoot ? state.info.captureRoot : 'not chosen yet';  $('sumRootInline').title = (state.info && state.info.captureRoot) || ''; $('sumRootInline').classList.toggle('unset', !(state.info && state.info.captureRoot));
    // One plain-language line on the intake; the detail lives in the folded groups.
    const preCount = pre.length ? ` · ${pre.length} pre-allowed` : '';
    $('defaultsNote').textContent = `${modeText} · ${$('downloadPolicy').value === 'hash' ? 'downloads hashed only · ' : $('downloadPolicy').value === 'block' ? 'downloads blocked · ' : ''}${$('permissionsMode').value === 'ask' ? 'ask on permissions' : 'permissions denied'}${preCount} · ${$('simPasskeys').value === 'deny' && $('simNearby').value === 'deny' ? 'devices denied' : 'devices simulated'}${$('clipboardPlaintext').checked ? ' · clipboard kept' : ''}`;
  };
  // review finding F17 in the recording bar: the case ID is the value people quote, so it is shown whole and can be copied with a click or with Enter or Space. This is the analyst's own action in the recorder's window, not a page's.
  { const copyCaseId = async () => { const id = String($('caseIdLabel').textContent || '').trim(); if (!/^CASE-/.test(id)) return; try { await navigator.clipboard.writeText(id); toast('Case ID copied: ' + id, 'good'); } catch (_) { toast('Could not copy the case ID. It is ' + id, 'warn'); } }; $('caseIdLabel').addEventListener('click', copyCaseId); $('caseIdLabel').addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); copyCaseId(); } }); }
  $('settingsToggle').onclick = () => { const open = $('settingsPanel').classList.toggle('hidden') === false; $('settingsToggle').setAttribute('aria-expanded', String(open)); $('settingsToggle').querySelector('.settings-cta').textContent = open ? 'Done' : 'Customize'; };
  for (const id of ['mode', 'downloadPolicy', 'clipboardPlaintext', 'sealTimeStamp', 'permissionsMode', 'geoPreset', 'geoLat', 'geoLon', 'simPasskeys', 'simNearby']) $(id).addEventListener('change', summarize);
  document.querySelectorAll('#preallow input').forEach((i) => i.addEventListener('change', summarize));
  new MutationObserver(summarize).observe($('rootLabel'), { childList: true, characterData: true, subtree: true });
  summarize();
  $('startBtn').disabled = false; // intake is populated (profiles, evidence root); a click before this point would start a case with no profile
  $('sampleBtn').onclick = async () => { const out = $('sampleResult'); out.textContent = 'Opening…'; try { const r = await window.fwr.openSampleCase(); out.textContent = r && r.ok ? `Opened in your browser (${r.events} made-up events).` : ''; } catch (error) { out.textContent = `Could not open the sample: ${error.message}`; } };
  $('reviewBtn').onclick = async () => {
    const box = $('reviewResult'); box.classList.remove('hidden'); box.textContent = 'Verifying…';
    let outcome = null; try { outcome = await window.fwr.reviewExistingCase(); } catch (error) { outcome = { ok: false, error: error.message }; }
    if (!outcome) { box.classList.add('hidden'); return; }
    box.innerHTML = '';
    if (!outcome.ok) { box.appendChild(el('div', { class: 'row' }, el('span', { class: 'status', 'data-s': 'unavailable' }, 'error'), outcome.error)); return; }
    const r = outcome.result;
    box.appendChild(el('div', { class: 'row' }, el('b', { class: 'mono' }, r.case_id || 'case'), el('span', { class: 'status', 'data-s': r.valid ? 'captured' : 'dropped' }, r.valid ? 'integrity valid' : 'integrity failed'), el('span', { class: 'status', 'data-s': r.complete ? (r.sealed ? 'captured' : 'partial') : 'unavailable' }, r.complete ? (r.sealed ? 'sealed' : 'unsealed') : 'incomplete'), el('span', { class: 'status', 'data-s': r.acquisition?.overall || 'pending' }, 'acquisition ' + (r.acquisition?.overall || 'unknown'))));
    box.appendChild(el('div', { class: 'hint' }, `${r.event_count} events · ${r.checked_file_count} files checked` + ((r.video_tracks || []).length ? ` · video ${r.video_tracks.map((t) => `${t.status} (${t.frame_count} frames)`).join(', ')}` : ' · no video track') + (outcome.extracted ? ' · extracted from package to a temporary folder' : '')));
    if (r.time_stamp) box.appendChild(el('div', { class: 'row' }, el('span', { class: 'status', 'data-s': r.time_stamp.ok ? 'captured' : 'dropped' }, r.time_stamp.ok ? 'time-stamp good' : 'time-stamp not good'), el('span', { class: 'hint' }, r.time_stamp.ok ? `seal time-stamped ${String(r.time_stamp.gen_time || '').replace('T', ' ').replace(/(\.\d+)?Z$/, ' UTC')} by ${r.time_stamp.authority}${r.time_stamp.anchored ? '' : ' (an authority this program has no root for)'}` : 'seal.json.tsr does not hold for this seal; see the issues below')));
    if (r.issues?.length) box.appendChild(el('div', { class: 'issues' }, r.issues.slice(0, 12).join('\n') + (r.issues.length > 12 ? `\n… ${r.issues.length - 12} more` : '')));
    if (r.warnings?.length) box.appendChild(el('div', { class: 'hint' }, `${r.warnings.length} warning(s): ${r.warnings.slice(0, 3).join(' · ')}`));
    const actions = el('div', { class: 'row' });
    if (outcome.viewerPath) actions.appendChild(el('button', { class: 'btn primary', type: 'button', onclick: () => window.fwr.openViewer(outcome.viewerPath) }, 'Open offline viewer'));
    if (!r.complete && !outcome.extracted) actions.appendChild(el('button', { class: 'btn', type: 'button', onclick: async (ev) => { ev.target.disabled = true; try { const rec = await window.fwr.recoverCase(outcome.caseDir); toast(`Recovered ${rec.recovered.events} events and ${rec.recovered.artifacts} artifacts${rec.recovered.missing ? ` (${rec.recovered.missing} missing)` : ''}; the case stays unsealed.`, 'good'); outcome.viewerPath = rec.viewerPath; actions.insertBefore(el('button', { class: 'btn primary', type: 'button', onclick: () => window.fwr.openViewer(rec.viewerPath) }, 'Open recovered viewer'), actions.firstChild); ev.target.remove(); } catch (error) { toast(error.message, 'error'); ev.target.disabled = false; } }, title: 'Rebuild manifest and viewer from the journal of an interrupted recording; no seal is created' }, 'Recover unsealed case'));
    // The same hand-over choices as the Finish dialog, for a case opened later: a copy for a recipient, or the captured files.
    if (r.complete) actions.appendChild(el('button', { class: 'btn', type: 'button', title: 'For a manager, legal or a client: choose sections, add your summary, withhold the machine, operator and addresses', onclick: () => openReportDialog(outcome.caseDir) }, 'Report for a recipient…'));
    if (r.complete) actions.appendChild(el('button', { class: 'btn', type: 'button', title: 'For a peer or vendor: downloads and bodies in a password-protected zip with a hash receipt', onclick: () => openExportDialog(outcome.caseDir) }, 'Export captured files (password-protected zip)…'));
    actions.appendChild(el('button', { class: 'btn ghost', type: 'button', onclick: () => window.fwr.openCaseFolder(outcome.caseDir) }, 'Open folder'));
    box.appendChild(actions);
  };
  $('finishBtn').onclick = () => finishCase('analyst');
  $('noteBtn').onclick = openNote;
  $('panelBtn').onclick = togglePanel;
  $('healthChip').onclick = () => { if (!state.panelOpen) togglePanel(); showPanel('health'); };
  for (const button of document.querySelectorAll('.panel-tabs button')) button.onclick = () => showPanel(button.dataset.panel);
  window.fwr.onPopupRequested((popup) => { createTab(popup.url, popup.openerTabId, { popup: true, popupId: popup.popupId, disposition: popup.disposition, frameName: popup.frameName, background: popup.disposition === 'background-tab' }); });
  window.fwr.onPopupReused(({ tabId }) => { if (state.tabs.has(tabId)) activateTab(tabId); });
  window.fwr.onRequestFinish(() => finishCase('window-close'));
  window.fwr.onLiveFeed(onLiveFeed);
  if (window.fwr.onRecordingStalled) window.fwr.onRecordingStalled((g) => { const t = (iso) => new Date(iso).toISOString().slice(11, 19); toast(`The recorder did not run for ${Math.round(g.stalled_ms / 1000)} s (${t(g.from_utc)}–${t(g.to_utc)} UTC)${g.os_sleep ? ', while the computer slept' : ''}. Anything the pages did then may be missing; the gap is in the journal.`, 'bad'); });
  window.fwr.onHttpsUpgrade((u) => toast(u.outcome === 'fell-back' ? 'https did not load, so this is http as you typed it' : 'Opened over https, as Chrome and Edge would. Turn this off under Customize to open http as typed.', u.outcome === 'fell-back' ? 'warn' : 'good'));
  window.fwr.onDownloadStarted(showDownload); window.fwr.onDownloadEnded(endDownload); window.fwr.onDownloadCaptured(keptDownload); window.fwr.onDownloadHashed((d) => { const x = state.download && state.download.id === d.downloadId ? state.download : (state.download = { id: d.downloadId, name: d.name, runnable: RUNNABLE.test(d.name || ''), host: '' }); x.phase = 'hashed'; x.size = d.size; x.sha256 = d.sha256; renderDownloadBar(); });
  setInterval(() => { if (state.session) $('elapsed').textContent = elapsedText(); }, 1000);
  const url = new URLSearchParams(location.search).get('url'); if (url) $('initialUrl').value = url;
  if (state.info.caseId && state.info.partition) {
    // The renderer reloaded while a case was recording: re-adopt it so it can continue or be sealed.
    state.session = { caseId: state.info.caseId, partition: state.info.partition, root: state.info.captureRoot }; state.startedAt = Date.now();
    $('startPanel').classList.add('hidden'); $('browserPanel').classList.remove('hidden');
    for (const id of ['caseChip', 'counters', 'noteBtn', 'panelBtn', 'finishBtn']) $(id).classList.remove('hidden');
    $('caseIdLabel').textContent = state.info.caseId; $('brandSub').textContent = 'Case re-adopted after a UI reload';
    createTab('about:blank'); renderCasePanel();
    toast('The recorder UI reloaded while the case was recording. Previous tabs were closed and journaled; the case is still open; continue or Finish & seal.', 'error');
  }
  window.fwr.onCaseClosed((info) => { state.session = null; state.startedAt = null; state.finishing = false; $('brandSub').textContent = 'Case closed'; $('caseChip').querySelector('.rec-dot').style.animation = 'none'; toast(`Case closed: ${info?.message || info?.reason || ''}`, 'error'); });
  window.fwr.onFound(({ tabId, result }) => onFound(tabId, result || {}));
  window.fwr.onShortcut(({ shortcut }) => { const map = { escape: () => { hideContextMenu('escape'); $('noteDialog').classList.add('hidden'); $('helpDialog').classList.add('hidden'); }, 'toggle-panel': togglePanel, note: openNote, screenshot: () => $('screenshotBtn').click(), finish: () => finishCase('analyst'), address: () => { $('address').focus(); $('address').select(); }, 'new-tab': () => createTab('about:blank'), 'close-tab': () => { if (state.activeTabId) closeTab(state.activeTabId); }, reload: () => history('reload'), back: () => history('back'), forward: () => history('forward'), find: openFind, 'find-next': () => { if ($('findBar').classList.contains('hidden')) openFind(); else runFind(true, true); }, 'find-prev': () => runFind(false, true), 'zoom-in': () => zoomTab(1), 'zoom-out': () => zoomTab(-1), 'zoom-reset': () => zoomTab(0), 'focus-next': () => cycleFocus(1, 'page'), 'focus-prev': () => cycleFocus(-1, 'page') }; if (shortcut === 'escape') closeFind(); if (map[shortcut]) map[shortcut](); });
  window.fwr.onPermissionPrompt(showPermissionPrompt);
  window.fwr.onClipboardQuarantined(showQuarantined);
  window.fwr.onPermissionPromptClosed(({ promptId }) => { state.permissionQueue = (state.permissionQueue || []).filter((p) => p.promptId !== promptId); renderPermissionBar(); });
  window.fwr.onContextMenuClosed(({ menuId }) => { if (state.pendingMenu === menuId) { state.pendingMenu = null; $('contextMenu').classList.add('hidden'); document.removeEventListener('pointerdown', onOutsideMenu); } });
}

// Theme: follows the system unless the analyst picks day or night; remembered per machine.
const THEME_ICONS = { system: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor"/></svg>', light: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>', dark: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/></svg>' };
function themePref() { try { const t = localStorage.getItem('fwr-theme'); return t === 'light' || t === 'dark' ? t : 'system'; } catch (_) { return 'system'; } }
function applyTheme() { const t = themePref(); if (t === 'system') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t); const b = $('themeBtn'); if (b) { b.innerHTML = THEME_ICONS[t]; const label = { system: 'follows the system', light: 'day', dark: 'night' }[t]; b.title = `Theme: ${label} (click to change)`; b.setAttribute('aria-label', `Change theme, currently ${label}`); } }
applyTheme();
function wireCommon() { wireFeedMode();
  $('themeBtn').onclick = () => { const next = { system: 'light', light: 'dark', dark: 'system' }[themePref()]; try { localStorage.setItem('fwr-theme', next); } catch (_) { } applyTheme(); };
  $('viewportBtn').onclick = () => { const m = $('viewportMenu'); if (m.classList.contains('hidden')) { renderViewportMenu(); m.classList.remove('hidden'); } else m.classList.add('hidden'); };
  $('viewportApply').onclick = () => { const w = Number($('viewportW').value); const h = Number($('viewportH').value); if (!(w >= 200 && h >= 200 && w <= 7680 && h <= 7680)) { toast('Enter a width and height between 200 and 7680.', 'error'); return; } const touch = $('viewportTouch').checked; setViewport({ label: 'Custom', width: w, height: h, deviceScaleFactor: touch ? 2 : 1, mobile: touch, touch }); $('viewportMenu').classList.add('hidden'); };
  $('viewportRotate').onclick = () => { const w = $('viewportW').value; $('viewportW').value = $('viewportH').value; $('viewportH').value = w; };
  $('viewportMenu').addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); $('viewportMenu').classList.add('hidden'); $('viewportBtn').focus(); } else if (event.key === 'Enter' && event.target.tagName === 'INPUT') { event.preventDefault(); $('viewportApply').click(); } });
  document.addEventListener('pointerdown', (event) => { if (!$('viewportMenu').classList.contains('hidden') && !event.target.closest('#viewportMenu, #viewportBtn')) $('viewportMenu').classList.add('hidden'); if (!$('zoomBubble').classList.contains('hidden') && !event.target.closest('#zoomBubble, #zoomBadge')) hideZoomBubble(); });
  window.addEventListener('resize', () => { if (state.viewport) layoutViewport(false); });
  $('loadErrorRetry').onclick = () => { const t = state.tabs.get(state.activeTabId); if (!t || !t.loadError) return; const url = t.loadError.url; t.loadError = null; showLoadState(); emit({ type: 'analyst-address-navigation', tab_id: t.tabId, url, retry: true }); window.fwr.navigateTab({ tabId: t.tabId, url }).catch((error) => { const m = /(ERR_[A-Z_]+)(?: \((-?\d+)\))?/.exec(String(error && error.message)); setLoadError(t.tabId, { code: m ? Number(m[2]) || 0 : 0, name: m ? m[1] : 'failed', url }); }); };
  $('loadErrorCert').onclick = async () => { const t = state.tabs.get(state.activeTabId); if (!t || !t.loadError) return; const url = t.loadError.url; if (!confirm('Open this site even though its certificate was not accepted?\n\nThe connection is then not proven to be with the real site, and can be read or changed in transit. This applies to this site for this case only, and is written into the journal.')) return; try { await window.fwr.allowCertificate({ tabId: t.tabId, url }); } catch (error) { toast(String(error.message || error), 'error'); return; } t.loadError = null; showLoadState(); window.fwr.navigateTab({ tabId: t.tabId, url }).catch(() => {}); };
  $('findBtn').onclick = () => { if ($('findBar').classList.contains('hidden')) openFind(); else closeFind(); };
  $('findText').addEventListener('input', () => runFind(true, false));
  $('findText').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); runFind(!event.shiftKey, true); } else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeFind(); } });
  $('findNext').onclick = () => runFind(true, true); $('findPrev').onclick = () => runFind(false, true); $('findClose').onclick = closeFind;
  $('zoomBadge').onclick = () => { if ($('zoomBubble').classList.contains('hidden')) showZoom(true); else hideZoomBubble(); };
  $('zoomIn').onclick = () => zoomTab(1); $('zoomOut').onclick = () => zoomTab(-1); $('zoomReset').onclick = () => zoomTab(0);
  $('zoomBubble').addEventListener('mouseleave', () => { clearTimeout(zoomBubbleTimer); zoomBubbleTimer = setTimeout(hideZoomBubble, 1200); });
  $('zoomBubble').addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); hideZoomBubble(); } });
  for (const type of ['dragover', 'drop']) document.addEventListener(type, (event) => { if (!event.target.closest || !event.target.closest('input, textarea')) event.preventDefault(); });
  $('addressForm').addEventListener('submit', (event) => { event.preventDefault(); navigateAddress(); });
  $('address').addEventListener('input', updateSchemeBadge);
  $('backBtn').onclick = () => history('back'); $('forwardBtn').onclick = () => history('forward'); $('reloadBtn').onclick = () => history('reload');
  $('newTabBtn').onclick = () => createTab('about:blank');
  $('screenshotBtn').onclick = async () => { if (!state.activeTabId) return; await window.fwr.captureScreenshot({ tabId: state.activeTabId, reason: 'manual' }); emit({ type: 'manual-screenshot', tab_id: state.activeTabId }); toast('Screenshot captured', 'good'); };
  $('domBtn').onclick = async () => { if (!state.activeTabId) return; await window.fwr.captureDom({ tabId: state.activeTabId, reason: 'manual' }); toast('DOM snapshot captured', 'good'); };
  $('popupCloseBtn').onclick = () => window.fwr.popupWindowClose();
  const shortcuts = [['Ctrl+L', 'Focus the address bar'], ['Ctrl+T', 'New tab'], ['Ctrl+W', 'Close tab'], ['Ctrl+R', 'Reload'], ['Ctrl+F', 'Find in this page (Enter next, Shift+Enter previous)'], ['Ctrl++ / Ctrl+- / Ctrl+0', 'Zoom in, out, reset'], ['Alt+← / Alt+→', 'Back / forward'], ['Ctrl+Shift+S', 'Capture a screenshot now'], ['Ctrl+Shift+N', 'Add an analyst note'], ['Ctrl+Shift+E', 'Toggle the evidence panel'], ['Ctrl+Shift+F', 'Finish and seal the case'], ['F6 / Shift+F6', 'Move focus: toolbar, tabs, bars, page, evidence panel'], ['Shift+F10', 'Open the recorded context menu on the focused element'], ['Esc', 'Close menus and dialogs']];
  $('helpList').append(...shortcuts.flatMap(([k, v]) => [el('dt', null, k), el('dd', null, v)]));
  renderAbout();
  $('helpBtn').onclick = () => $('helpDialog').classList.toggle('hidden');
  $('helpClose').onclick = () => $('helpDialog').classList.add('hidden');
  window.fwr.onContextMenu(showContextMenu);
  window.fwr.onFinishProgress(onFinishProgress);
  document.addEventListener('keydown', (event) => {
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === 'l') { event.preventDefault(); $('address').focus(); $('address').select(); }
    else if (mod && !event.shiftKey && event.key.toLowerCase() === 't' && state.kind === 'main') { event.preventDefault(); createTab('about:blank'); }
    else if (mod && !event.shiftKey && event.key.toLowerCase() === 'w' && state.kind === 'main') { event.preventDefault(); if (state.activeTabId) closeTab(state.activeTabId); }
    else if (mod && event.key.toLowerCase() === 'r') { event.preventDefault(); history('reload'); }
    else if (mod && event.shiftKey && event.key.toLowerCase() === 's') { event.preventDefault(); $('screenshotBtn').click(); }
    else if (mod && event.shiftKey && event.key.toLowerCase() === 'n') { event.preventDefault(); openNote(); }
    else if (mod && event.shiftKey && event.key.toLowerCase() === 'e') { event.preventDefault(); togglePanel(); }
    else if (mod && event.shiftKey && event.key.toLowerCase() === 'f') { event.preventDefault(); if (state.kind === 'main') finishCase('analyst'); }
    else if (mod && !event.shiftKey && event.key.toLowerCase() === 'f') { event.preventDefault(); openFind(); }
    else if (event.key === 'F3' || (mod && event.key.toLowerCase() === 'g')) { event.preventDefault(); if ($('findBar').classList.contains('hidden')) openFind(); else runFind(!event.shiftKey, true); }
    else if (mod && (event.key === '=' || event.key === '+')) { event.preventDefault(); zoomTab(1); }
    else if (mod && event.key === '-') { event.preventDefault(); zoomTab(-1); }
    else if (mod && event.key === '0') { event.preventDefault(); zoomTab(0); }
    else if (event.altKey && event.key === 'ArrowLeft') { history('back'); } else if (event.altKey && event.key === 'ArrowRight') { history('forward'); }
    else if (event.key === 'F6' && !mod && !event.altKey) { event.preventDefault(); cycleFocus(event.shiftKey ? -1 : 1); }
    else if (event.key === 'Escape') { closeFind(); hideContextMenu('escape'); $('noteDialog').classList.add('hidden'); $('helpDialog').classList.add('hidden'); }
    else if (event.key === '?' && !/input|textarea|select/i.test(event.target?.tagName || '')) { $('helpDialog').classList.toggle('hidden'); }
  });
  wireScrollbar();
  document.addEventListener('focusin', () => { state.pageFocused = false; });
}

/** F37: the regions F6 visits, in order; each gives the element to focus, or null when it is hidden or empty. The page is focused in its own view. */
function focusRegions() {
  const shown = (node) => node && !node.classList.contains('hidden') && node.offsetParent !== null;
  const first = (root) => (shown(root) ? [...root.querySelectorAll('input, button, select, textarea, [tabindex="0"], a[href]')].find((x) => !x.disabled && x.offsetParent !== null) || null : null);
  const regions = [
    { name: 'toolbar', node: document.querySelector('#browserPanel .toolbar'), target: () => $('address') },
    { name: 'tabs', node: document.querySelector('#browserPanel .tabstrip'), target: () => document.querySelector('#tabs [aria-selected="true"]') || first(document.querySelector('#browserPanel .tabstrip')) }
  ];
  for (const id of ['permissionBar', 'clipboardBar', 'httpStatusBar', 'findBar', 'downloadBar']) regions.push({ name: id, node: $(id), target: () => first($(id)) });
  regions.push({ name: 'page', node: null, target: () => (state.activeTabId ? 'page' : null) });
  regions.push({ name: 'panel', node: $('panel'), target: () => (shown($('panel')) ? $('panel').querySelector('.panel-tabs [aria-selected="true"]') || first($('panel')) : null) });
  return regions;
}
function cycleFocus(step, from) {
  if ($('browserPanel').classList.contains('hidden')) return;
  const regions = focusRegions(); const active = document.activeElement;
  if (!from && state.pageFocused && (!active || active === document.body)) from = 'page'; /* the page holds focus in its own view */
  let at = from === 'page' ? regions.findIndex((r) => r.name === 'page') : regions.findIndex((r) => r.node && active && r.node.contains(active));
  if (at < 0) at = step > 0 ? regions.length - 1 : 0;
  for (let k = 1; k <= regions.length; k++) {
    const r = regions[(at + step * k + regions.length * k) % regions.length]; const t = r.target();
    if (!t) continue;
    if (t === 'page') { if (active && active.blur) active.blur(); state.pageFocused = true; window.fwr.focusTab({ tabId: state.activeTabId }).catch(() => {}); return; }
    t.focus(); if (t === $('address')) t.select(); return;
  }
}

/** F33: what this recorder is, from the main process; each case manifest records the same engine versions (profile.runtime). */
function renderAbout() {
  const i = state.info || {}; const list = $('aboutList'); if (!list) return; list.replaceChildren();
  const rows = [['Version', i.version || 'unknown'], ['Engine', `Electron ${i.electron || '?'} · Chromium ${i.chromium || '?'}${i.node ? ` · Node ${i.node}` : ''}`], ['Platform', `${i.platform || '?'} ${i.arch || ''}`.trim()], ['Build', i.packaged === true ? 'installed build' : i.packaged === false ? 'running from source (not an installed build)' : 'unknown']];
  list.append(...rows.flatMap(([k, v]) => [el('dt', null, k), el('dd', { class: 'mono' }, v)]));
  // build details for a ticket or a bug report, as shown above (UX review F33)
  const details = rows.map(([k, v]) => `${k}: ${v}`).join(String.fromCharCode(10)); list.dataset.buildDetails = details;
  const copy = el('button', { class: 'btn sm', type: 'button', id: 'aboutCopy' }, 'Copy build details'); copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(details); toast('Build details copied', 'good'); } catch (_) { toast('Could not copy; select the lines above instead', 'warn'); } });
  list.append(el('dt', null, ''), el('dd', null, copy));
  $('aboutNote').textContent = 'Each case records the same engine versions in its manifest (profile.runtime). Check an installer against the SHA-256 published with its download before running it. This build is not code-signed: Windows SmartScreen may show “Windows protected your PC” until the build has reputation, and a managed machine (enterprise policy, Smart App Control) can block it outright. Signing the build is what removes that.';
}

async function initPopupWindow() {
  const info = state.info;
  $('brandSub').textContent = `Popup window · opened by ${info.openerTabId || 'unknown tab'}`;
  $('popupCloseBtn').classList.remove('hidden');
  $('startPanel').classList.add('hidden'); $('browserPanel').classList.remove('hidden');
  state.session = { caseId: info.caseId, partition: info.partition };
  state.startedAt = Date.now();
  $('statusCase').textContent = `${info.caseId || ''} · ${info.windowId}`;
  $('statusHint').textContent = `Recorder-managed popup window ${info.popupId || ''} · recorded on its own video track`;
  createTab(info.popup?.url || 'about:blank', info.openerTabId || null, { popup: true, popupId: info.popupId, disposition: 'new-window' });
}

// ---------------------------------------------------------------- case lifecycle
async function startCase() {
  if (state.session) return;
  // No folder is assumed: the first recording asks where cases go.
  if (!state.info.captureRoot) { const picked = await chooseCaseRoot(); if (!picked) { toast('Choose where cases are saved to start recording.', 'error'); return; } }
  const selected = state.profiles.find((p) => p.id === $('profile').value) || state.profiles[0];
  const profile = { ...selected, viewport: { ...selected.viewport } };
  if (profile.id === 'custom') {
    profile.userAgent = $('customUserAgent').value.trim(); profile.platform = $('customPlatform').value.trim() || 'Custom'; profile.locale = $('customLocale').value.trim() || 'en-US'; profile.timezone = $('customTimezone').value.trim() || 'UTC'; profile.viewport.width = Number($('customWidth').value); profile.viewport.height = Number($('customHeight').value);
    if (!Number.isFinite(profile.viewport.width) || !Number.isFinite(profile.viewport.height) || profile.viewport.width < 1 || profile.viewport.height < 1) { toast('Enter a valid custom viewport size.', 'error'); return; }
  }
  const originalUrl = $('initialUrl').value.trim();
  $('startBtn').disabled = true;
  try {
    state.session = await window.fwr.startCase({ profile, mode: $('mode').value, originalUrl, caseDetails: { reference: $('caseReference').value.trim().slice(0, 120), reason: $('caseReason').value.trim().slice(0, 500) }, policy: { httpsUpgrade: $('httpsUpgrade').checked, sealTimeStamp: $('sealTimeStamp').checked, downloads: $('downloadPolicy').value, gateIdentity: $('gateIdentity').checked, clipboardPlaintext: $('clipboardPlaintext').checked, permissionsMode: $('permissionsMode').value, permissionsPreallowed: [...document.querySelectorAll('#preallow input:checked')].map((i) => i.value), simulation: { geolocation: $('geoPreset').value, latitude: $('geoLat').value, longitude: $('geoLon').value, accuracy: $('geoAcc').value, passkeys: $('simPasskeys').value, nearbyDevices: $('simNearby').value } } });
    state.startedAt = Date.now();
    $('startPanel').classList.add('hidden'); $('browserPanel').classList.remove('hidden');
    for (const id of ['caseChip', 'counters', 'noteBtn', 'panelBtn', 'finishBtn']) $(id).classList.remove('hidden');
    $('caseIdLabel').textContent = state.session.caseId; $('brandSub').textContent = `${profile.label} · ${$('mode').value} mode`;
    $('statusCase').textContent = `Saving to ${state.session.root}`;
    state.netlogNote = $('mode').value === 'full' ? 'NetLog: everything (socket bytes retained)' : 'NetLog: default';
    createTab(originalUrl ? safeUrl(originalUrl) : 'about:blank');
    renderCasePanel();
    toast(`Recording ${state.session.caseId}`, 'good');
  } catch (error) { toast(error.message, 'error'); $('startBtn').disabled = false; }
}

const FINISH_STAGES = [['screenshots', 'Final screenshots and DOM snapshots'], ['video', 'Stop window video tracks and flush encoders'], ['netlog', 'Flush Chromium NetLog'], ['instrumentation', 'Detach browser instrumentation'], ['manifest', 'Write manifest, viewer and portable package'], ['complete', 'Seal']];
async function finishCase(reason) {
  if (!state.session || state.finishing) return;
  if (reason === 'analyst' && !confirm('Finish and seal this case? Recording stops, video tracks are flushed and the case package is written locally.')) return;
  state.finishing = true; $('finishBtn').disabled = true;
  const dialog = $('finishDialog'); dialog.classList.remove('hidden');
  const stages = $('finishStages'); stages.innerHTML = ''; for (const [id, label] of FINISH_STAGES) stages.appendChild(el('li', { id: `stage-${id}` }, el('span', { class: 'ico' }), el('span', { class: 'stage-label' }, label), el('span', { class: 'stage-detail' }), el('span', { class: 'stage-time mono' })));
  if (!$('finishLive')) stages.after(el('p', { id: 'finishLive', class: 'sr-only', role: 'status', 'aria-live': 'polite' }));
  startFinishClock();
  $('finishResult').classList.add('hidden'); $('finishActions').innerHTML = '';
  emit({ type: 'analyst-finish', reason });
  try {
    const result = await window.fwr.finishCase();
    finishClockStep('complete'); stopFinishClock(); for (const [id] of FINISH_STAGES) $(`stage-${id}`).className = 'done';
    const health = result.health || {}; const videos = result.video_tracks || [];
    const box = $('finishResult'); box.classList.remove('hidden'); box.innerHTML = '';
    box.appendChild(el('b', null, `Case ${result.caseId} sealed`));
    const kv = el('div', { class: 'kv' }); const add = (k, v, cls = 'mono') => { kv.appendChild(el('span', null, k)); kv.appendChild(el('span', { class: cls }, v)); };
    const inc = health.issue_count || 0; const captureText = health.overall === 'captured' ? `all ${health.sources || 0} sources captured` : health.overall === 'partial' ? `has gaps (${inc} issue${inc === 1 ? '' : 's'}) · ${health.sources || 0} sources` : `${health.overall || 'unknown'} · ${health.sources || 0} sources · ${inc} issues`;
    add('Seal', `sealed${result.sealedUtc ? ` ${result.sealedUtc.replace('T', ' ').replace(/(\.\d+)?Z$/, ' UTC')}` : ''}: the case files are unchanged since this moment (a consistency check, not a signature)`, '');
    if (result.timeStamp && result.timeStamp.requested) add('Time-stamp', result.timeStamp.written ? `${String(result.timeStamp.gen_time || '').replace('T', ' ').replace(/(\.\d+)?Z$/, ' UTC')} by ${result.timeStamp.authority}: an outside authority signed the seal's SHA-256 at this time. Kept as seal.json.tsr; Verify checks it.` : `not obtained (${(result.timeStamp.attempts || []).map((a) => `${a.url}: ${a.error}`).join('; ') || 'no authority answered'}). The case is sealed all the same, and a time-stamp can be added later.`, '');
    add('Capture', `${captureText}: what the recorder received. A sealed case can still have gaps.`, '');
    add('Video', videos.length ? videos.map((t) => `${t.window_id}: ${t.status} (${t.frame_count} frames${t.observed_fps ? `, ${t.observed_fps} fps` : ''})`).join(' · ') : 'no video track');
    add('Folder', result.caseDir); add('Package', result.zipPath);
    if (result.zipSha256) add('Package SHA-256', `${result.zipSha256}  (computed after sealing, not part of the seal; also written beside the zip as .sha256)`);
    if (result.manifestSha256) add('manifest.json SHA-256', result.manifestSha256);
    // A derived file whose folder copy was not what the seal names when the recorder looked after packaging. The package took it from memory.
    if ((result.folderCopiesNotAsSealed || []).length) add('Folder copies', `${result.folderCopiesNotAsSealed.map((x) => `${x.file} ${x.state === 'missing' ? 'was missing' : x.state === 'differs' ? 'differed from what was sealed' : x.state}`).join(' · ')}, in the case folder, when the recorder looked after packaging. The package holds ${result.folderCopiesNotAsSealed.length === 1 ? 'it' : 'each of them'} with the sealed hash.`, '');
    add('To check it', 'Open an existing case… in this app, or compare Get-FileHash in PowerShell with the values above. From a source checkout: node tools/verify-case.js', '');
    box.appendChild(kv);
    // Actions grouped by purpose: read here, or send to someone. Each says what it contains. Missing files leave no gap (never a "null" text node).
    const btn = (label, title, onclick, cls = 'btn') => el('button', { class: cls, title, onclick }, label);
    const group = (heading, ...buttons) => el('div', { class: 'action-group' }, el('span', { class: 'action-group-k' }, heading), ...buttons.filter(Boolean));
    $('finishActions').append(
      group('Read here', result.reportPath ? btn('Open report', 'report.html: what was recorded, which rules matched, how to check it', () => window.fwr.openViewer(result.reportPath)) : null, btn('Open offline viewer', 'case-viewer.html: timeline, video, requests, tabs, files', () => window.fwr.openViewer(result.viewerPath)), btn('Open case folder', result.caseDir, () => window.fwr.openCaseFolder(result.caseDir), 'btn ghost')),
      group('Send to someone', btn('Report for a recipient…', 'For a manager, legal or a client: choose sections, add your summary, withhold the machine, operator and addresses', () => openReportDialog(result.caseDir), 'btn primary'), result.reportPdfPath ? btn('Full report (PDF)', 'The complete report. It names this computer, its user and the public address it recorded from.', () => window.fwr.openViewer(result.reportPdfPath)) : null, btn('Export captured files (password-protected zip)…', 'For a peer or vendor: downloads and bodies in a password-protected zip with a hash receipt', () => openExportDialog(result.caseDir))),
      el('div', { class: 'action-group action-new' }, btn('New case', 'Back to the start screen', () => location.reload(), 'btn ghost')));
    state.session = null; state.startedAt = null;
    $('brandSub').textContent = 'Case sealed';
    $('caseChip').querySelector('.rec-dot').style.animation = 'none';
  } catch (error) {
    const active = stages.querySelector('li.active'); if (active) active.className = 'failed';
    const retryable = state.lastFinishProgress?.retryable !== false && state.session;
    $('finishResult').classList.remove('hidden'); $('finishResult').textContent = retryable ? `Finalization stopped before sealing: ${error.message}. The case is still open; fix the cause (disk space, permissions) and retry Finish, or keep recording.` : `Case files were written but packaging failed: ${error.message}. The case folder is final; verify it with tools/verify-case.js or re-package it. Recording has ended.`;
    $('finishActions').innerHTML = '';
    if (retryable) { $('finishActions').append(el('button', { class: 'btn ghost', onclick: () => dialog.classList.add('hidden') }, 'Back to recording'), el('button', { class: 'btn primary', onclick: () => { dialog.classList.add('hidden'); finishCase('retry'); } }, 'Retry Finish')); state.finishing = false; $('finishBtn').disabled = false; }
    else { const dir = state.lastFinishProgress?.result?.caseDir; if (dir) $('finishActions').append(el('button', { class: 'btn ghost', onclick: () => window.fwr.openCaseFolder(dir) }, 'Open case folder')); $('finishActions').append(el('button', { class: 'btn primary', onclick: () => location.reload() }, 'New case')); state.session = null; }
  }
}
// Finish progress: the current step shows what it is doing and a running time, finished steps keep theirs (F21).
function fmtSecs(ms) { return ms < 10000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`; }
function startFinishClock() {
  stopFinishClock(); const clock = state.finishClock = { stage: null, at: Date.now(), timer: null };
  clock.timer = setInterval(() => { const li = clock.stage && $(`stage-${clock.stage}`); if (li && li.className === 'active') li.querySelector('.stage-time').textContent = fmtSecs(Date.now() - clock.at); }, 500);
}
function stopFinishClock() { const c = state.finishClock; if (c && c.timer) clearInterval(c.timer); if (c) c.timer = null; }
function finishClockStep(stage) {
  const c = state.finishClock; if (!c || c.stage === stage) return; const now = Date.now();
  if (c.stage) { const prev = $(`stage-${c.stage}`); if (prev) { prev.querySelector('.stage-time').textContent = fmtSecs(now - c.at); prev.querySelector('.stage-detail').textContent = ''; } }
  c.stage = stage; c.at = now;
  const n = FINISH_STAGES.findIndex((s) => s[0] === stage); const live = $('finishLive');
  if (live && n >= 0) live.textContent = stage === 'complete' ? 'Case sealed.' : `Step ${n + 1} of ${FINISH_STAGES.length}: ${FINISH_STAGES[n][1]}`;
}
function onFinishProgress(progress) {
  const { stage, message } = progress || {}; state.lastFinishProgress = progress || null;
  if (stage && stage !== 'failed') { finishClockStep(stage); const li = $(`stage-${stage}`); const label = (FINISH_STAGES.find((s) => s[0] === stage) || [])[1] || ''; if (li && message && stage !== 'complete') li.querySelector('.stage-detail').textContent = message.toLowerCase() === label.toLowerCase() ? '' : message; }
  if (stage === 'complete' || stage === 'failed') { stopFinishClock(); if (stage === 'failed' && $('finishLive')) $('finishLive').textContent = `Finish stopped: ${message || ''}`; }
  for (const [id] of FINISH_STAGES) { const li = $(`stage-${id}`); if (!li) continue; if (id === stage) li.className = 'active'; else if (FINISH_STAGES.findIndex((s) => s[0] === id) < FINISH_STAGES.findIndex((s) => s[0] === stage)) li.className = 'done'; }
  if (stage === 'failed') { const active = $('finishStages').querySelector('li.active'); if (active) active.className = 'failed'; }
  $('statusHint').textContent = message || '';
}

// ---------------------------------------------------------------- tabs
function createTab(url = 'about:blank', openerTabId = null, options = {}) {
  if (!state.session) return null;
  state.tabCounter += 1;
  const tabId = `TAB-${String(state.tabCounter).padStart(3, '0')}-${Math.random().toString(36).slice(2, 6)}`;
  const view = document.createElement('webview');
  view.className = 'webview'; view.setAttribute('allowpopups', ''); view.setAttribute('nodeintegrationinsubframes', ''); /* runs the isolated-world preload in iframes; Node stays disabled */ view.setAttribute('partition', state.session.partition); view.setAttribute('preload', state.info.pagePreload); view.setAttribute('src', 'about:blank'); view.dataset.tabId = tabId;
  $('views').appendChild(view);
  view.addEventListener('did-navigate', () => { const t = state.tabs.get(tabId); if (t) t.zoomPercent = 0; if (state.activeTabId === tabId) setTimeout(() => showZoom(false), 80); });
  view.addEventListener('did-stop-loading', () => refreshScroll(tabId));
  const tabButton = el('button', { class: `tab${options.popup ? ' popup' : ''}`, role: 'tab', 'data-tab-id': tabId, title: options.popup ? `Popup ${options.popupId || ''} opened by ${openerTabId}` : tabId }, el('span', { class: 'sw' }), el('span', { class: 'tab-title' }, options.popup ? 'Popup…' : 'New tab'), (() => { const x = el('span', { class: 'tab-close', title: 'Close tab (Ctrl+W)', role: 'button', 'aria-label': 'Close tab' }); x.innerHTML = '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>'; return x; })());
  tabButton.onclick = (e) => { if (e.target.closest('.tab-close')) closeTab(tabId); else activateTab(tabId); };
  tabButton.addEventListener('auxclick', (e) => { if (e.button === 1) closeTab(tabId); });
  $('tabs').appendChild(tabButton);
  const tab = { tabId, view, tabButton, openerTabId, popupId: options.popupId || null, registered: false, initialNavigationStarted: false, title: options.popup ? 'Popup' : 'New tab', url: url || 'about:blank', scroll: null, loading: false };
  state.tabs.set(tabId, tab);
  emit({ type: 'tab-created', tab_id: tabId, opener_tab_id: openerTabId, url: url || 'about:blank', popup: Boolean(options.popup), popup_id: options.popupId || undefined, disposition: options.disposition || (openerTabId ? 'foreground-tab' : state.tabs.size === 1 ? 'initial' : 'analyst'), frame_name: options.frameName || undefined, background: Boolean(options.background) });
  if (!options.background || !state.activeTabId) activateTab(tabId);
  const register = () => { if (tab.registered) return Promise.resolve(); if (tab.registering) return tab.registering; tab.registering = (async () => { try { const webContentsId = view.getWebContentsId(); const result = await window.fwr.registerTab({ tabId, webContentsId, url: viewUrl(view, tab.url), title: tab.title, openerTabId: openerTabId || null, popupId: options.popupId || null, disposition: options.disposition || undefined }); tab.registered = true; if (state.viewport) layoutViewport(false); /* a new tab or popup takes the viewport chosen for the session */ if (!result?.instrumentation_ready) toast('Browser instrumentation could not attach to this tab; network evidence may be incomplete.', 'error'); } catch (error) { emit({ type: 'tab-register-error', tab_id: tabId, message: error.message, url: viewUrl(view, url) }); toast(`Could not register tab: ${error.message}`, 'error'); } finally { tab.registering = null; } })(); return tab.registering; };
  view.addEventListener('dom-ready', async () => { await register(); if (tab.registered && !tab.initialNavigationStarted) { tab.initialNavigationStarted = true; if (options.popupId) window.fwr.loadPopup({ tabId, popupId: options.popupId }).catch((error) => toast(`Popup could not be captured: ${error.message}`, 'error')); else if (url && url !== 'about:blank') window.fwr.navigateTab({ tabId, url: safeUrl(url) }).catch((error) => toast(error.message, 'error')); } });
  view.addEventListener('did-start-loading', () => { tab.loading = true; tabButton.classList.add('loading'); if (state.activeTabId === tabId) updateBlankHint(); });
  view.addEventListener('did-stop-loading', () => { tab.loading = false; tabButton.classList.remove('loading'); updateNavButtons(); });
  view.addEventListener('did-navigate', (e) => { hideContextMenu('navigated'); if (/^chrome-error:/.test(e.url || '')) return; updateTab(tabId, e.url); const t = state.tabs.get(tabId); if (t) { t.loadError = null; t.httpStatus = e.httpResponseCode >= 400 ? { code: e.httpResponseCode, text: e.httpStatusText || '', url: e.url } : null; if (state.activeTabId === tabId) showLoadState(); } });
  view.addEventListener('focus', () => hideContextMenu('page-focus'));
  view.addEventListener('did-navigate-in-page', (e) => { if (e.isMainFrame) updateTab(tabId, e.url); });
  view.addEventListener('page-title-updated', (e) => { tab.title = e.title || 'Untitled'; tabButton.querySelector('.tab-title').textContent = tab.title.slice(0, 48); if (state.activeTabId === tabId) document.title = `${tab.title.slice(0, 80)} · Forensic Web Recorder`; renderCasePanel(); });
  view.addEventListener('ipc-message', (e) => { if (e.channel !== 'fwr-event') return; const message = e.args?.[0]; if (!message || typeof message !== 'object') return; if (!GUEST_EVENT_TYPES.test(String(message.type || ''))) { emit({ type: 'guest-event-refused', tab_id: tabId, refused_type: String(message.type || '').slice(0, 80), note: 'a page sent an event type that only the recorder itself produces; it was not journaled as such' }); return; } if (message.type === 'scroll' && message.frame !== 'subframe' && !message.inner_frame) { tab.scroll = message; /* a frame inside the page scrolling must not move the page's own scrollbars */ if (state.activeTabId === tabId) updatePageScrollbar(); } emit({ ...message, tab_id: tabId, page_url: message.page_url || viewUrl(view, tab.url), reported_by: 'page' }); });
  view.addEventListener('did-fail-load', (e) => { if (e.isMainFrame && e.errorCode !== -3) setLoadError(tabId, { code: e.errorCode, name: e.errorDescription, url: e.validatedURL }); });
  view.addEventListener('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument && !/^chrome-error:/.test(e.url || '')) { const t = state.tabs.get(tabId); if (t) { t.loadError = null; t.httpStatus = null; if (state.activeTabId === tabId) showLoadState(); } } });
  view.addEventListener('close', () => { emit({ type: 'page-window-close-attempt', tab_id: tabId, page_url: viewUrl(view, tab.url), decision: 'tab-kept-open-for-evidence' }); toast('The page tried to close its own tab; the tab is kept open as evidence.', ''); });
  return tabId;
}
function updateTab(tabId, url) { const tab = state.tabs.get(tabId); if (!tab) return; if (url === 'about:blank' && tab.url && tab.url !== 'about:blank' && !tab.initialNavigationStarted) return; tab.url = url; if (state.activeTabId === tabId) { $('address').value = url; updateSchemeBadge(); } renderCasePanel(); updateBlankHint(); }
function activateTab(tabId) { const tab = state.tabs.get(tabId); if (!tab) return; if (state.activeTabId && state.activeTabId !== tabId) closeFind(); state.activeTabId = tabId; $('zoomBubble').classList.add('hidden'); showZoom(false); showLoadState(); for (const item of state.tabs.values()) { item.view.classList.toggle('active', item.tabId === tabId); item.tabButton.classList.toggle('active', item.tabId === tabId); item.tabButton.setAttribute('aria-selected', item.tabId === tabId ? 'true' : 'false'); } const currentUrl = viewUrl(tab.view, ''); $('address').value = currentUrl && currentUrl !== 'about:blank' ? currentUrl : (tab.url && tab.url !== 'about:blank' ? tab.url : ''); updateSchemeBadge(); updatePageScrollbar(); updateNavButtons(); document.title = `${String(tab.title || '').slice(0, 80)} · Forensic Web Recorder`; window.fwr.setActiveTab({ tabId }).catch(() => {}); updateBlankHint(); }
function closeTab(tabId, reason = 'analyst') { const tab = state.tabs.get(tabId); if (!tab) return; const order = [...state.tabs.keys()]; const at = order.indexOf(tabId); window.fwr.closeTab({ tabId, reason }).catch(() => {}); state.tabs.delete(tabId); tab.tabButton.remove(); tab.view.remove(); if (state.kind === 'popup') { window.fwr.popupWindowClose(); return; } if (state.activeTabId === tabId) { const neighbour = order[at + 1] || order[at - 1]; if (neighbour && state.tabs.has(neighbour)) activateTab(neighbour); else if (state.tabs.size) activateTab(state.tabs.keys().next().value); else createTab('about:blank'); } renderCasePanel(); }
function showCaseRoot(root) { $('rootLabel').textContent = root || 'Not chosen yet. You will be asked when you start the first recording.'; $('chooseRootBtn').textContent = root ? 'Change' : 'Choose\u2026'; $('chooseRootInline').textContent = root ? 'Change' : 'Choose\u2026'; }
async function chooseCaseRoot() { let picked = null; try { picked = await window.fwr.chooseCaseRoot(); } catch (error) { toast(error.message || 'That folder cannot be used.', 'error'); return null; } if (!picked) return null; const root = typeof picked === 'string' ? picked : picked.root; state.info.captureRoot = root; showCaseRoot(root); return root; }
// ---- a page that could not be opened: said in plain words, with the engine's own code kept for the record
const LOAD_ERRORS = [
  [/NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|DNS_/, 'This site\u2019s name could not be found', 'No address was returned for this name. The name may be mistyped, the site may be gone, or the network\u2019s DNS did not answer.'],
  [/INTERNET_DISCONNECTED|NETWORK_CHANGED|NETWORK_ACCESS_DENIED|PROXY_CONNECTION_FAILED|TUNNEL_CONNECTION_FAILED/, 'There is no connection', 'This computer could not reach the network, or a proxy refused the connection.'],
  [/CONNECTION_REFUSED/, 'The site refused the connection', 'The name was found, but nothing accepted a connection at that address and port.'],
  [/CONNECTION_TIMED_OUT|TIMED_OUT/, 'The site took too long to answer', 'The connection was tried and no answer came back in time.'],
  [/CONNECTION_RESET|CONNECTION_CLOSED|CONNECTION_ABORTED|EMPTY_RESPONSE|SOCKET_NOT_CONNECTED/, 'The connection was cut', 'The site, or something between this computer and the site, closed the connection before a page arrived.'],
  [/ADDRESS_UNREACHABLE|ADDRESS_INVALID/, 'The address cannot be reached', 'There is no route from this computer to that address.'],
  [/CERT_|SSL_|INSECURE_RESPONSE/, 'The site\u2019s certificate was not accepted', 'The site did not prove its identity: its certificate is expired, issued for another name, or not issued by a trusted authority. The recorder stopped before any page content was received.'],
  [/UNSAFE_PORT/, 'That port is not allowed', 'Browsers refuse to open web pages on this port number.'],
  [/BLOCKED_BY_CLIENT|BLOCKED_BY_ADMINISTRATOR|BLOCKED_BY_RESPONSE/, 'The request was blocked', 'Something on this computer, or a rule sent by the site itself, blocked the page.'],
  [/TOO_MANY_REDIRECTS/, 'The site redirects in a loop', 'Each address sent the browser on to another, without end.'],
  [/INVALID_URL|UNKNOWN_URL_SCHEME|DISALLOWED_URL_SCHEME/, 'That address cannot be opened', 'The address is not one a browser can load.']
];
function setLoadError(tabId, error) { const t = state.tabs.get(tabId); if (!t) return; const name = String(error.name || '').replace(/^net::/, ''); const hit = LOAD_ERRORS.find((row) => row[0].test(name)); t.loadError = { title: hit ? hit[1] : 'This page could not be opened', what: hit ? hit[2] : 'The browser engine could not load the page.', url: String(error.url || ''), detail: `${name}${error.code ? ` (${error.code})` : ''}`, certificate: /CERT_|SSL_/.test(name) }; t.httpStatus = null; try { const host = new URL(t.loadError.url).host; if (host) { t.title = `${host} (not opened)`; const label = t.tabButton.querySelector('.tab-title'); if (label) label.textContent = t.title.slice(0, 48); } } catch (_) { /* keep the tab's name */ } if (state.activeTabId === tabId) showLoadState(); }
const HTTP_WORDS = { 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 407: 'Proxy Authentication Required', 408: 'Request Timeout', 410: 'Gone', 418: 'I\u2019m a teapot', 429: 'Too Many Requests', 451: 'Unavailable For Legal Reasons', 500: 'Internal Server Error', 501: 'Not Implemented', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout' };
function showLoadState() { const t = state.tabs.get(state.activeTabId); const box = $('loadError'); const bar = $('httpStatusBar'); const err = t && t.loadError; box.classList.toggle('hidden', !err); if (err) { $('loadErrorTitle').textContent = err.title; $('loadErrorWhat').textContent = err.what; $('loadErrorAddress').textContent = err.url; $('loadErrorDetail').textContent = `Reported by the browser engine as ${err.detail}.`; $('loadErrorCert').classList.toggle('hidden', !err.certificate); } const st = t && !err && t.httpStatus; bar.classList.toggle('hidden', !st); if (st) bar.textContent = `The server answered this page with HTTP ${st.code}${HTTP_WORDS[st.code] || st.text ? ` (${HTTP_WORDS[st.code] || st.text})` : ''}. ${st.code >= 500 ? 'That is an error on the site\u2019s side.' : st.code === 404 || st.code === 410 ? 'The site says there is no page at this address.' : st.code === 401 || st.code === 403 || st.code === 407 ? 'The site refused to show this page.' : st.code === 429 ? 'The site says it is receiving too many requests.' : 'The site reported a problem with the request.'} What it sent, if anything, is shown below.`; }
// What the recorder's part inside a page sends. Anything else arriving from a page is refused: a page must not be able to write 'the analyst did X' into the journal.
const GUEST_EVENT_TYPES = /^(before-unload|capability-call|document-rewritten|dom-mutation-summary|file-selected|hashchange|hook-event-flood|hook-event-unauthenticated|page-event-flood|hover|input|keydown|field-group|field-value-set|on-screen-keypad|lure-text-detected|main-world-hook-event|resource-hint|page-error|page-load|page-preload-ready|popstate|scroll|unhandled-rejection|visibility-change|clipboard-(write|read)-(attempt|result)|pointerdown|pointerup|click|dblclick|auxclick|selection|contextmenu|focusin|focusout|change|submit|copy|cut|paste|dragstart|drop)$/;
// ---- viewport: the size the page is laid out in. One setting for the session's window, applied to every tab in it, as the device toolbar does for a DevTools window.
const VIEWPORTS = [
  { label: 'Fit window', fit: true },
  { label: 'iPhone SE', width: 375, height: 667, deviceScaleFactor: 2, mobile: true, touch: true, deviceProfileId: 'iphone-safari-emulation' },
  { label: 'iPhone 15', width: 393, height: 852, deviceScaleFactor: 3, mobile: true, touch: true, deviceProfileId: 'iphone-safari-emulation' },
  { label: 'iPhone 15 Pro Max', width: 430, height: 932, deviceScaleFactor: 3, mobile: true, touch: true, deviceProfileId: 'iphone-safari-emulation' },
  { label: 'Pixel 8', width: 412, height: 915, deviceScaleFactor: 2.625, mobile: true, touch: true, deviceProfileId: 'android-chrome-mobile' },
  { label: 'Galaxy S24', width: 360, height: 780, deviceScaleFactor: 3, mobile: true, touch: true, deviceProfileId: 'android-samsung-mobile' },
  { label: 'iPad', width: 820, height: 1180, deviceScaleFactor: 2, mobile: true, touch: true, deviceProfileId: 'ipad-safari-emulation' },
  { label: 'Laptop 1366 \u00d7 768', width: 1366, height: 768, deviceScaleFactor: 1, mobile: false, touch: false },
  { label: 'Desktop 1920 \u00d7 1080', width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false, touch: false }
];
function layoutViewport(journal) {
  const v = state.viewport && !state.viewport.fit ? state.viewport : null; const host = $('views'); host.classList.toggle('framed', Boolean(v));
  $('viewportLabel').textContent = v ? `${v.label} \u00b7 ${v.width} \u00d7 ${v.height}` : 'Fit window';
  const availW = Math.max(100, host.clientWidth - 24); const availH = Math.max(100, host.clientHeight - 40); const scale = v ? Math.min(1, availW / v.width, availH / v.height) : 1;
  const readout = $('viewportReadout'); readout.classList.toggle('hidden', !v); if (v) readout.textContent = `${v.width} \u00d7 ${v.height}${scale < 0.999 ? ` \u00b7 shown at ${Math.round(scale * 100)}%` : ''}${v.mobile ? ' \u00b7 touch' : ''}${v.deviceProfileId ? ' \u00b7 device User-Agent' : ''}`;
  for (const tab of state.tabs.values()) { const s = tab.view.style; if (v) { const w = Math.round(v.width * scale); const h = Math.round(v.height * scale); s.width = `${w}px`; s.height = `${h}px`; s.left = `${Math.max(0, Math.round((host.clientWidth - w) / 2))}px`; s.top = `${Math.max(22, Math.round((host.clientHeight - h) / 2) + 8)}px`; } else { s.width = ''; s.height = ''; s.left = ''; s.top = ''; }
    if (tab.tabId === state.activeTabId) setTimeout(reportPageArea, 150);
    if (tab.registered) window.fwr.setViewport({ tabId: tab.tabId, viewport: v ? { ...v, scale } : null, journal: Boolean(journal) && tab.tabId === state.activeTabId }).then((r) => { refreshScroll(tab.tabId); if (r && r.reloaded && tab.tabId === state.activeTabId) toast('Page reloaded so the site sees the new device.'); }).catch(() => {}); }
}
function setViewport(v) { state.viewport = v && !v.fit ? { label: v.label || 'Custom', width: Math.round(v.width), height: Math.round(v.height), deviceScaleFactor: v.deviceScaleFactor || 1, mobile: Boolean(v.mobile), touch: Boolean(v.touch), deviceProfileId: v.deviceProfileId && $('viewportUa').checked ? v.deviceProfileId : undefined } : null; layoutViewport(true); renderViewportMenu(); }
function renderViewportMenu() { const list = $('viewportList'); list.replaceChildren(); const cur = state.viewport; for (const v of VIEWPORTS) { const selected = v.fit ? !cur : Boolean(cur && cur.label === v.label && cur.width === v.width && cur.height === v.height); const b = el('button', { type: 'button', role: 'option', 'aria-selected': selected ? 'true' : 'false' }, [el('span', { text: v.label }), el('small', { text: v.fit ? 'size of the tab' : `${v.width} \u00d7 ${v.height}` })]); b.onclick = () => { setViewport(v); $('viewportMenu').classList.add('hidden'); }; list.appendChild(b); } $('viewportW').value = cur ? cur.width : ''; $('viewportH').value = cur ? cur.height : ''; $('viewportTouch').checked = Boolean(cur && cur.mobile); }
// ---- find in page and zoom: ordinary browser tools, journaled because they change what is on screen
const findState = { journalTimer: null, journaled: new Map() };
function openFind() { if (!state.session || !activeView()) return; $('findBar').classList.remove('hidden'); $('findText').focus(); $('findText').select(); if ($('findText').value) runFind(true, false); }
function runFind(forward = true, next = false) { const view = activeView(); if (!view) return; const text = $('findText').value; if (!text) { window.fwr.findInPage({ tabId: state.activeTabId, text: '' }).catch(() => {}); $('findCount').textContent = ''; $('findCount').classList.remove('none'); return; } if (!next) { $('findCount').textContent = ''; $('findCount').classList.remove('none'); } window.fwr.findInPage({ tabId: state.activeTabId, text, forward, findNext: next }).catch(() => { $('findCount').textContent = 'Not available on this page'; }); }
function onFound(tabId, result) { if (window.__findLog) window.__findLog.push(JSON.stringify(result)); if (tabId !== state.activeTabId || result.matches === undefined) return; const query = $('findText').value; const matches = Number(result.matches) || 0; $('findCount').textContent = matches ? `${result.activeMatchOrdinal || 1} of ${matches}` : 'No matches'; $('findCount').classList.toggle('none', !matches); if (!$('findBar').classList.contains('hidden') && document.activeElement !== $('findText')) $('findText').focus(); /* the page takes focus when it highlights a match */ clearTimeout(findState.journalTimer); findState.journalTimer = setTimeout(() => { if (!query || findState.journaled.get(tabId) === query) return; findState.journaled.set(tabId, query); emit({ type: 'analyst-find-in-page', tab_id: tabId, query: query.slice(0, 500), matches, note: 'the analyst searched the page; matches are highlighted on screen and in the video' }); }, 900); }
function closeFind() { if ($('findBar').classList.contains('hidden')) return; $('findBar').classList.add('hidden'); $('findCount').textContent = ''; if (state.activeTabId) window.fwr.findInPage({ tabId: state.activeTabId, text: '' }).catch(() => {}); try { activeView()?.focus(); } catch (_) {} }
const ZOOM_STEPS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500]; // Chrome's own steps
let zoomBubbleTimer = null;
function zoomOf(tab) { if (!tab) return 100; if (tab.zoomPercent) return tab.zoomPercent; /* set by the last zoom; cleared when the tab moves to another page, whose site may have its own level */ try { const f = Number(tab.view.getZoomFactor()); if (f > 0) return Math.round(f * 100); } catch (_) {} return tab.zoomPercent || 100; }
function showZoom(openBubble = false) { const tab = state.tabs.get(state.activeTabId); const percent = zoomOf(tab); const badge = $('zoomBadge'); const bubble = $('zoomBubble'); badge.querySelector('span').textContent = `${percent}%`; $('zoomValue').textContent = `${percent}%`; $('zoomOut').disabled = percent <= ZOOM_STEPS[0]; $('zoomIn').disabled = percent >= ZOOM_STEPS[ZOOM_STEPS.length - 1]; const keep = !bubble.classList.contains('hidden') || openBubble; badge.classList.toggle('hidden', percent === 100 && !keep); if (openBubble) { bubble.classList.remove('hidden'); clearTimeout(zoomBubbleTimer); zoomBubbleTimer = setTimeout(() => { if (!bubble.matches(':hover') && !bubble.contains(document.activeElement)) hideZoomBubble(); }, 2600); } }
function hideZoomBubble() { clearTimeout(zoomBubbleTimer); $('zoomBubble').classList.add('hidden'); showZoom(false); }
function zoomTab(change) { const tab = state.tabs.get(state.activeTabId); if (!tab) return; const now = zoomOf(tab); const target = change === 0 ? 100 : change > 0 ? (ZOOM_STEPS.find((s) => s > now + 0.5) || now) : ([...ZOOM_STEPS].reverse().find((s) => s < now - 0.5) || now); if (target !== now) { try { tab.view.setZoomFactor(target / 100); } catch (_) { return; } tab.zoomPercent = target; refreshScroll(tab.tabId); emit({ type: 'analyst-zoom', tab_id: tab.tabId, zoom_percent: target, note: 'the analyst changed the zoom of the tab; the page is drawn larger or smaller from here on' }); } showZoom(true); }
function activeView() { return state.tabs.get(state.activeTabId)?.view; }
function history(direction) { if (!state.activeTabId) return; window.fwr.tabHistory({ tabId: state.activeTabId, direction }).catch(() => {}); }
function updateNavButtons() { const view = activeView(); try { $('backBtn').disabled = !view?.canGoBack?.(); $('forwardBtn').disabled = !view?.canGoForward?.(); } catch (_) { /* webview not ready */ } }
function navigateAddress() { const url = safeUrl($('address').value); if (!state.activeTabId) { createTab(url); return; } emit({ type: 'analyst-address-navigation', tab_id: state.activeTabId, url }); if (url === 'about:blank' && $('address').value.trim()) return; const tabId = state.activeTabId; const t = state.tabs.get(tabId); if (t) { t.loadError = null; t.httpStatus = null; showLoadState(); } window.fwr.navigateTab({ tabId, url }).catch((error) => { const m = /(ERR_[A-Z_]+)(?: \((-?\d+)\))?/.exec(String(error && error.message)); if (m) setLoadError(tabId, { code: Number(m[2]) || 0, name: m[1], url }); else toast(String((error && error.message) || 'The address could not be opened').replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error'); }); }
function updateSchemeBadge() { const value = $('address').value.trim(); const scheme = (/^([a-z][a-z0-9+.-]*):/i.exec(value) || [])[1]?.toLowerCase() || ''; const badge = $('schemeBadge'); badge.textContent = scheme ? scheme : '·'; badge.dataset.s = scheme; }

// ---------------------------------------------------------------- scrollbar
function wireScrollbar() {
  // left-right bar: same behaviour as the up-down bar, along the bottom
  window.addEventListener('resize', () => refreshScroll());
  const barX = $('pageScrollbarX'); let dragX = null;
  const seekPageX = (clientX) => { const tab = state.tabs.get(state.activeTabId); const metrics = tab?.scroll; if (!tab || !metrics) return; const rect = barX.getBoundingClientRect(); const thumbWidth = $('pageScrollbarXThumb').getBoundingClientRect().width; const maxLeft = Math.max(1, rect.width - thumbWidth); const left = Math.max(0, Math.min(maxLeft, clientX - rect.left - (dragX?.offset ?? thumbWidth / 2))); const maxScroll = Math.max(0, metrics.scroll_width - metrics.width); tab.view.executeJavaScript(`window.scrollTo(${Math.round(maxScroll * left / maxLeft)}, window.scrollY)`).catch(() => {}); };
  barX.addEventListener('pointerdown', (event) => { const thumb = $('pageScrollbarXThumb'); const r = thumb.getBoundingClientRect(); dragX = { pointerId: event.pointerId, offset: thumb.contains(event.target) ? event.clientX - r.left : r.width / 2 }; barX.setPointerCapture(event.pointerId); seekPageX(event.clientX); event.preventDefault(); });
  barX.addEventListener('pointermove', (event) => { if (dragX && dragX.pointerId === event.pointerId) seekPageX(event.clientX); });
  const endDragX = (event) => { if (dragX && dragX.pointerId === event.pointerId) { dragX = null; try { barX.releasePointerCapture(event.pointerId); } catch (_) {} } };
  barX.addEventListener('pointerup', endDragX); barX.addEventListener('pointercancel', endDragX);
  barX.addEventListener('keydown', (event) => { if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return; const tab = state.tabs.get(state.activeTabId); const metrics = tab?.scroll; if (!tab || !metrics) return; const maxScroll = Math.max(0, metrics.scroll_width - metrics.width); const delta = event.key === 'Home' ? -metrics.x : event.key === 'End' ? maxScroll - metrics.x : event.key === 'ArrowRight' ? metrics.width * 0.4 : -metrics.width * 0.4; tab.view.executeJavaScript(`window.scrollTo(${Math.max(0, Math.min(maxScroll, metrics.x + delta))}, window.scrollY)`).catch(() => {}); event.preventDefault(); });
  const scrollbar = $('pageScrollbar'); let dragScroll = null;
  function seekPage(clientY) { const tab = state.tabs.get(state.activeTabId); const metrics = tab?.scroll; if (!tab || !metrics) return; const rect = scrollbar.getBoundingClientRect(); const thumb = $('pageScrollbarThumb'); const thumbHeight = thumb.getBoundingClientRect().height; const maxThumbTop = Math.max(1, rect.height - thumbHeight); const thumbTop = Math.max(0, Math.min(maxThumbTop, clientY - rect.top - (dragScroll?.offset || thumbHeight / 2))); const maxScroll = Math.max(0, metrics.scroll_height - metrics.height); tab.view.executeJavaScript(`window.scrollTo(window.scrollX, ${Math.round(maxScroll * thumbTop / maxThumbTop)})`).catch(() => {}); }
  scrollbar.addEventListener('pointerdown', (event) => { const thumb = $('pageScrollbarThumb'); const thumbRect = thumb.getBoundingClientRect(); dragScroll = { pointerId: event.pointerId, offset: thumb.contains(event.target) ? event.clientY - thumbRect.top : thumbRect.height / 2 }; scrollbar.setPointerCapture(event.pointerId); seekPage(event.clientY); event.preventDefault(); });
  scrollbar.addEventListener('pointermove', (event) => { if (dragScroll?.pointerId === event.pointerId) seekPage(event.clientY); });
  const endDrag = (event) => { if (dragScroll?.pointerId === event.pointerId) dragScroll = null; };
  scrollbar.addEventListener('pointerup', endDrag); scrollbar.addEventListener('pointercancel', endDrag);
  scrollbar.addEventListener('keydown', (event) => { if (!['ArrowDown', 'PageDown', 'ArrowUp', 'PageUp', 'Home', 'End'].includes(event.key)) return; const tab = state.tabs.get(state.activeTabId); const metrics = tab?.scroll; if (!tab || !metrics) return; const maxScroll = Math.max(0, metrics.scroll_height - metrics.height); const delta = event.key === 'Home' ? -metrics.y : event.key === 'End' ? maxScroll - metrics.y : event.key.includes('Down') ? metrics.height * 0.8 : -metrics.height * 0.8; tab.view.executeJavaScript(`window.scrollTo(window.scrollX, ${Math.max(0, Math.min(maxScroll, metrics.y + delta))})`).catch(() => {}); event.preventDefault(); });
}
const READ_SCROLL = '(() => { const r = document.scrollingElement || document.documentElement; return { x: Math.round(scrollX), y: Math.round(scrollY), width: innerWidth, height: innerHeight, scroll_width: (r && r.scrollWidth) || innerWidth, scroll_height: (r && r.scrollHeight) || innerHeight }; })()';
function refreshScroll(tabId = state.activeTabId) { const tab = state.tabs.get(tabId); if (!tab) return; for (const delay of [200, 900]) setTimeout(() => { tab.view.executeJavaScript(READ_SCROLL).then((m) => { if (!m || !state.tabs.has(tabId)) return; tab.scroll = Object.assign({}, tab.scroll || {}, m); if (state.activeTabId === tabId) updatePageScrollbar(); }).catch(() => {}); }, delay); }
function updatePageScrollbarX() { const bar = $('pageScrollbarX'); const thumb = $('pageScrollbarXThumb'); const m = state.tabs.get(state.activeTabId)?.scroll; const wide = Boolean(m && m.scroll_width > m.width + 1); bar.classList.toggle('hidden', !wide); $('views').classList.toggle('has-x-scroll', wide); if (!wide) return; const track = Math.max(1, bar.clientWidth); const thumbWidth = Math.min(track, Math.max(28, track * m.width / m.scroll_width)); const maxScroll = m.scroll_width - m.width; thumb.style.width = `${thumbWidth}px`; thumb.style.left = `${maxScroll ? (track - thumbWidth) * m.x / maxScroll : 0}px`; bar.setAttribute('aria-valuemax', String(Math.round(maxScroll))); bar.setAttribute('aria-valuenow', String(Math.round(m.x))); }
function updatePageScrollbar() { updatePageScrollbarX(); const bar = $('pageScrollbar'); const thumb = $('pageScrollbarThumb'); const metrics = state.tabs.get(state.activeTabId)?.scroll; if (!metrics || metrics.scroll_height <= metrics.height + 1) { bar.classList.add('hidden'); return; } bar.classList.remove('hidden'); const trackHeight = Math.max(1, bar.clientHeight); const ratio = metrics.height / metrics.scroll_height; const thumbHeight = Math.min(trackHeight, Math.max(28, trackHeight * ratio)); const maxScroll = metrics.scroll_height - metrics.height; const maxThumbTop = trackHeight - thumbHeight; thumb.style.height = `${thumbHeight}px`; thumb.style.top = `${maxScroll ? maxThumbTop * metrics.y / maxScroll : 0}px`; bar.setAttribute('aria-valuemax', String(Math.round(maxScroll))); bar.setAttribute('aria-valuenow', String(Math.round(metrics.y))); }

// ---------------------------------------------------------------- context menu
function showContextMenu({ menuId, tabId, x, y, items, contextKind }) {
  hideContextMenu('replaced');
  const tab = state.tabs.get(tabId); if (!tab) return;
  if (state.activeTabId !== tabId) activateTab(tabId);
  const rect = tab.view.getBoundingClientRect();
  const menu = $('contextMenu'); menu.innerHTML = '';
  menu.appendChild(el('div', { class: 'cm-head' }, `${contextKind} · recorded`));
  for (const item of items) { if (item === 'separator') { menu.appendChild(el('div', { class: 'sep' })); continue; } menu.appendChild(el('button', { role: 'menuitem', disabled: !item.enabled, onclick: () => runMenuCommand(menuId, item.id) }, item.label)); }
  menu.classList.remove('hidden');
  const left = Math.min(window.innerWidth - menu.offsetWidth - 8, rect.left + x); const top = Math.min(window.innerHeight - menu.offsetHeight - 8, rect.top + y);
  menu.style.left = `${Math.max(4, left)}px`; menu.style.top = `${Math.max(4, top)}px`;
  state.pendingMenu = menuId;
  menu.querySelector('button:not([disabled])')?.focus();
  setTimeout(() => document.addEventListener('pointerdown', onOutsideMenu, { once: true }), 0);
}
function onOutsideMenu(event) { if (!$('contextMenu').contains(event.target)) hideContextMenu('outside-click'); }
function hideContextMenu(reason) { const menu = $('contextMenu'); if (menu.classList.contains('hidden')) return; menu.classList.add('hidden'); document.removeEventListener('pointerdown', onOutsideMenu); if (state.pendingMenu) { const id = state.pendingMenu; state.pendingMenu = null; if (reason !== 'command') window.fwr.contextMenuDismissed({ menuId: id, reason: String(reason || 'analyst').slice(0, 30) }).catch(() => {}); } }
async function runMenuCommand(menuId, commandId) { hideContextMenu('command'); try { const result = await window.fwr.contextMenuCommand({ menuId, commandId }); if (result?.outcome && result.outcome !== 'success') toast(`${commandId}: ${result.outcome}`, 'error'); } catch (error) { toast(error.message, 'error'); } }

// ---------------------------------------------------------------- notes & panel
function showPermissionPrompt(prompt) { state.permissionQueue = state.permissionQueue || []; state.permissionQueue.push({ ...prompt, at: Date.now(), deadline: Date.now() + (prompt.timeoutMs || 60000), paused: false, extensions: 0 }); renderPermissionBar(); }
// A page tried to write the clipboard: show what it wrote. Only the analyst's click puts it on the real clipboard.
// F40: a derived view of quarantined text in which line breaks, tabs, long runs of spaces and invisible or direction characters show; the text itself is not changed
/** F40: the invisible or direction characters, built from code points so the source holds none of them. */
const INVISIBLE_RANGES = [[0x200B, 0x200F], [0x202A, 0x202E], [0x2060, 0x2064], [0x2066, 0x2069], [0x2028, 0x2029], [0x061C, 0x061C], [0x180E, 0x180E], [0xFEFF, 0xFEFF], [0x00AD, 0x00AD], [0x0000, 0x0008], [0x000B, 0x000C], [0x000E, 0x001F], [0x007F, 0x009F], [0xE0000, 0xE007F]];
function invisibleRe() { return new RegExp('[' + INVISIBLE_RANGES.map((r) => String.fromCodePoint(r[0]) + '-' + String.fromCodePoint(r[1])).join('') + ']', 'gu'); }
function spaceRunRe(n) { return new RegExp('[' + [0x20, 0xA0, 0x2000, 0x2001, 0x2002, 0x2003, 0x2004, 0x2005, 0x2006, 0x2007, 0x2008, 0x2009, 0x200A, 0x202F, 0x205F, 0x3000].map((c) => String.fromCodePoint(c)).join('') + ']{' + n + ',}', 'gu'); }
function visibleText(s) { const NL = String.fromCodePoint(0x23ce), TAB = String.fromCodePoint(0x2192), SP = String.fromCodePoint(0x2423) + String.fromCodePoint(0xd7), L = String.fromCodePoint(0x27e8), R = String.fromCodePoint(0x27e9); return String(s).replace(/\r\n|\r|\n/g, ' ' + NL + ' ').replace(/\t/g, ' ' + TAB + ' ').replace(spaceRunRe(4), (m) => ' ' + SP + m.length + ' ').replace(invisibleRe(), (ch) => L + 'U+' + ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + R); }
// A copy can set its text in more than one flavour. The plain one is what a paste as text gives, so it is the one shown;
// another flavour of the same copy (text/html: the same command in markup) is noted beside it and does not take its place.
function flavourWord(f) { const s = String(f || '').toLowerCase(); return s === 'text/html' ? 'HTML' : s || 'another flavour'; }
function showQuarantined(q) {
  const bar = $('clipboardBar');
  if (q.flavour_of_event && state.barClip && state.barClip.event_id === q.flavour_of_event && !bar.classList.contains('hidden')) { const note = el('span', { class: 'count' }, ' · also set as ' + flavourWord(q.format) + ' (' + q.length + ' characters)'); const mono = bar.querySelector('.mono.grow'); if (mono) bar.insertBefore(note, mono); else bar.appendChild(note); return; }
  state.barClip = q; bar.innerHTML = '';
  const looksLikeCommand = q.risk && q.risk !== 'none';
  const copyBtn = el('button', { class: 'btn sm', title: 'Puts this exact text on your real clipboard (journaled)' }, 'Copy to my clipboard');
  copyBtn.addEventListener('click', async () => { if (looksLikeCommand && !window.confirm('This text matches command patterns. It will go on your real clipboard. Never paste it into Run, a terminal or PowerShell. Copy it?')) return; const r = await window.fwr.releaseQuarantined(q.event_id); toast(r && r.ok ? 'Copied to your clipboard (journaled)' : 'Could not copy: the case has closed', r && r.ok ? '' : 'bad'); });
  const dismiss = el('button', { class: 'btn sm ghost' }, 'Dismiss'); dismiss.addEventListener('click', () => bar.classList.add('hidden'));
  bar.append(el('span', null, el('b', null, 'Clipboard quarantined'), looksLikeCommand ? el('span', { class: 'count' }, ' · matches command patterns' + (q.signals && q.signals.length ? ' (' + q.signals.join(', ') + ')' : '')) : null), el('span', { class: 'count' }, ' · ' + (q.lines || 1) + ' line' + ((q.lines || 1) === 1 ? '' : 's') + ', ' + q.length + ' characters' + (q.length > (q.preview || '').length ? ' (whole text; the preview shows the first ' + (q.preview || '').length + ')' : '') + (q.invisible ? ', ' + q.invisible + ' invisible or direction character' + (q.invisible === 1 ? '' : 's') : '') + (q.long_space_runs ? ', ' + q.long_space_runs + ' long run' + (q.long_space_runs === 1 ? '' : 's') + ' of spaces' : '') + (q.also ? ' · also set as ' + flavourWord(q.also.format) + ' (' + q.also.length + ' characters)' : q.format && !/^text(\/plain)?$/.test(String(q.format)) ? ' · set as ' + flavourWord(q.format) + ' only' : '')), el('span', { class: 'mono grow', title: 'Line breaks (⏎), tabs (→), runs of spaces (␣×n) and invisible characters (⟨U+…⟩) are shown here; Copy puts the exact text on the clipboard.\n\n' + q.preview }, visibleText(q.preview) + (q.length > q.preview.length ? ' …' : '')), copyBtn, dismiss);
  bar.classList.remove('hidden');
}
// Downloads: the page started one, so say what is happening to the file and let the analyst stop it. It is never saved to Downloads and never opened.
const RUNNABLE = /\.(exe|msi|msix|appx|scr|com|pif|bat|cmd|ps1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|url|jar|dll|cpl|reg|iso|img|vhd|vhdx|zip|rar|7z|cab|docm|xlsm|pptm|dmg|pkg|app|sh|apk)$/i;
function sizeWords(n) { if (!(n > 0)) return 'size unknown'; const u = ['bytes', 'KiB', 'MiB', 'GiB']; let i = 0; let v = n; while (v >= 1024 && i < 3) { v /= 1024; i++; } return (i ? v.toFixed(1) : String(v)) + ' ' + u[i]; }
function showDownload(d) {
  state.download = { id: d.downloadId, name: d.name || 'download', size: d.size, runnable: RUNNABLE.test(d.name || ''), phase: 'arriving', mode: d.mode || 'keep' }; let host = ''; try { host = new URL(d.url).hostname; } catch (_) { host = ''; } state.download.host = host; renderDownloadBar();
}
function endDownload(d) { if (d.state === 'blocked') { let h = ''; try { h = new URL(d.url).hostname; } catch (_) { h = ''; } state.download = { id: d.downloadId, name: d.name || 'download', runnable: RUNNABLE.test(d.name || ''), host: h, phase: 'blocked' }; renderDownloadBar(); return; } const x = state.download; if (!x || x.id !== d.downloadId || x.phase === 'kept' || x.phase === 'hashed') return; x.phase = d.cancelledByAnalyst ? 'cancelled' : d.state === 'completed' ? 'kept' : 'failed'; renderDownloadBar(); }
function keptDownload(d) { const x = state.download && state.download.id === d.downloadId ? state.download : (state.download = { id: d.downloadId, name: d.name, runnable: RUNNABLE.test(d.name || ''), host: '' }); x.phase = 'kept'; x.size = d.size; x.sha256 = d.sha256; x.storedAs = d.stored_as; renderDownloadBar(); }
function renderDownloadBar() {
  const bar = $('downloadBar'); const x = state.download; bar.innerHTML = ''; if (!x) { bar.classList.add('hidden'); return; }
  const dismiss = el('button', { class: 'btn sm ghost' }, 'Dismiss'); dismiss.addEventListener('click', () => { state.download = null; renderDownloadBar(); });
  const what = el('span', null, el('b', null, x.phase === 'arriving' ? 'The page started a download' : x.phase === 'blocked' ? 'Download blocked' : x.phase === 'hashed' ? 'Download hashed, file discarded' : x.phase === 'kept' ? 'Download kept as inert evidence' : x.phase === 'cancelled' ? 'Download stopped' : 'Download did not finish'), x.runnable ? el('span', { class: 'count' }, ' · can run or unpack on a computer') : null);
  const name = el('span', { class: 'mono grow', title: x.name }, x.name + ' · ' + sizeWords(x.size) + (x.host ? ' · from ' + x.host : ''));
  bar.append(what, name);
  if (x.phase === 'arriving') {
    const stop = el('button', { class: 'btn sm', title: 'Stops the transfer. The attempt stays in the journal; no file is kept.' }, 'Stop, keep no file'); stop.addEventListener('click', async () => { const r = await window.fwr.cancelDownload(x.id); if (!(r && r.ok)) toast('The download had already finished', 'warn'); });
    const pick = el('select', { class: 'dl-mode', 'aria-label': 'What to do with this file', title: 'What to do with this file when it has arrived' }, el('option', { value: 'keep' }, 'Keep the file, inert'), el('option', { value: 'hash' }, 'Hash only, discard the file')); pick.value = x.mode === 'hash' ? 'hash' : 'keep';
    pick.addEventListener('change', async () => { const r = await window.fwr.setDownloadHandling(x.id, pick.value); if (r && r.ok) x.mode = pick.value; else { pick.value = x.mode; toast('The download had already finished', 'warn'); } });
    bar.append(el('span', { class: 'note' }, 'Never saved to your Downloads folder, never opened.'), pick, stop);
  } else if (x.phase === 'kept') {
    bar.append(el('span', { class: 'note', title: x.sha256 ? 'sha256 ' + x.sha256 : '' }, 'Stored in the case as ' + (x.storedAs || 'a .download file') + ': no runnable name, read-only. Hand it over only as a password-protected zip from Finish.'));
  } else if (x.phase === 'hashed') {
    const copy = el('button', { class: 'btn sm' }, 'Copy sha256'); copy.addEventListener('click', async () => { try { await navigator.clipboard.writeText(x.sha256); toast('sha256 copied', 'good'); } catch (_) { toast('Could not copy', 'bad'); } });
    bar.append(el('span', { class: 'note mono', title: x.sha256 }, 'sha256 ' + String(x.sha256 || '').slice(0, 20) + '… · no file kept'), copy);
  } else if (x.phase === 'blocked') { bar.append(el('span', { class: 'note' }, 'This case blocks downloads. The attempt and its address are in the journal; nothing was written to disk.'));
  } else if (x.phase === 'cancelled') { bar.append(el('span', { class: 'note' }, 'No file was kept. The attempt and its address are in the journal.')); }
  bar.append(dismiss); bar.classList.remove('hidden'); bar.setAttribute('data-risk', x.runnable ? 'high' : 'info');
}
/** How many of the live observations are marked high (the verdict payload carries the tags; the story carries the list). */
function payloadHigh(verdict) { try { const list = state.observations || []; const n = list.filter((o) => o.weight === 'high').length; return Math.min(n || 0, verdict.count); } catch (_) { return 0; } }
function renderPermissionBar() {
  const bar = $('permissionBar'); const queue = state.permissionQueue || [];
  if (!queue.length) { bar.innerHTML = ''; bar.classList.add('hidden'); clearTimeout(renderPermissionBar.timer); return; }
  const p = queue[0];
  // the countdown only: re-rendering the whole bar every second would move keyboard focus out of it
  const remaining = () => Math.max(0, Math.round(((p.paused ? p.pausedRemaining : p.deadline - Date.now())) / 1000));
  const countText = () => `${queue.length} pending · ${p.paused ? `auto-deny paused at ${remaining()} s while you are in this bar` : `auto-deny in ${remaining()} s`}`;
  if (bar.dataset.promptId === p.promptId && !bar.classList.contains('hidden') && bar.querySelector('.count')) { bar.querySelector('.count').textContent = countText(); clearTimeout(renderPermissionBar.timer); renderPermissionBar.timer = setTimeout(renderPermissionBar, 1000); return; }
  bar.innerHTML = ''; bar.classList.remove('hidden'); bar.dataset.promptId = p.promptId; bar.dataset.permission = p.permission;
  const label = { media: 'camera / microphone', notifications: 'notifications', geolocation: 'location', 'clipboard-read': 'read the clipboard', 'clipboard-sanitized-write': 'write the clipboard', openExternal: 'open an external application', fullscreen: 'go fullscreen', 'display-capture': 'capture the screen', pointerLock: 'lock the pointer', midi: 'MIDI access', 'idle-detection': 'detect idle' }[p.permission] || p.permission;
  const decide = async (decision) => { try { await window.fwr.permissionDecision({ promptId: p.promptId, decision }); } catch (error) { toast(error.message, 'error'); } state.permissionQueue = (state.permissionQueue || []).filter((q) => q.promptId !== p.promptId); bar.dataset.promptId = ''; renderPermissionBar(); };
  const apply = (r) => { if (!r || !r.ok) return r; p.paused = Boolean(r.paused); if (p.paused) p.pausedRemaining = r.remainingMs; else p.deadline = Date.now() + r.remainingMs; const c = bar.querySelector('.count'); if (c) c.textContent = countText(); return r; };
  const moreTime = async () => { try { const r = apply(await window.fwr.permissionExtend({ promptId: p.promptId })); if (r && r.ok) { p.extensions = r.extensions; toast(`60 seconds added (${r.extensions} of ${r.maxExtensions})`); } else if (r && r.reason === 'limit') toast('No more time can be added to this request.', 'error'); } catch (error) { toast(error.message, 'error'); } };
  bar._perm = { p, apply };
  if (!bar._permListening) {
    bar._permListening = true;
    bar.addEventListener('focusin', async () => { const cur = bar._perm; if (!cur || cur.p.paused || !window.fwr.permissionHold) return; cur.p.paused = true; cur.p.pausedRemaining = Math.max(1000, cur.p.deadline - Date.now()); try { cur.apply(await window.fwr.permissionHold({ promptId: cur.p.promptId, hold: true })); } catch (_) { /* the main process keeps its own timer */ } });
    bar.addEventListener('focusout', async (ev) => { const cur = bar._perm; if (!cur || bar.contains(ev.relatedTarget) || !cur.p.paused || !window.fwr.permissionHold) return; try { cur.apply(await window.fwr.permissionHold({ promptId: cur.p.promptId, hold: false })); } catch (_) { /* the main process keeps its own timer */ } });
  }
  bar.append(el('span', { class: 'status', 'data-s': 'partial' }, 'permission'), el('span', { class: 'grow' }, el('b', null, tabTitle(p.tabId)), ' · ', el('span', { class: 'mono' }, p.origin || p.pageUrl || 'unknown origin'), ' wants to ', el('b', null, label), p.details?.media_types?.length ? ` (${p.details.media_types.join(', ')})` : '', p.details?.external_url ? ` → ${p.details.external_url}` : ''), el('span', { class: 'count', 'aria-live': 'off' }, countText()), el('button', { class: 'btn', title: 'Add 60 seconds before the request is denied', onclick: moreTime }, 'More time'), el('button', { class: 'btn allow', onclick: () => decide('allow-once') }, 'Allow once'), el('button', { class: 'btn allow', onclick: () => decide('allow-origin'), title: p.permission === 'openExternal' ? `Allow this origin to open ${(/^([a-z][a-z0-9+.-]*):/i.exec(String(p.details?.external_url || '')) || [])[1] || 'this kind of'}: links for the rest of the case; links of any other kind still ask` : 'Allow this permission for this origin for the rest of the case' }, 'Allow for origin'), el('button', { class: 'btn deny', onclick: () => decide('deny') }, 'Deny'));
  clearTimeout(renderPermissionBar.timer); renderPermissionBar.timer = setTimeout(renderPermissionBar, 1000);
}
/** Evidence hand-over: pick case files, choose password and cipher, save a protected zip with a receipt. */
// Custom report: a copy for a recipient. Sections can be left out and the copy says which; the sealed report stays complete.
const REPORT_SECTIONS = [['stood-out', 'Observations'], ['session', 'The session, step by step'], ['path', 'Path from the first address'], ['pictures', 'What was on screen'], ['clipboard', 'Clipboard text'], ['files', 'Files delivered'], ['pages', 'Tabs and pages'], ['indicators', 'Indicators'], ['network', 'Network'], ['recording', 'How this was recorded'], ['integrity', 'Checking this record']];
function openReportDialog(caseDir) {
  const dialog = $('reportDialog'); const list = $('reportSections'); const result = $('reportResult'); list.innerHTML = ''; result.textContent = '';
  const boxes = REPORT_SECTIONS.map(([id, label]) => { const box = el('input', { type: 'checkbox', value: id }); box.checked = true; list.appendChild(el('label', null, box, ' ' + label)); return box; });
  dialog.classList.remove('hidden'); $('reportReference').focus();
  $('reportCancel').onclick = () => dialog.classList.add('hidden');
  $('reportRun').onclick = async () => {
    const sections = boxes.filter((b) => b.checked).map((b) => b.value); if (!sections.length) { result.textContent = 'Choose at least one section.'; return; }
    $('reportRun').disabled = true; result.textContent = 'Writing the report\u2026';
    let r = null; try { r = await window.fwr.buildCustomReport({ caseDir, custom: { sections, reference: $('reportReference').value, preparedBy: $('reportBy').value, preparedFor: $('reportFor').value, analystSummary: $('reportSummary').value, pictures: $('reportPictures').checked, hideOperator: $('reportHideOperator').checked, hideSource: $('reportHideSource').checked, defang: $('reportDefang').checked } }); } catch (error) { r = { ok: false, error: error.message }; }
    $('reportRun').disabled = false;
    result.textContent = r && r.ok ? `Saved ${r.pdfPath}${r.sha256 ? ` \u00b7 sha256 ${r.sha256}` : ''}` : r && r.cancelled ? '' : `Could not write the report: ${(r && r.error) || 'unknown error'}`;
  };
}
async function openExportDialog(caseDir) {
  const dialog = $('exportDialog'); const list = $('exportFiles'); const result = $('exportResult');
  dialog.classList.remove('hidden'); list.innerHTML = ''; result.textContent = ''; $('exportRun').disabled = true;
  let listing = null; try { listing = await window.fwr.listCaseFiles(caseDir); } catch (error) { listing = { ok: false, error: error.message }; }
  if (!listing.ok) { list.appendChild(el('div', { class: 'hint', style: 'padding:10px' }, listing.error || 'No files')); $('exportCancel').onclick = () => dialog.classList.add('hidden'); return; }
  const fmt = (n) => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / 1048576).toFixed(1)} MiB`;
  const boxes = [];
  const toolbar = el('div', { class: 'toolbar' }, `${listing.files.length} file(s) in ${listing.case_id}: ${Object.entries(listing.counts).map(([k, v]) => `${v} ${k}`).join(' · ')}`, el('span', { class: 'grow' }), el('button', { class: 'btn ghost', type: 'button', onclick: () => { boxes.forEach((b) => { b.checked = b.dataset.kind === 'download'; }); sync(); } }, 'Downloads only'), el('button', { class: 'btn ghost', type: 'button', onclick: () => { boxes.forEach((b) => { b.checked = true; }); sync(); } }, 'All'), el('button', { class: 'btn ghost', type: 'button', onclick: () => { boxes.forEach((b) => { b.checked = false; }); sync(); } }, 'None'));
  list.appendChild(toolbar);
  const sync = () => { $('exportRun').disabled = !boxes.some((b) => b.checked); };
  // what a recipient gets: said per file before it leaves (the original is never altered)
  const CONTAINS = { 'cookie-jar': 'contains cookie values in full', har: 'contains cookie and authorization headers and request bodies', saz: 'contains cookie and authorization headers and request bodies', netlog: 'in everything mode, raw socket bytes that can include cookies and passwords', events: 'contains page addresses, request headers and bodies, text typed into ordinary fields and the OS user name on notes', 'response-body': 'content as the site served it', screenshot: 'what was on screen', video: 'what was on screen' };
  for (const f of listing.files) {
    const box = el('input', { type: 'checkbox', value: f.artifact_id, 'data-kind': f.kind }); box.checked = f.kind === 'download'; box.disabled = !f.present; box.onchange = sync; boxes.push(box);
    list.appendChild(el('label', null, box, el('span', { class: 'kind' }, f.kind), el('span', { class: 'name', title: `${f.name}${f.source_url ? ` ← ${f.source_url}` : ''}` }, f.name || f.artifact_id, f.source_url ? el('span', { class: 'meta' }, ` ← ${f.source_url}`) : ''), el('span', { class: 'meta' }, fmt(f.size || 0)), el('span', { class: 'meta', title: f.sha256 }, (f.sha256 || '').slice(0, 12) + (f.present ? '' : ' · missing')), CONTAINS[f.kind] ? el('span', { class: 'contains' }, CONTAINS[f.kind]) : ''));
  }
  if (!listing.files.length) list.appendChild(el('div', { class: 'hint', style: 'padding:10px' }, 'This case holds no files.'));
  sync();
  $('exportCancel').onclick = () => dialog.classList.add('hidden');
  $('exportRun').onclick = async () => {
    const artifactIds = boxes.filter((b) => b.checked).map((b) => b.value); const password = $('exportPassword').value; if (!password) { result.textContent = 'A password is required.'; return; }
    $('exportRun').disabled = true; result.textContent = 'Writing…';
    try { const out = await window.fwr.exportCaseFiles({ caseDir, artifactIds, password, cipher: $('exportCipher').value }); if (out.canceled) { result.textContent = 'Cancelled.'; } else { const mismatches = out.members.filter((m) => m.hash_matches_case === false).length; result.innerHTML = ''; result.append(el('b', null, `Written ${out.members.length} file(s) · ${out.cipher} · zip sha256 ${out.zip.sha256.slice(0, 16)}…`), el('div', { class: 'mono small' }, out.zip.path), el('div', { class: 'mono small' }, `receipt: ${out.receipt_path}`), mismatches ? el('div', { class: 'status', 'data-s': 'dropped' }, `${mismatches} member hash(es) differ from the case manifest`) : el('span', { class: 'status', 'data-s': 'captured' }, 'member hashes match the case')); toast('Encrypted evidence zip written', 'good'); } }
    catch (error) { result.textContent = `Export failed: ${error.message}`; }
    finally { sync(); }
  };
}
function openNote() { if (!state.session) return; $('noteDialog').classList.remove('hidden'); $('noteText').value = ''; $('noteText').focus(); $('noteCancel').onclick = () => $('noteDialog').classList.add('hidden'); $('noteSave').onclick = async () => { const text = $('noteText').value.trim(); if (!text) return; await window.fwr.addNote({ text, tabId: state.activeTabId }); $('noteDialog').classList.add('hidden'); toast('Note journaled', 'good'); }; }
// Where the recorded page sits inside the recorder window (fractions), journaled when it changes: the viewer uses it to show the page alone.
function reportPageArea() { try { if (!state.session) return; const v = state.viewport && activeView() ? activeView() : $('views'); const b = v.getBoundingClientRect(); if (!(b.width > 50) || !(b.height > 50)) return; const a = { fx: b.left / innerWidth, fy: b.top / innerHeight, fw: b.width / innerWidth, fh: b.height / innerHeight }; const key = Object.values(a).map((x) => x.toFixed(4)).join(','); if (key === state.pageAreaKey) return; state.pageAreaKey = key; emit({ type: 'page-area', fx: Number(a.fx.toFixed(4)), fy: Number(a.fy.toFixed(4)), fw: Number(a.fw.toFixed(4)), fh: Number(a.fh.toFixed(4)) }); } catch (_) { /* layout not ready */ } }
let pageAreaTimer = null; window.addEventListener('resize', () => { clearTimeout(pageAreaTimer); pageAreaTimer = setTimeout(reportPageArea, 300); });
setInterval(reportPageArea, 2000);
function togglePanel() { setTimeout(reportPageArea, 120); setTimeout(() => { if (state.viewport) layoutViewport(false); }, 160); state.panelOpen = !state.panelOpen; document.querySelector('.workspace').classList.toggle('panel-closed', !state.panelOpen); $('panelBtn').setAttribute('aria-pressed', state.panelOpen ? 'true' : 'false'); }
function wireFeedMode() { const buttons = document.querySelectorAll('#feedMode button'); if (!buttons.length) return; buttons.forEach((b) => b.addEventListener('click', () => { buttons.forEach((o) => o.setAttribute('aria-pressed', o === b ? 'true' : 'false')); $('panelFeed').classList.toggle('highlights', b.dataset.mode === 'highlights'); })); $('panelFeed').classList.add('highlights'); }
function showPanel(name) { state.panelTab = name; const fm = $('feedMode'); if (fm) fm.classList.toggle('hidden', name !== 'feed'); for (const button of document.querySelectorAll('.panel-tabs button')) button.setAttribute('aria-selected', button.dataset.panel === name ? 'true' : 'false'); $('panelFeed').classList.toggle('hidden', name !== 'feed'); $('panelAnalysis').classList.toggle('hidden', name !== 'analysis'); $('panelHealth').classList.toggle('hidden', name !== 'health'); if (name === 'analysis') renderAnalysis(); if (name === 'health') renderHealthPanel(state.lastHealth); }
function onLiveFeed(payload) {
  if (!payload) return;
  if (payload.total !== state.eventsTotal) state.lastEventSeenAt = Date.now(); renderSinceLast();
  state.eventsTotal = payload.total; state.artifactsTotal = payload.artifacts; if (payload.story) state.story = payload.story; if (Array.isArray(payload.clipboard)) { const changed = JSON.stringify(payload.clipboard.map((c) => [c.hash, c.count])) !== JSON.stringify((state.clipboard || []).map((c) => [c.hash, c.count])); state.clipboard = payload.clipboard; if (changed && state.panelTab === 'analysis') renderAnalysis(); }
  $('eventCount').textContent = String(payload.total); $('artifactCount').textContent = String(payload.artifacts);
  const video = (payload.video || []).find((t) => t.window_id === (state.info.windowId || 'WIN-main')) || payload.video?.[0];
  if (video) { $('videoChip').dataset.s = video.status; $('videoLabel').textContent = `video ${video.frame_count} frames · ${video.observed_fps || 0} fps${video.dropped_frames ? ` · ${video.dropped_frames} dropped` : ''}`; } else { $('videoChip').dataset.s = 'unavailable'; $('videoLabel').textContent = 'no video track'; }
  state.lastVideo = video || null;
  if (Array.isArray(payload.observations)) { state.observations = payload.observations; const important = payload.observations.filter((o) => o.weight !== 'info'); const badge = $('alertCount'); badge.textContent = String(important.length); badge.classList.toggle('hidden', !important.length); badge.dataset.w = important.some((o) => o.weight === 'high') ? 'high' : 'notable'; if (state.panelTab === 'analysis') renderAnalysis(); const newHigh = important.filter((o) => o.weight === 'high' && !(state.seenAlerts || (state.seenAlerts = new Set())).has(o.id + o.title)); newHigh.forEach((o) => state.seenAlerts.add(o.id + o.title)); if (newHigh.length && !state.finishing && $('finishDialog').classList.contains('hidden')) toast(`Observation (high attention): ${newHigh[0].title}${newHigh.length > 1 ? ` (+${newHigh.length - 1})` : ''}`, 'observation'); }
  if (payload.health) { state.lastHealth = payload.health; $('healthChip').dataset.s = payload.health.overall; $('healthLabel').textContent = healthText(payload.health); }
  $('healthChip').title = [`Capture health: ${payload.health?.overall || 'pending'}${payload.health?.issue_count ? ` · ${payload.health.issue_count} issues` : ''}`, `${state.artifactsTotal} artifacts`, $('videoLabel').textContent, state.netlogNote || ''].filter(Boolean).join('\n') + '\nOpen the Health tab for detail.';
  const feed = $('panelFeed'); const atBottom = feed.scrollTop + feed.clientHeight >= feed.scrollHeight - 40;
  feed.querySelector('.feed-empty')?.remove();
  for (const item of payload.fresh || []) {
    if (item.type === 'health-status' || item.type === 'scroll' || item.type === 'hover' || item.type === 'dom-mutation-summary' || item.type === 'permission-check') continue; /* journaled, but too chatty for the live feed */
    const hookName = item.type === 'main-world-hook-event' ? String(item.detail || '').split(' · ')[0] : '';
    if (/^simulated-api-defined$/.test(hookName)) continue; /* setup bookkeeping from our own page hooks, journaled but never interesting live */
    const category = CM.categorize(item.type);
    const highlight = /^(lure-text-detected|identity-switch|bot-gate-detected|did-navigate|tab-created|tab-closed|popup-request|service-worker-register|popup-window-created|download-start|download-complete|download-blocked|permission-prompt|permission-request|device-permission-request|display-media-request|clipboard-(write|read)|copy|cut|paste|credential-|protocol-message|websocket-open|websocket-closed|notifications-|analyst-|javascript-dialog|file-chooser|file-selected|service-worker-event|manual-screenshot|render-process-gone|navigation-blocked|popup-blocked)/.test(item.type) || (hookName && /passkey|device-scan|media-capture|notification-shown|webrtc|hook-event-flood/.test(hookName));
    const label = feedLabel(item.type, hookName);
    const detailText = [item.tab_id && item.tab_id !== 'unknown' ? tabTitle(item.tab_id) : '', hookName ? String(item.detail || '').split(' · ').slice(1).join(' · ') : (item.detail || item.url || '')].filter(Boolean).join(' · ');
    // Identical consecutive entries fold into one row with a count, so bursts read as one thing.
    const last = feed.lastElementChild;
    if (last && last.dataset.key === `${label}|${detailText}`) { const n = Number(last.dataset.n || 1) + 1; last.dataset.n = String(n); last.querySelector('.rep').textContent = `×${n}`; last.querySelector('.rep').classList.remove('hidden'); last.querySelector('.t').textContent = relTime(item.t); continue; }
    const node = el('div', { class: 'feed-item', 'data-hl': highlight ? '1' : null, 'data-key': `${label}|${detailText}`, title: `${item.type}${hookName ? ` (${hookName})` : ''}\n${item.event_id}\n${item.url || ''}` }, el('span', { class: 'sw', 'data-cat': category }), el('div', null, el('div', { class: 'head' }, el('span', { class: 'ty' }, label), el('span', { class: 'rep hidden' }), item.relation && item.relation !== 'unknown' ? el('span', { class: `rel ${item.relation}`, title: `Causal relation to the triggering action: ${item.relation}` }, item.relation) : null, el('span', { class: 't' }, relTime(item.t))), detailText ? el('div', { class: 'detail' }, detailText) : null));
    feed.appendChild(node);
  }
  while (feed.childElementCount > 300) feed.removeChild(feed.firstChild);
  if (atBottom) feed.scrollTop = feed.scrollHeight;
  if (state.panelTab === 'health') renderHealthPanel(payload.health); else if (state.panelTab === 'analysis' && payload.story && !Array.isArray(payload.observations)) renderAnalysis();
}
/** Plain-language feed labels; the raw journal type stays in the row tooltip. */
const FEED_LABELS = { 'lure-text-detected': 'Lure on page', 'identity-switch': 'Identity switched', 'bot-gate-detected': 'Bot gate detected', 'did-navigate': 'Navigated', 'did-navigate-in-page': 'In-page navigation', 'will-redirect': 'Redirect', 'tab-created': 'Tab opened', 'tab-closed': 'Tab closed', 'tab-close': 'Tab closed', 'popup-request': 'Popup requested', 'popup-window-created': 'Popup window opened', 'popup-blocked': 'Popup blocked', 'navigation-blocked': 'Navigation blocked', 'download-start': 'Download started', 'download-complete': 'Download saved', 'download-blocked': 'Download blocked', 'permission-prompt': 'Permission prompt', 'permission-request': 'Permission requested', 'permission-decision': 'Permission decided', 'device-permission-request': 'Device access requested', 'display-media-request': 'Screen capture requested', 'clipboard-write': 'Clipboard written', 'clipboard-read': 'Clipboard read', copy: 'Copy', cut: 'Cut', paste: 'Paste', 'protocol-message': 'Protocol message', 'websocket-open': 'WebSocket opened', 'websocket-closed': 'WebSocket closed', 'websocket-frame': 'WebSocket frame', 'network-request': 'Request', 'network-response': 'Response', 'network-failed': 'Request failed', 'console-message': 'Console', click: 'Click', 'pointer-down': 'Pointer down', keydown: 'Key press', input: 'Input', 'form-submit': 'Form submitted', 'javascript-dialog': 'Page dialog', 'file-chooser': 'File chooser', 'file-selected': 'File selected', 'service-worker-event': 'Service worker', 'manual-screenshot': 'Screenshot taken', screenshot: 'Screenshot', 'dom-snapshot': 'DOM snapshot', 'analyst-note': 'Analyst note', 'analyst-address-navigation': 'You navigated', 'analyst-navigation': 'You navigated', 'analyst-finish': 'Finishing', 'render-process-gone': 'Page crashed', 'page-title': 'Title changed' };
function humanize(raw) { const t = String(raw || '').replace(/[-_]+/g, ' ').trim(); return t ? t[0].toUpperCase() + t.slice(1) : 'Event'; }
function feedLabel(type, hookName) { if (hookName) return humanize(hookName); if (FEED_LABELS[type]) return FEED_LABELS[type]; if (/^credential-/.test(type)) return 'Credential ' + humanize(type.slice(11)).toLowerCase(); if (/^notifications?-/.test(type)) return 'Notification ' + humanize(type.replace(/^notifications?-/, '')).toLowerCase(); return humanize(type); }
/** Seconds since the journal count last grew, shown once it passes 10 s. Updated each second while recording. */
function renderSinceLast() {
  const el = $('sinceLast'); if (!el) return; clearTimeout(renderSinceLast.timer);
  if (!state.session || state.finishing || !state.lastEventSeenAt) { el.classList.add('hidden'); return; }
  const s = Math.floor((Date.now() - state.lastEventSeenAt) / 1000);
  if (s >= 10) { el.textContent = ` · last event ${s < 120 ? `${s} s` : `${Math.floor(s / 60)} min`} ago`; el.classList.remove('hidden'); } else el.classList.add('hidden');
  renderSinceLast.timer = setTimeout(renderSinceLast, 1000);
}
function healthText(h) { const o = h?.overall || 'pending'; const n = h?.issue_count || 0; const word = { captured: 'All sources recording', partial: 'Recording with gaps', limited: 'Recording with limits', unavailable: 'Recording problem', 'in-progress': 'Capturing', pending: 'Starting capture…' }[o] || `Capture ${o}`; return n && o !== 'captured' ? `${word} · ${n} issue${n === 1 ? '' : 's'}` : word; }
function updateBlankHint() { const tab = state.tabs.get(state.activeTabId); const blank = Boolean(tab) && state.kind === 'main' && (!tab.url || tab.url === 'about:blank') && !tab.loading; $('blankHint').classList.toggle('hidden', !blank); }
// ---------------------------------------------------------------- analysis panel
// The recorder's answer so far: a verdict line, the pages visited as a tree with what each did, and the findings.
// Everything here is derived from the journal by the main process; the sealed viewer recomputes it with evidence links.
function storyTab(tabId) { return (state.story?.tabs || []).find((t) => t.tab_id === tabId) || null; }
function storyTitle(tabId) { const t = storyTab(tabId); return t ? (t.title || t.host || t.url || tabId) : null; }
function tabTitle(tabId) { const tab = state.tabs.get(tabId); if (tab) return (tab.title || tab.url || tabId).slice(0, 28); const s = storyTitle(tabId); return s ? s.slice(0, 28) : tabId; }
// Long hosts are cut in the middle, never at the end: the right-hand site (example.co.uk, microsoftonline.com) is what tells lookalikes apart. The full host is in the title.
function shortHost(h, limit) { const max = limit > 10 ? limit : 30; /* .map(shortHost) passes an index here */ const host = String(h || '').replace(/^www\./, ''); if (host.length <= max) return host; const parts = host.split('.'); const keep = parts.length > 2 && parts[parts.length - 2].length <= 3 ? 3 : 2; const right = parts.slice(-keep).join('.'); const left = max - right.length - 1; return left >= 3 ? `${host.slice(0, left)}…${right}` : `…${right}`; }
function countsLine(t) {
  const c = t.counts || {}; const parts = [];
  if (c.requests) parts.push(`${c.requests} request${c.requests === 1 ? '' : 's'}${c.hosts > 1 ? ` to ${c.hosts} hosts` : ''}`);
  if (c.popups) parts.push(`opened ${c.popups} popup${c.popups === 1 ? '' : 's'}`);
  if (c.clipboard) parts.push(`wrote the clipboard ×${c.clipboard}`);
  if (c.contract_reads) parts.push(`read a smart contract ×${c.contract_reads}`);
  if (c.downloads) parts.push(`${c.downloads} download${c.downloads === 1 ? '' : 's'}`);
  if (c.credentials) parts.push('credential fields');
  if (c.permissions) parts.push(`${c.permissions} permission request${c.permissions === 1 ? '' : 's'}`);
  if (c.dialogs) parts.push(`${c.dialogs} dialog${c.dialogs === 1 ? '' : 's'}`);
  return parts.join(' · ');
}
function renderAnalysis() {
  const panel = $('panelAnalysis'); if (!panel || panel.classList.contains('hidden')) return;
  const scrollTop = panel.scrollTop; panel.innerHTML = '';
  const observations = state.observations || []; const verdict = CM.verdictOf(observations);
  const byTab = {}; observations.forEach((o) => { if (!o.tab_id || o.weight === 'info') return; const cur = byTab[o.tab_id]; if (!cur || (o.weight === 'high' && cur !== 'high')) byTab[o.tab_id] = o.weight; });

  // Verdict: one line, then the behaviours that earned it.
  const highN = (verdict.tags || []).length && verdict.level === 'high' ? (payloadHigh(verdict)) : 0; const noteN = Math.max(0, verdict.count - highN);
  const text = verdict.count ? `${verdict.count} observation${verdict.count === 1 ? '' : 's'}${highN ? `: ${highN} high attention${noteN ? `, ${noteN} notable` : ''}` : ''}` : 'No rule matched yet';
  const v = el('div', { class: 'verdict', 'data-w': verdict.level, title: verdict.level === 'clear' ? 'No observation rule has matched so far. That is not a finding that the page is safe.' : 'Rules that matched something in the journal so far. High and notable are how much attention a rule asks for, not a finding about a site.' }, el('b', { class: 'verdict-label' }, text));
  if (verdict.tags.length) v.appendChild(el('div', { class: 'vtags' }, verdict.tags.map((t) => el('button', { type: 'button', class: 'vtag', 'data-w': t.weight, title: t.observation.title, onclick: () => { const target = panel.querySelector(`[data-obs="${CSS.escape(t.observation.id + '|' + t.observation.title)}"]`); if (target) { target.scrollIntoView({ block: 'center' }); target.classList.add('lit'); setTimeout(() => target.classList.remove('lit'), 1600); } } }, t.label))));
  panel.appendChild(v);

  // Staged on the clipboard: every distinct text a page tried to put there, kept on screen for the whole case (it never reached the real clipboard).
  const allClips = state.clipboard || []; const clips = allClips.filter((c) => !c.flavour_of); // another flavour of a copy is told with its plain text, not as a text of its own
  if (clips.length) {
    panel.appendChild(el('h4', null, 'Staged on the clipboard', el('span', { class: 'h4-count mono' }, String(clips.length))));
    const list = el('ol', { class: 'findings clips' });
    clips.slice().reverse().forEach((c) => {
      const risky = c.risk && c.risk !== 'none'; const open = (state.clipOpen || (state.clipOpen = new Set())).has(c.hash);
      const copyBtn = el('button', { type: 'button', class: 'btn sm', title: 'Puts this exact text on your real clipboard (journaled)' }, 'Copy');
      copyBtn.addEventListener('click', async () => { if (risky && !window.confirm('This text matches command patterns. It will go on your real clipboard. Never paste it into Run, a terminal or PowerShell. Copy it?')) return; const r = await window.fwr.releaseQuarantined(c.event_id); toast(r && r.ok ? 'Copied to your clipboard (journaled)' : 'Could not copy: the case has closed', r && r.ok ? '' : 'bad'); });
      const long = c.text.length > 220 || c.text.split('\n').length > 4;
      const toggle = long ? el('button', { type: 'button', class: 'btn sm ghost', onclick: () => { if (open) state.clipOpen.delete(c.hash); else state.clipOpen.add(c.hash); renderAnalysis(); } }, open ? 'Show less' : 'Show all ' + c.length.toLocaleString() + ' characters') : null;
      list.appendChild(el('li', { class: 'finding clip', 'data-w': c.risk === 'high' ? 'high' : risky ? 'notable' : 'info' },
        el('span', { class: 'story-mark', 'data-w': c.risk === 'high' ? 'high' : risky ? 'notable' : '' }, c.risk === 'high' ? 'high' : risky ? 'cmd' : 'text'),
        el('div', { class: 'story-body' },
          el('pre', { class: 'clip-text' + (open ? ' open' : '') }, c.text + (c.length > c.text.length ? '\n… first 4,000 characters shown' : '')),
          c.reaches && c.reaches.length ? el('div', { class: 'clip-reach mono' }, 'addresses in it: ' + c.reaches.join(' · ')) : null,
          (() => { const part = allClips.filter((x) => x.flavour_of === c.hash); const began = part.filter((x) => /selection/i.test(String(x.method || ''))); const also = part.filter((x) => !/selection/i.test(String(x.method || ''))); const said = [also.length ? 'also set as ' + also.map((x) => flavourWord(x.format) + ' (' + x.length + ' characters)').join(', ') : '', began.length ? 'the copy began with a copied selection of ' + began[0].length + ' character' + (began[0].length === 1 ? '' : 's') : ''].filter(Boolean).join(' · '); return said ? el('div', { class: 'finding-meta mono' }, said) : c.format && !/^text(\/plain)?$/.test(String(c.format)) ? el('div', { class: 'finding-meta mono' }, 'set as ' + flavourWord(c.format) + ' only') : null; })(),
          el('div', { class: 'finding-meta mono' }, [c.count > 1 ? '×' + c.count : '', c.classification || '', (c.signals || []).join('+'), c.layers && c.layers.length ? 'hidden layers: ' + c.layers.join(', ') : '', relTime(c.last_at), shortHost(storyTab(c.tab_id)?.host) || ''].filter(Boolean).join(' · ')),
          el('div', { class: 'value-actions' }, copyBtn, toggle))));
    });
    panel.appendChild(list);
  }
  // Where you are: tabs as a tree, popups under their opener, each page chain as hosts.
  panel.appendChild(el('h4', null, 'Tabs and pages'));
  const tabs = state.story?.tabs || []; const windows = state.story?.windows || [];
  if (!tabs.length) panel.appendChild(el('p', { class: 'feed-empty' }, 'Waiting for the first page…'));
  const tree = el('div', { class: 'story-tree' });
  const windowKind = (id) => (windows.find((w) => w.window_id === id) || {}).kind || 'main';
  const children = (id) => tabs.filter((t) => t.opener_tab_id === id);
  const roots = tabs.filter((t) => !t.opener_tab_id || !tabs.some((p) => p.tab_id === t.opener_tab_id));
  const row = (t, depth) => {
    const here = state.tabs.has(t.tab_id); const active = t.tab_id === state.activeTabId; const weight = byTab[t.tab_id] || null;
    const chain = (t.pages || []).map((p) => p.host).filter(Boolean); const current = chain.length ? chain[chain.length - 1] : (t.host || (t.url === 'about:blank' || !t.url ? 'blank tab' : t.url));
    const redirects = (t.pages || []).reduce((n, p) => n + (p.redirects || 0), 0);
    const node = el(here ? 'button' : 'div', { type: here ? 'button' : null, class: `story-row${active ? ' active' : ''}${t.closed ? ' closed' : ''}`, style: `--depth:${depth}`, 'data-tab': t.tab_id, title: here ? `${t.url || t.tab_id}\nClick to switch to this tab` : `${t.url || t.tab_id}\nIn ${windowKind(t.window_id) === 'popup' ? 'a popup window' : 'another window'}`, onclick: here ? () => activateTab(t.tab_id) : null },
      el('span', { class: 'story-mark', 'data-w': weight || '' }, weight === 'high' ? 'high' : weight === 'notable' ? 'note' : ''),
      el('div', { class: 'story-body' },
        el('div', { class: 'story-head' }, el('span', { class: 'story-host', title: String(current || '') }, shortHost(current)), windowKind(t.window_id) === 'popup' ? el('span', { class: 'story-kind' }, 'popup window') : null, el('span', { class: 'story-t mono' }, t.first_at ? relTime(t.first_at) : '')),
        t.title ? el('div', { class: 'story-title' }, t.title) : null,
        chain.length > 1 ? el('div', { class: 'story-chain mono' }, chain.slice(0, -1).map(shortHost).join(' → ') + ' → ' + shortHost(current) + (redirects ? ` (${redirects} redirect${redirects === 1 ? '' : 's'})` : '')) : redirects ? el('div', { class: 'story-chain mono' }, `${redirects} redirect${redirects === 1 ? '' : 's'} on the way`) : null,
        countsLine(t) ? el('div', { class: 'story-counts' }, countsLine(t) + (t.closed ? ' · closed' : '')) : t.closed ? el('div', { class: 'story-counts' }, 'closed') : null));
    tree.appendChild(node);
    children(t.tab_id).forEach((c) => row(c, Math.min(depth + 1, 4)));
  };
  roots.forEach((t) => row(t, 0));
  panel.appendChild(tree);

  // Observations: the findings as a numbered ledger.
  const important = observations.filter((o) => o.weight !== 'info'); const info = observations.length - important.length;
  panel.appendChild(el('h4', null, 'Observations', important.length ? el('span', { class: 'h4-count mono' }, String(important.length)) : null));
  if (!important.length) panel.appendChild(el('p', { class: 'feed-empty' }, observations.length ? 'Only informational notes so far.' : 'No observation rule has matched yet. Observations appear here as the pages act.'));
  const ledger = el('ol', { class: 'findings' });
  important.forEach((o) => ledger.appendChild(el('li', { class: 'finding', 'data-w': o.weight, 'data-obs': o.id + '|' + o.title },
    el('span', { class: 'story-mark', 'data-w': o.weight }, o.weight === 'high' ? 'high' : 'note'),
    el('div', { class: 'story-body' }, el('b', { class: 'finding-title' }, o.title), o.detail ? el('p', { class: 'finding-detail' }, o.detail) : null, el('div', { class: 'finding-meta mono' }, [o.ms ? relTime(new Date(o.ms).toISOString()) : '', o.tab_id ? shortHost(storyTab(o.tab_id)?.host) || tabTitle(o.tab_id) : ''].filter(Boolean).join(' · '))))));
  panel.appendChild(ledger);
  if (info) panel.appendChild(el('details', { class: 'info-fold' }, el('summary', null, `${info} informational note${info === 1 ? '' : 's'}`), el('ul', { class: 'info-list' }, observations.filter((o) => o.weight === 'info').map((o) => el('li', { title: o.detail || '' }, o.title)))));
  panel.appendChild(el('p', { class: 'hint', style: 'padding:10px 8px 4px' }, 'Descriptive, from the journal so far; not a verdict. The sealed viewer links every observation to its evidence.'));
  panel.scrollTop = scrollTop;
}
function renderCasePanel() { renderAnalysis(); }
function renderHealthPanel(summary) { const panel = $('panelHealth'); panel.innerHTML = ''; if (!summary) { panel.appendChild(el('p', { class: 'feed-empty' }, 'Capture health appears once the first events are journaled.')); return; } panel.appendChild(el('h4', null, 'Acquisition summary')); panel.appendChild(el('div', { class: 'health-row' }, el('span', { class: 'id' }, 'overall'), el('span', { class: 'status', 'data-s': summary?.overall || 'pending' }, summary?.overall || 'pending'))); for (const [status, count] of Object.entries(summary?.counts || {})) panel.appendChild(el('div', { class: 'health-row' }, el('span', { class: 'id' }, `${count} source${count === 1 ? '' : 's'}`), el('span', { class: 'status', 'data-s': status }, status))); const v = state.lastVideo; panel.appendChild(el('h4', null, 'Recording'));
  panel.appendChild(el('div', { class: 'health-row' }, el('span', { class: 'id' }, v ? `window video · ${v.frame_count} frames · ${v.observed_fps || 0} fps${v.dropped_frames ? ` · ${v.dropped_frames} dropped` : ''}` : 'window video'), el('span', { class: 'status', 'data-s': v?.status || 'unavailable' }, v?.status || 'none')));
  panel.appendChild(el('div', { class: 'health-row' }, el('span', { class: 'id' }, `${state.artifactsTotal} artifacts · ${state.netlogNote || 'NetLog'}`)));
  panel.appendChild(el('p', { class: 'hint', style: 'padding:8px 6px' }, `${summary?.issue_count || 0} issues recorded. The full per-source ledger with reasons and counters is in the sealed case viewer.`)); }

init().catch((error) => toast(error.message, 'error'));
