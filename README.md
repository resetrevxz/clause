<p align="center">
  <img src="icons/icon128.png" width="76" height="76" alt="Clause logo" />
</p>

<h1 align="center">Clause</h1>

<p align="center">
  <strong>A Chrome extension that reads the fine print for you — with zero idle RAM.</strong><br />
  Terms of Service, Privacy Policies, Cookie Policies, and signup consent modals distilled into clear grades, 3-line verdicts, and verbatim in-page quote highlighting.
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg" /></a>
  <img alt="Manifest V3" src="https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4.svg" />
  <img alt="Idle RAM: ~0 MB" src="https://img.shields.io/badge/idle%20RAM-~0%20MB-2ea44f.svg" />
  <img alt="No local model downloads" src="https://img.shields.io/badge/disk%20bloat-0%20MB%20weights-6e7781.svg" />
</p>

---

<p align="center">
  <img src="docs/screenshots/sidepanel-overview.png" width="880" alt="Clause Side Panel in light mode, dark mode, and policy-specific Ask view" />
</p>

<p align="center">
  <img src="docs/screenshots/signup-radar-bluesky.png" width="880" alt="Clause detecting signup consent links on Bluesky's Create Account modal with inline grade badges and a side review card" />
</p>

## Why Clause?

Nobody reads a 12,000-word Terms of Service just to create an account. Running a local LLM daemon eats gigabytes of RAM, and Chrome's built-in AI downloads gigabytes of weights onto disk.

**Clause** stays out of your way until you actually need it:

