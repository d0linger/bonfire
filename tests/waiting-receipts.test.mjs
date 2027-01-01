// What the list of waiting receipts shows, checked without a browser.
import assert from "node:assert/strict";
import test from "node:test";
import { matches } from "../web/receipt-match.js";
import { giveNote } from "../web/receipt-outbox.js";

test("a note from elsewhere shows in its row, unless something else is being typed there", () => {
  const given = (Note, value, now) => {
    const input = { value }, x = { Note, row: { querySelector: () => input } };
    giveNote(x, now);
    return [x.Note, input.value];
  };
  assert.deepEqual(given("", "", "Primer"), ["Primer", "Primer"]);
  assert.deepEqual(given("Primer", " Primer ", "Gloss"), ["Gloss", "Gloss"]);
  assert.deepEqual(given("", "Under", "Primer"), ["Primer", "Under"]);
  // Without the sheet there is no row.
  const behind = { Note: "" };
  giveNote(behind, "Primer");
  assert.equal(behind.Note, "Primer");
});

test("a receipt fits the booking of its amount that is nearest to its day, if there is just one", () => {
  const booking = (ID, Date, Amount = 4290) => ({ ID, Kind: "expense", Data: { Date, Amount } });
  const receipt = (ID, day, Amount = 4290) => ({ ID, Printed: day && day + "T16:21", Amount });
  const fits = (receipts, ...bookings) => Object.fromEntries([...matches(receipts, bookings)].map(([id, row]) => [id, row.ID]));
  const one = receipt("r", "2026-12-30");
  assert.deepEqual(fits([one], booking("a", "2026-12-30"), booking("b", "2026-12-30", 4291)), { r: "a" });
  // Entered up to three days later or before, also over the end of a year.
  assert.deepEqual(fits([one], booking("a", "2027-01-02")), { r: "a" });
  assert.deepEqual(fits([one], booking("a", "2026-12-27")), { r: "a" });
  assert.deepEqual(fits([one], booking("a", "2027-01-03"), booking("b", "2026-12-26")), {});
  // The nearest of several, but not one of two that are just as near.
  assert.deepEqual(fits([one], booking("a", "2026-12-28"), booking("b", "2026-12-31")), { r: "b" });
  assert.deepEqual(fits([one], booking("a", "2026-12-29"), booking("b", "2026-12-31")), {});
  // Two receipts of one amount each find their own, and a single booking goes to the nearer one.
  const two = [receipt("r", "2026-12-28"), receipt("q", "2026-12-30")];
  assert.deepEqual(fits(two, booking("a", "2026-12-28"), booking("b", "2026-12-30")), { r: "a", q: "b" });
  assert.deepEqual(fits(two, booking("a", "2026-12-28")), { r: "a" });
  // The same receipt photographed twice fits twice: attached once, the other one fits no more.
  assert.deepEqual(fits([receipt("r", "2026-12-28"), receipt("q", "2026-12-28")], booking("a", "2026-12-28")), { r: "a", q: "a" });
  // Without both day and amount nothing is said.
  assert.deepEqual(fits([receipt("r", ""), receipt("q", "2026-12-28", 0), { ID: "p" }], booking("a", "2026-12-28"), booking("b", "2026-12-28", 0)), {});
});
