import type { Metadata } from "next";
import Link from "next/link";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { allows } from "@/server/context";
import { permissionGroups } from "@/server/dal/roles";
import { getTenantContext } from "@/server/tenant-context";
import { saveRoleAction } from "../actions";
import { RoleEditor } from "../role-editor";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("roles"))("newTitle") };
}

export default async function NewRolePage({ params }: PageProps<"/[tenantSlug]/roles/new">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  if (!allows(ctx, "role.manage")) forbidden();
  const t = await getTranslations("roles");
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${ctx.tenantSlug}/roles`}>
        {t("back")}
      </Link>
      <PageHeader title={t("newTitle")} description={t("newDescription")} />
      <RoleEditor
        action={saveRoleAction.bind(null, ctx.tenantSlug)}
        groups={permissionGroups()}
        role={null}
        readOnly={false}
      />
    </>
  );
}
