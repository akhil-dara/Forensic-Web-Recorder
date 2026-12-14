# Using Forensic Web Recorder

## Start a case

1. Launch the application (`npm start` or the packaged build).
2. Enter the target URL (optional), pick a browser profile and a capture mode:
   - **Minimal triage** — metadata only, no bodies.
   - **Standard** — text, JSON, JavaScript, XML, HTML and PDF bodies up to 50 MiB.
   - **Full forensic** — every CDP-visible body plus Chromium NetLog `everything` (socket bytes, can contain credentials).
3. Choose the **browser permissions** policy: *Deny every request* (default) or *Ask me for each request* — an in-recorder prompt bar shows the tab, origin and permission with **Allow once / Allow for origin / Deny** (unanswered prompts deny after 60 s). Optionally pre-allow specific permissions for the case. Every request is journaled as `permission-request` with `decision` (`denied-by-default`, `allowed-by-policy`, `allowed-once`, `allowed-for-origin`, `denied-by-analyst`, `denied-timeout`, `denied-finish`), `decided_by`, the prompt id and the decision latency; later permission checks record whether a grant was in force. Camera, microphone and geolocation grants expose the host device to the page.
4. **Simulation**: pick a simulated location (presets or custom coordinates) that the page receives whenever geolocation is granted — the host position is never exposed; camera and microphone are always synthetic test devices (Chromium fake media streams). Locale, timezone, User-Agent and viewport come from the profile. The case journals `simulation-policy`, per-target `geolocation-override-applied`, and marks granted permissions with `simulated` so the viewer states that the page saw spoofed values. **Every grant is followed through**: the main-world hooks journal when a camera/microphone/screen stream actually went live, 5-second heartbeats while it stays live, each track release and the reason (`stopped-by-page`, `ended`, `page-unload`), where the media went (MediaRecorder with recorded byte counts, WebRTC `addTrack`, AudioContext), geolocation reads and `watchPosition` windows, and every notification shown. The viewer's Indicators tab lists these as **Capability usage: grant → use → release** with durations, and the observations say e.g. "Microphone + camera capture by origin X: released after 1.3 s" or "STILL LIVE when the case ended".
   - **Notifications**: when allowed, every notification the page shows is journaled in full — title, body, icon/image/badge URLs, tag, `data`, action buttons, `requireInteraction` — whether it comes from `new Notification()`, `registration.showNotification()` on the page, or from inside a service worker (push payloads, `notificationclick`, `clients.openWindow` are observed there too). Links inside notifications are extracted; a link host that differs from the page is flagged as a notable observation because a notification is a push channel the page keeps after the tab closes.
   - **Passkeys / WebAuthn** (Simulate or Deny): in Simulate mode a recorder-owned virtual authenticator (CTAP2, internal, resident keys, user-verified) answers `navigator.credentials.create()`/`get()`, so a phishing or AitM page can be walked through its whole passkey flow with a credential that belongs to nobody. The case journals what the page asked for (RP id/name, user name, challenge length, UV/resident-key policy, mediation) and what it received (credential id, the `clientDataJSON` origin the authenticator signed, signature presence); the virtual authenticator's `credentialAdded`/`credentialAsserted` events are journaled from DevTools. Private keys are never written to the case. A signed origin that differs from the page host is flagged (`passkey-origin-mismatch`). The authenticator is recreated after cross-site navigations and its credentials carried over, so register-then-redirect-then-sign-in flows keep working.
   - **Nearby devices** (Simulate or Deny): `navigator.bluetooth`, `usb`, `hid`, `serial` and Web NFC requests are answered with a simulated device object (name `FWR Sim Device`) that connects but exposes no services, ports or reports; the request (filters, optional services, user-gesture presence), the simulated answer and everything the page then does with the device (GATT connect, service lookups, USB open/claim/transfer, HID reports, serial open) are journaled. Real hardware is never reached. In Deny mode requests fail as a cancelled chooser and are still journaled.
5. Decide whether clipboard plaintext may be retained (off by default; length, SHA-256 and a ClickFix-style classification are always kept).
6. Choose the evidence folder if needed and press **Start recording**.

