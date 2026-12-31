// What the list of waiting receipts shows, checked without a browser.
import assert from "node:assert/strict";
import test from "node:test";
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
