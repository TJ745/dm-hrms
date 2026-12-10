import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { allows } from "@/server/context";
import { todayOf } from "@/server/dal/employees/access";
import { listLeavePolicies } from "@/server/dal/leave/policies";
import { leaveCompanyOptions, listLeaveTypes } from "@/server/dal/leave/types";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { CompanyPicker } from "../company-picker";
import { CreatePolicyDialog } from "../leave-forms";
import { StepsText } from "./steps-text";
import { leaveTabs } from "../tabs";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("leave"))("policies.title") };
}

/** A company's leave policies (CALCULATIONS §6.1–6.2): accrual, entitlement steps, carry-over. */
export default async function LeavePoliciesPage({ params, searchParams }: PageProps<"/[tenantSlug]/leave/policies">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!leaveTabs(ctx).policies) notFound();
  const db = appDb();
  const companies = await pageRead(leaveCompanyOptions(db, ctx));
  const t = await getTranslations("leave.policies");
  if (companies.length === 0) return <EmptyState title={t("noCompany")} />;
  const asked = (await searchParams).companyId;
  const companyId =
    typeof asked === "string" && uuid.safeParse(asked).success && companies.some((c) => c.id === asked)
      ? asked
      : companies[0]!.id;
  const canManage = allows(ctx, "leave.policy.manage");
  const [policies, types] = await pageRead(
    Promise.all([
      listLeavePolicies(db, ctx, { companyId }),
      canManage ? listLeaveTypes(db, ctx, { companyId }) : Promise.resolve([]),
    ]),
  );
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CompanyPicker
          companies={companies.map((c) => ({ id: c.id, name: ar ? c.nameAr : c.nameEn }))}
          current={companyId}
          href={(id) => `/${slug}/leave/policies?companyId=${id}`}
          label={t("companies")}
        />
        {canManage ? (
          <CreatePolicyDialog
            slug={slug}
            companyId={companyId}
            today={todayOf(ctx)}
            types={types
              .filter((x) => x.active && x.usesBalance)
              .map((x) => ({ value: x.id, label: ar ? x.nameAr : x.nameEn }))}
          />
        ) : null}
      </div>
      {policies.length === 0 ? (
        <EmptyState title={t("empty")} />
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("name")}</TableHead>
                <TableHead>{t("type")}</TableHead>
                <TableHead>{t("accrualMethod")}</TableHead>
                <TableHead>{t("steps")}</TableHead>
                <TableHead>{t("status")}</TableHead>
                <TableHead>
                  <span className="sr-only">{t("open")}</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {policies.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>
                    <span className="flex flex-col">
                      <span>{ar ? p.nameAr : p.nameEn}</span>
                      <bdi className="font-mono text-caption text-muted-foreground">{p.code}</bdi>
                    </span>
                  </TableCell>
                  <TableCell>{ar ? p.leaveTypeNameAr : p.leaveTypeNameEn}</TableCell>
                  <TableCell>{p.current ? t(`accrualMethods.${p.current.accrualMethod}`) : "—"}</TableCell>
                  <TableCell>{p.current ? <StepsText steps={p.current.steps} /> : "—"}</TableCell>
                  <TableCell>
                    <Badge variant={p.active ? "success" : "neutral"}>{p.active ? t("active") : t("inactive")}</Badge>
                  </TableCell>
                  <TableCell className="text-end">
                    <Link
                      className="text-primary underline-offset-4 hover:underline"
                      href={`/${slug}/leave/policies/${p.id}`}
                    >
                      {t("open")}
                      <span className="sr-only"> {ar ? p.nameAr : p.nameEn}</span>
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
