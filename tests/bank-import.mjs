// A bank statement is compared with the cashbook: CAMT.053 or a bank's CSV.
// Its page says which lines are in already and asks where that is not sure; what
// is missing is booked as a transfer, entered as a donation or as the payment of
// an open invoice, or needs no booking for a reason. A later statement does not
// bring a line twice. A transfer between two accounts stands for a line of each;
// a file with statements of several accounts is refused. Once no line is open,
// the cashbook says up to which day it was compared, and where one is open again.
// What a second window decided meanwhile stays. All of it fits a phone.
// Every statement here is invented.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { lineMarks, readStatement } from "../web/bank-statement.js";
import { chromium } from "./english-browser.mjs";
import { admin, createUser, onlineClient, unusedYears } from "./local-api.mjs";
import { openPage } from "./navigation.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
// Two fiscal years of this run's own, so that it passes again on the same stack.
const [A, P] = await unusedYears(call, 3000, 4000, 2).then(([y]) => [y, y + 1]);
const yearOf = (starts, Name) => call("years", { Name, Starts: starts, Ends: starts.slice(0, 4) + "-12-31" });
const op = (Kind, Data) => ({ ID: randomUUID(), Kind, Target: randomUUID(), Base: 0, Data });
const entries = async (ledger) => (await call("online?event=" + ledger.ID, {})).entries;

// A cashbook with accounts, read against its current account.
const accountsYear = await yearOf(A + "-01-01", "Bank practice " + tag);
const accountsLedger = (await call("events?year=" + accountsYear.ID)).find((e) => e.General);
await call("manage", { Action: "accounts", Accounts: true }, 200, { "X-Bonfire-Event": accountsLedger.ID });
const giro = op("account", { Label: "Practice current account", Date: A + "-01-01" });
const cash = op("account", { Label: "Practice cash box", Date: A + "-01-01" });
const savings = op("account", { Label: "Practice savings account", Date: A + "-01-01" });
const premium = op("expense", { Label: "Insurance premium", Date: A + "-03-05", Amount: 4500, Method: "Überweisung", Account: giro.Target });
const fees = op("income", { Label: "Membership fees", Date: A + "-03-10", Amount: 12000, Method: "Überweisung", Account: giro.Target });
const till = op("expense", { Label: "Card reader rent", Date: A + "-03-04", Amount: 2500, Method: "Bar", Account: cash.Target });
// A booking names an account that exists before it.
const move = op("transfer", { Label: "To the savings account", Date: A + "-04-03", Amount: 20000, Account: giro.Target, To: savings.Target });
await call("online?event=" + accountsLedger.ID, { Ops: [giro, cash, savings] });
await call("online?event=" + accountsLedger.ID, { Ops: [premium, fees, till, move] });

const entry = ({ amount, credit, date, ref, party, text, status = "BOOK" }) =>
  "<Ntry><Amt Ccy=\"EUR\">" + amount + "</Amt><CdtDbtInd>" + (credit ? "CRDT" : "DBIT") + "</CdtDbtInd><Sts><Cd>" + status + "</Cd></Sts>" +
  "<BookgDt><Dt>" + date + "</Dt></BookgDt><ValDt><Dt>" + date + "</Dt></ValDt><AcctSvcrRef>" + ref + "</AcctSvcrRef>" +
  "<NtryDtls><TxDtls><RltdPties><" + (credit ? "Dbtr" : "Cdtr") + "><Pty><Nm>" + party + "</Nm></Pty></" + (credit ? "Dbtr" : "Cdtr") + ">" +
  "</RltdPties><RmtInf><Ustrd>" + text + "</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>";
// Statements of invented accounts; a file may hold several.
const stmtOf = (id, list, account) => "<Stmt><Id>" + id + "</Id><Acct><Id>" + account + "</Id></Acct>" + list.map(entry).join("") + "</Stmt>";
const stmt = (id, list, iban) => stmtOf(id, list, "<IBAN>" + iban + "</IBAN>");
// An account without IBAN: a number in a scheme, given by an issuer.
const other = (number, issuer) => "<Othr><Id>" + number + "</Id><SchmeNm><Cd>BBAN</Cd></SchmeNm><Issr>" + issuer + "</Issr></Othr>";
const camtOf = (id, ...statements) =>
  Buffer.from('<?xml version="1.0" encoding="UTF-8"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.08"><BkToCstmrStmt>' +
    "<GrpHdr><MsgId>" + id + "</MsgId><CreDtTm>" + A + "-04-30T18:00:00</CreDtTm></GrpHdr>" + statements.join("") + "</BkToCstmrStmt></Document>");
const giroIBAN = "AT611904300234573201", savingsIBAN = "AT611904300234573202";
const camt = (id, list, iban = giroIBAN) => camtOf(id, stmt(id, list, iban));
const march = camt("SYN-" + tag + "-1", [
  { amount: "45.00", date: A + "-03-05", ref: tag + "-1", party: "Sample insurer", text: "Premium March" },
  { amount: "120.00", credit: true, date: A + "-03-10", ref: tag + "-2", party: "Sample members", text: "Fees March" },
  { amount: "80.00", credit: true, date: A + "-03-12", ref: tag + "-3", party: "Sample family", text: "Donation" },
  { amount: "25.00", date: A + "-03-04", ref: tag + "-4", party: "Sample shop", text: "Card fee" },
  { amount: "7.00", date: A + "-03-20", ref: tag + "-5", party: "Sample bank", text: "Pending", status: "PDNG" },
  { amount: "9.90", date: (A - 1) + "-12-31", ref: tag + "-6", party: "Sample bank", text: "Account fee December" },
]);
// The next statement repeats a day of March and brings one new line.
// Somebody invented who gives twice, as a bank writes names.
const family = "Beispiel" + tag.replace(/\d/g, (digit) => "ghijklmnop"[digit]), giver = (family + " Anna").toUpperCase();
// The bank's CSV of the same days says it in other words, and has no references of its own.
const marchAgain = Buffer.from("Buchungsdatum;Betrag;Buchungstext\r\n" + [["31.12." + (A - 1), "-9,90", "SEPA Entgelt Dezember"], ["04.03." + A, "-25,00", "SAMPLE SHOP Kartenentgelt"],
  ["05.03." + A, "-45,00", "SAMPLE INSURER Praemie"], ["10.03." + A, "120,00", "Sammler Beitraege"], ["12.03." + A, "80,00", "Sample family dankt"]].map((cells) => cells.join(";") + "\r\n").join(""), "latin1");
