import { supabase } from "./supabase-client.js";

export async function listUnread(userId) {
  const { data } = await supabase
    .from("notifications")
    .select("id, conversation_id, request_id, type, title, body, read, created_at")
    .eq("requester_id", userId)
    .eq("read", false)
    .order("created_at", { ascending: false });
  return data || [];
}

export async function markRead(id) {
  await supabase.from("notifications").update({ read: true }).eq("id", id);
}
