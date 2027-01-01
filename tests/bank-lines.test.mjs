import assert from "node:assert/strict";
import test from "node:test";
import { bankBar, coverage } from "../web/bank-bar.js";
import { bookingsFor, placeLines, settledAs } from "../web/bank-lines.js";
import { unframed } from "../web/i18n.js";

// Every name, number and amount is invented.
const entry = (ID, Kind, Date, Amount, more = {}) => ({ ID, Kind, Data: { Date, Amount, Label: "Synthetic " + ID, Method: "Überweisung", ...more } });
const line = (mark, date, cents, party = "", text = "", more = {}) => ({ n: 1, mark, date, cents, party, text, reference: "", iban: "", bankRef: "", ...more });
const book = (rows, { ID = "book", General = true, compared = [], open = true } = {}) => ({ event: { ID, Name: "Workspace " + ID, General }, rows, compared, open });
const kept = (Mark, Entry, { Event = "book", Reason = "", Account = "" } = {}) => ({ Mark, Event: Entry ? Event : "", Entry, Reason, Account });
const place = (lines, books, { account = "", settled = [], elsewhere = [], refused = {}, year = { from: "2030-01-01", to: "2030-12-31" } } = {}) =>
  placeLines({ lines, year, account, books, kept: new Map(settled.map((each) => [each.Mark, each])), elsewhere, refused: new Map(Object.entries(refused).map(([mark, list]) => [mark, new Set(list)])) });
/** How each line stands, in words: its state, the booking and what it may be. */
const told = ({ places }) => places.map(({ state, booking, reason, act, fixed }) => [state, booking?.row.ID, reason, act && act.what + (act.booking ? ":" + act.booking.row.ID : ""), fixed && "fixed"].filter(Boolean).join(" "));

test("each line of a statement stands somewhere, and what the bank does not show is named", () => {
  const books = [book([
    entry("fuel", "expense", "2030-10-06", 11260, { Fields: { issuer: "Sample Fuels" } }), entry("round", "expense", "2030-10-12", 5000), entry("late", "expense", "2030-10-28", 18990),
    entry("till", "expense", "2030-10-20", 1810, { Method: "Bar" }), entry("unsaid", "expense", "2030-10-08", 2640, { Method: "" }), entry("next", "expense", "2030-11-20", 777),
  ])];
  const result = place([
    line("a", "2030-10-06", -11260, "Sample Fuels"), line("b", "2030-10-13", -5000), line("c", "2030-10-30", -2190, "Sample Bank", "Account fee"),
    line("d", "2031-01-02", -900, "Sample Bank"), line("e", "2030-10-31", 40000, "", "Bareinzahlung"), line("f", "2030-10-31", 2500, "Synthetic Giver", "Spende"),
  ], books);
  assert.deepEqual(told(result), ["in fuel", "asked round", "missing", "outside", "missing cash", "missing donation"]);
  assert.deepEqual(result.period, { since: "2030-10-06", until: "2030-10-31" });
  // Of the days of the statement within the year: a transfer it does not show, and one that does not say how it was paid. Cash and later days are no matter.
  assert.deepEqual([result.absent, result.unsaid].map((rows) => rows.map(({ ID }) => ID)), [["late"], ["unsaid"]]);
  assert.deepEqual(result.places.map(settledAs).map((each) => each && [each.Event, each.Entry, each.Reason]), [["book", "fuel", ""], null, null, null, null, null]);
});

test("what was settled counts before the rule, as long as its booking is there and states the amount", () => {
  const rows = [entry("rent", "expense", "2030-03-01", 25000), entry("other", "expense", "2030-03-20", 25000), entry("changed", "expense", "2030-03-05", 4100)];
  const lines = [line("a", "2030-03-02", -25000), line("b", "2030-03-06", -4000), line("c", "2030-03-07", -700), line("d", "2030-03-08", -800)];
  const settled = [kept("a", "other"), kept("b", "changed"), kept("c", "", { Reason: "accounts" }), kept("d", "gone")];
  const result = place(lines, [book(rows)], { settled });
  // The booking of b was corrected to another amount, the one of d deleted: both are open again.
  assert.deepEqual(told(result), ["in other", "missing", "none accounts", "missing"]);
  // A booking in a workspace that is not at hand is believed.
  assert.deepEqual(told(place([lines[0]], [book([])], { settled: [kept("a", "far", { Event: "elsewhere" })] })), ["in"]);
  // One that stands for a line of another cashbook is taken, unless an account of its own tells them apart.
  assert.deepEqual(told(place([lines[0]], [book(rows)], { elsewhere: [kept("z", "rent"), kept("y", "other")] })), ["missing"]);
  const moved = [entry("move", "transfer", "2030-03-02", 25000, { Account: "giro", To: "savings" })];
  assert.deepEqual(told(place([lines[0]], [book(moved)], { account: "giro", settled: [kept("z", "move", { Account: "savings" })] })), ["asked move"]);
  assert.deepEqual(told(place([lines[0]], [book(moved)], { account: "giro", settled: [kept("z", "move", { Account: "giro" })] })), ["missing"]);
});

