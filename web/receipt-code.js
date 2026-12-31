// @ts-check
// What a receipt says by itself, read on this device: it goes nowhere for it.
// Every till in Austria prints a square code with day, time and amount on its
// receipts, as § 10 of the cash register rules (RKSV) lays it down: the till,
// the receipt's number, the moment, what was paid at each of five tax rates, and
// four technical fields. The shop is not named there. An invoice often has the
// code for its transfer, and its PDF has a text (invoice-text.js).
import { decodeQRBatch } from "qr/decode.js";
import { today } from "./domain.js";
import { invoiceOf, invoiceText, payCode, wordsOn } from "./invoice-text.js";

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

/** @typedef {{ width: number, height: number, data: Uint8ClampedArray }} Image */
/** Every square code in a picture. @param {Image} image @returns {Promise<string[]>} */
export async function codesIn(image) {
  const [codes] = await decodeQRBatch([image], { maxSize: { width: image.width, height: image.height } });
  return codes.filter((text) => typeof text === "string");
}

/**
 * The code of a receipt among all of a picture; a shop often prints one of its own beside it. With the codes of two
 * receipts nobody can say whose booking this is: then neither day nor amount is known.
 * @param {string[]} codes @param {string} [now]
 * @returns {TillCode | null}
 */
export function tillCodeOf(codes, now) {
  const found = new Map();
  for (const text of codes) {
    const code = tillCode(text, now);
    if (code) found.set(text, code);
  }
  return found.size > 1 ? { Printed: "", Amount: 0, Text: [...found.keys()].join("\n") } : [...found.values()][0] || null;
}

// A photo is looked through small first, which is quick and enough for most; a code far away needs the larger ones.
const sizes = [1600, 2400, 4096];
// A slow phone goes no further once it has looked for so many milliseconds.
const enough = 1500;
/** @param {HTMLCanvasElement} canvas */
const codesOn = (canvas) => codesIn(canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height));
/**
 * Looks through a photo until what is wanted is among its codes. Fails on one that cannot be opened, or without room for a picture of its size.
 * @template T @param {Blob} photo @param {(codes: string[]) => T | null} wanted @returns {Promise<T | null>}
 */
async function lookThrough(photo, wanted) {
  const bitmap = await createImageBitmap(photo), started = performance.now();
  try {
    for (const edge of sizes) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height)), canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const pen = canvas.getContext("2d", { willReadFrequently: true });
      pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const found = wanted(await codesOn(canvas));
      // Nothing more to see in one that was not made smaller.
      if (found || scale === 1 || performance.now() - started > enough) return found;
      // The page answers in between.
      await new Promise((done) => setTimeout(done));
    }
    return null;
  } finally {
    bitmap.close();
  }
}
/** The code on a photo of a receipt. One that cannot be looked through is booked as without. @param {Blob} photo */
export const receiptCode = (photo) => lookThrough(photo, (codes) => tillCodeOf(codes)).catch(() => null);

/** @typedef {import("./invoice-text.js").Invoice} Invoice */
/** What one file of an invoice has. partly: not all of it was looked at for codes. @typedef {{ pay: import("./invoice-text.js").PayCode[], till: TillCode | null, text?: import("./invoice-text.js").InvoiceText | null, partly?: boolean }} Found */
/** An open PDF (pdf-preview.js). @typedef {{ pages: number, text: (page: number) => Promise<{ items: any[], view: number[] }>, print: (page: number, dots: number) => Promise<{ canvas: HTMLCanvasElement }>, close: () => Promise<void> }} Pdf */

/** An invoice settled at a till has its code instead of one for a transfer. @param {string[]} codes @returns {Found | null} */
function invoiceCodes(codes) {
  const pay = codes.flatMap((text) => payCode(text) || []), till = tillCodeOf(codes);
  return pay.length || till ? { pay, till } : null;
}
// The code for the transfer stands beside the total, on the first page or on the last one of the invoice; what follows
// in the file, such as terms, is looked at only so far. All of them count: another page may have one for another amount.
/** @param {Pdf} pdf @returns {Promise<Found>} */
async function readPdf(pdf) {
  const words = [], codes = [];
  let seen = 0;
  for (let page = 1; page <= Math.min(pdf.pages, 12); page++) words.push(...wordsOn(page, await pdf.text(page)));
  for (const page of new Set([1, 2, 3, pdf.pages])) {
    // A page that cannot be drawn has its text all the same.
    const drawn = page <= pdf.pages && (await pdf.print(page, 216).catch(() => null));
    if (!drawn) continue;
    codes.push(...(await codesOn(drawn.canvas)));
    drawn.canvas.width = 0;
    seen++;
  }
  return { ...(invoiceCodes(codes) || { pay: [], till: null }), text: words.length ? invoiceText(words) : null, partly: seen < pdf.pages };
}
// A file is read once, also when pages are added to it or the booking gets another type meanwhile.
/** @type {WeakMap<Blob, Promise<Found | null>>} */
const known = new WeakMap();
/**
 * What an incoming invoice says of itself: photos of its pages by the codes on them, a PDF by its text as well.
 * @param {File[]} files @param {string[]} own the accounts of whom the invoice is for @param {(file: File) => Promise<Pdf>} openPdf
 * @returns {Promise<{ invoice: Invoice | null, till: TillCode | null }>} till: where only a till's code is on it
 */
export async function readInvoice(files, own, openPdf) {
  /** @param {File} file */
  const read = async (file) => {
    if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) return lookThrough(file, invoiceCodes);
    const pdf = await openPdf(file);
    try {
      return await readPdf(pdf);
    } finally {
      await pdf.close();
    }
  };
  const found = [];
  for (const file of files) {
    // One that could not be opened, as without a network, is tried again the next time. Until then nobody knows what is on it.
    if (!known.has(file)) known.set(file, read(file).catch(() => (known.delete(file), { pay: [], till: null, partly: true })));
    found.push(await known.get(file));
  }
  const tills = new Map(found.flatMap((one) => (one?.till ? [[one.till.Text, one.till]] : []))), all = !found.some((one) => one?.partly);
  const till = tills.size === 1 && all ? [...tills.values()][0] : null;
  const text = found.find((one) => one?.text)?.text || null, invoice = invoiceOf(found.flatMap((one) => one?.pay || []), text, own, all);
  // One paid at a till may name its day and amount in that code alone. It is one of the text's totals, where that has several.
  const totals = text?.totals.filter(Boolean) || [];
  if (invoice && till && !invoice.code) Object.assign(invoice, { day: invoice.day || till.Printed.slice(0, 10), cents: invoice.cents || (!totals.length || totals.includes(till.Amount) ? till.Amount : 0) });
  return { invoice, till };
}
