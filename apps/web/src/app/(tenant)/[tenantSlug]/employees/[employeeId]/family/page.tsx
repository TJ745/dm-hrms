import { Badge } from "@dmhr/ui/components/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@dmhr/ui/components/table";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Day } from "@/components/dates";
import { getEmployeeRelations } from "@/server/dal/employees/employees";
import { appDb } from "@/server/db";
import { pageRead } from "@/server/tenant-context";
import { Section } from "../../record-sections";
import { ContactDialog, DependantDialog, RemoveFamilyButton } from "../family-controls";
import { loadEmployee } from "../load";

/** Emergency contacts and dependants (MODULES E). A dependant's ID number is identity data. */
export default async function FamilyPage({ params }: PageProps<"/[tenantSlug]/employees/[employeeId]/family">) {
  const { tenantSlug, employeeId } = await params;
  const { ctx, employee } = await loadEmployee(tenantSlug, employeeId);
  if (employee.level === "limited") notFound();
  const relations = await pageRead(getEmployeeRelations(appDb(), ctx, employee.id));
  const t = await getTranslations("employees");
  const ar = (await getLocale()) === "ar";
  const slug = ctx.tenantSlug;
  const edit = employee.can.update;
  return (
    <div className="flex flex-col gap-6">
      <Section
        title={t("family.contacts")}
        actions={edit ? <ContactDialog slug={slug} employeeId={employee.id} /> : null}
      >
        {relations.contacts.length === 0 ? (
          <p className="text-muted-foreground">{t("family.noContacts")}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("family.name")}</TableHead>
                  <TableHead>{t("family.relationship")}</TableHead>
                  <TableHead>{t("family.phone")}</TableHead>
                  {edit ? <TableHead className="text-end">{t("actions")}</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {relations.contacts.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      {c.name}
                      {c.isPrimary ? (
                        <Badge variant="info" className="ms-2">
                          {t("family.primary")}
                        </Badge>
                      ) : null}
                    </TableCell>
                    <TableCell>{c.relationship}</TableCell>
                    <TableCell>
                      <bdi className="tabular">{c.phone}</bdi>
                    </TableCell>
                    {edit ? (
                      <TableCell className="text-end">
                        <div className="flex justify-end gap-1">
                          <ContactDialog slug={slug} employeeId={employee.id} contact={c} />
                          <RemoveFamilyButton
                            slug={slug}
                            employeeId={employee.id}
                            id={c.id}
                            kind="contact"
                            name={c.name}
                          />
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

      <Section
        title={t("family.dependants")}
        actions={
          edit ? (
            <DependantDialog slug={slug} employeeId={employee.id} withIdentity={employee.can.identityManage} />
          ) : null
        }
      >
        {relations.dependants.length === 0 ? (
          <p className="text-muted-foreground">{t("family.noDependants")}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("family.name")}</TableHead>
                  <TableHead>{t("family.relationship")}</TableHead>
                  <TableHead>{t("family.birthDate")}</TableHead>
                  {relations.seesIdentity ? <TableHead>{t("family.identityNumber")}</TableHead> : null}
                  {edit ? <TableHead className="text-end">{t("actions")}</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {relations.dependants.map((d) => {
                  const name = ar ? d.nameAr : d.nameEn;
                  return (
                    <TableRow key={d.id}>
                      <TableCell>{name}</TableCell>
                      <TableCell>{d.relationship}</TableCell>
                      <TableCell>
                        <Day value={d.birthDate} />
                      </TableCell>
                      {relations.seesIdentity ? (
                        <TableCell>
                          <bdi className="font-mono">{d.identityNumber ?? "—"}</bdi>
                        </TableCell>
                      ) : null}
                      {edit ? (
                        <TableCell className="text-end">
                          <div className="flex justify-end gap-1">
                            <DependantDialog
                              slug={slug}
                              employeeId={employee.id}
                              dependant={d}
                              withIdentity={employee.can.identityManage}
                            />
                            <RemoveFamilyButton
                              slug={slug}
                              employeeId={employee.id}
                              id={d.id}
                              kind="dependant"
                              name={name}
                            />
                          </div>
                        </TableCell>
                      ) : null}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>
    </div>
  );
}
