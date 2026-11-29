# Supabase

> **Use in Yappr context**: Keep your own call queue and call outcomes in **your own** Supabase project: an edge function places calls with the Yappr API, and another receives the agent's After follow-ups and stores them. Yappr's database is not accessible to customers — read agents, calls, leads and dispositions through the Yappr API (`../yappr-api.md`).

## Authentication

**From edge functions (inside Supabase):**
```typescript
import { createClient } from "npm:@supabase/supabase-js@2";

// Use service role for admin operations (no RLS)
const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
);

// Use anon key with user JWT for user-scoped operations
const userClient = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_ANON_KEY")!,
  { global: { headers: { Authorization: req.headers.get("Authorization")! } } }
);
```

**From external systems (HTTP):**
```
Authorization: Bearer {service_role_key}
apikey: {service_role_key}
Content-Type: application/json
```

## Base URL

```
https://<YOUR_SUPABASE_PROJECT>.supabase.co
```

REST API: `/rest/v1/{table}`
Edge Functions: `/functions/v1/{function_name}`
RPC: `/rest/v1/rpc/{function_name}`

## Key Patterns

The examples use the tables from `../templates/migrations/001_call_queue.sql` (`call_queue`, `call_outcomes`, `do_not_call`).

### Query Table
**GET /rest/v1/call_outcomes?select=*&order=attempted_at.desc&limit=20**

**Response:**
```json
[
  {
    "id": "uuid",
    "call_queue_id": "uuid",
    "yappr_call_id": "uuid",
    "phone_number": "+972501234567",
    "agent_id": "uuid",
    "disposition": "Appointment Set",
    "summary": "Customer interested in Business plan...",
    "duration_seconds": 180,
    "attempted_at": "2026-04-11T10:00:00Z"
  }
]
```

Common filter operators:
- `eq.value` — equals
- `neq.value` — not equals
- `gt.value`, `lt.value` — greater/less than
- `gte.value`, `lte.value` — greater/less than or equal
- `like.%value%` — LIKE match
- `is.null` — is null
- `in.(val1,val2)` — in list

---

### Insert Row
**POST /rest/v1/call_queue**

```json
{
  "phone_number": "+972501234567",
  "lead_name": "Dana Cohen",
  "agent_id": "your-agent-uuid",
  "from_number": "+972521234567"
}
```

**Headers for insert and upsert:**
```
Prefer: return=representation    // Return inserted row
Prefer: resolution=merge-duplicates  // Upsert behavior
```

---

### Update Row
**PATCH /rest/v1/call_queue?id=eq.{row_id}**

```json
{
  "status": "completed",
  "disposition": "Appointment Set"
}
```

**Response (with `Prefer: return=representation`):**
Updated row object.

---

### Call RPC (Stored Procedure)
**POST /rest/v1/rpc/{your_function}**

The body is the function's named arguments:

```json
{
  "p_phone_number": "+972501234567"
}
```

---

### Using SDK in Edge Function (preferred)
```typescript
import { createClient } from "npm:@supabase/supabase-js@2";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
);

// Query
const { data: pending, error } = await supabase
  .from("call_queue")
  .select("id, phone_number, attempts")
  .eq("status", "pending")
  .order("next_attempt_at", { ascending: true })
  .limit(10);

// Insert
const { data: row, error: insertError } = await supabase
  .from("call_queue")
  .insert({ phone_number: phone, agent_id: agentId, from_number: fromNumber })
  .select()
  .single();

// Update
const { error: updateError } = await supabase
  .from("call_queue")
  .update({ status: "completed", disposition })
  .eq("id", rowId);

// Upsert
const { error: upsertError } = await supabase
  .from("do_not_call")
  .upsert({ phone_number: phone, reason: "Not Interested" }, { onConflict: "phone_number" });
```

---

### Place a Call from an Edge Function
**POST https://api.goyappr.com/calls**

```typescript
const res = await fetch(
  "https://api.goyappr.com/calls",
  {
    method: "POST",
    headers: {
      Authorization: `Bearer ${YAPPR_API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `queue-${rowId}-${attempt}`, // new key per attempt, same key on a resend
    },
    body: JSON.stringify({
      agent_id: agentId,
      to: phone,        // an Israeli (+972) number
      from: fromNumber, // a number on the Yappr account
      metadata: { call_queue_id: rowId },
    }),
  }
).then(r => r.json());
// 202: res.request_id — follow it with GET /call-requests/{id}
```

---

### Realtime Subscription (from browser/Node)

The template tables have row level security on and no policy, so a client holding the anon key or a user's token
receives nothing until you add a `select` policy for it. Also add the table to the `supabase_realtime` publication.
For example, for signed-in users of your own app (everyone it matches can read every row):

```sql
create policy "signed-in users read call outcomes" on call_outcomes
  for select to authenticated using (true);
alter publication supabase_realtime add table call_outcomes;
```

```typescript
const channel = supabase
  .channel("call-outcomes")
  .on("postgres_changes", {
    event: "INSERT",
    schema: "public",
    table: "call_outcomes",
  }, (payload) => {
    console.log("Call finished:", payload.new);
  })
  .subscribe();
```

## Common Patterns

### Store call outcome from a follow-up
```typescript
// In an edge function receiving the agent's analysis.ready follow-up (body = { call })
const { call } = await req.json();

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
);

await supabase
  .from("call_outcomes")
  .insert({
    call_queue_id: call.call_metadata?.call_queue_id ?? null,
    yappr_call_id: call.call_id,
    // the other party: the number you called, or the number that called you
    phone_number: call.call_direction === "outbound" ? call.callee_number : call.caller_number,
    agent_id: call.agent_id,
    disposition: call.disposition?.label ?? null,
    summary: call.analysis?.summary ?? null,
    duration_seconds: call.duration_seconds ?? null,
  });
```

## Gotchas & Rate Limits

- **RLS (Row Level Security)**: Service role key bypasses RLS. Anon key respects RLS. Use service role in edge functions, never expose it client-side. Enable RLS on every table you create: without it, anyone with the anon key can read it.
- **Column names are snake_case**: Supabase tables use snake_case. The JS SDK returns them as snake_case too.
- **`Prefer: return=representation`**: Without this header, POST/PATCH returns empty body. Add to get the created/updated row back.
- **Rate limits**: Supabase free plan: 500MB DB, 1M edge function invocations/month. Pro: 8GB, 2M invocations. API requests: no hard limit but subject to connection pooling (max 60 direct connections on Pro).
- **JSONB columns**: Store arbitrary metadata in `jsonb` columns. Filter with: `?metadata->>key=eq.value` or via SDK: `.eq("metadata->>key", value)`.
- **Migration files**: All schema changes in `/supabase/migrations/*.sql`. Never modify production schema via Dashboard SQL editor.
