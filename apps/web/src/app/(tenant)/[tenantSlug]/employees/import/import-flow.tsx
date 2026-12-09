"use client";

import { Alert, AlertDescription, AlertTitle } from "@dmhr/ui/components/alert";
import { Button } from "@dmhr/ui/components/button";
import { Field } from "@dmhr/ui/components/field";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { CircleAlertIcon, CircleCheckIcon, Loader2Icon } from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { type Option, SelectField } from "../../organization/org-ui";
import { commitImportAction, requestImportUploadAction, validateImportAction } from "../actions";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MAX_BYTES = 5 * 1024 * 1024;

type Summary = {
  rows: number;
  errors: { row: number; column: string | null; key: string }[];
  truncated: boolean;
};

type Stage =
  { kind: "idle" } | { kind: "checked"; batchId: string; summary: Summary } | { kind: "done"; created: number };

/** Upload → check (dry run) → create all or none. Every step re-checks permissions on the server. */
export function ImportFlow({ slug, companies }: { slug: string; companies: Option[] }) {
  const t = useTranslations("employees.import");
  const te = useTranslations();
  const f = useFormatter();
  const fileId = useId();
  const [companyId, setCompanyId] = useState(companies.length === 1 ? companies[0]!.value : "");
  const [file, setFile] = useState<File | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const message = (r: { error: { messageKey: string; params?: Record<string, string | number> } }) =>
    te(r.error.messageKey, r.error.params ?? {});

  const check = () =>
    start(async () => {
      setError(null);
      setStage({ kind: "idle" });
      if (!companyId) return setError(t("chooseCompany"));
      if (!file) return setError(t("chooseFile"));
      const type = file.type || (file.name.toLowerCase().endsWith(".xlsx") ? XLSX : "");
      if (type !== XLSX) return setError(te("errors.validation.importType"));
      if (file.size > MAX_BYTES) return setError(te("errors.validation.importSize"));
      const requested = await requestImportUploadAction(slug, {
        fileName: file.name.slice(0, 200),
        contentType: XLSX,
        size: file.size,
      });
      if (!requested.ok) return setError(message(requested));
      const put = await fetch(requested.data.uploadUrl, {
        method: "PUT",
        body: file,
        headers: { "content-type": XLSX },
      }).catch(() => null);
      if (!put?.ok) return setError(t("uploadFailed"));
      const checked = await validateImportAction(slug, { fileId: requested.data.fileId, companyId });
      if (!checked.ok) return setError(message(checked));
      setStage({ kind: "checked", batchId: checked.data.batchId, summary: checked.data.summary });
    });

  const commit = (batchId: string) =>
    start(async () => {
      setError(null);
      const result = await commitImportAction(slug, batchId);
      if (!result.ok) {
        setStage({ kind: "idle" });
        return setError(message(result));
      }
      setStage({ kind: "done", created: result.data.created });
    });

  if (stage.kind === "done") {
    return (
      <Alert role="status">
        <CircleCheckIcon aria-hidden />
        <AlertTitle>{t("created", { count: stage.created })}</AlertTitle>
        <AlertDescription>
          <Link className="font-medium text-primary underline-offset-4 hover:underline" href={`/${slug}/employees`}>
            {t("toEmployees")}
          </Link>
        </AlertDescription>
      </Alert>
    );
  }

  const checked = stage.kind === "checked" ? stage.summary : null;
  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          name="companyId"
          label={t("company")}
          required
          options={companies}
          defaultValue={companyId}
          onChange={(v) => {
            setCompanyId(v);
            setStage({ kind: "idle" });
          }}
        />
        <Field id={fileId} label={t("file")} hint={t("fileHint")} required>
          {(control) => (
            <input
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="text-body file:me-3 file:rounded-md file:border file:bg-card file:px-3 file:py-1.5"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                setStage({ kind: "idle" });
              }}
              {...control}
            />
          )}
        </Field>
      </div>
      <div>
        <Button onClick={check} disabled={pending} variant={checked ? "outline" : "default"}>
          {pending && stage.kind === "idle" ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
          {pending && stage.kind === "idle" ? t("checking") : t("check")}
        </Button>
      </div>
      {error ? (
        <Alert variant="destructive" role="alert">
          <CircleAlertIcon aria-hidden />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {checked && stage.kind === "checked" ? (
        checked.errors.length === 0 ? (
          <Alert role="status">
            <CircleCheckIcon aria-hidden />
            <AlertTitle>{t("ready", { count: checked.rows })}</AlertTitle>
            <AlertDescription className="flex flex-col items-start gap-3">
              <span>{t("readyHint")}</span>
              <Button onClick={() => commit(stage.batchId)} disabled={pending}>
                {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
                {pending ? t("creating") : t("create", { count: checked.rows })}
              </Button>
            </AlertDescription>
          </Alert>
        ) : (
          <section aria-labelledby="import-errors" className="flex flex-col gap-3">
            <Alert variant="destructive" role="alert">
              <CircleAlertIcon aria-hidden />
              <AlertTitle id="import-errors">
                {t("problems", { count: checked.errors.length, rows: checked.rows })}
              </AlertTitle>
              <AlertDescription>{checked.truncated ? t("truncated") : t("fixAndRetry")}</AlertDescription>
            </Alert>
            <div className="overflow-x-auto rounded-lg border bg-card">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("row")}</TableHead>
                    <TableHead>{t("column")}</TableHead>
                    <TableHead>{t("problem")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {checked.errors.map((e, i) => (
                    <TableRow key={`${e.row}-${e.column}-${i}`}>
                      <TableCell className="tabular">{e.row > 0 ? f.number(e.row) : "—"}</TableCell>
                      <TableCell>{e.column ? <bdi className="font-mono text-caption">{e.column}</bdi> : "—"}</TableCell>
                      <TableCell>{te(e.key)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </section>
        )
      ) : null}
    </div>
  );
}
