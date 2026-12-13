import test from "node:test";
import assert from "node:assert/strict";
import { assignedRows, assignedSummary, eur, eventResultRows, eventStatementSummary, summary } from "../web/domain.js";
import { festivalPanel, festivalStatement } from "../web/festabrechnung.js";
import { tablesFor } from "../web/layouts.js";
import { overview } from "../web/workplace.js";
import { assignedPanel, bindAssignmentChoices, journalNumber, maxAssigned, sheetPanel } from "../web/event-bookings.js";

const day = "2042-06-14";
const row = (Kind, Data, ID = Kind) => ({ ID, Kind, Data: { Date: day, ...Data } });
// Synthetic cashbook bookings of every kind an event can take, as the server delivers them.
// The server numbers each booking in the cashbook; here the number is the
// import's row plus 40, so it never equals the import key.
const booking = (ID, Kind, Amount) => ({
  ID, Kind, Date: day, Label: "Synthetic " + Kind, Reference: "", Category: "",
  Event: "practice", EventName: "", Amount, SourceRevision: 1, Revision: 1, Number: 40 + Number(ID.split(":").at(-1)),
});
const assigned = [
  booking("import:practice:1", "income", 120000),
  booking("import:practice:2", "donation", 5000),
  booking("import:practice:3", "payment", 30000),
  booking("import:practice:4", "refund", 2500),
  booking("import:practice:5", "expense", 40000),
  booking("import:practice:6", "fee", 1500),
];
// The event's own bookings.
const own = [row("income", { Amount: 10000 }, "tickets"), row("expense", { Amount: 4000 }, "ice")];

test("an event counts its assigned cashbook bookings once, alike in every statement", () => {
  const rows = [...own, ...assignedRows(assigned)];
  // 1 200 + 50 + 300 − 25 income, 400 + 15 expenses.
  assert.deepEqual(assignedSummary(rows), { receipts: 152500, costs: 41500, result: 111000 });
  const money = eventStatementSummary(rows);
  assert.deepEqual([money.receipts, money.costs, money.result, money.ear], [162500, 45500, 117000, 117000]);
  // The festival statement and the event statement report end on the same result.
  assert.equal(festivalStatement(rows).total, 117000);
  const line = festivalStatement(rows).result.find((l) => l.title === "From the cashbook");
  assert.equal(line.value, 111000);
  const statement = tablesFor(8, { event: "Practice event" }, rows, null, {});
  assert.deepEqual(statement.blocks[0].rows.at(-1).slice(1), [eur(162500), eur(45500), eur(117000)]);
  assert.deepEqual(
    statement.blocks[0].rows.find((r) => r[0] === "From the cashbook").slice(1),
    [eur(152500), eur(41500), eur(111000)],
  );
  assert.deepEqual(
    statement.blocks[0].rows.find((r) => r[0] === "Not assigned to a bar").slice(1),
    [eur(10000), eur(4000), eur(6000)],
  );
  // The overview tile of the event shows the same result.
  const event = { Name: "Practice event", Starts: day, Ends: day };
  assert.ok(overview(event, rows, 0, 0, true, true, "Admin", "", true, false).includes(eur(117000)));
  // The cashbook's own sums never see them: its result and balances stay as booked.
  assert.deepEqual(summary(rows), summary(own));
});

test("a bar statement leaves the assigned bookings to the whole event", () => {
  const rows = [row("bar", { Label: "North" }, "north"), row("income", { Amount: 9000, Bar: "north" }, "north-sales"),
    ...assignedRows(assigned)];
  const statement = tablesFor(8, { event: "Practice event" }, rows, null, { bar: "north" });
  assert.deepEqual(statement.blocks[0].rows.at(-1).slice(1), [eur(9000), eur(0), eur(9000)]);
});

// An event settled outside BONFIRE: synthetic figures of its settlement sheet.
const documented = { Receipts: 1234567, Costs: 456789, Source: "Synthetic settlement sheet" };

test("the result of a settlement sheet is the event's one figure in every statement", () => {
  const rows = eventResultRows({ assigned: [], documented });
  assert.deepEqual(eventResultRows({ assigned: [], documented: null }), []);
  const result = 1234567 - 456789;
  const money = eventStatementSummary(rows);
  assert.deepEqual([money.receipts, money.costs, money.result, money.ear], [1234567, 456789, result, result]);
  const statement = festivalStatement(rows);
  assert.equal(statement.total, result);
  assert.deepEqual(statement.result.filter((l) => l.details.length).map((l) => [l.title, l.value]), [
    ["According to the settlement sheet", result],
  ]);
  const report = tablesFor(8, { event: "Practice event" }, rows, null, {});
  // No line of the event's own bookings beside it: only the sheet and the whole event.
  assert.deepEqual(report.blocks[0].rows, [
    ["According to the settlement sheet", eur(1234567), eur(456789), eur(result)],
    ["Whole event", eur(1234567), eur(456789), eur(result)],
  ]);
  const event = { Name: "Practice event", Starts: day, Ends: day };
  assert.ok(overview(event, rows, 0, 0, true, true, "Admin", "", true, false).includes(eur(result)));
  // The cashbook's sums never see it.
  assert.deepEqual(summary(rows), summary([]));
  // The panel shows the figures and the source as written; only an administrator changes them.
  const panel = sheetPanel(documented, true);
  assert.ok(panel.includes(eur(1234567)) && panel.includes(eur(456789)) && panel.includes(eur(result)));
  assert.ok(panel.includes('<span translate="no">Synthetic settlement sheet</span>'));
  assert.match(panel, /data-sheet-result/);
  assert.match(panel, /data-sheet-remove/);
  assert.doesNotMatch(sheetPanel(documented, false), /data-sheet-(result|remove)/);
  assert.equal(sheetPanel(null, false), "");
  assert.doesNotMatch(sheetPanel(null, true), /data-sheet-remove/);
});

