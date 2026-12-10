import {
  type LeaveYear,
  Decimal,
  addDays,
  carriedToExpire,
  carryExpiryDate,
  grantsBetween,
  leaveYearOf,
  monthEnd,
  monthlyAccrual,
  nextLeaveYear,
  round4,
  yearEnd,
} from "@dmhr/business-logic";
import { Prisma, type Tx } from "@dmhr/database";
import {
  type LeaveEmployee,
  type LeavePolicies,
  basisOn,
  employedOn,
  firstAssignmentDate,
  policyOn,
  yearOf,
} from "./employee";

/**
 * Balances and the ledger (CALCULATIONS §6.1–6.2). The ledger is append-only and the balance row
 * of a leave year is its sum, written in the same transaction. Every change takes the balance
 * row FOR UPDATE first, rows of one employee and type always in leave-year order, so two
 * requests (or a request and the daily job) can't both spend the same days (MODULES I AC3).
 * Entries carry an idempotency key, so the daily job and imports are safe to run twice.
 */

const iso = (d: Date) => d.toISOString().slice(0, 10);
const dec = (v: { toString(): string } | null | undefined) => new Decimal(v ? v.toString() : 0);

export type LedgerKind =
  | "opening"
  | "accrual"
  | "usage"
  | "usage_reversal"
  | "adjustment"
  | "carry_forward"
  | "expiry"
  | "encashment"
  | "overtime_credit";

export type BalanceRow = {
  id: string;
  leaveYearStart: string;
  balance: Decimal;
  pending: Decimal;
  accruedThrough: string | null;
  closed: boolean;
};

type RawBalance = {
  id: string;
  leave_year_start: Date;
  balance: { toString(): string };
  pending: { toString(): string };
  accrued_through: Date | null;
  closed: boolean;
};

const toRow = (r: RawBalance): BalanceRow => ({
  id: r.id,
  leaveYearStart: iso(r.leave_year_start),
  balance: dec(r.balance),
  pending: dec(r.pending),
  accruedThrough: r.accrued_through ? iso(r.accrued_through) : null,
  closed: r.closed,
});

/**
 * Takes the balance rows of the given leave years FOR UPDATE, creating any that don't exist
 * yet, in leave-year order. Returns them by leave-year start.
 */
export async function lockBalances(
  tx: Tx,
  tenantId: string,
  employeeId: string,
  leaveTypeId: string,
  yearStarts: readonly string[],
): Promise<Map<string, BalanceRow>> {
  const out = new Map<string, BalanceRow>();
  for (const start of [...new Set(yearStarts)].sort()) {
    await tx.$executeRaw`
      INSERT INTO leave_balance (tenant_id, id, employee_id, leave_type_id, leave_year_start, updated_at)
      VALUES (${tenantId}::uuid, gen_random_uuid(), ${employeeId}::uuid, ${leaveTypeId}::uuid, ${start}::date, now())
      ON CONFLICT (tenant_id, employee_id, leave_type_id, leave_year_start) DO NOTHING`;
    const rows = await tx.$queryRaw<RawBalance[]>`
      SELECT id::text AS id, leave_year_start, balance, pending, accrued_through, closed
        FROM leave_balance
       WHERE tenant_id = ${tenantId}::uuid AND employee_id = ${employeeId}::uuid
         AND leave_type_id = ${leaveTypeId}::uuid AND leave_year_start = ${start}::date
         FOR UPDATE`;
    out.set(start, toRow(rows[0]!));
  }
  return out;
}

/** The balance rows of one employee and type, without a lock. */
export async function readBalances(
  tx: Tx,
  tenantId: string,
  employeeId: string,
  leaveTypeId: string,
): Promise<BalanceRow[]> {
  const rows = await tx.$queryRaw<RawBalance[]>`
    SELECT id::text AS id, leave_year_start, balance, pending, accrued_through, closed
      FROM leave_balance
     WHERE tenant_id = ${tenantId}::uuid AND employee_id = ${employeeId}::uuid AND leave_type_id = ${leaveTypeId}::uuid
     ORDER BY leave_year_start`;
  return rows.map(toRow);
}

