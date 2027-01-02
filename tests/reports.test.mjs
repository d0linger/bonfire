import test from "node:test";
import assert from "node:assert/strict";
import Ajv from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import schemas from "../web/variants.json" with { type: "json" };
import { closure, exportContext, invoiceReference, zeroStart } from "../web/context.js";
import { denominationNeeds, eur, summary } from "../web/domain.js";
import { cashbookOverview } from "../web/cashbook-overview.js";
import { balanceStrip, overview, walletTable } from "../web/workplace.js";
import { closingChecklist, closingIssues, closingVerdict, unpaidBillsNote } from "../web/closing.js";
import { closingCountTotal, latePostings, staysInPeriod, untracedObservation } from "../web/domain.js";
import { donationReport } from "../web/donors.js";
import { sponsorshipStatus } from "../web/sponsorship.js";
import { renderTables, tablesFor } from "../web/layouts.js";
import { csv, evidence, journalNumbers, plainName, readableJournal, workbook } from "../web/exchange.js";
import { unzipSync, strFromU8 } from "fflate";
const row = (Kind, Data, ID = Kind) => ({ ID, Kind, Data });
test("January overview uses the closing balance and excludes accounts opened in February", () => {
  const year = { Name: "Practice cashbook", General: true, Accounts: true, Starts: "2026-01-01", Ends: "2026-12-31" };
  const january = row("period", { Label: "January", Date: year.Starts, To: "2026-01-31" }, "jan");
  const records = [
    january,
    row("account", { Label: "Cash till", Date: "2025-12-15" }, "till"),
    row("wallet", { Label: "Spare wallet", Date: year.Starts }, "spare"),
    row("account", { Label: "February bank", Date: "2026-02-01" }, "bank"),
    row("opening", { Label: "Opening till", Account: "till", Amount: 10000, Date: year.Starts, BalanceOrder: "1" }),
    row("income", { Label: "January receipt", Account: "till", Amount: 500, Date: "2026-01-12", BalanceOrder: "2" }),
    row("actual", { Label: "Counted till", Account: "till", Amount: 10500, Date: january.Data.To, BalanceOrder: "3" }),
    row("income", { Label: "February receipt", Account: "bank", Amount: 900, Date: "2026-02-02", BalanceOrder: "4" }),
  ];
  const render = entries => cashbookOverview(year, entries, { periodID: "jan", canAddOpening: true });
  const html = render(records);
  assert.ok(html.includes("<span>Book balance</span><strong>" + eur(10500) + "</strong>"));
  assert.ok(html.includes("Cash till"));
  assert.ok(!html.includes("February bank"));
  assert.ok(!html.includes("Opening balance missing"));
  assert.ok(render(records.filter(r => r.Kind !== "opening")).includes("Opening balance missing"));
});

test("event result amount and colour use the same total after wallet receipt allocation", () => {
  const event = { Name: "Practice event", Starts: "2026-06-01", Ends: "2026-06-01" };
  for (const [expense, result, colour] of [[3000, 2000, "result"], [5000, 0, "result"], [6000, -1000, "negative"]]) {
    const records = [
      row("wallet-link", { Label: "Assigned receipt", Amount: 5000, Date: event.Starts }),
      row("expense", { Label: "Supplies", Amount: expense, Date: event.Starts }),
    ];
    const html = overview(event, records, 0, 0, true, true);
    assert.ok(html.includes('<div class="kpi ' + colour + '"><span>Event result</span><strong>' + eur(result) + "</strong>"));
  }
});

test("the cashbook result reads as a shortfall when expenses exceed income", () => {
  const year = { Name: "Practice cashbook", General: true, Starts: "2042-01-01", Ends: "2042-12-31" };
  for (const [expense, label, colour] of [[300, "Net receipts", "result"], [500, "Net receipts", "result"], [700, "Shortfall", "negative"]]) {
    const records = [
      row("income", { Label: "Receipt", Amount: 500, Date: "2042-02-01" }, "in"),
      row("expense", { Label: "Supplies", Amount: expense, Date: "2042-02-02" }, "out"),
    ];
    const html = cashbookOverview(year, records);
    assert.ok(html.includes('<div class="kpi ' + colour + '"><span>' + label + "</span><strong>" + eur(500 - expense) + "</strong>"));
  }
  // Costs before the first income are no shortfall yet.
  const early = cashbookOverview(year, [row("expense", { Label: "Supplies", Amount: 700, Date: "2042-02-02" }, "out")]);
  assert.ok(early.includes('<div class="kpi result"><span>Result so far</span><strong>' + eur(-700) + "</strong>"));
  // A closed workspace is judged as it stands.
  const closed = cashbookOverview({ ...year, Closed: true }, [row("expense", { Label: "Supplies", Amount: 700, Date: "2042-02-02" }, "out")]);
  assert.ok(closed.includes('<div class="kpi negative"><span>Shortfall</span><strong>' + eur(-700) + "</strong>"));
});

