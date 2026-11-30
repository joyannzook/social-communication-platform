# Website communication database layer

Stage A and the follow-on website migrations are applied to the live Supabase project. The shared request, route, event and outbound infrastructure remains authoritative.

## Shared infrastructure retained

- `public.sm_requests` remains the request ledger.
- `public.sm_communication_routes` remains the only route registry.
- `public.sm_request_events` and the existing state projection remain authoritative.
- `public.sm_outbound_queue` remains the only outbound queue.
- `sm_create_request`, `sm_register_route`, `sm_enqueue_outbound`, `sm_finish_outbound` and the channel-scoped claim functions are reused.

## Website-owned tables

- `profiles`: owner profile data.
- `conversations`: multiple conversations per authenticated user; no route is attached to the conversation.
- `website_requests`: one website-facing record per shared request, with its exact conversation and route.
- `messages`: append-only user/assistant/system message history, with request and UUID route references.
- `notifications`: owner-scoped in-app notifications with idempotency keys.
- `sm_website_inbound_handoff`: durable inbound delivery records only. It is not an outbound queue.
- `sm_website_integration_config`: service_role-only configuration table retained from the direct-dispatch design; the current implementation keeps the SM-00C webhook destination in Activepieces and does not read or populate this table.

Each website request gets one row in `sm_communication_routes`, linked to its request and conversation. The server-generated `reply_destination_ref` is opaque and is not an authorization token.

## Transactional intake and inbound handoff

`sm_website_accept_message` is callable only by `service_role` and creates/retrieves the shared request, external ID, route, user message and handoff in one transaction. The Edge Function derives requester identity from a verified Auth JWT; the browser cannot supply it.

`sm_website_claim_inbound_handoff` claims durable handoffs with leases. The Activepieces dispatcher sends the stored envelope to SM-00C, which independently verifies the lease and payload against Supabase. Activepieces then calls `sm_website_finish_inbound_handoff` to accept or retry. Delivery is at-least-once, so SM-00C preserves stable external request/provider identifiers.

## Outbound and lifecycle updates

The existing `sm_outbound_queue` is the only outbound queue. `sm_website_claim_outbound` claims website-channel rows and recovers expired website leases without changing the shared ntfy/WhatsApp claim path.

SM-00C clarification replies use `website-enqueue-outbound`, which validates the live handoff lease and canonical route before idempotently queuing into `sm_outbound_queue`.

The existing `sm-listener-ingest` records flow events through `sm_record_flow_event` and calls `sm_website_enqueue_event_reply` for website-visible lifecycle events. These event replies also enter the shared outbound queue.

SM-00C-OUT calls `website-outbound` for each claimed website item, which validates the route/request/owner relationship and inserts the inbox message idempotently using `messages.outbound_id`. Activepieces then settles the queue through `sm_finish_outbound`.

## RLS and trust boundaries

Authenticated users can read only their own conversations, messages, website requests and notifications. They cannot directly insert messages or access route, outbound queue or inbound handoff rows. Privileged intake, handoff and outbound operations run server-side.

## Deployment and test status

- All website migrations are recorded in production.
- Five website Edge Functions are deployed and active.
- SM-00C gateway is published and enabled.
- SM-00C-DISPATCH and SM-00C-OUT are published but disabled because the Activepieces project has exhausted its execution credits.
- Empty-queue dispatcher tests passed in the Activepieces testing environment.
- Authenticated website-to-automation delivery and two-user isolation testing remain pending.