const april = camt("SYN-" + tag + "-2", [
  { amount: "120.00", credit: true, date: A + "-03-10", ref: tag + "-2", party: "Sample members", text: "Fees March" },
  { amount: "50.00", credit: true, date: A + "-04-02", ref: tag + "-7", party: giver, text: "Donation" },
  { amount: "25.00", credit: true, date: A + "-04-06", ref: tag + "-20", party: giver, text: "Donation" },
]);
// The transfer leaves the current account and reaches the savings account.
const transferOut = camt("SYN-" + tag + "-3", [
  { amount: "200.00", date: A + "-04-03", ref: tag + "-8", party: "Practice savings", text: "To savings" },
]);
const transferIn = camt("SYN-" + tag + "-4", [
  { amount: "200.00", credit: true, date: A + "-04-03", ref: tag + "-9", party: "Practice current", text: "To savings" },
], savingsIBAN);
const twoAccounts = camtOf("SYN-" + tag + "-5",
  stmt("SYN-" + tag + "-5a", [{ amount: "1.00", date: A + "-04-04", ref: tag + "-10", party: "Sample bank", text: "Fee" }], giroIBAN),
  stmt("SYN-" + tag + "-5b", [{ amount: "2.00", date: A + "-04-04", ref: tag + "-11", party: "Sample bank", text: "Fee" }], savingsIBAN));
// One number from two issuers is two accounts; two statements of one account are one.
const twoIssuers = camtOf("SYN-" + tag + "-6",
  stmtOf("SYN-" + tag + "-6a", [{ amount: "1.00", date: A + "-04-05", ref: tag + "-12", party: "Sample bank", text: "Fee" }], other("1234567", "Sample bank A")),
  stmtOf("SYN-" + tag + "-6b", [{ amount: "2.00", date: A + "-04-05", ref: tag + "-13", party: "Sample bank", text: "Fee" }], other("1234567", "Sample bank B")));
const twoDays = camtOf("SYN-" + tag + "-7",
  stmtOf("SYN-" + tag + "-7a", [{ amount: "3.00", date: A + "-04-06", ref: tag + "-14", party: "Sample bank", text: "Fee" }], other("1234567", "Sample bank A")),
  stmtOf("SYN-" + tag + "-7b", [{ amount: "4.00", date: A + "-04-07", ref: tag + "-15", party: "Sample bank", text: "Fee" }], other("1234567", "Sample bank A")));

// Two lines without a reference of the bank's own are two lines.
const unreferenced = camt("SYN-" + tag + "-8", ["6.00", "8.00"].map((amount) => ({ amount, date: A + "-04-08", ref: "NotProvided", party: "Sample bank", text: "Fee" })));
// An entry that does not say its direction cannot be booked, whatever a
// transaction within it says.
const undirected = Buffer.from(String(camt("SYN-" + tag + "-9", [{ amount: "5.00", date: A + "-04-09", ref: tag + "-16", party: "Sample bank", text: "Fee" }]))
  .replace("<CdtDbtInd>DBIT</CdtDbtInd>", "").replace("<TxDtls>", "<TxDtls><CdtDbtInd>DBIT</CdtDbtInd>"));

// A cashbook without accounts reads a CSV in the encoding many banks still write.
const plainYear = await yearOf(P + "-01-01", "Bank practice plain " + tag);
const plainLedger = (await call("events?year=" + plainYear.ID)).find((e) => e.General);
// A new fiscal year takes over the account mode of the one before.
await call("manage", { Action: "accounts", Accounts: false }, 200, { "X-Bonfire-Event": plainLedger.ID });
const printing = op("expense", { Label: "Printing", Date: P + "-05-02", Amount: 3000, Method: "Überweisung" });
await call("online?event=" + plainLedger.ID, { Ops: [printing] });
const latin = (text) => Buffer.from(text, "latin1");
const may = latin("Buchungsdatum;Betrag;Auftraggeber/Empfänger;IBAN;Verwendungszweck\r\n" +
  "02.05." + P + ";-30,00;Druckerei Müller;XX00SYNTHETIC1;Flyer\r\n03.05." + P + ";150,00;Sample sponsor;XX00SYNTHETIC2;Banner\r\n");
// The next export repeats both lines and brings a new one.
const mayAgain = latin("Buchungsdatum;Betrag;Auftraggeber/Empfänger;IBAN;Verwendungszweck\r\n" +
  "02.05." + P + ";-30,00;Druckerei Müller;XX00SYNTHETIC1;Flyer\r\n03.05." + P + ";150,00;Sample sponsor;XX00SYNTHETIC2;Banner\r\n" +
  "06.05." + P + ";20,00;Sample guest;XX00SYNTHETIC3;Entry\r\n");
