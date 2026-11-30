# Website communication database layer

## Shared infrastructure retained

- `public.sm_requests` remains the request ledger.
- `public.sm_communication_routes` remains the only route registry.
- `public.sm_request_events` and the existing request-state projection remain authoritative.
- `public.sm_outbound_queue` remains the only outbound queue.
- `sm_create_request` and `sm_register_route` are reused by trusted website intake.

## Website-owned tables

- `profiles`: owner profile data.
- `conversations`: multiple conversations per authenticated user.
- `website_requests`: one website-facing record per shared request, linked to its exact conversation and route.
- `messages`: append-only user/assistant/system message history.
- `notifications`: owner-scoped in-app notifications with idempotency keys.
- `sm_website_inbound_handoff`: durable inbound delivery records.
- `sm_website_integration_config`: service-role-only configuration containing the Activepieces synchronous inbound webhook URL.

Each website request gets one row in `sm_communication_routes`, linked to the shared request and conversation. The server-generated `reply_destination_ref` is opaque and is not an authorization token.

## Transactional intake and handoff

`sm_website_accept_message` is callable only by `service_role` and creates/retrieves the shared request, external ID, route, user message and handoff in one transaction. The Edge Function derives requester identity from a verified Auth JWT; the browser cannot supply it.

The inbound dispatcher claims durable handoffs and forwards the stored envelope to SM-00C. Delivery is at-least-once, so SM-00C verifies the current lease and deduplicates by stable request/client identifiers.

## Outbound

The existing `sm_outbound_queue` is the only outbound queue. `sm_website_claim_outbound` recovers expired website claims and delegates new claims to `sm_claim_outbound_channel`. SM-00C-OUT calls the secure website Edge Function with only the claimed outbound UUID. The function independently resolves and validates the canonical website route and matching website request, then inserts the inbox message idempotently.

## RLS and trust boundaries

Authenticated users can read only their own conversations, messages, website requests and notifications. They cannot directly insert messages or access route, outbound queue, integration config or handoff rows. Privileged intake, handoff and outbound operations run server-side.

## Migrations

- `20261130221125_website_stage_a_transactional_inbound`: website tables, RLS, transactional intake, durable inbound handoff and Realtime publication.
- `20261130230000_website_dispatch_config`: private inbound dispatcher configuration.
- `20261130231000_website_outbound_claim_recovery`: website-only expired-lease recovery and claim wrapper.

## Deployment status

All five website Edge Functions are deployed to production. The SM-00C inbound gateway flow is published/enabled. The two scheduled Activepieces worker flows are configured and validated but disabled while the Activepieces project is out of credits. The website's production domain is not yet configured; CORS currently falls back to wildcard while still requiring a verified user JWT. Authenticated end-to-end website testing remains pending.
