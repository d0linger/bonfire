import assert from "node:assert/strict";
import test from "node:test";
import { bankInflow, csvLines, csvRows, emptyMark, guessMapping, lineMarks, matchLines, readStatement, statementCents, statementDate, statementRows } from "../web/bank-statement.js";
import { clipText } from "../web/domain.js";

test("bank amounts read in the ways banks write them", () => {
  const cases = {
    "1.234,56": 123456, "-1.234,56": -123456, "1234.56": 123456, "1,234.56": 123456, "12,5": 1250,
    "1.234": 123400, "+50,00": 5000, "1.234,56-": -123456, "(12,00)": -1200, "1 234,56 €": 123456,
    "1 234,56": 123456, "EUR 7,00": 700, "0,01": 1, "1.234.567,89": 123456789, "1'234.50": 123450,
  };
  for (const [raw, cents] of Object.entries(cases)) assert.equal(statementCents(raw), cents, raw);
  for (const raw of ["abc", "1.234.56", "1,2,3", "12,345,6", "-5,00-", "(-5,00)", "+5,00-", "--5,00", "-", "99999999999,00", "9".repeat(400)]) assert.throws(() => statementCents(raw), /Unreadable amount/, raw);
  assert.throws(() => statementCents(" "), /^Error: Missing amount$/);
  assert.ok(Object.is(statementCents("-0,00"), 0), "a zero has no sign");
});

test("bank dates read as ISO dates and impossible days are refused", () => {
  assert.equal(statementDate("2026-12-31"), "2026-12-31");
  assert.equal(statementDate("2026-12-31T10:15:00+01:00"), "2026-12-31");
  assert.equal(statementDate("2026-12-31T10:15:00"), "2026-12-31");
  assert.equal(statementDate("2026-12-31 23:59"), "2026-12-31");
  assert.equal(statementDate("2026-12-31+01:00"), "2026-12-31");
  // A moment counts on the day it was in Vienna.
  assert.equal(statementDate("2026-12-31T23:30:00Z"), "2027-01-01");
  assert.equal(statementDate("2026-06-30T22:30:00.123Z"), "2026-07-01");
  assert.equal(statementDate("2026-12-31T23:30:00,500Z"), "2027-01-01");
  assert.equal(statementDate("2026-12-31T23:30:00+0000"), "2027-01-01");
  assert.equal(statementDate("2026-12-31 23:30:00Z"), "2027-01-01");
  assert.equal(statementDate("2026-12-31 23:30:00"), "2026-12-31");
  assert.equal(statementDate("31.12.2026"), "2026-12-31");
  assert.equal(statementDate("1.2.26"), "2026-02-01");
  assert.equal(statementDate("05/03/2026"), "2026-03-05");
  for (const raw of ["", "31.02.2026", "2026-13-01", "12/2026", "2026-12-311", "2026-12-31x", "2026-02-31T23:30:00Z", "2026-02-29T10:00:00+01:00", "2026-12-31T25:00:00Z"]) assert.throws(() => statementDate(raw), /Unreadable date/, raw);
});

