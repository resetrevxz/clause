import { countWords, normalizeAnalysisResult } from './types.js';

const CLAUSE_RULES = [
  // LEGAL & DISPUTES
  {
    id: 'forced-arbitration',
    category: 'legal',
    severity: 'high',
    title: 'Forced private arbitration',
    explanation: 'Disputes go to private arbitration instead of court or a jury.',
    patterns: [
      /\b(?:binding|mandatory)\s+(?:individual\s+)?arbitration\b/i,
      /\bdisputes?\s+(?:will|shall|must)\s+be\s+resolved\s+(?:exclusively\s+)?(?:by|through)\s+(?:final\s+and\s+)?binding\s+arbitration\b/i,
      /\bwaive\s+(?:your|any)\s+right\s+to\s+(?:a\s+)?(?:trial\s+by\s+)?jury\b/i
    ]
  },
  {
    id: 'class-action-waiver',
    category: 'legal',
    severity: 'high',
    title: 'No class-action lawsuits',
    explanation: 'You waive the right to join any class action against them.',
    patterns: [
      /\bclass\s*action\s*waiver\b/i,
      /\bwaive\s+(?:any\s+|your\s+)?right\s+to\s+(?:participate|bring|join)\s+(?:in\s+)?(?:a\s+|any\s+)?class[\s-]*action\b/i,
      /\bindividual\s+basis\s+only\b.{0,80}\bclass\b/i,
      /\bno\s+class\s+(?:or\s+representative\s+)?actions?\b/i
    ]
  },
  {
    id: 'unilateral-changes',
    category: 'legal',
    severity: 'medium',
    title: 'Terms can change silently',
    explanation: 'Using the site after an update counts as accepting new terms.',
    patterns: [
      /\b(?:modify|change|update|revise)\s+(?:these\s+)?terms\s+at\s+any\s+time\b/i,
      /\bcontinued\s+use\s+(?:of\s+the\s+service\s+)?(?:constitutes|means|indicates)\s+(?:your\s+)?acceptance\b/i,
      /\bwithout\s+prior\s+notice\b.{0,60}\b(?:terms|agreement|policy)\b/i
    ]
  },
  {
    id: 'liability-cap-low',
    category: 'legal',
    severity: 'medium',
    title: 'Capped company liability',
    explanation: 'Offered "as is" with tight caps on damages if things go wrong.',
    patterns: [
      /\b(?:in\s+no\s+event|under\s+no\s+circumstances)\s+(?:shall|will)\b.{0,80}\bliab(?:le|ility)\b/i,
      /\baggregate\s+liability\s+(?:shall|will)\s+not\s+exceed\b/i
    ]
  },
  {
    id: 'indemnification',
    category: 'legal',
    severity: 'medium',
    title: 'You cover their legal costs',
    explanation: 'You agree to defend and pay their legal fees for claims tied to you.',
    patterns: [
      /\bagree\s+to\s+indemnify\b.{0,70}\bhold\s+harmless\b/i,
      /\bdefend,\s*indemnify,?\s+and\s+hold\s+harmless\b/i
    ]
  },
  {
    id: 'arbitration-opt-out',
    category: 'legal',
    severity: 'good',
    title: '30-day arbitration opt-out',
    explanation: 'You can opt out of forced arbitration in writing within 30 days.',
    patterns: [
      /\bopt\s*out\s+of\s+(?:this\s+|the\s+)?arbitration\b/i,
      /\b30\s+days\b.{0,60}\bopt\s*out\b.{0,40}\barbitration\b/i
    ]
  },

  // AI & TRAINING
  {
    id: 'ai-training-data',
    category: 'ai',
    severity: 'high',
    title: 'Trains AI on your content',
    explanation: 'Your uploads, posts, or prompts can train their AI models.',
    patterns: [
      /\b(?:train|training|improve|develop)\s+(?:our\s+|its\s+)?(?:ai|artificial\s+intelligence|machine\s+learning|foundation|generative)\s+models?\b/i,
      /\buse\s+(?:your\s+)?(?:content|data|inputs|outputs|submissions)\s+to\s+train\b/i,
      /\bmachine\s+learning\b.{0,60}\b(?:train|improve)\b/i
    ],
    negativeLookahead: /\b(?:do\s+not|don't|does\s+not|doesn't|will\s+not|won't|never|not|cannot|can't)\s+(?:ever\s+)?(?:use|train)\b.{0,60}\b(?:train|training|ai|machine\s+learning|models?)\b/i
  },
  {
    id: 'ai-training-opt-out',
    category: 'ai',
    severity: 'good',
    title: 'No AI training on your data',
    explanation: 'Your content is excluded from AI model training or offers an opt-out.',
    patterns: [
      /\b(?:do\s+not|don't|does\s+not|doesn't|will\s+not|won't|never)\s+(?:ever\s+)?use\s+(?:your\s+|customer\s+)?(?:content|data|inputs|prompts|files|messages)\s+to\s+train\b/i,
      /\bopt\s*out\s+of\s+(?:ai|model)\s+training\b/i
    ]
  },

  // PRIVACY & DATA
  {
    id: 'sell-share-data',
    category: 'privacy',
    severity: 'high',
    title: 'Shares data with ad partners',
    explanation: 'Your personal info can be shared with ad networks or brokers.',
    patterns: [
      /\b(?:sell|rent|trade|monetize)\s+(?:your\s+)?(?:personal\s+)?(?:information|data)\b/i,
      /\bshare\s+(?:your\s+)?(?:personal\s+)?(?:information|data)\s+with\s+(?:third[\s-]*party\s+)?(?:advertis|marketing\s+partners|data\s+brokers)\b/i,
      /\bcross[\s-]*context\s+behavioral\s+advertising\b/i
    ],
    negativeLookahead: /\b(?:do\s+not|don't|does\s+not|doesn't|will\s+not|won't|never|not|cannot|can't)\s+(?:ever\s+)?(?:sell|rent|trade|monetize|share)\b.{0,50}\b(?:personal|information|data|advertis|broker|cross[\s-]*context)\b|\b(?:no|not)\s+(?:selling|sale)\s+of\s+(?:your\s+)?(?:personal\s+)?(?:information|data)\b/i
  },
  {
    id: 'biometric-location',
    category: 'privacy',
    severity: 'high',
    title: 'Collects biometric or GPS data',
    explanation: 'May collect precise GPS location or biometric identifiers.',
    patterns: [
      /\b(?:biometric|voiceprint|faceprint|facial\s+recognition|retina|fingerprint)\s+(?:data|information|identifiers?)\b/i,
      /\bprecise\s+(?:geo)?location\s+(?:data|information)\b/i
    ],
    negativeLookahead: /\b(?:do\s+not|don't|does\s+not|doesn't|will\s+not|won't|never|not)\s+(?:collect|store|process|track|gather)\b.{0,55}\b(?:biometric|voiceprint|faceprint|facial|location|geolocation)\b/i
  },
  {
    id: 'cross-site-tracking',
    category: 'privacy',
    severity: 'medium',
    title: 'Tracks you for targeted ads',
    explanation: 'Uses pixels or cookies to profile you across apps and sites.',
    patterns: [
      /\b(?:targeted|interest[\s-]*based|personalized)\s+advertising\b/i,
      /\bweb\s+beacons?\b.{0,80}\b(?:third[\s-]*part|advertis|track)\b/i,
      /\btrack\s+(?:your\s+)?activity\s+across\s+(?:other\s+)?(?:websites|apps|services)\b/i
    ],
    negativeLookahead: /\b(?:do\s+not|don't|does\s+not|doesn't|will\s+not|won't|never|not)\s+(?:use|track|serve|engage\s+in|show)\b.{0,55}\b(?:targeted|interest[\s-]*based|personalized|behavioral|advertising|track)\b/i
  },
  {
    id: 'merger-data-transfer',
    category: 'privacy',
    severity: 'medium',
    title: 'Data transfers if company is sold',
    explanation: 'Your data moves to the buyer in a merger, sale, or bankruptcy.',
    patterns: [
      /\b(?:merger|acquisition|bankruptcy|sale\s+of\s+(?:all\s+or\s+a\s+portion\s+of\s+)?assets)\b.{0,90}\b(?:transfer|disclose|share)\b/i,
      /\btransfer\s+(?:your\s+)?(?:personal\s+)?(?:data|information)\b.{0,80}\b(?:merger|acquisition|sale)\b/i
    ]
  },
  {
    id: 'do-not-sell',
    category: 'privacy',
    severity: 'good',
    title: 'Does not sell your data',
    explanation: 'Explicitly promises not to sell your personal information.',
    patterns: [
      /\b(?:do\s+not|don't|does\s+not|doesn't|will\s+not|won't|never)\s+(?:ever\s+)?sell\s+(?:your\s+)?(?:personal\s+)?(?:information|data)\b/i
    ]
  },
  {
    id: 'deletion-export-rights',
    category: 'privacy',
    severity: 'good',
    title: 'Delete & export your data',
    explanation: 'You can request deletion or a copy of your data anytime.',
    patterns: [
      /\bright\s+to\s+(?:request\s+)?(?:deletion|delete|erasure|data\s+portability)\b/i,
      /\brequest\s+(?:access\s+to,?\s+correction\s+of,?\s+or\s+)?deletion\s+of\s+your\s+personal\b/i
    ]
  },

  // CONTENT RIGHTS
  {
    id: 'perpetual-irrevocable-license',
    category: 'content',
    severity: 'high',
    title: 'Permanent license to uploads',
    explanation: 'They keep a permanent worldwide license even if you delete posts.',
    patterns: [
      /\b(?:perpetual|irrevocable)\b.{0,60}\b(?:worldwide|royalty[\s-]*free|sublicensable)\b.{0,60}\blicense\b/i,
      /\bworldwide,\s*(?:non[\s-]*exclusive,\s*)?(?:royalty[\s-]*free,\s*)?(?:perpetual|irrevocable)\b.{0,50}\blicense\b/i,
      /\btransferable,?\s*sublicensable,?\s*royalty[\s-]*free,?\s*worldwide\s+license\b/i
    ]
  },
  {
    id: 'moral-rights-waiver',
    category: 'content',
    severity: 'medium',
    title: 'Waives credit / moral rights',
    explanation: 'You give up attribution rights on content you submit.',
    patterns: [
      /\bwaive\s+(?:any\s+|all\s+)?moral\s+rights\b/i
    ]
  },
  {
    id: 'you-retain-ownership',
    category: 'content',
    severity: 'good',
    title: 'You own your content',
    explanation: 'You keep full ownership of everything you create or upload.',
    patterns: [
      /\byou\s+(?:retain|keep|own)\s+(?:all\s+)?(?:ownership\s+)?rights?\s+(?:in|to)\s+(?:your\s+)?(?:user\s+)?content\b/i
    ]
  },

  // BILLING & RENEWAL
  {
    id: 'auto-renewal',
    category: 'billing',
    severity: 'high',
    title: 'Auto-renewing charges',
    explanation: 'Subscriptions bill automatically unless you cancel before renewal.',
    patterns: [
      /\bautomatically\s+renew(?:s|ed|ing)?\b/i,
      /\bauto[\s-]*renew(?:al|ing|s)?\b/i,
      /\brecurring\s+(?:billing|charges?|payments?)\b.{0,70}\buntil\s+(?:you\s+)?cancel\b/i
    ]
  },
  {
    id: 'no-refunds',
    category: 'billing',
    severity: 'high',
    title: 'No refunds on fees',
    explanation: 'All payments and partial billing periods are non-refundable.',
    patterns: [
      /\b(?:all\s+)?(?:fees|payments|charges|purchases|subscriptions)\s+are\s+(?:final\s+and\s+)?non[\s-]*refundable\b/i,
      /\bno\s+refunds?\s+(?:or\s+credits?\s+)?(?:will\s+be\s+)?(?:provided|issued|given)\b/i
    ]
  },
  {
    id: 'price-changes',
    category: 'billing',
    severity: 'medium',
    title: 'Can raise prices anytime',
    explanation: 'Subscription prices can go up on future billing cycles.',
    patterns: [
      /\b(?:change|modify|increase|adjust)\s+(?:our\s+|the\s+)?(?:subscription\s+)?(?:fees|prices|pricing)\s+at\s+any\s+time\b/i,
      /\breserve\s+the\s+right\s+to\s+(?:change|adjust|increase)\s+(?:pricing|fees|rates)\b/i
    ]
  },
  {
    id: 'cancel-anytime',
    category: 'billing',
    severity: 'good',
    title: 'Cancel anytime',
    explanation: 'You can cancel recurring plans anytime in settings.',
    patterns: [
      /\bcancel\s+(?:your\s+subscription\s+)?at\s+any\s+time\b/i
    ]
  },

  // ACCOUNT CONTROL
  {
    id: 'terminate-without-cause',
    category: 'account',
    severity: 'high',
    title: 'Can ban without notice',
    explanation: 'They can suspend or delete your account anytime for any reason.',
    patterns: [
      /\b(?:terminate|suspend)\s+(?:or\s+suspend\s+)?your\s+(?:account|access)\b.{0,80}\b(?:for\s+any\s+reason|without\s+(?:prior\s+)?notice|sole\s+discretion)\b/i,
      /\bat\s+any\s+time,?\s+for\s+any\s+(?:or\s+no\s+)?reason\b.{0,60}\b(?:terminate|suspend)\b/i
    ]
  },
  {
    id: 'delete-inactive-data',
    category: 'account',
    severity: 'medium',
    title: 'Purges inactive accounts',
    explanation: 'Accounts left idle for a long time may be deleted.',
    patterns: [
      /\binactive\s+accounts?\b.{0,70}\b(?:delete|terminate|remove|purge)\b/i
    ]
  },
  {
    id: 'advance-notice-changes',
    category: 'account',
    severity: 'good',
    title: 'Advance notice on updates',
    explanation: 'Commits to warning you ahead of time before major changes.',
    patterns: [
      /\b(?:at\s+least\s+)?(?:14|15|30)\s+days['’]?\s+(?:prior\s+|advance\s+)?notice\b/i,
      /\bnotify\s+you\s+(?:in\s+advance|before)\b.{0,50}\bmaterial\s+changes\b/i
    ]
  }
];

function extractSentence(text, matchIndex, matchLength) {
  const startWindow = Math.max(0, matchIndex - 200);
  const endWindow = Math.min(text.length, matchIndex + matchLength + 220);
  const slice = text.slice(startWindow, endWindow);
  const localIdx = matchIndex - startWindow;

  let start = 0;
  for (let i = localIdx; i > 0; i -= 1) {
    const ch = slice[i - 1];
    if (ch === '\n' || (/[.!?]/.test(ch) && /\s/.test(slice[i] || ' '))) {
      start = i;
      break;
    }
  }

  let end = slice.length;
  for (let i = localIdx + matchLength; i < slice.length; i += 1) {
    const ch = slice[i];
    if (ch === '\n' || (/[.!?]/.test(ch) && (i + 1 >= slice.length || /\s/.test(slice[i + 1])))) {
      end = ch === '\n' ? i : i + 1;
      break;
    }
  }

  return slice.slice(start, end).replace(/\s+/g, ' ').trim();
}

function normalizeTypographyForMatch(text) {
  return String(text || '')
    .replace(/[\u2018\u2019\u201B\u02BC]/g, "'")
    .replace(/[\u201C\u201D\u201F]/g, '"')
    .replace(/[\u2013\u2014]/g, '-');
}

export function analyzeHeuristically(text, meta = {}) {
  const cleanText = String(text || '');
  const matchText = normalizeTypographyForMatch(cleanText);
  const wordCount = countWords(cleanText);
  const findings = [];

  for (const rule of CLAUSE_RULES) {
    let matchedQuote = '';
    for (const pattern of rule.patterns) {
      const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
      const globalRe = new RegExp(pattern.source, flags);
      for (const match of matchText.matchAll(globalRe)) {
        const matchIdx = match.index ?? 0;
        const normalizedSentence = extractSentence(matchText, matchIdx, match[0].length);
        if (rule.negativeLookahead && rule.negativeLookahead.test(normalizedSentence)) {
          continue;
        }
        matchedQuote = extractSentence(cleanText, matchIdx, match[0].length);
        break;
      }
      if (matchedQuote) break;
    }

    if (matchedQuote) {
      findings.push({
        id: rule.id,
        severity: rule.severity,
        category: rule.category,
        title: rule.title,
        explanation: rule.explanation,
        quote: matchedQuote,
        source: 'heuristic'
      });
    }
  }

  return normalizeAnalysisResult(
    { findings },
    {
      ...meta,
      wordCount,
      engine: 'heuristic',
      model: 'Instant Rules'
    }
  );
}

export function answerHeuristically(text, question) {
  const q = String(question || '').toLowerCase();
  const stop = new Set(['what', 'does', 'this', 'that', 'they', 'them', 'with', 'from', 'have', 'will', 'about', 'their', 'your', 'policy', 'terms', 'service', 'could', 'would', 'should', 'when', 'where', 'there']);
  const tokens = q
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !stop.has(w));

  const synonyms = {
    ai: ['artificial', 'intelligence', 'machine', 'learning', 'train', 'model', 'models'],
    train: ['training', 'machine', 'learning', 'model', 'ai'],
    sell: ['sold', 'sale', 'broker', 'advertisers', 'third-party', 'share', 'monetize'],
    cancel: ['cancellation', 'terminate', 'subscription', 'renew', 'renewal', 'refund'],
    delete: ['deletion', 'erasure', 'remove', 'account', 'data'],
    sue: ['arbitration', 'class', 'lawsuit', 'court', 'dispute', 'jury'],
    refund: ['refunds', 'non-refundable', 'charge', 'billing', 'fees'],
    data: ['information', 'personal', 'privacy', 'collect', 'share'],
    ban: ['terminate', 'suspend', 'account', 'notice', 'reason'],
    opt: ['opt-out', 'arbitration', 'days', 'email', 'written']
  };

  const expanded = new Set(tokens);
  for (const t of tokens) {
    for (const s of synonyms[t] || []) expanded.add(s);
  }

  const sentences = String(text || '')
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 30 && s.length <= 420);

  const scored = sentences
    .map((s) => {
      const lower = s.toLowerCase();
      let hits = 0;
      for (const word of expanded) {
        if (lower.includes(word)) hits += 1;
      }
      return { sentence: s, hits };
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, 3);

  if (scored.length === 0) {
    return {
      answer: 'Not mentioned directly in this document.',
      quote: '',
      engine: 'heuristic'
    };
  }

  return {
    answer: `Closest match found in this policy:`,
    quote: scored[0].sentence,
    engine: 'heuristic'
  };
}
