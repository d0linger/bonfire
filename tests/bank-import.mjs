// A bank statement is read in the import preview: CAMT.053 or a bank's CSV.
// Lines that stand for bookings already entered are matched to them; the
// others are imported as bookings paid through the bank, or skipped with a
// reason. A later statement covering the same days does not bring a line
// twice. A transfer between two accounts is matched once on each; a file
// with statements of several accounts is refused. The review fits a phone.
// Every statement here is invented.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { chromium } from "./english-browser.mjs";
import { onlineClient, unusedYears } from "./local-api.mjs";
import { disposableURL, testPassword } from "./test-password.mjs";

const origin = disposableURL(), call = await onlineClient();
const tag = randomUUID().slice(0, 8);
// Two fiscal years of this run's own, so that it passes again on the same stack.
const [A, P] = await unusedYears(call, 3000, 4000, 2);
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
const april = camt("SYN-" + tag + "-2", [
  { amount: "120.00", credit: true, date: A + "-03-10", ref: tag + "-2", party: "Sample members", text: "Fees March" },
  { amount: "50.00", credit: true, date: A + "-04-02", ref: tag + "-7", party: "Sample neighbour", text: "Donation" },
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
const unnamed = latin("A;B;C;D\r\n04.05." + P + ";12,00;Sample stall;CHF\r\n");

const browser = await chromium.launch({ executablePath: process.env.BONFIRE_BROWSER || undefined });
const errors = [];
const settled = (page) => page.waitForFunction(() => !document.querySelector('article[aria-busy="true"]'));
async function open(options, year, ledger) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin + "/#Datenaustausch/" + year.ID + "/" + ledger.ID);
  await page.locator("#login [name=user]").fill("leitung");
  await page.locator("#login [name=pass]").fill(testPassword());
  await page.locator("#login button:not([type=button])").click();
  await page.locator("#preview").waitFor();
  return { context, page };
}
async function read(page, name, buffer) {
  await page.locator("#preview [name=sourceRole]").selectOption("Bank");
  await page.locator("#preview [name=file]").setInputFiles({ name, mimeType: "application/octet-stream", buffer });
  await page.locator("#preview button:not([type=button])").click();
  await settled(page);
}
const shown = (page) => page.locator("#importBulk tr td:nth-child(2)").allInnerTexts();
// Every import form shown at the time is checked: the file choice, the
// statement's columns, the matches and the rows.
const audit = async (page, where) => {
  const builder = new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  for (const part of ["#preview", "details.bank-columns", "#bankMatch", "#importBulk"])
    if (await page.locator(part).count()) builder.include(part);
  const report = await builder.analyze();
  assert.deepEqual(report.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })), [], where);
};
async function skip(page, line, reason) {
  await page.locator('[data-open-form="importSkip"]').click();
  const form = page.locator("#entry-dialog #importSkip");
  const value = await form.locator("[name=ix] option").evaluateAll((options, wanted) => options.find((o) => o.textContent.startsWith(wanted))?.value, line + " · ");
  assert.ok(value, "Line " + line + " is not offered.");
  await form.locator("[name=ix]").selectOption(value);
  await form.locator("[name=reason]").fill(reason);
  await form.locator("button:not([type=button])").click();
  await settled(page);
}

