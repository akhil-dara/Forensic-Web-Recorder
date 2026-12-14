'use strict';
// A copy whose text the page replaced: pairing the analyst's selection at a copy with the page's write (either first, within 1.5 s,
// one tab), the relation, the address kinds, and the model's observation. The selection is never in what is returned. Pure logic.
const assert = require('node:assert'); const crypto = require('node:crypto');
const { CopyCompare, compare } = require('../app/copy-compare'); const M = require('../lib/case-model');
const MINE = '0x52908400098527886E0F7030069857D2E4169EE7'; const THEIRS = '0x8f386ac6050b21af0e34864eabf0308f89c6f13c'; // made up / public test values
let t = 1000; const cc = new CopyCompare(() => t);
// selection first, then the page's write: a swapped address
assert.equal(cc.add('T1', { selection: MINE, event_id: 'C1' }), null);
t += 30; const r = cc.add('T1', { written: THEIRS, event_id: 'W1', method: 'copy-event clipboardData.setData' });
assert.equal(r.relation, 'different text'); assert.equal(r.address_replaced, true); assert.equal(r.selection_kind, 'Ethereum-style address'); assert.equal(r.written_kind, 'Ethereum-style address');
assert.equal(r.copy_event_id, 'C1'); assert.equal(r.write_event_id, 'W1'); assert.equal(r.selection_length, MINE.length); assert.equal(r.selection_sha256, crypto.createHash('sha256').update(MINE).digest('hex'));
assert.ok(!JSON.stringify(r).includes(MINE), 'the selection is never returned'); assert.equal(r.tab_id, 'T1');
// write first, then the selection (the page's handler can run before the preload's listener)
t += 5000; assert.equal(cc.add('T1', { written: 'Read more at https://site.test/a', event_id: 'W2' }), null); t += 20;
assert.equal(cc.add('T1', { selection: 'Some paragraph', event_id: 'C2' }).relation, 'different text');
t += 5000; cc.add('T1', { selection: 'Some paragraph', event_id: 'C3' }); t += 20; assert.equal(cc.add('T1', { written: 'Some paragraph' + String.fromCharCode(10) + 'Read more at https://site.test/a', event_id: 'W3' }).relation, 'the selection with text added');
t += 5000; cc.add('T1', { selection: '  same text ', event_id: 'C4' }); t += 20; assert.equal(cc.add('T1', { written: 'same text', event_id: 'W4' }).relation, 'the same text');
t += 5000; cc.add('T1', { selection: '', event_id: 'C5' }); t += 20; assert.equal(cc.add('T1', { written: 'powershell -c x', event_id: 'W5' }).relation, 'nothing was selected');
// not paired: another tab, or more than 1.5 s apart, or a write already used
t += 5000; cc.add('T1', { selection: MINE, event_id: 'C6' }); assert.equal(cc.add('T2', { written: THEIRS, event_id: 'W6' }), null, 'another tab');
t += 1600; assert.equal(cc.add('T1', { written: THEIRS, event_id: 'W7' }), null, 'too late');
assert.equal(compare(MINE, THEIRS).address_replaced, true); assert.equal(compare('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq', 'hello').address_replaced, false, 'a non-address written is replaced text, not an address swap');
// the model: a swapped address is high, other replaced text notable, added text informational
const iso = (ms) => new Date(Date.parse('2026-11-28T10:00:00Z') + ms).toISOString(); let seq = 0; const ev = (type, x) => ({ event_id: 'E' + (++seq), event_sequence: seq, type, timestamp_utc: iso(seq * 10), tab_id: 'TAB-1', ...x });
const events = [ev('copy', { is_trusted: true }), ev('clipboard-write-attempt', { operation: 'write', method: 'copy-event clipboardData.setData', content_text: THEIRS })];
events.push(ev('clipboard-selection-compared', { ...compare(MINE, THEIRS, { copy_event_id: 'E1', write_event_id: 'E2', write_method: 'copy-event clipboardData.setData' }) }));
events.push(ev('clipboard-selection-compared', { ...compare('a paragraph of text', 'Read more', { copy_event_id: 'E1', write_event_id: 'E2' }) }));
events.push(ev('clipboard-selection-compared', { ...compare('a paragraph of text', 'a paragraph of text - Read more', { copy_event_id: 'E1', write_event_id: 'E2' }) }));
const obs = M.deriveObservations(M.buildCaseModel({ manifest: { case_id: 'CLIP' }, events, artifacts: [] }), events).filter((o) => /clipboard-copy/.test(o.id));
const high = obs.find((o) => o.weight === 'high'); assert.ok(high && high.title === 'Copied Ethereum-style address replaced on the clipboard by the page', JSON.stringify(obs.map((o) => o.title)));
assert.match(high.detail, /an Ethereum-style address [(]42 characters[)] and the page wrote different text toward the clipboard instead, itself an Ethereum-style address [(]42 characters[)], with copy-event clipboardData[.]setData/);
assert.ok(!high.detail.includes(MINE) && high.event_indexes.includes(0) && high.event_indexes.includes(1), 'cites the copy and the write, never the selection');
assert.ok(obs.some((o) => o.weight === 'notable' && /replaced by the page/.test(o.title))); assert.ok(obs.some((o) => o.id === 'clipboard-copy-appended' && o.weight === 'info'));
assert.ok(M.behaviourTags(obs).some((x) => /copied text replaced/.test(x.label || x)));
console.log(JSON.stringify({ ok: true, test: 'copy compare: clipper swaps, appended text, pairing' }));
