import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Meta, TypeDef } from '../cvApi';
import { Svg, cap } from '../shared';
import { typeColor } from './formHelpers';
import { Shimmer } from '../../../components/ui/Shimmer';

const gid = (g: string) => 'crdG_' + g.replace(/[^a-z]/gi, '');

function Tile({ t, group, onPick, critical }: { t: TypeDef; group: string; onPick: (k: string) => void; critical: boolean }) {
  const n = t.fields.length;
  return (
    <button type="button" data-h40="skip" className="crd-tile crd-tile--c" title={t.fields.map(f => f.label).join(' · ')}
      onClick={() => onPick(t.key)} style={{ '--tc': typeColor(t.key) } as CSSProperties} aria-label={`${t.label} — ${group}`}>
      <span className="crd-tile__ico"><Svg icon={t.icon} size={18} /></span>
      <span className="crd-tile__b">
        <span className="crd-tile__row">
          <span className="crd-tile__l">{t.label}</span>
          {t.is_new && <span className="crd-tile__new">New</span>}
        </span>
        <span className="crd-tile__d">{t.description}</span>
        <span className="crd-tile__meta">
          <span className={`crd-tile__risk crd-tile__risk--${t.risk}`}><i />{cap(t.risk)} risk</span>
          <span className="crd-tile__n">{n} field{n === 1 ? '' : 's'}</span>
        </span>
      </span>
      <span className="crd-tile__go"><Svg d='<path d="M5 12h14M13 6l6 6-6 6"/>' size={13} sw={2.6} /></span>
    </button>
  );
}

/* Stand-ins while the credential types load: the same sidebar rows and
   section cards the picker draws, so the popup opens at once in its final
   shape and only the content fills in. Counts follow the real catalogue
   roughly (5 / 4 / 7 / 5 / 4) so the swap doesn't jump. */
const SHIM_GROUPS = [5, 4, 7, 5, 4];

function ShimNav() {
  return (
    <>
      {[0, ...SHIM_GROUPS].map((_, i) => (
        <div key={i} className="crd-nav__b crd-shim" aria-hidden>
          <Shimmer width={28} height={28} radius={9} />
          <Shimmer width={i ? 96 + (i * 23) % 40 : 70} height={11} />
          <span style={{ marginLeft: 'auto' }}><Shimmer width={24} height={18} radius={9} /></span>
        </div>
      ))}
    </>
  );
}

