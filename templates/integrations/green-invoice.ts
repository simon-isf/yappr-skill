// green-invoice.ts — Yappr Agent Builder integration client (Green Invoice / morning)
// Reference doc: ../../integrations/green-invoice.md
// Checked against https://developers.morning.co/api on 29 November 2026.

// ---------------------------------------------------------------------------
// Request / Response interfaces
// ---------------------------------------------------------------------------

export interface GreenInvoiceTokenResponse {
  accessToken: string;
  tokenType: "Bearer";
  expiresAt: number; // Unix timestamp (seconds)
}

/** 10 quote, 20 payment confirmation, 100 order, 200 delivery note, 210 return note,
 *  300 deal invoice, 305 tax invoice, 320 tax invoice/receipt, 330 credit invoice,
 *  400 receipt, 405 donation receipt, 410 donation cancellation, 500 purchase order,
 *  600 deposit receipt, 610 deposit withdrawal. */
export type GreenInvoiceDocType =
  | 10 | 20 | 100 | 200 | 210 | 300 | 305 | 320 | 330 | 400 | 405 | 410 | 500 | 600 | 610;

export type GreenInvoiceLang = "he" | "en";

export interface GreenInvoiceClientInput {
  name: string;
  emails?: string[];
  phone?: string;
  mobile?: string;
  taxId?: string;
  address?: string;
  city?: string;
  zip?: string;
  country?: string;
  /** Email documents to this client when they are assigned to one. */
  send?: boolean;
}

export interface GreenInvoiceClientRecord extends GreenInvoiceClientInput {
  id: string;
  active: boolean;
}

export interface GreenInvoiceClientSearch {
  name?: string;
  email?: string;
  contactPerson?: string;
  active?: boolean;
  labels?: string[];
  page?: number;
  pageSize?: number;
}

export interface GreenInvoicePage<T> {
  total: number;
  page: number;
  pageSize: number;
  items: T[];
}

export interface GreenInvoiceDocumentClient extends Partial<GreenInvoiceClientInput> {
  id?: string;
  add?: boolean;
}

export interface GreenInvoiceIncomeRow {
  description: string;
  quantity: number;
  price: number;
  currency: string;
  /** 0 business default, 1 VAT included in price, 2 exempt */
  vatType?: 0 | 1 | 2;
}

export interface GreenInvoicePaymentRow {
  date: string; // YYYY-MM-DD
  /** 0 withholding, 1 cash, 2 cheque, 3 card, 4 bank transfer, 5 PayPal, 10 payment app, 11 other */
  type: 0 | 1 | 2 | 3 | 4 | 5 | 10 | 11;
  price: number;
  currency: string;
}

export interface GreenInvoiceCreateDocParams {
  type: GreenInvoiceDocType;
  lang: GreenInvoiceLang;
  currency: string;
  /** 0 business default, 1 exempt, 2 mixed */
  vatType: 0 | 1 | 2;
  client?: GreenInvoiceDocumentClient;
  income: GreenInvoiceIncomeRow[];
  /** Required for receipts and tax invoice/receipts. */
  payment?: GreenInvoicePaymentRow[];
  description?: string;
  remarks?: string;
  linkedDocumentIds?: string[];
}

export interface GreenInvoiceCreatedDoc {
  id: string;
  number: number;
  type: GreenInvoiceDocType;
  lang: GreenInvoiceLang;
  url: { origin: string; he: string; en?: string };
}

export interface GreenInvoiceDocumentSearch {
  clientId?: string;
  type?: GreenInvoiceDocType[];
  fromDate?: string;
  toDate?: string;
  page?: number;
  pageSize?: number;
}

export interface GreenInvoicePaymentFormParams {
  description: string;
  type: 320 | 400 | 405 | 600;
  amount: number;
  currency: string;
  vatType: 0 | 1 | 2;
  lang: GreenInvoiceLang;
  client: GreenInvoiceDocumentClient;
  maxPayments?: number;
  pluginId?: string;
  /** 100 card, 110 PayPal, 120 Bit, 150 Google Pay, 160 Apple Pay */
  group?: 100 | 110 | 120 | 150 | 160;
  income?: GreenInvoiceIncomeRow[];
  successUrl?: string;
  failureUrl?: string;
  notifyUrl?: string;
  custom?: string;
}

export interface GreenInvoicePaymentFormResponse {
  success: boolean;
  errorCode: number;
  errorDescription?: string;
  url: string;
}

// ---------------------------------------------------------------------------
// Error class
// ---------------------------------------------------------------------------

export class GreenInvoiceError extends Error {
  constructor(public readonly status: number, message: string) {
    super(`GreenInvoice ${status}: ${message}`);
    this.name = "GreenInvoiceError";
  }
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

const HOSTS = {
  production: {
    token: "https://api.morning.co/idp/v1/oauth/token",
    api: "https://api.greeninvoice.co.il/api/v1",
  },
  sandbox: {
    token: "https://api.sandbox.morning.dev/idp/v1/oauth/token",
    api: "https://sandbox.d.greeninvoice.co.il/api/v1",
  },
} as const;

export class GreenInvoiceClient {
  private token: string | null = null;
  private tokenExpiresAt = 0; // Date.now() ms

  constructor(
    private readonly apiId: string,
    private readonly apiSecret: string,
    private readonly fetchFn: typeof fetch = globalThis.fetch,
    private readonly env: keyof typeof HOSTS = "production",
  ) {}

  async getToken(): Promise<string> {
    // Refresh if there is no token or it expires within 60 s
    if (this.token && this.tokenExpiresAt - Date.now() > 60_000) return this.token;
    const res = await this.fetchFn(HOSTS[this.env].token, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "client_credentials",
        client_id: this.apiId,
        client_secret: this.apiSecret,
      }),
    });
    if (!res.ok) throw new GreenInvoiceError(res.status, await res.text());
    const data = (await res.json()) as GreenInvoiceTokenResponse;
    this.token = data.accessToken;
    this.tokenExpiresAt = data.expiresAt * 1000;
    return this.token;
  }

  private async request<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    const token = await this.getToken();
    const res = await this.fetchFn(`${HOSTS[this.env].api}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw new GreenInvoiceError(res.status, await res.text());
    return (await res.json()) as T;
  }

  // POST /clients/search (no phone filter)
  searchClients(params: GreenInvoiceClientSearch) {
    return this.request<GreenInvoicePage<GreenInvoiceClientRecord>>("POST", "/clients/search", params);
  }

  // POST /clients
  createClient(params: GreenInvoiceClientInput) {
    return this.request<GreenInvoiceClientRecord>("POST", "/clients", params);
  }

  // POST /documents
  createDocument(params: GreenInvoiceCreateDocParams) {
    return this.request<GreenInvoiceCreatedDoc>("POST", "/documents", params);
  }

  // POST /documents/search
  searchDocuments(params: GreenInvoiceDocumentSearch) {
    return this.request<GreenInvoicePage<Record<string, unknown>>>("POST", "/documents/search", params);
  }

  // GET /documents/{id}/download/links
  getDownloadLinks(documentId: string) {
    return this.request<{ he: string; en?: string; origin: string }>(
      "GET",
      `/documents/${encodeURIComponent(documentId)}/download/links`,
    );
  }

  // POST /payments/form
  createPaymentForm(params: GreenInvoicePaymentFormParams) {
    return this.request<GreenInvoicePaymentFormResponse>("POST", "/payments/form", params);
  }
}