test("a CSV export reads with its separator, quotes and line breaks", () => {
  const text = '﻿Datum;Betrag;Text;"Name"\r\n01.03.2026;"-1.234,56";"Miete; März";"Synthetic ""Landlord"""\r\n\r\n02.03.2026;50,00;"two\nlines";Sponsor\n';
  const rows = csvRows(text);
  assert.deepEqual(rows, [
    ["Datum", "Betrag", "Text", "Name"],
    ["01.03.2026", "-1.234,56", "Miete; März", 'Synthetic "Landlord"'],
    ["02.03.2026", "50,00", "two\nlines", "Sponsor"],
  ]);
  assert.deepEqual(csvRows("a,b\n1,2"), [["a", "b"], ["1", "2"]]);
  // A quote left open would swallow the lines after it: the file is refused.
  assert.throws(() => csvRows('Datum;Betrag;Text\n01.03.2026;5,00;"open\n02.03.2026;7,00;Later\n'), /^Error: The statement ends inside a quoted field\.$/);
  assert.deepEqual(csvRows("a\tb\n1\t2"), [["a", "b"], ["1", "2"]]);
  const lines = csvLines(rows, { date: 0, amount: 1, text: 2, party: 3 });
  assert.deepEqual(lines.map((l) => [l.n, l.date, l.cents, l.party]), [[1, "2026-03-01", -123456, 'Synthetic "Landlord"'], [2, "2026-03-02", 5000, "Sponsor"]]);
  // Separate credit and debit columns.
  const split = csvLines([["d", "in", "out"], ["01.03.2026", "", "20,00"], ["02.03.2026", "30,00", ""]], { date: 0, amount: -1, credit: 1, debit: 2 });
  assert.deepEqual(split.map((l) => l.cents), [-2000, 3000]);
  // A bank that writes 0,00 in the other direction's column: what came in less what went out.
  const zeros = csvLines([["d", "in", "out"], ["03.03.2026", "0,00", "12,34"], ["04.03.2026", "5,00", "0,00"]], { date: 0, amount: -1, credit: 1, debit: 2 });
  assert.deepEqual(zeros.map((l) => l.cents), [-1234, 500]);
  assert.throws(() => csvLines([["d", "in", "out"], ["05.03.2026", "", ""]], { date: 0, amount: -1, credit: 1, debit: 2 }), /^Error: Missing amount in line 2$/);
  // A refusal names the line as the file counts it.
  assert.throws(() => csvLines([["d", "a"], ["01.03.2026", "1,00"], ["kein Datum", "1,00"]], { date: 0, amount: 1 }), /Unreadable date: kein Datum in line 3/);
});

test("statement lines find the bookings they stand for", () => {
  const booking = (ID, Kind, Date, Amount, more = {}) => ({ ID, Kind, Data: { Date, Amount, Label: "Synthetic", ...more } });
  const bookings = [
    booking("rent", "expense", "2026-03-01", 123456),
    booking("fee-a", "fee", "2026-03-31", 500),
    booking("fee-b", "fee", "2026-03-31", 500),
    booking("sponsor", "income", "2026-03-05", 5000, { Reference: "RE-2026-17" }),
    booking("other-income", "income", "2026-03-05", 5000),
    booking("far", "income", "2026-05-01", 7000),
    booking("wrong-way", "income", "2026-03-10", 900),
  ];
  const line = (n, date, cents, text = "", reference = "") => ({ n, date, cents, text, reference, party: "", iban: "", bankRef: "" });
  const result = matchLines(
    [
      line(1, "2026-03-02", -123456, "Miete"),
      line(2, "2026-03-31", -500, "Kontoführung"),
      line(3, "2026-03-07", 5000, "Rechnung re-2026-17 Danke"),
      line(4, "2026-03-07", 7000),
      line(5, "2026-03-10", -900),
      line(6, "2026-03-31", -500),
    ],
    bookings,
  );
  const shown = result.map((r) => [r.line.n, r.proposed?.ID ?? null, r.candidates.map((b) => b.ID)]);
  assert.deepEqual(shown, [
    // One candidate a day apart: offered, not proposed.
    [1, null, ["rent"]],
    // Two equal fees on the day: neither is proposed.
    [2, null, ["fee-a", "fee-b"]],
    // The invoice number in the text decides between equal incomes.
    [3, "sponsor", ["sponsor", "other-income"]],
    // Outside the days allowed.
    [4, null, []],
    // Money paid does not match money received.
    [5, null, []],
    [6, null, ["fee-a", "fee-b"]],
  ]);
  // A booking a line took is offered to no other line.
  const taken = matchLines([line(1, "2026-03-05", 5000, "RE-2026-17"), line(2, "2026-03-05", 5000, "RE-2026-17")], bookings);
  assert.equal(taken[0].proposed?.ID, "sponsor");
  assert.deepEqual(taken[1].candidates.map((b) => b.ID), ["other-income"]);
  assert.equal(taken[1].proposed, null);
  // Bookings already matched earlier are left out.
  assert.deepEqual(matchLines([line(1, "2026-03-01", -123456)], bookings, { taken: new Set(["rent"]) })[0].candidates, []);
  // One candidate on the very day is proposed.
  assert.equal(matchLines([line(1, "2026-03-01", -123456)], bookings)[0].proposed?.ID, "rent");
});

