// SM-00C INBOUND adapter (website channel).
// Verifies the authenticated user, persists the message + request identity,
// and forwards the standard envelope to the existing SM-00C Activepieces webhook.

import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": Deno.env.get("WEBSITE_ALLOWED_ORIGINS") ?? "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const MAX_LEN = parseInt(Deno.env.get("MESSAGE_MAX_LENGTH") ?? "8000", 10);

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  try {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "unauthorized" }, 401);

    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
    const SM00C_URL = Deno.env.get("SM_00C_WEBHOOK_URL");
    const SM00C_SECRET = Deno.env.get("SM_00C_WEBHOOK_SECRET") ?? "";

    if (!SM00C_URL) return json({ error: "gateway_not_configured" }, 500);

    // Verify the user with their own token (never trust body-supplied identity).
    const userClient = createClient(SUPABASE_URL, ANON_KEY, {
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: ud, error: ue } = await userClient.auth.getUser();
    if (ue || !ud.user) return json({ error: "unauthorized" }, 401);
    const requesterId = ud.user.id;

    const body = await req.json().catch(() => ({}));
    const conversation_id = body.conversation_id;
    const text = typeof body.text === "string" ? body.text : "";
    const client_message_id = typeof body.client_message_id === "string" ? body.client_message_id : "";

    if (!conversation_id || !client_message_id || !text.trim()) {
      return json({ error: "missing_fields" }, 400);
    }
    if (text.length > MAX_LEN) return json({ error: "message_too_long" }, 400);

    const admin = createClient(SUPABASE_URL, SERVICE_KEY);

    // Ownership check
    const { data: conv, error: ce } = await admin
      .from("conversations")
      .select("id, requester_id, route_id")
      .eq("id", conversation_id)
      .single();
    if (ce || !conv) return json({ error: "conversation_not_found" }, 404);
    if (conv.requester_id !== requesterId) return json({ error: "forbidden" }, 403);
    if (!conv.route_id) return json({ error: "route_missing" }, 409);

    // Idempotency: same client_message_id returns existing record.
    const { data: existing } = await admin
      .from("messages")
      .select("id, request_id, delivery_status")
      .eq("conversation_id", conversation_id)
      .eq("client_message_id", client_message_id)
      .maybeSingle();
    if (existing) {
      return json({
        message_id: existing.id,
        request_id: existing.request_id,
        delivery_status: existing.delivery_status,
        duplicate: true,
      });
    }

    const request_id = crypto.randomUUID();
    const received_at = new Date().toISOString();

    // Persist user message
    const { data: msg, error: me } = await admin.from("messages").insert({
      conversation_id,
      requester_id: requesterId,
      request_id,
      route_id: conv.route_id,
      sender_type: "user",
      message_text: text,
      message_format: "text",
      client_message_id,
      delivery_status: "pending",
    }).select("id").single();
    if (me) { console.error(me); return json({ error: "db_error" }, 500); }

    // Persist request lifecycle record
    await admin.from("website_requests").insert({
      request_id,
      conversation_id,
      requester_id: requesterId,
      route_id: conv.route_id,
      client_message_id,
      status: "received",
      origin_channel: "website",
    });

    // Build standard inbound envelope
    const envelope = {
      schema_version: "1.0",
      event_type: "USER_MESSAGE",
      request_id,
      client_request_id: client_message_id,
      origin: {
        channel: "website",
        receiver_flow: "SM-00C",
        requester_id: requesterId,
        conversation_id,
        provider_message_id: client_message_id,
        route_id: conv.route_id,
      },
      message: { text, format: "text" },
      received_at,
    };

    // Forward to SM-00C
    let delivery_status: "submitted" | "failed" = "submitted";
    try {
      const r = await fetch(SM00C_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Webhook-Secret": SM00C_SECRET,
        },
        body: JSON.stringify(envelope),
      });
      if (!r.ok) {
        console.error("SM-00C responded", r.status, await r.text().catch(() => ""));
        delivery_status = "failed";
      }
    } catch (err) {
      console.error("SM-00C forward failed", err);
      delivery_status = "failed";
    }

    await admin.from("messages").update({ delivery_status }).eq("id", msg.id);

    // First message becomes the conversation title if it's still the default.
    if ((conv as any).title === "New conversation" || !(conv as any).title) {
      const derived = text.trim().slice(0, 60);
      await admin.from("conversations").update({ title: derived }).eq("id", conversation_id);
    }

    return json({ message_id: msg.id, request_id, delivery_status });
  } catch (err) {
    console.error(err);
    return json({ error: "server_error" }, 500);
  }
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}
