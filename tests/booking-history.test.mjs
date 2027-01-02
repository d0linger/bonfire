import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { addWordings, createTranslator } from "../web/i18n.js";
import { wordings } from "../ops/i18n-catalogue.mjs";

addWordings(JSON.parse(await readFile(new URL("../web/i18n-de-pages.json", import.meta.url), "utf8"))["booking-history"]);
const { bookingHistory, changesBetween } = await import("../web/booking-history.js");
const german = createTranslator(await wordings());

const contact = "6f1f0f4e-0000-4000-8000-000000000001", names = (id) => (id === contact ? "<i>Synthetic shop</i>" : "");
const before = { Date: "2027-01-04", Label: "Fuel", Amount: 11980, Method: "Überweisung", Fields: { issuer: "Synthetic station" }, Note: "" };
const step = (Did, Data, more = {}) => ({ At: "2027-01-05T18:42:00Z", By: "Synthetic cashier", Did, Kind: "expense", Data, ...more });
const plain = (text) => text?.replaceAll("\u00a0", " ");
// What is read on the page, one line for each of its elements.
const read = (markup) => plain(markup).split(/<\/(?:p|q|div|li)>/).map((part) => part.split(/<span class="visually-hidden">[^<]*<\/span> |<[^<>]*>/).join("").trim()).filter(Boolean);
const changed = (after) => changesBetween(before, { ...before, ...after }, names).map(({ title, from, to }) => [title, from, to].map((part) => plain(part)?.split(/<\/?span[^<>]*>/).join("")));

test("a correction names each detail with what stood there before", () => {
  assert.deepEqual(changed({ Amount: 11890 }), [["Amount", "€ 119,80", "€ 118,90"]]);
  assert.deepEqual(changed({ Date: "2027-01-05", Label: "Fuel, two <cars>" }), [["Date", "04/01/2027", "05/01/2027"], ["Description", "Fuel", "Fuel, two &lt;cars&gt;"]]);
  // Nothing stood there, or nothing does any more.
  assert.deepEqual(changed({ Contact: contact, Method: "" }), [["Payment method", "Bank transfer", "—"], ["Contact", "—", "<i>Synthetic shop</i>"]]);
  assert.deepEqual(changed({ Fields: { issuer: "Other station", iban: "AT611904300234573201" } }), [["Business partner", "Synthetic station", "Other station"], ["IBAN", "—", "AT61 1904 3002 3457 3201"]]);
  // An entry that is gone, such as a contact since removed, and words written where a link could stand.
  assert.deepEqual(changed({ Contact: "6f1f0f4e-0000-4000-8000-000000000002", Reference: "R 12" }), [["Contact", "—", "Linked entry"], ["Reference", "—", "R 12"]]);
});

test("what nobody reads on the page is only said to have changed, once", () => {
  assert.deepEqual(changed({ Allocations: { a: 5 }, Fields: { ...before.Fields, bankMark: "x", constructor: "y" } }), [["Further details", undefined, undefined]]);
  // The coins of an amount that changed go with it; counted anew for the same amount they are a change of their own.
  assert.deepEqual(changed({ Pieces: { 5000: 2 } }).map(([title]) => title), ["Further details"]);
  assert.deepEqual(changed({ Amount: 10000, Pieces: { 5000: 2 } }).map(([title]) => title), ["Amount"]);
  // Left out or empty is the same, and so is the order of the fields. The reason and the place in the list are no details.
  assert.deepEqual(changed({ Category: "", Contact: null, Pieces: {}, Allocations: null, Retired: false, Note: "Why", PostingOrder: 7 }), []);
  assert.deepEqual(changesBetween({ Fields: { due: "", payer: "A", issuer: "B" } }, { Fields: { issuer: "B", payer: "A" } }, names), []);
});

test("the history tells the latest step first, with who, when and why", () => {
  const after = { ...before, Amount: 11890, Note: "Digits swapped" };
  assert.deepEqual(read(bookingHistory([step("entered", before), step("corrected", after)], names)), [
    "Synthetic cashier · 5 January 2027, 19:42", "Amount € 119,80 → € 118,90", "Digits swapped",
    "Synthetic cashier · 5 January 2027, 19:42", "Entered with € 119,80",
  ]);
  const all = bookingHistory([step("entered", before), step("deleted", before), step("returned", before), step("moved", before, { From: { Name: "Synthetic <fair>", General: false } }), step("corrected", before)], names);
  assert.deepEqual(read(all).filter((_, i) => i % 2), ["Saved again without a change", "Moved here from Synthetic &lt;fair&gt;", "Entered again", "Deleted", "Entered with € 119,80"]);
  assert.ok(!/<fair>|<i>/.test(all), "what somebody typed is no markup");
  // One followed back only so far says that it began before.
  const cut = "What was before that is not listed here.";
  assert.ok(!all.includes(cut));
  assert.equal(read(bookingHistory([step("moved", before, { From: { Name: "Fair", General: false } }), step("corrected", after)], names)).at(-1), cut);
});

test("a note is told once, and none of those BONFIRE writes by itself", () => {
  const noted = { ...before, Note: "Two cars" }, later = (Note) => ({ ...before, Amount: 1, Note });
  const quotes = (steps, imported) => [...bookingHistory(steps, names, imported).matchAll(/<q[^>]*>(.*?)<\/q>/g)].map(([, text]) => text);
  // Alone it stands among the details above; the import's belongs to the evidence of the import.
  assert.deepEqual(quotes([step("entered", noted)]), []);
  assert.deepEqual(quotes([step("entered", noted), step("corrected", later("Wrong <amount>"))]), ["Wrong &lt;amount&gt;", "Two cars"]);
  assert.deepEqual(quotes([step("entered", noted), step("corrected", later("Why"))], true), ["Why"]);
  assert.deepEqual(quotes([step("entered", before), step("corrected", later("Eigene Buchung berichtigt")), step("corrected", later("Konflikt übernommen"))]), []);
  // Deleted or moved it still carries its last note, which says nothing about that.
  assert.deepEqual(quotes([step("entered", noted), step("deleted", noted), step("moved", noted, { From: { Name: "General cashbook", General: true } })]), ["Two cars"]);
});

test("in German every word of it has its wording", () => {
  for (const [english, wanted] of [["Entered with € 119,80", "Eingetragen mit € 119,80"], ["Moved here from", "Hierher umgebucht aus"], ["Saved again without a change", "Ohne Änderung noch einmal gespeichert"], ["What was before that is not listed here.", "Was davor war, ist hier nicht aufgelistet."], ["before", "vorher"], ["now", "jetzt"], ["History", "Verlauf"]])
    assert.equal(german(english), wanted);
});
