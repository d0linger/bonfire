// The pages of the administration and the bank import are scripts of their own, fetched when they are first opened. One that
// does not arrive, or belongs to another release than the page, leaves a plain note: the page itself goes on, and the next
// try works without a reload.
import assert from "node:assert/strict";
import { chromium } from "./english-browser.mjs";
import { admin } from "./local-api.mjs";
import { disposableURL } from "./test-password.mjs";

const origin = disposableURL();
const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  const context = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  assert.equal((await context.request.post(origin + "/api/login", { headers: { Authorization: admin } })).status(), 200);
  const page = await context.newPage(), fetched = [], errors = [];
  page.setDefaultTimeout(20000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.endsWith(".js")) fetched.push(pathname.slice(1));
  });
  const view = page.locator("article .admin-console"), failed = view.getByRole("alert"), retry = view.getByRole("button", { name: "Retry", exact: true });
  const open = (name) => page.locator("nav").getByRole("link", { name, exact: true }).click();
  const heading = (name) => view.getByRole("heading", { name, exact: true, level: 1 }).waitFor();
  const unloaded = "This part of BONFIRE could not be loaded. Check the connection and try again. After an update, reload the page.";

  await page.goto(origin);
  await page.locator("#admin-navigation summary").click();
  assert.deepEqual(fetched.filter((name) => /^(admin-|bank-)/.test(name)), [], "fetched before anybody opened them");

  // Without a connection.
  await page.route("**/admin-backup.js*", (route) => route.abort());
  await open("Backup");
  await failed.waitFor();
  assert.equal(await failed.innerText(), unloaded);
  await heading("Backup");
  await page.unroute("**/admin-backup.js*");
  await retry.click();
  await view.getByRole("button", { name: "Back up now", exact: true }).waitFor();
  assert.equal(await failed.count(), 0);

  // A script of another release, which asks the page for something it does not have.
  await page.route("**/admin-users.js", (route) => route.fulfill({ contentType: "text/javascript", body: 'import { ofNoRelease } from "./app.js"; export const mountUsers = ofNoRelease;' }));
  await open("Users");
  await failed.waitFor();
  assert.equal(await failed.innerText(), unloaded);
  await retry.click();
  await view.getByRole("button", { name: "Create user", exact: true }).waitFor();

  // Each comes once, and what two pages share is the page's own: the language chosen there holds in them as well.
  for (const name of ["System status", "Audit log", "System status", "Appearance", "Backup"]) {
    await open(name);
    await heading(name);
  }
  assert.equal(fetched.filter((name) => name === "admin-audit.js").length, 1);
  assert.equal(fetched.filter((name) => name === "app.js").length, 1, "the page's own script ran a second time");
  assert.deepEqual(errors, []);
  console.log("PASS pages of the administration load when they are opened, and say when they cannot");
} finally {
  await browser.close();
}
