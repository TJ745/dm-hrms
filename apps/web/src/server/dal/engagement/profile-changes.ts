import "server-only";
import type { DbClient, Prisma, Tx } from "@dmhr/database";
import { type ProfileChangeInput, profileChangeInput } from "@dmhr/validation";
import { audit } from "../../audit";
import { type TenantContext, inTenant, requirePermission } from "../../context";
import { DomainError } from "../../result";
import { day, iso, positionsOf, todayOf } from "../employees/access";
import { fullNameAr, fullNameEn } from "../employees/employees";
import { isUniqueViolation } from "../organization/scope";
import {
  type SubjectDetail,
  cancelInstance,
  ensureDefaultDefinition,
  registerSubject,
  startWorkflow,
} from "../workflow";
import { hrSteps } from "./hr-requests";

/**
 * Profile change requests (MODULES M; D65). An employee asks to change their contact details
 * (mobile, personal email, address, marital status), their emergency contacts or their
 * dependants; HR admins approve it through the workflow and the change is applied on approval.
 * Names, identity numbers, nationality and bank accounts stay with HR. One request waits at a
 * time; it is an `employee_event` of type `profile_change` that never blocks lifecycle events.
 */

export const PROFILE_CHANGE_SUBJECT = "employee_profile_change";

/** The stored request: the validated input (schema_version 1). */
function changeOf(payload: unknown): ProfileChangeInput | null {
  const parsed = profileChangeInput.safeParse(payload);
  return parsed.success ? parsed.data : null;
}

export async function requestProfileChange(
  db: DbClient,
  ctx: TenantContext,
  input: ProfileChangeInput,
): Promise<{ eventId: string; status: "pending" | "applied" }> {
  requirePermission(ctx, "self.profile.request_change");
  if (!ctx.employeeId) throw new DomainError("BUSINESS_RULE", "errors.attendance.noEmployee");
  const employeeId = ctx.employeeId;
  return inTenant(db, ctx, async (tx) => {
    const employee = await tx.employee.findFirst({
      where: { tenantId: ctx.tenantId, id: employeeId, deletedAt: null },
      select: { status: true },
    });
    const position = (await positionsOf(tx, ctx.tenantId, [employeeId], todayOf(ctx))).get(employeeId);
    if (!employee || employee.status === "exited" || !position)
      throw new DomainError("BUSINESS_RULE", "errors.payroll.notEmployed");
    if (input.section === "dependants") {
      const ids = input.dependants.flatMap((d) => (d.id ? [d.id] : []));
      const known = await tx.dependant.count({ where: { tenantId: ctx.tenantId, employeeId, id: { in: ids } } });
      if (known !== new Set(ids).size || ids.length !== new Set(ids).size) throw new DomainError("NOT_FOUND");
    }
    const { note, ...change } = input;
    let eventId: string;
    try {
      const event = await tx.employeeEvent.create({
        data: {
          tenantId: ctx.tenantId,
          employeeId,
          type: "profile_change",
          effectiveDate: day(todayOf(ctx)),
          payload: change as Prisma.InputJsonValue,
          note: note ?? null,
          status: "pending",
          requestedBy: ctx.membershipId,
        },
        select: { id: true },
      });
      eventId = event.id;
    } catch (error) {
      if (isUniqueViolation(error)) throw new DomainError("CONFLICT", "errors.profileChanges.pending");
      throw error;
    }
    await ensureDefaultDefinition(tx, ctx, {
      subjectType: PROFILE_CHANGE_SUBJECT,
      nameAr: "تعديل بيانات الموظف",
      nameEn: "Profile change",
      steps: await hrSteps(tx, ctx.tenantId),
    });
    const started = await startWorkflow(tx, ctx, {
      subjectType: PROFILE_CHANGE_SUBJECT,
      subjectId: eventId,
      attrs: { companyId: position.companyId, branchId: position.branchId, section: input.section },
      employeeId,
      companyId: position.companyId,
    });
    await tx.employeeEvent.update({ where: { id: eventId }, data: { workflowInstanceId: started.instanceId } });
    await audit(tx, ctx, {
      action: "employee.profile_change_submit",
      entityType: "employee",
      entityId: employeeId,
      changes: { eventId, section: input.section },
    });
    if (started.status === "approved") {
      await applyProfileChange(tx, ctx, eventId);
      return { eventId, status: "applied" };
    }
    return { eventId, status: "pending" };
  });
}

