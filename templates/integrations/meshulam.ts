// meshulam.ts — Yappr Agent Builder integration client for Grow (formerly Meshulam)
// Reference doc: ../../integrations/meshulam.md
// Checked against https://developers.grow.business on 29 November 2026.

// ---------------------------------------------------------------------------
// Request / Response interfaces
// ---------------------------------------------------------------------------

export interface GrowCredentials {
  userId: string;
  pageCode: string;
  /** The `x-api-key` header Grow requires (production value: its "Transition to Production" page). */
  xApiKey: string;
  /** Only for platforms that serve several businesses. */
  apiKey?: string;
}

/** 1 card, 5 PayBox, 6 Bit, 13 Apple Pay, 14 Google Pay, 15 bank transfer */
export type GrowTransactionType = 1 | 5 | 6 | 13 | 14 | 15;

export interface GrowPaymentLinkParams {
  title: string;
  /** At least two names. */
  fullName: string;
  /** Israeli mobile, 05XXXXXXXX. */
  phone: string;
  email?: string;
  productName: string;
  price: number;
  /** 1 = regular VAT, 3 = VAT-exempt business */
  vatType?: 1 | 3;
  /** Fixed number of payments (1-12). Ignored when maxPayments is set. */
  payments?: number;
  /** Let the payer choose, 2-12. */
  maxPayments?: number;
  sendBy?: "sms" | "email";
  messageText?: string;
  methods?: GrowTransactionType[];
  notifyUrl?: string;
  successUrl?: string;
  customField?: string;
}

export interface GrowResponse<T = Record<string, unknown>> {
  status: number | string;
  err: "" | { id: number; message: string };
  data: T;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** +972501234567 -> 0501234567. Throws for numbers Grow would refuse. */
export function toLocalMobile(phone: string): string {
  const local = phone.replace(/[^\d+]/g, "").replace(/^\+?972/, "0");
  if (!/^05\d{8}$/.test(local)) throw new Error("Grow needs an Israeli mobile number (05XXXXXXXX)");
  return local;
}

// ---------------------------------------------------------------------------
// Error class
// ---------------------------------------------------------------------------

export class GrowError extends Error {
  constructor(public readonly status: number, public readonly code: number | undefined, message: string) {
    super(`Grow ${code ?? status}: ${message}`);
    this.name = "GrowError";
  }
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export class GrowClient {
  readonly baseUrl: string;

  constructor(
    private readonly credentials: GrowCredentials,
    /** Sandbox by default; production is https://secure.meshulam.co.il */
    baseUrl = "https://sandbox.meshulam.co.il",
    private readonly fetchFn: typeof fetch = globalThis.fetch,
  ) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
  }

  private async post<T>(path: string, fields: Record<string, string | number | undefined>) {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined) form.append(key, String(value));
    }
    const res = await this.fetchFn(`${this.baseUrl}/api/light/server/${path}`, {
      method: "POST",
      headers: { "x-api-key": this.credentials.xApiKey },
      body: form,
    });
    const data = (await res.json()) as GrowResponse<T>;
    if (Number(data.status) !== 1) {
      const err = data.err || undefined;
      throw new GrowError(res.status, err?.id, err?.message ?? "Request failed");
    }
    return data;
  }

  // POST /api/light/server/1.1/CreatePaymentLink
  createPaymentLink(p: GrowPaymentLinkParams) {
    const methods = Object.fromEntries((p.methods ?? []).map((m, i) => [`transactionType[${i}]`, m]));
    return this.post("1.1/CreatePaymentLink", {
      userId: this.credentials.userId,
      pageCode: this.credentials.pageCode,
      apiKey: this.credentials.apiKey,
      title: p.title,
      paymentLinkType: 2,
      isActive: 1,
      "paymentTypes[0][type]": "payments",
      ...(p.maxPayments
        ? { "paymentTypes[0][payments][paymentsMaxPaymentNum]": p.maxPayments }
        : { "paymentTypes[0][payments][paymentsPaymentNum]": p.payments ?? 1 }),
      "pageFieldSettings[fullName][value]": p.fullName,
      "pageFieldSettings[phone][value]": p.phone,
      "pageFieldSettings[email][value]": p.email,
      "products[data][0][name]": p.productName,
      "products[data][0][price]": p.price,
      "products[data][0][vatType]": p.vatType ?? 1,
      sendingMode: p.sendBy ? (p.sendBy === "sms" ? 1 : 2) : undefined,
      messageText: p.messageText,
      notifyUrl: p.notifyUrl,
      successUrl: p.successUrl,
      cField1: p.customField,
      ...methods,
    });
  }

  // POST /api/light/server/1.0/approveTransaction — pass back the callback's fields
  approveTransaction(callbackFields: Record<string, string | number>) {
    return this.post("1.0/approveTransaction", {
      ...callbackFields,
      pageCode: this.credentials.pageCode,
      apiKey: this.credentials.apiKey,
    });
  }

  // POST /api/light/server/1.0/getPaymentLinkInfo
  getPaymentLinkInfo(paymentLinkProcessId: string, paymentLinkProcessToken: string) {
    return this.post("1.0/getPaymentLinkInfo", {
      pageCode: this.credentials.pageCode,
      paymentLinkProcessId,
      paymentLinkProcessToken,
    });
  }
}