The recorder opens a case-scoped browser partition, attaches DevTools Protocol instrumentation to every tab, starts a continuous video track of the application window and journals every observation into a hash-linked NDJSON journal.

## While recording

- **Tabs and popups**: links that open new tabs or windows are routed to recorder tabs (foreground/background) or to a recorder-managed popup window (`new-window`), with the opener, disposition, referrer and POST body status preserved. Named windows are reused as the page expects.
- **Context menu**: right-click (or Shift+F10) opens a recorded browser menu — open link in new/background tab or window, copy/save link or image, cut/copy/paste/select all, capture screenshot/DOM snapshot. The menu and the chosen command are journaled; menu-created popups are linked as `direct`.
- **Evidence panel** (`Ctrl+Shift+E`): live feed of journaled events with category colours and relation badges; **Alerts** — notable-behaviour cues recomputed from the journal every ~5 s (command-like clipboard writes, brand-impersonating hosts, credentials followed by a POST, wallet signing requests, popup bursts…) with a count badge and a toast for new high-weight items; tab/popup tree; and the capture-health summary.
- **Notes** (`Ctrl+Shift+N`): analyst annotations are journaled with timestamp, author and the active page.
- **Snapshot / DOM**: on-demand screenshot or DOM serialization.

Keyboard: `Ctrl+L` address, `Ctrl+T` new tab, `Ctrl+W` close tab, `Ctrl+R` reload, `Alt+←/→` history, `Ctrl+Shift+S` screenshot, `Ctrl+Shift+F` finish.

## Finish and seal

**Finish & seal** (`Ctrl+Shift+F`) runs a bounded pipeline: final screenshots and DOM snapshots → stop video tracks and flush encoders (deadline) → flush NetLog → detach instrumentation → write manifest, offline viewer and the `.webcase.zip` package → write `seal.json`. If any step fails the case stays unsealed with `case-in-progress.json` present; the verifier reports it as incomplete.

Closing the window with an active case asks whether to finish or to leave the case unsealed.

## Review a case

From the start screen, **Open case…** verifies a case folder or `.webcase.zip` (integrity, seal, acquisition status, video tracks, issues) and opens its offline viewer or folder without starting a recording.

Open `case-viewer.html` (or `report.html`) from the case folder in any modern browser — it is a single inert file with a strict CSP that never loads remote content or navigates to captured URLs.

- **Overview** (landing): target, evidence status (sealed/recovered/unsealed, acquisition, video tracks), activity counts, what stood out, the tab/popup journey and key artifacts/hosts — every item links into the timeline.
- **Timeline**: synchronized window video, a per-tab **screenshot filmstrip** (hidden tabs have no video frames; click a tab to filter, click a thumbnail to seek), (per-window track selector, nearest-frame seeks with the delta shown, frame stepping, playback speed) or screenshot replay when no track exists; a click-to-browse activity heatmap (drag to zoom, click a bucket to focus the event list); a virtualized, searchable event list.
- **Inspector**: structured fields, a **header interpretation** block (server software, CDN/edge, server date vs. Last-Modified age, ETag/cache policy, cookies set with Secure/HttpOnly/SameSite flags, missing security headers on HTML, CORS, redirect target, request referer/origin/fetch metadata, TLS issuer and subject), raw request/response headers, request body and frame payload, evidence links, exact relations (same action, popup, request, download, artifact), the triggering action with its confidence (direct/derived/unknown), and "next 5 s on this tab" which is explicitly correlation only.
- **Indicators**: hosts (with server/CDN fingerprint, last-modified range, TLS issuer, cookies set, brand classification), remote addresses, URLs visited, redirect chain, files with hashes, clipboard activity, credential-like inputs, popups, sockets and permission requests, a **JSON-RPC / blockchain** table (Ethereum, Solana and other families decoded from request bodies and WebSocket frames, signing and transaction methods flagged, `eth_sendTransaction` targets and `wallet_addEthereumChain` RPC URLs summarised), plus heuristic **notable behaviours** — adversary-in-the-middle cues (a page titled as Microsoft/Google/Okta… served from a non-brand host, brand sign-in assets loaded by a foreign document, the TLS issuer of the impersonating host, WebSocket relays on branded pages, credentials entered there), ClickFix clipboard writes, credential input followed by a POST, cross-origin redirects, executable-like downloads, popup bursts, wallet signing requests… that cite their evidence and are explicitly not verdicts. Export as JSON/CSV, copy an IOC list, or print the view as a case summary.
- **HTTP**, **Tabs & popups**, **Files & clipboard**, **Sockets**, **Security**, **Artifacts** (screenshot gallery, inert sandboxed HTML preview), **Capture health** (per-source status, reasons, counters, issues, limitations) and **Manifest**.

