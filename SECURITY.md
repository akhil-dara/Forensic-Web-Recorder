# Security

## Reporting

Report vulnerabilities privately to the repository owner (GitHub security advisory or direct message) before public disclosure. Include the case package only if it contains no sensitive evidence.

## Boundaries the recorder enforces

- **Pages never reach Node or the main process.** Webviews run with `contextIsolation`, no `nodeIntegration`, a fixed page preload that only forwards events to the recorder UI renderer, and a deny-by-default permission/device/display-media policy. The main process validates every renderer-supplied identifier against its registry; renderer input cannot pick IPC channels, file paths or shell commands. Context-menu commands come from a closed allowlist.
- **Popups are routed, never opened natively.** `setWindowOpenHandler` denies every native window and the recorder materialises its own tab or window, preserving opener, disposition, referrer and POST body status.
- **Downloads land in collision-safe temporary paths** under the application temp folder, are hashed and imported as content-addressed artifacts, and are never executed.
- **The offline viewer is inert**: a strict CSP (`default-src 'none'`), no remote loads, captured URLs rendered as text, HTML evidence previewed only inside a sandboxed frame without scripts and only on explicit request.
- **Journals are hash-linked and fsynced**; sealing writes `seal.json` binding the manifest and chain head. The verifier distinguishes integrity from completeness. The seal is not a cryptographic signature; add your organisation's signing step on the `.webcase.zip` for custody.

## What the recorder does not protect against

- A compromised capture host. The recorder is not a VM boundary (see `THREAT-MODEL.md`); run hostile-site investigations on an isolated, disposable machine.
- Secrets inside evidence. Cases contain cookies, credentials, bodies, clipboard hashes and files. Treat every case folder and package as sensitive; retain clipboard plaintext only when policy allows it.
- Tampering by the analyst before sealing. The journal detects modification after capture; it cannot prove what was not recorded.

## Simulated identities and devices

- The passkey virtual authenticator is created per case inside the recorder's DevTools session. Credentials it mints are bound to the case and belong to no person; their private keys stay in the recorder process memory and are never written to the journal or any artifact. A page that completes a passkey flow against it has obtained nothing usable elsewhere.
- Simulated nearby devices are JavaScript objects in the page's main world; no Bluetooth, USB, HID, serial or NFC stack on the host is ever opened. Camera and microphone are Chromium's synthetic test streams.
- Notification content is journaled verbatim because it is attacker-controlled evidence; treat case files as sensitive accordingly.

## Evidence export

The encrypted export (`lib/encrypted-zip.js`) implements WinZip AES-256 (PBKDF2-HMAC-SHA1 with 1000 rounds, AES-CTR, HMAC-SHA1 authentication code) and legacy ZipCrypto. The AES variant authenticates the ciphertext, so a truncated or modified member is detected on extraction; ZipCrypto relies on the CRC and is not a confidentiality control against a determined adversary — it exists because the "infected" convention still expects it. The receipt written beside the zip contains hashes only; the password is never written to disk or to the journal by the recorder. Exporting never modifies the case.

