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

Please deep research everything and give me.. I'm thinking lot of stuff.. Also video record of everything.. Also a portable viewer of a case.. Where entire video if selected, and top events.. If we select at this place it should show?? User uploaded file.. Clipboard copied or whatever.. Tried to get clipboard or like that lots of stuff.. Everything.. Even websocket interactions etc too??? I don't know just thought... Not sure.. Pls research and help to give a architecture which is promising.. My goal is everyone in soc, ir should use it.. Because it will document and preserve everything.. And also complete detailed.. Also thinking when custom user agent profiles.. Like windows chrome version etc.. Edge version macOS iPad android or their custom input. Whatever.. We can modify chromium source too.. But this should be the best.. Also thinking of a docker based thing too? Which can be portable too anywhere

**Yes—this is a promising product, but I would design it as a browser evidence system with a synchronized case viewer, not simply a browser recorder.** The architecture should join video, interactions, documents, scripts, network activity, clipboard operations, uploads, and downloads into one evidence graph, while explicitly recording what was captured, missed, blocked, transformed, or inferred.

Your existing design is a strong foundation. The biggest changes I recommend are **separating the recorder from the viewer, making browser/document identity and time synchronization first-class, and replacing “preserve everything” with a measurable capture-coverage contract**. CDP has important limitations: uploaded multipart file contents are not generally available through its request-body API, and WebTransport lifecycle events do not constitute complete WebTransport payload capture. [1][2]

Below is a proposed production architecture—not a claim that these capabilities have already been implemented or validated together.

# Product definition

A suitable product promise would be:

> Preserve and explain what happened inside an investigator-controlled browser session, with synchronized visual evidence, browser activity, captured content, provenance, and explicit coverage limitations.

I would avoid:

> Records everything that happened.

That second promise becomes indefensible when a browser uses application-layer encryption, a protocol surface lacks payload instrumentation, a collector drops data, or an operation leaves the browser.

Also retain your original boundary:

**This is not an endpoint sandbox.**

For example, the recorder can preserve a ClickFix page, its copied command, the clipboard operation, and the interaction that triggered it. If the investigator subsequently pastes that command into PowerShell, proving its execution requires separate endpoint telemetry—not an inference from the browser case.

## Three separate components

Build three independently usable products around one case format:

| Component | Purpose | Primary user |
|---|---|---|
| **Recorder** | Own the investigation browser and acquire evidence | SOC analyst, IR investigator, threat researcher |
| **Viewer** | Open a case safely, offline, without the investigation browser or original website | Investigator, reviewer, customer, legal team |
| **Verifier / CLI** | Validate integrity, inspect coverage, search events, and export evidence | Automation, incident-response pipelines, evidence custodians |

A remote Docker deployment should use the **same recorder core and case format**, not become a separate recording implementation.

The portable viewer is especially important. Someone receiving a case should not need your account, a running backend, the original browser profile, or access to the investigated site.

# Recommended architecture

```text
                       TRUSTED CONTROL PLANE

  Desktop UI / Remote UI / CLI
                |
                v
  Investigation supervisor
  - Start / Finish boundaries
  - Case configuration
  - Browser profile selection
  - Permissions and interventions
  - Capture health and quotas
                |
        +-------+----------------------------+
        |                                    |
        v                                    v
  Browser adapter                    Visual capture adapter
  - Electron                         - Browser viewport
  - Chromium / Chrome                - Browser window
  - Actual Edge                      - Optional audio
  - Remote browser                   - Frame / timestamp index
        |
        v
                  UNTRUSTED BROWSING PLANE

  Dedicated browser instance / case-specific profile
  - Tabs, popups, frames
  - Documents and execution contexts
  - Workers and service workers
  - HTTP, WebSockets, streaming content
  - Clipboard and file operations
        |
        +-------------------+--------------------+
        |                   |                    |
        v                   v                    v
  CDP collector      Browser-native hooks   Supplemental layers
  Runtime / Page     Clipboard / uploads    NetLog
  Network / Target   Body streaming         Optional packets / keys
        |                   |                    |
        +-------------------+--------------------+
                            |
                            v
                   Evidence ingestion
                   - Source envelopes
                   - Sequence counters
                   - Clock mapping
                   - Policy enforcement
                   - Loss accounting
                            |
                            v
                 Append-only acquisition journal
                            |
               +------------+------------+
               |                         |
               v                         v
       Content-addressed store     Normalized event stream
       Bodies / scripts / files    Identity and relationships
       Screenshots / video         Coverage and interventions
               |                         |
               +------------+------------+
                            |
                            v
                   Derived analysis index
                   - SQLite or equivalent
                   - Timeline
                   - Evidence graph
                   - IOC extraction
                   - Findings
                            |
                            v
                   Sealed portable case
                            |
                            v
                    Read-only viewer
```

**Architecture recommendation:** keep untrusted browser content, trusted controls, acquisition storage, and analysis/rendering in distinct trust domains.

Electron’s security guidance specifically emphasizes disabling Node integration for remote content, enabling context isolation and renderer sandboxing, and validating IPC senders. Those requirements apply to every investigation tab and popup—not just the main window. [3]

## Avoid an early Chromium fork

Use a phased browser strategy:

| Stage | Browser approach | Why |
|---|---|---|
| Prototype | Electron browser integration plus CDP | Fastest route to proving the case model and analyst workflow |
| First production release | Pinned browser adapter with a documented capability matrix | Establish repeatable, tested evidence acquisition |
| Advanced production | Small, maintained Chromium instrumentation patch set | Close demonstrated acquisition gaps |
| Compatibility adapters | Actual Chrome / Edge, and later real-device integrations | Investigate browser-specific behavior without pretending UA changes reproduce it |

A Chromium fork should be justified by **specific failing evidence tests**, not by the desire to instrument every possible subsystem immediately.

Pin the revision **per release**, but keep releasing security updates. “Pinned” must not mean “left vulnerable indefinitely”; Electron’s own security guidance recommends staying current. [3]

# What “everything” should mean

Define coverage per evidence class, rather than one overall “complete” indicator.

| Evidence class | Practical baseline | Important qualification |
|---|---|---|
| Top-level navigation | Browser events and CDP | Preserve attempted, committed, failed, and same-document navigation separately |
| Tabs and popups | Browser ownership events plus target discovery | Registration must happen before meaningful page activity |
| Frames | Frame lifecycle plus target mapping | A frame is not necessarily a separate target |
| HTTP requests/responses | CDP plus optional native body collection | Application-level evidence is not identical to captured wire bytes |
| Response bodies | Prompt retrieval or native streaming | Record eviction, truncation, decoding, and retrieval failures |
| Uploaded files | File-operation telemetry plus upload-stream capture | File selected is not proof of file transmitted |
| JavaScript | Network bodies plus runtime script discovery | Downloaded, parsed, and executed are different claims |
| Console/errors | Runtime diagnostics with optional page-layer support | Preserve source observations and correlate duplicates |
| WebSockets | Handshake and message events | CDP’s “frame” object represents an entire message, not necessarily a wire fragment. [1][4] |
| EventSource/SSE | Message events plus response-stream capture where supported | Store reconnects and distinguish event semantics from raw stream bytes |
| WebTransport | Lifecycle baseline | Full stream/datagram capture needs additional implementation. [1] |
| WebRTC | Separate capability area | Do not equate HTTP/WebSocket recording with WebRTC capture |
| Clipboard | Attempts, permission decisions, results, and permitted content | Page instrumentation alone is not authoritative |
| DOM | Checkpoints and bounded mutation summaries | Not a substitute for rendered visual evidence |
| Video | Continuous browser-owned visual track | Scope and frame gaps must be explicit |
| Screenshots | Event-linked anchors | A nearby screenshot is not automatically the exact event state |
| Browser storage | Policy-controlled snapshots/deltas | Do not silently export reusable credentials |
| External application launch | Attempt and browser decision | Downstream OS behavior is outside the default boundary |

CDP’s extra network-information events can arrive before or after their corresponding primary events, and some requests do not produce those extra events. Your normalizer must therefore tolerate incomplete and out-of-order observations. [1]

**Recommendation:** expose coverage as a structured manifest and a visible viewer panel, not just a limitations paragraph at the end.

# Identity model

This is the foundation of the product.

Your requirement—

> Show the page and frame that loaded this script, the visible tab URL at that time, the initiator, the request/response, the screenshot, and the interaction that preceded it.

—cannot be answered reliably using only `tab_id`, `page_url`, and timestamps.

## Required identities

Maintain separate identities for:

| Entity | Meaning |
|---|---|
| `case_id` | Evidence package |
| `session_id` | One capture session |
| `browser_instance_id` | A particular browser process lifetime |
| `browser_context_id` | Browser storage/isolation context |
| `logical_tab_id` | Stable user-visible tab identity |
| `window_id` | Browser window containing a tab |
| `target_id` | Browser debugging target |
| `cdp_session_id` | A particular debugging attachment |
| `logical_frame_id` | Recorder-owned frame identity |
| `document_id` | A particular document lifetime |
| `document_activation_id` | A particular activation of that document |
| `execution_context_id` | JavaScript execution environment |
| `worker_id` | Worker or service-worker identity |
| `request_id` | Recorder-owned request identity |
| `request_hop_id` | A specific redirect-chain hop |
| `interaction_id` | Investigator or page interaction |
| `artifact_id` | Stored content object |
| `video_track_id` | A visual recording track |

CDP exposes targets, execution contexts, frame identities, loader identifiers, and request identifiers through different domains; these identifiers have different meanings and should not be collapsed into one “page ID.” [1][5]

### Important correction

Do **not** require every event to have a non-null tab ID.

A worker can serve more than one client, and some browser-level events do not belong to a single tab. CDP also documents worker-fetched requests whose loader identifier is empty. [1]

Use:

- A nullable primary tab association.
- Zero or more related document/tab associations.
- The method used to establish each association.
- An explicit unresolved state.

Never assign a worker event to the “currently active tab” just to fill the field.

## Temporal state matters

Store these separately:

```text
request_url
initiating_document_url
frame_document_url_at_event
top_level_document_url_at_event
visible_address_bar_url_at_event
```

They can legitimately differ.

For example, a child frame might request a script while the top-level document displays one URL and a navigation is transitioning the address bar to another.

**Recommendation:** maintain an append-only state-transition history. The viewer should reconstruct entity state at the selected time rather than show the tab’s final URL everywhere.

Also model:

