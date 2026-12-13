// Phase 15: the mobile API (API_AND_SERVER_ACTIONS §5.2; D74) against the real database. The
// requests go through the same handler as /api/mobile/v1, with a stand-in for the BetterAuth
// session: the client header, the tenant from the URL and the session only, error answers,
// an HR request submitted on the phone and approved on HR's phone, notifications, preferences,
// push devices (a phone that changes hands) and another tenant's slug.
import { addDays } from "@dmhr/business-logic";
import { uuidv7, withTenant, withUser } from "@dmhr/database";
import { type CompanyInput, hireInput } from "@dmhr/validation";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hireEmployee } from "@/server/dal/employees/employees";
import { saveBranch } from "@/server/dal/organization/branches";
import { saveCompany } from "@/server/dal/organization/companies";
import { saveDepartment } from "@/server/dal/organization/structure";
import { handleMobile } from "@/server/mobile/handle";
import type { MobileSession } from "@/server/mobile/http";
import { deliverNotification } from "../../../worker/src/notifications/deliver";
import {
  APP_URL,
  type TestTenant,
  addMember,
  closeClients,
  createTenant,
  db,
  ownerContext,
  platformClient,
  uniq,
} from "./fixtures";

afterAll(closeClients);

const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());

/** Sessions by user: the test names the user in a header instead of a cookie. */
const sessions = new Map<string, MobileSession>();
const resolver = async (req: Request) => sessions.get(req.headers.get("x-test-user") ?? "") ?? null;

type Call = {
  status: number;
  body: { data?: unknown; error?: { code: string; fieldErrors?: Record<string, string[]> } };
};

