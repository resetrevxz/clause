# Clause v1.1.0 — Store Submission Pack

Copy-ready listing and review-response material for the **Chrome Web Store** and **Microsoft Edge Add-ons**.

- **Extension name:** `Clause — Fine Print Reader` (short name: `Clause`)
- **Version:** `1.1.0`
- **Manifest:** MV3, plain ES modules, MIT license
- **Homepage / support URL:** `https://github.com/resetrevxz/clause`
- **Privacy policy URL:** `https://github.com/resetrevxz/clause/blob/main/PRIVACY.md`

---

## 1. Single Purpose statement

> **Chrome Web Store / Edge Add-ons:** Clause reads Terms of Service, Privacy Policies, Cookie Policies, and signup consent text on web pages the user opens, then presents an offline grade, plain-English clause cards, and verbatim in-page quote highlighting in a side panel. All analysis and caching is local to the user's browser; optional deep-read engines are explicitly enabled by the user.

**Single-purpose scope note for reviewers:** Every permission below serves this one workflow — detecting and reading policy text, displaying results, caching locally, and (only when installed/configured by the user) forwarding an excerpt to an optional AI engine. Clause has no advertising, analytics, account system, or remote Clause backend.

---

## 2. Permission-by-permission justification

| Manifest entry | Why Clause needs it | Exact code usage |
| :--- | :--- | :--- |
| `activeTab` | When the user clicks the Clause toolbar action or opens the side panel, Clause needs temporary access to the **currently active tab** to extract the policy text and highlight a located quote on click. Access is scoped to the user-initiated tab, not all tabs. | Side panel resolves the active tab, sends `EXTRACT_PAGE` / `LOCATE_QUOTE` to its content script; `chrome.scripting.executeScript` injects `detector.js` on the active tab only if the content script is not present. |
| `tabs` | To identify the active tab ID and message its content script for page text extraction and quote highlighting. | `chrome.tabs.query({ active: true, currentWindow: true })` and `chrome.tabs.sendMessage(tabId, …)` in `src/sidepanel/sidepanel.js`. Does **not** read browsing history, tab URLs in bulk, or other tabs' contents. |
| `scripting` | Fallback injection of `src/content/detector.js` into the active tab when the content script is missing (e.g. an already-open tab after install/update), plus in-page quote highlighting via that script. | `chrome.scripting.executeScript({ target: { tabId }, files: ['src/content/detector.js'] })`. |
| `sidePanel` | Renders the persistent editorial side panel beside the webpage showing grades, clause cards, Ask, history, and settings. | `chrome.sidePanel.open({ tabId })` and `setPanelBehavior({ openPanelOnActionClick: true })`. |
| `storage` | Local-only persistence of analysis cache, public grade cache, user preferences, snoozed domains, and optional BYOK API key; plus an ephemeral side-panel open trigger. | `chrome.storage.local` (`clause_analysis_cache_v1`, `clause_tosdr_cache_v1`, `clause_settings_v1`) and `chrome.storage.session` (`clause_pending_trigger`, consumed within ~15s). No `chrome.storage.sync`, no cloud sync. |
| `nativeMessaging` | Optional on-demand deep read via the user-installed local `com.clause.opencode` bridge. The browser only communicates with that host when the user installs it from the GitHub Release and triggers a deep scan or Ask query. Without installation, no native messaging occurs. | `chrome.runtime.sendNativeMessage('com.clause.opencode', …)` in `src/background/service-worker.js`; registered per-user (`HKCU` on Windows, `~/Library/Application Support` on macOS, `$XDG_CONFIG_HOME` on Linux) for Chrome/Edge/Brave/Chromium with `allowed_origins` locked to a single Extension ID. |
| `host_permissions`: `https://api.tosdr.org/*` | Public ToS;DR grade lookup for a site's registrable-domain brand. Only the brand word is queried (`?query=<brand>`); no policy text, page URL, cookies, or identifiers are sent. | `src/shared/tosdr.js` (`lookupTosdr`), with local cache and 24h/1h TTLs. |
| `host_permissions`: `https://*/*`, `http://*/*` | (a) Inject the `detector.js` content script at `document_idle` on web pages to detect Terms/Privacy/Cookie links and signup consent modals; (b) fetch sibling policy documents (Terms, Privacy, Cookies) linked from the page on demand. | `content_scripts` in `manifest.json`; `fetchPolicyUrl` in `service-worker.js` uses `credentials: 'omit'`, 14s timeout, 600 KB cap, and rejects non-HTTP(S) schemes, credentials-in-URL, and literal loopback/private/internal addresses on both the initial target URL and final response URL. Excludes `file://` and `chrome://`. |

