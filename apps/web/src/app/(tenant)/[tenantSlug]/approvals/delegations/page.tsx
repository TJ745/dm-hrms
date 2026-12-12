import "@/server/dal/subjects";
import { localDate } from "@dmhr/business-logic";
import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { WORKFLOW_SUBJECT_TYPES, subjectInfo } from "@dmhr/workflows";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Day } from "@/components/dates";
import { EmptyState, PageHeader } from "@/components/page-header";
import { allows } from "@/server/context";
import { type DelegationRow, allDelegations, delegationMembers, myDelegations } from "@/server/dal/delegations";
import { EMPLOYEE_TZ } from "@/server/dal/employees/access";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { subjectLabel } from "../subject";
import { ApprovalTabs } from "../tabs";
import { CreateDelegationDialog, RevokeDelegationButton } from "./delegation-forms";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("approvals.delegations"))("title") };
}

const STATE_VARIANT = { active: "success", upcoming: "info", ended: "neutral", revoked: "neutral" } as const;

/** Delegations (MODULES O; D69): the member's own, and every one for workflow admins. */
export default async function DelegationsPage({ params }: PageProps<"/[tenantSlug]/approvals/delegations">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const self = allows(ctx, "self.delegation.manage");
  const admin = allows(ctx, "workflow.admin");
  if (!self && !admin) notFound();
  const db = appDb();
  const [mine, all, members] = await Promise.all([
    pageRead(myDelegations(db, ctx)),
    admin ? pageRead(allDelegations(db, ctx)) : Promise.resolve(null),
    pageRead(delegationMembers(db, ctx)),
  ]);
  const t = await getTranslations("approvals.delegations");
  const ta = await getTranslations("approvals");
  const tw = await getTranslations("workflow");
  const slug = ctx.tenantSlug;
  const types = (row: DelegationRow) =>
    row.subjectTypes.length === 0 ? t("allTypes") : row.subjectTypes.map((s) => subjectLabel(tw, s)).join(", ");

  const table = (rows: DelegationRow[], label: string, showFrom: boolean) => (
    <section aria-label={label} className="flex flex-col gap-3">
      <h2 className="text-h3 font-semibold">{label}</h2>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">{t("empty")}</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                {showFrom ? <TableHead>{t("from")}</TableHead> : null}
                <TableHead>{t("to")}</TableHead>
                <TableHead>{t("period")}</TableHead>
                <TableHead>{t("types")}</TableHead>
                <TableHead>{t("state")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("actions")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.id}>
                  {showFrom ? <TableCell>{r.fromName}</TableCell> : null}
                  <TableCell>{r.toName}</TableCell>
                  <TableCell>
                    <Day value={r.startDate} /> – <Day value={r.endDate} />
                  </TableCell>
                  <TableCell>{types(r)}</TableCell>
                  <TableCell>
                    <Badge variant={STATE_VARIANT[r.state]}>{t(`states.${r.state}`)}</Badge>
                  </TableCell>
                  <TableCell>
                    {(r.state === "active" || r.state === "upcoming") &&
                    (admin || r.fromMembershipId === ctx.membershipId) ? (
                      <RevokeDelegationButton slug={slug} delegationId={r.id} />
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );

  return (
    <>
      <PageHeader
        title={ta("title")}
        description={t("description")}
        actions={
          <CreateDelegationDialog
            slug={slug}
            options={{
              members: members.filter((m) => admin || m.id !== ctx.membershipId),
              subjectTypes: WORKFLOW_SUBJECT_TYPES.map((s) => ({
                value: s,
                label: subjectLabel(tw, s),
                sensitive: subjectInfo(s)?.sensitive != null,
              })),
              forOthers: admin,
              today: localDate(ctx.now(), EMPLOYEE_TZ),
            }}
          />
        }
      />
      <ApprovalTabs slug={slug} current="delegations" delegations />
      {mine.given.length === 0 && mine.received.length === 0 && !all ? (
        <EmptyState title={t("noneYet")} body={t("noneYetBody")} />
      ) : (
        <div className="flex flex-col gap-8">
          {table(mine.given, t("given"), false)}
          {table(mine.received, t("received"), true)}
          {all ? table(all, t("all"), true) : null}
        </div>
      )}
    </>
  );
}
