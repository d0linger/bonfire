// What stands in for a lost receipt: how it is counted and found, what the sheet says on the page and on paper, and what the
// auditors get of it.
import assert from "node:assert/strict";
import test from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { createTranslator } from "../web/i18n.js";
import { cashSlips, ownReceipt } from "../web/cash-slip.js";
import { documentedBookings, journalMatches } from "../web/domain.js";
import { evidence, readableJournal, workbook } from "../web/exchange.js";
import { tablesFor } from "../web/layouts.js";
import { ownCard, ownSheet } from "../web/own-receipt.js";
import { stampOf } from "../web/receipt-check.js";
import { wordings } from "../ops/i18n-catalogue.mjs";

const stated = (Proof, Reason, At = "2041-01-08T10:02:00Z") => ({ Proof, Reason, By: "Test <Account>", At });
const row = (ID, Kind, Data, Own) => ({ ID, Kind, Revision: 1, Data: { Date: "2041-01-05", Label: ID, ...Data }, ...(Own ? { Own } : {}) });
const rows = [
  row("soap", "expense", { Amount: 3680 }, stated("own", "Till slip lost")), row("charges", "expense", { Amount: 410 }, stated("none", "Bank charges")),
  row("rope", "expense", { Amount: 2150 }), row("fuel", "expense", { Amount: 8460 }, stated("own", "Till slip lost")), row("fuel-file", "attachment", { Reference: "fuel", Filename: "signed.pdf", File: btoa("%PDF-1.4 signed") }),
];
const sheet = { number: 12, organization: "Test <brigade>", amount: "€ 36,80", date: "2041-01-05", payee: "Holzer & Sons", purpose: "Soap <5 l>", reason: "Till slip “lost”" };

test("a substitute receipt or a word on why none is needed ends the search for the receipt, and can be found", () => {
  const how = documentedBookings(rows), found = (document) => rows.filter((r) => journalMatches(r, { document }, how)).map((r) => r.ID);
  assert.deepEqual([...how].sort(), [["charges", "none"], ["fuel", "file"], ["soap", "own"]]);
  assert.deepEqual([found("missing"), found("present"), found("stated"), found("anything else")], [["rope"], ["fuel"], ["soap", "charges"], []]);
  // A check of the books holds for what stood there, also in place of the receipt.
  const [soap] = rows, stamp = stampOf(soap, []);
  for (const Own of [undefined, { ...soap.Own, At: "2041-01-09T08:00:00Z" }, { ...soap.Own, Proof: "none" }]) assert.notEqual(stampOf({ ...soap, Own }, []), stamp);
  assert.equal(stampOf(rows[2], []), "1");
});

test("the card says which of the two it is, and every word of the books stays as it was written", async () => {
  const own = ownCard(stated("own", sheet.reason), sheet), none = ownCard(stated("none", "Bank <charges>"), sheet), translate = createTranslator(await wordings());
  assert.match(own, /Issued on 08\/01\/2041 by \u2068?[^<]*Test &lt;Account&gt;[^<]*, because the original is missing/);
  for (const text of ["for receipt No. 12", "Test &lt;brigade&gt;", "€ 36,80", "05/01/2041", "Holzer &amp; Sons", "Soap &lt;5 l&gt;", "Till slip “lost”"]) assert.ok(own.includes(text), text);
  assert.ok(none.includes("No receipt needed") && none.includes('<span translate="no">Bank &lt;charges&gt;</span>') && !none.includes("Signature"));
  // Whom it was paid to is left open where the booking names nobody.
  assert.ok(ownSheet({ ...sheet, number: undefined, organization: "", payee: "" }).includes("<dt>Paid to</dt><dd></dd>"));
  assert.deepEqual(["Substitute receipt", "for receipt No. 12", "Why no original"].map(translate), ["Eigenbeleg", "zu Beleg Nr. 12", "Warum kein Original"]);
});

