# Configuration placeholders

| Placeholder | Where | Public? |
|---|---|---|
| `{{SUPABASE_PROJECT_URL}}` | `js/config.js` | yes |
| `{{SUPABASE_PUBLIC_ANON_KEY}}` | `js/config.js` | yes |
| `{{WEBSITE_BASE_URL}}` | `js/config.js`, docs | yes |
| `{{WEBSITE_ALLOWED_ORIGINS}}` | Edge Function secret | no |
| `{{MESSAGE_MAX_LENGTH}}` | `js/config.js` + Edge Function | public limit |
| `{{ENVIRONMENT}}` | `js/config.js` | yes |
| `{{SM_00C_WEBHOOK_URL}}` | Edge Function secret | **private** |
| `{{SM_00C_WEBHOOK_SECRET}}` | Edge Function secret | **private** |
| `{{SM_00C_DISPATCH_SECRET}}` | Edge Function secret | **private** |
| `{{SM_00C_OUTBOUND_SECRET}}` | Edge Function secret | **private** |
| `SUPABASE_SECRET_KEYS` | Supabase-managed Edge Function env | **private** |

Never commit real values. Set custom private values through Supabase Edge Function Secrets. Supabase injects the project URL and managed publishable/secret key dictionaries into hosted Edge Functions. Legacy anon/service-role variables are retained as compatibility fallbacks.
