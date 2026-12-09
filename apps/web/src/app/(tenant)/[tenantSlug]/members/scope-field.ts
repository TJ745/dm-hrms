/** "tenant" or "<type>:<id>" from the scope picker → the scope input (validated by scopeInput). */
export function parseScope(value: FormDataEntryValue | null): unknown {
  if (typeof value !== "string" || value === "" || value === "tenant") return { type: "tenant" };
  const [type, id] = value.split(":", 2);
  switch (type) {
    case "company":
      return { type, companyId: id };
    case "branch":
      return { type, branchId: id };
    case "department":
      return { type, departmentId: id };
    default:
      return { type: "invalid" };
  }
}
