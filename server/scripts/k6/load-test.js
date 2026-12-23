import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  scenarios: {
    rag_queries: {
      executor: 'constant-vus',
      vus: 10,
      duration: '30s',
      exec: 'ragQueries',
    },
    graph_analytics: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: '10s', target: 20 },
        { duration: '20s', target: 20 },
        { duration: '10s', target: 0 },
      ],
      exec: 'graphAnalytics',
    },
    rate_limit_test: {
      executor: 'constant-arrival-rate',
      rate: 200,
      timeUnit: '1s',
      duration: '10s',
      preAllocatedVUs: 50,
      exec: 'rateLimitHit',
    }
  }
};

const BASE_URL = 'http://localhost:4000';
// Mock tokens or auth handling should be set up here
const HEADERS = { 'Authorization': 'Bearer test-token' };

export function ragQueries() {
  const res = http.post(`${BASE_URL}/api/nl-query`, JSON.stringify({ query: 'Find money trail', caseId: 'test-case' }), { headers: Object.assign({}, HEADERS, { 'Content-Type': 'application/json' }) });
  check(res, { 'status is 200': (r) => r.status === 200 });
  sleep(1);
}

export function graphAnalytics() {
  const res = http.get(`${BASE_URL}/api/graph/analytics/centrality?caseId=test-case`, { headers: HEADERS });
  check(res, { 'status is 200': (r) => r.status === 200 });
  sleep(1);
}

export function rateLimitHit() {
  const res = http.get(`${BASE_URL}/api/cases`, { headers: HEADERS });
  // Expecting 429 after some time
  check(res, { 'status is 200 or 429': (r) => r.status === 200 || r.status === 429 });
}
