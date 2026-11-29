import { supabase } from "./supabase-client.js";

const $ = (s) => document.querySelector(s);

function showError(id, msg) {
  const box = document.getElementById(id);
  if (!box) return;
  box.textContent = msg;
  box.hidden = !msg;
}

function showInfo(id, msg) {
  const box = document.getElementById(id);
  if (!box) return;
  box.textContent = msg;
  box.hidden = !msg;
}

// If already signed in, bounce to dashboard.
(async () => {
  const { data } = await supabase.auth.getSession();
  if (data.session) window.location.replace("/dashboard.html");
})();

// ---------- Login ----------
const loginForm = $("#login-form");
if (loginForm) {
  loginForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#login-btn");
    btn.disabled = true; btn.textContent = "Signing in…";
    showError("login-error", "");
    const fd = new FormData(loginForm);
    const email = String(fd.get("email") || "").trim();
    const password = String(fd.get("password") || "");
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    btn.disabled = false; btn.textContent = "Sign in";
    if (error) { showError("login-error", friendlyAuthError(error)); return; }
    window.location.replace("/dashboard.html");
  });
}

const resetLink = $("#reset-link");
if (resetLink) {
  resetLink.addEventListener("click", async (e) => {
    e.preventDefault();
    const email = prompt("Enter your account email to receive a reset link:");
    if (!email) return;
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/login.html`,
    });
    alert(error ? friendlyAuthError(error) : "If that address exists, a reset email has been sent.");
  });
}

// ---------- Registration ----------
const registerForm = $("#register-form");
if (registerForm) {
  registerForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = $("#register-btn");
    showError("register-error", "");
    showInfo("register-info", "");

    const fd = new FormData(registerForm);
    const display_name = String(fd.get("display_name") || "").trim();
    const email = String(fd.get("email") || "").trim();
    const password = String(fd.get("password") || "");
    const confirm = String(fd.get("password_confirm") || "");

    if (password !== confirm) { showError("register-error", "Passwords do not match."); return; }
    if (password.length < 8) { showError("register-error", "Password must be at least 8 characters."); return; }

    btn.disabled = true; btn.textContent = "Creating…";
    const { data, error } = await supabase.auth.signUp({
      email, password,
      options: { data: { display_name } },
    });
    btn.disabled = false; btn.textContent = "Create account";

    if (error) { showError("register-error", friendlyAuthError(error)); return; }

    if (data.session) {
      window.location.replace("/dashboard.html");
    } else {
      showInfo("register-info", "Check your inbox to confirm your email address, then sign in.");
      registerForm.reset();
    }
  });
}

function friendlyAuthError(err) {
  const m = String(err?.message || "").toLowerCase();
  if (m.includes("invalid login")) return "Incorrect email or password.";
  if (m.includes("email not confirmed")) return "Please confirm your email before signing in.";
  if (m.includes("already registered") || m.includes("user already")) return "An account with that email already exists.";
  if (m.includes("password")) return "Password does not meet requirements.";
  return err?.message || "Something went wrong. Please try again.";
}
