import { supabase, requireSession, getCurrentUser, signOut } from "./supabase-client.js";
import { CONFIG } from "./config.js";
import { el, fmtTime, toast, statusLabel, statusBadge } from "./ui.js";
import { listConversations, createConversation } from "./conversations.js";
import { listMessages } from "./messages.js";
import { submitRequest, newClientRequestId } from "./request-submission.js";
import { subscribeConversation, subscribeConversationList } from "./realtime.js";

const state = {
  user: null,
  conversations: [],
  activeId: null,
  unsubscribeConv: null,
  unsubscribeList: null,
  sending: false,
  pendingSubmission: null,
  rendered: new Set(),   // message ids already in DOM
  lastMessages: [],
};

// ------------ Boot ------------
const session = await requireSession();
state.user = await getCurrentUser();
if (!state.user) { window.location.replace("/login.html"); }

await ensureProfile(state.user);

// Profile UI
document.getElementById("profile-name").textContent =
  state.user.user_metadata?.display_name || state.user.email.split("@")[0];
document.getElementById("profile-email").textContent = state.user.email;
document.getElementById("profile-avatar").textContent =
  (state.user.user_metadata?.display_name || state.user.email)[0].toUpperCase();

// ------------ Conversations ------------
async function refreshConversations() {
  try {
    state.conversations = await listConversations(state.user.id);
    renderConversationList();
  } catch (e) {
    console.error(e);
    toast("Could not load conversations.", "error");
  }
}

function renderConversationList() {
  const list = document.getElementById("conversation-list");
  list.innerHTML = "";
  const q = (document.getElementById("conversation-search").value || "").toLowerCase().trim();
  const filtered = state.conversations.filter(c => !q || c.title.toLowerCase().includes(q));

  if (!filtered.length) {
    list.append(el("div", { class: "empty-hint" },
      q ? "No matches." : "No conversations yet."));
    return;
  }

  for (const c of filtered) {
    const item = el("button", {
      class: `conversation-item${c.id === state.activeId ? " active" : ""}`,
      onClick: () => openConversation(c.id),
    },
      el("div", { class: "title" }, c.title || "Conversation"),
      el("div", { class: "meta" },
        el("span", {}, statusLabel(c.status)),
        el("span", {}, fmtTime(c.updated_at)),
      ),
    );
    list.append(item);
  }
}

// ------------ Open conversation ------------
async function openConversation(id) {
  state.activeId = id;
  state.rendered = new Set();
  document.getElementById("messages-empty").hidden = true;
  document.getElementById("messages").innerHTML = "";
  renderConversationList();
  closeDrawer();

  // Cancel previous subscription
  if (state.unsubscribeConv) state.unsubscribeConv();

  const conv = state.conversations.find(c => c.id === id);
  document.getElementById("chat-title").textContent = conv?.title || "Conversation";
  updateChatStatus(conv?.status);

  // Load existing messages
  try {
    const msgs = await listMessages(id);
    for (const m of msgs) appendMessage(m);
    scrollToBottom();
  } catch (e) {
    console.error(e);
    toast("Could not load messages.", "error");
  }

  // Subscribe to updates
  state.unsubscribeConv = subscribeConversation({
    conversationId: id,
    onMessage: (m) => { appendMessage(m); refreshConversations(); },
    onConversationUpdate: (c) => {
      const i = state.conversations.findIndex(x => x.id === c.id);
      if (i >= 0) state.conversations[i] = { ...state.conversations[i], ...c };
      updateChatStatus(c.status);
      renderConversationList();
    },
    onStatus: (s) => {
      const banner = document.getElementById("connection-banner");
      banner.hidden = (s === "SUBSCRIBED");
    },
  });

  // Restore draft
  const draft = localStorage.getItem(`draft:${id}`) || "";
  const input = document.getElementById("composer-input");
  input.value = draft;
  autosize(input);
}

function updateChatStatus(status) {
  const el$ = document.getElementById("chat-status");
  if (!status) { el$.innerHTML = ""; return; }
  el$.innerHTML = statusBadge(status);
}

// ------------ Messages ------------
function classifyMessage(m) {
  // Heuristic: assistant messages may include explicit markers.
  // Prefer server-provided role; fall back to text prefix markers.
  const t = (m.message_text || "").toLowerCase();
  let kind = m.sender_type;
  let extra = "";
  if (m.sender_type === "system" || m.sender_type === "assistant") {
    if (t.includes("[clarification]") || t.includes("need more information")) extra = "clarification";
    else if (t.includes("[error]") || m.delivery_status === "failed") extra = "error";
    else if (t.includes("[completed]") || t.includes("completed successfully")) extra = "completion";
  }
  return { kind, extra };
}

