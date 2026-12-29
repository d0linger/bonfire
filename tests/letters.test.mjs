import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import { PDFArray, PDFDocument, decodePDFRawStream } from "pdf-lib";
import { euro, germanDate, headingFits, letterFace, letterTables, renderLetter } from "../web/letter.js";
import { parsedLines } from "../web/line-editor.js";
import sharp from "sharp";
import { epcModules, epcPayload } from "../web/epc.js";
import { codeIBAN } from "../web/iban.js";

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

test("a payment reminder names the invoice, what came in and asks for the rest by a new date", () => {
  const part = row("p1", "payment", { Amount: 4000, Reference: "claim" });
  const opts = { workspaceName: "Sommerfest Probe", invoice: { number: 7, date: "2042-04-02" }, due: "2042-06-15" };
  const spec = letterTables(13, { ...base, title: "Zahlungserinnerung" }, [organization, contact, claim, part], "claim", opts);
  assert.equal(spec.intro, "Bei der Durchsicht unserer Unterlagen haben wir festgestellt, dass folgende Rechnung (Veranstaltung „Sommerfest Probe“) noch nicht vollständig beglichen ist:");
  assert.deepEqual(spec.items, [["1 x", "Rechnung Nr. 7 vom 02. April 2042", "EUR 100,00"], ["", "Bereits bezahlt", "EUR -40,00"]]);
  assert.equal(spec.total, "EUR 60,00");
  assert.equal(spec.totalLabel, "Offener Betrag");
  // No tax text, service period or purpose: the reminder is no new invoice.
  assert.deepEqual(texts(spec), [
    "Wir ersuchen Sie, den offenen Betrag von EUR 60,00 auf unser Konto zu überweisen:",
    "Übungsfeuerwehr Musterdorf",
    "Musterbank",
    "IBAN: AT00 0000 0000 0000 0000",
    "Verwendungszweck: Rechnung 7",
    "Zahlbar bis 15. Juni 2042",
    "Sollten Sie den Betrag inzwischen überwiesen haben, betrachten Sie dieses Schreiben bitte als gegenstandslos.",
  ]);
  assert.equal(spec.purpose, "");
  // Nothing paid yet: the invoice is open, and the table has no payment line.
  const unpaid = letterTables(13, base, [organization, contact, claim], "claim", opts);
  assert.match(unpaid.intro, /noch offen ist:$/);
  assert.equal(unpaid.items.length, 1);
  assert.equal(unpaid.total, "EUR 100,00");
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

// An invented Austrian account whose check digits are right.
const checkedIBAN = "AT93 1234 5000 0012 3456";
const withAccount = { ...organization, Data: { ...organization.Data, Fields: { ...organization.Data.Fields, IBAN: checkedIBAN } } };

test("an open transfer invoice carries the EPC payment code of what is still due", () => {
  assert.ok(codeIBAN(checkedIBAN));
  assert.ok(!codeIBAN("AT94 1234 5000 0012 3456"));
  assert.ok(!codeIBAN(organization.Data.Fields.IBAN));
  const payment = row("paid", "payment", { Reference: "claim", Amount: 2550, Method: "Überweisung" });
  const spec = letter(0, [withAccount, contact, claim, payment], "claim");
  const code = spec.closing.filter((block) => block.epc);
  assert.equal(code.length, 1);
  assert.equal(
    code[0].epc,
    ["BCD", "002", "1", "SCT", "", "Übungsfeuerwehr Musterdorf", "AT931234500000123456", "EUR74.50", "", "", "Rechnung 7"].join("\n"),
  );
  // It goes with the first line of the bank details.
  assert.equal(code[0].text, "Übungsfeuerwehr Musterdorf");
  assert.equal(
    spec.closing[spec.closing.indexOf(code[0]) - 1].text,
    "Bereits bezahlt: EUR 25,50. Wir ersuchen um Überweisung des offenen Betrages von EUR 74,50 auf unser Konto:",
  );
  // No code for an account that fails its check, nor for a paid invoice.
  assert.equal(letter(0, [organization, contact, claim], "claim").closing.filter((b) => b.epc).length, 0);
  const settled = row("settled", "payment", { Reference: "claim", Amount: 10000, Method: "Überweisung" });
  assert.equal(letter(0, [withAccount, contact, claim, settled], "claim").closing.filter((b) => b.epc).length, 0);
  // Without a code the letter keeps its bank details and the whole reference:
  // for a reference over 140 characters and for an account outside the EEA.
  const longReference = letterTables(0, { ...base, context: { "payment.reference": "R".repeat(141) } }, [withAccount, contact, claim], "claim", {});
  assert.equal(longReference.closing.filter((b) => b.epc).length, 0);
  assert.ok(texts(longReference).includes("Verwendungszweck: " + "R".repeat(141)));
  const swiss = { ...withAccount, Data: { ...withAccount.Data, Fields: { ...withAccount.Data.Fields, IBAN: "CH93 0076 2011 6238 5295 7" } } };
  const abroad = letter(0, [swiss, contact, claim], "claim");
  assert.equal(abroad.closing.filter((b) => b.epc).length, 0);
  assert.ok(texts(abroad).includes("IBAN: CH93 0076 2011 6238 5295 7"));
  // The fields keep the guideline's limits.
  assert.equal(epcPayload({ name: "", iban: checkedIBAN, cents: 100 }), "");
  assert.equal(epcPayload({ name: "X", iban: checkedIBAN, cents: 0 }), "");
  assert.equal(epcPayload({ name: "X", iban: checkedIBAN, cents: 5 }), "BCD\n002\n1\nSCT\n\nX\nAT931234500000123456\nEUR0.05");
  const long = epcPayload({ name: "N".repeat(90), iban: checkedIBAN, cents: 100, reference: "R".repeat(140) }).split("\n");
  assert.deepEqual([long[5].length, long[10].length], [70, 140]);
  // A longer reference would reach the bank shortened: no code.
  assert.equal(epcPayload({ name: "X", iban: checkedIBAN, cents: 100, reference: "R".repeat(140) + "1" }), "");
  // The reference keeps its inner spaces as the letter prints them; a line break gets no code.
  assert.equal(epcPayload({ name: "X", iban: checkedIBAN, cents: 100, reference: " AB  CD " }).split("\n")[10], "AB  CD");
  assert.equal(epcPayload({ name: "X", iban: checkedIBAN, cents: 100, reference: "AB\nCD" }), "");
  // Outside the EEA the code would need the BIC: a valid Swiss IBAN gets none.
  assert.ok(!codeIBAN("CH93 0076 2011 6238 5295 7"));
  assert.equal(epcPayload({ name: "X", iban: "CH9300762011623852957", cents: 100 }), "");
  // A text over 331 bytes in UTF-8 gets no code, though each field keeps its limit.
  assert.equal(epcPayload({ name: "Ä".repeat(70), iban: checkedIBAN, cents: 100, reference: "Ö".repeat(140) }), "");
  // An IBAN needs its country's length, and a country the schemes know.
  assert.ok(!codeIBAN("DE36" + "0".repeat(11)), "A German IBAN of 15 characters passed.");
  assert.ok(!codeIBAN("XX" + "00" + "1".repeat(16)), "An unknown country passed.");
  assert.ok(codeIBAN("DE89 3704 0044 0532 0130 00"), "The standard German example failed.");
});

// Reads the code back from a PNG: one sample in the middle of every module.
async function modulesOf(png, count) {
  const { data, info } = await sharp(png).greyscale().raw().toBuffer({ resolveWithObject: true });
  const module = info.width / (count + 8);
  return Array.from({ length: count }, (_, row) =>
    Array.from({ length: count }, (_, col) => {
      const x = Math.floor((col + 4.5) * module), y = Math.floor((row + 4.5) * module);
      return data[y * info.width + x] < 128;
    }),
  );
}

test("the payment code is drawn the same in the PDF and in Word", async () => {
  const spec = letter(0, [withAccount, contact, claim], "claim");
  const payload = spec.closing.find((block) => block.epc).epc;
  const expected = epcModules(payload);
  const files = await renderLetter({ title: "Rechnung", font: "carlito", tables: spec }, fonts);
  assert.equal(files.geometry.pages, 1, "The code still fits on the invoice's page.");
  const parts = unzipSync(new Uint8Array(await files.docx.arrayBuffer()));
  const media = Object.keys(parts).filter((name) => name.startsWith("word/media/"));
  const pictures = [];
  for (const name of media) {
    const meta = await sharp(Buffer.from(parts[name])).metadata();
    if (meta.width === meta.height && meta.width === (expected.length + 8) * 4) pictures.push(Buffer.from(parts[name]));
  }
  assert.equal(pictures.length, 1, "Word holds the code once.");
  assert.deepEqual(await modulesOf(pictures[0], expected.length), expected);
  const document = strFromU8(parts["word/document.xml"]);
  assert.match(document, /<wp:anchor[^>]*>.*?<wp:align>right<\/wp:align>/s, "Word floats the code at the right margin.");
  // The PDF holds the same picture once, 30 mm wide at the right margin.
  const pdf = await PDFDocument.load(new Uint8Array(await files.pdf.arrayBuffer()));
  const images = [];
  pdf.context.enumerateIndirectObjects().forEach(([, object]) => {
    const dict = object?.dict;
    if (dict?.get?.(pdf.context.obj("Subtype"))?.toString() === "/Image") images.push(object);
  });
  const side = (expected.length + 8) * 4;
  const codes = images.filter((stream) => Number(stream.dict.get(pdf.context.obj("Width")).toString()) === side);
  assert.equal(codes.length, 1);
  // The PDF keeps the picture's pixels unpredicted, one bit each, 0 for black:
  // read back, they are the same modules.
  const entry = (name) => codes[0].dict.get(pdf.context.obj(name))?.toString();
  assert.deepEqual([entry("BitsPerComponent"), entry("ColorSpace"), entry("DecodeParms")], ["1", "/DeviceGray", undefined]);
  const bits = decodePDFRawStream(codes[0]).decode(), rowBytes = Math.ceil(side / 8);
  const dark = (x, y) => ((bits[y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1) === 0;
  const drawn = Array.from({ length: expected.length }, (_, row) =>
    Array.from({ length: expected.length }, (_, col) => dark((col + 4) * 4 + 2, (row + 4) * 4 + 2)),
  );
  assert.deepEqual(drawn, expected);
  assert.deepEqual(await codePlacement(files.pdf), [155]);
});

// Where the PDF draws 30 mm pictures: their left edge in millimetres.
async function codePlacement(blob) {
  const text = await pdfText(blob);
  const mm = (pt) => Math.round((Number(pt) * 25.4) / 72);
  return [...text.matchAll(/([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm\s*\/I\d+ Do/g)]
    .filter((m) => mm(m[1]) === 30 && mm(m[2]) === 30)
    .map((m) => mm(m[3]));
}
// Without the closing line, which always ends at the foot of the page, the
// end of a letter is the end of its bank details.
const footless = (o) => ({ ...o, Data: { ...o.Data, Fields: { ...o.Data.Fields, purpose: "" } } });

test("the code beside the bank details adds no height", async () => {
  const draw = async (org) =>
    (await renderLetter({ title: "Rechnung", font: "carlito", tables: letter(0, [footless(org), contact, claim], "claim") }, fonts)).geometry.end;
  const [plain, coded] = [await draw(organization), await draw(withAccount)];
  assert.ok(Math.abs(plain - coded) < 0.5, plain + " / " + coded);
});

test("bank details too wide for the code beside them put it below", async () => {
  const wide = { ...withAccount, Data: { ...withAccount.Data, Fields: { ...withAccount.Data.Fields, bank: "Raiffeisenbank Musterregion Mitte eGen Bankstelle Musterdorf" } } };
  const spec = letter(0, [footless(wide), contact, claim], "claim");
  const files = await renderLetter({ title: "Rechnung", font: "helvetica", tables: spec });
  const parts = unzipSync(new Uint8Array(await files.docx.arrayBuffer()));
  const document = strFromU8(parts["word/document.xml"]);
  assert.match(document, /<wp:inline/);
  assert.doesNotMatch(document, /<wp:anchor/);
  const narrow = await renderLetter({ title: "Rechnung", font: "helvetica", tables: letter(0, [footless(withAccount), contact, claim], "claim") });
  assert.ok(files.geometry.end > narrow.geometry.end + 25, files.geometry.end + " / " + narrow.geometry.end);
  assert.deepEqual(await codePlacement(files.pdf), [25]);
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

// Each page's drawing commands, as text.
async function pageTexts(blob) {
  const pdf = await PDFDocument.load(await blob.arrayBuffer());
  return pdf.getPages().map((page) => {
    const contents = page.node.Contents();
    return (contents instanceof PDFArray ? contents.asArray().map((ref) => pdf.context.lookup(ref)) : [contents])
      .map((stream) => Buffer.from(decodePDFRawStream(stream).decode()).toString("latin1"))
      .join("\n");
  });
}

test("near the foot of a page the code and its bank lines go on together", async () => {
  const spec = letter(0, [footless(withAccount), contact, claim], "claim");
  const first = spec.closing.findIndex((block) => block.epc);
  // A sixth line makes the group taller than the code, so at some heights the
  // code would fit above the foot of the page while the last line would not.
  // A note of varying size before the group moves it in steps finer than a line.
  const tall = spec.closing.toSpliced(first + 1, 0, { text: "Zahlbar ohne Abzug" });
  let last = first + 1;
  while (tall[last + 1] && !tall[last + 1].gap) last++;
  // Every piece of the group's lines, bold labels too, as the PDF writes it.
  const pieces = tall
    .slice(first, last + 1)
    .flatMap((block) => (block.runs ? block.runs.map((part) => part.text) : [block.text]))
    .filter(Boolean);
  const mm = (pt) => Math.round((Number(pt) * 25.4) / 72);
  const moved = new Set();
  for (const [words, size] of [50, 90].flatMap((w) => Array.from({ length: 25 }, (_, i) => [w, 8 + i / 2]))) {
    const closing = tall.toSpliced(first, 0, { text: "Hinweis", size, gap: 1 });
    const files = await renderLetter({ title: "Rechnung", font: "helvetica", tables: { ...spec, closing, intro: "Wort ".repeat(words).trim() } });
    const texts = await pageTexts(files.pdf);
    const code = texts.findIndex((text) =>
      [...text.matchAll(/([\d.]+) 0 0 ([\d.]+) [\d.]+ [\d.]+ cm\s*\/I\d+ Do/g)].some((m) => mm(m[1]) === 30 && mm(m[2]) === 30),
    );
    const at = pieces.map((piece) => texts.findIndex((text) => text.includes("(" + piece + ") Tj")));
    assert.ok(!at.includes(-1), "Not every bank line was found: " + pieces.filter((_, i) => at[i] < 0).join(" | "));
    const name = words + " words and a " + size + " pt note";
    assert.ok(at.includes(code) && at.every((page) => page === code), name + ": code on page " + code + ", bank lines on " + at);
    // On a new page nothing pads the group down to where the code ended on the last one.
    if (code > 0) assert.ok(files.geometry.end < 80, name + " end at " + files.geometry.end);
    moved.add(code);
  }
  assert.deepEqual([...moved].sort(), [0, 1], "The lengths tried never reached the foot of the page.");
});
