# Website communication test plan and current test evidence

This document distinguishes validation, empty-queue tests and real end-to-end acceptance.

## Static and configuration checks

- [x] Activepieces folder validation: all three website communication flows and their connections validate.
- [x] SM-00C inbound gateway: 12/12 steps valid.
- [x] SM-00C-OUT outbound worker: 2-step scheduled Edge Function wrapper validates.
- [x] SM-00C inbound dispatcher: 2-step scheduled Edge Function wrapper validates.
- [ ] Deno local compile/typecheck: Deno is not installed in the available execution environment.
- [ ] Exact production website CORS allowlist: pending the website's final hosting origin.

## Completed runtime checks

- [x] Inbound dispatcher Edge Function called from Activepieces with an empty production queue: HTTP 200, zero claimed, zero accepted.
- [x] Outbound dispatcher Edge Function called from Activepieces with an empty production queue: HTTP 200, zero claimed, zero delivered.
- [x] Service-role JWT authentication succeeded for both dispatcher functions through the connected Supabase Activepieces connection.
- [ ] Invalid/missing user JWT rejection test.
- [ ] Invalid/mismatched handoff rejection test.
- [ ] Synthetic authenticated website message through SM-00C and SM-01.
- [ ] Synthetic clarification enqueue and website outbound inbox delivery.
- [ ] Duplicate handoff/idempotency test.
- [ ] Retry, expired-lease recovery and dead-letter tests.
- [ ] Realtime notification and message history verification.

## Activepieces execution blocker

The connected social automation Activepieces project returned `Out of credits` when attempting a further one-shot Supabase action. The two scheduled worker flows are therefore left disabled. Do not mark end-to-end acceptance as passed until Activepieces can execute runs again.

## Inbound intake

1. Create a disposable Auth user and an owned conversation.
2. Submit a valid text message with a stable client UUID.
3. Verify exactly one shared request, website route, website message and inbound handoff are created.
4. Repeat the exact same submission with the same client UUID; verify the same IDs are returned and row counts do not increase.
5. Reuse the client UUID with different text or a different conversation; expect HTTP 409 and no additional rows.
6. Try another user's conversation; expect HTTP 403.
7. Test empty, malformed UUID, non-text format and oversized body/message; expect 400/413 and no rows.

## Dispatcher and retry lifecycle

1. With SM-00C available, run the scheduled dispatcher and verify the claimed handoff reaches SM-00C.
2. Verify the stable external request/client IDs and canonical route reach SM-01.
3. Simulate gateway failures; verify backoff, lease recovery and dead-letter after max attempts.
4. Run concurrent dispatchers; verify the database claim function prevents simultaneous active leases.

## Outbound route validation

1. Create a claimed website outbound queue item with a matching route and website request.
2. Call with only the outbound UUID; verify one inbox message and correct owner/conversation/request/route.
3. Retry the same outbound UUID; verify no duplicate message or notification.
4. Try a non-website queue item, wrong route, wrong request, missing website request, expired claim and unclaimed item; each must be rejected without an inbox write.
5. Verify successful delivery marks the queue item sent; failure requeues with backoff.
6. Verify a final reply for a closed-but-valid website route is still inserted if its queue item was claimed before route closure.

## End-to-end acceptance gate

Only after Activepieces scheduled workers are enabled should an authenticated test account submit a website message. Confirm the same IDs through:
- website UI;
- Supabase message/request/route/handoff rows;
- SM-00C inbound;
- existing SM-00/SM-01 processing;
- website outbound queue;
- SM-00C-OUT;
- browser Realtime update and history reload.

A mock webhook, empty-queue watchdog run, or successful HTTP 202 alone is not an end-to-end pass.
