// Website inbound adapter (SM-00C).
// Authenticates the user, atomically persists the submission, then attempts
// at-least-once delivery from the durable handoff table to Activepieces.

import { serve } from "https://deno.land/std@0.208.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const MAX_LEN = 8000;
const allowedOrigins = (Deno.env.get("WEBSITE_ALLOWED_ORIGINS") ?? "")
  .split(",").map((value) => value.trim()).filter(Boolean);

function headersFor(origin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, x-client-info, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
  };
  if (origin && allowedOrigins.includes(origin)) headers["Access-Control-Allow-Origin"] = origin;
  return headers;
}

function json(data: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(data), { status, headers: headersFor(origin) });
}

serve(async (req) => {
  const origin = req.headers.get("Origin");
  if (origin && !allowedOrigins.includes(origin)) return json({ error: "origin_not_allowed" }, 403, null);
  if (req.method === "OPTIONS") return new Response("ok", { status: 204, headers: headersFor(origin) });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405, origin);

  try {
    const authorization = req.headers.get("Authorization") ?? "";
    const tokenMatch = authorization.match(/^Bearer\s+(.+)$/i);
    if (!tokenMatch) return json({ error: "unauthorized" }, 401, origin);

    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceKey) {
      return json({ error: "server_configuration_error" }, 500, origin);
    }

    const userClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const { data: authData, error: authError } = await userClient.auth.getUser(tokenMatch[1]);
    if (authError || !authData.user) return json({ error: "unauthorized" }, 401, origin);

    const body = await req.json().catch(() => null);
    const conversationId = typeof body?.conversation_id === "string" ? body.conversation_id : "";
    const clientRequestId = typeof body?.client_request_id === "string" ? body.client_request_id : "";
    const messageText = typeof body?.message?.text === "string" ? body.message.text.trim() : "";
    const messageFormat = body?.message?.format ?? "text";

    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(conversationId)
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(clientRequestId)
      || !messageText || messageFormat !== "text") {
      return json({ error: "invalid_payload" }, 400, origin);
    }
    if (messageText.length > MAX_LEN) return json({ error: "message_too_long" }, 400, origin);

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });

    // One database transaction creates/retrieves request, route, message and handoff.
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

    const webhookUrl = Deno.env.get("SM_00C_WEBHOOK_URL");
    const webhookSecret = Deno.env.get("SM_00C_WEBHOOK_SECRET");
    const acceptedHandoffs = new Set<string>();

    // If the gateway is not configured yet, leave the durable handoff queued.
    // A scheduled dispatcher can later drain the same table without resubmitting the message.
    if (webhookUrl && webhookSecret) {
      const worker = `website-inbound:${crypto.randomUUID()}`;
      const { data: claimed, error: claimError } = await admin.rpc("sm_website_claim_inbound_handoff", {
        p_worker: worker,
        p_limit: 10,
        p_lease_seconds: 90,
      });

      if (claimError) {
        console.error("website_handoff_claim_failed", claimError.message);
      } else {
        for (const handoff of (claimed ?? [])) {
          let wasAccepted = false;
          let errorPayload: Record<string, unknown> | null = null;
          try {
            const response = await fetch(webhookUrl, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Webhook-Secret": webhookSecret,
              },
              body: JSON.stringify(handoff.handoff_payload),
              signal: AbortSignal.timeout(15000),
            });
            wasAccepted = response.ok;
            if (!response.ok) errorPayload = { code: "gateway_http_error", status: response.status };
          } catch (error) {
            errorPayload = { code: "gateway_network_error" };
          }

          const { error: finishError } = await admin.rpc("sm_website_finish_inbound_handoff", {
            p_handoff_id: handoff.handoff_id,
            p_worker: worker,
            p_accepted: wasAccepted,
            p_error: errorPayload,
          });
          if (finishError) {
            console.error("website_handoff_finish_failed", finishError.message);
          } else if (wasAccepted) {
            acceptedHandoffs.add(handoff.handoff_id);
          }
        }
      }
    }

    const isAccepted = acceptedHandoffs.has(accepted.handoff_id);
    return json({
      message_id: accepted.message_id,
      request_id: accepted.request_id,
      external_request_id: accepted.external_request_id,
      route_id: accepted.route_id,
      handoff_id: accepted.handoff_id,
      handoff_status: isAccepted ? "accepted" : accepted.handoff_status,
      delivery_status: isAccepted ? "submitted" : accepted.delivery_status,
      duplicate: accepted.duplicate,
    }, 202, origin);
  } catch (error) {
    console.error("website_inbound_unexpected_error", error instanceof Error ? error.message : "unknown_error");
    return json({ error: "server_error" }, 500, req.headers.get("Origin"));
  }
});
