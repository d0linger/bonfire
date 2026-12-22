// A booking's details offer "Use as new booking": the record form opens with
// the booking's text, amount, method, category and contact, under the date a
// new booking gets, and without its receipt reference. Saving adds a second
// booking and leaves the first unchanged; a Read account is not offered it.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chromium } from "./english-browser.mjs";
import { admin, createUser, onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
// A fiscal year of this run's own, kept without accounts (a new year takes
// over the account mode of the one before), so that the run passes again on
// the same stack.
const [R] = await unusedYears(call, 7000, 8000);
const day = R + "-05-05";
const year = await call("years", { Name: "Repeat practice " + R, Starts: R + "-01-01", Ends: R + "-12-31" });
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const label = "Insurance " + randomUUID().slice(0, 8);
const op = (Kind, Data) => ({ ID: randomUUID(), Kind, Target: randomUUID(), Base: 0, Data: { Date: day, ...Data } });
const supplier = op("contact", { Label: "Synthetic insurer " + randomUUID().slice(0, 6) });
const first = op("expense", { Label: label, Amount: 12345, Method: "Überweisung", Category: "Insurance", Contact: supplier.Target, Reference: "R-" + randomUUID().slice(0, 6), Note: "Yearly premium" });
// Card sales and their fees with two providers: the later fee's provider is
// the one a new fee suggests. A fee is settled against its provider's sales.
const providers = ["Practice provider A " + randomUUID().slice(0, 6), "Practice provider B " + randomUUID().slice(0, 6)];
const sales = providers.map((provider) => op("card", { Label: "Card sales", Amount: 5000, Fields: { provider } }));
const feeA = op("fee", { Label: "Card fee A", Amount: 120, Method: "Überweisung", Fields: { provider: providers[0] } });
const feeB = op("fee", { Label: "Card fee B", Amount: 90, Method: "Überweisung", Fields: { provider: providers[1] }, Date: R + "-05-20" });
const path = "online?event=" + ledger.ID;
await call(path, { Ops: [supplier, first, ...sales, feeA, feeB] });
// An event income with a contact: the event's form has no contact field.
const fair = await call("events", { Year: year.ID, Name: "Repeat fair " + R, Starts: R + "-06-01", Ends: R + "-06-01" });
const takings = op("income", { Label: "Fair takings " + randomUUID().slice(0, 6), Amount: 4000, Method: "Überweisung", Contact: supplier.Target, Date: R + "-06-01" });
await call("online?event=" + fair.ID, { Ops: [takings] });
const reader = "repeat-reader-" + randomUUID().slice(0, 8), readerPassword = randomUUID();
await createUser(admin, { Name: reader, Password: readerPassword, Role: "Read", Event: ledger.ID });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
const address = origin + "/#Journal/" + year.ID + "/" + ledger.ID;
async function open(options, user = "leitung", password = testPassword()) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(address);
  await page.locator("#login [name=user]").fill(user);
  await page.locator("#login [name=pass]").fill(password);
  await page.locator("#login button:not([type=button])").click();
  await page.locator('[data-booking-detail="' + first.Target + '"]').waitFor();
  return { context, page };
}
const dialog = (page) => page.locator("#entry-dialog");

