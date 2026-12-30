// A contact entered twice is merged into the one kept: its bookings in every
// open workspace name the kept contact afterwards, and the duplicate is
// archived with the reason. Every name and amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
const [Y] = await unusedYears(call, 6000, 7000, 1);
const year = await call("years", { Name: "Merge year " + Y, Starts: Y + "-01-01", Ends: Y + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
const event = await call("events", { Year: year.ID, Name: "Merge fete " + tag, Starts: Y + "-06-20", Ends: Y + "-06-21" });
const keep = randomUUID(), duplicate = randomUUID(), third = randomUUID();
const keepName = "Synthetic Hardware " + tag, duplicateName = "Synthetic Hardware Ltd " + tag;
const contact = (Target, Label) => ({ ID: randomUUID(), Kind: "contact", Target, Base: 0, Data: { Date: Y + "-01-02", Label } });
await call("online?event=" + ledger.ID, { Ops: [contact(keep, keepName), contact(duplicate, duplicateName), contact(third, "Synthetic Third " + tag)] });
const booking = (Kind, Date, Amount) => ({
  ID: randomUUID(), Kind, Target: randomUUID(), Base: 0,
  Data: { Date, Label: "Synthetic " + Kind + " " + tag, Amount, Method: "Überweisung", Contact: duplicate },
});
const inLedger = booking("expense", Y + "-03-04", 4500), atEvent = booking("income", Y + "-06-20", 7000);
await call("online?event=" + ledger.ID, { Ops: [inLedger] });
await call("online?event=" + event.ID, { Ops: [atEvent] });
const usage = await call("contacts/usage?contact=" + duplicate);
assert.deepEqual(usage.bookings.map((b) => b.ID).sort(), [inLedger.Target, atEvent.Target].sort());

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + "/#Kontakte/" + year.ID + "/" + ledger.ID);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.locator('[data-contact="' + duplicate + '"]').click();
  const head = page.locator("#contact-who"), openMerge = async () => {
    await head.locator(".menu > summary").click();
    await head.getByRole("button", { name: "Merge" }).click();
  };
  await openMerge();
  const dialog = page.locator("dialog[open]");
  await dialog.getByText("Bookings of " + duplicateName + " move to the contact you keep").waitFor();
  await dialog.getByLabel("Contact to keep").selectOption(keep);
  await dialog.getByLabel("Reason").fill("Entered twice");
  // The second booking's save fails: one booking names the contact kept.
  let saves = 0;
  await page.route("**/api/online?event=*", (route) =>
    route.request().method() === "POST" && route.request().postData()?.includes('"ReceiptOnly":true') && ++saves === 2
      ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "Invented failure" }) })
      : route.continue());
  await dialog.getByRole("button", { name: "Merge contact" }).click();
  // Merging asks once more and names both contacts; Cancel merges nothing.
  const confirm = page.locator("dialog.confirm-step");
  await confirm.getByRole("heading", { name: "Merge these contacts?" }).waitFor();
  assert.match(await confirm.innerText(), new RegExp("is merged into " + keepName));
  const merges = [];
  const onMerge = (request) => request.url().includes("/api/contacts/merge") && merges.push(request.url());
  page.on("request", onMerge);
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await confirm.waitFor({ state: "detached" });
  page.off("request", onMerge);
  assert.deepEqual(merges, [], "A cancelled merge sent a request.");
  assert.equal((await call("contacts/usage?contact=" + duplicate)).bookings.length, 2, "A cancelled merge moved bookings.");
  await dialog.getByRole("button", { name: "Merge contact" }).click();
  await confirm.getByRole("button", { name: "Merge contact" }).click();
  await dialog.locator(".entry-error").filter({ hasText: /\S/ }).waitFor();
  await page.unroute("**/api/online?event=*");
  // Opened again, the merge keeps its destination; another one is refused.
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await openMerge();
  assert.equal(await dialog.getByLabel("Contact to keep").inputValue(), keep);
  // After a reload too: the server holds the merge that began.
  await page.reload();
  await openMerge();
  await dialog.getByLabel("Contact to keep").selectOption(third);
  await dialog.getByLabel("Reason").fill("Entered twice");
  await dialog.getByRole("button", { name: "Merge contact" }).click();
  await confirm.getByRole("button", { name: "Merge contact" }).click();
  await dialog.getByText("Finish the merge into " + keepName + " that began").waitFor();
  await dialog.getByLabel("Contact to keep").selectOption(keep);
  await dialog.getByRole("button", { name: "Merge contact" }).click();
  await confirm.getByRole("button", { name: "Merge contact" }).click();
  await page.locator("#confirmation").filter({ hasText: "Merged. 1 bookings now name " + keepName + "; 0 that can no longer" }).waitFor();
  // The page goes on with the contact kept, which has the bookings now; the
  // duplicate waits among the archived ones and says where they went.
  await head.getByRole("heading", { name: keepName }).waitFor();
  const bookings = page.locator("#contact-bookings [data-contact-booking]");
  await bookings.nth(1).waitFor();
  assert.deepEqual((await bookings.evaluateAll((list) => list.map((b) => b.dataset.contactBooking))).sort(), [inLedger.Target, atEvent.Target].sort());
  await page.locator(".contact-archive > summary").click();
  await page.locator('[data-contact="' + duplicate + '"]').click();
  await page.getByText("Its bookings are listed with that contact.").waitFor();
  await head.getByRole("button", { name: keepName }).click();
  await head.getByRole("heading", { name: keepName, exact: true }).waitFor();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
assert.deepEqual((await call("contacts/usage?contact=" + duplicate)).bookings, []);
assert.deepEqual((await call("contacts/usage?contact=" + keep)).bookings.map((b) => b.ID).sort(), [inLedger.Target, atEvent.Target].sort());
const archived = (await call("online?event=" + ledger.ID, {})).entries.find((r) => r.ID === duplicate);
assert.equal(archived.Data.Retired, true);
assert.equal(archived.Data.Fields.lifecycleReason, "Zusammengeführt mit " + keepName + ": Entered twice");
console.log("PASS a duplicate contact is merged into the one kept and archived");
