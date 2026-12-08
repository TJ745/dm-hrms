// Phase 6 schema: plan catalogue seed, invoice immutability (DATABASE.md §3.3), platform-only
// tables and the billing grants (DATABASE.md §6). Raw SQL as the roles the apps use.
import { FEATURE_CODES } from "@dmhr/permissions";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { uuidv7 } from "../src";

const need = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set: run through \`pnpm test:integration\`.`);
  return v;
};

let app: pg.Pool;
let platform: pg.Pool;
const tenantA = uuidv7();
const tenantB = uuidv7();
let trialVersion: string;

async function asTenant<T>(tenantId: string, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await app.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (error) {
    await c.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    c.release();
  }
}

/** A draft invoice with one line, issued unless `draft`. Written as the platform role, like @dmhr/billing. */
async function invoice(tenantId: string, opts: { draft?: boolean } = {}): Promise<string> {
  const id = uuidv7();
  const party = JSON.stringify({ name: "x" });
  await platform.query(
    `INSERT INTO invoice (tenant_id, id, number, reason, period_start, period_end, subtotal, vat_rate,
       vat_amount, total, seller, buyer, zatca_uuid)
     VALUES ($1, $2, $3, 'renewal', now(), now() + interval '1 month', 100, 15, 15, 115, $4, $4, gen_random_uuid())`,
    [tenantId, id, `T-${id}`, party],
  );
  await platform.query(
    `INSERT INTO invoice_line (tenant_id, id, invoice_id, position, description_ar, description_en, quantity,
       unit_price, amount, vat_amount) VALUES ($1, $2, $3, 1, 'خطة', 'Plan', 4, 25, 100, 15)`,
    [tenantId, uuidv7(), id],
  );
  if (!opts.draft) await platform.query(`UPDATE invoice SET status = 'issued', issued_at = now() WHERE id = $1`, [id]);
  return id;
}

beforeAll(async () => {
  app = new pg.Pool({ connectionString: need("DATABASE_URL_APP"), max: 2 });
  platform = new pg.Pool({ connectionString: need("DATABASE_URL_PLATFORM"), max: 2 });
  const { rows } = await platform.query<{ id: string }>(
    `SELECT v.id FROM plan_version v JOIN plan p ON p.id = v.plan_id WHERE p.is_trial_plan`,
  );
  trialVersion = rows[0]!.id;
  for (const [i, id] of [tenantA, tenantB].entries()) {
    await asTenant(id, async (c) => {
      await c.query(`INSERT INTO tenant (id, slug, name, updated_at) VALUES ($1, $2, 'Billing test', now())`, [
        id,
        `billing-${i}-${id.slice(-8)}`,
      ]);
      await c.query(
        `INSERT INTO subscription (tenant_id, id, plan_version_id, updated_at) VALUES ($1, $2, $3, now())`,
        [id, uuidv7(), trialVersion],
      );
    });
  }
});

afterAll(async () => {
  await Promise.all([app?.end(), platform?.end()]);
});

describe("plan catalogue seed (D36)", () => {
  it("the feature table matches FEATURE_CODES", async () => {
    const { rows } = await app.query<{ code: string }>(`SELECT code FROM feature ORDER BY sort`);
    expect(rows.map((r) => r.code)).toEqual(FEATURE_CODES);
  });

  it("seeds three published plans; payroll, loans and settlements from Professional up", async () => {
    const { rows } = await app.query<{ code: string; trial: boolean; features: string[] }>(`
      SELECT p.code, p.is_trial_plan AS trial,
        array(SELECT feature_code FROM plan_feature f WHERE f.plan_version_id = v.id ORDER BY 1) AS features
      FROM plan p JOIN plan_version v ON v.plan_id = p.id AND v.published_at IS NOT NULL ORDER BY p.sort`);
    expect(rows.map((r) => [r.code, r.trial])).toEqual([
      ["essentials", false],
      ["professional", false],
      ["enterprise", true],
    ]);
    expect(rows[0]!.features).not.toContain("payroll");
    expect(rows[1]!.features).toEqual(expect.arrayContaining(["payroll", "loans", "settlements"]));
    expect(rows[2]!.features).toHaveLength(FEATURE_CODES.length);
  });

  it("allows only one trial plan", async () => {
    await expect(platform.query(`UPDATE plan SET is_trial_plan = true WHERE code = 'essentials'`)).rejects.toThrow(
      /plan_one_trial_plan_key/,
    );
  });
});

