import "@/server/dal/subjects";
import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { uuid } from "@dmhr/validation";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { SubjectDetails } from "@/components/subject-details";
import { getEvent } from "@/server/dal/employees/lifecycle";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { Section } from "../../record-sections";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("employees.events"))("title") };
}

const VARIANT = {
  draft: "neutral",
  pending: "info",
  approved: "info",
  applied: "success",
  rejected: "danger",
  cancelled: "neutral",
} as const;

/** One lifecycle event (the workflow's link): what it changes, its state and its approval. */
export default async function EventPage({ params }: PageProps<"/[tenantSlug]/employees/events/[eventId]">) {
  const { tenantSlug, eventId } = await params;
  if (!uuid.safeParse(eventId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const event = await pageRead(getEvent(appDb(), ctx, eventId));
  const t = await getTranslations("employees");
  const slug = ctx.tenantSlug;
  return (
    <>
      <Link
        className="text-primary underline-offset-4 hover:underline"
        href={`/${slug}/employees/${event.employeeId}/employment`}
      >
        {t("events.back")}
      </Link>
      <PageHeader
        title={t(`eventTypes.${event.type}`)}
        description={<Badge variant={VARIANT[event.status]}>{t(`eventStatuses.${event.status}`)}</Badge>}
        actions={
          event.workflowInstanceId ? (
            <Button asChild variant="outline">
              <Link href={`/${slug}/approvals/${event.workflowInstanceId}`}>{t("events.approval")}</Link>
            </Button>
          ) : null
        }
      />
      <Section title={t("events.details")}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
          <SubjectDetails details={event.details} />
        </dl>
      </Section>
    </>
  );
}
