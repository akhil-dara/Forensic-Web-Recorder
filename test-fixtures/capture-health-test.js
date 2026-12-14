'use strict';
const assert = require('node:assert');
const { CaptureHealthLedger, HEALTH_STATUSES } = require('../lib/capture-health');

let tick = 0;
const changes = [];
const ledger = new CaptureHealthLedger({ onChange: (change) => changes.push(change), clock: () => `2026-01-01T00:00:00.${String(tick++).padStart(3, '0')}Z` });

assert.deepEqual([...HEALTH_STATUSES], ['pending', 'captured', 'partial', 'not-enabled', 'unsupported', 'unavailable', 'redacted', 'truncated', 'encrypted', 'dropped']);
for (const status of HEALTH_STATUSES) { ledger.setSource(`s-${status}`, status, `reason ${status}`); assert.equal(ledger.entry(`s-${status}`).status, status); }
assert.throws(() => ledger.setSource('bad', 'complete'), /Unknown status/);
assert.throws(() => ledger.setSource('Bad Source', 'captured'), /identifier/);
assert.throws(() => ledger.increment('cdp.network', 'Requests'), /identifier/);
assert.throws(() => ledger.increment('cdp.network', 'requests', -1), /non-negative/);
assert.throws(() => ledger.increment('cdp.network', 'requests', Infinity), /non-negative/);

ledger.declare('cdp.network', { description: 'Chrome DevTools Protocol network events', scope: 'per-target' });
assert.equal(ledger.entry('cdp.network').status, 'pending');
assert.equal(ledger.declare('cdp.network').description, 'Chrome DevTools Protocol network events', 'declare is idempotent');
ledger.increment('cdp.network', 'requests');
ledger.increment('cdp.network', 'requests', 2);
assert.equal(ledger.entry('cdp.network').counters.requests, 3);

// Contradictory transitions.
ledger.setSource('netlog', 'not-enabled', 'minimal-mode');
assert.throws(() => ledger.setSource('netlog', 'captured'), /not-enabled/);
ledger.setSource('video.window-main', 'partial', 'encoder-stalled');
ledger.increment('video.window-main', 'dropped', 4);
assert.throws(() => ledger.setSource('video.window-main', 'captured'), /dropped/);

// Duplicate status changes are not re-journaled, detail merges are.
const before = changes.length;
ledger.setSource('cdp.network', 'captured', 'all-targets-attached');
ledger.setSource('cdp.network', 'captured', 'all-targets-attached');
assert.equal(changes.length, before + 1);
ledger.setSource('cdp.network', 'captured', 'all-targets-attached', { max_body_bytes: 50 * 1024 * 1024 });
assert.equal(changes.length, before + 2);
assert.equal(changes.at(-1).kind, 'details');
assert.equal(ledger.entry('cdp.network').details.max_body_bytes, 52428800);
assert.equal(ledger.entry('cdp.network').history.length, 2);
assert.equal(ledger.entry('cdp.network').history[1].previous_status, 'pending');

// Issues attach to sources and increment an issue counter.
const issue = ledger.issue('cdp.network', 'Body evicted', { request_id: 'R1' });
assert.equal(issue.request_id, 'R1');
assert.equal(ledger.entry('cdp.network').counters.issues, 1);
assert.equal(changes.at(-1).kind, 'issue');

// Snapshot is deterministic and self-contained.
const a = JSON.stringify(ledger.snapshot());
tick -= 1;
const b = JSON.stringify(ledger.snapshot());
assert.equal(a, b);
const snapshot = ledger.snapshot();
assert.deepEqual(Object.keys(snapshot.sources), Object.keys(snapshot.sources).slice().sort());
assert.equal(snapshot.summary.overall, 'in-progress', 'pending sources keep the ledger in progress');
assert.ok(snapshot.issues.length === 1);
const serialized = JSON.parse(a);
serialized.sources['cdp.network'].counters.requests = 99;
assert.equal(ledger.entry('cdp.network').counters.requests, 3, 'snapshot is a copy');

// Finalize converts pending → unavailable and the overall verdict reflects degraded sources.
const finalized = ledger.finalize();
assert.ok(finalized.includes('s-pending'));
assert.equal(ledger.entry('s-pending').status, 'unavailable');
assert.equal(ledger.summary().overall, 'partial');
assert.equal(ledger.summary().counts.pending, undefined);

const clean = new CaptureHealthLedger();
clean.setSource('a', 'captured');
clean.setSource('b', 'captured');
assert.equal(clean.summary().overall, 'captured');
clean.setSource('c', 'not-enabled', 'policy');
assert.equal(clean.summary().overall, 'limited');
const broken = new CaptureHealthLedger({ onChange: () => { throw new Error('boom'); } });
assert.doesNotThrow(() => broken.setSource('x', 'captured'));

console.log(JSON.stringify({ ok: true, test: 'capture-health' }));
