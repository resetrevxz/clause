# Changelog

All notable changes to Clause are documented in this file.

## [1.2.0] - 2026-12-23

UI 2.0 redesign ("Editorial Legal Instrument"), critical MV3 UX bug fixes, and compact in-page surfaces.

### Fixed
- **Side panel trigger (`OPEN_SIDEPANEL`)**: `src/background/service-worker.js` now calls `chrome.sidePanel.open({ tabId })` synchronously before writing `clause_pending_trigger` to `chrome.storage.session` (with `windowId` fallback), preserving Chrome MV3's user-gesture token so clicking the corner chip or hover-card `Open →` reliably opens the Side Panel.
- **Auto-load Terms on any website**: `sidepanel.js` automatically loads the highest-priority detected policy (`Terms of Service` → `Privacy Policy` → first link) instead of showing an empty "Scan this page" screen, warming sibling policies in parallel and offering `Retry` / `Scan this page` / `Paste text` on fetch errors.
- **Live tab refresh without closing Clause**: Tracks `lastTabId`/`lastTabUrl` independently from the fetched policy URL, retains `activeTabId` on restricted tabs, and reacts to `tabs.onActivated`, `tabs.onUpdated`, `windows.onFocusChanged`, and `storage.session.onChanged`.
- **Reliable footer/legal link discovery**: `detector.js` replaces strict `offsetParent`/`checkVisibility` checks with computed visibility checks so links inside fixed or `content-visibility: auto` footers are discovered reliably.

### Changed
- **Editorial Side Panel UI 2.0**: Flattened clauses, brief, ask, history, and settings into hairline-divided ledger rows on `--bg` (only `#verdictCard` elevates); moved `.axes-strip` inside `#panelFindings` as a single-line masked scroll rail; moved `#askForm` above suggested prompts; hid `.verdict-foot` on secondary tabs; pinned a sticky `.drawer-footer` in Settings with `32×18` pill switches; AA-safe OKLCH contrast (`--med` light, `--ink-3` dark, `--accent-line`); strict 5-tier type scale (`11px` floor); editorial upright quotes with `§` mark and provenance chip (`Instant rule` / `AI · verify quote`).
- **Calibrated trust copy**: `"concern"` score label (not `"risk"`), `"~Xm read"` (not `"saved"`), `"No grade"` for unsupported languages (deduplicated single verdict + `Deep AI` option), and distinct `ToS;DR` community grade pill.
- **Compact, Shadow-DOM in-page surfaces (`detector.js`)**: Inline `§` badges isolated inside Shadow DOM (`16px` tall); preview card shrunk from `316px` to `248px` matching site surface polarity (`data-theme`), with `260ms`/`180ms` hover intent, `280ms` safe-corridor close, origin-aware transform, and `24px` scroll tolerance; corner chip shrunk to a quiet single-row `28px` micro-chip; WAAPI click-to-locate highlight pulse.
- **Motion & keyboard-first nav**: Unified `90ms–280ms` tokens with `prefers-reduced-motion`, `0ms` keyboard tab snap (`data-nav="kb"`), instant ring on cached policy switches, SVG check draw-in, focus-trapped Settings drawer, `Cmd+K`/`Ctrl+K`/`/` search, `j`/`k` roving clause focus, `Enter`/`Space` expand, `l` locate, `x` mark reviewed, and layered `Esc`.

## [1.1.0] - 2026-12-23

Hardening, accuracy, offline benchmark, UI/a11y polish, and release packaging update.