try {
  const desk = await open({ viewport: { width: 1360, height: 900 } }, accountsYear, accountsLedger);
  let page = desk.page;
  // What reads a statement is fetched with the first one. Where it does not arrive, the page says so, and the next try works.
  await page.route("**/bank-statement.js", (route) => route.abort());
  await read(page, "statement-march.xml", march);
  assert.match(await page.locator("#notice").innerText(), /^This part of BONFIRE could not be loaded\./);
  await page.unroute("**/bank-statement.js");
  await read(page, "statement-march.xml", march);
  // With accounts the statement is read against the account it belongs to.
  await page.getByText("Choose the account the statement belongs to.").waitFor();
  await page.locator("[name=bankAccount]").selectOption(giro.Target);
  await settled(page);
  // The premium and the fees are entered already: both are proposed, the
  // cash rent of the same amount as the card fee is not.
  const choices = page.locator('#bankMatch select[name^="match-"]');
  assert.deepEqual(await choices.evaluateAll((list) => list.map((s) => s.value)), [premium.Target, fees.Target]);
  assert.equal(await page.getByRole("combobox", { name: "Booking for line 2", exact: true }).inputValue(), fees.Target);
  await audit(page, "1360 matches");
  await page.locator("#bankMatch").getByRole("button", { name: "Record matches" }).click();
  await settled(page);
  await page.getByText("2 lines matched to bookings entered.").waitFor();
  // The pending line is no booking; the line of the year before is held back.
  assert.deepEqual(await shown(page), ["3", "4"]);
  await page.locator("[name=importStatus]").selectOption("check");
  await settled(page);
  assert.match(await page.locator("#importBulk tr", { hasText: "Account fee December" }).innerText(), /Outside this fiscal year/);
  await page.locator("[name=importStatus]").selectOption("review");
  await settled(page);
  await page.locator('#importBulk [name="pick"][aria-label="Row 3"]').check();
  await page.locator("#importBulk [name=reason]").fill("Donation received by transfer");
  await page.getByRole("button", { name: "Import ticked rows", exact: true }).click();
  await settled(page);
  await page.getByText("1 of 1 rows imported.", { exact: true }).waitFor();
  await skip(page, "4", "Card fee booked with the card statement");
  assert.match(await page.locator("section").filter({ has: page.locator("#preview") }).innerText(), /5 source rows · 0 to review · 1 imported · 2 matched · 1 skipped · 0 no booking/);
  await audit(page, "1360");

  // Stored: the statement once, each match naming its booking, the new
  // booking paid through the bank on the chosen account.
  let stored = await entries(accountsLedger);
  // This run's statement, by the fingerprint the server keeps for it.
  const digest = createHash("sha256").update(march).digest("hex");
  const source = stored.find((r) => r.Kind === "import-source" && r.Data.Status === "Bank" && r.Data.Reference === digest);
  assert.ok(source, "The statement was not archived.");
  const matches = stored.filter((r) => r.Kind === "source-question" && r.ID.startsWith("match:" + source.Data.Reference + ":"));
  assert.deepEqual(matches.map((r) => [r.ID.split(":")[2], r.Data.Reference, r.Data.Status]).sort(),
    [["1", premium.Target, "Resolved"], ["2", fees.Target, "Resolved"]]);
  const donation = stored.find((r) => r.ID === "import:" + source.Data.Reference + ":3");
  assert.deepEqual([donation.Kind, donation.Data.Amount, donation.Data.Method, donation.Data.Account, donation.Data.Date, donation.Data.Fields.sheet, donation.Data.Fields.bankMark],
    ["income", 8000, "Überweisung", giro.Target, A + "-03-12", "Bank", "ref:" + giro.Target + ":" + tag + "-3"]);
  assert.equal(donation.Data.Label, "Sample family · Donation");

  // The next statement brings only its new line.
  await read(page, "statement-april.xml", april);
  assert.deepEqual(await shown(page), ["2"]);
  await page.locator("[name=importStatus]").selectOption("check");
  await settled(page);
  assert.match(await page.locator("#importBulk tr", { hasText: "Fees March" }).innerText(), /Already recorded from another statement/);

  // A transfer matched on the account it leaves is still offered on the
  // account it reaches, and each match names its account.
  await read(page, "transfer-out.xml", transferOut);
  assert.equal(await page.getByRole("combobox", { name: "Booking for line 1", exact: true }).inputValue(), move.Target);
  await page.locator("#bankMatch").getByRole("button", { name: "Record matches" }).click();
  await settled(page);
  await page.getByText("1 line matched to bookings entered.").waitFor();
  await read(page, "transfer-in.xml", transferIn);
  await page.locator("[name=bankAccount]").selectOption(savings.Target);
  await settled(page);
  assert.equal(await page.getByRole("combobox", { name: "Booking for line 1", exact: true }).inputValue(), move.Target);
  await page.locator("#bankMatch").getByRole("button", { name: "Record matches" }).click();
  await settled(page);
  await page.getByText("1 line matched to bookings entered.").waitFor();
  stored = await entries(accountsLedger);
  const sides = stored.filter((r) => r.Kind === "source-question" && r.Data.Reference === move.Target);
  assert.deepEqual(sides.map((r) => r.Data.Fields.bankAccount).sort(), [giro.Target, savings.Target].sort());
  // A file with the statements of two accounts is not read into one.
  const several = page.getByText("The file holds statements of several accounts. Export one account per file.");
  await read(page, "two-accounts.xml", twoAccounts);
  await several.waitFor();
  await read(page, "two-days.xml", twoDays);
  assert.deepEqual(await shown(page), ["1", "2"]);
  assert.equal(await several.count(), 0);
  await read(page, "unreferenced.xml", unreferenced);
  assert.deepEqual(await shown(page), ["1", "2"]);
  // A booking matched before under that word is still offered for its line,
  // instead of being imported a second time.
  const once = op("expense", { Label: "Practice charge", Date: A + "-04-08", Amount: 600, Method: "Überweisung", Account: giro.Target });
  await call("online?event=" + accountsLedger.ID, { Ops: [once] });
  const former = op("source-question", { Label: "Matched", Date: A + "-04-08", Reference: once.Target, Status: "Resolved", Note: "Matched before",
    Fields: { sheet: "Bank", bankMark: "ref:" + giro.Target + ":NOTPROVIDED", bankAccount: giro.Target } });
  await call("online?event=" + accountsLedger.ID, { Ops: [{ ...former, Target: "match:" + randomUUID() }] });
  await page.reload();
  await page.locator("#preview").waitFor();
  await read(page, "unreferenced.xml", unreferenced);
  await page.locator("[name=bankAccount]").selectOption(giro.Target);
  await settled(page);
  assert.equal(await page.getByRole("combobox", { name: "Booking for line 1", exact: true }).inputValue(), once.Target);
  await page.locator("#bankMatch").getByRole("button", { name: "Record matches" }).click();
  await settled(page);
  await page.getByText("1 line matched to bookings entered.").waitFor();
  assert.deepEqual(await shown(page), ["2"]);
  // So is one imported under it for an account that was deleted since.
  const file = createHash("sha256").update(unreferenced).digest("hex");
  const imported = { ...op("expense", { Label: "Practice fee", Date: A + "-04-08", Amount: 800, Method: "Überweisung", Account: giro.Target, Reference: "source:" + file, Note: "Imported before",
    Fields: { cell: "9", sheet: "Bank", bankMark: "ref:" + randomUUID() + ":NOTPROVIDED" } }), Target: "import:" + file + ":9" };
  await call("online?event=" + accountsLedger.ID, { Ops: [imported] });
  await page.reload();
  await page.locator("#preview").waitFor();
  await read(page, "unreferenced.xml", unreferenced);
  await page.locator("[name=bankAccount]").selectOption(giro.Target);
  await settled(page);
  assert.equal(await page.getByRole("combobox", { name: "Booking for line 2", exact: true }).inputValue(), imported.Target);
  await read(page, "undirected.xml", undirected);
  await page.getByText("Entry 1 does not say whether money came in or went out.").waitFor();
  await read(page, "two-issuers.xml", twoIssuers);
  await several.waitFor();
  await desk.context.close();

  // A bank's CSV on a phone, in Windows-1252 with its own column names.
  const phone = await open({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }, plainYear, plainLedger);
  page = phone.page;
  await read(page, "umsaetze.csv", may);
  assert.equal(await page.locator('#bankMatch select[name^="match-"]').inputValue(), printing.Target);
  assert.match(await page.locator("#bankMatch").innerText(), /Druckerei Müller · Flyer/);
  await audit(page, "390 matches");
  await page.locator("#bankMatch").getByRole("button", { name: "Record matches" }).click();
  await settled(page);
  await page.getByText("1 line matched to bookings entered.").waitFor();
  await page.locator('#importBulk [name="pick"][aria-label="Row 2"]').check();
  await page.locator("#importBulk [name=reason]").fill("Sponsorship received by transfer");
  await page.getByRole("button", { name: "Import ticked rows", exact: true }).click();
  await settled(page);
  await page.getByText("1 of 1 rows imported.", { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "The import review is wider than the phone.");
  // The next export brings only its new line, also when its columns are
  // confirmed by hand unchanged: a line is marked as before, IBAN included.
  await read(page, "umsaetze-2.csv", mayAgain);
  assert.deepEqual(await shown(page), ["3"]);
  await page.locator("details.bank-columns summary").click();
  await page.locator("details.bank-columns #bankColumns button:not([type=button])").click();
  await settled(page);
  assert.deepEqual(await shown(page), ["3"]);
  stored = await entries(plainLedger);
  const sponsor = stored.find((r) => r.Kind === "income" && r.Data.Label === "Sample sponsor · Banner");
  assert.deepEqual([sponsor?.Data.Amount, sponsor?.Data.Method, sponsor?.Data.Date], [15000, "Überweisung", P + "-05-03"]);
  // Columns the header does not name are chosen by hand.
  await page.emulateMedia({ colorScheme: "dark" });
  await read(page, "export.csv", unnamed);
  await page.getByText("Name the date and amount columns of the statement.").waitFor();
  await audit(page, "390 dark columns");
  const columns = page.locator("details.bank-columns[open] #bankColumns");
  await columns.locator("[name=date]").selectOption("0");
  await columns.locator("[name=amount]").selectOption("1");
  await columns.locator("[name=party]").selectOption("2");
  // A column named as the currency is read: another one is not booked as euros.
  await columns.locator("[name=currency]").selectOption("3");
  await columns.locator("button:not([type=button])").click();
  await page.getByText("Only amounts in EUR can be read: CHF in line 2").first().waitFor();
  await columns.locator("[name=currency]").selectOption("-1");
  await columns.locator("button:not([type=button])").click();
  await settled(page);
  assert.deepEqual(await shown(page), ["1"]);
  assert.match(await page.locator("#importBulk").innerText(), /Sample stall/);
  await audit(page, "390 dark");
  await phone.context.close();

  assert.deepEqual(errors, []);
  console.log("PASS bank statement import: CAMT.053 against an account and a bank's CSV on a phone, matches to bookings entered, new lines imported as transfers, skipped with a reason, pending and other-year lines held back, a later statement brings no line twice, columns named by hand");
} finally {
  await browser.close();
}
