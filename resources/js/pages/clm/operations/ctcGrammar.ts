/**
 * Draft Quality grammar check for the CTC contract draft (the spelling half is utils/spellCheck).
 * Rules: repeated word, capital at sentence start, very long sentence, space before / missing
 * after punctuation, pronoun "i", a / an, unbalanced brackets.
 */
export type GrammarIssue = { message: string; sample: string };
export type GrammarResult = { score: number; sentences: number; issues: GrammarIssue[] };

const BLOCK = 'p,div,h1,h2,h3,h4,h5,h6,li,br,tr,blockquote';

/** Draft HTML to plain text: one line per block, placeholders and tables become "§". */
function draftText(html: string): string {
  const box = document.createElement('div');
  box.innerHTML = html;
  box.querySelectorAll('table').forEach(t => t.replaceWith(' § '));
  box.querySelectorAll(BLOCK).forEach(el => el.insertAdjacentText('afterend', '\n'));
  return (box.textContent ?? '').replace(/\{\{[^}]*\}\}/g, ' § ').replace(/\u00a0/g, ' ');
}

export function checkGrammar(html: string, words: number): GrammarResult {
  const raw = draftText(html);
  const text = raw.replace(/[ \t]+/g, ' ').trim();
  const issues: GrammarIssue[] = [];
  if (!text) return { score: 100, sentences: 0, issues };
  const add = (message: string, sample: string) => issues.push({ message, sample });

  for (const m of text.matchAll(/\b([A-Za-z]+)\s+\1\b/gi)) {
    if (!/^(that|had|is)$/i.test(m[1])) add(`Repeated word “${m[1]} ${m[1]}”`, m[0]);
  }

  let sentences = 0;
  raw.split(/\n+/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).forEach(line => {
    (line.match(/[^.!?]+[.!?]*/g) ?? []).forEach(part => {
      const s = part.trim();
      if (!s) return;
      sentences++;
      let lead = s.replace(/^[\s"“'([]*(\d+[.)]\s*|[a-z][.)]\s+|[-•*]\s*)?/, '');
      if (lead.startsWith('§')) lead = '';
      if (/^[a-z]/.test(lead) && !/^(e\.g|i\.e|etc)/.test(lead)) add('Sentence should start with a capital letter', s.slice(0, 40));
      const n = (s.match(/[A-Za-z]+/g) ?? []).length;
      if (n > 45) add(`Very long sentence (${n} words) — consider splitting`, s.slice(0, 40));
    });
  });

  (text.match(/ +[,.;:!?](?!\d)/g) ?? []).forEach(t => add('Space before punctuation', t.trim()));
  (text.match(/[a-z][,;:][A-Za-z]/g) ?? []).forEach(t => add('Missing space after punctuation', t));
  (text.match(/\bi\b(?![.)])/g) ?? []).forEach(() => add('Pronoun “i” should be “I”', 'i'));
  (text.match(/\ba\s+[aeiou][a-z]+/gi) ?? []).forEach(t => {
    if (!/\ba\s+(u[nsr]|uni|use|usu|uti|one|euro|eu)/i.test(t)) add('Use “an” before a vowel sound', t);
  });
  (text.match(/\ban\s+[bcdfgjklmnpqrstvwxyz][a-z]+/gi) ?? []).forEach(t => {
    if (!/\ban\s+(hour|honou?r|honest|heir)/i.test(t)) add('Use “a” before a consonant sound', t);
  });
  if ((text.match(/\(/g) ?? []).length !== (text.match(/\)/g) ?? []).length) add('Unbalanced brackets ( )', '( )');

  const score = Math.max(0, Math.round(100 - (350 * issues.length) / Math.max(words, 40)));
  return { score, sentences, issues };
}

export type GrammarMark = { at: number; len: number; message: string; long?: boolean };

/** The same rules as checkGrammar, with where each hit sits in one block's text (editor highlights).
 *  {{placeholders}} and table cells count as words; the bracket balance is a whole-draft rule and not marked here. */
export function grammarMarks(block: string): GrammarMark[] {
  const out: GrammarMark[] = [];
  const text = block.replace(/\{\{[^}]*\}\}/g, m => '§'.padEnd(m.length, ' ')).replace(/\u00a0/g, ' ');
  const add = (at: number, len: number, message: string, long = false) => out.push({ at, len, message, long });

  for (const m of text.matchAll(/\b([A-Za-z]+)(\s+)\1\b/gi)) {
    if (!/^(that|had|is)$/i.test(m[1])) add(m.index! + m[1].length + m[2].length, m[1].length, `Repeated word “${m[1]} ${m[1]}”`);
  }
  for (const m of text.matchAll(/[^.!?]+[.!?]*/g)) {
    const s = m[0];
    const lead = /^[\s"“'([]*(\d+[.)]\s*|[a-z][.)]\s+|[-•*]\s*)?/.exec(s)![0].length;
    const rest = s.slice(lead);
    if (!rest.trim()) continue;
    if (/^[a-z]/.test(rest) && !/^(e\.g|i\.e|etc)/.test(rest)) add(m.index! + lead, (/^[a-z]+/.exec(rest)?.[0].length ?? 1), 'Sentence should start with a capital letter');
    const n = (s.match(/[A-Za-z]+/g) ?? []).length;
    if (n > 45) add(m.index! + lead, s.trimEnd().length - lead, `Very long sentence (${n} words) — consider splitting`, true);
  }
  for (const m of text.matchAll(/ +[,.;:!?](?!\d)/g)) add(m.index!, m[0].length, 'Space before punctuation');
  for (const m of text.matchAll(/[a-z][,;:][A-Za-z]/g)) add(m.index! + 1, 2, 'Missing space after punctuation');
  for (const m of text.matchAll(/\bi\b(?![.)])/g)) add(m.index!, 1, 'Pronoun “i” should be “I”');
  for (const m of text.matchAll(/\ba\s+[aeiou][a-z]+/gi)) {
    if (!/\ba\s+(u[nsr]|uni|use|usu|uti|one|euro|eu)/i.test(m[0])) add(m.index!, m[0].length, 'Use “an” before a vowel sound');
  }
  for (const m of text.matchAll(/\ban\s+[bcdfgjklmnpqrstvwxyz][a-z]+/gi)) {
    if (!/\ban\s+(hour|honou?r|honest|heir)/i.test(m[0])) add(m.index!, m[0].length, 'Use “a” before a consonant sound');
  }
  return out;
}