### Added
- **Offline benchmark corpus (`tests/benchmark/corpus.json`)** with 29 fixtures covering consumer, SaaS, privacy-first, adversarial negation/contrast/injection, and multilingual policies; `node tests/run-tests.mjs` now runs 100% offline by default (live ToS;DR + OpenCode checks gated behind `--live`).
- **Heuristic safety floor (`applyHeuristicFloor`)** in `src/shared/types.js` so AI outputs cannot drop verified high-severity rule findings or score below the deterministic floor.
- **English-only `N/A` language guard** returning `unsupportedLanguage: true`, `grade: 'N/A'`, and `score: null` for non-English documents instead of misleading instant grades.
- **Prompt injection defense** in `src/shared/prompt-builder.js` with untrusted-data framing, nonce-delimited document boundaries, embedded `--- BEGIN/END DOCUMENT ---` escaping, and exported `verifyQuotedExcerpt()`.
- **Release packaging & cross-platform native host scripts**:
  - `scripts/package-release.ps1` builds `clause-cws-v<version>.zip` and `clause-native-host-v<version>.zip`.
  - `native-host/install-host.sh` and `native-host/uninstall-host.sh` for macOS & Linux Chrome, Chromium, Brave, and Edge (no `sudo`).
- **CI workflow enhancements**: PowerShell 5.1 AST syntax job on `windows-latest`, dynamic JS/MJS `node --check`, and direct `node tests/run-tests.mjs` execution.

### Changed
- **Negation & contrast handling** in `src/shared/heuristic-engine.js` upgraded with clause-local splitting so exception clauses (`except`, `but`, `though`) are no longer masked by earlier negations, plus expanded Discord/GitHub rule coverage.
- **Cache & ToS;DR improvements**: `normalizeUrlKey()` preserves doc-selector query params (`?doc=privacy` vs `?doc=terms`) while stripping tracking params/hash; `tosdr.js` expands multi-part ccTLDs and adds bounded TTL caching.
- **Content script (`detector.js`) polish**: stale SPA badge cleanup, throttled observer, pill hide while hover card is open, provenance footer, and neutral `N/A` badge state.
- **Side panel UI & accessibility**: settings error surfacing, lazy history fetch (`FETCH_POLICY_URL`), `N/A` UI state, deduplicated bottom line, wrapped 6-chip rail, underline policy switcher, `320px` wrapping, `32×32px` icon buttons, sun/moon theme icon swap, `Ask` grounding note, sibling clause buttons, `aria-pressed`, and `#gradeRing` label.

## [1.0.0] - 2026-12-23

Initial open-source release.

### Added
- **Zero-idle-RAM 3-layer analysis pipeline**:
  - Instant offline heuristic engine with curly-quote/apostrophe normalization and negation guards.
  - Live public [ToS;DR](https://tosdr.org) grade lookup.
  - Optional on-demand Windows Native Messaging bridge for local `opencode` CLI (`0 MB` idle RAM, automatic free-model rotation).
  - Optional BYOK OpenAI-compatible presets (Groq, Gemini Free, OpenRouter).
- **Editorial Side Panel UI**:
  - Animated `A`–`F` grade ring, `0–100` concern score, and 3-line plain-English Bottom Line.
  - Interactive 6-axis risk breakdown matrix with click-to-filter.
  - Concise clause cards with expandable verbatim quotes, **Locate on page**, **Copy quote**, live search, and per-clause reviewed checkmarks.
  - Offline-bundled **Geist** & **Geist Mono** typography with light and dark themes.
  - Parallel sibling policy prefetch (`PREFETCH_POLICIES`) for instant switching between Terms, Privacy, and Cookies.
  - Dynamic policy-specific **Ask** questions grounded in the detected site and clauses.
  - Recent scans cache, snoozed-sites manager, and keyboard shortcuts (`1`–`4`, `/`, `C`, `R`, `Esc`).
- **Signup-Form Radar & SPA Support**:
  - Debounced `MutationObserver` detects dynamically mounted signup/checkout modals (e.g., Bluesky / React Native Web).
  - Inline contrast-aware `§` grade badges next to consent links with side-anchored hover review cards.
- **No disk bloat**: Completely removed Chrome Built-in AI (Gemini Nano) calls so no local model weights are downloaded.
