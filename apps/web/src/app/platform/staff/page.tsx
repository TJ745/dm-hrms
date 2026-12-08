import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PageHeader } from "@/components/page-header";
import { staff } from "@/server/dal/platform/console";
import { getPlatformContext, platformRead } from "@/server/dal/platform/context";
import { AddStaffDialog, StaffRow } from "./staff-controls";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("platform.staff"))("title") };
}

/** Dm HR staff with console access (MODULES A): super admin, support, billing. */
export default async function StaffPage() {
  const ctx = await getPlatformContext();
  const rows = await platformRead(() => staff(ctx));
  const t = await getTranslations("platform.staff");
  return (
    <>
      <PageHeader title={t("title")} description={t("description")} actions={<AddStaffDialog />} />
      <div className="overflow-x-auto rounded-lg border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t("name")}</TableHead>
              <TableHead>{t("twoFactor")}</TableHead>
              <TableHead>{t("status")}</TableHead>
              <TableHead>{t("role")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((s) => (
              <TableRow key={s.userId}>
                <TableCell>
                  <p className="font-medium">{s.name}</p>
                  <bdi dir="ltr" className="text-caption text-muted-foreground">
                    {s.email}
                  </bdi>
                </TableCell>
                <TableCell>
                  <Badge variant={s.twoFactorEnabled ? "success" : "warning"}>
                    {s.twoFactorEnabled ? t("twoFactorOn") : t("twoFactorOff")}
                  </Badge>
                </TableCell>
                <TableCell>
                  <Badge variant={s.active ? "success" : "neutral"}>{s.active ? t("active") : t("inactive")}</Badge>
                </TableCell>
                <TableCell>
                  <StaffRow userId={s.userId} role={s.role} active={s.active} self={s.userId === ctx.userId} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}
