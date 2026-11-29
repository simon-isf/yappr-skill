// priority-erp.ts — Yappr Agent Builder integration client (Priority REST API, OData)
// Reference doc: ../../integrations/priority-erp.md
// Checked against https://prioritysoftware.github.io/restapi/ and the metadata of
// Priority's public demo company on 29 November 2026.

// ---------------------------------------------------------------------------
// Request / Response interfaces
// ---------------------------------------------------------------------------

/** A Personal Access Token, or the API user name and password of a Priority user. */
export type PriorityAuth =
  | { token: string }
  | { username: string; password: string };

export interface PriorityOptions {
  /** Only for per-application licences (X-App-Id / X-App-Key). */
  appId?: string;
  appKey?: string;
  fetchFn?: typeof fetch;
}

export interface PriorityList<T> {
  value: T[];
}

export interface PriorityCustomer {
  CUSTNAME: string;
  CUSTDES?: string;
  PHONE?: string | null;
  EMAIL?: string | null;
  ADDRESS?: string | null;
  /** City. */
  STATEA?: string | null;
  STATDES?: string;
}

/** A PHONEBOOK row. Its PHONE field is an internal number, not a phone number. */
export interface PriorityContact {
  NAME: string;
  FIRM: string;
  CUSTNAME?: string | null;
  PHONENUM?: string | null;
  CELLPHONE?: string | null;
  EMAIL?: string | null;
}

/** The composite key of a LEADS record. */
export interface PriorityLeadKey {
  FIRMA: string;
  NAMEA: string;
}

/** A LEADS row. Its PHONE field is an internal number, not a phone number. */
export interface PriorityLead extends PriorityLeadKey {
  NAME: string;
  FIRM: string;
  PHONENUM?: string | null;
  CELLPHONE?: string | null;
  EMAIL?: string | null;
  CURDATE?: string;
  STATDES?: string;
  OWNERLOGIN?: string;
  LEADSOURCENAME?: string | null;
}

export interface PriorityCreateLeadParams {
  NAME: string;
  FIRM: string;
  /** A lead status name exactly as the installation defines it. */
  STATDES: string;
  /** The Priority user who handles the lead. */
  OWNERLOGIN: string;
  /** Defaults to today in Israel. */
  CURDATE?: string;
  CELLPHONE?: string;
  PHONENUM?: string;
  EMAIL?: string;
  LEADSOURCENAME?: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** An OData string literal: a single quote inside the value is doubled. */
function odataString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

/** Phone fields are free text, so match the common ways of writing one Israeli number. */
export function phoneVariants(phone: string): string[] {
  const national = phone.replace(/\D/g, "").replace(/^(972)?0?/, "");
  // A short value would match almost every record.
  if (national.length < 8) throw new Error("Phone number too short to search for");
  const area = national.slice(0, -7);
  const last7 = national.slice(-7);
  return [
    national,
    `${area}-${last7}`,
    `${area}-${last7.slice(0, 3)}-${last7.slice(3)}`,
  ];
}

function phoneFilter(phone: string, fields: string[]): string {
  return phoneVariants(phone)
    .flatMap((v) => fields.map((f) => `contains(${f},${odataString(v)})`))
    .join(" or ");
}

/** Priority text forms take HTML; Hebrew needs a direction tag. */
function textFormBody(text: string): string {
  const html = text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\n", "<br>");
  const dir = /[֐-׿]/.test(text) ? "rtl" : "ltr";
  return JSON.stringify({
    TEXT: `<p dir="${dir}">${html}</p>`,
    APPEND: true,
    SIGNATURE: false,
  });
}

// ---------------------------------------------------------------------------
// Error class
// ---------------------------------------------------------------------------

export class PriorityErpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(`PriorityERP ${status}: ${message}`);
    this.name = "PriorityErpError";
  }
}

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

export class PriorityErpClient {
  readonly baseUrl: string;