// Columns named otherwise, one of them another currency.
const unnamed = latin("A;B;C;D\r\n04.05." + P + ";12,00;Sample stall;CHF\r\n");
// Two columns that may both be the amount.
const unclear = latin("A;B;C\r\n04.05." + P + ";Sample stall;12,00;\r\n05.05." + P + ";Sample shop;;7,00\r\n");
// Beside the cashbook an event of the year, with an expense and an open claim; an invoice waits in the cashbook.
const feast = await call("events", { Name: "Practice feast " + tag, Year: plainYear.ID, Starts: P + "-06-01", Ends: P + "-06-02" });
const drinks = op("expense", { Label: "Drinks", Date: P + "-06-04", Amount: 48730, Method: "Überweisung", Fields: { issuer: "Sample drinks" } });
const banner = op("sponsorship", { Label: "Banner at the feast", Date: P + "-06-01", Amount: 30010, Fields: { paymentRef: "Banner 2217" } });
const hoses = op("bill", { Label: "Hoses", Date: P + "-06-01", Amount: 26050, Fields: { issuer: "Sample hoses", due: P + "-06-20", receipt: "RE 5512" } });
await call("online?event=" + feast.ID, { Ops: [drinks, banner] });
await call("online?event=" + plainLedger.ID, { Ops: [hoses] });
const june = latin("Buchungsdatum;Betrag;Auftraggeber/Empfänger;IBAN;Verwendungszweck\r\n" +
  "04.06." + P + ";-487,30;Sample drinks;XX00SYNTHETIC4;Feast\r\n12.06." + P + ";-260,50;Sample hoses;XX00SYNTHETIC5;RE 5512\r\n" +
  "13.06." + P + ";300,10;Sample sponsor;XX00SYNTHETIC6;Banner 2217\r\n14.06." + P + ";500,00;;;Bareinzahlung\r\n" +
  "15.06." + P + ";-33,10;Sample shop;XX00SYNTHETIC7;Paper\r\n16.06." + P + ";-44,20;Sample shop;XX00SYNTHETIC7;Ink\r\n");
const reader = "statement-reader-" + tag, password = randomUUID();
await createUser(admin, { Name: reader, Password: password, Role: "Read", Event: plainLedger.ID });

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
const settled = (page) => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
async function open(options, year, ledger, { name = "leitung", pass = testPassword(), at = "Journal" } = {}) {
  const context = await browser.newContext(options), page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + "/#" + at + "/" + year.ID + "/" + ledger.ID);
  await page.locator("#login [name=user]").fill(name);
  await page.locator("#login [name=pass]").fill(pass);
  await page.locator("#login button:not([type=button])").click();
  await page.locator("article h1").waitFor();
  return { context, page };
}
const bar = (page) => page.locator(".bank-bar");
// Chooses a file on the page's start, and the account where the cashbook keeps some.
async function read(page, name, buffer, account) {
  const other = page.getByRole("button", { name: "Another file", exact: true });
  await other.or(page.locator("#bank-file")).first().waitFor();
  if (await other.isVisible()) await other.click();
  const form = page.locator("#bank-file");
  if (account) await form.locator("[name=account]").selectOption(account);
  await form.locator("[name=file]").setInputFiles({ name, mimeType: "application/octet-stream", buffer });
  await form.getByRole("button", { name: "Compare", exact: true }).click();
  await settled(page);
}
const group = (page, name) => page.locator('[data-group="' + name + '"]');
// Whom the lines of a list are with.
const lines = async (page, name) => {
  const list = group(page, name);
  return (await list.count()) ? list.locator("li .bank-said > strong, li > .ui-icon + .bank-said").evaluateAll((all) => all.map((each) => each.firstChild.textContent)) : [];
};
const row = (page, name, who) => group(page, name).locator("li", { hasText: who });
const press = async (page, name, who, button) => {
  await row(page, name, who).getByRole("button", { name: button, exact: true }).click();
  await settled(page);
};
const audit = async (page, where, part = "article") => {
  const report = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).include(part).analyze();
  assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), [], where);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), where + " is wider than the page.");
};
const kept = (ledger) => call("bank-lines?event=" + ledger.ID);
const sha256 = (file) => createHash("sha256").update(file).digest("hex");
/** What another window with the same file decides of one of its lines. */
async function elsewhere(ledger, file, text, Reason, Was = "") {
  const { lines } = readStatement(new Uint8Array(file), "statement.csv"), at = lines.findIndex((line) => line.text === text), [Mark] = (await lineMarks(lines))[at], { date: Day, cents: Amount } = lines[at];
  await call("bank-lines", { Event: ledger.ID, Account: "", File: sha256(file), Since: Day, Until: Day, Settled: [{ Mark, Event: "", Entry: "", Reason, Day, Amount, Was }], Bookings: [], Marks: [] });
}
const settledMeanwhile = "One of these lines was booked or settled meanwhile. Check the lines again.";
// What is open over a page: the dialog, the form of a booking, and what one of its fields holds.
function over(page) {
  const dialog = page.locator("dialog[open]"), form = dialog.locator("#record");
  return { dialog, form, value: (name) => form.locator("[name=" + name + "]").inputValue() };
}

