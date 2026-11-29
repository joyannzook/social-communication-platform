# Configuration Placeholders

| Placeholder | Where | Public? |
|---|---|---|
| `{{SUPABASE_PROJECT_URL}}` | `js/config.js` | yes |
| `{{SUPABASE_PUBLIC_ANON_KEY}}` | `js/config.js` | yes |
| `{{WEBSITE_BASE_URL}}` | `js/config.js`, docs | yes |
| `{{WEBSITE_ALLOWED_ORIGINS}}` | Edge Function env | no (headers) |
| `{{MESSAGE_MAX_LENGTH}}` | `js/config.js` + EF env | yes |
| `{{ENVIRONMENT}}` | `js/config.js` | yes |
| `{{SM_00C_WEBHOOK_URL}}` | EF secret | **private** |
| `{{SM_00C_WEBHOOK_SECRET}}` | EF secret | **private** |
| `{{SM_00C_OUTBOUND_SECRET}}` | EF secret | **private** |
| `{{SUPABASE_SERVICE_ROLE_KEY}}` | EF secret (auto-injected) | **private** |

Never commit real values. Use `supabase secrets set` for private values.