test("what an import recorded keeps counting", () => {
  const imported = entry("import:abc:3", "income", "2030-03-12", 8000, { Fields: { sheet: "Bank", cell: "3", bankMark: "ref:B-3" } });
  const decided = (ID, more, Fields) => entry(ID, "source-question", "2030-03-12", 0, { Label: "Matched", Status: "Resolved", ...more, Fields: { sheet: "Bank", bankAccount: "", ...Fields } });
  const rows = [imported, entry("fees", "income", "2030-03-10", 12000), decided("match:abc:2", { Reference: "fees" }, { bankMark: "ref:B-2" }), decided("skip:abc:4", { Note: "Booked with the card statement" }, { bankMark: "ref:B-4" })];
  const lines = [line("ref:B-3", "2030-03-12", 8000), line("ref:B-2", "2030-03-10", 12000), line("ref:B-4", "2030-03-04", -2500)];
  const result = place(lines, [book(rows)]);
  assert.deepEqual(told(result), ["in import:abc:3 fixed", "in fees fixed", "none other fixed"]);
  assert.equal(result.places[2].note, "Booked with the card statement");
  // Corrected to another amount, its line cannot be booked again from the statement: the page says why.
  const changed = { ...imported, Data: { ...imported.Data, Amount: 8100 } };
  assert.deepEqual(told(place([lines[0]], [book([changed])])), ["missing differs:import:abc:3 fixed"]);
  // A mark made of the word for a missing reference names no line.
  const word = { ...imported, Data: { ...imported.Data, Fields: { ...imported.Data.Fields, bankMark: "ref:NOTPROVIDED" } } };
  assert.deepEqual(told(place([line("line:1", "2030-03-12", 8000)], [book([word])])), ["asked import:abc:3"]);
  // Read before the cashbook kept accounts and before the day was part of a mark: those are known as well.
  assert.deepEqual(told(place([line("ref:giro:B-3:2030-03-12:8000", "2030-03-12", 8000, "", "", { older: ["ref:giro:B-3", "ref:B-3"] })], [book([{ ...imported, Data: { ...imported.Data, Account: "giro" } }])], { account: "giro" })), ["in import:abc:3 fixed"]);
});

test("bookings of an event and of the year before stand for lines too", () => {
  const event = book([entry("drinks", "expense", "2030-06-03", 48730, { Fields: { issuer: "Sample Drinks" } })], { ID: "feast", General: false }), lines = [line("a", "2030-06-03", -48730, "Sample Drinks")];
  const found = place(lines, [book([]), event]);
  assert.deepEqual([told(found), settledAs(found.places[0])], [["in drinks"], { Mark: "a", Event: "feast", Entry: "drinks", Reason: "" }]);
  // With accounts, which of them an event's booking is on cannot be told: it is asked.
  assert.deepEqual(told(place(lines, [book([]), event], { account: "giro" })), ["asked drinks"]);
  // A line of the year before takes its booking there, so that it is not taken for one of this year.
  const before = book([entry("december", "expense", "2029-12-30", 3517)], { ID: "before" });
  assert.deepEqual(told(place([line("b", "2029-12-31", -3517), line("c", "2030-01-04", -3517)], [book([]), before])), ["outside december", "missing"]);
});

test("a missing line may pay an open invoice or claim, each of them once", () => {
  const rows = [entry("bill", "bill", "2030-04-01", 48000, { Fields: { issuer: "Sample Fuels" } }), entry("claim", "sponsorship", "2030-04-01", 30000, { Contact: "c" }), entry("c", "contact", "2030-01-01", 0, { Label: "Sample Sponsor" })];
  const result = place([line("a", "2030-04-20", -48000, "Sample Fuels"), line("b", "2030-04-21", -48000, "Sample Fuels"), line("c", "2030-04-22", 30000, "Sample Sponsor", "Spende")], [book(rows)]);
  // Words that name the claim count more than the word for a donation.
  assert.deepEqual(told(result), ["missing bill:bill", "missing", "missing claim:claim"]);
  // Two claims of the amount and nothing said: the form asks which.
  const two = [entry("one", "sponsorship", "2030-04-01", 15000), entry("two", "sponsorship", "2030-04-02", 15000)];
  assert.deepEqual(told(place([line("a", "2030-04-22", 15000)], [book(two)])), ["missing claim"]);
  // A closed event and another year's cashbook take no payment any more.
  assert.deepEqual(told(place([line("a", "2030-04-22", 15000)], [book([]), book(two.slice(0, 1), { ID: "closed", General: false, open: false }), book(two.slice(0, 1), { ID: "before" })])), ["missing"]);
});

