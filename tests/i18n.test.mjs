import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { catalogue, sorted, wordings } from "../ops/i18n-catalogue.mjs";
import { createTranslator, sourceText, translateLead, unframed, verbatim } from "../web/i18n.js";
import { appNamed, appWorded, described, describedText, moduleList, named, namedText, overview, own } from "../web/workplace.js";
import { closingChecklist, closingVerdict } from "../web/closing.js";
import { sourceDetails } from "../web/booking-detail.js";
import { balanceLines } from "../web/fire-accounts.js";
import { walletPicker } from "../web/wallet-catalog.js";
import { backupNotices, eur, types } from "../web/domain.js";
import { checkSize } from "../web/files.js";

const read = async (path) => readFile(new URL(path, import.meta.url), "utf8");
const german = await wordings();
const internal = JSON.parse(await read("../ops/i18n-internal.json"));
const translate = createTranslator(german);
const values = (text) => text.split("{}").length - 1;

// UTF-8 read as a Windows code page turns "ä" into "Ã¤"; no wording has that.
test("the German wordings are valid UTF-8 text", () => {
  const broken = Object.entries(german).filter(([en, de]) => /Ã|Â|â€/.test(en + de));
  assert.deepEqual(broken, []);
});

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

// What the page's own script does not hold does not need to wait for its wording either.
test("a text that only a script loaded on demand holds has its wording there", async () => {
  const kept = { main: JSON.parse(await read("../web/i18n-de.json")), pages: JSON.parse(await read("../web/i18n-de-pages.json")) };
  assert.deepEqual(await sorted(), kept, "Run node ops/i18n-catalogue.mjs --sort.");
});

// A module of the page speaks before any other script has brought its wordings, even where one of them has a copy of it.
test("what the page's own modules say is worded without another script", async () => {
  const page = createTranslator(JSON.parse(await read("../web/i18n-de.json"))), now = Date.parse("2026-03-04T12:00:00Z");
  const inDays = (days) => new Date(now + days * 86400000 + 1000).toISOString();
  const said = [undefined, 0, 1, 5].flatMap((days) => backupNotices({ space: { low: true, full: days == null ? undefined : inDays(days) } }, now));
  assert.equal(new Set(said).size, 4);
  assert.throws(() => checkSize({ size: 5 << 20 }, 4), ({ message }) => said.push(message) > 0);
  assert.deepEqual(said.filter((text) => page(text) === text), []);
});

test("every German wording is found by the text it stands for", () => {
  // Statements joined by "·" are looked up one by one, so a wording of the
  // whole would never show.
  assert.deepEqual(Object.keys(german).filter((source) => source.includes("·")), []);
  assert.deepEqual(Object.keys(german).filter((source) => !source.includes("{}") && translate(source) !== german[source]), []);
});

test("German wordings keep every inserted value and are never empty", () => {
  for (const [source, target] of Object.entries(german)) {
    assert.equal(values(target), values(source), source);
    assert.ok(target.trim(), source);
  }
});

