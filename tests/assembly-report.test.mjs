// The report for the general assembly: which group a booking belongs to, what the report says, and its PDF and Excel file.
// Every name and amount is invented.
import assert from "node:assert/strict";
import test from "node:test";
import { wordings } from "../ops/i18n-catalogue.mjs";
import { isPlanned, plannedEnd, plannedGroups, plannedSum } from "../web/assembly-figures.js";
import { comparison, sheetLines, yearReport } from "../web/assembly-report.js";
import { spokenSpan } from "../web/document-text.js";
import { assemblyReport } from "../web/cash-report.js";
import { translatedIn } from "../web/document-text.js";
import { addWordings, unframed } from "../web/i18n.js";
import { groupByWords, groupedBookings, groupName, groupsOf, groupSums, learnedFrom } from "../web/report-groups.js";
import { assemblySheet } from "../web/report-sheet.js";
import { planLines } from "../web/year-plan.js";
import { sheetOf } from "./sheet.mjs";

// The scripts that use it know every wording (build.mjs).
addWordings(await wordings());
let last = 0;
const row = (Kind, Label, Amount = 1000, Data = {}) => ({ ID: "r" + ++last, Kind, Data: { Date: "2368-03-0" + (1 + (last % 9)), Label, Amount, ...Data } });
const partnerOf = (r) => r.Data.Payee || "", grouped = (rows, more = {}, learned) => groupedBookings({ rows, ...more }, partnerOf, learned).map((b) => [b.group, b.by]);

test("usual texts are recognized, and an unknown one stays open", () => {
  const spent = {
    vehicles: ["Treibstoff März", "Winterreifen MTF", "§57a Überprüfung KDO", "Reparatur TLF 2000", "Ölwechsel"], youth: ["Zeltlager Feuerwehrjugend", "Jugendbekleidung"],
    clothing: ["Einsatzbekleidung", "Handschuhe", "Feuerwehrhelme", "T-Shirts"], honours: ["Kranz Begräbnis", "Ehrung 50 Jahre", "Weihnachtsfeier", "Ausflug"],
    // What is for an event counts there, whatever it was.
    events: ["Musik Fest", "Getränke Dorffest", "Versicherung Dorffest", "AKM", "Zeltverleih"], training: ["Kursgebühr", "Nenngeld Landesbewerb"],
    equipment: ["Atemschutzprüfung", "Funkgeräte", "Druckschlauch B", "Motorsäge Service"], office: ["Telefon A1", "Druckerpatronen", "Internet Feuerwehrhaus"],
    station: ["Strom", "Reparatur Garagentor", "Reinigung Feuerwehrhaus", "Müllgebühr"], fees: ["Kontoführung", "Versicherung TLF", "Versicherung Feuerwehrhaus", "Porto"],
    food: ["Jause nach Übung", "Getränke Mannschaftsraum", "Billa"], "": ["Rechnung 4711", "Streifen", "Autor", "Hessen", "Rundfunk", "Bandschleifer"],
  };
  const came = {
    donations: ["Spende", "Haussammlung"], sponsors: ["Inserat Festschrift"], operations: ["Kostenersatz Einsatz", "Rückzahlung"], grants: ["Förderung Land", "Marktgemeinde", "Subvention Einsatzbekleidung"],
    sales: ["Alteisen", "Verkauf altes TLF", "Altpapiersammlung"], events: ["Dorffest", "Preisschnapsen", "Florianifeier", "Glühwein Verkauf"], members: ["Mitgliedsbeiträge"], other: ["Habenzinsen"],
    "": ["Einzahlung", "Landwirt Huber", "Bundschuh Karl"],
  };
  for (const [side, texts] of [["out", spent], ["in", came]])
    for (const [group, list] of Object.entries(texts)) for (const text of list) assert.equal(groupByWords(side, text), group, side + " " + text);
});

