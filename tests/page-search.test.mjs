import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createTranslator } from "../web/i18n.js";
import { wordings } from "../ops/i18n-catalogue.mjs";
import { addWordings } from "../web/i18n.js";

// The wordings that come with the script.
addWordings(JSON.parse(await readFile(new URL("../web/i18n-de-pages.json", import.meta.url), "utf8"))["page-search"]);
const { allPlaces, placeList, placesFor } = await import("../web/page-search.js");
const everything = { knows: () => true, keeps: true, books: true, reports: true, audits: false, writes: true, open: true, cash: true, running: true, event: false, offers: () => true };
const german = createTranslator(await wordings());
// The language the page is shown in.
const shown = (lang) => { globalThis.document = lang ? { documentElement: { lang } } : undefined; };
test.beforeEach(() => shown("de"));
test.afterEach(() => shown(""));
const found = (query, reach = {}) => placesFor(query, { ...everything, ...reach }), names = (query, reach) => found(query, reach).places.map(({ title }) => german(title));
const first = (query, reach) => { const { places, first: n } = found(query, reach); return places.slice(0, n).map(({ title }) => german(title)); };

test("a page is found by its name, by what is said of it and by other words", () => {
  // The name first, however it is written; what has it elsewhere only follows.
  assert.deepEqual(first("kassa"), ["Kassa prüfen", "Kassenbuch", "Kassabelege drucken", "Kassenprüfung eintragen", "Für die Kassenprüfer"]);
  assert.deepEqual(first("KASSENPRUEFER"), ["Für die Kassenprüfer"]);
  assert.deepEqual(first("kassaprüf"), ["Kassenprüfung eintragen", "Für die Kassenprüfer"]);
  for (const typed of ["kassabuch", "kasse", "kassen", "kassenb"]) assert.ok(names(typed).includes("Kassenbuch"), typed);
  // Words nobody put in a name.
  for (const [query, name] of [["mahnung", "Zahlungserinnerung"], ["jhv", "Für die Hauptversammlung"], ["fingerabdruck", "Konto und Sicherheit"], ["geld zählen", "Kassa prüfen"], ["sicherung wiederherstellen", "Backup"],
    ["iban", "Organisationsprofil"], ["finanzamt", "Spendenmeldung ans Finanzamt"], ["festmappe", "Veranstaltungsmappe"], ["elba", "Kontoauszug vergleichen"], ["excel", "Jahresbericht als Excel-Datei"]])
    assert.ok(names(query).includes(name), query + " finds " + names(query).join(", "));
  // Every word has to fit, a single letter finds nothing, and neither does an amount.
  assert.deepEqual(names("kassa drucken"), ["Kassabelege drucken"]);
  for (const query of ["", " ", "k", "xylophon", "kassa xylophon", "87,50", ">500"]) assert.deepEqual(found(query), { places: [], first: 0 }, query);
  // In English the names are the English ones, and what somebody types in German finds the same pages.
  shown("en");
  assert.deepEqual([first("backup"), names("sicherung").includes("Backup"), names("mahnung").includes("Zahlungserinnerung")], [["Backup"], true, true]);
  for (const query of ["task", "tasks", "to-do", "aufgaben"]) assert.ok(found(query).places.some(({ id }) => id === "task"), query);
});

test("nobody is shown a page that the account does not have", () => {
  const reading = { keeps: false, books: false, reports: false, writes: false, open: false, cash: false, running: false, knows: (page) => !["Benutzer", "Backup", "Systemstatus", "Berichte"].includes(page) };
  assert.deepEqual(names("benutzer", reading), []);
  assert.deepEqual(names("erfassen", reading), []);
  assert.ok(names("belege prüfen", reading).includes("Belege prüfen"));
  // A closed year takes no bookings, and its reports stay.
  assert.ok(!names("buchung erfassen", { open: false }).includes("Buchung erfassen") && names("hauptversammlung", { open: false }).includes("Für die Hauptversammlung"));
  // Templates belong to the workspace that is open, and a fiscal year is created before there is any.
  assert.ok(!names("vorlagen", { writes: false }).includes("Vorlagen") && names("vorlagen").includes("Vorlagen"));
  assert.ok(names("geschäftsjahre", { books: false, writes: false, open: false, cash: false }).includes("Geschäftsjahre") && !names("geschäftsjahre", reading).includes("Geschäftsjahre"));
  // What belongs to an event is there while one is open.
  assert.ok(!names("geldtaschen").includes("Geldtaschen") && names("geldtaschen", { event: true }).includes("Geldtaschen"));
  assert.ok(!names("veranstaltungsmappe", { offers: ({ id }) => id !== "folder" }).includes("Veranstaltungsmappe"));
});

test("the list shows the best and keeps the rest behind a press", () => {
  const markup = placeList({ places: allPlaces.slice(0, 4), first: 3 });
  assert.deepEqual([markup.match(/<li>/g).length, markup.match(/<li hidden>/g).length, markup.includes("Show 1 more")], [3, 1, true]);
  assert.ok(!placeList({ places: allPlaces.slice(0, 2), first: 2 }).includes("data-more-places"));
  assert.equal(placeList({ places: [], first: 0 }), "");
});

test("every page has other words for it, in German and in English", async () => {
  const others = JSON.parse(await readFile(new URL("../web/page-words.json", import.meta.url), "utf8")), ids = allPlaces.map(({ id }) => id);
  assert.deepEqual(Object.keys(others).filter((id) => !ids.includes(id)), []);
  assert.deepEqual(ids.filter((id, i) => !others[id] || ids.indexOf(id) !== i), []);
});
