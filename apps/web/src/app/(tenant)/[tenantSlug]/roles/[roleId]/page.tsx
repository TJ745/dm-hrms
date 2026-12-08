import { Alert, AlertDescription } from "@dmhr/ui/components/alert";
import { LockIcon } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { uuid } from "@dmhr/validation";
import { PageHeader } from "@/components/page-header";
import { allows } from "@/server/context";
import { getRole, permissionGroups } from "@/server/dal/roles";
import { appDb } from "@/server/db";
import { getTenantContext, pageRead } from "@/server/tenant-context";
import { cloneRoleAction, saveRoleAction } from "../actions";
import { RoleEditor } from "../role-editor";
import { CloneRoleDialog } from "./clone-dialog";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("roles"))("editTitle") };
}

export default async function RolePage({ params }: PageProps<"/[tenantSlug]/roles/[roleId]">) {
  const { tenantSlug, roleId } = await params;
  if (!uuid.safeParse(roleId).success) notFound();
  const ctx = await getTenantContext(tenantSlug);
  const role = await pageRead(getRole(appDb(), ctx, roleId));
  const t = await getTranslations("roles");
  const ar = (await getLocale()) === "ar";
  const canManage = allows(ctx, "role.manage");
  const slug = ctx.tenantSlug;
  return (
    <>
      <Link className="text-primary underline-offset-4 hover:underline" href={`/${slug}/roles`}>
        {t("back")}
      </Link>
      <PageHeader
        title={ar ? role.nameAr : role.nameEn}
        description={role.description ?? undefined}
        actions={
          canManage && !role.isOwnerRole ? (
            <CloneRoleDialog
              action={cloneRoleAction.bind(null, slug, role.id)}
              nameAr={role.nameAr}
              nameEn={role.nameEn}
            />
          ) : null
        }
      />
      {role.isOwnerRole ? (
        <Alert variant="info">
          <LockIcon aria-hidden />
          <AlertDescription>{t("ownerLocked")}</AlertDescription>
        </Alert>
      ) : null}
      <RoleEditor
        action={saveRoleAction.bind(null, slug)}
        groups={permissionGroups()}
        role={{
          id: role.id,
          version: role.version,
          nameAr: role.nameAr,
          nameEn: role.nameEn,
          description: role.description,
          permissions: role.permissions,
        }}
        readOnly={!canManage || role.isOwnerRole}
      />
    </>
  );
}
