import ar from "@dmhr/i18n/messages/ar.json" with { type: "json" };
import en from "@dmhr/i18n/messages/en.json" with { type: "json" };

/**
 * A notification's text in the recipient's language, for email and push (MODULES P: "each
 * message is rendered in the recipient's language"). Same messages as the in-app inbox
 * (`notifications.events.*`), with `{subject}` filled from the workflow subject's name.
 */
export type TextLocale = "ar" | "en";
type Tree = { [key: string]: string | Tree };

const CATALOGUES: Record<TextLocale, Tree> = { ar: ar as unknown as Tree, en: en as unknown as Tree };

function lookup(tree: Tree, path: string): string | null {
  let node: string | Tree | undefined = tree;
  for (const part of path.split(".")) {
    if (typeof node !== "object" || node === null) return null;
    node = node[part];
  }
  return typeof node === "string" ? node : null;
}

/** Finds the `}` closing the `{` at `open`, skipping nested braces. */
function closing(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "{") depth++;
    else if (text[i] === "}" && --depth === 0) return i;
  }
  return -1;
}

/**
 * The ICU MessageFormat subset the catalogue uses: `{name}`, and `{n, plural, …}` and
 * `{x, select, …}` with `=N`, plural categories and `other`, `#` standing for the number.
 */
export function formatMessage(
  text: string,
  params: Readonly<Record<string, string | number>>,
  locale: TextLocale,
): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const open = text.indexOf("{", i);
    if (open < 0) {
      out += text.slice(i);
      break;
    }
    out += text.slice(i, open);
    const end = closing(text, open);
    if (end < 0) {
      out += text.slice(open);
      break;
    }
    const inner = text.slice(open + 1, end);
    const comma = inner.indexOf(",");
    if (comma < 0) {
      out += String(params[inner.trim()] ?? "");
    } else {
      const name = inner.slice(0, comma).trim();
      const rest = inner.slice(comma + 1);
      const comma2 = rest.indexOf(",");
      const kind = (comma2 < 0 ? rest : rest.slice(0, comma2)).trim();
      const body = comma2 < 0 ? "" : rest.slice(comma2 + 1);
      const value = params[name];
      if (kind === "plural" || kind === "select") {
        const options = new Map<string, string>();
        let j = 0;
        while (j < body.length) {
          const b = body.indexOf("{", j);
          if (b < 0) break;
          const key = body.slice(j, b).trim();
          const e = closing(body, b);
          if (e < 0) break;
          options.set(key, body.slice(b + 1, e));
          j = e + 1;
        }
        let chosen: string | undefined;
        if (kind === "plural") {
          const n = Number(value);
          chosen = options.get(`=${n}`) ?? options.get(new Intl.PluralRules(locale).select(n)) ?? options.get("other");
          chosen = chosen === undefined ? "" : formatMessage(chosen, params, locale).replace(/#/g, String(n));
        } else {
          chosen = options.get(String(value)) ?? options.get("other") ?? "";
          chosen = formatMessage(chosen, params, locale);
        }
        out += chosen;
      } else {
        out += String(value ?? "");
      }
    }
    i = end + 1;
  }
  return out;
}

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
