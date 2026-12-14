'use strict';
const assert = require('node:assert');
const { BrowserRegistry } = require('../lib/browser-registry');
const { PopupCoordinator } = require('../lib/popup-coordinator');

let now = 1000;
const registry = new BrowserRegistry();
registry.registerWindow({ windowId: 'WIN-main', kind: 'main' });
registry.registerTab({ tabId: 'TAB-a', windowId: 'WIN-main', webContentsId: 1, disposition: 'initial' });
registry.registerTab({ tabId: 'TAB-b', windowId: 'WIN-main', webContentsId: 2, disposition: 'analyst' });
let ids = 0;
const coordinator = new PopupCoordinator({ registry, clock: () => now, ttlMs: 5000, gestureWindowMs: 2000, idFactory: () => `POP-${++ids}` });

// Page-initiated popup with no recorded interaction → unknown relation.
const unknown = coordinator.request({ openerTabId: 'TAB-a', url: 'https://example.invalid/popup', disposition: 'foreground-tab' });
assert.equal(unknown.relation_confidence, 'unknown');
assert.equal(unknown.opener_window_id, 'WIN-main');
assert.equal(unknown.routing, 'recorder-tab');
assert.equal(unknown.status, 'pending');

// Interaction then popup inside gesture window → derived; outside → unknown.
coordinator.noteInteraction('TAB-a', { actionId: 'ACT-1', type: 'click', at: now });
now += 500;
const derived = coordinator.request({ openerTabId: 'TAB-a', url: 'https://example.invalid/2', disposition: 'new-window', userGesture: true });
assert.equal(derived.relation_confidence, 'derived');
assert.equal(derived.trigger_action_id, 'ACT-1');
assert.equal(derived.routing, 'recorder-window');
now += 5000;
const late = coordinator.request({ openerTabId: 'TAB-a', url: 'https://example.invalid/3' });
assert.equal(late.relation_confidence, 'unknown');
assert.match(late.relation_evidence, /outside-gesture-window/);

// Recorder-issued command → direct.
const direct = coordinator.request({ openerTabId: 'TAB-b', url: 'https://example.invalid/4', disposition: 'background-tab', triggerActionId: 'MENU-9', origin: 'recorder' });
assert.equal(direct.relation_confidence, 'direct');
assert.equal(direct.trigger_action_id, 'MENU-9');
// A page may not claim direct causality by supplying a trigger id.
const spoofed = coordinator.request({ openerTabId: 'TAB-b', url: 'https://example.invalid/5', triggerActionId: 'MENU-9', origin: 'page' });
assert.notEqual(spoofed.relation_confidence, 'direct');

// Two simultaneous popups from different openers keep their own opener.
assert.equal(coordinator.get(unknown.popup_id).opener_tab_id, 'TAB-a');
assert.equal(coordinator.get(direct.popup_id).opener_tab_id, 'TAB-b');
assert.throws(() => coordinator.request({ popupId: unknown.popup_id, openerTabId: 'TAB-a' }), /already requested/);
assert.throws(() => coordinator.request({ url: 'x' }), /openerTabId/);

// Consume preserves POST metadata and marks history; second consume returns null.
const postBody = { contentType: 'application/x-www-form-urlencoded', data: [{ bytes: Buffer.from('a=1&b=2') }] };
const post = coordinator.request({ openerTabId: 'TAB-a', url: 'https://example.invalid/post', postBody, referrer: { url: 'https://example.invalid/', policy: 'strict-origin' } });
assert.equal(post.post_body_present, true);
assert.equal(post.post_body_size, 7);
assert.equal(post.referrer_url, 'https://example.invalid/');
const consumed = coordinator.consume(post.popup_id);
assert.equal(consumed.postBody, postBody);
assert.equal(consumed.status, 'consumed');
assert.equal(coordinator.consume(post.popup_id), null);
const bound = coordinator.bindDestination(post.popup_id, { tabId: 'TAB-c', windowId: 'WIN-main' });
assert.equal(bound.destination_tab_id, 'TAB-c');
assert.equal(bound.status, 'bound');

// Named-window reuse resolves to the previously bound tab instead of a new popup.
const named = coordinator.request({ openerTabId: 'TAB-a', url: 'https://example.invalid/named', frameName: 'evil' });
assert.equal(named.reused_tab_id, null);
coordinator.consume(named.popup_id);
coordinator.bindDestination(named.popup_id, { tabId: 'TAB-named' });
const reuse = coordinator.request({ openerTabId: 'TAB-a', url: 'https://example.invalid/named2', frameName: 'evil' });
assert.equal(reuse.reused_tab_id, 'TAB-named');
assert.equal(reuse.routing, 'named-window-reuse');
coordinator.forgetTab('TAB-named');
assert.equal(coordinator.request({ openerTabId: 'TAB-a', url: 'x', frameName: 'evil' }).reused_tab_id, null, 'closed named window is not reused');