- Same-document navigation.
- Frame process changes.
- Back/forward restoration.
- Prerender activation.
- Initial `about:blank` documents.
- `blob:` and `data:` documents.
- Documents created by script.
- Detached frames and destroyed execution contexts.

Treat these as validation targets against the pinned browser revision—not assumptions that one navigation event covers them all.

# Event and relationship schemas

Keep the raw source observation and the normalized event distinct.

A proposed event shape:

```typescript
interface EvidenceEvent {
  schemaVersion: string;

  eventId: string;
  eventType: string;

  sessionId: string;
  browserInstanceId: string;

  collectorId: string;
  sourceSequence: string;
  ingestSequence: string;

  sourceClockId: string;
  sourceTimestamp?: string;
  observedUtc: string;
  sessionMonotonicNs: string;
  timestampUncertaintyNs?: string;

  logicalTabId?: string;
  logicalFrameId?: string;
  documentId?: string;
  executionContextId?: string;
  workerId?: string;

  targetId?: string;
  cdpSessionId?: string;

  interactionId?: string;
  requestId?: string;
  requestHopId?: string;

  rawRecordRef?: string;
  artifactRefs: string[];

  captureStatus:
    | "captured"
    | "partial"
    | "unavailable"
    | "redacted"
    | "not_supported"
    | "not_applicable";

  captureReason?: string;
  sensitivityClass: string;

  payload: unknown;
}
```

This is a **proposed schema**, not the format of an existing implementation.

Use strings for large nanosecond counters and sequence values in JSON-facing interfaces so the format does not depend on every consumer safely representing large integers.

## Relationships need evidence

Store graph edges as records:

```typescript
interface EvidenceRelationship {
  relationshipId: string;

  fromEntityId: string;
  toEntityId: string;

  relation:
    | "opened"
    | "initiated"
    | "requested"
    | "redirected_to"
    | "parsed_as"
    | "observed_before"
    | "captured_in"
    | "derived_from";

  basis:
    | "browser_observation"
    | "runtime_stack"
    | "explicit_identifier"
    | "temporal_correlation"
    | "analyst_assertion";

  supportingEventIds: string[];

  confidence?: "high" | "medium" | "low";
}
```

The critical distinction is:

**“Observed immediately before” is not the same as “caused.”**

A click may precede a request, but a timer, background worker, or unrelated frame may actually initiate it.

The viewer should show a “preceding interaction” even where causation is unknown—but label it accurately.

# Clock architecture

Use a session-wide monotonic timeline for joining evidence.

Do not assume every producer shares a clock:

- Browser protocol events.
- Renderer instrumentation.
- Native browser hooks.
- Video encoder.
- Remote-input channel.
- Supervisor.
- Optional packet capture.

CDP network events include monotonic timestamps, and some events also provide wall-clock timestamps; screencast metadata has its own timestamp field. Preserve their original values before normalization. [1]

## Recommended clock records

For each producer, retain:

- Clock identity and process lifetime.
- Raw timestamp.
- Unit and epoch definition.
- Mapping to session monotonic time.
- Calibration samples.
- Estimated uncertainty.
- Clock discontinuities and restarts.

Record both **event time** and **collector receipt time**.

A single global ingest sequence provides a deterministic ingestion order, but it must not be presented as proof of exact causal order across processes.

For remote deployments, timestamp browser activity on the capture worker. Client arrival times should be retained as transport observations, not substituted for capture time.

# Start, Finish, and failure

Define an explicit lifecycle:

```text
CREATED
  -> ARMING
  -> RECORDING
  -> FINISH_REQUESTED
  -> FINALIZING
  -> SEALED

Alternative terminal states:
  RECOVERABLE
  FAILED
  ABORTED
```

## Starting correctly

Recommended sequence:

1. Record the investigator’s Start action.
2. Create or activate the case-specific browser environment.
3. Start the acquisition journal and health monitoring.
4. Enable target discovery and attachment.
5. Apply the selected profile and policies.
6. Start visual capture.
7. Confirm the browser is armed.
8. Allow navigation to the entered URL or continued use of `about:blank`.

Do not navigate to the investigation URL and attach recording afterward.

CDP supports pausing newly attached targets before they run and recursively attaching to related targets, including workers and out-of-process frames. That machinery is useful for reducing early-activity gaps. [5][6]

However, pausing execution is an intervention. Record that it occurred and test its effect on timing-sensitive pages.

## Finishing correctly

At Finish:

- Record the finish-request event and cutoff.
- Disable new investigator actions.
- Mark active requests, sockets, and downloads.
- Stop or suspend further acquisition according to the declared mode.
- Drain already-collected evidence.
- Finalize media segments.
- Flush and verify artifacts.
- Build derived indexes.
- Seal the manifest.

**Do not silently wait for downloads and continue recording as though the session ended at the original button press.**

Offer separate actions:

- **Finish now:** preserve partial operations at the cutoff.
- **Finish after active downloads:** continue recording visibly until completion or cancellation.

Strict cross-process cutoff is a production validation problem. A CDP-only prototype should not claim perfectly simultaneous termination of network, renderer, and encoder activity.

If a body is retrieved after Finish, document whether it contains only previously acquired bytes or may include a post-cutoff tail.

## Capture health is evidence

Create events for:

```text
collector.started
collector.ready
collector.disconnected
collector.reconnected
capture.queue_pressure
capture.dropped_records
capture.artifact_write_failed
capture.body_evicted
capture.video_gap
capture.disk_low
capture.quota_reached
browser.crashed
network_service.restarted
```

Chromium’s network service can restart after a crash, invalidating previously bound loader factories. Your recorder must treat such a restart as an evidence continuity issue, not merely an implementation detail. [7]

# Network acquisition

Use three complementary layers.

| Layer | Main role | What not to claim |
|---|---|---|
| CDP | Requests, responses, initiators, timing, browser-visible payloads | Exact wire reconstruction |
| NetLog | Browser-network diagnostics and additional state | A complete substitute for body acquisition |
| Native hooks | Streaming capture and gaps not covered reliably above | Universal coverage without subsystem-specific work |

Electron exposes NetLog modes that range from metadata to sensitive data and socket bytes. That makes NetLog useful, but the selected mode must be recorded and privacy-controlled. [8]

## Body representation must be explicit

An artifact should identify what bytes it contains:

```text
wire_bytes
encoded_http_entity
decoded_http_entity
cdp_returned_text
runtime_string
application_plaintext
reconstructed_file
```

These are not interchangeable.

For every body, retain:

- Capture layer.
- Capture representation.
- MIME type as declared.
- Encoding information.
- Observed byte counts.
- Stored byte counts.
- Hash.
- Completion status.
- Truncation or omission reason.
- Transformation history.

CDP’s response-body API returns a body plus a base64 indicator; its existence does not establish that the output is an exact copy of the original on-wire representation. [1]

## Avoid body-loss races

Retrieve bodies promptly and stream where supported.

The protocol has bounded body buffers and offers durable-message support to retain bodies across cross-process navigation. Current protocol definitions also document a deadlock-related caveat around the older `Network.enable` durable-message option, so initialization must be revision-aware rather than copied blindly from an example. [1][2]

**Recommendation:** save the exact protocol schema used by the tested browser build, then validate supported commands at startup.

Do not build production against moving tip-of-tree assumptions.

## Redirect handling

Treat every redirect hop as separate evidence.

Preserve:

- Request method and URL for each hop.
- Redirect response.
- Location value.
- Response/body availability.
- Transition type.
- Final outcome.
- Browser versus script navigation linkage.

Do not overwrite an initial request with the final URL.

For headers, distinguish structured header values from verbatim HTTP header text. CDP documents that verbatim response-header text may be unavailable for HTTP/2 and QUIC. [1]

# Scripts and runtime evidence

A JavaScript-to-page map should answer several different questions:

| Question | Required evidence |
|---|---|
| Which page requested this script? | Network/document association |
| Which script initiated the request? | Initiator stack where available |
| Was the script body retained? | Artifact reference and capture status |
| Was the script parsed? | Runtime script discovery |
| Was it actually executed? | Appropriate execution evidence, not merely a download |
| Was it inline, evaluated, or generated? | Runtime source classification |
| What visual state surrounded it? | Linked screenshot/video interval |
| What user activity preceded it? | Interaction relationship, explicitly qualified |

**Recommendation:** treat these as separate states:

```text
requested
received
retained
parsed
execution_observed
```

Do not call a downloaded script “executed” without supporting evidence.

Capture, where available:

- External scripts.
- Inline scripts.
- Worker scripts.
- Evaluated code.
- Blob-generated scripts.
- Script source identifiers.
- Runtime source text.
- WebAssembly modules as a separately declared capability.

A `sourceURL` supplied by a page is a label, not proof that code originated from that URL.

Also avoid automatically fetching source maps from the live internet during evidence review. If an investigator requests enrichment, record that as a separate action and distinguish the new retrieval from the original session.

## Console serialization

Use runtime diagnostics as the primary layer; use preload instrumentation only where it adds something specific.

Recommended fields:

```text
level
argument_summaries
retained_value_snapshots
source_location
stack
execution_context
document
frame
tab
raw_source_observation
serialization_limits
```

Do not casually invoke arbitrary getters, proxies, or object methods to “serialize everything.” Design bounded inspection with explicit truncation and side-effect constraints.

For duplicate observations:

- Keep both raw records.
- Link them into one observation group.
- Show one grouped item by default.
- Do not merge repeated application messages simply because their text matches.

# Clipboard architecture

**Yes—clipboard recording should be a major feature, especially for ClickFix investigations.**

But represent it as a state machine:

```text
operation attempted
        |
        v
permission / policy evaluated
        |
        v
allowed / denied / prompted / failed
        |
        v
browser operation completed
        |
        v
content retained / redacted / unavailable
```

The Clipboard API is asynchronous and can reject access; secure-context and permission requirements matter. A page calling a method is therefore different from successfully reading or changing clipboard contents. [9][10][11]

## Capture these distinctions

| Event | What it establishes |
|---|---|
| Copy keyboard shortcut | An input action occurred |
| DOM copy event | A page received or handled a copy event |
| `writeText()` attempt | Code attempted a clipboard write |
| Browser permission decision | Browser policy allowed or denied access |
| Resolved write result | The API operation reported completion |
| Browser clipboard backend write | Stronger browser-side evidence of the operation |
| Paste event | Clipboard content was offered to a browser target |
| Clipboard read result | Content was returned to the caller |
| OS clipboard changed | A system state changed, but attribution may remain uncertain |

Capture both modern Clipboard API usage and relevant legacy copy/cut behavior; `execCommand()` is deprecated, but it still exists in implementations and should remain a test case. [12][13]

