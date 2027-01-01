// @ts-check
// The second step at sign-in: the card that asks for it after the right password, and what an account is told that still
// has to set one up.
import { button, form, label } from "./forms.js";
import { dat, icon, own } from "./workplace.js";

/** @typedef {"passkey" | "code" | "recovery"} Way */

// In the order they are offered.
const ways = /** @type {const} */ (["passkey", "code", "recovery"]);
/**
 * How this browser can confirm a sign-in.
 * @param {Partial<Record<Way, boolean>>} answer what the server said to the right password
 * @param {boolean} passkeys whether the browser can ask for a passkey here
 * @returns {Way[]}
 */
export const stepWays = (answer, passkeys) => ways.filter((way) => answer[way] && (way !== "passkey" || passkeys));

// The way over to another one: the button's action, and its text in the footer.
const over = {
  passkey: ["loginPasskey", "Confirm with fingerprint or face"],
  code: ["loginCode", "Use an authenticator code"],
  recovery: ["loginRecovery", "Use a recovery code"],
};
const codeForm = (recovery) =>
  form("loginFactor",
    label(recovery ? "Recovery code" : "Code from your authenticator app",
      '<input name="otp" type="text" autocomplete="one-time-code" autocapitalize="none" spellcheck="false" required ' +
        (recovery ? 'maxlength="16"' : 'inputmode="numeric" pattern="[0-9]{6}" maxlength="6"') + ">"),
    "Verify");
/**
 * @param {Way} way how the sign-in is to be confirmed now
 * @param {Way[]} offered what else there is; without any the browser cannot do it
 * @param {string} identity who is signing in
 */
export function stepCard(way, offered, identity) {
  const others = offered.filter((name) => name !== way && !(way === "passkey" && name === "code"))
    .map((name) => button(over[name][0], over[name][1], true)).join("");
  const secondary = others + button("backLogin", "Back to sign-in", true);
  if (way !== "passkey")
    return { title: way === "recovery" ? "Enter recovery code" : "Verify sign-in", content: '<p class="auth-hint">' + own(identity) + "</p>" + codeForm(way === "recovery"), secondary };
  const can = offered.includes("passkey");
  return {
    title: "Is it you?",
    content: '<div class="auth-touch">' + icon("FingerprintPattern") +
      (can
        ? "<p>The password is right. Confirm with your fingerprint or your face, as when you unlock your phone.</p>" + button("confirmLogin", "Confirm") +
          (offered.includes("code") ? button("loginCode", "Enter the code from the app", true) : "")
        : "<p>The password is right, but this browser cannot ask for your fingerprint or your face here. Sign in on the device you set it up on.</p>") +
      "</div>",
    secondary,
  };
}

/**
 * What an account is told that needs a second step and has none.
 * @param {{ Due: string, Over: boolean }} step the last day it can do without; empty until its next sign-in
 */
export const stepNotice = ({ Due, Over }) =>
  Over ? "Your account needs a second step at sign-in, and the time to set it up is over. Without it your next sign-in is refused."
    : Due ? "Your account needs a second step at sign-in. Until " + dat(Due) + " your password alone is still enough."
      : "Your account needs a second step at sign-in. From your next sign-in you have 14 days to set it up.";
