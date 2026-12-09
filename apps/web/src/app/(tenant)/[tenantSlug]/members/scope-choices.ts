import type { ScopeOptions } from "@/server/dal/organization/options";

/** One choice in the scope picker. The value is "tenant" or "<type>:<id>" (parsed by parseScope). */
export type ScopeChoice = { value: string; label: string; group: "tenant" | "company" | "branch" | "department" };

/**
 * The places a role can apply (PERMISSIONS §1): the whole workspace, or one active company,
 * branch or department. Branches and departments name their company when there are several.
 */
export function scopeChoices(options: ScopeOptions, ar: boolean, wholeWorkspace: string): ScopeChoice[] {
  const name = (o: { nameAr: string; nameEn: string }) => (ar ? o.nameAr : o.nameEn);
  const companies = new Map(options.companies.map((c) => [c.id, name(c)]));
  const several = options.companies.length > 1;
  const within = (companyId: string, label: string) =>
    several && companies.has(companyId) ? `${label} · ${companies.get(companyId)}` : label;
  return [
    { value: "tenant", label: wholeWorkspace, group: "tenant" },
    ...options.companies.map((c) => ({ value: `company:${c.id}`, label: name(c), group: "company" as const })),
    ...options.branches.map((b) => ({
      value: `branch:${b.id}`,
      label: within(b.companyId, `${name(b)} (${b.code})`),
      group: "branch" as const,
    })),
    ...options.departments.map((d) => ({
      value: `department:${d.id}`,
      label: within(d.companyId, `${name(d)} (${d.code})`),
      group: "department" as const,
    })),
  ];
}
