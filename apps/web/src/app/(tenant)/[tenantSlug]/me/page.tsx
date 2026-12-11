import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Day } from "@/components/dates";
import { usable } from "@/server/context";
import { todayOf } from "@/server/dal/employees/access";
import { PersonalDetails, Section, WorkSummary } from "../employees/record-sections";
import { loadMe } from "./load";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("me"))("title") };
}

/**
 * The employee's own profile (D46): read-only. Their identity and bank details are their own,
 * so they see them without the HR permissions (and the read isn't audited as sensitive).
 */
export default async function MyProfilePage({ params }: PageProps<"/[tenantSlug]/me">) {
  const { tenantSlug } = await params;
  const { ctx, employee } = await loadMe(tenantSlug);
  if (!employee) {
    // An employee who has left keeps their payslips only (MODULES L).
    if (ctx.employeeId && usable(ctx, "self.payslip.view")) redirect(`/${ctx.tenantSlug}/me/payslips`);
    return null;
  }
  const today = todayOf(ctx);
  const t = await getTranslations("employees");
  const tm = await getTranslations("me");
  return (
    <div className="flex flex-col gap-6">
      <p className="text-muted-foreground" role="note">
        {tm("readOnly")}
      </p>
      <WorkSummary employee={employee} />
      <PersonalDetails employee={employee} />
      {employee.identities && employee.identities.length > 0 ? (
        <Section title={t("identity.title")}>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("fields.identityType")}</TableHead>
                  <TableHead>{t("fields.identityNumber")}</TableHead>
                  <TableHead>{t("fields.expiryDate")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {employee.identities.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell>{t(`identityTypes.${i.type}`)}</TableCell>
                    <TableCell>
                      <bdi className="font-mono">{i.number}</bdi>
                    </TableCell>
                    <TableCell>
                      <Day value={i.expiryDate} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Section>
      ) : null}
      {employee.bankAccounts && employee.bankAccounts.length > 0 ? (
        <Section title={t("bank.title")}>
          <ul className="flex flex-col gap-2">
            {employee.bankAccounts
              .filter((b) => b.effectiveFrom <= today && (!b.effectiveTo || b.effectiveTo > today))
              .map((b) => (
                <li key={b.id} className="flex flex-col">
                  <span className="font-medium">{b.bankName}</span>
                  <bdi className="font-mono">{b.iban.replace(/(.{4})/g, "$1 ").trim()}</bdi>
                </li>
              ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}
