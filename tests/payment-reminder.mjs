// An open sponsorship invoice past its due day shows on its workspace's
// overview with the way to its payment reminder. The reminder is a numbered
// original in a series of its own: it names the invoice by number and date,
// what came in since, the amount still open and a new due date, and leaves
// the invoice in force. A reminded invoice waits 30 days before it shows
// again. The list fits a phone; a Read account is not shown it. Every
// booking here is invented.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { admin, createUser, onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
// A fiscal year long past, so that its invoices are overdue today, and of
// this run's own, so that the run passes again on the same stack.
const [Y] = await unusedYears(call, 1900, 1980);
const year = await call("years", { Name: "Reminder practice " + Y, Starts: Y + "-01-01", Ends: Y + "-12-31" });
// A new year takes over the account mode of the one before; this one keeps no accounts.
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General);
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": ledger.ID });
const fair = await call("events", { Year: year.ID, Name: "Reminder fair " + tag, Starts: Y + "-06-01", Ends: Y + "-06-01" });
const path = "online?event=" + fair.ID;
const op = (Kind, Data, Target = randomUUID()) => ({ ID: randomUUID(), Kind, Target, Base: 0, Data: { Date: Y + "-02-15", ...Data } });
const organization = op("organization", {
  Label: "Synthetic fire brigade",
  Address: "Practice lane 1\n1111 Practice town",
  Fields: { holder: "Synthetic fire brigade", bank: "Practice bank", IBAN: "AT611904300234573201", place: "Practice town", legal: "Synthetic tax note" },
}, "organization");
const sponsor = op("contact", { Label: "Synthetic sponsor " + tag, Address: "Sample road 3\n1111 Sample town" });
const patron = op("contact", { Label: "Synthetic patron " + tag, Address: "Sample road 5\n1111 Sample town" });
const wallet = op("wallet", { Label: "Practice purse" });
// What an invoice may name: a service period and an agreed due date.
const invoiceFields = { service: "Banner at the fair", due: Y + "-03-15" };
const claim = op("sponsorship", { Label: "Practice banner", Amount: 10000, Contact: sponsor.Target, Fields: { ...invoiceFields, paymentRef: "Practice reference A" } });
const part = op("payment", { Label: "Part payment", Amount: 4000, Method: "Bar", Reference: claim.Target, Wallet: wallet.Target, Date: Y + "-03-20" });
const settled = op("sponsorship", { Label: "Settled banner", Amount: 3000, Contact: patron.Target, Fields: invoiceFields });
const settledPay = op("payment", { Label: "Payment", Amount: 3000, Method: "Bar", Reference: settled.Target, Wallet: wallet.Target, Date: Y + "-03-20" });
const second = op("sponsorship", { Label: "Second banner", Amount: 2500, Contact: patron.Target, Fields: { service: invoiceFields.service } });
const early = op("sponsorship", { Label: "Early banner", Amount: 1500, Contact: patron.Target, Fields: invoiceFields });
await call(path, { Ops: [organization, sponsor, patron, wallet, claim, part, settled, settledPay, second, early] });
// The invoices, issued on 1 March of that year like any original.
const invoiced = {};
for (const subject of [claim, settled, second, early]) {
  const number = (await call(path, {})).nextNumber;
  await call(path, {
    Ops: [{
      ID: randomUUID(), Kind: "original", Target: "original:" + subject.Target, Base: 0,
      Data: {
        Label: "Issue original", Date: Y + "-03-01", Number: number, Reference: subject.Target, Fields: {},
        Note: JSON.stringify({ profile: "invoice_transfer_a4", language: "de", date: Y + "-03-01" }),
      },
    }],
  });
  invoiced[subject.Target] = number;
}
const reminderOp = (round, day, number) => ({
  ID: randomUUID(), Kind: "original", Target: "original:" + second.Target + ":reminder" + (round ? ":" + round : ""), Base: 0,
  Data: {
    Label: "Issue original", Date: day, Number: number, Reference: second.Target, Fields: { series: "reminder", ...(round ? { round: String(round) } : {}) },
    Note: JSON.stringify({ profile: "payment_reminder_a4", language: "de", date: day }),
  },
});
const longAgo = new Date(Date.now() - 40 * 86400000).toISOString().slice(0, 10);
// The claim's reference changes after its invoice: the reminder repeats the
// reference the invoice printed.
await call(path, { Ops: [{ ...claim, ID: randomUUID(), Base: 1, Data: { ...claim.Data, Fields: { ...claim.Data.Fields, paymentRef: "Practice reference B" }, Note: "Reference changed after the invoice" } }] });

