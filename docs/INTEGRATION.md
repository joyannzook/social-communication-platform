# Activepieces integration contract — website inbound

## Website submission

Endpoint: `POST /functions/v1/website-inbound`

Authentication: Supabase user JWT in the Bearer header. The Edge Function verifies the JWT with Supabase Auth. The browser must not supply requester IDs, internal request IDs, external request IDs or route IDs.

Request body:

```json
{
  "conversation_id": "<conversation UUID>",
  "client_request_id": "<stable client-generated UUID>",
  "message": {
    "text": "Please process this request.",
    "format": "text"
  }
}
```

The client must persist and reuse the same `client_request_id` when retrying the same submission. Reusing the key with different text returns HTTP 409.

## Durable normalized handoff to SM-00C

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
    "requester_id": "<verified auth user UUID>",
    "conversation_id": "<conversation UUID>",
    "provider_message_id": "web:<requester UUID>:<client UUID>",
    "route_id": "<canonical communication route UUID>"
  },
  "message": { "text": "...", "format": "text" },
  "message_id": "<persisted website message UUID>",
  "received_at": "<UTC ISO-8601 timestamp>"
}
```

Compatibility rule: `request_id` remains the stable external identifier expected by the existing event-ingestion contract. `internal_request_id` is the Supabase UUID. SM-00C must preserve the external ID and provider message ID, and must acknowledge duplicate handoffs idempotently.

## Handoff semantics

- Website intake commits the message, shared request, canonical route and handoff row atomically.
- The Edge Function may attempt immediate delivery after commit.
- If the webhook is unavailable or not configured, the handoff remains queued.
- Failed attempts are requeued with backoff; expired claims are recoverable.
- Delivery is at-least-once. SM-00C must deduplicate on the stable external request/provider identifiers.
- HTTP 2xx means SM-00C accepted the handoff. It does not mean the automation request completed.
- A scheduled dispatcher is still required to drain queued retries when no new website submissions arrive; that is a later adapter/flow work package.

## Outbound and clarification

The existing `website-outbound` source is not certified for the approved request-specific route contract and must not be deployed or activated in its current form. SM-00C-OUT, exact outbound route validation, outbound message idempotency and website clarification handling remain subsequent implementation stages.

## Operational boundary

No production migration, Edge Function deployment, Activepieces flow creation/activation, Render deployment or social-media action is performed by this branch change.
