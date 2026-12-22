import {
  DEFAULT_OPENCODE_MODELS,
  countWords,
  normalizeAnalysisResult
} from '../shared/types.js';
import { analyzeHeuristically, answerHeuristically } from '../shared/heuristic-engine.js';
import { lookupTosdr } from '../shared/tosdr.js';
import { buildAnalyzePrompt, buildAskPrompt, extractJsonObject } from '../shared/prompt-builder.js';
import {
  clearAnalysisCache,
  getCachedAnalysis,
  getSettings,
  listRecentAnalyses,
  makeCacheKey,
  saveSettings,
  setCachedAnalysis,
  snoozeDomain
} from '../shared/cache.js';

const NATIVE_HOST_NAME = 'com.clause.opencode';
const MAX_POLICY_BYTES = 600_000;
const inFlightPolicyFetches = new Map();

if (chrome.sidePanel?.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

function resolveCacheTier(settings) {
  return settings?.preferredEngine === 'byok' ? 'byok' : 'ai';
}

function sendNative(payload, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('OpenCode bridge timed out'));
    }, timeoutMs);

    try {
      chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, payload, (response) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const err = chrome.runtime.lastError;
        if (err) {
          reject(new Error(err.message || 'Native host unavailable'));
          return;
        }
        if (!response) {
          reject(new Error('Empty response from OpenCode native host'));
          return;
        }
        if (response.ok === false) {
          reject(new Error(response.error || 'OpenCode host returned an error'));
          return;
        }
        resolve(response);
      });
    } catch (e) {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(e);
      }
    }
  });
}

function htmlToPlainText(html) {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const rawTitle = titleMatch ? decodeEntities(titleMatch[1].replace(/\s+/g, ' ').trim()) : '';

  let body = html;
  const mainMatch =
    html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) ||
    html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ||
    html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  if (mainMatch) body = mainMatch[1];

  body = body
    .replace(/<(script|style|noscript|svg|iframe|nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, '\n')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|section|article|li|h[1-6]|tr|blockquote|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');

  const text = decodeEntities(body)
    .replace(/[ \t\r]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();

  return { title: rawTitle, text };
}

function decodeEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

async function fetchPolicyUrl(url) {
  if (inFlightPolicyFetches.has(url)) return inFlightPolicyFetches.get(url);

  const task = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 14000);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9' }
      });
      if (!res.ok) {
        throw new Error(`Could not fetch policy (HTTP ${res.status})`);
      }
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType && !/text\/html|application\/xhtml|text\/plain/.test(contentType)) {
        throw new Error('Linked file is not a readable HTML or text policy.');
      }
      const rawFull = await res.text();
      const raw = rawFull.length > MAX_POLICY_BYTES ? rawFull.slice(0, MAX_POLICY_BYTES) : rawFull;
      const parsed = contentType.includes('text/plain')
        ? { title: '', text: raw.trim() }
        : htmlToPlainText(raw);

      if (parsed.text.length < 180) {
        throw new Error('Linked page returned too little readable text — open the link directly to scan.');
      }
      const parsedUrl = new URL(url);
      return {
        url,
        domain: parsedUrl.hostname.replace(/^www\./, ''),
        title: parsed.title || parsedUrl.pathname.split('/').filter(Boolean).pop() || 'Legal Policy',
        text: parsed.text
      };
    } finally {
      clearTimeout(timer);
    }
  })().finally(() => {
    inFlightPolicyFetches.delete(url);
  });

  inFlightPolicyFetches.set(url, task);
  return task;
}

