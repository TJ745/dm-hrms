/** The i18n label of a workflow subject type; unknown types get a generic label. */
export function subjectLabel(t: { has(key: string): boolean; (key: string): string }, subjectType: string): string {
  const key = `subjects.${subjectType}`;
  return t.has(key) ? t(key) : t("subjects.unknown");
}
