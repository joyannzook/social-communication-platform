# Website communication configuration

## Frontend (public)

- `SUPABASE_PROJECT_URL`: Supabase project URL.
- `SUPABASE_PUBLIC_ANON_KEY`: publishable/anon key; safe for browser use.
- `WEBSITE_BASE_URL`: deployed website origin.
- `WEBSITE_AUTH_REDIRECT_URL`: exact Auth redirect/callback URL.
- `MESSAGE_MAX_LENGTH`: 8000.
- `ENVIRONMENT`: deployment label.

Only the publishable/anon key belongs in `js/config.js`. Never expose a service-role key or private webhook credential in browser assets.

## Edge Function runtime

Hosted Supabase Edge Functions use the project-provided `SUPABASE_URL` and managed secret-key environment. The code also supports legacy `SUPABASE_SERVICE_ROLE_KEY` as a fallback.

Optional `WEBSITE_ALLOWED_ORIGINS` is a comma-separated exact-origin allowlist. When this setting is empty, the inbound function returns wildcard CORS; the actual POST still requires a verified Supabase user JWT. Once the website host is finalized, set the allowlist to the exact HTTPS origin(s).

The service-to-service functions require a gateway-verified JWT whose role is `service_role`:
- `website-inbound-dispatch`
- `website-enqueue-outbound`
- `website-outbound`
- `website-outbound-dispatch`

No custom dispatch secret or service-role token is stored in Activepieces flow inputs.

## Private dispatcher configuration

The `public.sm_website_integration_config` table was added for a direct-dispatch variant and remains service_role-only. The current implementation keeps the SM-00C webhook destination inside the private Activepieces flow configuration and does not read or populate that table.

## Activepieces

Project: Joy's Project (the separate social automation project).

Folder: `Website Communication (SM-00C)`.

- SM-00C website inbound gateway: `tAyxGYXvuzgGdtAsINv3D`.
- SM-00C inbound dispatcher: `lkeX9mgHUnLaEFKgtfCPf`.
- SM-00C-OUT outbound delivery: `aKWF1eaCQBIq0uuIQgg6W`.

The two scheduled worker flows are validated drafts and remain disabled until Activepieces credits are available and the integration test passes. The inbound webhook flow is published/enabled; it rejects any webhook call whose handoff is not currently claimed and whose payload does not match the durable database record.
