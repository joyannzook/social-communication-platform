import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { CONFIG } from "./config.js";

if (CONFIG.SUPABASE_URL.includes("{{") || CONFIG.SUPABASE_ANON_KEY.includes("{{")) {
  console.error("Configuration placeholders are not filled in. See js/config.example.js.");
}

export const supabase = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

export async function getSession() {
  const { data } = await supabase.auth.getSession();
  return data.session;
}

export async function requireSession() {
  const s = await getSession();
  if (!s) { window.location.replace("/login.html"); throw new Error("no_session"); }
  return s;
}

export async function getCurrentUser() {
  const { data, error } = await supabase.auth.getUser();
  if (error) return null;
  return data.user;
}

export async function signOut() {
  await supabase.auth.signOut();
  window.location.replace("/login.html");
}

// Call an authenticated edge function.
export async function callEdge(fnName, body) {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) { window.location.replace("/login.html"); throw new Error("no_session"); }
  const url = `${CONFIG.SUPABASE_URL.replace(/\/+$/, "")}/functions/v1/${fnName}`;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${session.access_token}`,
      "apikey": CONFIG.SUPABASE_ANON_KEY,
    },
    body: JSON.stringify(body),
  });
  if (res.status === 401) { window.location.replace("/login.html"); throw new Error("session_expired"); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(json.error || "request_failed"), { status: res.status, detail: json });
  return json;
}