test("looking for a booking by hand shows all of the amount, the nearest first", () => {
  const rows = [entry("far", "expense", "2030-01-10", 4871), entry("near", "expense", "2030-05-30", 4871, { Method: "Bar" }), entry("taken", "expense", "2030-06-01", 4871), entry("more", "expense", "2030-06-01", 4872)];
  const found = bookingsFor(line("a", "2030-06-01", -4871), { books: [book(rows)], account: "", taken: new Set(["book taken"]) });
  assert.deepEqual(found.map(({ row }) => row.ID), ["near", "far"]);
  // A pair somebody said no to is not proposed, but can be chosen.
  assert.deepEqual(told(place([line("a", "2030-06-01", -4871)], [book([entry("only", "expense", "2030-06-01", 4871)])], { refused: { a: ["book only"] } })), ["missing"]);
});

test("the cashbook says up to which day it was compared, and what was left out", () => {
  const year = { Starts: "2030-01-01", Ends: "2030-12-31" }, span = (since, until) => ({ since, until });
  assert.equal(coverage([], year), null);
  assert.deepEqual(coverage([span("2030-01-03", "2030-03-30")], year), { until: "2030-03-30", gap: null });
  // Statements that overlap or leave a few days without a line belong together; a quarter that nobody compared does not.
  assert.deepEqual(coverage([span("2030-07-02", "2030-09-28"), span("2030-01-03", "2030-02-10"), span("2030-02-01", "2030-03-30")], year), { until: "2030-09-28", gap: span("2030-03-31", "2030-07-01") });
  // One before the year does not count, one beyond its end counts up to it.
  assert.equal(coverage([span("2029-10-01", "2029-12-31")], year), null);
  assert.deepEqual(coverage([span("2030-10-01", "2031-01-31")], year), { until: "2030-12-31", gap: span("2030-01-01", "2030-09-30") });
  // A whole month of 31 days may have no line at all. One day more is named.
  assert.equal(coverage([span("2030-01-01", "2030-06-30"), span("2030-08-01", "2030-08-31")], year).gap, null);
  assert.deepEqual(coverage([span("2030-01-01", "2030-06-29"), span("2030-08-01", "2030-08-31")], year).gap, span("2030-06-30", "2030-07-31"));

  const text = (html) => unframed(html).replaceAll(/<\/?[a-z][^<>]*>/g, "|").replaceAll(/\|+/g, "|");
  const bar = (statements, { may = true, accounts = null } = {}) => text(bankBar({ statements, year, accounts, may, language: "en" }));
  const statement = (Account, Since, Until, Open = 0) => ({ Account, Since, Until, Open });
  assert.match(bar([]), /Not compared with the bank yet\.\|Compare bank statement/);
  // An account that only reads the books sees the result, and nothing before there is one.
  assert.equal(bar([], { may: false }), "");
  assert.match(bar([statement("", "2030-01-02", "2030-03-31")], { may: false }), /Compared with the bank up to .*31 March 2030/);
  assert.ok(!/Compare bank statement/.test(bar([statement("", "2030-01-02", "2030-03-31")], { may: false })));
  // Each account has statements of its own; one without any is not named.
  const accounts = [{ ID: "giro", Data: { Label: "Current" } }, { ID: "savings", Data: { Label: "Savings" } }, { ID: "box", Data: { Label: "Cash box" } }];
  const each = bar([statement("giro", "2030-01-02", "2030-03-31"), statement("savings", "2030-01-02", "2030-06-30")], { accounts });
  assert.match(each, /Current.*compared up to .*31 March 2030.*Savings.*compared up to .*30 June 2030/);
  assert.ok(!each.includes("Cash box"));
  // A line of an earlier statement stands for nothing any more: the bar names its days instead of showing a check.
  const quarters = [statement("", "2030-04-02", "2030-06-30"), statement("", "2030-01-02", "2030-03-31")];
  assert.ok(!/open lines/.test(bar(quarters)) && !bankBar({ statements: quarters, year, may: true, language: "en" }).includes("reopened"));
  const again = { statements: [quarters[0], { ...quarters[1], Open: 1 }], year, may: true, language: "en" };
  assert.match(text(bankBar(again)), /Compared with the bank up to .*30 June 2030\|With open lines again: .*2 January to 31 March 2030/);
  assert.match(bankBar(again), /^<div class="bank-bar reopened">/);
});
