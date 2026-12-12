import ar from "@dmhr/i18n/messages/ar.json" with { type: "json" };
import en from "@dmhr/i18n/messages/en.json" with { type: "json" };
import { type MessageTree, formatMessage, lookupMessage as lookup } from "@dmhr/i18n";

/**
 * A notification's text in the recipient's language, for email and push (MODULES P: "each
 * message is rendered in the recipient's language"). Same messages as the in-app inbox
 * (`notifications.events.*`), with `{subject}` filled from the workflow subject's name.
 */
export type TextLocale = "ar" | "en";
type Tree = MessageTree;

const CATALOGUES: Record<TextLocale, Tree> = { ar: ar as unknown as Tree, en: en as unknown as Tree };

export { formatMessage };

export function renderNotificationText(
  locale: TextLocale,
  eventCode: string,
  params: Readonly<Record<string, string | number>>,
): string {
  const cat = CATALOGUES[locale];
  const message = lookup(cat, `notifications.events.${eventCode}`) ?? lookup(cat, "notifications.events.generic") ?? "";
  const subjectType = typeof params.subjectType === "string" ? params.subjectType : null;
  const subject = subjectType
    ? (lookup(cat, `workflow.subjects.${subjectType}`) ?? lookup(cat, "workflow.subjects.unknown") ?? "")
    : "";
  return formatMessage(message, { ...params, subject }, locale);
}
