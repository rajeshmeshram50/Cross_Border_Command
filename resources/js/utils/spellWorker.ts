/* Dictionary spell check off the main thread: Hunspell en-US + en-GB (nspell). The word lists are ~1 MB
   and building them takes a moment, so they load here once, on the first request, and typing never waits.
   A word is correct when either dictionary knows it (Indian contracts mix "organisation" and "organization"). */
import nspell from 'nspell';
import usAff from '../../../node_modules/dictionary-en/index.aff?raw';
import usDic from '../../../node_modules/dictionary-en/index.dic?raw';
import gbAff from '../../../node_modules/dictionary-en-gb/index.aff?raw';
import gbDic from '../../../node_modules/dictionary-en-gb/index.dic?raw';

export type SpellAsk = { id: number; words: string[]; extra: string[] };
export type SpellReply = { id: number; bad: string[]; suggestions: Record<string, string> };

const SUGGEST_MAX = 20;
let dicts: ReturnType<typeof nspell>[] | null = null;
const added = new Set<string>();
/* Typing re-checks the same words over and over: remember each answer (cleared when names are added). */
const seen = new Map<string, boolean>();
const hints = new Map<string, string>();
const known = (w: string) => { let ok = seen.get(w); if (ok === undefined) { ok = dicts!.some(d => d.correct(w)); seen.set(w, ok); } return ok; };

self.onmessage = (e: MessageEvent<SpellAsk>) => {
  const { id, words, extra } = e.data;
  if (!dicts) dicts = [nspell(usAff, usDic), nspell(gbAff, gbDic)];
  for (const w of extra) if (!added.has(w)) { added.add(w); dicts.forEach(d => d.add(w)); seen.clear(); }
  const bad = words.filter(w => !known(w));
  const suggestions: Record<string, string> = {};
  // Suggestions are slow (~10–50 ms a word): only the first ones the panel lists.
  for (const w of bad.slice(0, SUGGEST_MAX)) {
    if (!hints.has(w)) hints.set(w, dicts[0].suggest(w)[0] ?? dicts[1].suggest(w)[0] ?? '');
    const s = hints.get(w);
    if (s) suggestions[w] = s;
  }
  (self as unknown as Worker).postMessage({ id, bad, suggestions } satisfies SpellReply);
};
