import { el, type XmlNode } from "./xml";

/**
 * A standard (B2B) tax invoice, credit note or debit note in UBL 2.1 as ZATCA's e-invoicing
 * implementation standard describes it. Amounts arrive already calculated and formatted with
 * two decimals: the business logic owns the arithmetic (ADR-0010), this module the format.
 */
export type DocumentKind = "invoice" | "credit_note" | "debit_note";

export const TYPE_CODE: Record<DocumentKind, string> = { invoice: "388", debit_note: "383", credit_note: "381" };
/** Transaction type flags: standard tax invoice, no special cases. */
export const STANDARD_INVOICE_NAME = "0100000";

/** National address (Saudi short address fields). */
export type Address = {
  street: string;
  buildingNumber: string;
  district: string;
  city: string;
  postalCode: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
};

export type Party = {
  name: string;
  vatNumber: string | null;
  /** Commercial registration number. Required for the seller, and for a buyer without a VAT number. */
  crNumber: string | null;
  address: Address;
};

export type InvoiceLine = {
  name: string;
  /** Up to 6 decimals, e.g. "12". */
  quantity: string;
  /** Net unit price, 2 decimals. */
  unitPrice: string;
  /** quantity × unitPrice, 2 decimals. */
  lineTotal: string;
  /** VAT on the line, 2 decimals. */
  vatAmount: string;
  /** "15.00" */
  vatRate: string;
};

export type InvoiceDocument = {
  kind: DocumentKind;
  /** The seller's invoice number. */
  number: string;
  uuid: string;
  /** When the document is issued (written in UTC). */
  issuedAt: Date;
  /** Supply period (KSA-5 and KSA-24), as YYYY-MM-DD. */
  supplyFrom: string;
  supplyTo: string | null;
  currency: "SAR";
  seller: Party;
  buyer: Party;
  lines: InvoiceLine[];
  totals: {
    lineExtension: string;
    taxExclusive: string;
    vat: string;
    taxInclusive: string;
    payable: string;
  };
  /** UN/ECE 4461: 48 card, 30 credit transfer, 10 cash, 42 bank account. */
  paymentMeans: "48" | "30" | "10" | "42";
  /** Credit and debit notes: the original invoice number and the reason. */
  billingReference: string | null;
  reason: string | null;
  /** Invoice counter value of the EGS unit, and the previous document's hash. */
  icv: number;
  previousHash: string;
};

/** Hash that starts every EGS unit's chain: base64 of SHA-256("0") in hex. */
export const FIRST_PREVIOUS_HASH =
  "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==";

export const NAMESPACES = {
  xmlns: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
  "xmlns:cac": "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2",
  "xmlns:cbc": "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2",
  "xmlns:ext": "urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2",
};

export function issueDateTime(d: Date): { date: string; time: string } {
  const iso = d.toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 19) };
}

function amount(name: string, value: string): XmlNode {
  return el(name, { currencyID: "SAR" }, value);
}

function party(p: Party, role: "seller" | "buyer"): XmlNode {
  const id = p.crNumber && (role === "seller" || !p.vatNumber) ? p.crNumber : null;
  return el("cac:Party", [
    id ? el("cac:PartyIdentification", [el("cbc:ID", { schemeID: "CRN" }, id)]) : null,
    el("cac:PostalAddress", [
      el("cbc:StreetName", p.address.street),
      el("cbc:BuildingNumber", p.address.buildingNumber),
      el("cbc:CitySubdivisionName", p.address.district),
      el("cbc:CityName", p.address.city),
      el("cbc:PostalZone", p.address.postalCode),
      el("cac:Country", [el("cbc:IdentificationCode", p.address.country)]),
    ]),
    el("cac:PartyTaxScheme", [
      p.vatNumber ? el("cbc:CompanyID", p.vatNumber) : null,
      el("cac:TaxScheme", [el("cbc:ID", "VAT")]),
    ]),
    el("cac:PartyLegalEntity", [el("cbc:RegistrationName", p.name)]),
  ]);
}

function taxCategory(
  name: "cac:TaxCategory" | "cac:ClassifiedTaxCategory",
  rate: string,
  withSchemes: boolean,
): XmlNode {
  return el(name, [
    el("cbc:ID", withSchemes ? { schemeID: "UN/ECE 5305", schemeAgencyID: "6" } : {}, "S"),
    el("cbc:Percent", rate),
    el("cac:TaxScheme", [el("cbc:ID", withSchemes ? { schemeID: "UN/ECE 5153", schemeAgencyID: "6" } : {}, "VAT")]),
  ]);
}

export type SignatureParts = {
  /** The ext:UBLExtensions element (signature). */
  extensions: XmlNode | null;
  /** The QR code (base64 TLV). */
  qr: string | null;
  /** Whether to include cac:Signature. */
  signature: boolean;
};