test("what somebody chose counts first, then the category, the kind and the words", () => {
  const fuel = row("expense", "Treibstoff");
  assert.deepEqual(grouped([fuel], { chosen: { [fuel.ID]: "youth" } }), [["youth", "chosen"]]);
  assert.deepEqual(grouped([row("expense", "Treibstoff", 1, { Category: " Ausflug 2368 " })]), [["=Ausflug 2368", "category"]]);
  // A category that is called like a group is that group, in either language.
  assert.deepEqual(grouped([row("expense", "x", 1, { Category: "Fahrzeuge und  treibstoff" }), row("expense", "x", 1, { Category: "Vehicles and fuel" })]), [["vehicles", "category"], ["vehicles", "category"]]);
  // With a year or a month in its name it is one of its own.
  for (const Category of ["Vehicles and fuel 2367", "Vehicles and fuel 2368", "Fahrzeuge und Treibstoff Mai"]) assert.deepEqual(grouped([row("expense", "x", 1, { Category })]), [["=" + Category, "category"]]);
  // An ID that is called like something every object has says nothing of a choice.
  const odd = { ...row("expense", "Rechnung 4711"), ID: "constructor" };
  assert.deepEqual([grouped([odd], { chosen: {}, assigned: {} }), learnedFrom([{ rows: [odd], chosen: {} }], () => partnerOf).size], [[["", ""]], 0]);
  const assigned = row("income", "Marktgemeinde");
  assert.deepEqual(grouped([row("donation", "Anna"), row("payment", "Anna"), row("fee", "Anna"), row("income", "Anna", 1, { Reference: "event-handover" }), assigned], { assigned: { [assigned.ID]: { Event: "e" } } }),
    [["donations", "kind"], ["sponsors", "kind"], ["fees", "kind"], ["events", "kind"], ["events", "kind"]]);
  // Nothing recognized, then the payee, the note, and for a repayment what was laid out.
  const outlay = row("outlay", "Feuerlöscher"), repaid = row("reimbursement", "An Anna", 1, { Reference: outlay.ID }), shared = row("reimbursement", "An Anna", 1, { Allocations: { [outlay.ID]: 1 } });
  assert.deepEqual(grouped([row("expense", "Rechnung 12"), row("expense", "Rechnung 12", 1, { Payee: "Gasthaus Linde" }), row("expense", "Rechnung 12", 1, { Note: "Stiefel" }), outlay, repaid, shared]),
    [["", ""], ["food", "words"], ["clothing", "words"], ["equipment", "words"], ["equipment", "words"]]);
  // No money of the cashbook, or taken back: not in the report.
  assert.deepEqual(grouped([row("transfer", "x"), row("bill", "x"), row("expense", "Strom", 1, { Retired: true }), row("opening", "x")]), []);
});

test("a choice teaches the same words, and a payee once two agree", () => {
  const book = (...list) => ({ rows: list.map(([r]) => r), chosen: Object.fromEntries(list.map(([r, group]) => [r.ID, group])) });
  const shop = { Payee: "Baumarkt Holzer" }, learned = (...books) => learnedFrom(books, () => partnerOf);
  const first = learned(book([row("expense", "Kleinteile Jänner 2367", 1, shop), "station"]));
  assert.deepEqual(grouped([row("expense", "kleinteile, Februar 2368"), row("expense", "Latten", 1, shop), row("income", "Kleinteile")], {}, first), [["station", "alike"], ["", ""], ["", ""]]);
  const agreed = book([row("expense", "A", 1, shop), "station"], [row("expense", "B", 1, shop), "station"]);
  assert.deepEqual(grouped([row("expense", "Latten", 1, shop)], {}, learned(agreed)), [["station", "alike"]]);
  assert.deepEqual(grouped([row("expense", "Latten", 1, shop)], {}, learned(agreed, book([row("expense", "C", 1, shop), "events"]))), [["", ""]]);
  // The later choice counts for the same words.
  assert.deepEqual(grouped([row("expense", "A")], {}, learned(agreed, book([row("expense", "A"), "office"]))), [["office", "alike"]]);
});

