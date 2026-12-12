import "@/server/dal/subjects";
import { Badge } from "@dmhr/ui/components/badge";
import { subjectInfo } from "@dmhr/workflows";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { DateTime } from "@/components/dates";
import { PageHeader } from "@/components/page-header";
import { allows } from "@/server/context";
import { designerOptions, getDefinition } from "@/server/dal/workflow-designer";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { subjectLabel } from "../../approvals/subject";
import { ActiveToggle } from "../active-toggle";
import { DefinitionEditor } from "../definition-editor";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workflows"))("editTitle") };
}

/** One approval flow: edit it (publishes a new version), turn it on or off, see its versions. */
export default async function WorkflowPage({ params }: PageProps<"/[tenantSlug]/workflows/[definitionId]">) {
  const { tenantSlug, definitionId } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!allows(ctx, "workflow.definition.manage")) notFound();
  const db = appDb();
  const [d, options] = await Promise.all([
    pageRead(getDefinition(db, ctx, definitionId)),
    pageRead(designerOptions(db, ctx)),
  ]);
  const t = await getTranslations("workflows");
  const tw = await getTranslations("workflow");
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  return (
    <>
      <PageHeader
        title={ar ? d.nameAr : d.nameEn}
        description={subjectLabel(tw, d.subjectType)}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <Badge variant={d.active ? "success" : "neutral"}>{d.active ? t("active") : t("inactive")}</Badge>
            <ActiveToggle slug={slug} definitionId={d.id} active={d.active} />
            <Link className="text-primary underline-offset-4 hover:underline" href={`/${slug}/workflows`}>
              {t("back")}
            </Link>
          </div>
        }
      />
      <DefinitionEditor
        slug={slug}
        definition={d}
        options={{
          attributes: subjectInfo(d.subjectType)?.attributes ?? [],
          companies: options.companies,
          roles: options.roles,
          members: options.members,
        }}
      />
      <section aria-labelledby="wf-versions" className="flex flex-col gap-2">
        <h2 id="wf-versions" className="text-h3 font-semibold">
          {t("versions")}
        </h2>
        <ul className="flex flex-col gap-1">
          {d.versions.map((v) => (
            <li key={v.version} className="text-muted-foreground">
              {t("versionN", { n: v.version })}
              {v.publishedAt ? (
                <>
                  {" · "}
                  <DateTime value={v.publishedAt} />
                </>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
