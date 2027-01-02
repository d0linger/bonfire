// @ts-check
// On a phone a finger or the face takes the place of the password (personal-passkeys.js). The phone remembers who signed
// in that way last, for the sign-in page, and whether its owner was asked if it should be so.
import { form, label } from "./forms.js";
import { icon, own } from "./workplace.js";

const key = "bonfire-finger";
/** @typedef {{ login: string, asked: boolean }} Kept */

/** @returns {Kept} */
export function keptFinger() {
  try {
    const kept = JSON.parse(localStorage.getItem(key) || "{}");
    return { login: typeof kept?.login === "string" ? kept.login : "", asked: kept?.asked === true };
  } catch {
    // Unreadable, or a browser that keeps nothing: it is asked again.
    return { login: "", asked: false };
  }
}
/** @param {Partial<Kept>} change */
export function keepFinger(change) {
  try {
    localStorage.setItem(key, JSON.stringify({ ...keptFinger(), ...change }));
  } catch {
    // The password signs in as before.
  }
}
/** Without a passkey of its own an account is asked for its password again. Another one's stays. @param {string} login */
export function forgetFinger(login) {
  if (keptFinger().login === login) keepFinger({ login: "" });
}
// A phone or a tablet, which asks for a finger by itself. A computer keeps the page it has.
export const byTouch = () => matchMedia("(hover: none) and (pointer: coarse)").matches;

/** The sign-in page of a phone that is set up for it. @param {string} login */
export const fingerCard = (login) => ({
  title: "Sign in",
  content: '<div class="auth-finger"><p><span>Last on this phone:</span> <strong>' + own(login) + "</strong></p>" +
    '<button type="button" data-act="passkeyLogin">' + icon("FingerprintPattern") + "<span>Sign in with finger or face</span></button>" +
    '<button type="button" class="text-button" data-act="passwordLogin">Sign in with the password</button></div>',
});
/** What sets it up, once. @param {boolean} code whether the account also has an authenticator app */
export const fingerForm = (code) =>
  "<p>From then on your phone asks for your finger or your face, as when you unlock it. Confirm this once with your password.</p>" +
  form("finger",
    label("Password", '<input name="password" type="password" autocomplete="current-password" required>') +
      (code ? label("Code from your authenticator app", '<input name="code" type="text" autocomplete="one-time-code" inputmode="numeric" required>') : ""),
    "Continue");
