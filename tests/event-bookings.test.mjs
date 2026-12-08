import test from "node:test";
import assert from "node:assert/strict";
import { assignedRows, assignedSummary, eur, eventResultRows, eventStatementSummary, summary } from "../web/domain.js";
import { festivalStatement } from "../web/festabrechnung.js";
import { tablesFor } from "../web/layouts.js";
import { overview } from "../web/workplace.js";
import { assignedPanel, journalPosition, sheetPanel } from "../web/event-bookings.js";

const day = "2042-06-14";
const row = (Kind, Data, ID = Kind) => ({ ID, Kind, Data: { Date: day, ...Data } });
// Synthetic cashbook bookings of every kind an event can take, as the server delivers them.
const booking = (ID, Kind, Amount) => ({
  ID, Kind, Date: day, Label: "Synthetic " + Kind, Reference: "", Category: "",
  Event: "practice", EventName: "", Amount, SourceRevision: 1, Revision: 1,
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
    statement.blocks[0].rows.find((r) => r[0] === "Shared costs").slice(1),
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

test("the event panel lists assigned bookings with their journal position and signed amount", () => {
  assert.equal(assignedPanel([], false), "");
  const html = assignedPanel(assigned, true);
  assert.equal(html.match(/data-unassign-booking=/g).length, assigned.length);
  assert.match(html, /data-assign-bookings/);
  assert.ok(html.includes("<td>4</td>"));
  assert.ok(html.includes(eur(-2500)) && html.includes(eur(-40000)));
  assert.ok(html.includes(eur(111000)));
  assert.doesNotMatch(assignedPanel(assigned, false), /data-(un)?assign-booking/);
  assert.equal(journalPosition("import:2042:118"), "118");
  assert.equal(journalPosition("manual-entry"), "");
});
