import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Attachment } from "../../components/attachment";
import { Badge, Button, Card, Empty, ErrorText, Loading, Notice, Screen, Txt } from "../../components/ui";
import { type Picked, putFile } from "../../lib/attach";
import { api } from "../../lib/api";
import { formatDate, localName } from "../../lib/format";
import { openPrivateFile } from "../../lib/open-file";
import { useApp } from "../../lib/session";
import type { DocumentItem, Documents, Upload } from "../../lib/types";
import { useTenantApi } from "../../lib/use-api";

/** My documents (MODULES F): view them, and upload one HR asked for. */
export default function DocumentsScreen() {
  const { t } = useTranslation();
  const app = useApp();
  const { data, error, loading, refreshing, reload } = useTenantApi<Documents>("/documents");
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);
  const [files, setFiles] = useState<Record<string, Picked | null>>({});
  const [uploaded, setUploaded] = useState<string | null>(null);

  const open = async (d: DocumentItem) => {
    if (!d.current) return;
    setBusy(d.id);
    setActionError(null);
    try {
      await openPrivateFile(app.slug, `/documents/versions/${d.current.versionId}/download-url`, d.current.fileName);
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(null);
    }
  };

  // A requested document gets its first file as a new version (the web's upload flow).
  const upload = async (d: DocumentItem) => {
    const file = files[d.id];
    if (!file) return;
    setBusy(d.id);
    setActionError(null);
    try {
      const body = {
        mode: "version",
        documentId: d.id,
        fileName: file.name,
        contentType: file.mimeType,
        size: file.size,
      };
      const { fileId, uploadUrl } = await api<Upload>("/uploads", { tenant: app.slug, method: "POST", body });
      await putFile(uploadUrl, file);
      await api(`/uploads/${fileId}/confirm`, { tenant: app.slug, method: "POST", body });
      setUploaded(d.id);
      setFiles((f) => ({ ...f, [d.id]: null }));
      void reload();
    } catch (e) {
      setActionError(e);
    } finally {
      setBusy(null);
    }
  };

  if (loading) return <Loading />;
  const items = data?.items ?? [];
  return (
    <Screen refreshing={refreshing} onRefresh={() => void reload()}>
      <ErrorText error={error ?? actionError} />
      {uploaded ? <Notice tone="success">{t("documents.upload.done")}</Notice> : null}
      {items.length === 0 ? (
        <Empty title={t("me.noDocuments")} />
      ) : (
        items.map((d) => (
          <Card key={d.id}>
            <Txt variant="label">{d.title}</Txt>
            <Txt variant="muted">
              {localName(d.category.nameAr, d.category.nameEn)}
              {d.expiryDate ? ` · ${formatDate(d.expiryDate)}` : ""}
            </Txt>
            <Badge status={d.status} label={t(`documents.statuses.${d.status}`)} />
            {d.requestNote ? <Txt>{d.requestNote}</Txt> : null}
            {d.current ? (
              <Button
                variant="secondary"
                label={busy === d.id ? t("mobile.loading") : t("documents.view")}
                onPress={() => void open(d)}
                disabled={busy !== null}
              />
            ) : null}
            {d.status === "requested" && app.can.uploadRequested ? (
              <>
                <Attachment
                  file={files[d.id] ?? null}
                  onChange={(f) => setFiles((all) => ({ ...all, [d.id]: f }))}
                  required
                />
                <Button
                  label={busy === d.id ? t("documents.upload.uploading") : t("documents.upload.submit")}
                  onPress={() => void upload(d)}
                  busy={busy === d.id}
                  disabled={!files[d.id] || busy !== null}
                />
              </>
            ) : null}
          </Card>
        ))
      )}
    </Screen>
  );
}
