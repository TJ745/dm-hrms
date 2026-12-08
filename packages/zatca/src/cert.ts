import { createHash, X509Certificate } from "node:crypto";
import { children, read } from "./der";

/**
 * A CSID certificate as ZATCA returns it: `binarySecurityToken` is base64 of the certificate's
 * own base64 DER text. Everything below works from that text (`certificate`).
 */
export type CertificateInfo = {
  /** base64 DER, no PEM armour. */
  certificate: string;
  /** base64 of the hex SHA-256 of `certificate` (ZATCA's CertDigest). */
  hash: string;
  /** Issuer as ZATCA writes it: RDNs in reverse order, joined with ", ". */
  issuer: string;
  /** Decimal serial number. */
  serialNumber: string;
  /** SubjectPublicKeyInfo DER (QR tag 8). */
  publicKey: Buffer;
  /** The CA's signature over the certificate (QR tag 9). */
  signature: Buffer;
};

export function certificateFromToken(binarySecurityToken: string): string {
  return Buffer.from(binarySecurityToken, "base64").toString("utf8").trim();
}

export function certificateInfo(certificate: string): CertificateInfo {
  const der = Buffer.from(certificate, "base64");
  const x509 = new X509Certificate(der);
  const [, , signatureValue] = children(read(der));
  if (!signatureValue || signatureValue.tag !== 0x03) throw new Error("certificate: no signature value");
  return {
    certificate,
    hash: Buffer.from(createHash("sha256").update(certificate).digest("hex")).toString("base64"),
    issuer: x509.issuer.split("\n").reverse().join(", "),
    serialNumber: BigInt(`0x${x509.serialNumber}`).toString(10),
    publicKey: x509.publicKey.export({ type: "spki", format: "der" }),
    // BIT STRING: first byte is the count of unused bits (0).
    signature: signatureValue.value.subarray(1),
  };
}