/** Applies an approved change in the approver's transaction. */
async function applyProfileChange(tx: Tx, ctx: TenantContext, eventId: string): Promise<void> {
  const event = await tx.employeeEvent.findFirst({ where: { tenantId: ctx.tenantId, id: eventId } });
  if (!event || event.type !== "profile_change" || event.status !== "pending") return;
  const change = changeOf(event.payload);
  if (!change) throw new DomainError("BUSINESS_RULE", "errors.profileChanges.invalid");
  const employeeId = event.employeeId;
  await tx.$queryRaw`SELECT id FROM employee WHERE tenant_id = ${ctx.tenantId}::uuid AND id = ${employeeId}::uuid FOR UPDATE`;
  switch (change.section) {
    case "contact":
      await tx.employee.update({
        where: { id: employeeId },
        data: {
          mobile: change.mobile,
          personalEmail: change.personalEmail,
          address: change.address as Prisma.InputJsonValue,
          maritalStatus: change.maritalStatus,
          version: { increment: 1 },
        },
      });
      break;
    case "emergency_contacts": {
      await tx.emergencyContact.deleteMany({ where: { tenantId: ctx.tenantId, employeeId } });
      const primary = change.contacts.findIndex((c) => c.isPrimary);
      if (change.contacts.length > 0)
        await tx.emergencyContact.createMany({
          data: change.contacts.map((c, i) => ({
            tenantId: ctx.tenantId,
            employeeId,
            name: c.name,
            relationship: c.relationship,
            phone: c.phone,
            isPrimary: i === (primary < 0 ? 0 : primary),
          })),
        });
      break;
    }
    case "dependants": {
      // Existing dependants keep their ID number; ones left out are removed.
      const kept = change.dependants.flatMap((d) => (d.id ? [d.id] : []));
      await tx.dependant.deleteMany({ where: { tenantId: ctx.tenantId, employeeId, id: { notIn: kept } } });
      for (const d of change.dependants) {
        const data = {
          nameAr: d.nameAr,
          nameEn: d.nameEn,
          relationship: d.relationship,
          birthDate: d.birthDate ? day(d.birthDate) : null,
        };
        const updated = d.id
          ? await tx.dependant.updateMany({ where: { tenantId: ctx.tenantId, employeeId, id: d.id }, data })
          : { count: 0 };
        if (updated.count === 0) await tx.dependant.create({ data: { tenantId: ctx.tenantId, employeeId, ...data } });
      }
      break;
    }
  }
  await tx.employeeEvent.update({ where: { id: event.id }, data: { status: "applied", appliedAt: ctx.now() } });
  await audit(tx, ctx, {
    action: "employee.profile_change_apply",
    entityType: "employee",
    entityId: employeeId,
    changes: { eventId: event.id, section: change.section },
  });
}

export type MyProfileChange = {
  id: string;
  section: string;
  status: string;
  workflowInstanceId: string | null;
  createdAt: Date;
};

/** The member's waiting request, if any, and their last few decided ones. */
export async function myProfileChanges(db: DbClient, ctx: TenantContext): Promise<MyProfileChange[]> {
  requirePermission(ctx, "self.profile.request_change");
  if (!ctx.employeeId) return [];
  const employeeId = ctx.employeeId;
  const rows = await inTenant(db, ctx, (tx) =>
    tx.employeeEvent.findMany({
      where: { tenantId: ctx.tenantId, employeeId, type: "profile_change" },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, payload: true, status: true, workflowInstanceId: true, createdAt: true },
    }),
  );
  return rows.map((r) => ({
    id: r.id,
    section: changeOf(r.payload)?.section ?? "contact",
    status: r.status,
    workflowInstanceId: r.workflowInstanceId,
    createdAt: r.createdAt,
  }));
}

