import { randomUUID } from "node:crypto";
import { Decimal } from "@dmhr/business-logic";
import type { DbClient, Tx, ZatcaEnvironment as DbEnvironment } from "@dmhr/database";
import {
  buildCsr,
  certificateFromToken,
  certificateInfo,
  type Csid,
  FIRST_PREVIOUS_HASH,
  generateEgsKey,
  type InvoiceDocument,
  privateKeyFromPem,
  privateKeyToPem,
  signDocument,
  type SubmissionResult,
  type ValidationResults,
  ZatcaApiError,
  ZatcaClient,
  type ZatcaEnvironment,
} from "@dmhr/zatca";
import { z } from "zod";
import { decryptSecret, encryptSecret } from "./crypto";
import { BillingError } from "./errors";
import { BILLING_EVENTS } from "./notify";
import { addressSchema, getSetting, type Seller } from "./settings";

const ENV: Record<DbEnvironment, ZatcaEnvironment> = {
  developer_portal: "developer-portal",
  simulation: "simulation",
  core: "core",
};

/** The client the service talks to; tests pass a fake. */
export type ZatcaApi = Pick<ZatcaClient, "complianceCsid" | "complianceCheck" | "productionCsid" | "clear">;

export type ZatcaDeps = {
  db: DbClient;
  encryptionKey: Buffer;
  now?: () => Date;
  client?: (environment: ZatcaEnvironment) => ZatcaApi;
};

export type ProcessOutcome =
  | { kind: "idle" }
  | { kind: "not_configured" }
  | { kind: "cleared"; number: string; warnings: number }
  | { kind: "rejected"; number: string }
  | { kind: "retry_later"; number: string; error: string };

const partySchema = z.object({
  name: z.string(),
  vatNumber: z.string().nullable(),
  crNumber: z.string().nullable(),
  address: addressSchema,
});

const csidSchema = z.object({ requestId: z.string(), binarySecurityToken: z.string(), secret: z.string() });

/** Exact decimal to 2 places: money never goes through floating point (ADR-0010). */
const m2 = (v: { toString(): string }) => new Decimal(v.toString()).toFixed(2);

const riyadhDate = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);

/** The QR code ZATCA stamped into a cleared invoice. */
export function qrFromXml(xml: string): string | null {
  const match = /<cbc:ID>QR<\/cbc:ID>\s*<cac:Attachment>\s*<cbc:EmbeddedDocumentBinaryObject[^>]*>([^<]+)</.exec(xml);
  return match?.[1]?.trim() ?? null;
}

function messages(v: ValidationResults | null) {
  return {
    status: v?.status ?? null,
    errors: (v?.errorMessages ?? []).map((m) => ({ code: m.code, message: m.message })),
    warnings: (v?.warningMessages ?? []).map((m) => ({ code: m.code, message: m.message })),
  };
}

/**
 * ZATCA e-invoicing for Dm HR's own invoices (D35): onboarding the e-invoicing unit (EGS),
 * then signing and clearing each issued document in strict order. The invoice counter and
 * hash chain are taken under a row lock on the active EGS, so two workers can never sign two
 * documents with the same counter. Network calls happen outside the transaction.
 */
