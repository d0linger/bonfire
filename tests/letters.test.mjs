import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { PDFArray, PDFDocument, decodePDFRawStream } from "pdf-lib";
import { euro, germanDate, headingFits, letterFace, letterTables, renderLetter } from "../web/letter.js";
import { parsedLines } from "../web/line-editor.js";

const font = (path) => readFileSync("node_modules/@expo-google-fonts/carlito/" + path).toString("base64");
const fonts = { regular: font("400Regular/Carlito_400Regular.ttf"), bold: font("700Bold/Carlito_700Bold.ttf") };
// A one-pixel PNG stands in for a logo.
const logo = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const day = "2042-06-01";
const row = (ID, Kind, Data) => ({ ID, Kind, Data: { Date: day, ...Data } });
const organization = row("organization", "organization", {
  Label: "Übungsfeuerwehr Musterdorf",
  Address: "Feuerwehrgasse 1\n1111 Musterdorf",
  File: logo,
  Fields: {
    place: "Musterdorf",
    holder: "Übungsfeuerwehr Musterdorf",
    bank: "Musterbank",
    IBAN: "AT00 0000 0000 0000 0000",
    legal: "Übungstext zur Umsatzsteuer, der so lang ist, dass er im Brief über mehr als eine Zeile läuft und dabei im Blocksatz steht.",
    purpose: "Der Erlös dient der Übung.",
  },
});
const contact = row("contact", "contact", { Label: "Probe GmbH", Address: "Probeweg 7\n1111 Probeort" });
const claim = row("claim", "sponsorship", {
  Label: "Werbebanner",
  Amount: 10000,
  Contact: "contact",
  Fields: { service: "Festwochenende", due: "2042-06-15" },
});
const base = { date: day, number: null, title: "Rechnung", note: "", footer: "", context: { "payment.reference": "Rechnung 7" } };
const letter = (index, rows, subject, opts = { workspaceName: "Sommerfest Probe" }) =>
  letterTables(index, base, rows, subject, opts);
const texts = (spec) => spec.closing.map((block) => block.text ?? block.runs.map((r) => r.text).join(""));

test("amounts and dates read as in the originals", () => {
  assert.equal(euro(123456), "EUR 1.234,56");
  assert.equal(euro(5), "EUR 0,05");
  assert.equal(germanDate("2042-01-05"), "05. Jänner 2042");
  assert.equal(germanDate("2042-07-13"), "13. Juli 2042");
});

test("a transfer invoice asks for the amount and names the account", () => {
  const spec = letter(0, [organization, contact, claim], "claim");
  assert.deepEqual(spec.address, ["Probe GmbH", "Probeweg 7", "1111 Probeort"]);
  assert.equal(spec.placeDate, "Musterdorf, 01. Juni 2042");
  assert.equal(spec.mark, "Entwurf");
  assert.equal(spec.intro, "Wir bedanken uns für die großzügige Unterstützung unserer Veranstaltung „Sommerfest Probe“:");
  assert.deepEqual(spec.items, [["1 x", "Werbebanner", "EUR 100,00"]]);
  assert.equal(spec.total, "EUR 100,00");
  assert.deepEqual(texts(spec), [
    "Leistungszeitraum: Festwochenende",
    organization.Data.Fields.legal,
    "Wir ersuchen um Überweisung des Betrages auf unser Konto:",
    "Übungsfeuerwehr Musterdorf",
    "Musterbank",
    "IBAN: AT00 0000 0000 0000 0000",
    "Verwendungszweck: Rechnung 7",
    "Zahlbar bis 15. Juni 2042",
  ]);
  // As in the originals: "IBAN" bold, the number plain.
  const iban = spec.closing.find((block) => block.runs).runs;
  assert.ok(iban[0].bold && !iban[1].bold);
  assert.equal(spec.purpose, "Der Erlös dient der Übung.");
  // A template's own text and closing line take the place of the standard ones.
  const own = letterTables(0, { ...base, note: "Danke!", footer: "Eigene Schlusszeile" }, [organization, contact, claim], "claim", {});
  assert.equal(own.intro, "Danke!");
  assert.equal(own.purpose, "Eigene Schlusszeile");
  // In the general cashbook there is no event to name.
  assert.equal(letter(0, [contact, claim], "claim", { workspaceName: "Kassenbuch", general: true }).intro,
    "Wir bedanken uns für die großzügige Unterstützung:");
});

