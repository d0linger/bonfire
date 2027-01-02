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
import { tillPhoto } from "./till-receipt.mjs";

const origin = disposableURL(), call = await onlineClient();
// A fiscal year of its own, whatever other suites left, whose general
// cashbook the receipt goes to; the tab keeps it selected across the shares.
const [free] = await unusedYears(call, 8100, 8900, 1);
const year = await call("years", { Name: "Shares " + free + " " + randomUUID().slice(0, 8), Starts: free + "-01-01", Ends: free + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
// The booking a shared receipt is saved for.
const booked = randomUUID();
await call("online?event=" + ledger.ID, { Ops: [{ ID: randomUUID(), Kind: "expense", Target: booked, Base: 0, Data: { Date: free + "-02-01", Label: "Shared expense", Amount: 1200, Method: "Bar" } }] });
const manifest = await (await fetch(origin + "/manifest.webmanifest")).json();
assert.equal(manifest.share_target.action, "/share/receipt");
assert.equal(manifest.share_target.method, "POST");
const direct = await fetch(origin + "/share/receipt", { method: "POST", body: new FormData(), redirect: "manual" });
assert.equal(direct.status, 303);
assert.equal(direct.headers.get("location"), "/?share=lost#Journal");

// Asked again and again from here: page.waitForFunction does not wait for an asynchronous check, it takes the promise for a yes.
const until = async (what, check) => {
  for (let i = 0; i < 150; i++) {
    if (await check()) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  assert.fail(what);
};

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
  const share = (names, size = 0, photo = false, bytes = "") => Promise.all([
    page.waitForEvent("load"),
    page.evaluate(([names, size, photo, bytes]) => {
      const form = Object.assign(document.createElement("form"), { method: "post", action: "/share/receipt", enctype: "multipart/form-data" });
      const input = Object.assign(document.createElement("input"), { type: "file", name: "file", multiple: true });
      const files = new DataTransfer();
      for (const name of names)
        files.items.add(photo
          ? new File(bytes ? [Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))] : [new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), new Uint8Array(size)], name, { type: "application/octet-stream" })
          : new File(["%PDF-1.4\n%invented receipt\n", new Uint8Array(size)], name, { type: "application/pdf" }));
      input.files = files.files;
      form.append(input);
      document.body.append(form);
      form.submit();
    }, [names, size, photo, bytes]),
  ]);
  // Several files at once are refused as a whole, with a note.
  await share(["first-receipt.pdf", "second-receipt.pdf"]);
  await page.getByText("Several files were shared at once, and none was kept. Share one receipt at a time.").waitFor();
  // A document over the attachment limit is refused when it is shared.
  await share(["large-receipt.pdf"], 5 << 20);
  await page.getByText("The shared file is too large: a document takes 4 MiB at most. Share a smaller file.").waitFor();
  // A photo of that size, told by its first bytes whatever its type, is
  // taken: the app reduces it.
  await share(["camera-photo.jpg"], 5 << 20, true);
  await page.waitForFunction(() => document.querySelector("dialog[open] #record [name=file]")?.files[0]?.name === "camera-photo.jpg");
  await page.keyboard.press("Escape");
  const discardPhoto = page.getByRole("button", { name: "Discard entry" });
  if (await discardPhoto.isVisible().catch(() => false)) await discardPhoto.click();
  // Receipts kept on the device: waiting for the app, or held by a document.
  const pending = () => page.evaluate(async () => (await (await caches.open("share-pending")).keys()).filter((r) => /^\/share\/(pending|open\/)/.test(new URL(r.url).pathname)).length);
  const none = () => until("no receipt is left on the device", async () => !(await pending()));
  await none();
  await share(["shared-receipt.pdf"]);
  // The journal, or already the new supporting document opened in it.
  assert.match(new URL(page.url()).hash, /^#Journal(\/|$)/);
  const form = page.locator("dialog[open] #record");
  await form.waitFor();
  assert.equal(await form.locator("[name=file]").evaluate((input) => input.files[0]?.name), "shared-receipt.pdf");
  // The receipt stays on the device until its document is saved or discarded.
  assert.equal(await pending(), 1);
  // Another tab of the same account leaves it with the tab that holds it.
  const other = await page.context().newPage();
  other.on("pageerror", (error) => errors.push(error.message));
  await other.goto(origin + "/#Journal/" + year.ID + "/" + ledger.ID);
  await other.locator("#fiscal-switch").waitFor({ state: "attached" });
  await other.locator(".list-actions").waitFor();
  await other.waitForTimeout(1500);
  assert.equal(await other.locator("dialog[open] #record").count(), 0);
  await other.close();
  assert.equal(await pending(), 1);
  // A reload while the document is open brings the receipt back.
  // An offer to resume the typed entry comes first; declining it leaves the
  // receipt, which then opens again.
  await page.reload();
  await page.locator("dialog[open]").waitFor();
  const declined = page.getByRole("button", { name: "Discard draft" });
  if (await declined.isVisible()) await declined.click();
  await page.waitForFunction(() => document.querySelector("dialog[open] #record [name=file]")?.files[0]?.name === "shared-receipt.pdf");
  // A later share that fails leaves the receipt its document holds.
  await share(["first-receipt.pdf", "second-receipt.pdf"]);
  await page.locator("dialog[open]").waitFor();
  const declinedAgain = page.getByRole("button", { name: "Discard draft" });
  if (await declinedAgain.isVisible()) await declinedAgain.click();
  await page.waitForFunction(() => document.querySelector("dialog[open] #record [name=file]")?.files[0]?.name === "shared-receipt.pdf");
  assert.equal(await pending(), 1);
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
  await none();
  // The receipt of a shared photo can be cut out of it. That one is held in the
  // photo's place, so a reload brings it back; nobody is asked a second time.
  const till = (await tillPhoto()).buffer.toString("base64"), question = page.locator(".receipt-crop");
  const chosen = (name, [least, most]) => until("the form holds the receipt, " + least + " to " + most + " wide", async () => {
    const width = await page.evaluate(async (name) => {
      const file = document.querySelector("dialog[open] #record [name=file]")?.files[0];
      return file?.name === name ? (await createImageBitmap(file)).width : 0;
    }, name);
    return width >= least && width <= most;
  });
  const cut = [780, 820], whole = [1500, 1500];
  for (const [answer, width] of [["Crop", cut], ["Leave the photo as it is", whole]]) {
    const began = Date.now();
    await share(["till.jpg"], 0, true, till);
    await question.waitFor();
    // As long as the question took to come up, with the page's start.
    const enough = Date.now() - began;
    await question.getByRole("button", { name: answer, exact: true }).click();
    await question.waitFor({ state: "detached" });
    await chosen("till.jpg", width);
    await form.locator("[name=Label]").fill("Shared till receipt");
    for (const name of ["Resume entry", "Discard draft"]) {
      await page.reload();
      await page.getByRole("button", { name }).click();
      await chosen("till.jpg", width);
      await page.waitForTimeout(enough);
      assert.equal(await question.count(), 0);
    }
    await close();
    await none();
  }
  // Without room for the one cut out neither is held: the whole photo does not come back in its place.
  await share(["till.jpg"], 0, true, till);
  await question.waitFor();
  await page.evaluate(() => (Cache.prototype.put = () => Promise.reject(new DOMException("Invented full storage", "QuotaExceededError"))));
  await question.getByRole("button", { name: "Crop", exact: true }).click();
  await chosen("till.jpg", cut);
  assert.equal(await pending(), 0);
  await form.locator("[name=Label]").fill("Shared till receipt");
  await page.reload();
  await page.getByRole("button", { name: "Resume entry" }).click();
  await page.getByText("Select the attachment again.").waitFor();
  assert.equal(await form.locator("[name=file]").evaluate((input) => input.files.length), 0);
  await close();
  // An entry discarded while the device is still at it: nothing of it stays, and the next receipt comes back as its own.
  await share(["till.jpg"], 0, true, till);
  await question.waitFor();
  await page.evaluate(async () => {
    await (await caches.open("share-pending")).put("/share/pending/" + crypto.randomUUID(), new Response(new Blob(["%PDF-1.4\n%next receipt\n"]), {
      headers: { "Content-Type": "application/pdf", "X-File-Name": "next-receipt.pdf", "X-Shared-At": String(Date.now()) },
    }));
    const { put } = Cache.prototype, gate = new Promise((done) => (window.goOn = done));
    // The first one waits, those after it do not.
    Cache.prototype.put = function (...of) {
      Cache.prototype.put = put;
      window.held = gate.then(() => put.apply(this, of));
      return window.held;
    };
  });
  await question.getByRole("button", { name: "Crop", exact: true }).click();
  await question.waitFor({ state: "detached" });
  await page.waitForFunction(() => !!window.held);
  await close();
  await page.waitForFunction(() => document.querySelector("dialog[open] #record [name=file]")?.files[0]?.name === "next-receipt.pdf");
  await page.evaluate(() => (window.goOn(), window.held));
  await until("only the next one is held", async () => (await pending()) === 1);
  await form.locator("[name=Label]").fill("Next receipt");
  await page.reload();
  await page.getByRole("button", { name: "Resume entry" }).click();
  await page.waitForFunction(() => document.querySelector("dialog[open] #record [name=file]")?.files[0]?.name === "next-receipt.pdf");
  await close();
  await none();
  // A save whose answer is lost, with a file the tab's storage cannot keep:
  // the resumed entry gets its receipt back and goes out again under the
  // same reference, with that file only.
  await share(["kept-receipt.pdf"]);
  await page.waitForFunction(() => document.querySelector("dialog[open] #record [name=file]")?.files[0]?.name === "kept-receipt.pdf");
  await form.locator('[name=Reference][value="' + booked + '"]').check();
  await form.locator("[name=Label]").fill("Shared receipt");
  await page.evaluate(() => {
    const store = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "bonfire-record-draft" && /"File":"[^"]/.test(value)) throw new DOMException("Invented full storage", "QuotaExceededError");
      return store.call(this, key, value);
    };
  });
  let sent;
  await page.route("**/api/online?*", async (route) => {
    const body = route.request().postDataJSON();
    if (!body?.Ops?.length) return route.continue();
    sent = body;
    await route.abort("failed");
  });
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await page.locator("#entry-dialog .entry-error").getByText("The server did not confirm this operation.", { exact: false }).waitFor();
  assert.equal(sent?.Ops[0].Kind, "attachment");
  await page.unroute("**/api/online?*");
  await page.reload();
  await page.getByRole("button", { name: "Resume entry" }).click();
  await page.getByText("Choose its file again and save: it is sent under the same reference.").waitFor();
  assert.equal(await form.locator("[name=file]").evaluate((input) => input.files[0]?.name), "kept-receipt.pdf");
  await form.locator("[name=file]").setInputFiles({ name: "other-receipt.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%another receipt\n") });
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await page.getByText("Choose the file this entry was sent with.", { exact: false }).waitFor();
  await form.locator("[name=file]").setInputFiles({ name: "kept-receipt.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%invented receipt\n") });
  // The resend is the save first sent: the same operations, file and all.
  const [resent] = await Promise.all([
    page.waitForRequest((request) => /\/api\/online\?/.test(request.url()) && request.postDataJSON()?.Ops?.length > 0),
    form.getByRole("button", { name: "Save", exact: true }).click(),
  ]);
  assert.deepEqual(resent.postDataJSON().Ops, sent.Ops);
  await form.waitFor({ state: "detached" });
  assert.deepEqual(await call("online?event=" + ledger.ID, { CheckOperation: sent.Ops[0].ID }), { applied: true });
  // A shared photo that got further pages comes back alone after a reload, and
  // says so. Taken out of the form, it does not come back in place of the one
  // chosen instead.
  const names = () => form.locator("[name=file]").evaluate((input) => [...input.files].map((f) => f.name));
  const resumed = async () => {
    await page.reload();
    await page.getByRole("button", { name: "Resume entry" }).click();
    await page.locator("#entry-dialog .entry-status").getByText("Draft restored.", { exact: false }).waitFor();
    return page.locator("#entry-dialog .entry-status").innerText();
  };
  const picture = { name: "back.jpg", mimeType: "image/jpeg", buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0]) };
  await share(["front.jpg"], 0, true);
  await page.waitForFunction(() => document.querySelector("dialog[open] #record [name=file]")?.files[0]?.name === "front.jpg");
  await form.locator(".photo-pages [data-add-pages]").setInputFiles(picture);
  assert.deepEqual(await names(), ["front.jpg", "back.jpg"]);
  // Said until pages are added, however often the page is loaded meanwhile.
  for (const label of ["Front and back", "Both sides"]) {
    assert.match(await resumed(), /Only the shared photo is still here: add the other pages again\.$/);
    assert.deepEqual(await names(), ["front.jpg"]);
    // A dialog says that it closed only with the next frame, which can be late: what
    // the entry resumed in it holds by then stays.
    await page.locator("#entry-dialog").dispatchEvent("close");
    await form.locator("[name=Label]").fill(label);
  }
  // Closed and brought back, the pages are still missing.
  await page.locator('#entry-dialog [data-act="cancel"]').last().click();
  await page.locator("#discarded").getByRole("button", { name: "Bring back" }).click();
  await page.locator("#entry-dialog .entry-status").getByText("Only the shared photo is still here: add the other pages again.", { exact: false }).waitFor();
  assert.deepEqual(await names(), ["front.jpg"]);
  // Nor is that page saved alone without a question.
  await form.locator('[name=Reference][value="' + booked + '"]').check();
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await page.locator("#entry-dialog .entry-error").getByText("The other pages of this document are missing.", { exact: false }).waitFor();
  await form.locator(".photo-pages [data-add-pages]").setInputFiles(picture);
  await form.locator("[name=Label]").fill("Only the back");
  await form.getByRole("button", { name: "Remove page 1" }).click();
  assert.deepEqual(await names(), ["back.jpg"]);
  for (const label of ["Still the back", "The back"]) {
    assert.match(await resumed(), /Select the attachment again\.$/);
    assert.deepEqual(await names(), []);
    await form.locator("[name=Label]").fill(label);
  }
  // Chosen again, nothing is missing; after the next reload that file is.
  await form.locator("[name=file]").setInputFiles(picture);
  assert.equal(await form.evaluate((f) => f.dataset.filesGone), undefined);
  await close();
  await none();
  // The receipt goes once the save is done, which the form need not wait for.
  await none();
  // A share the server answered, before the worker was ready, asks to share again.
  await page.goto(origin + "/?share=lost#Journal");
  await page.getByText("The shared receipt could not be kept on this device. Share it again.").waitFor();
  assert.equal(new URL(page.url()).search, "");
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
console.log("PASS a receipt shared from the phone opens as a new supporting document");