**Reviewer note on `nativeMessaging` + packaging:** The native host is **not** included in the Chrome Web Store extension zip. `native-host/` (installer, uninstaller, and stdio host) ships separately in the GitHub Release zip and is installed manually by the user from `Settings` instructions. This keeps the CWS package a pure, self-contained extension: out of the box Clause runs its offline instant rules and public ToS;DR lookup with zero host installation.

---

## 3. Privacy Practices / Limited Use disclosure answers

Use these answers for the Chrome Web Store **Privacy practices** form and the Microsoft Edge Add-ons **Privacy policy / data practices** fields, linking to `https://github.com/resetrevxz/clause/blob/main/PRIVACY.md`.

**Q: Does the extension collect or transmit any user or usage data?**  
**A:** Yes — only the minimum needed to analyze legal text: (1) a brand word derived from the visited site's registrable domain sent to `https://api.tosdr.org` for a public grade lookup, with no page text or user identifiers; (2) unauthenticated fetches of public policy documents linked from the page (`credentials: 'omit'`); (3) if the user explicitly installs the optional local OpenCode CLI bridge (Windows/macOS/Linux), the policy excerpt (up to 24,000 chars), title, domain, and URL sent over local stdio to that user-installed CLI, which may use the user's configured model provider; (4) if the user explicitly configures a BYOK API key, the same excerpt plus question sent directly to the user-chosen OpenAI-compatible endpoint with their key. No analytics, telemetry, crash reporting, advertising, or Clause-operated server.

**Q: Data categories to declare (CWS "Data Usage"):**  
- **Website content** — public legal policy text and verbatim quotes processed locally; excerpt transmitted only to optional user-enabled AI engines.  
- **Browsing activity (minimal)** — registrable domain / brand word of a page where Clause is used, sent to the public ToS;DR API; snoozed domain list stored locally.  
- **User-provided credentials (optional)** — BYOK API key entered by the user, stored locally and sent only to the endpoint they configure.  
- **User preferences (local only)** — theme, toggles, engine/model choice, cached analyses and recent scans.

**Q: Is user data used for purposes unrelated to the extension's single purpose?**  
**A:** No. Data is used solely to grade, summarize, and locate clauses in legal documents and to display/prepare user-requested actions. Clause does not use data for advertising, profiling, marketing, or product analytics.

**Q: Does the extension sell user data or share it with data brokers or for cross-context behavioral advertising?**  
**A:** No.

