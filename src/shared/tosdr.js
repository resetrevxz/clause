/**
 * Public Terms of Service; Didn't Read (ToS;DR) API v4 lookup.
 * Free, unauthenticated, zero idle RAM.
 */

export function extractRegistrableDomain(hostname) {
  const clean = String(hostname || '').toLowerCase().replace(/^www\./, '').trim();
  if (!clean || clean === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(clean)) return '';
  const parts = clean.split('.').filter(Boolean);
  if (parts.length <= 2) return clean;
  // Handle common two-part ccTLDs like co.uk, com.au
  const lastTwo = parts.slice(-2).join('.');
  const multiTlds = new Set(['co.uk', 'org.uk', 'com.au', 'co.jp', 'co.in', 'com.br', 'co.nz']);
  if (multiTlds.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.');
  }
  return parts.slice(-2).join('.');
}

export async function lookupTosdr(hostname, signal) {
  const domain = extractRegistrableDomain(hostname);
  if (!domain) return null;

  const brand = domain.split('.')[0];
  if (!brand || brand.length < 2) return null;

  try {
    const res = await fetch(
      `https://api.tosdr.org/search/v4/?query=${encodeURIComponent(brand)}`,
      { signal, headers: { Accept: 'application/json' } }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const services = data?.parameters?.services;
    if (!Array.isArray(services) || services.length === 0) return null;

    // Strictly match domain or exact slug to avoid mismatched services.
    const match = services.find((svc) => {
      const urls = Array.isArray(svc.urls) ? svc.urls.map((u) => String(u).toLowerCase()) : [];
      if (urls.some((u) => u === domain || u.endsWith(`.${domain}`))) return true;
      const slug = String(svc.slug || '').toLowerCase();
      const name = String(svc.name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      return (slug === brand || name === brand) && svc.is_comprehensively_reviewed;
    });

    if (!match) return null;
    const ratingLetter = match?.rating?.letter || (typeof match?.rating === 'string' ? match.rating : 'N/A');
    if (!ratingLetter || ratingLetter === 'N/A') {
      return {
        id: match.id,
        name: match.name,
        grade: 'N/A',
        reviewed: Boolean(match.is_comprehensively_reviewed),
        url: `https://tosdr.org/en/service/${match.id}`
      };
    }

    return {
      id: match.id,
      name: match.name,
      grade: String(ratingLetter).toUpperCase(),
      reviewed: Boolean(match.is_comprehensively_reviewed),
      url: `https://tosdr.org/en/service/${match.id}`
    };
  } catch {
    return null;
  }
}
