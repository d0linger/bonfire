// The review package of a whole fiscal year: which folder each workspace gets, what the page of contents says of it, and
// how the files go into the archive. Every name and amount is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { strToU8, unzipSync } from "fflate";
import { packageContents } from "../web/cash-report.js";
import { packed } from "../web/exchange.js";
import { addWordings } from "../web/i18n.js";
import { contentsOf, heldBy, inFolders } from "../web/year-package.js";
import { wordings } from "../ops/i18n-catalogue.mjs";

globalThis.document = { documentElement: { lang: "en" } };
// As the page's script brings them along.
addWordings(await wordings());
const row = (ID, Kind, Data = {}, more = {}) => ({ ID, Kind, Revision: 1, Data: { Date: "2026-05-0" + (ID.length % 9 || 1), Label: ID, ...Data }, ...more });
const ledger = { ID: "ledger", Name: "General cashbook", General: true, Starts: "2026-01-01" };
const event = (ID, Name, Starts) => ({ ID, Name, General: false, Starts });
const year = { ID: "year", Name: "2026", Starts: "2026-01-01", Ends: "2026-09-30", Closed: true };

test("the cashbooks come first, then the events by their day, each in a folder any system can unpack", () => {
  const spaces = [event("b", "Sunday lunch: soup/stew", "2026-07-05"), ledger, event("a", "May fete", "2026-05-01"), event("c", "An event whose name is far too long for the folder it gets here", "2026-07-05"), { ...ledger, ID: "older", Name: "An older cashbook" }];
  const folders = (language) => inFolders(spaces.map((each) => ({ event: each })), language).map(({ folder }) => folder);
  assert.deepEqual(folders("en"), ["01 An older cashbook", "02 General cashbook", "03 May fete", "04 An event whose name is far too long for", "05 Sunday lunch_ soup_stew"]);
  assert.equal(folders("de")[1], "02 Allgemeines Kassenbuch");
});

test("a workspace's bookings, wallets and receipts are counted as its pages count them", () => {
  const rows = [
    row("opening", "opening", { Amount: 90000 }), row("soap", "expense", { Amount: 1200 }), row("fuel", "expense", { Amount: 4200 }), row("ring", "expense", { Amount: 300 }, { Own: { Proof: "own", Reason: "Lost" } }),
    row("toll", "expense", { Amount: 900 }, { Own: { Proof: "none", Reason: "Ticket machine" } }), row("gift", "donation", { Amount: 5000 }), row("pocket", "outlay", { Amount: 700 }),
    row("bag", "wallet"), row("gone", "wallet", { Retired: true }), row("photo", "attachment", { Reference: "fuel", FileAvailable: true }), row("lost", "attachment", { Reference: "soap" }), row("bill", "original", { PDF: "eA==", DOCX: "eA==" }),
  ];
  const { missing, ...counted } = heldBy(rows);
  // The receipt of soap never arrived; the substitute receipt counts as one, a reason why there is none does not.
  assert.deepEqual(counted, { bookings: 6, wallets: 1, receipts: 3 });
  assert.deepEqual(missing.map(({ row, number }) => [row.ID, number]), [["soap", 1]]);
});

test("the page of contents adds up, names what is missing and what was left out, and fits its pages", async () => {
  const bare = Array.from({ length: 70 }, (_, i) => row("bare " + (i + 1), "expense", { Amount: 1000 + i, Date: new Date(Date.UTC(2026, 2, 1 + i)).toISOString().slice(0, 10), Label: "Small purchase " + (i + 1) + (i ? "" : " with a description that goes on and on, far beyond the width of its column on a sheet of paper in the upright format") }));
  const held = { year: { ...year, Closed: false }, profile: { Label: "Practice brigade" }, left: ["Rained-off fete"], folders: [
    { folder: "01 General cashbook", rows: bare.toReversed() },
    { folder: "02 May fete", rows: [row("soap", "expense", { Amount: 1200 }), row("photo", "attachment", { Reference: "soap", FileAvailable: true })] },
  ] };
  const said = contentsOf(held, "en");
  assert.deepEqual([said.title, said.subtitle, said.organization, said.notes], ["Review package 2026", "1 January to 30 September 2026", "Practice brigade", ["Provisional: this fiscal year is not closed yet.", "Not in this file: Rained-off fete"]]);
  assert.deepEqual(said.folders.rows, [["01 General cashbook", "70", "0", "70"], ["02 May fete", "1", "1", "0"], ["Total", "71", "1", "70"]]);
  assert.deepEqual([said.missing.length, said.missing[0].title, said.missing[0].rows[1]], [1, "Expenses without a document · 01 General cashbook", ["2 · 02/03/2026 · Small purchase 2", "€\u00a010,01"]]);
  // One folder needs no sum; a closed year, with everything in it, no remark.
  const alone = contentsOf({ year, left: [], folders: held.folders.slice(1) }, "de");
  assert.deepEqual([alone.title, alone.folders.rows, alone.missing, alone.notes], ["Prüfpaket 2026", [["02 May fete", "1", "1", "0"]], [], []]);
  assert.deepEqual([alone.folders.title, alone.folders.head, alone.files.title], ["Das ist in dieser Datei", ["Ordner", "Buchungen", "Belege", "Ohne Beleg"], "Das liegt in jedem Ordner"]);
  assert.ok(alone.files.lines.every(([, text]) => !/\b(?:the|with|each)\b/i.test(text)), "German throughout: " + alone.files.lines.join(" | "));

  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const pdf = await getDocument({ data: new Uint8Array(await packageContents(said, { language: "en" }).arrayBuffer()), verbosity: 0 }).promise, texts = [];
  for (let n = 1; n <= pdf.numPages; n++) for (const { str, width, transform: [, , , , x, y] } of (await (await pdf.getPage(n)).getTextContent()).items) {
    assert.ok(!str.trim() || (x > 40 && x + width < 556 && y > 10 && y < 810), str + " stands outside");
    texts.push(str.trim());
  }
  for (let i = 2; i <= 70; i++) assert.equal(texts.filter((text) => text.endsWith(" · Small purchase " + i)).length, 1, "purchase " + i);
  for (const text of ["Review package 2026", "Practice brigade", "Not in this file: Rained-off fete", "dateien", "The documents. Each name begins with the number of its booking."]) assert.ok(texts.includes(text), text);
});

test("what is compressed already goes into the archive as it is, and everything comes out the same", async () => {
  const files = { "Contents.pdf": strToU8("%PDF" + "a".repeat(4000)), "01 Kassenbuch/dateien/3_Beleg.JPG": strToU8("b".repeat(4000)), "01 Kassenbuch/Prüfbericht.docx": strToU8("c".repeat(4000)), "01 Kassenbuch/Kassenbuch.csv": strToU8("d".repeat(4000)) };
  const archive = new Uint8Array(await packed(files).arrayBuffer()), how = {};
  const out = unzipSync(archive, { filter: ({ name, compression }) => ((how[name] = compression), true) });
  assert.deepEqual(Object.keys(out), Object.keys(files));
  for (const [name, bytes] of Object.entries(files)) assert.deepEqual(out[name], bytes, name);
  assert.deepEqual(Object.values(how), [0, 0, 0, 8]);
});