## Three instrumentation layers

### Page-layer telemetry

Useful for:

- Copy/paste events.
- Selection context.
- Target element.
- Associated interaction.
- Call-site stacks where obtainable.

Limitations should be declared.

An isolated Electron preload and the page’s main JavaScript world are different contexts. Merely replacing a function in the preload’s world should not be assumed to instrument the function the page uses. Electron’s context-isolation model is specifically designed to separate those environments. [3]

### Browser permission telemetry

Record:

- Requesting origin.
- Requesting frame.
- Permission type.
- Decision.
- Whether policy or investigator action produced the decision.

Electron exposes clipboard-related permission types, but permission telemetry alone does not prove every API attempt was observed. [14]

### Native browser hooks

For stronger production coverage, instrument:

- API entry or validation paths.
- Browser clipboard IPC/service operations.
- Outcome delivery.
- Data-format handling.
- Permission and policy decisions.

An important design detail: an API call rejected before reaching the browser’s clipboard backend still needs an “attempt denied” observation if your coverage claim includes all attempts.

## Recommended safety boundary

Default to a **case-scoped clipboard workflow**.

Do not continuously scrape the investigator’s unrelated system clipboard.

For remote investigations:

- Keep the remote browser clipboard separate.
- Require explicit user action for host-to-case or case-to-host transfer.
- Record those transfers.
- Never execute copied commands.
- Make copying potentially dangerous command text from the viewer an explicit action.

A viewer should distinguish **“copy IOC”** from **“copy original executable command.”**

# Upload architecture

The user-uploaded-file workflow deserves its own evidence model.

Track:

```text
file chooser requested
file selected
file metadata observed
file bytes retained
upload request initiated
upload bytes observed
upload completed / failed / canceled
server response observed
```

These represent different facts.

**Selecting a file does not prove it was uploaded. A successful HTTP response does not necessarily prove the remote service stored it.**

## Evidence to retain

| Field | Purpose |
|---|---|
| Selection event | Connect file choice to the interaction |
| Owning frame/document/tab | Establish browser context |
| Original filename | Preserve the name shown to the user |
| File size and type | Record selected-file metadata |
| Local-path policy | Avoid exposing unrelated host paths by default |
| Selected-file hash | Identify the selected content, if acquired |
| Retained selected-file artifact | Preserve what was selected |
| Request/hop association | Connect selection to network activity |
| Upload representation | Multipart, raw body, streamed body, generated blob |
| Observed transmitted bytes | Distinguish source file from what the browser sent |
| Completion/failure | Preserve outcome |
| Server response | Preserve what the server reported |

CDP’s `getRequestPostData` explicitly omits files from multipart request bodies. This is a major reason not to promise complete upload preservation from CDP alone. [1][2]

Electron’s upload metadata can expose byte buffers, file paths, and blob identifiers, providing additional acquisition opportunities beyond that CDP API. [15][16]

Electron also exposes a utility for obtaining a backing path from a file object, but JavaScript-created files may have no backing filesystem path. [17]

## Production approach

Use complementary mechanisms:

1. File chooser/drag-and-drop/paste telemetry for selection context.
2. Policy-controlled retention of selected content.
3. Upload-stream acquisition for the actual transmitted representation.
4. Relationships connecting selected files, generated content, and requests.

Test:

- Multipart files.
- Multiple files.
- Directory selection.
- Drag-and-drop.
- Pasted images/files.
- JavaScript-created `File` objects.
- Blobs.
- Sliced files.
- Streamed request bodies.
- Files modified between selection and transmission.
- Canceled and retried uploads.

Do not read an entire directory or an unrelated local path merely because a page mentioned it.

# WebSockets and streaming protocols

**Yes—WebSocket interactions should appear directly in the viewer and on the synchronized timeline.**

For every connection retain:

- URL.
- Owning document or worker.
- Initiator.
- Handshake request and response.
- Subprotocol.
- Open/close/error events.
- Direction.
- Message timestamps.
- Opcode/type.
- Payload artifact references.
- Byte counts and truncation status.

CDP provides WebSocket creation, handshake, message, error, and close events. Its `WebSocketFrame` type describes a complete message, and non-text payloads use base64 representation. [1][18]

## Do not mislabel message evidence

The viewer should call CDP payloads **messages** unless a lower-level collector actually retained wire frames.

Do not claim preservation of:

- Original fragmentation.
- Exact compressed wire payloads.
- Exact masking bytes.
- Packet boundaries.

Those are different acquisition layers.

For payload inspection, support:

- UTF-8 text.
- JSON.
- Hex.
- Binary download.
- Optional protocol decoders.

Decoders should run in restricted processes and create derived results that retain references to the original bytes.

## Other streams

Chrome’s network tooling distinguishes WebSocket messages from streamed events delivered through EventSource, Fetch, and XHR. Your case model should preserve that distinction rather than place everything in a generic “socket” bucket. [19]

Recommended categories:

```text
websocket.message
eventsource.message
http.stream_chunk
webtransport.stream_record
webtransport.datagram
webrtc.datachannel_record
direct_socket.record
```

Only emit payload records for capabilities actually implemented and tested.

For unknown content, retain:

```text
protocol: unknown
capture_layer: declared
representation: declared
payload_status: captured | encrypted | unavailable
decoder_status: unavailable
```

“Unknown decoder” should not mean “discard the bytes.”

But **a browser recorder cannot retain arbitrary protocols it never observes**, and standard network hooks do not automatically cover every browser transport.

# PDFs, popups, and downloads

## PDFs

Keep the PDF navigation, the PDF content, and the viewer’s rendered state as separate evidence objects.

Recommended model:

```text
navigation to PDF
        |
        +--> response metadata
        |
        +--> retained PDF content or retained byte ranges
        |
        +--> browser viewer activation
        |
        +--> visual track / screenshots
        |
        +--> explicit save/download, if performed
```

Chromium has tests specifically for PDFs loaded using range requests, so a viewed PDF must not automatically be treated as one complete downloaded file. [20]

### PDF body policy

Offer:

- **Observed bytes only:** preserve exactly the PDF responses/ranges acquired.
- **Complete acquisition requested:** explicitly acquire remaining content as a documented additional operation.
- **Large-file chunk storage:** retain chunks and manifests without repeated full-file copies.

If reconstruction occurs:

- Preserve range boundaries.
- Track missing regions.
- Validate object identity where possible.
- Label the reconstructed artifact as derived.
- Do not combine ranges from inconsistent versions into an apparently complete original.

Do not silently refetch a PDF after the session and call it the original captured response.

## Popups

Keep both the attempted-open event and the created-tab event.

Electron distinguishes the pre-creation window-open handler from the post-creation event, which supports that separation. [21]

Record:

- Opener tab.
- Opener frame/document where available.
- Requested destination.
- Disposition.
- Trigger interaction, if supported.
- Browser decision.
- New logical tab ID.
- Initial and final URLs.
- Frame/document history.
- Close time.

Distinguish:

- **Popup lifetime:** creation to close.
- **Foreground time:** when it was visible/active.
- **Interaction time:** periods with investigator activity.

A popup existing for several minutes does not prove the investigator spent those minutes viewing it.

## Downloads

Use a download lifecycle, not just a saved-file list.

Retain:

- Browser download identifier.
- Source request relationships.
- Source and final URL.
- Suggested filename.
- Stored artifact identity.
- MIME type.
- Progress states.
- Received/expected byte counts.
- Completion/failure/cancellation.
- SHA-256.
- Partial artifact status.

Never use an untrusted suggested filename directly as a filesystem path.

Prefer content-addressed storage plus filename metadata. Exporting under the original filename should be an explicit operation.

# Video architecture

**For your goal, continuous visual recording should be a core capability—not merely an optional future enhancement.**

However, make the recording scope explicit.

| Track | Captures | Does not establish |
|---|---|---|
| Viewport track | Rendered page area | Full browser chrome or unrelated native dialogs |
| Browser-window track | Browser window and included UI | Everything elsewhere on the desktop |
| Full-desktop track | Broader screen activity | Browser-only privacy boundary |
| Optional audio track | Declared captured audio source | Universal capture across platforms and permission states |

CDP screencast provides compressed image events with acknowledgement flow, not a self-contained finished video recorder. [1][22]

Electron’s desktop capture also has platform-specific permission requirements, including user consent on macOS. [23]

## Recommended defaults

For the first production release:

- **Continuous browser-window video:** on by default where supported.
- **Event-linked screenshots:** on.
- **Viewport screencast:** optional complementary track.
- **Audio:** off by default, explicitly enabled.
- **Full-desktop video:** separate opt-in mode.
- **Background-tab visual capture:** explicitly declared, not assumed.

Recording all background tabs continuously should not be your initial promise. Instead:

- Keep full telemetry across registered targets.
- Record the investigator-visible window.
- Capture tab activation.
- Capture selected background snapshots where supported.
- Clearly show where no visual track exists.

Do not force background tabs into the foreground merely to obtain screenshots without recording that intervention.

## Synchronization and segmentation

For every video segment, retain:

```text
track_id
segment_id
artifact_hash
capture_source
source_window_or_tab
codec
dimensions
start_session_monotonic
end_session_monotonic
presentation_timestamp_mapping
frame_index_reference
gap_intervals
encoder_status
```

Use independently finalized segments so a crash does not necessarily destroy the entire recording.

The frame index should map video presentation time to session time. Do not calculate frame position by assuming a perfectly constant frame rate.

Event-to-video linkage should record:

- Nearest previous frame.
- Nearest subsequent frame.
- Time difference.
- Whether the interval contains a capture gap.
- Whether the selected track actually includes the relevant tab/window.

If no frame exists for the selected time, show **“No visual evidence available for this interval”**, not an apparently exact nearby image.

## Screenshots remain necessary

Use screenshots for:

- Navigation milestones.
- Investigator bookmarks.
- Popup creation/activation.
- Clipboard-related interactions.
- Downloads and uploads.
- Permission prompts where capturable.
- Finish.

Preserve the original image, hash it, and create thumbnails as derivatives.

SWGDE’s online-content guidance recommends visual capture alongside underlying evidence, including screen video and still images, and recommends hashing both the collection and individual acquired content. [24]

# Portable viewer

This should be the product’s strongest differentiator.

The main interaction should be:

> Select an event, and the rest of the case moves to that point in time.

## Suggested layout

