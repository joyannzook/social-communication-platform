# Website communication database layer

The Stage A migration integrates the website with the existing automation schema. It does not create a second route registry or outbound queue.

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

Each website request gets one row in `sm_communication_routes`, linked to its request and conversation. The server-generated `reply_destination_ref` is an opaque website reference; it is not an authorization token.

## Transactional intake

`sm_website_accept_message` is callable only by `service_role` and runs the request creation/retrieval, external ID assignment, route registration, user-message insert and handoff insert in one database transaction.

The browser supplies only:
- its authenticated conversation UUID;
- a stable UUID `client_request_id`;
- message text and format.

The Edge Function verifies the JWT with Supabase Auth and passes the verified user ID to the privileged RPC. Reusing the same client ID with different text is rejected.

## Handoff lifecycle

`queued → claimed → accepted` or `queued → claimed → queued/dead_letter`.

Claim leases recover after expiry. Delivery is at-least-once, so SM-00C must deduplicate using the stable external request/provider message identifiers. A 2xx response means SM-00C accepted the handoff, not that downstream automation completed.

## RLS

Authenticated users can read their own conversations, messages, website requests and notifications. They can create conversations and rename their own conversations. They cannot insert messages or access communication routes, outbound queue rows, or inbound handoffs directly. Privileged intake and handoff RPCs are granted only to `service_role`.

## Deployment status

This file documents the migration design in the Stage 2 branch. The migration has not been applied to the live Supabase project. The outbound Edge Function/adapter, clarification adapter, Activepieces flows and non-production integration tests remain separate work packages.
