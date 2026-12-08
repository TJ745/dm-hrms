import { createPublicKey, verify } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  addCents,
  buildCsr,
  decodeQr,
  FIRST_PREVIOUS_HASH,
  generateEgsKey,
  invoiceHash,
  signDocument,
  type CertificateInfo,
  type InvoiceDocument,
} from "../src";
import { children, read } from "../src/der";
import { el, render } from "../src/xml";

const key = generateEgsKey();

// A stand-in certificate: the signing code only needs these fields.
const cert: CertificateInfo = {
  certificate: "TUlJQ0VSVElGSUNBVEU=",
  hash: "aGFzaA==",
  issuer: "CN=TSZEINVOICE-SubCA-1, DC=extgazt, DC=gov, DC=local",
  serialNumber: "379112742831380471835263969587287663520528387",
  publicKey: createPublicKey(key).export({ type: "spki", format: "der" }),
  signature: Buffer.from("ca-signature"),
};

const doc: InvoiceDocument = {
  kind: "invoice",
  number: "INV-2026-000001",
  uuid: "3cf5ee18-ee25-44ea-a444-2c37ba7f28be",
  issuedAt: new Date("2026-12-08T10:15:30Z"),
  supplyFrom: "2026-12-08",
  supplyTo: "2027-01-07",
  currency: "SAR",
  seller: {
    name: "شركة دي إم للموارد البشرية",
    vatNumber: "399999999900003",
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
    name: "Sahm & Sons <Trading>",
    vatNumber: null,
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
      name: "Professional plan",
      quantity: "12",
      unitPrice: "25.00",
      lineTotal: "300.00",
      vatAmount: "45.00",
      vatRate: "15.00",
    },
  ],
  totals: { lineExtension: "300.00", taxExclusive: "300.00", vat: "45.00", taxInclusive: "345.00", payable: "345.00" },
  paymentMeans: "48",
  billingReference: null,
  reason: null,
  icv: 1,
  previousHash: FIRST_PREVIOUS_HASH,
};

describe("canonical XML", () => {
  it("sorts namespace declarations then attributes, never self-closes, escapes canonically", () => {
    const xml = render(
      el("a", { z: "1", "xmlns:b": "u2", xmlns: "u1", a: 'q"<&\n' }, [el("b:c", []), "x < y & z > w\r"]),
    );
    expect(xml).toBe(
      '<a xmlns="u1" xmlns:b="u2" a="q&quot;&lt;&amp;&#xA;" z="1"><b:c></b:c>x &lt; y &amp; z &gt; w&#xD;</a>',
    );
  });
});

describe("signing", () => {
  const signed = signDocument(doc, cert, key, new Date("2026-12-08T10:15:31Z"));

  it("hashes the document without the signature parts, so signing doesn't change the hash", () => {
    expect(signed.hash).toBe(invoiceHash(doc));
    expect(signed.xml).toContain(`<ds:DigestValue>${signed.hash}</ds:DigestValue>`);
    expect(invoiceHash({ ...doc, icv: 2 })).not.toBe(signed.hash);
  });

  it("signs the hash bytes with the EGS key (ECDSA-SHA256)", () => {
    const ok = verify(
      "sha256",
      Buffer.from(signed.hash, "base64"),
      createPublicKey(key),
      Buffer.from(signed.signature, "base64"),
    );
    expect(ok).toBe(true);
  });

  it("writes a well-ordered UBL document with the PIH chain and escaped names", () => {
    const order = [
      "<ext:UBLExtensions>",
      "<cbc:ProfileID>",
      "<cbc:ID>INV-2026-000001",
      "<cbc:UUID>",
      "<cbc:IssueDate>2026-12-08",
      "<cbc:IssueTime>10:15:30",
      'name="0100000">388',
      "<cbc:ID>ICV</cbc:ID><cbc:UUID>1</cbc:UUID>",
      "<cbc:ID>PIH</cbc:ID>",
      "<cbc:ID>QR</cbc:ID>",
      "<cac:Signature>",
      "<cac:AccountingSupplierParty>",
      "<cac:AccountingCustomerParty>",
      "<cac:Delivery>",
      "<cac:PaymentMeans>",
      "<cac:TaxTotal>",
      "<cac:LegalMonetaryTotal>",
      "<cac:InvoiceLine>",
    ];
    let at = -1;
    for (const part of order) {
      const i = signed.xml.indexOf(part, at + 1);
      expect(i, part).toBeGreaterThan(at);
      at = i;
    }
    expect(signed.xml).toContain(FIRST_PREVIOUS_HASH);
    expect(signed.xml).toContain("Sahm &amp; Sons &lt;Trading&gt;");
    // A buyer without a VAT number is identified by CR number.
    expect(signed.xml).toContain(
      '<cac:AccountingCustomerParty><cac:Party><cac:PartyIdentification><cbc:ID schemeID="CRN">1010020000</cbc:ID>',
    );
    expect(signed.xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<Invoice')).toBe(true);
  });

  it("encodes the QR code's nine TLV fields", () => {
    const qr = decodeQr(signed.qr);
    expect(qr.get(1)?.toString("utf8")).toBe(doc.seller.name);
    expect(qr.get(2)?.toString()).toBe("399999999900003");
    expect(qr.get(3)?.toString()).toBe("2026-12-08T10:15:30Z");
    expect(qr.get(4)?.toString()).toBe("345.00");
    expect(qr.get(5)?.toString()).toBe("45.00");
    expect(qr.get(6)?.toString()).toBe(signed.hash);
    expect(qr.get(7)?.toString()).toBe(signed.signature);
    expect(qr.get(8)).toEqual(cert.publicKey);
    expect(qr.get(9)?.toString()).toBe("ca-signature");
  });

  it("credit notes reference the original invoice and give a reason", () => {
    const note = signDocument(
      { ...doc, kind: "credit_note", billingReference: "INV-2026-000001", reason: "Plan changed" },
      cert,
      key,
    );
    expect(note.xml).toContain('name="0100000">381');
    expect(note.xml).toContain("<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>INV-2026-000001</cbc:ID>");
    expect(note.xml).toContain("<cbc:InstructionNote>Plan changed</cbc:InstructionNote>");
  });
});

describe("CSR", () => {
  it("is a PKCS#10 request whose signature verifies with the embedded key", () => {
    const pem = buildCsr(
      "developer-portal",
      {
        commonName: "EGS",
        organizationUnit: "Branch",
        organizationName: "Seller",
        vatNumber: "399999999900003",
        egsSerial: "1-a|2-b|3-c",
        invoiceTypes: "1000",
        location: "Riyadh",
        industry: "Software",
      },
      key,
    );
    const der = Buffer.from(pem.replace(/-----[^-]+-----|\n/g, ""), "base64");
    const [info, , sig] = children(read(der));
    const spki = children(info!)[2]!;
    const ok = verify("sha256", info!.raw, { key: spki.raw, format: "der", type: "spki" }, sig!.value.subarray(1));
    expect(ok).toBe(true);
    expect(der.toString("latin1")).toContain("TSTZATCA-Code-Signing");
    expect(der.toString("latin1")).toContain("399999999900003");
  });
});

describe("addCents", () => {
  it("adds 2-decimal amounts exactly", () => {
    expect(addCents("300.00", "45.00")).toBe("345.00");
    expect(addCents("0.10", "0.20")).toBe("0.30");
    expect(addCents("-1.05", "0.05")).toBe("-1.00");
  });
});
