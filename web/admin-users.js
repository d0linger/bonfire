function validatePassword(value) {
  const bytes = new TextEncoder().encode(value).length;
  if (bytes < 14 || bytes > 72) throw Error("The password must be 14 to 72 bytes long.");
}
import { clockTime } from "./domain.js";
import { esc, icon, keepsBooks, named, namedText, own } from "./workplace.js";
import { verbatim } from "./i18n.js";
import { reach, refusal } from "./reach.js";

const roles = ["Admin", "Write", "Read"];
const titles = {
  create: "Create user",
  edit: "Edit account",
  password: "Reset password",
  mfa: "Reset second factor",
  sessions: "Revoke sessions",
  disable: "Disable account",
  enable: "Enable account",
  delete: "Delete account",
};
const summaries = {
  password:
    "This ends all active sessions and removes the account's passkeys. Give the temporary password directly to the account holder.",
  mfa: "This removes the authenticator, recovery codes and passkeys. The account holder can set them up again after signing in.",
  sessions:
    "This ends active sessions and cancels pending sign-in requests.",
  disable:
    "This disables sign-in, ends all sessions and removes the account's passkeys. Existing bookings retain their author.",
  enable:
    "This restores sign-in with the existing password, second factor and permissions. Passkeys removed when the account was disabled must be registered again.",
  delete:
    "This permanently removes the account's password, second factor, passkeys, sessions and workspace access, and the account leaves this list. Bookings and the activity log keep its name. The sign-in name cannot be used again.",
};
const button = (action, label, primary = false) =>
  '<button type="button" data-account-action="' +
  action +
  '" class="' +
  (primary ? "primary" : "secondary") +
  '">' +
  label +
  "</button>";
// The session durations an administrator can choose, in minutes; the server
// holds the same list.
const sessionChoices = [30, 60, 120, 240, 480, 720];
const duration = (minutes) =>
  minutes < 60 ? minutes + " minutes" : minutes === 60 ? "1 hour" : minutes / 60 + " hours";
const person = (user) => user.Label || user.Login;
const state = (txt, good) =>
  '<span class="account-status' +
  (good ? " good" : "") +
  '">' +
  esc(txt) +
  "</span>";
// The day a Read account's access ends, where one is set.
const untilFact = (user) => (user.Until ? "<dt>Access until</dt><dd>" + esc(user.Until.split("-").reverse().join(".")) + "</dd>" : "");
// Only a Read account ends on a date: the field is open for that role alone.
const limitAccessDate = (e) => {
  if (e.target.name !== "Role" || !e.target.form?.elements.Until) return;
  e.target.form.elements.Until.disabled = e.target.value !== "Read";
};
const field = (text, name, type, value = "", attrs = "") =>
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
const late = (time) => (time ? clockTime(time) : "No recorded sign-in");
const editorActions = (user, self) =>
  [
    button("edit", "Edit account"),
    button("password", "Reset password"),
    ...(user.MFA ? [button("mfa", "Reset second factor")] : []),
    button("sessions", "Revoke sessions"),
    button(
      user.Active ? "disable" : "enable",
      user.Active ? "Disable account" : "Enable account",
    ),
    // Nobody deletes the account they are signed in with.
    ...(user.ID === self ? [] : [button("delete", "Delete account")]),
  ].join("");

function accessFields(events, allowed) {
  const years = new Map();
  for (const event of events) {
    if (!years.has(event.Year)) years.set(event.Year, []);
    years.get(event.Year).push(event);
  }
  return (
    '<fieldset class="account-grants"><legend>Workspaces</legend><small>Write users keep the books of every workspace: they record, approve and close. Admins can also manage users, backups and the system. Read users only view the workspaces ticked here.</small>' +
    [...years]
      .map(
        ([year, spaces]) =>
          "<details" +
          (spaces.some((e) => allowed.includes(e.ID)) ? " open" : "") +
          "><summary>" +
          own(year) +
          "</summary>" +
          spaces
            .map(
              (e) =>
                '<label><input type="checkbox" name="Events" value="' +
                esc(e.ID) +
                '"' +
                (allowed.includes(e.ID) ? " checked" : "") +
                "> " +
                named(e) +
                "</label>",
            )
            .join("") +
          "</details>",
      )
      .join("") +
    (!events.length ? "<p>No workspaces available.</p>" : "") +
    "</fieldset>"
  );
}