export type LedgerEntryInput = {
  kind: LedgerKind;
  /** Days, or hours for hourly types; never zero. */
  amount: Decimal;
  entryDate: string;
  sourceType?: string | null;
  sourceId?: string | null;
  idempotencyKey?: string | null;
  note?: string | null;
  createdBy?: string | null;
};

/**
 * Writes one ledger entry to a locked balance row and moves the row's balance by its amount.
 * An entry whose idempotency key was already written is skipped: returns null.
 */
export async function postEntry(
  tx: Tx,
  tenantId: string,
  employeeId: string,
  leaveTypeId: string,
  row: BalanceRow,
  entry: LedgerEntryInput,
): Promise<string | null> {
  const amount = round4(entry.amount);
  if (amount.isZero()) return null;
  const inserted = await tx.$queryRaw<{ id: string }[]>`
    INSERT INTO leave_ledger_entry
      (tenant_id, id, employee_id, leave_type_id, leave_year_start, entry_date, kind, amount,
       source_type, source_id, idempotency_key, note, created_by)
    VALUES (${tenantId}::uuid, gen_random_uuid(), ${employeeId}::uuid, ${leaveTypeId}::uuid, ${row.leaveYearStart}::date,
            ${entry.entryDate}::date, ${entry.kind}::leave_ledger_kind, ${amount.toFixed(4)}::numeric,
            ${entry.sourceType ?? null}, ${entry.sourceId ?? null}::uuid, ${entry.idempotencyKey ?? null},
            ${entry.note ?? null}, ${entry.createdBy ?? null}::uuid)
    ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
    RETURNING id::text AS id`;
  if (inserted.length === 0) return null;
  await tx.$executeRaw`
    UPDATE leave_balance SET balance = balance + ${amount.toFixed(4)}::numeric, version = version + 1, updated_at = now()
     WHERE tenant_id = ${tenantId}::uuid AND id = ${row.id}::uuid`;
  row.balance = row.balance.plus(amount);
  return inserted[0]!.id;
}

/** Moves the days reserved by pending requests on a locked row (MODULES I business rules). */
export async function movePending(tx: Tx, tenantId: string, row: BalanceRow, delta: Decimal): Promise<void> {
  const amount = round4(delta);
  if (amount.isZero()) return;
  await tx.$executeRaw`
    UPDATE leave_balance SET pending = pending + ${amount.toFixed(4)}::numeric, version = version + 1, updated_at = now()
     WHERE tenant_id = ${tenantId}::uuid AND id = ${row.id}::uuid`;
  row.pending = row.pending.plus(amount);
}

// --- Accrual -----------------------------------------------------------------------------

export type Earned = {
  kind: "accrual";
  /** The last day of the month (or of the part of it) it was earned in. */
  date: string;
  yearStart: string;
  amount: Decimal;
  idempotencyKey: string;
};

/**
 * What the policies earn the employee from `from` to `to` (both included): one monthly-accrual
 * entry per month and leave year (LV-01, LV-02), and the anniversary or up-front grants. Each
 * date takes the policy version that applies to the employee on it.
 */
