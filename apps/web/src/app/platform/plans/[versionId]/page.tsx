import { FEATURE_CODES } from "@dmhr/permissions";
import { Card, CardContent } from "@dmhr/ui/components/card";
import { LIMIT_CODES } from "@dmhr/validation";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { plans } from "@/server/dal/platform/console";
import { getPlatformContext, platformRead } from "@/server/dal/platform/context";
import { PublishButton } from "../plan-controls";
import { DraftForm } from "./draft-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("platform.plans"))("editDraft") };
}

/** Edits a draft plan version. Published versions are read-only (D36). */
export default async function DraftPage({ params }: PageProps<"/platform/plans/[versionId]">) {
  const { versionId } = await params;
  const ctx = await getPlatformContext();
  const list = await platformRead(() => plans(ctx));
  const plan = list.find((p) => p.versions.some((v) => v.id === versionId));
  const draft = plan?.versions.find((v) => v.id === versionId && v.publishedAt === null);
  if (!plan || !draft) notFound();
  const t = await getTranslations("platform.plans");
  const tBilling = await getTranslations("billing");
  const ar = (await getLocale()) === "ar";
  return (
    <>
      <PageHeader
        title={t("draftTitle", { plan: ar ? plan.nameAr : plan.nameEn, version: draft.version })}
        description={t("draftDescription")}
        actions={<PublishButton planVersionId={draft.id} />}
      />
      <Card>
        <CardContent>
          <DraftForm
            draft={{
              id: draft.id,
              monthlyPrice: draft.monthlyPrice,
              annualPrice: draft.annualPrice,
              features: draft.features,
              limits: draft.limits,
            }}
            features={FEATURE_CODES.map((c) => ({ code: c, label: tBilling(`features.${c}`) }))}
            limits={LIMIT_CODES.map((c) => ({ code: c, label: tBilling(`limits.${c}`) }))}
          />
        </CardContent>
      </Card>
    </>
  );
}