```text
+--------------------------------------------------------------------+
| Case / integrity / profile / capture coverage / search               |
+-------------------+-------------------------+------------------------+
| Tabs and frames   | Video / screenshot      | Selected evidence      |
|                   |                         |                        |
| Tab A             | Browser view            | Event details          |
|   Document 1      |                         | Request/response       |
|   Frame B         |                         | Initiator              |
| Tab C             |                         | Clipboard/upload       |
| Worker D          |                         | Artifact preview       |
+-------------------+-------------------------+------------------------+
| Synchronized timeline: navigation | input | network | files | alerts |
+--------------------------------------------------------------------+
| Top events / analyst bookmarks / findings / capture gaps             |
+--------------------------------------------------------------------+
```

## What selection should do

| Selected item | Viewer behavior |
|---|---|
| Video position | Show active tab/document state and nearby events |
| Network request | Show owning context, initiator, redirect hop, headers, body, and visual interval |
| Script | Show source artifact, requesting page/frame, runtime observations, and request provenance |
| Clipboard attempt | Show API/event type, origin, decision, result, content policy, and preceding interaction |
| Uploaded file | Show selection, retained content, associated requests, and observed transmission status |
| Download | Show source chain, progress, outcome, artifact hash, and visual anchors |
| Popup | Show opener, trigger relationship, destination, lifetime, and foreground intervals |
| Finding | Navigate to supporting events and artifacts—not just a prose description |
| Capture gap | Show affected collectors, interval, reason, and evidence classes |

**This directly answers your “if we select at this place, it should show?” question: yes.** A single selected time or evidence object should drive the related panels.

But the UI must distinguish:

- Exact identifier linkage.
- Browser-observed initiation.
- Runtime stack linkage.
- Temporal proximity.
- Analyst interpretation.

## Top events

Make “top events” deterministic and explainable.

Suggested categories:

- Analyst bookmarks.
- Significant navigations and redirect chains.
- New tabs/popups.
- Clipboard reads/writes.
- File selection and upload.
- Downloads.
- External-protocol attempts.
- Permission decisions.
- Failed or blocked operations.
- Notable script behavior.
- Capture-health incidents.

Each finding should contain:

```text
finding_id
title
category
rule_id
rule_version
supporting_event_ids
supporting_artifacts
time_interval
confidence_or_basis
analyst_status
```

Do not equate “interesting” with “malicious.”

For example, a clipboard write can be a useful top event without being a confirmed ClickFix attack.

## Two viewer forms

| Viewer | Recommended role |
|---|---|
| Signed portable executable | Primary full-featured viewer |
| Static HTML report/viewer | Lightweight sharing and fallback |
| Hosted enterprise viewer | Optional collaboration layer |

Do not make a single giant `report.html` the only interface for a large case.

A static viewer can offer case-file selection, but large archives, video seeking, encryption, and indexing need deliberate implementation and testing. Treat the executable viewer as the reliable baseline.

# Safe viewing versus replay

Keep these modes separate:

1. **Evidence inspection:** display retained data safely.
2. **Visual playback:** play recorded video/screenshots.
3. **Archived-page replay:** attempt to reconstruct the captured page.
4. **Live revisiting:** contact the original site again.

The default viewer should do the first two.

Archived-page replay is valuable, but it must not quietly become live browsing or execute hostile code inside the trusted viewer.

Webrecorder’s WACZ format already provides a portable web-archive packaging model with manifests, hashes, and an associated signing specification. It is worth supporting as an interoperability/export layer rather than reinventing web replay from scratch. [25][26]

## Viewer security requirements

Recommended controls:

- No automatic external network access.
- No active execution of captured JavaScript in the trusted UI.
- Escape captured HTML and console text.
- Defang external links.
- Treat SVG, HTML, PDF, and media as untrusted inputs.
- Restrict decoders and previewers.
- Validate archive paths.
- Reject traversal entries and suspicious archive expansion.
- Impose decompression, memory, and object-size limits.
- Never automatically launch downloads.
- Never automatically copy command text to the host clipboard.
- Keep replay in a separate restricted environment.

The case package itself is untrusted input—even if the tool created similar packages previously.

# Browser profiles and user agents

**Support profiles, but do not market them as interchangeable real devices.**

A “Windows Chrome” user-agent string on Linux does not turn the running browser into Windows Chrome. Chrome’s device-emulation documentation explicitly notes that emulation does not reproduce all API support and browser behavior differences. [27]

## Separate four profile dimensions

| Dimension | Examples |
|---|---|
| Actual runtime | Chromium/Chrome/Edge build, actual OS, architecture |
| Advertised identity | User-Agent, UA client-hint metadata, language headers |
| Emulated environment | Viewport, scale factor, touch, timezone, locale, geolocation |
| Operational network | Proxy, DNS path, egress location, permitted protocols |

A profile should record both:

```text
requested_profile
effective_profile
verification_results
known_mismatches
```

## Profile tiers

### Native runtime profile

Examples:

- Actual Chrome on Windows.
- Actual Edge on Windows.
- Actual Chromium on Linux.

This should be the reference tier for browser-specific investigations.

Microsoft documents that Chromium-based Edge exposes a DevTools Protocol matching CDP, making an actual Edge adapter practical. [28][29]

### Emulation profile

Examples:

- Android-like viewport/touch configuration.
- iPad-like layout.
- Alternate advertised platform.

Label these as emulation.

Do not label a desktop Chromium session “actual iPad Safari.”

### Custom advertised profile

Allow explicit editing of:

- UA string.
- Client-hint metadata where supported.
- Platform.
- Languages.
- Viewport and scale.
- Touch capability.
- Timezone and locale.

Warn about inconsistent combinations rather than silently presenting them as authentic devices.

### Real-device adapter

A later extension can investigate actual mobile browsers through a supported device integration.

Declare reduced capabilities where native clipboard hooks, file preservation, or other capture layers are unavailable.

## Apply before activity

Profiles should be applied before navigation and before newly created targets begin meaningful execution.

Verify behavior using a controlled diagnostic page and request endpoint.

Record profile changes as interventions. Do not mutate identity halfway through a session without evidence of the change.

# Chromium instrumentation strategy

If you modify Chromium, maintain a **small set of evidence-focused hooks**.

| Hook family | Intended purpose |
|---|---|
| Browser navigation lifecycle | Stronger document/activation identity |
| Tab/window creation | Reliable ownership and opener relationships |
| Input routing | Browser-delivered input and investigator action linkage |
| Clipboard API/backend | Attempts, policy decisions, results, and retained formats |
| File chooser/file access | Selected-file provenance |
| Upload stream | Actual outgoing bytes |
| URL loading/body delivery | Streaming response acquisition |
| Cache/service-worker delivery | Content not fully represented by ordinary network-service capture |
| Socket transports | Additional protocol-specific payload coverage |
| Permission handling | Decisions and requesting context |
| Download lifecycle | Durable file acquisition and progress |

Chromium’s network service and URL-loader implementation provide relevant body-delivery paths, but they are not a universal observation point for every browser-produced artifact. [30][7]

**Important design correction:** a hook in the network service alone will not fulfill the entire product.

Your implementation must separately account for:

- Service-worker-produced responses.
- Cached content.
- Blob/data content.
- Runtime-generated scripts.
- Clipboard.
- File selection.
- WebSocket/WebTransport-specific paths.
- Rendered visuals.

## Native event bridge

Proposed design:

```text
instrumented browser subsystem
            |
            v
versioned evidence message
            |
            v
bounded authenticated channel
            |
            v
independent evidence writer
```

Do not let browser hooks perform arbitrary blocking file writes.

Use bounded queues, backpressure policy, and explicit loss reporting.

Also protect against a hostile page deliberately generating huge volumes of console messages, mutations, network requests, or socket messages.

Coverage limits must degrade visibly rather than silently exhaust the investigator’s machine.

# HTTPS and transport evidence

Your original statement is right: **do not claim universal decryption.**

Use a representation matrix:

| Layer | Possible retained evidence | Limitation |
|---|---|---|
| Browser application layer | Browser-visible requests, responses, messages | May differ from wire representation |
| Network diagnostics | Browser connection and transport observations | Not automatically complete payload acquisition |
| Packet capture | Captured network packets | May remain encrypted |
| TLS key material | Potential aid to later protocol analysis | Highly sensitive; implementation/version dependent |
| Application runtime | Data before/after application transforms, if specifically instrumented | Separate from TLS decryption |

Chromium contains SSL key-logging support, including a QUIC integration path, but that does not establish that every application’s content will become readable from a packet capture. [31][32]

For each payload, record:

```text
transport_encryption_status
application_encryption_status
capture_representation
decoder_status
redaction_status
availability_reason
```

For example, browser-decrypted HTTPS content can still contain an application-encrypted blob.

That should appear as:

> Transport decrypted; application payload opaque.

Not:

> Decryption failed.

# Docker and remote capture

**Yes—Docker is useful, but primarily as a deployment format for capture workers.**

It does not make the browser behave like every operating system, and an ordinary container is not a strong substitute for a VM isolation boundary. Containers share their host kernel; VMs provide a separate operating-system kernel. [33]

## Recommended remote arrangement

```text
Investigator browser
        |
        | authenticated encrypted control connection
        v
Session gateway
        |
        +--> authorization / operator lease
        |
        +--> remote input channel
        |
        +--> visual stream
        |
        v
Disposable capture worker
  - Dedicated browser/profile
  - Virtual display where required
  - Evidence collectors
  - Local spool
        |
        v
Independent evidence storage
        |
        v
Case packager and viewer
```

Record the **worker-side browser output** as the authoritative visual track. The investigator’s client display may have network-induced delays or dropped frames.

Keep remote input events separate:

```text
operator action sent
gateway accepted
worker received
browser input dispatched
browser/page effect observed
```

Sending a click over the network does not prove the page received it.

## Container hardening

Recommended baseline:

- Non-root browser user.
- Working Chromium sandbox.
- Narrowly defined seccomp policy.
- Dropped capabilities.
- Read-only base filesystem where practical.
- Dedicated writable profile and spool.
- Explicit shared-memory sizing.
- CPU, memory, process, and disk quotas.
- No Docker socket.
- No broad host-directory mounts.
- No host networking by default.
- No blanket privileged mode.
- Authenticated control channel.
- Disposable case environment.

Playwright’s Docker guidance warns that its standard images are intended for testing/development and are not recommended as-is for visiting untrusted sites; it also notes that running browsers as root disables Chromium sandboxing in that setup. [34]

Therefore, do not simply wrap a stock browser-testing image and advertise it as a hardened investigation environment.

For higher-risk browsing, place disposable workers inside dedicated VMs or an equivalent stronger isolation environment.