test("a locked, balanced workspace can have an open evidence question and no independent approval", async () => {
  const day = "2042-06-01";
  const records = [
    row("opening", {Date: day, Label: "Opening cash", Amount: 500, BalanceOrder: "1"}),
    row("actual", {Date: day, Label: "Observed cash", Amount: 500, BalanceOrder: "2"}),
    row("source-question", {Date: day, Label: "Confirm delivery", Reference: "Sample note 3", Status: "Open"}),
  ];
  const workspace = {event: {ID: "test-event", Name: "Practice event", Starts: day, Ends: day},
    closed: true, ops: [], conflicts: [], pending: 0};
  const reports = Object.fromEntries(["Review-report.pdf", "Review-report.docx", "Document-register.pdf", "Document-register.docx"]
    .map(name => [name, new Blob(["synthetic test"])]));
  const archive = await evidence(workspace, records, reports);
  const manifest = JSON.parse(strFromU8(unzipSync(new Uint8Array(await archive.arrayBuffer()))["manifest.json"]));
  assert.equal(manifest.technicallyComplete, true);
  assert.equal(manifest.reconciliation.difference_cents, 0);
  assert.equal(manifest.independentReview, "not_recorded");
  assert.equal(manifest.freigegeben, false);
  assert.equal(manifest.sourceQuestions[0].source, "Sample note 3");
  // German names for the reader; the technical journal kept for a re-import.
  const names = Object.keys(unzipSync(new Uint8Array(await archive.arrayBuffer())));
  for (const name of ["Prüfbericht.pdf", "Belegverzeichnis.docx", "Kassenbuch.csv", "technisch/Journal.csv"]) assert.ok(names.includes(name), name);
  assert.equal(manifest.paketstatus, "Technisch vollständig · unabhängige Prüfung nicht erfasst");
  const sheet = await readableJournal([
    row("expense", { Date: day, Label: "Cups", Amount: 520 }, "out-1"),
    row("income", { Date: day, Label: "Correction", Amount: -1250 }, "in-1"),
    row("income", { Date: day, Label: "Tickets", Amount: 5 }, "in-2"),
    row("expense", { Date: day, Label: "Nothing paid", Amount: 0 }, "out-2"),
  ]).text();
  for (const amount of ['"-5,20"', '"-12,50"', '"0,05"', '"0,00"']) assert.ok(sheet.includes(amount), amount);
  const report = tablesFor(9, {event: "Practice event"}, records, "", {closed: true, closingNote: "Agreed with the reviewers"});
  assert.ok(report.after.includes("Closing note: Agreed with the reviewers"));
  assert.ok(report.after.includes("Independent review: not recorded"));
  assert.ok(report.after.includes("Confirm delivery · Sample note 3"));
});
test("a workbook holds no character XML does not allow", async () => {
  const book = await workbook([row("income", { Date: "2042-01-09", Amount: 700, Label: "Col\u0001lect\u000bion \ud800🔥 & more" }, "in-1")], { event: "Practice\u0002 event" });
  const files = unzipSync(book instanceof Uint8Array ? book : new Uint8Array(await book.arrayBuffer()));
  const text = Object.entries(files).filter(([name]) => name.endsWith(".xml")).map(([, bytes]) => strFromU8(bytes)).join("");
  assert.match(text, /Collection 🔥 &amp; more/);
  // eslint-disable-next-line no-control-regex
  assert.doesNotMatch(text, /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffd]/);
});
test("a file is refused by its size before it is read", async () => {
  const { checkSize } = await import("../web/files.js");
  assert.doesNotThrow(() => checkSize({ size: 2 << 20 }, 2));
  assert.throws(() => checkSize({ size: (2 << 20) + 1 }, 2), /The file exceeds 2 MiB\./);
});
test("a period's bookings keep the numbers they have in the whole journal", async () => {
  const january = row("income", { Date: "2042-01-09", Amount: 700, Label: "Collection" }, "in-1");
  const february = row("expense", { Date: "2042-02-08", Amount: 520, Label: "Supplies" }, "out-1");
  assert.deepEqual(journalNumbers([february], [january, february]).map(({ row: r, number }) => [r.ID, number]), [["out-1", 2]]);
  assert.deepEqual(journalNumbers([february]).map(({ number }) => number), [1]);
  const book = unzipSync(new Uint8Array(await workbook([february], { language: "en", numbering: [january, february] }).arrayBuffer()));
  assert.match(strFromU8(book["xl/worksheets/sheet2.xml"]), /<c r="A2"[^>]*><v>2<\/v><\/c>/);
});
test("the reviewer sheet of a journal without bookings totals zero without a formula", async () => {
  const book = unzipSync(new Uint8Array(await workbook([row("wallet", { Label: "Blue purse" }, "w-1")], { language: "en" }).arrayBuffer()));
  const sheet = strFromU8(book["xl/worksheets/sheet2.xml"]);
  assert.ok(!sheet.includes("<f>"), "A total without bookings refers to itself.");
  assert.match(sheet, /<c r="E2" s="4"><v>0<\/v><\/c>/);
});
test("the reviewer sheet lists the journal in euros and German terms, with the CSV's totals", async () => {
  const records = [
    row("wallet", { Label: "Blue purse" }, "w-1"),
    row("expense", { Date: "2042-07-08", Amount: 520, Label: "Supplies", Wallet: "w-1", Method: "Bar", Note: "Receipt kept" }, "out-1"),
    row("income", { Date: "2042-01-09", Amount: 700, Label: "Collection", Method: "Überweisung" }, "in-1"),
    row("count", { Date: "2042-07-08", Amount: 9000, Label: "Closing count", Phase: "Ende", Wallet: "w-1" }, "count-1"),
    row("attachment", { Date: "2042-07-08", Label: "Receipt", Filename: "till/receipt 7.pdf", Reference: "out-1", File: btoa("%PDF-1.4 synthetic") }, "att-1"),
  ];
  const book = unzipSync(new Uint8Array(await workbook(records, { language: "de" }).arrayBuffer()));
  assert.match(strFromU8(book["xl/workbook.xml"]), /<sheet name="Journal" sheetId="1" r:id="s1"\/><sheet name="Prüferansicht"/);
  const sheet = strFromU8(book["xl/worksheets/sheet2.xml"]);
  const lines = [...sheet.matchAll(/<row r="(\d+)">(.*?)<\/row>/g)].map(([, , cells]) =>
    Object.fromEntries([...cells.matchAll(/<c r="([A-Z])\d+"[^>]*>(?:<is><t>(.*?)<\/t><\/is>|(?:<f>.*?<\/f>)?<v>(.*?)<\/v>)<\/c>/g)]
      .map(([, col, text, value]) => [col, text ?? Number(value)])));
  assert.deepEqual([lines[0].A, lines[0].B, lines[0].E, lines[0].F, lines[0].K, lines[0].P],
    ["Nr.", "Datum", "Einnahmen in EUR", "Ausgaben in EUR", "Geldtasche", "Belege"]);
  assert.deepEqual(lines.slice(1, 4).map((l) => [l.A, l.D, l.E, l.F, l.G]),
    [[1, "Collection", 7, undefined, undefined], [2, "Supplies", undefined, 5.2, undefined], [3, "Closing count", undefined, undefined, 90]]);
  assert.equal(lines[1].B, 51875, "a date is a spreadsheet date: 9 January 2042");
  assert.deepEqual([lines[2].C, lines[2].H, lines[2].K, lines[2].O, lines[2].P], ["Ausgabe", "Bar", "Blue purse", "Receipt kept", "till/receipt 7.pdf"]);
  // The totals below the table add up to what the machine-readable CSV holds.
  const total = lines.at(-1);
  assert.equal(total.D, "Summe");
  const machine = (await csv(records).text()).split("\r\n").slice(1).map((l) => Number(JSON.parse(l.split(";")[3])));
  assert.equal(Math.round((total.E + total.F + total.G) * 100), machine.reduce((n, v) => n + v, 0));
  assert.equal(lines.length - 2, machine.length);
  // The review package names a receipt after its booking's number and its own name.
  const workspace = { event: { ID: "test-event", Name: "Practice event", Starts: "2042-01-01", Ends: "2042-12-31" },
    closed: false, ops: [], conflicts: [], pending: 0 };
  const archive = unzipSync(new Uint8Array(await (await evidence(workspace, records, {})).arrayBuffer()));
  assert.ok(archive["dateien/2_till_receipt 7.pdf"], Object.keys(archive).join(", "));
  const manifest = JSON.parse(strFromU8(archive["manifest.json"]));
  assert.deepEqual(manifest.dateien.map((f) => [f.id, f.path]), [["att-1", "dateien/2_till_receipt 7.pdf"]]);
  // A supporting document's extension follows its detected type, and a name
  // Windows keeps for a device is changed, also where no number precedes it.
  const named = [
    row("attachment", { Date: "2042-07-08", Label: "Script", Filename: "receipt.bat", Reference: "out-1", File: btoa("%PDF-1.4 synthetic") }, "att-2"),
    row("attachment", { Date: "2042-07-08", Label: "Device", Filename: "CON.pdf", Reference: "account-1", File: btoa("%PDF-1.4 synthetic") }, "att-3"),
    // A space the type rule trims, ahead of a device name, does not hide it.
    row("attachment", { Date: "2042-07-08", Label: "Device", Filename: String.fromCharCode(0x85) + "AUX", Reference: "account-1", File: btoa("%PDF-1.4 synthetic") }, "att-4"),
  ];
  const renamed = unzipSync(new Uint8Array(await (await evidence(workspace, [...records, ...named], {})).arrayBuffer()));
  const paths = JSON.parse(strFromU8(renamed["manifest.json"])).dateien.map((f) => f.path);
  assert.ok(paths.includes("dateien/2_receipt.bat.pdf"), paths.join(", "));
  assert.ok(paths.includes("dateien/_CON.pdf"), paths.join(", "));
  assert.ok(paths.includes("dateien/_AUX.pdf"), paths.join(", "));
  assert.ok(renamed["dateien/_CON.pdf"]);
  for (const [name, plain] of [["con", "_con"], ["COM1.tar.gz", "_COM1.tar.gz"], ["Lpt9 .pdf", "_Lpt9 .pdf"], ["console.pdf", "console.pdf"], ["Auxiliary.pdf", "Auxiliary.pdf"]])
    assert.equal(plainName(name, "file"), plain);
});
test("journal exports identify the workspace and place early bookings first", async () => {
  const records = [
    row("expense", { Date: "2042-07-08", Amount: 520, Label: "Supplies" }),
    row("income", { Date: "2042-01-09", Amount: 700, Label: "Collection" }),
  ];
  const journal = tablesFor(10, { event: "General cashbook" }, records, "", {
    starts: "2042-01-01", ends: "2042-09-30",
  });
  assert.equal(journal.intro, "General cashbook · 2042-01-01 – 2042-09-30");
  assert.deepEqual(journal.blocks[0].rows.map(line => line[3]), ["Collection", "Supplies"]);
  const period = row("period", { Label: "Q1", Date: "2042-01-01", To: "2042-03-31" });
  const limited = tablesFor(10, { event: "General cashbook" }, [...records, period], "", {
    period: period.ID, workspaceName: "Brigade cashbook",
  });
  assert.equal(limited.intro, "Brigade cashbook · Q1 · 2042-01-01 – 2042-03-31");
  assert.deepEqual(limited.blocks[0].rows.map(line => line[3]), ["Collection"]);
  // A period's bookings keep their whole-journal numbers.
  const spring = row("period", { Label: "Q3", Date: "2042-07-01", To: "2042-09-30" });
  const later = tablesFor(10, { event: "General cashbook" }, [...records, spring], "", { period: spring.ID });
  assert.deepEqual(later.blocks[0].rows.map(line => [line[0], line[3]]), [["2", "Supplies"]]);
  // Numbers are those of the whole journal, so a period keeps them.
  assert.deepEqual(journal.blocks[0].rows.map(line => line[0]), ["1", "2"]);
  // An empty table gives way to a sentence that says so.
  assert.equal(journal.blocks.length, 2);
  assert.deepEqual(journal.after, [
    "The numbers are those of the reviewer's sheet, which also numbers balances and other entries with an amount.",
    "No supporting documents are registered.",
  ]);
  const idle = tablesFor(10, { event: "General cashbook" }, [], "", { starts: "2042-01-01", ends: "2042-09-30" });
  assert.deepEqual(idle.blocks, []);
  assert.deepEqual(idle.after, ["No bookings in this period.", "No supporting documents are registered."]);
  // A register without any table still makes both files, with the two sentences.
  const files = await renderTables({
    index: 10, title: "Journal and supporting documents", event: "General cashbook", organization: "Practice brigade",
    date: "2042-09-30", status: "Draft", width: 297, height: 210, tables: idle,
  });
  assert.match(new TextDecoder().decode(new Uint8Array(await files.pdf.arrayBuffer()).slice(0, 5)), /^%PDF-/);
  const word = strFromU8(unzipSync(new Uint8Array(await files.docx.arrayBuffer()))["word/document.xml"]);
  for (const note of idle.after) assert.ok(word.includes(note), note);
  assert.ok(!word.includes("<w:tbl>"));
});
test("Gemeinsames Zählblatt mit erfasstem Betrag lässt unbekannte Stückzahlen leer", () => {
  const count = row(
    "count",
    {
      Phase: "Ende",
      Amount: 12345,
      Fields: { countScope: "all", countMode: "amount" },
    },
    "gesamt",
  );
  const sheet = tablesFor(7, {}, [count], count.ID, {});
  assert.match(sheet.intro, /All wallets/);
  assert.match(sheet.after[0], /123,45/);
  assert.ok(
    sheet.blocks[0].rows.every((line) => line[3] === "" && line[4] === ""),
  );
});
test("Überweisungsbezug bleibt bei Altbestand verwendbar und folgt bei Originalen der zugeteilten Nummer", () => {
  const bill = { Label: "Übungsforderung" };
  assert.equal(invoiceReference(bill), bill.Label);
  assert.equal(invoiceReference(bill, 73), "Rechnung 73");
  assert.equal(invoiceReference({ ...bill, Reference: "ALT-1" }, 73), "ALT-1");
  assert.equal(
    invoiceReference({ ...bill, Fields: { paymentRef: "  FEST-1 " } }, 73),
    "FEST-1",
  );
});
test("100 EUR Zusage, 40 EUR Zahlung und eine dokumentierte Übergabe haben getrennte Zustände", () => {
  const claim = row(
    "sponsorship",
    { Label: "Übungsforderung", Amount: 10000, Fields: { pledge: "Zugesagt" } },
    "s1",
  );
  const payment = row("payment", { Amount: 4000, Reference: "s1" }, "p1");
  const issued = row(
    "original",
    { Number: 32001, Reference: "s1" },
    "original:s1",
  );
  const receipt = row("dispatch", {
    Reference: issued.ID,
    Status: "Extern übergeben",
  });
  const records = [claim, payment, issued, receipt];
  const [status] = sponsorshipStatus(records);
  assert.deepEqual(
    [
      status.pledge,
      status.paid,
      status.outstanding,
      status.originals[0].dispatch,
    ],
    ["Zugesagt", 4000, 6000, "Extern übergeben"],
  );
  const paid = [
    ...records,
    row("payment", { Amount: 6000, Reference: "s1" }, "p2"),
  ];
  assert.equal(sponsorshipStatus(paid)[0].outstanding, 0);
  const bill = tablesFor(
    0,
    { context: { "payment.reference": "ÜBUNG" } },
    paid,
    "s1",
    {},
  );
  const said = bill.closing.map((block) => block.text || "");
  assert.ok(said.includes("Betrag dankend erhalten."));
  assert.ok(!said.some((s) => s.includes("Verwendungszweck") || s.includes("Zahlbar")));
});
test("Meldejahr separat, anonyme Spende ohne Identität, fehlende Angaben sichtbar", () => {
  const rows = [
    row("contact", { Fields: { given: "Mona", family: "Muster" } }, "fiktiv"),
    row("donation", {
      Date: "2026-01-01",
      Amount: 200,
      Contact: "fiktiv",
      Status: "Anonym",
    }),
    row(
      "donation",
      {
        Date: "2025-12-11",
        Amount: 300,
        Contact: "fiktiv",
        Fields: { reporting: "2026" },
      },
      "nachtrag",
    ),
  ];
  const got = donationReport(rows, "2026");
  assert.equal(got.length, 2);
  assert.equal(got[0].person, null);
  assert.deepEqual(got[1].fehlendeAngaben, ["Date of birth"]);
  assert.equal(got[1].person.vorname, "Mona");
  assert.equal(donationReport(rows, "2025").length, 0);
});
test("Wechselgeldplanung trennt fehlenden Bestand von null und summiert Bedarf aller Taschen", () => {
  const plans = ["Nord", "Süd"].map((Wallet) =>
    row("plan", { Phase: "Anfang", Wallet, Pieces: { 500: 4 } }),
  );
  assert.equal(
    denominationNeeds(plans).find((x) => x.cent === 500).missing,
    null,
  );
  assert.deepEqual(
    denominationNeeds([...plans, row("reserve", { Pieces: { 500: 5 } })]).find(
      (x) => x.cent === 500,
    ),
    { cent: 500, need: 8, stock: 5, missing: 3 },
  );
});
test("Barergebnis ohne Gemeinkostenumlage und tatsächliche Gesamtkosten", () => {
  const rows = [
    row("bar", { Label: "Nord" }, "nord"),
    row("income", { Amount: 72000, Bar: "nord" }),
    row("card", { Amount: 28000, Bar: "nord" }),
    row("expense", { Amount: 35000, Bar: "nord" }),
    row("outlay", { Amount: 8000, Bar: "nord" }),
    row("fee", { Amount: 500, Bar: "nord" }),
    row("expense", { Amount: 20000 }),
  ];
  const spec = tablesFor(8, { event: "Übungsfest" }, rows, null, {
    bar: "nord",
  });
  assert.match(spec.blocks[0].rows.at(-1)[3], /565,00/);
  assert.equal(summary(rows).result, 36500);
  const bar = rows.filter((r) => r.Data.Bar === "nord");
  assert.equal(summary(bar).ear, 64500);
  const after = [...bar, row("reimbursement", { Amount: 8000, Bar: "nord" })];
  assert.equal(summary(after).ear, 56500);
  assert.equal(summary(after).result, 56500);
});
test("Abschlussvertrag unterscheidet fehlendes Ist, bestätigte Null und Periodenfreigabe", () => {
  const rows = [row("opening", { Amount: 0, Date: "2026-06-01", BalanceOrder: "1" })];
  const unknown = closure(rows, false, false)["report.closing"];
  assert.equal(unknown.actual_closing_cents, null);
  assert.equal(unknown.difference_cents, null);
  const confirmed = closure(
    [...rows, row("actual", { Amount: 0, Date: "2026-06-30", BalanceOrder: "2" })],
    false,
    true,
  );
  assert.equal(confirmed["report.closing"].difference_cents, 0);
  assert.equal(confirmed["report.review"].independent_review, "not_recorded");
  assert.equal(confirmed["report.export_set"].completeness_status, "complete");
});

