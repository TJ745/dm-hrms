/**
 * A tiny XML writer whose output is already in canonical form (C14N 1.1 of a whole document
 * without comments): no declaration, no self-closing tags, namespace declarations first and
 * sorted by prefix, other attributes sorted by name, and canonical escaping. The invoice hash
 * is SHA-256 over this form, so producing it directly means no parser or canonicalizer, and
 * no whitespace to disagree about (ZATCA hashes after removing the signature parts).
 */
export type XmlNode = { name: string; attrs: Record<string, string>; children: (XmlNode | string)[] };

export function el(
  name: string,
  attrsOrChildren?: Record<string, string> | (XmlNode | string | null | undefined | false)[] | string,
  maybeChildren?: (XmlNode | string | null | undefined | false)[] | string,
): XmlNode {
  let attrs: Record<string, string> = {};
  let kids: (XmlNode | string | null | undefined | false)[] | string = [];
  if (typeof attrsOrChildren === "string" || Array.isArray(attrsOrChildren)) kids = attrsOrChildren;
  else if (attrsOrChildren) {
    attrs = attrsOrChildren;
    kids = maybeChildren ?? [];
  }
  const children = typeof kids === "string" ? [kids] : kids.filter((k): k is XmlNode | string => !!k || k === "");
  return { name, attrs, children };
}

const text = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r/g, "&#xD;");
const attr = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/"/g, "&quot;")
    .replace(/\t/g, "&#x9;")
    .replace(/\n/g, "&#xA;")
    .replace(/\r/g, "&#xD;");

function sortedAttrs(attrs: Record<string, string>): [string, string][] {
  const entries = Object.entries(attrs);
  const ns = entries.filter(([k]) => k === "xmlns" || k.startsWith("xmlns:"));
  const plain = entries.filter(([k]) => !(k === "xmlns" || k.startsWith("xmlns:")));
  const nsKey = (k: string) => (k === "xmlns" ? "" : k.slice(6));
  ns.sort(([a], [b]) => (nsKey(a) < nsKey(b) ? -1 : 1));
  plain.sort(([a], [b]) => (a < b ? -1 : 1));
  return [...ns, ...plain];
}

export function render(node: XmlNode): string {
  const attrs = sortedAttrs(node.attrs)
    .map(([k, v]) => ` ${k}="${attr(v)}"`)
    .join("");
  const inner = node.children.map((c) => (typeof c === "string" ? text(c) : render(c))).join("");
  return `<${node.name}${attrs}>${inner}</${node.name}>`;
}

export const XML_DECLARATION = '<?xml version="1.0" encoding="UTF-8"?>\n';