export function earnedBetween(
  emp: LeaveEmployee,
  leaveTypeId: string,
  policies: LeavePolicies,
  from: string,
  to: string,
): Earned[] {
  const service = emp.service;
  if (!service) return [];
  const lo = from < service.hireDate ? service.hireDate : from;
  const hi = service.lastDay !== null && service.lastDay < to ? service.lastDay : to;
  const out: Earned[] = [];
  for (let start = lo; start <= hi; start = addDays(monthEnd(start), 1)) {
    const end = monthEnd(start) < hi ? monthEnd(start) : hi;
    const monthly = new Map<string, Decimal>();
    for (const seg of segments(emp, policies, start, end)) {
      if (seg.version === null) continue;
      const basis = basisOn(emp, seg.from);
      const method = seg.version.accrualMethod;
      if (method === "monthly") {
        for (const [year, amount] of monthlyAccrual(seg.version.steps, service, basis, seg.from, seg.to))
          monthly.set(year, (monthly.get(year) ?? new Decimal(0)).plus(amount));
      } else if (method === "anniversary" || method === "upfront") {
        for (const g of grantsBetween(method, seg.version.steps, service, basis, seg.from, seg.to)) {
          if (g.amount.isZero()) continue;
          out.push({
            kind: "accrual",
            date: g.date,
            yearStart: g.yearStart,
            amount: g.amount,
            idempotencyKey: `grant:${emp.employeeId}:${leaveTypeId}:${g.date}`,
          });
        }
      }
    }
    for (const [year, amount] of [...monthly].sort(([a], [b]) => a.localeCompare(b))) {
      const rounded = round4(amount);
      if (rounded.isZero()) continue;
      out.push({
        kind: "accrual",
        date: end,
        yearStart: year,
        amount: rounded,
        idempotencyKey: `accrual:${emp.employeeId}:${leaveTypeId}:${year}:${start.slice(0, 7)}`,
      });
    }
  }
  return out;
}

/** Consecutive dates with the same policy version. */
function segments(emp: LeaveEmployee, policies: LeavePolicies, from: string, to: string) {
  const out: { from: string; to: string; version: ReturnType<typeof policyOn> }[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const version = employedOn(emp, d) ? policyOn(emp, policies, d) : null;
    const last = out.at(-1);
    if (last && last.version?.id === version?.id && addDays(last.to, 1) === d) last.to = d;
    else out.push({ from: d, to: d, version });
  }
  return out;
}

/** The day after the last one accrued, or where accrual can first start. */
function accrualStart(emp: LeaveEmployee, policies: LeavePolicies, rows: readonly BalanceRow[]): string | null {
  let progress: string | null = null;
  for (const r of rows)
    if (r.accruedThrough && (progress === null || r.accruedThrough > progress)) progress = r.accruedThrough;
  if (progress) return addDays(progress, 1);
  const first = firstAssignmentDate(policies);
  if (!first || !emp.service) return null;
  return first > emp.service.hireDate ? first : emp.service.hireDate;
}

/**
 * Accrual is posted for whole months once they are over (the daily job); a leaver's last month
 * is posted once their last day has passed. Before that, the days earned so far show in the
 * projected balance only.
 */
export function accrualPostableThrough(emp: LeaveEmployee, today: string): string {
  const lastMonth = addDays(`${today.slice(0, 7)}-01`, -1);
  const last = emp.service?.lastDay ?? null;
  if (last !== null && last < today) return last > lastMonth ? last : lastMonth;
  return lastMonth;
}

export type SyncResult = { posted: number };

/** Posts the accrual that is due (idempotent). */
export async function postDueAccrual(
  tx: Tx,
  emp: LeaveEmployee,
  leaveTypeId: string,
  policies: LeavePolicies,
  today: string,
): Promise<SyncResult> {
  const rows = await readBalances(tx, emp.tenantId, emp.employeeId, leaveTypeId);
  const start = accrualStart(emp, policies, rows);
  const through = accrualPostableThrough(emp, today);
  if (start === null || start > through) return { posted: 0 };
  const earned = earnedBetween(emp, leaveTypeId, policies, start, through);
  const throughYear = yearOf(emp, through);
  const locked = await lockBalances(tx, emp.tenantId, emp.employeeId, leaveTypeId, [
    ...earned.map((e) => e.yearStart),
    ...(throughYear ? [throughYear.start] : []),
  ]);
  let posted = 0;
  for (const e of earned) {
    const id = await postEntry(tx, emp.tenantId, emp.employeeId, leaveTypeId, locked.get(e.yearStart)!, {
      kind: e.kind,
      amount: e.amount,
      entryDate: e.date,
      idempotencyKey: e.idempotencyKey,
    });
    if (id) posted += 1;
  }
  if (throughYear) {
    const row = locked.get(throughYear.start)!;
    await tx.$executeRaw`
      UPDATE leave_balance SET accrued_through = ${through}::date, version = version + 1, updated_at = now()
       WHERE tenant_id = ${emp.tenantId}::uuid AND id = ${row.id}::uuid`;
    row.accruedThrough = through;
  }
  return { posted };
}