## Egress controls

Make network policy explicit:

- Internet-only.
- Authorized internal-network investigation.
- Custom allowlist.
- Fully offline replay.

At the network boundary, consider:

- Loopback.
- Private address space.
- Link-local addresses.
- Cloud metadata services.
- IPv6 equivalents.
- DNS rebinding.
- WebRTC/UDP paths.
- Proxy bypass.
- Redirects to disallowed destinations.

Record blocked attempts as evidence.

Do not rely solely on a page-level URL check to enforce the boundary.

# Privacy and sensitive evidence

A recorder intended for broad SOC adoption needs strong local-first defaults and organizational policy controls.

The challenge is not just passwords. Bodies, URLs, screenshots, console output, cookies, clipboard content, and uploaded documents can all contain sensitive material.

Chrome’s HAR export defaults to a sanitized form that excludes headers such as `Cookie`, `Set-Cookie`, and `Authorization`, illustrating why “network export” and “full sensitive evidence” should be distinct options. [19]

## Recommended policy dimensions

Avoid one overloaded “safe/full” checkbox.

| Dimension | Options |
|---|---|
| Content depth | Metadata / standard content / extended acquisition |
| Sensitive retention | Omit / redact / encrypted restricted retention |
| Visual capture | Off / browser window / broader desktop |
| Runtime fidelity | Minimal intervention / enhanced instrumentation |
| Deployment | Local / remote worker |
| Retention | Case-specific or organization-controlled |

A reasonable standard profile would provide:

- Continuous browser-window recording where supported.
- Requests/responses and scripts under a declared body policy.
- Clipboard attempts/results.
- Upload/download provenance.
- Encrypted local case storage.
- Restricted retention of sensitive values.
- No ambient host clipboard monitoring.
- No browser-profile reuse from the investigator’s everyday browser.

Chrome changed remote-debugging behavior beginning with version 136 to require a non-default user-data directory for those debugging switches; the documented security rationale also supports using an isolated case profile. [35]

## Enforce policy before persistence

Do not redact normalized events while retaining secrets unmodified in:

- Raw CDP records.
- NetLog.
- Video.
- Thumbnails.
- Console snapshots.
- Search indexes.
- Crash dumps.
- Export logs.

Policy must apply across every evidence stream.

Also acknowledge the limit: automatic detection cannot guarantee that all sensitive data has been removed from arbitrary page imagery and content.

For sharing, create a **derived redacted case**, with a documented relationship to the restricted original. Do not mutate the original sealed package.

# Evidence packaging

Your content-addressed approach is correct.

For small cases, a single compressed event file is convenient. For larger sessions, make chunking part of the format.

## Proposed package

```text
CASE-ID.webcase.zip
├── manifest.json
├── manifest.sig
├── profile.json
├── coverage.json
├── acquisition/
│   ├── events/
│   │   ├── chunk-....ndjson.gz
│   │   └── chunk-index.json
│   ├── raw/
│   │   ├── cdp/
│   │   └── native/
│   ├── health.ndjson.gz
│   └── interventions.ndjson.gz
├── objects/
│   └── sha256/
│       └── <prefix>/
│           └── <digest>
├── media/
│   ├── tracks.json
│   └── frame-index/
├── derived/
│   ├── case.sqlite
│   ├── findings.json
│   └── iocs.json
├── custody/
│   └── acquisition-custody.ndjson
└── report.html
```

These paths are a proposal; the format should be versioned before external integrations depend on it.

## Authoritative versus derived

| Authoritative evidence | Rebuildable derivatives |
|---|---|
| Acquired source records | Search index |
| Retained artifact bytes | Thumbnails |
| Original recorded media | Transcoded preview media |
| Capture-health records | IOC lists |
| Acquisition policy/profile | Automated findings |
| Integrity manifest | Static report |
| Recorded interventions | Graph/layout caches |

The normalized event stream should remain traceable to its source observations.

If raw records cannot be retained under a privacy policy, document that fact and the normalization process. Do not imply raw-source preservation where only normalized output exists.

## Hashing and deduplication

Recommended rules:

- SHA-256 content identity.
- Deduplicate within a case by default.
- Store filename and MIME information as metadata.
- Retain every distinct event/reference even when the bytes are identical.
- Stream large artifacts into storage.
- Hash partial artifacts and label them partial.
- Hash screenshots and media segments.
- Validate on acquisition and export.

Do not deduplicate solely by URL.

The same URL may return different content, and identical content may appear under multiple URLs.

For sensitive encrypted objects, define separate plaintext/ciphertext integrity semantics and avoid leaking unnecessary content-equality information across cases.

## Signatures and custody

Hashes detect content changes only when the expected hashes themselves are trustworthy. NIST’s preservation guidance emphasizes protecting hash/signature records from alteration and hashing evidence close to collection. [36]

Therefore:

- Sign a canonical manifest.
- Keep the signature detached to avoid self-reference problems.
- Protect signing keys separately.
- Optionally anchor manifest digests in an independent system.
- Document key identity and trust.
- Support verification without your cloud service.

A self-contained signature does not independently prove when collection happened or whether the collector was truthful.

Also distinguish:

- Acquisition-time custody records inside the sealed package.
- Later handling/transfer records stored as append-only sidecars or in a custody system.

Appending a transfer event must not quietly invalidate or rewrite the original sealed evidence package.

# Analysis and integrations

The report should be a view over the evidence model, not a separate source of truth.

Recommended views:

- Session summary.
- Capture coverage.
- Timeline.
- Tab/window/frame/document map.
- Redirect graph.
- Resource provenance.
- Script map.
- Console and runtime diagnostics.
- Interactions.
- Clipboard.
- Uploads.
- Downloads.
- WebSocket and stream conversations.
- Browser storage.
- Screenshots and video.
- IOC candidates.
- Findings.
- Interventions.
- Evidence integrity.

## IOC extraction

For each extracted item, retain:

```text
original_value
normalized_value
type
source_event_id
source_artifact
source_location_or_offset
extraction_rule
rule_version
analyst_status
```

Treat these as candidates until reviewed.

Examples of useful distinctions:

- Domain contacted.
- Domain embedded in a script.
- Domain displayed in page text.
- Domain present in a copied command.
- Domain present only in a source map.

Those are different investigative observations.

## Export strategy

Recommended exports:

- JSON/NDJSON.
- CSV for selected tables.
- HAR with explicit omission/sanitization report.
- NetLog when retained.
- WACZ where web-archive export is supported.
- Evidence bundle for selected findings.
- Redacted shareable case.
- Optional mappings for SIEM/CTI formats.

HAR, NetLog, and archive exports should declare what they omit relative to the authoritative case.

Do not claim that converting a case to one export preserves every evidence class.

# Validation corpus

**The validation corpus is as important as the recorder code.**

Before claiming “forensically reliable,” build a controlled website/server suite with known expected behavior and independently observable server-side results.

## Required test families

| Area | Tests |
|---|---|
| Navigation | HTTP redirects, script redirects, meta refresh, same-document changes, failures |
| Frames | Same-origin, cross-origin, nested frames, detachments, process changes |
| Targets | Immediate popups, workers, service workers, short-lived targets |
| Documents | Blank documents, blob/data content, history restoration, prerender where supported |
| Network | Cache, conditional requests, compression, streaming, failures, partial bodies |
| Uploads | Multipart, blobs, multiple files, slicing, streaming, cancellation |
| Clipboard | Allowed/denied reads and writes, copy handlers, legacy operations, binary formats |
| Scripts | Inline, external, eval, workers, generated sources |
| WebSockets | Text, binary, high-volume traffic, reconnects, failures |
| Other transports | Each declared protocol capability tested separately |
| PDFs | Full response, range loading, partial retention, save/download |
| Downloads | Complete, interrupted, canceled, duplicate filenames, unsafe filenames |
| Video | Tab switching, popups, dialogs, resizing, encoder delays, gaps |
| Lifecycle | Immediate Finish, active downloads, browser crash, collector crash |
| Storage | Local/session storage, IndexedDB, cache, policy-sensitive data |
| Packaging | Tampering, missing objects, corrupted chunks, signature failure |
| Viewer | Offline operation, malicious HTML/SVG, archive traversal, decompression abuse |
| Profiles | Advertised versus observed identity and new-target inheritance |
| Remote | Input latency, disconnect/reconnect, transfer boundaries |

## Measure rather than assume

Measure:

- Target-registration gaps.
- Event loss under load.
- Body acquisition success by class.
- Upload-byte fidelity.
- Video/event synchronization error.
- Recorder-induced timing overhead.
- Storage growth by evidence type.
- Crash recovery.
- Viewer load/search/seek behavior.
- Policy leakage across raw and derived streams.

These should become release artifacts.

Do not publish a generic “100% capture rate” based on a handful of pages.

# Implementation stack

A pragmatic starting point:

| Component | Recommendation |
|---|---|
| Desktop UI | Electron with TypeScript |
| Browser integration | Adapter interface; Electron first |
| CDP transport | Strongly typed, revision-aware client |
| Acquisition writer | Separate process with streaming writes |
| Event schemas | JSON Schema plus generated types |
| Live index | SQLite or equivalent local transactional store |
| Content storage | Content-addressed files and chunk manifests |
| Video | Dedicated capture/encoding component |
| Viewer UI | Shared web UI usable in a signed portable shell |
| Verifier | Independent CLI |
| Native hooks | Small C++ Chromium patch set |
| Remote deployment | Disposable capture workers plus authenticated gateway |

Do not rewrite everything in Rust or C++ before testing the workflow.

Use a native writer or parser where it solves an observed performance, safety, or deployment problem.

## Suggested internal interfaces

```text
BrowserAdapter
TargetRegistry
DocumentRegistry
ClockMapper
EventIngestor
SensitiveDataPolicy
ArtifactWriter
VisualRecorder
CaptureHealthMonitor
CaseIndexer
CaseSealer
CaseVerifier
CaseViewer
```

Keep the acquisition format independent of Electron.

That is what makes later browser adapters, Docker workers, and a separate portable viewer feasible without rewriting the entire product.

# Development roadmap

## Foundation

Build first:

- Versioned schema.
- Identity model.
- Clock model.
- Append-only journal.
- Content-addressed storage.
- Capture-health records.
- Minimal verifier.
- Controlled validation site.

This prevents a visually impressive prototype from accumulating evidence it cannot later correlate.

## Useful desktop release

Deliver:

