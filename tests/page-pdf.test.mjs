// Photos joined into one PDF: a page each, upright however the camera was
// held, and the same file again for the same photos.
import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { barePicture, orientationOf } from "../web/photo.js";
import { joinedPDF } from "../web/page-pdf.js";

// A sheet that is red at its top left, green at its top right, blue at its
// bottom left and white at its bottom right, as a person sees it.
const upright = sharp(Buffer.from('<svg width="120" height="200"><path fill="#fff" d="M0 0h120v200H0z"/><path fill="#f00" d="M0 0h60v100H0z"/><path fill="#0f0" d="M60 0h60v100H60z"/><path fill="#00f" d="M0 100h60v100H0z"/></svg>')).flatten({ background: "#fff" });
// What the sensor stored for each way of holding it.
const stored = {
  1: [], 2: ["flop"], 3: ["rotate", 180], 4: ["flip"],
  5: ["rotate", 90, "flop"], 6: ["rotate", 270], 7: ["rotate", 270, "flop"], 8: ["rotate", 90],
};
const taken = async (held, format) => {
  let raw = await upright.png().toBuffer();
  // One step at a time: in one run sharp has an order of its own.
  for (const [i, step] of stored[held].entries())
    if (typeof step === "string") raw = await sharp(raw)[step](...(step === "rotate" ? [stored[held][i + 1]] : [])).png().toBuffer();
  const file = await sharp(raw).withMetadata({ orientation: held }).toFormat(format, { quality: 95 }).toBuffer();
  return new Uint8Array(Buffer.concat(barePicture(new Uint8Array(file))));
};

test("every page stands upright and has the photo's shape", async () => {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  for (const format of ["jpeg", "png"]) {
    const pages = [];
    for (const held of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const bytes = await taken(held, format);
      assert.equal(orientationOf(bytes), held);
      // The sample itself is right: turned by its note, red is at the top left.
      const seen = await sharp(bytes).autoOrient().raw().toBuffer({ resolveWithObject: true });
      assert.ok(seen.data[0] > 200 && seen.data[1] < 60 && seen.info.width === 120, "sample " + held);
      pages.push(bytes);
    }
    const pdf = await joinedPDF(pages);
    assert.equal(Buffer.from(pdf.subarray(0, 5)).toString(), "%PDF-");
    assert.deepEqual(await joinedPDF(pages), pdf);
    const read = await getDocument({ data: pdf.slice(), verbosity: 0 }).promise;
    assert.equal(read.numPages, 8);
    for (let n = 1; n <= 8; n++) {
      const page = await read.getPage(n), [, , w, h] = page.view, { fnArray, argsArray } = await page.getOperatorList();
      assert.ok(Math.abs(h - 841.89) < 0.01 && Math.abs(w / h - 0.6) < 0.01, "page " + n + " " + w + "x" + h);
      // Where the picture's corners land: the sensor's rows start at the top.
      const { OPS } = await import("pdfjs-dist/legacy/build/pdf.mjs");
      const [a, b, c, d, e, f] = [...argsArray[fnArray.indexOf(OPS.transform)]].flat();
      const on = (u, v) => [(a * u + c * v + e) / w, (b * u + d * v + f) / h];
      const raw = await sharp(pages[n - 1]).raw().toBuffer({ resolveWithObject: true });
      for (const [u, v] of [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]]) {
        const { width, height, channels } = raw.info, at = (Math.floor((1 - v) * height) * width + Math.floor(u * width)) * channels;
        const color = [...raw.data.subarray(at, at + 3)].map((x) => (x > 128 ? 1 : 0)).join("");
        const [x, y] = on(u, v), corner = (y > 0.5 ? "top" : "bottom") + (x < 0.5 ? " left" : " right");
        assert.equal(color, { "top left": "100", "top right": "010", "bottom left": "001", "bottom right": "111" }[corner], format + " held " + n + " " + corner);
      }
    }
  }
});
