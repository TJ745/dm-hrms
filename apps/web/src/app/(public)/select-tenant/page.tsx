import { Button } from "@dmhr/ui/components/button";
import { Badge } from "@dmhr/ui/components/badge";
import { ChevronRightIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { listMyWorkspaces } from "@/server/dal/tenants";
import { appDb } from "@/server/db";
import { requireSession } from "@/server/session";
import { signOut } from "../actions";
import { AuthCard } from "../auth-card";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workspaces"))("selectTitle") };
}

/** Tenant picker (PRD §3.2): one workspace opens directly, none goes to create one. */
export default async function SelectTenantPage() {
  const session = await requireSession("/select-tenant");
  const workspaces = await listMyWorkspaces(appDb(), session.user.id);
  if (workspaces.length === 0) redirect("/create-workspace");
  if (workspaces.length === 1) redirect(`/${workspaces[0]!.slug}`);
  const t = await getTranslations("workspaces");
  return (
    <AuthCard
      title={t("selectTitle")}
      description={t("selectDescription")}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <Link className="text-primary underline-offset-4 hover:underline" href="/create-workspace">
            {t("createAnother")}
          </Link>
          <form action={signOut}>
            <Button type="submit" variant="ghost" size="sm">
              {t("signOut")}
            </Button>
          </form>
        </div>
      }
    >
      <ul className="flex flex-col divide-y rounded-lg border">
        {workspaces.map((w) => (
          <li key={w.slug}>
            <Link href={`/${w.slug}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-muted">
              <span className="flex flex-col">
                <span className="font-medium">{w.name}</span>
                <bdi className="text-caption text-muted-foreground">/{w.slug}</bdi>
              </span>
              <span className="flex items-center gap-2">
                {w.status === "trialing" ? <Badge variant="info">{t("status.trialing")}</Badge> : null}
                {w.status === "suspended" ? <Badge variant="warning">{t("status.suspended")}</Badge> : null}
                <ChevronRightIcon className="size-4 rtl:rotate-180" aria-hidden />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </AuthCard>
  );
}
