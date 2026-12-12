"use client";

import { Button } from "@dmhr/ui/components/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@dmhr/ui/components/card";
import { Loader2Icon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { bulkApproveAction } from "./actions";

export type BulkTask = { taskId: string; label: string };

/**
 * Approve several leave, correction and overtime requests at once (D67). Each is checked on its
 * own; the ones that can't be approved stay in the inbox and are listed. Rejecting is one by one.
 */
export function BulkApprove({ slug, tasks }: { slug: string; tasks: BulkTask[] }) {
  const t = useTranslations("approvals.bulk");
  const te = useTranslations();
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState<{ label: string; message: string }[]>([]);
  const [pending, start] = useTransition();
  const all = selected.size === tasks.length;
  const toggle = (id: string, on: boolean) =>
    setSelected((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const approve = () =>
    start(async () => {
      const result = await bulkApproveAction(slug, [...selected]);
      if (!result.ok) {
        toast.error(te(result.error.messageKey));
        return;
      }
      const { approved, failed: bad } = result.data;
      const labels = new Map(tasks.map((x) => [x.taskId, x.label]));
      setFailed(
        bad.map((f) => ({
          label: labels.get(f.taskId) ?? f.taskId,
          message: te.has(f.key) ? te(f.key, f.params ?? {}) : te("errors.businessRule"),
        })),
      );
      if (approved.length > 0) toast.success(t("approved", { count: approved.length }));
      if (bad.length > 0) toast.error(t("failed", { count: bad.length }));
      setSelected(new Set());
      router.refresh();
    });
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t("title")}</h2>
        </CardTitle>
        <CardDescription>{t("hint")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <label className="flex items-center gap-2 font-medium">
          <input
            type="checkbox"
            checked={all}
            onChange={(e) => setSelected(e.target.checked ? new Set(tasks.map((x) => x.taskId)) : new Set())}
          />
          {t("selectAll", { count: tasks.length })}
        </label>
        <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto">
          {tasks.map((x) => (
            <li key={x.taskId}>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={selected.has(x.taskId)}
                  onChange={(e) => toggle(x.taskId, e.target.checked)}
                />
                {x.label}
              </label>
            </li>
          ))}
        </ul>
        <div>
          <Button onClick={approve} disabled={pending || selected.size === 0}>
            {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
            {t("approve", { count: selected.size })}
          </Button>
        </div>
        {failed.length > 0 ? (
          <div role="alert" className="flex flex-col gap-1 text-danger">
            <p className="font-medium">{t("failedTitle")}</p>
            <ul className="list-disc ps-5">
              {failed.map((f, i) => (
                <li key={i}>
                  {f.label}: {f.message}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
