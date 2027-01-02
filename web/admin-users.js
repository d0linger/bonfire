import { accountField as field, checkPassword, clockTime, dat, esc, icon, keepsBooks, laterDay, named, namedText, own, today, verbatim } from "./shared.js";

// What an account of each role may do.
const roles = {
  Admin: "Keeps the books of every workspace, and manages users, backups and the system.",
  Write: "Keeps the books of every workspace: records, approves and closes.",
  Read: "Only views the workspaces ticked below.",
  Audit: "For the cash auditors: reads the fiscal years ticked below, with their reports and the history of each booking, and asks about single bookings. Changes nothing in the books.",
};
const titles = {
  create: "Create user",
  edit: "Edit account",
  password: "Reset password",
  mfa: "Reset second factor",
  "factor-time": "Give more time",
  sessions: "Revoke sessions",
  disable: "Disable account",
  enable: "Enable account",
  delete: "Delete account",
};
const summaries = {
  password:
    "This ends all active sessions and removes the account's passkeys. Give the temporary password directly to the account holder.",
  mfa: "This removes the authenticator, recovery codes and passkeys. The account holder can set them up again after signing in.",
  "factor-time":
    "The account gets the whole 14 days again to set up its second step, from its next sign-in on.",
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
// Whose sign-in needs a second step after the password, by the server's names (server/second_step.go).
const stepRules = [
  ["voluntary", "Voluntary", "Everyone decides for themselves, as before."],
  ["admins", "For administrators", "Those who manage accounts and backups."],
  ["writers", "For everyone who books", "Whoever only reads still needs just the password."],
  ["chosen", "For chosen users", "You tick who needs one. A new account is not ticked by itself."],
];
const needsStep = { voluntary: () => false, admins: (user) => user.Role === "Admin", writers: (user) => keepsBooks(user.Role), chosen: (user) => user.Chosen };
const lacksStep = (rule, user) => !user.Ready && needsStep[rule](user);
const chosenUsers = (data) => data.users.filter((user) => user.Chosen).map((user) => user.ID);
/** Whether a rule, with these users ticked, is the one in force. */
function inForce(data, rule, ticked) {
  const chosen = chosenUsers(data);
  return rule === data.secondStep && (rule !== "chosen" || (ticked.length === chosen.length && chosen.every((id) => ticked.includes(id))));
}
// What a rule means for the accounts that have no second step yet.
function stepsMissing(data, rule, ticked) {
  if (rule === "voluntary") return "";
  if (rule === "chosen" && !ticked.length) return "Tick at least one user.";
  const lacking = data.users.filter((user) => user.Active && lacksStep(rule, { ...user, Chosen: ticked.includes(user.ID) })), n = lacking.length;
  if (!n) return "Every account it concerns has one already.";
  // Those who stay ticked keep their days, whether these run already or begin with their next sign-in.
  if (rule === data.secondStep && rule === "chosen" && lacking.some((user) => !user.Chosen))
    return "Newly ticked users without one are led there at their next sign-in and have 14 days. Nothing changes for those who stay ticked.";
  if (rule === data.secondStep)
    return n === 1 ? "1 account has none yet. Its details say how long it can do without." : n + " accounts have none yet. Their details say how long they can do without.";
  return n === 1
    ? "1 account has none yet. It is led there at its next sign-in and has 14 days."
    : n + " accounts have none yet. They are led there at their next sign-in and have 14 days.";
}
// Whether whoever keeps the books can ask for a receipt with a link (server/receipt_requests.go).
const linkRules = [
  [false, "Off", "Receipts come only from people with an account."],
  [true, "On", "Whoever keeps the books can ask for the missing receipt of a booking. A link works for this one receipt and for two weeks, shows no amount and can be withdrawn."],
];
const linksMean = (allowed) =>
  allowed ? "Others must be able to reach BONFIRE from outside your network. Otherwise the link does not open for them."
    : "Links that were sent stop working. What has arrived stays with the receipts that wait for a booking.";
const choices = (name, rules, now) =>
  rules
    .map(([value, title, says]) => '<label><input type="radio" name="' + name + '" value="' + value + '"' + (value === now ? " checked" : "") + "><span><strong>" + title + "</strong><small>" + says + "</small></span></label>")
    .join("");
// To confirm there is something once the choice is another one.
const confirmChoice = (data) => '<fieldset class="step-proof" hidden disabled>' + proof(data) + '<p role="alert"></p><div class="actions"><button>Save</button></div></fieldset>';
// Another rule than the one in force, or other users ticked, can be saved, and says what it means.
function showChoice(form, data) {
  const { SecondStep, ReceiptLinks } = form.elements, confirm = form.querySelector(".step-proof");
  const offer = (/** @type {string} */ means, /** @type {boolean} */ same) => {
    form.querySelector(".step-missing").textContent = means;
    confirm.hidden = confirm.disabled = same;
  };
  if (ReceiptLinks) {
    const same = ReceiptLinks.value === String(data.receiptLinks);
    return offer(same ? "" : linksMean(!data.receiptLinks), same);
  }
  const rule = SecondStep.value, people = form.querySelector(".step-people");
  people.hidden = people.disabled = rule !== "chosen";
  const ticked = new FormData(form).getAll("Accounts");
  offer(stepsMissing(data, rule, ticked), inForce(data, rule, ticked) || (rule === "chosen" && !ticked.length));
}
const signsInWith = (user, alone) => (user.MFA ? "TOTP enabled" : user.Ready ? "Passkey set up" : alone);
const stepFact = (rule, user) =>
  lacksStep(rule, user)
    ? "<dt>Second step</dt><dd>" +
      (!user.Due ? "Missing. Its 14 days start with the next sign-in."
        : user.Due < today() ? "Missing. The time to set it up ended on " + dat(user.Due) + "."
          : "Missing. The password alone is enough until " + dat(user.Due) + ".") +
      "</dd>"
    : "";
// The day the access of an account that only reads ends, where one is set.
const untilFact = (user) => (user.Until ? "<dt>Access until</dt><dd>" + esc(dat(user.Until)) + "</dd>" : "");
// What the role means for the rest of the form: only an account that reads ends on a day, and the cashbook of a year
// gives an auditor its events too. One that is ticked already stays in sight, so that saving takes nothing away unseen.
function fitRole(form) {
  const { Role, Until } = form.elements, audits = Role.value === "Audit";
  Until.disabled = keepsBooks(Role.value);
  form.querySelector(".role-means").textContent = roles[Role.value];
  form.querySelector(".whole-years").hidden = !audits;
  for (const label of form.querySelectorAll("[data-by-year]")) label.hidden = audits && !label.querySelector("input").checked;
}
// An audit takes a few weeks: the account for it ends by itself, unless another day is chosen or none.
const auditDays = 90;
function roleChosen({ target }, isNew) {
  const form = target.form;
  if (target.name !== "Role" || !form?.elements.Until) return;
  const { Until } = form.elements, suggested = laterDay(today(), auditDays);
  if (isNew && (!Until.value || Until.value === suggested)) Until.value = target.value === "Audit" ? suggested : "";
  fitRole(form);
}
const late = (time) => (time ? clockTime(time) : "No recorded sign-in");
// An administrator confirms with their password, and with a code where they have an authenticator.
const proof = (data) =>
  '<label>Your current password<input name="CurrentPassword" type="password" autocomplete="current-password" required></label>' +
  (data.users.find((account) => account.ID === data.self)?.MFA
    ? '<label>Your authenticator or recovery code<input name="Code" required autocomplete="one-time-code"></label>'
    : "");
const editorActions = (user, { self, secondStep }) =>
  [
    button("edit", "Edit account"),
    button("password", "Reset password"),
    ...(user.MFA || user.Passkeys ? [button("mfa", "Reset second factor")] : []),
    ...(user.Due && lacksStep(secondStep, user) ? [button("factor-time", titles["factor-time"])] : []),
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
    '<fieldset class="account-grants"><legend>Workspaces</legend><small class="whole-years">With the cashbook of a fiscal year an auditor reads each of its events too, also one created later.</small>' +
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
                "<label" + (e.ByYear ? " data-by-year" : "") + '><input type="checkbox" name="Events" value="' +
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
      Object.keys(roles)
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
      '</select></label><p class="hint role-means"></p>' +
      field("Access until (optional)", "Until", "date", user?.Until || "") +
      '<p class="hint">For an account that only reads. From the day after, it is disabled and its sessions end.</p>' +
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

// The users to tick for the last rule. A disabled one is listed only while it is ticked.
const stepPeople = (data) =>
  '<fieldset class="step-people" aria-label="Who needs a second step"' + (data.secondStep === "chosen" ? "" : " hidden disabled") + ">" +
  data.users
    .filter((user) => user.Active || user.Chosen)
    .map(
      (user) =>
        '<label><input type="checkbox" name="Accounts" value="' + esc(user.ID) + '"' + (user.Chosen ? " checked" : "") + "><span><strong>" + own(person(user)) +
        "</strong><small>" + esc(user.Role) + " · " + (user.Active ? signsInWith(user, "Has none yet") : "Disabled") + "</small></span></label>",
    )
    .join("") +
  "</fieldset>";

function policyView(data) {
  return (
    '<section><h2>Sign-in policy</h2><dl class="account-facts"><dt>Password</dt><dd>14 to 72 bytes</dd>' +
    "<dt>Session duration</dt><dd>" +
    duration(data.sessionMinutes) +
    "</dd><dt>Second factor</dt><dd>Fingerprint, face or authenticator code; instead of it, once each, a recovery code</dd>" +
    "<dt>Temporary password</dt><dd>Users must change their temporary password before opening a workspace.</dd></dl></section>" +
    '<section><h2 id="second-step-title">Second step at sign-in</h2><form class="rule-choice second-step" aria-labelledby="second-step-title">' +
    "<p>Fingerprint, face or code. A stolen password alone is then no longer enough.</p>" +
    '<div role="radiogroup" aria-labelledby="second-step-title">' + choices("SecondStep", stepRules, data.secondStep) + "</div>" + stepPeople(data) +
    '<p class="step-missing" role="status">' + esc(stepsMissing(data, data.secondStep, chosenUsers(data))) + "</p>" + confirmChoice(data) + "</form></section>" +
    '<section><h2 id="session-policy-title">Change the session duration</h2><form class="session-policy" aria-labelledby="session-policy-title">' +
    "<p>How long a sign-in lasts before BONFIRE asks for the password again. Working in BONFIRE does not extend it. A new duration applies to sign-ins from then on; sessions already open keep their end.</p>" +
    '<label>Session duration<select name="Minutes">' +
    sessionChoices
      .map((minutes) => '<option value="' + minutes + '"' + (minutes === data.sessionMinutes ? " selected" : "") + ">" + duration(minutes) + "</option>")
      .join("") +
    "</select></label>" +
    proof(data) +
    '<p role="alert"></p><div class="actions"><button>Save session duration</button></div></form></section>' +
    '<section><h2 id="receipt-links-title">Receipts by link</h2><form class="rule-choice receipt-links" aria-labelledby="receipt-links-title">' +
    "<p>Someone without an account photographs a receipt and sends it. It waits at its booking until it is accepted.</p>" +
    '<div role="radiogroup" aria-labelledby="receipt-links-title">' + choices("ReceiptLinks", linkRules, data.receiptLinks) +
    '</div><p class="step-missing" role="status"></p>' + confirmChoice(data) + "</form></section>"
  );
}

// Saves of the policy still on their way, also from a view left meanwhile.
// Users opened again waits for them, so it shows what is saved.
const policySaves = new Set();

// linksChanged: told whether receipts can be asked for by link from now on.
export async function mountUsers(host, { api, identity, linksChanged }) {
  const root = document.createElement("div");
  root.className = "admin-console account-console";
  host.replaceChildren(root);
  root.innerHTML =
    '<h1>Users</h1><p role="status">Loading user accounts…</p>';
  let data,
    view = "accounts",
    saving = false;
  // Each message is a sentence of its own, so it is translated whole.
  function render(...messages) {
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
      messages.filter(Boolean).map((said) => "<span>" + esc(said) + "</span>").join(" ") +
      "</p>";
    if (view === "policy") return root.insertAdjacentHTML("beforeend", policyView(data));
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
              signsInWith(u, "Password") +
              (u.Active && lacksStep(data.secondStep, u) ? "<small>Second step missing</small>" : "") +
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
      .map((e) => "<span>" + esc(user.Role === "Audit" && e.Whole ? verbatim(e.Year) + " with all events" : verbatim(e.Year) + " · " + namedText(e)) + "</span>");
    return (
      '<div class="account-summary">' +
      state(user.Role, false) +
      state(user.Active ? "Active" : "Disabled", user.Active) +
      "</div>" +
      '<dl class="account-facts"><dt>Sign-in</dt><dd>' +
      own(user.Login) +
      "</dd><dt>Workspaces</dt><dd>" +
      (keepsBooks(user.Role) ? "All fiscal years and workspaces" : spaces.join(", ") || "No access") +
      "</dd><dt>Last sign-in</dt><dd>" +
      esc(late(user.LastLogin)) +
      "</dd><dt>Active sessions</dt><dd>" +
      user.Sessions +
      "</dd><dt>Passkeys</dt><dd>" +
      user.Passkeys +
      "</dd>" +
      stepFact(data.secondStep, user) + untilFact(user) + (user.MustChange
        ? "<dt>Password change</dt><dd>Required at next sign-in</dd>"
        : "") +
      '</dl><div class="actions">' +
      editorActions(user, data) +
      "</div>"
    );
  }
  async function refresh(message) {
    data = await api("admin/users");
    render(message);
  }
  // What was changed is saved; only the page may not know the state after it.
  const readAgain = () => api("admin/users").then((now) => ((data = now), ""), (error) => "Refresh the list. " + error.message);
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
          (action === "sessions" ? "" : proof(data)) +
          '<p role="alert"></p><div class="actions"><button type="button" class="secondary" data-account-cancel>Cancel</button><button>' +
          (action === "edit" ? "Save changes" : titles[action]) +
          "</button></div></form>";
      if (dialog.querySelector("[name=Role]")) fitRole(dialog.querySelector("form"));
      dialog.scrollTop = 0;
      if (dialog.open) (dialog.querySelector("input, select, textarea") || dialog.querySelector("button")).focus();
    }
    display(initialAction);
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.addEventListener("change", (e) => roleChosen(e, action === "create"));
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
          Events: f.getAll("Events"), Until: f.get("Until") || "",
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
        if (input.Password !== undefined) checkPassword(input.Password);
        const result = await api("admin/users", input);
        if (result.signedOut) {
          location.reload();
          return;
        }
        const login = input.Login?.trim();
        const id =
          user?.ID || (login.includes("@") ? login.toLowerCase() : login);
        view = "accounts";
        const unread = await readAgain();
        dialog.close();
        render("Changes saved.", unread);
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
  root.addEventListener("change", ({ target }) => {
    const form = target.closest(".rule-choice");
    if (form && ["SecondStep", "Accounts", "ReceiptLinks"].includes(target.name)) showChoice(form, data);
  });
  root.addEventListener("submit", async (e) => {
    const form = e.target.closest(".session-policy, .rule-choice");
    if (!form) return;
    e.preventDefault();
    if (saving) return;
    const f = new FormData(form), rule = f.get("SecondStep"), links = f.get("ReceiptLinks"), Accounts = f.getAll("Accounts");
    const submitter = e.submitter;
    saving = true;
    if (submitter) submitter.disabled = true;
    const proven = { CurrentPassword: f.get("CurrentPassword"), Code: f.get("Code") || "" };
    const request = rule ? api("admin/second-step", { SecondStep: rule, Accounts, Was: chosenUsers(data), ...proven })
      : links ? api("admin/receipt-links", { Allowed: links === "true", ...proven })
        : api("admin/session-policy", { Minutes: Number(f.get("Minutes")), ...proven });
    policySaves.add(request);
    const settled = () => policySaves.delete(request);
    request.then(settled, settled);
    const before = data.secondStep;
    try {
      Object.assign(data, await request);
      if (links) linksChanged(data.receiptLinks);
      if (rule) await ruleSaved(Accounts, before);
      else render(!links ? "Session duration saved. It applies to sign-ins from now on." : data.receiptLinks ? "Saved. Ask for a receipt in the details of a booking that lacks it." : "Saved. Links that were sent no longer work.");
      root.querySelector(rule ? ".second-step :checked" : links ? ".receipt-links :checked" : ".session-policy select")?.focus();
    } catch (error) {
      form.querySelector("[role=alert]").textContent = error.message;
      if (submitter) submitter.disabled = false;
    } finally {
      saving = false;
    }
  });
  // Everyone's time starts anew, except for those who stay ticked, or where the same rule was in force already: until when it runs
  // is read again. Whoever set the rule may need a second step as well, and hears it at once.
  async function ruleSaved(chosen, before) {
    const own = () => {
      const self = data.users.find((user) => user.ID === data.self), lacks = lacksStep(data.secondStep, self);
      identity.step = lacks ? { Due: self.Due || "", Over: !!self.Due && self.Due < today() } : null;
      return lacks;
    };
    for (const user of data.users) {
      const Chosen = chosen.includes(user.ID);
      Object.assign(user, { Chosen, Due: before === data.secondStep && user.Chosen && Chosen ? user.Due : "" });
    }
    own();
    const unread = await readAgain();
    // Whoever has left this page meanwhile may have set one up by now.
    if (!root.isConnected) return;
    render(own() ? "Saved. Your own account has no second step yet: set it up under Account and security." : "Saved. It applies to sign-ins from now on.", unread);
  }
  try {
    await Promise.allSettled(policySaves);
    await refresh();
  } catch (error) {
    root.querySelector("[role=status]").textContent = error.message;
  }
}
