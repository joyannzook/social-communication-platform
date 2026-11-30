import { supabase } from "./supabase-client.js";

const $ = (selector) => document.querySelector(selector);

function showError(message) {
  const box = document.getElementById("login-error") || document.getElementById("register-error");
  if (!box) return;
  box.textContent = message || "";
  box.hidden = !message;
}

function friendlyAuthError(error) {
  const message = String(error?.message || "");
  if (/provider is not enabled|unsupported provider/i.test(message)) {
    return "Google sign-in is not enabled yet in Supabase Auth. Please check the Google provider settings.";
  }
  if (/redirect|url/i.test(message)) {
    return "The sign-in redirect URL is not allowed. Add this website's dashboard URL to Supabase Auth URL Configuration.";
  }
  return message || "Google sign-in could not be started. Please try again.";
}

// If a valid session already exists, continue to the dashboard.
(async () => {
  try {
    const { data, error } = await supabase.auth.getSession();
    if (!error && data.session) window.location.replace("/dashboard.html");
  } catch (error) {
    showError(friendlyAuthError(error));
  }
})();

// Google OAuth serves both sign-in and sign-up. Supabase creates the user
// on the first successful Google authentication.
const googleButton = $("#google-signin-btn");
if (googleButton) {
  googleButton.addEventListener("click", async () => {
    googleButton.disabled = true;
    const originalText = googleButton.textContent;
    googleButton.textContent = "Connecting to Google…";
    showError("");

    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/dashboard.html`,
        },
      });
      if (error) throw error;
    } catch (error) {
      showError(friendlyAuthError(error));
      googleButton.disabled = false;
      googleButton.textContent = originalText;
    }
  });
}
