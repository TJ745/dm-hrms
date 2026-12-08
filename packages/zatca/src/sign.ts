import { createHash, sign as ecdsaSign, type KeyObject } from "node:crypto";
import { type CertificateInfo } from "./cert";
import { invoiceTree, issueDateTime, type InvoiceDocument } from "./invoice";
import { encodeQr } from "./qr";
import { el, render, XML_DECLARATION, type XmlNode } from "./xml";

const DS = "http://www.w3.org/2000/09/xmldsig#";
const XADES = "http://uri.etsi.org/01903/v1.3.2#";
const SHA256 = "http://www.w3.org/2001/04/xmlenc#sha256";

export type SignedDocument = {
  /** The full signed XML, with declaration. */
  xml: string;
  /** base64 SHA-256 of the canonical document without signature parts (the next PIH). */
  hash: string;
  qr: string;
  signature: string;
};

/** The invoice hash: SHA-256 over the canonical document minus UBLExtensions, cac:Signature and QR. */
export function invoiceHash(doc: InvoiceDocument): string {
  const canonical = render(invoiceTree(doc, { extensions: null, qr: null, signature: false }));
  return createHash("sha256").update(canonical, "utf8").digest("base64");
}

function signedProperties(signingTime: string, cert: CertificateInfo, standalone: boolean): XmlNode {
  // As a standalone subtree (for its digest) every ds element carries its own namespace
  // declaration, which is how exclusive canonicalization renders it; in the document the
  // declarations are inherited from ds:Signature and xades:QualifyingProperties.
  const ds: Record<string, string> = standalone ? { "xmlns:ds": DS } : {};
  return el(
    "xades:SignedProperties",
    { ...(standalone ? { "xmlns:xades": XADES } : {}), Id: "xadesSignedProperties" },
    [
      el("xades:SignedSignatureProperties", [
        el("xades:SigningTime", signingTime),
        el("xades:SigningCertificate", [
          el("xades:Cert", [
            el("xades:CertDigest", [
              el("ds:DigestMethod", { ...ds, Algorithm: SHA256 }, []),
              el("ds:DigestValue", ds, cert.hash),
            ]),
            el("xades:IssuerSerial", [
              el("ds:X509IssuerName", ds, cert.issuer),
              el("ds:X509SerialNumber", ds, cert.serialNumber),
            ]),
          ]),
        ]),
      ]),
    ],
  );
}

const hexDigest64 = (s: string) => Buffer.from(createHash("sha256").update(s, "utf8").digest("hex")).toString("base64");

/** Signs a document with the EGS unit's key and CSID (XAdES enveloped signature, ECDSA-SHA256). */
export function signDocument(
  doc: InvoiceDocument,
  cert: CertificateInfo,
  key: KeyObject,
  signingTime: Date = new Date(),
): SignedDocument {
  const hash = invoiceHash(doc);
  const signature = ecdsaSign("sha256", Buffer.from(hash, "base64"), key).toString("base64");

  const { date, time } = issueDateTime(doc.issuedAt);
  const qr = encodeQr({
    sellerName: doc.seller.name,
    vatNumber: doc.seller.vatNumber ?? "",
    timestamp: `${date}T${time}Z`,
    total: doc.totals.taxInclusive,
    vat: doc.totals.vat,
    invoiceHash: hash,
    signature,
    publicKey: cert.publicKey,
    certificateSignature: cert.signature,
  });

  const time8601 = signingTime.toISOString().slice(0, 19) + "Z";
  const propsDigest = hexDigest64(render(signedProperties(time8601, cert, true)));

  const extensions = el("ext:UBLExtensions", [
    el("ext:UBLExtension", [
      el("ext:ExtensionURI", "urn:oasis:names:specification:ubl:dsig:enveloped:xades"),
      el("ext:ExtensionContent", [
        el(
          "sig:UBLDocumentSignatures",
          {
            "xmlns:sig": "urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2",
            "xmlns:sac": "urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2",
            "xmlns:sbc": "urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2",
          },
          [
            el("sac:SignatureInformation", [
              el("cbc:ID", "urn:oasis:names:specification:ubl:signature:1"),
              el("sbc:ReferencedSignatureID", "urn:oasis:names:specification:ubl:signature:Invoice"),
              el("ds:Signature", { "xmlns:ds": DS, Id: "signature" }, [
                el("ds:SignedInfo", [
                  el("ds:CanonicalizationMethod", { Algorithm: "http://www.w3.org/2006/12/xml-c14n11" }, []),
                  el("ds:SignatureMethod", { Algorithm: "http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256" }, []),
                  el("ds:Reference", { Id: "invoiceSignedData", URI: "" }, [
                    el("ds:Transforms", [
                      xpath("not(//ancestor-or-self::ext:UBLExtensions)"),
                      xpath("not(//ancestor-or-self::cac:Signature)"),
                      xpath("not(//ancestor-or-self::cac:AdditionalDocumentReference[cbc:ID='QR'])"),
                      el("ds:Transform", { Algorithm: "http://www.w3.org/2006/12/xml-c14n11" }, []),
                    ]),
                    el("ds:DigestMethod", { Algorithm: SHA256 }, []),
                    el("ds:DigestValue", hash),
                  ]),
                  el(
                    "ds:Reference",
                    { Type: "http://www.w3.org/2000/09/xmldsig#SignatureProperties", URI: "#xadesSignedProperties" },
                    [el("ds:DigestMethod", { Algorithm: SHA256 }, []), el("ds:DigestValue", propsDigest)],
                  ),
                ]),
                el("ds:SignatureValue", signature),
                el("ds:KeyInfo", [el("ds:X509Data", [el("ds:X509Certificate", cert.certificate)])]),
                el("ds:Object", [
                  el("xades:QualifyingProperties", { "xmlns:xades": XADES, Target: "signature" }, [
                    signedProperties(time8601, cert, false),
                  ]),
                ]),
              ]),
            ]),
          ],
        ),
      ]),
    ]),
  ]);

  const xml = XML_DECLARATION + render(invoiceTree(doc, { extensions, qr, signature: true }));
  return { xml, hash, qr, signature };
}

function xpath(expr: string): XmlNode {
  return el("ds:Transform", { Algorithm: "http://www.w3.org/TR/1999/REC-xpath-19991116" }, [el("ds:XPath", expr)]);
}
