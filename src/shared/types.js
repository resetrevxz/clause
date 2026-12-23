export const CATEGORIES = [
  { id: 'privacy', label: 'Privacy & Data', shortLabel: 'Privacy', weight: 1.25 },
  { id: 'ai', label: 'AI & Training', shortLabel: 'AI Training', weight: 1.15 },
  { id: 'legal', label: 'Legal & Disputes', shortLabel: 'Legal', weight: 1.2 },
  { id: 'billing', label: 'Billing & Renewal', shortLabel: 'Billing', weight: 1.1 },
  { id: 'content', label: 'Content Rights', shortLabel: 'Content', weight: 1.0 },
  { id: 'account', label: 'Account Control', shortLabel: 'Account', weight: 0.9 }
];

export const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

export const DEFAULT_OPENCODE_MODELS = [
  'opencode/deepseek-v4.1-flash-free#low',
  'opencode/hy4-flash-free#none',
  'opencode/mimo-v2.6-flash-free',
  'opencode/iceman-free',
  'opencode/subq-savant-1.4-free',
  'opencode/deepseek-v4.1-flash-free'
];

export function scoreToGrade(score) {
  if (score === null || score === undefined) return 'N/A';
  if (typeof score === 'string' && score.trim() === '') return 'N/A';
  const numeric = Number(score);
  if (!Number.isFinite(numeric)) return 'N/A';
  const s = clamp(Math.round(numeric), 0, 100);
  if (s <= 18) return 'A';
  if (s <= 35) return 'B';
  if (s <= 54) return 'C';
  if (s <= 74) return 'D';
  return 'F';
}

export function gradeLabel(grade) {
  switch (grade) {
    case 'A': return 'Low concern';
    case 'B': return 'Mostly fair';
    case 'C': return 'Mixed terms';
    case 'D': return 'High concern';
    case 'N/A': return 'Unsupported language';
    default: return 'Severe concern';
  }
}

export function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

export function estimateReadingMinutes(wordCount) {
  const words = Math.max(0, Number(wordCount) || 0);
  if (words < 120) return 1;
  return Math.max(1, Math.round(words / 220));
}

