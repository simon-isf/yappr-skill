# Green Invoice / morning (חשבונית ירוקה)

> **Use in Yappr context**: During a call, look a client up by name or email. After the call (a follow-up on `analysis.ready`), add the client and issue a quote, receipt or tax invoice/receipt, or create a payment form. Checked against the [morning API reference](https://developers.morning.co/api) and help centre on 29 November 2026.

## Requirements

- API keys need the **Best plan or higher** ([help centre](https://www.greeninvoice.co.il/help-center/generating-api-key/)).
- Create the key in the app under **אזור אישי > כלים למפתחים > מפתחות API** (developer tools > API keys). The secret is shown once.
- A **sandbox** is separate, with its own hosts and keys. Register there, set up a fictitious business and buy a fictitious Best plan to create keys.

Store `MORNING_CLIENT_ID` and `MORNING_CLIENT_SECRET` as secrets on your own endpoint, never in the agent.

## Authentication

OAuth 2.0 client credentials. The token endpoint is on a **different host** from the rest of the API.

| | Production | Sandbox |
|---|---|---|
| Token | `https://api.morning.co/idp/v1/oauth/token` | `https://api.sandbox.morning.dev/idp/v1/oauth/token` |
| API base | `https://api.greeninvoice.co.il/api/v1` | `https://sandbox.d.greeninvoice.co.il/api/v1` |

```http
POST https://api.morning.co/idp/v1/oauth/token
Content-Type: application/json

{ "grant_type": "client_credentials", "client_id": "…", "client_secret": "…" }
```

```json
{ "accessToken": "eyJ…", "tokenType": "Bearer", "expiresAt": 1795952000 }
```

The token lasts **1 hour**. Send it as `Authorization: Bearer {accessToken}`. A `401` means request a new one.

## Key Endpoints

### Search clients
`POST /clients/search`

Filters: `name`, `email`, `contactPerson`, `active`, `labels`, `page`, `pageSize` (default 25). **There is no phone filter.** Result items do include `phone` and `mobile`.

```json
{ "email": "dana@example.com", "pageSize": 10 }
```

### Add client
`POST /clients` (only `name` is required)

```json
{ "name": "דנה כהן", "emails": ["dana@example.com"], "mobile": "050-0000000", "send": true }
```

`send: true` emails documents to the client's addresses when they are assigned to a document.

### Add document
`POST /documents`

Required: `type`, `lang` (`he` | `en`), `currency`, `vatType`, `income`.

```json
{
  "type": 10,
  "lang": "he",
  "currency": "ILS",
  "vatType": 0,
  "client": { "id": "CLIENT_ID" },
  "income": [
    { "description": "צביעת שני חדרים", "quantity": 1, "price": 1200, "currency": "ILS", "vatType": 1 }
  ]
}
```

Response `201`: `{ "id", "number", "type", "lang", "url": { "origin", "he", "en" } }`.

**Document type codes**

| Code | Hebrew | Code | Hebrew |
|---|---|---|---|
| 10 | הצעת מחיר | 305 | חשבונית מס |
| 20 | חשבון / אישור תשלום | 320 | חשבונית מס / קבלה |
| 100 | הזמנה | 330 | חשבונית זיכוי |
| 200 | תעודת משלוח | 400 | קבלה |
| 210 | תעודת החזרה | 405 | קבלה על תרומה |
| 300 | חשבון עסקה | 600 / 610 | קבלת / משיכת פיקדון |

- Receipts and tax invoice/receipts (`400`, `320`) need at least one `payment` row (`date`, `type`, `price`, `currency`; payment types: 1 cash, 2 cheque, 3 card, 4 bank transfer, 10 payment app).
- Document `vatType`: 0 default for the business, 1 exempt, 2 mixed. Row `vatType`: 0 default, 1 VAT included in `price`, 2 exempt.

### Search documents and get links
`POST /documents/search` with `clientId`, `type[]`, `fromDate`, `toDate`.
`GET /documents/{id}/download/links` returns `{ "he", "en", "origin" }`.

There is no separate "send document" endpoint: email goes out when the document is created, to the `client.emails` in the request or to a saved client whose `send` setting is on.

### Payment form (pay first, document follows)
`POST /payments/form`

Required: `description`, `type` (only `320`, `400`, `405` or `600`), `amount`, `currency`, `vatType`, `lang`, `client`. Optional: `maxPayments`, `pluginId`, `group` (100 card, 110 PayPal, 120 Bit, 150 Google Pay, 160 Apple Pay), `income`, `successUrl`, `failureUrl`, `notifyUrl`, `custom`.

```json
{ "success": true, "errorCode": 0, "url": "https://…" }
```

The business needs a payment plugin. Once the customer pays, the document is created automatically. Present the `url` to the customer (redirect, iframe or a message you send); per the reference, payment and document links also go to the request's `client.emails`.

## Webhooks from morning

Configured in the morning interface (developer tools > webhooks), not by API. Events include `document/created`, `payment/received`, `client/created`. With a secret set, each delivery has `x-webhook-signature`: hex HMAC-SHA256 of the raw body. After 15 failed deliveries the webhook is deactivated.

## Using it from a Yappr agent

1. Run an endpoint (your server, Make, n8n or Zapier) that holds the credentials.
2. During the call: add it as a webhook tool. The request carries your inputs plus the call under `call`. A mid-call request is sent once; dedupe on `call.call_id`.
3. After the call: add an `analysis.ready` follow-up. Read `call.analysis.extracted_data` and `call.disposition.label`.

```typescript
// Deno endpoint for an analysis.ready follow-up
import { GreenInvoiceClient } from "../_shared/integrations/green-invoice.ts";

const morning = new GreenInvoiceClient(
  Deno.env.get("MORNING_CLIENT_ID")!,
  Deno.env.get("MORNING_CLIENT_SECRET")!,
);

Deno.serve(async (req) => {
  // A retried delivery keeps the same id: skip what you already handled.
  const deliveryId = req.headers.get("x-webhook-delivery-id");
  if (deliveryId && await alreadyHandled(deliveryId)) return new Response("ok");

  const { call } = await req.json();
  const data = call?.analysis?.extracted_data ?? {};
  if (!data.email || !data.amount) return new Response("nothing to issue");

  const found = await morning.searchClients({ email: data.email });
  const clientId = found.items[0]?.id ??
    (await morning.createClient({
      name: data.name,
      emails: [data.email],
      // Outbound: the customer is the number you called, not the caller.
      mobile: call.call_direction === "outbound" ? call.callee_number : call.caller_number,
    })).id;

  const doc = await morning.createDocument({
    type: 10,
    lang: "he",
    currency: "ILS",
    vatType: 0,
    client: { id: clientId },
    income: [{ description: data.item, quantity: 1, price: Number(data.amount), currency: "ILS", vatType: 1 }],
  });

  if (deliveryId) await markHandled(deliveryId);
  return Response.json({ documentId: doc.id, number: doc.number });
});

declare function alreadyHandled(id: string): Promise<boolean>; // your store
declare function markHandled(id: string): Promise<void>;
```

## Gotchas

- A resent webhook creates a second document unless your endpoint ignores repeats.
- No phone search: keep your own phone-to-client-ID table, or match by email.
- Cache the token until `expiresAt`; do not request one per call.
- Errors arrive in Hebrew with a numeric `errorCode` (for example `1010`: an identical request already exists; `2600`: no active clearing terminal).
