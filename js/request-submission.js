import { callEdge } from "./supabase-client.js";
import { CONFIG } from "./config.js";

export function newClientMessageId() {
  return (crypto.randomUUID && crypto.randomUUID()) || `cmid-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export async function submitRequest({ conversationId, text }) {
  const client_message_id = newClientMessageId();
  const trimmed = String(text || "").trim();
  if (!trimmed) throw new Error("empty_message");
  if (trimmed.length > (CONFIG.MESSAGE_MAX_LENGTH || 8000)) throw new Error("message_too_long");

  const res = await callEdge("website-inbound", {
    conversation_id: conversationId,
    text: trimmed,
    client_message_id,
  });
  return { ...res, client_message_id, text: trimmed };
}
