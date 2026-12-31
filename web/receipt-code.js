// @ts-check
// Day, time and amount from the square code every till in Austria prints on
// its receipts, as § 10 of the cash register rules (RKSV) lays it down: the
// till, the receipt's number, the moment, what was paid at each of five tax
// rates, and four technical fields. The shop is not named there. A photo is
// read on this device and goes nowhere for it.
import { decodeQRBatch } from "qr/decode.js";
import { today } from "./domain.js";

const layout = /^_R\d+-[A-Z]{2}\d*_.+_(\d{4}-\d\d-\d\d)T(\d\d:\d\d):\d\d((?:_-?\d{1,9},\d\d){5})(?:_[^_]*){4}$/;

/**
 * What the code of a receipt says. Printed: the moment on the till's clock, as "2026-12-29T17:42"; empty where that clock
 * cannot be right. Amount: in cents; 0 for a refund and for a receipt without a sum. Text: the whole code, which is another
 * one on every receipt; it tells two receipts apart also where nothing else can be taken from one of them.
 * @typedef {{ Printed: string, Amount: number, Text?: string }} TillCode
 */

/**
 * @param {string} text @param {string} [now] today
 * @returns {TillCode | null} null for any other code
 */
export function tillCode(text, now = today()) {
  const [, day, time, sums] = layout.exec(text) || [];
  if (!sums) return null;
  const moment = day + "T" + time, known = new Date(moment + "Z");
  const right = !isNaN(known.getTime()) && known.toISOString().startsWith(moment) && day >= "2016-01-01" && day <= now;
  // Whole cents all along: "17,90" is 1790.
  const Amount = Math.max(0, sums.slice(1).split("_").reduce((sum, part) => sum + Number(part.replace(",", "")), 0));
  return { Printed: right ? moment : "", Amount, Text: text };
}

/**
 * The code of a receipt among all square codes in a picture; a shop often prints one of its own beside it. With the
 * codes of two receipts nobody can say whose booking this is: then neither day nor amount is known.
 * @param {{ width: number, height: number, data: Uint8ClampedArray }} image @param {string} [now]
 * @returns {Promise<TillCode | null>}
 */
export async function tillCodeIn(image, now) {
  const [codes] = await decodeQRBatch([image], { maxSize: { width: image.width, height: image.height } }), found = new Map();
  for (const text of codes) {
    const code = typeof text === "string" && tillCode(text, now);
    if (code) found.set(text, code);
  }
  return found.size > 1 ? { Printed: "", Amount: 0, Text: [...found.keys()].join("\n") } : [...found.values()][0] || null;
}

// A photo is looked through small first, which is quick and enough for most; a code far away needs the larger ones.
const sizes = [1600, 2400, 4096];
// A slow phone goes no further once it has looked for so many milliseconds.
const enough = 1500;
/**
 * The code on a photo of a receipt.
 * @param {Blob} photo @returns {Promise<TillCode | null>}
 */
export async function receiptCode(photo) {
  const bitmap = await createImageBitmap(photo).catch(() => null), started = performance.now();
  if (!bitmap) return null;
  try {
    for (const edge of sizes) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height)), canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const pen = canvas.getContext("2d", { willReadFrequently: true });
      pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const code = await tillCodeIn(pen.getImageData(0, 0, canvas.width, canvas.height));
      // Nothing more to see in one that was not made smaller.
      if (code || scale === 1 || performance.now() - started > enough) return code;
      // The page answers in between.
      await new Promise((done) => setTimeout(done));
    }
    return null;
  } catch {
    // No room for a picture of that size, for example: it is booked as without a code.
    return null;
  } finally {
    bitmap.close();
  }
}