- Windows-first investigator browser.
- Fresh case-specific profile.
- Tabs/popups/frames.
- Requests/responses.
- Scripts and runtime diagnostics.
- WebSocket messages.
- Downloads.
- Upload-selection provenance.
- Clipboard attempts/results with declared limitations.
- Continuous window video.
- Event-linked screenshots.
- Synchronized offline viewer.
- Integrity verification.

The viewer should be developed alongside capture—not added after the recorder has settled on an insufficient format.

## Stronger acquisition

Add:

- Native upload-stream capture.
- Better clipboard attempt/result hooks.
- Streaming body capture.
- Improved document/activation identity.
- PDF range/reconstruction policy.
- Storage evidence.
- Crash recovery and sealed partial cases.
- Signed manifests.
- Sensitive-artifact encryption.

## Remote deployment

Add:

- Docker capture worker.
- Remote control.
- Virtual clipboard.
- Explicit file transfer.
- Egress policy.
- Session authorization.
- Worker-side video.
- Remote audit trail.
- VM-backed higher-risk option.

## Broader adoption

Then prioritize:

- Actual Edge adapter.
- Browser compatibility matrix.
- WACZ interoperability.
- Redacted sharing.
- Case comparison.
- Organization policies.
- SIEM/CTI exports.
- Plugin SDK.
- Real-device adapters.

The order matters: **reliable identity, evidence integrity, a good viewer, and honest coverage will make this useful to SOC/IR teams sooner than an enormous but unvalidated list of hooks.**

# Decisions to make now

For this project, I would commit to these design decisions:

1. **Browser-owned investigation capture**, not endpoint-wide monitoring.
2. **Windows-first desktop release**, with a portable read-only viewer from the beginning.
3. **Continuous browser-window video**, synchronized to the same session timeline.
4. **Events and artifacts as authoritative evidence**, with reports and indexes rebuildable.
5. **Separate tab, frame, document, target, worker, and request identities.**
6. **Clipboard and uploads as lifecycle models**, not single log entries.
7. **Explicit representation and coverage status** for every payload.
8. **Small Chromium patches driven by failed acquisition tests**, not a broad early fork.
9. **Docker as an additional worker deployment**, not proof of safety or platform fidelity.
10. **No silent replay, refetching, permission changes, or external execution.**
11. **A case opens offline and verifies independently of your service.**
12. **Every finding links back to supporting events and retained artifacts.**

The product’s distinctive workflow should be:

> **Click any meaningful event, see what the investigator saw, inspect the browser context and content behind it, and verify exactly which evidence supports the interpretation.**