test("the event cash surplus includes assigned receipts exactly once", () => {
  const rows = [row("wallet-link", { Amount: 500 })];
  const statement = tablesFor(8, { event: "Practice event" }, rows, null, {});
  assert.match(statement.blocks[0].rows.at(-1)[1], /5,00/);
  assert.match(statement.blocks[0].rows.at(-1)[3], /5,00/);
  assert.match(statement.after[0], /Result after paid costs: .*5,00/);
  assert.equal(summary(rows).ear, 0);
});

test("closing comparisons require a current, unambiguous observation per account", () => {
  const a = "10000000-0000-4000-8000-000000000001";
  const b = "10000000-0000-4000-8000-000000000002";
  const day = "2026-06-05";
  let order = 0;
  const posting = (kind, account, amount, date = day) =>
    row(kind, { Account: account, Amount: amount, Date: date, BalanceOrder: String(++order) });
  const rows = [row("account", { Label: "Bank" }, a), row("account", { Label: "Cash" }, b),
    posting("opening", a, 100), posting("opening", b, 0), posting("actual", a, 100), posting("actual", b, 0)];
  const idle = rows.filter(r => r.Kind !== "opening" || r.Data.Account !== b);
  const idleActual = idle.find(r => r.Kind === "actual" && r.Data.Account === b);
  delete idleActual.Data.BalanceOrder;
  const bankLine = () => closure(idle,true,true)["report.closing"].account_lines.find(line => line.account_id === b);
  assert.equal(bankLine().actual_status, "partial");
  idleActual.Data.BalanceOrder = String(++order);
  assert.equal(bankLine().actual_status, "confirmed");
  assert.equal(bankLine().theoretical_cents, 0);
  assert.equal(bankLine().difference_cents, 0);
  const idleClosing = closure(idle, true, true);
  assert.equal(idleClosing["report.closing"].book_balance_cents, 100);
  assert.equal(idleClosing["report.export_set"].completeness_status, "complete");
  for (const extra of [posting("income", a, 50, "2026-06-06"), posting("actual", a, 200)]) {
    for (const sorted of [[...rows, extra], [extra, ...rows]]) {
      const result = closure(sorted, true, true);
      const closing = result["report.closing"];
      assert.equal(result["report.review"].status, "preparation");
      assert.equal(closing.actual_status, "partial");
      assert.equal(closing.difference_cents, null);
      assert.equal(closing.account_lines.find((line) => line.account_id === a).actual_cents, null);
      assert.equal(closing.account_lines.find((line) => line.account_id === b).difference_cents, 0);
    }
  }
});

