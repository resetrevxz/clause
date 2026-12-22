/**
 * Prompt construction and resilient JSON extraction for OpenCode
 * and BYOK OpenAI-compatible endpoints.
 */

const HIGH_SIGNAL_KEYWORDS = [
  'arbitrat', 'class action', 'waive', 'jury', 'liabilit', 'indemnif',
  'train', 'machine learning', 'artificial intelligence', 'biometric',
  'sell', 'third part', 'advertis', 'cookie', 'location', 'personal data',
  'perpetual', 'irrevocable', 'royalty-free', 'license', 'ownership',
  'auto-renew', 'automatically renew', 'refund', 'cancel', 'billing',
  'terminate', 'suspend', 'modify', 'change these terms', 'delete', 'opt out'
];

/**
 * Keeps full text up to maxChars; for giant policies (>maxChars), keeps
 * opening + highest-signal legal paragraphs + closing so key clauses are never clipped.
 */
export function preparePolicyText(rawText, maxChars = 24000) {
  const clean = String(rawText || '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;

  const paragraphs = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  if (paragraphs.length <= 4) {
    return `${clean.slice(0, Math.floor(maxChars * 0.7))}\n...\n${clean.slice(-Math.floor(maxChars * 0.28))}`;
  }

  const picked = new Set([0, 1, paragraphs.length - 1]);
  const scored = paragraphs
    .map((p, idx) => {
      const lower = p.toLowerCase();
      let score = 0;
      for (const kw of HIGH_SIGNAL_KEYWORDS) {
        if (lower.includes(kw)) score += 1;
      }
      return { idx, score, len: p.length };
    })
    .sort((a, b) => b.score - a.score);

  let budget = paragraphs[0].length + (paragraphs[1]?.length || 0) + paragraphs[paragraphs.length - 1].length;
  for (const item of scored) {
    if (picked.has(item.idx)) continue;
    if (budget + item.len > maxChars) continue;
    picked.add(item.idx);
    budget += item.len + 2;
  }

  return Array.from(picked)
    .sort((a, b) => a - b)
    .map((idx) => paragraphs[idx])
    .join('\n\n')
    .slice(0, maxChars);
}

export function buildAnalyzePrompt(text, meta = {}, maxChars = 24000) {
  const excerpt = preparePolicyText(text, maxChars);
  const docLabel = `${meta.title || 'Legal Policy'} (${meta.domain || 'unknown domain'})`;

  return [
    'Do not call any tools, do not read any files, and do not output markdown prose.',
    'You are Clause. Summarize web fine print in super-short, human, everyday English.',
    'Respond ONLY with one valid JSON object matching this exact schema:',
    '{',
    '  "score": integer 0-100 (0 = maximally fair, 100 = maximally hostile),',
    '  "headline": "5-9 punchy words (<= 64 chars) stating the main catch",',
    '  "quickTags": [{"label": "2-3 word tag", "severity": "high"|"medium"|"good"}],',
    '  "tldr": ["3 super-short plain-English bullets (<= 10 words each)"],',
    '  "suggestedQuestions": ["4 specific questions tailored ONLY to clauses in THIS document, naming the company"],',
    '  "findings": [',
    '    {',
    '      "severity": "high" | "medium" | "good",',
    '      "category": "privacy" | "ai" | "legal" | "billing" | "content" | "account",',
    '      "title": "3-5 punchy words",',
    '      "explanation": "one ultra-short human sentence (<= 11 words)",',
    '      "quote": "exact verbatim sentence copied from the text below (<= 180 chars)"',
    '    }',
    '  ]',
    '}',
    'Rules:',
    '- Return 5 to 7 highest-signal findings (risks AND protections). Keep every line crisp and human — zero legalese.',
    '- Every "quote" MUST be copied verbatim from the source text.',
    '- suggestedQuestions MUST be specific to THIS site/document, never generic.',
    '',
    `Document: ${docLabel}`,
    '--- BEGIN DOCUMENT ---',
    excerpt,
    '--- END DOCUMENT ---'
  ].join('\n');
}

export function buildAskPrompt(text, question, meta = {}, maxChars = 22000) {
  const excerpt = preparePolicyText(text, maxChars);
  return [
    'Do not call any tools and do not read any files.',
    'You are Clause, answering a user question strictly from the legal policy excerpt below.',
    'Respond ONLY with one valid JSON object matching this exact schema:',
    '{',
    '  "answer": "direct, plain-English 2-4 sentence answer grounded only in the document; say clearly if the document does not address it",',
    '  "quote": "exact verbatim supporting sentence from the document (or empty string if not addressed)"',
    '}',
    '',
    `Document: ${meta.title || 'Legal Policy'} (${meta.domain || ''})`,
    `User question: ${String(question || '').trim()}`,
    '--- BEGIN DOCUMENT ---',
    excerpt,
    '--- END DOCUMENT ---'
  ].join('\n');
}

/**
 * Extracts and parses the first valid JSON object from raw model text,
 * tolerating markdown code fences or leading/trailing commentary.
 */
export function extractJsonObject(raw) {
  if (!raw || typeof raw !== 'string') {
    throw new Error('Empty model response');
  }

  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  try {
    return JSON.parse(candidate);
  } catch {
    // Scan balanced braces to recover JSON wrapped in prose.
    const start = candidate.indexOf('{');
    if (start === -1) {
      throw new Error('No JSON object found in model output');
    }
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let i = start; i < candidate.length; i += 1) {
      const ch = candidate[i];
      if (inString) {
        if (escape) {
          escape = false;
        } else if (ch === '\\') {
          escape = true;
        } else if (ch === '"') {
          inString = false;
        }
      } else {
        if (ch === '"') inString = true;
        else if (ch === '{') depth += 1;
        else if (ch === '}') {
          depth -= 1;
          if (depth === 0) {
            const slice = candidate.slice(start, i + 1);
            return JSON.parse(slice);
          }
        }
      }
    }
    throw new Error('Malformed JSON object in model output');
  }
}
