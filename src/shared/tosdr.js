/**
 * Public Terms of Service; Didn't Read (ToS;DR) API v4 lookup.
 * Free, unauthenticated, zero idle RAM.
 */

const TOSDR_CACHE_KEY = 'clause_tosdr_cache_v1';
const TOSDR_MAX_CACHE_ENTRIES = 100;
const TOSDR_POSITIVE_TTL_MS = 24 * 60 * 60 * 1000;
const TOSDR_NEGATIVE_TTL_MS = 60 * 60 * 1000;

const MULTI_PART_TLDS = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'net.uk',
  'com.au', 'net.au', 'org.au', 'gov.au',
  'co.jp', 'or.jp', 'ne.jp', 'ac.jp',
  'co.in', 'org.in', 'net.in',
  'com.br', 'net.br', 'org.br',
  'co.nz', 'net.nz', 'org.nz',
  'co.za', 'org.za',
  'com.mx', 'com.ar', 'com.co', 'com.pe', 'com.cl',
  'co.kr', 'co.il', 'co.id', 'co.th',
  'com.sg', 'com.tr', 'com.pl', 'com.hk', 'com.tw',
  'com.my', 'com.ph', 'com.vn'
]);

const memoryCache = new Map();
let storageLoaded = false;

function entryTtlMs(entry) {
  return entry?.value ? TOSDR_POSITIVE_TTL_MS : TOSDR_NEGATIVE_TTL_MS;
}

function isFresh(entry, now = Date.now()) {
  if (!entry || typeof entry.savedAt !== 'number') return false;
  return now - entry.savedAt <= entryTtlMs(entry);
}

async function hydrateMemoryCache() {
  if (storageLoaded) return;
  storageLoaded = true;
  if (!globalThis.chrome?.storage?.local) return;
  try {
    const stored = await chrome.storage.local.get(TOSDR_CACHE_KEY);
    const map = stored?.[TOSDR_CACHE_KEY];
    if (!map || typeof map !== 'object') return;
    const now = Date.now();
    for (const [domain, entry] of Object.entries(map)) {
      if (isFresh(entry, now) && !memoryCache.has(domain)) {
        memoryCache.set(domain, entry);
      }
    }
  } catch {
    // Ignore storage read errors and fall through to live lookup.
  }
}

async function readCachedTosdr(domain) {
  await hydrateMemoryCache();
  const entry = memoryCache.get(domain);
  if (!entry) return { hit: false, value: null };
  if (!isFresh(entry)) {
    memoryCache.delete(domain);
    return { hit: false, value: null };
  }
  return { hit: true, value: entry.value || null };
}

async function writeCachedTosdr(domain, value) {
  const entry = { savedAt: Date.now(), value: value || null };
  memoryCache.set(domain, entry);

  const now = Date.now();
  if (memoryCache.size > TOSDR_MAX_CACHE_ENTRIES) {
    for (const [k, v] of memoryCache.entries()) {
      if (!isFresh(v, now)) memoryCache.delete(k);
    }
    if (memoryCache.size > TOSDR_MAX_CACHE_ENTRIES) {
      const oldest = Array.from(memoryCache.entries())
        .sort((a, b) => (a[1].savedAt || 0) - (b[1].savedAt || 0))
        .slice(0, memoryCache.size - TOSDR_MAX_CACHE_ENTRIES);
      for (const [k] of oldest) memoryCache.delete(k);
    }
  }

  if (!globalThis.chrome?.storage?.local) return;
  try {
    const payload = {};
    for (const [k, v] of memoryCache.entries()) {
      if (isFresh(v, now)) payload[k] = v;
    }
    await chrome.storage.local.set({ [TOSDR_CACHE_KEY]: payload });
  } catch {
    // Ignore quota/storage errors; memory cache still holds the entry.
  }
}

export function extractRegistrableDomain(hostname) {
  const clean = String(hostname || '')
    .toLowerCase()
    .replace(/\.+$/, '')
    .replace(/^www\./, '')
    .trim();
  if (!clean || clean === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(clean)) return '';
  const parts = clean.split('.').filter(Boolean);
  if (parts.length <= 2) return clean;
  const lastTwo = parts.slice(-2).join('.');
  if (MULTI_PART_TLDS.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return parts.slice(-2).join('.');
}

export async function lookupTosdr(hostname, signal) {
  const domain = extractRegistrableDomain(hostname);
  if (!domain) return null;

  const brand = domain.split('.')[0];
  if (!brand || brand.length < 2) return null;

  const cached = await readCachedTosdr(domain);
  if (cached.hit) return cached.value;

  try {
    const res = await fetch(
      `https://api.tosdr.org/search/v4/?query=${encodeURIComponent(brand)}`,
      { signal, headers: { Accept: 'application/json' } }
    );
    if (!res.ok) {
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        await writeCachedTosdr(domain, null);
      }
      return null;
    }
    const data = await res.json();
    const services = data?.parameters?.services;
    if (!Array.isArray(services) || services.length === 0) {
      await writeCachedTosdr(domain, null);
      return null;
    }

    // Strictly match domain or exact slug to avoid mismatched services.
    const match = services.find((svc) => {
      const urls = Array.isArray(svc.urls) ? svc.urls.map((u) => String(u).toLowerCase()) : [];
      if (urls.some((u) => u === domain || u.endsWith(`.${domain}`))) return true;
      const slug = String(svc.slug || '').toLowerCase();
      const name = String(svc.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      return (slug === brand || name === brand) && svc.is_comprehensively_reviewed;
    });

    if (!match) {
      await writeCachedTosdr(domain, null);
      return null;
    }
    const ratingLetter = match?.rating?.letter || (typeof match?.rating === 'string' ? match.rating : 'N/A');
    const result = {
      id: match.id,
      name: match.name,
      grade: !ratingLetter || ratingLetter === 'N/A' ? 'N/A' : String(ratingLetter).toUpperCase(),
      reviewed: Boolean(match.is_comprehensively_reviewed),
      url: `https://tosdr.org/en/service/${match.id}`
    };

    await writeCachedTosdr(domain, result);
    return result;
  } catch {
    return null;
  }
}