test("a refund lowers the income, and what has no group stands last", () => {
  const sums = (rows, side) => groupSums(groupedBookings({ rows }, partnerOf), side).map((g) => [g.group, g.amount, g.count]);
  const rows = [row("income", "Dorffest", 50000), row("refund", "Zurück", 8000), row("donation", "Anna", 60000), row("income", "Einzahlung", 70000), row("income", "Habenzinsen", 100), row("expense", "Strom", 4000), row("expense", "Diesel", 9000)];
  assert.deepEqual(sums(rows, "in"), [["donations", 60000, 1], ["events", 42000, 2], ["", 70100, 2]]);
  assert.deepEqual(sums(rows, "out"), [["vehicles", 9000, 1], ["station", 4000, 1]]);
  assert.deepEqual([groupName("in", ""), groupName("out", "other"), groupName("out", "=Own"), groupName("out", "station")], ["Other income", "Other expenses", "Own", "Fire station"]);
  // Every group of a side has one name of its own, in German too.
  for (const side of ["in", "out"]) assert.equal(new Set(groupsOf(side).map((g) => g.name)).size, groupsOf(side).length);
});

const year = (more = {}) => ({ ID: "y", Name: "2368", Starts: "2368-01-01", Ends: "2368-12-31", Closed: false, ...more });
const book = (rows, event = {}) => ({ event: { ID: "book", Name: "Book", General: true, Accounts: false, ...event }, rows, assigned: {}, chosen: {} });
/** The balances of a year as the server gives them: the total of a cashbook without accounts, and the accounts that say where its money is. */
const total = (ID, more = {}) => ({ ID, Name: "Book " + ID + " · Gesamt", Space: "Book " + ID, Part: "total", General: true, Ledger: true, Cashbook: ID, ...more });
const documented = (ID, Opening, Actual, Workspaces, more = {}) => ({ ID, Name: "Account " + ID, Space: "", General: false, Documented: true, Workspaces, Cashbook: Workspaces[0], Opening, Actual, ...more });
const opening = (Amount, Data = {}) => row("opening", "Opening", Amount, { Date: "2368-01-01", ...Data });

test("the report begins with the opening balance and adds up to its day", () => {
  const rows = [opening(100000), row("income", "Dorffest", 50000, { Date: "2368-05-01" }), row("expense", "Strom", 20000, { Date: "2368-06-01" }), row("expense", "Strom", 7000, { Date: "2368-11-01" })];
  const held = { year: year(), books: [book(rows)], events: [], balances: [] }, figures = (r) => [r.until, r.opening, r.income, r.spent, r.closing, r.counted];
  assert.deepEqual(figures(yearReport(held, undefined, "2368-07-15")), ["2368-07-15", 100000, 50000, 20000, 130000, null]);
  // Past its end and before its start it is the whole year.
  for (const now of ["2369-02-01", "2367-12-01"]) assert.deepEqual(figures(yearReport(held, undefined, now)), ["2368-12-31", 100000, 50000, 27000, 123000, null]);
  // Closed it is whole too, and says what was there.
  const closed = { ...held, year: year({ Closed: true }), balances: [{ Name: "Book", Space: "Book", General: true, Actual: 122000 }] };
  assert.equal(yearReport(closed, undefined, "2368-07-15").counted, 122000);
  // Nobody knows what the year began with, or two say something else.
  assert.equal(yearReport({ ...held, books: [book(rows.slice(1))] }, undefined, "2369-01-01").closing, null);
  assert.equal(yearReport({ ...held, books: [book([opening(1), ...rows])] }, undefined, "2369-01-01").opening, null);
  // Kept as a total without an opening balance, the documented accounts say it. They are not counted beside the cashbook's total.
  const accounts = [total("book", { Actual: 113000 }), documented("bank", 60000, 83000, ["book"]), documented("savings", 30000, 30000, ["book"])];
  const kept = yearReport({ ...held, books: [book(rows.slice(1))], balances: accounts }, undefined, "2369-01-01");
  assert.deepEqual([kept.opening, kept.closing, kept.counted, kept.accounts.length], [90000, 113000, 113000, 1]);
  // A second cashbook of the year counts with the first, one that was never used says nothing.
  const two = [book(rows), book([opening(5000), row("income", "Spende", 2000)], { ID: "older" }), book([], { ID: "unused" })];
  assert.deepEqual(figures(yearReport({ ...held, books: two }, undefined, "2369-01-01")).slice(1, 5), [105000, 52000, 27000, 130000]);
});

