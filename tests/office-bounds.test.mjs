import test from "node:test";
import assert from "node:assert/strict";
import { zipSync, strToU8 } from "fflate";
import { csv, officeFiles, preview } from "../web/exchange.js";

const MiB = 1 << 20;
const w16 = (a, o, v) => {
  a[o] = v & 255;
  a[o + 1] = (v >>> 8) & 255;
};
const w32 = (a, o, v) => {
  for (let k = 0; k < 4; k++) a[o + k] = (v >>> (8 * k)) & 255;
};
const enc = (s) => new TextEncoder().encode(s);

// One stored data block referenced by n central directory entries at offset 0.
function overlapping(block, declared, n, sameName = false) {
  const ln = enc("x");
  const local = new Uint8Array(30 + ln.length);
  w32(local, 0, 0x04034b50);
  w16(local, 4, 20);
  w32(local, 18, block.length);
  w32(local, 22, declared);
  w16(local, 26, ln.length);
  local.set(ln, 30);
  const entries = [];
  for (let i = 0; i < n; i++) {
    const name = enc("xl/media/image" + (sameName ? 0 : i) + ".png");
    const cd = new Uint8Array(46 + name.length);
    w32(cd, 0, 0x02014b50);
    w16(cd, 4, 20);
    w16(cd, 6, 20);
    w32(cd, 20, block.length);
    w32(cd, 24, declared);
    w16(cd, 28, name.length);
    cd.set(name, 46);
    entries.push(cd);
  }
  const cdLength = entries.reduce((t, c) => t + c.length, 0);
  const cdOffset = local.length + block.length;
  const out = new Uint8Array(cdOffset + cdLength + 22);
  out.set(local, 0);
  out.set(block, local.length);
  let o = cdOffset;
  for (const c of entries) {
    out.set(c, o);
    o += c.length;
  }
  w32(out, o, 0x06054b50);
  w16(out, o + 8, n);
  w16(out, o + 10, n);
  w32(out, o + 12, cdLength);
  w32(out, o + 16, cdOffset);
  return out;
}

test("office archives are bounded by what is actually allocated", () => {
  const block = new Uint8Array(MiB).fill(0x41);
  assert.throws(() => officeFiles(overlapping(block, 0, 21)), /Unsupported Office content/);
  assert.throws(() => officeFiles(overlapping(block, MiB, 21)), /Unsupported Office content/);
  assert.throws(() => officeFiles(overlapping(block, MiB, 2, true)), /Unsupported Office content/, "duplicate names");
  const normal = zipSync({
    "[Content_Types].xml": strToU8("<Types/>"),
    "xl/workbook.xml": [strToU8("<workbook/>".repeat(100)), { level: 6 }],
    "xl/media/image1.png": [new Uint8Array(1024), { level: 0 }],
  });
  assert.equal(Object.keys(officeFiles(normal)).length, 3);
});

test("CSV export guards formulas behind leading whitespace and round-trips", async () => {
  const labels = [" =1+1", "\n=1+1", " +1+1", "\t@SUM(1,1)", "  -2", "' =1", " ordinary", "'\nZ"];
  const rows = labels.map((Label) => ({ Kind: "income", Data: { Label, Date: "2026-01-01", Amount: 100 } }));
  const data = csv(rows);
  const text = await data.text();
  for (const label of labels.slice(0, 5)) assert.ok(text.includes('"\'' + label + '"'), JSON.stringify(label));
  assert.ok(text.includes('" ordinary"'));
  const parsed = await preview(new File([data], "journal.csv"), []);
  assert.deepEqual(parsed.map((r) => r.label), labels);
});
