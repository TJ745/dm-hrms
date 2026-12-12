// TESTING.md §4 "RLS direct SQL" and §5 "Schema guard": checked with raw SQL as the roles the
// apps use, so a DAL bug or injected SQL still can't cross tenants.
import { IMPLIES, PERMISSION_CODES, type PERMISSIONS, permissionDef } from "@dmhr/permissions";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { uuidv7 } from "../src";

const need = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set: run through \`pnpm test:integration\`.`);
  return v;
};

let app: pg.Pool;
let owner: pg.Pool;
let platform: pg.Pool;

/** Runs statements in one transaction with the given RLS settings, then rolls back unless commit. */
async function inTx<T>(
  pool: pg.Pool,
  settings: { tenant?: string; user?: string },
  fn: (c: pg.PoolClient) => Promise<T>,
  commit = false,
): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)", [
      settings.tenant ?? "",
      settings.user ?? "",
    ]);
    const result = await fn(c);
    await c.query(commit ? "COMMIT" : "ROLLBACK");
    return result;
  } catch (error) {
    await c.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    c.release();
  }
}

/** Every table with a tenant_id column (class T and TM), read from the catalogue. */
async function tenantTables(): Promise<string[]> {
  const { rows } = await owner.query<{ table_name: string }>(`
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables t ON t.table_name = c.table_name AND t.table_schema = c.table_schema
    WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND t.table_type = 'BASE TABLE'
    ORDER BY 1`);
  return rows.map((r) => r.table_name);
}

const tenants: { id: string; user: string; membership: string }[] = [];

beforeAll(async () => {
  app = new pg.Pool({ connectionString: need("DATABASE_URL_APP"), max: 3 });
  owner = new pg.Pool({ connectionString: need("DATABASE_URL_OWNER"), max: 2 });
  platform = new pg.Pool({ connectionString: need("DATABASE_URL_PLATFORM"), max: 2 });

  // Two tenants, each with a member, a role, an audit entry and a notification, written as dmhr_app.
  for (let i = 0; i < 2; i++) {
    const id = uuidv7();
    const user = uuidv7();
    const membership = uuidv7();
    const role = uuidv7();
    await app.query(`INSERT INTO "user" (id, name, email, updated_at) VALUES ($1, 'RLS', $2, now())`, [
      user,
      `rls-${user}@example.com`,
    ]);
    await inTx(
      app,
      { tenant: id, user },
      async (c) => {
        await c.query(
          `INSERT INTO tenant (id, slug, name, status, updated_at) VALUES ($1, $2, 'RLS tenant', 'trialing', now())`,
          [id, `rls-${id.slice(-12)}`],
        );
        await c.query(`INSERT INTO tenant_membership (tenant_id, id, user_id, updated_at) VALUES ($1, $2, $3, now())`, [
          id,
          membership,
          user,
        ]);
        await c.query(
          `INSERT INTO role (tenant_id, id, name_ar, name_en, updated_at) VALUES ($1, $2, 'دور', 'Role', now())`,
          [id, role],
        );
        await c.query(
          `INSERT INTO audit_log (tenant_id, id, actor_type, action, entity_type) VALUES ($1, $2, 'user', 'test.write', 'test')`,
          [id, uuidv7()],
        );
        await c.query(
          `INSERT INTO notification (tenant_id, id, recipient_membership_id, category, event_code) VALUES ($1, $2, $3, 'account', 'test')`,
          [id, uuidv7(), membership],
        );
      },
      true,
    );
    tenants.push({ id, user, membership });
  }
});

afterAll(async () => {
  await Promise.all([app?.end(), owner?.end(), platform?.end()]);
});

