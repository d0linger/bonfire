import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8, unzlibSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { tablesFor } from "../web/layouts.js";
import { guestPoster } from "../web/guest-sheets.js";

const price = (ID, Category, Label, Unit, Amount, Fields = {}) => ({
  ID, Kind: "price", Data: { Category, Label, Unit, Amount, Status: "Freigegeben", Fields },
});
const font = (path) => readFileSync("node_modules/@expo-google-fonts/carlito/" + path).toString("base64");
const fonts = { regular: font("400Regular/Carlito_400Regular.ttf"), bold: font("700Bold/Carlito_700Bold.ttf") };
// A one-pixel PNG stands in for the brigade's logo.
const logo = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const prices = [
  price("a", "Getränk", "Beer", "0,3 l", 350),
  price("b", "Getränk", "Beer", "0,5 l", 450),
  price("c", "Getränk", "Lemonade", "0,5 l", 300),
  price("d", "Essen", "Sausage roll", "Portion", 400, { allergens: "A, G" }),
];
prices[2].Data.Note = "Orange, lemon";

async function drawn(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const raw = new TextDecoder("latin1").decode(bytes);
  let text = "";
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length;
    try {
      text += new TextDecoder("latin1").decode(unzlibSync(bytes.slice(start, raw.indexOf("endstream", start))));
    } catch {
      /* not a compressed stream */
    }
  }
  return text;
}

test("the guest price list is the brigade's poster: sizes side by side, notes, footnote, closing line and logo", async () => {
  const tables = tablesFor(5, { event: "Practice fest", note: "" }, prices, "", {});
  const drinks = tables.blocks.find((b) => b.items.some((i) => i.name === "Beer"));
  const beer = drinks.items.find((i) => i.name === "Beer").sizes.map(([unit, cost]) => [unit, cost.replace(/\s/gu, " ")]);
  assert.deepEqual(beer, [["0,3 l", "€ 3,50"], ["0,5 l", "€ 4,50"]]);
  assert.equal(drinks.items.find((i) => i.name === "Lemonade").note, "Orange, lemon");
  const food = tables.blocks.find((b) => b !== drinks);
  assert.deepEqual([food.items[0].name, food.items[0].allergens], ["Sausage roll", "A, G"]);
  assert.ok(tables.footnote.startsWith("* "));
  assert.ok(tables.closing);
  const files = await guestPoster({
    index: 5, title: "Guest price list", event: "Practice fest", organization: "Practice brigade",
    font: "carlito", width: 210, height: 297, tables, logo,
  }, fonts);
  const pdf = await PDFDocument.load(await files.pdf.arrayBuffer());
  assert.equal(pdf.getPageCount(), 1);
  const raw = new TextDecoder("latin1").decode(new Uint8Array(await files.pdf.arrayBuffer()));
  assert.match(raw, /\/BaseFont \/Carlito/, "the poster is set in Carlito, metrically the originals' Calibri");
  assert.match(raw, /\/Subtype \/Image/, "the logo stands at the foot");
  assert.ok(!(await drawn(files.pdf)).includes("Practice brigade"), "the title is the event alone");
  const xml = strFromU8(unzipSync(new Uint8Array(await files.docx.arrayBuffer()))["word/document.xml"]);
  for (const part of ["Practice fest", "Beer", "0,5 l", "Sausage roll", "(*A, G)", "(Orange, lemon)", tables.footnote, tables.closing])
    assert.ok(xml.includes(part), part);
  assert.ok(xml.includes('w:val="dashed"'), "the categories stand between dashed rules");
  assert.ok(xml.includes("Calibri"));
  assert.ok(Object.keys(unzipSync(new Uint8Array(await files.docx.arrayBuffer()))).some((name) => name.startsWith("word/media/")));
});