export async function withdrawProfileChange(db: DbClient, ctx: TenantContext, eventId: string): Promise<void> {
  const event = await inTenant(db, ctx, (tx) =>
    tx.employeeEvent.findFirst({ where: { tenantId: ctx.tenantId, id: eventId, type: "profile_change" } }),
  );
  if (!event || event.requestedBy !== ctx.membershipId) throw new DomainError("NOT_FOUND");
  if (event.status !== "pending" || !event.workflowInstanceId)
    throw new DomainError("BUSINESS_RULE", "errors.payroll.notPending");
  await cancelInstance(db, ctx, { instanceId: event.workflowInstanceId });
}

/** What the request asks for, for the approval page and the event page. */
export function profileChangeDetails(payload: unknown): SubjectDetail[] {
  const change = changeOf(payload);
  if (!change) return [];
  const details: SubjectDetail[] = [
    { label: "me.changes.section", value: `me.changes.sections.${change.section}`, kind: "key" },
  ];
  switch (change.section) {
    case "contact": {
      const a = change.address;
      const address = [a.building, a.street, a.district, a.city, a.postalCode].filter(Boolean).join(", ");
      details.push(
        { label: "employees.fields.mobile", value: change.mobile, kind: "text" },
        { label: "employees.fields.personalEmail", value: change.personalEmail, kind: "text" },
        { label: "employees.fields.address", value: address || null, kind: "text" },
        {
          label: "employees.fields.maritalStatus",
          value: change.maritalStatus ? `employees.maritalStatuses.${change.maritalStatus}` : null,
          kind: change.maritalStatus ? "key" : "text",
        },
      );
      break;
    }
    case "emergency_contacts":
      if (change.contacts.length === 0) details.push({ label: "employees.family.contacts", value: null, kind: "text" });
      for (const c of change.contacts)
        details.push({
          label: "employees.family.contacts",
          value: `${c.name} · ${c.relationship} · ${c.phone}${c.isPrimary ? " ★" : ""}`,
          kind: "text",
        });
      break;
    case "dependants":
      if (change.dependants.length === 0)
        details.push({ label: "employees.family.dependants", value: null, kind: "text" });
      for (const d of change.dependants)
        details.push({
          label: "employees.family.dependants",
          value: [d.nameAr, d.nameEn, d.relationship, d.birthDate].filter(Boolean).join(" · "),
          kind: "text",
        });
      break;
  }
  return details;
}

registerSubject(PROFILE_CHANGE_SUBJECT, {
  linkPath: (id) => `/employees/events/${id}`,
  describe: async (tx, ctx, eventId) => {
    const event = await tx.employeeEvent.findFirst({
      where: { tenantId: ctx.tenantId, id: eventId },
      include: {
        employee: {
          select: {
            employeeNumber: true,
            firstNameAr: true,
            fatherNameAr: true,
            grandfatherNameAr: true,
            familyNameAr: true,
            firstNameEn: true,
            fatherNameEn: true,
            grandfatherNameEn: true,
            familyNameEn: true,
          },
        },
      },
    });
    if (!event) return [];
    const e = event.employee;
    return [
      {
        label: "employees.fields.employee",
        value: `${e.employeeNumber} · ${fullNameAr(e)} · ${fullNameEn(e)}`,
        kind: "text",
      },
      { label: "employees.events.effectiveDate", value: iso(event.effectiveDate), kind: "date" },
      ...profileChangeDetails(event.payload),
      ...(event.note ? [{ label: "employees.events.note", value: event.note, kind: "text" as const }] : []),
    ];
  },
  onFinished: async (tx, ctx, finished) => {
    if (finished.status === "changes_requested") return;
    if (finished.status === "approved") return applyProfileChange(tx, ctx, finished.subjectId);
    await tx.employeeEvent.updateMany({
      where: { tenantId: ctx.tenantId, id: finished.subjectId, status: "pending" },
      data: { status: finished.status },
    });
  },
});
