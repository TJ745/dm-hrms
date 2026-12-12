import "server-only";
import type { DbClient, Tx } from "@dmhr/database";
import type { Locale } from "@dmhr/i18n";

/**
 * Transactional outbox (ADR-0007). Side effects are recorded in the same transaction as the
 * change; the worker's relay delivers them. dmhr_app may only INSERT here (no SELECT), so
 * writes use createMany, which doesn't ask for the row back.
 */
export type OutboxEvent =
  | {
      type: "email.send";
      payload: EmailPayload;
    }
  | {
      /** An in-app notification was created: push the new unread count to the recipient. */
      type: "notification.created";
      payload: { notificationId: string; userId: string; membershipId: string };
    }
  | {
      /** Sessions were revoked for a tenant (or all tenants): disconnect the user's sockets. */
      type: "session.revoked";
      payload: { userId: string; tenantId: string | null };
    }
  | {
      /** A payroll run was set to `calculating`: the worker calculates it (Phase 11). */
      type: "payroll.calculate";
      payload: { tenantId: string; runId: string };
    }
  | {
      /** A payroll run was locked: the worker renders its payslip PDFs (Phase 11). */
      type: "payroll.payslips";
      payload: { tenantId: string; runId: string };
    }
  | {
      /** A final settlement was locked: the worker renders its statement PDF (Phase 12). */
      type: "settlement.statement";
      payload: { tenantId: string; settlementId: string };
    }
  | {
      /** A member asked for a report export: the worker builds the file as them (Phase 16, D79). */
      type: "report.export_requested";
      payload: { tenantId: string; exportId: string };
    };

/**
 * An email to render and send. Templates live in @dmhr/notifications. Codes and links are
 * secrets: the worker removes them from the payload once the email has been handed to SMTP.
 */
export type EmailPayload = {
  to: string;
  locale: Locale;
  template: "verify_email" | "reset_password" | "two_factor_code" | "security_notice" | "invitation";
  params: Record<string, string | null>;
};

export async function enqueue(tx: Tx | DbClient, tenantId: string | null, event: OutboxEvent): Promise<void> {
  await tx.outboxEvent.createMany({
    data: [{ tenantId, type: event.type, payload: event.payload }],
  });
}
