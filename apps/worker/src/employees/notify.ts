import type { DbClient } from "@dmhr/database";
import type { Member } from "./audience";

type Db = Pick<DbClient, "notification" | "outboxEvent">;

/**
 * An in-app notification (and its realtime nudge) plus an email, through the outbox (ADR-0007),
 * in the caller's transaction. Params carry both languages' names; each language's message uses
 * its own (`{employeeAr}` or `{employeeEn}`).
 */
export async function notifyMember(
  tx: Db,
  tenantId: string,
  member: Member,
  input: {
    eventCode: string;
    params: Record<string, string | number>;
    entityType: string;
    entityId: string;
    linkPath: string;
    email: { template: "document_expiring" | "document_expired" | "probation_ending"; link: string } | null;
  },
): Promise<void> {
  const n = await tx.notification.create({
    data: {
      tenantId,
      recipientMembershipId: member.membershipId,
      category: input.entityType === "document" ? "documents" : "employees",
      eventCode: input.eventCode,
      params: input.params,
      entityType: input.entityType,
      entityId: input.entityId,
      linkPath: input.linkPath,
    },
    select: { id: true },
  });
  const events: { tenantId: string; type: string; payload: object }[] = [
    {
      tenantId,
      type: "notification.created",
      payload: { notificationId: n.id, userId: member.userId, membershipId: member.membershipId },
    },
  ];
  if (input.email) {
    const params = Object.fromEntries(Object.entries(input.params).map(([k, v]) => [k, String(v)]));
    events.push({
      tenantId,
      type: "email.send",
      payload: {
        to: member.email,
        locale: member.locale,
        template: input.email.template,
        params: { ...params, link: input.email.link },
      },
    });
  }
  await tx.outboxEvent.createMany({ data: events });
}
