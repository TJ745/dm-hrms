import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { LockIcon } from "lucide-react";
import { getLocale, getTranslations } from "next-intl/server";
import { Day } from "@/components/dates";
import { EmptyState } from "@/components/page-header";
import type { DocumentItem, DocumentStatus } from "@/server/dal/documents";
import { getFormatter } from "@/server/format";
import {
  type CategoryChoice,
  DeleteDocumentDialog,
  EditDocumentDialog,
  OpenDocumentButtons,
  VersionUploadDialog,
  VersionsDialog,
} from "./document-controls";

export const STATUS_VARIANT: Record<Exclude<DocumentStatus, "none">, "success" | "warning" | "danger" | "info"> = {
  valid: "success",
  expiring: "warning",
  expired: "danger",
  requested: "info",
};

export async function DocumentStatusBadge({ status }: { status: DocumentStatus }) {
  if (status === "none") return null;
  const t = await getTranslations("documents.statuses");
  return <Badge variant={STATUS_VARIANT[status]}>{t(status)}</Badge>;
}

/**
 * An owner's documents (an employee's or a company's), with what this member may do to each:
 * the rights come from the DAL, per document (sensitivity included).
 */
export async function DocumentTable({
  slug,
  items,
  categories,
  empty,
}: {
  slug: string;
  items: DocumentItem[];
  categories: CategoryChoice[];
  empty: string;
}) {
  if (items.length === 0) return <EmptyState title={empty} />;
  const t = await getTranslations("documents");
  const ar = (await getLocale()) === "ar";
  const f = await getFormatter();
  const size = (bytes: number) =>
    bytes >= 1024 * 1024
      ? `${f.number(Math.round((bytes / (1024 * 1024)) * 10) / 10)} MB`
      : `${f.number(Math.max(1, Math.round(bytes / 1024)))} KB`;
  return (
    <div className="overflow-x-auto rounded-lg border bg-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("fields.title")}</TableHead>
            <TableHead>{t("fields.number")}</TableHead>
            <TableHead>{t("fields.expiryDate")}</TableHead>
            <TableHead>{t("fields.status")}</TableHead>
            <TableHead>{t("fields.file")}</TableHead>
            <TableHead className="text-end">{t("actions")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((d) => {
            const requested = d.status === "requested";
            return (
              <TableRow key={d.id} className="align-top">
                <TableCell>
                  <div className="flex flex-col gap-0.5">
                    <span className="font-medium">{d.title}</span>
                    <span className="flex items-center gap-1 text-caption text-muted-foreground">
                      {d.category.sensitivity !== "normal" ? (
                        <LockIcon className="size-3" aria-label={t(`sensitivities.${d.category.sensitivity}`)} />
                      ) : null}
                      {ar ? d.category.nameAr : d.category.nameEn}
                    </span>
                    {requested && d.requestNote ? <span className="text-caption">{d.requestNote}</span> : null}
                  </div>
                </TableCell>
                <TableCell>{d.number ? <bdi className="font-mono">{d.number}</bdi> : "—"}</TableCell>
                <TableCell className="whitespace-nowrap">
                  <Day value={d.expiryDate} />
                  {d.expiryHijri ? (
                    <span className="block text-caption text-muted-foreground">
                      <bdi className="tabular">{d.expiryHijri}</bdi> {t("hijriSuffix")}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell>
                  <DocumentStatusBadge status={d.status} />
                </TableCell>
                <TableCell>
                  {d.current ? (
                    <span className="flex flex-col gap-0.5">
                      <bdi className="max-w-48 truncate">{d.current.fileName}</bdi>
                      <span className="text-caption text-muted-foreground">
                        {t("versionSize", { version: f.number(d.current.version), size: size(d.current.size) })}
                      </span>
                    </span>
                  ) : (
                    <span className="text-muted-foreground">{t("noFile")}</span>
                  )}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap justify-end gap-1">
                    {d.current ? (
                      <OpenDocumentButtons slug={slug} versionId={d.current.versionId} fileName={d.current.fileName} />
                    ) : null}
                    {d.versions > 1 ? <VersionsDialog slug={slug} documentId={d.id} title={d.title} /> : null}
                    {requested && (d.can.uploadRequested || d.can.upload) ? (
                      <VersionUploadDialog slug={slug} documentId={d.id} title={d.title} requested />
                    ) : null}
                    {!requested && d.can.upload ? (
                      <VersionUploadDialog slug={slug} documentId={d.id} title={d.title} />
                    ) : null}
                    {d.can.upload ? (
                      <EditDocumentDialog
                        slug={slug}
                        categories={categories}
                        document={{
                          id: d.id,
                          version: d.version,
                          categoryId: d.category.id,
                          title: d.title,
                          number: d.number,
                          issueDate: d.issueDate,
                          expiryDate: d.expiryDate,
                          expiryHijri: d.expiryHijri,
                        }}
                      />
                    ) : null}
                    {d.can.remove ? <DeleteDocumentDialog slug={slug} documentId={d.id} title={d.title} /> : null}
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
