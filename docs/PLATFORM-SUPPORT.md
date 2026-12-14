# Platform support and fidelity

This table states what is tested, what works with limitations, and what is emulation. Native CI
runs (`.github/workflows/platform-smoke.yml`) are the evidence for a platform being called *tested*;
a platform without a green native run is *expected to work* at best.

| Target | Status | Visual recording | Notes |
|---|---|---|---|
| Linux x86-64 (X11 / Xvfb) | Tested in CI and in this repository's development runs | Sampled application-window video via `BrowserWindow.capturePage()` at the configured cadence (default 10 fps), one track per recorder window | `desktopCapturer` cannot enumerate individual windows without a compositor/portal, so the sampled source is the only one used. PipeWire/Wayland portals are not used. |
| Windows 10/11 x64 | Native CI matrix; needs a green run before being described as tested | Sampled application-window video | Installer: NSIS/zip via electron-builder. Paths are handled with `path` APIs; case folders default to `%USERPROFILE%\Documents\ForensicWebRecorder\cases`. |
| macOS 13+ (arm64/x64) | Native CI matrix; needs a green run before being described as tested | Sampled application-window video | No Screen Recording permission is required because the recorder captures its own window through Chromium, not the display. |
| Android / iPadOS / iOS profiles | Emulation only | n/a | User-Agent, UA-CH, locale, timezone, viewport and touch emulation on a Chromium/Electron desktop engine. The manifest records `profile.fidelity = "emulation"` and the real `runtime` (Electron, Chromium, host OS, architecture). |

## Capture capabilities by platform

| Capability | Linux | Windows | macOS |
|---|---|---|---|
| CDP network/console/page/transport instrumentation | yes | yes | yes |
| Chromium NetLog (`everything` in Full mode) | yes | yes | yes |
| Application-window video (sampled, VP9/WebM) | yes | yes | yes |
| Separate video track per recorder-managed popup window | yes | yes | yes |
| Context menus from `WebContents` `context-menu` (mouse and keyboard) | yes (mouse and Shift+F10 verified under Xvfb) | expected | expected |
| Deny-by-default permissions, device choosers, display-media | yes | yes | yes |
| Simulated geolocation (DevTools emulation per page/iframe) and synthetic camera/microphone (`--use-fake-device-for-media-stream`; host sensors never exposed) | yes | yes | yes |
| Clipboard plaintext retention | policy-controlled, off by default | same | same |
| Whole-desktop capture | never | never | never |
| Audio | never | never | never |

## Known limitations that are reported, not hidden

- Video is *sampled* at the target cadence from the recorder window. Missed slots repeat the previous frame and are counted (`dropped_frames`, `repeated` counter) so the track is reported as `partial`.
- Event-to-frame seeks in the viewer resolve to the nearest indexed frame and show the delta; exact alignment is never claimed.
- Hidden tabs keep their full event stream but are not visually simultaneous in the window video.
- Viewport emulation renders the page at the profile size inside the webview; the recorded window shows what the analyst saw.
- `permission-check` events are coalesced per tab/origin/permission; repeat counts are journaled in `permission-check-summary` at finish.

## Running the suites

```bash
npm run lint
npm test                      # unit tests, fixture case, verifier, corruption detection
npm run test:ui               # recorder UI with a mocked bridge
npm run test:video:integration
npm run test:e2e              # full application against the local fixture server
npm run test:all:xvfb         # Linux: everything under a virtual display
```

All automated runs write under the system temporary directory (`FWR_CASE_ROOT`), never under the analyst's Documents folder.

Packaged builds are smoke-tested end to end: `FWR_SMOKE_RECORD_MS=4000 <packaged binary>` starts a blank case through the real UI, records, finishes, verifies the sealed case (including the ffmpeg binary resolved from `app.asar.unpacked`) and exits 0 only if it is valid and sealed. `FWR_SMOKE_QUIT_MS` reports runtime facts without recording.

## Browser profiles (User-Agent and environment emulation)

The engine is always Chromium (Electron); a profile changes what the page *observes*, not the rendering engine. Each profile sets the User-Agent string, `navigator.platform`, Accept-Language/locale, timezone, viewport (width, height, device scale factor, mobile layout, touch points) and, for Chromium-family UAs, User-Agent Client Hints (`Sec-CH-UA*` headers and `navigator.userAgentData`, including brand, full version list, platform, mobile, model for Android). For Safari-style profiles (macOS Safari, iPhone, iPad) no client hints are sent and `navigator.userAgentData` is hidden, because Safari has neither.

| Profile | UA family | Platform facts | Client hints |
|---|---|---|---|
| Windows 11 · Edge | Chromium 140 / Edge | Win32, 1440×900 @1x | Chromium + Microsoft Edge brands |
| Windows 11 · Chrome | Chromium 140 / Chrome | Win32 | Chromium + Google Chrome |
| macOS 14 · Chrome | Chromium 140 / Chrome | MacIntel, @2x | Chromium + Google Chrome |
| macOS · Safari-style | WebKit 605 / Safari 18 | MacIntel, @2x | none (hidden) |
| Linux · Chrome | Chromium 140 / Chrome | Linux x86_64 | Chromium + Google Chrome |
| Android 14 · Chrome (Pixel 8) | Chromium 140 / Chrome Mobile | Linux armv8l, 412×915 @2.625x, touch | mobile=?1, model Pixel 8 |
| Android 14 · Samsung Internet | Chromium 122 / SamsungBrowser 26 | Linux armv8l, 412×915 @3.5x, touch | Chromium + Samsung Internet, model SM-S928B |
| iPhone · iOS 17 Safari-style | WebKit 605 / Safari 17.6 Mobile | iPhone, 393×852 @3x, touch | none (hidden) |
| iPad · iPadOS 17 Safari-style | WebKit 605 / Safari | MacIntel (as iPadOS reports), 820×1180 @2x, touch | none (hidden) |
| Custom | as entered | as entered | derived from the UA |

Known tells that remain (documented, not hidden): WebGL renderer strings, font lists, Chromium-only APIs (`chrome` object), CSS feature support and JavaScript engine behaviour are Chromium's. A page that fingerprints the engine rather than the UA can distinguish the recorder from a real Safari; the journal records what the page asked for (`environment-snapshot`, `user-agent-high-entropy`) so such probing is itself evidence.

