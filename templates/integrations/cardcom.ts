// cardcom.ts — Yappr Agent Builder integration client (Cardcom API v11)
// Reference doc: ../../integrations/cardcom.md
// Checked against https://secure.cardcom.solutions/swagger/v11/swagger.json on 29 November 2026.

// ---------------------------------------------------------------------------
// Request / Response interfaces
// ---------------------------------------------------------------------------

export type CardcomDocumentType =
  | "Auto"
  | "TaxInvoiceAndReceipt"
  | "Receipt"
  | "Quote"
  | "Order"
  | "TaxInvoice"
  | "ProformaInvoice";

export interface CardcomProduct {
  Description: string;
  UnitCost: number;
  Quantity?: number;
}

export interface CardcomDocument {
  Name: string;
  Email?: string;
  IsSendByEmail?: boolean;
  Mobile?: string;
  DocumentTypeToCreate?: CardcomDocumentType;
  Products?: CardcomProduct[];
}

export interface CardcomCreatePageParams {
  Amount: number;
  SuccessRedirectUrl: string;
  FailedRedirectUrl: string;
  WebHookUrl: string;
  CancelRedirectUrl?: string;
  Operation?: "ChargeOnly" | "ChargeAndCreateToken" | "CreateTokenOnly" | "SuspendedDeal" | "Do3DSAndSubmit";
  ReturnValue?: string;
  ProductName?: string;
  /** 1 = ILS, 2 = USD */
  ISOCoinId?: number;
  Language?: "he" | "en" | "ru" | "sp";
  AdvancedDefinition?: { MaxNumOfPayments?: number; MinNumOfPayments?: number };
  Document?: CardcomDocument;
}

export interface CardcomCreatePageResponse {
  ResponseCode: number;
  Description: string;
  LowProfileId: string;
  Url: string;
  UrlToBit?: string;
  UrlToPayPal?: string;
}

export interface CardcomDocumentInfo {
  ResponseCode: number;
  Description: string;
  DocumentType: string;
  DocumentNumber: number;
  DocumentUrl?: string;
}

export interface CardcomPageResult {
  ResponseCode: number;
  Description: string;
  LowProfileId: string;
  TranzactionId?: number;
  ReturnValue?: string;
  TokenInfo?: { Token: string; TokenExDate: string };
  TranzactionInfo?: Record<string, unknown>;
  DocumentInfo?: CardcomDocumentInfo;
}

export interface CardcomTokenChargeParams {
  Amount: number;
  Token: string;
  CardExpirationMMYY?: string;
  /** A repeat of the same value is refused (error 608). */
  ExternalUniqTranId: string;
  NumOfPayments?: number;
  ISOCoinId?: number;
}

export interface CardcomTransactionResponse {
  ResponseCode: number;
  Description: string;
  TranzactionId: number;
  ApprovalNumber?: string;
  DocumentNumber?: number;
}

// ---------------------------------------------------------------------------
// Error class
// ---------------------------------------------------------------------------

export class CardcomError extends Error {
  constructor(public readonly status: number, public readonly responseCode: number, message: string) {
    super(`Cardcom ${responseCode}: ${message}`);
    this.name = "CardcomError";
  }
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export class CardcomClient {
  readonly baseUrl = "https://secure.cardcom.solutions/api/v11";

  constructor(
    private readonly terminalNumber: number,
    private readonly apiName: string,
    private readonly fetchFn: typeof fetch = globalThis.fetch,
    /** Needed for standalone documents. */
    private readonly apiPassword?: string,
  ) {}

  private async post<T extends { ResponseCode: number; Description?: string }>(
    path: string,
    body: object,
  ): Promise<T> {
    const res = await this.fetchFn(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as T;
    // Cardcom reports failures in ResponseCode
    if (data.ResponseCode !== 0) {
      throw new CardcomError(res.status, data.ResponseCode, data.Description ?? "Unknown error");
    }
    return data;
  }

  private get terminal() {
    return { TerminalNumber: this.terminalNumber, ApiName: this.apiName };
  }

  // POST /LowProfile/Create
  createPaymentPage(params: CardcomCreatePageParams) {
    return this.post<CardcomCreatePageResponse>("/LowProfile/Create", { ...this.terminal, ...params });
  }

  // POST /LowProfile/GetLpResult
  getPageResult(lowProfileId: string) {
    return this.post<CardcomPageResult>("/LowProfile/GetLpResult", {
      ...this.terminal,
      LowProfileId: lowProfileId,
    });
  }

  // POST /Transactions/Transaction
  chargeToken(params: CardcomTokenChargeParams) {
    return this.post<CardcomTransactionResponse>("/Transactions/Transaction", {
      ...this.terminal,
      ...params,
    });
  }

  // POST /Documents/CreateDocument (requires the API password)
  createDocument(document: CardcomDocument & { DocumentTypeToCreate: CardcomDocumentType }) {
    if (!this.apiPassword) throw new Error("Cardcom apiPassword is required to create documents");
    return this.post<CardcomDocumentInfo>("/Documents/CreateDocument", {
      ApiName: this.apiName,
      ApiPassword: this.apiPassword,
      Document: document,
    });
  }
}
