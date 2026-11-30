import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const EXPECTED_TOKEN_SHA256 = "1a5a359f28c64f7dc0f88a412a9e1c4c2a76cedb3a66a594b9c31ef5aeed2a9b";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  const supplied = req.headers.get("x-sm-listener-token") ?? "";
  if (!constantTimeHexEqual(await sha256Hex(supplied), EXPECTED_TOKEN_SHA256)) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }

  let input: unknown;
  try { input = await req.json(); }
  catch { return json({ ok: false, error: "invalid_json" }, 400); }

  const wrapper = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const event = (wrapper.p_event ?? wrapper.event ?? input) as Record<string, unknown>;
  if (!event || typeof event !== "object" || Array.isArray(event)) {
    return json({ ok: false, error: "event_must_be_object" }, 400);
  }
  if (typeof event.request_id !== "string" || !event.request_id.trim() ||
      typeof event.event_type !== "string" || !event.event_type.trim() ||
      typeof event.source_flow_id !== "string" || !event.source_flow_id.trim()) {
    return json({ ok: false, error: "missing_required_event_fields" }, 400);
  }

  const projectUrl = Deno.env.get("SUPABASE_URL");
  if (!projectUrl) return json({ ok: false, error: "supabase_url_unavailable" }, 500);

  let apiKey = "";
  let isLegacy = false;
  const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (secretKeysRaw) {
    try {
      const keys = JSON.parse(secretKeysRaw);
      apiKey = String(keys.default ?? "");
    } catch { /* try legacy key below */ }
  }
  if (!apiKey) {
    apiKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    isLegacy = Boolean(apiKey);
  }
  if (!apiKey) return json({ ok: false, error: "server_database_credential_unavailable" }, 500);

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "apikey": apiKey,
  };
  if (isLegacy) headers["Authorization"] = `Bearer ${apiKey}`;

  let response: Response;
  try {
    response = await fetch(`${projectUrl}/rest/v1/rpc/sm_record_flow_event`, {
      method: "POST",
      headers,
      body: JSON.stringify({ p_event: event }),
    });
  } catch {
    return json({ ok: false, error: "database_rpc_unreachable" }, 502);
  }

  const responseText = await response.text();
  let result: unknown;
  try { result = responseText ? JSON.parse(responseText) : null; }
  catch { result = { raw: responseText.slice(0, 1000) }; }

  if (!response.ok) {
    return json({ ok: false, error: "database_rpc_failed", status: response.status, details: result }, 502);
  }

  const notificationEvents = new Set([
    "request_accepted",
    "processor_started",
    "buffer_processing_started",
    "archive_pipeline_started",
    "request_reconciled",
    "request_failed",
    "processor_failed",
  ]);
  let websiteNotification: unknown = null;
  if (notificationEvents.has(String(event.event_type ?? ""))) {
    let notificationResponse: Response;
    try {
      notificationResponse = await fetch(`${projectUrl}/rest/v1/rpc/sm_website_enqueue_event_reply`, {
        method: "POST",
        headers,
        body: JSON.stringify({ p_event: event }),
      });
    } catch {
      return json({ ok: false, error: "website_notification_rpc_unreachable" }, 502);
    }
    const notificationText = await notificationResponse.text();
    try { websiteNotification = notificationText ? JSON.parse(notificationText) : null; }
    catch { websiteNotification = { raw: notificationText.slice(0, 1000) }; }
    if (!notificationResponse.ok) {
      return json({
        ok: false, error: "website_notification_rpc_failed",
        status: notificationResponse.status, details: websiteNotification,
      }, 502);
    }
  }

  return json({ ok: true, accepted: true, result, website_notification: websiteNotification }, 202);
});
