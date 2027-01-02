// An incoming invoice is paid with the banking app: the expense that pays it
// shows the code the app scans, for the account of the invoice, of its contact
// or of the last payment, and names an account that changed. On a computer and
// on a phone. Every name and number here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { epcPayload, epcPNG } from "../web/epc.js";
import { recordBooking } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, basic, createUser, onlineClient, unusedYears } from "./local-api.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL;
const op = (Kind, Data, Target = randomUUID()) => ({ ID: randomUUID(), Kind, Target, Base: 0, Data });
const years = await unusedYears(call, 6100, 6700, 2);
const plain = (text) => text.replace(/\s+/g, " ").trim();
const hoses = "AT611904300234573201", moved = "DE89370400440532013000", pumps = "AT021234500000000061", tents = "BE68539007547034";
const grouped = (iban) => iban.replace(/.{4}(?=.)/g, "$& ");

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
try {
  await Promise.all([[1360, 900, false], [390, 844, true]].map(async ([width, height, phone], n) => {
    const y = years[n], day = (monthDay) => y + "-" + monthDay, tag = randomUUID().slice(0, 6);
    const year = await call("years", { Name: "Payment exercise " + y, Starts: day("01-01"), Ends: day("12-31") });
    const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
    const fair = await call("events", { Name: "Fair " + tag, Year: year.ID, Starts: day("06-01"), Ends: day("06-02") });
    for (const e of [ledger, fair]) await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": e.ID });
    const send = (e, ...Ops) => call("online?event=" + e.ID, { Ops });
    const entries = async (e) => (await call("online?event=" + e.ID, {})).entries;
    const paid = async (e, bill) => (await entries(e)).filter((r) => r.Kind === "expense" && r.Data.Fields?.bill === bill.Target).at(-1)?.Data;
    const contact = (name, Fields = {}) => op("contact", { Date: day("01-01"), Label: name + " " + tag, Fields });
    const bill = (name, amount, Contact, Reference, Fields = {}) => op("bill", { Date: day("02-01"), Label: name + " " + tag, Amount: amount, Contact, Reference, Fields: { due: day("03-01"), ...Fields } });
    const known = contact("Hose supply", { iban: hoses }), unknown = contact("Pump works");
    const first = bill("Hoses", 48000, known.Target, "R-17"), changed = bill("Nozzles", 9000, known.Target, "R-18", { iban: moved });
    const bare = bill("Pump", 7000, unknown.Target, ""), next = bill("Pump check", 3000, unknown.Target, "P-2"), nobody = bill("Rope", 2000, undefined, "S-1");
    const roofer = contact("Roof builders", { iban: tents }), loner = bill("Roof", 6000, undefined, "L-1", { iban: moved, due: day("12-01") });
    await send(ledger, known, unknown, roofer, first, changed, bare, next, nobody, loner);
    // Payments entered before BONFIRE asked for an account, or without a contact.
    const maker = contact("Tent makers"), couplings = bill("Couplings", 2500, known.Target, "R-9"), knots = bill("Knots", 1500, undefined, "S-2");
    const transfer = (name, amount, more) => op("expense", { Date: day("02-15"), Label: name + " " + tag, Amount: amount, Method: "Überweisung", ...more });
    const early = transfer("Couplings paid", 1000, { Contact: known.Target, Fields: { bill: couplings.Target } });
    const loose = transfer("Knots paid", 500, { Fields: { bill: knots.Target, issuer: "Knot maker " + tag, iban: pumps } });
    await send(ledger, maker, couplings, knots, early, loose, transfer("Old tent", 4000, { Contact: maker.Target, Fields: { iban: tents } }));
    const tent = bill("Tent", 5000, known.Target, "T-1"), poles = bill("Poles", 5000, unknown.Target, "T-2");
    await send(fair, tent, poles);

    const context = await browser.newContext({ viewport: { width, height }, isMobile: phone, hasTouch: phone }), errors = [];
    assert.equal((await context.request.post(base + "/api/login", { headers: { Authorization: admin } })).status(), 200);
    const page = await context.newPage(), dialog = page.locator("#entry-dialog"), form = dialog.locator("#record"), box = form.locator(".pay-code"), check = box.locator("[role=status]");
    page.setDefaultTimeout(12000);
    page.on("pageerror", (error) => errors.push(error.message));
    const settled = () => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
    const started = async () => {
      await page.locator("article h1").waitFor();
      await settled();
    };
    const open = async (e, name) => {
      await page.goto(base + "/#" + name + "/" + year.ID + "/" + e.ID);
      await started();
    };
    const pay = async (e, what) => {
      await open(e, "Übersicht");
      await page.locator("section[aria-labelledby=bills-title] li").filter({ hasText: what.Data.Label }).getByRole("button", { name: "Pay" }).click();
      await form.waitFor();
      await form.locator("[name=Date]").fill(day("03-0" + (1 + n)));
    };
    const save = async () => {
      await form.locator("button:not([type=button]):not([data-next])").click();
      await form.waitFor({ state: "detached" });
      await settled();
    };
    const leave = async () => {
      await form.getByRole("button", { name: "Cancel" }).click();
      await form.waitFor({ state: "detached" });
    };
    const type = async (name, value) => {
      await form.locator("[name=" + name + "]").fill(value);
      await form.locator("[name=" + name + "]").blur();
    };
    // The code shown is the one of exactly this transfer.
    const shows = async (name, iban, cents, reference) => {
      const code = "data:image/png;base64," + epcPNG(epcPayload({ name: name + " " + tag, iban, cents, reference }));
      await page.waitForFunction((src) => document.querySelector(".pay-code img")?.src === src, code);
      const amount = "€ " + Math.floor(cents / 100) + "," + String(cents % 100).padStart(2, "0");
      assert.deepEqual((await box.locator("dl").first().locator("dd").allInnerTexts()).map(plain), [name + " " + tag, amount, reference]);
    };
    const audit = async (what) => {
      const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], width + " " + what);
      assert.ok(await dialog.evaluate((d) => d.scrollWidth <= d.clientWidth && document.documentElement.scrollWidth <= innerWidth), width + " " + what + " is wider than the screen");
    };

    // The contact's account: the payment starts as a transfer, and its code
    // follows what is typed. Paid in cash there is no code and no account.
    await pay(ledger, first);
    assert.deepEqual([await form.locator("[name=Method]").inputValue(), await form.locator("[name=field_iban]").inputValue()], ["Überweisung", grouped(hoses)]);
    await shows("Hose supply", hoses, 48000, "R-17");
    await check.getByText("No earlier payment to compare the IBAN with.").waitFor();
    await audit("the payment of an invoice");
    await type("amount", "300");
    await shows("Hose supply", hoses, 30000, "R-17");
    await type("amount", "");
    await box.getByText("For a code to scan, enter the amount.").waitFor();
    assert.equal(await box.locator("img").count(), 0);
    // Notes and coins are no transfer: no code while they are counted, and none
    // with the amount before afterwards.
    await type("amount", "300");
    await shows("Hose supply", hoses, 30000, "R-17");
    await form.locator("[name=withPieces]").check();
    await box.waitFor({ state: "hidden" });
    assert.equal(await form.locator("[name=field_iban]").isEnabled(), false);
    await type("coin1000", "2");
    assert.equal(await box.isVisible(), false);
    await form.locator("[name=withPieces]").uncheck();
    await shows("Hose supply", hoses, 2000, "R-17");
    await type("amount", "300,00");
    await form.locator("[name=Method]").selectOption("Bar");
    await box.waitFor({ state: "hidden" });
    assert.ok(await form.locator("[name=field_iban]").isHidden());
    await form.locator("[name=Method]").selectOption("Überweisung");
    await shows("Hose supply", hoses, 30000, "R-17");
    // It comes back with a draft.
    await page.reload();
    await page.getByRole("button", { name: "Resume entry" }).click();
    await shows("Hose supply", hoses, 30000, "R-17");
    await save();
    let stored = await paid(ledger, first);
    assert.deepEqual([stored.Method, stored.Contact, stored.Fields.iban, stored.Amount], ["Überweisung", known.Target, hoses, 30000]);

    // The rest goes to the same account; the invoice with another one is told apart.
    await pay(ledger, first);
    await check.getByText("Same IBAN as in the last payment on 0" + (1 + n) + "/03/" + y + ".").waitFor();
    await form.locator("[name=field_bill]").selectOption(changed.Target);
    await shows("Hose supply", moved, 9000, "R-18");
    await check.getByText("The IBAN differs from the last payment").waitFor();
    assert.deepEqual((await check.locator("dd").allInnerTexts()).map(plain), [grouped(hoses), grouped(moved)]);
    await audit("the changed account");
    // An account typed for one invoice never stays for another payee.
    await type("field_iban", pumps);
    await form.locator("[name=field_bill]").selectOption(nobody.Target);
    await box.getByText("For a code to scan, choose the recipient as the contact or enter the invoice issuer.").waitFor();
    assert.equal(await form.locator("[name=field_iban]").inputValue(), "");
    // Nor does the account an invoice names go with a payee other than its own.
    await form.locator("details.record-extra > summary").click();
    await form.locator("[name=field_bill]").selectOption(changed.Target);
    await shows("Hose supply", moved, 9000, "R-18");
    await form.locator("[name=Contact]").selectOption(maker.Target);
    await shows("Tent makers", tents, 9000, "R-18");
    await check.getByText(/^Same IBAN as in the last payment/).waitFor();
    await form.locator("[name=Contact]").selectOption(known.Target);
    await shows("Hose supply", moved, 9000, "R-18");
    await form.locator("[name=Contact]").selectOption("");
    await form.locator("[name=field_bill]").selectOption(nobody.Target);
    // A contact chosen here brings its own account; without it there is none again.
    await form.locator("[name=Contact]").selectOption(known.Target);
    await shows("Hose supply", hoses, 2000, "S-1");
    await form.locator("[name=Contact]").selectOption("");
    assert.equal(await form.locator("[name=field_iban]").inputValue(), "");
    await type("field_issuer", "Rope maker " + tag);
    await box.getByText("For a code to scan, enter the IBAN from the invoice.").waitFor();
    await type("field_iban", pumps);
    await shows("Rope maker", pumps, 2000, "S-1");
    await leave();

    // Nobody has noted this account yet: it is typed once from the invoice, as
    // it stands there. A wrong one is refused, and the invoice's text stands in
    // for a missing number.
    await pay(ledger, bare);
    // Chosen at the end of the form, the transfer brings what it needs into view.
    await form.locator("[name=Method]").selectOption("Überweisung");
    await page.waitForFunction(() => {
      const shown = document.querySelector(".pay-code").getBoundingClientRect(), view = document.querySelector("#record .form-body").getBoundingClientRect();
      return shown.height > 0 && shown.top >= view.top - 1;
    });
    await type("field_iban", "AT021234500000000016");
    await box.getByText("The IBAN is not complete yet or has a typing error.").waitFor();
    await form.locator("button:not([type=button]):not([data-next])").click();
    await dialog.locator(".entry-error").getByText("This IBAN is not valid. Check its characters.").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("name")), "field_iban");
    await type("field_iban", "IBAN: at02 1234 5000 0000 0061");
    assert.equal(await form.locator("[name=field_iban]").inputValue(), grouped(pumps));
    await shows("Pump works", pumps, 7000, "Pump " + tag);
    await save();
    assert.equal((await paid(ledger, bare)).Fields.iban, pumps);
    // An invoice recorded without a contact keeps its own account with whom is
    // chosen here, and one that is not the contact's is told apart, too.
    await pay(ledger, next);
    await form.locator("[name=field_bill]").selectOption(loner.Target);
    assert.equal(await form.locator("[name=field_iban]").inputValue(), grouped(moved));
    await form.locator("details.record-extra > summary").click();
    await form.locator("[name=Contact]").selectOption(roofer.Target);
    await shows("Roof builders", moved, 6000, "L-1");
    await check.getByText("The IBAN differs from the contact's").waitFor();
    assert.deepEqual([(await check.locator("dt").allInnerTexts()).map(plain), (await check.locator("dd").allInnerTexts()).map(plain)], [["Contact", "This invoice"], [grouped(tents), grouped(moved)]]);
    await audit("an account that is not the contact's");
    await type("field_iban", tents);
    await check.getByText("No earlier payment to compare the IBAN with.").waitFor();
    await form.locator("[name=Contact]").selectOption(known.Target);
    await shows("Hose supply", moved, 6000, "L-1");
    await check.getByText("The IBAN differs from the last payment").waitFor();
    // So is the account typed for a contact that is only added here.
    await form.locator("[name=Contact]").selectOption("");
    await form.getByRole("button", { name: "Add a new contact" }).click();
    await type("newContactName", "Roof repairs " + tag);
    await type("newContactIban", pumps);
    await check.getByText("The IBAN differs from the contact's").waitFor();
    assert.deepEqual((await check.locator("dd").allInnerTexts()).map(plain), [grouped(pumps), grouped(moved)]);
    await leave();
    // The next invoice of the same supplier takes the account paid last.
    await pay(ledger, next);
    await shows("Pump works", pumps, 3000, "P-2");
    assert.equal(await form.locator("[name=Method]").inputValue(), "Überweisung");
    await check.getByText(/^Same IBAN as in the last payment/).waitFor();
    // What was filled in is no change, the day of the last booking included: Escape closes unasked.
    await page.keyboard.press("Escape");
    await form.waitFor({ state: "detached" });
    // Filled in by an answer that comes later, it is in the draft as well. The
    // page starts anew, without the method of the booking before. An address that
    // comes while it still looks for a shared receipt would not be taken.
    await page.reload();
    await started();
    await pay(ledger, changed);
    await shows("Hose supply", moved, 9000, "R-18");
    await form.locator("[name=field_bill]").selectOption(next.Target);
    await shows("Pump works", pumps, 3000, "P-2");
    await page.reload();
    await page.getByRole("button", { name: "Resume entry" }).click();
    await shows("Pump works", pumps, 3000, "P-2");
    await leave();
    // What was typed or taken out by hand is not filled in again by an answer
    // that comes later, whether the invoice names an account or not.
    for (const one of [changed, next]) {
      let answer;
      const held = new Promise((go) => (answer = go));
      await page.route("**/api/contacts/last-transfer*", async (route) => {
        await held;
        await route.continue();
      });
      await pay(ledger, one);
      await form.locator("[name=Method]").selectOption("Überweisung");
      await type("field_iban", tents);
      await type("field_iban", "");
      const arrived = page.waitForResponse("**/api/contacts/last-transfer*");
      answer();
      await (await arrived).finished();
      await page.evaluate(() => new Promise((done) => setTimeout(done, 100)));
      await page.unroute("**/api/contacts/last-transfer*");
      assert.equal(await form.locator("[name=field_iban]").inputValue(), "");
      await box.getByText("For a code to scan, enter the IBAN from the invoice.").waitFor();
      await leave();
    }
    // The last payment cannot always be asked for, which says so and stops
    // nothing. The contact's own account is compared all the same.
    await page.route("**/api/contacts/last-transfer*", (route) => route.abort());
    await pay(ledger, changed);
    await check.getByText("The IBAN differs from the contact's").waitFor();
    await shows("Hose supply", moved, 9000, "R-18");
    await form.locator("[name=field_bill]").selectOption(first.Target);
    await check.getByText("The last payment could not be looked up. Compare the IBAN with an earlier invoice.").waitFor();
    await shows("Hose supply", hoses, 18000, "R-17");
    await page.unroute("**/api/contacts/last-transfer*");
    await leave();

    // An event's form has no contact field: the invoice names the payee.
    await pay(fair, tent);
    assert.equal(await form.locator("[name=Contact]").count(), 0);
    await shows("Hose supply", hoses, 5000, "T-1");
    await save();
    stored = await paid(fair, tent);
    assert.deepEqual([stored.Contact, stored.Fields.iban], [known.Target, hoses]);

    const correct = async (id) => {
      await page.locator('[data-booking-detail="' + id + '"]').click();
      // A phone keeps the button in the details, a computer in the line of the list.
      if (!phone) await page.keyboard.press("Escape");
      await (phone ? dialog : page.locator("article")).locator('[data-edit="' + id + '"]').click();
      await form.waitFor();
    };
    // The account stays with a corrected payment, which shows no code, and its details name it.
    const payment = (await entries(ledger)).find((r) => r.Data.Fields?.bill === first.Target && r.Kind === "expense");
    await open(ledger, "Journal");
    await page.locator('[data-booking-detail="' + payment.ID + '"]').click();
    assert.match(plain(await dialog.locator(".booking-facts").first().innerText()), new RegExp("IBAN " + grouped(hoses)));
    await page.keyboard.press("Escape");
    await correct(payment.ID);
    assert.deepEqual([await box.count(), await form.locator("[name=field_iban]").inputValue()], [0, grouped(hoses)]);
    // Corrected to another invoice or payee it takes that one's account, and
    // with the saved ones chosen again the saved one.
    const account = (iban) => page.waitForFunction((shown) => document.querySelector("#record [name=field_iban]").value === shown, grouped(iban));
    await form.locator("[name=field_bill]").selectOption(changed.Target);
    await account(moved);
    await form.locator("[name=field_bill]").selectOption(first.Target);
    await account(hoses);
    await form.locator("details.record-extra").evaluate((extra) => (extra.open = true));
    await form.locator("[name=Contact]").selectOption(unknown.Target);
    await account(pumps);
    await form.locator("[name=Contact]").selectOption("");
    await account("");
    await form.locator("[name=Contact]").selectOption(known.Target);
    await account(hoses);
    await form.locator("[name=Label]").fill("Hoses, first part " + tag);
    await form.locator("[name=Note]").fill("Wording made clearer");
    await save();
    stored = (await entries(ledger)).find((r) => r.ID === payment.ID).Data;
    assert.deepEqual([stored.Label, stored.Fields.iban, stored.Fields.bill], ["Hoses, first part " + tag, hoses, first.Target]);
    // In an event the payee goes with the invoice, and the account with both.
    const wrong = (await entries(fair)).find((r) => r.Data.Fields?.bill === tent.Target && r.Kind === "expense");
    await open(fair, "Zahlungen");
    await correct(wrong.ID);
    await form.locator("[name=field_bill]").selectOption(poles.Target);
    await account(pumps);
    await form.locator("[name=Note]").fill("Paid the other invoice");
    await save();
    stored = (await entries(fair)).find((r) => r.ID === wrong.ID).Data;
    assert.deepEqual([stored.Contact, stored.Fields.bill, stored.Fields.iban], [unknown.Target, poles.Target, pumps]);
    await open(ledger, "Journal");
    // One saved without an account asks for none, until it pays another invoice.
    await correct(early.Target);
    const asked = form.locator("[name=field_iban]");
    assert.ok(await asked.isHidden());
    await form.locator("[name=field_bill]").selectOption(changed.Target);
    await account(moved);
    assert.ok(await asked.isVisible());
    await form.locator("[name=field_bill]").selectOption(couplings.Target);
    await asked.waitFor({ state: "hidden" });
    await form.locator("[name=field_bill]").selectOption(changed.Target);
    await form.locator("[name=Note]").fill("Paid the nozzles");
    await save();
    stored = (await entries(ledger)).find((r) => r.ID === early.Target).Data;
    assert.deepEqual([stored.Contact, stored.Fields.bill, stored.Fields.iban], [known.Target, changed.Target, moved]);
    // The payee of one saved without a contact is the contact it gets.
    await correct(loose.Target);
    await form.locator("details.record-extra").evaluate((extra) => (extra.open = true));
    await form.locator("[name=Contact]").selectOption(maker.Target);
    await form.locator("[name=Note]").fill("The payee is in the contacts");
    await save();
    stored = (await entries(ledger)).find((r) => r.ID === loose.Target).Data;
    assert.deepEqual([stored.Contact, stored.Fields.iban], [maker.Target, pumps]);
    // Copied as a new booking it neither pays the invoice nor names the account.
    await page.locator('[data-booking-detail="' + payment.ID + '"]').click();
    await dialog.getByRole("button", { name: "Use as new booking" }).click();
    await form.waitFor();
    assert.deepEqual([await form.locator("[name=field_bill]").inputValue(), await box.isHidden(), await form.locator("[name=field_iban]").isHidden()], ["", true, true]);
    await leave();

    // A new supplier is entered with an invoice, the account included, in one save.
    await open(ledger, "Journal");
    await recordBooking(page);
    await dialog.locator("[name=type]").selectOption("bill");
    await form.locator("[name=Label]").fill("Ladder " + tag);
    await form.locator("[name=Date]").fill(day("04-01"));
    await form.locator("[name=amount]").fill("120");
    await form.getByRole("button", { name: "Add a new contact" }).click();
    await form.locator("[name=newContactName]").fill("Ladder makers " + tag);
    await type("newContactIban", "AT99 0000");
    await form.locator("button:not([type=button]):not([data-next])").click();
    await dialog.locator(".entry-error").getByText("This IBAN is not valid. Check its characters.").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("name")), "newContactIban");
    await type("newContactIban", moved);
    await save();
    const ladders = (await entries(ledger)).find((r) => r.Kind === "contact" && r.Data.Label === "Ladder makers " + tag);
    assert.equal(ladders.Data.Fields.iban, moved);
    // Entered with a payment, the new payee's account is the one paid to; a
    // wrong number is told where it was typed.
    await pay(ledger, nobody);
    await form.locator("details.record-extra > summary").click();
    await form.getByRole("button", { name: "Add a new contact" }).click();
    await form.locator("[name=newContactName]").fill("Rope maker " + tag);
    await type("newContactIban", "AT99 0000");
    await form.locator("button:not([type=button]):not([data-next])").click();
    await dialog.locator(".entry-error").getByText("This IBAN is not valid. Check its characters.").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("name")), "newContactIban");
    await type("newContactIban", pumps);
    await shows("Rope maker", pumps, 2000, "S-1");
    await save();
    stored = await paid(ledger, nobody);
    assert.deepEqual([stored.Method, stored.Fields.iban], ["Überweisung", pumps]);
    // The contact shows it in groups of four and keeps it plain.
    await open(ledger, "Kontakte");
    await page.locator('[data-contact="' + ladders.ID + '"]').click();
    await page.locator('[data-edit="' + ladders.ID + '"]').click();
    await form.waitFor();
    assert.equal(await form.locator("[name=field_iban]").inputValue(), grouped(moved));
    await audit("the contact");
    await type("field_town", "Synthetic town");
    await form.locator("[name=Note]").fill("Town added");
    await save();
    const kept = (await entries(ledger)).find((r) => r.ID === ladders.ID).Data.Fields;
    assert.deepEqual([kept.iban, kept.town], [moved, "Synthetic town"]);

    // A Read account gets no account number, and may not ask for one.
    const reader = "pay-reader-" + tag, secret = "read " + randomUUID();
    await createUser(admin, { Name: reader, Password: secret, Role: "Read", Event: ledger.ID });
    const reading = await onlineClient(basic(reader, secret));
    const seen = JSON.stringify((await reading("online?event=" + ledger.ID, {})).entries);
    assert.ok(seen.includes("Hoses " + tag) && ![hoses, moved, pumps, tents].some((iban) => seen.includes(iban)), "A Read account received an IBAN.");
    await reading("contacts/last-transfer?contact=" + known.Target, undefined, 403);
    assert.deepEqual(errors, []);
    await context.close();
  }));
} finally {
  await browser.close();
}
console.log("PASS: invoices are paid by code, to the account named or paid before, and a changed account is told");
