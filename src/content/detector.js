(() => {
  if (globalThis.__CLAUSE_DETECTOR_LOADED__) return;
  globalThis.__CLAUSE_DETECTOR_LOADED__ = true;

  const PILL_HOST_ID = 'clause-fineprint-pill-host';
  const LINK_CARD_HOST_ID = 'clause-link-card-host';
  const LINK_BADGE_ATTR = 'data-clause-link-badge';
  const HIGHLIGHT_ATTR = 'data-clause-highlight';
  const MIN_SCAN_INTERVAL_MS = 450;
  const DOC_SELECTOR_PARAMS = new Set(['doc', 'page', 'type', 'policy', 'lang', 'section']);

  const LEGAL_URL_RE = /(?:^|\/|-|_)(terms|tos|terms-of-service|termsofservice|terms-of-use|termsofuse|terms-and-conditions|privacy|privacy-policy|privacypolicy|privacy-notice|candidate-privacy|applicant-privacy|legal|eula|user-agreement|cookie-policy|cookiepolicy|acceptable-use|subprocessors|dpa|billing-terms|community-guidelines)(?:$|\/|\.|_|-|\?)/i;
  const LEGAL_TITLE_RE = /\b(terms of service|terms of use|terms & conditions|terms and conditions|privacy policy|privacy notice|candidate privacy|user agreement|end user license|cookie policy|acceptable use policy|data processing)\b/i;
  const LEGAL_LINK_TEXT_RE = /\b(terms(?: of (?:service|use))?|terms & conditions|terms and conditions|privacy(?: policy| notice)?|candidate privacy|applicant privacy|cookie policy|user agreement|eula|legal notice|acceptable use|data policy|community guidelines)\b/i;
  const EXCLUDE_LINK_TEXT_RE = /\b(search terms|cookie settings|cookie preferences|manage cookies)\b/i;
  const CONSENT_CONTEXT_RE = /\b(agree|accept|acknowledge|consent|apply|submit|sign up|create(?: an| your)? account|register|continue|checkout|place order|start (?:free )?trial|by clicking|by continuing|by signing|by creating|by applying|by submitting|next|subscribe)\b/i;

  let pillDismissedForPage = false;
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
  let lastPageSignalKey = '';
  let pagePreRatedCount = 0;
  let observer = null;
  const briefCacheByUrl = new Map();
  const inFlightBriefs = new Map();
  const badgeByUrl = new Map();
  const boundLinks = new WeakSet();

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
      if (typeof a.checkVisibility === 'function' ? !a.checkVisibility() : a.offsetParent === null) continue;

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
    if (grade === 'D' || grade === 'F') return { bg: 'rgba(239,68,68,0.12)', fg: '#dc2626', border: 'rgba(220,38,38,0.34)' };
    if (grade === 'C') return { bg: 'rgba(245,158,11,0.14)', fg: '#b45309', border: 'rgba(180,83,9,0.36)' };
    if (grade === 'A' || grade === 'B') return { bg: 'rgba(16,185,129,0.13)', fg: '#059669', border: 'rgba(5,150,105,0.34)' };
    if (grade === 'N/A') return { bg: 'rgba(100,116,139,0.12)', fg: '#475569', border: 'rgba(71,85,105,0.32)' };
    return { bg: 'rgba(59,130,246,0.10)', fg: '#2563eb', border: 'rgba(37,99,235,0.28)' };
  }

  function formatBadgeText(grade) {
    if (grade === 'N/A') return '§ ?';
    return grade ? `§ ${grade}` : '§';
  }

  function formatBadgeTitle(grade) {
    if (grade === 'N/A') return 'Not graded (non-English or unsupported policy) — hover for details';
    return grade ? `Clause Grade ${grade} — hover for summary` : 'Hover to review fine print';
  }

  function formatEngineLabel(engine) {
    if (engine === 'opencode') return 'OpenCode AI';
    if (engine === 'byok') return 'BYOK AI';
    if (engine === 'heuristic') return 'Local heuristic';
    return engine ? String(engine) : 'Local heuristic';
  }

  function updateLinkBadge(url, grade) {
    const badges = badgeByUrl.get(url);
    if (!badges) return;
    const alive = [];
    for (const badge of badges) {
      if (!badge.isConnected) continue;
      alive.push(badge);
      const c = gradeColors(grade, badge.dataset.clauseDark === '1');
      badge.textContent = formatBadgeText(grade);
      badge.style.background = c.bg;
      badge.style.color = c.fg;
      badge.style.borderColor = c.border;
      badge.title = formatBadgeTitle(grade);
    }
    if (alive.length > 0) badgeByUrl.set(url, alive);
    else badgeByUrl.delete(url);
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
          color-scheme: light dark;
        }
        .card {
          position: fixed;
          width: 316px;
          max-width: calc(100vw - 20px);
          font-family: "Segoe UI Variable", "Segoe UI", -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
          font-size: 13px;
          line-height: 1.45;
          -webkit-font-smoothing: antialiased;
          border-radius: 14px;
          background: #ffffff;
          color: #111318;
          border: 1px solid rgba(15, 23, 42, 0.09);
          box-shadow:
            0 2px 4px rgba(0, 0, 0, 0.05),
            0 14px 32px rgba(0, 0, 0, 0.14);
          overflow: hidden;
          opacity: 0;
          transform: translateY(4px) scale(0.97);
          pointer-events: none;
          visibility: hidden;
          transition: opacity 150ms cubic-bezier(0.22, 1, 0.36, 1), transform 180ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 180ms;
        }
        .card.is-open {
          opacity: 1;
          transform: translateY(0) scale(1);
          pointer-events: auto;
          visibility: visible;
          transition: opacity 150ms cubic-bezier(0.22, 1, 0.36, 1), transform 190ms cubic-bezier(0.22, 1, 0.36, 1), visibility 0s linear 0s;
        }
        .head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 10px 12px;
          border-bottom: 1px solid rgba(15, 23, 42, 0.07);
        }
        .head-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
        .seal {
          width: 22px;
          height: 22px;
          border-radius: 6px;
          background: #111318;
          color: #ffffff;
          font-weight: 700;
          font-size: 12px;
          display: grid;
          place-items: center;
          flex-shrink: 0;
        }
        .head-title { font-size: 12.5px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .head-domain { font-size: 11px; color: #71717a; }
        .close {
          appearance: none;
          border: 0;
          background: transparent;
          color: #71717a;
          width: 24px;
          height: 24px;
          border-radius: 6px;
          font-size: 15px;
          cursor: pointer;
          display: grid;
          place-items: center;
        }
        .close:hover { background: rgba(0, 0, 0, 0.06); color: #111318; }
        .body { padding: 12px; }
        .loading { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: #52525b; padding: 6px 0; }
        .dot { width: 6.5px; height: 6.5px; border-radius: 50%; background: #2563eb; animation: p 1.1s ease-in-out infinite; }
        @keyframes p { 0%, 100% { opacity: 1; } 50% { opacity: 0.25; } }
        .err { margin: 0; font-size: 12.5px; color: #dc2626; line-height: 1.45; }
        .verdict { display: flex; align-items: center; gap: 11px; margin-bottom: 10px; }
        .grade {
          width: 44px;
          height: 44px;
          border-radius: 10px;
          display: grid;
          place-items: center;
          font-size: 22px;
          font-weight: 700;
          flex-shrink: 0;
        }
        .grade[data-grade="D"], .grade[data-grade="F"] { background: rgba(239, 68, 68, 0.12); color: #dc2626; }
        .grade[data-grade="C"] { background: rgba(245, 158, 11, 0.14); color: #b45309; }
        .grade[data-grade="A"], .grade[data-grade="B"] { background: rgba(16, 185, 129, 0.13); color: #059669; }
        .grade[data-grade="N/A"] { background: rgba(100, 116, 139, 0.12); color: #475569; font-size: 14px; }
        .vcopy { min-width: 0; flex: 1; }
        .vscore {
          display: flex;
          align-items: center;
          gap: 6px;
          font-size: 12px;
          font-variant-numeric: tabular-nums;
          margin-bottom: 2px;
        }
        .vscore strong { font-size: 15px; }
        .denom { color: #71717a; }
        .tosdr {
          margin-left: auto;
          font-size: 11px;
          font-weight: 600;
          color: #2563eb;
          background: rgba(37, 99, 235, 0.1);
          padding: 1.5px 6px;
          border-radius: 5px;
        }
        .hline { font-size: 13px; font-weight: 600; line-height: 1.32; }
        .points { display: flex; flex-direction: column; gap: 5px; }
        .pt {
          display: flex;
          align-items: center;
          gap: 7px;
          font-size: 12.5px;
          line-height: 1.35;
          color: #27272a;
        }
        .pt-mark { font-weight: 700; font-size: 12px; width: 14px; text-align: center; flex-shrink: 0; }
        .pt[data-sev="high"] .pt-mark { color: #dc2626; }
        .pt[data-sev="medium"] .pt-mark { color: #d97706; }
        .pt[data-sev="good"] .pt-mark { color: #059669; }
        .prov {
          margin-top: 9px;
          padding-top: 7px;
          border-top: 1px solid rgba(15, 23, 42, 0.06);
          font-size: 11px;
          line-height: 1.25;
          color: #71717a;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .foot {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 9px 12px;
          background: #fafafa;
          border-top: 1px solid rgba(15, 23, 42, 0.07);
        }
        .snooze {
          appearance: none;
          border: 0;
          background: transparent;
          color: #71717a;
          font: inherit;
          font-size: 11.5px;
          cursor: pointer;
        }
        .snooze:hover { color: #111318; text-decoration: underline; }
        .open-btn {
          appearance: none;
          border: 0;
          border-radius: 7px;
          background: #111318;
          color: #ffffff;
          font: inherit;
          font-size: 12px;
          font-weight: 600;
          padding: 6px 11px;
          cursor: pointer;
          transition: transform 90ms cubic-bezier(0.22, 1, 0.36, 1), opacity 120ms ease;
        }
        .open-btn:hover { opacity: 0.9; }
        .open-btn:active { transform: scale(0.97); }
        @media (prefers-color-scheme: dark) {
          .card { background: #131316; color: #f4f4f5; border-color: rgba(255, 255, 255, 0.11); box-shadow: 0 18px 40px rgba(0, 0, 0, 0.6); }
          .head, .foot { border-color: rgba(255, 255, 255, 0.08); }
          .foot { background: #18181b; }
          .seal { background: #f4f4f5; color: #09090b; }
          .head-domain, .denom, .snooze, .close { color: #a1a1aa; }
          .pt { color: #e4e4e7; }
          .grade[data-grade="D"], .grade[data-grade="F"] { background: rgba(248, 113, 113, 0.16); color: #f87171; }
          .grade[data-grade="C"] { background: rgba(251, 191, 36, 0.16); color: #fbbf24; }
          .grade[data-grade="A"], .grade[data-grade="B"] { background: rgba(52, 211, 153, 0.16); color: #34d399; }
          .grade[data-grade="N/A"] { background: rgba(148, 163, 184, 0.18); color: #cbd5e1; }
          .prov { border-color: rgba(255, 255, 255, 0.07); color: #a1a1aa; }
          .open-btn { background: #f4f4f5; color: #09090b; }
          .close:hover { background: rgba(255, 255, 255, 0.08); color: #ffffff; }
        }
        @media (prefers-reduced-motion: reduce) { .card { transition: none; } }
      </style>
      <div class="card" role="dialog" aria-label="Clause fine-print review"></div>
    `;

    const card = shadow.querySelector('.card');
    card.addEventListener('mouseenter', () => {
      if (hoverCloseTimer) clearTimeout(hoverCloseTimer);
    });
    card.addEventListener('mouseleave', () => {
      scheduleHoverClose();
    });

    document.documentElement.appendChild(host);
    hoverCardShadow = shadow;
    return shadow;
  }

  function positionCardBesideAnchor(card, anchorEl) {
    const rect = anchorEl.getBoundingClientRect();
    const modal = anchorEl.closest('[role="dialog"], [aria-modal="true"], form');
    const modalRect = modal ? modal.getBoundingClientRect() : null;
    const cardW = 316;
    const estH = Math.max(card.offsetHeight || 205, 175);
    const gap = 14;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    // Anchor outside a modal/form's edge so the review card never covers signup buttons
    let left;
    if (modalRect && modalRect.width < vw - cardW - 40) {
      if (modalRect.right + gap + cardW <= vw - 10) {
        left = modalRect.right + gap;
      } else if (modalRect.left - gap - cardW >= 10) {
        left = modalRect.left - gap - cardW;
      }
    }
    if (left === undefined) {
      left = rect.right + gap;
      if (left + cardW > vw - 10) {
        if (rect.left - gap - cardW >= 10) left = rect.left - gap - cardW;
        else left = Math.max(10, Math.min(vw - cardW - 10, rect.left));
      }
    }

    let top = rect.top - 24;
    let maxBottom = vh - 12;
    const pillHost = document.getElementById(PILL_HOST_ID);
    if (pillHost) {
      const pr = pillHost.getBoundingClientRect();
      const overlapsX = left < pr.right + 8 && left + cardW > pr.left - 8;
      if (overlapsX && pr.top > estH + 24) {
        maxBottom = Math.min(maxBottom, pr.top - 12);
      }
    }
    if (top + estH > maxBottom) top = Math.max(12, maxBottom - estH);
    if (top < 12) top = 12;

    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }

  function setPillHiddenForCard(hidden) {
    const pillHost = document.getElementById(PILL_HOST_ID);
    if (!pillHost) return;
    if (hidden) {
      pillHost.style.opacity = '0';
      pillHost.style.pointerEvents = 'none';
      pillHost.style.transform = 'translateY(6px)';
      pillHost.style.transition = 'opacity 140ms ease, transform 160ms ease';
    } else {
      pillHost.style.opacity = '1';
      pillHost.style.pointerEvents = 'auto';
      pillHost.style.transform = '';
      pillHost.style.transition = 'opacity 160ms ease, transform 180ms ease';
    }
  }

  function closeHoverCard() {
    if (!hoverCardShadow) return;
    const card = hoverCardShadow.querySelector('.card');
    if (card) card.classList.remove('is-open');
    currentHoverAnchor = null;
    setPillHiddenForCard(false);
  }

  function scheduleHoverClose() {
    if (hoverCloseTimer) clearTimeout(hoverCloseTimer);
    hoverCloseTimer = setTimeout(closeHoverCard, 250);
  }

  function renderLinkHoverCard(anchorEl, item, stateObj) {
    const shadow = ensureHoverCardHost();
    const card = shadow.querySelector('.card');
    if (!card) return;

    let domain = '';
    try { domain = new URL(item.url).hostname.replace(/^www\./, ''); } catch {}

    let bodyHtml = '';
    if (stateObj.loading) {
      bodyHtml = `<div class="loading"><span class="dot"></span><span>Reading ${escapeHtml(item.docType)}…</span></div>`;
    } else if (stateObj.error) {
      bodyHtml = `<p class="err">${escapeHtml(stateObj.error)}</p>`;
    } else if (stateObj.brief) {
      const b = stateObj.brief;
      const isUngraded = b.grade === 'N/A';
      const tosdrHtml =
        b.tosdr && b.tosdr.grade && b.tosdr.grade !== 'N/A'
          ? `<span class="tosdr">ToS;DR ${escapeHtml(b.tosdr.grade)}</span>`
          : '';

      const pts = (b.bottomLine || (b.quickTags || []).map((t) => ({ severity: t.severity, text: t.label }))).slice(0, 3);
      const ptsHtml = pts
        .map((p) => {
          const mark = p.severity === 'high' ? '×' : p.severity === 'medium' ? '!' : '✓';
          return `<div class="pt" data-sev="${escapeHtml(p.severity)}"><span class="pt-mark">${mark}</span><span>${escapeHtml(p.text)}</span></div>`;
        })
        .join('');

      const scoreLine = isUngraded
        ? `<span class="denom">Not graded · Unsupported language</span>${tosdrHtml}`
        : `<strong>${escapeHtml(b.score)}</strong><span class="denom">/100 risk · ${escapeHtml(b.gradeLabel)}</span>${tosdrHtml}`;

      const headlineText = isUngraded && (!b.headline || b.headline === 'N/A')
        ? 'This policy could not be graded automatically (for example, non-English text). Open it to review directly.'
        : b.headline;

      const provParts = [formatEngineLabel(b.engine)];
      if (b.tosdr && b.tosdr.grade && b.tosdr.grade !== 'N/A') {
        provParts.push(`ToS;DR ${b.tosdr.grade}`);
      }
      const provHtml = `<div class="prov">${escapeHtml(provParts.join(' · '))}</div>`;

      bodyHtml = `
        <div class="verdict">
          <div class="grade" data-grade="${escapeHtml(b.grade)}">${escapeHtml(b.grade)}</div>
          <div class="vcopy">
            <div class="vscore">${scoreLine}</div>
            <div class="hline">${escapeHtml(headlineText)}</div>
          </div>
        </div>
        ${ptsHtml ? `<div class="points">${ptsHtml}</div>` : ''}
        ${provHtml}
      `;
    }

    card.innerHTML = `
      <div class="head">
        <div class="head-left">
          <span class="seal" aria-hidden="true">§</span>
          <div>
            <div class="head-title">${escapeHtml(item.docType)}</div>
            <div class="head-domain">${escapeHtml(domain)}</div>
          </div>
        </div>
        <button type="button" class="close" aria-label="Close">×</button>
      </div>
      <div class="body">${bodyHtml}</div>
      <div class="foot">
        <button type="button" class="snooze">Snooze site</button>
        <button type="button" class="open-btn">Full review →</button>
      </div>
    `;

    card.querySelector('.close')?.addEventListener('click', closeHoverCard);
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
    card.querySelector('.open-btn')?.addEventListener('click', () => {
      chrome.runtime.sendMessage({
        type: 'OPEN_SIDEPANEL',
        mode: 'consent',
        targetUrl: item.url
      });
      closeHoverCard();
    });

    card.classList.add('is-open');
    setPillHiddenForCard(true);
    positionCardBesideAnchor(card, anchorEl);
  }

  async function openLinkCardFor(anchorEl, item) {
    if (!linkPopupsEnabled) return;
    currentHoverAnchor = anchorEl;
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

  function attachLinkSidePopups(anchorItems) {
    if (!linkPopupsEnabled) return;

    const toPreRate = [];
    for (const item of anchorItems) {
      const a = item.el;
      if (!a) continue;

      const onEnter = () => {
        if (hoverCloseTimer) clearTimeout(hoverCloseTimer);
        if (hoverOpenTimer) clearTimeout(hoverOpenTimer);
        hoverOpenTimer = setTimeout(() => openLinkCardFor(a, item), 160);
      };
      const onLeave = () => {
        if (hoverOpenTimer) clearTimeout(hoverOpenTimer);
        scheduleHoverClose();
      };

      if (!boundLinks.has(a)) {
        boundLinks.add(a);
        a.addEventListener('mouseenter', onEnter);
        a.addEventListener('mouseleave', onLeave);
      }

      if (item.nearConsent && !a.nextElementSibling?.hasAttribute?.(LINK_BADGE_ATTR)) {
        const badge = document.createElement('button');
        badge.type = 'button';
        badge.setAttribute(LINK_BADGE_ATTR, '1');
        const isDark = isElementDarkBackground(a);
        badge.dataset.clauseDark = isDark ? '1' : '0';
        const cached = briefCacheByUrl.get(item.url);
        const c = gradeColors(cached?.grade, isDark);
        badge.textContent = formatBadgeText(cached?.grade);
        badge.title = formatBadgeTitle(cached?.grade);
        badge.style.cssText = [
          'display:inline-flex',
          'align-items:center',
          'justify-content:center',
          'margin-left:5px',
          'padding:1px 6px',
          'border-radius:5px',
          `border:1px solid ${c.border}`,
          `background:${c.bg}`,
          `color:${c.fg}`,
          'font-family:"Segoe UI Variable","Segoe UI",-apple-system,system-ui,sans-serif',
          'font-size:11px',
          'font-weight:700',
          'line-height:1.25',
          'vertical-align:middle',
          'cursor:pointer',
          'text-decoration:none'
        ].join(';');

        badge.addEventListener('mouseenter', onEnter);
        badge.addEventListener('mouseleave', onLeave);
        badge.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          clearTimeout(hoverOpenTimer);
          clearTimeout(hoverCloseTimer);
          openLinkCardFor(badge, item);
        });

        a.insertAdjacentElement('afterend', badge);
        if (!badgeByUrl.has(item.url)) badgeByUrl.set(item.url, []);
        badgeByUrl.get(item.url).push(badge);

        if (!cached && pagePreRatedCount < 4) {
          pagePreRatedCount += 1;
          toPreRate.push(item);
        }
      }
    }

    // Auto pre-rate consent links silently so badges show live Grades (§ D / § C) immediately!
    for (const item of toPreRate) {
      loadQuickBrief(item.url, item.docType).catch(() => {});
    }
  }

  function removePill() {
    const existing = document.getElementById(PILL_HOST_ID);
    if (existing) existing.remove();
  }

  function renderFloatingPill(detection) {
    if (pillDismissedForPage || !autoPillEnabled || isSiteSnoozed) return;
    if (document.getElementById(PILL_HOST_ID)) return;

    const host = document.createElement('div');
    host.id = PILL_HOST_ID;
    host.style.cssText = 'position:fixed;right:18px;bottom:18px;z-index:2147483646;display:block;';
    const shadow = host.attachShadow({ mode: 'open' });

    const isConsent = detection.kind === 'consent';
    const headline = isConsent
      ? `${detection.consentLinks.length} linked ${detection.consentLinks.length === 1 ? 'policy' : 'policies'} ready`
      : `${detection.docType} ready`;
    const ctaText = isConsent ? 'Review all' : 'Read summary';

    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          display: block;
          color-scheme: light dark;
        }
        .pill {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          padding: 6px 8px 6px 9px;
          border-radius: 12px;
          font-family: "Segoe UI Variable", "Segoe UI", -apple-system, BlinkMacSystemFont, system-ui, sans-serif;
          -webkit-font-smoothing: antialiased;
          background: #ffffff;
          color: #111318;
          border: 1px solid rgba(15, 23, 42, 0.11);
          box-shadow: 0 2px 6px rgba(0, 0, 0, 0.06), 0 12px 26px rgba(0, 0, 0, 0.12);
          font-size: 13px;
          animation: in 200ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        @media (prefers-color-scheme: dark) {
          .pill { background: #131316; color: #f4f4f5; border-color: rgba(255, 255, 255, 0.12); box-shadow: 0 12px 30px rgba(0, 0, 0, 0.55); }
          .mark { background: #f4f4f5; color: #09090b; }
          .meta, .close { color: #a1a1aa; }
          .cta { background: #f4f4f5; color: #09090b; }
          .close:hover { background: rgba(255, 255, 255, 0.08); color: #ffffff; }
        }
        @media (prefers-reduced-motion: reduce) { .pill { animation: none; } }
        @keyframes in { from { opacity: 0; transform: translateY(8px) scale(0.97); } to { opacity: 1; transform: translateY(0) scale(1); } }
        .mark {
          width: 26px;
          height: 26px;
          border-radius: 7px;
          background: #111318;
          color: #ffffff;
          display: grid;
          place-items: center;
          font-weight: 700;
          font-size: 14px;
          flex-shrink: 0;
        }
        .copy { display: flex; flex-direction: column; line-height: 1.2; padding-right: 2px; }
        .title { font-weight: 700; font-size: 13px; }
        .meta { font-size: 11.5px; color: #71717a; }
        .cta {
          appearance: none;
          border: 0;
          border-radius: 7px;
          background: #111318;
          color: #ffffff;
          font: inherit;
          font-weight: 600;
          font-size: 12px;
          padding: 6px 11px;
          cursor: pointer;
          white-space: nowrap;
        }
        .cta:active { transform: scale(0.97); }
        .close {
          appearance: none;
          border: 0;
          background: transparent;
          color: #71717a;
          width: 24px;
          height: 24px;
          border-radius: 6px;
          cursor: pointer;
          font-size: 15px;
          display: grid;
          place-items: center;
        }
        .close:hover { background: rgba(0, 0, 0, 0.06); color: #111318; }
      </style>
      <div class="pill" role="region" aria-label="Clause fine print assistant">
        <div class="mark" aria-hidden="true">§</div>
        <div class="copy">
          <span class="title">Clause</span>
          <span class="meta">${escapeHtml(headline)}</span>
        </div>
        <button class="cta" type="button">${escapeHtml(ctaText)}</button>
        <button class="close" type="button" aria-label="Dismiss">×</button>
      </div>
    `;

    shadow.querySelector('.cta').addEventListener('click', () => {
      const targetUrl = isConsent ? detection.consentLinks[0]?.url || '' : '';
      chrome.runtime.sendMessage({
        type: 'OPEN_SIDEPANEL',
        mode: isConsent ? 'consent' : 'page',
        targetUrl
      });
      removePill();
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
    document.querySelectorAll(`[${HIGHLIGHT_ATTR}]`).forEach((el) => {
      el.removeAttribute(HIGHLIGHT_ATTR);
      el.style.removeProperty('outline');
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
        ? { bg: 'rgba(239, 68, 68, 0.16)', border: '#dc2626' }
        : severity === 'good'
          ? { bg: 'rgba(16, 185, 129, 0.16)', border: '#059669' }
          : { bg: 'rgba(37, 99, 235, 0.16)', border: '#2563eb' };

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
      if (el.offsetParent === null) continue;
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
          if (el.offsetParent === null) continue;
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
    bestEl.style.borderRadius = '6px';
    bestEl.style.scrollMarginTop = '120px';
    bestEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return true;
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeHoverCard();
  });
  window.addEventListener('scroll', closeHoverCard, { passive: true });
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