function appendMessage(m) {
  if (!m || !m.id) return;
  if (state.rendered.has(m.id)) return;
  state.rendered.add(m.id);

  const { kind, extra } = classifyMessage(m);
  const meta = el("div", { class: "msg-meta" },
    el("span", {}, fmtTime(m.created_at)),
    kind === "user" ? el("span", { class: `delivery ${m.delivery_status}` }, m.delivery_status) : null,
  );

  const bubble = el("div", { class: "bubble" }, m.message_text);
  const node = el("div", { class: `msg ${kind} ${extra}`.trim() }, bubble, meta);

  const container = document.getElementById("messages");
  container.append(node);
  scrollToBottom();
}

function scrollToBottom() {
  const c = document.getElementById("messages");
  c.scrollTop = c.scrollHeight;
}

// ------------ Composer ------------
const composer = document.getElementById("composer");
const input = document.getElementById("composer-input");
const sendBtn = document.getElementById("send-btn");
const sendLabel = document.getElementById("send-label");

// Keep the app's visible height synchronized with the on-screen viewport.
// Mobile browsers shrink VisualViewport when the software keyboard opens.
const visualViewport = window.visualViewport;

function syncVisualViewport() {
  if (!visualViewport) return;
  const height = Math.max(0, visualViewport.height);
  const offsetTop = Math.max(0, visualViewport.offsetTop);
  document.documentElement.style.setProperty("--visual-viewport-height", `${height}px`);
  document.documentElement.style.setProperty("--visual-viewport-offset-top", `${offsetTop}px`);
}

function refreshComposerLayout() {
  syncVisualViewport();
  // Let the browser finish its viewport/layout update before measuring the textarea.
  window.requestAnimationFrame(() => {
    autosize(input);
  });
}

if (visualViewport) {
  visualViewport.addEventListener("resize", refreshComposerLayout);
  visualViewport.addEventListener("scroll", syncVisualViewport);
}
window.addEventListener("resize", refreshComposerLayout);
window.addEventListener("orientationchange", () => {
  window.requestAnimationFrame(refreshComposerLayout);
});

function autosize(ta) {
  const viewportHeight = visualViewport?.height || window.innerHeight;
  const maxHeight = Math.max(112, Math.min(220, Math.floor(viewportHeight * 0.32)));
  ta.style.height = "auto";
  ta.style.height = Math.min(ta.scrollHeight, maxHeight) + "px";
  ta.style.overflowY = ta.scrollHeight > maxHeight ? "auto" : "hidden";
}

syncVisualViewport();

input.addEventListener("input", () => {
  autosize(input);
  if (state.activeId) localStorage.setItem(`draft:${state.activeId}`, input.value);
});

// Reposition the composer immediately on focus, not only after the first keystroke.
input.addEventListener("focus", () => {
  refreshComposerLayout();
  window.requestAnimationFrame(() => {
    syncVisualViewport();
    autosize(input);
  });
});

input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    composer.requestSubmit();
  }
});

