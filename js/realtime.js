import { supabase } from "./supabase-client.js";

// Subscribe to new messages + status changes for a single conversation.
// Returns a cleanup function.
export function subscribeConversation({ conversationId, onMessage, onConversationUpdate, onStatus }) {
  const channel = supabase
    .channel(`conv:${conversationId}`)
    .on("postgres_changes",
      { event: "INSERT", schema: "public", table: "messages", filter: `conversation_id=eq.${conversationId}` },
      (payload) => onMessage && onMessage(payload.new))
    .on("postgres_changes",
      { event: "UPDATE", schema: "public", table: "messages", filter: `conversation_id=eq.${conversationId}` },
      (payload) => onMessage && onMessage(payload.new))
    .on("postgres_changes",
      { event: "UPDATE", schema: "public", table: "conversations", filter: `id=eq.${conversationId}` },
      (payload) => onConversationUpdate && onConversationUpdate(payload.new))
    .subscribe((status) => onStatus && onStatus(status));

  return () => { supabase.removeChannel(channel); };
}

export function subscribeConversationList({ userId, onChange }) {
  const channel = supabase
    .channel(`convs:${userId}`)
    .on("postgres_changes",
      { event: "*", schema: "public", table: "conversations", filter: `requester_id=eq.${userId}` },
      (payload) => onChange && onChange(payload))
    .subscribe();
  return () => { supabase.removeChannel(channel); };
}
