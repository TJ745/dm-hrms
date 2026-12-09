/**
 * Employee numbers (D21, MODULES B): unique per tenant, a prefix per company, allocated
 * without gaps inside the transaction that creates the employee. E0001, E0002, … The number
 * grows past the padding when it has to (E10000), never wraps.
 */
export function formatEmployeeNumber(prefix: string, number: number, padding: number): string {
  if (!Number.isInteger(number) || number < 1) throw new Error("employee number must be a positive integer");
  return `${prefix}${String(number).padStart(padding, "0")}`;
}
