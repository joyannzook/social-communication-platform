// Queue an idempotent clarification/error reply for a verified claimed website handoff.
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
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  if (!isServiceRoleRequest(req)) return json({ error: "service_role_required" }, 403);

  try {
    const body = await req.json().catch(() => null);
    const handoffId = typeof body?.handoff_id === "string" ? body.handoff_id : "";
    const worker = typeof body?.worker === "string" ? body.worker : "";
    const messageText = typeof body?.message_text === "string" ? body.message_text.trim() : "";
    const status = typeof body?.status === "string" ? body.status : "";
    if (!handoffId || !worker || !messageText || messageText.length > 8000
      || !["awaiting_clarification", "failed"].includes(status)) {
      return json({ error: "invalid_payload" }, 400);
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const secretKey = readSecretKey();
    if (!supabaseUrl || !secretKey) return json({ error: "server_configuration_error" }, 500);

    const admin = createClient(supabaseUrl, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    const { data: handoff, error: handoffError } = await admin
      .from("sm_website_inbound_handoff")
      .select("handoff_id,request_id,route_id,conversation_id,client_request_id,delivery_status,claimed_by,claim_expires_at")
      .eq("handoff_id", handoffId)
      .maybeSingle();
    if (handoffError) throw handoffError;
    if (!handoff) return json({ error: "handoff_not_found" }, 404);
    if (handoff.delivery_status !== "claimed" || handoff.claimed_by !== worker
      || !handoff.claim_expires_at || new Date(handoff.claim_expires_at).getTime() <= Date.now()) {
      return json({ error: "handoff_claim_mismatch" }, 409);
    }

    const { data: websiteRequest, error: requestError } = await admin
      .from("website_requests")
      .select("request_id,requester_id,conversation_id,route_id")
      .eq("request_id", handoff.request_id)
      .maybeSingle();
    if (requestError) throw requestError;
    if (!websiteRequest || websiteRequest.conversation_id !== handoff.conversation_id
      || websiteRequest.route_id !== handoff.route_id) {
      return json({ error: "website_request_mismatch" }, 409);
    }

    const { data: route, error: routeError } = await admin
      .from("sm_communication_routes")
      .select("route_id,request_id,origin_channel,requester_id,conversation_id,reply_destination_ref,route_status")
      .eq("route_id", handoff.route_id)
      .maybeSingle();
    if (routeError) throw routeError;
    if (!route || route.origin_channel !== "website" || route.route_id !== websiteRequest.route_id
      || route.request_id !== handoff.request_id || route.requester_id !== websiteRequest.requester_id.toString()
      || route.conversation_id !== handoff.conversation_id
      || route.route_status !== "active" || !route.reply_destination_ref) {
      return json({ error: "website_route_mismatch" }, 409);
    }

    const idempotencyKey = `website-gateway:${handoff.client_request_id}:${status}`;
    const messagePayload = { text: messageText, format: "text", status };
    const row = {
      request_id: handoff.request_id,
      route_id: handoff.route_id,
      channel: "website",
      recipient_ref: route.reply_destination_ref,
      message_type: "text",
      message_payload: messagePayload,
      idempotency_key: idempotencyKey,
    };

    const { data: inserted, error: insertError } = await admin
      .from("sm_outbound_queue")
      .upsert(row, { onConflict: "idempotency_key", ignoreDuplicates: true })
      .select("outbound_id")
      .maybeSingle();
    if (insertError) throw insertError;

    let outboundId = inserted?.outbound_id ?? null;
    if (!outboundId) {
      const { data: existing, error: existingError } = await admin
        .from("sm_outbound_queue")
        .select("outbound_id,request_id,route_id,channel,message_payload")
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing || existing.request_id !== row.request_id || existing.route_id !== row.route_id
        || existing.channel !== "website"
        || existing.message_payload?.text !== messageText
        || existing.message_payload?.status !== status) {
        return json({ error: "outbound_idempotency_conflict" }, 409);
      }
      outboundId = existing.outbound_id;
    }

    return json({ ok: true, outbound_id: outboundId, duplicate: !inserted });
  } catch (error) {
    console.error("website_enqueue_outbound_failed", error instanceof Error ? error.message : "unknown_error");
    return json({ error: "server_error" }, 500);
  }
});