// Failure and expiry.
assert.equal(coordinator.fail(unknown.popup_id, 'blocked').status, 'failed');
assert.equal(coordinator.get(unknown.popup_id).failure_reason, 'blocked');
now += 10000;
const expired = coordinator.expire();
assert.ok(expired.length >= 1);
assert.ok(expired.every((item) => item.status === 'expired'));
assert.equal(coordinator.pendingCount(), 0);

// Opener closed before request still yields a record with opener_state closed.
registry.closeTab('TAB-b');
const orphan = coordinator.request({ openerTabId: 'TAB-b', url: 'https://example.invalid/orphan' });
assert.equal(orphan.opener_state, 'closed');
assert.equal(coordinator.request({ openerTabId: 'TAB-ghost', url: 'x' }).opener_state, 'unknown');

// a second open with the same name before the first is bound finds the first (named window reuse while the first is still opening)
{ const { PopupCoordinator } = require('../lib/popup-coordinator'); const reg = { getAnyTab: () => ({ window_id: 'W1' }) }; const pc = new PopupCoordinator({ registry: reg, clock: () => 1000 });
  const a = pc.request({ popupId: 'P1', openerTabId: 'T1', url: 'https://x.test/1', frameName: 'win' }); assert.equal(a.routing, 'recorder-tab'); assert.equal(pc.unboundNamed('T1', 'win', 'P2'), 'P1'); assert.equal(pc.unboundNamed('T1', '_blank', 'P2'), null); assert.equal(pc.unboundNamed('T2', 'win', 'P2'), null);
  pc.consume('P1'); assert.equal(pc.unboundNamed('T1', 'win', 'P2'), 'P1', 'still unbound after consume'); pc.bindDestination('P1', { tabId: 'T9' }); assert.equal(pc.unboundNamed('T1', 'win', 'P2'), null, 'bound: found through the name map instead');
  const b = pc.request({ popupId: 'P2', openerTabId: 'T1', url: 'https://x.test/2', frameName: 'win' }); assert.equal(b.reused_tab_id, 'T9'); assert.equal(pc.markReuse('P2', 'T9').routing, 'named-window-reuse'); }
// A page opens a named window, then opens the same name again before the first is loaded. The second waits for the
// window; it may load there only once the window's own first load was asked for, else that first load (issued a moment later by the
// recorder window) replaces it and the tab ends on the older address, where a browser ends on the newer one.
{ let t = 0; const pc = new PopupCoordinator({ registry: new BrowserRegistry(), clock: () => t, ttlMs: 60000, idFactory: () => 'X' });
  const alive = new Set(['T5']); const has = (id) => alive.has(id);
  pc.request({ popupId: 'P1', openerTabId: 'T1', url: 'https://x.test/race1', frameName: 'race' });
  assert.equal(pc.namedWindowState('P1', has, 200), 'wait', 'requested, no tab yet: wait');
  pc.bindDestination('P1', { tabId: 'T5' });
  assert.equal(pc.namedWindowState('P1', has, 300), 'wait', 'its tab exists but its own first load was not asked for: wait');
  pc.consume('P1');
  assert.equal(pc.namedWindowState('P1', has, 400), 'reuse', 'its own first load was asked for: load the later address there');
  alive.delete('T5'); assert.equal(pc.namedWindowState('P1', has, 500), 'closed', 'the window was closed after it loaded');
  alive.add('T6'); pc.request({ popupId: 'P3', openerTabId: 'T1', url: 'https://x.test/a', frameName: 'w3' }); pc.bindDestination('P3', { tabId: 'T6' });
  assert.equal(pc.namedWindowState('P3', has, 16000), 'reuse', 'bound but never loaded for 15 s: use the window anyway');
  pc.request({ popupId: 'P4', openerTabId: 'T1', url: 'https://x.test/b', frameName: 'w4' }); assert.equal(pc.namedWindowState('P4', has, 16000), 'give-up', 'never bound within 15 s');
  pc.request({ popupId: 'P5', openerTabId: 'T1', url: 'https://x.test/c', frameName: 'w5' }); pc.fail('P5', 'x'); assert.equal(pc.namedWindowState('P5', has, 10), 'give-up', 'failed');
  assert.equal(pc.namedWindowState('P-none', has, 10), 'give-up', 'unknown request'); }
console.log(JSON.stringify({ ok: true, test: 'popup-coordinator' }));
