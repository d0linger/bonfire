// The bookings as the rows of the annual report: copied, and as Excel files.
// Every name and amount here is invented.
import assert from "node:assert/strict";
import test from "node:test";
import { copiedRows, reportLines, sumOf } from "../web/booking-rows.js";
import { journalNumbers } from "../web/exchange.js";
import { bookingSheet, yearlyReport } from "../web/report-sheet.js";
import { sheetOf } from "./sheet.mjs";

const row = (ID, Kind, Date, Amount, Data = {}) => ({ ID, Kind, Data: { Label: ID, Date, Amount, ...Data } });
const all = [
  row("open", "opening", "2043-01-01", 842000),
  { ID: "firm", Kind: "contact", Data: { Label: "Pump Works Ltd" } },
  row("dues", "income", "2043-02-05", 19000, { Category: "Members" }),
  row("fuel", "expense", "2043-01-19", 9500, { Fields: { issuer: "Filling station" } }),
  row("bill", "bill", "2043-02-01", 36000, { Contact: "firm" }),
  row("part", "expense", "2043-02-20", 12000, { Fields: { bill: "bill" } }),
  row("move", "transfer", "2043-02-21", 5000),
  row("gift", "donation", "2043-03-01", 2500, { Status: "Anonym", Contact: "firm" }),
  row("claim", "sponsorship", "2043-03-02", 70000, { Contact: "firm" }),
  row("late", "fee", "2043-03-03", 310),
];
const numberOf = new Map(journalNumbers(all).map(({ row: r, number }) => [r.ID, number]));
const lines = (chosen = all) => reportLines(chosen, { numberOf, all, wording: (r) => r.Data.Label });

test("the rows are the bookings that moved money, by number, with whom each was", () => {
  assert.deepEqual(lines([...all].reverse()).map((l) => [l.number, l.date, l.partner, l.text, l.out, l.in]), [
    [2, "2043-01-19", "Filling station", "fuel", 9500, null],
    [4, "2043-02-05", "", "dues", null, 19000],
    [5, "2043-02-20", "Pump Works Ltd", "part", 12000, null],
    // An anonymous donor stays unnamed.
    [7, "2043-03-01", "", "gift", null, 2500],
    [9, "2043-03-03", "", "late", 310, null],
  ]);
  assert.deepEqual([sumOf(lines(), "out"), sumOf(lines(), "in")], [21810, 21500]);
  // One taken back holds no line.
  assert.deepEqual(lines([row("gone", "income", "2043-02-05", 1, { Retired: true }), row("undated", "income", "", 1)]), []);
});

test("copied rows fall into the columns of a spreadsheet and hold no formula", () => {
  const one = (partner, text, out, income = null) => ({ number: 7, date: "2043-03-05", partner, text, out, in: income });
  const cells = (line) => copiedRows([line]).split("\t");
  assert.deepEqual(cells(one("Pump Works Ltd", "Seals", 123450)), ["7", "05.03.2043", "Pump Works Ltd", "Seals", "1234,50", ""]);
  assert.deepEqual(cells(one("", "Refund", null, -505)), ["7", "05.03.2043", "", "Refund", "", "-5,05"]);
  // A tab or a new line inside a text would start another cell.
  assert.deepEqual(cells(one(" A\tB\r\nC ", "=SUM(A1)", 0)), ["7", "05.03.2043", "A B C", "'=SUM(A1)", "0,00", ""]);
  // Nor may a quotation mark swallow the cells after it.
  assert.equal(cells(one("", '"Fete" till', 1))[3], '"""Fete"" till"');
  assert.equal(cells(one("", 'Till "Fete"', 1))[3], 'Till "Fete"');
  assert.equal(copiedRows(lines()).split("\r\n").length, 5);
});

