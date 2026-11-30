// Claims only website-channel outbound rows from the shared outbound queue.
// Activepieces loops through the returned IDs, calls website-outbound, then
// settles each row with the existing sm_finish_outbound RPC.
import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function hasServiceRole(req: Request): boolean {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\\s+/i, "");
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  try {
    const normalized = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")));
    return payload.role === "service_role";
  } catch { return false; }
}

function readSecretKey(): string {
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const value = JSON.parse(raw)?.default;
      if (typeof value === "string" && value) return value;
    } catch { /* legacy fallback */ }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

serve(async (req) => {
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  if (!hasServiceRole(req)) return json({ ok: false, error: "service_role_required" }, 403);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const secretKey = readSecretKey();
  if (!supabaseUrl || !secretKey) return json({ ok: false, error: "server_configuration_error" }, 500);

  let limit = 10;
  const raw = await req.text();
  if (new TextEncoder().encode(raw).byteLength > 4096) return json({ ok: false, error: "payload_too_large" }, 413);
  if (raw.trim()) {
    let body: any;
    try { body = JSON.parse(raw); } catch { return json({ ok: false, error: "invalid_json" }, 400); }
    if (body?.limit !== undefined) limit = Number(body.limit);
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 25) return json({ ok: false, error: "invalid_limit" }, 400);

  const admin = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const worker = `website-outbound-dispatch:${crypto.randomUUID()}`;
  const { data, error } = await admin.rpc("sm_website_claim_outbound", {
    p_worker: worker, p_limit: limit, p_lease_seconds: 90,
  });
  if (error) {
    console.error("website_outbound_claim_failed", error.message);
    return json({ ok: false, error: "claim_failed" }, 502);
  }

  const rows = Array.isArray(data) ? data : [];
  return json({
    ok: true,
    worker,
    claimed: rows.length,
    items: rows.map((row) => ({ outbound_id: row.outbound_id, worker })),
  });
});