test("an account of several cashbooks counts once, and every cashbook's accounts are named", () => {
  const books = (...starts) => starts.map((start, i) => book([...(start == null ? [] : [opening(start)]), row("income", "Spende", 1000)], { ID: "ab"[i], Name: "Book " + "ab"[i] }));
  const held = (starts, balances, more = {}) => ({ year: year(more), books: books(...starts), events: [], balances }), report = (shown) => yearReport(shown, undefined, "2369-01-01");
  const shared = [documented("bank", 30000, 32000, ["a", "b"]), total("a"), total("b", { Cashbook: "a" })], begun = (starts, balances = shared) => report(held(starts, balances)).opening;
  // No cashbook says what it began with, or one of them does not: the account holds the money of both.
  assert.deepEqual([begun([null, null]), begun([10000, null]), begun([10000, 15000])], [30000, 30000, 25000]);
  // What a workspace with accounts of its own has on it is not theirs, and one that nobody recorded leaves it open.
  assert.deepEqual([begun([null, null], [{ ...shared[0], OpeningElsewhere: 5000 }, ...shared.slice(1)]), begun([null, null], [...shared, documented("savings", null, 1, ["b"], { Cashbook: "a" })])], [25000, null]);
  // Cashbooks that share none count each with its own.
  assert.equal(begun([null, 15000], [documented("bank", 30000, 32000, ["a"]), total("a")]), 45000);

  // Documented accounts stand there instead of the total of their cashbook only. An event's account is none of these.
  const table = (shown) => comparison([report(shown)], shown).find(({ title }) => title === "Balances per account")?.rows.map(({ name, cells }) => [name.own || unframed(name), ...cells]);
  const giro = { ID: "b/giro", Name: "Giro · Book b", Space: "Book b", General: true, Opening: 15000, Actual: 16000 }, till = { ID: "e/till", Name: "Till · Feast", Space: "Feast", General: false, Opening: 1, Actual: 1 };
  assert.deepEqual(table(held([null, 15000], [documented("bank", 30000, 31000, ["a"]), total("a", { Actual: 31000 }), giro, till])), [["Account bank", 30000, 31000], ["Giro · Book b", 15000, 16000]]);
  // As long as no balance of them is recorded, the total says it.
  assert.deepEqual(table(held([30000, 15000], [documented("bank", null, null, ["a"]), total("a", { Opening: 30000, Actual: 31000 }), giro])), [["Book a · Total balance", 30000, 31000], ["Giro · Book b", 15000, 16000]]);
  assert.deepEqual(table(held([30000, 15000], [{ ...total("a", { Opening: 30000 }), Space: "General cashbook" }, { ...giro, Name: "Giro · General cashbook", Space: "General cashbook" }])), [["General cashbook · Total balance", 30000, undefined], ["Giro", 15000, 16000]]);

  // What was on hand is compared with the books only where the accounts hold nothing but the cashbooks' money.
  const bank = (...Lines) => ({ ID: "bank", Name: "Bank", Space: "", General: false, Actual: 17000, Lines: Lines.map((Event) => ({ Event })) });
  const counted = (balances) => report(held([15000, 0], balances, { Closed: true })).counted;
  assert.deepEqual([counted([bank("a", "b")]), counted([bank("a", "feast")]), counted([total("a", { Actual: 17000 }), { ...documented("bank", 1, 1, ["a"]), Lines: [{ Event: "feast" }] }]),
    counted([total("a", { Actual: 17000 }), { ...documented("bank", 1, 1, ["a"]), Lines: [{ Event: "b" }] }])], [17000, null, 17000, null]);
});

