import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../../contexts/AuthContext';
import { Shimmer } from '../../../components/ui/Shimmer';
import type { Loose } from '../cvApi';
import {
  MasterBanner, MasterGroupCard, MasterGroupChip, MasterListEmptyAction, MasterPopupSearch, MasterSegment, MasterMiniLabel, MasterPopupEmpty, MkPill,
  type MkTone,
} from '../../../components/master-kit';
import { errMsg, initials, Svg } from '../shared';
import { TV_DUMMY, tvData } from './tvData';
import {
  buildBranch, buildHierarchy, deptIcon, levelsOf, LV_ORDER, LV_SHORT, ownBranch, seesEveryone, toCounts, TV_IC,
  type Hierarchy, type LevelCounts, type TreeNode,
} from './tvShared';

/**
 * Team Vault · left pane "Team Details": the department cards (with the
 * admin card on top) and, once one is opened, its hero, level counts and the
 * expandable team hierarchy. Picking a person narrows the credential list.
 *
 * The client admin and branch users see the whole organisation. Anyone else
 * sees only themselves and the people reporting to them, down the chain: the
 * cards, counts and tree are cut to that branch here, on the screen.
 */

const LV_TONE: Record<string, MkTone> = { admin: 'aqua', hod: 'teal', tl: 'sky', exec: 'cyan', emp: 'green', intern: 'grey' };

export interface OpenDept { key: 'admin' | number; name: string }

function Dist({ cnt, cls = 'tvx-dist' }: { cnt: LevelCounts; cls?: string }) {
  return (
    <div className={cls}>
      {LV_ORDER.filter(l => cnt[l]).map(l => (
        <i key={l} className={`tvx-lv--${l}`} style={{ flex: cnt[l] }} title={`${LV_SHORT[l]}: ${cnt[l]}`} />
      ))}
    </div>
  );
}

function Node({ x, open, sel, onTog, onSel }: {
  x: TreeNode; open: Record<string, boolean>; sel: string | null;
  onTog: (id: string) => void; onSel: (x: TreeNode) => void;
}) {
  const has = x.kids.length > 0;
  const isOpen = open[x.id] !== false;
  return (
    <div className={`tvx-n${isOpen ? ' is-open' : ''}`}>
      <div className={`tvx-card tvx-lv--${x.lv}${sel === x.id ? ' is-sel' : ''}`} onClick={() => onSel(x)} title={`${x.name} — ${x.desig}`}>
        <span className="tvx-av">{x.initials}</span>
        <span className="tvx-tx"><b>{x.name}</b><small><em>{LV_SHORT[x.lv]}</em>{x.desig}</small></span>
        {has && (
          <span className="tvx-rep" title={`${isOpen ? 'Hide' : 'Show'} ${x.kids.length} direct report${x.kids.length > 1 ? 's' : ''}`}
            onClick={e => { e.stopPropagation(); onTog(x.id); }}>
            {x.kids.length}<Svg d={TV_IC.chevDown} size={11} sw={2.8} />
          </span>
        )}
      </div>
      {/* Closed branches are hidden by CSS anyway; not rendering them keeps a large organisation light. */}
      {has && isOpen && (
        <div className="tvx-kids">
          {x.kids.map(k => <Node key={k.id} x={k} open={open} sel={sel} onTog={onTog} onSel={onSel} />)}
        </div>
      )}
    </div>
  );
}