export class ZatcaService {
  private readonly db: DbClient;
  constructor(private readonly deps: ZatcaDeps) {
    this.db = deps.db;
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  private client(environment: ZatcaEnvironment): ZatcaApi {
    return this.deps.client?.(environment) ?? new ZatcaClient(environment);
  }

  private seal(value: string, context: string): string {
    return encryptSecret(this.deps.encryptionKey, value, context);
  }

  private open(value: string, context: string): string {
    return decryptSecret(this.deps.encryptionKey, value, context);
  }

  /**
   * Onboards a new EGS (D35): key, CSR, compliance CSID with the one-time password from the
   * Fatoora portal, the compliance checks (a sample invoice, credit note and debit note made
   * from the seller's details and a made-up buyer), then the production CSID. The new unit
   * becomes the active one and the previous one is retired.
   */
  async onboard(input: { environment: DbEnvironment; otp: string; actorUserId: string }): Promise<{ egsId: string }> {
    if (!/^\d{6}$/.test(input.otp)) throw new BillingError("ZATCA_NOT_CONFIGURED");
    const seller = await getSetting(this.db, "seller");
    if (!seller) throw new BillingError("SELLER_NOT_CONFIGURED");
    const environment = ENV[input.environment];
    const client = this.client(environment);
    const key = generateEgsKey();
    const egsSerial = `1-DmHR|2-1.0|3-${randomUUID()}`;
    const commonName = `DmHR-EGS-${this.now().toISOString().slice(0, 10)}`;
    const csr = buildCsr(
      environment,
      {
        commonName,
        organizationUnit: seller.address.city,
        organizationName: seller.nameEn,
        vatNumber: seller.vatNumber,
        egsSerial,
        invoiceTypes: "1000",
        location: seller.address.city,
        industry: "Software",
      },
      key,
    );
    const compliance = await client.complianceCsid(csr, input.otp);
    const egsId = randomUUID();
    const keyPem = privateKeyToPem(key);
    await this.db.zatcaEgs.create({
      data: {
        id: egsId,
        environment: input.environment,
        commonName,
        egsSerial,
        privateKeyEnc: this.seal(keyPem, `zatca_egs:${egsId}:key`),
        complianceCsidEnc: this.seal(JSON.stringify(compliance), `zatca_egs:${egsId}:compliance`),
        createdBy: input.actorUserId,
      },
      select: { id: true },
    });

    const cert = certificateInfo(certificateFromToken(compliance.binarySecurityToken));
    let previousHash = FIRST_PREVIOUS_HASH;
    const kinds = ["invoice", "credit_note", "debit_note"] as const;
    for (const [i, kind] of kinds.entries()) {
      const doc = sampleDocument(seller, kind, i + 1, previousHash, this.now());
      const signed = signDocument(doc, cert, key, this.now());
      previousHash = signed.hash;
      const result = await client.complianceCheck(compliance, { hash: signed.hash, uuid: doc.uuid, xml: signed.xml });
      if (result.validation?.status === "ERROR") {
        throw new ZatcaApiError(result.httpStatus, `Compliance check failed for the sample ${kind}`, result.validation);
      }
    }

    const production = await client.productionCsid(compliance);
    await this.db.$transaction(async (tx) => {
      await tx.zatcaEgs.updateMany({ where: { status: "active" }, data: { status: "retired" } });
      await tx.zatcaEgs.update({
        where: { id: egsId },
        data: {
          status: "active",
          activatedAt: this.now(),
          productionCsidEnc: this.seal(JSON.stringify(production), `zatca_egs:${egsId}:production`),
        },
      });
      await tx.platformAuditLog.createMany({
        data: [
          {
            actorUserId: input.actorUserId,
            action: "zatca.egs_onboarded",
            details: { egsId, environment: input.environment },
          },
        ],
      });
    });
    return { egsId };
  }

  /**
   * Signs (if not yet signed) and clears the oldest pending document. Call repeatedly, one
   * at a time (the worker's queue is a singleton). A transient failure leaves the document
   * pending with its signed XML, to be resubmitted unchanged.
   */
  async processNext(): Promise<ProcessOutcome> {
    const signed = await this.db.$transaction(
      async (tx) => {
        const [egs] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM zatca_egs WHERE status = 'active' FOR UPDATE`;
        if (!egs) return { kind: "not_configured" as const };
        const [next] = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM invoice WHERE zatca_status = 'pending' AND status <> 'draft'
          ORDER BY issued_at, number LIMIT 1 FOR UPDATE`;
        if (!next) return { kind: "idle" as const };
        return this.signIfNeeded(tx, egs.id, next.id);
      },
      { isolationLevel: "ReadCommitted", maxWait: 5_000, timeout: 20_000 },
    );
    if (signed.kind !== "ready") return signed;

    let result: SubmissionResult;
    try {
      result = await this.client(signed.environment).clear(signed.csid, {
        hash: signed.hash,
        uuid: signed.uuid,
        xml: signed.xml,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.db.invoice.update({
        where: { id: signed.invoiceId },
        data: { zatcaAttempts: { increment: 1 }, zatcaMessages: { status: "RETRY", error: message.slice(0, 500) } },
      });
      return { kind: "retry_later", number: signed.number, error: message };
    }

    if (result.clearanceStatus === "CLEARED" && result.clearedInvoice) {
      const xml = Buffer.from(result.clearedInvoice, "base64").toString("utf8");
      await this.db.$transaction(async (tx) => {
        await tx.invoice.update({
          where: { id: signed.invoiceId },
          data: {
            zatcaStatus: "cleared",
            zatcaXml: xml,
            zatcaQr: qrFromXml(xml) ?? signed.qr,
            zatcaMessages: messages(result.validation),
            zatcaAttempts: { increment: 1 },
            zatcaClearedAt: this.now(),
          },
        });
        await tx.outboxEvent.createMany({
          data: [
            {
              tenantId: signed.tenantId,
              type: BILLING_EVENTS.documentCleared,
              payload: { invoiceId: signed.invoiceId },
            },
          ],
        });
      });
      return { kind: "cleared", number: signed.number, warnings: result.validation?.warningMessages.length ?? 0 };
    }

    await this.db.$transaction(async (tx) => {
      await tx.invoice.update({
        where: { id: signed.invoiceId },
        data: { zatcaStatus: "rejected", zatcaMessages: messages(result.validation), zatcaAttempts: { increment: 1 } },
      });
      await tx.platformAuditLog.createMany({
        data: [
          {
            action: "zatca.rejected",
            targetTenantId: signed.tenantId,
            details: { invoiceId: signed.invoiceId, number: signed.number, ...messages(result.validation) },
          },
        ],
      });
    });
    return { kind: "rejected", number: signed.number };
  }

  private async signIfNeeded(tx: Tx, egsId: string, invoiceId: string) {
    const egs = await tx.zatcaEgs.findUniqueOrThrow({ where: { id: egsId } });
    if (!egs.productionCsidEnc) return { kind: "not_configured" as const };
    const csid = csidSchema.parse(
      JSON.parse(this.open(egs.productionCsidEnc, `zatca_egs:${egs.id}:production`)),
    ) as Csid;
    const invoice = await tx.invoice.findUniqueOrThrow({
      where: { id: invoiceId },
      include: { lines: { orderBy: { position: "asc" } }, original: { select: { number: true } } },
    });
    const base = {
      kind: "ready" as const,
      environment: ENV[egs.environment],
      csid,
      invoiceId,
      tenantId: invoice.tenantId,
      number: invoice.number,
      uuid: invoice.zatcaUuid,
    };
    // Signed on an earlier attempt that failed in transit: resubmit exactly the same document.
    if (invoice.zatcaIcv !== null && invoice.zatcaXml && invoice.zatcaHash) {
      return { ...base, xml: invoice.zatcaXml, hash: invoice.zatcaHash, qr: invoice.zatcaQr ?? "" };
    }

    const seller = partySchema.parse({
      ...(invoice.seller as Record<string, unknown>),
      name: (invoice.seller as { nameAr?: string }).nameAr,
    });
    const buyer = partySchema.parse(invoice.buyer);
    const icv = Number(egs.icv) + 1;
    const previousHash = egs.lastHash ?? FIRST_PREVIOUS_HASH;
    const doc: InvoiceDocument = {
      kind: invoice.kind,
      number: invoice.number,
      uuid: invoice.zatcaUuid,
      issuedAt: invoice.issuedAt!,
      supplyFrom: riyadhDate(invoice.periodStart),
      supplyTo: riyadhDate(invoice.periodEnd),
      currency: "SAR",
      seller,
      buyer,
      lines: invoice.lines.map((l) => ({
        name: l.descriptionAr,
        quantity: new Decimal(l.quantity.toString()).toFixed(),
        unitPrice: m2(l.unitPrice),
        lineTotal: m2(l.amount),
        vatAmount: m2(l.vatAmount),
        vatRate: m2(invoice.vatRate),
      })),
      totals: {
        lineExtension: m2(invoice.subtotal),
        taxExclusive: m2(invoice.subtotal),
        vat: m2(invoice.vatAmount),
        taxInclusive: m2(invoice.total),
        payable: m2(invoice.total),
      },
      paymentMeans: "48",
      billingReference: invoice.original?.number ?? null,
      reason: invoice.noteReason,
      icv,
      previousHash,
    };
    const key = privateKeyFromPem(this.open(egs.privateKeyEnc, `zatca_egs:${egs.id}:key`));
    const cert = certificateInfo(certificateFromToken(csid.binarySecurityToken));
    const signed = signDocument(doc, cert, key, this.now());
    await tx.zatcaEgs.update({ where: { id: egs.id }, data: { icv, lastHash: signed.hash } });
    await tx.invoice.update({
      where: { id: invoiceId },
      data: {
        zatcaIcv: icv,
        zatcaHash: signed.hash,
        zatcaPreviousHash: previousHash,
        zatcaXml: signed.xml,
        zatcaQr: signed.qr,
      },
    });
    return { ...base, xml: signed.xml, hash: signed.hash, qr: signed.qr };
  }

  /**
   * A super admin sends a rejected document again after fixing the cause (seller or buyer
   * details are snapshots, so a fix means a corrected setting and a re-signed document). It
   * is signed afresh with the next counter value; the rejected one stays in the hash chain.
   */
  async retry(invoiceId: string, actorUserId: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const invoice = await tx.invoice.findUnique({
        where: { id: invoiceId },
        select: { zatcaStatus: true, tenantId: true },
      });
      if (!invoice || invoice.zatcaStatus !== "rejected") throw new BillingError("INVALID_STATE");
      await tx.invoice.update({
        where: { id: invoiceId },
        data: {
          zatcaStatus: "pending",
          zatcaIcv: null,
          zatcaHash: null,
          zatcaPreviousHash: null,
          zatcaXml: null,
          zatcaQr: null,
        },
      });
      await tx.platformAuditLog.createMany({
        data: [{ actorUserId, action: "zatca.retry", targetTenantId: invoice.tenantId, details: { invoiceId } }],
      });
      await tx.outboxEvent.createMany({
        data: [{ tenantId: invoice.tenantId, type: BILLING_EVENTS.zatcaSubmit, payload: { invoiceId } }],
      });
    });
  }
}

/** Compliance samples: the seller's real details, a made-up buyer, test amounts. */
function sampleDocument(
  seller: Seller,
  kind: "invoice" | "credit_note" | "debit_note",
  icv: number,
  previousHash: string,
  now: Date,
): InvoiceDocument {
  return {
    kind,
    number: `COMPLIANCE-${icv}`,
    uuid: randomUUID(),
    issuedAt: now,
    supplyFrom: riyadhDate(now),
    supplyTo: riyadhDate(new Date(now.getTime() + 29 * 86_400_000)),
    currency: "SAR",
    seller: { name: seller.nameAr, vatNumber: seller.vatNumber, crNumber: seller.crNumber, address: seller.address },
    buyer: {
      name: "Compliance Test Buyer",
      vatNumber: "300000000000003",
      crNumber: "1010020000",
      address: {
        street: "Test Street",
        buildingNumber: "1111",
        district: "Test District",
        city: "Riyadh",
        postalCode: "11111",
        country: "SA",
      },
    },
    lines: [
      {
        name: "Compliance sample",
        quantity: "1",
        unitPrice: "100.00",
        lineTotal: "100.00",
        vatAmount: "15.00",
        vatRate: "15.00",
      },
    ],
    totals: {
      lineExtension: "100.00",
      taxExclusive: "100.00",
      vat: "15.00",
      taxInclusive: "115.00",
      payable: "115.00",
    },
    paymentMeans: "48",
    billingReference: kind === "invoice" ? null : "COMPLIANCE-1",
    reason: kind === "invoice" ? null : "Compliance sample adjustment",
    icv,
    previousHash,
  };
}
