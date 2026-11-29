// icount.ts — Yappr Agent Builder integration client (iCount API v3)
// Reference doc: ../../integrations/icount.md
// Checked against https://apiv3.icount.co.il/new_api_docs/ on 29 November 2026.

// ---------------------------------------------------------------------------
// Request / Response interfaces
// ---------------------------------------------------------------------------

export interface ICountResponse {
  status: boolean;
  reason?: string;
  error_description?: string;
}

export interface ICountClientInfo {
  client_id: number;
  client_name: string;
  email?: string;
  phone?: string;
  mobile?: string;
  vat_id?: number;
}

export interface ICountFindClientsParams {
  phone?: string;
  mobile?: string;
  email?: string;
  client_name?: string;
  vat_id?: string;
  include_leads?: boolean;
  detail_level?: number;
  limit?: number;
}

export interface ICountFindClientsResponse extends ICountResponse {
  clients_count: number;
  clients: ICountClientInfo[];
}

export interface ICountLeadParams {
  client_name: string;
  email: string;
  phone?: string;
  mobile?: string;
  notes?: string;
}

export interface ICountLeadResponse extends ICountResponse {
  /** Spelled this way by the API. */
  clent_id: number;
}

/** The list varies by company type: call doc/types. */
export type ICountDoctype =
  | "invoice"
  | "receipt"
  | "invrec"
  | "refund"
  | "deal"
  | "offer"
  | "order"
  | "trec"
  | "delcert";

export interface ICountDocItem {
  description: string;
  quantity: number;
  /** Before VAT. */
  unitprice: number;
  unitprice_incvat?: number;
  tax_exempt?: boolean;
}

export interface ICountCreateDocParams {
  doctype: ICountDoctype;
  client_id?: number;
  client_name?: string;
  email?: string;
  items?: ICountDocItem[];
  /** Required (at least one payment) for receipt and invrec. */
  cash?: { sum: number };
  banktransfer?: { sum: number; date: string; account: number };
  /** Max 30 characters: a repeat is refused. */
  sanity_string?: string;
  enable_paynow?: boolean;
  doc_lang?: string;
  send_email?: boolean;
  send_sms?: boolean;
}

export interface ICountCreateDocResponse extends ICountResponse {
  doctype: ICountDoctype;
  docnum: number;
  client_id: number;
  doc_url: string;
  doc_copy_url: string;
}

export interface ICountPayPageSaleParams {
  paypage_id: number;
  sum?: number;
  description?: string;
  client_name?: string;
  email?: string;
  phone?: string;
  page_lang?: "en" | "he" | "auto";
  max_payments?: number;
  success_url?: string;
  ipn_url?: string;
}

export interface ICountPayPageSaleResponse extends ICountResponse {
  sale_uniqid: string;
  sale_sid: string;
  /** Expires after two hours. */
  sale_url: string;
}

// ---------------------------------------------------------------------------
// Error class
// ---------------------------------------------------------------------------

export class ICountError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly reason?: string,
  ) {
    super(`iCount ${status}: ${message}`);
    this.name = "ICountError";
  }
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

const BASE = "https://api.icount.co.il/api/v3.php";

export class ICountClient {
  constructor(
    private readonly apiToken: string,
    private readonly fetchFn: typeof fetch = globalThis.fetch,
  ) {}

  private async post<T extends ICountResponse>(method: string, body: object): Promise<T> {
    const res = await this.fetchFn(`${BASE}/${method}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as T;
    if (!data.status) {
      throw new ICountError(res.status, data.error_description ?? "API error", data.reason);
    }
    return data;
  }

  // client/get_list
  findClients(params: ICountFindClientsParams) {
    return this.post<ICountFindClientsResponse>("client/get_list", { ...params, list_type: "array" });
  }

  // crm_lead/add
  addLead(params: ICountLeadParams) {
    return this.post<ICountLeadResponse>("crm_lead/add", params);
  }

  // doc/create
  createDoc(params: ICountCreateDocParams) {
    return this.post<ICountCreateDocResponse>("doc/create", params);
  }

  // doc/sms
  smsDoc(doctype: ICountDoctype, docnum: number, smsTo: string) {
    return this.post<ICountResponse>("doc/sms", { doctype, docnum, sms_to: smsTo });
  }

  // doc/get_paynow_link (invoice and deal documents)
  getPayNowLink(doctype: ICountDoctype, docnum: number, shortlink = true) {
    return this.post<ICountResponse & { paynow_link: string }>("doc/get_paynow_link", {
      doctype,
      docnum,
      shortlink,
    });
  }

  // paypage/generate_sale
  generatePayPageSale(params: ICountPayPageSaleParams) {
    return this.post<ICountPayPageSaleResponse>("paypage/generate_sale", params);
  }
}
