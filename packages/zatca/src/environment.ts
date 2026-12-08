/**
 * ZATCA's three e-invoicing environments (Fatoora platform). The developer portal is open to
 * anyone (fixed OTP 123345) and checks invoices without legal effect; simulation mirrors
 * production for a registered taxpayer; core is production.
 */
export const ZATCA_ENVIRONMENTS = ["developer-portal", "simulation", "core"] as const;
export type ZatcaEnvironment = (typeof ZATCA_ENVIRONMENTS)[number];

export const ZATCA_BASE_URL: Record<ZatcaEnvironment, string> = {
  "developer-portal": "https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal",
  simulation: "https://gw-fatoora.zatca.gov.sa/e-invoicing/simulation",
  core: "https://gw-fatoora.zatca.gov.sa/e-invoicing/core",
};

/** The certificate template name each environment's CA issues against. */
export const CERTIFICATE_TEMPLATE: Record<ZatcaEnvironment, string> = {
  "developer-portal": "TSTZATCA-Code-Signing",
  simulation: "PREZATCA-Code-Signing",
  core: "ZATCA-Code-Signing",
};

/** The developer portal's published OTP. Real environments use an OTP from the Fatoora portal. */
export const DEVELOPER_PORTAL_OTP = "123345";
