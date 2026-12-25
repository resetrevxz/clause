import { CATEGORY_MAP } from '../shared/types.js';
import { answerHeuristically } from '../shared/heuristic-engine.js';

const RING_CIRCUMFERENCE = 2 * Math.PI * 20;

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

const CATEGORY_ICONS = {
  privacy: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
  ai: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.8L20 10.7l-5 3.6L16.9 20 12 16.4 7.1 20 9 14.3 4 10.7l6.1-1.9L12 3z"/></svg>`,
  legal: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18"/><path d="M5 7h14"/><path d="M3 14l2-7 2 7a2 2 0 0 1-4 0z"/><path d="M17 14l2-7 2 7a2 2 0 0 1-4 0z"/></svg>`,
  billing: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="2" y1="10" x2="22" y2="10"/></svg>`,
  content: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`,
  account: `<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`
};

const SUN_ICON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>`;
const MOON_ICON = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`;

const BYOK_PRESETS = {
  groq: { endpoint: 'https://api.groq.com/openai/v1/chat/completions', model: 'llama-3.3-70b-versatile' },
  gemini: { endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', model: 'gemini-2.5-flash' },
  openrouter: { endpoint: 'https://openrouter.ai/api/v1/chat/completions', model: 'deepseek/deepseek-chat-v3-0324:free' }
};

const TAB_INDEX = { findings: 0, tldr: 1, ask: 2, history: 3 };
const RESTRICTED_URL_RE = /^(chrome|edge|about|chrome-extension|devtools|view-source):/i;
const CWS_HOST_RE = /^https:\/\/chromewebstore\.google\.com\//i;

const state = {
  activeTabId: null,
  lastTabId: null,
  lastTabUrl: '',
  lastOrigin: '',
  pageExtract: null,
  currentDoc: null,
  discoveredLinks: [],
  prefetchedByUrl: new Map(),
  analysis: null,
  selectedAxis: null,
  selectedSeverity: 'all',
  searchQuery: '',
  compactMode: true,
  expandedFindingIds: new Set(),
  reviewedFindingIds: new Set(),
  focusedClauseIdx: -1,
  activeTab: 'findings',
  settings: null,
  scanning: false,
  scanSeq: 0,
  settingsOpen: false,
  hasAnimatedDossier: false,
  retryHandler: null
};

const els = {
  domainLabel: document.getElementById('domainLabel'),
  copySummaryBtn: document.getElementById('copySummaryBtn'),
  rescanBtn: document.getElementById('rescanBtn'),
  themeBtn: document.getElementById('themeBtn'),
  settingsBtn: document.getElementById('settingsBtn'),
  docSwitcher: document.getElementById('docSwitcher'),
  statusBanner: document.getElementById('statusBanner'),
  statusBannerText: document.getElementById('statusBannerText'),
  retryLoadBtn: document.getElementById('retryLoadBtn'),

  emptyState: document.getElementById('emptyState'),
  emptyTitle: document.getElementById('emptyTitle'),
  emptyDesc: document.getElementById('emptyDesc'),
  discoveredLinksWrap: document.getElementById('discoveredLinksWrap'),
  discoveredLinksList: document.getElementById('discoveredLinksList'),
  scanAnywayBtn: document.getElementById('scanAnywayBtn'),
  togglePasteBtn: document.getElementById('togglePasteBtn'),
  pastePanel: document.getElementById('pastePanel'),
  pasteTextarea: document.getElementById('pasteTextarea'),
  analyzePasteBtn: document.getElementById('analyzePasteBtn'),

  dossierView: document.getElementById('dossierView'),
  verdictProgress: document.getElementById('verdictProgress'),
  gradeRing: document.getElementById('gradeRing'),
  ringArc: document.getElementById('ringArc'),
  gradeLetter: document.getElementById('gradeLetter'),
  scoreValue: document.getElementById('scoreValue'),
  gradeTag: document.getElementById('gradeTag'),
  verdictHeadline: document.getElementById('verdictHeadline'),
  bottomLineList: document.getElementById('bottomLineList'),
  engineBadge: document.getElementById('engineBadge'),
  readTimeLabel: document.getElementById('readTimeLabel'),
  tosdrLink: document.getElementById('tosdrLink'),
  deepScanBtn: document.getElementById('deepScanBtn'),

  axesStrip: document.getElementById('axesStrip'),

  tabBar: document.getElementById('tabBar'),
  tabThumb: document.getElementById('tabThumb'),
  tabFindings: document.getElementById('tabFindings'),
  tabTldr: document.getElementById('tabTldr'),
  tabAsk: document.getElementById('tabAsk'),
  tabHistory: document.getElementById('tabHistory'),
  panelFindings: document.getElementById('panelFindings'),
  panelTldr: document.getElementById('panelTldr'),
  panelAsk: document.getElementById('panelAsk'),
  panelHistory: document.getElementById('panelHistory'),
  findingsCount: document.getElementById('findingsCount'),
  clauseSearchInput: document.getElementById('clauseSearchInput'),
  searchKbd: document.getElementById('searchKbd'),
  countHigh: document.getElementById('countHigh'),
  countMed: document.getElementById('countMed'),
  countGood: document.getElementById('countGood'),
  densityToggleBtn: document.getElementById('densityToggleBtn'),
  findingsList: document.getElementById('findingsList'),

  copyBriefBtn: document.getElementById('copyBriefBtn'),
  tldrList: document.getElementById('tldrList'),
  factTitle: document.getElementById('factTitle'),
  factWords: document.getElementById('factWords'),
  factEngine: document.getElementById('factEngine'),
  factSourceLink: document.getElementById('factSourceLink'),

  quickQuestions: document.getElementById('quickQuestions'),
  askForm: document.getElementById('askForm'),
  askInput: document.getElementById('askInput'),
  askSubmitBtn: document.getElementById('askSubmitBtn'),
  askThread: document.getElementById('askThread'),

  historyList: document.getElementById('historyList'),
  clearHistoryBtn: document.getElementById('clearHistoryBtn'),

  toast: document.getElementById('toast'),

  settingsBackdrop: document.getElementById('settingsBackdrop'),
  settingsDrawer: document.getElementById('settingsDrawer'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  nativeHealthSub: document.getElementById('nativeHealthSub'),
  nativeHealthPill: document.getElementById('nativeHealthPill'),
  bridgeSetupBox: document.getElementById('bridgeSetupBox'),
  installCmdCode: document.getElementById('installCmdCode'),
  copyInstallBtn: document.getElementById('copyInstallBtn'),
  recheckBridgeBtn: document.getElementById('recheckBridgeBtn'),
  engineSelect: document.getElementById('engineSelect'),
  opencodeModelGroup: document.getElementById('opencodeModelGroup'),
  opencodeModelSelect: document.getElementById('opencodeModelSelect'),
  byokGroup: document.getElementById('byokGroup'),
  byokEndpoint: document.getElementById('byokEndpoint'),
  byokModel: document.getElementById('byokModel'),
  byokApiKey: document.getElementById('byokApiKey'),
  autoPillToggle: document.getElementById('autoPillToggle'),
  applyPopupsToggle: document.getElementById('applyPopupsToggle'),
  compactModeToggle: document.getElementById('compactModeToggle'),
  snoozedRow: document.getElementById('snoozedRow'),
  snoozedCountLabel: document.getElementById('snoozedCountLabel'),
  clearSnoozedBtn: document.getElementById('clearSnoozedBtn'),
  saveSettingsBtn: document.getElementById('saveSettingsBtn'),
  clearCacheBtn: document.getElementById('clearCacheBtn'),
  settingsSavedMsg: document.getElementById('settingsSavedMsg')
};

function getAdapter() {
  if (globalThis.__CLAUSE_PREVIEW_ADAPTER__) return globalThis.__CLAUSE_PREVIEW_ADAPTER__;
  return {
    extensionId: chrome.runtime?.id || '<YOUR_EXTENSION_ID>',
    sendMessage: (msg) => chrome.runtime.sendMessage(msg),
    getActiveTab: async () => {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      return tabs[0] || null;
    },
    extractTab: async (tabId) => {
      try {
        return await chrome.tabs.sendMessage(tabId, { type: 'EXTRACT_PAGE' });
      } catch {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['src/content/detector.js'] });
        return await chrome.tabs.sendMessage(tabId, { type: 'EXTRACT_PAGE' });
      }
    },
    locateQuote: async (tabId, quote, severity) => {
      if (tabId == null) return false;
      try {
        const res = await chrome.tabs.sendMessage(tabId, { type: 'LOCATE_QUOTE', quote, severity });
        return Boolean(res?.found);
      } catch {
        return false;
      }
    },
    consumePendingTrigger: async (tabId) => {
      if (!chrome.storage?.session) return null;
      const data = await chrome.storage.session.get('clause_pending_trigger');
      const trig = data?.clause_pending_trigger;
      if (!trig) return null;
      const expired = Date.now() - trig.ts >= 15000;
      if (expired) {
        await chrome.storage.session.remove('clause_pending_trigger');
        return null;
      }
      if (tabId == null || trig.tabId === tabId) {
        await chrome.storage.session.remove('clause_pending_trigger');
        return trig;
      }
      return null;
    }
  };
}