composer.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (state.sending) return;
  if (!state.activeId) { toast("Start or select a conversation first.", "warning"); return; }

  const text = input.value.trim();
  if (!text) return;
  if (text.length > (CONFIG.MESSAGE_MAX_LENGTH || 8000)) {
    toast("Message is too long.", "warning"); return;
  }

  const conversationId = state.activeId;
  const storageKey = `pending-submission:${conversationId}`;
  let persisted = null;
  try { persisted = JSON.parse(localStorage.getItem(storageKey) || "null"); } catch { persisted = null; }

  let pending = state.pendingSubmission;
  if (!pending || pending.conversationId !== conversationId || pending.text !== text) {
    if (persisted?.text === text && persisted?.clientRequestId) {
      pending = { conversationId, text, clientRequestId: persisted.clientRequestId, node: null };
    } else {
      pending = { conversationId, text, clientRequestId: newClientRequestId(), node: null };
    }
  }
  state.pendingSubmission = pending;
  localStorage.setItem(storageKey, JSON.stringify({
    text: pending.text,
    clientRequestId: pending.clientRequestId,
  }));

  state.sending = true;
  sendBtn.disabled = true;
  sendLabel.textContent = "Sending…";

  let pendingNode = pending.node;
  if (!pendingNode || !pendingNode.isConnected) {
    pendingNode = el("div", { class: "msg user" },
      el("div", { class: "bubble" }, text),
      el("div", { class: "msg-meta" }, el("span", { class: "delivery pending" }, "sending")),
    );
    document.getElementById("messages").append(pendingNode);
    pending.node = pendingNode;
  } else {
    pendingNode.querySelector(".delivery").className = "delivery pending";
    pendingNode.querySelector(".delivery").textContent = "sending";
  }

  scrollToBottom();
  input.value = "";
  autosize(input);
  localStorage.removeItem(`draft:${conversationId}`);

  try {
    const res = await submitRequest({
      conversationId,
      text,
      clientRequestId: pending.clientRequestId,
    });

    pendingNode.remove();
    state.pendingSubmission = null;
    localStorage.removeItem(storageKey);

    // Replace the optimistic bubble with authoritative persisted history.
    try {
      const authoritative = await listMessages(conversationId);
      if (state.activeId === conversationId) {
        state.rendered = new Set();
        document.getElementById("messages").innerHTML = "";
        for (const message of authoritative) appendMessage(message);
      }
    } catch (historyError) {
      console.error("Could not refresh persisted message history", historyError);
      toast("Your message was accepted, but the conversation history could not be refreshed yet.", "warning");
    }

    if (res.handoff_status === "dead_letter") {
      toast("Message was saved, but the gateway handoff exhausted its retry limit.", "error");
    } else if (res.handoff_status !== "accepted") {
      toast("Message saved. It is waiting for the automation gateway handoff.", "warning");
    }
    refreshConversations();
  } catch (err) {
    console.error(err);
    pendingNode.querySelector(".delivery").className = "delivery failed";
    pendingNode.querySelector(".delivery").textContent = "failed";
    toast(userFacingError(err), "error");
    if (state.activeId === conversationId) {
      if (!input.value) input.value = text;
      localStorage.setItem(`draft:${conversationId}`, text);
      autosize(input);
    }
    // Keep the same client_request_id for a retry of this exact submission.
  } finally {
    state.sending = false;
    sendBtn.disabled = false;
    sendLabel.textContent = "Send";
  }
});
function userFacingError(err) {
  const m = String(err?.message || "");
  if (m === "session_expired") return "Your session has expired. Please sign in again.";
  if (m === "empty_message") return "Please type a message first.";
  if (m === "message_too_long") return "That message is too long.";
  if (err?.status === 403) return "You don't have access to that conversation.";
  if (err?.status === 400) return "That message could not be submitted.";
  return "Your message could not be sent. Please try again.";
}

// ------------ New conversation ------------
document.getElementById("new-conversation").addEventListener("click", async () => {
  try {
    const conv = await createConversation(state.user.id);
    state.conversations.unshift(conv);
    renderConversationList();
    await openConversation(conv.id);
    document.getElementById("composer-input").focus();
  } catch (e) {
    console.error(e);
    toast("Could not create a conversation.", "error");
  }
});

// ------------ Search ------------
document.getElementById("conversation-search").addEventListener("input", renderConversationList);

// ------------ Sign-out ------------
document.getElementById("sign-out").addEventListener("click", () => signOut());

// ------------ Drawer ------------
function openDrawer() { document.getElementById("app").dataset.drawer = "open"; }
function closeDrawer() { document.getElementById("app").dataset.drawer = "closed"; }
document.getElementById("drawer-open").addEventListener("click", openDrawer);
document.getElementById("drawer-close").addEventListener("click", closeDrawer);

// ------------ Profile bootstrap ------------
async function ensureProfile(user) {
  const { data: existing } = await supabase
    .from("profiles").select("id, display_name").eq("id", user.id).maybeSingle();
  if (!existing) {
    await supabase.from("profiles").insert({
      id: user.id,
      display_name: user.user_metadata?.display_name || user.email.split("@")[0],
      email: user.email,
    });
  }
}

// ------------ Initial load ------------
await refreshConversations();
state.unsubscribeList = subscribeConversationList({
  userId: state.user.id,
  onChange: () => refreshConversations(),
});

document.getElementById("app").dataset.state = "ready";
document.getElementById("app").dataset.drawer = "closed";
