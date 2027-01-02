import { byTouch, clockTime, esc, keepFinger, own, qrcode, stepNotice, supportsPasskeys, usePasskey, verbatim } from "./shared.js";
import { signInCard } from "./sign-in-list.js";

const button = (action, label, id = "", look = "secondary") =>
  '<button type="button" class="' +
  look +
  '" data-personal="' +
  action +
  '" data-id="' +
  esc(id) +
  '">' +
  label +
  "</button>";
const password =
  '<label>Current password<input type="password" name="password" autocomplete="current-password" required></label>';
const otp =
  '<label>Authenticator or recovery code<input name="code" autocomplete="one-time-code" required></label>';
function drawQR(canvas, uri) {
  const qr = qrcode(0, "M");
  qr.addData(uri);
  qr.make();
  const count = qr.getModuleCount(),
    size = 5;
  canvas.width = canvas.height = (count + 8) * size;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";
  for (let row = 0; row < count; row++)
    for (let col = 0; col < count; col++)
      if (qr.isDark(row, col))
        ctx.fillRect((col + 4) * size, (row + 4) * size, size, size);
}
const titles = {
  password: "Change password",
  "mfa-begin": "Set up authenticator",
  "mfa-confirm": "Confirm authenticator",
  "mfa-disable": "Disable authenticator",
  recovery: "Replace recovery codes",
  codes: "Save recovery codes",
  register: "Add passkey",
  remove: "Remove passkey",
  revoke: "Sign out session",
  "revoke-others": "Sign out other sessions",
};
// Why no passkey can be set up here, with the way to where it can.
function passkeyHint(keys) {
  let origin;
  try {
    origin = new URL(keys.origin);
  } catch {
    // An unconfigured origin has no sign-in address to link to.
  }
  return origin && ["http:", "https:"].includes(origin.protocol) && origin.origin !== location.origin
    ? '<p>Passkeys are linked to your sign-in address. <a href="' + esc(origin.origin) + '">Open BONFIRE at ' + esc(origin.origin) + "</a></p>"
    : "<p>Passkeys are unavailable at this address or in this browser.</p>";
}
// What the account still has to do for its second step, and the way on to the page it wanted when it was led here (leave).
function stepBox({ step }, passkeys, leave) {
  const on = (label, look) => (leave ? '<button type="button" class="' + look + '" data-leave>' + label + "</button>" : "");
  if (step.ready)
    return leave
      ? '<section class="panel step-setup"><h2>Your second step is set up</h2><p>From now on you confirm each sign-in with it.</p><div class="actions">' + on("Continue", "") + "</div></section>"
      : "";
  return !step.required ? ""
    : '<section class="panel step-setup"><h2>Set up a second step</h2><p>' + esc(stepNotice({ Due: step.due, Over: step.over })) +
      "</p><p>A stolen password alone then no longer opens the books.</p><div class='actions'>" +
      (passkeys ? button("register", "Use fingerprint or face", "", "") : "") +
      button("mfa-begin", "Use a code from an app", "", passkeys ? "secondary" : "") + on("Later", "secondary") + "</div></section>";
}
// Everything on the page, from top to bottom: what is left to do, who signed in, and then what the account signs in with.
function accountPage(account, keys, available, leave, message) {
  const { step } = account;
  // A row is headed by a passkey's name or a browser's own description, neither of which is interface wording.
  const row = (label, meta, action) =>
    "<li><div><strong>" +
    own(label) +
    "</strong><small>" +
    esc(meta) +
    "</small></div>" +
    action +
    "</li>";
  return (
    "<header><h1>Account and security</h1><p>" +
    own(account.login) +
    '</p></header><p role="status" class="security-message">' +
    esc(message) +
    "</p>" +
    stepBox(account, available, leave) +
    signInCard(account, (password) => (password ? button("password", titles.password) : "") + button("attempts", "That was me")) +
    '<div class="sign-in-ways"><section class="panel"><h2>Password</h2>' +
    button("password", titles.password) +
    "</section>" +
    '<section class="panel"><h2>Two-factor authentication</h2><p>' +
    (account.mfa
      ? "Authenticator enabled"
      : step.asked
        ? "Your passkey confirms each sign-in"
        : "No authenticator configured.") +
    (step.asked
      ? " · Remaining recovery codes: " + esc(account.recoveryRemaining)
      : "") +
    '</p><div class="actions">' +
    (step.asked ? button("recovery", titles.recovery) : "") +
    (account.mfa
      ? button("mfa-disable", titles["mfa-disable"])
      : button("mfa-begin", titles["mfa-begin"])) +
    "</div></section></div>" +
    '<section class="panel"><h2>Passkeys</h2>' +
    ((keys.items || []).length
      ? "<ul>" +
        keys.items
          .map((k) =>
            row(
              k.name,
              "Created " +
                clockTime(k.created) +
                " · " +
                (k.lastUsed
                  ? "Last used " + clockTime(k.lastUsed)
                  : "Never used") +
                (k.elsewhere ? " · For another address" : ""),
              button("remove", "Remove", k.id),
            ),
          )
          .join("") +
        "</ul>"
      : "<p>No passkeys registered.</p>") +
    (available ? button("register", titles.register) : passkeyHint(keys)) +
    "</section>" +
    '<section class="panel"><h2>Active sessions</h2><ul>' +
    account.sessions
      .map((s) =>
        row(
          s.agent,
          "Signed in " +
            clockTime(s.created) +
            " · Expires " +
            clockTime(s.expires),
          s.current
            ? "<strong>Current session</strong>"
            : button("revoke", "End session", s.id),
        ),
      )
      .join("") +
    "</ul>" +
    (account.sessions.some((s) => !s.current)
      ? button("revoke-others", titles["revoke-others"])
      : "") +
    "</section>"
  );
}
// start: what is opened at once, as its button here would.
export async function mountAccountSecurity(host, { api, identity, leave, start }) {
  const mutate = (action, values) =>
    api("account/security", { action, ...values });
  let account, keys;
  async function refresh(message = "") {
    host.innerHTML =
      "<h1>Account and security</h1><p role='status'>Loading account details…</p>";
    [account, keys] = await Promise.all([
      api("account/security"),
      api("account/passkeys"),
    ]);
    if (!host.isConnected) return;
    const { step } = account;
    identity.step = step.required && !step.ready ? { Due: step.due, Over: step.over } : null;
    identity.attempts = account.attempts;
    const available = keys.available && keys.origin === location.origin && supportsPasskeys();
    host.innerHTML = accountPage(account, keys, available, leave, message);
  }
  await refresh();
  host.onclick = (e) => {
    if (e.target.closest("[data-leave]")) return leave();
    const trigger = e.target.closest("[data-personal]");
    if (trigger?.dataset.personal === "attempts") return void know(trigger);
    if (trigger && !host.querySelector("dialog")) open(trigger);
  };
  if (start) host.querySelector('[data-personal="' + start + '"]')?.click();
  // Only the notice goes, also one that was drawn anew meanwhile, but not that of a later attempt. The rest of the page stays as it is, and with
  // it a form that was opened meanwhile.
  async function know(trigger) {
    const { Until } = account.attempts, say = (text) => (host.querySelector('[role="status"]').textContent = text);
    trigger.disabled = true;
    try {
      await api("account/sign-ins", { Until });
      if (identity.attempts?.Until === Until) identity.attempts = null;
      if (account.attempts?.Until === Until) host.querySelector(".sign-in-told")?.remove();
      say("Noted. The attempts stay in the list.");
      if (!host.querySelector("dialog")) host.querySelector('[data-personal="password"]')?.focus();
    } catch (err) {
      trigger.disabled = false;
      say(err.message);
    }
  }
  function open(trigger) {
    host.querySelector('[role="status"]').textContent = "";
    let action = trigger.dataset.personal,
      busy = false,
      dataChanged = false;
    const id = trigger.dataset.id;
    const dialog = document.createElement("dialog");
    dialog.className = "account-editor entry-modal security-editor";
    dialog.setAttribute("aria-labelledby", "personal-title");
    host.append(dialog);
    const close = () => {
      if (!busy) dialog.close();
    };
    dialog.addEventListener("cancel", (e) => {
      if (busy) e.preventDefault();
    });
    dialog.addEventListener(
      "close",
      () => {
        dialog.remove();
        if (dataChanged)
          refresh("Account settings updated.")
            .then(() => {
              (
                host.querySelector(
                  (leave && account.step.ready ? "[data-leave]" : "") || '[data-personal="' + trigger.dataset.personal + '"]',
                ) || host.querySelector("button")
              )?.focus();
            })
            .catch((err) => {
              host.querySelector('[role="status"]').textContent = err.message;
            });
        else trigger.focus();
      },
      { once: true },
    );
    function render(fields, submitLabel, dismiss = "Cancel") {
      dialog.innerHTML =
        '<form><h2 id="personal-title">' +
        titles[action] +
        "</h2>" +
        fields +
        '<p role="alert"></p><div class="actions"><button type="button" class="secondary" data-close>' +
        dismiss +
        "</button>" +
        (submitLabel
          ? '<button type="submit">' + submitLabel + "</button>"
          : "") +
        "</div></form>";
      dialog.querySelector("[data-close]").onclick = close;
      dialog.querySelector("form").onsubmit = submit;
      dialog.querySelector("input, [data-close]")?.focus();
    }
    const proof = password + (account.mfa ? otp : "");
    const details = {
      password:
        proof +
        '<label>New password (14–72 bytes)<input type="password" name="newPassword" required  autocomplete="new-password"></label><label>Repeat new password<input type="password" name="repeat" required autocomplete="new-password"></label>',
      "mfa-begin": password,
      "mfa-disable":
        (account.step.required
          ? "<p>From then on your passkey confirms each sign-in.</p>"
          : "<p>You will be able to sign in with your password alone.</p>") +
        proof,
      recovery:
        "<p>Your previous recovery codes will stop working.</p>" + proof,
      register:
        '<label>Passkey name<input name="name" required maxlength="80" placeholder="e.g. Work phone"></label>' +
        proof,
      remove:
        "<p>Remove passkey “" +
        esc(verbatim(keys.items?.find((k) => k.id === id)?.name)) +
        "” from your account?</p><p>If the device is lost, also sign out the other sessions on this page: removing the passkey does not end them.</p>" +
        proof,
      revoke: "<p>The selected session will be signed out.</p>",
      "revoke-others":
        "<p>All other browsers will need to sign in again.</p>",
    };
    // The last second step stays where the account needs one. A passkey for another address is none.
    const here = (keys.items || []).filter((k) => !k.elsewhere).map((k) => k.id);
    const others = action === "mfa-disable" ? here.length : action === "remove" ? account.mfa || here.length > 1 || !here.includes(id) : true;
    if (account.step.required && !others)
      render("<p>This account needs a second step at sign-in. Set up another one before you remove this one.</p>", "", "Close");
    else render(details[action], titles[action]);
    dialog.showModal();
    async function submit(e) {
      e.preventDefault();
      if (busy) return;
      const form = e.currentTarget,
        values = Object.fromEntries(new FormData(form));
      const alert = form.querySelector('[role="alert"]');
      alert.textContent = "";
      busy = true;
      for (const b of form.querySelectorAll("button")) b.disabled = true;
      try {
        let result;
        if (action === "register") {
          result = await usePasskey(api, {
            Name: values.name,
            Password: values.password,
            Code: values.code || "",
          }, () => byTouch() && keepFinger({ login: account.login, asked: true }));
        } else if (action === "remove") {
          await api("account/passkeys/remove", {
            ID: id,
            Password: values.password,
            Code: values.code || "",
          });
          // Without any the sign-in page of this phone asks for the password again.
          if (here.every((key) => key === id)) keepFinger({ login: "" });
        } else {
          if (action === "password" && values.newPassword !== values.repeat)
            throw Error("The new passwords do not match.");
          delete values.repeat;
          if (action === "revoke") values.sessionID = id;
          result = await mutate(action, values);
        }
        if (action === "mfa-begin") {
          action = "mfa-confirm";
          render(
            '<p>Scan the QR code with your authenticator app or enter the setup key.</p><canvas aria-label="Authenticator QR code"></canvas><code>' +
              esc(result.secret) +
              '</code><label>Six-digit code<input name="code" required inputmode="numeric" pattern="[0-9]{6}" autocomplete="one-time-code"></label>',
            "Enable",
          );
          drawQR(dialog.querySelector("canvas"), result.uri);
          return;
        }
        dataChanged = true;
        if (result?.codes) {
          action = "codes";
          render(
            '<p>Store these recovery codes in a safe place. Each code can be used once to sign in.</p><ul class="recovery-codes">' +
              result.codes
                .map((c) => "<li><code>" + esc(c) + "</code></li>")
                .join("") +
              "</ul>",
            "",
            "Saved, close",
          );
        } else dialog.close();
      } catch (err) {
        alert.textContent = err.message;
      } finally {
        busy = false;
        for (const b of form.querySelectorAll("button")) b.disabled = false;
      }
    }
  }
}