const adapter = getAdapter();

let toastTimer = null;
function showToast(text) {
  els.toast.textContent = text;
  els.toast.classList.remove('is-visible');
  void els.toast.offsetWidth;
  els.toast.classList.add('is-visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('is-visible'), 1800);
}

function setBanner(text, isError = false, onRetry = null) {
  state.retryHandler = typeof onRetry === 'function' ? onRetry : null;
  if (!text) {
    els.statusBanner.hidden = true;
    els.statusBanner.classList.remove('is-error');
    els.retryLoadBtn.hidden = true;
    return;
  }
  els.statusBannerText.textContent = text;
  els.statusBanner.classList.toggle('is-error', isError);
  els.retryLoadBtn.hidden = !state.retryHandler;
  els.statusBanner.hidden = false;
}

function applyTheme(theme) {
  if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
  else document.documentElement.removeAttribute('data-theme');
  updateThemeButtonIcon();
}

function isDarkThemeActive() {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark') return true;
  if (attr === 'light') return false;
  return Boolean(window.matchMedia?.('(prefers-color-scheme: dark)').matches);
}

function updateThemeButtonIcon() {
  const isDark = isDarkThemeActive();
  els.themeBtn.innerHTML = isDark ? SUN_ICON : MOON_ICON;
  const label = isDark ? 'Switch to light theme' : 'Switch to dark theme';
  els.themeBtn.title = label;
  els.themeBtn.setAttribute('aria-label', label);
}

function isUnsupportedResult(result) {
  return Boolean(result?.unsupportedLanguage || result?.grade === 'N/A');
}

function hasDeepAiConfigured() {
  const pref = state.settings?.preferredEngine || 'auto';
  return pref !== 'heuristic';
}

function pickPrimaryPolicyLink(links) {
  if (!Array.isArray(links) || links.length === 0) return null;
  const sorted = [...links].sort((a, b) => (DOC_PRIORITY[a.docType] ?? 99) - (DOC_PRIORITY[b.docType] ?? 99));
  return sorted[0] || null;
}

function safeOrigin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

function safeHostname(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function buildComplementaryBottomLine(result) {
  if (isUnsupportedResult(result)) return [];

  const findings = Array.isArray(result.findings) ? result.findings : [];
  const topTwo = new Set(findings.slice(0, 2).map((f) => String(f.title || '').trim().toLowerCase()));
  const headlineKey = String(result.headline || '').trim().toLowerCase();
  const seen = new Set([...topTwo, headlineKey]);
  const rows = [];
  const add = (severity, text) => {
    const clean = String(text || '').trim();
    const key = clean.toLowerCase();
    if (!clean || seen.has(key) || rows.length >= 2) return;
    seen.add(key);
    rows.push({ severity, text: clean });
  };

  for (const item of result.bottomLine || []) {
    add(item.severity || 'info', item.text);
  }
  for (const f of findings.slice(2)) {
    if (rows.length >= 2) break;
    add(f.severity || 'info', f.title);
  }

  if (rows.length === 0) {
    const highCount = result.counts?.high || 0;
    const medCount = result.counts?.medium || 0;
    const goodCount = result.counts?.good || 0;
    const flaggedCats = (result.categories || [])
      .filter((c) => c.highCount + c.mediumCount > 0)
      .map((c) => c.shortLabel || c.label);

    if (highCount > 0 || medCount > 0) {
      const catText = flaggedCats.length > 0 ? ` in ${flaggedCats.slice(0, 3).join(', ')}` : '';
      const totalFlags = highCount + medCount;
      add(highCount > 0 ? 'high' : 'medium', `${totalFlags} ${totalFlags === 1 ? 'item' : 'items'} to review${catText}`);
    }
    if (goodCount > 0) {
      add('good', `${goodCount} fair ${goodCount === 1 ? 'protection' : 'protections'} noted`);
    }
    if (rows.length === 0) {
      add('good', 'No major red flags spotted');
    }
  }

  return rows;
}

function getDrawerFocusable() {
  return Array.from(
    els.settingsDrawer.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]')
  ).filter((el) => el.offsetParent !== null);
}

function setSettingsOpen(open) {
  state.settingsOpen = Boolean(open);
  els.settingsDrawer.classList.toggle('is-open', state.settingsOpen);
  els.settingsBackdrop.classList.toggle('is-open', state.settingsOpen);
  els.settingsDrawer.setAttribute('aria-hidden', String(!state.settingsOpen));
  els.settingsDrawer.inert = !state.settingsOpen;
  if (state.settingsOpen) {
    els.settingsSavedMsg.classList.remove('is-error');
    els.settingsSavedMsg.textContent = '';
    refreshHealth();
    requestAnimationFrame(() => els.closeSettingsBtn.focus({ preventScroll: true }));
  } else {
    els.settingsBtn.focus({ preventScroll: true });
  }
}

async function refreshHealth() {
  const nativeRes = await adapter.sendMessage({ type: 'CHECK_NATIVE_HOST' }).catch(() => ({ connected: false }));
  if (nativeRes?.connected) {
    const ver = String(nativeRes.opencodeVersion || '').replace(/^opencode\s*/i, '').trim();
    els.nativeHealthPill.textContent = 'Connected';
    els.nativeHealthPill.className = 'status-pill ok';
    els.nativeHealthSub.textContent = ver ? `OpenCode ${ver} · on-demand CLI` : 'OpenCode on-demand CLI';
    els.bridgeSetupBox.hidden = true;
  } else {
    els.nativeHealthPill.textContent = 'Not linked';
    els.nativeHealthPill.className = 'status-pill warn';
    els.nativeHealthSub.textContent = 'Optional: run installer to link OpenCode';
    els.bridgeSetupBox.hidden = false;
    els.installCmdCode.textContent = `powershell -ExecutionPolicy Bypass -File .\\native-host\\install-host.ps1 -ExtensionId ${adapter.extensionId}`;
  }
}

function shortPolicyLabel(label) {
  const s = String(label || 'Policy');
  if (/terms/i.test(s)) return 'Terms';
  if (/candidate/i.test(s)) return 'Candidate';
  if (/privacy/i.test(s)) return 'Privacy';
  if (/cookie/i.test(s)) return 'Cookies';
  if (/acceptable/i.test(s)) return 'Acceptable Use';
  if (/eula|license/i.test(s)) return 'License';
  return s.slice(0, 16);
}

function resetDossierViewState() {
  state.selectedAxis = null;
  state.selectedSeverity = 'all';
  state.searchQuery = '';
  state.focusedClauseIdx = -1;
  els.clauseSearchInput.value = '';
  state.expandedFindingIds.clear();
  state.reviewedFindingIds.clear();
  state.hasAnimatedDossier = false;
  els.askThread.innerHTML = '';
  document.querySelectorAll('.f-pill').forEach((b) => {
    const active = b.dataset.severity === 'all';
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-pressed', String(active));
  });
}

async function prefetchLinkedPolicies(links, skipUrl = '') {
  const toFetch = (links || [])
    .filter((l) => l.url && l.url !== skipUrl && !state.prefetchedByUrl.has(l.url))
    .slice(0, 4);
  if (toFetch.length === 0) return;

  const seq = state.scanSeq;
  const res = await adapter.sendMessage({ type: 'PREFETCH_POLICIES', links: toFetch }).catch(() => null);
  if (!res?.ok || !Array.isArray(res.items) || seq !== state.scanSeq) return;

  for (const item of res.items) {
    const existing = state.prefetchedByUrl.get(item.url);
    if (existing && existing.analysis?.provenance?.engine !== 'heuristic') continue;
    state.prefetchedByUrl.set(item.url, {
      doc: { ...item.doc, docType: item.docType, isLiveTab: false },
      analysis: item.analysis
    });
  }
  renderDocSwitcher();
  if (!els.emptyState.hidden && state.pageExtract) {
    renderEmptyState(state.pageExtract);
  }
}

function renderDocSwitcher() {
  const links = state.discoveredLinks || [];
  if (links.length === 0) {
    els.docSwitcher.hidden = true;
    els.docSwitcher.innerHTML = '';
    return;
  }

  els.docSwitcher.hidden = false;
  const items = [];
  if (state.pageExtract?.kind === 'legal') {
    items.push({
      url: state.pageExtract.url,
      label: shortPolicyLabel(state.pageExtract.docType),
      docType: state.pageExtract.docType,
      isCurrentTab: true
    });
  }
  for (const link of links) {
    if (items.some((x) => x.url === link.url)) continue;
    items.push({
      url: link.url,
      label: shortPolicyLabel(link.docType || link.label),
      docType: link.docType || link.label,
      isCurrentTab: false
    });
  }

  els.docSwitcher.innerHTML = '';
  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'doc-pill';
    const isActive = state.currentDoc?.url === item.url;
    if (isActive) btn.classList.add('is-active');
    btn.setAttribute('aria-pressed', String(isActive));

    const pre = state.prefetchedByUrl.get(item.url);
    const grade = pre?.analysis?.grade || (state.analysis?.url === item.url ? state.analysis.grade : '');

    btn.innerHTML = grade
      ? `<span>${escapeHtml(item.label)}</span><span class="doc-grade" data-grade="${escapeHtml(grade)}">${escapeHtml(grade)}</span>`
      : escapeHtml(item.label);

    btn.addEventListener('click', () => {
      if (state.currentDoc?.url === item.url) return;
      if (pre) {
        state.scanSeq += 1;
        state.currentDoc = pre.doc;
        resetDossierViewState();
        renderAnalysis(pre.analysis, { animateEntrance: true, instantRing: true });
        if (pre.analysis.provenance?.engine === 'heuristic') {
          upgradePrefetchedWithAi(pre.doc, pre.analysis, state.scanSeq);
        }
        return;
      }
      if (item.isCurrentTab && state.pageExtract) {
        analyzeDocument({
          url: state.pageExtract.url,
          domain: state.pageExtract.domain,
          title: state.pageExtract.title,
          docType: state.pageExtract.docType,
          text: state.pageExtract.text,
          isLiveTab: true
        });
      } else {
        fetchAndAnalyzeUrl(item.url, item.docType);
      }
    });
    els.docSwitcher.appendChild(btn);
  }
}