## How tabs, windows and video relate

Each tab has its own DevTools session: requests, bodies, sockets, console and DOM/screenshots are attributed to that tab even while it is hidden. The video records the recorder *window*, so switching tabs is visible exactly as it happened and `tab-activated` events mark the switches; a tab that was never in the foreground has complete event evidence but no distinct frames. Popups opened with a `new-window` disposition run in a separate recorder window with their own video track.

## Recover an interrupted recording

If the recorder crashed or was killed before **Finish**, the case folder holds the raw journal, `case-in-progress.json` and whatever artifacts were written. `node tools/recover-case.js <case-folder>` (or **Open case… → Recover unsealed case** on the start screen) rebuilds a manifest marked `recovered: true`, a viewer and `recovery.json` from the journal. Nothing is sealed or fabricated: sources that never finalized are reported as unavailable, video tracks still encoding at the crash are unavailable, and the verifier reports the case as recovered and unsealed while still checking the hash chain and artifact bytes. For a case interrupted after **Finish** was pressed, `case-in-progress.json` also holds a checkpoint (the sequence and hash of the last event when it was written); it is written at every step of finishing and at most every 250 ms while events are still being journaled, so it can be a little behind the journal. The verifier accepts a checkpoint at or before the journal's last event when the journal's event there has that hash, and reports how many events follow it (`events_after_checkpoint`); a checkpoint past the journal, or with another hash, is an integrity issue.

## Verify a case

```bash
node tools/verify-case.js <extracted-case-folder>
```

To give a sealed case a time that does not rest on this computer's clock, turn on **Time-stamp the seal** before starting (Customize → Capture), or add one afterwards with `node tools/timestamp-case.js <case-folder>`. Only the SHA-256 of `seal.json` is sent to the time-stamping authority; the signed reply is `seal.json.tsr`, which the verifier checks and `openssl ts -verify` can check without the recorder.

The verifier checks the hash chain and sequence, artifact bytes against content-addressed names and manifest hashes, video track artifacts and frame-index ordering, the seal, and events journaled after sealing. `valid` is package integrity; `acquisition` is per-source completeness. They are independent.

## Export indicators for SIEM / threat-intel pipelines

```bash
node tools/export-indicators.js <case-folder>                      # JSON: summary, hosts, IPs, URLs, redirects, files, clipboard, credentials (hashes removed), popups, sockets, JSON-RPC, permissions, observations
node tools/export-indicators.js <case-folder> --format csv         # type,value,first_seen_utc,context rows for domains, IPs, URLs and file hashes
node tools/export-indicators.js <case-folder> --format stix-lite   # STIX-shaped indicator objects (observations from one recording, not curated intel)
node tools/export-indicators.js <case-folder> --out indicators.json
```

## Journal schema

`docs/EVENT-SCHEMA.md` lists every event type with its fields, presence and examples, derived from real cases with `node tools/describe-schema.js <case-dir> --markdown`. Regenerate it after adding event types.

## Environment variables

- `FWR_CASE_ROOT` — case folder root (used by automated tests to stay out of Documents).
- `FWR_VIDEO_FPS` — target window-video cadence (default 10).
- `FWR_E2E` — quit when the last window closes on every platform (test harness).

## Handing evidence files to someone else

Downloaded files and captured bodies live inside the case under their sha256 names and are never executed by the recorder. To pass them to another analyst, a sandbox or a vendor without mailing live malware around:

