import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, Col, Row } from 'reactstrap';
import DataTable, { type DataTableColumn } from '../../components/ui/DataTable';
import api from '../../api';
import { Shimmer } from '../../components/ui/Shimmer';

interface Props {
  clientId: number;
  clientName: string;
  onBack: () => void;
}

const typeIconMap: Record<string, string> = {
  company: 'ri-building-line',
  division: 'ri-git-branch-line',
  factory: 'ri-home-gear-line',
  warehouse: 'ri-archive-2-line',
};

export default function ClientBranches({ clientId, clientName, onBack }: Props) {
  const navigate = useNavigate();
  const [branches, setBranches] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [perPage, setPerPageRaw] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('clientBranches.perPage'));
      return Number.isFinite(saved) && saved > 0 && saved <= 100 ? saved : 10;
    } catch { return 10; }
  });
  const setPerPage = (n: number) => {
    const v = Math.max(1, Math.min(100, Math.floor(n) || 10));
    setPerPageRaw(v);
    try { localStorage.setItem('clientBranches.perPage', String(v)); } catch { }
  };
  const [sort, setSort] = useState<{ id: string; desc: boolean } | null>(null);
  const [total, setTotal] = useState(0);
  const [stats, setStats] = useState<{ total: number; active: number; users: number } | null>(null);
  const reqRef = useRef(0);
  const statsFor = useRef<number | null>(null);

  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput.trim()); setPage(0); }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const token = ++reqRef.current;
    const wantStats = statsFor.current !== clientId;
    setLoading(true);
    api.get('/branches', {
      params: {
        client_id: clientId,
        page: page + 1,
        per_page: perPage,
        ...(search ? { search, search_scope: 'list' } : {}),
        ...(sort ? { sort: sort.id, dir: sort.desc ? 'desc' : 'asc' } : {}),
        ...(wantStats ? { include_stats: 1 } : {}),
      },
    })
      .then(res => {
        if (token !== reqRef.current) return;
        setBranches(res.data.data || []);
        setTotal(Number(res.data.total) || 0);
        if (res.data.stats) { setStats(res.data.stats); statsFor.current = clientId; }
      })
      .catch(() => {
        if (token !== reqRef.current) return;
        setBranches([]);
        setTotal(0);
      })
      .finally(() => { if (token === reqRef.current) setLoading(false); });
  }, [clientId, page, perPage, search, sort]);

  const columns: DataTableColumn<Branch>[] = [
    {
      header: 'Branch Name',
      accessorKey: 'name',
      meta: { width: 320, wrap: true },
      cell: (info: any) => {
        const b = info.row.original;
        return (
          <div style={{ minWidth: 0 }}>
            <div className="fw-semibold text-truncate">{b.name}</div>
            {b.description && (
              <div className="text-muted fs-12 text-truncate" style={{ maxWidth: 260 }}>{b.description}</div>
            )}
          </div>
        );
      },
    },
    {
      header: 'Code',
      accessorKey: 'code',
      meta: { width: 120, align: 'center' },
      cell: (info: any) => info.row.original.code
        ? <span className="dt-id-chip">{info.row.original.code}</span>
        : <span className="text-muted">—</span>,
    },
    {
      header: 'Type',
      accessorKey: 'branch_type',
      meta: { width: 150 },
      cell: (info: any) => {
        const b = info.row.original;
        if (!b.branch_type) return <span className="text-muted">—</span>;
        const typeIcon = typeIconMap[b.branch_type] || 'ri-git-branch-line';
        return (
          <span className="d-inline-flex align-items-center gap-1">
            <i className={`${typeIcon} text-muted`}></i>
            <span className="text-capitalize">{b.branch_type}</span>
          </span>
        );
      },
    },
    {
      header: 'Location',
      accessorKey: 'city',
      meta: { width: 220 },
      cell: (info: any) => {
        const b = info.row.original;
        return b.city ? <span>{b.city}{b.state ? `, ${b.state}` : ''}</span> : <span className="text-muted">—</span>;
      },
    },
    {
      header: 'Users',
      accessorKey: 'users_count',
      meta: { width: 110, align: 'center' },
      cell: (info: any) => (
        <span className="d-inline-flex align-items-center gap-1">
          <i className="ri-user-3-line text-muted"></i>
          <span className="fw-semibold">{info.row.original.users_count ?? 0}</span>
        </span>
      ),
    },
    {
      header: 'Status',
      accessorKey: 'status',
      meta: { width: 130, align: 'center' },
      cell: (info: any) => {
        const isActive = info.row.original.status === 'active';
        const color = isActive ? 'success' : 'danger';
        return (
          <span className={`badge rounded-pill bg-${color}-subtle text-${color} fw-semibold px-3 py-2`}>
            {isActive ? 'Active' : 'Inactive'}
          </span>
        );
      },
    },
  ];

  const totalUsers = stats?.users ?? 0;
  const activeBranches = stats?.active ?? 0;

  const KPI_CARDS = [
    { label: 'Total',       value: stats?.total ?? 0,  icon: 'ri-git-branch-line',      gradient: 'linear-gradient(135deg,#405189,#6691e7)' },
    { label: 'Active',      value: activeBranches,     icon: 'ri-checkbox-circle-fill', gradient: 'linear-gradient(135deg,#0ab39c,#02c8a7)' },
    { label: 'Total Users', value: totalUsers,         icon: 'ri-user-3-line',          gradient: 'linear-gradient(135deg,#299cdb,#5fc8ff)' },
  ];

  return (
    <>
      <style>{`
        .branches-surface { background: #ffffff; }
        .cb-close-btn {
          display: inline-flex; align-items: center; justify-content: center;
          flex-shrink: 0;
          width: 42px; height: 42px;
          border-radius: 999px;
          border: 1px solid var(--vz-border-color);
          background: var(--vz-secondary-bg);
          color: var(--vz-secondary-color);
          cursor: pointer;
          transition: background .15s, border-color .15s, color .15s, transform .15s;
        }
        .cb-close-btn i { font-size: 18px; line-height: 1; }
        .cb-close-btn:hover {
          background: #f5f3ff; border-color: #c4b5fd; color: #6d28d9;
          transform: translateY(-1px);
        }
        [data-bs-theme="dark"] .cb-close-btn:hover,
        [data-layout-mode="dark"] .cb-close-btn:hover {
          background: rgba(139, 92, 246, 0.14); color: #c4b5fd; border-color: rgba(167, 139, 250, 0.40);
        }

        .branches-surface > .row { --vz-gutter-x: 8px; --vz-gutter-y: 8px; --bs-gutter-x: 8px; --bs-gutter-y: 8px; }
        .branches-surface > .row.mb-3 { margin-bottom: 8px !important; }

        [data-bs-theme="dark"] .branches-surface { background: #1c2531; }

        .cb-kpi {
          transition:
            transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1),
            box-shadow 220ms ease,
            border-color 220ms ease;
          will-change: transform;
        }
        .cb-kpi:hover {
          transform: translateY(-4px);
          box-shadow:
            0 18px 36px -8px rgba(64, 81, 137, 0.28),
            0 8px 16px -4px rgba(64, 81, 137, 0.18),
            0 2px 4px rgba(0, 0, 0, 0.06) !important;
          border-color: rgba(64, 81, 137, 0.35) !important;
        }
        .cb-kpi:hover .cb-kpi-icon {
          transform: scale(1.08) rotate(-3deg);
          box-shadow: 0 10px 22px rgba(0, 0, 0, 0.22);
        }
        .cb-kpi-icon {
          transition:
            transform 220ms cubic-bezier(0.34, 1.56, 0.64, 1),
            box-shadow 220ms ease;
        }
        [data-bs-theme="dark"] .cb-kpi:hover {
          box-shadow:
            0 18px 36px -8px rgba(0, 0, 0, 0.65),
            0 8px 16px -4px rgba(0, 0, 0, 0.45),
            0 2px 4px rgba(0, 0, 0, 0.30) !important;
          border-color: rgba(124, 92, 252, 0.50) !important;
        }
      `}</style>

      <Row>
        <Col xs={12}>
          <div className="frm-cstrip mb-2">
            <span className="frm-cstrip-accent" />
            <div className="frm-cstrip-left">
              <div className="frm-cstrip-icon"><i className="ri-git-branch-line" /></div>
              <div className="min-w-0">
                <div className="frm-cstrip-title">Branches</div>
                <div className="frm-cstrip-sub">
                  {clientName
                    ? `Offices, factories and divisions under ${clientName}`
                    : 'Offices, factories and divisions under this client'}
                </div>
              </div>
            </div>
            <Button color="light" className="rounded-pill px-3" onClick={onBack}>
              <i className="ri-arrow-left-line align-bottom me-1" />Back to Client
            </Button>
          </div>

          <Row className="g-3 mb-3 align-items-stretch">
              {KPI_CARDS.map(k => (
                <Col key={k.label} md={4} sm={6} xs={12}>
                  <div
                    className="branches-surface cb-kpi"
                    style={{
                      borderRadius: 14,
                      border: '1px solid var(--vz-border-color)',
                      boxShadow: '0 2px 10px rgba(0,0,0,0.04)',
                      padding: '16px 18px',
                      position: 'relative',
                      overflow: 'hidden',
                      height: '100%',
                    }}
                  >
                    <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 3, background: k.gradient }} />
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', height: '100%' }}>
                      <div>
                        <p style={{ fontSize: 11, fontWeight: 700, color: 'var(--vz-secondary-color)', letterSpacing: '0.06em', textTransform: 'uppercase', margin: '0 0 8px' }}>
                          {k.label}
                        </p>
                        {loading ? (
                          <Shimmer width={72} height={26} radius={6} style={{ marginTop: 2 }} />
                        ) : (
                          <h3 style={{ fontSize: 26, fontWeight: 700, color: 'var(--vz-heading-color, var(--vz-body-color))', margin: 0, lineHeight: 1 }}>
                            {k.value.toLocaleString()}
                          </h3>
                        )}
                      </div>
                      <div className="cb-kpi-icon" style={{ width: 44, height: 44, borderRadius: 10, background: k.gradient, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, boxShadow: '0 4px 12px rgba(0,0,0,0.10)' }}>
                        <i className={k.icon} style={{ fontSize: 20, color: '#fff' }} />
                      </div>
                    </div>
                  </div>
                </Col>
              ))}
            </Row>

            <DataTable<Branch>
              data={branches}
              columns={columns}
              serial
              className="hr-dt"
              accent="violet"
              title="Branch List"
              subtitle={
                loading
                  ? 'Loading…'
                  : [
                      `${total} ${total === 1 ? 'branch' : 'branches'}`,
                      clientName,
                    ].filter(Boolean).join(' · ')
              }
              minWidth={1100}
              fitToViewport
              autoFitRows
              serverPagination={{
                total,
                pageIndex: page,
                onPageChange: setPage,
                onPageSizeChange: setPerPage,
                onSortChange: s => { setSort(s[0] ? { id: s[0].id, desc: s[0].desc } : null); setPage(0); },
              }}
              loading={loading}
              searchValue={searchInput}
              onSearchChange={setSearchInput}
              searchPlaceholder="Search by name, code, city..."
              emptyMessage={
                <>
                  <i className="ri-git-branch-line d-block mb-2" style={{ fontSize: 32, opacity: 0.4 }} />
                  No branches found
                </>
              }
            />
        </Col>
      </Row>
    </>
  );
}
