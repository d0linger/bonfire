import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { catalogue } from "../ops/i18n-catalogue.mjs";
import { createTranslator, translateLead } from "../web/i18n.js";
import { appNamed, appWorded, described, named, own } from "../web/workplace.js";

const read = async (path) => readFile(new URL(path, import.meta.url), "utf8");
const german = JSON.parse(await read("../web/i18n-de.json"));
const internal = JSON.parse(await read("../ops/i18n-internal.json"));
const translate = createTranslator(german);
const values = (text) => text.split("{}").length - 1;

test("every interface text has a German wording or is listed as internal", async () => {
  const texts = await catalogue();
  assert.ok(texts.size > 1500, "The catalogue lost most of the interface texts.");
  assert.deepEqual(
    [...texts.keys()].filter((key) => !Object.hasOwn(german, key) && !internal.includes(key)),
    [],
    "Add these texts to web/i18n-de.json, or to ops/i18n-internal.json when they are never shown.",
  );
  // The internal list only excuses strings that still exist and have no wording.
  assert.deepEqual(internal.filter((key) => !texts.has(key)), []);
  assert.deepEqual(internal.filter((key) => Object.hasOwn(german, key)), []);
});

test("German wordings keep every inserted value and are never empty", () => {
  for (const [source, target] of Object.entries(german)) {
    assert.equal(values(target), values(source), source);
    assert.ok(target.trim(), source);
  }
});

test("the server's audit labels have German wordings", async () => {
  const labels = [...(await read("../audit_labels.go")).matchAll(/"[^"\n]+":\s*"([^"\n]+)"/g)].map((match) => match[1]);
  assert.ok(labels.length > 60, "The audit labels were not found.");
  for (const action of ["backup", "probe", "promote", "test"]) labels.push("Backup · started " + action);
  const missing = labels.flatMap((label) => label.split(" · ")).filter((part) => !Object.hasOwn(german, part));
  assert.deepEqual([...new Set(missing)], []);
});

test("texts are translated as phrases, templates and joined statements", () => {
  assert.equal(translate("Save"), "Speichern");
  assert.equal(translate("\n    Save  "), "\n    Speichern  ");
  assert.equal(translate("Totals of the 3 entries shown"), "Summen der 3 angezeigten Einträge");
  assert.equal(translate("Closing count pending for 2 of 5 wallets:"), german["Closing count pending for {} of {} wallets:"].replace("{}", "2").replace("{}", "5"));
  // A middle dot joins statements that are translated one by one.
  assert.equal(translate("Receipt 12 · Cash · Sommerfest"), "Beleg 12 · Bar · Sommerfest");
  // A value that is itself interface wording follows the language.
  assert.equal(translate("Save PDF preview"), german["Save PDF preview"]);
  assert.equal(translate("Feuerwehr Probeort / Administration / Users"), "Feuerwehr Probeort / Verwaltung / Benutzer");
  // A caption with its value, on its own or inside a longer wording.
  assert.equal(translate("Payment method: Bank transfer"), "Zahlweg: Überweisung");
  assert.equal(translate("Category: Fest"), "Kategorie: Fest");
  assert.equal(translate("Remove filter – Payment method: Cash"), "Filter entfernen – Zahlweg: Bar");
  assert.equal(translate("Signed in 3 May 2026, 14:10:49"), "Angemeldet: 3. Mai 2026, 14:10:49");
});

test("the user's own words and plain figures stay as written", () => {
  for (const text of ["Sommerfest 2026", "Getränkeeinkauf Müller", "€ 1.250,00", "09.03.2026", ""])
    assert.equal(translate(text), text);
  // An inserted name is never read as a template of its own.
  assert.equal(translate("Move to Event Technik"), "Nach Event Technik verschieben");
  assert.equal(translate("Event 4711"), "Ereignis 4711");
  // "Event" and "Version" are German words too; only a number or code makes them interface wording.
  for (const text of ["Event Technik", "Event Technik Miete 2026", "Version neu", "Revision Feuerlöscher"])
    assert.equal(translate(text), text);
  assert.equal(translate("Version 7"), "Fassung 7");
});

test("names and descriptions are marked by where they come from, not by what they say", () => {
  const mine = (text) => '<span translate="no">' + text + "</span>";
  assert.equal(own("R&D <North>"), mine("R&amp;D &lt;North&gt;"));
  assert.equal(own(""), "");
  assert.equal(own(null), "");
  // A wallet someone calls "Opening count" keeps that name in every language.
  assert.equal(own("Opening count"), mine("Opening count"));
  const row = (Kind, Label) => ({ Kind, Data: { Label } });
  // Only the description the application itself writes for that kind of record follows the language.
  assert.equal(described(row("count", "Opening count")), "Opening count");
  assert.equal(described(row("income", "Opening count")), mine("Opening count"));
  // A name inside such a description is still the user's: a wallet called "Cash" is not reworded.
  assert.equal(described(row("income", "Bar settlement Cash")), "Bar settlement " + mine("Cash"));
  assert.equal(translate("Bar settlement "), "Barabrechnung ");
  assert.equal(described(row("opening", "Prior-year opening balance · 2025")), "Prior-year opening balance · " + mine("2025"));
  assert.equal(described(row("income", "Cash settlement for all wallets")), "Cash settlement for all wallets");
  assert.equal(appWorded(row("original", "Issue original")), true);
  assert.equal(appWorded(row("account", "Issue original")), false);
  assert.equal(described(row("expense", "<b>Miete</b>")), mine("&lt;b&gt;Miete&lt;/b&gt;"));
  assert.equal(described(row("contact", "Save")), mine("Save"));
  assert.equal(named({ General: true, Name: "General cashbook" }), "General cashbook");
  assert.equal(named({ General: false, Name: "General cashbook" }), mine("General cashbook"));
  assert.equal(named({ General: true, Name: "Hauptkassa" }), mine("Hauptkassa"));
  assert.equal(appNamed({ General: true, Name: "General cashbook" }), true);
  assert.equal(appNamed({ Name: "General cashbook" }), false);
});

test("a list entry marked as leading wording keeps the name after the first middle dot", () => {
  assert.equal(translateLead(translate, "Wallet · Cash"), "Geldtasche · Cash");
  assert.equal(translateLead(translate, "Expense · Save · 03/05/2026 · € 12,50"), "Ausgabe · Save · 03/05/2026 · € 12,50");
  assert.equal(translateLead(translate, "Save"), "Speichern");
  // Without the mark every statement is reworded, which is right for interface lists only.
  assert.equal(translate("Wallet · Cash"), "Geldtasche · Bar");
});
