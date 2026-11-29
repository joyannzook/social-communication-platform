import { supabase } from "./supabase-client.js";

export async function listMessages(conversationId) {
  const { data, error } = await supabase
    .from("messages")
    .select("id, conversation_id, sender_type, message_text, message_format, delivery_status, created_at, request_id")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true });
  if (error) throw error;
  return data || [];
}

export async function insertLocalUserMessage({ conversationId, text, clientMessageId, requestId, routeId, userId }) {
  const { data, error } = await supabase.from("messages").insert({
    conversation_id: conversationId,
    requester_id: userId,
    request_id: requestId,
    route_id: routeId,
    sender_type: "user",
    message_text: text,
    message_format: "text",
    client_message_id: clientMessageId,
    delivery_status: "pending",
  }).select().single();
  if (error) throw error;
  return data;
}