export default function TeamDetails({ dept, onOpenDept, selected, onSelect }: {
  dept: OpenDept | null;
  onOpenDept: (d: OpenDept | null) => void;
  selected: TreeNode | null;
  onSelect: (n: TreeNode | null) => void;
}) {
  const [list, setList] = useState<Loose | null>(null);
  const [listErr, setListErr] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [tree, setTree] = useState<Hierarchy | null>(null);
  const [stats, setStats] = useState<Loose | null>(null);
  const [treeErr, setTreeErr] = useState<string | null>(null);
  const [treeLoading, setTreeLoading] = useState(false);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [exp, setExp] = useState<'exp' | 'col'>('exp');
  const bdRef = useRef<HTMLDivElement | null>(null);
  const { user } = useAuth();
  const scoped = !TV_DUMMY && !seesEveryone(user?.user_type);
  /** Scoped viewers: themselves and everyone under them, from the organisation. */
  const [branch, setBranch] = useState<Loose[] | null>(null);

  const loadList = () => {
    setListErr(null);
    // The viewer and everyone under them, across every department they manage — not just their own.
    const own = scoped && user ? tvData.organisation().then(d => {
      setBranch(ownBranch(d.members ?? [], Number(user.id)));
    }) : Promise.resolve();
    Promise.all([tvData.departments(), own]).then(([l]) => setList(l)).catch(e => setListErr(errMsg(e)));
  };
  // The viewer is fixed for the page's life.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(loadList, []);

  // A branch user is their branch's admin: the card and the tree's top show them, not the client admin.
  const branchAdmin = !TV_DUMMY && user?.user_type === 'branch_user';
  const admins: Loose[] = branchAdmin ? [{ id: user?.id, name: user?.name }] : list?.admin?.admins ?? [];
  const adminName = admins[0]?.name || 'Vault Administrator';
  // A scoped manager sits at the top of their own branch, like the admin does over the org.
  const selfName = user?.name || 'You';
  const scopedDeptCount = useMemo(() => new Set((branch ?? []).map(m => m.department?.id).filter(Boolean)).size, [branch]);
  const departments: Loose[] = useMemo(() => {
    const all: Loose[] = list?.departments ?? [];
    if (!scoped) return all;
    return all.flatMap(d => {
      const mine = (branch ?? []).filter(m => m.department?.id === d.id);
      return mine.length ? [{ ...d, members: mine.length, levels: levelsOf(mine) }] : [];
    });
  }, [list, branch, scoped]);
  const meEmployeeId: number | null = scoped ? (branch?.[0]?.employee_id ?? null) : null;

  useEffect(() => {
    if (!dept) { setTree(null); setStats(null); setTreeErr(null); return; }
    if (scoped) {
      // 'admin' = the viewer's whole branch across departments; a department = that department's slice, with themselves on top.
      const mine = dept.key === 'admin'
        ? (branch ?? [])
        : (branch ?? []).filter(m => m.employee_id === meEmployeeId || m.department?.id === dept.key);
      const h = meEmployeeId ? buildBranch(mine, meEmployeeId) : null;
      setTree(h); setStats(null); setTreeErr(null);
      if (dept.key === 'admin' && h) {
        // The whole-team view opens with each direct report folded, like the admin's organisation view.
        const o: Record<string, boolean> = {};
        h.root.kids.forEach(k => { o[k.id] = false; });
        setOpen(o); setExp('col');
      } else { setOpen({}); setExp('exp'); }
      return;
    }
    let on = true;
    setTreeLoading(true); setTreeErr(null); setTree(null);
    const req = dept.key === 'admin' ? tvData.organisation() : tvData.department(dept.key);
    req.then(d => {
      if (!on) return;
      const h = buildHierarchy(d.members ?? [], {
        name: adminName,
        desig: dept.key === 'admin' ? 'Vault Administrator · All departments' : 'Vault Administrator',
      });
      setTree(h); setStats(d.stats ?? null);
      // The organisation opens with every HOD folded, as the prototype's "View all" did.
      if (dept.key === 'admin') {
        const o: Record<string, boolean> = {};
        h.root.kids.forEach(k => { o[k.id] = false; });
        setOpen(o); setExp('col');
      } else { setOpen({}); setExp('exp'); }
    }).catch(e => { if (on) setTreeErr(errMsg(e)); }).finally(() => { if (on) setTreeLoading(false); });
    return () => { on = false; };
  // adminName only labels the root; re-fetching when it arrives is not needed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dept?.key]);

  useEffect(() => { if (bdRef.current) bdRef.current.scrollTop = 0; }, [dept?.key]);

  const filtered = useMemo(() => {
    const t = q.trim().toLowerCase();
    return departments.filter(d => !t || String(d.name ?? '').toLowerCase().includes(t) || String(d.hod?.name ?? '').toLowerCase().includes(t));
  }, [departments, q]);

  const tog = (id: string) => setOpen(o => ({ ...o, [id]: o[id] === false }));
  const expandAll = (on: boolean) => {
    setExp(on ? 'exp' : 'col');
    if (on || !tree) { setOpen({}); return; }
    const o: Record<string, boolean> = {};
    tree.all.forEach(m => { if (m.lv !== 'admin' && m.kids.length) o[m.id] = false; });
    setOpen(o);
  };

  /* ── Department list ── */
  const renderList = () => {
    if (listErr) {
      return (
        <MasterPopupEmpty title={listErr}><MasterListEmptyAction onClick={loadList}>Try again</MasterListEmptyAction></MasterPopupEmpty>
      );
    }
    if (!list) {
      return (
        <div className="cv-pop">{[0, 1, 2, 3].map(i => <Shimmer key={i} height={88} radius={16} />)}</div>
      );
    }
    const t = q.trim().toLowerCase();
    const showAdm = !scoped && (!t || 'admin administrator'.includes(t) || adminName.toLowerCase().includes(t));
    const showSelf = scoped && (branch?.length ?? 0) > 0 && (!t || 'you my team your'.includes(t) || selfName.toLowerCase().includes(t));
    const adm = list.admin ?? {};
    const memberCount = Number(scoped ? branch?.length ?? 0 : adm.members ?? 0);
    if (scoped && !branch?.length) {
      return <MasterPopupEmpty>You are not in the team hierarchy yet. Your department and reporting manager come from HR.</MasterPopupEmpty>;
    }
    return (
      <>
        <div className="d-flex align-items-center justify-content-between gap-2 px-1">
          <MasterMiniLabel>{filtered.length} {filtered.length === 1 ? 'Department' : 'Departments'}</MasterMiniLabel>
          <MasterMiniLabel>{memberCount} {memberCount === 1 ? 'Member' : 'Members'}</MasterMiniLabel>
        </div>
        <div className="cv-pop">
          {showSelf && (
            <MasterGroupCard hero icon={initials(selfName)} eyebrow="You" title={selfName} sub="Your team · everyone reporting to you" count={branch?.length ?? 0} countLabel="Members" go="View all"
              foot={<MasterGroupChip icon={<Svg d={TV_IC.grid} size={11} sw={2.4} />}>{scopedDeptCount} Departments</MasterGroupChip>}
              onClick={() => onOpenDept({ key: 'admin', name: selfName })} />
          )}
          {showAdm && (
            <MasterGroupCard hero icon={initials(adminName)} badge={<Svg d={TV_IC.shield} size={9} sw={2.6} />} eyebrow="Admin" title={adminName} sub={`Vault Administrator${admins.length > 1 ? ` · +${admins.length - 1} more` : ''}`}
              count={adm.members ?? 0} countLabel="Members" go="View all"
              foot={<>
                <MasterGroupChip icon={<Svg d={TV_IC.grid} size={11} sw={2.4} />}>{adm.departments ?? 0} Departments</MasterGroupChip>
                <MasterGroupChip icon={<Svg d={TV_IC.people} size={11} sw={2.4} />}>{adm.hods ?? 0} HODs</MasterGroupChip>
              </>}
              onClick={() => onOpenDept({ key: 'admin', name: 'Administration' })} />
          )}
          {filtered.length ? filtered.map(d => (
            <MasterGroupCard key={d.id} icon={<Svg d={deptIcon(d.name)} size={17} sw={2.1} />} title={d.name} count={d.members ?? 0} countLabel="Members" go="View team"
              sub={d.hod?.name && (!scoped || (d.hod.id != null && branch?.some(m => Number(m.user_id) === Number(d.hod.id))))
                ? `${d.hod.name} · HOD`
                : scoped ? 'Your team' : 'No HOD assigned'}
              foot={<Dist cnt={toCounts(d.levels)} />} onClick={() => onOpenDept({ key: d.id, name: d.name })} />
          )) : (!showAdm && <MasterPopupEmpty>No department matches “{q}”</MasterPopupEmpty>)}
          {!t && !departments.length && <MasterPopupEmpty>No departments with active members yet. Departments come from HR.</MasterPopupEmpty>}
        </div>
      </>
    );
  };

  /* ── One department / the organisation ── */
  const renderDept = (d: OpenDept) => {
    const isAdm = d.key === 'admin';
    // Until the tree arrives, the department card's own counts stand in, so the hero never shows a placeholder dot.
    const listDept: Loose | undefined = isAdm ? undefined : departments.find(x => x.id === d.key);
    const cnt: LevelCounts = tree?.cnt ?? (listDept ? toCounts(listDept.levels) : {});
    const lvls = LV_ORDER.filter(l => cnt[l]);
    const totalMembers = tree?.total ?? (isAdm ? (scoped ? (branch?.length ?? 0) : (list?.admin?.members ?? 0)) : (listDept?.members ?? 0));
    const levelCount = lvls.length;
    return (
      <>
        <MasterBanner compact icon={<Svg d={isAdm ? TV_IC.shield : deptIcon(d.name)} size={20} sw={2.1} />} label={isAdm ? 'Organisation' : 'Department'} title={d.name}
          onBack={() => onOpenDept(null)} backLabel="All departments"
          stats={isAdm ? [
            { value: totalMembers, label: 'Members' },
            { value: scoped ? scopedDeptCount : (stats?.departments ?? list?.admin?.departments ?? 0), label: 'Departments' },
            { value: scoped ? (tree?.cnt?.hod ?? 0) : (list?.admin?.hods ?? stats?.hods ?? 0), label: 'HODs' },
          ] : [
            { value: totalMembers, label: 'Members' },
            { value: levelCount, label: 'Levels' },
            { value: stats?.teams ?? cnt.tl ?? 0, label: 'Teams' },
          ]}
          after={<Dist cnt={cnt} cls="tvx-dist tvx-dist--hero" />} />
        <div className="d-flex flex-wrap gap-2">{lvls.map(l => <MkPill key={l} dot tone={LV_TONE[l]}>{cnt[l]} {LV_SHORT[l]}</MkPill>)}</div>
        <div className="d-flex align-items-center justify-content-between gap-2">
          <MasterMiniLabel><Svg d={TV_IC.tree} size={14} sw={2.2} />Team Hierarchy</MasterMiniLabel>
          <MasterSegment ariaLabel="Team hierarchy" value={exp === 'col' ? 'col' : 'all'} onChange={k => expandAll(k === 'all')} options={[
            { value: 'all', label: 'Expand', icon: <Svg d={TV_IC.expand} size={12} sw={2.6} /> }, { value: 'col', label: 'Collapse', icon: <Svg d={TV_IC.collapse} size={12} sw={2.6} /> },
          ]} />
        </div>
        <div className="tvx-tree">
          {treeLoading ? (
            <div className="cv-pop">{[0, 1, 2, 3, 4].map(i => <Shimmer key={i} height={44} radius={12} />)}</div>
          ) : treeErr ? (
            <MasterPopupEmpty>{treeErr}</MasterPopupEmpty>
          ) : tree ? (
            <>
              <Node x={tree.root} open={open} sel={selected?.id ?? null} onTog={tog} onSel={x => onSelect(selected?.id === x.id ? null : x)} />
              {!tree.root.kids.length && <MasterPopupEmpty>{scoped ? 'Nobody reports to you in this department yet.' : 'No active members in this department yet.'}</MasterPopupEmpty>}
            </>
          ) : null}
        </div>
      </>
    );
  };

  return (
    <div className="tv-pane__bd tvo-bd" ref={bdRef}>
      {dept ? renderDept(dept) : (
        <>
          <div onKeyDown={e => { if (e.key === 'Escape' && q) setQ(''); }}>
            <MasterPopupSearch block value={q} onChange={setQ} placeholder="Search department or HOD..." />
          </div>
          {renderList()}
        </>
      )}
    </div>
  );
}