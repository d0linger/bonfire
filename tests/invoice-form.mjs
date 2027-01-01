// An incoming invoice fills in its own form: from the code for its transfer, on
// a photo or in a PDF, and from the text of the PDF. The person compares and
// saves; what was typed stays. Everything is read on the device.
import assert from "node:assert/strict";
import { randomInt, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { jsPDF } from "jspdf";
import { epcPayload, epcPNG } from "../web/epc.js";
import { groupedIBAN } from "../web/iban.js";
import { recordBooking } from "./booking-list.mjs";
import { chromium } from "./english-browser.mjs";
import { admin, onlineClient, unusedYears } from "./local-api.mjs";
import { tillPhoto, tillText } from "./till-receipt.mjs";

const call = await onlineClient(), base = process.env.BONFIRE_URL, tag = randomUUID().slice(0, 6);
// An invoice is never from the future, so the year is one gone by; every run takes the same.
const y = 2015, named = "Invoices " + y, known = (await call("years")).find((e) => e.Name === named);
if (!known) assert.equal((await unusedYears(call, y, y + 1))[0], y);
const year = known || (await call("years", { Name: named, Starts: y + "-01-01", Ends: y + "-12-31" }));
const ledger = (await call("events?year=" + year.ID)).find((e) => e.General), route = "online?event=" + ledger.ID;
const contact = async (Label, Fields = {}) => {
  const Target = randomUUID();
  await call(route, { Ops: [{ ID: randomUUID(), Kind: "contact", Target, Base: 0, Data: { Label, Date: y + "-01-01", Fields } }] });
  return Target;
};
const bill = async (label) => (await call(route, {})).entries.find((r) => r.Kind === "bill" && r.Data.Label === label)?.Data;

// Two invented accounts, others in every run: the company of an earlier one would be known by its own.
const [account, other] = [1, 2].map(() => {
  const number = "19043" + String(randomInt(1e11)).padStart(11, "0");
  return "AT" + String(98n - (BigInt(number + "102900") % 97n)).padStart(2, "0") + number;
});
const grouped = groupedIBAN(account);
const supplier = "Muster Brandschutz Jäger " + tag + " GmbH", written = { iban: account, cents: 48600, reference: "2015-" + tag, name: supplier.toUpperCase().replace("Ä", "AE") };
const code = (values = {}) => epcPayload({ ...written, ...values });
const euros = (cents) => (cents / 100).toFixed(2).replace(".", ",");
/** An invoice as a program writes it. payment: the text of its code. */
function invoice({ number = written.reference, day = "28.12.2015", due = "Zahlbar bis 11.01.2016", net = 40500, iban = grouped, payment = "", name = "invoice.pdf", pages = 1 } = {}) {
  const pdf = new jsPDF().setFontSize(10), line = (caption, value, at) => (pdf.text(caption, 130, at), pdf.text(value, 190, at, { align: "right" }));
  for (let page = 1; page < pages; page++) pdf.text("Leistungsverzeichnis, Seite " + page, 20, 20).addPage();
  pdf.text(supplier, 20, 20);
  line("Rechnungsnummer", number, 40);
  line("Rechnungsdatum", day, 46);
  line("Nettobetrag", euros(net), 80);
  line("20 % USt", euros(net / 5), 86);
  line("Rechnungsbetrag EUR", euros(net * 1.2), 92);
  if (payment) pdf.addImage("data:image/png;base64," + epcPNG(payment), "PNG", 20, 100, 28, 28);
  pdf.text(due + (iban && " auf " + iban), 60, 110);
  return { name, mimeType: "application/pdf", buffer: Buffer.from(pdf.output("arraybuffer")) };
}

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const first = await browser.newContext();
assert.equal((await first.request.post(base + "/api/login", { headers: { Authorization: admin } })).status(), 200);
const storageState = await first.storageState();
async function open(phone = false, where = "Journal") {
  const context = await browser.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1360, height: 900 }, isMobile: phone, hasTouch: phone, storageState });
  const page = await context.newPage(), errors = [], sent = [];
  page.setDefaultTimeout(20000);
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (r) => (r.method() !== "GET" || !/^(?:data|blob):/.test(r.url()) && !r.url().startsWith(base)) && sent.push(r.method() + " " + r.url()));
  await page.goto(base + "/#" + encodeURIComponent(where) + "/" + year.ID + "/" + ledger.ID);
  await page.locator("article h1").waitFor();
  await page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
  const dialog = page.locator("#entry-dialog"), form = dialog.locator("#record"), note = form.locator(".from-invoice"), field = (name) => form.locator("[name=" + name + "]");
  return {
    page, context, dialog, form, note, field, errors, sent,
    type: (kind) => dialog.locator("[name=type]").selectOption(kind),
    record: async (kind = "bill") => {
      await recordBooking(page);
      await dialog.locator("[name=type]").selectOption(kind);
    },
    attach: (...files) => form.locator("[name=file]").setInputFiles(files),
    // A photo is offered to be cut out first; it stays as it is here.
    leave: () => page.locator(".receipt-crop").getByRole("button", { name: "Leave the photo as it is", exact: true }).click(),
    values: async () => Object.fromEntries(await Promise.all(["Label", "Date", "amount", "Contact", "Reference", "field_due", "field_iban"].map(async (name) => [name, await field(name).inputValue()]))),
    says: (text) => note.getByText(text, { exact: true }).waitFor(),
    fits: async (what) => {
      const report = await new AxeBuilder({ page }).include("#entry-dialog").withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((node) => node.target) })), [], what);
      assert.ok(await dialog.evaluate((d) => document.documentElement.scrollWidth <= innerWidth && d.scrollWidth <= d.clientWidth), what + " is wider than the screen");
    },
    close: async () => {
      assert.deepEqual(errors, []);
      await context.close();
    },
  };
}
const both = "Filled in from the payment code and the text of the invoice. Please compare.", byText = "Filled in from the text of the invoice. Please compare.", byCode = "Filled in from the payment code on the invoice. Please compare.";
const empty = (day) => ({ Label: "", Date: day, amount: "", Contact: "", Reference: "", field_due: "", field_iban: "" });

