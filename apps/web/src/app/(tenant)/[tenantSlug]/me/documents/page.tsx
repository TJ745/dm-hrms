import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { allows } from "@/server/context";
import { listEmployeeDocuments } from "@/server/dal/documents";
import { appDb } from "@/server/db";
import { pageRead } from "@/server/tenant-context";
import { DocumentTable } from "../../documents/document-table";
import { loadMe } from "../load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("me"))("documentsTitle") };
}

/** The employee's own documents (D46): view all, upload what HR requested. */
export default async function MyDocumentsPage({ params }: PageProps<"/[tenantSlug]/me/documents">) {
  const { tenantSlug } = await params;
  const { ctx, employee } = await loadMe(tenantSlug);
  if (!employee) return null;
  if (!allows(ctx, "self.document.view")) notFound();
  const docs = await pageRead(listEmployeeDocuments(appDb(), ctx, employee.id));
  const t = await getTranslations("me");
  const requested = docs.items.filter((d) => d.status === "requested").length;
  return (
    <div className="flex flex-col gap-4">
      {requested > 0 ? (
        <p role="status" className="rounded-lg border border-info-border bg-info-bg p-3 text-info">
          {t("requestedNotice", { count: requested })}
        </p>
      ) : null}
      <DocumentTable slug={ctx.tenantSlug} items={docs.items} categories={[]} empty={t("noDocuments")} />
    </div>
  );
}
