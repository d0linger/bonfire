import assert from "node:assert/strict";
import test from "node:test";
import { bankBar, coverage } from "../web/bank-bar.js";
import { asKept, bookingsFor, placeLines, settledAs } from "../web/bank-lines.js";
import { unframed } from "../web/i18n.js";

// Every name, number and amount is invented.
const entry = (ID, Kind, Date, Amount, more = {}) => ({ ID, Kind, Data: { Date, Amount, Label: "Synthetic " + ID, Method: "Überweisung", ...more } });
const line = (mark, date, cents, party = "", text = "", more = {}) => ({ n: 1, mark, date, cents, party, text, reference: "", iban: "", bankRef: "", ...more });
const book = (rows, { ID = "book", General = true, compared = [], open = true } = {}) => ({ event: { ID, Name: "Workspace " + ID, General }, rows, compared, open });
const kept = (line, Entry, more = {}) => ({ ...asKept(line, { Event: Entry && "book", Entry }), Account: "", ...more });
const place = (lines, books, { account = "", settled = [], elsewhere = [], refused = {}, year = { from: "2030-01-01", to: "2030-12-31" } } = {}) =>
  placeLines({ lines, year, account, books, kept: new Map(settled.map((each) => [each.Mark, each])), elsewhere, refused: new Map(Object.entries(refused).map(([mark, list]) => [lines.find((each) => each.mark === mark), new Set(list)])) });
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
  const settled = [kept(lines[0], "other"), kept(lines[1], "changed"), kept(lines[2], "", { Reason: "accounts" }), kept(lines[3], "gone")];
  const result = place(lines, [book(rows)], { settled });
  // The booking of b was corrected to another amount, the one of d deleted: both are open again.
  assert.deepEqual(told(result), ["in other", "missing", "none accounts", "missing"]);
  // A booking in a workspace that is not at hand is believed.
  assert.deepEqual(told(place([lines[0]], [book([])], { settled: [kept(lines[0], "far", { Event: "elsewhere" })] })), ["in"]);
  // One that stands for a line of another cashbook is taken, unless an account of its own tells them apart.
  const before = (mark, cents) => line(mark, "2030-02-27", cents);
  assert.deepEqual(told(place([lines[0]], [book(rows)], { elsewhere: [kept(before("z", -25000), "rent"), kept(before("y", -25000), "other")] })), ["missing"]);
  const moved = [entry("move", "transfer", "2030-03-02", 25000, { Account: "giro", To: "savings" })];
  assert.deepEqual(told(place([lines[0]], [book(moved)], { account: "giro", settled: [kept(before("z", 25000), "move", { Account: "savings" })] })), ["asked move"]);
  assert.deepEqual(told(place([lines[0]], [book(moved)], { account: "giro", settled: [kept(before("z", -25000), "move", { Account: "giro" })] })), ["missing"]);
  // Corrected to another amount or the other way round, it stands for that line no more, and may for another.
  for (const more of [{ Amount: 24000 }, { Account: "savings", To: "giro" }])
    assert.deepEqual(told(place([lines[0]], [book([{ ...moved[0], Data: { ...moved[0].Data, ...more } }, { ...moved[0], ID: "next" }])], { account: "giro", settled: [kept(lines[0], "move", { Account: "giro" })] })), ["asked next"]);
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

