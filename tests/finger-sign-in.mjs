// Signing in on a phone with a finger or the face. After a sign-in with the password the phone offers it once. Set up, its
// sign-in page names who signed in last and has one large button; the password keeps working.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, databaseOf, disposableProject, onlineClient } from "./local-api.mjs";
import { openPage, openSidebar } from "./navigation.mjs";
import { disposableURL } from "./test-password.mjs";

const url = new URL(disposableURL());
// Passkeys belong to a name, not to a number.
url.hostname = "localhost";
const origin = url.origin, call = await onlineClient(), sql = databaseOf(disposableProject());
const tag = randomUUID().slice(0, 8), password = randomUUID(), name = "finger-" + tag, other = "other-finger-" + tag;
const event = (await call("events")).find((e) => !e.Closed)?.ID;
for (const Name of [name, other]) await createUser(admin, { Name, Password: password, Role: "Read", Event: event });
const handset = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  // A device that asks for a finger by itself, or has nothing to ask with.
  const open = async (options, finger = true) => {
    const context = await browser.newContext(options), page = await context.newPage();
    page.setDefaultTimeout(15000);
    page.on("pageerror", (error) => errors.push(error.message));
    let accepts = async () => {};
    if (finger) {
      const cdp = await context.newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: {
        protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
      accepts = (isUserVerified) => cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified });
    }
    await page.goto(origin);
    await page.locator("#login").waitFor();
    return { page, accepts };
  };
  const signIn = async (page, user = name) => {
    await page.locator("#login [name=user]").fill(user);
    await page.locator("#login [name=pass]").fill(password);
    await page.locator("#login button:not([type=button])").click();
    await overview(page);
  };
  const button = (page, text) => page.getByRole("button", { name: text, exact: true }), press = (page, text) => button(page, text).click();
  const overview = (page) => page.getByRole("heading", { name: "Financial overview", exact: true }).waitFor();
  const offer = (page) => page.locator("#finger-check"), finger = (page) => page.locator(".auth-finger");
  const signOut = async (page) => {
    await openSidebar(page);
    await press(page, "Sign out");
    await page.locator("#login, .auth-finger").first().waitFor();
  };
  // Nothing is offered, also not a moment later.
  const offersNothing = async (page, why) => {
    await page.waitForLoadState("networkidle");
    assert.equal(await offer(page).isVisible(), false, why);
  };
  const accessible = async (page, part) => {
    const report = await new AxeBuilder({ page }).include(part).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), []);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "The page is wider than the screen.");
  };

  const { page: phone, accepts } = await open(handset);
  await signIn(phone);
  await offer(phone).waitFor();
  assert.deepEqual((await offer(phone).innerText()).split(/\s*\n\s*/), [
    "Sign in with finger or face next time?", "On this phone one tap is enough then. Your password keeps working.", "Set it up", "Not now"]);
  await accessible(phone, "#finger-check");
  // Like the other notices it is for the start, not for every page.
  await phone.goto(origin + "/#Journal");
  await offer(phone).waitFor({ state: "hidden" });
  await phone.goto(origin + "/#" + encodeURIComponent("Übersicht"));

  // Setting it up takes the password once more, and a finger.
  const dialog = phone.getByRole("dialog", { name: "Sign in with finger or face" });
  await press(phone, "Set it up");
  await accessible(phone, "#entry-dialog");
  await dialog.locator("[name=password]").fill("not the password");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await dialog.getByText("Check your current password.").waitFor();
  await dialog.locator("[name=password]").fill(password);
  await dialog.getByRole("button", { name: "Continue" }).click();
  const done = phone.getByText("Done. Next time one tap is enough on this phone.", { exact: true });
  await done.waitFor();
  assert.ok((await done.boundingBox()).y > 60, "What was done is said out of sight.");
  assert.deepEqual([await dialog.isVisible(), await offer(phone).isVisible()], [false, false]);
  assert.equal(sql("SELECT count(*) FROM passkeys WHERE username='" + name + "'"), "1");

  // One tap signs in, also after the page was closed.
  await signOut(phone);
  await finger(phone).waitFor();
  assert.deepEqual((await finger(phone).innerText()).split(/\s*\n\s*/), ["Last on this phone: " + name, "Sign in with finger or face", "Sign in with the password"]);
  assert.equal(await phone.locator("#login").count(), 0);
  await accessible(phone, ".auth-card");
  await phone.reload();
  await press(phone, "Sign in with finger or face");
  await overview(phone);
  await offersNothing(phone, "What is set up is offered again.");

  // A finger it does not know leaves everything as it is. The password signs in as before, for whoever is named.
  await signOut(phone);
  await accepts(false);
  await press(phone, "Sign in with finger or face");
  await phone.getByText("The passkey request was cancelled or expired.").waitFor();
  await press(phone, "Sign in with the password");
  assert.deepEqual(await phone.locator("#login").evaluate((form) => [form.elements.user.value, document.activeElement === form.elements.pass]), [name, true]);
  await accepts(true);
  await signIn(phone);
  await offersNothing(phone, "Who chose the password once is asked again.");
  await signOut(phone);
  await finger(phone).waitFor();

  // Removed meanwhile, as by an administrator who resets the password, it leads back to the password, and is offered anew.
  sql("DELETE FROM passkeys WHERE username='" + name + "'");
  await press(phone, "Sign in with finger or face");
  await phone.getByText("Sign-in with this passkey failed.").waitFor();
  assert.equal(await phone.locator("#login [name=user]").inputValue(), name);
  await signIn(phone);
  await offer(phone).waitFor();

  // Set up on the account's own page it counts as well, and so does removing it there.
  await openPage(phone, "Account and security");
  await press(phone, "Add passkey");
  const own = phone.getByRole("dialog");
  await own.locator("[name=name]").fill("Synthetic phone");
  await own.locator("[name=password]").fill(password);
  await own.getByRole("button", { name: "Add passkey" }).click();
  await phone.getByText("Account settings updated.", { exact: true }).waitFor();
  // The sign-in goes on with the page it was left from.
  await signOut(phone);
  await press(phone, "Sign in with finger or face");
  await press(phone, "Remove");
  await own.locator("[name=password]").fill(password);
  await own.getByRole("button", { name: "Remove passkey" }).click();
  await phone.getByText("No passkeys registered.").waitFor();
  await signOut(phone);
  await phone.locator("#login").waitFor();

  // Left unanswered, it is made to whoever signs in next on that phone, and sets up their account.
  const { page: shared } = await open(handset);
  await signIn(shared);
  await offer(shared).waitFor();
  await signOut(shared);
  const codes = ["abcd-efgh", "ijkl-mnop"], finish = "**/api/account/passkeys/register/finish", session = "**/api/session";
  // A sign-in that ends while it is set up leaves nothing of it on the page, new recovery codes least of all. The page
  // asks every second how long its sign-in lasts, as it does shortly before the end.
  let goOn, answered, ended = false;
  await shared.route(session, (route) => (ended ? route.continue() : route.fulfill({ json: { seconds: 121, renewable: true } })));
  await signIn(shared, other);
  await offer(shared).waitFor();
  const held = new Promise((done) => { goOn = done; }), registered = new Promise((done) => { answered = done; });
  await shared.route(finish, async (route) => {
    const response = await route.fetch();
    answered(response.status());
    await held;
    await route.fulfill({ response, json: { codes } });
  }, { times: 1 });
  await press(shared, "Set it up");
  await shared.getByRole("dialog").locator("[name=password]").fill(password);
  await shared.getByRole("dialog").getByRole("button", { name: "Continue" }).click();
  assert.equal(await registered, 200);
  sql("DELETE FROM sessions WHERE username='" + other + "'");
  ended = true;
  await shared.locator("#login").waitFor();
  await Promise.all([shared.waitForResponse(finish), goOn()]);
  await shared.unroute(session);
  await shared.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  assert.deepEqual([await shared.locator("dialog[open]").count(), await shared.getByText(codes[0]).count(), await finger(shared).count(), await shared.locator("#login").isVisible()], [0, 0, 0, true]);
  sql("DELETE FROM passkeys WHERE username='" + other + "'");

  await signIn(shared, other);
  await offer(shared).waitFor();
  await press(shared, "Set it up");
  // Only the phone itself is asked, no key and no other phone. An account whose recovery codes are used up gets new ones
  // with it, which are shown this once.
  await shared.evaluate(() => {
    const create = navigator.credentials.create.bind(navigator.credentials);
    navigator.credentials.create = (options) => (globalThis.asked = options.publicKey.authenticatorSelection.authenticatorAttachment, create(options));
  });
  await shared.route(finish, async (route) => route.fulfill({ response: await route.fetch(), json: { codes } }), { times: 1 });
  await shared.getByRole("dialog").locator("[name=password]").fill(password);
  await shared.getByRole("dialog").getByRole("button", { name: "Continue" }).click();
  const shownOnce = shared.getByRole("dialog", { name: "Save recovery codes" });
  await shownOnce.waitFor();
  assert.deepEqual([await shownOnce.locator("li").allInnerTexts(), await shownOnce.getByText("Done. Next time one tap is enough on this phone.").count(), await shared.evaluate(() => globalThis.asked)], [codes, 1, "platform"]);
  await accessible(shared, "#entry-dialog");
  await press(shared, "Saved, close");
  await offer(shared).waitFor({ state: "hidden" });
  await signOut(shared);
  assert.match(await finger(shared).innerText(), new RegExp("^Last on this phone: " + other));

  // Another account that removes its passkey there leaves this one's sign-in page as it is.
  sql("INSERT INTO passkeys(username,rp_id,name,credential_id,credential) SELECT '" + name + "',rp_id,'Elsewhere',decode(md5(random()::text),'hex'),credential FROM passkeys WHERE username='" + other + "'");
  await press(shared, "Sign in with the password");
  await signIn(shared);
  await openPage(shared, "Account and security");
  await press(shared, "Remove");
  await shared.getByRole("dialog").locator("[name=password]").fill(password);
  await shared.getByRole("dialog").getByRole("button", { name: "Remove passkey" }).click();
  await shared.getByText("No passkeys registered.").waitFor();
  await signOut(shared);
  assert.match(await finger(shared).innerText(), new RegExp("^Last on this phone: " + other));
  sql("DELETE FROM passkeys WHERE username='" + other + "'");

  // "Not now" is an answer for good.
  const { page: second } = await open(handset);
  await signIn(second, other);
  await offer(second).waitFor();
  await press(second, "Not now");
  await offer(second).waitFor({ state: "hidden" });
  await second.getByText("All right. You can set it up later under “Account and security”.").waitFor();
  await signOut(second);
  await second.locator("#login").waitFor();
  await signIn(second, other);
  await offersNothing(second, "A phone is asked twice.");

  // A computer keeps its page, and so does a phone that has nothing to ask with.
  for (const [options, can] of [[{ viewport: { width: 1280, height: 860 } }, true], [handset, false]]) {
    const { page } = await open(options, can);
    await signIn(page, other);
    await offersNothing(page, "It is offered where it is not meant for.");
  }
  assert.equal((await fetch(origin + "/api/login", { method: "POST", headers: { Authorization: basic(name, password) } })).status, 200);
  assert.deepEqual(errors, []);
  console.log("PASS a phone offers a finger once, signs in with one tap, and falls back to the password");
} finally {
  await browser.close();
}
