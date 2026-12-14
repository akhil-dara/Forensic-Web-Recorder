# Forensic Web Recorder

A desktop application for SOC and incident-response analysts that records a
browsing session as evidence. Open a suspicious link, browse it as a visitor
would, press **Finish**, and the session is sealed into a portable case: a
hash-linked event journal, every response body and download by content hash,
continuous video of the recorder window, traffic exports for other tools, a
readable report and an offline viewer.

It stays at the browser boundary. It does not run downloaded files, inspect
the host or act as a malware sandbox; it records what the browser saw, says
where each fact came from, and says what it could not see.

![Case viewer overview: the address recorded, the session's figures, the observations and the seal](docs/screenshots/viewer-overview.png)

## Why this tool exists

The pages an analyst is asked to look at are the ones least likely to show
the same thing twice.

- **They change between visits.** Phishing kits and ClickFix lures check the
  visitor before they show anything, rotate their next stage, and read the
  address of that stage from a smart contract that can be changed at any time.
  A screenshot taken afterwards, or a second visit with a different tool, often
  shows nothing.
- **What matters is not on screen.** A fake check that puts a command on the
  clipboard, a script that sends every key of a password field to another
  site, a session recorder that uploads the page's HTML: none of it is visible,
  and most of it is compressed, encoded or encrypted before it leaves.
- **Evidence has to be checked by someone else.** A case is handed to a
  manager, a legal team or another analyst, who needs to know what was
  recorded, what was derived from it, and that nothing changed since.

## What it does

- **Records the session as evidence.** Requests, redirects, responses and
  their bodies, WebSocket and EventSource frames, console output, dialogs,
  frames and workers come from the Chrome DevTools Protocol and are keyed to
  the tab, window and target they belong to. Tabs, popups and windows keep
  their opener and the analyst action that preceded them. Downloads are kept
  by hash and never opened.
- **Seals it.** Every event is appended to a hash-linked NDJSON journal. At
  Finish the case is sealed (manifest, journal head and every case file by
  SHA-256) and packaged as a `.webcase.zip`. An independent verifier checks the
  journal chain, the artifacts and the seal; a per-source capture-health
  ledger says which sources were captured, partial or unavailable, which is
  the only completeness claim a case makes.
- **Can prove when.** With "Time-stamp the seal" on (it is off by default), a
  public time-stamping authority (RFC 3161) signs the seal's SHA-256 at Finish,
  kept as `seal.json.tsr`. Only the hash leaves the computer. The verifier
  checks it, and so does `openssl ts -verify` without the recorder.
- **Quarantines the clipboard.** What a page writes to the clipboard is
  journaled with a hash and a classification but never reaches the host
  clipboard, so a staged command cannot be pasted by accident. Each staged
  command is rated by the signals behind it (fetch-and-run, fileless
  primitives, obfuscation, cache smuggling, decoy file paths).
- **Follows what a page does with what was typed.** Text typed into a field,
  including fields whose values are not kept, is matched in what the page
  sends: in addresses, bodies, socket frames, beacons and DNS hints; as
  written or URL-, base64-, hex- or JSON-encoded; reversed; compressed with
  gzip, zlib, raw deflate, Snappy, LZ-string or LZ-UTF8; hashed; or encrypted
  through Web Crypto and the common page-script libraries before it left.
- **Notices a page sending itself.** Session-recording uploads, page HTML,
  the text a page shows and pictures of the page are recognised in outgoing
  traffic, with the service named where its format or host shows it.
- **Reads lures for what they are.** ClickFix and fake-check wording,
  EtherHiding contract reads and what they returned, brand sign-in pages on
  other hosts, kits that refuse the visit, bot checks that held it, and
  downloaded or served scripts read as text for what they fetch and run.
  Findings are worded as observations with the events behind them, not as
  verdicts.
- **Shows the case offline.** A single-file viewer with a timeline heatmap,
  video synchronised to every event, an HTTP workbench, sockets, scripts,
  data flows, indicators with CSV and JSON export, and a printable report.
  Addresses are defanged in the report.
- **Exports for other tools.** Every sealed case holds `traffic.har`
  (HAR 1.2 with sockets), `traffic.saz` (Fiddler), `netlog.json` (Chromium
  NetLog) and the journal itself.

## Screenshots

| Recorder | Viewer |
|---|---|
| ![Case intake](docs/screenshots/recorder-start.png) | ![Case overview](docs/screenshots/viewer-overview.png) |
| ![Recording with the live evidence feed](docs/screenshots/recorder-session.png) | ![Timeline with synchronised video and heatmap](docs/screenshots/viewer-timeline.png) |
| ![Sealed case summary](docs/screenshots/recorder-sealed.png) | ![Indicators](docs/screenshots/viewer-indicators.png) |
| | ![Event inspector with relations](docs/screenshots/viewer-inspector.png) |

## Documentation

- [Application guide](docs/APPLICATION-GUIDE.md): every screen, what is
  recorded and how, the case folder, the viewer, the report, the verifier and
  the known limits.
- [Usage](docs/USAGE.md): a short walk through a first case.
- [Capture coverage](docs/CAPTURE-COVERAGE.md): each source of evidence, how
  it is captured and how a gap is stated.
- [Detection notes](docs/DETECTION-NOTES.md): what each detection looks for,
  what it leaves out, and why.
- [Event schema](docs/EVENT-SCHEMA.md) and
  [protocol decoders](docs/PROTOCOL-DECODERS.md): the journal's records.
- [Architecture](docs/ARCHITECTURE.md) and
  [platform support](docs/PLATFORM-SUPPORT.md).
- [Threat model](THREAT-MODEL.md), [privacy](PRIVACY.md) and
  [security policy](SECURITY.md).

## Where to run it

A case keeps what a site sent: pages, scripts and downloads. Recording a
malicious site therefore writes malicious content to disk, and security
software may stop the recorder or quarantine case files. Run it in a virtual
machine kept for investigations, or put the program folder and the case folder
on your security software's allowed list.

Cases can hold credentials, cookies and personal data. Treat a `.webcase.zip`
as sensitive evidence and keep it in a controlled repository.

## Running from source

```
npm install
npm start
```

Requires Node.js 20 or later. On first use the start screen asks where to save
cases; the application does not upload cases anywhere.

Window video needs ffmpeg: the `ffmpeg-static` dependency fetches it at install
time. When that was skipped, the recorder uses the binary named in
`FWR_FFMPEG` or an `ffmpeg` on `PATH`, and otherwise records without video and
says so in the case.

To run the tests:

```
npm run lint
npm test            # unit tests, a fixture case, the viewer and the verifier
npm run test:all    # every test, including the recorder against local pages
```

Automated runs write only under the system temporary folder.

### Building installers

```
npm run package:win
npm run package:mac
npm run package:linux
```

Windows is the tested platform. The builds are not code-signed, so Windows
SmartScreen may warn on first run.

## Built on

- Browser engine and application shell: [Electron](https://www.electronjs.org/)
  (Chromium and Node.js)
- Window video: [FFmpeg](https://ffmpeg.org/), through
  [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static)
- Case packages: [archiver](https://github.com/archiverjs/node-archiver) and
  [adm-zip](https://github.com/cthackers/adm-zip)

Everything above that is this project's own: the journal and seal, the
verifier, capture health, the page instrumentation, the clipboard quarantine,
the payload decoders and matchers, the case model and its observations, the
viewer and the report. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) for
every component and its licence.

## License

Copyright (C) 2026 Akhil Dara. Released under the [GNU Affero General Public License v3.0](LICENSE) (AGPL-3.0-only): anyone may use, study, change and share it, and anyone who offers a changed version to others, including over a network, must share their changes under the same licence.
© 2026 Akhil Dara.
