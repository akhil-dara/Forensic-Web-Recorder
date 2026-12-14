'use strict';
// Which script "asked to hear typing". The case model named the first other-site script anywhere
// in a key listener's call stack, so a monitor whose function stands in for addEventListener (mPulse boomerang) was named as the
// script that asked, though the call came from the page's own jQuery. A stack can hold several scripts, at either end (functions that
// stand in for addEventListener inside, wrappers of the callback that ran outside), and does not show which chose to add the listener.
// Expected: "asked" only when every frame with an address is of one other site and the stack is shorter than the hook keeps; otherwise
// the observation says the call went through the other sites' scripts and lists the frames. No browser.
const assert = require('node:assert'); const M = require('../lib/case-model');
const t0 = Date.parse('2026-12-06T14:00:00Z'); let seq = 0;
const fr = (fn, url) => ({ fn, url, line: 1, col: 1 });
const listener = (ms, type, kind, caller) => ({ event_id: 'L' + (++seq), event_sequence: seq, type: 'main-world-hook-event', hook_event_name: 'key-listener-added', timestamp_utc: new Date(t0 + ms).toISOString(), tab_id: 'TAB-1', page_url: 'https://bank.example/login', hook_data: { capability: 'input', event_type: type, target_kind: kind }, caller });
const obs = (list) => { const evs = [{ event_id: 'S', event_sequence: 0, type: 'session-start', timestamp_utc: new Date(t0).toISOString() }].concat(list); const m = M.buildCaseModel({ manifest: { case_id: 'A' }, events: evs, artifacts: [] }); return M.deriveObservations(m, m.events || evs).filter((o) => o.id === 'script-listens-to-typing'); };
const ZONE = 'https://www.bank.example/polyfills.js'; const MON = 'https://mon.example-cdn.test/boomerang.js'; const JQ = 'https://static.bank.example/jquery.js';

// 1. every frame of one other site, a short stack: that script asked
{ const o = obs([listener(100, 'keydown', 'password field', [fr('Object.addListener', MON), fr('new u', MON), fr('Object.init', MON)])]);
  assert.equal(o.length, 1); assert.equal(o[0].weight, 'notable'); assert.equal(o[0].title, 'A script from mon.example-cdn.test asked to hear typing in a password field'); }
// 2. the page's own jQuery called through a monitor's stand-in for addEventListener: the call went through the monitor's script
{ const o = obs([listener(100, 'keyup', 'password field', [fr('K.N [as scheduleFn]', ZONE), fr('_.scheduleEventTask', ZONE), fr('HTMLDocument.<anonymous>', ZONE), fr('HTMLDocument.BOOMR_plugins_errors_wrapped_function [as addEventListener]', MON), fr('a0iL', JQ), fr('Object.add', JQ)])]);
  assert.equal(o.length, 1); assert.equal(o[0].weight, 'notable', 'still notable: another site is in the call');
  assert.equal(o[0].title, 'A key listener was added to a password field through scripts from mon.example-cdn.test'); assert.ok(!/asked/.test(o[0].title));
  assert.ok(/innermost first: K\.N \[as scheduleFn\] \(www\.bank\.example\), .*BOOMR_plugins_errors_wrapped_function \[as addEventListener\] \(mon\.example-cdn\.test\), a0iL \(static\.bank\.example\)/.test(o[0].detail), o[0].detail);
  assert.ok(/does not show which script chose to add the listener/.test(o[0].detail)); assert.ok(!/may go on beyond/.test(o[0].detail), 'six frames: not cut short'); }
// 3. one other site only, but as long as the hook keeps: the outer caller is not known
{ const deep = []; for (let k = 0; k < 16; k++) deep.push(fr('f' + k, MON)); const o = obs([listener(100, 'keydown', 'password field', deep)]);
  assert.equal(o[0].title, 'A key listener was added to a password field through scripts from mon.example-cdn.test'); assert.ok(/may go on beyond these/.test(o[0].detail));
  const old = deep.slice(0, 8); const o8 = obs([listener(100, 'keydown', 'password field', old)]); assert.ok(!/asked/.test(o8[0].title), 'eight frames, as cases earlier kept: not known either'); }
// 4. two other sites and no frame of the page's own: not one script, so not "asked"
{ const o = obs([listener(100, 'keydown', 'document', [fr('on', 'https://code.jquery.test/jquery.js'), fr('Dropdown', 'https://cdn.bootstrap.test/bootstrap.js')])]);
  assert.equal(o[0].title, 'A key listener was added on the document through scripts from code.jquery.test, cdn.bootstrap.test'); assert.equal(o[0].weight, 'info'); }
// 5. the page's own scripts only: nothing reported
{ assert.equal(obs([listener(100, 'keydown', 'password field', [fr('a', ZONE), fr('b', JQ)])]).length, 0); }
// 6. more than three groups: one line, entries marked when the call went through scripts
{ const list = []; ['a', 'b', 'c'].forEach((x, k) => list.push(listener(100 + k, 'keydown', 'document', [fr('f', 'https://' + x + '.other' + k + '.test/s.js')]))); list.push(listener(200, 'keydown', 'window', [fr('w', MON), fr('g', JQ)]));
  const o = obs(list); assert.equal(o.length, 1); assert.equal(o[0].title, 'Key listeners were added in the page by calls that went through scripts from 4 other sites'); assert.ok(/mon\.example-cdn\.test: keydown on the window \(went through\)/.test(o[0].detail) && /a\.other0\.test: keydown on the document;/.test(o[0].detail), o[0].detail);
  const allAsked = obs(list.slice(0, 3).concat([listener(300, 'keydown', 'window', [fr('w', 'https://d.other3.test/s.js')])])); assert.equal(allAsked[0].title, 'Scripts from 4 other sites asked to hear typing in the page'); }
console.log(JSON.stringify({ ok: true, test: 'which script asked to hear typing, from the call stack' }));