describe("schema guard (TESTING §5)", () => {
  it("every tenant table has RLS enabled and forced, a policy and UNIQUE (tenant_id, id)", async () => {
    const tables = await tenantTables();
    // A tripwire: a new tenant table must be added here on purpose (Phases 5–6: 25; Phase 7: 14;
    // Phase 8: 15; Phase 9: 11; Phase 10: 9; Phase 11: 21; Phase 12: 4; Phase 13: 4;
    // Phase 14: 3).
    expect(tables.length).toBe(106);
    const { rows } = await owner.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
      policies: number;
      tenant_unique: boolean;
    }>(
      `
      SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
        (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies,
        EXISTS (
          SELECT 1 FROM pg_index i
          WHERE i.indrelid = c.oid AND i.indisunique AND i.indpred IS NULL
            AND (SELECT array_agg(a.attname ORDER BY a.attname) FROM pg_attribute a
                 WHERE a.attrelid = c.oid AND a.attnum = ANY (i.indkey)) = ARRAY['id', 'tenant_id']::name[]
        ) AS tenant_unique
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = ANY ($1)`,
      [tables],
    );
    for (const r of rows) {
      expect({ table: r.relname, rls: r.relrowsecurity, forced: r.relforcerowsecurity }).toEqual({
        table: r.relname,
        rls: true,
        forced: true,
      });
      expect(r.policies, `${r.relname} has no policy`).toBeGreaterThan(0);
      // outbox_event is insert-only for the app and has no (tenant_id, id) foreign keys pointing at it.
      if (r.relname !== "outbox_event") expect(r.tenant_unique, `${r.relname} lacks UNIQUE (tenant_id, id)`).toBe(true);
    }
  });

  it("class T tables use the tenant_isolation template", async () => {
    const { rows } = await owner.query<{ tablename: string; qual: string; with_check: string }>(
      `SELECT tablename, qual, with_check FROM pg_policies WHERE policyname = 'tenant_isolation'`,
    );
    expect(rows.length).toBeGreaterThanOrEqual(23);
    for (const r of rows) {
      expect(r.qual).toContain("app_tenant()");
      expect(r.with_check).toContain("app_tenant()");
    }
  });

  it("foreign keys between tenant tables are composite (tenant_id, …)", async () => {
    const tables = await tenantTables();
    const { rows } = await owner.query<{ conname: string; src: string; target: string; cols: string[] }>(
      `
      SELECT con.conname, src.relname AS src, tgt.relname AS target,
        (SELECT array_agg(a.attname ORDER BY a.attname) FROM pg_attribute a
         WHERE a.attrelid = con.conrelid AND a.attnum = ANY (con.conkey)) AS cols
      FROM pg_constraint con
      JOIN pg_class src ON src.oid = con.conrelid
      JOIN pg_class tgt ON tgt.oid = con.confrelid
      WHERE con.contype = 'f' AND src.relname = ANY ($1) AND tgt.relname = ANY ($1)`,
      [tables],
    );
    const single = rows.filter((r) => !(r.target === "tenant" && r.cols.length === 1) && !r.cols.includes("tenant_id"));
    expect(single.map((r) => r.conname)).toEqual([]);
  });

  it("the permission table matches the code catalogue (PERMISSIONS §7.6)", async () => {
    const { rows } = await owner.query<{
      code: string;
      module: string;
      sensitive: string | null;
      scope_kind: string;
      implies: string[];
    }>(`SELECT code, module, sensitive, scope_kind, implies FROM permission ORDER BY code`);
    expect(rows.map((r) => r.code)).toEqual([...PERMISSION_CODES].sort());
    for (const r of rows) {
      const def = permissionDef(r.code as keyof typeof PERMISSIONS);
      expect({ code: r.code, module: r.module, sensitive: r.sensitive, scope: r.scope_kind }).toEqual({
        code: r.code,
        module: def.module,
        sensitive: def.sensitive ?? null,
        scope: def.scope ?? "assigned",
      });
      const code = r.code as keyof typeof PERMISSIONS;
      expect({ code, implies: [...r.implies].sort() }).toEqual({ code, implies: [...(IMPLIES[code] ?? [])].sort() });
    }
  });
});

