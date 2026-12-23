# Privacy Policy — Clause — Fine Print Reader

**Effective date:** December 2026 (Clause v1.1.0)  
**Public URL:** https://github.com/resetrevxz/clause/blob/main/PRIVACY.md  
**License:** MIT

Clause is an open-source Chrome / Chromium Manifest V3 extension (also compatible with Microsoft Edge) that reads Terms of Service, Privacy Policies, Cookie Policies, and signup consent text and presents grades, short summaries, and verbatim quote highlighting. **Clause has no analytics, no telemetry, no advertising, no accounts, and no remote server owned by the Clause project.** Everything runs locally in your browser unless you explicitly use one of the optional services described below.

## 1. Information Clause handles

Clause only handles information needed to analyze legal text you encounter while browsing:

| Category | Examples | Where it goes |
| :--- | :--- | :--- |
| Policy text | Visible text of a Terms, Privacy, Cookie, or consent page you open or that Clause detects from a consent link | Processed locally in your browser; excerpt sent only to an optional AI engine you enable (Section 3) |
| Domain / brand name | Registrable domain of the site being scanned (e.g. `example.com`, brand `example`) | Sent to the public ToS;DR API for a grade lookup (Section 3) |
| Analysis results | Concern score, A–F grade, detected clause cards, verbatim quotes, provenance, timestamps | Stored only in `chrome.storage.local` on your device |
| Settings & preferences | Theme, compact mode, pill/badge toggles, preferred analysis engine, model name, snoozed domains (up to 60) | Stored only in `chrome.storage.local` on your device |
| Optional BYOK credentials | API endpoint, model name, and API key you enter yourself | Stored only in `chrome.storage.local`; sent as an `Authorization: Bearer` header only to the endpoint you configure |
| Ephemeral UI trigger | Tab ID, target policy URL, and timestamp when a consent-link badge opens the side panel | `chrome.storage.session`, deleted on consumption (within ~15 seconds) or when the browser session ends |

Clause does **not** collect your name, email address, IP address, browsing history, cookies, passwords, payment information, or precise location, and it does not build a profile of you. "Mark reviewed" checkmarks are in-memory only for the current side panel session and are not written to disk.

## 2. Local storage and retention

All persistent data lives in your browser profile under `chrome.storage.local` (restricted to trusted extension contexts). Nothing is synced to a Clause server or to your browser account.

| Local store | Contents | Cap / lifetime |
| :--- | :--- | :--- |
| `clause_analysis_cache_v1` | Cached analysis results and recent scans, keyed by normalized URL + text hash + engine tier | Max 40 entries; 7 days per entry |
| `clause_tosdr_cache_v1` | Domain → public ToS;DR grade lookups (including "no match" results) | Max 100 domains; 24 hours for a match, 1 hour for a miss |
| `clause_settings_v1` | Preferences, snoozed domains, and optional BYOK endpoint / model / API key | Until you change, clear, or uninstall Clause |

Policy documents fetched from websites are held in memory for the duration of a scan and are not saved as full raw text.

**Deletion:**
- **Settings → Clear cache** (and **History → Clear history**) removes `clause_analysis_cache_v1` — all cached analyses and recent scan history.
- To remove your BYOK API key, clear the API key field in **Settings** and click **Save settings**; to clear snoozed sites, use **Un-snooze all**.
- **To delete all local Clause data at once, uninstall the extension.** Uninstalling Chrome extensions removes their `chrome.storage.local` and `chrome.storage.session` data; removing your browser profile deletes any remaining local copy.
- ToS;DR grade lookups (`clause_tosdr_cache_v1`) expire automatically within 24 hours (1 hour for misses); if you want them removed sooner before uninstalling, clear site data via your browser's extension data controls.

## 3. Optional third-party services and local bridge

Clause's **instant rules engine** is fully offline: deterministic, English-only legal-clause patterns run locally with no network request. Beyond that, the following data transfers can occur. Clause never sells data or shares it for advertising.

1. **Public ToS;DR grade lookup (automatic for recognized domains, no page text).**  
   When you scan a page, Clause queries `https://api.tosdr.org/search/v4/?query=<brand>` where `<brand>` is derived from the site's registrable domain. **Only that brand word is transmitted** — never the policy text, page URL, cookies, or any identifier. The response (public A–E grade and service page link) is cached locally as described above. ToS;DR is an independent community project governed by its own privacy practices. This lookup is not required for offline rule-based analysis and can be blocked with browser or network controls.