test("a movement between accounts counts by the side the account is on, and claims are no bank bookings", () => {
  const b = (ID, Kind, Data) => ({ ID, Kind, Data: { Date: "2026-04-01", Amount: 1000, ...Data } });
  const line = (cents) => ({ n: 1, date: "2026-04-01", cents, text: "", reference: "", party: "", iban: "", bankRef: "" });
  const toBank = b("in", "transfer", { Account: "cash", To: "bank" }), fromBank = b("out", "transfer", { Account: "bank", To: "cash" });
  assert.equal(bankInflow(toBank, "bank"), true);
  assert.equal(bankInflow(fromBank, "bank"), false);
  assert.deepEqual(matchLines([line(1000)], [toBank, fromBank], { account: "bank" })[0].candidates.map((r) => r.ID), ["in"]);
  assert.deepEqual(matchLines([line(-1000)], [toBank, fromBank], { account: "bank" })[0].candidates.map((r) => r.ID), ["out"]);
  // A provider's payout to the bank and cash taken from it to a till count
  // the same way; without accounts a payout counts by its kind.
  const payout = b("payout", "payout", { Account: "clearing", To: "bank" }), supply = b("supply", "supply", { Account: "bank", To: "till", Wallet: "till" });
  assert.deepEqual([bankInflow(payout, "bank"), bankInflow(supply, "bank"), bankInflow(payout, "")], [true, false, true]);
  assert.deepEqual(matchLines([line(1000)], [payout, supply], { account: "bank" })[0].candidates.map((r) => r.ID), ["payout"]);
  assert.deepEqual(matchLines([line(-1000)], [payout, supply], { account: "bank" })[0].candidates.map((r) => r.ID), ["supply"]);
  const claims = [b("claim", "sponsorship", {}), b("start", "opening", {}), b("private", "outlay", {})];
  assert.deepEqual(matchLines([line(1000), line(-1000)], claims).map((r) => r.candidates.length), [0, 0]);
});

