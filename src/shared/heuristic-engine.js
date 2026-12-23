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
    ],
    negativeLookahead: /\b(?:do\s+not|don't|does\s+not|doesn't|will\s+not|won't|never|not|no)\s+(?:ever\s+)?(?:require|mandate|use|force|impose|submit\s+(?:disputes\s+)?to)\s+(?:any\s+|final\s+and\s+)?(?:binding|mandatory)?\s*(?:individual\s+)?arbitration\b|\bno\s+(?:binding|mandatory)?\s*(?:individual\s+)?arbitration\b|\bnot\s+subject\s+to\s+(?:binding|mandatory)?\s*arbitration\b|\bwithout\s+(?:binding|mandatory)\s+arbitration\b/i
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
    ],
    negativeLookahead: /\b(?:do\s+not|don't|does\s+not|doesn't|will\s+not|won't|never|not)\s+(?:ever\s+)?(?:waive|require\s+(?:you\s+)?to\s+waive|bar|prohibit|restrict)\s+(?:your\s+|any\s+)?(?:right\s+to\s+)?(?:join\s+|bring\s+|participate\s+in\s+)?(?:a\s+|any\s+)?class[\s-]*actions?\b|\bno\s+class[\s-]*action\s+waiver\b/i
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
      /\b(?:aggregate|total)\s+liability\s+(?:shall|will)\s+not\s+exceed\b/i,
      /\blimit(?:ed)?\s+to\s+(?:the\s+)?(?:greater\s+of\s+)?(?:the\s+amount\s+(?:you\s+)?paid|\$\d+)/i,
      /\bprovided\s+["']?as[\s-]+is["']?\b.{0,80}\b(?:without|no)\s+warrant/i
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
      /\bdefend,\s*indemnify,?\s+and\s+hold\s+harmless\b/i,
      /\byou\s+(?:agree\s+to|will|shall)\s+(?:defend,?\s+)?indemnify\b/i,
      /\bindemnify\s+(?:us|our\s+affiliates|the\s+company)\b.{0,70}\b(?:claims?|damages?|losses|liabilities|expenses)\b/i,
      /\bhold\s+(?:us|the\s+company)\s+harmless\b/i
    ],
    negativeLookahead: /\b(?:do\s+not|don't|does\s+not|doesn't|will\s+not|won't|not)\s+(?:require\s+you\s+to\s+)?indemnify\b|\bwe\s+(?:will\s+|shall\s+)?indemnify\s+you\b/i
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
      /\b(?:train|training|improve|develop)\s+(?:and\s+(?:train|improve|develop)\s+)?(?:our\s+|its\s+)?(?:(?:generative|foundation|large\s+language)\s+)?(?:ai|artificial\s+intelligence|machine\s+learning|ml|foundation|generative)\s+models?\b/i,
      /\buse\s+(?:your\s+)?(?:content|data|inputs|outputs|prompts|notes|emails|messages|submissions)\s+to\s+train\b/i,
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
      /\b(?:do\s+not|don't|does\s+not|doesn't|will\s+not|won't|never)\s+(?:ever\s+)?use\s+(?:your\s+)?(?:customer\s+)?(?:(?:content|data|inputs|prompts|files|messages|notes|emails|posts|api\s+prompts)(?:\s*(?:,|or|and)\s+)?){1,4}\s*to\s+train\b/i,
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
      /\bshare\s+(?:your\s+)?(?:personal\s+)?(?:information|data)\s+with\s+(?:third[\s-]*party\s+)?(?:advertis\w*|marketing\s+partners?|data\s+brokers?)\b/i,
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
    negativeLookahead: /\b(?:do\s+not|don't|does\s+not|doesn't|will\s+not|won't|never|not)\s+(?:ever\s+)?(?:use|serve|engage\s+in|show)\b.{0,55}\b(?:targeted|interest[\s-]*based|personalized|behavioral|advertising|track)\b|\b(?:do\s+not|don't|does\s+not|doesn't|will\s+not|won't|never|not)\s+(?:ever\s+)?track\s+(?:your\s+)?activity\b/i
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
      /\b(?:do\s+not|don't|does\s+not|doesn't|will\s+not|won't|never)\s+(?:ever\s+)?sell(?:,?\s*(?:rent|trade|monetize|or|and)){0,6}\s+(?:your\s+)?(?:personal\s+)?(?:information|data)\b/i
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
      /\btransferable,?\s*sublicensable,?\s*royalty[\s-]*free,?\s*worldwide\s+license\b/i,
      /\b(?:royalty[\s-]*free|worldwide)\b.{0,50}\b(?:transferable|sublicensable|sub[\s-]*licensable)\b.{0,50}\blicense\b/i,
      /\b(?:perpetual|irrevocable)\s+license\b/i
    ]
  },
  {
    id: 'broad-content-license',
    category: 'content',
    severity: 'medium',
    title: 'Broad license to your content',
    explanation: 'Grants a wide license to copy, adapt, and display what you post.',
    patterns: [
      /\bworldwide,\s*(?:royalty[\s-]*free,\s*)?non[\s-]*exclusive\s+(?:and\s+)?(?:royalty[\s-]*free\s+)?license\s+to\s+(?:use|host|store|reproduce|modify|display|distribute)\b/i,
      /\bnon[\s-]*exclusive,\s*worldwide,\s*royalty[\s-]*free\s+license\b/i,
      /\blicense\s+to\s+(?:use,?\s+)?(?:host,?\s+)?(?:store,?\s+)?(?:reproduce|copy),?\s*(?:modify|adapt|create\s+derivative\s+works)\b/i
    ],
    skipIfRuleMatched: 'perpetual-irrevocable-license'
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
    ],
    negativeLookahead: /\b(?:do\s+not|don't|does\s+not|doesn't|will\s+not|won't|never|not|no)\s+(?:ever\s+)?(?:automatically\s+renew|auto[\s-]*renew|renew\s+automatically)\b|\bno\s+auto[\s-]*renew(?:al)?\b/i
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
    ],
    negativeLookahead: /\b(?:do\s+not|don't|does\s+not|doesn't|will\s+not|won't|never|not)\s+(?:deny|refuse|withhold)\s+refunds?\b|\b(?:not|no\s+longer)\s+non[\s-]*refundable\b|\bfull\s+refunds?\s+(?:are\s+)?(?:available|provided|offered|issued)\b/i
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
      /\b(?:terminate|suspend)\s+(?:or\s+(?:suspend|terminate)\s+)?(?:your\s+)?(?:account|access)\b.{0,80}\b(?:for\s+any\s+reason|without\s+(?:prior\s+)?notice|with\s+or\s+without\s+(?:cause|notice)|sole\s+discretion)\b/i,
      /\bat\s+any\s+time,?\s+for\s+any\s+(?:or\s+no\s+)?reason\b.{0,60}\b(?:terminate|suspend)\b/i,
      /\b(?:may|reserve\s+the\s+right\s+to)\s+(?:suspend|terminate|disable|close)\s+(?:or\s+(?:suspend|terminate|disable|close)\s+)?(?:your\s+)?account\b.{0,90}\b(?:at\s+our\s+discretion|in\s+our\s+sole\s+discretion|without\s+liability|for\s+any\s+or\s+no\s+reason)\b/i
    ],
    negativeLookahead: /\b(?:do\s+not|don't|does\s+not|doesn't|will\s+not|won't|never|not)\s+(?:ever\s+)?(?:terminate|suspend|disable|close)\s+(?:your\s+)?account\s+without\s+(?:cause|notice|warning)\b/i
  },
  {
    id: 'delete-inactive-data',
    category: 'account',
    severity: 'medium',
    title: 'Purges inactive accounts',
    explanation: 'Accounts left idle for a long time may be deleted.',
    patterns: [
      /\binactive\s+accounts?\b.{0,70}\b(?:delet(?:e|ed|ing)|terminat(?:e|ed|ing)|remov(?:e|ed|ing)|purg(?:e|ed|ing))\b/i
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

const CONTRAST_SPLIT_RE = /(?:;\s*|\b(?:but|however|except|although|though|yet|whereas)\b)/gi;

const DOUBLE_NEGATION_OVERRIDE_RE = /\b(?:not|never|no)\s+(?:exempt|free|excluded|prohibited|barred|restricted|prevented|immune)\s+from\b|\b(?:not|never)\s+(?:fail|refuse|decline)\s+to\b/i;

function extractClause(text, matchIndex, matchLength) {
  const startWindow = Math.max(0, matchIndex - 200);
  const endWindow = Math.min(text.length, matchIndex + matchLength + 220);
  const slice = text.slice(startWindow, endWindow);
  const localIdx = matchIndex - startWindow;

  let sentStart = 0;
  for (let i = localIdx; i > 0; i -= 1) {
    const ch = slice[i - 1];
    if (ch === '\n' || (/[.!?]/.test(ch) && /\s/.test(slice[i] || ' '))) {
      sentStart = i;
      break;
    }
  }

  let sentEnd = slice.length;
  for (let i = localIdx + matchLength; i < slice.length; i += 1) {
    const ch = slice[i];
    if (ch === '\n' || (/[.!?]/.test(ch) && (i + 1 >= slice.length || /\s/.test(slice[i + 1])))) {
      sentEnd = ch === '\n' ? i : i + 1;
      break;
    }
  }

  const sentence = slice.slice(sentStart, sentEnd);
  const offsetInSent = localIdx - sentStart;
  const matchEndInSent = offsetInSent + matchLength;

  let clauseStart = 0;
  let clauseEnd = sentence.length;
  CONTRAST_SPLIT_RE.lastIndex = 0;
  let sep;
  while ((sep = CONTRAST_SPLIT_RE.exec(sentence)) !== null) {
    const sepStart = sep.index;
    const sepEnd = sepStart + sep[0].length;
    if (sepEnd <= offsetInSent) {
      clauseStart = sepStart;
    } else if (sepStart >= matchEndInSent) {
      clauseEnd = sepStart;
      break;
    }
  }

  return sentence.slice(clauseStart, clauseEnd).replace(/\s+/g, ' ').trim();
}

const ENGLISH_STOPWORDS = new Set([
  'the', 'and', 'of', 'to', 'in', 'that', 'for', 'with', 'is', 'are', 'we',
  'you', 'your', 'our', 'may', 'or', 'this', 'by', 'not', 'be', 'from', 'as',
  'will', 'can', 'if', 'have', 'any', 'shall', 'all', 'use', 'policy', 'terms'
]);

const FOREIGN_STOPWORDS = {
  es: new Set([
    'de', 'la', 'que', 'el', 'en', 'los', 'del', 'las', 'por', 'con', 'para',
    'una', 'su', 'sus', 'se', 'nosotros', 'usted', 'datos', 'privacidad',
    'términos', 'terminos', 'política', 'politica', 'servicio', 'información',
    'informacion', 'derechos', 'pero', 'sin', 'puede', 'esta', 'este', 'son'
  ]),
  de: new Set([
    'der', 'die', 'das', 'und', 'zu', 'für', 'fur', 'mit', 'von', 'auf', 'ist',
    'nicht', 'sie', 'wir', 'ihre', 'ihrer', 'unser', 'unsere', 'oder', 'werden',
    'daten', 'datenschutz', 'nutzungsbedingungen', 'recht', 'einer', 'einem',
    'sich', 'auch', 'über', 'uber', 'können', 'konnen', 'bei', 'nach', 'durch'
  ]),
  fr: new Set([
    'de', 'la', 'le', 'les', 'des', 'et', 'en', 'un', 'une', 'pour', 'dans',
    'par', 'sur', 'nous', 'vous', 'vos', 'votre', 'nos', 'notre', 'qui', 'que',
    'est', 'sont', 'pas', 'avec', 'données', 'donnees', 'confidentialité',
    'confidentialite', 'conditions', 'utilisation', 'politique', 'droit', 'droits',
    'peut', 'être', 'etre', 'aux', 'cette', 'ces'
  ]),
  pt: new Set([
    'de', 'que', 'do', 'da', 'em', 'um', 'para', 'com', 'não', 'nao', 'uma',
    'os', 'as', 'dos', 'das', 'se', 'por', 'mais', 'seus', 'suas', 'seu', 'sua',
    'você', 'voce', 'nós', 'nos', 'nossos', 'dados', 'privacidade', 'termos',
    'uso', 'política', 'politica', 'informações', 'informacoes', 'direitos',
    'serviço', 'servico', 'também', 'tambem', 'pode'
  ])
};

const NON_LATIN_SCRIPT_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\u0400-\u04ff\u0600-\u06ff\u0900-\u097f\u0e00-\u0e7f\u0370-\u03ff\u0590-\u05ff]/g;
const LATIN_LETTER_RE = /[A-Za-z\u00C0-\u024F]/g;

/**
 * Zero-dependency English-only language guard.
 * Returns null if the text looks English (or too short to judge),
 * or a short language code ('ja', 'es', 'de', 'fr', 'pt', 'non-en') otherwise.
 */
function detectNonEnglishLanguage(text) {
  const sample = String(text || '').slice(0, 6000);
  if (!sample.trim()) return null;

  const nonLatinMatches = sample.match(NON_LATIN_SCRIPT_RE) || [];
  const latinMatches = sample.match(LATIN_LETTER_RE) || [];
  const totalLetters = nonLatinMatches.length + latinMatches.length;

  if (totalLetters >= 15) {
    const nonLatinRatio = nonLatinMatches.length / totalLetters;
    if (nonLatinRatio >= 0.25) {
      if (/[\u3040-\u30ff]/.test(sample)) return 'ja';
      if (/[\uac00-\ud7af]/.test(sample)) return 'ko';
      if (/[\u4e00-\u9fff]/.test(sample)) return 'zh';
      if (/[\u0400-\u04ff]/.test(sample)) return 'ru';
      if (/[\u0600-\u06ff]/.test(sample)) return 'ar';
      return 'non-en';
    }
  }

  const tokens = sample
    .toLowerCase()
    .split(/[^a-z\u00C0-\u024F]+/)
    .filter((w) => w.length >= 2);

  if (tokens.length < 8) return null;

  let enHits = 0;
  const foreignHits = { es: 0, de: 0, fr: 0, pt: 0 };
  for (const tok of tokens) {
    if (ENGLISH_STOPWORDS.has(tok)) enHits += 1;
    for (const [lang, set] of Object.entries(FOREIGN_STOPWORDS)) {
      if (set.has(tok)) foreignHits[lang] += 1;
    }
  }

  let bestLang = null;
  let bestCount = 0;
  for (const [lang, count] of Object.entries(foreignHits)) {
    if (count > bestCount) {
      bestCount = count;
      bestLang = lang;
    }
  }

  if (bestLang && bestCount >= 3 && bestCount > enHits * 1.15) {
    return bestLang;
  }

  const accentedCount = (sample.match(/[\u00C0-\u00FF]/g) || []).length;
  if (tokens.length >= 16 && enHits === 0 && accentedCount >= 3) {
    return bestLang || 'non-en';
  }

  return null;
}

export function analyzeHeuristically(text, meta = {}) {
  const cleanText = String(text || '');
  const wordCount = countWords(cleanText);

  const detectedLanguage = detectNonEnglishLanguage(cleanText);
  if (detectedLanguage) {
    return normalizeAnalysisResult(
      {
        unsupportedLanguage: true,
        detectedLanguage,
        grade: 'N/A',
        score: null,
        gradeLabel: 'Unsupported language',
        headline: 'Non-English policy — instant rules unavailable',
        findings: [],
        quickTags: [{ label: 'Non-English', severity: 'medium' }],
        tldr: [
          'This document appears to be written in a non-English language.',
          'Clause instant rules currently analyze English policies only.'
        ],
        bottomLine: [{ severity: 'medium', text: 'English-only instant rules unavailable' }],
        suggestedQuestions: []
      },
      {
        ...meta,
        wordCount,
        detectedLanguage,
        engine: 'heuristic',
        model: 'Instant Rules',
        note: `Unsupported language detected (${detectedLanguage})`
      }
    );
  }

  const matchText = normalizeTypographyForMatch(cleanText);
  const findings = [];
  const matchedIds = new Set();

  for (const rule of CLAUSE_RULES) {
    if (rule.skipIfRuleMatched && matchedIds.has(rule.skipIfRuleMatched)) {
      continue;
    }

    let matchedQuote = '';
    for (const pattern of rule.patterns) {
      const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
      const globalRe = new RegExp(pattern.source, flags);
      for (const match of matchText.matchAll(globalRe)) {
        const matchIdx = match.index ?? 0;
        const normalizedClause = extractClause(matchText, matchIdx, match[0].length);
        if (
          rule.negativeLookahead &&
          rule.negativeLookahead.test(normalizedClause) &&
          !DOUBLE_NEGATION_OVERRIDE_RE.test(normalizedClause)
        ) {
          continue;
        }
        matchedQuote = extractSentence(cleanText, matchIdx, match[0].length);
        break;
      }
      if (matchedQuote) break;
    }

    if (matchedQuote) {
      matchedIds.add(rule.id);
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
