// js/config.example.js
// Copy to js/config.js and replace all {{...}} placeholders.
// IMPORTANT: only public/anon values belong in this file. Never put service-role keys, webhook secrets, or private tokens here.
export const CONFIG = {
  SUPABASE_URL: "{{SUPABASE_PROJECT_URL}}",
  SUPABASE_ANON_KEY: "{{SUPABASE_PUBLIC_ANON_KEY}}",
  WEBSITE_BASE_URL: "{{WEBSITE_BASE_URL}}",
  WEBSITE_INBOUND_ENDPOINT: "{{EDGE_FUNCTION_URL}}/website-inbound",
  MESSAGE_MAX_LENGTH: 8000,
  ENVIRONMENT: "{{ENVIRONMENT}}",
};
