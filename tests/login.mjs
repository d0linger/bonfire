import assert from "node:assert/strict";
import { totp as code } from "./totp.mjs";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { chromium } from "./english-browser.mjs";
import { api, admin, basic } from "./local-api.mjs";

const base = process.env.BONFIRE_URL;
if (!base || !["localhost", "127.0.0.1"].includes(new URL(base).hostname))
  throw Error("Lokale Prüfadresse erforderlich.");
const user = "kassa+" + randomUUID().slice(0, 8) + "@example.test";
const pw = randomUUID();
const setup = await fetch(base + "/api/login", { method: "POST", headers: { Authorization: admin } });
assert.equal(setup.status, 200);
const cookie = setup.headers.getSetCookie()[0].split(";")[0];
const yearResponse = await fetch(base + "/api/years", {
  method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json" },
  body: JSON.stringify({ Name: "Sign-in test", Starts: "2603-03-01", Ends: "2603-03-31" }),
});
assert.equal(yearResponse.status, 200);
const year = await yearResponse.json();
const workspaces = await fetch(base + "/api/events?year=" + year.ID, { headers: { Cookie: cookie } });
assert.equal(workspaces.status, 200);
const ledger = (await workspaces.json()).find((e) => e.General);
await api("users", admin, {
  Name: user.toUpperCase(), Password: pw, Role: "Write", Event: ledger.ID,
});
const browser = await chromium.launch({
  executablePath: process.env.BONFIRE_BROWSER || undefined,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    colorScheme: "light",
  });
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const login = async (password = pw) => {
    await page.locator("#login [name=user]").fill(user.toUpperCase());
    await page.locator("#login [name=pass]").fill(password);
    await click("Sign in");
  };
  await page.goto(base);
  await page.locator("#login").waitFor();
  await mkdir("test-results/ansichten", { recursive: true });
  await page.screenshot({ path: "test-results/ansichten/login-desktop.png" });
  assert.equal(await page.locator("[name=otp],#recoverProfile").count(), 0);
  await login();
  await page.getByRole("heading", { name: "Financial overview" }).waitFor();
  const { secret } = await api("mfa", basic(user, pw), {});
  const recovery = await api("mfa", basic(user, pw), {
    Secret: secret,
    Code: code(secret),
  });
  await click("Sign out");
  await login(pw + "x");
  await page.getByText("Sign-in failed.", { exact: true }).waitFor();
  assert.equal(await page.locator("[name=otp]").count(), 0);
  await login();
  const factor = page.locator("#loginFactor input");
  await factor.waitFor();
  assert.equal(await page.locator("[name=pass]").count(), 0);
  assert.equal((await page.request.get(base + "/api/workplace")).status(), 401);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "test-results/ansichten/login-mfa-mobil.png" });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await factor.fill(code(secret, 1));
  await click("Verify");
  await page.getByRole("heading", { name: "Financial overview" }).waitFor();
  await page.setViewportSize({ width: 1280, height: 800 });
  await click("Sign out");
  await login();
  await click("Use a recovery code");
  await factor.fill("keinRecoverycode");
  await click("Verify");
  await page
    .getByText("The code is invalid or has already been used.", {
      exact: true,
    })
    .waitFor();
  await factor.fill(recovery[0]);
  await click("Verify");
  await page.getByRole("heading", { name: "Financial overview" }).waitFor();

  // A sign-out the server never answers clears the screen at once and counts
  // as not received after its wait. The session is not resumed while the
  // server does not answer, in no tab; the next start ends it.
  const session = (await page.context().cookies()).find((c) => c.name === "bonfire_session")?.value;
  assert.ok(session);
  const workplace = async () => (await fetch(base + "/api/workplace", { headers: { Cookie: "bonfire_session=" + session } })).status;
  const tab = await page.context().newPage();
  await tab.goto(base);
  await tab.getByRole("heading", { name: "Financial overview" }).waitFor();
  let unanswered = 0;
  await page.context().route("**/api/logout", () => void unanswered++);
  await click("Sign out");
  await page.waitForFunction(() => !document.querySelector("nav, main, article"));
  // The other tab follows at once and shows the sign-in.
  await tab.locator("#login").waitFor({ timeout: 5000 });
  await page.locator("#login").waitFor({ timeout: 20000 });
  await page.reload();
  // The sign-in shows at once; the sign-out is tried again alongside, once
  // per start, and the tabs take turns: the sign-out itself, then the other
  // tab's start, then this start; the start before it left with its reload.
  await page.locator("#login").waitFor({ timeout: 5000 });
  for (let i = 0; unanswered < 3 && i < 300; i++) await new Promise((done) => setTimeout(done, 100));
  assert.equal(unanswered, 3);
  assert.equal(await page.evaluate(() => localStorage.getItem("bonfire-sign-out")), "1");
  assert.equal(await workplace(), 200);
  await page.context().unroute("**/api/logout");
  await tab.close();
  await page.reload();
  await page.locator("#login").waitFor();
  await page.waitForFunction(() => localStorage.getItem("bonfire-sign-out") === null);
  assert.equal(await workplace(), 401);

  // A sign-in waits for a sign-out that another tab still has open: that
  // answer clears the session cookie and would otherwise clear the new one.
  const recover = async (index) => {
    await page.locator("#loginFactor input").waitFor();
    await click("Use a recovery code");
    await factor.fill(recovery[index]);
    await click("Verify");
    await page.getByRole("heading", { name: "Financial overview" }).waitFor();
  };
  await login();
  await recover(1);
  const other = await page.context().newPage();
  // The other tab keeps its sign-out open for as long as the test holds it:
  // the time limit, which the scenario above covers, must not end it first
  // on a slow run.
  await other.addInitScript(() => {
    AbortController.prototype.abort = function () {};
  });
  await other.goto(base);
  await other.getByRole("heading", { name: "Financial overview" }).waitFor();
  const held = [];
  await page.context().route("**/api/logout", (route) => void held.push(route));
  let signIns = 0;
  page.on("request", (request) => void (new URL(request.url()).pathname === "/api/login" && signIns++));
  // A sign-out made elsewhere: the other tab follows it and its request stays open.
  await page.evaluate(() => localStorage.setItem("bonfire-sign-out", "1"));
  for (let i = 0; held.length < 1 && i < 50; i++) await new Promise((done) => setTimeout(done, 100));
  assert.equal(held.length, 1);
  await page.reload();
  await page.locator("#login").waitFor({ timeout: 5000 });
  await login();
  await new Promise((done) => setTimeout(done, 1000));
  assert.equal(signIns, 0);
  // The answer arrives; only then does the sign-in go out, and this tab's own
  // start finds the sign-out finished and sends none.
  await held[0].continue();
  await recover(2);
  assert.equal(held.length, 1);
  assert.equal((await page.request.get(base + "/api/workplace")).status(), 200);
  await page.context().unroute("**/api/logout");
  await other.close();
  console.log(
    "PASS email sign-in, password verification before MFA, TOTP, recovery code retry, mobile sign-in, a sign-out the server did not receive, in every tab, and a sign-in that waits for another tab's sign-out.",
  );
} finally {
  await browser.close();
}
