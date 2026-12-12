import ar from "@dmhr/i18n/messages/ar.json" with { type: "json" };
import en from "@dmhr/i18n/messages/en.json" with { type: "json" };
import type { EmailMessage } from "./mailer";

/**
 * Transactional email templates (ARCHITECTURE §12). The wording lives in packages/i18n under
 * `email.*`, next to the UI strings, so both languages are reviewed together and the key check
 * keeps them in step. Arabic messages are sent right-to-left.
 */
export const EMAIL_TEMPLATES = [
  "verify_email",
  "reset_password",
  "two_factor_code",
  "security_notice",
  "invitation",
  // Billing (Phase 6)
  "trial_ending",
  "trial_ended",
  "payment_failed",
  "subscription_suspended",
  "subscription_cancelled",
  "invoice_issued",
  "credit_note_issued",
  "support_access_requested",
  // Employees and documents (Phase 8)
  "document_expiring",
  "document_expired",
  "probation_ending",
  // Any in-app notification sent by email (Phase 14, D71)
  "notification",
] as const;
export type EmailTemplate = (typeof EMAIL_TEMPLATES)[number];
export type EmailLocale = "ar" | "en";

export type RenderInput = {
  to: string;
  locale: EmailLocale;
  template: EmailTemplate;
  params: Record<string, string | null | undefined>;
};

type Catalogue = { email: Record<string, Record<string, string> | string> };
const CATALOGUES: Record<EmailLocale, Catalogue> = { ar: ar as Catalogue, en: en as Catalogue };

const SECURITY_EVENTS = [
  "new_sign_in",
  "password_changed",
  "two_factor_enabled",
  "two_factor_disabled",
  "existing_account_signup",
];

/** Params holding an ISO instant, shown as a date and time in the reader's language. */
const DATE_PARAMS = ["trialEndsAt", "graceEndsAt", "purgeAfter"];

/** Params holding a calendar date (YYYY-MM-DD), shown as a date in the reader's language. */
const DAY_PARAMS = ["expiryDate", "probationEndDate"];

function formatDay(iso: string | null | undefined, locale: EmailLocale): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso ?? "";
  return new Intl.DateTimeFormat(`${locale === "en" ? "en-GB" : "ar"}-u-nu-latn-ca-gregory`, {
    timeZone: "UTC",
    dateStyle: "medium",
  }).format(new Date(`${iso}T00:00:00Z`));
}

function interpolate(text: string, params: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (_, name: string) => params[name] ?? "");
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** "15 Mar 2026, 08:00" in Riyadh time, Western digits (DESIGN_SYSTEM §3.3). */
function formatWhen(iso: string | null | undefined, locale: EmailLocale): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(`${locale === "en" ? "en-GB" : "ar"}-u-nu-latn-ca-gregory`, {
    timeZone: "Asia/Riyadh",
    dateStyle: "medium",
    timeStyle: "short",
    hourCycle: "h23",
  }).format(d);
}

export function renderEmail(input: RenderInput): EmailMessage {
  const cat = CATALOGUES[input.locale].email;
  const section = cat[input.template];
  if (!section || typeof section === "string") throw new Error(`unknown email template ${input.template}`);
  const footer = typeof cat.footer === "string" ? cat.footer : "";
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.params)) {
    params[k] = DATE_PARAMS.includes(k)
      ? formatWhen(v, input.locale)
      : DAY_PARAMS.includes(k)
        ? formatDay(v, input.locale)
        : (v ?? "");
  }

  let subject: string;
  let paragraphs: string[];
  if (input.template === "security_notice") {
    const event = params.event ?? "";
    if (!SECURITY_EVENTS.includes(event)) throw new Error(`unknown security event ${event}`);
    subject = section.subject!;
    const details = interpolate(section.details!, {
      at: formatWhen(params.at, input.locale),
      ip: params.ip || "—",
      userAgent: params.userAgent || "—",
    });
    paragraphs = [section[event]!, details, section.advice!];
  } else {
    subject = interpolate(section.subject!, params);
    paragraphs = interpolate(section.body!, params).split("\n\n");
  }

  const dir = input.locale === "ar" ? "rtl" : "ltr";
  const text = [...paragraphs, footer].join("\n\n");
  const html = [
    `<!doctype html><html lang="${input.locale}" dir="${dir}"><body style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#0f172a">`,
    ...paragraphs.map((p) => {
      const code = params.code && p.trim() === params.code;
      const style = code
        ? ' style="font-size:24px;font-weight:bold;letter-spacing:4px;direction:ltr;unicode-bidi:isolate"'
        : "";
      return `<p${style}>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`;
    }),
    `<p style="color:#64748b;font-size:12px">${escapeHtml(footer)}</p></body></html>`,
  ].join("");

  return { to: input.to, subject, text, html, lang: input.locale };
}
