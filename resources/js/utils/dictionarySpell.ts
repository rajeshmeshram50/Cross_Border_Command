/* Full dictionary spelling for the CTC Draft Quality panel (nspell, en-US + en-GB, in spellWorker).
   Same result shape and score as checkSpelling (the instant check shown until this answers), with
   every word checked against the dictionaries instead of only the typo map and gibberish rules.
   Not checked: {{placeholders}}, words with digits, ALL-CAPS acronyms (DGFT, FOB, GST), capitalised
   words inside a sentence (company / place / person names), and the contract's own names (extra). */
import { COMMON_MISSPELLINGS, looksLikeGibberish, type SpellIssue, type SpellResult } from './spellCheck';
import type { SpellAsk, SpellReply } from './spellWorker';

/* Trade and legal words the general dictionaries do not carry. */
const TRADE_TERMS = [
  'incoterm', 'incoterms', 'consignee', 'consignees', 'consignor', 'consignors', 'proforma', 'counterparty', 'counterparties',
  'signatory', 'signatories', 'indemnitor', 'indemnitee', 'transhipment', 'transshipment', 'demurrage', 'detention',
  'stuffing', 'destuffing', 'reefer', 'drawback', 'apeda', 'fssai', 'dgft', 'iec', 'gstin', 'hsn', 'kyc', 'lc', 'ucp',
  'arbitral', 'force', 'majeure', 'hereinafter', 'hereunder', 'thereunder', 'herein', 'hereto', 'hereof', 'thereof',
  'therein', 'thereto', 'whereof', 'forthwith', 'mutatis', 'mutandis', 'inter', 'alia', 'bona', 'fide', 'pro', 'rata',
  'ecommerce', 'e-commerce', 'email', 'emails', 'online', 'website', 'whatsapp', 'pvt', 'ltd', 'llp', 'inc', 'co',
];

type Tok = { word: string; lower: string; skip: boolean };

/* Words of the draft, with the sentence position each needs for the name rule. */
function tokens(html: string): Tok[] {
  const text = (html || '')
    .replace(/<\/(p|h[1-6]|li|td|th|div|tr)>|<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\{\{[^}]*\}\}/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&[a-z]+;|&#\d+;/gi, ' ')
    .replace(/’/g, "'");
  const out: Tok[] = [];
  for (const m of text.matchAll(/[A-Za-z][A-Za-z'-]*/g)) {
    const word = m[0].replace(/^['-]+|['-]+$/g, '').replace(/'s$/i, '');
    if (word.length < 2) continue;
    // Sentence start: nothing before it but spaces / quotes, back to a . ! ? : ; or a new block.
    const before = text.slice(Math.max(0, m.index! - 6), m.index).replace(/[ \t"'(“‘[]+$/, '');
    const starts = before === '' || /[.!?:;\n]$/.test(before);
    const caps = word === word.toUpperCase();
    const proper = !starts && /^[A-Z]/.test(word);
    out.push({ word, lower: word.toLowerCase(), skip: caps || proper });
  }
  return out;
}

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, (r: SpellReply) => void>();
function ask(words: string[], extra: string[]): Promise<SpellReply> {
  if (!worker) {
    worker = new Worker(new URL('./spellWorker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<SpellReply>) => { waiting.get(e.data.id)?.(e.data); waiting.delete(e.data.id); };
  }
  const id = ++seq;
  return new Promise(resolve => {
    waiting.set(id, resolve);
    worker!.postMessage({ id, words, extra } satisfies SpellAsk);
  });
}

/** Names from the contract (parties, organisation, title) split into words the checker accepts. */
export function namesToWords(names: (string | undefined | null)[]): string[] {
  return [...new Set(names.flatMap(n => String(n ?? '').match(/[A-Za-z][A-Za-z'-]*/g) ?? []).map(w => w.toLowerCase()))];
}

export async function checkSpellingFull(html: string, extraNames: string[] = []): Promise<SpellResult> {
  const toks = tokens(html);
  const words = toks.length;
  /* Hyphenated words are checked part by part ("pre-shipment" → "pre", "shipment"). */
  const parts = (t: Tok) => t.lower.split('-').filter(p => p.length > 1);
  const dict = new Set<string>();
  for (const t of toks) {
    if (t.skip || COMMON_MISSPELLINGS[t.lower] !== undefined || looksLikeGibberish(t.lower, t.word)) continue;
    for (const p of parts(t)) dict.add(p);
  }
  const reply = await ask([...dict], [...TRADE_TERMS, ...extraNames]);
  const wrong = new Set(reply.bad);

  let badCount = 0;
  const issues: SpellIssue[] = [];
  const listed = new Set<string>();
  for (const t of toks) {
    const typo = COMMON_MISSPELLINGS[t.lower];
    const bad = typo !== undefined || looksLikeGibberish(t.lower, t.word) || (!t.skip && parts(t).some(p => wrong.has(p)));
    if (!bad) continue;
    badCount++;
    if (listed.has(t.lower)) continue;
    listed.add(t.lower);
    const hint = typo ?? parts(t).map(p => (wrong.has(p) ? reply.suggestions[p] ?? p : p)).join('-');
    issues.push(hint && hint !== t.lower ? { word: t.word, suggestion: hint } : { word: t.word });
  }
  const score = words === 0 ? 0 : Math.max(0, Math.round((100 * (words - badCount)) / words));
  return { score, words, issues };
}
