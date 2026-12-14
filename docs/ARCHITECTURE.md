# Forensic Web Recorder architecture

## Objective

The recorder preserves a browser-owned browsing session as an offline forensic snapshot. It is designed for authorized DFIR, phishing, ClickFix, redirect, fraud, and web investigation work. It is intentionally not an endpoint sandbox.

## Capture boundary

The session begins when the investigator presses **Start investigation** and ends when **Finish** is pressed. It may begin from an entered URL or `about:blank`. Every tab and popup is registered as a logical tab with a stable ID. Every frame and document is associated with its owning tab.

The prototype uses Electron browser integration and Chrome DevTools Protocol instrumentation. The production build should pin the Chromium revision and, when necessary, add instrumentation in Chromium's network service and browser event paths.

## Event model

Every event contains an event ID, UTC timestamp, monotonic timestamp, type, tab ID, page URL, and type-specific fields. Important event types include navigation, redirect, frame attachment, popup, tab registration/close, network request/response/completion/failure, WebSocket open/handshake/frame/close, EventSource message, console, page error, JavaScript dialog, click, pointer, scroll, key category, input metadata, copy/paste, clipboard attempt/result, DOM mutation summary, download, screenshot, and artifact creation.

The event model must make the following query possible: “Show the page and frame that loaded this script, the visible tab URL at that time, the initiator, the request/response, the screenshot, and the interaction that preceded it.”

## PDFs, popups, and downloads

A PDF opened in Chromium is part of the browsing session. The recorder should capture the original PDF navigation, HTTP response metadata, content type, final URL, download event if the investigator saves it, Chromium PDF viewer navigation where exposed, screenshots of the visible PDF viewer, and the downloaded PDF bytes as an artifact. Production should add an explicit PDF body policy so large files can be retained without duplication.

Popup and new-page handling preserves both the browser-context-level creation event and the opener page. The report should show opener tab, trigger interaction if known, destination URL, new tab ID, frame tree, and time spent in the popup.

Downloads are saved inside the case directory with original filename, source URL, MIME type, tab ID, download ID, progress states, completion state, byte size, and SHA-256 hash.

## Console and runtime diagnostics

Console messages are captured through the page preload and Chromium debugging channels. A console event should contain level, serialized arguments, page URL, tab/frame/document ID, source URL, line and column when available, stack trace when available, and timestamp. Duplicate messages from two capture layers should be correlated rather than presented as separate findings.

## Screenshots and video

The prototype captures screenshots on load, selected interactions, and Finish. Production should add a viewport screencast and optional full-window video. Video must be indexed by monotonic time and event ID so a finding can jump to the relevant interval. Screenshots remain compact visual anchors and should be hashed.

## HTTPS and transport evidence

CDP events provide application-level browser evidence. Chromium NetLog can add browser-network state and timing. A production build may capture plaintext at the point where Chromium has decrypted browser-owned content, subject to implementation and privacy boundaries. Unknown protocols must still be retained as raw frames or records, with protocol decoders treated as optional plugins.

The recorder should not claim universal decryption. It must record whether data is plaintext, encrypted, unavailable, redacted, or decoder-unavailable.

## Case packaging

The authoritative package should be content-addressed and portable. Repeated response bodies and scripts are stored once by SHA-256. Structured events are compressed after normalization. HAR, SAZ, and NetLog are exports or optional evidence layers, not the only source of truth.

```text
CASE-ID.webcase.zip
├── manifest.json
├── events.ndjson.gz
├── profile.json
├── artifacts/
│   └── <sha256>.<ext>
└── report.html
```

The manifest includes schema version, capture times, profile, mode, event count, artifact list, hashes, and limitations. Production should add signed manifests, append-only custody events, encrypted sensitive artifacts, and key-management documentation.

## Analysis report

The offline report should provide session summary, timeline, redirect graph, tab/frame map, resource provenance, JavaScript-to-page map, console view, interaction view, clipboard view, socket view, downloads, screenshots, optional video markers, IOC extraction, evidence matrix, and limitations. Every finding should reference event IDs and artifacts.

## Cross-platform strategy

Windows is the primary deployment target. Electron and Chromium integration provide a practical cross-platform shell for Windows, macOS, and Linux. Native packaging and code signing should be produced on native CI runners. The capture schema and report are platform-neutral; profile metadata records OS, browser revision, architecture, locale, timezone, and viewport.

## Current architecture (0.2.0, 2026-11-05)

```
app/main.js                 main process: windows, tabs, popups, context menus, case lifecycle, IPC
app/cdp-instrumentation.js  DevTools Protocol per tab + auto-attached targets; request keys {tab, session, request}
app/video-capture.js        sampled application-window video -> ffmpeg VP9/WebM, frame index, bounded stop
app/context-menu.js         menu construction from WebContents params, closed command allowlist
app/downloads.js            DownloadItem lifecycle, random ids, content-addressed import
app/page-hooks.js           main-world capability hooks (observation only)
app/page-preload.js         isolated-world page instrumentation (interactions, inputs, file selection, clipboard facts)
app/preload.js              contextBridge for the recorder UI
lib/browser-registry.js     case-local identity for windows / tabs / targets with tombstones
lib/popup-coordinator.js    popup requests, dispositions, named-window reuse, relation confidence
lib/capture-health.js       per-source status ledger (journaled on change)
lib/video-track-manager.js  per-window tracks, frame index, drops, nearest-frame seeks
lib/case-manager.js         hash-linked journal, artifacts, manifest, viewer, seal, package
lib/case-model.js           shared (Node + browser) model: entities, relations, timeline buckets, indicators
lib/report.js + lib/viewer  single-file inert offline viewer (CSP, no remote loads)
lib/case-verifier.js        integrity (chain, artifacts, video index, seal) + separate acquisition completeness
tools/verify-case.js        CLI verifier (directory or .webcase.zip)
tools/render-viewer.js      re-render a case viewer with the current viewer code
ui/                         recorder UI: intake, recording surface, evidence panel, context menu, finish dialog, popup-window mode
```

Evidence flow: page/CDP/session observation → `record()` in main (adds `action_id` to interactions, attributes tab/window from the registry) → `CaseManager.addEvent` (sequence, UTC + monotonic clocks, hash chain, fsync) → live feed to the UI. Finish drains sources in a fixed order with deadlines, finalizes the health ledger, journals `session-sealing`, closes the journal, writes exports/manifest/viewer, then `seal.json` and the zip.