test("period statements and evidence exclude future accounts and later postings", async () => {
  const bank = "10000000-0000-4000-8000-000000000004";
  const date = "2026-02-01";
  const records = [
    row("account", { Label: "Operating account" }, bank),
    row("wallet", { Label: "Earlier wallet", Date: "2026-01-01" }, "old-wallet"),
    row("actual", { Label: "Wallet observation", Account: "old-wallet", Amount: 0, Date: date, BalanceOrder: "4" }),
    row("account", { Label: "March account", Date: "2026-03-01" }, "march"),
    row("period", { Label: "February", Date: date, To: "2026-02-28" }, "feb"),
    row("opening", { Label: "Opening bank balance", Account: bank, Amount: 875, Date: date, BalanceOrder: "1" }),
    row("actual", { Label: "Bank observation", Account: bank, Amount: 875, Date: date, BalanceOrder: "2" }),
    row("income", { Account: bank, Amount: 5200, Date: "2026-03-01", BalanceOrder: "3" }),
  ];
  const table = tablesFor(9, { event: "Exercise" }, records, "", { period: "feb", accounts: true });
  const [line] = table.blocks[0].rows;
  assert.equal(line[0], "Operating account");
  assert.match(line[1], /8,75/);
  assert.equal(line[1], line[2]);
  assert.match(line[3], /0,00/);
  assert.deepEqual(table.blocks[0].rows.map(r => r[0]), ["Operating account", "Earlier wallet"]);
  const workspace = {event: {Name: "Exercise", Accounts: true}, ops: [], conflicts: []};
  const context = exportContext(9, workspace, records, {period: "feb"});
  const balance = context["report.closing"];
  assert.equal(balance.actual_closing_cents, 875);
  const selected = records.filter(r => r.Data.Date >= date && r.Data.Date <= "2026-02-28");
  const archive = await evidence(workspace, selected, {}, {period: "feb", ends: "2026-02-28", accountDefinitions: records});
  const files = unzipSync(new Uint8Array(await archive.arrayBuffer()));
  assert.deepEqual(JSON.parse(strFromU8(files["manifest.json"])).reconciliation, balance);
});

