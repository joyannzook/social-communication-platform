# Website Communication Platform

Primary website interface for the Social Media Automation system.

## Stack

- HTML5 / CSS3 / Vanilla JavaScript (ES modules)
- Supabase Auth, Postgres, Realtime
- Supabase Edge Functions (Deno)
- Activepieces integration via SM-00C inbound + SM-00C-OUT outbound

## Local development

1. Copy `js/config.example.js` to `js/config.js` and fill placeholders.
2. Serve statically, for example:

   ```bash
   python3 -m http.server 8080
   # or: npx serve .
   ```

3. Apply migration: `supabase db push` (or run SQL manually).
4. Deploy edge functions:

   ```bash
   supabase functions deploy website-inbound
   supabase functions deploy website-outbound

   supabase secrets set \
     SM_00C_WEBHOOK_URL=... \
     SM_00C_WEBHOOK_SECRET=... \
     SM_00C_OUTBOUND_SECRET=...
   ```

5. Configure Supabase Auth → Site URL + redirect URLs to match
   `WEBSITE_BASE_URL` and `/login.html`.

## Testing

Run through the acceptance checklist in section 19 of the build spec.

Mandatory two-user isolation test: sign in as User A and User B in two
browsers, submit requests in parallel, verify no cross-delivery.
