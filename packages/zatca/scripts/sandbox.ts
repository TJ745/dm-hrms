// End-to-end check against ZATCA's developer portal (no legal effect, public OTP):
// onboard a fresh EGS unit, pass the compliance checks for a standard invoice, credit note
// and debit note, take the production CSID, then clear an invoice.
// Run: pnpm --filter @dmhr/zatca sandbox [--verbose]. Sends only made-up test data.
import { randomUUID } from "node:crypto";
import {
  buildCsr,
  certificateFromToken,
  certificateInfo,
  DEVELOPER_PORTAL_OTP,
  FIRST_PREVIOUS_HASH,
  generateEgsKey,
  signDocument,
  ZatcaClient,
  type DocumentKind,
  type InvoiceDocument,
  type ValidationResults,
} from "../src";

const verbose = process.argv.includes("--verbose");
const client = new ZatcaClient("developer-portal");
const key = generateEgsKey();
const VAT = "399999999900003";
const csr = buildCsr(
  "developer-portal",
  {
    commonName: "DmHR-EGS-sandbox",
    organizationUnit: "Riyadh Branch",
    organizationName: "Dm HR Test Seller",
    vatNumber: VAT,
    egsSerial: `1-DmHR|2-1.0|3-${randomUUID()}`,
    invoiceTypes: "1000",
    location: "Riyadh",
    industry: "Software",
  },
  key,
);

const compliance = await client.complianceCsid(csr, DEVELOPER_PORTAL_OTP);
console.log("compliance CSID issued, request", compliance.requestId);
const complianceCert = certificateInfo(certificateFromToken(compliance.binarySecurityToken));

let icv = 0;
let previousHash = FIRST_PREVIOUS_HASH;
function document(kind: DocumentKind): InvoiceDocument {
  icv += 1;
  return {
    kind,
    number: `SB-${icv}`,
    uuid: randomUUID(),
    issuedAt: new Date(),
    supplyFrom: new Date().toISOString().slice(0, 10),
    supplyTo: new Date(Date.now() + 29 * 86_400_000).toISOString().slice(0, 10),
    currency: "SAR",
    seller: {
      name: "Dm HR Test Seller",
      vatNumber: VAT,
      crNumber: "1010010000",
      address: {
        street: "King Fahd Road",
        buildingNumber: "1234",
        district: "Al Olaya",
        city: "Riyadh",
        postalCode: "12211",
        country: "SA",
      },
    },
    buyer: {
      name: "Sahm Trading Co",
      vatNumber: "300000000000003",
      crNumber: "1010020000",
      address: {
        street: "Prince Sultan Road",
        buildingNumber: "5678",
        district: "Al Rawdah",
        city: "Jeddah",
        postalCode: "23431",
        country: "SA",
      },
    },
    lines: [
      {
        name: "Professional plan, monthly (12 employees)",
        quantity: "12",
        unitPrice: "25.00",
        lineTotal: "300.00",
        vatAmount: "45.00",
        vatRate: "15.00",
      },
    ],
    totals: {
      lineExtension: "300.00",
      taxExclusive: "300.00",
      vat: "45.00",
      taxInclusive: "345.00",
      payable: "345.00",
    },
    paymentMeans: "48",
    billingReference: kind === "invoice" ? null : "SB-1",
    reason:
      kind === "invoice" ? null : kind === "credit_note" ? "Plan downgraded mid-period" : "Plan upgraded mid-period",
    icv,
    previousHash,
  };
}

function report(label: string, v: ValidationResults | null, extra: string) {
  console.log(`${label}: ${v?.status ?? "?"} ${extra}`);
  for (const m of [...(v?.errorMessages ?? []), ...(v?.warningMessages ?? [])]) {
    console.log(`  ${m.type} ${m.code} ${m.category}: ${m.message}`);
  }
  if (verbose) for (const m of v?.infoMessages ?? []) console.log(`  info ${m.code}: ${m.message}`);
}

let failed = false;
for (const kind of ["invoice", "credit_note", "debit_note"] as const) {
  const doc = document(kind);
  const signed = signDocument(doc, complianceCert, key);
  previousHash = signed.hash;
  const r = await client.complianceCheck(compliance, { hash: signed.hash, uuid: doc.uuid, xml: signed.xml });
  report(`compliance ${kind}`, r.validation, `clearance=${r.clearanceStatus}`);
  if (r.validation?.status !== "PASS") failed = true;
}

const production = await client.productionCsid(compliance);
console.log("production CSID issued, request", production.requestId);
const productionCert = certificateInfo(certificateFromToken(production.binarySecurityToken));
const doc = document("invoice");
const signed = signDocument(doc, productionCert, key);
const cleared = await client.clear(production, { hash: signed.hash, uuid: doc.uuid, xml: signed.xml });
report(
  "clearance",
  cleared.validation,
  `status=${cleared.clearanceStatus} cleared xml=${cleared.clearedInvoice ? "yes" : "no"}`,
);
if (cleared.clearanceStatus !== "CLEARED") failed = true;
process.exit(failed ? 1 : 0);