async function upgradePrefetchedWithAi(doc, instantAnalysis, seq) {
  const pref = state.settings?.preferredEngine || 'auto';
  if (pref === 'heuristic') return;
  els.verdictProgress.hidden = false;
  try {
    const deepRes = await adapter.sendMessage({
      type: 'ANALYZE_DEEP',
      payload: {
        url: doc.url,
        domain: doc.domain,
        title: doc.title,
        docType: doc.docType,
        text: doc.text,
        tosdr: instantAnalysis?.provenance?.tosdr || null
      }
    });
    if (deepRes?.status === 'ok' && deepRes.result) {
      state.prefetchedByUrl.set(doc.url, { doc, analysis: deepRes.result });
      if (seq === state.scanSeq && state.currentDoc?.url === doc.url) renderAnalysis(deepRes.result);
    }
  } finally {
    if (seq === state.scanSeq) els.verdictProgress.hidden = true;
  }
}

function renderEmptyState(extract, { restricted = false } = {}) {
  els.dossierView.hidden = true;
  els.emptyState.hidden = false;
  els.copySummaryBtn.hidden = true;
  els.domainLabel.textContent = extract?.domain || (restricted ? 'System page' : 'Ready');

  if (restricted) {
    els.emptyTitle.textContent = 'Browser page';
    els.emptyDesc.textContent = "Clause can't inspect system or store pages. Switch to any website or paste text below.";
    els.discoveredLinksWrap.hidden = true;
    els.scanAnywayBtn.hidden = true;
    return;
  }

  els.scanAnywayBtn.hidden = !extract?.text;
  const links = extract?.allLinks || [];
  if (links.length > 0) {
    els.emptyTitle.textContent = extract.kind === 'consent' ? 'Fine print detected' : 'Policies found on this site';
    els.emptyDesc.textContent = 'Pick a policy below to read it immediately.';
    els.discoveredLinksWrap.hidden = false;
    els.discoveredLinksList.innerHTML = '';

    for (const link of links) {
      const pre = state.prefetchedByUrl.get(link.url);
      const grade = pre?.analysis?.grade || '';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'discovered-btn';
      btn.innerHTML = `
        <span class="discovered-name">${escapeHtml(link.label)}</span>
        <span class="discovered-right">
          ${grade ? `<span class="doc-grade" data-grade="${escapeHtml(grade)}">${escapeHtml(grade)}</span>` : ''}
          <span class="discovered-type">${pre ? 'Open →' : 'Read →'}</span>
        </span>
      `;
      btn.addEventListener('click', () => {
        if (pre) {
          state.scanSeq += 1;
          state.currentDoc = pre.doc;
          resetDossierViewState();
          renderAnalysis(pre.analysis, { animateEntrance: true, instantRing: true });
          if (pre.analysis.provenance?.engine === 'heuristic') {
            upgradePrefetchedWithAi(pre.doc, pre.analysis, state.scanSeq);
          }
        } else {
          fetchAndAnalyzeUrl(link.url, link.docType);
        }
      });
      els.discoveredLinksList.appendChild(btn);
    }
  } else {
    els.emptyTitle.textContent = extract?.domain ? `No policy links on ${extract.domain}` : 'No fine print on this tab';
    els.emptyDesc.textContent = 'Scan this page directly or paste any Terms or Privacy Policy text.';
    els.discoveredLinksWrap.hidden = true;
  }
}

