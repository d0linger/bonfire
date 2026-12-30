import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { tablesFor } from "../web/layouts.js";
import { createTranslator } from "../web/i18n.js";
import { documentDate, inLanguage, interfaceLanguage, tr } from "../web/document-text.js";
import { profileHeading } from "../web/export-profiles.js";
import { replacementNote } from "../web/letter-texts.js";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const german = JSON.parse(await read("../web/i18n-de.json"));
const translate = createTranslator(german);
const row = (Kind, Data, ID = Kind) => ({ ID, Kind, Data });
const day = "2042-06-13";

// The texts the document builders hand to tr(): single literals, the two
// branches of a choice and arrays of column headings.
async function documentTexts() {
  const found = new Set();
  for (const file of ["../web/export.js", "../web/layouts.js"]) {
    const source = await read(file);
    for (const m of source.matchAll(/\btr\(\s*"([^"]+)"\s*\)/g)) found.add(m[1]);
    for (const m of source.matchAll(/\btr\(\s*[^()"]*\?\s*"([^"]+)"\s*:\s*"([^"]+)"\s*\)/g)) {
      found.add(m[1]);
      found.add(m[2]);
    }
    for (const m of source.matchAll(/\[([^\]]+)\]\.map\(tr\)/g))
      for (const text of m[1].matchAll(/"([^"]+)"/g)) found.add(text[1]);
  }
  return found;
}

test("every text a document writes has a German wording", async () => {
  const texts = await documentTexts();
  assert.ok(texts.size > 60, "the scan found the document texts");
  const missing = [...texts].filter((text) => !Object.hasOwn(german, text) && translate(text) === text);
  assert.deepEqual(missing, [], "Add these texts to web/i18n-de.json.");
});

test("documents built in German read German and write dates as 13.06.2042", () => {
  const records = [
    row("bar", { Label: "Tea tent" }, "bar-1"),
    row("income", { Date: day, Label: "Ticket sales", Amount: 5000, Bar: "bar-1", Method: "Bar" }, "in-1"),
    row("expense", { Date: day, Label: "Cups", Amount: 1200, Method: "Bar" }, "out-1"),
    row("opening", { Date: day, Label: "Opening cash", Amount: 500, BalanceOrder: "1" }),
    row("actual", { Date: day, Label: "Observed cash", Amount: 4300, BalanceOrder: "2" }),
  ];
  const opts = { workspaceName: "Practice event", starts: day, ends: day, closed: false, conflicts: 0, pending: 0 };
  const statement = inLanguage("de", () => tablesFor(8, { event: "Practice event" }, records, "", opts));
  assert.deepEqual(statement.blocks[0].headers, ["Bereich", "Einnahmen", "Kosten", "Ergebnis"]);
  assert.ok(statement.blocks[0].rows.some((r) => r[0] === "Gesamte Veranstaltung"));
  assert.ok(statement.after[0].startsWith("Ergebnis nach bezahlten Kosten: "));
  // An event's bookings of no bar may include receipts, so they are not named costs.
  assert.ok(statement.blocks[0].rows.some((r) => r[0] === "Keiner Bar zugeordnet"));
  const closing = inLanguage("de", () => tablesFor(9, { event: "Practice event" }, records, "", opts));
  assert.deepEqual(closing.blocks[0].headers, ["Bestand", "Soll", "Ist", "Differenz"]);
  assert.ok(closing.intro.includes("13.06.2042"));
  assert.ok(closing.after.includes("Unabhängige Prüfung: nicht erfasst"));
  assert.ok(closing.after.includes("Vorläufige Aufstellung"));
  // It names the incoming invoices unpaid at the end of the period's last day.
  assert.ok(closing.after.includes("Offene Eingangsrechnungen: 0"));
  const billed = [
    ...records,
    row("bill", { Date: day, Label: "Tent rent", Amount: 48000, Fields: { due: "2042-07-01" } }, "bill-1"),
    row("bill", { Date: "2042-06-14", Label: "Later delivery", Amount: 100 }, "bill-2"),
    row("expense", { Date: day, Label: "Part of the rent", Amount: 8000, Fields: { bill: "bill-1" } }, "out-2"),
    row("expense", { Date: "2042-06-20", Label: "Rest of the rent", Amount: 40000, Fields: { bill: "bill-1" } }, "out-3"),
    row("period", { Label: "First day", Date: day, To: day }, "first"),
  ];
  const unpaid = (period) => inLanguage("de", () => tablesFor(9, { event: "Practice event" }, billed, "", { ...opts, period }))
    .after.map((line) => line.replace(/\s/g, " ")).filter((line) => /rechnung|rent|delivery/i.test(line));
  assert.deepEqual(unpaid("first"), ["Offene Eingangsrechnungen: 1 · € 400,00", "Tent rent · Fällig am 01.07.2042 · € 400,00"]);
  assert.deepEqual(unpaid(""), ["Offene Eingangsrechnungen: 1 · € 1,00", "Later delivery · € 1,00"]);
  const journal = inLanguage("de", () => tablesFor(10, { event: "Practice event" }, records, "", opts));
  assert.deepEqual(journal.blocks[0].headers, ["Nr.", "Datum", "Art", "Bezeichnung", "Zahlweg", "Betrag"]);
  const [first] = journal.blocks[0].rows;
  assert.equal(first[1], "13.06.2042");
  assert.equal(first[3], "Ticket sales", "a booking's own label stays as written");
  // The register signs what leaves the cashbook.
  const amounts = Object.fromEntries(journal.blocks[0].rows.map((r) => [r[3], r[5]]));
  assert.match(amounts.Cups, /^−.*12,00/);
  assert.match(amounts["Ticket sales"], /^[^−].*50,00/);
  const english = /\b(Not assigned to a bar|Result after paid costs|Whole event|Receipts|Costs|Balance|Expected|Provisional|Independent review|Outstanding)\b/;
  for (const doc of [statement, closing, journal])
    for (const text of [doc.intro, ...doc.after, ...doc.blocks.flatMap((b) => b.headers)])
      assert.doesNotMatch(String(text), english);
});

test("a price category of its own keeps its name and an open balance reads German", () => {
  const prices = [
    row("price", { Status: "Freigegeben", Category: "Getränk", Label: "Water", Amount: 200 }, "p-1"),
    row("price", { Status: "Freigegeben", Category: "Income", Label: "Raffle ticket", Amount: 100 }, "p-2"),
  ];
  const list = inLanguage("de", () => tablesFor(5, { event: "Practice event", width: 180 }, prices, "", {}));
  assert.deepEqual(list.blocks.map((b) => b.headers), [
    // The drinks are named in the plural, as on the brigade's poster.
    ["Getränke", "Einheit", "Preis"],
    ["Income", "Einheit", "Preis"],
  ]);
  const unobserved = [row("opening", { Date: day, Label: "Opening cash", Amount: 500, BalanceOrder: "1" })];
  const closing = inLanguage("de", () =>
    tablesFor(9, { event: "Practice event" }, unobserved, "", { workspaceName: "Practice event", starts: day, ends: day }),
  );
  const cells = closing.blocks[0].rows.flat();
  assert.ok(cells.includes("Offen"), cells.join(" | "));
  assert.ok(!cells.includes("Pending"), cells.join(" | "));
});

test("a name inside a translated sentence stays as written", () => {
  const records = [
    row("contact", { Label: "Sample donor", Address: "Fixture Street 1" }, "c-1"),
    row("donation", { Date: day, Label: "Gift", Amount: 2500, Contact: "c-1" }, "d-1"),
  ];
  const letter = inLanguage("de", () =>
    tablesFor(6, { event: "Income", date: day, organization: "Synthetic brigade" }, records, "d-1", {}),
  );
  assert.equal(letter.meta[0], "13.06.2042");
  assert.equal(letter.intro, "Sehr geehrte Damen und Herren,");
  assert.match(letter.after[0], /^Vielen Dank für Ihre Unterstützung von .* bei Income\. Ihre Spende/);
  // A cashbook is no event to name, and a sponsorship is no donation.
  const thanks = (Kind, opts) =>
    inLanguage("de", () => tablesFor(6, { event: "Allgemeines Kassenbuch", date: day, organization: "Synthetic brigade" }, [records[0], row(Kind, { Date: day, Label: "Gift", Amount: 2500, Contact: "c-1" }, "d-1")], "d-1", opts)).after[0];
  assert.equal(thanks("donation", { general: true }), "Vielen Dank für Ihre Unterstützung von €\u00a025,00. Ihre Spende unterstützt die Arbeit unserer Feuerwehr.");
  assert.equal(thanks("sponsorship", { general: true }), "Vielen Dank für Ihre Unterstützung von €\u00a025,00. Ihr Beitrag unterstützt die Arbeit unserer Feuerwehr.");
  assert.equal(letter.after[1], "Mit freundlichen Grüßen");
});

test("English documents keep their wording and ISO dates", () => {
  assert.equal(interfaceLanguage(), "en", "outside a browser the sources' wording is kept");
  assert.equal(inLanguage("en", () => tr("Not assigned to a bar")), "Not assigned to a bar");
  assert.equal(documentDate(day, "en"), day);
  assert.equal(documentDate(day, "de"), "13.06.2042");
  assert.equal(documentDate("not a date", "de"), "not a date");
  // A moment, such as when a count was confirmed, shows the local day it fell on.
  const confirmed = new Date(2042, 5, 13, 23, 30).toISOString();
  assert.equal(documentDate(confirmed, "de"), "13.06.2042");
  assert.equal(documentDate(confirmed, "en"), day);
  const records = [row("income", { Date: day, Label: "Ticket sales", Amount: 5000 }, "in-1")];
  const journal = tablesFor(10, { event: "Practice event" }, records, "", { starts: day, ends: day });
  assert.equal(journal.blocks[0].rows[0][1], day);
  assert.deepEqual(journal.blocks[0].headers, ["No.", "Date", "Type", "Description", "Payment method", "Amount"]);
  // The register ends with its totals, the amounts right-aligned.
  assert.deepEqual(journal.blocks[1].rows.map((r) => r[0]), ["Income", "Expenses", "Income less expenses"]);
  assert.equal(journal.blocks[0].align.at(-1), "right");
});

test("a built-in heading and a replacement note follow the document's language", () => {
  const german = (text) => inLanguage("de", () => tr(text));
  assert.equal(profileHeading(7, "Cash denomination count", german), "Zählblatt mit Stückelung");
  assert.equal(profileHeading(7, "", german), "Zählblatt mit Stückelung");
  assert.equal(profileHeading(7, "Kassasturz Sommerfest", german), "Kassasturz Sommerfest");
  assert.equal(profileHeading(7, "Cash denomination count", (text) => text), "Cash denomination count");
  assert.equal(replacementNote(false, 12, "Synthetic reason", "de"), "Ersetzt Nr. 12 · Synthetic reason");
  assert.equal(replacementNote(false, 12, "Synthetic reason", "en"), "Replacement for receipt 12 · Synthetic reason");
  assert.equal(replacementNote(true, 12, "Synthetic reason", "en"), "Ersetzt Nr. 12 · Synthetic reason");
});
