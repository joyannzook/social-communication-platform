// Durable website inbound handoff dispatcher.
// Called by a scheduled Activepieces worker (SM-00C dispatch tick).
// A 2xx from the configured SM-00C webhook means accepted by that gateway,
// not that downstream automation has completed.

import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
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

  const expected = Deno.env.get("SM_00C_DISPATCH_SECRET") ?? "";
  const supplied = req.headers.get("X-Dispatch-Secret") ?? "";
  if (expected.length < 32 || !safeEqual(supplied, expected)) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }

  const webhookUrl = Deno.env.get("SM_00C_WEBHOOK_URL") ?? "";
  const webhookSecret = Deno.env.get("SM_00C_WEBHOOK_SECRET") ?? "";
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const secretKey = readSecretKey();
  if (!webhookUrl || !webhookSecret || !supabaseUrl || !secretKey) {
    return json({ ok: false, error: "server_configuration_error" }, 500);
  }

  let limit = 10;
  try {
    const body = await req.json().catch(() => ({}));
    if (body?.limit !== undefined) limit = Number(body.limit);
  } catch { return json({ ok: false, error: "invalid_json" }, 400); }
  if (!Number.isInteger(limit) || limit < 1 || limit > 25) {
    return json({ ok: false, error: "invalid_limit" }, 400);
  }

  const admin = createClient(supabaseUrl, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const worker = `website-inbound-dispatch:${crypto.randomUUID()}`;
  const { data: claimed, error: claimError } = await admin.rpc("sm_website_claim_inbound_handoff", {
    p_worker: worker,
    p_limit: limit,
    p_lease_seconds: 90,
  });
  if (claimError) {
    console.error("website_handoff_claim_failed", claimError.message);
    return json({ ok: false, error: "claim_failed" }, 502);
  }

  const rows = Array.isArray(claimed) ? claimed : [];
  const results: Array<{ handoff_id: string; accepted: boolean }> = [];

  for (const handoff of rows) {
    let accepted = false;
    let errorPayload: Record<string, unknown> | null = null;
    try {
      const response = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Webhook-Secret": webhookSecret,
        },
        body: JSON.stringify(handoff.handoff_payload),
        signal: AbortSignal.timeout(15_000),
      });
      accepted = response.ok;
      if (!response.ok) errorPayload = { code: "gateway_http_error", status: response.status };
    } catch {
      errorPayload = { code: "gateway_network_error" };
    }

    const { error: finishError } = await admin.rpc("sm_website_finish_inbound_handoff", {
      p_handoff_id: handoff.handoff_id,
      p_worker: worker,
      p_accepted: accepted,
      p_error: errorPayload,
    });
    if (finishError) {
      // The lease will expire and the database claim function will recover it.
      console.error("website_handoff_finish_failed", finishError.message);
    }
    results.push({ handoff_id: handoff.handoff_id, accepted: accepted && !finishError });
  }

  const acceptedCount = results.filter((item) => item.accepted).length;
  return json({
    ok: true,
    worker,
    claimed: rows.length,
    accepted: acceptedCount,
    retry_or_error: rows.length - acceptedCount,
    results,
  }, 200);
});