async function texts(pdf) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs"), task = getDocument({ data: new Uint8Array(await pdf.arrayBuffer()), verbosity: 0 }), read = await task.promise, pages = [];
  for (let n = 1; n <= read.numPages; n++)
    pages.push((await (await read.getPage(n)).getTextContent()).items.filter(({ str }) => str.trim()).map(({ str, transform }) => ({ text: str.trim(), y: 297 - (transform[5] / 72) * 25.4 })));
  await task.destroy();
  return pages;
}
test("the printed sheet fits half a page, however long its texts are", async () => {
  const [page, ...more] = await texts(ownReceipt(sheet, "de"));
  assert.equal(more.length, 0);
  for (const text of ["Eigenbeleg", "zu Beleg Nr. 12", "Test <brigade>", "€ 36,80", "05.01.2041", "Holzer & Sons", "Soap <5 l>", "Till slip “lost”", "Unterschrift", "Datum"]) assert.ok(page.some((t) => t.text === text), text);
  const long = (n) => "Langes Wort ".repeat(n).trim(), [full] = await texts(ownReceipt({ ...sheet, organization: long(20), payee: long(20), purpose: long(13), reason: long(16) }, "de"));
  const sign = full.find((t) => t.text === "Unterschrift").y;
  assert.ok(full.every((t) => t.y <= sign + 0.1 && t.y < 148), "a text leaves its half");
  assert.ok(full.filter((t) => t.y < sign - 1).every((t) => t.y < sign - 15), "no room to sign");
  // With its slip it takes the place the receipt would have.
  const [both, ...others] = await texts(cashSlips([{ number: 12, incoming: false, amount: "€ 36,80", text: "Soap", detail: "", date: "2041-01-05", pages: [{ own: sheet }] }], { language: "de" }));
  assert.equal(others.length, 0);
  assert.ok(both.find((t) => t.text === "Eigenbeleg").y > 148.5 && both.find((t) => t.text === "Kassabuch" || t.text.startsWith("Beleg")).y < 148.5);
});

test("the auditors get the sheet beside the files, and read which booking has no receipt and why", async () => {
  globalThis.document = { documentElement: { lang: "de" } };
  const workspace = { event: { ID: "ledger", Name: "Cashbook", General: true, Starts: "2041-01-01", Ends: "2041-12-31" }, closed: false, ops: [], conflicts: [], pending: 0, entries: rows };
  const files = unzipSync(new Uint8Array(await (await evidence(workspace, rows, {}, { sheets: new Map([["soap", new Blob(["%PDF-1.4 sheet"])]]) })).arrayBuffer()));
  assert.deepEqual(Object.keys(files).filter((name) => name.startsWith("dateien/")).sort(), ["dateien/1_Eigenbeleg.pdf", "dateien/4_signed.pdf"]);
  const manifest = JSON.parse(strFromU8(files["manifest.json"]));
  assert.deepEqual(manifest.ohneOriginalbeleg.map(({ id, art, grund }) => [id, art, grund]), [["soap", "Eigenbeleg", "Till slip lost"], ["charges", "kein Beleg nötig", "Bank charges"], ["fuel", "Eigenbeleg", "Till slip lost"]]);
  assert.equal(manifest.dateien.find(({ path }) => path === "dateien/1_Eigenbeleg.pdf").id, "soap");
  const list = (await readableJournal(rows).text()).split("\r\n");
  assert.ok(list[1].endsWith('"Eigenbeleg: Till slip lost"') && list[2].endsWith('"Kein Beleg nötig: Bank charges"') && list[3].endsWith('""'), list.join("\n"));
  const book = strFromU8(unzipSync(new Uint8Array(await workbook(rows, { language: "de" }).arrayBuffer()))["xl/worksheets/sheet2.xml"]);
  assert.ok(book.includes("signed.pdf, Eigenbeleg: Till slip lost") && book.includes("<t>Kein Beleg nötig: Bank charges</t>"));
  // The review report lists them with the other papers, in the language it is made in.
  const register = tablesFor(10, workspace, rows, "", {}).blocks.at(-1).rows;
  assert.deepEqual(register, [["signed.pdf", "fuel", "Available locally"], ["Substitute receipt", "soap", "Till slip lost"], ["No receipt needed", "charges", "Bank charges"], ["Substitute receipt", "fuel", "Till slip lost"]]);
  delete globalThis.document;
});