  /** baseUrl is the service root, ending in the company name. */
  constructor(
    baseUrl: string,
    private readonly auth: PriorityAuth,
    private readonly options: PriorityOptions = {},
  ) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
  }

  private get headers(): Record<string, string> {
    // A token is sent as Basic auth: the token is the user name, "PAT" the password.
    const [user, password] = "token" in this.auth
      ? [this.auth.token, "PAT"]
      : [this.auth.username, this.auth.password];
    const headers: Record<string, string> = {
      "Authorization": `Basic ${btoa(`${user}:${password}`)}`,
      "Accept": "application/json",
      "Content-Type": "application/json",
    };
    if (this.options.appId) headers["X-App-Id"] = this.options.appId;
    if (this.options.appKey) headers["X-App-Key"] = this.options.appKey;
    return headers;
  }

  private async request<T>(path: string, init?: RequestInit): Promise<T> {
    const fetchFn = this.options.fetchFn ?? globalThis.fetch;
    // Do not retry a 401: repeated failed logins lock the user (429).
    const res = await fetchFn(`${this.baseUrl}${path}`, {
      ...init,
      headers: this.headers,
    });
    const body = await res.text();
    if (!res.ok) throw new PriorityErpError(res.status, body);
    return (body ? JSON.parse(body) : undefined) as T;
  }

  private list<T>(
    form: string,
    select: string,
    filter: string,
    top = 5,
  ): Promise<PriorityList<T>> {
    const query = `$filter=${encodeURIComponent(filter)}&$select=${select}&$top=${top}`;
    return this.request<PriorityList<T>>(`/${form}?${query}`);
  }

  private customerPath(custname: string): string {
    return `/CUSTOMERS(${encodeURIComponent(odataString(custname))})`;
  }

  private leadPath(key: PriorityLeadKey): string {
    const firma = encodeURIComponent(odataString(key.FIRMA));
    const namea = encodeURIComponent(odataString(key.NAMEA));
    return `/LEADS(FIRMA=${firma},NAMEA=${namea})`;
  }

  findCustomersByPhone(phone: string, top?: number) {
    return this.list<PriorityCustomer>(
      "CUSTOMERS",
      "CUSTNAME,CUSTDES,PHONE,EMAIL",
      phoneFilter(phone, ["PHONE"]),
      top,
    );
  }

  findContactsByPhone(phone: string, top?: number) {
    return this.list<PriorityContact>(
      "PHONEBOOK",
      "NAME,FIRM,CUSTNAME,PHONENUM,CELLPHONE,EMAIL",
      phoneFilter(phone, ["CELLPHONE", "PHONENUM"]),
      top,
    );
  }

  findLeadsByPhone(phone: string, top?: number) {
    return this.list<PriorityLead>(
      "LEADS",
      "FIRMA,NAMEA,NAME,FIRM,PHONENUM,CELLPHONE,EMAIL,STATDES",
      phoneFilter(phone, ["CELLPHONE", "PHONENUM"]),
      top,
    );
  }

  // GET /CUSTOMERS('{custname}')
  getCustomer(custname: string): Promise<PriorityCustomer> {
    return this.request<PriorityCustomer>(this.customerPath(custname));
  }

  // POST /LEADS
  createLead(params: PriorityCreateLeadParams): Promise<PriorityLead> {
    const today = new Date().toLocaleDateString("en-CA", {
      timeZone: "Asia/Jerusalem",
    });
    return this.request<PriorityLead>("/LEADS", {
      method: "POST",
      body: JSON.stringify({ CURDATE: `${today}T00:00:00Z`, ...params }),
    });
  }

  // PATCH /LEADS(FIRMA='..',NAMEA='..')
  updateLeadStatus(key: PriorityLeadKey, statDes: string): Promise<PriorityLead> {
    return this.request<PriorityLead>(this.leadPath(key), {
      method: "PATCH",
      body: JSON.stringify({ STATDES: statDes }),
    });
  }

  // PATCH /LEADS(...)/INTERNALDIALOGTEXT_SUBFORM (appends)
  async addLeadNote(key: PriorityLeadKey, text: string): Promise<void> {
    await this.request(`${this.leadPath(key)}/INTERNALDIALOGTEXT_SUBFORM`, {
      method: "PATCH",
      body: textFormBody(text),
    });
  }

  // PATCH /CUSTOMERS('..')/INTERNALDIALOGTEXT_SUBFORM (appends)
  async addCustomerNote(custname: string, text: string): Promise<void> {
    await this.request(`${this.customerPath(custname)}/INTERNALDIALOGTEXT_SUBFORM`, {
      method: "PATCH",
      body: textFormBody(text),
    });
  }
}
