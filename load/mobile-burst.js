// k6: the morning burst on the mobile API (PRD §12.4): employees open the app, read today's
// status and punch in within a few minutes. See load/README.md for the inputs.
import { check, sleep } from "k6";
import http from "k6/http";
import { SharedArray } from "k6/data";

const BASE = __ENV.BASE_URL;
const SLUG = __ENV.TENANT_SLUG;
const tokens = new SharedArray("tokens", () =>
  open(__ENV.BEARER_TOKENS)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean),
);

export const options = {
  scenarios: {
    morning: {
      // Arrivals, not users: one employee every few milliseconds at the peak.
      executor: "ramping-arrival-rate",
      startRate: 5,
      timeUnit: "1s",
      preAllocatedVUs: 200,
      maxVUs: Number(__ENV.VUS || 1000),
      stages: [
        { duration: "2m", target: 50 },
        { duration: __ENV.DURATION || "5m", target: 50 },
        { duration: "1m", target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{kind:api}": ["p(95)<500"],
  },
};

export default function () {
  const token = tokens[(__VU * 7919 + __ITER) % tokens.length];
  const params = (name) => ({
    headers: {
      authorization: `Bearer ${token}`,
      "x-dmhr-client": "mobile",
      "content-type": "application/json",
    },
    tags: { kind: "api", name },
  });
  const api = `${BASE}/api/mobile/v1/t/${SLUG}`;

  check(http.get(`${api}/dashboard`, params("dashboard")), { "dashboard 200": (r) => r.status === 200 });
  check(http.get(`${api}/attendance/today`, params("today")), { "today 200": (r) => r.status === 200 });
  sleep(1);
  // A punch can be refused by the tenant's rules (outside the geofence, already punched): that's
  // a 4xx answer, not a failure of the system, so only 5xx counts.
  const punch = http.post(
    `${api}/attendance/punch`,
    JSON.stringify({ type: "check_in", latitude: 24.7136, longitude: 46.6753, accuracyM: 10 }),
    params("punch"),
  );
  check(punch, { "punch answered": (r) => r.status < 500 });
}