async function callByok(settings, prompt) {
  if (!settings.byokEndpoint || !settings.byokApiKey) {
    throw new Error('Custom API endpoint or key not configured');
  }
  const res = await fetch(settings.byokEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${settings.byokApiKey}`
    },
    body: JSON.stringify({
      model: settings.byokModel || 'deepseek/deepseek-chat-v3-0324:free',
      temperature: 0.15,
      messages: [
        { role: 'system', content: 'You are Clause, a legal fine-print analyst. Always reply with a single valid JSON object.' },
        { role: 'user', content: prompt }
      ]
    })
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Custom API error (${res.status}): ${errText.slice(0, 140)}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (!content) throw new Error('Custom API returned empty content');
  return {
    text: content,
    model: data?.model || settings.byokModel || 'Custom API'
  };
}

async function runAnalyzeInstant({ url, domain, title, docType, text }) {
  const tosdrPromise = lookupTosdr(domain).catch(() => null);
  const heuristic = analyzeHeuristically(text, { url, domain, title, docType });
  const tosdr = await tosdrPromise;
  if (tosdr) {
    heuristic.provenance.tosdr = tosdr;
  }
  return heuristic;
}

async function runAnalyzeDeep({ url, domain, title, docType, text, forceRefresh, tosdr }) {
  const settings = await getSettings();
  const enginePref = settings.preferredEngine || 'auto';
  const wordCount = countWords(text);

  if (enginePref === 'heuristic') {
    const result = await runAnalyzeInstant({ url, domain, title, docType, text });
    return { status: 'ok', result };
  }

  const cacheTier = resolveCacheTier(settings);
  const cacheKey = makeCacheKey(url, text, cacheTier);
  if (!forceRefresh) {
    const cached = await getCachedAnalysis(cacheKey);
    if (cached) {
      if (tosdr && !cached.provenance.tosdr) cached.provenance.tosdr = tosdr;
      return { status: 'ok', result: cached };
    }
  }

  const resolvedTosdr = tosdr !== undefined ? tosdr : await lookupTosdr(domain).catch(() => null);
  const prompt = buildAnalyzePrompt(text, { title, domain, url });
  let opencodeError = '';
  let byokError = '';

  if (enginePref === 'auto' || enginePref === 'opencode') {
    try {
      const selectedModel = settings.opencodeModel || DEFAULT_OPENCODE_MODELS[0];
      const fallbackModels = DEFAULT_OPENCODE_MODELS.filter((m) => m !== selectedModel);
      const nativeResp = await sendNative({
        action: 'analyze',
        prompt,
        model: selectedModel,
        fallbackModels
      });
      const parsed = extractJsonObject(nativeResp.text);
      const result = normalizeAnalysisResult(parsed, {
        url,
        domain,
        title,
        docType,
        wordCount,
        engine: 'opencode',
        model: nativeResp.model || selectedModel,
        tosdr: resolvedTosdr,
        note: nativeResp.rotated ? `Auto-switched to ${nativeResp.model}` : ''
      });
      await setCachedAnalysis(cacheKey, result);
      return { status: 'ok', result };
    } catch (err) {
      opencodeError = err.message || 'OpenCode unavailable';
      if (enginePref === 'opencode') {
        return {
          status: 'error',
          error: opencodeError,
          needsBridgeInstall: /not found|forbidden|specified native messaging host/i.test(opencodeError)
        };
      }
    }
  }

  if (enginePref === 'byok' || (enginePref === 'auto' && settings.byokApiKey)) {
    try {
      const byokResp = await callByok(settings, prompt);
      const parsed = extractJsonObject(byokResp.text);
      const result = normalizeAnalysisResult(parsed, {
        url,
        domain,
        title,
        docType,
        wordCount,
        engine: 'byok',
        model: byokResp.model,
        tosdr: resolvedTosdr
      });
      await setCachedAnalysis(cacheKey, result);
      return { status: 'ok', result };
    } catch (err) {
      byokError = err.message || 'Custom API error';
      if (enginePref === 'byok') {
        return { status: 'error', error: byokError };
      }
    }
  }

  const combinedErr = [opencodeError, byokError].filter(Boolean).join(' · ');
  return {
    status: 'instant_only',
    tosdr: resolvedTosdr,
    opencodeError: combinedErr
  };
}

async function runAskDeep({ text, question, meta }) {
  const settings = await getSettings();
  const enginePref = settings.preferredEngine || 'auto';
  const prompt = buildAskPrompt(text, question, meta);

  if (enginePref === 'auto' || enginePref === 'opencode') {
    try {
      const selectedModel = settings.opencodeModel || DEFAULT_OPENCODE_MODELS[0];
      const fallbackModels = DEFAULT_OPENCODE_MODELS.filter((m) => m !== selectedModel);
      const nativeResp = await sendNative({
        action: 'ask',
        prompt,
        model: selectedModel,
        fallbackModels
      });
      const parsed = extractJsonObject(nativeResp.text);
      return {
        status: 'ok',
        answer: String(parsed.answer || '').trim(),
        quote: String(parsed.quote || '').trim(),
        engine: 'opencode',
        model: nativeResp.model || selectedModel
      };
    } catch (err) {
      if (enginePref === 'opencode') {
        return { status: 'error', error: err.message };
      }
    }
  }

  if (enginePref === 'byok' || (enginePref === 'auto' && settings.byokApiKey)) {
    try {
      const byokResp = await callByok(settings, prompt);
      const parsed = extractJsonObject(byokResp.text);
      return {
        status: 'ok',
        answer: String(parsed.answer || '').trim(),
        quote: String(parsed.quote || '').trim(),
        engine: 'byok',
        model: byokResp.model
      };
    } catch (err) {
      if (enginePref === 'byok') {
        return { status: 'error', error: err.message };
      }
    }
  }

  return { status: 'ok', ...answerHeuristically(text, question), model: 'Clause Local Match' };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  (async () => {
    switch (message.type) {
      case 'PAGE_SIGNAL': {
        const tabId = sender.tab?.id;
        if (tabId != null) {
          if (message.kind === 'legal' || message.kind === 'consent') {
            chrome.action.setBadgeText({ tabId, text: message.kind === 'legal' ? '§' : '•' }).catch(() => {});
            chrome.action.setBadgeBackgroundColor({ tabId, color: '#2448a8' }).catch(() => {});
          } else {
            chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
          }
        }
        sendResponse({ ok: true });
        return;
      }

      case 'OPEN_SIDEPANEL': {
        const tabId = sender.tab?.id;
        if (tabId == null) {
          sendResponse({ ok: false, error: 'No tab id' });
          return;
        }
        if (chrome.storage?.session) {
          await chrome.storage.session.set({
            clause_pending_trigger: {
              tabId,
              targetUrl: message.targetUrl || '',
              mode: message.mode || 'page',
              ts: Date.now()
            }
          });
        }
        try {
          await chrome.sidePanel.open({ tabId });
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ ok: false, error: err.message });
        }
        return;
      }

      case 'CHECK_NATIVE_HOST': {
        try {
          const resp = await sendNative({ action: 'ping' });
          sendResponse({ ok: true, connected: true, ...resp });
        } catch (err) {
          sendResponse({ ok: true, connected: false, error: err.message });
        }
        return;
      }

      case 'FETCH_POLICY_URL': {
        try {
          const doc = await fetchPolicyUrl(message.url);
          sendResponse({ ok: true, doc });
        } catch (err) {
          sendResponse({ ok: false, error: err.message });
        }
        return;
      }

      case 'ANALYZE_INSTANT': {
        const result = await runAnalyzeInstant(message.payload);
        sendResponse({ ok: true, result });
        return;
      }

      case 'ANALYZE_DEEP': {
        const outcome = await runAnalyzeDeep(message.payload);
        sendResponse({ ok: true, ...outcome });
        return;
      }

      case 'ASK_DEEP': {
        const outcome = await runAskDeep(message.payload);
        sendResponse({ ok: true, ...outcome });
        return;
      }

      case 'GET_SETTINGS': {
        sendResponse({ ok: true, settings: await getSettings() });
        return;
      }

      case 'SAVE_SETTINGS': {
        const settings = await saveSettings(message.patch || {});
        sendResponse({ ok: true, settings });
        return;
      }

      case 'CLEAR_CACHE': {
        await clearAnalysisCache();
        sendResponse({ ok: true });
        return;
      }

      case 'LIST_HISTORY': {
        const items = await listRecentAnalyses(message.limit || 20);
        sendResponse({ ok: true, items });
        return;
      }

      case 'SNOOZE_DOMAIN': {
        const settings = await snoozeDomain(message.domain);
        sendResponse({ ok: true, settings });
        return;
      }

      case 'PREFETCH_POLICIES': {
        const settings = await getSettings();
        const cacheTier = resolveCacheTier(settings);
        const links = Array.isArray(message.links) ? message.links.slice(0, 4) : [];
        const settled = await Promise.allSettled(
          links.map(async (link) => {
            const doc = await fetchPolicyUrl(link.url);
            const cacheKey = makeCacheKey(doc.url, doc.text, cacheTier);
            const cachedAi = await getCachedAnalysis(cacheKey);
            const analysis =
              cachedAi ||
              (await runAnalyzeInstant({
                url: doc.url,
                domain: doc.domain,
                title: doc.title,
                docType: link.docType || 'Policy',
                text: doc.text
              }));
            return { url: link.url, docType: link.docType || analysis.docType, doc, analysis };
          })
        );
        const items = settled
          .filter((r) => r.status === 'fulfilled')
          .map((r) => r.value);
        sendResponse({ ok: true, items });
        return;
      }

      case 'QUICK_BRIEF': {
        try {
          const settings = await getSettings();
          const cacheTier = resolveCacheTier(settings);
          let doc = null;
          if (message.url && !message.text) {
            doc = await fetchPolicyUrl(message.url);
          } else {
            doc = {
              url: message.url || '',
              domain: message.domain || '',
              title: message.title || 'Legal Policy',
              text: message.text || ''
            };
          }
          const cacheKey = makeCacheKey(doc.url, doc.text, cacheTier);
          const cachedAi = await getCachedAnalysis(cacheKey);
          const result =
            cachedAi ||
            (await runAnalyzeInstant({
              url: doc.url,
              domain: doc.domain,
              title: doc.title,
              docType: message.docType || 'Policy',
              text: doc.text
            }));
          sendResponse({
            ok: true,
            brief: {
              url: result.url,
              domain: result.domain,
              title: result.title,
              docType: result.docType,
              score: result.score,
              grade: result.grade,
              gradeLabel: result.gradeLabel,
              headline: result.headline,
              quickTags: result.quickTags,
              bottomLine: result.bottomLine,
              tldr: result.tldr,
              counts: result.counts,
              readingTimeMinutes: result.readingTimeMinutes,
              tosdr: result.provenance?.tosdr || null,
              engine: result.provenance?.engine || 'heuristic'
            }
          });
        } catch (err) {
          sendResponse({ ok: false, error: err?.message || 'Could not load quick brief' });
        }
        return;
      }

      default:
        sendResponse({ ok: false, error: `Unknown message: ${message.type}` });
    }
  })().catch((err) => {
    sendResponse({ ok: false, error: err?.message || 'Unexpected service worker error' });
  });

  return true;
});
