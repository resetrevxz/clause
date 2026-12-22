# Changelog

All notable changes to Clause are documented in this file.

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
