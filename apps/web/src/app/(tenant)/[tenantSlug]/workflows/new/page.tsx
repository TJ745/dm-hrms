import "@/server/dal/subjects";
import { isWorkflowSubject, subjectInfo } from "@dmhr/workflows";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { allows } from "@/server/context";
import { designerOptions } from "@/server/dal/workflow-designer";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { subjectLabel } from "../../approvals/subject";
import { DefinitionEditor } from "../definition-editor";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workflows"))("newTitle") };
}

/** A new approval flow for one request type (MODULES O designer). */
export default async function NewWorkflowPage({ params, searchParams }: PageProps<"/[tenantSlug]/workflows/new">) {
  const { tenantSlug } = await params;
  const subject = (await searchParams).subject;
  const ctx = await getTenantContext(tenantSlug);
  if (!allows(ctx, "workflow.definition.manage") || typeof subject !== "string" || !isWorkflowSubject(subject))
    notFound();
  const options = await pageRead(designerOptions(appDb(), ctx));
  const t = await getTranslations("workflows");
  const tw = await getTranslations("workflow");
  const label = subjectLabel(tw, subject);
  return (
    <>
      <PageHeader
        title={t("newTitle")}
        description={t("newDescription", { subject: label })}
        actions={
          <Link className="text-primary underline-offset-4 hover:underline" href={`/${ctx.tenantSlug}/workflows`}>
            {t("back")}
          </Link>
        }
      />
      <DefinitionEditor
        slug={ctx.tenantSlug}
        definition={{
          id: null,
          subjectType: subject,
          companyId: null,
          nameAr: "",
          nameEn: "",
          priority: 10,
          condition: null,
          steps: [],
        }}
        options={{
          attributes: subjectInfo(subject)?.attributes ?? [],
          companies: options.companies,
          roles: options.roles,
          members: options.members,
        }}
      />
    </>
  );
}