test("a partly paid invoice asks for the rest, a paid one thanks", () => {
  const part = row("p1", "payment", { Amount: 4000, Reference: "claim" });
  assert.ok(texts(letter(0, [organization, contact, claim, part], "claim")).includes(
    "Bereits bezahlt: EUR 40,00. Wir ersuchen um Überweisung des offenen Betrages von EUR 60,00 auf unser Konto:"));
  const rest = row("p2", "payment", { Amount: 6000, Reference: "claim" });
  const said = texts(letter(0, [organization, contact, claim, part, rest], "claim"));
  assert.ok(said.includes("Betrag dankend erhalten."));
  assert.ok(!said.some((text) => text.includes("IBAN") || text.includes("Verwendungszweck")));
});

test("a cash invoice confirms what was received", () => {
  const cash = row("cash", "payment", { Amount: 10000, Method: "Bar", Reference: "claim" });
  const full = letter(1, [organization, contact, claim, cash], "cash");
  assert.equal(texts(full)[0], "Betrag bar erhalten.");
  assert.equal(full.closingEnd, 262.9);
  const earlier = row("cash", "payment", { Amount: 4000, Method: "Bar", Reference: "claim", Date: "2042-05-30" });
  assert.deepEqual(texts(letter(1, [organization, contact, claim, earlier], "cash")).slice(0, 2), [
    "Teilbetrag von EUR 40,00 am 30. Mai 2042 bar erhalten.",
    "Offener Betrag: EUR 60,00",
  ]);
  // A payment by transfer is confirmed as such, one without a method plainly.
  const wired = row("cash", "payment", { Amount: 10000, Method: "Überweisung", Reference: "claim" });
  assert.equal(texts(letter(1, [organization, contact, claim, wired], "cash"))[0], "Betrag per Überweisung erhalten.");
  const plain = row("cash", "payment", { Amount: 10000, Reference: "claim" });
  assert.equal(texts(letter(1, [organization, contact, claim, plain], "cash"))[0], "Betrag erhalten.");
  // The wallet that took the money is an internal detail and not printed.
  const wallet = row("box", "wallet", { Label: "Kassa Probe" });
  const kept = row("cash", "payment", { Amount: 4000, Method: "Bar", Reference: "claim", Wallet: "box" });
  const spec = letter(1, [organization, contact, claim, wallet, kept], "cash");
  assert.deepEqual(texts(spec).slice(0, 2), [
    "Teilbetrag von EUR 40,00 am 01. Juni 2042 bar erhalten.",
    "Offener Betrag: EUR 60,00",
  ]);
  assert.deepEqual(spec.closing.slice(0, 2).map((block) => block.gap), [1, 0]);
  assert.ok(!texts(spec).some((t) => t.startsWith("Geldtasche")));
});

test("an outgoing invoice bills its lines and a cashbook claim names its event", () => {
  const goods = row("goods", "sponsorship", {
    Label: "Zeltverleih", Amount: 30000, Contact: "contact",
    Lines: [{ Description: "Zelt", QuantityMilli: 2000, UnitCents: 15000 }],
    Fields: { claimType: "invoice", event: "Herbstfest Probe" },
  });
  const spec = letter(0, [organization, contact, goods], "goods", { workspaceName: "Kassenbuch", general: true });
  assert.equal(spec.intro, "Wir stellen Ihnen folgende Leistungen in Rechnung (Veranstaltung „Herbstfest Probe“):");
  assert.deepEqual(spec.items, [["2 x", "Zelt · je EUR 150,00", "EUR 300,00"]]);
  assert.equal(spec.purpose, "");
  // Without bank details the request marks where they belong.
  const bare = { ...organization, Data: { ...organization.Data, Fields: { ...organization.Data.Fields, IBAN: "" } } };
  assert.ok(texts(letter(0, [bare, contact, goods], "goods")).includes("[Bankverbindung fehlt: im Organisationsprofil ergänzen]"));
});

