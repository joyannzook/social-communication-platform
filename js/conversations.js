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
  // Create a route first (idempotent helper in DB).
  const { data: routeId, error: routeErr } = await supabase
    .rpc("sm_website_get_or_create_route", { p_user_id: userId });
  if (routeErr) throw routeErr;

  const { data, error } = await supabase
    .from("conversations")
    .insert({ requester_id: userId, title, status: "received", route_id: routeId })
    .select("id, title, status, updated_at, route_id")
    .single();
  if (error) throw error;
  return data;
}

export async function renameConversation(id, title) {
  const { error } = await supabase.from("conversations").update({ title }).eq("id", id);
  if (error) throw error;
}

export async function deleteConversation(id) {
  const { error } = await supabase.from("conversations").delete().eq("id", id);
  if (error) throw error;
}
