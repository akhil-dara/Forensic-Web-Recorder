'use strict';
// Live story: pages as a tree with per-tab counts, flags and host chains, folded from journal events.
const assert = require('node:assert');
const { createStory } = require('../lib/live-story');

const story = createStory(); const t0 = Date.UTC(2026, 10, 9, 12, 0, 0); let n = 0;
const ev = (type, extra) => story.fold({ type, timestamp_utc: new Date(t0 + (n += 100)).toISOString(), ...extra });
ev('tab-created', { tab_id: 'TAB-1', window_id: 'WIN-main', url: 'https://safelinks.test/?u=x', disposition: 'initial' });
ev('will-redirect', { tab_id: 'TAB-1' }); ev('will-redirect', { tab_id: 'TAB-1' });
ev('did-navigate', { tab_id: 'TAB-1', url: 'https://www.thinglink.test/course/1' });
ev('page-title', { tab_id: 'TAB-1', title: 'ThingLink Scenario' });
for (let i = 0; i < 5; i++) ev('network-request', { tab_id: 'TAB-1', url: `https://cdn${i % 2}.thinglink.test/a${i}.js` });
ev('popup-request', { tab_id: 'TAB-1', popup_id: 'POP-1' });
ev('tab-created', { tab_id: 'TAB-2', window_id: 'WIN-main', opener_tab_id: 'TAB-1', popup_id: 'POP-1', url: 'https://auth-static.lure.test/', disposition: 'foreground-tab' });
ev('did-navigate', { tab_id: 'TAB-2', url: 'https://auth-static.lure.test/' });
ev('popup-window-created', { tab_id: 'TAB-2', window_id: 'WIN-popup-002', opener_tab_id: 'TAB-2', popup_id: 'POP-2' });
ev('tab-created', { tab_id: 'TAB-3', window_id: 'WIN-popup-002', opener_tab_id: 'TAB-2', popup_id: 'POP-2', url: 'https://microsoft.test/devicelogin', disposition: 'new-window' });
ev('did-navigate', { tab_id: 'TAB-3', url: 'https://login.microsoft.test/common/oauth2/deviceauth' });
ev('clipboard-write-attempt', { tab_id: 'TAB-2', risk: 'command' });
ev('network-request', { tab_id: 'TAB-2', url: 'https://rpc.test/', method: 'POST', post_data: '{"method":"eth_call"}' });
ev('tab-closed', { tab_id: 'TAB-3' });
ev('hover', { tab_id: 'TAB-9' }); // chatter never creates a tab

const s = story.snapshot();
assert.deepEqual(s.tabs.map((t) => t.tab_id), ['TAB-1', 'TAB-2', 'TAB-3']);
const t1 = s.tabs[0]; assert.equal(t1.pages.length, 1); assert.equal(t1.pages[0].redirects, 2); assert.equal(t1.title, 'ThingLink Scenario'); assert.equal(t1.counts.requests, 5); assert.equal(t1.counts.hosts, 2); assert.equal(t1.counts.popups, 1);
const t2 = s.tabs[1]; assert.equal(t2.opener_tab_id, 'TAB-1'); assert.deepEqual(t2.flags.sort(), ['clickfix', 'etherhiding']); assert.equal(t2.counts.contract_reads, 1); assert.equal(t2.counts.clipboard, 1);
const t3 = s.tabs[2]; assert.equal(t3.window_id, 'WIN-popup-002'); assert.equal(t3.host, 'login.microsoft.test'); assert.equal(t3.closed, true);
assert.equal(s.windows.find((w) => w.window_id === 'WIN-popup-002').kind, 'popup');
console.log(JSON.stringify({ ok: true, tabs: s.tabs.length, windows: s.windows.length }));

// A contract read over a WebSocket and one on TRON's HTTP API flag the tab as well.
{ const st = createStory(); let m = 0; const fe = (type, extra) => st.fold({ type, timestamp_utc: new Date(t0 + (m += 100)).toISOString(), ...extra });
  fe('tab-created', { tab_id: 'TAB-W', window_id: 'WIN-main', url: 'https://a.lure.test/', disposition: 'initial' });
  fe('websocket-frame-sent', { tab_id: 'TAB-W', payload: '{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[]}' });
  fe('tab-created', { tab_id: 'TAB-T', window_id: 'WIN-main', url: 'https://b.lure.test/', disposition: 'foreground-tab' });
  fe('network-request', { tab_id: 'TAB-T', url: 'https://api.trongrid.io/wallet/triggerconstantcontract', post_data: '{"contract_address":"T"}' });
  fe('network-request', { tab_id: 'TAB-T', url: 'https://api.trongrid.io/wallet/getnowblock', post_data: '{}' });
  const ss = st.snapshot ? st.snapshot() : st.state(); const w = ss.tabs.find((x) => x.tab_id === 'TAB-W'); const t = ss.tabs.find((x) => x.tab_id === 'TAB-T');
  assert.ok(w.flags.includes('etherhiding') && w.counts.contract_reads === 1); assert.ok(t.flags.includes('etherhiding') && t.counts.contract_reads === 1, 'one read: getnowblock is not one'); }
console.log(JSON.stringify({ ok: true, test: 'live story: socket and TRON contract reads' }));
