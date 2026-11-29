// SM-00C-OUT adapter (website channel).
// Called by the Activepieces outbound flow. Inserts system/assistant messages
// into the correct conversation and updates request status. Realtime then
// pushes the change to the authenticated user's browser.

import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, x-outbound-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // Shared secret auth — do not allow anonymous callers.
  const expected = Deno.env.get("SM_00C_OUTBOUND_SECRET") ?? "";
  const got = req.headers.get("X-Outbound-Secret") ?? "";
  if (!expected || got !== expected) return json({ error: "unauthorized" }, 401);

  try {
    const body = await req.json().catch(() => ({}));
    const {
      event_type,
      request_id,
      route_id,
      conversation_id: conv_id_body,
      requester_id,
      message,
      status,
    } = body ?? {};

    if (!event_type) return json({ error: "missing_event_type" }, 400);

    const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
    const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const admin = createClient(SUPABASE_URL, SERVICE_KEY);

    // Resolve conversation: prefer explicit conversation_id, else route_id.
    let conversation: { id: string; requester_id: string; route_id: string } | null = null;
    if (conv_id_body) {
      const { data } = await admin.from("conversations")
        .select("id, requester_id, route_id").eq("id", conv_id_body).maybeSingle();
      conversation = data ?? null;
    } else if (route_id) {
      const { data } = await admin.from("conversations")
        .select("id, requester_id, route_id").eq("route_id", route_id).maybeSingle();
      conversation = data ?? null;
    }
    if (!conversation) return json({ error: "conversation_not_found" }, 404);

    // Ownership assertion
    if (requester_id && requester_id !== conversation.requester_id) {
      return json({ error: "requester_mismatch" }, 403);
    }

    // Update request status (or create row if listener acts first)
    if (status) {
      await admin.from("website_requests")
        .upsert({
          request_id,
          conversation_id: conversation.id,
          requester_id: conversation.requester_id,
          route_id: conversation.route_id,
          status,
          origin_channel: "website",
          updated_at: new Date().toISOString(),
        }, { onConflict: "request_id" });

      await admin.from("conversations")
        .update({ status })
        .eq("id", conversation.id);

      // Notify user for impactful status changes.
      if (["completed", "failed", "awaiting_clarification"].includes(status)) {
        const labels = {
          completed: "Request completed",
          failed: "Request failed",
          awaiting_clarification: "Clarification needed",
        } as Record<string, string>;
        await admin.from("notifications").insert({
          requester_id: conversation.requester_id,
          conversation_id: conversation.id,
          request_id,
          type: status,
          title: labels[status] ?? "Request update",
          body: message?.text ?? null,
        });
      }
    }

    // Insert message if the envelope carries one.
    if (message?.text) {
      const sender_type = body.sender_type === "system" ? "system" : "assistant";
      await admin.from("messages").insert({
        conversation_id: conversation.id,
        requester_id: conversation.requester_id,
        request_id,
        route_id: conversation.route_id,
        sender_type,
        message_text: String(message.text),
        message_format: message.format ?? "text",
        delivery_status: "delivered",
      });
    }

    return json({ ok: true });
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
