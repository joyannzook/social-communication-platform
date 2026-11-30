// SM-00C-OUT website adapter.
// The caller supplies only the claimed outbound queue UUID. This function
// resolves and validates the route from the database; it never trusts a
// browser-supplied requester, conversation or route identifier.

import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_STATUS = new Set(["processing", "completed", "partially_completed", "failed", "awaiting_clarification"]);

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

// Supabase's gateway validates the JWT signature when verify_jwt=true.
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
  if (req.method === "OPTIONS") return new Response("ok", { status: 204 });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  if (!isServiceRoleRequest(req)) return json({ error: "service_role_required" }, 403);

  try {
    const body = await req.json().catch(() => null);
    const outboundId = typeof body?.outbound_id === "string" ? body.outbound_id : "";
    if (!UUID_RE.test(outboundId)) return json({ error: "invalid_outbound_id" }, 400);

    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const secretKey = readSecretKey();
    if (!supabaseUrl || !secretKey) return json({ error: "server_configuration_error" }, 500);

    const admin = createClient(supabaseUrl, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    const { data: outboundRow, error: outboundError } = await admin
      .from("sm_outbound_queue")
      .select("outbound_id, request_id, route_id, channel, message_type, message_payload, delivery_status, claimed_by, claim_expires_at")
      .eq("outbound_id", outboundId)
      .maybeSingle();
    if (outboundError) throw outboundError;
    if (!outboundRow) return json({ error: "outbound_not_found" }, 404);
    if (outboundRow.channel !== "website") return json({ error: "wrong_channel" }, 409);
    if (!["claimed", "sending"].includes(outboundRow.delivery_status)) {
      return json({ error: "outbound_not_claimed" }, 409);
    }
    if (!outboundRow.claimed_by || !outboundRow.claim_expires_at
      || new Date(outboundRow.claim_expires_at).getTime() <= Date.now()) {
      return json({ error: "outbound_claim_expired" }, 409);
    }

    const { data: route, error: routeError } = await admin
      .from("sm_communication_routes")
      .select("route_id, request_id, origin_channel, requester_id, conversation_id, route_status")
      .eq("route_id", outboundRow.route_id)
      .maybeSingle();
    if (routeError) throw routeError;
    if (!route || route.origin_channel !== "website" || !["active", "closed"].includes(route.route_status)
      || route.request_id !== outboundRow.request_id || !route.conversation_id
      || !UUID_RE.test(route.conversation_id) || !UUID_RE.test(route.requester_id)) {
      return json({ error: "website_route_mismatch" }, 409);
    }

    const { data: websiteRequest, error: websiteRequestError } = await admin
      .from("website_requests")
      .select("request_id, requester_id, conversation_id, route_id")
      .eq("request_id", outboundRow.request_id)
      .maybeSingle();
    if (websiteRequestError) throw websiteRequestError;
    if (!websiteRequest || websiteRequest.route_id !== route.route_id
      || websiteRequest.conversation_id !== route.conversation_id
      || websiteRequest.requester_id !== route.requester_id) {
      return json({ error: "website_request_route_mismatch" }, 409);
    }

    const payload = outboundRow.message_payload ?? {};
    const messageText = typeof payload.text === "string"
      ? payload.text.trim()
      : typeof payload.message?.text === "string" ? payload.message.text.trim() : "";
    const messageFormat = typeof payload.format === "string"
      ? payload.format
      : typeof payload.message?.format === "string" ? payload.message.format : "text";
    const status = typeof payload.status === "string" ? payload.status : "";
    if (!messageText && !ALLOWED_STATUS.has(status)) return json({ error: "unsupported_message_payload" }, 400);
    if (messageText.length > 8000 || (messageText && messageFormat !== "text")) {
      return json({ error: "invalid_message_payload" }, 400);
    }

    // Unique(outbound_id) makes retries safe. A repeated call returns the same inbox item.
    let messageId: string | null = null;
    if (messageText) {
      const { data: inserted, error: insertError } = await admin.from("messages")
        .upsert({
          conversation_id: route.conversation_id,
          requester_id: route.requester_id,
          request_id: outboundRow.request_id,
          route_id: route.route_id,
          sender_type: "assistant",
          message_text: messageText,
          message_format: "text",
          outbound_id: outboundRow.outbound_id,
          delivery_status: "submitted",
        }, { onConflict: "outbound_id", ignoreDuplicates: true })
        .select("id")
        .maybeSingle();
      if (insertError) throw insertError;
      messageId = inserted?.id ?? null;
      if (!messageId) {
        const { data: existing, error: existingError } = await admin.from("messages")
          .select("id, conversation_id, requester_id, request_id, route_id, message_text")
          .eq("outbound_id", outboundRow.outbound_id)
          .maybeSingle();
        if (existingError) throw existingError;
        if (!existing || existing.conversation_id !== route.conversation_id
          || existing.requester_id !== route.requester_id || existing.request_id !== outboundRow.request_id
          || existing.route_id !== route.route_id || existing.message_text !== messageText) {
          return json({ error: "outbound_id_idempotency_conflict" }, 409);
        }
        messageId = existing.id;
      }
    }

    if (ALLOWED_STATUS.has(status)) {
      const { error: requestUpdateError } = await admin.from("website_requests")
        .update({ status }).eq("request_id", outboundRow.request_id);
      if (requestUpdateError) throw requestUpdateError;
      const { error: conversationUpdateError } = await admin.from("conversations")
        .update({ status }).eq("id", route.conversation_id).eq("requester_id", route.requester_id);
      if (conversationUpdateError) throw conversationUpdateError;
    }

    if (messageText || ALLOWED_STATUS.has(status)) {
      const notificationType = ALLOWED_STATUS.has(status) ? status : "message";
      const notificationTitle = status === "completed" ? "Request completed"
        : status === "partially_completed" ? "Request partially completed"
        : status === "processing" ? "Request update"
        : status === "failed" ? "Request failed"
        : status === "awaiting_clarification" ? "Clarification needed"
        : "New response";
      const { error: notificationError } = await admin.from("notifications").upsert({
        requester_id: route.requester_id,
        conversation_id: route.conversation_id,
        request_id: outboundRow.request_id,
        idempotency_key: `website-outbound:${outboundRow.outbound_id}:${notificationType}`,
        type: notificationType,
        title: notificationTitle,
        body: messageText || null,
      }, { onConflict: "requester_id,idempotency_key", ignoreDuplicates: true });
      if (notificationError) throw notificationError;
    }

    return json({ ok: true, outbound_id: outboundRow.outbound_id, message_id: messageId, status: status || null });
  } catch (error) {
    console.error("website_outbound_failed", error instanceof Error ? error.message : "unknown_error");
    return json({ error: "server_error" }, 500);
  }
});