2. **Fetching public policy documents (on demand).**  
   When you open a policy page or click a detected sibling policy link (Terms / Privacy / Cookies), the extension fetches that public URL with `credentials: 'omit'` (no cookies or auth headers), a 14-second timeout, a 600 KB body cap, and checks that reject non-HTTP(S) schemes, embedded credentials, and literal loopback/private/internal addresses on both the initial target URL and the final response URL. The fetched text is analyzed locally. The destination website sees an ordinary unauthenticated page request.

3. **Optional local OpenCode CLI bridge (user-installed, Windows / macOS / Linux).**  
   If you choose to install the separately distributed native host (`com.clause.opencode`, requires Node.js and the `opencode` CLI), your browser can spawn a local helper process on demand when you trigger a "deep read" or "Ask" action. Clause sends the analysis prompt — containing the policy excerpt (up to 24,000 characters of high-signal paragraphs), page title, domain, and URL — over local stdio to the helper, which invokes the `opencode` CLI you installed. The helper exits immediately after the response and keeps 0 MB idle RAM. The native host is registered per-user (Windows `HKCU` registry, or `~/Library/Application Support` on macOS / `$XDG_CONFIG_HOME` on Linux) for Chrome, Edge, Brave, or Chromium, with `allowed_origins` restricted to your single Extension ID; no admin or `sudo` rights are required. Uninstall with `native-host/uninstall-host.ps1` (Windows) or `native-host/uninstall-host.sh` (macOS/Linux).  
   **Important:** `opencode` is your own tool and may forward the prompt to a model provider selected in your local `opencode` configuration. Clause does not control, log, or receive telemetry from that provider; its handling of your prompt is governed by your `opencode`/provider settings. Clause ships this bridge separately in the GitHub Release zip — it is not bundled in the Chrome Web Store package. If you never install it, no native messaging occurs.

4. **Optional BYOK (Bring Your Own Key) API.**  
   If you enter an API key in **Settings → Custom OpenAI-compatible API (BYOK)** and select a BYOK engine (or leave the engine on `auto` with a key saved), Clause sends the prompt (policy excerpt up to 24,000 characters, or 22,000 for Ask, plus title/domain/URL/question) directly from your browser to the endpoint you configured (for example Groq, Gemini Free, or OpenRouter) with your `Authorization: Bearer` key. The endpoint must be HTTPS (or HTTP on localhost/127.0.0.1/::1 only), and Authorization headers are never forwarded across redirects. Your key is stored locally in `chrome.storage.local` and sent only to that endpoint. That provider processes the request under its own privacy policy; Clause receives only the structured JSON analysis returned. If you do not configure a key, no BYOK request is made.

**Never used:** Chrome Built-in AI / Gemini Nano (no local model weight downloads), external fonts or CDNs (Geist and Geist Mono are bundled), advertising or analytics SDKs, error-reporting beacons, or any Clause-operated backend.

## 4. Children's privacy

Clause is a general-purpose utility intended for adults and is not directed to children under 13 (or under 16 in the EEA/UK). Clause does not knowingly collect personal information from children, does not require registration, and does not serve advertising or behavioral profiling. If you believe a child has provided personal information to an optional third-party service reached through Clause, contact the project via the channel below.

## 5. Changes to this policy

When Clause's data practices change, this policy will be updated at the same public URL with a new effective date, and material changes will be summarized in the repository's [CHANGELOG.md](CHANGELOG.md). Previous versions remain visible in the repository's public commit history ([https://github.com/resetrevxz/clause/commits/main/PRIVACY.md](https://github.com/resetrevxz/clause/commits/main/PRIVACY.md)). Continued use of Clause after an update constitutes acceptance of the revised policy; if you disagree, uninstall the extension.

## 6. Contact and security reporting

- **Questions, privacy requests, or policy feedback:** open an issue at https://github.com/resetrevxz/clause/issues
- **Security or privacy vulnerabilities:** do **not** post exploit details publicly; report privately via GitHub Security Advisories as described in [SECURITY.md](SECURITY.md).

## 7. Disclaimer

Clause provides automated summaries and highlights to help you read legal documents faster. It is **not legal advice** and may miss nuance or produce errors on unusual wording. Always verify important terms in the original document.
