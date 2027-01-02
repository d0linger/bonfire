// Who signed in to an account, and who tried to. Each person sees their own sign-ins with the device. After a refused attempt
// the overview says so at the next sign-in, until they know of it or have a new password.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, databaseOf, disposableProject, onlineClient } from "./local-api.mjs";
import { openPage } from "./navigation.mjs";
import { disposableURL } from "./test-password.mjs";

const origin = new URL(disposableURL()).origin, call = await onlineClient(), sql = databaseOf(disposableProject());
const tag = randomUUID().slice(0, 8), password = randomUUID(), chosen = randomUUID(), name = "seen-" + tag, other = "other-" + tag;
const event = (await call("events")).find((e) => !e.Closed)?.ID;
for (const Name of [name, other]) await createUser(admin, { Name, Password: password, Role: "Read", Event: event });
const windows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0";
// Somebody tries from elsewhere. In the database the attempt moves to the day and time that the test names.
async function tried(user, secret, at, agent = windows) {
  const answer = await fetch(origin + "/api/login", { method: "POST", headers: { Authorization: basic(user, secret), "User-Agent": agent } });
  assert.equal(answer.status, 401);
  sql("UPDATE sign_ins SET at=" + at + " WHERE id=(SELECT max(id) FROM sign_ins WHERE username='" + user + "' AND refused<>'')");
}
const daysAgo = (days, time) => "((now() AT TIME ZONE 'Europe/Vienna')::date-" + days + "+time '" + time + "') AT TIME ZONE 'Europe/Vienna'";
const spoken = (days) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })
  .format(new Date(sql("SELECT (now() AT TIME ZONE 'Europe/Vienna')::date-" + days)));

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const open = async (options) => {
    const context = await browser.newContext(options), page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin);
    await page.locator("#login").waitFor();
    return page;
  };
  const signIn = async (page, user, secret = password) => {
    await page.locator("#login [name=user]").fill(user);
    await page.locator("#login [name=pass]").fill(secret);
    await page.locator("#login button:not([type=button])").click();
  };
  const press = (page, text) => page.getByRole("button", { name: text, exact: true }).click();
  const overview = (page) => page.getByRole("heading", { name: "Financial overview", exact: true }).waitFor();
  const accessible = async (page, part) => {
    const report = await new AxeBuilder({ page }).include(part).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), []);
  };
  const fits = async (page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen.");
  const rows = async (page) => (await page.locator(".sign-ins li").all()).reduce(async (all, row) => [...(await all), (await row.innerText()).replace(/\s*\n\s*/g, " | ")], Promise.resolve([]));
  const box = (page) => page.locator("#attempt-check"), account = (page) => page.getByRole("heading", { name: "Last sign-ins", exact: true });

  // One's own slip right before signing in raises no notice, and the list has both.
  const desk = await open({ viewport: { width: 1280, height: 860 } });
  await signIn(desk, name, "a slip of the finger");
  await desk.getByText("Sign-in failed.", { exact: false }).first().waitFor();
  await signIn(desk, name);
  await overview(desk);
  assert.equal(await box(desk).isVisible(), false, "One's own slip is told as an attempt.");
  await openPage(desk, "Account and security");
  await account(desk).waitFor();
  const first = await rows(desk);
  assert.equal(first.length, 2);
  assert.match(first[0], /^Today, \d\d:\d\d \| Chrome · \S+ \| Now$/);
  assert.match(first[1], /^Today, \d\d:\d\d \| Chrome · \S+ \| Wrong password \| Refused$/);
  assert.equal(await desk.locator(".sign-in-told").count(), 0);

  // Somebody else tried twice. The phone hears of it at its next sign-in, in words that name the day and both times.
  await tried(name, "not the password", daysAgo(3, "22:41"));
  await tried(name, "not the password", daysAgo(3, "22:42"));
  const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await signIn(phone, name);
  await overview(phone);
  await box(phone).waitFor();
  assert.deepEqual((await box(phone).innerText()).split(/\s*\n\s*/), [
    "2 sign-in attempts were refused", "On " + spoken(3) + " at 22:41 and 22:42 the password was wrong.",
    "Device: Firefox · Windows", "If that was not you, change your password.", "Change password", "That was me",
  ]);
  await fits(phone);
  await accessible(phone, "#attempt-check");
  await phone.goto(origin + "/#Journal");
  await box(phone).waitFor({ state: "hidden" });
  // Nobody else hears of it.
  const stranger = await open({ viewport: { width: 1280, height: 860 } });
  await signIn(stranger, other);
  await overview(stranger);
  assert.equal(await box(stranger).isVisible(), false, "Another account is told of the attempts.");

  // On the account's page the same stands above the list, which has the device.
  await openPage(phone, "Account and security");
  await account(phone).waitFor();
  assert.match(await phone.locator(".sign-in-told").innerText(), /^2 sign-in attempts were refused\n/);
  assert.equal((await rows(phone)).filter((row) => row === spoken(3) + ", 22:41 to 22:42 | Firefox · Windows | Wrong password | 2× refused").length, 1);
  await fits(phone);
  await accessible(phone, ".sign-ins");
  // "That was me", whose answer takes its time while another change draws the notice anew.
  async function confirmed(meanwhile = async () => {}) {
    /** @type {() => void} */
    let arrives = () => {};
    const late = new Promise((done) => { arrives = () => done(undefined); });
    await phone.route("**/api/account/sign-ins", async (route) => {
      await late;
      await route.continue();
    }, { times: 1 });
    await press(phone, "That was me");
    await meanwhile();
    await press(phone, "Sign out other sessions");
    await phone.getByRole("dialog", { name: "Sign out other sessions" }).getByRole("button", { name: "Sign out other sessions", exact: true }).click();
    await phone.getByText("Account settings updated.", { exact: true }).waitFor();
    assert.equal(await phone.locator(".sign-in-told").count(), 1);
    arrives();
    await phone.getByText("Noted. The attempts stay in the list.", { exact: true }).waitFor();
  }
  // It ends the notice here and on the overview. The list keeps the attempts.
  await confirmed();
  assert.equal(await phone.locator(".sign-in-told").count(), 0);
  assert.equal((await rows(phone)).some((row) => row.endsWith("| 2× refused")), true);
  await openPage(phone, "Overview");
  await overview(phone);
  assert.equal(await box(phone).isVisible(), false);

  // A later attempt is told again, and one that came while it was confirmed is still told then. From the overview the way leads
  // straight to a new password, which settles it.
  await tried(name, "still not the password", daysAgo(2, "04:20"));
  await phone.reload();
  await box(phone).waitFor();
  // The computer was signed out by now, and is another session again.
  await desk.reload();
  await signIn(desk, name);
  await account(desk).waitFor();
  await openPage(phone, "Account and security");
  await confirmed(() => tried(name, "still not the password", daysAgo(1, "03:10")));
  assert.equal(await phone.locator(".sign-in-told").count(), 1, "An attempt that came meanwhile is not told any more.");
  await openPage(phone, "Overview");
  await phone.reload();
  await box(phone).waitFor();
  assert.match(await box(phone).innerText(), new RegExp("^One sign-in attempt was refused\\s+On " + spoken(1) + " at 03:10 the password was wrong\\."));
  await press(phone, "Change password");
  const dialog = phone.getByRole("dialog", { name: "Change password" });
  await dialog.waitFor();
  await accessible(phone, "dialog");
  await dialog.locator("[name=password]").fill(password);
  for (const field of ["newPassword", "repeat"]) await dialog.locator("[name=" + field + "]").fill(chosen);
  await dialog.getByRole("button", { name: "Change password", exact: true }).click();
  await phone.getByText("Account settings updated.", { exact: true }).waitFor();
  assert.equal(await phone.locator(".sign-in-told").count(), 0, "A new password does not settle the attempts.");
  await openPage(phone, "Overview");
  await overview(phone);
  assert.equal(await box(phone).isVisible(), false);

  // "That was me" on the overview. Long lists fold, and German has its own words for all of it.
  await tried(name, password, daysAgo(2, "01:00"));
  await phone.reload();
  await press(phone, "That was me");
  await phone.getByText("Noted. The attempts stay listed under “Account and security”.", { exact: true }).waitFor();
  await box(phone).waitFor({ state: "hidden" });
  sql("INSERT INTO sign_ins(username,at,browser) SELECT '" + name + "',now()-make_interval(days=>n),'Safari · iOS' FROM generate_series(4,20) n");
  await openPage(phone, "Account and security");
  const more = phone.getByText("Earlier sign-ins", { exact: true });
  await more.waitFor();
  assert.equal(await phone.locator(".sign-ins li:visible").count(), 4);
  await more.click();
  assert.ok((await phone.locator(".sign-ins li:visible").count()) > 20);
  await fits(phone);
  await accessible(phone, ".sign-ins");
  await phone.evaluate(() => localStorage.setItem("bonfire-language", "de"));
  await tried(name, password, daysAgo(2, "01:05"));
  await phone.reload();
  await phone.getByRole("heading", { name: "Letzte Anmeldungen", exact: true }).waitFor();
  assert.match(await phone.locator(".sign-in-told").innerText(), /^Ein Anmeldeversuch wurde abgewiesen\s+Am \d+\. \p{L}+ \d{4} um 01:05 war das Passwort falsch\.\s+Gerät: Firefox · Windows\s+Waren Sie das nicht, ändern Sie Ihr Passwort\./u);
  // Both browsers of this test are one kind of device: their sign-ins of a day share a line.
  assert.match((await rows(phone))[0], /^(?:Heute|Gestern), \d\d:\d\d(?: bis \d\d:\d\d)? \| \S+ · \S+ \| 3 Anmeldungen \| Jetzt$/);
  assert.deepEqual(errors, []);
  console.log("PASS each person sees their sign-ins with the device, and hears of refused attempts until they know of them");
} finally {
  await browser.close();
}
