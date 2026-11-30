# Website communication integration contract

## Inbound browser intake

Endpoint: `POST /functions/v1/website-inbound`

Authentication: Supabase user JWT in the Bearer header. The handler verifies the token with Supabase Auth. The browser must not send requester IDs, internal request IDs, external request IDs or route IDs.

Request body:

```json
{
  "conversation_id": "<conversation UUID>",
  "client_request_id": "<stable client-generated UUID>",
  "message": { "text": "Please process this request.", "format": "text" }
}
```

The client must persist and reuse the same `client_request_id` when retrying the same submission. Reusing the key with different text or a different conversation returns HTTP 409.

HTTP 202 means the user message, shared request, canonical website route and durable handoff were committed. It does not mean downstream automation has completed.

## Inbound dispatcher and SM-00C

Endpoint: `POST /functions/v1/website-inbound-dispatch`

Authentication: Supabase gateway-verified service_role JWT. Activepieces invokes this function from its scheduled dispatcher flow using the existing Supabase connection.

The dispatcher:
1. Claims due rows with `sm_website_claim_inbound_handoff`.
2. Reads the private synchronous Activepieces webhook URL from `sm_website_integration_config`.
3. Sends `{handoff_id, worker, handoff_payload}` to the SM-00C `/sync` webhook.
4. Records gateway acceptance or retry through `sm_website_finish_inbound_handoff`.

SM-00C verifies the handoff ID, active claim owner, route, request, conversation, message and payload against Supabase before interpreting the message. It preserves both the website `client_request_id` and the canonical `external_request_id`. The external ID is forwarded as SM-01's `request_id`, allowing the existing listener and processor flows to reconcile back to the exact website request rather than creating a second request.

A gateway 2xx means the request was accepted by SM-00C/SM-01 or a clarification was durably queued; it does not mean the downstream media task completed.

## Clarification and invalid request replies

SM-00C calls `POST /functions/v1/website-enqueue-outbound` with the handoff ID, claim worker, message text and status. The function independently loads the claimed handoff and verifies its canonical website request and route before idempotently inserting a website row into the existing `sm_outbound_queue`.

The idempotency key is stable per website client request and reply status. The website queue uses the existing outbound queue; no parallel outbound queue is created.

## Lifecycle replies and notifications

The existing `sm-listener-ingest` function still records events through `sm_record_flow_event`. For selected lifecycle events, it then calls `sm_website_enqueue_event_reply`. That function resolves the request by its stable external request ID and only enqueues a response if the shared request is website-originated and has a matching canonical route.

User-visible events include request acceptance, processor start, Buffer preparation, archive start and final reconciliation (completed, partially completed or failed). The event-to-message enqueue is idempotent. Non-website requests are a no-op.

## Website outbound delivery

Endpoint: `POST /functions/v1/website-outbound`

Authentication: gateway-verified service_role JWT. The function receives only `{ "outbound_id": "<claimed queue UUID>" }`, then independently loads and validates:
- queue channel is `website`;
- the queue row is currently claimed/sending and the claim has not expired;
- the canonical route belongs to the same request and is website-originated;
- the website request has the same owner, conversation and route.

The function inserts an inbox message idempotently using the unique `messages.outbound_id` constraint and creates an idempotent notification for message/status updates. Supported status updates include processing, completed, partially completed, failed and awaiting clarification.

## Outbound dispatcher

Endpoint: `POST /functions/v1/website-outbound-dispatch`

Authentication: gateway-verified service_role JWT. The function:
1. Calls `sm_website_claim_outbound`, which recovers expired website claims and then uses the shared channel-scoped claim function.
2. Calls `website-outbound` for each claimed website item.
3. Finishes the existing queue item through `sm_finish_outbound`, retrying failures with the existing exponential backoff.

Only the website channel is claimed by this dispatcher. WhatsApp and ntfy queues are untouched.

## Operational boundary

The website Edge Functions are deployed. The existing `sm-listener-ingest` function is updated to enqueue website lifecycle replies. The SM-00C inbound gateway flow is published/enabled. The two scheduled Activepieces worker flows are published but disabled because the connected Activepieces project has exhausted its credits. No production end-to-end handoff test has passed yet. A mock/empty-queue run is not an end-to-end pass.
