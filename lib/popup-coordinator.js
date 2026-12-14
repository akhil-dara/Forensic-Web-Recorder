'use strict';

/**
 * Coordinates popup/window-open requests between the main-process window-open
 * handler and the recorder UI that materializes the destination tab/window.
 *
 * Causality rules (see design spec §1):
 *  - `direct`  : the recorder itself issued the command (context-menu "open in new tab").
 *  - `derived` : a page-initiated open followed a recorded analyst interaction on the
 *                same tab inside the gesture window; the relation is inferred, not observed.
 *  - `unknown` : nothing links the popup to an analyst action.
 */

const RELATIONS = new Set(['direct', 'derived', 'unknown']);
const DEFAULT_GESTURE_WINDOW_MS = 2500;

class PopupCoordinator {
  constructor({ registry, clock = () => Date.now(), ttlMs = 60000, gestureWindowMs = DEFAULT_GESTURE_WINDOW_MS, idFactory } = {}) {
    if (!registry) throw new TypeError('PopupCoordinator requires a registry');
    this.registry = registry;
    this.clock = clock;
    this.ttlMs = ttlMs;
    this.gestureWindowMs = gestureWindowMs;
    this.idFactory = idFactory || (() => `POP-${Math.random().toString(36).slice(2, 10)}`);
    this.pending = new Map();
    this.history = new Map();
    this.lastInteraction = new Map();
    this.namedWindows = new Map();
    this.sequence = 0;
  }

  /** Record the most recent analyst/page interaction per tab so page-initiated popups can be *derived* from it. */
  noteInteraction(tabId, { actionId, type = 'interaction', at = this.clock() } = {}) {
    if (!tabId || !actionId) return;
    this.lastInteraction.set(tabId, { action_id: actionId, type, at });
  }

  request({ popupId = this.idFactory(), openerTabId, openerWindowId = null, sourceFrameId = null, url = 'about:blank', frameName = '', disposition = 'other', referrer = null, postBody = null, userGesture = null, triggerActionId = null, origin = 'page' }) {
    if (!openerTabId) throw new TypeError('openerTabId is required');
    if (this.pending.has(popupId) || this.history.has(popupId)) throw new Error(`Popup ${popupId} already requested`);
    const opener = this.registry.getAnyTab(openerTabId);
    const now = this.clock();
    let relation = 'unknown';
    let relatedActionId = null;
    let relationEvidence = 'no-recorded-interaction';
    if (triggerActionId && origin === 'recorder') { relation = 'direct'; relatedActionId = triggerActionId; relationEvidence = 'recorder-issued-command'; }
    else {
      const last = this.lastInteraction.get(openerTabId);
      if (last && now - last.at <= this.gestureWindowMs) { relation = 'derived'; relatedActionId = last.action_id; relationEvidence = `page-open-within-${this.gestureWindowMs}ms-of-${last.type}`; }
      else if (last) relationEvidence = `last-interaction-${now - last.at}ms-earlier-outside-gesture-window`;
    }
    const reusedTabId = frameName && !['_blank', '_self', '_top', '_parent'].includes(frameName) ? this.namedWindows.get(`${openerTabId}\u0000${frameName}`) || null : null;
    const postBodySize = postBody?.data?.reduce?.((size, item) => size + (item.bytes?.length || 0), 0) || 0;
    const record = {
      popup_id: popupId,
      sequence: ++this.sequence,
      opener_tab_id: openerTabId,
      opener_window_id: openerWindowId || opener?.window_id || null,
      opener_state: opener ? (opener.closed_utc ? 'closed' : 'live') : 'unknown',
      source_frame_id: sourceFrameId,
      url: String(url || 'about:blank'),
      frame_name: String(frameName || ''),
      disposition: String(disposition || 'other'),
      referrer_url: referrer?.url || (typeof referrer === 'string' ? referrer : '') || '',
      referrer_policy: referrer?.policy || null,
      post_body_present: Boolean(postBody),
      post_body_size: postBodySize,
      post_body_content_type: postBody?.contentType || null,
      user_gesture: userGesture,
      relation_confidence: relation,
      trigger_action_id: relatedActionId,
      relation_evidence: relationEvidence,
      reused_tab_id: reusedTabId,
      routing: reusedTabId ? 'named-window-reuse' : disposition === 'new-window' ? 'recorder-window' : 'recorder-tab',
      requested_at: now,
      status: 'pending',
      destination_tab_id: null,
      destination_window_id: null
    };
    this.pending.set(popupId, { record, postBody });
    return { ...record };
  }