test("a bank's CSV reads with the columns its header names, in either encoding", () => {
  assert.deepEqual(guessMapping(["Buchungsdatum", "Valutadatum", "Auftraggeber/Empfänger", "IBAN", "Verwendungszweck", "Betrag"]),
    { date: 0, amount: 5, credit: -1, debit: -1, text: 4, party: 2, iban: 3, reference: -1, currency: -1 });
  // A line in another currency is not read as euros; a euro column reads.
  const foreign = readStatement(new TextEncoder().encode("Datum;Betrag;Währung\n02.03.2026;5,00;EUR\n03.03.2026;50,00;USD\n"), "export.csv");
  assert.equal(foreign.lines, null);
  assert.equal(foreign.error, "Only amounts in EUR can be read: USD in line 3");
  assert.deepEqual(readStatement(new TextEncoder().encode("Datum;Betrag;Währung\n02.03.2026;5,00;eur\n"), "export.csv").lines.map((l) => l.cents), [500]);
  assert.equal(guessMapping(["Valuta", "Soll", "Haben", "Text"]).date, 0);
  // Windows-1252, as many banks still write: "Müller" with a single byte for ü.
  const latin = Uint8Array.from([..."Datum;Betrag;Name\n02.03.2026;-12,50;M"].map((c) => c.charCodeAt(0)).concat([0xfc], [..."ller\n"].map((c) => c.charCodeAt(0))));
  const read = readStatement(latin, "statement.csv");
  assert.deepEqual(read.lines.map((l) => [l.date, l.cents, l.party]), [["2026-03-02", -1250, "Müller"]]);
  // Without a date or an amount column the header waits for the user's choice.
  const unnamed = readStatement(new TextEncoder().encode("A;B\n02.03.2026;5,00\n"), "export.csv");
  assert.equal(unnamed.lines, null);
  assert.deepEqual(unnamed.header, ["A", "B"]);
  assert.deepEqual(readStatement(new TextEncoder().encode("A;B\n02.03.2026;5,00\n"), "export.csv", { date: 0, amount: 1 }).lines.map((l) => l.cents), [500]);
  // A guessed column that does not read keeps the file's columns and says why,
  // so that the credit and debit columns can be chosen instead.
  const empty = readStatement(new TextEncoder().encode("Datum;Betrag;Haben;Soll\n02.03.2026;;5,00;\n"), "export.csv");
  assert.equal(empty.lines, null);
  assert.deepEqual(empty.header, ["Datum", "Betrag", "Haben", "Soll"]);
  assert.match(empty.error, /^Missing amount in line 2$/);
  assert.deepEqual(readStatement(new TextEncoder().encode("Datum;Betrag;Haben;Soll\n02.03.2026;;5,00;\n"), "export.csv", { date: 0, amount: -1, credit: 2, debit: 3 }).lines.map((l) => l.cents), [500]);
});

test("statement lines become review rows, held back outside the year or once recorded", async () => {
  const line = (n, date, cents, text = "Synthetic payment", bankRef = "") => ({ n, date, cents, text, reference: "", party: "Sample club", iban: "", bankRef });
  const lines = [line(1, "2026-03-02", 2500), line(2, "2026-03-02", 2500), line(3, "2025-12-31", -900), line(4, "2026-04-01", -1200, "Fee", "B-1"), line(5, "2026-04-01", -1200, "Fee", "B-1")];
  const marks = await lineMarks(lines);
  // The same transfer on two accounts is two lines; without accounts the mark stays the line's own.
  const [onA, onB] = [await lineMarks(lines, "account-a"), await lineMarks(lines, "account-b")];
  assert.ok(onA.every((mark, i) => mark !== onB[i] && mark !== marks[i]));
  assert.deepEqual([marks[3], onA[3]], ["ref:B-1", "ref:account-a:B-1"]);
  // Two equal lines in one file keep apart; a later file covering the same days marks them alike.
  assert.notEqual(marks[0], marks[1]);
  assert.deepEqual(await lineMarks(lines.slice(0, 2)), marks.slice(0, 2));
  assert.equal(marks[3], "ref:B-1");
  const rows = statementRows(lines, marks, "f".repeat(64), { from: "2026-01-01", to: "2026-12-31", recorded: new Set([marks[1]]) });
  assert.deepEqual(rows.map((r) => [r.row, r.kind, r.amount, r.status]), [
    [1, "income", 2500, "Ready for review"],
    [2, "income", 2500, "Already recorded from another statement"],
    [3, "expense", 900, "Outside this fiscal year"],
    [4, "expense", 1200, "Ready for review"],
    [5, "expense", 1200, "Twice in this statement"],
  ]);
  assert.equal(rows[0].label, "Sample club · Synthetic payment");
  // A line recorded before the cashbook kept accounts is still found on an
  // account; a line recorded on another account is not.
  const legacy = statementRows(lines, onA, "f".repeat(64), { from: "2026-01-01", to: "2026-12-31", recorded: new Set([marks[0], onB[1]]), legacy: marks });
  assert.deepEqual(legacy.slice(0, 2).map((r) => [r.status, r.bank.mark, r.bank.legacy]), [
    ["Already recorded from another statement", onA[0], marks[0]],
    ["Ready for review", onA[1], marks[1]],
  ]);
  assert.equal(rows[0].bank.legacy, undefined);
  assert.equal(rows[2].raw, "-9.00");
  // A label stays within 200 characters, cut at a whole one.
  assert.equal(clipText("ü".repeat(250), 200), "ü".repeat(200));
  assert.equal(clipText("🔥🔥🔥", 2), "🔥🔥");
});