// Its PDF fills in everything the form asks for, and the booking is saved as shown.
async function fromPdf() {
  const issuer = await contact(supplier), at = await open(), { page, field, form, note } = at;
  await at.record();
  const day = await field("Date").inputValue();
  assert.equal(await note.isVisible(), false);
  at.sent.length = 0;
  await at.attach(invoice({ payment: code(), pages: 2 }));
  await at.says(both);
  const read = { Label: "Invoice 2015-" + tag, Date: "2015-12-28", amount: "486,00", Contact: issuer, Reference: "2015-" + tag, field_due: "2016-01-11", field_iban: grouped };
  assert.deepEqual(await at.values(), read);
  assert.equal(await form.locator(".from-code").count(), 0, "said once");
  await at.fits("the filled form");
  // Nothing of it has left the device.
  assert.deepEqual(at.sent, []);
  // Taken out again, it takes along what it had filled in.
  await form.getByRole("button", { name: "Remove the receipt" }).click();
  await note.waitFor({ state: "hidden" });
  assert.deepEqual(await at.values(), empty(day));
  // What was typed stays, also with another invoice, which replaces only what the first one had filled in.
  await field("Label").fill("Extinguishers " + tag);
  await at.attach(invoice({ number: "77/15", day: "1. Dezember 2015", due: "Zahlungsziel 30 Tage", net: 10000, iban: "" }));
  await at.says(byText);
  assert.deepEqual(await at.values(), { ...empty("2015-12-01"), Label: "Extinguishers " + tag, amount: "120,00", Reference: "77/15", field_due: "2015-12-31" });
  await field("field_due").fill("2015-12-15");
  await at.attach(invoice({ payment: code() }));
  await at.says(both);
  assert.deepEqual(await at.values(), { ...read, Label: "Extinguishers " + tag, field_due: "2015-12-15" });
  // The line goes once nothing of it stands any more.
  await form.getByRole("button", { name: "Remove the receipt" }).click();
  await at.attach(invoice({ number: "", day: "", due: "", iban: "", net: 10000 }));
  await at.says(byText);
  await field("amount").fill("119,00");
  await note.waitFor({ state: "hidden" });
  await at.attach(invoice({ payment: code() }));
  await at.says(both);
  assert.equal(await field("amount").inputValue(), "119,00");
  await field("amount").fill("486,00");
  await form.getByRole("button", { name: "Save", exact: true }).click();
  await at.dialog.waitFor({ state: "hidden" });
  const { Date: Day, Amount, Contact, Reference, Fields } = await bill("Extinguishers " + tag);
  assert.deepEqual({ Day, Amount, Contact, Reference, due: Fields.due, iban: Fields.iban }, { Day: "2015-12-28", Amount: 48600, Contact: issuer, Reference: "2015-" + tag, due: "2015-12-15", iban: account });
  // The next one of this company is known by its account, whatever its code calls it.
  await page.locator("article h1").waitFor();
  await at.record();
  await at.attach(invoice({ number: "88/15", payment: code({ name: "MBJ Holding " + tag, reference: "88/15" }) }));
  await at.says(both);
  assert.equal(await field("Contact").inputValue(), issuer);
  await at.close();
}