- **~0 MB idle RAM** — Manifest V3 service worker suspends when idle; no background server or always-on model.
- **Zero disk bloat** — No Gemini Nano / local model downloads. Ever.
- **Instant first read (<100 ms)** — Offline deterministic rule engine + live [ToS;DR](https://tosdr.org) lookup.
- **Optional free AI deep read** — On-demand Chrome Native Messaging bridge that spawns your local `opencode` CLI *only* while scanning and exits immediately after.
- **Works in modern SPAs** — Detects dynamically mounted signup modals (e.g., Bluesky, React Native Web apps) and places live **`§ D`** / **`§ C`** badges right next to policy links.
- **Instant policy switching** — Prefetches sibling policies (`Terms`, `Privacy`, `Cookies`) in parallel so switching tabs is instantaneous.

## Features

| Feature | What it does |
| :--- | :--- |
| **Grade & Risk Score** | `A`–`F` grade ring, `0–100` concern score, and a 3-line plain-English **Bottom Line** (`×` / `!` / `✓`). |
| **6-Axis Breakdown** | Privacy & Data, AI Training, Legal & Disputes, Billing & Auto-Renew, Content Ownership, and Account Control. Click any axis to filter. |
| **Concise Clause Cards** | Plain-English titles and tight `<=12`-word explanations. Expand any card for the verbatim quote, **Locate on page**, or **Copy quote**. |
| **Click-to-Locate Quotes** | Jumps the active tab directly to the exact sentence and highlights it inline. |
| **Signup-Form Radar** | Detects *"I agree to Terms / Privacy Policy"* links on signup, checkout, and modal flows with inline badges and a side hover card. |
| **Dynamic Ask Tab** | Generates 4 policy-specific questions based on the site name and clauses actually found (e.g., AI training opt-out, arbitration window, deletion rights). |
| **Recent Scans & Snooze** | Cached locally in `chrome.storage.local` by normalized URL + content hash; snooze any domain in one click. |
| **BYOK Free Cloud Presets** | Optional 1-click presets in Settings for **Groq**, **Gemini Free**, or **OpenRouter** (OpenAI-compatible API). |
| **Keyboard Shortcuts** | `1`–`4` tabs · `/` search clauses · `C` compact/quotes toggle · `R` re-scan · `Esc` close sheet. |
| **Bundled Fonts & Themes** | Offline-bundled **Geist** & **Geist Mono** with light/dark theme support and zero external font requests. |

## How It Works (0 MB Idle RAM)

```mermaid
flowchart LR
    A["Webpage / Signup Modal"] --> B["Content Script (detector.js)"]
    B --> C["MV3 Service Worker (sleeps when idle)"]
    C --> D["Layer 1: Instant Rules + ToS;DR API (<100ms)"]
    C --> E["Layer 2: On-Demand OpenCode Native Bridge (optional)"]
    C --> F["Layer 3: BYOK Cloud API (optional)"]
    D --> G["Side Panel UI + Local Cache"]
    E --> G
    F --> G
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for details on the native messaging protocol, SPA modal detection, prompt trimming, and race-condition guards.

## Install

### 1. Load the Extension in Chrome

1. Clone or download this repository:
   ```bash
   git clone https://github.com/resetrevxz/clause.git
   ```
2. Open `chrome://extensions` in Chrome (or any Chromium browser supporting MV3 Side Panel).
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the cloned `clause` folder.
5. Click the **Clause** icon in the toolbar — or visit any Terms, Privacy, or signup page to see the inline badges and floating pill.

### 2. Optional: Connect Free OpenCode CLI (0 MB Idle RAM)

If you have [`opencode`](https://opencode.ai) installed locally, you can unlock full-document AI reading with zero background processes and no admin/sudo rights:

**Windows (PowerShell):**
1. Open **Clause** → click the **Settings** gear icon (top right).
2. Copy the pre-filled command (it already includes your Extension ID), or run from inside the `clause` directory:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\native-host\install-host.ps1 -ExtensionId <YOUR_32_CHAR_EXTENSION_ID>
   ```
3. Click **Re-check** in Settings. It registers an HKCU registry key and runs a live `ping` self-test.

To uninstall on Windows:
```powershell
powershell -ExecutionPolicy Bypass -File .\native-host\uninstall-host.ps1
```

**macOS & Linux (Chrome, Chromium, Brave, Edge):**
```bash
sh ./native-host/install-host.sh <YOUR_32_CHAR_EXTENSION_ID>
```
To uninstall on macOS/Linux:
```bash
sh ./native-host/uninstall-host.sh
```

### 3. Optional: Use a Free Cloud API Key (Any OS)

Open **Settings → Custom OpenAI-compatible API (BYOK)** and pick a preset:

- **Groq** (`llama-3.3-70b-versatile`)
- **Gemini Free**
- **OpenRouter**

Your key is stored locally in `chrome.storage.local` and sent only to the endpoint you configure.

## Development & Tests

No build step or `npm install` is required — Clause ships as plain ES modules.

```bash
# Run syntax checks on JS/MJS files
node --check src/background/service-worker.js
node --check src/content/detector.js
node --check src/sidepanel/sidepanel.js
node --check native-host/clause-opencode-host.mjs
node --check tests/run-tests.mjs

# Run the offline unit + benchmark test suite (no network or opencode CLI required)
node tests/run-tests.mjs

# Include live ToS;DR API and local OpenCode native host checks
node tests/run-tests.mjs --live
```

> **Note:** Instant rules currently analyze **English** legal documents only. Non-English documents return a neutral `N/A` grade instead of misleading scores.

> **Note:** After editing extension files (`manifest.json`, `src/*`), click **Reload (↻)** on Clause inside `chrome://extensions` and refresh open tabs. Changes inside `native-host/` apply immediately on the next scan.

## Privacy & Permissions

See [PRIVACY.md](PRIVACY.md) for the full privacy policy. Clause requests the following permissions:

- **`activeTab`** — Access the active tab's content when you interact with Clause.
- **`tabs`** — Identify the active tab URL/title so Clause can load or switch between the right policy documents.
- **`scripting`** — Extract policy text on demand and scroll/highlight located quotes inside the page.
- **`sidePanel`** — Render the persistent editorial side panel beside the webpage.
- **`storage`** — Store analysis cache, public ToS;DR grade cache, settings, and snoozed domains locally in `chrome.storage.local`.
- **`nativeMessaging`** — Communicate *only* with the optional local `com.clause.opencode` bridge if you explicitly install it.
- **`host_permissions` (`https://api.tosdr.org/*`, `https://*/*`, `http://*/*`)** — Look up public ToS;DR grades, detect signup policy links across websites, and fetch sibling policies (`Terms`, `Privacy`, `Cookies`) on demand.

No analytics, no telemetry, no remote server owned by Clause.

## Disclaimer

Clause provides automated summaries and highlights to help you read legal documents faster. It is **not legal advice** and may miss nuance or produce errors on unusual wording. Always verify important terms in the original document.

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md) before opening a pull request.

## License

[MIT License](LICENSE) © 2026 resetrevxz
