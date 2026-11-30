# Website communication test plan and current test evidence

This document distinguishes validation, empty-queue tests and real end-to-end acceptance.

## Static and configuration checks

- [x] Activepieces folder validation: all three website communication flows and their connections validate.
- [x] SM-00C inbound gateway: 12/12 steps valid.
- [x] SM-00C-OUT outbound worker: scheduled Edge Function wrapper validates.
- [x] SM-00C inbound dispatcher: scheduled Edge Function wrapper validates.
- [ ] Deno local compile/typecheck: Deno is not installed in the available execution environment.
- [ ] Exact production website CORS allowlist: pending the website's final hosting origin.

## Completed runtime checks

- [x] Inbound dispatcher Edge Function called from Activepieces with an empty production queue: HTTP 200, zero claimed, zero accepted.
- [x] Outbound dispatcher Edge Function called from Activepieces with an empty production queue: HTTP 200, zero claimed, zero delivered.
- [x] Service-role JWT authentication succeeded for both dispatcher functions through the connected Supabase Activepieces connection.
- [x] Database claim wrapper for inbound and outbound empty queues returned zero rows without error.
- [ ] Invalid/missing user JWT rejection test.
- [ ] Invalid/mismatched handoff rejection test.
- [ ] Synthetic authenticated website message through SM-00C and SM-01.
- [ ] Synthetic clarification enqueue and website outbound inbox delivery.
- [ ] Duplicate handoff/idempotency test.
- [ ] Retry, expired-lease recovery and dead-letter tests.
- [ ] Lifecycle notification test from SM-01 through final reconciliation.
- [ ] Realtime notification and message history verification.

## Activepieces execution blocker

The connected social automation Activepieces project returned `Out of credits` when attempting a further one-shot Supabase action. The two scheduled worker flows are therefore published but disabled. Do not mark end-to-end acceptance as passed until Activepieces can execute runs again.

## End-to-end acceptance gate

Only after Activepieces scheduled workers are enabled should an authenticated test account submit a website message. Confirm the same IDs through:
- website UI;
- Supabase message/request/route/handoff rows;
- SM-00C inbound;
- existing SM-01 processing;
- processor and archive lifecycle events;
- website outbound queue;
- SM-00C-OUT;
- browser Realtime update and history reload.

A mock webhook, empty-queue watchdog run, or successful HTTP 202 alone is not an end-to-end pass.
