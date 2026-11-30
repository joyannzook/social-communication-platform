// Claim, deliver and finish website outbound queue items.
import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function isServiceRoleRequest(req: Request): boolean {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const payload = token.split(".")[1];
  if (!payload) return false;
  try {
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
    return JSON.parse(decoded)?.role === "service_role";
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
  if (!isServiceRoleRequest(req)) return json({ ok: false, error: "service_role_required" }, 403);

  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const secretKey = readSecretKey();
  if (!supabaseUrl || !secretKey) return json({ ok: false, error: "server_configuration_error" }, 500);

  let limit = 10;
  try {
    const body = await req.json().catch(() => ({}));
    if (body?.limit !== undefined) limit = Number(body.limit);
  } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  if (!Number.isInteger(limit) || limit < 1 || limit > 25) return json({ ok: false, error: "invalid_limit" }, 400);

  const admin = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const worker = `website-outbound-dispatch:${crypto.randomUUID()}`;
  const { data: claimed, error: claimError } = await admin.rpc("sm_website_claim_outbound", {
    p_worker: worker, p_limit: limit, p_lease_seconds: 90,
  });
  if (claimError) {
    console.error("website_outbound_claim_failed", claimError.message);
    return json({ ok: false, error: "claim_failed" }, 502);
  }

  const rows = Array.isArray(claimed) ? claimed : [];
  const results: Array<{ outbound_id: string; delivered: boolean }> = [];
  const authorization = req.headers.get("Authorization") ?? "";
  const apiKey = secretKey;

  for (const item of rows) {
    let delivered = false;
    let errorPayload: Record<string, unknown> | null = null;
    try {
      const response = await fetch(`${supabaseUrl}/functions/v1/website-outbound`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": authorization,
          "apikey": apiKey,
        },
        body: JSON.stringify({ outbound_id: item.outbound_id }),
        signal: AbortSignal.timeout(20_000),
      });
      delivered = response.ok;
      if (!response.ok) errorPayload = { code: "website_outbound_http_error", status: response.status };
    } catch {
      errorPayload = { code: "website_outbound_network_error" };
    }

    const { error: finishError } = await admin.rpc("sm_finish_outbound", {
      p_outbound_id: item.outbound_id,
      p_status: delivered ? "sent" : "failed",
      p_provider_message_id: null,
      p_error: delivered ? null : errorPayload,
    });
    if (finishError) {
      console.error("website_outbound_finish_failed", finishError.message);
      delivered = false;
    }
    results.push({ outbound_id: item.outbound_id, delivered });
  }

  const deliveredCount = results.filter((item) => item.delivered).length;
  return json({
    ok: true, worker, claimed: rows.length, delivered: deliveredCount,
    retry_or_error: rows.length - deliveredCount, results,
  });
});
