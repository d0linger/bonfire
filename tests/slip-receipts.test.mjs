// Receipt slips with their receipts below them: which half of which sheet a
// slip and each page of its receipts stand on, that nothing leaves its place,
// and how a till receipt much higher than wide is divided.
import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { cashSlips, receiptRoom } from "../web/cash-slip.js";
import { columnsOf } from "../web/slip-receipts.js";

const jpeg = "data:image/jpeg;base64," + (await sharp({ create: { width: 40, height: 60, channels: 3, background: "#336699" } }).jpeg().toBuffer()).toString("base64");
const page = (width = 90, height = 134) => ({ jpeg, width, height });
const item = (number, pages) => ({ number, incoming: false, amount: "€ 12,00", text: "Synthetic booking " + number, detail: "", date: "2040-05-12", pages });

// The texts and pictures on each half of the sheets, in millimetres from the
// top left corner of the sheet.
async function printed(pdf) {
  const { getDocument, OPS } = await import("pdfjs-dist/legacy/build/pdf.mjs"), mm = (points) => (points / 72) * 25.4;
  const task = getDocument({ data: new Uint8Array(await pdf.arrayBuffer()), verbosity: 0 }), read = await task.promise, halves = [];
  for (let n = 1; n <= read.numPages; n++) {
    const sheet = await read.getPage(n), upper = { texts: [], pictures: [] }, lower = { texts: [], pictures: [] };
    for (const { str, transform } of (await sheet.getTextContent()).items) if (str.trim()) (297 - mm(transform[5]) < 148.5 ? upper : lower).texts.push(str.trim());
    const { fnArray, argsArray } = await sheet.getOperatorList();
    for (const [i, fn] of fnArray.entries()) {
      if (fn !== OPS.paintImageXObject) continue;
      const [width, , , height, x, y] = [...argsArray[fnArray.lastIndexOf(OPS.transform, i)]].flat().map(mm), top = 297 - y - height;
      (top < 148.5 ? upper : lower).pictures.push({ x, top, width, height });
    }
    halves.push(upper, lower);
  }
  await task.destroy();
  return halves;
}
const on = (half) => half.texts.find((text) => text.startsWith("Synthetic") || text.startsWith("Beleg ") || text.startsWith("Receipt ")) || "";

test("a slip with receipts has its own sheet, the others share one", async () => {
  const halves = await printed(cashSlips([item(3), item(4, [page()]), item(5), item(6, []), item(7, [page(), page(186, 60), page(40, 30)]), item(8)], { language: "en" }));
  assert.deepEqual(halves.map(on), [
    "Synthetic booking 3", "",
    "Synthetic booking 4", "Receipt 4",
    "Synthetic booking 5", "Synthetic booking 6",
    "Synthetic booking 7", "Receipt 7 · Page 1 of 3",
    "Receipt 7 · Page 2 of 3", "Receipt 7 · Page 3 of 3",
    "Synthetic booking 8", "",
  ]);
  assert.deepEqual(halves.map((half) => half.pictures.length), [0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 0, 0]);
  // In the middle of the sheet, below the line that names it and clear of the
  // edge a printer leaves white.
  for (const [i, half] of halves.entries())
    for (const { x, top, width, height } of half.pictures) {
      const from = i % 2 ? 148.5 : 0;
      assert.ok(Math.abs(x + width / 2 - 105) < 0.1, "in the middle " + i);
      assert.ok(x >= 11.9 && top >= from + 8.9 && top + height <= from + 143.6, "inside its half " + i + ": " + [x, top, width, height]);
    }
});

test("slips alone stand two to a sheet as before, and one that cannot be shown says so", async () => {
  const alone = await printed(cashSlips([item(1), item(2), item(3)], { language: "de" }));
  assert.deepEqual(alone.map(on), ["Synthetic booking 1", "Synthetic booking 2", "Synthetic booking 3", ""]);
  const halves = await printed(cashSlips([item(9, [page(), null])], { language: "de" }));
  assert.deepEqual(halves.map(on), ["Synthetic booking 9", "Beleg 9 · Seite 1 von 2", "Beleg 9 · Seite 2 von 2", ""]);
  assert.ok(halves[2].texts.includes("Dieser Beleg lässt sich hier nicht darstellen. Bitte in seiner Buchung öffnen."), halves[2].texts.join("|"));
  assert.equal(halves[2].pictures.length, 0);
});

test("only a page much higher than wide goes into columns", () => {
  const into = (width, height) => columnsOf(width, height, receiptRoom);
  // An A4 page, a phone's screen, and a short till receipt stay whole.
  assert.deepEqual([into(175, 270), into(285, 635), into(74, 180)], [1, 1, 1]);
  // One of 26 cm is in its own size in two columns, one of 60 cm fits in three.
  assert.deepEqual([into(74, 260), into(74, 600)], [2, 3]);
  // However long it is, some number of columns shows it largest.
  assert.ok(into(60, 5000) < 12);
});
