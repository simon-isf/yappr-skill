# Priority Software ERP/CRM

> **Use in Yappr context**: When an inbound call comes in, look up the caller in Priority CUSTOMERS, PHONEBOOK or LEADS to personalize the conversation; after a qualifying call, create a LEADS record or add a note to the existing record. Checked on 29 November 2026 against Priority's [REST API documentation](https://prioritysoftware.github.io/restapi/) and, for form and field names, the metadata of the public demo company it links to.

## Authentication

Three methods ([guide](https://prioritysoftware.github.io/restapi/authenticate/)):

1. **Personal Access Token (recommended for server-to-server)**, version 19.1 and later: the administrator defines it in the **REST Interface Access Tokens** form. It is sent as **Basic** auth, not Bearer: the token is the user name and the password is the literal text `PAT`.
   `Authorization: Basic base64("{token}:PAT")`
2. **Basic auth**: the user name is the **API User Name** field in the Personnel File form (not the user's normal login name). Not available while External ID access is enabled.
3. **OAuth2** (`Authorization: Bearer`): needs the External ID module; meant for apps where a person signs in.

Per-application licences also need the `X-App-Id` and `X-App-Key` headers.

From version 26.1, 3 failed logins within 10 minutes lock the account for 30 minutes (HTTP `429`, even with the right credentials). Do not retry a failed login in a loop.

## Base URL

The OData service root differs per installation. The administrator can output it with the **Send Program Activation Link** program.

```
https://{server}/odata/Priority/{tabula.ini}/{company}
```

- Priority's public demo: `https://t.eu.priority-connect.online/odata/Priority/tabbtd38.ini/usdemo` (credentials are on the documentation's first page).
- A language code may follow the ini file (`tabula.ini,3` is American English); it mainly sets the language of error messages.
- The administrator must open each top-level form to the API in the **Limited Access/API Forms** form.
- Form and field names are case-sensitive, usually uppercase.

## Phone and lead fields

| Form | Key | Phone fields | Other fields |
|---|---|---|---|
| `CUSTOMERS` | `CUSTNAME` | `PHONE` | `CUSTDES`, `EMAIL`, `ADDRESS`, `STATEA` (city), `STATDES` |
| `PHONEBOOK` (contacts) | `FIRMA`, `NAMEA` | `PHONENUM` (main), `CELLPHONE`, `OFFICEPHONE`, `HOMEPHONE` | `NAME`, `FIRM`, `CUSTNAME`, `EMAIL` |
| `LEADS` | `FIRMA`, `NAMEA` | `PHONENUM` (main), `CELLPHONE`, `OFFICEPHONE`, `HOMEPHONE` | `NAME`, `FIRM`, `EMAIL`, `STATDES` (status), `OWNERLOGIN`, `LEADSOURCENAME` |

In `PHONEBOOK` and `LEADS`, the field called `PHONE` is a read-only internal number, **not** a phone number.

Installations differ (customizations, mandatory fields). Check yours with `GET /GetMetadataFor(entity='LEADS')`.

## Key Endpoints

### Find a customer by phone
```
GET {root}/CUSTOMERS?$filter=contains(PHONE,'50-1234567')&$select=CUSTNAME,CUSTDES,PHONE,EMAIL&$top=5
```
```json
{
  "value": [
    { "CUSTNAME": "1011", "CUSTDES": "דוד כהן בע\"מ", "PHONE": "050-1234567", "EMAIL": "david@example.com" }
  ]
}
```
`value` is empty when nothing matches.

### Find a contact or lead by phone
```
GET {root}/PHONEBOOK?$filter=contains(CELLPHONE,'50-1234567') or contains(PHONENUM,'50-1234567')&$select=NAME,FIRM,CUSTNAME,PHONENUM,CELLPHONE
GET {root}/LEADS?$filter=contains(CELLPHONE,'50-1234567') or contains(PHONENUM,'50-1234567')&$select=FIRMA,NAMEA,NAME,FIRM,STATDES
```
A contact's `CUSTNAME` links it to `CUSTOMERS`.

### Get a customer by account code
```
GET {root}/CUSTOMERS('1011')
```

### Create a lead
`POST {root}/LEADS`. The metadata marks `NAME`, `FIRM`, `CURDATE`, `STATDES` and `OWNERLOGIN` as mandatory.

```json
{
  "NAME": "דוד כהן",
  "FIRM": "דוד כהן",
  "CURDATE": "2026-11-29T00:00:00Z",
  "STATDES": "{a lead status}",
  "OWNERLOGIN": "{a Priority user}",
  "CELLPHONE": "050-1234567",
  "EMAIL": "david@example.com"
}
```
`STATDES` must be a status the installation defines: ask the administrator, or read it from existing leads (`$select=STATDES`). The status list is the `LEADSTATS` form, which is not necessarily open to the API (the public demo answers `400`).

### Address one lead
The key has two parts. Double any single quote inside a value (`''`).
```
LEADS(FIRMA='דוד כהן',NAMEA='דוד כהן')
```

### Update a lead's status
`PATCH {root}/LEADS(FIRMA='...',NAMEA='...')`
```json
{ "STATDES": "{a lead status}" }
```

### Add a call note
`PATCH {root}/LEADS(FIRMA='...',NAMEA='...')/INTERNALDIALOGTEXT_SUBFORM`, or the same subform under `CUSTOMERS('1011')`.
```json
{ "TEXT": "<p dir=\"rtl\">הלקוח מבקש הצעת מחיר</p>", "APPEND": true, "SIGNATURE": false }
```
`TEXT` is HTML, so escape the call text and set the direction for Hebrew. `APPEND: false` replaces the existing text. For a dated task instead of free text, see `CUSTNOTES_SUBFORM` (customers) and `GENCUSTNOTES_SUBFORM` (leads) in the metadata.

## Using it from a Yappr agent

1. Run an endpoint (your server, Make, n8n or Zapier) that holds the Priority credentials. Never put them in the agent.
2. During the call: add it as a webhook tool. The request carries your inputs plus the call under `call` (`call.caller_number`). A mid-call request is sent once; dedupe on `call.call_id`.
3. After the call: add an `analysis.ready` follow-up and read `call.analysis.extracted_data` and `call.disposition.label`.

```typescript
import { PriorityErpClient } from "../_shared/integrations/priority-erp.ts";

const priority = new PriorityErpClient(
  Deno.env.get("PRIORITY_BASE_URL")!, // the service root
  { token: Deno.env.get("PRIORITY_TOKEN")! },
);

export async function logCall(phone: string, name: string, summary: string) {
  const [customer] = (await priority.findCustomersByPhone(phone)).value;
  const custname = customer?.CUSTNAME ??
    (await priority.findContactsByPhone(phone)).value.find((c) => c.CUSTNAME)?.CUSTNAME;

  if (custname) {
    await priority.addCustomerNote(custname, summary);
    return { type: "customer", custname };
  }

  const [existing] = (await priority.findLeadsByPhone(phone)).value;
  const lead = existing ?? await priority.createLead({
    NAME: name.slice(0, 37),
    FIRM: name.slice(0, 48),
    CELLPHONE: phone,
    STATDES: Deno.env.get("PRIORITY_LEAD_STATUS")!,
    OWNERLOGIN: Deno.env.get("PRIORITY_LEAD_OWNER")!,
  });
  const key = { FIRMA: lead.FIRMA ?? lead.FIRM, NAMEA: lead.NAMEA ?? lead.NAME };
  await priority.addLeadNote(key, summary);
  return { type: existing ? "existing_lead" : "new_lead", ...key };
}
```

## Gotchas & Rate Limits

- **Phone format**: phone fields are free text (up to 20 characters), and `eq` needs the exact stored text. Search with `contains()` and try the variants with and without dashes (the client does). Confirm the match before acting on it.
- **Permissions**: the documentation states that REST requests are currently not subject to the data privilege restrictions the same user has in the Priority interface. Return to the caller only what is needed.
- **Field lengths**: `NAME` 37 and `FIRM` 48 characters on a lead.
- **Filters**: `contains`, `startswith` and `endswith` work; `substringof` returns `400`. In URLs, encode Hebrew, and write the `+` of a date offset as `%2B`.
- **Keys**: string keys take single quotes (`CUSTOMERS('1011')`); composite keys are comma-separated.
- **Paging**: results are capped by the `MAXAPILINES` constant (default 2,000) from version 25.1, `MAXFORMLINES` before. Use `$top` and `$skip`.
- **Rate limits (Priority Cloud fair use)**: 100 calls per minute per tenant, at most 15 requests queued (10 running), requests over 3 minutes dropped; throttled requests get `429`. The same page also lists 5,000 requests per 300 seconds, so plan for the lower figure. Self-hosted limits depend on the server.
- **Transactions**: writes through the API count against the licence's monthly transaction packages.
