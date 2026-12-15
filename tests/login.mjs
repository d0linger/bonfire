import assert from "node:assert/strict";
import { totp as code } from "./totp.mjs";
import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { chromium } from "./english-browser.mjs";
import { api, admin, basic, createUser } from "./local-api.mjs";

const base = process.env.BONFIRE_URL;
// How long the page waits for a sign-in's answer (signInWait in web/app.js).
const signInLimit = 20000;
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
await createUser(admin, {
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
  // An entry the other tab kept for a reload is not left for the next person.
  await tab.evaluate(() => sessionStorage.setItem("bonfire-record-draft", JSON.stringify({ values: [["Label", "Invented entry"]] })));
  let unanswered = 0;
  await page.context().route("**/api/logout", () => void unanswered++);
  await click("Sign out");
  await page.waitForFunction(() => !document.querySelector("nav, main, article"));
  // The other tab follows at once and shows the sign-in.
  await tab.locator("#login").waitFor({ timeout: 5000 });
  // Gone at once, while this tab's sign-out still waits for the server.
  assert.equal(await tab.evaluate(() => sessionStorage.getItem("bonfire-record-draft")), null);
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

  // A sign-in the server does not answer in time is stopped, and the browser
  // ends the session it may have started instead of resuming it later. The
  // clock belongs to a context of its own here.
  const slow = await browser.newContext();
  try {
    const tab = await slow.newPage();
    await tab.clock.install();
    await tab.goto(base);
    await tab.locator("#login").waitFor();
    let loginReached;
    const loginSent = new Promise((done) => (loginReached = done));
    await tab.route("**/api/login", () => void loginReached());
    const logouts = [];
    tab.on("request", (request) => void (new URL(request.url()).pathname === "/api/logout" && logouts.push(request)));
    await tab.locator("#login [name=user]").fill(user.toUpperCase());
    await tab.locator("#login [name=pass]").fill(pw);
    await tab.getByRole("button", { name: "Sign in", exact: true }).click();
    await loginSent;
    const loggedOut = tab.waitForResponse((response) => new URL(response.url()).pathname === "/api/logout");
    await tab.clock.runFor(signInLimit + 1);
    await tab.getByText("The server did not answer the sign-in in time. Try again.", { exact: true }).waitFor();
    assert.equal((await loggedOut).status(), 200);
    await tab.waitForFunction(() => localStorage.getItem("bonfire-sign-out") === null);
    assert.equal(logouts.length, 1);
  } finally {
    await slow.close();
  }

  // An answer whose headers set the session cookie but whose body cannot be
  // read fails the sign-in, and that session is ended on the server too.
  const plain = "kassa+" + randomUUID().slice(0, 8) + "@example.test";
  const plainPassword = randomUUID();
  await createUser(admin, { Name: plain, Password: plainPassword, Role: "Write", Event: ledger.ID });
  const broken = await browser.newContext();
  try {
    const tab = await broken.newPage();
    await tab.goto(base);
    await tab.locator("#login").waitFor();
    let session = "";
    await tab.route("**/api/login", async (route) => {
      const real = await route.fetch();
      session = (real.headers()["set-cookie"] || "").split(";")[0];
      await route.fulfill({ response: real, body: "not the answer" });
    });
    await tab.locator("#login [name=user]").fill(plain);
    await tab.locator("#login [name=pass]").fill(plainPassword);
    const loggedOut = tab.waitForResponse((response) => new URL(response.url()).pathname === "/api/logout");
    await tab.getByRole("button", { name: "Sign in", exact: true }).click();
    assert.equal((await loggedOut).status(), 200);
    assert.match(session, /^[^=]+=.+/);
    await tab.waitForFunction(() => localStorage.getItem("bonfire-sign-out") === null);
    await tab.locator("#login").waitFor();
    const resumed = await fetch(base + "/api/workplace", { headers: { Cookie: session } });
    assert.equal(resumed.status, 401);
  } finally {
    await broken.close();
  }

  // Where the browser keeps no local data, a cookie carries the pending
  // sign-out: the next start does not resume the session, a sign-in in
  // another tab replaces the mark, so no tab later ends that newer session,
  // and open tabs hear of the sign-out and leave the session.
  const bare = await browser.newContext();
  try {
    await bare.addInitScript(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "bonfire-sign-out") throw new DOMException("No room.", "QuotaExceededError");
        return set.call(this, key, value);
      };
    });
    await bare.clock.install();
    let unreachable = false;
    let reached = 0;
    await bare.route("**/api/logout", (route) => (unreachable ? route.abort() : (reached++, route.continue())));
    const marked = async () => (await bare.cookies()).some((c) => c.name === "__Host-bonfire-sign-out");
    const overview = (tab) => tab.getByRole("heading", { name: "Financial overview" }).waitFor();
    const signIn = async (tab) => {
      await tab.locator("#login [name=user]").fill(plain);
      await tab.locator("#login [name=pass]").fill(plainPassword);
      await tab.getByRole("button", { name: "Sign in", exact: true }).click();
      await overview(tab);
    };
    const signOut = async (tab) => {
      await tab.getByRole("button", { name: "Sign out", exact: true }).click();
      await tab.locator("#login").waitFor();
    };
    const first = await bare.newPage();
    await first.goto(base);
    await signIn(first);
    const second = await bare.newPage();
    await second.goto(base);
    await overview(second);
    // A confirmed sign-out leaves no mark behind and still reaches the other tab.
    await signOut(first);
    await second.locator("#login").waitFor();
    assert.equal(await marked(), false);
    assert.equal(reached, 1);
    await signIn(first);
    await second.reload();
    await overview(second);
    // One the server did not receive stays marked until a sign-in replaces it.
    unreachable = true;
    reached = 0;
    await signOut(first);
    assert.equal(await marked(), true);
    await second.locator("#login").waitFor();
    await signIn(second);
    assert.equal(await marked(), false);
    unreachable = false;
    await first.evaluate(() => window.dispatchEvent(new Event("online")));
    await bare.clock.runFor(60000);
    await second.waitForTimeout(500);
    assert.equal(reached, 0);
    assert.equal(await second.evaluate(async () => (await fetch("/api/workplace", { cache: "no-store" })).status), 200);
  } finally {
    await bare.close();
  }
  console.log(
    "PASS email sign-in, password verification before MFA, TOTP, recovery code retry, mobile sign-in, a sign-out the server did not receive, in every tab, a sign-in that waits for another tab's sign-out, a sign-in stopped in time and one with an unreadable answer, both signed out, and a pending sign-out kept in a cookie.",
  );
} finally {
  await browser.close();
}