test("a plan goes by the groups, and one from before them by what its categories are called", () => {
  const plan = (Income, Expenses, more = {}) => ({ Year: "y", Revision: 1, Income, Expenses, ...more }), groups = (kept, side) => [...plannedGroups(kept, side)];
  const earlier = plan({ "Festivals and events": 500, "feste und veranstaltungen": 20, Subsidy: 700, "": 3, "Other income": 4 }, { Training: 90 });
  assert.deepEqual([groups(earlier, "in"), groups(earlier, "out")], [[["events", 520], ["=Subsidy", 700], ["", 7]], [["=Training", 90]]]);
  const kept = plan({ events: 50000, "": 300 }, { station: 5000, "=Constructor": 900, food: 4000 }, { Grouped: true });
  assert.deepEqual(groups(kept, "out"), [["station", 5000], ["=Constructor", 900], ["food", 4000]]);
  assert.deepEqual([plannedSum(kept, "in"), plannedSum(kept, "out"), plannedSum(earlier, "in")], [50300, 9900, 1227]);
  assert.deepEqual([isPlanned(kept), isPlanned(plan({}, { food: 1 })), isPlanned(plan({}, {}))], [true, true, false]);
  // It goes on from what the year began with, else from what the one before it ended with.
  assert.deepEqual([plannedEnd(kept, { opening: 1000 }, { closing: 5 }), plannedEnd(kept, { opening: null }, { closing: 5 }), plannedEnd(kept, undefined, { closing: null })], [{ start: 1000, end: 41400 }, { start: 5, end: 40405 }, { start: null, end: null }]);
  // Beside the bookings: the largest plan first, what nobody planned after it, and what has no group last.
  const booked = [row("income", "Dorffest", 41000), row("expense", "Strom", 6000), row("expense", "Diesel", 2000), row("expense", "Rechnung 4711", 100)];
  const report = yearReport({ year: year(), books: [book(booked)], events: [], balances: [] }, undefined, "2369-01-01"), lines = (side) => planLines(kept, report, side).map((line) => [line.group, line.plan, line.actual]);
  assert.deepEqual([lines("in"), lines("out")], [[["events", 50000, 41000], ["", 300, 0]], [["station", 5000, 6000], ["food", 4000, 0], ["=Constructor", 900, 0], ["vehicles", 0, 2000], ["", 0, 100]]]);
});

test("the Excel file lists each booking with its own words, even where two cashbooks have one of the same ID", () => {
  const books = ["First", "Second"].map((Label, i) => book([{ ...row("income", Label, 100 * (i + 1), { Date: "2368-03-0" + (i + 1) }), ID: "same" }], { ID: Label }));
  const { bookings } = yearReport({ year: year(), books, events: [], balances: [] }, undefined, "2369-01-01");
  const lines = sheetLines({ bookings }, (rows) => rows.map(({ ID, Data }) => ({ id: ID, date: Data.Date, number: 1, text: Data.Label })), (text) => text);
  assert.deepEqual(lines.map(({ text, amount }) => [text, amount]), [["First", 100], ["Second", 200]]);
});

test("a span of days is said as one says it", () => {
  assert.equal(spokenSpan("2368-01-01", "2368-09-30", "de"), "1. Jänner bis 30. September 2368");
  assert.equal(spokenSpan("2367-10-01", "2368-01-15", "de"), "1. Oktober 2367 bis 15. Jänner 2368");
  assert.equal(spokenSpan("2368-01-01", "2368-09-30", "en"), "1 January to 30 September 2368");
});

const content = (more = {}) => {
  const sides = [
    { side: "in", heading: "Where the money came from", groups: [{ name: "Donations", amount: 60000, share: 1 }, { name: "Festivals and events", amount: 42000, share: 0.7 }] },
    { side: "out", heading: "What we spent it on", groups: [{ name: "Festivals and events", amount: 9000, share: 0.15 }, { name: 'R&D "A*" <B>', amount: 4000, share: 0.066 }] },
  ];
  return { title: "Cash report 2368", subtitle: "1 January to 30 September 2368", organization: "Practice brigade", logo: "", sides, notes: ["Provisional: this fiscal year is not closed yet."],
    tiles: [{ label: "Balance on 1 January", text: "€ 1.000,00", tone: "" }, { label: "Income", text: "+ € 1.020,00", tone: "in" }, { label: "Expenses", text: "− € 130,00", tone: "out" }, { label: "Balance on 30 September", text: "€ 1.890,00", tone: "last" }], tables: [], ...more };
};
const bookings = [["Donations", "in", 60000], ["Festivals and events", "in", 50000], ["Festivals and events", "in", -8000], ["Festivals and events", "out", 9000], ['R&D "A*" <B>', "out", 4000]]
  .map(([group, side, amount], i) => ({ number: i + 1, date: "2368-03-0" + (i + 1), partner: "", text: "=1+1", group, side, amount }));
