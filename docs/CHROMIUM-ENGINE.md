# Native Chromium acquisition plan

## Decision

The highest-fidelity product should use a maintained **Electron fork with a small, documented Chromium patch set**, not a stock Chromium executable bolted beside this UI. Electron is the browser shell this application already uses; an independent Chrome executable would require replacing its tab/window/control plane. Keep patches in Chromium's network service and browser-process event paths, with a narrow versioned IPC bridge into the recorder.

Do not make a fork the first and only acquisition layer. The current app now combines CDP, Chromium NetLog in `everything` mode for Full Forensic cases, and a durable event journal. NetLog's documented `everything` mode records all bytes transferred on sockets; CDP adds browser-level attribution and decoded body capture when available. NetLog is supplemental transport evidence, not a promise of universally decrypted application payloads. [Electron NetLog API](https://www.electronjs.org/docs/latest/api/net-log), [Chromium NetLog design](https://www.chromium.org/developers/design-documents/network-stack/netlog/)

## What the native patch should add

1. **Stable provenance**: one session, target, tab, frame, document, worker, request, and connection identity carried from browser creation through network completion.
2. **A non-invasive body tee**: observe request bytes before transport encoding and response bytes after TLS/content decoding, without pausing, replaying, or modifying the website's request. Record both decoded and wire sizes and hashes where available.
3. **Uploads**: file chooser selections, selected file identity/path disclosure policy, size/hash, multipart boundaries, and exact transmitted byte stream. Distinguish a selected file from bytes actually sent.
4. **All browser targets**: service/shared/dedicated workers, service-worker cache paths, speculative loads, downloads, WebSocket messages, WebTransport streams/datagrams, HTTP/2, HTTP/3/QUIC, and browser-managed redirects.
5. **Sequenced event bridge**: source monotonic clock, per-source sequence number, queue depth, byte count, and explicit dropped-event/backpressure markers. Never silently block a page indefinitely to preserve capture.
6. **Compositor capture**: timestamped browser-window frames and event-linked keyframes, with multi-display/audio capture treated as separately consented OS capture.
7. **Coverage ledger**: each source declares available/unavailable/disabled/redacted/dropped and why, with counters that the verifier can reconcile.

The patch must not claim visibility into application-layer encryption implemented by page JavaScript, private keys it does not own, endpoint processes after the browser action, or traffic that bypasses the recorder process.

## Build and release model

- Pin the upstream Electron tag, Chromium revision, DEPS graph, GN args, compiler/toolchain, and patch commit for every release.
- Build on native Windows, macOS, and Linux CI runners; publish build provenance, SBOM, patch diff, hashes, signatures, and a reproducible validation report.
- Rebase and ship Chromium security updates promptly. Treat upstream merges and downstream patch review as permanent product work, not a one-time build.
- Maintain the stock-Electron mode as a development and fallback adapter. Case schema and viewer must not depend on Electron internals.
- Gate releases on protocol fixtures for redirects, HTTP/1.1, HTTP/2, HTTP/3, cache/service-worker, large/binary bodies, multipart uploads, file uploads, downloads, WebSocket, WebTransport, worker targets, crashes, disk full, and collector backpressure.

Chromium's official macOS build guide requires an APFS volume but does not publish a numeric disk-space minimum. It notes that the optional shared Git cache is about 30 GB; that is not the total checkout-plus-build requirement. Chromium's Linux guide separately specifies 100 GB free (including an approximate 50–80 GB build allocation), which should not be treated as the macOS requirement. For planning only, reserve roughly 200–300 GB free for an Apple Silicon checkout, build output, and working headroom, then measure the actual pinned Electron/Chromium configuration before provisioning CI. This is an engineering estimate, not an upstream macOS minimum. This workstation currently has about 17 GiB free, insufficient for that plan. [Chromium macOS build instructions](https://chromium.googlesource.com/chromium/src/+/main/docs/mac_build_instructions.md), [Chromium Linux build instructions](https://chromium.googlesource.com/chromium/src/+/main/docs/linux/build_instructions.md), [Electron custom build instructions](https://www.electronjs.org/docs/latest/development/build-instructions-gn)

## Acceptance criteria before calling capture comprehensive

- For controlled fixtures, every request and response byte count reconciles with browser instrumentation or a named reason explains the gap.
- Payload hashes match bytes captured at the declared layer; decoded and transport representations are clearly labeled.
- The same run has stable cross-links among request, frame/document, interaction, video frame, and artifact IDs.
- Deliberate disk exhaustion, renderer crash, worker termination, and collector slowdown produce a verifiable partial case with explicit loss records.
- Each release's Fiddler SAZ, HAR, and NetLog exports import/parse in the supported downstream tools, while the native case remains authoritative.

## Current implementation in this repo

Full Forensic mode enables Electron NetLog `everything`, CDP worker/service-worker target auto-attachment, all CDP-visible response bodies up to the declared per-resource limit, hashed event journaling, and a portable HTML viewer with approximate event-to-video-sample seeking. The CDP/NetLog combination still needs adversarial fixture validation. SAZ interoperability and exact byte-completeness are not yet certified. This is the bridge toward the native patch, not its substitute.
