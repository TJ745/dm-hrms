export const LIMIT_CODES = ["active_employees", "companies", "branches", "admin_users", "storage_gb"] as const;
export type LimitCode = (typeof LIMIT_CODES)[number];

/** Warn at this share of a limit (PRD §4). */
export const LIMIT_WARNING_RATIO = 0.8;

/** null means unlimited. */
export type Limits = Record<LimitCode, number | null>;

export interface Override<T> {
  code: string;
  value: T;
}

/** Plan features plus per-tenant overrides (PRD §4: plan defaults, super-admin overrides). */
export function effectiveFeatures(
  planFeatures: readonly string[],
  overrides: readonly Override<boolean>[],
): Set<string> {
  const features = new Set(planFeatures);
  for (const o of overrides) {
    if (o.value) features.add(o.code);
    else features.delete(o.code);
  }
  return features;
}

export function effectiveLimits(
  planLimits: readonly Override<number | null>[],
  overrides: readonly Override<number | null>[],
): Limits {
  const limits = Object.fromEntries(LIMIT_CODES.map((c) => [c, null])) as Limits;
  for (const l of [...planLimits, ...overrides]) {
    if ((LIMIT_CODES as readonly string[]).includes(l.code)) limits[l.code as LimitCode] = l.value;
  }
  return limits;
}

export type LimitState = "ok" | "warning" | "reached";

/** "reached" when nothing more can be added; "warning" from 80%. */
export function limitState(used: number, limit: number | null): LimitState {
  if (limit === null) return "ok";
  if (used >= limit) return "reached";
  if (used >= limit * LIMIT_WARNING_RATIO) return "warning";
  return "ok";
}

/** Whether `adding` more fit under the limit. Existing usage over a limit is never removed. */
export function canAdd(used: number, limit: number | null, adding = 1): boolean {
  return limit === null || used + adding <= limit;
}

export interface LimitBlocker {
  code: LimitCode;
  used: number;
  limit: number;
}

/** What must be reduced before a downgrade (MODULES.md §A business rules). */
export function downgradeBlockers(usage: Partial<Record<LimitCode, number>>, limits: Limits): LimitBlocker[] {
  const blockers: LimitBlocker[] = [];
  for (const code of LIMIT_CODES) {
    const limit = limits[code];
    const used = usage[code] ?? 0;
    if (limit !== null && used > limit) blockers.push({ code, used, limit });
  }
  return blockers;
}
