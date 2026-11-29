# Grow (formerly Meshulam, משולם)

> **Use in Yappr context**: During a call, create a Grow payment link for the agreed amount; Grow can send it by SMS or email, and the caller pays on Grow's page (card, Bit and more). The agent never takes card numbers. Checked against [developers.grow.business](https://developers.grow.business/reference/create-payment-link) on 29 November 2026.

## Access and authentication

- Ask Grow for API permission. Each business gets a `userId` and a `pageCode` per payment method; platforms serving many businesses also send their `apiKey`.
- Sandbox and production have separate identifiers. **Production identifiers are issued after Grow reviews your integration** (several business days; support@grow.business).
- Requests must come from a **server**; browser calls are blocked. **No special characters** in any parameter.
- Send an **`x-api-key` header** with your requests ([error list](https://developers.grow.business/reference/errors): `403` when it is missing). Grow publishes the production value on [Transition to Production](https://developers.grow.business/reference/live-environment); ask Grow for the sandbox one.

Store `GROW_USER_ID`, `GROW_PAGE_CODE`, `GROW_X_API_KEY` (and `GROW_API_KEY` for platforms) as secrets on your own endpoint.

## Base URLs

| | Host |
|---|---|
| Sandbox | `https://sandbox.meshulam.co.il` (the CreatePaymentLink reference also lists `sandboxapi.grow.link`) |
| Production | `https://secure.meshulam.co.il` |

Paths live under `/api/light/server/`. Requests are `multipart/form-data`. Responses: `{ "status": 1 | 0, "err": "" | { "id", "message" }, "data": … }`.

## Key Endpoints

### Create a payment link
`POST /api/light/server/1.1/CreatePaymentLink`

| Field | Required | Notes |
|---|---|---|
| `userId`, `pageCode` | yes | |
| `title` | yes | Internal name of the page |
| `paymentLinkType` | yes | `2` = link closes after one payment |
| `isActive` | yes | `1` |
| `paymentTypes[0][type]` | yes | `payments` |
| `paymentTypes[0][payments][paymentsPaymentNum]` | one of these two | fixed number of payments, 1–12 |
| `paymentTypes[0][payments][paymentsMaxPaymentNum]` | one of these two | payer chooses, 2–12 |
| `pageFieldSettings[fullName][value]` | yes | at least two names |
| `pageFieldSettings[phone][value]` | yes | Israeli mobile, `05XXXXXXXX` |
| `products[data][0][name]`, `[price]`, `[vatType]` | yes | `vatType` 1 regular VAT, 3 exempt business |
| `sendingMode`, `messageText` | no | `1` SMS, `2` email; text required when sending |
| `pageFieldSettings[email][value]` | no | |
| `transactionType[n]` | no | 1 card, 6 Bit, 13 Apple Pay, 14 Google Pay, 15 bank transfer, 5 PayBox |
| `notifyUrl`, `successUrl`, `cField1`… `cField9` | no | |

### Server callback
Grow posts the completed payment to `notifyUrl`: `status`, `data.transactionId`, `data.transactionToken`, `data.asmachta`, `data.sum`, `data.fullName`, `data.payerPhone`, `data.paymentLinkProcessId`, `data.paymentLinkProcessToken`, …
Return HTTP 200, then call ApproveTransaction. Allow Grow's [server IPs](https://developers.grow.business/reference/ip-address) if a firewall protects the address. Never show `processId` or `processToken` to the payer.

### Approve transaction
`POST /api/light/server/1.0/approveTransaction` (form data): `pageCode` plus the fields from the callback (`transactionId`, `transactionToken`, `transactionTypeId`, `paymentType`, `sum`, `asmachta`, payer fields, card fields, `processId`, `processToken`, payment-link ids).
It only acknowledges: the charge happens either way. Without it Grow resends the update up to 5 more times. Do not send it for J4/J5 or token charges.

### Payment link info
`POST /api/light/server/1.0/getPaymentLinkInfo` — `pageCode`, `paymentLinkProcessId`, `paymentLinkProcessToken`.

## Errors worth handling

| Code | Meaning |
|---|---|
| 54 | Missing required field |
| 271 | Amount too high for Bit (above ₪3,600) |
| 300 | Business not allowed to use the API |
| 403 | `x-api-key` header missing |
| 701 | Bad `userId` / `pageCode` |
| 717 | Name or phone missing or invalid |

## Using it from a Yappr agent

Add your endpoint as a webhook tool with `name` and `amount` as inputs. The request carries the call under `call`; convert the customer's `+972…` number to `05…`. On an inbound call that is `call.caller_number`, on an outbound call `call.callee_number`.

```typescript
import { GrowClient, toLocalMobile } from "../_shared/integrations/meshulam.ts";

// Sandbox by default: pass "https://secure.meshulam.co.il" as the second argument for production.
const grow = new GrowClient({
  userId: Deno.env.get("GROW_USER_ID")!,
  pageCode: Deno.env.get("GROW_PAGE_CODE")!,
  xApiKey: Deno.env.get("GROW_X_API_KEY")!,
});

Deno.serve(async (req) => {
  const { name, amount, call } = await req.json();
  const customer = call.call_direction === "outbound" ? call.callee_number : call.caller_number;

  await grow.createPaymentLink({
    title: "תשלום מקדמה",
    fullName: name,
    phone: toLocalMobile(customer),
    productName: "מקדמה",
    price: Number(amount),
    sendBy: "sms",
    messageText: "הלינק לתשלום מצורף",
    customField: call.call_id?.replaceAll("-", ""), // no special characters
  });
  return Response.json({ sent: true });
});
```

## Gotchas

- A caller with a foreign or landline number cannot receive a link.
- Names need two words: have the agent ask for first and last name.
- Handle repeated callbacks idempotently (dedupe on `transactionId`).
