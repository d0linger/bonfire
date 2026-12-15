// A receipt shared from a phone's share sheet reaches BONFIRE as a form POST
// to /share/receipt (Web Share Target). The share worker, scoped to /share/
// alone, keeps the file and opens the app, which puts it into a new
// supporting document of the cashbook's journal. The server answers a share
// that arrives without the worker by opening the app.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
// A fiscal year of its own, whatever other suites left, whose general
// cashbook the receipt goes to; the tab keeps it selected across the shares.
const [free] = await unusedYears(call, 8100, 8900, 1);
const year = await call("years", { Name: "Shares " + free + " " + randomUUID().slice(0, 8), Starts: free + "-01-01", Ends: free + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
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
  await page.goto(origin + "/#Journal/" + year.ID + "/" + ledger.ID);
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
  const pending = () => page.evaluate(async () => (await (await caches.open("share-pending")).keys()).filter((r) => new URL(r.url).pathname.startsWith("/share/pending")).length);
  assert.equal(await pending(), 0);
  await share(["shared-receipt.pdf"]);
  // The journal, or already the new supporting document opened in it.
  assert.match(new URL(page.url()).hash, /^#Journal(\/|$)/);
  const form = page.locator("dialog[open] #record");
  await form.waitFor();
  assert.equal(await form.locator("[name=file]").evaluate((input) => input.files[0]?.name), "shared-receipt.pdf");
  // The receipt stays on the device until its document is saved or discarded.
  assert.equal(await pending(), 1);
  // A reload while the document is open brings the receipt back.
  // An offer to resume the typed entry comes first; declining it leaves the
  // receipt, which then opens again.
  await page.reload();
  await page.locator("dialog[open]").waitFor();
  const declined = page.getByRole("button", { name: "Discard draft" });
  if (await declined.isVisible()) await declined.click();
  await page.waitForFunction(() => document.querySelector("dialog[open] #record [name=file]")?.files[0]?.name === "shared-receipt.pdf");
  // A newer receipt that arrives while this one is open is not removed with
  // it: it opens next, once this document is discarded.
  await page.evaluate(async () => {
    const cache = await caches.open("share-pending");
    await cache.put("/share/pending/" + crypto.randomUUID(), new Response(new Blob(["%PDF-1.4\n%later receipt\n"]), {
      headers: { "Content-Type": "application/pdf", "X-File-Name": "later-receipt.pdf", "X-Shared-At": String(Date.now()) },
    }));
  });
  const close = async () => {
    await page.keyboard.press("Escape");
    const discard = page.getByRole("button", { name: "Discard entry" });
    if (await discard.isVisible().catch(() => false)) await discard.click();
  };
  await close();
  await page.waitForFunction(() => document.querySelector("dialog[open] #record [name=file]")?.files[0]?.name === "later-receipt.pdf");
  assert.equal(await pending(), 1);
  await close();
  await page.waitForFunction(async () => !(await (await caches.open("share-pending")).keys()).some((r) => new URL(r.url).pathname.startsWith("/share/pending")));
  // A share the server answered, before the worker was ready, asks to share again.
  await page.goto(origin + "/?share=lost#Journal");
  await page.getByText("The shared receipt could not be kept on this device. Share it again.").waitFor();
  assert.equal(new URL(page.url()).search, "");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
console.log("PASS a receipt shared from the phone opens as a new supporting document");
