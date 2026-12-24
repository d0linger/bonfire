// The journal's search follows the table tests/search-vectors.json; the server
// searches all workspaces by the same one (server/search_test.go).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { bookingSearch } from "../web/booking-search.js";

const { bookings, queries } = JSON.parse(await readFile(new URL("./search-vectors.json", import.meta.url), "utf8"));

test("the search finds a booking by its words, amounts and dates", () => {
  for (const { query, finds } of queries) {
    const find = bookingSearch(query);
    const found = Object.fromEntries(Object.entries(bookings).map(([name, booking]) => [name, find(booking)]).filter(([, fields]) => fields));
    assert.deepEqual(found, finds, JSON.stringify(query));
  }
});

test("a booking is found by each word of its own description", () => {
  // A hit of the search across workspaces opens the journal narrowed to its description.
  for (const Label of ["Rechnung 12.3. über 87,50 €", "> 500 Lose", "Miete 2041", "12", "A+B (3x)", "1.234.56", "\\d* [x]"])
    assert.deepEqual(bookingSearch(Label)({ Label }), [], Label);
});

test("the journal also finds its own numbers and a contact's address", () => {
  assert.deepEqual(bookingSearch("57")({ Label: "Synthetic", Number: 57 }), []);
  assert.equal(bookingSearch("5")({ Label: "Synthetic", Number: 57 }), null);
  assert.deepEqual(bookingSearch("lane 4")({ Label: "Synthetic", Address: "Sample Lane 4" }), ["Address"]);
  // Nothing typed finds everything.
  assert.deepEqual(bookingSearch("  ")({}), []);
});
