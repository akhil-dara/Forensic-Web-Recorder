'use strict';
const assert = require('node:assert');
const { BrowserRegistry } = require('../lib/browser-registry');

let tick = 0;
const registry = new BrowserRegistry({ clock: () => `2026-01-01T00:00:${String(tick++).padStart(2, '0')}.000Z` });

const main = registry.registerWindow({ windowId: 'WIN-main', nativeWindowId: 1, webContentsId: 1, kind: 'main' });
assert.equal(main.kind, 'main');
assert.throws(() => registry.registerWindow({ windowId: 'WIN-main' }), /already registered/);
assert.throws(() => registry.registerWindow({ windowId: 'bad id with spaces' }), /identifier/);

const tabA = registry.registerTab({ tabId: 'TAB-a', windowId: 'WIN-main', webContentsId: 10, disposition: 'initial' });
assert.equal(tabA.window_id, 'WIN-main');
assert.throws(() => registry.registerTab({ tabId: 'TAB-a', windowId: 'WIN-main', webContentsId: 11 }), /already registered/);
assert.throws(() => registry.registerTab({ tabId: 'TAB-dup', windowId: 'WIN-main', webContentsId: 10 }), /already mapped/);
assert.throws(() => registry.registerTab({ tabId: 'TAB-x', windowId: 'WIN-missing', webContentsId: 12 }), /unknown window/);
assert.throws(() => registry.registerTab({ tabId: 'TAB-y', windowId: 'WIN-main', webContentsId: 13, openerTabId: 'TAB-nope' }), /Opener tab/);
assert.throws(() => registry.registerTab({ tabId: 'TAB-z', windowId: 'WIN-main', webContentsId: 14, disposition: 'sideways' }), /Unknown disposition/);

const popupWindow = registry.registerWindow({ windowId: 'WIN-popup1', nativeWindowId: 2, kind: 'popup', openerTabId: 'TAB-a', popupId: 'POP-1' });
const tabB = registry.registerTab({ tabId: 'TAB-b', windowId: 'WIN-popup1', webContentsId: 20, openerTabId: 'TAB-a', disposition: 'new-window', popupId: 'POP-1' });
assert.equal(tabB.opener_tab_id, 'TAB-a');
assert.equal(registry.getWindow('WIN-popup1').tab_ids.length, 1);
assert.equal(registry.getTabByContentsId(20).tab_id, 'TAB-b');
assert.equal(registry.getTabByContentsId(999), null);
assert.deepEqual(registry.resolveContents(999), { tab_id: 'unknown', window_id: null, state: 'unknown' });

const target = registry.registerTarget({ tabId: 'TAB-a', targetId: 'T1', targetSessionId: 'S1', targetType: 'service_worker' });
assert.equal(target.window_id, 'WIN-main');
assert.throws(() => registry.registerTarget({ tabId: 'TAB-a', targetId: 'T1' }), /already registered/);
assert.throws(() => registry.registerTarget({ tabId: 'TAB-missing', targetId: 'T2' }), /unknown or closed tab/);
assert.equal(registry.getTargetBySession('S1').target_id, 'T1');
assert.equal(registry.getTab('TAB-a').target_ids.length, 1);
assert.equal(registry.detachTarget({ targetSessionId: 'S1' }).detached_utc.length > 0, true);
assert.equal(registry.getTargetBySession('S1'), null);

assert.throws(() => { registry.getTab('TAB-a').title = 'mutated'; }, /read only|Cannot assign/);
registry.updateTab('TAB-a', { title: 'Landing', url: 'https://example.invalid/' });
assert.equal(registry.getTab('TAB-a').title, 'Landing');

registry.registerTarget({ tabId: 'TAB-b', targetId: 'T3', targetSessionId: 'S3' });
const closedB = registry.closeTab('TAB-b', 'analyst');
assert.equal(closedB.close_reason, 'analyst');
assert.ok(closedB.closed_utc);
assert.equal(registry.getTab('TAB-b'), null);
assert.equal(registry.getClosedTab('TAB-b').tab_id, 'TAB-b');
assert.equal(registry.getTargetBySession('S3'), null, 'closing a tab detaches its targets');
assert.deepEqual(registry.resolveContents(20), { tab_id: 'TAB-b', window_id: 'WIN-popup1', state: 'closed' });
assert.throws(() => registry.registerTab({ tabId: 'TAB-b', windowId: 'WIN-main', webContentsId: 21 }), /already registered/, 'closed tab IDs cannot be reused');
assert.equal(registry.getWindow('WIN-popup1').tab_ids.length, 0);
assert.equal(registry.closeTab('TAB-b'), null);

registry.registerTab({ tabId: 'TAB-c', windowId: 'WIN-popup1', webContentsId: 22, openerTabId: 'TAB-b', disposition: 'foreground-tab' });
const closedWindow = registry.closeWindow('WIN-popup1', 'opener-closed');
assert.equal(closedWindow.tabs.length, 1);
assert.equal(closedWindow.tabs[0].close_reason, 'window-opener-closed');
assert.equal(registry.getWindow('WIN-popup1'), null);
assert.equal(registry.listWindows().length, 1);
assert.equal(registry.listWindows({ includeClosed: true }).length, 2);
assert.equal(registry.listTabs().length, 1);
assert.equal(registry.listTabs({ includeClosed: true }).length, 3);

const snapshot = registry.snapshot();
assert.deepEqual(snapshot.live_counts, { windows: 1, tabs: 1, targets: 0 });
assert.equal(snapshot.tabs.length, 3);
assert.equal(JSON.stringify(snapshot), JSON.stringify(JSON.parse(JSON.stringify(snapshot))), 'snapshot serializes deterministically');

console.log(JSON.stringify({ ok: true, test: 'browser-registry' }));
