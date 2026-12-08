// The invoice PDF's page (PRD §4, D35): both languages, the legal fields ZATCA requires on a
// simplified or standard tax invoice, the QR code, and no markup injection from snapshots.
import { describe, expect, it } from "vitest";
import { invoiceHtml, type InvoiceView } from "../src/billing/invoice-html";

const address = {
  street: "King Fahd Road",
  buildingNumber: "1234",
  district: "Al Olaya",
  city: "Riyadh",
  postalCode: "12211",
  country: "SA",
};
const base: InvoiceView = {
  kind: "invoice",
  number: "INV-000042",
  issuedAt: new Date("2026-12-08T09:30:00Z"),
  periodStart: new Date("2026-12-08T00:00:00Z"),
  periodEnd: new Date("2027-01-08T00:00:00Z"),
  originalNumber: null,
  noteReason: null,
  seller: {
    nameAr: "شركة دي إم",
    nameEn: "Dm Software Co",
    vatNumber: "399999999900003",
    crNumber: "1010010000",
    address,
  },
  buyer: { name: "Buyer <b>Co</b>", vatNumber: "300000000000003", crNumber: null, address },
  lines: [
    {
      descriptionAr: "اشتراك",
      descriptionEn: "Subscription",
      quantity: "10",
      unitPrice: "25.00",
      amount: "250.00",
      vatAmount: "37.50",
    },
  ],
  vatRate: "15.00",
  subtotal: "250.00",
  vatAmount: "37.50",
  total: "287.50",
  qr: "AQ1EbSBTb2Z0d2FyZSBDbw==",
};

describe("invoiceHtml", () => {
  it("shows the legal fields in both languages, with times in Riyadh", () => {
    const html = invoiceHtml(base);
    expect(html).toContain('lang="ar" dir="rtl"');
    for (const text of [
      "فاتورة ضريبية",
      "Tax Invoice",
      "INV-000042",
      "399999999900003",
      "300000000000003",
      "SAR 287.50",
      "SAR 37.50",
      "15.00%",
    ]) {
      expect(html).toContain(text);
    }
    // 09:30 UTC is 12:30 in Riyadh.
    expect(html).toContain("08/12/2026, 12:30");
    expect(html).toMatch(/<svg[\s\S]*<\/svg>/);
    // Self-contained: nothing is loaded from the network.
    expect(html).not.toMatch(/(src|href)="https?:/);
  });

  it("escapes snapshot text", () => {
    const html = invoiceHtml(base);
    expect(html).toContain("Buyer &lt;b&gt;Co&lt;/b&gt;");
    expect(html).not.toContain("<b>Co</b>");
  });

  it("names the original invoice and reason on a credit note", () => {
    const html = invoiceHtml({
      ...base,
      kind: "credit_note",
      number: "CRN-000003",
      originalNumber: "INV-000042",
      noteReason: "Plan change",
    });
    expect(html).toContain("إشعار دائن");
    expect(html).toContain("Credit Note");
    expect(html).toContain("INV-000042");
    expect(html).toContain("Plan change");
  });
});