try {
  const desk = await open({ viewport: { width: 1360, height: 900 } }, accountsYear, accountsLedger);
  let page = desk.page, { dialog, form, value } = over(page);
  // The cashbook leads to it. What reads a statement comes with the page; where it does not arrive, the page says so and tries again.
  await page.getByText("Not compared with the bank yet.").waitFor();
  await page.route("**/bank-compare.js", (route) => route.abort());
  await page.getByRole("button", { name: "Compare bank statement", exact: true }).click();
  await page.getByText(/^This part of BONFIRE could not be loaded\./).waitFor();
  await page.unroute("**/bank-compare.js");
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await page.locator("#bank-file").waitFor();
  assert.equal(await page.locator("nav [aria-current=page]").innerText(), "Cashbook");
  await audit(page, "1360 start");

  // With accounts the statement is read against the one it belongs to. The premium and the fees are in. The rent of the amount of the card fee
  // was paid in cash, the pending line is none, and the line of the year before belongs to that year.
  await read(page, "statement-march.xml", march, giro.Target);
  assert.deepEqual(await Promise.all(["asked", "missing", "in", "outside"].map((name) => lines(page, name))), [["Sample insurer", "Sample members"], ["Sample family", "Sample shop"], [], ["Sample bank"]]);
  assert.match(await page.locator(".page-head p").innerText(), /^statement-march\.xml · Practice current account · 31 December \d+ to 12 March \d+ · 5 lines$/);
  await audit(page, "1360 lists");
  // Common amounts are asked about. What is answered is gone from the list, and the focus is on the next question.
  await press(page, "asked", "Sample insurer", "Yes, this one");
  assert.deepEqual([await lines(page, "asked"), await lines(page, "in")], [["Sample members"], ["Sample insurer"]]);
  assert.ok(await row(page, "asked", "Sample members").getByRole("button", { name: "Yes, this one" }).evaluate((b) => b === document.activeElement));
  await press(page, "asked", "Sample members", "No");
  assert.deepEqual(await lines(page, "missing"), ["Sample members", "Sample family", "Sample shop"]);
  // Answered wrongly: its booking is found by hand.
  await row(page, "missing", "Sample members").getByRole("button", { name: "Is in already", exact: true }).click();
  await audit(page, "1360 choice", "dialog[open]");
  await dialog.getByRole("button", { name: /Membership fees/ }).click();
  await settled(page);
  assert.equal(await dialog.count(), 0);
  assert.deepEqual(await lines(page, "in"), ["Sample insurer", "Sample members"]);
  // A reason instead, which can be taken back.
  await row(page, "missing", "Sample shop").getByRole("button", { name: "Is in already", exact: true }).click();
  await dialog.getByText("No booking has this amount.").waitFor();
  await dialog.getByRole("button", { name: "In several bookings, or in one with another amount" }).click();
  await settled(page);
  await group(page, "none").locator("summary").click();
  await press(page, "none", "Sample shop", "Take back");
  await row(page, "missing", "Sample shop").getByRole("button", { name: "Is in already", exact: true }).click();
  await dialog.getByRole("button", { name: "For another reason" }).click();
  await settled(page);
  assert.equal((await kept(accountsLedger)).Statements.length, 0, "The statement counts as compared with a line open.");
  await press(page, "missing", "Sample family", "Book");
  await page.getByText("Every line of this statement is settled.").waitFor();
  assert.match(await group(page, "in").innerText(), /Donation/);

  // Stored: the new booking, one like any other, paid through the bank on the chosen account, and what each line stands for, but not the file.
  const stored = await entries(accountsLedger), digest = sha256(march);
  const donation = stored.find((r) => r.Data.Amount === 8000);
  assert.deepEqual([donation.Kind, donation.Data.Label, donation.Data.Method, donation.Data.Account, donation.Data.Date, donation.Data.Note, donation.Data.Fields],
    ["income", "Donation", "Überweisung", giro.Target, A + "-03-12", "Booked from the bank statement", { payer: "Sample family" }]);
  assert.ok(!stored.some((r) => r.Kind === "import-source"), "The statement was stored.");
  const first = await kept(accountsLedger), lineOf = ({ Account, Day, Amount }) => [Account === giro.Target ? "giro" : "savings", Day.slice(5), Amount].join(" "), standFor = ({ Lines }) => Object.fromEntries(Lines.map((l) => [lineOf(l), l.Entry || l.Reason]));
  assert.deepEqual(standFor(first), { "giro 03-05 -4500": premium.Target, "giro 03-10 12000": fees.Target, "giro 03-12 8000": donation.ID, "giro 03-04 -2500": "other" });
  assert.deepEqual(first.Statements.map((st) => [st.Account, st.File, st.Since, st.Until, st.Lines, st.Open]), [[giro.Target, digest, A + "-03-04", A + "-03-12", 4, 0]]);
  // The cashbook says so for the account, and the page's start lists the statement.
  await page.getByRole("button", { name: "To the cashbook", exact: true }).click();
  await bar(page).waitFor();
  assert.match((await bar(page).innerText()).replace(/\s+/g, " "), new RegExp("^Practice current account compared up to 12 March " + A + " Not compared: 1 January to 3 March " + A));
  await bar(page).getByRole("button").click();
  await page.getByText("Every line of this statement is settled.").waitFor();
  await page.getByRole("button", { name: "Another file", exact: true }).click();
  await page.getByText("4 lines").waitFor();

  // The same days from the bank's CSV, which words them otherwise: nothing is booked twice, and no line is recorded once more.
  await read(page, "umsaetze-march.csv", marchAgain, giro.Target);
  await page.getByText("Every line of this statement is settled.").waitFor();
  assert.deepEqual(await Promise.all(["asked", "missing", "outside"].map((name) => lines(page, name))), [[], [], ["SEPA Entgelt Dezember"]]);
  assert.match((await group(page, "in").innerText()).replace(/\s+/g, " "), /SAMPLE INSURER Praemie.*Insurance premium.*Sammler Beitraege.*Membership fees.*Sample family dankt.*Donation/);
  const both = await kept(accountsLedger);
  assert.deepEqual([both.Lines, both.Statements.map((st) => [st.File, st.Lines, st.Open])], [first.Lines, [sha256(marchAgain), digest].sort().map((file) => [file, 4, 0])]);
  // Taken back in one, a line is open in both. So is one whose booking is corrected, here from the page itself, until it is settled again.
  await press(page, "in", "Sammler Beitraege", "Not this one");
  assert.deepEqual([await lines(page, "missing"), (await kept(accountsLedger)).Statements.map((st) => st.Open)], [["Sammler Beitraege"], [1, 1]]);
  await row(page, "missing", "Sammler Beitraege").getByRole("button", { name: "Is in already", exact: true }).click();
  await dialog.getByRole("button", { name: /Membership fees/ }).click();
  await page.getByText("Every line of this statement is settled.").waitFor();
  assert.deepEqual((await kept(accountsLedger)).Statements.map((st) => st.Open), [0, 0]);
  for (const [amount, state] of [["46,00", "missing"], ["45,00", "asked"]]) {
    await page.locator("article").getByRole("button", { name: "Insurance premium", exact: true }).click();
    await dialog.getByRole("button", { name: "Edit", exact: true }).click();
    await form.locator("[name=amount]").fill(amount);
    await form.locator("[name=Note]").fill("Misread");
    await form.locator("button:not([type=button])").click();
    await row(page, state, "SAMPLE INSURER Praemie").waitFor();
    await settled(page);
    assert.deepEqual((await kept(accountsLedger)).Statements.map((st) => st.Open), [1, 1], "after " + amount);
  }
  await press(page, "asked", "SAMPLE INSURER Praemie", "Yes, this one");
  await page.getByText("Every line of this statement is settled.").waitFor();
  assert.deepEqual(standFor(await kept(accountsLedger)), standFor(first));

  // The next statement brings only its new line. It is a donation and entered as one, which starts from what the line says.
  await read(page, "statement-april.xml", april, giro.Target);
  assert.deepEqual([await lines(page, "missing"), await lines(page, "in")], [[giver, giver], ["Sample members"]]);
  await row(page, "missing", "50,00").getByRole("button", { name: "Enter as a donation", exact: true }).click();
  await form.waitFor();
  assert.deepEqual(await Promise.all(["Date", "amount", "Account", "Method", "donorGiven", "donorFamily"].map(value)), [A + "-04-02", "50,00", giro.Target, "Überweisung", "Anna", family]);
  // The bank does not know the day of birth the tax office asks for: the form starts there.
  assert.ok(await form.locator("[name=donorBirth]").evaluate((field) => field === document.activeElement));
  await form.locator("[name=donorBirth]").fill("1980-05-17");
  // Closed by mistake and brought back, it is still the line's.
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.locator("#discarded").getByRole("button", { name: "Bring back" }).click();
  await form.waitFor();
  assert.equal(await value("donorBirth"), "1980-05-17");
  await form.locator("button:not([type=button])").click();
  await group(page, "in").locator("li", { hasText: giver }).waitFor();
  // By now there is a contact of that name, which the next gift starts with.
  await row(page, "missing", "25,00").getByRole("button", { name: "Enter as a donation", exact: true }).click();
  await form.waitFor();
  const donor = (await entries(accountsLedger)).find((r) => r.Kind === "contact" && r.Data.Label.includes(family));
  assert.deepEqual([await form.locator("[name=donorMode]:checked").inputValue(), await value("Contact"), await value("amount")], ["contact", donor.ID, "25,00"]);
  // It turns out to be something else: entered as an income in the same form, it is the line's all the same.
  await dialog.locator("[name=type]").selectOption("income");
  assert.deepEqual(await Promise.all(["Date", "amount", "Account"].map(value)), [A + "-04-06", "25,00", giro.Target]);
  // What is decided of another line while it is closed stays so once it is brought back and saved.
  await form.locator("[name=Label]").fill("Found in the letterbox");
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
  await press(page, "in", "Sample members", "Not this one");
  await page.locator("#discarded").getByRole("button", { name: "Bring back" }).click();
  await form.waitFor();
  await form.locator("button:not([type=button])").click();
  await page.waitForFunction(() => document.querySelectorAll('[data-group="in"] li').length === 2);
  assert.deepEqual([await lines(page, "missing"), await lines(page, "in")], [["Sample members"], [giver, giver]]);
  await row(page, "missing", "Sample members").getByRole("button", { name: "Is in already", exact: true }).click();
  await dialog.getByRole("button", { name: /Membership fees/ }).click();
  await page.getByText("Every line of this statement is settled.").waitFor();
  await settled(page);
  assert.deepEqual(await lines(page, "in"), ["Sample members", giver, giver]);
  const byID = new Map((await entries(accountsLedger)).map((r) => [r.ID, r])), now = standFor(await kept(accountsLedger));
  assert.deepEqual(["giro 04-02 5000", "giro 04-06 2500"].map((line) => byID.get(now[line])).map((r) => [r?.Kind, r?.Data.Amount]), [["donation", 5000], ["income", 2500]]);

  // A transfer between two accounts stands for a line of each.
  await read(page, "transfer-out.xml", transferOut, giro.Target);
  await press(page, "asked", "Practice savings", "Yes, this one");
  await read(page, "transfer-in.xml", transferIn, savings.Target);
  await press(page, "asked", "Practice current", "Yes, this one");
  const sides = (await kept(accountsLedger)).Lines.filter((l) => l.Entry === move.Target);
  assert.deepEqual(sides.map(lineOf).sort(), ["giro 04-03 -20000", "savings 04-03 20000"]);
  // A file with the statements of two accounts is not read into one; what was shown before stays.
  const several = page.getByText("The file holds statements of several accounts. Export one account per file.");
  await read(page, "two-accounts.xml", twoAccounts, giro.Target);
  await several.waitFor();
  await read(page, "two-issuers.xml", twoIssuers, giro.Target);
  await several.waitFor();
  await read(page, "undirected.xml", undirected, giro.Target);
  await page.getByText("Entry 1 does not say whether money came in or went out.").waitFor();
  for (const [name, file] of [["two-days.xml", twoDays], ["unreferenced.xml", unreferenced]]) {
    await read(page, name, file, giro.Target);
    assert.deepEqual([await lines(page, "missing"), await several.count()], [["Sample bank", "Sample bank"], 0], name);
  }

  // What was matched or imported while statements were read among the imports keeps counting; a mark made of the word for a missing reference names no line.
  const charge = (Label, Amount) => op("expense", { Label, Date: A + "-04-08", Amount, Method: "Überweisung", Account: giro.Target });
  const once = charge("Practice charge", 613), again = charge("Practice fee", 877), spare = charge("Practice card", 931);
  await call("online?event=" + accountsLedger.ID, { Ops: [once, again, spare] });
  const matched = (booking, bankMark) => ({ ...op("source-question", { Label: "Matched", Date: A + "-04-08", Reference: booking.Target, Status: "Resolved", Note: "Matched before", Fields: { sheet: "Bank", bankMark, bankAccount: giro.Target } }), Target: "match:" + randomUUID() });
  await call("online?event=" + accountsLedger.ID, { Ops: [matched(once, ["ref", giro.Target, tag + "-17"].join(":")), matched(again, "ref:" + giro.Target + ":NOTPROVIDED")] });
  await page.reload();
  await page.locator("#bank-file").waitFor();
  await read(page, "before.xml", camt("SYN-" + tag + "-10", [
    { amount: "6.13", date: A + "-04-08", ref: tag + "-17", party: "Sample bank", text: "Charge" }, { amount: "8.77", date: A + "-04-08", ref: "NotProvided", party: "Sample bank", text: "Fee" },
    { amount: "9.31", date: A + "-04-08", ref: tag + "-18", party: "Sample bank", text: "Card" },
  ]), giro.Target);
  await page.getByText("Every line of this statement is settled.").waitFor();
  assert.deepEqual(await row(page, "in", "Practice charge").getByRole("button", { name: "Not this one" }).count(), 0);
  // The booking a line stands for is deleted in another window: the page says so, looks anew and lists the line as missing.
  await press(page, "in", "Practice card", "Not this one");
  await row(page, "missing", "Sample bank").getByRole("button", { name: "Is in already", exact: true }).click();
  const { Revision } = (await entries(accountsLedger)).find((r) => r.ID === spare.Target);
  await call("events/entries", { Event: accountsLedger.ID, Target: spare.Target, Revision, Action: "remove", Reason: "Entered twice", Request: randomUUID() });
  await dialog.getByRole("button", { name: /Practice card/ }).click();
  await page.locator("#notice", { hasText: "A booking was deleted meanwhile. Check the lines again." }).waitFor();
  assert.deepEqual([await dialog.count(), await group(page, "absent").count()], [0, 0]);
  await row(page, "missing", "Sample bank").getByRole("button", { name: "Is in already", exact: true }).click();
  await dialog.getByText("No booking has this amount.").waitFor();
  await desk.context.close();

  // A bank's CSV on a phone, in Windows-1252 with its own column names.
  const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, plainYear, plainLedger);
  page = phone.page;
  ({ dialog, form, value } = over(page));
  // A phone's list keeps its room: the way there is in its menu until the first comparison.
  assert.equal(await page.locator(".bank-never").isVisible(), false);
  await page.locator(".list-actions .menu > summary").click();
  await page.getByRole("button", { name: "Compare bank statement", exact: true }).click();
  await read(page, "umsaetze.csv", may);
  assert.deepEqual([await lines(page, "asked"), await lines(page, "missing")], [["Druckerei Müller"], ["Sample sponsor"]]);
  assert.match(await row(page, "asked", "Druckerei Müller").innerText(), /Flyer[\s\S]*Is it this booking\?[\s\S]*Printing/);
  await audit(page, "390 lists");
  await press(page, "asked", "Druckerei Müller", "Yes, this one");
  await press(page, "missing", "Sample sponsor", "Book");
  await page.getByText("Booked.", { exact: true }).waitFor();
  const sponsor = (await entries(plainLedger)).find((r) => r.Kind === "income" && r.Data.Label === "Banner");
  assert.deepEqual([sponsor?.Data.Amount, sponsor?.Data.Method, sponsor?.Data.Date, sponsor?.Data.Fields.payer], [15000, "Überweisung", P + "-05-03", "Sample sponsor"]);
  await openPage(page, "Cashbook");
  // Deleted in the cashbook, its line is missing again and can be booked anew.
  await call("events/entries", { Event: plainLedger.ID, Target: sponsor.ID, Revision: sponsor.Revision, Action: "remove", Reason: "Entered twice", Request: randomUUID() });
  await bar(page).getByRole("button").click();
  await row(page, "missing", "Sample sponsor").waitFor();
  await press(page, "missing", "Sample sponsor", "Book");
  await page.getByText("Booked.", { exact: true }).waitFor();
  assert.deepEqual((await entries(plainLedger)).filter((r) => r.Kind === "income" && r.Data.Label === "Banner").map((r) => r.Data.Amount), [15000]);
  await openPage(page, "Cashbook");
  assert.match((await bar(page).innerText()).replace(/\s+/g, " "), new RegExp("^Compared with the bank up to 3 May " + P + " Not compared: 1 January to 1 May " + P));
  await audit(page, "390 cashbook", ".bank-bar");
  // The next export brings only its new line, also when its columns are confirmed by hand unchanged: a line is marked as before, IBAN included.
  await bar(page).getByRole("button").click();
  await read(page, "umsaetze-2.csv", mayAgain);
  assert.deepEqual([await lines(page, "missing"), await lines(page, "asked")], [["Sample guest"], []]);
  await group(page, "columns").locator("summary").click();
  await page.locator("#bank-columns button:not([type=button])").click();
  await settled(page);
  assert.deepEqual([await lines(page, "missing"), await lines(page, "asked")], [["Sample guest"], []]);

  // Bookings of the year's events count as well. An open invoice and claim are named with the way to enter their payment, cash needs none,
  // and what says no more than that is booked together.
  await read(page, "umsaetze-juni.csv", june);
  assert.deepEqual([await lines(page, "in"), await lines(page, "missing")], [["Sample drinks"], ["Sample hoses", "Sample sponsor", "Bareinzahlung", "Sample shop", "Sample shop"]]);
  assert.match(await group(page, "in").innerText(), new RegExp("Practice feast " + tag));
  // Another window settled one of them meanwhile: nothing is booked, and the page shows the line as it stands now.
  const together = page.getByRole("button", { name: "Book 2 of them", exact: true }), refused = page.locator("#notice", { hasText: settledMeanwhile });
  await elsewhere(plainLedger, june, "Paper", "other");
  await together.click();
  await refused.waitFor();
  assert.deepEqual([await lines(page, "missing"), (await entries(plainLedger)).some((r) => r.Data.Label === "Ink")], [["Sample hoses", "Sample sponsor", "Bareinzahlung", "Sample shop"], false]);
  await group(page, "none").locator("summary").click();
  await press(page, "none", "Sample shop", "Take back");
  await together.click();
  await settled(page);
  await page.getByText("2 lines booked.").waitFor();
  await press(page, "missing", "Bareinzahlung", "Needs no booking");
  assert.match(await row(page, "missing", "Sample hoses").innerText(), /Open invoice:\s*Hoses/);
  await row(page, "missing", "Sample hoses").getByRole("button", { name: "Enter the payment", exact: true }).click();
  await form.waitFor();
  assert.deepEqual(await Promise.all(["Date", "amount", "Method", "field_bill"].map(value)), [P + "-06-12", "260,50", "Überweisung", hoses.Target]);
  // Closed without saving, the line stays missing, also when something else of its amount is paid in cash later.
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await call("online?event=" + plainLedger.ID, { Ops: [op("expense", { Label: "Raffle prizes", Date: P + "-06-12", Amount: 26050, Method: "Bar" })] });
  await openPage(page, "Cashbook");
  await bar(page).getByRole("button").click();
  await row(page, "missing", "Sample hoses").waitFor();
  await settled(page);
  assert.deepEqual(await lines(page, "missing"), ["Sample hoses", "Sample sponsor"]);
  // Nor does a form open for a line that another window settled.
  await elsewhere(plainLedger, june, "RE 5512", "several");
  await row(page, "missing", "Sample hoses").getByRole("button", { name: "Enter the payment", exact: true }).click();
  await refused.waitFor();
  assert.deepEqual([await dialog.count(), await lines(page, "missing")], [0, ["Sample sponsor"]]);
  await press(page, "none", "Sample hoses", "Take back");
  // One that was open already saves nothing for such a line: its booking and the line are stored together or not at all.
  const payHoses = () => row(page, "missing", "Sample hoses").getByRole("button", { name: "Enter the payment", exact: true }).click();
  await payHoses();
  await form.waitFor();
  const before = (await entries(plainLedger)).length;
  await elsewhere(plainLedger, june, "RE 5512", "several");
  await form.locator("button:not([type=button])").click();
  await dialog.locator(".entry-error", { hasText: settledMeanwhile }).waitFor();
  assert.equal((await entries(plainLedger)).length, before);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  await page.waitForFunction(() => document.querySelectorAll('[data-group="missing"] li').length === 1);
  assert.deepEqual(await lines(page, "missing"), ["Sample sponsor"]);
  await press(page, "none", "Sample hoses", "Take back");
  await payHoses();
  // Nor does one that was resumed after a reload, whose draft knows the line. Once that is open again, both are stored.
  await form.locator("details.record-extra > summary").click();
  await form.locator("[name=Note]").fill("Kept in the draft");
  await page.reload();
  await page.getByRole("button", { name: "Resume entry", exact: true }).click();
  await form.waitFor();
  assert.deepEqual(await Promise.all(["Date", "amount", "field_bill", "Note"].map(value)), [P + "-06-12", "260,50", hoses.Target, "Kept in the draft"]);
  await elsewhere(plainLedger, june, "RE 5512", "several");
  await form.locator("button:not([type=button])").click();
  await dialog.locator(".entry-error", { hasText: settledMeanwhile }).waitFor();
  assert.equal((await entries(plainLedger)).length, before);
  await elsewhere(plainLedger, june, "RE 5512", "", "several");
  await form.locator("button:not([type=button])").click();
  await dialog.waitFor({ state: "detached" });
  assert.equal((await kept(plainLedger)).Lines.filter((line) => line.Amount === -26050 && line.Entry).length, 1);
  await read(page, "umsaetze-juni.csv", june);
  assert.deepEqual([await lines(page, "missing"), (await lines(page, "in")).length], [["Sample sponsor"], 4]);
  const paid = (await entries(plainLedger)).find((r) => r.Kind === "expense" && r.Data.Fields?.bill === hoses.Target);
  assert.deepEqual([paid.Data.Amount, paid.Data.Date, paid.Data.Method], [26050, P + "-06-12", "Überweisung"]);
  // The claim is the event's: its payment is entered there, and the page finds it when it is opened again.
  await row(page, "missing", "Sample sponsor").getByRole("button", { name: "Open the event", exact: true }).click();
  await page.locator("article h1", { hasText: "Payments" }).waitFor();
  await call("online?event=" + feast.ID, { Ops: [op("payment", { Label: "Banner", Date: P + "-06-13", Amount: 30010, Method: "Überweisung", Reference: banner.Target })] });
  await page.goBack();
  await page.getByText("Every line of this statement is settled.").waitFor();
  assert.deepEqual((await kept(plainLedger)).Statements.map((st) => [st.Since, st.Until, st.Lines, st.Open]), [[P + "-06-04", P + "-06-16", 6, 0], [P + "-05-02", P + "-05-03", 2, 0]]);
  // One of its bookings is given another amount: the cashbook names the days of the statement with an open line, until it is right again.
  const ink = (await entries(plainLedger)).find((r) => r.Data.Label === "Ink"), correct = (Amount, Base) => call("online?event=" + plainLedger.ID, { Ops: [{ ...op("expense", { ...ink.Data, Amount, Note: "Misread" }), Target: ink.ID, Base }] });
  await openPage(page, "Cashbook");
  await correct(4240, ink.Revision);
  await page.reload();
  await bar(page).waitFor();
  const reopened = new RegExp("With open lines again: 4 to 16 June " + P);
  assert.match((await bar(page).innerText()).replace(/\s+/g, " "), reopened);
  await audit(page, "390 bar with an open line", ".bank-bar");
  await bar(page).getByRole("button").click();
  await page.locator("li", { hasText: "4 to 16 June " + P }).getByText("1 line is open again").waitFor();
  await read(page, "umsaetze-juni.csv", june);
  assert.deepEqual([await lines(page, "missing"), await group(page, "absent").locator("li").count()], [["Sample shop"], 1]);
  assert.match(await group(page, "absent").innerText(), /Ink/);
  // The page's start follows each line that is taken back or settled, not only the last one.
  const startSays = async (open) => {
    await page.getByRole("button", { name: "Another file", exact: true }).click();
    await page.locator("li", { hasText: "4 to 16 June " + P }).getByText(open).waitFor();
    await read(page, "umsaetze-juni.csv", june);
  };
  await group(page, "none").locator("summary").click();
  await press(page, "none", "Bareinzahlung", "Take back");
  await startSays("2 lines are open again");
  await press(page, "missing", "Bareinzahlung", "Needs no booking");
  await startSays("1 line is open again");
  await openPage(page, "Cashbook");
  await correct(4420, ink.Revision + 1);
  await bar(page).getByRole("button").click();
  await page.getByText("Every line of this statement is settled.").waitFor();
  await page.getByRole("button", { name: "To the cashbook", exact: true }).click();
  await bar(page).waitFor();
  assert.doesNotMatch((await bar(page).innerText()).replace(/\s+/g, " "), reopened);
  await bar(page).getByRole("button").click();

  // Columns the file names otherwise are told by what stands in them, another currency is refused, and the person names the rest.
  await page.emulateMedia({ colorScheme: "dark" });
  await read(page, "export.csv", unnamed);
  await page.getByText("Only amounts in EUR can be read: CHF in line 2").waitFor();
  await audit(page, "390 dark columns");
  const columns = page.locator("#bank-columns");
  assert.deepEqual(await Promise.all(["date", "amount", "text", "currency"].map((name) => columns.locator("[name=" + name + "]").inputValue())), ["0", "1", "2", "3"]);
  await columns.locator("[name=currency]").selectOption("-1");
  await columns.locator("button:not([type=button])").click();
  await settled(page);
  assert.deepEqual(await lines(page, "missing"), ["Sample stall"]);
  await read(page, "unclear.csv", unclear);
  await page.getByRole("heading", { name: "Which column is which?" }).waitFor();
  await columns.locator("[name=credit]").selectOption("2");
  await columns.locator("[name=debit]").selectOption("3");
  await columns.locator("[name=party]").selectOption("1");
  await columns.locator("button:not([type=button])").click();
  await settled(page);
  assert.deepEqual(await group(page, "missing").locator("li > .num").allInnerTexts(), ["€\u00a012,00", "−€\u00a07,00"]);
  await audit(page, "390 dark lists");
  // An open file goes with the sign-in.
  await page.evaluate(() => fetch("/api/logout", { method: "POST", headers: { "X-Bonfire-Request": "1" } }).catch(() => {}));
  await phone.context.close();

  // Who may only read sees up to which day it was compared, but no way to compare, and the address leads to the cashbook.
  const seen = await open({ viewport: { width: 1280, height: 900 } }, plainYear, plainLedger, { name: reader, pass: password, at: "Kontoauszug" });
  await seen.page.locator("article h1", { hasText: "Cashbook" }).waitFor();
  assert.match(await bar(seen.page).innerText(), /^Compared with the bank up to 16 June/);
  assert.equal(await seen.page.getByRole("button", { name: "Compare bank statement" }).count(), 0);
  await seen.context.close();

  assert.deepEqual(errors, []);
  console.log("PASS bank statement: CAMT.053 against an account and a bank's CSV on a phone, lines in already or asked about, missing ones booked, entered as donation or payment or settled with a reason, other accounts and years held back, a later statement brings no line twice, a second window undoes nothing, the cashbook says up to which day it was compared and where a line is open again");
} finally {
  await browser.close();
}
