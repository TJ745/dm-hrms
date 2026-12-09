import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { Day } from "@/components/dates";
import { todayOf } from "@/server/dal/employees/access";
import type { EmployeeDetail } from "@/server/dal/employees/employees";
import type { Address } from "../../organization/org-ui";
import { PersonalDetails, Section, WorkSummary } from "../record-sections";
import { loadEmployee } from "./load";
import {
  BankDialog,
  EditProfileDialog,
  IdentityDialog,
  InviteDialog,
  PhotoUpload,
  RetireIdentityButton,
} from "./profile-controls";

export async function generateMetadata({
  params,
}: PageProps<"/[tenantSlug]/employees/[employeeId]">): Promise<Metadata> {
  const { tenantSlug, employeeId } = await params;
  const { employee } = await loadEmployee(tenantSlug, employeeId);
  return { title: (await getLocale()) === "ar" ? employee.nameAr : employee.nameEn };
}

/** The profile tab: work, personal details, identity, bank and self-service access. */
export default async function EmployeeProfilePage({ params }: PageProps<"/[tenantSlug]/employees/[employeeId]">) {
  const { tenantSlug, employeeId } = await params;
  const { ctx, employee } = await loadEmployee(tenantSlug, employeeId);
  const t = await getTranslations("employees");
  const slug = ctx.tenantSlug;
  const profile = employee.profile;
  return (
    <div className="flex flex-col gap-6">
      {employee.level === "limited" ? (
        <p className="text-muted-foreground" role="note">
          {t("record.limitedNote")}
        </p>
      ) : null}
      <WorkSummary employee={employee} />
      {profile ? (
        <PersonalDetails
          employee={employee}
          actions={
            employee.can.update ? (
              <EditProfileDialog
                slug={slug}
                employeeId={employee.id}
                version={employee.version}
                defaults={{
                  ...employee.names,
                  ...profile,
                  workEmail: employee.workEmail,
                  address: profile.address as unknown as Address,
                }}
              />
            ) : null
          }
        />
      ) : null}
      {employee.can.update ? (
        <Section title={t("photo.title")}>
          <PhotoUpload slug={slug} employeeId={employee.id} hasPhoto={employee.photoUrl !== null} />
        </Section>
      ) : null}
      <Identities employee={employee} slug={slug} />
      <BankAccounts employee={employee} slug={slug} today={todayOf(ctx)} />
      {employee.account ? (
        <Section
          title={t("invite.section")}
          actions={
            employee.can.invite && !employee.account.invitationPending ? (
              <InviteDialog
                slug={slug}
                employeeId={employee.id}
                defaultEmail={employee.workEmail ?? profile?.personalEmail ?? null}
              />
            ) : null
          }
        >
          <p>
            {employee.account.linked
              ? t("invite.linked")
              : employee.account.invitationPending
                ? t("invite.pending")
                : t("invite.none")}
          </p>
        </Section>
      ) : null}
    </div>
  );
}

async function Identities({ employee, slug }: { employee: EmployeeDetail; slug: string }) {
  if (!employee.identities) return null;
  const t = await getTranslations("employees");
  const manage = employee.can.identityManage;
  return (
    <Section
      title={t("identity.title")}
      description={t("identity.description")}
      actions={manage ? <IdentityDialog slug={slug} employeeId={employee.id} /> : null}
    >
      {employee.identities.length === 0 ? (
        <p className="text-muted-foreground">{t("identity.empty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("fields.identityType")}</TableHead>
                <TableHead>{t("fields.identityNumber")}</TableHead>
                <TableHead>{t("fields.issueDate")}</TableHead>
                <TableHead>{t("fields.expiryDate")}</TableHead>
                {manage ? <TableHead className="text-end">{t("actions")}</TableHead> : null}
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
                    <Day value={i.issueDate} />
                  </TableCell>
                  <TableCell>
                    <Day value={i.expiryDate} />
                    {i.expiryHijri ? (
                      <span className="ms-2 text-caption text-muted-foreground">
                        (<bdi className="tabular">{i.expiryHijri}</bdi> {t("fields.hijriSuffix")})
                      </span>
                    ) : null}
                  </TableCell>
                  {manage ? (
                    <TableCell className="text-end">
                      <div className="flex justify-end gap-1">
                        <IdentityDialog slug={slug} employeeId={employee.id} identity={i} />
                        <RetireIdentityButton slug={slug} employeeId={employee.id} identityId={i.id} type={i.type} />
                      </div>
                    </TableCell>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Section>
  );
}

async function BankAccounts({ employee, slug, today }: { employee: EmployeeDetail; slug: string; today: string }) {
  if (!employee.bankAccounts) return null;
  const t = await getTranslations("employees");
  return (
    <Section
      title={t("bank.title")}
      actions={employee.can.bankManage ? <BankDialog slug={slug} employeeId={employee.id} today={today} /> : null}
    >
      {employee.bankAccounts.length === 0 ? (
        <p className="text-muted-foreground">{t("bank.empty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("bank.bankName")}</TableHead>
                <TableHead>{t("bank.iban")}</TableHead>
                <TableHead>{t("bank.accountHolder")}</TableHead>
                <TableHead>{t("bank.effectiveFrom")}</TableHead>
                <TableHead>{t("bank.status")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {employee.bankAccounts.map((b) => {
                const current = b.effectiveFrom <= today && (!b.effectiveTo || b.effectiveTo > today);
                const future = b.effectiveFrom > today;
                return (
                  <TableRow key={b.id}>
                    <TableCell>{b.bankName}</TableCell>
                    <TableCell>
                      <bdi className="font-mono">{b.iban.replace(/(.{4})/g, "$1 ").trim()}</bdi>
                    </TableCell>
                    <TableCell>{b.accountHolder}</TableCell>
                    <TableCell>
                      <Day value={b.effectiveFrom} />
                    </TableCell>
                    <TableCell>
                      <Badge variant={current ? "success" : future ? "info" : "neutral"}>
                        {t(current ? "bank.current" : future ? "bank.scheduled" : "bank.previous")}
                      </Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </Section>
  );
}