test("closing templates accept provisional and stale observations for legacy wallet IDs", () => {
  const validator = new Ajv({ strict: false });
  addFormats(validator);
  const validate = validator.compile(schemas.T10);
  const account = "practice:wallet";
  const config = row("wallet", { Label: "Practice till" }, account);
  const values = [
    row("opening", { Account: account, Date: "2026-02-01", Amount: 500, BalanceOrder: "1" }),
    row("actual", { Account: account, Date: "2026-02-01", Amount: 500, BalanceOrder: "2" }),
    row("expense", { Account: account, Date: "2026-02-01", Amount: 25, BalanceOrder: "3" }),
  ];
  for (const [postings, status] of [[[], "missing"], [values.slice(0, 2), "confirmed"], [values, "partial"]]) {
    const report = closure([config, ...postings], true, false);
    const line = report["report.closing"].account_lines[0];
    assert.equal(line.account_id, account);
    assert.equal(line.actual_status, status);
    assert.equal(validate(report), true, JSON.stringify(validate.errors));
  }
  const unassigned = values.slice(0, 2).map(r => ({...r, Data: {...r.Data, Account: ""}}));
  const report = closure(unassigned, true, true);
  const [line] = report["report.closing"].account_lines;
  assert.deepEqual(line, {account_id: null, label: "Unassigned", actual_status: "confirmed",
    theoretical_cents: null, actual_cents: 500, difference_cents: null});
  assert.equal(report["report.export_set"].completeness_status, "incomplete");
  assert.equal(validate(report), true, JSON.stringify(validate.errors));
  const [printed] = tablesFor(9, {event: "Exercise"}, unassigned, "", {accounts: true}).blocks[0].rows;
  assert.equal(printed[0], "Unassigned");
  assert.match(printed[2], /5,00/);
});

test("equal and opposite postings require a new same-day observation", () => {
  const movement=(k,n,order)=>row(k,{Date:"2026-06-11",Amount:n,BalanceOrder:order});
  const values=[movement("opening",100,"1"),movement("actual",100,"2"),movement("income",25,"3"),movement("expense",25,"4")];
  assert.equal(closure(values,false,true)["report.export_set"].completeness_status,"incomplete");
  values[2].Data.Date = values[3].Data.Date = "2026-06-10";
  assert.equal(closure(values,false,true)["report.export_set"].completeness_status,"incomplete");
  values[1].Data.BalanceOrder="5";
  assert.equal(closure(values,false,true)["report.export_set"].completeness_status,"complete");
  values[2].Data.Date = "2026-06-10";
  delete values[2].Data.BalanceOrder;
  assert.equal(closure(values,false,true)["report.export_set"].completeness_status,"incomplete");
});

test("the cashbook strip repeats the overview figures and keeps an unknown balance apart from zero", () => {
  const ledger = { Name: "Practice cashbook", General: true, Accounts: false, Starts: "2026-01-01", Ends: "2026-12-31" };
  const records = [
    row("opening", { Label: "Opening", Amount: 10000, Date: ledger.Starts }),
    row("income", { Label: "Receipt", Amount: 5000, Date: "2026-02-01" }),
    row("expense", { Label: "Purchase", Amount: 1250, Date: "2026-02-02" }),
    row("sponsorship", { Label: "Receivable without cash effect", Amount: 7000, Date: "2026-02-03" }),
  ];
  const strip = balanceStrip(ledger, records);
  for (const [title, cents] of [["Opening balance", 10000], ["Income", 5000], ["Expenses", 1250], ["Net receipts", 3750], ["Book balance", 13750]])
    assert.ok(strip.includes("<dt>" + title + "</dt><dd>" + eur(cents) + "</dd>"), title);
  // The year's result stands beside the book balance, a shortfall marked as such.
  const short = balanceStrip(ledger, [...records, row("expense", { Label: "Large purchase", Amount: 9000, Date: "2026-02-04" })]);
  assert.ok(short.includes('<div class="negative"><dt>Shortfall</dt><dd>' + eur(-5250) + "</dd>"), short);
  assert.ok(overview(ledger, records, 0, 0, true).includes("<span>Book balance</span><strong>" + eur(13750) + "</strong>"));
  const unopened = balanceStrip(ledger, records.slice(1));
  assert.ok(unopened.includes('<dt>Book balance</dt><dd><span class="unknown">Pending</span></dd>'));
  assert.ok(unopened.includes('<dt>Opening balance</dt><dd><span class="unknown">Pending</span></dd>'));
  assert.ok(!unopened.includes(eur(0)));
});

test("the closing reconciliation calls only a recorded zero difference balanced", () => {
  const event = { Name: "Practice cashbook", General: true, Accounts: false, Starts: "2026-01-01", Ends: "2026-12-31" };
  const opening = row("opening", { Label: "Opening", Amount: 10000, Date: event.Starts, BalanceOrder: "1" });
  const actual = (Amount) => row("actual", { Label: "Counted", Amount, Date: event.Ends, BalanceOrder: "2" });
  const render = (entries) => closingChecklist({ event, closed: false }, entries, "2026", "", true, true);
  const missing = render([opening]);
  assert.ok(missing.includes('data-label="Actual balance"><span class="unknown">Not recorded</span>'));
  assert.ok(missing.includes('data-label="Difference"><span class="unknown">Pending</span>'));
  assert.ok(!missing.includes("Balanced"));
  assert.match(render([opening, actual(10000)]), /data-label="Difference">[^<]*0,00 <span class="st ok">.*Balanced/);
  const short = render([opening, actual(9000)]);
  assert.ok(short.includes("Shortfall") && !short.includes("Balanced"));
  const balanced = closure([opening, actual(10000)], false, false)["report.closing"];
  assert.match(closingVerdict([], balanced), /No blocking checks/);
  const blocked = closingVerdict([{ Area: "payments", Message: "Resolve outstanding receivables first." }], balanced);
  assert.match(blocked, /Closing is not possible yet: 1 blocking check</);
  assert.ok(blocked.includes("A balanced total does not replace the other checks."));
});