test("a statement line matches only bookings on its account, or none paid in cash", () => {
  const b = (ID, Data) => ({ ID, Kind: "expense", Data: { Date: "2026-04-01", Amount: 1000, ...Data } });
  const line = { n: 1, date: "2026-04-01", cents: -1000, text: "", reference: "", party: "", iban: "", bankRef: "" };
  const list = [b("cash", { Method: "Bar" }), b("bank", { Method: "Überweisung", Account: "giro" }), b("other", { Method: "Überweisung", Account: "savings" })];
  assert.deepEqual(matchLines([line], list)[0].candidates.map((r) => r.ID), ["bank", "other"]);
  assert.deepEqual(matchLines([line], list, { account: "giro" })[0].candidates.map((r) => r.ID), ["bank"]);
});

test("a statement line's error reads German with its line number", async () => {
  const { createTranslator } = await import("../web/i18n.js");
  const german = JSON.parse(await (await import("node:fs/promises")).readFile(new URL("../web/i18n-de.json", import.meta.url), "utf8"));
  const translate = createTranslator(german);
  const map = { date: 0, amount: 1, currency: 2 };
  for (const [line, wording] of [
    [["32.13.2026", "5,00", "EUR"], "Unlesbares Datum: 32.13.2026 in Zeile 2"],
    [["02.03.2026", "5x", "EUR"], "Unlesbarer Betrag: 5x in Zeile 2"],
    [["02.03.2026", "", "EUR"], "Betrag fehlt in Zeile 2"],
    [["02.03.2026", "5,00", "USD"], "Nur Beträge in EUR sind lesbar: USD in Zeile 2"],
  ]) {
    let message = "";
    try {
      csvLines([["Datum", "Betrag", "Währung"], line], map);
    } catch (err) {
      message = /** @type {Error} */ (err).message;
    }
    assert.equal(translate(message), wording);
  }
});

test("a line keeps its mark when its moment counts on the day in Vienna", async () => {
  const read = (date) => readStatement(new TextEncoder().encode("Datum;Betrag;Text\n" + date + ";5,00;Synthetic\n"), "export.csv").lines;
  const [late] = read("2026-06-30T22:30:00Z"), [plain] = read("2026-06-30");
  assert.deepEqual([late.date, plain.date, "written" in plain], ["2026-07-01", "2026-06-30", false]);
  assert.deepEqual(await lineMarks([late]), await lineMarks([plain]));
  assert.equal("written" in read("30.06.2026")[0], false);
});

test("a mark made of the word for a missing reference names no line", () => {
  const account = "0b6f2c1e-1111-4222-8333-444455556666";
  for (const mark of ["ref:NOTPROVIDED", "ref:" + account + ":NotProvided"]) assert.equal(emptyMark(mark), true, mark);
  // A bank's own reference may begin or end with the word.
  for (const mark of [undefined, "ref:SYN-1", "ref:NOTPROVIDED:SYN-1", "ref:SYN:NOTPROVIDED", "ref:" + account + ":SYN:NOTPROVIDED", "ref:SYN:" + account + ":NOTPROVIDED", "line:NOTPROVIDED"])
    assert.equal(emptyMark(mark), false, mark);
  // A match names the account its line was read for, or none.
  const word = "ref:NOTPROVIDED", named = "ref:" + account + ":NOTPROVIDED";
  assert.deepEqual([[word, ""], [named, account], [named, ""], [word, account]].map(([mark, readFor]) => emptyMark(mark, readFor)), [true, true, false, false]);
});
