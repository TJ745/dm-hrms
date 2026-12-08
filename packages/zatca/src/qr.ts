/**
 * The QR code payload (ZATCA security features standard): TLV records, tag and length one byte
 * each, base64-encoded.
 */
export type QrFields = {
  sellerName: string;
  vatNumber: string;
  /** YYYY-MM-DDTHH:mm:ssZ */
  timestamp: string;
  total: string;
  vat: string;
  invoiceHash: string;
  signature: string;
  publicKey: Buffer;
  certificateSignature: Buffer;
};

export function encodeQr(f: QrFields): string {
  const values: Buffer[] = [
    Buffer.from(f.sellerName, "utf8"),
    Buffer.from(f.vatNumber, "utf8"),
    Buffer.from(f.timestamp, "utf8"),
    Buffer.from(f.total, "utf8"),
    Buffer.from(f.vat, "utf8"),
    Buffer.from(f.invoiceHash, "utf8"),
    Buffer.from(f.signature, "utf8"),
    f.publicKey,
    f.certificateSignature,
  ];
  return Buffer.concat(
    values.map((v, i) => {
      if (v.length > 255) throw new Error(`QR tag ${i + 1} is longer than 255 bytes`);
      return Buffer.concat([Buffer.from([i + 1, v.length]), v]);
    }),
  ).toString("base64");
}

export function decodeQr(base64: string): Map<number, Buffer> {
  const buf = Buffer.from(base64, "base64");
  const out = new Map<number, Buffer>();
  for (let i = 0; i < buf.length;) {
    const tag = buf[i]!;
    const len = buf[i + 1]!;
    out.set(tag, buf.subarray(i + 2, i + 2 + len));
    i += 2 + len;
  }
  return out;
}