export function countWords(text) {
  if (!text) return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function normalizeSeverity(val) {
  const s = String(val || '').toLowerCase().trim();
  if (s === 'high' || s === 'critical' || s === 'blocker' || s === 'severe' || s === 'danger') return 'high';
  if (s === 'good' || s === 'positive' || s === 'safe' || s === 'protective' || s === 'low') return 'good';
  return 'medium';
}

export function normalizeCategory(val) {
  const s = String(val || '').toLowerCase().trim();
  if (CATEGORY_MAP[s]) return s;
  if (s.includes('priv') || s.includes('data') || s.includes('track') || s.includes('cookie')) return 'privacy';
  if (s.includes('ai') || s.includes('train') || s.includes('model') || s.includes('ml')) return 'ai';
  if (s.includes('legal') || s.includes('arbit') || s.includes('disput') || s.includes('law') || s.includes('liab')) return 'legal';
  if (s.includes('bill') || s.includes('pay') || s.includes('renew') || s.includes('refund') || s.includes('sub')) return 'billing';
  if (s.includes('content') || s.includes('ip') || s.includes('licens') || s.includes('owner') || s.includes('copyright')) return 'content';
  return 'account';
}

export function computeCategoryStats(findings) {
  const byCat = Object.fromEntries(
    CATEGORIES.map((c) => [
      c.id,
      { id: c.id, label: c.label, shortLabel: c.shortLabel, score: 0, highCount: 0, mediumCount: 0, goodCount: 0 }
    ])
  );

  for (const f of findings) {
    const entry = byCat[f.category];
    if (!entry) continue;
    if (f.severity === 'high') {
      entry.highCount += 1;
      entry.score += 36;
    } else if (f.severity === 'medium') {
      entry.mediumCount += 1;
      entry.score += 18;
    } else {
      entry.goodCount += 1;
      entry.score = Math.max(0, entry.score - 6);
    }
  }

  return CATEGORIES.map((c) => {
    const item = byCat[c.id];
    item.score = clamp(Math.round(item.score), 0, 100);
    return item;
  });
}

export function computeOverallScore(findings, aiSuggestedScore = null) {
  let raw = 12;
  let highCount = 0;
  let medCount = 0;
  let goodCount = 0;

  for (const f of findings) {
    const weight = CATEGORY_MAP[f.category]?.weight || 1;
    if (f.severity === 'high') {
      highCount += 1;
      raw += 15 * weight;
    } else if (f.severity === 'medium') {
      medCount += 1;
      raw += 7 * weight;
    } else {
      goodCount += 1;
      raw -= 3.5;
    }
  }

  if (findings.length === 0) {
    raw = 14;
  } else if (highCount === 0 && medCount === 0 && goodCount > 0) {
    raw = Math.max(8, 16 - goodCount * 2);
  }

  const computed = clamp(Math.round(raw), 5, 98);
  if (typeof aiSuggestedScore === 'number' && Number.isFinite(aiSuggestedScore)) {
    const blended = Math.round(aiSuggestedScore * 0.65 + computed * 0.35);
    return clamp(blended, 4, 98);
  }
  return computed;
}

const SEVERITY_RANK = { high: 0, medium: 1, good: 2 };

const SEMANTIC_SHORT_TAGS = [
  [/\btrain\b.*\bai\b|\bai\s+models?\b|\bmachine\s+learning\b/i, 'Trains AI'],
  [/\barbitration\b/i, 'Forced arbitration'],
  [/\bclass\s*action\b/i, 'No class action'],
  [/\bperpetual|irrevocable\b/i, 'Perpetual license'],
  [/\bno[\s-]*refund|non[\s-]*refundable\b/i, 'No refunds'],
  [/\bauto[\s-]*renew/i, 'Auto-renews'],
  [/\bsell|broker|ad[\s-]*partner|advertising\b/i, 'Shares ad data'],
  [/\bbiometric|location|geolocation\b/i, 'Tracks location'],
  [/\bterminat|suspend\b/i, 'No-notice ban'],
  [/\bopt[\s-]*out\b/i, 'Opt-out window'],
  [/\bdelet|erasure|portability|gdpr\b/i, 'Data deletion'],
  [/\bprice\s+(?:increase|change)/i, 'Price hikes'],
  [/\bnot\s+(?:to\s+)?sell|never\s+sell\b/i, 'No data selling'],
  [/\bzero\s+ai|no\s+ai\s+training\b/i, 'No AI training'],
  [/\b30[\s-]*day|advance\s+notice\b/i, 'Advance notice'],
  [/\bownership\b/i, 'You keep rights']
];

export function buildQuickTags(findings) {
  const tagMap = {
    'forced-arbitration': 'Forced arbitration',
    'class-action-waiver': 'No class action',
    'ai-training-data': 'Trains AI',
    'ai-training-opt-out': 'No AI training',
    'sell-share-data': 'Shares ad data',
    'do-not-sell': 'No data selling',
    'biometric-location': 'Tracks location',
    'cross-site-tracking': 'Ad tracking',
    'perpetual-irrevocable-license': 'Perpetual license',
    'auto-renewal': 'Auto-renews',
    'no-refunds': 'No refunds',
    'cancel-anytime': 'Cancel anytime',
    'terminate-without-cause': 'No-notice ban',
    'arbitration-opt-out': '30d opt-out',
    'deletion-export-rights': 'Data deletion',
    'advance-notice-changes': 'Change notice',
    'unilateral-changes': 'Silent changes'
  };

  function inferTag(f) {
    if (tagMap[f.id]) return tagMap[f.id];
    if (f.shortTag) return f.shortTag;
    const text = `${f.title} ${f.explanation}`;
    for (const [re, label] of SEMANTIC_SHORT_TAGS) {
      if (re.test(text)) {
        if (f.severity === 'good' && label === 'Forced arbitration') return '30d opt-out';
        if (f.severity === 'good' && label === 'Trains AI') return 'No AI training';
        return label;
      }
    }
    return f.title
      .split(/\s+/)
      .slice(0, 3)
      .join(' ')
      .replace(/[\s,&:;/\-]+(?:and|or|to|of|for|with|can|may|in|on|the|a)?$/i, '')
      .trim();
  }

  const tags = [];
  const seen = new Set();

  for (const f of findings) {
    if (tags.length >= 3 && f.severity !== 'good') continue;
    if (tags.length >= 4) break;
    const label = String(inferTag(f) || '').replace(/[.!,:;]+$/, '').trim().slice(0, 22);
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push({ label, severity: f.severity });
  }

  return tags.slice(0, 4);
}

export function buildBottomLine(findings) {
  const picks = [];
  const highs = findings.filter((f) => f.severity === 'high');
  const meds = findings.filter((f) => f.severity === 'medium');
  const goods = findings.filter((f) => f.severity === 'good');

  for (const f of highs.slice(0, 2)) {
    picks.push({ severity: 'high', text: f.title });
  }
  if (picks.length < 2 && meds.length > 0) {
    picks.push({ severity: 'medium', text: meds[0].title });
  }
  if (goods.length > 0 && picks.length < 3) {
    picks.push({ severity: 'good', text: goods[0].title });
  }
  if (picks.length < 3) {
    for (const f of [...highs.slice(2), ...meds, ...goods.slice(1)]) {
      if (picks.length >= 3) break;
      if (picks.some((p) => p.text === f.title)) continue;
      picks.push({ severity: f.severity, text: f.title });
    }
  }
  if (picks.length === 0) {
    picks.push({ severity: 'good', text: 'No major red flags spotted' });
  }
  return picks.slice(0, 3);
}

export function buildSuggestedQuestions(findings, domain, docType) {
  const site = String(domain || 'this site').replace(/^www\./, '').split('.')[0] || 'this site';
  const siteName = site.charAt(0).toUpperCase() + site.slice(1);
  const questions = [];
  const add = (q) => {
    if (q && !questions.includes(q) && questions.length < 4) questions.push(q);
  };

  const ids = new Set(findings.map((f) => f.id));
  const corpus = findings.map((f) => `${f.id} ${f.title} ${f.explanation}`).join(' ').toLowerCase();
  const has = (id, re) => ids.has(id) || re.test(corpus);

  if (has('ai-training-data', /\btrain\b.*\bai\b|machine learning|ai models?/)) {
    add(`Can I stop ${siteName} from training AI on my content?`);
  }
  if (has('arbitration-opt-out', /opt[\s-]*out.*arbitrat|30[\s-]*day.*opt[\s-]*out/)) {
    add(`How do I opt out of ${siteName}'s 30-day arbitration?`);
  } else if (has('forced-arbitration', /arbitrat|class[\s-]*action/)) {
    add(`Can I sue ${siteName} in small claims court despite arbitration?`);
  }
  if (has('perpetual-irrevocable-license', /permanent license|perpetual|irrevocable/)) {
    add(`Does ${siteName} keep my uploads after I delete them?`);
  }
  if (has('auto-renewal', /auto[\s-]*renew|no[\s-]*refund|non[\s-]*refundable/)) {
    add(`How do I cancel ${siteName} before it auto-renews?`);
  }
  if (has('sell-share-data', /ad partners?|ad networks?|targeted ads?|sell.*data/)) {
    add(`How do I turn off ${siteName} ad tracking & sharing?`);
  }
  if (has('biometric-location', /biometric|gps|geolocation|precise location/)) {
    add(`Can I disable ${siteName}'s location tracking?`);
  }
  if (has('terminate-without-cause', /ban without notice|suspend or delete|terminate.*any reason/)) {
    add(`Can ${siteName} delete my account without warning?`);
  }
  if (has('unilateral-changes', /change silently|without prior notice/)) {
    add(`Will ${siteName} email me before changing these terms?`);
  }

  if (String(docType || '').toLowerCase().includes('privacy')) {
    add(`What personal data does ${siteName} actually collect?`);
    add(`How do I delete all my data from ${siteName}?`);
    add(`Who does ${siteName} share my info with?`);
  } else if (String(docType || '').toLowerCase().includes('cookie')) {
    add(`Which ${siteName} cookies are strictly required?`);
    add(`Does ${siteName} share cookie IDs with advertisers?`);
  } else {
    add(`What happens to my data if I leave ${siteName}?`);
    add(`What is the biggest catch in ${siteName}'s terms?`);
  }

  return questions.slice(0, 4);
}

export function normalizeAnalysisResult(raw, meta = {}) {
  const wordCount = Number(meta.wordCount) || 0;

  if (raw?.unsupportedLanguage === true || raw?.grade === 'N/A') {
    const headline = String(raw?.headline || 'Non-English policy — instant rules unavailable').trim().slice(0, 88);
    const tldr = Array.isArray(raw?.tldr) && raw.tldr.length > 0
      ? raw.tldr.map((line) => String(line || '').trim()).filter(Boolean).slice(0, 3)
      : [
          'This document appears to be written in a non-English language.',
          'Clause instant rules currently analyze English policies only.'
        ];
    const quickTags = Array.isArray(raw?.quickTags) && raw.quickTags.length > 0
      ? raw.quickTags
          .map((t) => ({
            label: String(t?.label || t || '').trim().slice(0, 22),
            severity: normalizeSeverity(t?.severity || 'medium')
          }))
          .filter((t) => t.label)
          .slice(0, 4)
      : [{ label: 'Non-English', severity: 'medium' }];
    const bottomLine = Array.isArray(raw?.bottomLine) && raw.bottomLine.length > 0
      ? raw.bottomLine
          .map((b) => ({
            severity: normalizeSeverity(b?.severity || 'medium'),
            text: String(b?.text || b || '').trim()
          }))
          .filter((b) => b.text)
          .slice(0, 3)
      : [{ severity: 'medium', text: 'English-only instant rules unavailable' }];
    const suggestedQuestions = Array.isArray(raw?.suggestedQuestions)
      ? raw.suggestedQuestions.map((q) => String(q || '').trim()).filter(Boolean).slice(0, 4)
      : [];

    return {
      url: meta.url || '',
      domain: meta.domain || '',
      title: meta.title || 'Legal Document',
      docType: meta.docType || 'Policy',
      unsupportedLanguage: true,
      detectedLanguage: String(raw?.detectedLanguage || meta.detectedLanguage || 'non-en'),
      score: null,
      grade: 'N/A',
      gradeLabel: String(raw?.gradeLabel || gradeLabel('N/A')),
      headline,
      quickTags,
      bottomLine,
      suggestedQuestions,
      tldr,
      wordCount,
      readingTimeMinutes: estimateReadingMinutes(wordCount),
      categories: computeCategoryStats([]),
      findings: [],
      counts: { high: 0, medium: 0, good: 0 },
      provenance: {
        engine: meta.engine || 'heuristic',
        model: meta.model || 'Instant Rules',
        analyzedAt: Date.now(),
        cached: Boolean(meta.cached),
        tosdr: meta.tosdr || null,
        note: meta.note || ''
      }
    };
  }

  const seen = new Set();
  const findings = [];
  const rawFindings = Array.isArray(raw?.findings) ? raw.findings : [];

  for (let i = 0; i < rawFindings.length; i += 1) {
    const item = rawFindings[i];
    if (!item || typeof item !== 'object') continue;
    const title = String(item.title || '').trim();
    const explanation = String(item.explanation || item.summary || '').trim();
    if (!title || !explanation) continue;
    const category = normalizeCategory(item.category);
    const severity = normalizeSeverity(item.severity);
    const dedupeKey = `${category}:${title.toLowerCase().slice(0, 48)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    findings.push({
      id: item.id || `f-${i}-${category}`,
      severity,
      category,
      title: title.slice(0, 68),
      shortSummary: String(item.shortSummary || explanation).replace(/\s+/g, ' ').trim().slice(0, 96),
      shortTag: String(item.shortTag || '').trim().slice(0, 22),
      explanation: explanation.slice(0, 180),
      quote: String(item.quote || '').replace(/\s+/g, ' ').trim().slice(0, 280),
      source: item.source || meta.engine || 'heuristic'
    });
  }

  findings.sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9));

  const categories = computeCategoryStats(findings);
  const aiScore = typeof raw?.score === 'number' ? clamp(raw.score, 0, 100) : null;
  const score = computeOverallScore(findings, aiScore);
  const grade = scoreToGrade(score);

  const tldrRaw = Array.isArray(raw?.tldr) ? raw.tldr : [];
  const tldr = tldrRaw
    .map((line) => String(line || '').trim())
    .filter(Boolean)
    .slice(0, 3);

  if (tldr.length === 0) {
    const highs = findings.filter((f) => f.severity === 'high');
    const meds = findings.filter((f) => f.severity === 'medium');
    const goods = findings.filter((f) => f.severity === 'good');
    if (highs.length > 0) {
      tldr.push(`${highs[0].title}${highs[1] ? ` and ${highs[1].title.toLowerCase()}` : ''}.`);
    }
    if (meds.length > 0) {
      tldr.push(`Watch out: ${meds[0].title.toLowerCase()}.`);
    }
    if (goods.length > 0) {
      tldr.push(`Good news: ${goods[0].title.toLowerCase()}.`);
    }
    if (tldr.length === 0) {
      tldr.push('No major red flags detected.');
    }
  }

  const quickTags = Array.isArray(raw?.quickTags) && raw.quickTags.length > 0
    ? raw.quickTags
        .map((t) => ({
          label: String(t?.label || t || '').trim().slice(0, 22),
          severity: normalizeSeverity(t?.severity || 'high')
        }))
        .filter((t) => t.label)
        .slice(0, 4)
    : buildQuickTags(findings);

  const bottomLine = buildBottomLine(findings);

  const suggestedQuestions = Array.isArray(raw?.suggestedQuestions) && raw.suggestedQuestions.length >= 2
    ? raw.suggestedQuestions.map((q) => String(q || '').trim()).filter(Boolean).slice(0, 4)
    : buildSuggestedQuestions(findings, meta.domain, meta.docType);

  const headline = String(raw?.headline || '').trim() || buildDefaultHeadline(grade, findings);

  return {
    url: meta.url || '',
    domain: meta.domain || '',
    title: meta.title || 'Legal Document',
    docType: meta.docType || 'Policy',
    score,
    grade,
    gradeLabel: gradeLabel(grade),
    headline: headline.slice(0, 88),
    quickTags,
    bottomLine,
    suggestedQuestions,
    tldr,
    wordCount,
    readingTimeMinutes: estimateReadingMinutes(wordCount),
    categories,
    findings,
    counts: {
      high: findings.filter((f) => f.severity === 'high').length,
      medium: findings.filter((f) => f.severity === 'medium').length,
      good: findings.filter((f) => f.severity === 'good').length
    },
    provenance: {
      engine: meta.engine || 'heuristic',
      model: meta.model || 'Instant Rules',
      analyzedAt: Date.now(),
      cached: Boolean(meta.cached),
      tosdr: meta.tosdr || null,
      note: meta.note || ''
    }
  };
}

function buildDefaultHeadline(grade, findings) {
  const topHigh = findings.filter((f) => f.severity === 'high').slice(0, 2);
  if (topHigh.length === 2) {
    return `${topHigh[0].title}. ${topHigh[1].title}.`;
  }
  if (topHigh.length === 1) {
    return `${topHigh[0].title}.`;
  }
  if (grade === 'A' || grade === 'B') {
    return 'Clean, user-friendly terms.';
  }
  return 'A few broad terms worth a look.';
}

const RULE_EQUIVALENCE_PATTERNS = {
  'forced-arbitration': /\barbitrat/i,
  'class-action-waiver': /\bclass[\s-]*action/i,
  'ai-training-data': /\btrain(?:s|ing)?\b.{0,40}\b(?:ai|ml|machine\s+learning|models?)\b|\b(?:ai|model)\s+training\b/i,
  'sell-share-data': /\b(?:sell|share|broker|monetiz|ad\s+partners?|advertising\s+partners?|targeted\s+ad)/i,
  'biometric-location': /\b(?:biometric|voiceprint|faceprint|facial|gps|precise\s+location|geolocation)/i,
  'perpetual-irrevocable-license': /\b(?:perpetual|irrevocable|permanent)\b.{0,40}\blicense\b/i,
  'auto-renewal': /\bauto[\s-]*renew|automatically\s+renew|recurring\s+(?:charge|billing)/i,
  'no-refunds': /\bno\s+refund|non[\s-]*refundable/i,
  'terminate-without-cause': /\b(?:terminate|suspend|ban)\b.{0,60}\b(?:without\s+(?:prior\s+)?notice|any\s+reason|sole\s+discretion)/i
};

function aiCoversHeuristicFinding(aiFindings, hFinding) {
  const hId = String(hFinding?.id || '');
  const matchRe = RULE_EQUIVALENCE_PATTERNS[hId];
  const hTitle = String(hFinding?.title || '').toLowerCase();

  for (const af of aiFindings) {
    if (af.severity !== 'high' && af.severity !== 'medium') continue;
    if (hId && af.id === hId) return true;
    const text = `${af.id || ''} ${af.title || ''} ${af.explanation || ''} ${af.quote || ''}`.toLowerCase();
    if (matchRe && matchRe.test(text) && af.severity === 'high') {
      return true;
    }
    if (af.category === hFinding.category && hTitle && text.includes(hTitle)) {
      return true;
    }
  }
  return false;
}

/**
 * Prevents an AI analysis from dropping verified high-severity deterministic
 * findings or scoring the document below the heuristic safety floor.
 */
export function applyHeuristicFloor(aiResult, heuristicResult) {
  if (!heuristicResult) return aiResult;
  if (!aiResult) return heuristicResult;
  if (heuristicResult.unsupportedLanguage === true) return aiResult;
  if (aiResult.unsupportedLanguage === true || aiResult.grade === 'N/A') {
    return {
      ...heuristicResult,
      provenance: {
        ...(heuristicResult.provenance || {}),
        floorApplied: true,
        floorReason: 'ignored-ai-unsupported-language'
      }
    };
  }

  const aiFindings = Array.isArray(aiResult.findings) ? [...aiResult.findings] : [];
  const heuristicHighs = (Array.isArray(heuristicResult.findings) ? heuristicResult.findings : [])
    .filter((f) => f && f.severity === 'high');

  const injected = [];
  for (const hf of heuristicHighs) {
    if (!aiCoversHeuristicFinding(aiFindings, hf)) {
      injected.push({
        ...hf,
        source: hf.source || 'heuristic'
      });
    }
  }

  const floorScore = typeof heuristicResult.score === 'number' && Number.isFinite(heuristicResult.score)
    ? clamp(Math.round(heuristicResult.score), 0, 100)
    : null;
  const aiScore = typeof aiResult.score === 'number' && Number.isFinite(aiResult.score)
    ? clamp(Math.round(aiResult.score), 0, 100)
    : null;

  const scoreRaised = floorScore !== null && (aiScore === null || aiScore < floorScore);
  if (injected.length === 0 && !scoreRaised) {
    return aiResult;
  }

  const mergedFindings = [...aiFindings, ...injected]
    .sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9));

  const score = scoreRaised ? floorScore : aiScore;
  const grade = scoreToGrade(score);
  const categories = computeCategoryStats(mergedFindings);

  return {
    ...aiResult,
    score,
    grade,
    gradeLabel: gradeLabel(grade),
    categories,
    findings: mergedFindings,
    counts: {
      high: mergedFindings.filter((f) => f.severity === 'high').length,
      medium: mergedFindings.filter((f) => f.severity === 'medium').length,
      good: mergedFindings.filter((f) => f.severity === 'good').length
    },
    quickTags: buildQuickTags(mergedFindings),
    bottomLine: buildBottomLine(mergedFindings),
    provenance: {
      ...(aiResult.provenance || {}),
      floorApplied: true,
      floorInjectedCount: injected.length,
      floorPreviousScore: aiScore,
      floorAppliedScore: score
    }
  };
}
