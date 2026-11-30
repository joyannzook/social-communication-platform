# Website communication integration contract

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

The client must persist and reuse the same `client_request_id` when retrying the same submission. Reusing the key with different text or a different conversation returns HTTP 409.

HTTP 202 means the message, shared request, canonical route and durable handoff were committed. It does not mean SM-00C or downstream automation has accepted or completed the request.

## Inbound handoff dispatcher

Claim endpoint: `POST /functions/v1/website-inbound-dispatch`

- Supabase gateway JWT verification is enabled; the handler additionally requires a `service_role` JWT.
- The Activepieces scheduled worker calls this endpoint with `{"limit":10}`.
- It claims rows through `sm_website_claim_inbound_handoff` and returns `worker` plus a `handoffs[]` list.
- Activepieces loops over the batch and POSTs `{handoff_id, worker, handoff_payload}` to the existing SM-00C Catch Webhook URL.
- SM-00C independently verifies the current lease and exact stored payload against Supabase before processing.
- On gateway 2xx, Activepieces calls `sm_website_finish_inbound_handoff` with `p_accepted=true`; on error it calls the same RPC with `p_accepted=false` and error metadata.
- Delivery is at-least-once; stable external request/provider identifiers must be preserved by SM-00C. A 2xx means gateway acceptance only.

## Clarification reply enqueue

Endpoint: `POST /functions/v1/website-enqueue-outbound`

- Called by SM-00C after it verifies the exact claimed handoff and determines that clarification or a failure response is needed.
- Requires the service_role JWT from the trusted Activepieces Supabase connection.
- Input: `handoff_id`, `worker`, `message_text`, and a status of `awaiting_clarification` or `failed`.
- It checks the live claim lease, canonical website route and matching website request before inserting an idempotent row into the existing `sm_outbound_queue`.
- It does not create a second queue or accept browser-supplied route/owner IDs.

## Website outbound (SM-00C-OUT)

Claim endpoint: `POST /functions/v1/website-outbound-dispatch`

- Supabase gateway JWT verification is enabled; the handler additionally requires a `service_role` JWT.
- The Activepieces scheduled worker calls it with `{"limit":10}`.
- It claims only website-channel rows from the existing `sm_outbound_queue` via `sm_website_claim_outbound`, returning `worker` and `items[]`.

Per-item endpoint: `POST /functions/v1/website-outbound`

- Called by Activepieces with `{"outbound_id":"<UUID>","worker":"<claim worker>" }`.
- Requires a service_role JWT and verifies the queue claim, lease, canonical active/closed website route, matching request and owner/conversation relationship.
- Accepted payload is `{"text":"...","format":"text"}` or `{"message":{"text":"...","format":"text"}}`; optional status values are `completed`, `failed`, and `awaiting_clarification`.
- Inbox messages are idempotent on the unique `messages.outbound_id` constraint. Status notifications are idempotent by requester and outbound ID.
- Activepieces calls `sm_finish_outbound` with `sent` after successful inbox persistence or `failed` after an error, allowing the existing exponential retry/dead-letter lifecycle to run.

## Trust and deployment boundary

All privileged endpoints use the existing Supabase service_role connection from the dedicated Activepieces project. No service key belongs in browser code or the public repository. The public website inbound endpoint derives its owner from a verified user JWT.

The three scheduled/entry flows remain separate from the shared request ledger, canonical route registry and outbound queue. Activepieces is responsible for per-item delivery and settlement. A mock test, empty-queue test or HTTP 202 alone is not an end-to-end pass.
