import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { FEATURE_CODES, MODULES, PERMISSION_CODES, PLATFORM_ROLES, SENSITIVE_GROUPS } from "@dmhr/permissions";
import { LIMIT_CODES, ZATCA_ENVIRONMENTS } from "@dmhr/validation";
import { describe, expect, it } from "vitest";
import ar from "../../../../packages/i18n/messages/ar.json";
import en from "../../../../packages/i18n/messages/en.json";

// Every message key the code names must exist in both languages (DESIGN_SYSTEM §8: every string
// lives in packages/i18n). Static keys are found by scanning the source; keys built at run time
// are checked from the enumerations they come from.

type Tree = { [k: string]: string | Tree };
const has = (tree: Tree, key: string) => {
  let node: string | Tree | undefined = tree;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null) return false;
    node = node[part];
  }
  return typeof node === "string";
};
const missingIn = (keys: Iterable<string>) =>
  [...keys].flatMap((k) => [...(has(en as Tree, k) ? [] : [`en:${k}`]), ...(has(ar as Tree, k) ? [] : [`ar:${k}`])]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

const ROOT = path.resolve(import.meta.dirname, "../..");
const sources = [...files(path.join(ROOT, "src")), ...files(path.resolve(ROOT, "../../packages/validation/src"))].map(
  (p) => ({ p, text: readFileSync(p, "utf8") }),
);

describe("message catalogues", () => {
  it("contain every errors.* key the code returns", () => {
    const keys = new Set<string>();
    for (const { text } of sources) {
      for (const m of text.matchAll(/["'](errors\.[A-Za-z]+(?:\.[A-Za-z]+)*)["']/g)) keys.add(m[1]!);
    }
    expect(keys.size).toBeGreaterThan(20);
    expect(missingIn(keys)).toEqual([]);
  });

  it("contain every static key passed to a translator", () => {
    const keys = new Set<string>();
    for (const { text } of sources) {
      // Walk the file in order: `const t = await getTranslations("ns")` (or useTranslations, or a
      // destructured Promise.all entry) binds t to ns until the next binding of t.
      const bindings = new Map<string, string>();
      const pattern =
        /const (\w+) = (?:await )?(?:get|use)Translations\((?:"([\w.]+)")?\)|(?<![\w.])(\w+)(?:\.rich|\.has)?\("([\w.]+)"/g;
      for (const m of text.matchAll(pattern)) {
        if (m[1]) bindings.set(m[1], m[2] ?? "");
        else if (m[3] && bindings.has(m[3])) {
          const ns = bindings.get(m[3]);
          keys.add(ns ? `${ns}.${m[4]}` : m[4]!);
        }
      }
    }
    expect(keys.size).toBeGreaterThan(200);
    expect(missingIn(keys)).toEqual([]);
  });

  it("label every permission, module and sensitive group", () => {
    expect(
      missingIn([
        ...PERMISSION_CODES.map((c) => `permissions.codes.${c.replaceAll(".", "_")}`),
        ...MODULES.map((m) => `permissions.modules.${m}`),
        ...SENSITIVE_GROUPS.map((g) => `permissions.sensitive.${g}`),
      ]),
    ).toEqual([]);
  });

  it("cover the run-time keys of statuses, workflow and email", () => {
    const keys = [
      ...["active", "invited", "deactivated"].map((s) => `members.statuses.${s}`),
      ...["tenant", "company", "branch", "department"].map((s) => `members.scopes.${s}`),
      ...["pending", "approved", "rejected", "changes_requested", "cancelled"].map((s) => `workflow.statuses.${s}`),
      ...[
        "submit",
        "approve",
        "reject",
        "request_changes",
        "reassign",
        "delegate",
        "cancel",
        "escalate",
        "resubmit",
        "skip",
      ].map((a) => `workflow.actions.${a}`),
      ...["approved", "rejected", "changes_requested"].map((d) => `approvals.decide.done.${d}`),
      ...["taskAssigned", "requestApproved", "requestRejected", "changesRequested", "requestCancelled"].map(
        (e) => `notifications.events.workflow.${e}`,
      ),
      ...["user", "system", "support", "platform"].map((a) => `audit.actorTypes.${a}`),
      ...["password", "password_totp", "password_email_code", "password_backup_code", "email_verification"].map(
        (m) => `account.history.methods.${m}`,
      ),
      ...["success", "failure", "two_factor_required"].map((o) => `account.history.outcomes.${o}`),
      ...["totp", "email", "backup"].flatMap((m) => [
        `auth.twoFactor.${m}.description`,
        `auth.twoFactor.${m}.label`,
        `auth.twoFactor.${m}.switch`,
      ]),
      ...["inbox", "requests"].map((k) => `approvals.tabs.${k}`),
      ...["verify_email", "reset_password", "two_factor_code"].flatMap((tpl) => [
        `email.${tpl}.subject`,
        `email.${tpl}.body`,
      ]),
      ...[
        "new_sign_in",
        "password_changed",
        "two_factor_enabled",
        "two_factor_disabled",
        "existing_account_signup",
      ].map((e) => `email.security_notice.${e}`),
      "email.invitation.subject",
      "email.invitation.body",
    ];
    expect(missingIn(keys)).toEqual([]);
  });

  it("cover the run-time keys of billing, support access, export and the platform console", () => {
    const tenantStatuses = [
      "pending_verification",
      "trialing",
      "active",
      "past_due",
      "suspended",
      "cancelled",
      "purged",
    ];
    const keys = [
      ...["trialing", "active", "past_due", "suspended", "cancelled"].map((s) => `billing.status.${s}`),
      ...LIMIT_CODES.map((c) => `billing.limits.${c}`),
      ...FEATURE_CODES.map((c) => `billing.features.${c}`),
      ...["monthly", "annual"].flatMap((i) => [`billing.plans.${i}`, `testGateway.per.${i}`]),
      ...["invoice", "credit_note"].map((k) => `billing.invoices.kinds.${k}`),
      ...["draft", "issued", "paid", "void"].map((s) => `billing.invoices.statuses.${s}`),
      ...["pending", "cleared", "rejected"].map((s) => `billing.invoices.zatcaStatuses.${s}`),
      ...["requested", "approved", "rejected", "revoked", "expired"].map((s) => `supportAccess.statuses.${s}`),
      ...["members", "invoices", "audit_log"].flatMap((d) => [
        `export.datasets.${d}.title`,
        `export.datasets.${d}.body`,
      ]),
      ...["subscribe", "update_method", "pay_invoice"].map((p) => `testGateway.purpose.${p}`),
      ...["success", "declineLater", "refused"].map((c) => `testGateway.cards.${c}`),
      ...tenantStatuses.map((s) => `platform.tenantStatus.${s}`),
      ...PLATFORM_ROLES.map((r) => `platform.nav.roles.${r}`),
      ...["trial_expired", "payment_failed", "platform"].map((c) => `platform.tenant.causes.${c}`),
      ...["requested", "approved", "rejected", "revoked"].map((s) => `platform.tenant.grantStatus.${s}`),
      ...["on", "off", "plan"].map((s) => `platform.tenant.overrides.states.${s}`),
      ...["value", "unlimited", "plan"].map((m) => `platform.tenant.overrides.modes.${m}`),
      ...ZATCA_ENVIRONMENTS.map((e) => `platform.settings.zatca.environments.${e}`),
      ...["compliance", "active", "retired"].map((s) => `platform.settings.zatca.statuses.${s}`),
    ];
    expect(missingIn(keys)).toEqual([]);
  });
});
