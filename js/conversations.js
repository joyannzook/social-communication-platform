import { supabase } from "./supabase-client.js";

export async function listConversations(userId) {
  const { data, error } = await supabase
    .from("conversations")
    .select("id, title, status, updated_at")
    .eq("requester_id", userId)
    .order("updated_at", { ascending: false });
  if (error) throw error;
  return data || [];
}

export async function createConversation(userId, title = "New conversation") {
  // A conversation is a container; request-specific routes are created only
  // when the first message is accepted by the trusted website intake RPC.
  const { data, error } = await supabase
    .from("conversations")
    .insert({ requester_id: userId, title, status: "received" })
    .select("id, title, status, updated_at")
    .single();
  if (error) throw error;
  return data;
}

export async function renameConversation(id, title) {
  const { error } = await supabase.from("conversations").update({ title }).eq("id", id);
  if (error) throw error;
}