function renderAnalysis(result, { animateEntrance = false, instantRing = false } = {}) {
  state.analysis = result;
  if (result.url && state.currentDoc) {
    state.prefetchedByUrl.set(result.url, { doc: state.currentDoc, analysis: result });
  }

  els.emptyState.hidden = true;
  els.dossierView.hidden = false;
  els.copySummaryBtn.hidden = false;
  els.domainLabel.textContent = result.domain || 'Pasted text';

  const isUnsupported = isUnsupportedResult(result);
  const metaRow = els.scoreValue.parentElement;
  metaRow?.classList.toggle('is-na', isUnsupported);

  els.ringArc.classList.toggle('is-instant', instantRing);
  if (isUnsupported) {
    els.gradeRing.setAttribute('data-grade', 'N/A');
    els.gradeRing.setAttribute('aria-label', 'No grade: unsupported language');
    els.gradeLetter.textContent = '—';
    els.ringArc.style.strokeDashoffset = String(RING_CIRCUMFERENCE);
    els.scoreValue.textContent = '—';
    els.gradeTag.textContent = 'No grade';
    els.gradeTag.setAttribute('data-grade', 'N/A');
    els.verdictHeadline.textContent = 'English-only instant rules — use Deep AI to review.';
  } else {
    els.gradeRing.setAttribute('data-grade', result.grade);
    els.gradeRing.setAttribute(
      'aria-label',
      `Clause heuristic grade ${result.grade}, concern score ${result.score} out of 100, ${result.gradeLabel}`
    );
    els.gradeLetter.textContent = result.grade;
    const pct = Math.max(4, Math.min(100, result.score)) / 100;
    els.ringArc.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - pct));
    els.scoreValue.textContent = String(result.score);
    els.gradeTag.textContent = result.gradeLabel;
    els.gradeTag.setAttribute('data-grade', result.grade);
    els.verdictHeadline.textContent = result.headline;
  }

  if (instantRing) {
    requestAnimationFrame(() => els.ringArc.classList.remove('is-instant'));
    const main = els.verdictHeadline.parentElement;
    main.classList.remove('is-switching');
    void main.offsetWidth;
    main.classList.add('is-switching');
  }

  const bl = buildComplementaryBottomLine(result);
  els.bottomLineList.hidden = bl.length === 0;
  els.bottomLineList.innerHTML = bl
    .map((item) => {
      const sym = item.severity === 'high' ? '×' : item.severity === 'medium' ? '!' : item.severity === 'info' ? 'i' : '✓';
      return `<div class="bl-row" data-sev="${escapeHtml(item.severity)}"><span class="bl-icon" aria-hidden="true">${sym}</span><span>${escapeHtml(item.text)}</span></div>`;
    })
    .join('');

  const prov = result.provenance || {};
  const engineLabel =
    prov.engine === 'opencode'
      ? `OpenCode · ${String(prov.model || '').replace(/^opencode\//, '')}`
      : prov.engine === 'byok'
        ? `Cloud · ${prov.model}`
        : 'Instant Rules';
  els.engineBadge.textContent = prov.cached ? `${engineLabel} · Cached` : engineLabel;
  els.readTimeLabel.textContent = result.readingTimeMinutes ? `~${result.readingTimeMinutes}m read` : '';

  if (prov.tosdr && prov.tosdr.grade && prov.tosdr.grade !== 'N/A') {
    els.tosdrLink.textContent = `ToS;DR ${prov.tosdr.grade} ↗`;
    els.tosdrLink.title = `ToS;DR community grade ${prov.tosdr.grade} (independent of Clause heuristic)`;
    els.tosdrLink.href = prov.tosdr.url;
    els.tosdrLink.hidden = false;
  } else {
    els.tosdrLink.hidden = true;
  }

  els.deepScanBtn.hidden = isUnsupported ? !hasDeepAiConfigured() : prov.engine !== 'heuristic';

  renderAxesStrip(result.categories);
  renderAskSuggestions(result.suggestedQuestions || []);

  els.findingsCount.textContent = String(result.findings.length);
  els.countHigh.textContent = String(result.counts.high);
  els.countMed.textContent = String(result.counts.medium);
  els.countGood.textContent = String(result.counts.good);
  els.densityToggleBtn.textContent = state.compactMode ? 'Show quotes' : 'Compact';
  els.densityToggleBtn.setAttribute('aria-pressed', String(!state.compactMode));
  const toolbarEl = els.panelFindings.querySelector('.toolbar');
  if (toolbarEl) toolbarEl.hidden = isUnsupported;

  renderFindings({ animateEntrance: animateEntrance && !state.hasAnimatedDossier });
  state.hasAnimatedDossier = true;
  renderBrief(result);
  renderDocSwitcher();
}

function renderAxesStrip(categories) {
  els.axesStrip.innerHTML = '';
  for (const cat of categories) {
    const total = cat.highCount + cat.mediumCount + cat.goodCount;
    let level = 'clear';
    if (cat.highCount > 0) level = 'high';
    else if (cat.mediumCount > 0) level = 'medium';
    else if (cat.goodCount > 0) level = 'good';

    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'axis-chip';
    const isSelected = state.selectedAxis === cat.id;
    if (isSelected) chip.classList.add('is-selected');
    chip.setAttribute('aria-pressed', String(isSelected));

    chip.innerHTML = `
      ${CATEGORY_ICONS[cat.id] || ''}
      <span>${escapeHtml(cat.shortLabel || cat.label)}</span>
      <span class="axis-dot" data-level="${level}"></span>
      ${total > 0 ? `<span class="axis-count">${total}</span>` : ''}
    `;

    chip.addEventListener('click', () => {
      state.selectedAxis = state.selectedAxis === cat.id ? null : cat.id;
      state.focusedClauseIdx = -1;
      setActiveTab('findings');
      renderAxesStrip(state.analysis.categories);
      renderFindings();
    });
    els.axesStrip.appendChild(chip);
  }
}

function renderAskSuggestions(questions) {
  els.quickQuestions.innerHTML = '';
  for (const q of questions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ask-q-btn';
    btn.innerHTML = `<span>${escapeHtml(q)}</span><span class="ask-q-arrow" aria-hidden="true">→</span>`;
    btn.addEventListener('click', () => handleAskQuestion(q));
    els.quickQuestions.appendChild(btn);
  }
}

function updateClauseFocusVisuals(cards) {
  cards.forEach((c, idx) => {
    const focused = idx === state.focusedClauseIdx;
    c.classList.toggle('is-kb-focus', focused);
    const btn = c.querySelector('.clause-expand-btn');
    if (btn) btn.tabIndex = focused || (state.focusedClauseIdx === -1 && idx === 0) ? 0 : -1;
  });
}