function editFields(action, user, events) {
  let html = "";
  if (action === "edit" || action === "create") {
    html +=
      field("Display name", "Label", "text", user?.Label, "maxlength=160") +
      field(
        "Email or username",
        "Login",
        "text",
        user?.Login,
        'required maxlength=254 autocomplete="off"',
      ) +
      '<label>Role<select name="Role">' +
      roles
        .map(
          (role) =>
            // The value is fixed: the text of an entry follows the language, what is saved must not.
            '<option value="' +
            role +
            '"' +
            (role === (user?.Role || "Write") ? " selected" : "") +
            ">" +
            role +
            "</option>",
        )
        .join("") +
      "</select></label>" +
      // Only a Read account can end on a date, as auditors' access does.
      field("Read access until (optional)", "Until", "date", user?.Until || "", (user?.Role || "Write") === "Read" ? "" : "disabled") +
      '<p class="hint">For a Read account only, for example the auditors. From the day after, the account is disabled and its sessions end.</p>' +
      accessFields(events, user?.Events || []);
  }
  if (action === "create" || action === "password") {
    html +=
      field(
        "Temporary password (at least 14 characters)",
        "Password",
        "password",
        "",
        'required autocomplete="new-password"',
      ) +
      '<label class="account-check"><input name="MustChange" type="checkbox" checked> Require a password change at next sign-in</label>';
  }
  if (action === "delete")
    html +=
      '<label class="account-check"><input name="Irreversible" type="checkbox" required> I understand that the deletion cannot be undone</label>';
  return (
    html +
    field(
      "Reason",
      "Reason",
      "text",
      "",
      "required minlength=3 maxlength=320",
    )
  );
}

// Session duration saves still on their way, also from a view left meanwhile.
// Users opened again waits for them, so it shows the saved duration.
const policySaves = new Set();

