"use client";

import { Button } from "@dmhr/ui/components/button";
import { DownloadIcon, EyeIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import { attachmentLinkAction } from "../actions";

/** View or download the request's attachment through a signed link of at most five minutes. */
export function AttachmentButtons({ slug, instanceId }: { slug: string; instanceId: string }) {
  const t = useTranslations("approvals.attachment");
  const te = useTranslations();
  const [pending, start] = useTransition();
  const open = (disposition: "inline" | "attachment") =>
    start(async () => {
      // Open the tab inside the click so pop-up blockers allow it, then point it at the link.
      const tab = disposition === "inline" ? window.open("about:blank", "_blank") : null;
      const result = await attachmentLinkAction(slug, { instanceId, disposition });
      if (!result.ok) {
        tab?.close();
        toast.error(te(result.error.messageKey, result.error.params ?? {}));
        return;
      }
      if (tab) {
        tab.opener = null;
        tab.location.href = result.data.url;
      } else {
        window.location.assign(result.data.url);
      }
    });
  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" disabled={pending} onClick={() => open("inline")}>
        <EyeIcon aria-hidden />
        {t("view")}
      </Button>
      <Button size="sm" variant="outline" disabled={pending} onClick={() => open("attachment")}>
        <DownloadIcon aria-hidden />
        {t("download")}
      </Button>
    </div>
  );
}
