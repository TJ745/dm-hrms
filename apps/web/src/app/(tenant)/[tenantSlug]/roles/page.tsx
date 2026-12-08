import { Badge } from "@dmhr/ui/components/badge";
import { Button } from "@dmhr/ui/components/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { allows } from "@/server/context";
import { listRoles } from "@/server/dal/roles";
import { appDb } from "@/server/db";
import { getFormatter } from "@/server/format";
import { getTenantContext, pageRead } from "@/server/tenant-context";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("roles"))("title") };
}

/** Roles and their permissions (MODULES D, PERMISSIONS §5–6). */
export default async function RolesPage({ params }: PageProps<"/[tenantSlug]/roles">) {
  const { tenantSlug } = await params;
  const ctx = await getTenantContext(tenantSlug);
  const roles = await pageRead(listRoles(appDb(), ctx));
  const t = await getTranslations("roles");
  const f = await getFormatter();
  const ar = (await getLocale()) === "ar";
  const base = `/${ctx.tenantSlug}/roles`;
  return (
    <>
      <PageHeader
        title={t("title")}
        description={t("description")}
        actions={
          allows(ctx, "role.manage") ? (
            <Button asChild>
              <Link href={`${base}/new`}>{t("new")}</Link>
            </Button>
          ) : null
        }
      />
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("name")}</TableHead>
              <TableHead>{t("type")}</TableHead>
              <TableHead className="text-end">{t("permissions")}</TableHead>
              <TableHead className="text-end">{t("members")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {roles.map((r) => (
              <TableRow key={r.id}>
                <TableCell>
                  <Link
                    className="font-medium text-primary underline-offset-4 hover:underline"
                    href={`${base}/${r.id}`}
                  >
                    {ar ? r.nameAr : r.nameEn}
                  </Link>
                  {r.description ? <p className="text-caption text-muted-foreground">{r.description}</p> : null}
                </TableCell>
                <TableCell>
                  {r.isOwnerRole ? (
                    <Badge variant="default">{t("ownerRole")}</Badge>
                  ) : r.templateCode ? (
                    <Badge variant="neutral">{t("defaultRole")}</Badge>
                  ) : (
                    <Badge variant="info">{t("customRole")}</Badge>
                  )}
                </TableCell>
                <TableCell className="text-end tabular">
                  {r.isOwnerRole ? t("all") : f.number(r.permissionCount)}
                </TableCell>
                <TableCell className="text-end tabular">{f.number(r.memberCount)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
