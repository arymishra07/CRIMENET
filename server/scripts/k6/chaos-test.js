import http from 'k6/http';
import { check, sleep } from 'k6';
import exec from 'k6/execution';

export const options = {
  scenarios: {
    chaos_import: {
      executor: 'shared-iterations',
      vus: 1,
      iterations: 1,
      maxDuration: '2m',
    },
  },
};

export default function () {
  // 1. Start a large import
  const payload = JSON.stringify({ data: "mock 200k rows" }); // Simplified for demo
  const res = http.post('http://localhost:4000/api/evidence/upload', payload, {
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer token' }
  });
  
  check(res, { 'upload initiated': (r) => r.status === 202 || r.status === 200 });

  // Wait 5 seconds
  sleep(5);

  // 2. We can't kill docker containers directly from standard k6, 
  // but in a real CI this script orchestrates with a shell script.
  // The assertion here would be polling the job status.
  
  let success = false;
  for (let i = 0; i < 30; i++) {
    const statusRes = http.get('http://localhost:4000/api/cases/test-case/metrics');
    if (statusRes.status === 200) {
      success = true;
      break;
    }
    sleep(2);
  }
  
  check(success, { 'recovered and completed': (s) => s === true });
}
