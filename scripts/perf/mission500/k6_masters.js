// Mission 500 load test for the five masters (Product, Customer, Consignee, Service, Supplier).
// Dev / staging only, never production. Read-only GET mix (list, search, filters, pickers, detail).
//
//   k6 run -e BASE_URL=https://staging.example.com -e TOKEN='<id>|<token>' -e BRANCH_ID=3 \
//          -e VUS=10 -e DURATION=5m scripts/perf/mission500/k6_masters.js
//
// Stage targets (SOP section 18): VUS 10 / 100 / 500 / 1000 (p95 <= 250 ms, errors <= 0.1%),
// peak 2000 (p95 <= 350 ms, errors <= 0.2%): set -e P95=350 -e ERR=0.002 for the peak stage.
// Use one token per VU in real runs (TOKENS=comma list) so per-user throttling matches production.
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE = __ENV.BASE_URL;
const TOKENS = (__ENV.TOKENS || __ENV.TOKEN || '').split(',').filter(Boolean);
const BRANCH = __ENV.BRANCH_ID || '';
const P95 = Number(__ENV.P95 || 250);
const ERR = Number(__ENV.ERR || 0.001);

export const options = {
  vus: Number(__ENV.VUS || 10),
  duration: __ENV.DURATION || '5m',
  thresholds: {
    http_req_failed: [`rate<${ERR}`],
    http_req_duration: [`p(95)<${P95}`],
    'http_req_duration{kind:list}': [`p(95)<${P95}`],
    'http_req_duration{kind:search}': [`p(95)<${P95}`],
    'http_req_duration{kind:filter}': [`p(95)<${P95}`],
    'http_req_duration{kind:detail}': [`p(95)<${P95}`],
  },
};

const terms = ['a', 'pvt', 'ltd', 'india', 'agro', 'zzqx', '10', 'pack'];
const pick = (a) => a[Math.floor(Math.random() * a.length)];

// [kind, path] — weights by repetition (lists and searches are the common actions).
const MIX = [
  ['list', '/api/customers?page=1&per_page=10'], ['list', '/api/customers?page=1&per_page=10'],
  ['search', () => `/api/customers?page=1&per_page=10&q=${pick(terms)}`],
  ['filter', '/api/customers/filter-options'],
  ['list', '/api/consignees?page=1&per_page=10'],
  ['search', () => `/api/consignees?page=1&per_page=10&q=${pick(terms)}`],
  ['filter', '/api/consignees/filter-options'],
  ['list', '/api/vendors?page=1&per_page=10'], ['list', '/api/vendors?page=1&per_page=10'],
  ['search', () => `/api/vendors?page=1&per_page=10&q=${pick(terms)}`],
  ['filter', '/api/vendors/filter-options'],
  ['list', '/api/products?page=1&per_page=10'], ['list', '/api/products?page=1&per_page=10'],
  ['search', () => `/api/products?page=1&per_page=10&q=${pick(terms)}`],
  ['filter', '/api/products/filter-options'],
  ['list', '/api/products/stats'],
  ['search', () => `/api/products/vendor-options?origin=domestic&per_page=50&q=${pick(terms)}`],
  ['list', '/api/p2p/services?page=1&per_page=10'],
  ['search', () => `/api/p2p/services?page=1&per_page=10&q=${pick(terms)}`],
  ['filter', '/api/p2p/services/filter-options'],
  ['search', () => `/api/customers?tab=all&origin=domestic&sort=name_asc&page=1&per_page=50&q=${pick(terms)}`],
  ['detail', '/api/products/master-bundle'],
  ['detail', '/api/vendors/master-bundle'],
  ['detail', '/api/customers/master-bundle?packed=1'],
];

export default function () {
  const token = TOKENS[(__VU - 1) % TOKENS.length];
  const [kind, p] = pick(MIX);
  let path = typeof p === 'function' ? p() : p;
  if (BRANCH) path += (path.includes('?') ? '&' : '?') + `branch_id=${BRANCH}`;
  const res = http.get(`${BASE}${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Accept-Encoding': 'gzip' },
    tags: { kind, name: path.replace(/q=[^&]*/, 'q=*').replace(/branch_id=\d+/, '') },
  });
  check(res, { 'status 200': (r) => r.status === 200, 'json': (r) => (r.headers['Content-Type'] || '').includes('json') });
  sleep(Number(__ENV.THINK || 1) * (0.5 + Math.random())); // think time 0.5–1.5 s
}
