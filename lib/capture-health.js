'use strict';

/**
 * Per-source capture-health ledger.
 *
 * Every acquisition source (CDP network, NetLog, video track, clipboard hooks…)
 * carries its own machine-readable status plus counters and issues. A valid hash
 * chain never implies completeness; completeness claims come only from here and
 * are always per source.
 */

const STATUSES = Object.freeze(['pending', 'captured', 'partial', 'not-enabled', 'unsupported', 'unavailable', 'redacted', 'truncated', 'encrypted', 'dropped']);
const STATUS_SET = new Set(STATUSES);
const NAME_PATTERN = /^[a-z][a-z0-9._-]{0,79}$/;

function assertName(value, label) {
  if (typeof value !== 'string' || !NAME_PATTERN.test(value)) throw new TypeError(`${label} must be a lower-case identifier, got ${JSON.stringify(value)}`);
  return value;
}

function sortObject(value) {
  if (Array.isArray(value)) return value.map(sortObject);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortObject(value[key])]));
  return value;
}

class CaptureHealthLedger {
  constructor({ onChange = null, clock = () => new Date().toISOString() } = {}) {
    this.onChange = onChange;
    this.clock = clock;
    this.sources = new Map();
    this.issues = [];
  }

  static get STATUSES() { return STATUSES; }

  declare(sourceId, { description = '', scope = '', status = 'pending', reason = null } = {}) {
    assertName(sourceId, 'sourceId');
    if (this.sources.has(sourceId)) return this.entry(sourceId);
    if (!STATUS_SET.has(status)) throw new RangeError(`Unknown status ${status}`);
    const entry = { source_id: sourceId, description: String(description || ''), scope: String(scope || ''), status, reason: reason === null ? null : String(reason), counters: {}, details: {}, declared_utc: this.clock(), updated_utc: this.clock(), history: [{ status, reason: reason === null ? null : String(reason), at: this.clock() }] };
    this.sources.set(sourceId, entry);
    this.emit('declared', entry);
    return this.entry(sourceId);
  }

  setSource(sourceId, status, reason = null, details = null) {
    assertName(sourceId, 'sourceId');
    if (!STATUS_SET.has(status)) throw new RangeError(`Unknown status ${status}`);
    const entry = this.sources.get(sourceId) || this.rawDeclare(sourceId);
    const normalizedReason = reason === null || reason === undefined ? null : String(reason).slice(0, 500);
    if (status === 'captured' && entry.status === 'not-enabled') throw new Error(`Source ${sourceId} cannot report captured evidence while not-enabled; enable it first with an explicit status change`);
    if (status === 'captured' && (entry.counters.dropped || 0) > 0) throw new Error(`Source ${sourceId} recorded dropped observations and cannot be marked captured; use partial`);
    const unchanged = entry.status === status && entry.reason === normalizedReason;
    if (details && typeof details === 'object') Object.assign(entry.details, sortObject(details));
    if (unchanged && !details) return this.entry(sourceId);
    const previous = entry.status;
    entry.status = status;
    entry.reason = normalizedReason;
    entry.updated_utc = this.clock();
    if (!unchanged) entry.history.push({ status, reason: normalizedReason, previous_status: previous, at: entry.updated_utc });
    if (entry.history.length > 50) entry.history.splice(1, entry.history.length - 50);
    this.emit(unchanged ? 'details' : 'status', entry, { previous_status: previous });
    return this.entry(sourceId);
  }

  increment(sourceId, counter, amount = 1) {
    assertName(sourceId, 'sourceId');
    assertName(counter, 'counter');
    if (!Number.isFinite(amount) || amount < 0) throw new RangeError(`Counter amount must be a non-negative finite number, got ${amount}`);
    const entry = this.sources.get(sourceId) || this.rawDeclare(sourceId);
    entry.counters[counter] = (entry.counters[counter] || 0) + amount;
    entry.updated_utc = this.clock();
    return this.entry(sourceId);
  }

  issue(sourceId, message, extra = {}) {
    assertName(sourceId, 'sourceId');
    const entry = this.sources.get(sourceId) || this.rawDeclare(sourceId);
    const issue = { source_id: sourceId, message: String(message || '').slice(0, 1000), at: this.clock(), ...sortObject(extra) };
    this.issues.push(issue);
    if (this.issues.length > 5000) this.issues.splice(0, this.issues.length - 5000);
    entry.counters.issues = (entry.counters.issues || 0) + 1;
    this.emit('issue', entry, issue);
    return issue;
  }

  entry(sourceId) {
    const entry = this.sources.get(sourceId);
    return entry ? JSON.parse(JSON.stringify(sortObject(entry))) : null;
  }

  rawDeclare(sourceId) {
    const entry = { source_id: sourceId, description: '', scope: '', status: 'pending', reason: null, counters: {}, details: {}, declared_utc: this.clock(), updated_utc: this.clock(), history: [{ status: 'pending', reason: null, at: this.clock() }] };
    this.sources.set(sourceId, entry);
    return entry;
  }

  /** Mark every source still pending as unavailable; call once at finish before sealing. */
  finalize(reason = 'source-never-reported-before-finish') {
    const changed = [];
    for (const [sourceId, entry] of this.sources) if (entry.status === 'pending') { this.setSource(sourceId, 'unavailable', reason); changed.push(sourceId); }
    return changed;
  }

  summary() {
    const counts = {};
    for (const entry of this.sources.values()) counts[entry.status] = (counts[entry.status] || 0) + 1;
    const sources = this.sources.size;
    const captured = counts.captured || 0;
    const pending = counts.pending || 0;
    const degraded = sources - captured - pending - (counts['not-enabled'] || 0) - (counts.unsupported || 0);
    return { sources, counts: sortObject(counts), overall: pending ? 'in-progress' : degraded > 0 ? 'partial' : sources === captured ? 'captured' : 'limited', issue_count: this.issues.length };
  }

  snapshot() {
    const sources = [...this.sources.keys()].sort().map((sourceId) => this.entry(sourceId));
    return sortObject({ ledger_version: '1.0.0', generated_utc: this.clock(), summary: this.summary(), sources: Object.fromEntries(sources.map((entry) => [entry.source_id, entry])), issues: this.issues.map((issue) => ({ ...issue })) });
  }

  emit(kind, entry, extra = {}) {
    if (typeof this.onChange !== 'function') return;
    try { this.onChange({ kind, source_id: entry.source_id, status: entry.status, reason: entry.reason, ...extra }); } catch (_) { /* a journaling failure must never break capture */ }
  }
}

module.exports = { CaptureHealthLedger, HEALTH_STATUSES: STATUSES };
