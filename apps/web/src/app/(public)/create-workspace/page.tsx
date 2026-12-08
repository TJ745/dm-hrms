import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { requireSession } from "@/server/session";
import { AuthCard } from "../auth-card";
import { CreateWorkspaceForm } from "./create-workspace-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workspaces"))("createTitle") };
}

export default async function CreateWorkspacePage() {
  await requireSession("/create-workspace");
  const t = await getTranslations("workspaces");
  return (
    <AuthCard title={t("createTitle")} description={t("createDescription")}>
      <CreateWorkspaceForm />
    </AuthCard>
  );
}