function ShimSections() {
  return (
    <>
      {SHIM_GROUPS.slice(0, 3).map((n, s) => (
        <section key={s} className="mapsup-section" aria-hidden>
          <div className="mapsup-seccard">
            <div className="mapsup-sechead">
              <Shimmer width={30} height={30} radius={10} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <Shimmer width={130 + (s % 2) * 30} height={12} />
                <Shimmer width={220 + (s % 3) * 40} height={9} />
              </div>
            </div>
            <div className="crd-tiles">
              {Array.from({ length: n }, (_, i) => (
                <div key={i} className="crd-tile crd-tile--c crd-shim">
                  <Shimmer width={38} height={38} radius={12} />
                  <span style={{ display: 'flex', flexDirection: 'column', gap: 7, flex: 1, minWidth: 0 }}>
                    <Shimmer width={`${55 + ((s * 5 + i) * 13) % 30}%`} height={12} />
                    <Shimmer width="85%" height={9} />
                    <span style={{ display: 'flex', gap: 6 }}><Shimmer width={74} height={16} radius={8} /><Shimmer width={40} height={9} /></span>
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      ))}
    </>
  );
}

export default function TypePicker({ meta, critical = false, onPick, onClose }: { meta: Meta | null; critical?: boolean; onPick: (k: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [nav, setNav] = useState('all');
  const body = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  // No meta yet → the popup is already open in its final shape, with shimmer
  // in the sidebar and the tiles until the types arrive.
  const loading = !meta;

  const groups = useMemo(() => {
    if (!meta) return [];
    const byKey = new Map(meta.types.map(t => [t.key, t]));
    return meta.groups.map(g => ({ ...g, items: g.types.map(k => byKey.get(k)).filter((t): t is TypeDef => !!t) }));
  }, [meta]);
  const total = groups.reduce((s, g) => s + g.items.length, 0);

  const term = q.toLowerCase().trim();
  const hay = (t: TypeDef, g: string) => `${t.label} ${g} ${t.description} ${t.fields.map(f => f.label).join(' ')}`.toLowerCase();
  const shown = groups.map(g => ({ ...g, hits: g.items.filter(t => !term || hay(t, g.name).includes(term)) }));
  const any = shown.some(g => g.hits.length > 0);

  useEffect(() => {
    const t = setTimeout(() => search.current?.focus(), 30);
    const k = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement !== search.current) { e.preventDefault(); search.current?.focus(); }
    };
    document.addEventListener('keydown', k);
    return () => { clearTimeout(t); document.removeEventListener('keydown', k); };
  }, []);

  /* A click jumps the highlight straight to its category. The smooth scroll it
     starts fires onScroll all the way down, and the spy used to re-highlight
     every section it passed — so the pill stepped All → 1 → 2 → 3 → 4. While a
     click-driven scroll is running the spy stands down; it is released once
     the scrolling has been idle for a moment (each scroll event pushes the
     release back), so the next scroll by the user is tracked as before. */
  const jumping = useRef(false);
  const jumpTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const holdSpy = () => {
    clearTimeout(jumpTimer.current);
    jumpTimer.current = setTimeout(() => { jumping.current = false; }, 150);
  };
  /* .is-scrolling switches the tiles' hover off while the list moves (see
     credvault.css). Set straight on the node, not through state, so a scroll
     doesn't re-render the picker on every frame. */
  const scrollTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const markScrolling = (b: HTMLDivElement) => {
    b.classList.add('is-scrolling');
    clearTimeout(scrollTimer.current);
    scrollTimer.current = setTimeout(() => b.classList.remove('is-scrolling'), 120);
  };
  useEffect(() => () => { clearTimeout(jumpTimer.current); clearTimeout(scrollTimer.current); }, []);

  const go = (id: string) => {
    const b = body.current;
    if (!b) return;
    jumping.current = true;
    holdSpy();
    if (id === 'all') b.scrollTo({ top: 0, behavior: 'smooth' });
    else {
      const el = b.querySelector<HTMLElement>(`#${id}`);
      if (el) b.scrollTo({ top: el.offsetTop - b.offsetTop - 6, behavior: 'smooth' });
    }
    setNav(id);
  };

  const spy = () => {
    const b = body.current;
    if (!b) return;
    markScrolling(b);
    if (jumping.current) { holdSpy(); return; }
    if (b.scrollTop < 8) { setNav('all'); return; }
    const vis = Array.from(b.querySelectorAll<HTMLElement>('.mapsup-section:not([hidden])'));
    let cur: string | null = null;
    vis.forEach(g => { if (g.offsetTop - b.offsetTop - 40 <= b.scrollTop) cur = g.id; });
    if (b.scrollTop + b.clientHeight >= b.scrollHeight - 4 && vis.length) cur = vis[vis.length - 1].id;
    if (cur) setNav(cur);
  };

  return (
    <div className="mapsup-overlay">
      <div className={`mapsup-box crd-box crd-pickbox${critical ? ' crd-pickbox--cv' : ''}`} role="dialog" aria-modal="true" aria-label="What would you like to add?">
        <div className="mapsup-header">
          <div className="mapsup-hrow">
            <div className="mapsup-title-wrap">
              <div className="mapsup-hicon crd-hicon" style={{ '--tc': '#0891b2' } as CSSProperties}><Svg icon="plus" size={20} sw={2.6} /></div>
              <div className="mapsup-title-block">
                <h3 className="mapsup-title">What would you like to add?</h3>
                <p className="mapsup-sub">Choose a credential type — every type is stored under one policy engine and audit trail</p>
              </div>
            </div>
            <div className="crd-hbtns">
              <div className="crd-search">
                <Svg icon="search" size={16} />
                <input ref={search} type="text" value={q} onChange={e => setQ(e.target.value)}
                  placeholder="Search type — e.g. card, server, Aadhaar, Wi-Fi…" autoComplete="off" aria-label="Search credential types" />
                {q ? (
                  <button type="button" data-h40="skip" className="crd-search__clear" aria-label="Clear search"
                    onClick={() => { setQ(''); search.current?.focus(); }}>
                    <Svg icon="x" size={12} sw={2.6} />
                  </button>
                ) : null}
              </div>
              <button type="button" className="mapsup-close" onClick={onClose} aria-label="Close"><Svg icon="x" size={13} sw={2.8} /></button>
            </div>
          </div>
        </div>
        <div className="crd-pick">
          <aside className="crd-nav">
            <div className="crd-nav__h">Categories</div>
            <div className="crd-nav__list">
              {loading ? <ShimNav /> : <>
              <button type="button" data-h40="skip" className={`crd-nav__b${nav === 'all' ? ' is-on' : ''}`} onClick={() => go('all')}>
                <span className="crd-nav__i"><Svg d='<path d="M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z"/>' size={14} /></span>
                <span className="crd-nav__t">All types</span>
                <span className="crd-nav__c">{term ? shown.reduce((s, g) => s + g.hits.length, 0) : total}</span>
              </button>
              {shown.map(g => (
                <button key={g.name} type="button" data-h40="skip"
                  className={`crd-nav__b${nav === gid(g.name) ? ' is-on' : ''}${g.hits.length ? '' : ' is-dim'}`} onClick={() => go(gid(g.name))}>
                  <span className="crd-nav__i"><Svg icon={g.icon || 'folder'} size={14} /></span>
                  <span className="crd-nav__t">{g.name}</span>
                  <span className="crd-nav__c">{g.hits.length}</span>
                </button>
              ))}
              </>}
            </div>
            <div className="crd-nav__tip">
              <Svg icon="lock" size={14} />
              <div><b>Zero-knowledge vault</b><span>Secrets are encrypted before they are saved and every view is audit-logged.</span></div>
            </div>
          </aside>
          <div className="crd-pickbody" ref={body} onScroll={spy} aria-busy={loading || undefined}>
            {loading && <ShimSections />}
            {shown.map(g => (
              <section key={g.name} className="mapsup-section" id={gid(g.name)} hidden={!g.hits.length}>
                <div className="mapsup-seccard">
                  <div className="mapsup-sechead">
                    <span className="mapsup-sechead__ico"><Svg icon={g.icon || 'folder'} size={14} /></span>
                    <div className="mapsup-sechead__txt"><span className="mapsup-sechead__title">{g.name}</span><span className="mapsup-sechead__sub">{g.description}</span></div>
                    <span className="mapsup-sechead__line" />
                    <span className="crd-opt">{term ? `${g.hits.length} of ${g.items.length}` : g.items.length} type{g.items.length === 1 ? '' : 's'}</span>
                  </div>
                  <div className="crd-tiles">
                    {g.hits.map(t => <Tile key={t.key} t={t} group={g.name} onPick={onPick} critical={critical} />)}
                  </div>
                </div>
              </section>
            ))}
            <div className="crd-none" hidden={any || loading}>
              <Svg icon="search" size={22} />
              <b>No credential type matches</b>
              <span>Try a different word — e.g. “key”, “bank” or “id”.</span>
            </div>
          </div>
        </div>
        <div className="mapsup-footer">
          <div className="mapsup-footer__info">
            <Svg d='<path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM12 16v-4M12 8h.01"/>' size={13} /> Pick a type to open its form — only the fields that type needs are shown
          </div>
          <div className="mapsup-footer__actions">
            <button type="button" data-h40="skip" className="mapsup-footer__btn mapsup-footer__btn--ghost" onClick={onClose}><Svg icon="x" size={13} sw={2.6} />Cancel</button>
          </div>
        </div>
      </div>
    </div>
  );
}
