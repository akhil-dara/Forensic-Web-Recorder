# Brand assets

The mark is authored SVG: a ruled notebook page with its red margin rule and the blue seal dot. It is inlined in the recorder header (`ui/index.html`) and the case viewer header (`lib/viewer/viewer.js`, `LOGO_SVG`) so both stay offline, and themed through the `--logo-page`, `--text`, `--margin` and `--accent` tokens.

The packaging icon `build/icon.png` (1024 px) and `build/icon.svg` are rendered from the same mark by `npx electron tools/render-icon.js`; electron-builder picks up `build/icon.png`.

