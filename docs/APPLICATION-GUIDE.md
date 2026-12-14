# Forensic Web Recorder: the complete guide

Version 0.3.0.

This one document describes the whole application: what it is for, every screen and control, what happens behind each one, what a case contains, how the viewer and report present it, how exports and verification work, and where the limits are. Exact on-screen wording is quoted in "double quotes" or **bold**. File references point at the code that implements each behaviour.

---

## Contents

1. [What the application is](#1-what-the-application-is)
2. [Install and run](#2-install-and-run)
3. [Where to run it](#3-where-to-run-it)
4. [The start screen](#4-the-start-screen)
5. [Recording: the browser window](#5-recording-the-browser-window)
6. [The evidence panel (Session, Log, Health)](#6-the-evidence-panel)
7. [What is recorded, and how](#7-what-is-recorded-and-how)
8. [Finish & seal](#8-finish--seal)
9. [After sealing: report, viewer, exports, custom report](#9-after-sealing)
10. [Opening an existing case, and recovery](#10-opening-an-existing-case-and-recovery)
11. [The case folder](#11-the-case-folder)
12. [The offline case viewer](#12-the-offline-case-viewer)
13. [The case report (report.html / report.pdf)](#13-the-case-report)
14. [Observations: what the rules look for](#14-observations)
15. [Capture health](#15-capture-health)
16. [Traffic exports: HAR, SAZ, NetLog](#16-traffic-exports-har-saz-netlog)
17. [Integrity: journal, seal, verifier](#17-integrity-journal-seal-verifier)
18. [Browser identity profiles](#18-browser-identity-profiles)
19. [Video](#19-video)
20. [Security boundaries](#20-security-boundaries)
21. [Command-line tools](#21-command-line-tools)
22. [Settings, environment variables, temp folders](#22-settings-environment-variables-temp-folders)
23. [Development: scripts, tests, packaging](#23-development-scripts-tests-packaging)
24. [Known limits](#24-known-limits)

---

## 1. What the application is

Forensic Web Recorder is an Electron desktop application (Electron 45, Chromium engine) for SOC and incident-response analysts. You open a suspicious address inside it, browse as you normally would, and press **Finish & seal**. The result is a **case**: a folder plus a portable `.webcase.zip` that holds

- a **hash-linked event journal** of everything the browser and you did (requests, responses, redirects, sockets, clicks, typing, clipboard attempts, downloads, popups, permissions, console, errors);
- **artifacts** stored under their SHA-256: screenshots, DOM snapshots, response bodies, downloads (made inert), the cookie jar, video;
- a **continuous video** of the recorder window;
- **exports** for other tools: `traffic.har`, `traffic.saz` (Fiddler), `netlog.json` (Chromium NetLog);
- a readable **case report** (`report.html`, `report.pdf`), an **offline viewer** (`case-viewer.html`), a **manifest** and a **seal**.

Everything is saved on the computer that records. The application uploads nothing ("The recorder uploads nothing · the case is saved on this computer", status bar).

What it is not: it does not run downloaded files, inspect processes, or act as a malware sandbox. It records what Chromium exposes at the browser boundary and says plainly where that ends (see [Capture health](#15-capture-health) and [Known limits](#24-known-limits)).

---

## 2. Install and run

| Way | How |
|---|---|
| Windows installer | `Forensic-Web-Recorder-Setup-0.3.0.exe`. Per-user install, no admin rights, the install folder can be changed, Start menu and desktop shortcuts. Remove via Settings > Apps > Installed apps. Saved cases are kept on uninstall. |
| Portable build | `npm run package:portable` produces `Forensic-Web-Recorder-Portable-<version>.exe`. |
| From source | `npm install` then `npm start` (`electron .`). |
| From npm | `npx forensic-web-recorder` (`bin/forensic-web-recorder.js`). Electron is a peer dependency (>= 45.3.0); if it is missing the launcher says "Install it with: npm install electron". Node >= 20. |

The build is not code-signed yet, so Windows SmartScreen shows "Windows protected your PC" on first run. Check the SHA-256 first (`Get-FileHash .\<file>.exe -Algorithm SHA256`), then "More info" > "Run anyway". Code signing is the only change on the application's side that removes this warning.

At start (`app/main.js:874-879`) the application deletes leftover browser partitions from earlier cases (`Partitions/fwr-*`), starts the stall watch, removes the application menu (so there are no hidden reload, devtools or quit shortcuts), and opens the main window maximised. On computers with 6 GB of RAM or less (or `FWR_LOW_MEMORY=1`) it switches to a low-memory mode.

---

## 3. Where to run it

The recorder saves what a site sends (pages, scripts, downloads) as evidence. On a malicious site that evidence is malicious content written to disk, and security software on the computer may react to it: stop the recorder, quarantine files in the case, or delete the program. Run it

- inside a **sandbox or virtual machine** kept for investigating sites (recommended), or
- with the recorder's **program folder and the case folder on your security software's allowed list**, set up by you or whoever administers it.

The application never claims why it was stopped. If its main process does not run for 4 s or more during a recording, the gap is journaled as `recording-stalled` with the CPU time the process used in that interval, and a toast says "The recorder did not run for N s (from–to UTC). Anything the pages did then may be missing; the gap is in the journal." A cause is named only when Windows reports one (sleep: "…, while the computer slept"). See [7.12](#712-stall-watch).

A folder that is not synced to OneDrive, Google Drive or Dropbox is the best place for cases.

---

## 4. The start screen

Heading: **"What do you want to record?"**
Lede: "Requests, pop-ups, downloads and clicks are written to a hash-linked log, the window is video-recorded, and the case is sealed so it can be checked offline."

### 4.1 Address and Start

- The address box: "Paste a URL, or leave empty to start on a blank tab". Leaving it empty starts on a blank tab ("Blank tab, recording is on · Type a URL in the address bar above. What you do from here is journaled.").
- **Start recording** stays disabled until a save location is chosen.
- `javascript:`, `vbscript:` and `data:` addresses are refused. Text that is not an address is refused with "That is not a web address. Enter one like example.com or https://example.com/page. The recorder does not send what you type to a search engine."

### 4.2 Visit as (browser profile)

A drop-down of identities (see [18](#18-browser-identity-profiles)). The default, "This machine's Chromium · no emulation", makes no User-Agent claim and is what bot gates such as Cloudflare Turnstile accept. Choosing "Custom profile" shows extra fields: Custom User-Agent ("Leave blank to use the Chromium default"), Advertised platform, Locale, Timezone, Viewport width and height.

### 4.3 Customize (the settings summary)

The button under the address shows the current choices in one line (default "Full forensic · permissions denied · devices simulated") and opens four sections:

**Case details** (optional)
- **Case reference** (up to 120 characters) and **Reason for recording** (up to 500). "Kept in the case as you type it, labelled “entered by the analyst, not checked”, and printed on the report cover." They are journaled as `case-details-entered` (`entered_by: analyst`, `checked: false`) before the first navigation, and shown at the top of the viewer's Overview and under the case ID on the report cover with the label "Entered by the analyst, not checked".

**Capture**
- **Capture mode**
  - "Standard: text, JSON, PDF bodies". Bodies whose type is text, JSON, JavaScript, XML, HTML or PDF (or whose address ends in `.js .json .htm(l) .css .txt .xml .pdf`), up to 50 MiB each.
  - "Full forensic: all bodies + NetLog bytes" (selected by default). Every body the browser exposes, plus NetLog in `everything` mode, which keeps socket bytes and can contain credentials.
  - "Minimal triage: metadata only". No bodies.
- **Files the page downloads**
  - "Keep the file, made inert (no runnable name, read-only)" (default)
  - "Hash only: record sha256 and size, discard the file"
  - "Block: record the attempt, download nothing"
- **Try https first for http:// addresses** (on). "Chrome and Edge do this, so it is what a visitor sees… Falls back to http if https does not load; both steps are journaled."
- **On bot-check pages, use this machine’s own identity, then return to the chosen profile** (on). When an emulated profile meets Cloudflare Turnstile, hCaptcha, reCAPTCHA, Arkose or a `cf-mitigated: challenge` answer, the gate page is reloaded as the machine itself; the chosen profile returns from the next navigation. Every switch is journaled (`bot-gate-detected`, `identity-switch`).
- **Retain clipboard plaintext** (off). "Text a page writes to the clipboard is always held and never reaches your clipboard. This setting covers text you copy and paste yourself: off by default, only its length, hash and classification are kept." See [7.5](#75-clipboard-quarantine).
- **Time-stamp the seal** (off). "At Finish, a public time-stamping authority signs the seal's SHA-256, so the time of sealing no longer rests on this computer's clock. Only that hash is sent, by the recorder itself and not through the recorded browser. Off: the recorder makes no request of its own." See [Time-stamp of the seal](#time-stamp-of-the-seal).

**Permissions**
- **Browser permissions**: "Deny every request (journaled)" (default) or "Ask me for each request".
- **Pre-allow for this case** (optional): notifications, clipboard read, geolocation, camera / microphone, fullscreen, open external apps.
- "Every request is journaled with the origin, the permission, who decided (policy, you, or a 60 s timeout) and when."

**Simulation**
- **Simulated location** (used only when geolocation is granted): None, New York, London, Frankfurt, Mumbai, Singapore, Tokyo, Sydney, São Paulo, Dubai, or "Custom coordinates…" (latitude, longitude, accuracy). The host's real position is never exposed.
- **Camera & microphone**: "Synthetic test devices only: the page never reaches real hardware, even when allowed."
- **Passkeys / WebAuthn**: "Simulate: virtual authenticator answers, ceremony journaled" or "Deny: fail as NotAllowedError, request journaled". The simulated authenticator's private keys are never written to the case.
- **Nearby devices** (Bluetooth · USB · HID · Serial · NFC): "Simulate: hand the page a fake device, journal what it does with it" (the device is named "FWR Sim Device" and exposes nothing) or "Deny: fail as a cancelled chooser, request journaled".
- "Simulated values are what the page observes; the case records them as simulation, never as host facts."

**Evidence location**: the folder cases are saved in, with **Change**.

### 4.4 Save cases in

Under the form: "Save cases in", the path, and **Choose…**. There is no default folder. The first time, you are asked ("Choose where cases are saved", button "Save cases here"). If the chosen folder is not itself called `cases`, a `cases` subfolder is created in it. The choice is remembered in the application's `settings.json` and cannot change while a case is recording.

Fine print: "Cases can contain cookies, credentials and files: treat them as sensitive evidence." and "Runs on this computer: pages and downloads are saved here, and security software may react to them. Use a virtual machine kept for investigations, or allow-list the program and case folders."

### 4.5 Open an existing case…

"Verify a case folder or `.webcase.zip` and open its viewer." See [10](#10-opening-an-existing-case-and-recovery).

**Open the sample case** builds a viewer from made-up events (lib/sample-case.js: hosts under .example, .test and .invalid) in a new temporary folder and opens it in the default browser, for practising with the viewer before a real case. It has no journal, no files and no seal, and says so: the header badge reads "Sample · made up, no seal", Overview, Capture health, the report cover (report.html is written beside it) and the no-script page carry a "Sample case" note, and Exports says there is nothing to export. Opening it again, or quitting the app, removes the previous sample folder. Its findings cover keys sent one at a time and in pieces, text sent while typed, page HTML, a screenshot and a session-replay stream sent out, a stored value sent over a WebRTC data channel, a script on another site listening to the password field and reading a form through FormData, clipboard text and location sent out, cookies and address values sent to other sites, an expired certificate and an Android package named in the page.

### 4.6 App bar

Brand ("Forensic Web Recorder · Browser evidence capture"), the **theme** button (follows the system, day or night; remembered on this machine) and **?** (keyboard shortcuts, and **About this recorder**: version, Electron, Chromium and Node versions, platform, and whether this is an installed build or running from source; **Copy build details** puts those lines on the clipboard for a ticket or bug report; a note says the build is not code-signed, so SmartScreen may warn until the build has reputation and a managed machine (enterprise policy, Smart App Control) can block it, and that signing is what removes that; each case manifest records the same engine versions under `profile.runtime`).

---

## 5. Recording: the browser window

Once recording starts the app bar shows a red **REC** chip with elapsed time and the case id (`CASE-<UTC yyyymmddhhmmss>-<6 hex>`), counters (events, capture health, artifacts, video state), and buttons **Note**, **Analysis** and **Finish & seal**. A toast confirms "Recording CASE-…".


The capture-health status in the app bar ("All sources recording", "Recording with gaps · N issues"…) is a button: it opens the panel on the **Health** tab. Once 10 s pass without a new journal event it adds " · last event N s ago" (a fact about the journal; a quiet page journals little). The panel toggle is named **Panel** and its first tab **Session**.

### 5.1 Toolbar

| Control | What it does |
|---|---|
| Back / Forward / Reload | Alt+← / Alt+→ / Ctrl+R. Journaled as analyst actions. |
| Address bar + **Go** | Ctrl+L focuses it. A scheme badge shows http/https. Typed addresses go through HTTPS-first (see [7.11](#711-https-first)). |
| **Viewport** ("Fit window") | Lay the page out at a device size: Fit window, iPhone SE 375×667, iPhone 15 393×852, iPhone 15 Pro Max 430×932, Pixel 8 412×915, Galaxy S24 360×780, iPad 820×1180, Laptop 1366×768, Desktop 1920×1080, or a custom width and height (200–7680) with a swap button. Options: "Custom size is a phone or tablet (touch, mobile layout)" and "Device presets also present the device's User-Agent, and reload the page" (on). "Fit window returns to the Visit as profile chosen at the start." A readout shows the size and the scale it is drawn at. |
| **Find** | Ctrl+F. Enter next, Shift+Enter previous (also F3 / Ctrl+G), Esc closes. Shows "N of M". |
| **Zoom** | Ctrl++ / Ctrl+- / Ctrl+0. A badge appears when not at 100%; its bubble has −, +, **Reset**. |
| **Snapshot** | Ctrl+Shift+S. Captures a screenshot of this tab now ("Screenshot captured"). |
| **DOM** (code icon) | Captures the page DOM now ("DOM snapshot captured"). |

### 5.2 Tabs

The tab strip works like a browser's: **+** or Ctrl+T opens a tab, Ctrl+W closes one. Links that open new tabs go to recorder tabs; window-style popups open in a recorder-managed popup window ("Close popup window" button there). A page that tries to close its own tab is refused: "The page tried to close its own tab; the tab is kept open as evidence."

### 5.3 Bars that appear under the tab strip

- **Permission bar** (Ask mode): the tab, origin and permission, with **Allow once**, **Allow for origin** ("Allow this permission for this origin for the rest of the case"; for opening an external application it covers only links of that scheme from that origin, as Chrome scopes it, so a `mailto:` approval does not let the same page launch `search-ms:` or `ms-msdt:` links without asking) and **Deny**, and **More time** (adds 60 s, up to 10 times; journaled as `permission-prompt-extended`). Unanswered requests are denied after 60 s. While keyboard focus is inside the bar the countdown pauses ("auto-deny paused at N s while you are in this bar"; journaled as `permission-prompt-paused` and `permission-prompt-resumed`), so a keyboard or screen-reader user can read it and decide. The countdown text updates in place, so focus is not moved.
- **Clipboard bar**: appears when a page tries to write the clipboard. The text is held, never placed on your clipboard. **Copy to my clipboard** ("Puts this exact text on your real clipboard (journaled)") is the only way out; it records `analyst-clipboard-release`.
- **Download bar**: name, host, size, progress, and what to do with the file when it arrives: **Keep the file, inert**, **Hash only, discard the file**, or **Stop, keep no file** ("Stops the transfer. The attempt stays in the journal; no file is kept."). Files with runnable or archive types are labelled "· can run or unpack on a computer". Completed downloads say "Download kept as inert evidence … Never saved to your Downloads folder, never opened. … no runnable name, read-only. Hand it over only as a password-protected zip from Finish." with **Copy sha256**. In Block mode: "This case blocks downloads. The attempt and its address are in the journal; nothing was written to disk."
- **HTTP status bar**: when a page answers with 4xx/5xx, e.g. "The server answered this page with HTTP 404 (The site says there is no page at this address.)".

### 5.4 Load errors

When a page cannot load, the recorder draws its own explanation ("This message is drawn by the recorder, not by the site. The attempt and its result are in the journal."), with **Try again**. Titles include "This site's name could not be found", "The site refused the connection", "The site took too long to answer", "The site's certificate was not accepted". For certificate errors there is **Open anyway for this case**, which asks: "Open this site even though its certificate was not accepted? The connection is then not proven to be with the real site, and can be read or changed in transit. This applies to this site for this case only, and is written into the journal."

### 5.5 Context menu

Right-click (or Shift+F10) opens a menu drawn by the recorder, so it is in the video and journaled (`context-menu-opened`, `context-menu-command`, `context-menu-dismissed`).

- Link: "Open link in new tab", "Open link in background tab", "Open link in new window", "Copy link address", "Save link target as evidence"
- Image: "Open image in new tab", "Copy image address", "Save image as evidence"
- Video/audio: "Save media as evidence"
- Editable field: "Cut", "Copy" (disabled in password fields), "Paste", "Select all"
- Selection: "Copy"
- Plain page: "Back", "Forward", "Reload"
- Always: "Capture screenshot now", "Capture DOM snapshot now", "Record page source snapshot"

Only commands the menu actually offered are accepted. Tabs and downloads created from the menu are linked to it as `direct`.

### 5.6 Notes

**Note** (Ctrl+Shift+N) opens "Analyst note": "Journaled with timestamp, author, active tab and page URL. Notes are evidence too." Up to 4,000 characters. The author is the operating-system user name.

### 5.7 Keyboard shortcuts (recorder)

| Keys | Action |
|---|---|
| Ctrl+L | Focus the address bar |
| Ctrl+T / Ctrl+W | New tab / close tab |
| Ctrl+R | Reload |
| Ctrl+F | Find in this page (Enter next, Shift+Enter previous) |
| Ctrl++ / Ctrl+- / Ctrl+0 | Zoom in, out, reset |
| Alt+← / Alt+→ | Back / forward |
| Ctrl+Shift+S | Capture a screenshot now |
| Ctrl+Shift+N | Add an analyst note |
| Ctrl+Shift+E | Toggle the evidence panel |
| Ctrl+Shift+F | Finish and seal the case |
| F6 / Shift+F6 | Move keyboard focus to the next or previous region: toolbar, tab strip, any open bar (permission, clipboard, HTTP status, find, download), the page, the evidence panel. Pressed inside the page, the recorder takes the key, so the page does not see F6 |
| Shift+F10 | Open the recorded context menu on the focused element |
| Esc | Close menus and dialogs |

### 5.8 Closing the window while recording

A dialog "A case is still recording" offers **Cancel**, **Finish and seal case**, or **Quit without sealing** (the case stays unsealed and can be recovered later). While finishing: "The case is being sealed."

---

## 6. The evidence panel

**Panel** (Ctrl+Shift+E) shows or hides the panel on the right. It has three tabs:

- **Session**: the open tabs and pages (click one to switch to it), the redirect chains, and the observations made so far with a count badge. Wording: "Descriptive, from the journal so far; not a verdict. The sealed viewer links every observation to its evidence." When nothing matched: "No observation rule has matched yet. Observations appear here as the pages act." A new high-weight observation also shows a toast "Observation: …". Quarantined clipboard writes appear here with their own **Copy to my clipboard**. Observations shown here are kept for the rest of the recording: they are derived from the latest 60,000 events (so the recorder is not held up on long sessions), and one already shown stays listed, updated when it recurs. The sealed viewer derives them from every event.
- A new high-attention observation shows a toast "Observation (high attention): <title>" in the neutral panel style with an ink-blue edge (not the red error style). No observation toast is shown while the Finish dialog is open. Dialogs never exceed the window: they scroll inside.
- **Log**: every journaled event as it happens, with colour by category and a badge for the causal relation to the action that triggered it. **Key events** (navigation, popups, downloads, permissions, clipboard, sockets, alerts) or **All** (everything except scroll and hover noise). "Journal keeps everything": the filter only changes the live view.
- **Health**: the capture-health summary (overall state, sources, issues), the window video (frames, fps, dropped), artifacts and NetLog. "The full per-source ledger with reasons and counters is in the sealed case viewer."

---

## 7. What is recorded, and how

### 7.1 Instrumentation

Every tab gets its own Chrome DevTools Protocol session (`app/cdp-instrumentation.js`). Dedicated workers and out-of-process iframes are auto-attached and held paused (up to 3 s) until instrumented, so their first requests are not lost. Service and shared workers are released at once (a held worker reached from two tabs deadlocks in Chromium); a service worker is then paused once, before its first script, while its hooks are installed (see Known limits, Page hooks). The DevTools `Runtime` domain is deliberately not enabled on pages (bot-detection scripts look for it); page console comes from the browser instead. A worker reachable from several tabs is instrumented once.

Captured from the network: requests, responses (TLS details, timing, address space), completions, failures, cache hits, the cookie-bearing "extra info" records, WebSocket open/handshake/frames/close (payloads up to 200,000 characters), EventSource messages, WebTransport. From pages: navigations, frames attached and detached, window-open requests, JavaScript dialogs (your typed answer is recorded only as `[input-present]`), download starts, file choosers, exceptions, log entries, passkey ceremonies.

**Requests with no DevTools event.** A `fetch` with `keepalive` and a `navigator.sendBeacon` sent from `pagehide`, while a page navigates itself away, reach the server and produce no network event in the tab's DevTools target (checked with the recorder itself; the requests were missing from the journal). The case session's network layer (Electron `webRequest`) is therefore watched too, without changing, delaying on purpose or blocking anything. A request is journaled from there, as `network-request` with `source_id` `session.webrequest` and `devtools_event: false`, only when no DevTools event for the same method and address in that tab (or any tab, when the request belongs to none), within 2 minutes of the send either side, is left to account for it. Both directions occur on real sites: a page can queue a request 13 to 29 s after DevTools reports it, and DevTools events can reach the journal 3 to 6 s after the network layer is done. The decision is made 20 s after the request ended, or at finish once DevTools is detached, before the seal. It holds the address, method, resource type, referrer, body (up to 2 MiB, as the network layer gives it), when it was sent, and its status, address or error; not request headers, which this source does not give. An error does not show that the request failed to arrive: in testing, a beacon cut off by the page's own navigation ended `net::ERR_ABORTED` although the test server had received it. A request made as a page is being left usually names no web contents: the tab is then named by its referrer only when exactly one tab showed that page in the last 5 minutes, and `tab_attribution` says how. These requests go through the same typed-secret, stored-value and clipboard checks as any other, and the model reports them as "request(s) to <host> with no DevTools record" (notable when one carried a body after typing on that tab, or to another site than the page it came from). A request still in progress when the case is sealed is not journaled from this source. Each DevTools event accounts for one request, the bodies agreeing when both are known, so a second POST to the same address with another body is journaled. When the network layer fetches an address again with no body, and DevTools reported that exact address for that tab (seen for web fonts on news sites in One request in DevTools, two in the network layer), the repeat adds nothing the journal lacks: repeats are counted by resource type in one `network-repeats-without-devtools` event at finish instead of being journaled one by one.

Bodies follow the capture mode ([4.3](#43-customize-the-settings-summary)), with a 50 MiB limit per body. A PDF drawn by the built-in viewer whose bytes are not the PDF itself is recorded as unavailable with that reason. From stored bodies the recorder also derives DNS-over-HTTPS answers and the client address that `/cdn-cgi/trace` reports.

### 7.2 Page activity

A preload script in every frame (`app/page-preload.js`) journals pointer and click events, focus, change, submit, copy/cut/paste, drag and drop, input and keys, scroll (debounced), hover (deduplicated), file selection, errors, unload attempts, visibility, history changes, DOM mutation summaries and `document.write` rewrites.

**Sensitive fields** (password, token, OTP, CVV, card, PIN, SSN, IBAN and similar, judged from type, name, id, autocomplete, label or placeholder): the value is not kept, only its length (previously a SHA-256 of the value was kept too; see section 24). Character keys typed there are recorded as `[REDACTED]`, and so is their key code (`KeyA`, `Digit1`), which together with the Shift state would otherwise spell the value out; named keys such as Enter, Tab and Backspace are kept. (Cases recorded before 26 November 2026 kept the key code of such keys.)

Flood limits keep a hostile page from drowning the journal: more than 600 events in 10 s are counted, not stored (clipboard and lure events are exempt).

### 7.3 Main-world hooks

`app/page-hooks.js` runs inside the page itself and observes the clipboard, camera/microphone/screen capture (with the full grant → live → release lifecycle, 5 s heartbeats and where the media went), geolocation, notifications (including from service workers), push subscriptions, passkeys, Bluetooth/USB/HID/Serial/NFC, file-system pickers, `sendBeacon`, `window.open` (including from inner frames), WebRTC, `postMessage` and BroadcastChannel, storage (local/session storage, `document.cookie`, IndexedDB, CacheStorage, service-worker registration), WebAssembly, WebTransport, fingerprinting probes, and the text of the page for known lure wording. Each hook event carries a per-tab secret so a page cannot forge recorder events. The event is built so that a page cannot read that secret through accessors it plants on `Object.prototype` (found in A `nonce` setter, or a `bubbles` getter that the `CustomEvent` constructor reads, received it; both are now closed and tested in `test:hooks`) ("a page sent an event type that only the recorder itself produces; it was not journaled as such").

Two hooks attribute typing to scripts. `addEventListener` reports `key-listener-added` the first time each script asks for `keydown`, `keyup`, `keypress`, `input`, `beforeinput` or `paste` on the window, the document (or `<html>`/`<body>`), a field (input, textarea, contenteditable; password fields named as such), a form, or any other page element (React 17 and later listen on their root container, and key events from every field reach it), with the call stack. The `value` getter of input fields reports `secret-field-read` when page script reads a password field, a card field (`autocomplete` cc-number, cc-csc or cc-exp), a one-time code field (`autocomplete="one-time-code"`), or a text field whose name or id, as a whole word, looks like a card number (`ccnum`, `card_number`), a card security code (`cvv`, `cvc`) or a one-time code (`otp`, `2fa_code`); those are named "field named like a card number", "field named like a card security code" and "field named like a one-time code", and the finding says the field was classed by its name or id. `new FormData(form)` reads every field of a form without the `value` getter, so it is wrapped too (as a Proxy, which keeps the constructor's name, length, prototype, `instanceof` and subclassing) and reports, with `via: FormData`, only the fields FormData collects: those with a name that are not disabled and not inside a disabled fieldset. Reads are counted per field kind, call stack and way of reading. The new code and the shared event and call-stack helpers call browser functions saved when the hooks install, so a page that replaces `RegExp.prototype.exec`, `String` or `Map` methods, `window.Error` or `Function.prototype.call` does not see a hook call them (test-fixtures/hook-stealth-test.js); at the 1st, 10th, 100th and 1,000th read per field kind and call stack (the first 5,000 reads of each kind are attributed; later ones are not), with the field name, the read count and the value's length, never the value. Only text-like inputs count as fields for listeners (text, password, email, search, tel, url, number, textarea, contenteditable). Both wrappers read element properties through the browser's own getters, have the native functions' shape and are masked as native like the other hooks; neither event is dropped by the hook budget (both are bounded in the page). The recorder's own test runner reads the caret position of a password field rather than its value, so its checks do not appear as reads.

### 7.4 Screenshots and DOM snapshots

- Screenshots (PNG of the tab's visible area) are taken automatically when a page finishes loading and after click, double-click, submit, copy, paste, clipboard write attempts, file selection and drop (with a 700 ms per-tab cooldown), on demand, and for every open tab at finish.
- DOM snapshots (`outerHTML`, up to 12 million characters) are taken on load, at finish, on demand and from the context menu, and for pages that keep loading: `still-loading` when a page is still loading 10 s after its DOM was ready, and `still-loading-before-dom-ready` when a document's DOM is not ready 10 s after it was navigated to (still being parsed; the snapshot holds the part received by then). A page that is still loading is read through DevTools (`DOM.getOuterHTML`), otherwise through the recorder's isolated world, falling back to DevTools; each snapshot's `read_via` says which. A snapshot that could not be read within the time allowed (4 s, 12 s at finish) is journaled as `dom-snapshot-unavailable` with the reason. They are stored as `.html.txt`, never as runnable HTML.
- Answers whose transfer never ends. A server can send a status line, headers and part of a body and then send nothing more; the page may give up (abort the request) or the recording may end first. Such an answer is never stored as a complete body:
  - `network-failed` carries `response_started` and `bytes_received` (how far the answer had come when the request ended).
  - A request aborted after bytes arrived keeps those bytes as a `response-body-partial` artifact (`transfer_state: aborted`). The browser discards them once the request is aborted, so an answer still in transfer 700 ms after its headers is asked for its bytes so far and for each later piece (`Network.streamResourceContent`); a request aborted sooner than that after its headers is journaled as `response-body-unavailable` (`transfer-aborted-bytes-not-readable`).
  - At finish, every request the browser has not reported an end for is journaled as `network-open-at-finish` (`response_started`, `bytes_received`), and the bytes that had arrived are kept as `response-body-partial` (`transfer_state: open-at-finish`). This includes streams that are meant to stay open (server-sent events, long polling).
  - Limit, observed in the test: the engine reports nothing to DevTools for a script file (`<script src>`) whose transfer has not ended (tried with 8 KB and 200 KB received). The record then says the browser had reported no answer and claims nothing about a body; in Full mode the NetLog artifact holds the bytes that arrived.
  - The viewer shows these under the request as "Response body (partial)"; HAR and SAZ name the partial bytes with their hash (`_fwr.partialBody`, `x-fwr-body-status`) and do not place them as the body. Held copies are bounded (50 MiB per answer, 150 MiB in all); past that it is journaled as `partial-bytes-over-the-held-limit`.

### 7.5 Clipboard quarantine

The clipboard bar says how many lines and characters the page wrote, and how many invisible or direction characters (zero-width, bidi overrides, soft hyphens, control characters) and long runs of spaces it holds. The counts are of the whole text; when the text is longer than the 400-character preview the bar says so. Its preview is a derived view in which line breaks (⏎), tabs (→), runs of four or more spaces (␣×n) and invisible characters (⟨U+200B⟩) are shown, because lures hide a command's tail after many spaces or behind direction characters; Copy to my clipboard still puts the exact text there.

Every way a page can write the clipboard (`navigator.clipboard.writeText`/`write`, `execCommand('copy'|'cut')`, `setData` in a copy event, and the same calls made through the prototypes) is intercepted. The text never reaches the computer's clipboard, so a ClickFix command cannot be pasted by accident. The journal keeps the text (up to 65,536 characters), its hash, a **classification** (PowerShell-like, Windows-command-like, shell-like, command-like, URL, encoded-looking, text), a **risk** (high, command, none) with the signals behind it, and the decoded command: base64 and obfuscation layers peeled, `-EncodedCommand` decoded, IP literals and stage-2 addresses extracted. Releasing the text to your real clipboard is your decision only, and is journaled.

### 7.6 Downloads

Downloads never go to your Downloads folder and are never opened. They arrive in a temporary file with no extension, then are moved into `artifacts/<sha256>.download`, read-only, with the Windows Mark of the Web (`Zone.Identifier`, ZoneId 3, HostUrl). The real file name is kept only in the manifest. Limits: 8 at once, 500 per case, 2 GiB per file, 8 GiB per case. Mode can be changed per download while it runs ([5.3](#53-bars-that-appear-under-the-tab-strip)).

### 7.7 Permissions and devices

Default: every request is denied and journaled with its origin and decision. In Ask mode a decision is yours (`allowed-once`, `allowed-for-origin`, `denied-by-analyst`) or a 60 s timeout (`denied-timeout`), which **More time** extends and which pauses while focus is in the bar. Device permission requests (HID, USB, serial pickers) and screen-share requests are always denied. Client certificates are never presented. HTTP authentication challenges are cancelled.

### 7.8 Tabs, popups and windows

The browser's own window-open is always refused; the recorder opens the popup itself (http, https and `about:blank` only) as a tab or a popup window, keeping the opener, disposition, referrer and POST status. Named windows are reused as the page expects, also when the page opens the same name again before the first window has finished opening: the second request waits for the first to be bound (up to 15 s, journaled as `popup-waiting-for-named-window`; if the first never binds, `popup-named-window-wait-ended` says why and the request opens on its own). When the page opens the same name again while the first page is still loading, the window goes to the new address and Chromium stops the first load: that is journaled as `popup-load-aborted` (the address, error code -3 and Chromium's message), counted under the popups source as `load-aborted`, and not reported as a failure; the tab's next navigation is its own event. Limits: 20 popups per 10 s per tab, 60 per minute per case, 40 live tabs, 6 popup windows (after that popups open as tabs). Each popup is linked to what caused it:

- `direct`: a recorder command (context menu);
- `derived`: the page opened it within 2.5 s of a recorded gesture on that tab;
- `unknown`: nothing links it.

### 7.9 Cookies

Cookie changes in the browser's own jar are journaled with values hashed. At finish the full jar, with values, is sealed as `cookies.json` ("treat as credentials"). Cookies in requests and responses come from Chromium's extra-info records and are placed on the right redirect hop.

### 7.10 Browser identity during the session

See [18](#18-browser-identity-profiles). The gate switch ([4.3](#43-customize-the-settings-summary)) and any device preset chosen from Viewport are journaled (`identity-switch`, `analyst-viewport`).

### 7.11 HTTPS-first

For addresses you type that start with `http://`, the recorder first tries `https://`, as Chrome and Edge do. If the https server has not committed or redirected the page within 3 s, the address opens over http exactly as typed. Skipped for explicit ports, IP addresses, single-label names and test/local suffixes (`.test`, `.localhost`, `.local`, `.internal`, `.lan`, `.home`, `.onion`, and others). Both attempts are journaled (`https-upgrade`, `https-upgrade-fallback`); a toast says which happened. Turn it off under Customize.

### 7.12 Stall watch

A 1 s timer in the main process. When it fires 4 s or more late, `recording-stalled` is journaled with `from_utc`, `to_utc`, `stalled_ms`, the CPU time the process used, and whether Windows reported sleep. Note text: "The recorder's main process did not run for N s and used N ms of CPU in that time. Windows reported no sleep. Anything the pages did then may be missing from the journal." (or the sleep variant). The report shows it as a step "The recorder did not run for N s".

### 7.13 Analyst actions

Everything you do is evidence: typed navigation, history, tab switches (`tab-activated`), viewport changes, find, notes, context-menu commands, clipboard releases, certificate exceptions, permission decisions, download choices. Interactions get an action id (`ACT-00001`) so later events can say which action triggered them.

---

## 8. Finish & seal

**Finish & seal** (Ctrl+Shift+F) asks "Finish and seal this case? Recording stops, video tracks are flushed and the case package is written locally." The dialog "Finishing case" then shows the stages:

1. Final screenshots and DOM snapshots (every open tab), then the cookie jar
2. Stop window video tracks and flush encoders. The line says what it waits for: "Waiting for the video encoder to finish N window track(s), up to 25 s".
3. Flush Chromium NetLog (then the NetLog is scanned for the public source address)
4. Detach browser instrumentation (pending popups expire, open prompts are denied, the browser session storage is wiped)
5. Write manifest, viewer and portable package
6. Seal

The current step shows what it is doing (for example "Final screenshots 3/8") and a running time; finished steps keep the time they took. Each step change is announced to screen readers ("Step 2 of 6: …").

In step 5 the journal is closed and compressed to `events.ndjson.gz`, `traffic.har` and `traffic.saz` are written, then `manifest.json`, `case-viewer.html`, `report.html`, `report.pdf` and `seal.json`, then `<case>.webcase.zip` beside the case folder.

If something fails before the journal closes: "Finalization stopped before sealing: … The case is still open; fix the cause (disk space, permissions) and retry Finish, or keep recording." If it fails after: "Case files were written but packaging failed: … The case folder is final; verify it with tools/verify-case.js or re-package it. Recording has ended."

When finished, the dialog shows the result:

- **Seal**: when the case was sealed; the files are unchanged since that moment (a consistency check, not a signature).
- **Capture**: all sources captured, or has gaps (n issues). "A sealed case can still have gaps."
- **Video**, **Folder**, **Package**.
- **Package SHA-256**: computed after sealing, not part of the seal, also written beside the zip as `<case>.webcase.zip.sha256` (sha256sum format), so a recipient can check the file that arrived.
- **manifest.json SHA-256**, and **To check it**: Open an existing case… in this app, or compare `Get-FileHash` in PowerShell with the values shown.

Actions are grouped by purpose:

| Group | Button | What it does |
|---|---|---|
| Read here | **Open report** | `report.html`: what was recorded, which rules matched, how to check it |
| | **Open offline viewer** | `case-viewer.html` |
| | **Open case folder** | The folder in Explorer |
| Send to someone | **Report for a recipient…** | For a manager, legal or a client: choose sections, add your summary, withhold the machine, operator and addresses. See [9.3](#93-custom-report) |
| | **Full report (PDF)** | The complete report. It names this computer, its user and the public address it recorded from |
| | **Export captured files (password-protected zip)…** | For a peer or vendor. See [9.2](#92-export-files-encrypted-zip) |
| | **New case** | Back to the start screen for the next case |


---

## 9. After sealing

### 9.1 Where the files are

Exports line: "traffic.har (HAR) · traffic.saz (Fiddler) · netlog.json (NetLog) · events.ndjson.gz (journal) · manifest.json, in the case folder".

### 9.2 Export files (encrypted zip)

"Chosen files are written to a password-protected zip with a receipt (sha256 of every member and of the zip). The case itself is never modified; the password is never stored."

- Tick files (downloads are preselected).
- Password: default `infected`, the common convention for sharing malware samples.
- Cipher: "AES-256 (WinZip AE-2): 7-Zip, WinZip, WinRAR, Keka, pyzipper" or "ZipCrypto (legacy): every unzip tool, weak; the "infected" sharing convention".
- **Export selected…** asks where to save (default `<case>-evidence-<cipher>.zip` in Downloads).
- Result: "Written N file(s) · cipher · zip sha256 …" and the receipt path `<zip>.receipt.json`. The receipt lists each member's SHA-256, artifact id, original name, source address and whether it equals the hash in the case ("N member hash(es) differ from the case manifest" if not). The password is not in the receipt. Members over 4 GiB are refused.

### 9.3 Custom report

"A copy of the case report for a recipient, saved as a PDF with its HTML beside it. The case itself is not changed: the complete report stays sealed inside it."

Fields: Reference (ticket or matter number), Prepared by, Prepared for, **Your summary** ("shown as the analyst's own words"), **Sections to include**, and

- Include screenshots (on)
- Withhold the recording machine and operator name
- Withhold source addresses
- Defang addresses (hxxp, [.]) so they cannot be clicked (on). "Untick to write them exactly as recorded."

**Save as PDF** writes `<case>-report.pdf` and the `.html` outside the case.

---

## 10. Opening an existing case, and recovery

**Open an existing case…** accepts a case folder or a `.webcase.zip`. A zip is extracted to a temporary folder first (limits: 8 GiB total, 2 GiB per entry, 200,000 entries, no entry may escape the folder). The case is verified and the result shown: integrity, seal, acquisition status, video tracks and any issues. Then **Open offline viewer** (**Open recovered viewer** for a recovered case), **Report for a recipient…**, **Export captured files (password-protected zip)…** or **Open folder**: the same hand-over choices as the Finish dialog, for a case opened later. A viewer that came from a package you opened triggers a warning, "Viewer from an opened package", with **Cancel** / **Open anyway**.

**Recover unsealed case** appears for a case that never finished (crash, power loss, **Quit without sealing**, or the recorder being stopped). Recovery (`lib/case-recovery.js`):

- refuses if a manifest already exists;
- reads the journal (raw or compressed) and indexes only artifacts whose bytes exist, listing the rest as missing;
- lists any file in `artifacts/`, whatever its name, that no journal event announced (for example a cookie jar written during Finish just before the interruption) with the hash it had at recovery, as `kind: unannounced`, `announced: false`; the journal does not vouch for such a file;
- adds a NetLog that was never flushed, marks video tracks that never stopped as unavailable, and turns every source that never reported into `unavailable`;
- writes `manifest.json` with `recovered: true`, `case-viewer.html`, `report.html` and `recovery.json`;
- never writes a seal or a zip, and never rewrites the journal.

Toast: "Recovered N events and N artifacts (N missing)". The verifier then reports the case as recovered and unsealed while still checking the hash chain and artifact bytes.

A recovered or unsealed case says so above every view of the viewer and under the case id on the report, from the manifest only, for example: "Not sealed. Recovered from the journal on 2026-11-26 02:00:00 UTC. The journal ends after 4,812 events, the last at 2026-11-26 01:03:11 UTC. 3 files listed in the journal were not found. Steps that run at finish (final screenshots, video encoder flush, NetLog flush, exports, the seal) did not run." The viewer banner has a **Capture health** button. There is no watermark over the content.

If the recorder UI itself reloads during a case: "The recorder UI reloaded while the case was recording. Previous tabs were closed and journaled; the case is still open; continue or Finish & seal."

---

## 11. The case folder

```
<Save cases in>/cases/
  CASE-20261114093012-a1b2c3/
    profile.json            identity profile used, simulation, fidelity, runtime
    case-in-progress.json   recovery marker while recording (removed at sealing)
    events.ndjson           the journal while recording
    events.ndjson.gz        the journal after sealing
    netlog.json             Chromium NetLog (process-wide)
    artifacts/
      <sha256>.png          screenshots
      <sha256>.html.txt     DOM snapshots and HTML bodies (made inert)
      <sha256>.body         other response bodies
      <sha256>.download     downloads (read-only, Mark of the Web)
      <sha256>.webm         window video
      <sha256>.json         video frame indexes, cookie jar (cookies.json)
    traffic.har             HAR 1.2 with sockets
    traffic.saz             Fiddler archive
    manifest.json           what the case holds, with hashes
    case-viewer.html        offline viewer
    report.html             case report
    report.pdf              case report as PDF (if printing succeeded)
    seal.json               the seal
    seal.json.tsr           time-stamp of the seal (only when asked for)
    recovery.json           recovered cases only
  CASE-20261114093012-a1b2c3.webcase.zip   portable package of the folder
```

**Inert file names** (`lib/case-manager.js:11-15`): images, video, JSON, gzip, text, `.body`, `.download`, `.har`, `.saz`, `.zip`, `.ndjson`, `.log`, `.csv` and `.pdf` keep their extension; `.html .htm .xhtml .svg .xml .js .mjs .css .hta .mhtml .mht` get `.txt` added; anything else becomes `.bin`. Nothing in a case opens as a runnable file by double-click.

**The manifest** (schema 0.3.0) holds the acquisition block, case id, start and finish times, mode, original address, policy, profile, event count and chain head, capture health, tabs, windows, video tracks, finish timings, every artifact with SHA-256 and size, limitations, and the host block: computer name, **operating-system user name**, platform. Use "Withhold the recording machine and operator name" in a custom report when that should not reach a recipient.

---

## 12. The offline case viewer

`case-viewer.html` is a single file with everything inlined. Its inline copy of the events shortens strings over 16 KiB (the full value stays in `events.ndjson.gz`); observations, data flows and the typing and page-content rows are therefore derived when the viewer is written, from the full events, and embedded, so the viewer shows the same findings as the report. Its Content-Security-Policy blocks all network access, and it never navigates to captured addresses. Open it from the case folder in current Chrome, Edge or Firefox. It holds every event in the journal: nothing is left out, however long the recording (a synthetic case of 600,000 events opened in about 6 s; while a large journal loads the page says "Loading the journal: N events…"). Only if a journal is larger than one viewer file can hold (one file is one string, and strings have a size limit) does the viewer hold fewer, as many as fit, and say "This journal is larger than one viewer file can hold."; the seal is never stopped by it. A cap can also be asked for (`FWR_VIEWER_EVENT_CAP`); a capped viewer shows a badge "Viewer shows X of Y events" that opens a table of each event type left out (in the journal, in this viewer, left out, why), and its observations are still derived from every event, with cited events it left out counted under each observation. Long values are trimmed with "… [N bytes; full value is in events.ndjson.gz]".

**Opening a `.webcase.zip` someone sent you**: extract it first (right-click > Extract All), then open `case-viewer.html` from the extracted folder. Double-clicking the viewer inside the zip copies out only that page. The viewer detects this and says: "The case files are not next to this page. … This page is being shown from inside a .zip. Close it, right-click the .zip, choose Extract All, and open case-viewer.html in the extracted folder."

### 12.1 Header

- "Forensic Web Recorder · Offline case viewer · inert", the case id, and the seal chip in neutral ink: **Sealed · not re-checked here**, **Recovered · not sealed** or **Not sealed**. The page shows the seal; it does not re-check it.
- Observation strip: "N observations: X high attention, Y notable" or "No rule matched" ("…That is not a finding that the pages are safe."). Behaviour tags jump to their evidence; the strip is one line, so it is cut short when the header has no room and the names are hidden under 1,500 px. The Overview lists every name (**Patterns matched**).
- Time mode: "UTC + elapsed" → "UTC" → "Elapsed" (remembered).
- Colour: high attention is drawn in the ink-blue accent and notable in amber; red is kept for failures and recorder faults (a failed request, a failed check). Overview: "Rules that matched, each with its evidence. High and notable say how much attention a rule asks for; they are not verdicts."
- The seal block lists **Recorder clock**: the capture host's time zone and UTC offset at the start of recording (recorded then, in the session-start `runtime` as `host_timezone`, `host_utc_offset` and `clock_source`), and that the clock was not compared with an external time source. Cases recorded before 26 Nov 2026 have the zone name only ("offset not recorded"). The report lists the same line under How this was recorded.
- The observation count is never cut. Below 1500 px wide the product name yields first (the mark stays); below 1180 px the header wraps to a second line rather than hiding the theme and help buttons.
- **Report** link, capture badge, separate from the seal ("Capture: all sources captured" / "Capture: has gaps (n sources)" / "Capture: limited" / "Capture: not finished"), video badge, theme (system / day / night), **?** shortcuts.

### 12.2 Views

| Group | Views |
|---|---|
| Investigate | Overview, Timeline, Indicators, Scripts, Security, Console |
| Traffic | HTTP, Sockets, Cookies & headers, Data flows |
| Content | Tabs & popups, Files & clipboard, Artifacts |
| Case | Capture health, Manifest, Exports |

Each tab shows a count; empty ones are marked. Most views have an **inspector** on the right; the divider can be dragged (double-click resets, ←/→ moves it) and its width is remembered per view.

**Overview**: the target address (or "Session started on a blank tab"), the sites opened in order, when/mode/profile, figures (duration, events, requests, hosts, tabs and popups, artifacts), an **At a glance** row of counts from the journal, each opening the view that lists them (files kept, clipboard writes, popups, permission requests, credential-like fields, redirects across hosts, typing or page content sent; counts only, no colours), a **Patterns matched** row when a rule earned a name (every pattern name of the case, those of high-attention findings first in the accent colour, notable ones in amber, each saying which in its tooltip and opening the events of its finding), and buttons **Open timeline**, **Indicators & IOCs**, **Exports**. Then **Observations** (high and notable, up to 10, each with "Evidence (n)" and **Mark reviewed**, kept only in this browser, never in the case), the **seal block** ("Sealed · consistency check": case, sealed time, manifest.json SHA-256, journal fingerprint (last link), acquisition, video; "This page shows the seal; it does not re-check it. To check the case: open it in Forensic Web Recorder (Open an existing case…), or compare Get-FileHash .\manifest.json in the case folder with the value above … A case can be sealed and still have gaps."), **Activity**, **Journey** (each tab, with "Timeline for this tab") and **Key artifacts and hosts**. "Data read from a blockchain" appears when a contract read happened: an Ethereum-style JSON-RPC read (eth_call, eth_getStorageAt or eth_getCode) over HTTP or over a WebSocket, where the answer is the frame received on the same connection with the same id, or a TRON read through a node's HTTP API (POST /wallet/triggerconstantcontract, /wallet/triggersmartcontract or /wallet/estimateenergy, its answer in constant_result). Each read shows the script that asked, the node, the contract, the function, the decoded answer (ABI string, and base64 inside it) and the first clipboard write on that tab that followed; a socket read says "over a WebSocket" and a TRON read says "(TRON)". Reads of stored data on other chains are recognised too, each shown with its chain: Solana (getAccountInfo, getParsedAccountInfo, getMultipleAccounts, getProgramAccounts, getSignaturesForAddress, getTransaction; account data in base64 or base58, the memo of a signature list and memo log lines are decoded), Sui (sui_getObject and related object reads; object fields), NEAR (query with call_function, view_state, view_code or view_account; call_function result bytes), Aptos (POST /v1/view with a function id, and GET /v1/accounts/<address>/resource(s) or module(s); string results, hex decoded) and TON (runGetMethod on toncenter, and tonapi's account methods; recorded with the address and method, the answer is not decoded). A balance or block query is not a read of stored data and is not listed. Each chain gets its own observation ("Page read on-chain data on Solana via getAccountInfo (n calls)"; "Solana on-chain read, then a command staged on the clipboard" and high weight when the tab wrote a flagged command to the clipboard), and all of them carry the "contract read" tag. Every read, on any chain, is checked against the built-in list of contracts seen in earlier cases, with addresses compared in one form per chain (a TRON address in base58 or hex, an Aptos or Sui address with or without leading zeros). The list holds Ethereum-family contracts only (BSC, Ethereum, Polygon, from the analyst's intel set and the public reports it cites): no TRON, Solana, Sui, NEAR, Aptos or TON contract has a sourced entry yet, so a read on those chains never matches it. Reads on chains not named here, and Bitcoin data such as OP_RETURN fetched from an explorer, are not recognised. Separately, "JavaScript code received over a WebSocket from <host>" (notable) is listed when a received text frame of 2,000 characters or more is not JSON and reads as script source (at least one keyword such as function, var or return per 300 characters, with braces and parentheses); a kit can deliver its next stage this way instead of as a script request. It says how large the frame was and how many eval( calls are written in it, and that the recording shows the frame arrived, not whether the page ran it.

**Timeline**
- **Left rail**: "Windows & tabs" (filter to one), "Event categories" (Interactions, Navigation, Tabs & popups, HTTP, Sockets, Console, Files, Security, Artifacts, Recorder; click to toggle, Alt+click to solo), and the recording sources.
- **Video**: track menu ("Recording to show", or "Screenshot replay (sampled stills)"), Play/Pause, frame back and forward, Full screen, "Page only"/"Whole window", Size S/M/L, speed 0.25×–8×, **Follow events**, a scrubber and "About this recording" (window, source, codec, frames, dropped, coverage, SHA-256). Selecting an event jumps to the nearest indexed frame and shows "nearest frame #N · Δ ±X ms", the real offset. Clicks are drawn over the video from the journal as rings ("click", "double-click", "right-click") with the cursor. "Recording covers the recorder application window only; hidden tabs are not visually simultaneous."
- **Video errors**: "Video file not found next to this page" (extract the zip), or "The video did not play here … It is WebM (codec); current Chrome, Edge and Firefox play it. Screenshot replay is in the menu on the right."
- **Divider** under the video: drag it, or focus it and use ↑/↓ (Page Up/Down for bigger steps, Home/End), to set the video height; **Size S/M/L** clears it. The event list keeps at least 180 px.
- **Screenshots** filmstrip (per tab), with **Fold** / **Show** to fold it to one line.
- **Activity heatmap**: one row per category plus markers for screenshots, popups and downloads, or **One row** of total activity on the same time axis (**By category** goes back). Click a bucket to focus it, drag to zoom, double-click to reset; **Zoom in** / **Zoom out** do the same without dragging. By keyboard the heatmap is a slider over its time buckets: ←/→ move (Home/End, Page Up/Down by 10), Enter or Space focuses the bucket, + and − zoom around it, 0 resets; a screen reader hears "Bucket 3 of 111, <time> to <time>, 37 events: HTTP 20, …".
- On windows under 860 px high the defaults are video S, screenshots folded and the heatmap as one row, so the event list starts on screen; every choice is remembered by this copy of the viewer.
- **Event list**: search ("Search events: URL, selector, hash, request id…", full text), type filter, **Export filtered** (JSON), **Clear**. ↑/↓ move, Enter seeks the video, Home/End.

**Inspector** (for an event): type, time, id, summary; **Jump to nearest frame** / **Jump to nearest screenshot**, **Copy JSON**, **Show in timeline**. Sections: **Initiator** (as reported: Chromium’s initiator for a request, the recorded call stack for a page event) (script, line, function, call stack, with "Everything this script did", "Where it was loaded", "Read the code at line N"), content panels (quarantined clipboard text with "Quarantined: this never reached the real clipboard. Do not paste or run it.", decoded commands and hidden layers, "Where the command reaches", blockchain reads, the fetched body; each with **Copy** and **Save as .txt**), **Fields**, **Header reference (derived)**, request and response headers, request body, frame payload (hex), **Evidence**, **Relations** (grouped by confidence, plus "next 5 s on this tab": "Time proximity only; not evidence of causation."), raw event.

**HTTP**: search over URLs, headers and bodies (a "Found in" column appears), type buttons (All, Doc, XHR, JS, CSS, Img, Font, Media, Other), host, method and status filters, **Errors**, **By domain**, **Columns** (Status, Type, Size, Time on by default; Sent, MIME, Remote, Server, Last modified, Body, Tab, Timeline optional; remembered). Every request is in the table: rows are drawn as they scroll into view (a case with 60,000 requests opens the view in about half a second), the table tells assistive technology its full size (`aria-rowcount`, `aria-rowindex`), arrow keys move the selection and bring the next row into view, and the count reads "Showing 214 of 1,903" while a filter is active. Browser find (Ctrl+F) only sees drawn rows; the view's own search covers every request. Printing draws every row first. The request inspector has **Copy URL**, **Copy as cURL** ("…controlled replay in an isolated lab only"), **Show in timeline**, **Read as script**, and tabs Request, Response, Cookies, Caused by, Events.

**Scripts**: every script with what it was seen doing, including typing listeners and reads of password or card fields (below). The reader shows it Formatted, As served, Code blocks (inline scripts), **What it does** (writes the clipboard, runs code from a string, decodes base64, builds text from character codes, obfuscator output, packed code, reads a blockchain, network request, opens a socket, redirects the page, adds a script or frame, checks for automation, fingerprints the browser, stores data, hides from the debugger; each marked "seen <time>", "not seen running" or "in the code"), Strings and Events, with find, Copy, Save as .txt.

**Indicators**: tiles for hosts, public hosts, remote IPs, URLs, files, flagged clipboard, credential inputs, redirects, popups, sockets, permissions, JSON-RPC calls, wallet signing, mic/camera captures; **Observations (N)** of all weights; exports **Export JSON**, **All indicators CSV**, **Hosts CSV**, **Files CSV**, **Print summary**, **Copy IOC list**, with a choice above them, **Addresses in copies and CSV exports**: "Defanged (hxxp, [.]), the default" or "Exact, as recorded (can become live links)", remembered by this copy of the viewer. Every CSV row carries `form` (defanged, exact, or as recorded for hashes and contract addresses), `case_id` and `manifest_sha256`, so the first line stays the header that importers expect; only address types (domain, URL, IPv4, IPv6) change form, the `defanged` column is always defanged, and addresses inside the `context` text follow the chosen form too. The copied list holds the addresses only, one per line. The JSON export says `address_form: exact, as recorded` and carries `manifest_sha256`; and tables: Named in a staged command, never contacted · Hosts · Blockchain / JSON-RPC calls · Remote addresses · URLs visited · Redirect chain · Files captured · Clipboard activity · Credential-like inputs · Popups · Names resolved over HTTPS · Sockets · Permission and device requests · Capability usage: grant → use → release · WebRTC peer connections · Cross-context messages · Storage persistence · WebAssembly, WebTransport and fingerprinting · Notifications shown · Passkey / WebAuthn ceremonies · Nearby device requests.

**Security**: security-relevant events. **Console**: by level (All, Error, Warning, Info, Log, Debug, Verbose) with a text filter. Every line is drawn, 1,000 per frame, so a long console does not block the page and browser find reaches all of it.

**Sockets**: every WebSocket, EventSource, WebTransport and WebRTC connection; the selected one as a conversation (client frames right, server frames left) with time, opcode, size and decoded Meteor DDP / JSON-RPC messages. Filter by direction, protocol or text; **Export frames (NDJSON)**.

**Cookies & headers**: every cookie the case saw (set by header, including ones the browser rejected and why; written by script; changed in the jar; held at finish) with Secure/HttpOnly/SameSite, lifetime, value length and hash, hosts it was sent to, third-party status and issues. Then **Security headers by host** (CSP, HSTS, framing, nosniff, Referrer-Policy; how many of the 5 are present), **Header rule matches**, and **ETags** with what they decode to ("confirmed"/"unconfirmed").

**Compressed bodies.** A request body that starts as gzip or zlib data, and a sent binary socket frame, are decompressed by the recorder from their exact bytes (the browser's post-data entries, or the body when every character is one byte) into a derived event, `network-body-decoded` or `websocket-frame-decoded`, linked to the raw event by `raw_event_id`, with the format, both sizes, both SHA-256 values and up to 1 MiB of the decoded text. gzip and zlib carry checksums, so a body that decodes is the body that was sent. Capture health lists the decoder as `decoder.body` (derived only). The HTTP inspector shows **Decoded body (gzip, derived)** under the body as the browser reported it. Seen on real sites: FullStory and Microsoft Clarity send gzip bodies; FullStory's carried the page's HTML.

More shapes are decoded, each into its own derived event that says where it was found (`found_at`), and each shown in the inspector as **Decoded part (…)**:

- **A gzip or zlib stream after lines of text** (`found_at: "after text"`, with `compressed_offset`): an envelope of JSON header lines followed by the compressed recording. Only a stream whose checksum passes counts; the text before it must read as text.
- **Raw deflate** (`format: "deflate-raw"`, what `CompressionStream('deflate-raw')` produces): it has no header and no checksum, so it is decoded only from the exact bytes, only when the stream ends on the last byte of the body and inflates to readable text, and the event carries `checksum_verified: false` and says that this was all that was checked. On 30,000 random bodies no false decode was seen.
- **base64 of gzip or zlib inside text** (`found_at: "base64 text"`, with `base64_offset`): for example `JSON.stringify({ d: btoa(compressed) })` in a request body or a WebSocket text frame. Only base64 whose gzip or zlib checksum passes counts.
- **LZ-string** (`format: "lz-string"`, the `compressToBase64` and `compressToEncodedURIComponent` output of the lz-string library, and its UTF-16 forms `compressToUTF16` and `compress`, found as a whole text body or frame or as a string inside a JSON one, `found_at: "utf-16 text"`, `lz_alphabet` `utf-16` or `raw utf-16`) in a body, a text frame or the query string. LZ-string has no checksum. A run counts only when compressing its decoded text again with LZ-string gives back exactly the characters sent, and the event carries `checksum_verified: false` and says so. A form body (`data=<…>&compression=lz64`) is URL-decoded first (`url_decoded_first: true`). On 20,000 random base64 runs none was taken for LZ-string. `test:compressed` checks this against the real lz-string 1.5.0, which it loads from cdnjs, so that test needs the network.
- **Compressed bytes written one per character in JSON strings** (`found_at: "latin-1 text in JSON strings"`, with `parts`): rrweb's packer (`@rrweb/packer`, `strFromU8(zlibSync(...), true)` from fflate) compresses each session-replay event with zlib and writes its bytes as characters U+0000 to U+00FF, and a batch is sent as JSON holding those strings. Every string in a JSON body or text frame that starts like gzip or zlib is decoded (up to 200 strings and 8 MiB decoded); only strings whose checksum passes count, and together they are one decoded part, joined with line breaks in order, `parts` saying how many. All are read, not only the first few, since the typed text can be in any event of a batch. Findings say "in zlib-compressed data written one byte per character in 32 JSON strings in the body".
- **Readable strings of binary decoded data** (`decoded_strings: true`, with `decoded_strings_count`): when what was decompressed is not text (a session-replay script's own binary message format), `decoded_text` holds its runs of 3 or more readable characters, one per line, as the strings tool lists them (the bytes read as UTF-8, so typed text in any script stays whole; control characters and bytes that are not UTF-8 end a run), up to 1 MiB. Typed text and page content are looked for in them like in any decoded text, and findings say "in readable strings of the gzip-compressed body". Before, such data was reported only as "not text" and nothing in it was looked at.

The query string of every request is read the same way (base64 of gzip or zlib, and LZ-string). Such a part is marked `part: "address"`, and findings say "in the address".

When the browser gives a request body as text that has replacement characters and no byte entries (a `Blob` that mixes text and binary), that text lost bytes. The recorder then asks DevTools for the body again, and when it comes back as bytes they are journaled on the request as `post_data_base64`, with `post_data_base64_source`. The decoder reads those bytes. `post_data` stays as the browser gave it. The same is done for a body given with byte entries whose text is not those bytes read as UTF-8: an `ArrayBuffer` or typed-array body such as encrypted output, an image or a protocol buffer, which Chromium gives as Latin-1 text, one character per byte, that does not say it is bytes. The entries are joined and journaled as `post_data_base64` (source "Network.requestWillBeSent postDataEntries"), so the body can be read exactly; before, only the Latin-1 text was kept. The viewer shows such a body as "Request body (binary)": its size in bytes, a hex dump, the stored base64 and, folded away, the browser's text form.

**Value traces.** Data flows opens with **How values left the page**: each value (or typed field) and destination is drawn as an evidence chain on two lines. The top line is where the value came from, in time: key presses for typed text (the character for ordinary fields; a dot where the character is not recorded, with a bracket over the characters one request carried when the text went out in pieces), or a ring where a cookie was set or sent, a page address was loaded, or a redirect was made. The bottom line is every request that carried the value, joined to its source by a blue line. The strip header names the value or field, the destination ("other site" when it differs), how it was sent, and the median time from key to request or the time from source to the first request. Request marks are buttons (Tab, Enter) that open the evidence. The joins are drawn in once when the view opens (not with reduced motion).

**Any value.** Besides typed text, the computer's public address and an e-mail address after #, Data flows tracks cookie values (from Set-Cookie headers and from the Cookie header a request carried, so cookies set by scripts count once they are sent), values in the address of a page a tab loaded (query parameters), and values one site handed to another in a redirect (a parameter that appears when site A redirects to site B). These are matched only in requests to another site, and only when identifier-like: 8 to 400 characters with both letters and digits and at least 5 different characters, no spaces, commas, semicolons or colons, and not a date, a path or a URL (so `accepted`, `dark-mode`, `2026-11-26`, `Europe/Berlin` or `newsletter` never count); matched as whole tokens (an encoded address inside a payload is split at its %-escapes), so a value inside a longer value does not count. Observations: `cookie-value-sent-elsewhere`, `address-value-sent-elsewhere`, `value-handed-in-redirect`, one per value source with every host it reached. They are information unless the name plainly says credential (for cookies: session, sid, auth, token, jwt, login; for page-address parameters also password, otp, e-mail, api or access key, secret; a redirect's code, key or user parameter stays information, since that is how sign-in and content hand-overs normally work). When there are more than three informational ones of a kind, they fold into one summary ("14 cookie values were sent to other sites (31 hosts)") listing each; every one keeps its own row and trace in Data flows. Cookie values themselves are not shown in Data flows or the report ("cookie value · 12 characters"); like the Cookies view, they stay in the sealed `cookies.json`. Summaries never assign a purpose: "The recording shows that the value was sent, not what the receiver does with it." A cookie whose name suggests a session says only that: "the recording does not show whether the receiver can use it". Values a script writes with `document.cookie` or `localStorage`/`sessionStorage.setItem` are journaled only as length and hash; to still see them leave, the page hook hands each identifier-like value to the recorder's main process, which keeps it in memory for the life of the case (like typed passwords) and looks for it, as a whole token, in every later request address, body, beacon, socket frame and decoded body to another site, from any tab. A match is journaled as `stored-value-sent` with the store, key, value length, SHA-256 prefix, the event of the write, the request and where in it, never the value; Data flows lists it with "not kept · N characters" in place of the value, as `stored-value-sent-elsewhere` ("A value a script wrote to localStorage (key "uid") on shop.example was sent to sync.adnet.test"), and draws it as a trace from the write to the requests. Sites are compared by registrable name, with shared-hosting suffixes (vercel.app, github.io, pages.dev, netlify.app, workers.dev, blogspot.com and others) treated as public, so two customers of one host are two sites.

**Typed text a script stored.** A key logger often keeps what it captured in localStorage, sessionStorage, IndexedDB or a cookie before sending it, or to send on a later visit. Each value a script writes there (6 to 65,536 characters; an IndexedDB record as its JSON) is matched, in memory, against the text of the fields on that tab (sensitive and ordinary), in the forms used for outgoing payloads (as written, encoded, a key log, backwards, nested, shifted, XOR); a write seen before the field's value arrives is matched when it does. Journaled as `typed-text-stored` with the field, the store and key, how the text was written and how much of it matched; never the value. Observation "Text typed into “Password” was written to localStorage key “kl” by a script": high for a sensitive field, notable for another field written encoded, informational for another field kept as written (a site keeping recent searches does that); tag "typed text stored". Storage values are journaled only as length and hash, so this is matched during recording only, not re-derived from a finished case.

**Addresses outside the web.** Chromium does not load ftp:, file:, smb:, search-ms:, ms-msdt:, whatsapp:, intent:, itms-services: or any other non-web address itself: it asks to hand it to the operating system. The recorder journals that request (`permission-request`, permission `openExternal`, with the full address and the decision) and denies it unless the analyst allowed that scheme for that origin, so no application opens; the redirect, navigation, frame or request that led there is journaled as well. This is how deep links show, including those a page sends only to a phone identity (Android or iPhone user agent): a WhatsApp send link with its message text, an Android `intent:` link (the observation names the Android package, the scheme it opens and the fallback page), an iOS install link. One observation per scheme: "Page tried to open search-ms: (a File Explorer search, which can show a folder on another machine) · denied". High for schemes that open Windows tools, Office commands, network shares (smb:, a file: address on another machine) or an iOS app install from outside the App Store; informational for mailto:, tel:, sms: and calls; notable for the rest (ftp:, messaging apps, app stores, wallets, unknown schemes).

**A copy the page replaced.** At a copy or cut the analyst makes, the page preload reads what was selected (in its own isolated world, text selected in a field included, never a password field) and the main process compares it with what the page wrote toward the clipboard on that tab within 1.5 s (the write itself is quarantined as always). The comparison is journaled as `clipboard-selection-compared`: the same text, the selection with text added, different text, or nothing selected, with the lengths, the selection's SHA-256 and the kind of payment address each side reads as (Ethereum-style, Bitcoin, TRON, Monero, Solana-like). The selection itself is never journaled. Observations: "Copied Ethereum-style address replaced on the clipboard by the page" (high, a clipper swapping a copied wallet address), "What was copied was replaced by the page's own text" (notable), "The page added text to what was copied" (informational); tag "copied text replaced".

**Clipboard text a page read.** When a page reads the clipboard (`navigator.clipboard.readText`, after the clipboard-read permission, or the text of a paste the analyst made, read in the page's paste handler with `clipboardData.getData`; a paste event the page dispatched itself does not count), the journal keeps only the text's length and hash (`clipboard-read-result`). The page preload hands the text to the main process, which keeps it in memory for the life of the case and looks for it in every later request address, body, socket frame and decoded body from that tab, in the forms used for typed text (as written, URL- or form-encoded, base64, character codes, or inside a payload encoded as a whole), also trimmed and JSON-escaped (a multi-line text inside a JSON body), and anywhere in the address, path included. Any destination counts, the page's own site included (marked as such). A match is the whole text (up to its first 256 characters) or at least 64 characters of it; texts under 8 characters are not watched. It is journaled as `clipboard-text-sent` with the read event, the length, a SHA-256 prefix, how many characters matched, the encoding and the destination, never the text. The request that carried it is journaled as it was sent, like every request, so the text is in that request event, in the HAR and in the SAZ; the finding itself holds only facts. When the request was journaled a moment before the read, the read is found by its hash. It is shown in Data flows as "clipboard text read by a script on <host>" with "not kept · N characters", and as the notable observation "Text a script on <host> read from the clipboard was sent to <host>". The clipboard holds whatever was last copied on the recording computer.

**Location given to a page.** When geolocation is granted, the page receives the recorder's simulated coordinates. Data flows finds both coordinates in one request or beacon (as given in their shortest form, as 4 decimals, or rounded or cut to 3; a whole number such as 48 does not match 480 or 48.5) sent by that tab after the page received them, and shows them as "location the browser gave the page on <host> (simulated: London, UK)". They are called simulated only when a simulated location with those exact figures was applied to that tab; otherwise the words say they are the position the browser reported, and custom coordinates get no city-centre remark. The observation "The location the browser gave the page on <host> was sent to <host>" is notable when a destination is another site, and always says that the presets are city centres, the same figures a network-address lookup returns, so the match shows the figures were sent, not how the page came by them.

**Data flows**: "Values seen leaving", "Read by scripts, destination not known", and **Typing and page content leaving the page** (which Also lists text typed into a field that went to another site after a click, and the words of what the analyst clicked or selected found in a request to another site within 5 s afterwards, marked "by time only"): text shown on the page found in what the page sent ("Text shown on <host> (about N of M characters, text not kept)", matched against the recorder's own DOM snapshots of the tab; see section 24, Known limits), text typed into password, code and card fields that the page sent (matched in memory at capture time; the value is never kept), typed text sent while still being typed, scripts that read the value of a password field or a card field (`autocomplete` cc-number, cc-csc or cc-exp), per call stack, counted at the 1st, 10th, 100th and 1,000th read with the value's length only; a script from another site anywhere in the call stack counts, so a read made through a framework's own getter is credited to the script that started it and the detail lists the whole stack (notable for a script from another site: "A script from <host> read the value of a password field on <host>"; "The recording shows the reads, not what the script did with the value"), scripts from other sites that asked to hear typing (`keydown`, `keyup`, `keypress`, `input`, `beforeinput` or `paste` listeners on the window, the document, a field or a form; notable when the field is a password field, otherwise informational and folded into one summary above three scripts; "The recording shows that the script asked to hear these events, not what it did with them"), requests that followed keystrokes (correlation only; informational, with the counts, when the host was already being sent requests in at least 7 of the 10 seconds before the first key and no faster while typing (at most twice that rate plus one every two seconds), or was sent fewer requests than keys while typing: a heartbeat lands within 1 s of most keys by timing alone), keys of an ordinary field that each went out alone in their own request or frame within 1.5 s of being pressed (in a query value, a body, a frame, or as the last part of the address path; each key press is cited next to the payload that carried it; a key pressed again that already went out in the run and has no request of its own is counted as typed again rather than ending the run, and the requester Chromium reported is named), the text of a field sent in pieces (consecutive runs of what was typed, each a value on its own in a separate request to one address, in order, each after its characters were typed: a key logger that buffers; at least two pieces and six characters), typed text written as character codes (`120,81,55…`), typed text in a key log (the keys a logger saw, with Shift and other key names left out and Backspace applied; the finding's encoding says "as a key log"), typed text in a key log of physical keys (code names or key numbers, compared without letter case and with shifted symbols as their keys, US layout; the encoding says "as a key log of physical keys"), typed text written backwards or base64-encoded backwards, typed text with its letters shifted (ROT13, a Caesar shift, ROT47) or XOR-encoded with a short repeating key worked out from the typed text (the encoding names the key length), typed text holding a quote, backslash or tab found in a JSON string with its escapes undone, typed text and page HTML inside a gzip- or zlib-compressed request body or sent binary socket frame (decoded by the recorder, see below), a hash of any typed value (SHA-256, SHA-1 or MD5 of the text as typed, or trimmed and lower-cased as advertising tags do with email addresses; matched at capture time, and neither the value nor the hash is written into the event), typed text that went into a Web Crypto encrypt call made by the page, and the output of that call found in what the page then sent (see section 24, Known limits), page HTML, page trees and image data in outgoing bodies and socket frames (also HTML inside a base64 or URL-encoded body, and an image uploaded as binary, recognised by its content type; when a file was chosen in a file field on that tab first, the upload is listed as information, "uploaded after a file was chosen in the page", not as page content), captures made in the page itself (a canvas of at least 200,000 pixels turned into an image by `toDataURL`, `toBlob` or `OffscreenCanvas.convertToBlob`, and the page reading its own whole HTML through `outerHTML`/`innerHTML` of `<html>` or `<body>` or `XMLSerializer`, 2 KB or more (an empty frame document is 39 bytes, so smaller reads are not captures); each with the size, the canvas dimensions and the calling script, never the image or the text, and with the uploads of at least half the capture's size that left that tab within 10 s listed as timing and size only (each upload is sized against one read or export; when they differ the words say so: "at least half as long as one of the reads", "2 KB (at least half of a 3 KB read)"); an upload whose body the recorder could not read is named as such and does not by itself raise the weight), session-recording services (Hotjar, Microsoft Clarity, FullStory, LogRocket, Smartlook, Mouseflow, Yandex Webvisor including `mc.webvisor.org`, Inspectlet including `inspectlet.io`, and others) and page-capture scripts (html2canvas, dom-to-image, rrweb…). Smaller canvases (fingerprinting draws small ones) are not listed as captures. The recorder's page hooks run as one injected script with a random name per tab (journaled as hook_script_name on main-world-hooks-scheduled; recordings before 2026-11-29 used fwr-recorder-hooks.js), so a stack a page captures, a console message or a CSP report triggered through a hooked call shows that name rather than one that says what it is. Its frames are never credited as the script that did something: a request whose only reported frame is a hook (DevTools reports the top frame, and a page call through a hooked function such as sendBeacon puts the hook there) is credited from the hook event that call raised, which records the page's own call stack: the nearest one on that tab for the same address (a relative address resolved against the page) within 3 s either side, since a hook event can be journaled just after its request. Otherwise it names no script. The recorder reads the page's HTML for its own DOM snapshots from a separate isolated world, so the page's own getters neither run nor shape what is saved, and those reads are not counted as the page's. Electron holds that isolated-world read until a page stops loading, so a page that keeps loading (a request that never ends, endless polling) is read through DevTools instead (DOM.getOuterHTML, serialised by the browser's DOM agent; no page script runs either), and so is a page whose isolated-world read does not answer within 4 s. Such a page also gets a snapshot when it is still loading 10 s after its DOM was ready (reason still-loading), since the usual load snapshot waits for loading to stop. Each snapshot records how it was read (read_via: isolated-world, or devtools-dom with the reason), and the final snapshot waits up to 12 s; one that gets no answer is journaled as dom-snapshot-unavailable with how long was waited and whether the page was still loading.

**Tabs & popups**: each tab with its timeline and first event; "Tabs and windows opened by pages" with how each was opened.

**Files & clipboard**: downloads with hashes, a "Handing files over" card, and the clipboard and file-chooser table.

**Artifacts**: screenshot gallery and file table. Each file has a **Status** from a fixed set: "In the case"; "Listed in the journal, file not in the case" (a recovered case, with a line above the table: "1 of 13 files listed in the journal are not in the case"); "Listed in the manifest, not found next to this page" (the viewer was opened away from its folder, for example from inside a .zip). Below the table, **Not captured** lists every body or screenshot the journal records as not stored, with its reason: "Response body not stored: larger than the 50 MiB limit for a stored body (N MB)", "Response body not captured: the capture policy does not keep bodies of this type", "…the browser did not return the body when the recorder asked for it", "…a PDF shown by the built-in viewer; its bytes were not read, to avoid a second request to the site", "Screenshot not captured: <reason>". Each row opens its event. HTML artifacts have **Inert preview** (a sandboxed frame with scripts off); HTML and SVG download as `.txt`.

**Capture health**: see [15](#15-capture-health). **Manifest**: schema, chain head, counts, acquisition, the raw JSON. **Exports**: links to `traffic.har`, `traffic.saz`, `netlog.json`, `events.ndjson.gz`, `manifest.json`, `seal.json` and the `.webcase.zip` ("If a link fails, the file was not produced for this case (for example NetLog in minimal mode)."). Each row says what it holds before it is passed on: HAR and SAZ "Cookie, Set-Cookie and Authorization headers as sent; request bodies, which can include text typed into forms; captured response bodies"; NetLog by the mode it was recorded in (everything mode: raw socket bytes, which can include cookies, passwords and tokens; default mode: Chromium leaves out cookies and credentials); the journal "page addresses, request headers and bodies, text typed into ordinary fields (sensitive fields only as length; cases recorded earlier also hold a hash of each state of such a field, from which a short or guessable value can be recovered), and the operating-system user name on analyst notes"; the manifest "the computer name and operating-system user name of the recording machine". The recorder's **Export files** dialog gives the same note on each file row (cookie jar, HAR, SAZ, NetLog, journal, bodies, screenshots, video).

In the rail, a tab shows its title as the page set it; when that title says nothing about where the page is (empty, "Popup", "Loading…", "Sign in", "Just a moment…" and similar) the host is shown beside it. Hosts are cut in the middle so the registrable domain stays whole (`login…secure-verify-account.example`), and the full address is in the tooltip and read to screen readers.

Pointer targets in the viewer (tabs, category chips, header buttons, section toggles, export links, radio and checkbox labels) are at least 24 by 24 CSS pixels; links inside sentences keep the line height. The divider under the video and the splitter beside the inspector stay thin to look at but take the pointer across 24 pixels (the splitter only on the inspector side, so the event list's scrollbar stays reachable). In a Windows contrast theme (forced colours), the selected row, the current tab and pressed filters are drawn with system colours (Highlight, solid and dashed borders), the focus ring uses Highlight, and the category swatches keep their colours beside their labels.

**Find a value** (header button, or Ctrl+Shift+K) searches every event, with all its recorded fields, and every response body held in the viewer, without case, for a value of three characters or more. The case is searched in chunks with a running count, so a long case stays usable; hits are grouped by event category with a count each, each hit shows its time, event type and the text around the match, and opens its event in the Timeline. "Filter the timeline to this text" applies the value as the Timeline filter. Nothing leaves the page.

### 12.3 Viewer keyboard

Ctrl+Shift+K find a value across the case · Ctrl+K search (works anywhere) · ↑/↓ move · Enter seek · Space play/pause · F full screen (Esc leaves) · ←/→ previous/next frame or screenshot · / search · Home/End · click/drag/double-click heatmap · heatmap focused: ←/→, Home/End, Page Up/Down, Enter, + / − / 0 · divider focused: ↑/↓, Home/End · Alt+click category to solo · ? help · Esc close.

The single-key shortcuts (Space, F, ←/→, /, ?) act only when no text field has focus and no Ctrl, Alt or Cmd key is held, so Ctrl+F stays the browser’s find. **Turn off single-key shortcuts** in the ? help switches them off for that viewer copy (kept in this browser only).

### 12.4 Printing

The viewer has a print stylesheet (navigation, rail, inspector, video and buttons hidden). "Print summary" on Indicators prints the indicator view.

---

## 13. The case report

`report.html` is written at sealing (and on recovery, without a seal); `report.pdf` is printed from it by a hidden, script-free, network-blocked window (A4). Every page carries "Forensic Web Recorder · case report · <case id> · sealed <time> UTC · manifest SHA-256 <first 12 characters>" and "Page X of Y", so a loose page can be tied to one sealed case. A copy for a recipient says so in the same footer, with the seal state of the case it came from. No script runs in the report. Addresses are defanged by default. It follows the system's dark mode. The cover says how addresses are written: "Addresses throughout are written defanged (hxxp, [.]) so this document can be mailed without live links. The exact addresses are in the case. Long addresses wrap; none is shortened." (or, in a copy prepared with exact addresses, that they are written as recorded and may become live links). The PDF is tagged and carries an outline of the report's sections for a PDF reader's bookmarks pane (both are Chromium options its documentation marks experimental).

**Cover**: "Case report · record of a recorded browsing session" with a link to the interactive viewer; the case id, sealed or not; the address (or blank tab) and the sites opened; the observation line and behaviour tags; the lead screenshot with click rings; a plain summary; figures (recorded, tabs, requests, hosts, analyst actions, observations); facts (Recorded, Seen by sites as, Recorded on; on a custom copy also Reference, Prepared by, Prepared for); the analyst's summary (custom copy); contents.

**Sections** (empty ones are left out):

1. **Observations**: high and notable, grouped, with times and journal event ids. When none: "No observation rule matched this session. That describes the rules, not the pages: it is not a finding that anything recorded here is safe."
2. **The session, step by step**: up to 2,000 steps, each marked analyst, page or recorder (stalls appear here). What the analyst did is told as what it was: "Analyst clicked", or "Analyst clicked a link" with the address the link goes to (kept with the click, or, in a case recorded earlier the address the click asked the tab to go to); "Analyst double-clicked"; "Analyst selected text" (how many characters and the first 300 of them, with the pointer or the keys; in a field treated as sensitive the length only); "Analyst dragged the pointer" for a drag that selected nothing (how far, from where to where); "Analyst scrolled" (with the wheel, or naming the key, from and to which position; a run of scrolling is one step); "Analyst opened the context menu" (on what, and whether an entry was chosen or it was closed); "Analyst pressed a key" or "keys" (Enter, Escape, Tab, arrows and the like anywhere, any key with Ctrl, Alt or Meta, and a key pressed at the page outside any field that no input event followed); "Analyst opened a link in a new tab" (middle button, or Ctrl, Shift or Meta held); "Analyst switched tab" only when another tab came to the front. A thing is named by the words on it, with its label when that says something else. A click or an input event that a script dispatched is the page’s step ("A script on the page made a click", "A script on the page dispatched an input event") and is not counted as the analyst’s. An address a page changes without loading a document is a step ("Address changed without a page load", once for each address; "Moved to a place in the same page" for a link to a place in it). A scroll with no wheel movement, scrolling key or pointer press in the second before it is the page’s step ("The page scrolled with no input from the analyst") when it moves 200 px or more and does not follow an address change, a tab coming to the front or a search of the page; a scroll that followed a pointer press is given to neither, since a press can be on a scroll bar or on something whose script moves the page. Cases recorded earlier do not say what came before a scroll and make no such steps. Hovering is in the journal and is not a step.
3. **From the first address to what the pages asked for**: Started at → First address opened → Arrived at, then, in the order they happened and each with its time, Page showed (wording that was displayed) · Page held (ClickFix steps found only in the markup, not on screen) · Page ran (code holding such steps, or the script a contract returned) · Page read (a smart contract, its address written whole, and how many calls) · Contract returned (an address, script source or a command line) · Page staged (a command on the clipboard), then Command names → Page delivered.
4. **What was on screen**: up to about 11 screenshots with click rings.
5. **Text the pages put on the clipboard**: with the quarantine warning, how it reads, who wrote it, length and hash, addresses in it, decoded layers.
6. **Files the pages delivered**: when, name, size, from, kept as, sha256; links found inside kept PDFs.
7. **Tabs and pages**.
8. **Indicators**: hosts contacted; named in a staged command, never contacted; column meanings; a plain list.
9. **Network**: counts by status, hosts chart, values leaving the page, names resolved over HTTPS, WebSocket and WebRTC, failed requests, scripts that acted.
10. **How this was recorded**: identity, platform, engine, mode, downloads, clipboard, permissions, bot gates, recording machine, public address; **What each source recorded**; capture issues; **What this record cannot tell you** (the manifest's limitations).
11. **Checking this record**: sealed time, journal ("N events, hash-linked; last link …"), manifest sha256, artifacts, the verify command, and "The seal is a consistency check, not a cryptographic signature…".

From the command line: `node tools/render-report.js <case> [out.html]`, or `npx electron tools/render-report.js <case> --pdf` for both.

---

## 14. Observations

Observations are rules run over the journal (`lib/case-model.js`, `deriveObservations`). When wording is found inside a frame served by another host, the title names that frame ("CAPTCHA wording in a frame from <frame host> on <page host>"), never "the page’s own document". When the same rule matches the same thing several times, it is one line with a count ("… · 5 times"), and every match stays under Evidence. Each has a weight: **high**, **notable** or **info**. Weights say how much attention a rule asks for; they are not verdicts about a site ("High and notable are how much attention a rule asks for, not a finding about a site."). Every observation links to the journal events it rests on.

**High** (examples of titles): "Live relay (AiTM) of <brand>'s real sign-in on <host>" · "Fake <provider> window drawn inside <host>" · "Device-code sign-in reached from <host>" · "Downloaded file with an executable or archive extension" · "Operating-system update screen shown by a web page on <host>" · "Staged command names <host>" · "Wallet signing or transaction request" · "<Brand> credentials entered on <host>" · passkey with an origin that does not match the page · "Command-like text written to the clipboard".

**Depends on context**: "ClickFix instructions on <host>" (high when a command was staged) · "CAPTCHA wording in the page's own document on <host>" (when that wording is the only lure wording in a document of 20,000 characters or more and nothing was staged on the clipboard, the detail says so: an article that describes such prompts reads like this, and so does a lure injected into a long page before it is clicked, so the weight is not lowered) · smart-contract read (Ethereum-style or TRON) followed by a staged command · "Page presents as <brand> but is served from <host>" · "Sign-in page on <host> loads <brand> sign-in assets" · location reads · freshly deployed files (ETag) · notifications.

**Notable**: bot or sandbox gate · TLS certificate error rejected (or accepted, when the analyst allowed the site; the recorder takes every certificate decision from Electron and answers after the event, because Electron 45 ended the process when a script request was answered inside it; test-fixtures/tls-cert-test.js) · Android app package (.apk) named in the page text under a brand title on a host outside that brand’s known domains (DHL, FedEx, UPS and USPS are among the brands; informational without a brand title) · credential-like input on plain HTTP · redirect crossed origins · names resolved over HTTPS · email address in the URL fragment · browser-update wording · Cloudflare challenge wording with no request to Cloudflare · meeting-join wording · fingerprinting probes · navigation to an IP-literal host · nearby-device request · a resource that never arrived · three or more popups within 5 s · popup without a user gesture · renderer process gone · service worker registered · repeated polling · TLS issuer of a host · WebAssembly · WebSocket on a branded page · WebTransport · cookies with attributes worth a look · credential-like values in storage · passkey ceremony · a sign-in page whose address names a brand without being one of its domains ("The address names Amazon but is not among the Amazon domains this recorder knows: www.amazonbusinessreviewgifts.com"; a brand's own sign-in and service domains it knows of, such as amazoncognito.com, adobesign.com or googlemail.com, are left out; the name must start a part of the address, so pineapple.com does not name Apple, and ordinary words count only in brand forms such as appleid, icloud or ledgerlive; the brand's own generic hosting, such as S3, is left out) · clipboard text a page read sent anywhere · the location given to a page sent to another site.

**Info**: JSON-RPC endpoint · Cloudflare challenge page shown · CORS wildcard with credentials · fix-it prompt · file downloaded · dialog opened · permission requested · `sendBeacon` · session cookies still in the jar.

**Pattern tags** shown in the viewer header, the viewer Overview ("Patterns matched") and the report cover name what matched, never what a page is. Every finding that can ask for high attention has one, and so do the notable ones about typed text, the clipboard, a lure or how code reached a page; names earned by a high-attention finding come first. Findings without a name (cookies, stored tokens, service workers, WebAssembly, polling, redirects, messages between frames, certificate errors and the like) are counted in the line and listed under Observations. The names: clipboard command (a command written to the clipboard), paste-and-run steps (ClickFix instructions on screen, in the markup or in code the page ran), contract read, address from a contract, script from a contract, command from a contract, chain data read, Cloudflare-check wording, credential-like input, entered code sent to another site, typed text encrypted and sent, typed text sent to another site, clipboard text sent, selected text sent to another site, passkey origin mismatch, outside-program link, brand name in the address, another site’s script on a password field, script over a WebSocket, names resolved over HTTPS, provider sign-in through another host, device-code sign-in, brand sign-in on another host, email address in the link, bot or sandbox gate, fingerprinting probes, executable or archive download, wallet signing request, popup burst, notification with a foreign link, sign-in window drawn in the page, CAPTCHA wording, update-screen wording, meeting-join wording, host named in a staged command, typed text sent while typing, page content sent, session-recording service.

**Lure wording** detected in page text (`lib/lure-patterns.js`): ClickFix instructions, fake CAPTCHA, fake Cloudflare, fake meeting, fake browser update, fake OS update, fake error fix, and fake browser windows (a provider's sign-in address drawn as page text on another host). Genuine challenge providers' own pages are not scanned. The clipboard classifier is measured with `tools/classifier-eval.js` (README: 100% recall on 2,742 malicious samples, 2.1% of 579 benign admin commands rated high).

---

## 15. Capture health

Every acquisition source keeps a status in a ledger (`lib/capture-health.js`). It is the only completeness claim a case makes.

**Sources**: `cdp.network`, `cdp.transport`, `cdp.console`, `cdp.page`, `netlog`, `page.preload`, `page.main-world-hooks`, `page.clipboard`, `screenshots`, `dom-snapshots`, `permissions`, `popups`, `context-menu`, `decoder.ddp`, `decoder.jsonrpc`, `downloads`, `cookies`, and one `video.<window>` per window.

**Statuses**: `pending`, `captured`, `partial`, `not-enabled`, `unsupported`, `unavailable`, `redacted`, `truncated`, `encrypted`, `dropped`. A source with anything dropped cannot be marked captured. At finish, anything still pending becomes `unavailable` ("source-never-reported-before-finish").

**Overall**: in progress (something pending), partial (something degraded), captured (all captured), otherwise limited. The viewer words these as "complete", "has gaps", "not available", "withheld", "lost", "cut short", "limited"; the report as "recorded", "recorded with gaps", "not available", "redacted by policy", "lost", "cut short".

The viewer's **Capture health** view: "K of N sources are not complete." (or "All N sources were captured."), then a table (Source, Status, Reason, Scope, Counters, History), Issues, Counters, Limitations.

Integrity and completeness are separate questions. A case can be intact (nothing changed since sealing) and incomplete (a source had gaps), and the application reports both separately.

---

## 16. Traffic exports: HAR, SAZ, NetLog

All three are written into every sealed case. They are derived views; the journal stays the authoritative record.

**`traffic.har`** (HAR 1.2, Chrome DevTools conventions)
- `http/2.0`, `http/1.1`, `h3`; failed requests have status 0 and `response._error`; `_resourceType`, `_initiator`, `_transferSize`, `_fromCache`, `_fetchedViaServiceWorker`, `serverIPAddress`; timings from resource timing with `time` equal to their sum; no URL fragments.
- Each redirect hop is its own entry, with cookies from the extra-info records on the right hop. Extra-info records that cannot be placed with certainty are not guessed: they are listed in `log._fwrUnassignedExtraInfo`.
- A response whose request was not journaled is kept, marked `requestNotJournaled`.
- WebSockets are entries with `_resourceType: "websocket"`, the handshake headers, `_webSocketMessages` (send/receive, time, opcode, payload), `_fwr_connection` and `_fwr_decoded` (DDP / JSON-RPC, each pointing at the raw frame's event id). EventSource streams get `_eventSourceMessages`.
- A binary request body (one journaled with `post_data_base64`) keeps the browser's text form in `postData.text`, with the exact bytes in `postData._bytesBase64` and `bodySize` counting those bytes (; before, `bodySize` counted the text written as UTF-8, which for such a body is more bytes than were sent).
- Opens in browser developer tools (import HAR) and HAR viewers.

**`traffic.saz`** (Fiddler Classic: File > Load Archive)
- Matches the format of real Fiddler captures: absolute-URL request lines plus a Host header; bodies as stored on the wire, with decoded bodies marked by `X-FWR-Original-*` headers and a correct Content-Length; `_m.xml` with session timers (DNS, TCP connect, HTTPS handshake) and flags (HTTPS, WebSocket, body dropped).
- A request body is written as the bytes that were sent: for a binary body the journaled exact bytes (; before, the browser's Latin-1 text form was written as UTF-8, so every byte above 127 became two). A binary body whose exact bytes were cut short in the journal is not written; the session is flagged as with any body that was not captured.
- WebSockets: handshake in `_c.txt`/`_s.txt`, frames in Fiddler's `_w.txt` message format.
- `data:` and `blob:` addresses are not network traffic and are left out. `FWR-traffic-metadata.json` lists what could not be represented and why (`unassigned_extra_info`, responses without a request).

**`netlog.json`** (Chromium NetLog; open in the NetLog viewer). Records all network traffic of the recorder process, including what the other two cannot attribute (for example SharedWorker requests). In full mode it holds socket bytes.

Re-export from a case at any time: `node tools/export-traffic.js <case> <out-folder>` (verifies the case first; refuses an output folder inside the case; writes `export-provenance.json`).

---

## 17. Integrity: journal, seal, verifier

**Journal**: every event has `event_id` (`<case>-E000001`), `event_sequence`, schema version, UTC and monotonic times, `previous_event_hash` and `event_hash` (SHA-256 of the event). The first event links to 64 zeros. The journal is fsynced at least once a second. The journal is NDJSON: one event per line, and a line ends only at a newline. U+2028 and U+2029 (line and paragraph separators, which JSON allows unescaped inside strings) are written as `\u2028` and `\u2029`, the same JSON and the same hash, so a reader that also ends lines at them (Node's `readline`, Python's `splitlines`) still sees one event per line; the verifier reads lines ending at newlines only, so a journal written before this, with the characters raw, verifies too. Fields a page or the UI tries to set that only the recorder may set are stripped and listed. Events over 256 KiB from the UI are refused and recorded as `event-too-large`.

**Seal** (`seal.json`): case id, sealed time, manifest SHA-256, journal chain head and event count, viewer and report hashes, the hashes of `manifest.json`, `case-viewer.html`, `report.html`, `report.pdf`, `profile.json` and `events.ndjson.gz`, and the note "The seal binds manifest, event chain head and the top-level case files at finish time. It is not a cryptographic signature."

#### Time-stamp of the seal

The seal says the case files have not changed since sealing. It does not prove when sealing happened: the time in it comes from this computer's clock. A time-stamp closes that gap. With **Time-stamp the seal** on, Finish sends the SHA-256 of `seal.json` to a time-stamping authority (RFC 3161), which signs "this hash existed at this time" with its own key. The signed reply is saved whole as `seal.json.tsr` beside the seal and inside the `.webcase.zip`.

- **What leaves the computer**: the 32-byte hash, a random number and nothing else. The request is made by the recorder's own process, not by the recorded browser, so it is not in the case's traffic. The manifest's `policy.seal_time_stamp` lists the addresses that were to be asked; an empty list means no request was made.
- **Which authority**: `http://timestamp.digicert.com`, then `http://timestamp.sectigo.com` if the first gives nothing usable. Plain http is normal for this service: the reply is signed, and that signature is what is checked. To use another authority, start the recorder with `FWR_SEAL_TIME_STAMP` set to its address (several may be given, separated by commas).
- **If no authority answers** within 15 seconds, the case is sealed and packaged as usual and the Finish dialog says why there is no time-stamp. One can be added later: `node tools/timestamp-case.js <case folder>` writes `seal.json.tsr` for a case sealed earlier, and `node tools/timestamp-case.js <file>` writes `<file>.tsr` for any file, for example the `.webcase.zip`. Adding `seal.json.tsr` does not disturb the seal, which cannot list a file made from itself. A time-stamp added later proves the seal existed at that later time, not at Finish.
- **What the verifier checks**: the reply is a granted time-stamp response; it covers the SHA-256 of `seal.json` as it is now; the signed attributes hold the hash of the time-stamp information; the token is bound to the signer's certificate; the signature is that certificate's; the certificate is for time-stamping and was valid at the stamped time. A failed check is an issue and the case is INVALID. The verifier also says whether the authority's certificate chain ends in a root that ships with the program; if it does not, that is a warning, since the signature can still be checked against the authority's own root. It reports how many seconds after the seal's own time the authority's time is.
- **What it does not check**: whether the authority's certificate was later revoked.
- **Without this program**: `openssl ts -verify -data seal.json -in seal.json.tsr -CAfile <the authority's root certificate>` prints `Verification: OK`, and `openssl ts -reply -in seal.json.tsr -text` shows the time and the hash.

**Verifier**: `node tools/verify-case.js <case-folder | case.webcase.zip> [--json]` checks the hash chain and sequence, every artifact's bytes against its content-addressed name and manifest hash, video tracks and frame-index order, the seal, and events journaled after sealing. It prints "integrity VALID/INVALID · sealed/UNSEALED …" and exits 1 when invalid. `valid` is package integrity; `acquisition` is per-source completeness; they are independent. The start screen's **Open an existing case…** runs the same checks.

---

## 18. Browser identity profiles

| Profile | What sites see |
|---|---|
| This machine's Chromium · no emulation (default) | The engine as it is, host locale and timezone, no User-Agent claim. `fidelity: native`. |
| Windows 11 · Edge UA emulation | Edge 140 UA, en-US, UTC |
| Windows 11 · Chrome UA emulation | Chrome 140, en-US, UTC |
| macOS · Safari-style UA emulation (Chromium engine) | Safari 18 UA, en-GB, Europe/London, 2× |
| Linux · Chrome UA emulation | en-US, UTC |
| Android · Chrome mobile emulation | Pixel 8, 412×915, 2.625×, touch |
| iPad · Safari-style UA emulation (Chromium engine) | 820×1180, 2×, touch |
| macOS 14 · Chrome UA emulation | America/Los_Angeles, 2× |
| iPhone · iOS 17 Safari-style UA emulation (Chromium engine) | 393×852, 3×, America/New_York |
| Android 14 · Samsung Internet UA emulation | SamsungBrowser 26, 412×915, 3.5×, en-GB |
| Custom profile | Your own UA, platform, locale, timezone, viewport |

An emulation profile changes the User-Agent at every layer, Accept-Language, `navigator.platform`, client hints (with a GREASE brand; none for Safari-style UAs, which also hide `navigator.userAgentData`), timezone, locale, device metrics and touch, consistently across the page, its frames and its workers. The engine, fonts, GPU and host stay what they are, so gates that compare the claim with the engine may challenge it. The case records `fidelity: emulation` and a gate observation names the profile.

---

## 19. Video

- **Source**: `capturePage()` of each recorder window: toolbar, tab strip, visible page and recorder popup windows. No desktop capture and no audio. The cursor position is sampled with each frame.
- **Rate**: 10 frames per second by default (`FWR_VIDEO_FPS`).
- **Encoding**: frames are piped to ffmpeg and encoded as constant-frame-rate WebM at the window's real pixel size. AV1 (`libaom-av1`) when the ffmpeg build has it, otherwise VP9 (`libvpx-vp9`); `FWR_VIDEO_CODEC=av1|vp9|auto` overrides.
- **Gaps**: missed slots repeat the last frame and are counted as drops; if the encoder falls behind, frames are dropped and counted. A track is marked `partial` if its longest gap exceeds 3 s, more than half the samples were lost, or it stopped abnormally.
- **Frame index**: `window-<id>.frames.json` maps every frame to media time, capture time and monotonic time, plus drops and cursor samples. The viewer uses it for nearest-frame seeking.
- **ffmpeg lookup**: the packaged app uses its bundled ffmpeg only. From source or npm: `ffmpeg-static` (downloaded at install), then `FWR_FFMPEG`, then `ffmpeg` on PATH.
- **Without ffmpeg**: the case records `video-track-unavailable` (`ffmpeg-encoder-missing`), the video source is marked unavailable, and recording continues without video.
- A tab that was never in front has full event evidence but no frames of its own; `tab-activated` events mark every switch.

---

## 20. Security boundaries

- **Pages** run in `<webview>` guests forced to the case's own browser partition (`persist:fwr-<case>`, wiped at finish and deleted at the next start), `sandbox: true`, `webSecurity: true`, no Node integration, context isolation, no insecure content.
- **Privileged calls**: every IPC channel checks that the caller is the recorder window's own page; refused calls are journaled as `ipc-call-refused` ("This call is only available to the recorder window").
- **The recorder window** cannot be navigated away from its own page (only reloading itself is allowed, which is how **New case** works); redirects and window-open are blocked there.
- **Navigation**: pages and popups may load only http, https and `about:blank`. Typed navigation additionally allows `file`.
- **TLS**: certificate errors are refused unless you allow that host for this case; client certificates are never presented; HTTP authentication is cancelled.
- **Files**: inert names ([11](#11-the-case-folder)); downloads read-only with Mark of the Web; manifest paths that try to leave the case folder are refused (`lib/safe-path.js`); viewers and reports read only files inside their case.
- **Opened packages**: size and entry limits, no path escape, a warning before opening a foreign viewer.
- **Viewer and report**: inert single files with a strict CSP; no remote content; HTML artifacts previewed only in a script-less sandboxed frame.
- **Electron fuses** (packaged build): run-as-Node off, `NODE_OPTIONS` off, inspector arguments off, load only from the asar, asar integrity check on, cookie encryption on.
- **Engine switches**: synthetic camera and microphone for every page, the automation flag hidden, and the app's own name removed from the default User-Agent.

---

## 21. Command-line tools

| Tool | Use | Output |
|---|---|---|
| `tools/verify-case.js <case \| .webcase.zip> [--json]` | Verify a case | Integrity and seal summary; exit 1 if invalid |
| `tools/timestamp-case.js <case \| file> [--tsa <address>] [--force]` | Time-stamp a sealed case or a file | `seal.json.tsr` in the case, or `<file>.tsr` |
| `tools/recover-case.js <unsealed case>` | Rebuild an unsealed case | Manifest (recovered), viewer, report, `recovery.json` |
| `tools/export-files.js <case> --out <zip> [--password P] [--cipher aes256\|zipcrypto] [--select downloads\|bodies\|all\|ids]` | Encrypted evidence zip | Zip and `.receipt.json` |
| `tools/export-traffic.js <case> <out> [--force] [--allow-unverified]` | Re-export HAR and SAZ | `traffic.har`, `traffic.saz`, `export-provenance.json` |
| `tools/export-indicators.js <case> [--format json\|csv\|stix-lite] [--out file]` | Indicators for SIEM / TI | Hosts, IPs, URLs, files, clipboard, popups, sockets, RPC, permissions, observations |
| `tools/render-viewer.js <case> [out]` | Rebuild the viewer without touching the sealed one | `<case>.case-viewer.regenerated.html` |
| `tools/render-report.js <case> [out] [--pdf]` | Rebuild the report | `<case>.report.html` (and `.pdf` under Electron) |
| `tools/describe-schema.js <case…> [--markdown]` | Field inventory per event type | Used for `docs/EVENT-SCHEMA.md` |
| `tools/classifier-eval.js <corpus.jsonl>` | Measure the clipboard classifier | Recall and false positives (prints shapes, never commands) |
| `tools/live-lure-run.js`, `tools/live-lure-batch.js` | Automated lure recordings for testing. `FWR_LURE_STEPS` (a JSON list, or the path of a file holding one) carries out a list of actions in the recorded tab with real pointer, wheel and key events, or through the recorder’s own toolbar: `click` (by text or selector; `button`, `count`, `modifiers`), `hover`, `select` (a drag across an element), `type`, `key`, `scroll`, `back`, `forward`, `reload`, `address`, `tab`, `wait`, `shot`. Each action is logged in the run’s summary (`actions`) with the time it was done, what it was done to and the address before and after, so a case can be read against what was actually done. A frame of a real bot check is never searched or clicked. `FWR_LURE_STEP_DIR` (a folder) asks for the same actions one at a time: before each step the runner writes `state-<n>.json` (address, title, the page’s text, its visible fields and things to click, each with a ref such as `f0@0` or `c3@0`, any open dialog, the result of the last step) and `shot-<n>.png`, then waits for `step-<n>.json` (`FWR_LURE_STEP_WAIT_MS`, at most `FWR_LURE_STEP_MAX` steps); a step may name its target by ref or by a point of the picture, `{"do":"dialog","accept":true}` answers a dialog, `{"do":"finish"}` ends the session, and `done.json` names the case. In the list mode a `type` step after a click whose text field did not take the focus is not carried out (the click is made once more first). In the step-by-step mode a number that could be a payment card is never typed, a field is typed into only once it has the focus, and a page still loading is waited for (15 s at most) before it is described. `FWR_LURE_DOWNLOADS=block` refuses every download. | Run results under `test-artifacts/` |
| `tools/lint.js` | Syntax check of all code | Errors per file |
| `tools/render-icon.js` | Render the app icon | `build/icon.png`, `build/icon.svg` |

The installer ships only `export-files.js` from `tools/`; the others run from a source checkout or the npm package.

---

## 22. Settings, environment variables, temp folders

**Saved settings**
- `settings.json` in the application's user-data folder: only `caseRoot` (the save location).
- In the recorder UI's local storage: the theme.
- In the viewer's local storage (per browser, never in the case): theme, time mode, video size, HTTP columns, inspector widths, "Mark reviewed" marks.

**Environment variables**

| Variable | Effect |
|---|---|
| `FWR_CASE_ROOT` | Case root (overrides the saved one; used by tests) |
| `FWR_VIDEO_FPS` | Video frame rate (default 10) |
| `FWR_VIDEO_CODEC` | `av1`, `vp9` or `auto` |
| `FWR_FFMPEG` | ffmpeg binary when not bundled |
| `FWR_LOW_MEMORY` | Force low-memory mode |
| `FWR_MAX_POPUP_WINDOWS` | Popup window cap (default 6) |
| `FWR_STALL_MS` | Stall threshold (default 4000) |
| `FWR_HTTPS_FIRST_WAIT_MS` | HTTPS-first wait (default 3000) |
| `FWR_CDP_COMMAND_TIMEOUT_MS` | DevTools command timeout (default 15000) |
| `FWR_ATTACH_HOLD_MAX_MS` | How long new targets are held paused (default 3000) |
| `FWR_VIEWER_EVENT_CAP` | Viewer event cap (default: none, every event is kept) |
| `FWR_E2E` | Test harness: quit when the last window closes |

**Temporary folders** (deleted when no longer needed): `%TEMP%\ForensicWebRecorder-video\<case>`, `%TEMP%\ForensicWebRecorder-downloads\<case>`, `fwr-review-*` for opened zips.

---

## 23. Development: scripts, tests, packaging

| Script | Purpose |
|---|---|
| `npm start` / `npm run dev` | Run the app |
| `npm run lint` | Syntax check |
| `npm test` | Unit suite (case model, decoders, security guards, report, self-test of a fixture case and its exports) |
| `npm run test:ui`, `test:viewer`, `test:browser`, `test:e2e`, `test:video`, `test:real-site` | Electron suites |
| `npm run test:all`, `test:all:xvfb` | Everything (xvfb for Linux) |
| `npm run package:win` | NSIS installer and portable exe (x64) |
| `npm run package:portable`, `package:dir`, `package:mac`, `package:linux` | Other targets (mac: dmg/zip; Linux: AppImage/deb) |

Output goes to `dist/`. Windows is the primary target; macOS and Linux builds are configured but should be verified on native machines before use. Tests write only under the system temp directory.

Other documents: `docs/USAGE.md`, `docs/EVENT-SCHEMA.md` (every event type and field), `docs/CAPTURE-COVERAGE.md` (channel matrix), `docs/ARCHITECTURE.md`, `docs/PLATFORM-SUPPORT.md`, `docs/PROTOCOL-DECODERS.md`, `SECURITY.md`, `PRIVACY.md`, `THREAT-MODEL.md`.

---

## 24. Known limits

- Not code-signed yet (SmartScreen warning on first run).
- Windows is the tested platform; macOS and Linux are not part of the test builds.
- The video records the recorder's own window at about 10 fps, without sound; hidden tabs have no frames of their own.
- Tested on one Windows 11 machine with 16 GB of RAM; not yet on a 4 GB machine.
- HTTPS content is captured where Chromium exposes it through browser instrumentation; this is not endpoint or network capture outside Chromium.
- If a response's request could not be recorded, the HAR keeps it marked `requestNotJournaled` and the SAZ metadata lists it.
- The seal is a consistency check, not a digital signature. The `.webcase.zip` is written after `seal.json`, so the seal cannot name it; its SHA-256 is shown in the Finish dialog and written beside it as `<case>.webcase.zip.sha256`.
- Without a time-stamp, the time of sealing is this computer's clock. With one, the time is the authority's, but the time-stamp covers the seal only: it says nothing about when each event before sealing happened, and revocation of the authority's certificate is not checked.
- What a page sends over a WebRTC data channel or WebTransport does not pass through the HTTP or WebSocket journal. The hook hands the first 8 KiB of each message (text, ArrayBuffer or typed array; not Blob) to the main process in memory only, at most 1,200 a minute per page, where it is matched against typed secrets, stored values and clipboard text; a match is recorded with `message_kept: false`, a note that the message is not in the case (only samples of that traffic are kept), and the most recent sent-traffic event of that data channel (by label) or WebTransport connection cited, or a note that none had been recorded yet. A WebTransport message is matched as going to the server URL the page opened, with the usual site check; a data-channel value is listed as sent to "a WebRTC peer", whose address is not in the message (the connection's ICE candidates are recorded with it).
- Typed secrets and stored values are matched in the query of http(s) and ws(s) request addresses (a WebSocket's own address too: new WebSocket(url) makes a handshake request that DevTools reports as a socket, journaled as `websocket-open`, and the event says "in the address of a WebSocket"; one socket per key counts as one key per request, and sockets opened count in the keystroke timing correlation), not in the path or host name: matching there matched ordinary paths (a four-digit code against /2024/) and would have put the value into the finding. A typed sensitive value of 8 characters or more is also found when a whole path segment or a whole host-name label of an http(s) or ws(s) address is that value (and a whole host-name label of a WebRTC STUN or TURN server a script gave to RTCPeerConnection: no HTTP request is made for such a server, so the peer-connection event, which holds the server address as the script gave it, is the evidence; the event says "in a host-name label of a WebRTC STUN server address", withholds the host and names the site; a DNS lookup of the name is shown only if the NetLog has one; an ordinary field's text found there is reported as sent while typing, under the site, counted in peer connections): as written, base64, base64url or hex in a path segment (the segment as it is, decoded, and with a file extension removed, so /b/<base64 of the value>.gif counts; an ordinary field's text of 8 characters or more is found the same way, as a whole segment only, so an image named after part of a search term is not counted); as written (without case), hex or base32 in a host label, the form used to carry data in DNS names. Only exact segments count (base64 with or without padding), so part of a segment, or a shorter value such as a four-digit code, is not matched, and a request to the page's own site is not reported (a password of "password" and a path /account/password/reset). A request seen just before the field's value reached the recorder is checked again when it does. Every typed-secret finding, whatever matched, names the address without its query and with any path or host that holds the value, or an encoding of it, withheld. The finding says "in a path segment of the address" or "in a host-name label of the address", names the origin with the path withheld or only the registrable domain (withheld entirely when that label holds the value), and cites the request, which is journaled as sent with the full address. Stored values are not matched in paths or host names, because ordinary values (user ids, version strings) often are path segments. Clipboard text (64 characters or more) is matched in the whole address, and a finding whose path holds the text names only the origin.
- Cases contain the operating-system user name (manifest host block, note author) and, in `cookies.json`, full cookie values. Treat cases as sensitive evidence.
---

How each detection works, what it does not see, and why, is in [DETECTION-NOTES.md](DETECTION-NOTES.md).
