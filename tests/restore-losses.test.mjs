// What a restore takes away: as the dialog shows it and as the Excel file holds it. Every name and amount is invented.
import assert from "node:assert/strict";
import test from "node:test";
import { wordings } from "../ops/i18n-catalogue.mjs";
import { addWordings, createTranslator } from "../web/i18n.js";
import { lossSheet } from "../web/report-sheet.js";
import { lossesView, lossLines } from "../web/restore-losses.js";
import { sheetOf } from "./sheet.mjs";

const german = createTranslator(await wordings());
// The script that makes the file knows every wording (build.mjs).
addWordings(await wordings());
const entry = (State, Kind, Label, Amount, more = {}) => ({
  State, ID: Label, Kind, Workspace: "General cashbook", General: true, Names: {}, Receipts: 0, ...more, Data: { Label, Date: "2368-04-05", Amount, ...more.Data },
});
const receipt = (more = {}) => ({ ID: "r", Name: "till.jpg", Note: "", By: "", Own: false, At: "2368-04-06T22:30:00Z", Preview: null, Printed: "", Amount: 0, ...more });
const losses = (Entries, Receipts = []) => ({ Known: true, Entered: true, Entries, Receipts });
// The texts of the view one by one, as the page translates them.
const texts = (html) => html.replace(/<svg[\s\S]*?<\/svg>/g, "").split(/<[^<>]*>/).map((text) => text.replace(/\u00a0/g, " ").trim()).filter(Boolean);
const headings = (html) => [...html.matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1]);

test("the dialog names what is missing, changed and there again", () => {
  const html = lossesView(losses([
    entry("missing", "expense", "Fuel", 8443, { Receipts: 1 }),
    entry("missing", "income", "Collection <b>", 41250),
    entry("missing", "count", "Closing count", 7000, { General: false, Workspace: "Fair & dance", Names: { Wallet: "Till 1" } }),
    entry("changed", "expense", "Cards", 6480),
    entry("back", "income", "Dues", 100),
    entry("back", "income", "Dues again", 100),
  ], [receipt(), receipt(), receipt()]));
  assert.deepEqual(headings(html), [
    "Missing afterwards: 2 bookings · 1 cash count · 3 waiting receipts", "Changed since, afterwards as in the backup again: 1 booking", "Deleted since, afterwards there again: 2 bookings",
  ]);
  assert.deepEqual(headings(html).map((text) => german(text)), [
    "Das fehlt danach: 2 Buchungen · 1 Zählung · 3 wartende Belege", "Seither geändert, danach wieder wie im Backup: 1 Buchung", "Seither gelöscht, danach wieder da: 2 Buchungen",
  ]);
  const said = texts(html);
  assert.ok(said.includes("−€ 84,43") && said.includes("€ 412,50") && said.includes("With a document"), said.join("|"));
  // What the users wrote stays text; a count says whose it is, and what is not in the cashbook where it is.
  assert.match(html, /<span translate="no">Collection &lt;b&gt;<\/span>/);
  assert.match(html, /Closing count · <span translate="no">Till 1<\/span><small><span translate="no">Fair &amp; dance<\/span><\/small>/);
  assert.equal(html.match(/<small>/g).length, 1);
  assert.match(html, /data-losses="file"/);
});

test("a long list opens on demand", () => {
  const many = Array.from({ length: 23 }, (_, i) => entry("missing", "expense", "Purchase " + (i + 1), 100 + i));
  const [first, more] = lossesView(losses(many)).split("<details>");
  assert.deepEqual([first.match(/<li>/g).length, more.match(/<li>/g).length], [10, 13]);
  assert.match(more, /<summary>Show 13 more<\/summary>/);
  assert.equal(german("Show 13 more"), "Weitere 13 anzeigen");
});

test("without anything to enter again it says so", () => {
  const nothing = lossesView({ Known: true, Entered: false, Entries: [], Receipts: [] });
  assert.deepEqual(headings(nothing), ["Nothing was entered after this backup."]);
  const others = lossesView(losses([]));
  assert.deepEqual(headings(others), ["No booking is missing afterwards."]);
  assert.match(others, /Everything else is as in the backup again too/);
  // Where nobody can tell, it never looks as if nothing were missing.
  const unknown = lossesView({ Known: false, Entered: false, Entries: [], Receipts: [] });
  assert.deepEqual(headings(unknown), ["BONFIRE cannot list what is missing afterwards."]);
  for (const html of [nothing, others, unknown]) assert.doesNotMatch(html, /data-losses|Missing afterwards|<li>/);
  assert.match(lossesView(losses([], [receipt()])), /<h3>Missing afterwards: 1 waiting receipt<\/h3>[\s\S]*data-losses="file"/);
});

test("the file holds what it takes to enter everything again", async () => {
  const lines = lossLines(losses([
    entry("missing", "transfer", "To the bank", 50000, { Names: { Account: "Till", To: "Bank" }, Data: { Method: "Bar" } }),
    entry("changed", "expense", "Fuel", 8443, { Receipts: 2, Names: { Account: "Bank", Contact: "Pump Works Ltd" }, Data: { Method: "Überweisung", Category: "Vehicles", Note: "=1+1", Fields: { issuer: "Pump Works" } } }),
    entry("back", "income", "Dues", 100, { General: false, Workspace: "Fair", Names: { Wallet: "Till 1", Bar: "Grill" }, Data: { Fields: { payer: "A. Sample" } } }),
  ], [receipt(), receipt({ Note: "Hoses", Printed: "2368-04-05T17:42", Amount: 1999 })]), "de");
  const { cells, part } = await sheetOf(await lossSheet({ title: "Nach dem Backup vom 2368-04-04", lines }, { language: "de" }).arrayBuffer());
  const table = (row) => [..."ABCDEFGHIJKLMNO"].map((letter) => cells.get(letter + row)?.v ?? "");
  const day = 171030; // 2368-04-05, counted from 1899-12-30
  assert.deepEqual(table(1), ["Nach der Wiederherstellung", "Arbeitsbereich", "Datum", "Art", "Bezeichnung", "Betrag", "Zahlweg", "Konto", "Ziel", "Geldtasche", "Bar", "Kategorie", "Kontakt", "Notiz", "Belege"]);
  assert.deepEqual([2, 3, 4, 5, 6].map(table), [
    ["Fehlt", "Allgemeines Kassenbuch", day, "Interner Transfer", "To the bank", 500, "Bar", "Till", "Bank", "", "", "", "", "", ""],
    ["Wie im Backup", "Allgemeines Kassenbuch", day, "Ausgabe", "Fuel", -84.43, "Überweisung", "Bank", "", "", "", "Vehicles", "Pump Works Ltd", "=1+1", 2],
    ["Wieder da", "Fair", day, "Einnahme", "Dues", 1, "", "", "", "Till 1", "Grill", "", "A. Sample", "", ""],
    // Taken after midnight in Vienna.
    ["Fehlt", "", day + 2, "Wartender Beleg", "till.jpg", "", "", "", "", "", "", "", "", "", 1],
    ["Fehlt", "", day, "Wartender Beleg", "Hoses", 19.99, "", "", "", "", "", "", "", "", 1],
  ]);
  // Text that looks like a formula is none, and the wide table lies across the paper.
  assert.ok([...cells.values()].every((cell) => !cell.f));
  assert.match(part("xl/worksheets/sheet1.xml"), /<dimension ref="A1:O6"\/>[\s\S]*orientation="landscape"/);
});
