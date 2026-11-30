// js/config.example.js
// Copy to js/config.js and replace all {{...}} placeholders.
// IMPORTANT: only public/anon values belong in this file. Never put service-role keys, webhook secrets, or private tokens here.
export const CONFIG = {
  SUPABASE_URL: "https://mdnymgzqfzqywjhftlwv.supabase.co",
  SUPABASE_ANON_KEY: "sb_publishable_0a2DozpKcHZGllz3KjtboA_1i3a8E_f",
  WEBSITE_BASE_URL: "{{WEBSITE_BASE_URL}}",
  WEBSITE_INBOUND_ENDPOINT: "{{EDGE_FUNCTION_URL}}/website-inbound",
  MESSAGE_MAX_LENGTH: 8000,
  ENVIRONMENT: "{{ENVIRONMENT}}",
};
