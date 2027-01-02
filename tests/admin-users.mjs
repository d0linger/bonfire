import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { totp } from "./totp.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, basic } from "./local-api.mjs";
import { testPassword } from "./test-password.mjs";

const url = new URL(process.env.BONFIRE_URL);
if (!["localhost", "127.0.0.1"].includes(url.hostname) || url.port === "8137")
  throw Error("Isolierten lokalen Prüfstack angeben.");
async function request(
  path,
  { cookie, authorization, body, expected = 200 } = {},
) {
  const response = await fetch(new URL("/api/" + path, url), {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(cookie && { Cookie: cookie }),
      ...(authorization && { Authorization: authorization }),
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  assert.equal(
    response.status,
    expected,
    path + " · " + (response.ok ? "Antwortstatus prüfen" : text.slice(0, 180)),
  );
  return {
    data: response.ok ? JSON.parse(text) : null,
    cookie: response.headers.get("set-cookie")?.split(";")[0],
  };
}
const login = async (token, expected = 200) =>
  request("login", { authorization: token, body: {}, expected });
const { cookie: manager } = await login(admin);
const list = async () =>
  (await request("admin/users", { cookie: manager })).data.users;
const user = async (id) => (await list()).find((u) => u.ID === id);
const mutate = async (body, expected) =>
  request("admin/users", {
    cookie: manager,
    body: { Reason: "Fiktiver Abnahmelauf", CurrentPassword: testPassword(), ...body },
    expected,
  });
const edit = async (id, body, expected) =>
  mutate({ ID: id, Version: (await user(id)).Version, ...body }, expected);
const loginID = "kassa-" + randomUUID().slice(0, 10) + "@example.test";
const initial = randomUUID(),
  password = randomUUID();
const y = (await request("years", { cookie: manager })).data;
const year =
  y[0] ||
  (
    await request("years", {
      cookie: manager,
      body: { Name: "Fiktiv 2170", Starts: "2170-01-01", Ends: "2170-01-02" },
    })
  ).data;
const space = (await request("events?year=" + year.ID, { cookie: manager }))
  .data[0];
await request("admin/users", { expected: 401 });
await request("admin/users", { authorization: admin, expected: 401 });
await mutate({
  Action: "create",
  Login: "proof-required-" + randomUUID() + "@example.test",
  Role: "Read",
  Password: initial,
  CurrentPassword: "",
}, 403);
await mutate({
  Action: "create",
  Login: loginID.toUpperCase(),
  Label: "Fiktive Kassa",
  Role: "Kassa",
  Password: initial,
  MustChange: true,
  Events: [space.ID],
});
// Older clients can submit German role aliases. Responses always use the current role.
assert.equal((await user(loginID)).Role, "Write");
assert.equal((await user("leitung")).Role, "Admin");
const start = await login(basic(loginID, initial));
assert.equal(start.cookie, undefined);
assert.ok(start.data.passwordChange);
await request("events", {
  authorization: basic(loginID, initial),
  expected: 401,
});
await request("password-change", {
  body: { Ticket: start.data.passwordChange, Password: password },
});
await request("password-change", {
  body: { Ticket: start.data.passwordChange, Password: randomUUID() },
  expected: 410,
});
await login(basic(loginID, initial), 401);
let cashier = (await login(basic(loginID, password))).cookie;
await request("admin/users", { cookie: cashier, expected: 403 });
await request("admin/users", {
  cookie: cashier,
  body: { Action: "sessions", ID: "leitung" },
  expected: 403,
});
assert.ok((await user(loginID)).LastLogin);
assert.ok(
  (await request("events", { cookie: cashier })).data.some(
    (e) => e.ID === space.ID,
  ),
);
const copy = await user(loginID);
const newLogin = "umbenannt-" + randomUUID().slice(0, 8) + "@example.test";
await mutate({
  Action: "edit",
  ID: loginID,
  Version: copy.Version,
  Login: newLogin,
  Label: "Fiktive Kassa",
  Role: "Prüfung",
  Events: [],
});
assert.equal((await user(loginID)).Role, "Read");
await request("events", { cookie: cashier, expected: 401 });
await login(basic(loginID, password), 401);
cashier = (await login(basic(newLogin, password))).cookie;
assert.equal(
  (await request("workplace", { cookie: cashier })).data.user,
  loginID,
);
assert.deepEqual((await request("events", { cookie: cashier })).data, []);
await mutate({ Action: "disable", ID: loginID, Version: copy.Version }, 409);
await edit(loginID, { Action: "disable" });
await login(basic(newLogin, password), 401);
await edit(loginID, { Action: "enable" });
cashier = (await login(basic(newLogin, password))).cookie;
await edit(loginID, { Action: "sessions" });
await request("workplace", { cookie: cashier, expected: 401 });
const interim = randomUUID();
await edit(loginID, {
  Action: "password",
  Password: interim,
  MustChange: true,
});
await login(basic(newLogin, password), 401);
const pending = (await login(basic(newLogin, interim))).data.passwordChange;
await edit(loginID, { Action: "mfa" });
await request("password-change", {
  body: { Ticket: pending, Password: randomUUID() },
  expected: 410,
});
{
  assert.equal((await list()).filter((u) => u.Active && u.Role === "Admin").length, 1);
  await edit("leitung", { Action: "disable" }, 422);
  await edit(
    "leitung",
    { Action: "edit", Login: "leitung", Label: "", Role: "Write", Events: [] },
    422,
  );
}
const browser = await chromium.launch({
  executablePath: process.env.BONFIRE_BROWSER || undefined,
});
try {
  const management = await browser.newContext();
  await management.addCookies([
    {
      name: "bonfire_session",
      value: manager.split("=")[1],
      url: url.origin + "/api/",
    },
  ]);
  const page = await management.newPage();
  await page.goto(url.origin);
  await page.locator("#admin-navigation summary").click();
  await page
    .locator("#admin-navigation")
    .getByRole("link", { name: "Users", exact: true })
    .click();
  await page.getByRole("heading", { name: "User accounts" }).waitFor();

  // The session duration is chosen on the sign-in policy tab with the
  // administrator's password and applies to the next sign-in. The default is
  // restored afterwards, so the other suites start from it.
  await page.getByRole("button", { name: "Sign-in policy", exact: true }).click();
  const policy = page.locator(".session-policy");
  const chosen = page.locator(".account-facts dt:has-text('Session duration') + dd");
  assert.equal(await chosen.innerText(), "30 minutes");
  assert.equal(await policy.getByLabel("Session duration").inputValue(), "30");
  await policy.getByLabel("Session duration").selectOption("240");
  await policy.getByLabel("Your current password").fill("not the password");
  await policy.getByRole("button", { name: "Save session duration" }).click();
  await policy.getByRole("alert").filter({ hasText: "Check your current password." }).waitFor();
  try {
    await policy.getByLabel("Your current password").fill(testPassword());
    await policy.getByRole("button", { name: "Save session duration" }).click();
    await page.getByText("Session duration saved. It applies to sign-ins from now on.", { exact: true }).waitFor();
    assert.equal(await chosen.innerText(), "4 hours");
    assert.equal(
      await page.evaluate(() => document.activeElement?.closest(".session-policy") !== null),
      true,
    );
    const longer = await fetch(new URL("/api/login", url), {
      method: "POST",
      headers: { Authorization: admin, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(longer.status, 200);
    assert.match(longer.headers.get("set-cookie") ?? "", /Max-Age=14400/);

    // Users left and opened again while a save has not reached the server yet
    // waits for that save, and then shows the saved duration.
    let holdSave = true, saveReached, releaseSave;
    const saveSent = new Promise((done) => (saveReached = done));
    const saveHeld = new Promise((done) => (releaseSave = done));
    await page.route("**/api/admin/session-policy", async (route) => {
      if (!holdSave) return route.fallback();
      holdSave = false;
      saveReached();
      await saveHeld;
      await route.continue();
    });
    await policy.getByLabel("Session duration").selectOption("60");
    await policy.getByLabel("Your current password").fill(testPassword());
    await policy.getByRole("button", { name: "Save session duration" }).click();
    await saveSent;
    const navigation = page.locator("#admin-navigation");
    const usersTitle = page.getByRole("heading", { name: "Users", exact: true, level: 1 });
    if (!(await navigation.evaluate((details) => details.open))) await navigation.locator("summary").click();
    await navigation.getByRole("link", { name: "Audit log", exact: true }).click();
    await usersTitle.waitFor({ state: "detached" });
    if (!(await navigation.evaluate((details) => details.open))) await navigation.locator("summary").click();
    await navigation.getByRole("link", { name: "Users", exact: true }).click();
    await page.getByText("Loading user accounts…", { exact: true }).waitFor();
    await new Promise((done) => setTimeout(done, 500));
    assert.equal(await page.getByRole("heading", { name: "User accounts" }).count(), 0);
    releaseSave();
    await page.getByRole("heading", { name: "User accounts" }).waitFor();
    await page.getByRole("button", { name: "Sign-in policy", exact: true }).click();
    assert.equal(await chosen.innerText(), "1 hour");
    await page.unroute("**/api/admin/session-policy");
  } finally {
    await request("admin/session-policy", {
      cookie: manager,
      body: { Minutes: 30, CurrentPassword: testPassword() },
    });
  }
  await page.getByRole("button", { name: "User accounts", exact: true }).click();
  await page.getByRole("heading", { name: "User accounts" }).waitFor();
  await page
    .getByRole("button", { name: "Create user", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByLabel("Email or username")
    .waitFor();
  assert.equal(
    await page.getByRole("dialog").getByLabel("Role").inputValue(),
    "Write",
  );
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Cancel" })
    .click();
  await page.getByRole("button", { name: "Fiktive Kassa " + newLogin }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByRole("heading", { name: "Fiktive Kassa", exact: true })
    .waitFor();
  await dialog.getByRole("button", { name: "Edit account" }).click();
  assert.deepEqual(
    (
      await dialog.locator('select[name="Role"] option').allTextContents()
    ).sort(),
    ["Admin", "Audit", "Read", "Write"],
  );
  assert.equal(
    await dialog.locator('select[name="Role"]').inputValue(),
    "Read",
  );
  await dialog.getByLabel("Display name").fill("Fiktive Kassa Test");
  await dialog.getByLabel("Reason").fill("Synthetischer Oberflächentest");
  await dialog.getByLabel("Your current password").fill(testPassword());
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await page.getByText("Changes saved.", { exact: true }).waitFor();
  assert.equal((await user(loginID)).Label, "Fiktive Kassa Test");
  const changed = await browser.newPage();
  await changed.goto(url.origin);
  await changed.locator("#login [name=user]").fill(newLogin);
  await changed.locator("#login [name=pass]").fill(interim);
  await changed.getByRole("button", { name: "Sign in", exact: true }).click();
  await changed
    .getByRole("heading", { name: "Set a new password" })
    .waitFor();
  const newSecret = randomUUID();
  await changed.getByLabel("New password", { exact: true }).fill(newSecret);
  await changed.getByLabel("Confirm new password").fill(newSecret);
  // While the password is being stored, neither button leaves the page.
  let store;
  const stored = new Promise((resolve) => (store = resolve));
  await changed.route("**/api/password-change", async (route) => {
    await stored;
    await route.continue();
  });
  await changed.getByRole("button", { name: "Save password" }).click();
  assert.ok(await changed.getByRole("button", { name: "Back to sign-in" }).isDisabled());
  store();
  await changed.locator("#login").waitFor();
  await edit(loginID, {
    Action: "edit",
    Role: "Read",
    Login: newLogin,
    Label: "Fiktive Kassa Test",
    Events: [space.ID],
  });
  await changed.locator("#login [name=user]").fill(newLogin);
  await changed.locator("#login [name=pass]").fill(newSecret);
  await changed.getByRole("button", { name: "Sign in", exact: true }).click();
  await changed
    .locator("nav")
    .getByRole("link", { name: "Cashbook", exact: true })
    .click();
  const journal = changed.locator("article");
  await journal
    .getByRole("heading", { name: "Cashbook", exact: true })
    .waitFor();
  assert.equal(
    await journal
      .locator('[data-act="focusEntry"], [data-edit], [data-lifecycle]')
      .count(),
    0,
  );
  await changed.locator("#admin-navigation summary").click();
  const links = changed.locator("#admin-navigation");
  assert.equal(
    await links.getByRole("link", { name: "Audit log", exact: true }).count(),
    1,
  );
  assert.equal(
    await links.getByRole("link", { name: "Users", exact: true }).count(),
    0,
  );
  const selfSecurity = url.origin + "/api/account/security";
  const startMFA = await changed.request.post(selfSecurity, {
    data: { action: "mfa-begin", password: newSecret },
  });
  assert.equal(startMFA.status(), 200);
  const setup = await startMFA.json();
  assert.equal(
    (
      await changed.request.post(selfSecurity, {
        data: { action: "mfa-confirm", code: totp(setup.secret) },
      })
    ).status(),
    200,
  );
  await page
    .getByRole("button", { name: "Refresh", exact: true })
    .click();
  const row = page
    .locator("tr")
    .filter({ has: page.locator('[data-account-id="' + loginID + '"]') });
  await row.getByText("TOTP enabled").waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await row.getByText("Read", { exact: true }).click();
  await dialog.getByRole("heading", { name: "Fiktive Kassa Test" }).waitFor();
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    const contrast = await dialog
      .getByText("Read", { exact: true })
      .evaluate((el) => {
        function luminance(rgb) {
          const [r, g, b] = rgb
            .match(/[\d.]+/g)
            .map(Number)
            .map((v) => {
              const s = v / 255;
              return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
            });
          return 0.2126 * r + 0.7152 * g + 0.0722 * b;
        }
        const style = getComputedStyle(el);
        const a = luminance(style.color),
          b = luminance(style.backgroundColor);
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      });
    assert.ok(
      contrast >= 4.5,
      "Rollenkontrast " + colorScheme + ": " + contrast,
    );
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth));
  }
  async function confirmAction(label, password) {
    await dialog.getByRole("button", { name: label, exact: true }).click();
    await dialog.getByLabel("Reason").fill("Synthetischer Verwaltungstest");
    await dialog.getByLabel("Your current password").fill(testPassword());
    if (password) await dialog.getByLabel("Temporary password").fill(password);
    await dialog.getByRole("button", { name: label, exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    await page.waitForFunction(
      (id) => document.activeElement?.dataset.accountId === id,
      loginID,
    );
  }
  await confirmAction("Reset second factor");
  assert.equal((await user(loginID)).MFA, false);
  await row.locator("button").click();
  await confirmAction("Disable account");
  assert.equal((await user(loginID)).Active, false);
  await login(basic(newLogin, newSecret), 401);
  await row.locator("button").click();
  await confirmAction("Enable account");
  const reset = randomUUID();
  await row.locator("button").click();
  await confirmAction("Reset password", reset);
  assert.ok((await login(basic(newLogin, reset))).data.passwordChange);
  // Nobody is offered the deletion of the account they are signed in with.
  await page.locator('[data-account-id="leitung"]').click();
  await dialog.getByRole("button", { name: "Edit account" }).waitFor();
  assert.equal(await dialog.getByRole("button", { name: "Delete account" }).count(), 0);
  await dialog.getByRole("button", { name: "Close" }).click();
  await dialog.waitFor({ state: "hidden" });
  const last = await user(loginID);
  await row.locator("button").click();
  await dialog.getByRole("button", { name: "Delete account", exact: true }).click();
  await dialog.getByLabel("Reason").fill("Synthetischer Verwaltungstest");
  await dialog.getByLabel("Your current password").fill(testPassword());
  await dialog.getByRole("button", { name: "Delete account", exact: true }).click();
  // The deletion asks to confirm that it cannot be undone.
  assert.ok(await dialog.isVisible());
  await dialog.getByLabel("I understand that the deletion cannot be undone").check();
  await dialog.getByRole("button", { name: "Delete account", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await row.waitFor({ state: "detached" });
  assert.equal(await user(loginID), undefined);
  await login(basic(newLogin, reset), 401);
  await mutate({ Action: "enable", ID: loginID, Version: last.Version + 1 }, 404);
  await mutate(
    { Action: "create", Login: newLogin, Role: "Read", Password: initial },
    409,
  );
} finally {
  await browser.close();
}
console.log(
  "PASS Benutzerverwaltung, eigene Sitzung und Rechte, Zugriffsbereiche, stabile Kontoidentität, Passwortwechsel und Ticketablauf, Widerruf, Sperre, Löschen und Schutz des letzten aktiven Admins",
);
