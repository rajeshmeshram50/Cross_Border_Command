import { useCallback, useEffect, useRef, useState } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import {
  MasterActionGroup, MasterChoice, MasterChoices, MasterField, MasterFieldNote, MasterFormGrid, MasterInputAction, MasterPopupButton, MasterPopupCard,
  MasterPopupNote, MasterSecretBox, MasterSegment, MasterSlider, MasterSwitchRow, MkMeter,
} from '../../../components/master-kit';
import { copyText, CvPopup, errMsg, Svg, useCvMeta } from '../shared';
import {
  GEN_DEFAULTS, LENGTH, LEVEL_LABEL, SEPARATORS, WORDS, charSets, charsLevel, loadWords, makeCharacters, makePassphrase,
  type GenOpts, type Generated,
} from '../generator';

export interface GeneratorModalProps {
  onClose: () => void;
  onUse?: (password: string) => void;
}

type BoolKey = 'upper' | 'lower' | 'numbers' | 'symbols' | 'avoidAmbiguous' | 'capitalize' | 'addNumber';

const SLIDERS = 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6';
const CLIPBOARD_CLEAR_SECONDS = 30;
const SETS: BoolKey[] = ['upper', 'lower', 'numbers', 'symbols'];

export default function GeneratorModal({ onClose, onUse }: GeneratorModalProps) {
  const toast = useToast();
  const { meta } = useCvMeta();
  const minLevel = meta?.policy.min_strength ?? 3;
  const minLabel = LEVEL_LABEL[minLevel] || 'Good';
  const digitForced = minLevel >= 3;
  const [o, setO] = useState<GenOpts>(GEN_DEFAULTS);
  const [res, setRes] = useState<Generated | null>(null);
  const seq = useRef(0);

  const generate = useCallback(async (x: GenOpts) => {
    const n = ++seq.current;
    try {
      const out = x.mode === 'phrase' ? makePassphrase(x, await loadWords(), digitForced) : makeCharacters(x);
      if (n === seq.current) setRes(out);
    } catch (e) {
      if (n === seq.current) toast.error('Could not generate a password', errMsg(e));
    }
  }, [toast, digitForced]);

  useEffect(() => {
    const t = setTimeout(() => generate(o), 120);
    return () => clearTimeout(t);
  }, [o, generate]);

  const phrase = o.mode === 'phrase';
  const [min, max] = phrase ? WORDS : LENGTH;
  const v = phrase ? o.words : o.length;

  const blockedOff = (k: BoolKey): string | null => {
    if (phrase) return k === 'addNumber' && digitForced ? `Always on — the policy minimum is ${minLabel}` : null;
    if (!SETS.includes(k) || !o[k]) return null;
    const next = { ...o, [k]: false };
    if (!charSets(next).length) return 'Keep at least one character set on';
    if (charsLevel(next) < minLevel) return `Needed for the policy minimum (${minLabel})`;
    return null;
  };

  const setFlag = (k: BoolKey, val: boolean) => {
    const why = !val ? blockedOff(k) : null;
    if (why) { toast.warning(why); return; }
    setO(p => ({ ...p, [k]: val }));
  };

  const copy = async () => {
    if (!res?.password) return;
    try {
      await copyText(res.password, CLIPBOARD_CLEAR_SECONDS);
      toast.success('Password copied to clipboard', `The clipboard clears in ${CLIPBOARD_CLEAR_SECONDS} seconds.`);
    } catch { toast.warning('Copy failed — allow clipboard access'); }
  };

  const tg = (k: BoolKey, lbl: string, sub: string) => {
    const on = phrase && k === 'addNumber' && digitForced ? true : o[k];
    const why = on ? blockedOff(k) : null;
    return (
      <MasterSwitchRow key={k} on={on} text={lbl} sub={why ?? sub} title={why ?? undefined} disabled={!!why} onChange={v => setFlag(k, v)} />
    );
  };

  const meets = !!res && res.level >= minLevel;

  return (
    <CvPopup size="narrow" width={720} icon="key" title="Generate Password" onClose={onClose}
      sub="Cryptographically random, generated on your device — never sent anywhere."
      footerStart={<MasterPopupNote icon={<Svg icon="lock" size={12} />}>Not stored until you save a credential</MasterPopupNote>}
      footer={<>
        <MasterPopupButton onClick={() => generate(o)}><Svg icon="gen" />Regenerate</MasterPopupButton>
        <MasterPopupButton onClick={copy} disabled={!res}><Svg icon="copy" />Copy</MasterPopupButton>
        {onUse && (
          <MasterPopupButton primary disabled={!meets} title={res && !meets ? `Policy requires a ${minLabel} or stronger password` : undefined}
            onClick={() => res && meets && onUse(res.password)}>
            <Svg icon="plus" sw={2.6} />Use in New Credential
          </MasterPopupButton>
        )}
      </>}>
      <MasterSecretBox wrap shown icon={<Svg icon="key" size={18} />} label={phrase ? 'Passphrase' : 'Password'} value={res?.password ?? 'Generating…'}
        actions={(
          <MasterActionGroup large>
            <MasterInputAction icon={<Svg icon="copy" size={15} />} label="Copy" disabled={!res} onClick={copy} />
            <MasterInputAction primary icon={<Svg icon="gen" size={15} sw={2.4} />} label="Regenerate" onClick={() => generate(o)} />
          </MasterActionGroup>
        )} />
      <MkMeter variant="line" value={res ? Math.max(1, res.level) * 25 : 0} label={res ? LEVEL_LABEL[res.level] : undefined} note={res ? `~${res.bits} bits` : undefined} />
      {res && !meets && (
        <span role="alert"><MasterFieldNote tone="error">Policy requires a {minLabel} or stronger password — turn on more character sets.</MasterFieldNote></span>
      )}

      <MasterFormGrid cols={2}>
        <MasterPopupCard icon={<Svg icon={SLIDERS} size={14} />} title={<>Type &amp; Length</>} sub="Random characters or an easy-to-type passphrase">
          <MasterChoices>
            <MasterChoice icon={<Svg icon="hash" />} title="Characters" desc="Random mix of characters" selected={!phrase} onSelect={() => setO(p => ({ ...p, mode: 'chars' }))} />
            <MasterChoice icon={<Svg icon="note" />} title="Passphrase" desc="Random words from a 7,776-word list" selected={phrase} onSelect={() => setO(p => ({ ...p, mode: 'phrase' }))} />
          </MasterChoices>
          <MasterSlider label={phrase ? 'Words' : 'Length'} value={v} min={min} max={max} unit={phrase ? 'words' : 'characters'}
            onChange={n => setO(p => (phrase ? { ...p, words: n } : { ...p, length: n }))} />
        </MasterPopupCard>
        <MasterPopupCard icon={<Svg icon="shield" size={14} />} title="Options" sub="What the password is made of">
          <MasterFormGrid cols={1}>
            {phrase ? (
              <>
                {tg('capitalize', 'Capitalise words', 'e.g. Amber-Falcon')}
                {tg('addNumber', 'Add a number', 'one digit on a random word')}
                <MasterField label="Separator">
                  <MasterSegment ariaLabel="Separator" value={o.separator} options={SEPARATORS.map(([s, l]) => ({ value: s, label: l }))} onChange={s => setO(p => ({ ...p, separator: s }))} />
                </MasterField>
              </>
            ) : (
              <>
                {tg('upper', 'Uppercase', 'A – Z')}
                {tg('lower', 'Lowercase', 'a – z')}
                {tg('numbers', 'Numbers', '0 – 9')}
                {tg('symbols', 'Symbols', '! @ # $ % ^ &')}
                {tg('avoidAmbiguous', 'Avoid ambiguous', 'skip I l O o 0 1')}
              </>
            )}
          </MasterFormGrid>
        </MasterPopupCard>
      </MasterFormGrid>
    </CvPopup>
  );
}
