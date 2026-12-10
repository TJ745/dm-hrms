import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { leaveBalances, leaveLedger } from "@/server/dal/leave/balances";
import { delegateOptions, employeeLeaveRequests, requestableTypes } from "@/server/dal/leave/views";
import type { TenantContext } from "@/server/context";
import { todayOf } from "@/server/dal/employees/access";
import { appDb } from "@/server/db";
import { pageRead } from "@/server/tenant-context";
import { AdjustBalanceDialog, RequestLeaveDialog } from "./leave-forms";
import { BalancesTable, LedgerTable, RequestsTable } from "./parts";

/**
 * One employee's leave: balances (with a type's ledger when chosen), requests, and what the
 * member may do. `employeeId` null is the member's own (self-service).
 */
export async function EmployeeLeave({
  ctx,
  employeeId,
  base,
  requestHref,
  canRequest,
  canAdjust,
  ledgerType,
}: {
  ctx: TenantContext;
  employeeId: string | null;
  /** This page's path, for the ledger links. */
  base: string;
  requestHref: (requestId: string) => string;
  canRequest: boolean;
  canAdjust: boolean;
  ledgerType: string | null;
}) {
  const db = appDb();
  const [balances, requests, types, delegates] = await pageRead(
    Promise.all([
      leaveBalances(db, ctx, employeeId),
      employeeLeaveRequests(db, ctx, employeeId),
      canRequest ? requestableTypes(db, ctx, employeeId) : Promise.resolve([]),
      canRequest ? delegateOptions(db, ctx, employeeId) : Promise.resolve([]),
    ]),
  );
  const shown = ledgerType ? balances.find((b) => b.leaveTypeId === ledgerType && b.usesBalance) : undefined;
  const ledger = shown ? await pageRead(leaveLedger(db, ctx, { employeeId, leaveTypeId: shown.leaveTypeId })) : null;
  const t = await getTranslations("leave");
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const today = todayOf(ctx);
  const name = (o: { nameAr: string; nameEn: string }) => (ar ? o.nameAr : o.nameEn);
  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="bal-h" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="bal-h" className="text-h3 font-semibold">
            {t("balances.title")}
          </h2>
          <div className="flex flex-wrap gap-2">
            {canRequest ? (
              <RequestLeaveDialog
                slug={slug}
                employeeId={employeeId ?? undefined}
                today={today}
                types={types}
                delegates={delegates.map((d) => ({ value: d.id, label: name(d) }))}
              />
            ) : null}
            {canAdjust && employeeId ? (
              <AdjustBalanceDialog
                slug={slug}
                employeeId={employeeId}
                types={balances.filter((b) => b.usesBalance).map((b) => ({ value: b.leaveTypeId, label: name(b) }))}
              />
            ) : null}
          </div>
        </div>
        {balances.length === 0 ? (
          <EmptyState title={t("balances.empty")} />
        ) : (
          <BalancesTable rows={balances} ledgerHref={(b) => `${base}?type=${b.leaveTypeId}#ledger-h`} />
        )}
      </section>

      {shown && ledger ? (
        <section aria-labelledby="ledger-h" className="flex flex-col gap-3">
          <h2 id="ledger-h" className="text-h3 font-semibold">
            {t("ledger.title", { type: name(shown) })}
          </h2>
          {ledger.length === 0 ? (
            <p className="text-muted-foreground">{t("ledger.empty")}</p>
          ) : (
            <LedgerTable entries={ledger} unit={shown.unit} />
          )}
        </section>
      ) : null}

      <section aria-labelledby="req-h" className="flex flex-col gap-3">
        <h2 id="req-h" className="text-h3 font-semibold">
          {t("requests.title")}
        </h2>
        {requests.length === 0 ? (
          <p className="text-muted-foreground">{t("requests.none")}</p>
        ) : (
          <RequestsTable rows={requests} showEmployee={false} hrefOf={(r) => requestHref(r.id)} />
        )}
      </section>
    </div>
  );
}
