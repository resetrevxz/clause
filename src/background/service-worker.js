import {
  DEFAULT_OPENCODE_MODELS,
  countWords,
  normalizeAnalysisResult
} from '../shared/types.js';
import * as sharedTypes from '../shared/types.js';
import { analyzeHeuristically, answerHeuristically } from '../shared/heuristic-engine.js';
import { lookupTosdr } from '../shared/tosdr.js';
import { buildAnalyzePrompt, buildAskPrompt, extractJsonObject, verifyQuotedExcerpt } from '../shared/prompt-builder.js';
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
const MAX_BYOK_RESPONSE_BYTES = 2_000_000;
const MAX_BYOK_ERROR_BYTES = 16_384;
const POLICY_FETCH_TIMEOUT_MS = 14_000;
const BYOK_TIMEOUT_MS = 60_000;
const MAX_INPUT_TEXT_CHARS = 2_000_000;
const MAX_URL_CHARS = 8_192;
const MAX_QUESTION_CHARS = 2_000;
const MODEL_NAME_RE = /^[a-zA-Z0-9._:/#-]{1,96}$/;
const BYOK_MODEL_RE = /^[a-zA-Z0-9._:/#-]{1,128}$/;
const ALLOWED_ENGINES = new Set(['auto', 'opencode', 'byok', 'heuristic']);
const ALLOWED_THEMES = new Set(['system', 'light', 'dark']);
const DEFAULT_NATIVE_DEADLINE_MS = 60_000;
const MIN_NATIVE_DEADLINE_MS = 5_000;
const MAX_NATIVE_DEADLINE_MS = 90_000;
const NATIVE_TIMEOUT_GRACE_MS = 5_000;
const PING_NATIVE_DEADLINE_MS = 10_000;

// Per-message sender authorisation matrix, verified against all callers in
// src/content/detector.js and src/sidepanel/sidepanel.js.
// - 'extension': trusted extension pages only (no sender.tab)
// - 'content':   content scripts only (require sender.tab)
// - 'both':      content scripts and trusted extension pages
const MESSAGE_ACCESS = Object.freeze({
  PAGE_SIGNAL: 'content',
  OPEN_SIDEPANEL: 'content',
  SNOOZE_DOMAIN: 'both',
  GET_SETTINGS: 'both',
  QUICK_BRIEF: 'both', // Required by detector.js for inline link grading / signup badges
  CHECK_NATIVE_HOST: 'extension',
  FETCH_POLICY_URL: 'extension',
  ANALYZE_INSTANT: 'extension',
  ANALYZE_DEEP: 'extension',
  ASK_DEEP: 'extension',
  SAVE_SETTINGS: 'extension',
  CLEAR_CACHE: 'extension',
  LIST_HISTORY: 'extension',
  PREFETCH_POLICIES: 'extension'
});

const inFlightPolicyFetches = new Map();

function restrictStorageAccess() {
  for (const areaName of ['local', 'session']) {
    try {
      const area = globalThis.chrome?.storage?.[areaName];
      if (typeof area?.setAccessLevel === 'function') {
        Promise.resolve(area.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })).catch(() => {});
      }
    } catch {
      // Storage access-level API unavailable; non-fatal.
    }
  }
}

restrictStorageAccess();

