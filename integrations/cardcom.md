# Cardcom (קארדקום)

> **Use in Yappr context**: During a call, create a hosted payment page for the agreed amount and send its link to the caller; afterwards confirm the result. The agent never takes card numbers. Checked against the [Cardcom API v11 reference](https://secure.cardcom.solutions/Api/v11/Docs) ([OpenAPI](https://secure.cardcom.solutions/swagger/v11/swagger.json)) on 29 November 2026.

## Authentication

No token step. Each JSON body carries:

- `TerminalNumber` (integer) and `ApiName` — on every payment request.
- `ApiPassword` — for creating standalone documents and for refunds.

Store `CARDCOM_TERMINAL_NUMBER`, `CARDCOM_API_NAME` and (if needed) `CARDCOM_API_PASSWORD` as secrets on your own endpoint, never in the agent.

## Base URL

`https://secure.cardcom.solutions/api/v11`

`ResponseCode: 0` means success. Anything else carries a `Description`.

## Key Endpoints

### Create a payment page
`POST /LowProfile/Create`

Required: `TerminalNumber`, `ApiName`, `Amount`, `SuccessRedirectUrl`, `FailedRedirectUrl`, `WebHookUrl`.

```json
{
  "TerminalNumber": 1000,
  "ApiName": "YOUR_API_NAME",
  "Amount": 150,
  "ISOCoinId": 1,
  "Language": "he",
  "ReturnValue": "call-id-or-order-id",
  "SuccessRedirectUrl": "https://example.com/paid",
  "FailedRedirectUrl": "https://example.com/failed",
  "WebHookUrl": "https://example.com/cardcom-webhook",
  "AdvancedDefinition": { "MaxNumOfPayments": 3 },
  "Document": {
    "Name": "דנה כהן",
    "Email": "dana@example.com",
    "IsSendByEmail": true,
    "Products": [ { "Description": "מקדמה", "UnitCost": 150, "Quantity": 1 } ]
  }
}
```

Response: `ResponseCode`, `Description`, `LowProfileId`, `Url`, `UrlToBit`, `UrlToPayPal`.

- `Operation` defaults to `ChargeOnly` (others: `ChargeAndCreateToken`, `CreateTokenOnly`, `SuspendedDeal`, `Do3DSAndSubmit`).
- `Language`: `he`, `en`, `ru`, `sp`. `ISOCoinId`: 1 = ILS, 2 = USD.
- Installments appear only if `AdvancedDefinition.MaxNumOfPayments` is above 1.
- `Document` is optional; its type follows your admin settings unless `DocumentTypeToCreate` is set (`TaxInvoiceAndReceipt`, `Receipt`, `Quote`, …).
- The page request **does not send anything** to the customer. Deliver `Url` yourself (WhatsApp, email, SMS).

### Get the page result
`POST /LowProfile/GetLpResult`

```json
{ "TerminalNumber": 1000, "ApiName": "YOUR_API_NAME", "LowProfileId": "…" }
```

Returns `ResponseCode`, `TranzactionId`, `ReturnValue`, `TranzactionInfo`, `DocumentInfo` (`DocumentType`, `DocumentNumber`, `DocumentUrl`) and, for token operations, `TokenInfo` (`Token`, `TokenExDate`).

When your `WebHookUrl` is called, confirm with this method before marking anything paid.

### Charge a saved token
`POST /Transactions/Transaction`

Required: `TerminalNumber`, `ApiName`, `Amount`. Add `Token` (and `CardExpirationMMYY`), plus `ExternalUniqTranId`: sending the same value again is refused with error **608**. Query a charge with `POST /Transactions/GetTransactionByExternalUniqTran`.

### Standalone document
`POST /Documents/CreateDocument` — requires `ApiName`, **`ApiPassword`** and `Document` (with `Name` and `DocumentTypeToCreate`). Returns `DocumentNumber`, `DocumentUrl`.

## Using it from a Yappr agent

1. Run an endpoint (your server, Make, n8n or Zapier) that holds the credentials.
2. During the call: add it as a webhook tool with the amount and customer details as inputs. The request also carries the call under `call`; use `call.call_id` as `ReturnValue`. A mid-call request is sent once.
3. Return a short answer the agent can say, then send the link from your endpoint.

```typescript
import { CardcomClient } from "../_shared/integrations/cardcom.ts";

const cardcom = new CardcomClient(
  Number(Deno.env.get("CARDCOM_TERMINAL_NUMBER")),
  Deno.env.get("CARDCOM_API_NAME")!,
);

Deno.serve(async (req) => {
  const { amount, name, call } = await req.json();
  const page = await cardcom.createPaymentPage({
    Amount: Number(amount),
    ISOCoinId: 1,
    Language: "he",
    ReturnValue: call?.call_id ?? undefined,
    SuccessRedirectUrl: Deno.env.get("PAY_SUCCESS_URL")!,
    FailedRedirectUrl: Deno.env.get("PAY_FAILED_URL")!,
    WebHookUrl: Deno.env.get("CARDCOM_WEBHOOK_URL")!,
    Document: { Name: name, Products: [{ Description: "תשלום", UnitCost: Number(amount) }] },
  });
  // On an outbound call the customer is the number you called.
  const customer = call?.call_direction === "outbound" ? call?.callee_number : call?.caller_number;
  await sendLinkToCustomer(customer, page.Url); // your messaging step
  return Response.json({ sent: true });
});

declare function sendLinkToCustomer(phone: string | undefined, url: string): Promise<void>;
```

## Gotchas

- Check `ResponseCode`, not only the HTTP status.
- Save `LowProfileId` with your order.
- Standalone documents fail without the API password.
- Never ask the caller to read card details to the agent.
