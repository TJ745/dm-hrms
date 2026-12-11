import { SETTLEMENT_STATUSES } from "@dmhr/validation";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { Pager } from "@/components/pager";
import { SETTLEMENTS_PAGE, listLeavers, listSettlements } from "@/server/dal/settlements/settlements";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { SettlementStatusBadge } from "./parts";
import { CalculateDialog } from "./settlement-forms";
import { settlementTabs } from "./tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settlements"))("title") };
}

/** Leavers waiting for a settlement, and the settlements of the employees in reach (MODULES L). */
export default async function SettlementsPage({ params, searchParams }: PageProps<"/[tenantSlug]/settlements">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!settlementTabs(ctx).list) notFound();
  const sp = await searchParams;
  const status =
    typeof sp.status === "string" && (SETTLEMENT_STATUSES as readonly string[]).includes(sp.status) ? sp.status : null;
  const page = Math.max(1, Number(sp.page) || 1);
  const db = appDb();
  const [leavers, { rows, total }] = await Promise.all([
    pageRead(listLeavers(db, ctx)),
    pageRead(listSettlements(db, ctx, { status, page })),
  ]);
  const t = await getTranslations("settlements");
  const te = await getTranslations("employees.exitTypes");
  const f = await getFormatter();
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const qs = (s: string | null, p = 1) => `/${slug}/settlements?${s ? `status=${s}&` : ""}page=${p}`;
  return (
    <div className="flex flex-col gap-6">
      {leavers.length > 0 ? (
        <section aria-labelledby="leavers" className="flex flex-col gap-2">
          <h2 id="leavers" className="text-h3 font-semibold">
            {t("leavers.title")}
          </h2>
          <p className="text-muted-foreground">{t("leavers.hint")}</p>
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table aria-labelledby="leavers">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("fields.employee")}</TableHead>
                  <TableHead>{t("fields.exitType")}</TableHead>
                  <TableHead>{t("fields.lastWorkingDay")}</TableHead>
                  <TableHead>
                    <span className="sr-only">{t("fields.actions")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {leavers.map((l) => {
                  const name = ar ? l.nameAr : l.nameEn;
                  return (
                    <TableRow key={l.employeeId}>
                      <TableCell>
                        {name} (<bdi className="tabular">{l.employeeNumber}</bdi>)
                      </TableCell>
                      <TableCell>{te(l.exitType)}</TableCell>
                      <TableCell className="tabular">{f.date(new Date(`${l.lastWorkingDay}T12:00:00Z`))}</TableCell>
                      <TableCell className="text-end">
                        <CalculateDialog
                          slug={slug}
                          employeeId={l.employeeId}
                          resignation={l.exitType === "resignation"}
                          label={name}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        </section>
      ) : null}
      <section aria-labelledby="settlements" className="flex flex-col gap-3">
        <h2 id="settlements" className="text-h3 font-semibold">
          {t("list.title")}
        </h2>
        <nav aria-label={t("list.filter")}>
          <ul className="flex flex-wrap gap-2">
            {[null, ...SETTLEMENT_STATUSES].map((s) => (
              <li key={s ?? "all"}>
                <Link
                  href={qs(s)}
                  aria-current={s === status ? "page" : undefined}
                  className={`inline-flex rounded-md border px-3 py-1.5 ${s === status ? "border-primary font-medium" : "bg-card hover:bg-muted"}`}
                >
                  {s ? t(`statuses.${s}`) : t("list.all")}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
        {rows.length === 0 ? (
          <EmptyState title={t("list.empty")} />
        ) : (
          <div className="overflow-x-auto rounded-lg border bg-card">
            <Table aria-labelledby="settlements">
              <TableHeader>
                <TableRow>
                  <TableHead>{t("fields.employee")}</TableHead>
                  <TableHead>{t("fields.exitType")}</TableHead>
                  <TableHead>{t("fields.lastWorkingDay")}</TableHead>
                  <TableHead>{t("fields.status")}</TableHead>
                  <TableHead className="text-end">{t("fields.total")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <Link className="underline" href={`/${slug}/settlements/${r.id}`}>
                        {ar ? r.nameAr : r.nameEn}
                      </Link>{" "}
                      (<bdi className="tabular">{r.employeeNumber}</bdi>)
                    </TableCell>
                    <TableCell>{te(r.exitType)}</TableCell>
                    <TableCell className="tabular">{f.date(new Date(`${r.lastWorkingDay}T12:00:00Z`))}</TableCell>
                    <TableCell>
                      <SettlementStatusBadge status={r.status} />
                    </TableCell>
                    <TableCell className="text-end tabular">{f.money(r.total)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <Pager page={page} hasMore={page * SETTLEMENTS_PAGE < total} href={(p) => qs(status, p)} />
      </section>
    </div>
  );
}