/** The document tree. Without signature parts it is exactly what the invoice hash covers. */
export function invoiceTree(doc: InvoiceDocument, parts: SignatureParts): XmlNode {
  const { date, time } = issueDateTime(doc.issuedAt);
  const rate = doc.lines[0]?.vatRate ?? "15.00";
  return el("Invoice", NAMESPACES, [
    parts.extensions,
    el("cbc:ProfileID", "reporting:1.0"),
    el("cbc:ID", doc.number),
    el("cbc:UUID", doc.uuid),
    el("cbc:IssueDate", date),
    el("cbc:IssueTime", time),
    el("cbc:InvoiceTypeCode", { name: STANDARD_INVOICE_NAME }, TYPE_CODE[doc.kind]),
    el("cbc:DocumentCurrencyCode", doc.currency),
    el("cbc:TaxCurrencyCode", doc.currency),
    doc.billingReference
      ? el("cac:BillingReference", [el("cac:InvoiceDocumentReference", [el("cbc:ID", doc.billingReference)])])
      : null,
    el("cac:AdditionalDocumentReference", [el("cbc:ID", "ICV"), el("cbc:UUID", String(doc.icv))]),
    el("cac:AdditionalDocumentReference", [
      el("cbc:ID", "PIH"),
      el("cac:Attachment", [el("cbc:EmbeddedDocumentBinaryObject", { mimeCode: "text/plain" }, doc.previousHash)]),
    ]),
    parts.qr
      ? el("cac:AdditionalDocumentReference", [
          el("cbc:ID", "QR"),
          el("cac:Attachment", [el("cbc:EmbeddedDocumentBinaryObject", { mimeCode: "text/plain" }, parts.qr)]),
        ])
      : null,
    parts.signature
      ? el("cac:Signature", [
          el("cbc:ID", "urn:oasis:names:specification:ubl:signature:Invoice"),
          el("cbc:SignatureMethod", "urn:oasis:names:specification:ubl:dsig:enveloped:xades"),
        ])
      : null,
    el("cac:AccountingSupplierParty", [party(doc.seller, "seller")]),
    el("cac:AccountingCustomerParty", [party(doc.buyer, "buyer")]),
    el("cac:Delivery", [
      el("cbc:ActualDeliveryDate", doc.supplyFrom),
      doc.supplyTo ? el("cbc:LatestDeliveryDate", doc.supplyTo) : null,
    ]),
    el("cac:PaymentMeans", [
      el("cbc:PaymentMeansCode", doc.paymentMeans),
      doc.reason ? el("cbc:InstructionNote", doc.reason) : null,
    ]),
    el("cac:TaxTotal", [amount("cbc:TaxAmount", doc.totals.vat)]),
    el("cac:TaxTotal", [
      amount("cbc:TaxAmount", doc.totals.vat),
      el("cac:TaxSubtotal", [
        amount("cbc:TaxableAmount", doc.totals.taxExclusive),
        amount("cbc:TaxAmount", doc.totals.vat),
        taxCategory("cac:TaxCategory", rate, true),
      ]),
    ]),
    el("cac:LegalMonetaryTotal", [
      amount("cbc:LineExtensionAmount", doc.totals.lineExtension),
      amount("cbc:TaxExclusiveAmount", doc.totals.taxExclusive),
      amount("cbc:TaxInclusiveAmount", doc.totals.taxInclusive),
      amount("cbc:AllowanceTotalAmount", "0.00"),
      amount("cbc:PrepaidAmount", "0.00"),
      amount("cbc:PayableAmount", doc.totals.payable),
    ]),
    ...doc.lines.map((line, i) =>
      el("cac:InvoiceLine", [
        el("cbc:ID", String(i + 1)),
        el("cbc:InvoicedQuantity", { unitCode: "PCE" }, line.quantity),
        amount("cbc:LineExtensionAmount", line.lineTotal),
        el("cac:TaxTotal", [
          amount("cbc:TaxAmount", line.vatAmount),
          amount("cbc:RoundingAmount", addCents(line.lineTotal, line.vatAmount)),
        ]),
        el("cac:Item", [el("cbc:Name", line.name), taxCategory("cac:ClassifiedTaxCategory", line.vatRate, false)]),
        el("cac:Price", [amount("cbc:PriceAmount", line.unitPrice)]),
      ]),
    ),
  ]);
}

/** Exact sum of two 2-decimal amounts, in integer halalas. */
export function addCents(a: string, b: string): string {
  const cents = (s: string) => {
    const [whole, frac = ""] = s.split(".");
    const sign = whole!.startsWith("-") ? -1 : 1;
    return sign * (Math.abs(Number(whole)) * 100 + Number((frac + "00").slice(0, 2)));
  };
  const total = cents(a) + cents(b);
  const abs = Math.abs(total);
  return `${total < 0 ? "-" : ""}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}
