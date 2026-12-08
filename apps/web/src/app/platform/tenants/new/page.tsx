import { Card, CardContent } from "@dmhr/ui/components/card";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { getPlatformContext, pageRequirePlatform } from "@/server/dal/platform/context";
import { CreateTenantForm } from "./create-tenant-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("platform.createTenant"))("title") };
}

/** A super admin creates a workspace for a customer; its owner joins through the emailed invitation. */
export default async function NewTenantPage() {
  const ctx = await getPlatformContext();
  pageRequirePlatform(ctx, "platform.tenant.manage");
  const t = await getTranslations("platform.createTenant");
  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />
      <Card className="max-w-xl">
        <CardContent>
          <CreateTenantForm />
        </CardContent>
      </Card>
    </>
  );
}
