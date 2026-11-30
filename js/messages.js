import { supabase } from "./supabase-client.js";

// Messages are server-written. The browser can only read rows allowed by RLS.
export async function listMessages(conversationId) {
  const { data, error } = await supabase
    .from("messages")
    .select("id, conversation_id, sender_type, message_text, message_format, delivery_status, created_at, request_id, route_id, outbound_id")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw error;
  return data || [];
}
