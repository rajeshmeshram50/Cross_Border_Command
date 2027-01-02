/* CS-4268: the CTC editor's "Spelling and grammar check" tool marks the words in the draft itself
   (red wavy = spelling, amber = grammar, the hint on hover) with the same checks as Draft Quality,
   in place of the browser's own spellcheck, which marked a few typos only once they were retyped. */
import { useEffect } from 'react';
import type { Editor } from '@tiptap/react';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { checkSpellingFull, namesToWords } from '../../../utils/dictionarySpell';
import { checkSpelling } from '../../../utils/spellCheck';
import { grammarMarks } from './ctcGrammar';

const proofKey = new PluginKey<DecorationSet>('ctcProof');

type Block = { text: string; map: number[] };

/* Text of each textblock with the document position of every character (leaf nodes read as a space). */
function blocks(doc: Editor['state']['doc']): Block[] {
  const out: Block[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    let text = '';
    const map: number[] = [];
    node.forEach((child, offset) => {
      const start = pos + 1 + offset;
      if (child.isText) { for (let i = 0; i < child.text!.length; i++) map.push(start + i); text += child.text; }
      else { map.push(start); text += ' '; }
    });
    if (text.trim()) out.push({ text, map });
    return false;
  });
  return out;
}

function build(editor: Editor, bad: Map<string, string | undefined>): DecorationSet {
  const decos: Decoration[] = [];
  const mark = (b: Block, at: number, len: number, cls: string, title: string) => {
    if (len <= 0 || at < 0 || at + len > b.map.length) return;
    decos.push(Decoration.inline(b.map[at], b.map[at + len - 1] + 1, { class: cls, title }));
  };
  for (const b of blocks(editor.state.doc)) {
    const ph: [number, number][] = [...b.text.matchAll(/\{\{[^}]*\}\}/g)].map(m => [m.index!, m.index! + m[0].length]);
    const inPh = (i: number) => ph.some(([s, e]) => i >= s && i < e);
    if (bad.size) {
      for (const m of b.text.matchAll(/[A-Za-z][A-Za-z'’-]*/g)) {
        if (inPh(m.index!)) continue;
        const lead = /^['’-]*/.exec(m[0])![0].length;
        const word = m[0].slice(lead).replace(/['’-]+$/, '').replace(/['’]s$/i, '');
        const lower = word.toLowerCase();
        if (!bad.has(lower)) continue;
        const hint = bad.get(lower);
        mark(b, m.index! + lead, word.length, 'ctcte-sp', hint ? `Spelling · try “${hint}”` : 'Spelling · not in the dictionary');
      }
    }
    for (const g of grammarMarks(b.text)) {
      if (inPh(g.at)) continue;
      mark(b, g.at, g.len, g.long ? 'ctcte-gr is-long' : 'ctcte-gr', `Grammar · ${g.message}`);
    }
  }
  return DecorationSet.create(editor.state.doc, decos);
}

/** Marks spelling and grammar issues in the editor while `on`; names are the contract's own (never a typo). */
export function useCtcProofMarks(editor: Editor | null, on: boolean, names: (string | null | undefined)[]) {
  const nameKey = names.map(n => n ?? '').join('~');
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.view.dom.setAttribute('spellcheck', 'false');
    if (!on) return;
    const extra = namesToWords(nameKey.split('~'));
    editor.registerPlugin(new Plugin<DecorationSet>({
      key: proofKey,
      state: {
        init: () => DecorationSet.empty,
        apply: (tr, prev) => (tr.getMeta(proofKey) as DecorationSet | undefined) ?? prev.map(tr.mapping, tr.doc),
      },
      props: { decorations: state => proofKey.getState(state) },
    }));
    let alive = true;
    let timer = 0;
    let run = 0;
    const check = () => {
      const html = editor.getHTML();
      const mine = ++run;
      // Without the dictionary worker, the instant typo check (as Draft Quality).
      checkSpellingFull(html, extra).catch(() => checkSpelling(html))
        .then(r => new Map(r.issues.map(i => [i.word.toLowerCase(), i.suggestion] as const)))
        .then(bad => {
          if (!alive || mine !== run || editor.isDestroyed) return;
          editor.view.dispatch(editor.state.tr.setMeta(proofKey, build(editor, bad)).setMeta('addToHistory', false));
        });
    };
    const onTr = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (!transaction.docChanged) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(check, 500);
    };
    editor.on('transaction', onTr);
    check();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      editor.off('transaction', onTr);
      if (!editor.isDestroyed) editor.unregisterPlugin(proofKey);
    };
  }, [editor, on, nameKey]);
}
