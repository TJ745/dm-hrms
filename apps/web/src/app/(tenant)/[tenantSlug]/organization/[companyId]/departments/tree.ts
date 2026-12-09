/** Flat departments → depth-first order with depths, children sorted by code. */
export function treeOrder<T extends { id: string; parentId: string | null; code: string }>(
  rows: T[],
): (T & { depth: number })[] {
  const children = new Map<string | null, T[]>();
  for (const r of rows) {
    const list = children.get(r.parentId) ?? [];
    list.push(r);
    children.set(r.parentId, list);
  }
  const out: (T & { depth: number })[] = [];
  const visit = (parent: string | null, depth: number) => {
    for (const r of (children.get(parent) ?? []).sort((a, b) => a.code.localeCompare(b.code))) {
      out.push({ ...r, depth });
      visit(r.id, depth + 1);
    }
  };
  visit(null, 0);
  return out;
}

/** The department and everything below it: not valid as its new parent. */
export function subtreeOf(rows: { id: string; parentId: string | null }[], rootId: string): Set<string> {
  const ids = new Set([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const r of rows) {
      if (r.parentId && ids.has(r.parentId) && !ids.has(r.id)) {
        ids.add(r.id);
        grew = true;
      }
    }
  }
  return ids;
}

/** The department and its ancestors, nearest first: the department path of a permission target. */
export function pathOf(rows: { id: string; parentId: string | null }[], id: string): string[] {
  const parent = new Map(rows.map((r) => [r.id, r.parentId]));
  const path: string[] = [];
  for (let at: string | null | undefined = id; at && !path.includes(at); at = parent.get(at)) path.push(at);
  return path;
}