export async function mountUsers(host, { api }) {
  const root = document.createElement("div");
  root.className = "admin-console account-console";
  host.replaceChildren(root);
  root.innerHTML =
    '<h1>Users</h1><p role="status">Loading user accounts…</p>';
  let data,
    view = "accounts",
    saving = false;
  function render(message = "") {
    root.innerHTML =
      '<div class="page-head"><div><h1>Users</h1><p>Manage user accounts, roles and workspaces.</p></div>' +
      button("create", icon("Plus") + " Create user", true) +
      "</div>" +
      '<div class="tabs" aria-label="User management"><button type="button" data-account-tab="accounts" ' +
      (view === "accounts" ? 'aria-current="page"' : "") +
      '>User accounts</button><button type="button" data-account-tab="policy" ' +
      (view === "policy" ? 'aria-current="page"' : "") +
      ">Sign-in policy</button></div>" +
      '<p class="account-notice" role="status">' +
      esc(message) +
      "</p>";
    if (view === "policy") {
      const mfa = data.users.find((account) => account.ID === data.self)?.MFA;
      root.insertAdjacentHTML(
        "beforeend",
        '<section><h2>Sign-in policy</h2><dl class="account-facts"><dt>Password</dt><dd>14 to 72 bytes</dd>' +
          "<dt>Session duration</dt><dd>" +
          duration(data.sessionMinutes) +
          "</dd><dt>Second factor</dt><dd>Authenticator code or single-use recovery code, when enabled</dd>" +
          "<dt>Temporary password</dt><dd>Users must change their temporary password before opening a workspace.</dd></dl></section>" +
          '<section><h2 id="session-policy-title">Change the session duration</h2><form class="session-policy" aria-labelledby="session-policy-title">' +
          "<p>How long a sign-in lasts before BONFIRE asks for the password again. Working in BONFIRE does not extend it. A new duration applies to sign-ins from then on; sessions already open keep their end.</p>" +
          '<label>Session duration<select name="Minutes">' +
          sessionChoices
            .map(
              (minutes) =>
                '<option value="' +
                minutes +
                '"' +
                (minutes === data.sessionMinutes ? " selected" : "") +
                ">" +
                duration(minutes) +
                "</option>",
            )
            .join("") +
          "</select></label>" +
          '<label>Your current password<input name="CurrentPassword" type="password" autocomplete="current-password" required></label>' +
          (mfa ? '<label>Your authenticator or recovery code<input name="Code" required autocomplete="one-time-code"></label>' : "") +
          '<p role="alert"></p><div class="actions"><button>Save session duration</button></div></form></section>',
      );
      return;
    }
    root.insertAdjacentHTML(
      "beforeend",
      '<section><div class="account-section"><h2>User accounts</h2>' +
        button("refresh", "Refresh") +
        '</div><div class="list card-list"><table><thead><tr>' +
        "<th>Person</th><th>Role</th><th>Authentication</th><th>Access</th></tr></thead><tbody>" +
        data.users
          .map(
            (u) =>
              '<tr><th scope="row"><button type="button" class="account-person" aria-haspopup="dialog" data-account-id="' +
              esc(u.ID) +
              '"><strong>' +
              own(person(u)) +
              "</strong>" +
              (u.Label ? "<small>" + own(u.Login) + "</small>" : "") +
              '</button></th><td data-label="Role">' +
              state(u.Role, false) +
              '</td><td data-label="Authentication">' +
              (u.MFA ? "TOTP enabled" : "Password") +
              '</td><td data-label="Access">' +
              state(u.Active ? "Active" : "Disabled", u.Active) +
              "</td></tr>",
          )
          .join("") +
        "</tbody></table></div></section>",
    );
  }
  function accountDetails(user) {
    const spaces = data.events
      .filter((e) => user.Events.includes(e.ID))
      .map((e) => verbatim(e.Year) + " · " + namedText(e));
    return (
      '<div class="account-summary">' +
      state(user.Role, false) +
      state(user.Active ? "Active" : "Disabled", user.Active) +
      "</div>" +
      '<dl class="account-facts"><dt>Sign-in</dt><dd>' +
      own(user.Login) +
      "</dd><dt>Workspaces</dt><dd>" +
      esc(
        keepsBooks(user.Role)
          ? "All fiscal years and workspaces"
          : spaces.join(", ") || "No access",
      ) +
      "</dd><dt>Last sign-in</dt><dd>" +
      esc(late(user.LastLogin)) +
      "</dd><dt>Active sessions</dt><dd>" +
      user.Sessions +
      "</dd><dt>Passkeys</dt><dd>" +
      user.Passkeys +
      "</dd>" +
      untilFact(user) + (user.MustChange
        ? "<dt>Password change</dt><dd>Required at next sign-in</dd>"
        : "") +
      '</dl><div class="actions">' +
      editorActions(user, data.self) +
      "</div>"
    );
  }
  async function refresh(message) {
    data = await api("admin/users");
    render(message);
  }
  function editor(initialAction, user) {
    let action = initialAction;
    const dialog = document.createElement("dialog");
    dialog.className = "account-editor entry-modal";
    dialog.setAttribute("aria-labelledby", "account-editor-title");
    root.append(dialog);
    function display(next) {
      action = next;
      const overview = action === "details";
      // The account's name is the user's wording; the action titles are the interface's.
      const title = overview ? own(person(user)) : esc(titles[action]);
      const header =
        '<div class="panel-head"><h2 id="account-editor-title">' +
        title +
        '</h2><button type="button" class="entry-close" data-account-close aria-label="Close" title="Close">×</button></div>';
      dialog.innerHTML = overview
        ? header + accountDetails(user)
        : "<form>" +
          header +
          (user ? "<p>" + own(person(user)) + "</p>" : "") +
          (summaries[action] ? "<p>" + summaries[action] + "</p>" : "") +
          editFields(action, user, data.events) +
          (action === "sessions" ? "" :
            '<label>Your current password<input name="CurrentPassword" type="password" autocomplete="current-password" required></label>' +
            (data.users.find((account) => account.ID === data.self)?.MFA ?
              '<label>Your authenticator or recovery code<input name="Code" required autocomplete="one-time-code"></label>' : "")) +
          '<p role="alert"></p><div class="actions"><button type="button" class="secondary" data-account-cancel>Cancel</button><button>' +
          (action === "edit" ? "Save changes" : titles[action]) +
          "</button></div></form>";
      dialog.scrollTop = 0;
      if (dialog.open) (dialog.querySelector("input, select, textarea") || dialog.querySelector("button")).focus();
    }
    display(initialAction);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.addEventListener("change", limitAccessDate);
    dialog.addEventListener("cancel", (e) => {
      if (saving) e.preventDefault();
    });
    dialog.addEventListener("click", (e) => {
      const b = e.target.closest("button");
      if (!b || saving) return;
      if (b.hasAttribute("data-account-close")) dialog.close();
      else if (b.hasAttribute("data-account-cancel")) {
        if (user) {
          const previous = action;
          display("details");
          dialog
            .querySelector('[data-account-action="' + previous + '"]')
            ?.focus();
        } else dialog.close();
      } else if (b.dataset.accountAction) display(b.dataset.accountAction);
    });
    dialog.addEventListener("submit", async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (saving) return;
      const f = new FormData(e.target);
      const input = { Action: action, Reason: f.get("Reason") };
      if (f.has("CurrentPassword")) {
        input.CurrentPassword = f.get("CurrentPassword");
        input.Code = f.get("Code") || "";
      }
      if (action !== "create")
        Object.assign(input, { ID: user.ID, Version: user.Version });
      if (["edit", "create"].includes(action))
        Object.assign(input, {
          Login: f.get("Login"),
          Label: f.get("Label"),
          Role: f.get("Role"),
          Events: f.getAll("Events"), Until: f.get("Role") === "Read" ? f.get("Until") || "" : "",
        });
      if (["password", "create"].includes(action))
        Object.assign(input, {
          Password: f.get("Password"),
          MustChange: f.has("MustChange"),
        });
      saving = true;
      const submitter = e.submitter;
      if (submitter) submitter.disabled = true;
      try {
        if (input.Password !== undefined) validatePassword(input.Password);
        const result = await api("admin/users", input);
        if (result.signedOut) {
          location.reload();
          return;
        }
        const login = input.Login?.trim();
        const id =
          user?.ID || (login.includes("@") ? login.toLowerCase() : login);
        view = "accounts";
        let message = "Changes saved.";
        try {
          data = await api("admin/users");
        } catch (error) {
          message += " Refresh the list. " + error.message;
        }
        dialog.close();
        render(message);
        (
          root.querySelector('[data-account-id="' + CSS.escape(id) + '"]') ||
          root.querySelector('[data-account-action="refresh"]')
        ).focus({ preventScroll: true });
      } catch (error) {
        dialog.querySelector("[role=alert]").textContent = error.message;
      } finally {
        saving = false;
        if (submitter) submitter.disabled = false;
      }
    });
    dialog.showModal();
    dialog.querySelector("input:not([type=hidden]), select, textarea")?.focus();
  }
  root.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (saving || root.querySelector("dialog[open]")) return;
    const b =
      e.target.closest("button") ||
      e.target.closest("tbody tr")?.querySelector("[data-account-id]");
    if (!b) return;
    if (b.dataset.accountId) {
      b.focus({ preventScroll: true });
      editor(
        "details",
        data.users.find((u) => u.ID === b.dataset.accountId),
      );
      return;
    }
    if (b.dataset.accountTab) {
      view = b.dataset.accountTab;
      render();
      root.querySelector("[aria-current=page]")?.focus();
      return;
    }
    const action = b.dataset.accountAction;
    if (action === "refresh") {
      saving = true;
      try {
        await refresh();
      } catch (error) {
        root.querySelector(".account-notice").textContent = error.message;
      } finally {
        saving = false;
      }
    } else if (action === "create") editor(action);
  });
  root.addEventListener("submit", async (e) => {
    const form = e.target.closest(".session-policy");
    if (!form) return;
    e.preventDefault();
    if (saving) return;
    const f = new FormData(form);
    const submitter = e.submitter;
    saving = true;
    if (submitter) submitter.disabled = true;
    const request = api("admin/session-policy", {
      Minutes: Number(f.get("Minutes")),
      CurrentPassword: f.get("CurrentPassword"),
      Code: f.get("Code") || "",
    });
    policySaves.add(request);
    const settled = () => policySaves.delete(request);
    request.then(settled, settled);
    try {
      const result = await request;
      data.sessionMinutes = result.sessionMinutes;
      render("Session duration saved. It applies to sign-ins from now on.");
      root.querySelector(".session-policy select")?.focus();
    } catch (error) {
      form.querySelector("[role=alert]").textContent = error.message;
      if (submitter) submitter.disabled = false;
    } finally {
      saving = false;
    }
  });
  try {
    await Promise.allSettled(policySaves);
    await refresh();
  } catch (error) {
    root.querySelector("[role=status]").textContent = error.message;
  }
}

export function mountPasswordChange(host, ticket, onDone) {
  const root = document.createElement("div");
  root.className = "auth-card";
  root.innerHTML =
    '<div class="auth-body"><h1>Set a new password</h1><p>The temporary password is valid for the first sign-in only.</p><form>' +
    field(
      "New password",
      "Password",
      "password",
      "",
      'required autocomplete="new-password"',
    ) +
    field(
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
      validatePassword(f.elements.Password.value);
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