describe("invoice immutability (DATABASE.md §3.3)", () => {
  it("a draft may change; an issued invoice may only be paid or voided", async () => {
    const draft = await invoice(tenantA, { draft: true });
    await platform.query(`UPDATE invoice SET due_at = now() WHERE id = $1`, [draft]);
    await platform.query(
      `INSERT INTO invoice_line (tenant_id, id, invoice_id, position, description_ar, description_en, quantity,
         unit_price, amount, vat_amount) VALUES ($1, $2, $3, 2, 'x', 'x', 1, 1, 1, 0)`,
      [tenantA, uuidv7(), draft],
    );

    const id = await invoice(tenantA);
    await expect(platform.query(`UPDATE invoice SET subtotal = 1, total = 16 WHERE id = $1`, [id])).rejects.toThrow(
      /cannot be changed/,
    );
    await expect(platform.query(`UPDATE invoice SET buyer = '{}' WHERE id = $1`, [id])).rejects.toThrow(
      /cannot be changed/,
    );
    await expect(platform.query(`UPDATE invoice SET status = 'draft' WHERE id = $1`, [id])).rejects.toThrow(
      /cannot go from issued to draft/,
    );
    // Lines are never updated (no grant); adding one to an issued invoice is stopped by the trigger.
    await expect(platform.query(`UPDATE invoice_line SET amount = 1 WHERE invoice_id = $1`, [id])).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      platform.query(
        `INSERT INTO invoice_line (tenant_id, id, invoice_id, position, description_ar, description_en, quantity,
           unit_price, amount, vat_amount) VALUES ($1, $2, $3, 2, 'x', 'x', 1, 1, 1, 0)`,
        [tenantA, uuidv7(), id],
      ),
    ).rejects.toThrow(/cannot change after issue/);

    await platform.query(`UPDATE invoice SET status = 'paid', paid_at = now() WHERE id = $1`, [id]);
    await expect(
      platform.query(`UPDATE invoice SET status = 'void', paid_at = NULL WHERE id = $1`, [id]),
    ).rejects.toThrow(/cannot go from paid to void/);
  });

  it("nobody but the schema owner may delete invoices", async () => {
    const id = await invoice(tenantA);
    await expect(platform.query(`DELETE FROM invoice WHERE id = $1`, [id])).rejects.toThrow(/permission denied/);
  });

  it("ZATCA fields freeze once cleared", async () => {
    const id = await invoice(tenantA);
    await platform.query(
      `UPDATE invoice SET zatca_status = 'rejected', zatca_icv = 1, zatca_hash = 'a', zatca_attempts = 1 WHERE id = $1`,
      [id],
    );
    await platform.query(
      `UPDATE invoice SET zatca_status = 'cleared', zatca_icv = 2, zatca_hash = 'b', zatca_cleared_at = now() WHERE id = $1`,
      [id],
    );
    await expect(platform.query(`UPDATE invoice SET zatca_hash = 'c' WHERE id = $1`, [id])).rejects.toThrow(
      /cleared by ZATCA/,
    );
    // the PDF can still be attached after clearance
    await platform.query(`UPDATE invoice SET pdf_key = 'k' WHERE id = $1`, [id]);
  });

  it("checks totals and credit-note references", async () => {
    await expect(
      platform.query(
        `INSERT INTO invoice (tenant_id, id, number, reason, period_start, period_end, subtotal, vat_rate,
           vat_amount, total, seller, buyer, zatca_uuid)
         VALUES ($1, $2, 'BAD-1', 'renewal', now(), now(), 100, 15, 15, 114, '{}', '{}', gen_random_uuid())`,
        [tenantA, uuidv7()],
      ),
    ).rejects.toThrow(/invoice_amounts_check/);
    await expect(
      platform.query(
        `INSERT INTO invoice (tenant_id, id, kind, number, reason, period_start, period_end, subtotal, vat_rate,
           vat_amount, total, seller, buyer, zatca_uuid)
         VALUES ($1, $2, 'credit_note', 'BAD-2', 'plan_change', now(), now(), 1, 15, 0, 1, '{}', '{}', gen_random_uuid())`,
        [tenantA, uuidv7()],
      ),
    ).rejects.toThrow(/invoice_amounts_check/);
  });
});

describe("billing grants (DATABASE.md §6)", () => {
  it("the app reads its own invoices only, and can't write billing records", async () => {
    const id = await invoice(tenantB);
    const seen = await asTenant(tenantA, (c) => c.query(`SELECT count(*)::int AS n FROM invoice WHERE id = $1`, [id]));
    expect(seen.rows[0].n).toBe(0);
    const own = await asTenant(tenantB, (c) => c.query(`SELECT count(*)::int AS n FROM invoice WHERE id = $1`, [id]));
    expect(own.rows[0].n).toBe(1);
    await expect(
      asTenant(tenantB, (c) => c.query(`UPDATE invoice SET pdf_key = 'x' WHERE id = $1`, [id])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asTenant(tenantB, (c) => c.query(`UPDATE subscription SET status = 'active' WHERE tenant_id = $1`, [tenantB])),
    ).rejects.toThrow(/permission denied/);
    await expect(
      asTenant(tenantB, (c) =>
        c.query(
          `INSERT INTO tenant_feature_override (tenant_id, id, feature_code, enabled, reason)
                 VALUES ($1, $2, 'payroll', true, 'x')`,
          [tenantB, uuidv7()],
        ),
      ),
    ).rejects.toThrow(/permission denied/);
  });

  it("platform tables are invisible to the app", async () => {
    for (const table of [
      "platform_admin",
      "platform_setting",
      "platform_audit_log",
      "payment_webhook_event",
      "zatca_egs",
      "document_counter",
    ]) {
      await expect(app.query(`SELECT 1 FROM "${table}" LIMIT 1`), table).rejects.toThrow(/permission denied/);
    }
  });

  it("the platform audit log is append-only", async () => {
    const id = uuidv7();
    await platform.query(`INSERT INTO platform_audit_log (id, action) VALUES ($1, 'test')`, [id]);
    await expect(platform.query(`UPDATE platform_audit_log SET action = 'x' WHERE id = $1`, [id])).rejects.toThrow(
      /permission denied/,
    );
    await expect(platform.query(`DELETE FROM platform_audit_log WHERE id = $1`, [id])).rejects.toThrow(
      /permission denied/,
    );
  });

  it("the plan catalogue is read-only to the app", async () => {
    await expect(app.query(`UPDATE plan_version SET monthly_price = 0`)).rejects.toThrow(/permission denied/);
  });
});
