// The second step at sign-in. An administrator says who needs one. Such an account is led to where it sets one up, can put
// it off for 14 days, and confirms its password with a fingerprint, a code or a recovery code from then on.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, databaseOf, disposableProject, onlineClient } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";
import { totp } from "./totp.mjs";

const url = new URL(disposableURL());
// Passkeys belong to a name, not to a number.
url.hostname = "localhost";
const origin = url.origin, call = await onlineClient(), sql = databaseOf(disposableProject());
const tag = randomUUID().slice(0, 8), password = randomUUID(), writer = "step-writer-" + tag, late = "step-late-" + tag, reader = "step-reader-" + tag;
const event = (await call("events")).find((e) => !e.Closed)?.ID;
for (const [Name, Role] of [[writer, "Write"], [late, "Write"], [reader, "Read"]]) await createUser(admin, { Name, Password: password, Role, Event: event });
const last = sql("SELECT to_char((now() AT TIME ZONE 'Europe/Vienna')::date+14,'DD/MM/YYYY')");
const signsIn = async (user) => {
  const answer = await fetch(origin + "/api/login", { method: "POST", headers: { Authorization: basic(user, password) } });
  return answer.status;
};

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const open = async (options = { viewport: { width: 1280, height: 860 } }) => {
    const context = await browser.newContext(options), page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin);
    await page.locator("#login").waitFor();
    return page;
  };
  const touch = async (page) => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: {
      protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    return (isUserVerified) => cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified });
  };
  const signIn = async (page, user, secret = password) => {
    await page.locator("#login [name=user]").fill(user);
    await page.locator("#login [name=pass]").fill(secret);
    await page.locator("#login button:not([type=button])").click();
  };
  const press = (page, name) => page.getByRole("button", { name, exact: true }).click();
  const signOut = async (page) => {
    await press(page, "Sign out");
    await page.locator("#login").waitFor();
  };
  const heading = (page, name) => page.getByRole("heading", { name, exact: true });
  const overview = (page) => heading(page, "Financial overview").waitFor();
  const accessible = async (page, part) => {
    const report = await new AxeBuilder({ page }).include(part).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), []);
  };
  const fits = async (page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen.");

  // The administrator chooses. What the choice means is said before it is saved, and saving it takes the password.
  const desk = await open();
  await signIn(desk, "leitung", testPassword());
  await overview(desk);
  assert.equal(await desk.locator("#step-check").isVisible(), false);
  await desk.goto(origin + "/#Benutzer");
  await press(desk, "Sign-in policy");
  // Another tab shows the rule of now for longer.
  const beside = await desk.context().newPage(), before = beside.locator(".second-step");
  beside.setDefaultTimeout(15000);
  beside.on("pageerror", (error) => errors.push(error.message));
  await beside.goto(origin + "/#Benutzer");
  await press(beside, "Sign-in policy");
  const rule = desk.locator(".second-step"), says = rule.locator(".step-missing"), save = rule.getByRole("button", { name: "Save", exact: true });
  assert.equal(await rule.locator(":checked").inputValue(), "voluntary");
  assert.deepEqual([await says.innerText(), await save.isVisible()], ["", false]);
  await rule.getByText("For everyone who books").click();
  assert.match(await says.innerText(), /^\d+ accounts have none yet\. They are led there at their next sign-in and have 14 days\.$/);
  await accessible(desk, ".second-step");
  await rule.locator("[name=CurrentPassword]").fill("not the password");
  await save.click();
  await rule.getByRole("alert").getByText("Check your current password.").waitFor();
  assert.equal((await call("admin/users")).secondStep, "voluntary");
  await rule.locator("[name=CurrentPassword]").fill(testPassword());
  await save.click();
  await desk.getByText("Saved. Your own account has no second step yet: set it up under Account and security.").waitFor();
  assert.deepEqual([await rule.locator(":checked").inputValue(), await save.isVisible()], ["writers", false]);
  // The overview tells it as well, and leads there.
  await desk.goto(origin + "/#" + encodeURIComponent("Übersicht"));
  await overview(desk);
  const reminder = desk.locator("#step-check");
  assert.match(await reminder.innerText(), /From your next sign-in you have 14 days to set it up\./);
  await reminder.getByRole("button").click();
  const box = (page) => page.locator(".step-setup");
  await box(desk).waitFor();
  assert.equal(await box(desk).getByRole("button", { name: "Later" }).count(), 0);

  // Whoever only reads is not asked. Whoever books is led to where it is set up, at each sign-in, and can go on for now.
  const reads = await open();
  await signIn(reads, reader);
  await reads.locator("#fiscal-switch").waitFor({ state: "attached" });
  assert.deepEqual([await box(reads).count(), await reads.locator("#step-check").isVisible()], [0, false]);
  const page = await open(), verified = await touch(page);
  await signIn(page, writer);
  await box(page).waitFor();
  assert.match(await box(page).innerText(), new RegExp("Until " + last + " your password alone is still enough"));
  await accessible(page, ".step-setup");
  await press(page, "Later");
  await overview(page);
  assert.match(await page.locator("#step-check").innerText(), new RegExp("Until " + last));
  await signOut(page);
  await signIn(page, writer);
  await box(page).waitFor();
  // Signed out right here, the next sign-in leads here as well, and "Later" still goes on.
  await signOut(page);
  await signIn(page, writer);
  await press(page, "Later");
  await overview(page);
  await page.locator("#step-check").getByRole("button").click();
  await box(page).waitFor();
  assert.equal(await box(page).getByRole("button", { name: "Later" }).count(), 0);
  await signOut(page);
  await signIn(page, writer);

  // A fingerprint comes with recovery codes. Then the page wanted follows.
  await press(page, "Use fingerprint or face");
  const dialog = page.locator("dialog[open]");
  await dialog.locator("[name=name]").fill("Synthetic phone");
  await dialog.locator("[name=password]").fill(password);
  await dialog.getByRole("button", { name: "Add passkey" }).click();
  await dialog.locator(".recovery-codes").waitFor();
  const codes = await dialog.locator("li code").allTextContents();
  assert.equal(codes.length, 8);
  await dialog.getByRole("button", { name: "Saved, close" }).click();
  await box(page).getByText("From now on you confirm each sign-in with it.").waitFor();
  await page.getByText("Your passkey confirms each sign-in · Remaining recovery codes: 8").waitFor();
  await press(page, "Continue");
  await overview(page);
  assert.equal(await page.locator("#step-check").isVisible(), false);

  // From now on the password alone opens nothing. A finger that is not recognized neither.
  assert.equal(await signsIn(writer), 401);
  await signOut(page);
  await signIn(page, writer);
  await heading(page, "Is it you?").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Confirm");
  assert.equal(await page.getByRole("button", { name: "Enter the code from the app" }).count(), 0);
  await accessible(page, ".auth-card");
  await verified(false);
  await press(page, "Confirm");
  await page.getByText("The passkey request was cancelled or expired.").waitFor();
  await verified(true);
  await press(page, "Confirm");
  await overview(page);

  // The last way stays while one is required, and the codes can be replaced without an app.
  await press(page, "Account and security");
  await press(page, "Remove");
  assert.match(await dialog.innerText(), /This account needs a second step at sign-in\. Set up another one before you remove this one\./);
  assert.equal(await dialog.locator("input").count(), 0);
  await dialog.getByRole("button", { name: "Close" }).click();
  await press(page, "Set up authenticator");
  await dialog.locator("[name=password]").fill(password);
  await dialog.getByRole("button", { name: "Set up authenticator" }).click();
  await dialog.locator("canvas").waitFor();
  const seed = await dialog.locator("code").textContent();
  await dialog.locator("[name=code]").fill(totp(seed));
  await dialog.getByRole("button", { name: "Enable" }).click();
  await dialog.locator(".recovery-codes").waitFor();
  const fresh = await dialog.locator("li code").allTextContents();
  await dialog.getByRole("button", { name: "Saved, close" }).click();
  await page.getByText("Authenticator enabled · Remaining recovery codes: 8").waitFor();

  // With an app beside it, each way leads to the others.
  await signOut(page);
  await signIn(page, writer);
  await press(page, "Enter the code from the app");
  assert.match(await page.locator(".auth-hint").innerText(), new RegExp(writer));
  await press(page, "Use a recovery code");
  await press(page, "Confirm with fingerprint or face");
  await heading(page, "Is it you?").waitFor();
  await press(page, "Use a recovery code");
  await page.locator("#loginFactor [name=otp]").fill(codes[0]);
  await press(page, "Verify");
  await page.getByText("The code is invalid or has already been used.").waitFor();
  await page.locator("#loginFactor [name=otp]").fill(fresh[0]);
  await press(page, "Verify");
  await page.getByText("Authenticator enabled · Remaining recovery codes: 7").waitFor();
  assert.equal(await box(page).count(), 0);
  // The code from the app: the one it was set up with counts no more, the next one does.
  await signOut(page);
  await signIn(page, writer);
  await press(page, "Enter the code from the app");
  await page.locator("#loginFactor [name=otp]").fill(totp(seed, 1));
  await press(page, "Verify");
  await page.getByText("Authenticator enabled · Remaining recovery codes: 7").waitFor();
  // A passkey for another address is named as one. It is no second step: the app stays, the passkey may go.
  const belongs = (address) => sql("UPDATE passkeys SET rp_id='" + address + "' WHERE username='" + writer + "'");
  belongs("elsewhere.invalid");
  await page.reload();
  await page.getByText("· For another address").waitFor();
  await press(page, "Disable authenticator");
  assert.match(await dialog.innerText(), /Set up another one before you remove this one\./);
  await dialog.getByRole("button", { name: "Close" }).click();
  await press(page, "Remove");
  await dialog.locator("[name=password]").waitFor();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  belongs("localhost");

  // A browser that cannot ask for a finger offers what it can.
  const old = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await old.addInitScript(() => delete window.PublicKeyCredential);
  const other = await old.newPage();
  other.setDefaultTimeout(15000);
  other.on("pageerror", (error) => errors.push(error.message));
  await other.goto(origin);
  await signIn(other, writer);
  await heading(other, "Verify sign-in").waitFor();
  assert.equal(await other.getByRole("button", { name: "Confirm with fingerprint or face" }).count(), 0);
  await press(other, "Back to sign-in");
  await other.route("**/api/login", (route) => route.fulfill({ json: { challenge: "synthetic", passkey: true, code: false, recovery: false } }));
  await signIn(other, writer);
  await other.getByText("this browser cannot ask for your fingerprint or your face here").waitFor();
  await fits(other);
  await accessible(other, ".auth-card");

  // The administrator sees who lacks one and until when, and gives more time once it is over.
  const details = async (user) => {
    await desk.goto(origin + "/#Benutzer");
    await desk.reload();
    const line = desk.locator("tr").filter({ hasText: user });
    await line.waitFor();
    const cell = (await line.locator("[data-label=Authentication]").innerText()).replace(/\s+/g, " ");
    await line.locator("[data-account-id]").click();
    return cell;
  };
  const editor = desk.locator("dialog[open]"), more = editor.getByRole("button", { name: "Give more time" });
  assert.equal(await details(writer), "TOTP enabled");
  assert.equal(await editor.getByRole("button", { name: "Reset second factor" }).count(), 1);
  assert.doesNotMatch(await editor.innerText(), /Second step/);
  assert.equal(await details(late), "Password Second step missing");
  assert.match(await editor.innerText(), /Its 14 days start with the next sign-in\./);
  assert.equal(await more.count(), 0);
  assert.equal(await signsIn(late), 200);
  await details(late);
  assert.match(await editor.innerText(), new RegExp("The password alone is enough until " + last));
  // The same rule saved again, by who did not know of it yet, starts nobody's time anew, and is not said to.
  assert.equal(await before.locator(":checked").inputValue(), "voluntary");
  await before.getByText("For everyone who books").click();
  await before.locator("[name=CurrentPassword]").fill(testPassword());
  await before.getByRole("button", { name: "Save", exact: true }).click();
  await beside.getByText("Saved. Your own account has no second step yet: set it up under Account and security.").waitFor();
  await press(beside, "User accounts");
  await beside.locator("tr").filter({ hasText: late }).locator("[data-account-id]").click();
  assert.match(await beside.locator("dialog[open]").innerText(), new RegExp("The password alone is enough until " + last));
  await beside.close();
  sql("UPDATE users SET factor_due=factor_due-15 WHERE name='" + late + "'");
  const overdue = await open();
  await signIn(overdue, late);
  await overdue.locator("#notice").getByText("its 14 days to set one up are over").waitFor();
  assert.match(await overdue.locator(".forgotten").innerText(), /Another administrator can reset it/);
  await details(late);
  assert.match(await editor.innerText(), /The time to set it up ended on /);
  await more.click();
  await editor.locator("[name=Reason]").fill("Synthetic delay");
  await editor.locator("[name=CurrentPassword]").fill(testPassword());
  await more.click();
  await desk.getByText("Changes saved.").waitFor();
  await signIn(overdue, late);
  await box(overdue).waitFor();

  // Voluntary again, nobody is asked for more than before.
  await press(desk, "Sign-in policy");
  await rule.getByText("Voluntary").click();
  assert.equal(await says.innerText(), "");
  await rule.locator("[name=CurrentPassword]").fill(testPassword());
  // It is saved also where the accounts cannot be read again.
  await desk.route("**/api/admin/users", (route) => route.abort());
  await save.click();
  await desk.getByText("Saved. It applies to sign-ins from now on.").waitFor();
  await desk.getByText("Refresh the list. The server cannot be reached. Check the connection and try again.").waitFor();
  assert.equal(sql("SELECT count(*) FROM users WHERE factor_due IS NOT NULL"), "0");
  assert.equal(await signsIn(late), 200);
  // Who has the app is still asked, as before.
  assert.equal(await signsIn(writer), 401);

  // Or single users: the administrator ticks them, also one who only reads. Nobody else is asked.
  await desk.unroute("**/api/admin/users");
  const policy = async () => {
    await desk.goto(origin + "/#Benutzer");
    await desk.reload();
    await press(desk, "Sign-in policy");
  };
  await policy();
  const people = rule.locator(".step-people"), tick = (user) => people.getByRole("checkbox", { name: new RegExp(user) });
  const ticked = () => people.locator(":checked").evaluateAll((all) => all.map((one) => one.value).sort());
  assert.equal(await people.isVisible(), false);
  await rule.getByText("For chosen users").click();
  assert.deepEqual([await says.innerText(), await save.isVisible(), await ticked()], ["Tick at least one user.", false, []]);
  const line = async (user) => (await people.locator("label").filter({ hasText: user }).innerText()).replace(/\s+/g, " ");
  assert.deepEqual([await line(writer), await line(reader)], [writer + " Write · TOTP enabled", reader + " Read · Has none yet"]);
  await tick(writer).check();
  assert.equal(await says.innerText(), "Every account it concerns has one already.");
  await tick(reader).check();
  assert.equal(await says.innerText(), "1 account has none yet. It is led there at its next sign-in and has 14 days.");
  await accessible(desk, ".second-step");
  await rule.locator("[name=CurrentPassword]").fill(testPassword());
  await save.click();
  await desk.getByText("Saved. It applies to sign-ins from now on.").waitFor();
  assert.deepEqual([await ticked(), await save.isVisible()], [[reader, writer].sort(), false]);
  assert.equal(await says.innerText(), "1 account has none yet. Its details say how long it can do without.");
  const only = await open({ viewport: { width: 390, height: 844 } });
  await signIn(only, reader);
  await box(only).waitFor();
  await fits(only);
  await press(only, "Later");
  await only.locator("#step-check").getByText("Until " + last).waitFor();
  assert.deepEqual([await signsIn(late), sql("SELECT factor_due IS NULL FROM users WHERE name='" + late + "'")], [200, "t"]);
  // Another tick is another choice, and none once it is taken back. What another administrator ticked meanwhile is not lost.
  await policy();
  await tick(late).check();
  assert.deepEqual([await says.innerText(), await save.isVisible()], ["Newly ticked users without one are led there at their next sign-in and have 14 days. For those ticked before, the time runs on.", true]);
  await tick(late).uncheck();
  assert.equal(await save.isVisible(), false);
  await tick(writer).uncheck();
  // Nobody is added: who stays keeps the day the details tell.
  assert.equal(await says.innerText(), "1 account has none yet. Its details say how long it can do without.");
  sql("UPDATE users SET factor_chosen=true WHERE name='" + late + "'");
  await rule.locator("[name=CurrentPassword]").fill(testPassword());
  await save.click();
  await rule.getByRole("alert").getByText("The users changed meanwhile. Open this page again.").waitFor();
  // Whoever stays ticked keeps the days that run, also where the accounts cannot be read again. Who is no longer ticked is free.
  const left = sql("UPDATE users SET factor_due=factor_due-2 WHERE name='" + reader + "' RETURNING to_char(factor_due,'DD/MM/YYYY')").split("\n")[0];
  await policy();
  assert.deepEqual(await ticked(), [late, reader, writer].sort());
  await tick(writer).uncheck();
  await rule.locator("[name=CurrentPassword]").fill(testPassword());
  await desk.route("**/api/admin/users", (route) => route.abort());
  await save.click();
  await desk.getByText("Refresh the list. The server cannot be reached.").waitFor();
  assert.deepEqual(await ticked(), [late, reader].sort());
  await press(desk, "User accounts");
  await desk.locator("tr").filter({ hasText: reader }).locator("[data-account-id]").click();
  assert.match(await editor.innerText(), new RegExp("The password alone is enough until " + left));
  assert.equal(sql("SELECT string_agg(name||' '||coalesce(to_char(factor_due,'DD/MM/YYYY'),'none'),', ' ORDER BY name) FROM users WHERE factor_chosen"), [late + " none", reader + " " + left].sort().join(", "));
  assert.deepEqual(errors, []);
  console.log("PASS second step at sign-in: who needs one, by a rule or ticked, 14 days to set it up, fingerprint, code and recovery code, more time.");
} finally {
  // The other suites sign in with a password alone.
  sql("UPDATE session_policy SET second_step='voluntary'; UPDATE users SET factor_due=NULL,factor_chosen=false");
  await browser.close();
}