// Calculates the formulas of the first sheet again, as Excel does once a cell of either is changed.
const calculating = (first, second) => {
  const value = (cells, at) => (cells.get(at)?.f ? result(cells.get(at).f) : cells.get(at)?.v ?? "");
  const range = (cells, from, to) => Array.from({ length: to.slice(1) - from.slice(1) + 1 }, (_, i) => value(cells, from[0] + (Number(from.slice(1)) + i)));
  const numbers = (list) => list.flat().filter((v) => typeof v === "number");
  const known = {
    first: (from, to) => (to ? range(first, from, to) : value(first, from)), second: (from, to) => range(second, from, to), SUM: (...list) => numbers(list).reduce((n, v) => n + v, 0), MAX: (...list) => Math.max(...numbers(list)),
    ROUND: (n, digits) => Math.round(n * 10 ** digits) / 10 ** digits, IF: (is, yes, no) => (is ? yes : no), REPT: (text, n) => text.repeat(n), SAME: (list, v) => list.map((one) => Number(one === v)), SUMPRODUCT: (a, b) => a.reduce((n, v, i) => n + v * (Number(b[i]) || 0), 0),
  };
  const result = (f) => new Function(...Object.keys(known), "return " + f
    .replace(/'Bookings'!\$([A-G])\$(\d+):\$[A-G]\$(\d+)/g, 'second("$1$2","$1$3")').replace(/--EXACT\((second\([^)]*\)),([A-C]\d+)\)/g, 'SAME($1,first("$2"))')
    .replace(/(?<![\w"$])([A-C]\d+):([A-C]\d+)/g, 'first("$1","$2")').replace(/(?<![\w"$])([A-C]\d+)(?![\w"])/g, 'first("$1")').replace(/(?<![<>])=(?!=)/g, "=="))(...Object.values(known));
  return (at) => value(first, at);
};

test("the Excel file adds up its second sheet and follows a changed group", async () => {
  const bytes = await assemblySheet({ ...content(), opening: 100000, bookings }, { language: "en" }).arrayBuffer(), { cells, find, part } = sheetOf(bytes), { cells: list } = sheetOf(bytes, 2);
  const value = calculating(cells, list), formulas = [...cells].filter(([, c]) => c.f), beside = (text) => value("B" + find(text).slice(1));
  assert.equal(formulas.length, 3 + 4 * 2 + 2 * 2);
  for (const [at, { v }] of formulas) assert.equal(value(at), v, at + " holds another value than its formula gives");
  assert.deepEqual(["Balance on 1 January", "Income", "Expenses", "Balance on 30 September", "Donations", 'R&D "A*" <B>'].map(beside), [1000, 1020, 130, 1890, 600, 40]);
  // The longest bar is the largest group of both sides.
  assert.deepEqual(formulas.filter(([at]) => at[0] === "C").map(([, { v }]) => v.length), [40, 28, 6, 3]);
  // Bookings keep their text, none becomes a formula. Each sheet has its name, and every printed page of the second its captions.
  assert.deepEqual(["A1", "D2", "E2", "F2", "G2"].map((at) => list.get(at)?.v), ["No.", "=1+1", "Donations", undefined, 600]);
  assert.equal([...list.values()].some((c) => c.f), false);
  assert.match(part("xl/workbook.xml"), /<sheet name="Cash report 2368" sheetId="1" r:id="rId1"\/><sheet name="Bookings" sheetId="2" r:id="rId2"\/>.*localSheetId="1">&apos;Bookings&apos;!\$1:\$1</);
  // The donation is an event's after all.
  list.set("E2", { v: "Festivals and events" });
  const first = Number(find("Donations").slice(1)), unlisted = () => [value("A" + (first + 2)), value("B" + (first + 2))];
  assert.deepEqual([beside("Donations"), beside("Income"), value("B" + (first + 1)), ...unlisted()], [0, 1020, 1020, "", ""]);
  // A group that is not on the first sheet takes nothing off the income or the balance, and its amount shows below the groups. So does one
  // in small letters, which the program keeps apart as well.
  list.set("E3", { v: "festivals and events" });
  assert.deepEqual([beside("Income"), beside("Balance on 30 September"), value("B" + (first + 1)), ...unlisted()], [1020, 1890, 520, "Not in these groups", 500]);
});

// The next year's plan beside the groups, one of them only planned.
const withPlan = (more = {}) => {
  const all = content(), planned = [[70000, null], [8000, 5000]];
  const sides = all.sides.map((side, i) => ({ ...side, groups: [...side.groups.map((g, n) => ({ ...g, planned: planned[i][n] })), ...(i ? [] : [{ name: "Membership fees", amount: 0, share: 0, planned: 2500 }])] }));
  const plan = { name: "Plan 2369", title: "Our plan for 2369", text: "Income € 725,00, expenses € 130,00", label: "Planned balance on 31 December", begins: "Balance on 1 October", start: 189000, end: 248500, ...more };
  return content({ sides, plan });
};

test("the Excel file sets the plan beside the groups and follows a changed amount", async () => {
  const bytes = await assemblySheet({ ...withPlan(), opening: 100000, bookings }, { language: "en" }).arrayBuffer(), { cells, find } = sheetOf(bytes), value = calculating(cells, sheetOf(bytes, 2).cells);
  const at = (text) => Number(find(text).slice(1)), first = at("Donations"), block = at("Our plan for 2369"), planned = () => [1, 2, 3, 4].map((n) => value("B" + (block + n)));
  assert.deepEqual([cells.get("C" + (first - 1)).v, ...[0, 1, 2].map((n) => cells.get("C" + (first + n))?.v)], ["Plan 2369", 700, undefined, 25]);
  assert.match(cells.get("D" + first).f, /^REPT\(/);
  assert.deepEqual(planned().slice(1), [725, 130, cells.get("B" + (block + 4)).v]);
  assert.equal(cells.get("B" + (block + 1)).f, "B" + at("Balance on 30 September"), "it goes on from the balance above");
  cells.set("C" + (first + 1), { v: 100 });
  assert.deepEqual([planned()[1], planned()[3]], [825, planned()[0] + 825 - 130]);
  // The next year began with another amount, or nobody knows with which one.
  const begun = async (start, end) => {
    const sheet = sheetOf(await assemblySheet({ ...withPlan({ start, end }), opening: 100000, bookings }, { language: "en" }).arrayBuffer()), from = Number(sheet.find("Our plan for 2369").slice(1));
    return [1, 4].map((n) => sheet.cells.get("B" + (from + n))).map((cell) => [cell?.f ? "formula" : "amount", cell?.v]);
  };
  assert.deepEqual(await begun(150000, 209500), [["amount", 1500], ["formula", 2095]]);
  assert.deepEqual(await begun(null, null), [["amount", undefined], ["formula", ""]]);
});

test("without a balance or a booking the Excel file says nothing it does not know", async () => {
  const empty = content(), sides = empty.sides.map((side) => ({ ...side, groups: [] }));
  const { cells, find } = sheetOf(await assemblySheet({ ...empty, sides, opening: null, bookings: [] }, { language: "en" }).arrayBuffer());
  const at = (text) => cells.get("B" + find(text).slice(1));
  assert.deepEqual([at("Balance on 1 January"), at("Balance on 30 September").v, at("Income").v, at("Expenses").v], [undefined, "", 0, 0]);
  cells.set("B" + find("Balance on 1 January").slice(1), { v: 5 });
  assert.equal(calculating(cells, new Map())("B" + find("Balance on 30 September").slice(1)), 5);
});

test("the PDF holds every group once, however many there are, and the years on a page of their own", async () => {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const read = async (report) => {
    const pdf = await getDocument({ data: new Uint8Array(await assemblyReport(report, { language: "de" }).arrayBuffer()), verbosity: 0 }).promise, pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const { items } = await (await pdf.getPage(n)).getTextContent();
      // Nothing runs out of the page's margins, in points from its lower left corner.
      for (const { str, width, transform: [, , , , x, y] } of items) assert.ok(!str.trim() || (x > 40 && x + width < 556 && y > 10 && y < 810), str + " stands outside");
      pages.push(items.map((item) => item.str.replaceAll("\u00a0", " ").trim()).filter(Boolean));
    }
    return pages;
  };
  const [only, more] = await read(content());
  assert.equal(more, undefined);
  assert.deepEqual(only.filter((text) => /^(?:Cash report 2368|Practice brigade|€ 1\.890,00|Festivals and events|€ 420,00|€ 90,00|Provisional: .*)$/.test(text)).length, 8);
  // With a plan: each group's own amount, and a box that is never torn apart.
  const box = ["Our plan for 2369", "Income € 725,00, expenses € 130,00", "Planned balance on 31 December", "€ 2.485,00"], [planned] = await read(withPlan());
  for (const text of [...box, "Plan 2369: € 700,00", "Plan 2369: —", "Plan 2369: € 25,00", "Plan 2369: € 80,00", "Plan 2369: € 50,00"]) assert.equal(planned.filter((one) => one === text).length, 1, text);
  assert.ok((await read(withPlan({ start: null, end: null })))[0].every((text) => !text.startsWith("Planned balance")));
  for (const n of [1, 8, 12, 14, 16, 30]) {
    const report = withPlan(), pages = await read({ ...report, sides: report.sides.map((side) => ({ ...side, groups: Array.from({ length: n }, (_, i) => ({ name: side.side + " group " + (i + 1), amount: 1000, share: 1, planned: i })) })) }), texts = pages.flat();
    assert.ok(pages.some((page) => box.every((text) => page.includes(text))), "the box of " + n + " groups is torn");
    assert.equal(texts.filter((text) => text.startsWith("Plan 2369: ")).length, 2 * n);
    if (n <= 12) assert.equal(pages.length, 1, n + " groups with a plan fit on one page");
  }
  const many = (side, n) => ({ ...content().sides[side === "in" ? 0 : 1], groups: Array.from({ length: n }, (_, i) => ({ name: side + " group " + (i + 1) + (i === 3 ? " with a name that is far too long for the half of a page beside its amount" : ""), amount: 1000000 - i, share: 1 - i / 100 })) });
  for (const [into, out] of [[0, 0], [3, 21], [22, 45], [70, 1]]) {
    const pages = await read(content({ sides: [many("in", into), many("out", out)] })), texts = pages.flat();
    for (const [side, n] of [["in", into], ["out", out]]) for (let i = 1; i <= n; i++) assert.equal(texts.filter((text) => text === side + " group " + i || text.startsWith(side + " group " + i + " ")).length, 1, side + " " + i + " of " + n);
    assert.equal(texts.filter((text) => text.startsWith("Provisional")).length, 1);
    if (Math.max(into, out) <= 21) assert.equal(pages.length, 1, into + " and " + out + " groups fit on one page");
  }
  // No group's name is shortened beside a large amount, in either language, however many there are.
  for (const language of ["en", "de"]) {
    const sides = content().sides.map((side) => ({ ...side, groups: groupsOf(side.side).map((g) => ({ name: translatedIn(language, g.name), amount: 99999999, share: 1 })) })), texts = (await read(content({ sides }))).flat();
    for (const { groups } of sides) for (const { name } of groups) assert.ok(texts.includes(name), name + " is cut");
  }
  // A long name goes on below itself, a long caption too.
  const long = (await read(content({ tables: [{ title: "Long", head: ["Event", "Receipts", "Costs", "Unreimbursed expenses", "Result"], rows: [["Dusk drinks with the blessing of the new tank engine and the old pump", "€ 1,00", "€ 2,00", "€ 3,00", "€ 4,00"]], note: "" }] })))[1].join(" ");
  assert.ok(["Unreimbursed expenses", "Dusk drinks with the blessing of the new tank engine and the old pump", "€ 1,00 € 2,00 € 3,00 € 4,00"].every((text) => long.includes(text)), long);
  const tables = [{ title: "Side by side", head: ["Group", "2368", "2367"], rows: Array.from({ length: 60 }, (_, i) => ["Line " + (i + 1), "€ 1,00", "—"]), note: "A note." }];
  const pages = await read(content({ tables }));
  assert.equal(pages[0].some((text) => text.startsWith("Line ")), false);
  assert.equal(pages.flat().filter((text) => text.startsWith("Line ")).length, 60);
  // The captions stand on every page the table reaches.
  assert.equal(pages.slice(1).every((texts) => texts.includes("2367")), true);
  assert.deepEqual(pages.at(-1).slice(-2), ["A note.", "Cash report 2368 · Seite " + pages.length + " / " + pages.length]);
});
