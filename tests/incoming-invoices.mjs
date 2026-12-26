// An incoming invoice is recorded with its due date and stays out of the
// income and expenses until an expense pays it. The overview lists what is
// still open, the earliest due first, and an overdue one says so; paying more
// than is open is refused. The closing names what is unpaid and is not stopped
// by it. Every name and amount here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
// A fiscal year of its own, open whatever other suites closed: the overview
// judges invoices overdue by today, whichever year it shows.
const Y = new Date().getUTCFullYear();
const [free] = await unusedYears(call, Y + 20, Y + 80, 1);
const year = await call("years", { Name: "Bills " + free + " " + tag, Starts: free + "-01-01", Ends: free + "-12-31" });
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
// An event's payment form has no contact field: the invoice's supplier goes
// with the save unseen, also after a reload of the tab.
const event = await call("events", { Year: year.ID, Name: "Bills fete " + tag, Starts: year.Starts, Ends: year.Ends });
const ladders = randomUUID();
const painter = randomUUID(), paint = randomUUID(), ropes = randomUUID(), tarps = randomUUID();
await call("online?event=" + ledger.ID, { Ops: [{ ID: randomUUID(), Kind: "contact", Target: painter, Base: 0, Data: { Date: clamp(day(0)), Label: "Painter " + tag } }] });
await call("online?event=" + event.ID, {
  Ops: [
    { ID: randomUUID(), Kind: "bill", Target: ladders, Base: 0, Data: { Date: clamp(day(-3)), Label: "Ladders " + tag, Amount: 9000, Contact: supplier, Category: "Equipment", Fields: { due: day(10) } } },
    { ID: randomUUID(), Kind: "bill", Target: ropes, Base: 0, Data: { Date: clamp(day(-3)), Label: "Ropes " + tag, Amount: 4000, Contact: supplier, Fields: { due: day(30) } } },
    { ID: randomUUID(), Kind: "bill", Target: tarps, Base: 0, Data: { Date: clamp(day(-3)), Label: "Tarps " + tag, Amount: 9000, Fields: { due: day(40) } } },
    { ID: randomUUID(), Kind: "expense", Target: paint, Base: 0, Data: { Date: clamp(day(-3)), Label: "Paint " + tag, Amount: 1500, Contact: painter, Method: "Bar" } },
  ],
});
// An event ready to be closed but for an unpaid invoice.
const ready = await call("events", { Year: year.ID, Name: "Bills to close " + tag, Starts: year.Starts, Ends: year.Ends });
await call("online?event=" + ready.ID, {
  Ops: [
    { ID: randomUUID(), Kind: "opening", Target: randomUUID(), Base: 0, Data: { Date: year.Starts, Label: "Opening balance", Amount: 0 } },
    { ID: randomUUID(), Kind: "bill", Target: randomUUID(), Base: 0, Data: { Date: clamp(day(0)), Label: "Benches " + tag, Amount: 7000, Fields: { due: year.Ends } } },
    { ID: randomUUID(), Kind: "actual", Target: randomUUID(), Base: 0, Data: { Date: year.Ends, Label: "Observed balance", Amount: 0 } },
  ],
});
// A general cashbook closed on its own, in a year still open.
const [alone] = await unusedYears(call, Y + 20, Y + 80);
const early = await call("years", { Name: "Bills in a closed cashbook " + alone + " " + tag, Starts: alone + "-01-01", Ends: alone + "-12-31" });
const locked = (await call("events?year=" + early.ID)).find((e) => e.General);
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": locked.ID });
await call("online?event=" + locked.ID, {
  Ops: [
    { ID: randomUUID(), Kind: "opening", Target: randomUUID(), Base: 0, Data: { Date: early.Starts, Label: "Opening balance", Amount: 0 } },
    { ID: randomUUID(), Kind: "bill", Target: randomUUID(), Base: 0, Data: { Date: alone + "-06-01", Label: "Lamps " + tag, Amount: 6000 } },
    { ID: randomUUID(), Kind: "actual", Target: randomUUID(), Base: 0, Data: { Date: early.Ends, Label: "Observed balance", Amount: 0 } },
  ],
});
await call("online?event=" + locked.ID, { Action: "Abschluss" });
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
  // Another address is not opened while the save still runs.
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  // The payment was entered in the journal; the overview now shows what is left.
  await page.goto(origin + "/#" + encodeURIComponent("Übersicht") + "/" + year.ID + "/" + ledger.ID);
  await first.locator("strong").filter({ hasText: "180,00" }).waitFor();
  await page.goto(origin + "/#" + encodeURIComponent("Übersicht") + "/" + year.ID + "/" + event.ID);
  await page.locator("section[aria-labelledby=bills-title] li").filter({ hasText: "Ladders " + tag }).getByRole("button", { name: "Pay" }).click();
  await form.waitFor();
  assert.equal(await form.locator("[name=Contact]").count(), 0);
  // The event's first day is filled in; another day makes the entry a draft.
  assert.equal(await form.locator("[name=Date]").inputValue(), year.Starts);
  await form.locator("[name=Date]").fill(free + "-01-02");
  await form.locator("[name=Date]").dispatchEvent("change");
  await page.reload();
  await page.getByRole("button", { name: "Resume entry" }).click();
  await form.waitFor();
  assert.equal(await form.locator("[name=field_bill]").inputValue(), ladders);
  await form.locator("button:not([type=button]):not([data-next])").click();
  await form.waitFor({ state: "detached" });
  // Corrected to pay an invoice without a supplier, the payment drops the
  // earlier invoice's supplier.
  const ladderPayment = (await call("online?event=" + event.ID, {})).entries.find((r) => r.Kind === "expense" && r.Data.Fields?.bill === ladders);
  // The payment of the invoice with a supplier carried it, unseen.
  assert.equal(ladderPayment?.Data.Contact, supplier);
  await page.goto(origin + "/#Zahlungen/" + year.ID + "/" + event.ID);
  await page.locator('[data-edit="' + ladderPayment.ID + '"]').first().click();
  await form.waitFor();
  await form.locator("[name=field_bill]").selectOption(tarps);
  await form.locator("[name=Note]").fill("Paid the tarps, not the ladders");
  await form.locator("button:not([type=button]):not([data-next])").click();
  await form.waitFor({ state: "detached" });
  const corrected = (await call("online?event=" + event.ID, {})).entries.find((r) => r.ID === ladderPayment.ID);
  assert.deepEqual([corrected.Data.Fields.bill, corrected.Data.Contact ?? ""], [tarps, ""]);
  // A copied expense keeps its own contact once an invoice chosen for it is
  // cleared again.
  await page.goto(origin + "/#Zahlungen/" + year.ID + "/" + event.ID);
  await page.locator('[data-booking-detail="' + paint + '"]').click();
  await page.locator("#entry-dialog").getByRole("button", { name: "Use as new booking" }).click();
  await form.waitFor();
  await form.locator("[name=field_bill]").selectOption(ropes);
  await form.locator("[name=field_bill]").selectOption("");
  await form.locator("[name=amount]").fill("12,00");
  await form.locator("[name=Date]").fill(clamp(day(0)));
  await form.locator("button:not([type=button]):not([data-next])").click();
  await form.waitFor({ state: "detached" });
  // A resumed payment whose invoice was paid meanwhile loses the invoice and
  // its supplier, and says so.
  await page.goto(origin + "/#" + encodeURIComponent("Übersicht") + "/" + year.ID + "/" + event.ID);
  await page.locator("section[aria-labelledby=bills-title] li").filter({ hasText: "Ropes " + tag }).getByRole("button", { name: "Pay" }).click();
  await form.waitFor();
  await form.locator("[name=amount]").fill("15,00");
  await form.locator("[name=amount]").dispatchEvent("change");
  await call("online?event=" + event.ID, {
    Ops: [{ ID: randomUUID(), Kind: "expense", Target: randomUUID(), Base: 0, Data: { Date: clamp(day(0)), Label: "Ropes paid " + tag, Amount: 4000, Method: "Bar", Fields: { bill: ropes } } }],
  });
  await page.reload();
  await page.getByRole("button", { name: "Resume entry" }).click();
  await form.waitFor();
  await page.getByText("The invoice this entry paid is no longer open: check the entry before saving.", { exact: false }).waitFor();
  // The paid invoice is no longer chosen.
  const billField = form.locator("[name=field_bill]");
  assert.equal(await billField.count() ? await billField.inputValue() : "", "");
  assert.equal(await form.evaluate((f) => f.dataset.billContact || ""), "");
  await page.locator("dialog[open]").getByRole("button", { name: "Cancel", exact: true }).click();
  // The closing page lists what is unpaid beside its checks, and so does the
  // dialog that closes. Nothing else is missing here, so the event is closed.
  await page.goto(origin + "/#Perioden/" + year.ID + "/" + ready.ID);
  await page.getByText("No blocking checks", { exact: true }).waitFor();
  const unpaid = page.locator("h3", { hasText: "Incoming invoices to pay" }).locator("xpath=following-sibling::ul[1]");
  assert.match(await unpaid.innerText(), new RegExp("^Benches " + tag + " · Due 31/12/" + free + " · open €\\s?70,00$"));
  const hint = page.getByText("They do not stop the closing.", { exact: false });
  assert.equal(await hint.count(), 1);
  await page.locator("main").getByRole("button", { name: "Close event", exact: true }).click();
  const closing = page.locator("dialog[open] #scope-closure");
  assert.match(await closing.innerText(), /Incoming invoices to pay: 1 · €\s?70,00\s+They do not stop the closing\./);
  await closing.locator("[name=closingNote]").fill("The benches are paid next year.");
  await closing.getByRole("button", { name: "Close event", exact: true }).click();
  await page.getByText("Closed. The checks were passed when the workspace was closed.", { exact: true }).waitFor();
  assert.match(await unpaid.innerText(), /^Benches /);
  assert.equal(await hint.count(), 0);
  // A year whose cashbook is already closed is told the same as it closes; the
  // cashbook keeps the note it has.
  await page.goto(origin + "/#Perioden/" + early.ID + "/" + locked.ID);
  await page.locator("main").getByRole("button", { name: "Close fiscal year", exact: true }).click();
  assert.match(await closing.innerText(), /Incoming invoices to pay: 1 · €\s?60,00\s+They do not stop the closing\./);
  assert.equal(await closing.locator("[name=closingNote]").count(), 0);
  await closing.getByRole("button", { name: "Close fiscal year", exact: true }).click();
  await page.locator("main").getByRole("button", { name: "Reopen fiscal year", exact: true }).waitFor();
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
const entries = (await call("online?event=" + ledger.ID, {})).entries;
// An invoice entered by mistake is deleted like an own booking; one an expense pays is kept.
const remove = (row, status) => call("events/entries", { Event: ledger.ID, Target: row.ID, Revision: row.Revision, Action: "remove", Destination: "", Reason: "Entered by mistake", Request: randomUUID() }, status);
await remove(entries.find((r) => r.ID === late), 409);
const mistaken = randomUUID();
await call("online?event=" + ledger.ID, { Ops: [{ ID: randomUUID(), Kind: "bill", Target: mistaken, Base: 0, Data: { Date: clamp(day(0)), Label: "Twice " + tag, Amount: 100 } }] });
await remove((await call("online?event=" + ledger.ID, {})).entries.find((r) => r.ID === mistaken));
assert.ok(!(await call("online?event=" + ledger.ID, {})).entries.some((r) => r.ID === mistaken));
const payment = entries.find((r) => r.Kind === "expense" && r.Data.Fields?.bill === late);
assert.equal(payment.Data.Amount, 30000);
// It cannot shrink below what is paid of it, and says why.
const paidBill = entries.find((r) => r.ID === late);
assert.match(await call("online?event=" + ledger.ID, { Ops: [{ ID: randomUUID(), Kind: "bill", Target: late, Base: paidBill.Revision,
  Data: { ...paidBill.Data, Amount: 100, Note: "Invented correction" } }] }, 409), /paid beyond the new amount/);
assert.equal(payment.Data.Contact, supplier);
assert.equal(payment.Data.Category, "Equipment");
const repeated = (await call("online?event=" + event.ID, {})).entries.find((r) => r.Kind === "expense" && r.ID !== paint && !r.Data.Fields?.bill);
assert.equal(repeated?.Data.Contact, painter);
console.log("PASS an incoming invoice waits for its payment and shows when it is due");
