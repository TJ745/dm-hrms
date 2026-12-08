import { ZATCA_BASE_URL, type ZatcaEnvironment } from "./environment";

/** A CSID as issued: the token is the Basic-auth user name, the secret its password. */
export type Csid = { requestId: string; binarySecurityToken: string; secret: string };

export type ValidationMessage = { type: string; code: string; category: string; message: string; status: string };
export type ValidationResults = {
  status: "PASS" | "WARNING" | "ERROR" | string;
  infoMessages: ValidationMessage[];
  warningMessages: ValidationMessage[];
  errorMessages: ValidationMessage[];
};

export type SubmissionResult = {
  httpStatus: number;
  validation: ValidationResults | null;
  clearanceStatus: string | null;
  reportingStatus: string | null;
  /** The cleared invoice (base64 XML with ZATCA's stamp), for clearance. */
  clearedInvoice: string | null;
};

export class ZatcaApiError extends Error {
  constructor(
    readonly httpStatus: number,
    message: string,
    readonly body: unknown,
  ) {
    super(message);
    this.name = "ZatcaApiError";
  }
}

export type Fetch = typeof fetch;

/**
 * The Fatoora platform API (version 2). Every call is a JSON POST. The private key never
 * leaves the caller: only the CSR, signed documents and hashes are sent.
 */
export class ZatcaClient {
  constructor(
    private readonly env: ZatcaEnvironment,
    private readonly fetchImpl: Fetch = fetch,
    private readonly timeoutMs = 30_000,
  ) {}

  private async post(
    path: string,
    body: unknown,
    headers: Record<string, string>,
  ): Promise<{ status: number; json: unknown }> {
    const res = await this.fetchImpl(`${ZATCA_BASE_URL[this.env]}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json", "Accept-Version": "V2", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = { raw: text.slice(0, 500) };
    }
    return { status: res.status, json };
  }

  private static auth(csid: Pick<Csid, "binarySecurityToken" | "secret">): Record<string, string> {
    return { Authorization: `Basic ${Buffer.from(`${csid.binarySecurityToken}:${csid.secret}`).toString("base64")}` };
  }

  private static csid(status: number, json: unknown): Csid {
    const j = json as { requestID?: number | string; binarySecurityToken?: string; secret?: string };
    if (status !== 200 || !j?.binarySecurityToken || !j.secret) {
      throw new ZatcaApiError(status, `CSID request failed (HTTP ${status})`, json);
    }
    return { requestId: String(j.requestID), binarySecurityToken: j.binarySecurityToken, secret: j.secret };
  }

  /** Step 1 of onboarding: a compliance CSID for the CSR, authorised by an OTP from the Fatoora portal. */
  async complianceCsid(csrPem: string, otp: string): Promise<Csid> {
    const { status, json } = await this.post(
      "/compliance",
      { csr: Buffer.from(csrPem).toString("base64") },
      { OTP: otp },
    );
    return ZatcaClient.csid(status, json);
  }

  /** Step 2: each required document type passes the compliance checks. */
  async complianceCheck(csid: Csid, doc: { hash: string; uuid: string; xml: string }): Promise<SubmissionResult> {
    const { status, json } = await this.post(
      "/compliance/invoices",
      { invoiceHash: doc.hash, uuid: doc.uuid, invoice: Buffer.from(doc.xml).toString("base64") },
      { ...ZatcaClient.auth(csid), "Accept-Language": "en" },
    );
    return ZatcaClient.result(status, json);
  }

  /** Step 3: the production CSID, once the compliance checks passed. */
  async productionCsid(complianceCsid: Csid): Promise<Csid> {
    const { status, json } = await this.post(
      "/production/csids",
      { compliance_request_id: complianceCsid.requestId },
      ZatcaClient.auth(complianceCsid),
    );
    return ZatcaClient.csid(status, json);
  }

  /** Clearance of a standard (B2B) document. */
  async clear(csid: Csid, doc: { hash: string; uuid: string; xml: string }): Promise<SubmissionResult> {
    const { status, json } = await this.post(
      "/invoices/clearance/single",
      { invoiceHash: doc.hash, uuid: doc.uuid, invoice: Buffer.from(doc.xml).toString("base64") },
      { ...ZatcaClient.auth(csid), "Accept-Language": "en", "Clearance-Status": "1" },
    );
    return ZatcaClient.result(status, json);
  }

  private static result(status: number, json: unknown): SubmissionResult {
    const j = (json ?? {}) as {
      validationResults?: ValidationResults;
      clearanceStatus?: string;
      reportingStatus?: string;
      clearedInvoice?: string;
    };
    if (status >= 500 || status === 401 || status === 403 || status === 429) {
      throw new ZatcaApiError(status, `ZATCA responded with HTTP ${status}`, json);
    }
    return {
      httpStatus: status,
      validation: j.validationResults ?? null,
      clearanceStatus: j.clearanceStatus ?? null,
      reportingStatus: j.reportingStatus ?? null,
      clearedInvoice: j.clearedInvoice ?? null,
    };
  }
}
