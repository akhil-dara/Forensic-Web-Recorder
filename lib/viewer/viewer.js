/* Forensic Web Recorder offline case viewer. Inert by design: no remote loads, no navigation to captured URLs. */
(function () {
  'use strict';
  var M = window.FWRCaseModel;
  // Derived at build time from the full events (the inline copy below shortens long bodies); a viewer without it derives here.
  (function () { var D = window.CASE_DERIVED; if (!D || D.error || !D.observations) return; M = Object.assign({}, M, { deriveObservations: function () { return D.observations; }, deriveDataFlows: function () { return D.data_flows; }, deriveCaptureChannels: function () { return D.capture_channels; } }); })();
  var manifest = window.CASE_MANIFEST || {};
  var events = window.CASE_EVENTS || [];
  var videoTracks = window.CASE_VIDEO || [];
  var artifacts = window.CASE_ARTIFACTS || manifest.artifacts || [];
  var model = M.buildCaseModel({ manifest: manifest, events: events, artifacts: artifacts });
  var artifactsById = {}; artifacts.forEach(function (a) { if (a.artifact_id) artifactsById[a.artifact_id] = a; });
  // The video, screenshots and saved files sit in the artifacts folder beside this page. Opened on its own (File Explorer
  // copies out only the page when it is double-clicked inside a .webcase.zip), none of them load: check once, then say so.
  var filesState = 'unknown';
  var inZip = /\.zip[\\/]/i.test(decodeURIComponent(location.pathname || ''));
  function showFilesMissing() {
    if (document.getElementById('fwr-files-missing')) return;
    var box = h('div', { id: 'fwr-files-missing', class: 'files-missing', role: 'alert' },
      h('b', null, 'The case files are not next to this page.'),
      h('span', null, 'The video, screenshots and saved files are in the artifacts folder beside case-viewer.html, and this copy cannot reach them. ' + (inZip ? 'This page is being shown from inside a .zip. Close it, right-click' : 'If this page came from a .webcase.zip, close it, right-click') + ' the .zip, choose Extract All, and open case-viewer.html in the extracted folder.'),
      h('button', { type: 'button', class: 'btn', onclick: function () { box.remove(); } }, 'Dismiss'));
    document.body.appendChild(box);
  }
  (function checkCaseFiles() {
    var still = artifacts.filter(function (a) { return a.path && (a.kind === 'screenshot' || /^image\/(png|jpeg|webp)$/.test(a.mime || '')); })[0];
    if (!still) return;
    var probe = new Image();
    probe.onload = function () { filesState = 'present'; };
    probe.onerror = function () { filesState = 'missing'; showFilesMissing(); try { if (state.view === 'artifacts') render(); } catch (_) { } };
    probe.src = still.path;
  })();
  var CAT = {}; model.categories.forEach(function (c) { CAT[c.id] = c; });
  var state = { railOpen: { categories: true, health: false }, view: 'overview', selected: null, filters: { categories: {}, tabId: null, type: '', query: '', bucket: null }, filtered: [], playheadMs: model.start_ms, track: null, follow: true, range: null, playing: false, speed: 1, lastSeekInfo: null };
  model.categories.forEach(function (c) { state.filters.categories[c.id] = true; });

  // ---------- helpers ----------
  function h(tag, attrs) { var el = document.createElement(tag); if (attrs) Object.keys(attrs).forEach(function (k) { var v = attrs[k]; if (v === null || v === undefined || v === false) return; if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k === 'html') el.innerHTML = v; else if (k.indexOf('on') === 0 && typeof v === 'function') el.addEventListener(k.slice(2), v); else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v); else el.setAttribute(k, v === true ? '' : v); }); for (var i = 2; i < arguments.length; i++) append(el, arguments[i]); return el; }
  function append(el, child) { if (child === null || child === undefined || child === false) return; if (Array.isArray(child)) { child.forEach(function (c) { append(el, c); }); return; } el.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child); }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
  function pad(n, w) { var s = String(n); while (s.length < w) s = '0' + s; return s; }
  /** How times are written everywhere: 'both' (clock time in UTC, then time since the recording began), 'utc' or 'elapsed'. */
  function timeMode() { var t = layoutPref('fwr-time', null); return t === 'utc' || t === 'elapsed' ? t : 'both'; }
  function cycleTimeMode() { var next = { both: 'utc', utc: 'elapsed', elapsed: 'both' }[timeMode()]; setLayoutPref('fwr-time', next); render(); }
  function clock(ms) { var d = new Date(ms); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1, 2) + '-' + pad(d.getUTCDate(), 2) + ' ' + pad(d.getUTCHours(), 2) + ':' + pad(d.getUTCMinutes(), 2) + ':' + pad(d.getUTCSeconds(), 2) + '.' + pad(d.getUTCMilliseconds(), 3); }
  function rel(ms) { if (!isFinite(ms)) return '—'; var mode = timeMode(); if (mode === 'utc') return clock(ms); if (mode === 'both') return clock(ms) + ' ' + elapsed(ms); return elapsed(ms); }
  function elapsed(ms) { if (!isFinite(ms)) return '—'; var d = ms - model.start_ms; var sign = d < 0 ? '-' : '+'; d = Math.abs(d); var s = Math.floor(d / 1000); return sign + pad(Math.floor(s / 60), 2) + ':' + pad(s % 60, 2) + '.' + pad(Math.round(d % 1000), 3); }
  function utc(ms) { return isFinite(ms) ? new Date(ms).toISOString().replace('T', ' ').replace('Z', ' UTC') : '—'; }
  function dur(ms) { if (!isFinite(ms)) return '—'; if (ms < 1000) return Math.round(ms) + ' ms'; if (ms < 60000) return (Math.round(ms / 100) / 10) + ' s'; var m = Math.floor(ms / 60000); return m + ' min ' + Math.round((ms - m * 60000) / 1000) + ' s'; }
  function bytes(n) { if (!isFinite(n)) return '—'; if (n < 1024) return n + ' B'; if (n < 1048576) return (n / 1024).toFixed(1) + ' KiB'; if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MiB'; return (n / 1073741824).toFixed(2) + ' GiB'; }
  /** Shortened at a word boundary, so a quote never stops mid-word. */
  function words(s, n) { s = String(s === undefined || s === null ? '' : s); if (s.length <= n) return s; var cut = s.lastIndexOf(' ', n); return s.slice(0, cut > n * 0.6 ? cut : n) + '\u2026'; }
  var ROW_TEXT_CAP = 4000;
  /** Text for a row. Not cut to the column: the stylesheet clips what does not fit, and the value stays whole in the page. n is the old character budget, kept for callers. */
  function short(s, n) { s = String(s === undefined || s === null ? '' : s); return s.length > ROW_TEXT_CAP ? s.slice(0, ROW_TEXT_CAP) + '…' : s; }
  /** A long value in a table cell: two lines until it is clicked, whole in the page either way. */
  function longText(value) { var el = h('span', { class: 'long', title: 'Click to show all of it', tabindex: '0' }, value); var flip = function () { el.classList.toggle('open'); }; el.addEventListener('click', flip); el.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); flip(); } }); return el; }
  function cellContent(v) { if (v === undefined || v === null) return ''; if (typeof v === 'object' && v.nodeType) return v; var t = String(v); return t.length > 140 ? longText(t) : t; }
  var tabNumbers = null;
  function tabNumber(id) { if (!tabNumbers) { tabNumbers = {}; Object.keys(model.tabs).map(function (k) { return model.tabs[k]; }).sort(function (a, b) { return (a.first_ms || 0) - (b.first_ms || 0); }).forEach(function (t, i) { tabNumbers[t.tab_id] = i + 1; }); } return tabNumbers[id] || null; }
  /** A host cut in the middle so its registrable domain stays whole: login.microsoftonline.com.evil.example -> login…evil.example. */
  function midHost(host, n) { host = String(host || ''); n = Math.max(n || 34, 8); if (host.length <= n) return host; if (host.charAt(0) === '[') return host.slice(0, n - 2) + '…]'; var site = (M && M.siteOf ? M.siteOf(host) : '') || host; if (site.length >= n - 2) return '…' + site.slice(site.length - (n - 1)); return host.slice(0, n - site.length - 1) + '…' + site; }
  /** The host of an address: user-info (user:pass@) is skipped, so microsoft.com:x@evil.example reads evil.example; IPv6 keeps its brackets. */
  function hostPort(u) { var m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^\/?#@]*@)?(\[[^\]]*\]|[^\/?#:]*)(:\d+)?/i.exec(String(u || '')); return m ? { host: m[1].toLowerCase(), port: m[2] || '' } : null; }
  function hostOfUrl(u) { var hp = hostPort(u); return hp ? hp.host : ''; }
  /** Titles a page sets that say nothing about where it is: the host is shown next to them. */
  var GENERIC_TITLE = /^(|untitled|popup|new tab|loading.*|about:blank|document|index|home|page|redirect(ing)?.*|please wait.*|just a moment.*|one moment.*|sign ?in|log ?in|login|verify|verification|security check|[\W\d_]*)$/i;
  function tabText(t) { var host = hostOfUrl(t.url); var title = String(t.title || '').trim(); if (!title) return host ? midHost(host) : (t.url ? String(t.url).slice(0, 40) + (String(t.url).length > 40 ? '…' : '') : 'Untitled'); if (title === t.url && !host) return title.slice(0, 40) + (title.length > 40 ? '…' : ''); return GENERIC_TITLE.test(title) || title === t.url ? title + (host ? ' · ' + midHost(host) : '') : title; }
  function tabWhere(t) { var hp = hostPort(t.url); var u = String(t.url || ''); if (!hp || !hp.host) return u.length > 60 ? u.slice(0, 59) + '…' : u; var rest = u.replace(/^[a-z][a-z0-9+.-]*:\/\/[^\/?#]*/i, ''); return midHost(hp.host) + hp.port + (rest.length > 1 ? (rest.length > 24 ? rest.slice(0, 23) + '…' : rest) : ''); }
  function tabLabel(id) { var t = model.tabs[id]; if (!t) return id || ''; return (t.title || short(t.url, 32) || id); }
  function catColor(c) { return getComputedStyle(document.documentElement).getPropertyValue('--c-' + c).trim() || '#888'; }
  function summarize(e) {
    var t = e.type; var x = e;
    if (/^network-request$/.test(t)) return (x.method || 'GET') + ' ' + (x.url || '') + (x.redirect_response ? ' (after ' + x.redirect_response.status + ' redirect)' : '');
    if (t === 'network-response') return (x.status || '') + ' ' + (x.mime_type || '') + ' ' + (x.url || '') + (x.remote_ip ? ' · ' + x.remote_ip : '');
    if (t === 'network-failed') return (x.error_text || 'failed') + ' ' + (x.url || x.request_id || '');
    if (t === 'network-complete') return 'completed · ' + bytes(x.encoded_data_length) + ' · ' + (x.request_id || '');
    if (/^response-body/.test(t)) return (x.reason || x.encoding || '') + ' · ' + bytes(x.byte_length) + ' · ' + (x.request_id || '');
    if (t === 'click' || t === 'dblclick' || t === 'pointerdown' || t === 'pointerup' || t === 'contextmenu') { var tg = x.target || {}; return (tg.selector || tg.tag || '') + (tg.text ? ' “' + short(tg.text, 60) + '”' : '') + ' @ ' + x.x + ',' + x.y; }
    if (t === 'input' || t === 'change') { var f = x.field || {}; return (f.name || f.id || (x.target && x.target.selector) || '') + (f.sensitive ? ' · [REDACTED ' + (f.value_length || 0) + ' chars]' : f.value !== undefined ? ' = “' + short(f.value, 50) + '”' : ' · ' + (f.value_length || 0) + ' chars'); }
    if (t === 'keydown') return (x.key || '') + ' ' + ((x.target && x.target.selector) || '');
    if (t === 'submit') return 'form ' + ((x.target && x.target.selector) || '');
    if (/^did-navigate|^page-navigation|^will-|^analyst-/.test(t)) return x.url || x.page_url || '';
    if (t === 'page-title') return '“' + (x.title || '') + '”';
    if (t === 'console' || t === 'console-message' || t === 'console-log-entry') { var args = x.args; var text = Array.isArray(args) ? args.map(function (a) { return typeof a === 'string' ? a : a && a.value !== undefined ? String(a.value) : a && a.description || JSON.stringify(a); }).join(' ') : (x.message || x.text || ''); return '[' + (x.level || 'log') + '] ' + short(text, 160); }
    if (t === 'page-error') return x.message || '';
    if (/^popup-/.test(t)) return (x.disposition ? x.disposition + ' · ' : '') + (x.popup_url || x.url || '') + (x.relation_confidence ? ' · ' + x.relation_confidence : '') + (x.failure_reason ? ' · ' + x.failure_reason : '');
    if (t === 'tab-created' || t === 'tab-registered') return (x.popup ? 'popup ' : '') + (x.url || '') + (x.opener_tab_id ? ' · opener ' + x.opener_tab_id : '');
    if (t === 'tab-close' || t === 'tab-closed') return (x.page_url || '') + (x.close_reason ? ' · ' + x.close_reason : '');
    if (/^download-/.test(t)) return (x.filename || x.suggested_filename || '') + ' · ' + (x.state || t.replace('download-', '')) + (x.received_bytes !== undefined ? ' · ' + bytes(x.received_bytes) : '') + (x.url ? ' · ' + x.url : '');
    if (t === 'dns-over-https-answer') return (x.questions || []).map(function (q) { return q.name + ' ' + q.type; }).join(', ') + ' → ' + ((x.answers || []).length ? x.answers.map(function (a) { return a.data; }).join(', ') : 'no records (' + (x.rcode || '') + ')') + ' · via ' + (x.resolver || '');
    if (t === 'lure-text-detected') return (x.families || []).join(', ') + (x.matches && x.matches[0] ? ' · \u201c' + words(x.matches[0].text, 120) + '\u201d' : '');
    if (/^clipboard/.test(t) || t === 'copy' || t === 'paste' || t === 'cut') return (x.operation || x.method || t) + (x.outcome ? ' · ' + x.outcome : '') + (x.classification ? ' · ' + x.classification : '') + (x.content_length !== undefined ? ' · ' + x.content_length + ' chars' : '') + (typeof x.content_text_b64 === 'string' ? ' · text kept' : x.phase === 'result' ? '' : x.plaintext_retained === false ? ' · text not kept' : '');
    if (t === 'permission-request' || t === 'permission-check') return (x.permission || '') + ' · ' + (x.decision || (x.result === false ? 'denied' : '')) + ' · ' + (x.origin || x.page_url || '');
    if (t === 'capability-call') return (x.capability || '') + (x.name ? ' ' + x.name : '') + (x.phase ? ' · ' + x.phase : '') + (x.state ? ' · ' + x.state : '') + (x.outcome ? ' · ' + x.outcome : '');
    if (t === 'main-world-hook-event') return (x.hook_event_name || '') + (x.outcome ? ' · ' + x.outcome : '');
    if (/^websocket/.test(t)) return (x.url || x.request_id || '') + (x.payload_length !== undefined ? ' · ' + x.payload_length + ' bytes' : '') + (x.payload ? ' · ' + short(x.payload, 80) : '') + (x.status ? ' · ' + x.status : '');
    if (t === 'protocol-message') return (x.protocol || '') + ' ' + (x.message_type || '') + (x.method ? ' ' + x.method : '') + (x.collection ? ' ' + x.collection : '');
    if (t === 'eventsource-message') return (x.event_name || 'message') + ' · ' + short(x.data || '', 80);
    if (t === 'screenshot' || t === 'dom-snapshot') return (x.reason || '') + ' · ' + bytes(x.size) + ' · ' + (x.page_url || '');
    if (t === 'dom-mutation-summary') { /* What the page removed, described without its text */ var rem = (x.removed_elements || []).slice(0, 4).map(function (r) { return (r.tag || '?') + (r.id ? '#' + r.id : '') + (r.tag === 'script' ? (r.src ? ' ' + ((M.hostOf(r.src) || {}).host || r.src) : r.inline_chars ? ' inline ' + r.inline_chars + ' chars' : '') : r.text_chars ? ' ' + r.text_chars + ' chars of text' : ''); }); return 'added ' + (x.added_nodes || 0) + ' · removed ' + (x.removed_nodes || 0) + (x.added_text_chars ? ' · ' + x.added_text_chars + ' chars of text added' : '') + (rem.length ? ' · removed ' + rem.join(', ') + ((x.removed_elements || []).length > 4 ? ' and ' + ((x.removed_elements || []).length - 4) + ' more' : '') : ''); }
    if (t === 'finish-page-left') return 'the recorder left this page at finish, to record what it sends when left';
    if (t === 'on-screen-keypad') return 'an on-screen keypad (' + (x.keys || '') + ' keys): clicks on its keys are journaled without the key';
    if (t === 'field-value-set') return (x.field && (x.field.name || x.field.id) ? '“' + (x.field.name || x.field.id) + '” ' : 'a field ') + 'went from ' + (x.change ? x.change.from_length : '?') + ' to ' + (x.change ? x.change.to_length : '?') + ' characters after a keypad key click (no input event)';
    if (t === 'field-group') return (x.boxes || '') + ' one-character boxes treated as one code (values not kept)';
    if (t === 'context-menu-opened') return (x.context_kind || '') + (x.link_url ? ' · ' + x.link_url : '') + (x.selection_text ? ' · “' + short(x.selection_text, 40) + '”' : '') + ' @ ' + x.x + ',' + x.y;
    if (t === 'context-menu-command') return (x.command_id || '') + ' · ' + (x.outcome || '') + (x.destination_tab_id ? ' → ' + x.destination_tab_id : '');
    if (/^video-/.test(t)) return (x.window_id || '') + (x.status ? ' · ' + x.status : '') + (x.frame_count !== undefined ? ' · ' + x.frame_count + ' frames' : '') + (x.reason ? ' · ' + x.reason : '') + (x.message ? ' · ' + x.message : '');
    if (t === 'health-status') return (x.source_id || '') + ' → ' + (x.status || '') + (x.reason ? ' · ' + x.reason : '');
    if (t === 'render-process-gone') return (x.reason || '') + ' exit ' + x.exit_code + ' · ' + (x.page_url || '');
    if (t === 'javascript-dialog') return (x.dialog_type || '') + ' “' + short(x.message, 80) + '”';
    if (t === 'scroll') return 'y=' + x.y + ' of ' + x.scroll_height;
    if (t === 'hover') return (x.target && (x.target.selector + (x.target.text ? ' “' + short(x.target.text, 40) + '”' : ''))) || '';
    return x.message || x.reason || x.url || x.page_url || x.capability || x.source || '';
  }
  function eventTime(e) { return e._ms; }

  // ---------- video tracks ----------
  videoTracks.forEach(function (t) { t._frames = t.frame_index && t.frame_index.frames ? t.frame_index.frames : null; });
  function mediaToEpoch(track, mediaMs) { var frames = track._frames; if (!frames || !frames.length) return (track.first_frame_at_ms || track.started_at_ms || model.start_ms) + mediaMs; var lo = 0, hi = frames.length - 1; while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (frames[mid][1] <= mediaMs) lo = mid; else hi = mid - 1; } var f = frames[lo]; return f[2] + (mediaMs - f[1]); }
  function epochToFrame(track, ms) { if (track._frames && track._frames.length) return M.nearestIndexedFrame(track.frame_index, ms); var base = track.first_frame_at_ms || track.started_at_ms || model.start_ms; var media = Math.max(0, ms - base); return { frame_index: null, media_time_ms: media, captured_at_ms: base + media, delta_ms: 0, abs_delta_ms: 0, range: 'linear-estimate', estimated: true }; }
  function trackForWindow(windowId) { var exact = videoTracks.filter(function (t) { return t.window_id === windowId && t.status !== 'unavailable' && t.artifact_path; })[0]; return exact || null; }
  function defaultTrack() { return videoTracks.filter(function (t) { return t.status !== 'unavailable' && t.artifact_path; })[0] || null; }
  state.track = defaultTrack();

  // ---------- filtering ----------
  /** The events the Timeline's switches and ranges leave (categories, tab, type, zoomed range, heatmap bucket), before its filter text. */
  function tlBase(skipCategories) {
    var f = state.filters; var out = [];
    for (var i = 0; i < events.length; i++) {
      var e = events[i];
      if (!skipCategories && !f.categories[e._category]) continue;
      if (f.tabId && e.tab_id !== f.tabId && e.window_id !== f.tabId && e.opener_tab_id !== f.tabId && e.destination_tab_id !== f.tabId) continue;
      if (f.type && e.type !== f.type) continue;
      if (!skipCategories && state.range && (e._ms < state.range.startMs || e._ms > state.range.endMs)) continue;
      if (!skipCategories && f.bucket && (e._ms < f.bucket.startMs || e._ms >= f.bucket.endMs)) continue;
      out.push(i);
    }
    return out;
  }
  function applyFilters() { var out = tlBase(); if (state.filters.query.trim()) out = fqApply(out, TL_FQ, state.filters.query, tlDeep); state.filtered = out; }
  // The Timeline on the shared filter model. Fields of an event; a bare word is looked for in the whole event, as before.
  var TL_FQ = [
    { id: 'time', label: 'Time', text: function (i) { return rel(events[i]._ms); }, num: function (i) { return events[i]._ms - model.start_ms; } },
    { id: 'type', label: 'Type', text: function (i) { return events[i].type || ''; } },
    { id: 'cat', label: 'Category', text: function (i) { return tlCatLabel(events[i]._category); }, aliases: ['category'] },
    { id: 'tab', label: 'Tab', text: function (i) { var e = events[i]; return e.tab_id ? tabLabel(e.tab_id) : (e.window_id || ''); } },
    { id: 'host', label: 'Host', text: function (i) { var e = events[i]; var hh = M.hostOf(e.url || e.page_url || ''); return hh ? hh.host : ''; } },
    { id: 'url', label: 'URL', text: function (i) { var e = events[i]; return e.url || e.page_url || ''; } },
    { id: 'status', label: 'Status', text: function (i) { var v = events[i].status; return v === undefined || v === null ? '' : String(v); }, num: function (i) { var v = events[i].status; return v === undefined || v === null || v === '' || !isFinite(Number(v)) ? null : Number(v); } },
    { id: 'method', label: 'Method', text: function (i) { return String(events[i].method || '').toUpperCase(); } },
    { id: 'details', label: 'Details', text: function (i) { return summarize(events[i]); }, aliases: ['summary'] }
  ];
  function tlCatLabel(id) { for (var k = 0; k < model.categories.length; k++) if (model.categories[k].id === id) return model.categories[k].label; return id || ''; }
  function tlDeep(i, w) { var e = events[i]; if (!e._search) e._search = JSON.stringify(e).toLowerCase(); return e._search.indexOf(w) >= 0; }

  // ---------- header / nav / rail ----------
  var root = document.getElementById('app');
  var health = manifest.capture_health || {}; var summary = health.summary || {};
  function incompleteSources() { return Object.keys(health.sources || {}).map(function (k) { return health.sources[k]; }).filter(function (s) { return /^(partial|limited|failed|error|unavailable|missing)$/.test(String(s.status || '')); }); }
  function overallBadge() { var o = summary.overall || 'unknown'; var cls = o === 'captured' ? 'good' : o === 'partial' || o === 'limited' ? 'warn' : o === 'in-progress' ? 'bad' : ''; var inc = incompleteSources(); return h('button', { class: 'badge badge-btn ' + cls, title: (inc.length ? inc.map(function (s) { return s.source_id + ': ' + (s.reason || s.status); }).join('\n') + '\n' : '') + 'Opens Capture health. This is about what was captured, not about whether the package was changed.', onclick: function () { state.view = 'health'; render(); } }, h('span', { class: 'dot' }), ({ captured: 'Capture: all sources captured', partial: 'Capture: has gaps (' + inc.length + ' source' + (inc.length === 1 ? '' : 's') + ')', limited: 'Capture: limited', 'in-progress': 'Capture: not finished', unknown: 'Capture: state unknown' })[o] || ('Capture: ' + o)); }
  // Mark: a ruled notebook page with its red margin rule and the seal dot. Inline so the viewer stays a single offline file.
  var LOGO_SVG = '<svg viewBox="0 0 64 64" width="28" height="28"><defs><linearGradient id="fwrTile" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2b55c4"/><stop offset="1" stop-color="#172f78"/></linearGradient></defs><rect x="2" y="2" width="60" height="60" rx="14" fill="url(#fwrTile)"/><g fill="none" stroke="#f7faf3" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><path d="M32 10A22 22 0 0 0 32 54"/><path d="M32 10A11 22 0 0 0 32 54"/><path d="M12.600 22H22"/><path d="M12.600 42H22"/><path d="M32 10A22 22 0 0 1 54 32v8"/><path d="M37.500 19.200A14 14 0 0 1 46 32v15"/></g><circle cx="32" cy="32" r="5.600" fill="#ff5a4d"/></svg>';
  var THEME_ICONS = { system: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16Z" fill="currentColor"/></svg>', light: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>', dark: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/></svg>' };
  function themePref() { var t = layoutPref('fwr-theme', null); return t === 'light' || t === 'dark' ? t : 'system'; }
  function themeLabel() { return { system: 'follows the system', light: 'day', dark: 'night' }[themePref()]; }
  function applyTheme() { var t = themePref(); if (t === 'system') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t); }
  function cycleTheme() { var next = { system: 'light', light: 'dark', dark: 'system' }[themePref()]; setLayoutPref('fwr-theme', next); applyTheme(); render(); }
  applyTheme();
  try { window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () { if (themePref() === 'system') render(); }); } catch (_) { }
  // Verdict and behaviour tags: the case's answer in one line, visible from every view. Tags come only from findings the case model derived.
  // Verdict and behaviour tags: the case's answer in one line, visible from every view. Vocabulary comes from the case model.
  var observationsCache = null; function caseObservations() { if (!observationsCache) observationsCache = M.deriveObservations(model, events, indicators); return observationsCache; }
  /** The identity's name as chosen, without the intake screen's advice in brackets. */
  function profileName() { var p = manifest.profile || {}; var name = String(p.label || p.id || '—'); var cutAt = name.indexOf(' (recommended'); return cutAt > 0 ? name.slice(0, cutAt) : name; }
  function verdictStrip() {
    var v = M.verdictOf(caseObservations()); var obs = { length: v.count }; var level = v.level; var tags = v.tags.map(function (t) { return { label: t.label, obs: t.observation, weight: t.weight }; });
    var highN = caseObservations().filter(function (o) { return o.weight === 'high'; }).length; var noteN = v.count - highN;
    var text = v.count ? v.count + ' observation' + (v.count === 1 ? '' : 's') + ': ' + [highN ? highN + ' high attention' : '', noteN ? noteN + ' notable' : ''].filter(Boolean).join(', ') : 'No rule matched';
    return h('div', { class: 'verdict', 'data-w': level, title: level === 'clear' ? 'No observation rule matched. That is not a finding that the pages are safe.' : 'Rules that matched something in the journal. High and notable are how much attention a rule asks for, not a finding about a site. Open the Overview for the list.' },
      h('button', { class: 'verdict-label', title: text + (tags.length ? ' · ' + tags.map(function (t) { return t.label; }).join(', ') : '') + '. Open the Overview for the list.', onclick: function () { state.view = 'overview'; render(); } }, text),
      tags.map(function (t) { return h('button', { class: 'vtag', 'data-w': t.weight, title: t.obs.title, onclick: function () { selectEntityEvents(t.obs.event_indexes); } }, t.label); }));
  }
  function renderHeader() {
    var hdr = h('header', { class: 'hdr' },
      h('div', { class: 'brand' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true', html: LOGO_SVG }), h('div', null, h('b', null, 'Forensic Web Recorder'), h('small', null, 'Offline case viewer · inert'))),
      // Recording window, mode and profile live on the Overview's Target card; the header keeps only identity and status.
      h('span', { class: 'case-id', title: 'Case ' + (manifest.case_id || '') + '\n' + utc(Date.parse(manifest.created_utc)) + ' → ' + (manifest.finished_utc ? utc(Date.parse(manifest.finished_utc)) : 'unsealed') + '\nmode ' + (manifest.mode || '—') + ' · profile ' + profileName() + '\nJournal chain head ' + (manifest.event_chain_head || '—') + '\nClick to copy the case ID.', role: 'button', tabindex: '0', onclick: function () { copyText(manifest.case_id || ''); }, onkeydown: function (ev) { if (ev.key === 'Enter') copyText(manifest.case_id || ''); } }, manifest.case_id || '—'),
      // A static claim, not a check: neutral colour, and the title says this page did not re-check anything.
      manifest.sample ? h('span', { class: 'seal warn sample', title: manifest.sample_note || 'Sample case: made-up events, not a recording.' }, 'Sample · made up, no seal') : h('span', { class: 'seal ' + (manifest.finished_utc ? 'neutral' : 'warn'), title: manifest.finished_utc ? 'Sealed ' + utc(Date.parse(manifest.finished_utc)) + '.\nThis page shows the seal; it does not re-check it.\nTo check the case: Forensic Web Recorder → Open an existing case…' : (manifest.recovered ? 'Recovered from the journal; no seal was written.' : 'This case was not sealed.') }, manifest.finished_utc ? 'Sealed · not re-checked here' : manifest.recovered ? 'Recovered · not sealed' : 'Not sealed'),
      verdictStrip(),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn sm time-mode', 'aria-label': 'How times are written', title: 'How times are written: full date and time in UTC, time since the recording began, or both. Click to change.', onclick: cycleTimeMode }, { both: 'UTC + elapsed', utc: 'UTC', elapsed: 'Elapsed' }[timeMode()]),
      h('button', { class: 'btn sm find-value', onclick: function () { openFinder(); }, title: 'Find a value across every event and held response body (Ctrl+Shift+K)' }, 'Find a value'),
      h('a', { class: 'btn sm report-link', href: 'report.html', title: 'The readable record of this session, for reading, printing and handing over' }, 'Report'),
      overallBadge(),
      (function () { var available = videoTracks.filter(function (t) { return t.status !== 'unavailable' && t.artifact_path; }).length; return h('span', { class: 'badge ' + (available ? 'good' : 'warn') }, h('span', { class: 'dot' }), available ? 'Video ' + available + ' track' + (available === 1 ? '' : 's') : 'No video track'); })(),
      window.CASE_VIEWER_OMITTED ? h('button', { type: 'button', class: 'badge warn omitted-badge', 'aria-haspopup': 'dialog', title: 'What this viewer left out', onclick: showOmitted }, h('span', { class: 'dot' }), 'Viewer shows ' + Number(window.CASE_VIEWER_OMITTED.shown).toLocaleString('en-US') + ' of ' + Number(window.CASE_VIEWER_OMITTED.total).toLocaleString('en-US') + ' events') : null,
      h('button', { class: 'btn sm icon theme-toggle', title: 'Theme: ' + themeLabel() + ' (click to change)', 'aria-label': 'Change theme, currently ' + themeLabel(), onclick: cycleTheme, html: THEME_ICONS[themePref()] }), h('button', { class: 'btn sm icon', title: 'Keyboard shortcuts', 'aria-label': 'Keyboard shortcuts', onclick: showHelp }, '?'));
    return hdr;
  }
  var VIEWS = [['overview', 'Overview'], ['timeline', 'Timeline'], ['indicators', 'Indicators'], ['network', 'HTTP'], ['cookies', 'Cookies & headers'], ['tabs', 'Tabs & popups'], ['scripts', 'Scripts'], ['files', 'Files & clipboard'], ['sockets', 'Sockets'], ['security', 'Security'], ['console', 'Console'], ['flows', 'Data flows'], ['artifacts', 'Artifacts'], ['health', 'Capture health'], ['manifest', 'Manifest'], ['exports', 'Exports']];
  // Eleven views read as one long row; grouping them by what an analyst is doing keeps the nav scannable without hiding anything.
  var NAV_GROUPS = [['Investigate', ['overview', 'timeline', 'indicators', 'scripts', 'security', 'console']], ['Traffic', ['network', 'sockets', 'cookies', 'flows']], ['Content', ['tabs', 'files', 'artifacts']], ['Case', ['health', 'manifest', 'exports']]];
  var indicators = M.extractIndicators(model, events);
  function viewCount(id) { switch (id) { case 'overview': return null; case 'console': return consoleRows().length; case 'flows': return (state.flowCount === undefined ? (state.flowCount = M.deriveDataFlows(Object.assign({}, model, { _indicators_for_flows: indicators }), events).flows.length + (function () { try { var c = M.deriveCaptureChannels(model, events); return c.secrets.length + (c.hashes || []).length + c.typed_while_typing.length + c.keystroke_requests.length + (c.keys_one_by_one || []).length + (c.keys_in_pieces || []).length + c.page_content_sent.length + (c.page_captures || []).length + c.replay_services.length + c.capture_libraries.length; } catch (_) { return 0; } })()) : state.flowCount); case 'timeline': return events.length; case 'indicators': return indicators.summary.hosts + indicators.summary.files + indicators.summary.clipboard_flagged + indicators.summary.credential_inputs; case 'network': return Object.keys(model.requests).length; case 'cookies': return indicators.cookies.length + indicators.headers.findings.length + (indicators.etags ? indicators.etags.rows.length : 0); case 'tabs': return Object.keys(model.tabs).length; case 'scripts': return scriptList().length; case 'files': return Object.keys(model.downloads).length + indicators.clipboard.filter(function (c) { return c.phase !== 'result'; }).length; case 'sockets': return (model.sockets || (model.sockets = M.deriveSockets(model, events))).length + ((indicators.channels || {}).webrtc || []).length; case 'security': return (model.category_counts.security || 0); case 'artifacts': return artifacts.length; case 'health': return (health.issues || []).length + incompleteSources().length; default: return null; } }
  function renderNav() { var nav = h('nav', { class: 'nav', role: 'tablist' }); NAV_GROUPS.forEach(function (g) { var grp = h('div', { class: 'nav-group', title: g[0] }); g[1].forEach(function (id) { var v = VIEWS.filter(function (x) { return x[0] === id; })[0]; if (!v) return; var n = viewCount(v[0]); grp.appendChild(h('button', { role: 'tab', 'aria-selected': state.view === v[0] ? 'true' : 'false', 'aria-label': g[0] + ': ' + v[1], 'data-empty': n === 0 ? '1' : null, onclick: function () { if (state.view !== v[0] && v[0] !== 'timeline' && !(v[0] === 'network' && requestOfSelected())) state.selected = null; state.view = v[0]; render(); } }, v[1], n === null ? null : h('span', { class: 'n' }, String(n)))); }); nav.appendChild(grp); }); return nav; }
  function renderRail() {
    var rail = h('aside', { class: 'rail' });
    var cc = model.category_counts;
    // Case totals live on the Overview; the Timeline rail is only for narrowing what the list shows.
    var tree = h('div', { class: 'tree' });
    tree.appendChild(h('button', { class: 'node', 'aria-pressed': state.filters.tabId ? 'false' : 'true', onclick: function () { state.filters.tabId = null; render(); } }, h('span', { class: 't' }, 'All windows and tabs'), h('span', { class: 'cnt' }, String(events.length))));
    var windowIds = Object.keys(model.windows); if (!windowIds.length) windowIds = ['(window not recorded)'];
    windowIds.forEach(function (wid) { var w = model.windows[wid] || { window_id: wid, tab_ids: Object.keys(model.tabs) }; tree.appendChild(h('button', { class: 'node', 'aria-pressed': state.filters.tabId === wid ? 'true' : 'false', onclick: function () { state.filters.tabId = state.filters.tabId === wid ? null : wid; render(); } }, h('span', { class: 'sw', 'data-cat': 'capture' }), h('span', { class: 't' }, (w.kind === 'popup' ? 'Popup window' : 'Main window'), h('small', null, wid)), h('span', { class: 'cnt' }, String((model.index.by_window[wid] || []).length)))); (w.tab_ids || []).forEach(function (tid) { var t = model.tabs[tid]; if (!t) return; tree.appendChild(h('button', { class: 'node child', 'aria-pressed': state.filters.tabId === tid ? 'true' : 'false', onclick: function () { state.filters.tabId = state.filters.tabId === tid ? null : tid; render(); } }, h('span', { class: 'sw', 'data-cat': t.opener_tab_id ? 'popup' : 'navigation' }), h('span', { class: 't', title: (t.title ? 'Title set by the page: ' + t.title + '\n' : '') + (t.url || tid) }, (tabNumber(tid) ? 'Tab ' + tabNumber(tid) + ' · ' : '') + tabText(t) + (t.closed_utc ? ' · closed' : ''), h('small', null, (t.opener_tab_id ? 'opened by a page in tab ' + (tabNumber(t.opener_tab_id) || t.opener_tab_id) + ' · ' : '') + ((t.pages || []).length > 1 ? t.pages.length + ' pages, last: ' : '') + (t.url ? tabWhere(t) : tid)), h('span', { class: 'sr-only' }, ' Address: ' + (t.url || tid))), h('span', { class: 'cnt' }, String(t.event_count)))); }); });
    Object.keys(model.tabs).filter(function (tid) { return !model.tabs[tid].window_id; }).forEach(function (tid) { var t = model.tabs[tid]; tree.appendChild(h('button', { class: 'node child', 'aria-pressed': state.filters.tabId === tid ? 'true' : 'false', onclick: function () { state.filters.tabId = state.filters.tabId === tid ? null : tid; render(); } }, h('span', { class: 'sw', 'data-cat': t.opener_tab_id ? 'popup' : 'navigation' }), h('span', { class: 't' }, t.title || 'Untitled', h('small', null, t.url || tid)), h('span', { class: 'cnt' }, String(t.event_count)))); });
    rail.appendChild(h('section', null, h('h4', null, 'Windows & tabs'), tree));
    var chips = h('div', { class: 'chips' }); model.categories.forEach(function (c) { chips.appendChild(h('button', { class: 'chip', 'data-cat': c.id, title: c.hint, 'aria-pressed': state.filters.categories[c.id] ? 'true' : 'false', onclick: function (ev) { if (ev.altKey) { model.categories.forEach(function (o) { state.filters.categories[o.id] = o.id === c.id; }); } else state.filters.categories[c.id] = !state.filters.categories[c.id]; render(); } }, h('span', { class: 'sw' }), c.label, h('span', { class: 'n', style: { color: 'var(--muted)', fontFamily: 'var(--mono)', fontWeight: '500' } }, String(cc[c.id] || 0)))); });
    rail.appendChild(h('details', { class: 'rail-fold', open: state.railOpen.categories ? 'open' : null, ontoggle: function (ev) { state.railOpen.categories = ev.target.open; } }, h('summary', null, h('h4', null, 'Event categories')), chips, h('p', { class: 'note', style: { marginTop: '6px' } }, 'Click to toggle · Alt+click to solo')));
    var sources = Object.keys(health.sources || {}).map(function (k) { return health.sources[k]; });
    var list = h('div', { class: 'health-list' }); sources.slice(0, 12).forEach(function (s) { list.appendChild(h('div', { class: 'health-row', title: (s.description || '') + (s.reason ? ': ' + s.reason : '') }, h('span', { class: 'id' }, s.source_id), h('span', { class: 'status', 'data-s': s.status, title: s.status }, STATUS_WORDS[s.status] || s.status))); });
    var healthSummary = (health.summary && health.summary.overall) || 'unknown';
    rail.appendChild(h('details', { class: 'rail-fold', open: state.railOpen.health ? 'open' : null, ontoggle: function (ev) { state.railOpen.health = ev.target.open; } }, h('summary', null, h('h4', null, 'Recording ', h('span', { class: 'status', 'data-s': healthSummary, title: healthSummary }, STATUS_WORDS[healthSummary] || healthSummary))), list, sources.length > 12 ? h('button', { class: 'btn sm', style: { marginTop: '6px' }, onclick: function () { state.view = 'health'; render(); } }, 'All ' + sources.length + ' sources') : null));
    return rail;
  }

  // ---------- attribution, full values and fetched content ----------
  var bodies = window.CASE_BODIES || {};
  function b64text(b) { try { var bin = atob(b); var u = new Uint8Array(bin.length); for (var k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k); return new TextDecoder('utf-8').decode(u); } catch (_) { return null; } }
  function bodyText(id) { return bodies[id] ? b64text(bodies[id]) : null; }
  var contractReads = M.deriveContractReads(model, events, bodyText);
  var contractByEvent = {}; contractReads.forEach(function (r) { (contractByEvent[r.event_index] = contractByEvent[r.event_index] || []).push(r); });
  var scripts = null; function scriptList() { if (!scripts) scripts = M.deriveScripts(model, events); return scripts; }
  function scriptName(url) { if (!url) return '(unknown)'; if (/^data:/.test(url)) return 'data: URL script'; if (/^blob:/.test(url)) return 'blob: script'; try { var u = new URL(url); var leaf = u.pathname.split('/').filter(Boolean).pop() || '/'; return u.hostname + ' › ' + leaf; } catch (_) { return url; } }
  function clipboardText(e) { return e && typeof e.content_text_b64 === 'string' ? b64text(e.content_text_b64) : null; }
  /** A full value: monospace, scrolls instead of cutting off, copy and save on hand. JSON is pretty-printed. */
  function valuePanel(title, text, opts) {
    opts = opts || {}; var shown = text; var pretty = false;
    if (opts.json !== false && /^\s*[[{]/.test(text || '')) { try { shown = JSON.stringify(JSON.parse(text), null, 2); pretty = true; } catch (_) { } }
    var pre = h('pre', { class: 'value-pre' }, shown);
    var copyBtn = h('button', { class: 'btn sm', onclick: function () { var ok = false; try { if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text); ok = true; } } catch (_) { } if (!ok) fallbackCopy(text); copyBtn.textContent = 'Copied'; setTimeout(function () { copyBtn.textContent = 'Copy'; }, 1200); } }, 'Copy');
    var saveBtn = h('button', { class: 'btn sm', onclick: function () { downloadText((opts.filename || 'value') + '.txt', text, 'text/plain'); } }, 'Save as .txt');
    return h('div', { class: 'sec value' }, h('h4', null, title), h('p', { class: 'note' }, (text || '').length.toLocaleString() + ' characters' + (pretty ? ' · JSON shown formatted' : '') + (opts.note ? ' · ' + opts.note : '')), opts.warn ? h('p', { class: 'value-warn' }, opts.warn) : null, pre, h('div', { class: 'value-actions' }, copyBtn, saveBtn));
  }
  function bodyArtifactFor(e) {
    if (e.type === 'response-body-captured' && e.artifact_id) return e.artifact_id;
    if (!e.request_id || !model.index || !model.index.by_request) return null;
    var list = model.index.by_request[(e.tab_id || '') + '|' + (e.target_session_id || '') + '|' + (e.request_id || '')] || [];
    for (var k = 0; k < list.length; k++) { var x = events[list[k]]; if (x.type === 'response-body-captured' && x.artifact_id) return x.artifact_id; }
    return null;
  }
  function originSection(e) {
    var o = M.eventOrigin(model, events, e);
    var sec = h('div', { class: 'sec origin' }, h('h4', null, 'Initiator', h('span', { class: 'note', style: { fontWeight: '400', marginLeft: '6px' } }, 'as reported: Chromium’s initiator for a request, the recorded call stack for a page event')));
    if (!o) {
      sec.appendChild(h('p', { class: 'note' }, e.action_id ? 'Your action in the recorder (' + e.action_id + '); see Relations below.' : /^(network-|response-body)/.test(e.type) ? 'Chrome did not report an initiator for this request.' : 'No script call stack was recorded for this event (it came from the browser or the recorder, or from code that ran before the hooks).'));
      return sec;
    }
    if (o.script_url) {
      var where = (o.line ? ':' + o.line + (o.col ? ':' + o.col : '') : '');
      sec.appendChild(h('p', { class: 'origin-line' }, h('span', { class: 'origin-via' }, o.via), h('span', { class: 'mono origin-url', title: o.script_url }, o.script_url + where), o.fn ? h('span', { class: 'mono origin-fn' }, 'in ' + o.fn + '()') : null));
      var acts = h('div', { class: 'value-actions' }, h('button', { class: 'btn sm', onclick: function () { state.filters.query = o.script_url; state.view = 'timeline'; applyFilters(); render(); } }, 'Everything this script did'));
      var load = scriptList().filter(function (s) { return s.url === o.script_url; })[0];
      if (load && load.load_event_index !== null) acts.appendChild(h('button', { class: 'btn sm', onclick: function () { select(load.load_event_index, { seek: true, scroll: true }); } }, 'Where it was loaded'));
      if (requestByUrl(o.script_url)) acts.appendChild(h('button', { class: 'btn sm', onclick: function () { openScript(o.script_url, { line: o.line }); } }, o.line ? 'Read the code at line ' + o.line : 'Read the code'));
      sec.appendChild(acts);
    } else sec.appendChild(h('p', null, o.via));
    if (o.inherited_from) sec.appendChild(h('p', { class: 'note' }, 'Taken from the request that produced this event (' + o.inherited_from + ').'));
    if (o.frames && o.frames.length > 1) { var ol = h('ol', { class: 'frames mono' }); o.frames.forEach(function (f) { ol.appendChild(h('li', null, (f.fn || '(anonymous)') + '  ', h('span', { class: 'note' }, f.url + (f.line ? ':' + f.line + ':' + f.col : '')))); }); sec.appendChild(h('details', null, h('summary', null, 'Call stack (' + o.frames.length + ' frames)'), ol)); }
    return sec;
  }
  function opaqueNote(d) { return d && d.base64_binary_bytes ? 'Base64 of ' + d.base64_binary_bytes + ' bytes of binary, not text. What the bytes are is not known from the recording.' : d && d.base64_like ? 'A base64-like token that does not decode to readable text. What it holds is not known from the recording.' : null; }
  function contractSection(row) {
    var sec = h('div', { class: 'sec chain-box' }, h('h4', null, 'Blockchain read (' + row.method + ')'));
    var dl = h('dl', { class: 'kv' }); var add = function (k, v) { if (v === null || v === undefined || v === '') return; dl.appendChild(h('dt', null, k)); dl.appendChild(h('dd', { class: 'mono' }, v)); };
    add('RPC node', row.rpc_url); add('Contract', row.contract); add('Known as', row.known); add('Function', row.selector);
    add('Answer', row.result ? (row.result.error ? 'error: ' + row.result.error : (row.result.decoded ? row.result.decoded.kind + ' · ' + (row.result.decoded.length || row.result.decoded.bytes || 0) + ' bytes' : 'non-string result')) : row.body_available ? 'no matching result in the response' : 'response body not captured');
    sec.appendChild(dl);
    var out = h('div'); out.appendChild(sec);
    var d = row.result && row.result.decoded;
    if (d && d.text) out.appendChild(valuePanel('Contract returned (decoded text)', d.text, { json: false, filename: 'contract-' + (row.contract || 'result') }));
    if (opaqueNote(d)) out.appendChild(h('p', { class: 'note' }, opaqueNote(d)));
    if (d && d.base64_decoded) out.appendChild(valuePanel('…which is base64 for', d.base64_decoded, { json: false, filename: 'contract-decoded', warn: 'Attacker-supplied content. Read it here; do not run it.' }));
    if (d && d.base64_decoded_twice) out.appendChild(valuePanel('…base64 again, decoding to', d.base64_decoded_twice, { json: false, filename: 'contract-decoded-2' }));
    if (row.next_clipboard_index !== undefined) out.appendChild(h('p', { class: 'note' }, 'Next on this tab: ', h('a', { href: '#', onclick: function (ev) { ev.preventDefault(); select(row.next_clipboard_index, { seek: true, scroll: true }); } }, 'clipboard write at ' + rel(events[row.next_clipboard_index]._ms))));
    return out;
  }
  function contentSections(e) {
    var out = [];
    var clip = clipboardText(e);
    if (clip !== null) out.push(valuePanel('Text the page tried to put on the clipboard', clip, { json: false, filename: 'clipboard-' + e.event_id, note: (e.risk && e.risk !== 'none' ? 'risk ' + e.risk : 'no command signals') + (e.signals && e.signals.length ? ' · ' + e.signals.join(', ') : '') + (e.content_truncated ? ' · first 64 KiB kept' : ''), warn: 'Quarantined: this never reached the real clipboard. Do not paste or run it.' }));
    if (typeof e.decoded_command === 'string') out.push(valuePanel('Decoded ' + (e.decoded_encoding || '') + ' -EncodedCommand', e.decoded_command, { json: false, filename: 'decoded-' + e.event_id, warn: 'Decoded from the staged command. Read it; do not run it.' }));
    (e.base64_decoded || []).forEach(function (b, k) { out.push(valuePanel('Base64 layer ' + (k + 1) + ' decoded', b, { json: false, filename: 'base64-' + e.event_id + '-' + k })); });
    (e.deobfuscated || []).forEach(function (p, k) { out.push(valuePanel('Hidden layer ' + (k + 1) + ' (' + p.method + ')', p.text, { json: false, filename: 'layer-' + e.event_id + '-' + k, warn: 'Recovered from the staged command. Read it; do not run it.' })); });
    if (Array.isArray(e.stage2_urls) && e.stage2_urls.length) out.push(h('div', { class: 'sec' }, h('h4', null, 'Where the command reaches'), h('ul', { class: 'mono small stage2' }, e.stage2_urls.map(function (u) { return h('li', null, u); })), e.ip_literals ? h('p', { class: 'note' }, 'IP literals: ' + e.ip_literals.join(' · ')) : null));
    (contractByEvent[state.selected] || []).forEach(function (row) { out.push(contractSection(row)); });
    var aid = bodyArtifactFor(e);
    if (aid && (/^network-(request|response|complete)$/.test(e.type) || e.type === 'response-body-captured')) {
      var text = bodyText(aid); var a = artifactsById[aid];
      if (text !== null) out.push(valuePanel('Content fetched (response body)', text, { filename: (a && a.name) || 'response', note: (a ? bytes(a.size) + ' · ' + (a.mime || '') + ' · sha256 ' + String(a.sha256 || '').slice(0, 16) + '…' : '') }));
      else out.push(h('div', { class: 'sec' }, h('h4', null, 'Content fetched (response body)'), h('p', { class: 'note' }, a && a.size > 262144 ? 'Too large to embed (' + bytes(a.size) + '); open the saved bytes:' : 'Binary or not embedded; open the saved bytes:'), artifactLink(aid)));
    }
    return out;
  }

  function scriptsView() {
    var list = scriptList();
    var view = h('div', { class: 'view page' }, viewHead('Scripts and what they did', 'Each script that started a request or called an API the recorder watches (clipboard, popups, storage, permissions, blockchain RPC), from the call stack the page hooks captured or Chrome\'s request initiator. Code written straight into a page, with no separate file, is listed under the page address. Marked scripts touched the clipboard with a command or read a smart contract.'));
    if (!list.length) { view.appendChild(h('p', { class: 'note', style: { padding: '12px 16px' } }, 'No script attribution in this case. Cases recorded before call-stack capture only carry Chrome\'s initiator on requests.')); return view; }
    var ol = h('ol', { class: 'ledger scripts' });
    list.forEach(function (s) {
      var c = s.counts; var parts = [];
      [['requests', 'request'], ['contract_reads', 'contract read'], ['clipboard', 'clipboard write'], ['navigation', 'navigation'], ['popups', 'popup'], ['storage', 'storage write'], ['key_listeners', 'typing listener'], ['secret_reads', 'password or card field read'], ['capability', 'API call'], ['other', 'other event']].forEach(function (p) { var n = c[p[0]]; if (n) parts.push(n + ' ' + p[1] + (n === 1 ? '' : 's')); });
      var rows = h('div', { class: 'rel-list' }); s.event_indices.slice(0, 60).forEach(function (i) { rows.appendChild(relItem(i)); });
      ol.appendChild(h('li', { class: 'entry', 'data-w': s.flagged ? 'high' : 'info' },
        h('div', { class: 'entry-body' },
          h('span', { class: 'sev', 'data-w': s.flagged ? 'high' : 'info' }, s.flagged ? 'high' : s.inline ? 'page' : 'script'),
          h('b', { class: 'entry-title mono', title: s.url }, scriptName(s.url)),
          h('p', { class: 'entry-detail mono small' }, s.url),
          h('p', { class: 'entry-detail' }, parts.join(' · ') + ' · first at ' + rel(s.first_ms) + ' (' + utc(s.first_ms) + ')' + (s.inline ? ' · code inside the page itself' : '')),
          h('div', { class: 'value-actions' },
          h('button', { class: 'btn sm primary', onclick: function () { openScript(s.url); } }, 'Read source'),
          s.load_event_index !== null ? h('button', { class: 'btn sm', onclick: function () { state.script.url = null; selectEntityEvents([s.load_event_index]); } }, 'Loaded') : null,
          h('button', { class: 'btn sm', onclick: function () { state.filters.query = s.url; state.view = 'timeline'; applyFilters(); render(); } }, 'In timeline')),
          h('details', null, h('summary', null, 'Show its ' + s.event_indices.length + ' event' + (s.event_indices.length === 1 ? '' : 's')), rows))));
    });
    view.appendChild(h('section', { class: 'sheet' }, ol));
    var active = {}; list.forEach(function (s) { active[s.url] = true; });
    var quiet = allScriptRequests().filter(function (r) { return !active[r.url]; }); var seenQuiet = {}; quiet = quiet.filter(function (r) { if (seenQuiet[r.url]) return false; seenQuiet[r.url] = true; return true; });
    if (quiet.length) { var ql = h('ol', { class: 'ledger scripts quiet' }); quiet.forEach(function (r) { var a = reqParts(r).bodyId ? artifactsById[reqParts(r).bodyId] : null; ql.appendChild(h('li', { class: 'entry', 'data-w': 'info' }, h('div', { class: 'entry-body' }, h('span', { class: 'sev', 'data-w': 'info' }, isDocumentRequest(r) ? 'page' : 'script'), h('b', { class: 'entry-title mono', title: r.url }, scriptName(r.url)), h('p', { class: 'entry-detail mono small' }, r.url), h('p', { class: 'entry-detail' }, 'loaded ' + rel(r.started_ms) + ' (' + utc(r.started_ms) + ')' + (isDocumentRequest(r) ? ' · code inside the page itself' : '') + (a ? ' \u00b7 ' + bytes(a.size) : '') + ' \u00b7 no request or watched call attributed to it'), h('div', { class: 'value-actions' }, h('button', { class: 'btn sm', onclick: function () { openScript(r.url); } }, 'Read source'))))); }); view.appendChild(h('section', { class: 'sheet' }, h('h2', null, 'Loaded, with nothing attributed', h('span', { class: 'count' }, String(quiet.length))), h('p', { class: 'note' }, 'These scripts, and pages with code written into them, were loaded but started no request and called no API the recorder watches. They can still matter: read the source.'), ql)); }
    return view;
  }

  /** The EtherHiding chain on the overview: script → RPC node → contract → decoded answer → what the page did with it. */
  function contractChainSection() {
    if (!contractReads.length) return null;
    var sec = h('section', { class: 'sheet chain' }, h('h2', null, 'Data read from a blockchain', h('span', { class: 'count' }, contractReads.length + ' read' + (contractReads.length === 1 ? '' : 's'))), h('p', { class: 'note' }, 'The page asked a public blockchain node for data stored in a smart contract. Each read below is shown from the script that made it to what came back.'));
    var ol = h('ol', { class: 'ledger' });
    contractReads.slice(0, 6).forEach(function (r) {
      var d = r.result && r.result.decoded; var payload = d ? (d.base64_decoded_twice || d.base64_decoded || d.text || '') : '';
      var clip = r.next_clipboard_index !== undefined ? clipboardText(events[r.next_clipboard_index]) : null;
      ol.appendChild(h('li', { class: 'entry', 'data-w': r.known || clip ? 'high' : 'notable' },
        h('div', { class: 'entry-body' },
          h('b', { class: 'entry-title' }, (r.known ? r.known + ' · ' : '') + (r.contract || 'contract') + ' via ' + r.rpc_host + (r.chain_label ? ' (' + r.chain_label + ')' : '') + (r.transport === 'websocket' ? ' over a WebSocket' : '')),
          h('p', { class: 'entry-detail' }, 'Asked by ', h('span', { class: 'mono' }, r.origin && r.origin.script_url ? scriptName(r.origin.script_url) + (r.origin.line ? ':' + r.origin.line : '') : 'an unattributed script'), ' at ' + rel(r.ms) + (r.selector ? ' · function ' + r.selector : '')),
          h('p', { class: 'entry-detail' }, payload ? h('span', null, 'Returned: ', h('span', { class: 'mono' }, short(payload.replace(/\s+/g, ' '), 160))) : r.result && r.result.error ? h('span', null, 'The node answered with an error: ', h('span', { class: 'mono' }, short(String(r.result.error), 160))) : r.body_available ? 'Returned a value that is not text.' : (r.transport === 'websocket' ? 'No answer with this id was recorded on the connection.' : 'The response body was not captured.')),
          opaqueNote(d) ? h('p', { class: 'entry-detail' }, opaqueNote(d)) : null,
          clip !== null ? h('p', { class: 'entry-detail' }, 'Then wrote to the clipboard: ', h('span', { class: 'mono' }, short(clip.replace(/\s+/g, ' '), 160))) : null),
        h('button', { class: 'btn sm', onclick: function () { selectEntityEvents([r.event_index]); } }, 'Open')));
    });
    sec.appendChild(ol); return sec;
  }

  // ---------- inspector ----------
  var inspEl = h('aside', { class: 'insp', 'aria-label': 'Event inspector' });
  function fieldRows(e) {
    var rows = []; function add(k, v) { if (v === undefined || v === null || v === '') return; rows.push(h('dt', null, k)); rows.push(h('dd', { class: typeof v === 'string' && /^(https?|wss?|file|data|blob|about):/.test(v) ? 'mono' : '' }, typeof v === 'object' ? JSON.stringify(v) : String(v))); }
    add('Tab', e.tab_id ? tabLabel(e.tab_id) + ' (' + e.tab_id + ')' : null); add('Window', e.window_id); add('Page', e.page_url); add('URL', e.url); add('Method', e.method); add('Status', e.status); add('MIME', e.mime_type); add('Remote', e.remote_ip ? e.remote_ip + (e.remote_port ? ':' + e.remote_port : '') + (e.address_space ? ' · ' + e.address_space : '') : null); add('Protocol', e.protocol); add('Request', e.request_id); add('Target', e.target_type ? e.target_type + ' ' + (e.target_id || '') : null); add('Frame', e.frame_id); add('Resource', e.resource_type); add('Body status', e.upload_body_status || e.body_status); add('Bytes', e.byte_length !== undefined ? bytes(e.byte_length) : e.encoded_data_length !== undefined ? bytes(e.encoded_data_length) : e.size !== undefined ? bytes(e.size) : null); add('Reason', e.reason); add('Error', e.error_text || e.message); add('Action', e.action_id); add('Trigger action', e.trigger_action_id ? e.trigger_action_id + ' (' + (e.relation_confidence || 'unknown') + ')' : null); add('Relation', e.relation_evidence); add('Popup', e.popup_id); add('Opener', e.opener_tab_id); add('Destination', e.destination_tab_id); add('Disposition', e.disposition); add('Download', e.download_id); add('File', e.filename || e.suggested_filename); add('Permission', e.permission); add('Decision', e.decision); add('Capability', e.capability); add('Classification', e.classification); add('Content hash', e.content_hash); add('Plaintext retained', e.plaintext_retained === undefined ? null : e.plaintext_retained ? 'yes' : 'no'); add('Level', e.level); add('Key', e.key); add('Pointer', e.x !== undefined ? e.x + ', ' + e.y + (e.button !== undefined ? ' · button ' + e.button : '') : null); add('Target', e.target && (e.target.selector || e.target.tag)); add('Text', e.target && e.target.text); add('Field', e.field && (e.field.name || e.field.id)); add('Value', e.field && (e.field.sensitive ? '[REDACTED · ' + (e.field.value_length || 0) + ' chars]' : e.field.value)); add('Command', e.command_id); add('Outcome', e.outcome); add('Context', e.context_kind); add('Link', e.link_url); add('Selection', e.selection_text); add('Title', e.title); add('SHA-256', e.sha256); add('Source', e.source_id); add('Health status', e.status && e.type === 'health-status' ? e.status : null);
    return rows;
  }
  function renderable(a) { return /html|svg|xml|javascript/i.test(a.mime || '') || /\.(html?|xhtml|svg|xml|js|mjs)$/i.test(a.path || '') || /\.(html?|xhtml|svg)$/i.test(a.name || ''); }
  function artifactLink(id) { var a = artifactsById[id]; if (!a) return h('span', { class: 'mono' }, id); var risky = renderable(a); return h('a', { href: a.path, download: risky ? (a.name || 'artifact') + '.txt' : null, target: risky ? null : '_blank', rel: 'noopener', title: risky ? 'Saves the artifact as a text file; HTML/SVG evidence is never opened live (use the sandboxed preview)' : 'Opens the local artifact file ' + a.path }, (a.kind || 'artifact') + ' · ' + (a.name || a.path) + ' · ' + bytes(a.size) + (risky ? ' · save as text' : '')); }
  function relItem(i) { var e = events[i]; return h('button', { class: 'rel-item', onclick: function () { select(i, { seek: true, scroll: true }); } }, h('span', { class: 'sw', 'data-cat': e._category }), h('span', { class: 'ty' }, e.type + '  ' + short(summarize(e), 70)), h('span', { class: 'dt' }, rel(e._ms))); }
  function renderInspector() {
    if (state.view === 'scripts' && state.script.url) { renderScriptReader(); return; }
    if (state.view === 'network' && state.selected !== null) { var rq = requestOfSelected(); if (rq) { renderRequestInspector(rq); return; } }
    clear(inspEl);
    if (state.selected === null && state.view !== 'timeline') { var EMPTY = { network: ['Select a request', 'Its raw request and response, bodies, cookies and the script that caused it open here. \u2191 \u2193 walk the list.'], scripts: ['Open a script', 'Read source shows the code formatted, what it does, and the strings hidden in it.'], indicators: ['Select an indicator', 'The event behind it opens here.'], security: ['Select an event', 'Permissions, clipboard and device requests open here with their details.'], files: ['Select a clipboard or file event', 'The text a page staged, or the file it offered, opens here.'], sockets: ['Select a frame', 'Pick a connection on the left, then a frame. Its whole payload and any decoded message open here.'], cookies: ['Select a row', 'The event that set or sent it opens here.'], tabs: ['Select a tab or popup', 'How it was opened and by which action opens here.'], artifacts: ['Select an artifact', 'Its hash, size and source event open here.'] }[state.view] || ['Nothing selected', 'Select a row to see its details here.']; inspEl.appendChild(h('div', { class: 'empty' }, h('b', null, EMPTY[0]), EMPTY[1])); return; }
    if (state.selected === null) { inspEl.appendChild(h('div', { class: 'empty' }, h('b', null, 'Select an event'), 'Click a row in the event list, a cell in the heatmap, or any entity in the other views. ', h('span', { class: 'kbd' }, '↑'), ' ', h('span', { class: 'kbd' }, '↓'), ' move · ', h('span', { class: 'kbd' }, 'Enter'), ' seek video')); return; }
    var e = events[state.selected];
    var seek = state.track ? epochToFrame(state.track, e._ms) : null;
    inspEl.appendChild(h('div', { class: 'sec' }, h('div', { class: 'title' }, h('span', { class: 'sw', 'data-cat': e._category, style: { width: '10px', height: '10px', borderRadius: '3px' } }), h('span', { class: 'ty' }, e.type), h('span', { class: 't' }, rel(e._ms))), h('div', { class: 'note' }, utc(e._ms), ' · ', e.event_id, ' · seq ', String(e.event_sequence)), (function () { var text = summarize(e); var long = String(text).length > 240; var box = h('div', { class: 'insp-summary' + (long ? ' clamped' : '') }, text); if (!long) return box; return h('div', null, box, h('button', { class: 'btn sm ghost', onclick: function (ev) { var open = box.classList.toggle('clamped') === false; ev.currentTarget.textContent = open ? 'Show less' : 'Show full value'; } }, 'Show full value')); })(), h('div', { style: { display: 'flex', gap: '6px', marginTop: '10px', flexWrap: 'wrap' } }, h('button', { class: 'btn sm primary', onclick: function () { seekTo(e._ms, { source: 'inspector' }); if (state.view !== 'timeline') { state.view = 'timeline'; render(); } }, title: seek ? 'Nearest indexed frame' : 'Nearest screenshot' }, seek ? 'Jump to nearest frame' : 'Jump to nearest screenshot'), seek ? h('span', { class: 'note', style: { alignSelf: 'center' } }, seek.estimated ? 'linear estimate' : 'frame #' + seek.frame_index + ' · Δ ' + (seek.delta_ms >= 0 ? '+' : '') + Math.round(seek.delta_ms) + ' ms' + (seek.range !== 'inside-track' ? ' · ' + seek.range : '')) : null, h('button', { class: 'btn sm', onclick: function () { copyText(JSON.stringify(e, null, 2)); } }, 'Copy JSON'), e.tab_id ? state.view !== 'timeline' ? h('button', { class: 'btn sm', title: 'Open this event in the Timeline with the recording', onclick: function () { var i = state.selected; state.view = 'timeline'; render(); select(i, { seek: true, scroll: true }); } }, 'Show in timeline') : h('button', { class: 'btn sm', onclick: function () { state.filters.tabId = e.tab_id; render(); } }, 'Filter tab') : null)));
    inspEl.appendChild(originSection(e)); contentSections(e).forEach(function (n) { inspEl.appendChild(n); });
    var rows = fieldRows(e); if (rows.length) inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Fields'), h('dl', { class: 'kv' }, rows)));
    if (e.response_headers || e.request_headers) { var hi = M.interpretHeaders(e.response_headers, e.request_headers, { url: e.url }); if (hi.items.length) { var hdl = h('dl', { class: 'kv' }); hi.items.forEach(function (it) { hdl.appendChild(h('dt', null, it.label)); hdl.appendChild(h('dd', null, h('span', { class: 'mono' }, it.value), it.note ? h('div', { class: 'note' }, it.note) : null)); }); inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Header reference (derived)'), hdl, e.security_details ? h('p', { class: 'note', style: { marginTop: '8px' } }, 'TLS: ' + (e.security_details.protocol || '') + ' · issuer ' + (e.security_details.issuer || '?') + ' · subject ' + (e.security_details.subject_name || '?') + (e.security_details.valid_from ? ' · valid from ' + new Date(e.security_details.valid_from * 1000).toISOString().slice(0, 10) : '')) : null)); } }
    [['request_headers', 'Request headers'], ['response_headers', 'Response headers'], ['headers', 'Headers']].forEach(function (pair) { var headers = e[pair[0]]; if (!headers || typeof headers !== 'object' || headers._truncated) return; var keys = Object.keys(headers); if (!keys.length) return; var dl = h('dl', { class: 'kv' }); keys.sort().forEach(function (k) { dl.appendChild(h('dt', { class: 'mono' }, k)); dl.appendChild(h('dd', { class: 'mono' }, String(headers[k]))); }); inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, pair[1] + ' (' + keys.length + ')'), dl)); });
    if (e.post_data) inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Request body (' + (e.upload_body_status || 'captured') + ')'), h('pre', null, String(e.post_data))));
    if (e.payload) { var fb = Number(e.opcode) === 2 ? frameBytes(e.payload) : null; inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Frame payload (' + (e.payload_length || 0) + ' bytes' + (e.payload_truncated ? ', cut short in the journal' : '') + ')'), h('pre', { class: fb ? 'hexpre' : '' }, fb ? hexDump(fb, 65536, ' more bytes not drawn; Copy JSON gives the whole frame') : String(e.payload)), fb ? unpackedBlock(fb, state.selected, true) : null, fb ? h('details', { class: 'as-stored' }, h('summary', null, 'As stored in the journal (base64)'), h('pre', null, String(e.payload))) : null)); }
    if (e.artifact_id) inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Evidence'), artifactLink(e.artifact_id), e.type === 'dom-snapshot' || (artifactsById[e.artifact_id] && /html/.test(artifactsById[e.artifact_id].mime || '')) ? h('p', { class: 'note' }, 'HTML evidence is stored as text. The inert preview in Artifacts draws it in a frame with scripts, forms and navigation disabled, under this viewer\u2019s content policy, which refuses requests to the network.') : null));
    /* What changed in this snapshot, from the comparison read when the viewer was built */ if (e.type === 'dom-snapshot' && e.artifact_id && artifactsById[e.artifact_id]) { var pcl = (pageChangesData[e.artifact_id] || []).filter(function (x) { return artifactsById[x.base] && !x.omitted; }); if (pcl.length) { var chSec = h('div', { class: 'sec' }, h('h4', null, 'Changes')); pcl.forEach(function (x) { var t = x.totals || {}; chSec.appendChild(h('p', { class: 'note' }, 'Against the ' + (x.base_kind === 'served' ? 'served HTML' : 'snapshot ' + (artifactsById[x.base].reason || 'before it')) + ': ' + (t.text_appeared || 0) + ' pieces of text appeared, ' + (t.text_went || 0) + ' went away; ' + (t.elements_added || 0) + ' elements added, ' + (t.elements_removed || 0) + ' removed.')); var tx = (x.rows || []).filter(function (r) { return r.kind === 'text' || r.kind === 'shadow root'; }).slice(0, 6); if (tx.length) chSec.appendChild(h('ul', { class: 'changes-brief' }, tx.map(function (r) { return h('li', null, h('span', { class: 'muted' }, r.change === 'appeared' ? '+ ' : '\u2212 '), short(r.what, 120)); }))); }); chSec.appendChild(h('button', { class: 'btn sm', onclick: function () { state.openChanges = e.artifact_id; state.view = 'artifacts'; render(); } }, 'All changes')); inspEl.appendChild(chSec); } }
    var groups = M.relatedEvents(model, e);
    var following = M.followingEvents(model, events, e, 5000, 30);
    var relSec = h('div', { class: 'sec' }, h('h4', null, 'Relations'));
    if (!groups.length && !following.length) relSec.appendChild(h('p', { class: 'note' }, 'No linked entities. Relation links are only shown when the recorder observed a shared identifier (action, popup, request, download, artifact).'));
    groups.forEach(function (g) { var list = h('div', { class: 'rel-list' }); g.event_indexes.slice(0, 40).forEach(function (i) { list.appendChild(relItem(i)); }); relSec.appendChild(h('div', { class: 'rel-group' }, h('h5', null, g.kind.replace(/-/g, ' '), h('span', { class: 'conf ' + g.confidence }, g.confidence), h('span', { class: 'note' }, String(g.event_indexes.length))), list)); });
    if (following.length) { var fl = h('div', { class: 'rel-list' }); following.forEach(function (i) { fl.appendChild(relItem(i)); }); relSec.appendChild(h('div', { class: 'rel-group' }, h('h5', null, 'next 5 s on this tab', h('span', { class: 'conf correlated' }, 'correlation'), h('span', { class: 'note' }, String(following.length))), h('p', { class: 'note', style: { marginBottom: '4px' } }, 'Time proximity only; not evidence of causation.'), fl)); }
    inspEl.appendChild(relSec);
    var raw = JSON.stringify(e, function (k, v) { return k.charAt(0) === '_' ? undefined : v; }, 2);
    inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Raw event'), h('pre', null, raw)));
  }
  function copyText(text) { try { navigator.clipboard.writeText(text).catch(function () { fallbackCopy(text); }); } catch (_) { fallbackCopy(text); } }
  function fallbackCopy(text) { try { var ta = h('textarea', { text: text }); document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (__) { } ta.remove(); } catch (_) { } }

  // ---------- selection / seeking ----------
  var listEl = null; var listRender = null; var heat = null; var stage = null;
  function markSelectedRows() { var rowsSel = mainEl.querySelectorAll('tr[data-evs]'); for (var k = 0; k < rowsSel.length; k++) rowsSel[k].setAttribute('aria-selected', rowsSel[k].getAttribute('data-evs').split(',').indexOf(String(state.selected)) >= 0 ? 'true' : 'false'); }
  function select(i, opts) { opts = opts || {}; state.selected = i; renderInspector(); if (listRender) listRender(opts.scroll); if (opts.seek) seekTo(events[i]._ms, { source: 'select' }); if (heat) heat.draw(); }
  var filmstrip = null;
  function seekTo(ms, opts) { opts = opts || {}; state.playheadMs = Math.max(model.start_ms, Math.min(model.end_ms, ms)); if (stage) stage.sync(opts.source); if (heat) heat.draw(); if (filmstrip) filmstrip.sync(); }

  // ---------- video stage ----------
  /* Settings are kept for the open page as well as in storage: a browser can give a page opened from a file no storage, or keep nothing it is given, and the divider, the player size, the fold buttons, the theme and the time format read their value back */
  var memPrefs; /* created on first use: the theme and time format are read before this line runs */
  function layoutPref(k, d) { if (memPrefs && Object.prototype.hasOwnProperty.call(memPrefs, k)) return memPrefs[k] === null ? d : memPrefs[k]; try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (_) { return d; } }
  function setLayoutPref(k, v) { (memPrefs || (memPrefs = {}))[k] = v === null ? null : String(v); try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (_) { /* this page only */ } }
  function shortWindow() { return (window.innerHeight || 900) < 860; }
  function buildStage() {
    var pane = h('div', { class: 'video-pane' }); var player = h('div', { class: 'player' }); var side = h('div', { class: 'video-side' }); pane.appendChild(player); pane.appendChild(side);
    var video = null; var img = null; var overlay = h('div', { class: 'overlay' }); var clock = h('div', { class: 'clock' }); var pointerLayer = h('div', { class: 'pointer-layer', 'aria-hidden': 'true' }); var seekNote = h('div', { class: 'note' });
    var replayTimer = null; var lastTick = 0; var pendingSeek = null;
    function seekVideo(t) { if (!video) return; if (video.readyState < 1) { pendingSeek = t; return; } pendingSeek = null; try { video.currentTime = t; } catch (_) { pendingSeek = t; } }
    function trackLabel(t) { return (t.window_kind === 'popup' ? 'Popup window ' : 'Window ') + (t.label || t.window_id) + ' · ' + t.status + (t.source_kind ? ' · ' + t.source_kind : '') + (t.observed_fps ? ' · ' + t.observed_fps + ' fps' : ''); }
    var select = h('select', { onchange: function () { var v = this.value; state.track = v === '__shots__' ? null : videoTracks.filter(function (t) { return t.track_id === v; })[0] || null; mount(); sync('track'); } });
    videoTracks.forEach(function (t) { if (t.status === 'unavailable' || !t.artifact_path) return; select.appendChild(h('option', { value: t.track_id, selected: state.track && state.track.track_id === t.track_id }, trackLabel(t))); });
    select.appendChild(h('option', { value: '__shots__', selected: !state.track }, 'Screenshot replay (sampled stills)'));
    var unavailable = videoTracks.filter(function (t) { return t.status === 'unavailable' || !t.artifact_path; });
    function mount() {
      clear(player); video = null; img = null;
      if (state.track) {
        video = h('video', { preload: 'auto', playsinline: true, muted: true, src: state.track.artifact_path }); video.addEventListener('timeupdate', function () { if (state.playing && !video.paused) { state.playheadMs = mediaToEpoch(state.track, video.currentTime * 1000); updateClock(); if (heat) heat.draw(); if (filmstrip) filmstrip.sync(); followList(); } }); video.addEventListener('play', function () { state.playing = true; renderControls(); }); video.addEventListener('pause', function () { state.playing = false; renderControls(); }); video.addEventListener('error', function () { clear(player); if (filesState === 'missing' || inZip) { showFilesMissing(); player.appendChild(h('div', { class: 'empty' }, h('b', null, 'Video file not found next to this page'), 'The recording is ' + state.track.artifact_path + ' in the case folder. Extract the .webcase.zip and open case-viewer.html from the extracted folder.')); return; } player.appendChild(h('div', { class: 'empty' }, h('b', null, 'The video did not play here'), filesState === 'present' ? 'The track file ' + state.track.artifact_path + ' is next to this page but did not play. It is WebM (' + (state.track.codec || 'VP9 or AV1') + '); current Chrome, Edge and Firefox play it. Screenshot replay is in the menu on the right.' : 'The track file ' + state.track.artifact_path + ' could not be played, and this page could not confirm that the case files are next to it. If the page came from a .webcase.zip, extract the zip and open case-viewer.html from the extracted folder. Otherwise the browser could not decode it (WebM, ' + (state.track.codec || 'VP9 or AV1') + '). Screenshot replay is in the menu on the right.')); }); player.appendChild(video);
      } else { img = h('img', { class: 'replay-img', alt: 'Nearest screenshot to the playhead' }); player.appendChild(img); }
      player.appendChild(pointerLayer); player.appendChild(overlay); player.appendChild(clock); sync('mount');
      if (video) { var loop = function () { if (video && !video.paused && state.track) { state.playheadMs = mediaToEpoch(state.track, video.currentTime * 1000); applyZoom(); drawPointer(state.playheadMs); updateTransport(); requestAnimationFrame(loop); } }; video.addEventListener('play', function () { requestAnimationFrame(loop); }); video.addEventListener('loadedmetadata', function () { if (pendingSeek !== null) { var ps = pendingSeek; pendingSeek = null; try { video.currentTime = ps; } catch (_) { } } applyZoom(); drawPointer(state.playheadMs); }); }
    }
    function updateClock() { clock.textContent = utc(state.playheadMs) + '  ' + elapsed(state.playheadMs); }
    // Pointer and clicks drawn over the video from the journal: window captures never contain the OS cursor, and the video stays unaltered.
    var clicksByWindow = {}; events.forEach(function (e) { if (e.window_fx === undefined || !/^(click|dblclick|contextmenu|auxclick)$/.test(e.type)) return; (clicksByWindow[e.window_id || 'WIN-main'] = clicksByWindow[e.window_id || 'WIN-main'] || []).push({ ms: e._ms, fx: e.window_fx, fy: e.window_fy, type: e.type }); });
    var pageAreas = {}; events.forEach(function (e) { if (e.type !== 'page-area' || !(e.fw > 0.05) || !(e.fh > 0.05)) return; (pageAreas[e.window_id || 'WIN-main'] = pageAreas[e.window_id || 'WIN-main'] || []).push({ ms: e._ms, fx: e.fx, fy: e.fy, fw: e.fw, fh: e.fh }); });
    if (state.pageOnly === undefined) state.pageOnly = true;
    function areaAt(ms) { var t = state.track; var list = t ? pageAreas[t.window_id] : null; if (!list || !list.length || !state.pageOnly) return null; var best = list[0]; for (var k = 0; k < list.length; k++) { if (list[k].ms <= ms) best = list[k]; else break; } return best; }
    function hasPageArea() { var t = state.track; return Boolean(t && pageAreas[t.window_id] && pageAreas[t.window_id].length); }
    var zoomKey = '';
    function applyZoom() {
      if (!video) return; var ar = areaAt(state.playheadMs); var t = state.track; var pw = player.clientWidth; var ph = player.clientHeight; var vw = video.videoWidth || (t && t.width) || 0; var vh = video.videoHeight || (t && t.height) || 0;
      var key = ar && vw && vh && pw && ph ? [ar.fx, ar.fy, ar.fw, ar.fh, pw, ph, vw, vh].join(',') : ''; if (key === zoomKey) return; zoomKey = key; var st = video.style;
      if (!key) { st.objectViewBox = ''; st.objectFit = ''; st.inset = ''; st.left = ''; st.top = ''; st.width = ''; st.height = ''; return; }
      // the element is sized to the cropped page, so nothing outside the page area can paint beside it
      var cw = vw * ar.fw; var ch = vh * ar.fh; var sc = Math.min(pw / cw, ph / ch); var dw = cw * sc; var dh = ch * sc; var pct = function (x) { return (Math.max(0, Math.min(1, x)) * 100).toFixed(3) + '%'; };
      st.inset = 'auto'; st.left = ((pw - dw) / 2) + 'px'; st.top = ((ph - dh) / 2) + 'px'; st.width = dw + 'px'; st.height = dh + 'px'; st.objectFit = 'fill';
      st.objectViewBox = 'inset(' + pct(ar.fy) + ' ' + pct(1 - ar.fx - ar.fw) + ' ' + pct(1 - ar.fy - ar.fh) + ' ' + pct(ar.fx) + ')';
    }
    if (typeof ResizeObserver === 'function') { try { new ResizeObserver(function () { applyZoom(); drawPointer(state.playheadMs); }).observe(player); } catch (_) { } }
    function drawPointer(atMs) {
      clear(pointerLayer); var t = state.track; if (!t || !video) return;
      var area = areaAt(atMs) || { fx: 0, fy: 0, fw: 1, fh: 1 };
      var vw = (video.videoWidth || t.width) * area.fw; var vh = (video.videoHeight || t.height) * area.fh; var pw = player.clientWidth; var ph = player.clientHeight; if (!vw || !vh || !pw || !ph) return;
      var sc = Math.min(pw / vw, ph / vh); var dw = vw * sc; var dh = vh * sc; var ox = (pw - dw) / 2; var oy = (ph - dh) / 2;
      var place = function (fx, fy) { var u = (fx - area.fx) / area.fw; var v = (fy - area.fy) / area.fh; return { x: ox + u * dw, y: oy + v * dh, out: u < -0.01 || u > 1.01 || v < -0.01 || v > 1.01 }; };
      (clicksByWindow[t.window_id] || []).forEach(function (c) { var age = atMs - c.ms; if (age < -60 || age > 1200) return; var p = place(c.fx, c.fy); if (p.out) return; var o = Math.max(0.15, 1 - Math.max(0, age) / 1200); pointerLayer.appendChild(h('span', { class: 'click-ring ' + c.type, style: { left: p.x + 'px', top: p.y + 'px', opacity: String(o) } }, h('span', { class: 'click-label' }, c.type === 'dblclick' ? 'double-click' : c.type === 'contextmenu' ? 'right-click' : 'click'))); });
      // The recorded click position is exact; the OS cursor track is not (scripted input never moves it), so the arrow sits on a click for half a second around it.
      var near = null; (clicksByWindow[t.window_id] || []).forEach(function (c) { var d = Math.abs(atMs - c.ms); if (d <= 500 && (!near || d < near.d)) near = { d: d, c: c }; });
      var fx = null; var fy = null; var inside = true;
      var cur = t.frame_index && t.frame_index.cursor;
      if (cur && cur.length) {
        var lo = 0; var hi = cur.length - 1; while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (cur[mid][0] <= atMs) lo = mid; else hi = mid - 1; }
        var a = cur[lo]; var b = cur[Math.min(cur.length - 1, lo + 1)];
        if (Math.abs(a[0] - atMs) <= 2000) { var k = b[0] > a[0] ? Math.max(0, Math.min(1, (atMs - a[0]) / (b[0] - a[0]))) : 0; fx = a[1] + (b[1] - a[1]) * k; fy = a[2] + (b[2] - a[2]) * k; inside = !!a[3]; }
      }
      if (near) { fx = near.c.fx; fy = near.c.fy; inside = true; }
      if (fx === null || fx < -0.02 || fx > 1.02 || fy < -0.02 || fy > 1.02 || place(fx, fy).out) return;
      pointerLayer.appendChild(h('span', { class: 'pointer' + (inside ? '' : ' away'), style: { left: place(fx, fy).x + 'px', top: place(fx, fy).y + 'px' }, html: '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M4 2.5v17.2l4.6-4.3 2.9 6.6 2.7-1.2-2.9-6.5h6.3z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>' }));
    }
    function sync(source) {
      updateClock(); clear(overlay); applyZoom(); drawPointer(state.playheadMs); updateTransport();
      if (state.track) {
        var t = state.track; overlay.appendChild(h('span', { class: 'badge ' + (t.status === 'captured' ? 'good' : 'warn') }, h('span', { class: 'dot' }), 'Track ' + t.track_id + ' · ' + (STATUS_WORDS[t.status] || t.status))); overlay.appendChild(h('span', { class: 'badge' }, (t.width || '?') + '×' + (t.height || '?') + ' · ' + (t.observed_fps || t.requested_fps || '?') + ' fps' + (t.dropped_frames ? ' · ' + t.dropped_frames + ' samples skipped' : '')));
        if (video && source !== 'video' && !(state.playing && !video.paused)) { var f = epochToFrame(t, state.playheadMs); var target = Math.max(0, f.media_time_ms / 1000); if (Math.abs((video.currentTime || 0) - target) > 0.02 || pendingSeek !== null) seekVideo(target); state.lastSeekInfo = f; overlay.appendChild(h('span', { class: 'badge info' }, h('span', { class: 'dot' }), f.estimated ? 'linear estimate (no frame index)' : 'nearest frame #' + f.frame_index + ' · Δ ' + (f.delta_ms >= 0 ? '+' : '') + Math.round(f.delta_ms) + ' ms' + (f.range !== 'inside-track' ? ' · ' + f.range.replace(/-/g, ' ') : ''))); }
      } else if (img) {
        var tabId = state.filters.tabId && model.tabs[state.filters.tabId] ? state.filters.tabId : null; var near = M.nearestVisual(model, state.playheadMs, tabId) || M.nearestVisual(model, state.playheadMs, null);
        if (near && near.visual.path) { if (img.getAttribute('src') !== near.visual.path) img.src = near.visual.path; overlay.appendChild(h('span', { class: 'badge warn' }, h('span', { class: 'dot' }), 'Screenshot replay · ' + (near.visual.reason || '') + ' · Δ ' + (near.delta_ms >= 0 ? '+' : '') + Math.round(near.delta_ms) + ' ms')); overlay.appendChild(h('span', { class: 'badge' }, tabLabel(near.visual.tab_id))); } else { overlay.appendChild(h('span', { class: 'badge warn' }, h('span', { class: 'dot' }), 'No screenshot in this case')); }
      }
      renderControls();
    }
    function followList() { if (!state.follow || !listRender) return; var best = -1; for (var k = 0; k < state.filtered.length; k++) { if (events[state.filtered[k]]._ms <= state.playheadMs) best = k; else break; } if (best >= 0 && state.selected !== state.filtered[best]) { state.selected = state.filtered[best]; renderInspector(); listRender(true); } }
    function stepFrame(dir) { if (state.track && state.track._frames && state.track._frames.length) { var f = epochToFrame(state.track, state.playheadMs); var idx = Math.max(0, Math.min(state.track._frames.length - 1, (f.frame_index || 0) + dir)); seekTo(state.track._frames[idx][2], { source: 'step' }); } else { var vis = model.visuals.filter(function (v) { return v.kind === 'screenshot'; }); var cur = M.nearestVisual(model, state.playheadMs, null); var i = cur ? vis.indexOf(cur.visual) : -1; var n = vis[Math.max(0, Math.min(vis.length - 1, i + dir))]; if (n) seekTo(n.ms, { source: 'step' }); } }
    function stop() { if (replayTimer) { cancelAnimationFrame(replayTimer); replayTimer = null; } if (video && !video.paused) { try { video.pause(); } catch (_) { } } state.playing = false; }
    function togglePlay() { if (video) { if (video.paused) video.play().catch(function () { }); else video.pause(); return; } if (replayTimer) { cancelAnimationFrame(replayTimer); replayTimer = null; state.playing = false; renderControls(); return; } state.playing = true; lastTick = performance.now(); var tick = function (now) { var dt = (now - lastTick) * state.speed; lastTick = now; state.playheadMs += dt; if (state.playheadMs >= model.end_ms) { state.playheadMs = model.end_ms; state.playing = false; replayTimer = null; sync('replay'); if (heat) heat.draw(); return; } sync('replay'); if (heat) heat.draw(); if (filmstrip) filmstrip.sync(); followList(); replayTimer = requestAnimationFrame(tick); }; replayTimer = requestAnimationFrame(tick); renderControls(); }
    var controls = h('div', { class: 'controls' }); var controlsKey = null;
    function videoSize() { var v = layoutPref('fwr-video-size', shortWindow() ? 's' : 'm'); return /^[sml]$/.test(v) ? v : 'm'; }
    function applyVideoSize() { pane.setAttribute('data-size', videoSize()); var px = Number(layoutPref('fwr-player-h', '')); var maxPx = Math.max(100, Math.min(1200, (window.innerHeight || 900) - 300)); player.style.height = px >= 100 ? Math.min(px, maxPx) + 'px' : ''; }
    applyVideoSize();
    // scrubber and the event under the playhead: always in reach, and the whole transport in full screen
    var scrub = h('input', { type: 'range', class: 'scrub', min: String(model.start_ms), max: String(Math.max(model.start_ms + 1, model.end_ms)), step: '50', value: String(state.playheadMs), 'aria-label': 'Position in the recording' }); var scrubbing = false;
    scrub.addEventListener('input', function () { scrubbing = true; seekTo(Number(scrub.value), { source: 'scrub' }); }); scrub.addEventListener('change', function () { scrubbing = false; });
    var nowEvent = h('div', { class: 'now-event', 'aria-live': 'off' });
    function updateTransport() { if (!scrubbing) scrub.value = String(Math.round(state.playheadMs)); var best = -1; var lo = 0; var hi = events.length - 1; while (lo <= hi) { var mid = (lo + hi) >> 1; if (events[mid]._ms <= state.playheadMs) { best = mid; lo = mid + 1; } else hi = mid - 1; } var shownIdx = -1; for (var k = best; k >= 0 && k > best - 400; k--) { var c = events[k]._category; if (c === 'interaction' || c === 'navigation' || c === 'popup' || c === 'security' || c === 'download') { shownIdx = k; break; } } var e = shownIdx >= 0 ? events[shownIdx] : null; var text = e ? rel(e._ms) + '  ' + e.type + '  ' + short(summarize(e), 110) : ''; if (nowEvent.textContent !== text) nowEvent.textContent = text; }
    function renderControls() { var key = [state.playing, state.follow, state.speed, Boolean(video), state.pageOnly, hasPageArea()].join('|'); if (key === controlsKey) return; controlsKey = key; clear(controls); controls.appendChild(h('button', { class: 'btn sm primary', onclick: togglePlay, html: state.playing ? ICONS.pause : ICONS.play }, state.playing ? 'Pause' : 'Play')); controls.appendChild(h('button', { class: 'btn sm', onclick: function () { stepFrame(-1); }, title: 'Previous frame / screenshot', html: ICONS.prev }, 'Frame')); controls.appendChild(h('button', { class: 'btn sm', onclick: function () { stepFrame(1); }, title: 'Next frame / screenshot', html: ICONS.next }, 'Frame')); controls.appendChild(h('button', { class: 'btn sm', title: 'Full screen (F) · Esc to leave', html: ICONS.full, onclick: function () { toggleFullscreen(pane); } }, 'Full screen')); if (hasPageArea()) controls.appendChild(h('button', { class: 'btn sm', 'aria-pressed': state.pageOnly ? 'true' : 'false', title: 'Show only the recorded page, or the whole recorder window', onclick: function () { state.pageOnly = !state.pageOnly; zoomKey = '?'; controlsKey = null; sync('zoom'); } }, state.pageOnly ? 'Page only' : 'Whole window')); controls.appendChild(h('button', { class: 'btn sm', title: 'Picture size: small, medium, large', onclick: function () { var order = ['s', 'm', 'l']; var cur = videoSize(); var next = order[(order.indexOf(cur) + 1) % 3]; setLayoutPref('fwr-video-size', next); setLayoutPref('fwr-player-h', null); applyVideoSize(); controlsKey = null; renderControls(); if (heat) { heat.compute(); heat.draw(); } } }, 'Size ' + videoSize().toUpperCase())); var sp = h('select', { style: { width: 'auto' }, onchange: function () { state.speed = Number(this.value); if (video) video.playbackRate = state.speed; } }); [0.25, 0.5, 1, 2, 4, 8].forEach(function (s) { sp.appendChild(h('option', { value: s, selected: s === state.speed }, s + '×')); }); controls.appendChild(sp); controls.appendChild(h('button', { class: 'btn sm', 'aria-pressed': state.follow ? 'true' : 'false', onclick: function () { state.follow = !state.follow; renderControls(); }, title: 'Highlight the latest event as the playhead moves' }, 'Follow events')); }
    select.setAttribute('aria-label', 'Recording to show'); select.classList.add('track-select');
    side.appendChild(controls); side.appendChild(scrub); side.appendChild(select); side.appendChild(nowEvent);
    var about = h('details', { class: 'track-about' }, h('summary', null, 'About this recording')); side.appendChild(about);
    var dl = h('dl', { class: 'kv' });
    if (state.track) { var t = state.track; [['Window', (t.window_kind || '') + ' ' + t.window_id], ['Source', t.source_kind], ['Codec', (t.codec || '?') + '/' + (t.container || '?')], ['Frames', t.frame_count + (t.indexed_frame_count !== undefined && t.indexed_frame_count !== t.frame_count ? ' (' + t.indexed_frame_count + ' indexed)' : '')], ['Dropped', String(t.dropped_frames || 0)], ['Covers', rel(t.first_frame_at_ms) + ' → ' + rel(t.last_frame_at_ms)], ['SHA-256', String(t.sha256 || '').slice(0, 16) + '…']].forEach(function (r) { if (r[1] !== undefined && r[1] !== null) { dl.appendChild(h('dt', null, r[0])); dl.appendChild(h('dd', { class: r[0] === 'SHA-256' ? 'mono' : '' }, String(r[1]))); } }); }
    about.appendChild(dl);
    about.appendChild(h('p', { class: 'note' }, state.track ? h('span', null, h('b', null, 'Nearest-frame seeking. '), 'An event jumps to the closest indexed frame of the recorder window; the Δ shown is the real offset. Recording covers the recorder application window only; hidden tabs are not visually simultaneous.') : h('span', null, h('b', null, 'No continuous video for this selection. '), 'Replay uses event-triggered screenshots; the Δ shown is the offset to the nearest still.')));
    if (unavailable.length) about.appendChild(h('p', { class: 'note' }, unavailable.map(function (t) { return 'Track ' + (t.track_id || t.window_id) + ': ' + (t.status || 'unavailable') + (t.reason ? ': ' + t.reason : '') + '. '; }).join('')));
    mount();
    function setPlayerHeight(px) { setLayoutPref('fwr-player-h', String(Math.round(px))); applyVideoSize(); }
    return { el: pane, sync: sync, stop: stop, player: player, setPlayerHeight: setPlayerHeight };
  }

  // ---------- filmstrip (per-tab screenshots; hidden tabs have no video frames) ----------
  function buildFilmstrip() {
    var wrap = h('div', { class: 'filmstrip' }); var head = h('div', { class: 'fs-head' }); var scroll = h('div', { class: 'fs-scroll' }); wrap.appendChild(head); wrap.appendChild(scroll);
    var items = []; var current = null;
    function build() {
      clear(head); clear(scroll); items = [];
      var tabId = state.filters.tabId && model.tabs[state.filters.tabId] ? state.filters.tabId : null;
      var shots = model.visuals.filter(function (v) { return v.kind === 'screenshot' && v.path && (!tabId || v.tab_id === tabId); });
      head.appendChild(h('span', { class: 'title' }, 'Screenshots')); head.appendChild(h('span', { class: 'n' }, shots.length + (tabId ? ' · ' + short(tabLabel(tabId), 14) : ' · all tabs')));
      head.appendChild(h('span', { class: 'note', style: { fontSize: '10px' } }, tabId ? 'this tab' : 'click a tab to filter'));
      var folded = layoutPref('fwr-film-folded', shortWindow() ? '1' : '0') === '1'; wrap.classList.toggle('folded', folded);
      head.appendChild(h('button', { class: 'btn sm fold', type: 'button', 'aria-expanded': folded ? 'false' : 'true', title: folded ? 'Show the screenshots' : 'Fold the screenshots to this line, to give the event list room', onclick: function () { setLayoutPref('fwr-film-folded', folded ? '0' : '1'); build(); sync(); } }, folded ? 'Show' : 'Fold'));
      if (!shots.length) { scroll.appendChild(h('div', { class: 'fs-empty' }, 'No screenshots' + (tabId ? ' for this tab' : '') + '.')); return; }
      shots.slice(0, 400).forEach(function (v) { var item = h('button', { class: 'fs-item', title: rel(v.ms) + ' · ' + (v.reason || '') + ' · ' + tabLabel(v.tab_id) + '\n' + (v.page_url || ''), onclick: function () { state.selected = v.event_index; renderInspector(); if (listRender) listRender(true); seekTo(v.ms, { source: 'filmstrip' }); } }, h('img', { src: v.path, alt: '', loading: 'lazy' }), h('span', { class: 'cap' }, h('span', { class: 'sw', 'data-cat': model.tabs[v.tab_id] && model.tabs[v.tab_id].opener_tab_id ? 'popup' : 'navigation' }), elapsed(v.ms).replace(/^\+/, ''), ' ', short(v.reason || '', 9))); item._ms = v.ms; items.push(item); scroll.appendChild(item); });
    }
    function sync() { if (!items.length) return; var best = null; var bestD = Infinity; items.forEach(function (it) { var d = Math.abs(it._ms - state.playheadMs); if (d < bestD) { bestD = d; best = it; } }); if (best !== current) { if (current) current.removeAttribute('aria-current'); current = best; current.setAttribute('aria-current', 'true'); var left = current.offsetLeft - scroll.clientWidth / 2 + current.offsetWidth / 2; scroll.scrollLeft = Math.max(0, left); } }
    build();
    return { el: wrap, sync: sync, build: build };
  }

  // ---------- heatmap ----------
  /** Theme token for canvas drawing; canvases cannot use CSS variables directly. */
  // One stroke icon set for viewer controls (no Unicode glyphs).
  var ICONS = { full: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>', play: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10-6.5z" fill="currentColor"/></svg>', pause: '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5h3v14H8zM13 5h3v14h-3z" fill="currentColor"/></svg>', prev: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>', next: '<svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>' };
  /** Full-screen recording view: the player (video, caption strip, clock) fills the screen; Esc leaves. */
  function flash(message) { var old = document.getElementById('fwr-flash'); if (old) old.remove(); var box = h('div', { id: 'fwr-flash', class: 'flash', role: 'status' }, message); document.body.appendChild(box); setTimeout(function () { box.remove(); }, 5000); }
  function toggleFullscreen(el) { var blocked = function () { flash('Full screen was refused by the browser. Open the viewer in its own tab or window and try again.'); }; try { if (document.fullscreenElement) document.exitFullscreen(); else if (el && el.requestFullscreen) { var p = el.requestFullscreen(); if (p && p.catch) p.catch(blocked); } else blocked(); } catch (_) { blocked(); } }
  function tok(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888'; }
  function buildHeat() {
    var ROW = 11, AXIS = 18, MARK = 14; var allCats = model.categories; var oneRow = layoutPref('fwr-heat-rows', shortWindow() ? 'one' : 'all') === 'one'; var TOTAL = { id: '__total', label: 'All activity' }; var cats = oneRow ? [TOTAL] : allCats; var wrap = h('div', { class: 'heat' + (oneRow ? ' one-row' : '') });
    var rangeLabel = h('span', { class: 'range' }); var head = h('div', { class: 'heat-head' }, h('span', { class: 'title' }, 'Activity heatmap'), rangeLabel, h('span', { class: 'hint', title: 'Click a bucket to focus it. Drag across, or press + and −, to zoom. 0 or a double-click resets. With the heatmap focused, arrow keys move between buckets and Enter focuses one.' }, 'click: focus · drag, + / −: zoom · 0: reset · arrows: move'));
    var resetBtn = h('button', { class: 'btn sm', 'data-heat': 'reset', style: { marginLeft: '8px' }, onclick: function () { state.range = null; state.filters.bucket = null; state.heatRefocus = true; render(); } }, 'Reset zoom');
    var zoomInBtn = h('button', { class: 'btn sm', type: 'button', 'data-heat': 'zoom-in', style: { marginLeft: '8px' }, 'aria-label': 'Zoom in on the heatmap', title: 'Zoom in around the playhead or the keyboard cursor (+)', onclick: function () { zoomBy(0.5, false); } }, 'Zoom in'); var zoomOutBtn = h('button', { class: 'btn sm', type: 'button', 'data-heat': 'zoom-out', 'aria-label': 'Zoom out on the heatmap', title: 'Zoom out (−)', onclick: function () { zoomBy(2, false); } }, 'Zoom out');
    head.appendChild(zoomInBtn); head.appendChild(zoomOutBtn); head.appendChild(resetBtn);
    head.appendChild(h('button', { class: 'btn sm', type: 'button', 'data-heat': 'one-row', style: { marginLeft: '8px' }, 'aria-pressed': oneRow ? 'true' : 'false', title: oneRow ? 'Showing one row of total activity; press for a row per event category' : 'Show one row of total activity, to give the event list room', onclick: function () { setLayoutPref('fwr-heat-rows', oneRow ? 'all' : 'one'); state.heatRefocus = 'one-row'; render(); } }, 'One row'));
    var labels = h('div', { class: 'heat-labels' }); labels.appendChild(h('div', { class: 'lab', style: { height: MARK + 'px' } }, h('span', { class: 'sw', style: { background: 'var(--c-artifact)' } }), 'screenshots · markers')); cats.forEach(function (c) { labels.appendChild(h('div', { class: 'lab' }, h('span', { class: 'sw', style: { background: c.id === '__total' ? 'var(--text-2)' : 'var(--c-' + c.id + ')' } }), c.label)); }); labels.appendChild(h('div', { class: 'lab axis' }, 'time'));
    var canvasWrap = h('div', { class: 'heat-canvas-wrap' }); var canvas = h('canvas', { tabindex: '0', role: 'slider', 'aria-roledescription': 'heatmap', 'aria-label': 'Activity heatmap, event density per category over time. Arrow keys move between time buckets, Enter focuses one, plus and minus zoom, 0 resets.', 'aria-valuemin': '0' }); canvas.style.height = (MARK + cats.length * ROW + AXIS) + 'px'; /* its real height before the first draw: no 2:1 default box pushing the list down */ canvasWrap.appendChild(canvas); var tip = h('div', { class: 'heat-tip', style: { display: 'none' } }); canvasWrap.appendChild(tip);
    wrap.appendChild(head); wrap.appendChild(h('div', { class: 'heat-body' }, labels, canvasWrap));
    var ramp = ['--heat-1', '--heat-2', '--heat-3', '--heat-4', '--heat-5', '--heat-6'].map(function (v) { return getComputedStyle(document.documentElement).getPropertyValue(v).trim(); });
    var surface = getComputedStyle(document.documentElement).getPropertyValue('--heat-0').trim();
    var buckets = null; var width = 0; var drag = null; var cursor = -1; var cursorMs = state.heatCursorMs !== undefined ? state.heatCursorMs : null;
    function fullSpan() { return { startMs: model.start_ms, endMs: Math.max(model.end_ms, model.start_ms + 1000) }; }
    function bucketWords(b) { var parts = []; allCats.forEach(function (c) { if (b.counts[c.id]) parts.push(c.label + ' ' + b.counts[c.id]); }); return rel(b.start_ms) + ' to ' + rel(b.end_ms) + ', ' + (b.total ? b.total + ' event' + (b.total === 1 ? '' : 's') + (parts.length ? ': ' + parts.join(', ') : '') : 'no events') + (state.filters.bucket && state.filters.bucket.startMs === b.start_ms ? ', focused' : ''); }
    function syncAria() { if (!buckets) compute(); var n = buckets.buckets.length; if (cursorMs !== null) { var ci = Math.floor((cursorMs - buckets.start_ms) / buckets.bucket_ms); cursor = Math.max(0, Math.min(n - 1, ci)); } if (cursor < 0) cursor = Math.max(0, Math.min(n - 1, Math.floor((state.playheadMs - buckets.start_ms) / buckets.bucket_ms))); var b = buckets.buckets[cursor]; canvas.setAttribute('aria-valuemax', String(Math.max(0, n - 1))); canvas.setAttribute('aria-valuenow', String(cursor)); if (b) canvas.setAttribute('aria-valuetext', 'Bucket ' + (cursor + 1) + ' of ' + n + ', ' + bucketWords(b)); }
    // zoom around the keyboard cursor (keys) or the playhead (buttons); a span as wide as the recording resets the zoom
    function zoomBy(factor, fromKeys) { var s = span(); var full = fullSpan(); var b = buckets && buckets.buckets[cursor]; var center = fromKeys && b ? (b.start_ms + b.end_ms) / 2 : Math.max(s.startMs, Math.min(s.endMs, state.playheadMs)); var len = Math.max(200, (s.endMs - s.startMs) * factor); if (len >= full.endMs - full.startMs) state.range = null; else { var a = Math.max(full.startMs, Math.min(full.endMs - len, center - len / 2)); state.range = { startMs: a, endMs: a + len }; } state.filters.bucket = null; state.heatCursorMs = b ? (b.start_ms + b.end_ms) / 2 : undefined; state.heatRefocus = fromKeys ? true : (factor < 1 ? 'zoom-in' : 'zoom-out'); render(); }
    canvas.addEventListener('keydown', function (ev) { if (ev.ctrlKey || ev.metaKey || ev.altKey || !buckets) return; var n = buckets.buckets.length; var k = ev.key; var step = k === 'ArrowLeft' || k === 'ArrowDown' ? -1 : k === 'ArrowRight' || k === 'ArrowUp' ? 1 : k === 'PageUp' ? 10 : k === 'PageDown' ? -10 : 0;
      if (step || k === 'Home' || k === 'End') { cursor = k === 'Home' ? 0 : k === 'End' ? n - 1 : Math.max(0, Math.min(n - 1, cursor + step)); var cb = buckets.buckets[cursor]; cursorMs = cb ? (cb.start_ms + cb.end_ms) / 2 : null; state.heatCursorMs = cursorMs; syncAria(); draw(); ev.preventDefault(); ev.stopPropagation(); return; }
      if (k === 'Enter' || k === ' ') { var fb = buckets.buckets[cursor]; if (!fb) return; if (state.filters.bucket && state.filters.bucket.startMs === fb.start_ms) state.filters.bucket = null; else { state.filters.bucket = { startMs: fb.start_ms, endMs: fb.end_ms }; seekTo(fb.start_ms, { source: 'heat' }); } applyFilters(); if (listRender) listRender(true); syncAria(); draw(); ev.preventDefault(); ev.stopPropagation(); return; }
      if (k === '+' || k === '=') { zoomBy(0.5, true); ev.preventDefault(); ev.stopPropagation(); return; } if (k === '-' || k === '_') { zoomBy(2, true); ev.preventDefault(); ev.stopPropagation(); return; } if (k === '0') { state.range = null; state.filters.bucket = null; state.heatRefocus = true; render(); ev.preventDefault(); ev.stopPropagation(); } });
    canvas.addEventListener('focus', function () { syncAria(); draw(); }); canvas.addEventListener('blur', function () { draw(); });
    function span() { return state.range || { startMs: model.start_ms, endMs: Math.max(model.end_ms, model.start_ms + 1000) }; }
    function compute() { width = canvasWrap.clientWidth || 600; var s = span(); var visible = state.filters.tabId || state.filters.type || state.filters.query.trim() ? fqApply(tlBase(true), TL_FQ, state.filters.query, tlDeep).map(function (i) { return events[i]; }) : events; buckets = M.bucketEvents(visible, { startMs: s.startMs, endMs: s.endMs, maxBuckets: Math.max(40, Math.floor(width / 4)) }); if (oneRow) buckets.buckets.forEach(function (b) { b.counts.__total = b.total; }); }
    function xOf(ms) { var s = span(); return (ms - s.startMs) / (s.endMs - s.startMs) * width; }
    function draw() {
      if (!buckets) compute(); var s = span(); var H = MARK + cats.length * ROW + AXIS; var dpr = window.devicePixelRatio || 1; canvas.width = Math.round(width * dpr); canvas.height = Math.round(H * dpr); canvas.style.height = H + 'px'; var ctx = canvas.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = surface; ctx.fillRect(0, 0, width, H);
      var n = buckets.buckets.length; var bw = buckets.bucket_ms / (s.endMs - s.startMs) * width; var maxCell = 1; buckets.buckets.forEach(function (b) { cats.forEach(function (c) { if ((b.counts[c.id] || 0) > maxCell) maxCell = b.counts[c.id]; }); }); var logMax = Math.log1p(maxCell);
      /* cells take their category colour, density sets the strength, so the chart matches its legend */ var catCols = cats.map(function (c) { return c.id === '__total' ? tok('--text-2') : catColor(c.id); }); for (var bi = 0; bi < n; bi++) { var b = buckets.buckets[bi]; var x = xOf(b.start_ms); if (x > width) break; for (var ci = 0; ci < cats.length; ci++) { var count = b.counts[cats[ci].id] || 0; if (!count) continue; var level = Math.min(ramp.length - 1, Math.floor(Math.log1p(count) / logMax * (ramp.length - 1) + 0.5)); ctx.globalAlpha = 0.3 + 0.7 * level / (ramp.length - 1); ctx.fillStyle = catCols[ci]; ctx.fillRect(x + 0.5, MARK + ci * ROW + 2, Math.max(1, bw - 1), ROW - 4); ctx.globalAlpha = 1; } }
      // category tint strip on the left edge of each row for identity (color + label, never color alone)
      cats.forEach(function (c, ci) { ctx.fillStyle = c.id === '__total' ? tok('--text-2') : catColor(c.id); ctx.fillRect(0, MARK + ci * ROW + 2, 2, ROW - 4); });
      // markers: screenshots (dots) and popups/downloads (ticks)
      model.visuals.forEach(function (v) { if (v.kind !== 'screenshot') return; var x = xOf(v.ms); if (x < 0 || x > width) return; ctx.fillStyle = catColor('artifact'); ctx.beginPath(); ctx.arc(x, MARK / 2, 2.5, 0, Math.PI * 2); ctx.fill(); });
      Object.keys(model.popups).forEach(function (id) { var p = model.popups[id]; var e = events[p.event_indexes[0]]; if (!e) return; var x = xOf(e._ms); if (x < 0 || x > width) return; ctx.fillStyle = catColor('popup'); ctx.fillRect(x - 1, 1, 2, MARK - 2); });
      Object.keys(model.downloads).forEach(function (id) { var d = model.downloads[id]; var e = events[d.event_indexes[0]]; if (!e) return; var x = xOf(e._ms); if (x < 0 || x > width) return; ctx.fillStyle = catColor('download'); ctx.fillRect(x - 1, 1, 2, MARK - 2); });
      // axis
      var axisY = MARK + cats.length * ROW; ctx.fillStyle = tok('--line-2'); ctx.fillRect(0, axisY, width, 1); ctx.fillStyle = tok('--muted'); ctx.font = '10px ' + getComputedStyle(document.documentElement).getPropertyValue('--mono'); var ticks = Math.max(2, Math.floor(width / 110)); for (var ti = 0; ti <= ticks; ti++) { var ms = s.startMs + (s.endMs - s.startMs) * ti / ticks; var tickX = xOf(ms); ctx.fillRect(tickX, axisY, 1, 4); if (ti === ticks) { ctx.textAlign = 'right'; ctx.fillText(elapsed(ms), width - 2, axisY + 13); ctx.textAlign = 'left'; } else if (ti === ticks - 1 && width - tickX < 130) continue; else ctx.fillText(elapsed(ms), tickX + 3, axisY + 13); }
      // keyboard cursor: a dashed outline while the heatmap has focus
      if (document.activeElement === canvas && buckets.buckets[cursor]) { var kb = buckets.buckets[cursor]; var kx = xOf(kb.start_ms); var kw = xOf(kb.end_ms) - kx; ctx.save(); ctx.setLineDash([3, 2]); ctx.strokeStyle = tok('--text'); ctx.lineWidth = 1.5; ctx.strokeRect(kx + 0.75, 0.75, Math.max(3, kw - 1.5), H - 1.5); ctx.restore(); }
      // focused bucket
      if (state.filters.bucket) { var fx = xOf(state.filters.bucket.startMs); var fw = xOf(state.filters.bucket.endMs) - fx; ctx.strokeStyle = tok('--focus'); ctx.lineWidth = 1; ctx.strokeRect(fx + 0.5, MARK + 0.5, Math.max(2, fw - 1), cats.length * ROW - 1); }
      // selected event marker
      if (state.selected !== null) { var sx = xOf(events[state.selected]._ms); if (sx >= 0 && sx <= width) { ctx.fillStyle = tok('--text'); ctx.beginPath(); ctx.moveTo(sx - 4, axisY + 1); ctx.lineTo(sx + 4, axisY + 1); ctx.lineTo(sx, axisY - 4); ctx.closePath(); ctx.fill(); } }
      // playhead
      var px = xOf(state.playheadMs); if (px >= 0 && px <= width) { ctx.fillStyle = tok('--playhead'); ctx.fillRect(px - 0.5, 0, 1, H); }
      // drag selection
      if (drag && drag.x2 !== undefined) { ctx.fillStyle = tok('--selection-soft'); ctx.fillRect(Math.min(drag.x1, drag.x2), 0, Math.abs(drag.x2 - drag.x1), H); }
      rangeLabel.textContent = elapsed(s.startMs) + ' → ' + elapsed(s.endMs) + ' · ' + (buckets.bucket_ms >= 1000 ? (buckets.bucket_ms / 1000) + ' s' : buckets.bucket_ms + ' ms') + ' buckets';
      resetBtn.style.display = state.range || state.filters.bucket ? '' : 'none'; zoomOutBtn.disabled = !state.range; syncAria();
    }
    function bucketAt(x) { if (!buckets) return null; var s = span(); var ms = s.startMs + x / width * (s.endMs - s.startMs); var i = Math.floor((ms - buckets.start_ms) / buckets.bucket_ms); return buckets.buckets[i] || null; }
    canvas.addEventListener('mousemove', function (ev) { var r = canvas.getBoundingClientRect(); var x = ev.clientX - r.left; if (drag) { drag.x2 = x; draw(); return; } var b = bucketAt(x); if (!b || !b.total) { tip.style.display = 'none'; return; } clear(tip); tip.appendChild(h('div', null, h('b', null, rel(b.start_ms) + ' → ' + rel(b.end_ms)))); tip.appendChild(h('div', { class: 'tip-row' }, h('span', null, 'events'), h('span', null, String(b.total)))); allCats.forEach(function (c) { if (b.counts[c.id]) tip.appendChild(h('div', { class: 'tip-row' }, h('span', null, c.label), h('span', null, String(b.counts[c.id])))); }); tip.style.display = ''; tip.style.left = Math.min(width - 240, x + 12) + 'px'; tip.style.top = (ev.clientY - r.top + 12) + 'px'; });
    canvas.addEventListener('mouseleave', function () { tip.style.display = 'none'; });
    canvas.addEventListener('mousedown', function (ev) { var r = canvas.getBoundingClientRect(); drag = { x1: ev.clientX - r.left }; ev.preventDefault(); });
    function onMouseUp(ev) { if (!drag) return; var r = canvas.getBoundingClientRect(); var x2 = ev.clientX - r.left; var d = drag; drag = null; var s = span(); if (Math.abs(x2 - d.x1) > 6) { var a = Math.min(d.x1, x2), b = Math.max(d.x1, x2); state.range = { startMs: s.startMs + a / width * (s.endMs - s.startMs), endMs: s.startMs + b / width * (s.endMs - s.startMs) }; state.filters.bucket = null; render(); return; } var bucket = bucketAt(d.x1); if (!bucket) return; if (state.filters.bucket && state.filters.bucket.startMs === bucket.start_ms) state.filters.bucket = null; else { state.filters.bucket = { startMs: bucket.start_ms, endMs: bucket.end_ms }; seekTo(bucket.start_ms, { source: 'heat' }); } applyFilters(); if (listRender) listRender(true); draw(); }
    canvas.addEventListener('dblclick', function () { state.range = null; state.filters.bucket = null; render(); });
    var ro = window.ResizeObserver ? new ResizeObserver(function () { compute(); draw(); }) : null; if (ro) ro.observe(canvasWrap);
    // the slider's value is set once the heatmap is in the page, so a screen reader hears the bucket even before a key is pressed
    var refocus = state.heatRefocus; state.heatRefocus = false; setTimeout(function () { try { syncAria(); if (refocus === true) canvas.focus(); else if (refocus) { var btn = head.querySelector('[data-heat="' + refocus + '"]'); if (btn && !btn.disabled) btn.focus(); else canvas.focus(); } } catch (_) { /* not attached */ } }, 0);
    return { el: wrap, draw: draw, compute: compute, onMouseUp: onMouseUp };
  }

  window.addEventListener('mouseup', function (ev) { if (heat && heat.onMouseUp) heat.onMouseUp(ev); });

  // ---------- event list (virtualized) ----------
  function buildList() {
    var ROWH = 26; var container = h('div', { class: 'events' });
    var search = h('input', { type: 'search', placeholder: 'Search events: URL, selector, hash, request id…', value: state.filters.query, 'aria-label': 'Search events' });
    var listOnly = (function () { try { return localStorage.getItem('fwr-viewer-list-only') === '1'; } catch (_) { return false; } })();
    var expandBtn = h('button', { class: 'btn sm', 'aria-pressed': listOnly ? 'true' : 'false', title: 'Hide the player and the filmstrip so the list takes their room', onclick: function () { listOnly = !listOnly; try { localStorage.setItem('fwr-viewer-list-only', listOnly ? '1' : '0'); } catch (_) { /* storage refused */ } expandBtn.setAttribute('aria-pressed', listOnly ? 'true' : 'false'); expandBtn.textContent = listOnly ? 'Show the player' : 'Expand list'; var stg = container.parentNode; if (stg) stg.classList.toggle('list-only', listOnly); renderRows(true); } }, listOnly ? 'Show the player' : 'Expand list');
    requestAnimationFrame(function () { var stg = container.parentNode; if (stg && listOnly) stg.classList.add('list-only'); });
    var count = h('span', { class: 'count' });
    var exportBtn = h('button', { class: 'btn sm', onclick: function () { var data = state.filtered.map(function (i) { var e = events[i]; var o = {}; Object.keys(e).forEach(function (k) { if (k.charAt(0) !== '_') o[k] = e[k]; }); return o; }); var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }); var a = h('a', { href: URL.createObjectURL(blob), download: (manifest.case_id || 'case') + '-filtered-events.json' }); document.body.appendChild(a); a.click(); a.remove(); }, title: 'Download the filtered events as JSON' }, 'Export filtered');
    var clearBtn = h('button', { class: 'btn sm', onclick: function () { state.filters.query = ''; state.filters.type = ''; state.filters.bucket = null; state.filters.tabId = null; state.range = null; model.categories.forEach(function (c) { state.filters.categories[c.id] = true; }); render(); } }, 'Clear');
    var debounce = null; search.addEventListener('input', function () { clearTimeout(debounce); debounce = setTimeout(function () { state.filters.query = search.value; applyFilters(); renderRows(true); if (heat) { heat.compute(); heat.draw(); } }, 120); });
    container.appendChild(h('div', { class: 'toolbar' }, search, count, expandBtn, exportBtn, clearBtn));
    var refresh = function () { applyFilters(); renderRows(true); if (heat) { heat.compute(); heat.draw(); } };
    var tlCtx = { key: 'timeline', cols: TL_FQ, noSort: true, getQ: function () { return state.filters.query; }, setQ: function (q) { state.filters.query = q; search.value = q; refresh(); }, redraw: refresh, values: function (col) { return fqValuesOf(tlBase(), TL_FQ, state.filters.query, col, tlDeep); } };
    var tlLine = h('div', { class: 'fq-line', hidden: true }); var tlHead = h('div', { class: 'vhead' }); container.appendChild(tlLine); container.appendChild(tlHead);
    var headCell = function (id) { var th = fqTh(tlCtx, fqColumn(TL_FQ, id)); return h('span', { class: th.className }, th.firstChild); };
    var tlExtra = function () { var f = state.filters; var out = []; var off = model.categories.filter(function (c) { return !f.categories[c.id]; }).map(function (c) { return c.label; }); var again = function () { applyFilters(); render(); };
      if (off.length) out.push(['hiding ' + off.join(', '), function () { model.categories.forEach(function (c) { f.categories[c.id] = true; }); again(); }]);
      if (f.tabId) out.push(['Tab is \u201c' + tabLabel(f.tabId) + '\u201d', function () { f.tabId = null; again(); }]);
      if (f.type) out.push(['Type is \u201c' + f.type + '\u201d', function () { f.type = ''; again(); }]);
      if (state.range) out.push(['between ' + rel(state.range.startMs) + ' and ' + rel(state.range.endMs), function () { state.range = null; again(); }]);
      if (f.bucket) out.push(['in the heatmap column ' + rel(f.bucket.startMs) + ' to ' + rel(f.bucket.endMs), function () { f.bucket = null; again(); }]);
      return out; };
    var drawHead = function () { clear(tlHead); tlHead.appendChild(h('span', null, 'Time')); tlHead.appendChild(h('span')); tlHead.appendChild(headCell('type')); tlHead.appendChild(headCell('tab')); tlHead.appendChild(h('span', null, 'Details')); tlHead.appendChild(h('span', null, 'Relation')); fqLineDraw(tlLine, tlCtx, tlExtra()); };
    var list = h('div', { class: 'vlist', tabindex: '0', role: 'listbox', 'aria-label': 'Events' }); var spacer = h('div', { class: 'spacer' }); list.appendChild(spacer); container.appendChild(list);
    var rendered = {};
    function renderRows(scrollToSelected) {
      count.textContent = state.filtered.length + ' / ' + events.length + (state.filters.bucket ? ' · bucket' : '') + (state.range ? ' · zoomed' : ''); if (scrollToSelected !== false) drawHead(); /* not on every scroll */
      spacer.style.height = (state.filtered.length * ROWH) + 'px';
      if (scrollToSelected && state.selected !== null) { var pos = state.filtered.indexOf(state.selected); if (pos >= 0) { var top = pos * ROWH; if (top < list.scrollTop || top + ROWH > list.scrollTop + list.clientHeight) list.scrollTop = Math.max(0, top - list.clientHeight / 2); } }
      var first = Math.max(0, Math.floor(list.scrollTop / ROWH) - 10); var last = Math.min(state.filtered.length, Math.ceil((list.scrollTop + list.clientHeight) / ROWH) + 10);
      var keep = {};
      for (var k = first; k < last; k++) { var i = state.filtered[k]; keep[i] = true; var row = rendered[i]; if (!row) { row = makeRow(i); rendered[i] = row; spacer.appendChild(row); } row.style.top = (k * ROWH) + 'px'; row.setAttribute('aria-selected', state.selected === i ? 'true' : 'false'); }
      Object.keys(rendered).forEach(function (i) { if (!keep[i]) { rendered[i].remove(); delete rendered[i]; } });
    }
    function makeRow(i) { var e = events[i]; var relBadge = e.relation_confidence ? h('i', { class: e.relation_confidence }, e.relation_confidence) : e.action_id ? h('i', null, 'action') : e.artifact_id ? h('i', null, 'artifact') : null; var row = h('div', { class: 'row', role: 'option', 'data-i': String(i), title: utc(e._ms) + '\n' + summarize(e), onclick: function () { select(i, { seek: true }); } }, h('span', { class: 't' }, rel(e._ms)), h('span', { class: 'sw', 'data-cat': e._category }), h('span', { class: 'ty' }, e.type), h('span', { class: 'tab' }, e.tab_id ? tabLabel(e.tab_id) : (e.window_id || '')), h('span', { class: 'sum' }, summarize(e)), h('span', { class: 'rel' }, relBadge)); return row; }
    list.addEventListener('scroll', function () { renderRows(false); });
    list.addEventListener('contextmenu', function (ev) { var cell = ev.target.closest ? ev.target.closest('.ty, .tab') : null; var row = cell ? cell.closest('.row') : null; if (!row) return; var col = fqColumn(TL_FQ, cell.classList.contains('ty') ? 'type' : 'tab'); var i = Number(row.getAttribute('data-i')); if (!col || !isFinite(i)) return; ev.preventDefault(); fqCellMenu(tlCtx, col, col.text(i), ev.clientX, ev.clientY, row); });
    list.addEventListener('keydown', function (ev) { var pos = state.selected === null ? -1 : state.filtered.indexOf(state.selected); if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { var next = Math.max(0, Math.min(state.filtered.length - 1, pos + (ev.key === 'ArrowDown' ? 1 : -1))); if (state.filtered[next] !== undefined) select(state.filtered[next], { scroll: true }); ev.preventDefault(); } else if (ev.key === 'Enter' && state.selected !== null) { seekTo(events[state.selected]._ms, { source: 'key' }); ev.preventDefault(); } else if (ev.key === 'Home') { if (state.filtered.length) select(state.filtered[0], { scroll: true }); } else if (ev.key === 'End') { if (state.filtered.length) select(state.filtered[state.filtered.length - 1], { scroll: true }); } });
    listRender = renderRows; listEl = list;
    return { el: container, render: renderRows };
  }

  // ---------- one filter model for every table ----------
  // A table's filter is one line of text, the single source of truth. Bare words (or "quoted words") match anywhere in the row;
  // field:text contains; field=a,b is one of; a leading - (or field!=a) excludes; field>n, >=, <, <= compare numbers (sizes take
  // k, KiB, m, MiB, g; durations ms, s, min). Header menus and the cell menu write clauses into the same text, and the line above
  // the table shows each clause with a way to take it out. Field names are the column names in lower case, spaces as dashes.
  var FQ_RE = /(-?)([A-Za-z][A-Za-z0-9_-]*)(!=|>=|<=|[:=<>])("(?:[^"\\]|\\.)*"|[^\s]*)|(-?)("(?:[^"\\]|\\.)*"|[^\s]+)/g;
  var FQ_OPS = { ':': 'has', '=': 'eq', '!=': 'eq', '>': 'gt', '>=': 'ge', '<': 'lt', '<=': 'le' };
  function fqUnquote(v) { v = String(v || ''); return /^".*"$/.test(v) && v.length >= 2 ? v.slice(1, -1).replace(/\\(.)/g, '$1') : v; }
  function fqQuote(v) { v = String(v); return /[\s",]/.test(v) || !v ? '"' + v.replace(/(["\\])/g, '\\$1') + '"' : v; }
  function fqSplitList(v) { var out = []; var re = /"((?:[^"\\]|\\.)*)"|([^,]+)/g; var m; while ((m = re.exec(v))) { var x = m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2]; if (x !== '') out.push(x); } return out; }
  function fqParse(q) {
    var out = []; var m; FQ_RE.lastIndex = 0; var s = String(q || '');
    while ((m = FQ_RE.exec(s))) {
      if (!m[0]) { FQ_RE.lastIndex++; continue; }
      if (m[2] !== undefined && m[4] !== '') { var op = FQ_OPS[m[3]]; var neg = Boolean(m[1]) || m[3] === '!='; var raw = m[4];
        var vals = op === 'eq' ? (/^".*"$/.test(raw) ? [fqUnquote(raw)] : fqSplitList(raw)) : [fqUnquote(raw)];
        out.push({ neg: neg, field: m[2].toLowerCase(), op: op, values: vals, raw: m[0] }); }
      else if (m[2] !== undefined) out.push({ neg: Boolean(m[1]), field: null, op: 'word', values: [m[2] + m[3]], raw: m[0] });
      else out.push({ neg: Boolean(m[5]), field: null, op: 'word', values: [fqUnquote(m[6])], raw: m[0] });
    }
    return out;
  }
  function fqClauseText(c) { var pre = c.neg ? '-' : ''; if (c.op === 'word') return pre + fqQuote(c.values[0]); var op = { has: ':', eq: '=', gt: '>', ge: '>=', lt: '<', le: '<=' }[c.op]; return pre + c.field + op + (c.op === 'eq' ? c.values.map(fqQuote).join(',') : fqQuote(c.values[0])); }
  function fqJoin(cl) { return cl.map(fqClauseText).join(' '); }
  /** A number written with a unit: sizes in bytes, durations in milliseconds; null when it is not a number. */
  function fqNum(v) { var m = /^\s*(-?\d+(?:\.\d+)?)\s*(b|k|kb|kib|m|mb|mib|g|gb|gib|ms|s|sec|min)?\s*$/i.exec(String(v === undefined || v === null ? '' : v)); if (!m) return null; var n = parseFloat(m[1]); var u = (m[2] || '').toLowerCase(); var mul = { b: 1, k: 1024, kb: 1024, kib: 1024, m: 1048576, mb: 1048576, mib: 1048576, g: 1073741824, gb: 1073741824, gib: 1073741824, ms: 1, s: 1000, sec: 1000, min: 60000 }[u]; return mul ? n * mul : n; }
  /** Sort key of a cell's text: a number (with its unit, or a +mm:ss.mmm offset), else the text in lower case. */
  function fqSortKey(t) { t = String(t === undefined || t === null ? '' : t).trim(); var off = /^\+?(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/.exec(t); if (off) return ((Number(off[1] || 0) * 60 + Number(off[2])) * 60 + Number(off[3])) * 1000 + Number(((off[4] || '') + '000').slice(0, 3)); var n = fqNum(t.replace(/,/g, '').replace(/\s*(KiB|MiB|GiB|B|ms|s)$/, function (u) { return u.trim(); })); return n === null ? t.toLowerCase() : n; }
  /** Columns that a field name means: by id, by the column name in lower case with dashes, or by an alias. */
  function fqColumn(cols, field) { var f = String(field || '').toLowerCase(); for (var i = 0; i < cols.length; i++) { var c = cols[i]; if (c.id === f || fqSlug(c.label) === f || (c.aliases || []).indexOf(f) >= 0) return c; } return null; }
  function fqSlug(label) { return String(label || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
  /** The clauses of a filter text applied to rows. words(row, word) reads a bare word (default: the row's cells). */
  function fqApply(rows, cols, q, words) {
    var cl = fqParse(q); if (!cl.length) return rows.slice();
    var tests = cl.map(function (c) { var col = c.field ? fqColumn(cols, c.field) : null; if (c.field && !col) c = { neg: c.neg, field: null, op: 'word', values: [c.raw.replace(/^-/, '')], raw: c.raw }; return { c: c, col: col }; });
    var textOf = function (row, col) { return String(col.text(row) === undefined || col.text(row) === null ? '' : col.text(row)).toLowerCase(); };
    var cache = []; var allText = function (row, k) { if (cache[k] === undefined) cache[k] = cols.map(function (col) { return textOf(row, col); }).join('\u0001'); return cache[k]; }; /* cached beside the rows: the case's own objects are never written to */
    return rows.filter(function (row, k) {
      for (var i = 0; i < tests.length; i++) { var c = tests[i].c; var col = tests[i].col; var hit;
        if (c.op === 'word') { var w = c.values[0].toLowerCase(); hit = words ? words(row, w) : allText(row, k).indexOf(w) >= 0; }
        else if (c.op === 'has') hit = textOf(row, col).indexOf(c.values[0].toLowerCase()) >= 0;
        else if (c.op === 'eq') { var t = textOf(row, col); hit = c.values.some(function (v) { return t === String(v).toLowerCase(); }); }
        else { var n = col.num ? col.num(row) : fqNum(col.text(row)); var lim = fqNum(c.values[0]); hit = n !== null && n !== undefined && lim !== null && (c.op === 'gt' ? n > lim : c.op === 'ge' ? n >= lim : c.op === 'lt' ? n < lim : n <= lim); }
        if (c.neg ? hit : !hit) return false; }
      return true; });
  }
  function fqSort(rows, col, dir) { if (!col || !dir) return rows; var k = rows.map(function (r, i) { var v = col.num ? col.num(r) : fqSortKey(col.text(r)); return { r: r, i: i, v: v === null || v === undefined || v === '' ? null : v }; });
    k.sort(function (a, b) { if (a.v === null && b.v === null) return a.i - b.i; if (a.v === null) return 1; if (b.v === null) return -1; var x = typeof a.v === 'number' && typeof b.v === 'number' ? a.v - b.v : String(a.v).localeCompare(String(b.v)); return (dir === 'desc' ? -x : x) || a.i - b.i; }); return k.map(function (x) { return x.r; }); }
  /** The filter text with one value of a field shown only, hidden, or shown again (the edits the menus make). */
  function fqValueEdit(q, field, value, how) {
    var cl = fqParse(q); var f = String(field).toLowerCase(); var v = String(value); var same = function (a) { return String(a).toLowerCase() === v.toLowerCase(); };
    if (how === 'only') { cl = cl.filter(function (c) { return !(c.field === f && c.op === 'eq'); }); cl.push({ neg: false, field: f, op: 'eq', values: [v] }); return fqJoin(cl); }
    if (how === 'hide') { var inc = cl.filter(function (c) { return c.field === f && c.op === 'eq' && !c.neg; })[0]; if (inc && inc.values.some(same)) { inc.values = inc.values.filter(function (x) { return !same(x); }); if (!inc.values.length) cl.splice(cl.indexOf(inc), 1); return fqJoin(cl); }
      var ex = cl.filter(function (c) { return c.field === f && c.op === 'eq' && c.neg; })[0]; if (ex) { if (!ex.values.some(same)) ex.values.push(v); } else cl.push({ neg: true, field: f, op: 'eq', values: [v] }); return fqJoin(cl); }
    // show again
    var ex2 = cl.filter(function (c) { return c.field === f && c.op === 'eq' && c.neg; })[0]; if (ex2) { ex2.values = ex2.values.filter(function (x) { return !same(x); }); if (!ex2.values.length) cl.splice(cl.indexOf(ex2), 1); }
    var inc2 = cl.filter(function (c) { return c.field === f && c.op === 'eq' && !c.neg; })[0]; if (inc2 && !inc2.values.some(same)) inc2.values.push(v); return fqJoin(cl);
  }
  /** Whether a value of a field is shown by the field's own one-of clauses (for the tick in a column menu). */
  function fqValueShown(q, field, value) { var f = String(field).toLowerCase(); var v = String(value).toLowerCase(); var ok = true; fqParse(q).forEach(function (c) { if (c.field !== f || c.op !== 'eq') return; var has = c.values.some(function (x) { return String(x).toLowerCase() === v; }); if (c.neg ? has : !has) ok = false; }); return ok; }
  function fqWithout(q, index) { var cl = fqParse(q); cl.splice(index, 1); return fqJoin(cl); }
  function fqWithoutField(q, field) { var f = String(field).toLowerCase(); return fqJoin(fqParse(q).filter(function (c) { return c.field !== f; })); }
  // The controls of the filter model: drawn icons (a funnel, the sort direction, remove), a floating menu for a column, a menu for a
  // cell, the filter field with its count, and the line of active clauses. A table gives them a context: its key (filters are kept
  // per table while the viewer is open), its columns ({ id, label, text(row), num(row)? }), and how to read and change its text.
  var FQ_ICON = {
    menu: '<svg class="fq-ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 3.5h11l-4.3 5.1v3.9l-2.4 1.1V8.6z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
    asc: '<svg class="fq-ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 12.5v-9M4.8 6.7 8 3.5l3.2 3.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    desc: '<svg class="fq-ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3.5v9M4.8 9.3 8 12.5l3.2-3.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    x: '<svg class="fq-ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M4.8 4.8l6.4 6.4M11.2 4.8l-6.4 6.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>'
  };
  state.tq = {};
  function fqState(key) { return state.tq[key] || (state.tq[key] = { q: '', sort: null, dir: null }); }
  function fqVal(v) { return v === '' ? '(empty)' : v.length > 60 ? v.slice(0, 57) + '\u2026' : v; }
  /** One clause in words, for the active-filter line. */
  function fqSay(c, cols) {
    var col = c.field ? fqColumn(cols, c.field) : null; var q = function (x) { return '\u201c' + fqVal(String(x)) + '\u201d'; };
    if (c.op === 'word' || !col) return (c.neg ? 'without ' : 'has ') + q(c.op === 'word' ? c.values[0] : c.raw.replace(/^-/, ''));
    var name = col.label;
    if (c.op === 'has') return name + (c.neg ? ' does not contain ' : ' contains ') + q(c.values[0]);
    if (c.op === 'eq') return name + (c.neg ? ' is not ' : ' is ') + c.values.map(q).join(c.neg ? ' nor ' : ' or ');
    return name + ' ' + { gt: '>', ge: '\u2265', lt: '<', le: '\u2264' }[c.op] + ' ' + c.values[0];
  }
  /** The values of a column with their counts, among the rows the other clauses leave (this column's own one-of clauses left out). */
  function fqValuesOf(rows, cols, q, col, words) {
    var rest = fqJoin(fqParse(q).filter(function (c) { return !(c.op === 'eq' && fqColumn(cols, c.field) === col); }));
    var n = {}; fqApply(rows, cols, rest, words).forEach(function (r) { var t = String(col.text(r) === undefined || col.text(r) === null ? '' : col.text(r)); n[t] = (n[t] || 0) + 1; });
    return Object.keys(n).map(function (v) { return { v: v, n: n[v] }; }).sort(function (a, b) { return b.n - a.n || a.v.localeCompare(b.v); });
  }
  var fqPop = null;
  function fqClosePop(keepFocus) { if (!fqPop) return; var p = fqPop; fqPop = null; p.el.remove(); document.removeEventListener('mousedown', p.out, true); document.removeEventListener('keydown', p.key, true); window.removeEventListener('resize', p.close); if (!keepFocus && p.back && p.back.isConnected) p.back.focus(); }
  function fqOpenPop(el, x, y, back) {
    fqClosePop(true); el.classList.add('fq-pop'); document.body.appendChild(el);
    var place = function () { var r = el.getBoundingClientRect(); el.style.left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8)) + 'px'; el.style.top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) + 'px'; };
    place(); var out = function (ev) { if (!el.contains(ev.target) && !(back && back.contains(ev.target))) fqClosePop(true); };
    var key = function (ev) { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); fqClosePop(); } };
    var close = function () { fqClosePop(true); };
    document.addEventListener('mousedown', out, true); document.addEventListener('keydown', key, true); window.addEventListener('resize', close);
    fqPop = { el: el, out: out, key: key, close: close, back: back, place: place };
    var first = el.querySelector('[data-first]') || el.querySelector('button, input'); if (first) first.focus();
  }
  /** The menu of one column: sort, contains, a range for numbers, and its values with counts (tick to show, untick to hide). */
  function fqMenu(ctx, col) {
    var st = fqState(ctx.key); var num = Boolean(col.num); var box = h('div', { class: 'fq-menu', role: 'dialog', 'aria-label': col.label + ': sort and filter' });
    var sortRow = h('div', { class: 'fq-menu-sort', role: 'group', 'aria-label': 'Sort' });
    var drawSort = function () { clear(sortRow); ['asc', 'desc'].forEach(function (d) { sortRow.appendChild(h('button', { class: 'fq-act', 'aria-pressed': st.sort === col.id && st.dir === d ? 'true' : 'false', onclick: function () { if (st.sort === col.id && st.dir === d) { st.sort = null; st.dir = null; } else { st.sort = col.id; st.dir = d; } ctx.redraw(); drawSort(); } }, h('span', { html: FQ_ICON[d] }), num ? (d === 'asc' ? 'Smallest first' : 'Largest first') : (d === 'asc' ? 'A to Z' : 'Z to A'))); }); };
    drawSort();
    var own = function (op, neg) { return fqParse(ctx.getQ()).filter(function (c) { return c.op === op && Boolean(c.neg) === Boolean(neg) && fqColumn(ctx.cols, c.field) === col; })[0]; };
    var put = function (op, value) { var cl = fqParse(ctx.getQ()).filter(function (c) { return !(c.op === op && !c.neg && fqColumn(ctx.cols, c.field) === col); }); if (String(value).trim()) cl.push({ neg: false, field: col.id, op: op, values: [String(value).trim()] }); ctx.setQ(fqJoin(cl)); drawValues(); };
    var has = h('input', { type: 'search', class: 'fq-in', placeholder: 'Contains\u2026', 'aria-label': col.label + ' contains', 'data-first': '' }); var hc = own('has'); if (hc) has.value = hc.values[0];
    var deb = null; has.addEventListener('input', function () { clearTimeout(deb); deb = setTimeout(function () { put('has', has.value); }, 200); });
    box.appendChild(h('div', { class: 'fq-menu-h' }, col.label)); if (!ctx.noSort) box.appendChild(sortRow); box.appendChild(has);
    if (num) { var lo = h('input', { type: 'text', class: 'fq-in fq-num', placeholder: 'From', 'aria-label': col.label + ' from', inputmode: 'decimal' }); var hi = h('input', { type: 'text', class: 'fq-in fq-num', placeholder: 'To', 'aria-label': col.label + ' to', inputmode: 'decimal' });
      var gc = own('ge'); var lc = own('le'); if (gc) lo.value = gc.values[0]; if (lc) hi.value = lc.values[0];
      var d2 = null; var both = function () { clearTimeout(d2); d2 = setTimeout(function () { put('ge', fqNum(lo.value) === null ? '' : lo.value); put('le', fqNum(hi.value) === null ? '' : hi.value); }, 250); };
      lo.addEventListener('input', both); hi.addEventListener('input', both); box.appendChild(h('div', { class: 'fq-range' }, lo, h('span', { 'aria-hidden': 'true' }, '\u2013'), hi)); }
    var list = h('div', { class: 'fq-vals', role: 'group', 'aria-label': col.label + ' values' }); var find = null; var LIMIT = 200;
    var drawValues = function () {
      var vals = ctx.values(col); var w = find && find.value.trim().toLowerCase(); clear(list);
      if (vals.length > 12 && !find) { find = h('input', { type: 'search', class: 'fq-in', placeholder: 'Find a value\u2026', 'aria-label': 'Find a value of ' + col.label }); find.addEventListener('input', drawValues); list.parentNode && list.parentNode.insertBefore(find, list); }
      var shown = vals.filter(function (x) { return !w || x.v.toLowerCase().indexOf(w) >= 0; }); var q = ctx.getQ();
      list.appendChild(h('div', { class: 'fq-vals-h' }, h('span', null, vals.length.toLocaleString('en-US') + ' value' + (vals.length === 1 ? '' : 's')), h('button', { class: 'fq-link', onclick: function () { ctx.setQ(fqJoin(fqParse(ctx.getQ()).filter(function (c) { return !(c.op === 'eq' && fqColumn(ctx.cols, c.field) === col); }))); drawValues(); } }, 'Show all')));
      shown.slice(0, LIMIT).forEach(function (x) { var on = fqValueShown(q, col.id, x.v); var box2 = h('input', { type: 'checkbox' }); box2.checked = on;
        box2.addEventListener('change', function () { ctx.setQ(fqValueEdit(ctx.getQ(), col.id, x.v, box2.checked ? 'show' : 'hide')); drawValues(); });
        list.appendChild(h('div', { class: 'fq-val' }, h('label', { title: x.v }, box2, h('span', { class: 'fq-v' }, fqVal(x.v)), h('span', { class: 'fq-n' }, x.n.toLocaleString('en-US'))), h('button', { class: 'fq-link fq-only', 'aria-label': 'Show only ' + fqVal(x.v), onclick: function () { ctx.setQ(fqValueEdit(ctx.getQ(), col.id, x.v, 'only')); drawValues(); } }, 'only'))); });
      if (shown.length > LIMIT) list.appendChild(h('p', { class: 'fq-more' }, (shown.length - LIMIT).toLocaleString('en-US') + ' more: type above to narrow the list.'));
      if (fqPop && fqPop.el === box) fqPop.place(); };
    box.appendChild(list); drawValues();
    box.appendChild(h('div', { class: 'fq-menu-f' }, h('button', { class: 'btn sm ghost', onclick: function () { ctx.setQ(fqJoin(fqParse(ctx.getQ()).filter(function (c) { return fqColumn(ctx.cols, c.field) !== col; }))); if (st.sort === col.id) { st.sort = null; st.dir = null; ctx.redraw(); } fqClosePop(); } }, 'Clear this column'), h('button', { class: 'btn sm', onclick: function () { fqClosePop(); } }, 'Done')));
    return box;
  }
  /** The menu of a cell: show only its value, hide it, copy it. */
  function fqCellMenu(ctx, col, value, x, y, back) {
    var v = String(value === undefined || value === null ? '' : value); var label = fqVal(v);
    var item = function (text, fn) { return h('button', { class: 'fq-item', role: 'menuitem', onclick: function () { fqClosePop(); fn(); } }, text); };
    var box = h('div', { class: 'fq-menu fq-cellmenu', role: 'menu', 'aria-label': col.label + ' ' + label },
      h('div', { class: 'fq-menu-h' }, col.label),
      item('Show only \u201c' + label + '\u201d', function () { ctx.setQ(fqValueEdit(ctx.getQ(), col.id, v, 'only')); }),
      item('Hide \u201c' + label + '\u201d', function () { ctx.setQ(fqValueEdit(ctx.getQ(), col.id, v, 'hide')); }),
      item('Copy value', function () { copyText(v); }));
    fqOpenPop(box, x, y, back);
  }
  /** A column's header: its name sorts (ascending, descending, off), the funnel opens its menu; both show when they are in use. */
  function fqTh(ctx, col, cls, label) {
    var st = fqState(ctx.key); var on = fqParse(ctx.getQ()).some(function (c) { return c.field && fqColumn(ctx.cols, c.field) === col; }); var dir = st.sort === col.id ? st.dir : null;
    var th = h('th', { class: (cls || '') + ' fq-th' + (on ? ' fq-on' : '') + (dir ? ' fq-sorted' : ''), 'aria-sort': dir === 'asc' ? 'ascending' : dir === 'desc' ? 'descending' : 'none', scope: 'col' });
    var first = col.firstDir || (col.num ? 'desc' : 'asc'); /* numbers largest first, times in order */
    var sortBtn = h('button', { class: 'fq-sort', title: ctx.noSort ? 'Filter by ' + col.label : 'Sort by ' + col.label, onclick: function () { if (ctx.noSort) { menuBtn.click(); return; } if (st.sort !== col.id) { st.sort = col.id; st.dir = first; } else if (st.dir === first) st.dir = first === 'asc' ? 'desc' : 'asc'; else { st.sort = null; st.dir = null; } ctx.redraw(); } }, label || col.label, dir ? h('span', { class: 'fq-dir', html: FQ_ICON[dir] }) : null);
    var menuBtn = h('button', { class: 'fq-mbtn', 'aria-label': 'Sort and filter ' + col.label, 'aria-haspopup': 'dialog', title: 'Sort and filter', html: FQ_ICON.menu });
    menuBtn.addEventListener('click', function (ev) { ev.stopPropagation(); if (fqPop && fqPop.back === menuBtn) { fqClosePop(); return; } var r = menuBtn.getBoundingClientRect(); fqOpenPop(fqMenu(ctx, col), r.left - 8, r.bottom + 4, menuBtn); });
    th.appendChild(h('span', { class: 'fq-thin' }, sortBtn, menuBtn)); return th;
  }
  /** The filter field, the count and Clear; and the line of active clauses under it. extra(): more entries for the line, each [words, remove]. */
  function fqBar(ctx, opts) {
    opts = opts || {}; var st = fqState(ctx.key);
    var input = opts.input || h('input', { type: 'search', class: 'fq-q', placeholder: opts.placeholder || 'Filter: words, or a column, e.g. ' + ctx.cols.slice(0, 2).map(function (c) { return c.id + ':\u2026'; }).join(' '), 'aria-label': opts.label || 'Filter rows' });
    input.value = ctx.getQ(); var deb = null; input.addEventListener('input', function () { clearTimeout(deb); deb = setTimeout(function () { ctx.setQ(input.value, true); }, 160); });
    var count = opts.count || h('span', { class: 'count' });
    var clearB = h('button', { class: 'btn sm ghost', onclick: function () { st.sort = null; st.dir = null; if (opts.clear) opts.clear(); ctx.setQ(''); } }, 'Clear');
    var line = h('div', { class: 'fq-line', hidden: true });
    function sync(shown, total, noun) {
      if (document.activeElement !== input) input.value = ctx.getQ();
      if (!opts.count) count.textContent = shown === total ? total.toLocaleString('en-US') + ' ' + (noun || 'rows') : shown.toLocaleString('en-US') + ' of ' + total.toLocaleString('en-US');
      fqLineDraw(line, ctx, opts.extra ? opts.extra() : []);
    }
    return { el: opts.input ? null : h('div', { class: 'toolbar fq-bar' }, input, count, clearB), input: input, count: count, clear: clearB, line: line, sync: sync };
  }
  /** The line of active clauses (and extra entries, each [words, remove]) with a way to take each out. */
  function fqLineDraw(line, ctx, extra) {
      var st = fqState(ctx.key); clear(line); var items = []; var cl = fqParse(ctx.getQ());
      cl.forEach(function (c, i) { items.push([fqSay(c, ctx.cols), function () { ctx.setQ(fqWithout(ctx.getQ(), i)); }]); });
      items = items.concat(extra || []);
      if (st.sort) { var sc = fqColumn(ctx.cols, st.sort); items.push(['sorted by ' + (sc ? sc.label : st.sort) + (st.dir === 'desc' ? (sc && sc.num ? ', largest first' : ', Z to A') : (sc && sc.num ? ', smallest first' : '')), function () { st.sort = null; st.dir = null; ctx.redraw(); }]); }
      line.hidden = !items.length;
      if (items.length) line.appendChild(h('span', { class: 'fq-line-h' }, 'Showing rows where'));
      items.forEach(function (it, k) { if (k) line.appendChild(h('span', { class: 'fq-sep', 'aria-hidden': 'true' }, '\u00b7')); line.appendChild(h('span', { class: 'fq-cl' }, h('span', { class: 'fq-cl-t' }, it[0]), h('button', { class: 'fq-x', 'aria-label': 'Remove: ' + it[0], title: 'Remove', html: FQ_ICON.x, onclick: it[1] }))); });
  }
  /** A table with sortable, filterable columns. columns: [label, value(row), class]. Tables of 8 rows or more get the filter field. */
  function fqTable(rows, columns, onRow, opt) {
    opt = opt || {}; if (!rows.length) return opt.empty;
    var key = state.view + '|' + columns.map(function (c) { return c[0]; }).join('|'); var st = fqState(key);
    var textOf = function (v) { if (v === undefined || v === null) return ''; if (typeof v === 'object' && v.nodeType) return v.textContent || ''; return String(v); };
    var wraps = rows.map(function (r) { return { r: r, t: columns.map(function (c) { try { return textOf(c[1](r)); } catch (_) { return ''; } }) }; });
    var used = {}; var cols = columns.map(function (c, i) { var id = fqSlug(c[0]) || 'column-' + (i + 1); if (used[id]) id += '-' + (i + 1); used[id] = true; var isNum = /(^|\s)num(\s|$)/.test(c[2] || ''); return { id: id, label: c[0] || 'Column ' + (i + 1), text: function (w) { return w.t[i]; }, num: isNum ? function (w) { return fqNum(String(w.t[i]).replace(/,/g, '')); } : null }; });
    var holder = h('div', { class: 'fq-holder' }); var tableWrap = h('div', { class: opt.wrapClass || 'table-scroll', style: opt.wrapStyle || null });
    var ctx = { key: key, cols: cols, getQ: function () { return st.q; }, setQ: function (q) { st.q = q; redraw(); }, redraw: function () { redraw(); }, values: function (col) { return fqValuesOf(wraps, cols, st.q, col); } };
    var bar = rows.length >= 8 ? fqBar(ctx, { label: 'Filter this table' }) : null;
    if (bar) { holder.appendChild(bar.el); holder.appendChild(bar.line); } holder.appendChild(tableWrap);
    function redraw() {
      var shown = fqApply(wraps, cols, st.q); shown = fqSort(shown, st.sort ? fqColumn(cols, st.sort) : null, st.dir); clear(tableWrap);
      var table = h('table', { class: 'table' }, h('thead', null, h('tr', null, cols.map(function (col, i) { return rows.length >= 2 ? fqTh(ctx, col, columns[i][2]) : h('th', { class: columns[i][2] || '', scope: 'col' }, col.label); }))));
      var tb = h('tbody'); table.appendChild(tb);
      shown.forEach(function (w) { tb.appendChild(h('tr', { class: onRow ? 'clickable' : '', onclick: onRow ? function () { onRow(w.r); } : null }, columns.map(function (c) { var v; try { v = c[1](w.r); } catch (_) { v = ''; } return h('td', { class: c[2] || '' }, cellContent(v)); }))); });
      if (!shown.length) tb.appendChild(h('tr', null, h('td', { colspan: String(cols.length), class: 'fq-none' }, 'No rows match the filter. ', h('button', { class: 'fq-link', onclick: function () { st.sort = null; st.dir = null; ctx.setQ(''); } }, 'Clear the filter'))));
      table.addEventListener('contextmenu', function (ev) { var td = ev.target.closest ? ev.target.closest('td') : null; if (!td || !tb.contains(td)) return; var k = Array.prototype.indexOf.call(tb.children, td.parentNode); var ci = td.cellIndex; if (k < 0 || ci < 0 || !shown[k]) return; ev.preventDefault(); var r = td.getBoundingClientRect(); fqCellMenu(ctx, cols[ci], shown[k].t[ci], ev.clientX || r.left + 8, ev.clientY || r.bottom, td); });
      tableWrap.appendChild(table); if (bar) bar.sync(shown.length, rows.length);
    }
    redraw(); return holder;
  }

  // ---------- other views ----------
  var STATUS_WORDS = { captured: 'complete', partial: 'has gaps', redacted: 'withheld', unavailable: 'not available', unsupported: 'not supported', dropped: 'lost', truncated: 'cut short', limited: 'limited', 'not-requested': 'not requested', 'in-progress': 'unsealed' };
  function statusChip(s) { return h('span', { class: 'status', 'data-s': s || 'unknown', title: s || 'unknown' }, STATUS_WORDS[s] || s || 'unknown'); }
  function viewHead(title, text) { return h('div', { class: 'head' }, h('h2', null, title), h('p', null, text)); }
  /* F39: find a value across the case. Every event (the values it recorded, keys included) and every response body held in
     this viewer is searched in chunks; hits are grouped by event category with counts and each opens its event. Nothing leaves the page. */
  var finder = { text: [], body: {} };
  function finderRaw(i) { var out = []; var walk = function (v, depth) { if (v === null || v === undefined || depth > 12) return; if (typeof v === 'string') { out.push(v); return; } if (typeof v === 'number' || typeof v === 'boolean') { out.push(String(v)); return; } if (typeof v === 'object') { var ks = Object.keys(v); for (var k = 0; k < ks.length; k++) { if (depth === 0 && ks[k].charAt(0) === '_') continue; out.push(ks[k]); walk(v[ks[k]], depth + 1); } } }; walk(events[i], 0); return out.join('\n'); }
  function finderText(i) { var t = finder.text[i]; if (t === undefined) { t = finderRaw(i).toLowerCase(); finder.text[i] = t; } return t; }
  function finderBody(i) { var id = events[i] && events[i].artifact_id; if (!id || !bodies[id]) return null; if (finder.body[id] === undefined) { var b = bodyText(id); finder.body[id] = b ? b.toLowerCase() : ''; } return finder.body[id] || null; }
  function finderSnippet(i, where, q) { var src = where === 'body' ? (bodyText(events[i].artifact_id) || '') : finderRaw(i); var p = src.toLowerCase().indexOf(q.toLowerCase()); if (p < 0) return [src.slice(0, 120)]; var a = Math.max(0, p - 60), b = Math.min(src.length, p + q.length + 60); var clean = function (s) { return s.replace(/\s+/g, ' '); }; return [(a > 0 ? '…' : '') + clean(src.slice(a, p)), h('mark', null, src.slice(p, p + q.length)), clean(src.slice(p + q.length, b)) + (b < src.length ? '…' : '')]; }
  function openFinder() {
    var open = document.querySelector('.finder'); if (open) { var oi = open.querySelector('input'); if (oi) oi.focus(); return; }
    var prev = document.activeElement; var run = 0; var timer = null;
    var input = h('input', { type: 'text', class: 'finder-input', 'aria-label': 'Value to find', placeholder: 'A token, host, cookie value, file name, text…', autocomplete: 'off', spellcheck: 'false' });
    var progress = h('p', { class: 'finder-progress', 'aria-hidden': 'true' });
    var status = h('p', { class: 'finder-status', role: 'status' }, 'Type at least 3 characters. Every event and the response bodies held in this viewer are searched, without case; nothing leaves this page.');
    var results = h('div', { class: 'finder-results' });
    var box = h('div', { class: 'finder', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Find a value across the case' });
    function close() { clearTimeout(timer); run += 1; finder.body = {}; if (box.parentNode) box.parentNode.removeChild(box); if (prev && prev.focus) { try { prev.focus(); } catch (_) { } } }
    box.appendChild(h('div', { class: 'finder-panel' }, h('div', { class: 'finder-head' }, h('h2', null, 'Find a value'), h('button', { class: 'btn sm', onclick: close }, 'Close')), input, status, progress, results));
    box.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(); return; }
      if (ev.key === 'Tab') { var f = Array.prototype.filter.call(box.querySelectorAll('button, input'), function (x) { return !x.disabled && x.offsetParent !== null; }); if (!f.length) return; var first = f[0], last = f[f.length - 1]; if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); } else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); } }
    });
    box.addEventListener('mousedown', function (ev) { if (ev.target === box) close(); });
    document.body.appendChild(box); input.focus();
    function draw(q, groups, order, total, inBodies) {
      results.innerHTML = '';
      if (total) results.appendChild(h('div', { class: 'finder-actions' }, h('button', { class: 'btn sm', onclick: function () { close(); state.filters.query = q; state.view = 'timeline'; applyFilters(); render(); } }, 'Filter the timeline to this text'), inBodies ? h('span', { class: 'finder-note' }, ' The timeline filter does not search response bodies: ' + inBodies + ' of these ' + (inBodies === 1 ? 'is' : 'are') + ' found only in a body.') : null));
      order.forEach(function (c) { var list = groups[c]; var shown = Math.min(list.length, 50); var ul = h('ul', { class: 'finder-list' });
        function addRows(from, to) { for (var k = from; k < to; k++) (function (hit) { var e = events[hit.i]; ul.appendChild(h('li', null, h('button', { class: 'finder-hit', onclick: function () { close(); state.view = 'timeline'; selectEntityEvents([hit.i]); } }, h('span', { class: 'finder-when mono' }, rel(e._ms)), h('span', { class: 'finder-type mono' }, e.type + (hit.where === 'body' ? ' · response body' : '')), h('span', { class: 'finder-snip mono' }, finderSnippet(hit.i, hit.where, q))))); })(list[k]); }
        addRows(0, shown);
        var sec = h('section', { class: 'finder-group' }, h('h3', null, (CAT[c] ? CAT[c].label : c) + ' · ' + list.length), ul);
        if (list.length > shown) { var more = h('button', { class: 'btn sm finder-more', onclick: function () { addRows(shown, list.length); more.parentNode.removeChild(more); } }, 'Show all ' + list.length); sec.appendChild(more); }
        results.appendChild(sec); });
    }
    function search(q) {
      run += 1; var my = run; results.innerHTML = ''; progress.textContent = ''; q = String(q || ''); if (q.length < 3) { status.textContent = 'Type at least 3 characters.'; return; }
      var ql = q.toLowerCase(); var groups = {}; var order = []; var total = 0; var inBodies = 0; var i = 0;
      (function step() { if (my !== run || !box.parentNode) return; var end = Math.min(events.length, i + 4000);
        for (; i < end; i++) { var where = 'event'; var p = finderText(i).indexOf(ql); if (p < 0) { var b = finderBody(i); if (b && b.indexOf(ql) >= 0) { where = 'body'; p = 0; inBodies += 1; } } if (p < 0) continue; var c = events[i]._category || 'other'; if (!groups[c]) { groups[c] = []; order.push(c); } groups[c].push({ i: i, where: where }); total += 1; }
        if (i < events.length) { progress.textContent = 'Searched ' + i.toLocaleString() + ' of ' + events.length.toLocaleString() + ' events · ' + total.toLocaleString() + ' found so far'; timer = setTimeout(step, 0); return; }
        progress.textContent = '';
        status.textContent = total ? total.toLocaleString() + ' event' + (total === 1 ? '' : 's') + ' hold “' + q + '”, in ' + order.length + ' categor' + (order.length === 1 ? 'y' : 'ies') + '.' : 'No event or held response body contains “' + q + '”.';
        draw(q, groups, order, total, inBodies); })();
    }
    input.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(function () { search(input.value); }, 200); });
  }
  function selectEntityEvents(indexes) { indexes = (indexes || []).filter(function (i) { return typeof i === 'number' && events[i]; }); if (!indexes.length) return; if (state.view !== 'overview' && state.view !== 'timeline') { state.selected = indexes[0]; renderInspector(); markSelectedRows(); try { inspEl.scrollTop = 0; } catch (_) { } return; } state.view = 'timeline'; state.selected = indexes[0]; render(); seekTo(events[indexes[0]]._ms, { source: 'entity' }); }
  function responseHeaderOf(request, name) { for (var k = 0; k < request.event_indexes.length; k++) { var e = events[request.event_indexes[k]]; if (e.type === 'network-response' && e.response_headers && typeof e.response_headers === 'object') { var keys = Object.keys(e.response_headers); for (var j = 0; j < keys.length; j++) if (keys[j].toLowerCase() === name) return String(e.response_headers[keys[j]]); } } return ''; }
  function cookiesView() {
    var ind = indicators; var view = h('div', { class: 'view' }, viewHead('Cookies and headers', 'Every cookie seen in a Set-Cookie header, written by script, changed in the browser jar or still held at finish, with the hosts it was sent to; plus the security and infrastructure headers each host answered with. Values live only in the sealed cookies.json artifact.'));
    function section(title, body) { view.appendChild(h('div', { class: 'head', style: { borderTop: '1px solid var(--line)' } }, h('h2', null, title))); view.appendChild(body); }
    function simpleTable(rows, columns, onRow) { return fqTable(rows, columns, onRow, { empty: h('p', { class: 'note', style: { padding: '0 16px 12px' } }, 'None observed.'), wrapClass: 'table-scroll' }); }
    var flag = function (v, good) { return h('span', { class: 'status', 'data-s': v === null || v === undefined ? 'unknown' : (good ? 'captured' : 'partial') }, v === null || v === undefined ? 'n/a' : (v === true ? 'yes' : v === false ? 'no' : String(v))); };
    section('Cookies (' + ind.cookies.length + ' · ' + ind.summary.third_party_cookies + ' third-party · ' + ind.summary.cookie_issues + ' with issues)', simpleTable(ind.cookies, [['First', function (r) { return rel(r.first_ms); }, 'mono'], ['Name', function (r) { return r.name; }, 'mono'], ['Domain', function (r) { return r.domain + (r.third_party ? ' (third-party)' : ''); }, 'mono'], ['Set by', function (r) { return r.set_by.slice(0, 3).map(function (sb) { return sb.how + (sb.host ? ' @' + sb.host : ''); }).join('; ') + (r.set_by.length > 3 ? ' +' + (r.set_by.length - 3) : ''); }], ['Secure', function (r) { return flag(r.flags.secure, r.flags.secure === true); }], ['HttpOnly', function (r) { return flag(r.flags.http_only, r.flags.http_only === true); }], ['SameSite', function (r) { return r.flags.same_site || 'unset'; }], ['Lifetime', function (r) { return r.session === null ? '' : r.session ? 'session' : (r.lifetime_days !== null ? r.lifetime_days + ' d' : r.expires_utc); }], ['Len', function (r) { return r.value_length === null ? '' : r.value_length; }, 'num'], ['Hash', function (r) { return r.value_hash || ''; }, 'mono'], ['Sent to', function (r) { return r.sent_hosts.map(function (hname) { return hname + '×' + r.sent_to[hname]; }).join(', '); }, 'mono'], ['At end', function (r) { return r.removed ? 'removed' : r.in_jar_at_end ? 'in jar' : ''; }], ['Issues', function (r) { return r.issues.length ? h('span', { class: 'status', 'data-s': 'partial' }, r.issues.join(' · ')) : (r.credential_like ? h('span', { class: 'note' }, 'credential-like') : ''); }]], function (r) { selectEntityEvents(r.event_indices); }));
    section('Security headers by host (HTML responses; how many of 5 listed headers are present)', simpleTable(ind.headers.hosts, [['Host', function (r) { return r.scheme + '://' + r.host + (r.credential_page ? ' · password field seen' : ''); }, 'mono'], ['Present', function (r) { return r.score === null ? h('span', { class: 'note' }, 'no HTML') : h('span', { class: 'mono' }, r.score + ' of 5'); }], ['CSP', function (r) { return r.security.csp ? h('span', { title: r.security.csp }, short(r.security.csp, 40)) : flag(r.html_responses ? false : null, false); }, 'mono'], ['HSTS', function (r) { return r.security.hsts ? short(r.security.hsts, 30) : flag(r.scheme === 'https' && r.html_responses ? false : null, false); }, 'mono'], ['Framing', function (r) { return r.security.xfo || (/frame-ancestors/i.test(r.security.csp || '') ? 'CSP frame-ancestors' : flag(r.html_responses ? false : null, false)); }, 'mono'], ['nosniff', function (r) { return r.security.nosniff || flag(r.html_responses ? false : null, false); }, 'mono'], ['Referrer', function (r) { return r.security.referrer || flag(r.html_responses ? false : null, false); }, 'mono'], ['CORS', function (r) { return r.security.cors ? r.security.cors.origin + (r.security.cors.credentials ? ' + credentials' : '') : ''; }, 'mono'], ['Server / CDN', function (r) { return [r.server, r.powered_by, r.cdn, r.via ? 'via ' + r.via : ''].filter(Boolean).join(' · '); }, 'mono'], ['Other', function (r) { return [r.robots ? 'robots: ' + r.robots : '', r.cache_no_store ? 'HTML no-store' : ''].filter(Boolean).join(' · '); }], ['Responses', function (r) { return r.responses + (r.html_responses ? ' (' + r.html_responses + ' HTML)' : ''); }, 'num']], function (r) { selectEntityEvents(r.event_indices); }));
    section('Header rule matches (' + ind.headers.findings.length + ')', simpleTable(ind.headers.findings, [['Weight', function (r) { return h('span', { class: 'status', 'data-s': r.weight === 'high' ? 'dropped' : r.weight === 'notable' ? 'partial' : 'captured' }, r.weight); }], ['Host', function (r) { return r.host; }, 'mono'], ['Finding', function (r) { return r.title; }], ['Detail', function (r) { return r.detail; }]], function (r) { selectEntityEvents([r.event_index]); }));
    var et = ind.etags || { rows: [], revalidations: [], findings: [], decoded: 0 };
    section('ETags (' + et.rows.length + ' · ' + et.decoded + ' decoded · ' + et.revalidations.length + ' revalidation' + (et.revalidations.length === 1 ? '' : 's') + ')', h('div', null,
      h('p', { class: 'note', style: { padding: '0 16px 10px' } }, 'Many servers build the ETag from the file\'s modification time, size or inode. Each reading below is kept only when Last-Modified or the byte count does not contradict it; generic shapes need Last-Modified to be confirmed. Decoder ' + (window.FWREtag ? window.FWREtag.ETAG_DECODER_VERSION : '') + ', after Hindsight\'s ETag analysis.'),
      simpleTable(et.rows, [['First', function (r) { return rel(r.ms); }, 'mono'], ['Host', function (r) { return r.host; }, 'mono'], ['ETag', function (r) { return h('span', { title: r.url }, short(r.etag, 44)); }, 'mono'], ['Server format', function (r) { return h('span', { title: r.other_readings.length ? 'Other readings: ' + r.other_readings.join('; ') : '' }, r.format + (r.weak ? ' · weak' : '')); }], ['File modified (UTC)', function (r) { return r.modified_utc ? r.modified_utc.replace('T', ' ').replace(/\.\d+Z$/, '') : ''; }, 'mono'], ['Size', function (r) { return r.size === null ? '' : bytes(r.size); }, 'mono'], ['Age when served', function (r) { return r.age_hours === undefined ? '' : r.age_hours < 48 ? r.age_hours + ' h' : Math.round(r.age_hours / 24) + ' d'; }, 'mono'], ['Check', function (r) { return r.kind !== 'timestamp' ? h('span', { class: 'note' }, r.kind) : h('span', { class: 'status', 'data-s': r.confirmed ? 'captured' : 'partial', title: r.notes.join('; ') }, r.confirmed ? 'confirmed' : 'unconfirmed'); }]], function (r) { selectEntityEvents([r.event_index]); }),
      et.revalidations.length ? simpleTable(et.revalidations, [['When', function (r) { return rel(r.ms); }, 'mono'], ['Request', function (r) { return short(r.url, 70); }, 'mono'], ['If-None-Match', function (r) { return r.validators.join(', '); }, 'mono'], ['Validator origin', function (r) { return r.unknown.length ? h('span', { class: 'status', 'data-s': 'partial' }, 'not issued in this case') : h('span', { class: 'status', 'data-s': 'captured' }, 'issued earlier in this case'); }]], function (r) { selectEntityEvents([r.event_index]); }) : null));
    view.appendChild(h('p', { class: 'note', style: { padding: '0 16px 16px' } }, 'Per-response header interpretation (server, CDN, Last-Modified age, decoded ETag, cache policy, cookies set, missing security headers) is shown in the inspector when a response is selected. The HAR carries request and response cookie arrays.'));
    return view;
  }
  // ---------- script reader: read, format, search and take apart any script the pages loaded ----------
  state.script = { url: null, tab: 'formatted', query: '' };
  var Lure = window.FWRLure || null;
  function allScriptRequests() { return Object.keys(model.requests).map(function (k) { return model.requests[k]; }).filter(function (r) { return /^script$/i.test(r.resource_type || '') || /javascript|ecmascript/i.test(r.mime_type || '') || hasInlineCode(r); }).sort(function (a, b) { return a.started_ms - b.started_ms; }); }
  function requestByUrl(url) { var keys = Object.keys(model.requests); var hit = null; for (var k = 0; k < keys.length; k++) { var r = model.requests[keys[k]]; if (r.url === url) { if (reqParts(r).bodyId) return r; hit = hit || r; } } return hit; }
  function scriptSource(url) { var r = requestByUrl(url); if (!r) return { request: null, text: null, artifact: null }; var p = reqParts(r); var a = p.bodyId ? artifactsById[p.bodyId] : null; return { request: r, text: bodyTextCached(p.bodyId), artifact: a, inline: /^document$/i.test(r.resource_type || '') }; }
  /** Formatting for reading: one statement per line, indented by block. It never changes a string, a template or a comment; it is not a parser, so treat it as a reading aid and the raw tab as the evidence. */
  function beautifyJs(src) {
    var s = String(src); if (s.length > 600000) s = s.slice(0, 600000);
    var out = []; var line = ''; var depth = 0; var i = 0; var n = s.length; var paren = 0;
    var pad = function () { var p = ''; for (var k = 0; k < Math.min(depth, 20); k++) p += '  '; return p; };
    var flush = function () { if (line.replace(/\s+$/, '').length) out.push(pad() + line.replace(/^\s+|\s+$/g, '')); line = ''; };
    while (i < n) {
      var c = s[i];
      if (c === '"' || c === "'" || c === '`') { var q = c; var j = i + 1; while (j < n && s[j] !== q) { if (s[j] === '\\') j++; if (q !== '`' && s[j] === '\n') break; j++; } line += s.slice(i, j + 1); i = j + 1; continue; }
      if (c === '/' && s[i + 1] === '/') { var e = s.indexOf('\n', i); if (e < 0) e = n; line += s.slice(i, e); i = e; flush(); continue; }
      if (c === '/' && s[i + 1] === '*') { var e2 = s.indexOf('*/', i + 2); if (e2 < 0) e2 = n - 2; line += s.slice(i, e2 + 2); i = e2 + 2; continue; }
      if (c === '(') { paren++; line += c; i++; continue; }
      if (c === ')') { paren = Math.max(0, paren - 1); line += c; i++; continue; }
      if (c === '{') { line += ' {'; line = line.replace(/\s+\{$/, ' {'); flush(); depth++; i++; continue; }
      if (c === '}') { flush(); depth = Math.max(0, depth - 1); line = '}'; var rest = s.slice(i + 1, i + 12); if (/^\s*(?:[;,)]|else\b|catch\b|finally\b|while\b)/.test(rest)) { i++; continue; } flush(); i++; continue; }
      if (c === ';' && paren === 0) { line += ';'; flush(); i++; continue; }
      if (c === '\n' || c === '\r') { if (line.replace(/\s+/g, '').length > 120) flush(); else line += ' '; i++; continue; }
      line += c; i++;
    }
    flush(); return out.join('\n');
  }
  var SCRIPT_SIGNS = [
    ['writes the clipboard', /navigator\s*\.\s*clipboard\s*\.\s*write(?:Text)?|execCommand\s*\(\s*['"]copy|clipboardData\s*\.\s*setData/g],
    ['runs code from a string', /\beval\s*\(|new\s+Function\s*\(|\bFunction\s*\(\s*['"`]|setTimeout\s*\(\s*['"`]/g],
    ['decodes base64', /\batob\s*\(|FromBase64String|base64[_-]?decode/gi],
    ['builds text from character codes', /String\s*\.\s*fromCharCode|charCodeAt\s*\([^)]*\)\s*\^/g],
    ['obfuscator output (_0x names)', /\b_0x[a-f0-9]{3,6}\b/g],
    ['packed code (p,a,c,k,e,d)', /eval\s*\(\s*function\s*\(\s*p\s*,\s*a\s*,\s*c\s*,\s*k\s*,\s*e\s*,/g],
    ['reads a blockchain', /eth_call|eth_getStorageAt|ethers\s*\.\s*(?:providers|Contract)|new\s+Web3|JsonRpcProvider/g],
    ['network request', /\bfetch\s*\(|XMLHttpRequest|sendBeacon\s*\(|\.ajax\s*\(/g],
    ['opens a socket', /new\s+WebSocket\s*\(|new\s+EventSource\s*\(/g],
    ['redirects the page', /location\s*\.\s*(?:href|replace|assign)\s*[=(]|window\s*\.\s*open\s*\(/g],
    ['adds a script or frame', /createElement\s*\(\s*['"`](?:script|iframe)|document\s*\.\s*write\s*\(|insertAdjacentHTML|\.innerHTML\s*=/g],
    ['checks for automation', /navigator\s*\.\s*webdriver|headless|phantom|selenium|puppeteer|devtools/gi],
    ['fingerprints the browser', /getContext\s*\(\s*['"`]webgl|toDataURL\s*\(|hardwareConcurrency|deviceMemory|AudioContext/g],
    ['stores data', /localStorage\s*\.\s*setItem|sessionStorage\s*\.\s*setItem|document\s*\.\s*cookie\s*=/g],
    ['hides from the debugger', /\bdebugger\b|console\s*\.\s*clear\s*\(/g]
  ];
  var scriptAnalysisCache = {};
  function analyseScript(url, text) {
    if (scriptAnalysisCache[url]) return scriptAnalysisCache[url];
    var t = String(text || '').slice(0, 800000); var signs = [];
    SCRIPT_SIGNS.forEach(function (sg) { sg[1].lastIndex = 0; var m; var count = 0; var first = null; while ((m = sg[1].exec(t)) && count < 5000) { if (first === null) first = m[0]; count++; if (m.index === sg[1].lastIndex) sg[1].lastIndex++; } if (count) signs.push({ label: sg[0], count: count, sample: first }); });
    var strings = []; var seen = {};
    var add = function (kind, value, from) { value = String(value).slice(0, 2000); var k = kind + '|' + value; if (!value || seen[k] || strings.length > 400) return; seen[k] = true; strings.push({ kind: kind, value: value, from: from || '' }); };
    var printable = function (x) { return x.length > 3 && x.replace(/[^\x20-\x7e\t\r\n]/g, '').length / x.length > 0.92; };
    var m2; var reUrl = /\b(?:https?|wss?|ftp):\/\/[^\s"'`<>\\)]{4,300}/gi; while ((m2 = reUrl.exec(t))) add('url', m2[0]);
    var reB64 = /['"`]([A-Za-z0-9+/]{24,}={0,2})['"`]/g; var nb = 0; while ((m2 = reB64.exec(t)) && nb < 300) { nb++; try { var dec = atob(m2[1]); if (printable(dec)) add('base64', dec, m2[1].slice(0, 24) + '…'); } catch (_) { } }
    var reEsc = /['"`]((?:\\x[0-9a-fA-F]{2}|\\u[0-9a-fA-F]{4}){4,})['"`]/g; while ((m2 = reEsc.exec(t))) { var un = m2[1].replace(/\\x([0-9a-fA-F]{2})|\\u([0-9a-fA-F]{4})/g, function (_, a, b) { return String.fromCharCode(parseInt(a || b, 16)); }); if (printable(un)) add('escaped string', un); }
    var reCc = /fromCharCode\s*\(\s*((?:\d{1,5}\s*,\s*){3,}\d{1,5})\s*\)/g; while ((m2 = reCc.exec(t))) { var cc = m2[1].split(',').map(function (x) { return String.fromCharCode(Number(x)); }).join(''); if (printable(cc)) add('character codes', cc); }
    var staged = null; if (Lure) { try { staged = Lure.decodeStaged(t.slice(0, 200000)); } catch (_) { staged = null; } }
    if (staged) { (staged.urls || []).forEach(function (u) { if (!seen['url|' + u]) add('address without a scheme, or built from pieces', u); }); (staged.deobfuscated || []).forEach(function (p) { add('hidden layer (' + p.method + ')', p.text); }); (staged.base64_decoded || []).forEach(function (b) { add('base64', b); }); }
    return (scriptAnalysisCache[url] = { signs: signs, strings: strings });
  }
  /** The inline <script> blocks of a document, with the lines each one spans in the page as served. */
  var inlineBlockCache = {};
  function inlineBlocks(url, html) {
    if (inlineBlockCache[url]) return inlineBlockCache[url];
    var out = []; var re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi; var m; var n = 0; var text = String(html || ''); var lineAt = 1; var pos = 0;
    var lineOf = function (index) { for (; pos < index; pos++) if (text.charCodeAt(pos) === 10) lineAt++; return lineAt; };
    while ((m = re.exec(text)) && n < 400) {
      n++; var attrs = m[1] || ''; var srcAttr = (attrs.match(/\bsrc\s*=\s*["']?([^"'\s>]+)/i) || [])[1] || ''; var type = (attrs.match(/\btype\s*=\s*["']?([^"'\s>]+)/i) || [])[1] || '';
      var start = lineOf(m.index); var end = lineOf(m.index + m[0].length); var body = String(m[2]).trim();
      out.push({ n: n, line: start, end_line: end, src: srcAttr, type: type, size: body.length, code: Boolean(body) && !srcAttr && !/json|template|html/i.test(type) });
    }
    return (inlineBlockCache[url] = out);
  }
  function isDocumentRequest(r) { return /^document$/i.test(r.resource_type || '') || /html/i.test(r.mime_type || ''); }
  function hasInlineCode(r) { if (!isDocumentRequest(r)) return false; var id = reqParts(r).bodyId; var text = id ? bodyTextCached(id) : null; return Boolean(text) && inlineBlocks(r.url, text).some(function (b) { return b.code; }); }
  /** When the recorder saw a script act. A page cannot be asked when a script started without attaching a debugger, which bot gates detect; arrival and first observed action bracket it. */
  function scriptTiming(url) {
    var r = requestByUrl(url); var did = scriptList().filter(function (s) { return s.url === url; })[0]; var arrived = null;
    if (r) (r.event_indexes || []).forEach(function (i) { var e = events[i]; if (e && arrived === null && (e.type === 'network-response' || e.type === 'network-complete')) arrived = e._ms; });
    var first = null; var last = null; var firstIndex = null;
    if (did) did.event_indices.forEach(function (i) { var ms = events[i]._ms; if (first === null || ms < first) { first = ms; firstIndex = i; } if (last === null || ms > last) last = ms; });
    return { requested: r ? r.started_ms : null, arrived: arrived, first: first, last: last, first_index: firstIndex, count: did ? did.event_indices.length : 0 };
  }
  /** Events that show a capability the reader found in the source actually running. */
  var SIGN_EVENTS = {
    'writes the clipboard': function (e) { return /^clipboard/.test(e.type) && e.phase !== 'result'; },
    'network request': function (e) { return e.type === 'network-request'; },
    'reads a blockchain': function (e) { return e.type === 'network-request' && typeof e.post_data === 'string' && /"eth_(call|getStorageAt|getCode)"/.test(e.post_data); },
    'redirects the page': function (e) { var n = e.hook_event_name || ''; return /navigat|location|popup|window-open/.test(e.type) || /navigat|location|window-open/.test(n); },
    'opens a socket': function (e) { return /websocket|eventsource/i.test(e.type); },
    'stores data': function (e) { return /storage|cookie/.test(e.type) || /storage/.test(e.hook_event_name || ''); }
  };
  function signSeen(label, indices) { var test = SIGN_EVENTS[label]; if (!test) return null; var hits = []; (indices || []).forEach(function (i) { if (test(events[i])) hits.push(i); }); hits.sort(function (a, b) { return events[a]._ms - events[b]._ms; }); return hits; }
  function timingLine(url, inline) {
    var t = scriptTiming(url); var bits = [];
    if (t.arrived !== null) bits.push(h('span', null, 'arrived ', h('b', { class: 'mono' }, rel(t.arrived)), ' ', h('span', { class: 'note' }, utc(t.arrived))));
    else if (t.requested !== null) bits.push(h('span', null, 'requested ', h('b', { class: 'mono' }, rel(t.requested)), ' ', h('span', { class: 'note' }, utc(t.requested))));
    if (t.first !== null) { bits.push(h('button', { class: 'linkish', title: 'Go to that moment', onclick: function () { select(t.first_index, { seek: true, scroll: true }); } }, 'first seen acting ', h('b', { class: 'mono' }, rel(t.first)))); if (t.last !== t.first) bits.push(h('span', null, 'last ', h('b', { class: 'mono' }, rel(t.last)))); }
    else bits.push(h('span', { class: 'note' }, 'not seen acting'));
    return h('div', { class: 'when' }, h('div', { class: 'when-row' }, h('span', { class: 'when-k' }, 'When it ran'), bits),
      h('p', { class: 'note' }, inline ? 'Code written into a page runs as the browser reads the page, so it started at arrival or just after. Each thing it was seen doing has its own time below.' : 'A script runs once it has arrived. Each thing it was seen doing has its own time below.'));
  }
  function signRows(an, sc, did) {
    var ul = h('div', { class: 'rel-list' });
    an.signs.forEach(function (s) {
      var seen = signSeen(s.label, did ? did.event_indices : []);
      var when = seen === null ? h('span', { class: 'dt' }, 'in the code')
        : seen.length ? h('button', { class: 'btn sm seen', title: 'Go to the first time the recorder saw this happen', onclick: function () { select(seen[0], { seek: true, scroll: true }); } }, 'seen ' + rel(events[seen[0]]._ms) + (seen.length > 1 ? ' and ' + (seen.length - 1) + ' more' : ''))
          : h('span', { class: 'dt' }, 'not seen running');
      ul.appendChild(h('div', { class: 'rel-item sign' }, h('button', { class: 'ty linkish', title: 'Find in the source', onclick: function () { sc.query = String(s.sample).replace(/\s+/g, ' ').slice(0, 40); sc.tab = 'formatted'; renderInspector(); } }, s.label + '  ×' + s.count), when));
    });
    return ul;
  }
  /** A page's own code, block by block: where each sits in the page, and what the recorder saw each one do, by call-stack line. */
  function blocksSection(url, text, did) {
    var blocks = inlineBlocks(url, text); var byBlock = {}; var outside = [];
    (did ? did.event_indices : []).forEach(function (i) { var o = M.eventOrigin(model, events, events[i]); var line = o && o.script_url === url ? o.line : 0; var hit = null; blocks.forEach(function (b) { if (!hit && b.code && line >= b.line && line <= b.end_line) hit = b; }); if (hit) (byBlock[hit.n] = byBlock[hit.n] || []).push(i); else outside.push(i); });
    var sec = h('div', { class: 'sec' }, h('h4', null, 'Code written into this page'), h('p', { class: 'note' }, 'This page carries its code inside the HTML, with no separate file. Each block is listed with the lines it spans in the page as served, and what the recorder saw it do, matched by the line in the call stack.'));
    blocks.forEach(function (b) {
      var mine = (byBlock[b.n] || []).slice().sort(function (x, y) { return events[x]._ms - events[y]._ms; }); var ext = '';
      if (b.src) { try { ext = new URL(b.src, url).href; } catch (_) { ext = b.src; } }
      var head = 'Script ' + b.n + ' · ' + (b.line === b.end_line ? 'line ' + b.line : 'lines ' + b.line + '–' + b.end_line) + (b.src ? ' · separate file' : ' · ' + b.size.toLocaleString() + ' characters' + (b.code ? '' : b.size ? ' · data, not code' + (b.type ? ' (' + b.type + ')' : '') : ' · empty'));
      var acts = h('div', { class: 'value-actions' });
      if (b.src) { if (requestByUrl(ext)) acts.appendChild(h('button', { class: 'btn sm', onclick: function () { openScript(ext); } }, 'Read that file')); }
      else if (b.size) acts.appendChild(h('button', { class: 'btn sm', onclick: function () { openScript(url, { line: b.line }); } }, 'Read from line ' + b.line));
      var rows = h('div', { class: 'rel-list' }); mine.slice(0, 80).forEach(function (i) { rows.appendChild(relItem(i)); });
      sec.appendChild(h('div', { class: 'block', 'data-active': mine.length ? 'true' : 'false' }, h('div', { class: 'block-head' }, h('b', null, head)),
        b.src ? h('p', { class: 'mono small' }, ext) : null,
        h('p', { class: 'note' }, b.src ? 'Loaded from its own address; see it in the Scripts list.' : !b.code ? 'Nothing here runs.' : mine.length ? 'Seen acting ' + mine.length + ' time' + (mine.length === 1 ? '' : 's') + ', first at ' + rel(events[mine[0]]._ms) + ' (' + utc(events[mine[0]]._ms) + ').' : 'Not seen acting. It may still have run: only requests and watched calls are timed.'),
        acts, mine.length ? rows : null));
    });
    if (outside.length) { var orows = h('div', { class: 'rel-list' }); outside.slice(0, 80).forEach(function (i) { orows.appendChild(relItem(i)); }); sec.appendChild(h('div', { class: 'block' }, h('div', { class: 'block-head' }, h('b', null, 'Outside a script block')), h('p', { class: 'note' }, 'Started by the page itself, for example by the HTML parser loading a resource, or by a handler written on an element such as onclick.'), orows)); }
    return sec;
  }
  var beautyCache = {};
  /** The code written into a page: each inline <script> block, formatted, with where it sits; external scripts are named so they can be opened. */
  function inlineScripts(html) { var out = []; var re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi; var m; var n = 0; while ((m = re.exec(html)) && n < 400) { n++; var attrs = m[1] || ''; var srcAttr = (attrs.match(/\bsrc\s*=\s*["']?([^"'\s>]+)/i) || [])[1]; var line = html.slice(0, m.index).split('\n').length; if (srcAttr) { out.push('/* script ' + n + ' (line ' + line + '): external, ' + srcAttr + ' */'); continue; } var body = String(m[2]).trim(); if (!body) continue; var type = (attrs.match(/\btype\s*=\s*["']?([^"'\s>]+)/i) || [])[1] || ''; out.push('/* script ' + n + ' (line ' + line + ')' + (type ? ', type ' + type : '') + ', ' + body.length.toLocaleString() + ' characters */\n' + (/json|template|html/i.test(type) ? body : beautifyJs(body))); } return out.length ? out.join('\n\n') : '/* this page has no inline script; see As served for the document */'; }
  function renderScriptReader() {
    clear(inspEl); var sc = state.script; var src = scriptSource(sc.url); var r = src.request;
    var did = scriptList().filter(function (s) { return s.url === sc.url; })[0];
    inspEl.appendChild(h('div', { class: 'sec http-head' },
      h('div', { class: 'http-line mono' }, h('b', null, src.inline ? 'Page' : 'Script'), ' ', h('span', { class: 'http-url' }, sc.url)),
      h('div', { class: 'http-status' }, h('span', { class: 'note' }, [r ? 'loaded ' + rel(r.started_ms) : 'load not observed', src.artifact ? bytes(src.artifact.size) : '', src.artifact ? 'sha256 ' + String(src.artifact.sha256 || '').slice(0, 16) + '…' : '', did ? did.event_indices.length + ' attributed events' : 'no attributed events'].filter(Boolean).join(' · '))),
      timingLine(sc.url, src.inline),
      h('div', { class: 'value-actions' }, h('button', { class: 'btn sm', onclick: function () { copyText(sc.url); } }, 'Copy URL'), src.text !== null && src.text !== undefined ? h('button', { class: 'btn sm', onclick: function () { copyText(src.text); } }, 'Copy source') : null, src.text !== null && src.text !== undefined ? h('button', { class: 'btn sm', onclick: function () { downloadText(((src.artifact && src.artifact.name) || 'script') + '.txt', src.text, 'text/plain'); } }, 'Save as .txt') : null, r ? h('button', { class: 'btn sm', onclick: function () { state.view = 'network'; state.selected = r.event_indexes[0]; render(); } }, 'Open the request') : null, h('button', { class: 'btn sm ghost', onclick: function () { sc.url = null; renderInspector(); } }, 'Close'))));
    if (src.text === null || src.text === undefined) { inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Source'), h('p', { class: 'note' }, src.artifact ? 'This source is not embedded in the viewer (' + bytes(src.artifact.size) + '; text up to 256 KiB each is embedded). The exact bytes are saved in the case:' : 'The body of this script was not captured.'), src.artifact && r ? artifactLink(reqParts(r).bodyId) : null)); return; }
    var an = analyseScript(sc.url, src.text);
    var tabs = [['formatted', 'Formatted'], ['raw', 'As served'], ['signs', 'What it does ' + an.signs.length], ['strings', 'Strings ' + an.strings.length], ['events', 'Events ' + (did ? did.event_indices.length : 0)]];
    if (src.inline) tabs.splice(2, 0, ['blocks', 'Code blocks ' + inlineBlocks(sc.url, src.text).filter(function (b) { return b.code; }).length]);
    inspEl.appendChild(h('div', { class: 'http-tabs', role: 'tablist' }, tabs.map(function (t) { return h('button', { role: 'tab', 'aria-selected': sc.tab === t[0] ? 'true' : 'false', onclick: function () { sc.tab = t[0]; renderInspector(); } }, t[1]); })));
    if (sc.tab === 'formatted' || sc.tab === 'raw') {
      var find = h('input', { type: 'search', class: 'reader-find', placeholder: 'Find in this script…', value: sc.query, 'aria-label': 'Find in this script' });
      var deb = null; find.addEventListener('input', function () { clearTimeout(deb); deb = setTimeout(function () { sc.query = find.value; var pos = find.selectionStart; renderInspector(); var f2 = inspEl.querySelector('.reader-find'); if (f2) { f2.focus(); try { f2.setSelectionRange(pos, pos); } catch (_) { } } }, 220); });
      var text = sc.tab === 'raw' ? src.text : (beautyCache[sc.url] || (beautyCache[sc.url] = src.inline ? inlineScripts(src.text) : beautifyJs(src.text)));
      var q = sc.query.trim().toLowerCase(); var hits = 0; if (q) { var low = text.toLowerCase(); var at = 0; while ((at = low.indexOf(q, at)) >= 0 && hits < 9999) { hits++; at += q.length; } }
      var shown = text.length > 400000 ? text.slice(0, 400000) : text;
      inspEl.appendChild(h('div', { class: 'sec value reader' }, h('div', { class: 'reader-bar' }, find, h('span', { class: 'note' }, q ? hits + ' match' + (hits === 1 ? '' : 'es') : text.split('\n').length.toLocaleString() + ' lines · ' + text.length.toLocaleString() + ' characters')), sc.tab === 'formatted' ? h('p', { class: 'note' }, src.inline ? 'The code written into this page: each inline script block, laid out for reading. The As served tab is the whole document, and the evidence.' : 'Laid out for reading: one statement per line. Strings and comments are untouched; the As served tab is the evidence.') : null, codeBlock(shown, q, sc.tab === 'raw' ? sc.line : 0), text.length > shown.length ? h('p', { class: 'note' }, 'First 400,000 characters shown; Save as .txt has all of it.') : null));
    } else if (sc.tab === 'blocks') {
      inspEl.appendChild(blocksSection(sc.url, src.text, did));
    } else if (sc.tab === 'signs') {
      var sec = h('div', { class: 'sec' }, h('h4', null, 'What the code does'), h('p', { class: 'note' }, 'Found by reading the source text. Where the recorder also saw it happen, the time is shown: click it to go to that moment. Click a name to find it in the code.'));
      if (!an.signs.length) sec.appendChild(h('p', { class: 'note' }, 'None of the behaviours the reader looks for.'));
      var ul = signRows(an, sc, did);
      sec.appendChild(ul); inspEl.appendChild(sec);
    } else if (sc.tab === 'strings') {
      var sec2 = h('div', { class: 'sec' }, h('h4', null, 'Strings and decoded layers'), h('p', { class: 'note' }, 'Addresses in the clear, and text recovered from base64, escape sequences, character codes and the hiding tricks staged commands use. Decoded here by reading, never by running the script.'));
      if (!an.strings.length) sec2.appendChild(h('p', { class: 'note' }, 'Nothing recovered.'));
      var groups = {}; an.strings.forEach(function (x) { (groups[x.kind] = groups[x.kind] || []).push(x); });
      Object.keys(groups).forEach(function (kind) { var list = groups[kind]; var body = h('div', { class: 'strings' }); list.slice(0, 120).forEach(function (x) { body.appendChild(h('div', { class: 'string-row' }, h('pre', { class: 'mono' }, x.value), h('button', { class: 'btn sm ghost', onclick: function () { copyText(x.value); } }, 'Copy'))); }); sec2.appendChild(h('details', { open: list.length <= 12 || /reaches|hidden/.test(kind) ? 'open' : null }, h('summary', null, kind + ' (' + list.length + ')'), body)); });
      inspEl.appendChild(sec2);
    } else {
      var list2 = h('div', { class: 'rel-list' }); (did ? did.event_indices : []).slice(0, 200).forEach(function (i) { list2.appendChild(relItem(i)); });
      inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'What the recorder saw this script do'), did ? list2 : h('p', { class: 'note' }, 'No request or watched API call was attributed to this script.')));
    }
  }
  /** Source with line numbers. A given line is scrolled to and marked; with a search term, the first match is scrolled to. */
  function codeBlock(text, q, line) {
    var LINE = 18; var count = 1; for (var k = 0; k < text.length; k++) if (text.charCodeAt(k) === 10) count++;
    var nums = new Array(count); for (var n = 0; n < count; n++) nums[n] = n + 1;
    var pre = markedPre(text, q); pre.classList.add('code');
    var wrap = h('div', { class: 'code-wrap', tabindex: '0' }, h('pre', { class: 'code-gutter', 'aria-hidden': 'true' }, nums.join('\n')), pre);
    if (line && line <= count) wrap.appendChild(h('div', { class: 'code-line-mark', style: { top: (10 + (line - 1) * LINE) + 'px' } }));
    requestAnimationFrame(function () { try { if (line && line <= count) wrap.scrollTop = Math.max(0, (line - 1) * LINE - 80); else if (q) { var first = pre.querySelector('mark'); if (first) wrap.scrollTop = Math.max(0, first.offsetTop - 80); } } catch (_) { } });
    return wrap;
  }
  function openScript(url, at) { state.script.url = url; state.script.tab = at && at.line ? 'raw' : 'formatted'; state.script.line = at && at.line ? at.line : 0; state.script.query = ''; if (state.view !== 'scripts') { state.view = 'scripts'; render(); } else renderInspector(); }

  var NO_INSPECTOR = { overview: true, health: true, manifest: true, exports: true };
  // ---------- pane divider: drag to resize the inspector, double-click to reset; remembered per kind of view ----------
  var splitEl = h('div', { class: 'splitter', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Resize the inspector', tabindex: '0', title: 'Drag to resize · double-click to reset' });
  function paneKind() { return state.view === 'network' || state.view === 'scripts' ? 'wide' : 'normal'; }
  function applyPaneWidth() { var w = null; try { w = localStorage.getItem('fwr-insp-w:' + paneKind()); } catch (_) { w = null; } if (w && /^\d+$/.test(w)) root.style.setProperty('--insp-w', Math.max(300, Math.min(Math.round(window.innerWidth * 0.72), Number(w))) + 'px'); else root.style.removeProperty('--insp-w'); }
  (function () {
    var dragging = false;
    var setW = function (px) { var w = Math.max(300, Math.min(Math.round(window.innerWidth * 0.72), Math.round(px))); root.style.setProperty('--insp-w', w + 'px'); try { localStorage.setItem('fwr-insp-w:' + paneKind(), String(w)); } catch (_) { } };
    splitEl.addEventListener('pointerdown', function (ev) { dragging = true; splitEl.setPointerCapture(ev.pointerId); document.body.classList.add('resizing'); ev.preventDefault(); });
    splitEl.addEventListener('pointermove', function (ev) { if (dragging) setW(window.innerWidth - ev.clientX - 3); });
    var end = function (ev) { if (!dragging) return; dragging = false; try { splitEl.releasePointerCapture(ev.pointerId); } catch (_) { } document.body.classList.remove('resizing'); if (heat) { heat.compute(); heat.draw(); } };
    splitEl.addEventListener('pointerup', end); splitEl.addEventListener('pointercancel', end);
    splitEl.addEventListener('dblclick', function () { try { localStorage.removeItem('fwr-insp-w:' + paneKind()); } catch (_) { } root.style.removeProperty('--insp-w'); });
    splitEl.addEventListener('keydown', function (ev) { if (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight') return; ev.preventDefault(); setW(inspEl.getBoundingClientRect().width + (ev.key === 'ArrowLeft' ? 32 : -32)); });
  })();

  // ---------- HTTP columns: show what fits, choose the rest ----------
  var HTTP_COLS = [['status', 'Status', true], ['type', 'Type', true], ['size', 'Size', true], ['sent', 'Sent', false], ['time', 'Time', true], ['mime', 'MIME', false], ['remote', 'Remote', false], ['server', 'Server', false], ['modified', 'Last modified', false], ['body', 'Body', false], ['tab', 'Tab', false], ['bar', 'Timeline', false]];
  function httpCols() { var saved = null; try { saved = JSON.parse(layoutPref('fwr-http-cols', null) || 'null'); } catch (_) { saved = null; } var on = {}; HTTP_COLS.forEach(function (c) { on[c[0]] = saved && typeof saved[c[0]] === 'boolean' ? saved[c[0]] : c[2]; }); return on; }
  function setHttpCol(id, value) { var on = httpCols(); on[id] = value; setLayoutPref('fwr-http-cols', JSON.stringify(on)); }

  // ---------- HTTP workbench: search every request and body, read raw requests and responses ----------
  state.http = { query: '', kind: 'all', host: '', method: '', status: '', errorsOnly: false, stats: false, statSort: 'requests', tab: 'response', pretty: true };
  function reqBytes(r) { var p = reqParts(r); var a = p.bodyId ? artifactsById[p.bodyId] : null; return a ? a.size : (p.complete && p.complete.encoded_data_length ? p.complete.encoded_data_length : 0); }
  /** Bytes the page sent in the request body (form posts, uploads, API calls). Headers are not counted. */
  function reqSent(r) { var p = reqParts(r); var q = p.request; if (!q) return 0; if (typeof q.post_data_base64 === 'string') { var b = q.post_data_base64.replace(/\s+/g, ''); return Math.floor(b.length * 3 / 4) - (/==$/.test(b) ? 2 : /=$/.test(b) ? 1 : 0); } if (typeof q.post_data === 'string') { try { return new Blob([q.post_data]).size; } catch (_) { return q.post_data.length; } } return Number(q.post_data_length || q.upload_body_bytes || 0) || 0; }
  function reqStatusClass(r) { return r.failed ? 'failed' : r.status ? Math.floor(Number(r.status) / 100) + 'xx' : 'none'; }
  // ---------- What changed between two versions of a page ----------
  // Read when the viewer was built (lib/page-changes.js), from the case's files, so a page of any size is compared: the differences of each
  // DOM snapshot from the snapshot before it of the same address on its tab, and from the HTML served for that address.
  var pageChangesData = window.CASE_PAGE_CHANGES || {};
  function versionLabel(x) { var t = Date.parse(x.created_utc || ''); var off = isFinite(t) && artifacts.length ? ' · ' + rel(t) : ''; return (x.kind === 'dom' ? 'snapshot ' + (x.reason || '') : 'served HTML') + off + ' · ' + short(x.kind === 'dom' ? x.page_url || '' : x.source_url || '', 70); }
  function showChanges(into, a) {
    clear(into); var list = (pageChangesData[a.artifact_id] || []).filter(function (x) { return artifactsById[x.base]; }); var box = h('div', { class: 'page-changes' }); into.appendChild(box);
    box.appendChild(h('div', { class: 'page-changes-head' }, h('strong', null, 'Changes in ' + versionLabel(a)), ' ', h('button', { class: 'btn sm', onclick: function () { clear(into); } }, 'Close')));
    if (!list.length) { box.appendChild(h('p', { class: 'note' }, 'There is no earlier version of this address on this tab to compare with (an earlier snapshot, or the HTML it was served).')); return; }
    var sel = h('select', { class: 'page-changes-base', 'aria-label': 'Compared with' }); list.forEach(function (x, k) { var o = h('option', { value: String(k) }, versionLabel(artifactsById[x.base])); sel.appendChild(o); });
    box.appendChild(h('label', { class: 'page-changes-pick' }, 'Compared with ', sel)); var out = h('div'); box.appendChild(out);
    var draw = function () { clear(out); var x = list[Number(sel.value) || 0]; if (x.omitted) { out.appendChild(h('p', { class: 'note' }, 'Not compared: ' + x.omitted + '.')); return; } var rows = x.rows || []; if (!rows.length) { out.appendChild(h('p', { class: 'note' }, 'No difference in text or elements.')); return; } var t = x.totals || {};
      out.appendChild(h('p', { class: 'note' }, (t.text_appeared || 0) + ' pieces of text appeared and ' + (t.text_went || 0) + ' went away; ' + (t.elements_added || 0) + ' elements were added and ' + (t.elements_removed || 0) + ' removed' + (x.rows_total > rows.length ? ' (the first ' + rows.length + ' of ' + x.rows_total + ' differences are listed)' : '') + '. Read from the two versions as kept in the case, with no script run; text as written, elements by tag, id and first class; a shadow root kept in a snapshot is read as part of its host.'));
      out.appendChild(fqTable(rows, [['Change', function (r) { return r.change; }], ['Kind', function (r) { return r.kind; }], ['What', function (r) { return h('span', { class: r.kind === 'text' ? '' : 'mono' }, r.what); }], ['Times', function (r) { return String(r.n); }, 'num']], null, { empty: h('p', { class: 'note' }, 'No difference.'), wrapClass: 'table-wrap', wrapStyle: { flex: 'none', maxHeight: '48vh' } })); };
    sel.addEventListener('change', draw); draw(); into.scrollIntoView({ behavior: 'smooth' });
  }

  var bodyTextCache = {}; function bodyTextCached(id) { if (!id) return null; if (!(id in bodyTextCache)) bodyTextCache[id] = bodyText(id); return bodyTextCache[id]; }
  var reqPartsCache = {};
  /** The events that make up one request: the request as sent, the response, cookies, body. A redirected request keeps its last hop here and every hop in Events. */
  function reqParts(r) {
    if (reqPartsCache[r.key]) return reqPartsCache[r.key];
    var p = { request: null, response: null, sent: null, set: null, complete: null, failed: null, bodyId: null, hops: 0 };
    r.event_indexes.forEach(function (i) { var e = events[i]; if (e.type === 'network-request') { p.request = e; p.hops += 1; } else if (e.type === 'network-response') p.response = e; else if (e.type === 'network-request-cookies') p.sent = e; else if (e.type === 'network-response-cookies') p.set = e; else if (e.type === 'network-complete') p.complete = e; else if (e.type === 'network-failed') p.failed = e; else if (e.type === 'response-body-captured' && e.artifact_id) p.bodyId = e.artifact_id; else if (e.type === 'response-body-partial' && e.artifact_id) p.partial = e; else if (e.type === 'network-open-at-finish') p.openAtFinish = e; else if (e.type === 'network-body-decoded') (p.decodedParts = p.decodedParts || []).push(e); });
    return (reqPartsCache[r.key] = p);
  }
  function reqKind(r) { var t = String(r.resource_type || '').toLowerCase(); return t === 'document' ? 'doc' : (t === 'xhr' || t === 'fetch' || t === 'eventsource' || t === 'ping') ? 'xhr' : t === 'script' ? 'js' : t === 'stylesheet' ? 'css' : t === 'image' ? 'img' : t === 'font' ? 'font' : t === 'media' ? 'media' : 'other'; }
  var HTTP_KINDS = [['all', 'All'], ['doc', 'Doc'], ['xhr', 'XHR'], ['js', 'JS'], ['css', 'CSS'], ['img', 'Img'], ['font', 'Font'], ['media', 'Media'], ['other', 'Other']];
  function headerText(hdrs) { if (!hdrs || typeof hdrs !== 'object' || hdrs._truncated) return ''; return Object.keys(hdrs).map(function (k) { return k + ': ' + hdrs[k]; }).join('\n'); }
  function reqPath(url) { try { var u = new URL(url); return (u.pathname || '/') + u.search; } catch (_) { return url || '/'; } }
  function reqHost(url) { try { return new URL(url).host; } catch (_) { return ''; } }
  function rawRequest(r, p) { var e = p.request || {}; var hdrs = e.request_headers || {}; var hasHost = Object.keys(hdrs).some(function (k) { return k.toLowerCase() === 'host' || k.charAt(0) === ':'; }); return (r.method || 'GET') + ' ' + reqPath(r.url) + ' ' + protoLabel(p) + '\n' + (hasHost ? '' : 'Host: ' + reqHost(r.url) + '\n') + headerText(hdrs) + (p.sent && p.sent.extra_headers ? '\n' + headerText(p.sent.extra_headers) : ''); }
  function rawResponse(r, p) { var e = p.response; if (!e) return ''; return protoLabel(p) + ' ' + (e.status || '') + (e.status_text ? ' ' + e.status_text : '') + '\n' + headerText(e.response_headers); }
  function protoLabel(p) { var pr = String((p.response && p.response.protocol) || '').toLowerCase(); return pr === 'h2' ? 'HTTP/2' : pr === 'h3' ? 'HTTP/3' : /^http\/1\.0/.test(pr) ? 'HTTP/1.0' : 'HTTP/1.1'; }
  function curlFor(r, p) { var e = p.request || {}; var q = function (s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }; var out = ['curl ' + q(r.url)]; if (r.method && r.method !== 'GET') out.push('-X ' + q(r.method)); var hdrs = e.request_headers || {}; Object.keys(hdrs).forEach(function (k) { if (k.charAt(0) !== ':') out.push('-H ' + q(k + ': ' + hdrs[k])); }); if (typeof e.post_data === 'string' && e.post_data) out.push('--data-raw ' + q(e.post_data)); return out.join(' \\\n  '); }
  /** Where a search term occurs in a request: url, request headers, request body, response headers, response body. */
  function reqFound(r, q) {
    if (!q) return [];
    var p = reqParts(r); var where = []; var has = function (s) { return s && String(s).toLowerCase().indexOf(q) >= 0; };
    if (has(r.url) || has(r.method) || has(String(r.status || ''))) where.push('url');
    if (has(headerText(p.request && p.request.request_headers))) where.push('request headers');
    if (has(p.request && p.request.post_data)) where.push('request body');
    if (has(headerText(p.response && p.response.response_headers)) || has(r.mime_type) || has(r.remote_ip)) where.push('response headers');
    if (p.bodyId && has(bodyTextCached(p.bodyId))) where.push('response body');
    if (!p.bodyId && p.partial && has(bodyTextCached(p.partial.artifact_id))) where.push('response body (partial)');
    return where;
  }
  // The HTTP view on the shared filter model. Its columns as filter fields; a bare word keeps the deep search (URLs,
  // headers, request bodies and the response bodies this viewer holds), and "Found in" says where each word was found.
  var HTTP_FQ = [
    { id: 'start', label: 'Start', firstDir: 'asc', text: function (r) { return rel(r.started_ms); }, num: function (r) { return r.started_ms - model.start_ms; } },
    { id: 'method', label: 'Method', text: function (r) { return String(r.method || '').toUpperCase(); } },
    { id: 'host', label: 'Host', text: function (r) { return reqHost(r.url); }, aliases: ['domain'] },
    { id: 'path', label: 'Path', text: function (r) { return reqPath(r.url); } },
    { id: 'url', label: 'URL', text: function (r) { return r.url || ''; }, aliases: ['request'] },
    { id: 'status', label: 'Status', text: function (r) { return r.failed ? 'failed' : String(r.status || ''); }, num: function (r) { return r.status ? Number(r.status) : null; }, aliases: ['code'] },
    { id: 'type', label: 'Type', text: function (r) { return r.resource_type || ''; } },
    { id: 'size', label: 'Size', text: function (r) { var n = httpSize(r); return n === null ? '' : bytes(n); }, num: function (r) { return httpSize(r); } },
    { id: 'sent', label: 'Sent', text: function (r) { var n = reqSent(r); return n ? bytes(n) : ''; }, num: function (r) { return reqSent(r) || null; } },
    { id: 'time', label: 'Time', text: function (r) { return Math.max(0, Math.round(r.ended_ms - r.started_ms)) + ' ms'; }, num: function (r) { return Math.max(0, Math.round(r.ended_ms - r.started_ms)); }, aliases: ['duration'] },
    { id: 'mime', label: 'MIME', text: function (r) { return r.mime_type || ''; } },
    { id: 'remote', label: 'Remote', text: function (r) { return r.remote_ip || ''; }, aliases: ['ip'] },
    { id: 'server', label: 'Server', text: function (r) { return responseHeaderOf(r, 'server'); } },
    { id: 'modified', label: 'Last modified', text: function (r) { return responseHeaderOf(r, 'last-modified'); } },
    { id: 'tab', label: 'Tab', text: function (r) { return tabLabel(r.tab_id); } }
  ];
  function httpSize(r) { var p = reqParts(r); var a = p.bodyId ? artifactsById[p.bodyId] : null; return a && a.size !== undefined ? Number(a.size) : (p.complete && p.complete.encoded_data_length ? Number(p.complete.encoded_data_length) : null); }
  function httpWords(q) { return fqParse(q).filter(function (c) { return !c.neg && (c.op === 'word' || !fqColumn(HTTP_FQ, c.field)); }).map(function (c) { return (c.op === 'word' ? c.values[0] : c.raw).toLowerCase(); }); }
  /** The term the inspector marks in bodies and headers: the first plain word of the HTTP filter. */
  function httpOnlyHost() { var c = fqParse(state.http.query).filter(function (x) { return x.field === 'host' && x.op === 'eq' && !x.neg; })[0]; return c && c.values.length === 1 ? c.values[0] : ''; }
  function httpMarkTerm() { return httpWords(state.http.query)[0] || ''; }
  function httpFiltered() {
    var f = state.http;
    var all = Object.keys(model.requests).map(function (k) { return model.requests[k]; }).sort(function (a, b) { return a.started_ms - b.started_ms; });
    var pre = all.filter(function (r) { if (f.kind !== 'all' && reqKind(r) !== f.kind) return false; if (f.errorsOnly && !(r.failed || Number(r.status) >= 400)) return false; return true; });
    var deep = function (r, w) { return reqFound(r, w).length > 0; };
    var rows = fqApply(pre, HTTP_FQ, f.query, deep); var st = fqState('http'); rows = fqSort(rows, st.sort ? fqColumn(HTTP_FQ, st.sort) : null, st.dir);
    var words = httpWords(f.query);
    var out = rows.map(function (r) { var found = []; words.forEach(function (w) { reqFound(r, w).forEach(function (x) { if (found.indexOf(x) < 0) found.push(x); }); }); return { r: r, found: found }; });
    return { rows: out, total: all.length, all: all, pre: pre, deep: deep };
  }
  function requestOfSelected() { if (state.selected === null) return null; var e = events[state.selected]; if (!e || !e.request_id) return null; return model.requests[(e.tab_id || '') + '|' + (e.target_session_id || '') + '|' + (e.request_id || '')] || null; }
  /** Text with every occurrence of the search term marked; the first one is scrolled into view. */
  function markedPre(text, q) {
    var pre = h('pre', { class: 'value-pre http-body' }); var first = null;
    if (!q) { pre.textContent = text; return pre; }
    var low = text.toLowerCase(); var at = 0; var n = 0;
    while (n < 400) { var i = low.indexOf(q, at); if (i < 0) break; if (i > at) pre.appendChild(document.createTextNode(text.slice(at, i))); var m = h('mark', null, text.slice(i, i + q.length)); if (!first) first = m; pre.appendChild(m); at = i + q.length; n += 1; }
    pre.appendChild(document.createTextNode(text.slice(at)));
    if (first) requestAnimationFrame(function () { try { pre.scrollTop = Math.max(0, first.offsetTop - pre.offsetTop - 40); } catch (_) { } });
    return pre;
  }
  function paramTable(pairs) { var dl = h('dl', { class: 'kv params' }); pairs.forEach(function (kv) { dl.appendChild(h('dt', { class: 'mono' }, kv[0])); dl.appendChild(h('dd', { class: 'mono' }, kv[1])); }); return dl; }
  function parseParams(s) { var out = []; try { new URLSearchParams(s).forEach(function (v, k) { out.push([k, v]); }); } catch (_) { } return out; }
  /** One body: formatted when it is JSON or a form, raw on request, searchable, copy and save on hand. */
  function bodyPanel(title, text, opts) {
    opts = opts || {}; var q = httpMarkTerm();
    var isJson = false; var prettyText = text; if (/^\s*[[{]/.test(text)) { try { prettyText = JSON.stringify(JSON.parse(text), null, 2); isJson = true; } catch (_) { } }
    var form = !isJson && opts.form ? parseParams(text) : [];
    var sec = h('div', { class: 'sec value' }, h('h4', null, title));
    var showPretty = state.http.pretty && (isJson || form.length);
    sec.appendChild(h('p', { class: 'note' }, text.length.toLocaleString() + ' characters' + (opts.note ? ' · ' + opts.note : '') + (isJson ? ' · JSON' : form.length ? ' · form fields' : '')));
    if (showPretty && form.length) sec.appendChild(paramTable(form)); else sec.appendChild(markedPre(showPretty ? prettyText : text, q));
    var actions = h('div', { class: 'value-actions' });
    if (isJson || form.length) actions.appendChild(h('button', { class: 'btn sm', 'aria-pressed': state.http.pretty ? 'true' : 'false', onclick: function () { state.http.pretty = !state.http.pretty; renderInspector(); } }, state.http.pretty ? 'Show raw' : 'Show formatted'));
    actions.appendChild(h('button', { class: 'btn sm', onclick: function () { copyText(text); } }, 'Copy'));
    actions.appendChild(h('button', { class: 'btn sm', onclick: function () { downloadText((opts.filename || 'body') + '.txt', text, 'text/plain'); } }, 'Save as .txt'));
    sec.appendChild(actions); return sec;
  }
  // A binary request body (encrypted output, an image, a protocol buffer): the browser's text form of it is not its bytes, so the exact
  // bytes journaled beside it (post_data_base64) are shown as a hex dump, with the stored base64 and the text form one click away.
  function binaryBodyPanel(e) {
    var raw = frameBytes(e.post_data_base64) || new Uint8Array(0); var cut = Boolean(e.post_data_base64_truncated);
    var sec = h('div', { class: 'sec value' }, h('h4', null, 'Request body (binary)'));
    sec.appendChild(h('p', { class: 'note' }, raw.length.toLocaleString() + ' bytes' + (cut ? ', cut short in the journal' : '') + ' · the exact bytes sent, from ' + (e.post_data_base64_source || 'the journal') + ' · ' + (e.upload_body_status || 'captured')));
    sec.appendChild(h('pre', { class: 'hexp' }, hexDump(raw, 65536, ' more bytes not drawn; Copy base64 gives all of them')));
    sec.appendChild(h('details', { class: 'as-stored' }, h('summary', null, 'As stored in the journal (base64)'), h('pre', null, String(e.post_data_base64))));
    if (typeof e.post_data === 'string' && e.post_data) sec.appendChild(h('details', { class: 'as-stored' }, h('summary', null, 'The browser’s text form of this body (not its bytes)'), h('pre', null, short(e.post_data, 4000))));
    sec.appendChild(h('div', { class: 'value-actions' }, h('button', { class: 'btn sm', onclick: function () { copyText(String(e.post_data_base64)); } }, 'Copy base64')));
    return sec;
  }
  function rawPanel(title, text) { var q = httpMarkTerm(); return h('div', { class: 'sec value' }, h('h4', null, title), markedPre(text, q), h('div', { class: 'value-actions' }, h('button', { class: 'btn sm', onclick: function () { copyText(text); } }, 'Copy'))); }
  function renderRequestInspector(r) {
    clear(inspEl); var p = reqParts(r); var f = state.http; var res = p.response; var a = p.bodyId ? artifactsById[p.bodyId] : null;
    var size = a ? bytes(a.size) : (p.complete && p.complete.encoded_data_length ? bytes(p.complete.encoded_data_length) + ' on the wire' : '');
    var took = Math.max(0, Math.round(r.ended_ms - r.started_ms));
    inspEl.appendChild(h('div', { class: 'sec http-head' },
      h('div', { class: 'http-line mono' }, h('b', null, r.method || 'GET'), ' ', h('span', { class: 'http-url' }, r.url)),
      h('div', { class: 'http-status' }, r.failed ? h('span', { class: 'sev', 'data-w': 'fail' }, (p.failed && p.failed.error_text) || 'failed') : h('b', { class: 'mono', 'data-code': String(r.status || '').charAt(0) }, String(r.status || 'no response') + (res && res.status_text ? ' ' + res.status_text : '')), h('span', { class: 'note' }, [r.resource_type, r.mime_type, size, took + ' ms', r.remote_ip ? r.remote_ip + (r.address_space ? ' (' + r.address_space + ')' : '') : '', protoLabel(p), rel(r.started_ms), short(tabLabel(r.tab_id), 30)].filter(Boolean).join(' · '))),
      h('div', { class: 'value-actions' }, h('button', { class: 'btn sm', onclick: function () { copyText(r.url); } }, 'Copy URL'), h('button', { class: 'btn sm', title: 'The request as a curl command. For reading and for controlled replay in an isolated lab only.', onclick: function () { copyText(curlFor(r, p)); } }, 'Copy as cURL (sends a live request when run)'), h('button', { class: 'btn sm', onclick: function () { var i = (p.request && p.request._index) !== undefined ? p.request._index : r.event_indexes[0]; state.view = 'timeline'; render(); select(i, { seek: true, scroll: true }); } }, 'Show in timeline'), /^script$/i.test(r.resource_type || '') || /javascript/i.test(r.mime_type || '') ? h('button', { class: 'btn sm', onclick: function () { openScript(r.url); } }, 'Read as script') : null)));
    var tabs = [['request', 'Request'], ['response', 'Response'], ['cookies', 'Cookies'], ['cause', 'Initiator'], ['events', 'Events ' + r.event_indexes.length]];
    inspEl.appendChild(h('div', { class: 'http-tabs', role: 'tablist' }, tabs.map(function (t) { return h('button', { role: 'tab', 'aria-selected': f.tab === t[0] ? 'true' : 'false', onclick: function () { f.tab = t[0]; renderInspector(); } }, t[1]); })));
    if (f.tab === 'request') {
      inspEl.appendChild(rawPanel('Request as sent', rawRequest(r, p)));
      var search = ''; try { search = new URL(r.url).search; } catch (_) { }
      var qp = search ? parseParams(search) : []; if (qp.length) inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Query string (' + qp.length + ')'), paramTable(qp)));
      var e = p.request || {};
      if (typeof e.post_data_base64 === 'string' && e.post_data_base64) inspEl.appendChild(binaryBodyPanel(e));
      else if (typeof e.post_data === 'string' && e.post_data) inspEl.appendChild(bodyPanel('Request body', e.post_data, { form: /x-www-form-urlencoded/i.test(headerText(e.request_headers)), filename: 'request-' + r.request_id, note: (e.upload_body_status || 'captured') + (e.post_data_truncated ? ' · truncated' : '') }));
      else inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Request body'), h('p', { class: 'note' }, e.has_post_data ? 'A body was sent but not captured (' + (e.upload_body_status || 'unknown') + ').' : 'No body.')));
      (p.decodedParts || []).forEach(function (dz, k) {
        var at = dz.found_at === 'after text' ? ', after ' + dz.compressed_offset + ' bytes of text' : dz.found_at === 'base64 text' ? (dz.part === 'address' ? ', in the address' : ', base64 text in the body') : dz.found_at === 'latin-1 text in JSON strings' ? ', ' + dz.parts + ' JSON string' + (dz.parts === 1 ? '' : 's') + ' of bytes' : '';
        var title = (dz.decoded_strings ? 'Readable strings of the decoded ' : 'Decoded ') + (dz.found_at && dz.found_at !== 'whole body' ? 'part' : 'body') + ' (' + dz.format + at + ', derived)';
        var from = dz.bytes_source === 'post-data-entries' ? 'the exact bytes the browser reported' : dz.bytes_source === 'latin-1-text-in-json-strings' ? dz.parts + ' JSON string' + (dz.parts === 1 ? '' : 's') + ' of the body holding compressed bytes one per character (each decoded, its checksum passed; joined with line breaks)' : dz.bytes_source === 'base64-text-in-payload' ? 'text at character ' + dz.base64_offset + ' of the ' + (dz.part === 'address' ? 'query string' : 'body') + (dz.url_decoded_first ? ' (after URL-decoding it)' : '') : 'the body as single-byte text';
        var check = dz.checksum_verified === false ? (dz.format === 'lz-string' ? ' · LZ-string has no checksum: compressing this text again gives back exactly the characters sent; nothing more was checked' : ' · raw deflate has no checksum: these bytes inflate, to their last byte, to this text; nothing more was checked') : dz.bytes_source === 'body-text-as-bytes' || dz.bytes_source === 'base64-text-in-payload' ? ' (the ' + dz.format + ' checksum passed, so these were the bytes sent)' : '';
        inspEl.appendChild(dz.decoded && typeof dz.decoded_text === 'string' ? bodyPanel(title, dz.decoded_text, { filename: 'request-' + r.request_id + '-decoded' + (k ? '-' + (k + 1) : ''), note: 'decompressed by the recorder from ' + from + check + ', ' + bytes(dz.compressed_bytes) + ' → ' + bytes(dz.decoded_bytes) + (dz.decoded_strings ? ' · the decoded data is binary: these are its ' + dz.decoded_strings_count + ' runs of 3 or more readable characters, one per line' : '') + (dz.decoded_text_truncated ? ' · the journal keeps the first 1 MiB of text' : '') + '; the body above is what the browser reported' }) : h('div', { class: 'sec' }, h('h4', null, title), h('p', { class: 'note' }, dz.decoded ? 'Decompressed (' + bytes(dz.decoded_bytes) + '), but the content is not text.' : 'The body starts like ' + dz.format + ' data but did not decompress (' + (dz.decode_error || 'error') + ').')));
      });
      if (p.hops > 1) inspEl.appendChild(h('p', { class: 'note', style: { padding: '0 16px 10px' } }, 'This request was redirected ' + (p.hops - 1) + ' time' + (p.hops === 2 ? '' : 's') + '; the last hop is shown. Every hop is under Events.'));
    } else if (f.tab === 'response') {
      if (!res) inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Response'), h('p', { class: 'note' }, r.failed ? 'The request failed before a response: ' + ((p.failed && p.failed.error_text) || 'unknown error') + '.' : p.openAtFinish ? String(p.openAtFinish.note || 'The browser had reported no answer for this request when the recording finished.') : 'No response was observed before the case ended.')));
      else {
        inspEl.appendChild(rawPanel('Response headers', rawResponse(r, p)));
        var hi = M.interpretHeaders(res.response_headers, p.request && p.request.request_headers, { url: r.url }); if (hi.items.length) { var hdl = h('dl', { class: 'kv' }); hi.items.forEach(function (it) { hdl.appendChild(h('dt', null, it.label)); hdl.appendChild(h('dd', null, h('span', { class: 'mono' }, it.value), it.note ? h('div', { class: 'note' }, it.note) : null)); }); inspEl.appendChild(h('details', { class: 'sec' }, h('summary', null, 'What the headers say (' + hi.items.length + ')'), hdl)); }
        if (p.openAtFinish) inspEl.appendChild(h('p', { class: 'note', style: { padding: '0 16px 10px' } }, 'The transfer of this answer had not ended when the recording finished. The browser had reported ' + bytes(p.openAtFinish.bytes_received || 0) + ' of body by then.'));
        else if (p.failed && p.failed.response_started) inspEl.appendChild(h('p', { class: 'note', style: { padding: '0 16px 10px' } }, 'The request ended before the answer was complete (' + (p.failed.error_text || 'failed') + (p.failed.canceled ? ', canceled' : '') + '). The browser had reported ' + bytes(p.failed.bytes_received || 0) + ' of body by then.'));
        var text = bodyTextCached(p.bodyId);
        if (!p.bodyId && p.partial) { var pa = artifactsById[p.partial.artifact_id]; var ptext = bodyTextCached(p.partial.artifact_id); var pnote = 'Not the whole answer: the ' + bytes(p.partial.byte_length || (pa ? pa.size : 0)) + ' that had arrived when ' + (p.partial.transfer_state === 'aborted' ? 'the request ended' : 'the recording finished') + ' · sha256 ' + String(p.partial.sha256 || '').slice(0, 16) + '…';
          if (ptext !== null && ptext !== undefined) inspEl.appendChild(bodyPanel('Response body (partial)', ptext, { filename: (pa && pa.name) || 'response.partial', note: pnote })); else inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Response body (partial)'), h('p', { class: 'note' }, pnote), pa ? artifactLink(p.partial.artifact_id) : null)); }
        else if (text !== null && text !== undefined) inspEl.appendChild(bodyPanel('Response body', text, { filename: (a && a.name) || 'response', note: (a ? bytes(a.size) + ' · sha256 ' + String(a.sha256 || '').slice(0, 16) + '…' : '') }));
        else if (a && /^image\//i.test(a.mime || '') && !/svg/i.test(a.mime || '')) inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Response body (image)'), h('p', { class: 'note' }, bytes(a.size) + ' · ' + a.mime + ' · sha256 ' + String(a.sha256 || '').slice(0, 16) + '…'), h('img', { class: 'http-img', src: a.path, alt: 'Captured image response' })));
        else if (a) inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Response body'), h('p', { class: 'note' }, (a.size > 262144 ? 'Too large to show inline (' + bytes(a.size) + ')' : 'Binary or not embedded') + ' · ' + (a.mime || '') + ' · sha256 ' + String(a.sha256 || '').slice(0, 16) + '…'), artifactLink(p.bodyId)));
        else inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Response body'), h('p', { class: 'note' }, 'Not captured' + (r.body_status ? ' (' + r.body_status + ')' : '') + '.')));
      }
    } else if (f.tab === 'cookies') {
      var sent = (p.sent && p.sent.cookies) || []; var setLines = (p.set && p.set.set_cookie_lines) || [];
      inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Sent with the request (' + sent.length + ')'), sent.length ? h('div', { class: 'table-scroll' }, h('table', { class: 'table' }, h('thead', null, h('tr', null, ['Name', 'Domain', 'Path', 'Flags', 'Value'].map(function (c) { return h('th', null, c); }))), h('tbody', null, sent.map(function (c) { return h('tr', null, h('td', { class: 'mono' }, c.name), h('td', { class: 'mono' }, c.domain), h('td', { class: 'mono' }, c.path), h('td', null, [c.secure ? 'Secure' : '', c.http_only ? 'HttpOnly' : '', c.same_site || '', c.session ? 'session' : ''].filter(Boolean).join(' · ')), h('td', { class: 'note' }, c.value_length + ' chars' + ((c.blocked_reasons || []).length ? ' · blocked: ' + c.blocked_reasons.join(', ') : ''))); })))) : h('p', { class: 'note' }, 'None.')));
      inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Set by the response (' + setLines.length + ')'), setLines.length ? h('pre', { class: 'value-pre' }, setLines.map(function (l) { return typeof l === 'string' ? l : JSON.stringify(l); }).join('\n')) : h('p', { class: 'note' }, 'None.'), h('p', { class: 'note' }, 'Cookie values live only in the sealed cookies.json artifact; the journal keeps names, attributes and lengths.')));
    } else if (f.tab === 'cause') {
      inspEl.appendChild(originSection(p.request || events[r.event_indexes[0]]));
    } else {
      var list = h('div', { class: 'rel-list' }); r.event_indexes.forEach(function (i) { list.appendChild(relItem(i)); });
      inspEl.appendChild(h('div', { class: 'sec' }, h('h4', null, 'Every journal event of this request'), h('p', { class: 'note' }, 'Selecting one opens it in the Timeline with the recording.'), list));
    }
  }
  /** Per-domain statistics of the session's requests. A row filters the request list to that domain. */
  function domainStats(all, pick) {
    var f = state.http; var by = {};
    all.forEach(function (r) { var hst = reqHost(r.url) || '(no host)'; var d = by[hst] || (by[hst] = { host: hst, requests: 0, failed: 0, bytes: 0, sent: 0, posts: 0, kinds: {}, classes: {}, methods: {}, first: r.started_ms, last: r.started_ms, ips: {} }); d.requests += 1; if (r.failed) d.failed += 1; d.bytes += reqBytes(r); var out = reqSent(r); d.sent += out; if (out) d.posts += 1; var k = reqKind(r); d.kinds[k] = (d.kinds[k] || 0) + 1; var c = reqStatusClass(r); d.classes[c] = (d.classes[c] || 0) + 1; var m = String(r.method || '').toUpperCase(); if (m) d.methods[m] = (d.methods[m] || 0) + 1; if (r.started_ms < d.first) d.first = r.started_ms; if (r.started_ms > d.last) d.last = r.started_ms; if (r.remote_ip) d.ips[r.remote_ip] = true; });
    var rows = Object.keys(by).map(function (k) { return by[k]; }); var key = f.statSort; rows.sort(function (a, b) { return key === 'host' ? a.host.localeCompare(b.host) : key === 'first' ? a.first - b.first : (b[key] - a[key]) || a.host.localeCompare(b.host); });
    var total = { requests: all.length, sent: rows.reduce(function (n, d) { return n + d.sent; }, 0), bytes: rows.reduce(function (n, d) { return n + d.bytes; }, 0), failed: rows.reduce(function (n, d) { return n + d.failed; }, 0) }; var max = Math.max.apply(null, rows.map(function (d) { return d.requests; }).concat([1]));
    var mix = function (o) { return Object.keys(o).sort(function (a, b) { return o[b] - o[a]; }).map(function (k) { return o[k] + ' ' + k; }).join(' \u00b7 '); };
    var th = function (label, sortKey, cls) { return h('th', { class: (cls || '') + (sortKey ? ' sortable' : ''), 'aria-sort': sortKey && f.statSort === sortKey ? 'descending' : null, onclick: sortKey ? function () { f.statSort = sortKey; render(); } : null, title: sortKey ? 'Sort by this column' : null }, label); };
    var table = h('table', { class: 'table by-domain' }, h('thead', null, h('tr', null, th('Domain', 'host'), th('Requests', 'requests', 'num'), th('Share'), th('Sent', 'sent', 'num'), th('Received', 'bytes', 'num'), th('Failed', 'failed', 'num'), th('Types'), th('Statuses'), th('Methods'), th('Addresses'), th('First seen', 'first'))));
    var tb = h('tbody'); rows.forEach(function (d) { tb.appendChild(h('tr', { class: 'clickable' + (httpOnlyHost() === d.host ? ' sel' : ''), title: 'Show only requests to ' + d.host, onclick: function () { pick(d.host); } }, h('td', { class: 'mono' }, d.host), h('td', { class: 'num mono' }, String(d.requests)), h('td', null, h('span', { class: 'stat-bar' }, h('i', { style: { width: Math.max(2, Math.round(d.requests / max * 100)) + '%' } }))), h('td', { class: 'num mono', title: d.posts ? d.posts + ' request' + (d.posts === 1 ? '' : 's') + ' carried a body' : 'no request body was sent' }, d.sent ? bytes(d.sent) : ''), h('td', { class: 'num mono' }, bytes(d.bytes)), h('td', { class: 'num mono' }, d.failed ? String(d.failed) : ''), h('td', null, mix(d.kinds)), h('td', { class: 'mono' }, mix(d.classes)), h('td', { class: 'mono' }, mix(d.methods)), h('td', { class: 'mono' }, Object.keys(d.ips).join(', ')), h('td', { class: 'mono' }, rel(d.first)))); }); table.appendChild(tb);
    return h('div', { class: 'http-stats' }, h('p', { class: 'note' }, rows.length + ' domain' + (rows.length === 1 ? '' : 's') + ' \u00b7 ' + total.requests + ' requests \u00b7 ' + bytes(total.sent) + ' sent in request bodies \u00b7 ' + bytes(total.bytes) + ' received in captured bodies' + (total.failed ? ' \u00b7 ' + total.failed + ' failed' : '') + '. Click a column to sort, a row to filter the list below.'), h('div', { class: 'table-wrap stats-wrap' }, table));
  }
  function networkView() {
    var f = state.http;
    var view = h('div', { class: 'view' }, viewHead('HTTP requests', 'Every request the pages made. Search looks in URLs, headers, request bodies and captured response bodies. Select a request to read it raw on the right.'));
    var hosts = {}; Object.keys(model.requests).forEach(function (k) { var hst = reqHost(model.requests[k].url); if (hst) hosts[hst] = (hosts[hst] || 0) + 1; });
    var search = h('input', { type: 'search', class: 'http-search', placeholder: 'Search URLs, headers and bodies, or host:\u2026 status>=400 -type=Image', value: f.query, 'aria-label': 'Search or filter requests' });
    var kinds = h('div', { class: 'seg', role: 'group', 'aria-label': 'Resource type' });
    var count = h('span', { class: 'count' });
    var errBtn = h('button', { class: 'btn sm', 'aria-pressed': f.errorsOnly ? 'true' : 'false', title: 'Only failed requests and 4xx/5xx responses', onclick: function () { f.errorsOnly = !f.errorsOnly; errBtn.setAttribute('aria-pressed', f.errorsOnly ? 'true' : 'false'); refill(); } }, 'Errors');
    var clearBtn = h('button', { class: 'btn sm ghost', onclick: function () { var hs = fqState('http'); hs.sort = null; hs.dir = null; f.query = ''; f.kind = 'all'; f.errorsOnly = false; render(); } }, 'Clear');
    var allReqs = Object.keys(model.requests).map(function (k) { return model.requests[k]; });
    var methods = {}; var classes = {}; allReqs.forEach(function (r) { var m = String(r.method || '').toUpperCase(); if (m) methods[m] = (methods[m] || 0) + 1; var c = reqStatusClass(r); classes[c] = (classes[c] || 0) + 1; });
    var STATUS_LABEL = { '1xx': '1xx informational', '2xx': '2xx success', '3xx': '3xx redirect', '4xx': '4xx client error', '5xx': '5xx server error', failed: 'failed', none: 'no response' };
    var statsBtn = h('button', { class: 'btn sm', 'aria-pressed': f.stats ? 'true' : 'false', title: 'Requests, bytes, types and statuses for each domain', onclick: function () { f.stats = !f.stats; render(); } }, 'By domain');
    var colMenu = h('details', { class: 'col-menu' }, h('summary', { class: 'btn sm' }, 'Columns'), h('div', { class: 'col-list' }, HTTP_COLS.map(function (c) { var box = h('input', { type: 'checkbox' }); box.checked = httpCols()[c[0]]; box.addEventListener('change', function () { setHttpCol(c[0], box.checked); refill(); }); return h('label', null, box, ' ' + c[1]); })));
    view.appendChild(h('div', { class: 'toolbar http-bar' }, search, kinds, errBtn, statsBtn, colMenu, count, clearBtn)); var fqLineEl = h('div', { class: 'fq-line', hidden: true }); view.appendChild(fqLineEl);
    if (f.stats) view.appendChild(domainStats(allReqs, function (hst) { f.query = httpOnlyHost() === hst ? fqJoin(fqParse(f.query).filter(function (c) { return !(c.field === 'host' && c.op === 'eq'); })) : fqValueEdit(f.query, 'host', hst, 'only'); render(); }));
    var lastRes = null;
    var httpCtx = { key: 'http', cols: HTTP_FQ, getQ: function () { return f.query; }, setQ: function (q) { f.query = q; search.value = q; refill(); if (requestOfSelected()) renderInspector(); }, redraw: function () { refill(); }, values: function (col) { var r0 = lastRes || httpFiltered(); return fqValuesOf(r0.pre, HTTP_FQ, f.query, col, r0.deep); } };
    var deb = null; search.addEventListener('input', function () { clearTimeout(deb); deb = setTimeout(function () { f.query = search.value; refill(); if (requestOfSelected()) renderInspector(); }, 160); });
    var wrap = h('div', { class: 'table-wrap', tabindex: '0' }); view.appendChild(wrap);
    var current = []; var rowsCtl = null;
    function drawKinds(all) { clear(kinds); var n = {}; all.forEach(function (r) { var k = reqKind(r); n[k] = (n[k] || 0) + 1; }); HTTP_KINDS.forEach(function (k) { if (k[0] !== 'all' && !n[k[0]]) return; kinds.appendChild(h('button', { 'aria-pressed': f.kind === k[0] ? 'true' : 'false', onclick: function () { f.kind = k[0]; refill(); } }, k[1], h('span', { class: 'n' }, String(k[0] === 'all' ? all.length : n[k[0]])))); }); }
    function refill() {
      var res = httpFiltered(); lastRes = res; current = res.rows; drawKinds(res.all); clear(wrap); fqLineDraw(fqLineEl, httpCtx);
      count.textContent = res.rows.length === res.total ? res.total.toLocaleString('en-US') + ' requests' : 'Showing ' + res.rows.length.toLocaleString('en-US') + ' of ' + res.total.toLocaleString('en-US');
      if (!res.total) { wrap.appendChild(h('p', { class: 'note', style: { padding: '16px' } }, 'No HTTP requests were observed.')); return; }
      if (!res.rows.length) { wrap.appendChild(h('p', { class: 'note', style: { padding: '16px' } }, 'No request matches. ' + (httpWords(f.query).length ? 'A plain word is looked for in URLs, headers, request bodies and the response bodies embedded in this viewer (text up to 256 KiB each). ' : '') + 'Take a filter out in the line above, or press Clear.')); return; }
      var searching = httpWords(f.query).length > 0; var dur = Math.max(1, model.duration_ms);
      var on = httpCols(); var colOn = function (id) { return on[id]; };
      /* each header sorts and filters by its column; Request does so by host, and right-click on a cell offers its value */
      var headDefs = [['Start', 'start'], ['Request', 'host'], searching ? ['Found in', null] : null].concat(HTTP_COLS.filter(function (c) { return on[c[0]]; }).map(function (c) { return [c[1], fqColumn(HTTP_FQ, c[0]) ? c[0] : null]; })).filter(Boolean);
      var table = h('table', { class: 'table net' }, h('thead', null, h('tr', null, headDefs.map(function (d) { var col = d[1] ? fqColumn(HTTP_FQ, d[1]) : null; return col ? fqTh(httpCtx, col, null, d[0]) : h('th', { scope: 'col' }, d[0]); }))));
      table.addEventListener('contextmenu', function (ev) { var td = ev.target.closest ? ev.target.closest('td') : null; if (!td || !td.parentNode) return; var row = res.rows[Number(td.parentNode.getAttribute('data-k'))]; var d = headDefs[td.cellIndex]; var col = row && d && d[1] ? fqColumn(HTTP_FQ, d[1]) : null; if (!col) return; ev.preventDefault(); fqCellMenu(httpCtx, col, col.text(row.r), ev.clientX, ev.clientY, td); });
      var tb = h('tbody'); table.appendChild(tb); wrap.appendChild(table);
      rowsCtl = pagedRows(tb, res.rows.length, function (k) {
        var row = res.rows[k]; var r = row.r; var p = reqParts(r); var a = p.bodyId ? artifactsById[p.bodyId] : null;
        var left = (r.started_ms - model.start_ms) / dur * 100; var w = Math.max(0.6, (r.ended_ms - r.started_ms) / dur * 100);
        return h('tr', { class: 'clickable', 'data-evs': r.event_indexes.join(','), 'data-k': String(k), 'aria-selected': state.selected !== null && r.event_indexes.indexOf(state.selected) >= 0 ? 'true' : 'false', onclick: function () { selectEntityEvents(r.event_indexes); } },
          h('td', { class: 'mono' }, rel(r.started_ms)),
          h('td', { class: 'mono req', title: (r.method || '') + ' ' + r.url }, h('span', { class: 'req-m' }, r.method || ''), h('span', { class: 'req-h' }, reqHost(r.url)), h('span', { class: 'req-p' }, reqPath(r.url)), r.redirects ? h('span', { class: 'req-m' }, ' ↪' + r.redirects) : null),
          searching ? h('td', { class: 'found' }, row.found.join(', ')) : null,
          colOn('status') ? h('td', { class: 'num mono', 'data-code': String(r.status || '').charAt(0) }, r.failed ? h('span', { class: 'sev', 'data-w': 'fail', title: r.error_text || 'failed' }, short(String(r.error_text || 'failed').replace(/^net::ERR_/, '').replace(/_/g, ' ').toLowerCase(), 22)) : String(r.status || '')) : null,
          colOn('type') ? h('td', null, r.resource_type || '') : null,
          colOn('size') ? h('td', { class: 'num mono' }, a ? bytes(a.size) : (p.complete && p.complete.encoded_data_length ? bytes(p.complete.encoded_data_length) : '')) : null, colOn('sent') ? h('td', { class: 'num mono' }, reqSent(r) ? bytes(reqSent(r)) : '') : null,
          colOn('time') ? h('td', { class: 'num mono' }, Math.max(0, Math.round(r.ended_ms - r.started_ms)) + ' ms') : null,
          colOn('mime') ? h('td', { class: 'mono' }, short(r.mime_type || '', 28)) : null,
          colOn('remote') ? h('td', { class: 'mono' }, (r.remote_ip || '') + (r.address_space ? ' \u00b7 ' + r.address_space : '')) : null,
          colOn('server') ? h('td', { class: 'mono' }, short(responseHeaderOf(r, 'server') + (responseHeaderOf(r, 'x-powered-by') ? ' \u00b7 ' + responseHeaderOf(r, 'x-powered-by') : ''), 28)) : null,
          colOn('modified') ? h('td', { class: 'mono' }, short(responseHeaderOf(r, 'last-modified').replace(/ GMT$/, ''), 26)) : null,
          colOn('body') ? h('td', null, r.body_status === 'partial' ? h('span', { class: 'status', 'data-s': 'partial', title: 'The transfer did not end; the bytes that had arrived are kept' }, 'part only') : r.body_status ? statusChip(r.body_status) : r.request_body_status && r.request_body_status !== 'no-request-body-observed' ? h('span', { class: 'note' }, 'req ' + r.request_body_status) : '') : null,
          colOn('tab') ? h('td', { class: 'mono' }, short(tabLabel(r.tab_id), 24)) : null,
          colOn('bar') ? h('td', null, h('div', { class: 'bar' }, h('i', { class: r.failed ? 'failed' : '', style: { left: left + '%', width: w + '%' } }))) : null);
      }, wrap);
    }
    // Arrow keys walk the filtered list, as in a proxy history.
    wrap.addEventListener('keydown', function (ev) { if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return; var pos = -1; for (var k = 0; k < current.length; k++) { if (state.selected !== null && current[k].r.event_indexes.indexOf(state.selected) >= 0) { pos = k; break; } } var next = Math.max(0, Math.min(current.length - 1, pos + (ev.key === 'ArrowDown' ? 1 : -1))); if (!current[next]) return; ev.preventDefault(); selectEntityEvents(current[next].r.event_indexes); if (rowsCtl) rowsCtl.scrollTo(next); markSelectedRows(); });
    refill();
    return view;
  }
  function tabsView() {
    var view = h('div', { class: 'view' }, viewHead('Windows, tabs and popups', 'Every tab of the session in the order it opened, with how it opened and how it ended. A tab that a page opened names the tab that opened it.'));
    var ordered = Object.keys(model.tabs).map(function (k) { return model.tabs[k]; }).sort(function (a, b) { return (a.first_ms || 0) - (b.first_ms || 0); });
    var numberOf = {}; ordered.forEach(function (t, i) { numberOf[t.tab_id] = i + 1; });
    var tabRef = function (id) { var t = model.tabs[id]; return numberOf[id] ? 'tab ' + numberOf[id] + (t && t.title ? ' (' + t.title + ')' : '') : (id || 'a tab that was not recorded'); };
    var shownHow = function (d) { return d === 'foreground-tab' ? 'shown in front' : d === 'background-tab' ? 'opened in the background' : d === 'new-window' || d === 'new-popup' ? 'as a separate window' : d || ''; };
    var closeOf = {}; events.forEach(function (e) { if (e.type === 'tab-closed' || e.type === 'tab-close') closeOf[e.tab_id] = e; });
    var openCall = function (t) { var best = null; (model.index.by_type['page-window-open'] || []).forEach(function (i) { var e = events[i]; if (e.tab_id === t.opener_tab_id && e._ms <= t.first_ms + 500 && t.first_ms - e._ms < 3000) best = e; }); return best; };
    var cards = h('div', { class: 'cards' });
    ordered.forEach(function (t) {
      var tid = t.tab_id; var c = closeOf[tid]; var call = t.opener_tab_id ? openCall(t) : null;
      var children = ordered.filter(function (x) { return x.opener_tab_id === tid; });
      var how = t.opener_tab_id ? h('p', null, 'Opened by a page in ', h('button', { class: 'linkish', onclick: function () { selectEntityEvents(model.index.by_tab[t.opener_tab_id]); } }, tabRef(t.opener_tab_id)), shownHow(t.disposition) ? ', ' + shownHow(t.disposition) : '', call ? ' · window.open ' + (call.user_gesture ? 'after a click or key press in that tab' : 'with no click or key press before it') : '', (function () { var hk = null; (model.index.by_type['main-world-hook-event'] || []).forEach(function (i) { var e = events[i]; if (e.hook_event_name === 'window-open-call' && e.tab_id === t.opener_tab_id && e._ms <= t.first_ms + 500 && t.first_ms - e._ms < 3000) hk = e; }); var chain = hk && hk.caller ? hk.caller.slice(0, 3) : []; var one = function (c) { return (c.fn ? 'function ' + c.fn : 'code') + ' in ' + (/^https?:/i.test(c.url) ? c.url + ':' + c.line + ':' + c.col : 'a script with no file address, line ' + c.line); }; return chain.length ? [' · ', h('button', { class: 'linkish', onclick: function () { selectEntityEvents([hk._index]); } }, 'called by ' + chain.map(one).join(', called by ') + (hk.inner_frame ? ' (inside an inner frame)' : ''))] : null; })())
        : h('p', null, t.disposition === 'initial' ? 'First tab of the session' : t.disposition === 'analyst' ? 'Opened by the analyst' : (t.disposition || 'How it opened was not recorded'));
      cards.appendChild(h('div', { class: 'card' },
        h('h3', null, h('span', null, 'Tab ' + numberOf[tid] + ' · ' + (t.title || 'Untitled')), h('code', null, tid)),
        h('p', { class: 'mono' }, t.url || '(no address recorded)'),
        how,
        children.length ? h('p', null, 'A page here opened ', children.map(function (x, i) { return [i ? ', ' : '', h('button', { class: 'linkish', onclick: function () { selectEntityEvents(model.index.by_tab[x.tab_id]); } }, tabRef(x.tab_id))]; })) : null,
        h('p', null, t.event_count + ' events · opened ' + rel(t.first_ms) + ' · ' + (c ? 'closed ' + (c.close_reason === 'analyst' ? 'by the analyst ' : '') + rel(c._ms) : 'open when the recording ended')),
        (t.pages || []).length > 1 || ((t.pages || [])[0] && (t.pages[0].redirected_from.length || t.pages[0].titles.length > 1)) ? h('div', { class: 'tab-pages' }, h('p', { class: 'note' }, 'Pages in this tab, in order. The title above is the last one.'), h('ol', null, t.pages.map(function (p) { return h('li', null, h('button', { class: 'linkish mono', onclick: function () { selectEntityEvents([p.event_index]); } }, p.url), h('small', null, [p.titles.length ? 'titled “' + p.titles.join('”, then “') + '”' : 'no title recorded', p.status ? 'HTTP ' + p.status : '', p.in_page ? 'the page changed its own address without loading again' : '', M.reachedWords(p.how) ? M.reachedWords(p.how) + (p.how.from_url ? ' (' + p.how.from_url + ')' : '') : '', p.redirected_from.length ? 'reached by redirect from ' + p.redirected_from.join(' → ') : ''].filter(Boolean).join(' · '))); }))) : (t.urls.length > 1 ? h('p', { class: 'note' }, 'Addresses, in order: ' + t.urls.join('  →  ')) : null),
        h('div', { style: { marginTop: '6px', display: 'flex', gap: '6px' } }, h('button', { class: 'btn sm', onclick: function () { state.filters.tabId = tid; state.view = 'timeline'; render(); } }, 'Timeline of this tab'), h('button', { class: 'btn sm', onclick: function () { selectEntityEvents(model.index.by_tab[tid]); } }, 'First event'))));
    });
    view.appendChild(cards);
    var pops = Object.keys(model.popups);
    view.appendChild(h('div', { class: 'head', style: { borderTop: '1px solid var(--line)' } }, h('h2', null, 'Tabs and windows opened by pages (' + pops.length + ')'), h('p', { class: 'note' }, 'Each row reads left to right: the analyst action recorded just before, if any; the request the page made; where it opened.')));
    var list = h('div', { class: 'cards' });
    pops.forEach(function (id) {
      var p = model.popups[id]; var act = p.trigger_action_id ? model.actions[p.trigger_action_id] : null; var flow = h('div', { class: 'flow' });
      if (act) { flow.appendChild(h('button', { class: 'step', onclick: function () { selectEntityEvents([act.event_index]); } }, 'analyst ' + act.type + ' ' + rel(act.ms))); flow.appendChild(h('span', { class: 'arrow ' + p.relation_confidence }, (p.relation_confidence === 'direct' ? 'asked for it' : 'came just before') + ' →')); }
      else flow.appendChild(h('span', { class: 'arrow' }, 'no analyst action linked →'));
      flow.appendChild(h('button', { class: 'step', onclick: function () { selectEntityEvents(p.event_indexes); } }, 'request by ' + (numberOf[p.opener_tab_id] ? 'tab ' + numberOf[p.opener_tab_id] : 'a page')));
      flow.appendChild(h('span', { class: 'arrow' }, '→'));
      flow.appendChild(p.destination_tab_id ? h('button', { class: 'step', onclick: function () { selectEntityEvents(model.index.by_tab[p.destination_tab_id]); } }, numberOf[p.destination_tab_id] ? 'tab ' + numberOf[p.destination_tab_id] : p.destination_tab_id) : h('span', { class: 'step' }, p.status));
      list.appendChild(h('div', { class: 'card' },
        h('h3', null, h('span', null, tabRef(p.opener_tab_id) + ' opened ' + (p.destination_tab_id ? tabRef(p.destination_tab_id) : 'a window that was not kept')), statusChip(p.status === 'bound' || p.status === 'navigated' ? 'captured' : p.status)),
        h('p', { class: 'mono' }, p.url), flow,
        h('p', { class: 'note' }, (shownHow(p.disposition) ? shownHow(p.disposition) + ' · ' : '') + (p.frame_name ? 'window name “' + p.frame_name + '” · ' : '') + (p.relation_confidence === 'derived' ? 'The link to the analyst action is by timing: the request came shortly after it.' : p.relation_confidence === 'direct' ? 'The analyst chose this from the recorder menu.' : 'No analyst action was recorded just before this request.') + ' · ' + id)));
    });
    if (!pops.length) list.appendChild(h('p', { class: 'note' }, 'No page asked to open a tab or window.'));
    view.appendChild(list);
    return view;
  }
  var PAGE = 500;
  /** Render rows in pages of PAGE with a "show more" control so 100k-row tables never freeze the viewer. */
  /** Every row of a long table, drawn as it scrolls into view (row height measured from the first row), so 100k-row tables stay fast and nothing is held back. Returns { scrollTo(k) }. */
  var liveTables = []; var tablesWired = false;
  function wireTables() { if (tablesWired) return; tablesWired = true; var each = function (fn) { liveTables = liveTables.filter(function (t) { return t.tb.isConnected; }); liveTables.forEach(fn); };
    window.addEventListener('resize', function () { each(function (t) { t.redraw(); }); }); window.addEventListener('beforeprint', function () { each(function (t) { t.drawAll(); }); }); window.addEventListener('afterprint', function () { each(function (t) { t.redraw(); }); }); }
  function pagedRows(tb, total, renderRow, wrap) {
    var table = tb.parentNode; var ncols = function () { return table && table.tHead && table.tHead.rows[0] ? table.tHead.rows[0].cells.length : 1; };
    if (table) table.setAttribute('aria-rowcount', String(total + 1));
    var spacer = function () { var td = h('td', { colspan: String(ncols()), class: 'vspacer-cell' }); return { tr: h('tr', { class: 'vspacer', 'aria-hidden': 'true' }, td), td: td }; };
    var top = spacer(); var bottom = spacer(); tb.appendChild(top.tr); tb.appendChild(bottom.tr);
    var rowH = 0; var first = -1; var last = -1; var OVER = 40; var sc = null; var queued = false;
    var make = function (k) { var tr = renderRow(k); tr.setAttribute('aria-rowindex', String(k + 2)); return tr; };
    var scrollerOf = function () { var n = tb.parentNode; while (n && n.nodeType === 1 && n !== document.body) { var st = getComputedStyle(n); if (/(auto|scroll)/.test(st.overflowY) && n.scrollHeight > n.clientHeight + 1) return n; n = n.parentNode; } return document.scrollingElement || document.documentElement; };
    var draw = function () { queued = false; if (!total || !tb.isConnected) return; if (!sc || !sc.isConnected) { sc = scrollerOf(); sc.addEventListener('scroll', onScroll, { passive: true }); }
      if (!rowH) { var probe = make(0); tb.insertBefore(probe, bottom.tr); rowH = probe.getBoundingClientRect().height || 30; tb.removeChild(probe); }
      var base = sc === document.scrollingElement || sc === document.documentElement ? 0 : sc.getBoundingClientRect().top; var tbTop = tb.getBoundingClientRect().top - base; var view = sc.clientHeight || window.innerHeight;
      var from = Math.max(0, Math.floor(-tbTop / rowH) - OVER); var to = Math.min(total - 1, Math.max(from, Math.ceil((view - tbTop) / rowH) + OVER));
      if (from === first && to === last) return;
      while (top.tr.nextSibling && top.tr.nextSibling !== bottom.tr) tb.removeChild(top.tr.nextSibling);
      var frag = document.createDocumentFragment(); for (var k = from; k <= to; k++) frag.appendChild(make(k)); tb.insertBefore(frag, bottom.tr);
      top.td.style.height = (from * rowH) + 'px'; bottom.td.style.height = ((total - 1 - to) * rowH) + 'px'; top.tr.style.display = from ? '' : 'none'; bottom.tr.style.display = to < total - 1 ? '' : 'none'; first = from; last = to; };
    var onScroll = function () { if (!tb.isConnected) { if (sc) sc.removeEventListener('scroll', onScroll); return; } if (!queued) { queued = true; requestAnimationFrame(draw); } };
    wireTables(); liveTables.push({ tb: tb, redraw: function () { first = -1; draw(); }, drawAll: function () { while (top.tr.nextSibling && top.tr.nextSibling !== bottom.tr) tb.removeChild(top.tr.nextSibling); var frag = document.createDocumentFragment(); for (var k = 0; k < total; k++) frag.appendChild(make(k)); tb.insertBefore(frag, bottom.tr); top.tr.style.display = 'none'; bottom.tr.style.display = 'none'; first = 0; last = total - 1; } });
    // draw once now (rows exist even before the view is attached) and again when the table is laid out
    (function initial() { var end = Math.min(total, OVER * 2); for (var k = 0; k < end; k++) tb.insertBefore(make(k), bottom.tr); first = 0; last = end - 1; bottom.td.style.height = '0px'; top.tr.style.display = 'none'; if (end >= total) bottom.tr.style.display = 'none'; })();
    requestAnimationFrame(function () { if (!rowH && tb.isConnected) { var r0 = top.tr.nextSibling; rowH = r0 && r0 !== bottom.tr ? r0.getBoundingClientRect().height || 30 : 30; } if (last < total - 1) bottom.td.style.height = ((total - 1 - last) * rowH) + 'px', bottom.tr.style.display = ''; first = -1; draw(); });
    return { scrollTo: function (k) { if (!tb.isConnected) return; if (!sc) { sc = scrollerOf(); sc.addEventListener('scroll', onScroll, { passive: true }); } if (!rowH) draw(); var base = sc === document.scrollingElement || sc === document.documentElement ? 0 : sc.getBoundingClientRect().top; var rowTop = tb.getBoundingClientRect().top - base + sc.scrollTop + k * rowH; if (rowTop < sc.scrollTop + 40) sc.scrollTop = Math.max(0, rowTop - 40); else if (rowTop + rowH > sc.scrollTop + sc.clientHeight - 10) sc.scrollTop = rowTop + rowH - sc.clientHeight + 10; draw(); } };
  }
  function eventsTable(indexes, columns) { var table = h('table', { class: 'table' }, h('thead', null, h('tr', null, columns.map(function (c) { return h('th', null, c[0]); })))); var tb = h('tbody'); table.appendChild(tb); var wrap = h('div', { class: 'table-wrap' }, indexes.length ? table : h('p', { class: 'note', style: { padding: '16px' } }, 'Nothing recorded in this category.')); if (indexes.length) pagedRows(tb, indexes.length, function (k) { var i = indexes[k]; var e = events[i]; return h('tr', { class: 'clickable', 'data-evs': String(i), 'aria-selected': state.selected === i ? 'true' : 'false', onclick: function () { selectEntityEvents([i]); } }, columns.map(function (c) { var v = c[1](e); return h('td', { class: c[2] || '' }, cellContent(v)); })); }, wrap); return wrap; }
  function filesView() {
    var view = h('div', { class: 'view' }, viewHead('Downloads, uploads and clipboard', 'File selection is never treated as proof of upload; submitted bytes are reported from the request body status. Text a page puts on the clipboard is always kept, and quarantined from the real clipboard. Text the analyst copies or pastes is kept only when the case policy allows it; otherwise its length, hash and classification are.'));
    var cards = h('div', { class: 'cards' });
    Object.keys(model.downloads).forEach(function (id) { var d = model.downloads[id]; cards.appendChild(h('div', { class: 'card' }, h('h3', null, h('span', null, d.filename || '(unnamed)'), statusChip(d.state === 'completed' ? 'captured' : d.state)), h('p', { class: 'mono' }, d.url), h('p', null, bytes(d.received_bytes) + (d.total_bytes ? ' of ' + bytes(d.total_bytes) : '') + ' · ' + (d.mime_type || '') + ' · tab ' + tabLabel(d.tab_id)), d.artifact_id ? h('p', null, artifactLink(d.artifact_id)) : h('p', { class: 'note' }, 'No artifact bytes stored (download did not complete or was cancelled).'), d.sha256 ? h('p', { class: 'mono note' }, 'sha256 ' + d.sha256) : null, h('button', { class: 'btn sm', onclick: function () { selectEntityEvents(d.event_indexes); } }, 'Events'))); });
    if (!Object.keys(model.downloads).length) cards.appendChild(h('p', { class: 'note' }, 'No downloads were observed.'));
    view.appendChild(cards);
    var handover = h('div', { class: 'card', style: { margin: '0 16px 12px' } }, h('h3', null, 'Handing files over'), h('p', null, 'Downloaded files and captured bodies stay inside the case folder under their sha256 names and never run from here. To pass them to another analyst or a sandbox, export them as a password-protected zip with a receipt (sha256 of every member and of the zip): in the recorder, Finish → "Export files (encrypted zip)" or Start screen → Review existing case; or on the command line:'), h('pre', { class: 'mono small', style: { whiteSpace: 'pre-wrap', margin: '6px 0 0' } }, 'node tools/export-files.js ' + (model.case_id ? '<case folder>' : '<case folder>') + ' --out evidence.zip --password infected --cipher aes256 --select downloads'), h('p', { class: 'note' }, 'AES-256 (WinZip AE-2) opens in 7-Zip, WinZip, WinRAR, Keka and pyzipper; choose ZipCrypto only when the recipient tool cannot read AES. The password is never written anywhere by the recorder.'));
    view.appendChild(handover);
    var idx = []; events.forEach(function (e, i) { if (/^(clipboard|file-|upload-|copy|cut|paste)/.test(e.type)) idx.push(i); });
    view.appendChild(h('div', { class: 'head', style: { borderTop: '1px solid var(--line)' } }, h('h2', null, 'Clipboard and file-chooser events (' + idx.length + ')')));
    view.appendChild(eventsTable(idx, [['Time', function (e) { return rel(e._ms); }, 'mono'], ['Event', function (e) { return e.type; }, 'mono'], ['Operation', function (e) { return (e.operation || e.method || '') + (e.phase ? ' · ' + e.phase : ''); }], ['Outcome', function (e) { return e.outcome || (e.success === undefined ? '' : e.success ? 'success' : 'failure'); }], ['Classification', function (e) { return e.classification || ''; }], ['Length', function (e) { return e.content_length; }, 'num'], ['Hash', function (e) { return String(e.content_hash || '').slice(0, 16); }, 'mono'], ['Text', function (e) { return typeof e.content_text_b64 === 'string' ? 'kept' : e.phase === 'result' ? 'on the attempt' : e.plaintext_retained === undefined ? '' : e.plaintext_retained ? 'kept' : 'not kept'; }], ['Tab', function (e) { return tabLabel(e.tab_id); }]]));
    return view;
  }
  /** Bytes of a binary frame as the journal holds them (base64). Null when the payload is not base64. */
  function frameBytes(payload) { try { var bin = atob(String(payload || '').replace(/\s+/g, '')); var out = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; } catch (_) { return null; } }
  /** A classic hex dump: offset, sixteen bytes, then the printable characters. */
  function hexDump(bytesArr, limit, more) { var lines = []; var n = Math.min(bytesArr.length, limit || bytesArr.length); for (var o = 0; o < n; o += 16) { var hex = []; var txt = ''; for (var k = 0; k < 16; k++) { if (o + k < n) { var b = bytesArr[o + k]; hex.push((b < 16 ? '0' : '') + b.toString(16)); txt += b >= 32 && b < 127 ? String.fromCharCode(b) : '.'; } else hex.push('  '); } lines.push(('0000000' + o.toString(16)).slice(-8) + '  ' + hex.slice(0, 8).join(' ') + '  ' + hex.slice(8).join(' ') + '  ' + txt); } if (n < bytesArr.length) lines.push('\u2026 ' + (bytesArr.length - n) + (more || ' more bytes; select the frame for all of them')); return lines.join('\n'); }
  /** Compression named by a frame's first bytes: gzip (1f 8b) or zlib (78 01, 5e, 9c or da). Null when it is neither. */
  function packedKind(b) { if (!b || b.length < 4) return null; if (b[0] === 0x1f && b[1] === 0x8b) return 'gzip'; if (b[0] === 0x78 && (b[1] === 0x01 || b[1] === 0x5e || b[1] === 0x9c || b[1] === 0xda)) return 'deflate'; return null; }
  var unpackedCache = {}; var unpackedText = {};
  /** Unpacks a compressed frame in the browser. Resolves to null when the bytes do not unpack. */
  function unpackFrame(b, key) { var kind = packedKind(b); if (!kind || typeof DecompressionStream !== 'function') return Promise.resolve(null); try { return new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream(kind))).arrayBuffer().then(function (buf) { var out = new Uint8Array(buf); var text = null; try { text = new TextDecoder('utf-8', { fatal: true }).decode(out); } catch (_) { } if (text !== null) unpackedText[key] = text; return { kind: kind, bytes: out, text: text }; }, function () { return null; }); } catch (_) { return Promise.resolve(null); } }
  /** What a compressed binary frame holds once unpacked: text when it is text, a hex dump otherwise. Worked out from the frame's own bytes; the frame above it is the evidence. */
  function unpackedBlock(b, key, full) { var kind = packedKind(b); if (!kind) return null; var box = h('div', { class: 'frame-unpacked' }); var name = kind === 'gzip' ? 'gzip' : 'zlib'; var p = unpackedCache[key] || (unpackedCache[key] = unpackFrame(b, key)); p.then(function (r) { if (!r) { box.appendChild(h('span', { class: 'note' }, 'The frame starts like ' + name + ' data, but it did not unpack here.')); return; } box.appendChild(h('div', { class: 'unpacked-k' }, 'Unpacked from ' + name + ' · ' + bytes(r.bytes.length) + (r.text === null ? ' · not text' : ' of text'))); box.appendChild(h('pre', { class: 'frame-body unpacked' + (r.text === null ? ' hex' : '') }, r.text === null ? hexDump(r.bytes, full ? 65536 : 64, full ? ' more bytes not drawn' : '') : (full ? r.text : short(r.text, 1200)))); }); return box; }
  /** Whether a connection's frames were text, binary or both. */
  function frameMix(c) { var t = 0; var b = 0; (c.frames || []).forEach(function (f) { if (Number(f.opcode) === 2) b += 1; else if (f.direction !== 'error') t += 1; }); return !t && !b ? 'no frames' : t && b ? t + ' text and ' + b + ' binary frames' : b ? 'binary frames' : 'text frames'; }
  /** One WebRTC peer connection, laid out like a socket conversation: what the page configured, what was negotiated, the addresses involved and what its data channels carried. */
  function rtcPane(pane, r) {
    function grid(cols, rows) { var t = h('table', { class: 'table rtc' }, h('thead', null, h('tr', null, cols.map(function (c) { return h('th', null, c); })))); var tb = h('tbody'); rows.forEach(function (row) { tb.appendChild(h('tr', null, row.map(function (v, i) { return h('td', { class: i === 0 ? 'mono' : '' }, v === undefined || v === null || v === '' ? '—' : String(v)); }))); }); t.appendChild(tb); return h('div', { class: 'table-scroll' }, t); }
    function sec(title, body, note) { pane.appendChild(h('div', { class: 'rtc-sec' }, h('h4', null, title), note ? h('p', { class: 'note' }, note) : null, body)); }
    var none = function (text) { return h('p', { class: 'note' }, text || 'None recorded.'); };
    pane.appendChild(h('div', { class: 'sock-controls' }, h('div', { class: 'sock-title' }, h('span', { class: 'mono sock-address' }, 'WebRTC peer connection ' + (r.pc_id || '')), h('span', { class: 'note', style: { marginLeft: '8px' } }, 'created by ' + (r.origin || 'unknown origin'))), h('span', { class: 'sock-break' }), h('button', { class: 'btn sm', onclick: function () { selectEntityEvents(r.event_indices); } }, 'All events')));
    pane.appendChild(h('div', { class: 'sock-summary' }, h('span', null, 'created ' + rel(r.first_ms) + (r.closed ? ' · closed by the page' : ' · not closed when the recording ended')), h('span', null, h('b', { class: 'dir sent' }, '↑ sent'), ' ' + r.messages_sent + ' message' + (r.messages_sent === 1 ? '' : 's') + ' · ' + bytes(r.bytes_sent)), h('span', null, h('b', { class: 'dir received' }, '↓ received'), ' ' + r.messages_received + ' message' + (r.messages_received === 1 ? '' : 's') + ' · ' + bytes(r.bytes_received)), h('span', null, r.remote ? 'connected to ' + r.remote.address + ':' + r.remote.port + (r.remote.type ? ' (' + r.remote.type + ')' : '') : 'no connected remote endpoint was recorded')));
    sec('ICE servers the page configured', r.ice_servers.length ? grid(['Address', 'Credential'], r.ice_servers.map(function (s) { return [s.urls.join(' '), s.has_credential ? 'supplied' : 'none']; })) : none('None.'), 'A STUN server tells the browser its public address. A TURN server relays the traffic.');
    sec('Session descriptions', r.sdp.length ? grid(['Side', 'Kind', 'Media sections', 'Candidates inside'], r.sdp.map(function (s) { return [s.role, s.type, (s.media || []).join(', '), s.candidates]; })) : none());
    sec('ICE candidates (' + r.candidates.length + ')', r.candidates.length ? grid(['Address', 'Port', 'Kind', 'Protocol', 'Side'], r.candidates.map(function (c) { return [c.address, c.port, c.type, c.protocol, c.side]; })) : none(), 'Addresses the browser offered (local side) or was given (remote side). host is an interface of this machine, normally hidden behind a .local name; srflx is the public address a STUN server reported; relay is a TURN server.');
    sec('Data channels', r.channel_list.length ? grid(['Label', 'Opened by', 'What happened'], r.channel_list.map(function (c) { return [c.label, c.origin === 'local' ? 'the page' : 'the other side', (c.actions || []).join(', ')]; })) : none('None.'));
    if (r.samples.length) sec('Data channel content (' + r.samples.length + ' sample' + (r.samples.length === 1 ? '' : 's') + ')', grid(['Direction', 'Channel', 'Content'], r.samples.map(function (s) { return [s.direction, s.label, typeof s.sample === 'string' ? s.sample : JSON.stringify(s.sample)]; })), 'The journal keeps samples of data channel content, not every message. The byte counts above are complete.');
    sec('State changes', r.states.length ? grid(['When', 'Event', 'Connection', 'ICE connection', 'Signalling', 'Gathering'], r.states.map(function (s) { return [rel(s.ms), s.event, s.connection, s.ice, s.signaling, s.gathering]; })) : none());
  }
  function frameKind(f) { return f.opcode === 'sse' ? 'event-stream' : Number(f.opcode) === 2 ? 'binary' : Number(f.opcode) === 1 ? 'text' : 'opcode ' + f.opcode; }
  function socketsView() {
    var conns = model.sockets || (model.sockets = M.deriveSockets(model, events));
    var rtcs = ((indicators.channels || {}).webrtc || []).map(function (r) { r.key = 'rtc|' + (r.tab_id || '') + '|' + (r.pc_id || ''); return r; });
    var firstKey = conns.length ? conns[0].key : rtcs.length ? rtcs[0].key : null;
    state.socket = state.socket || { key: firstKey, dir: 'all', text: '', protocol: 'all' };
    if (!conns.concat(rtcs).some(function (c) { return c.key === state.socket.key; })) state.socket.key = firstKey;
    var view = h('div', { class: 'view' }, viewHead('Sockets and live channels', 'WebSocket, EventSource, WebTransport and WebRTC. Each connection is a conversation: the frames in order are the evidence. Decoded protocol messages (Meteor DDP, JSON-RPC) and unpacked gzip or zlib frames are worked out from a frame and shown with it. The same connections are in traffic.har (_webSocketMessages) and traffic.saz (_w.txt).'));
    var chans0 = indicators.channels || {}; var rtc0 = (chans0.webrtc || []).length;
    if (!conns.length && !rtcs.length) { var rpcOverHttp = Object.keys(model.requests).filter(function (k) { var q = reqParts(model.requests[k]).request; return q && typeof q.post_data === 'string' && q.post_data.indexOf('"jsonrpc"') >= 0; }).length; view.appendChild(h('div', { class: 'empty-note' }, h('p', null, 'No WebSocket, EventSource, WebTransport or WebRTC connection was opened in this session.'), rpcOverHttp ? h('p', { class: 'note' }, rpcOverHttp + ' JSON-RPC call' + (rpcOverHttp === 1 ? '' : 's') + ' went over ordinary HTTP instead. They are requests, so they are in the HTTP view.') : null, rpcOverHttp ? h('button', { class: 'btn sm', onclick: function () { state.http.query = '"jsonrpc"'; state.view = 'network'; state.selected = null; render(); } }, 'Show them in HTTP') : null, rtc0 ? h('p', { class: 'note' }, rtc0 + ' WebRTC peer connection' + (rtc0 === 1 ? ' was' : 's were') + ' opened. WebRTC is listed under Indicators.') : null)); return view; }
    var chans = indicators.channels || {}; var others = [[(chans.webtransport || []).length, 'WebTransport session'], [(chans.messages || []).length, 'cross-window message']].filter(function (x) { return x[0]; });
    if (others.length) view.appendChild(h('p', { class: 'note sock-others' }, 'Also in this session: ' + others.map(function (x) { return x[0] + ' ' + x[1] + (x[0] === 1 ? '' : 's'); }).join(', ') + '. ', h('button', { class: 'linkish', onclick: function () { state.view = 'indicators'; state.selected = null; render(); } }, 'They are listed under Indicators.')));
    var layout = h('div', { class: 'sock-layout' });
    var list = h('div', { class: 'sock-list' });
    conns.forEach(function (c) {
      var active = c.key === state.socket.key;
      list.appendChild(h('button', { class: 'sock-item' + (active ? ' active' : ''), onclick: function () { state.socket.key = c.key; render(); } },
        h('div', { class: 'sock-row' }, h('span', { class: 'status', 'data-s': c.transport === 'websocket' ? 'captured' : 'partial' }, c.transport === 'eventsource' ? 'event stream' : c.transport), h('span', { class: 'mono sock-url', title: c.url }, short((c.url || '(address not recorded)').replace(/^(wss?|https?):\/\//, ''), 44))),
        h('div', { class: 'meta' }, c.transport === 'eventsource' ? rel(c.opened_ms) + ' · ' + c.frames.length + ' message' + (c.frames.length === 1 ? '' : 's') + ' received' + (c.requests > 1 ? ' over ' + c.requests + ' requests' : '') : rel(c.opened_ms) + (c.closed_ms ? ' → ' + rel(c.closed_ms) : ' · open at end') + ' · ' + c.frames.length + ' frames (' + c.sent + '↑ ' + c.received + '↓)' + (c.truncated ? ' · ' + c.truncated + ' truncated' : '') + (c.errors ? ' · ' + c.errors + ' errors' : '')),
        h('div', { class: 'meta' }, (c.protocol_list.length ? c.protocol_list.join(', ') + ' · ' + c.decoded_count + ' decoded' : frameMix(c)) + (c.sensitive ? ' · ' + c.sensitive + ' signing/sensitive' : '') + ' · ' + tabLabel(c.tab_id))));
    });
    rtcs.forEach(function (r) {
      var active = r.key === state.socket.key;
      list.appendChild(h('button', { class: 'sock-item' + (active ? ' active' : ''), onclick: function () { state.socket.key = r.key; render(); } },
        h('div', { class: 'sock-row' }, h('span', { class: 'status', 'data-s': 'captured' }, 'webrtc'), h('span', { class: 'mono sock-url', title: r.origin }, (r.pc_id || '') + ' ' + String(r.origin || '').replace(/^https?:\/\//, ''))),
        h('div', { class: 'meta' }, rel(r.first_ms) + (r.closed ? ' · closed' : ' · open at end') + ' · ' + r.candidates.length + ' candidate' + (r.candidates.length === 1 ? '' : 's') + ' · ' + r.channel_list.length + ' data channel' + (r.channel_list.length === 1 ? '' : 's')),
        h('div', { class: 'meta' }, (r.ice_servers.length ? r.ice_servers.map(function (s) { return s.urls.join(' '); }).join(', ') : 'no ICE server') + ' · ' + tabLabel(r.tab_id))));
    });
    layout.appendChild(list);
    var c = conns.filter(function (x) { return x.key === state.socket.key; })[0];
    var pane = h('div', { class: 'sock-conv' });
    var rtcSel = rtcs.filter(function (x) { return x.key === state.socket.key; })[0]; if (rtcSel) rtcPane(pane, rtcSel);
    if (c) {
      var protocols = ['all'].concat(c.protocol_list);
      var controls = h('div', { class: 'sock-controls' },
        h('div', { class: 'sock-title' }, h('span', { class: 'mono sock-address' }, c.url || '(address not recorded)'), c.transport === 'eventsource' ? h('span', { class: 'note', style: { marginLeft: '8px' } }, 'event stream: the server sends, the page only listens' + (c.requests > 1 ? ' · carried by ' + c.requests + ' requests to this address (the page reconnected ' + (c.requests - 1) + ' time' + (c.requests === 2 ? '' : 's') + ')' : '')) : c.handshake_status ? h('span', { class: 'status', 'data-s': 'captured', style: { marginLeft: '8px' } }, 'handshake ' + c.handshake_status) : h('span', { class: 'status', 'data-s': 'partial', style: { marginLeft: '8px' } }, 'handshake not observed'), c.initiator ? h('span', { class: 'note', style: { marginLeft: '8px' } }, 'initiator ' + c.initiator) : null),
        h('span', { class: 'sock-break' }),
        h('select', { class: 'sm', onchange: function (ev) { state.socket.dir = ev.target.value; render(); } }, ['all', 'sent', 'received'].map(function (d) { return h('option', { value: d, selected: state.socket.dir === d ? 'selected' : null }, d === 'all' ? 'both directions' : d === 'sent' ? '↑ client → server' : '↓ server → client'); })),
        h('select', { class: 'sm', onchange: function (ev) { state.socket.protocol = ev.target.value; render(); } }, protocols.map(function (pr) { return h('option', { value: pr, selected: state.socket.protocol === pr ? 'selected' : null }, pr === 'all' ? 'any protocol' : pr); })),
        h('input', { class: 'sm', placeholder: 'filter payload / method / collection…', value: state.socket.text, oninput: function (ev) { state.socket.text = ev.target.value; renderFrames(); } }),
        h('button', { class: 'btn sm', onclick: function () { var rows = c.frames.map(function (f) { return JSON.stringify({ time_utc: events[f.index].timestamp_utc, direction: f.direction, opcode: f.opcode, length: f.length, truncated: f.truncated, payload: f.payload, decoded: f.decoded.map(function (d) { return { protocol: d.protocol, message_type: d.message_type, method: d.method, collection: d.collection, message_id: d.message_id }; }), event_id: events[f.index].event_id }); }); downloadText((model.case_id || 'case') + '-' + (c.request_id || 'socket') + '-frames.ndjson', rows.join('\n') + '\n', 'application/x-ndjson'); } }, 'Export frames (NDJSON)'),
        h('button', { class: 'btn sm', onclick: function () { selectEntityEvents(c.event_indices); } }, 'All events'));
      pane.appendChild(controls);
      var summary = h('div', { class: 'sock-summary' }, h('span', null, h('b', { class: 'dir sent' }, '↑ sent'), ' ' + c.sent + ' frame' + (c.sent === 1 ? '' : 's') + ' · ' + bytes(c.bytes_sent)), h('span', null, h('b', { class: 'dir received' }, '↓ received'), ' ' + c.received + ' frame' + (c.received === 1 ? '' : 's') + ' · ' + bytes(c.bytes_received)), h('span', null, c.transport === 'eventsource' ? 'first message ' + rel(c.opened_ms) + (c.frames.length > 1 ? ' · last message ' + rel(c.frames[c.frames.length - 1].ms) : '') : 'opened ' + rel(c.opened_ms) + (c.closed_ms ? ' · closed ' + rel(c.closed_ms) : ' · still open when the recording ended')), h('span', null, 'duration ' + dur(c.duration_ms)), h('span', null, c.decoded_count ? c.decoded_count + ' decoded (' + c.protocol_list.join(', ') + ')' : frameMix(c)), c.truncated ? h('span', { class: 'status', 'data-s': 'partial' }, c.truncated + ' payload(s) truncated in the journal') : null);
      pane.appendChild(summary);
      var framesBox = h('div', { class: 'sock-frames' }); pane.appendChild(framesBox);
      var renderFrames = function () {
        framesBox.innerHTML = '';
        var q = state.socket.text.toLowerCase(); var shown = 0;
        c.frames.forEach(function (f, n) {
          if (state.socket.dir !== 'all' && f.direction !== state.socket.dir) return;
          if (state.socket.protocol !== 'all' && !f.decoded.some(function (d) { return d.protocol === state.socket.protocol; })) return;
          if (q && (f.payload + ' ' + (unpackedText[f.index] || '') + ' ' + f.decoded.map(function (d) { return d.summary; }).join(' ')).toLowerCase().indexOf(q) < 0) return;
          shown += 1;
          var e = events[f.index]; var isSel = state.selected === f.index;
          var head = h('div', { class: 'frame-head' }, h('span', { class: 'mono frame-n' }, '#' + (n + 1)), h('span', { class: 'mono frame-t' }, rel(f.ms)), h('span', { class: 'dir ' + f.direction }, f.direction === 'sent' ? '↑ sent' : f.direction === 'received' ? '↓ received' : 'error'), h('span', { class: 'mono note' }, frameKind(f) + ' · ' + bytes(f.length) + (f.truncated ? ' · cut short in the journal' : '')), f.decoded.length ? h('span', { class: 'grow' }, f.decoded.map(function (d) { return h('span', { class: 'status', 'data-s': d.sensitive ? 'dropped' : 'captured', style: { marginRight: '4px' } }, d.summary); })) : h('span', { class: 'grow' }), h('button', { class: 'btn sm ghost', onclick: function (ev) { ev.stopPropagation(); copyText(f.payload); } }, 'Copy'));
          var raw = Number(f.opcode) === 2 ? frameBytes(f.payload) : null;
          var body = h('pre', { class: 'frame-body' + (raw ? ' hex' : '') }, raw ? hexDump(raw, isSel ? 65536 : 64, isSel ? ' more bytes not drawn; Copy gives the whole frame' : '') : short(f.payload, 1200));
          var un = raw ? unpackedBlock(raw, f.index, isSel) : null;
          framesBox.appendChild(h('div', { class: 'frame ' + f.direction + (isSel ? ' selected' : ''), role: 'button', tabindex: '0', title: 'Open this frame in the inspector', onclick: function () { selectEntityEvents([f.index].concat(f.decoded.map(function (d) { return d.index; }))); }, onkeydown: function (ev) { if (ev.key === 'Enter') selectEntityEvents([f.index].concat(f.decoded.map(function (d) { return d.index; }))); } }, head, body, un));
        });
        if (!shown) framesBox.appendChild(h('p', { class: 'note' }, 'No frames match the filter.'));
      };
      renderFrames();
    }
    layout.appendChild(pane);
    view.appendChild(layout);
    return view;
  }
  function securityView() { var list = []; events.forEach(function (e, i) { if (e._category === 'security' || e.type === 'render-process-gone' || e.type === 'javascript-dialog') list.push(i); }); var view = h('div', { class: 'view' }, viewHead('Permissions, capabilities and hostile-page behaviour', 'Every permission request is denied by default and recorded. Capability calls are observed through page hooks (attempt and result are separate facts). This list is what the page tried to do, not what the operating system did.')); view.appendChild(eventsTable(list, [['Time', function (e) { return rel(e._ms); }, 'mono'], ['Event', function (e) { return e.type; }, 'mono'], ['Capability', function (e) { return e.permission || e.capability || e.hook_event_name || e.name || ''; }], ['Phase / decision', function (e) { return (e.decision || e.phase || e.state || e.outcome || e.reason || '') + (e.decided_by ? ' · ' + e.decided_by : ''); }], ['Origin / page', function (e) { return short(e.origin || e.page_url || '', 70); }, 'mono'], ['Details', function (e) { return short(summarize(e), 100); }], ['Tab', function (e) { return tabLabel(e.tab_id); }]])); return view; }
  function artifactsView() {
    var view = h('div', { class: 'view' }, viewHead('Artifacts', 'Content-addressed evidence files. Screenshots open the timeline at their capture time. HTML artifacts (DOM snapshots, response bodies) can be previewed in a sandboxed frame with scripts disabled.'));
    var gallery = h('div', { class: 'gallery' }); model.visuals.forEach(function (v) { if (v.kind !== 'screenshot' || !v.path) return; gallery.appendChild(h('button', { class: 'thumb', onclick: function () { state.view = 'timeline'; state.selected = v.event_index; state.track = null; render(); seekTo(v.ms, { source: 'gallery' }); } }, h('img', { src: v.path, alt: 'Screenshot ' + (v.reason || '') + ' at ' + rel(v.ms), loading: 'lazy' }), h('div', { class: 'cap' }, h('b', null, rel(v.ms) + ' · ' + (v.reason || 'screenshot')), tabLabel(v.tab_id) + ' · ' + short(v.page_url, 50)))); });
    view.appendChild(gallery.childNodes.length ? gallery : h('p', { class: 'note', style: { padding: '14px 16px' } }, 'No screenshots in this case.'));
    var preview = h('div', { style: { padding: '0 16px 14px' } });
    var missingIds = {}; (manifest.missing_artifacts || []).forEach(function (m) { if (m && m.artifact_id) missingIds[m.artifact_id] = true; });
    var fileStatus = function (a) { if (missingIds[a.artifact_id]) return ['missing', 'Listed in the journal, file not in the case']; if (filesState === 'missing') return ['away', 'Listed in the manifest, not found next to this page']; return filesState === 'present' ? ['ok', 'In the case'] : ['ok', 'Listed in the manifest']; };
    var rowsList = artifacts.concat((manifest.missing_artifacts || []).filter(function (m) { return m && m.artifact_id && !artifactsById[m.artifact_id]; }).map(function (m) { return { artifact_id: m.artifact_id, kind: m.kind || '', name: m.name || m.artifact_id, mime: m.mime || '', size: m.size, sha256: m.sha256 || '', tab_id: m.tab_id, path: '' }; }));
    var nMissing = Object.keys(missingIds).length; if (nMissing || filesState === 'missing') view.appendChild(h('p', { class: 'note files-note', role: 'note' }, (nMissing ? nMissing + ' of ' + (artifacts.length + nMissing) + ' files listed in the journal are not in the case (it was recovered after an interruption; Capture health says what ran). ' : '') + (filesState === 'missing' ? 'The files are not next to this page: open case-viewer.html from the extracted case folder (if it came in a .webcase.zip, extract it first).' : '')));
    var table = h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Kind'), h('th', null, 'Name'), h('th', null, 'MIME'), h('th', null, 'Bytes'), h('th', null, 'SHA-256'), h('th', null, 'Tab'), h('th', null, 'Status'), h('th', null, 'File'), h('th', null, ''))));
    var tb = h('tbody'); var renderArtifactRow = function (k) { var a = rowsList[k]; return (h('tr', null, h('td', null, a.kind || ''), h('td', { class: 'mono', title: a.name }, short(a.name || '', 40)), h('td', { class: 'mono' }, short(a.mime || '', 28)), h('td', { class: 'num' }, bytes(a.size)), h('td', { class: 'mono', title: a.sha256 }, String(a.sha256 || '').slice(0, 16) + '…'), h('td', { class: 'mono' }, a.tab_id ? short(tabLabel(a.tab_id), 20) : ''), (function () { var st = fileStatus(a); return h('td', { class: 'file-status', 'data-s': st[0] }, st[1]); })(), h('td', null, renderable(a) ? h('a', { href: a.path, download: (a.name || 'artifact') + '.txt', title: 'HTML/SVG evidence is saved as text, never opened live' }, a.path) : h('a', { href: a.path, target: '_blank', rel: 'noopener' }, a.path)), h('td', null, /html/.test(a.mime || '') ? h('button', { class: 'btn sm', onclick: function () { clear(preview); preview.appendChild(h('div', { class: 'warnbox', style: { margin: '0 0 8px' } }, 'Sandboxed preview of ', h('code', null, a.path), ': scripts, forms and navigation are disabled, and this viewer\u2019s content policy refuses requests to the network, so remote pictures and styles are not drawn. Review hostile content on a machine kept for it. ', h('button', { class: 'btn sm', onclick: function () { clear(preview); } }, 'Close'))); /* Drawn from the copy embedded in this viewer. The stored file ends in .html.txt or .body, so a frame loading it by its path showed the source as text */ var pageText = bodyTextCached(a.artifact_id); if (pageText !== null && pageText !== undefined) preview.appendChild(h('iframe', { class: 'inert-preview', sandbox: '', srcdoc: pageText, title: 'Inert preview of ' + a.path, referrerpolicy: 'no-referrer' })); else preview.appendChild(h('p', { class: 'muted' }, 'This file is not embedded in this viewer (larger than ' + bytes(262144) + ' each, or past ' + bytes(8388608) + ' in all), so it cannot be drawn here. Its stored text is ' + a.path + '.')); preview.scrollIntoView({ behavior: 'smooth' }); } }, 'Inert preview') : '', a.kind === 'dom' ? h('button', { class: 'btn sm', title: 'What changed against an earlier version of the page: the served HTML or an earlier snapshot', onclick: function () { showChanges(preview, a); } }, 'Changes') : ''))); };
    table.appendChild(tb); var artWrap = h('div', { class: 'table-wrap', style: { flex: 'none', maxHeight: '48vh' } }, table); pagedRows(tb, rowsList.length, renderArtifactRow, artWrap); view.appendChild(artWrap); view.appendChild(preview); if (state.openChanges && artifactsById[state.openChanges]) { var oc = artifactsById[state.openChanges]; state.openChanges = null; showChanges(preview, oc); }
    // what was not stored, as the journal recorded it
    var REASON = { 'pdf-drawn-by-built-in-viewer': 'a PDF shown by the built-in viewer; its bytes were not read, to avoid a second request to the site', 'body-over-50MiB-limit': 'larger than the 50 MiB limit for a stored body', 'CDP-body-read-failed-or-buffer-evicted': 'the browser did not return the body when the recorder asked for it', 'capture-policy': 'the capture policy does not keep bodies of this type', 'transfer-aborted-bytes-not-readable': 'the request ended before the answer was complete, and the browser did not return the bytes that had arrived', 'transfer-open-at-finish-bytes-not-readable': 'the transfer had not ended when the recording finished, and the browser did not return the bytes that had arrived', 'partial-bytes-over-the-held-limit': 'the transfer did not end, and the bytes that had arrived were more than the recorder holds for unfinished transfers' };
    var nc = []; ['response-body-unavailable', 'response-body-not-requested', 'screenshot-unavailable', 'screenshot-error'].forEach(function (t) { (model.index.by_type[t] || []).forEach(function (i) { nc.push(i); }); }); nc.sort(function (a, b) { return a - b; });
    var ncLine = function (e) { var why = REASON[e.reason] || String(e.reason || e.error || e.message || 'no reason recorded'); if (/^screenshot/.test(e.type)) return 'Screenshot not captured: ' + why; if (e.body_status === 'truncated') return 'Response body not stored: ' + why + (e.byte_length ? ' (' + bytes(e.byte_length) + ')' : ''); return 'Response body not captured: ' + why; };
    var byWhy = {}; nc.forEach(function (i) { var l = ncLine(events[i]); byWhy[l] = (byWhy[l] || 0) + 1; });
    view.appendChild(h('div', { class: 'head', style: { borderTop: '1px solid var(--line)' } }, h('h2', null, 'Not captured (' + nc.length + ')'), h('p', { class: 'note' }, nc.length ? Object.keys(byWhy).map(function (l) { return l + ' \u00d7' + byWhy[l]; }).join(' \u00b7 ') : 'The journal records no body or screenshot that was left out.')));
    if (nc.length) { var nt = h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'When'), h('th', null, 'What'), h('th', null, 'Address')))); var ntb = h('tbody'); nt.appendChild(ntb); var ncWrap = h('div', { class: 'table-wrap', style: { flex: 'none', maxHeight: '40vh' } }, nt); pagedRows(ntb, nc.length, function (k) { var i = nc[k]; var e = events[i]; var url = e.url || e.page_url || (model.requests[M.requestKey(e)] || {}).url || ''; return h('tr', { class: 'clickable', 'data-evs': String(i), onclick: function () { selectEntityEvents([i]); } }, h('td', { class: 'mono' }, rel(e._ms)), h('td', null, ncLine(e)), h('td', { class: 'mono', title: url }, short(url, 90))); }, ncWrap); view.appendChild(ncWrap); }
    return view;
  }
  // ---- Console: what pages printed and the errors the browser logged about them, in order
  function consoleRows() { var out = []; ['console', 'console-log-entry', 'page-error', 'unhandled-rejection'].forEach(function (t) { (model.index.by_type[t] || []).forEach(function (i) { var e = events[i]; var text = e.type === 'page-error' ? (e.message || '') : e.type === 'unhandled-rejection' ? 'Unhandled promise rejection: ' + (e.reason || '') : (e.text !== undefined ? e.text : Array.isArray(e.args) ? e.args.map(function (a) { return typeof a === 'string' ? a : JSON.stringify(a); }).join(' ') : ''); var level = e.type === 'page-error' || e.type === 'unhandled-rejection' ? 'error' : String(e.level || 'log').toLowerCase(); if (level === 'warn') level = 'warning'; if (/^(%c)?Electron Security Warning/.test(String(text))) return; /* the engine's own development notice, not page output */ out.push({ i: i, ms: e._ms, level: level, text: String(text), from: e.type === 'console-log-entry' ? 'browser' + (e.source ? ' (' + e.source + ')' : '') : e.type === 'console' ? 'page script' : 'page error', where: (e.url || e.source_url || '') + (e.line_number || e.line ? ':' + (e.line_number || e.line) : ''), tab_id: e.tab_id }); }); }); return out.sort(function (a, b) { return a.ms - b.ms || a.i - b.i; }); }
  function consoleView() {
    var view = h('div', { class: 'view' }, viewHead('Console', 'What the pages printed to the console, and the errors and warnings the browser logged about them (failed requests, blocked content, script errors), in the order they happened.'));
    var all = consoleRows(); var f = state.console || (state.console = { level: 'all', q: '', shown: 500 });
    var counts = {}; all.forEach(function (r) { counts[r.level] = (counts[r.level] || 0) + 1; });
    var bar = h('div', { class: 'console-bar' }, ['all', 'error', 'warning', 'info', 'log', 'debug', 'verbose'].filter(function (l) { return l === 'all' || counts[l]; }).map(function (l) { return h('button', { class: 'btn sm' + (f.level === l ? ' primary' : ''), 'aria-pressed': f.level === l ? 'true' : 'false', onclick: function () { f.level = l; f.shown = 500; render(); } }, (l === 'all' ? 'All' : l.charAt(0).toUpperCase() + l.slice(1)) + ' ' + (l === 'all' ? all.length : counts[l])); }), h('input', { type: 'search', class: 'console-filter', placeholder: 'Filter text or address', value: f.q, 'aria-label': 'Filter console', oninput: function (ev) { f.q = ev.target.value; f.shown = 500; clearTimeout(f.t); f.t = setTimeout(render, 220); } }));
    view.appendChild(bar);
    var q = f.q.toLowerCase(); var rows = all.filter(function (r) { return (f.level === 'all' || r.level === f.level) && (!q || r.text.toLowerCase().indexOf(q) >= 0 || r.where.toLowerCase().indexOf(q) >= 0); });
    if (!all.length) { view.appendChild(h('p', { class: 'note', style: { padding: '12px 16px' } }, 'Nothing was written to the console in this session.')); return view; }
    if (!rows.length) { view.appendChild(h('p', { class: 'note', style: { padding: '12px 16px' } }, 'No console line matches this filter.')); return view; }
    var list = h('div', { class: 'console-list', role: 'list' });
    // every row: drawn 1,000 per frame so a long console never blocks the page, and browser find reaches all of them once drawn
    var makeRow = function (r) { return h('button', { class: 'console-row', 'data-level': r.level, role: 'listitem', onclick: function () { selectEntityEvents([r.i]); } }, h('span', { class: 'mono console-t' }, rel(r.ms)), h('span', { class: 'console-level' }, r.level), h('span', { class: 'console-text mono' }, r.text || '(empty)'), h('span', { class: 'console-from' }, r.from + (Object.keys(model.tabs).length > 1 && r.tab_id && tabNumber(r.tab_id) ? ' · tab ' + tabNumber(r.tab_id) : '') + (r.where ? ' · ' + r.where : ''))); }; var at = 0; (function more() { if (!list.isConnected && at) return; var end = Math.min(rows.length, at + 1000); var frag = document.createDocumentFragment(); for (; at < end; at++) frag.appendChild(makeRow(rows[at])); list.appendChild(frag); if (at < rows.length) requestAnimationFrame(more); })();
    view.appendChild(list);
    return view;
  }
  // ---- Data flows: a value the page had, and where that exact value was sent
  function flowsView() {
    var d = M.deriveDataFlows(Object.assign({}, model, { _indicators_for_flows: indicators }), events);
    var view = h('div', { class: 'view' }, viewHead('Data flows', 'A value the recorder knows the page had, and every later request in which that exact value appears: as written, URL-encoded or base64. Only matches found in the recorded traffic are listed. A value sent encrypted, packed or under another encoding will not show here; hashes of typed text are matched at capture time and listed under Typing and page content below.'));
    var traceSlot = h('div'); view.appendChild(traceSlot);
    var sk = d.source_kinds || {}; var kindWords = [['typed', 'typed text'], ['cookie', 'cookie values'], ['page-address', 'values in page addresses'], ['redirect', 'values handed over in redirects'], ['address', 'the public address of this computer'], ['fragment', 'an e-mail address after #'], ['storage', 'values scripts stored in the browser, matched while recording'], ['script-cookie', 'cookies written by scripts, matched while recording'], ['clipboard', 'clipboard text a page read, matched while recording'], ['location', 'the location the browser gave pages (simulated)']].filter(function (k) { return sk[k[0]]; }).map(function (k) { return k[1] + ' (' + sk[k[0]] + ')'; });
    view.appendChild(h('div', { class: 'head', style: { borderTop: '1px solid var(--line)' } }, h('h2', null, 'Values seen leaving (' + d.flows.length + ')'), h('p', { class: 'note' }, d.sources + ' value' + (d.sources === 1 ? ' was' : 's were') + ' tracked' + (kindWords.length ? ': ' + kindWords.join(', ') : '') + '. Typed text is matched wherever it went; cookie values, page-address values and values handed over in redirects only when they went to another site, and only identifier-like values (8 or more characters, not a plain number).')));
    if (!d.flows.length) view.appendChild(h('p', { class: 'note', style: { padding: '12px 16px' } }, d.sources ? 'None of the tracked values was found in a later request.' : 'Nothing was typed and no such value was recorded in this session.'));
    else { var table = h('table', { class: 'table flows' }, h('thead', null, h('tr', null, ['First sent', 'Value', 'Where it came from', 'Sent to', 'How', 'Times'].map(function (c) { return h('th', null, c); })))); var tb = h('tbody'); d.flows.forEach(function (r) { tb.appendChild(h('tr', { class: 'clickable', tabindex: '0', onclick: function () { selectEntityEvents(r.event_indexes); }, onkeydown: function (ev) { if (ev.key === 'Enter') selectEntityEvents(r.event_indexes); } }, h('td', { class: 'mono' }, rel(r.ms)), h('td', { class: 'mono' }, r.source.kind === 'cookie' ? h('span', { class: 'muted', title: 'Cookie values are kept only in the sealed cookies.json artifact' }, 'cookie value · ' + String(r.source.value).length + ' characters') : r.source.value ? '“' + r.source.value + '”' : h('span', { class: 'muted' }, 'not kept · ' + r.source.value_length + ' characters')), h('td', null, r.source.kind === 'typed' ? 'typed by the analyst in “' + r.source.label + '”' : r.source.label), h('td', { class: 'mono' }, r.host + (r.same_site === false ? ' (another site)' : r.same_site === true ? ' (same site)' : '')), h('td', null, r.where + ', ' + r.encoding), h('td', { class: 'num' }, String(r.count)))); }); table.appendChild(tb); view.appendChild(h('div', { class: 'table-scroll' }, table)); }
    view.appendChild(h('div', { class: 'head', style: { borderTop: '1px solid var(--line)' } }, h('h2', null, 'Read by scripts, destination not known (' + d.read.length + ')'), h('p', { class: 'note' }, 'Scripts read these properties of the browser and machine. The recorder sees the reads, not the values, so it cannot say where they were sent. The requests those scripts made are in HTTP.')));
    if (!d.read.length) view.appendChild(h('p', { class: 'note', style: { padding: '12px 16px' } }, 'No such reads were recorded.'));
    else { var t2 = h('table', { class: 'table flows' }, h('thead', null, h('tr', null, ['First read', 'Scripts from', 'What was read'].map(function (c) { return h('th', null, c); })))); var b2 = h('tbody'); d.read.forEach(function (r) { b2.appendChild(h('tr', { class: 'clickable', tabindex: '0', onclick: function () { selectEntityEvents([r.event_index]); } }, h('td', { class: 'mono' }, rel(r.ms)), h('td', { class: 'mono' }, r.origin), h('td', null, r.families.join(', ')))); }); t2.appendChild(b2); view.appendChild(h('div', { class: 'table-scroll' }, t2)); }
    // Typing and page content leaving the page: sensitive fields matched in memory at capture time, typed text sent before any click,
    // keystroke-request correlation, page HTML or images in outgoing bodies, session-recording services and page-capture scripts.
    var cc = M.deriveCaptureChannels ? M.deriveCaptureChannels(model, events) : null;
    if (cc) {
      var ccRows = [];
      cc.secrets.forEach(function (g) { ccRows.push({ ms: g.first_ms, what: 'Text typed into "' + g.field + '" (value not kept)', to: g.host || '—', how: (g.whole ? 'whole text' : 'up to ' + g.max_chars + ' of ' + g.value_length + ' characters') + ' · ' + Object.keys(g.encodings).join('; ') + ' · ' + Object.keys(g.wheres).join(', '), when: g.before_submit ? g.before_submit + ' of ' + g.count + ' before submit' : 'after submit', idx: g.event_indexes }); });
      (cc.hashes || []).forEach(function (g) { ccRows.push({ ms: g.first_ms, what: 'Hash of the text typed into "' + g.field + '"' + (g.sensitive ? ' (value not kept)' : ''), to: (g.host || '—') + (g.same_site === false ? ' · other site' : ''), how: g.algorithm + (g.normalised['trimmed and lower-cased'] ? ', trimmed and lower-cased' : '') + ' · ' + Object.keys(g.wheres).join(', '), when: g.count + ' request(s)' + (g.before_submit ? ' · ' + g.before_submit + ' before submit' : ''), idx: g.event_indexes }); });
      (cc.keys_one_by_one || []).forEach(function (k) { ccRows.push({ ms: k.ms, what: 'Keys typed into "' + k.field + '", one at a time', to: k.host + (k.same_site === false ? ' · other site' : ''), how: k.where.join(', ') + ' · each key alone within 1.5 s' + ((k.initiators || []).length ? ' · requested by ' + k.initiators.join('; ').replace(/^the document or stylesheet at /, 'the document or stylesheet ') : ''), when: k.keys + ' consecutive of ' + k.typed + ' keys' + (k.repeats ? ' (' + k.repeats + ' typed again, not sent again)' : ''), idx: k.event_indexes }); });
      (cc.keys_in_pieces || []).forEach(function (k) { ccRows.push({ ms: k.ms, what: 'Text typed into "' + k.field + '", in pieces', to: k.host + (k.same_site === false ? ' · other site' : ''), how: k.pieces + ' separate values, in order' + (k.case_differs ? ' · letters compared without case' : ''), when: k.matched + ' of ' + k.typed + ' characters', idx: k.event_indexes }); });
      cc.typed_while_typing.forEach(function (t) { ccRows.push({ ms: t.ms, what: 'Text typed into "' + t.field + '" (' + t.length + ' characters)', to: t.host + (t.same_site === false ? ' · other site' : ''), how: t.where + ' · ' + t.encoding, when: t.count + '× while typing' + (t.states_sent ? ' · ' + t.states_sent + ' of ' + t.states + ' states of the field' : ''), idx: t.event_indexes }); });
      (cc.typed_after_click || []).forEach(function (t) { ccRows.push({ ms: t.ms, what: 'Text typed into "' + t.field + '" (' + t.length + ' characters)', to: t.host + ' · other site', how: t.wheres.join(' and ') + ' · ' + t.encoding, when: t.count + '× after a click on the page', idx: t.event_indexes }); });
      (cc.words_after_action || []).forEach(function (g) { ccRows.push({ ms: g.ms, what: g.kind === 'click' ? 'Words on what was clicked (\u201c' + g.example + '\u201d' + (g.actions > 1 ? ' and ' + (g.actions - 1) + ' more' : '') + ')' : 'Text the analyst selected (' + g.length + ' characters)', to: g.host + ' · other site', how: g.wheres.join(' and '), when: g.requests + '× within 5 s after ' + (g.kind === 'click' ? 'the click' : 'the selection') + ' · by time only', idx: g.event_indexes }); });
      cc.keystroke_requests.forEach(function (k) { ccRows.push({ ms: k.ms, what: 'Keystrokes in "' + k.field + '"' + (k.sensitive ? ' (value not kept)' : ''), to: k.host + (k.same_site === false ? ' · other site' : ''), how: (k.socket ? 'socket frames' : 'requests') + ' within 1 s · correlation only', when: k.followed + ' of ' + k.keystrokes + ' keystrokes', idx: k.event_indexes }); });
      cc.page_content_sent.forEach(function (p) { ccRows.push({ ms: p.ms, what: p.kind === 'image' ? 'Image data (' + p.format + ', ' + bytes(p.bytes) + ')' : p.kind === 'html' ? 'Page HTML (' + bytes(p.bytes) + ')' : p.kind === 'markup' ? 'Page markup, a part of the page (about ' + bytes(p.bytes) + ' matched)' : p.kind === 'replay-events' ? 'Session-replay event stream (' + bytes(p.bytes) + ')' : p.kind === 'clarity-layout' ? 'Page layout, Microsoft Clarity format (' + bytes(p.bytes) + ')' : p.kind === 'contentsquare-events' ? 'Session recording, Contentsquare format' + (p.holds_tree ? ', with the page\u2019s elements' : '') + ' (' + bytes(p.bytes) + ')' : p.kind === 'fullstory-events' ? 'Session recording, FullStory format' + (p.holds_html ? ', with page HTML' : '') + ' (' + bytes(p.bytes) + ')' : p.kind === 'datadog-segment' ? 'Session recording, Datadog format' + (p.full_snapshot ? ', with a full snapshot' : '') + ' (' + bytes(p.bytes) + ')' : p.kind === 'logrocket-events' ? 'Session recording, LogRocket format (' + bytes(p.bytes) + ')' : p.kind === 'element-names' ? (p.separated ? 'Data with page element names as fields (' : p.as_values ? 'Data with page element names as values (' : 'Binary data with page element names (') + bytes(p.bytes) + ')' : 'Serialized page tree (' + bytes(p.bytes) + ')', to: p.host || '—', how: p.where + (p.encoding ? ' · ' + p.encoding : '') + (p.truncated ? ' · recorded body cut short' : ''), when: '', idx: [p.event_index] }); });
      (cc.page_captures || []).forEach(function (g) { var sent = g.sent.map(function (s) { return s.host + (s.same_site === false ? ' (other site)' : ''); }); ccRows.push({ ms: g.ms, what: g.kind === 'canvas' ? 'A ' + g.max_width + '×' + g.max_height + ' canvas turned into an image (image not kept)' : "The page's whole HTML read as text (" + bytes(g.max_length) + ', text not kept)', to: sent.length ? sent.join(', ') : '— (no large upload within 10 s)', how: g.apis.join(', ') + (g.script ? ' · ' + g.script.replace(/^[a-z]+:\/\//i, '').slice(0, 60) : '') + (sent.length ? ' · upload within 10 s, timing only' : ''), when: g.count + '×', idx: g.event_indexes.concat.apply([], [g.event_indexes].concat(g.sent.map(function (s) { return s.idx; }))) }); });
      (cc.secret_reads || []).forEach(function (r) { ccRows.push({ ms: r.ms, what: 'The value of a ' + r.field_kind + ' read by a script' + ((r.vias || []).indexOf('FormData') >= 0 ? ' through new FormData(form)' : '') + ' (value not kept)', to: (r.host || '—') + (r.same_site === false ? ' · other site' : ''), how: (r.script || 'script address not reported').replace(/^[a-z]+:\/\//i, '').slice(0, 70) + (r.field_names.length ? ' · \u201c' + r.field_names.join('\u201d, \u201c') + '\u201d' : ''), when: r.reads >= 1000 ? '1,000+ reads' : r.reads >= 100 ? '100+ reads' : r.reads >= 10 ? '10+ reads' : '1+ read', idx: r.event_indexes }); });
      (cc.typing_listeners || []).filter(function (g) { return g.same_site === false; }).forEach(function (g) { var through = g.only_other_site === false; var hs = through && g.other_hosts && g.other_hosts.length ? g.other_hosts.join(', ') : g.host; ccRows.push({ ms: g.ms, what: through ? 'A key listener was added by a call that went through scripts of another site (' + g.types.join(', ') + ')' : 'A script asked to hear typing (' + g.types.join(', ') + ')', to: hs + ' · other site', how: 'on the ' + g.targets.join(', ') + (through ? ' · the stack does not show which script chose to add it' : ' · listener only, not what it did'), when: '', idx: g.event_indexes }); });
      (cc.typed_stored || []).forEach(function (g) { ccRows.push({ ms: g.ms, what: 'Text typed into "' + g.field + '" kept by a script (value not kept)', to: g.place + ' (in the browser)', how: Object.keys(g.encodings).join('; '), when: g.whole ? 'whole text' : 'first ' + g.max_chars + ' of ' + g.value_length + ' characters', idx: g.event_indexes }); });
      (cc.copies_replaced || []).forEach(function (c) { ccRows.push({ ms: c.ms, what: c.relation === 'the selection with text added' ? 'A copy with text added by the page' : c.relation === 'nothing was selected' ? 'Text the page put on the clipboard at a copy with nothing selected' : 'A copy replaced by the page' + (c.selection_kind ? ' (' + c.selection_kind + ')' : ''), to: 'the clipboard (held by the recorder)', how: c.selection_length + ' characters selected' + (c.selection_kind ? ', ' + c.selection_kind : '') + ' \u2192 ' + c.written_length + ' written' + (c.written_kind ? ', ' + c.written_kind : '') + (c.method ? ' \u00b7 ' + c.method : ''), when: '', idx: c.event_indexes }); });
      (cc.clipboard_sent || []).forEach(function (g) { ccRows.push({ ms: g.ms, what: 'Clipboard text a page read (' + g.length + ' characters, text not kept)', to: (g.host || '\u2014') + (g.other_site ? ' \u00b7 other site' : ''), how: Object.keys(g.encodings).join('; ') + ' \u00b7 ' + Object.keys(g.wheres).join(', '), when: (g.whole ? 'whole text' : 'first ' + g.max_chars + ' characters') + ' \u00b7 ' + g.count + ' request(s)', idx: g.event_indexes }); });
      (cc.page_text_sent || []).forEach(function (g) { ccRows.push({ ms: g.ms, what: 'Text shown on ' + (g.page_host || 'the page') + (g.in_pieces && g.in_pieces === g.count ? ' (up to ' + g.max_pieces + ' separate runs, about ' + g.max_piece_chars + ' characters, text not kept)' : ' (about ' + g.max_chars + ' of ' + g.page_text_length + ' characters, text not kept)'), to: (g.host || '\u2014') + (g.other_site ? ' \u00b7 other site' : ''), how: Object.keys(g.encodings).join('; ') + ' \u00b7 ' + Object.keys(g.wheres).join(', ') + ' \u00b7 matched against the recorder\u2019s DOM snapshots', when: g.count + ' payload(s)' + (g.after ? ' \u00b7 ' + g.after + ' matched after a later snapshot' : ''), idx: g.event_indexes }); });
      cc.replay_services.forEach(function (s) { ccRows.push({ ms: s.ms, what: 'Session-recording service: ' + s.service, to: s.hosts.join(', '), how: s.requests + ' request(s)' + (s.bytes_sent ? ' · ' + bytes(s.bytes_sent) + ' in bodies' : ''), when: '', idx: s.event_indexes }); });
      cc.capture_libraries.forEach(function (l) { ccRows.push({ ms: l.ms, what: 'Page-capture script: ' + l.library, to: '—', how: 'loaded', when: '', idx: l.event_indexes }); });
      ccRows.sort(function (a, b) { return (a.ms || 0) - (b.ms || 0); });
      var traces = typingTraces(cc).concat(valueTraces(d)).sort(function (a, b) { return (a.ms || 0) - (b.ms || 0); });
      view.appendChild(h('div', { class: 'head', style: { borderTop: '1px solid var(--line)' } }, h('h2', null, 'Typing and page content leaving the page (' + ccRows.length + ')'), h('p', { class: 'note' }, 'Text typed into password, code and card fields is never kept; the recorder compares it in memory with what the page sends and records only that it matched, how much, and where it went. "While typing" means no click or submit on the tab in between. Hash rows are a SHA-256, SHA-1 or MD5 of the typed text found in what the page sent (neither is kept). "One at a time" rows cite each key next to the request that carried it. Keystroke rows are time correlation only. Page HTML and image data are found in request bodies and socket frames the recorder could read. "Text shown on" rows: the visible text of the recorder\u2019s own DOM snapshots of that tab, found in what the page sent (text added after the last snapshot is not known).')));
      if (traces.length) { var tsec = h('section', { class: 'traces', 'aria-label': 'Value traces' }, h('h3', { class: 'traces-h' }, 'How values left the page (' + traces.length + ')'), h('p', { class: 'note traces-note' }, 'Each strip is one value (or one field) and one destination. Top line: where it came from, in time: key presses for typed text, a ring where a cookie was set or sent, a page address loaded, a redirect made. Bottom line: the requests that carried it. A line joins each to the request that carried it; a bracket marks the characters one request carried. Select a request mark to open its evidence.')); traces.forEach(function (t) { var el = traceStrip(t); if (el) tsec.appendChild(el); }); traceSlot.appendChild(tsec); }
      if (!ccRows.length) view.appendChild(h('p', { class: 'note', style: { padding: '12px 16px' } }, 'None found in the recorded traffic. Data sent in a form the recorder cannot read (encrypted, or binary other than gzip and zlib) would not show here.'));
      else { var t3 = h('table', { class: 'table flows' }, h('thead', null, h('tr', null, ['First seen', 'What', 'Sent to', 'How', 'When'].map(function (c) { return h('th', null, c); })))); var b3 = h('tbody'); ccRows.forEach(function (r) { b3.appendChild(h('tr', { class: 'clickable', tabindex: '0', onclick: function () { selectEntityEvents(r.idx); }, onkeydown: function (ev) { if (ev.key === 'Enter') selectEntityEvents(r.idx); } }, h('td', { class: 'mono' }, rel(r.ms)), h('td', null, r.what), h('td', { class: 'mono' }, r.to), h('td', null, r.how), h('td', null, r.when))); }); t3.appendChild(b3); view.appendChild(h('div', { class: 'table-scroll' }, t3)); }
    }
    return view;
  }
  function healthView() {
    var view = h('div', { class: 'view' }, viewHead('Capture health', 'Each acquisition source reports its own status. ' + (manifest.acquisition && manifest.acquisition.completeness_note || 'A valid hash chain proves package integrity since capture, not source completeness.')));
    var sources = Object.keys(health.sources || {}).map(function (k) { return health.sources[k]; });
    var inc = incompleteSources();
    if (manifest.sample) { view.appendChild(h('p', { class: 'sample-banner', role: 'note' }, h('b', null, 'Sample case. '), 'Nothing was recorded, so there are no acquisition sources and no capture health to show.')); return view; }
    view.appendChild(h('div', { class: 'health-summary' + (inc.length ? ' warn' : '') }, inc.length ? [h('b', null, inc.length + ' of ' + sources.length + ' sources ' + (inc.length === 1 ? 'is' : 'are') + ' not complete. '), 'The other ' + (sources.length - inc.length) + ' were captured. ', h('ul', null, inc.map(function (s) { return h('li', null, h('code', null, s.source_id), ' (' + (s.description || 'no description') + '): ' + String(s.reason || s.status).replace(/-/g, ' ')); }))] : h('b', null, 'All ' + sources.length + ' sources were captured.')));
    var table = h('table', { class: 'table' }, h('thead', null, h('tr', null, h('th', null, 'Source'), h('th', null, 'Status'), h('th', null, 'Reason'), h('th', null, 'Scope'), h('th', null, 'Counters'), h('th', null, 'History'))));
    var tb = h('tbody'); sources.forEach(function (s) { tb.appendChild(h('tr', null, h('td', { class: 'wrap' }, h('b', { class: 'mono' }, s.source_id), h('div', { class: 'note' }, s.description || '')), h('td', null, statusChip(s.status)), h('td', { class: 'wrap' }, s.reason || ''), h('td', null, s.scope || ''), h('td', { class: 'mono wrap' }, Object.keys(s.counters || {}).map(function (k) { return k + '=' + s.counters[k]; }).join('  ')), h('td', { class: 'wrap note' }, (s.history || []).map(function (x) { return x.status + (x.reason ? ' (' + x.reason + ')' : ''); }).join(' → ')))); });
    table.appendChild(tb); view.appendChild(h('div', { class: 'table-wrap', style: { flex: 'none', maxHeight: '45vh' } }, table));
    var issues = health.issues || []; view.appendChild(h('div', { class: 'head', style: { borderTop: '1px solid var(--line)' } }, h('h2', null, 'Issues (' + issues.length + ')')));
    var il = h('ul', { class: 'limits' }); issues.forEach(function (i) { il.appendChild(h('li', null, h('code', null, i.source_id), ' · ' + i.message + (i.request_id ? ' · request ' + i.request_id : '') + (i.tab_id ? ' · tab ' + i.tab_id : ''))); }); if (!issues.length) il.appendChild(h('li', null, 'No source issues were recorded.')); view.appendChild(il);
    var counters = health.counters || {}; view.appendChild(h('div', { class: 'head', style: { borderTop: '1px solid var(--line)' } }, h('h2', null, 'Counters')));
    view.appendChild(h('div', { class: 'cards' }, Object.keys(counters).map(function (k) { return h('div', { class: 'stat' }, h('b', null, String(counters[k])), h('span', null, k.replace(/_/g, ' '))); })));
    view.appendChild(h('div', { class: 'head', style: { borderTop: '1px solid var(--line)' } }, h('h2', null, 'Limitations')));
    var ll = h('ul', { class: 'limits' }); (manifest.limitations || []).forEach(function (l) { ll.appendChild(h('li', null, l)); }); view.appendChild(ll);
    return view;
  }
  function csv(rows, columns) { var escapeCell = function (v) { v = v === undefined || v === null ? '' : String(Array.isArray(v) ? v.join(' ') : v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return /[",\n\r\t']/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }; return [columns.join(',')].concat(rows.map(function (r) { return columns.map(function (c) { return escapeCell(r[c]); }).join(','); })).join('\n'); }
  /** One row per indicator, with how the session came by it. Values are exact; the defanged column is for pasting into mail and tickets. */
  // address form for copies and CSV exports: defanged unless the analyst chose exact (a change of form, so every file says which)
  function iocForm() { return layoutPref('fwr-ioc-form', 'defanged') === 'exact' ? 'exact' : 'defanged'; }
  function iocDefang(v) { var s = String(v || ''); if (!s || iocForm() === 'exact') return s; var m = s.match(/^([a-z][a-z0-9+.-]*):\/\/([^\/?#]*)(.*)$/i); return m ? m[1].replace(/^http/i, 'hxxp') + '://' + m[2].replace(/\./g, '[.]') + m[3] : s.replace(/\./g, '[.]'); }
  function iocText(t) { return iocForm() === 'exact' ? String(t || '') : String(t || '').replace(/\b(https?|wss?|ftp):\/\/[^\s"'<>]+/gi, function (u) { return iocDefang(u); }); }
  function caseSha() { return (window.FWR_CASE && window.FWR_CASE.manifestSha256) || ''; }
  function allIndicators(ind) {
    var rows = []; var seen = {}; var iso = function (ms) { return isFinite(ms) ? new Date(ms).toISOString() : ''; };
    var dfg = function (v) { var m = String(v).match(/^([a-z][a-z0-9+.-]*):\/\/([^\/?#]*)(.*)$/i); return m ? m[1].replace(/^http/i, 'hxxp') + '://' + m[2].replace(/\./g, '[.]') + m[3] : String(v).replace(/\./g, '[.]'); };
    var add = function (type, value, context, ms, count) { value = String(value || ''); if (!value || seen[type + '|' + value]) return; seen[type + '|' + value] = true; rows.push({ type: type, value: value, defanged: /hash|sha256/.test(type) ? value : dfg(value), context: context, first_seen_utc: iso(ms), count: count === undefined ? '' : count, case_id: manifest.case_id || '' }); };
    ind.hosts.forEach(function (x) { add('domain', x.host, 'contacted by the pages', x.first_ms, x.requests); });
    ind.ips.forEach(function (x) { add(String(x.ip).indexOf(':') >= 0 ? 'ipv6' : 'ipv4', x.ip, 'server address for ' + (x.hosts || []).join(' '), x.first_ms, x.responses); });
    ind.urls.forEach(function (x) { add('url', x.url, 'page visited', x.first_ms, x.visits); });
    var contacted = {}; ind.hosts.forEach(function (x) { contacted[String(x.host).toLowerCase()] = true; });
    events.forEach(function (e) { if (!Array.isArray(e.stage2_urls)) return; e.stage2_urls.forEach(function (u) { add('url', /^[a-z][a-z0-9+.-]*:\/\//i.test(u) ? u : u, 'named in a staged clipboard command', e._ms); var hst = ''; try { hst = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(u) ? u : 'http://' + u).hostname.toLowerCase(); } catch (_) { hst = ''; } if (hst) add('domain', hst, contacted[hst] ? 'contacted by the pages' : 'named in a staged clipboard command, never contacted', e._ms); }); (e.ip_literals || []).forEach(function (ip) { add(String(ip).indexOf(':') >= 0 ? 'ipv6' : 'ipv4', ip, 'named in a staged clipboard command', e._ms); }); });
    ind.files.forEach(function (x) { if (x.sha256) add('file-sha256', x.sha256, 'downloaded file ' + (x.filename || '') + (x.url ? ' from ' + x.url : ''), x.ms || x.first_ms); });
    ind.clipboard.forEach(function (x) { if (x.content_hash && x.flagged) add('clipboard-sha256', x.content_hash, 'text a page put on the clipboard (' + (x.classification || 'text') + ', ' + (x.content_length || 0) + ' characters)', x.ms); });
    (ind.rpc || []).forEach(function (x) { if (x.contract) add('contract-address', x.contract, 'smart contract read by the page', x.first_ms || x.ms); });
    return rows;
  }
  function downloadText(name, text, type) { var blob = new Blob([text], { type: type || 'text/plain' }); var a = h('a', { href: URL.createObjectURL(blob), download: name }); document.body.appendChild(a); a.click(); a.remove(); }
  function indicatorsView() {
    var ind = indicators; var sum = ind.summary;
    var view = h('div', { class: 'view' }, viewHead('Indicators derived from the journal', 'Hosts, addresses, visited URLs, files, clipboard content, credential-like inputs, redirects, popups and permission requests, extracted from the authoritative event stream. Derived for triage; cite the journal events, not this table.'));
    var tiles = h('div', { class: 'cards', style: { gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))' } }, [['hosts contacted', sum.hosts], ['mic/camera captures', sum.captures], ['public hosts', sum.public_hosts], ['remote IPs', sum.ips], ['URLs visited', sum.urls], ['files captured', sum.files], ['flagged clipboard', sum.clipboard_flagged], ['credential inputs', sum.credential_inputs], ['redirects', sum.redirects], ['popups', sum.popups], ['sockets', sum.sockets], ['permission asks', sum.permissions], ['JSON-RPC calls', sum.rpc], ['wallet signing', sum.rpc_sensitive]].map(function (x) { return h('div', { class: 'stat' }, h('b', null, String(x[1])), h('span', null, x[0])); }));
    view.appendChild(tiles);
    var observations = M.deriveObservations(model, events, ind); if (typeof M.orderObservations === 'function') observations = M.orderObservations(observations); /* The same order as the Overview */
    var obsWrap = h('div', { style: { padding: '0 16px 6px' } }, h('h2', { style: { margin: '6px 0 2px', fontSize: '15px' } }, 'Observations (' + observations.length + ')'), h('p', { class: 'note', style: { marginBottom: '8px' } }, 'Rules that matched something in the journal. Each one opens the events behind it. They are not verdicts about a site or a person.'));
    if (!observations.length) obsWrap.appendChild(h('p', { class: 'note' }, 'No observation rule matched.'));
    var obsList = h('div', { style: { display: 'grid', gap: '6px' } });
    observations.slice(0, 60).forEach(function (o) { obsList.appendChild(h('div', { class: 'card', style: { display: 'grid', gridTemplateColumns: '90px 1fr auto', gap: '10px', alignItems: 'start', padding: '10px 12px' } }, h('span', { class: 'status', 'data-s': o.weight === 'high' ? 'dropped' : o.weight === 'notable' ? 'partial' : 'captured', style: { justifySelf: 'start' } }, o.weight), h('div', { style: { minWidth: 0 } }, h('b', { style: { display: 'block', fontSize: '12.5px' } }, o.title), h('span', { class: 'note', style: { overflowWrap: 'anywhere' } }, o.detail), o.tab_id ? h('span', { class: 'note' }, ' · ' + tabLabel(o.tab_id)) : null), h('div', { style: { display: 'flex', gap: '4px', flexWrap: 'wrap', justifyContent: 'flex-end' } }, o.event_indexes.slice(0, 4).map(function (i) { return h('button', { class: 'btn sm', title: events[i].type + ' ' + rel(events[i]._ms), onclick: function () { selectEntityEvents([i]); } }, events[i].type === 'main-world-hook-event' && events[i].hook_event_name ? events[i].hook_event_name : events[i].type); })))); });
    obsWrap.appendChild(obsList); view.appendChild(obsWrap);
    var formName = 'fwr-ioc-form-' + Math.random().toString(36).slice(2, 8); var formRadio = function (val, label) { var r = h('input', { type: 'radio', name: formName, value: val, onchange: function () { setLayoutPref('fwr-ioc-form', val); } }); r.checked = iocForm() === val; return h('label', { class: 'ioc-form-opt' }, r, ' ', label); };
    view.appendChild(h('div', { class: 'ioc-form', role: 'radiogroup', 'aria-label': 'Address form in copies and CSV exports' }, h('span', { class: 'ioc-form-k' }, 'Addresses in copies and CSV exports'), formRadio('defanged', 'Defanged (hxxp, [.]), the default'), formRadio('exact', 'Exact, as recorded (can become live links)'), h('span', { class: 'note' }, 'Every CSV row carries the case ID, the manifest SHA-256 and the form used; the copied list holds the addresses only. The JSON export always holds exact values.')));
    view.appendChild(h('div', { style: { padding: '0 16px 10px', display: 'flex', gap: '8px', flexWrap: 'wrap' } }, h('button', { class: 'btn sm', onclick: function () { downloadText((manifest.case_id || 'case') + '-indicators.json', JSON.stringify({ case_id: manifest.case_id, manifest_sha256: caseSha() || undefined, generated_from: 'events.ndjson.gz', derived: true, address_form: 'exact, as recorded', indicators: ind, observations: observations }, null, 2), 'application/json'); } }, 'Export JSON'), h('button', { class: 'btn sm primary', title: 'Every indicator from this session in one file: hosts contacted, hosts and addresses a staged command named, IP addresses, visited URLs, file hashes and clipboard hashes', onclick: function () { downloadText((manifest.case_id || 'case') + '-indicators.csv', csv(allIndicators(ind).map(function (r) { var addr = /^(domain|url|ipv4|ipv6)$/.test(r.type); return Object.assign({}, r, { value: addr ? iocDefang(r.value) : r.value, defanged: addr ? r.defanged : r.value, form: addr ? iocForm() : 'as recorded', context: iocText(r.context), manifest_sha256: caseSha() }); }), ['type', 'value', 'defanged', 'form', 'context', 'first_seen_utc', 'count', 'case_id', 'manifest_sha256']), 'text/csv'); } }, 'All indicators CSV'), h('button', { class: 'btn sm', onclick: function () { downloadText((manifest.case_id || 'case') + '-hosts.csv', csv(ind.hosts.map(function (x) { return Object.assign({}, x, { tls_issuer: x.tls ? x.tls.issuer : '', host: iocDefang(x.host), origin: iocDefang(x.origin), ips: (x.ips || []).map(iocDefang), form: iocForm(), case_id: manifest.case_id || '', manifest_sha256: caseSha() }); }), ['origin', 'host', 'brand', 'brand_asset', 'requests', 'failed', 'address_spaces', 'ips', 'statuses', 'servers', 'cdns', 'last_modified_min', 'last_modified_max', 'tls_issuer', 'cookies_set', 'resource_types', 'first_ms', 'form', 'case_id', 'manifest_sha256']), 'text/csv'); } }, 'Hosts CSV'), h('button', { class: 'btn sm', onclick: function () { downloadText((manifest.case_id || 'case') + '-files.csv', csv(ind.files.map(function (x) { return Object.assign({}, x, { url: iocDefang(x.url), form: iocForm(), case_id: manifest.case_id || '', manifest_sha256: caseSha() }); }), ['filename', 'sha256', 'size', 'mime_type', 'url', 'tab_id', 'form', 'case_id', 'manifest_sha256']), 'text/csv'); } }, 'Files CSV'), h('button', { class: 'btn sm', onclick: function () { window.print(); }, title: 'Print this view as a case summary (indicators, counts, tables)' }, 'Print summary'), h('button', { class: 'btn sm', onclick: function () { copyText(ind.hosts.map(function (x) { return iocDefang(x.host); }).concat(ind.ips.map(function (x) { return iocDefang(x.ip); })).concat(ind.files.map(function (x) { return x.sha256; })).filter(Boolean).join('\n')); } }, 'Copy IOC list')));
    function section(title, body) { view.appendChild(h('div', { class: 'head', style: { borderTop: '1px solid var(--line)' } }, h('h2', null, title))); view.appendChild(body); }
    function simpleTable(rows, columns, onRow) { return fqTable(rows, columns, onRow, { empty: h('p', { class: 'note', style: { padding: '12px 16px' } }, 'None observed.'), wrapClass: 'table-wrap', wrapStyle: { flex: 'none', maxHeight: '40vh' } }); }
    var contacted = {}; ind.hosts.forEach(function (x) { contacted[String(x.host || '').toLowerCase()] = true; });
    var named = {}; events.forEach(function (e, i) { if (!Array.isArray(e.stage2_urls)) return; e.stage2_urls.forEach(function (u) { var hst = ''; try { hst = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(u) ? u : 'http://' + u).hostname.toLowerCase(); } catch (_) { hst = ''; } if (!hst || contacted[hst]) return; var row = named[hst] || (named[hst] = { host: hst, urls: [], event_index: i, ms: e._ms }); if (row.urls.indexOf(u) < 0) row.urls.push(u); }); });
    var namedList = Object.keys(named).map(function (k) { return named[k]; }); ind.referenced_hosts = namedList.map(function (r) { return { host: r.host, urls: r.urls, source: 'staged clipboard command', contacted: false }; });
    if (namedList.length) section('Named in a staged command, never contacted (' + namedList.length + ')', h('div', null, h('p', { class: 'note', style: { padding: '0 16px 8px' } }, 'The page did not load these; the command it staged would. They are the next-stage infrastructure, and belong on a block list as much as the hosts above.'), simpleTable(namedList, [['Seen', function (r) { return rel(r.ms); }, 'mono'], ['Host', function (r) { return r.host; }, 'mono'], ['As written in the command', function (r) { return r.urls.join('  '); }, 'mono']], function (r) { selectEntityEvents([r.event_index]); })));
    section('Hosts (' + ind.hosts.length + ')', simpleTable(ind.hosts, [['First seen', function (r) { return rel(r.first_ms); }, 'mono'], ['Origin', function (r) { return r.origin; }, 'mono'], ['Brand', function (r) { return r.brand ? h('span', { class: 'status', 'data-s': 'captured' }, r.brand) : r.brand_asset ? h('span', { class: 'status', 'data-s': 'partial' }, r.brand_asset + ' assets') : ''; }], ['Requests', function (r) { return r.requests; }, 'num'], ['Failed', function (r) { return r.failed || ''; }, 'num'], ['Address space', function (r) { return r.address_spaces.join(', '); }], ['IPs', function (r) { return r.ips.join(', '); }, 'mono'], ['Statuses', function (r) { return r.statuses.join(' '); }, 'mono'], ['Server / CDN', function (r) { return r.servers.concat(r.cdns).join(' · '); }, 'mono'], ['Last modified', function (r) { return r.last_modified_min ? (r.last_modified_min.slice(0, 10) + (r.last_modified_max !== r.last_modified_min ? ' → ' + r.last_modified_max.slice(0, 10) : '')) : ''; }, 'mono'], ['TLS issuer', function (r) { return r.tls ? (r.tls.issuer || '') : ''; }, 'mono'], ['Cookies set', function (r) { return r.cookies_set.join(', '); }, 'mono'], ['Types', function (r) { return r.resource_types.join(', '); }], ['Tabs', function (r) { return r.tab_ids.map(tabLabel).join(', '); }]], function (r) { state.filters.query = r.host; state.view = 'timeline'; render(); }));
    section('Blockchain / JSON-RPC calls (' + ind.rpc.length + ', ' + sum.rpc_sensitive + ' signing)', simpleTable(ind.rpc, [['Time', function (r) { return rel(r.ms); }, 'mono'], ['Transport', function (r) { return r.transport + ' ' + r.direction; }], ['Endpoint', function (r) { return r.host || r.url; }, 'mono'], ['Family', function (r) { return r.chain_family; }], ['Method', function (r) { return r.sensitive ? h('span', { class: 'status', 'data-s': 'dropped' }, r.method) : (r.method || r.kind); }, 'mono'], ['Params / result', function (r) { return short(r.params_preview || r.result_preview || (r.error ? 'error ' + r.error.code + ' ' + r.error.message : ''), 110); }, 'mono'], ['Transaction', function (r) { return r.transaction ? 'to ' + (r.transaction.to || '?') + ' · value ' + (r.transaction.value || '0x0') + (r.transaction.data_selector ? ' · ' + r.transaction.data_selector : '') : r.chain ? 'chain ' + (r.chain.chain_name || r.chain.chain_id || '') : ''; }, 'mono'], ['Tab', function (r) { return tabLabel(r.tab_id); }]], function (r) { selectEntityEvents([r.event_index]); }));
    section('Remote addresses (' + ind.ips.length + ')', simpleTable(ind.ips, [['First seen', function (r) { return rel(r.first_ms); }, 'mono'], ['IP', function (r) { return r.ip; }, 'mono'], ['Space', function (r) { return r.address_space; }], ['Ports', function (r) { return r.ports.join(', '); }, 'mono'], ['Hosts', function (r) { return r.hosts.join(', '); }, 'mono'], ['Responses', function (r) { return r.responses; }, 'num']], function (r) { state.filters.query = r.ip; state.view = 'timeline'; render(); }));
    section('URLs visited (' + ind.urls.length + ')', simpleTable(ind.urls, [['First', function (r) { return rel(r.first_ms); }, 'mono'], ['URL', function (r) { return r.url; }, 'mono'], ['Visits', function (r) { return r.visits; }, 'num'], ['Status', function (r) { return r.status || ''; }, 'num'], ['Tabs', function (r) { return r.tab_ids.map(tabLabel).join(', '); }]], function (r) { state.filters.query = r.url; state.view = 'timeline'; render(); }));
    section('Redirect chain (' + ind.redirects.length + ')', simpleTable(ind.redirects, [['Time', function (r) { return rel(r.ms); }, 'mono'], ['From', function (r) { return r.from; }, 'mono'], ['Status', function (r) { return r.status; }, 'num'], ['To', function (r) { return r.to; }, 'mono'], ['Tab', function (r) { return tabLabel(r.tab_id); }]], function (r) { selectEntityEvents([r.event_index]); }));
    section('Files captured (' + ind.files.length + ')', simpleTable(ind.files, [['Time', function (r) { return rel(r.ms); }, 'mono'], ['File', function (r) { return r.filename; }, 'mono'], ['SHA-256', function (r) { return r.sha256; }, 'mono'], ['Bytes', function (r) { return bytes(r.size); }, 'num'], ['MIME', function (r) { return r.mime_type || ''; }], ['Source URL', function (r) { return r.url; }, 'mono'], ['Artifact', function (r) { return artifactLink(r.artifact_id); }]], function (r) { selectEntityEvents([r.event_index]); }));
    section('Clipboard activity (' + ind.clipboard.length + ', ' + sum.clipboard_flagged + ' flagged)', simpleTable(ind.clipboard, [['Time', function (r) { return rel(r.ms); }, 'mono'], ['Event', function (r) { return r.type; }, 'mono'], ['Phase', function (r) { return r.phase + (r.outcome ? ' · ' + r.outcome : ''); }], ['Classification', function (r) { return r.flagged ? h('span', { class: 'status', 'data-s': 'dropped' }, r.classification) : r.classification; }], ['Length', function (r) { return r.content_length; }, 'num'], ['Hash', function (r) { return String(r.content_hash || '').slice(0, 16); }, 'mono'], ['Text', function (r) { return r.plaintext_retained ? 'kept' : 'not kept'; }], ['Page', function (r) { return short(r.page_url || '', 60); }, 'mono']], function (r) { selectEntityEvents([r.event_index]); }));
    section('Credential-like inputs (' + ind.credential_inputs.length + ')', simpleTable(ind.credential_inputs, [['Time', function (r) { return rel(r.ms); }, 'mono'], ['Field', function (r) { return r.field; }, 'mono'], ['Type', function (r) { return r.type; }], ['Length', function (r) { return r.length; }, 'num'], ['Page', function (r) { return short(r.page_url || '', 60); }, 'mono'], ['Tab', function (r) { return tabLabel(r.tab_id); }]], function (r) { selectEntityEvents([r.event_index]); }));
    section('Popups (' + ind.popups.length + ')', simpleTable(ind.popups, [['Time', function (r) { return rel(r.ms); }, 'mono'], ['Popup', function (r) { return r.popup_id; }, 'mono'], ['URL', function (r) { return r.url; }, 'mono'], ['Disposition', function (r) { return r.disposition; }], ['Relation', function (r) { return r.relation_confidence; }], ['Opener', function (r) { return tabLabel(r.opener_tab_id); }]], function (r) { selectEntityEvents([r.event_index]); }));
    var lookups = M.deriveDoh(model, events);
    if (lookups.length) section('Names resolved over HTTPS (' + lookups.length + ')', simpleTable(lookups, [['Time', function (r) { return rel(r.ms); }, 'mono'], ['Name and type', function (r) { return r.questions.length ? r.questions.map(function (q) { return q.name + ' ' + q.type; }).join(', ') : 'not readable from the request'; }, 'mono'], ['Resolver', function (r) { return r.resolver + ' (' + (r.form === 'wire' ? 'DNS message, ' + (r.method || 'GET') : 'JSON') + ')'; }, 'mono'], ['Answer', function (r) { return !r.answered ? 'answer not held' : r.answers.length ? r.answers.map(function (a) { return a.type + ' ' + a.data; }).join(', ') : 'no records (' + (r.rcode || '') + ')'; }, 'mono'], ['Contacted afterwards', function (r) { return r.contacts.length ? r.contacts.map(function (c) { return c.host + ' (' + c.why + ', ' + c.count + (c.failed ? ', ' + c.failed + ' did not complete' : '') + ')'; }).join('; ') : 'nothing recorded'; }], ['Asked by', function (r) { return r.caller ? (r.caller.fn || 'code') + ' ' + (r.caller.url || 'script with no file address') + ':' + r.caller.line : ''; }, 'mono']], function (r) { selectEntityEvents([r.request_index].concat(r.answer_index !== null ? [r.answer_index] : []).concat(r.contacts.reduce(function (a, c) { return a.concat(c.event_indexes.slice(0, 3)); }, []))); }));
    section('Sockets (' + ind.sockets.length + ')', simpleTable(ind.sockets, [['Time', function (r) { return rel(r.first_ms); }, 'mono'], ['Transport', function (r) { return r.transport; }], ['URL', function (r) { return r.url; }, 'mono'], ['Frames', function (r) { return r.frames; }, 'num'], ['Tab', function (r) { return tabLabel(r.tab_id); }]], function (r) { selectEntityEvents([r.event_index]); }));
    section('Permission and device requests (' + ind.permissions.length + ', ' + ind.permissions.filter(function (p) { return p.granted; }).length + ' granted)', simpleTable(ind.permissions, [['First', function (r) { return rel(r.first_ms); }, 'mono'], ['Permission', function (r) { return r.permission; }], ['Origin', function (r) { return r.origin; }, 'mono'], ['Decision', function (r) { return h('span', { class: 'status', 'data-s': r.granted ? 'partial' : 'captured' }, r.decision); }], ['Decided by', function (r) { return r.decided_by; }], ['Simulated', function (r) { return r.simulated ? (r.simulated.kind === 'geolocation' ? (r.simulated.label || 'custom') + ' ' + r.simulated.latitude + ',' + r.simulated.longitude : 'synthetic devices') : ''; }, 'mono'], ['Latency', function (r) { return typeof r.latency_ms === 'number' ? Math.round(r.latency_ms / 1000) + ' s' : ''; }, 'num'], ['Count', function (r) { return r.count; }, 'num'], ['Observed use', function (r) { if (!r.usage || !r.usage.length) return h('span', { class: 'note' }, r.granted ? 'none observed' : ''); return r.usage.map(function (u) { return u.label + (u.duration_ms ? ' ' + dur(u.duration_ms) : '') + (u.status && u.status !== 'n/a' ? ' · ' + u.status : '') + (u.count && !u.duration_ms ? ' ×' + u.count : ''); }).join('; '); }]], function (r) { selectEntityEvents([r.grant_event_index !== null ? r.grant_event_index : r.event_index]); }));
    section('Capability usage: grant → use → release (' + ind.capability_usage.length + (sum.captures_live ? ', ' + sum.captures_live + ' still live at case end' : '') + ')', simpleTable(ind.capability_usage, [['Started', function (r) { return rel(r.started_ms); }, 'mono'], ['Capability', function (r) { return r.label; }], ['Origin', function (r) { return r.origin || r.page_url || ''; }, 'mono'], ['Tab', function (r) { return r.tab_id || ''; }, 'mono'], ['Grant', function (r) { return r.anomaly ? h('span', { class: 'status', 'data-s': 'unavailable' }, 'no journaled grant') : r.granted ? h('span', { class: 'status', 'data-s': 'partial' }, typeof r.grant_ms === 'number' ? rel(r.grant_ms) : 'granted') : h('span', { class: 'note' }, 'n/a'); }], ['Ended', function (r) { return r.ended_ms ? rel(r.ended_ms) : r.status === 'live-at-case-end' ? h('span', { class: 'status', 'data-s': 'unavailable' }, 'live at case end') : r.status === 'n/a' ? '' : rel(r.last_seen_ms); }, 'mono'], ['Duration', function (r) { return typeof r.duration_ms === 'number' && r.duration_ms ? dur(r.duration_ms) + (r.status === 'live-at-case-end' ? '+' : '') : ''; }, 'num'], ['Detail', function (r) { if (r.capability === 'capture') return (r.source || '') + ' · ' + r.tracks + ' track(s)' + (r.end_reason ? ' · ' + r.end_reason : '') + (r.simulated ? ' · synthetic device' : ''); if (r.capability === 'geolocation') return r.calls + ' call(s) · ' + r.deliveries + ' position(s)' + (r.watches ? ' · ' + r.watches + ' watch(es)' : '') + (r.positions && r.positions[0] ? ' · ' + r.positions[0].latitude + ',' + r.positions[0].longitude + (r.simulated ? ' (simulated)' : '') : ''); return r.count + ' shown'; }], ['Media sinks', function (r) { return r.capability === 'capture' ? (r.sinks.length ? r.sinks.join(', ') + (r.recorder_bytes ? ' · ' + bytes(r.recorder_bytes) + ' recorded' : '') : 'none observed') : ''; }]], function (r) { selectEntityEvents(r.event_indices); }));
    var chn = ind.channels;
    section('WebRTC peer connections (' + chn.webrtc.length + ')', simpleTable(chn.webrtc, [['Opened', function (r) { return rel(r.first_ms); }, 'mono'], ['Origin', function (r) { return r.origin; }, 'mono'], ['ICE / TURN', function (r) { return r.ice_servers.length ? r.ice_servers.map(function (s) { return s.urls.join(' ') + (s.has_credential ? ' 🔑' : ''); }).join('; ').replace(/🔑/g, '(cred)') : 'none'; }, 'mono'], ['Data channels', function (r) { return r.channel_list.map(function (c) { return c.label + ' (' + c.origin + ')'; }).join(', '); }], ['Sent', function (r) { return bytes(r.bytes_sent) + ' / ' + r.messages_sent; }, 'num'], ['Received', function (r) { return bytes(r.bytes_received) + ' / ' + r.messages_received; }, 'num'], ['Remote', function (r) { return r.remote ? r.remote.address + ':' + r.remote.port + ' ' + (r.remote.type || '') : (r.candidates.length ? r.candidates.length + ' candidate(s)' : ''); }, 'mono'], ['Flags', function (r) { return [r.turn ? 'TURN' : '', r.exfil_like ? 'credential-like payload' : '', r.closed ? 'closed' : 'open at end'].filter(Boolean).join(' · '); }]], function (r) { selectEntityEvents(r.event_indices); }));
    section('Cross-context messages (' + chn.messages.length + ')', simpleTable(chn.messages, [['First', function (r) { return rel(r.first_ms); }, 'mono'], ['Via', function (r) { return r.via; }], ['Direction', function (r) { return r.direction; }], ['From / channel', function (r) { return r.via === 'BroadcastChannel' ? r.channel : (r.source_relation + ' ' + r.origin); }, 'mono'], ['Into', function (r) { return r.page_origin; }, 'mono'], ['Count', function (r) { return r.count; }, 'num'], ['Bytes', function (r) { return bytes(r.bytes); }, 'num'], ['Content', function (r) { return Object.keys(r.classifications).join(', '); }], ['Sample', function (r) { return r.samples[0] || ''; }, 'mono']], function (r) { selectEntityEvents(r.event_indices); }));
    section('Storage persistence (' + chn.storage.length + ' writes, ' + chn.service_workers.length + ' service worker registrations)', simpleTable(chn.storage.concat(chn.service_workers.map(function (r) { return { ms: r.ms, origin: r.origin, store: 'service worker', action: 'register', key: r.script_url + (r.scope ? ' @ ' + r.scope : ''), classification: r.outcome, event_index: r.event_indices[0] }; })), [['Time', function (r) { return rel(r.ms); }, 'mono'], ['Origin', function (r) { return r.origin; }, 'mono'], ['Store', function (r) { return r.store; }], ['Action', function (r) { return r.action; }], ['Key', function (r) { return r.key; }, 'mono'], ['Length', function (r) { return r.value_length !== undefined ? r.value_length : ''; }, 'num'], ['Classification', function (r) { return r.classification ? h('span', { class: 'status', 'data-s': /jwt|token|credential/.test(r.classification) ? 'partial' : 'captured' }, r.classification) : ''; }], ['Hash', function (r) { return r.value_hash || ''; }, 'mono'], ['Flags', function (r) { return r.flags ? [r.flags.secure ? 'Secure' : 'not Secure', r.flags.samesite ? 'SameSite=' + r.flags.samesite : '', r.flags.deleting ? 'delete' : ''].filter(Boolean).join(' · ') : ''; }]], function (r) { selectEntityEvents([r.event_index]); }));
    section('WebAssembly, WebTransport and fingerprinting (' + (chn.wasm.length + chn.webtransport.length + chn.fingerprinting.length) + ')', simpleTable(chn.wasm.map(function (w) { return { ms: w.ms, origin: w.origin, kind: 'WebAssembly ' + w.how, detail: (w.byte_length ? bytes(w.byte_length) : '') + (w.source_url ? ' ' + w.source_url : '') + (w.head_hash ? ' hash ' + w.head_hash : ''), flag: w.magic_ok === false ? 'bad magic' : '', idx: [w.event_index] }; }).concat(chn.webtransport.map(function (w) { return { ms: w.first_ms, origin: '', kind: 'WebTransport', detail: w.url + ' · ' + w.states.join('→') + ' · ' + w.streams + ' streams · ' + bytes(w.bytes_sent) + ' sent', flag: '', idx: w.event_indices }; })).concat(chn.fingerprinting.map(function (f) { return { ms: f.ms, origin: f.origin, kind: 'Fingerprinting probes', detail: f.families.map(function (x) { return x.family + '×' + x.count; }).join(' · '), flag: f.likely ? f.family_count + ' probe families' : '', idx: [f.event_index] }; })), [['Time', function (r) { return rel(r.ms); }, 'mono'], ['Origin', function (r) { return r.origin; }, 'mono'], ['Kind', function (r) { return r.kind; }], ['Detail', function (r) { return r.detail; }, 'mono'], ['Flag', function (r) { return r.flag ? h('span', { class: 'status', 'data-s': 'partial' }, r.flag) : ''; }]], function (r) { selectEntityEvents(r.idx); }));
    section('Notifications shown (' + ind.notifications.length + ', ' + sum.notifications_with_links + ' with links)', simpleTable(ind.notifications, [['Time', function (r) { return rel(r.ms); }, 'mono'], ['Via', function (r) { return r.via; }], ['Origin', function (r) { return r.origin; }, 'mono'], ['Title', function (r) { return r.title; }], ['Body', function (r) { return r.body; }], ['Links', function (r) { return r.urls.length ? h('span', { class: 'status', 'data-s': r.foreign_urls.length ? 'unavailable' : 'partial' }, r.urls.join(' ')) : ''; }, 'mono'], ['Data', function (r) { return r.data ? String(r.data).slice(0, 120) : ''; }, 'mono'], ['Clicks', function (r) { return r.clicks || ''; }, 'num'], ['Opened', function (r) { return r.opened_urls.join(' '); }, 'mono']], function (r) { selectEntityEvents(r.event_indices); }));
    section('Passkey / WebAuthn ceremonies (' + ind.passkeys.length + ')', simpleTable(ind.passkeys, [['Time', function (r) { return rel(r.ms); }, 'mono'], ['Call', function (r) { return r.method + (r.passkey ? ' (publicKey)' : ''); }], ['Origin', function (r) { return r.origin; }, 'mono'], ['RP id', function (r) { return r.rp_id || '(page host)'; }, 'mono'], ['User', function (r) { return r.user_name ? r.user_name + (r.user_display_name ? ' · ' + r.user_display_name : '') : ''; }], ['Outcome', function (r) { return h('span', { class: 'status', 'data-s': r.outcome === 'success' ? 'partial' : r.outcome === 'failure' ? 'unavailable' : 'captured' }, r.outcome + (r.error ? ' · ' + r.error : '')); }], ['Signed origin', function (r) { return r.client_data_origin ? h('span', { class: 'status', 'data-s': r.origin_mismatch ? 'unavailable' : 'captured' }, r.client_data_origin) : ''; }, 'mono'], ['Answered by', function (r) { return r.simulated === 'virtual-authenticator' ? 'virtual authenticator (simulated)' : r.simulated || ''; }], ['Credential', function (r) { return (r.credential_id || '').slice(0, 24); }, 'mono']], function (r) { selectEntityEvents(r.event_indices); }));
    section('Nearby device requests (' + ind.device_scans.length + ')', simpleTable(ind.device_scans, [['Time', function (r) { return rel(r.ms); }, 'mono'], ['API', function (r) { return r.device_api.toUpperCase() + ' · ' + r.method; }], ['Origin', function (r) { return r.origin; }, 'mono'], ['Options', function (r) { return JSON.stringify(r.options || {}).slice(0, 160); }, 'mono'], ['Gesture', function (r) { return r.user_activation ? 'yes' : 'no'; }], ['Outcome', function (r) { return h('span', { class: 'status', 'data-s': /simulated/.test(r.outcome) ? 'partial' : r.outcome === 'failure' ? 'unavailable' : 'captured' }, r.outcome + (r.device && (r.device.name || r.device.product_name) ? ' · ' + (r.device.name || r.device.product_name) : '')); }], ['Page then did', function (r) { return r.interactions.map(function (x) { return x.action + (x.detail ? ' ' + x.detail : ''); }).join(', '); }, 'mono']], function (r) { selectEntityEvents(r.event_indices); }));
    return view;
  }
  function overviewView() {
    var ind = indicators; var observations = M.deriveObservations(model, events, ind); var sum = ind.summary; var tracks = videoTracks.filter(function (t) { return t.status !== 'unavailable' && t.artifact_path; });
    var sealed = !manifest.recovered && manifest.finished_utc; var health = manifest.capture_health || {}; var sources = health.sources || {};
    var rank = { high: 0, notable: 1, info: 2 };
    var high = observations.filter(function (o) { return o.weight !== 'info'; }); /* Those a pattern name is given for come first within their weight; the rest in the order they happened */ high = typeof M.orderObservations === 'function' ? M.orderObservations(high) : high.sort(function (a, b) { return (rank[a.weight] - rank[b.weight]) || ((a.ms || 0) - (b.ms || 0)); });
    var go = function (view) { return function () { state.view = view; render(); }; };
    var view = h('div', { class: 'view page' }, h('h2', { class: 'sr-only' }, 'Case overview'));

    // Lead: the target is the page heading; figures by scale, not boxes.
    var lead = h('section', { class: 'lead' },
      h('h1', { class: 'target', title: manifest.original_url || '' }, manifest.original_url || 'Session started on a blank tab'),
      (function () { var seen = {}; var hosts = []; Object.keys(model.tabs).map(function (k) { return model.tabs[k]; }).sort(function (a, b) { return (a.first_ms || 0) - (b.first_ms || 0); }).forEach(function (t) { (t.urls && t.urls.length ? t.urls : [t.url]).forEach(function (u) { var m = /^https?:\/\/([^/?#:]+)/i.exec(String(u || '')); if (m && !seen[m[1]]) { seen[m[1]] = true; hosts.push(m[1]); } }); }); return hosts.length && (!manifest.original_url || hosts.length > 1) ? h('p', { class: 'lead-meta lead-sites' }, (hosts.length === 1 ? 'Site opened: ' : hosts.length + ' sites opened, in order: ') + hosts.join(' · ')) : null; })(),
      manifest.sample ? h('p', { class: 'sample-banner', role: 'note' }, h('b', null, 'Sample case. '), manifest.sample_note || 'Every event is made up for practice; it is not a recording.') : null,
      (function () { var d = null; for (var di = 0; di < events.length && di < 400; di++) if (events[di].type === 'case-details-entered') { d = events[di]; break; } return d && (d.reference || d.reason) ? h('p', { class: 'analyst-entered' }, h('span', { class: 'k' }, 'Entered by the analyst, not checked'), d.reference ? [' Case reference ', h('b', { class: 'mono' }, d.reference)] : null, d.reference && d.reason ? ' ·' : null, d.reason ? ' Reason: ' + d.reason : null) : null; })(),
      manifest.sample ? h('p', { class: 'lead-meta' }, 'Made-up events, not recorded') : h('p', { class: 'lead-meta' }, 'Recorded ' + utc(Date.parse(manifest.created_utc)) + (manifest.finished_utc ? ' → ' + utc(Date.parse(manifest.finished_utc)) : ' (interrupted)') + ' · mode ' + (manifest.mode || '—') + ' · profile ' + profileName() + (manifest.profile && manifest.profile.fidelity && !/emulation/i.test(manifest.profile.label || '') ? ' (emulation)' : '')),
      h('dl', { class: 'figures' },
        [[elapsed(model.end_ms).replace(/^\+/, ''), 'duration'], [String(events.length), 'events'], [String(Object.keys(model.requests).length), 'HTTP requests'], [sum.hosts + '', 'hosts · ' + sum.public_hosts + ' public'], [String(Object.keys(model.tabs).length), 'tabs & popups'], [String(artifacts.length), 'artifacts']].map(function (f, i) { return h('div', { class: 'figure' + (i === 0 ? ' big' : '') }, h('dd', null, f[0]), h('dt', null, f[1])); })),
      h('div', { class: 'lead-actions' }, h('button', { class: 'btn primary', onclick: go('timeline') }, 'Open timeline'), h('button', { class: 'btn', onclick: go('indicators') }, 'Indicators & IOCs'), h('button', { class: 'btn ghost', onclick: go('exports') }, 'Exports')));

    // At a glance: what kinds of things happened, as counts from the journal, each opening the view that lists them. No colours, no judgement.
    (function () {
      var hostOfUrl = function (u) { var m = /^[a-z][a-z0-9+.-]*:\/\/([^/?#:]+)/i.exec(String(u || '')); return m ? m[1].toLowerCase() : ''; };
      var credFields = {}; ind.credential_inputs.forEach(function (c) { credFields[(c.tab_id || '') + '|' + (c.field || '') + '|' + (c.page_url || '')] = true; });
      var cross = ind.redirects.filter(function (r) { var a = hostOfUrl(r.from); var b = hostOfUrl(r.to); return a && b && a !== b; }).length;
      var cc = (function () { try { var c = M.deriveCaptureChannels(model, events); return c.secrets.length + c.hashes.length + c.typed_while_typing.length + (c.typed_after_click || []).length + (c.words_after_action || []).length + c.keys_one_by_one.length + (c.keys_in_pieces || []).length + c.page_content_sent.length + c.page_captures.filter(function (g) { return g.sent.some(function (x) { return x.same_site === false && x.sized; }); }).length; } catch (_) { return 0; } })();
      var items = [[sum.files, sum.files === 1 ? 'file kept' : 'files kept', 'files'], [ind.clipboard.filter(function (c) { return c.phase !== 'result'; }).length, 'clipboard writes', 'indicators'], [sum.popups, sum.popups === 1 ? 'popup' : 'popups', 'tabs'], [sum.permissions, sum.permissions === 1 ? 'permission request' : 'permission requests', 'indicators'], [Object.keys(credFields).length, 'credential-like fields', 'indicators'], [cross, cross === 1 ? 'redirect across hosts' : 'redirects across hosts', 'network'], [cc, 'typing or page content sent', 'flows']];
      var glance = h('div', { class: 'glance', role: 'group', 'aria-label': 'At a glance' }, h('span', { class: 'glance-k' }, 'At a glance'), items.map(function (x) { return h('button', { class: 'glance-item', type: 'button', title: 'Open ' + x[2], onclick: go(x[2]) }, h('b', null, String(x[0] || 0)), ' ' + x[1]); }));
      lead.insertBefore(glance, lead.querySelector('.lead-actions'));
    })();
    // Patterns matched: the names the header strip shows only when it has room (it is cut short, and hidden under 1500 px), here
    // where they all fit. Names earned by a high-attention finding come first; each opens the events of the finding that earned it.
    (function () {
      var v = M.verdictOf(caseObservations()); if (!v.tags.length) return;
      var row = h('div', { class: 'glance patterns', role: 'group', 'aria-label': 'Patterns matched' }, h('span', { class: 'glance-k' }, 'Patterns matched'), v.tags.map(function (t) { return h('button', { class: 'pattern-item', type: 'button', 'data-w': t.weight, title: (t.weight === 'high' ? 'High attention: ' : 'Notable: ') + t.observation.title + (t.count > 1 ? ' (and ' + (t.count - 1) + ' more of this kind)' : '') + '. Opens its events.', onclick: function () { selectEntityEvents(t.observation.event_indexes); } }, t.label); }));
      lead.insertBefore(row, lead.querySelector('.lead-actions'));
    })();

    // Findings: numbered ledger lines behind the margin rule.
    // Reviewed marks are the analyst's own working state: kept in this browser per case, never written into the sealed case.
    var reviewKey = 'fwr-reviewed:' + (manifest.case_id || 'case'); var reviewed = (function () { try { return JSON.parse(localStorage.getItem(reviewKey) || '{}') || {}; } catch (_) { return {}; } })();
    var obsKey = function (o) { return o.id + '|' + o.title; };
    var reviewedCount = high.filter(function (o) { return reviewed[obsKey(o)]; }).length;
    var findings = h('section', { class: 'sheet' }, h('h2', null, 'Observations', h('span', { class: 'count' }, String(high.length) + (high.length ? ' · ' + reviewedCount + ' of ' + high.length + ' reviewed' : ''))), h('p', { class: 'note' }, high.length ? 'Rules that matched, each with its evidence. High and notable say how much attention a rule asks for; they are not verdicts.' : 'No notable behaviour patterns matched. Review the timeline and indicators before concluding anything.'));
    var ledger = h('ol', { class: 'ledger' });
    high.slice(0, 10).forEach(function (o) {
      var done = Boolean(reviewed[obsKey(o)]);
      ledger.appendChild(h('li', { class: 'entry' + (done ? ' reviewed' : ''), 'data-w': o.weight },
        h('div', { class: 'entry-body' }, h('span', { class: 'sev', 'data-w': o.weight }, o.weight), h('b', { class: 'entry-title' }, o.title), h('p', { class: 'entry-detail' }, o.detail)),
        o.event_indexes.length ? h('button', { class: 'btn sm', title: o.event_indexes.slice(0, 3).map(function (i) { return events[i] && events[i].type; }).join(', '), onclick: function () { selectEntityEvents(o.event_indexes); } }, 'Evidence' + (o.event_indexes.length > 1 ? ' (' + o.event_indexes.length + ')' : '')) : null,
        o.event_indexes_left_out ? h('span', { class: 'muted left-out', title: 'Left out of this viewer on a large case; the events are in events.ndjson.gz' }, o.event_indexes_left_out + ' cited event' + (o.event_indexes_left_out === 1 ? '' : 's') + ' not in this viewer') : null,
        h('button', { class: 'btn sm ghost review-toggle', 'aria-pressed': done ? 'true' : 'false', title: done ? 'Mark as not reviewed' : 'Mark as reviewed (kept in this browser only)', onclick: function () { if (done) delete reviewed[obsKey(o)]; else reviewed[obsKey(o)] = Date.now(); try { localStorage.setItem(reviewKey, JSON.stringify(reviewed)); } catch (_) { } render(); } }, done ? 'Reviewed' : 'Mark reviewed')));
    });
    findings.appendChild(ledger);
    var chainSec = contractChainSection();
    if (high.length > 10 || observations.length > high.length) findings.appendChild(h('button', { class: 'btn sm ghost', onclick: go('indicators') }, 'All ' + observations.length + ' observations, including informational'));

    // The seal: a consistency check written at finish, not a signature. This page shows it; it does not re-check it.
    var manifestSha = (window.FWR_CASE && window.FWR_CASE.manifestSha256) || '';
    var seal = h('section', { class: 'seal-block' + (sealed ? ' is-sealed' : ' is-open') },
      h('h2', null, manifest.sample ? 'Sample case · no seal' : sealed ? 'Sealed · consistency check' : manifest.recovered ? 'Recovered · not sealed' : 'Not sealed'),
      h('dl', { class: 'kv' },
        h('dt', null, 'Case'), h('dd', { class: 'mono' }, manifest.case_id || '—'),
        h('dt', null, 'Sealed'), h('dd', null, manifest.finished_utc ? utc(Date.parse(manifest.finished_utc)) : 'no seal'),
        manifestSha ? h('dt', null, 'manifest.json SHA-256') : null, manifestSha ? h('dd', { class: 'mono hash', title: 'Compare with: Get-FileHash .\\manifest.json (PowerShell, in the case folder)' }, String(manifestSha).replace(/(.{4})(?=.)/g, '$1 ')) : null,
        h('dt', null, 'Journal fingerprint (last link)'), h('dd', { class: 'mono hash signature', title: 'Head of the hash-linked journal: ' + (manifest.event_chain_head || '') }, String(manifest.event_chain_head || '—').replace(/(.{4})(?=.)/g, '$1 ')),
        h('dt', null, 'Acquisition'), h('dd', null, h('span', { class: 'status', 'data-s': health.summary ? health.summary.overall : 'pending' }, health.summary ? health.summary.overall : 'unknown'), ' ' + Object.keys(sources).length + ' sources · ' + (health.issues || []).length + ' issues'),
        (function () { var se = events.filter(function (e) { return e.type === 'session-start'; })[0]; var cf = M.clockFact && se ? M.clockFact(se.runtime) : null; return cf ? [h('dt', null, 'Recorder clock'), h('dd', null, cf)] : null; })(),
        h('dt', null, 'Video'), h('dd', null, tracks.length ? tracks.map(function (t) { return (t.window_kind === 'popup' ? 'popup window' : 'main window') + ' ' + t.status + ' · ' + t.frame_count + ' frames' + (t.observed_fps ? ' · ' + t.observed_fps + ' fps' : ''); }).join('; ') : 'no window video track')),
      manifest.sample ? h('p', { class: 'note' }, 'A sample case has nothing to check: its events were made up and never sealed. Real cases are checked with Open an existing case… in Forensic Web Recorder.') : h('p', { class: 'note' }, 'This page shows the seal; it does not re-check it. To check the case: open it in Forensic Web Recorder (', h('b', null, 'Open an existing case…'), ')' + (manifestSha ? ', or compare ' : '.'), manifestSha ? h('code', null, 'Get-FileHash .\\manifest.json') : null, manifestSha ? ' in the case folder with the value above.' : null, ' From a source checkout: ', h('code', null, 'node tools/verify-case.js <case-folder>'), '. A case can be sealed and still have gaps: the seal says the files are unchanged since finishing; Capture health says what the recorder received.'),
      h('button', { class: 'btn sm', onclick: go('health') }, 'Capture health'));
    var activity = h('section', { class: 'side-note' }, h('h2', null, 'Activity'), h('p', null, sum.files + ' files captured · ' + sum.credential_inputs + ' credential inputs · ' + sum.clipboard_flagged + ' flagged clipboard writes'), h('p', null, sum.rpc + ' JSON-RPC calls (' + sum.rpc_sensitive + ' signing) · ' + sum.sockets + ' sockets'), h('p', null, sum.popups + ' popups · ' + sum.redirects + ' redirects · ' + sum.permissions + ' permission requests'));
    var exportsBox = h('section', { class: 'side-note' }, h('h2', null, 'Exports'), manifest.sample ? h('p', { class: 'note' }, 'A sample case has no files: nothing was recorded, so there is no journal, HAR or seal to export.') : exportList(true));
    view.appendChild(h('div', { class: 'page-grid' }, h('div', { class: 'page-main' }, lead, chainSec, findings), h('aside', { class: 'page-side' }, seal, exportsBox, activity)));

    // Journey and key artifacts keep their full content, as quiet ruled lists.
    var journey = Object.keys(model.tabs).map(function (id) { return model.tabs[id]; }).sort(function (a, b) { return a.first_ms - b.first_ms; });
    var jl = h('ol', { class: 'ledger plain' });
    journey.forEach(function (t) { var popup = t.popup_id ? model.popups[t.popup_id] : null; jl.appendChild(h('li', { class: 'entry' }, h('div', { class: 'entry-body' }, h('span', { class: 'sev', 'data-w': 'info' }, rel(t.first_ms)), h('b', { class: 'entry-title' }, (t.opener_tab_id ? 'Popup · ' : 'Tab · ') + (t.title || 'Untitled')), h('p', { class: 'entry-detail mono' }, short(t.url || '', 110)), h('p', { class: 'entry-detail' }, (popup ? 'opened by ' + tabLabel(popup.opener_tab_id) + ' · ' + (popup.disposition || '') + ' · relation ' + popup.relation_confidence + ' · ' : '') + t.event_count + ' events · ' + t.urls.length + ' URL(s)' + (t.closed_utc ? ' · closed' : ''))), h('button', { class: 'btn sm', onclick: function () { state.filters.tabId = t.tab_id; state.view = 'timeline'; render(); } }, 'Timeline for this tab'))); });
    view.appendChild(h('section', { class: 'sheet' }, h('h2', null, 'Journey'), h('p', { class: 'note' }, 'Tabs in the order they appeared; popups show their opener and relation.'), jl));
    if (ind.files.length || ind.hosts.length) {
      var kl = h('ol', { class: 'ledger plain' });
      ind.files.slice(0, 6).forEach(function (f) { kl.appendChild(h('li', { class: 'entry' }, h('div', { class: 'entry-body' }, h('span', { class: 'sev', 'data-w': 'info' }, 'file'), h('b', { class: 'entry-title' }, f.filename), h('p', { class: 'entry-detail mono' }, 'sha256 ' + f.sha256), h('p', { class: 'entry-detail' }, bytes(f.size) + ' · ' + (f.mime_type || '') + ' · from ' + short(f.url, 70))), artifactLink(f.artifact_id))); });
      ind.hosts.filter(function (x) { return x.address_spaces.indexOf('public') >= 0; }).slice(0, 6).forEach(function (x) { kl.appendChild(h('li', { class: 'entry' }, h('div', { class: 'entry-body' }, h('span', { class: 'sev', 'data-w': 'info' }, 'host'), h('b', { class: 'entry-title' }, x.host, x.brand ? h('span', { class: 'status', 'data-s': 'captured' }, x.brand) : x.brand_hosting ? h('span', { class: 'status', 'data-s': 'partial' }, x.brand_hosting + ' hosting') : null), h('p', { class: 'entry-detail' }, x.requests + ' requests · ' + x.ips.join(', ') + (x.servers.length ? ' · ' + x.servers.join('/') : '') + (x.tls ? ' · TLS by ' + x.tls.issuer : '') + ' · first seen ' + rel(x.first_ms))))); });
      view.appendChild(h('section', { class: 'sheet' }, h('h2', null, 'Key artifacts and hosts'), kl));
    }
    return view;
  }
  /** Case files that other tools consume. Paths are relative to case-viewer.html, which sits in the case folder. */
  var EXPORT_FILES = [
    ['traffic.har', 'HAR', 'HTTP Archive 1.2 with WebSocket and EventSource messages; opens in Chrome DevTools, Charles, Burp.'],
    ['traffic.saz', 'SAZ', 'Fiddler session archive (Fiddler Classic / Everywhere).'],
    ['netlog.json', 'NetLog', 'Chromium network log for netlog-viewer; includes socket bytes in full mode.'],
    ['events.ndjson.gz', 'Journal', 'The hash-linked event journal (gzip NDJSON), the source of every view here.'],
    ['manifest.json', 'Manifest', 'Artifacts with sha256, capture health, policy and acquisition facts.'],
    ['seal.json', 'Seal', 'Seal record: chain head and manifest hash.']
  ];
  // what each file can hold that a recipient should know about before it is passed on
  function exportContains(file) { var nl = manifest.policy && manifest.policy.netlog_capture_mode; return { 'traffic.har': 'Cookie, Set-Cookie and Authorization headers as sent; request bodies, which can include text typed into forms; captured response bodies.', 'traffic.saz': 'Cookie, Set-Cookie and Authorization headers as sent; request bodies, which can include text typed into forms; captured response bodies.', 'netlog.json': nl === 'everything' ? 'Recorded in everything mode: raw socket bytes, which can include cookies, passwords and tokens.' : nl === 'default' ? 'Recorded in default mode: Chromium leaves out cookies and credentials.' : 'Network events; in everything mode also raw socket bytes, which can include cookies and passwords.', 'events.ndjson.gz': 'Page addresses, request and response headers (Cookie and Set-Cookie included), request bodies and socket frames as sent, text typed into ordinary fields (sensitive fields only as length; cases recorded before 6 December 2026 also hold a hash of each state of such a field, though a request that carried such text holds it as sent), and the operating-system user name on analyst notes.', 'manifest.json': 'The computer name and operating-system user name of the recording machine.', 'seal.json': 'Hashes only.' }[file] || ''; }
  function exportList(compact) {
    var list = h('ul', { class: 'exports' + (compact ? ' compact' : '') });
    EXPORT_FILES.forEach(function (f) { list.appendChild(h('li', null, h('a', { href: f[0], download: f[0], class: 'export-name' }, f[1]), h('span', { class: 'mono export-file' }, f[0]), compact ? null : h('span', { class: 'note' }, f[2]), compact || !exportContains(f[0]) ? null : h('span', { class: 'note export-contains' }, h('b', null, 'Contains: '), exportContains(f[0])))); });
    if (manifest.case_id) list.appendChild(h('li', null, h('a', { href: '../' + manifest.case_id + '.webcase.zip', download: manifest.case_id + '.webcase.zip', class: 'export-name' }, 'Case package'), h('span', { class: 'mono export-file' }, manifest.case_id + '.webcase.zip'), compact ? null : h('span', { class: 'note' }, 'The portable sealed case (next to the case folder). Encrypted evidence zips are made from the recorder: Open case… → Export files.')));
    return list;
  }
  function exportsView() {
    var view = h('div', { class: 'view page' }, viewHead('Exports', 'Files in this case folder that other tools read. Links download the file next to this viewer; nothing is uploaded. If a link fails, the file was not produced for this case (for example NetLog in minimal mode).'));
    view.appendChild(h('section', { class: 'sheet' }, manifest.sample ? h('p', { class: 'note' }, 'A sample case has no files: nothing was recorded, so there is no journal, HAR, SAZ, NetLog or seal to export.') : exportList(false)));
    return view;
  }
  function manifestView() { var view = h('div', { class: 'view' }, viewHead('Manifest and verification', 'Verify this case offline with  node tools/verify-case.js <case-folder>. The verifier checks the hash chain, artifact bytes, video indexes and the seal; it reports integrity and acquisition completeness separately.')); view.appendChild(h('div', { style: { padding: '14px 16px', overflow: 'auto' } }, h('dl', { class: 'kv', style: { marginBottom: '12px' } }, h('dt', null, 'Schema'), h('dd', null, manifest.schema_version || '—'), h('dt', null, 'Chain head'), h('dd', { class: 'mono' }, manifest.event_chain_head || '—'), h('dt', null, 'Events'), h('dd', null, String(manifest.event_count || events.length)), h('dt', null, 'Artifacts'), h('dd', null, String(manifest.artifact_count || artifacts.length)), h('dt', null, 'Acquisition'), h('dd', null, manifest.acquisition ? manifest.acquisition.topology + ' · ' + manifest.acquisition.browser_surface : '—'), h('dt', null, 'Isolation'), h('dd', null, manifest.acquisition ? manifest.acquisition.isolation_boundary : '—')), h('pre', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: '8px', padding: '12px', fontSize: '11px' } }, JSON.stringify(manifest, null, 2)))); return view; }

  // ---------- timeline view ----------
  // Drag, or arrow keys when focused: the player height. Its bounds keep the event list on screen.
  function stageDivider(stg) {
    var MIN = 100; var maxH = function () { return Math.max(MIN, Math.min(1200, (window.innerHeight || 900) - 300)); }; var cur = function () { return stg.player.getBoundingClientRect().height; };
    var el = h('div', { class: 'stage-split', role: 'separator', tabindex: '0', 'aria-orientation': 'horizontal', 'aria-label': 'Video height. Arrow keys change it; drag to resize.', title: 'Drag to resize the video (or focus and use ↑ / ↓)' });
    var aria = function () { el.setAttribute('aria-valuemin', String(MIN)); el.setAttribute('aria-valuemax', String(Math.round(maxH()))); el.setAttribute('aria-valuenow', String(Math.round(cur()))); el.setAttribute('aria-valuetext', 'Video ' + Math.round(cur()) + ' pixels high'); };
    var set = function (px) { stg.setPlayerHeight(Math.max(MIN, Math.min(maxH(), px))); aria(); if (heat) { heat.compute(); heat.draw(); } };
    var drag = null;
    el.addEventListener('pointerdown', function (ev) { drag = { y: ev.clientY, h: cur() }; try { el.setPointerCapture(ev.pointerId); } catch (_) { } document.body.classList.add('resizing'); ev.preventDefault(); });
    el.addEventListener('pointermove', function (ev) { if (!drag) return; set(drag.h + ev.clientY - drag.y); });
    var end = function (ev) { if (!drag) return; drag = null; try { el.releasePointerCapture(ev.pointerId); } catch (_) { } document.body.classList.remove('resizing'); };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
    el.addEventListener('keydown', function (ev) { var k = ev.key; var step = k === 'ArrowUp' ? -24 : k === 'ArrowDown' ? 24 : k === 'PageUp' ? -96 : k === 'PageDown' ? 96 : 0; if (step) set(cur() + step); else if (k === 'Home') set(MIN); else if (k === 'End') set(maxH()); else return; ev.preventDefault(); ev.stopPropagation(); });
    el.addEventListener('focus', aria); setTimeout(aria, 0);
    return el;
  }
  function timelineView() { var st = h('div', { class: 'stage' }); stage = buildStage(); filmstrip = buildFilmstrip(); heat = buildHeat(); var list = buildList(); st.appendChild(stage.el); st.appendChild(stageDivider(stage)); st.appendChild(filmstrip.el); st.appendChild(heat.el); st.appendChild(list.el); var hm = heat; var fsm = filmstrip; requestAnimationFrame(function () { if (heat !== hm) return; /* the view changed before this frame */ hm.compute(); hm.draw(); list.render(true); fsm.sync(); }); return st; }

  // ---------- render ----------
  var mainEl = h('main', { class: 'main' });
  function render() {
    applyFilters();
    // Show the filter rail only where it filters (Timeline) and the inspector only where rows can be selected (not Overview).
    root.setAttribute('data-view', state.view); root.setAttribute('data-time', timeMode());
    clear(root); root.appendChild(renderHeader()); root.appendChild(renderNav()); if (state.view === 'timeline') root.appendChild(renderRail()); root.appendChild(mainEl); if (!NO_INSPECTOR[state.view]) { root.appendChild(splitEl); root.appendChild(inspEl); } applyPaneWidth();
    if (stage && stage.stop) stage.stop(); state.playing = false;
    clear(mainEl); heat = null; stage = null; listRender = null; filmstrip = null;
    if (state.view === 'timeline' && (state.selected === null || state.selected === undefined) && events.length) { var firstObs = M.deriveObservations(model, events, indicators).filter(function (o) { return o.weight !== 'info' && o.event_indexes.length; }).sort(function (a, b) { return ({ high: 0, notable: 1 }[a.weight] || 2) - ({ high: 0, notable: 1 }[b.weight] || 2); })[0]; state.selected = firstObs ? firstObs.event_indexes[0] : (state.filtered && state.filtered.length ? state.filtered[0] : 0); var autoSeek = true; }
    var view = state.view === 'overview' ? overviewView() : state.view === 'timeline' ? timelineView() : state.view === 'indicators' ? indicatorsView() : state.view === 'network' ? networkView() : state.view === 'cookies' ? cookiesView() : state.view === 'tabs' ? tabsView() : state.view === 'scripts' ? scriptsView() : state.view === 'files' ? filesView() : state.view === 'sockets' ? socketsView() : state.view === 'security' ? securityView() : state.view === 'artifacts' ? artifactsView() : state.view === 'health' ? healthView() : state.view === 'console' ? consoleView() : state.view === 'flows' ? flowsView() : state.view === 'exports' ? exportsView() : manifestView();
    var notice = M.unsealedNotice && !manifest.sample ? M.unsealedNotice(manifest) : null; if (notice) mainEl.appendChild(h('div', { class: 'unsealed-banner', role: 'note', 'data-kind': notice.kind }, h('b', null, notice.kind === 'recovered' ? 'Recovered · not sealed' : 'Not sealed'), ' ', notice.text.replace(/^Not sealed\. /, ''), ' ', h('button', { class: 'btn sm ghost', type: 'button', onclick: function () { state.view = 'health'; render(); } }, 'Capture health')));
    mainEl.appendChild(view); renderInspector();
    if (typeof autoSeek !== 'undefined' && autoSeek && state.view === 'timeline') { var seekIdx = state.selected; requestAnimationFrame(function () { if (state.view === 'timeline' && state.selected === seekIdx && events[seekIdx]) seekTo(events[seekIdx]._ms, { source: 'select' }); }); } /* the selection can change before the frame */
  }
  // ---- typing traces: key presses and the requests that carried them, as an evidence chain on two lanes ----
  var idIndex = null; function indexOfEventId(id) { if (!idIndex) { idIndex = {}; events.forEach(function (e, i) { if (e.event_id) idIndex[e.event_id] = i; }); } return idIndex[id]; }
  function fieldNameOf(e) { var t = e.target || {}; return t.accessible_name || (t.attributes || {}).name || (t.attributes || {}).id || ''; }
  // the key presses of one field on one tab between two times (keydown events; a field whose value is not kept has them redacted)
  function keysOf(tab, label, from, to) { var out = []; (model.index.by_type.keydown || []).forEach(function (i) { var e = events[i]; if (e.tab_id === tab && e._ms >= from && e._ms <= to && fieldNameOf(e) === label && (e.key === '[REDACTED]' || String(e.key || '').length === 1)) out.push(i); }); return out; }
  function lastBefore(list, ms) { var best = null; list.forEach(function (i) { if (events[i]._ms <= ms + 5) best = i; }); return best; }
  function typingTraces(cc) {
    var out = [];
    (cc.keys_one_by_one || []).forEach(function (k) { var ix = k.event_indexes; var keys = []; var reqs = []; var links = []; var isKey = function (i) { return events[i] && events[i].type === 'keydown'; };
      // the evidence list is each key followed by the payload that carried it; a key typed again with no payload of its own stands alone
      for (var j = 0; j < ix.length; j++) { if (!isKey(ix[j])) continue; keys.push(ix[j]); if (j + 1 < ix.length && !isKey(ix[j + 1])) { reqs.push(ix[j + 1]); links.push({ keys: [ix[j]], req: ix[j + 1] }); j += 1; } }
      out.push({ field: k.field, host: k.host, kind: 'One key per request' + (k.repeats ? ' · ' + k.repeats + ' typed again, no request of their own' : ''), other: k.same_site === false, keys: keys, reqs: reqs, links: links, ms: k.ms }); });
    (cc.keys_in_pieces || []).forEach(function (k) { var keys = (k.key_indexes || []).slice(); var reqs = []; var links = []; (k.piece_spans || []).forEach(function (sp) { reqs.push(sp.request_index); links.push({ keys: keys.slice(sp.from, sp.to), req: sp.request_index, span: true }); }); if (reqs.length) out.push({ field: k.field, host: k.host, kind: 'In ' + k.pieces + ' pieces', other: k.same_site === false, keys: keys, reqs: reqs, links: links, ms: k.ms }); });
    (cc.typed_while_typing || []).forEach(function (t) { var reqs = (t.event_indexes || []).slice(1).filter(function (i) { return events[i] && /^network-|^websocket-|main-world-hook-event/.test(events[i].type); }); if (!reqs.length) return; var src = events[t.event_indexes[0]]; var lastMs = events[reqs[reqs.length - 1]]._ms; var keys = keysOf(t.tab_id, t.field, (src ? src._ms : lastMs) - 60000, lastMs); out.push({ field: t.field, host: t.host, kind: 'While typing', other: t.same_site === false, keys: keys, reqs: reqs, links: reqs.map(function (r) { var k = lastBefore(keys, events[r]._ms); return { keys: k === null ? [] : [k], req: r }; }), ms: t.ms }); });
    (cc.secrets || []).forEach(function (g) { var sent = (g.event_indexes || []).map(function (i) { return events[i]; }).filter(function (e) { return e && e.type === 'typed-secret-sent'; }); var reqs = []; sent.forEach(function (e) { var r = indexOfEventId(e.ref_event_id); if (r !== undefined && reqs.indexOf(r) < 0) reqs.push(r); }); if (!reqs.length) return; reqs.sort(function (a, b) { return a - b; }); var lastMs = events[reqs[reqs.length - 1]]._ms; var keys = keysOf(sent[0].tab_id, g.field, events[reqs[0]]._ms - 60000, lastMs); out.push({ field: g.field, host: g.host, kind: 'Value not kept · ' + Object.keys(g.encodings || {}).join('; '), other: g.same_site === false, keys: keys, reqs: reqs, links: reqs.map(function (r) { var k = lastBefore(keys, events[r]._ms); return { keys: k === null ? [] : [k], req: r }; }), ms: events[reqs[0]]._ms, redacted: true }); });
    return out.sort(function (a, b) { return (a.ms || 0) - (b.ms || 0); });
  }
  // values other than typed text: one strip per source value and destination host
  function valueTraces(d) { var lanes = { cookie: 'cookie', 'page-address': 'page', redirect: 'redirect', address: 'found', fragment: 'page', storage: 'stored', 'script-cookie': 'cookie', clipboard: 'clipboard', location: 'location' }; var kinds = { clipboard: 'Read from the clipboard by a script', location: 'Location given to the page', cookie: 'Cookie value', 'page-address': 'From a page address', redirect: 'Handed over in a redirect', storage: 'Stored by a script', 'script-cookie': 'Cookie written by a script', address: 'Public address of this computer', fragment: 'E-mail address after #' }; var g = {};
    (d.flows || []).forEach(function (r) { var k = r.source.kind; if (!lanes[k]) return; var key = k + '|' + (r.source.value || r.source.value_sha256) + '|' + r.host; var x = g[key] || (g[key] = { field: r.source.name || r.source.label, host: r.host, kind: kinds[k] + (k === 'storage' ? ' (' + r.source.store + ')' : ''), lane: lanes[k], other: r.same_site === false, src: r.source.event_index, reqs: [], ms: r.ms, value_length: r.source.value ? String(r.source.value).length : r.source.value_length, unlinked: r.source.write_linked === false, from: r.source.host || '', coords: k === 'location' ? r.source.value : '' }); r.event_indexes.forEach(function (i) { if (i !== x.src && x.reqs.indexOf(i) < 0) x.reqs.push(i); if (i === x.src && x.reqs.indexOf(i) < 0 && k === 'redirect') x.reqs.push(i); }); x.ms = Math.min(x.ms, r.ms); });
    return Object.keys(g).map(function (key) { var x = g[key]; x.reqs.sort(function (a, b) { return a - b; }); return { unlinked: x.unlinked, field: x.field, host: x.host, kind: x.kind + (x.from ? (x.lane === 'page' || x.lane === 'stored' || x.lane === 'clipboard' || x.lane === 'location' ? ' on ' : x.lane === 'redirect' ? ' by ' : ' of ') + x.from : '') + ' · ' + (x.coords || x.value_length + ' characters'), other: x.other, keys: [], source: x.src, lane: x.lane, reqs: x.reqs, links: x.reqs.map(function (r) { return { keys: [x.src], req: r }; }), ms: x.ms }; });
  }
  function traceStrip(t) {
    var marks = t.keys.concat(t.reqs).concat(t.source !== undefined ? [t.source] : []).filter(function (i) { return events[i] && isFinite(events[i]._ms); }); if (!marks.length) return null;
    var ms = marks.map(function (i) { return events[i]._ms; }); var t0 = Math.min.apply(null, ms); var t1 = Math.max.apply(null, ms); var span = Math.max(1, t1 - t0);
    var W = 1000; var L = 64; var R = 14; var yK = 30; var yR = 74; var H = 96; var xs = function (i) { return L + (events[i]._ms - t0) / span * (W - L - R); };
    var NS = 'http://www.w3.org/2000/svg'; var s = function (tag, attrs, kids) { var e = document.createElementNS(NS, tag); for (var k in attrs) if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, attrs[k]); (kids || []).forEach(function (c) { if (c !== null && c !== undefined) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); }); return e; };
    var lag = []; t.links.forEach(function (l) { if (l.keys.length && events[l.req]) lag.push(events[l.req]._ms - events[l.keys[l.keys.length - 1]]._ms); });
    var med = lag.length ? lag.slice().sort(function (a, b) { return a - b; })[Math.floor(lag.length / 2)] : null;
    var fmtMs = function (v) { return v < 1000 ? Math.round(v) + ' ms' : (v / 1000).toFixed(v < 10000 ? 1 : 0) + ' s'; };
    var summary = (t.source !== undefined ? '' : t.keys.length + ' key press' + (t.keys.length === 1 ? '' : 'es') + ', ') + t.reqs.length + ' request' + (t.reqs.length === 1 ? '' : 's') + ' to ' + t.host + (med !== null ? (t.source !== undefined ? (t.unlinked ? '; the write was not linked to a journal event' : t.reqs[0] === t.source ? '; carried by the redirect itself' : '; first ' + fmtMs(Math.max(0, events[t.reqs[0]]._ms - events[t.source]._ms)) + ' after') : '; median ' + fmtMs(Math.max(0, med)) + ' from key to request') : '');
    var svg = s('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'trace-svg', role: 'group', 'aria-label': 'Typing trace for ' + t.field + ': ' + summary });
    svg.appendChild(s('text', { x: 0, y: yK + 4, class: 'trace-lane' }, [t.lane || 'typed'])); svg.appendChild(s('text', { x: 0, y: yR + 4, class: 'trace-lane' }, ['sent']));
    svg.appendChild(s('line', { x1: L, x2: W - R, y1: yK, y2: yK, class: 'trace-base' })); svg.appendChild(s('line', { x1: L, x2: W - R, y1: yR, y2: yR, class: 'trace-base' }));
    var gl = s('g', { class: 'trace-links' }); svg.appendChild(gl);
    t.links.forEach(function (l) { if (!events[l.req]) return; var xr = xs(l.req); if (l.span && l.keys.length) { var a = xs(l.keys[0]); var b = xs(l.keys[l.keys.length - 1]); gl.appendChild(s('path', { d: 'M' + a.toFixed(1) + ' ' + (yK + 9) + 'v4H' + b.toFixed(1) + 'v-4', class: 'trace-bracket' })); gl.appendChild(s('line', { x1: ((a + b) / 2).toFixed(1), y1: yK + 13, x2: xr.toFixed(1), y2: yR - 6, class: 'trace-link', pathLength: 1 })); } else if (l.keys.length) { var xk = xs(l.keys[l.keys.length - 1]); gl.appendChild(s('line', { x1: xk.toFixed(1), y1: yK + (t.source !== undefined ? 5 : 7), x2: xr.toFixed(1), y2: yR - 6, class: 'trace-link', pathLength: 1 })); } });
    var dense = t.keys.length > 60 || (t.keys.length > 1 && (W - L - R) / t.keys.length < 11);
    t.keys.forEach(function (i) { var e = events[i]; var x = xs(i); var red = e.key === '[REDACTED]'; svg.appendChild(s('line', { x1: x.toFixed(1), x2: x.toFixed(1), y1: yK - 6, y2: yK + 6, class: 'trace-key' }, [s('title', {}, [(red ? 'Key press (character not recorded)' : 'Key "' + e.key + '"') + ' · ' + rel(e._ms)])]));
      if (red) svg.appendChild(s('circle', { cx: x.toFixed(1), cy: yK - 13, r: 2, class: 'trace-redacted' })); else if (!dense) svg.appendChild(s('text', { x: x.toFixed(1), y: yK - 10, class: 'trace-char', 'text-anchor': 'middle' }, [e.key === ' ' ? '␣' : e.key])); });
    if (t.source !== undefined && events[t.source]) { var se = events[t.source]; var sx = xs(t.source); svg.appendChild(s('circle', { cx: sx.toFixed(1), cy: yK, r: 5, class: 'trace-src' }, [s('title', {}, [se.type + ' · ' + rel(se._ms)])])); svg.appendChild(s('text', { x: (sx + 9).toFixed(1), y: yK - 9, class: 'trace-char' }, [String(t.field).slice(0, 40)])); }
    t.reqs.forEach(function (i) { var e = events[i]; var x = xs(i); var linked = []; t.links.forEach(function (l) { if (l.req === i) linked = linked.concat(l.keys); });
      var open = function () { selectEntityEvents([i].concat(linked)); };
      var m = s('rect', { x: (x - 4).toFixed(1), y: yR - 4, width: 8, height: 8, class: 'trace-req', tabindex: 0, role: 'button', 'aria-label': 'Request at ' + rel(e._ms) + ' to ' + t.host + '; open its evidence' }, [s('title', {}, [(e.method || '') + ' ' + String(e.url || '').split('?')[0].slice(0, 90) + ' · ' + rel(e._ms)])]);
      m.addEventListener('click', open); m.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } }); svg.appendChild(m); });
    svg.appendChild(s('text', { x: L, y: H - 2, class: 'trace-axis' }, [rel(t0)])); svg.appendChild(s('text', { x: W - R, y: H - 2, class: 'trace-axis', 'text-anchor': 'end' }, ['+' + fmtMs(span)]));
    return h('figure', { class: 'trace' + (t.other ? ' other-site' : '') }, h('figcaption', null, h('span', { class: 'trace-field' }, t.source !== undefined ? t.field : '“' + t.field + '”'), h('span', { class: 'trace-arrow', 'aria-hidden': 'true' }, ' → '), h('span', { class: 'trace-host mono' }, t.host), t.other ? h('span', { class: 'trace-flag' }, 'other site') : null, h('span', { class: 'trace-kind' }, t.kind), h('span', { class: 'trace-sum' }, summary)), svg);
  }
  // F31: the events this viewer left out, per type, and where the complete record is
  function showOmitted() {
    var existing = document.getElementById('fwr-omitted'); if (existing) { existing.remove(); return; }
    var o = window.CASE_VIEWER_OMITTED || {}; var fmt = function (n) { return Number(n || 0).toLocaleString('en-US'); };
    var rows = o.rows || Object.keys(o.by_type || {}).filter(function (k) { return k !== '_truncated_after_sequence'; }).map(function (k) { return { type: k, in_journal: null, in_viewer: null, left_out: o.by_type[k], why: '' }; });
    var close = h('button', { class: 'btn sm', type: 'button', onclick: function () { box.remove(); } }, 'Close');
    var D = window.CASE_DERIVED || {};
    var box = h('div', { id: 'fwr-omitted', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'fwr-omitted-h', class: 'fwr-modal', onclick: function (ev) { if (ev.target === box) box.remove(); }, onkeydown: function (ev) { if (ev.key === 'Escape') { ev.stopPropagation(); box.remove(); } } },
      h('div', { class: 'fwr-modal-card' },
        h('h3', { id: 'fwr-omitted-h' }, 'Events this viewer left out'),
        h('p', { class: 'muted' }, 'The journal holds ' + fmt(o.total) + ' events; this viewer holds ' + fmt(o.shown) + '. ' + (o.reason ? o.reason + ' ' : '') + (o.cut_after_sequence ? 'High-volume types were left out first, then every event after event ' + o.cut_after_sequence + ', the last one this viewer holds. ' : 'High-volume types were left out. ') + 'Nothing was removed from the case: events.ndjson.gz is complete, and the seal and the verifier cover it.'),
        h('table', { class: 'tbl omitted-tbl' }, h('thead', null, h('tr', null, h('th', { scope: 'col' }, 'Event type'), h('th', { scope: 'col', class: 'num' }, 'In the journal'), h('th', { scope: 'col', class: 'num' }, 'In this viewer'), h('th', { scope: 'col', class: 'num' }, 'Left out'), h('th', { scope: 'col' }, 'Why'))),
          h('tbody', null, rows.map(function (r) { return h('tr', null, h('td', { class: 'mono' }, r.type), h('td', { class: 'num' }, r.in_journal === null ? '—' : fmt(r.in_journal)), h('td', { class: 'num' }, r.in_viewer === null ? '—' : fmt(r.in_viewer)), h('td', { class: 'num' }, fmt(r.left_out)), h('td', null, r.why || '')); }))),
        h('p', { class: 'muted' }, D.error ? 'Observations, data flows and capture channels were derived from the events this viewer holds.' : 'Observations, data flows and capture channels were derived from every event in the journal when this viewer was written. Their evidence links reach only the events this viewer holds; where cited events were left out, the observation says how many.'),
        h('div', { class: 'fwr-modal-actions' }, close)));
    document.body.appendChild(box); close.focus({ preventScroll: true });
  }
  function showHelp() {
    var existing = document.getElementById('fwr-help'); if (existing) { existing.remove(); return; }
    var single = singleKeysOn() ? '' : ' (off)';
    var rows = [['Ctrl+K', 'Focus search (works anywhere)'], ['↑ / ↓', 'Move selection in the event list'], ['Enter', 'Seek video to the selected event'], ['Space' + single, 'Play / pause (timeline view)'], ['F' + single, 'Full-screen recording (timeline view) · Esc leaves'], ['← / →' + single, 'Previous / next frame or screenshot'], ['/' + single, 'Focus search'], ['?' + single, 'Show this help'], ['Home / End', 'First / last visible event'], ['Click heatmap', 'Focus a time bucket'], ['Drag heatmap', 'Zoom into a range · double-click resets'], ['Heatmap: ← / →', 'Move between time buckets (Home / End, Page Up / Down by 10)'], ['Heatmap: Enter', 'Focus the bucket under the cursor'], ['Heatmap: + / − / 0', 'Zoom in / out around the cursor, reset'], ['Alt+click category', 'Solo that category'], ['Esc', 'Close this help']];
    var toggle = h('button', { class: 'btn sm', type: 'button', onclick: function () { setSingleKeys(!singleKeysOn()); box.remove(); showHelp(); } }, singleKeysOn() ? 'Turn off single-key shortcuts' : 'Turn on single-key shortcuts');
    var box = h('div', { id: 'fwr-help', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Keyboard shortcuts', style: { position: 'fixed', inset: '0', zIndex: '90', background: 'rgba(5,9,18,.7)', display: 'grid', placeItems: 'center' }, onclick: function (ev) { if (ev.target === box) box.remove(); } }, h('div', { style: { background: 'var(--panel)', border: '1px solid var(--line-2)', borderRadius: '14px', padding: '20px 22px', width: 'min(520px,92vw)' } }, h('h3', { style: { margin: '0 0 10px', fontSize: '15px' } }, 'Keyboard shortcuts'), h('dl', { class: 'kv' }, rows.map(function (r) { return [h('dt', null, h('span', { class: 'kbd' }, r[0])), h('dd', null, r[1])]; })), h('p', { class: 'note', style: { marginTop: '12px' } }, 'Single-key shortcuts act only when no text field has focus and no modifier key is held. ', toggle), h('p', { class: 'note', style: { marginTop: '8px' } }, 'Viewer ' + (window.CASE_VIEWER_VERSION || '') + ' · inert: no network, no navigation to captured URLs, scripts never executed from evidence.')));
    document.body.appendChild(box); toggle.focus();
  }
  // Single-key shortcuts (WCAG 2.1.4): only with no text field focused and no modifier held, and they can be turned off (kept per viewer copy).
  function singleKeysOn() { try { return window.localStorage.getItem('fwr-single-keys') !== 'off'; } catch (_) { return state.singleKeysOff !== true; } }
  function setSingleKeys(on) { state.singleKeysOff = !on; try { window.localStorage.setItem('fwr-single-keys', on ? 'on' : 'off'); } catch (_) { /* kept for this page only */ } }
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') { var help = document.getElementById('fwr-help'); if (help) help.remove(); }
    var typing = ev.target && (/input|select|textarea/i.test(ev.target.tagName) || ev.target.isContentEditable);
    if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && !ev.altKey && (ev.key === 'k' || ev.key === 'K')) { openFinder(); ev.preventDefault(); return; }
    if (document.querySelector('.finder')) return; /* the finder is modal: no viewer shortcut acts behind it */
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && (ev.key === 'k' || ev.key === 'K')) { var sk = mainEl.querySelector('input[type=search]'); if (sk) { sk.focus(); sk.select(); ev.preventDefault(); } return; }
    if (typing || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    var singleKey = ev.key === '?' || ev.key === '/' || ev.key === ' ' || ev.key === 'f' || ev.key === 'F' || ev.key === 'ArrowLeft' || ev.key === 'ArrowRight';
    if (singleKey && !singleKeysOn()) return;
    if (ev.key === '?') { showHelp(); return; } var interactive = ev.target && ev.target !== document.body && (/button|a|summary|video/i.test(ev.target.tagName) || ev.target.hasAttribute('tabindex')); if (interactive && (ev.key === ' ' || ev.key === 'Enter' || ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) return; if ((ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') && state.view === 'timeline' && stage) { var btns = mainEl.querySelectorAll('.controls .btn'); var b = ev.key === 'ArrowLeft' ? btns[1] : btns[2]; if (b) { b.click(); ev.preventDefault(); } } if (ev.key === ' ' && state.view === 'timeline' && stage) { ev.preventDefault(); var btn = mainEl.querySelector('.controls .primary'); if (btn) btn.click(); } if ((ev.key === 'f' || ev.key === 'F') && state.view === 'timeline') { var pl = mainEl.querySelector('.video-pane'); if (pl) { toggleFullscreen(pl); ev.preventDefault(); } } if (ev.key === '/') { var s = mainEl.querySelector('input[type=search]'); if (s) { s.focus(); ev.preventDefault(); } } });
  render();
  window.FWRViewer = { model: model, state: state, select: select, seekTo: seekTo, render: render, csv: csv, indicators: indicators };
})();