test("the closing names incoming invoices still unpaid without counting them as a check", () => {
  const event = { Name: "Practice cashbook", General: true, Accounts: false, Starts: "2026-01-01", Ends: "2026-12-31" };
  const bill = (ID, Amount, due) => row("bill", { Label: "Hose <" + ID + ">", Amount, Date: "2026-05-02", Fields: due ? { due } : {} }, ID);
  const payment = (of, Amount) => row("expense", { Label: "Paid", Amount, Date: "2026-06-02", Fields: { bill: of } }, "paid-" + of);
  const records = [bill("late", 48000, "2026-06-01"), payment("late", 30000), bill("plain", 12000), bill("settled", 5000, "2026-06-01"), payment("settled", 5000)];
  const render = (entries, closed) => closingChecklist({ event, closed }, entries, "2026", "", true, true).split("<h3>Incoming invoices to pay</h3>")[1].split("<h3")[0];
  const open = render(records, false);
  assert.match(open, /They do not stop the closing\./);
  assert.match(open, /Hose &lt;late&gt;.* · Due 01\/06\/2026 · open €\s180,00/);
  assert.match(open, /Hose &lt;plain&gt;.* · No due date · open €\s120,00/);
  assert.ok(!open.includes("settled"));
  // Closed, the hint for the closing is gone; the invoices stay named.
  assert.ok(!render(records, true).includes("stop the closing") && render(records, true).includes("late"));
  assert.equal(render([], false), "<p>None recorded in this workspace.</p>");
  assert.match(unpaidBillsNote(records), /Incoming invoices to pay: 2 · €\s300,00</);
  assert.equal(unpaidBillsNote(records.slice(3)), "");
});

test("the closing reconciliation withholds the book balance while two openings compete", () => {
  const event = { Name: "Practice cashbook", General: true, Accounts: false, Starts: "2026-01-01", Ends: "2026-12-31" };
  const opening = (Amount, ID) => row("opening", { Label: "Opening", Amount, Date: event.Starts, BalanceOrder: "1" }, ID);
  const render = (entries) => closingChecklist({ event, closed: false }, entries, "2026", "", true, true);
  // One opening is the book balance; the cashbook strip and the closing table agree on it.
  assert.ok(render([opening(10000, "a")]).includes('data-label="Book balance">' + eur(10000)));
  const doubled = [opening(10000, "a"), opening(2500, "b")];
  const table = render(doubled);
  assert.ok(table.includes('data-label="Book balance"><span class="unknown">Pending</span>'));
  assert.ok(!table.includes(eur(12500)), "The sum of two openings is not a book balance.");
  assert.ok(balanceStrip(event, doubled).includes('<dt>Book balance</dt><dd><span class="unknown">Pending</span></dd>'));

  // With accounts, every line waits as well: the strip hides its lines in the same state.
  const ledger = { ...event, Accounts: true };
  const perAccount = closingChecklist(
    { event: ledger, closed: false },
    [
      row("account", { Label: "Cash till", Date: "2025-12-15" }, "till"),
      row("opening", { Label: "Opening", Account: "till", Amount: 10000, Date: ledger.Starts, BalanceOrder: "1" }, "a"),
      row("opening", { Label: "Opening", Account: "till", Amount: 2500, Date: ledger.Starts, BalanceOrder: "2" }, "b"),
    ],
    "2026",
    "",
    true,
    true,
  );
  assert.ok(!perAccount.includes(eur(12500)));
  assert.ok(!perAccount.includes('data-label="Book balance">' + eur(0)));
});

test("the wallet table names wallets whose closing count is missing while others are counted", () => {
  const wallet = (id) => row("wallet", { Label: "Wallet " + id }, id);
  const closing = (id) => ({ Kind: "count", Data: { Wallet: id, Phase: "Ende", Amount: 5000, Date: "2026-06-01" } });
  assert.ok(
    walletTable([wallet("a"), wallet("b"), closing("a")]).includes(
      'Closing count pending for 1 of 2 wallets:</strong> <span translate="no">Wallet b</span>. <span>Cash takings',
    ),
  );
  assert.doesNotMatch(walletTable([wallet("a"), wallet("b")]), /Closing count pending/);
  assert.doesNotMatch(walletTable([wallet("a"), wallet("b"), closing("a"), closing("b")]), /Closing count pending/);
});