Citations:
[1] devtools-protocol/json/browser_protocol.json at master ... https://github.com/ChromeDevTools/devtools-protocol/blob/master/json/browser_protocol.json
[2] Network Domain https://cdpstatus.reactnative.dev/devtools-protocol/tot/Network
[3] github.com · main · docswebsite/docs/latest/tutorial/security.md at main · electron ... https://github.com/electron/website/blob/main/docs/latest/tutorial/security.md
[4] Network - DevTools Protocol | Scrapfly Cloud Browser https://scrapfly.io/docs/cloud-browser-api/cdp-reference/Network
[5] cdproto/target/target.go at main · chromedp/cdproto https://github.com/chromedp/cdproto/blob/main/target/target.go
[6] How to get service worker network events? · Issue #36 https://github.com/ChromeDevTools/devtools-protocol/issues/36
[7] chromium.googlesource.com › chromium › srcservices/network - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/master/services/network
[8] netLog https://electronjs.org/docs/latest/api/net-log
[9] Clipboard - Web APIs - MDN Web Docs https://developer.mozilla.org/en-US/docs/Web/API/Clipboard
[10] Clipboard: write() method - Web APIs | MDN https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/write
[11] Permissions API - MDN Web Docs - Mozilla https://developer.mozilla.org/en-US/docs/Web/API/Permissions_API
[12] Document: execCommand() method https://developer.mozilla.org/en-US/docs/Web/API/Document/execCommand.
[13] Document: execCommand() method - Web APIs | MDN https://developer.mozilla.org/en-US/docs/Web/API/Document/execCommand
[14] session https://electronjs.org/docs/latest/api/session
[15] Class: WebRequest https://www.electronjs.org/docs/latest/api/web-request/
[16] UploadData Object https://electronjs.org/docs/latest/api/structures/upload-data
[17] webUtils https://electronjs.org/docs/latest/api/web-utils
[18] devtools-frontend/front_end/generated/protocol-mapping.d.ts at 51e3a7413f715d0704cf20f44fbcaaa78d48b77e · ChromeDevTools/devtools-frontend https://github.com/ChromeDevTools/devtools-frontend/blob/51e3a741/front_end/generated/protocol-mapping.d.ts
[19] Network features reference | Chrome DevTools https://developer.chrome.com/docs/devtools/network/reference
[20] Diff - b55cb19f9e..a3dcf9eff1 - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/b55cb19f9e..a3dcf9eff1
[21] webContents https://electronjs.org/docs/latest/api/web-contents
[22] cdproto/page/events.go at v0.158.6 · chromedp/cdproto https://github.com/chromedp/cdproto/blob/v0.158.6/page/events.go
[23] desktopCapturer https://www.electronjs.org/docs/latest/api/desktop-capturer
[24] Best Practices for Acquiring Online Content - SWGDE https://www.swgde.org/documents/published-complete-listing/21-f-001-best-practices-for-acquiring-online-content/
[25] Web Archive Collection Zipped (WACZ) https://specs.webrecorder.net/wacz/1.1.1/
[26] WACZ Signing and Verification https://specs.webrecorder.net/wacz-auth/0.1.0/
[27] Emulate and Test Other Browsers | Chrome DevTools https://developer.chrome.com/docs/devtools/device-mode/testing-other-browsers
[28] Microsoft Edge DevTools Protocol https://learn.microsoft.com/en-us/microsoft-edge/devtools/protocol/
[29] DevTools Protocol - Microsoft Edge Developer ... https://learn.microsoft.com/en-us/microsoft-edge/test-and-automation/devtools-protocol
[30] services/network/url_loader.h - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/master/services/network/url_loader.h
[31] chrome/common/chrome_switches.cc - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/cfa5b01bb1d06bf96967bd37e21a44752801948c/chrome/common/chrome_switches.cc
[32] net/quic/quic_context.cc - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/master/net/quic/quic_context.cc
[33] What is a container? https://docs.docker.com/get-started/docker-concepts/the-basics/what-is-a-container/
[34] playwright/docs/src/docker.md at 343d8e7d0f59b91b5bbce3226fa4a2d17d023745 · microsoft/playwright https://github.com/microsoft/playwright/blob/343d8e7d/docs/src/docker.md?plain=1
[35] Changes to remote debugging switches to improve security https://developer.chrome.com/blog/remote-debugging-port
[36] Digital Evidence Preservation https://nvlpubs.nist.gov/nistpubs/ir/2022/NIST.IR.8387.pdf
[37] third_party/blink/public/devtools_protocol/browser_protocol ... https://chromium.googlesource.com/devtools/devtools-frontend/+/b992f32da14aef5d419f157483c4aace5ab3409f/third_party/blink/public/devtools_protocol/browser_protocol.pdl
[38] front_end/generated/protocol-mapping.d.ts - devtools ... - Chromium https://chromium.googlesource.com/devtools/devtools-frontend/+/94a6bdf14445d04882e85069dfd16a3dd52b377b/front_end/generated/protocol-mapping.d.ts
[39] github.com · weavow · chrome-devtools-protocolchrome-devtools-protocol/domains/Network.md at main · weavow ... https://github.com/weavow/chrome-devtools-protocol/blob/main/domains/Network.md
[40] devtools-protocol/types/protocol-mapping.d.ts at 4d08372ee6e78423c11838666a763c5347b1302c · ChromeDevTools/devtools-protocol https://github.com/ChromeDevTools/devtools-protocol/blob/4d08372e/types/protocol-mapping.d.ts
[41] content/browser/devtools/protocol/page_handler.cc - chromium/src https://chromium.googlesource.com/chromium/src/+/2e8037c888191e014f208393af3a5bf5da4f83df/content/browser/devtools/protocol/page_handler.cc
[42] Chrome DevTools Protocol https://context7.com/websites/chromedevtools_github_io_devtools-protocol_tot
[43] third_party/blink/public/devtools_protocol/domains/Network ... https://chromium.googlesource.com/devtools/devtools-frontend/+/main/third_party/blink/public/devtools_protocol/domains/Network.pdl
[44] Electron/docs/api/debugger.md at master - GitHub https://github.com/ValtoFrameworks/Electron/blob/master/docs/api/debugger.md
[45] Class: Debugger - Electron https://www.electronjs.org/docs/latest/api/debugger/
[46] Network.setCookie https://chromedevtools.github.io/devtools-protocol/tot/Network/
[47] Chrome DevTools Protocol - Page domain https://chromedevtools.github.io/devtools-protocol/tot/Page/
[48] Electron: spec/api-debugger.spec.ts https://fossies.org/linux/electron/spec/api-debugger.spec.ts
[49] How to use chrome-remote-interface - 10 common examples https://snyk.io/advisor/npm-package/chrome-remote-interface/example
[50] TODO.md - Kuang Grade Mark Eleven https://github.com/hyperbolictonic/hyperbolic-gateway/blob/main/docs/TODO.md
[51] chore: batch backport of #55359, #55308 (#55376) · electron/electron@45d20ec https://github.com/electron/electron/commit/45d20ec03000aac41e73b2abdb707936b4f98ed0
[52] Struct SetAutoAttachParams Copy item path https://docs.rs/spider_chrome/2.37.130/spider_chrome/cdp/browser_protocol/target/struct.SetAutoAttachParams.html
[53] cdproto/target/target.go at v0.158.6 · chromedp/cdproto https://github.com/chromedp/cdproto/blob/v0.158.6/target/target.go
[54] rsc-harness/skills/electron/references/security-and-ipc.md at main · ericrisco/rsc-harness https://github.com/ericrisco/rsc-harness/blob/main/skills/electron/references/security-and-ipc.md
[55] boxwarden/docs/electron-security.md at main - GitHub https://github.com/sethcarney/boxwarden/blob/main/docs/electron-security.md
[56] github.com › electron › docsZCode/docs/electron/docs/tutorial/security.md at main · zai ... https://github.com/zai-org/ZCode/blob/main/docs/electron/docs/tutorial/security.md
[57] electron/docs/tutorial/security.md at c3485835c263e32a108dbd84164d4eaef7c65266 · electron/electron https://github.com/electron/electron/blob/c3485835/docs/tutorial/security.md?plain=1
[58] Setting offline=true via Network.emulateNetworkConditions ... https://github.com/ChromeDevTools/devtools-protocol/issues/102
[59] Security | Electron https://www.electronjs.org/docs/latest/tutorial/security
[60] Module targetCopy item path https://docs.rs/chromiumoxide/0.7.0/chromiumoxide/cdp/browser_protocol/target/index.html
[61] target https://pkg.go.dev/github.com/chromedp/cdproto@v0.158.4/target
[62] Module target Copy item path https://docs.rs/chromey/2.58.2/chromiumoxide/cdp/browser_protocol/target/index.html
[63] Breaking Changes https://www.electronjs.org/docs/latest/breaking-changes
[64] Context Isolation https://www.electronjs.org/docs/latest/tutorial/context-isolation
[65] Target domain - Chrome DevTools Protocol - GitHub Pages https://chromedevtools.github.io/devtools-protocol/tot/Target/
[66] session | Electron https://www.electronjs.org/docs/latest/api/session/
[67] Traces, Screenshots & Videos (Node.js) | CosmoCode https://playwright.io/playwright/nodejs/traces-screenshots
[68] Release notes | Playwright Python https://playwright.dev/python/docs/release-notes
[69] Tracing | Playwright https://playwright.dev/mcp/tools/tracing
[70] Best Practices https://playwright.dev/docs/best-practices
[71] rrweb canvas webrtc plugin https://github.com/rrweb-io/rrweb/blob/main/packages/plugins/rrweb-plugin-canvas-webrtc-record/README.md
[72] Fast and reliable end-to-end testing for modern web apps | Playwright https://playwright.dev/?ref=vetted.tools
[73] rrweb-snapshot | rrweb docs https://rrweb.com/docs/packages/rrweb-snapshot/
[74] Observer: rrweb-based session replay track for finished runs https://github.com/danielgwilson/humanish/issues/292
[75] Trace viewer | Playwright .NET https://playwright.dev/dotnet/docs/trace-viewer
[76] Tracing | Playwright .NET https://playwright.dev/dotnet/docs/api/class-tracing
[77] Canvas | rrweb docs https://rrweb.com/docs/recipes/canvas
[78] Trace viewer | Playwright Java https://playwright.dev/java/docs/trace-viewer
[79] Guide | rrweb docs https://rrweb.com/docs/guide
[80] Tracing | Playwright Python https://playwright.dev/python/docs/api/class-tracing
[81] Advanced replay and troubleshooting | rrweb docs https://rrweb.com/docs/cloud/replay/advanced
[82] Next Generation Web Archiving: Loading Complex ... - Webrecorder https://webrecorder.net/blog/2020-08-12-next-generation-web-archive/
[83] Webrecorder | FAQ https://old.webrecorder.net/faq
[84] Webrecorder | Tools https://old.webrecorder.net/tools
[85] Webrecorder: Web Archiving for All https://webrecorder.net/
[86] https://webrecorder.net/llms.txt https://webrecorder.net/llms.txt
[87] Announcing WACZ Format 1.0 https://webrecorder.net/blog/2021-01-18-wacz-format-1-0/
[88] Web Archives as Digital Publications ... https://webrecorder.net/blog/2020-10-22-webarchives-as-publications/
[89] What Is Web Archiving? https://webrecorder.net/resources/what-is-web-archiving/
[90] Interact with the clipboard - Mozilla | MDN https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Interact_with_the_clipboard.
[91] Clipboard - Web APIs | MDN - MDN Web Docs https://developer.mozilla.org/en-US/docs/Web/API/Clipboard.
[92] Clipboard: read() method - Web APIs | MDN https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/read
[93] Web Archive Collection Zipped (WACZ) - Webrecorder https://specs.webrecorder.net/wacz/1.2.0/
[94] Clipboard API - MDN Web Docs https://developer.mozilla.org/en-US/docs/Web/API/Clipboard_API
[95] ReplayWeb.page https://webrecorder.net/replaywebpage/
[96] User activation - Security - MDN Web Docs - Mozilla https://developer.mozilla.org/en-US/docs/Web/Security/Defenses/User_activation
[97] github.com · chromium · chromiumchromium/net/log/net_log_capture_mode.h at main - GitHub https://github.com/chromium/chromium/blob/main/net/log/net_log_capture_mode.h
[98] Use NetLog to Capture Network Activity | Microsoft Learn https://learn.microsoft.com/vi-vn/troubleshoot/entra/entra-id/app-integration/use-netlog-capture-network-traffic?view=azurermps-5.2.0
[99] https://raw.githubusercontent.com/ChromeDevTools/d... https://raw.githubusercontent.com/ChromeDevTools/devtools-protocol/master/pdl/domains/Emulation.pdl
[100] How to capture a NetLog dump - new.chromium.org https://new.chromium.org/for-testers/providing-network-details/
[101] services/network/public/cpp/network_switches.cc - chromium/src - Git … https://chromium.googlesource.com/chromium/src/+/main/services/network/public/cpp/network_switches.cc
[102] Chromium - How to capture a NetLog dump https://chromium.googlesource.com/playground/chromium-org-site/+/master/for-testers/providing-network-details/index.md
[103] site/for-testers/providing-network-details/index.md https://chromium.googlesource.com/experimental/website/+/HEAD/site/for-testers/providing-network-details/index.md
[104] cdproto/emulation/emulation.go at main · chromedp/cdproto - GitHub https://github.com/chromedp/cdproto/blob/main/emulation/emulation.go
[105] emulation package - github.com/chromedp/cdproto/emulation ... https://pkg.go.dev/github.com/chromedp/cdproto/emulation
[106] net/docs/net-log.md - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+show/110.0.5481.77/net/docs/net-log.md
[107] content/browser/devtools/protocol/emulation_handler.h - chromium ... https://chromium.googlesource.com/chromium/src/+/HEAD/content/browser/devtools/protocol/emulation_handler.h
[108] Emulation.java - GitHub https://github.com/kklisura/chrome-devtools-java-client/blob/master/cdt-java-client/src/main/java/com/github/kklisura/cdt/protocol/commands/Emulation.java
[109] NetLog https://chromium.googlesource.com/chromium/src/+/78c5271178ef3a69bf12d5995ae89141310945fa/net/docs/net-log.md
[110] Emulation domain - Chrome DevTools Protocol https://chromedevtools.github.io/devtools-protocol/tot/Emulation/
[111] Changes to remote debugging switches to improve security | Blog | Chrome for Developers https://developer.chrome.com/blog/remote-debugging-port?hl=en
[112] Simulate mobile devices with device mode | Chrome DevTools ... https://developer.chrome.com/docs/devtools/device-mode/
[113] DevTools Tips: Device Mode | Blog - Chrome for Developers https://developer.chrome.com/blog/devtools-tips-19
[114] Chrome DevTools for mobile | Blog https://developer.chrome.com/blog/devtools-mobile
[115] Access local servers and Chrome instances with port forwarding https://developer.chrome.com/docs/devtools/remote-debugging/local-server
[116] Configuration | Chrome DevTools https://developer.chrome.com/docs/devtools/agents/get-started/configuration
[117] 기기 모드로 휴대기기 시뮬레이션 | Chrome DevTools | Chrome for Developers https://developer.chrome.com/docs/devtools/device-mode/?authuser=443&hl=ko
[118] Docker https://playwright.dev/docs/docker
[119] Docker | Playwright .NET https://playwright.dev/dotnet/docs/docker
[120] A New Device Mode for a Mobile-First Generation | Blog https://developer.chrome.com/blog/device-mode-v2
[121] Emulate user experiences with AI agents | Chrome DevTools https://developer.chrome.com/docs/devtools/agents/use-cases/emulation
[122] Overview | Chrome DevTools https://developer.chrome.com/docs/devtools/overview
[123] Docker | Playwright Python https://playwright.dev/python/docs/docker
[124] Capabilities and ChromeOptions | ChromeDriver https://developer.chrome.com/docs/chromedriver/capabilities
[125] Emulate device sensors | Chrome DevTools https://developer.chrome.com/docs/devtools/sensors
[126] Clipboard API - Web APIs | MDN https://www-igm.univ-mlv.fr/~forax/MDN/developer.mozilla.org/en-US/docs/Web/API/Clipboard_API.html
[127] Add MacOS system clipboard permission check support for read/readText · chromium/chromium@4826d00 https://github.com/chromium/chromium/commit/4826d003f93763a30c5509b02cfff43a9416fef2
[128] can a website detect clipboard api access - GitHub https://github.com/feder-cr/invisible_playwright/wiki/can-a-website-detect-clipboard-api-access
[129] Diff - ba383e4bb1330749c36483b7b5b994a1f5281848^! https://chromium.googlesource.com/chromium/src/+/ba383e4bb1330749c36483b7b5b994a1f5281848%5E!/
[130] content/browser/renderer_host/clipboard_host_impl.h - chromium/src https://chromium.googlesource.com/chromium/src/+/4f843cc37b3b95af2c382197e4c96997ee95c32a/content/browser/renderer_host/clipboard_host_impl.h
[131] invisible_playwright/docs/can-a-website-detect-clipboard-api-access.md at main · feder-cr/invisible_playwright https://github.com/feder-cr/invisible_playwright/blob/main/docs/can-a-website-detect-clipboard-api-access.md
[132] content/browser/file_system_access/file_system_access_manager ... https://chromium.googlesource.com/chromium/src/+/main/content/browser/file_system_access/file_system_access_manager_impl.cc
[133] 4f3eae5d673123702b12d3be78... https://chromium.googlesource.com/chromium/src/+/4f3eae5d673123702b12d3be7888a6378e1d7380%5E!/
[134] Permissions - Chrome for Developers https://developer.chrome.com/docs/extensions/reference/permissions-list
[135] services/network/public/mojom/url_loader.mojom https://chromium.googlesource.com/chromium/src/+/69d394f9899f1f39911df8e50a9e3d86d25dc1a4/services/network/public/mojom/url_loader.mojom
[136] services/network/url_loader.cc - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/5a173404ef5bf64b6ef4442b09892ef2a86051be/services/network/url_loader.cc
[137] Git at Google https://chromium.googlesource.com/chromium/src/+show/main/net/docs/life-of-a-url-request.md
[138] Life of a URLRequest - Google Open Source https://chromium.googlesource.com/chromium/src/+/HEAD/net/docs/life-of-a-url-request.md
[139] pdf/pdfium - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/main/pdf/pdfium?I2nuJONs357NAVc=aDuBfGPwWGhzk///////////////
[140] pdf/pdfium/pdfium_engine.cc - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/39.0.2165.0/pdf/pdfium/pdfium_engine.cc
[141] pdf/pdfium - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/lkgr/pdf/pdfium/
[142] Electron 39.0.0 https://www.electronjs.org/es/blog/electron-39-0
[143] desktopCapturer https://electronjs.org/docs/latest/api/desktop-capturer
[144] pdf/pdfium/pdfium_range.h - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/main/pdf/pdfium/pdfium_range.h
[145] pdf/pdfium/pdfium_text_fragment_finder.cc - chromium/src https://chromium.googlesource.com/chromium/src/+/refs/heads/lkgr-android-internal/pdf/pdfium/pdfium_text_fragment_finder.cc
[146] dialog - Electron https://www.electronjs.org/docs/latest/api/dialog
[147] pdf/pdfium/pdfium_range.h - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/refs/tags/133.0.6943.48/pdf/pdfium/pdfium_range.h
[148] pdf/pdfium/pdfium_range_unittest.cc - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/HEAD/pdf/pdfium/pdfium_range_unittest.cc?autodive=0////
[149] pdf/pdfium/pdfium_range.cc - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/refs/tags/143.0.7499.25/pdf/pdfium/pdfium_range.cc
[150] pdf/pdfium/pdfium_text_fragment_finder_unittest.cc https://chromium.googlesource.com/chromium/src/+/HEAD/pdf/pdfium/pdfium_text_fragment_finder_unittest.cc?autodive=0////
[151] pdf/pdfium/pdfium_engine.cc - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/master/pdf/pdfium/pdfium_engine.cc
[152] pdf/pdfium/pdfium_engine.cc - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/d13b1b5876e78bf52925cdeacfbd6e3438c7e4ad/pdf/pdfium/pdfium_engine.cc
[153] Chrome DevTools Protocol https://chromedevtools.github.io/devtools-protocol/
[154] Redirecting to DevTools Protocol: Fetch... https://chromedevtools.github.io/devtools-protocol/tot/Fetch/?from=20423
[155] Browser - DevTools Protocol https://chromedevtools.github.io/devtools-protocol/tot/Browser/
[156] DOM domain - Chrome DevTools Protocol https://chromedevtools.github.io/devtools-protocol/tot/DOM/
[157] SystemInfo domain - Chrome DevTools Protocol https://chromedevtools.github.io/devtools-protocol/tot/SystemInfo/
[158] Chrome DevTools Protocol - Memory domain https://chromedevtools.github.io/devtools-protocol/tot/Memory/
[159] Chrome DevTools Protocol - Runtime domain - GitHub Pages https://chromedevtools.github.io/devtools-protocol/tot/Runtime/
[160] Tracing domain - Chrome DevTools Protocol https://chromedevtools.github.io/devtools-protocol/tot/Tracing/
[161] Redirecting to DevTools Protocol: Input... https://chromedevtools.github.io/devtools-protocol/tot/Input/
[162] SmartCardEmulation - DevTools Protocol https://chromedevtools.github.io/devtools-protocol/tot/SmartCardEmulation/
[163] DigitalCredentials - DevTools Protocol https://chromedevtools.github.io/devtools-protocol/tot/DigitalCredentials/
[164] Redirecting to DevTools Protocol: WebAuthn... https://chromedevtools.github.io/devtools-protocol/tot/WebAuthn/?fw-lang=nodejs
[165] RTCDataChannel - Web APIs | MDN https://developer.mozilla.org/en-US/docs/Web/API/RTCDataChannel
[166] Using WebRTC data channels - Web APIs | MDN https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Using_data_channels
[167] Diff - 585d6f7ae1eb20a91a50765e61db79e2f1bd0073^! https://chromium.googlesource.com/chromium/src/+/585d6f7ae1eb20a91a50765e61db79e2f1bd0073%5E!/
[168] 61a5359d2a66fc8484ddcad5d7... https://chromium.googlesource.com/chromium/src/+/61a5359d2a66fc8484ddcad5d7384c98e753f0da%5E!/
[169] content/browser/renderer_host - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/master/content/browser/renderer_host/
[170] WebRTC API - MDN Web Docs - Mozilla https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API
[171] 32963b6b2e6886a83b4c5bb02d... https://chromium.googlesource.com/chromium/src/+/32963b6b2e6886a83b4c5bb02d938f209bb54400
[172] 4fa830d8af6b2fb293219edeb39... https://chromium.googlesource.com/chromium/src/+/4fa830d8af6b2fb293219edeb39eebccfd322305
[173] be32a791405eebe2133fa1b0a9... https://chromium.googlesource.com/chromium/src/+/be32a791405eebe2133fa1b0a95780296e387bdd
[174] content/browser/web_contents - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/refs/tags/140.0.7339.131/content/browser/web_contents/
[175] content/browser/web_contents - chromium/src - Git at Google https://chromium.googlesource.com/chromium/src/+/refs/tags/130.0.6723.75/content/browser/web_contents/
[176] WebRTC - Glossary - MDN Web Docs https://developer.mozilla.org/en-US/docs/Glossary/WebRTC
[177] 845691185ff51533c4b1aea9e1a... https://chromium.googlesource.com/chromium/src/+/845691185ff51533c4b1aea9e1aba29f871e022c
[178] Introduction to WebRTC protocols - Web APIs | MDN https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Protocols
[179] RTCPeerConnection() constructor - Web APIs https://developer.mozilla.org/en-US/docs/Web/API/RTCPeerConnection/RTCPeerConnection
[180] devtools-protocol/pdl/domains/Network.pdl at master https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/Network.pdl
[181] domains - devtools-protocol https://app.unpkg.com/devtools-protocol@0.0.1709723/files/pdl/domains
[182] Roll protocol to r1709723 · ChromeDevTools/devtools-protocol@3e46e43 https://github.com/ChromeDevTools/devtools-protocol/commit/3e46e43d9611a3ef508dea0024e5fe6b87d1d578
[183] Roll protocol to r1720385 · ChromeDevTools/devtools-protocol@e908551 https://github.com/ChromeDevTools/devtools-protocol/commit/e908551762a5947e0ead35e9261ff16e3c13c895
[184] src: split inspector protocol domains files · nodejs/node@d153b30 https://github.com/nodejs/node/commit/d153b30773
[185] devtools-protocol/pdl/domains/DOM.pdl at master ... - GitHub https://github.com/ChromeDevTools/devtools-protocol/blob/master/pdl/domains/DOM.pdl
[186] Browser Protocol | ChromeDevTools/devtools-protocol | DeepWiki https://deepwiki.com/ChromeDevTools/devtools-protocol/2.1-browser-protocol
[187] Archive, Not Artifact: Checking What the AI Actually Did https://mikelev.in/futureproof/archive-not-artifact-checkable-ai-receipts/
[188] devtools-protocol/types/protocol-tests-proxy-api.d.ts at 4d08372ee6e78423c11838666a763c5347b1302c · ChromeDevTools/devtools-protocol https://github.com/ChromeDevTools/devtools-protocol/blob/4d08372e/types/protocol-tests-proxy-api.d.ts
[189] ChromeDevTools/devtools-protocol https://github.com/chromedevtools/devtools-protocol
[190] devtools-protocol/json/js_protocol.json at master https://github.com/ChromeDevTools/devtools-protocol/blob/master/json/js_protocol.json
[191] feat(browser): attribute native execution and listener sources by N0zoM1z0 · Pull Request #917 · morluto/rea https://github.com/morluto/rea/pull/917
[192] playwriter-mcp/AGENTS.md at main · dinosoeren/playwriter-mcp https://github.com/dinosoeren/playwriter-mcp/blob/main/AGENTS.md
[193] Chromium DevTools Docs - Chrome DevTools Protocol https://chromium.googlesource.com/devtools/devtools-frontend/+/main/docs/devtools-protocol.md
[194] Les API Web https://developer.mozilla.org/fr/docs/Web/API
[195] RFCs about cryptography https://www.rfc-editor.org/subjects/cryptography/
[196] WebTransport: datagrams property - Web APIs | MDN https://developer.mozilla.org/en-US/docs/Web/API/WebTransport/datagrams
[197] WebSocket API (WebSockets) https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API?curius=2438