**Q: Limited Use certification checklist:**  
- [x] Data use is limited to the single purpose stated above.  
- [x] No sale of personal data; no sharing for advertising or cross-context behavioral advertising.  
- [x] No human review of user data by Clause (optional third-party model providers and the user's own `opencode` CLI operate under their own policies).  
- [x] No transfer of user data to parties unrelated to the core functionality, except optional services the user explicitly installs or configures (ToS;DR public domain lookup; local OpenCode CLI; user-supplied BYOK endpoint).  
- [x] Data retention is limited: analysis cache 7 days / max 40 entries, ToS;DR cache 24h (1h misses) / max 100 domains, settings until user clears or uninstalls.

**Q: How can users delete their data?**  
**A:** **Settings → Clear cache** and **History → Clear history** delete cached analyses and recent scans; clearing the BYOK key field and clicking **Save settings** removes the key; **Un-snooze all** clears the snoozed-domain list; uninstalling the extension deletes all `chrome.storage.local` and `chrome.storage.session` data. See the Privacy Policy for details.

**Q: Does the extension use remote code, external CDNs, or remote servers operated by the publisher?**  
**A:** No. Plain ES modules, offline-bundled Geist / Geist Mono fonts, no build step, no remote code, no Clause backend, and no Chrome Built-in AI / model downloads.

---

## 4. Store copy

### Short description (≤ 132 characters)

```text
Read Terms of Service, Privacy Policies & signup fine print with grades, verbatim quotes, and zero telemetry. ~0 MB idle RAM.
```

*(125 characters; CWS limit is 132.)*

### Detailed description (copy-ready, < 4,000 characters)

```text
Clause reads the fine print for you — with zero idle RAM.

Terms of Service, Privacy Policies, Cookie Policies, and signup consent modals distilled into A–F grades, a 0–100 concern score, a 3-line plain-English Bottom Line, and verbatim quote highlighting right on the page.

WHY CLAUSE
• ~0 MB idle RAM: Manifest V3 service worker suspends when idle; no background server or always-on model.
• Zero disk bloat: no Gemini Nano / local model downloads. Ever.
• Instant first read (<100 ms): offline deterministic English-only rule engine plus optional public ToS;DR grade lookup.
• Optional free AI deep read: on-demand Native Messaging bridge (Windows / macOS / Linux) spawns your own local opencode CLI only while scanning, then exits immediately.
• Works in modern SPAs: detects dynamically mounted signup modals (e.g. Bluesky) and places live § grade badges right next to policy links.
• Instant policy switching: prefetches sibling Terms / Privacy / Cookies links in parallel.

FEATURES
• 6-axis risk breakdown: Privacy & Data, AI Training, Legal & Disputes, Billing & Auto-Renew, Content Ownership, Account Control.
• Concise clause cards with expandable verbatim quotes, "Locate on page" inline highlighting, and "Copy quote".
• Signup-Form Radar: pre-rates consent links and shows a hover review card beside signup and checkout modals.
• Dynamic Ask tab: 4 policy-specific questions grounded in the site and the clauses actually detected.
• Recent scans, snoozed sites, light/dark themes, offline-bundled Geist fonts, and keyboard shortcuts (1–4, /, C, R, Esc).
• Optional BYOK presets (Groq, Gemini Free, OpenRouter) for OpenAI-compatible APIs; your key stays local.

PRIVACY BY DESIGN
No analytics, no telemetry, no accounts, no ads, and no remote server owned by Clause. Policy text is processed locally; only a site's brand word is queried against the public ToS;DR API for a grade. Optional AI deep reads go only to a local OpenCode CLI you install yourself or an API endpoint and key you configure yourself. Analysis cache, settings, and snoozed domains live in chrome.storage.local and can be cleared in Settings or by uninstalling.

Full privacy policy: https://github.com/resetrevxz/clause/blob/main/PRIVACY.md
Open-source (MIT): https://github.com/resetrevxz/clause

Disclaimer: Clause helps you read legal documents faster. It is not legal advice and may miss nuance; always verify important terms in the original document.
```

---

## 5. Asset spec checklist

| Asset | Required spec | Source / action |
| :--- | :--- | :--- |
| Extension icon | `128x128` px PNG (8-bit RGB/RGBA), ≤ 1 MB; **96x96 px mark centered with a 16 px clear margin on every side**; no rounded-corner clipping, no tiny text, no alpha halo. Provide 16/32/48/128 px sizes for `manifest.json`. | `icons/icon128.png`, `icon48.png`, `icon32.png`, `icon16.png` — verify mark bounds and margin before upload. |
| Screenshots (1–5) | `1280x800` px, PNG or JPEG, **RGB, no alpha channel**, actual in-extension UI only (no fabricated stats or mock browser chrome). Recommended set: (1) Side Panel overview with grade ring + 6-axis breakdown, (2) signup consent radar with inline `§` badges, (3) verbatim quote highlighted on page, (4) Ask / settings view. | Adapt or re-render `docs/screenshots/sidepanel-overview.png` and `docs/screenshots/signup-radar-bluesky.png`; flatten any alpha to an opaque RGB background and confirm exact `1280x800` dimensions. |
| Small promo tile (optional but recommended) | `440x280` px, PNG or JPEG, **RGB, no alpha channel**, ≤ 1 MB; keep key content away from edges. | Create from icon + one-line value proposition; flatten alpha. |
| Store icon / tile alpha check | Both stores reject alpha channels on screenshots and promo tiles; verify with an image inspector (`channels == 3`, no transparency) before upload. | Pre-upload check. |

### Package contents check (CWS zip)

- **Include:** `manifest.json`, `src/**`, `icons/**`, `assets/fonts/**`, `LICENSE`, `README.md` (optional: `PRIVACY.md`).
- **Exclude:** `native-host/**`, `tests/**`, `docs/**`, `.github/**`, `CONTRIBUTING.md`, `SECURITY.md`, `.git/**`.
- **Distribution note:** `native-host/` ships separately in the GitHub Release zip to keep the CWS package clean; users who want the optional local OpenCode CLI bridge install it manually per `README.md` / Settings instructions.
- **Final pre-release checks:** confirm `manifest.json` version is `1.1.0`, `PRIVACY.md` is published at the public GitHub URL above, and every store permission declaration matches the final `manifest.json`.
