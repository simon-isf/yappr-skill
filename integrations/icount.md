# iCount

> **Use in Yappr context**: During a call, find the caller by phone. After the call (a follow-up on `analysis.ready`), add a lead, create an offer or invoice-receipt, text its link and fetch a PayNow page. Checked against the [iCount API v3 reference](https://apiv3.icount.co.il/new_api_docs/) on 29 November 2026.

## Authentication

Three methods ([guide](https://apiv3.icount.co.il/new_api_docs/welcome.md)):

1. **API token (recommended)**: create it on the API tokens page in iCount's automation settings and send `Authorization: Bearer {token}`. No expiry until revoked; same permissions as the user it belongs to, so use a limited user.
2. Session: `auth/login` with `cid`, `user`, `pass` returns `sid`; it expires after **20 minutes** without requests.
3. `cid`, `user`, `pass` in every body (scripts only).

Store `ICOUNT_API_TOKEN` as a secret on your own endpoint, never in the agent.

## Base URL

`https://api.icount.co.il/api/v3.php/{module}/{method}` — always `POST` with a JSON body.

Every response has `status`. On `false`, read `reason` and `error_description`:

```json
{ "status": false, "reason": "auth_required", "error_description": "Auth required" }
```

## Key Methods

### Find a client or lead by phone
`client/get_list`

```json
{ "mobile": "0500000000", "include_leads": true, "detail_level": 2, "list_type": "array" }
```

Returns `clients_count` and `clients`. Filters also include `phone`, `email`, `client_name`, `vat_id`.

### Add a lead
`crm_lead/add` — **`client_name` and `email` are required.**

```json
{ "client_name": "דנה כהן", "email": "dana@example.com", "mobile": "0500000000", "notes": "מעוניינת בשירות חודשי" }
```

The response field for the new ID is spelled `clent_id` in the API.

### Create or update a client
`client/create_or_update` (lookup order: `client_id`, `custom_client_id`, `vat_id`, `email`, `client_name`).

### Create a document
`doc/create`

```json
{
  "doctype": "offer",
  "client_name": "דנה כהן",
  "email": "dana@example.com",
  "items": [ { "description": "שירות חודשי", "unitprice": 500, "quantity": 1 } ],
  "sanity_string": "a1b2c3d4e5f647890abc",
  "doc_lang": "he",
  "send_email": true
}
```

Returns `doctype`, `docnum`, `client_id`, `doc_url`, `doc_copy_url`.

- `doctype`: `invoice`, `receipt`, `invrec`, `refund`, `deal`, `offer`, `order`, `trec`, `delcert`. The list varies by company type: call `doc/types`.
- `items[].unitprice` is **before VAT**; use `unitprice_incvat` for a VAT-inclusive price.
- `receipt`, `invrec` and donation receipts need at least one payment (`cash`, `banktransfer`, `cc`, `cheques`, …), each with a `sum`.
- `sanity_string` (max **30** characters): a second document with the same value is refused. A call ID is longer, so shorten it.
- If the client does not exist it is created, and then `client_name` is required.

### Text or email a document
`doc/sms` — `doctype`, `docnum`, and `sms_to` (local `05…` or international) or `sms_to_client`. The reference marks it `requires: sms`, so check SMS is enabled on the account.
`doc/email` — `doctype`, `docnum`, `email_to` or `email_to_client`.

### PayNow link for an open document
`doc/get_paynow_link` — `doctype`, `docnum`, optional `shortlink`, `max_clicks` (default 30), `expire_days` (default 30; both apply to the short link). Only invoice and deal documents support PayNow (`enable_paynow` on `doc/create`); paid, closed and cancelled documents are refused.

### Pay-page sale link
`paypage/generate_sale` — `paypage_id` plus `sum` and `description` (or `items`). Returns `sale_url`, which **expires after 2 hours**.

## Using it from a Yappr agent

1. Run an endpoint (your server, Make, n8n or Zapier) that holds the token.
2. During the call: add it as a webhook tool. The request carries your inputs plus the call under `call` (`call.caller_number`). A mid-call request is sent once; dedupe on `call.call_id`.
3. After the call: add an `analysis.ready` follow-up and read `call.analysis.extracted_data` and `call.disposition.label`.

```typescript
import { ICountClient, ICountError } from "../_shared/integrations/icount.ts";

const icount = new ICountClient(Deno.env.get("ICOUNT_API_TOKEN")!);

Deno.serve(async (req) => {
  const { call } = await req.json();
  const data = call?.analysis?.extracted_data ?? {};
  if (!data.email) return new Response("no email, cannot create");

  const doc = await icount.createDoc({
    doctype: "offer",
    client_name: data.name,
    email: data.email,
    items: [{ description: data.item, unitprice: Number(data.price), quantity: 1 }],
    // Same call, same document: the ID without dashes, cut to 30 characters
    sanity_string: String(call.call_id).replaceAll("-", "").slice(0, 30),
    send_email: true,
  }).catch((e) => {
    // A repeated delivery: this call already has its document.
    if (e instanceof ICountError && e.reason === "doc_exists_based_on_sanity_string") return null;
    throw e;
  });
  if (!doc) return new Response("already issued");
  return Response.json({ docnum: doc.docnum, url: doc.doc_url });
});
```

## Gotchas

- No email, no lead: have the agent ask for it and spell it back.
- A repeated `sanity_string` returns an error (`doc_exists_based_on_sanity_string`); treat it as already done.
- PayNow does not exist for offers.
- Create pay-page sale links only when the customer is ready to pay.
