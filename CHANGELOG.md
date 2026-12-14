# Changelog

Notable changes in each release.

## 0.3.0

The first release with downloads, and a seal that can prove when it was made.

- **An independent time-stamp for the seal**: with "Time-stamp the seal" on, Finish sends the SHA-256 of `seal.json`, and nothing else, to a public time-stamping authority (RFC 3161) and keeps the signed reply as `seal.json.tsr` in the case and its package. It is off by default; with it off the recorder makes no request of its own.
- **The verifier checks the time-stamp** against the seal and lists each check it made. The same file can be checked without the recorder, with `openssl ts -verify`.
- **A case sealed earlier can be time-stamped later**, and so can any file such as a case package, with `tools/timestamp-case.js`.
- **If no authority answers**, the case is sealed as before and Finish says why it has no time-stamp.
- **Third-party cookies** are judged by the top-level site at the moment the cookie was set, so a tab that ends on a tracker's own site no longer makes its cookie first-party.
- **Reduced motion** no longer leaves parts of the window at their old size.

### Downloads

- `Forensic-Web-Recorder-Setup-0.3.0.exe`: the Windows installer, for your own account.
- `Forensic-Web-Recorder-Portable-0.3.0.exe`: Windows, one file, nothing installed.
- The `.dmg` and the `-mac-` `.zip`: macOS on Apple silicon.
- The `.AppImage` and the `.deb`: Linux on x64.
- `SHA256SUMS.txt`: the checksum of each file.

The programs are not code-signed yet. Windows SmartScreen may ask before the
first run, and macOS will refuse a first double-click: right-click the app and
choose Open.

## 0.2.1

The first public version of the source.

### Recording

- Chrome DevTools Protocol capture of requests, responses and bodies,
  WebSocket, EventSource and WebTransport traffic, console output, dialogs,
  frames and workers, each keyed to its tab, window and target.
- Continuous video of the recorder window with a frame index, so every event
  opens at its nearest frame.
- Downloads kept by hash and never opened; downloaded and served scripts read
  as text for what they fetch and run.
- A clipboard quarantine: what a page writes is journaled and classified and
  never reaches the host clipboard.
- Browser identity profiles, from this machine's own Chromium to emulated
  desktop and mobile browsers, recorded in the case as what they are.
- Finish packages the viewer, the report and the seal from the bytes that were
  sealed, and says when a folder copy differs.

### Detection

- Typed text followed into what a page sends, through common encodings,
  compression formats, hashing and page-side encryption, including fields
  whose values are not kept.
- Session-recording uploads, page HTML, page text and pictures of the page
  recognised in outgoing traffic.
- ClickFix and fake-check wording, EtherHiding contract reads and what they
  returned, brand sign-in pages on other hosts in several languages, and
  addresses shaped to carry data.
- Bot checks, kits that refuse a visit, and sites that were never reached,
  stated as such rather than as an empty case.

### Evidence

- A hash-linked journal, a seal over every case file, an independent verifier
  that names any file it could not read and points to the package copy, and a
  per-source capture-health ledger.
- An offline single-file viewer, a printable report with defanged addresses,
  and HAR, SAZ and NetLog exports.
