// The letter that asks last year's sponsors again: what it says, and that the
// slip to cut off lies where a stack is cut, in the PDF and in Word.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import { strFromU8, unzipSync } from "fflate";
import { dayRange, renderRequests, requestTables } from "../web/request-letter.js";

const font = (path) => readFileSync("node_modules/@expo-google-fonts/carlito/" + path).toString("base64");
const fonts = { regular: font("400Regular/Carlito_400Regular.ttf"), bold: font("700Bold/Carlito_700Bold.ttf") };
const letter = { date: "2042-02-10", title: "Dürfen wir wieder auf Sie zählen?", note: "", footer: "" };
const organization = { Label: "Übungsfeuerwehr Musterdorf", Address: "Feuerwehrgasse 1\n1111 Musterdorf", Fields: { place: "Musterdorf", purpose: "Der Erlös dient der Übung." } };
const contact = { Label: "Probe GmbH", Address: "Probeweg 7\n1111 Probeort", Fields: {} };
const banner = { Label: "Banner", Cents: 25000, Event: "Sommerfest", Date: "2041-05-02" }, advert = { Label: "Inserat", Cents: 5050, Event: "Sommerfest", Date: "2041-04-01" };
const occasion = { Name: "Sommerfest 2042", Starts: "2042-06-21", Ends: "2042-06-22" };
const about = { organization, contact, gifts: [banner], until: "2042-03-31", occasion };
// An amount never breaks between its sign and its figures.
const plain = (text) => text.replace(/€\u00a0/g, "€ "), says = (spec) => plain(spec.thanks.map((run) => run.text).join(""));

test("the days of an event read as in a letter", () => {
  assert.equal(dayRange("2042-06-21", "2042-06-21"), "Am 21. Juni 2042");
  assert.equal(dayRange("2042-06-21", ""), "Am 21. Juni 2042");
  assert.equal(dayRange("2042-06-21", "2042-06-22"), "Am 21. und 22. Juni 2042");
  assert.equal(dayRange("2042-06-20", "2042-06-22"), "Vom 20. bis 22. Juni 2042");
  assert.equal(dayRange("2042-04-30", "2042-05-01"), "Am 30. April und 01. Mai 2042");
  assert.equal(dayRange("2042-12-30", "2043-01-01"), "Vom 30. Dezember 2042 bis 01. Jänner 2043");
});

test("a letter names what was given and what it is for", () => {
  const spec = requestTables(letter, about);
  assert.equal(spec.heading, "Sommerfest 2042: Dürfen wir wieder auf Sie zählen?");
  assert.equal(spec.salutation, "Sehr geehrte Damen und Herren,");
  assert.equal(says(spec), "im vergangenen Jahr haben Sie unsere Veranstaltung „Sommerfest“ mit € 250,00 unterstützt (Banner). Dafür danken wir Ihnen herzlich.");
  assert.deepEqual(spec.wording, ["Am 21. und 22. Juni 2042 feiern wir wieder. Der Erlös dient der Übung. Bitte geben Sie uns bis 31. März 2042 Bescheid."]);
  assert.deepEqual(spec.signatures, ["Kommandant", "Kassier"]);
  assert.deepEqual({ ...spec.slip, again: plain(spec.slip.again) }, { to: "Übungsfeuerwehr Musterdorf, Feuerwehrgasse 1, 1111 Musterdorf", from: "Probe GmbH", again: "Wie im Vorjahr: Banner, € 250,00" });
  assert.equal(spec.placeDate, "Musterdorf, 10. Februar 2042");
});

test("what is not known or not so is not said", () => {
  // Several gifts at different events, a letter two years on, no event named.
  const spec = requestTables({ ...letter, date: "2043-02-10", footer: "Obmann" }, { ...about, gifts: [banner, { ...advert, Event: "Herbstfest" }], until: "", occasion: null });
  assert.equal(spec.heading, "Dürfen wir wieder auf Sie zählen?");
  assert.equal(says(spec), "im Jahr 2041 haben Sie uns mit € 300,50 unterstützt (Banner, Inserat). Dafür danken wir Ihnen herzlich.");
  assert.deepEqual(spec.wording, ["Auch diesmal bitten wir Sie um Ihre Unterstützung. Der Erlös dient der Übung. Bitte geben Sie uns Bescheid."]);
  assert.equal(plain(spec.slip.again), "Wie 2041: Banner, Inserat, € 300,50");
  assert.deepEqual(spec.signatures, ["Obmann"]);
  // In the year of the gift it was not last year's, and what is over is not to come.
  const early = requestTables({ ...letter, date: "2041-12-30" }, { ...about, gifts: [banner, advert], occasion: { ...occasion, Starts: "2041-06-01", Ends: "2041-06-02" } });
  assert.match(says(early), /^im Jahr 2041 haben Sie unsere Veranstaltung „Sommerfest“ mit € 300,50 unterstützt \(Banner, Inserat\)/);
  assert.match(early.wording[0], /^Auch diesmal bitten wir/);
});