const opened = async (blob) => sheetOf(await blob.arrayBuffer());
// Calculates every formula again, as Excel does once a cell is changed.
const calculated = (cells) => {
  const value = (at) => (cells.get(at)?.f ? result(cells.get(at).f) : cells.get(at)?.v ?? "");
  const range = (from, to) => Array.from({ length: to.slice(1) - from.slice(1) + 1 }, (_, i) => value(from[0] + (Number(from.slice(1)) + i)));
  const numbers = (list) => list.filter((v) => typeof v === "number");
  const known = {
    value, range, SUM: (list) => numbers(list).reduce((n, v) => n + v, 0), COUNT: (list) => numbers(list).length, COUNTBLANK: (list) => list.filter((v) => v === "").length,
    ROUND: (n, digits) => Math.round(n * 10 ** digits) / 10 ** digits, IF: (test, yes, no) => (test ? yes : no), OR: (...tests) => tests.some(Boolean),
  };
  const result = (f) => new Function(...Object.keys(known), "return " + f
    .replace(/([A-F]\d+):([A-F]\d+)/g, 'range("$1","$2")').replace(/(?<!")\b([A-F]\d+)\b(?!")/g, 'value("$1")').replace(/(?<![<>])=/g, "=="))(...Object.values(known));
  return value;
};
const report = (more = {}) => ({
  title: "Yearly report 2043", organization: "Practice brigade", logo: "", starts: "2043-01-01", asOf: "2043-12-31", opening: 842000, lines: lines(),
  accounts: [{ label: "Savings", opening: 500000, current: 500000 }, { label: "Bank", opening: 342000, current: 341590 }],
  audit: { names: ["Karl Winter", ""], place: "Practice town", date: "2044-01-15" }, ...more,
});

test("the yearly report adds up in Excel as it does in BONFIRE", async () => {
  const { cells, find, right, part } = await opened(yearlyReport(report(), { language: "de" }));
  const value = calculated(cells), formulas = [...cells].filter(([, c]) => c.f);
  assert.equal(formulas.length, 8);
  for (const [at, { v }] of formulas) assert.equal(value(at), v, at + " holds another value than its formula gives");
  assert.deepEqual([right("Kassastand am 01.01.2043").v, right("Summe").v, cells.get("E" + find("Summe").slice(1)).v], [8420, 215, 218.1]);
  assert.deepEqual([right("Verlust").v, right("Kassastand am 31.12.2043").v, right("Buchbestand").v], [-3.1, 8415.9, 8416.9]);
  assert.equal(right("Differenz zum Buchbestand").v, -1);
  assert.deepEqual(["A", "B", "C", "D", "E", "F"].map((letter) => cells.get(letter + find("Nr.").slice(1)).v), ["Nr.", "Datum", "Rechnung", "Betreff", "Ausgaben", "Einnahmen"]);
  // Dates are dates, 19 January 2043, and written the German way.
  assert.equal(cells.get("B" + (Number(find("Nr.").slice(1)) + 1)).v, 52250);
  assert.match(part("xl/styles.xml"), /formatCode="dd\\\.mm\\\.yyyy"/);
  // Every printed page repeats the captions.
  assert.match(part("xl/workbook.xml"), new RegExp("Print_Titles[^>]*>&apos;Yearly report 2043&apos;!\\$" + find("Nr.").slice(1) + ":"));
  assert.ok(find("Practice town, 15.01.2044") && find("Karl Winter") && find("Kassenprüfer"));
});

test("a balance not stated stays empty, and the sums follow once it is typed", async () => {
  const accounts = [{ label: "Savings", opening: 500000, current: 500000 }, { label: "Bank", opening: 342000, current: null }];
  const { cells, find, right } = await opened(yearlyReport(report({ accounts }), { language: "en" }));
  const value = calculated(cells), at = (text) => "F" + find(text).slice(1);
  assert.deepEqual([right("Cash balance on 2043-12-31").v, right("Difference to the book balance").v, right("Book balance").v], ["", "", 8416.9]);
  assert.deepEqual([value(at("Cash balance on 2043-12-31")), value(at("Difference to the book balance"))], ["", ""]);
  const bank = "F" + (Number(at("Cash balance on 2043-12-31").slice(1)) - 1);
  assert.equal(cells.get(bank), undefined);
  cells.set(bank, { v: 3416.9 });
  assert.deepEqual([value(at("Cash balance on 2043-12-31")), value(at("Difference to the book balance"))], [8416.9, 0]);
});