// --- Year end (CALCULATIONS §6.2) -----------------------------------------------------------

/** The leave year that starts on `start`. */
export function yearStartingOn(emp: LeaveEmployee, start: string): LeaveYear {
  return leaveYearOf(start, basisOn(emp, start), emp.service!.hireDate);
}

/**
 * Closes leave years that are over (LV-04): what is left carries into the next year up to the
 * policy's cap, the rest expires or is marked for encashment. A year closes once its accrual
 * is posted and no request still waits on it; a leaver's years stay open for the final
 * settlement. Then carried days past their expiry date expire.
 */
export async function closeYears(
  tx: Tx,
  emp: LeaveEmployee,
  leaveTypeId: string,
  policies: LeavePolicies,
  today: string,
): Promise<{ closed: number; expired: number }> {
  const service = emp.service;
  if (!service || (service.lastDay !== null && service.lastDay < today)) return { closed: 0, expired: 0 };
  let closed = 0;
  let expired = 0;
  const rows = await readBalances(tx, emp.tenantId, emp.employeeId, leaveTypeId);
  let progress: string | null = null;
  for (const r of rows)
    if (r.accruedThrough && (progress === null || r.accruedThrough > progress)) progress = r.accruedThrough;
  const accrues = firstAssignmentDate(policies) !== null;

  for (const candidate of rows) {
    if (candidate.closed || candidate.leaveYearStart < service.hireDate) continue;
    const year = yearStartingOn(emp, candidate.leaveYearStart);
    if (year.end >= today) continue;
    if (accrues && (progress === null || progress < year.end)) continue;
    const next = nextLeaveYear(year, basisOn(emp, year.end), service.hireDate);
    const locked = await lockBalances(tx, emp.tenantId, emp.employeeId, leaveTypeId, [year.start, next.start]);
    const row = locked.get(year.start)!;
    const into = locked.get(next.start)!;
    if (row.closed || !row.pending.isZero()) continue;
    const version = policyOn(emp, policies, year.end);
    const result = yearEnd(row.balance, version?.carryForwardCap ?? null, version?.excessAction ?? "expire");
    const base = { sourceType: "leave_balance", sourceId: row.id };
    if (!result.carry.isZero()) {
      await postEntry(tx, emp.tenantId, emp.employeeId, leaveTypeId, row, {
        ...base,
        kind: "carry_forward",
        amount: result.carry.neg(),
        entryDate: year.end,
        idempotencyKey: `carry-out:${row.id}`,
      });
      await postEntry(tx, emp.tenantId, emp.employeeId, leaveTypeId, into, {
        ...base,
        kind: "carry_forward",
        amount: result.carry,
        entryDate: next.start,
        idempotencyKey: `carry-in:${row.id}`,
      });
    }
    if (!result.expire.isZero())
      await postEntry(tx, emp.tenantId, emp.employeeId, leaveTypeId, row, {
        ...base,
        kind: "expiry",
        amount: result.expire.neg(),
        entryDate: year.end,
        idempotencyKey: `year-expiry:${row.id}`,
      });
    if (!result.encash.isZero())
      await postEntry(tx, emp.tenantId, emp.employeeId, leaveTypeId, row, {
        ...base,
        kind: "encashment",
        amount: result.encash.neg(),
        entryDate: year.end,
        idempotencyKey: `year-encash:${row.id}`,
      });
    await tx.$executeRaw`
      UPDATE leave_balance SET closed = true, version = version + 1, updated_at = now()
       WHERE tenant_id = ${emp.tenantId}::uuid AND id = ${row.id}::uuid`;
    row.closed = true;
    closed += 1;
  }

  // Carried days that expire some months into the year they were carried into.
  for (const r of await readBalances(tx, emp.tenantId, emp.employeeId, leaveTypeId)) {
    if (r.closed || r.leaveYearStart < service.hireDate) continue;
    const version = policyOn(emp, policies, r.leaveYearStart);
    if (!version?.carryExpiryMonths) continue;
    const expiry = carryExpiryDate(r.leaveYearStart, version.carryExpiryMonths);
    if (expiry > today) continue;
    const sums = await tx.$queryRaw<{ carried: unknown; used: unknown }[]>`
      SELECT coalesce(sum(amount) FILTER (WHERE kind = 'carry_forward' AND amount > 0), 0) AS carried,
             coalesce(-sum(amount) FILTER (WHERE kind IN ('usage', 'usage_reversal') AND entry_date < ${expiry}::date), 0) AS used
        FROM leave_ledger_entry
       WHERE tenant_id = ${emp.tenantId}::uuid AND employee_id = ${emp.employeeId}::uuid
         AND leave_type_id = ${leaveTypeId}::uuid AND leave_year_start = ${r.leaveYearStart}::date`;
    const carried = dec(sums[0]?.carried as Decimal);
    if (carried.lte(0)) continue;
    const amount = carriedToExpire(carried, dec(sums[0]?.used as Decimal));
    if (amount.isZero()) continue;
    const locked = await lockBalances(tx, emp.tenantId, emp.employeeId, leaveTypeId, [r.leaveYearStart]);
    const id = await postEntry(tx, emp.tenantId, emp.employeeId, leaveTypeId, locked.get(r.leaveYearStart)!, {
      kind: "expiry",
      amount: amount.neg(),
      entryDate: expiry,
      sourceType: "leave_balance",
      sourceId: r.id,
      idempotencyKey: `carry-expiry:${r.id}`,
      note: "carried",
    });
    if (id) expired += 1;
  }
  return { closed, expired };
}

