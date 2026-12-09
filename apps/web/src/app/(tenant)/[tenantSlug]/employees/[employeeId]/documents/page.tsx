import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { listDocumentCategories, listEmployeeDocuments } from "@/server/dal/documents";
import { appDb } from "@/server/db";
import { pageRead } from "@/server/tenant-context";
import { categoryChoices } from "../../../documents/categories";
import { RequestDocumentDialog, UploadDialog } from "../../../documents/document-controls";
import { DocumentTable } from "../../../documents/document-table";
import { loadEmployee } from "../load";

/** The employee's documents (MODULES F): each shown only if its sensitivity allows. */
export default async function EmployeeDocumentsPage({
  params,
}: PageProps<"/[tenantSlug]/employees/[employeeId]/documents">) {
  const { tenantSlug, employeeId } = await params;
  const { ctx, employee } = await loadEmployee(tenantSlug, employeeId);
  if (!employee.can.documents) notFound();
  const [docs, categories] = await pageRead(
    Promise.all([listEmployeeDocuments(appDb(), ctx, employee.id), listDocumentCategories(appDb(), ctx)]),
  );
  const t = await getTranslations("documents");
  const choices = categoryChoices(ctx, categories, "employee");
  const slug = ctx.tenantSlug;
  return (
    <div className="flex flex-col gap-4">
      {docs.canUpload ? (
        <div className="flex flex-wrap justify-end gap-2">
          {employee.status !== "exited" ? (
            <RequestDocumentDialog slug={slug} employeeId={employee.id} categories={choices} />
          ) : null}
          <UploadDialog slug={slug} owner={{ ownerType: "employee", employeeId: employee.id }} categories={choices} />
        </div>
      ) : null}
      <DocumentTable slug={slug} items={docs.items} categories={choices} empty={t("emptyEmployee")} />
    </div>
  );
}