async function call(
  userId: string | null,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = { "x-dmhr-client": "mobile" },
): Promise<Call> {
  const url = new URL(`http://localhost/api/mobile/v1${path}`);
  const req = new Request(url, {
    method,
    headers: { "content-type": "application/json", ...headers, ...(userId ? { "x-test-user": userId } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const segments = url.pathname.split("/").slice(4).map(decodeURIComponent);
  const res = await handleMobile(req, segments, resolver);
  return { status: res.status, body: (await res.json()) as Call["body"] };
}
const data = <T>(c: Call) => {
  expect(c.status, JSON.stringify(c.body)).toBe(200);
  return c.body.data as T;
};

function signIn(userId: string) {
  sessions.set(userId, { userId, session: { id: uuidv7(), createdAt: new Date() } });
  return userId;
}

function companyData(): CompanyInput {
  const n = String(Date.now() % 100_000_000).padStart(8, "0");
  return {
    nameAr: "شركة الجوال",
    nameEn: "Mobile Co",
    crNumber: `42${n}`,
    vatNumber: null,
    address: { street: null, building: null, district: null, city: "Riyadh", postalCode: null },
    timezone: "Asia/Riyadh",
    workWeek: [0, 1, 2, 3, 4],
    fiscalYearStartMonth: 1,
    employeeNumberPrefix: "M",
    employeeNumberPadding: 4,
    employeeNumberNext: 1,
  };
}

let t: TestTenant;
let other: TestTenant;
let emp: { userId: string; membershipId: string };
let hr: { userId: string; membershipId: string };

beforeAll(async () => {
  t = await createTenant();
  other = await createTenant();
  const owner = await ownerContext(t);
  const { companyId } = await saveCompany(db(), owner, companyData());
  const { branchId } = await saveBranch(db(), owner, {
    companyId,
    code: "HQ",
    nameAr: "المقر",
    nameEn: "HQ",
    timezone: null,
    address: { street: null, building: null, district: null, city: "Riyadh", postalCode: null },
    workCalendarId: null,
  });
  const { departmentId } = await saveDepartment(db(), owner, {
    companyId,
    parentId: null,
    code: "OPS",
    nameAr: "العمليات",
    nameEn: "Operations",
  });
  const { employeeId } = await hireEmployee(
    db(),
    owner,
    hireInput.parse({
      firstNameAr: "سارة",
      familyNameAr: "الجوال",
      firstNameEn: "Sara",
      familyNameEn: "Mobile",
      gender: "female",
      nationality: "SA",
      address: {},
      hireDate: addDays(today(), -400),
      companyId,
      branchId,
      departmentId,
    }),
  );
  emp = await addMember(t, ["employee"], { name: "Sara" });
  await withTenant(db(), { tenantId: t.tenantId, userId: t.owner.id }, (tx) =>
    tx.tenantMembership.update({ where: { id: emp.membershipId }, data: { employeeId } }),
  );
  hr = await addMember(t, ["hr_admin"], { name: "HR Admin" });
  signIn(emp.userId);
  signIn(hr.userId);
});

describe("requests are checked before anything else", () => {
  it("needs the app's header, a session and a known route", async () => {
    expect((await call(emp.userId, "GET", "/me", undefined, {})).status).toBe(403);
    expect((await call(null, "GET", "/me")).status).toBe(401);
    expect((await call(emp.userId, "GET", "/nope")).body.error?.code).toBe("NOT_FOUND");
    expect((await call(emp.userId, "GET", `/t/${t.slug}/payslips/not-a-uuid/download-url`)).status).toBe(404);
    // Tenant routes need the tenant in the URL; account routes don't take one.
    expect((await call(emp.userId, "GET", "/context")).status).toBe(404);
  });

  it("answers another tenant's slug as if it didn't exist", async () => {
    const res = await call(emp.userId, "GET", `/t/${other.slug}/context`);
    expect(res.status).toBe(404);
    expect(res.body.error?.code).toBe("NOT_FOUND");
  });

  it("returns field errors in the web's shape", async () => {
    const res = await call(emp.userId, "POST", `/t/${t.slug}/hr-requests`, { typeId: "x" });
    expect(res.status).toBe(422);
    expect(res.body.error?.fieldErrors?.typeId).toEqual(["errors.validation.invalid"]);
  });

  it("checks attachment uploads before giving out a link", async () => {
    const bad = { fileName: "note.exe", contentType: "application/x-msdownload", size: 10 };
    for (const path of ["/leave/uploads", "/attendance/corrections/uploads", "/loans/uploads"]) {
      const res = await call(emp.userId, "POST", `/t/${t.slug}${path}`, bad);
      expect(res.status, path).toBe(422);
      expect(res.body.error?.fieldErrors?.contentType, path).toBeDefined();
    }
  });
});

describe("the employee's app (D74)", () => {
  it("lists the member's workspaces and shows the screens their permissions allow", async () => {
    const me = data<{ tenants: { slug: string }[] }>(await call(emp.userId, "GET", "/me"));
    expect(me.tenants.map((x) => x.slug)).toEqual([t.slug]);
    const ctx = data<{ employeeId: string | null; can: Record<string, boolean> }>(
      await call(emp.userId, "GET", `/t/${t.slug}/context`),
    );
    expect(ctx.employeeId).not.toBeNull();
    expect(ctx.can).toMatchObject({ leave: true, payslips: true, hrRequests: true, team: false, approvals: false });
    data(await call(emp.userId, "GET", `/t/${t.slug}/dashboard`));
    data(await call(emp.userId, "GET", `/t/${t.slug}/leave/balances`));
    data(await call(emp.userId, "GET", `/t/${t.slug}/documents`));
    data(await call(emp.userId, "GET", `/t/${t.slug}/payslips`));
    // Self-service only: HR's team screen is refused.
    expect((await call(emp.userId, "GET", `/t/${t.slug}/team/today`)).status).toBe(403);
  });

  it("submits an HR request on the phone; HR approves it on theirs (MODULES M, O)", async () => {
    const types = data<{ id: string; code: string }[]>(await call(emp.userId, "GET", `/t/${t.slug}/hr-requests/types`));
    const general = types.find((x) => x.code === "general_request")!;
    const submitted = data<{ requestId: string; status: string }>(
      await call(emp.userId, "POST", `/t/${t.slug}/hr-requests`, {
        typeId: general.id,
        answers: { details: "Parking permit" },
      }),
    );
    expect(submitted.status).toBe("pending");

    const hrCtx = data<{ can: { approvals: boolean }; openTasks: number }>(
      await call(hr.userId, "GET", `/t/${t.slug}/context`),
    );
    expect(hrCtx.can.approvals).toBe(true);
    const inbox = data<{ taskId: string; instanceId: string }[]>(
      await call(hr.userId, "GET", `/t/${t.slug}/approvals`),
    );
    expect(inbox).toHaveLength(1);
    data(await call(hr.userId, "GET", `/t/${t.slug}/approvals/instances/${inbox[0]!.instanceId}`));
    // Rejecting needs a reason.
    expect((await call(hr.userId, "POST", `/t/${t.slug}/approvals/${inbox[0]!.taskId}/reject`, {})).status).toBe(422);
    const decided = data<{ status: string }>(
      await call(hr.userId, "POST", `/t/${t.slug}/approvals/${inbox[0]!.taskId}/approve`, {}),
    );
    expect(decided.status).toBe("approved");
    // The employee can't act on HR's task.
    expect((await call(emp.userId, "POST", `/t/${t.slug}/approvals/${inbox[0]!.taskId}/approve`, {})).status).toBe(404);

    const mine = data<{ id: string; status: string }[]>(await call(emp.userId, "GET", `/t/${t.slug}/hr-requests`));
    // A general request needs no response file: approval fulfils it (D66).
    expect(mine.find((r) => r.id === submitted.requestId)?.status).toBe("fulfilled");
  });

  it("reads and marks notifications, and saves a preference", async () => {
    const page = data<{ items: { id: string; readAt: string | null }[] }>(
      await call(emp.userId, "GET", `/t/${t.slug}/notifications?page=1`),
    );
    expect(page.items.length).toBeGreaterThan(0);
    const marked = data<{ updated: number }>(
      await call(emp.userId, "POST", `/t/${t.slug}/notifications/read`, { ids: [page.items[0]!.id] }),
    );
    expect(marked.updated).toBe(1);
    data(
      await call(emp.userId, "PUT", `/t/${t.slug}/notification-preferences`, {
        category: "requests",
        channel: "push",
        enabled: false,
      }),
    );
    const prefs = data<{ category: string; channels: { push: { enabled: boolean } } }[]>(
      await call(emp.userId, "GET", `/t/${t.slug}/notification-preferences`),
    );
    expect(prefs.find((p) => p.category === "requests")?.channels.push.enabled).toBe(false);
    const security = await call(emp.userId, "PUT", `/t/${t.slug}/notification-preferences`, {
      category: "account",
      channel: "email",
      enabled: false,
    });
    expect(security.body.error?.code).toBe("BUSINESS_RULE");
  });
});

describe("push devices (D72)", () => {
  it("registers the phone, and stops a previous user's pushes when it changes hands", async () => {
    const token = `ExponentPushToken[${uniq("phone")}]`;
    expect((await call(emp.userId, "POST", "/push-devices", { token: "nope", platform: "ios" })).status).toBe(422);
    data(await call(emp.userId, "POST", "/push-devices", { token, platform: "android", appVersion: "1.0.0" }));
    data(await call(emp.userId, "POST", "/push-devices", { token, platform: "android", appVersion: "1.0.1" }));
    const rows = await withUser(db(), emp.userId, (tx) => tx.pushDevice.findMany({ where: { userId: emp.userId } }));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.appVersion).toBe("1.0.1");

    // HR signs in on the same phone: the phone is theirs now.
    await new Promise((r) => setTimeout(r, 20));
    data(await call(hr.userId, "POST", "/push-devices", { token, platform: "android" }));
    const sent: string[] = [];
    const push = {
      async send(messages: readonly { to: string }[]) {
        sent.push(...messages.map((m) => m.to));
        return messages.map(() => ({ status: "ok" as const, id: uniq("ticket") }));
      },
      async receipts() {
        return {};
      },
    };
    const mailer = { send: async () => ({ messageId: "m" }) };
    const latestFor = (membershipId: string) =>
      platformClient().notification.findFirstOrThrow({
        where: { tenantId: t.tenantId, recipientMembershipId: membershipId },
        orderBy: { createdAt: "desc" },
      });
    // A fresh notification for each person.
    const types = data<{ id: string; code: string }[]>(await call(emp.userId, "GET", `/t/${t.slug}/hr-requests/types`));
    data(
      await call(emp.userId, "POST", `/t/${t.slug}/hr-requests`, {
        typeId: types.find((x) => x.code === "general_request")!.id,
        answers: { details: "Second" },
      }),
    );
    const forHr = await latestFor(hr.membershipId);
    expect((await deliverNotification({ db: platformClient(), mailer, push, appUrl: APP_URL }, forHr.id)).push).toBe(1);
    const [task] = data<{ taskId: string }[]>(await call(hr.userId, "GET", `/t/${t.slug}/approvals`));
    data(await call(hr.userId, "POST", `/t/${t.slug}/approvals/${task!.taskId}/approve`, {}));
    const forEmp = await latestFor(emp.membershipId);
    await setPushOn(emp.userId);
    expect((await deliverNotification({ db: platformClient(), mailer, push, appUrl: APP_URL }, forEmp.id)).push).toBe(
      0,
    );
    expect(sent).toEqual([token]);

    // Signing out removes the phone's registration.
    data(await call(hr.userId, "DELETE", `/push-devices/${encodeURIComponent(token)}`));
    expect(await withUser(db(), hr.userId, (tx) => tx.pushDevice.count({ where: { userId: hr.userId } }))).toBe(0);
  });
});

/** The earlier test turned push off for requests; turn it back on for this user. */
async function setPushOn(userId: string) {
  data(
    await call(userId, "PUT", `/t/${t.slug}/notification-preferences`, {
      category: "requests",
      channel: "push",
      enabled: true,
    }),
  );
}