function renderFindings({ animateEntrance = false } = {}) {
  if (!state.analysis) return;
  const q = state.searchQuery.trim().toLowerCase();

  const filtered = state.analysis.findings.filter((f) => {
    if (state.selectedAxis && f.category !== state.selectedAxis) return false;
    if (state.selectedSeverity !== 'all' && f.severity !== state.selectedSeverity) return false;
    if (q) {
      const hay = `${f.title} ${f.explanation} ${f.quote} ${f.category}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  els.findingsList.innerHTML = '';
  if (filtered.length === 0) {
    if (isUnsupportedResult(state.analysis)) return;
    const empty = document.createElement('div');
    empty.className = 'empty-msg';
    empty.textContent = q ? `No clauses matching “${state.searchQuery.trim()}”.` : 'No clauses match this filter.';
    els.findingsList.appendChild(empty);
    return;
  }

  if (state.focusedClauseIdx >= filtered.length) state.focusedClauseIdx = filtered.length - 1;

  filtered.forEach((finding, idx) => {
    const isExpanded = !state.compactMode || state.expandedFindingIds.has(finding.id);
    const isReviewed = state.reviewedFindingIds.has(finding.id);
    const card = document.createElement('article');
    card.className = 'clause-card';
    card.dataset.severity = finding.severity;
    card.dataset.findingId = finding.id;
    if (isExpanded) card.classList.add('is-expanded');
    if (isReviewed) card.classList.add('is-reviewed');
    if (idx === state.focusedClauseIdx) card.classList.add('is-kb-focus');
    if (animateEntrance && idx < 4) {
      card.classList.add('is-entering');
      card.style.animationDelay = `${idx * 26}ms`;
    }

    const catLabel = CATEGORY_MAP[finding.category]?.shortLabel || finding.category;
    const srcLabel = finding.source === 'heuristic' ? 'Instant rule' : 'AI · verify quote';

    card.innerHTML = `
      <div class="clause-head">
        <button type="button" class="clause-expand-btn" aria-expanded="${String(isExpanded)}">
          <span class="sev-dot" aria-hidden="true"></span>
          <span class="clause-copy">
            <span class="clause-title-row">
              <span class="clause-title">${escapeHtml(finding.title)}</span>
              <span class="clause-cat">${escapeHtml(catLabel)}</span>
            </span>
            <span class="clause-desc">${escapeHtml(finding.explanation)}</span>
          </span>
          <svg class="chev" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="6 9 12 15 18 9"/>
          </svg>
        </button>
        <button type="button" class="check-btn" aria-pressed="${String(isReviewed)}" title="Mark reviewed (X)" aria-label="${isReviewed ? 'Unmark clause reviewed' : 'Mark clause reviewed'}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9"/><polyline class="check-tick" points="9 12 11.2 14.2 15.5 9.8"/>
          </svg>
        </button>
      </div>
      <div class="clause-accordion">
        <div class="clause-accordion-inner">
          <div class="clause-details">
            ${finding.quote ? `<blockquote class="quote-box"><span class="quote-seal" aria-hidden="true">§</span>“${escapeHtml(finding.quote)}”</blockquote>` : ''}
            <div class="clause-actions"></div>
          </div>
        </div>
      </div>
    `;

    const expandBtn = card.querySelector('.clause-expand-btn');
    expandBtn.addEventListener('click', () => {
      state.focusedClauseIdx = idx;
      const nowOpen = !card.classList.contains('is-expanded');
      card.classList.toggle('is-expanded', nowOpen);
      expandBtn.setAttribute('aria-expanded', String(nowOpen));
      if (nowOpen) state.expandedFindingIds.add(finding.id);
      else state.expandedFindingIds.delete(finding.id);
      updateClauseFocusVisuals(Array.from(els.findingsList.querySelectorAll('.clause-card')));
    });

    const checkBtn = card.querySelector('.check-btn');
    checkBtn.addEventListener('click', () => {
      const nowReviewed = !state.reviewedFindingIds.has(finding.id);
      if (nowReviewed) {
        state.reviewedFindingIds.add(finding.id);
        card.classList.add('is-reviewed');
      } else {
        state.reviewedFindingIds.delete(finding.id);
        card.classList.remove('is-reviewed');
      }
      checkBtn.setAttribute('aria-pressed', String(nowReviewed));
      checkBtn.setAttribute('aria-label', nowReviewed ? 'Unmark clause reviewed' : 'Mark clause reviewed');
    });

    const actions = card.querySelector('.clause-actions');
    if (finding.quote) {
      if (state.currentDoc?.isLiveTab) {
        const locBtn = document.createElement('button');
        locBtn.type = 'button';
        locBtn.className = 'chip-btn primary';
        locBtn.dataset.action = 'locate';
        locBtn.innerHTML = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><line x1="22" y1="12" x2="18" y2="12"/><line x1="6" y1="12" x2="2" y2="12"/><line x1="12" y1="6" x2="12" y2="2"/><line x1="12" y1="22" x2="12" y2="18"/></svg><span>Locate</span><span class="btn-kbd" aria-hidden="true">L</span>`;
        locBtn.addEventListener('click', async () => {
          const ok = await adapter.locateQuote(state.activeTabId, finding.quote, finding.severity);
          showToast(ok ? 'Highlighted on page' : 'Sentence not visible on page');
        });
        actions.appendChild(locBtn);
      }
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'chip-btn';
      copyBtn.textContent = 'Copy quote';
      copyBtn.addEventListener('click', async () => {
        await navigator.clipboard.writeText(finding.quote).catch(() => {});
        showToast('Quote copied');
      });
      actions.appendChild(copyBtn);
    }

    const srcChip = document.createElement('span');
    srcChip.className = 'src-chip';
    srcChip.textContent = srcLabel;
    actions.appendChild(srcChip);

    els.findingsList.appendChild(card);
  });

  updateClauseFocusVisuals(Array.from(els.findingsList.querySelectorAll('.clause-card')));
}

function renderBrief(result) {
  els.tldrList.innerHTML = '';
  for (const bullet of result.tldr || []) {
    const li = document.createElement('li');
    li.textContent = bullet;
    els.tldrList.appendChild(li);
  }
  els.factTitle.textContent = result.title || result.docType;
  els.factWords.textContent = `${(result.wordCount || 0).toLocaleString()} words (~${result.readingTimeMinutes}m)`;
  els.factEngine.textContent = result.provenance?.model || 'Instant Rules';
  if (result.url && /^https?:\/\//i.test(result.url)) {
    els.factSourceLink.href = result.url;
    els.factSourceLink.textContent = `${result.domain || 'Open'} ↗`;
    els.factSourceLink.hidden = false;
  } else {
    els.factSourceLink.hidden = true;
  }
}

async function renderHistory() {
  const res = await adapter.sendMessage({ type: 'LIST_HISTORY', limit: 20 }).catch(() => ({ items: [] }));
  const items = res?.items || [];
  els.historyList.innerHTML = '';

  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-msg';
    empty.textContent = 'No saved scans yet.';
    els.historyList.appendChild(empty);
    return;
  }

  for (const entry of items) {
    const r = entry.result;
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'history-row';
    const scoreText = r.score == null ? 'No grade' : `${r.score}/100`;
    row.innerHTML = `
      <span class="mini-grade" data-grade="${escapeHtml(r.grade)}">${escapeHtml(r.grade === 'N/A' ? '—' : r.grade)}</span>
      <span class="history-copy">
        <span class="history-domain">${escapeHtml(r.domain || r.title)}</span>
        <span class="history-sub">${escapeHtml(r.docType)} · ${escapeHtml(scoreText)} · ${escapeHtml(formatAgo(entry.savedAt))}</span>
      </span>
    `;
    row.addEventListener('click', () => {
      state.scanSeq += 1;
      state.currentDoc = { url: r.url, domain: r.domain, title: r.title, docType: r.docType, text: '', isLiveTab: false };
      resetDossierViewState();
      renderAnalysis(r, { instantRing: true });
      setActiveTab('findings');
    });
    els.historyList.appendChild(row);
  }
}

function formatAgo(ts) {
  const s = Math.max(1, Math.round((Date.now() - (ts || Date.now())) / 1000));
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.round(s / 60)}m`;
  if (s < 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)}d`;
}