// --- Projection (D55) -----------------------------------------------------------------------

export type Projection = {
  yearStart: string;
  /** The ledger sum of the year. */
  balance: Decimal;
  /** Reserved by pending requests. */
  pending: Decimal;
  /** Earned by `asOf` inside the year but not posted yet. */
  unposted: Decimal;
  /** Carried in from the year before, when that year isn't closed yet. */
  carryIn: Decimal;
  /** balance + unposted + carryIn − pending. */
  available: Decimal;
};

/**
 * The balance of the leave year `asOf` falls in, projected to `asOf` (D55): what is posted, plus
 * what the policies will have earned by then inside the year, less what pending requests hold.
 * When the year before isn't closed yet, what it will carry over counts too. `rows` may be the
 * locked rows of the caller; `exclude` takes days a pending request holds back out of pending
 * (the approval-time re-check of that request).
 */
export function projectYear(
  emp: LeaveEmployee,
  leaveTypeId: string,
  policies: LeavePolicies,
  rows: readonly BalanceRow[],
  asOf: string,
  exclude: Map<string, Decimal> = new Map(),
): Projection | null {
  const service = emp.service;
  const year = yearOf(emp, asOf);
  if (!service || !year) return null;
  const zero = new Decimal(0);
  const byStart = new Map(rows.map((r) => [r.leaveYearStart, r]));
  const start = accrualStart(emp, policies, rows);
  const earnedIn = (y: LeaveYear, to: string) =>
    start === null || start > to
      ? zero
      : earnedBetween(emp, leaveTypeId, policies, start > y.start ? start : y.start, to)
          .filter((e) => e.yearStart === y.start)
          .reduce((s, e) => s.plus(e.amount), zero);
  const own = byStart.get(year.start);
  const pendingOf = (r: BalanceRow | undefined, y: string) => (r ? r.pending.minus(exclude.get(y) ?? zero) : zero);

  let carryIn = zero;
  if (year.start > service.hireDate) {
    const prev = leaveYearOf(addDays(year.start, -1), basisOn(emp, addDays(year.start, -1)), service.hireDate);
    const prevRow = byStart.get(prev.start);
    if (prevRow && !prevRow.closed) {
      const remaining = prevRow.balance.plus(earnedIn(prev, prev.end)).minus(pendingOf(prevRow, prev.start));
      const version = policyOn(emp, policies, prev.end);
      carryIn = yearEnd(remaining, version?.carryForwardCap ?? null, version?.excessAction ?? "expire").carry;
    }
  }
  const balance = own?.balance ?? zero;
  const pending = pendingOf(own, year.start);
  const unposted = earnedIn(year, asOf);
  return {
    yearStart: year.start,
    balance,
    pending,
    unposted,
    carryIn,
    available: balance.plus(unposted).plus(carryIn).minus(pending),
  };
}

