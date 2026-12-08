"use client";

import { Button } from "@dmhr/ui/components/button";
import { Checkbox } from "@dmhr/ui/components/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@dmhr/ui/components/dialog";
import { Label } from "@dmhr/ui/components/label";
import { Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError, type FormState } from "@/components/form";
import { decideSupportAction, revokeSupportAction } from "./actions";

/** Approve (with or without sensitive data) or reject a support request. */
export function DecideControls({ slug, grantId, requester }: { slug: string; grantId: string; requester: string }) {
  const t = useTranslations("supportAccess");
  const [open, setOpen] = useState(false);
  const [sensitive, setSensitive] = useState(false);
  const [state, setState] = useState<FormState>(null);
  const [pending, start] = useTransition();
  const id = useId();
  const decide = (approve: boolean) =>
    start(async () => {
      const r = await decideSupportAction(slug, grantId, approve, approve && sensitive);
      if (r.ok) {
        setOpen(false);
        toast.success(approve ? t("approved") : t("rejected"));
      } else setState(r);
    });
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setState(null);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm">{t("review")}</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("reviewTitle", { name: requester })}</DialogTitle>
          <DialogDescription>{t("reviewBody")}</DialogDescription>
        </DialogHeader>
        <FormError state={state} />
        <div className="flex items-start gap-2">
          <Checkbox id={id} checked={sensitive} onCheckedChange={(c) => setSensitive(c === true)} />
          <div className="flex flex-col gap-1">
            <Label htmlFor={id}>{t("includeSensitive")}</Label>
            <p className="text-caption text-muted-foreground">{t("includeSensitiveHint")}</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={() => decide(false)}>
            {t("reject")}
          </Button>
          <Button disabled={pending} onClick={() => decide(true)}>
            {pending ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
            {t("approve")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RevokeControl({ slug, grantId }: { slug: string; grantId: string }) {
  const t = useTranslations("supportAccess");
  return (
    <ConfirmAction
      action={() => revokeSupportAction(slug, grantId)}
      trigger={t("revoke")}
      title={t("revokeTitle")}
      body={t("revokeBody")}
      confirm={t("revokeConfirm")}
      pending={t("revoking")}
      done={t("revoked")}
      destructive
    />
  );
}
