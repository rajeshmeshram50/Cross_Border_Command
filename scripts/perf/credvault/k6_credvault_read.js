// CredVault read-only load test (k6). DEV / STAGING ONLY — never production.
//
// Every request is a GET. Nothing is created, changed, revealed or copied: no endpoint
// that decrypts a secret (reveal / copy / export download) is called.
//
// Run:
//   k6 run -e BASE_URL=https://staging.example.internal -e CV_TOKEN=<token of a dedicated test user> \
//          -e BRANCH_ID=<branch id> -e CONFIRM_NON_PROD=yes scripts/perf/credvault/k6_credvault_read.js
//
// The token is read from the environment only. Use a dedicated test user: logging in a real
// user through the API signs that user out elsewhere (single-session login).
//
// Stages follow the SOP (5 → 25 → 50 → 100 virtual users); stop at the first stage that
// breaks the thresholds and report that stage as the limit.
import http from 'k6/http';
import { check, group, sleep } from 'k6';

const BASE = __ENV.BASE_URL;
const TOKEN = __ENV.CV_TOKEN;
const BRANCH = __ENV.BRANCH_ID || '';

if (!BASE || !TOKEN) throw new Error('Set BASE_URL and CV_TOKEN (environment variables).');
if (__ENV.CONFIRM_NON_PROD !== 'yes') throw new Error('Set CONFIRM_NON_PROD=yes to confirm this is not production.');

export const options = {
  stages: [
    { duration: '1m', target: 5 },
    { duration: '2m', target: 25 },
    { duration: '2m', target: 50 },
    { duration: '2m', target: 100 },
    { duration: '1m', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    'http_req_duration{kind:list}': ['p(95)<250'],
    'http_req_duration{kind:dashboard}': ['p(95)<500'],
  },
};

const headers = { Authorization: `Bearer ${TOKEN}`, Accept: 'application/json', 'Accept-Encoding': 'gzip' };
const get = (path, kind) => {
  const sep = path.includes('?') ? '&' : '?';
  const res = http.get(`${BASE}${path}${BRANCH ? `${sep}branch_id=${BRANCH}` : ''}`, { headers, tags: { kind, name: path.split('?')[0] } });
  // Status only: response bodies are never logged.
  check(res, { 'status 200': (r) => r.status === 200 });
  return res;
};

export default function () {
  group('open CredVault', () => {
    get('/api/credvault/meta', 'list');
    get('/api/credvault/dashboard', 'dashboard');
  });
  group('My Vault', () => {
    get('/api/credvault/normal-vault/credentials?tab=all&page=1&per_page=10', 'list');
    get('/api/credvault/normal-vault/credentials?tab=all&q=mail&page=1&per_page=10', 'list');
  });
  group('Password Health', () => {
    get('/api/credvault/health?page=1&per_page=10', 'list');
  });
  group('Access Requests', () => {
    get('/api/credvault/critical-vault/access-requests?page=1&per_page=10', 'list');
  });
  group('Audit Logs', () => {
    get('/api/credvault/audit-logs?page=1&per_page=10', 'list');
  });
  sleep(1);
}
