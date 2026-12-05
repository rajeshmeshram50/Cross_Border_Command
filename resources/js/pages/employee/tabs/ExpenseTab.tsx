import { useEffect, useState } from 'react';
import { Card, Col, Row, Dropdown, DropdownToggle, DropdownMenu, DropdownItem } from 'reactstrap';
import ExpenseClaimsTable from '../../../components/ExpenseClaimsTable';
import ExpenseSettlementModal from '../../../components/ExpenseSettlementModal';
import AdvanceRequestsTable from '../../../components/AdvanceRequestsTable';
import WorklistPager from '../../../components/ui/WorklistPager';
import DraftListView from './DraftListView';
import { useToast } from '../../../contexts/ToastContext';
import { useEmployeeProfile } from '../EmployeeProfileContext';
import { ShimmerStatCards, ShimmerTable } from '../../../components/ui/Shimmer';
import { draftFilesKey, deleteDraftFiles } from '../../../utils/draftFileStore';
import SearchClear from '../../../components/ui/SearchClear';

type ExpenseFilter = 'all' | 'approved' | 'rejected' | 'pending' | 'draft';

export default function ExpenseTab() {
  const toast = useToast();
  const {
    employee, employeeId, initials, accent, authUser, isOwnProfile, canRaiseHrRequest,
    expenseModuleTab, setExpenseModuleTab, expenseSubTab, setExpenseSubTab,
    advanceSubTab, setAdvanceSubTab,
    advUsedForTab, setAdvUsedForTab, advUsedForCounts,
    expenseFilter, setExpenseFilter,
    expenseSearch, setExpenseSearch,
    expenseCounts, advanceCounts, totalClaimed,
    activeClaimsSource, filteredExpenses, filteredAdvances, activeAdvancesSource,
    apiClaims, teamClaims, apiAdvances, teamAdvances,
    loadingClaims, loadingAdvances, refreshClaims, refreshAdvances,
    actOnClaim, actOnAdvance, claimCategories, expenseDrafts, advanceDrafts,
    claimDraftKey, advanceDraftKey,
    setClaimOpen, setClaimMode, setEditingDraftId, setResumeFromDraft,
    openReimbursement,
    exportOpen, setExportOpen, runProfileExport, readSavedDrafts,
  } = useEmployeeProfile();

  /* Drafts with nothing in them falls through to the claims table, so an empty
     Drafts tab looks like an empty Pending tab — header, row area, footer —
     instead of a bare box. DraftListView is for drafts that exist; its cards
     are a different shape from a table and need no header. */
  const hasSavedDrafts = (expenseModuleTab === 'advance' ? advanceDrafts : expenseDrafts).length > 0;

  // Client-side pagination — same WorklistPager (Showing X–Y of Z + rows-per-page
  // + ‹ ›) the Clients / Branches lists use. Only one module's table is mounted at
  // a time, so a single page index serves both; it resets whenever the visible set
  // changes (module, My/Team, status filter, search) so we never land past the end.
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  // Claim whose read-only payment history is open (owner/manager viewing).
  const [viewClaimId, setViewClaimId] = useState<number | null>(null);
  // Claim open in the "Review & Approve" popup (reporting-manager stage).
  const [reviewClaimId, setReviewClaimId] = useState<number | null>(null);
  // Advance equivalents — same modal, driven off the advance endpoints.
  const [viewAdvId, setViewAdvId] = useState<number | null>(null);
  const [reviewAdvId, setReviewAdvId] = useState<number | null>(null);
  // When the advance detail modal is opened via "Settle Payment", the embedded
  // Settlement section becomes an editable usage form for the owner.
  const [viewAdvSettle, setViewAdvSettle] = useState(false);
  useEffect(() => { setPage(1); }, [expenseModuleTab, expenseSubTab, advanceSubTab, advUsedForTab, expenseFilter, expenseSearch]);

  // The Export menu is absolutely positioned against its toggle, so a scroll
  // leaves it floating over the page detached from the button. Close it on any
  // scroll outside the menu itself (CBC #53).
  useEffect(() => {
    if (!exportOpen) return;
    const onScroll = (e: Event) => {
      const t = e.target as HTMLElement | null;
      if (t && typeof t.closest === 'function' && t.closest('.dropdown-menu')) return;
      setExportOpen(false);
    };
    window.addEventListener('scroll', onScroll, true);
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [exportOpen, setExportOpen]);

  const isAdvance   = expenseModuleTab === 'advance';
  const pagedTotal  = isAdvance ? filteredAdvances.length : filteredExpenses.length;
  const totalPages  = Math.max(1, Math.ceil(pagedTotal / pageSize));
  const safePage    = Math.min(page, totalPages);
  const pageStart   = (safePage - 1) * pageSize;
  const visibleAdvances = filteredAdvances.slice(pageStart, pageStart + pageSize);
  const visibleExpenses = filteredExpenses.slice(pageStart, pageStart + pageSize);

  /* QA #191 — skeleton while claims/advances load.
     The tab used to render its KPI band and an empty table immediately, so
     "nothing has arrived yet" and "you have no expenses" looked identical.
     Keyed to whichever list the active sub-tab is showing, so switching
     between Expense and Advance shows the skeleton for the one being
     fetched. Placed after every hook above. */
  if (isAdvance ? loadingAdvances : loadingClaims) {
    return (
      <div className="d-flex flex-column gap-3">
        <ShimmerStatCards count={4} />
        <ShimmerTable rows={6} cols={7} />
      </div>
    );
  }

  return (
      <>
        <div className="ep-tab-fill">
          {/* Expense Overview hero — same shape as Evidence Vault / Payroll Summary. */}
          <Card className="mb-3 border-0 ext-hero-card">
            <div className="ext-hero">
              <div className="ep-hero-blob" />
              <Row className="align-items-center g-2 ext-hero-row">
                <Col xs="auto">
                  <span className="d-inline-flex align-items-center justify-content-center rounded-3 ext-hero-icon-wrap">
                    <i className="ri-wallet-3-line ext-hero-icon" />
                  </span>
                </Col>
                <Col className="min-w-0">
                  <p className="mb-0 text-uppercase fw-semibold ext-hero-label">
                    {expenseModuleTab === 'advance' ? 'Advance Overview' : 'Expense Overview'}
                  </p>
                  <div className="text-white ext-hero-total">
                    {expenseModuleTab === 'advance' ? 'Total Requested' : 'Total Claimed'}:{' '}
                    <span className="ext-hero-amount">
                      ₹{(expenseModuleTab === 'advance'
                          // Total Requested = gross amount across ALL advances,
                          // matching the label and the main Expense page total.
                          // A pending ₹X advance must not read as ₹0; the
                          // approved/pending split shows in the sub-line below.
                          ? activeAdvancesSource
                              .reduce((s, a) => s + Number(a.amount || 0), 0)
                          : totalClaimed
                        ).toLocaleString('en-IN')}
                    </span>
                  </div>
                  <small className="ext-hero-sub">
                    {expenseModuleTab === 'advance'
                      ? `${advanceCounts.all} advances · ${advanceCounts.approved} approved · ${advanceCounts.pending} pending`
                      : `${expenseCounts.all} claims · ${expenseCounts.approved} approved · ${expenseCounts.pending} pending`}
                  </small>
                </Col>
                <Col xs="12" lg="auto">
                  <div className="d-flex gap-1 flex-wrap justify-content-lg-end">
                    {(() => {
                      const c = expenseModuleTab === 'advance' ? advanceCounts : expenseCounts;
                      return [
                        { key: 'all'      as const, label: 'Total',    value: c.all,      color: '#fff'    },
                        { key: 'approved' as ExpenseFilter, label: 'Approved', value: c.approved, color: '#86efac' },
                        { key: 'pending'  as ExpenseFilter, label: 'Pending',  value: c.pending,  color: '#fcd34d' },
                        { key: 'rejected' as ExpenseFilter, label: 'Rejected', value: c.rejected, color: '#fca5a5' },
                      ];
                    })().map(c => {
                      // Tiles double as filter toggles — clicking "Approved"
                      // narrows the table to approved rows; clicking the
                      // already-active tile (or Total) restores All.
                      const on = expenseFilter === c.key;
                      return (
                        <button
                          key={c.label}
                          type="button"
                          onClick={() => setExpenseFilter(on && c.key !== 'all' ? 'all' : c.key)}
                          className="text-center border-0 ext-tile"
                          style={{
                            ['--ext-tile-bg' as any]: on ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.10)',
                            ['--ext-tile-outline' as any]: on ? '1px solid rgba(255,255,255,0.45)' : '1px solid rgba(255,255,255,0.18)',
                          }}
                        >
                          <p className="mb-0 text-uppercase fw-semibold ext-tile-label">{c.label}</p>
                          <div className="fw-bold lh-1 ext-tile-value" style={{ ['--ext-tile-color' as any]: c.color }}>{c.value}</div>
                        </button>
                      );
                    })}
                  </div>
                </Col>
              </Row>
            </div>
          </Card>

          {/* Module switcher — heading left, shared rail right, in the
              module's card shell. Same row Payroll Details uses. This was a
              full-width strap whose two buttons each painted their own
              gradient; the rail owns the selected state now. */}
          <div className="att-logs-card ext-headcard mb-3">
            <div className="att-logs-headbar px-3 py-2">
              <div className="d-flex align-items-center gap-3 min-w-0">
                <span className="att-logs-headbar-icon"><i className="ri-wallet-3-line" /></span>
                <div className="min-w-0">
                  <div className="att-logs-headbar-title">Expense Details</div>
                  <div className="att-logs-headbar-sub">Claims and advances raised by this employee</div>
                </div>
              </div>
              {/* Expense is the app's lighter violet, Advance the darker one —
                  the pair the strap was painting by hand, now carried by the
                  rail's own accent. */}
              <div
                className="dt-tabrail hr-dt flex-shrink-0"
                data-accent={expenseModuleTab === 'advance' ? 'violet' : 'violet'}
              >
                <div className="dt-tabs" role="tablist">
                  {[
                    { key: 'expense' as const, label: 'Expense Claims',   icon: 'ri-file-list-3-line' },
                    { key: 'advance' as const, label: 'Advance Requests', icon: 'ri-money-dollar-circle-line' },
                  ].map(t => {
                    const on = expenseModuleTab === t.key;
                    return (
                      <button
                        key={t.key}
                        type="button"
                        role="tab"
                        aria-selected={on}
                        onClick={() => setExpenseModuleTab(t.key)}
                        className={`dt-tab ${on ? 'on' : 'off'}`}
                      >
                        <i className={t.icon} />
                        {t.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Section card — header copy + counts swap based on the
              active module so the rest of the layout (search, Export,
              Raise New Claim, table) stays consistent. */}
          <div
            className="ep-section-card-flat ep-section-card mb-3 ext-section-card"
            style={{ ['--ext-section-border-top' as any]: expenseModuleTab === 'expense' ? '3px solid #a855f7' : '3px solid #6d28d9' }}
          >
            <div
              className="d-flex align-items-center justify-content-between gap-3 py-2 flex-wrap ext-section-header"
              style={{
                ['--ext-section-header-border' as any]: expenseModuleTab === 'expense'
                  ? '1px solid rgba(168,85,247,0.18)'
                  : '1px solid rgba(109,40,217,0.18)',
                ['--ext-section-header-bg' as any]: expenseModuleTab === 'expense'
                  ? 'linear-gradient(135deg, rgba(168,85,247,0.14) 0%, rgba(168,85,247,0.04) 60%, rgba(168,85,247,0.01) 100%)'
                  : 'linear-gradient(135deg, rgba(109,40,217,0.14) 0%, rgba(109,40,217,0.04) 60%, rgba(109,40,217,0.01) 100%)',
              }}
            >
              <div className="d-flex align-items-center gap-2">
                <span className="ep-section-icon ext-section-icon" style={{
                  ['--ext-section-icon-bg' as any]: expenseModuleTab === 'expense' ? 'rgba(168,85,247,0.18)' : 'rgba(109,40,217,0.18)',
                  ['--ext-section-icon-color' as any]: expenseModuleTab === 'expense' ? '#7c3aed' : '#6d28d9',
                }}>
                  <i className={expenseModuleTab === 'expense' ? 'ri-file-list-3-line' : 'ri-money-dollar-circle-line'} />
                </span>
                <div>
                  <h6 className="mb-0 fw-bold ext-section-title">
                    {expenseModuleTab === 'expense' ? 'Expense Claims' : 'Advance Requests'}
                  </h6>
                  <small className="text-muted ext-section-sub">
                    {expenseModuleTab === 'expense'
                      ? `${expenseCounts.all} total · ${expenseCounts.approved} approved · ${expenseCounts.pending} pending`
                      : `${apiAdvances.length} total · ${apiAdvances.filter(a => a.status === 'approved').length} approved · ${apiAdvances.filter(a => a.status === 'pending').length} pending`}
                  </small>
                </div>
              </div>
              <div className="d-flex align-items-center gap-2 flex-wrap">
                {/* My / Team sub-tabs — only render when the current user is
                    viewing their own profile AND has a team (i.e. is someone's
                    reporting manager). For everyone else the table behaves as
                    a single-list view (the user's own claims/advances). The
                    labels, counts and active-state mirror whichever module
                    (Expense Claims vs Advance Requests) is currently open.
                    Visible whenever the user is a manager in *either* module —
                    approved/rejected rows stay in teamClaims/teamAdvances
                    (backend returns every row where manager_id = current user
                    regardless of status), so this toggle keeps the historic
                    track visible after the manager has acted.
                    Lives in the header row so it reads as part of the section
                    controls instead of floating above the table; Search /
                    Export / Raise New Claim moved down to the filter row (see
                    below), the way the document-templates list puts its search
                    and primary action on the tab line. */}
                {isOwnProfile && (teamClaims.length > 0 || teamAdvances.length > 0) && (
                  <div className="dt-tabrail hr-dt flex-shrink-0" data-accent="violet">
                    {/* Scope tabs, on the same rail as the module and status
                        tabs — these were loose pills painting their own
                        selected state through inline custom properties. */}
                    <div className="dt-tabs" role="tablist">
                      {(expenseModuleTab === 'advance'
                        ? [
                            { key: 'mine' as const, label: 'My Advances',   icon: 'ri-user-line', count: apiAdvances.length },
                            { key: 'team' as const, label: 'Team Advances', icon: 'ri-team-line', count: teamAdvances.length },
                          ]
                        : [
                            { key: 'mine' as const, label: 'My Expenses',   icon: 'ri-user-line', count: apiClaims.length },
                            { key: 'team' as const, label: 'Team Expenses', icon: 'ri-team-line', count: teamClaims.length },
                          ]
                      ).map(t => {
                        const currentSub = expenseModuleTab === 'advance' ? advanceSubTab : expenseSubTab;
                        const on = currentSub === t.key;
                        return (
                          <button
                            key={t.key}
                            type="button"
                            role="tab"
                            aria-selected={on}
                            onClick={() => {
                              if (expenseModuleTab === 'advance') setAdvanceSubTab(t.key);
                              else                                setExpenseSubTab(t.key);
                            }}
                            className={`dt-tab ${on ? 'on' : 'off'}`}
                          >
                            <i className={t.icon} />
                            {t.label}
                            <span className="dt-tab-count">{t.count}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>
            <div className="pb-3 pt-2 ext-section-body">
              {/* Filter pills — active = solid filled with colored shadow for
                  strong visibility; inactive = subtle white with border. When
                  the Advance Requests module is active the same pills drive
                  filtering against `advanceCounts` instead of `expenseCounts`.
                  The Drafts pill is appended only when a saved-draft exists
                  in localStorage for the active module — clicking it swaps
                  the table area for a list of resumable drafts. */}
              {/* Toolbar. Advance Requests splits over two lines: the Used-For
                  pills own row 1 with the primary action opposite them, and the
                  status pills own row 2 with search + Export opposite. Cramming
                  seven pills, a search box and two buttons onto one line wrapped
                  badly and buried the filters. Expense Claims has no Used-For
                  pills, so it keeps the original single row. */}
              {expenseModuleTab === 'advance' ? (
                <>
                  <div className="d-flex gap-2 flex-wrap align-items-center ext-toolbar-row ext-toolbar-row--scope mb-2">
                    {/* Used-For tabs — narrows by used_for (Company used /
                        Self used) before the status pills below. Selecting one
                        resets the status filter so the counts on row 2 always
                        describe the subset actually on screen. */}
                    {/* violet, like the status rail under it and like the same
                        toggle in the Expense module — blue made one rail read as
                        a different control from the one it filters. */}
                    <div className="dt-tabrail hr-dt flex-shrink-0" data-accent="violet">
                      <div className="dt-tabs" role="tablist">
                        {[
                          { key: 'company' as const, label: 'Company Used', count: advUsedForCounts.company },
                          { key: 'self'    as const, label: 'Self Used',    count: advUsedForCounts.self },
                        ].map(f => {
                          const on = advUsedForTab === f.key;
                          return (
                            <button
                              key={f.key}
                              type="button"
                              role="tab"
                              aria-selected={on}
                              onClick={() => { setAdvUsedForTab(f.key); setExpenseFilter('all'); }}
                              className={`dt-tab ${on ? 'on' : 'off'}`}
                            >
                              {f.label}
                              <span className="dt-tab-count">{f.count}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                  <div className="d-flex gap-2 flex-wrap align-items-center ext-toolbar-row ext-toolbar-row--status mb-3">
                    {/* Status tabs — the shared .dt-tabrail / .dt-tabs / .dt-tab
                        markup from components/ui/DataTable.css, i.e. the same rail
                        the Employee Onboarding and Document Template lists use, so
                        the strips are identical by construction. */}
                    <div className="dt-tabrail hr-dt flex-shrink-0" data-accent="violet">
                      <div className="dt-tabs" role="tablist">
                        {(() => {
                          const c = expenseModuleTab === 'advance' ? advanceCounts : expenseCounts;
                          const draftCount = expenseModuleTab === 'advance'
                            ? advanceDrafts.length
                            : expenseDrafts.length;
                          // Drafts is a permanent tab (CBC #68) — it used to appear
                          // only once a draft existed, so there was no way to tell
                          // the feature was there. With none saved it opens on the
                          // list's own "no drafts yet" empty state.
                          return [
                            { key: 'all'      as ExpenseFilter, label: 'All',      count: c.all },
                            { key: 'approved' as ExpenseFilter, label: 'Approved', count: c.approved },
                            { key: 'rejected' as ExpenseFilter, label: 'Rejected', count: c.rejected },
                            { key: 'pending'  as ExpenseFilter, label: 'Pending',  count: c.pending },
                            { key: 'draft'    as ExpenseFilter, label: 'Drafts',   count: draftCount },
                          ];
                        })().map(f => {
                          const on = expenseFilter === f.key;
                          return (
                            <button
                              key={f.key}
                              type="button"
                              role="tab"
                              aria-selected={on}
                              onClick={() => setExpenseFilter(f.key)}
                              className={`dt-tab ${on ? 'on' : 'off'}`}
                            >
                              {f.label}
                              <span className="dt-tab-count">{f.count}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="d-flex align-items-center gap-2 flex-nowrap ms-auto ext-toolbar-actions">
                        <div className="search-box ep-exp-search ext-search">
                          <input
                            type="text"
                            className="form-control form-control-sm ext-search-input"
                            autoComplete="off"
                            placeholder="Search…"
                            value={expenseSearch}
                            onChange={e => setExpenseSearch(e.target.value)}
                          />
                          <SearchClear show={expenseSearch} onClear={() => { setExpenseSearch(''); }} />
                          <i className="ri-search-line search-icon ext-search-icon" />
                        </div>
                        {/* Export — opens a format picker (Excel / PDF / CSV) and
                            exports the active module's filtered rows. Was previously
                            a dead button with no handler. */}
                        <Dropdown isOpen={exportOpen} toggle={() => setExportOpen(o => !o)} className="flex-shrink-0">
                          <DropdownToggle
                            tag="button"
                            type="button"
                            caret={false}
                            className="btn btn-sm fw-semibold d-inline-flex align-items-center gap-1 ext-export-toggle"
                          >
                            <i className="ri-download-2-line" /> Export
                            <i className="ri-arrow-down-s-line" />
                          </DropdownToggle>
                          <DropdownMenu end className="ext-export-menu">
                            <DropdownItem header>Download as</DropdownItem>
                            <DropdownItem onClick={() => runProfileExport('xlsx')}>
                              <i className="ri-file-excel-2-line me-2 text-success" />Excel (.xlsx)
                            </DropdownItem>
                            {/* PDF was missing here while runProfileExport had
                                handled 'pdf' all along — the employee-facing
                                menu simply never offered it. (#168) Same order,
                                label and icon as the HR Expense Management
                                menu, so the two read as one feature. */}
                            <DropdownItem onClick={() => runProfileExport('pdf')}>
                              <i className="ri-file-pdf-2-line me-2 text-danger" />PDF (.pdf)
                            </DropdownItem>
                            <DropdownItem onClick={() => runProfileExport('csv')}>
                              <i className="ri-file-text-line me-2 text-primary" />CSV (.csv)
                            </DropdownItem>
                          </DropdownMenu>
                        </Dropdown>
                        {/* Same place as on the Claims tab: Search, Export, then
                            the primary button. It used to sit on the row above,
                            beside the Used-For pills, so the three controls moved
                            when you switched module. (#267 / #268) */}
                        {canRaiseHrRequest && (
                        <button
                          type="button"
                          className="btn btn-sm fw-semibold d-inline-flex align-items-center gap-1 flex-shrink-0 ext-new-claim"
                          onMouseEnter={e => {
                            const t = e.currentTarget;
                            t.style.transform = 'translateY(-1px)';
                            t.style.boxShadow = '0 6px 16px rgba(99,102,241,0.42)';
                            t.style.filter = 'brightness(1.06)';
                          }}
                          onMouseLeave={e => {
                            const t = e.currentTarget;
                            t.style.transform = 'translateY(0)';
                            t.style.boxShadow = '0 4px 12px rgba(99,102,241,0.3)';
                            t.style.filter = 'none';
                          }}
                          onClick={() => {
                            setClaimMode(expenseModuleTab === 'advance' ? 'advance' : 'expense');
                            setClaimOpen(true);
                          }}
                        >
                          <i className="ri-add-line" /> {expenseModuleTab === 'advance' ? 'New Advance Request' : 'Raise New Claim'}
                        </button>
                        )}
                    </div>
                  </div>
                </>
              ) : (
                <div className="d-flex gap-2 flex-wrap align-items-center mb-3">
                  {/* Status tabs — the shared .dt-tabrail / .dt-tabs / .dt-tab
                      markup from components/ui/DataTable.css, i.e. the same rail
                      the Employee Onboarding and Document Template lists use, so
                      the strips are identical by construction. */}
                  <div className="dt-tabrail hr-dt flex-shrink-0" data-accent="violet">
                    <div className="dt-tabs" role="tablist">
                      {(() => {
                        const c = expenseModuleTab === 'advance' ? advanceCounts : expenseCounts;
                        const draftCount = expenseModuleTab === 'advance'
                          ? advanceDrafts.length
                          : expenseDrafts.length;
                        // Drafts is a permanent tab (CBC #68) — it used to appear
                        // only once a draft existed, so there was no way to tell
                        // the feature was there. With none saved it opens on the
                        // list's own "no drafts yet" empty state.
                        return [
                          { key: 'all'      as ExpenseFilter, label: 'All',      count: c.all },
                          { key: 'approved' as ExpenseFilter, label: 'Approved', count: c.approved },
                          { key: 'rejected' as ExpenseFilter, label: 'Rejected', count: c.rejected },
                          { key: 'pending'  as ExpenseFilter, label: 'Pending',  count: c.pending },
                          { key: 'draft'    as ExpenseFilter, label: 'Drafts',   count: draftCount },
                        ];
                      })().map(f => {
                        const on = expenseFilter === f.key;
                        return (
                          <button
                            key={f.key}
                            type="button"
                            role="tab"
                            aria-selected={on}
                            onClick={() => setExpenseFilter(f.key)}
                            className={`dt-tab ${on ? 'on' : 'off'}`}
                          >
                            {f.label}
                            <span className="dt-tab-count">{f.count}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="d-flex align-items-center gap-2 flex-nowrap ms-auto ext-toolbar-actions">
                      <div className="search-box ep-exp-search ext-search">
                        <input
                          type="text"
                          className="form-control form-control-sm ext-search-input"
                          autoComplete="off"
                          placeholder="Search…"
                          value={expenseSearch}
                          onChange={e => setExpenseSearch(e.target.value)}
                        />
                        <SearchClear show={expenseSearch} onClear={() => { setExpenseSearch(''); }} />
                        <i className="ri-search-line search-icon ext-search-icon" />
                      </div>
                      {/* Export — opens a format picker (Excel / PDF / CSV) and
                          exports the active module's filtered rows. Was previously
                          a dead button with no handler. */}
                      <Dropdown isOpen={exportOpen} toggle={() => setExportOpen(o => !o)} className="flex-shrink-0">
                        <DropdownToggle
                          tag="button"
                          type="button"
                          caret={false}
                          className="btn btn-sm fw-semibold d-inline-flex align-items-center gap-1 ext-export-toggle"
                        >
                          <i className="ri-download-2-line" /> Export
                          <i className="ri-arrow-down-s-line" />
                        </DropdownToggle>
                        <DropdownMenu end className="ext-export-menu">
                          <DropdownItem header>Download as</DropdownItem>
                          <DropdownItem onClick={() => runProfileExport('xlsx')}>
                            <i className="ri-file-excel-2-line me-2 text-success" />Excel (.xlsx)
                          </DropdownItem>
                          {/* Second export menu on this tab — the Advance
                              Requests view. Kept in step with the Claims menu
                              above; offering PDF in one and not the other is
                              how the two drifted apart in the first place. (#168) */}
                          <DropdownItem onClick={() => runProfileExport('pdf')}>
                            <i className="ri-file-pdf-2-line me-2 text-danger" />PDF (.pdf)
                          </DropdownItem>
                          <DropdownItem onClick={() => runProfileExport('csv')}>
                            <i className="ri-file-text-line me-2 text-primary" />CSV (.csv)
                          </DropdownItem>
                        </DropdownMenu>
                      </Dropdown>
                      {/* Raise New Claim — inline styles can't carry :hover, so
                          we drive the brightening + lift via mouse handlers.
                          Hidden until the employee's own onboarding is complete
                          (CBC #85); the server rejects the POST either way. */}
                      {canRaiseHrRequest && (
                      <button
                        type="button"
                        className="btn btn-sm fw-semibold d-inline-flex align-items-center gap-1 flex-shrink-0 ext-new-claim"
                        onMouseEnter={e => {
                          const t = e.currentTarget;
                          t.style.transform = 'translateY(-1px)';
                          t.style.boxShadow = '0 6px 16px rgba(99,102,241,0.42)';
                          t.style.filter = 'brightness(1.06)';
                        }}
                        onMouseLeave={e => {
                          const t = e.currentTarget;
                          t.style.transform = 'translateY(0)';
                          t.style.boxShadow = '0 4px 12px rgba(99,102,241,0.3)';
                          t.style.filter = 'none';
                        }}
                        onClick={() => {
                          // Open the unified modal in the right mode based on
                          // which list is currently visible.
                          setClaimMode(expenseModuleTab === 'advance' ? 'advance' : 'expense');
                          setClaimOpen(true);
                        }}
                      >
                        <i className="ri-add-line" /> {expenseModuleTab === 'advance' ? 'New Advance Request' : 'Raise New Claim'}
                      </button>
                      )}
                  </div>
                </div>
              )}
              {expenseFilter === 'draft' && hasSavedDrafts ? (
                <DraftListView
                  module={expenseModuleTab}
                  expenseEntries={expenseDrafts}
                  advanceEntries={advanceDrafts}
                  claimCategories={claimCategories}
                  onResume={(draftId) => {
                    // Same onboarding gate as the Raise CTA above — resuming a
                    // draft leads to the same blocked submission.
                    if (!canRaiseHrRequest) {
                      toast.error('Onboarding incomplete', 'You can submit this once your onboarding is complete.');
                      return;
                    }
                    setClaimMode(expenseModuleTab === 'advance' ? 'advance' : 'expense');
                    setEditingDraftId(draftId);
                    setResumeFromDraft(true);
                    setClaimOpen(true);
                  }}
                  onDiscard={(draftId) => {
                    try {
                      if (expenseModuleTab === 'advance') {
                        const next = advanceDrafts.filter(e => e.id !== draftId);
                        if (next.length) localStorage.setItem(advanceDraftKey, JSON.stringify(next));
                        else             localStorage.removeItem(advanceDraftKey);
                        void deleteDraftFiles(draftFilesKey(advanceDraftKey, draftId));
                      } else {
                        const next = expenseDrafts.filter(e => e.id !== draftId);
                        if (next.length) localStorage.setItem(claimDraftKey, JSON.stringify(next));
                        else             localStorage.removeItem(claimDraftKey);
                        void deleteDraftFiles(draftFilesKey(claimDraftKey, draftId));
                      }
                    } catch { /* ignore */ }
                    readSavedDrafts();
                    toast.success('Draft discarded', 'The saved draft has been removed.');
                  }}
                />
              ) : expenseModuleTab === 'advance' ? (
                <AdvanceRequestsTable
                  rows={visibleAdvances}
                  loading={loadingAdvances}
                  serialOffset={pageStart}
                  accent={accent}
                  fallbackInitials={initials}
                  fallbackName={employee?.name || employeeId}
                  mode={advanceSubTab === 'team' ? 'team' : 'mine'}
                  currentEmployeeId={authUser?.employee_id ?? null}
                  usedFor={advUsedForTab}
                  onAct={actOnAdvance}
                  onViewPayments={(a) => { setViewAdvSettle(false); setViewAdvId(a.id); }}
                  onReview={(a) => setReviewAdvId(a.id)}
                  onSettle={(a) => { setViewAdvSettle(true); setViewAdvId(a.id); }}
                  onRaiseReimbursement={(a) => openReimbursement({ advanceId: a.id, balance: a.settle_balance ?? 0, advanceNo: a.advance_no || `ADV-${a.id}` })}
                />
              ) : (
                <ExpenseClaimsTable
                  rows={visibleExpenses}
                  loading={loadingClaims}
                  /* This tab owns the pager and passes a single page slice, so
                     the Sr No. column has to be told where the page starts —
                     otherwise every page numbers itself 1, 2, 3. (CBC #11) */
                  serialOffset={pageStart}
                  accent={accent}
                  fallbackInitials={initials}
                  fallbackName={employee?.name || employeeId}
                  mode={expenseSubTab === 'team' ? 'team' : 'mine'}
                  currentEmployeeId={authUser?.employee_id ?? null}
                  onAct={actOnClaim}
                  onViewPayments={(c) => setViewClaimId(c.id)}
                  onReview={(c) => setReviewClaimId(c.id)}
                  /* Fills the panel and pins the footer to the bottom, the way
                     the Evidence Vault tab's table does — the rows used to stop
                     at their own height and leave the footer floating. */
                  fitToViewport
                  /* On the Drafts tab this table is standing in for an empty
                     draft list, so it says so rather than "no claims". */
                  emptyMessage={expenseFilter === 'draft' ? (
                    <>
                      <i className="ri-draft-line d-block mb-2" style={{ fontSize: 32, opacity: 0.4 }} />
                      No saved drafts.
                    </>
                  ) : undefined}
                />
              )}

              {/* Pagination — the shared WorklistPager, same as the Clients /
                  Branches lists. It carries the "Showing X–Y of Z" count that
                  used to live in the footer below. Drafts are a short resumable
                  list rendered by DraftListView, so they stay unpaged and keep
                  the plain bordered footer. */}
              {(expenseFilter !== 'draft' || !hasSavedDrafts) && (
                <WorklistPager
                  /* Flush under the table, like the Evidence Vault tab where
                     DataTable draws its own footer. The pager already carries
                     the top border and the bottom corners for that; only the
                     shared 12px margin was holding it away from the rows. */
                  className="ext-pager"
                  total={pagedTotal}
                  page={safePage}
                  pageSize={pageSize}
                  onPage={setPage}
                  onPageSize={(n) => { setPageSize(n); setPage(1); }}
                />
              )}

              <div className={`d-flex justify-content-end align-items-center flex-wrap gap-2 ${expenseFilter === 'draft' ? 'mt-3 pt-2 border-top' : 'mt-2'}`}>
                <small className="text-muted d-inline-flex align-items-center gap-1">
                  <span className="ext-status-dot" />
                  Last updated: Apr 2026
                </small>
              </div>
            </div>
          </div>
        </div>

        {/* Read-only payment history for the claim owner / manager. */}
        <ExpenseSettlementModal
          claimId={viewClaimId}
          readOnly
          onClose={() => setViewClaimId(null)}
          onDone={refreshClaims}
        />

        {/* Review & Approve (reporting-manager stage) — view-only, approve/reject. */}
        <ExpenseSettlementModal
          claimId={reviewClaimId}
          review
          onClose={() => setReviewClaimId(null)}
          onDone={refreshClaims}
        />

        {/* Advance equivalents — SAME modal on the advance endpoints. The detail
            modal carries the embedded Settlement section; `allowSettle` turns it
            into the editable usage form when opened via "Settle Payment". */}
        <ExpenseSettlementModal
          claimId={viewAdvId}
          basePath="/advance-requests"
          kind="advance"
          readOnly
          allowSettle={viewAdvSettle}
          onClose={() => { setViewAdvId(null); setViewAdvSettle(false); }}
          onDone={refreshAdvances}
          onRaiseReimbursement={(info) => { setViewAdvId(null); setViewAdvSettle(false); openReimbursement(info); }}
        />
        <ExpenseSettlementModal
          claimId={reviewAdvId}
          basePath="/advance-requests"
          kind="advance"
          review
          onClose={() => setReviewAdvId(null)}
          onDone={refreshAdvances}
        />
      </>
  );
}
