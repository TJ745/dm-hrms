// Spikes 1 and 3 (ARCHITECTURE §18). Run through spikes/run.ts, which provides the database.
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type DbClient, withTenant } from "../src";
import { PrismaClient } from "./generated/client";

const appUrl = process.env.SPIKE_DATABASE_URL_APP ?? "";
const platformUrl = process.env.SPIKE_DATABASE_URL_PLATFORM ?? "";

// dmhr_app (RLS applies) and dmhr_platform (BYPASSRLS), both through the Neon POOLER.
const app = new PrismaClient({
  adapter: new PrismaPg({ connectionString: appUrl, max: 10, application_name: "spike-app" }),
});
const platform = new PrismaClient({
  adapter: new PrismaPg({ connectionString: platformUrl, max: 2, application_name: "spike-platform" }),
});
// withTenant is typed for the real client; the spike client has the same runtime API.
const appDb = app as unknown as DbClient;
type SpikeTx = Parameters<Parameters<typeof app.$transaction>[0]>[0];
const as = (tx: unknown) => tx as SpikeTx;

const ids = {
  A: "",
  B: "",
  deptA: "",
  deptB: "",
  empA: "",
};

beforeAll(async () => {
  const a = await platform.tenant.create({ data: { slug: "sahm" } });
  const b = await platform.tenant.create({ data: { slug: "other" } });
  ids.A = a.id;
  ids.B = b.id;
  ids.deptA = (await platform.department.create({ data: { tenantId: a.id, name: "Finance" } })).id;
  ids.deptB = (await platform.department.create({ data: { tenantId: b.id, name: "Ops" } })).id;
  ids.empA = (
    await platform.employee.create({ data: { tenantId: a.id, number: "SHM-0001", departmentId: ids.deptA } })
  ).id;
  await platform.employee.create({ data: { tenantId: b.id, number: "OTH-0001", departmentId: ids.deptB } });
});

afterAll(async () => {
  await app.$disconnect();
  await platform.$disconnect();
});

describe("spike 1: Prisma 7 + adapter-pg + interactive transactions + set_config through the Neon pooler", () => {
  it("connects through the pooler", () => {
    expect(new URL(appUrl).hostname).toContain("-pooler");
  });

  it("shows a tenant only its own rows", async () => {
    const rows = await withTenant(appDb, { tenantId: ids.A, userId: null }, (tx) => as(tx).employee.findMany());
    expect(rows.map((r) => r.tenantId)).toEqual([ids.A]);
  });

  it("fails closed: no tenant set means no rows", async () => {
    expect(await app.employee.count()).toBe(0);
    expect(await app.tenant.count()).toBe(0);
  });

  it("refuses writes into another tenant (WITH CHECK)", async () => {
    await expect(
      withTenant(appDb, { tenantId: ids.A, userId: null }, (tx) =>
        as(tx).department.create({ data: { tenantId: ids.B, name: "Sneaky" } }),
      ),
    ).rejects.toThrow(/row-level security/i);
  });

  it("never leaks the tenant setting across pooled connections under concurrency", async () => {
    const runs = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? ids.A : ids.B));
    const seen = await Promise.all(
      runs.map((tenantId) =>
        withTenant(appDb, { tenantId, userId: null }, async (tx) => {
          const rows = await as(tx).employee.findMany({ select: { tenantId: true } });
          await new Promise((r) => setTimeout(r, Math.random() * 30));
          const again = await as(tx).$queryRaw<{ t: string }[]>`SELECT current_setting('app.tenant_id', true) AS t`;
          return { tenantId, rows: rows.map((r) => r.tenantId), setting: again[0]?.t };
        }),
      ),
    );
    for (const s of seen) {
      expect(s.rows.every((t) => t === s.tenantId)).toBe(true);
      expect(s.setting).toBe(s.tenantId);
    }
    // After the transactions, connections returned to the pool carry no tenant.
    const after = await Promise.all(
      Array.from(
        { length: 20 },
        () => app.$queryRaw<{ t: string | null }[]>`SELECT current_setting('app.tenant_id', true) AS t`,
      ),
    );
    for (const r of after) expect(r[0]?.t ?? "").toBe("");
  });
});

describe("spike 3: composite foreign keys sharing tenant_id", () => {
  it("rejects a reference to another tenant's row, even with RLS bypassed", async () => {
    await expect(
      platform.employee.create({ data: { tenantId: ids.A, number: "SHM-0099", departmentId: ids.deptB } }),
    ).rejects.toThrow(/foreign key/i);
  });

  it("creates through scalar (unchecked) input with the shared tenant_id", async () => {
    const e = await withTenant(appDb, { tenantId: ids.A, userId: null }, (tx) =>
      as(tx).employee.create({
        data: { tenantId: ids.A, number: "SHM-0002", departmentId: ids.deptA, managerId: ids.empA },
      }),
    );
    expect(e.managerId).toBe(ids.empA);
  });

  it("creates through relation connect on composite keys", async () => {
    const e = await withTenant(appDb, { tenantId: ids.A, userId: null }, (tx) =>
      as(tx).employee.create({
        data: {
          number: "SHM-0003",
          tenant: { connect: { id: ids.A } },
          department: { connect: { tenantId_id: { tenantId: ids.A, id: ids.deptA } } },
        },
      }),
    );
    expect(e.departmentId).toBe(ids.deptA);
  });

  it("restricts deleting a department that still has employees", async () => {
    await expect(
      withTenant(appDb, { tenantId: ids.A, userId: null }, (tx) =>
        as(tx).department.delete({ where: { id: ids.deptA } }),
      ),
    ).rejects.toThrow(/foreign key|constraint/i);
  });
});

describe("spike 2: hand-written SQL objects behave as designed", () => {
  it("partial unique index: numbers unique among active employees only", async () => {
    await platform.employee.update({ where: { id: ids.empA }, data: { status: "terminated" } });
    await platform.employee.create({ data: { tenantId: ids.A, number: "SHM-0001" } }); // reuse allowed after termination
    await expect(platform.employee.create({ data: { tenantId: ids.A, number: "SHM-0001" } })).rejects.toThrow(
      /unique/i,
    );
  });

  it("exclusion constraint: no overlapping effective-dated rows", async () => {
    const base = { tenantId: ids.A, employeeId: ids.empA };
    await platform.salary.create({
      data: { ...base, effectiveFrom: new Date("2026-01-01"), effectiveTo: new Date("2026-04-01"), amount: "10000" },
    });
    await platform.salary.create({ data: { ...base, effectiveFrom: new Date("2026-04-01"), amount: "11000" } }); // touching is fine
    await expect(
      platform.salary.create({ data: { ...base, effectiveFrom: new Date("2026-03-01"), amount: "12000" } }),
    ).rejects.toThrow(/salary_no_overlap|exclusion|conflicting/i);
  });

  it("immutability trigger: locked rows can't change", async () => {
    const s = await platform.salary.findFirstOrThrow({ where: { amount: "10000" } });
    await platform.salary.update({ where: { id: s.id }, data: { locked: true } });
    await expect(platform.salary.update({ where: { id: s.id }, data: { amount: "1" } })).rejects.toThrow(/locked/);
    await expect(platform.salary.delete({ where: { id: s.id } })).rejects.toThrow(/locked/);
  });
});
