// A receipt shared from a phone's share sheet reaches BONFIRE as a form POST
// to /share/receipt (Web Share Target). The share worker, scoped to /share/
// alone, keeps the file and opens the app, which puts it into a new
// supporting document of the cashbook's journal. The server answers a share
// that arrives without the worker by opening the app.
import assert from "node:assert/strict";
import { chromium } from "./english-browser.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL();
const manifest = await (await fetch(origin + "/manifest.webmanifest")).json();
assert.equal(manifest.share_target.action, "/share/receipt");
assert.equal(manifest.share_target.method, "POST");
const direct = await fetch(origin + "/share/receipt", { method: "POST", body: new FormData(), redirect: "manual" });
assert.equal(direct.status, 303);
assert.equal(direct.headers.get("location"), "/?share=lost#Journal");

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + "/");
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.locator("#fiscal-switch").waitFor({ state: "attached" });
  // The share worker controls /share/ only; the app's own pages stay without one.
  const scopes = await page.evaluate(async () => {
    for (let i = 0; i < 50; i++) {
      const found = await navigator.serviceWorker.getRegistration("/share/receipt");
      if (found?.active) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return (await navigator.serviceWorker.getRegistrations()).map((r) => new URL(r.scope).pathname);
  });
  assert.deepEqual(scopes, ["/share/"]);
  assert.equal(await page.evaluate(() => !!navigator.serviceWorker.controller), false);
  // The share sheet sends the files as a form, as a phone does.
  const share = (names) => Promise.all([
    page.waitForEvent("load"),
    page.evaluate((names) => {
      const form = Object.assign(document.createElement("form"), { method: "post", action: "/share/receipt", enctype: "multipart/form-data" });
      const input = Object.assign(document.createElement("input"), { type: "file", name: "file", multiple: true });
      const files = new DataTransfer();
      for (const name of names) files.items.add(new File(["%PDF-1.4\n%invented receipt\n"], name, { type: "application/pdf" }));
      input.files = files.files;
      form.append(input);
      document.body.append(form);
      form.submit();
    }, names),
  ]);
  // Several files at once are refused as a whole, with a note.
  await share(["first-receipt.pdf", "second-receipt.pdf"]);
  await page.getByText("Several files were shared at once, and none was kept. Share one receipt at a time.").waitFor();
  assert.equal(await page.evaluate(async () => !!(await (await caches.open("share-pending")).match("/share/pending"))), false);
  await share(["shared-receipt.pdf"]);
  // The journal, or already the new supporting document opened in it.
  assert.match(new URL(page.url()).hash, /^#Journal(\/|$)/);
  const form = page.locator("dialog[open] #record");
  await form.waitFor();
  assert.equal(await form.locator("[name=file]").evaluate((input) => input.files[0]?.name), "shared-receipt.pdf");
  // The receipt leaves the worker's cache once the form holds it.
  await page.waitForFunction(async () => !(await (await caches.open("share-pending")).match("/share/pending")));
  // A share the server answered, before the worker was ready, asks to share again.
  await page.goto(origin + "/?share=lost#Journal");
  await page.getByText("The shared receipt could not be kept on this device. Share it again.").waitFor();
  assert.equal(new URL(page.url()).search, "");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
console.log("PASS a receipt shared from the phone opens as a new supporting document");
