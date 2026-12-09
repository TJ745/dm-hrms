"use client";

import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { Label } from "@dmhr/ui/components/label";
import { CircleAlertIcon, Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { confirmLogoAction, removeLogoAction, requestLogoUploadAction } from "../actions";

const TYPES = ["image/png", "image/jpeg"];
const MAX_BYTES = 2 * 1024 * 1024;

/**
 * The company logo (D44): PNG or JPG up to 2 MB. The browser uploads straight to private
 * storage through a short-lived signed URL; the server then checks the bytes before using it.
 */
export function LogoUpload({
  slug,
  companyId,
  logo,
  companyName,
}: {
  slug: string;
  companyId: string;
  logo: { url: string; name: string } | null;
  companyName: string;
}) {
  const t = useTranslations("organization.logo");
  const te = useTranslations();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const upload = (file: File) =>
    start(async () => {
      setError(null);
      if (!TYPES.includes(file.type)) return setError(te("errors.validation.logoType"));
      if (file.size > MAX_BYTES) return setError(te("errors.validation.logoSize"));
      const requested = await requestLogoUploadAction(slug, {
        companyId,
        fileName: file.name.slice(0, 200) || "logo",
        contentType: file.type,
        size: file.size,
      });
      if (!requested.ok) return setError(te(requested.error.messageKey, requested.error.params ?? {}));
      const put = await fetch(requested.data.uploadUrl, {
        method: "PUT",
        body: file,
        headers: { "content-type": file.type },
      }).catch(() => null);
      if (!put?.ok) return setError(t("uploadFailed"));
      const confirmed = await confirmLogoAction(slug, { companyId, fileId: requested.data.fileId });
      if (!confirmed.ok) return setError(te(confirmed.error.messageKey, confirmed.error.params ?? {}));
      toast.success(t("uploaded"));
      if (input.current) input.current.value = "";
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex size-24 items-center justify-center overflow-hidden rounded-lg border bg-muted">
          {logo ? (
            // A signed URL that expires: next/image would cache it past its lifetime.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logo.url}
              alt={t("alt", { name: companyName })}
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <span className="text-caption text-muted-foreground">{t("none")}</span>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={id}>{logo ? t("replace") : t("upload")}</Label>
          <input
            ref={input}
            id={id}
            type="file"
            accept="image/png,image/jpeg"
            disabled={pending}
            aria-describedby={`${id}-hint`}
            className="text-body file:me-3 file:rounded-md file:border file:bg-card file:px-3 file:py-1.5"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) upload(file);
            }}
          />
          <p id={`${id}-hint`} className="text-caption text-muted-foreground">
            {t("hint")}
          </p>
          {pending ? (
            <p className="flex items-center gap-2 text-caption" role="status">
              <Loader2Icon className="size-3.5 animate-spin" aria-hidden />
              {t("uploading")}
            </p>
          ) : null}
        </div>
        {logo ? (
          <ConfirmAction
            action={() => removeLogoAction(slug, companyId)}
            trigger={t("remove")}
            title={t("removeTitle")}
            body={t("removeBody")}
            confirm={t("remove")}
            pending={t("removing")}
            done={t("removed")}
            destructive
            variant="ghost"
          />
        ) : null}
      </div>
      {error ? (
        <Alert variant="destructive" role="alert">
          <CircleAlertIcon aria-hidden />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
