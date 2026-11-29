# Activepieces Integration

## Inbound — SM-00C

Endpoint: `{{SM_00C_WEBHOOK_URL}}`

Auth: `X-Webhook-Secret: {{SM_00C_WEBHOOK_SECRET}}`

Envelope produced by `website-inbound`:

```json
{
  "schema_version": "1.0",
  "event_type": "USER_MESSAGE",
  "request_id": "<uuid>",
  "client_request_id": "<website_message_id>",
  "origin": {
    "channel": "website",
    "receiver_flow": "SM-00C",
    "requester_id": "<auth.users.id>",
    "conversation_id": "<uuid>",
    "provider_message_id": "<client_message_id>",
    "route_id": "website:<uuid>"
  },
  "message": { "text": "...", "format": "text" },
  "received_at": "<ISO>"
}
```

## Outbound — SM-00C-OUT

Endpoint: `https://<project>.supabase.co/functions/v1/website-outbound`

Auth: `X-Outbound-Secret: {{SM_00C_OUTBOUND_SECRET}}`

Two accepted event shapes:

### Message delivery

```json
{
  "event_type": "MESSAGE",
  "request_id": "<uuid>",
  "conversation_id": "<uuid>",
  "requester_id": "<uuid>",
  "sender_type": "assistant",
  "message": { "text": "...", "format": "text" }
}
```

### Status update

The `status` value may be `processing`, `awaiting_clarification`,
`completed`, or `failed`.

```json
{
  "event_type": "STATUS_UPDATE",
  "request_id": "<uuid>",
  "route_id": "website:<uuid>",
  "status": "processing"
}
```

Multiple events may be combined in a single payload.

## Rules

- The website never calls SM-00 directly.
- The website never constructs SM-01 payloads.
- The route registry is authoritative — the outbound function rejects
  envelopes whose requester_id does not match the conversation owner.
- System and assistant messages are stored with sender_type in
  `{assistant, system}` and are not re-forwarded to SM-00C.

---

## Handover Notes

### Status per feature

| Feature | Implemented | Locally tested | Tested vs Supabase | Tested vs Activepieces | E2E |
|---|---|---|---|---|---|
| Auth (register/login/logout/reset) | ✅ | ✅ | ⏳ (needs project URL) | — | — |
| Conversations + messages persistence | ✅ | ✅ | ⏳ | — | — |
| Realtime message stream | ✅ | ✅ | ⏳ | — | — |
| Inbound → SM-00C | ✅ | ✅ (stub) | ⏳ | ⏳ | ⏳ |
| Outbound ← SM-00C-OUT | ✅ | ✅ | ⏳ | ⏳ | ⏳ |
| Clarification display | ✅ | ✅ | ⏳ | ⏳ | ⏳ |
| Status display | ✅ | ✅ | ⏳ | ⏳ | — |
| RLS + two-user isolation | ✅ | ✅ (schema) | ⏳ | — | — |
| Mobile layout | ✅ | ✅ | — | — | — |
| In-app notifications | ✅ (data layer) | ✅ | ⏳ | — | — |

`⏳` = awaiting real Supabase project URL, Activepieces SM-00C flows, and approval to test against production.

### Awaiting external configuration

1. `{{SUPABASE_PROJECT_URL}}`, `{{SUPABASE_PUBLIC_ANON_KEY}}` and project ID.
2. `{{SM_00C_WEBHOOK_URL}}` + webhook secret after SM-00C flow is created.
3. `{{SM_00C_OUTBOUND_SECRET}}` shared with the Activepieces outbound flow.
4. Confirmation of the existing `sm_communication_routes` schema so we can
   replace `sm_website_routes` with the authoritative registry.
5. Confirmation of real request-state values in the existing DB to align
   the `statusLabel` mapping in `js/ui.js`.
6. Deployment domain (`{{WEBSITE_BASE_URL}}`) + Supabase Auth redirect URLs.

### Known limitations / extension points

- **Attachment support**: composer is text-only in this build (spec marks
  attachments as optional). Adding them requires a Supabase Storage bucket
  + `message_format` extension + composer UI.
- **Polling fallback**: realtime only in this build. If RLS/realtime on the
  existing schema is incompatible, `js/realtime.js` can be swapped for an
  authenticated polling loop against `messages` — no other file changes.
- **Conversation rename UI**: RPC `renameConversation` is present; UI hook is
  intentionally minimal (double-click title, if needed).
- **`sm_website_routes` reconciliation**: see `docs/DATABASE.md`.

### Deployment instructions

1. Create Supabase project; run `supabase db push`.
2. `supabase secrets set SM_00C_WEBHOOK_URL=... SM_00C_WEBHOOK_SECRET=... SM_00C_OUTBOUND_SECRET=...`
3. `supabase functions deploy website-inbound website-outbound --no-verify-jwt`
   (outbound must be reachable by Activepieces; inbound can also use
   `--no-verify-jwt` because it validates the caller itself via
   `auth.getUser()`).
4. Copy `js/config.example.js` → `js/config.js` and fill public values.
5. Deploy static site to any host (Netlify / Cloudflare Pages / S3).
6. In Supabase Auth settings set `Site URL = {{WEBSITE_BASE_URL}}` and add
   `{{WEBSITE_BASE_URL}}/login.html` to redirect URLs.
7. Configure the Activepieces SM-00C-OUT flow to `POST` to
   `https://<project>.supabase.co/functions/v1/website-outbound` with the
   `X-Outbound-Secret` header.

---

## How this satisfies the build directives

- **No new automation engine** — the website only forwards envelopes to
  `SM-00C` and receives from `SM-00C-OUT`.
- **Request identity** — `request_id` is generated once in `website-inbound`,
  stored in `website_requests`, and never regenerated. It is preserved through
  the outbound envelope and used for idempotency.
- **Route identity** — `route_id` is created via
  `sm_website_get_or_create_route` and stored on `conversations`; the outbound
  function resolves the conversation **from** the route, not from the body.
- **No second registry** — `sm_website_routes` is called out as interim and
  the RPC is the single integration point for replacing it with
  `sm_communication_routes`.
- **User isolation** — RLS on every table plus a backend ownership assertion
  in both edge functions, verified explicitly before any insert/update.
- **Session expiry** — `callEdge()` and `requireSession()` redirect to login
  on 401/missing session.
- **Secrets stay server-side** — the browser never sees
  `SM_00C_WEBHOOK_SECRET` or `SM_00C_OUTBOUND_SECRET`; they live only in
  Supabase secrets.
- **Safe rendering** — all message rendering uses `textContent` via `el()`;
  no `innerHTML` for user content.
- **Double submit prevention** — Send is disabled during submission; edge
  function enforces idempotency on `(conversation_id, client_message_id)`.
- **Graceful offline** — connection banner shown on realtime disconnection;
  draft text is preserved in `localStorage` per conversation.
- **System messages cannot re-enter** — the inbound endpoint only accepts
  `sender_type = 'user'` via authenticated submission; assistant/system rows
  are insert-only from the outbound function.
