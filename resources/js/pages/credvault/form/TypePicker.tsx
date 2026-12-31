import { useEffect, useMemo, useRef, useState } from 'react';
import type { Meta, TypeDef } from '../cvApi';
import {
  MasterIcon, MasterPopupButton, MasterPopupCard, MasterPopupCount, MasterPopupEmpty, MasterPopupNote, MasterPopupSearch, MasterSideNav, MasterTypeTile,
  MasterTypeTiles,
} from '../../../components/master-kit';
import { CvPopup, RiskFlag, Svg, cap } from '../shared';
import { Shimmer } from '../../../components/ui/Shimmer';

const gid = (g: string) => 'crdG_' + g.replace(/[^a-z]/gi, '');

/* Stand-ins while the credential types load: the same section cards the picker draws. */
const SHIM_GROUPS = [5, 4, 7];

function ShimSections() {
  return (
    <>
      {SHIM_GROUPS.map((n, s) => (
        <MasterPopupCard key={s} icon={<Svg icon="folder" />} title={<Shimmer width={130 + (s % 2) * 30} height={12} />} sub={<Shimmer width={220 + s * 40} height={9} />}>
          <MasterTypeTiles>
            {Array.from({ length: n }, (_, i) => (
              <MasterTypeTile key={i} icon={null} title={<Shimmer width={90 + ((s * 5 + i) * 13) % 40} height={12} />} desc={<Shimmer width="85%" height={9} />} meta={<Shimmer width={74} height={14} radius={8} />} />
            ))}
          </MasterTypeTiles>
        </MasterPopupCard>
      ))}
    </>
  );
}

export default function TypePicker({ meta, onPick, onClose }: { meta: Meta | null; onPick: (k: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [nav, setNav] = useState('all');
  const body = useRef<HTMLDivElement>(null);
  const pick = useRef<HTMLDivElement>(null);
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
    const box = () => pick.current?.closest('.mk-pop')?.querySelector<HTMLInputElement>('.mk-pop-search input');
    const t = setTimeout(() => box()?.focus(), 30);
    const k = (e: KeyboardEvent) => {
      if (e.key === '/' && document.activeElement !== box()) { e.preventDefault(); box()?.focus(); }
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
      if (el) b.scrollTo({ top: el.offsetTop, behavior: 'smooth' });
    }
    setNav(id);
  };

  const spy = () => {
    const b = body.current;
    if (!b) return;
    markScrolling(b);
    if (jumping.current) { holdSpy(); return; }
    if (b.scrollTop < 8) { setNav('all'); return; }
    const vis = Array.from(b.querySelectorAll<HTMLElement>('section:not([hidden])'));
    let cur: string | null = null;
    vis.forEach(g => { if (g.offsetTop - b.offsetTop - 40 <= b.scrollTop) cur = g.id; });
    if (b.scrollTop + b.clientHeight >= b.scrollHeight - 4 && vis.length) cur = vis[vis.length - 1].id;
    if (cur) setNav(cur);
  };

  return (
    <CvPopup size="form" width={1240} icon="plus" title="What would you like to add?" onClose={onClose}
      sub="Choose a credential type — every type is stored under one policy engine and audit trail"
      headerActions={<MasterPopupSearch value={q} onChange={setQ} placeholder="Search type — e.g. card, server, Aadhaar, Wi-Fi…" shortcut="/" />}
      footerStart={<MasterPopupNote icon={MasterIcon.info(13)}>Pick a type to open its form — only the fields that type needs are shown</MasterPopupNote>}
      footer={<MasterPopupButton onClick={onClose}>Cancel</MasterPopupButton>}>
      <div className="crd-pick" ref={pick}>
        <MasterSideNav title="Categories" active={nav} onSelect={go}
          items={loading ? null : [
            { key: 'all', label: 'All types', icon: MasterIcon.grid(14), count: term ? shown.reduce((s, g) => s + g.hits.length, 0) : total },
            ...shown.map(g => ({ key: gid(g.name), label: g.name, icon: <Svg icon={g.icon || 'folder'} size={14} />, count: g.hits.length, dim: !g.hits.length })),
          ]}
          tip={<><Svg icon="lock" size={14} /><div><b>Zero-knowledge vault</b>Secrets are encrypted before they are saved and every view is audit-logged.</div></>} />
        <div className="crd-pickbody mk-scrollbar" ref={body} onScroll={spy} aria-busy={loading || undefined}>
          {loading && <ShimSections />}
          {shown.map(g => (
            <section key={g.name} id={gid(g.name)} hidden={!g.hits.length}>
              <MasterPopupCard icon={<Svg icon={g.icon || 'folder'} />} title={g.name} sub={g.description} subInline
                actions={<MasterPopupCount>{term ? `${g.hits.length} of ${g.items.length}` : g.items.length} type{g.items.length === 1 ? '' : 's'}</MasterPopupCount>}>
                <MasterTypeTiles>
                  {g.hits.map(t => (
                    <MasterTypeTile key={t.key} icon={<Svg icon={t.icon} size={18} />} title={t.label} desc={t.description} badge={t.is_new ? 'New' : undefined}
                      tooltip={t.fields.map(f => f.label).join(' · ')} ariaLabel={`${t.label} — ${g.name}`} onClick={() => onPick(t.key)}
                      meta={<><RiskFlag risk={t.risk} label={`${cap(t.risk)} risk`} />{t.fields.length} field{t.fields.length === 1 ? '' : 's'}</>} />
                  ))}
                </MasterTypeTiles>
              </MasterPopupCard>
            </section>
          ))}
          {!any && !loading && <MasterPopupEmpty icon={<Svg icon="search" size={22} />} title="No credential type matches">Try a different word — e.g. “key”, “bank” or “id”.</MasterPopupEmpty>}
        </div>
      </div>
    </CvPopup>
  );
}
