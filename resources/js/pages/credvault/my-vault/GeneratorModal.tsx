import { Fragment, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useToast } from '../../../contexts/ToastContext';
import { MasterChoice, MasterChoices, MasterPopupButton, MasterPopupCard, MasterPopupNote } from '../../../components/master-kit';
import { copyText, CvPopup, CvSwitch, errMsg, Svg, useCvMeta } from '../shared';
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

function levelOf(level: number): [string, number] {
  switch (level) {
    case 4: return ['strong', 100];
    case 3: return ['good', 66];
    case 2: return ['fair', 33];
    default: return ['weak', 0];
  }
}

function Colored({ value, phrase }: { value: string; phrase: boolean }) {
  return (
    <>
      {value.split('').map((c, i) => {
        if (/[0-9]/.test(c)) return <i key={i} className="gp-n">{c}</i>;
        if (/[^A-Za-z0-9 ]/.test(c)) return <Fragment key={i}><i className="gp-s">{c}</i>{phrase && <wbr />}</Fragment>;
        return <Fragment key={i}>{c}</Fragment>;
      })}
    </>
  );
}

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
  const pct = ((v - min) / (max - min)) * 100;
  const [lvCls, lvPct] = levelOf(res?.level ?? 0);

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
      <CvSwitch key={k} on={on} text={lbl} sub={why ?? sub} title={why ?? undefined} disabled={!!why} onChange={v => setFlag(k, v)} />
    );
  };

  const meets = !!res && res.level >= minLevel;

  return (
    <CvPopup size="narrow" width={720} icon="key" title="Generate Password" onClose={onClose} bodyClass="gp-box"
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
      <div className="gp-out">
        <div className={`gp-out__v${phrase ? ' is-phrase' : ''}`} style={!res ? { opacity: .5 } : undefined}>
          {res ? <Colored value={res.password} phrase={phrase} /> : 'Generating…'}
        </div>
        <div className="gp-out__btns">
          <button type="button" data-h40="skip" className="crd-pw__b" title="Copy" onClick={copy} disabled={!res}><Svg icon="copy" size={15} /></button>
          <button type="button" data-h40="skip" className="crd-pw__b crd-pw__b--gen" title="Regenerate" onClick={() => generate(o)}><Svg icon="gen" size={15} sw={2.4} /></button>
        </div>
      </div>
      <div className={`gp-meter gp-meter--${lvCls}`}>
        <div className="gp-meter__track"><span className="gp-meter__fill" style={{ width: `${res ? lvPct : 0}%` }} /></div>
        <span className="gp-meter__lbl">{res ? LEVEL_LABEL[res.level] : ''}</span>
        <span className="gp-meter__bits">{res ? `~${res.bits} bits` : ''}</span>
      </div>
      {res && !meets && (
        <span className="crd-err cv-ferr" role="alert">
          Policy requires a {minLabel} or stronger password — turn on more character sets.
        </span>
      )}

      <div className="gp-grid">
        <MasterPopupCard icon={<Svg icon={SLIDERS} size={14} />} title={<>Type &amp; Length</>} sub="Random characters or an easy-to-type passphrase">
          <MasterChoices>
            <MasterChoice icon={<Svg icon="hash" />} title="Characters" desc="Random mix of characters" selected={!phrase} onSelect={() => setO(p => ({ ...p, mode: 'chars' }))} />
            <MasterChoice icon={<Svg icon="note" />} title="Passphrase" desc="Random words from a 7,776-word list" selected={phrase} onSelect={() => setO(p => ({ ...p, mode: 'phrase' }))} />
          </MasterChoices>
          <div className="gp-len">
            <div className="gp-len__top"><b>{phrase ? 'Words' : 'Length'}</b><span className="gp-len__v"><span>{v}</span> {phrase ? 'words' : 'characters'}</span></div>
            <input type="range" className="gp-range" min={min} max={max} value={v}
              onChange={e => { const n = +e.target.value; setO(p => (phrase ? { ...p, words: n } : { ...p, length: n })); }}
              style={{ '--gpp': `${pct}%` } as CSSProperties} />
            <div className="gp-len__sc"><span>{min}</span><span>{max}</span></div>
            </div>
        </MasterPopupCard>
        <MasterPopupCard icon={<Svg icon="shield" size={14} />} title="Options" sub="What the password is made of">
          <div className="gp-opts">
            {phrase ? (
              <>
                {tg('capitalize', 'Capitalise words', 'e.g. Amber-Falcon')}
                {tg('addNumber', 'Add a number', 'one digit on a random word')}
                <div className="gp-sep">
                  <b>Separator</b>
                  <div className="gp-seg">
                    {SEPARATORS.map(([s, l]) => (
                      <button key={l} type="button" data-h40="skip" className={o.separator === s ? 'is-on' : ''} onClick={() => setO(p => ({ ...p, separator: s }))}>{l}</button>
                    ))}
                  </div>
                </div>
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
            </div>
        </MasterPopupCard>
        </div>
    </CvPopup>
  );
}
