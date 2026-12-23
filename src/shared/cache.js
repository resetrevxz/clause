import { DEFAULT_OPENCODE_MODELS } from './types.js';

const CACHE_KEY = 'clause_analysis_cache_v1';
const SETTINGS_KEY = 'clause_settings_v1';
const MAX_CACHE_ENTRIES = 40;
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DOC_SELECTOR_PARAMS = new Set(['doc', 'page', 'type', 'policy', 'lang', 'section']);

export const DEFAULT_SETTINGS = {
  autoPill: true,
  applyPopups: true,
  compactMode: true,
  preferredEngine: 'auto', // 'auto' | 'opencode' | 'byok' | 'heuristic'
  opencodeModel: DEFAULT_OPENCODE_MODELS[0],
  byokEndpoint: 'https://openrouter.ai/api/v1/chat/completions',
  byokApiKey: '',
  byokModel: 'deepseek/deepseek-chat-v3-0324:free',
  theme: 'system', // 'system' | 'light' | 'dark'
  snoozedDomains: []
};

export function hashText(str) {
  let hash = 2166136261;
  const input = String(str || '');
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function normalizeUrlKey(rawUrl) {
  try {
    const u = new URL(rawUrl);
    u.hash = '';
    const kept = [];
    for (const [k, v] of u.searchParams.entries()) {
      const key = k.toLowerCase();
      if (DOC_SELECTOR_PARAMS.has(key)) {
        kept.push([key, v]);
      }
    }
    kept.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    const base = `${u.origin}${u.pathname}`.replace(/\/+$/, '').toLowerCase();
    if (kept.length === 0) return base;
    const qs = new URLSearchParams(kept).toString();
    return `${base}?${qs}`;
  } catch {
    return String(rawUrl || '').toLowerCase().trim();
  }
}

export function makeCacheKey(url, text, engineTier) {
  return `${normalizeUrlKey(url)}::${hashText(text)}::${engineTier}`;
}

export async function getSettings() {
  if (!globalThis.chrome?.storage?.local) return { ...DEFAULT_SETTINGS };
  const stored = await chrome.storage.local.get(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...(stored?.[SETTINGS_KEY] || {}) };
}

export async function saveSettings(patch) {
  const current = await getSettings();
  const next = { ...current, ...patch };
  if (globalThis.chrome?.storage?.local) {
    await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  }
  return next;
}

export async function getCachedAnalysis(cacheKey) {
  if (!globalThis.chrome?.storage?.local) return null;
  const stored = await chrome.storage.local.get(CACHE_KEY);
  const map = stored?.[CACHE_KEY] || {};
  const entry = map[cacheKey];
  if (!entry) return null;
  if (Date.now() - (entry.savedAt || 0) > CACHE_TTL_MS) return null;
  return {
    ...entry.result,
    provenance: { ...entry.result.provenance, cached: true }
  };
}

export async function setCachedAnalysis(cacheKey, result) {
  if (!globalThis.chrome?.storage?.local) return;
  const stored = await chrome.storage.local.get(CACHE_KEY);
  const map = { ...(stored?.[CACHE_KEY] || {}) };
  map[cacheKey] = { savedAt: Date.now(), result };

  const keys = Object.keys(map);
  if (keys.length > MAX_CACHE_ENTRIES) {
    keys
      .sort((a, b) => (map[a].savedAt || 0) - (map[b].savedAt || 0))
      .slice(0, keys.length - MAX_CACHE_ENTRIES)
      .forEach((k) => delete map[k]);
  }

  await chrome.storage.local.set({ [CACHE_KEY]: map });
}

export async function listRecentAnalyses(limit = 20) {
  if (!globalThis.chrome?.storage?.local) return [];
  const stored = await chrome.storage.local.get(CACHE_KEY);
  const map = stored?.[CACHE_KEY] || {};
  return Object.values(map)
    .filter((entry) => entry?.result && Date.now() - (entry.savedAt || 0) <= CACHE_TTL_MS)
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
    .slice(0, limit)
    .map((entry) => ({
      savedAt: entry.savedAt,
      result: entry.result
    }));
}

export async function clearAnalysisCache() {
  if (!globalThis.chrome?.storage?.local) return;
  await chrome.storage.local.remove(CACHE_KEY);
}

export async function snoozeDomain(hostname) {
  const clean = String(hostname || '').toLowerCase().replace(/^www\./, '').trim();
  if (!clean) return await getSettings();
  const current = await getSettings();
  const list = Array.isArray(current.snoozedDomains) ? current.snoozedDomains : [];
  if (list.includes(clean)) return current;
  return await saveSettings({ snoozedDomains: [...list, clean].slice(-60) });
}
