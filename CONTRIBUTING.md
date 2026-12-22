# Contributing to Clause

Thanks for your interest in improving Clause! Because the extension uses plain ES modules with zero build step, getting started takes less than a minute.

## Project Layout

```text
clause/
├── manifest.json                 # Chrome MV3 manifest
├── assets/fonts/                 # Offline-bundled Geist & Geist Mono woff2 fonts
├── icons/                        # Toolbar & store icons (16/32/48/128px)
├── docs/
│   ├── ARCHITECTURE.md           # Deep dive on zero-idle-RAM design
│   └── screenshots/              # README previews
├── native-host/
│   ├── clause-opencode-host.mjs  # On-demand stdio Native Messaging host
│   ├── install-host.ps1          # Windows HKCU installer (no admin required)
│   ├── uninstall-host.ps1        # Windows HKCU uninstaller
│   └── run-host.cmd              # Launcher used by Chrome Native Messaging
├── src/
│   ├── background/service-worker.js
│   ├── content/detector.js       # Auto-detection, SPA observer, inline badges & quote locator
│   ├── shared/                   # Heuristic engine, ToS;DR client, cache, prompts, types
│   └── sidepanel/                # HTML, CSS, and UI controller
└── tests/                        # Unit tests & visual verification harnesses
```

## Local Setup

1. Fork and clone the repository.
2. Open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked** pointing at the repository root.
3. Make edits and click **Reload (↻)** on Clause in `chrome://extensions` (refresh open tabs when modifying `src/content/detector.js`).

## Before Opening a Pull Request

1. Keep changes focused and avoid introducing heavy dependencies or background daemons.
2. Do **not** commit `native-host/com.clause.opencode.json` (it is generated locally and ignored by `.gitignore`).
3. Verify syntax on any touched `.js`/`.mjs` files with `node --check`.
4. Add or update unit tests in `tests/run-tests.mjs` for rule changes (especially negation guards and curly-quote normalization).
5. For UI changes, check both **light** and **dark** modes at ~`390px` Side Panel width and preserve `prefers-reduced-motion` support.
6. Never add external font CDNs, tracking/analytics, or silent local model downloads.

## Reporting Bugs

Include:
- Chrome version and OS
- The URL or minimal text snippet that triggered the issue
- Expected vs. actual grade, quote, or UI behavior
- Any relevant console output from the Side Panel or Service Worker inspector