test("a balance cleared in the file leaves the sums empty instead of wrong", async () => {
  const { cells, find } = await opened(yearlyReport(report(), { language: "en" }));
  const value = calculated(cells), row = (text) => Number(find(text).slice(1));
  const sums = () => ["Cash balance on 2043-01-01", "Cash balance on 2043-12-31", "Book balance", "Difference to the book balance"].map((text) => value("F" + row(text)));
  assert.deepEqual(sums(), [8420, 8415.9, 8416.9, -1]);
  cells.delete("F" + (row("Cash balance on 2043-12-31") - 1));
  assert.deepEqual(sums(), [8420, "", 8416.9, ""]);
  // Of the opening balances what is left counts, and with none left nothing does.
  cells.delete("F" + (row("Cash balance on 2043-01-01") - 1));
  assert.deepEqual(sums(), [5000, "", 4996.9, ""]);
  cells.delete("F" + (row("Cash balance on 2043-01-01") - 2));
  assert.deepEqual(sums(), ["", "", "", ""]);
});

test("the opening balance is a sum only where the accounts add up to it", async () => {
  const apart = [{ label: "Savings", opening: 500000, current: null }, { label: "Bank", opening: null, current: null }];
  const { right } = await opened(yearlyReport(report({ accounts: apart }), { language: "en" }));
  assert.deepEqual({ ...right("Cash balance on 2043-01-01") }, { v: 8420, f: undefined });
  // Without accounts the balance on the day is what the cashbook says.
  const total = await opened(yearlyReport(report({ accounts: [] }), { language: "en" }));
  assert.equal(total.right("Cash balance on 2043-12-31").v, 8416.9);
  assert.equal(total.find("Book balance"), undefined);
  // With no opening balance known there is none either, until it is typed.
  const { cells, find, right: open } = await opened(yearlyReport(report({ accounts: [], opening: null, lines: [] }), { language: "en" }));
  assert.equal(open("Cash balance on 2043-12-31").v, "");
  cells.set("F" + find("Cash balance on 2043-01-01").slice(1), { v: 100 });
  assert.equal(calculated(cells)("F" + find("Cash balance on 2043-12-31").slice(1)), 100);
});

test("the list holds the captions, the bookings and their totals", async () => {
  const { cells, right, part } = await opened(bookingSheet({ title: "Bookings 2043/2044 [May]: a list with a rather long name", lines: lines() }, { language: "en" }));
  assert.deepEqual([cells.get("A1").v, cells.get("C2").v, cells.get("E2").v, right("Total").f], ["No.", "Filling station", 95, "SUM(F2:F6)"]);
  // The name of a sheet has at most 31 characters and none of these.
  const name = /<sheet name="([^"]*)"/.exec(part("xl/workbook.xml"))[1];
  assert.ok(name.length <= 31 && !/[:\\/?*[\]]/.test(name), name);
  const none = await opened(bookingSheet({ title: "Bookings", lines: [] }, { language: "en" }));
  assert.deepEqual({ ...none.right("Total") }, { v: 0, f: undefined });
});

test("the logo stands inside the two amount columns, whatever its shape", async () => {
  const png = (w, h) => Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), Buffer.from(Uint32Array.of(w, h).buffer).swap32(), Buffer.alloc(20)]).toString("base64");
  for (const [w, h] of [[2000, 400], [300, 900], [40, 40]]) {
    const { part, parts } = await opened(yearlyReport(report({ logo: png(w, h) }), { language: "de" }));
    const [, column, offset] = /<xdr:col>(\d)<\/xdr:col><xdr:colOff>(\d+)</.exec(part("xl/drawings/drawing1.xml")).map(Number);
    const [, wide, high] = /<xdr:ext cx="(\d+)" cy="(\d+)"/.exec(part("xl/drawings/drawing1.xml")).map(Number);
    // A column of 15 characters is 105 pixels wide, at 9525 units each.
    assert.equal((column - 4) * 105 * 9525 + offset + wide, 210 * 9525, w + " × " + h);
    assert.ok(Math.abs(wide / high - w / h) < 0.05 * (w / h) && high <= 80 * 9525, wide + " × " + high);
    assert.equal(Buffer.from(parts["xl/media/image1.png"]).toString("base64"), png(w, h));
  }
  // What is no PNG is left out.
  assert.equal((await opened(yearlyReport(report({ logo: btoa("no picture at all, but long enough to read a size") }), { language: "de" }))).parts["xl/media/image1.png"], undefined);
});
