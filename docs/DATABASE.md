# Database Schema

Tables added by migration `20250101000000_website_communication.sql`:

- `profiles` — one row per authenticated user.
- `sm_website_routes` — interim website-channel route registry. **Must be
  reconciled with or replaced by the existing `sm_communication_routes`
  table during integration.** Exposes RPC `sm_website_get_or_create_route`.
- `conversations` — per-user chats, each linked to a route.
- `messages` — append-only message log, `sender_type` in {user, assistant, system}.
- `website_requests` — idempotency + lifecycle record keyed on `request_id`.
- `notifications` — per-user in-app notifications.

RLS: every table enforces `requester_id = auth.uid()` (or `id = auth.uid()`
for profiles). Users cannot read or write another user's records.

Realtime publication enabled on `messages`, `conversations`, `notifications`.

**Integration checklist before going live:**
1. Confirm whether `sm_communication_routes` already exists.
   - If so, replace `sm_website_routes` with a view or adapt the RPC
     `sm_website_get_or_create_route` to write into that table.
2. Confirm actual request-state values in the existing request table and
   update the `statusLabel` map in `js/ui.js` to match.
3. Confirm the SM-00C listener expects the envelope fields shown in
   `docs/INTEGRATION.md`.
