(() => {
  if (globalThis.__CLAUSE_DETECTOR_LOADED__) return;
  globalThis.__CLAUSE_DETECTOR_LOADED__ = true;

  const PILL_HOST_ID = 'clause-fineprint-pill-host';
  const LINK_CARD_HOST_ID = 'clause-link-card-host';
  const LINK_BADGE_ATTR = 'data-clause-link-badge';
  const HIGHLIGHT_ATTR = 'data-clause-highlight';
  const MIN_SCAN_INTERVAL_MS = 450;
  const DOC_SELECTOR_PARAMS = new Set(['doc', 'page', 'type', 'policy', 'lang', 'section']);
  const CARD_WIDTH = 248;

  const LEGAL_URL_RE = /(?:^|\/|-|_)(terms|tos|terms-of-service|termsofservice|terms-of-use|termsofuse|terms-and-conditions|privacy|privacy-policy|privacypolicy|privacy-notice|candidate-privacy|applicant-privacy|legal|eula|user-agreement|cookie-policy|cookiepolicy|acceptable-use|subprocessors|dpa|billing-terms|community-guidelines)(?:$|\/|\.|_|-|\?)/i;
  const LEGAL_TITLE_RE = /\b(terms of service|terms of use|terms & conditions|terms and conditions|privacy policy|privacy notice|candidate privacy|user agreement|end user license|cookie policy|acceptable use policy|data processing)\b/i;
  const LEGAL_LINK_TEXT_RE = /\b(terms(?: of (?:service|use))?|terms & conditions|terms and conditions|privacy(?: policy| notice)?|candidate privacy|applicant privacy|cookie policy|user agreement|eula|legal notice|acceptable use|data policy|community guidelines)\b/i;
  const EXCLUDE_LINK_TEXT_RE = /\b(search terms|cookie settings|cookie preferences|manage cookies)\b/i;
  const CONSENT_CONTEXT_RE = /\b(agree|accept|acknowledge|consent|apply|submit|sign up|create(?: an| your)? account|register|continue|checkout|place order|start (?:free )?trial|by clicking|by continuing|by signing|by creating|by applying|by submitting|next|subscribe)\b/i;

  const DOC_PRIORITY = {
    'Terms of Service': 0,
    'Privacy Policy': 1,
    'Cookie Policy': 2,
    'Acceptable Use': 3,
    'License / EULA': 4,
    'Data Processing': 5,
    'Candidate Privacy': 6,
    'Legal Policy': 7
  };

  let pillDismissedForPage = false;
  let pillHideTimer = null;
  let linkPopupsEnabled = true;
  let autoPillEnabled = true;
  let isSiteSnoozed = false;
  let hoverCardShadow = null;
  let hoverCloseTimer = null;
  let hoverOpenTimer = null;
  let rescanTimer = null;
  let rescanIdleId = null;
  let lastScanAt = 0;
  let currentHoverAnchor = null;
  let currentHoverBadgeBtn = null;
  let openedViaActivation = false;
  let scrollStartY = 0;
  let lastPageSignalKey = '';
  let pagePreRatedCount = 0;
  let observer = null;
  let activeHighlightAnim = null;
  const briefCacheByUrl = new Map();
  const inFlightBriefs = new Map();
  const badgeByUrl = new Map();
  const boundLinks = new WeakSet();

  function prefersReducedMotion() {
    return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || false;
  }

  function classifyDocType(url, title) {
    const combined = `${url} ${title}`.toLowerCase();
    if (/candidate|applicant/.test(combined)) return 'Candidate Privacy';
    if (/privacy/.test(combined)) return 'Privacy Policy';
    if (/cookie/.test(combined)) return 'Cookie Policy';
    if (/eula|license/.test(combined)) return 'License / EULA';
    if (/acceptable/.test(combined)) return 'Acceptable Use';
    if (/dpa|data-processing/.test(combined)) return 'Data Processing';
    if (/terms|tos|agreement/.test(combined)) return 'Terms of Service';
    return 'Legal Policy';
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function extractPageText() {
    const candidates = [
      document.querySelector('main'),
      document.querySelector('article'),
      document.querySelector('[role="main"]'),
      document.querySelector('.legal, .terms, .privacy, #terms, #privacy, #content, .content')
    ].filter(Boolean);

    let root = document.body;
    let bestLen = 0;
    for (const el of candidates) {
      const len = (el.innerText || '').trim().length;
      if (len > bestLen && len > 600) {
        bestLen = len;
        root = el;
      }
    }

    if (!root) return '';
    const clone = root.cloneNode(true);
    clone
      .querySelectorAll(`script, style, noscript, svg, nav, header, footer, aside, [aria-hidden="true"], #${PILL_HOST_ID}, #${LINK_CARD_HOST_ID}, [${LINK_BADGE_ATTR}]`)
      .forEach((n) => n.remove());

    return (clone.innerText || clone.textContent || '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n\s*\n+/g, '\n\n')
      .trim();
  }

  function findConsentContext(el) {
    if (el.closest('form, [role="dialog"], [aria-modal="true"]')) return true;
    let cur = el.parentElement;
    // React Native Web (e.g. Bluesky) nests View/Text wrappers 7-12 levels deep
    for (let depth = 0; cur && depth < 12; depth += 1) {
      const txt = (cur.textContent || '').trim();
      if (txt.length >= 24 && txt.length <= 640) {
        if (CONSENT_CONTEXT_RE.test(txt)) return true;
        if (cur.querySelector('input[type="checkbox"], input[type="password"], input[type="email"]')) return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  function isElementDarkBackground(el) {
    let cur = el;
    for (let i = 0; cur && i < 10; i += 1) {
      const bg = getComputedStyle(cur).backgroundColor;
      const m = bg && bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
      if (m) {
        const alpha = m[4] === undefined ? 1 : Number(m[4]);
        if (alpha > 0.25) {
          const lum = (0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3])) / 255;
          return lum < 0.45;
        }
      }
      cur = cur.parentElement;
    }
    return window.matchMedia?.('(prefers-color-scheme: dark)').matches || false;
  }

  function isLinkRendered(a) {
    const style = getComputedStyle(a);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return false;
    }
    return true;
  }

  function normalizeLinkKey(u) {
    const kept = [];
    for (const [k, v] of u.searchParams.entries()) {
      const key = k.toLowerCase();
      if (DOC_SELECTOR_PARAMS.has(key)) kept.push([key, v]);
    }
    kept.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    const base = `${u.origin}${u.pathname}`.replace(/\/+$/, '').toLowerCase();
    return kept.length > 0 ? `${base}?${new URLSearchParams(kept).toString()}` : base;
  }

  function discoverLegalLinks() {
    const anchors = Array.from(document.querySelectorAll('a[href]'));
    const seen = new Set();
    const consentLinks = [];
    const generalLinks = [];
    const anchorItems = [];
    let currentNorm = '';
    try {
      currentNorm = normalizeLinkKey(new URL(location.href));
    } catch {
      currentNorm = `${location.origin}${location.pathname}`.replace(/\/+$/, '').toLowerCase();
    }

    for (const a of anchors) {
      if (a.closest(`#${PILL_HOST_ID}, #${LINK_CARD_HOST_ID}`)) continue;
      if (!isLinkRendered(a)) continue;

      let href;
      let norm;
      try {
        const u = new URL(a.href, location.href);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
        u.hash = '';
        href = u.href;
        norm = normalizeLinkKey(u);
        if (norm === currentNorm) continue;
      } catch {
        continue;
      }

      const text = (a.textContent || a.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim();
      if (!text || text.length > 76 || EXCLUDE_LINK_TEXT_RE.test(text)) continue;
      const isLegal = LEGAL_LINK_TEXT_RE.test(text) || LEGAL_URL_RE.test(href);
      if (!isLegal) continue;

      const nearConsent = findConsentContext(a);
      const item = {
        el: a,
        url: href,
        label: text,
        docType: classifyDocType(href, text),
        nearConsent
      };

      anchorItems.push(item);

      if (seen.has(norm)) continue;
      seen.add(norm);

      const serializable = { url: item.url, label: item.label, docType: item.docType, nearConsent };
      if (nearConsent) consentLinks.push(serializable);
      else generalLinks.push(serializable);
    }

    generalLinks.sort((a, b) => (DOC_PRIORITY[a.docType] ?? 99) - (DOC_PRIORITY[b.docType] ?? 99));

    return {
      anchorItems,
      consentLinks: consentLinks.slice(0, 5),
      allLinks: [...consentLinks, ...generalLinks].slice(0, 6)
    };
  }

  function detectPageKind() {
    const url = location.href;
    const title = document.title || '';
    const h1 = (document.querySelector('h1')?.textContent || '').trim();
    const urlMatch = LEGAL_URL_RE.test(location.pathname);
    const titleMatch = LEGAL_TITLE_RE.test(title) || LEGAL_TITLE_RE.test(h1);

    let legalDensity = 0;
    const sample = (document.body?.innerText || '').slice(0, 12000);
    if (sample.length > 700) {
      const cues = [
        /\barbitration\b/i,
        /\bliability\b/i,
        /\bindemnif/i,
        /\bpersonal (?:data|information)\b/i,
        /\bthird[\s-]*part/i,
        /\bterms of (?:service|use)\b/i,
        /\bprivacy policy\b/i,
        /\bgoverning law\b/i
      ];
      for (const re of cues) {
        if (re.test(sample)) legalDensity += 1;
      }
    }

    const isLegalPage = (urlMatch && sample.length > 500) || (titleMatch && legalDensity >= 2) || legalDensity >= 5;
    const { anchorItems, consentLinks, allLinks } = discoverLegalLinks();

    if (isLegalPage) {
      return {
        kind: 'legal',
        docType: classifyDocType(url, `${title} ${h1}`),
        anchorItems,
        consentLinks,
        allLinks
      };
    }

    if (consentLinks.length > 0) {
      return {
        kind: 'consent',
        docType: 'Signup / Account Fine Print',
        anchorItems,
        consentLinks,
        allLinks
      };
    }

    return {
      kind: 'none',
      docType: 'Page',
      anchorItems,
      consentLinks: [],
      allLinks
    };
  }

  async function loadQuickBrief(url, docType) {
    if (briefCacheByUrl.has(url)) return briefCacheByUrl.get(url);
    if (inFlightBriefs.has(url)) return inFlightBriefs.get(url);

    const promise = (async () => {
      const res = await chrome.runtime.sendMessage({
        type: 'QUICK_BRIEF',
        url,
        docType: docType || 'Legal Policy'
      });
      if (!res?.ok || !res.brief) {
        throw new Error(res?.error || 'Could not read linked policy');
      }
      briefCacheByUrl.set(url, res.brief);
      updateLinkBadge(url, res.brief.grade);
      return res.brief;
    })().finally(() => {
      inFlightBriefs.delete(url);
    });

    inFlightBriefs.set(url, promise);
    return promise;
  }

  function gradeColors(grade, isDark = false) {
    if (isDark) {
      if (grade === 'D' || grade === 'F') return { bg: 'rgba(248,113,113,0.18)', fg: '#fca5a5', border: 'rgba(248,113,113,0.42)' };
      if (grade === 'C') return { bg: 'rgba(251,191,36,0.18)', fg: '#fcd34d', border: 'rgba(251,191,36,0.42)' };
      if (grade === 'A' || grade === 'B') return { bg: 'rgba(52,211,153,0.18)', fg: '#6ee7b7', border: 'rgba(52,211,153,0.42)' };
      if (grade === 'N/A') return { bg: 'rgba(148,163,184,0.18)', fg: '#cbd5e1', border: 'rgba(148,163,184,0.42)' };
      return { bg: 'rgba(96,165,250,0.18)', fg: '#93c5fd', border: 'rgba(96,165,250,0.40)' };
    }
    if (grade === 'D' || grade === 'F') return { bg: 'rgba(239,68,68,0.11)', fg: '#b91c1c', border: 'rgba(185,28,28,0.30)' };
    if (grade === 'C') return { bg: 'rgba(245,158,11,0.13)', fg: '#92400e', border: 'rgba(146,64,14,0.32)' };
    if (grade === 'A' || grade === 'B') return { bg: 'rgba(16,185,129,0.12)', fg: '#047857', border: 'rgba(4,120,87,0.30)' };
    if (grade === 'N/A') return { bg: 'rgba(100,116,139,0.12)', fg: '#475569', border: 'rgba(71,85,105,0.30)' };
    return { bg: 'rgba(59,130,246,0.10)', fg: '#1d4ed8', border: 'rgba(29,78,216,0.28)' };
  }

  function formatBadgeText(grade) {
    if (grade === 'N/A') return '§ ?';
    return grade ? `§ ${grade}` : '§';
  }

  function formatBadgeTitle(grade) {
    if (grade === 'N/A') return 'No grade (unsupported language) — click for details';
    return grade ? `Clause grade ${grade} — open summary` : 'Review fine print';
  }

  function formatEngineLabel(engine) {
    if (engine === 'opencode') return 'OpenCode';
    if (engine === 'byok') return 'BYOK AI';
    if (engine === 'heuristic') return 'Instant';
    return engine ? String(engine) : 'Instant';
  }

  function updateLinkBadge(url, grade) {
    const hosts = badgeByUrl.get(url);
    if (!hosts) return;
    const alive = [];
    for (const host of hosts) {
      if (!host.isConnected) continue;
      alive.push(host);
      const btn = host.shadowRoot?.querySelector('button');
      if (!btn) continue;
      const c = gradeColors(grade, host.dataset.clauseDark === '1');
      btn.textContent = formatBadgeText(grade);
      btn.style.setProperty('--bg', c.bg);
      btn.style.setProperty('--fg', c.fg);
      btn.style.setProperty('--bd', c.border);
      btn.title = formatBadgeTitle(grade);
      btn.setAttribute('aria-label', `${formatBadgeTitle(grade)} (${host.dataset.clauseDoc || 'policy'})`);
    }
    if (alive.length > 0) badgeByUrl.set(url, alive);
    else badgeByUrl.delete(url);
  }

  function sendOpenSidepanel(payload) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'OPEN_SIDEPANEL', ...payload }, (resp) => {
          const err = chrome.runtime.lastError;
          if (err) resolve({ ok: false, error: err.message });
          else resolve(resp || { ok: false, error: 'No response' });
        });
      } catch (err) {
        resolve({ ok: false, error: err?.message || 'Unavailable' });
      }
    });
  }

  function ensureHoverCardHost() {
    if (hoverCardShadow && document.getElementById(LINK_CARD_HOST_ID)) return hoverCardShadow;

    const host = document.createElement('div');
    host.id = LINK_CARD_HOST_ID;
    host.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647;pointer-events:none;display:block;';
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          display: block;
          font-family: "Segoe UI Variable", "Segoe UI", -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
        }
        .card {
          --bg: #ffffff;
          --fg: #111318;
          --muted: #5b606b;
          --line: rgba(15, 23, 42, 0.09);
          --foot-bg: #f6f7f8;
          --shadow: 0 2px 6px rgba(0, 0, 0, 0.05), 0 12px 28px rgba(0, 0, 0, 0.14);
          --cta-bg: #111318;
          --cta-fg: #ffffff;
          --close-hover: rgba(0, 0, 0, 0.06);
          position: fixed;
          width: ${CARD_WIDTH}px;
          max-width: calc(100vw - 16px);
          font-family: inherit;
          font-size: 11.5px;
          line-height: 1.38;
          -webkit-font-smoothing: antialiased;
          border-radius: 10px;
          background: var(--bg);
          color: var(--fg);
          border: 1px solid var(--line);
          box-shadow: var(--shadow);
          overflow: hidden;
          opacity: 0;
          transform: scale(0.97) translateX(-4px);
          pointer-events: none;
          visibility: hidden;
          transition:
            opacity 130ms cubic-bezier(0.32, 0, 0.67, 0),
            transform 130ms cubic-bezier(0.32, 0, 0.67, 0),
            visibility 0s linear 130ms;
        }
        .card[data-side="left"] {
          transform: scale(0.97) translateX(4px);
        }
        .card[data-theme="dark"] {
          --bg: #14151a;
          --fg: #f4f4f5;
          --muted: #a1a1aa;
          --line: rgba(255, 255, 255, 0.11);
          --foot-bg: #1a1c22;
          --shadow: 0 4px 10px rgba(0, 0, 0, 0.35), 0 16px 34px rgba(0, 0, 0, 0.56);
          --cta-bg: #f4f4f5;
          --cta-fg: #0b0c0f;
          --close-hover: rgba(255, 255, 255, 0.09);
        }
        .card.is-open {
          opacity: 1;
          transform: scale(1) translateX(0);
          pointer-events: auto;
          visibility: visible;
          transition:
            opacity 150ms cubic-bezier(0.22, 1, 0.36, 1),
            transform 180ms cubic-bezier(0.22, 1, 0.36, 1),
            visibility 0s linear 0s;
        }
        .head {
          display: flex;
          align-items: center;
          gap: 7px;
          padding: 6px 8px 6px 9px;
          border-bottom: 1px solid var(--line);
        }
        .grade {
          width: 28px;
          height: 28px;
          border-radius: 7px;
          display: grid;
          place-items: center;
          font-size: 14px;
          font-weight: 700;
          flex-shrink: 0;
          background: rgba(59, 130, 246, 0.1);
          color: #1d4ed8;
        }
        .grade[data-grade="D"], .grade[data-grade="F"] { background: rgba(239, 68, 68, 0.12); color: #b91c1c; }
        .grade[data-grade="C"] { background: rgba(245, 158, 11, 0.15); color: #92400e; }
        .grade[data-grade="A"], .grade[data-grade="B"] { background: rgba(16, 185, 129, 0.13); color: #047857; }
        .grade[data-grade="N/A"] { background: rgba(100, 116, 139, 0.13); color: #475569; font-size: 10px; }
        .card[data-theme="dark"] .grade[data-grade="D"],
        .card[data-theme="dark"] .grade[data-grade="F"] { background: rgba(248, 113, 113, 0.18); color: #fca5a5; }
        .card[data-theme="dark"] .grade[data-grade="C"] { background: rgba(251, 191, 36, 0.17); color: #fcd34d; }
        .card[data-theme="dark"] .grade[data-grade="A"],
        .card[data-theme="dark"] .grade[data-grade="B"] { background: rgba(52, 211, 153, 0.17); color: #6ee7b7; }
        .card[data-theme="dark"] .grade[data-grade="N/A"] { background: rgba(148, 163, 184, 0.18); color: #cbd5e1; }
        .hcopy { min-width: 0; flex: 1; }
        .hrow { display: flex; align-items: center; gap: 5px; min-width: 0; }
        .htitle {
          font-size: 11.5px;
          font-weight: 600;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .tosdr {
          font-size: 9.5px;
          font-weight: 600;
          color: #1d4ed8;
          background: rgba(37, 99, 235, 0.1);
          padding: 1px 4.5px;
          border-radius: 4px;
          flex-shrink: 0;
        }
        .card[data-theme="dark"] .tosdr { color: #93c5fd; background: rgba(96, 165, 250, 0.16); }
        .hsub {
          font-size: 10.5px;
          color: var(--muted);
          font-variant-numeric: tabular-nums;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .close {
          appearance: none;
          border: 0;
          background: transparent;
          color: var(--muted);
          width: 20px;
          height: 20px;
          border-radius: 5px;
          font-size: 14px;
          line-height: 1;
          cursor: pointer;
          display: grid;
          place-items: center;
          flex-shrink: 0;
        }
        .close:hover { background: var(--close-hover); color: var(--fg); }
        .close:focus-visible, .open-btn:focus-visible, .snooze:focus-visible {
          outline: 2px solid #2563eb;
          outline-offset: 1px;
        }
        .body { padding: 8px 10px; }
        .loading { display: flex; align-items: center; gap: 7px; font-size: 11.5px; color: var(--muted); padding: 2px 0; }
        .dot { width: 5.5px; height: 5.5px; border-radius: 50%; background: #2563eb; animation: p 1.1s ease-in-out infinite; }
        @keyframes p { 0%, 100% { opacity: 1; } 50% { opacity: 0.25; } }
        .err { margin: 0; font-size: 11.5px; color: #b91c1c; }
        .card[data-theme="dark"] .err { color: #fca5a5; }
        .hline {
          font-size: 12px;
          font-weight: 600;
          line-height: 1.3;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          margin-bottom: 5px;
        }
        .points { display: flex; flex-direction: column; gap: 3px; }
        .pt {
          display: flex;
          align-items: baseline;
          gap: 5px;
          font-size: 11.5px;
          line-height: 1.3;
          color: var(--fg);
          opacity: 0.92;
        }
        .pt-text { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
        .pt-mark { font-weight: 700; font-size: 10.5px; width: 10px; text-align: center; flex-shrink: 0; }
        .pt[data-sev="high"] .pt-mark { color: #b91c1c; }
        .pt[data-sev="medium"] .pt-mark { color: #92400e; }
        .pt[data-sev="good"] .pt-mark { color: #047857; }
        .card[data-theme="dark"] .pt[data-sev="high"] .pt-mark { color: #f87171; }
        .card[data-theme="dark"] .pt[data-sev="medium"] .pt-mark { color: #fbbf24; }
        .card[data-theme="dark"] .pt[data-sev="good"] .pt-mark { color: #34d399; }
        .foot {
          display: flex;
          align-items: center;
          gap: 6px;
          padding: 6px 8px 6px 10px;
          background: var(--foot-bg);
          border-top: 1px solid var(--line);
        }
        .prov {
          font-size: 10px;
          color: var(--muted);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          min-width: 0;
          flex: 1;
        }
        .snooze {
          appearance: none;
          border: 0;
          background: transparent;
          color: var(--muted);
          font: inherit;
          font-size: 10px;
          padding: 2px 3px;
          cursor: pointer;
          flex-shrink: 0;
        }
        .snooze:hover { color: var(--fg); text-decoration: underline; }
        .open-btn {
          appearance: none;
          border: 0;
          border-radius: 6px;
          background: var(--cta-bg);
          color: var(--cta-fg);
          font: inherit;
          font-size: 11px;
          font-weight: 600;
          padding: 4px 8px;
          cursor: pointer;
          white-space: nowrap;
          flex-shrink: 0;
          transition: transform 90ms cubic-bezier(0.22, 1, 0.36, 1), opacity 120ms ease;
        }
        .open-btn:hover { opacity: 0.9; }
        .open-btn:active { transform: scale(0.96); }
        @media (prefers-reduced-motion: reduce) {
          .card, .open-btn { transition: none !important; }
          .dot { animation: none !important; }
        }
      </style>
      <div class="card" role="dialog" aria-label="Clause summary preview"></div>
    `;

    const card = shadow.querySelector('.card');
    card.addEventListener('mouseenter', () => {
      if (hoverCloseTimer) clearTimeout(hoverCloseTimer);
    });
    card.addEventListener('mouseleave', () => {
      scheduleHoverClose();
    });
    card.addEventListener('focusin', () => {
      if (hoverCloseTimer) clearTimeout(hoverCloseTimer);
    });

    document.documentElement.appendChild(host);
    hoverCardShadow = shadow;
    return shadow;
  }

  function positionCardBesideAnchor(card, anchorEl) {
    const rect = anchorEl.getBoundingClientRect();
    const modal = anchorEl.closest('[role="dialog"], [aria-modal="true"], form');
    const modalRect = modal ? modal.getBoundingClientRect() : null;
    const estH = Math.max(card.offsetHeight || 140, 120);
    const gap = 10;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left;
    let side = 'right';
    let origin = 'left center';

    if (modalRect && modalRect.width < vw - CARD_WIDTH - 28) {
      if (modalRect.right + gap + CARD_WIDTH <= vw - 8) {
        left = modalRect.right + gap;
        side = 'right';
        origin = 'left center';
      } else if (modalRect.left - gap - CARD_WIDTH >= 8) {
        left = modalRect.left - gap - CARD_WIDTH;
        side = 'left';
        origin = 'right center';
      }
    }

    if (left === undefined) {
      if (rect.right + gap + CARD_WIDTH <= vw - 8) {
        left = rect.right + gap;
        side = 'right';
        origin = 'left center';
      } else if (rect.left - gap - CARD_WIDTH >= 8) {
        left = rect.left - gap - CARD_WIDTH;
        side = 'left';
        origin = 'right center';
      } else {
        left = Math.max(8, Math.min(vw - CARD_WIDTH - 8, rect.left));
        side = rect.left > vw / 2 ? 'left' : 'right';
        origin = rect.left > vw / 2 ? 'top right' : 'top left';
      }
    }

    let top = rect.top - 16;
    if (top + estH > vh - 10) top = Math.max(10, vh - estH - 10);
    if (top < 10) top = 10;

    card.dataset.side = side;
    card.style.transformOrigin = origin;
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }

  function setPillHiddenForCard(hidden) {
    const pillHost = document.getElementById(PILL_HOST_ID);
    if (!pillHost) return;
    if (pillHideTimer) {
      clearTimeout(pillHideTimer);
      pillHideTimer = null;
    }
    if (hidden) {
      pillHost.style.opacity = '0';
      pillHost.style.pointerEvents = 'none';
      pillHost.style.transform = 'translateY(6px) scale(0.96)';
      pillHost.style.transition = prefersReducedMotion()
        ? 'none'
        : 'opacity 130ms cubic-bezier(0.32, 0, 0.67, 0), transform 140ms cubic-bezier(0.32, 0, 0.67, 0)';
      pillHideTimer = setTimeout(() => {
        pillHost.style.visibility = 'hidden';
        pillHideTimer = null;
      }, prefersReducedMotion() ? 0 : 140);
    } else {
      pillHost.style.visibility = 'visible';
      pillHost.style.opacity = '1';
      pillHost.style.pointerEvents = 'auto';
      pillHost.style.transform = '';
      pillHost.style.transition = prefersReducedMotion()
        ? 'none'
        : 'opacity 160ms cubic-bezier(0.22, 1, 0.36, 1), transform 180ms cubic-bezier(0.22, 1, 0.36, 1)';
    }
  }

  function closeHoverCard({ restoreFocus = false } = {}) {
    if (currentHoverBadgeBtn) {
      currentHoverBadgeBtn.setAttribute('aria-expanded', 'false');
    }
    const prevBadge = currentHoverBadgeBtn;
    const shouldRestore = restoreFocus && openedViaActivation && prevBadge?.isConnected;
    if (hoverCardShadow) {
      const card = hoverCardShadow.querySelector('.card');
      if (card) card.classList.remove('is-open');
    }
    currentHoverAnchor = null;
    currentHoverBadgeBtn = null;
    openedViaActivation = false;
    setPillHiddenForCard(false);
    if (shouldRestore) prevBadge.focus();
  }

  function scheduleHoverClose() {
    if (hoverCloseTimer) clearTimeout(hoverCloseTimer);
    hoverCloseTimer = setTimeout(() => closeHoverCard(), 280);
  }

  function renderLinkHoverCard(anchorEl, item, stateObj) {
    const shadow = ensureHoverCardHost();
    const card = shadow.querySelector('.card');
    if (!card) return;

    const isDark = isElementDarkBackground(anchorEl);
    card.dataset.theme = isDark ? 'dark' : 'light';

    let domain = '';
    try { domain = new URL(item.url).hostname.replace(/^www\./, ''); } catch {}

    let gradeBadge = '§';
    let gradeAttr = '';
    let subLine = domain || 'Preview';
    let tosdrHtml = '';
    let bodyHtml = '';
    let provText = '';

    if (stateObj.loading) {
      bodyHtml = `<div class="loading"><span class="dot"></span><span>Reading ${escapeHtml(item.docType)}…</span></div>`;
    } else if (stateObj.error) {
      bodyHtml = `<p class="err">${escapeHtml(stateObj.error)}</p>`;
    } else if (stateObj.brief) {
      const b = stateObj.brief;
      const isUngraded = b.grade === 'N/A';
      gradeBadge = isUngraded ? '?' : b.grade;
      gradeAttr = b.grade;
      subLine = isUngraded ? 'No grade' : `${b.score} concern · ${b.gradeLabel}`;
      if (b.tosdr && b.tosdr.grade && b.tosdr.grade !== 'N/A') {
        tosdrHtml = `<span class="tosdr">ToS;DR ${escapeHtml(b.tosdr.grade)}</span>`;
      }

      const pts = (b.bottomLine || (b.quickTags || []).map((t) => ({ severity: t.severity, text: t.label }))).slice(0, 2);
      const ptsHtml = pts
        .map((p) => {
          const mark = p.severity === 'high' ? '×' : p.severity === 'medium' ? '!' : '✓';
          return `<div class="pt" data-sev="${escapeHtml(p.severity)}"><span class="pt-mark">${mark}</span><span class="pt-text">${escapeHtml(p.text)}</span></div>`;
        })
        .join('');

      const headlineText = isUngraded && (!b.headline || b.headline === 'N/A')
        ? 'Unsupported language — open directly.'
        : b.headline;

      bodyHtml = `
        <div class="hline" title="${escapeHtml(headlineText)}">${escapeHtml(headlineText)}</div>
        ${ptsHtml ? `<div class="points">${ptsHtml}</div>` : ''}
      `;

      const provParts = [formatEngineLabel(b.engine)];
      if (b.tosdr && b.tosdr.grade && b.tosdr.grade !== 'N/A') {
        provParts.push(`ToS;DR ${b.tosdr.grade}`);
      }
      provText = provParts.join(' · ');
    }

    card.innerHTML = `
      <div class="head">
        <div class="grade" data-grade="${escapeHtml(gradeAttr)}">${escapeHtml(gradeBadge)}</div>
        <div class="hcopy">
          <div class="hrow">
            <span class="htitle">${escapeHtml(item.docType)}</span>
            ${tosdrHtml}
          </div>
          <div class="hsub">${escapeHtml(subLine)}</div>
        </div>
        <button type="button" class="close" aria-label="Close">×</button>
      </div>
      <div class="body">${bodyHtml}</div>
      <div class="foot">
        <span class="prov" title="${escapeHtml(provText || domain)}">${escapeHtml(provText || domain)}</span>
        <button type="button" class="snooze">Snooze</button>
        <button type="button" class="open-btn">Open →</button>
      </div>
    `;

    card.querySelector('.close')?.addEventListener('click', () => closeHoverCard({ restoreFocus: true }));
    card.querySelector('.snooze')?.addEventListener('click', () => {
      const host = location.hostname.replace(/^www\./, '').toLowerCase();
      chrome.runtime.sendMessage({ type: 'SNOOZE_DOMAIN', domain: host }).catch(() => {});
      isSiteSnoozed = true;
      linkPopupsEnabled = false;
      pillDismissedForPage = true;
      clearTimeout(rescanTimer);
      if (rescanIdleId !== null && typeof cancelIdleCallback === 'function') {
        cancelIdleCallback(rescanIdleId);
        rescanIdleId = null;
      }
      clearTimeout(hoverOpenTimer);
      clearTimeout(hoverCloseTimer);
      observer?.disconnect();
      closeHoverCard();
      removePill();
      badgeByUrl.clear();
      document.querySelectorAll(`[${LINK_BADGE_ATTR}]`).forEach((b) => b.remove());
    });

    const openBtn = card.querySelector('.open-btn');
    openBtn?.addEventListener('click', async () => {
      const resp = await sendOpenSidepanel({ mode: 'consent', targetUrl: item.url });
      if (resp?.ok) {
        closeHoverCard();
      } else {
        openBtn.textContent = 'Click § in toolbar';
        setTimeout(() => {
          if (openBtn.isConnected) openBtn.textContent = 'Open →';
        }, 2200);
      }
    });

    card.classList.add('is-open');
    scrollStartY = window.scrollY;
    setPillHiddenForCard(true);
    positionCardBesideAnchor(card, anchorEl);

    if (openedViaActivation && openBtn) {
      openBtn.focus({ preventScroll: true });
    }
  }

  async function openLinkCardFor(anchorEl, item, { viaActivation = false, badgeBtn = null } = {}) {
    if (!linkPopupsEnabled) return;
    if (currentHoverBadgeBtn && currentHoverBadgeBtn !== badgeBtn) {
      currentHoverBadgeBtn.setAttribute('aria-expanded', 'false');
    }
    currentHoverAnchor = anchorEl;
    currentHoverBadgeBtn = badgeBtn || currentHoverBadgeBtn;
    openedViaActivation = viaActivation;
    if (currentHoverBadgeBtn) currentHoverBadgeBtn.setAttribute('aria-expanded', 'true');

    const cached = briefCacheByUrl.get(item.url);
    if (cached) {
      renderLinkHoverCard(anchorEl, item, { brief: cached });
      return;
    }
    renderLinkHoverCard(anchorEl, item, { loading: true });
    try {
      const brief = await loadQuickBrief(item.url, item.docType);
      if (currentHoverAnchor === anchorEl) {
        renderLinkHoverCard(anchorEl, item, { brief });
      }
    } catch (err) {
      if (currentHoverAnchor === anchorEl) {
        renderLinkHoverCard(anchorEl, item, { error: err?.message || 'Unable to preview link.' });
      }
    }
  }

  function createBadgeHost(item, cached, isDark) {
    const host = document.createElement('span');
    host.setAttribute(LINK_BADGE_ATTR, '1');
    host.dataset.clauseUrl = item.url;
    host.dataset.clauseDoc = item.docType;
    host.dataset.clauseDark = isDark ? '1' : '0';

    const shadow = host.attachShadow({ mode: 'open' });
    const c = gradeColors(cached?.grade, isDark);

    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          display: inline-flex;
          vertical-align: middle;
          margin-left: 4px;
        }
        button {
          all: unset;
          box-sizing: border-box;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          height: 16px;
          padding: 0 4.5px;
          border-radius: 4px;
          border: 1px solid var(--bd);
          background: var(--bg);
          color: var(--fg);
          font-family: "Segoe UI Variable", "Segoe UI", -apple-system, system-ui, sans-serif;
          font-size: 10px;
          font-weight: 700;
          line-height: 1;
          font-variant-numeric: tabular-nums;
          cursor: pointer;
          opacity: 0.9;
          transition: transform 110ms cubic-bezier(0.22, 1, 0.36, 1), opacity 110ms ease;
        }
        button:hover {
          opacity: 1;
          transform: scale(1.04);
        }
        button:active {
          transform: scale(0.95);
          transition-duration: 80ms;
        }
        button:focus-visible {
          outline: 2px solid var(--fg);
          outline-offset: 1px;
          opacity: 1;
        }
        @media (prefers-reduced-motion: reduce) {
          button { transition: none !important; }
        }
      </style>
      <button type="button" aria-expanded="false"></button>
    `;

    const btn = shadow.querySelector('button');
    btn.style.setProperty('--bg', c.bg);
    btn.style.setProperty('--fg', c.fg);
    btn.style.setProperty('--bd', c.border);
    btn.textContent = formatBadgeText(cached?.grade);
    btn.title = formatBadgeTitle(cached?.grade);
    btn.setAttribute('aria-label', `${formatBadgeTitle(cached?.grade)} (${item.docType})`);

    btn.addEventListener('mouseenter', () => {
      if (hoverCloseTimer) clearTimeout(hoverCloseTimer);
      if (hoverOpenTimer) clearTimeout(hoverOpenTimer);
      hoverOpenTimer = setTimeout(() => openLinkCardFor(host, item, { viaActivation: false, badgeBtn: btn }), 180);
    });
    btn.addEventListener('mouseleave', () => {
      if (hoverOpenTimer) clearTimeout(hoverOpenTimer);
      scheduleHoverClose();
    });
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      clearTimeout(hoverOpenTimer);
      clearTimeout(hoverCloseTimer);
      openLinkCardFor(host, item, { viaActivation: true, badgeBtn: btn });
    });
    btn.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        clearTimeout(hoverOpenTimer);
        clearTimeout(hoverCloseTimer);
        openLinkCardFor(host, item, { viaActivation: true, badgeBtn: btn });
      }
    });

    return host;
  }

  function attachLinkSidePopups(anchorItems) {
    if (!linkPopupsEnabled) return;

    const toPreRate = [];
    for (const item of anchorItems) {
      const a = item.el;
      if (!a) continue;

      const onLinkEnter = () => {
        if (hoverCloseTimer) clearTimeout(hoverCloseTimer);
        if (hoverOpenTimer) clearTimeout(hoverOpenTimer);
        hoverOpenTimer = setTimeout(() => openLinkCardFor(a, item, { viaActivation: false }), 260);
      };
      const onLinkLeave = () => {
        if (hoverOpenTimer) clearTimeout(hoverOpenTimer);
        scheduleHoverClose();
      };

      if (!boundLinks.has(a)) {
        boundLinks.add(a);
        a.addEventListener('mouseenter', onLinkEnter);
        a.addEventListener('mouseleave', onLinkLeave);
      }

      if (item.nearConsent && !a.nextElementSibling?.hasAttribute?.(LINK_BADGE_ATTR)) {
        const isDark = isElementDarkBackground(a);
        const cached = briefCacheByUrl.get(item.url);
        const badgeHost = createBadgeHost(item, cached, isDark);

        a.insertAdjacentElement('afterend', badgeHost);
        if (!badgeByUrl.has(item.url)) badgeByUrl.set(item.url, []);
        badgeByUrl.get(item.url).push(badgeHost);

        if (!cached && pagePreRatedCount < 4) {
          pagePreRatedCount += 1;
          toPreRate.push(item);
        }
      }
    }

    for (const item of toPreRate) {
      loadQuickBrief(item.url, item.docType).catch(() => {});
    }
  }

  function removePill() {
    if (pillHideTimer) {
      clearTimeout(pillHideTimer);
      pillHideTimer = null;
    }
    const existing = document.getElementById(PILL_HOST_ID);
    if (existing) existing.remove();
  }

  function renderFloatingPill(detection) {
    if (pillDismissedForPage || !autoPillEnabled || isSiteSnoozed) return;
    if (document.getElementById(PILL_HOST_ID)) return;

    const host = document.createElement('div');
    host.id = PILL_HOST_ID;
    host.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:2147483646;display:block;';
    const shadow = host.attachShadow({ mode: 'open' });

    const isConsent = detection.kind === 'consent';
    const count = detection.consentLinks.length;
    const chipLabel = isConsent
      ? `${count} ${count === 1 ? 'policy' : 'policies'}`
      : detection.docType === 'Terms of Service'
        ? 'Terms ready'
        : detection.docType === 'Privacy Policy'
          ? 'Privacy ready'
          : 'Policy ready';
    const isDark = isElementDarkBackground(document.body || document.documentElement);

    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          display: block;
          font-family: "Segoe UI Variable", "Segoe UI", -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
        }
        .pill {
          --bg: rgba(255, 255, 255, 0.96);
          --fg: #111318;
          --muted: #5b606b;
          --bd: rgba(15, 23, 42, 0.12);
          --mark-bg: #111318;
          --mark-fg: #ffffff;
          --hover-bg: rgba(0, 0, 0, 0.06);
          display: inline-flex;
          align-items: center;
          height: 28px;
          gap: 5px;
          padding: 3px 4px 3px 5px;
          border-radius: 8px;
          background: var(--bg);
          color: var(--fg);
          border: 1px solid var(--bd);
          box-shadow: 0 2px 6px rgba(0, 0, 0, 0.06), 0 8px 18px rgba(0, 0, 0, 0.1);
          font-family: inherit;
          font-size: 11.5px;
          opacity: 0.92;
          backdrop-filter: blur(8px);
          transition: opacity 140ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1);
          animation: in 180ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .pill:hover { opacity: 1; }
        .pill[data-theme="dark"] {
          --bg: rgba(20, 21, 26, 0.94);
          --fg: #f4f4f5;
          --muted: #a1a1aa;
          --bd: rgba(255, 255, 255, 0.13);
          --mark-bg: #f4f4f5;
          --mark-fg: #0b0c0f;
          --hover-bg: rgba(255, 255, 255, 0.09);
          box-shadow: 0 4px 10px rgba(0, 0, 0, 0.35), 0 10px 22px rgba(0, 0, 0, 0.5);
        }
        @keyframes in {
          from { opacity: 0; transform: translateY(6px) scale(0.96); }
          to { opacity: 0.92; transform: translateY(0) scale(1); }
        }
        .open {
          appearance: none;
          border: 0;
          background: transparent;
          color: inherit;
          font: inherit;
          font-weight: 600;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 0 2px 0 0;
          cursor: pointer;
          white-space: nowrap;
        }
        .open:active { transform: scale(0.97); }
        .mark {
          width: 18px;
          height: 18px;
          border-radius: 5px;
          background: var(--mark-bg);
          color: var(--mark-fg);
          display: grid;
          place-items: center;
          font-weight: 700;
          font-size: 11px;
          flex-shrink: 0;
        }
        .close {
          appearance: none;
          border: 0;
          background: transparent;
          color: var(--muted);
          width: 20px;
          height: 20px;
          border-radius: 5px;
          cursor: pointer;
          font-size: 13px;
          line-height: 1;
          display: grid;
          place-items: center;
        }
        .close:hover { background: var(--hover-bg); color: var(--fg); }
        .open:focus-visible, .close:focus-visible { outline: 2px solid #2563eb; outline-offset: 1px; border-radius: 4px; }
        @media (prefers-reduced-motion: reduce) {
          .pill { animation: none !important; transition: none !important; }
        }
      </style>
      <div class="pill" data-theme="${isDark ? 'dark' : 'light'}" role="region" aria-label="Clause fine print assistant">
        <button class="open" type="button" aria-label="Open Clause side panel">
          <span class="mark" aria-hidden="true">§</span>
          <span class="label">${escapeHtml(chipLabel)}</span>
        </button>
        <button class="close" type="button" aria-label="Dismiss">×</button>
      </div>
    `;

    const openBtn = shadow.querySelector('.open');
    const labelEl = shadow.querySelector('.label');
    openBtn.addEventListener('click', async () => {
      const targetUrl = isConsent ? detection.consentLinks[0]?.url || '' : '';
      const resp = await sendOpenSidepanel({
        mode: isConsent ? 'consent' : 'page',
        targetUrl
      });
      if (resp?.ok) {
        removePill();
      } else {
        labelEl.textContent = 'Click § in toolbar';
        setTimeout(() => {
          if (labelEl.isConnected) labelEl.textContent = chipLabel;
        }, 2200);
      }
    });

    shadow.querySelector('.close').addEventListener('click', () => {
      pillDismissedForPage = true;
      removePill();
    });

    document.documentElement.appendChild(host);
    if (currentHoverAnchor) {
      setPillHiddenForCard(true);
    }
  }

  function clearHighlights() {
    if (activeHighlightAnim) {
      try { activeHighlightAnim.cancel(); } catch {}
      activeHighlightAnim = null;
    }
    document.querySelectorAll(`[${HIGHLIGHT_ATTR}]`).forEach((el) => {
      el.removeAttribute(HIGHLIGHT_ATTR);
      el.style.removeProperty('outline');
      el.style.removeProperty('outline-offset');
      el.style.removeProperty('background-color');
      el.style.removeProperty('border-radius');
      el.style.removeProperty('scroll-margin-top');
    });
  }

  function locateAndHighlightQuote(quote, severity = 'medium') {
    clearHighlights();
    const cleanQuote = String(quote || '').replace(/\s+/g, ' ').trim();
    if (cleanQuote.length < 12) return false;

    const palette =
      severity === 'high'
        ? { bg: 'rgba(239, 68, 68, 0.14)', pulse: 'rgba(239, 68, 68, 0.28)', border: '#b91c1c' }
        : severity === 'good'
          ? { bg: 'rgba(16, 185, 129, 0.14)', pulse: 'rgba(16, 185, 129, 0.26)', border: '#047857' }
          : { bg: 'rgba(37, 99, 235, 0.12)', pulse: 'rgba(37, 99, 235, 0.25)', border: '#1d4ed8' };

    const needles = [
      cleanQuote.toLowerCase(),
      cleanQuote.slice(0, 90).toLowerCase(),
      cleanQuote.slice(0, 52).toLowerCase()
    ].filter((n) => n.length >= 16);

    const blocks = Array.from(document.querySelectorAll('p, li, td, dd, blockquote, div, section'));
    let bestEl = null;
    let bestLen = Infinity;

    for (const el of blocks) {
      if (el.closest(`#${PILL_HOST_ID}, #${LINK_CARD_HOST_ID}`)) continue;
      if (!isLinkRendered(el)) continue;
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (text.length < 20 || text.length > 4500) continue;
      const lower = text.toLowerCase();

      for (const needle of needles) {
        if (lower.includes(needle) && text.length < bestLen) {
          bestEl = el;
          bestLen = text.length;
          break;
        }
      }
    }

    if (!bestEl) {
      const words = cleanQuote
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 5)
        .slice(0, 8);
      if (words.length >= 3) {
        let topHits = 0;
        for (const el of blocks) {
          if (el.closest(`#${PILL_HOST_ID}, #${LINK_CARD_HOST_ID}`)) continue;
          if (!isLinkRendered(el)) continue;
          const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
          if (text.length < 30 || text.length > 2600) continue;
          const lower = text.toLowerCase();
          let hits = 0;
          for (const w of words) if (lower.includes(w)) hits += 1;
          if (hits > topHits || (hits === topHits && hits >= 3 && text.length < bestLen)) {
            topHits = hits;
            bestEl = el;
            bestLen = text.length;
          }
        }
        if (topHits < 3) bestEl = null;
      }
    }

    if (!bestEl) return false;

    bestEl.setAttribute(HIGHLIGHT_ATTR, 'block');
    bestEl.style.backgroundColor = palette.bg;
    bestEl.style.outline = `2px solid ${palette.border}`;
    bestEl.style.outlineOffset = '3px';
    bestEl.style.borderRadius = '6px';
    bestEl.style.scrollMarginTop = '120px';
    bestEl.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'center' });

    if (!prefersReducedMotion() && typeof bestEl.animate === 'function') {
      activeHighlightAnim = bestEl.animate(
        [
          { backgroundColor: palette.bg, outlineOffset: '2px' },
          { backgroundColor: palette.pulse, outlineOffset: '5px' },
          { backgroundColor: palette.bg, outlineOffset: '3px' },
          { backgroundColor: palette.pulse, outlineOffset: '5px' },
          { backgroundColor: palette.bg, outlineOffset: '3px' }
        ],
        { duration: 1400, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
      );
      activeHighlightAnim.onfinish = () => {
        activeHighlightAnim = null;
      };
    }

    return true;
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && currentHoverAnchor) {
      closeHoverCard({ restoreFocus: true });
    }
  });

  window.addEventListener(
    'scroll',
    () => {
      if (!hoverCardShadow || !currentHoverAnchor) return;
      const card = hoverCardShadow.querySelector('.card.is-open');
      if (!card) return;
      if (Math.abs(window.scrollY - scrollStartY) > 24) {
        closeHoverCard();
        return;
      }
      requestAnimationFrame(() => {
        if (!currentHoverAnchor?.isConnected) {
          closeHoverCard();
          return;
        }
        positionCardBesideAnchor(card, currentHoverAnchor);
      });
    },
    { passive: true }
  );

  window.addEventListener(
    'resize',
    () => {
      if (!hoverCardShadow || !currentHoverAnchor) return;
      const card = hoverCardShadow.querySelector('.card.is-open');
      if (!card) return;
      if (!currentHoverAnchor.isConnected) {
        closeHoverCard();
        return;
      }
      positionCardBesideAnchor(card, currentHoverAnchor);
    },
    { passive: true }
  );

  function runScanPass() {
    if (isSiteSnoozed) return;
    lastScanAt = Date.now();
    const detection = detectPageKind();
    const signalKey = `${detection.kind}:${detection.docType}`;
    if (signalKey !== lastPageSignalKey) {
      lastPageSignalKey = signalKey;
      chrome.runtime.sendMessage({
        type: 'PAGE_SIGNAL',
        kind: detection.kind,
        docType: detection.docType
      }).catch(() => {});
    }

    if (linkPopupsEnabled && detection.anchorItems.length > 0) {
      attachLinkSidePopups(detection.anchorItems);
    }

    if (detection.kind !== 'none' && autoPillEnabled) {
      renderFloatingPill(detection);
    }
  }

  async function initDetection() {
    try {
      const resp = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
      const settings = resp?.settings;
      const host = location.hostname.replace(/^www\./, '').toLowerCase();
      isSiteSnoozed = Array.isArray(settings?.snoozedDomains) && settings.snoozedDomains.includes(host);
      linkPopupsEnabled = !isSiteSnoozed && settings?.applyPopups !== false;
      autoPillEnabled = !isSiteSnoozed && settings?.autoPill !== false;
    } catch {
      return;
    }

    runScanPass();
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return false;

    if (msg.type === 'EXTRACT_PAGE') {
      const detection = detectPageKind();
      const text = extractPageText();
      sendResponse({
        ok: true,
        url: location.href,
        domain: location.hostname.replace(/^www\./, ''),
        title: document.title || location.hostname,
        docType: detection.docType,
        kind: detection.kind,
        text,
        consentLinks: detection.consentLinks,
        allLinks: detection.allLinks
      });
      return true;
    }

    if (msg.type === 'LOCATE_QUOTE') {
      const found = locateAndHighlightQuote(msg.quote, msg.severity);
      sendResponse({ ok: true, found });
      return true;
    }

    if (msg.type === 'CLEAR_HIGHLIGHTS') {
      clearHighlights();
      sendResponse({ ok: true });
      return true;
    }

    return false;
  });

  function scheduleScan(minDelay = MIN_SCAN_INTERVAL_MS) {
    clearTimeout(rescanTimer);
    if (rescanIdleId !== null && typeof cancelIdleCallback === 'function') {
      cancelIdleCallback(rescanIdleId);
      rescanIdleId = null;
    }
    const elapsed = Date.now() - lastScanAt;
    const wait = Math.max(minDelay, MIN_SCAN_INTERVAL_MS - elapsed);
    rescanTimer = setTimeout(() => {
      rescanTimer = null;
      if (typeof requestIdleCallback === 'function') {
        rescanIdleId = requestIdleCallback(() => {
          rescanIdleId = null;
          runScanPass();
        }, { timeout: 500 });
      } else {
        runScanPass();
      }
    }, wait);
  }

  initDetection();

  // Handles BOTH route navigations AND in-place React/RNW SPA modals (e.g. Bluesky "Create account")
  let lastHref = location.href;
  observer = new MutationObserver((mutations) => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      pillDismissedForPage = false;
      pagePreRatedCount = 0;
      lastPageSignalKey = '';
      badgeByUrl.clear();
      document.querySelectorAll(`[${LINK_BADGE_ATTR}]`).forEach((b) => b.remove());
      closeHoverCard();
      removePill();
      scheduleScan(450);
      return;
    }

    let sawRelevantAddition = false;
    for (const m of mutations) {
      if (m.addedNodes.length === 0) continue;
      for (const node of m.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.id === PILL_HOST_ID || node.id === LINK_CARD_HOST_ID || node.hasAttribute?.(LINK_BADGE_ATTR)) continue;
        if (node.tagName === 'A' && (LEGAL_LINK_TEXT_RE.test(node.textContent || '') || LEGAL_URL_RE.test(node.getAttribute('href') || ''))) {
          sawRelevantAddition = true;
          break;
        }
        const links = node.querySelectorAll?.('a[href]');
        if (links && links.length > 0) {
          for (const a of links) {
            if (LEGAL_LINK_TEXT_RE.test(a.textContent || '') || LEGAL_URL_RE.test(a.getAttribute('href') || '')) {
              sawRelevantAddition = true;
              break;
            }
          }
          if (sawRelevantAddition) break;
        }
      }
      if (sawRelevantAddition) break;
    }

    if (sawRelevantAddition) {
      scheduleScan(MIN_SCAN_INTERVAL_MS);
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();
