// What the check of the receipts keeps and shows, apart from its window.
import assert from "node:assert/strict";
import test from "node:test";
import german from "../web/i18n-de.json" with { type: "json" };
import { createTranslator } from "../web/i18n.js";
import { evidenceOf, keepMarks, keptMarks, queryText, stampOf, stateOf } from "../web/receipt-check.js";

const row = (ID, Kind, Data = {}, Revision = 1) => ({ ID, Kind, Revision, Data });
// A browser's store, or one that takes nothing.
const store = (full = false) => {
  const kept = new Map();
  return {
    kept,
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => { if (full) throw Error("full"); kept.set(key, value); },
    removeItem: (key) => kept.delete(key),
  };
};

test("a booking is documented by its own files and those of what it settles", () => {
  const rows = [
    row("spent", "expense"), row("paid", "expense", { Fields: { bill: "bill" } }), row("bill", "bill"),
    row("claim", "sponsorship"), row("part", "payment", { Reference: "claim" }), row("back", "refund", { Reference: "spent" }),
    row("f10", "attachment", { Reference: "spent", Filename: "page 10.jpg" }), row("f2", "attachment", { Reference: "spent", Filename: "page 2.jpg" }),
    row("fb", "attachment", { Reference: "bill", Filename: "invoice.pdf" }), row("fp", "attachment", { Reference: "paid", Filename: "till slip.jpg" }),
    row("fc", "attachment", { Reference: "claim", Filename: "contract.pdf" }), row("o1", "original", { Reference: "part", Number: 3 }),
    row("slip", "note", { Reference: "spent" }),
  ];
  const evidence = evidenceOf(rows), of = (id) => evidence(rows.find((r) => r.ID === id)).map(({ file, booking }) => file.ID + " of " + booking);
  assert.deepEqual(of("spent"), ["f2 of spent", "f10 of spent"]);
  assert.deepEqual(of("paid"), ["fp of paid", "fb of bill"]);
  assert.deepEqual(of("part"), ["o1 of part", "fc of claim"]);
  // What a repayment refers to is a booking of its own on the list.
  assert.deepEqual(of("back"), []);
});

test("a mark holds for what was looked at and for nothing later", () => {
  const held = (Data, Revision = 1) => [{ file: row("f", "attachment", Data, Revision), booking: "a" }];
  const files = held({ FileAvailable: true }), stamp = stampOf(row("a", "expense"), files);
  assert.equal(stateOf(undefined, stamp), "open");
  assert.equal(stateOf({ stamp }, stamp), "checked");
  for (const later of [stampOf(row("a", "expense", {}, 2), files), stampOf(row("a", "expense"), []), stampOf(row("a", "expense"), held({ FileAvailable: true }, 2))])
    assert.equal(stateOf({ stamp }, later), "changed");
  // The file of a receipt may arrive after the check, which had only its name.
  assert.equal(stateOf({ stamp: stampOf(row("a", "expense"), held({})) }, stamp), "changed");
  // Whether donor data may be shown changes with the view, not with the document.
  const original = (Data) => stampOf(row("a", "donation"), [{ file: row("o", "original", Data), booking: "a" }]);
  assert.equal(original({ PDF: "" }), original({ PDF: "JVBERi0=" }));
  // What was unclear stays on the list until it is settled.
  assert.equal(stateOf({ stamp, query: "Whose is it?" }, "later"), "query");
});

test("marks are kept for one account and one workspace", () => {
  globalThis.localStorage = store();
  const marks = new Map([["a", { stamp: "1 f:1" }], ["b", { stamp: "2", query: "Whose is it?" }]]);
  assert.equal(keepMarks("reader", "ledger", marks), true);
  assert.deepEqual(keptMarks("reader", "ledger"), marks);
  assert.equal(keptMarks("other", "ledger").size + keptMarks("reader", "event").size, 0);
  // Without any, nothing is left behind.
  keepMarks("reader", "ledger", new Map());
  assert.equal(localStorage.kept.size, 0);
});

test("what cannot be read or kept is no mark", () => {
  globalThis.localStorage = store();
  for (const broken of ["{", "null", "[1]", '"text"', '{"a":1,"b":[1],"c":["1",2],"d":null}']) {
    localStorage.setItem("bonfire-checked:reader:ledger", broken);
    assert.equal(keptMarks("reader", "ledger").size, 0, broken);
  }
  localStorage.setItem("bonfire-checked:reader:ledger", JSON.stringify({ a: ["1", "x".repeat(5000)] }));
  assert.equal(keptMarks("reader", "ledger").get("a").query.length, 1000);
  globalThis.localStorage = store(true);
  assert.equal(keepMarks("reader", "ledger", new Map([["a", { stamp: "1" }]])), false);
  delete globalThis.localStorage;
  assert.equal(keptMarks("reader", "ledger").size, 0);
  assert.equal(keepMarks("reader", "ledger", new Map()), false);
});

test("the queries are copied one per line, in the interface's language", () => {
  const at = (data, kind = "expense") => row("a", kind, { Date: "2043-03-05", Amount: 8750, ...data });
  const text = queryText([
    { row: at({ Label: "No. 4711" }), number: 7, query: "Whose is it?\n\nIt names  nobody." },
    { row: at({ Label: "Raffle" }, "income"), number: 8, query: "Counted by whom?" },
  ], createTranslator(german));
  assert.deepEqual(text.replaceAll("\u00a0", " ").split("\r\n"), [
    "Nr. 7 · 05.03.2043 · No. 4711 · −€ 87,50: Whose is it? It names nobody.",
    "Nr. 8 · 05.03.2043 · Raffle · € 87,50: Counted by whom?",
  ]);
  assert.doesNotMatch(text, /[\u2062\u2063]/);
});
