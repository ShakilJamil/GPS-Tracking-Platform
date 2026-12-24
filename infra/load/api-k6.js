// Grafana k6 load test for Core API (`/api/v1`)
// Run: k6 run -e BASE_URL=http://localhost:3000/api/v1 -e EMAIL=owner@test.local -e PASSWORD=... infra/load/api-k6.js
import http from "k6/http";
import { check, sleep } from "k6";

export const options = {
  stages: [
    { duration: "20s", target: 50 },
    { duration: "60s", target: 200 },
    { duration: "20s", target: 0 },
  ],
  thresholds: {
    http_req_duration: ["p(95)<250", "p(99)<600"],
    http_req_failed: ["rate<0.01"],
  },
};

const BASE = __ENV.BASE_URL || "http://localhost:3000/api/v1";

export function setup() {
  const res = http.post(
    `${BASE}/auth/login`,
    JSON.stringify({ email: __ENV.EMAIL, password: __ENV.PASSWORD }),
    { headers: { "content-type": "application/json" } },
  );
  check(res, { "login 200": (r) => r.status === 200 });
  return { token: res.json("accessToken") };
}

export default function (data) {
  const headers = { authorization: `Bearer ${data.token}` };
  const live = http.get(`${BASE}/vehicles/live`, { headers });
  check(live, { "live 200": (r) => r.status === 200 });

  const health = http.get(`${BASE}/health`);
  check(health, { "health 200": (r) => r.status === 200 });
  sleep(0.5);
}
