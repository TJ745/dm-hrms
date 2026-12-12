import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Day, DateTime } from "@/components/dates";
import { allows, usable } from "@/server/context";
import { myProfileChanges } from "@/server/dal/engagement/profile-changes";
import { todayOf } from "@/server/dal/employees/access";
import { getEmployeeRelations } from "@/server/dal/employees/employees";
import { appDb } from "@/server/db";
import { pageRead } from "@/server/tenant-context";
import { PersonalDetails, Section, WorkSummary } from "../employees/record-sections";
import { loadMe } from "./load";
import {
  ContactChangeDialog,
  DependantsChangeDialog,
  EmergencyContactsChangeDialog,
  WithdrawProfileChangeButton,
} from "./profile-change-forms";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("me"))("title") };
}

/**
 * The employee's own profile (D46). Their identity and bank details are their own, so they see
 * them without the HR permissions (and the read isn't audited as sensitive). Contact details,
 * emergency contacts and dependants can be changed through a request HR approves (D65).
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
  const db = appDb();
  const canChange = allows(ctx, "self.profile.request_change");
  const [relations, changes] = await Promise.all([
    pageRead(getEmployeeRelations(db, ctx, employee.id)),
    canChange ? myProfileChanges(db, ctx) : Promise.resolve([]),
  ]);
  const pendingChange = changes.find((c) => c.status === "pending") ?? null;
  const slug = ctx.tenantSlug;
  const profile = employee.profile;
  return (
    <div className="flex flex-col gap-6">
      <p className="text-muted-foreground" role="note">
        {canChange ? tm("changes.intro") : tm("readOnly")}
      </p>
      {pendingChange ? (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg border bg-card p-4">
          <Badge variant="info">{tm("changes.pending")}</Badge>
          <span>
            {tm(`changes.sections.${pendingChange.section}`)} · <DateTime value={pendingChange.createdAt} />
          </span>
          <WithdrawProfileChangeButton slug={slug} eventId={pendingChange.id} />
        </div>
      ) : null}
      {canChange && !pendingChange && profile ? (
        <div className="flex flex-wrap gap-2">
          <ContactChangeDialog
            slug={slug}
            defaults={{
              mobile: profile.mobile,
              personalEmail: profile.personalEmail,
              maritalStatus: profile.maritalStatus,
              address: {
                street: profile.address.street ?? null,
                building: profile.address.building ?? null,
                district: profile.address.district ?? null,
                city: profile.address.city ?? null,
                postalCode: profile.address.postalCode ?? null,
              },
            }}
          />
          <EmergencyContactsChangeDialog
            slug={slug}
            contacts={relations.contacts.map((c) => ({
              name: c.name,
              relationship: c.relationship,
              phone: c.phone,
              isPrimary: c.isPrimary,
            }))}
          />
          <DependantsChangeDialog
            slug={slug}
            dependants={relations.dependants.map((d) => ({
              id: d.id,
              nameAr: d.nameAr,
              nameEn: d.nameEn,
              relationship: d.relationship,
              birthDate: d.birthDate ?? "",
            }))}
          />
        </div>
      ) : null}
      <WorkSummary employee={employee} />
      <PersonalDetails employee={employee} />
      <Section title={t("family.contacts")}>
        {relations.contacts.length === 0 ? (
          <p className="text-muted-foreground">{t("family.noContacts")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {relations.contacts.map((c) => (
              <li key={c.id}>
                <span className="font-medium">{c.name}</span> · {c.relationship} · <bdi dir="ltr">{c.phone}</bdi>
                {c.isPrimary ? (
                  <Badge variant="neutral" className="ms-2">
                    {t("family.primary")}
                  </Badge>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title={t("family.dependants")}>
        {relations.dependants.length === 0 ? (
          <p className="text-muted-foreground">{t("family.noDependants")}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {relations.dependants.map((d) => (
              <li key={d.id}>
                <span className="font-medium">{d.nameAr}</span> · {d.nameEn} · {d.relationship}
                {d.birthDate ? (
                  <>
                    {" "}
                    · <Day value={d.birthDate} />
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Section>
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