// Its photo has the code alone. Whom no contact names is offered as a new one.
async function fromPhoto() {
  const at = await open(true), { page, field, form, note } = at, stranger = "Zeltverleih " + tag;
  await at.record();
  const day = await field("Date").inputValue(), photo = (payment, name) => tillPhoto({ code: payment, name });
  await at.attach(await photo(code({ name: stranger, iban: other, reference: "Rechnung Nr. Z-9 vom 1.12.2015", cents: 9950 }), "tent.jpg"));
  await at.leave();
  await at.says(byCode);
  assert.deepEqual(await at.values(), { ...empty(day), Label: "Invoice Z-9", amount: "99,50", Reference: "Z-9", field_iban: groupedIBAN(other) });
  await at.fits("the form on a phone");
  await form.getByRole("button", { name: "Add “" + stranger + "” as a new contact" }).click();
  assert.equal(await field("newContactName").inputValue(), stranger);
  await form.getByRole("button", { name: "Choose from the contacts instead" }).click();
  // Another photo, of an invoice settled at a till: its day is another year's, the amount is taken.
  await at.attach(await photo(tillText({ at: "2020-05-03T17:42:08" }), "till.jpg"));
  await at.leave();
  await form.locator(".from-code").getByText("Amount from the code on the receipt").waitFor();
  assert.equal(await note.isVisible(), false);
  assert.deepEqual(await at.values(), { ...empty(day), amount: "69,30" });
  // A photo without a code says nothing.
  await at.attach(await photo("", "plain.jpg"));
  await at.leave();
  await page.waitForFunction(() => !document.querySelector("#record [name=amount]").value);
  assert.deepEqual(await at.values(), empty(day));
  await at.close();
}

// A code that names another account or amount than the text fills in neither, and the form says why.
async function contradicts() {
  const at = await open(), { note, field } = at;
  await at.record();
  await at.attach(invoice({ number: "99/15", payment: code({ iban: other, cents: 58600, reference: "99/15" }) }));
  await at.says(both);
  await note.getByText("The payment code and the text of the invoice name different accounts.").waitFor();
  await note.getByText("The payment code and the text of the invoice name different amounts.").waitFor();
  assert.deepEqual([await field("amount").inputValue(), await field("field_iban").inputValue(), await field("Reference").inputValue()], ["", "", "99/15"]);
  await at.fits("the warnings");
  // Collected from the organization's own account, it names none to pay to.
  const { entries } = await call(route, {}), profile = entries.find((r) => r.Kind === "organization");
  if (profile?.Data.Fields?.IBAN) {
    await at.attach(invoice({ number: "98/15", iban: profile.Data.Fields.IBAN }));
    await at.says(byText);
    assert.equal(await field("field_iban").inputValue(), "");
  }
  // One that is no PDF, or one with a password, is a receipt like any other.
  await at.attach({ name: "broken.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%broken\n") });
  await note.waitFor({ state: "hidden" });
  assert.equal(await field("Reference").inputValue(), "");
  await at.close();
}

