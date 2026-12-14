# Research notes and design basis

## Sources

| Source | Relevance |
|---|---|
| [Chrome DevTools Protocol](https://chromedevtools.github.io/devtools-protocol/) | Chromium instrumentation domains and events |
| [Chromium NetLog](https://www.chromium.org/developers/design-documents/network-stack/netlog/) | Browser network-stack logging and sensitive/raw capture considerations |
| [Chromium network details](https://www.chromium.org/for-testers/providing-network-details/) | NetLog capture workflow |
| [Playwright Pages](https://playwright.dev/docs/pages) | Tabs, popups, pages, and opener relationships |
| [Playwright Network](https://playwright.dev/docs/network) | Browser traffic and WebSocket inspection; service-worker caveat |
| [Electron webContents](https://electronjs.org/docs/latest/api/web-contents) | Navigation, popup, and Chromium content control |
| [Electron session](https://electronjs.org/docs/latest/api/session) | Downloads, permissions, USB/HID/serial and session controls |
| [MDN getUserMedia](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia) | Camera/microphone permissions and privacy constraints |
| [Chrome Local Network Access](https://developer.chrome.com/blog/local-network-access) | Local/loopback request permissions and rollout limitations |
| [Local Network Access specification](https://wicg.github.io/local-network-access/) | Public/local/loopback address-space model |
| [NIST Evidence Management](https://www.nist.gov/forensic-science/interdisciplinary-topics/evidence-management) | Evidence preservation and custody principles |

## Findings applied to the prototype

The recorder treats CDP events, page-preload events, Electron session events, and case artifacts as one correlated timeline. It records stable case, tab, frame, document, request, connection, and artifact IDs wherever the browser exposes them.

Playwright's official documentation verifies that a page can represent a tab or popup, that a browser context can contain multiple pages, and that popup events retain the opener relationship. The same documentation verifies WebSocket frame inspection and warns that Service Workers can make page-level network interception appear incomplete. The prototype therefore logs page/popup relationships and preserves a browser-only limitation statement.

Electron Session documentation verifies download events with DownloadItem and WebContents and exposes session-level hooks for permissions and device-selection surfaces. The prototype records permission checks and requests and denies device selection by default. Production should extend this to a richer capability ledger and explicit investigator policy.

Chromium Local Network Access documentation describes public-to-local and public-to-loopback requests, but also documents rollout gaps for WebSockets, WebTransport, and WebRTC in early implementations. The prototype classifies observed remote IPs as public, local, loopback, or unknown and does not infer a permission prompt merely from the network destination.

MDN documents that getUserMedia requires permission and secure context rules and that media constraints and errors can be fingerprinting surfaces. The recorder should preserve request metadata and outcomes but should not record raw microphone or camera content by default.

The public project should preserve raw artifacts and hashes, avoid real customer evidence, use synthetic test pages, and maintain clear limitations. The case format should remain independent of any single vendor or cloud retention policy.
