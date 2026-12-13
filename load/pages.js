// k6: standard and list pages for signed-in members (PRD §12.4: p95 < 500 ms at the target
// load). See load/README.md for the inputs.
import { check, sleep } from "k6";
import http from "k6/http";
import { SharedArray } from "k6/data";

const BASE = __ENV.BASE_URL;
const SLUG = __ENV.TENANT_SLUG;
const cookies = new SharedArray("cookies", () =>
  open(__ENV.SESSION_COOKIES)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean),
);

export const options = {
  scenarios: {
    office_hours: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "1m", target: Number(__ENV.VUS || 200) },
        { duration: __ENV.DURATION || "5m", target: Number(__ENV.VUS || 200) },
        { duration: "30s", target: 0 },
      ],
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{kind:page}": ["p(95)<500"],
  },
};

// What HR and managers open most: the dashboard, the lists (first page, paginated), the inbox.
const PAGES = ["", "/employees", "/attendance", "/leave", "/payroll", "/approvals", "/notifications", "/reports"];

export default function () {
  const cookie = cookies[__VU % cookies.length];
  const path = PAGES[Math.floor(Math.random() * PAGES.length)];
  const res = http.get(`${BASE}/${SLUG}${path}`, {
    headers: { cookie },
    redirects: 0,
    tags: { kind: "page", name: path || "/dashboard" },
  });
  check(res, { "page 200": (r) => r.status === 200 });
  sleep(1 + Math.random() * 4); // think time
}