test("a poster in a built-in face still draws its text", async () => {
  const tables = tablesFor(5, { event: "Practice fest", note: "" }, prices, "", {});
  const files = await guestPoster({ index: 5, event: "Practice fest", font: "helvetica", width: 210, height: 297, tables });
  const text = await drawn(files.pdf);
  assert.ok(!/Working copy|Draft/.test(text), "a poster carries no draft mark");
  for (const part of ["Practice fest", "Beer", "0,3 l", "0,5 l", tables.closing]) assert.ok(text.includes(part), part);
});

test("a long guest price list continues on a second page and keeps every item", async () => {
  const many = Array.from({ length: 70 }, (_, i) => price("p" + i, "Essen", "Dish " + String(i).padStart(2, "0"), "Portion", 250));
  const tables = tablesFor(5, { event: "Practice fest", note: "Own closing line" }, many, "", {});
  assert.equal(tables.closing, "Own closing line");
  const files = await guestPoster({
    index: 5, title: "Guest price list", event: "Practice fest", organization: "", font: "times",
    width: 215.9, height: 279.4, tables,
  });
  const pdf = await PDFDocument.load(await files.pdf.arrayBuffer());
  assert.ok(pdf.getPageCount() >= 2);
  const text = await drawn(files.pdf);
  for (const item of many) assert.ok(text.includes(item.Data.Label), item.Data.Label);
});

test("an item with more sizes than one page holds goes on over the next page", async () => {
  const sizes = Array.from({ length: 100 }, (_, i) => price("s" + i, "Getränk", "Punch", "Size " + String(i).padStart(2, "0"), 300));
  const tables = tablesFor(5, { event: "Practice fest" }, sizes, "", {});
  const files = await guestPoster({ index: 5, event: "Practice fest", font: "times", width: 210, height: 297, tables });
  const pdf = await PDFDocument.load(await files.pdf.arrayBuffer());
  assert.ok(pdf.getPageCount() >= 2);
  const text = await drawn(files.pdf);
  for (const size of sizes) assert.ok(text.includes(size.Data.Unit), size.Data.Unit);
  // No line is drawn below the page's bottom edge.
  for (const m of text.matchAll(/(-?[\d.]+) (-?[\d.]+) Td/g)) assert.ok(Number(m[2]) > 0, m[0]);
});

test("a template's own footer closes the poster in both files", async () => {
  const tables = tablesFor(5, { event: "Practice fest" }, prices, "", {});
  const files = await guestPoster({ index: 5, event: "Practice fest", font: "times", width: 210, height: 297, tables, footer: "Own footer line" });
  assert.ok((await drawn(files.pdf)).includes("Own footer line"));
  const xml = strFromU8(unzipSync(new Uint8Array(await files.docx.arrayBuffer()))["word/document.xml"]);
  assert.ok(xml.includes("Own footer line"));
});

test("a long category heading wraps on the page, and the Word copy keeps every character", async () => {
  const long = "Alkoholfreie Getränke, hausgemachte Erfrischungen und warme Spezialitäten";
  const list = [price("t", long, "Čaj", "Tasse", 250)];
  const tables = tablesFor(5, { event: "Practice fest" }, list, "", {});
  const files = await guestPoster({ index: 5, event: "Practice fest", font: "helvetica", width: 210, height: 297, tables });
  const text = await drawn(files.pdf);
  // Each heading line is drawn on its own and stays between the margins.
  const lines = [...text.matchAll(/(?<![\d.-])(-?[\d.]+) (-?[\d.]+) Td\s*\((ALKOHOLFREIE|[^)]*SPEZIALIT)/g)];
  assert.ok(lines.length >= 2, "the heading takes more than one line");
  for (const [, x] of lines) assert.ok(Number(x) > 0, "a heading line starts on the page");
  const xml = strFromU8(unzipSync(new Uint8Array(await files.docx.arrayBuffer()))["word/document.xml"]);
  assert.ok(xml.includes("Čaj"), "the Word copy keeps the name as entered");
});
