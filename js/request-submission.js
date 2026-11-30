import { callEdge } from "./supabase-client.js";
import { CONFIG } from "./config.js";

export function newClientRequestId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((value) => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function submitRequest({ conversationId, text, clientRequestId }) {
  const trimmed = String(text || "").trim();
  if (!trimmed) throw new Error("empty_message");
  if (trimmed.length > (CONFIG.MESSAGE_MAX_LENGTH || 8000)) throw new Error("message_too_long");
  if (!clientRequestId) throw new Error("client_request_id_required");

  return await callEdge("website-inbound", {
    conversation_id: conversationId,
    client_request_id: clientRequestId,
    message: { text: trimmed, format: "text" },
  });
}
