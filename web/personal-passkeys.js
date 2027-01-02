import { esc } from "./workplace.js";

/** Recovery codes, which are shown this once. */
export const codeList = (codes) =>
  '<p>Store these recovery codes in a safe place. Each code can be used once to sign in.</p><ul class="recovery-codes">' +
  codes.map((code) => "<li><code>" + esc(code) + "</code></li>").join("") + "</ul>";

export const supportsPasskeys = () =>
  Boolean(
    window.isSecureContext &&
    window.PublicKeyCredential &&
    navigator.credentials,
  );

function fromBase64url(text) {
  return Uint8Array.from(
    atob(text.replace(/-/g, "+").replace(/_/g, "/")),
    (c) => c.charCodeAt(0),
  );
}
function toBase64url(buffer) {
  return btoa(
    Array.from(new Uint8Array(buffer), (b) => String.fromCharCode(b)).join(""),
  )
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}
// Signs in with a passkey, or registers one. made: called once it is done, where the device itself keeps the passkey, not
// another one that was asked over the air or a key plugged in. here: whether only the device itself is asked.
export async function usePasskey(api, registration, made = () => {}, here = false) {
  if (!supportsPasskeys())
    throw Error("This browser does not support passkeys here.");
  const path = registration ? "account/passkeys/register/" : "passkey/login/";
  const { publicKey } = await api(path + "begin", registration || {});
  publicKey.challenge = fromBase64url(publicKey.challenge);
  if (publicKey.user) publicKey.user.id = fromBase64url(publicKey.user.id);
  if (here) publicKey.authenticatorSelection = { ...publicKey.authenticatorSelection, authenticatorAttachment: "platform" };
  for (const item of [
    ...(publicKey.excludeCredentials || []),
    ...(publicKey.allowCredentials || []),
  ])
    item.id = fromBase64url(item.id);
  let credential;
  try {
    credential = registration
      ? await navigator.credentials.create({ publicKey })
      : await navigator.credentials.get({ publicKey });
  } catch (err) {
    if (err.name === "NotAllowedError")
      throw Error("The passkey request was cancelled or expired.", { cause: err });
    if (registration && err.name === "InvalidStateError")
      throw Object.assign(Error("This device is already set up for your account.", { cause: err }), { there: true });
    throw err;
  }
  if (!credential) throw Error("The browser did not return a passkey.");
  const response = {};
  for (const key of [
    "clientDataJSON",
    "attestationObject",
    "authenticatorData",
    "signature",
    "userHandle",
  ])
    if (credential.response[key])
      response[key] = toBase64url(credential.response[key]);
  if (registration && credential.response.getTransports)
    response.transports = credential.response.getTransports();
  const answer = await api(path + "finish", {
    id: credential.id,
    type: credential.type,
    rawId: toBase64url(credential.rawId),
    authenticatorAttachment: credential.authenticatorAttachment,
    clientExtensionResults: credential.getClientExtensionResults(),
    response,
  });
  if (credential.authenticatorAttachment === "platform") made();
  return answer;
}