test("what was given in two calendar years of one fiscal year is not said to be of one", () => {
  const given = [banner, { ...advert, Date: "2042-02-01" }];
  for (const date of ["2042-09-01", "2043-02-10"]) {
    const spec = requestTables({ ...letter, date }, { ...about, gifts: given });
    assert.match(says(spec), /^in den Jahren 2041 und 2042 haben Sie unsere Veranstaltung „Sommerfest“ mit € 300,50 unterstützt/);
    assert.equal(plain(spec.slip.again), "Wie 2041 und 2042: Banner, Inserat, € 300,50");
  }
  assert.match(says(requestTables(letter, { ...about, gifts: given, contact: { ...contact, Fields: { salutation: "Liebe Frau Muster!" } } })), /^In den Jahren 2041 und 2042 haben Sie/);
  // Two gifts of the year before are last year's.
  assert.match(says(requestTables(letter, { ...about, gifts: [banner, advert] })), /^im vergangenen Jahr/);
});

test("a template that names nobody leaves the usual two to sign", () => {
  for (const footer of ["", " ", ",", " , , "]) assert.deepEqual(requestTables({ ...letter, footer }, about).signatures, ["Kommandant", "Kassier"], JSON.stringify(footer));
});

test("the template's wording stands between the thanks and the day to answer", () => {
  const spec = requestTables({ ...letter, note: " Heuer wird das Zelt größer.\n\nDas Programm liegt bei. ", footer: "Obfrau, Kassier, Schriftführer, Beirat" }, { ...about, contact: { ...contact, Fields: { salutation: "Liebe Frau Muster!" } } });
  assert.deepEqual(spec.wording, ["Am 21. und 22. Juni 2042 feiern wir wieder. Heuer wird das Zelt größer.", "Das Programm liegt bei. Bitte geben Sie uns bis 31. März 2042 Bescheid."]);
  assert.deepEqual(spec.signatures, ["Obfrau", "Kassier", "Schriftführer"]);
  assert.equal(spec.salutation, "Liebe Frau Muster!");
  assert.match(says(spec), /^Im vergangenen Jahr/);
  assert.equal(requestTables(letter, { ...about, contact: { ...contact, Fields: { salutation: "Sehr geehrter Herr Muster" } } }).salutation, "Sehr geehrter Herr Muster,");
  assert.match(requestTables(letter, { ...about, organization: { ...organization, Fields: {} } }).wording[0], /Ihr Beitrag hilft uns, Ausrüstung für unsere Einsätze anzuschaffen\./);
});

test("each letter has a page of its own, with the slip on its lower third", async () => {
  const long = { ...letter, note: Array(12).fill("Samstag und Sonntag gibt es Musik, Speisen und Getränke für alle Gäste.").join("\n") };
  const made = await renderRequests([[letter, about], [long, about], [letter, { ...about, contact: { ...contact, Label: "Gesellschaft mit einem sehr langen Namen ".repeat(3).trim() }, gifts: [{ ...banner, Label: "Banner an der Bühne, zwei Schirme und ein Inserat ".repeat(7).trim() }] }]]
    .map(([s, of]) => ({ title: "Anfrage", font: "carlito", tables: requestTables(s, of) })), fonts);
  assert.deepEqual(made.geometry.map(({ pages }) => pages), [1, 2, 1]);
  // A stack is cut at two thirds of the page. A slip that needs more room begins higher.
  assert.deepEqual(made.geometry.slice(0, 2).map(({ cut }) => Math.round(cut * 10) / 10), [198, 198]);
  assert.ok(made.geometry[2].cut < 197 && made.geometry[2].cut > 170, String(made.geometry[2].cut));
  assert.ok(made.geometry.every(({ end }) => end <= 297 - 14), JSON.stringify(made.geometry));

  const pdf = await PDFDocument.load(await made.pdf.arrayBuffer());
  assert.equal(pdf.getPageCount(), 4);
  assert.equal(String(pdf.catalog.getViewerPreferences().getDuplex()), "Simplex");
  // Word has a section for each letter, and only the long one counts its pages.
  const word = unzipSync(new Uint8Array(await made.docx.arrayBuffer())), body = strFromU8(word["word/document.xml"]);
  assert.equal(body.match(/<w:sectPr\b/g).length, 3);
  assert.equal(body.match(/<w:pageBreakBefore\/>/g).length, 1);
  assert.equal(Object.keys(word).filter((name) => /^word\/footer\d/.test(name)).filter((name) => /SECTIONPAGES/.test(strFromU8(word[name]))).length, 1);
  assert.equal(body.match(/w:val="dashed"/g).length, 3);
});

test("a recipient of too many lines is refused", async () => {
  const tables = requestTables(letter, { ...about, contact: { ...contact, Address: "eins\nzwei\ndrei\nvier\nfünf\nsechs\nsieben" } });
  await assert.rejects(renderRequests([{ title: "Anfrage", font: "carlito", tables }], fonts), /address/i);
});
