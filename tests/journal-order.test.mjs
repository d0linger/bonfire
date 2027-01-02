import assert from "node:assert/strict";
import test from "node:test";
import { inOrder, isNewestFirst, newestFirst, pressed, turned } from "../web/journal-order.js";

const row = (ID, values) => ({ ID, Kind: "expense", Data: {}, values });
// By their date, the oldest first, as the list hands them over.
const rows = [
  row("a", { number: 1, name: "Opening", in: 90000 }), row("b", { number: 2, name: "Öl", partner: "Zacher", out: 1200 }),
  row("c", { number: 3, name: "Ölfilter", partner: "", out: 9900 }), row("d", { name: "Pledge 10", partner: "adler", in: 5000 }),
  row("e", { number: 4, name: "Pledge 9", partner: "Adler", in: 5000 }),
];
const order = (by, down) => inOrder(rows, { by, down }, (r, column) => r.values[column]).map(({ ID }) => ID).join("");

test("the cashbook's list is sorted by any of its columns", () => {
  assert.deepEqual([order("date", true), order("date", false)], ["edcba", "abcde"]);
  // What has nothing in a column stands at the end, whichever way it is sorted; of two alike the newer is first.
  assert.deepEqual([order("out", true), order("out", false)], ["cbeda", "bceda"]);
  assert.deepEqual([order("in", true), order("in", false)], ["aedcb", "edacb"]);
  assert.deepEqual([order("number", true), order("number", false)], ["ecbad", "abced"]);
  // Names as a dictionary has them: umlauts with their vowel, a number by its size, capitals alike.
  assert.deepEqual([order("name", false), order("name", true)], ["bcaed", "deacb"]);
  assert.equal(order("partner", false).slice(0, 3).split("").sort().join(""), "bde");
  assert.equal(order("partner", false)[2], "b");
  assert.equal(rows.map(({ ID }) => ID).join(""), "abcde", "the rows handed over stay as they are");
});

test("a heading sorts by its column, and a second press turns it round", () => {
  assert.deepEqual(pressed(newestFirst, "date"), { by: "date", down: false });
  // What is looked for stands on top: the highest amount, the first name.
  assert.deepEqual(pressed(newestFirst, "out"), { by: "out", down: true });
  assert.deepEqual(pressed(newestFirst, "partner"), { by: "partner", down: false });
  assert.deepEqual(pressed(pressed(newestFirst, "out"), "out"), { by: "out", down: false });
  assert.deepEqual(pressed(pressed(newestFirst, "out"), "date"), newestFirst);
  // The menu of a list without headings turns the date round, whatever it was sorted by.
  assert.deepEqual([turned(newestFirst), turned(turned(newestFirst)), turned({ by: "out", down: true })], [{ by: "date", down: false }, newestFirst, newestFirst]);
  assert.deepEqual([newestFirst, { by: "date", down: false }, { by: "out", down: true }].map(isNewestFirst), [true, false, false]);
});