test("the closing check names each posting after the observed balance and offers to confirm it again", () => {
  const end = "2042-06-14", later = "2042-06-16";
  const records = [
    row("opening", { Date: "2042-06-13", Label: "Opening cash", Amount: 10000, BalanceOrder: "1" }),
    row("income", { Date: end, Label: "Ticket sales", Amount: 50000, BalanceOrder: "2" }, "in-1"),
    row("count", { Date: end, Phase: "Ende", Wallet: "w-1", Amount: 40000 }, "count-1"),
    row("count", { Date: end, Phase: "Ende", Wallet: "w-2", Amount: 20000 }, "count-2"),
    row("actual", { Date: end, Label: "Observed cash", Amount: 60000, BalanceOrder: "3" }),
    row("fee", { Date: later, Label: "Card fee", Amount: 350, BalanceOrder: "4" }, "fee-1"),
  ];
  assert.equal(closingCountTotal(records), 60000, "the suggestion is the sum of the closing counts");
  // A wallet without its closing count leaves the suggestion open; a count of zero is one.
  const wallets = ["w-1", "w-2", "w-3"].map((id) => row("wallet", { Label: "Wallet " + id }, id));
  assert.equal(closingCountTotal([...records, ...wallets]), null);
  assert.equal(closingCountTotal([...records, ...wallets, row("count", { Date: end, Phase: "Ende", Wallet: "w-3", Amount: 0 }, "count-3")]), 60000);
  const late = latePostings(records, false);
  assert.deepEqual(late.map((l) => l.row.ID), ["fee-1"]);
  assert.equal(late[0].actual.ID, "actual");
  const issue = { Area: "balances", Message: "Confirm the observed balance again after the final posting." };
  const shown = closingIssues([issue], { General: false }, [], "Write", late, true);
  assert.match(shown, /16\/06\/2042/);
  assert.match(shown, /Card fee/);
  assert.match(shown, /3\.50|3,50/);
  assert.match(shown, /data-act="reconfirmActual"/);
  assert.doesNotMatch(closingIssues([issue], { General: false }, [], "Read", late, false), /reconfirmActual/);
  // Once confirmed after the fee, nothing is late any more.
  const confirmed = records.map((r) => (r.Kind === "actual" ? row("actual", { ...r.Data, Date: later, BalanceOrder: "5" }) : r));
  assert.deepEqual(latePostings(confirmed, false), []);
  // A posting recorded after the confirmation is late even when dated before it.
  const backdated = [...confirmed, row("expense", { Date: end, Label: "Cups", Amount: 500, BalanceOrder: "6" }, "out-1")];
  assert.deepEqual(latePostings(backdated, false).map((l) => l.row.ID), ["out-1"]);
  // An observed balance recorded before the order of postings was traced is
  // confirmed again from the same check.
  const legacy = records.map((r) => (r.Kind === "actual" ? row("actual", { ...r.Data, BalanceOrder: undefined }) : r));
  assert.equal(untracedObservation(legacy)?.ID, "actual");
  assert.equal(untracedObservation(records), undefined);
  const untraced = { Area: "balances", Message: "Reconfirm the observed balance before closing." };
  assert.match(closingIssues([untraced], { General: false }, [], "Write", [], true), /data-act="reconfirmActual"/);
  assert.doesNotMatch(closingIssues([untraced], { General: false }, [], "Read", [], false), /reconfirmActual/);
});
test("an observed balance within a period stays with it once later postings need one", () => {
  const observed = row("actual", { Date: "2042-01-31", Amount: 100 }), january = [{ Starts: "2042-01-01", Ends: "2042-01-31" }];
  assert.equal(staysInPeriod(observed, "2042-02-03", january), true);
  assert.equal(staysInPeriod(observed, "2042-01-31", january), false);
  assert.equal(staysInPeriod(observed, "2042-02-03", []), false);
  assert.equal(staysInPeriod(observed, "2042-02-03", [{ Starts: "2042-02-01", Ends: "2042-02-28" }]), false);
});
test("a price is approved by the server's rule", async () => {
  const { priceIssue } = await import("../web/domain.js");
  const price = (Unit, Fields = {}, Category = "Getränke") => priceIssue({ Unit, Category, Fields });
  const settle = "Record the conflicting sources separately, select the unit to use and explain the decision.";
  assert.equal(price("0,5 l"), "");
  assert.equal(price(" "), "Confirm the unit and product range before approval.");
  assert.equal(price("0,5 l", {}, ""), "Confirm the unit and product range before approval.");
  assert.equal(price("0,5 l", { unitA: "0,5 L", unitB: "0,5 l" }), "");
  assert.equal(price("0,5 l", { unitA: "0,5 l", unitB: "0,3 l" }), settle);
  assert.equal(price("0,5 l", { unitA: "0,5 l", unitB: "0,3 l", unitReason: " äää " }), settle);
  assert.equal(price("0,5 l", { unitA: "0,5 l", unitB: "0,3 l", unitReason: "Preisliste" }), "");
  assert.equal(price("0,5 l / 0,3 l", { unitA: "0,5 l", unitB: "0,3 l", unitReason: "Preisliste" }), settle);
  assert.equal(price("0,02 cl", { unitReason: "Preisliste" }), settle);
});
test("a year closed in parts counts its first opening and its last observed balance", async () => {
  const { differingBalances, standingBalances } = await import("../web/domain.js");
  const { closure } = await import("../web/context.js");
  const { openingState } = await import("../web/balances.js");
  let order = 0;
  const entry = (kind, Date, Amount, more = {}) => row(kind, { Date, Amount, Label: kind, Account: "till", BalanceOrder: String(++order), ...more }, kind + Date);
  const records = [
    row("account", { Label: "Till" }, "till"),
    entry("opening", "2042-01-01", 50000), entry("income", "2042-01-20", 2500), entry("actual", "2042-01-31", 52500),
    entry("opening", "2042-02-01", 52500), entry("expense", "2042-02-01", 500), entry("actual", "2042-12-31", 52000),
  ];
  for (const accounts of [false, true]) {
    assert.deepEqual(standingBalances(records, accounts).map((r) => r.ID), ["till", "opening2042-01-01", "income2042-01-20", "expense2042-02-01", "actual2042-12-31"]);
    const report = closure(records, accounts, true)["report.closing"];
    assert.deepEqual([report.book_balance_cents, report.actual_closing_cents, report.difference_cents], [52000, 52000, 0]);
    const state = openingState({ Accounts: accounts, General: true }, records);
    assert.deepEqual([state.start, state.duplicate, state.contradicting.size], [50000, false, 0]);
    assert.deepEqual(latePostings(records, accounts), []);
    // Two of the same day still keep the balance open.
    const twice = openingState({ Accounts: accounts, General: true }, [...records, entry("opening", "2042-01-01", 100)]);
    assert.deepEqual([twice.start, twice.duplicate, ...twice.contradicting], [null, true, accounts ? "till" : "total"]);
  }
  // A balance within the year that differs from the book leaves it open.
  for (const accounts of [false, true])
    for (const [i, amount] of [[3, 52400], [4, 52600]]) {
      const wrong = records.map((r, j) => (j === i ? { ...r, Data: { ...r.Data, Amount: amount } } : r));
      const report = closure(wrong, accounts, true);
      assert.deepEqual([report["report.closing"].actual_status, report["report.closing"].difference_cents, report["report.export_set"].completeness_status], ["partial", null, "incomplete"]);
      assert.equal(openingState({ Accounts: accounts, General: true }, wrong).duplicate, i === 4);
    }
  // A move between accounts counts on both, and not at all for the total.
  const moved = [...records, entry("transfer", "2042-01-10", 300, { To: "bank" })];
  assert.deepEqual([differingBalances(moved, false), differingBalances(moved, true).map((r) => r.ID)], [[], ["actual2042-01-31", "opening2042-02-01"]]);
  // Another account's balances are its own.
  const bank = entry("opening", "2042-03-01", 700, { Account: "bank" });
  assert.ok(standingBalances([...records, bank], true).includes(bank));
  assert.ok(!standingBalances([...records, bank], false).includes(bank));
  // Only the account whose own contradict each other is open; the total is as well.
  for (const wrong of [entry("opening", "2042-01-01", 100), entry("opening", "2042-06-01", 100)]) {
    const mixed = openingState({ Accounts: true, General: true }, [...records, bank, wrong]);
    assert.deepEqual([mixed.start, [...mixed.contradicting]], [null, ["till"]]);
  }
});
test("wallets are listed as people count them", async () => {
  const { walletDirectory } = await import("../web/wallet-catalog.js");
  const names = ["Kassa 10", "Kassa 2", "kassa 1"];
  const table = walletTable(names.map((Label, i) => row("wallet", { Label }, "w-" + i)));
  const order = (html) => names.map((n) => [n, html.indexOf(">" + n + "<")]).sort((a, b) => a[1] - b[1]).map(([n]) => n);
  assert.deepEqual(order(table), ["kassa 1", "Kassa 2", "Kassa 10"]);
  const directory = walletDirectory(names.map((Name, i) => ({ ID: "c-" + i, Name, Active: true })), false);
  assert.deepEqual(order(directory), ["kassa 1", "Kassa 2", "Kassa 10"]);
});

