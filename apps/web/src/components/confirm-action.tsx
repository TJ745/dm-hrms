"use client";

import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@dmhr/ui/components/alert-dialog";
import { Button } from "@dmhr/ui/components/button";
import { Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import type * as React from "react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { FormError, type FormState } from "./form";

/**
 * A button that asks for confirmation, runs a Server Action and reports the result
 * (DESIGN_SYSTEM §6 Dialog, Toast). Errors stay in the dialog; a toast is never the only
 * place an error appears.
 */
export function ConfirmAction({
  action,
  trigger,
  title,
  body,
  confirm,
  pending,
  done,
  destructive,
  variant = "outline",
  size = "sm",
}: {
  action: () => Promise<FormState>;
  trigger: React.ReactNode;
  title: string;
  body: string;
  confirm: string;
  pending: string;
  done: string;
  destructive?: boolean;
  variant?: React.ComponentProps<typeof Button>["variant"];
  size?: React.ComponentProps<typeof Button>["size"];
}) {
  const t = useTranslations("common");
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<FormState>(null);
  const [isPending, start] = useTransition();
  return (
    <AlertDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) setState(null);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant={variant} size={size}>
          {trigger}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        <FormError state={state} />
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={isPending}
            onClick={() =>
              start(async () => {
                const result = await action();
                if (result?.ok) {
                  setOpen(false);
                  toast.success(done);
                } else {
                  setState(result);
                }
              })
            }
          >
            {isPending ? (
              <>
                <Loader2Icon className="animate-spin" aria-hidden />
                {pending}
              </>
            ) : (
              confirm
            )}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