test("the server's audit labels have German wordings", async () => {
  const labels = [...(await read("../server/audit_labels.go")).matchAll(/"[^"\n]+":\s*"([^"\n]+)"/g)].map((match) => match[1]);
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
  // The position of an imported row is written with a lower-case second statement.
  assert.equal(translate("Sheet 2 · row 14"), "Blatt 2 · Zeile 14");
  // A value that is itself interface wording follows the language.
  assert.equal(translate("Save PDF preview"), german["Save PDF preview"]);
  assert.equal(translate("Feuerwehr Probeort / Administration / Users"), "Feuerwehr Probeort / Verwaltung / Benutzer");
  // A caption with its value, on its own or inside a longer wording.
  assert.equal(translate("Payment method: Bank transfer"), "Zahlweg: Überweisung");
  assert.equal(translate("Category: Fest"), "Kategorie: Fest");
  assert.equal(translate("Remove filter – Payment method: Cash"), "Filter entfernen – Zahlweg: Bar");
  assert.equal(translate("Signed in 3 May 2026, 14:10:49"), "Angemeldet: 3. Mai 2026, 14:10:49");
  // The import review counts its rows statement by statement.
  assert.equal(
    translate("5 source rows · 0 to review · 1 imported · 2 matched · 1 skipped · 0 no booking"),
    "5 Quellzeilen · 0 zu prüfen · 1 importiert · 2 zugeordnet · 1 ausgelassen · 0 keine Buchung",
  );
  // A search hit names its year as written and the general cashbook in the language.
  assert.equal(translate(verbatim("2026") + " · General cashbook"), "2026 · Allgemeines Kassenbuch");
  assert.equal(translate(verbatim("2026") + " · " + verbatim("General cashbook")), "2026 · General cashbook");
});

test("an amount within a translated line keeps its euro sign and figure together", () => {
  assert.equal(translate("Saved: " + verbatim("Till") + " · Closing\n   count: €\u00a05,00"), "Gespeichert: Till · Endzählung: €\u00a05,00");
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
  const row = (Kind, Label, Reference) => ({ Kind, Data: { Label, Reference } });
  // Only the description the application itself writes for that kind of record follows the language.
  assert.equal(described(row("count", "Opening count")), "Opening count");
  assert.equal(described(row("income", "Opening count")), mine("Opening count"));
  // A name inside such a description is still the user's: a wallet called "Cash" is not reworded.
  assert.equal(described(row("income", "Bar settlement Cash", "wallet-settlement")), "Bar settlement " + mine("Cash"));
  assert.equal(described(row("income", "Handover Punch", "event-handover")), "Handover " + mine("Punch"));
  // The same words typed by a user stay theirs.
  assert.equal(described(row("income", "Handover equipment to crew")), mine("Handover equipment to crew"));
  assert.equal(appWorded(row("income", "Bar settlement Cash")), false);
  assert.equal(translate("Bar settlement "), "Barabrechnung ");
  assert.equal(described(row("opening", "Prior-year opening balance · 2025")), "Prior-year opening balance · " + mine("2025"));
  assert.equal(described(row("income", "Cash settlement for all wallets", "wallet-settlement-total")), "Cash settlement for all wallets");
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
  // A name stays as written; a date alone takes the German form, as in lists.
  assert.equal(translateLead(translate, "Expense · Save · 03/05/2026 · € 12,50"), "Ausgabe · Save · 03.05.2026 · € 12,50");
  assert.equal(translateLead(translate, "Expense · Bill 03/05/2026 · € 12,50"), "Ausgabe · Bill 03/05/2026 · € 12,50");
  // A name that only looks like a date stays as written when it is framed.
  assert.equal(translateLead(translate, "Wallet · " + verbatim("03/05/2026")), "Geldtasche · 03/05/2026");
  assert.equal(translateLead(translate, "Expense · " + verbatim("03/05/2026") + " · 03/05/2026"), "Ausgabe · 03/05/2026 · 03.05.2026");
  assert.equal(translateLead(translate, "Wallet · " + verbatim("North · 03/05/2026 · Till")), "Geldtasche · North · 03/05/2026 · Till");
  assert.equal(translateLead(translate, "Save"), "Speichern");
  // Without the mark every statement is reworded, which is right for interface lists only.
  assert.equal(translate("Wallet · Cash"), "Geldtasche · Bar");
});

test("a name framed by verbatim stays as written inside translated wording", () => {
  const invisible = /[⁢⁣-]/;
  const shown = (text) => {
    const result = translate(text);
    assert.ok(!invisible.test(result), "A frame stayed in: " + unframed(text));
    return result;
  };
  // Unframed, an inserted name that reads like interface wording is reworded.
  assert.equal(translate("Move to Cash"), "Nach Bar verschieben");
  assert.equal(shown("Move to " + verbatim("Cash")), "Nach Cash verschieben");
  assert.equal(shown(verbatim("Save") + " was deleted."), "Save wurde gelöscht.");
  assert.equal(shown("Edit fiscal year " + verbatim("Cash")), "Geschäftsjahr Cash bearbeiten");
  assert.equal(
    shown("Event · " + verbatim("Cash") + " · Fiscal year " + verbatim("Open")),
    "Veranstaltung · Cash · Geschäftsjahr Open",
  );
  assert.equal(shown("Search: “" + verbatim("Cash") + "”"), "Suche: „Cash“");
  assert.equal(shown("Remove filter – Category: " + verbatim("Cash")), "Filter entfernen – Kategorie: Cash");
  assert.equal(shown(verbatim("Cash") + ", " + verbatim("Save")), "Cash, Save");
  assert.equal(shown(verbatim("Cash")), "Cash");
  assert.equal(translateLead(translate, "Wallet · " + verbatim("Cash")), "Geldtasche · Cash");
  // English shows the same text without the frame.
  assert.equal(unframed("Move to " + verbatim("Cash")), "Move to Cash");
  assert.equal(unframed("Move to Cash"), "Move to Cash");
  assert.equal(verbatim(""), "");
  assert.equal(verbatim(null), "");
  assert.equal(verbatim(undefined), "");
  assert.equal(verbatim(12), "⁢12⁣");
  // A file name keeps a date written in it; unframed, the date would be reworded.
  assert.equal(translate("Export 3 May 2026.enc"), "Export 3. Mai 2026.enc");
  // Dates written as numbers read as German writes them.
  assert.equal(translate("01/01/2040 – 30/09/2040"), "01.01.2040 – 30.09.2040");
  assert.equal(translate("13/06/2040, 10:05"), "13.06.2040, 10:05");
  assert.equal(shown("S3 · " + verbatim("Export 3 May 2026.enc")), "S3 · Export 3 May 2026.enc");
  // A frame character inside a name cannot end the frame early.
  assert.equal(shown("Move to " + verbatim("Ca⁣sh")), "Nach Cash verschieben");

  const row = (Kind, Label, Reference) => ({ Kind, Data: { Label, Reference } });
  assert.equal(shown(describedText(row("count", "Opening count"))), german["Opening count"]);
  assert.equal(shown(describedText(row("income", "Opening count"))), "Opening count");
  assert.equal(shown(describedText(row("income", "Bar settlement Cash", "wallet-settlement"))), "Barabrechnung Cash");
  assert.equal(shown(describedText(row("income", "Handover equipment to crew"))), "Handover equipment to crew");
  assert.equal(shown(namedText({ General: true, Name: "General cashbook" })), german["General cashbook"]);
  assert.equal(shown(namedText({ General: false, Name: "General cashbook" })), "General cashbook");
  assert.equal(shown("Conflict · " + describedText(row("contact", "Save"))), "Konflikt · Save");
});

test("tables, the closing scope and import evidence mark the names they show", () => {
  const mine = (text) => '<span translate="no">' + text + "</span>";
  const contact = { ID: "c", Kind: "contact", Data: { Label: "Cash", Address: "Save" } };
  const contacts = moduleList("Kontakte", [contact]);
  assert.ok(contacts.includes("<td>" + verbatim("Cash") + "</td><td>" + verbatim("Save") + "</td>"));
  assert.ok(moduleList("Kontakte", [{ ...contact, Data: { Label: "Cash" } }]).includes("<td>Pending</td>"));
  const price = { ID: "p", Kind: "price", Data: { Label: "Open", Category: "Cash", Unit: "Bar", Amount: 250 } };
  const prices = moduleList("Preise", [price]);
  for (const name of ["Open", "Cash", "Bar"]) assert.ok(prices.includes("<td>" + verbatim(name) + "</td>"), name);

  const event = { Name: "Cash", General: false, Accounts: false, Starts: "2026-01-01", Ends: "2026-12-31" };
  const checklist = closingChecklist({ event, closed: false }, [], "Save", "", true, true);
  // A period in the export list keeps its name, and its dates follow the language.
  const period = { ID: "p", Kind: "period", Data: { Label: "Save 01/02/2026", Date: "2026-04-01", To: "2026-06-30" } };
  const listed = closingChecklist({ event, closed: false }, [period], "2026", "", true, true).match(/<option value="p">([^<]*)</)[1];
  assert.equal(translate(listed), "Save 01/02/2026 · 01.04.2026 – 30.06.2026");
  assert.ok(checklist.includes("<p>" + mine("Cash") + " · " + mine("Save") + " · "));
  assert.ok(closingChecklist({ event, closed: false }, [], undefined, "", true, false).includes("<p>" + mine("Cash") + " · 01/01/2026"));
  // The balance sentence and the reminder are separate texts, so each finds its wording.
  const verdict = closingVerdict([{ Area: "payments", Message: "Open" }], { difference_cents: 1200 });
  const sentence = "Book balance and actual balance differ by " + eur(1200) + ".";
  assert.ok(verdict.includes("<p>" + sentence + " <span>A balanced total does not replace the other checks.</span></p>"));
  assert.notEqual(translate(sentence), sentence);
  assert.notEqual(translate("A balanced total does not replace the other checks."), "A balanced total does not replace the other checks.");

  const imported = {
    ID: "import:source:3",
    Kind: "income",
    Revision: 1,
    Data: { Label: "Cash", Note: "Paid", Reference: "source", Fields: { sheet: "Cash", cell: "B2", original: "Open", sourceColumn: "Save", dateOrigin: "Source date" } },
  };
  const evidence = sourceDetails(imported, [{ ID: "source", Kind: "import-source", Data: { Filename: "Cash.xlsx" } }]);
  for (const value of [mine("Cash") + " · " + mine("B2"), mine("Cash.xlsx"), mine("Open"), mine("Save"), mine("Paid")])
    assert.ok(evidence.includes("<dd>" + value + "</dd>"), value);
  // What the import itself wrote follows the language.
  assert.ok(evidence.includes("<dd>Source date</dd>"));
  const corrected = sourceDetails({ ...imported, Revision: 2 }, []);
  assert.ok(corrected.includes("<dd>Original note unavailable</dd>"));
});

test("the default opening label follows the language, a name in an overview, a picker or a balance line does not", () => {
  const mine = (text) => '<span translate="no">' + text + "</span>";
  const row = (Kind, Data, ID = Kind) => ({ ID, Kind, Data });
  // The form prefills "Opening balance" on an opening record; elsewhere the same words are a person's.
  assert.equal(described(row("opening", { Label: "Opening balance" })), "Opening balance");
  assert.equal(described(row("income", { Label: "Opening balance" })), mine("Opening balance"));

  const ledger = { Name: "Practice cashbook", General: true, Accounts: true, Starts: "2026-01-01", Ends: "2026-12-31" };
  const html = overview(
    ledger,
    [
      row("account", { Label: "Income", Date: "2025-12-15" }, "till"),
      row("opening", { Label: "Opening balance", Account: "till", Amount: 10000, Date: ledger.Starts, BalanceOrder: "1" }),
    ],
    0,
    0,
    true,
  );
  assert.ok(html.includes("<span>" + verbatim("Income") + "</span>"), "The account line must frame the account's name.");

  const picker = walletPicker([{ ID: "w", Active: true, Name: "Nord", DefaultBar: "Pending", FloatCents: 5000 }]);
  assert.ok(picker.includes(mine("Nord")));
  assert.ok(picker.includes(">" + verbatim("Pending") + " · Suggested float "));
  assert.equal(translate(verbatim("Pending") + " · Already added"), "Pending · " + german["Already added"]);

  const lines = balanceLines(
    { Lines: [{ Event: "g", Space: "General cashbook", Date: "2026-01-02", Kind: "income", Label: "Save", Amount: 500 },
      { Event: "e", Space: "General cashbook", Date: "2026-01-03", Kind: "income", Label: "Cash", Amount: 700 }] },
    [{ ID: "g", General: true, Name: "General cashbook" }, { ID: "e", General: false, Name: "General cashbook" }],
  );
  assert.ok(lines.includes("<td>General cashbook</td><td>" + types.income + "</td><td>" + verbatim("Save") + "</td>"));
  assert.ok(lines.includes("<td>" + verbatim("General cashbook") + "</td><td>" + types.income + "</td><td>" + verbatim("Cash") + "</td>"));
});

test("the text read back from the page drops name frames unless they are asked for", () => {
  assert.equal(sourceText(null), "");
  assert.equal(sourceText(undefined), "");
  const text = { nodeType: 3, data: "Move to " + verbatim("Cash") };
  const element = { nodeType: 1, childNodes: [text, { nodeType: 3, data: " now" }] };
  assert.equal(sourceText(text), "Move to Cash");
  assert.equal(sourceText(element), "Move to Cash now");
  assert.equal(sourceText(element, true), "Move to " + verbatim("Cash") + " now");
  // A name marked in the page, as own() marks it, is protected the same way.
  const marked = { nodeType: 1, getAttribute: (name) => (name === "translate" ? "no" : null), childNodes: [{ nodeType: 3, data: "Income" }] };
  const line = { nodeType: 1, getAttribute: () => null, childNodes: [{ nodeType: 3, data: "Handover " }, marked] };
  assert.equal(sourceText(line), "Handover Income");
  assert.equal(sourceText(line, true), "Handover " + verbatim("Income"));
});

test("the German page is read back to the English it was built from", async () => {
  const { markupSource, sourceWordings } = await import("../web/i18n.js");
  // One lookup serves every text: it is built from the whole dictionary.
  const sources = sourceWordings(), read = (text) => markupSource(text, sources);
  assert.equal(read("\n  Zum Inhalt springen\n"), "\n  Skip to content\n");
  assert.equal(read("BONFIRE · Feuerwehrfinanzen"), "BONFIRE · Fire Brigade Finance");
  assert.equal(read("Übersicht"), "Overview");
  assert.equal(read("BONFIRE"), null);
  assert.equal(read("\n    \n"), null);
  // A German wording two English ones share cannot say which it came from.
  assert.equal(markupSource("Speichern", sourceWordings({ Save: "Speichern", Store: "Speichern" })), null);
});
