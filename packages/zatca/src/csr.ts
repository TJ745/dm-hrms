import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { bitString, context, integer, octetString, oid, printable, sequence, set, utf8 } from "./der";
import { CERTIFICATE_TEMPLATE, type ZatcaEnvironment } from "./environment";

/** What ZATCA's CA needs to issue a cryptographic stamp identifier (CSID) for one EGS unit. */
export type EgsIdentity = {
  /** Free text chosen by the taxpayer (the certificate's common name). */
  commonName: string;
  /** Branch name; for a VAT group, the 10-digit TIN of the member. */
  organizationUnit: string;
  /** Taxpayer name as registered for VAT. */
  organizationName: string;
  /** 15 digits, starts and ends with 3. */
  vatNumber: string;
  /** `1-<solution>|2-<model or version>|3-<serial>` */
  egsSerial: string;
  /** TSCZ flags: 1000 = standard (B2B) invoices only. */
  invoiceTypes: string;
  /** Branch address or website. */
  location: string;
  /** Industry or sector. */
  industry: string;
};

const OID = {
  country: "2.5.4.6",
  organization: "2.5.4.10",
  organizationUnit: "2.5.4.11",
  commonName: "2.5.4.3",
  surname: "2.5.4.4", // "SN" in ZATCA's config: the EGS serial
  uid: "0.9.2342.19200300.100.1.1",
  title: "2.5.4.12",
  registeredAddress: "2.5.4.26",
  businessCategory: "2.5.4.15",
  ecPublicKey: "1.2.840.10045.2.1",
  ecdsaSha256: "1.2.840.10045.4.3.2",
  extensionRequest: "1.2.840.113549.1.9.14",
  certificateTemplateName: "1.3.6.1.4.1.311.20.2",
  subjectAltName: "2.5.29.17",
};

const rdn = (type: string, value: Buffer) => set(sequence(oid(type), value));

/** A new secp256k1 key, the curve ZATCA requires. */
export function generateEgsKey(): KeyObject {
  return generateKeyPairSync("ec", { namedCurve: "secp256k1" }).privateKey;
}

export function privateKeyToPem(key: KeyObject): string {
  return key.export({ type: "sec1", format: "pem" }).toString();
}

export function privateKeyFromPem(pem: string): KeyObject {
  return createPrivateKey(pem);
}

/** A PKCS#10 request in PEM, signed with ECDSA-SHA256, carrying ZATCA's required fields. */
export function buildCsr(env: ZatcaEnvironment, identity: EgsIdentity, key: KeyObject): string {
  const subject = sequence(
    rdn(OID.country, printable("SA")),
    rdn(OID.organizationUnit, utf8(identity.organizationUnit)),
    rdn(OID.organization, utf8(identity.organizationName)),
    rdn(OID.commonName, utf8(identity.commonName)),
  );
  const altName = sequence(
    context(
      4,
      sequence(
        rdn(OID.surname, utf8(identity.egsSerial)),
        rdn(OID.uid, utf8(identity.vatNumber)),
        rdn(OID.title, utf8(identity.invoiceTypes)),
        rdn(OID.registeredAddress, utf8(identity.location)),
        rdn(OID.businessCategory, utf8(identity.industry)),
      ),
    ),
  );
  const extensions = sequence(
    sequence(oid(OID.certificateTemplateName), octetString(utf8(CERTIFICATE_TEMPLATE[env]))),
    sequence(oid(OID.subjectAltName), octetString(altName)),
  );
  const publicKey = createPublicKey(key).export({ type: "spki", format: "der" });
  const info = sequence(
    integer(0),
    subject,
    publicKey,
    context(0, sequence(oid(OID.extensionRequest), set(extensions))),
  );
  const signature = sign("sha256", info, key);
  const der = sequence(info, sequence(oid(OID.ecdsaSha256)), bitString(signature));
  const body = der.toString("base64").replace(/.{1,64}/g, "$&\n");
  return `-----BEGIN CERTIFICATE REQUEST-----\n${body}-----END CERTIFICATE REQUEST-----\n`;
}
