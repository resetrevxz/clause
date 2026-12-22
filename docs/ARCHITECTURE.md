# Architecture

Clause is engineered around two hard constraints:

1. **~0 MB idle RAM** — No resident daemon, no local HTTP server, and no always-loaded LLM weights.
2. **0 MB disk bloat** — No silent local model downloads (Chrome Built-in AI / Gemini Nano is intentionally not used).

## High-Level Data Flow

```mermaid
flowchart TB
    Page["Webpage / SPA Signup Modal"] -->|DOM & MutationObserver| Detector["src/content/detector.js"]
    Detector -->|Links & page text| SW["src/background/service-worker.js"]
    SW -->|Check URL + text hash| Cache["src/shared/cache.js (chrome.storage.local)"]
    SW -->|Layer 1: <100ms| Heur["src/shared/heuristic-engine.js"]
    SW -->|Domain lookup| ToSDR["src/shared/tosdr.js (api.tosdr.org)"]
    SW -->|Layer 2: On-demand stdio| Host["native-host/clause-opencode-host.mjs"]
    Host -->|Spawns & exits immediately| OC["opencode CLI (free models)"]
    SW -->|Layer 3: Optional| BYOK["BYOK OpenAI-compatible API"]
    SW -->|Structured JSON + Bottom Line| Panel["src/sidepanel/sidepanel.js"]
    Panel -->|Locate quote| Detector
```

## Components

### 1. Content Script (`src/content/detector.js`)
- Runs at `document_idle` with an isolated Shadow DOM (`:host { all: initial; }`) so page stylesheets cannot break Clause UI and vice versa.
- Uses a debounced `MutationObserver` to catch dynamically mounted signup/checkout modals in SPAs (e.g., React / React Native Web apps like Bluesky) where `location.href` never changes.
- Walks up ancestor containers to locate sibling policy links (`Terms`, `Privacy`, `Cookies`, `Candidate`).
- Pre-rates up to 4 consent links per page, adapts badge contrast on dark modals, and anchors side hover review cards outside modal edges to avoid covering primary buttons.
- Handles `LOCATE_QUOTE` messages to scroll directly to and highlight verbatim clauses on the page.

### 2. Service Worker (`src/background/service-worker.js`)
- MV3 module worker that suspends automatically when idle.
- Deduplicates in-flight policy fetches and caps downloaded body size to avoid memory spikes on giant pages.
- Implements `PREFETCH_POLICIES` so sibling policies (`Terms`, `Privacy`, `Cookies`) are fetched and instantly graded in parallel.
- Enforces timeouts (30s) around Native Messaging calls so failed processes never leave the UI hanging.

### 3. Shared Analysis Modules (`src/shared/`)
- **`heuristic-engine.js`**: Offline deterministic legal-clause scanner covering 6 risk axes. Normalizes typographic curly quotes/apostrophes (`’`, `‘`, `“`, `”`) before regex evaluation so negation guards (`don’t sell`, `never train`) work reliably while preserving original verbatim quotes.
- **`tosdr.js`**: Queries `api.tosdr.org` for known service grades (`A`–`E`).
- **`prompt-builder.js`**: Keeps high-signal legal paragraphs (opening + keyword-dense sections + closing) within a tight character budget and resiliently parses JSON from LLM outputs.
- **`types.js`**: Grade/severity helpers, concise 3-line `buildBottomLine()`, and dynamic `buildSuggestedQuestions()` grounded in the domain and detected findings.
- **`cache.js`**: Persists results in `chrome.storage.local` keyed by normalized URL + content hash, plus recent scan history and snoozed domains.

### 4. On-Demand Native Host (`native-host/`)
- Uses Chrome's standard length-prefixed JSON `stdio` Native Messaging protocol.
- Spawned *only* when a user triggers a deep scan; pipes text to `opencode --standalone run -m <model> --archived --format json`, rotates across fast free models on rate limits, and exits immediately back to 0 MB RAM.
- Installed per-user under `HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.clause.opencode` with `allowed_origins` locked to a single Extension ID.

### 5. Side Panel UI (`src/sidepanel/`)
- Plain HTML/CSS/JS with bundled local **Geist** and **Geist Mono** `.woff2` fonts (zero network font requests).
- Uses `scanSeq` sequence guards to prevent stale async responses from overwriting the currently selected policy during rapid tab switching.
- Honors `prefers-reduced-motion` and provides full keyboard navigation (`1`–`4`, `/`, `C`, `R`, `Esc`).
