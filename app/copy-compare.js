'use strict';
// A copy whose text the page replaced. A clipper script listens for copy and writes its own text (often its own wallet address) in
// place of what was selected. The page preload reads the analyst's selection at a trusted copy or cut in its isolated world; the
// page's write toward the clipboard is quarantined by the main-world hook. This pairs the two on one tab within 1.5 s, whichever is
// seen first, and says how they relate. The selection is the analyst's own text: it is held here in memory for the pairing only, and
// what is journaled is its length, SHA-256 and the kind of address it reads as. The page's text is already on its write event.
// Pure logic, no Electron: main.js feeds it and records what it returns.

const crypto = require('node:crypto');
const { addressKind } = require('../lib/case-model');

const WINDOW_MS = 1500;

class CopyCompare {
  constructor(now = () => Date.now()) { this.byTab = new Map(); this.now = now; }
  /** item: { selection } from a trusted copy or cut, or { written, method } from a page write; with event_id. Returns the comparison when this completes a pair, else null. */
  add(tabId, item) {
    if (!tabId || !item) return null; const t = this.now();
    const list = (this.byTab.get(tabId) || []).filter((x) => t - x.ms <= WINDOW_MS); const entry = { ...item, ms: t };
    const isSel = typeof entry.selection === 'string'; if (!isSel && typeof entry.written !== 'string') return null;
    const other = list.find((x) => !x.used && (isSel ? typeof x.written === 'string' : typeof x.selection === 'string'));
    if (!other) { list.push(entry); this.byTab.set(tabId, list.slice(-10)); return null; }
    other.used = true; this.byTab.set(tabId, list);
    const sel = isSel ? entry : other; const wr = isSel ? other : entry;
    return compare(sel.selection, wr.written, { tab_id: tabId, copy_event_id: sel.event_id, write_event_id: wr.event_id, write_method: wr.method || undefined }, sel.sensitive === true);
  }
  clear() { this.byTab.clear(); }
}

/** How the page's write relates to what was selected; lengths, hash and kinds only for the selection. */
function compare(selection, written, ids = {}, withholdHash = false) {
  const s = String(selection); const w = String(written); const st = s.trim(); const wt = w.trim(); const sk = addressKind(s); const wk = addressKind(w);
  const relation = !st ? 'nothing was selected' : wt === st ? 'the same text' : wt.includes(st) ? 'the selection with text added' : 'different text';
  return { ...ids, source_id: 'page.clipboard', derived: true, relation, selection_length: s.length, selection_sha256: withholdHash ? undefined : crypto.createHash('sha256').update(s).digest('hex'), selection_hash_withheld: withholdHash ? 'copied from a field that looks sensitive' : undefined, written_length: w.length, selection_kind: sk || undefined, written_kind: wk || undefined, address_replaced: Boolean(sk && wk && relation === 'different text'), note: 'what the analyst selected at the copy compared with what the page wrote toward the clipboard; the selection is not kept, the page text is on the write event' };
}

module.exports = { CopyCompare, compare, WINDOW_MS };
