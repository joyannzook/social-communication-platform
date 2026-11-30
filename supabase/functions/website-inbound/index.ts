// Website inbound adapter (SM-00C).
// Verifies the signed-in user and atomically persists the message, request,
// canonical route and durable handoff. Delivery is performed only by the
// independent website-inbound-dispatch worker.

import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const MAX_LEN = 8000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const allowedOrigins = (Deno.env.get("WEBSITE_ALLOWED_ORIGINS") ?? "")
  .split(",").map((value) => value.trim()).filter(Boolean);

function headersFor(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  };
  if (!allowedOrigins.length) headers["Access-Control-Allow-Origin"] = "*";
  else if (origin && allowedOrigins.includes(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function json(data: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(data), { status, headers: headersFor(origin) });
}

function readKey(name: string, legacyName: string): string {
  const raw = Deno.env.get(name);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const value = parsed?.default;
      if (typeof value === "string" && value) return value;
    } catch {
      // Fall through to the legacy environment variable.
    }
  }
  return Deno.env.get(legacyName) ?? "";
}

serve(async (req) => {
  const origin = req.headers.get("Origin");
  if (origin && allowedOrigins.length && !allowedOrigins.includes(origin)) return json({ error: "origin_not_allowed" }, 403, null);
  if (req.method === "OPTIONS") return new Response("ok", { status: 204, headers: headersFor(origin) });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);

  try {
    const authorization = req.headers.get("Authorization") ?? "";
    const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
    if (!tokenMatch) return json({ error: "unauthorized" }, 401, origin);

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const publishableKey = readKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
    const secretKey = readKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !publishableKey || !secretKey) {
      return json({ error: "server_configuration_error" }, 500, origin);
    }

    const userClient = createClient(supabaseUrl, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data: authData, error: authError } = await userClient.auth.getUser(tokenMatch[1]);
    if (authError || !authData.user) return json({ error: "unauthorized" }, 401, origin);

    const rawBody = await req.text();
    if (new TextEncoder().encode(rawBody).byteLength > 16_384) {
      return json({ error: "payload_too_large" }, 413, origin);
    }
    let body: any = null;
    try { body = JSON.parse(rawBody); } catch { return json({ error: "invalid_json" }, 400, origin); }
    const conversationId = typeof body?.conversation_id === "string" ? body.conversation_id : "";
    const clientRequestId = typeof body?.client_request_id === "string" ? body.client_request_id : "";
    const messageText = typeof body?.message?.text === "string" ? body.message.text.trim() : "";
    const messageFormat = body?.message?.format ?? "text";

    if (!UUID_RE.test(conversationId) || !UUID_RE.test(clientRequestId)
      || !messageText || messageFormat !== "text") {
      return json({ error: "invalid_payload" }, 400, origin);
    }
    if (messageText.length > MAX_LEN) return json({ error: "message_too_long" }, 400, origin);

    const admin = createClient(supabaseUrl, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    // The verified Auth user ID is authoritative; browser-supplied owner IDs are ignored.
    const { data: accepted, error: acceptError } = await admin.rpc("sm_website_accept_message", {
      p_requester_id: authData.user.id,
      p_conversation_id: conversationId,
      p_client_request_id: clientRequestId,
      p_message_text: messageText,
    });

    if (acceptError || !accepted) {
      const reason = String(acceptError?.message ?? "");
      if (reason.includes("conversation_forbidden")) return json({ error: "forbidden" }, 403, origin);
      if (reason.includes("conversation_not_found")) return json({ error: "conversation_not_found" }, 404, origin);
      if (reason.includes("idempotency_conflict") || reason.includes("client_request_id_conflicts")) {
        return json({ error: "idempotency_conflict" }, 409, origin);
      }
      if (reason.includes("message_too_long")) return json({ error: "message_too_long" }, 400, origin);
      if (reason.includes("empty_message")) return json({ error: "empty_message" }, 400, origin);
      console.error("website_intake_failed", reason || "unknown_error");
      return json({ error: "intake_failed" }, 500, origin);
    }

    // Intake success means durably stored, not delivered to the automation gateway.
    return json({
      message_id: accepted.message_id,
      request_id: accepted.request_id,
      external_request_id: accepted.external_request_id,
      route_id: accepted.route_id,
      handoff_id: accepted.handoff_id,
      handoff_status: accepted.handoff_status,
      delivery_status: accepted.delivery_status,
      duplicate: accepted.duplicate,
    }, 202, origin);
  } catch (error) {
    console.error("website_inbound_unexpected_error", error instanceof Error ? error.message : "unknown_error");
    return json({ error: "server_error" }, 500, req.headers.get("Origin"));
  }
});