describe("RLS as dmhr_app (TESTING §4)", () => {
  it("with no tenant set, every tenant table returns no rows (fail closed)", async () => {
    for (const table of await tenantTables()) {
      if (table === "outbox_event") continue; // no SELECT grant at all: checked below
      const { rows } = await inTx(app, {}, (c) => c.query(`SELECT count(*)::int AS n FROM "${table}"`));
      expect({ table, n: rows[0].n }).toEqual({ table, n: 0 });
    }
  });

  it("with tenant A set, tenant B's rows are never visible", async () => {
    const [a, b] = tenants;
    for (const table of await tenantTables()) {
      if (table === "outbox_event") continue;
      const { rows } = await inTx(app, { tenant: a!.id }, (c) =>
        c.query(`SELECT count(*)::int AS n FROM "${table}" WHERE tenant_id = $1`, [b!.id]),
      );
      expect({ table, n: rows[0].n }).toEqual({ table, n: 0 });
    }
  });

  it("writing a row for another tenant fails", async () => {
    const [a, b] = tenants;
    await expect(
      inTx(app, { tenant: a!.id }, (c) =>
        c.query(`INSERT INTO role (tenant_id, id, name_ar, name_en, updated_at) VALUES ($1, $2, 'س', 'X', now())`, [
          b!.id,
          uuidv7(),
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
    // Moving a row into another tenant fails too.
    const { rowCount } = await inTx(app, { tenant: a!.id }, (c) =>
      c.query(`UPDATE role SET tenant_id = $1 WHERE tenant_id = $2`, [b!.id, a!.id]).catch((e: Error) => {
        expect(e.message).toMatch(/row-level security|violates foreign key/);
        return { rowCount: 0 };
      }),
    );
    expect(rowCount).toBe(0);
  });

  it("a user sees their own memberships across tenants, and nobody else's", async () => {
    const [a, b] = tenants;
    const own = await inTx(app, { user: a!.user }, (c) => c.query(`SELECT tenant_id FROM tenant_membership`));
    expect(own.rows.map((r) => r.tenant_id)).toEqual([a!.id]);
    const visibleTenants = await inTx(app, { user: a!.user }, (c) => c.query(`SELECT id FROM tenant`));
    expect(visibleTenants.rows.map((r) => r.id)).toEqual([a!.id]);
    const other = await inTx(app, { user: b!.user }, (c) =>
      c.query(`SELECT count(*)::int AS n FROM tenant_membership WHERE tenant_id = $1`, [a!.id]),
    );
    expect(other.rows[0].n).toBe(0);
  });

  it("an empty or garbage setting fails closed instead of erroring into a bypass", async () => {
    const { rows } = await inTx(app, { tenant: "" }, (c) => c.query(`SELECT count(*)::int AS n FROM role`));
    expect(rows[0].n).toBe(0);
  });
});

describe("append-only and least-privilege grants (DATABASE §6)", () => {
  it("audit_log can't be updated or deleted by the app", async () => {
    const [a] = tenants;
    await expect(inTx(app, { tenant: a!.id }, (c) => c.query(`UPDATE audit_log SET action = 'x'`))).rejects.toThrow(
      /permission denied/,
    );
    await expect(inTx(app, { tenant: a!.id }, (c) => c.query(`DELETE FROM audit_log`))).rejects.toThrow(
      /permission denied/,
    );
  });

  it("workflow_action and tenant_access_event are append-only", async () => {
    const [a] = tenants;
    for (const table of ["workflow_action", "tenant_access_event"]) {
      await expect(inTx(app, { tenant: a!.id }, (c) => c.query(`DELETE FROM ${table}`))).rejects.toThrow(
        /permission denied/,
      );
      await expect(inTx(app, { tenant: a!.id }, (c) => c.query(`UPDATE ${table} SET at = now()`))).rejects.toThrow(
        /permission denied/,
      );
    }
  });

  it("the leave ledger is append-only, and requests are never deleted (Phase 10)", async () => {
    const [a] = tenants;
    for (const sql of [
      `UPDATE leave_ledger_entry SET note = 'x'`,
      `DELETE FROM leave_ledger_entry`,
      `DELETE FROM leave_request`,
      `DELETE FROM leave_balance`,
      `DELETE FROM leave_cancellation`,
    ]) {
      await expect(inTx(app, { tenant: a!.id }, (c) => c.query(sql))).rejects.toThrow(/permission denied/);
    }
  });

  it("the app may write the outbox but never read it; tenant events only for its own tenant", async () => {
    const [a, b] = tenants;
    await inTx(app, { tenant: a!.id }, (c) =>
      c.query(`INSERT INTO outbox_event (tenant_id, id, type, payload) VALUES ($1, $2, 'test', '{}')`, [
        a!.id,
        uuidv7(),
      ]),
    );
    await expect(inTx(app, { tenant: a!.id }, (c) => c.query(`SELECT * FROM outbox_event`))).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      inTx(app, { tenant: a!.id }, (c) =>
        c.query(`INSERT INTO outbox_event (tenant_id, id, type, payload) VALUES ($1, $2, 'test', '{}')`, [
          b!.id,
          uuidv7(),
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
    // Identity events (no tenant) only outside a tenant transaction.
    await inTx(app, {}, (c) =>
      c.query(`INSERT INTO outbox_event (tenant_id, id, type, payload) VALUES (NULL, $1, 'test', '{}')`, [uuidv7()]),
    );
    await expect(
      inTx(app, { tenant: a!.id }, (c) =>
        c.query(`INSERT INTO outbox_event (tenant_id, id, type, payload) VALUES (NULL, $1, 'test', '{}')`, [uuidv7()]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("the app role can't change the schema or skip RLS", async () => {
    await expect(app.query(`CREATE TABLE intruder (id int)`)).rejects.toThrow(/permission denied/);
    await expect(app.query(`ALTER TABLE role DISABLE ROW LEVEL SECURITY`)).rejects.toThrow(/must be owner/);
    const { rows } = await app.query(`SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user`);
    expect(rows[0].rolbypassrls).toBe(false);
  });

  it("the platform role can't write tenant data", async () => {
    const [a] = tenants;
    await expect(platform.query(`UPDATE role SET name_en = 'x' WHERE tenant_id = $1`, [a!.id])).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      platform.query(
        `INSERT INTO audit_log (tenant_id, id, actor_type, action, entity_type) VALUES ($1, $2, 'platform', 'x', 'x')`,
        [a!.id, uuidv7()],
      ),
    ).rejects.toThrow(/permission denied/);
  });
});
