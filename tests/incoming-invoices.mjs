// An incoming invoice is recorded with its due date and stays out of the
// income and expenses until an expense pays it. The overview lists what is
// still open, the earliest due first, and an overdue one says so; paying more
// than is open is refused. Every name and amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
// The fiscal year holds today, so that one invoice is overdue and one is not.
const now = new Date().toISOString().slice(0, 10), Y = now.slice(0, 4);
let year = (await call("years")).find((y) => y.Starts <= now && now <= y.Ends);
if (!year) {
  const [free] = await unusedYears(call, Number(Y), Number(Y) + 1, 1).catch(() => [null]);
  assert.ok(free, "a fiscal year holding today is needed");
  year = await call("years", { Name: "Bills " + Y + " " + tag, Starts: Y + "-01-01", Ends: Y + "-12-31" });
}
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
const supplier = randomUUID(), supplierName = "Synthetic Hose Supply " + tag;
const late = randomUUID(), later = randomUUID();
const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const clamp = (d) => (d < year.Starts ? year.Starts : d > year.Ends ? year.Ends : d);
await call("online?event=" + ledger.ID, {
  Ops: [
    { ID: randomUUID(), Kind: "contact", Target: supplier, Base: 0, Data: { Date: clamp(day(0)), Label: supplierName } },
    { ID: randomUUID(), Kind: "bill", Target: late, Base: 0, Data: { Date: clamp(day(-20)), Label: "Hoses " + tag, Amount: 48000, Contact: supplier, Category: "Equipment", Fields: { due: day(-5) } } },
    { ID: randomUUID(), Kind: "bill", Target: later, Base: 0, Data: { Date: clamp(day(0)), Label: "Nozzles " + tag, Amount: 12000, Fields: { due: day(20) } } },
  ],
});
// A bill without an amount is refused, and so is an expense paying more than is open.
await call("online?event=" + ledger.ID, { Ops: [{ ID: randomUUID(), Kind: "bill", Target: randomUUID(), Base: 0, Data: { Date: clamp(day(0)), Label: "No amount", Amount: 0 } }] }, 422);
await call("online?event=" + ledger.ID, {
  Ops: [{ ID: randomUUID(), Kind: "expense", Target: randomUUID(), Base: 0, Data: { Date: clamp(day(0)), Label: "Too much", Amount: 50000, Method: "Überweisung", Fields: { bill: late } } }],
}, 422);

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + "/#" + encodeURIComponent("Übersicht") + "/" + year.ID + "/" + ledger.ID);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  const panel = page.locator("section[aria-labelledby=bills-title]");
  const first = panel.locator("li").filter({ hasText: "Hoses " + tag });
  await first.getByText("Overdue").waitFor();
  assert.equal(await panel.locator("li").filter({ hasText: "Nozzles " + tag }).getByText("Overdue").count(), 0);
  await first.getByRole("button", { name: "Pay" }).click();
  const form = page.locator("dialog[open] #record");
  await form.waitFor();
  assert.equal(await form.locator("[name=field_bill]").inputValue(), late);
  assert.equal(await form.locator("[name=amount]").inputValue(), "480,00");
  await form.locator("[name=amount]").fill("300,00");
  await form.locator("[name=Date]").fill(clamp(day(0)));
  await form.locator("button:not([type=button]):not([data-next])").click();
  await form.waitFor({ state: "detached" });
  // The payment was entered in the journal; the overview now shows what is left.
  await page.goto(origin + "/#" + encodeURIComponent("Übersicht") + "/" + year.ID + "/" + ledger.ID);
  await first.locator("strong").filter({ hasText: "180,00" }).waitFor();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
const entries = (await call("online?event=" + ledger.ID, {})).entries;
const payment = entries.find((r) => r.Kind === "expense" && r.Data.Fields?.bill === late);
assert.equal(payment.Data.Amount, 30000);
assert.equal(payment.Data.Contact, supplier);
assert.equal(payment.Data.Category, "Equipment");
console.log("PASS an incoming invoice waits for its payment and shows when it is due");