// --- Reconciliation ------------------------------------------------------------------------

/**
 * Nightly check that every balance row equals the sum of its ledger and that `pending` equals
 * the days of pending requests on it. A row that drifted is set right and reported.
 */
export async function reconcileBalances(tx: Tx, tenantId: string): Promise<{ fixed: number }> {
  const sums = (only: string | null) => tx.$queryRaw<
    { id: string; balance: unknown; pending: unknown; ledger: unknown; held: unknown }[]
  >`
    SELECT b.id::text AS id, b.balance, b.pending,
           coalesce((SELECT sum(l.amount) FROM leave_ledger_entry l
                      WHERE l.tenant_id = b.tenant_id AND l.employee_id = b.employee_id
                        AND l.leave_type_id = b.leave_type_id AND l.leave_year_start = b.leave_year_start), 0) AS ledger,
           coalesce((SELECT sum(d.amount) FROM leave_request r
                       JOIN leave_request_day d ON d.tenant_id = r.tenant_id AND d.request_id = r.id
                       JOIN leave_type t ON t.tenant_id = r.tenant_id AND t.id = r.leave_type_id
                      WHERE r.tenant_id = b.tenant_id AND r.employee_id = b.employee_id AND r.status = 'pending'
                        AND t.uses_balance AND r.leave_type_id = b.leave_type_id
                        AND d.leave_year_start = b.leave_year_start), 0) AS held
      FROM leave_balance b
     WHERE b.tenant_id = ${tenantId}::uuid ${only ? Prisma.sql`AND b.id = ${only}::uuid` : Prisma.empty}
     ${only ? Prisma.sql`FOR UPDATE OF b` : Prisma.empty}`;
  const differs = (r: { balance: unknown; pending: unknown; ledger: unknown; held: unknown }) =>
    !dec(r.balance as Decimal).eq(dec(r.ledger as Decimal)) || !dec(r.pending as Decimal).eq(dec(r.held as Decimal));
  let fixed = 0;
  for (const candidate of (await sums(null)).filter(differs)) {
    // Checked again under the row lock: a request may have been mid-way when the scan ran.
    const [row] = await sums(candidate.id);
    if (!row || !differs(row)) continue;
    await tx.$executeRaw`
      UPDATE leave_balance SET balance = ${String(row.ledger)}::numeric, pending = ${String(row.held)}::numeric,
             version = version + 1, updated_at = now()
       WHERE tenant_id = ${tenantId}::uuid AND id = ${row.id}::uuid`;
    fixed += 1;
  }
  return { fixed };
}
