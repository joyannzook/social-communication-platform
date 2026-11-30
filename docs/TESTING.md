# Website communication test plan

This plan is for local/non-production validation. It is not evidence that the functions have been deployed or that an end-to-end request has passed.

## Static and configuration checks

- Confirm all three function entrypoints type-check under the pinned Supabase/Deno toolchain.
- Confirm `website-inbound` is reachable only with a valid Supabase user JWT; invalid, expired and missing JWTs must return 401.
- Confirm CORS accepts only the exact configured website origins and rejects an unlisted origin.
- Confirm the two service-to-service functions reject missing, short, incorrect and replayed-invalid shared secrets.
- Confirm no service-role/secret key appears in browser assets, committed configuration, logs or response bodies.

## Inbound intake

1. Create a test Auth user and an owned conversation.
2. Submit a valid text message with a stable client UUID.
3. Verify exactly one shared request, website route, website message and inbound handoff are created.
4. Repeat the exact same submission with the same client UUID; verify the same IDs are returned and row counts do not increase.
5. Reuse the client UUID with different text or a different conversation; expect HTTP 409 and no additional rows.
6. Try another user's conversation; expect HTTP 403.
7. Test empty, malformed UUID, non-text format, oversized body and oversized message; expect 400/413 and no rows.

## Dispatcher and retry lifecycle

1. With the SM-00C webhook unavailable, run the dispatcher and verify the handoff is requeued with a future `available_at` and error metadata.
2. Restore a test webhook that records the stable external request/provider IDs and returns 2xx.
3. Run the dispatcher; verify the handoff becomes accepted and the website message becomes submitted.
4. Run it again; verify accepted rows are not resent.
5. Simulate a worker crash after claim; wait for lease expiry and verify the next claim recovers the row.
6. Simulate repeated gateway failures through max attempts; verify dead-letter state and message failed state.
7. Send concurrent dispatcher calls; verify `FOR UPDATE SKIP LOCKED` prevents the same live lease being claimed twice.

## Outbound route validation

1. Create a claimed website outbound queue item with a matching active route and website request.
2. Call with only the outbound UUID; verify one inbox message and the exact owner/conversation/request/route relationship.
3. Retry the same outbound UUID; verify no duplicate message or notification.
4. Try a WhatsApp/ntfy queue item, wrong route, wrong request, missing website request, expired claim and unclaimed item; each must be rejected without an inbox write.
5. Test text-only, status-only and text-plus-status payloads.
6. Verify a final reply for a closed-but-valid website route is still inserted if its queue item was claimed before route closure.

## End-to-end acceptance gate

Only after the Edge Functions and the corresponding Activepieces flows are deployed/configured should an authenticated test account submit a website message. Confirm the same external request ID, route ID and message ID through:
- website UI;
- Supabase message/request/route/handoff rows;
- SM-00C ingress;
- existing SM-00 and SM-01 processing;
- website outbound queue;
- SM-00C-OUT;
- browser Realtime update and history reload.

A mock webhook, empty-queue watchdog run, or successful HTTP 202 alone is not an end-to-end pass.
