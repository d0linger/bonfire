// The new password an account sets before it opens anything, once its temporary one was accepted.
import { esc } from "./workplace.js";
import { reach, refusal } from "./reach.js";

export function checkPassword(value) {
  const bytes = new TextEncoder().encode(value).length;
  if (bytes < 14 || bytes > 72) throw Error("The password must be 14 to 72 bytes long.");
}
export const accountField = (text, name, type, value = "", attrs = "") =>
  "<label>" +
  text +
  '<input name="' +
  name +
  '" type="' +
  type +
  '" value="' +
  esc(value) +
  '" ' +
  attrs +
  "/></label>";

export function mountPasswordChange(host, ticket, onDone) {
  const root = document.createElement("div");
  root.className = "auth-card";
  root.innerHTML =
    '<div class="auth-body"><h1>Set a new password</h1><p>The temporary password is valid for the first sign-in only.</p><form>' +
    accountField(
      "New password",
      "Password",
      "password",
      "",
      'required autocomplete="new-password"',
    ) +
    accountField(
      "Confirm new password",
      "Confirm",
      "password",
      "",
      'required autocomplete="new-password"',
    ) +
    '<p role="alert"></p><div class="actions"><button>Save password</button><button type="button" class="secondary">Back to sign-in</button></div></form></div>';
  host.replaceChildren(root);
  root.querySelector("[type=button]").onclick = onDone;
  root.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    e.stopPropagation();
    const f = e.target,
      alert = f.querySelector("[role=alert]"),
      [button, back] = f.querySelectorAll("button");
    if (button.disabled) return;
    if (f.elements.Password.value !== f.elements.Confirm.value) {
      alert.textContent = "The passwords do not match.";
      return;
    }
    // Leaving now would hide whether the new password was stored.
    button.disabled = back.disabled = true;
    try {
      checkPassword(f.elements.Password.value);
      const res = await reach("/api/password-change", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          Ticket: ticket,
          Password: f.elements.Password.value,
        }),
      }, true);
      if (!res.ok) throw Error((await refusal(res, true)).slice(0, 240));
      onDone();
    } catch (err) {
      alert.textContent = err.message;
    } finally {
      button.disabled = back.disabled = false;
    }
  };
  root.querySelector("input").focus();
}
