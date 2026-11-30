# Website communication database layer

Stage A is applied to the live Supabase project. The Stage 2 branch remains the source of implementation changes; production schema and branch artifacts must be kept aligned.

## Shared infrastructure retained

- `public.sm_requests` remains the request ledger.
- `public.sm_communication_routes` remains the only route registry.
- `public.sm_request_events` and the existing state projection remain authoritative.
- `public.sm_outbound_queue` remains the only outbound queue.
- `sm_create_request` and `sm_register_route` are reused by the trusted website intake operation.

## Website-owned tables

- `profiles`: owner profile data.
- `conversations`: multiple conversations per authenticated user; no route is attached to the conversation.
- `website_requests`: one website-facing record per shared request, with its exact conversation and route.
- `messages`: append-only user/assistant/system message history, with request and UUID route references.
- `notifications`: owner-scoped in-app notifications with idempotency keys.
- `sm_website_inbound_handoff`: durable inbound delivery records only. It is not an outbound queue.

Each website request gets one row in `sm_communication_routes`, linked to its request and conversation. The server-generated `reply_destination_ref` is opaque and is not an authorization token.

## Transactional intake and handoff

`sm_website_accept_message` is callable only by `service_role` and creates/retrieves the shared request, external ID, route, user message and handoff in one transaction. The Edge Function derives requester identity from a verified Auth JWT; the browser cannot supply it.

The website inbound function now only persists and returns HTTP 202. A separate scheduled dispatcher claims durable handoffs and forwards them to SM-00C. Delivery is at-least-once, so SM-00C must deduplicate on stable external request/provider identifiers. A gateway 2xx means accepted, not completed.

## Outbound

The existing `sm_outbound_queue` is the only outbound queue. SM-00C-OUT claims website channel rows through the existing outbound lifecycle, then calls `website-outbound` with only the claimed `outbound_id`. The Edge Function independently resolves and validates the canonical website route and matching website request, then inserts the inbox message idempotently through the unique `messages.outbound_id` key.

## RLS and trust boundaries

Authenticated users can read only their own conversations, messages, website requests and notifications. They cannot directly insert messages or access route, outbound queue or inbound handoff rows. Privileged intake, handoff and outbound operations run server-side.

## Deployment status

Stage A database migration is applied and verified in production. The Edge Function sources in this branch are not deployed. The Activepieces SM-00C dispatcher and SM-00C-OUT flows have not been created or activated. Authenticated end-to-end website testing remains pending.