test("a donation confirmation thanks for the gift", () => {
  const gift = row("gift", "donation", { Label: "Spende", Amount: 2500, Contact: "contact" });
  const spec = letter(12, [organization, contact, gift], "gift");
  assert.equal(spec.intro, "Wir bedanken uns für die großzügige Spende für unsere Veranstaltung „Sommerfest Probe“:");
  assert.deepEqual(spec.items, [["1 x", "Spende", "EUR 25,00"]]);
  assert.deepEqual(texts(spec), [organization.Data.Fields.legal]);
});

const pdfText = async (blob) => {
  const pdf = await PDFDocument.load(await blob.arrayBuffer());
  return pdf.getPages().flatMap((page) => {
    const contents = page.node.Contents();
    return (contents instanceof PDFArray ? contents.asArray().map((ref) => pdf.context.lookup(ref)) : [contents])
      .map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1"));
  }).join("\n");
};

test("the letter keeps the measured layout in PDF and Word", async () => {
  const spec = letter(0, [organization, contact, claim], "claim");
  const files = await renderLetter({ title: "Rechnung", font: "carlito", tables: spec }, fonts);
  assert.equal(files.geometry.pages, 1);
  // Three address lines and a two-line opening sentence put the table where
  // the originals have it.
  assert.ok(Math.abs(files.geometry.tableTop - 147.28) < 0.05, String(files.geometry.tableTop));
  assert.ok(files.geometry.end > 268 && files.geometry.end <= 274.6, String(files.geometry.end));
  const pdf = Buffer.from(await files.pdf.arrayBuffer()).toString("latin1");
  assert.match(pdf, /\/BaseFont \/Carlito/);
  assert.match(pdf, /\/FontFile2/);
  const parts = unzipSync(new Uint8Array(await files.docx.arrayBuffer()));
  const word = strFromU8(parts["word/document.xml"]);
  for (const text of ["Rechnung", "Anzahl", "Gesamt", "Werbebanner", "Zahlbar bis 15. Juni 2042"])
    assert.ok(word.includes(text), text);
  assert.match(word, /w:fill="D0CECE"/);
  assert.match(word, /<w:gridSpan w:val="2"\/>/);
  assert.match(word, /<w:jc w:val="both"\/>/);
  assert.match(word, /<w:tblHeader\/>/);
  // Each paragraph's mark has the size of its text, so no 11pt paragraph
  // takes the 14pt default's height and Word breaks pages where the PDF does.
  const paragraphs = word.match(/<w:p>.*?<\/w:p>|<w:p [^>]*>.*?<\/w:p>/gs);
  const eleven = paragraphs.filter((p) => /<w:r>.*?<w:sz w:val="22"\/>/s.test(p) && !/<w:sz w:val="28"\/>/.test(p));
  assert.equal(eleven.length, 2, "This invoice has two paragraphs in 11pt.");
  for (const p of eleven) assert.match(p, /<w:pPr>.*?<w:rPr>.*?<w:sz w:val="22"\/>.*?<\/w:pPr>/s);
  assert.match(strFromU8(parts["word/styles.xml"]), /w:ascii="Calibri"/);
  assert.ok(Object.keys(parts).some((name) => name.startsWith("word/media/")));
});

test("another face needs no font files, a long table runs onto a second page", async () => {
  const lines = Array.from({ length: 40 }, (_, i) => ({ Description: "Position " + (i + 1), UnitCents: 100, QuantityMilli: 1000 }));
  const long = { ...claim, Data: { ...claim.Data, Amount: 4000, Lines: lines } };
  const spec = letter(0, [organization, contact, long], "claim");
  const files = await renderLetter({ title: "Rechnung", font: "helvetica", tables: spec });
  assert.equal(files.geometry.pages, 2);
  const text = await pdfText(files.pdf);
  assert.match(text, /\(Seite 2 von 2\)/);
  assert.equal(text.split("(Anzahl)").length - 1, 2, "The table head repeats on the second page.");
  assert.match(strFromU8(unzipSync(new Uint8Array(await files.docx.arrayBuffer()))["word/styles.xml"]), /w:ascii="Arial"/);
});

