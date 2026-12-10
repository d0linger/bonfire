import test from "node:test";
import assert from "node:assert/strict";
import { unzlibSync } from "fflate";
import { renderTables, tablesFor } from "../web/layouts.js";
import { winAnsiText } from "../web/pdf-text.js";
const row = (Kind, Data, ID = Kind) => ({ ID, Kind, Data });

// The text a jsPDF file draws, from its compressed content streams.
async function drawnText(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const raw = new TextDecoder("latin1").decode(bytes);
  let text = "";
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length;
    const end = raw.indexOf("endstream", start);
    try {
      text += new TextDecoder("latin1").decode(unzlibSync(bytes.slice(start, end)));
    } catch {
      text += raw.slice(start, end);
    }
  }
  return text;
}

test("built-in PDF fonts get a plain minus sign and spaces", () => {
  assert.equal(winAnsiText("\u2212\u20ac\u00a01.234,56"), "-\u20ac\u00a01.234,56");
  assert.equal(winAnsiText("Muster \u00b7 Probe \u2013 \u201eFest\u201c"), "Muster \u00b7 Probe \u2013 \u201eFest\u201c");
  assert.equal(winAnsiText("1\u202f000 \u2192 2"), "1\u00a0000 -> 2");
  assert.equal(winAnsiText("\u0160t\u011bp\u00e1n"), "\u0160tep\u00e1n");
  assert.equal(winAnsiText("\u{1f525}"), "?");
});

test("the journal prints an expense as a readable negative amount", async () => {
  const records = [
    row("expense", { Date: "2042-07-08", Amount: 37564, Label: "Supplies" }),
    row("income", { Date: "2042-01-09", Amount: 700, Label: "Collection" }),
  ];
  const tables = tablesFor(10, { event: "General cashbook" }, records, "", { starts: "2042-01-01", ends: "2042-09-30" });
  const files = await renderTables({
    index: 10, title: "Journal", event: "General cashbook", organization: "Practice brigade",
    date: "2042-09-30", status: "Draft", width: 297, height: 210, tables,
  });
  const text = await drawnText(files.pdf);
  // A string outside the font's characters is written as UTF-16 with a byte order mark.
  assert.ok(!text.includes("\u00fe\u00ff"), "no two-byte text in the journal");
  // jsPDF writes Windows-1252 bytes, and "latin1" decodes them as Windows-1252.
  assert.match(text, /\(-\u20ac\s375,64\) Tj/u, "expense amount drawn with a hyphen minus");
});