// Chosen before the booking became an invoice, or photographed earlier: it is read then.
async function later() {
  const at = await open(), { field, note } = at;
  await at.record("expense");
  await at.attach(invoice({ number: "55/15", payment: code({ reference: "55/15" }) }));
  await at.page.waitForTimeout(400);
  assert.equal(await field("amount").inputValue(), "", "an expense is no invoice");
  await at.type("bill");
  await at.says(both);
  assert.deepEqual([await field("amount").inputValue(), await field("Reference").inputValue()], ["486,00", "55/15"]);
  // Another type takes along what was filled in, like something typed.
  await at.type("expense");
  assert.deepEqual([await field("Date").inputValue(), await field("amount").inputValue(), await field("Label").inputValue()], ["2015-12-28", "486,00", "Invoice 55/15"]);
  assert.equal(await note.count(), 0);
  await at.type("bill");
  await at.says(both);
  // Back again, another invoice replaces all of it, but nothing typed or chosen, even where it says the same, at once or in the end.
  const issuer = await field("Contact").inputValue();
  assert.ok(issuer);
  await at.form.locator(".contact-cell .picker-search").fill(supplier);
  await field("Label").fill("Invoice 55/15");
  await field("Reference").fill("55");
  await field("Reference").fill("55/15");
  await at.attach(invoice({ number: "56/15", day: "02.12.2015", due: "", net: 10000, iban: "" }));
  await at.says(byText);
  assert.deepEqual(await at.values(), { ...empty("2015-12-02"), Label: "Invoice 55/15", amount: "120,00", Contact: issuer, Reference: "55/15" });
  await at.close();
  // The same with a photo, whose code is no till's.
  const photographed = await open(true);
  await photographed.record();
  await photographed.attach(await tillPhoto({ code: code({ reference: "57/15" }), name: "photo.jpg" }));
  await photographed.leave();
  await photographed.says(byCode);
  await photographed.type("expense");
  await photographed.page.waitForTimeout(700);
  assert.deepEqual([await photographed.field("amount").inputValue(), await photographed.field("Label").inputValue()], ["486,00", "Invoice 57/15"]);
  // Tills print their code since 2016 only: its amount is taken, its day is none of this year.
  await photographed.attach(await tillPhoto({ code: tillText({ at: "2020-05-03T17:42:08" }), name: "till.jpg" }));
  await photographed.leave();
  await photographed.form.locator(".from-code").getByText("Amount from the code on the receipt").waitFor();
  assert.equal(await photographed.field("amount").inputValue(), "69,30");
  await photographed.close();

  const ID = randomUUID(), waits = invoice({ number: "44/15", payment: code({ reference: "44/15" }) });
  await call("waiting-receipts", { ID, Name: "waits.pdf", File: waits.buffer.toString("base64") });
  try {
    await call("waiting-receipts/change", { ID, Note: "Hoses" });
    const then = await open(false, "Übersicht");
    await then.page.locator('.task[data-act="bookReceipts"]').click();
    // Others may wait on this stack: go on to the one of this run.
    for (let n = 0; n < 20 && (await then.field("Label").inputValue()) !== "Hoses"; n++) await then.dialog.getByRole("button", { name: "Later", exact: true }).click();
    await then.type("bill");
    await then.says(both);
    assert.deepEqual([await then.field("amount").inputValue(), await then.field("Reference").inputValue(), await then.field("Label").inputValue()], ["486,00", "44/15", "Hoses"]);
    await then.fits("the invoice beside its form");
    await then.close();
  } finally {
    await call("waiting-receipts/change", { ID, Remove: true });
  }
}

try {
  await fromPdf();
  await Promise.all([fromPhoto(), contradicts(), later()]);
} finally {
  await browser.close();
}
console.log("Verified that an incoming invoice fills in its own form, from its payment code and the text of its PDF.");