# Prototype implementation status (2026-11-01)

This status note separates the current desktop prototype from the production architecture above.

## Implemented in the current prototype

- Electron owns the investigation window and routes `window.open` requests into recorder tabs. Popup request events retain the opener tab ID, destination, disposition, frame name, referrer, and POST-body availability metadata. A popup's original JavaScript `window.opener` relationship is not preserved by this routing strategy.
- Full capture mode samples the active tab's visible viewport at approximately one frame per second. Frames are grouped and encoded into separate video artifacts per tab. A tab only receives video samples while it is active; this is not continuous simultaneous recording of every tab, full-window capture, audio capture, or frame-complete video.
- The offline report lists tab relationships, allows selecting a per-tab video, and maps timeline events to the nearest available video sample.
- The recorder UI has a page-owned scrollbar control derived from page scroll metrics. It does not inject style changes into the evidence page.
- Final screenshots have bounded waits, and case finalization reports its current stage. Destroyed tab contents are handled when writing the final tab metadata.
- The prototype combines CDP network events with Chromium NetLog. It records observed WebSocket events and text frames, EventSource messages, and WebTransport lifecycle events where exposed by Chromium.

## Explicit prototype limits

- CDP plus NetLog is not a packet capture and is not a guarantee of all browser or operating-system traffic. HAR and SAZ exports are derived views and cannot represent every transport or browser event.
- WebSocket binary payloads exposed through CDP may be represented rather than decoded as original wire bytes. The current DDP decoder is an optional interpretation layer; raw captured frame data remains the primary record.
- The prototype does not yet provide native Chromium hooks for complete upload-file bytes, clipboard provenance, all worker/service-worker traffic, WebRTC data channels, or decrypted payloads from every protocol.
- The current per-tab sampled video is a visual index. Production video should use browser-native screencast/frame timestamps, record drops and visibility, and link event IDs to exact media time.
- A custom User-Agent string is an advertised identity only. It does not make the host browser engine, OS, TLS stack, fonts, or device behavior match the advertised profile.
- The interrupted case `CASE-20261101085150-0cc44a` remains unsealed and marked `in-progress`; its recovery archive is retained under `backups/`. It must be verified and clearly treated as incomplete before evidentiary use.

Production claims should be based on the validation corpus and coverage measurements in this architecture, not on the presence of a feature flag or an export file.
