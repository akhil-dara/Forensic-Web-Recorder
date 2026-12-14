# Third-party notices

Forensic Web Recorder is built on the following software. Each component is
the work of its own authors and is distributed under its own licence; the
licence and copyright files of every package travel with it in `node_modules`
and in packaged builds.

| Component | Used for | Licence |
|---|---|---|
| [Electron](https://www.electronjs.org/) | The application shell, the browser engine (Chromium) and Node.js | MIT; Chromium and Node.js under their own licences, listed in the `LICENSES.chromium.html` file Electron ships |
| [ffmpeg-static](https://github.com/eugeneware/ffmpeg-static) | Fetches an FFmpeg binary for window video | GPL-3.0-or-later |
| [FFmpeg](https://ffmpeg.org/) | Encodes the window video (run as a separate program) | The binary fetched by ffmpeg-static is a GPL build |
| [archiver](https://github.com/archiverjs/node-archiver) | Writing case packages | MIT |
| [adm-zip](https://github.com/cthackers/adm-zip) | Reading case packages | MIT |

The packages these depend on are under the MIT licence (52 packages), the ISC
licence (9), Apache-2.0 (3: caseless, crc-32, readdir-glob) and BSD licences
(2: ieee754, parse-cache-control).

Development and packaging only, not shipped in the application:
[electron-builder](https://www.electron.build/) (MIT),
[@electron/fuses](https://github.com/electron/fuses) (MIT) and
[ws](https://github.com/websockets/ws) (MIT).

## FFmpeg in distributed builds

Window video is encoded by an FFmpeg binary that the application starts as a
separate program; it is not linked into the application. The binary that
`ffmpeg-static` fetches is built under the GPL. Anyone who distributes a build
that includes that binary takes on the GPL's obligations for it, including
offering its corresponding source. A build can instead use an LGPL build of
FFmpeg (named in `FWR_FFMPEG`), or no FFmpeg at all, in which case cases are
recorded without video and say so.

## Formats implemented from their specifications

The LZ-string, LZ-UTF8, Snappy, gzip-member, Meteor DDP, DNS-over-HTTPS and
JSON-RPC readers in `app/` and `lib/protocol-decoders/` are this project's own
code, written from the published descriptions of those formats.