test("an event starts at zero only over its whole history", () => {
  const row = (Kind, Amount, Date, BalanceOrder) => ({ ID: Kind + Date, Kind, Data: { Amount, Date, BalanceOrder } });
  const counted = row("actual", 0, "2040-05-31", "2");
  const zero = closure([counted], false, false, [counted], undefined, true)["report.closing"];
  assert.equal(zero.book_balance_cents, 0);
  assert.equal(zero.actual_status, "confirmed");
  assert.equal(zero.difference_cents, 0);
  // Over part of the history, as in a reporting period, the start is unknown.
  assert.equal(closure([counted], false, false, [counted], "2040-05-31", false)["report.closing"].book_balance_cents, null);
  // An opening balance is the start, also with the zero start allowed.
  const opened = closure([row("opening", 100, "2040-05-01", "1"), row("actual", 100, "2040-05-31", "2")], false, false, undefined, undefined, true)["report.closing"];
  assert.equal(opened.book_balance_cents, 100);
});

test("a period starts at zero only where nothing the balance counts lies before it", () => {
  const row = (Kind, Date, Amount = 100) => ({ Kind, Data: { Date, Amount } });
  const move = [row("transfer", "2026-05-01"), row("income", "2026-05-20")];
  assert.equal(zeroStart(true, [], undefined, false), false, "the general cashbook needs its own opening");
  assert.equal(zeroStart(false, move, undefined, false), true, "the whole event starts at zero");
  assert.equal(zeroStart(false, move, "2026-05-15", false), true, "a move leaves the total alone");
  assert.equal(zeroStart(false, move, "2026-05-15", true), false, "a move changes an account");
  assert.equal(zeroStart(false, [row("income", "2026-05-01")], "2026-05-15", false), false);
  assert.equal(zeroStart(false, [row("income", "")], "2026-05-15", false), false, "undated counts as before");
  assert.equal(zeroStart(false, [{ Kind: "income", Data: { Date: "2026-05-01" } }], "2026-05-15", false), true, "no amount, no history");
});
test("the cash report lists the bookings without a column of names, and the audit ends with every account and its balance on the day", async () => {
  const { cashReport } = await import("../web/cash-report.js");
  const { unzlibSync } = await import("fflate");
  const text = async (report) => {
    const raw = Buffer.from(await (await cashReport(report)).arrayBuffer()).toString("latin1");
    let out = "";
    for (const m of raw.matchAll(/stream\r?\n/g)) {
      const start = m.index + m[0].length;
      try {
        out += Buffer.from(unzlibSync(Buffer.from(raw.slice(start, raw.indexOf("endstream", start)), "latin1"))).toString("latin1");
      } catch {
        // A stream that is not compressed.
      }
    }
    return out;
  };
  const base = {
    title: "Cash audit Practice", subtitle: "Bookings up to 30.06.2026", organization: "Practice brigade", logo: "",
    openingHeading: "Opening balance on 01.01.2026", openings: [{ label: "Practice cash", amount: "€ 100,00" }],
    opening: { label: "Opening balance", amount: "€ 100,00" },
    lines: [
      { number: 2, date: "2026-03-01", partner: "", text: "Practice collection", out: "", in: "€ 50,00" },
      { number: 3, date: "2026-03-02", partner: "Practice supplier", text: "Practice hoses, of which the text is a good deal longer than its column in the report is wide - Equipment", out: "€ 0,00", in: "" },
    ],
    totals: { out: "€ 0,00", in: "€ 50,00" }, result: { label: "Profit", amount: "€ 50,00" },
    closingHeading: "Balance on 30.06.2026", closings: [], closing: { label: "Book balance", amount: "€ 150,00" },
    note: "", audit: { names: ["", ""], place: "", date: "2026-06-30" },
  };
  const plain = await text({ ...base, accounts: null });
  const printed = [...plain.matchAll(/\((.*?)\) Tj/g)].map(([, text]) => text), words = printed.join(" ");
  // The brigade wants these columns and no other: neither "Invoice" nor whom a booking is with.
  const head = printed.indexOf("No.");
  assert.deepEqual(printed.slice(head, head + 5), ["No.", "Date", "Subject", "Expenses", "Income"]);
  assert.doesNotMatch(words, /Invoice|Practice supplier/);
  // A long text goes on in the next line and loses no word.
  assert.ok(words.includes(base.lines[1].text), words);
  // Line breaks of its own do not make its row taller than a page.
  const broken = await text({ ...base, accounts: null, lines: [{ ...base.lines[0], text: "a\n".repeat(80) }] });
  assert.equal([...broken.matchAll(/\((a[a ]*)\) Tj/g)].map(([, part]) => part.trim()).join(" "), Array(80).fill("a").join(" "));
  assert.ok([...broken.matchAll(/\((a[a ]*)\) Tj/g)].length < 6);
  assert.doesNotMatch(plain, /Balances per account/);
  const audited = await text({
    ...base,
    accounts: {
      heading: "Balances per account", current: "Balance on 30.06.2026",
      rows: [{ label: "Practice cash", opening: "€ 60,00", current: "€ 80,00" }, { label: "Practice bank", opening: "€ 40,00", current: "€ 69,00" }],
      total: { opening: "€ 100,00", current: "€ 149,00" }, book: "€ 150,00", difference: "-€ 1,00",
    },
  });
  for (const shown of ["Balances per account", "Practice bank", "69,00", "149,00", "Difference to the book balance"])
    assert.ok(audited.includes(shown), "The audit report shows " + shown);
});

test("a PDF still being made when the sign-in ends reaches nobody", async (t) => {
  const shown = [], opened = [];
  const stub = (name, value) => {
    const had = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => (had ? Object.defineProperty(globalThis, name, had) : delete globalThis[name]));
  };
  stub("navigator", { pdfViewerEnabled: true });
  stub("matchMedia", () => ({ matches: false }));
  stub("addEventListener", () => {});
  stub("removeEventListener", () => {});
  // A file saved instead would go through a link of the page.
  stub("document", { createElement: () => ({ click: () => shown.push("saved") }) });
  stub("window", { open: () => {
    const tab = { closed: false, document: { body: {} }, location: { replace: (url) => shown.push(url) }, close: () => (tab.closed = true) };
    opened.push(tab);
    return tab;
  } });
  const { pdfTab, laterDownload, closePDFs } = await import("../web/files.js");
  const first = pdfTab("Waiting"), waiting = pdfTab("Waiting"), save = laterDownload();
  first.show(new Blob(["%PDF-"]), "first.pdf");
  first.drop();
  assert.equal(shown.length, 1);
  assert.deepEqual(opened.map((tab) => tab.closed), [false, false]);
  closePDFs();
  waiting.show(new Blob(["%PDF-"]), "late.pdf");
  waiting.drop();
  save(new Blob(["%PDF-"]), "late.pdf");
  assert.deepEqual(opened.map((tab) => tab.closed), [true, true]);
  assert.equal(shown.length, 1);
  // The next sign-in's PDF is shown again.
  pdfTab("Waiting").show(new Blob(["%PDF-"]), "next.pdf");
  assert.equal(shown.length, 2);
  closePDFs();
});