- **Recorder**: after Finish, press **Export files (encrypted zip)**; from the Start screen, **Review existing case** offers the same button for any sealed case. Tick the files (downloads are preselected), choose a password (default `infected`, the common sharing convention) and a cipher, then pick where to save. A receipt `<zip>.receipt.json` is written next to the zip with the case id, every member's sha256 (which must equal the case artifact hash — the dialog says whether they do) and the zip's sha256. The password is never stored.
- **Command line**: `node tools/export-files.js <case folder> --out evidence.zip --password infected --cipher aes256 --select downloads` (`--select all|bodies|<artifact ids or sha256 prefixes>`).
- **Ciphers**: `aes256` is WinZip AES-256 (AE-2) and opens in 7-Zip, WinZip, WinRAR, Keka, pyzipper and most modern tools; `zipcrypto` is the legacy PKWARE scheme — weak, but readable by every unzip including the macOS Finder and Info-ZIP. Prefer AES unless the recipient tool cannot read it.
- The export reads the case; it never changes it, so the seal stays valid.

## Sockets in the HAR and SAZ

`traffic.har` lists every WebSocket connection as an entry of `_resourceType: "websocket"` with the handshake request/response headers, Chrome DevTools' `_webSocketMessages` array (`send`/`receive`, epoch time, opcode, payload), `_fwr_connection` (open/close times, initiator, frame counts, truncation) and `_fwr_decoded` — the Meteor DDP and JSON-RPC messages the recorder decoded, each pointing at the raw frame's event id. EventSource streams get `_eventSourceMessages` (id, event name, data). Tools that understand Chrome's HAR extension (Chrome DevTools import, HAR viewers) show the frames; others ignore the underscore fields. `traffic.saz` contains one session per connection with the handshake in `_c.txt`/`_s.txt` and a readable `_w.txt` frame log (direction, time, opcode, length, decoding, payload); Fiddler opens the handshake and the metadata JSON holds the structured frames. The journal (`events.ndjson.gz`) remains the authoritative record.

## Reading socket conversations in the viewer

The **Sockets** tab lists every WebSocket, EventSource and WebTransport connection (host, open/close time, frame counts per direction, truncated payloads, decoded protocols, tab) and shows the selected one as a conversation: client frames on the right, server frames on the left, each with time, opcode, size and the decoded Meteor DDP / JSON-RPC message (method, collection, subscription, signing calls flagged). Filter by direction, protocol or free text (payload, method, collection); **Inspect** selects the raw frame and its derived messages in the inspector; **Export frames (NDJSON)** writes the connection's frames with their event ids for a report or a SIEM. Raw frames remain the evidence; decodings are derived and say so.

## Channels beyond HTTP and WebSocket

The Indicators tab has sections for **WebRTC peer connections** (ICE/TURN servers, data channels, bytes each way, remote endpoint from stats, credential-like payload flag), **Cross-context messages** (postMessage from parent/child/opener/popup, BroadcastChannel, with content classification), **Storage persistence** (localStorage/sessionStorage/cookie/IndexedDB/Cache writes with value hashes and classification, service-worker registrations) and **WebAssembly, WebTransport and fingerprinting**. Observations call out credential-like data over a WebRTC data channel (high), tokens persisted in storage, service workers, WebAssembly loads, likely fingerprinting and WebTransport sessions. See the channel matrix in docs/CAPTURE-COVERAGE.md for what each channel does and does not include.

## Cookies and headers

The viewer's **Cookies & headers** tab (under Traffic) lists every cookie the case saw: set by a response header (including ones the browser rejected and why, e.g. `SameSiteNoneInsecure`), written by script, changed in the browser's own jar (catches HttpOnly cookies), or still held at finish. Each row shows Secure / HttpOnly / SameSite, lifetime, value length and hash, the hosts it was actually sent to, third-party status, and issues (credential-like cookie readable by script, SameSite=None without Secure, long-lived third-party trackers, cookies present before the case saw them set). Values never appear in the journal; the full jar with values is sealed as the `cookies.json` artifact — treat it as credentials.

Below it, **Security headers by host** scores each host's HTML responses on CSP, HSTS, framing, nosniff and Referrer-Policy and shows CORS, server/CDN and robots/no-store hints; **Header findings** call out a password page without security headers, a password page hidden from search engines, CORS wildcard with credentials, HTML forced as a download and disclosed server technology. The HAR's request/response `cookies` arrays are filled from the Cookie / Set-Cookie headers Chromium reports separately (the ExtraInfo events), so exported HAR and SAZ files carry them too.

