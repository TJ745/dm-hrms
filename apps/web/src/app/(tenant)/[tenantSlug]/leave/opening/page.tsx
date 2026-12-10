import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { EmptyState } from "@/components/page-header";
import { todayOf } from "@/server/dal/employees/access";
import { placementOptions } from "@/server/dal/employees/employees";
import { OPENING_COLUMNS } from "@/server/dal/leave/balances";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { leaveTabs } from "../tabs";
import { OpeningFlow } from "./opening-flow";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("leave"))("opening.title") };
}

/**
 * Opening balances from Excel (MODULES I): what employees have at the start of a day, posted to
 * the ledger all at once or not at all. Accrual runs from that day.
 */
export default async function OpeningPage({ params }: PageProps<"/[tenantSlug]/leave/opening">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!leaveTabs(ctx).opening) notFound();
  const options = await pageRead(placementOptions(appDb(), ctx, "leave.balance.adjust"));
  const t = await getTranslations("leave.opening");
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-3xl text-muted-foreground">{t("description")}</p>
      {options.companies.length === 0 ? (
        <EmptyState title={t("noCompany")} />
      ) : (
        <>
          <ol className="flex max-w-3xl list-decimal flex-col gap-2 ps-5">
            <li>
              {t("step1")}{" "}
              <a
                className="font-medium text-primary underline-offset-4 hover:underline"
                href={`/${slug}/leave/opening/template`}
                download
              >
                {t("template")}
              </a>
            </li>
            <li>
              {t("step2")} <bdi className="font-mono text-caption">{OPENING_COLUMNS.join(", ")}</bdi>
            </li>
            <li>{t("step3")}</li>
          </ol>
          <OpeningFlow
            slug={slug}
            today={todayOf(ctx)}
            companies={options.companies.map((c) => ({ value: c.id, label: ar ? c.nameAr : c.nameEn }))}
          />
        </>
      )}
    </div>
  );
}