const reader = "reminder-reader-" + randomUUID().slice(0, 8), readerPassword = randomUUID();
await createUser(admin, { Name: reader, Password: readerPassword, Role: "Read", Event: fair.ID });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
async function open(options, user = "leitung", password = testPassword(), now = "") {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  if (now) await page.clock.setFixedTime(now);
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  // The event's own overview, as the workspace switch opens it.
  await page.goto(origin + "/#Veranstaltungen/" + year.ID + "/" + fair.ID);
  await page.locator("#login [name=user]").fill(user);
  await page.locator("#login [name=pass]").fill(password);
  await page.locator("#login button:not([type=button])").click();
  await page.locator(".kpi").first().waitFor();
  return { context, page };
}
const audit = async (page, where) => {
  const report = await new AxeBuilder({ page }).include(".overdue").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), [], where);
};

try {
  // On the day after the agreed due day, 15 days after the invoice, the list
  // names it and its reminder can be issued. The invoice that names no due
  // day waits its 30 days.
  const soon = await open({ viewport: { width: 1360, height: 900 } }, "leitung", testPassword(), Y + "-03-16T10:00:00Z");
  await soon.page.locator(".overdue-list li").first().waitFor();
  assert.deepEqual((await soon.page.locator(".overdue-list li").allInnerTexts()).map((text) => /Due 15\/03|Open for more/.exec(text)?.[0]), ["Due 15/03", "Due 15/03"]);
  await soon.page.locator(".overdue-list li").filter({ hasText: patron.Data.Label }).getByRole("button", { name: "Payment reminder" }).click();
  const soonActions = soon.page.locator("#doc-actions");
  await soonActions.getByRole("button", { name: "Issue original" }).click();
  await soonActions.getByRole("group", { name: "Issue original" }).getByRole("button", { name: "Yes, issue" }).click();
  await soonActions.getByText(/^Original no\. \d+ was issued on/).waitFor();
  assert.equal((await call(path, {})).entries.find((r) => r.ID === "original:" + early.Target + ":reminder").Data.Date, Y + "-03-16");
  await soon.context.close();
  await call(path, { Ops: [op("payment", { Label: "Payment", Amount: 1500, Method: "Bar", Reference: early.Target, Wallet: wallet.Target, Date: Y + "-03-20" })] });

  // Today: the second invoice was reminded 40 days ago, so it is listed again,
  // and its next reminder is a round of its own beside the first.
  await call(path, { Ops: [reminderOp(0, longAgo, (await call(path, {})).nextNumber)] });
  const desk = await open({ viewport: { width: 1360, height: 900 } });
  const list = desk.page.locator(".overdue-list li");
  await list.first().waitFor();
  // The paid invoice is not listed; the two open ones are, one with the day it
  // was due, the other, which names none, with the time it has been open.
  assert.equal(await list.count(), 2);
  await desk.page.getByRole("heading", { name: "Overdue sponsorship invoices", exact: true }).waitFor();
  const row = list.filter({ hasText: sponsor.Data.Label });
  assert.match(await row.innerText(), new RegExp("Invoice No\\. " + invoiced[claim.Target] + " · 01/03/" + Y + " · Due 15/03/" + Y + "[\\s\\S]*€\\s?60,00"));
  assert.match(await list.filter({ hasText: patron.Data.Label }).innerText(), new RegExp(" · 01/03/" + Y + " · Open for more than 30 days · Reminded "));
  await audit(desk.page, "1360");

  // The list leads to the reminder for that invoice.
  await row.getByRole("button", { name: "Payment reminder" }).click();
  const form = desk.page.locator("#documents");
  await form.waitFor();
  assert.equal(await form.locator('[name="doc"]:checked').inputValue(), "reminder");
  assert.equal(await form.locator('#doc-fields [name="sponsorship"]').inputValue(), claim.Target);
  assert.match(await form.locator("#doc-fields").innerText(), /Still open · €\s60,00/);
  const actions = desk.page.locator("#doc-actions");
  const reminderNumber = (await call(path, {})).nextNumber;
  await actions.getByRole("button", { name: "Issue original" }).click();
  const confirm = actions.getByRole("group", { name: "Issue original" });
  const download = desk.page.waitForEvent("download", { timeout: 20000 });
  await confirm.getByRole("button", { name: "Yes, issue" }).click();
  const file = await download;
  assert.ok(file.suggestedFilename().endsWith("-" + reminderNumber + ".pdf"), file.suggestedFilename());
  assert.ok((await readFile(await file.path())).subarray(0, 5).equals(Buffer.from("%PDF-")));
  await desk.page.locator("#doc-actions").getByText("Original no. " + reminderNumber + " was issued on").waitFor();

  // Stored in its own series, beside the invoice that stays in force.
  const entries = (await call(path, {})).entries;
  const reminder = entries.find((r) => r.ID === "original:" + claim.Target + ":reminder");
  const invoice = entries.find((r) => r.ID === "original:" + claim.Target);
  assert.equal(invoice.Data.Number, invoiced[claim.Target]);
  assert.equal(reminder.Data.Number, reminderNumber);
  assert.equal(reminder.Data.Fields.series, "reminder");
  const note = JSON.parse(reminder.Data.Note);
  assert.equal(note.profile, "payment_reminder_a4");
  assert.deepEqual([note.invoiceNumber, note.invoiceDate, note.receivedCents, note.openCents], [invoiced[claim.Target], Y + "-03-01", 4000, 6000]);
  assert.ok(reminder.Data.Date > "2026-01-01", "The reminder is dated the day it is sent, not by its claim: " + reminder.Data.Date);
  assert.equal(note.due, new Date(Date.parse(reminder.Data.Date + "T00:00:00Z") + 14 * 86400000).toISOString().slice(0, 10));
  // The document's text: its text runs, joined.
  const word = [...strFromU8(unzipSync(Buffer.from(reminder.Data.DOCX, "base64"))["word/document.xml"]).matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)]
    .map((m) => m[1])
    .join("");
  for (const text of ["Zahlungserinnerung", "Rechnung Nr. " + invoiced[claim.Target] + " vom 01. März " + Y, "Bereits bezahlt", "Offener Betrag", "EUR 60,00", "AT611904300234573201", "gegenstandslos", "Verwendungszweck: Practice reference A"])
    assert.ok(word.includes(text), "The reminder lacks: " + text);
  assert.ok(!word.includes("Practice reference B"), "The reminder took the claim's changed reference.");
  // Listed under its own name among the originals.
  await desk.page.locator(".originals tbody tr").filter({ hasText: "Payment reminder" }).filter({ hasText: String(reminderNumber) }).waitFor();

  // Reminded today, the invoice leaves the overview's list for 30 days.
  await desk.page.goto(origin + "/#Veranstaltungen/" + year.ID + "/" + fair.ID);
  await desk.page.locator(".overdue-list li").first().waitFor();
  assert.deepEqual(await desk.page.locator(".overdue-who").allInnerTexts(), [patron.Data.Label]);
  await desk.context.close();

  // On a phone the list fits the screen and its action is reachable.
  const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const item = phone.page.locator(".overdue-list li").first();
  await item.waitFor();
  assert.ok(await phone.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "The overview is wider than the phone.");
  const box = await item.getByRole("button", { name: "Payment reminder" }).boundingBox();
  assert.ok(box && box.x >= 0 && box.x + box.width <= 390 && box.height >= 24, "The reminder action does not fit: " + JSON.stringify(box));
  await audit(phone.page, "390");
  await phone.context.close();

  // A Read account cannot send a reminder and is not shown the list.
  const reading = await open({ viewport: { width: 1360, height: 900 } }, reader, readerPassword);
  assert.equal(await reading.page.locator(".overdue").count(), 0);
  await reading.context.close();

  // The second claim changed from its current revision.
  const reviseSecond = async (Amount, Note) => {
    const now = (await call(path, {})).entries.find((r) => r.ID === second.Target);
    await call(path, { Ops: [{ ...second, ID: randomUUID(), Base: now.Revision, Data: { ...second.Data, Amount, Note } }] });
  };
  // A claim raised since its invoice is listed with the way to correct the
  // invoice: the sponsorship's transfer invoice, also after "Payment
  // received" was chosen on the Documents page.
  await reviseSecond(3500, "Raised after the invoice");
  const fix = await open({ viewport: { width: 1360, height: 900 } });
  const correctLink = () => fix.page.locator(".overdue-list li").filter({ hasText: patron.Data.Label }).getByRole("button", { name: "Correct invoice" });
  await correctLink().click();
  await fix.page.locator("#documents [name=method]").selectOption("cash");
  await fix.page.goto(origin + "/#Veranstaltungen/" + year.ID + "/" + fair.ID);
  await correctLink().click();
  assert.equal(await fix.page.locator("#documents [name=method]").inputValue(), "transfer");
  assert.equal(await fix.page.locator("#documents [name=sponsorship]").inputValue(), second.Target);
  await fix.context.close();
  await reviseSecond(second.Data.Amount, "Back to the invoiced amount");

  // Reminded 40 days ago, the second invoice's reminder now is the next
  // round; the first stays as it was.
  const again = await open({ viewport: { width: 1360, height: 900 } });
  await again.page.locator(".overdue-list li").filter({ hasText: patron.Data.Label }).getByRole("button", { name: "Payment reminder" }).click();
  const againActions = again.page.locator("#doc-actions");
  await againActions.getByRole("button", { name: "Issue original" }).waitFor();
  const roundNumber = (await call(path, {})).nextNumber;
  await againActions.getByRole("button", { name: "Issue original" }).click();
  const againFile = again.page.waitForEvent("download", { timeout: 20000 });
  await againActions.getByRole("group", { name: "Issue original" }).getByRole("button", { name: "Yes, issue" }).click();
  await againFile;
  await againActions.getByText("Original no. " + roundNumber + " was issued on").waitFor();
  const rounds = (await call(path, {})).entries.filter((r) => r.Kind === "original" && r.Data.Reference === second.Target && r.Data.Fields?.series === "reminder");
  assert.deepEqual(rounds.map((r) => [r.ID, r.Data.Fields.round || "", r.Data.Number]).sort(), [
    ["original:" + second.Target + ":reminder", "", rounds.find((r) => !r.Data.Fields.round)?.Data.Number],
    ["original:" + second.Target + ":reminder:2", "2", roundNumber],
  ].sort());
  // Only the latest round is offered a correction; the earlier one is kept as it was.
  const listed = (number) => again.page.locator(".originals tbody tr").filter({ hasText: "Payment reminder" }).filter({ hasText: String(number) });
  await listed(roundNumber).getByRole("button", { name: "Correct", exact: true }).waitFor();
  await listed(rounds.find((r) => !r.Data.Fields.round).Data.Number).waitFor();
  assert.equal(await listed(rounds.find((r) => !r.Data.Fields.round).Data.Number).getByRole("button", { name: "Correct", exact: true }).count(), 0);
  await again.context.close();

  // A round cannot skip the one before it. The requests are dated as round
  // 2 is, which the page dates in its own time zone.
  const sent = rounds.find((r) => r.Data.Fields.round === "2").Data.Date;
  assert.match(await call(path, { Ops: [reminderOp(4, sent, (await call(path, {})).nextNumber)] }, 422), /A reminder round follows the reminder before it/);
  // A claim raised after its invoice gets no reminder: the reminder can only
  // ask for what the invoice asked for, so the invoice is corrected first.
  // The renderer refuses with one message for every reason, so the same
  // round is sent again once the claim agrees with its invoice once more.
  await reviseSecond(3500, "Raised after the invoice");
  await call(path, { Ops: [reminderOp(3, sent, (await call(path, {})).nextNumber)] }, 422);
  await reviseSecond(second.Data.Amount, "Back to the invoiced amount");
  await call(path, { Ops: [reminderOp(3, sent, (await call(path, {})).nextNumber)] });
  assert.ok((await call(path, {})).entries.some((r) => r.ID === "original:" + second.Target + ":reminder:3"));

  assert.deepEqual(errors, []);
  console.log("PASS payment reminder: overdue open invoices on the overview, reminder issued in its own series with invoice, payments, open amount and new due date, invoice kept in force, list on a phone, not shown to a Read account");
} finally {
  await browser.close();
}