test("a statement read again from another kind of file is known by its days and amounts", () => {
  const days = ["2030-03-04", "2030-03-04", "2030-03-11", "2030-03-18", "2030-03-25"], amounts = [-2500, -2500, 12000, -4990, 40000], names = ["Sample Shop", "Sample Fuels", "Sample Giver", "", ""];
  const rows = names.slice(0, 4).map((name, i) => entry("b" + i, amounts[i] > 0 ? "income" : "expense", days[i], Math.abs(amounts[i]), name ? { Fields: { [amounts[i] > 0 ? "payer" : "issuer"]: name } } : {}));
  const settled = days.map((day, i) => kept(line("camt" + i, day, amounts[i]), i < 4 ? "b" + i : "", { Reason: i < 4 ? "" : "cash" }));
  // The same month in other words and another order, with a line the other file did not have yet.
  const csv = [1, 0, 2, 3, 4].map((i) => line("csv" + i, days[i], amounts[i], "", "Transfer " + names[i])), fresh = line("csv5", "2030-03-31", -777);
  const same = ({ places }) => places.map((each) => each.same || "");
  const found = place([...csv, fresh], [book(rows)], { settled });
  assert.deepEqual([told(found), same(found), found.absent], [["in b1", "in b0", "in b2", "in b3", "none cash", "missing"], ["camt1", "camt0", "camt2", "camt3", "camt4", ""], []]);
  // A part of it is enough, and a longer one that has it along with days nobody settled.
  assert.deepEqual(told(place(csv.slice(0, 3), [book(rows)], { settled })), ["in b1", "in b0", "in b2"]);
  const later = ["2030-04-02", "2030-04-09", "2030-04-16", "2030-04-23"].map((date, i) => line("more" + i, date, -1001 - i));
  assert.deepEqual(told(place([...csv, ...later], [book(rows)], { settled })).slice(0, 5), ["in b1", "in b0", "in b2", "in b3", "none cash"]);

  // Another account's statement has one of its amounts on the same day: that is asked, and said no to it is a line of its own.
  const other = [line("x1", "2030-03-11", 12000, "Sample Payer"), line("x2", "2030-03-12", -3311), line("x3", "2030-03-19", -5200), line("x4", "2030-03-25", 40000)];
  const asked = place(other, [book(rows)], { settled });
  assert.deepEqual([told(asked), same(asked)], [["asked b2", "missing", "missing", "missing"], ["camt2", "", "", ""]]);
  assert.deepEqual(told(place(other, [book(rows)], { settled, refused: { x1: ["book b2"] } })), ["missing", "missing", "missing", "missing"]);
  // It stays so when nothing else is open there any more.
  const few = [...other, line("x5", "2030-03-18", -4990)], rest = few.slice(1, 3).map((each) => kept(each, "", { Reason: "other" }));
  assert.deepEqual(told(place(few, [book(rows)], { settled: [...settled, ...rest] })), ["asked b2", "none other", "none other", "missing", "asked b3"]);
  // With accounts, only what was settled on the same one comes into question.
  const on = rows.map((row) => ({ ...row, Data: { ...row.Data, Account: "giro" } })), onGiro = settled.map((each) => ({ ...each, Account: "giro" }));
  assert.deepEqual([["giro", "in b1"], ["savings", "missing"]].map(([account, first]) => [told(place(csv, [book(on)], { account, settled: onGiro }))[0], first]).map(([is, should]) => is === should), [true, true]);
  // A booking corrected since stands for nothing any more, and takes no line from another that was settled with the same amount that day.
  const corrected = (ID) => rows.map((row) => (row.ID === ID ? { ...row, Data: { ...row.Data, Amount: 4900 } } : row));
  assert.equal(told(place(csv, [book(corrected("b3"))], { settled }))[3], "missing");
  for (const [ID, other] of [["b0", "b1"], ["b1", "b0"]]) assert.deepEqual(told(place([line("csv0", days[0], -2500, "", "Transfer"), ...csv.slice(2)], [book(corrected(ID))], { settled })), ["in " + other, "in b2", "in b3", "none cash"]);
});

test("what was imported is known in another kind of file too, and the other way round", () => {
  const rows = ["2030-03-04", "2030-03-11", "2030-03-18", "2030-03-25"].map((day, i) => entry("import:abc:" + i, "expense", day, 1201 + i, { Fields: { sheet: "Bank", bankMark: "ref:B-" + i, issuer: "Sample Shop " + i } }));
  const csv = rows.map(({ Data }, i) => line("csv" + i, Data.Date, -Data.Amount, Data.Fields.issuer)), camt = csv.map((each, i) => ({ ...each, mark: "camt" + i, older: ["ref:B-" + i], bankRef: "B-" + i }));
  // The CSV does not have the bank's references: the rule finds what was imported.
  const first = place(csv, [book(rows)]);
  assert.deepEqual(told(first), rows.map(({ ID }) => "in " + ID));
  // Settled from the CSV, a line of the file they were imported from goes on under that mark: a booking stands for one line.
  const settled = first.places.map(settledAs);
  const again = place(camt, [book(rows)], { settled });
  assert.deepEqual([told(again), again.places.map(({ same }) => same)], [rows.map(({ ID }) => "in " + ID + " fixed"), csv.map(({ mark }) => mark)]);
  // A reference that two lines share names neither of them. The one that was imported is told by the rule, the other one is new.
  const shared = [line("part1", rows[1].Data.Date, -1202, "Sample Shop 1"), line("part2", rows[1].Data.Date, -4400, "Another Shop")];
  assert.deepEqual(told(place(shared, [book(rows)])), ["in " + rows[1].ID, "missing"]);
});

test("bookings of an event and of the year before stand for lines too", () => {
  const event = book([entry("drinks", "expense", "2030-06-03", 48730, { Fields: { issuer: "Sample Drinks" } })], { ID: "feast", General: false }), lines = [line("a", "2030-06-03", -48730, "Sample Drinks")];
  const found = place(lines, [book([]), event]);
  assert.deepEqual([told(found), settledAs(found.places[0])], [["in drinks"], { Mark: "a", Event: "feast", Entry: "drinks", Reason: "", Day: "2030-06-03", Amount: -48730 }]);
  // With accounts, which of them an event's booking is on cannot be told: it is asked.
  assert.deepEqual(told(place(lines, [book([]), event], { account: "giro" })), ["asked drinks"]);
  // One that was moved there goes on standing for its line, whichever way the money went, and can be chosen by hand.
  const moved = book([entry("moved", "transfer", "2030-06-04", 9900, { Account: "till", To: "stand" })], { ID: "feast", General: false });
  for (const cents of [9900, -9900]) {
    const at = line("m", "2030-06-04", cents), known = { account: "giro", settled: [kept(at, "moved", { Event: "feast", Account: "giro" })] };
    assert.deepEqual(told(place([at], [book([]), moved], known)), ["in moved"]);
    assert.deepEqual(bookingsFor(at, { books: [book([]), moved], account: "giro", taken: new Set() }).map(({ row }) => row.ID), ["moved"]);
  }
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
