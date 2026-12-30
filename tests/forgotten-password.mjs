// A forgotten password when nobody is left who could reset it in BONFIRE. The
// sign-in page says what helps once a sign-in was refused. The command at the
// server gives a one-time password that ends every session of the account and
// leads to a new password only. Every account hears about it on the overview,
// also one that may only read, and the audit log names the server.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, createUser, disposableProject, onlineClient } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), project = disposableProject(), call = await onlineClient();
const name = "forgetful-" + randomUUID().slice(0, 8), forgotten = testPassword() + "-f", chosen = randomUUID();
await createUser(admin, { Name: name, Password: forgotten, Role: "Read", Event: (await call("events")).find((e) => !e.Closed)?.ID });

// What someone at the server types and reads.
const atServer = (args, typed) =>
  spawnSync("docker", ["compose", "-p", project, "exec", "-T", "backup", "/app/bonfire", "operator-account", ...args], { input: typed, encoding: "utf8" });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  const errors = [];
  const open = async (viewport, phone) => {
    const context = await browser.newContext({ viewport, isMobile: phone, hasTouch: phone }), page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(origin);
    return page;
  };
  const signIn = async (page, user, password) => {
    await page.locator("#login [name=user]").fill(user);
    await page.locator("#login [name=pass]").fill(password);
    await page.locator("#login button:not([type=button])").click();
  };
  const refused = async (page, user, password) => {
    const answer = page.waitForResponse("**/api/login");
    await signIn(page, user, password);
    assert.equal((await answer).status(), 401);
    await page.locator('#login button:not([type=button]):not([disabled])').waitFor();
    await page.locator("#notice").getByText("Sign-in failed.", { exact: true }).waitFor();
  };
  const started = (page) => page.locator("#fiscal-switch").waitFor({ state: "attached" });
  const accessible = async (page, part) => {
    const report = await new AxeBuilder({ page }).include(part).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), []);
  };
  const fits = async (page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen.");

  // The help is there from the start, folded, and opens by itself after a refusal.
  const desk = await open({ width: 1360, height: 900 }, false), phone = await open({ width: 390, height: 844 }, true);
  for (const page of [desk, phone]) {
    const help = page.locator(".auth-card details"), text = help.locator("p");
    await help.getByText("Forgotten your password?", { exact: true }).waitFor();
    assert.ok(!(await text.isVisible()), "The help is open before anything went wrong.");
    await refused(page, name, "not-the-password");
    await text.waitFor();
    assert.match(await help.innerText(), /Another administrator can reset it[^]*operator-account reset/);
    assert.equal(await page.locator("#login [name=user]").inputValue(), name);
    await fits(page);
    await accessible(page, ".auth-card");
  }

  // The account is signed in somewhere when the password is reset at the server.
  await signIn(phone, name, forgotten);
  await started(phone);
  const told = (page) => page.locator("#reset-check li").filter({ hasText: name });
  assert.equal(await told(phone).count(), 0, "A notice of a reset that never was.");
  const other = atServer(["reset", name], "somebody-else\n");
  assert.equal(other.status, 1);
  assert.match(other.stderr, /^Not confirmed\. Nothing was changed\.\s*$/);
  assert.equal(await phone.evaluate(() => fetch("/api/workplace").then((r) => r.status)), 200, "A reset nobody confirmed ended the session.");
  const missing = atServer(["reset", "nobody-" + name], "");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /There is no active account "nobody-.*Administrators: .*leitung/);
  const done = atServer(["reset", name], name + "\n");
  assert.equal(done.status, 0, done.stderr);
  const oneTime = /^One-time password: ([a-z]+-\d{4}-[a-z]+-[a-z]+)$/m.exec(done.stdout.replaceAll("\r", ""))?.[1] ||
    /One-time password: (\S+)/.exec(done.stdout)?.[1];
  assert.match(oneTime || "", /^[a-z]+-\d{4}-[a-z]+-[a-z]+$/);
  assert.equal(await phone.evaluate(() => fetch("/api/workplace").then((r) => r.status)), 401, "The session outlived the reset.");

  // It leads to a new password and nowhere else.
  await refused(desk, name, forgotten);
  await signIn(desk, name, oneTime);
  await desk.getByRole("heading", { name: "Set a new password", exact: true }).waitFor();
  const choose = desk.locator(".auth-card form");
  assert.equal(await desk.evaluate(() => fetch("/api/workplace").then((r) => r.status)), 401, "The one-time password opened BONFIRE.");
  const choice = async (password) => {
    for (const field of await choose.locator("[type=password]").all()) await field.fill(password);
    await choose.locator("button:not([type=button])").click();
  };
  await choice(oneTime);
  await desk.getByText("Choose a password different from the initial password.", { exact: true }).waitFor();
  await choice(chosen);
  await desk.locator("#login").waitFor();
  await refused(desk, name, oneTime);
  await signIn(desk, name, chosen);
  await started(desk);

  // Every account is told, on the overview only.
  const administrator = await open({ width: 390, height: 844 }, true);
  await signIn(administrator, "leitung", testPassword());
  await started(administrator);
  for (const page of [desk, administrator]) {
    const box = page.locator("#reset-check");
    await box.waitFor();
    assert.match(await box.innerText(), /^A password was reset at the server[^]*If you do not know about it, ask who did it\.$/);
    assert.equal(await told(page).count(), 1);
    assert.match(await told(page).innerText(), new RegExp("^" + name + " · \\d{2}/\\d{2}/\\d{4}, \\d{2}:\\d{2}$"));
    await fits(page);
    await accessible(page, "#reset-check");
    await page.goto(origin + "/#Journal");
    await box.waitFor({ state: "hidden" });
  }
  const entries = (await call("admin/audit?q=" + encodeURIComponent("Password reset"))).rows.filter((e) => e.User === "service/operator");
  assert.ok(entries.length, "The audit log does not name the server.");
  assert.match(entries[0].Reason, /^am Server · Wechsel bei nächster Anmeldung/);
  assert.ok(!JSON.stringify(entries).includes(oneTime), "The audit log holds the one-time password.");
  assert.deepEqual(errors, []);
  console.log("PASS a forgotten password: help at the sign-in, one command at the server, a notice for every account");
} finally {
  await browser.close();
}