if (chrome.sidePanel?.setPanelBehavior) {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

function resolveCacheTier(settings) {
  const s = settings || {};
  if (s.preferredEngine === 'byok') {
    const byokModel = typeof s.byokModel === 'string' && s.byokModel && BYOK_MODEL_RE.test(s.byokModel)
      ? s.byokModel
      : 'default';
    return `byok:${byokModel}`;
  }
  const opencodeModel = resolveSafeModel(s.opencodeModel);
  const base = `opencode:${opencodeModel}`;
  if (s.preferredEngine === 'auto' && s.byokApiKey) {
    const byokModel = typeof s.byokModel === 'string' && s.byokModel && BYOK_MODEL_RE.test(s.byokModel)
      ? s.byokModel
      : 'default';
    return `${base}:byok:${byokModel}`;
  }
  return base;
}

function isTrustedExtensionSender(sender) {
  const runtimeId = chrome.runtime?.id;
  if (!runtimeId || !sender || sender.id !== runtimeId) return false;
  if (sender.tab) return false;
  if (sender.url) {
    try {
      const parsed = new URL(sender.url);
      if (parsed.protocol !== 'chrome-extension:' || parsed.hostname !== runtimeId) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function isContentScriptSender(sender) {
  const runtimeId = chrome.runtime?.id;
  return Boolean(runtimeId && sender && sender.id === runtimeId && sender.tab);
}

function assertMessageAuthorized(message, sender) {
  if (!message || typeof message !== 'object' || Array.isArray(message) || typeof message.type !== 'string') {
    throw new Error('Invalid message format');
  }
  const access = MESSAGE_ACCESS[message.type];
  if (!access) throw new Error(`Unknown message type: ${message.type}`);

  const fromExtension = isTrustedExtensionSender(sender);
  const fromContent = isContentScriptSender(sender);
  if (!fromExtension && !fromContent) {
    throw new Error('Unauthorized sender');
  }
  if (access === 'extension' && !fromExtension) {
    throw new Error('Forbidden: this action is only allowed from extension pages');
  }
  if (access === 'content' && !fromContent) {
    throw new Error('Forbidden: this action is only allowed from content scripts');
  }
}

function assertPlainObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
}

function readBoundedString(value, label, maxChars, { required = false, fallback = '' } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Error(`Missing or empty field: ${label}`);
    return fallback;
  }
  if (typeof value !== 'string') throw new Error(`Field ${label} must be a string`);
  if (value.length > maxChars) throw new Error(`Field ${label} exceeds maximum length (${maxChars})`);
  return value;
}

function toPublicSettings(settings) {
  const s = settings || {};
  return {
    autoPill: s.autoPill !== false,
    applyPopups: s.applyPopups !== false,
    snoozedDomains: Array.isArray(s.snoozedDomains)
      ? s.snoozedDomains.filter((d) => typeof d === 'string').slice(0, 60)
      : []
  };
}

function normalizeHostname(value, label = 'domain') {
  const raw = String(value ?? '').toLowerCase().trim().replace(/^www\./, '');
  if (!raw || raw.length > 253 || /[\s/:@\\]/.test(raw)) {
    throw new Error(`Invalid ${label}`);
  }
  const labels = raw.split('.');
  for (const part of labels) {
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(part)) {
      throw new Error(`Invalid ${label}`);
    }
  }
  return raw;
}

function resolveSafeModel(rawModel) {
  return typeof rawModel === 'string' && MODEL_NAME_RE.test(rawModel)
    ? rawModel
    : DEFAULT_OPENCODE_MODELS[0];
}

function assertSafeByokEndpoint(rawEndpoint) {
  const endpoint = readBoundedString(rawEndpoint, 'byokEndpoint', 2048, { required: true });
  let parsed;
  try {
    parsed = new URL(endpoint);
  } catch {
    throw new Error('Invalid BYOK endpoint URL');
  }
  if (parsed.username || parsed.password) {
    throw new Error('BYOK endpoint must not include credentials');
  }
  if (parsed.protocol === 'https:') return parsed.href;
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (parsed.protocol === 'http:' && (host === 'localhost' || host === '127.0.0.1' || host === '::1')) {
    return parsed.href;
  }
  throw new Error('BYOK endpoint must use HTTPS (or HTTP on loopback only)');
}

function validateSettingsPatch(patch) {
  assertPlainObject(patch, 'Settings patch');
  const clean = {};
  const has = (key) => Object.prototype.hasOwnProperty.call(patch, key);

  for (const key of ['autoPill', 'applyPopups', 'compactMode']) {
    if (has(key)) {
      if (typeof patch[key] !== 'boolean') throw new Error(`Field ${key} must be a boolean`);
      clean[key] = patch[key];
    }
  }

  if (has('preferredEngine')) {
    if (!ALLOWED_ENGINES.has(patch.preferredEngine)) {
      throw new Error('Invalid preferredEngine value');
    }
    clean.preferredEngine = patch.preferredEngine;
  }

  if (has('theme')) {
    if (!ALLOWED_THEMES.has(patch.theme)) throw new Error('Invalid theme value');
    clean.theme = patch.theme;
  }

  if (has('opencodeModel')) {
    if (typeof patch.opencodeModel !== 'string' || !MODEL_NAME_RE.test(patch.opencodeModel)) {
      throw new Error('Invalid opencodeModel value');
    }
    clean.opencodeModel = patch.opencodeModel;
  }

  if (has('byokModel')) {
    if (typeof patch.byokModel !== 'string') throw new Error('Invalid byokModel value');
    if (patch.byokModel !== '' && !BYOK_MODEL_RE.test(patch.byokModel)) {
      throw new Error('Invalid byokModel value');
    }
    clean.byokModel = patch.byokModel;
  }

  if (has('byokEndpoint')) {
    if (typeof patch.byokEndpoint !== 'string') throw new Error('Invalid byokEndpoint value');
    clean.byokEndpoint = patch.byokEndpoint === '' ? '' : assertSafeByokEndpoint(patch.byokEndpoint);
  }

  if (has('byokApiKey')) {
    if (typeof patch.byokApiKey !== 'string' || patch.byokApiKey.length > 512 || /[\r\n\0]/.test(patch.byokApiKey)) {
      throw new Error('Invalid byokApiKey value');
    }
    clean.byokApiKey = patch.byokApiKey;
  }

  if (has('snoozedDomains')) {
    if (!Array.isArray(patch.snoozedDomains) || patch.snoozedDomains.length > 60) {
      throw new Error('snoozedDomains must be an array of at most 60 domains');
    }
    clean.snoozedDomains = Array.from(new Set(patch.snoozedDomains.map((d) => normalizeHostname(d))));
  }

  if (Object.keys(clean).length === 0) {
    throw new Error('Settings patch contains no supported fields');
  }
  return clean;
}

function validateAnalyzePayload(payload) {
  assertPlainObject(payload, 'Analysis payload');
  const text = readBoundedString(payload.text, 'text', MAX_INPUT_TEXT_CHARS, { required: true });
  const result = {
    text,
    url: readBoundedString(payload.url, 'url', MAX_URL_CHARS, { fallback: '' }),
    domain: readBoundedString(payload.domain, 'domain', 253, { fallback: '' }),
    title: readBoundedString(payload.title, 'title', 500, { fallback: 'Legal Policy' }),
    docType: readBoundedString(payload.docType, 'docType', 100, { fallback: 'Policy' }),
    forceRefresh: payload.forceRefresh === true
  };
  if (payload.tosdr === null || (payload.tosdr && typeof payload.tosdr === 'object' && !Array.isArray(payload.tosdr))) {
    result.tosdr = payload.tosdr;
  }
  return result;
}

function validateAskPayload(payload) {
  assertPlainObject(payload, 'Ask payload');
  const text = readBoundedString(payload.text, 'text', MAX_INPUT_TEXT_CHARS, { required: true });
  const question = readBoundedString(payload.question, 'question', MAX_QUESTION_CHARS, { required: true }).trim();
  if (!question) throw new Error('Missing or empty field: question');
  const meta = {};
  if (payload.meta !== undefined && payload.meta !== null) {
    assertPlainObject(payload.meta, 'Ask meta');
    meta.title = readBoundedString(payload.meta.title, 'meta.title', 500, { fallback: '' });
    meta.domain = readBoundedString(payload.meta.domain, 'meta.domain', 253, { fallback: '' });
  }
  return { text, question, meta };
}

// --- SSRF destination validation (initial URL and every redirect hop) ---

function isPrivateOrSpecialIpv4(num) {
  if (!Number.isInteger(num) || num < 0 || num > 0xffffffff) return true;
  const a = (num >>> 24) & 0xff;
  const b = (num >>> 16) & 0xff;
  const c = (num >>> 8) & 0xff;
  if (a === 0) return true; // 0.0.0.0/8 ("this network")
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 benchmarking
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return false;
}

function ipv4FromWords(hi, lo) {
  return ((hi << 16) | lo) >>> 0;
}

function parseIpv6Words(inner) {
  const clean = inner.toLowerCase().split('%')[0];
  const dc = clean.indexOf('::');
  if (dc !== clean.lastIndexOf('::')) return null;

  const expandPart = (part) => {
    if (!part) return [];
    const tokens = part.split(':');
    const out = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i];
      if (tok.includes('.')) {
        if (i !== tokens.length - 1 || !/^\d{1,3}(\.\d{1,3}){3}$/.test(tok)) return null;
        const octets = tok.split('.').map(Number);
        if (octets.some((n) => n > 255)) return null;
        const val = ipv4FromWords((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
        out.push(val >>> 16, val & 0xffff);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        out.push(parseInt(tok, 16));
      }
    }
    return out;
  };

  if (dc === -1) {
    const words = expandPart(clean);
    return words && words.length === 8 ? words : null;
  }
  const head = expandPart(clean.slice(0, dc));
  const tail = expandPart(clean.slice(dc + 2));
  if (!head || !tail || head.length + tail.length > 7) return null;
  const zeros = new Array(8 - head.length - tail.length).fill(0);
  return [...head, ...zeros, ...tail];
}

function isPrivateOrSpecialIpv6(inner) {
  const w = parseIpv6Words(inner);
  if (!w) return true; // Fail closed on unparseable IPv6 literals
  if (w.every((x) => x === 0)) return true; // :: unspecified
  if (w.slice(0, 7).every((x) => x === 0) && w[7] === 1) return true; // ::1 loopback
  if ((w[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((w[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((w[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast

  // IPv4-mapped (::ffff:a.b.c.d) or IPv4-compatible (::a.b.c.d)
  if (w.slice(0, 5).every((x) => x === 0) && (w[5] === 0xffff || w[5] === 0)) {
    const v4 = ipv4FromWords(w[6], w[7]);
    if (w[5] === 0 && (v4 === 0 || v4 === 1)) return true;
    return isPrivateOrSpecialIpv4(v4);
  }
  // 6to4 (2002::/16) embedded IPv4
  if (w[0] === 0x2002) {
    return isPrivateOrSpecialIpv4(ipv4FromWords(w[1], w[2]));
  }
  // NAT64 well-known prefix (64:ff9b::/96) embedded IPv4
  if (w[0] === 0x64 && w[1] === 0xff9b && w.slice(2, 6).every((x) => x === 0)) {
    return isPrivateOrSpecialIpv4(ipv4FromWords(w[6], w[7]));
  }
  return false;
}

function assertSafePolicyUrl(rawUrl) {
  const input = readBoundedString(rawUrl, 'url', MAX_URL_CHARS, { required: true });
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error('Invalid policy URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Policy URL must use http or https');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Policy URL must not include embedded credentials');
  }
  parsed.hash = '';

  const rawHost = parsed.hostname.toLowerCase();
  const host = rawHost.startsWith('[') ? rawHost : rawHost.replace(/\.$/, '');
  if (!host) throw new Error('Invalid policy URL');
  if (host.startsWith('[') && host.endsWith(']')) {
    if (isPrivateOrSpecialIpv6(host.slice(1, -1))) {
      throw new Error('Policy URL targets a private or reserved network address');
    }
  } else if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    const parts = host.split('.').map(Number);
    if (parts.some((n) => n > 255)) throw new Error('Invalid IPv4 address in policy URL');
    const num = ipv4FromWords((parts[0] << 8) | parts[1], (parts[2] << 8) | parts[3]);
    if (isPrivateOrSpecialIpv4(num)) {
      throw new Error('Policy URL targets a private or reserved network address');
    }
  } else {
    const name = host.replace(/\.$/, '');
    if (!name.includes('.')) {
      throw new Error('Policy URL hostname must be a public domain name');
    }
    const blockedSuffixes = ['.localhost', '.local', '.internal', '.home.arpa', '.lan', '.corp'];
    if (blockedSuffixes.some((suffix) => name.endsWith(suffix))) {
      throw new Error('Policy URL targets a local or internal hostname');
    }
  }

  return parsed;
}

async function readResponseTextLimited(res, maxBytes, { rejectOnOversizeLength = true, allowTruncate = false } = {}) {
  const declaredLength = Number(res.headers?.get?.('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes && rejectOnOversizeLength) {
    try { await res.body?.cancel(); } catch { /* ignore */ }
    throw new Error(`Response exceeds maximum allowed size of ${maxBytes} bytes`);
  }

  if (!res.body || typeof res.body.getReader !== 'function') {
    const fallbackBuffer = new Uint8Array(await res.arrayBuffer());
    if (fallbackBuffer.byteLength > maxBytes) {
      if (!allowTruncate) throw new Error(`Response exceeds maximum allowed size of ${maxBytes} bytes`);
      return new TextDecoder('utf-8').decode(fallbackBuffer.subarray(0, maxBytes));
    }
    return new TextDecoder('utf-8').decode(fallbackBuffer);
  }

  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  let oversized = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      const byteLength = value.byteLength;
      if (total + byteLength > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) chunks.push(value.subarray(0, remaining));
        total = maxBytes;
        oversized = true;
        // Stop the network stream immediately instead of downloading the full body.
        try { await reader.cancel('Response size limit reached'); } catch { /* ignore */ }
        break;
      }
      chunks.push(value);
      total += byteLength;
    }
  } finally {
    try { reader.releaseLock(); } catch { /* ignore */ }
  }

  if (oversized && !allowTruncate) {
    throw new Error(`Response exceeds maximum allowed size of ${maxBytes} bytes`);
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8').decode(merged);
}

function resolveNativeDeadlineMs(value) {
  if (value === undefined || value === null || value === '') return DEFAULT_NATIVE_DEADLINE_MS;
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_NATIVE_DEADLINE_MS;
  return Math.min(MAX_NATIVE_DEADLINE_MS, Math.max(MIN_NATIVE_DEADLINE_MS, Math.trunc(n)));
}

async function sendNative(payload, { deadlineMs = DEFAULT_NATIVE_DEADLINE_MS } = {}) {
  const safeDeadlineMs = resolveNativeDeadlineMs(deadlineMs);
  const timeoutMs = safeDeadlineMs + NATIVE_TIMEOUT_GRACE_MS;
  const outbound = { ...payload, deadlineMs: safeDeadlineMs };
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('OpenCode bridge timed out'));
    }, timeoutMs);

    try {
      chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, outbound, (response) => {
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
          reject(new Error(String(response.error || 'OpenCode host returned an error').slice(0, 300)));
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
  const safeCodePoint = (code) => {
    // Reject out-of-range, non-integer, NUL and UTF-16 surrogate code points
    // instead of letting String.fromCodePoint throw RangeError.
    if (!Number.isInteger(code) || code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
      return '\ufffd';
    }
    return String.fromCodePoint(code);
  };

  return String(str || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&#x([0-9a-f]{1,8});/gi, (_, hex) => safeCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d{1,10});/g, (_, num) => safeCodePoint(Number(num)))
    .replace(/&amp;/gi, '&');
}

async function fetchPolicyOnce(url, signal) {
  return fetch(url, {
    // Chrome hides Location on manual redirects (opaqueredirect), so let the
    // browser follow redirects and validate the final res.url before reading
    // any body. Credentials are never sent and the initial URL is pre-checked.
    redirect: 'follow',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal,
    headers: { Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9' }
  });
}

async function fetchPolicySafely(initialUrl, signal) {
  const safeUrl = assertSafePolicyUrl(initialUrl).href;
  const res = await fetchPolicyOnce(safeUrl, signal);

  let finalUrl;
  try {
    if (res.type === 'opaqueredirect') {
      throw new Error('Policy link redirected to an unverifiable destination (blocked for safety)');
    }
    if (res.redirected && !res.url) {
      throw new Error('Policy redirect destination could not be verified');
    }
    // Fail closed if a redirect landed on a private, reserved or non-HTTP target.
    finalUrl = assertSafePolicyUrl(res.url || safeUrl).href;
  } catch (err) {
    try { await res.body?.cancel(); } catch { /* ignore */ }
    throw err;
  }

  return { res, finalUrl };
}

async function fetchPolicyUrl(url) {
  const validatedUrl = assertSafePolicyUrl(url).href;
  if (inFlightPolicyFetches.has(validatedUrl)) return inFlightPolicyFetches.get(validatedUrl);

  const task = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), POLICY_FETCH_TIMEOUT_MS);
    try {
      const { res, finalUrl } = await fetchPolicySafely(validatedUrl, controller.signal);
      if (!res.ok) {
        try { await res.body?.cancel(); } catch { /* ignore */ }
        throw new Error(`Could not fetch policy (HTTP ${res.status})`);
      }
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType && !/text\/html|application\/xhtml|text\/plain/.test(contentType)) {
        try { await res.body?.cancel(); } catch { /* ignore */ }
        throw new Error('Linked file is not a readable HTML or text policy.');
      }

      const raw = await readResponseTextLimited(res, MAX_POLICY_BYTES, { rejectOnOversizeLength: true, allowTruncate: true });
      const parsed = contentType.includes('text/plain')
        ? { title: '', text: raw.trim() }
        : htmlToPlainText(raw);

      if (parsed.text.length < 180) {
        throw new Error('Linked page returned too little readable text — open the link directly to scan.');
      }
      const parsedUrl = new URL(finalUrl);
      return {
        url: finalUrl,
        domain: parsedUrl.hostname.replace(/^www\./, ''),
        title: parsed.title || parsedUrl.pathname.split('/').filter(Boolean).pop() || 'Legal Policy',
        text: parsed.text
      };
    } catch (err) {
      if (controller.signal.aborted) {
        throw new Error('Linked policy fetch timed out');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  })().finally(() => {
    inFlightPolicyFetches.delete(validatedUrl);
  });

  inFlightPolicyFetches.set(validatedUrl, task);
  return task;
}

async function callByok(settings, prompt) {
  if (!settings.byokEndpoint) throw new Error('Custom API endpoint not configured');
  const endpoint = assertSafeByokEndpoint(settings.byokEndpoint);
  if (!settings.byokApiKey || typeof settings.byokApiKey !== 'string') {
    throw new Error('Custom API key not configured');
  }
  if (settings.byokModel && !BYOK_MODEL_RE.test(settings.byokModel)) {
    throw new Error('Invalid custom API model name');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), BYOK_TIMEOUT_MS);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error', // Never forward the Authorization header across redirects
      signal: controller.signal,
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
      const errText = await readResponseTextLimited(res, MAX_BYOK_ERROR_BYTES).catch(() => '');
      throw new Error(`Custom API error (${res.status}): ${errText.slice(0, 140)}`);
    }
    const rawBody = await readResponseTextLimited(res, MAX_BYOK_RESPONSE_BYTES, { rejectOnOversizeLength: true });
    let data;
    try {
      data = JSON.parse(rawBody);
    } catch {
      throw new Error('Custom API returned malformed JSON');
    }
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content) throw new Error('Custom API returned empty content');
    return {
      text: content,
      model: String(data?.model || settings.byokModel || 'Custom API').slice(0, 128)
    };
  } finally {
    clearTimeout(timer);
  }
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

function sanitizeAiParsed(parsed, heuristic, sourceText) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return parsed;
  const next = { ...parsed };
  if (heuristic && heuristic.unsupportedLanguage !== true) {
    if (next.unsupportedLanguage === true) delete next.unsupportedLanguage;
    if (next.grade === 'N/A') delete next.grade;
  }
  if (Array.isArray(next.findings) && typeof sourceText === 'string' && sourceText.length > 0) {
    next.findings = next.findings.map((f) => {
      if (!f || typeof f !== 'object' || !f.quote) return f;
      if (verifyQuotedExcerpt(sourceText, f.quote)) return f;
      return { ...f, quote: '' };
    });
  }
  return next;
}

function applyHeuristicFloorSafely(aiResult, heuristic) {
  const applyFloor = sharedTypes.applyHeuristicFloor;
  if (typeof applyFloor !== 'function') return aiResult;
  try {
    const floored = applyFloor(aiResult, heuristic);
    return floored && typeof floored === 'object' ? floored : aiResult;
  } catch {
    return aiResult;
  }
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
  const heuristic = analyzeHeuristically(text, { url, domain, title, docType });
  if (resolvedTosdr) heuristic.provenance.tosdr = resolvedTosdr;
  const prompt = buildAnalyzePrompt(text, { title, domain, url });
  let opencodeError = '';
  let byokError = '';

  if (enginePref === 'auto' || enginePref === 'opencode') {
    try {
      const selectedModel = resolveSafeModel(settings.opencodeModel);
      const fallbackModels = DEFAULT_OPENCODE_MODELS.filter((m) => m !== selectedModel && MODEL_NAME_RE.test(m));
      const nativeResp = await sendNative(
        {
          action: 'analyze',
          prompt,
          model: selectedModel,
          fallbackModels
        },
        { deadlineMs: DEFAULT_NATIVE_DEADLINE_MS }
      );
      const parsed = sanitizeAiParsed(extractJsonObject(nativeResp.text), heuristic, text);
      const normalized = normalizeAnalysisResult(parsed, {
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
      const result = applyHeuristicFloorSafely(normalized, heuristic);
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
      const parsed = sanitizeAiParsed(extractJsonObject(byokResp.text), heuristic, text);
      const normalized = normalizeAnalysisResult(parsed, {
        url,
        domain,
        title,
        docType,
        wordCount,
        engine: 'byok',
        model: byokResp.model,
        tosdr: resolvedTosdr
      });
      const result = applyHeuristicFloorSafely(normalized, heuristic);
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
      const selectedModel = resolveSafeModel(settings.opencodeModel);
      const fallbackModels = DEFAULT_OPENCODE_MODELS.filter((m) => m !== selectedModel && MODEL_NAME_RE.test(m));
      const nativeResp = await sendNative(
        {
          action: 'ask',
          prompt,
          model: selectedModel,
          fallbackModels
        },
        { deadlineMs: DEFAULT_NATIVE_DEADLINE_MS }
      );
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
  let type = null;
  try {
    assertMessageAuthorized(message, sender);
    type = message.type;
  } catch (err) {
    sendResponse({ ok: false, error: err?.message || 'Unauthorized message' });
    return false;
  }

  const fromExtension = isTrustedExtensionSender(sender);

  // Must invoke chrome.sidePanel.open() synchronously BEFORE any await so
  // Chrome MV3 preserves the originating content-script user gesture token.
  if (type === 'OPEN_SIDEPANEL') {
    let tabId;
    let mode;
    let targetUrl;
    try {
      tabId = sender.tab?.id;
      if (!Number.isInteger(tabId)) {
        sendResponse({ ok: false, error: 'No tab id' });
        return false;
      }
      mode = message.mode === undefined || message.mode === '' ? 'page' : message.mode;
      if (mode !== 'page' && mode !== 'consent') {
        throw new Error('Invalid side panel mode');
      }
      targetUrl = readBoundedString(message.targetUrl, 'targetUrl', 2048, { fallback: '' });
      if (targetUrl) assertSafePolicyUrl(targetUrl);
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || 'Invalid side panel request' });
      return false;
    }

    let openPromise;
    try {
      openPromise = chrome.sidePanel.open({ tabId });
    } catch (err) {
      openPromise = Promise.reject(err);
    }

    if (chrome.storage?.session) {
      Promise.resolve(
        chrome.storage.session.set({
          clause_pending_trigger: {
            tabId,
            targetUrl,
            mode,
            ts: Date.now()
          }
        })
      ).catch(() => {});
    }

    Promise.resolve(openPromise)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => {
        const windowId = sender.tab?.windowId;
        if (Number.isInteger(windowId)) {
          Promise.resolve(chrome.sidePanel.open({ windowId }))
            .then(() => sendResponse({ ok: true }))
            .catch((fallbackErr) => {
              sendResponse({
                ok: false,
                error: fallbackErr?.message || err?.message || 'Could not open side panel'
              });
            });
          return;
        }
        sendResponse({ ok: false, error: err?.message || 'Could not open side panel' });
      });
    return true;
  }

  (async () => {
    switch (type) {
      case 'PAGE_SIGNAL': {
        const kind = readBoundedString(message.kind, 'kind', 32, { fallback: 'none' });
        readBoundedString(message.docType, 'docType', 100, { fallback: '' });
        const tabId = sender.tab?.id;
        if (Number.isInteger(tabId)) {
          if (kind === 'legal' || kind === 'consent') {
            chrome.action.setBadgeText({ tabId, text: kind === 'legal' ? '§' : '•' }).catch(() => {});
            chrome.action.setBadgeBackgroundColor({ tabId, color: '#2448a8' }).catch(() => {});
          } else {
            chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
          }
        }
        sendResponse({ ok: true });
        return;
      }

      case 'CHECK_NATIVE_HOST': {
        try {
          const resp = await sendNative({ action: 'ping' }, { deadlineMs: PING_NATIVE_DEADLINE_MS });
          sendResponse({ ok: true, connected: true, ...resp });
        } catch (err) {
          sendResponse({ ok: true, connected: false, error: err.message });
        }
        return;
      }

      case 'FETCH_POLICY_URL': {
        try {
          const url = readBoundedString(message.url, 'url', MAX_URL_CHARS, { required: true });
          const doc = await fetchPolicyUrl(url);
          sendResponse({ ok: true, doc });
        } catch (err) {
          sendResponse({ ok: false, error: err.message });
        }
        return;
      }

      case 'ANALYZE_INSTANT': {
        const result = await runAnalyzeInstant(validateAnalyzePayload(message.payload));
        sendResponse({ ok: true, result });
        return;
      }

      case 'ANALYZE_DEEP': {
        const outcome = await runAnalyzeDeep(validateAnalyzePayload(message.payload));
        sendResponse({ ok: true, ...outcome });
        return;
      }

      case 'ASK_DEEP': {
        const outcome = await runAskDeep(validateAskPayload(message.payload));
        sendResponse({ ok: true, ...outcome });
        return;
      }

      case 'GET_SETTINGS': {
        const settings = await getSettings();
        sendResponse({ ok: true, settings: fromExtension ? settings : toPublicSettings(settings) });
        return;
      }

      case 'SAVE_SETTINGS': {
        const patch = validateSettingsPatch(message.patch);
        const settings = await saveSettings(patch);
        sendResponse({ ok: true, settings });
        return;
      }

      case 'CLEAR_CACHE': {
        await clearAnalysisCache();
        sendResponse({ ok: true });
        return;
      }

      case 'LIST_HISTORY': {
        const rawLimit = Number(message.limit);
        const limit = Number.isFinite(rawLimit) ? Math.min(40, Math.max(1, Math.trunc(rawLimit))) : 20;
        const items = await listRecentAnalyses(limit);
        sendResponse({ ok: true, items });
        return;
      }

      case 'SNOOZE_DOMAIN': {
        const domain = normalizeHostname(message.domain);
        if (!fromExtension) {
          // Content scripts may only snooze the site they are currently running on.
          let senderHost = '';
          try {
            senderHost = new URL(sender.url || sender.tab?.url || '').hostname.toLowerCase().replace(/^www\./, '');
          } catch {
            throw new Error('Unable to verify sender hostname');
          }
          if (domain !== senderHost) {
            throw new Error('Content scripts can only snooze their own site');
          }
        }
        const settings = await snoozeDomain(domain);
        sendResponse({ ok: true, settings: fromExtension ? settings : toPublicSettings(settings) });
        return;
      }

      case 'PREFETCH_POLICIES': {
        const settings = await getSettings();
        const cacheTier = resolveCacheTier(settings);
        const links = Array.isArray(message.links) ? message.links.slice(0, 4) : [];
        const settled = await Promise.allSettled(
          links.map(async (link) => {
            assertPlainObject(link, 'Prefetch link');
            const linkUrl = readBoundedString(link.url, 'link.url', MAX_URL_CHARS, { required: true });
            const linkDocType = readBoundedString(link.docType, 'link.docType', 100, { fallback: 'Policy' });
            const doc = await fetchPolicyUrl(linkUrl);
            const cacheKey = makeCacheKey(doc.url, doc.text, cacheTier);
            const cachedAi = await getCachedAnalysis(cacheKey);
            const analysis =
              cachedAi ||
              (await runAnalyzeInstant({
                url: doc.url,
                domain: doc.domain,
                title: doc.title,
                docType: linkDocType,
                text: doc.text
              }));
            return { url: linkUrl, docType: linkDocType || analysis.docType, doc, analysis };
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
          const docType = readBoundedString(message.docType, 'docType', 100, { fallback: 'Policy' });
          const url = message.url === undefined || message.url === null
            ? ''
            : readBoundedString(message.url, 'url', MAX_URL_CHARS);
          const settings = await getSettings();
          const cacheTier = resolveCacheTier(settings);
          let doc = null;
          // Content scripts must fetch a validated policy URL rather than supply
          // arbitrary text that would be keyed under an untrusted URL in cache.
          const allowInlineText = fromExtension && typeof message.text === 'string' && message.text.length > 0;
          if (allowInlineText) {
            if (message.text.length > MAX_INPUT_TEXT_CHARS) {
              throw new Error('Field text exceeds maximum length');
            }
            doc = {
              url: url || '',
              domain: readBoundedString(message.domain, 'domain', 253, { fallback: '' }),
              title: readBoundedString(message.title, 'title', 500, { fallback: 'Legal Policy' }),
              text: message.text
            };
          } else {
            if (!url) throw new Error('Missing or empty field: url');
            doc = await fetchPolicyUrl(url);
          }
          const cacheKey = makeCacheKey(doc.url, doc.text, cacheTier);
          const cachedAi = await getCachedAnalysis(cacheKey);
          const result =
            cachedAi ||
            (await runAnalyzeInstant({
              url: doc.url,
              domain: doc.domain,
              title: doc.title,
              docType,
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
        sendResponse({ ok: false, error: `Unknown message: ${type}` });
    }
  })().catch((err) => {
    sendResponse({ ok: false, error: err?.message || 'Unexpected service worker error' });
  });

  return true;
});