  consume(popupId) {
    const entry = this.pending.get(popupId);
    if (!entry) return null;
    this.pending.delete(popupId);
    entry.record.status = 'consumed';
    entry.record.consumed_at = this.clock();
    this.history.set(popupId, entry.record);
    return { ...entry.record, postBody: entry.postBody };
  }

  /** Bind the materialized destination so later events can be joined to the popup request. */
  bindDestination(popupId, { tabId, windowId = null }) {
    const record = this.history.get(popupId) || this.pending.get(popupId)?.record;
    if (!record) return null;
    record.destination_tab_id = tabId;
    record.destination_window_id = windowId;
    record.status = 'bound';
    if (record.frame_name && !['_blank', '_self', '_top', '_parent'].includes(record.frame_name)) this.namedWindows.set(`${record.opener_tab_id}\u0000${record.frame_name}`, tabId);
    return { ...record };
  }

  fail(popupId, reason) {
    const entry = this.pending.get(popupId);
    const record = entry ? entry.record : this.history.get(popupId);
    if (!record) return null;
    this.pending.delete(popupId);
    record.status = 'failed';
    record.failure_reason = String(reason || 'unknown');
    this.history.set(popupId, record);
    return { ...record };
  }

  expire(now = this.clock()) {
    const expired = [];
    for (const [popupId, entry] of this.pending) {
      if (now - entry.record.requested_at >= this.ttlMs) { this.pending.delete(popupId); entry.record.status = 'expired'; this.history.set(popupId, entry.record); expired.push({ ...entry.record }); }
    }
    return expired;
  }

  forgetTab(tabId) {
    for (const key of [...this.namedWindows.keys()]) if (this.namedWindows.get(key) === tabId || key.startsWith(`${tabId}\u0000`)) this.namedWindows.delete(key);
    this.lastInteraction.delete(tabId);
  }

  get(popupId) { const record = this.history.get(popupId) || this.pending.get(popupId)?.record; return record ? { ...record } : null; }

  /** The latest earlier popup from this opener with this window name that has been requested but not bound or failed yet. */
  unboundNamed(openerTabId, frameName, exceptPopupId) {
    if (!frameName || ['_blank', '_self', '_top', '_parent'].includes(frameName)) return null; let best = null;
    for (const r of [...[...this.pending.values()].map((e) => e.record), ...this.history.values()]) if (r.popup_id !== exceptPopupId && r.opener_tab_id === openerTabId && r.frame_name === frameName && (r.status === 'pending' || r.status === 'consumed') && (!best || r.sequence > best.sequence)) best = r;
    return best ? best.popup_id : null;
  }

  /**
   * What a later request for the same window name does while it waits for the earlier one (polled): 'wait'; 'reuse' once the earlier
   * window's tab exists and its own first load was asked for (load-popup consumed it; were the later address loaded before, that first
   * load would replace it and the tab would end on the older address), or after 15 s with a live tab whose first load never came;
   * 'closed' when that tab is gone; 'give-up' when the earlier request is unknown, failed or expired, or still has no tab after 15 s.
   */
  namedWindowState(earlierId, hasTab, waitedMs) {
    const r = this.get(earlierId);
    if (!r || r.status === 'failed' || r.status === 'expired') return 'give-up';
    if (r.destination_tab_id && !hasTab(r.destination_tab_id)) return 'closed';
    if (r.destination_tab_id && (r.consumed_at != null || waitedMs > 15000)) return 'reuse';
    return waitedMs > 15000 ? 'give-up' : 'wait';
  }

  /** Mark a request as reusing an existing tab (found after the request was made). */
  markReuse(popupId, tabId) { const record = this.history.get(popupId) || this.pending.get(popupId)?.record; if (!record) return null; record.reused_tab_id = tabId; record.routing = 'named-window-reuse'; return { ...record }; }
  pendingCount() { return this.pending.size; }
}

module.exports = { PopupCoordinator, RELATIONS: [...RELATIONS] };
