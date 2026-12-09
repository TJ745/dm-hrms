import "server-only";

/**
 * FormData → plain object for the schemas: "address.city" becomes { address: { city } },
 * names listed in `arrays` collect every value, empty strings stay (the schemas map them).
 */
export function formObject(fd: FormData, arrays: readonly string[] = []): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of new Set(fd.keys())) {
    if (key.startsWith("$")) continue; // React's action fields
    const value = arrays.includes(key) ? fd.getAll(key) : fd.get(key);
    const path = key.split(".");
    let node = out;
    for (const part of path.slice(0, -1)) node = (node[part] ??= {}) as Record<string, unknown>;
    node[path.at(-1)!] = value;
  }
  for (const key of arrays) out[key] ??= [];
  return out;
}

/** Hidden ids and versions: present only when editing. */
export function withoutEmpty(o: Record<string, unknown>, keys: readonly string[]) {
  for (const k of keys) if (o[k] === "" || o[k] === null) delete o[k];
  return o;
}