test("a letter refuses what does not fit", async () => {
  const spec = letter(0, [organization, contact, claim], "claim");
  await assert.rejects(renderLetter({ title: "Rechnung", font: "carlito", tables: spec }), /typeface/);
  await assert.rejects(
    renderLetter({ title: "Rechnung", font: "carlito", tables: { ...spec, address: Array(8).fill("Zeile") } }, fonts),
    /address window/,
  );
  await assert.rejects(
    renderLetter({ title: "Rechnung ".repeat(12), font: "carlito", tables: spec }, fonts),
    /heading is too long/,
  );
  // The same check stops a template with such a heading before approval,
  // measured beside the widest number the device can issue.
  assert.equal(headingFits("Rechnung", "Nr. 1999", "carlito", fonts), true);
  assert.equal(headingFits("Rechnung ".repeat(12), "Nr. 1999", "courier"), false);
  const name = "Sehr lange Bezeichnung einer Rechnung im Prob";
  assert.equal(headingFits(name, "Entwurf", "courier"), true);
  assert.equal(headingFits(name, "Nr. 1999999", "courier"), false);
});

test("a stored face the letters do not know means Carlito", () => {
  assert.equal(letterFace("times"), "times");
  assert.equal(letterFace("Helvetica"), "carlito");
  assert.equal(letterFace("constructor"), "carlito");
  assert.equal(letterFace(undefined), "carlito");
});

test("without a logo the brigade's name and address head the letter", async () => {
  const plain = { ...organization, Data: { ...organization.Data, File: "" } };
  const spec = letter(0, [plain, contact, claim], "claim");
  assert.deepEqual(spec.sender, ["Übungsfeuerwehr Musterdorf", "Feuerwehrgasse 1", "1111 Musterdorf"]);
  assert.deepEqual(letter(0, [organization, contact, claim], "claim").sender, []);
  const files = await renderLetter({ title: "Rechnung", font: "helvetica", tables: spec });
  assert.match(await pdfText(files.pdf), /\(Übungsfeuerwehr Musterdorf\)/);
  const word = strFromU8(unzipSync(new Uint8Array(await files.docx.arrayBuffer()))["word/document.xml"]);
  for (const text of spec.sender) assert.ok(word.includes(text), text);
  // The recipient and the table stay where the logo's letters have them.
  const withLogo = await renderLetter({ title: "Rechnung", font: "helvetica", tables: letter(0, [organization, contact, claim], "claim") });
  assert.equal(files.geometry.tableTop, withLogo.geometry.tableTop);
  await assert.rejects(
    renderLetter({ title: "Rechnung", font: "helvetica", tables: { ...spec, sender: Array(9).fill("Zeile") } }),
    /do not fit above the recipient/,
  );
});

test("a short closing line does not move alone onto a second page", async () => {
  // With eleven positions the body ends so low that a blank line before the
  // closing line would leave no room for it on the first page.
  const lines = Array.from({ length: 11 }, (_, i) => ({ Description: "Position " + (i + 1), UnitCents: 100, QuantityMilli: 1000 }));
  const paid = { ...claim, Data: { ...claim.Data, Amount: 1100, Lines: lines, Fields: {} } };
  const full = row("p1", "payment", { Amount: 1100, Reference: "claim" });
  const files = await renderLetter({ title: "Rechnung", font: "carlito", tables: letter(0, [organization, contact, paid, full], "claim") }, fonts);
  assert.equal(files.geometry.pages, 1);
  assert.ok(files.geometry.end <= 277, String(files.geometry.end));
});

test("a template's own logo heads the letter instead of the organization's", () => {
  const own = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9QzwAEjDAGACCDAv8cI7IoAAAAAElFTkSuQmCC";
  assert.equal(letter(0, [organization, contact, claim], "claim", { workspaceName: "Sommerfest Probe", logo: own }).logo, own);
  const plain = { ...organization, Data: { ...organization.Data, File: "" } };
  const spec = letter(0, [plain, contact, claim], "claim", { workspaceName: "Sommerfest Probe", logo: own });
  assert.equal(spec.logo, own);
  assert.deepEqual(spec.sender, []);
});

test("a recovered invoice line keeps a description with a bar of its own", () => {
  assert.deepEqual(parsedLines("1 | Banner | 150.00\n2 | AC|2 | 10"), [
    { quantity: "1", description: "Banner", price: "150,00" },
    { quantity: "2", description: "AC|2", price: "10" },
  ]);
  assert.deepEqual(parsedLines("3 | Rest"), [{ quantity: "3", description: "Rest", price: "" }]);
});
