export function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") n.className = v;
    else if (k === "dataset") Object.assign(n.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else if (v === true) n.setAttribute(k, "");
    else if (v !== false && v != null) n.setAttribute(k, v);
  }
  for (const c of children) if (c != null) n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return n;
}

export function escapeText(s) { return String(s ?? ""); } // safe because we use textContent

export function fmtTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { month: "short", day: "numeric" });
}

export function toast(message, kind = "info", ms = 3600) {
  const stack = document.getElementById("toast-stack");
  if (!stack) return;
  const t = el("div", { class: `toast ${kind}` }, message);
  stack.append(t);
  setTimeout(() => t.remove(), ms);
}

export function statusLabel(status) {
  const map = {
    received: "Request received",
    accepted: "Request accepted",
    processing: "Processing",
    awaiting_clarification: "Awaiting clarification",
    awaiting_approval: "Awaiting your approval",
    completed: "Completed",
    partially_completed: "Partially completed",
    failed: "Failed",
    cancelled: "Cancelled",
  };
  return map[status] || status || "—";
}

export function statusBadge(status) {
  if (!status) return "";
  return `<span class="status-badge ${status}">${statusLabel(status)}</span>`;
}
