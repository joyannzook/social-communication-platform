# Activepieces integration contract — website communication

## Website inbound (SM-00C)

Endpoint: `POST /functions/v1/website-inbound`

Authentication: Supabase user JWT in the Bearer header. The Edge Function verifies the JWT with Supabase Auth. The browser must not supply requester IDs, internal request IDs, external request IDs or route IDs.

Request body:

```json
{
  "conversation_id": "<conversation UUID>",
  "client_request_id": "<stable client-generated UUID>",
  "message": { "text": "Please process this request.", "format": "text" }
}
```

The client must persist and reuse the same `client_request_id` when retrying the same submission. Reusing the key with different text or conversation returns HTTP 409.

The response is HTTP 202 after the database transaction commits. It means the message and durable handoff have been stored; it does not mean SM-00C or downstream automation has accepted or completed the request.

## Durable normalized handoff

The database creates the request, route, message and handoff atomically. The dispatcher sends this stored envelope to the configured SM-00C webhook:

```json
{
  "schema_version": "1.1.0",
  "event_type": "USER_MESSAGE",
  "request_id": "<external_request_id>",
  "external_request_id": "<same external_request_id>",
  "internal_request_id": "<Supabase request UUID>",
  "client_request_id": "<client UUID>",
  "origin": {
    "channel": "website",
    "receiver_flow": "SM-00C",
    "requester_id": "<verified Auth user UUID>",
    "conversation_id": "<conversation UUID>",
    "provider_message_id": "web:<requester UUID>:<client UUID>",
    "route_id": "<canonical communication route UUID>"
  },
  "message": { "text": "...", "format": "text" },
  "message_id": "<persisted website message UUID>",
  "received_at": "<UTC ISO-8601 timestamp>"
}
```

Compatibility rule: `request_id` remains the stable external identifier expected by the existing event-ingestion contract. `internal_request_id` is the Supabase UUID. SM-00C must preserve the external ID and provider message ID, and acknowledge duplicate handoffs idempotently.

## Independent inbound dispatcher

Endpoint: `POST /functions/v1/website-inbound-dispatch`

- Called by a scheduled Activepieces dispatcher flow; do not call it from a browser.
- Requires `X-Dispatch-Secret`, validated against `SM_00C_DISPATCH_SECRET`.
- Optional body: `{"limit":10}` (1–25).
- Claims rows through `sm_website_claim_inbound_handoff`, sends each stored payload to `SM_00C_WEBHOOK_URL` with `X-Webhook-Secret: SM_00C_WEBHOOK_SECRET`, then records acceptance/retry through `sm_website_finish_inbound_handoff`.
- Delivery is at-least-once. SM-00C must deduplicate by stable external request/provider identifiers.
- A 2xx response from SM-00C means accepted by the gateway only.
- Failed attempts use database backoff; expired claims are recoverable. No new request or route is created on retry.

Suggested Activepieces schedule: one lightweight tick every minute, limit 10. The flow should call the dispatcher only and record counts; it must not independently create or mutate request/route rows.

## Website outbound (SM-00C-OUT)

Endpoint: `POST /functions/v1/website-outbound`

Authentication: `X-Outbound-Secret: SM_00C_OUTBOUND_SECRET`. The flow sends only:

```json
{ "outbound_id": "<claimed sm_outbound_queue UUID>" }
```

The function loads the queue row itself and requires:
- `channel = website`;
- queue row is currently claimed/sending and its claim has not expired;
- the canonical route is active, website-originated and tied to the same request;
- the website request has the same requester, conversation and route as that canonical route.

Accepted `message_payload` shape is either `{"text":"...","format":"text"}` or `{"message":{"text":"...","format":"text"}}`. Optional `status` values are limited to `completed`, `failed`, and `awaiting_clarification`. The function inserts an inbox message idempotently using the unique `messages.outbound_id` constraint and writes an idempotent notification for impactful status changes. The Activepieces flow remains responsible for finishing the claimed outbound queue item through the existing outbound lifecycle.

The outbound queue and route registry remain the existing shared tables; no parallel queue or registry is introduced.

## Operational boundary

This branch contains source/configuration only. It does not deploy Edge Functions, set production secrets, create or activate Activepieces flows, merge branches, or deploy Render.
