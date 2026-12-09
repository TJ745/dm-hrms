/**
 * Saudi identifiers (MODULES E). National ID numbers start with 1, Iqama numbers with 2; both
 * are 10 digits with a Luhn check digit. IBANs are ISO 13616 with the mod-97 check; a Saudi
 * IBAN is SA, 2 check digits, a 2-digit bank code and 18 account characters (24 in all).
 */
export function isValidSaudiIdNumber(number: string, kind: "national_id" | "iqama"): boolean {
  if (!/^[12]\d{9}$/.test(number)) return false;
  if (number[0] !== (kind === "national_id" ? "1" : "2")) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const digit = Number(number[i]);
    if (i % 2 === 0) {
      const doubled = digit * 2;
      sum += doubled > 9 ? doubled - 9 : doubled;
    } else sum += digit;
  }
  return sum % 10 === 0;
}

/** Spaces removed, upper case: the stored form. */
export function normalizeIban(value: string): string {
  return value.replace(/\s+/g, "").toUpperCase();
}

export function isValidIban(value: string): boolean {
  const iban = normalizeIban(value);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const n = ch >= "A" && ch <= "Z" ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of n) remainder = (remainder * 10 + Number(d)) % 97;
  }
  return remainder === 1;
}

export function isValidSaudiIban(value: string): boolean {
  const iban = normalizeIban(value);
  return /^SA\d{4}[A-Z0-9]{18}$/.test(iban) && isValidIban(iban);
}
