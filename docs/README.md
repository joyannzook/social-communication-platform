# Website Communication Platform

Primary website interface for the Social Media Automation system.

## Stack

- HTML5 / CSS3 / Vanilla JavaScript (ES modules)
- Supabase Auth, Postgres, Realtime
- Supabase Edge Functions (Deno)
- Activepieces integration through SM-00C inbound and SM-00C-OUT outbound

## Local development

1. Copy `js/config.example.js` to `js/config.js` and set the public Supabase project URL and publishable key.
2. Serve the repository as a static site, for example:

   ```bash
   python3 -m http.server 8080
   # or: npx serve .
   ```

3. Apply the repository migrations with `supabase db push` only when the target database does not already contain them. Check migration history first.
4. Deploy the website communication Edge Functions:

   ```bash
   supabase functions deploy website-inbound
   supabase functions deploy website-inbound-dispatch
   supabase functions deploy website-enqueue-outbound
   supabase functions deploy website-outbound
   supabase functions deploy website-outbound-dispatch
   ```

5. Enable the Google Auth provider with its OAuth client credentials, then configure Supabase Auth → Site URL and redirect URLs to match the final website origin and `/dashboard.html`. The current UI uses Google OAuth; email/password registration is still marked Coming Soon.
6. Set `WEBSITE_ALLOWED_ORIGINS` to the exact HTTPS origin(s) once the production host is selected. When empty, the inbound endpoint allows wildcard CORS but still requires a verified Supabase user JWT.

## Activepieces integration

The `Website Communication (SM-00C)` folder contains:
- SM-00C — inbound webhook gateway (published and enabled)
- SM-00C-DISPATCH — durable inbound handoff dispatcher (published, currently disabled)
- SM-00C-OUT — website outbound delivery (published, currently disabled)

The dispatcher flows claim rows through the deployed Edge Functions, process each item in Activepieces, and settle success/failure through the existing database RPCs. They must remain disabled until the Activepieces project has execution credits and the controlled end-to-end acceptance test is completed.

## Testing

Follow `docs/TESTING.md`. The empty-queue dispatcher tests passed in Activepieces' testing environment. This is not an authenticated end-to-end website acceptance test.

Mandatory two-user isolation test: sign in as User A and User B in separate browser sessions, submit requests in parallel, and verify no cross-delivery.