function buildClipboardSummary(r) {
  const scorePart = r.score == null ? 'No grade' : `${r.score}/100 concern`;
  const lines = [`${r.domain || r.title} (${r.docType}) — Grade ${r.grade === 'N/A' ? 'No grade' : r.grade} (${scorePart})`, r.headline, ''];
  for (const b of r.bottomLine || []) {
    lines.push(`${b.severity === 'good' ? '✓' : '×'} ${b.text}`);
  }
  if (r.url && /^https?:\/\//i.test(r.url)) lines.push('', r.url);
  return lines.join('\n');
}

function setActiveTab(tabName, { viaKeyboard = false } = {}) {
  state.activeTab = tabName;
  els.dossierView.setAttribute('data-tab', tabName);
  els.tabBar.setAttribute('data-nav', viaKeyboard ? 'kb' : 'ptr');
  const idx = TAB_INDEX[tabName] ?? 0;
  els.tabThumb.style.transform = `translateX(${idx * 100}%)`;

  const pairs = [
    ['findings', els.tabFindings, els.panelFindings],
    ['tldr', els.tabTldr, els.panelTldr],
    ['ask', els.tabAsk, els.panelAsk],
    ['history', els.tabHistory, els.panelHistory]
  ];
  for (const [name, btn, panel] of pairs) {
    const active = name === tabName;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
    panel.hidden = !active;
  }
  if (tabName === 'history') renderHistory();
}

async function analyzeDocument(doc, { forceRefresh = false } = {}) {
  if (!doc || !doc.text || doc.text.trim().length < 60) {
    setBanner('Not enough readable text on this page.', true);
    return;
  }

  const seq = ++state.scanSeq;
  state.currentDoc = doc;
  resetDossierViewState();

  state.scanning = true;
  els.rescanBtn.classList.add('is-spinning');
  setBanner('');

  try {
    const instantRes = await adapter.sendMessage({
      type: 'ANALYZE_INSTANT',
      payload: { url: doc.url, domain: doc.domain, title: doc.title, docType: doc.docType, text: doc.text }
    });

    if (seq !== state.scanSeq) return;
    if (instantRes?.ok && instantRes.result) {
      renderAnalysis(instantRes.result, { animateEntrance: true });
    }

    const pref = state.settings?.preferredEngine || 'auto';
    if (pref === 'heuristic') return;

    els.verdictProgress.hidden = false;
    const deepRes = await adapter.sendMessage({
      type: 'ANALYZE_DEEP',
      payload: {
        url: doc.url,
        domain: doc.domain,
        title: doc.title,
        docType: doc.docType,
        text: doc.text,
        forceRefresh,
        tosdr: instantRes?.result?.provenance?.tosdr || null
      }
    });

    if (seq !== state.scanSeq) return;

    if (deepRes?.status === 'ok' && deepRes.result) {
      renderAnalysis(deepRes.result);
      if (deepRes.result.provenance?.note) {
        setBanner(deepRes.result.provenance.note);
        setTimeout(() => setBanner(''), 3800);
      }
      return;
    }

    if (deepRes?.status === 'instant_only' && deepRes?.opencodeError) {
      setBanner(`${deepRes.opencodeError} — showing Instant Rules.`, true);
    } else if (deepRes?.status === 'error') {
      setBanner(`${deepRes.error} — showing Instant Rules.`, true);
    }
  } finally {
    if (seq === state.scanSeq) {
      state.scanning = false;
      els.verdictProgress.hidden = true;
      els.rescanBtn.classList.remove('is-spinning');
    }
  }
}

async function fetchAndAnalyzeUrl(url, docType, { forceRefresh = false, autoLabel = '' } = {}) {
  const seq = state.scanSeq;
  setBanner(autoLabel || `Loading ${shortPolicyLabel(docType)}…`);
  const res = await adapter.sendMessage({ type: 'FETCH_POLICY_URL', url }).catch((err) => ({ ok: false, error: err?.message }));
  if (seq !== state.scanSeq) return false;
  if (!res?.ok || !res.doc) {
    if (state.pageExtract && !state.analysis) renderEmptyState(state.pageExtract);
    setBanner(res?.error || 'Could not fetch linked policy.', true, () => fetchAndAnalyzeUrl(url, docType, { forceRefresh }));
    return false;
  }
  await analyzeDocument({ ...res.doc, docType: docType || 'Legal Policy', isLiveTab: false }, { forceRefresh });
  return true;
}

async function ensureCurrentDocText() {
  if (state.currentDoc?.text) return state.currentDoc;
  const url = state.currentDoc?.url;
  if (!url || !/^https?:\/\//i.test(url)) return null;

  const seq = state.scanSeq;
  const res = await adapter.sendMessage({ type: 'FETCH_POLICY_URL', url }).catch((err) => ({ ok: false, error: err?.message }));
  if (seq !== state.scanSeq) return null;
  if (!res?.ok || !res.doc?.text) {
    setBanner(res?.error || 'Could not fetch policy text.', true);
    return null;
  }
  state.currentDoc = {
    ...state.currentDoc,
    ...res.doc,
    docType: state.currentDoc.docType || res.doc.docType || 'Legal Policy',
    isLiveTab: false
  };
  if (state.analysis && state.analysis.url === url) {
    state.prefetchedByUrl.set(url, { doc: state.currentDoc, analysis: state.analysis });
  }
  setBanner('');
  return state.currentDoc;
}

async function handleAskQuestion(question) {
  const q = String(question || '').trim();
  if (!q) return;

  const askSeq = state.scanSeq;
  let targetDoc = state.currentDoc;

  if (!targetDoc?.text) {
    if (targetDoc?.url && /^https?:\/\//i.test(targetDoc.url)) {
      els.askSubmitBtn.disabled = true;
      setBanner(`Loading ${shortPolicyLabel(targetDoc.docType)}…`);
      targetDoc = await ensureCurrentDocText();
      if (askSeq !== state.scanSeq) return;
      if (!targetDoc?.text) {
        els.askSubmitBtn.disabled = false;
        showToast('Could not load policy text');
        return;
      }
    } else {
      showToast('Open source page to ask custom questions');
      return;
    }
  }

  els.askInput.value = '';
  els.askSubmitBtn.disabled = true;

  const card = document.createElement('article');
  card.className = 'qa-card';
  card.innerHTML = `<div class="qa-q">${escapeHtml(q)}</div><p class="qa-a">Checking policy…</p>`;
  els.askThread.prepend(card);

  try {
    const res = await adapter.sendMessage({
      type: 'ASK_DEEP',
      payload: {
        text: targetDoc.text,
        question: q,
        meta: { title: targetDoc.title, domain: targetDoc.domain }
      }
    });

    if (askSeq !== state.scanSeq) return;
    const local = res?.status === 'ok' ? null : answerHeuristically(targetDoc.text, q);
    const answer = res?.status === 'ok' ? res.answer : local.answer;
    const quote = res?.status === 'ok' ? res.quote : local.quote;
    const engine = res?.status === 'ok' ? (res.model || res.engine) : 'Local Match';

    card.innerHTML = `
      <div class="qa-q">${escapeHtml(q)}</div>
      <p class="qa-a">${escapeHtml(answer || 'Not addressed in this document.')}</p>
      ${quote ? `<blockquote class="quote-box"><span class="quote-seal" aria-hidden="true">§</span>“${escapeHtml(quote)}”</blockquote>` : ''}
      <div class="qa-meta">${escapeHtml(engine)}</div>
    `;
  } finally {
    if (askSeq === state.scanSeq) els.askSubmitBtn.disabled = false;
  }
}

async function loadActiveTab({ preservePrefetchIfSameOrigin = true } = {}) {
  const seq = ++state.scanSeq;
  setBanner('');

  const tab = await adapter.getActiveTab();
  if (seq !== state.scanSeq) return;

  if (!tab || !tab.id) {
    state.activeTabId = null;
    state.lastTabId = null;
    state.lastTabUrl = '';
    state.pageExtract = null;
    state.discoveredLinks = [];
    state.analysis = null;
    state.currentDoc = null;
    renderDocSwitcher();
    renderEmptyState(null, { restricted: true });
    return;
  }

  state.activeTabId = tab.id;
  const tabUrl = tab.url || '';
  const origin = safeOrigin(tabUrl);
  if (!preservePrefetchIfSameOrigin || (state.lastOrigin && origin && origin !== state.lastOrigin)) {
    state.prefetchedByUrl.clear();
  }
  state.lastTabId = tab.id;
  state.lastTabUrl = tabUrl;
  state.lastOrigin = origin;

  if (!/^https?:\/\//i.test(tabUrl) || RESTRICTED_URL_RE.test(tabUrl) || CWS_HOST_RE.test(tabUrl)) {
    state.pageExtract = null;
    state.discoveredLinks = [];
    state.analysis = null;
    state.currentDoc = null;
    renderDocSwitcher();
    renderEmptyState(null, { restricted: true });
    return;
  }

  const trigger = await adapter.consumePendingTrigger(tab.id);
  if (seq !== state.scanSeq) return;

  let extract = null;
  try {
    extract = await adapter.extractTab(tab.id);
  } catch {
    if (seq !== state.scanSeq) return;
    state.pageExtract = null;
    state.discoveredLinks = [];
    state.analysis = null;
    state.currentDoc = null;
    renderDocSwitcher();
    renderEmptyState({ domain: safeHostname(tabUrl), allLinks: [] });
    return;
  }
  if (seq !== state.scanSeq) return;

  state.pageExtract = extract;
  state.discoveredLinks = extract?.allLinks || [];
  renderDocSwitcher();

  if (trigger?.mode === 'consent' && trigger.targetUrl) {
    const matched = state.discoveredLinks.find((l) => l.url === trigger.targetUrl);
    if (state.discoveredLinks.length > 0) {
      prefetchLinkedPolicies(state.discoveredLinks, trigger.targetUrl);
    }
    await fetchAndAnalyzeUrl(trigger.targetUrl, matched?.docType || 'Policy');
    return;
  }

  if (extract?.kind === 'legal') {
    if (state.discoveredLinks.length > 0) {
      prefetchLinkedPolicies(state.discoveredLinks, extract.url);
    }
    await analyzeDocument({
      url: extract.url,
      domain: extract.domain,
      title: extract.title,
      docType: extract.docType,
      text: extract.text,
      isLiveTab: true
    });
    return;
  }

  // Automatically load the site's primary Terms / Privacy policy instead of forcing "Scan this page"
  const primary = pickPrimaryPolicyLink(state.discoveredLinks);
  if (primary) {
    const domain = extract?.domain || safeHostname(tabUrl);
    prefetchLinkedPolicies(state.discoveredLinks, primary.url);
    await fetchAndAnalyzeUrl(primary.url, primary.docType, {
      autoLabel: `Reading ${shortPolicyLabel(primary.docType)} for ${domain}…`
    });
    return;
  }

  state.analysis = null;
  state.currentDoc = null;
  renderEmptyState(extract);
}

function syncSettingsUi(settings) {
  const pref = settings.preferredEngine || 'auto';
  els.engineSelect.value = pref;
  els.opencodeModelSelect.value = settings.opencodeModel || 'opencode/deepseek-v4.1-flash-free#low';
  els.byokEndpoint.value = settings.byokEndpoint || '';
  els.byokModel.value = settings.byokModel || '';
  els.byokApiKey.value = settings.byokApiKey || '';
  els.autoPillToggle.checked = settings.autoPill !== false;
  els.applyPopupsToggle.checked = settings.applyPopups !== false;
  els.compactModeToggle.checked = settings.compactMode !== false;
  state.compactMode = settings.compactMode !== false;

  const snoozed = Array.isArray(settings.snoozedDomains) ? settings.snoozedDomains : [];
  els.snoozedCountLabel.textContent = `${snoozed.length} snoozed ${snoozed.length === 1 ? 'site' : 'sites'}`;
  els.snoozedRow.hidden = snoozed.length === 0;
  updateEngineConditionalFields();
}

function updateEngineConditionalFields() {
  const mode = els.engineSelect.value;
  els.opencodeModelGroup.hidden = !(mode === 'auto' || mode === 'opencode');
  els.byokGroup.hidden = !(mode === 'byok' || mode === 'auto');
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function copyCurrentSummary() {
  if (!state.analysis) return;
  navigator.clipboard.writeText(buildClipboardSummary(state.analysis)).catch(() => {});
  showToast('Summary copied');
}

let tabUpdateTimer = null;
function scheduleTabRefresh() {
  if (tabUpdateTimer) clearTimeout(tabUpdateTimer);
  tabUpdateTimer = setTimeout(() => {
    tabUpdateTimer = null;
    loadActiveTab();
  }, 200);
}

function wireEvents() {
  const isMac = /mac/i.test(navigator.platform || navigator.userAgent || '');
  els.searchKbd.textContent = isMac ? '⌘K' : '/';

  els.copySummaryBtn.addEventListener('click', copyCurrentSummary);
  els.copyBriefBtn.addEventListener('click', copyCurrentSummary);
  els.retryLoadBtn.addEventListener('click', () => {
    if (typeof state.retryHandler === 'function') state.retryHandler();
  });

  els.rescanBtn.addEventListener('click', () => {
    if (state.currentDoc?.text) analyzeDocument(state.currentDoc, { forceRefresh: true });
    else if (state.currentDoc?.url && /^https?:\/\//i.test(state.currentDoc.url)) {
      fetchAndAnalyzeUrl(state.currentDoc.url, state.currentDoc.docType, { forceRefresh: true });
    } else loadActiveTab({ preservePrefetchIfSameOrigin: false });
  });

  els.themeBtn.addEventListener('click', async () => {
    const next = isDarkThemeActive() ? 'light' : 'dark';
    applyTheme(next);
    state.settings = (await adapter.sendMessage({ type: 'SAVE_SETTINGS', patch: { theme: next } }))?.settings || state.settings;
  });

  window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => {
    if (!document.documentElement.getAttribute('data-theme')) updateThemeButtonIcon();
  });

  els.settingsBtn.addEventListener('click', () => setSettingsOpen(true));
  els.closeSettingsBtn.addEventListener('click', () => setSettingsOpen(false));
  els.settingsBackdrop.addEventListener('click', () => setSettingsOpen(false));

  document.addEventListener('keydown', (e) => {
    // Focus trap inside Settings drawer
    if (state.settingsOpen) {
      if (e.key === 'Escape') {
        e.preventDefault();
        setSettingsOpen(false);
        return;
      }
      if (e.key === 'Tab') {
        const focusables = getDrawerFocusable();
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
      return;
    }

    // Cmd+K / Ctrl+K opens search anywhere when dossier is visible
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && state.analysis) {
      e.preventDefault();
      setActiveTab('findings', { viaKeyboard: true });
      els.clauseSearchInput.focus();
      els.clauseSearchInput.select();
      return;
    }

    if (e.key === 'Escape') {
      if (document.activeElement === els.clauseSearchInput && state.searchQuery) {
        state.searchQuery = '';
        els.clauseSearchInput.value = '';
        renderFindings();
        return;
      }
      if (document.activeElement === els.clauseSearchInput) {
        els.clauseSearchInput.blur();
        return;
      }
      if (state.selectedAxis || state.selectedSeverity !== 'all') {
        state.selectedAxis = null;
        state.selectedSeverity = 'all';
        document.querySelectorAll('.f-pill').forEach((b) => {
          const active = b.dataset.severity === 'all';
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        if (state.analysis) renderAxesStrip(state.analysis.categories);
        renderFindings();
      }
      return;
    }

    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || !state.analysis) return;

    if (e.key === '1') setActiveTab('findings', { viaKeyboard: true });
    else if (e.key === '2') setActiveTab('tldr', { viaKeyboard: true });
    else if (e.key === '3') setActiveTab('ask', { viaKeyboard: true });
    else if (e.key === '4') setActiveTab('history', { viaKeyboard: true });
    else if (e.key === '/') {
      e.preventDefault();
      setActiveTab('findings', { viaKeyboard: true });
      els.clauseSearchInput.focus();
    } else if (e.key.toLowerCase() === 'c') {
      els.densityToggleBtn.click();
    } else if (e.key.toLowerCase() === 'r') {
      els.rescanBtn.click();
    } else if (state.activeTab === 'findings') {
      const cards = Array.from(els.findingsList.querySelectorAll('.clause-card'));
      if (cards.length === 0) return;

      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        state.focusedClauseIdx = Math.min(cards.length - 1, state.focusedClauseIdx + 1);
        updateClauseFocusVisuals(cards);
        cards[state.focusedClauseIdx].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        state.focusedClauseIdx = Math.max(0, state.focusedClauseIdx <= 0 ? 0 : state.focusedClauseIdx - 1);
        updateClauseFocusVisuals(cards);
        cards[state.focusedClauseIdx].scrollIntoView({ block: 'nearest' });
      } else if ((e.key === 'Enter' || e.key === ' ') && state.focusedClauseIdx >= 0) {
        if (e.target?.closest('button')) return;
        e.preventDefault();
        cards[state.focusedClauseIdx].querySelector('.clause-expand-btn')?.click();
      } else if (e.key.toLowerCase() === 'l' && state.focusedClauseIdx >= 0) {
        cards[state.focusedClauseIdx].querySelector('[data-action="locate"]')?.click();
      } else if (e.key.toLowerCase() === 'x' && state.focusedClauseIdx >= 0) {
        cards[state.focusedClauseIdx].querySelector('.check-btn')?.click();
      }
    }
  });

  els.clauseSearchInput.addEventListener('input', () => {
    state.searchQuery = els.clauseSearchInput.value;
    state.focusedClauseIdx = -1;
    renderFindings();
  });

  els.densityToggleBtn.addEventListener('click', () => {
    state.compactMode = !state.compactMode;
    state.expandedFindingIds.clear();
    els.densityToggleBtn.textContent = state.compactMode ? 'Show quotes' : 'Compact';
    els.densityToggleBtn.setAttribute('aria-pressed', String(!state.compactMode));
    els.findingsList.classList.add('is-density-flip');
    renderFindings();
    requestAnimationFrame(() => els.findingsList.classList.remove('is-density-flip'));
  });

  els.engineSelect.addEventListener('change', updateEngineConditionalFields);

  document.querySelectorAll('.preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = BYOK_PRESETS[btn.dataset.preset];
      if (!p) return;
      els.byokEndpoint.value = p.endpoint;
      els.byokModel.value = p.model;
      els.byokApiKey.focus();
      showToast(`${btn.textContent} preset loaded`);
    });
  });

  els.copyInstallBtn.addEventListener('click', async () => {
    await navigator.clipboard.writeText(els.installCmdCode.textContent).catch(() => {});
    els.copyInstallBtn.textContent = 'Copied';
    setTimeout(() => { els.copyInstallBtn.textContent = 'Copy command'; }, 1600);
  });

  els.recheckBridgeBtn.addEventListener('click', refreshHealth);

  els.clearSnoozedBtn.addEventListener('click', async () => {
    const res = await adapter.sendMessage({ type: 'SAVE_SETTINGS', patch: { snoozedDomains: [] } });
    if (res?.settings) {
      state.settings = res.settings;
      syncSettingsUi(state.settings);
    }
    showToast('Sites un-snoozed');
  });

  els.saveSettingsBtn.addEventListener('click', async () => {
    const patch = {
      preferredEngine: els.engineSelect.value,
      opencodeModel: els.opencodeModelSelect.value,
      byokEndpoint: els.byokEndpoint.value.trim(),
      byokModel: els.byokModel.value.trim(),
      byokApiKey: els.byokApiKey.value.trim(),
      autoPill: els.autoPillToggle.checked,
      applyPopups: els.applyPopupsToggle.checked,
      compactMode: els.compactModeToggle.checked
    };
    els.settingsSavedMsg.classList.remove('is-error');
    const res = await adapter
      .sendMessage({ type: 'SAVE_SETTINGS', patch })
      .catch((err) => ({ ok: false, error: err?.message }));
    if (!res?.ok) {
      els.settingsSavedMsg.classList.add('is-error');
      els.settingsSavedMsg.textContent = res?.error || 'Could not save settings.';
      return;
    }
    if (res.settings) {
      state.settings = res.settings;
      state.compactMode = state.settings.compactMode !== false;
      els.densityToggleBtn.textContent = state.compactMode ? 'Show quotes' : 'Compact';
      els.densityToggleBtn.setAttribute('aria-pressed', String(!state.compactMode));
      renderFindings();
    }
    els.settingsSavedMsg.textContent = 'Saved.';
    setTimeout(() => {
      if (!els.settingsSavedMsg.classList.contains('is-error')) els.settingsSavedMsg.textContent = '';
    }, 2000);
  });

  els.clearCacheBtn.addEventListener('click', async () => {
    els.settingsSavedMsg.classList.remove('is-error');
    await adapter.sendMessage({ type: 'CLEAR_CACHE' });
    els.settingsSavedMsg.textContent = 'Cache cleared.';
    setTimeout(() => {
      if (!els.settingsSavedMsg.classList.contains('is-error')) els.settingsSavedMsg.textContent = '';
    }, 2000);
  });

  els.clearHistoryBtn.addEventListener('click', async () => {
    await adapter.sendMessage({ type: 'CLEAR_CACHE' });
    renderHistory();
    showToast('History cleared');
  });

  els.deepScanBtn.addEventListener('click', () => {
    if (state.currentDoc?.text) analyzeDocument(state.currentDoc, { forceRefresh: true });
    else if (state.currentDoc?.url && /^https?:\/\//i.test(state.currentDoc.url)) {
      fetchAndAnalyzeUrl(state.currentDoc.url, state.currentDoc.docType, { forceRefresh: true });
    }
  });

  els.tabFindings.addEventListener('click', () => setActiveTab('findings'));
  els.tabTldr.addEventListener('click', () => setActiveTab('tldr'));
  els.tabAsk.addEventListener('click', () => setActiveTab('ask'));
  els.tabHistory.addEventListener('click', () => setActiveTab('history'));

  document.querySelectorAll('.f-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedSeverity = btn.dataset.severity;
      state.focusedClauseIdx = -1;
      document.querySelectorAll('.f-pill').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      renderFindings();
    });
  });

  els.scanAnywayBtn.addEventListener('click', () => {
    if (!state.pageExtract) return;
    analyzeDocument({
      url: state.pageExtract.url,
      domain: state.pageExtract.domain,
      title: state.pageExtract.title,
      docType: state.pageExtract.docType || 'Page',
      text: state.pageExtract.text,
      isLiveTab: true
    });
  });

  els.togglePasteBtn.addEventListener('click', () => {
    els.pastePanel.hidden = !els.pastePanel.hidden;
    if (!els.pastePanel.hidden) els.pasteTextarea.focus();
  });

  els.analyzePasteBtn.addEventListener('click', () => {
    const pasted = els.pasteTextarea.value.trim();
    if (pasted.length < 60) {
      setBanner('Paste at least a paragraph to analyze.', true);
      return;
    }
    analyzeDocument({
      url: 'pasted://fine-print',
      domain: 'Pasted text',
      title: 'Pasted Legal Text',
      docType: 'Fine Print',
      text: pasted,
      isLiveTab: false
    });
  });

  els.askForm.addEventListener('submit', (e) => {
    e.preventDefault();
    handleAskQuestion(els.askInput.value);
  });

  if (globalThis.chrome?.tabs?.onActivated) {
    chrome.tabs.onActivated.addListener((info) => {
      state.activeTabId = info?.tabId ?? state.activeTabId;
      scheduleTabRefresh();
    });
  }

  if (globalThis.chrome?.tabs?.onUpdated) {
    chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      if (!tab?.active && tabId !== state.activeTabId) return;
      const urlChanged = typeof changeInfo.url === 'string' && changeInfo.url !== state.lastTabUrl;
      if (changeInfo.status !== 'complete' && !urlChanged) return;
      if (tabId === state.lastTabId && (tab?.url || '') === state.lastTabUrl && changeInfo.status !== 'complete') return;
      scheduleTabRefresh();
    });
  }

  if (globalThis.chrome?.windows?.onFocusChanged) {
    chrome.windows.onFocusChanged.addListener((windowId) => {
      if (windowId === chrome.windows.WINDOW_ID_NONE) return;
      adapter.getActiveTab().then((tab) => {
        if (!tab?.id) return;
        if (tab.id !== state.lastTabId || (tab.url || '') !== state.lastTabUrl) {
          scheduleTabRefresh();
        }
      }).catch(() => {});
    });
  }

  if (globalThis.chrome?.storage?.session?.onChanged) {
    chrome.storage.session.onChanged.addListener((changes) => {
      const trig = changes?.clause_pending_trigger?.newValue;
      if (!trig || Date.now() - trig.ts >= 15000) return;
      if (state.activeTabId != null && trig.tabId !== state.activeTabId) return;
      if (trig.mode === 'consent' && trig.targetUrl) {
        chrome.storage.session.remove('clause_pending_trigger').catch(() => {});
        const matched = state.discoveredLinks.find((l) => l.url === trig.targetUrl);
        fetchAndAnalyzeUrl(trig.targetUrl, matched?.docType || 'Policy');
      } else {
        scheduleTabRefresh();
      }
    });
  }
}

async function init() {
  wireEvents();
  const res = await adapter.sendMessage({ type: 'GET_SETTINGS' }).catch(() => null);
  state.settings = res?.settings || {};
  applyTheme(state.settings.theme || 'system');
  syncSettingsUi(state.settings);
  await loadActiveTab();
}

init();