test("the event panel lists assigned bookings with their journal number and signed amount", () => {
  assert.equal(assignedPanel([], false), "");
  const html = assignedPanel(assigned, true);
  assert.equal(html.match(/data-unassign-booking=/g).length, assigned.length);
  assert.match(html, /data-assign-bookings/);
  assert.ok(html.includes("<td>44</td>") && !html.includes("<td>4</td>"));
  assert.ok(html.includes(eur(-2500)) && html.includes(eur(-40000)));
  assert.ok(html.includes(eur(111000)));
  assert.doesNotMatch(assignedPanel(assigned, false), /data-(un)?assign-booking/);
  assert.equal(journalNumber({ ID: "import:2042:0-D9", Number: 118 }), "118");
  assert.equal(journalNumber({ ID: "manual-entry" }), "");
  // Where an import came from is no description of the booking.
  const sourced = assignedPanel([{ ...assigned[0], Reference: "source:" + "f".repeat(64) }], false);
  assert.ok(!sourced.includes("source:"));
  assert.ok(assignedPanel([{ ...assigned[0], Reference: "R-7" }], false).includes("R-7"));
});

test("the dialog selects no more bookings than one request assigns", () => {
  // A form with just the parts the dialog reads.
  const part = () => {
    const handlers = {};
    return {
      handlers,
      hidden: false,
      disabled: false,
      textContent: "",
      innerHTML: "",
      addEventListener: (type, fn) => (handlers[type] = fn),
    };
  };
  const parts = {
    "[data-booking-list]": part(),
    "[data-booking-sum]": part(),
    "[data-booking-prev]": part(),
    "[data-booking-next]": part(),
  };
  const form = {
    isConnected: true,
    querySelector: (selector) => parts[selector],
    elements: { bookingSearch: { ...part(), value: "" }, unassignedOnly: { ...part(), checked: true }, reason: part() },
  };
  const bookings = Array.from({ length: maxAssigned + 1 }, (_, i) => ({
    ID: "import:practice:" + (i + 1),
    Kind: "income",
    Amount: 100,
    Date: "2042-06-01",
    SourceRevision: 1,
    Revision: 0,
  }));
  bindAssignmentChoices(form, "event", { bookings }, async () => ({ bookings: [] }));
  const tick = (b, checked) => {
    const box = { value: b.ID, checked };
    parts["[data-booking-list]"].handlers.change({ target: box });
    return box;
  };
  for (const b of bookings.slice(0, maxAssigned)) tick(b, true);
  assert.equal(form.selected.size, maxAssigned);
  const request = form.request;
  const refused = tick(bookings[maxAssigned], true);
  assert.equal(refused.checked, false);
  assert.equal(form.selected.size, maxAssigned);
  assert.equal(form.request, request);
  assert.match(parts["[data-booking-sum]"].textContent, /^Up to 500 bookings/);
  // Unticking stays possible, and then another booking can take its place.
  tick(bookings[0], false);
  assert.equal(form.selected.size, maxAssigned - 1);
  assert.equal(tick(bookings[maxAssigned], true).checked, true);
  assert.ok(form.selected.has(bookings[maxAssigned].ID));
  assert.match(parts["[data-booking-sum]"].textContent, /^500 bookings selected/);
});

test("last year's figures stand beside each line of the event statement", () => {
  const plain = festivalPanel(own);
  assert.doesNotMatch(plain, /statement-compare|Last year/);
  // Last year had cashbook bookings and a sheet; this year has neither.
  const previous = { name: "Practice event", yearName: "Practice year", rows: [...own, ...assignedRows(assigned)] };
  // Names are marked as user data with invisible characters; the test reads past them.
  const html = festivalPanel([row("income", { Amount: 25000 }, "tickets")], previous).replace(/[\u2062\u2063]/g, "");
  assert.match(html, /<section id="event-statement" class="statement-compare">/);
  assert.match(html, /<span>Last year<\/span><strong>Practice event<\/strong><span>Practice year<\/span>/);
  const lines = [...html.matchAll(/<span class="statement-row"><span>(.*?)<\/span><span class="num">(.*?)<\/span><span class="num previous"><span class="visually-hidden">Last year<\/span> (.*?)<\/span><\/span>/g)]
    .map((m) => m.slice(1));
  assert.deepEqual(lines.find((l) => l[0] === "Other income"), ["Other income", eur(25000), eur(10000)]);
  assert.deepEqual(lines.find((l) => l[0] === "Direct expenses"), ["Direct expenses", eur(0), eur(-4000)]);
  // A line only last year had shows nothing this year.
  assert.deepEqual(lines.find((l) => l[0] === "From the cashbook"), ["From the cashbook", eur(0), eur(111000)]);
  const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  assert.match(html, new RegExp('<p class="statement-total"><span>Result</span><span class="num">' + literal(eur(25000)) + '</span><span class="num previous"><span class="visually-hidden">Last year</span> ' + literal(eur(117000))));
});