try {
  // On a computer: the copy carries text, amount and parties, not the receipt or the date.
  const desk = await open({ viewport: { width: 1360, height: 900 } });
  await desk.page.locator('[data-booking-detail="' + first.Target + '"]').click();
  await dialog(desk.page).getByRole("button", { name: "Use as new booking" }).click();
  const form = desk.page.locator("#record");
  await form.waitFor();
  assert.equal(await form.locator("[name=Label]").inputValue(), label);
  assert.equal(await form.locator("[name=amount]").inputValue(), "123,45");
  assert.equal(await form.locator("[name=Category]").inputValue(), "Insurance");
  assert.equal(await form.locator("[name=Contact]").inputValue(), supplier.Target);
  assert.equal(await form.locator("[name=Reference]").inputValue(), "");
  assert.notEqual(await form.locator("[name=Date]").inputValue(), day);
  await form.locator("[name=Date]").fill(R + "-06-05");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await desk.page.waitForFunction(() => !document.querySelector("#entry-dialog[open]"));
  const expenses = (await call(path, {})).entries.filter((r) => r.Kind === "expense" && r.Data.Label === label);
  assert.equal(expenses.length, 2);
  const copy = expenses.find((r) => r.ID !== first.Target);
  assert.equal(copy.Data.Amount, 12345);
  assert.equal(copy.Data.Contact, supplier.Target);
  assert.equal(copy.Data.Date, R + "-06-05");
  assert.ok(!copy.Data.Reference, "The copy took over the receipt reference.");
  const original = expenses.find((r) => r.ID === first.Target);
  assert.equal(original.Revision, 1);
  assert.equal(original.Data.Reference, first.Data.Reference);
  // A card fee used as a new one keeps its own provider, not the one a new fee suggests.
  await desk.page.locator('[data-booking-detail="' + feeA.Target + '"]').click();
  await dialog(desk.page).getByRole("button", { name: "Use as new booking" }).click();
  await desk.page.locator("#record [name=field_provider]").waitFor();
  assert.equal(await desk.page.locator("#record [name=field_provider]").inputValue(), providers[0]);
  await desk.page.keyboard.press("Escape");
  await desk.page.waitForFunction(() => !document.querySelector("#entry-dialog[open]"));
  // An address typed while an action still runs is not taken, so the next
  // one is typed once none runs.
  await desk.page.waitForFunction(() => document.querySelector('article[aria-busy="false"]'));
  // An event income used as a new one keeps its contact, unseen on the form.
  await desk.page.goto(origin + "/#Zahlungen/" + year.ID + "/" + fair.ID);
  await desk.page.locator('[data-booking-detail="' + takings.Target + '"]').click();
  await dialog(desk.page).getByRole("button", { name: "Use as new booking" }).click();
  await desk.page.locator("#record [name=Label]").waitFor();
  assert.equal(await desk.page.locator("#record [name=Contact]").count(), 0);
  // Switching the type away and back rebuilds the form; the contact stays,
  // shown where the type has a contact field and unseen where not.
  await desk.page.locator("#entry-dialog [name=type]").selectOption("donation");
  assert.equal(await desk.page.locator("#record [name=Contact]").inputValue(), supplier.Target);
  // The contact taken over is the donor, shown as chosen from the contacts.
  assert.ok(await desk.page.locator("#record [name=donorMode][value=contact]").isChecked());
  assert.ok(await desk.page.locator("#record [name=Contact]").isVisible());
  // A contact cleared there is a change of the entry, also once it is out of
  // sight again: Escape asks before discarding it.
  await desk.page.locator("#record [name=Contact]").selectOption("");
  await desk.page.locator("#entry-dialog [name=type]").selectOption("income");
  await desk.page.locator("#record [name=Label]").focus();
  await desk.page.keyboard.press("Escape");
  await dialog(desk.page).getByRole("button", { name: "Keep editing" }).click();
  await desk.page.locator("#entry-dialog [name=type]").selectOption("donation");
  assert.equal(await desk.page.locator("#record [name=Contact]").inputValue(), "");
  // Without a contact the donation asks for a person; the contacts are a choice away.
  await desk.page.locator("#record").getByText("From contacts", { exact: true }).click();
  await desk.page.locator("#record [name=Contact]").selectOption(supplier.Target);
  await desk.page.locator("#entry-dialog [name=type]").selectOption("expense");
  await desk.page.locator("#entry-dialog [name=type]").selectOption("income");
  await desk.page.locator("#record [name=Label]").waitFor();
  await desk.page.locator("#record [name=Date]").fill(R + "-06-01");
  // A sign-in that ends before the save keeps the entry, its contact too.
  await desk.page.request.post(origin + "/api/logout");
  // The same takings on the same day ask once before they are saved again.
  await desk.page.locator("#record").getByRole("button", { name: "Save", exact: true }).click();
  await dialog(desk.page).getByRole("alert").getByText("This looks like a booking already recorded", { exact: false }).waitFor();
  await desk.page.locator("#record").getByRole("button", { name: "Save", exact: true }).click();
  await desk.page.locator("#login [name=user]").fill("leitung");
  await desk.page.locator("#login [name=pass]").fill(testPassword());
  await desk.page.locator("#login button:not([type=button])").click();
  await dialog(desk.page).getByRole("button", { name: "Resume entry" }).click();
  assert.equal(await desk.page.locator("#record [name=Date]").inputValue(), R + "-06-01");
  await desk.page.locator("#record").getByRole("button", { name: "Save", exact: true }).click();
  await desk.page.waitForFunction(() => !document.querySelector("#entry-dialog[open]"));
  const takingsNow = (await call("online?event=" + fair.ID, {})).entries.filter((r) => r.Kind === "income" && r.Data.Label === takings.Data.Label);
  assert.deepEqual(takingsNow.map((r) => r.Data.Contact), [supplier.Target, supplier.Target]);
  await desk.context.close();

  // On a phone the action sits in the details as well, and the form fits the screen.
  const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await phone.page.locator('[data-booking-detail="' + first.Target + '"]').click();
  await dialog(phone.page).getByRole("button", { name: "Use as new booking" }).click();
  await phone.page.locator("#record [name=Label]").waitFor();
  assert.equal(await phone.page.locator("#record [name=Label]").inputValue(), label);
  assert.ok(await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "The form is wider than the phone.");
  await phone.page.keyboard.press("Escape");
  await phone.page.waitForFunction(() => !document.querySelector("#entry-dialog[open]"));
  await phone.context.close();

  // A Read account sees the details without the action.
  const reading = await open({ viewport: { width: 1360, height: 900 } }, reader, readerPassword);
  await reading.page.locator('[data-booking-detail="' + first.Target + '"]').click();
  await dialog(reading.page).getByRole("button", { name: "Back to entries" }).waitFor();
  assert.equal(await dialog(reading.page).getByRole("button", { name: "Use as new booking" }).count(), 0);
  await reading.context.close();
  assert.deepEqual(errors, []);
  console.log("PASS use a booking as a new one on a computer and a phone: text, amount, category and contact taken over, receipt and date not, original unchanged, not offered to a Read account");
} finally {
  await browser.close();
}
